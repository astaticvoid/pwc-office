/**
 * Shared rendering functions — browser (app.js) and Node (cli/office.js).
 * All functions are pure (data in → HTML/value out, no DOM or network calls).
 *
 * The segment shapes walked here are declared once in office-types.d.ts and
 * referenced from both renderers (#147): a shape confusion fails at the call
 * site instead of surfacing as a runtime `undefined`.
 * @typedef {import('./office-types.d.ts').Segment} Segment
 * @typedef {import('./office-types.d.ts').TextSegment} TextSegment
 * @typedef {import('./office-types.d.ts').AltGroup} AltGroup
 * @typedef {import('./office-types.d.ts').AlternativesSegment} AlternativesSegment
 * @typedef {import('./office-types.d.ts').SectionValue} SectionValue
 */

// localStorage wrapper with error fallback (e.g. Node 26 sqlite lock or restricted iframe)
let _rawLs = null;
try {
  _rawLs = typeof localStorage !== 'undefined' ? localStorage : null;
} catch (_) {}

const _ls = {
  getItem: (k) => {
    try {
      return _rawLs ? _rawLs.getItem(k) : null;
    } catch (_) {
      return null;
    }
  },
  setItem: (k, v) => {
    try {
      if (_rawLs) _rawLs.setItem(k, v);
    } catch (_) {}
  },
};

// ── Constants ──────────────────────────────────────────────────────────────────

export const READING_RESPONSE = {
  type: 'alternatives',
  groups: [
    { label: 'I',   segments: [{ type: 'leader',   text: 'The word of the Lord.' },
                                { type: 'response', text: 'Thanks be to God.' }] },
    { label: 'II',  segments: [{ type: 'leader',   text: 'Hear what the Spirit is saying to the Church.' },
                                { type: 'response', text: 'Thanks be to God.' }] },
    { label: 'III', segments: [{ type: 'leader',   text: 'Holy wisdom, holy word.' },
                                { type: 'response', text: 'Thanks be to God.' }] },
  ],
};

// Biblical citations for canticles, shown below the canticle name in the panel.
export const CANTICLE_SOURCE = {
  // Keys match offices.json labels exactly (U+2019 curly apostrophe where needed).
  // Citations match the BAS verse selections printed in the book.
  'Bless the Lord':                          'The Song of the Three 29–34',
  'Great and Wonderful':                     'Revelation 15:3, 4',
  'Prayer of Habakkuk':                      'Habakkuk 3:2, 13a, 15–16, 17–19',
  'Song of Mary':                            'Luke 1:46–55',
  'Song of Zechariah':                       'Luke 1:68–79',
  'Song of Moses and Miriam':                'Exodus 15:1b–3, 6, 10, 13, 17',
  'Song of Manasseh':                        'Manasseh 1a, 2, 4, 6, 7ab, 9ac, 11, 12, 14b, 15b',
  'Song of Christ’s Glory':             'Philippians 2:5–11',
  'A Song of Baruch':                        'Baruch 5:5, 6c, 7–9',
  'A Song of Christ the Servant':            '1 Peter 2:21b–25',
  'A Song of Christ’s Appearing':       '1 Timothy 3:16; 6:15a, 16',
  'A Song of Christ’s Glory':           'Philippians 2:5–11',
  'A Song of David':                         '1 Chronicles 29:10b–13, 14b',
  'A Song of Deliverance':                   'Isaiah 12:2–6',
  'A Song of Ezekiel':                       'Ezekiel 36:24–26, 28b',
  'A Song of Faith':                         '1 Peter 1:3–5, 18, 19, 21',
  'A Song of God’s Assembled':          'Hebrews 12:22–24a, 28, 29',
  'A Song of God’s Children':           'Romans 8:2, 14, 15b–19',
  'A Song of God’s Chosen One':         'Isaiah 11:1, 2, 3b–4a, 6, 9',
  'A Song of God’s Grace':              'Ephesians 1:3–10',
  'A Song of God’s Love':               '1 John 4:7–11, 12b',
  'A Song of Hannah':                        '1 Samuel 2:1, 2, 3b–5, 7, 8',
  'A Song of Humility':                      'Hosea 6:1, 3–4, 6',
  'A Song of Jerusalem Our Mother':          'Isaiah 66:10, 11a, 12a, 12c, 13a, 14a, 14b',
  'A Song of Jonah':                         'Jonah 2:2–7, 9',
  'A Song of Judith':                        'Judith 16:13–16',
  'A Song of Peace':                         'Isaiah 2:3–5',
  'A Song of Pilgrimage':                    'Ecclesiasticus 51:13a, 13c–17, 20, 21a, 22b',
  'A Song of Praise':                        'Revelation 4:11; 5:9b, 10',
  'A Song of Redemption':                    'Colossians 1:13–18a, 19, 20a',
  'A Song of Repentance':                    '1 John 1:5–9',
  'A Song of Tobit':                         'Tobit 13:1, 3, 4, 6a',
  'A Song of Wisdom':                        'Wisdom 9:1–4, 9–11',
  'A Song of the Blessed':                   'Matthew 5:3–12',
  'A Song of the Bride':                     'Isaiah 61:10, 11; 62:1–3',
  'A Song of the Covenant':                  'Isaiah 42:5–8a',
  'A Song of the Heavenly City':             'Revelation 21:22–26; 22:1, 2b, d, 3b, 4',
  'A Song of the Holy City':                 'Revelation 21:1–5a',
  'A Song of the Justified':                 'Romans 4:24, 25; 5:1–5, 11',
  'A Song of the Lamb':                      'Revelation 19:1b, 2a, 5b, 6b, 7, 9b',
  'A Song of the Lord’s Anointed':      'Isaiah 61:1–3, 11, 6a',
  'A Song of the New Creation':              'Isaiah 43:15, 16, 18, 19, 20c, 21',
  'A Song of the New Jerusalem':             'Isaiah 60:1–3, 11a, 18, 19, 14b',
  'A Song of the Spirit':                    'Revelation 22:12–14, 16, 17',
  'A Song of the Wilderness':                'Isaiah 35:1, 2b–4a, 4c–6, 10',
  'A Song of the Word of the Lord':          'Isaiah 55:6–11',

  // Affirmations of Faith — rendered via renderAlternatives but not canticles.
  // Included with empty citations to suppress CANTICLE_SOURCE warning.
  "The Apostles\u2019 Creed": '',
  'Hear, O Israel': '',
};

