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

---

## `data/derived/correlation-robustness.json` (`scripts/analyze-correlation.ts`)

Same 219-equity universe (`bar_count >= 750`), generated alongside `correlation-matrix.json`:
- **Variant A (`variant_a_exclude_vwap`):** Drops bars dated `2025-03-20..2025-09-23` before computing returns and skips the single cross-gap return bridging across the excluded window (no 6-month return injected). Reports mean/within/cross `r`, ENB, and delta vs full window.
- **Variant B (`variant_b_balanced_panel`):** Computes the correlation matrix and full eigenvalue spectrum on the single common return-date intersection shared by all 219 symbols (`n_obs_common`). Reports whether any eigenvalue is negative and the PSD ENB.
- **Variant C (`variant_c_liquidity_screen`):** Reports each leg's `median_daily_turnover` and `zero_volume_pct` (from `equity-panel-stats.json`) for the 20 least-correlated pairs (both signed `r` and `|r|`), flagging any pair where either leg is below the 25th percentile of `median_daily_turnover` across the 219 universe (or missing turnover).
- **Schema-break split (`schema_break_split_2026_07_23`):** Splits return dates `< 2026-07-23` vs `>= 2026-07-23` using matched `min_obs = 50` on both sides (post-break spans ~5 months) and reports `post_minus_pre_delta`.
- **Numbers only:** No verdict is asserted on NRB's diversification claim.

---

## `data/derived/capacity-universe.json` (`scripts/analyze-capacity.ts`)

Run locally (Node 22+):
```bash
node --experimental-strip-types scripts/analyze-capacity.ts
```

### Method & Rules
- **Universe:** Same 219 equities from `data/derived/equity-panel-stats.json` with `bar_count >= 750`, paired with `sector` and `status` from `data/securities/master.json`.
- **Turnover source:** Exclusively from `data/prices/*.json` (both `viking303` CSV `Symbol`/`Turnover` and ShareHub live v1 `symbol`/`turnover` schemas, deduplicated by `symbol|trading_date`). `zero_volume_pct` is never used as a liquidity proxy.
- **Per-symbol capacity fields:** `median_daily_turnover`, `p10_daily_turnover` (10th percentile worst-day liquidity), `max_position_at_1pct_adv`, `max_position_at_5pct_adv`, `days_to_liquidate_500k` (`500000 / (0.05 * median_daily_turnover)`), `sector`, and `bar_count`. Null or non-positive turnover stays `null` and is excluded with an explicit `exclusion_reason`.
- **Target portfolio subsets (Rs 1M, 5M, 20M):** Finds the largest integer `k` such that the top-`k` names by `max_position_at_5pct_adv` each satisfy `max_position_at_5pct_adv >= target_portfolio_size_rs / k` (i.e. equal-weight slot `<= 5% ADV`). Also reports `p10_worst_day_stress_pass_count`.
- **Achievable ENB & eigenvalue validity:** Recomputes cyclic Jacobi eigenvalues and Shannon-entropy ENB on the exact balanced-panel common return-date intersection of **only** each liquid subset (unadjusted close-to-close log returns, no forward-fill), reporting `n_obs_common`, `is_psd`, `is_full_rank`, and min/max eigenvalues.
- **Sector composition:** Reports counts, subset shares, retention pct vs the 219 universe, `sector_hhi`, and `top_3_sectors_share_pct` for each liquid subset.
