#!/usr/bin/env node
/**
 * tools/validate_lectionary.cjs — verify extraction integrity AND referential
 * resolution for every date in the lectionary.
 *
 * Two different classes of check, both walking all ~397 dates x 2 offices:
 *   1. Syntax — psalm references are valid numbers, lesson citations parse,
 *      no raw HTML entities leaked through, collect refs look like page numbers.
 *   2. Resolution — every reference a rendered office actually depends on
 *      resolves to real data: the collect page exists in data/collects.json,
 *      every psalm number exists in data/psalter.json, every lesson citation
 *      resolves to at least one real verse in the KJV translation data.
 *      Reuses the exact runtime resolution functions from web/render.js
 *      (lookupCollect, parsePsalmCitation, parseCitation, parseRanges,
 *      extractVersesWithChapter) rather than reimplementing the parsing —
 *      a syntax-only check already missed a real bug once (BUG: six Sunday-
 *      in-Lent collect pages silently dropped by extraction, "collect ref
 *      is a well-formed page number" passed while the page didn't exist;
 *      see issue #18) precisely because it never checked resolution.
 *
 * Usage: node tools/validate_lectionary.cjs [--json]
 */

const { readdirSync, readFileSync, existsSync } = require('fs');
const { join, dirname } = require('path');
const root = join(dirname(__filename), '..');

// Pattern: bare psalm number (converter strips "Ps" prefix)
const PSALM_RE = /^\d+$/;
// Pattern: "119:1-24" or "18:1-20" (bare verse-range in psalm_sets)
const PSALM_VERSE_RE = /^\d+:\d+/;
// Pattern: lesson citation — book name + chapter:verse or chapter-verse
// Accepts: "1 Cor 2:6-16", "Jude 1-16", "3 Jn 1-15", "Is 42:(1-9), 10-17"
const LESSON_RE = /^\d?\s*[A-Z][A-Za-z]*\s+\d+/;
// Pattern: collect ref — page number, optionally with qualifiers
// Accepts: "384", "438/9", "430 or FAS 359", "268 (Com: 434 or FAS 361)"
const COLLECT_RE = /^\d+/;

/*
 * Names that match more than one For All the Saints life (#136). The lookup
 * takes the earliest-named, which is the day's principal, so the day is right
 * and its second person is unreachable. Licensed on conservation_baseline's
 * terms: a new one fails, and one that stops being ambiguous fails until its
 * entry goes.
 */
const KNOWN_AMBIGUOUS_FATS = {};

/*
 * ADR 0018 gives an alternate its own colour and rank by matching its label
 * against the name column's secondary lines, and keeps the day's where no line
 * matches. That fallback is safe but silently describes the other observance,
 * and the ADR's own Negative section asked for it to be counted. These are the
 * slots where the name column states no identity for the alternate to take, so
 * there is nothing to match rather than a match that failed.
 *
 * Licensing runs both ways, as conservation_baseline.json's does: an alternate
 * that starts carrying its own identity, or that stops existing, fails until
 * its entry goes — so the count only moves when something actually changed.
 */
const KNOWN_NO_ALTERNATE_IDENTITY = {
  '2025-12-29/morning': 133,
  '2025-12-29/evening': 133,
  '2026-01-04/morning': 133,
  '2026-01-04/evening': 133,
  '2026-01-12/morning': 133,
  '2026-01-12/evening': 133,
  '2026-06-03/morning': 133,
  '2027-01-03/morning': 133,
  '2027-01-03/evening': 133,
  '2027-11-06/evening': 133,
  '2027-12-29/morning': 133,
  '2027-12-29/evening': 133,
};

function checkCitation(cit) {
  const results = [];
  const parts = cit.split(/\s+or\s+/);
  for (const part of parts) {
    // Strip parenthetical annotations: "95 (Invitatory)" → "95"
    const trimmed = part.trim().replace(/\s*\([^)]*\)\s*/g, ' ').trim();
    if (!trimmed) continue;
    if (PSALM_RE.test(trimmed)) continue;
    if (PSALM_VERSE_RE.test(trimmed)) continue;
    if (LESSON_RE.test(trimmed)) continue;
    if (trimmed.match(/^\(/)) continue; // optional lesson in parens
    results.push(trimmed);
  }
  return results.length === 0 ? null : results;
}

// ── Resolution helpers ──────────────────────────────────────────────────────

