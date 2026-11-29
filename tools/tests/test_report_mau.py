"""Unit tests for tools/report_mau.py."""

import pathlib
import sys

TOOLS = pathlib.Path(__file__).resolve().parent.parent
if str(TOOLS) not in sys.path:
    sys.path.insert(0, str(TOOLS))

import report_mau  # noqa: E402

U1 = "11111111-1111-4111-8111-111111111111"
U2 = "22222222-2222-4222-8222-222222222222"
U3 = "33333333-3333-4333-8333-333333333333"
U4 = "44444444-4444-4444-8444-444444444444"


def test_summarize_mau_keys_filters_and_deduplicates():
    keys = [
        f"metrics/production/mau/2026-11/web/{U1}",
        f"metrics/production/mau/2026-11/web/{U1}",  # duplicate ignored
        f"metrics/production/mau/2026-11/ios/{U2}",
        f"metrics/production/mau/2026-11/android/{U3}",
        f"metrics/production/mau/2026-12/ios/{U4}",
        # Wrong env, malformed month, non-v4 UUID, or unknown platform ignored:
        f"metrics/staging/mau/2026-11/web/{U4}",
        f"metrics/production/mau/2026-11/desktop/{U4}",
        "metrics/production/mau/bad-month/web/" + U4,
        "metrics/production/mau/2026-11/web/not-a-uuid",
    ]
    summary = report_mau.summarize_mau_keys(keys, env_name="production")
    assert summary == {
        "2026-11": {"web": 1, "ios": 1, "android": 1, "total": 3},
        "2026-12": {"web": 0, "ios": 1, "android": 0, "total": 1},
    }


def test_format_mau_report_filters_half_year_and_flags_threshold():
    summary = {
        "2026-06": {"web": 10, "ios": 5, "android": 2, "total": 17},
        "2026-11": {"web": 1000, "ios": 600, "android": 250, "total": 1850},
        "2026-12": {"web": 1200, "ios": 700, "android": 200, "total": 2100},
    }
    h1 = report_mau.format_mau_report(summary, period="2026-H1", threshold=2000)
    assert "2026-06" in h1
    assert "2026-11" not in h1

    h2 = report_mau.format_mau_report(summary, period="2026-H2", threshold=2000)
    assert "2026-06" not in h2
    assert "NEAR 2,000 CAP" in h2
    assert "EXCEEDS 2,000 CAP" in h2
