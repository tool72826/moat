import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const UPSTREAM_REPO = 'viking303/nepse-data';
const UPSTREAM_BRANCH = 'main';
const REMOTE_DIR = 'nepse_daily_floorsheet';
const API_BASE_URL = `https://api.github.com/repos/${UPSTREAM_REPO}`;
const RAW_BASE_URL = `https://raw.githubusercontent.com/${UPSTREAM_REPO}/${UPSTREAM_BRANCH}`;

const FETCH_DELAY_MS = 400;
const FETCH_TIMEOUT_MS = 30_000;
const USER_AGENT = 'nepse-data-collector/2.0 (+floorsheet-two-tier)';

const INTER_SOURCE_HOLE = {
  start: '2026-04-22',
  end: '2026-07-19',
  status: 'UNKNOWN',
  note: 'Inter-source hole between prior archive end and viking303 floorsheet start (2026-07-20).',
} as const;

const KNOWN_UNEXPLAINED_GAPS = new Set<string>(['2026-12-02']);

const ROOT_DIR = process.env.ENGINE_DATA_DIR?.trim() || process.cwd();
const OUT_TIER1_DIR = path.join(ROOT_DIR, 'data', 'floorsheet');
const OUT_TIER2_DIR = path.join(OUT_TIER1_DIR, 'pairs');
const COVERAGE_PATH = path.join(OUT_TIER1_DIR, 'coverage.json');

interface GitTreeItem {
  path?: string;
  mode?: string;
  type?: string;
  sha?: string;
  size?: number;
}

interface GitTreeResponse {
  sha?: string;
  truncated?: boolean;
  tree?: GitTreeItem[];
}

interface RemoteFloorsheetFile {
  date: string;
  path: string;
  blob_sha: string | null;
  size: number;
  source_url: string;
}

interface BrokerTotal {
  broker: number;
  buy_amt: number;
  sell_amt: number;
  buy_qty: number;
  sell_qty: number;
  trades: number;
}

interface SymbolTotal {
  symbol: string;
  turnover: number;
  volume: number;
  trades: number;
  vwap_from_trades: number | null;
  distinct_buyers: number;
  distinct_sellers: number;
}

/** Tuple: [broker, symbol_idx, buy_amt, sell_amt, buy_qty, sell_qty, trades] */
type BrokerSymbolTuple = [number, number, number, number, number, number, number];

interface FloorsheetMetaBase {
  source_url: string;
  raw_sha256: string;
  raw_bytes: number;
  upstream_blob_sha: string | null;
  upstream_commit_sha: string | null;
  row_count: number;
  skipped_rows: number;
  licence: 'UNKNOWN';
  has_time_column: boolean;
  aggregation: 'trade-level, NOT order-level';
  trades_counting: 'leg-level on broker_totals and broker_symbol (buy leg + sell leg); trade-level on symbol_totals';
  headers: string[];
  fetched_at: string;
}

interface FloorsheetTier1Doc {
  date: string;
  meta: FloorsheetMetaBase & {
    tier: 1;
    tier2_file: string;
  };
  broker_totals: BrokerTotal[];
  symbol_totals: SymbolTotal[];
}

interface FloorsheetTier2Doc {
  date: string;
  meta: FloorsheetMetaBase & {
    tier: 2;
    encoding: 'tuple:[broker,symbol_idx,buy_amt,sell_amt,buy_qty,sell_qty,trades]';
    pair_filter: 'amount > 0';
    symbol_count: number;
    pair_count: number;
  };
  symbols: string[];
  pairs: BrokerSymbolTuple[];
}

interface CoverageEntry {
  date: string;
  day_of_week: string;
  status: 'present' | 'absent';
  gap_reason?: 'UNEXPLAINED' | 'UNKNOWN';
}

interface CliOptions {
  dryRun: boolean;
  coverageOnly: boolean;
  skipExisting: boolean;
  dateFilter: string | null;
  limit: number | null;
}

function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {
    dryRun: false,
    coverageOnly: false,
    skipExisting: true,
    dateFilter: null,
    limit: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run' || arg === '--probe') opts.dryRun = true;
    else if (arg === '--coverage-only') opts.coverageOnly = true;
    else if (arg === '--no-skip-existing' || arg === '--force') opts.skipExisting = false;
    else if (arg === '--skip-existing') opts.skipExisting = true;
    else if (arg === '--date' && argv[i + 1]) opts.dateFilter = argv[++i].trim();
    else if (arg === '--limit' && argv[i + 1]) {
      const n = Number(argv[++i]);
      if (Number.isFinite(n) && n > 0) opts.limit = Math.floor(n);
    }
  }
  return opts;
}

