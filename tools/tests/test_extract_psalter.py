"""Tests for extract_psalter section-heading detection."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent))

from extract_psalter import is_psalm_section_heading  # noqa: E402


def test_part_headings_match_any_psalm():
    assert is_psalm_section_heading("Part I", 18) is True
    assert is_psalm_section_heading("Part II", 18) is True
    assert is_psalm_section_heading("Part III", 78) is True
    assert is_psalm_section_heading("Part II", None) is True


def test_psalm_119_hebrew_stanzas_match_only_psalm_119():
    stanzas = [
        "Aleph  Beati immaculati",
        "He  Legem pone",
        "Sadhe  Justus es",
        "Tsadhe  Justus es",
    ]
    for heading in stanzas:
        assert is_psalm_section_heading(heading, 119) is True
        assert is_psalm_section_heading(heading, 21) is False
        assert is_psalm_section_heading(heading, 45) is False
        assert is_psalm_section_heading(heading, None) is False


def test_lowercase_he_half_lines_never_match_as_headings():
    """Unindented continuation lines starting with 'he ' (Ps 21:7b, 45:11b, 89:41b)
    must never be treated as Hebrew stanza headings on any psalm."""
    lines = [
        "he will not fall.",
        "he is your master; therefore do him honour.",
        "he has become the scorn of his neighbours.",
        "he  double-spaced lowercase",
    ]
    for psalm_num in (21, 45, 89, 119, None):
        for line in lines:
            assert is_psalm_section_heading(line, psalm_num) is False
