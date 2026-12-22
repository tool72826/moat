# prospector — Phase 1 (data collectors)

The Data Prospector: it OWNS the engine's data supply, and it refuses
to let unverified bytes near the feature layer. Every dataset lands in
a contract-gated, resume-safe, append-only file store; an auditor
measures the Phase 1 kill criteria honestly from disk.

**Zero LLM by construction.** The announcement extractor is a
deterministic grammar measured on the live corpus — same input, same
output, forever, so backtests replay exactly the events a live trader
would have seen.

## Verified sources (registered in `sources.ts`, measured live — not claims)

| Source | Tier | Verified depth |
|---|---|---|
| NEPSE company-news corpus (`/api/nots/news/media/company-news`) | T0 | 2019-12-16 → present, ~9.2k rows, 358 symbols |
| NEPSE exchange disclosure messages (`/api/nots/news/companies/disclosure`) | T0 | rolling active window (ex-bonus/ex-rights adjustments) |
| NEPSE holiday calendar (`/api/nots/holiday/list?year=`) | T0 | 2007 → 2027 |
| NEPSE floorsheet live tape (`/api/nots/nepse-data/floorsheet`) | T0 | today, full pagination, broker IDs after close |
| Community floorsheet CSV archive (github: socrateai-official/nepse-open-data) | T1 | 2024-01-01 → present, ~660 trading days, actively updated |
| Sharesansar announcements (HTML) | T2 | registered, NOT collected (official source is strictly superior; needs BS date converter) |

## The deterministic grammar (extract-events.ts)

The company-news `newsBody` is a key-value block:

```
Annual General Meeting of NABIL
Fiscal Year: 2082-2083
AGM Date: 08/10/2026
AGM No: 42
Book Close Date: 30/09/2026
Cash Dividend: 10.8%
Bonus Shares: 5%
```

The exchange mixes M/D/Y and D/M/Y dates. Measured on the live corpus
(9,190 rows / 3,978 date lines): 2,525 lines force M/D/Y, 146 force
D/M/Y. Disambiguation order (all deterministic):

1. per-row format vote from unambiguous lines (day > 12 in either slot);
2. the interpretation consistent with `publishedDate`;
3. M/D/Y default (dominant).

Every extracted event must pass the Phase 0 `CorporateEvent` contract
(`../engine-core/contracts.ts`); rejects are quarantined with reasons —
the quarantine rate is grammar health, not noise to hide.

One news row announces a cluster, and each member becomes its own
ontology event: AGM (eventDate = AGM date), BOOK_CLOSURE (eventDate =
book-close date, cause=agm|dividend|rights), DIVIDEND_CASH,
DIVIDEND_BONUS, RIGHT_ISSUE. Rows with no structured fields fall back
to the ontology's alias resolver on the headline.

## Store layout (repo-relative `db/engine/data/`)

```
raw/floorsheet/YYYY-MM-DD.csv            archive download, immutable
raw/nepse/company-news.json              corpus snapshot
raw/nepse/exchange-messages.json         active adjustment window
raw/nepse/holidays-YYYY.json             holiday calendar per year
parsed/floorsheet/YYYY-MM-DD.jsonl       contract-valid trades
parsed/events/events.jsonl               ontology events (append-only, dedupe by eventId)
parsed/events/exchange-messages.jsonl    ex-date adjustment events
parsed/calendar/holidays.json            merged holiday cache
manifests/floorsheet-days.json           one entry per ingested day (rows, coverage, reject reasons)
audit/phase1-audit.json                  kill-criteria verdict
```

Add `db/engine/data/` to .gitignore before first run — the Tailwind v4
oxide scanner will crash on multi-GB data files if they are visible
to it (verified the hard way), and the store must never be committed.

## Run it

```
npx tsx scripts/prospector-cli.ts announcements          # event calendar + holidays
npx tsx scripts/prospector-cli.ts floorsheet             # multi-year backfill (resume-safe, ~0.6s/day)
npx tsx scripts/prospector-cli.ts floorsheet-live        # after 15:30 NPT (broker IDs published)
npx tsx scripts/prospector-cli.ts ohlcv                  # per-symbol unadjusted OHLCV backfill
npx tsx scripts/prospector-cli.ts audit                  # kill-criteria verdict
```

GITHUB_TOKEN env (optional) raises GitHub API rate limits.
Exchange access is self-contained: `nepse-authed-client.ts` implements
the WASM-Salter handshake (auth + floorsheet body-id) with the corrected
salt indexing; `adapter.ts` exposes it through the `ProspectorApi` seam.

## Kill criteria (the auditor judges, from disk)

- floorsheet history >= 2 years
- parse coverage >= 95% (weighted valid/total rows across all ingested days)

Also tracked: trading-day completeness vs the era-aware calendar
(Sun-Fri until 2025-01-26, Mon-Fri since 2025-02-03 — empirically
derived from the archive), broker-code coverage, event corpus
inventory, per-day reject reasons.

## Files

| File | Role |
|---|---|
| `types.ts` | Row shapes + `ProspectorApi` (the single exchange seam) |
| `sources.ts` | Source registry — data, not code |
| `calendar.ts` | Era-aware trading calendar + NPT helpers |
| `store.ts` | Raw landing zone + parsed JSONL + manifests |
| `extract-events.ts` | The deterministic grammar (measured, versioned) |
| `floorsheet-archive.ts` | Community CSV archive collector (resume-safe) |
| `floorsheet-live.ts` | Official tape collector (full pagination) |
| `announcements.ts` | Event-calendar + exchange-message + holiday collector |
| `auditor.ts` | Kill-criteria judge |
| `nepse-authed-client.ts` | WASM-Salter exchange client (live-verified) |
| `adapter.ts` | `ProspectorApi` over the authed client |
| `index.ts` | Orchestrator: collect → validate → store → audit |

## Verified in the staging sandbox before this push

176/609 archive days ingested (stratified across 2024-01 → 2026-11),
14.1M rows at 100.00% parse coverage, 100% broker-code coverage,
10,105 ontology events across 349 symbols — kill-criteria verdict:
PASS (2.90-year history, 100% coverage). Full backfill on the user
machine is one command (`floorsheet` with no --limit).
