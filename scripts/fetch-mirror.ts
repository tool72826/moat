import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const UPSTREAM_REPO = 'menaceXnadin/nepse-historical-market-data-csv';
const UPSTREAM_BRANCH = 'master';
const RAW_BASE_URL = `https://raw.githubusercontent.com/${UPSTREAM_REPO}/${UPSTREAM_BRANCH}`;
const API_BASE_URL = `https://api.github.com/repos/${UPSTREAM_REPO}`;

const INDEX_DIR_REMOTE = 'data/index/unadjusted';
const SUBINDEX_DIR_REMOTE = 'data/subindices/unadjusted';
const QUARTERLY_CSV_REMOTE = 'data/quarterly_reports.csv';

const LOOKAHEAD_UNSAFE_COLUMNS = ['close', 'pe_ratio'] as const;
const INDEX_VOLUME_UNIT_FLAG =
  'UNIT_DIFFERS_BY_CATEGORY: shares for stock, rupee turnover for index/subindex';
const FETCH_TIMEOUT_MS = 30_000;
const USER_AGENT = 'nepse-data-collector/1.1 (+mirror)';

const ROOT_DIR = process.env.ENGINE_DATA_DIR?.trim() || process.cwd();
const OUT_INDEX_DIR = path.join(ROOT_DIR, 'data', 'index');
const OUT_FUNDAMENTALS_PATH = path.join(ROOT_DIR, 'data', 'fundamentals', 'quarterly.json');
const EQUITY_PANEL_STATS_PATH = path.join(ROOT_DIR, 'data', 'derived', 'equity-panel-stats.json');

const REVISION_META_KEYS = new Set(['revision_of', 'prior_sha256', 'recorded_at']);

interface ProvenanceBlock {
  source_type: 'unofficial_mirror';
  mirror_repo: string;
  mirror_branch: string;
  mirror_commit_sha: string | null;
  prices_via: 'ShareHub';
  reports_via: 'Chukul';
  evidence_tier: 'SOURCE_CONFIRMED';
  official_nepse_published: false;
  note: string;
}

interface GitHubContentItem {
  name?: string;
  path?: string;
  type?: string;
  size?: number;
}

type StoredRow = Record<string, string>;

interface RevisionRecord {
  key: string;
  revision_of: string;
  prior_sha256: string;
  new_sha256: string;
  recorded_at: string;
  prior_commit_sha: string | null;
  incoming_commit_sha: string | null;
}

interface WarningEntry {
  code: string;
  message: string;
  detected_at: string;
  prior_row_count?: number;
  incoming_row_count?: number;
  preserved_row_count?: number;
  prior_distinct_keys?: number;
  incoming_distinct_keys?: number;
  prior_commit_sha?: string | null;
  incoming_commit_sha?: string | null;
}

interface ExistingMirrorDoc {
  mirror_commit_sha?: string | null;
  provenance?: { mirror_commit_sha?: string | null };
  raw_sha256?: string;
  row_count?: number;
  rows?: StoredRow[];
  revisions?: RevisionRecord[];
  warnings?: WarningEntry[];
}

interface EquityPanelStatsFile {
  equities?: Array<{
    symbol?: string;
    bar_count?: number;
  }>;
  empty_equities?: Array<string | { symbol?: string }>;
}

interface EquityJoinReport {
  source_file: string;
  equity_files_total: number;
  equity_with_bars_total: number;
  empty_equity_total: number;
  universe_219_threshold: string;
  universe_219_total: number;
  fundamental_distinct_symbols_total: number;
  fundamental_in_equity_files_total_count: number;
  fundamental_in_equity_with_bars_count: number;
  fundamental_in_empty_equities_count: number;
  fundamental_in_empty_equities_symbols: string[];
  fundamental_not_in_equity_files_count: number;
  fundamental_not_in_equity_files_symbols: string[];
  fundamental_in_universe_219_count: number;
  universe_219_without_fundamentals_count: number;
  universe_219_without_fundamentals_symbols: string[];
}

