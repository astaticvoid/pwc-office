# ADR 0029: Author editorial revisions and liturgical reconciliation

## Status
Accepted (2026-11-28)

Amends ADR 0019 (settled readings), ADR 0020 (Clause 2: FATS collect presentation), ADR 0022 (correction manifest authority), and ADR 0025 (BFF lectionary delivery) by recording editorial errata received from the PWC author alongside deterministic liturgical/scriptural fidelity fixes identified during pre-launch review.

## Context

1. **Authorial editorial revisions (November 2026 review):**
   - **Gloria Patri order (`_shared.doxology`):** The printed *Pray Without Ceasing* booklet contains mixed orderings of the three Trinitarian doxologies across forms due to missed galley corrections before publication. The author confirmed the intended canonical order across the entire book:
     - **I:** *Glory to the Father, and to the Son, and to the Holy Spirit:*
     - **II:** *Glory to God, Source of all being, eternal Word, and Holy Spirit:*
     - **III:** *Glory to the holy and undivided Trinity, one God:*
   - **Psalm 66:19 casing:** Following verse 18's semicolon (`…heard me;`), verse 19 opens with lowercase `"but in truth God has heard me"` rather than capitalized `"But"`.
   - **Seasonal Prayers of the Community order:** Seasonal offices should follow Ordinary Time's structural flow: *Intercessions and Thanksgivings* → *The Litany* → *Collect* (rather than placing seasonal intercessions after the Litany inside `seasonal_collects`).
   - ***For All the Saints* collects:** Collects from *For All the Saints* (already extracted in `data/fats/saints.json`) should be available alongside BAS common collects whenever a saint day or commemoration appoints them, rather than only as a fallback when no BAS collect exists.

2. **Psalter & Scripture extraction/rendering defects:**
   - **Psalter `He` stanza regex:** `tools/extract_psalter.py` (`RE_SECTION`) and `web/app.js` (`PSALM_SECTION_RE`) matched Psalm 119's Hebrew stanza headings case-insensitively across all 150 psalms, causing any unindented second half-line opening with `"he "` (Psalms 21:7b, 45:11b, and 89:41b) to be misclassified as a stanza heading and dropped.
   - **Coverdale vs. NRSVue/ILLP psalter versification:** The ACC Daily Office lectionary follows 16th-century Coverdale verse numbering from the BAS (e.g., `Ps 21:1-14`, `Ps 37:19-42`, `Ps 40:1-19`, `Ps 51:1-20`, `Ps 68:1-36`, `Ps 69:1-38`), whereas the *Inclusive Language Liturgical Psalter* (ILLP) in PWC follows modern NRSVue versification with fewer numbered verses (61 occurrences across 6 psalms). Showing a heading ending at v. 14 above text ending at v. 13 falsely suggests a dropped verse.
   - **Omitted NRSVue text-critical verses:** NRSVue omits 16 late-manuscript verses (such as Acts 28:29) with empty text strings, leaving standalone verse numbers in rendered readings.

3. **Lectionary, seasonal bounds & O Antiphons reconciliation:**
   - **O Antiphons:** The Great O Antiphons (Dec 17–23) are appointed in the ACC lectionary solely for Evening Prayer (before and after the Magnificat) and should render only when viewing Evening Prayer rather than duplicating onto Morning Prayer.
   - **Seasonal office boundaries (`offices.json` subtitles):**
     - All Epiphany office forms are headed *"From Epiphany through Presentation"*. Mapping `epiphany` to the Baptism of the Lord delayed Epiphany until Jan 10/11 and cut it off on Feb 2 (`date >= presentation`). Reconciling to PWC's subtitles starts Epiphany on Jan 6 (`epiphany_day`, keeping `baptism_of_the_lord` as a distinct collect period bound) and keeps Feb 2 inside Epiphany (`date > presentation`).
     - Advent forms run *"to Christmas Eve"* and Christmas forms run *"From Christmas Eve to Epiphany"*. Keeping Dec 24 Evening Prayer in Advent left Christmas's *Christmas Eve* collect unreachable. Switching Dec 24 Evening Prayer to Christmas (`christmas-ep`) while keeping Dec 24 Morning Prayer in Advent (`advent-mp`, Advent 4) aligns both forms with PWC's rubrics.