// Rubrics suppressed as duplicates (ADR 0013): each is already emitted as the
// heading named in `duplicate` by renderSubsection / the app, in the same view
// and mode. The exemption lives at the thing it exempts: validate_render.cjs
// asserts the duplicate heading is in the rendered DOM, so a suppression whose
// heading stops being emitted fails rather than silently swallowing the rubric.
//
// "The Responsory is said or sung." and "The Litany is said or sung." are not
// on this list. They read like the same shape of duplicate, but checked
// against the actual upstream correspondence neither was ever raised there \u2014
// unlike this entry and the Affirmation-of-Faith case ADR 0013 also named,
// which do trace to specific requests. Absent that, ADR 0016 rule 1's default
// governs: they render, the same way "A Psalm is said or sung." does under
// ADR 0019 item 6. See ADR 0013's amendment note.
export const SKIP_RUBRICS = [
  { re: /^The Lord['\u2019]?s Prayer\.?\s*$/i, duplicate: "The Lord's Prayer" },
];

export function isSkippedRubric(text) {
  return SKIP_RUBRICS.some(e => e.re.test(text || ''));
}

// Exported so app.js can use them in collectToggleHtml without re-declaration.
export const SC_HEADER = /^(?:Additional\s+intercessions|After\s+a\s+period\s+of\s+silence\s+either\s+the\s+Collect)/i;
export const SC_FOOTER = /^the\s+Lord['’]s\s+Prayer/i;
export const SC_CONTINUES = /^(?:Morning|Evening)\s+Prayer\s+continues\s+with\s+the\s+Lord['’]s\s+Prayer/i;

// ── App-authored liturgical text register (ADR 0015) ─────────────────────────
// Rubrics the app authors rather than extracts, held to the same provenance
// standard as extracted text. Each entry records what the text is and what
// authorizes it; `source` uses the manifest vocabulary (PERMITTED_SOURCES in
// tools/validate_corrections.py). Call sites read from here rather than
// re-declaring the string.
//
// The bar for an entry is that no printed sentence stands behind it. A rubric
// the book prints belongs in the extracted data, and a wording review has
// settled reaches the page as a correction on that rubric (`adr0019-*` in
// data/corrections.json) — one sentence per rubric, in one place, with any
// divergence auditable against the source (#84, ADR 0019).
export const LITURGICAL_TEXT_REGISTER = {
  readingsPick: {
    text: 'One or two readings are read.',
    source: 'upstream-review',
    note: 'ADR 0019 item 7/#77: the settled short form announcing the choice, whatever the count. Both readings stay in the office in book order; the choice is carried by this rubric and the book\'s own transition after the first reading, not by a selector.',
  },
};

// Roman numerals and "Form X" labels don't need a repeated source heading inside the panel.
const SHORT_LABEL_RE = /^(?:Form\s+)?(?:I{1,3}|IV|V|VI{0,3}|IX|X)$/i;

export const ABBREV_TO_FILE = {
  'Gen':'Genesis','Ex':'Exodus','Lev':'Leviticus','Num':'Numbers','Dt':'Deuteronomy',
  'Jos':'Joshua','Jg':'Judges','Ruth':'Ruth','Ru':'Ruth','1 Sam':'1 Samuel','2 Sam':'2 Samuel',
  '1 Kgs':'1 Kings','2 Kgs':'2 Kings','1 Chr':'1 Chronicles','2 Chr':'2 Chronicles',
  'Ezra':'Ezra','Neh':'Nehemiah','Est':'Esther','Job':'Job','Ps':'Psalm',
  'Pr':'Proverbs','Ec':'Ecclesiastes','Song':'Song Of Songs','Is':'Isaiah',
  'Jer':'Jeremiah','Lam':'Lamentations','Ezek':'Ezekiel','Dan':'Daniel',
  'Hos':'Hosea','Jl':'Joel','Am':'Amos','Ob':'Obadiah','Jon':'Jonah',
  'Mic':'Micah','Nah':'Nahum','Hab':'Habakkuk','Zeph':'Zephaniah',
  'Hag':'Haggai','Zech':'Zechariah','Mal':'Malachi',
  'Mt':'Matthew','Mk':'Mark','Lk':'Luke','Jn':'John','Acts':'Acts',
  'Rom':'Romans','1 Cor':'1 Corinthians','2 Cor':'2 Corinthians',
  'Gal':'Galatians','Eph':'Ephesians','Phil':'Philippians','Col':'Colossians',
  '1 Th':'1 Thessalonians','2 Th':'2 Thessalonians','1 Tim':'1 Timothy',
  '2 Tim':'2 Timothy','Tit':'Titus','Philem':'Philemon','Heb':'Hebrews',
  'Jas':'James','1 Pet':'1 Peter','2 Pet':'2 Peter','1 Jn':'1 John',
  '2 Jn':'2 John','3 Jn':'3 John','Jude':'Jude','Rev':'Revelation',
  'Tob':'Tobit','Jdt':'Judith','Wis':'Wisdom Of Solomon','Sir':'Sirach',
  'Bar':'Baruch','1 Macc':'1 Maccabees','2 Macc':'2 Maccabees','2 Esd':'2 Esdras',
};

// Labels for secondary observance markers in day metadata (ADR 0017).
// Maps lectionary observance tags to their authorized human-readable titles.
export const MARKER_LABELS = {
  fast_day: 'Day of discipline and self-denial',
  season_of_creation: 'Season of Creation',
  octave_of_christmas: 'Within the Octave of Christmas',
  octave_of_easter: 'Within the Octave of Easter',
  week_of_prayer_for_christian_unity: 'Week of Prayer for Christian Unity',
  national_indigenous_day_of_prayer: 'National Indigenous Day of Prayer',
  freedom_sunday: 'Freedom Sunday',
  world_day_of_prayer: 'World Day of Prayer',
  vocations_sunday: 'Vocations Sunday',
  jerusalem_holy_land_sunday: 'Jerusalem and the Holy Land Sunday',
  journee_nationale_des_patriotes: 'Journée nationale des patriotes',
  victoria_day: 'Victoria Day',
  easter_eve: 'Easter Eve',
  canada_day: 'Canada Day',
  labour_day: 'Labour Day',
  harvest_thanksgiving: 'Harvest Thanksgiving',
  thanksgiving_day: 'Thanksgiving Day',
  dedication_sunday: 'Dedication Sunday',
  remembrance_sunday: 'Remembrance Sunday',
  remembrance_day: 'Remembrance Day',
  new_year_day: "New Year's Day",
  accession_day: 'Accession Day',
  emancipation_sunday: 'Emancipation Sunday',
  ascension_sunday_option: 'Ascension Sunday',
};

/** Format an internal season key for human display (e.g. 'AllSaints' → 'All Saints'). */
export function formatSeasonLabel(season) {
  if (season === 'OrdinaryTime') return 'Ordinary Time';
  if (season === 'AllSaints') return 'All Saints';
  return season;
}

// `obsToggle` is whether the observance toggle above the meta row already
// offers the evening's observances as buttons. When it does, the eve marker
// is redundant — its name is already the alternate button — so it is dropped.
// On the office that carries no alternate (e.g. the morning of a June-6 style
// eve day) the toggle is absent and the marker stays, so the other day is still
// named.
export function dayMarkers(day, activeName, isEve, obsToggle) {
  const markers = (day.observances || []).flatMap(entry => {
    let tag = '';
    let label = '';
    let colour;

    if (typeof entry === 'object' && entry !== null) {
      tag = entry.tag || '';
      label = entry.name || MARKER_LABELS[tag] || tag;
      colour = entry.colour || undefined;
    } else if (typeof entry === 'string') {
      tag = entry;
      if (tag.startsWith('eve_of:')) {
        label = 'Eve of ' + tag.slice(7);
        if (obsToggle || label === activeName) return [];
      } else {
        label = MARKER_LABELS[tag];
      }
    }

    if (!label) return [];
    return colour ? [{ text: label, colour }] : [{ text: label }];
  });
  // A commemoration the day keeps without being named for it — Thomas Becket
  // under the Holy Innocents. The title names the day; this names who else it
  // remembers. A co-equal one is in the title instead (#129).
  for (const c of day.commemorations || []) {
    if (!c.coequal) markers.push(c.colour ? { text: c.name, colour: c.colour } : { text: c.name });
  }
  // The eve took the title, so the day's own commemoration would otherwise
  // vanish from a header that still carries its fast and still opens its
  // biography. Each office names the other's day: the eve on the morning,
  // the commemoration on the evening — unless the observance toggle already
  // names the commemoration as its primary button.
  if (isEve && day.name && day.name !== activeName && !obsToggle) {
    markers.unshift(day.colour ? { text: day.name, colour: day.colour } : { text: day.name });
  }
  return markers;
}

// ── Utility ────────────────────────────────────────────────────────────────────

export function esc(s) {
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

/**
 * Remove editorial-marking brackets ([[ and ]]) from a reading whose matching
 * partner lies outside the reading. The vendored NRSVue text marks passages
 * absent from the earliest manuscripts (e.g. Jn 7:53–8:11, the Mark 16
 * longer/short endings) with [[ … ]], and a reading that ends just before one
 * (Jn 7:52 → “…Galilee.” [[) or starts inside one carries a dangling marker
 * with no printed meaning. A pair fully inside the reading is kept.
 * Returns a new array; verse objects are untouched, only text is rewritten.
 * @param {Array<{ch:number, v:number, text:string}>} verses
 * @returns {Array<{ch:number, v:number, text:string}>}
 */
export function stripDanglingEditorsBrackets(verses) {
  let combined = '';
  const sep = '\u0001';
  for (const v of verses) combined += v.text + sep;
  const matched = new Set(); // character offsets of bracket-pair markers kept
  const stack = [];
  for (let i = 0; i < combined.length - 1; i++) {
    if (combined[i] === '[' && combined[i + 1] === '[') {
      stack.push(i);
      i++;
    } else if (combined[i] === ']' && combined[i + 1] === ']') {
      if (stack.length) {
        const open = stack.pop();
        matched.add(open);
        matched.add(i);
      }
      i++;
    }
  }
  // `matched` holds the two-character start offsets of every kept [[ and ]].
  // Any [[ or ]] not in `matched` is dangling and is stripped from its verse.
  const result = [];
  let base = 0; // combined offset where the current verse starts
  for (let vi = 0; vi < verses.length; vi++) {
    const v = verses[vi];
    let out = '';
    for (let j = 0; j < v.text.length; ) {
      const off = base + j;
      const two = combined.slice(off, off + 2);
      if ((two === '[[' || two === ']]') && !matched.has(off)) {
        j += 2;
        continue;
      }
      out += v.text[j];
      j++;
    }
    result.push({ ch: v.ch, v: v.v, text: out });
    base += v.text.length + sep.length;
  }
  return result;
}

export function parseDate(s) { return s ? new Date(s + 'T00:00:00Z') : null; }

// Wrap [word * ] in a nowrap group so the asterisk never orphans at a line end.
// Applied to a single escaped line, before it is wrapped in any element (see
// transformSaidLine), so the word class can never reach into a tag and re-emit
// its markup as visible text (#76).
function bindMidpoints(text) {
  return text.replace(/(\S+)(\s*)\*/g, (_, word, sp) =>
    `<span class="midpoint-group">${word}${sp}<span class="midpoint">*</span></span>`);
}

// The printed book italicises the placeholder N (e.g. "May N our bishop
// and all bishops"); a plain capital "N" reads as a typo. The 2 standalone-N
// instances in offices.json are both this placeholder.
function italicisePlaceholderN(text) {
  return text.replace(/\bN\b(?=[ ,.])/g, '<em>N</em>');
}

// The two said-text transforms — midpoint nowrap and placeholder-N italics —
// run here, on one escaped line, before any element wraps it. Running them over
// assembled HTML instead lets a regex match part of a tag and splice it into the
// output as visible text (#76).
function transformSaidLine(escaped) {
  return italicisePlaceholderN(bindMidpoints(escaped));
}

// A blank line in the source is a stanza break. It gets a box of its own: the
// lines are block spans, and an empty one generates no line box, so a break
// rendered as an empty line would have zero height (#119).
const STANZA_BREAK = '<span class="stanza-break"></span>';
const BREAK = Symbol('stanza break');

// Runs of blank lines collapse to one break and the ends carry none, so a stray
// blank in the data cannot open a double gap or push the first line down. Both
// said-text paths split here, so they break in the same places (#121).
function stanzaLines(text) {
  const lines = [];
  for (const raw of text.split('\n')) {
    if (raw.trim() === '') {
      if (lines.length && lines[lines.length - 1] !== BREAK) lines.push(BREAK);
    } else {
      lines.push(raw);
    }
  }
  if (lines[lines.length - 1] === BREAK) lines.pop();
  return lines;
}

// Prose said texts keep their line breaks through `white-space: pre-wrap`
// rather than one block per line, so a blank line already renders — but as a
// line box, which is the reading face's line height rather than the stanza
// token. The break element is the same size wherever the text is set.
export function formatProseText(text) {
  const lines = stanzaLines(text);
  return lines.reduce((out, l, i) => {
    if (l === BREAK) return out + STANZA_BREAK;
    return out + (i > 0 && lines[i - 1] !== BREAK ? '\n' : '') + transformSaidLine(esc(l));
  }, '');
}

// Verse second-halves (psalm/canticle/invitatory line-pairs) are physically
// indented in the source. Two independent signals mark a continuation line:
// a leading space (extraction's geometry-derived indent marker — see
// spans_to_typed_lines in tools/extract_office_styles.py) or the previous
// line ending in the psalter's "*" mid-verse marker (canticle/psalm text,
// where the marker itself survives but the leading space does not).
// `prefix` is trusted HTML placed inside the first line's block — a psalm verse
// number belongs on the same line as the text it numbers, and the lines are
// block boxes, so an inline prefix outside them would sit on a line of its own.
// `suffix` is the mirror of `prefix`: appended inside the last line's block
// rather than after it, for the same reason — an inline suffix outside a
// block box would sit on a line of its own (used to bracket a psalm verse
// ADR 0019 item 8 marks omittable).
export function formatLiturgicalText(text, prefix = '', suffix = '') {
  // Dropping the leading blanks also keeps `prefix` on a real line.
  const lines = stanzaLines(text);
  if (lines.length < 2) return prefix + transformSaidLine(esc(lines[0] ?? '')) + suffix;
  let prevEndsWithStar = false;
  return lines.map((l, i) => {
    // A break interrupts the caesura pairing: the line after it starts a new
    // stanza, so it is a full verse however the line before it ended.
    if (l === BREAK) { prevEndsWithStar = false; return STANZA_BREAK; }
    const hasLeadingSpace = l.startsWith(' ');
    const indented = hasLeadingSpace || prevEndsWithStar;
    const clean = hasLeadingSpace ? l.slice(1) : l;
    prevEndsWithStar = clean.trimEnd().endsWith('*');
    const html = (i === 0 ? prefix : '') + transformSaidLine(esc(clean)) + (i === lines.length - 1 ? suffix : '');
    // One block per line rather than <br>-joined spans, so each line can carry
    // a hanging indent: a wrapped full verse tucks under itself instead of
    // landing at the half-verse offset and imitating one.
    return indented
      ? `<span class="verse-cont">${html}</span>`
      : `<span class="verse-line">${html}</span>`;
  }).join('');
}

// ── Date / season ─────────────────────────────────────────────────────────────

export function seasonOf(dateStr, bounds, officeType) {
  if (!dateStr || typeof dateStr !== 'string') return 'OrdinaryTime';
  if (bounds?.years) {
    const y = dateStr.slice(0, 4);
    const prevY = String(Number(y) - 1);
    const by = bounds.years[y] || {};
    const prevBy = bounds.years[prevY] || {};
    if (officeType === 'ep' && dateStr.slice(5) === '12-24' && (by.christmas || by.advent_i)) return 'Christmas';
    if (by.christmas && dateStr >= by.christmas) return 'Christmas';
    if (by.advent_i && dateStr >= by.advent_i) return 'Advent';
    if (by.all_saints && dateStr >= by.all_saints) return 'AllSaints';
    if (by.trinity_sunday && dateStr > by.trinity_sunday) return 'OrdinaryTime';
    if (by.pentecost && dateStr >= by.pentecost) return 'Pentecost';
    if (by.easter && dateStr >= by.easter) return 'Easter';
    const passionStart = by.passiontide || by.palm_sunday;
    if (passionStart && dateStr >= passionStart) return 'Passiontide';
    if (by.ash_wednesday && dateStr >= by.ash_wednesday) return 'Lent';
    if (by.epiphany && dateStr >= by.epiphany) return 'Epiphany';
    // Days in early January before Epiphany are in Christmastide from previous year
    if (prevBy.christmas && by.epiphany && dateStr < by.epiphany) return 'Christmas';
    return 'OrdinaryTime';
  }

  const d = parseDate(dateStr);
  const passionStart = parseDate(bounds.passiontide || bounds.palm_sunday);
  if (officeType === 'ep' && dateStr.slice(5) === '12-24') return 'Christmas';
  if (parseDate(bounds.christmas_ii)  && d >= parseDate(bounds.christmas_ii))  return 'Christmas';
  if (parseDate(bounds.advent_ii)     && d >= parseDate(bounds.advent_ii))     return 'Advent';
  if (parseDate(bounds.all_saints)    && d >= parseDate(bounds.all_saints))    return 'AllSaints';
  if (parseDate(bounds.trinity_sunday) && d > parseDate(bounds.trinity_sunday)) return 'OrdinaryTime';
  if (parseDate(bounds.pentecost)     && d >= parseDate(bounds.pentecost))     return 'Pentecost';
  if (parseDate(bounds.easter)        && d >= parseDate(bounds.easter))        return 'Easter';
  if (passionStart                    && d >= passionStart)                    return 'Passiontide';
  if (parseDate(bounds.ash_wednesday) && d >= parseDate(bounds.ash_wednesday)) return 'Lent';
  if (parseDate(bounds.epiphany)      && d >= parseDate(bounds.epiphany))      return 'Epiphany';
  if (parseDate(bounds.christmas)     && d >= parseDate(bounds.christmas))     return 'Christmas';
  if (parseDate(bounds.advent_i)      && d >= parseDate(bounds.advent_i))      return 'Advent';
  return 'OrdinaryTime';
}

export function officeFormSeason(dateStr, bounds, officeType) {
  if (!dateStr || typeof dateStr !== 'string') return 'OrdinaryTime';
  if (bounds?.years) {
    const y = dateStr.slice(0, 4);
    const prevY = String(Number(y) - 1);
    const by = bounds.years[y] || {};
    const prevBy = bounds.years[prevY] || {};
    if (officeType === 'ep' && dateStr.slice(5) === '12-24' && (by.christmas || by.advent_i)) return 'Christmas';
    if (by.christmas && dateStr >= by.christmas) return 'Christmas';
    if (by.advent_i && dateStr >= by.advent_i) return 'Advent';
    if (by.all_saints && dateStr >= by.all_saints) return 'AllSaints';
    if (by.trinity_sunday && dateStr > by.trinity_sunday) return 'OrdinaryTime';
    const pentecostFormStart = by.ascension || by.pentecost;
    if (pentecostFormStart && dateStr >= pentecostFormStart) return 'Pentecost';
    if (by.easter && dateStr >= by.easter) return 'Easter';
    const passionStart = by.passiontide || by.palm_sunday;
    if (passionStart && dateStr >= passionStart) return 'Passiontide';
    if (by.ash_wednesday && dateStr >= by.ash_wednesday) return 'Lent';
    if (by.presentation && dateStr > by.presentation) return 'OrdinaryTime';
    if (by.epiphany && dateStr >= by.epiphany) return 'Epiphany';
    // Days in early January before Epiphany are in Christmastide from previous year
    if (prevBy.christmas && by.epiphany && dateStr < by.epiphany) return 'Christmas';
    return 'OrdinaryTime';
  }

  const d = parseDate(dateStr);
  const passionStart      = parseDate(bounds.passiontide || bounds.palm_sunday);
  const pentecostFormStart = parseDate(bounds.ascension || bounds.pentecost);
  const trinityEnd        = parseDate(bounds.trinity_sunday);
  if (officeType === 'ep' && dateStr.slice(5) === '12-24') return 'Christmas';
  if (parseDate(bounds.christmas_ii)  && d >= parseDate(bounds.christmas_ii))  return 'Christmas';
  if (parseDate(bounds.advent_ii)     && d >= parseDate(bounds.advent_ii))     return 'Advent';
  if (parseDate(bounds.all_saints)    && d >= parseDate(bounds.all_saints))    return 'AllSaints';
  if (trinityEnd                      && d > trinityEnd)                       return 'OrdinaryTime';
  if (pentecostFormStart              && d >= pentecostFormStart)              return 'Pentecost';
  if (parseDate(bounds.easter)        && d >= parseDate(bounds.easter))        return 'Easter';
  if (passionStart                    && d >= passionStart)                    return 'Passiontide';
  if (parseDate(bounds.ash_wednesday) && d >= parseDate(bounds.ash_wednesday)) return 'Lent';
  if (parseDate(bounds.presentation)  && d > parseDate(bounds.presentation))   return 'OrdinaryTime';
  if (parseDate(bounds.epiphany)      && d >= parseDate(bounds.epiphany))      return 'Epiphany';
  if (parseDate(bounds.christmas)     && d >= parseDate(bounds.christmas))     return 'Christmas';
  if (parseDate(bounds.advent_i)      && d >= parseDate(bounds.advent_i))      return 'Advent';
  return 'OrdinaryTime';
}

const WEEK_MS = 7 * 24 * 3600 * 1000;
const DAY_MS  = 24 * 3600 * 1000;

function addUtcDays(d, days) {
  return new Date(d.getTime() + days * DAY_MS);
}

function yearBoundsSlice(dateStr, bounds) {
  if (!bounds?.years || !dateStr) return { by: {}, prevBy: {} };
  const y = dateStr.slice(0, 4);
  const prevY = String(Number(y) - 1);
  return { by: bounds.years[y] || {}, prevBy: bounds.years[prevY] || {} };
}

// Returns 0-based week index within the season (0 = first week, 1 = second, …).
export function seasonWeekIndex(dateStr, season, bounds) {
  if (!dateStr || typeof dateStr !== 'string') return 0;
  const d = parseDate(dateStr);
  let startStr = null;
  if (bounds?.years) {
    const { by, prevBy } = yearBoundsSlice(dateStr, bounds);
    if (season === 'Christmas') {
      startStr = by.christmas && dateStr >= by.christmas ? by.christmas : (prevBy.christmas || bounds.christmas);
    } else if (season === 'Advent') {
      startStr = by.advent_i || bounds.advent_i;
    } else if (season === 'Easter') {
      startStr = by.easter || bounds.easter;
    } else if (season === 'Lent') {
      startStr = by.ash_wednesday || bounds.ash_wednesday;
    } else if (season === 'Epiphany') {
      startStr = by.epiphany || bounds.epiphany;
    } else if (season === 'AllSaints') {
      startStr = by.all_saints || bounds.all_saints;
    } else if (season === 'Passiontide') {
      startStr = (by.passiontide || by.palm_sunday) || (bounds.passiontide || bounds.palm_sunday);
    } else if (season === 'Pentecost') {
      startStr = (by.ascension || by.pentecost) || (bounds.ascension || bounds.pentecost);
    }
  } else {
    const starts = {
      Easter:      bounds?.easter,
      Lent:        bounds?.ash_wednesday,
      Epiphany:    bounds?.epiphany,
      Christmas:   bounds?.christmas,
      AllSaints:   bounds?.all_saints,
      Advent:      bounds?.advent_i,
      Passiontide: bounds?.passiontide || bounds?.palm_sunday,
      Pentecost:   bounds?.ascension   || bounds?.pentecost,
    };
    startStr = starts[season] || null;
  }
  const start = parseDate(startStr);
  if (!start || !d) return 0;
  return Math.floor((d.getTime() - start.getTime()) / WEEK_MS);
}

/**
 * Returns the 0-based period index within a seasonal form's `seasonal_collects`
 * matching the liturgical calendar headings printed in PWC.
 */
export function seasonalCollectPeriodIndex(dateStr, season, bounds) {
  if (!dateStr || typeof dateStr !== 'string') return 0;
  const d = parseDate(dateStr);
  if (!d) return 0;
  const { by, prevBy } = yearBoundsSlice(dateStr, bounds);

  if (season === 'Advent') {
    const yearPrefix = dateStr.slice(0, 4) + '-';
    const flatAdvent = [bounds?.advent_i, bounds?.advent_ii, bounds?.advent_iii]
      .filter(Boolean)
      .find(s => s.startsWith(yearPrefix)) || bounds?.advent_i;
    const adventI = parseDate(by.advent_i || flatAdvent);
    if (!adventI) return 0;
    if (d < adventI) return 0; // Week of the Reign of Christ
    return 1 + Math.floor((d.getTime() - adventI.getTime()) / WEEK_MS);
  }

  if (season === 'Christmas') {
    const isDec = dateStr.slice(5, 7) === '12';
    const flatList = [bounds?.christmas, bounds?.christmas_ii, bounds?.christmas_iii].filter(Boolean);
    const flatChristmas = isDec
      ? (flatList.find(s => s.startsWith(dateStr.slice(0, 4) + '-12')) || bounds?.christmas)
      : (flatList.filter(s => s <= dateStr).pop() || bounds?.christmas);
    const christmas = parseDate(
      isDec ? (by.christmas || flatChristmas) : (prevBy.christmas || flatChristmas),
    );
    if (!christmas) return 0;
    if (d < christmas) return 0; // Christmas Eve
    const sun1 = addUtcDays(christmas, 7 - christmas.getUTCDay());
    const sun2 = addUtcDays(sun1, 7);
    if (d < sun1) return 1; // Christmas until First Sunday after Christmas
    if (d < sun2) return 2; // Week of First Sunday after Christmas
    return 3;               // Week of Second Sunday after Christmas
  }

  if (season === 'Epiphany') {
    const baptism = parseDate(by.baptism_of_the_lord || bounds?.baptism_of_the_lord || by.epiphany || bounds?.epiphany);
    const pres    = parseDate(by.presentation || bounds?.presentation);
    if (pres && d >= pres) return 3; // Presentation
    if (!baptism) return 0;
    if (d < baptism) return 0;       // Week of Epiphany (Jan 6 to Baptism)
    if (d < addUtcDays(baptism, 7)) return 1; // Week of the Baptism of Christ
    return 2;                        // Between the Baptism of Christ and Presentation
  }

  if (season === 'Lent') {
    const ash = parseDate(by.ash_wednesday || bounds?.ash_wednesday);
    if (!ash) return 0;
    const lent2 = addUtcDays(ash, 11); // Ash Wed + 4d = Lent 1, + 11d = Lent 2
    if (d < lent2) return 0;
    return 1 + Math.floor((d.getTime() - lent2.getTime()) / WEEK_MS);
  }

  if (season === 'Passiontide') {
    const palm   = parseDate(by.palm_sunday || bounds?.palm_sunday);
    const easter = parseDate(by.easter || bounds?.easter);
    const goodFriday = easter ? addUtcDays(easter, -2) : (palm ? addUtcDays(palm, 5) : null);
    if (palm && d < palm) return 0;             // The Week of Lent 5
    if (goodFriday && d < goodFriday) return 1; // Palm/Passion Sunday to Good Friday
    if (goodFriday && d >= goodFriday) return 2; // Good Friday to Easter Vigil
    return 0;
  }

  if (season === 'Easter') {
    const easter = parseDate(by.easter || bounds?.easter);
    if (!easter || d < easter) return 0;
    return Math.floor((d.getTime() - easter.getTime()) / WEEK_MS);
  }

  if (season === 'Pentecost') {
    const asc  = parseDate(by.ascension || bounds?.ascension);
    const pent = parseDate(by.pentecost || bounds?.pentecost);
    const trin = parseDate(by.trinity_sunday || bounds?.trinity_sunday);
    if (trin && d >= trin) return 3; // The Week of Trinity Sunday
    if (pent && d >= pent) return 2; // Pentecost to Trinity Sunday
    if (asc) {
      const sunAfterAsc = addUtcDays(asc, (7 - asc.getUTCDay()) % 7 || 7);
      return d < sunAfterAsc ? 0 : 1;
    }
    return 0;
  }

  if (season === 'AllSaints') {
    const yNum = Number(dateStr.slice(0, 4));
    const nov6 = new Date(Date.UTC(yNum, 10, 6));
    const sunNov6_12  = addUtcDays(nov6, (7 - nov6.getUTCDay()) % 7);
    const sunNov13_19 = addUtcDays(sunNov6_12, 7);
    const adventI = parseDate(by.advent_i || bounds?.advent_i);
    const reignOfChrist = (adventI && adventI.getUTCFullYear() === yNum)
      ? addUtcDays(adventI, -7)
      : addUtcDays(sunNov13_19, 7);
    if (d >= reignOfChrist) return 3; // The Reign of Christ to the First Sunday of Advent
    if (d >= sunNov13_19) return 2;   // Week of Sunday between 13 and 19 Nov
    if (d >= sunNov6_12) return 1;    // Week of Sunday between 6 and 12 Nov
    return 0;                         // Week of All Saints
  }

  return seasonWeekIndex(dateStr, season, bounds);
}

// Filter seasonal_collects to the period matching weekIdx.
export function filterSeasonalCollects(segs, weekIdx) {
  const pre = [], groups = [], post = [];
  let cur = null;
  for (const seg of segs) {
    if (seg.type === 'rubric' && SC_FOOTER.test(seg.text)) continue;
    if (seg.type === 'rubric' && SC_CONTINUES.test(seg.text)) {
      post.push(seg);
      continue;
    }
    const isPeriodMarker = seg.type === 'rubric' && !SC_HEADER.test(seg.text);
    if (isPeriodMarker) {
      if (cur !== null) groups.push(cur);
      cur = [seg];
    } else {
      if (cur === null) pre.push(seg);
      else cur.push(seg);
    }
  }
  if (cur !== null) groups.push(cur);

  if (!groups.length) return [...pre, ...post];

  const preRubrics  = pre.filter(s => s.type === 'rubric');
  const week0Content = pre.filter(s => s.type !== 'rubric');

  if (week0Content.length) {
    if (weekIdx <= 0) return [...preRubrics, ...week0Content, ...post];
    return [...preRubrics, ...groups[Math.min(weekIdx - 1, groups.length - 1)], ...post];
  } else {
    return [...preRubrics, ...(groups[Math.min(weekIdx, groups.length - 1)] || []), ...post];
  }
}

export function formKey(season, officeType, weekday) {
  let s = season.toLowerCase();
  if (s === 'ordinarytime') {
    const days = ['sunday','monday','tuesday','wednesday','thursday','friday','saturday'];
    s = 'ordinary-' + days[weekday];
  }
  return s + '-' + officeType;
}

// ── Citation parsing ──────────────────────────────────────────────────────────

// The books whose verses are keyed under a single chapter, taken from the
// bundled corpus — every other book in data/translations/kjv/ has more.
export const SINGLE_CHAPTER_BOOKS = new Set([
  '2 John', '3 John', 'Jude', 'Obadiah', 'Philemon',
]);

export function parseCitation(rawCitation) {
  let citation = rawCitation;
  // Strip leading "or " / "Or " from alternative reading options.
  citation = citation.replace(/^[Oo]r\s+/, '');
  const orIdx = citation.indexOf(' or ');
  if (orIdx >= 0) citation = citation.slice(0, orIdx).trim();
  citation = citation.trim();

  let s = citation, prefix = '';
  if (s.length > 2 && s[0] >= '1' && s[0] <= '4' && s[1] === ' ') { prefix = s.slice(0, 2); s = s.slice(2); }

  let numStart = -1;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if ((c >= '0' && c <= '9') || c === ':') { numStart = i; break; }
  }
  if (numStart < 0) return null;

  const rawAbbrev = (prefix + s.slice(0, numStart)).trim();
  const abbrev = ABBREV_TO_FILE[rawAbbrev] ? rawAbbrev : rawAbbrev;
  let rest = s.slice(numStart).trim();
  const file = ABBREV_TO_FILE[abbrev];
  if (!file) return null;
  // A colonless range is ambiguous, and the book is what resolves it: in a
  // single-chapter book the numbers are verses ("Jude 17-25"), anywhere else
  // they are a whole chapter ("Mt 5"). Only the first case is handled here —
  // those verses are keyed under chapter 1, so lookup needs the chapter
  // supplied and the flag lets display strip it again (#110). A whole chapter
  // falls through with its range intact, for parseRanges to express (#112).
  const chapterInferred = SINGLE_CHAPTER_BOOKS.has(file) && rest !== '' && !rest.includes(':');
  if (chapterInferred) rest = '1:' + rest;
  return { abbrev, file, rest, chapterInferred };
}

export function expandCitationForDisplay(rawCitation) {
  return rawCitation.split(' or ').map(part => {
    const p = parseCitation(part.trim());
    if (!p) return part.trim();
    const rest = p.chapterInferred ? p.rest.replace(/^1:/, '') : p.rest;
    return `${p.file}${rest ? ' ' + rest : ''}`;
  }).join(' or ');
}

/**
 * Parse a chapter:verse range string (e.g. "1:1-10, 2:3—3:5") into an array of range objects.
 * Handles em-dash cross-chapter ranges and comma-delimited multi-ranges.
 * @param {string} s - verse range string after the book abbreviation
 * @returns {Array<{startCh, startV, endCh, endV}>}
 */
export function parseRanges(s) {
  s = s.replace(/—/g, '§');
  const parts = s.split('§');
  const ranges = [];
  let currentCh = 0;
  for (let pi = 0; pi < parts.length; pi++) {
    const subParts = parts[pi].trim().split(',');
    for (let si = 0; si < subParts.length; si++) {
      let sub = subParts[si].trim().replace(/^\(|\)$/g, '');
      if (!sub) continue;
      const colon = sub.indexOf(':');
      if (colon >= 0) { currentCh = parseInt(sub.slice(0, colon)); sub = sub.slice(colon + 1); }
      if (!currentCh) continue;
      const isCrossChapterStart = pi < parts.length - 1 && si === subParts.length - 1;
      const [startV, endV] = parseVerseRange(sub);
      if (!startV) continue;
      if (isCrossChapterStart) {
        const [endCh, endVerse] = parseChapterVerse(parts[pi + 1].trim(), currentCh);
        ranges.push({ startCh: currentCh, startV, endCh, endV: endVerse });
        parts[pi + 1] = consumeLeadingRef(parts[pi + 1]);
        currentCh = endCh;
      } else {
        ranges.push({ startCh: currentCh, startV, endCh: currentCh, endV });
      }
    }
  }
  return ranges;
}

export function parseVerseRange(s) {
  s = s.trim();
  const dash = s.indexOf('-');
  if (dash >= 0) return [parseVerseNum(s.slice(0, dash)), parseVerseNum(s.slice(dash + 1))];
  const v = parseVerseNum(s);
  return [v, v];
}

function parseVerseNum(s) {
  const n = parseInt(s.trim().replace(/[abc]$/, ''));
  return isNaN(n) ? 0 : n;
}

export function parseChapterVerse(s, defaultCh) {
  s = s.trim();
  const comma = s.indexOf(',');
  if (comma >= 0) s = s.slice(0, comma).trim();
  const colon = s.indexOf(':');
  if (colon >= 0) return [parseInt(s.slice(0, colon)), parseVerseNum(s.slice(colon + 1))];
  return [defaultCh, parseVerseNum(s)];
}

function consumeLeadingRef(s) {
  s = s.trim();
  const comma = s.indexOf(',');
  return comma >= 0 ? s.slice(comma + 1).trim() : '';
}

/**
 * Extract verse objects with chapter info for a single range from a loaded book JSON.
 * @returns {Array<{ch:number, v:number, text:string}>}
 */
export function extractVersesWithChapter(book, range) {
  const lines = [];
  for (let ch = range.startCh; ch <= range.endCh; ch++) {
    const chData = book[String(ch)];
    if (!chData) continue;
    const startV = ch === range.startCh ? range.startV : 1;
    const maxV = Math.max(...Object.keys(chData).map(Number));
    const endV = ch === range.endCh ? range.endV : maxV;
    for (let v = startV; v <= endV; v++) {
      const txt = chData[String(v)];
      if (txt !== undefined && String(txt).trim()) lines.push({ ch, v, text: txt });
    }
  }
  return lines;
}

/**
 * Render a chapter's verses as HTML paragraphs.
 * @param {Array<{ch?:number, v:number, text:string}>} chVerses - verses in chapter order
 * @param {number} chNum - chapter number
 * @param {Array<number>|null} breaks - sorted first-verse of each paragraph
 * @returns {string} HTML paragraphs
 */
export function renderChapterHtml(chVerses, chNum, breaks) {
  const nonEmptyVerses = chVerses.filter(v => v && v.text && String(v.text).trim());
  if (!nonEmptyVerses.length) return '';
  const firstV = nonEmptyVerses[0].v;
  const renderVerse = (v) => {
    const num = (v.v === 1 && firstV === 1) ? '' : `<sup class="verse-num">${v.v}</sup>\u00A0`;
    return `${num}${esc(v.text)}`;
  };
  const chDrop = firstV === 1 ? `<span class="scripture-ch-num">${chNum}</span> ` : '';
  const blocks = [];

  if (!breaks || breaks.length === 0) {
    blocks.push(`<p class="scripture-block">${chDrop}${nonEmptyVerses.map(renderVerse).join(' ')}</p>`);
    return blocks.join('\n');
  }

  const sortedBreaks = [...breaks].sort((a, b) => a - b);
  if (sortedBreaks.length === 0 || sortedBreaks[0] > 1) {
    sortedBreaks.unshift(1);
  }
  for (let i = 0; i < sortedBreaks.length; i++) {
    const paraStart = sortedBreaks[i];
    const paraEnd = i + 1 < sortedBreaks.length ? sortedBreaks[i + 1] - 1 : Infinity;
    const paraVerses = nonEmptyVerses.filter(v => v.v >= paraStart && v.v <= paraEnd);
    if (paraVerses.length > 0) {
      const prefix = i === 0 ? chDrop : '';
      blocks.push(`<p class="scripture-block">${prefix}${paraVerses.map(renderVerse).join(' ')}</p>`);
    }
  }
  return blocks.join('\n');
}

/**
 * Build HTML for verses grouped by paragraph boundaries.
 * @param {Array<{ch:number, v:number, text:string}>} verses
 * @param {Object|null} paraMap - book-level map: {chapter: [firstVerseOfEachParagraph]}
 * @returns {string} HTML
 */
export function buildParagraphHtml(verses, paraMap) {
  const cleanedVerses = stripDanglingEditorsBrackets(verses);
  const chapterOrder = [];
  const byChapter = {};
  for (const v of cleanedVerses) {
    if (!byChapter[v.ch]) {
      byChapter[v.ch] = [];
      chapterOrder.push(v.ch);
    }
    byChapter[v.ch].push(v);
  }

  const blocks = [];
  for (const ch of chapterOrder) {
    const chVerses = byChapter[ch];
    blocks.push(renderChapterHtml(chVerses, ch, (paraMap && (paraMap[ch] || paraMap[String(ch)])) || null));
  }
  return blocks.join('\n');
}

// Monotonic ID salt: keeps tab/panel IDs unique when the same contextKey
// renders twice in one document (two lessons → 'reading_response', primary
// + alternate → 'doxology'). stateKey/data-key stay shared so cross-block
// tab sync and localStorage persistence are unchanged.
let _altUid = 0;

/**
 * Render a tabbed alternatives block for scripture citations containing ' or '.
 * In print and book mode, .alt-tabs are hidden and all panels are shown;
 * an .alt-source header preserves citation provenance in each panel.
 * @param {string[]} parts
 * @param {(cit: string, label: string) => string} renderContent
 * @returns {string} HTML string
 */
function renderScriptureChoiceTabs(parts, renderContent) {
  const stateKey = 'pwc-alt-reading-' + parts.join('-');
  const savedIdx = parseInt(_ls.getItem(stateKey) || '0');
  const activeIdx = Math.min(Math.max(0, savedIdx), parts.length - 1);
  const idBase = stateKey.replace(/[^a-zA-Z0-9-]/g, '_') + '-' + (++_altUid);

  const tabsHtml = parts.map((cit, i) => {
    const label = expandCitationForDisplay(cit);
    const isActive = i === activeIdx;
    return `<button class="alt-tab${isActive ? ' alt-tab-active' : ''}" role="tab" aria-selected="${isActive}" aria-controls="${idBase}-panel-${i}" id="${idBase}-tab-${i}" data-idx="${i}" data-key="${esc(stateKey)}">${esc(label)}</button>`;
  }).join('');

  const panelsHtml = parts.map((cit, i) => {
    const label = expandCitationForDisplay(cit);
    const content = renderContent(cit, label);
    const isHidden = i !== activeIdx;
    return `<div class="alt-panel${isHidden ? ' alt-panel-hidden' : ''}" role="tabpanel" id="${idBase}-panel-${i}" aria-labelledby="${idBase}-tab-${i}" data-idx="${i}"><p class="alt-source">${esc(label)}</p>${content}</div>`;
  }).join('');

  return `<div class="alt-block"><div class="alt-tabs" role="tablist">${tabsHtml}</div>${panelsHtml}</div>`;
}

export const NRSVUE_COPYRIGHT_NOTICE =
  'Scripture quotations are taken from the New Revised Standard Version Updated Edition, Copyright \u00a9 2021 National Council of Churches of Christ in the United States of America. Used by permission. All rights reserved worldwide.';

/**
 * Return the approved acronym/label for a translation code.
 * @param {string} translation
 * @returns {string}
 */
export function translationLabel(translation) {
  return translation === 'kjv' ? 'KJV' : 'NRSVue';
}

/**
 * Return the Scripture copyright/attribution line for the office footer.
 * @param {string} translation
 * @param {boolean} [isKjvOutsideWindow=false]
 * @returns {string}
 */
export function scriptureAttributionText(translation, isKjvOutsideWindow = false) {
  if (isKjvOutsideWindow && translation !== 'kjv') {
    return 'Scripture: KJV (Showing KJV outside \u00b130-day window)';
  }
  if (translation === 'kjv') {
    return 'Scripture: King James Version (KJV, Public Domain)';
  }
  return NRSVUE_COPYRIGHT_NOTICE;
}

/**
 * Render a scripture reading object to HTML.
 * Supports pre-rendered html (v2), structured pure-data (v3),
 * and composite alternative choices containing ' or '.
 * @param {import('./scripture-types.d.ts').ScriptureReading} reading
 * @param {Record<string, import('./scripture-types.d.ts').ScriptureReading>} [allReadings]
 * @returns {string} Formatted HTML
 */
export function renderScriptureReading(reading, allReadings) {
  if (!reading) return '';
  if (reading.html) return reading.html;

  const rawCitation = reading.citation;
  if (rawCitation && rawCitation.includes(' or ') && allReadings) {
    const parts = rawCitation.split(' or ').map(s => s.trim());
    return renderScriptureChoiceTabs(parts, (cit) => {
      const sub = allReadings[cit];
      return sub
        ? renderScriptureReading(sub, allReadings)
        : `<p class="error-msg">Text unavailable: ${esc(cit)}</p>`;
    });
  }

  if (reading.verses && reading.verses.length) {
    return buildParagraphHtml(reading.verses, reading.paragraphs || null);
  }

  return '';
}

/**
 * Parse a psalm citation like "23" or "119:1-24" into a number + optional verse range.
 * @param {string} c
 * @returns {{num: number, start: number|null, end: number|null}}
 */
export function parsePsalmCitation(c) {
  const colon = c.indexOf(':');
  if (colon < 0) return { num: parseInt(c), start: null, end: null };
  const num = parseInt(c.slice(0, colon));
  const range = c.slice(colon + 1);
  const dash = range.indexOf('-');
  if (dash < 0) { const v = parseInt(range); return { num, start: v, end: v }; }
  return { num, start: parseInt(range.slice(0, dash)), end: parseInt(range.slice(dash + 1)) };
}

const PSALM_PART_RE = /^Part\s+[IVX]+\b/;
const PSALM_HEBREW_STANZA_RE = /^(?:Aleph|Beth|Gimel|Daleth|He|Waw|Zayin|Heth|Teth|Yodh|Kaph|Lamedh|Mem|Nun|Samekh|Ayin|Pe|Sadhe|Tsadhe|Qoph|Resh|Sin|Shin|Taw)\s{2,}[A-Z]/;

/**
 * Parse raw psalter text into verse objects, stripping Part/stanza headings
 * without dropping unindented half-lines starting with "he ".
 * @param {string} rawText
 * @param {number} [psalmNum]
 * @returns {Array<{num:number, text:string}>}
 */
export function parsePsalmText(rawText, psalmNum) {
  const lines = rawText.split('\n');
  const verses = [];
  let cur = null;
  for (const line of lines) {
    const m = /^(\d+)\s{1,2}(.*)$/.exec(line);
    if (m) {
      if (cur) verses.push(cur);
      cur = { num: parseInt(m[1]), text: m[2] };
    } else if (cur && line.trim()) {
      const isSection = PSALM_PART_RE.test(line)
        || (psalmNum === 119 && PSALM_HEBREW_STANZA_RE.test(line));
      if (!isSection) cur.text += '\n' + line;
    }
  }
  if (cur) verses.push(cur);
  return verses;
}

/**
 * Compute display heading range and any BAS-vs-ILLP versification note.
 * @param {number} psalmNum
 * @param {{num:number, start:number|null, end:number|null}} ref
 * @param {Array<{num:number}>} verses
 * @returns {{ range: string, versificationNote: string }}
 */
export function psalmDisplayMeta(psalmNum, ref, verses) {
  if (ref.start === null) return { range: '', versificationNote: '' };
  const maxVerse = verses.length ? verses[verses.length - 1].num : ref.end;
  const clampedEnd = ref.end > maxVerse ? Math.max(ref.start, maxVerse) : ref.end;
  const range = `:${ref.start}${clampedEnd !== ref.start ? `-${clampedEnd}` : ''}`;
  const versificationNote = ref.end > maxVerse
    ? `BAS lectionary cites ${psalmNum}:${ref.start}\u2013${ref.end} (Coverdale versification); the Liturgical Psalter ends at verse ${maxVerse}.`
    : '';
  return { range, versificationNote };
}

// ── Collect lookup ──────────────────────────────────────────────────────────────

// Mirrors Go's extractFirstPage: "344 (Eve of Easter VII)" → "344"
export function collectPageNum(ref) {
  const m = /\d+/.exec(ref);
  return m ? m[0] : null;
}

export function lookupCollect(collects, ref) {
  if (!ref) return null;
  const page = collectPageNum(ref);
  return page ? (collects[page] || null) : null;
}

// ── Rendering ─────────────────────────────────────────────────────────────────

/**
 * Render an alternatives block (a choice between groups) as tabs + panels.
 * @param {AlternativesSegment} seg
 * @param {Object} shared - _shared reference map
 * @param {string} [contextKey] - section key for alt-tab state sharing
 * @param {boolean} [verse=false] - render leaders as verse
 * @returns {string} HTML string
 */
export function renderAlternatives(seg, shared, contextKey, verse = false) {
  if (!seg.groups || !seg.groups.length) return '';
  const stateKey = contextKey
    ? 'pwc-alt-' + contextKey
    : 'pwc-alt-' + seg.groups.map(g => {
        const first = g.segments && g.segments[0];
        const word  = first && 'text' in first ? first.text.trim().split(/\s+/)[0] : '';
        return g.label + (word ? ':' + word : '');
      }).join('\x1f');
  const savedIdx  = parseInt(_ls.getItem(stateKey) || '0');
  const activeIdx = Math.min(Math.max(0, savedIdx), seg.groups.length - 1);
  const idBase = stateKey.replace(/[^a-zA-Z0-9-]/g, '_') + '-' + (++_altUid);
  // One layout for every label length: a wrapping row of pills, each sized by
  // its own label. No equal-width track, so a long name wraps the row instead
  // of losing its tail — the names are the book's, and "A Song of Jerusalem
  // Our Mo…" is worse than a second line.
  const tabsHtml = seg.groups.map((g, i) => {
    const label = g.label || '';
    const isActive = i === activeIdx;
    return `<button class="alt-tab${isActive ? ' alt-tab-active' : ''}" role="tab" aria-selected="${isActive}" aria-controls="${idBase}-panel-${i}" id="${idBase}-tab-${i}" data-idx="${i}" data-key="${esc(stateKey)}">${esc(label)}</button>`;
  }).join('');
  const panelsHtml = seg.groups.map((g, i) => {
    let sourceHtml = '';
    if (!SHORT_LABEL_RE.test(g.label.trim())) {
      const citation = CANTICLE_SOURCE[g.label];
      if (citation === undefined) console.warn('CANTICLE_SOURCE missing entry for:', g.label);
      sourceHtml = `<p class="alt-source">${esc(g.label)}${citation ? ` — ${esc(citation)}` : ''}</p>`;
    }
    return `<div class="alt-panel${i !== activeIdx ? ' alt-panel-hidden' : ''}" role="tabpanel" id="${idBase}-panel-${i}" aria-labelledby="${idBase}-tab-${i}" data-idx="${i}">${sourceHtml}${renderSegments(g.segments, shared, verse)}</div>`;
  }).join('');
  return `<div class="alt-block"><div class="alt-tabs" role="tablist">${tabsHtml}</div>${panelsHtml}</div>`;
}

/**
 * Render a rubric segment, formatting bulleted lines (e.g. intercessions
 * biddings) as a semantic HTML list while keeping literal bullet text in DOM.
 * @param {string} text
 * @returns {string} HTML string
 */
function renderRubricHtml(text) {
  if (!/^\s*\u2022/m.test(text)) {
    return `<p class="seg-rubric">${esc(text)}</p>`;
  }
  const out = [];
  let proseChunk = [];
  let listItems = [];

  const flushProse = () => {
    if (!proseChunk.length) return;
    out.push(`<p class="seg-rubric">${esc(proseChunk.join('\n'))}</p>`);
    proseChunk = [];
  };
  const flushList = () => {
    if (!listItems.length) return;
    const lis = listItems
      .map(item => `<li><span class="seg-rubric-bullet" aria-hidden="true">\u2022</span> <span class="seg-rubric-item">${esc(item)}</span></li>`)
      .join('');
    out.push(`<ul class="seg-rubric-list">${lis}</ul>`);
    listItems = [];
  };

  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) {
      flushList();
      flushProse();
      continue;
    }
    if (trimmed.startsWith('\u2022')) {
      flushProse();
      listItems.push(trimmed.slice(1).trim());
    } else {
      flushList();
      proseChunk.push(trimmed);
    }
  }
  flushList();
  flushProse();
  return out.join('');
}

/**
 * Render segments to HTML. Resolves shared refs and alternatives inline.
 * @param {Segment[]} segs
 * @param {Object} shared - _shared reference map
 * @param {boolean} [verse=false] - render leaders as verse
 * @returns {string} HTML string
 */
export function renderSegments(segs, shared, verse = false) {
  if (!segs || !segs.length) return '';
  return segs.map(seg => {
    let contextKey;
    if (seg.type === 'shared' && shared) { contextKey = seg.key; seg = shared[seg.key] || seg; }
    if (seg.type === 'alternatives') return renderAlternatives(seg, shared, contextKey, verse);
    if (seg.type === 'rubric' && isSkippedRubric(seg.text)) return '';
    // An unresolved shared ref can reach here (missing key / no shared map);
    // it carries no `text` property, so this yields '' — the same fallback
    // the old `|| ''` applied to a text-bearing segment.
    const text = 'text' in seg ? (seg.text || '') : '';
    if (seg.type === 'rubric') {
      return renderRubricHtml(text);
    }
    const gapCls = ('gap_before' in seg && seg.gap_before) ? ' seg-gap-before' : '';
    if (seg.type === 'label')    return `<p class="seg-label">${esc(text)}</p>`;
    if (seg.type === 'response') return `<p class="seg-response${gapCls}">${formatLiturgicalText(text)}</p>`;
    const formatted = verse ? formatLiturgicalText(text) : formatProseText(text);
    const amenMatch = seg.type === 'leader' && text.match(/^([\s\S]+)\s(Amen\.)$/);
    if (amenMatch) {
      const amenBody = verse ? formatLiturgicalText(amenMatch[1]) : formatProseText(amenMatch[1]);
      return `<p class="seg-leader${gapCls}">${amenBody}</p>`
           + `<p class="seg-response">Amen.</p>`;
    }
    return `<p class="seg-leader${gapCls}">${formatted}</p>`;
  }).join('');
}

/**
 * Render a labelled subsection (h3 + liturgy block).
 * @param {string} label
 * @param {Segment[]} segs
 * @param {Object} shared - _shared reference map
 * @param {boolean} [verse=false]
 * @returns {string} HTML string
 */
export function renderSubsection(label, segs, shared, verse = false) {
  if (!segs || !segs.length) return '';
  return `<h3 class="office-subsection-title">${esc(label)}</h3><div class="liturgy">${renderSegments(segs, shared, verse)}</div>`;
}

/**
 * Like renderSubsection, but for the two subsections whose book heading is
 * itself "label: citation" on one line (Invitatory Psalm, Evening Hymn) —
 * folds the citation into the heading instead of printing it a second time as
 * its own seg-label paragraph below (#158). invitatorySegments/
 * phosHilaronSegments already strip the segment's own "Invitatory Psalm:"/
 * "Evening Hymn:" prefix down to the bare citation; this reassembles the
 * single printed line from that citation plus the subsection's own title.
 * @param {string} label
 * @param {Segment[]} segs
 * @param {Object} shared - _shared reference map
 * @param {boolean} [verse=false]
 * @returns {string} HTML string
 */
export function renderSubsectionWithCitation(label, segs, shared, verse = false) {
  if (!segs || !segs.length) return '';
  const labelSeg = segs.find(/** @type {(s: Segment) => s is TextSegment} */ (s => s.type === 'label'));
  const heading = labelSeg ? `${label}: ${labelSeg.text}` : label;
  const rest = labelSeg ? segs.filter(s => s !== labelSeg) : segs;
  return `<h3 class="office-subsection-title">${esc(heading)}</h3><div class="liturgy">${renderSegments(rest, shared, verse)}</div>`;
}

// form.invitatory's extracted "label" segment carries the PDF's full heading
// ("Invitatory Psalm: Psalm 95:1–7") — see issue #1. The subsection already gets an "Invitatory Psalm"
// title bar (matching Introductory Responses etc.), so strip the redundant
// prefix here and let just the citation render as the italic seg-label line.
const INVITATORY_LABEL_PREFIX = /^Invitatory Psalm:\s*/i;

export function invitatorySegments(form) {
  const segs = form.invitatory;
  if (!segs || !segs.length) return segs;
  return segs.map(seg =>
    seg.type === 'label' ? { ...seg, text: seg.text.replace(INVITATORY_LABEL_PREFIX, '') } : seg
  );
}

// Same treatment as invitatorySegments above: form.phos_hilaron's label segment
// carries a redundant "The Evening Hymn:"/"Evening Hymn:" prefix once the
// subsection gets its own "Evening Hymn" title bar (matching Introductory
// Responses / Invitatory Psalm) — strip it so just the hymn's title quote
// renders as the italic seg-label line.
const EVENING_HYMN_LABEL_PREFIX = /^(?:The )?Evening Hymn:\s*/i;

export function phosHilaronSegments(form) {
  const segs = form.phos_hilaron;
  if (!segs || !segs.length) return segs;
  return segs.map(seg =>
    seg.type === 'label' ? { ...seg, text: seg.text.replace(EVENING_HYMN_LABEL_PREFIX, '') } : seg
  );
}

// Same family as the two above, but the label drops entirely rather than being
// trimmed: form.psalm_rubrics/reading_rubrics carry the extracted heading "The
// Psalm"/"The Reading" (#84), which is exactly the subsection title both
// renderers already emit — nothing survives a prefix strip. Every consumer of
// these blocks must go through here, or the title prints twice.
export function rubricBlockSegments(segs) {
  if (!segs || !segs.length) return segs;
  return segs.filter(seg => seg.type !== 'label');
}

// The Psalm and Reading blocks are not preambles: the book prints their
// rubrics on either side of the content, and each rubric says which side it
// belongs on. Rendering a block whole puts "At the end of the Psalm one of the
// following may be said or sung." above the psalm it follows, and leaves the
// Gloria with nothing introducing it. Both renderers split them here rather
// than each keeping its own idea of the order (ADR 0004).
// Each pattern reads a printed sentence, so the words are separated by whatever
// the page set between them: a non-breaking space, or a break the column forced
// and extraction judged structural. `\s+` is the same reading the extractor's
// own _READING_HANDOFF takes, so a sentence it re-homes is one this classifies
// (#89).
const PSALM_DOXOLOGY_CUE = /^(?:At\s+the\s+end\s+of|After)\s+the\s+Psalm/i;
const READING_HANDOFF    = /^(?:Morning|Evening)\s+Prayer\s+continues\s+with\s+the\s+Reading\./i;
const READING_TRANSITION = /^(?:(?:Morning|Evening)\s+Prayer\s+continues\s+with\s+the\s+Responsory|If\s+two\s+Readings\s+are\s+read)/i;

const split = (segs, tests) => {
  const rest = rubricBlockSegments(segs) || [];
  const out = tests.map(re => rest.filter(s => re.test((s.text || '').trim())));
  out.push(rest.filter(s => !tests.some(re => re.test((s.text || '').trim()))));
  return out;
};

/** → { intro, doxologyCue } — the sentence above the psalms, and the cue that
 *  introduces the Gloria printed after them. */
export function splitPsalmRubrics(segs) {
  const [doxologyCue, intro] = split(segs, [PSALM_DOXOLOGY_CUE]);
  return { intro, doxologyCue };
}

// The reading-intro rubric is one book paragraph (#84), unlike the Psalm's two
// separately extracted rubrics: "A Reading is read. After a period of silent
// reflection one of the following is said." The page has no Scripture text
// between those sentences — the reading is read live — but the app inserts
// the fetched reading text right there, so the second sentence has to move to
// the other side of it, next to the response it introduces, or it reads as
// describing something that hasn't happened yet (#150). Splits the segment's
// text rather than filtering whole segments, since both sentences share one.
const READING_REFLECTION_CUE = /\bAfter\s+a\s+period\s+of\s+silent\s+reflection\b[\s\S]*$/i;

/** → { handoff, intro, reflection, after } — the hand-off printed at the foot
 *  of the Psalm block, the sentence above the reading, the silent-reflection
 *  cue that belongs beside the response it introduces, and the transitions
 *  that follow the reading. */
export function splitReadingRubrics(segs) {
  const [handoff, after, rest] = split(segs, [READING_HANDOFF, READING_TRANSITION]);
  const intro = [];
  const reflection = [];
  for (const seg of rest) {
    const text = seg.text || '';
    const m = text.match(READING_REFLECTION_CUE);
    if (!m) { intro.push(seg); continue; }
    const before = text.slice(0, m.index).trim();
    if (before) intro.push({ ...seg, text: before });
    reflection.push({ ...seg, text: m[0].trim() });
  }
  return { handoff, intro, reflection, after };
}

export function lessonHtml(lesson, shared, form, reflection, isFirst = false) {
  const rawCitation = typeof lesson === 'object' ? lesson.citation : lesson;
  const optional = typeof lesson === 'object' && lesson.optional;
  const displayCitation = expandCitationForDisplay(rawCitation);
  const display = optional ? `(${displayCitation})` : displayCitation;
  // The rubric introducing the reading is extracted book text since #84 and
  // renders with form.reading_rubrics, above this block — it must not also be
  // emitted per-lesson here. The silent-reflection cue that shares its book
  // paragraph is passed in separately: it belongs beside the response, on the
  // far side of the Scripture text this function inserts (#150).
  if (!form || !form.reading_response) console.warn('lessonHtml: no reading_response on form, using fallback');
  let readingResponse = (form && form.reading_response) || READING_RESPONSE;
  if (readingResponse?.type === 'shared' && shared) {
    readingResponse = shared[readingResponse.key] || READING_RESPONSE;
  }
  const reflectionHtml = renderSegments(reflection, shared);
  const responseHtml = `<div class="liturgy">${renderAlternatives(readingResponse, shared, 'reading_response')}</div>`;
  // The first reading sits directly under the "The Reading" subsection title
  // (form.reading_rubrics, rendered just above), so its own heading is just
  // the citation — "The Reading: " there would repeat the title one line up.
  // A second or third reading has no subsection title of its own (it follows
  // the Responsory/Canticle), so it keeps the full "The Reading: " heading —
  // dropping the prefix there would leave a bare citation with no indication
  // it's a reading at all.
  const heading = isFirst ? esc(display) : `The Reading: ${esc(display)}`;

  let bodyHtml = '';
  if (typeof rawCitation === 'string' && rawCitation.includes(' or ')) {
    const parts = rawCitation.split(' or ').map(s => s.trim());
    bodyHtml = renderScriptureChoiceTabs(parts, (part) => {
      return `<div class="scripture-placeholder" data-citation="${esc(part)}"><p class="loading">Loading…</p></div>`;
    });
  } else {
    bodyHtml = `<div class="scripture-placeholder" data-citation="${esc(rawCitation)}"><p class="loading">Loading…</p></div>`;
  }

  return `<h3 class="reading-heading">${heading}</h3>`
    + bodyHtml
    + reflectionHtml
    + responseHtml;
}

// When the lectionary says pick N of M readings, both readings render in
// book order (ADR 0019 item 7) and this rubric is the fixed head-of-section
// text announcing that a choice exists. Load-bearing, not book-only — the
// reader must know a choice exists even though nothing is hidden from them.
// If introSegs already contains the rubric text (e.g. from office reading intro),
// returns '' to avoid duplicating the rubric.
export function lessonsPickText(pick, total, introSegs = []) {
  if (!pick || pick >= total) return '';
  const text = LITURGICAL_TEXT_REGISTER.readingsPick.text;
  if (Array.isArray(introSegs) && introSegs.some(s => (s?.text || '').includes(text))) return '';
  return text;
}

export function lessonsPickRubricHtml(pick, total, introSegs = []) {
  const text = lessonsPickText(pick, total, introSegs);
  return text ? `<p class="seg-rubric">${esc(text)}</p>` : '';
}

// ── Text-mode rendering ──────────────────────────────────────────────────────

/**
 * Walk segments depth-first, resolving shared refs and recursing into
 * alternatives. Yields leaf-level display items.
 *
 * @generator
 * @param {Segment[]} segs
 * @param {Object} shared - _shared reference map
 * @yields {{type:'segment', seg: Segment} | {type:'enter_alt', groups: AltGroup[]} | {type:'exit_alt'}
 *                | {type:'enter_group', group: AltGroup} | {type:'exit_group'}}
 */
export function* walkSegments(segs, shared) {
  if (!segs) return;
  if (!Array.isArray(segs)) segs = [segs];
  for (const seg of segs) {
    if (seg.type === 'shared' && shared) {
      yield* walkSegments(shared[seg.key] || seg, shared);
      continue;
    }
    if (seg.type === 'alternatives') {
      yield { type: 'enter_alt', groups: seg.groups };
      for (const group of seg.groups) {
        yield { type: 'enter_group', group };
        yield* walkSegments(group.segments, shared);
        yield { type: 'exit_group' };
      }
      yield { type: 'exit_alt' };
      continue;
    }
    yield { type: 'segment', seg };
  }
}

/**
 * Render segments as structured text blocks.
 * @param {Segment[]} segs
 * @param {Object} shared - _shared reference map
 * @param {Object} [opts]
 * @param {boolean} [opts.showLabel=false] Include canticle citations as headers
 * @param {boolean} [opts.skipShortLabels=false] Inline Roman-numeral labels
 * @param {boolean} [opts.alleluia=false] Append Alleluia after each alt group
 * @returns {Array<{type:string, text:string}>}
 */
export function renderSegmentsText(segs, shared, opts = {}) {
  const blocks = [];
  for (const event of walkSegments(segs, shared)) {
    if (event.type === 'enter_alt') {
      continue;
    }
    if (event.type === 'exit_alt') {
      continue;
    }
    if (event.type === 'enter_group') {
      if (opts.showLabel && event.group.label && !SHORT_LABEL_RE.test(event.group.label)) {
        const cite = CANTICLE_SOURCE[event.group.label];
        blocks.push({ type: 'label', text: cite ? `${event.group.label} — ${cite}` : event.group.label });
      } else if (!opts.skipShortLabels && event.group.label) {
        blocks.push({ type: 'label', text: event.group.label });
      }
      continue;
    }
    if (event.type === 'exit_group') {
      if (opts.alleluia) blocks.push({ type: 'para', text: 'Alleluia.' });
      // Insert 'or' separator between groups (but not after the last)
      continue;
    }

    // Leaf segment
    const { seg } = event;
    const text = (seg.text || '').trim();
    if (!text) continue;

    if (seg.type === 'rubric') {
      // One suppression allowlist, shared with renderSegments — ADR 0004
      // requires the two modes to agree, and a rule set passed per caller
      // cannot be one policy (#58, ADR 0013/#59).
      if (isSkippedRubric(text)) continue;
      blocks.push({ type: 'rubric', text });
    } else if (seg.type === 'label') {
      blocks.push({ type: 'label', text });
    } else {
      // leader or response
      // Every newline surviving extraction is a break the book prints: forced
      // column wraps are joined at extraction time, so a \n here is always
      // deliberate and must never be flattened. Unconditional, in every mode —
      // a caller that could ask for prose would show verse as prose and hide a
      // whole class of lineation bug from the CLI and the QA tools (#43).
      let formatted = text;
      // Italicise the liturgical "N" placeholder (Name) in text mode
      formatted = formatted.replace(/\bN\b(?=[ ,.])/g, '(N)');
      blocks.push({ type: 'para', text: formatted });
    }
  }
  return blocks;
}

/**
 * Join text blocks into a string with appropriate spacing.
 * Consecutive 'para' blocks are joined with '\n' (same paragraph).
 * Other block types get '\n\n' separation.
 */
export function blocksToString(blocks) {
  const parts = [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.type === 'rubric') {
      parts.push(`(${b.text})`);
    } else if (b.type === 'label') {
      parts.push(b.text);
    } else {
      parts.push(b.text);
    }
  }
  return parts.join('\n\n');
}

// ── Structured output for validation ───────────────────────────────────────

/**
 * Walk segments and emit a flat JSON array of annotated leaf items.
 * Each item has { type, text, section } — parseable without HTML.
 * Validators consume this output instead of parsing rendered HTML.
 *
 * @param {Object} form - office form data (from offices.json)
 * @param {Object} shared - _shared reference map
 * @returns {Array<{section:string, type:string, text:string}>}
 */
export function segmentsToJSON(form, shared) {
  const items = [];
  for (const [sectionKey, segs] of Object.entries(form)) {
    if (sectionKey.startsWith('_')) continue;
    if (sectionKey === 'title' || sectionKey === 'subtitle') continue;
    // Resolve shared refs at the top level (EP forms store opening_responses as {type:'shared',key:'...'})
    let resolved = segs;
    if (segs && typeof segs === 'object' && segs.type === 'shared' && shared) {
      resolved = shared[segs.key] || segs;
    }
    if (!Array.isArray(resolved)) continue;
    for (const event of walkSegments(resolved, shared)) {
      if (event.type === 'segment') {
        const seg = event.seg;
        if (seg.text && seg.text.trim()) {
          items.push({
            section: sectionKey,
            type: seg.type,
            text: seg.text.trim(),
          });
        }
      }
    }
  }
  return items;
}

/**
 * Extracts the Occasional Prayer page number from collect refs like:
 *   "344 or 8, 677 (The King)"     → "677"  (prayer-number,page format)
 *   "378 or 17, 680 (Labour Day)"  → "680"
 *   "365 or 413 or FAS 211"        → "413"  (bare page before another or/FAS)
 * Returns null when no secondary page is present.
 */
export function collectSecondaryPage(ref) {
  const s = ref.replace(/\([^)]*\)/g, '');
  let m = /\bor\s+\d+,\s+(\d+)/.exec(s);
  if (m) return m[1];
  m = /\bor\s+(\d{3,})\b/.exec(s);
  return m ? m[1] : null;
}

