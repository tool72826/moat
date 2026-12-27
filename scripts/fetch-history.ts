import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FETCH_TIMEOUT_MS = 20_000;
const SLEEP_BETWEEN_SYMBOLS_MS = 400;
// Note: /live/api/v1/price-history/graph/candle/{symbol} returns HTTP 404.
// ShareHub serves unauthenticated OHLCV candles at /data/api/v1/price-history/graph/candle/{symbol}.
const CANDLE_BASE_URL = 'https://sharehubnepal.com/data/api/v1/price-history/graph/candle';

type HistoryGranularity = 'DAILY' | 'MONTHLY';
export type InstrumentClass =
  | 'equity'
  | 'promoter'
  | 'debenture'
  | 'mutual_fund'
  | 'preference_share'
  | 'numeric_code'
  | 'unknown';

interface MasterSecurityEntry {
  symbol?: string | null;
  name?: string | null;
  instrument_type?: string | null;
  share_class?: string | null;
}

interface MasterFileShape {
  securities?: MasterSecurityEntry[];
}

interface ShareHubCandleRow {
  time?: number | string | null;
  open?: number | null;
  high?: number | null;
  low?: number | null;
  close?: number | null;
  volume?: number | null;
}

interface ShareHubCandleResponse {
  success?: boolean;
  data?: ShareHubCandleRow[];
}

export interface NormalizedBar {
  date: string | null;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
  volume: number | null;
}

interface HistoryOutputFile {
  symbol: string;
  instrument_class: InstrumentClass;
  source_instrument_type: string | null;
  granularity: HistoryGranularity;
  fetched_at: string;
  source_url: string;
  raw_sha256: string;
  bar_count: number;
  price_basis: 'UNADJUSTED';
  bars: NormalizedBar[];
}

interface HistoryFailureRecord {
  pass: 'daily' | 'monthly';
  symbol: string;
  instrument_class: InstrumentClass;
  url: string;
  http_status: number | null;
  error: string;
  at: string;
}

interface ZeroBarCounts {
  daily: number;
  monthly: number;
  daily_by_class: Record<InstrumentClass, number>;
  monthly_by_class: Record<InstrumentClass, number>;
}

interface HistoryRunSummary {
  fetched_at: string;
  offset: number;
  symbols_per_run: number;
  slice_size: number;
  master_total: number;
  daily_ok: number;
  daily_empty: number;
  daily_failed: number;
  monthly_ok: number;
  monthly_empty: number;
  monthly_failed: number;
  counts_by_instrument_class: Record<InstrumentClass, number>;
  zero_bar_counts: ZeroBarCounts;
  failures: HistoryFailureRecord[];
}

interface HistoryMetaFile {
  date: string;
  updated_at: string;
  price_basis: 'UNADJUSTED';
  endpoint_note: string;
  warnings: string[];
  counts_by_instrument_class: Record<InstrumentClass, number>;
  zero_bar_counts: ZeroBarCounts;
  runs: HistoryRunSummary[];
  failures: HistoryFailureRecord[];
}

function getNepalDateIso(): string {
  const override = process.env.NEPSE_DATE?.trim();
  if (override && /^\d{4}-\d{2}-\d{2}$/.test(override)) {
    return override;
  }
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kathmandu',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value;
  const m = parts.find((p) => p.type === 'month')?.value;
  const d = parts.find((p) => p.type === 'day')?.value;
  return `${y}-${m}-${d}`;
}

function sha256Hex(raw: Buffer): string {
  return createHash('sha256').update(raw).digest('hex');
}

