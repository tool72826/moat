import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildInputSnapshot } from './lib/input-snapshot.ts';

const MIN_BAR_COUNT = 750;
const DORMANCY_THRESHOLD_SESSIONS = 15;

const PANEL_STATS_PATH = path.join('data', 'derived', 'equity-panel-stats.json');
const MASTER_PATH = path.join('data', 'securities', 'master.json');
const PRICES_DIR = path.join('data', 'prices');
const OUTPUT_PATH = path.join('data', 'derived', 'dormancy-sessions.json');

interface PanelEquityRow {
  symbol: string;
  bar_count: number;
  instrument_class?: string;
  status?: string | null;
}

interface EquityPanelStatsFile {
  equities?: PanelEquityRow[];
}

interface MasterSecurity {
  symbol?: string;
  sector?: string | null;
  instrument_type?: string | null;
  share_class?: string | null;
  status?: string | null;
}

interface MasterFile {
  securities?: MasterSecurity[];
}

interface PriceFileDoc {
  date?: string;
  schema_version?: string;
  rows?: Array<Record<string, unknown>>;
}

interface RunSummary {
  length: number;
  start_date: string | null;
  end_date: string | null;
}

interface SymbolDormancyRow {
  symbol: string;
  sector: string | null;
  status: string | null;
  bar_count_panel: number | null;
  expected_sessions: number;
  present_bar_sessions: number;
  traded_sessions: number;
  missing_bar_sessions: number;
  zero_volume_sessions: number;
  null_volume_sessions: number;
  non_trading_sessions: number;
  missing_pct_of_calendar: number;
  zero_volume_pct_of_calendar: number;
  non_trading_pct_of_calendar: number;
  ambiguous_missing_share_of_non_trading_pct: number | null;
  first_seen_in_calendar: string | null;
  last_seen_in_calendar: string | null;
  leading_missing_sessions: number;
  trailing_missing_sessions: number;
  interior_missing_sessions: number;
  longest_non_trading_run: RunSummary;
  longest_missing_only_run: RunSummary;
  longest_zero_only_run: RunSummary;
  flagged_15_consecutive_non_trading: boolean;
  flagged_15_missing_only: boolean;
  flagged_15_zero_only: boolean;
}

interface StaleSnapshotFile {
  file: string;
  file_date: string | null;
  row_dates: string[];
  row_count: number;
}

interface UniverseLoadResult {
  universe_label: string;
  universe_source: string;
  symbols: string[];
  panelBySymbol: Map<string, PanelEquityRow>;
}

function round4(n: number): number {
  return Math.round(n * 1e4) / 1e4;
}

function parseFiniteNumber(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw === 'string') {
    const cleaned = raw.replace(/,/g, '').trim();
    if (!cleaned) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function normalizeDate(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : null;
}

function longestRun(sessions: string[], predicate: (date: string) => boolean): RunSummary {
  let bestLen = 0;
  let bestStart: string | null = null;
  let bestEnd: string | null = null;

  let curLen = 0;
  let curStart: string | null = null;

  for (const date of sessions) {
    if (predicate(date)) {
      if (curLen === 0) curStart = date;
      curLen++;
      if (curLen > bestLen) {
        bestLen = curLen;
        bestStart = curStart;
        bestEnd = date;
      }
    } else {
      curLen = 0;
      curStart = null;
    }
  }

  return {
    length: bestLen,
    start_date: bestStart,
    end_date: bestEnd,
  };
}

function percentileLinear(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 1) return sorted[0];
  const idx = p * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return round4(sorted[lo] + (idx - lo) * (sorted[hi] - sorted[lo]));
}

function distributionSummary(values: number[]): {
  count: number;
  min: number | null;
  p50: number | null;
  p90: number | null;
  max: number | null;
} {
  if (values.length === 0) {
    return { count: 0, min: null, p50: null, p90: null, max: null };
  }
  const sorted = [...values].sort((a, b) => a - b);
  return {
    count: sorted.length,
    min: sorted[0],
    p50: percentileLinear(sorted, 0.5),
    p90: percentileLinear(sorted, 0.9),
    max: sorted[sorted.length - 1],
  };
}

function loadMasterMap(): Map<string, MasterSecurity> {
  const map = new Map<string, MasterSecurity>();
  if (!existsSync(MASTER_PATH)) return map;
  const doc = JSON.parse(readFileSync(MASTER_PATH, 'utf8')) as MasterFile;
  for (const sec of doc.securities ?? []) {
    const sym = typeof sec.symbol === 'string' ? sec.symbol.trim().toUpperCase() : '';
    if (!sym) continue;
    map.set(sym, sec);
  }
  return map;
}

