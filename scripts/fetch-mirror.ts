import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const UPSTREAM_REPO = 'menaceXnadin/nepse-historical-market-data-csv';
const UPSTREAM_BRANCH = 'master';
const RAW_BASE_URL = `https://raw.githubusercontent.com/${UPSTREAM_REPO}/${UPSTREAM_BRANCH}`;
const API_BASE_URL = `https://api.github.com/repos/${UPSTREAM_REPO}`;

const INDEX_DIR_REMOTE = 'data/index/unadjusted';
const SUBINDEX_DIR_REMOTE = 'data/subindices/unadjusted';
const QUARTERLY_CSV_REMOTE = 'data/quarterly_reports.csv';

const LOOKAHEAD_UNSAFE_COLUMNS = ['close', 'pe_ratio'] as const;
const FETCH_TIMEOUT_MS = 30_000;
const USER_AGENT = 'nepse-data-collector/1.0 (+mirror)';

const ROOT_DIR = process.env.ENGINE_DATA_DIR?.trim() || process.cwd();
const OUT_INDEX_DIR = path.join(ROOT_DIR, 'data', 'index');
const OUT_FUNDAMENTALS_PATH = path.join(ROOT_DIR, 'data', 'fundamentals', 'quarterly.json');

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

  // Drop trailing completely empty line produced by final newline.
  while (records.length > 0 && records[records.length - 1].length === 1 && records[records.length - 1][0] === '') {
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
): Promise<Array<{
  symbol: string;
  category: 'index' | 'subindex';
  output_file: string;
  source_path: string;
  source_url: string;
  raw_sha256: string;
  row_count: number;
  min_date: string | null;
  max_date: string | null;
}>> {
  ensureDir(OUT_INDEX_DIR);
  const summaries = [];

  for (const remotePath of remotePaths) {
    const filename = path.posix.basename(remotePath);
    const symbol = deriveSymbolFromFilename(filename);
    const sourceUrl = `${RAW_BASE_URL}/${remotePath}`;
    const rawBuf = await fetchBuffer(sourceUrl);
    const rawSha = sha256Hex(rawBuf);
    const { headers, rows } = parseCsvVerbatim(rawBuf.toString('utf8'));

    const dates = rows
      .map((r) => (r.time ?? '').trim())
      .filter((d) => d.length > 0)
      .sort();
    const minDate = dates.length > 0 ? dates[0] : null;
    const maxDate = dates.length > 0 ? dates[dates.length - 1] : null;

    const outRel = path.posix.join('data/index', `${symbol}.json`);
    const outPath = path.join(OUT_INDEX_DIR, `${symbol}.json`);

    const doc = {
      schema_version: '1.0',
      dataset: expectedCategory === 'index' ? 'mirror_index_unadjusted' : 'mirror_subindex_unadjusted',
      symbol,
      category: expectedCategory,
      fetched_at: fetchedAt,
      source_url: sourceUrl,
      source_path: remotePath,
      raw_sha256: rawSha,
      provenance,
      row_count: rows.length,
      min_date: minDate,
      max_date: maxDate,
      columns: headers,
      value_encoding: 'raw_csv_strings_verbatim',
      rows,
    };

    writeFileSync(outPath, `${JSON.stringify(doc, null, 2)}\n`, 'utf8');

    summaries.push({
      symbol,
      category: expectedCategory,
      output_file: outRel,
      source_path: remotePath,
      source_url: sourceUrl,
      raw_sha256: rawSha,
      row_count: rows.length,
      min_date: minDate,
      max_date: maxDate,
    });
  }

  return summaries;
}

