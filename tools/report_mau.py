#!/usr/bin/env python3
"""
tools/report_mau.py — semi-annual per-platform MAU report from Cloudflare R2.

Lists keys written under `metrics/{env}/mau/{YYYY-MM}/{platform}/{uuid}` and
summarizes unique monthly active users per platform (`web`, `ios`, `android`)
for NCC NRSVue License Agreement Exhibit A §4(d) semi-annual reporting.

Usage:
  .venv/bin/python3 tools/report_mau.py [--env production|staging] [--period 2026-H2|all]
"""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
from collections import defaultdict
from collections.abc import Iterable
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
UUID_V4_RE = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$"
)
PLATFORMS = ("web", "ios", "android")
DEFAULT_THRESHOLD = 2000


def _load_env_defaults(deploy_target: str = "diocese") -> None:
    """Populate missing env vars from .env.<DEPLOY_TARGET> then .env, matching Makefile precedence."""
    for fname in (f".env.{deploy_target}", ".env"):
        path = ROOT / fname
        if not path.exists():
            continue
        for raw in path.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            k = k.strip()
            v = v.strip().strip("'\"")
            if k and k not in os.environ:
                os.environ[k] = v


def summarize_mau_keys(
    keys: Iterable[str], env_name: str = "production"
) -> dict[str, dict[str, int]]:
    """Aggregate unique MAU UUIDs per month and platform for the given environment."""
    prefix = f"metrics/{env_name}/mau/"
    buckets: dict[str, dict[str, set[str]]] = defaultdict(
        lambda: {p: set() for p in PLATFORMS}
    )

    for key in keys:
        if not key.startswith(prefix):
            continue
        rest = key[len(prefix) :]
        parts = rest.split("/")
        if len(parts) != 3:
            continue
        month, platform, uid = parts[0], parts[1].lower(), parts[2].lower()
        if not re.fullmatch(r"\d{4}-\d{2}", month):
            continue
        if platform not in PLATFORMS:
            continue
        if not UUID_V4_RE.fullmatch(uid):
            continue
        buckets[month][platform].add(uid)

    summary: dict[str, dict[str, int]] = {}
    for month in sorted(buckets):
        counts = {p: len(buckets[month][p]) for p in PLATFORMS}
        counts["total"] = sum(counts.values())
        summary[month] = counts
    return summary


def _month_in_period(month: str, period: str | None) -> bool:
    if not period or period == "all":
        return True
    m = re.fullmatch(r"(\d{4})-H([12])", period)
    if not m:
        raise ValueError(f"Invalid --period '{period}'; expected YYYY-H1, YYYY-H2, or all")
    year, half = int(m.group(1)), int(m.group(2))
    myear, mmonth = map(int, month.split("-"))
    if myear != year:
        return False
    return (1 <= mmonth <= 6) if half == 1 else (7 <= mmonth <= 12)


def format_mau_report(
    summary: dict[str, dict[str, int]],
    period: str | None = None,
    threshold: int = DEFAULT_THRESHOLD,
) -> str:
    """Format a human-readable MAU report table with 2,000-MAU tier warnings."""
    months = [m for m in sorted(summary) if _month_in_period(m, period)]
    if not months:
        label = period or "all periods"
        return f"No MAU records found for {label}."

    lines = [
        f"NRSVue MAU Report ({period or 'all periods'}) — concessionary cap: {threshold:,} MAUs/month",
        "Month     |    Web |    iOS | Android |  Total | Status",
        "----------+--------+--------+---------+--------+------------------------------",
    ]
    warn_at = int(threshold * 0.9)
    for m in months:
        c = summary[m]
        total = c["total"]
        if total > threshold:
            status = f"EXCEEDS {threshold:,} CAP (notify NCC)"
        elif total >= warn_at:
            status = f"NEAR {threshold:,} CAP (>=90%)"
        else:
            status = "OK"
        lines.append(
            f"{m:9s} | {c['web']:6d} | {c['ios']:6d} | {c['android']:7d} | {total:6d} | {status}"
        )

    return "\n".join(lines)


def list_r2_mau_keys(env_name: str) -> list[str]:
    """List all R2 keys under metrics/{env_name}/mau/ using aws s3api list-objects-v2."""
    endpoint = os.environ.get("R2_ENDPOINT_URL", "").strip("'\"")
    key_id = os.environ.get("R2_ACCESS_KEY_ID", "").strip("'\"")
    secret = os.environ.get("R2_SECRET_ACCESS_KEY", "").strip("'\"")
    if not (endpoint and key_id and secret):
        raise RuntimeError(
            "R2 credentials (R2_ENDPOINT_URL, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY) are not set."
        )

    env = dict(os.environ)
    env["AWS_ACCESS_KEY_ID"] = key_id
    env["AWS_SECRET_ACCESS_KEY"] = secret
    env.setdefault("AWS_DEFAULT_REGION", "auto")

    prefix = f"metrics/{env_name}/mau/"
    keys: list[str] = []
    token: str | None = None
    while True:
        cmd = [
            "aws",
            "s3api",
            "list-objects-v2",
            "--bucket",
            "pwc-private-data",
            "--prefix",
            prefix,
            "--endpoint-url",
            endpoint,
            "--output",
            "json",
        ]
        if token:
            cmd.extend(["--continuation-token", token])
        proc = subprocess.run(cmd, env=env, capture_output=True, text=True, check=True)
        payload = json.loads(proc.stdout or "{}")
        for obj in payload.get("Contents") or []:
            if "Key" in obj:
                keys.append(obj["Key"])
        if payload.get("IsTruncated") and payload.get("NextContinuationToken"):
            token = payload["NextContinuationToken"]
        else:
            break
    return keys


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Summarize unique per-platform MAUs from R2 metrics markers."
    )
    parser.add_argument(
        "--env",
        choices=("production", "staging"),
        default="production",
        help="Deployment metrics namespace to summarize (default: production).",
    )
    parser.add_argument(
        "--period",
        default="all",
        help="Filter by reporting period (YYYY-H1, YYYY-H2, or all).",
    )
    parser.add_argument(
        "--threshold",
        type=int,
        default=DEFAULT_THRESHOLD,
        help=f"Monthly cap threshold for warnings (default: {DEFAULT_THRESHOLD}).",
    )
    args = parser.parse_args(argv)

    _load_env_defaults(os.environ.get("DEPLOY_TARGET", "diocese"))
    try:
        keys = list_r2_mau_keys(args.env)
        summary = summarize_mau_keys(keys, env_name=args.env)
        print(format_mau_report(summary, period=args.period, threshold=args.threshold))
    except (FileNotFoundError, RuntimeError, ValueError, subprocess.CalledProcessError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
