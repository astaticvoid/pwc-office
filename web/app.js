'use strict';

import {
  esc, seasonOf, officeFormSeason, seasonalCollectPeriodIndex, formKey, formatSeasonLabel,
  filterSeasonalCollects, renderAlternatives, renderSegments, renderSubsection, renderSubsectionWithCitation,
  lessonHtml, lessonsPickRubricHtml,
  SC_HEADER, SC_FOOTER, SC_CONTINUES,
  collectSecondaryPage, collectCommemorations, assembleSections, formatLiturgicalText, invitatorySegments, phosHilaronSegments,
  splitPsalmRubrics, splitReadingRubrics,
  parsePsalmCitation, parsePsalmText, psalmDisplayMeta,
  renderScriptureReading, scriptureAttributionText, translationLabel,
  collectPageNum, lookupCollect, lookupFatsEntry, resolveFatsCollects, penitentialSegments,
  dayMarkers,
} from './render.js';
import {
  createDefaultDayCacheManager,
  isWithinTemporalWindow,
} from './data-provider.js';

// ── Data path ─────────────────────────────────────────────────────────────────
// Dev: python3 -m http.server 8080 from repo root, open /web/ — web/data symlink
// Prod: web/ synced to S3 bucket root, data/ at same root
const DATA = 'data';
const isNative = !!(window.__pwcPlugins?.Capacitor?.isNativePlatform?.());

// ── Storage (localStorage + Capacitor Preferences) ────────────────────────────

function storageGet(key) {
  return localStorage.getItem(key);
}

function storageSet(key, value) {
  localStorage.setItem(key, value);
  if (isNative) {
    window.__pwcPlugins.Preferences.set({ key, value }).catch(() => {});
  }
}

function storageRemove(key) {
  try { localStorage.removeItem(key); } catch (_) {}
  if (isNative) {
    window.__pwcPlugins.Preferences.remove({ key }).catch(() => {});
  }
}

async function migrateStorageToPreferences() {
  if (!isNative) return;
  try {
    const { value: migrated } = await window.__pwcPlugins.Preferences.get({ key: 'pwc-storage-migrated' });
    if (migrated === '1') return;
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith('pwc-')) {
        await window.__pwcPlugins.Preferences.set({ key, value: storageGet(key) });
      }
    }
    await window.__pwcPlugins.Preferences.set({ key: 'pwc-storage-migrated', value: '1' });
  } catch (_) { /* Preferences unavailable */ }
}

async function restoreStorageFromPreferences() {
  if (!isNative) return;
  try {
    const { value: migrated } = await window.__pwcPlugins.Preferences.get({ key: 'pwc-storage-migrated' });
    if (migrated !== '1') return;
    if (localStorage.length > 0) return;
    const keys = ['pwc-translation', 'pwc-theme', 'pwc-font-size',
      'pwc-eval-dismissed', 'pwc-book-mode', 'pwc-alt-collect'];
    for (const key of keys) {
      const { value } = await window.__pwcPlugins.Preferences.get({ key });
      if (value) storageSet(key, value);
    }
  } catch (_) { /* Preferences unavailable */ }
}

// ── Native platform features ──────────────────────────────────────────────────

function updateNativeStatusBar() {
  if (!isNative || !window.__pwcPlugins?.StatusBar) return;
  const theme = document.documentElement.getAttribute('data-theme') || 'light';
  const { StatusBar, Style } = window.__pwcPlugins;
  const isDark = theme === 'dark';

  // Capacitor's naming is inverted and counter-intuitive:
  // - Style.Dark means "content suited for dark background" -> white/light text and icons.
  // - Style.Light means "content suited for light background" -> black/dark text and icons.
  const STATUS_ICONS_LIGHT = Style.Dark;

  // Both themes use a dark header bar:
  // - Light theme: dark pine green header (#15382A)
  // - Dark theme: deep pine charcoal header (#0F1A14, --color-nav-bg)
  // Therefore, icons must always be white/light (STATUS_ICONS_LIGHT) to ensure high contrast.
  StatusBar.setStyle({ style: STATUS_ICONS_LIGHT }).catch(() => {});
  StatusBar.setBackgroundColor({ color: isDark ? '#0F1A14' : '#15382A' }).catch(() => {});

  const SystemBars = window.__pwcPlugins.SystemBars;
  if (SystemBars?.setStyle && window.__pwcPlugins.Capacitor?.getPlatform?.() === 'android') {
    SystemBars.setStyle({ bar: 'StatusBar', style: Style.Dark }).catch(() => {});
    SystemBars.setStyle({ bar: 'NavigationBar', style: isDark ? Style.Dark : Style.Light }).catch(() => {});
  }
}

function initNativeFeatures() {
  if (!isNative) return;

  // Keyboard — hide accessory bar (no text inputs in the app)
  window.__pwcPlugins.Keyboard.setAccessoryBarVisible({ isVisible: false }).catch(() => {});

  // Back-button — minimize instead of exit
  window.__pwcPlugins.App.addListener('backButton', ({ canGoBack }) => {
    if (!canGoBack) {
      window.__pwcPlugins.App.minimizeApp().catch(() => {});
    }
  });

  // Offline detection
  window.__pwcPlugins.Network.getStatus().then(status => {
    window.__pwcOffline = !status.connected;
  }).catch(() => {});
  window.__pwcPlugins.Network.addListener('networkStatusChange', status => {
    window.__pwcOffline = !status.connected;
    if (status.connected && window.__pwcLastRoute) {
      initPage();
    }
  });

  // External links — open in device browser; in-app Privacy Policy navigates inside WebView
  document.addEventListener('click', e => {
    const link = e.target instanceof Element ? /** @type {HTMLAnchorElement|null} */ (e.target.closest('a')) : null;
    if (!link || !link.href) return;
    if (link.pathname && link.pathname.endsWith('/privacy.html')) {
      e.preventDefault();
      window.location.href = link.href;
      return;
    }
    if (!link.href.startsWith(window.location.origin) && link.href.startsWith('http')) {
      e.preventDefault();
      window.__pwcPlugins.Browser.open({ url: link.href }).catch(() => {});
    }
  });
}

// ── State ─────────────────────────────────────────────────────────────────────

const state = {
  date:        todayStr(),
  office:      defaultOffice(),
  observance:  'primary',
  // Deliberately not persisted: the standard opening is the book's default, so
  // a reader who makes no choice gets the ordinary service on every load.
  opening:     'ordinary',
  translation: storageGet('pwc-translation') || 'nrsvue',
  day:         null,
};

// Evening Prayer (and eve-of-feast observance) begins mid-afternoon in Anglican
// practice; 3pm is the traditional hinge.
function defaultOffice() {
  return new Date().getHours() >= 15 ? 'ep' : 'mp';
}

// ── Theme ─────────────────────────────────────────────────────────────────────

function applyTheme(targetTheme) {
  if (targetTheme === 'auto') {
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.setAttribute('data-theme', prefersDark ? 'dark' : 'light');
  } else {
    document.documentElement.setAttribute('data-theme', targetTheme);
  }
  updateThemeSegment(targetTheme);
  updateNativeStatusBar();
}

function initTheme() {
  const stored = storageGet('pwc-theme') || 'auto';
  applyTheme(stored);

  // Listen for system theme changes when in auto mode
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
    const currentStored = storageGet('pwc-theme') || 'auto';
    if (currentStored === 'auto') {
      document.documentElement.setAttribute('data-theme', e.matches ? 'dark' : 'light');
      updateNativeStatusBar();
    }
  });
}

function setTheme(themeVal) {
  if (themeVal === 'auto') {
    storageRemove('pwc-theme');
  } else {
    storageSet('pwc-theme', themeVal);
  }
  applyTheme(themeVal);
}

function updateThemeSegment(activeTheme) {
  const seg = document.getElementById('theme-seg');
  if (!seg) return;
  const buttons = seg.querySelectorAll('button[data-theme-val]');
  buttons.forEach(btn => {
    const val = btn.getAttribute('data-theme-val');
    const isActive = val === activeTheme;
    btn.classList.toggle('is-active', isActive);
    btn.setAttribute('aria-checked', isActive ? 'true' : 'false');
  });
}

// ── Font size ─────────────────────────────────────────────────────────────────

const FONT_SIZES = ['medium', 'large'];
const FONT_LABELS = { medium: 'Medium', large: 'Large' };

function initFontSize() {
  const raw = storageGet('pwc-font-size') || 'medium';
  const stored = raw === 'small' ? 'medium' : raw;
  document.documentElement.setAttribute('data-font-size', stored);
  updateFontSizeButton(stored);
}

function cycleFontSize() {
  const current = document.documentElement.getAttribute('data-font-size') || 'medium';
  const next = FONT_SIZES[(FONT_SIZES.indexOf(current) + 1) % FONT_SIZES.length];
  document.documentElement.setAttribute('data-font-size', next);
  storageSet('pwc-font-size', next);
  updateFontSizeButton(next);
}

function updateFontSizeButton(size) {
  const btn = document.getElementById('font-size-toggle');
  if (!btn) return;
  btn.textContent = FONT_LABELS[size] || 'A';
  btn.setAttribute('aria-label', `Text size: ${size}. Click to cycle.`);
}

// ── In-memory fetch cache ─────────────────────────────────────────────────────

const _cache = {
  offices:  null, // Promise<object>
  collects: null, // Promise<object>
  bounds:   null, // Promise<object>
  psalter:  null, // Promise<object>  — full psalter keyed by psalm number string
  fats:     null, // Promise<object>  — For All The Saints saints.json (optional, may be absent)
  months:   {},   // 'YYYY-MM' → Promise<object>  — monthly lectionary dicts
  books:    {},   // 'kjv/Numbers' → Promise<object>
};

/** Fetch JSON at `url` once; all callers share the same in-flight or resolved promise.
 *  A failed fetch clears its cache slot so a later retry actually re-fetches
 *  instead of replaying the same rejection forever. */
