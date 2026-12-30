import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildInputSnapshot } from './lib/input-snapshot.ts';

const MIN_BAR_COUNT = 750;
const PRICE_PANEL_WINDOW_START = '2021-12-26';

interface CalendarEntry {
  symbol: string;
  event_type: string;
  date: string | null;
  source_url: string;
  raw_sha256: string;
  fetched_at: string;
  date_basis?: string | null;
  announced_at?: string | null;
  bonus_pct?: number | null;
  cash_pct?: number | null;
  total_pct?: number | null;
  right_share_ratio?: string | null;
  status?: string | null;
  source_status?: string | null;
}

interface LegacyMigrationSummary {
  target_description?: string;
  total_targeted?: number;
  resolved_count?: number;
  unresolved_count?: number;
  resolved_rows?: Array<{
    symbol: string;
    event_type: string;
    date: string;
    old_date_basis: string | null;
    new_date_basis: string | null;
    announced_at: string | null;
    source_url: string;
  }>;
  unresolved_rows?: Array<{
    symbol: string;
    event_type: string;
    date: string;
    source_url: string;
  }>;
}

interface CalendarFile {
  schema_version?: string;
  updated_at?: string;
  entry_count?: number;
  legacy_migration?: LegacyMigrationSummary;
  last_run?: {
    fetched_at?: string;
    appended_total?: number;
    date_basis_migrated?: number;
    dividend_pages_fetched?: number;
    dividend_total_pages_reported_by_api?: number | null;
    public_offering_pages_fetched?: number;
    public_offering_total_pages_reported_by_api?: number | null;
    announcement_pages_fetched?: number;
    announcement_total_pages_reported_by_api?: number | null;
    announcement_date_fallback_count?: number;
  };
  entries?: CalendarEntry[];
}

interface PanelEquityRow {
  symbol: string;
  bar_count: number;
  instrument_class: string;
}

interface EquityPanelStatsFile {
  equities?: PanelEquityRow[];
}

function sourceCategory(sourceUrl: string): string {
  if (sourceUrl.includes('/dividend?')) return 'dividend';
  if (sourceUrl.includes('/public-offering?')) return 'public-offering';
  if (sourceUrl.includes('/announcement?')) return 'announcement';
  return 'other';
}