async function ingestQuarterlyFundamentals(
  fetchedAt: string,
  provenance: ProvenanceBlock,
): Promise<{
  output_file: string;
  source_url: string;
  raw_sha256: string;
  row_count: number;
  column_count: number;
  columns: string[];
  lookahead_unsafe_columns: string[];
  distinct_symbol_count: number;
  distinct_fiscal_years: string[];
  fiscal_year_min: string | null;
  fiscal_year_max: string | null;
  blank_published_date_count: number;
  non_blank_published_date_count: number;
  published_date_min: string | null;
  published_date_max: string | null;
}> {
  const sourceUrl = `${RAW_BASE_URL}/${QUARTERLY_CSV_REMOTE}`;
  const rawBuf = await fetchBuffer(sourceUrl);
  const rawSha = sha256Hex(rawBuf);
  const { headers, rows } = parseCsvVerbatim(rawBuf.toString('utf8'));

  const missingFlagged = LOOKAHEAD_UNSAFE_COLUMNS.filter((col) => !headers.includes(col));
  if (missingFlagged.length > 0) {
    throw new Error(
      `Expected LOOKAHEAD_UNSAFE column(s) missing from ${QUARTERLY_CSV_REMOTE}: ${missingFlagged.join(', ')}`,
    );
  }

  const symbols = new Set<string>();
  const fiscalYears = new Set<string>();
  let blankPublishedDateCount = 0;
  const nonBlankPublishedDates: string[] = [];

  for (const r of rows) {
    const sym = (r.symbol ?? '').trim().toUpperCase();
    if (sym) symbols.add(sym);
    const fy = (r.fiscal_year ?? '').trim();
    if (fy) fiscalYears.add(fy);
    const pub = (r.published_date ?? '').trim();
    if (!pub) blankPublishedDateCount++;
    else nonBlankPublishedDates.push(pub);
  }

  const sortedFiscalYears = [...fiscalYears].sort((a, b) => {
    const sa = parseFiscalYearStart(a);
    const sb = parseFiscalYearStart(b);
    if (sa !== null && sb !== null && sa !== sb) return sa - sb;
    return a.localeCompare(b);
  });
  const sortedPubDates = [...nonBlankPublishedDates].sort();

  const columnFlags: Record<string, string> = {
    close: 'LOOKAHEAD_UNSAFE',
    pe_ratio: 'LOOKAHEAD_UNSAFE',
  };

  ensureDir(path.dirname(OUT_FUNDAMENTALS_PATH));
  const doc = {
    schema_version: '1.0',
    dataset: 'mirror_quarterly_fundamentals',
    fetched_at: fetchedAt,
    source_url: sourceUrl,
    source_path: QUARTERLY_CSV_REMOTE,
    raw_sha256: rawSha,
    provenance,
    row_count: rows.length,
    column_count: headers.length,
    columns: headers,
    column_flags: columnFlags,
    lookahead_unsafe_columns: [...LOOKAHEAD_UNSAFE_COLUMNS],
    lookahead_warning:
      'close and pe_ratio are flagged LOOKAHEAD_UNSAFE. Do NOT use close or pe_ratio as historical point-in-time data.',
    blank_value_policy: 'verbatim_empty_string_no_fill',
    summary: {
      distinct_symbol_count: symbols.size,
      distinct_fiscal_year_count: sortedFiscalYears.length,
      fiscal_year_min: sortedFiscalYears[0] ?? null,
      fiscal_year_max: sortedFiscalYears[sortedFiscalYears.length - 1] ?? null,
      blank_published_date_count: blankPublishedDateCount,
      non_blank_published_date_count: nonBlankPublishedDates.length,
      published_date_min: sortedPubDates[0] ?? null,
      published_date_max: sortedPubDates[sortedPubDates.length - 1] ?? null,
    },
    rows,
  };

  writeFileSync(OUT_FUNDAMENTALS_PATH, `${JSON.stringify(doc, null, 2)}\n`, 'utf8');

  return {
    output_file: 'data/fundamentals/quarterly.json',
    source_url: sourceUrl,
    raw_sha256: rawSha,
    row_count: rows.length,
    column_count: headers.length,
    columns: headers,
    lookahead_unsafe_columns: [...LOOKAHEAD_UNSAFE_COLUMNS],
    distinct_symbol_count: symbols.size,
    distinct_fiscal_years: sortedFiscalYears,
    fiscal_year_min: sortedFiscalYears[0] ?? null,
    fiscal_year_max: sortedFiscalYears[sortedFiscalYears.length - 1] ?? null,
    blank_published_date_count: blankPublishedDateCount,
    non_blank_published_date_count: nonBlankPublishedDates.length,
    published_date_min: sortedPubDates[0] ?? null,
    published_date_max: sortedPubDates[sortedPubDates.length - 1] ?? null,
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
