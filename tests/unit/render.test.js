import { describe, test, expect } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'fs';
import { join } from 'path';
import {
  formKey, officeFormSeason, seasonOf, seasonWeekIndex, seasonalCollectPeriodIndex, renderSegments, renderSubsection, lessonHtml,
  lessonsPickText, lessonsPickRubricHtml, renderOfficeJSON, filterSeasonalCollects,
  LITURGICAL_TEXT_REGISTER, SKIP_RUBRICS, assembleSections, esc,
  formatLiturgicalText, formatProseText, splitPsalmRubrics, splitReadingRubrics,
  parseCitation, expandCitationForDisplay, SINGLE_CHAPTER_BOOKS,
  collectCommemorations, lookupFatsEntry, fatsCandidates, penitentialSegments,
  stripDanglingEditorsBrackets, MARKER_LABELS, dayMarkers, formatSeasonLabel,
  parsePsalmText, psalmDisplayMeta, parsePsalmCitation, resolveFatsCollects,
  extractVersesWithChapter, renderChapterHtml,
  NRSVUE_COPYRIGHT_NOTICE, translationLabel, scriptureAttributionText,
} from '../../web/render.js';

const DATA_DIR = join(import.meta.dirname, '../../data');
const HAS_DATA = existsSync(join(DATA_DIR, 'offices.json'));
const LECT_DIR = join(DATA_DIR, 'lectionary');
const HAS_LECTIONARY = existsSync(LECT_DIR);

function loadData() {
  const offices = HAS_DATA
    ? JSON.parse(readFileSync(join(DATA_DIR, 'offices.json'), 'utf8'))
    : {};
  const bounds = HAS_DATA
    ? JSON.parse(readFileSync(join(DATA_DIR, 'season_bounds.json'), 'utf8'))
    : {};
  return { offices, bounds, shared: offices._shared || {},
    forms: Object.entries(offices).filter(([k]) => !k.startsWith('_')) };
}

const { offices, bounds, shared, forms } = loadData();

// ── Form selection ───────────────────────────────────────────────────────────────

describe('formKey', () => {
  test.each([
    ['OrdinaryTime', 'mp', 0, 'ordinary-sunday-mp'],
    ['OrdinaryTime', 'mp', 3, 'ordinary-wednesday-mp'],
    ['OrdinaryTime', 'ep', 5, 'ordinary-friday-ep'],
    ['Advent',       'mp', 3, 'advent-mp'],
    ['Easter',       'ep', 6, 'easter-ep'],
  ])('%s %s weekday=%i → %s', (season, type, day, expected) => {
    expect(formKey(season, type, day)).toBe(expected);
  });
});

describe('stripDanglingEditorsBrackets', () => {
  const strip = vs => stripDanglingEditorsBrackets(vs).map(v => v.text);
  test('a reading ending on the opening marker loses the dangling [[', () => {
    const out = strip([{ ch: 7, v: 52, text: '…Galilee.” [[' }]);
    expect(out).toEqual(['…Galilee.” ']);
  });
  test('a balanced pair fully inside the reading is kept', () => {
    const out = strip([{ ch: 7, v: 52, text: 'a [[b]] c' }]);
    expect(out).toEqual(['a [[b]] c']);
  });
  test('a closing marker whose opener precedes the reading is stripped', () => {
    const out = strip([{ ch: 8, v: 11, text: 'sin again.”]]' }]);
    expect(out).toEqual(['sin again.”']);
  });
  test('a pair spread across two verses of the reading is kept', () => {
    const out = strip([
      { ch: 7, v: 52, text: 'x [[' },
      { ch: 8, v: 11, text: 'y]] z' },
    ]);
    expect(out).toEqual(['x [[', 'y]] z']);
  });
  test('an internal balanced section survives while a trailing opener is stripped', () => {
    const out = strip([{ ch: 16, v: 8, text: 'a [[b]] [[c' }]);
    expect(out).toEqual(['a [[b]] c']);
  });
  test('nested brackets are balanced independently', () => {
    const out = strip([{ ch: 1, v: 1, text: '[[ a [[ b ]] c ]]' }]);
    expect(out).toEqual(['[[ a [[ b ]] c ]]']);
  });
});

describe('officeFormSeason', () => {
  test.skipIf(!HAS_DATA).each([
    ['2026-06-17', 'OrdinaryTime'],
    ['2025-12-03', 'Advent'],
    ['2025-12-25', 'Christmas'],
    ['2026-04-08', 'Easter'],
    ['2026-02-25', 'Lent'],
    ['2026-03-25', 'Passiontide'],
    ['2026-05-20', 'Pentecost'],
    ['2026-11-04', 'AllSaints'],
    ['2027-01-05', 'Christmas'],
    ['2027-01-15', 'Epiphany'],
    ['2027-02-05', 'OrdinaryTime'],
    ['2027-02-15', 'Lent'],
    ['2027-03-18', 'Passiontide'],
    ['2027-03-31', 'Easter'],
    ['2027-05-10', 'Pentecost'],
    ['2027-06-05', 'OrdinaryTime'],
    ['2027-11-05', 'AllSaints'],
    ['2027-12-05', 'Advent'],
  ])('%s → %s', (date, expected) => {
    expect(officeFormSeason(date, bounds)).toBe(expected);
  });

  test('seasonOf and seasonWeekIndex across multi-year cycles', () => {
    if (!HAS_DATA) return;
    expect(seasonOf('2027-01-05', bounds)).toBe('Christmas');
    expect(seasonOf('2027-03-31', bounds)).toBe('Easter');
    expect(seasonWeekIndex('2027-02-17', 'Lent', bounds)).toBe(1);
    expect(seasonWeekIndex('2026-12-06', 'Advent', bounds)).toBe(1);
  });
});

// ── Form completeness (data-layer, duplicates pytest but faster) ─────────────

describe.skipIf(!HAS_DATA)('all forms have required sections as arrays', () => {
  test.each(forms)('%s', (name, form) => {
    // lords_prayer_intro and dismissal must always be inline arrays
    for (const field of ['lords_prayer_intro', 'dismissal']) {
      expect(Array.isArray(form[field]), `${name}.${field} must be array`).toBe(true);
      expect(form[field].length, `${name}.${field} must be non-empty`).toBeGreaterThan(0);
    }
    // opening_responses may be an inline array OR a valid shared ref (EP seasonal forms)
    const or = form.opening_responses;
    const isInlineArray = Array.isArray(or) && or.length > 0;
    const isSharedRef = or?.type === 'shared' && shared[or.key] != null;
    expect(isInlineArray || isSharedRef, `${name}.opening_responses must be array or valid shared ref`).toBe(true);
    expect(form.reading_response, `${name} missing reading_response`).toBeTruthy();
  });
});

// ── Rendering ────────────────────────────────────────────────────────────────────

describe('renderSegments', () => {
  test('renders leader and response', () => {
    const segs = [
      { type: 'leader',   text: 'Lord, open our lips,' },
      { type: 'response', text: 'and our mouth shall proclaim your praise.' },
    ];
    const html = renderSegments(segs, shared);
    expect(html).toContain('Lord, open our lips');
    expect(html).toContain('and our mouth shall proclaim');
  });

  test('resolves shared ref', () => {
    const segs = [{ type: 'shared', key: 'doxology' }];
    const html = renderSegments(segs, shared);
    expect(html).toContain('alt-tabs'); // doxology is an alternatives block
  });
});

