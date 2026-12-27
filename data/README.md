# NEPSE Public Data Archive (`data/`)

Automated daily collection via `.github/workflows/collect.yml` (`cron: '15 10 * * 1-5'`, 10:15 UTC = 16:00 NPT, plus `workflow_dispatch`).
Every run commits `DATA: YYYY-MM-DD` — even when nothing changed — so gaps remain visible in git history.
No secrets are required; all endpoints are public.

## Directory Layout & Schemas

### 1. `data/prices/YYYY-MM-DD.json` (`scripts/fetch-prices.ts`)
- Primary source: `https://sharehubnepal.com/live/api/v1/nepselive/live-nepse` (no auth).
- Fallback source: `https://raw.githubusercontent.com/viking303/nepse-data/main/daily_price_data/data_YYYY-MM-DD_todays_price.csv`.
- One row per scrip (~400 expected). Never written on failure; never partial, interpolated, or forward-filled.
- Envelope fields: `date`, `fetched_at` (ISO UTC), `source_url`, `raw_sha256`, `schema_version`, `price_basis` (`"UNADJUSTED"`), `row_count`, `warnings[]`, `rows[]`.
- Row fields: `symbol`, `security_id`, `name`, `date`, `open`, `high`, `low`, `close`, `ltp`, `prev_close`, `vwap`, `qty`, `turnover`, `transactions`, `pct_change`, `diff`, `range`, `diff_pct`, `range_pct`, `vwap_pct`, `conf`, `ma_120`, `ma_180`, `week_52_high`, `week_52_low`, `last_updated_at`.
  - When a field is absent in the source (e.g., `close` in ShareHub live v1 or pre-`2026-07-23` CSV columns), it is `null`. Never aliased or backfilled.

### 2. `data/meta/YYYY-MM-DD.json` (`scripts/fetch-prices.ts`)
- Written on **both** success and failure (scripts exit `0` on failure so gaps are committed visibly).
- Fields: `date`, `status` (`"ok"` | `"failed"`), `fetched_at` (ISO UTC), `source_url`, `http_status`, `row_count`, `raw_sha256`, `schema_version`, `price_basis`, `gaps[]`, `warnings[]`, `fallback_used`, `attempts[]`.
- If `scripts/fetch-nav.ts` fails, it writes `data/meta/nav-YYYY-MM-DD.json` with failure metadata and exits `0`.

### 3. `data/nav/YYYY-MM-DD.json` (`scripts/fetch-nav.ts`)
- Source: `https://sharehubnepal.com/data/api/v1/mutual-fund/nav`.
- Envelope fields: `date`, `fetched_at` (ISO UTC), `source_url`, `http_status`, `raw_sha256`, `schema_version`, `row_count`, `nav_date_advanced_count`, `nav_date_unchanged_count`, `nav_date_no_prior_count`, `gaps[]`, `warnings[]`, `funds[]`.
- Records `nav_date` **AS PUBLISHED**. Closed-end = weekly (`weeklyDate`), open-end = daily (`dailyDate`).
- Compares against the prior snapshot in `data/nav/*.json` and records `previous_nav_date` and `nav_date_advanced`. If `nav_date` has not advanced, that is recorded explicitly. Never synthesises a daily value.

### 4. `data/calendar/corporate-actions.json` (`scripts/fetch-calendar.ts`)
- Sources (public ShareHub v1 JSON endpoints):
  - `https://sharehubnepal.com/data/api/v1/dividend?Page=1..N&Size=100` (paginated until a page returns zero new rows, capped at 20 pages; per-page `http_status` and `raw_sha256` recorded in `last_run.sources[]`)
  - `https://sharehubnepal.com/data/api/v1/public-offering?Page=1&Size=100`
  - `https://sharehubnepal.com/data/api/v1/announcement?Page=1..3&Size=100`