function loadPricesCalendar(): {
  priceFilesCount: number;
  fileDatesCount: number;
  sessions: string[];
  staleSnapshotFiles: StaleSnapshotFile[];
  duplicateRowsSkipped: number;
  totalRowsScanned: number;
  symbolBarsByDate: Map<string, Map<string, number | null>>;
  ambiguousZeroOrNullVolumeRowsInPrices: { zero_volume: number; null_volume: number };
} {
  if (!existsSync(PRICES_DIR)) {
    throw new Error(`Missing required directory: ${PRICES_DIR}`);
  }

  const files = readdirSync(PRICES_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort();

  const fileDates = new Set<string>();
  const sessionDates = new Set<string>();
  const staleSnapshotFiles: StaleSnapshotFile[] = [];
  const symbolBarsByDate = new Map<string, Map<string, number | null>>();
  let duplicateRowsSkipped = 0;
  let totalRowsScanned = 0;
  let zeroVolTotal = 0;
  let nullVolTotal = 0;

  for (const file of files) {
    const fullPath = path.join(PRICES_DIR, file);
    const doc = JSON.parse(readFileSync(fullPath, 'utf8')) as PriceFileDoc;
    const docDate = normalizeDate(doc.date) ?? normalizeDate(file.replace(/\.json$/, ''));
    if (docDate) fileDates.add(docDate);

    const rows = Array.isArray(doc.rows) ? doc.rows : [];
    const rowDatesInFile = new Set<string>();

    for (const row of rows) {
      totalRowsScanned++;
      const rawSym = row.symbol ?? row.Symbol;
      const symbol = typeof rawSym === 'string' ? rawSym.trim().toUpperCase() : '';
      if (!symbol) continue;

      // Use row-level trading date so holiday snapshots repeating a prior day do not invent phantom sessions.
      const rowDate = normalizeDate(row.date) ?? normalizeDate(row.Date) ?? docDate;
      if (!rowDate) continue;

      rowDatesInFile.add(rowDate);
      sessionDates.add(rowDate);

      const rawQty = row.qty !== undefined ? row.qty : row['Qty.'];
      const volume = parseFiniteNumber(rawQty);

      let byDate = symbolBarsByDate.get(symbol);
      if (!byDate) {
        byDate = new Map<string, number | null>();
        symbolBarsByDate.set(symbol, byDate);
      }

      if (byDate.has(rowDate)) {
        duplicateRowsSkipped++;
        continue;
      }

      byDate.set(rowDate, volume);
      if (volume === null) nullVolTotal++;
      else if (volume === 0) zeroVolTotal++;
    }

    const sortedRowDates = [...rowDatesInFile].sort();
    if (docDate && (sortedRowDates.length !== 1 || sortedRowDates[0] !== docDate)) {
      staleSnapshotFiles.push({
        file,
        file_date: docDate,
        row_dates: sortedRowDates,
        row_count: rows.length,
      });
    }
  }

  return {
    priceFilesCount: files.length,
    fileDatesCount: fileDates.size,
    sessions: [...sessionDates].sort(),
    staleSnapshotFiles,
    duplicateRowsSkipped,
    totalRowsScanned,
    symbolBarsByDate,
    ambiguousZeroOrNullVolumeRowsInPrices: {
      zero_volume: zeroVolTotal,
      null_volume: nullVolTotal,
    },
  };
}

function loadUniverse(
  mode: 'panel-219' | 'prices-equities',
  masterBySymbol: Map<string, MasterSecurity>,
  symbolsInPrices: string[],
): UniverseLoadResult {
  const panelBySymbol = new Map<string, PanelEquityRow>();

  if (mode === 'panel-219') {
    if (!existsSync(PANEL_STATS_PATH)) {
      throw new Error(
        `Missing required universe file ${PANEL_STATS_PATH}. Restore data/derived/equity-panel-stats.json (from the 219-equity panel) or run with --universe=prices-equities --dry-run to verify logic against data/prices/*.json.`,
      );
    }
    const doc = JSON.parse(readFileSync(PANEL_STATS_PATH, 'utf8')) as EquityPanelStatsFile;
    const rows = Array.isArray(doc.equities) ? doc.equities : [];
    const symbols: string[] = [];
    for (const row of rows) {
      const sym = typeof row.symbol === 'string' ? row.symbol.trim().toUpperCase() : '';
      if (!sym) continue;
      if (typeof row.bar_count === 'number' && row.bar_count >= MIN_BAR_COUNT) {
        panelBySymbol.set(sym, row);
        symbols.push(sym);
      }
    }
    symbols.sort();
    return {
      universe_label: 'equities_bar_count_ge_750',
      universe_source: PANEL_STATS_PATH,
      symbols,
      panelBySymbol,
    };
  }

  const eqSymbols = symbolsInPrices
    .filter((sym) => masterBySymbol.get(sym)?.instrument_type === 'Equity')
    .sort();

  return {
    universe_label: 'prices_present_equities_diagnostic_only',
    universe_source: `${PRICES_DIR}/*.json x ${MASTER_PATH} (instrument_type === "Equity")`,
    symbols: eqSymbols,
    panelBySymbol,
  };
}

function main(): void {
  const args = new Set(process.argv.slice(2));
  const dryRun = args.has('--dry-run');
  const universeMode = args.has('--universe=prices-equities') ? 'prices-equities' : 'panel-219';

  const masterBySymbol = loadMasterMap();
  const calendar = loadPricesCalendar();
  const universe = loadUniverse(universeMode, masterBySymbol, [...calendar.symbolBarsByDate.keys()]);

  const sessions = calendar.sessions;
  const totalSessions = sessions.length;

  const perSymbol: SymbolDormancyRow[] = [];
  let totalMissing = 0;
  let totalZeroVol = 0;
  let totalNullVol = 0;
  let totalTraded = 0;
  let totalPresent = 0;
  let totalLeadingMissing = 0;
  let totalTrailingMissing = 0;
  let totalInteriorMissing = 0;

  for (const symbol of universe.symbols) {
    const byDate = calendar.symbolBarsByDate.get(symbol) ?? new Map<string, number | null>();
    const master = masterBySymbol.get(symbol);
    const panel = universe.panelBySymbol.get(symbol);

    let tradedSessions = 0;
    let zeroVolumeSessions = 0;
    let nullVolumeSessions = 0;
    let missingBarSessions = 0;
    let firstSeenIdx = -1;
    let lastSeenIdx = -1;

    for (let i = 0; i < totalSessions; i++) {
      const date = sessions[i];
      if (!byDate.has(date)) {
        missingBarSessions++;
        continue;
      }
      if (firstSeenIdx === -1) firstSeenIdx = i;
      lastSeenIdx = i;

      const vol = byDate.get(date) ?? null;
      if (vol === null) nullVolumeSessions++;
      else if (vol === 0) zeroVolumeSessions++;
      else tradedSessions++;
    }

    const presentBarSessions = tradedSessions + zeroVolumeSessions + nullVolumeSessions;
    const nonTradingSessions = missingBarSessions + zeroVolumeSessions;

    const leadingMissing = firstSeenIdx === -1 ? totalSessions : firstSeenIdx;
    const trailingMissing = lastSeenIdx === -1 ? 0 : totalSessions - 1 - lastSeenIdx;
    const interiorMissing = missingBarSessions - leadingMissing - trailingMissing;

    const longestNonTradingRun = longestRun(sessions, (date) => {
      if (!byDate.has(date)) return true;
      return byDate.get(date) === 0;
    });
    const longestMissingOnlyRun = longestRun(sessions, (date) => !byDate.has(date));
    const longestZeroOnlyRun = longestRun(sessions, (date) => byDate.has(date) && byDate.get(date) === 0);

    const ambiguousShare =
      nonTradingSessions > 0 ? round4((missingBarSessions / nonTradingSessions) * 100) : null;

    totalMissing += missingBarSessions;
    totalZeroVol += zeroVolumeSessions;
    totalNullVol += nullVolumeSessions;
    totalTraded += tradedSessions;
    totalPresent += presentBarSessions;
    totalLeadingMissing += leadingMissing;
    totalTrailingMissing += trailingMissing;
    totalInteriorMissing += interiorMissing;

    perSymbol.push({
      symbol,
      sector: master?.sector ?? null,
      status: panel?.status ?? master?.status ?? null,
      bar_count_panel: panel?.bar_count ?? null,
      expected_sessions: totalSessions,
      present_bar_sessions: presentBarSessions,
      traded_sessions: tradedSessions,
      missing_bar_sessions: missingBarSessions,
      zero_volume_sessions: zeroVolumeSessions,
      null_volume_sessions: nullVolumeSessions,
      non_trading_sessions: nonTradingSessions,
      missing_pct_of_calendar: totalSessions > 0 ? round4((missingBarSessions / totalSessions) * 100) : 0,
      zero_volume_pct_of_calendar: totalSessions > 0 ? round4((zeroVolumeSessions / totalSessions) * 100) : 0,
      non_trading_pct_of_calendar: totalSessions > 0 ? round4((nonTradingSessions / totalSessions) * 100) : 0,
      ambiguous_missing_share_of_non_trading_pct: ambiguousShare,
      first_seen_in_calendar: firstSeenIdx >= 0 ? sessions[firstSeenIdx] : null,
      last_seen_in_calendar: lastSeenIdx >= 0 ? sessions[lastSeenIdx] : null,
      leading_missing_sessions: leadingMissing,
      trailing_missing_sessions: trailingMissing,
      interior_missing_sessions: interiorMissing,
      longest_non_trading_run: longestNonTradingRun,
      longest_missing_only_run: longestMissingOnlyRun,
      longest_zero_only_run: longestZeroOnlyRun,
      flagged_15_consecutive_non_trading: longestNonTradingRun.length >= DORMANCY_THRESHOLD_SESSIONS,
      flagged_15_missing_only: longestMissingOnlyRun.length >= DORMANCY_THRESHOLD_SESSIONS,
      flagged_15_zero_only: longestZeroOnlyRun.length >= DORMANCY_THRESHOLD_SESSIONS,
    });
  }

  perSymbol.sort(
    (a, b) =>
      b.longest_non_trading_run.length - a.longest_non_trading_run.length ||
      b.missing_bar_sessions - a.missing_bar_sessions ||
      a.symbol.localeCompare(b.symbol),
  );

  const totalSymbolSessions = universe.symbols.length * totalSessions;
  const totalNonTrading = totalMissing + totalZeroVol;

  const flagged15 = perSymbol.filter((r) => r.flagged_15_consecutive_non_trading);
  const flagged15MissingOnly = perSymbol.filter((r) => r.flagged_15_missing_only);
  const flagged15ZeroOnly = perSymbol.filter((r) => r.flagged_15_zero_only);
  const flagged15CombinedOnly = flagged15.filter(
    (r) => !r.flagged_15_missing_only && !r.flagged_15_zero_only,
  );

  const output = {
    schema_version: '1.0',
    generated_at: new Date().toISOString(),
    input_snapshot: buildInputSnapshot({
      inputPaths: [universe.universe_source, MASTER_PATH, PRICES_DIR],
    }),
    read_only_sources: {
      universe_source: universe.universe_source,
      prices_dir: PRICES_DIR,
      master_path: existsSync(MASTER_PATH) ? MASTER_PATH : null,
    },
    universe: {
      label: universe.universe_label,
      symbol_count: universe.symbols.length,
      min_bar_count_filter: universeMode === 'panel-219' ? MIN_BAR_COUNT : null,
      dormancy_threshold_sessions: DORMANCY_THRESHOLD_SESSIONS,
    },
    ambiguity_statement:
      'A missing bar in data/prices/*.json could mean either "did not trade" or "source omitted it". This report does not resolve that ambiguity; it quantifies how much of observed non-trading comes from missing bars versus explicit zero-volume bars, and separates leading, trailing, and interior missing sessions.',
    exchange_calendar: {
      price_files_count: calendar.priceFilesCount,
      unique_file_dates_count: calendar.fileDatesCount,
      trading_sessions_count: totalSessions,
      first_session: sessions[0] ?? null,
      last_session: sessions[totalSessions - 1] ?? null,
      date_basis: 'row trading date (row.date ?? row.Date), fallback to file date only if row date is absent',
      total_rows_scanned: calendar.totalRowsScanned,
      duplicate_symbol_date_rows_skipped: calendar.duplicateRowsSkipped,
      stale_snapshot_files: calendar.staleSnapshotFiles,
      archive_wide_zero_volume_rows: calendar.ambiguousZeroOrNullVolumeRowsInPrices.zero_volume,
      archive_wide_null_volume_rows: calendar.ambiguousZeroOrNullVolumeRowsInPrices.null_volume,
    },
    summary: {
      total_symbol_sessions: totalSymbolSessions,
      total_present_bar_sessions: totalPresent,
      total_traded_sessions: totalTraded,
      total_missing_bar_sessions: totalMissing,
      total_zero_volume_sessions: totalZeroVol,
      total_null_volume_sessions: totalNullVol,
      total_non_trading_sessions: totalNonTrading,
      missing_pct_of_symbol_sessions:
        totalSymbolSessions > 0 ? round4((totalMissing / totalSymbolSessions) * 100) : 0,
      zero_volume_pct_of_symbol_sessions:
        totalSymbolSessions > 0 ? round4((totalZeroVol / totalSymbolSessions) * 100) : 0,
      non_trading_pct_of_symbol_sessions:
        totalSymbolSessions > 0 ? round4((totalNonTrading / totalSymbolSessions) * 100) : 0,
      ambiguous_missing_share_of_non_trading_pct:
        totalNonTrading > 0 ? round4((totalMissing / totalNonTrading) * 100) : null,
      missing_breakdown: {
        leading_missing_sessions: totalLeadingMissing,
        interior_missing_sessions: totalInteriorMissing,
        trailing_missing_sessions: totalTrailingMissing,
        interior_share_of_missing_pct:
          totalMissing > 0 ? round4((totalInteriorMissing / totalMissing) * 100) : null,
      },
      symbols_with_any_missing_bar: perSymbol.filter((r) => r.missing_bar_sessions > 0).length,
      symbols_with_any_zero_volume_bar: perSymbol.filter((r) => r.zero_volume_sessions > 0).length,
      symbols_with_any_null_volume_bar: perSymbol.filter((r) => r.null_volume_sessions > 0).length,
      symbols_complete_all_sessions: perSymbol.filter((r) => r.missing_bar_sessions === 0).length,
      flagged_15_consecutive_non_trading_count: flagged15.length,
      flagged_15_missing_only_count: flagged15MissingOnly.length,
      flagged_15_zero_only_count: flagged15ZeroOnly.length,
      flagged_15_combined_only_count: flagged15CombinedOnly.length,
      run_length_distribution: {
        longest_non_trading_run: distributionSummary(perSymbol.map((r) => r.longest_non_trading_run.length)),
        longest_missing_only_run: distributionSummary(perSymbol.map((r) => r.longest_missing_only_run.length)),
        longest_zero_only_run: distributionSummary(perSymbol.map((r) => r.longest_zero_only_run.length)),
      },
    },
    flagged_15_symbols: flagged15.map((r) => ({
      symbol: r.symbol,
      sector: r.sector,
      status: r.status,
      missing_bar_sessions: r.missing_bar_sessions,
      zero_volume_sessions: r.zero_volume_sessions,
      leading_missing_sessions: r.leading_missing_sessions,
      interior_missing_sessions: r.interior_missing_sessions,
      trailing_missing_sessions: r.trailing_missing_sessions,
      longest_non_trading_run: r.longest_non_trading_run,
      longest_missing_only_run: r.longest_missing_only_run,
      longest_zero_only_run: r.longest_zero_only_run,
      flagged_15_missing_only: r.flagged_15_missing_only,
      flagged_15_zero_only: r.flagged_15_zero_only,
    })),
    symbols: perSymbol,
  };

  if (!dryRun) {
    mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
    writeFileSync(OUTPUT_PATH, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
  }

  console.log(
    JSON.stringify(
      {
        dry_run: dryRun,
        output_file: dryRun ? null : OUTPUT_PATH,
        universe: output.universe,
        exchange_calendar: {
          price_files_count: output.exchange_calendar.price_files_count,
          trading_sessions_count: output.exchange_calendar.trading_sessions_count,
          first_session: output.exchange_calendar.first_session,
          last_session: output.exchange_calendar.last_session,
          stale_snapshot_files_count: output.exchange_calendar.stale_snapshot_files.length,
          duplicate_symbol_date_rows_skipped: output.exchange_calendar.duplicate_symbol_date_rows_skipped,
        },
        summary: output.summary,
        top_10_longest_non_trading: output.symbols.slice(0, 10).map((r) => ({
          symbol: r.symbol,
          missing: r.missing_bar_sessions,
          zero_vol: r.zero_volume_sessions,
          lead: r.leading_missing_sessions,
          interior: r.interior_missing_sessions,
          trail: r.trailing_missing_sessions,
          longest_non_trading: r.longest_non_trading_run,
          flagged_15: r.flagged_15_consecutive_non_trading,
        })),
      },
      null,
      2,
    ),
  );
}

main();
