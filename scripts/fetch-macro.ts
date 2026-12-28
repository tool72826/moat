import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const FETCH_TIMEOUT_MS = 25_000;
const HEAD_TIMEOUT_MS = 12_000;
const FOREX_PAGE_SLEEP_MS = 250;
const MONTHLY_PAGE_SLEEP_MS = 300;
const HEAD_CONCURRENCY = 4;

const NRB_FOREX_BASE_URL = 'https://www.nrb.org.np/api/forex/v1/rates';
const NRB_FOREX_FROM_DEFAULT = '2020-01-01';
const NRB_FOREX_PER_PAGE = 100;
const NRB_FOREX_MAX_PAGES = 100;

const WB_BASE_URL = 'https://api.worldbank.org/v2/country/NP/indicator';
const WB_INDICATORS = [
  'FP.CPI.TOTL.ZG',
  'BX.TRF.PWKR.DT.GD.ZS',
  'NY.GDP.MKTP.KD.ZG',
  'FM.LBL.BMNY.GD.ZS',
  'PA.NUS.FCRF',
] as const;

const NRB_MONTHLY_BASE_URL = 'https://www.nrb.org.np/category/monthly-statistics/';
const NRB_MONTHLY_MAX_PAGES = 50;

const USER_AGENT = 'nepse-data-collector/1.0 (+macro)';

interface ForexCurrency {
  iso3: string;
  name: string;
  unit: number;
}

interface ForexRateRow {
  currency: ForexCurrency;
  buy: string;
  sell: string;
}

interface ForexRevision {
  archived_at: string;
  published_on: string | null;
  modified_on: string | null;
  rates: ForexRateRow[];
  raw_sha256: string;
  source_url: string;
  fetched_at: string;
}

interface ForexDateFile {
  date: string;
  published_on: string | null;
  modified_on: string | null;
  rates: ForexRateRow[];
  raw_sha256: string;
  source_url: string;
  fetched_at: string;
  revisions: ForexRevision[];
}

interface PageStatus {
  page: number;
  source_url: string;
  http_status: number | null;
  raw_sha256: string | null;
  row_count: number;
  error: string | null;
}

interface ForexMetaFile {
  schema_version: string;
  dataset: 'nrb_forex';
  run_date: string;
  fetched_at: string;
  from: string;
  to: string;
  source_url: string;
  source_urls: string[];
  http_status: number | null;
  raw_sha256: string;
  row_count: number;
  pages_fetched: number;
  total_pages_reported_by_api: number | null;
  total_reported_by_api: number | null;
  written_new: number;
  unchanged: number;
  revisions_appended: number;
  min_date: string | null;
  max_date: string | null;
  error: string | null;
  warnings: string[];
  page_statuses: PageStatus[];
}

interface WorldBankObservation {
  year: number;
  value: number | null;
  unit: string | null;
  obs_status: string | null;
  decimal: number | null;
}

interface WorldBankOutput {
  schema_version: string;
  dataset: 'worldbank';
  indicator: string;
  indicator_name: string | null;
  country: string;
  country_name: string | null;
  source_url: string;
  source_urls: string[];
  http_status: number | null;
  raw_sha256: string | null;
  fetched_at: string;
  last_updated: string | null;
  total_records: number;
  non_null_count: number;
  null_count: number;
  min_year_non_null: number | null;
  max_year_non_null: number | null;
  latest_non_null: { year: number; value: number } | null;
  warnings: string[];
  error: string | null;
  observations: WorldBankObservation[];
}

interface NrbMonthlyIndexEntry {
  period_bs: string | null;
  period_ad_mid: string | null;
  title_raw: string;
  posted_date: string | null;
  posted_date_raw: string | null;
  xlsx_url: string;
  pdf_url: string | null;
  detail_url: string | null;
  bytes: number | null;
  bytes_source: 'head_content_length' | 'unavailable';
  listed_xlsx_size_text: string | null;
  listed_pdf_size_text: string | null;
  listing_page: number;
}