// ── For All The Saints (FATS) lookup ─────────────────────────────────────────

// Known name mismatches between lectionary and FATS keys. Add entries as discovered.
export const FATS_ALIASES = {
  'Founders, Benefactors, and Missionaries of the Anglican Church of Canada':
    'Founders, Benefactors and Missionaries of the Anglican Church of Canada',
};

const RE_ESCAPE = /[.*+?^${}()|[\]\\]/g;

/**
 * Every FATS key the name contains as a whole name, with where it starts (#136).
 * Whole-name, so `Richard` is not found inside `Richard Hooker`'s surname; a
 * key is a person, not a string.
 */
function fatsMatches(keys, needle) {
  const hits = [];
  for (const key of keys) {
    const pattern = key.toLowerCase().replace(RE_ESCAPE, '\\$&');
    const m = new RegExp(`(^|[^\\p{L}])(${pattern})([^\\p{L}]|$)`, 'u').exec(needle);
    if (m) hits.push({ key, at: m.index });
  }
  return hits;
}

/**
 * The FATS entry for a saint's name, or null (#136).
 *
 * Two keys can both appear in one name — `Richard` and `Richard Hooker` — and
 * the earlier-starting one is the person the day is named for, with the longer
 * winning where both start together. Taking whichever came first in the file
 * served Richard of Chichester's life on Richard Hooker's day, and Clement of
 * Rome's on Clement of Alexandria's, with nothing to say so.
 */
