# Measured Findings

Consolidation of already-computed results in `data/derived/*.json` only. **No new computation** was run for this document. All price-based series are `UNADJUSTED` (`equity-panel-stats.json → price_basis`, `correlation-matrix.json → price_basis`, `correlation-robustness.json → price_basis`, `capacity-universe.json → price_basis`). Corporate actions (bonus shares, rights issues, cash dividends, splits) are not adjusted and can distort close-to-close log returns (`correlation-matrix.json → warning_corporate_actions`).

Items not yet verified from archived data are explicitly marked **OPEN**.

---

## 1. The Archive

`generated_from_run`: `UNKNOWN locally` (`data/derived/equity-panel-stats.json` and `data/derived/capacity-universe.json` are absent from local `data/derived/`; consolidated from a prior run). **Staleness flag:** this table still reports **`974`** daily history files (`2026-05-27` to `2026-12-23`), while the latest run reports **`981`** daily files.

| Metric | Value | Source File & Field |
|---|---:|---|
| Master securities | 981 | `data/derived/equity-panel-stats.json → read_only_sources.master_total_securities` |
| Daily history files | 974 | `data/derived/equity-panel-stats.json → read_only_sources.daily_history_files` |
| Daily files by `instrument_class` | `equity`: 517, `promoter`: 281, `debenture`: 91, `mutual_fund`: 80, `preference_share`: 3, `numeric_code`: 2 | `data/derived/equity-panel-stats.json → archive_overview.counts_by_instrument_class` |
| Zero-bar files by `instrument_class` | `equity`: 203, `promoter`: 168, `mutual_fund`: 22, `debenture`: 2, `preference_share`: 2, `numeric_code`: 2 | `data/derived/equity-panel-stats.json → archive_overview.zero_bar_counts_by_instrument_class` |
| Equity daily files total | 517 | `data/derived/equity-panel-stats.json → aggregates.equity_files_total` |
| Equities with `bar_count > 0` | 314 | `data/derived/equity-panel-stats.json → aggregates.equity_with_bars_count` |
| Equities with `bar_count >= 750` (analysis universe) | 219 | `data/derived/equity-panel-stats.json → aggregates.count_bar_count_gte_750` |
| Equity bar-count histogram | `1-50`: 2, `51-250`: 42, `251-750`: 51, `751-1000`: 56, `1000+`: 163 | `data/derived/equity-panel-stats.json → aggregates.bar_count_histogram` |
| Empty equities (`bar_count === 0`) | 203 | `data/derived/equity-panel-stats.json → aggregates.empty_equity_count` |
| Empty equities by `status` | `delisted`: 154, `suspended`: 22, `active`: 27 | `data/derived/equity-panel-stats.json → aggregates.empty_equities_by_status` |
| Public master equities missing daily file | 6 | `data/derived/equity-panel-stats.json → aggregates.equities_in_master_missing_daily_file_count` |
| Daily price snapshot files scanned | 143 (`2026-05-27` to `2026-12-23`) | `data/derived/equity-panel-stats.json → read_only_sources.price_files_scanned`, `read_only_sources.price_date_range` |
| Turnover coverage among 314 equities | 283 with turnover, 31 without | `data/derived/equity-panel-stats.json → aggregates.turnover_coverage.equities_with_turnover`, `.equities_without_turnover` |
| Turnover coverage among 219 universe (`bar_count >= 750`) | 219 with turnover, 0 excluded | `data/derived/capacity-universe.json → universe_summary.eligible_with_positive_turnover`, `.excluded_count` |

Missing daily files for 6 master equities (`data/derived/equity-panel-stats.json → equities_in_master_missing_daily_file`): `ACCL`, `AELTD`, `APXHL`, `ARPCL`, `BAGL`, `BIML` (all `status: "active"`). See Section 8 (**OPEN**).

---

## 2. Data Semantics

`generated_from_run`: `UNKNOWN locally` (`data/derived/equity-panel-stats.json`, `correlation-robustness.json`, and `capacity-universe.json` are absent from local `data/derived/`; consolidated from a prior run).

- **`status: "active"` does NOT mean trading.** `27` equities carry `status: "active"` in `master.json` while having `bar_count === 0` (`data/derived/equity-panel-stats.json → aggregates.active_empty_equity_count`, `active_empty_equities[]`).
  - Recorded symbols (`equity-panel-stats.json → active_empty_equities[].symbol`): `CEL`, `CPPL`, `DAFL`, `DMNL`, `GSL`, `HABITAT`, `HAMS`, `HHEL`, `HIMRPL`, `HPHL`, `IME`, `JAGDAMBA`, `KPL`, `LEHCL`, `LTPL`, `MADAME`, `NATIL`, `NKHCL`, `PENL`, `PMIL`, `PUWA`, `RJCL`, `SEEL`, `SHAURYA`, `SHP`, `SNPL`, `TPHSL`.
  - These represent recent/pending IPOs (not yet trading in the history endpoint). **Operational rule:** derive tradability from recorded price bars, never from `master.json` `status`. Note: exact IPO/listing dates confirming each of the 27 are **OPEN** (not stored in `data/derived/*.json`).
- **`zero_volume_pct` is NOT a liquidity proxy.** Because ShareHub omits non-trading days rather than recording zero-volume bars, `count_zero_volume_pct_gt_50` is `0` (`equity-panel-stats.json → aggregates.count_zero_volume_pct_gt_50`).
  - Across the 314 equities with bars, `311` have `zero_volume_pct === 0` and only `3` have non-zero entries (`equity-panel-stats.json → equities[].zero_volume_pct`, `.zero_volume_days`): `SMH` (`3` days, `0.35%`, `bar_count: 858`), `TVCL` (`6` days, `0.86%`, `bar_count: 700`), and `UNLB` (`5` days, `0.57%`, `bar_count: 876`). Among the 219-equity universe (`bar_count >= 750`), `217` are `0` and only `SMH` and `UNLB` are non-zero.
  - Every leg of both top-20 least-correlated pair lists has `zero_volume_pct === 0` (`correlation-robustness.json → variant_c_liquidity_screen.least_correlated_signed_r_20.pairs[]`, `least_correlated_abs_r_20.pairs[]`).
  - Liquidity analysis must use turnover from `data/prices/*.json` only (`capacity-universe.json → rules[]`).
- **Dormancy (Rule 12(4)) — UNRESOLVED / OPEN.** `count_longest_zero_volume_run_gte_15` is `0` (`equity-panel-stats.json → aggregates.count_longest_zero_volume_run_gte_15`), with max recorded `longest_zero_volume_run` equal to `6` (`TVCL`, `equity-panel-stats.json → equities[].longest_zero_volume_run`). Because missing dates are omitted rather than recorded as `volume === 0`, consecutive recorded bars cannot establish 15 consecutive zero-trade **sessions** (`equity-panel-stats.json → notes[]`). Session-continuity verification is **OPEN**.
- **Nulls are never interpolated.** Across the 314 equities with bars, `null_close_count` and `null_volume_count` sum to `0` (`equity-panel-stats.json → equities[].null_close_count`, `.null_volume_count`). In `data/prices/`, `716` duplicate `symbol|trading_date` rows were skipped and `0` null turnover rows were skipped (`capacity-universe.json → read_only_sources.duplicate_symbol_date_rows_skipped`, `.null_turnover_rows_skipped`).

---

## 3. Correlation (Balanced Panel Only)

`generated_from_run`: `UNKNOWN locally` (`data/derived/correlation-robustness.json` and `data/derived/correlation-matrix.json` are absent from local `data/derived/`; consolidated from a prior run).

Cite **only** the balanced-panel result (`variant_b_balanced_panel`) as the valid correlation matrix and ENB estimate. Unlike pairwise-intersection matrices, it uses one shared date set across all 219 equities and is strictly positive-definite (PSD).

