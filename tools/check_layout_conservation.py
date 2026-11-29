#!/usr/bin/env python3
"""
check_layout_conservation.py — bidirectional vertical-break conservation across
pray-without-ceasing.pdf and data/offices.json.

Verifies two invariants across all 30 office forms:
  1. PAGE -> DATA: every same-page blank line (lead in 15..35pt) between said/sung
     lines ships as `\n\n` (intra-segment), `gap_before: true` (cross-segment),
     an `alternatives` block boundary (.alt-block CSS margin), or an audited
     `office_gaps` correction.
  2. DATA -> PAGE: every `gap_before: true` segment in data/offices.json comes
     from a measured PDF gap (> 15pt), a section-uniform page-break inference,
     or an audited `office_gaps` entry in data/corrections.json.

Usage: python3 tools/check_layout_conservation.py
"""

import json
import sys
from collections import Counter
from pathlib import Path

import fitz
from corrections_lib import is_shared_reference, iter_text_segments
from extract_office_styles import extract_office_typed_lines
from extract_offices import _PARAGRAPH_LEAD, _RESPONSE_HDRS, _RUNNING_HDR, _heading_to_key

ROOT = Path(__file__).parent.parent
PDF = ROOT / "sources" / "pray-without-ceasing.pdf"
BOUNDS = ROOT / "tools" / "office_bounds.json"
OFFICES = ROOT / "data" / "offices.json"
CORRECTIONS = ROOT / "data" / "corrections.json"

_MAX_STANZA_LEAD = 35.0


def _squash(text: str) -> str:
    return " ".join(text.split())


def _resolve(node, shared: dict):
    if is_shared_reference(node):
        return shared.get(node["key"], node)
    return node


def _first_last_lines(seg: dict, shared: dict) -> tuple[list[str], list[str]]:
    """Return candidate first-lines and last-lines for a segment or alternatives node."""
    seg = _resolve(seg, shared)
    if seg.get("type") == "alternatives":
        firsts, lasts = [], []
        for g in seg.get("groups", []):
            segs = g.get("segments", [])
            if segs:
                firsts.extend(_first_last_lines(segs[0], shared)[0])
                lasts.extend(_first_last_lines(segs[-1], shared)[1])
        return firsts, lasts
    if "text" in seg:
        lines = [ln for ln in seg["text"].splitlines() if ln.strip()]
        return ([lines[0]] if lines else []), ([lines[-1]] if lines else [])
    return [], []


def _collect_data_facts(form: dict, shared: dict, form_key: str) -> dict:
    """Extract shipped stanza `\n\n` pairs, `gap_before` pairs, and `alt` boundary pairs."""
    facts = {"gap_before": [], "stanza": [], "alt": []}

    def walk(segs: list, section: str):
        for i, raw in enumerate(segs):
            seg = _resolve(raw, shared)
            if seg.get("type") == "alternatives":
                for g in seg.get("groups", []):
                    walk(g.get("segments", []), section)
            elif "text" in seg:
                raw_lines = seg["text"].split("\n")
                for idx, line in enumerate(raw_lines):
                    if not line.strip() and 0 < idx < len(raw_lines) - 1:
                        prev_l = next((raw_lines[k] for k in range(idx - 1, -1, -1) if raw_lines[k].strip()), "")
                        next_l = next((raw_lines[k] for k in range(idx + 1, len(raw_lines)) if raw_lines[k].strip()), "")
                        if prev_l and next_l:
                            facts["stanza"].append((section, _squash(prev_l), _squash(next_l)))
            if i == 0:
                continue
            prev_seg = _resolve(segs[i - 1], shared)
            cur_seg = seg
            if prev_seg.get("type") == "alternatives" or cur_seg.get("type") == "alternatives":
                _, p_lasts = _first_last_lines(prev_seg, shared)
                c_firsts, _ = _first_last_lines(cur_seg, shared)
                for pl in p_lasts:
                    for cf in c_firsts:
                        facts["alt"].append((section, _squash(pl), _squash(cf)))
            elif prev_seg.get("type") in ("leader", "response") and cur_seg.get("type") in ("leader", "response"):
                _, p_lasts = _first_last_lines(prev_seg, shared)
                c_firsts, _ = _first_last_lines(cur_seg, shared)
                if cur_seg.get("gap_before"):
                    facts["gap_before"].append((section, _squash(p_lasts[-1]) if p_lasts else "", _squash(c_firsts[0]) if c_firsts else "", cur_seg.get("text", "")))

    for sec, val in form.items():
        if isinstance(val, list):
            walk(val, sec)
    return facts