interface NrbMonthlyIndexFile {
  schema_version: string;
  dataset: 'nrb_monthly_statistics_index';
  updated_at: string;
  source_url: string;
  pages_crawled: number;
  max_page_discovered: number;
  total_archive_items_seen: number;
  entries_with_xlsx: number;
  pdf_only_items_skipped: number;
  entries_with_pdf_url: number;
  head_bytes_resolved: number;
  head_bytes_unavailable: number;
  note: string;
  warnings: string[];
  page_statuses: Array<{
    page: number;
    source_url: string;
    http_status: number | null;
    raw_sha256: string | null;
    items_found: number;
    xlsx_found: number;
    error: string | null;
  }>;
  entries: NrbMonthlyIndexEntry[];
}

function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getNepalToday(): string {
  const override = process.env.NEPSE_DATE?.trim();
  if (override && /^\d{4}-\d{2}-\d{2}$/.test(override)) {
    return override;
  }
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kathmandu' }).format(new Date());
}

function ensureDir(dirPath: string): void {
  if (!existsSync(dirPath)) {
    mkdirSync(dirPath, { recursive: true });
  }
}

async function fetchText(
  url: string,
  timeoutMs = FETCH_TIMEOUT_MS,
): Promise<{ status: number; text: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json, text/html;q=0.9, */*;q=0.8',
      },
      signal: controller.signal,
    });
    const text = await res.text();
    return { status: res.status, text };
  } finally {
    clearTimeout(timer);
  }
}

async function headContentLength(url: string): Promise<number | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HEAD_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'HEAD',
      headers: { 'User-Agent': USER_AGENT },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const raw = res.headers.get('content-length');
    void res.body?.cancel();
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function forexPageUrl(page: number, fromDate: string, toDate: string): string {
  return `${NRB_FOREX_BASE_URL}?page=${page}&per_page=${NRB_FOREX_PER_PAGE}&from=${fromDate}&to=${toDate}`;
}

async function collectNrbForex(runDate: string, fetchedAt: string): Promise<Record<string, unknown>> {
  const fromDate =
    process.env.NRB_FOREX_FROM?.trim() && /^\d{4}-\d{2}-\d{2}$/.test(process.env.NRB_FOREX_FROM.trim())
      ? process.env.NRB_FOREX_FROM.trim()
      : NRB_FOREX_FROM_DEFAULT;

  const forexDir = path.join('data', 'macro', 'forex');
  const metaDir = path.join('data', 'meta');
  ensureDir(forexDir);
  ensureDir(metaDir);

  const pageStatuses: PageStatus[] = [];
  const rawChunks: string[] = [];
  const warnings: string[] = [];
  const seenDatesThisRun = new Map<string, string>();

  const snapshotsByDate = new Map<
    string,
    Array<{
      date: string;
      published_on: string | null;
      modified_on: string | null;
      rates: ForexRateRow[];
      raw_sha256: string;
      source_url: string;
    }>
  >();

  let totalPagesReported: number | null = null;
  let totalReported: number | null = null;
  let pagesFetched = 0;
  let rowCount = 0;
  let writtenNew = 0;
  let unchanged = 0;
  let revisionsAppended = 0;
  let minDate: string | null = null;
  let maxDate: string | null = null;
  let fatalError: string | null = null;
  let firstHttpStatus: number | null = null;

  for (let page = 1; page <= NRB_FOREX_MAX_PAGES; page++) {
    const url = forexPageUrl(page, fromDate, runDate);
    try {
      const { status, text } = await fetchText(url);
      if (firstHttpStatus === null) firstHttpStatus = status;
      const pageHash = sha256Hex(text);
      rawChunks.push(`${page}:${pageHash}`);

      if (status < 200 || status >= 300) {
        pageStatuses.push({
          page,
          source_url: url,
          http_status: status,
          raw_sha256: pageHash,
          row_count: 0,
          error: `HTTP ${status}`,
        });
        fatalError = `NRB forex page ${page} returned HTTP ${status}`;
        break;
      }

      const json = JSON.parse(text) as {
        data?: { payload?: unknown[] };
        pagination?: { page?: number; pages?: number; total?: number };
      };

      const payload = Array.isArray(json?.data?.payload) ? json.data.payload : [];
      if (typeof json?.pagination?.pages === 'number') {
        totalPagesReported = json.pagination.pages;
      }
      if (typeof json?.pagination?.total === 'number') {
        totalReported = json.pagination.total;
      }

      pagesFetched++;
      rowCount += payload.length;
      pageStatuses.push({
        page,
        source_url: url,
        http_status: status,
        raw_sha256: pageHash,
        row_count: payload.length,
        error: null,
      });

      for (const rawItem of payload) {
        const item = rawItem as {
          date?: unknown;
          published_on?: unknown;
          modified_on?: unknown;
          rates?: unknown;
        };
        const date = typeof item?.date === 'string' ? item.date.trim() : '';
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
          warnings.push(`Skipped forex record on page ${page} with invalid date: ${String(item?.date)}`);
          continue;
        }
        const publishedOn = typeof item.published_on === 'string' ? item.published_on : null;
        const modifiedOn = typeof item.modified_on === 'string' ? item.modified_on : null;
        const rates = Array.isArray(item.rates) ? (item.rates as ForexRateRow[]) : [];

        if (minDate === null || date < minDate) minDate = date;
        if (maxDate === null || date > maxDate) maxDate = date;

        const canonicalPayload = JSON.stringify({
          date,
          published_on: publishedOn,
          modified_on: modifiedOn,
          rates,
        });
        const entrySha = sha256Hex(canonicalPayload);

        if (seenDatesThisRun.has(date)) {
          const prevSha = seenDatesThisRun.get(date);
          warnings.push(
            `Duplicate date ${date} encountered within single run on page ${page} (same_hash=${prevSha === entrySha})`,
          );
        } else {
          seenDatesThisRun.set(date, entrySha);
        }

        const bucket = snapshotsByDate.get(date) ?? [];
        bucket.push({
          date,
          published_on: publishedOn,
          modified_on: modifiedOn,
          rates,
          raw_sha256: entrySha,
          source_url: url,
        });
        snapshotsByDate.set(date, bucket);
      }

      if (payload.length === 0) break;
      if (totalPagesReported !== null && page >= totalPagesReported) break;
      await sleep(FOREX_PAGE_SLEEP_MS);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      pageStatuses.push({
        page,
        source_url: url,
        http_status: null,
        raw_sha256: null,
        row_count: 0,
        error: msg,
      });
      fatalError = `NRB forex page ${page} error: ${msg}`;
      break;
    }
  }

  const snapshotKey = (s: {
    raw_sha256: string;
    published_on: string | null;
    modified_on: string | null;
  }): string => `${s.raw_sha256}|${s.published_on ?? ''}|${s.modified_on ?? ''}`;

  for (const [date, incoming] of [...snapshotsByDate.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    // Deduplicate identical snapshots within this run, ordering chronologically by modified_on then published_on.
    const uniqueIncomingMap = new Map<string, (typeof incoming)[number]>();
    for (const snap of incoming) {
      const k = snapshotKey(snap);
      if (!uniqueIncomingMap.has(k)) uniqueIncomingMap.set(k, snap);
    }
    const uniqueIncoming = [...uniqueIncomingMap.values()].sort((a, b) => {
      const ma = a.modified_on ?? '';
      const mb = b.modified_on ?? '';
      if (ma !== mb) return ma.localeCompare(mb);
      return (a.published_on ?? '').localeCompare(b.published_on ?? '');
    });
    const latest = uniqueIncoming[uniqueIncoming.length - 1];
    const earlierIncoming = uniqueIncoming.slice(0, -1);

    const outPath = path.join(forexDir, `${date}.json`);
    if (!existsSync(outPath)) {
      const revisions: ForexRevision[] = earlierIncoming.map((snap) => ({
        archived_at: fetchedAt,
        published_on: snap.published_on,
        modified_on: snap.modified_on,
        rates: snap.rates,
        raw_sha256: snap.raw_sha256,
        source_url: snap.source_url,
        fetched_at: fetchedAt,
      }));
      const doc: ForexDateFile = {
        date,
        published_on: latest.published_on,
        modified_on: latest.modified_on,
        rates: latest.rates,
        raw_sha256: latest.raw_sha256,
        source_url: latest.source_url,
        fetched_at: fetchedAt,
        revisions,
      };
      writeFileSync(outPath, `${JSON.stringify(doc, null, 2)}\n`, 'utf8');
      writtenNew++;
      if (revisions.length > 0) {
        revisionsAppended += revisions.length;
      }
      continue;
    }

    const existing = JSON.parse(readFileSync(outPath, 'utf8')) as ForexDateFile;
    const existingRevisions = Array.isArray(existing.revisions) ? existing.revisions : [];
    const existingCanonicalSha =
      existing.raw_sha256 ??
      sha256Hex(
        JSON.stringify({
          date: existing.date,
          published_on: existing.published_on ?? null,
          modified_on: existing.modified_on ?? null,
          rates: Array.isArray(existing.rates) ? existing.rates : [],
        }),
      );

    const currentSnap = {
      raw_sha256: existingCanonicalSha,
      published_on: existing.published_on ?? null,
      modified_on: existing.modified_on ?? null,
    };
    const seenKeys = new Set<string>(existingRevisions.map((r) => snapshotKey(r)));
    seenKeys.add(snapshotKey(currentSnap));

    const newRevisions: ForexRevision[] = [...existingRevisions];
    let addedHere = 0;

    // Preserve any newly discovered earlier distinct snapshots without disturbing current.
    for (const snap of earlierIncoming) {
      const k = snapshotKey(snap);
      if (seenKeys.has(k)) continue;
      seenKeys.add(k);
      newRevisions.push({
        archived_at: fetchedAt,
        published_on: snap.published_on,
        modified_on: snap.modified_on,
        rates: snap.rates,
        raw_sha256: snap.raw_sha256,
        source_url: snap.source_url,
        fetched_at: fetchedAt,
      });
      addedHere++;
    }

    const latestKey = snapshotKey(latest);
    const currentKey = snapshotKey(currentSnap);
    const latestAlreadyCurrent = latestKey === currentKey;
    const latestAlreadyArchived = existingRevisions.some((r) => snapshotKey(r) === latestKey);

    if (latestAlreadyCurrent || latestAlreadyArchived) {
      if (addedHere === 0) {
        unchanged++;
        continue;
      }
      const updatedDoc: ForexDateFile = {
        ...existing,
        revisions: newRevisions,
      };
      writeFileSync(outPath, `${JSON.stringify(updatedDoc, null, 2)}\n`, 'utf8');
      revisionsAppended += addedHere;
      continue;
    }

    // Archive existing current snapshot before replacing top-level with the newer snapshot.
    newRevisions.push({
      archived_at: fetchedAt,
      published_on: currentSnap.published_on,
      modified_on: currentSnap.modified_on,
      rates: Array.isArray(existing.rates) ? existing.rates : [],
      raw_sha256: currentSnap.raw_sha256,
      source_url: existing.source_url,
      fetched_at: existing.fetched_at,
    });
    addedHere++;

    const updatedDoc: ForexDateFile = {
      date,
      published_on: latest.published_on,
      modified_on: latest.modified_on,
      rates: latest.rates,
      raw_sha256: latest.raw_sha256,
      source_url: latest.source_url,
      fetched_at: fetchedAt,
      revisions: newRevisions,
    };
    writeFileSync(outPath, `${JSON.stringify(updatedDoc, null, 2)}\n`, 'utf8');
    revisionsAppended += addedHere;
    warnings.push(
      `Revision appended for ${date}: modified_on ${currentSnap.modified_on ?? 'null'} -> ${latest.modified_on ?? 'null'}`,
    );
  }

  if (totalReported !== null && rowCount !== totalReported && fatalError === null) {
    warnings.push(`Forex row_count (${rowCount}) != pagination.total (${totalReported})`);
  }

  const meta: ForexMetaFile = {
    schema_version: '1.0',
    dataset: 'nrb_forex',
    run_date: runDate,
    fetched_at: fetchedAt,
    from: fromDate,
    to: runDate,
    source_url: forexPageUrl(1, fromDate, runDate),
    source_urls: pageStatuses.map((p) => p.source_url),
    http_status: firstHttpStatus,
    raw_sha256: sha256Hex(rawChunks.join('\n')),
    row_count: rowCount,
    pages_fetched: pagesFetched,
    total_pages_reported_by_api: totalPagesReported,
    total_reported_by_api: totalReported,
    written_new: writtenNew,
    unchanged,
    revisions_appended: revisionsAppended,
    min_date: minDate,
    max_date: maxDate,
    error: fatalError,
    warnings,
    page_statuses: pageStatuses,
  };

  const metaPath = path.join(metaDir, `macro-forex-${runDate}.json`);
  writeFileSync(metaPath, `${JSON.stringify(meta, null, 2)}\n`, 'utf8');

  return {
    meta_file: metaPath,
    http_status: firstHttpStatus,
    pages_fetched: pagesFetched,
    total_pages_reported: totalPagesReported,
    row_count: rowCount,
    written_new: writtenNew,
    unchanged,
    revisions_appended: revisionsAppended,
    min_date: minDate,
    max_date: maxDate,
    warnings_count: warnings.length,
    error: fatalError,
  };
}

async function collectWorldBank(runDate: string, fetchedAt: string): Promise<Array<Record<string, unknown>>> {
  const wbDir = path.join('data', 'macro', 'worldbank');
  ensureDir(wbDir);
  const currentYear = Number(runDate.slice(0, 4));
  const summaries: Array<Record<string, unknown>> = [];

  for (const indicator of WB_INDICATORS) {
    const baseUrl = `${WB_BASE_URL}/${indicator}?format=json&per_page=100`;
    const sourceUrls: string[] = [];
    const rawBodies: string[] = [];
    const warnings: string[] = [];
    const allRows: Array<{
      indicator?: { id?: string; value?: string };
      country?: { id?: string; value?: string };
      date?: string;
      value?: number | null;
      unit?: string;
      obs_status?: string;
      decimal?: number;
    }> = [];

    let httpStatus: number | null = null;
    let lastUpdated: string | null = null;
    let errMsg: string | null = null;
    let pages = 1;

    for (let page = 1; page <= pages; page++) {
      const url = page === 1 ? baseUrl : `${baseUrl}&page=${page}`;
      sourceUrls.push(url);
      try {
        const { status, text } = await fetchText(url);
        if (httpStatus === null) httpStatus = status;
        rawBodies.push(text);
        if (status < 200 || status >= 300) {
          errMsg = `HTTP ${status} on page ${page}`;
          break;
        }
        const parsed = JSON.parse(text) as unknown;
        if (!Array.isArray(parsed) || parsed.length < 2) {
          errMsg = `Unexpected World Bank response structure on page ${page}`;
          break;
        }
        const meta = parsed[0] as { pages?: number; lastupdated?: string } | null;
        const rows = Array.isArray(parsed[1]) ? parsed[1] : [];
        if (typeof meta?.pages === 'number' && meta.pages > 1) {
          pages = Math.min(meta.pages, 20);
        }
        if (typeof meta?.lastupdated === 'string') {
          lastUpdated = meta.lastupdated;
        }
        allRows.push(...rows);
      } catch (err) {
        errMsg = err instanceof Error ? err.message : String(err);
        break;
      }
    }

    const observations: WorldBankObservation[] = allRows
      .map((row) => ({
        year: Number(row.date),
        value: typeof row.value === 'number' && Number.isFinite(row.value) ? row.value : null,
        unit: typeof row.unit === 'string' && row.unit.length > 0 ? row.unit : null,
        obs_status: typeof row.obs_status === 'string' && row.obs_status.length > 0 ? row.obs_status : null,
        decimal: typeof row.decimal === 'number' ? row.decimal : null,
      }))
      .filter((o) => Number.isFinite(o.year))
      .sort((a, b) => a.year - b.year);

    const nonNull = observations.filter((o): o is WorldBankObservation & { value: number } => o.value !== null);
    const minYearNonNull = nonNull.length > 0 ? nonNull[0].year : null;
    const maxYearNonNull = nonNull.length > 0 ? nonNull[nonNull.length - 1].year : null;
    const latestNonNull =
      nonNull.length > 0
        ? { year: nonNull[nonNull.length - 1].year, value: nonNull[nonNull.length - 1].value }
        : null;

    if (maxYearNonNull !== null && currentYear - maxYearNonNull > 2) {
      warnings.push(
        `Series appears stale: latest non-null observation is ${maxYearNonNull} (${currentYear - maxYearNonNull} years behind ${currentYear}).`,
      );
    }

    const doc: WorldBankOutput = {
      schema_version: '1.0',
      dataset: 'worldbank',
      indicator,
      indicator_name: allRows[0]?.indicator?.value ?? null,
      country: 'NP',
      country_name: allRows[0]?.country?.value ?? null,
      source_url: baseUrl,
      source_urls: sourceUrls,
      http_status: httpStatus,
      raw_sha256: rawBodies.length > 0 ? sha256Hex(rawBodies.join('\n')) : null,
      fetched_at: fetchedAt,
      last_updated: lastUpdated,
      total_records: observations.length,
      non_null_count: nonNull.length,
      null_count: observations.length - nonNull.length,
      min_year_non_null: minYearNonNull,
      max_year_non_null: maxYearNonNull,
      latest_non_null: latestNonNull,
      warnings,
      error: errMsg,
      observations,
    };

    const outPath = path.join(wbDir, `${indicator}.json`);
    writeFileSync(outPath, `${JSON.stringify(doc, null, 2)}\n`, 'utf8');

    summaries.push({
      indicator,
      file: outPath,
      http_status: httpStatus,
      total_records: doc.total_records,
      non_null_count: doc.non_null_count,
      min_year_non_null: minYearNonNull,
      max_year_non_null: maxYearNonNull,
      latest_non_null: latestNonNull,
      warnings_count: warnings.length,
      error: errMsg,
    });
  }

  return summaries;
}

function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&#8211;/g, '-')
    .replace(/&#8212;/g, '-')
    .replace(/&nbsp;/g, ' ');
}

function stripTags(s: string): string {
  return decodeHtmlEntities(s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
}

function parsePostedDateIso(raw: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  const parsed = Date.parse(cleaned);
  if (!Number.isFinite(parsed)) return null;
  const d = new Date(parsed);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  // Use local calendar parts from regex when month-name format is present to avoid TZ shift
  const m = cleaned.match(/^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/);
  if (m) {
    const monthNames: Record<string, string> = {
      january: '01',
      february: '02',
      march: '03',
      april: '04',
      may: '05',
      june: '06',
      july: '07',
      august: '08',
      september: '09',
      october: '10',
      november: '11',
      december: '12',
    };
    const mon = monthNames[m[1].toLowerCase()];
    if (mon) return `${m[3]}-${mon}-${m[2].padStart(2, '0')}`;
  }
  return `${yyyy}-${mm}-${dd}`;
}

function parsePeriodFields(titleRaw: string): { period_bs: string | null; period_ad_mid: string | null } {
  const clean = titleRaw.replace(/\s+/g, ' ').trim();
  const bsMatch = clean.match(/(\d{4})\s*[-/]\s*(\d{1,2})/);
  const periodBs = bsMatch ? `${bsMatch[1]}-${bsMatch[2].padStart(2, '0')}` : null;
  const parenMatch = clean.match(/\(([^)]+)\)/);
  const periodAdMid = parenMatch ? parenMatch[1].replace(/\s*,\s*/g, ', ').replace(/\s+/g, ' ').trim() : null;
  return { period_bs: periodBs, period_ad_mid: periodAdMid };
}

