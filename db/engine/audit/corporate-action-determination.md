# Corporate-Action Empirical Determination Audit (RULING 8 & RULING 10)

**Work Order:** N1 Item 5 | **Generated:** 2026-12-15T07:11:55.336Z
**Guard:** Standalone empirical audit artifact. NOT wired to any engine, signal, or backtest path.

## Dataset Scope
- Unadjusted daily LTP cache: `2026-08-03` → `2026-12-15` (82 trading sessions, 486 symbols)
- Cached dividend registry (`lookups_bundle.json`): 549 symbols
- Exchange notices (`macro_regulatory.json`): 55 notices
- Prospector parsed event rows (`db/engine/data/parsed/events`): 0

## (a) Bonus-Share Adjustment Test (`prior_close / reference ≈ 1 + B`)
- **Exchange Price-Adjusted Notices tested:** 14
- **Mean `|prior_close/ref - (1+B)|`:** 0 (max: 0)
- **Mean `|ref - prior_close/(1+B)|`:** Rs 0 (max: Rs 0)
- **Unadjusted LTP cross-checks:** 14/14 notice prior closes match `ltp` cache within Rs 0.10
- **Ledger book-closure ex-day checks (52 bonus events in window):**
  - Raw unadjusted ex-day return: mean **-0.24%**, median **0.36%**
  - Formula-adjusted (`prior/(1+B)`) ex-day residual: mean **8.08%**, median **6.66%**

| Symbol | Notice Date | Bonus % | Prior Close | NEPSE Ref | `prior/ref` | `1 + B` | Implied Ref | Next LTP | Unadj Return % | Ref Return % |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| GVL | 2026-12-14 | 20% | 540 | 450 | 1.2 | 1.2 | 450 | 450 | -16.67% | 0% |
| MLBL | 2026-12-11 | 3.7% | 364.7 | 351.69 | 1.037 | 1.037 | 351.69 | 345.5 | -5.26% | -1.76% |
| BGWT | 2026-12-10 | 12% | 524 | 467.86 | 1.12 | 1.12 | 467.86 | 465 | -11.26% | -0.61% |
| HLBSL | 2026-12-08 | 4.75% | 840 | 801.91 | 1.0475 | 1.0475 | 801.91 | 793 | -5.6% | -1.11% |
| KBSH | 2026-12-08 | 18% | 928 | 786.44 | 1.18 | 1.18 | 786.44 | 786 | -15.3% | -0.06% |
| CBBL | 2026-12-07 | 11.9631% | 991 | 885.11 | 1.1196 | 1.1196 | 885.11 | 881 | -11.1% | -0.46% |
| SARBTM | 2026-12-03 | 6% | 799.9 | 754.62 | 1.06 | 1.06 | 754.62 | 739 | -7.61% | -2.07% |
| SIKLES | 2026-12-03 | 12.706% | 598.1 | 530.67 | 1.1271 | 1.1271 | 530.67 | 536 | -10.38% | 1% |
| SBI | 2026-12-02 | 3.4% | 446 | 431.33 | 1.034 | 1.034 | 431.33 | 435 | -2.47% | 0.85% |
| UMRH | 2026-12-01 | 5% | 511.8 | 487.43 | 1.05 | 1.05 | 487.43 | 496.2 | -3.05% | 1.8% |
| MDB | 2026-12-01 | 5% | 573 | 545.71 | 1.05 | 1.05 | 545.71 | 543 | -5.24% | -0.5% |
| LSL | 2026-11-27 | 5% | 287 | 273.33 | 1.05 | 1.05 | 273.33 | 275 | -4.18% | 0.61% |
| GILB | 2026-11-26 | 6% | 1111 | 1048.11 | 1.06 | 1.06 | 1048.11 | 1015.6 | -8.59% | -3.1% |
| API | 2026-11-23 | 5% | 332 | 316.19 | 1.05 | 1.05 | 316.19 | 323 | -2.71% | 2.15% |

## (b) Rights-Share Adjustment Test (`solve sub`, expect `≈ Rs 100`)
- **Rights Price-Adjusted Notices tested:** 1
- **Conclusion:** CONFIRMED: Solving sub from NICA 50% right shares (prior Rs 325, ref Rs 250) yields sub = Rs 100.00 exact par value; subsequent LTP traded at Rs 257.10 (+2.84% vs ref, vs -20.89% unadjusted).

| Symbol | Notice Date | Rights % (`R`) | Prior Close | NEPSE Ref | Solved `sub` (Rs) | Dev from Rs 100 | Next LTP | Unadj Return % | Ref Return % |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| NICA | 2026-11-26 | 50% (0.5) | 325 | 250 | **100** | 0 | 265.2 | -18.4% | 6.08% |

## (c) Cash-Only Dividend Test — Both Forms Reported (RULING 10)
- **Cash-only book-closure events in LTP window:** 45 (high-yield `>= 3%`: 24)
- **Form A (No price adjustment, `ref = prior_close`):**
  - All cash-only: mean **-1.87%**, median **-1.51%**, MAE **2.91%**, closer on **24/45** events
  - High-yield (`>= 3%`): mean **-2.17%**, closer on **14/24** events