const nrsvueDir = join(root, 'data/translations/nrsvue');
const hasNrsvue = existsSync(nrsvueDir);

const KNOWN_TEXTUAL_DIVERGENCES = {
  '2 Cor 13:1-14': 'v12-13 joined in Greek critical text vs split in KJV',
  '3 Jn 1-15': 'v14 split into 14 & 15 in Greek critical text vs KJV',
  '3 Jn 1:1-15': 'v14 split into 14 & 15 in Greek critical text vs KJV',
  'Sir 1:1-10, 18-27': 'vv 5, 7, 21 omitted in Greek Septuagint vs Vulgate/KJV',
  'Sir 3:17-31': 'v 19 omitted in Greek Septuagint vs Vulgate/KJV',
  'Sir 11:2-20': 'vv 15-16 omitted in Greek Septuagint vs Vulgate/KJV',
  'Sir 28:14-26': 'v 25 omitted in Greek Septuagint vs Vulgate/KJV',
  'Sir 43:1-22': 'v 16 omitted in Greek Septuagint vs Vulgate/KJV',
  'Sir 44:19—45:5': 'v 44:23 versification in Greek vs KJV',
};

// Critical-text NT verses omitted in NRSVue (kept as empty "" in JSON and
// intentionally skipped by extractVersesWithChapter). Accounting by chapter:verse
// avoids listing every citation slice across lectionary years.
const KNOWN_NRSVUE_OMITTED_VERSES = new Set([
  'Matthew:17:21', 'Matthew:18:11', 'Matthew:23:14',
  'Mark:7:16', 'Mark:9:44', 'Mark:9:46', 'Mark:11:26', 'Mark:15:28',
  'Luke:17:36', 'Luke:23:17',
  'John:5:4',
  'Acts:8:37', 'Acts:15:34', 'Acts:24:7', 'Acts:28:29',
  'Romans:16:24',
]);

const _bookCache = new Map();
function loadBook(file, translation = 'kjv') {
  const key = `${translation}:${file}`;
  if (_bookCache.has(key)) return _bookCache.get(key);
  const path = join(root, `data/translations/${translation}`, `${file}.json`);
  const book = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null;
  _bookCache.set(key, book);
  return book;
}

/** Check that a lesson citation resolves to valid verses in KJV (always)
 * and in NRSVue (when local data present), validating translation parity. */
function checkLessonResolution(citation, date, ot, idx, { parseCitation, parseRanges, extractVersesWithChapter }, failures) {
  const parts = citation.split(/\s+or\s+/);
  let defaultAbbrev = null;
  for (const part of parts) {
    let trimmed = part.trim();
    let parsed = parseCitation(trimmed);
    if (!parsed && defaultAbbrev && /^\d/.test(trimmed)) {
      parsed = parseCitation(`${defaultAbbrev} ${trimmed}`);
    }
    if (parsed) defaultAbbrev = parsed.abbrev;
    if (!parsed) {
      failures.push({ date, office: ot, detail: `lesson[${idx}] "${trimmed}" parseCitation returned null` });
      continue;
    }
    const ranges = parseRanges(parsed.rest);
    if (!ranges.length) {
      failures.push({ date, office: ot, detail: `lesson[${idx}] "${trimmed}" parseRanges returned empty` });
      continue;
    }

    const kjvBook = loadBook(parsed.file, 'kjv');
    if (!kjvBook) {
      failures.push({ date, office: ot, detail: `lesson[${idx}] "${trimmed}" — KJV missing book "${parsed.file}"` });
      continue;
    }
    const kVerses = ranges.flatMap(r => extractVersesWithChapter(kjvBook, r));
    if (!kVerses.length) {
      failures.push({ date, office: ot, detail: `lesson[${idx}] "${trimmed}" does not resolve to any verses in KJV` });
    }

    if (hasNrsvue) {
      const nrsvueBook = loadBook(parsed.file, 'nrsvue');
      if (!nrsvueBook) {
        failures.push({ date, office: ot, detail: `lesson[${idx}] "${trimmed}" — NRSVue missing book "${parsed.file}"` });
        continue;
      }
      const nVerses = ranges.flatMap(r => extractVersesWithChapter(nrsvueBook, r));
      if (!nVerses.length) {
        failures.push({ date, office: ot, detail: `lesson[${idx}] "${trimmed}" does not resolve to any verses in NRSVue` });
      }
      for (const v of nVerses) {
        if (v.text && v.text.includes('Many great teachings have been given')) {
          failures.push({ date, office: ot, detail: `lesson[${idx}] "${trimmed}" contains Prologue text in NRSVue` });
        }
      }
      const omittedCritical = kVerses.filter(
        v => KNOWN_NRSVUE_OMITTED_VERSES.has(`${parsed.file}:${v.ch}:${v.v}`)
          && String(nrsvueBook[String(v.ch)]?.[String(v.v)] ?? '').trim() === ''
      ).length;
      if (nVerses.length + omittedCritical !== kVerses.length && !KNOWN_TEXTUAL_DIVERGENCES[trimmed]) {
        failures.push({ date, office: ot, detail: `lesson[${idx}] "${trimmed}" verse count mismatch: NRSVue=${nVerses.length}, KJV=${kVerses.length}` });
      }
    }
  }
}