## Decision

1. **Authorial revisions stored cleanly via manifest (`data/corrections.json`):**
   - Reorder `_shared.doxology` groups to `I` Father / `II` Source / `III` Trinity under `source: "upstream-review"`, `adr: "0029"`.
   - Correct Psalm 66:19 opening word to lowercase `"but"` under `source: "upstream-review"`, `adr: "0029"`.
   - Move each of the 16 seasonal forms' existing 5-bullet intercessions block out of `seasonal_collects[0]` into `form.intercessions`, adopting Ordinary Time's opening and hand-off sentences (*"The community may offer its intercessions, petitions, and thanksgivings silently or aloud…"* / *"The Prayers continue with the Litany and a concluding collect."* — flagged for final wording confirmation after deploy), updating the 16 seasonal `affirmation` closing rubrics from *"…continues with the Litany."* to *"…continues with the Prayers."*, and leaving `"After a period of silence either the Collect of the Day or one of the following collects may be said or sung."` introducing Collects. Support field creation (`old: null`) explicitly across `corrections_lib.py`, `validate_corrections.py`, `apply_corrections.py`, and `check_conservation.py`.
   - Present matched *For All the Saints* collects as sibling tabs in `collectToggleHtml()` for both primary saint days and commemorations naming `FAS` alongside a BAS collect.
   - Raw author correspondence and confidential third-party agreements stay strictly gitignored under `docs/feedback/` and `docs/legal/`.

2. **Psalter & Scripture precision fixes:**
   - Scope Hebrew stanza heading detection strictly to Psalm 119 and Title Case in both `tools/extract_psalter.py` and `web/app.js`, restoring Ps 21:7b, 45:11b, and 89:41b.
   - When a lectionary psalm citation's end verse exceeds the ILLP's maximum verse, clamp the rendered `.psalm-title` range to `maxVerse` and display a quiet explanatory note quoting the Coverdale BAS citation (`web/app.js`).
   - Filter blank text-critical verses in `extractVersesWithChapter()` / `renderChapterHtml()` (`web/render.js`).

3. **Liturgical calendar & O Antiphon boundaries:**
   - Render `o_antiphon` day notes only when `officeType === 'ep'` (`web/app.js`).
   - Distinguish `epiphany` (Jan 6) from `baptism_of_the_lord` in `tools/convert_lectionary.py`, keep Feb 2 inside `Epiphany`, and select `Christmas` (`christmas-ep`) for Dec 24 Evening Prayer while keeping Dec 24 Morning Prayer in `Advent` (`web/render.js`).
   - *Deferred open liturgical questions* (e.g., whether Mon–Sat after Trinity Sunday follows EP's *"to the Sunday after Trinity"* or MP's *"through Trinity Sunday"*, and 2027 ACC O Antiphon text omission) remain unchanged pending pastoral review.

## Consequences

- **Positive:**
  - Restores three silently dropped psalter half-verses (Ps 21:7b, 45:11b, 89:41b) and eliminates 16 empty NT verse-number artifacts (incl. Acts 28:29) and 61 misleading psalm-range headers.
  - Harmonizes Gloria Patri numbering, seasonal intercessions flow, FATS collect availability, Epiphany (`Jan 6`–`Feb 2`), and Christmas Eve (`Dec 24` EP) with PWC authorial intent and printed rubrics while keeping 100% source conservation accounting.
- **Negative:**
  - Seasonal forms in `data/offices.json` diverge structurally from `sources/pray-without-ceasing.pdf` in `intercessions` and `_shared.doxology` via audited manifest entries in `data/corrections.json`.