export function lookupFatsEntry(fats, name) {
  if (!fats || !name) return null;
  const keys = Object.keys(fats);
  const needle = (FATS_ALIASES[name] || name).toLowerCase();

  const exact = keys.find(k => k.toLowerCase() === needle);
  if (exact) return fats[exact];

  const hits = fatsMatches(keys, needle);
  if (hits.length) {
    hits.sort((a, b) => a.at - b.at || b.key.length - a.key.length
                                    || a.key.localeCompare(b.key));
    return fats[hits[0].key];
  }

  // The name is part of a longer entry title rather than the other way round —
  // the shortest such entry is the closest thing to the name asked for.
  const containing = keys.filter(k => k.toLowerCase().includes(needle));
  if (containing.length) {
    containing.sort((a, b) => a.length - b.length || a.localeCompare(b));
    return fats[containing[0]];
  }
  return null;
}

/**
 * The distinct people a name names, best key first for each (#136).
 *
 * Keys that overlap in the name are one person written more or less fully —
 * `Richard` inside `Richard Hooker` — and collapse to the fuller. Keys that
 * occupy different parts of it are different people, which is what makes a
 * name ambiguous rather than merely imprecise.
 */
export function fatsCandidates(fats, name) {
  if (!fats || !name) return [];
  const needle = (FATS_ALIASES[name] || name).toLowerCase();
  const hits = fatsMatches(Object.keys(fats), needle)
    .map(h => ({ ...h, end: h.at + h.key.length }))
    .sort((a, b) => a.at - b.at || b.key.length - a.key.length);

  const people = [];
  let reach = -1;
  for (const hit of hits) {
    if (hit.at >= reach) people.push(hit.key);
    reach = Math.max(reach, hit.end);
  }
  return people;
}