- Captures book-closure dates, rights subscription windows (`rights_opening`, `rights_closing`, `rights_extended_closing`), lock-in expiries, and dividend announcements.
- **Append-only**: never overwrites or removes a past entry.
- `date_basis` is set per `event_type`: `dividend_announcement` → `"published_date"`; `book_closure`, rights windows, and `lock_in_expiry` → `"event_date"`. `announced_at` is recorded only when explicitly stated by the source (otherwise `null`, never inferred).
- `source_status` preserves the raw source status string verbatim alongside the existing `status` field. Rows where `status === "NotAnnounced"` and (`bonus_pct > 0` or `cash_pct > 0`) are surfaced in `warnings[]` without resolving the ambiguity.
- Each entry includes: `symbol`, `event_type`, `date`, `date_basis`, `source_url`, `raw_sha256`, `fetched_at` (plus `announced_at` and `source_status` on newly fetched entries).
- **`raw_sha256` on calendar entries is the SOURCE PAGE hash, not a per-entry hash.**
- Envelope carries `schema_version`, `updated_at`, `source_url`, `source_urls[]`, `raw_sha256`, `entry_count`, `warnings[]`, `last_run`, `entries[]`.

## Mandatory Caveats

- ShareHub isAdjust is NON-FUNCTIONAL. Prices are UNADJUSTED. Never label a series "adjusted".
- time=ALL returns MONTHLY bars; time=5Y is max DAILY (~1156 bars).
- Stock intraday timestamps = unix MILLISECONDS; index ticks = SECONDS.
- Price schema CHANGED 2026-07-23. Before: Date,#,Symbol,LTP,%Change,High,Low,Open,Qty,Turnover. After adds Conf,Close,VWAP,Prev Close,Trans,Diff,Range,120/180-day MA,52wk H/L. Handle BOTH; record schema_version.
- NO Close column across 2025-03-20..2025-09-23 (VWAP-close regime). Do not backfill Close for that window.
- 2026-09-21 is a known gap (exchange ransomware). Record it.
- viking303 and ShareHub share merolagani upstream — NOT independent corroboration.
- Floorsheet is OUT OF SCOPE for this repo. Do not fetch it. Raw floorsheet is ~500 MB/year and would bloat git. Reference Kaggle/viking303 by URL only.

## External Floorsheet References (URL Only — Do Not Fetch Into This Repo)
- `https://github.com/viking303/nepse-data` (`nepse_daily_floorsheet/`)
- Kaggle NEPSE floorsheet archives (search externally; do not commit raw floorsheet CSV/JSON here).

### 5. `data/notices/YYYY-MM-DD.json` (`scripts/fetch-notices.ts`)
- Purpose: capture regulatory notices (e.g., Re-KYC deadlines, circulars, directives, holidays) that can block trading or change rules.
- Public sources (no auth):
  - `https://sebon.gov.np/notices` and `https://sebon.gov.np/circulars`
  - `https://cdsc.com.np/Home/news` and `https://cdsc.com.np/circulars`
  - `https://www.nepalstock.com/` — `www.nepalstock.com` is an Angular SPA: zero server-rendered notice rows. It cannot be scraped without a browser. Recorded as a **permanent gap**, not a transient failure.
- `www.cdsc.com.np` times out; `cdsc.com.np` (bare domain) returns 200. Use the bare domain.
- Envelope fields: `date`, `fetched_at` (ISO UTC), `status` (`"ok"` | `"partial"` | `"failed"`), `complete` (boolean), `gaps[]`, `sources[]` (`url`, `http_status`, `raw_sha256`, `error`, `extracted_count`), `notices[]`.
- Notice fields: `title`, `published_date` (AD only, mirrors `ad_date`), `ad_date` (`null` or `YYYY-MM-DD`; accept years `1990..2049`, reject everything else as AD), `bs_date_raw` (`null` or verbatim unconverted Bikram Sambat string), `url`, `source` (`"sebon"` | `"cdsc"` | `"nepalstock"`), `body_sha256`, `category` (`"kyc"` | `"circular"` | `"directive"` | `"holiday"` | `"other"`), `effective_date` (`null` or `YYYY-MM-DD`), `raw_title_verbatim`.
- Rules:
  - AD dates from filename/URL prefixes (`YYYY_MM_DD_` or `YYYY-MM-DD`) take precedence over dates in title text; BS dates are never converted to AD without a verified conversion table.
  - Devanagari titles are preserved **verbatim** in `raw_title_verbatim` (never transliterated or translated).
  - `category` is a heuristic guess stored separately from `raw_title_verbatim`.
  - `effective_date` remains `null` unless the notice text explicitly states one.
  - **Append-only** across days: prior notices are never removed.
  - On any source failure, the failure is recorded in `sources[]` and `gaps[]`, `complete` is `false`, and the script exits `0`.

