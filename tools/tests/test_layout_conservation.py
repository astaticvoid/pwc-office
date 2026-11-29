"""Tests for cross-segment PDF gap extraction, office_gaps, and layout conservation."""

import json
import sys
from pathlib import Path

import fitz
import pytest

TOOLS = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(TOOLS))

import check_layout_conservation as clc  # noqa: E402
import corrections_lib as clib  # noqa: E402
import extract_offices as eo  # noqa: E402


def test_mark_segment_gaps_measures_leading_and_uniform_page_breaks():
    segs = [
        {"type": "leader", "text": "O God, save us.", "lead": 18.0},
        {"type": "response", "text": "Lord, have mercy.", "lead": 12.3},
        {"type": "leader", "text": "Second petition.", "lead": 21.7},
        {"type": "response", "text": "Lord, have mercy.", "lead": 12.3},
        {"type": "leader", "text": "Third across page.", "lead": None},
        {"type": "response", "text": "Lord, have mercy.", "lead": 12.3},
    ]
    eo._mark_segment_gaps(segs)
    assert "gap_before" not in segs[0]
    assert "gap_before" not in segs[1]
    assert segs[2].get("gap_before") is True
    assert "gap_before" not in segs[3]
    assert segs[4].get("gap_before") is True
    assert "gap_before" not in segs[5]


def test_mark_segment_gaps_does_not_infer_page_break_when_tight():
    segs = [
        {"type": "leader", "text": "V1", "lead": 18.0},
        {"type": "response", "text": "R1", "lead": 12.3},
        {"type": "leader", "text": "V2", "lead": 12.7},
        {"type": "response", "text": "R2", "lead": 12.3},
        {"type": "leader", "text": "V3 across page", "lead": None},
    ]
    eo._mark_segment_gaps(segs)
    assert all("gap_before" not in s for s in segs)


def test_resolve_gap_targets_matches_prefix_and_rejects_stale():
    field = [
        {"type": "leader", "text": "Petition one."},
        {"type": "response", "text": "Hear us."},
        {"type": "leader", "text": "Petition two."},
    ]
    corr = {"match": ["Petition two."], "gap_before": True}
    segs, err = clib.resolve_gap_targets(field, corr)
    assert err is None
    assert segs == [field[2]]

    field[2]["gap_before"] = True
    segs2, err2 = clib.resolve_gap_targets(field, corr)
    assert segs2 is None
    assert "already has gap_before=True" in err2


@pytest.mark.skipif(not clc.PDF.exists() or not clc.OFFICES.exists(), reason="source PDF or extracted offices missing")
def test_live_layout_conservation_has_zero_unaccounted():
    doc = fitz.open(clc.PDF)
    bounds = json.loads(clc.BOUNDS.read_text())
    offices = json.loads(clc.OFFICES.read_text())
    corrections = json.loads(clc.CORRECTIONS.read_text())
    page_counts, data_counts, unaccounted = clc.check_layout_conservation(offices, bounds, doc, corrections)
    assert unaccounted == []
    assert page_counts["UNACCOUNTED"] == 0
    assert data_counts["UNACCOUNTED"] == 0
