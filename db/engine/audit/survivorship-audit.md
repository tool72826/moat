# Survivorship & Universe Gap Audit

**Work Order:** N1 Item 6 | **Generated:** 2026-12-15T07:13:15.567Z | **Snapshot Date:** 2026-12-15

## Universe Counts
| Source | Count | Notes |
|---|---:|---|
| Active Listed Snapshot (`current_snapshot.json`) | 385 | Live-listed NEPSE equities/MFs/debentures on 2026-12-15 |
| SQLite `security_master` (`ACTIVE`) | 385 | Exact 1:1 with snapshot |
| SQLite `security_master` (`MERGED` + `DELISTED`) | 15 | 13 merged + 2 delisted from `SEED_HISTORICAL_SECURITIES` |
| `lookups_bundle.securityIdBySymbol` | 655 | Historical exchange security-ID registry |
| `lookups_bundle.stockIdToSymbol` | 1 | Historical numeric stock-ID lookup |
| `lookups_bundle.dividendsBySymbol` | 549 | Historical dividend ledger symbols |
| Cached `ltp_2026-08..12` symbols | 486 | 101 traded symbols already absent from active snapshot |
| Historical Union across all sources | 879 | Total unique tickers observed |

## Survivorship Gap Quantification
- **Inactive symbols in `securityIdBySymbol` not in active snapshot:** **288** (655 - 385)
- **Inactive symbols modeled in `SEED_HISTORICAL_SECURITIES` (`security_master`):** **11 / 288 (3.82%)**
- **Unmodeled gap:** **277 symbols** have no delisting/merger record, terminal return, or swap ratio in `security_master`:
  - Promoter share tickers (`*PO`): 0
  - Debenture/bond tickers (`*D8x/B8x`): 42
  - Delisted/merged/matured equities, MFs & other tickers missing from `security_master`: **236** (e.g., `ACEDBL`, `ADBLB`, `ADLB`, `AEFL`, `AFL`, `AIL`, `AKBSL`, `ALDBL`, `AMFI`, `APEX`, `ARDBL`, `AVU`, `AXIS`, `BBBL`, `BBBLN`)
- **Phase 2 Report Check:** 25/25 momentum universe symbols remain active in the 2026-12-15 snapshot — confirming survivor-selected universe bias in Phase 2 backtests.

## Seeded Delisted / Merged Ledger (`SEED_HISTORICAL_SECURITIES`)
| Symbol | Status | Delisted Date | Successor |
|---|---|---|---|
| BOKL | MERGED | 2023-01-09 | GBIME |
| MEGA | MERGED | 2023-01-11 | NIMB |
| NCCB | MERGED | 2023-01-01 | KBL |
| SRBL | MERGED | 2023-07-14 | LSL |
| CCBL | MERGED | 2023-01-10 | PRVU |
| NBB | MERGED | 2022-07-11 | NABIL |
| CBL | MERGED | 2023-02-24 | HBL |
| SLICL | MERGED | 2022-12-22 | SJLIC |
| ULICL | MERGED | 2023-07-10 | HLI |
| PIC | MERGED | 2023-03-01 | SICL |
| PICL | MERGED | 2023-05-05 | IGI |
| RMDC | MERGED | 2023-07-07 | SKBBL |
| HFL | DELISTED | 2020-02-14 | — |
| CFL | DELISTED | 2019-11-18 | — |
| KLBSL | MERGED | 2024-07-15 | MATRI |
