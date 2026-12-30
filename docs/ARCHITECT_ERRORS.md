# Architect Errors

**Generated:** 2026-12-30  
Permanent written record of architect errors caught during the MOAT audit and remediation sequence. Errors are numbered, never deleted, and cross-referenced to the trial or check that resolved them.

1. **Cash dividend % applied on face value instead of market price.** Treated cash-% calculations inconsistently against face value (Rs 100) rather than clearly distinguishing price-based vs par-based dividend adjustments.
2. **Anchored on `book_closure` before knowing the ex-date rule.** Assumed `book_closure` could serve as the ex-date anchor prior to measuring empirical `prev_close` adjustment timing (`TRIAL-0011`..`TRIAL-0014`; result remains `SPLIT_UNRESOLVED`: `BC+0 = 22`, `BC+1 = 10` excluding weekend files).
3. **Degenerate hidden-bonus rule.** Proposed a hidden-bonus detection rule that collapsed under real market data / unadjusted price artifacts.
4. **`max_drop` selection bias.** Used `max_drop` as a filter/statistic in a way that introduced selection bias into the event sample.
5. **Two premature "settles RULING 8" claims.** Claimed RULING 8 was settled twice before the underlying empirical checks cleared (`TRIAL-0013` `INCONCLUSIVE`, `TRIAL-0014` `SPLIT_UNRESOLVED`).
6. **Inverted `SBI` / `MAKAR` labels.** Swapped the directional/event labels for `SBI` and `MAKAR` in analysis commentary.
7. **Falsely stated "floorsheet not ingested."** Claimed no floorsheet data existed when `710,757` cached trades (`16` days, `2026-10-16` → `2026-12-14`, audited in `db/engine/audit/floorsheet-audit.md`) already existed locally in `server/cache/fs_*.json` (now `26` `fs_*.json` files present locally).
8. **Stale-snapshot hypothesis — REFUTED by `TRIAL-0012`.** Hypothesized that `NEITHER` timing cases were caused by stale CSV snapshots where row dates differed from file dates. `TRIAL-0012` tested this and refuted it (`NEITHER=3` rows all matched their file dates; `verdict: REFUTED`).
9. **Ordered the ledger edit that broke immutability.** Instructed adding `data_vintage` directly onto existing result lines of `docs/TRIALS.jsonl`, violating append-only immutability. Reversed by restoring lines 1–20 to exact Git blob `04ede3319582759988ddf14df94f6de0acb355ed`, moving vintage metadata to `docs/TRIALS_VINTAGE.jsonl`, and appending an explicit `REVERSED` entry (line 23).
10. **Compared blobs from different turns and wrongly suspected a breach.** Cross-compared blob SHAs from different turn snapshots and falsely suspected an unauthorized edit / governance breach.
11. **Directed worker to read `data/derived/correlation-matrix.json` for the balanced panel.** The PSD balanced-panel correlation summary (`444` common dates, `2024-01-01..2026-07-09`, `mean r = 0.306424`, `0` negative eigenvalues) actually lives in `data/derived/correlation-robustness.json#variant_b_balanced_panel`, while `data/derived/correlation-matrix.json` holds the full-window baseline (`mean r = 0.33849`, `2` negative eigenvalues, non-PSD). **Worker caught this discrepancy; credit recorded.**