| Metric | Value | Source File & Field |
|---|---:|---|
| Universe size | 219 equities (`bar_count >= 750`) | `data/derived/correlation-robustness.json → universe_symbol_count` |
| Common return dates (`n_obs_common`) | 444 (`2024-01-01` to `2026-07-09`) | `data/derived/correlation-robustness.json → variant_b_balanced_panel.n_obs_common`, `.first_common_date`, `.last_common_date` |
| Pairs evaluated | 23,871 (0 skipped) | `data/derived/correlation-robustness.json → variant_b_balanced_panel.pairs_evaluated`, `.pairs_skipped_lt_min_obs` |
| Mean pairwise `r` (balanced panel) | **0.306424** (0.3064) | `data/derived/correlation-robustness.json → variant_b_balanced_panel.overall_mean_pairwise_r` |
| Within-sector mean `r` | 0.368925 (4,875 pairs) | `data/derived/correlation-robustness.json → variant_b_balanced_panel.within_sector_mean_r`, `.within_sector_pairs_count` |
| Cross-sector mean `r` | 0.290384 (18,996 pairs) | `data/derived/correlation-robustness.json → variant_b_balanced_panel.cross_sector_mean_r`, `.cross_sector_pairs_count` |
| Cross minus within delta | -0.078541 | `data/derived/correlation-robustness.json → variant_b_balanced_panel.cross_minus_within_delta` |
| Effective Number of Bets (ENB) | **47.6264** (47.63; 21.7472% of 219) | `data/derived/correlation-robustness.json → variant_b_balanced_panel.enb.effective_bets_enb`, `.enb_pct_of_universe` |
| PSD / negative eigenvalues | **0 negative**, 219 positive (`any_negative_eigenvalue: false`) | `data/derived/correlation-robustness.json → variant_b_balanced_panel.enb.negative_eigenvalues_count`, `.positive_eigenvalues_count`, `.any_negative_eigenvalue` |
| Eigenvalue range | min `0.029199`, max `71.615279` | `data/derived/correlation-robustness.json → variant_b_balanced_panel.enb.min_eigenvalue`, `.max_eigenvalue` |
| Variance explained (top 1 / 5 / 10 eig) | 32.7010% / 44.5475% / 50.0617% | `data/derived/correlation-robustness.json → variant_b_balanced_panel.enb.top_1_explained_variance_pct`, `.top_5_...`, `.top_10_...` |
| Jacobi convergence | `true`, residual `9.995967312306795e-11` | `data/derived/correlation-robustness.json → variant_b_balanced_panel.enb.jacobi_converged`, `.max_off_diagonal_residual` |
| VWAP window obs inside common dates | 106 (`spans_schema_break_2026_07_23: false`; was `107` pre-`A86` fix) | `data/derived/correlation-robustness.json → variant_b_balanced_panel.vwap_window_obs_in_common_dates`, `.spans_schema_break_2026_07_23` |

