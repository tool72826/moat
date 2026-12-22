# Floorsheet Coverage, Seam & Deduplication Key Audit

**Work Order:** N1 Item 6 | **Generated:** 2026-12-15T07:13:21.722Z

## Depth & Coverage Across Sources
| Source | Days | Rows / Date Range | Seam / Schema Alignment |
|---|---:|---|---|
| Phase 2 Engine Report (`phase2-report.json`) | 3 | 104,224 rows | Blocked `T-0003` (`flow` requires `>= 50` days) |
| `lookups_bundle.floorsheetManifest` | 676 | `2024-01-01` → `2026-12-14` | Pre-D15/D16 seam (`< 2026-04-21`): **519** days; Post-seam (`>= 2026-04-21`): **157** days |
| Schema A / B Split (`2026-07-23`) | 676 | Same | Pre-`2026-07-23` (Schema A): **583** days; Post-`2026-07-23` (Schema B): **93** days |
| `lookups_bundle.vikingFloorsheetDates` | 89 | `2026-07-20` → `2026-12-11` | Pre-Schema B: **3** days; Post-Schema B: **86** days |
| Local Cached Raw JSON (`server/cache/fs_*.json`) | 16 | 710,757 rows (`2026-10-16` → `2026-12-14`) | All in Schema B window; fields: `tradeId`, `buyerBroker`, `sellerBroker`, `quantity`, `rate`, `amount`, `time`, `symbol`; null/0 buyer: 0, seller: 0 |
| SQLite `floorsheet_hygiene` | 10 | 3542 symbol-day summaries (`2026-12-01` → `2026-12-14`) | 398 symbols |

## Calendar Gaps (`> 14` days) in `floorsheetManifest`
- None (`floorsheetManifest` has continuous trading-week coverage across `2024-01-01` → `2026-12-14`, including zero gap across the `2026-04-21` D15/D16 seam and `2026-07-23` schema A/B date).

## Deduplication Key Test (`tradeId` / `contractId` / Kaggle `Transact. No.` vs Composite Tuple)
- **Total cached trade rows tested:** 710,757 across 16 days
- **Unique `tradeId` (`contractId` / Kaggle `Transact. No.`):** 710,757 (**0 collisions**, 100% unique)
- **16-digit `YYYYMMDDxxxxxxxx` format match on 100% of rows:** true
- **Non-unique attribute-tuple `(date|symbol|buyer|seller|qty|rate|time)` collisions:** **5,945** (partial order book sweeps at identical second, price, size, and broker pair)
- **Conclusion:** PASS: tradeId/contractId is 100% unique across all 710,757 cached trades (16 days, 0 collisions), while non-unique composite attribute tuples collided 5,945 times (partial fills at same second/price/broker). Kaggle 'Transact. No.' and NEPSE 'contractId' share identical 16-digit YYYYMMDDxxxxxxxx format — safe primary dedup key, whereas attribute tuples MUST NOT be used for dedup.

| File | Date | Rows | Unique `tradeId` | `tradeId` Dupes | Tuple Dupes | Sample `tradeId` | 16-digit Kaggle Match |
|---|---|---:|---:|---:|---:|---|---|
| `fs_2026-10-16.json` | 2026-10-16 | 39,064 | 39,064 | 0 | 255 | `2026101604010653` | true |
| `fs_2026-10-26.json` | 2026-10-26 | 38,618 | 38,618 | 0 | 329 | `2026102605012548` | true |
| `fs_2026-10-27.json` | 2026-10-27 | 52,869 | 52,869 | 0 | 449 | `2026102703010499` | true |
| `fs_2026-10-28.json` | 2026-10-28 | 63,427 | 63,427 | 0 | 599 | `2026102804021229` | true |
| `fs_2026-10-29.json` | 2026-10-29 | 68,681 | 68,681 | 0 | 549 | `2026102905019100` | true |
| `fs_2026-10-30.json` | 2026-10-30 | 59,706 | 59,706 | 0 | 274 | `2026103001015997` | true |
| `fs_2026-12-01.json` | 2026-12-01 | 44,690 | 44,690 | 0 | 481 | `2026120104009721` | true |
| `fs_2026-12-02.json` | 2026-12-02 | 47,807 | 47,807 | 0 | 404 | `2026120204010032` | true |
| `fs_2026-12-03.json` | 2026-12-03 | 35,643 | 35,643 | 0 | 397 | `2026120303008500` | true |
| `fs_2026-12-04.json` | 2026-12-04 | 39,738 | 39,738 | 0 | 365 | `2026120403010059` | true |
| `fs_2026-12-07.json` | 2026-12-07 | 41,141 | 41,141 | 0 | 309 | `2026120701009360` | true |
| `fs_2026-12-08.json` | 2026-12-08 | 40,235 | 40,235 | 0 | 313 | `2026120803010722` | true |
| `fs_2026-12-09.json` | 2026-12-09 | 33,889 | 33,889 | 0 | 282 | `2026120905010073` | true |
| `fs_2026-12-10.json` | 2026-12-10 | 37,056 | 37,056 | 0 | 343 | `2026121003010695` | true |
| `fs_2026-12-11.json` | 2026-12-11 | 31,949 | 31,949 | 0 | 284 | `2026121104007377` | true |