function ensureDir(dirPath: string): void {
  if (!existsSync(dirPath)) {
    mkdirSync(dirPath, { recursive: true });
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function safeSymbolFilename(symbol: string): string {
  // Replace characters invalid in filenames (e.g. "GBILD86/87" -> "GBILD86_87").
  return symbol.replace(/[^A-Za-z0-9._-]/g, '_');
}

function emptyClassCounts(): Record<InstrumentClass, number> {
  return {
    equity: 0,
    promoter: 0,
    debenture: 0,
    mutual_fund: 0,
    preference_share: 0,
    numeric_code: 0,
    unknown: 0,
  };
}

const VALID_INSTRUMENT_CLASSES: ReadonlySet<InstrumentClass> = new Set([
  'equity',
  'promoter',
  'debenture',
  'mutual_fund',
  'preference_share',
  'numeric_code',
  'unknown',
]);

function asInstrumentClass(value: unknown): InstrumentClass {
  return typeof value === 'string' && VALID_INSTRUMENT_CLASSES.has(value as InstrumentClass)
    ? (value as InstrumentClass)
    : 'unknown';
}

export function deriveArchiveStatsFromDisk(
  dailyDir: string,
  monthlyDir: string,
): {
  dailyFileCount: number;
  dailyUniqueCount: number;
  monthlyFileCount: number;
  counts_by_instrument_class: Record<InstrumentClass, number>;
  zero_bar_counts: ZeroBarCounts;
  warnings: string[];
} {
  const countsByClass = emptyClassCounts();
  const dailyZeroByClass = emptyClassCounts();
  const monthlyZeroByClass = emptyClassCounts();
  const seenDaily = new Set<string>();
  const seenMonthly = new Set<string>();
  const warnings: string[] = [];
  let dailyZero = 0;
  let monthlyZero = 0;

  const dailyFiles = existsSync(dailyDir)
    ? readdirSync(dailyDir).filter((f) => f.endsWith('.json'))
    : [];
  for (const file of dailyFiles) {
    try {
      const parsed = JSON.parse(readFileSync(path.join(dailyDir, file), 'utf8')) as Partial<HistoryOutputFile>;
      const sym =
        typeof parsed.symbol === 'string' && parsed.symbol.trim()
          ? parsed.symbol.trim().toUpperCase()
          : file.replace(/\.json$/, '').toUpperCase();
      if (seenDaily.has(sym)) {
        warnings.push(`Duplicate symbol "${sym}" found in data/history/daily/ (${file}); counted once.`);
        continue;
      }
      seenDaily.add(sym);
      const cls = asInstrumentClass(parsed.instrument_class);
      countsByClass[cls]++;
      const barCount =
        typeof parsed.bar_count === 'number'
          ? parsed.bar_count
          : Array.isArray(parsed.bars)
          ? parsed.bars.length
          : 0;
      if (barCount === 0) {
        dailyZero++;
        dailyZeroByClass[cls]++;
      }
    } catch (err) {
      warnings.push(
        `Failed to read data/history/daily/${file} while deriving counts: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  const monthlyFiles = existsSync(monthlyDir)
    ? readdirSync(monthlyDir).filter((f) => f.endsWith('.json'))
    : [];
  for (const file of monthlyFiles) {
    try {
      const parsed = JSON.parse(readFileSync(path.join(monthlyDir, file), 'utf8')) as Partial<HistoryOutputFile>;
      const sym =
        typeof parsed.symbol === 'string' && parsed.symbol.trim()
          ? parsed.symbol.trim().toUpperCase()
          : file.replace(/\.json$/, '').toUpperCase();
      if (seenMonthly.has(sym)) {
        warnings.push(`Duplicate symbol "${sym}" found in data/history/monthly/ (${file}); counted once.`);
        continue;
      }
      seenMonthly.add(sym);
      const cls = asInstrumentClass(parsed.instrument_class);
      const barCount =
        typeof parsed.bar_count === 'number'
          ? parsed.bar_count
          : Array.isArray(parsed.bars)
          ? parsed.bars.length
          : 0;
      if (barCount === 0) {
        monthlyZero++;
        monthlyZeroByClass[cls]++;
      }
    } catch (err) {
      warnings.push(
        `Failed to read data/history/monthly/${file} while deriving counts: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  const dailyUniqueCount = Object.values(countsByClass).reduce((sum, n) => sum + n, 0);
  if (dailyUniqueCount !== dailyFiles.length) {
    warnings.push(
      `Sanity check failed: top-level daily count (${dailyUniqueCount}) does not equal data/history/daily/ file count (${dailyFiles.length}).`,
    );
  }

  return {
    dailyFileCount: dailyFiles.length,
    dailyUniqueCount,
    monthlyFileCount: monthlyFiles.length,
    counts_by_instrument_class: countsByClass,
    zero_bar_counts: {
      daily: dailyZero,
      monthly: monthlyZero,
      daily_by_class: dailyZeroByClass,
      monthly_by_class: monthlyZeroByClass,
    },
    warnings,
  };
}

export function classifyInstrument(entry: MasterSecurityEntry): InstrumentClass {
  // Derive instrument_class from instrument_type/name (and ShareHub share_class),
  // never guessing from ticker suffixes alone.
  const symbol = typeof entry.symbol === 'string' ? entry.symbol.trim() : '';
  const name = typeof entry.name === 'string' ? entry.name.trim() : '';
  const instrumentType = typeof entry.instrument_type === 'string' ? entry.instrument_type.trim() : '';
  const shareClass = typeof entry.share_class === 'string' ? entry.share_class.trim().toLowerCase() : '';

  if (/debenture|\bbond\b/i.test(instrumentType) || /debenture|\bbond\b/i.test(name)) {
    return 'debenture';
  }
  if (
    /\bpreference\b|\bpref\.?\b/i.test(instrumentType) ||
    /\bpreference\b|\bpref\.?\b/i.test(name)
  ) {
    return 'preference_share';
  }
  if (/mutual\s*fund|\bsip\b/i.test(instrumentType) || /mutual\s*fund/i.test(name)) {
    return 'mutual_fund';
  }
  // Legacy numeric codes (e.g. 000011, 00002): still fetched, tagged so zero-bar rows are self-explaining.
  if (/^\d+$/.test(symbol) && (instrumentType || name)) {
    return 'numeric_code';
  }
  if (shareClass === 'promoter' || /promo?ter/i.test(name)) {
    return 'promoter';
  }
  if (/^equity$/i.test(instrumentType)) {
    return 'equity';
  }
  return 'unknown';
}

export function detectLabelDisagreement(
  symbol: string,
  name: string | null | undefined,
  sourceInstrumentType: string | null,
  derivedClass: InstrumentClass,
): string | null {
  if (!sourceInstrumentType) return null;
  const src = sourceInstrumentType.trim().toLowerCase();
  let agrees = true;
  if (/debenture|\bbond\b/.test(src)) {
    agrees = derivedClass === 'debenture';
  } else if (/mutual\s*fund|\bsip\b/.test(src)) {
    agrees = derivedClass === 'mutual_fund';
  } else if (/\bpreference\b|\bpref\b/.test(src)) {
    agrees = derivedClass === 'preference_share';
  } else if (src === 'equity') {
    agrees =
      derivedClass === 'equity' ||
      derivedClass === 'promoter' ||
      derivedClass === 'numeric_code';
  }
  if (agrees) return null;
  return `Instrument label disagreement for ${symbol}: source_instrument_type="${sourceInstrumentType}", instrument_class="${derivedClass}" (name="${(name ?? '').trim()}")`;
}

function numOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function timestampToIsoDate(rawTime: unknown): string | null {
  if (typeof rawTime === 'number' && Number.isFinite(rawTime)) {
    // Stock candle timestamps from ShareHub are unix milliseconds; handle seconds defensively if ever < 1e11.
    const ms = rawTime < 1e11 ? rawTime * 1000 : rawTime;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
  }
  if (typeof rawTime === 'string' && /^\d{4}-\d{2}-\d{2}/.test(rawTime)) {
    return rawTime.slice(0, 10);
  }
  return null;
}

export function normalizeBars(rawBars: ShareHubCandleRow[]): NormalizedBar[] {
  // Never alias close to LTP; absent numeric fields remain strictly null.
  return rawBars.map((row) => ({
    date: timestampToIsoDate(row.time),
    open: numOrNull(row.open),
    high: numOrNull(row.high),
    low: numOrNull(row.low),
    close: numOrNull(row.close),
    volume: numOrNull(row.volume),
  }));
}

async function fetchCandles(
  symbol: string,
  timeParam: '5Y' | 'ALL',
): Promise<{
  ok: boolean;
  url: string;
  status: number | null;
  bytes: Buffer | null;
  bars: NormalizedBar[] | null;
  error: string | null;
}> {
  const url = `${CANDLE_BASE_URL}/${encodeURIComponent(symbol)}?time=${timeParam}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'moat-history/1.0',
      },
    });
    const bytes = Buffer.from(await res.arrayBuffer());
    if (!res.ok) {
      return { ok: false, url, status: res.status, bytes, bars: null, error: `HTTP ${res.status}` };
    }
    const parsed = JSON.parse(bytes.toString('utf8')) as ShareHubCandleResponse | ShareHubCandleRow[];
    const rawArr = Array.isArray(parsed)
      ? parsed
      : parsed && Array.isArray(parsed.data)
      ? parsed.data
      : null;
    if (rawArr === null) {
      return {
        ok: false,
        url,
        status: res.status,
        bytes,
        bars: null,
        error: 'Unexpected response payload: missing data array',
      };
    }
    return { ok: true, url, status: res.status, bytes, bars: normalizeBars(rawArr), error: null };
  } catch (err) {
    return {
      ok: false,
      url,
      status: null,
      bytes: null,
      bars: null,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

function loadExistingMeta(metaPath: string, date: string): HistoryMetaFile {
  const defaultWarnings = [
    'Prices are UNADJUSTED; ShareHub isAdjust is non-functional.',
    'time=5Y returns daily bars; time=ALL returns MONTHLY bars (stored separately with granularity: "MONTHLY").',
    'Symbols containing "/" (e.g. GBILD86/87) are URL-encoded in requests and sanitized with "_" in filenames.',
    'Numeric-code entries (e.g. 000011, 00002) are legacy ShareHub promoter codes (not leaked security_id values); they are never skipped.',
  ];
  if (existsSync(metaPath)) {
    try {
      const parsed = JSON.parse(readFileSync(metaPath, 'utf8')) as Partial<HistoryMetaFile>;
      const runs = Array.isArray(parsed.runs) ? parsed.runs : [];
      const existingWarnings = Array.isArray(parsed.warnings) ? parsed.warnings : [];
      const mergedWarnings = Array.from(new Set([...defaultWarnings, ...existingWarnings]));
      return {
        date,
        updated_at: new Date().toISOString(),
        price_basis: 'UNADJUSTED',
        endpoint_note:
          'Using /data/api/v1/price-history/graph/candle/{symbol} (HTTP 200); /live/api/v1/price-history/graph/candle/{symbol} returns HTTP 404.',
        warnings: mergedWarnings,
        counts_by_instrument_class: emptyClassCounts(),
        zero_bar_counts: {
          daily: 0,
          monthly: 0,
          daily_by_class: emptyClassCounts(),
          monthly_by_class: emptyClassCounts(),
        },
        runs,
        failures: Array.isArray(parsed.failures) ? parsed.failures : [],
      };
    } catch {
      // Fall through to fresh envelope if existing meta is unreadable.
    }
  }
  return {
    date,
    updated_at: new Date().toISOString(),
    price_basis: 'UNADJUSTED',
    endpoint_note:
      'Using /data/api/v1/price-history/graph/candle/{symbol} (HTTP 200); /live/api/v1/price-history/graph/candle/{symbol} returns HTTP 404.',
    warnings: defaultWarnings,
    counts_by_instrument_class: emptyClassCounts(),
    zero_bar_counts: {
      daily: 0,
      monthly: 0,
      daily_by_class: emptyClassCounts(),
      monthly_by_class: emptyClassCounts(),
    },
    runs: [],
    failures: [],
  };
}

function writeGithubOutput(key: string, value: string | number): void {
  const outputPath = process.env.GITHUB_OUTPUT;
  if (!outputPath) return;
  try {
    appendFileSync(outputPath, `${key}=${String(value)}\n`, 'utf8');
  } catch {
    // Non-fatal outside GitHub Actions.
  }
}

async function main(): Promise<void> {
  const symbolsPerRunRaw = Number.parseInt(process.env.SYMBOLS_PER_RUN ?? '100', 10);
  const offsetRaw = Number.parseInt(process.env.OFFSET ?? '0', 10);
  const symbolsPerRun = Number.isFinite(symbolsPerRunRaw) && symbolsPerRunRaw > 0 ? symbolsPerRunRaw : 100;
  const offset = Number.isFinite(offsetRaw) && offsetRaw >= 0 ? offsetRaw : 0;

  const targetDate = getNepalDateIso();
  const runStartedAt = new Date().toISOString();

  const masterPath = path.join(process.cwd(), 'data', 'securities', 'master.json');
  const dailyDir = path.join(process.cwd(), 'data', 'history', 'daily');
  const monthlyDir = path.join(process.cwd(), 'data', 'history', 'monthly');
  const metaDir = path.join(process.cwd(), 'data', 'meta');
  ensureDir(dailyDir);
  ensureDir(monthlyDir);
  ensureDir(metaDir);
  const metaPath = path.join(metaDir, `history-${targetDate}.json`);

  const meta = loadExistingMeta(metaPath, targetDate);

  if (!existsSync(masterPath)) {
    const err = `Missing ${masterPath}; run scripts/fetch-securities.ts first.`;
    const failure: HistoryFailureRecord = {
      pass: 'daily',
      symbol: '*',
      instrument_class: 'unknown',
      url: masterPath,
      http_status: null,
      error: err,
      at: new Date().toISOString(),
    };
    meta.runs.push({
      fetched_at: runStartedAt,
      offset,
      symbols_per_run: symbolsPerRun,
      slice_size: 0,
      master_total: 0,
      daily_ok: 0,
      daily_empty: 0,
      daily_failed: 1,
      monthly_ok: 0,
      monthly_empty: 0,
      monthly_failed: 0,
      counts_by_instrument_class: emptyClassCounts(),
      zero_bar_counts: {
        daily: 0,
        monthly: 0,
        daily_by_class: emptyClassCounts(),
        monthly_by_class: emptyClassCounts(),
      },
      failures: [failure],
    });
    meta.failures.push(failure);
    const derived = deriveArchiveStatsFromDisk(dailyDir, monthlyDir);
    meta.counts_by_instrument_class = derived.counts_by_instrument_class;
    meta.zero_bar_counts = derived.zero_bar_counts;
    meta.warnings = Array.from(new Set([...meta.warnings, ...derived.warnings]));
    meta.updated_at = new Date().toISOString();
    writeFileSync(metaPath, JSON.stringify(meta, null, 2) + '\n', 'utf8');
    writeGithubOutput('daily_ok', 0);
    console.log(JSON.stringify({ status: 'failed', error: err, meta_path: `data/meta/history-${targetDate}.json` }));
    process.exit(0);
  }

  const master = JSON.parse(readFileSync(masterPath, 'utf8')) as MasterFileShape;
  const allEntries = (Array.isArray(master.securities) ? master.securities : [])
    .map((entry) => {
      const symbol = typeof entry?.symbol === 'string' ? entry.symbol.trim() : '';
      const sourceInstrumentType =
        typeof entry?.instrument_type === 'string' ? entry.instrument_type : null;
      const name = typeof entry?.name === 'string' ? entry.name : null;
      return {
        symbol,
        name,
        source_instrument_type: sourceInstrumentType,
        instrument_class: classifyInstrument(entry ?? {}),
      };
    })
    .filter((item) => item.symbol.length > 0);

  const slice = allEntries.slice(offset, offset + symbolsPerRun);
  const runClassCounts = emptyClassCounts();
  const dailyZeroByClass = emptyClassCounts();
  const monthlyZeroByClass = emptyClassCounts();
  const warningSet = new Set(meta.warnings);
  for (const item of slice) {
    runClassCounts[item.instrument_class]++;
    if (item.instrument_class === 'unknown' && typeof item.name === 'string' && item.name.trim().length > 0) {
      warningSet.add(
        `Unexpected "unknown" instrument_class for ${item.symbol} despite non-empty name="${item.name.trim()}" (source_instrument_type=${JSON.stringify(item.source_instrument_type)}). Check that master.json fields are reaching classifyInstrument().`,
      );
    }
    const disagreement = detectLabelDisagreement(
      item.symbol,
      item.name,
      item.source_instrument_type,
      item.instrument_class,
    );
    if (disagreement) {
      warningSet.add(disagreement);
    }
  }
  meta.warnings = Array.from(warningSet);

  const runFailures: HistoryFailureRecord[] = [];
  let dailyOk = 0;
  let dailyEmpty = 0;
  let dailyFailed = 0;
  let monthlyOk = 0;
  let monthlyEmpty = 0;
  let monthlyFailed = 0;

  // Pass 1: Daily bars (time=5Y) -> data/history/daily/{symbol}.json
  for (let i = 0; i < slice.length; i++) {
    const { symbol, instrument_class, source_instrument_type } = slice[i];
    const res = await fetchCandles(symbol, '5Y');
    if (!res.ok || !res.bytes || res.bars === null) {
      dailyFailed++;
      runFailures.push({
        pass: 'daily',
        symbol,
        instrument_class,
        url: res.url,
        http_status: res.status,
        error: res.error ?? 'Unknown fetch error',
        at: new Date().toISOString(),
      });
    } else {
      const payload: HistoryOutputFile = {
        symbol,
        instrument_class,
        source_instrument_type,
        granularity: 'DAILY',
        fetched_at: new Date().toISOString(),
        source_url: res.url,
        raw_sha256: sha256Hex(res.bytes),
        bar_count: res.bars.length,
        price_basis: 'UNADJUSTED',
        bars: res.bars,
      };
      writeFileSync(
        path.join(dailyDir, `${safeSymbolFilename(symbol)}.json`),
        JSON.stringify(payload, null, 2) + '\n',
        'utf8',
      );
      dailyOk++;
      if (res.bars.length === 0) {
        dailyEmpty++;
        dailyZeroByClass[instrument_class]++;
      }
    }
    if (i < slice.length - 1) {
      await sleep(SLEEP_BETWEEN_SYMBOLS_MS);
    }
  }

  // Pass 2: Monthly bars (time=ALL) -> data/history/monthly/{symbol}.json
  for (let i = 0; i < slice.length; i++) {
    const { symbol, instrument_class, source_instrument_type } = slice[i];
    const res = await fetchCandles(symbol, 'ALL');
    if (!res.ok || !res.bytes || res.bars === null) {
      monthlyFailed++;
      runFailures.push({
        pass: 'monthly',
        symbol,
        instrument_class,
        url: res.url,
        http_status: res.status,
        error: res.error ?? 'Unknown fetch error',
        at: new Date().toISOString(),
      });
    } else {
      const payload: HistoryOutputFile = {
        symbol,
        instrument_class,
        source_instrument_type,
        granularity: 'MONTHLY',
        fetched_at: new Date().toISOString(),
        source_url: res.url,
        raw_sha256: sha256Hex(res.bytes),
        bar_count: res.bars.length,
        price_basis: 'UNADJUSTED',
        bars: res.bars,
      };
      writeFileSync(
        path.join(monthlyDir, `${safeSymbolFilename(symbol)}.json`),
        JSON.stringify(payload, null, 2) + '\n',
        'utf8',
      );
      monthlyOk++;
      if (res.bars.length === 0) {
        monthlyEmpty++;
        monthlyZeroByClass[instrument_class]++;
      }
    }
    if (i < slice.length - 1) {
      await sleep(SLEEP_BETWEEN_SYMBOLS_MS);
    }
  }

  const runZeroBarCounts: ZeroBarCounts = {
    daily: dailyEmpty,
    monthly: monthlyEmpty,
    daily_by_class: dailyZeroByClass,
    monthly_by_class: monthlyZeroByClass,
  };

  const runSummary: HistoryRunSummary = {
    fetched_at: runStartedAt,
    offset,
    symbols_per_run: symbolsPerRun,
    slice_size: slice.length,
    master_total: allEntries.length,
    daily_ok: dailyOk,
    daily_empty: dailyEmpty,
    daily_failed: dailyFailed,
    monthly_ok: monthlyOk,
    monthly_empty: monthlyEmpty,
    monthly_failed: monthlyFailed,
    counts_by_instrument_class: runClassCounts,
    zero_bar_counts: runZeroBarCounts,
    failures: runFailures,
  };
  meta.runs.push(runSummary);
  // Re-derive top-level aggregates from actual files on disk so re-runs never double-count.
  const derived = deriveArchiveStatsFromDisk(dailyDir, monthlyDir);
  meta.counts_by_instrument_class = derived.counts_by_instrument_class;
  meta.zero_bar_counts = derived.zero_bar_counts;
  meta.warnings = Array.from(new Set([...meta.warnings, ...derived.warnings]));
  meta.failures.push(...runFailures);
  meta.updated_at = new Date().toISOString();
  writeFileSync(metaPath, JSON.stringify(meta, null, 2) + '\n', 'utf8');

  writeGithubOutput('daily_ok', dailyOk);
  writeGithubOutput('monthly_ok', monthlyOk);

  console.log(
    JSON.stringify({
      status: dailyFailed === 0 && monthlyFailed === 0 ? 'ok' : 'partial',
      date: targetDate,
      offset,
      symbols_per_run: symbolsPerRun,
      slice_size: slice.length,
      master_total: allEntries.length,
      daily_ok: dailyOk,
      daily_empty: dailyEmpty,
      daily_failed: dailyFailed,
      monthly_ok: monthlyOk,
      monthly_empty: monthlyEmpty,
      monthly_failed: monthlyFailed,
      counts_by_instrument_class: derived.counts_by_instrument_class,
      zero_bar_counts: derived.zero_bar_counts,
      daily_file_count: derived.dailyFileCount,
      meta_path: `data/meta/history-${targetDate}.json`,
    }),
  );
  process.exit(0);
}

const isDirectRun =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  main().catch((err) => {
    const message = err instanceof Error ? err.message : String(err);
    const targetDate = getNepalDateIso();
    const metaDir = path.join(process.cwd(), 'data', 'meta');
    try {
      ensureDir(metaDir);
      const metaPath = path.join(metaDir, `history-${targetDate}.json`);
      const meta = loadExistingMeta(metaPath, targetDate);
      const failure: HistoryFailureRecord = {
        pass: 'daily',
        symbol: '*',
        instrument_class: 'unknown',
        url: CANDLE_BASE_URL,
        http_status: null,
        error: message,
        at: new Date().toISOString(),
      };
      meta.failures.push(failure);
      const dailyDir = path.join(process.cwd(), 'data', 'history', 'daily');
      const monthlyDir = path.join(process.cwd(), 'data', 'history', 'monthly');
      const derived = deriveArchiveStatsFromDisk(dailyDir, monthlyDir);
      meta.counts_by_instrument_class = derived.counts_by_instrument_class;
      meta.zero_bar_counts = derived.zero_bar_counts;
      meta.warnings = Array.from(new Set([...meta.warnings, ...derived.warnings]));
      meta.updated_at = new Date().toISOString();
      writeFileSync(metaPath, JSON.stringify(meta, null, 2) + '\n', 'utf8');
    } catch (writeErr) {
      console.error('[fetch-history] failed to write failure meta:', writeErr);
    }
    writeGithubOutput('daily_ok', 0);
    console.error('[fetch-history] unexpected error:', err);
    process.exit(0);
  });
}
