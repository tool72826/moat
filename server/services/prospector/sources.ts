/**
 * SOURCE REGISTRY (Phase 1) — data, not code.
 * ------------------------------------------------------------------
 * Every dataset the engine consumes is registered here with its
 * transport, tier and refresh policy. The registry is the
 * Prospector's memory of what it owns; the auditor checks the
 * store against this list, so "we should collect X" can never
 * silently become "we never collected X".
 *
 * Tiers:
 *   T0 official-exchange   — authoritative, contract-enforced
 *   T1 community-archive    — free historical depth, contract-enforced
 *   T2 secondary-media     — cross-validation / backfill, grammar-gated
 */

export type SourceKind =
  | 'floorsheet-history'
  | 'floorsheet-live'
  | 'ohlcv-history'
  | 'event-calendar'
  | 'exchange-messages'
  | 'trading-calendar'
  | 'security-registry';

export interface SourceSpec {
  id: string;
  kind: SourceKind;
  tier: 'T0' | 'T1' | 'T2';
  label: string;
  origin: string;
  transport: 'official-json-api' | 'github-csv-archive' | 'html-listing';
  /** Coverage window actually verified by Phase 1 probes (live, not claims). */
  verifiedDepth: string;
  refresh: 'per-run' | 'daily' | 'on-demand';
  notes: string;
}

export const SOURCES: SourceSpec[] = [
  {
    id: 'nepse-floorsheet-archive',
    kind: 'floorsheet-history',
    tier: 'T1',
    label: 'NEPSE floorsheet daily CSV archive',
    origin: 'github.com/socrateai-official/nepse-open-data (floorsheet/)',
    transport: 'github-csv-archive',
    verifiedDepth: '2024-01-01 → present (~660 trading days, actively updated)',
    refresh: 'per-run',
    notes:
      'One CSV per trading day: transaction,symbol,buyer,seller,quantity,rate,amount,date. ' +
      'Broker codes present. License: open (repo LICENSE). Every row passes the ' +
      'FloorsheetTrade contract before entering the store.',
  },
  {
    id: 'nepse-floorsheet-live',
    kind: 'floorsheet-live',
    tier: 'T0',
    label: 'NEPSE official floorsheet tape',
    origin: 'nepalstock.com /api/nots/nepse-data/floorsheet (WASM-Salter POST)',
    transport: 'official-json-api',
    verifiedDepth: 'today, full pagination (totalElements observed ~30-60k rows/day)',
    refresh: 'daily',
    notes:
      'Broker IDs unmask after close — collect after ~15:30 NPT. Full pagination at ' +
      'size=500. Overwrites archive days when both exist (official wins).',
  },
  {
    id: 'nepse-company-news',
    kind: 'event-calendar',
    tier: 'T0',
    label: 'NEPSE company news corpus (the event calendar)',
    origin: 'nepalstock.com /api/nots/news/media/company-news',
    transport: 'official-json-api',
    verifiedDepth: '2019-12-16 → present (9,190 rows, 358 symbols at probe time)',
    refresh: 'per-run',
    notes:
      'newsBody is a deterministic key-value block (AGM Date, Book Close Date, Cash ' +
      'Dividend, Bonus Shares, Right Shares, Fiscal Year). Extracted by the ' +
      'deterministic grammar in extract-events.ts — zero LLM, zero randomness, ' +
      'versioned grammar, backtest-reproducible.',
  },
  {
    id: 'nepse-exchange-messages',
    kind: 'exchange-messages',
    tier: 'T0',
    label: 'NEPSE exchange disclosure messages (price adjustments)',
    origin: 'nepalstock.com /api/nots/news/companies/disclosure',
    transport: 'official-json-api',
    verifiedDepth: 'active window only (rolling; ~7 active rows at probe time)',
    refresh: 'per-run',
    notes:
      'Ex-bonus / ex-rights price adjustments — the true ex-date feed. Format: ' +
      '"Price Adjusted - SYM|Adjusted Price for … Rs. NNN for X % of Bonus Share."',
  },
  {
    id: 'nepse-holidays',
    kind: 'trading-calendar',
    tier: 'T0',
    label: 'NEPSE official holiday calendar',
    origin: 'nepalstock.com /api/nots/holiday/list?year=YYYY',
    transport: 'official-json-api',
    verifiedDepth: '2007 → 2027 (years list from /api/nots/holiday/year)',
    refresh: 'per-run',
    notes: 'Feeds the era-aware trading calendar (weekday rule + holidays).',
  },
  {
    id: 'sharesansar-announcements',
    kind: 'event-calendar',
    tier: 'T2',
    label: 'Sharesansar company announcements (HTML listing)',
    origin: 'sharesansar.com /announcement (cursor-paginated HTML)',
    transport: 'html-listing',
    verifiedDepth: 'listing verified live; full pagination untested',
    refresh: 'on-demand',
    notes:
      'Registered but NOT collected in Phase 1: NEPSE official company-news is ' +
      'strictly superior (per-symbol, structured KV bodies). Keep for ' +
      'cross-validation of event dates before Phase 2 backtests. Requires a ' +
      'Bikram-Sambat date converter for event dates in titles (deterministic ' +
      'calendar math, no LLM).',
  },
  {
    id: 'nepse-security-registry',
    kind: 'security-registry',
    tier: 'T0',
    label: 'NEPSE company registry',
    origin: 'nepalstock.com /api/nots/company/list',
    transport: 'official-json-api',
    verifiedDepth: '652 securities at probe time',
    refresh: 'per-run',
    notes: 'Symbol -> securityId -> companyName/sector. Symbol dictionary for the extractor.',
  },
  {
    id: 'nepse-ohlcv-live',
    kind: 'ohlcv-history',
    tier: 'T0',
    label: 'NEPSE official security OHLCV history',
    origin: 'nepalstock.com /api/nots/market/history/security/{id}',
    transport: 'official-json-api',
    verifiedDepth: 'per-security paged OHLCV history',
    refresh: 'daily',
    notes: 'Unadjusted exchange OHLCV gated through DailyBar / close-tier contracts.',
  },
  {
    id: 'nepse-ohlcv-archive',
    kind: 'ohlcv-history',
    tier: 'T1',
    label: 'NEPSE community company-wise OHLCV archive',
    origin: 'github.com/Aabishkar2/nepse-data (data/company-wise/)',
    transport: 'github-csv-archive',
    verifiedDepth: 'multi-year company-wise CSVs',
    refresh: 'on-demand',
    notes: 'Historical unadjusted OHLCV backfill fallback gated through DailyBar contracts.',
  },
];

export function sourceById(id: string): SourceSpec | undefined {
  return SOURCES.find((s) => s.id === id);
}
