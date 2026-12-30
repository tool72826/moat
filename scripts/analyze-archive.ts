import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildInputSnapshot } from './lib/input-snapshot.ts';

interface MasterSecurityRecord {
  symbol: string;
  name?: string | null;
  sector?: string | null;
  instrument_type?: string | null;
  status?: string | null;
  share_class?: string | null;
}

interface MasterFile {
  updated_at?: string;
  total_securities?: number;
  securities?: MasterSecurityRecord[];
}

interface DailyBar {
  date: string | null;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
  volume: number | null;
}

interface DailyHistoryFile {
  symbol?: string;
  instrument_class?: string;
  source_instrument_type?: string | null;
  bar_count?: number;
  price_basis?: string;
  bars?: DailyBar[];
}

interface PriceFileShape {
  date?: string;
  schema_version?: string;
  rows?: Array<Record<string, unknown>>;
}

interface EquityPanelRow {
  symbol: string;
  bar_count: number;
  first_date: string | null;
  last_date: string | null;
  null_close_count: number;
  null_volume_count: number;
  zero_volume_days: number;
  zero_volume_pct: number;
  median_daily_turnover: number | null;
  longest_zero_volume_run: number;
  instrument_class: string;
  status: string | null;
}

interface EmptyEquityRow {
  symbol: string;
  status: string | null;
  name: string | null;
  instrument_class: string;
  source_instrument_type: string | null;
}

interface BarCountHistogram {
  '1-50': number;
  '51-250': number;
  '251-750': number;
  '751-1000': number;
  '1000+': number;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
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

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return round2(sorted[mid]);
  }
  return round2((sorted[mid - 1] + sorted[mid]) / 2);
}

function loadTurnoverBySymbol(pricesDir: string): {
  turnoverBySymbol: Map<string, number[]>;
  filesScanned: number;
  firstDate: string | null;
  lastDate: string | null;
} {
  const turnoverBySymbol = new Map<string, number[]>();
  const seenSymbolDate = new Set<string>();
  if (!existsSync(pricesDir)) {
    return { turnoverBySymbol, filesScanned: 0, firstDate: null, lastDate: null };
  }

  const files = readdirSync(pricesDir)
    .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
    .sort();

  const datesSeen: string[] = [];
  for (const file of files) {
    const fileDate = file.slice(0, 10);
    let parsed: PriceFileShape;
    try {
      parsed = JSON.parse(readFileSync(path.join(pricesDir, file), 'utf8')) as PriceFileShape;
    } catch {
      continue;
    }
    const rows = Array.isArray(parsed.rows) ? parsed.rows : [];
    for (const row of rows) {
      const symRaw = row.symbol ?? row.Symbol;
      if (typeof symRaw !== 'string' || !symRaw.trim()) continue;
      const symbol = symRaw.trim().toUpperCase();

      const rowDateRaw = row.date ?? row.Date ?? parsed.date ?? fileDate;
      const tradingDate =
        typeof rowDateRaw === 'string' && /^\d{4}-\d{2}-\d{2}/.test(rowDateRaw.trim())
          ? rowDateRaw.trim().slice(0, 10)
          : fileDate;

      const dedupKey = `${symbol}|${tradingDate}`;
      if (seenSymbolDate.has(dedupKey)) continue;
      seenSymbolDate.add(dedupKey);

      const turnover = parseFiniteNumber(row.turnover ?? row.Turnover);
      if (turnover === null) continue;

      datesSeen.push(tradingDate);
      let list = turnoverBySymbol.get(symbol);
      if (!list) {
        list = [];
        turnoverBySymbol.set(symbol, list);
      }
      list.push(turnover);
    }
  }

  datesSeen.sort();
  return {
    turnoverBySymbol,
    filesScanned: files.length,
    firstDate: datesSeen[0] ?? null,
    lastDate: datesSeen[datesSeen.length - 1] ?? null,
  };
}

function longestConsecutiveZeroVolumeRun(bars: DailyBar[]): number {
  // Missing calendar/trading dates are NOT treated as zero-volume days.
  // Only consecutive recorded bars with volume === 0 increment the run.
  let currentRun = 0;
  let maxRun = 0;
  for (const bar of bars) {
    if (bar.volume === 0) {
      currentRun++;
      if (currentRun > maxRun) maxRun = currentRun;
    } else {
      currentRun = 0;
    }
  }
  return maxRun;
}

function bucketBarCount(histogram: BarCountHistogram, barCount: number): void {
  if (barCount <= 50) {
    histogram['1-50']++;
  } else if (barCount <= 250) {
    histogram['51-250']++;
  } else if (barCount <= 750) {
    histogram['251-750']++;
  } else if (barCount <= 1000) {
    histogram['751-1000']++;
  } else {
    histogram['1000+']++;
  }
}