const RE_COMMEMORATION = /\((?:Com|Mem)([^:)]*):([^)]*)\)/g;

/**
 * The commemoration collects a ref names in parentheses (#135):
 *   "268 (Com: 434 or FAS 361)"        → [{ of: '', pages: ['434'] }]
 *   "336 (Mem: 432/3 or FAS 187)"      → [{ of: '', pages: ['432','433'] }]
 *   "388 (Com Wyclyf: 438/9 …) or (Com Hus: 436 …)"
 *                                      → [{of:'Wyclyf',pages:['438','439']},
 *                                         {of:'Hus',   pages:['436']}]
 *
 * On a commemoration the book names the day's collect and the commemoration's,
 * and this is the half collectPageNum cannot see — it stops at the first run
 * of digits. `438/9` is the printed shorthand for two facing pages and so for
 * two collects, Common of a Saint 1 and 2, which ADR 0014 says are offered
 * rather than chosen between. The `FAS nnn` alternative is deliberately not
 * returned: ADR 0020 keeps the For All the Saints collect a fallback and
 * never a peer.
 */
export function collectCommemorations(ref) {
  if (!ref) return [];
  const out = [];
  for (const m of String(ref).matchAll(RE_COMMEMORATION)) {
    const pages = [];
    for (const tok of m[2].split(/\bFAS\b/)[0].matchAll(/(\d+)(?:\/(\d+))?/g)) {
      pages.push(tok[1]);
      // "438/9" abbreviates 439 by its final digits, as the book prints it —
      // the tail replaces as many digits as it has. It can only abbreviate a
      // page it is shorter than, so a tail at least as long as the page it
      // follows is already the whole number ("99/100").
      if (tok[2]) {
        pages.push(tok[2].length >= tok[1].length
          ? tok[2]
          : tok[1].slice(0, tok[1].length - tok[2].length) + tok[2]);
      }
    }
    if (pages.length) out.push({ of: m[1].trim(), pages });
  }
  return out;
}