function sha256Hex(input: Buffer | string): string {
  return createHash('sha256').update(input).digest('hex');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function ensureDir(dirPath: string): void {
  if (!existsSync(dirPath)) {
    mkdirSync(dirPath, { recursive: true });
  }
}

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function round4(n: number): number {
  return Number(n.toFixed(4));
}

function githubHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': USER_AGENT,
    Accept: 'application/vnd.github+json',
  };
  const token = process.env.GITHUB_TOKEN?.trim();
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function fetchBuffer(url: string, headers: Record<string, string> = {}): Promise<Buffer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { 'User-Agent': USER_AGENT, ...headers },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} fetching ${url}`);
    }
    const ab = await res.arrayBuffer();
    return Buffer.from(ab);
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson<T>(url: string, headers: Record<string, string> = {}): Promise<T> {
  const buf = await fetchBuffer(url, headers);
  return JSON.parse(buf.toString('utf8')) as T;
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') inQuotes = true;
    else if (ch === ',') {
      out.push(field);
      field = '';
    } else {
      field += ch;
    }
  }
  out.push(field);
  return out;
}

async function listUpstreamFloorsheetFiles(): Promise<{
  commitSha: string | null;
  truncated: boolean;
  files: RemoteFloorsheetFile[];
}> {
  const url = `${API_BASE_URL}/git/trees/${UPSTREAM_BRANCH}?recursive=1`;
  const data = await fetchJson<GitTreeResponse>(url, githubHeaders());
  if (!Array.isArray(data.tree)) {
    throw new Error(`Unexpected GitHub trees response from ${url}`);
  }
  const re = new RegExp(`^${REMOTE_DIR}/floorsheet_(\\d{4}-\\d{2}-\\d{2})\\.csv$`);
  const files: RemoteFloorsheetFile[] = [];
  for (const item of data.tree) {
    if (item.type !== 'blob' || typeof item.path !== 'string') continue;
    const m = item.path.match(re);
    if (!m) continue;
    files.push({
      date: m[1],
      path: item.path,
      blob_sha: typeof item.sha === 'string' ? item.sha : null,
      size: typeof item.size === 'number' ? item.size : 0,
      source_url: `${RAW_BASE_URL}/${item.path}`,
    });
  }
  files.sort((a, b) => a.date.localeCompare(b.date));
  return {
    commitSha: typeof data.sha === 'string' ? data.sha : null,
    truncated: Boolean(data.truncated),
    files,
  };
}

function aggregateFloorsheetCsv(params: {
  file: RemoteFloorsheetFile;
  rawBuf: Buffer;
  commitSha: string | null;
  fetchedAt: string;
}): { tier1: FloorsheetTier1Doc; tier2: FloorsheetTier2Doc } {
  const { file, rawBuf, commitSha, fetchedAt } = params;
  const rawSha = sha256Hex(rawBuf);
  const rawText = rawBuf.toString('utf8');
  const text = rawText.charCodeAt(0) === 0xfeff ? rawText.slice(1) : rawText;
  const lines = text.split(/\r?\n/);

  let headerLineIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim().length > 0) {
      headerLineIdx = i;
      break;
    }
  }
  if (headerLineIdx === -1) {
    throw new Error(`Empty floorsheet CSV for ${file.date}`);
  }

  const headers = parseCsvLine(lines[headerLineIdx]).map((h) => h.trim());
  const idxSym = headers.findIndex((h) => /^symbol$/i.test(h) || /stock\s*symbol/i.test(h));
  const idxBuy = headers.findIndex((h) => /^buyer$/i.test(h) || /buyer\s*broker/i.test(h));
  const idxSell = headers.findIndex((h) => /^seller$/i.test(h) || /seller\s*broker/i.test(h));
  const idxQty = headers.findIndex((h) => /^(qty|quantity)$/i.test(h));
  const idxAmt = headers.findIndex((h) => /^amount$/i.test(h));
  const hasTimeColumn = headers.some((h) => /time/i.test(h));

  if (idxSym < 0 || idxBuy < 0 || idxSell < 0 || idxQty < 0 || idxAmt < 0) {
    throw new Error(
      `Unexpected floorsheet CSV headers for ${file.date}: ${JSON.stringify(headers)}`,
    );
  }

  const brokerMap = new Map<number, BrokerTotal>();
  const symbolMap = new Map<
    string,
    {
      symbol: string;
      turnover: number;
      volume: number;
      trades: number;
      buyers: Set<number>;
      sellers: Set<number>;
    }
  >();
  const pairMap = new Map<
    string,
    {
      broker: number;
      symbol: string;
      buy_amt: number;
      sell_amt: number;
      buy_qty: number;
      sell_qty: number;
      trades: number;
    }
  >();

  const getBroker = (broker: number): BrokerTotal => {
    let entry = brokerMap.get(broker);
    if (!entry) {
      entry = { broker, buy_amt: 0, sell_amt: 0, buy_qty: 0, sell_qty: 0, trades: 0 };
      brokerMap.set(broker, entry);
    }
    return entry;
  };

  let rowCount = 0;
  let skippedRows = 0;

  for (let i = headerLineIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim().length === 0) continue;
    const cols = parseCsvLine(line);
    const symbol = (cols[idxSym] ?? '').trim().toUpperCase();
    const buyer = Number((cols[idxBuy] ?? '').trim());
    const seller = Number((cols[idxSell] ?? '').trim());
    const qty = Number((cols[idxQty] ?? '').trim());
    const amt = Number((cols[idxAmt] ?? '').trim());

    if (
      !symbol ||
      !Number.isFinite(buyer) ||
      !Number.isFinite(seller) ||
      !Number.isFinite(qty) ||
      !Number.isFinite(amt)
    ) {
      skippedRows++;
      continue;
    }

    rowCount++;

    const bObj = getBroker(buyer);
    bObj.buy_amt += amt;
    bObj.buy_qty += qty;
    bObj.trades += 1;

    const sObj = getBroker(seller);
    sObj.sell_amt += amt;
    sObj.sell_qty += qty;
    sObj.trades += 1;

    let symObj = symbolMap.get(symbol);
    if (!symObj) {
      symObj = {
        symbol,
        turnover: 0,
        volume: 0,
        trades: 0,
        buyers: new Set<number>(),
        sellers: new Set<number>(),
      };
      symbolMap.set(symbol, symObj);
    }
    symObj.turnover += amt;
    symObj.volume += qty;
    symObj.trades += 1;
    if (buyer > 0) symObj.buyers.add(buyer);
    if (seller > 0) symObj.sellers.add(seller);

    if (amt > 0) {
      const kb = `${buyer}|${symbol}`;
      let pb = pairMap.get(kb);
      if (!pb) {
        pb = { broker: buyer, symbol, buy_amt: 0, sell_amt: 0, buy_qty: 0, sell_qty: 0, trades: 0 };
        pairMap.set(kb, pb);
      }
      pb.buy_amt += amt;
      pb.buy_qty += qty;
      pb.trades += 1;

      const ks = `${seller}|${symbol}`;
      let ps = pairMap.get(ks);
      if (!ps) {
        ps = { broker: seller, symbol, buy_amt: 0, sell_amt: 0, buy_qty: 0, sell_qty: 0, trades: 0 };
        pairMap.set(ks, ps);
      }
      ps.sell_amt += amt;
      ps.sell_qty += qty;
      ps.trades += 1;
    }
  }

  const broker_totals: BrokerTotal[] = [...brokerMap.values()]
    .sort((a, b) => a.broker - b.broker)
    .map((o) => ({
      broker: o.broker,
      buy_amt: round2(o.buy_amt),
      sell_amt: round2(o.sell_amt),
      buy_qty: o.buy_qty,
      sell_qty: o.sell_qty,
      trades: o.trades,
    }));

  const symbol_totals: SymbolTotal[] = [...symbolMap.values()]
    .sort((a, b) => a.symbol.localeCompare(b.symbol))
    .map((o) => ({
      symbol: o.symbol,
      turnover: round2(o.turnover),
      volume: o.volume,
      trades: o.trades,
      vwap_from_trades: o.volume > 0 ? round4(o.turnover / o.volume) : null,
      distinct_buyers: o.buyers.size,
      distinct_sellers: o.sellers.size,
    }));

  const symbols = symbol_totals.map((s) => s.symbol);
  const symbolIdxMap = new Map<string, number>();
  symbols.forEach((s, idx) => symbolIdxMap.set(s, idx));

  const pairs: BrokerSymbolTuple[] = [...pairMap.values()]
    .sort((a, b) => a.broker - b.broker || a.symbol.localeCompare(b.symbol))
    .map((o) => [
      o.broker,
      symbolIdxMap.get(o.symbol) ?? -1,
      round2(o.buy_amt),
      round2(o.sell_amt),
      o.buy_qty,
      o.sell_qty,
      o.trades,
    ]);

  const metaBase: FloorsheetMetaBase = {
    source_url: file.source_url,
    raw_sha256: rawSha,
    raw_bytes: rawBuf.length,
    upstream_blob_sha: file.blob_sha,
    upstream_commit_sha: commitSha,
    row_count: rowCount,
    skipped_rows: skippedRows,
    licence: 'UNKNOWN',
    has_time_column: hasTimeColumn,
    aggregation: 'trade-level, NOT order-level',
    trades_counting:
      'leg-level on broker_totals and broker_symbol (buy leg + sell leg); trade-level on symbol_totals',
    headers,
    fetched_at: fetchedAt,
  };

  return {
    tier1: {
      date: file.date,
      meta: {
        ...metaBase,
        tier: 1,
        tier2_file: `data/floorsheet/pairs/${file.date}.json`,
      },
      broker_totals,
      symbol_totals,
    },
    tier2: {
      date: file.date,
      meta: {
        ...metaBase,
        tier: 2,
        encoding: 'tuple:[broker,symbol_idx,buy_amt,sell_amt,buy_qty,sell_qty,trades]',
        pair_filter: 'amount > 0',
        symbol_count: symbols.length,
        pair_count: pairs.length,
      },
      symbols,
      pairs,
    },
  };
}

function buildCoverageDoc(params: {
  files: RemoteFloorsheetFile[];
  commitSha: string | null;
  fetchedAt: string;
}) {
  const { files, commitSha, fetchedAt } = params;
  const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const presentSet = new Set(files.map((f) => f.date));
  const sortedDates = [...presentSet].sort();
  const minDate = sortedDates[0] ?? null;
  const maxDate = sortedDates[sortedDates.length - 1] ?? null;

  const calendar: CoverageEntry[] = [];
  const gaps: Array<{ date: string; day_of_week: string; status: 'UNEXPLAINED' | 'UNKNOWN' }> = [];

  if (minDate && maxDate) {
    const cur = new Date(`${minDate}T00:00:00Z`);
    const end = new Date(`${maxDate}T00:00:00Z`);
    while (cur <= end) {
      const dow = cur.getUTCDay();
      const iso = cur.toISOString().slice(0, 10);
      if (dow >= 1 && dow <= 5) {
        if (presentSet.has(iso)) {
          calendar.push({ date: iso, day_of_week: DOW[dow], status: 'present' });
        } else {
          const reason: 'UNEXPLAINED' | 'UNKNOWN' = KNOWN_UNEXPLAINED_GAPS.has(iso)
            ? 'UNEXPLAINED'
            : 'UNKNOWN';
          calendar.push({ date: iso, day_of_week: DOW[dow], status: 'absent', gap_reason: reason });
          gaps.push({ date: iso, day_of_week: DOW[dow], status: reason });
        }
      }
      cur.setUTCDate(cur.getUTCDate() + 1);
    }
  }

  const weekendPresent = sortedDates.filter((d) => {
    const dow = new Date(`${d}T00:00:00Z`).getUTCDay();
    return dow === 0 || dow === 6;
  });

  const totalRawBytes = files.reduce((acc, f) => acc + f.size, 0);

  return {
    schema_version: '2.0',
    dataset: 'floorsheet_daily_aggregates_coverage',
    source_repo: UPSTREAM_REPO,
    source_branch: UPSTREAM_BRANCH,
    source_dir: REMOTE_DIR,
    upstream_commit_sha: commitSha,
    licence: 'UNKNOWN',
    has_time_column: false,
    aggregation: 'trade-level, NOT order-level',
    tiers: {
      tier1: 'data/floorsheet/YYYY-MM-DD.json (broker_totals[], symbol_totals[] w/ distinct_buyers/distinct_sellers)',
      tier2: 'data/floorsheet/pairs/YYYY-MM-DD.json (symbols[] + tuple [broker,symbol_idx,buy_amt,sell_amt,buy_qty,sell_qty,trades])',
    },
    fetched_at: fetchedAt,
    date_range: {
      min_present_date: minDate,
      max_present_date: maxDate,
    },
    counts: {
      present_files: files.length,
      expected_mon_fri_dates: calendar.length,
      gap_count: gaps.length,
      weekend_files_present: weekendPresent.length,
      raw_csv_total_bytes: totalRawBytes,
    },
    inter_source_hole: INTER_SOURCE_HOLE,
    weekend_files: weekendPresent,
    gaps_verbatim: gaps.map((g) => g.date),
    gaps,
    expected_mon_fri: calendar,
  };
}

function readExistingUpstreamBlobSha(filePath: string): string | null {
  if (!existsSync(filePath)) return null;
  try {
    const doc = JSON.parse(readFileSync(filePath, 'utf8')) as {
      meta?: { upstream_blob_sha?: string | null };
    };
    return doc.meta?.upstream_blob_sha ?? null;
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  const fetchedAt = new Date().toISOString();
  const { commitSha, truncated, files } = await listUpstreamFloorsheetFiles();

  if (truncated) {
    console.warn(`WARNING: GitHub trees API response was truncated for ${UPSTREAM_REPO}.`);
  }

  const coverageDoc = buildCoverageDoc({ files, commitSha, fetchedAt });

  if (opts.coverageOnly) {
    ensureDir(OUT_TIER1_DIR);
    writeFileSync(COVERAGE_PATH, `${JSON.stringify(coverageDoc, null, 2)}\n`, 'utf8');
    console.log(
      JSON.stringify(
        {
          mode: 'coverage-only',
          output_file: path.relative(ROOT_DIR, COVERAGE_PATH),
          present_files: coverageDoc.counts.present_files,
          expected_mon_fri_dates: coverageDoc.counts.expected_mon_fri_dates,
          gap_count: coverageDoc.counts.gap_count,
          gaps_verbatim: coverageDoc.gaps_verbatim,
          inter_source_hole: coverageDoc.inter_source_hole,
        },
        null,
        2,
      ),
    );
    return;
  }

  let targets = files;
  if (opts.dateFilter) {
    targets = files.filter((f) => f.date === opts.dateFilter);
    if (targets.length === 0) {
      throw new Error(`Requested date ${opts.dateFilter} not found in ${UPSTREAM_REPO}/${REMOTE_DIR}`);
    }
  } else if (opts.dryRun) {
    const bySize = [...files].sort((a, b) => a.size - b.size);
    targets = bySize.length > 0 ? [bySize[Math.floor(bySize.length / 2)]] : [];
  }

  if (opts.limit !== null) {
    targets = targets.slice(0, opts.limit);
  }

  if (opts.dryRun) {
    if (targets.length === 0) {
      console.log(JSON.stringify({ mode: 'dry-run', files_found: 0 }, null, 2));
      return;
    }
    const sample = targets[0];
    const rawBuf = await fetchBuffer(sample.source_url);
    const { tier1, tier2 } = aggregateFloorsheetCsv({ file: sample, rawBuf, commitSha, fetchedAt });
    const t1Bytes = Buffer.byteLength(JSON.stringify(tier1), 'utf8');
    const t2Bytes = Buffer.byteLength(JSON.stringify(tier2), 'utf8');
    const totalRawBytes = coverageDoc.counts.raw_csv_total_bytes;
    const scale = sample.size > 0 ? totalRawBytes / sample.size : files.length;
    console.log(
      JSON.stringify(
        {
          mode: 'dry-run',
          files_found: files.length,
          raw_csv_total_bytes: totalRawBytes,
          sample_date: sample.date,
          sample_raw_bytes: rawBuf.length,
          sample_row_count: tier1.meta.row_count,
          sample_has_time_column: tier1.meta.has_time_column,
          sample_counts: {
            broker_totals: tier1.broker_totals.length,
            symbol_totals: tier1.symbol_totals.length,
            symbols_index: tier2.symbols.length,
            pairs_tuple: tier2.pairs.length,
          },
          one_day_actual_bytes: {
            tier1: t1Bytes,
            tier2: t2Bytes,
            combined: t1Bytes + t2Bytes,
          },
          estimate_scaled_by_raw_bytes: {
            tier1: Math.round(t1Bytes * scale),
            tier2: Math.round(t2Bytes * scale),
            combined: Math.round((t1Bytes + t2Bytes) * scale),
            prior_single_tier_object_json_note: '121,394,947 B (~121.4 MB) was estimate_scaled_by_raw_bytes from 2026-07-29 single-tier object JSON',
          },
          gap_count: coverageDoc.counts.gap_count,
          gaps_verbatim: coverageDoc.gaps_verbatim,
          inter_source_hole: coverageDoc.inter_source_hole,
        },
        null,
        2,
      ),
    );
    return;
  }

  ensureDir(OUT_TIER1_DIR);
  ensureDir(OUT_TIER2_DIR);
  writeFileSync(COVERAGE_PATH, `${JSON.stringify(coverageDoc, null, 2)}\n`, 'utf8');

  let written = 0;
  let skipped = 0;
  let totalTier1Bytes = 0;
  let totalTier2Bytes = 0;
  let totalRows = 0;
  let totalSkippedRows = 0;
  let firstDayReport: {
    date: string;
    raw_bytes: number;
    tier1_bytes: number;
    tier2_bytes: number;
    estimate_scaled_by_raw_bytes: { tier1: number; tier2: number; combined: number };
  } | null = null;

  for (let i = 0; i < targets.length; i++) {
    const file = targets[i];
    const out1 = path.join(OUT_TIER1_DIR, `${file.date}.json`);
    const out2 = path.join(OUT_TIER2_DIR, `${file.date}.json`);
    if (opts.skipExisting && file.blob_sha) {
      const sha1 = readExistingUpstreamBlobSha(out1);
      const sha2 = readExistingUpstreamBlobSha(out2);
      if (sha1 === file.blob_sha && sha2 === file.blob_sha) {
        skipped++;
        continue;
      }
    }

    if (written > 0) {
      await sleep(FETCH_DELAY_MS);
    }

    const rawBuf = await fetchBuffer(file.source_url);
    const { tier1, tier2 } = aggregateFloorsheetCsv({ file, rawBuf, commitSha, fetchedAt });
    const payload1 = JSON.stringify(tier1);
    const payload2 = JSON.stringify(tier2);
    const b1 = Buffer.byteLength(payload1, 'utf8');
    const b2 = Buffer.byteLength(payload2, 'utf8');
    writeFileSync(out1, payload1, 'utf8');
    writeFileSync(out2, payload2, 'utf8');

    written++;
    totalTier1Bytes += b1;
    totalTier2Bytes += b2;
    totalRows += tier1.meta.row_count;
    totalSkippedRows += tier1.meta.skipped_rows;

    if (!firstDayReport) {
      const scale = rawBuf.length > 0 ? coverageDoc.counts.raw_csv_total_bytes / rawBuf.length : files.length;
      firstDayReport = {
        date: file.date,
        raw_bytes: rawBuf.length,
        tier1_bytes: b1,
        tier2_bytes: b2,
        estimate_scaled_by_raw_bytes: {
          tier1: Math.round(b1 * scale),
          tier2: Math.round(b2 * scale),
          combined: Math.round((b1 + b2) * scale),
        },
      };
      console.log(JSON.stringify({ first_day_actual_bytes: firstDayReport }));
    }
  }

  console.log(
    JSON.stringify(
      {
        mode: 'write',
        output_dir_tier1: path.relative(ROOT_DIR, OUT_TIER1_DIR),
        output_dir_tier2: path.relative(ROOT_DIR, OUT_TIER2_DIR),
        upstream_files_total: files.length,
        written,
        skipped_unchanged: skipped,
        total_rows_written: totalRows,
        total_skipped_rows: totalSkippedRows,
        tier1_total_bytes: totalTier1Bytes,
        tier2_total_bytes: totalTier2Bytes,
        combined_total_bytes: totalTier1Bytes + totalTier2Bytes,
        first_day_actual_bytes: firstDayReport,
        coverage_file: path.relative(ROOT_DIR, COVERAGE_PATH),
        gap_count: coverageDoc.counts.gap_count,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