function normalizeAbsoluteUrl(href: string): string | null {
  const trimmed = decodeHtmlEntities(href).trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('/')) return `https://www.nrb.org.np${trimmed}`;
  return null;
}

async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let idx = 0;
  async function next(): Promise<void> {
    while (idx < items.length) {
      const current = idx++;
      await worker(items[current]);
    }
  }
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, () => next());
  await Promise.all(runners);
}

async function collectNrbMonthlyIndex(fetchedAt: string): Promise<Record<string, unknown>> {
  const outDir = path.join('data', 'macro', 'nrb-monthly');
  ensureDir(outDir);

  const pageStatuses: NrbMonthlyIndexFile['page_statuses'] = [];
  const warnings: string[] = [];
  const seenXlsxUrls = new Set<string>();
  const entries: NrbMonthlyIndexEntry[] = [];

  let maxPageDiscovered = 1;
  let pagesCrawled = 0;
  let totalArchiveItemsSeen = 0;
  let pdfOnlyItemsSkipped = 0;

  for (let page = 1; page <= NRB_MONTHLY_MAX_PAGES; page++) {
    if (page > maxPageDiscovered) break;
    const url = page === 1 ? NRB_MONTHLY_BASE_URL : `${NRB_MONTHLY_BASE_URL}page/${page}/`;
    try {
      const { status, text } = await fetchText(url);
      const rawHash = sha256Hex(text);
      if (status < 200 || status >= 300) {
        pageStatuses.push({
          page,
          source_url: url,
          http_status: status,
          raw_sha256: rawHash,
          items_found: 0,
          xlsx_found: 0,
          error: `HTTP ${status}`,
        });
        warnings.push(`NRB monthly page ${page} returned HTTP ${status}`);
        break;
      }

      const pageNumMatches = [...text.matchAll(/monthly-statistics\/page\/(\d+)\//gi)].map((m) => Number(m[1]));
      for (const pn of pageNumMatches) {
        if (Number.isFinite(pn) && pn > maxPageDiscovered && pn <= NRB_MONTHLY_MAX_PAGES) {
          maxPageDiscovered = pn;
        }
      }

      const liMatches = [...text.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)].map((m) => m[1]);
      const archiveLis = liMatches.filter(
        (li) => li.includes('nrb.org.np/bfr/') || /\.xlsx/i.test(li) || /icon-xlsx|icon-pdf/i.test(li),
      );

      let xlsxFoundOnPage = 0;
      for (const li of archiveLis) {
        totalArchiveItemsSeen++;

        const detailMatch = li.match(
          /<span[^>]*class=["'][^"']*text-primary[^"']*["'][^>]*>[\s\S]*?<a\s+[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i,
        );
        const detailUrl = detailMatch ? normalizeAbsoluteUrl(detailMatch[1]) : null;
        const titleRaw = detailMatch ? stripTags(detailMatch[2]) : '';
        const { period_bs, period_ad_mid } = parsePeriodFields(titleRaw);

        const xlsxMatch = li.match(/href=["']([^"']*\.xlsx(?:\?[^"']*)?)["']/i);
        const xlsxUrl = xlsxMatch ? normalizeAbsoluteUrl(xlsxMatch[1]) : null;

        const pdfMatch = li.match(/href=["']([^"']*\.pdf(?:\?[^"']*)?)["']/i);
        const pdfUrl = pdfMatch ? normalizeAbsoluteUrl(pdfMatch[1]) : null;

        const postedMatch = li.match(
          /<span[^>]*class=["'][^"']*mr-3\s+text-muted[^"']*["'][^>]*>([\s\S]*?)<\/span>/i,
        );
        const postedDateRaw = postedMatch ? stripTags(postedMatch[1]) : null;
        const postedDate = parsePostedDateIso(postedDateRaw);

        const xlsxSizeMatch = li.match(
          /<span[^>]*text-uppercase[^>]*>([^<]+)<\/span>\s*<span[^>]*icon-xlsx[^>]*>/i,
        );
        const pdfSizeMatch = li.match(
          /<span[^>]*text-uppercase[^>]*>([^<]+)<\/span>\s*<span[^>]*icon-pdf[^>]*>/i,
        );

        if (!xlsxUrl) {
          pdfOnlyItemsSkipped++;
          continue;
        }

        if (seenXlsxUrls.has(xlsxUrl)) {
          warnings.push(`Duplicate xlsx_url skipped on page ${page}: ${xlsxUrl}`);
          continue;
        }
        seenXlsxUrls.add(xlsxUrl);
        xlsxFoundOnPage++;

        entries.push({
          period_bs,
          period_ad_mid,
          title_raw: titleRaw,
          posted_date: postedDate,
          posted_date_raw: postedDateRaw,
          xlsx_url: xlsxUrl,
          pdf_url: pdfUrl,
          detail_url: detailUrl,
          bytes: null,
          bytes_source: 'unavailable',
          listed_xlsx_size_text: xlsxSizeMatch ? stripTags(xlsxSizeMatch[1]) : null,
          listed_pdf_size_text: pdfSizeMatch ? stripTags(pdfSizeMatch[1]) : null,
          listing_page: page,
        });
      }

      pagesCrawled++;
      pageStatuses.push({
        page,
        source_url: url,
        http_status: status,
        raw_sha256: rawHash,
        items_found: archiveLis.length,
        xlsx_found: xlsxFoundOnPage,
        error: null,
      });

      if (page < maxPageDiscovered) {
        await sleep(MONTHLY_PAGE_SLEEP_MS);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      pageStatuses.push({
        page,
        source_url: url,
        http_status: null,
        raw_sha256: null,
        items_found: 0,
        xlsx_found: 0,
        error: msg,
      });
      warnings.push(`NRB monthly page ${page} error: ${msg}`);
      break;
    }
  }

  // HEAD each xlsx_url for exact Content-Length without downloading the file body.
  let headResolved = 0;
  let headUnavailable = 0;
  await runWithConcurrency(entries, HEAD_CONCURRENCY, async (entry) => {
    const bytes = await headContentLength(entry.xlsx_url);
    if (bytes !== null) {
      entry.bytes = bytes;
      entry.bytes_source = 'head_content_length';
      headResolved++;
    } else {
      entry.bytes = null;
      entry.bytes_source = 'unavailable';
      headUnavailable++;
    }
  });

  // Sort newest first by period_bs, falling back to posted_date.
  entries.sort((a, b) => {
    const ka = a.period_bs ?? a.posted_date ?? '';
    const kb = b.period_bs ?? b.posted_date ?? '';
    return kb.localeCompare(ka);
  });

  const indexDoc: NrbMonthlyIndexFile = {
    schema_version: '1.0',
    dataset: 'nrb_monthly_statistics_index',
    updated_at: fetchedAt,
    source_url: NRB_MONTHLY_BASE_URL,
    pages_crawled: pagesCrawled,
    max_page_discovered: maxPageDiscovered,
    total_archive_items_seen: totalArchiveItemsSeen,
    entries_with_xlsx: entries.length,
    pdf_only_items_skipped: pdfOnlyItemsSkipped,
    entries_with_pdf_url: entries.filter((e) => e.pdf_url !== null).length,
    head_bytes_resolved: headResolved,
    head_bytes_unavailable: headUnavailable,
    note: 'Index only. XLSX and PDF files are intentionally NOT downloaded. Empty pdf href="" tags on NRB listing pages are stored as pdf_url: null.',
    warnings,
    page_statuses: pageStatuses,
    entries,
  };

  const outPath = path.join(outDir, 'index.json');
  writeFileSync(outPath, `${JSON.stringify(indexDoc, null, 2)}\n`, 'utf8');

  const bsPeriods = entries.map((e) => e.period_bs).filter((x): x is string => x !== null).sort();

  return {
    file: outPath,
    pages_crawled: pagesCrawled,
    max_page_discovered: maxPageDiscovered,
    total_archive_items_seen: totalArchiveItemsSeen,
    entries_with_xlsx: entries.length,
    pdf_only_items_skipped: pdfOnlyItemsSkipped,
    entries_with_pdf_url: indexDoc.entries_with_pdf_url,
    earliest_period_bs: bsPeriods[0] ?? null,
    latest_period_bs: bsPeriods[bsPeriods.length - 1] ?? null,
    head_bytes_resolved: headResolved,
    head_bytes_unavailable: headUnavailable,
    warnings_count: warnings.length,
  };
}

async function main(): Promise<void> {
  const runDate = getNepalToday();
  const fetchedAt = new Date().toISOString();

  const forexSummary = await collectNrbForex(runDate, fetchedAt);
  const worldBankSummary = await collectWorldBank(runDate, fetchedAt);
  const monthlySummary = await collectNrbMonthlyIndex(fetchedAt);

  console.log(
    JSON.stringify(
      {
        run_date: runDate,
        fetched_at: fetchedAt,
        nrb_forex: forexSummary,
        worldbank: worldBankSummary,
        nrb_monthly_index: monthlySummary,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(0);
});
