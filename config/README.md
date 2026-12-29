# config/ — Tracked Reference Configuration

Files under `config/` are **not** gitignored and sync normally with this repository.

## `config/bs-ad-map.json`

Verified Bikram Sambat (BS) to Gregorian (AD) lookup table covering **BS 2070..2090** (moved from `data/calendar/bs-ad-map.json` so it persists outside the gitignored `data/` directory).

Nepal government and Nepal Rastra Bank (NRB) do not expose a direct machine-readable BS→AD JSON API. This table cross-checks **5 independent open-source Panchanga-derived calendar tables**, anchored at `BS 1975-01-01 = AD 1918-04-13` (propagating identically to `BS 2000-01-01 = AD 1943-04-14`).

### 5 Cross-Checked Sources

| Source | Raw URL | `raw_sha256` |
| --- | --- | --- |
| `techgaun/ad-bs-converter` | `https://raw.githubusercontent.com/techgaun/ad-bs-converter/main/src/data.ts` | `cb229f987c77319f3ffef142a7de88b8562de0f0bb001d216498a529d4562c63` |
| `amitgaru/nepali-datetime` | `https://raw.githubusercontent.com/amitgaru/nepali-datetime/master/nepali_datetime/data/calendar_bs.csv` | `f8dcb109042c06f4e2c30a5051c2ff9166aad05ec81061a3b9b1a8c41b49bfa5` |
| `sbmdkl/nepali-date-converter` | `https://raw.githubusercontent.com/sbmdkl/nepali-date-converter/main/src/config.ts` | `d7c55094fc0f4e5ea8c43f5c9ccbb40e09cb4ada4e87c29e2671a3082270246a` |
| `ernilambar/nepali-date` | `https://raw.githubusercontent.com/ernilambar/nepali-date/master/src/NepaliCalendar.php` | `421732d674363b08062e558c13ec72f6c16e99ba6db6ccea817dc324b9801ce4` |
| `remotemerge/nepali-date-converter` | `https://raw.githubusercontent.com/remotemerge/nepali-date-converter/main/src/years.ts` | `6f2bb47aa4754646811744fac6afd4f4089bae904967c8ac993b04cad1d74cad` |

### Unanimous Range (`BS 2070..2083`)

- **All 5/5 sources agree identically** on every month length and every BS year-start AD date across **BS 2070..2083** (`AD 2013-04-14..2027-04-13`), covering the entire historical archive.
- `consensus_status: "UNANIMOUS_5_OF_5"`, `provisional: false`.
- Notice rows converted from BS years in this range receive `conversion_verified: true`.

### Provisional Years (`BS 2084..2090`) and Why

Future years beyond BS 2083 do not yet have finalized annual *Nepal Panchanga Nirnayak Samiti* calendar publications, so they are flagged `provisional: true` (`conversion_verified: false` when used to convert dates):

- **BS 2084, 2085, 2086, 2088, 2089, 2090 (`MAJORITY_4_OF_5`)**: `techgaun`, `amitgaru`, `sbmdkl`, and `ernilambar` agree identically. `remotemerge/nepali-date-converter` diverges on all 7 future years because it reuses cyclic alias arrays (`years[y] = years[earlier]`).
  - `2084` canon `[31,31,32,31,31,30,30,30,29,30,30,30]` vs `remotemerge` `[31,32,31,32,31,30,30,30,29,29,30,31]`
  - `2085` canon `[31,32,31,32,30,31,30,30,29,30,30,30]` vs `remotemerge` `[30,32,31,32,31,30,30,30,29,30,29,31]`
  - `2086` canon `[30,32,31,32,31,30,30,30,29,30,30,30]` vs `remotemerge` `[31,31,32,31,31,31,30,29,30,29,30,30]`
  - `2088` canon `[30,31,32,32,30,31,30,30,29,30,30,30]` vs `remotemerge` `[31,32,31,32,31,30,30,30,29,29,30,31]`
  - `2089` canon `[30,32,31,32,31,30,30,30,29,30,30,30]` vs `remotemerge` `[30,32,31,32,31,30,30,30,29,30,29,31]`
  - `2090` canon `[30,32,31,32,31,30,30,30,29,30,30,30]` vs `remotemerge` `[31,31,32,31,31,31,30,29,30,29,30,30]`
- **BS 2087 (`MAJORITY_3_OF_5`)**: `techgaun`, `sbmdkl`, and `ernilambar` agree on `[31,31,32,31,31,31,30,30,29,30,30,30]`. `amitgaru/nepali-datetime` differs by ±1 day in Mangsir/Poush (`[31,31,32,31,31,31,30,29,30,30,30,30]`, same 366-day total), and `remotemerge/nepali-date-converter` diverges (`[31,31,32,32,31,30,30,29,30,29,30,30]`, 365 days).

### 10 Archive Anchor Validations

Validated against 10 CDSC notices carrying both a BS date in the title and an AD upload date in the PDF filename (`data/notices/2026-12-25.json` / `data/notices/2026-12-29.json`):

| # | BS Date | Expected Archive AD | Converted AD | `delta_days` | Result |
| --- | --- | --- | --- | ---: | --- |
| 1 | `2083-09-03` | `2026-12-18` | `2026-12-18` | `0` | PASS |
| 2 | `2083-06-27` | `2026-10-13` | `2026-10-13` | `0` | PASS |
| 3 | `2083-04-01` | `2026-07-17` | `2026-07-17` | `0` | PASS |
| 4 | `2082-10-18` | `2026-02-01` | `2026-02-01` | `0` | PASS |
| 5 | `2080-06-12` | `2023-09-29` | `2023-09-29` | `0` | PASS |
| 6 | `2079-10-18` | `2023-02-01` | `2023-02-01` | `0` | PASS |
| 7 | `2079-04-18` | `2022-08-03` | `2022-08-03` | `0` | PASS |
| 8 | `2078-07-14` | `2021-10-31` | `2021-10-31` | `0` | PASS |
| 9 | `2077-12-05` | `2021-03-18` | `2021-03-18` | `0` | PASS |
| 10 | `2075-09-10` | `2018-12-25` | `2018-12-25` | `0` | PASS |