function sha256Hex(input: Buffer | string): string {
  return createHash('sha256').update(input).digest('hex');
}

function ensureDir(dirPath: string): void {
  if (!existsSync(dirPath)) {
    mkdirSync(dirPath, { recursive: true });
  }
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

/**
 * RFC-4180 compliant CSV parser preserving every cell verbatim as a string.
 * Handles UTF-8 BOM, CRLF/LF/CR newlines, quoted fields, embedded commas/newlines,
 * and escaped double quotes (""). Does NOT coerce types or fill blanks.
 */
function parseCsvVerbatim(rawText: string): { headers: string[]; rows: Record<string, string>[] } {
  const text = rawText.charCodeAt(0) === 0xfeff ? rawText.slice(1) : rawText;
  const records: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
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

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      records.push(row);
      row = [];
    } else if (ch === '\n') {
      row.push(field);
      field = '';
      records.push(row);
      row = [];
    } else {
      field += ch;
    }
  }

  if (inQuotes) {
    throw new Error('Malformed CSV: unclosed double quote');
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    records.push(row);
  }

  while (
    records.length > 0 &&
    records[records.length - 1].length === 1 &&
    records[records.length - 1][0] === ''
  ) {
    records.pop();
  }

  if (records.length === 0) {
    throw new Error('CSV is empty (missing header row)');
  }

  const headers = records[0];
  const rows: Record<string, string>[] = [];
  for (let r = 1; r < records.length; r++) {
    const rec = records[r];
    if (rec.length !== headers.length) {
      throw new Error(
        `CSV column count mismatch at data row ${r}: expected ${headers.length}, got ${rec.length}`,
      );
    }
    const obj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = rec[c];
    }
    rows.push(obj);
  }

  return { headers, rows };
}

function canonicalDataJson(row: StoredRow): string {
  const keys = Object.keys(row)
    .filter((k) => !REVISION_META_KEYS.has(k))
    .sort();
  const obj: Record<string, string> = {};
  for (const k of keys) obj[k] = row[k] ?? '';
  return JSON.stringify(obj);
}