function main(): void {
  const root = process.cwd();
  const masterPath = path.join(root, 'data', 'securities', 'master.json');
  const dailyDir = path.join(root, 'data', 'history', 'daily');
  const pricesDir = path.join(root, 'data', 'prices');
  const derivedDir = path.join(root, 'data', 'derived');
  const outPath = path.join(derivedDir, 'equity-panel-stats.json');

  const master = JSON.parse(readFileSync(masterPath, 'utf8')) as MasterFile;
  const masterBySymbol = new Map<string, MasterSecurityRecord>();
  for (const sec of Array.isArray(master.securities) ? master.securities : []) {
    if (!sec?.symbol) continue;
    masterBySymbol.set(sec.symbol.trim().toUpperCase(), sec);
  }

  const { turnoverBySymbol, filesScanned: priceFilesScanned, firstDate: priceFirstDate, lastDate: priceLastDate } =
    loadTurnoverBySymbol(pricesDir);

  const dailyFiles = existsSync(dailyDir)
    ? readdirSync(dailyDir)
        .filter((f) => f.endsWith('.json'))
        .sort()
    : [];

  const equities: EquityPanelRow[] = [];
  const emptyEquities: EmptyEquityRow[] = [];
  const seenDailySymbols = new Set<string>();
  const archiveCountsByClass: Record<string, number> = {};
  const archiveZeroByClass: Record<string, number> = {};

  for (const file of dailyFiles) {
    const parsed = JSON.parse(readFileSync(path.join(dailyDir, file), 'utf8')) as DailyHistoryFile;
    const symbol = (typeof parsed.symbol === 'string' && parsed.symbol.trim()
      ? parsed.symbol.trim()
      : file.replace(/\.json$/, '')
    ).toUpperCase();
    seenDailySymbols.add(symbol);

    const instrumentClass = parsed.instrument_class ?? 'unknown';
    archiveCountsByClass[instrumentClass] = (archiveCountsByClass[instrumentClass] ?? 0) + 1;

    const rawBars = Array.isArray(parsed.bars) ? parsed.bars : [];
    const barCount = typeof parsed.bar_count === 'number' ? parsed.bar_count : rawBars.length;
    if (barCount === 0) {
      archiveZeroByClass[instrumentClass] = (archiveZeroByClass[instrumentClass] ?? 0) + 1;
    }

    if (instrumentClass !== 'equity') continue;

    const masterEntry = masterBySymbol.get(symbol);
    const status = masterEntry?.status ?? null;

    if (barCount === 0 || rawBars.length === 0) {
      emptyEquities.push({
        symbol,
        status,
        name: masterEntry?.name ?? null,
        instrument_class: instrumentClass,
        source_instrument_type: parsed.source_instrument_type ?? masterEntry?.instrument_type ?? null,
      });
      continue;
    }

    // Sort chronologically without mutating source files; never interpolate missing dates.
    const sortedBars = [...rawBars].sort((a, b) => {
      const da = a.date ?? '';
      const db = b.date ?? '';
      return da.localeCompare(db);
    });

    const datedBars = sortedBars.filter((b) => typeof b.date === 'string' && b.date.length > 0);
    const firstDate = datedBars[0]?.date ?? null;
    const lastDate = datedBars[datedBars.length - 1]?.date ?? null;

    let nullCloseCount = 0;
    let nullVolumeCount = 0;
    let zeroVolumeDays = 0;
    for (const bar of sortedBars) {
      if (bar.close === null || bar.close === undefined) nullCloseCount++;
      if (bar.volume === null || bar.volume === undefined) {
        nullVolumeCount++;
      } else if (bar.volume === 0) {
        zeroVolumeDays++;
      }
    }

    const zeroVolumePct = sortedBars.length > 0 ? round2((zeroVolumeDays / sortedBars.length) * 100) : 0;
    const turnoverSamples = turnoverBySymbol.get(symbol) ?? [];
    const medianDailyTurnover = median(turnoverSamples);
    const longestZeroRun = longestConsecutiveZeroVolumeRun(sortedBars);

    equities.push({
      symbol,
      bar_count: sortedBars.length,
      first_date: firstDate,
      last_date: lastDate,
      null_close_count: nullCloseCount,
      null_volume_count: nullVolumeCount,
      zero_volume_days: zeroVolumeDays,
      zero_volume_pct: zeroVolumePct,
      median_daily_turnover: medianDailyTurnover,
      longest_zero_volume_run: longestZeroRun,
      instrument_class: instrumentClass,
      status,
    });
  }

  equities.sort((a, b) => a.symbol.localeCompare(b.symbol));
  emptyEquities.sort((a, b) => a.symbol.localeCompare(b.symbol));

  const histogram: BarCountHistogram = {
    '1-50': 0,
    '51-250': 0,
    '251-750': 0,
    '751-1000': 0,
    '1000+': 0,
  };
  let countGte750 = 0;
  let countIlliquidGt50 = 0;
  let withTurnover = 0;
  let dormancyFlagGte15 = 0;

  for (const row of equities) {
    bucketBarCount(histogram, row.bar_count);
    if (row.bar_count >= 750) countGte750++;
    if (row.zero_volume_pct > 50) countIlliquidGt50++;
    if (row.median_daily_turnover !== null) withTurnover++;
    if (row.longest_zero_volume_run >= 15) dormancyFlagGte15++;
  }

  const emptyByStatus: Record<string, number> = {};
  for (const row of emptyEquities) {
    const key = row.status ?? 'missing_in_master';
    emptyByStatus[key] = (emptyByStatus[key] ?? 0) + 1;
  }

  const activeEmptyEquities = emptyEquities.filter((r) => r.status === 'active');

  const masterEquitiesMissingDailyFile = Array.from(masterBySymbol.values())
    .filter(
      (s) =>
        s.instrument_type &&
        /^equity$/i.test(s.instrument_type.trim()) &&
        s.share_class !== 'promoter' &&
        !/^\d+$/.test(s.symbol.trim()) &&
        !seenDailySymbols.has(s.symbol.trim().toUpperCase()),
    )
    .map((s) => ({
      symbol: s.symbol.trim().toUpperCase(),
      status: s.status ?? null,
      name: s.name ?? null,
      instrument_type: s.instrument_type ?? null,
    }))
    .sort((a, b) => a.symbol.localeCompare(b.symbol));

  const output = {
    generated_at: new Date().toISOString(),
    price_basis: 'UNADJUSTED',
    input_snapshot: buildInputSnapshot({
      inputPaths: ['data/history/daily', 'data/securities/master.json', 'data/prices'],
    }),
    read_only_sources: {
      daily_history_dir: 'data/history/daily/',
      daily_history_files: dailyFiles.length,
      securities_master: 'data/securities/master.json',
      master_total_securities: masterBySymbol.size,
      prices_dir: 'data/prices/',
      price_files_scanned: priceFilesScanned,
      price_date_range: { first_date: priceFirstDate, last_date: priceLastDate },
    },
    archive_overview: {
      counts_by_instrument_class: archiveCountsByClass,
      zero_bar_counts_by_instrument_class: archiveZeroByClass,
    },
    aggregates: {
      equity_files_total: equities.length + emptyEquities.length,
      equity_with_bars_count: equities.length,
      empty_equity_count: emptyEquities.length,
      bar_count_histogram: histogram,
      count_bar_count_gte_750: countGte750,
      count_zero_volume_pct_gt_50: countIlliquidGt50,
      count_longest_zero_volume_run_gte_15: dormancyFlagGte15,
      empty_equities_by_status: emptyByStatus,
      active_empty_equity_count: activeEmptyEquities.length,
      equities_in_master_missing_daily_file_count: masterEquitiesMissingDailyFile.length,
      turnover_coverage: {
        dedup_key: 'symbol|trading_date',
        equities_with_turnover: withTurnover,
        equities_without_turnover: equities.length - withTurnover,
      },
    },
    active_empty_equities: activeEmptyEquities,
    empty_equities: emptyEquities,
    equities_in_master_missing_daily_file: masterEquitiesMissingDailyFile,
    notes: [
      'Read-only analysis: data/history/, data/securities/, and data/prices/ were never modified; no network requests were made.',
      'Prices are UNADJUSTED; ShareHub isAdjust is non-functional.',
      'Nulls are never interpolated or converted to zero; null_close_count and null_volume_count are reported explicitly.',
      'longest_zero_volume_run counts consecutive recorded bars with volume === 0. A missing date is NOT a zero-volume day; Rule 12(4) dormancy checks (15 consecutive zero-trade sessions) must verify session continuity separately.',
      'median_daily_turnover is computed from data/prices/*.json (supporting both viking303 CSV Symbol/Turnover and ShareHub live v1 symbol/turnover schemas), deduplicated by symbol|trading_date; null when unavailable.',
      'zero_volume_pct is (zero_volume_days / bar_count) * 100.',
    ],
    equities,
  };

  if (!existsSync(derivedDir)) {
    mkdirSync(derivedDir, { recursive: true });
  }
  writeFileSync(outPath, JSON.stringify(output, null, 2) + '\n', 'utf8');

  console.log(
    JSON.stringify({
      wrote: 'data/derived/equity-panel-stats.json',
      daily_history_files: dailyFiles.length,
      equity_with_bars_count: equities.length,
      empty_equity_count: emptyEquities.length,
      bar_count_histogram: histogram,
      count_bar_count_gte_750: countGte750,
      count_zero_volume_pct_gt_50: countIlliquidGt50,
      count_longest_zero_volume_run_gte_15: dormancyFlagGte15,
      empty_equities_by_status: emptyByStatus,
      active_empty_equity_count: activeEmptyEquities.length,
      equities_in_master_missing_daily_file_count: masterEquitiesMissingDailyFile.length,
      turnover_with_data: withTurnover,
      turnover_null: equities.length - withTurnover,
    }),
  );
}

main();
