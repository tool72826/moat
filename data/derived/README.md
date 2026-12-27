# Derived Data Artifacts (`data/derived/`)

Read-only analytical summaries generated offline from `data/history/daily/*.json`, `data/securities/master.json`, and `data/prices/*.json`.
No network requests are made and source archive directories are never modified.

## `data/derived/equity-panel-stats.json` (`scripts/analyze-archive.ts`)

Run locally (Node 22+):
```bash
node --experimental-strip-types scripts/analyze-archive.ts
```

### Top-Level Fields
- `generated_at` — ISO UTC timestamp when the report was generated.
- `price_basis` — Always `"UNADJUSTED"` (ShareHub `isAdjust` is non-functional).
- `read_only_sources` — Source paths, file counts, and `data/prices/` trading-date range scanned.
- `archive_overview` — Total daily file counts and zero-bar counts across all `instrument_class` values (non-equities are counted here only and excluded from `equities[]`).
- `aggregates` — Summary statistics across `instrument_class === "equity"` files:
  - `equity_files_total`, `equity_with_bars_count`, `empty_equity_count`
  - `bar_count_histogram` — Buckets `"1-50"`, `"51-250"`, `"251-750"`, `"751-1000"`, `"1000+"` (exact boundaries: `1..50`, `51..250`, `251..750`, `751..1000`, `>= 1001`).
  - `count_bar_count_gte_750` — Equities with at least 750 daily bars (≈ 3 years).
  - `count_zero_volume_pct_gt_50` — Illiquid equities where `zero_volume_pct > 50`.
  - `count_longest_zero_volume_run_gte_15` — Equities with at least one run of 15+ consecutive recorded zero-volume bars.
  - `empty_equities_by_status` — Breakdown of zero-bar equities by `master.json` `status` (`active`, `delisted`, `merged`, `suspended`, or `missing_in_master`).
  - `active_empty_equity_count` — Red-flag count of equities marked `"active"` in `master.json` with `bar_count === 0`.
  - `equities_in_master_missing_daily_file_count` — Public non-numeric equity entries in `master.json` that do not yet have a corresponding file in `data/history/daily/`.
  - `turnover_coverage` — Count of equities with and without `median_daily_turnover` from `data/prices/*.json` (deduplicated by `symbol|trading_date`).
- `active_empty_equities[]` — Red-flag list of `"active"` equities with zero bars.
- `empty_equities[]` — All zero-bar equity files with `symbol`, `status`, `name`, `instrument_class`, and `source_instrument_type`.
- `equities_in_master_missing_daily_file[]` — Master public equities with no daily history file yet.
- `notes[]` — Methodological caveats.
- `equities[]` — Per-equity statistics for every equity with `bar_count > 0`.

### Per-Equity Schema (`equities[]`)
| Field | Type | Notes |
|---|---|---|
| `symbol` | `string` | Uppercase ticker symbol |
| `bar_count` | `number` | Number of recorded daily bars (no interpolation) |
| `first_date` | `string \| null` | Earliest recorded bar date (`YYYY-MM-DD`) |
| `last_date` | `string \| null` | Latest recorded bar date (`YYYY-MM-DD`) |
| `null_close_count` | `number` | Bars where `close` is `null` (never aliased to LTP) |
| `null_volume_count` | `number` | Bars where `volume` is `null` (never coerced to `0`) |
| `zero_volume_days` | `number` | Bars where `volume === 0` |
| `zero_volume_pct` | `number` | `(zero_volume_days / bar_count) * 100`, rounded to 2 decimals |
| `median_daily_turnover` | `number \| null` | Median daily turnover from `data/prices/*.json` (supports both `viking303` CSV `Symbol`/`Turnover` and ShareHub live v1 `symbol`/`turnover`, deduplicated by `symbol\|trading_date`); `null` when unavailable |
| `longest_zero_volume_run` | `number` | Longest consecutive sequence of recorded bars with `volume === 0` |
| `instrument_class` | `string` | `"equity"` |
| `status` | `string \| null` | Status from `data/securities/master.json` (`active`, `delisted`, `merged`, `suspended`, or `null`) |

### Important Caveats
- **Zero interpolation:** Missing dates and `null` values are never filled or converted to zero.
- **Dormancy signal (`longest_zero_volume_run`):** Counts consecutive **recorded** bars where `volume === 0`. A **missing date is NOT a zero-volume day**. A `null` volume breaks a run rather than incrementing it. For Rule 12(4) dormancy checks (15 consecutive zero-trade sessions), trading-session continuity must be verified separately.
- **Turnover scope:** `data/prices/*.json` covers only the archived daily-snapshot window (`price_date_range`), not the full 5-year history window.

---

## `data/derived/correlation-matrix.json` (`scripts/analyze-correlation.ts`)

Run locally (Node 22+):
```bash
node --experimental-strip-types scripts/analyze-correlation.ts
```

### Method & Rules
- **Universe:** Equities from `data/derived/equity-panel-stats.json` with `bar_count >= 750` (219 symbols), grouped by `sector` from `data/securities/master.json`.
- **Returns:** Daily close-to-close log returns (`ln(close_t / close_{t-1})`) computed across consecutive **recorded** bars per symbol. **No forward-filling** is performed; missing dates are never fabricated.
- **Unadjusted prices:** ShareHub `isAdjust` is non-functional — prices are **`UNADJUSTED`**, so corporate actions (bonus shares, rights, cash dividends, splits) will distort close-to-close log returns and resulting correlations.
- **Pairwise correlation:** Pearson `r` computed on the **common observed return-date intersection** for each unordered pair. `n_obs` is recorded in `matrix.n_obs`. Pairs with `n_obs < 250` are skipped.
- **Regime flags:** Each pair checks whether its common date intersection overlaps the `2025-03-20..2025-09-23` VWAP-close window (`spans_vwap_close_window`, `vwap_window_obs`) or spans the `2026-07-23` schema break (`spans_schema_break_2026_07_23`).
- **NRB claim test (`nrb_claim_test`):** Reports overall mean/median/std pairwise `r`, within-sector mean `r` (pair-weighted and sector-equal-weighted), and cross-sector mean `r`, along with `n_obs` distributions. Reports numbers only — does **not** assert confirmation or refutation.
- **Effective number of independent bets (`effective_number_of_bets`):** Computes eigenvalues via cyclic Jacobi symmetric eigendecomposition on the correlation matrix, then `ENB = exp(-sum(p_i * ln(p_i)))` where `p_i = lambda_i / sum(lambda)`. If differing pairwise date overlaps produce small negative eigenvalues (non-PSD), they are clipped to `0` for Shannon entropy normalization and counted explicitly in `negative_eigenvalues_count`.
- **Least-correlated pairs:** Reports the 20 lowest signed-`r` pairs (`least_correlated_pairs_n_gte_500`) and 20 lowest `|r|` pairs (`least_correlated_pairs_by_abs_r_n_gte_500`), restricted to pairs with `n_obs >= 500`, each with `n_obs` and both regime flags.