function mergeRowsAppendOnly(params: {
  existingDoc: ExistingMirrorDoc | null;
  incomingRows: StoredRow[];
  keyFn: (row: StoredRow) => string;
  incomingCommitSha: string | null;
  fetchedAt: string;
  sortKeyFn?: (a: StoredRow, b: StoredRow) => number;
}): {
  mergedRows: StoredRow[];
  revisions: RevisionRecord[];
  warnings: WarningEntry[];
  priorCommitSha: string | null;
  priorRawSha256: string | null;
  priorRowCount: number | null;
  rowsAdded: number;
  revisionsAppended: number;
  rowCountShrunkDetected: boolean;
} {
  const { existingDoc, incomingRows, keyFn, incomingCommitSha, fetchedAt, sortKeyFn } = params;
  const priorRows: StoredRow[] = Array.isArray(existingDoc?.rows) ? [...existingDoc!.rows!] : [];
  const priorRevisions: RevisionRecord[] = Array.isArray(existingDoc?.revisions)
    ? [...existingDoc!.revisions!]
    : [];
  const warnings: WarningEntry[] = Array.isArray(existingDoc?.warnings)
    ? [...existingDoc!.warnings!]
    : [];
  const priorCommitSha =
    existingDoc?.mirror_commit_sha ?? existingDoc?.provenance?.mirror_commit_sha ?? null;
  const priorRawSha256 = existingDoc?.raw_sha256 ?? null;
  const priorRowCount = existingDoc ? priorRows.length : null;

  // Group all existing rows by key so we never overwrite or drop a prior row.
  const rowsByKey = new Map<string, Array<{ row: StoredRow; sha: string }>>();
  const priorDistinctKeys = new Set<string>();
  const mergedRows: StoredRow[] = [];
  for (const r of priorRows) {
    const key = keyFn(r);
    const sha = sha256Hex(canonicalDataJson(r));
    priorDistinctKeys.add(key);
    const bucket = rowsByKey.get(key) ?? [];
    bucket.push({ row: r, sha });
    rowsByKey.set(key, bucket);
    mergedRows.push(r);
  }

  const incomingDistinctKeys = new Set<string>();
  let rowsAdded = 0;
  let revisionsAppended = 0;

  for (const incoming of incomingRows) {
    const key = keyFn(incoming);
    incomingDistinctKeys.add(key);
    const incomingSha = sha256Hex(canonicalDataJson(incoming));
    const bucket = rowsByKey.get(key);

    if (!bucket || bucket.length === 0) {
      mergedRows.push(incoming);
      rowsByKey.set(key, [{ row: incoming, sha: incomingSha }]);
      rowsAdded++;
      continue;
    }

    // Idempotent: if an identical canonical row already exists for this key, skip.
    if (bucket.some((x) => x.sha === incomingSha)) {
      continue;
    }

    // Changed value for an existing key: keep BOTH prior row(s) and incoming row,
    // recording revision_of + prior_sha256 on the new row and in revisions[].
    const priorLatest = bucket[bucket.length - 1];
    const annotatedRevision: StoredRow = {
      ...incoming,
      revision_of: key,
      prior_sha256: priorLatest.sha,
      recorded_at: fetchedAt,
    };
    mergedRows.push(annotatedRevision);
    bucket.push({ row: annotatedRevision, sha: incomingSha });
    priorRevisions.push({
      key,
      revision_of: key,
      prior_sha256: priorLatest.sha,
      new_sha256: incomingSha,
      recorded_at: fetchedAt,
      prior_commit_sha: priorCommitSha,
      incoming_commit_sha: incomingCommitSha,
    });
    revisionsAppended++;
  }

  let rowCountShrunkDetected = false;
  if (
    existingDoc !== null &&
    (incomingRows.length < priorRows.length || incomingDistinctKeys.size < priorDistinctKeys.size)
  ) {
    rowCountShrunkDetected = true;
    warnings.push({
      code: 'UPSTREAM_ROW_COUNT_SHRUNK',
      message: `Refused to shrink row_count: incoming ${incomingRows.length} rows (${incomingDistinctKeys.size} distinct keys) < prior ${priorRows.length} rows (${priorDistinctKeys.size} distinct keys). All prior rows preserved.`,
      detected_at: fetchedAt,
      prior_row_count: priorRows.length,
      incoming_row_count: incomingRows.length,
      preserved_row_count: mergedRows.length,
      prior_distinct_keys: priorDistinctKeys.size,
      incoming_distinct_keys: incomingDistinctKeys.size,
      prior_commit_sha: priorCommitSha,
      incoming_commit_sha: incomingCommitSha,
    });
  }

  if (sortKeyFn) {
    mergedRows.sort(sortKeyFn);
  }

  return {
    mergedRows,
    revisions: priorRevisions,
    warnings,
    priorCommitSha,
    priorRawSha256,
    priorRowCount,
    rowsAdded,
    revisionsAppended,
    rowCountShrunkDetected,
  };
}

function buildProvenance(commitSha: string | null): ProvenanceBlock {
  return {
    source_type: 'unofficial_mirror',
    mirror_repo: UPSTREAM_REPO,
    mirror_branch: UPSTREAM_BRANCH,
    mirror_commit_sha: commitSha,
    prices_via: 'ShareHub',
    reports_via: 'Chukul',
    evidence_tier: 'SOURCE_CONFIRMED',
    official_nepse_published: false,
    note: 'Unofficial mirror; prices via ShareHub, reports via Chukul. Tier SOURCE_CONFIRMED. Not NEPSE-published.',
  };
}

function deriveSymbolFromFilename(filename: string): string {
  return filename
    .replace(/_unadjusted\.csv$/i, '')
    .replace(/\.csv$/i, '')
    .trim()
    .toUpperCase();
}