/** Returns [{raw, num, start, end}, ...] for each " or "-separated
 * alternative in a psalm citation that parses to a numeric psalm reference.
 * `start`/`end` are null for a bare whole-psalm citation. */
function psalmNumbersIn(cit, parsePsalmCitation) {
  return cit.split(/\s+or\s+/).map(part => {
    const trimmed = part.trim().replace(/\s*\([^)]*\)\s*/g, ' ').trim();
    if (!trimmed) return null;
    const { num, start, end } = parsePsalmCitation(trimmed);
    return isNaN(num) ? null : { raw: trimmed, num, start, end };
  }).filter(Boolean);
}

/** The verse numbers data/psalter.json actually has for one psalm. */
function psalmVerseNums(psalter, num) {
  const text = psalter[String(num)]?.text || '';
  return new Set([...text.matchAll(/^(\d+)\s/gm)].map(m => parseInt(m[1], 10)));
}

/** True if a psalm citation's own verse range (if it has one) is internally
 * coherent (start <= end) and resolves to at least one real verse — the
 * check `psalmNumbersIn`'s number-only pass cannot make, and the gap #149's
 * "(34-30)" typo (start > end, so nothing in the range could ever be a real
 * verse) fell through. A bare whole-psalm citation has no range to check. */
function resolvesToPsalmVerses(psalter, num, start, end) {
  if (start === null) return true;
  if (start > end) return false;
  const verses = psalmVerseNums(psalter, num);
  for (let v = start; v <= end; v++) if (verses.has(v)) return true;
  return false;
}

/** Parse+resolve checks for one psalm citation string, against both
 * data/psalter.json's psalm numbers and its actual verses. Shared by the
 * `psalms`, `psalm_sets`, and `omit` walks below so the three cannot drift. */
function checkPsalmCitation(cit, label, date, ot, psalter, parsePsalmCitation, failures) {
  if (!cit) {
    failures.push({ date, office: ot, detail: `${label} empty citation` });
    return;
  }
  if (checkCitation(cit)) {
    failures.push({ date, office: ot, detail: `${label} unparseable: "${cit}"` });
    return;
  }
  for (const { raw, num, start, end } of psalmNumbersIn(cit, parsePsalmCitation)) {
    if (!psalter[String(num)]) {
      failures.push({ date, office: ot, detail: `${label} "${raw}" — Psalm ${num} not found in psalter.json` });
    } else if (!resolvesToPsalmVerses(psalter, num, start, end)) {
      failures.push({ date, office: ot, detail: `${label} "${raw}" — verse range does not resolve to any real verse in Psalm ${num}` });
    }
  }
}