- **Form B (Subtract cash dividend, `ref = prior_close - cashPerShare`):**
  - All cash-only: mean residual **23.96%**, median **1.83%**, MAE **24.82%**, closer on **21/45** events
  - High-yield (`>= 3%`): mean residual **44.73%**, closer on **10/24** events
- **RULING 10 Assessment:** NEPSE does NOT emit Price Adjusted exchange notices for ordinary cash dividends (ref remains prior_close operationally), whereas total-return economic accounting requires crediting cashPerShare on ex-date. Both Form A and Form B error distributions are reported per RULING 10.

| Symbol | Book Closure | Cash % | Cash/Sh (Rs) | Yield % | Prior LTP | Ex LTP | Form A Err % | Form B Err % | Closer |
|---|---|---:|---:|---:|---:|---:|---:|---:|---|
| NMB | 2026-10-08 | 7% | 7 | 2.74% | 255.2 | 254.8 | -0.16% | 2.66% | FORM_A_NO_ADJUST |
| RLEL | 2026-10-09 | 10.53% | 10.53 | 1.45% | 724.9 | 668 | -7.85% | -6.49% | FORM_B_SUBTRACT |
| TAMOR | 2026-09-24 | 5.263% | 5.26 | 0.99% | 534 | 533.8 | -0.04% | 0.96% | FORM_A_NO_ADJUST |
| RMF2 | 2026-09-28 | 6% | 0.6 | 5.83% | 10.29 | 9.85 | -4.28% | 1.65% | FORM_B_SUBTRACT |
| RMF1 | 2026-09-28 | 2.75% | 0.28 | 2.93% | 9.39 | 9.1 | -3.09% | -0.16% | FORM_B_SUBTRACT |
| KBL | 2026-09-16 | 2.1053% | 2.11 | 0.95% | 221.6 | 216.6 | -2.26% | -1.32% | FORM_B_SUBTRACT |
| RSML | 2026-09-30 | 30% | 30 | 1.08% | 2785 | 2738.9 | -1.66% | -0.58% | FORM_B_SUBTRACT |
| C30MF | 2026-09-24 | 5.25% | 0.53 | 5.2% | 10.1 | 9.75 | -3.47% | 1.83% | FORM_B_SUBTRACT |
| GIBF1 | 2026-09-07 | 12% | 1.2 | 11.42% | 10.51 | 11.08 | 5.42% | 19.01% | FORM_A_NO_ADJUST |
| NBF3 | 2026-09-23 | 2.5% | 0.25 | 2.63% | 9.51 | 9.23 | -2.94% | -0.32% | FORM_B_SUBTRACT |
| NBF2 | 2026-09-23 | 3.5% | 0.35 | 3.65% | 9.6 | 9.25 | -3.65% | 0% | FORM_B_SUBTRACT |
| H8020 | 2026-09-03 | 15% | 1.5 | 12.91% | 11.62 | 12 | 3.27% | 18.58% | FORM_A_NO_ADJUST |
| ICFC | 2026-09-01 | 10.5263% | 10.53 | 1.81% | 580.5 | 586 | 0.95% | 2.81% | FORM_A_NO_ADJUST |
| NIFRA | 2026-08-31 | 5.2632% | 5.26 | 2.2% | 239 | 240.1 | 0.46% | 2.72% | FORM_A_NO_ADJUST |
| MNMF1 | 2026-09-09 | 2.2% | 0.22 | 2.41% | 9.13 | 9.05 | -0.88% | 1.57% | FORM_A_NO_ADJUST |

## (d) Ex-Date Timing Verification
- **Exchange notice timing:** 15/15 confirmed on the trading session immediately following the after-close notice
- **Book-closure ledger timing:** 37/52 confirmed on first trading session `>= bookClosureDate`
- **Conclusion:** CONFIRMED on Exchange Notices (15/15): NEPSE publishes Price Adjusted notices after close on the last cum-session and executes the mechanical adjustment on the very next session. CRITICAL DATA QUALITY FINDING: cached lookups_bundle.dividendsBySymbol.bookClosureDate diverges from actual exchange price-adjustment dates by up to ~60 calendar days on several tickers (e.g. KBSH, CBBL, SIKLES), explaining why naive bookClosureDate windows show distorted residuals.

| Symbol | Exchange Notice Date | Ledger `bookClosureDate` | Calendar Offset (days) |
|---|---|---|---:|
| GVL | 2026-12-14 | 2026-12-15 | -1 |
| MLBL | 2026-12-11 | 2026-11-06 | 35 |
| BGWT | 2026-12-10 | 2026-12-11 | -1 |
| HLBSL | 2026-12-08 | 2026-11-02 | 36 |
| KBSH | 2026-12-08 | 2026-10-08 | 61 |
| CBBL | 2026-12-07 | 2026-11-05 | 32 |
| SARBTM | 2026-12-03 | 2026-12-04 | -1 |
| SIKLES | 2026-12-03 | 2026-10-06 | 58 |
| SBI | 2026-12-02 | 2026-11-13 | 19 |
| UMRH | 2026-12-01 | 2026-09-11 | 81 |
| MDB | 2026-12-01 | 2026-09-28 | 64 |
| LSL | 2026-11-27 | 2026-10-29 | 29 |
| GILB | 2026-11-26 | 2026-09-29 | 58 |
| API | 2026-11-23 | 2026-11-05 | 18 |
| NICA | 2026-11-26 | — | — |