describe('lessonHtml', () => {
  test('reading response renders for ordinary-time form', () => {
    const form = offices['ordinary-wednesday-mp'];
    const html = lessonHtml('Genesis 1:1-5', shared, form);
    expect(html).toContain('alt-tabs'); // response tabs present
    expect(html).toContain('The word of the Lord');
  });

  test('reading response renders for seasonal form', () => {
    const form = offices['lent-mp'];
    const html = lessonHtml('Isaiah 55:1-9', shared, form);
    expect(html).toContain('alt-tabs');
  });

  test('renders tabbed selector for alternative reading choices containing " or "', () => {
    const form = offices['ordinary-wednesday-mp'];
    const html = lessonHtml('Est 1:1-4, 10-19 or Jdt 4:1-15', shared, form);
    expect(html).toContain('class="alt-block"');
    expect(html).toContain('class="alt-tabs" role="tablist"');
    expect(html).toContain('role="tab" aria-selected="true"');
    expect(html).toContain('role="tabpanel"');
    expect(html).toContain('class="alt-source">Esther 1:1-4, 10-19</p>');
    expect(html).toContain('class="alt-source">Judith 4:1-15</p>');
    expect(html).toContain('data-key="pwc-alt-reading-Est 1:1-4, 10-19-Jdt 4:1-15"');
    expect(html).toContain('Esther 1:1-4, 10-19');
    expect(html).toContain('Judith 4:1-15');
    expect(html).toContain('data-citation="Est 1:1-4, 10-19"');
    expect(html).toContain('data-citation="Jdt 4:1-15"');
  });

  test('renders tabbed selector for 3-way alternative reading choices', () => {
    const form = offices['ordinary-wednesday-mp'];
    const html = lessonHtml('Rom 5:1-2 or Gal 4:4-5 or Heb 1:1-2', shared, form);
    expect(html).toContain('Romans 5:1-2');
    expect(html).toContain('Galatians 4:4-5');
    expect(html).toContain('Hebrews 1:1-2');
    expect(html.match(/data-key="pwc-alt-reading-[^"]*"/g)).toHaveLength(3);
  });

  test("Lord's Prayer present in ordinary-time form", () => {
    const form = offices['ordinary-wednesday-mp'];
    const lpHtml = renderSegments(form.lords_prayer_intro, shared);
    expect(lpHtml).toContain('Our Father in heaven');
  });
});

// ── lessons_pick rubric (fixed form per ADR 0019 item 7/#77) ────────────────
describe('lessonsPick', () => {
  test('2 of 3 renders the load-bearing rubric, in its fixed approved form', () => {
    expect(lessonsPickText(2, 3)).toBe('One or two readings are read.');
    expect(lessonsPickRubricHtml(2, 3)).toBe(
      '<p class="seg-rubric">One or two readings are read.</p>');
  });

  test('the fixed form does not vary with pick/total', () => {
    // Both readings stay in the office in book order — there is no selector
    // whose branches the rubric would otherwise need to spell out a count for.
    expect(lessonsPickText(1, 4)).toBe(lessonsPickText(2, 3));
  });

  test('rubric is not hidden in the interactive app: it is load-bearing', () => {
    // The pick rubric renders unconditionally: it is load-bearing in the
    // interactive app, not book-only chrome (ADR 0013/#59).
    expect(lessonsPickRubricHtml(2, 3)).toContain('One or two readings are read.');
    expect(lessonsPickRubricHtml(2, 3)).not.toMatch(/hidden|display:\s*none/);
  });

  test('no rubric when pick >= total or pick is falsy', () => {
    expect(lessonsPickText(3, 3)).toBe('');
    expect(lessonsPickText(0, 3)).toBe('');
    expect(lessonsPickRubricHtml(undefined, 3)).toBe('');
  });

  test('suppresses duplicate rubric when intro rubrics already contain it', () => {
    const intro = [{ type: 'rubric', text: 'One or two readings are read.' }];
    expect(lessonsPickText(2, 3, intro)).toBe('');
    expect(lessonsPickRubricHtml(2, 3, intro)).toBe('');
  });

  test('handles null/undefined introSegs gracefully', () => {
    expect(lessonsPickText(2, 3, null)).toBe('One or two readings are read.');
    expect(lessonsPickRubricHtml(2, 3, null)).toContain('One or two readings are read.');
    expect(lessonsPickText(2, 3, undefined)).toBe('One or two readings are read.');
  });
});

// ── placeholder N italics ────────────────────────────────────────────────────
describe('placeholder N', () => {
  test('leader "May N our bishop" renders italic N', () => {
    const html = renderSegments([{ type: 'leader', text: 'May N our bishop and all bishops' }], shared);
    expect(html).toContain('May <em>N</em> our bishop');
  });

  test('does not italicise N inside a word', () => {
    const html = renderSegments([{ type: 'leader', text: 'Nations and peoples' }], shared);
    expect(html).not.toContain('<em>N</em>');
  });

  test('the formatter applies the transforms itself, not a caller post-pass', () => {
    // renderPsalm calls formatLiturgicalText directly with no bindMidpoints /
    // italicise wrapper, so both transforms must happen inside the formatter (#76).
    const out = formatLiturgicalText('May N our bishop, *');
    expect(out).toContain('<em>N</em>');
    expect(out).toContain('<span class="midpoint">*</span>');
  });
});

// ── Shared-ref render coverage ────────────────────────────────────────────────

describe('all forms: shared-ref fields render non-empty HTML', () => {
  test.each(forms)('%s opening_responses', (name, form) => {
    let or = form.opening_responses;
    if (or?.type === 'shared') or = shared[or.key];
    const html = renderSubsection('Introductory Responses', or, shared);
    expect(html, `${name} opening_responses rendered empty`).toBeTruthy();
  });

  test.each(forms)('%s reading_response', (name, form) => {
    let rr = form.reading_response;
    if (rr?.type === 'shared') rr = shared[rr.key];
    expect(Array.isArray(rr) ? rr.length : rr?.groups?.length,
      `${name} reading_response resolves to empty`).toBeGreaterThan(0);
    // The third alternative's leader is "Holy Word, Holy Wisdom." in every
    // form (ADR 0015, issue #62): the seasonal/ordinary split encoded here
    // reproduced the printed book's error, which the errata corrects.
    const third = rr?.groups?.[2];
    expect(third?.label, `${name} reading_response third alternative`).toBe('III');
    expect(third?.segments?.[0]?.text,
      `${name} reading_response third leader`).toBe('Holy Word, Holy Wisdom.');
  });
});

// ── Penitential Office opening (#165) ────────────────────────────────────────

describe.skipIf(!HAS_DATA)('penitential opening', () => {
  const pen = offices._penitential;
  const cfg = (extra = {}) => ({
    form: forms[0][1], shared, officeType: 'mp', season: 'Lent',
    officeFormSeason: 'Lent', weekIdx: 0, officeData: {}, ...extra,
  });
  const penSub = sections => sections.find(s => s.name === 'Gathering')
    .subsections.find(s => s.label === 'A Penitential Office');

  test('default assembly carries no penitential subsection', () => {
    const { sections, meta } = assembleSections(cfg());
    expect(sections.find(s => s.name === 'Gathering').subsections.map(s => s.label))
      .toEqual(['Introductory Responses']);
    expect(meta.opening).toBe('ordinary');
  });

  test('penitential opening fronts the Gathering before the Introductory Responses', () => {
    const { sections, meta } = assembleSections(cfg({ opening: 'penitential', penitential: pen }));
    const g = sections.find(s => s.name === 'Gathering');
    expect(g.subsections.map(s => s.label))
      .toEqual(['A Penitential Office', 'Introductory Responses']);
    expect(g.dynamic.penitentialOpening).toBe(true);
    expect(meta.opening).toBe('penitential');
  });

  test('sentence set follows the office-form season group', () => {
    const at = (extra) => penSub(assembleSections(cfg({ opening: 'penitential', penitential: pen, ...extra })).sections).segments;
    // Each sentence renders citation-first: the reference leads the text
    // (rubric above leader), the app's scripture-reading convention.
    const s = pen.sentences.seasonal.Lent.morning[0];
    expect(at({})[1]).toEqual({ type: 'rubric', text: s.citation });
    expect(at({})[2]).toEqual({ type: 'leader', text: s.text });
    const ace = pen.sentences.seasonal['Advent, Christmas, and Epiphany'].morning[0];
    expect(at({ season: 'Epiphany', officeFormSeason: 'Epiphany' })[1].text).toBe(ace.citation);
    expect(at({ season: 'Epiphany', officeFormSeason: 'Epiphany' })[2].text).toBe(ace.text);
    const ord = pen.sentences.ordinary.morning[0];
    expect(at({ season: 'OrdinaryTime', officeFormSeason: 'OrdinaryTime' })[1].text).toBe(ord.citation);
    expect(at({ season: 'OrdinaryTime', officeFormSeason: 'OrdinaryTime' })[2].text).toBe(ord.text);
    const eve = pen.sentences.seasonal.Lent.evening[0];
    expect(at({ officeType: 'ep' })[1].text).toBe(eve.citation);
    expect(at({ officeType: 'ep' })[2].text).toBe(eve.text);
  });

  test('confession and absolution present as I/II alternatives with the rubrics bookending', () => {
    const segs = penitentialSegments(pen, 'Lent', 'mp');
    expect(segs[0]).toEqual({ type: 'rubric', text: pen.opening_rubric });
    const alts = segs.filter(s => s.type === 'alternatives');
    // confession + absolution, each carrying both alternatives as I/II pills
    // (the same shape the reading responses use)
    expect(alts).toHaveLength(2);
    for (const alt of alts) {
      expect(alt.groups.map(g => g.label)).toEqual(['I', 'II']);
      expect(alt.groups[0].segments.length).toBeGreaterThan(0);
      expect(alt.groups[1].segments.length).toBeGreaterThan(0);
    }
    expect(alts[0].groups[0].segments[0].text).toBe(pen.confession.alternatives[0][0].text);
    expect(alts[0].groups[1].segments[0].text).toBe(pen.confession.alternatives[1][0].text);
    expect(alts[1].groups[0].segments[0].text).toBe(pen.absolution.alternatives[0][0].text);
    expect(alts[1].groups[1].segments[0].text).toBe(pen.absolution.alternatives[1][0].text);
    expect(segs).toContainEqual({ type: 'leader', text: pen.confession.call });
    expect(segs).toContainEqual({ type: 'rubric', text: pen.confession.silence });
    const texts = segs.filter(s => s.text).map(s => s.text);
    expect(texts[texts.length - 2]).toBe(pen.deacon_rubric);
    expect(texts[texts.length - 1]).toBe(pen.transition_rubric);
  });

  test('empty input yields no segments', () => {
    expect(penitentialSegments(null, 'Lent', 'mp')).toEqual([]);
    expect(penitentialSegments({}, 'Lent', 'mp')).toEqual([]);
  });
});


// ── App-authored liturgical text register (ADR 0015) ─────────────────────────

describe('liturgical text register', () => {
  const ALLOWED_SOURCES = new Set(['editorial', 'upstream-review']);

  test('holds the app-authored strings, each with provenance', () => {
    // Ten registered in ADR 0015. intercessionsPrompt went with
    // INTERCESSIONS_CONDENSED under ADR 0013 (#60); the other eight went with
    // #84, which recovered the printed rubrics the running-header filter had
    // been swallowing — each held book text the app could not see it had. One
    // entry is left, the only one with no printed sentence behind it.
    expect(Object.keys(LITURGICAL_TEXT_REGISTER)).toHaveLength(1);
    for (const retired of ['intercessionsPrompt', 'readingIntro', 'reflectionPrompt',
                           'psalmEnd', 'litanyTransition', 'psalmIntro', 'psalmsIntro',
                           'singlePsalmIntro', 'affirmationTransition']) {
      expect(LITURGICAL_TEXT_REGISTER[retired], retired).toBeUndefined();
    }
    for (const [key, entry] of Object.entries(LITURGICAL_TEXT_REGISTER)) {
      expect(entry.text, `${key} text`).toBeTruthy();
      expect(entry.note, `${key} note`).toBeTruthy();
      expect(ALLOWED_SOURCES.has(entry.source), `${key} source ${entry.source}`).toBe(true);
    }
  });

  test('review-corrected rubrics no longer carry the wrong wording', () => {
    const all = Object.values(LITURGICAL_TEXT_REGISTER).map(e => e.text).join('\n');
    expect(all).not.toContain('from the appointed lectionary');
    expect(all).not.toContain('or the Litany');
  });

  test.skipIf(!HAS_DATA)('the settled readings reach the data, not a second string beside it', () => {
    expect(LITURGICAL_TEXT_REGISTER.readingsPick.text)
      .toBe('One or two readings are read.');
    expect(LITURGICAL_TEXT_REGISTER.readingsPick.source).toBe('upstream-review');

    // ADR 0019 items 3, 4 and 6 now reach the page as `adr0019-*` corrections
    // on the extracted rubric, so this asserts the shipped data rather than a
    // register entry: the introductions say the settled sentence once, in
    // every form, and the named lectionaries the page prints are gone from the
    // rubric blocks. Before #88 both wordings rendered, a few lines apart.
    let psalmIntros = 0, readingIntros = 0;
    for (const [key, form] of forms) {
      const texts = f => (form[f] || []).map(s => s.text || '').join('\n');
      const psalm = texts('psalm_rubrics'), reading = texts('reading_rubrics');
      expect(psalm, `${key}.psalm_rubrics`).not.toContain('Daily Office Lectionary');
      expect(reading, `${key}.reading_rubrics`).not.toContain('Daily Office Lectionary');
      if (psalm.includes('A Psalm is said or sung.')) psalmIntros++;
      if (reading.includes('One or two readings are read.')) readingIntros++;
      // Item 4, on the canticle's closing rubric.
      expect(texts('canticle'), `${key}.canticle`)
        .not.toContain('an Affirmation of Faith or the Litany.');
    }
    expect(psalmIntros).toBe(30);
    expect(readingIntros).toBe(30);
  });

  test.skipIf(!HAS_DATA)('the office transitions come from the data, worded per office', () => {
    // Retired from the register by #84. ADR 0015 left litanyTransition alone
    // and flagged it for confirmation; the book turns out to print it, so it
    // is extracted, and emitting it from the register too printed it twice
    // verbatim. psalmEnd's note claimed it matched the printed rubric — the
    // extracted text shows it did not, for 16 of the 30 forms.
    expect(LITURGICAL_TEXT_REGISTER.litanyTransition).toBeUndefined();
    expect(LITURGICAL_TEXT_REGISTER.psalmEnd).toBeUndefined();

    // Each form must carry its OWN transition. These rubrics are printed at
    // the foot of an alternatives block, so _group_alternatives sweeps them
    // inside it and _dedup_shared — which keys the doxology and affirmation
    // blocks by shape, not equality — would hand all 30 forms whichever copy
    // it met first, giving every Evening Prayer form "Morning Prayer continues
    // with the Litany." _hoist_office_transition lifts them back out.
    let checked = 0;
    for (const [key, form] of forms) {
      const office = key.endsWith('-ep') ? 'Evening' : 'Morning';
      for (const field of ['responsory', 'canticle', 'affirmation']) {
        const segs = form[field];
        if (!Array.isArray(segs) || !segs.length) continue;
        const last = segs[segs.length - 1];
        if (last.type !== 'rubric' || !/ Prayer continues with /.test(last.text)) continue;
        expect(last.text, `${key}.${field}`).toMatch(new RegExp(`^${office} Prayer continues with `));
        checked++;
      }
    }
    expect(checked).toBe(90);
  });

  test('lessonsPickText renders the fixed register text', () => {
    expect(lessonsPickText(2, 3)).toBe(LITURGICAL_TEXT_REGISTER.readingsPick.text);
  });
});

// ── Intercession biddings render (ADR 0013, #60) ─────────────────────────────

describe('intercession biddings', () => {
  test('the seasonal bidding text renders, not the retired app prose', () => {
    // INTERCESSIONS_CONDENSED replaced biddings with "Offer intercessions…";
    // ADR 0013 (#60) deleted it so the authorized text renders.
    const bidding = {
      type: 'rubric',
      text: 'Additional intercessions, petitions, and thanksgivings may be offered silently or aloud.',
    };
    const html = renderSegments([bidding], {});
    expect(html).toContain('Additional intercessions, petitions, and thanksgivings');
    expect(html).not.toContain('Offer intercessions, petitions, and thanksgivings');
  });
});

// ── SKIP_RUBRICS is falsifiable (ADR 0013, #59) ─────────────────────────────

describe.skipIf(!HAS_DATA)('SKIP_RUBRICS duplicate headings', () => {
  test('every SKIP_RUBRICS entry fires on at least one real rubric in the corpus', () => {
    // Guards against dead entries: a pattern that matches no data would
    // suppress nothing and the falsifiability contract would silently rot.
    for (const entry of SKIP_RUBRICS) {
      let hits = 0;
      for (const [, form] of forms) {
        for (const segs of Object.values(form)) {
          if (!Array.isArray(segs)) continue;
          for (const seg of segs) {
            if (seg && seg.type === 'rubric' && entry.re.test(seg.text || '')) hits++;
          }
        }
      }
      if (hits === 0) {
        throw new Error(`SKIP_RUBRICS entry ${entry.re} matches no rubric in the data`);
      }
    }
  });

  test('every suppressed rubric has its duplicate heading in the rendered office', () => {
    // Each SKIP_RUBRICS entry names the heading that already renders the same
    // text elsewhere. If that heading stops being emitted, the suppression
    // silently swallows the rubric — so assert every heading renders, scoped
    // per form to the entries that actually fire there (a form with no litany
    // suppresses nothing and must not be held to The Litany's heading).
    const officeType = 'mp';
    const season = 'OrdinaryTime';
    for (const [name, form] of forms) {
      const fired = SKIP_RUBRICS.filter(entry =>
        Object.values(form).some(segs =>
          Array.isArray(segs) && segs.some(seg =>
            seg && seg.type === 'rubric' && entry.re.test(seg.text || ''))));
      if (!fired.length) continue;
      const cfg = { form, shared, officeData: {}, officeType, season, weekIdx: 0 };
      const { sections } = assembleSections(cfg);
      let html = '';
      for (const section of sections) {
        for (const sub of section.subsections) {
          html += renderSubsection(sub.label, sub.segments, shared, false);
        }
      }
      for (const entry of fired) {
        const heading = `<h3 class="office-subsection-title">${esc(entry.duplicate)}</h3>`;
        if (!html.includes(heading)) {
          throw new Error(`${name}: SKIP_RUBRICS duplicate heading "${entry.duplicate}" not in rendered office`);
        }
      }
    }
  });
});

// ── Verse rendering ────────────────────────────────────────────────────────────

describe('verse rendering preserves leader line breaks', () => {
  const segs = [
    { type: 'leader', text: 'Blessed are you, Sovereign God,\ncreator of light and darkness,\nto you be glory and praise for ever.' },
    { type: 'response', text: 'To you be glory and praise for ever.' },
  ];

  test('verse mode emits one block per line', () => {
    const html = renderSegments(segs, shared, true);
    // Each line is its own block so it can carry a hanging indent; a wrapped
    // full verse must not land at the half-verse offset and imitate one.
    expect(html).toContain('<span class="verse-line">Blessed are you, Sovereign God,</span>');
    expect(html).toContain('<span class="verse-line">creator of light and darkness,</span>');
    expect(html).not.toContain('<br>');
  });

  test('leader has no <br> in prose mode (default)', () => {
    const html = renderSegments(segs, shared);
    expect(html).not.toContain('<br>');
  });

  test('prose leader collapses newline to space', () => {
    const html = renderSegments(segs, shared, false);
    expect(html).not.toContain('<br>');
    expect(html).toContain('Sovereign God,\ncreator');
  });

  test('verse leader with Amen splits Amen to response', () => {
    const amenSegs = [
      { type: 'leader', text: 'May God, who has called us out of darkness into the marvellous light\nof Christ,\nbless us and fill us with peace. Amen.' },
    ];
    const html = renderSegments(amenSegs, shared, true);
    expect(html).toContain('marvellous light</span>');
    expect(html).toContain('<span class="verse-line">of Christ,</span>');
    expect(html).toContain('seg-response');
    expect(html).toContain('Amen.');
  });
});

// ── Sync test: renderOfficeJSON vs renderSegments ────────────────────────

describe.skipIf(!HAS_DATA)('renderOfficeJSON sync with renderSegments', () => {
  const form = offices['ordinary-sunday-mp'];
  if (!form) { test.todo('ordinary-sunday-mp form missing'); return; }

  const cfg = {
    form,
    shared,
    officeData: { psalms: [{ citation: '145' }], lessons: [{ citation: 'Isaiah 55:1-5' }] },
    officeType: 'mp',
    season: 'OrdinaryTime',
    weekIdx: 0,
  };

  const json = renderOfficeJSON(cfg);

  test('produces expected sections', () => {
    const names = json.sections.map(s => s.name);
    expect(names).toContain('Gathering');
    expect(names).toContain('Proclamation');
    expect(names).toContain('Prayers');
    expect(names).toContain('Sending');
    // Ordinary Sunday MP has no Affirmation
  });

  test('subsection segments render to HTML without errors', () => {
    // The JSON path extracts leaf segments via walkSegments.
    // The HTML path renders the original form segment arrays via renderSegments.
    // We verify: for every subsection in the JSON, the same form field
    // produces non-empty HTML when rendered.
    const fieldToLabel = {
      opening_responses: 'Introductory Responses',
      responsory: 'The Responsory',
      canticle: 'The Canticle',
      intercessions: 'Intercessions and Thanksgivings',
      litany: 'The Litany',
      lords_prayer_intro: "The Lord's Prayer",
      dismissal: 'The Dismissal',
      phos_hilaron: 'Phos Hilaron',
      invitatory: 'Invitatory Psalm',
      thanksgiving_for_light: 'Thanksgiving for Light',
      affirmation: 'Affirmation of Faith',
    };

    for (const section of json.sections) {
      for (const sub of section.subsections) {
        // Find the corresponding form field
        const field = Object.entries(fieldToLabel).find(([, label]) => label === sub.label);
        if (!field) continue;
        const formField = form[field[0]];
        if (!formField || !formField.length) continue;
        const verse = ['The Responsory', 'The Canticle', 'The Dismissal',
          'Invitatory Psalm', 'Thanksgiving for Light', 'Phos Hilaron',
          "The Lord's Prayer"].includes(sub.label);
        const html = renderSegments(formField, shared, verse);
        // Verify HTML is non-empty
        expect(html.length).toBeGreaterThan(0);
        // Verify the JSON segment count is within 2 of HTML paragraph count
        // (Amen splitting can add paragraphs in HTML)
        const paraCount = (html.match(/<p\b/g) || []).length;
        expect(paraCount).toBeGreaterThan(0);
        // Loose check: both paths produce similar amounts of content
        expect(Math.abs(paraCount - sub.segments.length)).toBeLessThanOrEqual(3);
      }
    }
  });

  test('dynamic fields populated', () => {
    const proc = json.sections.find(s => s.name === 'Proclamation');
    expect(proc.dynamic.readings).toHaveLength(1);
    expect(proc.dynamic.readings[0].citation).toBe('Isaiah 55:1-5');
    expect(proc.dynamic.psalms).toHaveLength(1);
    expect(proc.dynamic.psalmDoxologyPresent).toBe(true);
    expect(proc.dynamic.readingResponsePresent).toBe(true);
  });

  test('meta fields', () => {
    expect(json.meta.officeType).toBe('mp');
    expect(json.meta.season).toBe('OrdinaryTime');
    expect(json.meta.hasAlternateObservance).toBe(false);
  });

  test('dismissal has amen', () => {
    const sending = json.sections.find(s => s.name === 'Sending');
    expect(sending.dynamic.dismissalContainsAmen).toBe(true);
  });

  test('EP has light section', () => {
    const epForm = offices['ordinary-sunday-ep'];
    if (!epForm) return;
    const epJson = renderOfficeJSON({
      form: epForm, shared,
      officeData: {},
      officeType: 'ep', season: 'OrdinaryTime', weekIdx: 0,
    });
    const gath = epJson.sections.find(s => s.name === 'Gathering');
    expect(gath.dynamic.phosHilaronPresent || gath.dynamic.thanksgivingForLightPresent).toBe(true);
  });

  test('phos_hilaron preserves poetic line breaks (no _LINE_JOIN artifacts)', () => {
    const MIN_LINES = {
      'ordinary-sunday-ep':    11,
      'ordinary-monday-ep':    14,
      'ordinary-tuesday-ep':    9,
      'ordinary-wednesday-ep': 14,
      'ordinary-thursday-ep':  24,
      'ordinary-friday-ep':    14,
      'ordinary-saturday-ep':  19,
    };
    for (const [formKey, form] of forms) {
      const phos = form.phos_hilaron;
      if (!phos || !phos.length) continue;
      const expected = MIN_LINES[formKey];
      if (!expected) continue;
      for (const seg of phos) {
        if (seg.type !== 'leader') continue;
        const lines = seg.text.split('\n');
        expect(lines.length,
          `${formKey}: expected >= ${expected} poetic lines (including stanza breaks), got ${lines.length}`)
          .toBeGreaterThanOrEqual(expected);
      }
    }
  });

  // The shape is asserted, not just the total: a line count cannot catch a
  // misplaced break. Stanzas of 4/4/1 and the page's 3/3/3 both come to 11
  // lines, and one of them splits a sentence across the break.
  test('phos_hilaron stanza breaks fall where the page puts them', () => {
    const SHAPE = {
      'ordinary-sunday-ep':    [3, 3, 3],
      'ordinary-monday-ep':    [4, 4, 4],
      'ordinary-tuesday-ep':   [4, 4],
      'ordinary-wednesday-ep': [4, 4, 4],
      'ordinary-thursday-ep':  [4, 4, 4, 4, 4],
      'ordinary-friday-ep':    [4, 4, 4],
      'ordinary-saturday-ep':  [4, 4, 4, 4],
    };
    for (const [formKey, form] of forms) {
      const expected = SHAPE[formKey];
      if (!expected) continue;
      const phos = form.phos_hilaron;
      if (!phos || !phos.length) continue;
      for (const seg of phos) {
        if (seg.type !== 'leader') continue;
        const shape = seg.text.split('\n')
          .reduce((acc, l) => {
            if (l.trim()) acc[acc.length - 1]++;
            else if (acc[acc.length - 1]) acc.push(0);
            return acc;
          }, [0])
          .filter(n => n > 0);
        expect(shape,
          `${formKey}: stanzas should be ${expected.join('/')}, got ${shape.join('/')}`)
          .toEqual(expected);
      }
    }
  });

  // The litany is verse in the seasonal forms and prose in the ordinary-time
  // collects, so its breaks are decided per break from page geometry by
  // _reflow_litany rather than section-wide. Before that, _reflow_leader_prose
  // flattened every petition in all 31 forms into one paragraph (#39). These
  // counts are the total leader lines per litany; a drop means breaks are being
  // joined again.
  test('litany preserves petition line breaks (no unconditional reflow)', () => {
    const MIN_LINES = {
      'advent-mp':             21,   // the O Antiphons — the worst previous loss
      'lent-mp':               16,
      'ordinary-wednesday-mp': 16,
      'passiontide-mp':        15,
      'passiontide-ep':        15,
      'allsaints-ep':          13,
      'pentecost-ep':          13,
      'ordinary-monday-mp':    12,
      'ordinary-tuesday-mp':   12,
    };
    for (const [formKey, form] of forms) {
      const expected = MIN_LINES[formKey];
      if (!expected) continue;
      const litany = form.litany;
      if (!litany || !litany.length) continue;
      const lines = litany
        .filter(seg => seg.type === 'leader')
        .reduce((n, seg) => n + seg.text.split('\n').length, 0);
      expect(lines,
        `${formKey}: expected >= ${expected} litany leader lines, got ${lines}`)
        .toBeGreaterThanOrEqual(expected);
    }
  });
});

// ── Verse rendering: inline sup numbers, no grid divs, * break handling ──────

describe('verse rendering structure', () => {
  test('canticle leader text breaks to a verse-cont block at * caesura', () => {
    const segs = [
      { type: 'leader', text: 'My soul proclaims the greatness of the Lord, my spirit rejoices in God my Saviour, *\nfor you, Lord, have looked with favour on your lowly servant.\nFrom this day all generations will call me blessed: *\nyou, the Almighty, have done great things for me and holy is your name.' },
    ];
    const html = renderSegments(segs, shared, true);
    // …*</span></span> closes the midpoint spans, </span> closes the verse-line
    expect(html).toMatch(/\*<\/span><\/span><\/span><span class="verse-cont">for/);
    expect(html).toMatch(/\*<\/span><\/span><\/span><span class="verse-cont">you/);
  });

  test('canticle leader text does not use grid divs', () => {
    const segs = [
      { type: 'leader', text: 'Blessed are you, Lord, the God of Israel, *\nyou have come to your people and set them free.' },
    ];
    const html = renderSegments(segs, shared, true);
    expect(html).not.toContain('class="verse"');
    expect(html).not.toContain('class="verse-num"');
    expect(html).not.toContain('class="scripture-verse"');
    expect(html).toContain('class="verse-line"');
    expect(html).toContain('class="seg-leader"');
  });

  // The midpoint transform runs on escaped line text, not assembled HTML, so a
  // one-word line before the * cannot capture a tag's attributes into the output
  // as visible text (#76). One word before the * is the shape that would splice.
  test('a one-word starred first line does not splice markup into the text', () => {
    const segs = [{ type: 'leader', text: 'Hallelujah! *\nPraise the Lord, O my soul!' }];
    const html = renderSegments(segs, shared, true);
    expect(html).not.toMatch(/<span\s+<span/);
    // no tag fragment survives as text content
    expect(html.replace(/<[^>]*>/g, '')).not.toContain('class=');
    expect(html).toContain('<span class="midpoint">*</span>');
  });

  test('formatLiturgicalText places a prefix inside the first line block', () => {
    // The psalm verse number must share a line with the text it numbers; the
    // lines are block boxes, so a prefix outside them lands on its own line.
    // The starred word is midpoint-wrapped on the same line, inside the block.
    const out = formatLiturgicalText('Hallelujah! *\nPraise the Lord.', '<sup>1 </sup>');
    expect(out.startsWith('<span class="verse-line"><sup>1 </sup><span class="midpoint-group">')).toBe(true);
  });

  test('formatLiturgicalText places a suffix inside the last line block', () => {
    // The mirror of the prefix case (#78's omit-span bracket): a suffix
    // outside the last block would sit on a line of its own too.
    const out = formatLiturgicalText('Hallelujah! *\nPraise the Lord.', '<sup>1 </sup>', ']');
    expect(out.endsWith('Praise the Lord.]</span>')).toBe(true);
  });

  test('formatLiturgicalText applies prefix and suffix on a single-line verse', () => {
    const out = formatLiturgicalText('Save me, O God.', '<sup>1 </sup>', ']');
    expect(out).toBe('<sup>1 </sup>Save me, O God.]');
  });

  test('prose leader (verse=false) does not emit <br>', () => {
    const segs = [{ type: 'leader', text: 'A reading from the Book of Joshua.' }];
    const html = renderSegments(segs, shared, false);
    expect(html).not.toContain('<br>');
  });

  test('psalm title uses psalm-title class, not verse grid', () => {
    // The psalm rendering is in app.js (browser); what is checkable here is
    // that renderSegments emits the psalm-title class and no verse grid.
    const segs = [
      { type: 'leader', text: 'Happy are they who have not walked in the counsel of the wicked, *\nnor lingered in the way of sinners,\nnor sat in the seats of the scornful.' },
    ];
    const html = renderSegments(segs, shared, true);
    expect(html).toContain('class="verse-line"');
    expect(html).not.toContain('class="verse"');
    expect(html).not.toContain('grid-template');
  });
});


// ── Stanza breaks (#119) ─────────────────────────────────────────────────────

describe('stanza breaks', () => {
  test('a blank line becomes a break element, not an empty line block', () => {
    // An empty verse-line generates no line box, so the break the data carries
    // would render at zero height.
    const out = formatLiturgicalText('creator of heaven and earth.\n\nI believe in Jesus Christ,');
    expect(out).toContain('<span class="stanza-break"></span>');
    expect(out).not.toContain('<span class="verse-line"></span>');
  });

  test('a run of blank lines opens one gap, not several', () => {
    const out = formatLiturgicalText('first\n\n\n\nsecond');
    expect(out.match(/stanza-break/g)).toHaveLength(1);
  });

  test('blank lines at either end carry no gap', () => {
    const out = formatLiturgicalText('\n\nfirst\nsecond\n\n');
    expect(out).not.toContain('stanza-break');
    expect(out.startsWith('<span class="verse-line">first</span>')).toBe(true);
  });

  test('a prefix stays on the first real line when the text opens blank', () => {
    const out = formatLiturgicalText('\nHallelujah!\nPraise the Lord.', '<sup>1 </sup>');
    expect(out.startsWith('<span class="verse-line"><sup>1 </sup>Hallelujah!')).toBe(true);
  });

  test('the line after a break is a full verse, not a caesura continuation', () => {
    // A * on the line before the break pairs with nothing across it.
    const out = formatLiturgicalText('you have come to your people, *\n\nBlessed be the Lord.');
    expect(out).toContain('<span class="verse-line">Blessed be the Lord.</span>');
    expect(out).not.toContain('verse-cont');
  });

  test('a text that is one line once the blanks go is not wrapped in a block', () => {
    expect(formatLiturgicalText('Let us pray.\n\n')).toBe('Let us pray.');
  });

  test('a prose said text breaks with the same element as a verse one (#121)', () => {
    // The prose path keeps its line breaks through pre-wrap, so the blank line
    // already rendered — at a line box rather than the stanza token.
    const text = 'Let us pray to the Creator of the universe.\n\nHoly One,\nhear our prayer.';
    const html = renderSegments([{ type: 'leader', text }], shared, false);
    expect(html).toContain('universe.<span class="stanza-break"></span>Holy One,\nhear');
  });

  test('prose keeps single newlines for pre-wrap and eats the blank ones', () => {
    const out = formatProseText('one\ntwo\n\nthree');
    expect(out).toBe('one\ntwo<span class="stanza-break"></span>three');
  });

  test('prose escapes its text', () => {
    expect(formatProseText('a & b\n\n<c>')).toBe('a &amp; b<span class="stanza-break"></span>&lt;c&gt;');
  });

  test('both paths break the same text in the same places', () => {
    const text = 'first line\n\nsecond stanza\nits second line\n\nthird';
    const count = h => (h.match(/stanza-break/g) || []).length;
    expect(count(formatProseText(text))).toBe(count(formatLiturgicalText(text)));
  });

  test('the Creed renders its three articles with two breaks', () => {
    const segs = [{ type: 'response', text: 'I believe in God, the Father almighty,\ncreator of heaven and earth.\n\nI believe in Jesus Christ, God’s only Son, our Lord,\nand he will come again to judge the living and the dead.\n\nI believe in the Holy Spirit,\nand the life everlasting. Amen.' }];
    const html = renderSegments(segs, shared);
    expect(html.match(/stanza-break/g)).toHaveLength(2);
  });
});


// ── Psalm/Reading rubric placement (#84) ─────────────────────────────────────

describe('rubric block splits', () => {
  test.skipIf(!HAS_DATA)('every form splits into the runs both renderers place', () => {
    // The blocks are not preambles: the book prints their rubrics on either
    // side of the lectionary content. Rendering one whole puts "At the end of
    // the Psalm…" above the psalm it follows and leaves the Gloria with
    // nothing introducing it. web/app.js and cli/book.js share this split so
    // they cannot disagree about which side a rubric belongs on (ADR 0004).
    for (const [key, form] of forms) {
      const office = key.endsWith('-ep') ? 'Evening' : 'Morning';
      const psalm = splitPsalmRubrics(form.psalm_rubrics);
      const reading = splitReadingRubrics(form.reading_rubrics);

      expect(psalm.intro.map(s => s.text), `${key} psalm intro`)
        .toEqual(['A Psalm is said or sung.']);
      expect(psalm.doxologyCue, `${key} doxology cue`).toHaveLength(1);
      expect(psalm.doxologyCue[0].text).toMatch(/^(?:At the end of|After) the Psalm/);

      expect(reading.handoff.map(s => s.text), `${key} reading handoff`)
        .toEqual([`${office} Prayer continues with the Reading.`]);
      expect(reading.intro.map(s => s.text), `${key} reading intro`)
        .toEqual(['One or two readings are read.']);
      // The reflection cue shares the intro's own extracted paragraph rather
      // than being its own rubric segment, since the page prints both
      // sentences as one paragraph with no Scripture text between them (#150).
      expect(reading.reflection.map(s => s.text), `${key} reading reflection`)
        .toEqual(['After a period of silent reflection one of the following is said.']);
      // One form runs the two transitions together on a line, so they merge
      // into a single segment; every other form keeps them separate.
      expect(reading.after.length, `${key} reading after`).toBeGreaterThanOrEqual(1);
      for (const seg of reading.after) {
        expect(seg.text).toMatch(/^(?:\w+ Prayer continues with the Responsory|If two Readings are read)/);
      }
      // Nothing may fall out of a block: every rubric lands in exactly one run,
      // except the reading-intro paragraph, which is one extracted segment
      // deliberately split into two (intro + reflection), hence the +1.
      const runs = [...psalm.intro, ...psalm.doxologyCue].length
                 + [...reading.handoff, ...reading.intro, ...reading.reflection, ...reading.after].length;
      const rubrics = (form.psalm_rubrics.length - 1) + (form.reading_rubrics.length - 1);
      expect(runs, `${key} every rubric placed`).toBe(rubrics + 1);
    }
  });

  // The words of a printed sentence are separated by what the page set between
  // them. The extractor re-homes the hand-off on that reading (#89), so this
  // side must classify every sentence it hands over, or the hand-off falls
  // through to the intro run and prints below the Reading heading it opens.
  test.each([
    ['a forced break kept as structural', 'Morning Prayer continues with the\nReading.'],
    ['a non-breaking space', 'Evening Prayer continues with\u00a0the Reading.'],
  ])('the hand-off is classified across %s', (_label, text) => {
    const segs = [{ type: 'label', text: 'The Reading' }, { type: 'rubric', text }];
    expect(splitReadingRubrics(segs).handoff.map(s => s.text)).toEqual([text]);
  });

  test('the doxology cue is classified across a non-breaking space', () => {
    // The book sets one in this very rubric, just past where the cue stops
    // matching; the classifier must not depend on where it happens to fall.
    const text = 'At the end of\u00a0the Psalm\u00a0one of the following may be said or sung.';
    const segs = [{ type: 'label', text: 'The Psalm' }, { type: 'rubric', text }];
    expect(splitPsalmRubrics(segs).doxologyCue.map(s => s.text)).toEqual([text]);
  });
});


// ── Citation display vs lookup (#110) ────────────────────────────────────────

describe('expandCitationForDisplay', () => {
  // A single-chapter book is cited without a chapter, and that is how the
  // lectionary source prints it. parseCitation supplies chapter 1 because the
  // verse data is keyed by chapter; display must not inherit that.
  test.each([
    ['Jude 1-16',  'Jude 1-16',       '1:1-16'],
    ['Jude 17-25', 'Jude 17-25',      '1:17-25'],
    ['3 Jn 1-15',  '3 John 1-15',     '1:1-15'],
    ['Ob 15-21',   'Obadiah 15-21',   '1:15-21'],
    ['Philem 8-20', 'Philemon 8-20',  '1:8-20'],
  ])('%s displays as %s, looks up %s', (raw, display, lookupRest) => {
    expect(expandCitationForDisplay(raw)).toBe(display);
    expect(parseCitation(raw).rest, 'lookup still needs the chapter').toBe(lookupRest);
    expect(parseCitation(raw).chapterInferred).toBe(true);
  });

  test.each([
    ['Am 5:1-17',       'Amos 5:1-17'],
    ['2 Sam 5:22—6:11', '2 Samuel 5:22—6:11'],
    ['Mt 22:1-14',      'Matthew 22:1-14'],
    ['Is 55:1-5 or Jer 31:1-6', 'Isaiah 55:1-5 or Jeremiah 31:1-6'],
  ])('%s is untouched beyond expanding the book', (raw, display) => {
    expect(expandCitationForDisplay(raw)).toBe(display);
    expect(parseCitation(raw).chapterInferred).toBe(false);
  });

  // A colonless range means verses only in a single-chapter book. Anywhere
  // else it is a whole chapter, or a separator this parser does not read, and
  // supplying chapter 1 would resolve a passage nobody appointed (#112).
  test.each([
    ['Mt 5',            'Matthew 5',        '5'],
    ['Gen 1',           'Genesis 1',        '1'],
    ['Acts 11.19-30',   'Acts 11.19-30',    '11.19-30'],
    ['Job 1.1-5',       'Job 1.1-5',        '1.1-5'],
  ])('%s keeps its range rather than becoming chapter 1', (raw, display, rest) => {
    const p = parseCitation(raw);
    expect(p.chapterInferred, 'no chapter is invented').toBe(false);
    expect(p.rest).toBe(rest);
    expect(expandCitationForDisplay(raw)).toBe(display);
  });

  test('the single-chapter list matches the bundled corpus', () => {
    // The list is the reason a colonless range is read as verses, so it has to
    // stay true of the data it describes.
    expect([...SINGLE_CHAPTER_BOOKS].sort())
      .toEqual(['2 John', '3 John', 'Jude', 'Obadiah', 'Philemon']);
  });

  // The invariant behind the cases above, over every reading the lectionary
  // appoints, so a single-chapter book new to regenerated data is covered too.
  test.skipIf(!HAS_LECTIONARY)('never prints a chapter the appointed citation lacks', () => {
    let checked = 0;
    for (const file of readdirSync(LECT_DIR)) {
      if (!file.endsWith('.json')) continue;
      const month = JSON.parse(readFileSync(join(LECT_DIR, file), 'utf8'));
      for (const day of Object.values(month)) {
        for (const office of ['morning', 'evening']) {
          for (const lesson of day[office]?.lessons || []) {
            const raw = typeof lesson === 'object' ? lesson.citation : String(lesson);
            checked++;
            if (raw.includes(':')) continue;
            expect(expandCitationForDisplay(raw), raw).not.toContain(':');
          }
        }
      }
    }
    expect(checked, 'lectionary had readings to check').toBeGreaterThan(0);
  });
});

// ── collectCommemorations (#135) ──────────────────────────────────────────────

describe('collectCommemorations', () => {
  test('reads the commemoration collect the ref names in parentheses', () => {
    expect(collectCommemorations('268 (Com: 434 or FAS 361)'))
      .toEqual([{ of: '', pages: ['434'] }]);
  });

  test('a slashed page is the book\'s shorthand for two facing collects', () => {
    expect(collectCommemorations('268 (Com: 438/9 or FAS 363)'))
      .toEqual([{ of: '', pages: ['438', '439'] }]);
    expect(collectCommemorations('336 (Mem: 432/3 or FAS 187)'))
      .toEqual([{ of: '', pages: ['432', '433'] }]);
  });

  test('a tail no shorter than its page is the whole page number', () => {
    // The shorthand can only abbreviate a page it is shorter than. Not a shape
    // the current window carries; the arithmetic should not invent 9100 if it
    // ever does.
    expect(collectCommemorations('268 (Com: 99/100 or FAS 361)'))
      .toEqual([{ of: '', pages: ['99', '100'] }]);
  });

  test('a day commemorating two people names whose collect is whose', () => {
    expect(collectCommemorations(
      '388 (Com Wyclyf: 438/9 or FAS 323) or (Com Hus: 436 or FAS 325)'
    )).toEqual([
      { of: 'Wyclyf', pages: ['438', '439'] },
      { of: 'Hus', pages: ['436'] },
    ]);
  });

  test('the FAS page is not returned — ADR 0020 keeps it a fallback', () => {
    const [entry] = collectCommemorations('268 (Com: 434 or FAS 361)');
    expect(entry.pages).not.toContain('361');
  });

  test('a ref with no commemoration yields none', () => {
    expect(collectCommemorations('344 or 8, 677 (The King)')).toEqual([]);
    expect(collectCommemorations('268')).toEqual([]);
    expect(collectCommemorations('')).toEqual([]);
  });

  test.skipIf(!HAS_LECTIONARY)('every commemoration page in the window resolves', () => {
    const collects = JSON.parse(readFileSync(join(DATA_DIR, 'collects.json'), 'utf8'));
    const missing = [];
    let slots = 0;
    for (const file of readdirSync(LECT_DIR).filter(f => f.endsWith('.json'))) {
      const days = JSON.parse(readFileSync(join(LECT_DIR, file), 'utf8'));
      for (const [date, day] of Object.entries(days)) {
        if (!day || typeof day !== 'object') continue;
        for (const office of ['morning', 'evening']) {
          const ref = (day[office] || {}).collect;
          if (typeof ref !== 'string') continue;
          const found = collectCommemorations(ref);
          if (found.length) slots++;
          for (const cm of found)
            for (const page of cm.pages)
              if (!collects[page]) missing.push(`${date} ${office} p.${page}`);
        }
      }
    }
    expect(slots).toBeGreaterThan(0);
    expect(missing).toEqual([]);
  });
});


// ── lookupFatsEntry (#136) ────────────────────────────────────────────────────

describe('lookupFatsEntry', () => {
  // The short key is deliberately first: a matcher that followed insertion
  // order would serve Richard of Chichester's life for Richard Hooker.
  const fats = {
    'Richard': { bio: 'Richard of Chichester' },
    'Richard Hooker': { bio: 'Richard Hooker' },
    'Clement': { bio: 'Clement of Rome' },
    'Clement of Alexandria': { bio: 'Clement of Alexandria' },
    'Teresa of Avila': { bio: 'Teresa' },
    'John of the Cross': { bio: 'John' },
  };

  test('the fuller name wins over a shorter one starting in the same place', () => {
    expect(lookupFatsEntry(fats, 'Richard Hooker, Priest and Teacher of the Faith, 1600').bio)
      .toBe('Richard Hooker');
    expect(lookupFatsEntry(fats, 'Clement of Alexandria, Priest, c. 210').bio)
      .toBe('Clement of Alexandria');
  });

  test('a name that is only a shorter key still finds it', () => {
    expect(lookupFatsEntry(fats, 'Richard, Bishop of Chichester, 1253').bio)
      .toBe('Richard of Chichester');
  });

  test('the earliest-named person is the day\'s, where two are named', () => {
    expect(lookupFatsEntry(fats, 'Teresa of Avila, 1582 and John of the Cross, 1591').bio)
      .toBe('Teresa');
  });

  test('a key is a person, not a substring', () => {
    // "Richard" must not be found inside a surname it merely spells.
    expect(lookupFatsEntry({ 'Richard': { bio: 'x' } }, 'Prichards of Wales')).toBeNull();
  });

  test('resolves FATS_ALIASES across Oxford comma mismatches', () => {
    const fatsWithFounders = {
      'Founders, Benefactors and Missionaries of the Anglican Church of Canada': { bio: 'Founders' },
    };
    expect(lookupFatsEntry(fatsWithFounders, 'Founders, Benefactors, and Missionaries of the Anglican Church of Canada')?.bio)
      .toBe('Founders');
  });

  test('an unknown name resolves to nothing', () => {
    expect(lookupFatsEntry(fats, 'Advent Feria')).toBeNull();
    expect(lookupFatsEntry(fats, '')).toBeNull();
    expect(lookupFatsEntry(null, 'Richard')).toBeNull();
  });
});

describe('fatsCandidates', () => {
  const fats = { 'Richard': {}, 'Richard Hooker': {}, 'Teresa of Avila': {}, 'John of the Cross': {} };

  test('overlapping keys are one person written more or less fully', () => {
    expect(fatsCandidates(fats, 'Richard Hooker, Priest, 1600')).toEqual(['Richard Hooker']);
  });

  test('keys in different parts of the name are different people', () => {
    expect(fatsCandidates(fats, 'Teresa of Avila, 1582 and John of the Cross, 1591'))
      .toEqual(['Teresa of Avila', 'John of the Cross']);
  });
});

describe('dayMarkers', () => {
  test('surfaces Season of Creation marker', () => {
    const day = {
      name: 'Feria',
      rank: 'feria',
      observances: ['season_of_creation'],
    };
    expect(dayMarkers(day, 'Feria', false, false)).toEqual([{ text: 'Season of Creation' }]);
  });

  test('surfaces fast_day and octaves', () => {
    const day = {
      name: 'Feria in Christmastide',
      rank: 'feria',
      observances: ['octave_of_christmas'],
    };
    expect(dayMarkers(day, 'Feria in Christmastide', false, false))
      .toEqual([{ text: 'Within the Octave of Christmas' }]);
  });

  test('surfaces eve_of unless suppressed by obsToggle or activeName', () => {
    const day = {
      name: 'Feria',
      rank: 'feria',
      observances: ['eve_of:the Seventh Sunday of Easter', 'season_of_creation'],
    };
    expect(dayMarkers(day, 'Feria', false, false)).toEqual([
      { text: 'Eve of the Seventh Sunday of Easter' },
      { text: 'Season of Creation' },
    ]);
    expect(dayMarkers(day, 'Eve of the Seventh Sunday of Easter', true, false)).toEqual([
      { text: 'Feria' },
      { text: 'Season of Creation' },
    ]);
    expect(dayMarkers(day, 'Feria', false, true)).toEqual([
      { text: 'Season of Creation' },
    ]);
  });

  test('surfaces structured observances with colour', () => {
    const day = {
      name: 'The Nativity of the Blessed Virgin Mary',
      rank: 'holy_day',
      colour: 'White',
      observances: [
        {
          tag: 'accession_day',
          name: 'Accession Day of HM King Charles III',
          colour: 'Green',
        },
        {
          tag: 'remembrance_day',
          name: 'Remembrance Day',
          colour: 'Violet or Black',
        },
      ],
    };
    expect(dayMarkers(day, 'The Nativity of the Blessed Virgin Mary', false, false)).toEqual([
      {
        text: 'Accession Day of HM King Charles III',
        colour: 'Green',
      },
      {
        text: 'Remembrance Day',
        colour: 'Violet or Black',
      },
    ]);
  });

  test('maps all registered non-option observance tags to descriptive labels', () => {
    expect(MARKER_LABELS.season_of_creation).toBe('Season of Creation');
    expect(MARKER_LABELS.octave_of_easter).toBe('Within the Octave of Easter');
    expect(MARKER_LABELS.national_indigenous_day_of_prayer).toBe('National Indigenous Day of Prayer');
    expect(MARKER_LABELS.week_of_prayer_for_christian_unity).toBe('Week of Prayer for Christian Unity');
  });

  test('appends non-coequal commemorations to markers', () => {
    const day = {
      name: 'The Holy Innocents',
      rank: 'holy_day',
      commemorations: [
        { name: 'Thomas Becket, Archbishop of Canterbury, 1170', coequal: false },
      ],
    };
    expect(dayMarkers(day, 'The Holy Innocents', false, false)).toEqual([
      { text: 'Thomas Becket, Archbishop of Canterbury, 1170' },
    ]);
  });
});

// ── Bulleted intercessions list & seasonal period filtering ──────────────────

describe('intercessions bullet list formatting', () => {
  test('renders bulleted lines as a semantic ul.seg-rubric-list while keeping non-bullet rubrics as p.seg-rubric', () => {
    const seg = {
      type: 'rubric',
      text: 'Additional intercessions, petitions, and thanksgivings may be offered silently or aloud. Among these concerns it is appropriate to remember\n• the saints on earth\n• all people\nAfter a period of silence either the Collect of the Day or one of the following collects may be said or sung.',
    };
    const html = renderSegments([seg], {});
    expect(html).toContain('<p class="seg-rubric">Additional intercessions, petitions, and thanksgivings may be offered silently or aloud. Among these concerns it is appropriate to remember</p>');
    expect(html).toContain('<ul class="seg-rubric-list">');
    expect(html).toContain('<li><span class="seg-rubric-bullet" aria-hidden="true">•</span> <span class="seg-rubric-item">the saints on earth</span></li>');
    expect(html).toContain('<li><span class="seg-rubric-bullet" aria-hidden="true">•</span> <span class="seg-rubric-item">all people</span></li>');
    expect(html).toContain('<p class="seg-rubric">After a period of silence either the Collect of the Day or one of the following collects may be said or sung.</p>');

    const plainSeg = { type: 'rubric', text: 'The Litany is said or sung.' };
    expect(renderSegments([plainSeg], {})).toBe('<p class="seg-rubric">The Litany is said or sung.</p>');
  });
});

describe.skipIf(!HAS_DATA)('filterSeasonalCollects period separation', () => {
  test('keeps Week of All Saints out of weekIdx > 0, preserves SC_CONTINUES, and clamps overflow', () => {
    const sc = offices['allsaints-mp'].seasonal_collects;
    expect(sc[0].text).not.toContain('Week of All Saints');
    expect(sc[1]).toEqual({ type: 'rubric', text: 'Week of All Saints' });

    const week0 = filterSeasonalCollects(sc, 0);
    expect(week0.some(s => s.text === 'Week of All Saints')).toBe(true);
    expect(week0.some(s => s.text.includes('God of unfailing light'))).toBe(true);
    expect(week0[week0.length - 1]).toEqual({ type: 'rubric', text: 'Morning Prayer continues with the Lord’s Prayer.' });
    expect(week0.some(s => s.text === 'The Lord’s Prayer')).toBe(false);

    const week3 = filterSeasonalCollects(sc, 3);
    expect(week3.some(s => s.text.includes('Week of All Saints'))).toBe(false);
    expect(week3.some(s => s.text === 'The Reign of Christ to the First Sunday of Advent')).toBe(true);
    expect(week3.some(s => s.text.includes('Holy God, our refuge and strength'))).toBe(true);
    expect(week3[week3.length - 1]).toEqual({ type: 'rubric', text: 'Morning Prayer continues with the Lord’s Prayer.' });

    const overflow = filterSeasonalCollects(sc, 99);
    expect(overflow.some(s => s.text === 'The Reign of Christ to the First Sunday of Advent')).toBe(true);
    expect(overflow[overflow.length - 1]).toEqual({ type: 'rubric', text: 'Morning Prayer continues with the Lord’s Prayer.' });
    expect(overflow.some(s => s.text === 'The Lord’s Prayer')).toBe(false);
  });

  test('strips SC_FOOTER while preserving SC_CONTINUES in ordinary-time alternatives', () => {
    const sc = offices['ordinary-sunday-mp'].seasonal_collects;
    const filtered = filterSeasonalCollects(sc, 0);
    expect(filtered).toHaveLength(2);
    expect(filtered[0].type).toBe('alternatives');
    expect(filtered[1]).toEqual({ type: 'rubric', text: 'Morning Prayer continues with the Lord’s Prayer.' });
  });

  test('epiphany places seasonal intercessions before litany and renders period collects', () => {
    const intercessions = offices['epiphany-mp'].intercessions;
    expect(Array.isArray(intercessions)).toBe(true);
    expect(intercessions).toHaveLength(1);
    expect(intercessions[0].type).toBe('rubric');
    expect(intercessions[0].text).toContain('The community may offer its intercessions');
    expect(intercessions[0].text).toContain('• the unity of the Church');
    expect(intercessions[0].text).toContain('The Prayers continue with the Litany');

    const sc = offices['epiphany-mp'].seasonal_collects;
    expect(sc[0].type).toBe('rubric');
    expect(sc[0].text).toMatch(/^After a period of silence either the Collect/);
    expect(sc[0].text).not.toContain('Week of Epiphany');

    const between = filterSeasonalCollects(sc, 2);
    expect(between[0].text).toMatch(/^After a period of silence either the Collect/);
    expect(between[1]).toEqual({ type: 'rubric', text: 'Between the Baptism of Christ and Presentation' });
    expect(between[2].type).toBe('alternatives');
    expect(between[2].groups.map(g => g.label)).toEqual(['I', 'II']);
    expect(between[3]).toEqual({ type: 'rubric', text: 'Morning Prayer continues with the Lord’s Prayer.' });
  });

  test.each([
    ['2026-11-24', 'The Reign of Christ to the First Sunday of Advent'],
    ['2026-11-29', 'Advent 1'],
    ['2026-12-06', 'Advent 2'],
    ['2026-12-13', 'Advent 3'],
    ['2026-12-20', 'Advent 4'],
    ['2026-12-24', 'Advent 4'],
    ['2026-12-25', 'Christmas (until the First Sunday after Christmas)'],
    ['2026-12-27', 'Week of the First Sunday after Christmas'],
    ['2027-01-03', 'Week of the Second Sunday after Christmas'],
    ['2026-01-04', 'Week of the Second Sunday after Christmas'],
    ['2027-01-10', 'Week of the Baptism of Christ'],
    ['2027-01-17', 'Between the Baptism of Christ and Presentation'],
    ['2027-02-10', 'From Ash Wednesday until the Second Sunday in Lent'],
    ['2027-02-17', 'From Ash Wednesday until the Second Sunday in Lent'],
    ['2027-02-21', 'The Week of the Second Sunday in Lent'],
    ['2027-02-28', 'The Week of the Third Sunday in Lent'],
    ['2027-03-07', 'The Week of the Fourth Sunday in Lent'],
    ['2027-03-14', 'The Week of Lent 5'],
    ['2027-03-21', 'Palm/Passion Sunday to Good Friday'],
    ['2027-03-26', 'Good Friday to Easter Vigil'],
    ['2027-03-28', 'Week of Easter'],
    ['2027-05-02', 'Week of Easter 6'],
    ['2027-05-06', 'Ascension to the Sunday after Ascension'],
    ['2027-05-09', 'Sunday after Ascension to Pentecost'],
    ['2027-05-16', 'Pentecost to Trinity Sunday'],
    ['2027-05-23', 'The Week of Trinity Sunday'],
    ['2026-11-01', 'Week of All Saints'],
    ['2026-11-08', 'Week of the Sunday between 6 and 12 November inclusive'],
    ['2026-11-15', 'Week of the Sunday between 13 and 19 November inclusive'],
    ['2027-11-05', 'Week of All Saints'],
    ['2027-11-07', 'Week of the Sunday between 6 and 12 November inclusive'],
    ['2027-11-14', 'Week of the Sunday between 13 and 19 November inclusive'],
    ['2027-11-21', 'The Reign of Christ to the First Sunday of Advent'],
    ['2027-11-28', 'Advent 1'],
  ])('seasonalCollectPeriodIndex %s selects %s', (dateStr, expectedHeading) => {
    const fSeason = officeFormSeason(dateStr, bounds);
    const fk = formKey(fSeason, 'mp', new Date(dateStr + 'T00:00:00Z').getUTCDay());
    const idx = seasonalCollectPeriodIndex(dateStr, fSeason, bounds);
    const segs = filterSeasonalCollects(offices[fk].seasonal_collects, idx);
    const periodRubric = segs.find(s => s.type === 'rubric' && !/^Additional|^After a period|^Morning|^The Lord/.test(s.text));
    expect(periodRubric?.text).toBe(expectedHeading);
  });

  test('seasonalCollectPeriodIndex handles period 0/3 edges, flat bounds, and leap years', () => {
    // Explicit season period-0 and period-3 boundary dates
    expect(seasonalCollectPeriodIndex('2026-11-24', 'Advent', bounds)).toBe(0);
    expect(seasonalCollectPeriodIndex('2026-12-24', 'Christmas', bounds)).toBe(0);
    expect(seasonalCollectPeriodIndex('2027-01-06', 'Epiphany', bounds)).toBe(0);
    expect(seasonalCollectPeriodIndex('2027-02-02', 'Epiphany', bounds)).toBe(3);

    // Flat bounds (no .years map) across multi-year Advent and Christmas cycles
    const flatBounds = { ...bounds };
    delete flatBounds.years;
    expect(seasonalCollectPeriodIndex('2026-11-29', 'Advent', flatBounds)).toBe(1);
    expect(seasonalCollectPeriodIndex('2026-12-24', 'Christmas', flatBounds)).toBe(0);
    expect(seasonalCollectPeriodIndex('2026-12-25', 'Christmas', flatBounds)).toBe(1);
    expect(seasonalCollectPeriodIndex('2026-12-27', 'Christmas', flatBounds)).toBe(2);
    expect(seasonalCollectPeriodIndex('2027-01-03', 'Christmas', flatBounds)).toBe(3);

    // Leap year (2024: Ash Wed Feb 14, Lent 2 Feb 25, Feb 29 in Lent 2)
    const leapBounds = {
      years: { '2024': { ash_wednesday: '2024-02-14', epiphany: '2024-01-07', presentation: '2024-02-02' } },
    };
    expect(seasonalCollectPeriodIndex('2024-02-24', 'Lent', leapBounds)).toBe(0);
    expect(seasonalCollectPeriodIndex('2024-02-29', 'Lent', leapBounds)).toBe(1);
  });

  test('formatSeasonLabel spaces multi-word season keys and MARKER_LABELS covers all lectionary string tags', () => {
    expect(formatSeasonLabel('OrdinaryTime')).toBe('Ordinary Time');
    expect(formatSeasonLabel('AllSaints')).toBe('All Saints');
    expect(formatSeasonLabel('Advent')).toBe('Advent');

    if (!HAS_LECTIONARY) return;
    const missing = [];
    for (const file of readdirSync(LECT_DIR).filter(f => /^\d{4}-\d{2}\.json$/.test(f))) {
      const month = JSON.parse(readFileSync(join(LECT_DIR, file), 'utf8'));
      for (const day of Object.values(month)) {
        for (const obs of day.observances || []) {
          if (typeof obs === 'string' && !obs.startsWith('eve_of:') && !(obs in MARKER_LABELS)) {
            missing.push(`${day.date}:${obs}`);
          }
        }
      }
    }
    expect(missing).toEqual([]);
  });
});

// ── ADR 0029 editorial revisions and fidelity fixes ─────────────────────────────

describe('ADR 0029 editorial revisions and fidelity fixes', () => {
  test('parsePsalmText preserves unindented "he " half-lines while stripping Part and Ps 119 stanzas', () => {
    if (HAS_DATA) {
      const psalter = JSON.parse(readFileSync(join(DATA_DIR, 'psalter.json'), 'utf8'));
      const ps21 = parsePsalmText(psalter['21'].text, 21);
      expect(ps21.find(v => v.num === 7)?.text).toContain('he will not fall.');

      const ps45 = parsePsalmText(psalter['45'].text, 45);
      expect(ps45.find(v => v.num === 11)?.text).toContain('he is your master; therefore do him honour.');

      const ps89 = parsePsalmText(psalter['89'].text, 89);
      expect(ps89.find(v => v.num === 41)?.text).toContain('he has become the scorn of his neighbours.');

      const ps66 = parsePsalmText(psalter['66'].text, 66);
      expect(ps66.find(v => v.num === 19)?.text).toMatch(/^but in truth God has heard me/);

      const ps119 = parsePsalmText(psalter['119'].text, 119);
      expect(ps119.some(v => /(?:Aleph|He|Sadhe)\s{2,}/.test(v.text))).toBe(false);
    }

    const sample18 = '1  Line one *\nhe walks in light.\nPart II\n10  Second part *';
    expect(parsePsalmText(sample18, 18)).toEqual([
      { num: 1, text: 'Line one *\nhe walks in light.' },
      { num: 10, text: 'Second part *' },
    ]);
  });

  test('psalmDisplayMeta clamps Coverdale end verse above ILLP maxVerse and emits a quiet note', () => {
    const psalter = HAS_DATA ? JSON.parse(readFileSync(join(DATA_DIR, 'psalter.json'), 'utf8')) : null;
    if (psalter) {
      const ps21 = parsePsalmText(psalter['21'].text, 21);
      const m21 = psalmDisplayMeta(21, parsePsalmCitation('21:1-14'), ps21);
      expect(m21.range).toBe(':1-13');
      expect(m21.versificationNote).toContain('21:1–14');
      expect(m21.versificationNote).toContain('ends at verse 13');

      const ps37 = parsePsalmText(psalter['37'].text, 37);
      const m37 = psalmDisplayMeta(37, parsePsalmCitation('37:19-42'), ps37);
      expect(m37.range).toBe(':19-40');
      expect(m37.versificationNote).toContain('37:19–42');
      expect(m37.versificationNote).toContain('ends at verse 40');

      const m21Ok = psalmDisplayMeta(21, parsePsalmCitation('21:1-7'), ps21);
      expect(m21Ok.range).toBe(':1-7');
      expect(m21Ok.versificationNote).toBe('');
    }
  });

  test('extractVersesWithChapter and renderChapterHtml omit empty NRSVue text-critical verses', () => {
    const syntheticBook = {
      '28': { '28': 'salvation of God.', '29': '', '30': 'He lived there two whole years.' },
    };
    const extracted = extractVersesWithChapter(syntheticBook, { startCh: 28, startV: 28, endCh: 28, endV: 30 });
    expect(extracted.map(v => v.v)).toEqual([28, 30]);

    const html = renderChapterHtml([
      { ch: 28, v: 28, text: 'salvation of God.' },
      { ch: 28, v: 29, text: '   ' },
      { ch: 28, v: 30, text: 'He lived there.' },
    ], 28, null);
    expect(html).not.toContain('>29<');
    expect(html).toContain('>28<');
    expect(html).toContain('>30<');

    const nrsvueDir = join(DATA_DIR, 'translations/nrsvue');
    if (existsSync(nrsvueDir)) {
      const acts = JSON.parse(readFileSync(join(nrsvueDir, 'Acts.json'), 'utf8'));
      const actsExtracted = extractVersesWithChapter(acts, { startCh: 28, startV: 17, endCh: 28, endV: 30 });
      expect(actsExtracted.some(v => v.v === 29)).toBe(false);
      expect(actsExtracted.every(v => v.text && v.text.trim().length > 0)).toBe(true);

      const omittedCases = [
        ['Matthew', 17, 21], ['Matthew', 18, 11], ['Matthew', 23, 14],
        ['Mark', 7, 16], ['Mark', 9, 44], ['Mark', 9, 46], ['Mark', 11, 26], ['Mark', 15, 28],
        ['Luke', 17, 36], ['Luke', 23, 17], ['John', 5, 4],
        ['Acts', 8, 37], ['Acts', 15, 34], ['Acts', 24, 7], ['Acts', 28, 29],
        ['Romans', 16, 24],
      ];
      for (const [bookName, ch, v] of omittedCases) {
        const book = JSON.parse(readFileSync(join(nrsvueDir, `${bookName}.json`), 'utf8'));
        const vs = extractVersesWithChapter(book, { startCh: ch, startV: v - 1, endCh: ch, endV: v + 1 });
        expect(vs.some(item => item.v === v)).toBe(false);
      }
    }
  });

  test('_shared.doxology has canonical I Father / II Source / III Trinity ordering and all 16 seasonal forms have intercessions', () => {
    if (!HAS_DATA) return;
    const groups = shared.doxology.groups;
    expect(groups.map(g => g.label)).toEqual(['I', 'II', 'III']);
    expect(groups[0].segments[0].text).toContain('Glory to the Father, and to the Son');
    expect(groups[1].segments[0].text).toContain('Glory to God, Source of all being');
    expect(groups[2].segments[0].text).toContain('Glory to the holy and undivided Trinity');

    const seasonalKeys = forms.filter(([k]) => !k.startsWith('ordinary-'));
    expect(seasonalKeys).toHaveLength(16);
    for (const [fk, form] of seasonalKeys) {
      expect(Array.isArray(form.intercessions), `${fk} missing intercessions`).toBe(true);
      expect(form.intercessions).toHaveLength(1);
      expect(form.intercessions[0].text, `${fk} intercessions missing bullets`).toContain('• ');
      expect(form.intercessions[0].text, `${fk} intercessions missing Litany handoff`).toContain('Litany');
      expect(form.affirmation[form.affirmation.length - 1].text, `${fk} affirmation handoff`)
        .toMatch(/continues with the Prayers\.$/);
      expect(form.seasonal_collects[0].text, `${fk} seasonal_collects[0] should start with silence cue`)
        .toMatch(/^After a period of silence either the Collect/);
    }
  });

  test('resolveFatsCollects returns single, multi-saint, and empty FATS collects cleanly', () => {
    const fakeFats = {
      'William Laud': { date: 'Jan 10', collect: 'O God of courage...' },
      'Hilda of Whitby': { date: 'Nov 17', collect: 'Lord of the monastic way...' },
      'Aidan of Lindisfarne': { date: 'Aug 31', collect: 'Merciful God...' },
      'Duplicate Entry': { date: 'Dec 1', collect: 'O God of courage...' },
    };
    const single = resolveFatsCollects(fakeFats, ['William Laud, Archbishop of Canterbury, 1645']);
    expect(single).toHaveLength(1);
    expect(single[0].tabLabel).toBe('For All the Saints');
    expect(single[0].collect).toBe('O God of courage...');

    const multi = resolveFatsCollects(fakeFats, ['Hilda of Whitby, Abbess', 'Aidan of Lindisfarne, Bishop']);
    expect(multi).toHaveLength(2);
    expect(multi[0].tabLabel).toBe('FAS: Hilda of Whitby');
    expect(multi[1].tabLabel).toBe('FAS: Aidan of Lindisfarne');

    const deduped = resolveFatsCollects(fakeFats, ['William Laud', 'Duplicate Entry']);
    expect(deduped).toHaveLength(1);

    expect(resolveFatsCollects(fakeFats, ['Not A Saint'])).toEqual([]);
    expect(resolveFatsCollects(null, ['William Laud'])).toEqual([]);
  });

  test('Epiphany (Jan 6–Feb 2) and Christmas Eve (Dec 24 EP) seasonal bounds and forms', () => {
    if (!HAS_DATA) return;
    expect(seasonOf('2026-01-05', bounds, 'mp')).toBe('Christmas');
    expect(seasonOf('2026-01-06', bounds, 'mp')).toBe('Epiphany');
    expect(officeFormSeason('2026-01-05', bounds, 'mp')).toBe('Christmas');
    expect(officeFormSeason('2026-01-06', bounds, 'mp')).toBe('Epiphany');
    expect(officeFormSeason('2026-02-02', bounds, 'mp')).toBe('Epiphany');
    expect(officeFormSeason('2026-02-03', bounds, 'mp')).toBe('OrdinaryTime');

    expect(seasonOf('2026-12-24', bounds, 'mp')).toBe('Advent');
    expect(seasonOf('2026-12-24', bounds, 'ep')).toBe('Christmas');
    expect(officeFormSeason('2026-12-24', bounds, 'mp')).toBe('Advent');
    expect(officeFormSeason('2026-12-24', bounds, 'ep')).toBe('Christmas');
    expect(seasonalCollectPeriodIndex('2026-12-24', 'Christmas', bounds)).toBe(0);

    // Baptism of the Lord bound vs flat-bounds fallback to epiphany
    expect(seasonalCollectPeriodIndex('2027-01-09', 'Epiphany', bounds)).toBe(0);
    expect(seasonalCollectPeriodIndex('2027-01-10', 'Epiphany', bounds)).toBe(1);
    const flatFallback = { christmas: '2026-12-25', epiphany: '2027-01-10', presentation: '2027-02-02' };
    expect(seasonalCollectPeriodIndex('2027-01-10', 'Epiphany', flatFallback)).toBe(1);
  });

  test('NRSVue license helpers format official acronym and copyright notice', () => {
    expect(translationLabel('nrsvue')).toBe('NRSVue');
    expect(translationLabel('kjv')).toBe('KJV');
    expect(NRSVUE_COPYRIGHT_NOTICE).toContain('New Revised Standard Version Updated Edition');
    expect(NRSVUE_COPYRIGHT_NOTICE).toContain('National Council of Churches of Christ in the United States of America');
    expect(NRSVUE_COPYRIGHT_NOTICE).toContain('Copyright \u00a9 2021');
    expect(scriptureAttributionText('nrsvue')).toBe(NRSVUE_COPYRIGHT_NOTICE);
    expect(scriptureAttributionText('kjv')).toBe('Scripture: King James Version (KJV, Public Domain)');
    expect(scriptureAttributionText('nrsvue', true)).toContain('KJV');
    expect(scriptureAttributionText('nrsvue', true)).toContain('\u00b130-day');
  });

  test('gap_before emits seg-gap-before on leader, response, and amenMatch leader only', () => {
    const html = renderSegments([
      { type: 'leader', text: 'Petition one.' },
      { type: 'response', text: 'Lord Jesus, come soon.' },
      { type: 'leader', text: 'Petition two.', gap_before: true },
      { type: 'response', text: 'Refrain.', gap_before: true },
      { type: 'leader', text: 'Collect prayer. Amen.', gap_before: true },
    ], {});
    expect(html).toBe(
      '<p class="seg-leader">Petition one.</p>'
      + '<p class="seg-response">Lord Jesus, come soon.</p>'
      + '<p class="seg-leader seg-gap-before">Petition two.</p>'
      + '<p class="seg-response seg-gap-before">Refrain.</p>'
      + '<p class="seg-leader seg-gap-before">Collect prayer.</p>'
      + '<p class="seg-response">Amen.</p>',
    );
  });
});
