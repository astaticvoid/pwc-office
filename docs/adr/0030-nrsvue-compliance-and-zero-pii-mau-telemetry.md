# ADR 0030: NRSVue compliance, anti-scraping safeguards, and zero-PII MAU telemetry

## Status
Accepted (2026-11-29)

Amends ADR 0023 (temporal caching), ADR 0025 (BFF lectionary delivery), and ADR 0028 (Diocese infrastructure and v3 worker) by codifying NRSVue licensing UI/caching compliance, crawler safeguards, and privacy-preserving per-platform monthly active user (MAU) counting.

## Context

The Diocese's NRSVue digital license authorizes non-commercial reproduction and distribution across Web, Apple iOS, and Android subject to strict presentation, caching, anti-extraction, and reporting obligations:

1. **Acronym, attribution & per-citation provenance:** Only approved designations (`NRSVue` or *NRSV Updated Edition*, never `NRSVUE`) may appear in controls, reading headings, or fallback notes, accompanied by the full NCC copyright notice in both the office footer and an *About & Credits* screen. Single-reading KJV fallbacks within an NRSVue day must not mislabel intact NRSVue readings or suppress the NRSVue copyright notice.
2. **Temporal window (`±30` days):** Client caching and display of NRSVue readings are bounded to `±30` local days around the current date across Web, iOS, and Android. Previously, Capacitor native builds (`capacitor://localhost` and `https://localhost`) inherited the browser dev `localhost` unrestricted-mode shortcut, disabling cache eviction on native devices, and `DayCacheManager.get()` relied solely on `expiresAt` rather than re-checking window drift on read.
3. **Privacy-preserving MAU reporting:** Licensing requires semi-annual MAU totals split by platform (`web`, `ios`, `android`) against a concessionary usage tier cap. Counting unique client IP addresses on mobile carrier networks would overcount users via IP churn, while adding third-party analytics SDKs or cross-month device identifiers would trigger App Tracking Transparency (ATT) / privacy bloat.
4. **Confidentiality boundary:** Executed contract details, fee schedules, and open stakeholder action items belong in gitignored local storage (`docs/legal/`) rather than tracked repository history (extending ADR 0021).

## Decision

1. **NRSVue UI & cache enforcement (`web/render.js`, `web/app.js`, `web/index.html`, `web/data-provider.js`):**
   - Standardize all user-facing strings to `NRSVue` (`translationLabel`) and emit `NRSVUE_COPYRIGHT_NOTICE` in `#scripture-attr` and Settings → *About & Credits* alongside the non-commercial Synod notice and `privacy.html` link.
   - Stamp `(NRSVue)` / `(KJV)` on `.reading-heading` per delivered reading (updating cleanly when switching `or` choice tabs or translations) and distinguish whole-day KJV (`dayReadings.translation === 'kjv'`) from single-reading fallback (`reading.isFallback`).
   - Enforce `±30` local days inside `DayCacheManager.get()` on read and exclude Capacitor native hosts (`Capacitor.isNativePlatform()`) from `localhost` unrestricted dev mode. On Capacitor WebViews, route `privacy.html` in-place with an explicit back link to `index.html`.
   - Keep a 1-day UTC buffer (`calcDiff > 31`) on `infra/cloudflare/worker.js` so users west/east of UTC never hit false server rejections on local day 30.
2. **Anti-AI / crawler safeguards (`web/robots.txt`, `infra/cloudflare/worker.js`):**
   - Disallow `/api/` and major AI crawlers in `web/robots.txt` and emit `X-Robots-Tag: noindex, nofollow, noai, noimageai` on API JSON responses.
3. **Zero-PII monthly rotating UUID MAU counter (`web/data-provider.js`, `infra/cloudflare/worker.js`, `tools/report_mau.py`):**
   - Generate one random RFC 4122 UUID v4 per calendar month in `localStorage` (`pwc-mau-state`), attach `X-Client-Mau-Id` + `X-Client-Platform` only on the first `/api/v2|v3/calendar` fetch of the month, mark it reported on `200 OK`, and discard/replace it when the UTC month changes.
   - In `worker.js`, validate `X-Client-Mau-Id` (`UUID_V4_RE`) and `X-Client-Platform` (`web`, `ios`, `android`) and write empty objects at `metrics/{env}/mau/{YYYY-MM}/{platform}/{uuid}` via `ctx.waitUntil`, storing zero IPs, cookies, or PII.
   - Summarize semi-annual counts and concessionary-cap thresholds offline via `make report-mau` (`tools/report_mau.py`).
4. **Store disclosures (`ios/App/App/PrivacyInfo.xcprivacy`, `web/privacy.html`):**
   - Declare unlinked, non-tracking `OtherUsageData` (`Analytics`) and `UserDefaults` (`CA92.1`) in `PrivacyInfo.xcprivacy` (no ATT prompt required), and document the monthly rotating token and `±30`-day offline cache in `web/privacy.html`.
5. **Pre-launch blocker tracking:** Open non-code questions for pastoral, diocesan/Synod, NCC, and store review remain tracked in gitignored `docs/legal/pre-launch-checklist.md`.

## Consequences

- **Positive:** Achieves technical compliance with NRSVue presentation, caching, anti-scraping, and semi-annual per-platform MAU reporting obligations while keeping zero third-party SDKs, zero cross-month tracking, and App Store Privacy Manifest readiness.
- **Negative:** Requires maintainers to periodically run `make report-mau` against R2, update App Store / Google Play privacy forms to match `web/privacy.html`, and complete pre-public-launch items in `docs/legal/pre-launch-checklist.md` (official NCC Source Files swap, required front matter, and draft review) before lifting evaluation gating.