/**
 * Resolve For All the Saints collects for the active observance's saints/commemorations
 * (ADR 0029 amending ADR 0020 Clause 2). Deduplicates identical collects.
 * @param {object|null} fats
 * @param {string[]} names
 * @returns {Array<{tabLabel: string, sourceLabel: string, collect: string}>}
 */
export function resolveFatsCollects(fats, names) {
  if (!fats || !Array.isArray(names)) return [];
  const matches = [];
  const seen = new Set();
  for (const rawName of names) {
    if (!rawName) continue;
    const keys = fatsCandidates(fats, rawName);
    const resolved = keys.length
      ? keys.map(k => ({ key: k, entry: fats[k] })).filter(x => x.entry)
      : (() => {
        const entry = lookupFatsEntry(fats, rawName);
        return entry ? [{ key: null, entry }] : [];
      })();
    for (const { key, entry } of resolved) {
      if (!entry.collect || seen.has(entry.collect)) continue;
      seen.add(entry.collect);
      const shortName = key || rawName.split(',')[0].trim();
      matches.push({ rawName: key || rawName, shortName, entry });
    }
  }
  return matches.map(({ rawName, shortName, entry }) => ({
    tabLabel: matches.length > 1 ? `FAS: ${shortName}` : 'For All the Saints',
    sourceLabel: `${rawName} — ${entry.date ? `${entry.date} — ` : ''}For All the Saints`,
    collect: entry.collect,
  }));
}