### 6. `data/securities/master.json` (`scripts/fetch-securities.ts`)
- Purpose: maintain an **append-only** historical security master (including delisted, merged, and suspended tickers) to prevent survivorship bias in backtests.
- Source: `https://sharehubnepal.com/data/api/v1/security?Page=1..N&Size=100` (no auth).
- NEPSE's website (`https://www.nepalstock.com/`) is an Angular SPA and is **not** scraped; recorded as a permanent gap in `data/meta/securities-YYYY-MM-DD.json`.
- Record schema per security: `symbol`, `security_id`, `name`, `sector`, `instrument_type`, `status` (`"active"` | `"delisted"` | `"merged"` | `"suspended"`), `listed_date` (`null` or string), `delisted_date` (`null` or string), `merged_into` (`null` or string), `swap_ratio` (`null` or number), `share_class` (`"public"` | `"promoter"`), `name_history` (`[{ name, from, to }]`), `source_url`, `raw_sha256`, `first_seen`, `last_seen`.
- Provenance meta file: `data/meta/securities-YYYY-MM-DD.json` with counts by `status` and `share_class`, raw source `activeStatus` counts, per-page hashes, disappeared symbols, name changes, gaps, and warnings.
- Rules:
  - **Append-only**: once seen, a symbol is never removed from `master.json`. If a symbol disappears from ShareHub, `last_seen` stays at the last observed date and an `"active"` status transitions to `"delisted"` with `delisted_date: null`.
  - Unknown dates (`listed_date`, `delisted_date`), `merged_into`, and `swap_ratio` remain `null` unless explicitly stated by a source (candidate merged/delisted names such as `BOKL`, `MEGA`, `NCCB`, `HFL`, and `CFL` are never given asserted ratios).
  - Public and promoter shares remain **separate rows** (distinct tickers, driven by ShareHub's `isPromoter` boolean).
  - Raw ShareHub `activeStatus` mapping: `A`/`N` → `"active"` (`N` = open-ended SIP mutual funds), `D` → `"delisted"`, `M` → `"merged"`, `S`/`I` → `"suspended"` (`I` = inactive).
  - On partial or complete fetch failure, `master.json` is never overwritten; failure metadata is written to `data/meta/securities-YYYY-MM-DD.json` and the script exits `0`.

### 7. `data/history/daily/{symbol}.json` & `data/history/monthly/{symbol}.json` (`scripts/fetch-history.ts`, `.github/workflows/history.yml`)
- Trigger: manual `workflow_dispatch` only with inputs `symbols_per_run` (default `100`) and `offset` (default `0`). Run ~10 times (`offset` `0, 100, ..., 900`) to cover 945 symbols in `data/securities/master.json`.
- Endpoint (no auth): `https://sharehubnepal.com/data/api/v1/price-history/graph/candle/{symbol}?time=5Y` (daily) and `?time=ALL` (monthly).
  - Note: `/live/api/v1/price-history/graph/candle/{symbol}` returns HTTP `404`; `/data/api/v1/...` returns HTTP `200`.
- Daily schema (`data/history/daily/{symbol}.json`): `{ symbol, granularity: "DAILY", fetched_at, source_url, raw_sha256, bar_count, price_basis: "UNADJUSTED", bars: [{ date, open, high, low, close, volume }] }`.
- Monthly schema (`data/history/monthly/{symbol}.json`): same envelope with `granularity: "MONTHLY"` explicitly — never mixed with daily bars.
- Failure/run ledger: `data/meta/history-YYYY-MM-DD.json` records per-run counts and any failed symbols while continuing the slice and exiting `0`.
- Absent fields remain `null`; `close` is never aliased to `ltp`; symbols containing `/` (e.g., `GBILD86/87`) are URL-encoded in requests and sanitized with `_` in filenames.
- ShareHub `instrument_type` is unreliable; `SBLD78` is a confirmed mislabel (source `"Mutual Fund"`, name `"7.5% sbl debenture"`). Classification (`instrument_class`, including `preference_share`) is name-derived with the source label preserved verbatim in `source_instrument_type`, and any disagreement is logged as a warning in `data/meta/history-YYYY-MM-DD.json`.