def _pdf_pairs_for_form(doc, form_key: str, start: int, end: int) -> list[dict]:
    """Measure every adjacent (leader|response)->(leader|response) pair in PDF sections."""
    lines = extract_office_typed_lines(doc, form_key, start, end)
    pairs = []
    sec = "unknown"
    prev = None
    for ln in lines:
        ltype = ln.type
        if ltype == "heading" and any(p.match(ln.text) for p in _RESPONSE_HDRS):
            ltype = "response"
        if ltype == "heading":
            mapped = _heading_to_key(ln.text)
            if isinstance(mapped, str):
                sec = mapped
            prev = None
            continue
        if ltype in ("footer", "blank") or not ln.text.strip() or _RUNNING_HDR.match(ln.text.strip()):
            continue
        if sec != "unknown" and prev is not None and prev[0] in ("leader", "response") and ltype in ("leader", "response"):
            pairs.append({
                "section": sec,
                "prev_type": prev[0],
                "cur_type": ltype,
                "prev_text": _squash(prev[1]),
                "cur_text": _squash(ln.text),
                "lead": ln.lead,
            })
        prev = (ltype, ln.text)
    return pairs


def _apply_substr_corrections(text: str, section: str, form_key: str, substr_rules: list[dict]) -> str:
    for r in substr_rules:
        if r.get("office") in (form_key, "*") and r.get("field") == section:
            text = text.replace(r["old"], r["new"])
    return _squash(text)


def _pair_matches(p_prev: str, p_cur: str, d_prev: str, d_cur: str) -> bool:
    if p_prev == d_prev and p_cur == d_cur:
        return True
    # Also match substrings/tails across minor reflow joins or mid-sentence errata.
    return bool(
        d_prev and d_cur and p_prev and p_cur
        and (d_prev.endswith(p_prev) or p_prev.endswith(d_prev) or p_prev[-24:] in d_prev)
        and (d_cur.startswith(p_cur) or p_cur.startswith(d_cur) or p_cur[:24] in d_cur)
    )


def _gap_overrides(corrections: dict) -> dict[tuple[str, str], list[tuple[list[str], bool]]]:
    by_target: dict[tuple[str, str], list[tuple[list[str], bool]]] = {}
    for c in corrections.get("office_gaps", []):
        key = (c.get("office", ""), c.get("field", ""))
        by_target.setdefault(key, []).append((c.get("match", []), bool(c.get("gap_before", True))))
    return by_target