// ── Full-office structured output ─────────────────────────────────────────

function resolveSharedRef(field, shared) {
  if (field && typeof field === 'object' && field.type === 'shared' && shared)
    return shared[field.key] || field;
  return field;
}

function flattenSegs(segs, shared) {
  if (!segs) return [];
  const resolved = resolveSharedRef(segs, shared);
  const arr = Array.isArray(resolved) ? resolved : [];
  const items = [];
  for (const event of walkSegments(arr, shared)) {
    if (event.type === 'segment') {
      const seg = event.seg;
      if (seg.text && seg.text.trim()) {
        items.push({ section: '', type: seg.type, text: seg.text.trim() });
      }
    }
  }
  return items;
}

// The book's sentence groups on pp. 10–13/130–131 (#165), keyed by the
// office-form season vocabulary. "Advent, Christmas, and Epiphany" is one
// group — three seasons, one sentence set — and seasons outside all six
// groups use the ordinary Morning/Evening sentences.
const PEN_SEASON_GROUP = {
  Advent: 'Advent, Christmas, and Epiphany',
  Christmas: 'Advent, Christmas, and Epiphany',
  Epiphany: 'Advent, Christmas, and Epiphany',
  Lent: 'Lent',
  Passiontide: 'Passiontide',
  Easter: 'Easter',
  Pentecost: 'Pentecost',
  AllSaints: 'All Saints',
};

// The confession and absolution alternatives carry no names in the book, so
// they take the roman labels every other unlabelled alternatives block uses
// (reading responses, opening responses) — one mechanism, no new shape.
const PEN_ALT_LABELS = ['I', 'II', 'III', 'IV', 'V'];