async function main() {
  const { parseCitation, parseRanges, extractVersesWithChapter, parsePsalmCitation, lookupCollect, collectCommemorations, fatsCandidates } =
    await import('../web/render.js');

  const useJson = process.argv.includes('--json');
  const lectionaryDir = join(root, 'data/lectionary');
  let files;
  try {
    files = readdirSync(lectionaryDir).filter(f => f.endsWith('.json')).sort();
  } catch (_) {
    console.error('No lectionary data found.');
    process.exit(useJson ? 0 : 1);
  }

  const collects = JSON.parse(readFileSync(join(root, 'data/collects.json'), 'utf8'));
  const fatsPath = join(root, 'data/fats/saints.json');
  const fats = existsSync(fatsPath) ? JSON.parse(readFileSync(fatsPath, 'utf8')) : null;
  const psalter = JSON.parse(readFileSync(join(root, 'data/psalter.json'), 'utf8'));

  const failures = [];
  let dates = 0, offices = 0;
  const noIdentity = new Set();
  const ambiguousFats = new Set();

  for (const file of files) {
    const data = JSON.parse(readFileSync(join(lectionaryDir, file), 'utf8'));
    for (const [date, day] of Object.entries(data).sort()) {
      dates++;

      // Check for raw HTML entities that should have been cleaned
      const rawName = day.name || '';
      if (/&mdash;|&amp;|<br>|&#\d+;/.test(rawName)) {
        failures.push({ date, field: 'name', detail: `contains HTML entity: "${rawName.slice(0,40)}"` });
      }

      // A name matching two different lives resolves to one of them and says
      // nothing about the other (#136). The pick is the earliest-named, which
      // is the day's principal — but a day naming two people is a day whose
      // second life no reader can reach.
      if (fats) {
        for (const person of [day.name, ...(day.commemorations || []).map(c => c.name)]) {
          if (!person) continue;
          const candidates = fatsCandidates(fats, person);
          const key = `${date}/${person}`;
          if (candidates.length > 1) {
            ambiguousFats.add(key);
            if (!(key in KNOWN_AMBIGUOUS_FATS)) {
              failures.push({ date, detail:
                `"${person}" matches ${candidates.length} For All the Saints entries ` +
                `(${candidates.join(', ')}); only the first is reachable (#136)` });
            }
          }
        }
      }

      // Day metadata
      if (!day.name || !day.name.trim()) {
        failures.push({ date, field: 'name', detail: 'missing' });
      }
      if (!day.colour || !day.colour.trim()) {
        failures.push({ date, field: 'colour', detail: 'missing' });
      }
      if (!day.rank || !day.rank.trim()) {
        failures.push({ date, field: 'rank', detail: 'missing' });
      }

      for (const ot of ['morning', 'evening']) {
        offices++;
        const od = day[ot];
        if (!od) {
          failures.push({ date, office: ot, detail: 'missing office entry' });
          continue;
        }

        // An alternate the reader can select but which the name column never
        // identified (#133). `optional` is the field ADR 0018's match sets on
        // every line it matches, where `colour` needs the line to carry a
        // decoration — so this is the test web/app.js suppresses the chips on,
        // and auditing the other one would count a matched line that named no
        // colour as though nothing had matched at all.
        if (od.alternate && od.alternate.optional === undefined) {
          const key = `${date}/${ot}`;
          noIdentity.add(key);
          if (!(key in KNOWN_NO_ALTERNATE_IDENTITY)) {
            failures.push({ date, office: ot, detail:
              `alternate ${JSON.stringify(od.alternate.label || null)} matched no name-column ` +
              `line, so selecting it shows no colour or rank at all (#133)` });
          }
        }

        // Psalm citations must parse as valid psalm references AND resolve
        // to a real psalm and a real verse range in data/psalter.json — an
        // entry's own citation, and (for a merged span, #78) each of its
        // `omit` sub-citations.
        const psalms = od.psalms || [];
        for (let i = 0; i < psalms.length; i++) {
          const p = psalms[i];
          const cit = typeof p === 'object' ? p.citation : p;
          checkPsalmCitation(cit, `psalm[${i}]`, date, ot, psalter, parsePsalmCitation, failures);
          if (typeof p === 'object' && Array.isArray(p.omit)) {
            p.omit.forEach((o, oi) => checkPsalmCitation(
              o?.citation, `psalm[${i}].omit[${oi}]`, date, ot, psalter, parsePsalmCitation, failures));
          }
        }

        // Psalm sets: each entry must parse and resolve the same way.
        if (od.psalm_sets) {
          for (let gi = 0; gi < od.psalm_sets.length; gi++) {
            const group = od.psalm_sets[gi];
            for (let pi = 0; pi < group.length; pi++) {
              const p = group[pi];
              const cit = typeof p === 'object' ? p.citation : p;
              checkPsalmCitation(cit, `psalm_set[${gi}][${pi}]`, date, ot, psalter, parsePsalmCitation, failures);
              if (typeof p === 'object' && Array.isArray(p.omit)) {
                p.omit.forEach((o, oi) => checkPsalmCitation(
                  o?.citation, `psalm_set[${gi}][${pi}].omit[${oi}]`, date, ot, psalter, parsePsalmCitation, failures));
              }
            }
          }
        }

        if (!psalms.length && !od.psalm_sets) {
          failures.push({ date, office: ot, detail: 'no psalms or psalm_sets' });
        }

        // Lesson citations must match book:chapter:verse pattern AND resolve
        // to at least one real verse in the KJV translation data.
        if (!od.lessons || !od.lessons.length) {
          failures.push({ date, office: ot, detail: 'no lessons' });
        } else {
          for (let i = 0; i < od.lessons.length; i++) {
            const lesson = od.lessons[i];
            const citation = typeof lesson === 'object' ? lesson.citation : lesson;
            if (!citation || typeof citation !== 'string' || !citation.trim()) {
              failures.push({ date, office: ot, detail: `lesson[${i}] empty citation` });
              continue;
            }
            if (!LESSON_RE.test(citation)) {
              failures.push({ date, office: ot, detail: `lesson[${i}] unparseable: "${citation}"` });
            } else {
              checkLessonResolution(citation, date, ot, i, { parseCitation, parseRanges, extractVersesWithChapter }, failures);
            }
            // Check for raw HTML entities
            if (/&mdash;|&amp;|<br>/.test(citation)) {
              failures.push({ date, office: ot, detail: `lesson[${i}] contains HTML entity` });
            }
          }
        }

        // Collect reference: must start with a page number if present, AND
        // that page must actually exist in data/collects.json. (This is the
        // check that was missing when 6 real collects went silently missing
        // — a well-formed page-number string isn't the same as a page that
        // exists. See file header.)
        if (od.collect !== undefined && od.collect !== null) {
          const ref = String(od.collect);
          if (!COLLECT_RE.test(ref)) {
            failures.push({ date, office: ot, detail: `collect unparseable: "${ref}"` });
          } else if (!lookupCollect(collects, ref)) {
            failures.push({ date, office: ot, detail: `collect "${ref}" does not resolve to any entry in collects.json` });
          }
          // The commemoration's own collect, named in parentheses (#135). The
          // leading-page check above cannot see it, so an unresolvable common
          // would reach a rendered tab as "Collect not available."
          for (const cm of collectCommemorations(ref)) {
            for (const page of cm.pages) {
              if (!collects[page]) {
                failures.push({ date, office: ot, detail:
                  `commemoration collect p.${page}${cm.of ? ` (${cm.of})` : ''} in "${ref}" ` +
                  `does not resolve to any entry in collects.json` });
              }
            }
          }
        }
      }
    }
  }

  for (const key of Object.keys(KNOWN_AMBIGUOUS_FATS)) {
    if (!ambiguousFats.has(key)) {
      const [date] = key.split('/');
      failures.push({ date, detail:
        `licensed in KNOWN_AMBIGUOUS_FATS (#${KNOWN_AMBIGUOUS_FATS[key]}) but the name ` +
        `resolves to one life now, or is gone — delete the entry` });
    }
  }

  // A licence for a slot that now carries its own identity — or that no longer
  // has an alternate at all — is spent, and the commit that fixed it should
  // have taken the entry with it.
  for (const key of Object.keys(KNOWN_NO_ALTERNATE_IDENTITY)) {
    if (!noIdentity.has(key)) {
      const [date, office] = key.split('/');
      failures.push({ date, office, detail:
        `licensed in KNOWN_NO_ALTERNATE_IDENTITY (#${KNOWN_NO_ALTERNATE_IDENTITY[key]}) but the ` +
        `alternate has an identity now, or is gone — delete the entry` });
    }
  }

  if (useJson) {
    console.log(JSON.stringify({
      dates_checked: dates,
      offices_checked: offices,
      failures: failures,
      failure_count: failures.length,
    }, null, 2));
    process.exit(0);
  }

  console.log(`Lectionary extraction check: ${dates} dates, ${offices} offices`);
  if (failures.length === 0) {
    console.log('All lectionary entries correctly extracted.');
    return;
  }

  console.log(`\n${failures.length} failure(s):\n`);
  for (const f of failures) {
    const loc = f.office ? `${f.date} ${f.office}` : f.date;
    console.log(`  ${loc}: ${f.field || ''} ${f.detail}`);
  }
  process.exit(1);
}

main().catch(e => { console.error(e); process.exit(1); });
