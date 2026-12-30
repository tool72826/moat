# Cost & Tax Schedule Cross-Check Audit (`cost_tax_model.md` vs Repo)

**Work Order:** N1 Item 4 (RULING 18 / AS-0002)  
**Canonical Source:** `src/utils/nepseCostModel.ts`

## Reference Specification (`Docs/cost_tax_model.md`)
- **Brokerage (since `2024-05-14`):** `0.36%` (`≤ 50k`), `0.33%` (`≤ 500k`), `0.31%` (`≤ 2M`), `0.27%` (`≤ 10M`), `0.24%` (`> 10M`), min `Rs 10`.
- **Historical Brokerage (`2021-01-04` – `2024-05-13`):** `0.40%` / `0.37%` / `0.34%` / `0.30%` / `0.27%` (pre-2021: `0.60%`..`0.40%`).
- **SEBON Fee:** `0.015%` (`0.00015`).
- **CDSC DP Fee:** `Rs 25` per side.
- **Individual CGT Windows (Short `<365d` / Long `≥365d`, Institutional `10%`):**
  - `≤ 2026-07-16`: `7.5%` / `5.0%`
  - `2026-07-17` – `2026-09-15` (default; `2026-09-21` alt): `10.0%` / `7.5%`
  - `≥ 2026-09-16` (default; `2026-09-22` alt): `5.0%` / `3.75%`

## Defect List Found & Remediated

| ID | Severity | File & Lines | Defect Found | Remediation |
|---|---|---|---|---|
| `COST-01` | High | `server/data/nepseHistoricalSeed.ts:338-354` | Merged `2021-01-04..2024-05-13` into `0.36..0.24%` brokerage instead of starting `0.36..0.24%` on `2024-05-14`. | Split `2021-01-04..2024-05-13` (`0.40..0.27%`) from `2024-05-14..2026-07-16` (`0.36..0.24%`) in `nepseCostModel.ts`. |
| `COST-02` | High | `server/data/nepseHistoricalSeed.ts:356-390, 558` | Used `2026-09-22` exclusively for the `5%/3.75%` CGT revival boundary, ignoring Docs default `2026-09-16`. | Carried both `default_2026_09_16` and `alt_2026_09_22` schedules (`SEED_COST_SCHEDULES` + `SEED_COST_SCHEDULES_ALT_2026_09_22`). |
| `COST-03` | Critical | `src/services/tmsTradeSimulator.ts:192-209` | Hardcoded wrong brokerage slabs (`0.29%` for `2M-10M`, `0.27%` for `>10M`), hardcoded obsolete CGT (`5%`/`7.5%`), and hardcoded SEBON/DP/min fees. | Delegated `computeNepseOrderCharges()` to `computeNepseCostBreakdown()`. |
| `COST-04` | High | `src/services/algorithmicExecutionEngine.ts:57-70` | Hardcoded obsolete pre-2024 brokerage tiers (`0.40..0.27%`) without `Rs 10` minimum floor, plus hardcoded `0.00015` SEBON and `Rs 25` DP. | Delegated `calculateNepseBrokerageCommission()` & `calculateExecutionCosts()` to `computeNepseCostBreakdown()`. |
| `COST-05` | Medium | `server/services/intelligenceCoreEngine.ts:2280-2296` | Called `computeNepseTransactionFee` without `tradeDate` and re-hardcoded `0.36..0.24%`, `10`, `0.00015`, `25` inline. | Replaced duplicate inline logic with `computeNepseCostBreakdown()` using active trade date. |
| `COST-06` | Medium | `src/components/terminal/OneClickTradeModal.tsx:620-631` | Hardcoded CGT display string `({cgtHorizon === 'LONG_TERM' ? '5%' : '7.5%'})` and SEBON string `0.015%`. | Bound rendered rates dynamically to `charges.cgtRatePct` and `charges.sebonFeeRatePct`. |
| `COST-07` | Medium | `server/services/backtestEngine.ts:764-798` | Backtests spanning CGT boundaries ran only one revival boundary without reporting sensitivity across `2026-09-16` vs `2026-09-22`. | `runBacktestServer()` now checks `inspectCgtBoundaryCrossings(startDate, endDate)` and runs both boundary modes, attaching `cgtBoundarySensitivity`. |

## Correction Note (Appended — `TRIAL-0016`, 2026-12-30)
- **Line 10 contradicts the Docs lock:** Line 10 above states `CDSC DP Fee: Rs 25 per side`. That **contradicts** `tool72826/Docs` `research/verified_facts.md` §B.3, which states verbatim: `**DP transaction charge: Rs 25 per scrip per transfer day** (sell side; collected by the depository participant). [B04, B05, B07]`.
- Line 10 is left untouched for audit immutability. `src/utils/nepseCostModel.ts` has been updated to charge `dpFeeNpr: 0` on `BUY` and `sched.dpFeeNpr` (`Rs 25`) on `SELL`.
- **Additional lock alignment noted (`TRIAL-0016`):** `resolveCgtRatePct` now uses `holdingDays > 365` (not `>= 365`) per `Docs` §B.1 (`exactly 365 days is still the short (higher) rate`); `dividendTaxPct` (`5%`) and `closeOutPenaltyPct` (`20%`) added as explicit effective-dated `SECONDARY` fields; `2016-07-16..2021-01-03` broker tiers marked `UNKNOWN` pending lock verification.