/**
 * Segments for the Penitential Office opening (#165). Rendered in place of the
 * standard opening sentences when the reader chooses the penitential opening;
 * the service then continues with the Introductory Responses (the book's own
 * hand-off: "…continues with the Introductory Responses.").
 *
 * The sentence groups on pp. 10–13/130–131 are keyed by the office-form season
 * (officeFormSeason), whose vocabulary maps onto them directly — the book
 * prints "Advent, Christmas, and Epiphany" as one sentence set. Any season
 * outside the six groups uses the ordinary Morning/Evening sentences.
 * @param {Object} penitential - offices.json `_penitential`
 * @param {string} officeFormSeason - e.g. 'Lent' | 'OrdinaryTime' | …
 * @param {string} officeType - 'mp' | 'ep'
 * @returns {import('./office-types.d.ts').Segment[]}
 */
export function penitentialSegments(penitential, officeFormSeason, officeType) {
  if (!penitential || !penitential.sentences) return [];
  const timeOfDay = officeType === 'ep' ? 'evening' : 'morning';
  const group = PEN_SEASON_GROUP[officeFormSeason];
  const seasonal = group && penitential.sentences.seasonal && penitential.sentences.seasonal[group];
  const items = (seasonal && seasonal[timeOfDay]) || (penitential.sentences.ordinary || {})[timeOfDay] || [];
  const segs = [];
  const push = (type, text) => { if (text) segs.push({ type, text }); };
  push('rubric', penitential.opening_rubric);
  for (const item of items) {
    // Citation leads the sentence, as every other scripture reading in the
    // app does; the book prints it trailing on the same line, but the
    // citation's position is presentation (ADR 0016).
    push('rubric', item.citation);
    push('leader', item.text);
  }
  for (const block of [penitential.confession, penitential.absolution]) {
    if (!block) continue;
    push('rubric', block.invitation);
    if (block.call) push('leader', block.call);
    if (block.silence) push('rubric', block.silence);
    // The alternatives render as the app's own choice presentation — the I/II
    // tab pills every other alternatives block uses (reading responses,
    // canticles) — not as a flat stack with "Or" (#165). The book prints both
    // with "Or" between them; the pills present the same choice, unlabelled
    // groups taking the standard roman labels.
    if (block.alternatives && block.alternatives.length) {
      segs.push({
        type: 'alternatives',
        groups: block.alternatives.map((alt, i) => ({
          label: PEN_ALT_LABELS[i] || String(i + 1),
          segments: alt,
        })),
      });
    }
  }
  push('rubric', penitential.deacon_rubric);
  push('rubric', penitential.transition_rubric);
  return segs;
}

/**
 * Assemble section structure for a complete office.
 * Shared by renderOfficeJSON (validators) and app.js render() (browser HTML).
 * Returns the same structure regardless of consumer.
 *
 * @param {Object} cfg — see renderOfficeJSON for full schema
 * @returns {{ meta: Object, sections: Array<Object> }}
 */
export function assembleSections(cfg) {
  const { form, shared, officeData, officeType, season, weekIdx,
          fatsEntry, collects, collectRef, collectInline,
          opening, officeFormSeason, penitential } = cfg;

  // Shared refs used across sections
  const doxology = shared && shared.doxology;
  const readingResponse = form && form.reading_response;

  const sections = [];

  // ── Gathering ──────────────────────────────────────────────────────
  const hasGathering = form && (
    form.opening_responses ||
    (form.thanksgiving_for_light && form.thanksgiving_for_light.length) ||
    (form.phos_hilaron && form.phos_hilaron.length) ||
    (form.invitatory && form.invitatory.length)
  );

  if (hasGathering) {
    const g = { name: 'Gathering', visible: true, subsections: [], dynamic: {} };

    // The Penitential Office fronts the Gathering when chosen (#165): its
    // sentences, confession and absolution stand where the standard opening
    // sentences do, and the service continues with the Introductory Responses
    // below (the book's own hand-off rubric). The sentence selection is keyed
    // by officeFormSeason — the display season diverges from it between the
    // Presentation and Ash Wednesday and between Ascension and Pentecost.
    if (opening === 'penitential' && penitential) {
      const penSegs = penitentialSegments(penitential, officeFormSeason || season || 'OrdinaryTime', officeType);
      if (penSegs.length) {
        g.subsections.push({ label: 'A Penitential Office', segments: penSegs });
        g.dynamic.penitentialOpening = true;
      }
    }

    const openingResolved = resolveSharedRef(form.opening_responses, shared);
    if (Array.isArray(openingResolved) && openingResolved.length) {
      g.subsections.push({
        label: 'Introductory Responses',
        segments: flattenSegs(form.opening_responses, shared),
      });
    }

    if (form.thanksgiving_for_light && form.thanksgiving_for_light.length) {
      g.subsections.push({
        label: 'Thanksgiving for Light',
        segments: flattenSegs(form.thanksgiving_for_light, shared),
      });
      g.dynamic.thanksgivingForLightPresent = true;
    }

    if (form.phos_hilaron && form.phos_hilaron.length) {
      const items = flattenSegs(form.phos_hilaron, shared);
      g.subsections.push({ label: 'Phos Hilaron', segments: items });
      g.dynamic.phosHilaronPresent = true;
    }

    if (form.invitatory && form.invitatory.length) {
      const items = flattenSegs(invitatorySegments(form), shared);
      g.subsections.push({ label: 'Invitatory Psalm', segments: items });
      const labelSeg = items.find(s => s.type === 'label');
      g.dynamic.invitatory = { citation: labelSeg ? labelSeg.text : '' };
    }

    sections.push(g);
  }

  // ── Proclamation ───────────────────────────────────────────────────
  const lessons = officeData.lessons || [];
  const psalms = officeData.psalms || [];
  const psalmSets = officeData.psalm_sets;

  const p = { name: 'Proclamation', visible: true, subsections: [], dynamic: {} };

  p.dynamic.psalms = psalms.length ? psalms.map(c => typeof c === 'object' ? c : { citation: c }) : undefined;
  p.dynamic.psalmSets = psalmSets
    ? psalmSets.map(set => set.map(c => typeof c === 'object' ? c : { citation: c }))
    : undefined;
  p.dynamic.psalmDoxologyPresent = !!(doxology && (psalms.length || (psalmSets && psalmSets.length)));
  p.dynamic.readings = lessons.map(l => ({
    citation: typeof l === 'object' ? l.citation : l,
    optional: !!(typeof l === 'object' && l.optional),
  }));
  p.dynamic.readingResponsePresent = !!(readingResponse);
  if (officeData.lessons_pick)
    p.dynamic.lessonsPick = { pick: officeData.lessons_pick, total: lessons.length };

  // Psalm / Reading rubrics — the fixed text printed around the lectionary
  // content (#84). Both blocks stand ahead of the scripture they introduce:
  // the psalms and lessons are dynamic data here, not subsections, and app.js
  // renders both blocks before the readings for the same reason. Interleaving
  // each rubric with the content it sits beside on the page is #77.
  if (form && form.psalm_rubrics && form.psalm_rubrics.length) {
    p.subsections.push({
      label: 'The Psalm',
      segments: flattenSegs(rubricBlockSegments(form.psalm_rubrics), shared),
    });
  }

  if (form && form.reading_rubrics && form.reading_rubrics.length) {
    p.subsections.push({
      label: 'The Reading',
      segments: flattenSegs(rubricBlockSegments(form.reading_rubrics), shared),
    });
  }

  // Responsory
  if (form && form.responsory) {
    p.subsections.push({
      label: 'The Responsory',
      segments: flattenSegs(form.responsory, shared),
    });
  }

  // Canticle
  if (form && form.canticle) {
    p.subsections.push({
      label: 'The Canticle',
      segments: flattenSegs(form.canticle, shared),
    });
    // Extract the canticle label from the alternatives structure
    const canticleResolved = resolveSharedRef(form.canticle, shared);
    if (Array.isArray(canticleResolved) && canticleResolved.length) {
      const alt = canticleResolved.find(s => s.type === 'alternatives');
      if (alt && alt.groups && alt.groups[0]) {
        p.dynamic.canticleLabel = alt.groups[0].label || null;
      }
    }
  }

  // ── Affirmation (subsection of Proclamation) ──────────────────────
  if (form && form.affirmation && form.affirmation.length) {
    p.subsections.push({
      label: 'Affirmation of Faith',
      segments: flattenSegs(form.affirmation, shared),
    });
    p.dynamic.hasAffirmation = true;
  }

  sections.push(p);

  // ── Prayers ────────────────────────────────────────────────────────
  const hasPrayers = form && (
    (form.intercessions && form.intercessions.length) ||
    (form.litany && form.litany.length) ||
    (form.lords_prayer_intro && form.lords_prayer_intro.length) ||
    (form.seasonal_collects && form.seasonal_collects.length) ||
    officeData.collect ||
    (fatsEntry && fatsEntry.collect) ||
    collectInline
  );

  if (hasPrayers) {
    const pr = { name: 'Prayers', visible: true, subsections: [], dynamic: {} };

    // Intercessions
    if (form.intercessions && form.intercessions.length) {
      const items = flattenSegs(form.intercessions, shared);
      pr.subsections.push({ label: 'Intercessions and Thanksgivings', segments: items });
      pr.dynamic.intercessionsCount = items.length;
    }

    // Litany
    if (form.litany && form.litany.length) {
      const items = flattenSegs(form.litany, shared);
      pr.subsections.push({ label: 'The Litany', segments: items });
      pr.dynamic.litanyLeaderCount = items.filter(i => i.type === 'leader').length;
      pr.dynamic.litanyResponseCount = items.filter(i => i.type === 'response').length;
    }

    // Collect
    const seasonalSegs = form.seasonal_collects
      ? filterSeasonalCollects(form.seasonal_collects, weekIdx || 0)
      : [];
    const seasonalItems = flattenSegs(seasonalSegs, shared);
    pr.dynamic.collectSeasonalItems = seasonalItems;

    if (collectRef) {
      pr.dynamic.collectRef = collectRef;
      // Occasional Prayer alternate from collect ref (e.g. "344 or 8, 677")
      const occPage = collectSecondaryPage(collectRef);
      if (occPage && collects && collects[occPage]) {
        pr.dynamic.collectOccasional = {
          page: parseInt(occPage),
          name: collects[occPage].name || '',
          text: collects[occPage].text || '',
        };
      }
    }
    if (collectInline) {
      pr.dynamic.collectInline = { name: collectInline.name, text: collectInline.text };
    }
    if (fatsEntry && fatsEntry.collect) {
      pr.dynamic.collectFatsFallback = true;
    }

    // Lord's Prayer
    if (form.lords_prayer_intro && form.lords_prayer_intro.length) {
      pr.subsections.push({
        label: "The Lord's Prayer",
        segments: flattenSegs(form.lords_prayer_intro, shared),
      });
      pr.dynamic.lordsPrayerPresent = true;
    }

    sections.push(pr);
  }

  // ── Sending ────────────────────────────────────────────────────────
  if (form && form.dismissal && form.dismissal.length) {
    const s = { name: 'Sending', visible: true, subsections: [], dynamic: {} };
    const items = flattenSegs(form.dismissal, shared);
    s.subsections.push({ label: 'The Dismissal', segments: items });
    s.dynamic.dismissalContainsAmen = items.some(i => i.text.includes('Amen'));
    sections.push(s);
  }

  return {
    meta: {
      officeType: officeType,
      season: season,
      opening: opening || 'ordinary',
      formKey: form._key || '',
      weekIdx: weekIdx || 0,
      hasAlternateObservance: !!(officeData.alternate),
    },
    sections,
  };
}

/**
 * Full office as structured JSON — thin wrapper around assembleSections
 * for consumers that want the data directly (validators, audit tools).
 */
export function renderOfficeJSON(cfg) {
  return assembleSections(cfg);
}