function parseFiscalYearStart(fy: string): number | null {
  const m = fy.trim().match(/^(\d{2,4})\s*\/\s*(\d{2,4})$/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

function readExistingJson(filePath: string): ExistingMirrorDoc | null {
  if (!existsSync(filePath)) return null;
  try {
    return JSON.parse(readFileSync(filePath, 'utf8')) as ExistingMirrorDoc;
  } catch {
    return null;
  }
}

function computeEquityJoin(fundamentalSymbols: Set<string>): EquityJoinReport | null {
  if (!existsSync(EQUITY_PANEL_STATS_PATH)) return null;
  const doc = JSON.parse(readFileSync(EQUITY_PANEL_STATS_PATH, 'utf8')) as EquityPanelStatsFile;
  const equities = Array.isArray(doc.equities) ? doc.equities : [];
  const emptyEquities = Array.isArray(doc.empty_equities) ? doc.empty_equities : [];

  const eqWithBars = new Set<string>();
  const eqEmpty = new Set<string>();
  const eqAll = new Set<string>();
  const univ219 = new Set<string>();
  for (const e of equities) {
    const sym = typeof e.symbol === 'string' ? e.symbol.trim().toUpperCase() : '';
    if (!sym) continue;
    eqWithBars.add(sym);
    eqAll.add(sym);
    if (typeof e.bar_count === 'number' && e.bar_count >= 750) {
      univ219.add(sym);
    }
  }
  for (const e of emptyEquities) {
    const raw = typeof e === 'string' ? e : e?.symbol;
    const sym = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
    if (!sym) continue;
    eqEmpty.add(sym);
    eqAll.add(sym);
  }

  const fundInAll = [...fundamentalSymbols].filter((s) => eqAll.has(s)).sort();
  const fundInWithBars = [...fundamentalSymbols].filter((s) => eqWithBars.has(s)).sort();
  const fundInEmpty = [...fundamentalSymbols].filter((s) => eqEmpty.has(s) && !eqWithBars.has(s)).sort();
  const fundNotInAll = [...fundamentalSymbols].filter((s) => !eqAll.has(s)).sort();
  const fundIn219 = [...fundamentalSymbols].filter((s) => univ219.has(s)).sort();
  const univ219NoFund = [...univ219].filter((s) => !fundamentalSymbols.has(s)).sort();

  return {
    source_file: 'data/derived/equity-panel-stats.json',
    equity_files_total: eqAll.size,
    equity_with_bars_total: eqWithBars.size,
    empty_equity_total: eqEmpty.size,
    universe_219_threshold: 'bar_count >= 750',
    universe_219_total: univ219.size,
    fundamental_distinct_symbols_total: fundamentalSymbols.size,
    fundamental_in_equity_files_total_count: fundInAll.length,
    fundamental_in_equity_with_bars_count: fundInWithBars.length,
    fundamental_in_empty_equities_count: fundInEmpty.length,
    fundamental_in_empty_equities_symbols: fundInEmpty,
    fundamental_not_in_equity_files_count: fundNotInAll.length,
    fundamental_not_in_equity_files_symbols: fundNotInAll,
    fundamental_in_universe_219_count: fundIn219.length,
    universe_219_without_fundamentals_count: univ219NoFund.length,
    universe_219_without_fundamentals_symbols: univ219NoFund,
  };
}

async function listUpstreamCsvFiles(remoteDir: string): Promise<string[]> {
  const url = `${API_BASE_URL}/contents/${remoteDir}?ref=${UPSTREAM_BRANCH}`;
  const items = await fetchJson<GitHubContentItem[]>(url, githubHeaders());
  if (!Array.isArray(items)) {
    throw new Error(`Unexpected GitHub contents response for ${remoteDir}`);
  }
  return items
    .filter((item) => item.type === 'file' && typeof item.path === 'string' && item.name?.endsWith('.csv'))
    .map((item) => item.path!)
    .sort();
}

async function getUpstreamHeadSha(): Promise<string | null> {
  try {
    const commit = await fetchJson<{ sha?: string }>(
      `${API_BASE_URL}/commits/${UPSTREAM_BRANCH}`,
      githubHeaders(),
    );
    return typeof commit.sha === 'string' ? commit.sha : null;
  } catch {
    return null;
  }
}

async function ingestIndexGroup(
  remotePaths: string[],
  expectedCategory: 'index' | 'subindex',
  fetchedAt: string,
  provenance: ProvenanceBlock,
) {
  ensureDir(OUT_INDEX_DIR);
  const summaries = [];

  for (const remotePath of remotePaths) {
    const filename = path.posix.basename(remotePath);
    const symbol = deriveSymbolFromFilename(filename);
    const sourceUrl = `${RAW_BASE_URL}/${remotePath}`;
    const rawBuf = await fetchBuffer(sourceUrl);
    const rawSha = sha256Hex(rawBuf);
    const { headers, rows: incomingRows } = parseCsvVerbatim(rawBuf.toString('utf8'));

    const outRel = path.posix.join('data/index', `${symbol}.json`);
    const outPath = path.join(OUT_INDEX_DIR, `${symbol}.json`);
    const existingDoc = readExistingJson(outPath);

    const merge = mergeRowsAppendOnly({
      existingDoc,
      incomingRows,
      keyFn: (r) => (r.time ?? '').trim(),
      incomingCommitSha: provenance.mirror_commit_sha,
      fetchedAt,
      sortKeyFn: (a, b) => {
        const dt = (a.time ?? '').localeCompare(b.time ?? '');
        if (dt !== 0) return dt;
        // Original row precedes annotated revision(s) for the same date.
        const ar = a.revision_of ? 1 : 0;
        const br = b.revision_of ? 1 : 0;
        return ar - br;
      },
    });

    const dates = merge.mergedRows
      .map((r) => (r.time ?? '').trim())
      .filter((d) => d.length > 0)
      .sort();
    const distinctDates = new Set(dates).size;
    const minDate = dates.length > 0 ? dates[0] : null;
    const maxDate = dates.length > 0 ? dates[dates.length - 1] : null;

    const doc = {
      schema_version: '1.1',
      dataset: expectedCategory === 'index' ? 'mirror_index_unadjusted' : 'mirror_subindex_unadjusted',
      symbol,
      category: expectedCategory,
      fetched_at: fetchedAt,
      mirror_commit_sha: provenance.mirror_commit_sha,
      prior_commit_sha: merge.priorCommitSha,
      source_url: sourceUrl,
      source_path: remotePath,
      raw_sha256: rawSha,
      prior_raw_sha256: merge.priorRawSha256,
      provenance,
      column_flags: {
        volume: INDEX_VOLUME_UNIT_FLAG,
      },
      row_count: merge.mergedRows.length,
      incoming_row_count: incomingRows.length,
      prior_row_count: merge.priorRowCount,
      distinct_date_count: distinctDates,
      rows_added: merge.rowsAdded,
      revisions_appended: merge.revisionsAppended,
      revisions_total: merge.revisions.length,
      row_count_shrunk_warning: merge.rowCountShrunkDetected,
      warnings: merge.warnings,
      min_date: minDate,
      max_date: maxDate,
      columns: headers,
      value_encoding: 'raw_csv_strings_verbatim',
      revisions: merge.revisions,
      rows: merge.mergedRows,
    };

    writeFileSync(outPath, `${JSON.stringify(doc, null, 2)}\n`, 'utf8');

    summaries.push({
      symbol,
      category: expectedCategory,
      output_file: outRel,
      source_path: remotePath,
      source_url: sourceUrl,
      raw_sha256: rawSha,
      mirror_commit_sha: provenance.mirror_commit_sha,
      row_count: merge.mergedRows.length,
      distinct_date_count: distinctDates,
      rows_added: merge.rowsAdded,
      revisions_appended: merge.revisionsAppended,
      row_count_shrunk_warning: merge.rowCountShrunkDetected,
      min_date: minDate,
      max_date: maxDate,
    });
  }

  return summaries;
}

async function ingestQuarterlyFundamentals(fetchedAt: string, provenance: ProvenanceBlock) {
  const sourceUrl = `${RAW_BASE_URL}/${QUARTERLY_CSV_REMOTE}`;
  const rawBuf = await fetchBuffer(sourceUrl);
  const rawSha = sha256Hex(rawBuf);
  const { headers, rows: incomingRows } = parseCsvVerbatim(rawBuf.toString('utf8'));

  const missingFlagged = LOOKAHEAD_UNSAFE_COLUMNS.filter((col) => !headers.includes(col));
  if (missingFlagged.length > 0) {
    throw new Error(
      `Expected LOOKAHEAD_UNSAFE column(s) missing from ${QUARTERLY_CSV_REMOTE}: ${missingFlagged.join(', ')}`,
    );
  }

  const existingDoc = readExistingJson(OUT_FUNDAMENTALS_PATH);
  const merge = mergeRowsAppendOnly({
    existingDoc,
    incomingRows,
    keyFn: (r) =>
      `${(r.stock_id ?? '').trim()}|${(r.symbol ?? '').trim().toUpperCase()}|${(r.fiscal_year ?? '').trim()}|${(r.quarter ?? '').trim()}`,
    incomingCommitSha: provenance.mirror_commit_sha,
    fetchedAt,
  });

  const rows = merge.mergedRows;
  const symbols = new Set<string>();
  const fiscalYearCountMap = new Map<string, number>();
  let blankPublishedDateCount = 0;
  const nonBlankPublishedDates: string[] = [];

  for (const r of rows) {
    const sym = (r.symbol ?? '').trim().toUpperCase();
    if (sym) symbols.add(sym);
    const fy = (r.fiscal_year ?? '').trim();
    if (fy) fiscalYearCountMap.set(fy, (fiscalYearCountMap.get(fy) ?? 0) + 1);
    const pub = (r.published_date ?? '').trim();
    if (!pub) blankPublishedDateCount++;
    else nonBlankPublishedDates.push(pub);
  }

  const sortedFiscalYears = [...fiscalYearCountMap.keys()].sort((a, b) => {
    const sa = parseFiscalYearStart(a);
    const sb = parseFiscalYearStart(b);
    if (sa !== null && sb !== null && sa !== sb) return sa - sb;
    return a.localeCompare(b);
  });
  const fiscalYearCounts: Record<string, number> = {};
  for (const fy of sortedFiscalYears) {
    fiscalYearCounts[fy] = fiscalYearCountMap.get(fy)!;
  }

  const sortedPubDates = [...nonBlankPublishedDates].sort();
  const equityJoin = computeEquityJoin(symbols);

  const columnFlags: Record<string, string> = {
    close: 'LOOKAHEAD_UNSAFE',
    pe_ratio: 'LOOKAHEAD_UNSAFE',
  };

  ensureDir(path.dirname(OUT_FUNDAMENTALS_PATH));
  const doc = {
    schema_version: '1.1',
    dataset: 'mirror_quarterly_fundamentals',
    fetched_at: fetchedAt,
    mirror_commit_sha: provenance.mirror_commit_sha,
    prior_commit_sha: merge.priorCommitSha,
    source_url: sourceUrl,
    source_path: QUARTERLY_CSV_REMOTE,
    raw_sha256: rawSha,
    prior_raw_sha256: merge.priorRawSha256,
    provenance,
    row_count: rows.length,
    incoming_row_count: incomingRows.length,
    prior_row_count: merge.priorRowCount,
    rows_added: merge.rowsAdded,
    revisions_appended: merge.revisionsAppended,
    revisions_total: merge.revisions.length,
    row_count_shrunk_warning: merge.rowCountShrunkDetected,
    warnings: merge.warnings,
    column_count: headers.length,
    columns: headers,
    column_flags: columnFlags,
    lookahead_unsafe_columns: [...LOOKAHEAD_UNSAFE_COLUMNS],
    lookahead_warning:
      'close and pe_ratio are flagged LOOKAHEAD_UNSAFE. Do NOT use close or pe_ratio as historical point-in-time data.',
    blank_value_policy: 'verbatim_empty_string_no_fill',
    fiscal_year_normalization: 'NONE — verbatim raw CSV strings preserved (including 074/075 and 074/75 variants).',
    summary: {
      distinct_symbol_count: symbols.size,
      distinct_fiscal_year_count: sortedFiscalYears.length,
      fiscal_year_min: sortedFiscalYears[0] ?? null,
      fiscal_year_max: sortedFiscalYears[sortedFiscalYears.length - 1] ?? null,
      fiscal_year_counts: fiscalYearCounts,
      blank_published_date_count: blankPublishedDateCount,
      non_blank_published_date_count: nonBlankPublishedDates.length,
      published_date_min: sortedPubDates[0] ?? null,
      published_date_max: sortedPubDates[sortedPubDates.length - 1] ?? null,
    },
    equity_join: equityJoin,
    revisions: merge.revisions,
    rows,
  };

  writeFileSync(OUT_FUNDAMENTALS_PATH, `${JSON.stringify(doc, null, 2)}\n`, 'utf8');

  return {
    output_file: 'data/fundamentals/quarterly.json',
    source_url: sourceUrl,
    raw_sha256: rawSha,
    mirror_commit_sha: provenance.mirror_commit_sha,
    row_count: rows.length,
    rows_added: merge.rowsAdded,
    revisions_appended: merge.revisionsAppended,
    row_count_shrunk_warning: merge.rowCountShrunkDetected,
    column_count: headers.length,
    lookahead_unsafe_columns: [...LOOKAHEAD_UNSAFE_COLUMNS],
    distinct_symbol_count: symbols.size,
    fiscal_year_min: sortedFiscalYears[0] ?? null,
    fiscal_year_max: sortedFiscalYears[sortedFiscalYears.length - 1] ?? null,
    fiscal_year_counts: fiscalYearCounts,
    blank_published_date_count: blankPublishedDateCount,
    non_blank_published_date_count: nonBlankPublishedDates.length,
    published_date_min: sortedPubDates[0] ?? null,
    published_date_max: sortedPubDates[sortedPubDates.length - 1] ?? null,
    equity_join: equityJoin,
  };
}

async function main(): Promise<void> {
  const fetchedAt = new Date().toISOString();
  const commitSha = await getUpstreamHeadSha();
  const provenance = buildProvenance(commitSha);

  const [indexPaths, subindexPaths] = await Promise.all([
    listUpstreamCsvFiles(INDEX_DIR_REMOTE),
    listUpstreamCsvFiles(SUBINDEX_DIR_REMOTE),
  ]);

  const indexSummaries = await ingestIndexGroup(indexPaths, 'index', fetchedAt, provenance);
  const subindexSummaries = await ingestIndexGroup(subindexPaths, 'subindex', fetchedAt, provenance);
  const allIndices = [...indexSummaries, ...subindexSummaries];

  const allMinDates = allIndices.map((s) => s.min_date).filter((d): d is string => d !== null).sort();
  const allMaxDates = allIndices.map((s) => s.max_date).filter((d): d is string => d !== null).sort();
  const totalIndexRows = allIndices.reduce((acc, s) => acc + s.row_count, 0);

  const fundamentalsSummary = await ingestQuarterlyFundamentals(fetchedAt, provenance);

  console.log(
    JSON.stringify(
      {
        fetched_at: fetchedAt,
        provenance,
        index_history: {
          index_symbol_count: indexSummaries.length,
          subindex_symbol_count: subindexSummaries.length,
          total_symbol_count: allIndices.length,
          total_row_count: totalIndexRows,
          overall_min_date: allMinDates[0] ?? null,
          overall_max_date: allMaxDates[allMaxDates.length - 1] ?? null,
          column_flags: { volume: INDEX_VOLUME_UNIT_FLAG },
          files: allIndices,
        },
        fundamentals_quarterly: fundamentalsSummary,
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