### VWAP-Window Robustness Check (`2025-03-20..2025-09-22`, landed `fca809682542`)
- Dropping `25,591` bars in `2025-03-20..2025-09-22` (was `25,810` with `'2025-09-23'` inclusive; `-219` = 1 bar × 219 equities on LTP-reversion day `2025-09-23`) plus `219` cross-gap returns bridging the removed window moved overall mean pairwise `r` by **`+0.004444`** (was `+0.004546`), from `0.33849` to `0.342934` (was `0.343036`) (`correlation-robustness.json → variant_a_exclude_vwap.bars_dropped_total`, `.cross_gap_returns_dropped_total`, `.overall_mean_pairwise_r`, `.delta_vs_full_window.overall_mean_r`; baseline `correlation-matrix.json → nrb_claim_test.overall_mean_pairwise_r`).
- Within-sector `r` moved **`+0.007633`** (was `+0.007761`, `0.403166` vs `0.403294`), cross-sector `r` moved **`+0.003627`** (was `+0.003721`, `0.327477` vs `0.327571`), and ENB moved **`-1.6723`** (was `-1.7044`, `44.6222` vs `44.5901`) (`correlation-robustness.json → variant_a_exclude_vwap.delta_vs_full_window`).
- **Assessment:** the VWAP-window impact (`+0.0044`) is negligible; robustness passed. *(Note: no verdict is asserted on NRB's diversification claim — `correlation-matrix.json → nrb_claim_test.verdict`.)*
- *Methodological note:* the full-window pairwise baseline (`correlation-matrix.json → effective_number_of_bets.effective_bets_enb: 46.2945`) and Variant A (`44.6222`, was `44.5901`) are slightly non-PSD (`2` and `3` negative eigenvalues respectively) due to differing pairwise date overlaps; therefore the balanced panel (`47.6264`, `0` negative eigenvalues) is the authoritative estimate. *(Related `capacity-universe.json` `vwap_window_obs_in_common_dates`: `106 / 106 / 116`, was `107 / 107 / 117`; `Rs 20M` `eligible_names_count` moved `151 -> 149` due to `price_file_count` `143 -> 144` adding `2026-12-31`, not the VWAP boundary.)*

---

## 4. Invalid Results — UNUSABLE

`generated_from_run`: `UNKNOWN locally` (`data/derived/correlation-robustness.json` is absent from local `data/derived/`; consolidated from a prior run).

### Post-`2026-07-23` Schema-Break Split — **UNUSABLE**
Do **not** cite the post-`2026-07-23` split as a regime-shift or decorrelation finding. It is severely rank-deficient by construction.

| Metric | Value | Source File & Field |
|---|---:|---|
| Reported mean pairwise `r` | 0.199090 (0.1991) | `data/derived/correlation-robustness.json → schema_break_split_2026_07_23.post_2026_07_23.overall_mean_pairwise_r` |
| Reported within / cross mean `r` | 0.244295 / 0.187397 | `data/derived/correlation-robustness.json → schema_break_split_2026_07_23.post_2026_07_23.within_sector_mean_r`, `.cross_sector_mean_r` |
| Observations (`n_obs`) vs securities | min `57`, median `95`, max **`95`** vs **`219`** securities | `data/derived/correlation-robustness.json → schema_break_split_2026_07_23.post_2026_07_23.min_n_obs`, `.median_n_obs`, `.max_n_obs`, `universe_symbol_count` |
| Negative eigenvalues | **88** (131 positive; min `-0.460156`) | `data/derived/correlation-robustness.json → schema_break_split_2026_07_23.post_2026_07_23.enb.negative_eigenvalues_count`, `.positive_eigenvalues_count`, `.min_eigenvalue` |
| Zero-filled skipped pairs | **436** (`min_obs_threshold_matched: 50`; 23,435 of 23,871 evaluated) | `data/derived/correlation-robustness.json → schema_break_split_2026_07_23.post_2026_07_23.pairs_skipped_lt_min_obs`, `.enb.skipped_pairs_filled_with_zero`, `.pairs_evaluated`, `.pairs_total` |
| **Status** | **UNUSABLE** (rank-deficient: `95 < 219`, 88 negative eigenvalues, 436 zero-filled pairs) | — |

---

## 5. Liquidity

`generated_from_run`: `UNKNOWN locally` (`data/derived/capacity-universe.json`, `correlation-matrix.json`, and `correlation-robustness.json` are absent from local `data/derived/`; consolidated from a prior run).

Turnover is sourced exclusively from `data/prices/*.json` (143 files, `2026-05-27` to `2026-12-23`, deduplicated by `symbol|trading_date`, `capacity-universe.json → read_only_sources`). All 219 equities in the `bar_count >= 750` universe have positive median daily turnover (`0` excluded, `capacity-universe.json → universe_summary.eligible_with_positive_turnover`, `.excluded_count`).

### Median Daily Turnover Percentiles (Rs, 219 equities)

| Percentile | Turnover (Rs / day) | Source File & Field |
|---|---:|---|
| p10 | 947,844.40 | `data/derived/capacity-universe.json → universe_summary.median_daily_turnover_distribution.p10` |
| p25 | 2,155,803.05 | `data/derived/capacity-universe.json → universe_summary.median_daily_turnover_distribution.p25` (also `correlation-robustness.json → variant_c_liquidity_screen.universe_turnover_distribution.p25_median_daily_turnover`) |
| p50 | 4,704,068.10 | `data/derived/capacity-universe.json → universe_summary.median_daily_turnover_distribution.p50` |
| p75 | 12,958,833.00 | `data/derived/capacity-universe.json → universe_summary.median_daily_turnover_distribution.p75` |
| p90 | 26,137,225.24 | `data/derived/capacity-universe.json → universe_summary.median_daily_turnover_distribution.p90` |

- Universe median of `p10_daily_turnover` (worst-decile day): `Rs 1,861,357.80` (`capacity-universe.json → universe_summary.p10_daily_turnover_median_across_universe`).
- Most liquid equity: `AKJCL` (median `Rs 83,856,732.90`, p10 `Rs 39,647,762.70`, `0.12` days to exit Rs 500k at 5% ADV; `capacity-universe.json → equities[0]`).
- Least liquid equity: `SHLB` (median `Rs 189,888.45`, p10 `Rs 61,985.00`, `52.66` days to exit Rs 500k at 5% ADV; `capacity-universe.json → equities[218]`).

### Low-Correlation Liquidity Screen (Stale-Price Artifact Check)
Pairs ranked with `n_obs >= 500` (`correlation-matrix.json → universe.pairs_with_n_obs_gte_500`), screened against `p25 = Rs 2,155,803.05` (`correlation-robustness.json → variant_c_liquidity_screen`):

| Ranking (top 20) | `r` range | Flagged below p25 | Null-turnover pairs | Source File & Field |
|---|---|---:|---:|---|
| Lowest signed `r` | `-0.051931` to `0.027665` | **13 / 20** | 0 | `data/derived/correlation-robustness.json → variant_c_liquidity_screen.least_correlated_signed_r_20.flagged_below_p25_count`, `.either_turnover_null_count` |
| Lowest `\|r\|` | `-0.000382` to `0.033956` | **15 / 20** | 0 | `data/derived/correlation-robustness.json → variant_c_liquidity_screen.least_correlated_abs_r_20.flagged_below_p25_count`, `.either_turnover_null_count` |

- Offending below-p25 symbols appearing in those low-`r` lists (`variant_c_liquidity_screen.least_correlated_signed_r_20.pairs[]`, `least_correlated_abs_r_20.pairs[]` where `a_below_p25` or `b_below_p25` is `true`): **`UNL`, `NHDL`, `ULBSL`, `RBCL`, `WNLB`, `TSHL`, `MLBS`** (signed `r` list), plus **`BBC`, `DHPL`** (`|r|` list) — 9 distinct symbols total.
- **Finding:** the majority of near-zero correlations (`13/20` signed, `15/20` `|r|`) involve at least one leg trading below the 25th percentile of median daily turnover, indicating stale-price / low-liquidity artifacts rather than reliable diversification hedges.

---

## 6. Capacity

`generated_from_run`: `UNKNOWN locally` (`data/derived/capacity-universe.json` is absent from local `data/derived/`; consolidated from a prior run).

Equal-weight portfolio sizing rule: largest integer `k` such that every included name satisfies `max_position_at_5pct_adv >= target_portfolio_size_rs / k` (`data/derived/capacity-universe.json → portfolios[].sizing_rule`). ENB is recomputed on the balanced-panel common date intersection of **only** each liquid subset.

| Tier | Names kept | Equal-weight slot (Rs) | Binding name (`5% ADV`) | `n_obs` common (`range`) | Achievable ENB | ENB retained vs 47.6264 | Eigenvalue validity | p10 stress pass / fail (fail %) | Sector HHI |
|---|---:|---:|---|---:|---:|---:|---|---:|---:|
| **Rs 1M** | 219 | 4,566.21 | `SHLB` (9,494.42) | 444 (`2024-01-01..2026-07-09`) | **47.6264** | 100.00% | PSD, full rank (`0` neg, min `0.029199`) | 214 / 5 (**2.28%**) | 0.2079 |
| **Rs 5M** | 213 | 23,474.18 | `DLBS` (23,547.66) | 447 (`2024-01-01..2026-07-09`) | **46.2602** | 97.13% | PSD, full rank (`0` neg, min `0.029889`) | 176 / 37 (**17.37%**) | 0.2084 |
| **Rs 20M** | 148 | 135,135.14 | `BNHC` (139,733.20) | 570 (`2024-01-01..2026-07-09`) | **36.7934** | 77.25% | PSD, full rank (`0` neg, min `0.070426`) | 88 / 60 (**40.54%**) | 0.2209 |

Source fields (all in `data/derived/capacity-universe.json → portfolios[]`): `.target_label`, `.eligible_names_count`, `.equal_weight_slot_rs`, `.binding_name`, `.binding_max_position_at_5pct_adv_rs`, `.balanced_panel_enb.n_obs_common`, `.first_common_date`, `.last_common_date`, `.achievable_enb`, `.pct_of_full_universe_enb_retained`, `.balanced_panel_enb.eigenvalue_validity.is_psd`, `.is_full_rank`, `.negative_eigenvalues_count`, `.min_eigenvalue`, `.p10_worst_day_stress_pass_count`, `.p10_worst_day_stress_fail_count`, `.sector_composition.sector_hhi`. *(p10 failure percentages are `fail / names_kept` from those exact counts.)*

### Exit Time Distribution (`days_to_liquidate_500k = 500000 / (0.05 * median_daily_turnover)`)
| Stat | Days | Source File & Field |
|---|---:|---|
| min | 0.12 | `data/derived/capacity-universe.json → universe_summary.days_to_liquidate_500k_distribution.min` |
| p50 | **2.13** | `data/derived/capacity-universe.json → universe_summary.days_to_liquidate_500k_distribution.p50` |
| p90 | **10.55** | `data/derived/capacity-universe.json → universe_summary.days_to_liquidate_500k_distribution.p90` |
| max | **52.66** | `data/derived/capacity-universe.json → universe_summary.days_to_liquidate_500k_distribution.max` |

### Sector Composition Shift at Rs 20M
- The Rs 20M subset does **not** collapse into Commercial Banks (`19/19` kept, `12.84%` share vs `8.68%` at Rs 1M; `capacity-universe.json → portfolios[].sector_composition.breakdown[]`).
- Instead, **Hydro Power** expands from `37.44%` (`82/82`) to **`41.89%`** (`62/82`), while **Microfinance** drops from `46` (`21.00%` at Rs 1M) to `40` (`18.78%`, all `6` exclusions at Rs 5M) and **`10` (`6.76%`, only `21.74%` kept)** at Rs 20M (`capacity-universe.json → portfolios[].sector_composition.breakdown[]`).

---

## 7. The Margin Interaction *(Measured Inference — NOT a Verified Rule)*

`generated_from_run`: `UNKNOWN locally` (`data/derived/capacity-universe.json` is absent from local `data/derived/`; consolidated from a prior run).

**Measured inference (not a verified broker/SEBON rule):** forced liquidation of leveraged positions into thin names is self-adverse.

Measured inputs supporting this inference:
- At median daily turnover, exiting a single `Rs 500,000` position at 5% ADV takes `2.13` days at p50, `10.55` days at p90, and up to `52.66` days (`SHLB`) (`capacity-universe.json → universe_summary.days_to_liquidate_500k_distribution`, `.equities[218]`).
- Under p10 worst-decile daily turnover, `37/213` names (`17.37%`) at Rs 5M and `60/148` names (`40.54%`) at Rs 20M breach the 5% ADV slot cap (`capacity-universe.json → portfolios[].p10_worst_day_stress_fail_count`).
- The median `p10_daily_turnover` across the 219 universe (`Rs 1,861,357.80`) is less than 40% of the median `median_daily_turnover` (`Rs 4,704,068.10`), tightening exit capacity precisely during low-turnover or stressed sessions (`capacity-universe.json → universe_summary.p10_daily_turnover_median_across_universe`, `.median_daily_turnover_distribution.p50`).
- **Status:** inference from liquidity/capacity measurements only; exact broker margin-call triggers, haircut schedules, and forced-sell timing rules are **OPEN** (not measured in `data/derived/*.json`).

---

## 8. OPEN

`generated_from_run`: `2026-12-29T13:52:10.945Z` (status reviewed against local `data/derived/price-adjusted-notices.json` `TRIAL-0010` and `data/derived/adjustment-determination.json` `2026-12-29T11:01:25.256Z`; prior panel/correlation/capacity JSONs absent locally).

All items below are unverified or not yet archived in `data/derived/*.json`:

1. **OPEN — Floorsheet archive (Kaggle, ~12 yr, covering the 2021 tick-size break):** not ingested into `data/derived/*.json`; tick-size regime effects and trade-level microstructure remain unmeasured.
2. **OPEN — Macro series (PDF extraction):** NRB/macro time series have not yet been extracted or joined against equity returns.
3. **OPEN — Order-book depth:** **forward-only, never retroactive**; cannot be reconstructed from EOD candle or `data/prices/*.json` snapshots, so realized market impact beyond turnover proxies is unmeasured.
4. **OPEN — Dormancy session-continuity check (Rule 12(4)):** `longest_zero_volume_run` counts consecutive **recorded** bars only (`max = 6`, `0` symbols `>= 15`; `equity-panel-stats.json → aggregates.count_longest_zero_volume_run_gte_15`, `notes[]`). Verifying 15 consecutive zero-trade **exchange sessions** requires joining against the official trading calendar and remains **OPEN**.
5. **OPEN — 6 master equities missing daily history files:** `ACCL`, `AELTD`, `APXHL`, `ARPCL`, `BAGL`, `BIML` (all `status: "active"`; `equity-panel-stats.json → equities_in_master_missing_daily_file[]`).
6. **OPEN — Corporate-action adjustment:** ShareHub `isAdjust` is non-functional (`UNADJUSTED` prices only; `correlation-matrix.json → warning_corporate_actions`). Unadjusted bonus/rights/dividend events distort close-to-close log returns.
7. **OPEN — Exact IPO / listing dates for the 27 active-empty equities** (`equity-panel-stats.json → active_empty_equities[]`) and **broker/regulatory margin forced-liquidation rules** referenced in Section 7.
8. **OPEN — Longer post-`2026-07-23` sample:** current post-break window (`max_n_obs = 95 < 219`; Section 4) is too short for a full-rank correlation matrix; re-evaluate only once `n_obs > universe_size`.

---

## 9. Exchange Price-Adjusted Notices (`TRIAL-0008`, `TRIAL-0009`, `TRIAL-0010`)

`generated_from_run`: `2026-12-29T13:52:10.945Z` (`data/derived/price-adjusted-notices.json`, `schema_version: "1.2"`, `TRIAL-0010`; `MARGINAL` cross-reference from `data/derived/adjustment-determination.json`, `generated_at: "2026-12-29T11:01:25.256Z"`, `schema_version: "1.6"`, `TRIAL-0007`).

> **Vintage note (`511 / 171` vs `515 / 175`):** The table below preserves the **`511 / 171`** counts (`matched_notice_count: 511`, `BONUS: 171`, `source_calendar_entry_count: 14,612`) from the **`TRIAL-0010` vintage** (`tool72826/nepse-data@e0b6f44`, `generated_at: "2026-12-29T13:56:54.476Z"`). The current archive file (`tool72826/nepse-data@0b62cef`, `generated_at: "2026-12-29T18:59:20.357Z"`, `source_calendar_entry_count: 14,624`, `price_file_count: 144`) holds **`515 / 175`** (`matched_notice_count: 515`, `BONUS: 175`, `RIGHTS: 16`). Both vintages are retained here rather than silently replacing `511 / 171`. (`TRIAL-0011` ex-date timing test ran against the `0b62cef` `515 / 175` vintage; results are recorded in `docs/TRIALS.jsonl`, and no ex-date rule has been written into any config.)

Source: `data/derived/price-adjusted-notices.json` (generated read-only by `scripts/parse-price-adjusted.ts` from `data/calendar/corporate-actions.json`; registered and recorded as `TRIAL-0008`, `TRIAL-0009`, and `TRIAL-0010` in `docs/TRIALS.jsonl`). No adjustment formula has been written into any config, and no ledger row has been rewritten.

- **Evidence tier:** **`SOURCE_CONFIRMED`** — verbatim NEPSE exchange notice text mirrored via ShareHub (`https://sharehubnepal.com/data/api/v1/announcement`), **NOT** the official `nepalstock.com` host. Do **not** upgrade this tier without official-host verification (`price-adjusted-notices.json → evidence_tier`).

| Finding | Result | Status / Verdict | Source Field (`price-adjusted-notices.json`) |
|---|---|---|---|
| **Bonus adjustment formula** | `round(previous_close_rs / (1 + bonus_pct / 100), 2)` matches `adjusted_price_rs` within `Rs 0.01` for **`171 / 171`** (`100.00%`, `0` non-exact) | **CONFIRMED** (`SOURCE_CONFIRMED`, ShareHub mirror — NOT official host) | `bonus_formula_test.n_parsed`, `.n_exact`, `.n_non_exact` |
| **Rights subscription & ratio direction** | `sub = (adjusted_price_rs * (1 + R) - previous_close_rs) / R`: **FORWARD** (`R = rights_pct / 100`) yields **`16 / 16`** within `Rs 1` of **`Rs 100`** (`min 99.988`, `median 100`, `max 100.01`). **REVERSE** (`R = 100 / rights_pct`) is **refuted** by impossible negative values (`min -113.3635`, `median 141.9625`, `max 369.0547`; only `5/16` within `Rs 1` of `Rs 100`). | **CONFIRMED** (`Rs 100`, FORWARD direction) | `rights_subscription_solve.clustering_direction`, `.forward_R_rights_pct_over_100`, `.reverse_R_100_over_rights_pct` |
| **Mutual fund cash dividend** | All `17 / 17` `CASH_ONLY` notices are mutual funds (`GIBF1`, `H8020`, `LUK`, `SFMF`, `NICGF`, `NMB50`, `NMBHF1`, `SAEF`, `PSF`, `KEF`, `NICBF`, `SIGS2`): cash **subtracted** (`adjusted_equals_prev: 0`, `adjusted_lower_than_prev: 17`), implied face value **`Rs 10`** (`min = p25 = median = p75 = max = 10`, `17 / 17`). | **CONFIRMED** (`SOURCE_CONFIRMED`, mutual funds only) | `cash_only_reference_test.n_parsed`, `.adjusted_equals_prev_count`, `.adjusted_lower_than_prev_count`, `.implied_face_value_summary` |
| **Equity cash dividend treatment (`TRIAL-0009`, `TRIAL-0010`)** | Joining all `171` parsed `BONUS` notices to `corporate-actions.json` `dividend_announcement` (`147` `nearest_120d_prior`, `24` unmatched, `12` missing ledger pct, `4` excluded bonus mismatch): Group A (`cash == 0` control) `n=3` (`3/3` both); Group B (`is_tax_cover`, uninformative) `n=83` (`83/83` bonus-only, `0/83` bonus+cash); **Group C (decisive, `cash > 0 && !is_tax_cover`) `n=45` (`42` with `cash > 1%`): `45 / 45` fit bonus-only, `0 / 45` fit bonus+cash.** Discrimination margin vs `Rs 0.01` tolerance: `bonus_only_abs_diff_rs` is `0.00` on every row (`min=p25=median=p75=max=0`); `bonus_cash_abs_diff_rs` across all `45` has `min Rs 0.03` (`3×`, `NHDL 2022-12-23`, `cash=0.0263%`), `p25 Rs 4.33` (`433×`), `median Rs 6.02` (`602×`), `p75 Rs 9.53` (`953×`), `max Rs 25.32` (`2532×`) — for `cash > 1%` (`n=42`), `min Rs 1.18` (`118×`, `NICA 2023-10-02`), and `SANIMA` (`cash=0.98%`) sits at `Rs 0.89` (`89×`, ~`90×` tolerance). | **CONFIRMED bonus-only** (cash **NOT** subtracted; `SOURCE_CONFIRMED`, ShareHub mirror — NOT official host) | `bonus_ledger_cash_test.groups`, `.group_C_discrimination_margin`, `.verdict` |
| **Notice coverage & truncation** | **`205 / 511`** parsed with Rs values (`40.12%`): `BONUS: 171`, `RIGHTS: 16`, `CASH_ONLY: 17`, `UNSPECIFIED_PCT: 1` (`ALICL` `2022-09-18`), `UNPARSED_NO_RS: 306`. Per-year parsed/total: `2022`: `31/80`, `2023`: `77/127`, `2024`: `35/102`, **`2025`: `2/120` (`1.7%`)**, `2026`: `60/82`. | **Upstream truncation** (all `306 / 306` truncated at exactly `1000` chars; `0 / 306` carry `attachment_url`) | `matched_notice_count`, `counts_by_kind`, `date_span_all_matched`, `date_span_parsed_with_rs` |

- **Truncation probe (read-only, 1 announcement page re-fetched fresh):** `https://sharehubnepal.com/data/api/v1/announcement?Page=19&Size=100` for `UAIL` (`2026-02-26`, `Price Adjusted - United Ajod Insurance Limited (UAIL)`) returned HTTP `200`, `details.length === 1000`, byte-for-byte **identical** to the stored truncated copy (`attachmentUrl: null`). All `306 / 306` `UNPARSED_NO_RS` entries sit at exactly `1000` characters with `0 / 306` `attachment_url` values, so neither a re-crawl nor ShareHub `attachment_url` PDFs recover them.

### Match-Ambiguity Audit (`TRIAL-0010`)

- **All `147` `nearest_120d_prior` matches** — candidate `dividend_announcement` count inside the `120`-day prior window (`bonus_ledger_cash_test.match_ambiguity.all_nearest_120d_prior`):
  - Histogram: `1`: **`78`**, `2`: **`62`**, `3`: **`6`**, `5`: **`1`** → **`78` unambiguous**, **`69` with `>= 2` raw entries**.
  - Crucially, **only `1 / 147`** (`MANDU`, `2026-08-20`, already in `EXCLUDED_BONUS_MISMATCH`) has `>= 2` candidates carrying non-null `bonus_pct`/`cash_pct`; the other `68` contain blank (`null`) secondary announcement rows.
- **Group C (`n=45`) ambiguity split** (`bonus_ledger_cash_test.match_ambiguity.group_C_genuine_cash_decisive`):
  - **`n_unambiguous = 21`** (`count === 1`): **`21 / 21` fit bonus-only**, **`0 / 21` fit bonus+cash** → verdict **`CONFIRMED_BONUS_ONLY_INDEPENDENT_OF_MATCH_AMBIGUITY`** (`n >= 10`).
  - **`n_ambiguous = 24`** (`count >= 2`, **`0 / 24`** have a second non-null `bonus_pct`/`cash_pct` candidate): **`24 / 24` fit bonus-only**, **`0 / 24` fit bonus+cash**.

### Ledger-Defect Taxonomy (`TRIAL-0010`)

Read-only classification; **`data/calendar/corporate-actions.json` is never rewritten** (`ledger_rewritten: false`). Programmatic `SWAPPED_FIELDS` scan across all **`147`** matched rows (`|ledger_bonus + ledger_cash - ledger_total| <= 1e-4` AND `|notice_bonus - ledger_cash| <= 1e-6` AND `|ledger_bonus - ledger_cash| > 1e-6`) detected **`1 / 147`** (`SAMAJ`, `2023-08-04`).

| Defect Class | Symbol | Date (Notice / Book Closure) | Ledger Values | Notice / Price-Side Evidence | Source |
|---|---|---|---|---|---|
| **`MISSING_BONUS`** | `MANDU` | `2026-08-20` / `2026-08-21` | `bonus=0%`, `cash=12%`, `total=12%` (`FY 2082/2083`) | Notice states `10%` Bonus shares (`Rs.840 → Rs.763.64`); price-side `HIGH` conf (`ratio=1.09999476`, `implied_k=10`, `diff=0.000005`). | `price-adjusted-notices.json` + `adjustment-determination.json` |
| **`MARGINAL`** | `GBIME` | `—` / `2026-09-21` | `bonus=4%`, `cash=6%` (`FY 2082/2083`) | Price-side `LOW` conf (`diff=0.000457` vs `0.0005` tol, `implied_k=1`) on duplicate snapshot row (`2026-09-21`); next session matches exact `4%` bonus (`250.87` vs `250.8654`). | `adjustment-determination.json → ledger_defect_detector` |
| **`SWAPPED_FIELDS`** | `SAMAJ` | `2023-08-04` | `bonus=0.75%`, `cash=14.25%`, `total=15%` (`FY 2078/2079`) | Programmatic hit (`1/147`): `0.75 + 14.25 = 15`, notice states `14.25%` Bonus shares (`Rs.74.9 → Rs.65.56`), matching `ledger_cash_pct`. | `price-adjusted-notices.json → ledger_defect_taxonomy` |
| **`REVISED_BONUS`** | `ACLBSL` | `2022-03-30` | `bonus=21%`, `cash=0%`, `total=21%` (`FY 2077/2078`) | Notice adjusts on `19.6206318%` Bonus shares (`Rs.1,336 → Rs.1,116.86`). | `price-adjusted-notices.json → ledger_defect_taxonomy` |

- *Separately excluded precision difference (not one of the four named defects):* `SMFDB` (`2023-06-04`, FY `2078/2079`, ledger `bonus=13.5628%` vs notice `13.562753%`, `abs_bonus_diff=0.000047`).

---

## 10. `TRIAL-0018` — `T-0003` Broker-Breadth Re-run (`REJECTED`)

`generated_from_run`: `2026-12-31T14:46:30.000Z` (pre-registered in `docs/TRIALS.jsonl` line 37; result appended at line 38; vintage logged in `docs/TRIALS_VINTAGE.jsonl` line 18; executed read-only on `tool72826/nepse-data@1a338f5ddc5c9e6b216a6756b41f3e2349e534ca`).

- **Hypothesis (verbatim from `db/engine/trials.jsonl`, `T-0003`):** *"Floorsheet broker-breadth imbalance predicts next-day returns: symbols in the top quartile by (distinctBuyers - distinctSellers) / (distinctBuyers + distinctSellers) outperform the traded universe next session under CPCV, with corrected DSR >= 0.95."*
- **Sample & design:** `219`-symbol panel (`equity-panel-stats.json`, `bar_count >= 750`); `99` Tier 1 floorsheet files (`>= 50` required); `82` dates had valid post-`2026-07-23` `viking303` `Close` (`17` excluded: `3` pre-break `07-20..07-22`, `2` ShareHub null-`Close` `12-22`/`12-29`, `12` absent from `data/prices/`); **`n = 81`** next-session pairs (`2026-07-23 -> 2026-07-26` through `2026-12-18 -> 2026-12-23`, `17,507` symbol-days, avg `216.1`/day); `42` bonus `book_closure` events (`30` `BC+0` hits, `27` `BC+1` hits); bonus-only adjustment (`cash` **NOT** subtracted); `Close` never aliased to `LTP`.
- **Verdict:** **`REJECTED`**. Per-obs `SR = -0.4548` (`foldMeanSr = -0.4364`), `PSR(vs 0) = 0.0000`, `E[max SR | N=18] = 0.1653`, **`DSR = 0.0000`** at both **`N = 18`** and **`N = 22`** (`E[max SR | N=22] = 0.1732`).
- **Interpretation (critical):** Rejection means **no positive edge survives selection** — it does **NOT** mean the mean is indistinguishable from zero (`t = -0.4548 * sqrt(81) = -4.0932`, **`t = -4.09`**). All four specifications are negative before transaction costs.

| Specification | `n` | Mean excess (bps/session) | Per-obs `SR` | `DSR (N=18)` | `DSR (N=22)` |
|---|---:|---:|---:|---:|---:|
| **Primary: `BC+0` bonus-only (`topQ − universe`)** | 81 | −12.60 (topQ −16.86 vs univ −4.26, std 27.70) | **−0.4548** | **0.0000** | **0.0000** |
| Sensitivity: `BC+1` bonus-only (`topQ − universe`) | 81 | −13.55 | **−0.4652** | **0.0000** | **0.0000** |
| Sensitivity: Unadjusted (`topQ − universe`) | 81 | −13.70 | **−0.4662** | **0.0000** | **0.0000** |
| Diagnostic: `BC+0` bonus-only (`topQ − botQ`) | 81 | −25.10 | **−0.5251** | **0.0000** | — |

- Primary distribution: skew `-1.1544`, raw kurtosis `4.1147`; CPCV (`G=6, T=2, purge=5, embargo=5, 15 folds`); un-winsorized max `|single return| = 0.2585`.
- Note: `2026-10-16..2026-12-14` audited local `fs_*.json` counts were shorter than Viking on `15/15` overlapping dates (Section 11).

---

## 11. Floorsheet `710,757` Correction — **`INCOMPLETE_LOCAL_SCRAPE`**

Cross-source row-count comparison of `db/engine/audit/floorsheet-audit.json` (`16` days, `2026-10-16..2026-12-14`, total **`710,757`** rows) against `viking303/nepse-data` (`data/floorsheet/*.json`, `tool72826/nepse-data@1a338f5ddc5c`).

- **Classification:** **`710,757` is `INCOMPLETE_LOCAL_SCRAPE`**. On **`15 / 15`** overlapping dates the audited local scrape is **short** (`AUDITED_SHORT`), missing **`17,084`** total rows (`min +78`, `median +133`, `max +14,326`). One date (`2026-12-02`, `47,807` audited rows) is absent from Viking (**`MISSING_IN_VIKING`**, marked `UNEXPLAINED` in `coverage.json`).
- **Note:** Original `db/engine/audit/floorsheet-audit.md` displayed `15` table rows (omitting the `2026-12-14` line item `36,244` present in `floorsheet-audit.json`). All `16` dates are shown below.
- **Additional local cache hole (`server/cache/fs_2026-12-23.json`):** `2,975` local rows vs `42,322` Viking rows (**`+39,347`** short). Backfilled append-only locally on `2026-12-31` (`source: "server_cache_local"` for `2,975` original rows preserving `time`, `source: "viking303_nepse_data"` for `39,347` appended rows with `time: null`, total `42,322`, `0` duplicate `tradeId`). For `2026-10-30`, raw old rows (`59,706` in historical audit summary) were absent from local `server/cache/`, so local `server/cache/fs_2026-10-30.json` was populated from Viking (`74,032` rows, all `source: "viking303_nepse_data"`, `time: null`).

| Date | Audited `fs_*.json` | Viking `row_count` | Delta (`Viking − Audited`) | Status |
|---|---:|---:|---:|---|
| `2026-10-16` | 39,064 | 39,269 | +205 | `AUDITED_SHORT` |
| `2026-10-26` | 38,618 | 38,751 | +133 | `AUDITED_SHORT` |
| `2026-10-27` | 52,869 | 53,006 | +137 | `AUDITED_SHORT` |
| `2026-10-28` | 63,427 | 63,732 | +305 | `AUDITED_SHORT` |
| `2026-10-29` | 68,681 | 69,587 | +906 | `AUDITED_SHORT` |
| **`2026-10-30`** | **59,706** | **74,032** | **+14,326** | `AUDITED_SHORT` |
| `2026-12-01` | 44,690 | 44,818 | +128 | `AUDITED_SHORT` |
| **`2026-12-02`** | **47,807** | **null** | **null** | **`MISSING_IN_VIKING`** |
| `2026-12-03` | 35,643 | 35,853 | +210 | `AUDITED_SHORT` |
| `2026-12-04` | 39,738 | 39,902 | +164 | `AUDITED_SHORT` |
| `2026-12-07` | 41,141 | 41,240 | +99 | `AUDITED_SHORT` |
| `2026-12-08` | 40,235 | 40,313 | +78 | `AUDITED_SHORT` |
| `2026-12-09` | 33,889 | 33,975 | +86 | `AUDITED_SHORT` |
| `2026-12-10` | 37,056 | 37,147 | +91 | `AUDITED_SHORT` |
| `2026-12-11` | 31,949 | 32,081 | +132 | `AUDITED_SHORT` |
| `2026-12-14` | 36,244 | 36,328 | +84 | `AUDITED_SHORT` |
| **15-date overlap sum** | **662,950** | **680,034** | **+17,084** | **15/15 `AUDITED_SHORT`** |
| **16-date audited total** | **710,757** | — | — | **`INCOMPLETE_LOCAL_SCRAPE`** |

---

## 12. Fundamentals Availability — **MNAR Finding** (`data/fundamentals/quarterly.json`)

Read-only inventory of `tool72826/nepse-data/main/data/fundamentals/quarterly.json` (`7,515` rows = `7,437` unique `(symbol|fiscal_year|quarter)` keys + `78` revisions; `close` and `pe_ratio` flagged `LOOKAHEAD_UNSAFE`). `073/074..078/079` are **`100%` blank** for `published_date`.

- **Finding (MNAR — Missing Not At Random):** Filing-date missingness is strongly non-random across sectors. **Cross-sector fundamentals screens are confounded by filing behaviour.** In `081/082` (`632 / 979` blank = `64.56%`, vs `080/081` `328 / 913` = `35.93%`), `BANKING` is `17.11%` blank while `HYDRO` is `82.60%`, `LIFEINSU` `88.24%`, and `NONLIFEINSU` `95.92%`.
- **`79` all-blank symbols in `081/082` (out of `253`):** **`HYDRO`: `47`**, `NONLIFEINSU`: `11`, `LIFEINSU`: `10`, `HOTELS`: `3`, `MANUFACTURE`: `2`, `OTHERS`: `2`, `FINANCE`: `1`, `INVESTMENT`: `1`, `MICROFINANCE`: `1`, `TRDIND`: `1` (`155` partially blank, `19` zero blank).
- **`DERIVED_BOUND` rule (`scripts/analyze-fundamentals-availability.ts`):** per-sector observed **MAX** when `n >= 50`; global observed MAX (**`169`** days) flagged **`LOW_CONFIDENCE`** when `n < 50`. **MAX bounds ONLY the observed sample** of rows with non-blank `published_date`. Note: `HOTELS` (`n=62`) and `LIFEINSU` (`n=54`) have `n >= 50`; only `NONLIFEINSU` (`n=44`), `OTHERS` (`n=48`), and `TRDIND` (`n=6`) have `n < 50`.
- **`SUSPECT_MIN_LAG`:** `KSBBL 081/082 q4` (`2025-07-16 → 2025-07-18`, **`lag = 2d`**) flagged without alteration. `0` negative lags across all `2,291` dated rows.

| Sector | All-row blank / total (`%`) | `081/082` blank / total (`%`) | Dated `n` | Obs `max` (d) | `DERIVED_BOUND` (d) | Confidence |
|---|---:|---:|---:|---:|---:|---|
| `BANKING` | 694 / 953 (72.82%) | 13 / 76 (17.11%) | 259 | 31 | **31** | `OBSERVED_SECTOR_MAX` |
| `DEVBANK` | 489 / 658 (74.32%) | 35 / 61 (57.38%) | 169 | 31 | **31** | `OBSERVED_SECTOR_MAX` |
| `FINANCE` | 455 / 613 (74.23%) | 35 / 60 (58.33%) | 158 | 31 | **31** | `OBSERVED_SECTOR_MAX` |
| `MICROFINANCE` | 1,573 / 2,198 (71.57%) | 87 / 208 (41.83%) | 625 | 56 | **56** | `OBSERVED_SECTOR_MAX` |
| `HOTELS` | 109 / 171 (63.74%) | 20 / 24 (83.33%) | 62 | 118 | **118** | `OBSERVED_SECTOR_MAX` |
| `HYDRO` | 1,403 / 2,086 (67.26%) | 299 / 362 (82.60%) | 683 | 169 | **169** | `OBSERVED_SECTOR_MAX` |
| `INVESTMENT` | 109 / 181 (60.22%) | 17 / 28 (60.71%) | 72 | 35 | **35** | `OBSERVED_SECTOR_MAX` |
| `LIFEINSU` | 90 / 144 (62.50%) | 45 / 51 (88.24%) | 54 | 36 | **36** | `OBSERVED_SECTOR_MAX` |
| `MANUFACTURE` | 130 / 241 (53.94%) | 16 / 35 (45.71%) | 111 | 120 | **120** | `OBSERVED_SECTOR_MAX` |
| `NONLIFEINSU` | 94 / 138 (68.12%) | 47 / 49 (95.92%) | 44 | 34 | **169** | `LOW_CONFIDENCE` (`n<50`) |
| `OTHERS` | 65 / 113 (57.52%) | 15 / 22 (68.18%) | 48 | 56 | **169** | `LOW_CONFIDENCE` (`n<50`) |
| `TRDIND` | 13 / 19 (68.42%) | 3 / 3 (100.00%) | 6 | 47 | **169** | `LOW_CONFIDENCE` (`n<50`) |

- **BFI-only eligible subset (`219` universe, `bar_count >= 750`, no hypothesis yet):** **`95`** BFIs (`MICROFINANCE`: `46`, `BANKING`: `19`, `FINANCE`: `15`, `DEVBANK`: `15`); **`93 / 95`** have `>= 8` distinct quarters **with** non-blank `published_date` (`BANKING`: `19/19`, `FINANCE`: `15/15`, `MICROFINANCE`: `45/46`, `DEVBANK`: `14/15`; excluded: `JSLBB` `7`, `MLBL` `7`). Median availability lag across those `93` eligible BFIs (`n = 1,114` dated rows): **`20` days** (min `2`, max `56`).

---

## 13. `TRIAL-0019` — BFI Post-Filing YoY `net_profit` Growth Drift: **`UNDERPOWERED`**

Executed read-only via `scripts/run-trial-0019.ts` against `tool72826/nepse-data@4ebe159af3b9` (`data/prices/` = `143` clean files, `_stale/` = `3` tombstones; `1,153` valid-close sessions `2021-12-27..2026-12-23`; post-cutoff `2026-12-29` and `2026-12-31` ShareHub files had `182` `null`-close BFI rows and were skipped — `Close` never aliased to `LTP`). Recorded in `docs/TRIALS.jsonl` lines 39–43.

- **Verdict: `UNDERPOWERED`** (power limit, **NOT** evidence of no effect). Every `(fiscal_year, quarter)`-cluster 95% CI spans zero across all arms, benchmarks, timings (`BC+0`/`BC+1`), winsorization modes, and `NICA`-excluded sensitivity.
- **Statistical power limit:**
  - `15` strict-PIT quarter-clusters (`079/080 q2` warmup; `16` retrospective diagnostic), between-cluster sample SD = **`256.9 bps`** (`0.02569`).
  - Exact two-sided **`α=0.05`, `80%` power** to detect a `100 bps` effect requires **`52` quarters** (normal approx: `ceil(((1.96 + 0.84) × 256.9 / 100)^2) = 52`). Reaching a 95% CI half-width `<= 100 bps` (`~50%` power) requires `~28` quarters (`~30` quarters with small-sample `t` adjustment).
- **Round-trip fee hurdle reconciliation (`NPR 100,000`, `src/utils/nepseCostModel.ts#computeNepseCostBreakdown`; `dp_charged_on_buy: false` — no D-02 regression):**
  - Active post-`2024-05-14` schedule (`0.33%` brokerage): **`NPR 715.00` = `71.50 bps`** (`BUY`: `330 + 15 + 0 = 345`; `SELL`: `330 + 15 + 25 = 370`). `136 / 241` trades.
  - Straddling `2024-05-14`: **`NPR 755.00` = `75.50 bps`** (`BUY`: `370 + 15 + 0 = 385`; `SELL`: `330 + 15 + 25 = 370`). `30 / 241` trades.
  - Pre-`2024-05-14` schedule (`0.37%` brokerage): **`NPR 795.00` = `79.50 bps`** (`BUY`: `370 + 15 + 0 = 385`; `SELL`: `370 + 15 + 25 = 410`). `75 / 241` trades.
  - Effective-dated blend: `(136×715 + 30×755 + 75×795) / 241 = NPR 744.88` (**`74.49 bps`**, explaining the `+29.88 NPR` / `+2.99 bps` delta vs `71.50 bps`).
  - **Every cluster-mean arm fails the `71.5 bps` round-trip hurdle** (and the `74.49 bps` effective-dated blend). Note on **pooled event mean** (which overweights large filing dates): two sub-diagnostics exceed `71.5 bps` (`MF` raw `BC+0` pooled = `+73.53 bps`; `BDF` retro `BC+0` pooled = `+146.13 bps`).
- **Estimator disclosure:** Line 42 reported the **equal-weighted cluster mean-of-means** (NOT pooled event mean), which explains `-24.31 bps` (`K=15` quarters) vs `+6.12 bps` (`K=114` dates) on the same `241` events. Both are reported below.
- **Exclusive exclusion reconciliation:**
  - `prior > 0`: **`959 - 7 = 952`** (`MISSING_ENTRY_CLOSE`: `GBIME 079/080 q2`, `PFL 082/083 q4`, `CYCL 079/080 q3`, `SHLB 082/083 q3`; `MISSING_EXIT_CLOSE`: `FOWAD 080/081 q1`, `CYCL 079/080 q2`; `MID_HOLD_DELISTING`: `WNLB 082/083 q4`).
  - `prior < 0`: **`126 - 2 = 124`** (`SLBSL 080/081 q2` `MISSING_EXIT_CLOSE`, `SLBSL 080/081 q3` `MISSING_ENTRY_CLOSE`).
  - `missing_nepse_pair = 5` is **non-excluding** for the primary `EW 93-BFI` benchmark (`4` in `prior > 0`, `1` in `prior < 0`).
- **`NICA` rights proxy (`ASSUMPTION`, not observed ex-date):** `NICA 2026-11-27` (`notice 2026-11-26 + 1`, `R=0.50`) spans `68` benchmark holds (`1` `NICA` own hold). Excluding `NICA` completely from signal and benchmark leaves the primary result unchanged: `n=239`, `(fy,q)` cluster mean `-26.15 bps` (pooled `-10.16 bps`), 95% CI `[-169.62, +117.33] bps`, `SR=-0.1045`, `DSR(N=19)=0.0105`, verdict **`UNDERPOWERED`**.

| Arm (`BC+0`, Strict PIT, Non-Overlapping = Overlapping) | Cluster (`K`) | `n` | Pooled Mean (bps) | Cluster Mean (bps) | 95% CI (bps) | `SR` | `DSR(19)` | `DSR(23)` |
| --- | --- | ---: | ---: | ---: | --- | ---: | ---: | ---: |
| **Primary pooled (winsor) vs EW 93-BFI** | **`(fy,q)` (`15`)** | **241** | **`-7.32`** | **`-24.31`** | **`[-166.57, +117.96]`** | **`-0.0979`** | **`0.0113`** | **`0.0091`** |
| Primary pooled (winsor) vs EW 93-BFI | `pub_date` (`114`) | 241 | `-7.32` | `+6.12` | `[-93.85, +106.09]` | `+0.0114` | `0.0395` | `0.0329` |
| **`NICA` excluded** (winsor) vs EW 92-BFI | `(fy,q)` (`15`) | 239 | `-10.16` | `-26.15` | `[-169.62, +117.33]` | `-0.1045` | `0.0105` | `0.0084` |
| `MICROFINANCE` (winsor) vs EW 93-BFI | `(fy,q)` (`15`) | 121 | `+18.83` | `-2.32` | `[-127.06, +122.42]` | `-0.0107` | `0.0276` | `0.0227` |
| `BANKING+DEVBANK+FINANCE` (winsor) vs EW 93-BFI | `(fy,q)` (`15`) | 120 | `-33.69` | `-44.90` | `[-270.98, +181.18]` | `-0.1138` | `0.0099` | `0.0079` |
| `BC+1` primary (winsor) vs EW 93-BFI | `(fy,q)` (`15`) | 241 | `-6.79` | `-23.44` | `[-165.50, +118.61]` | `-0.0946` | `0.0118` | `0.0095` |
| Raw un-winsorized vs EW 93-BFI | `(fy,q)` (`15`) | 241 | `+27.28` | `+9.88` | `[-143.01, +162.77]` | `+0.0370` | `0.0406` | `0.0338` |
| Winsor vs `NEPSE` price-only index | `(fy,q)` (`15`) | 241 | `+59.44` | `+23.22` | `[-123.03, +169.48]` | `+0.0910` | `0.0639` | `0.0541` |
| Diagnostic retro same-quarter | `(fy,q)` (`16`) | 245 | `+64.29` | `+35.25` | `[-111.67, +182.16]` | `+0.1320` | `0.0835` | `0.0714` |

---

## 14. Market State & Coverage Pyramid (`data/index/NEPSE.json`)

Measured read-only via `scripts/build-market-state.ts` (and a full `981`-file scan of `data/history/daily/*.json` via `raw.githubusercontent.com/tool72826/nepse-data/main`, pending GitHub Actions local-disk run in `derive.yml`). Descriptive only — no hypothesis, no strategy returns. **`A58`** (trading week / `±15%` open-anchored band / circuit notice) and **`A66`** (s.18(1) CGT revival gazette) remain **`PRIMARY_PENDING`**.

- **Index coverage pyramid (`6,653` sessions, `1997-07-20..2026-12-29`, `0` duplicates, `0` null OHLC/vol):**
  - Pre-2020 sessions (`1990s + 2000s + 2010s`): **`5,080` (`76.36%`)**. *(Note: `5,080` is **all pre-2020 sessions**, NOT the flat-OHLC/zero-volume count.)*
  - `flat_ohlc` (`open == high == low == close`): **`4,240` (`63.73%`)** (`1990s`: `529/529`, `2000s`: `2,243/2,243`, `2010s`: `1,468/2,308`, `2020s`: `0/1,573`).
  - `volume_zero` (`volume == 0`): **`4,229` (`63.57%`)** (`1990s`: `529/529`, `2000s`: `2,243/2,243`, `2010s`: `1,457/2,308`, `2020s`: `0/1,573`).
  - Real OHLC + `volume > 0`: **`2,413` (`36.27%`)** (`840` in the 2010s + **`1,573` (`23.64%`)** in the 2020s — every 2020s session carries non-flat OHLC and positive volume).
  - **Quality boundary:** `volume_zero` ends `2016-05-26`; non-zero volume begins **`2016-05-29`** (`2,424` sessions from `2016-05-29` onward: `2,413` real OHLC + `volume > 0`, `11` flat-OHLC with non-zero volume, `0` zero-volume). First non-flat OHLC: `2016-06-06`; last flat OHLC: `2018-11-06`.
  - **Sessions per year `< 150`:** only `1997` (`104` sessions, partial start from `1997-07-20`).
- **2020 calendar gaps (COVID closure, NOT missing data):**
  - `2020-03-22 -> 2020-05-12` (**`51`** calendar days) and `2020-05-13 -> 2020-06-29` (**`47`** calendar days) are the 2020 COVID-19 market closure, not missing data.
- **Macro granularity rule (World Bank = ANNUAL):**
  - `data/macro/worldbank/*.json` observations are **ANNUAL** (`66` years, `1960..2025`, spanning `6,426` session rows by year only). **Never use World Bank series as a daily covariate.** Daily `coverage.macro` counts `data/macro/forex/YYYY-MM-DD.json` only (`1,571 / 6,653` index sessions); `nrb-monthly` index `posted_date` matches `53` index sessions (`65` distinct).
- **`equity_bars` full `981`-file scan (`data/history/daily/*.json` ∪ `143` clean `data/prices/*.json`):**
  - Across all `981` files (`314` non-empty equities + `261` non-empty non-equities + `406` empty files), **`equity_bars` covers `1,152 / 6,653` index sessions** (`+0` above the 6-symbol `--remote` sample: `1,151` from `history/daily` `2021-12-27..2026-12-23` + `2026-12-29` from `data/prices/`).
  - **Three verified date mismatches (all real `SUN_THU` trading days, NOT holidays):** `2024-02-08` (Thu) is in `NEPSE.json` (`close 2096.38`, `vol 3.21B`) + `9` filings + `12` CA entries + forex, but **absent from all `981` `history/daily/` files** (equity history scrape/source gap, index-only in archive). `2024-02-14` (Wed) and `2025-12-02` (Tue) are **present in `history/daily/` with real volume** (`NABIL` `vol 63,187` and `39,306`; `9` and `11` CA entries; forex exists), but **absent from `NEPSE.json`** (index-source gap).
  - `floorsheet`: `99 / 6,653` (`2026-12-31` is after `NEPSE.json` `max_date` `2026-12-29`); `fundamentals_dated`: `254 / 6,653`; `corporate_actions`: `2,179 / 6,653`; `stale_envelope`: `0` inside index sessions (`_stale/` tombstones `2026-12-24`, `2026-12-25`, `2026-12-30` lie outside `NEPSE.json`).
- **VWAP boundary (`A86`, `SECONDARY_VERIFIED`):** `2025-03-20..2025-09-22` inclusive (`2025-09-18` last VWAP trading day; `2025-09-21` test; `2025-09-22` Ghatasthapana; **`2025-09-23` reverted to `LTP`**, exclusive). Aligned across all scripts: `build-market-state.ts`, `determine-adjustment.ts`, `analyze-capacity.ts`, `analyze-correlation.ts`, `backfill.ts`, `fetch-prices.ts`. *(Prior derived JSONs `correlation-robustness.json`, `capacity-universe.json`, and `adjustment-determination.json` still reflect `'2025-09-23'` until GitHub Actions re-runs `derive.yml`; `2025-09-23` is a real trading session in both `NEPSE.json` and `history/daily/`.)*