function main(): void {
  const root = process.cwd();
  const calPath = path.join(root, 'data', 'calendar', 'corporate-actions.json');
  const panelPath = path.join(root, 'data', 'derived', 'equity-panel-stats.json');
  const derivedDir = path.join(root, 'data', 'derived');
  const outPath = path.join(derivedDir, 'calendar-stats.json');

  const cal = JSON.parse(readFileSync(calPath, 'utf8')) as CalendarFile;
  const panel = JSON.parse(readFileSync(panelPath, 'utf8')) as EquityPanelStatsFile;
  const entries = Array.isArray(cal.entries) ? cal.entries : [];

  const universe219 = new Set<string>(
    (Array.isArray(panel.equities) ? panel.equities : [])
      .filter((row) => row.instrument_class === 'equity' && row.bar_count >= MIN_BAR_COUNT)
      .map((row) => row.symbol.trim().toUpperCase()),
  );

  const byEventTypeXDateBasis: Record<string, Record<string, number>> = {};
  const dateRangePerEventType: Record<
    string,
    { min_date: string | null; max_date: string | null; count: number; null_date_count: number }
  > = {};
  const eventsPerYearPerEventType: Record<string, Record<string, number>> = {};
  const symbolsAll = new Set<string>();
  const symbolsByEventType = new Map<string, Set<string>>();

  const nullFieldCounts = {
    date: 0,
    date_basis: 0,
    announced_at_null: 0,
    announced_at_absent: 0,
    status_null_or_absent: 0,
    source_status_null_or_absent: 0,
    bonus_pct_null_or_absent: 0,
    cash_pct_null_or_absent: 0,
    total_pct_null_or_absent: 0,
    right_share_ratio_null_or_absent: 0,
  };

  let bookClosureTotal = 0;
  let bookClosureEventDateTotal = 0;
  let bookClosureEventDateNullDate = 0;
  let bookClosureEventDateInWindow = 0;
  let bookClosureEventDateInWindowAndUniverse = 0;
  let bookClosureSuspectInSample = 0;
  const eventStudySymbols = new Set<string>();
  const eventStudyBySource: Record<string, number> = {};
  const eventStudyByYear: Record<string, number> = {};
  const nullDateEntriesByType: Record<string, number> = {};

  for (const e of entries) {
    const et = e.event_type ?? 'unknown';
    const db = typeof e.date_basis === 'string' && e.date_basis ? e.date_basis : 'null';
    const sym = typeof e.symbol === 'string' ? e.symbol.trim().toUpperCase() : '';
    if (sym) {
      symbolsAll.add(sym);
      let sSet = symbolsByEventType.get(et);
      if (!sSet) {
        sSet = new Set<string>();
        symbolsByEventType.set(et, sSet);
      }
      sSet.add(sym);
    }

    if (!byEventTypeXDateBasis[et]) byEventTypeXDateBasis[et] = { _total: 0 };
    byEventTypeXDateBasis[et][db] = (byEventTypeXDateBasis[et][db] ?? 0) + 1;
    byEventTypeXDateBasis[et]._total++;

    if (!dateRangePerEventType[et]) {
      dateRangePerEventType[et] = { min_date: null, max_date: null, count: 0, null_date_count: 0 };
    }
    dateRangePerEventType[et].count++;

    const dt = typeof e.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(e.date) ? e.date : null;
    if (dt === null) {
      nullFieldCounts.date++;
      dateRangePerEventType[et].null_date_count++;
      nullDateEntriesByType[et] = (nullDateEntriesByType[et] ?? 0) + 1;
    } else {
      const dr = dateRangePerEventType[et];
      if (dr.min_date === null || dt < dr.min_date) dr.min_date = dt;
      if (dr.max_date === null || dt > dr.max_date) dr.max_date = dt;

      const year = dt.slice(0, 4);
      if (!eventsPerYearPerEventType[year]) eventsPerYearPerEventType[year] = { _total: 0 };
      eventsPerYearPerEventType[year][et] = (eventsPerYearPerEventType[year][et] ?? 0) + 1;
      eventsPerYearPerEventType[year]._total++;
    }

    if (e.date_basis === null || e.date_basis === undefined || e.date_basis === '') {
      nullFieldCounts.date_basis++;
    }
    if (e.announced_at === undefined) {
      nullFieldCounts.announced_at_absent++;
    } else if (e.announced_at === null) {
      nullFieldCounts.announced_at_null++;
    }
    if (e.status === null || e.status === undefined) nullFieldCounts.status_null_or_absent++;
    if (e.source_status === null || e.source_status === undefined) {
      nullFieldCounts.source_status_null_or_absent++;
    }
    if (e.bonus_pct === null || e.bonus_pct === undefined) nullFieldCounts.bonus_pct_null_or_absent++;
    if (e.cash_pct === null || e.cash_pct === undefined) nullFieldCounts.cash_pct_null_or_absent++;
    if (e.total_pct === null || e.total_pct === undefined) nullFieldCounts.total_pct_null_or_absent++;
    if (e.right_share_ratio === null || e.right_share_ratio === undefined) {
      nullFieldCounts.right_share_ratio_null_or_absent++;
    }

    if (et === 'book_closure') {
      bookClosureTotal++;
      if (e.date_basis === 'event_date') {
        bookClosureEventDateTotal++;
        if (dt === null) {
          bookClosureEventDateNullDate++;
        } else if (dt >= PRICE_PANEL_WINDOW_START) {
          bookClosureEventDateInWindow++;
          if (sym && universe219.has(sym)) {
            bookClosureEventDateInWindowAndUniverse++;
            eventStudySymbols.add(sym);
            const src = sourceCategory(e.source_url ?? '');
            eventStudyBySource[src] = (eventStudyBySource[src] ?? 0) + 1;
            const yr = dt.slice(0, 4);
            eventStudyByYear[yr] = (eventStudyByYear[yr] ?? 0) + 1;
            if (e.announced_at && dt === e.announced_at) {
              bookClosureSuspectInSample++;
            }
          }
        }
      }
    }
  }

  // Sort years chronologically.
  const eventsPerYearSorted: Record<string, Record<string, number>> = {};
  for (const yr of Object.keys(eventsPerYearPerEventType).sort()) {
    eventsPerYearSorted[yr] = eventsPerYearPerEventType[yr];
  }
  const eventStudyByYearSorted: Record<string, number> = {};
  for (const yr of Object.keys(eventStudyByYear).sort()) {
    eventStudyByYearSorted[yr] = eventStudyByYear[yr];
  }

  const distinctSymbolsByEventType: Record<string, number> = {};
  for (const [et, sSet] of Array.from(symbolsByEventType.entries()).sort((a, b) =>
    a[0].localeCompare(b[0]),
  )) {
    distinctSymbolsByEventType[et] = sSet.size;
  }

  const suspectRows = entries
    .filter((e) => Boolean(e.announced_at) && e.date === e.announced_at && e.date_basis === 'event_date')
    .map((e) => ({
      symbol: e.symbol,
      event_type: e.event_type,
      date: e.date,
      source: sourceCategory(e.source_url ?? ''),
    }));

  const legacySummary = cal.legacy_migration ?? {
    target_description: 'Legacy 2026-12-24 announcement?Page=1..3 rows lacking announced_at',
    total_targeted: 0,
    resolved_count: 0,
    unresolved_count: 0,
    resolved_rows: [],
    unresolved_rows: [],
  };

  // Also cross-check current file directly for any remaining 2026-12-24 announcement?Page=1..3 rows lacking announced_at.
  const stillMissingAnnouncedAtLegacy = entries.filter(
    (e) =>
      /\/announcement\?Page=[123]&Size=100$/.test(e.source_url ?? '') &&
      typeof e.fetched_at === 'string' &&
      e.fetched_at.startsWith('2026-12-24') &&
      e.announced_at === undefined,
  );

  const output = {
    generated_at: new Date().toISOString(),
    input_snapshot: buildInputSnapshot({
      inputPaths: ['data/calendar/corporate-actions.json', 'data/derived/equity-panel-stats.json'],
      countsOverride: {
        calendar_entry_count: entries.length,
      },
    }),
    read_only_sources: {
      calendar_file: 'data/calendar/corporate-actions.json',
      calendar_updated_at: cal.updated_at ?? null,
      panel_stats_file: 'data/derived/equity-panel-stats.json',
      universe_min_bar_count: MIN_BAR_COUNT,
      universe_219_count: universe219.size,
      price_panel_window_start: PRICE_PANEL_WINDOW_START,
    },
    total_entries: entries.length,
    entries_by_event_type_x_date_basis: byEventTypeXDateBasis,
    date_range_per_event_type: dateRangePerEventType,
    events_per_calendar_year_per_event_type: eventsPerYearSorted,
    null_date_entries_by_event_type: nullDateEntriesByType,
    distinct_symbols_covered: {
      total: symbolsAll.size,
      by_event_type: distinctSymbolsByEventType,
      in_219_equity_universe: Array.from(symbolsAll).filter((s) => universe219.has(s)).length,
    },
    event_study_sample_size: {
      definition:
        'book_closure rows with date_basis === "event_date", date >= "2021-12-26", and symbol in the 219-equity universe (bar_count >= 750).',
      book_closure_total: bookClosureTotal,
      book_closure_date_basis_event_date: bookClosureEventDateTotal,
      book_closure_event_date_null_date: bookClosureEventDateNullDate,
      book_closure_event_date_in_panel_window: bookClosureEventDateInWindow,
      book_closure_event_date_in_panel_window_and_219_universe:
        bookClosureEventDateInWindowAndUniverse,
      distinct_symbols_in_sample: eventStudySymbols.size,
      suspect_same_day_announced_in_sample: bookClosureSuspectInSample,
      by_source: eventStudyBySource,
      by_year: eventStudyByYearSorted,
    },
    legacy_87_announcement_rows: {
      target_description: legacySummary.target_description ?? null,
      total_targeted: legacySummary.total_targeted ?? 0,
      resolved_count: legacySummary.resolved_count ?? 0,
      unresolved_count: legacySummary.unresolved_count ?? 0,
      still_missing_announced_at_in_file: stillMissingAnnouncedAtLegacy.length,
      resolved_rows: legacySummary.resolved_rows ?? [],
      unresolved_rows: legacySummary.unresolved_rows ?? [],
    },
    suspect_event_date_matches_announced: {
      count: suspectRows.length,
      rows: suspectRows,
    },
    null_field_counts: nullFieldCounts,
    pagination_coverage: {
      dividend_pages_fetched: cal.last_run?.dividend_pages_fetched ?? null,
      dividend_total_pages_reported_by_api: cal.last_run?.dividend_total_pages_reported_by_api ?? null,
      public_offering_pages_fetched: cal.last_run?.public_offering_pages_fetched ?? null,
      public_offering_total_pages_reported_by_api:
        cal.last_run?.public_offering_total_pages_reported_by_api ?? null,
      announcement_pages_fetched: cal.last_run?.announcement_pages_fetched ?? null,
      announcement_total_pages_reported_by_api:
        cal.last_run?.announcement_total_pages_reported_by_api ?? null,
      announcement_date_fallback_count_last_run: cal.last_run?.announcement_date_fallback_count ?? null,
    },
    notes: [
      'Read-only analysis on data/; no network requests and no modification of source files.',
      'Dates are never inferred. Null and absent fields are counted explicitly in null_field_counts and null_date_entries_by_event_type.',
      'raw_sha256 on calendar entries is the SOURCE PAGE hash, not a per-entry hash.',
      'Suspect rows where date === announced_at and date_basis === "event_date" are flagged and not rewritten.',
    ],
  };

  if (!existsSync(derivedDir)) {
    mkdirSync(derivedDir, { recursive: true });
  }
  writeFileSync(outPath, JSON.stringify(output, null, 2) + '\n', 'utf8');

  console.log(
    JSON.stringify({
      wrote: 'data/derived/calendar-stats.json',
      total_entries: entries.length,
      distinct_symbols: symbolsAll.size,
      event_study_sample_size: bookClosureEventDateInWindowAndUniverse,
      event_study_distinct_symbols: eventStudySymbols.size,
      legacy_resolved: legacySummary.resolved_count ?? 0,
      legacy_unresolved: legacySummary.unresolved_count ?? 0,
      still_missing_announced_at: stillMissingAnnouncedAtLegacy.length,
    }),
  );
}

main();
