# Data & Evidence Gaps

**Generated:** 2026-12-30  
Three strictly separate categories. Never merge them.

---

## (a) DATA NOT YET LANDED

Data whose collector exists (`scripts/fetch-mirror.ts`, wired into `.github/workflows/collect.yml` with `continue-on-error: true`), but which has **not yet landed** in `tool72826/nepse-data@main` (`HEAD: e6c2cdd9612a`, directories present: `calendar`, `derived`, `history`, `macro`, `meta`, `nav`, `notices`, `prices`, `securities` — no `index/` and no `fundamentals/`):

- **NEPSE index & subindex history (`data/index/*.json`)** — `collect.yml` has not run since `fetch-mirror.ts` was added. Blocks empirical market-index beta computation and index-level regime/drawdown checks.
- **Quarterly fundamentals (`data/fundamentals/quarterly.json`)** — `collect.yml` has not run since `fetch-mirror.ts` was added. Note: once landed, `close` and `pe_ratio` columns must remain flagged `LOOKAHEAD_UNSAFE`, and blank `published_date` rows must stay blank (no fill).

---

## (b) DATA COLLECTED NEVER USED

Real datasets already collected on disk or in `tool72826/nepse-data@main` that are **not consumed** by live strategy, risk, or analytical modules in `src/`:

- **Macro FX daily rates (`data/macro/forex/*.json`)** — collected from `2020-01-01` onward (GitHub API contents endpoint returns first `1,000` files through `2022-09-30` in one page; full directory spans 2020+). Unused in `src/`.
- **5 World Bank macro indicators (`data/macro/worldbank/*.json`)** — `BX.TRF.PWKR.DT.GD.ZS.json`, `FM.LBL.BMNY.GD.ZS.json`, `FP.CPI.TOTL.ZG.json`, `NY.GDP.MKTP.KD.ZG.json`, `PA.NUS.FCRF.json`. Unused in `src/`.
- **NRB monthly macro index (`data/macro/nrb-monthly/index.json`)** — collected; unused in `src/`.
- **314 rights windows (`data/calendar/corporate-actions.json`)** — `314` `rights_opening` + `314` `rights_closing` events. Unused in live client analysis.
- **128 lock-in expiry events (`data/calendar/corporate-actions.json`)** — `128` `lock_in_expiry` events. Unused in live client analysis.
- **1,598+ exchange alerts (`data/calendar/corporate-actions.json`)** — current snapshot contains `1,602` `exchange_alert` events (1,598 in prior vintage). Unused in live client analysis.
- **6,717+ other announcements (`data/calendar/corporate-actions.json`)** — current snapshot contains `6,722` `other_announcement` events (6,717 in prior vintage). Unused in live client analysis.

### DURABILITY RISK — HIGHEST-PRIORITY DATA-LOSS EXPOSURE
- **Floorsheet trades (`server/cache/fs_*.json` — `LOCAL_ONLY`, ZERO COMMITTED):**
  - `db/engine/audit/floorsheet-audit.md` audited **`16` days / `710,757` trades** (`2026-10-16` → `2026-12-14`, 0 `tradeId` collisions; `5,945` non-unique composite-tuple collisions).
  - Prior snapshot held `26` `fs_*.json` files (`58` `LOCAL_ONLY` files / `96,086,888` bytes in `server/cache/`); live workspace now holds **`29` `fs_*.json` files** (`61` `LOCAL_ONLY` files / `114,980,034` bytes, incl. `2026-12-30` cache refresh).
  - `GET /repos/tool72826/moat/contents/server/cache` returns **HTTP 404** — **zero** of these files are committed in `tool72826/moat` or `tool72826/nepse-data`.
  - **Risk:** Loss of this workspace destroys the raw floorsheet dataset permanently. Durable aggregates must be written to `tool72826/nepse-data` (via Actions) or the asset is lost.

---

## (c) FEATURES WITH NO VERIFIED INPUT

UI/analytical features currently shipped in `src/` whose core numeric parameters or signals have **no verified empirical or regulatory source** (`ASSUMPTION` / `source: NONE`):

- **Smart Money Flow (`src/services/institutionalSmartMoney.ts`, `src/data/floorsheetData.ts`)** — relies on hardcoded 10-broker set `[58, 45, 34, 49, 57, 28, 17, 38, 42, 44]`, unsourced block cutoffs (`3000` kitta / `Rs 1.5M`), unsourced weights (`0.55 / 0.45`), unsourced sentiment thresholds (`±0.12`, `±0.40`, `±0.08`), unsourced trade-size cutoffs (`Rs 50K / Rs 5L`), and empty floorsheet payload in preview.
- **6-State Markov Regime Model (`src/utils/regimeMarkovModel.ts`)** — relies on handcrafted `STATE_GAUSSIAN_PARAMS` (`mu`, `sigma`, `weight`) and handcrafted `BASE_TRANSITION_MATRIX` with zero NEPSE calibration or registered trial.
- **Macro Stress Scenarios (`src/services/portfolioRiskEngine.ts`)** — all 4 scenarios (`nrb_rate_hike`, `dry_season_hydrology`, `margin_lending_cap`, `extreme_market_drawdown`) and every sector impact percentage are `ASSUMPTION`, `source: null` (label `"verified"` removed in `TRIAL-0017`).
- **Sector Betas & Sector Volatilities (`src/services/portfolioRiskEngine.ts`)** — hardcoded per-sector assumptions (`source: null`). Empirical beta requires `data/index` to land first.
- **Portfolio Sharpe Ratio (`src/services/portfolioRiskEngine.ts`)** — hardcoded `expectedReturn = 0.145`, `riskFreeRate = 0.065`, and resilience multiplier `2.2` (all `ASSUMPTION`, `source: null`).