def check_layout_conservation(offices: dict, bounds: dict, doc, corrections: dict) -> tuple[Counter, Counter, list[str]]:
    page_counts: Counter = Counter()
    data_counts: Counter = Counter()
    unaccounted: list[str] = []
    shared = offices.get("_shared", {})
    substr_rules = [c for c in corrections.get("office_text", []) if isinstance(c.get("old"), str)]
    gap_rules = _gap_overrides(corrections)

    for fk, b in bounds.items():
        if not isinstance(b, dict) or "start" not in b or fk.startswith("penitential") or fk not in offices:
            continue
        pdf_pairs = _pdf_pairs_for_form(doc, fk, b["start"], b["end"])
        for p in pdf_pairs:
            p["prev_corr"] = _apply_substr_corrections(p["prev_text"], p["section"], fk, substr_rules)
            p["cur_corr"] = _apply_substr_corrections(p["cur_text"], p["section"], fk, substr_rules)

        # Track whether each section's measurable response->leader leads are uniformly > _PARAGRAPH_LEAD
        sec_rl: dict[str, list[float]] = {}
        for p in pdf_pairs:
            if p["prev_type"] == "response" and p["cur_type"] == "leader" and p["lead"] is not None:
                sec_rl.setdefault(p["section"], []).append(p["lead"])
        uniform_rl = {sec: bool(vals) and all(v > _PARAGRAPH_LEAD for v in vals) for sec, vals in sec_rl.items()}

        facts = _collect_data_facts(offices[fk], shared, fk)

        # ── PAGE -> DATA ───────────────────────────────────────────────────────
        for p in pdf_pairs:
            lead = p["lead"]
            if lead is None or not (_PARAGRAPH_LEAD < lead <= _MAX_STANZA_LEAD):
                continue
            sec = p["section"]
            if any(_pair_matches(p["prev_corr"], p["cur_corr"], dp, dc) for s, dp, dc, _ in facts["gap_before"] if s == sec):
                page_counts["gap_before"] += 1
            elif any(_pair_matches(p["prev_corr"], p["cur_corr"], dp, dc) for s, dp, dc in facts["stanza"] if s == sec):
                page_counts["stanza"] += 1
            elif any(_pair_matches(p["prev_corr"], p["cur_corr"], dp, dc) for s, dp, dc in facts["alt"] if s == sec):
                page_counts["alt-block"] += 1
            elif any(not target_gap and any(p["cur_corr"].startswith(m) for m in matches)
                     for matches, target_gap in gap_rules.get((fk, sec), [])):
                page_counts["corrected"] += 1
            else:
                page_counts["UNACCOUNTED"] += 1
                unaccounted.append(f"PAGE->DATA {fk}.{sec} ({lead:.1f}pt): {p['prev_text'][-35:]!r} -> {p['cur_text'][:40]!r}")

        # ── DATA -> PAGE ───────────────────────────────────────────────────────
        for sec, dp, dc, full_text in facts["gap_before"]:
            matching_pdf = [p for p in pdf_pairs if p["section"] == sec and _pair_matches(p["prev_corr"], p["cur_corr"], dp, dc)]
            if any(p["lead"] is not None and p["lead"] > _PARAGRAPH_LEAD for p in matching_pdf):
                data_counts["printed-gap"] += 1
            elif any(p["lead"] is None and p["prev_type"] == "response" and p["cur_type"] == "leader" for p in matching_pdf) and uniform_rl.get(sec):
                data_counts["uniform-page-break"] += 1
            elif any(target_gap and any(full_text.startswith(m) for m in matches)
                     for matches, target_gap in gap_rules.get((fk, sec), [])):
                data_counts["corrected"] += 1
            else:
                data_counts["UNACCOUNTED"] += 1
                unaccounted.append(f"DATA->PAGE {fk}.{sec}: {dp[-35:]!r} -> {dc[:40]!r}")

        # Sanity: no orphaned office_gaps entries (every target segment still resolved in offices.json)
        for sec, rules in gap_rules.items():
            if sec[0] == fk:
                segs = list(iter_text_segments(offices[fk].get(sec[1], [])))
                for matches, target_gap in rules:
                    for m in matches:
                        if not any(s.get("text", "").startswith(m) and bool(s.get("gap_before")) == target_gap for s in segs):
                            unaccounted.append(f"DATA->PAGE {fk}.{sec[1]}: office_gaps rule {m!r} not reflected in data/offices.json")

    return page_counts, data_counts, unaccounted


def main() -> int:
    for path in (PDF, BOUNDS, OFFICES):
        if not path.exists():
            print(f"ERROR: missing required file {path}", file=sys.stderr)
            return 1
    doc = fitz.open(PDF)
    bounds = json.loads(BOUNDS.read_text())
    offices = json.loads(OFFICES.read_text())
    corrections = json.loads(CORRECTIONS.read_text()) if CORRECTIONS.exists() else {}

    page_counts, data_counts, unaccounted = check_layout_conservation(offices, bounds, doc, corrections)
    print("Layout break conservation — pray-without-ceasing.pdf ↔ data/offices.json")
    print(f"\nPAGE -> DATA  (printed blank lines 15..35pt: {sum(page_counts.values())})")
    for k, v in sorted(page_counts.items()):
        print(f"    {k:<18} {v:>5}")
    print(f"    {'UNACCOUNTED':<18} {page_counts['UNACCOUNTED']:>5}   {'✓' if not page_counts['UNACCOUNTED'] else '✗'}")
    print(f"\nDATA -> PAGE  (shipped cross-segment gap_before: {sum(data_counts.values())})")
    for k, v in sorted(data_counts.items()):
        print(f"    {k:<18} {v:>5}")
    print(f"    {'UNACCOUNTED':<18} {data_counts['UNACCOUNTED']:>5}   {'✓' if not data_counts['UNACCOUNTED'] else '✗'}")

    if unaccounted:
        print("\nUNACCOUNTED FINDINGS:", file=sys.stderr)
        for item in unaccounted:
            print(f"  {item}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