async function fetchOnce(key, url) {
  if (!_cache[key]) {
    _cache[key] = fetch(url)
      .then(r => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
      .catch(err => { _cache[key] = null; throw err; });
  }
  return _cache[key];
}

function fetchPsalm(num) {
  return fetchOnce('psalter', `${DATA}/psalter.json`)
    .then(psalter => {
      const ps = psalter[String(num)];
      if (!ps) throw new Error(`Psalm ${num} not found`);
      return ps;
    });
}


export const dayCacheManager = createDefaultDayCacheManager({
  apiBase: '/api/v3/calendar',
  storage: typeof localStorage !== 'undefined' ? localStorage : null,
  todayFn: todayStr,
});

/** Fetch the unified day entry for `dateStr` (YYYY-MM-DD) via DayCacheManager (ADR 0025).
 *  Falls back to legacy monthly lectionary JSON if running against old static assets. */
async function fetchDay(dateStr) {
  const reqTranslation = (!dayCacheManager.unrestricted && !isWithinTemporalWindow(dateStr, todayStr(), 30) && state.translation !== 'kjv')
    ? 'kjv'
    : state.translation;
  return await dayCacheManager.getDay(dateStr, { translation: reqTranslation });
}


// ── Load-error fallback ───────────────────────────────────────────────────────

/** Map a fetch failure to a short, non-technical message — never surface raw error text. */
function friendlyLoadError(err) {
  const msg = String(err && err.message);
  if (err?.status === 401 || /\b401\b/.test(msg) || /unauthorized/i.test(msg)) {
    return 'Authentication required. Please refresh the page and enter evaluation credentials.';
  }
  if (window.__pwcOffline || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
    return 'Network connection required. You appear to be offline.';
  }
  if (err && (err.isOfflineMiss || msg.includes('Network connection required'))) {
    return 'Unable to reach the server. Please check your internet connection and try again.';
  }
  // Browsers reject fetch() with a TypeError for network failures (DNS, CORS, connection drop).
  if (err instanceof TypeError) {
    return 'Unable to reach the server — check your internet connection and try again.';
  }
  // fetchOnce/fetchBook/fetchDay throw error with HTTP status codes (e.g. 404, 500, 502)
  if (/\b\d{3}\b/.test(msg)) {
    return 'This content isn’t available right now. Please try again shortly.';
  }
  return 'Something went wrong loading this content. Please try again.';
}

/** Render a graceful error message with a "Try again" button into `container`. */
function showLoadError(container, err, onRetry) {
  container.innerHTML = `<div class="error-msg">
    <p>${esc(friendlyLoadError(err))}</p>
    <button type="button" class="error-retry-btn">Try again</button>
  </div>`;
  const btn = container.querySelector('.error-retry-btn');
  if (btn) btn.addEventListener('click', onRetry, { once: true });
}

// ── Season computation ────────────────────────────────────────────────────────

// ── Liturgical colour → CSS hex ───────────────────────────────────────────────

const COLOUR_HEX = {
  'White':  '#f0ece2', 'Red':    '#8c2525', 'Green':  '#2d5a35',
  'Violet': '#5c3a8a', 'Blue':   '#2c5f8a', 'Rose':   '#b07a8a',
  'Black':  '#2c2820', 'Gold':   '#b8860b',
};

// Standard liturgical colours offered when rubric says "or other appropriate colour"
const OTHER_APPROPRIATE = ['White', 'Red', 'Green', 'Violet', 'Blue'];

function colourHexes(str) {
  if (!str) return [];
  const hexes = [];
  for (const part of str.split(' or ').map(s => s.trim())) {
    if (part === 'other appropriate colour') {
      for (const c of OTHER_APPROPRIATE) {
        const h = COLOUR_HEX[c];
        if (h && !hexes.includes(h)) hexes.push(h);
      }
    } else {
      const h = COLOUR_HEX[part];
      if (h && !hexes.includes(h)) hexes.push(h);
    }
  }
  return hexes;
}

// ── Routing ───────────────────────────────────────────────────────────────────

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

// ── Navigation ────────────────────────────────────────────────────────────────
// All navigation stays at the root URL — no hash-based routing.
// Refreshing always returns to today with the default office.

function navigateTo(date, office, observance) {
  state.date = date;
  state.office = office;
  state.observance = observance || state.observance || 'primary';
  render(state.date, state.office, state.translation);
}

function initPage() {
  state.date = todayStr();
  state.office = defaultOffice();
  state.observance = 'primary';
  render(state.date, state.office, state.translation);
}

function offsetDate(dateStr, days) {
  const d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// ── HTML helpers ──────────────────────────────────────────────────────────────

function formatRank(rank) {
  if (!rank) return '';
  return rank.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

// Day-level observances the header shows as their own meta items (#128).
// `fast_day` and the plain `eve_of:` tags reached the data under ADR 0017 and
// stopped there. They are facts about the calendar day, so both offices carry
// them — but an eve already naming the office it governs is not repeated.
// What one slot of the observance toggle is called. The header title and the
// toggle's own buttons must agree, or the day reads as two different days.
function observanceName(slot, day, isAlternate) {
  if (slot.rank === 'eve') return slot.title || slot.label;
  if (isAlternate) return slot.label || slot.name || day.name;
  return day.name;
}

// The header's name for the day. Where the calendar offers either of two
// observances of equal standing it has named two days, and choosing one of
// them for the title would be the app picking a branch on the reader's
// behalf — so both are named, joined as the calendar joins them (#129).
// A commemoration kept *under* the day is subordinate, not a second title,
// and travels as a marker instead.
//
// `activeName !== day.name` is how a selected alternate or an eve opts out:
// both name themselves, so the joined title belongs only to the day's own
// slot. An alternate carrying neither label nor name would fall back to
// day.name (observanceName) and take the joined title with it while showing
// its own propers — every published alternate carries a label, and
// unlabelled_alternates blocks extraction over one that does not.
function dayTitle(day, activeName) {
  if (activeName !== day.name || !day.commemoration_join) return activeName;
  const coequal = (day.commemorations || []).filter(c => c.coequal).map(c => c.name);
  return coequal.length
    ? [activeName, ...coequal].join(` ${day.commemoration_join} `)
    : activeName;
}


// ── Psalm parsing and rendering ───────────────────────────────────────────────

// `citation.omit` (ADR 0019 item 8) names verse spans that may be left out —
// shown, not hidden, per item 9: a control may only filter what a rubric
// makes optional, and nothing here makes a range of *verses within one
// reading* a thing to hide. `psalmOmitRanges` turns it into the [start, end]
// pairs renderPsalm brackets.
function psalmOmitRanges(citation) {
  if (typeof citation !== 'object' || !citation.omit) return null;
  return citation.omit.map(o => {
    const ref = parsePsalmCitation(o.citation);
    return [ref.start, ref.end];
  });
}

function psalmPlaceholder(citation) {
  const citStr = typeof citation === 'object' ? citation.citation : String(citation);
  const optional = typeof citation === 'object' && citation.optional;
  const label = optional ? `[${citStr}]` : citStr;
  const omit = psalmOmitRanges(citation);
  const omitAttr = omit ? ` data-omit="${esc(omit.map(([s, e]) => `${s}-${e}`).join(','))}"` : '';
  return `<div class="psalm-loading" data-citation="${esc(citStr)}"${omitAttr}><p class="loading">Psalm ${esc(label)}…</p></div>`;
}

async function renderPsalm(citStr, omitRanges) {
  const ref = parsePsalmCitation(citStr);
  const data = await fetchPsalm(ref.num);
  const verses = parsePsalmText(data.text, data.number);
  const filtered = ref.start !== null ? verses.filter(v => v.num >= ref.start && v.num <= ref.end) : verses;
  // Clamp each omit range to the verses actually rendered: a citation's
  // omit span can name a verse the psalter doesn't have (a bad span, or one
  // trimmed by `ref`), and bracketing on the citation's own numbers would
  // then open a '[' with no verse left to carry the matching ']'.
  const clampedOmitRanges = (omitRanges || [])
    .map(([s, e]) => filtered.filter(v => v.num >= s && v.num <= e).map(v => v.num))
    .filter(nums => nums.length)
    .map(nums => [Math.min(...nums), Math.max(...nums)]);
  // A single (untabbed) psalm's citation appears nowhere else on the page —
  // psalmHtml only puts the citation on a tab label when there's more than
  // one psalm to choose between (#162) — so a partial citation's verse range
  // has to survive into this heading or the reader has no way to know they
  // aren't seeing the whole psalm.
  const { range, versificationNote } = psalmDisplayMeta(data.number, ref, verses);
  const titleHtml = `<p class="psalm-title">Psalm ${data.number}${range}${data.title ? ` — <span lang="la">${data.title}</span>` : ''}</p>`;
  const noteHtml = versificationNote ? `<p class="psalm-versification-note">${esc(versificationNote)}</p>` : '';
  // Each verse is its own block. formatLiturgicalText emits block-level lines,
  // so a <br> join would add an empty line box between every verse, and the
  // number would sit on a line above its own text.
  const versesHtml = filtered.map(v => {
    const range = clampedOmitRanges.find(([s, e]) => v.num >= s && v.num <= e);
    const prefix = `${range && v.num === range[0] ? '[' : ''}<sup>${v.num} </sup>`;
    const suffix = range && v.num === range[1] ? ']' : '';
    const txt = formatLiturgicalText(v.text, prefix, suffix);
    return `<span class="psalm-verse">${txt}</span>`;
  }).join('');
  return `${titleHtml}${noteHtml}<p class="psalm-block">${versesHtml}</p>`;
}

// ── Scripture citation parsing ────────────────────────────────────────────────
// Citation parsing lives in render.js, which is the module non-browser tools can
// import — app.js touches `window` at module scope, and validate_lectionary.cjs
// needs the parsers to check that every lectionary reading resolves to real
// verses (#19).


// ── Office HTML building ──────────────────────────────────────────────────────

// Monotonic ID salt: keeps tab/panel IDs unique when the same stateKey
// renders twice in one document — e.g. a primary and alternate observance
// with identical psalm/reading citations (render.js's renderAlternatives
// has the same _altUid for the same reason). stateKey/data-key stay shared
// so cross-block tab sync and localStorage persistence are unchanged.
let _tabUid = 0;

// Builds a tab widget from [label, htmlContent] pairs, restoring the
// selection saved under stateKey (ADR 0014's alternatives-tab convention,
// shared by the collect, psalm, and reading selectors).
function tabBlockHtml(stateKey, entries) {
  const idBase = stateKey.replace(/[^a-zA-Z0-9-]/g, '_') + '-' + (++_tabUid);
  const savedIdx = parseInt(storageGet(stateKey) || '0');
  const activeIdx = Math.min(Math.max(0, savedIdx), entries.length - 1);
  // Mirrors renderAlternatives in render.js — keep the two in step.
  const tabs = entries.map(([label], i) =>
    `<button class="alt-tab${i === activeIdx ? ' alt-tab-active' : ''}" role="tab" aria-selected="${i === activeIdx}" aria-controls="${idBase}-panel-${i}" id="${idBase}-tab-${i}" data-idx="${i}" data-key="${esc(stateKey)}">${esc(label)}</button>`
  ).join('');
  const panels = entries.map(([, content], i) =>
    `<div class="alt-panel${i !== activeIdx ? ' alt-panel-hidden' : ''}" role="tabpanel" id="${idBase}-panel-${i}" aria-labelledby="${idBase}-tab-${i}" data-idx="${i}">${content}</div>`
  ).join('');
  return `<div class="alt-block"><div class="alt-tabs" role="tablist">${tabs}</div>${panels}</div>`;
}

function gloriaHtml(shared, cue) {
  if (!shared || !shared.doxology) return '';
  // `cue` is the book's own "At the end of the Psalm…" / "After the Psalm…"
  // rubric, extracted per form because the wording differs across them (#84).
  // It introduces the Gloria, so it travels with it into each tab panel rather
  // than sitting above the psalms.
  return renderSegments(cue || [], shared, false)
    + `<div class="psalm-gloria">${renderAlternatives(shared.doxology, shared, 'doxology')}</div>`;
}

/**
 * Render the psalm section: rubric and a tab selector (All + one tab per
 * branch) over the appointed psalms, restored per ADR 0014. Each psalm's own
 * "Psalm N — Title" heading (from renderPsalm) introduces it individually.
 * Handles both psalm_sets (alternative groups) and plain psalms.
 * @param {import('./office-types.d.ts').LectionaryOffice} officeData - morning|evening office object from lectionary JSON
 * @param {object} shared - offices._shared
 * @returns {string} HTML string
 */
function psalmHtml(officeData, shared, doxologyCue) {
  const psalms = officeData.psalms || [];
  const psalmSets = officeData.psalm_sets;
  // No introduction is emitted here: the book prints one sentence whatever the
  // day appoints, extracted into form.psalm_rubrics and rendered once above
  // this by proclamationHtml (ADR 0019 item 6).
  //
  // The doxology and the cue introducing it sit OUTSIDE the selector, once, for
  // the same reason: the selector chooses which psalms are said, and the
  // doxology follows whichever they were, so it is not part of the choice.
  // Inside the panels it would print once per branch — book mode makes every
  // panel visible (`.alt-panel-hidden { display: block }`), so the reader would
  // meet the whole thing N+1 times over.
  let html = '';
  if (psalmSets && psalmSets.length) {
    const allFlat = psalmSets.flat();
    const setLabels = psalmSets.map(set =>
      set.map(p => { const c = typeof p === 'object' ? p.citation : p; return (typeof p === 'object' && p.optional) ? `[${c}]` : c; }).join(', ')
    );
    const stateKey = 'pwc-psalmset-' + allFlat.map(p => typeof p === 'object' ? p.citation : p).join('-');
    const entries = [['All', allFlat.map(psalmPlaceholder).join('')]].concat(
      psalmSets.map((set, si) => [setLabels[si], set.map(psalmPlaceholder).join('')]));
    html += tabBlockHtml(stateKey, entries);
  } else if (psalms.length > 1) {
    const stateKey = 'pwc-psalm-' + psalms.map(p => typeof p === 'object' ? p.citation : p).join('-');
    const entries = [['All', psalms.map(psalmPlaceholder).join('')]].concat(psalms.map(p => {
      const c = typeof p === 'object' ? p.citation : p;
      return [`Psalm ${c}`, psalmPlaceholder(p)];
    }));
    html += tabBlockHtml(stateKey, entries);
  } else if (psalms.length) {
    html += psalmPlaceholder(psalms[0]);
  }
  if (html) html += gloriaHtml(shared, doxologyCue);
  return html;
}

// A run of extracted rubrics under its section heading. `heading` is omitted
// for the runs that continue a section already headed above.
function rubricRunHtml(segs, shared, heading) {
  if (!segs || !segs.length) return '';
  return (heading ? `<h3 class="office-subsection-title">${esc(heading)}</h3>` : '')
    + `<div class="liturgy">${renderSegments(segs, shared, false)}</div>`;
}

/**
 * Render the full Proclamation of the Word section: psalms → lesson 1 →
 * responsory → lesson 2 → canticle, in book order, always. With more than one
 * appointed reading, the choice of how many to read is carried by rubrics —
 * the fixed head-of-section sentence and the book's own transition after the
 * first reading — not by a control that could hide the Responsory or the
 * Canticle from a per-reading view (ADR 0019 item 7, #77).
 * @param {object} officeData - morning|evening office object
 * @param {object} form - office form from offices.json
 * @param {object} shared - offices._shared
 * @returns {string} HTML string
 */
/**
 * What an observance's readings are headed by: its name, a rubric governing
 * when the office is used, or both. The two are set differently because they
 * are different things — the name is a caption on this block, the rubric is
 * the book speaking to whoever is praying (#132).
 * @param {import('./office-types.d.ts').LectionaryOffice} officeData - an office object, primary or alternate
 * @returns {string} HTML string
 */
function obsHeadingHtml(officeData) {
  let html = '';
  if (officeData.rubric) html += `<p class="office-rubric">${esc(officeData.rubric)}</p>`;
  if (officeData.label) html += `<p class="observance-label">${esc(officeData.label)}</p>`;
  return html;
}

function proclamationHtml(officeData, form, shared) {
  const lessons = (officeData.lessons || []);
  // The extracted Psalm/Reading rubrics (#84) print on both sides of the
  // lectionary content, so each block is split at the sentence that says which
  // side it belongs on — the same split cli/book.js uses, shared from render.js
  // so the two modes cannot drift. The doxology cue goes with the Gloria it
  // introduces, inside psalmHtml; the reading transitions follow the reading.
  // The reflection cue is a second sentence sharing the intro's own book
  // paragraph rather than a separately extracted rubric, so it doesn't get a
  // run here — it goes into lessonHtml, on the far side of the fetched
  // Scripture text from the sentence it was printed next to (#150).
  //
  // Each run is guarded on the content it introduces, as cli/book.js guards
  // the same runs: a day entry with no psalms or no lessons would otherwise
  // print "…continues with the Reading", "…continues with the Responsory or
  // the Canticle or both" and the two-reading rule back to back, with nothing
  // between them. Unreachable with shipped lectionary data — all 794 office
  // entries have lessons — but the rubrics describe content, so they go when
  // it does.
  const psalms = (officeData.psalms || []).length
    || ((officeData.psalm_sets || []).length ? 1 : 0);
  const psalm = psalms ? splitPsalmRubrics(form && form.psalm_rubrics) : {};
  const reading = lessons.length ? splitReadingRubrics(form && form.reading_rubrics) : {};
  let html = rubricRunHtml(psalm.intro, shared, 'The Psalm');
  html += psalmHtml(officeData, shared, psalm.doxologyCue);
  html += rubricRunHtml(reading.handoff, shared);
  html += rubricRunHtml(reading.intro, shared, 'The Reading');
  if (officeData.lessons_pick) html += lessonsPickRubricHtml(officeData.lessons_pick, lessons.length, reading.intro);
  if (lessons.length > 0) html += lessonHtml(lessons[0], shared, form, reading.reflection, true);
  html += rubricRunHtml(reading.after, shared);
  if (form) html += renderSubsection('The Responsory', form.responsory, shared, true);
  if (lessons.length > 1) html += lessonHtml(lessons[1], shared, form);
  if (form) html += renderSubsection('The Canticle', form.canticle, shared, true);
  for (const lesson of lessons.slice(2)) html += lessonHtml(lesson, shared, form);
  return html;
}

// The BAS book collects (data/collects.json) print without a closing "Amen."
// (the reader supplies it), while the seasonal collects carry one rendered
// bold as a congregational response. For consistency we add it here too —
// a deliberate divergence from the printed source. See issue #8.
function collectTextHtml(text) {
  const m = text.match(/^([\s\S]+?)\s*Amen\.?\s*$/);
  const body = m ? m[1] : text;
  // .seg-leader, not .collect-text (#156): .collect-text's own margin-bottom
  // is sp-4, meant to space it from whatever *unrelated* content follows a
  // collect elsewhere (occPanelHtml, fatsPanelHtml). Margins collapse to the
  // larger side, so a .collect-text + .seg-response {margin-top:0} rule can't
  // close that gap — only the earlier element's margin-bottom can. .seg-leader
  // already carries margin-bottom:0 and the same typography, which is exactly
  // what the seasonal collects' identical Amen-split gets via renderSegments.
  return `<p class="seg-leader">${esc(body)}</p><p class="seg-response">Amen.</p>`;
}

function collectHtml(collects, ref) {
  if (!ref) return '';
  const col = lookupCollect(collects, ref);
  const name = col && col.name ? col.name : `p. ${collectPageNum(ref) || ref}`;
  return `<p class="alt-source">${esc(name)}</p>`
       + (col ? collectTextHtml(col.text)
              : `<p class="scripture-fallback-note">Collect not available.</p>`);
}

// Renders the collect section as a toggle between the daily collect and
// the seasonal alternatives, as the rubric directs: "either…or".
// collectInline: day-level {name, text} extracted from special-day propers
// — used as the Collect of the Day when no BAS collect ref exists.
function collectToggleHtml(collects, collectRef, seasonalSegs, shared, fatsCollects, collectInline) {
  // Separate the general "Additional intercessions…" rubric (display above toggle)
  // from the actual seasonal collect content.
  let splitAt = 0;
  while (splitAt < seasonalSegs.length && seasonalSegs[splitAt].type === 'rubric'
         && SC_HEADER.test(seasonalSegs[splitAt].text)) splitAt++;
  const generalRubrics = seasonalSegs.slice(0, splitAt);
  const rest = seasonalSegs.slice(splitAt);
  const trailingRubrics = rest.filter(s => s.type === 'rubric' && SC_CONTINUES.test(s.text));
  const seasonalContent = rest.filter(
    s => !(s.type === 'rubric' && (SC_CONTINUES.test(s.text) || SC_FOOTER.test(s.text)))
  );
  const trailingHtml = trailingRubrics.length
    ? `<div class="liturgy">${renderSegments(trailingRubrics, shared)}</div>`
    : '';

  if (collectRef) collectInline = null; // BAS ref wins when both exist
  const hasDaily      = !!collectRef || !!collectInline;
  const basResolvable = !!collectInline || (!!collectRef && !!lookupCollect(collects, collectRef));
  const hasSeasonal   = seasonalContent.some(s => s.type !== 'rubric');
  const dailyHtml = () => collectInline
    ? `<p class="alt-source">${esc(collectInline.name)}</p>${collectTextHtml(collectInline.text)}`
    : collectHtml(collects, collectRef);

  // Detect Occasional Prayer alternative in the collect ref (e.g. "344 or 8, 677 (The King)")
  const occPage = collectRef ? collectSecondaryPage(collectRef) : null;
  const occCollect = (occPage && collects[occPage]) || null;

  // The commemoration's own collect, which the ref names in parentheses and
  // the leading-page lookup could not see (#135). A peer of the day's collect,
  // as the book offers it — a day ranked and coloured a commemoration was
  // being given only the season's.
  const commemorationEntries = collectCommemorations(collectRef || '').flatMap(cm =>
    cm.pages.map(page => [page, collects[page]])
      .filter(([, col]) => col)
      .map(([, col]) => [
        cm.of ? `${cm.of}: ${col.name}` : col.name,
        `<p class="alt-source">${esc(col.name)}</p>${collectTextHtml(col.text)}`,
      ]));

  // For All the Saints collects (ADR 0029 amending ADR 0020): when a daily BAS
  // collect exists, surface matched FATS collects as sibling tabs alongside it;
  // when BAS collect is absent/unresolvable, promote the first FATS entry to
  // Collect of the Day and keep any co-commemorated ones as siblings.
  const fatsList = Array.isArray(fatsCollects)
    ? fatsCollects
    : (fatsCollects && fatsCollects.collect
      ? [{ tabLabel: 'For All the Saints', sourceLabel: fatsCollects.date || 'For All the Saints', collect: fatsCollects.collect }]
      : []);
  const useFatsAsPrimary = (!hasDaily || !basResolvable) && fatsList.length > 0;
  const primaryFats = useFatsAsPrimary ? fatsList[0] : null;
  const siblingFats = useFatsAsPrimary ? fatsList.slice(1) : fatsList;

  function fatsPanelHtml(item) {
    return `<p class="alt-source">${esc(item.sourceLabel)}</p>${collectTextHtml(item.collect)}`;
  }

  // Everything the ref offers beside the day's own collect, in the order the
  // ref names them, followed by matched For All the Saints collects.
  const extraEntries = [
    ...(occCollect ? [[occCollect.name, occPanelHtml()]] : []),
    ...commemorationEntries,
    ...siblingFats.map(item => [item.tabLabel, fatsPanelHtml(item)]),
  ];

  let html = '';
  if (generalRubrics.length) html += `<div class="liturgy">${renderSegments(generalRubrics, shared)}</div>`;

  if (!hasDaily && !hasSeasonal && !primaryFats) return html + trailingHtml;

  const stateKey = 'pwc-alt-collect';
  const tabBlock = entries => tabBlockHtml(stateKey, entries);

  function occPanelHtml() {
    return `<p class="alt-source">${esc(occCollect.name)}</p><p class="collect-text">${esc(occCollect.text)}</p>`;
  }

  // Ordinary time: seasonal_collects is a single alternatives block (Group I / Group II).
  // Render as 3 flat tabs (+ optional Occasional Prayer / FATS tabs) instead of nesting.
  const isSingleAlt = seasonalContent.length === 1 && seasonalContent[0].type === 'alternatives';
  const SC_ALT_EITHER = /^Either the Collect/i;

  if (isSingleAlt) {
    const altGroups = seasonalContent[0].groups || [];
    // The "Either the Collect of the Day or one of the following collects may
    // be said or sung." rubric governs the whole toggle, not just the group it
    // happens to be extracted onto — ADR 0014 obligation 1 requires it render
    // unconditionally. Pull it out and print it once above the tabs, rather
    // than filtering it out of every panel (#155).
    let eitherRubric = null;
    for (const g of altGroups) {
      const found = g.segments.find(s => s.type === 'rubric' && SC_ALT_EITHER.test(s.text));
      if (found) { eitherRubric = found; break; }
    }
    if (eitherRubric) html += `<div class="liturgy">${renderSegments([eitherRubric], shared)}</div>`;
    const entries = [];
    if (basResolvable) entries.push(['Collect of the Day', dailyHtml()]);
    else if (primaryFats) entries.push(['Collect of the Day', fatsPanelHtml(primaryFats)]);
    else if (hasDaily) entries.push(['Collect of the Day', dailyHtml()]);
    altGroups.forEach(g => {
      const cleanSegs = g.segments.filter(s =>
        !(s.type === 'rubric' && (SC_ALT_EITHER.test(s.text) || SC_FOOTER.test(s.text)))
      );
      entries.push(['Seasonal ' + g.label, `<div class="liturgy">${renderSegments(cleanSegs, shared)}</div>`]);
    });
    entries.push(...extraEntries);
    html += tabBlock(entries) + trailingHtml;
    return html;
  }

  function seasonalCollectEntries() {
    const periodMarker = seasonalContent.find(s => s.type === 'rubric');
    const displaySeasonal = seasonalContent.filter(s => s !== periodMarker);
    const seasonalTitle = periodMarker ? `<p class="alt-source">${esc(periodMarker.text)}</p>` : '';
    if (displaySeasonal.length === 1 && displaySeasonal[0].type === 'alternatives') {
      return (displaySeasonal[0].groups || []).map(g => [
        'Seasonal ' + g.label,
        seasonalTitle + `<div class="liturgy">${renderSegments(g.segments, shared)}</div>`,
      ]);
    }
    return [
      ['Seasonal Collect', seasonalTitle + `<div class="liturgy">${renderSegments(displaySeasonal, shared)}</div>`],
    ];
  }

  if (basResolvable && hasSeasonal) {
    const entries = [
      ['Collect of the Day', dailyHtml()],
      ...seasonalCollectEntries(),
      ...extraEntries,
    ];
    html += tabBlock(entries);
  } else if (basResolvable) {
    if (extraEntries.length) {
      html += tabBlock([['Collect of the Day', dailyHtml()], ...extraEntries]);
    } else {
      html += `<h3 class="office-subsection-title">Collect of the Day</h3>${dailyHtml()}`;
    }
  } else if (primaryFats) {
    // No resolvable BAS collect entry — fall back to FATS collect
    if (hasSeasonal) {
      html += tabBlock([
        ['Collect of the Day', fatsPanelHtml(primaryFats)],
        ...seasonalCollectEntries(),
        ...extraEntries,
      ]);
    } else if (extraEntries.length) {
      html += tabBlock([['Collect of the Day', fatsPanelHtml(primaryFats)], ...extraEntries]);
    } else {
      html += `<h3 class="office-subsection-title">Collect of the Day</h3>${fatsPanelHtml(primaryFats)}`;
    }
  } else if (hasDaily && hasSeasonal) {
    html += tabBlock([
      ['Collect of the Day', dailyHtml()],
      ...seasonalCollectEntries(),
      ...extraEntries,
    ]);
  } else if (hasDaily) {
    if (extraEntries.length) {
      html += tabBlock([['Collect of the Day', dailyHtml()], ...extraEntries]);
    } else {
      html += `<h3 class="office-subsection-title">Collect of the Day</h3>${dailyHtml()}`;
    }
  } else {
    html += `<h3 class="office-subsection-title">Seasonal Collect</h3><div class="liturgy">${renderSegments(seasonalContent, shared)}</div>`;
  }
  return html + trailingHtml;
}

// ── Date formatting ───────────────────────────────────────────────────────────

function fmtFullDate(dateStr) {
  const d = new Date(dateStr + 'T00:00:00Z');
  const day = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'][d.getUTCDay()];
  const mon = ['January','February','March','April','May','June','July','August','September','October','November','December'][d.getUTCMonth()];
  return `${day}, ${d.getUTCDate()} ${mon} ${d.getUTCFullYear()}`;
}

// ── Main render ───────────────────────────────────────────────────────────────

/**
 * Top-level render: fetch all data, assemble the full office HTML, and inject it into #office-content.
 * Orchestrates fetchOnce, fetchDay, season resolution, form lookup, and all section renderers.
 * @param {string} dateStr - YYYY-MM-DD
 * @param {string} officeType - 'mp' | 'ep'
 * @param {string} translation - 'kjv' | 'nrsvue'
 */
async function render(dateStr, officeType, translation) {
  const contentEl = document.getElementById('office-content');
  contentEl.innerHTML = '<p class="loading">Loading…</p>';

  // Fetch bounds first so we can gate the day fetch.
  let bounds;
  try {
    bounds = await fetchOnce('bounds', `${DATA}/season_bounds.json`);
  } catch (err) {
    showLoadError(contentEl, err, () => render(dateStr, officeType, translation));
    return;
  }

  // Update nav date immediately (even for out-of-range dates, so the user
  // sees the date they navigated to, not the previous page's date).

  // Bounds enforcement before attempting to fetch the day file.
  let latestChristmas = bounds.christmas_iii || bounds.christmas_ii || bounds.christmas;
  if (bounds.years) {
    const yearsSorted = Object.keys(bounds.years).sort();
    const lastYear = yearsSorted[yearsSorted.length - 1];
    if (bounds.years[lastYear]?.christmas) {
      latestChristmas = bounds.years[lastYear].christmas;
    }
  }
  const boundsMax = latestChristmas ? offsetDate(latestChristmas, 6) : '2099-12-31';
  const boundsMin = bounds.advent_i;
  if (dateStr > boundsMax) {
    contentEl.innerHTML = `<div class="out-of-range-msg">
      <p class="out-of-range-title">Readings not yet available</p>
      <p>Coverage extends through <strong>${esc(fmtFullDate(boundsMax))}</strong>.</p>
      <p class="out-of-range-note">Later readings are in preparation.</p>
    </div>`;
    return;
  }
  if (dateStr < boundsMin) {
    contentEl.innerHTML = `<div class="out-of-range-msg">
      <p class="out-of-range-title">Outside coverage</p>
      <p>Daily Office data begins with ${esc(fmtFullDate(boundsMin))}.</p>
    </div>`;
    return;
  }

  let result;
  try {
    result = await Promise.all([
      fetchOnce('offices',  `${DATA}/offices.json`),
      fetchOnce('collects', `${DATA}/collects.json`),
      fetchDay(dateStr),
    ]);
  } catch (err) {
    showLoadError(contentEl, err, () => render(dateStr, officeType, translation));
    return;
  }
  const [offices, collects, day] = result;
  state.day = day;

  // FATS data is optional — absent in dev until extract_fats.py has been run.
  const fats = await fetchOnce('fats', `${DATA}/fats/saints.json`).catch(() => null);
  const fatsEntry = lookupFatsEntry(fats, day.name);
  const shared = offices._shared || {};

  // Sync date picker sheet. Min = 12 months ago (rolling window matches lectionary coverage).
  const picker = /** @type {HTMLInputElement} */ (document.getElementById('day-date-picker'));
  if (picker) {
    const today = new Date();
    const twelveMonthsAgo = new Date(today.getFullYear() - 1, today.getMonth(), 1);
    const pickerMin = `${twelveMonthsAgo.getFullYear()}-${String(twelveMonthsAgo.getMonth()+1).padStart(2,'0')}-01`;
    picker.min = pickerMin; picker.max = boundsMax; picker.value = dateStr;
  }
  const pickerMpBtn = document.getElementById('day-picker-mp');
  const pickerEpBtn = document.getElementById('day-picker-ep');
  // Per-button guards: a stripped build dropping one button must not take the
  // others' active-state sync down with it.
  const syncPicker = (btn, active) => {
    if (!btn) return;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  };
  syncPicker(pickerMpBtn, officeType === 'mp');
  syncPicker(pickerEpBtn, officeType === 'ep');

  const d = new Date(dateStr + 'T00:00:00Z');
  const weekday = d.getUTCDay();
  const season = seasonOf(dateStr, bounds, officeType);
  const fSeason = officeFormSeason(dateStr, bounds, officeType);
  const weekIdx = seasonalCollectPeriodIndex(dateStr, fSeason, bounds);
  const key = formKey(fSeason, officeType, weekday);
  const form = offices[key] || null;

  document.documentElement.setAttribute('data-season', season);

  const officeData = officeType === 'mp' ? (day.morning || {}) : (day.evening || {});
  /** @type {HTMLSelectElement} */ (document.getElementById('nav-translation')).value = translation;

  // Header
  const officeName = officeType === 'mp' ? 'Morning Prayer' : 'Evening Prayer';

  if (!form) {
    contentEl.innerHTML = `<div class="out-of-range-msg">
      <p class="out-of-range-title">Office form not available</p>
      <p>No liturgical form found for <strong>${esc(officeName)}</strong> on ${esc(fmtFullDate(dateStr))}.</p>
    </div>`;
    return;
  }
  const activeObs = state.observance === 'alternate' && officeData.alternate ? 'alternate' : 'primary';
  const activeOfficeData = activeObs === 'alternate' ? officeData.alternate : officeData;
  // ADR 0018: the selected observance's own identity — name, colour and rank
  // — when it carries one; otherwise the day's. An eve carries one in either
  // slot (#128): it replaces the day's propers rather than alternating with
  // them, so on the office it governs it *is* the day being prayed.
  const activeName = observanceName(activeOfficeData, day, activeObs === 'alternate');
  // Where the name column states no identity for the alternate there is
  // nothing to fall back to that is about the alternate, so the chips say
  // nothing rather than saying the primary's (ADR 0018 amended, #133). ADR
  // 0018's match sets `optional` on every line it matches, colour only on a
  // line that carries one, so `optional` is what distinguishes "no line
  // matched" from "a line matched and named no colour".
  const ownIdentity = activeObs === 'primary' || activeOfficeData.optional !== undefined;
  const activeColour = ownIdentity ? (activeOfficeData.colour || day.colour) : '';
  const activeRank = ownIdentity ? (activeOfficeData.rank || day.rank) : '';
  // The tab and the observance toggle keep the principal name; only the
  // header title carries both names of a co-commemoration (#129), which is
  // where the day is named and so where naming one of two would mislead.
  document.title = `${officeName} — ${activeName}`;
  document.getElementById('day-title').textContent = dayTitle(day, activeName);
  document.getElementById('day-date-label').textContent = fmtFullDate(dateStr);

  const hexes = colourHexes(activeColour);
  const firstHex = hexes[0] || '#b5a882';
  const colourChip = hexes.length > 0
    ? `<span class="meta-item">`
      + (hexes.length > 1
          ? `<button class="colour-chip colour-chip-toggle" style="background:${firstHex}" data-hexes='${JSON.stringify(hexes)}' data-idx="0" title="Tap to cycle liturgical colour" aria-label="${esc(activeColour)} — tap to cycle"></button>`
          : `<span class="colour-chip" style="background:${firstHex}"></span>`)
      + `<span class="colour-name meta-val">${esc(activeColour)}`
      + (hexes.length > 1 ? ` <span class="colour-cycle-hint" aria-hidden="true">↺</span>` : '')
      + `</span>`
      + `</span>`
    : '';
  const seasonLabel = formatSeasonLabel(season);
  document.getElementById('day-meta').innerHTML =
    `<span class="meta-item meta-item--season">${esc(seasonLabel)}</span>`
    + (activeRank
        ? `<span class="meta-item">${esc(formatRank(activeRank))}</span>`
        : '')
    + colourChip
    + dayMarkers(day, activeName, activeRank === 'eve', !!officeData.alternate).map(m => {
        const text = typeof m === 'object' && m !== null ? m.text : m;
        const col = typeof m === 'object' && m !== null ? m.colour : null;
        let dots = '';
        if (col) {
          const hexes = colourHexes(col);
          dots = hexes.map(h => `<span class="colour-dot" style="background:${h}" title="${esc(col)}" aria-label="${esc(col)}"></span>`).join('');
        }
        return `<span class="meta-item meta-item--marker">${dots}${esc(text)}</span>`;
      }).join('');

  document.querySelectorAll('.day-note, .day-note-details, .fats-bio, .temporal-notice').forEach(el => el.remove());

  const isOutsideWindow = !dayCacheManager.unrestricted && !isWithinTemporalWindow(dateStr, todayStr(), 30);
  const isShowingKjv = isOutsideWindow || (day.translation === 'kjv' && translation !== 'kjv');

  // ── FATS biographical notice ───────────────────────────────────────────────
  // The day's saints are day context, so the biography sits with the day
  // identity above the office controls; the office content then opens
  // directly on the liturgy. One disclosure per person the day commemorates.
  // A second commemoration is a second life, extracted and shipped like the
  // first, and keying the lookup to the day's name alone left it unreachable
  // (#129).
  //
  // Which people show follows the observance toggle, not the day alone: the
  // biography is about whoever the selected observance prays. An alternate
  // that names no person — the eve/feast alternates in the data — offers no
  // life, so switching to it clears the day's bio rather than keeping it.
  const ctrlEl = document.getElementById('day-office-controls');
  if (ctrlEl) {
    if (isShowingKjv && translation !== 'kjv') {
      ctrlEl.insertAdjacentHTML('beforebegin',
        `<div class="eval-banner temporal-notice" role="status">` +
        `<span>Showing KJV — NRSVue scripture readings are only available within ±30 days of today.</span>` +
        `</div>`);
    }

    const isPrimaryEve = activeObs === 'primary' && activeOfficeData.rank === 'eve' && !activeOfficeData.name;
    const obsPeople = activeObs === 'alternate'
      ? (activeOfficeData.name ? [activeOfficeData.name] : [])
      : (isPrimaryEve ? [] : [day.name, ...(day.commemorations || []).map(c => c.name)]);
    for (const person of obsPeople.filter(Boolean)) {
      const entry = lookupFatsEntry(fats, person);
      if (!entry || !entry.bio) continue;
      const bioParas = entry.bio.split(/\n\n+/).map(p => `<p>${esc(p.replace(/\n/g, ' '))}</p>`).join('');
      ctrlEl.insertAdjacentHTML('beforebegin',
        `<details class="fats-bio">\n      <summary class="fats-bio-toggle">About ${esc(person)}</summary>\n      <div class="fats-bio-body">${bioParas}</div>\n    </details>`);
    }
  }

  // ── Office, Opening + Observance controls in day header ───────────────────
  if (ctrlEl) {
    let ctrlHtml = '';
    // Office toggle. Always present: switching between Morning and Evening is
    // the app's most-used action and should not be hidden behind a sheet.
    // Same shape as the observance control below, so the three read as one
    // family; the buttons name themselves, so no caption is needed.
    ctrlHtml += `<div class="day-ctrl-group day-ctrl-group--office">
      <div class="day-ctrl-seg" role="group" aria-label="Office">
        <button type="button" data-navigate="${esc(dateStr)}|mp|${esc(state.observance || 'primary')}" aria-pressed="${officeType === 'mp'}" class="day-ctrl-btn${officeType === 'mp' ? ' is-active' : ''}">
          Morning Prayer</button>
        <button type="button" data-navigate="${esc(dateStr)}|ep|${esc(state.observance || 'primary')}" aria-pressed="${officeType === 'ep'}" class="day-ctrl-btn${officeType === 'ep' ? ' is-active' : ''}">
          Evening Prayer</button>
      </div></div>`;
    // Opening toggle. Always present for MP/EP: which opening the office uses
    // is decided at the time of prayer, so it lives with the other header
    // controls rather than behind a sheet (#165). Same seg shape as the office
    // toggle; the active button is set at build time because the controls are
    // rebuilt on every render.
    ctrlHtml += `<div class="day-ctrl-group day-ctrl-group--opening">
        <div class="day-ctrl-seg" role="group" aria-label="Opening">
          <button type="button" data-opening="ordinary" aria-pressed="${state.opening !== 'penitential'}" class="day-ctrl-btn${state.opening !== 'penitential' ? ' is-active' : ''}">
            Standard</button>
          <button type="button" data-opening="penitential" aria-pressed="${state.opening === 'penitential'}" class="day-ctrl-btn${state.opening === 'penitential' ? ' is-active' : ''}">
            Penitential</button>
        </div></div>`;
    if (officeData.alternate) {
      const altLabel = officeData.alternate.label || 'Alternate';
      // The primary slot is not always the day: on 2026-01-03 it is the Eve of
      // the Epiphany and the day is Christmas Feria (#128). Name it the same
      // way the title does, in full — the button wraps to hold the name, and a
      // phone has no hover to recover anything the label drops (#82).
      const primaryName = observanceName(officeData, day, false);
      ctrlHtml += `<div class="day-ctrl-group day-ctrl-group--obs">
        <div class="day-ctrl-seg day-ctrl-seg--obs" role="group" aria-label="Observance">
          <button data-navigate="${esc(dateStr)}|${esc(officeType)}|primary" class="day-ctrl-btn${activeObs === 'primary' ? ' is-active' : ''}">
            ${esc(primaryName)}</button>
          <button data-navigate="${esc(dateStr)}|${esc(officeType)}|alternate" class="day-ctrl-btn${activeObs === 'alternate' ? ' is-active' : ''}">
            ${esc(altLabel)}</button>
        </div></div>`;
    }
    ctrlEl.innerHTML = ctrlHtml;
    // The office group is always present, so the controls are never empty;
    // the opening group appears where the office offers a penitential
    // opening (#165) and the observance group where the day has an
    // alternate.
    ctrlEl.style.display = ctrlHtml ? '' : 'none';
  }
  const SUPPRESS_NOTE_TYPES = new Set(['ember_crossref', 'rogation_crossref', 'precedence_rule', 'reconciliation_propers']);
  if (day.notes && day.notes.length) {
    const headerEl = document.getElementById('day-header');

    // Convert bare URLs in a string to clickable links, returned as a DocumentFragment.
    const renderNoteText = t => {
      const urlPat = /https?:\/\/[^\s)>]+/g;
      let last = 0, frag = document.createDocumentFragment();
      let m;
      while ((m = urlPat.exec(t)) !== null) {
        if (m.index > last) frag.appendChild(document.createTextNode(t.slice(last, m.index)));
        const a = document.createElement('a');
        a.href = m[0]; a.textContent = m[0]; a.target = '_blank'; a.rel = 'noopener noreferrer';
        frag.appendChild(a);
        last = m.index + m[0].length;
      }
      if (last < t.length) frag.appendChild(document.createTextNode(t.slice(last)));
      return frag;
    };

    // ── Source notes — the compiler's apparatus, behind a disclosure ────────
    // These explain where a day's propers came from, to whoever assembles a
    // calendar; the reader is not being asked to decide anything. Reachable
    // rather than suppressed — the sourcing is real, it is just not part of
    // the office (#127).
    const sourceNotes = day.notes.filter(n => typeof n === 'object' && n.type === 'source_note');
    if (sourceNotes.length) {
      const det = document.createElement('details');
      det.className = 'day-note-details';
      const sum = document.createElement('summary');
      sum.className = 'day-note-details-toggle';
      sum.textContent = 'About these readings';
      det.appendChild(sum);
      const body = document.createElement('div');
      body.className = 'day-note-details-body';
      sourceNotes.forEach(n => {
        const p = document.createElement('p');
        p.appendChild(renderNoteText(n.text));
        body.appendChild(p);
      });
      // The source writes "DOL" and never expands it; the BAS names the
      // section in full and never abbreviates it. Gloss it as app chrome
      // rather than editing the note — the note is quoted, not authored here.
      if (sourceNotes.some(n => /\bDOL\b/.test(n.text))) {
        const gloss = document.createElement('p');
        gloss.className = 'day-note-gloss';
        gloss.textContent = 'DOL — the Daily Office Lectionary, BAS pp. 450–497.';
        body.appendChild(gloss);
      }
      det.appendChild(body);
      headerEl.appendChild(det);
    }

    day.notes.forEach(n => {
      if (typeof n === 'object' && SUPPRESS_NOTE_TYPES.has(n.type)) return;
      const type = typeof n === 'object' ? (n.type || 'pastoral') : 'pastoral';
      if (type === 'source_note') return;
      const text = typeof n === 'object' ? n.text : n;

      // ── O Antiphon — liturgical block with Latin title (Evening Prayer only; ADR 0029) ──
      if (type === 'o_antiphon') {
        if (officeType !== 'ep') return;
        // Text format: "O Sapientia: O Wisdom, coming forth… cf. Ecclesiasticus 24:3; Wisdom 8:1"
        const colonIdx = text.indexOf(': ');
        const latinName = colonIdx > 0 ? text.slice(0, colonIdx) : 'O Antiphon';
        const rawBody = colonIdx > 0 ? text.slice(colonIdx + 2) : text;
        const cfMatch = rawBody.match(/^([\s\S]*?)\s+(cf\.\s+.+)$/i);
        const body = cfMatch ? cfMatch[1] : rawBody;
        const refText = cfMatch ? cfMatch[2] : '';

        const block = document.createElement('div');
        block.className = 'day-note day-note--antiphon';
        const label = document.createElement('span');
        label.className = 'note-antiphon-label';
        label.textContent = latinName;
        const bodyP = document.createElement('p');
        bodyP.className = 'note-antiphon-body';
        bodyP.appendChild(renderNoteText(body));
        block.appendChild(label);
        block.appendChild(bodyP);
        if (refText) {
          const refP = document.createElement('p');
          refP.className = 'note-antiphon-ref';
          refP.textContent = refText;
          block.appendChild(refP);
        }
        headerEl.appendChild(block);
        return;
      }

      // ── Civil day / Week of Prayer — muted informational note ───────────────
      if (type === 'civil_day' || type === 'week_of_prayer') {
        const colonIdx = text.indexOf(': ');
        const title = colonIdx > 0 ? text.slice(0, colonIdx) : '';
        const body  = colonIdx > 0 ? text.slice(colonIdx + 2) : text;
        const p = document.createElement('p');
        p.className = `day-note day-note--info`;
        if (title) {
          const strong = document.createElement('strong');
          strong.textContent = title + ': ';
          p.appendChild(strong);
        }
        p.appendChild(renderNoteText(body));
        headerEl.appendChild(p);
        return;
      }

      // ── Default: pastoral / office_note — existing expand-on-read behaviour ─
      const p = document.createElement('p');
      p.className = 'day-note';
      if (text.length > 100) {
        const cut = text.lastIndexOf(' ', 80) || 80;
        const short = text.slice(0, cut) + '…';
        p.appendChild(renderNoteText(short));
        const expandBtn = document.createElement('button');
        expandBtn.className = 'note-expand-btn';
        expandBtn.textContent = 'Read more';
        p.appendChild(expandBtn);
        expandBtn.addEventListener('click', () => {
          p.innerHTML = '';
          p.appendChild(renderNoteText(text));
        });
      } else {
        p.appendChild(renderNoteText(text));
      }
      headerEl.appendChild(p);
    });
  }

  let html = '';

  const seasonalSegs = form ? filterSeasonalCollects(form.seasonal_collects || [], weekIdx) : [];

  // Section visibility decisions shared with validators (ADR 0008).
  const asm = form ? assembleSections({
    form, shared, officeData: activeOfficeData, officeType, season, weekIdx,
    officeFormSeason: fSeason, opening: state.opening || 'ordinary',
    penitential: offices._penitential,
    fatsEntry, collects, collectRef: activeOfficeData.collect,
    collectInline: day.collect_inline,
  }) : { sections: [] };

  // Neither form.title nor form.subtitle is rendered here: the day header
  // already names the day, the date and the office. cli/book.js is the mode
  // that prints the form's own title and date range (#100).

  // ── Gathering ──────────────────────────────────────────────────────────────
  if (asm.sections.some(s => s.name === 'Gathering')) {
    html += `<h2 class="office-section-title">The Gathering of the Community</h2>`;
    // The Penitential Office, when chosen, stands where the standard opening
    // sentences do; the office then continues with the Introductory Responses
    // (#165).
    if (state.opening === 'penitential' && offices._penitential)
      html += renderSubsection('A Penitential Office', penitentialSegments(offices._penitential, fSeason, officeType), shared);
    let openingResponses = form.opening_responses;
    if (openingResponses?.type === 'shared' && shared)
      openingResponses = shared[openingResponses.key];
    if (openingResponses && openingResponses.length)
      html += renderSubsection('Introductory Responses', openingResponses, shared);
    if (form.thanksgiving_for_light && form.thanksgiving_for_light.length)
      html += renderSubsection('Thanksgiving', form.thanksgiving_for_light, shared, true);
    // Ordinary-time EP: evening hymn reference (Phos Hilaron).
    if (form.phos_hilaron && form.phos_hilaron.length)
      html += renderSubsectionWithCitation('Evening Hymn', phosHilaronSegments(form), shared, true);
    if (form.invitatory && form.invitatory.length)
      html += renderSubsectionWithCitation('Invitatory Psalm', invitatorySegments(form), shared, true);
  }

  // ── Proclamation ───────────────────────────────────────────────────────────
  html += `<h2 class="office-section-title">The Proclamation of the Word</h2>`;

  // Primary readings — psalms, lesson 1, responsory, canticle, lesson 2+ (if any).
  // The Psalm/Reading rubric blocks render inside proclamationHtml, each above
  // the content it introduces.
  html += `<div class="obs-readings${activeObs !== 'primary' ? ' obs-hidden' : ''}" data-obs="primary">`;
  html += obsHeadingHtml(officeData);
  html += proclamationHtml(officeData, form, shared);
  html += `</div>`;

  // Alternate readings.
  if (officeData.alternate) {
    const alt = officeData.alternate;
    html += `<div class="obs-readings${activeObs !== 'alternate' ? ' obs-hidden' : ''}" data-obs="alternate">`;
    html += obsHeadingHtml(alt);
    html += proclamationHtml(alt, form, shared);
    html += `</div>`;
  }

  // Affirmation of Faith closes the Proclamation section (not Prayers).
  if (asm.sections.some(s => s.name === 'Proclamation')) {
    const proc = asm.sections.find(s => s.name === 'Proclamation');
    if (proc && proc.dynamic && proc.dynamic.hasAffirmation) {
      // No transition rubric is emitted here: the book prints it as the
      // Canticle's closing rubric, per form, so it renders once from the
      // canticle subsection above — extracted (#84), with ADR 0019 item 4's
      // "…or the Prayers" reaching it as a manifest correction.
      html += renderSubsection('Affirmation of Faith', form.affirmation, shared);
    }
  }

  // ── Prayers ────────────────────────────────────────────────────────────────
  if (asm.sections.some(s => s.name === 'Prayers')) {
    html += `<h2 class="office-section-title">The Prayers of the Community</h2>`;
    // Day-specific intercession prompts guide the free-prayer period before the formal litany.
    if (form.intercessions && form.intercessions.length)
      html += renderSubsection('Intercessions and Thanksgivings', form.intercessions, shared);
    if (form.litany && form.litany.length) {
      // No transition rubric is emitted here either. The pre-Litany hand-off
      // ("{office} Prayer continues with the Litany.") is printed book text,
      // extracted per form, and closes the affirmation section above (#84).
      html += renderSubsection('The Litany', form.litany, shared);
    }
    const isPrimaryEve = activeObs === 'primary' && activeOfficeData.rank === 'eve' && !activeOfficeData.name;
    const fatsPeople = activeObs === 'alternate'
      ? (activeOfficeData.name
        ? [activeOfficeData.name]
        : (/\bCom:/i.test(activeOfficeData.collect || '')
          ? (day.commemorations || []).map(c => c.name)
          : []))
      : (isPrimaryEve ? [] : [day.name, ...(day.commemorations || []).map(c => c.name)]);
    const fatsCollects = resolveFatsCollects(fats, fatsPeople);
    html += `<div id="prayers-collect">${collectToggleHtml(collects, activeOfficeData.collect, seasonalSegs, shared, fatsCollects, day.collect_inline)}</div>`;
    if (form.lords_prayer_intro && form.lords_prayer_intro.length) {
      html += `<h3 class="office-subsection-title">The Lord's Prayer</h3>`;
      html += `<div class="liturgy">${renderSegments(form.lords_prayer_intro, shared, true)}</div>`;
    }
  }

  // ── Sending ────────────────────────────────────────────────────────────────
  if (asm.sections.some(s => s.name === 'Sending')) {
    html += `<h2 class="office-section-title">The Sending Forth of the Community</h2>`;
    html += `<h3 class="office-subsection-title">The Dismissal</h3>`;
    html += `<div class="liturgy">${renderSegments(form.dismissal, shared, true)}</div>`;
  }

  const isKjvOutsideWindow = (isShowingKjv && translation !== 'kjv');
  const displayAttr = scriptureAttributionText(translation, isKjvOutsideWindow);
  html += `<p class="scripture-attr" id="scripture-attr">${esc(displayAttr)}</p>`;

  contentEl.innerHTML = html;

  if (isNative) {
    window.__pwcPlugins.SplashScreen.hide().catch(() => {});
  }

  fillPsalms(contentEl);
  fillScripture(contentEl, translation, dateStr, day);
  prefetchOtherOffice(day, officeType, translation);
}

// ── Background prefetch ───────────────────────────────────────────────────────
// Warm tomorrow's scripture readings within the allowable temporal window.

function prefetchOtherOffice(day, officeType, translation) {
  const schedule = window.requestIdleCallback
    ? cb => requestIdleCallback(cb, { timeout: 1000 })
    : cb => setTimeout(cb, 100);
  schedule(() => {
    const tomorrow = offsetDate(state.date, 1);
    dayCacheManager.getDay(tomorrow, { translation }).catch(() => {});
  });
}

// ── Async fillers ─────────────────────────────────────────────────────────────

async function fillPsalmEl(el) {
  const cit = el.dataset.citation;
  const omit = el.dataset.omit
    ? el.dataset.omit.split(',').map(r => r.split('-').map(Number))
    : null;
  try {
    el.innerHTML = await renderPsalm(cit, omit);
  } catch (e) {
    showLoadError(el, e, () => { el.innerHTML = '<p class="loading">Loading…</p>'; fillPsalmEl(el); });
  }
}

function fillPsalms(root) {
  root.querySelectorAll('.psalm-loading').forEach(fillPsalmEl);
}

function setHeadingTransLabel(headingEl, actualTrans) {
  if (!headingEl || !headingEl.classList.contains('reading-heading')) return;
  let transSpan = headingEl.querySelector('.reading-trans');
  if (!actualTrans) {
    if (transSpan) transSpan.remove();
    return;
  }
  if (!transSpan) {
    transSpan = document.createElement('span');
    transSpan.className = 'reading-trans';
    headingEl.appendChild(transSpan);
  }
  transSpan.textContent = ` (${translationLabel(actualTrans)})`;
}

async function fillScripture(root, translation, dateStr, day) {
  const els = Array.from(root.querySelectorAll('.scripture-placeholder'));
  if (!els.length) return;

  try {
    let dayReadings = day;
    const requestedTrans = (!dayCacheManager.unrestricted && !isWithinTemporalWindow(dateStr, todayStr(), 30) && translation !== 'kjv')
      ? 'kjv'
      : translation;
    if (!dayReadings || !dayReadings.readings || (requestedTrans && dayReadings.translation !== requestedTrans)) {
      try {
        dayReadings = await dayCacheManager.getDay(dateStr, { translation: requestedTrans });
      } catch (fetchErr) {
        if (requestedTrans !== 'kjv') {
          dayReadings = await dayCacheManager.getDay(dateStr, { translation: 'kjv' }).catch(() => null);
        }
        if (!dayReadings) throw fetchErr;
      }
    }

    const isKjvOutside = (dayReadings?.translation === 'kjv' && translation !== 'kjv');
    let renderedNrsvueCount = 0;
    let renderedKjvCount = 0;

    for (const el of els) {
      const rawCitation = el.dataset.citation;
      let reading = dayReadings?.readings?.[rawCitation];

      // If not pre-keyed directly under the composite citation string (e.g. Rom 5:12-21 or Gal 4:1-7),
      // provide a minimal descriptor so renderScriptureReading can resolve each option via allReadings
      if (!reading && rawCitation && rawCitation.includes(' or ')) {
        reading = { citation: rawCitation };
      }

      const readingHtml = reading ? renderScriptureReading(reading, dayReadings?.readings) : '';

      if (readingHtml) {
        el.innerHTML = readingHtml;
        const isKjvReading = Boolean(reading.isFallback || reading.translation === 'kjv' || isKjvOutside || translation === 'kjv');
        const actualTrans = isKjvReading ? 'kjv' : 'nrsvue';
        el.dataset.actualTrans = actualTrans;
        if (isKjvReading) renderedKjvCount++;
        else renderedNrsvueCount++;

        const headingOwner = el.closest('.alt-block') || el;
        const headingEl = headingOwner.previousElementSibling;
        const isHiddenBranch = Boolean(el.closest('.alt-panel-hidden'));
        if (!isHiddenBranch) {
          setHeadingTransLabel(headingEl, actualTrans);
        }

        if ((reading.isFallback || reading.translation === 'kjv' || isKjvOutside) && translation !== 'kjv') {
          const noteText = isKjvOutside
            ? '[Showing KJV — outside ±30-day window]'
            : '[KJV shown — NRSVue unavailable for this reading]';
          el.innerHTML += `<p class="scripture-fallback-note">${noteText}</p>`;
        }
      } else {
        delete el.dataset.actualTrans;
        el.innerHTML = `<p class="error-msg">Text unavailable: ${esc(rawCitation)}</p>`;
      }
    }

    const attr = document.getElementById('scripture-attr');
    if (attr && (renderedNrsvueCount > 0 || renderedKjvCount > 0)) {
      const effectiveIsKjvOutside = isKjvOutside || (renderedNrsvueCount === 0 && renderedKjvCount > 0 && translation !== 'kjv');
      const effectiveTrans = effectiveIsKjvOutside ? translation : (renderedNrsvueCount > 0 ? 'nrsvue' : translation);
      attr.textContent = scriptureAttributionText(effectiveTrans, effectiveIsKjvOutside);
    }
  } catch (e) {
    for (const el of els) {
      delete el.dataset.actualTrans;
      const headingOwner = el.closest('.alt-block') || el;
      setHeadingTransLabel(headingOwner.previousElementSibling, null);
      showLoadError(el, e, () => {
        el.innerHTML = '<p class="loading">Loading…</p>';
        fillScripture(root, translation, dateStr, day);
      });
    }
  }
}

// ── Translation switch (no full re-render) ────────────────────────────────────

function switchTranslation(newTranslation) {
  state.translation = newTranslation;
  storageSet('pwc-translation', newTranslation);
  // Reset scripture placeholders to loading, then re-fill only those.
  const root = document.getElementById('office-content');
  root.querySelectorAll('.reading-trans').forEach(span => span.remove());
  root.querySelectorAll('.scripture-placeholder').forEach(el => {
    delete /** @type {HTMLElement} */ (el).dataset.actualTrans;
    el.innerHTML = '<p class="loading">Loading…</p>';
  });
  const isOutside = !dayCacheManager.unrestricted && !isWithinTemporalWindow(state.date, todayStr(), 30);
  const attr = document.getElementById('scripture-attr');
  if (attr) attr.textContent = scriptureAttributionText(newTranslation, isOutside && newTranslation !== 'kjv');
  fillScripture(root, newTranslation, state.date, state.day);
}

// ── Evaluation banner ─────────────────────────────────────────────────────────

function initEvalBanner() {
  if (storageGet('pwc-eval-dismissed')) return;
  const banner = document.createElement('div');
  banner.id = 'eval-banner';
  banner.className = 'eval-banner';
  banner.innerHTML = `<span>Private evaluation — please do not share or distribute.</span>`
    + `<button class="eval-banner-dismiss" aria-label="Dismiss">&#215;</button>`;
  document.getElementById('main').insertAdjacentElement('afterbegin', banner);
  banner.querySelector('.eval-banner-dismiss').addEventListener('click', () => {
    storageSet('pwc-eval-dismissed', '1');
    banner.remove();
  });
}

// ── Init ──────────────────────────────────────────────────────────────────────

function initScrollBehaviour() {
  const nav    = document.getElementById('nav');
  const spacer = document.getElementById('nav-spacer');
  // Stable nav: only sync height for the spacer; no compact collapse while praying.
  function syncNavPad() { spacer.style.height = nav.offsetHeight + 'px'; }
  syncNavPad();
  window.addEventListener('load', syncNavPad);
  new ResizeObserver(syncNavPad).observe(nav);
}

function activateTab(tab, idx) {
  const stateKey = tab.dataset.key;
  storageSet(stateKey, String(idx));
  // Update every alt-block sharing this key so linked blocks (e.g. doxology
  // after each psalm) stay in sync.
  const seen = new Set();
  document.querySelectorAll(`#office-content .alt-tab[data-key="${CSS.escape(stateKey)}"]`).forEach(t => {
    const b = t.closest('.alt-block');
    if (!b) return;
    const isActive = parseInt(/** @type {HTMLElement} */ (t).dataset.idx) === idx;
    t.classList.toggle('alt-tab-active', isActive);
    t.setAttribute('aria-selected', String(isActive));
    if (!seen.has(b)) {
      seen.add(b);
      b.querySelectorAll(':scope > .alt-panel').forEach((p, i) => p.classList.toggle('alt-panel-hidden', i !== idx));
      const activePh = /** @type {HTMLElement|null} */ (
        b.querySelector(':scope > .alt-panel:not(.alt-panel-hidden) .scripture-placeholder[data-actual-trans]')
      );
      if (activePh && b.previousElementSibling?.classList.contains('reading-heading')) {
        setHeadingTransLabel(b.previousElementSibling, activePh.dataset.actualTrans);
      }
    }
  });
}

document.addEventListener('DOMContentLoaded', async () => {
  await migrateStorageToPreferences();
  await restoreStorageFromPreferences();
  initTheme();
  initFontSize();
  initScrollBehaviour();
  initNativeFeatures();

  document.getElementById('nav-brand').addEventListener('click', e => {
    e.preventDefault();
    navigateTo(todayStr(), defaultOffice());
  });

  // Bottom sheets — shared open/close, each parametrized by its sheet + trigger
  // button. closeSheet no-ops when already closed so Escape (which closes both
  // sheets unconditionally) never steals focus onto a sheet the user didn't open.
  function openSheet(sheet, btn) {
    sheet.setAttribute('aria-hidden', 'false');
    btn.setAttribute('aria-expanded', 'true');
    const firstCtrl = sheet.querySelector('button, select, input');
    if (firstCtrl) firstCtrl.focus();
  }
  function closeSheet(sheet, btn) {
    if (sheet.getAttribute('aria-hidden') === 'true') return;
    sheet.setAttribute('aria-hidden', 'true');
    btn.setAttribute('aria-expanded', 'false');
    btn.focus();
  }

  // Settings sheet
  const settingsSheet = document.getElementById('settings-sheet');
  const settingsBtn = document.getElementById('nav-settings-btn');
  const settingsClose = document.getElementById('settings-close-btn');
  const settingsBackdrop = document.getElementById('settings-backdrop');

  function getCachedDaysCount() {
    let count = 0;
    if (typeof localStorage !== 'undefined') {
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (key && key.startsWith('pwc-day:')) count++;
        }
      } catch (_) {}
    }
    return count;
  }

  function updateCacheStatusLabel() {
    const label = document.getElementById('cache-status-label');
    if (label) {
      const count = getCachedDaysCount();
      label.textContent = `${count} cached day${count === 1 ? '' : 's'}`;
    }
  }

  const openSettings = () => {
    updateCacheStatusLabel();
    openSheet(settingsSheet, settingsBtn);
  };
  const closeSettings = () => closeSheet(settingsSheet, settingsBtn);
  settingsBtn.addEventListener('click', openSettings);
  settingsClose.addEventListener('click', closeSettings);
  settingsBackdrop.addEventListener('click', closeSettings);

  const clearCacheBtn = document.getElementById('clear-cache-btn');
  if (clearCacheBtn) {
    clearCacheBtn.addEventListener('click', async () => {
      clearCacheBtn.textContent = 'Clearing…';
      await dayCacheManager.clearAll();
      updateCacheStatusLabel();
      clearCacheBtn.textContent = 'Cleared!';
      setTimeout(() => { clearCacheBtn.textContent = 'Clear Cache'; }, 1500);
      // Re-fetch and re-render current office
      render(state.date, state.office, state.translation);
    });
  }

  const copyDiagBtn = document.getElementById('copy-diag-btn');
  if (copyDiagBtn) {
    copyDiagBtn.addEventListener('click', async () => {
      const isNativeApp = !!(window.__pwcPlugins?.Capacitor?.isNativePlatform?.());
      let platform = isNativeApp ? (window.__pwcPlugins?.Capacitor?.getPlatform?.() || 'native') : 'web';
      const diagData = {
        app: 'Pray Without Ceasing',
        version: '__CLIENT_VERSION__',
        platform,
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown',
        selectedDate: state.date,
        selectedOffice: state.office,
        translation: state.translation,
        cachedDays: getCachedDaysCount(),
        localStorageKeys: typeof localStorage !== 'undefined' ? localStorage.length : 0,
        timestamp: new Date().toISOString(),
      };
      const text = JSON.stringify(diagData, null, 2);
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(text);
        } else {
          const ta = document.createElement('textarea');
          ta.value = text;
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          ta.remove();
        }
        copyDiagBtn.textContent = 'Copied!';
      } catch (err) {
        copyDiagBtn.textContent = 'Failed';
      }
      setTimeout(() => { copyDiagBtn.textContent = 'Copy Info'; }, 1500);
    });
  }

  // Date/office picker sheet
  const dayPickerSheet = document.getElementById('day-picker-sheet');
  const dayPickerBtn = document.getElementById('nav-cal-btn');
  const dayPickerClose = document.getElementById('day-picker-close-btn');
  const dayPickerBackdrop = document.getElementById('day-picker-backdrop');

  const openDayPicker = () => openSheet(dayPickerSheet, dayPickerBtn);
  const closeDayPicker = () => closeSheet(dayPickerSheet, dayPickerBtn);
  dayPickerBtn.addEventListener('click', openDayPicker);
  dayPickerClose.addEventListener('click', closeDayPicker);
  dayPickerBackdrop.addEventListener('click', closeDayPicker);

  // Book mode toggle — wired to the settings segmented control
  const bookModeKey = 'pwc-book-mode';

  function syncViewModeUI(isBook) {
    const offBtn = document.getElementById('view-mode-office');
    const bkBtn  = document.getElementById('view-mode-book');
    if (offBtn) { offBtn.classList.toggle('is-active', !isBook); offBtn.setAttribute('aria-pressed', String(!isBook)); }
    if (bkBtn)  { bkBtn.classList.toggle('is-active',  isBook);  bkBtn.setAttribute('aria-pressed', String(isBook)); }
  }

  if (storageGet(bookModeKey) === '1') {
    document.body.classList.add('book-mode');
    syncViewModeUI(true);
  }

  const viewModeOffice = document.getElementById('view-mode-office');
  const viewModeBook   = document.getElementById('view-mode-book');
  if (viewModeOffice) viewModeOffice.addEventListener('click', () => {
    if (document.body.classList.contains('book-mode')) {
      document.body.classList.remove('book-mode');
      syncViewModeUI(false);
      storageSet(bookModeKey, '0');
    }
  });
  if (viewModeBook) viewModeBook.addEventListener('click', () => {
    if (!document.body.classList.contains('book-mode')) {
      document.body.classList.add('book-mode');
      syncViewModeUI(true);
      storageSet(bookModeKey, '1');
    }
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { closeSettings(); closeDayPicker(); }
  });

  const themeSeg = document.getElementById('theme-seg');
  if (themeSeg) {
    themeSeg.addEventListener('click', (e) => {
      const target = /** @type {HTMLElement} */ (e.target);
      const btn = target.closest('button[data-theme-val]');
      if (btn) {
        const val = btn.getAttribute('data-theme-val');
        if (val) setTheme(val);
      }
    });
  }
  document.getElementById('font-size-toggle').addEventListener('click', cycleFontSize);

  const sel = /** @type {HTMLSelectElement} */ (document.getElementById('nav-translation'));
  sel.value = state.translation;
  sel.addEventListener('change', () => { switchTranslation(sel.value); });

  // Date/office picker
  const dayDatePicker = /** @type {HTMLInputElement} */ (document.getElementById('day-date-picker'));
  const dayPickerMpBtn = document.getElementById('day-picker-mp');
  const dayPickerEpBtn = document.getElementById('day-picker-ep');
  const todayBtn = document.getElementById('today-btn');

  // Tapping the native date input only reliably opens its calendar UI when
  // the tap lands on the small calendar glyph itself (esp. mobile Chrome) —
  // call showPicker() explicitly so the whole row/label opens it.
  dayDatePicker.addEventListener('click', () => { try { dayDatePicker.showPicker(); } catch (_) {} });
  dayDatePicker.addEventListener('change', e => {
    const target = /** @type {HTMLInputElement} */ (e.target);
    if (target.value) navigateTo(target.value, state.office);
    closeDayPicker();
  });

  if (todayBtn) {
    todayBtn.addEventListener('click', () => {
      navigateTo(todayStr(), state.office);
      closeDayPicker();
    });
  }

  // Per-button guards, same reasoning as the sync above: the buttons are
  // static in index.html, but a stripped build must fail on the missing
  // button alone rather than throwing at init.
  if (dayPickerMpBtn) dayPickerMpBtn.addEventListener('click', () => { if (state.office !== 'mp') navigateTo(state.date, 'mp'); });
  if (dayPickerEpBtn) dayPickerEpBtn.addEventListener('click', () => { if (state.office !== 'ep') navigateTo(state.date, 'ep'); });

  document.getElementById('day-meta').addEventListener('click', e => {
    const chip = e.target instanceof Element ? /** @type {HTMLElement} */ (e.target.closest('.colour-chip-toggle')) : null;
    if (!chip) return;
    const hexes = JSON.parse(chip.dataset.hexes);
    const idx = (parseInt(chip.dataset.idx) + 1) % hexes.length;
    chip.dataset.idx = String(idx);
    chip.style.background = hexes[idx];
  });

  document.getElementById('office-content').addEventListener('click', e => {
    const tab = e.target instanceof Element ? /** @type {HTMLElement} */ (e.target.closest('.alt-tab')) : null;
    if (!tab) return;
    activateTab(tab, parseInt(tab.dataset.idx));
  });

  // Arrow key navigation within a tablist (ARIA keyboard pattern).
  document.getElementById('office-content').addEventListener('keydown', e => {
    const tab = e.target instanceof Element ? /** @type {HTMLElement} */ (e.target.closest('.alt-tab')) : null;
    if (!tab) return;
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    e.stopPropagation();
    const tablist = /** @type {HTMLElement} */ (tab.closest('.alt-tabs'));
    if (!tablist) return;
    const tabs = /** @type {HTMLElement[]} */ (Array.from(tablist.querySelectorAll('.alt-tab')));
    const cur = tabs.indexOf(tab);
    const next = e.key === 'ArrowRight'
      ? (cur + 1) % tabs.length
      : (cur - 1 + tabs.length) % tabs.length;
    activateTab(tabs[next], parseInt(tabs[next].dataset.idx));
    tabs[next].focus();
  });

  initEvalBanner();
  dayCacheManager.purge(todayStr(), 30).catch(() => {});
  dayCacheManager.prefetchRollingWindow(todayStr(), 14, state.translation).catch(() => {});
  // Warm up static fetches.
  fetchOnce('offices',  `${DATA}/offices.json`);
  fetchOnce('collects', `${DATA}/collects.json`);
  fetchOnce('bounds',   `${DATA}/season_bounds.json`);
  fetchOnce('psalter',  `${DATA}/psalter.json`);
  fetchOnce('paragraphs', `${DATA}/paragraphs.json`).catch(() => {});

  // Global navigation delegation — buttons with data-navigate="date|office|observance"
  document.addEventListener('click', e => {
    const btn = e.target instanceof Element ? /** @type {HTMLElement} */ (e.target.closest('[data-navigate]')) : null;
    if (!btn) return;
    e.preventDefault();
    const parts = btn.dataset.navigate.split('|');
    navigateTo(parts[0], parts[1], parts[2]);
  });

  // Opening toggle — delegated like the navigation buttons: the header
  // controls are rebuilt on every render, so a direct listener would be lost.
  // The opening is a devotional choice, not a property of the date: it lives in
  // state and survives navigation.
  document.addEventListener('click', e => {
    const btn = e.target instanceof Element ? /** @type {HTMLElement|null} */ (e.target.closest('[data-opening]')) : null;
    if (!btn) return;
    const next = btn.dataset.opening === 'penitential' ? 'penitential' : 'ordinary';
    if (state.opening !== next) {
      state.opening = next;
      render(state.date, state.office, state.translation);
    }
  });

  // Strip old hash routes — redirect bookmarked #/DATE/OFFICE to root
  if (location.hash) {
    history.replaceState({}, '', location.pathname);
  }

  initPage();

});
