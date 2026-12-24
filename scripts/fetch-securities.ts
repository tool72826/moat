import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FETCH_TIMEOUT_MS = 20_000;
const PAGE_SIZE = 100;
const MAX_PAGES = 50;
const SECURITY_BASE_URL = 'https://sharehubnepal.com/data/api/v1/security';
const NEPSE_SPA_GAP =
  'https://www.nepalstock.com/: Angular SPA — not scraped without a browser (permanent gap).';

type SecurityStatus = 'active' | 'delisted' | 'merged' | 'suspended';
type ShareClass = 'public' | 'promoter';

interface NameHistoryEntry {
  name: string;
  from: string | null;
  to: string | null;
}

export interface SecurityMasterRecord {
  symbol: string;
  security_id: number | string | null;
  name: string | null;
  sector: string | null;
  instrument_type: string | null;
  status: SecurityStatus;
  listed_date: string | null;
  delisted_date: string | null;
  merged_into: string | null;
  swap_ratio: number | null;
  share_class: ShareClass;
  name_history: NameHistoryEntry[];
  source_url: string;
  raw_sha256: string;
  first_seen: string;
  last_seen: string;
}

interface SecurityMasterFile {
  schema_version: string;
  updated_at: string;
  total_securities: number;
  counts_by_status: Record<SecurityStatus, number>;
  counts_by_share_class: Record<ShareClass, number>;
  securities: SecurityMasterRecord[];
}

interface ShareHubSecurityRow {
  id?: number | string | null;
  nepseId?: number | string | null;
  symbol?: string | null;
  name?: string | null;
  securityName?: string | null;
  activeStatus?: string | null;
  instrument?: string | null;
  sector?: string | null;
  isPromoter?: boolean | null;
}

interface ShareHubSecurityPageResponse {
  success?: boolean;
  data?: {
    pageIndex?: number;
    totalPages?: number;
    totalItems?: number;
    pageSize?: number;
    content?: ShareHubSecurityRow[];
  };
}

interface PageFetchMeta {
  page: number;
  url: string;
  http_status: number | null;
  item_count: number;
  raw_sha256: string | null;
  error: string | null;
}

interface SecuritiesRunMeta {
  date: string;
  fetched_at: string;
  status: 'ok' | 'failed';
  source_url: string;
  http_status: number | null;
  raw_sha256: string | null;
  total_items_reported: number | null;
  fetched_count: number;
  master_total: number;
  newly_added: number;
  disappeared_symbols: string[];
  name_changes: Array<{ symbol: string; from: string; to: string }>;
  counts_by_status: Record<SecurityStatus, number>;
  counts_by_share_class: Record<ShareClass, number>;
  source_active_status_counts: Record<string, number>;
  pages: PageFetchMeta[];
  gaps: string[];
  warnings: string[];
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

function mapActiveStatus(rawStatus: string | null | undefined): {
  status: SecurityStatus;
  rawCode: string;
} {
  const code = (rawStatus ?? '').trim().toUpperCase() || 'UNKNOWN';
  switch (code) {
    case 'A':
    case 'N': // Open Ended Mutual Fund (SIP) schemes in ShareHub v1/security
      return { status: 'active', rawCode: code };
    case 'D':
      return { status: 'delisted', rawCode: code };
    case 'M':
      return { status: 'merged', rawCode: code };
    case 'S':
    case 'I': // Inactive / non-trading securities
      return { status: 'suspended', rawCode: code };
    default:
      return { status: 'suspended', rawCode: code };
  }
}

function countByStatus(records: SecurityMasterRecord[]): Record<SecurityStatus, number> {
  const counts: Record<SecurityStatus, number> = {
    active: 0,
    delisted: 0,
    merged: 0,
    suspended: 0,
  };
  for (const r of records) {
    counts[r.status] = (counts[r.status] ?? 0) + 1;
  }
  return counts;
}

function countByShareClass(records: SecurityMasterRecord[]): Record<ShareClass, number> {
  const counts: Record<ShareClass, number> = { public: 0, promoter: 0 };
  for (const r of records) {
    counts[r.share_class] = (counts[r.share_class] ?? 0) + 1;
  }
  return counts;
}

function loadExistingMaster(masterPath: string): SecurityMasterRecord[] {
  if (!existsSync(masterPath)) return [];
  try {
    const raw = JSON.parse(readFileSync(masterPath, 'utf8')) as Partial<SecurityMasterFile>;
    return Array.isArray(raw.securities) ? raw.securities : [];
  } catch {
    return [];
  }
}

async function fetchPage(page: number): Promise<{
  ok: boolean;
  url: string;
  status: number | null;
  bytes: Buffer | null;
  json: ShareHubSecurityPageResponse | null;
  error: string | null;
}> {
  const url = `${SECURITY_BASE_URL}?Page=${page}&Size=${PAGE_SIZE}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'moat-securities/1.0',
      },
    });
    const bytes = Buffer.from(await res.arrayBuffer());
    if (!res.ok) {
      return { ok: false, url, status: res.status, bytes, json: null, error: `HTTP ${res.status}` };
    }
    try {
      const json = JSON.parse(bytes.toString('utf8')) as ShareHubSecurityPageResponse;
      return { ok: true, url, status: res.status, bytes, json, error: null };
    } catch (parseErr) {
      return {
        ok: false,
        url,
        status: res.status,
        bytes,
        json: null,
        error: `Invalid JSON: ${parseErr instanceof Error ? parseErr.message : String(parseErr)}`,
      };
    }
  } catch (err) {
    return {
      ok: false,
      url,
      status: null,
      bytes: null,
      json: null,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

export function mergeSecuritiesAppendOnly(
  existing: SecurityMasterRecord[],
  incoming: Array<{ row: ShareHubSecurityRow; sourceUrl: string; rawSha256: string }>,
  targetDate: string,
): {
  merged: SecurityMasterRecord[];
  newlyAdded: number;
  disappearedSymbols: string[];
  nameChanges: Array<{ symbol: string; from: string; to: string }>;
  sourceActiveStatusCounts: Record<string, number>;
} {
  const bySymbol = new Map<string, SecurityMasterRecord>();
  for (const prev of existing) {
    const key = String(prev.symbol ?? '').trim().toUpperCase();
    if (!key) continue;
    bySymbol.set(key, {
      ...prev,
      symbol: key,
      name_history: Array.isArray(prev.name_history) ? [...prev.name_history] : [],
    });
  }

  const seenIncoming = new Set<string>();
  const sourceActiveStatusCounts: Record<string, number> = {};
  const nameChanges: Array<{ symbol: string; from: string; to: string }> = [];
  let newlyAdded = 0;

  for (const { row, sourceUrl, rawSha256 } of incoming) {
    const symbol = String(row.symbol ?? '').trim().toUpperCase();
    if (!symbol) continue;

    seenIncoming.add(symbol);
    const { status, rawCode } = mapActiveStatus(row.activeStatus);
    sourceActiveStatusCounts[rawCode] = (sourceActiveStatusCounts[rawCode] ?? 0) + 1;

    const cleanName = (row.name ?? row.securityName ?? null);
    const name = typeof cleanName === 'string' && cleanName.trim() ? cleanName.trim() : null;
    const sector = typeof row.sector === 'string' && row.sector.trim() ? row.sector.trim() : null;
    const instrumentType =
      typeof row.instrument === 'string' && row.instrument.trim() ? row.instrument.trim() : null;
    const securityId = row.nepseId ?? row.id ?? null;
    // Public and promoter tickers remain separate rows; driven directly by ShareHub isPromoter.
    const shareClass: ShareClass = row.isPromoter === true ? 'promoter' : 'public';

    const prev = bySymbol.get(symbol);
    if (!prev) {
      newlyAdded++;
      bySymbol.set(symbol, {
        symbol,
        security_id: securityId,
        name,
        sector,
        instrument_type: instrumentType,
        status,
        listed_date: null,
        delisted_date: null,
        merged_into: null,
        swap_ratio: null,
        share_class: shareClass,
        name_history: name ? [{ name, from: targetDate, to: null }] : [],
        source_url: sourceUrl,
        raw_sha256: rawSha256,
        first_seen: targetDate,
        last_seen: targetDate,
      });
      continue;
    }

    const updatedHistory = [...prev.name_history];
    if (name && name !== prev.name) {
      if (prev.name) {
        nameChanges.push({ symbol, from: prev.name, to: name });
      }
      if (updatedHistory.length > 0 && updatedHistory[updatedHistory.length - 1].to === null) {
        updatedHistory[updatedHistory.length - 1] = {
          ...updatedHistory[updatedHistory.length - 1],
          to: targetDate,
        };
      }
      updatedHistory.push({ name, from: targetDate, to: null });
    } else if (name && updatedHistory.length === 0) {
      updatedHistory.push({ name, from: prev.first_seen, to: null });
    }

    bySymbol.set(symbol, {
      ...prev,
      security_id: securityId ?? prev.security_id,
      name: name ?? prev.name,
      sector: sector ?? prev.sector,
      instrument_type: instrumentType ?? prev.instrument_type,
      status,
      // Never infer listing/delisting dates, merged_into, or swap_ratio without an explicit source.
      listed_date: prev.listed_date ?? null,
      delisted_date: prev.delisted_date ?? null,
      merged_into: prev.merged_into ?? null,
      swap_ratio: prev.swap_ratio ?? null,
      share_class: shareClass,
      name_history: updatedHistory,
      source_url: sourceUrl,
      raw_sha256: rawSha256,
      last_seen: targetDate,
    });
  }

  // Append-only: symbols disappearing from the source are never deleted.
  const disappearedSymbols: string[] = [];
  for (const [symbol, rec] of bySymbol.entries()) {
    if (seenIncoming.has(symbol)) continue;
    disappearedSymbols.push(symbol);
    if (rec.status === 'active') {
      bySymbol.set(symbol, {
        ...rec,
        status: 'delisted',
        // Leave delisted_date null and keep last_seen unchanged; never infer delisting dates.
      });
    }
  }

  const merged = Array.from(bySymbol.values()).sort((a, b) => a.symbol.localeCompare(b.symbol));
  return {
    merged,
    newlyAdded,
    disappearedSymbols: disappearedSymbols.sort(),
    nameChanges,
    sourceActiveStatusCounts,
  };
}

function writeMeta(metaPath: string, meta: SecuritiesRunMeta): void {
  writeFileSync(metaPath, JSON.stringify(meta, null, 2) + '\n', 'utf8');
}

async function main(): Promise<void> {
  const targetDate = getNepalDateIso();
  const fetchedAt = new Date().toISOString();
  const secDir = path.join(process.cwd(), 'data', 'securities');
  const metaDir = path.join(process.cwd(), 'data', 'meta');
  ensureDir(secDir);
  ensureDir(metaDir);

  const masterPath = path.join(secDir, 'master.json');
  const metaPath = path.join(metaDir, `securities-${targetDate}.json`);
  const existing = loadExistingMaster(masterPath);

  const pages: PageFetchMeta[] = [];
  const gaps: string[] = [NEPSE_SPA_GAP];
  const warnings: string[] = [
    'ShareHub v1/security does not provide listed_date, delisted_date, merged_into, or swap_ratio; these remain null unless stated by a verified source.',
    'activeStatus mapping: A/N->active (N=Open Ended Mutual Fund SIP), D->delisted, M->merged, S/I->suspended (I=inactive).',
  ];

  const firstPage = await fetchPage(1);
  const firstSha = firstPage.bytes && firstPage.bytes.length > 0 ? sha256Hex(firstPage.bytes) : null;
  const firstContent = firstPage.json?.data?.content;
  const totalPages = Math.min(firstPage.json?.data?.totalPages ?? 0, MAX_PAGES);
  const totalItemsReported = firstPage.json?.data?.totalItems ?? null;

  pages.push({
    page: 1,
    url: firstPage.url,
    http_status: firstPage.status,
    item_count: Array.isArray(firstContent) ? firstContent.length : 0,
    raw_sha256: firstSha,
    error: firstPage.error,
  });

  if (!firstPage.ok || !Array.isArray(firstContent) || totalPages < 1) {
    const errMsg = firstPage.error ?? 'Unexpected ShareHub security API response shape.';
    gaps.push(`${firstPage.url}: ${errMsg}`);
    const meta: SecuritiesRunMeta = {
      date: targetDate,
      fetched_at: fetchedAt,
      status: 'failed',
      source_url: `${SECURITY_BASE_URL}?Page=1&Size=${PAGE_SIZE}`,
      http_status: firstPage.status,
      raw_sha256: firstSha,
      total_items_reported: totalItemsReported,
      fetched_count: 0,
      master_total: existing.length,
      newly_added: 0,
      disappeared_symbols: [],
      name_changes: [],
      counts_by_status: countByStatus(existing),
      counts_by_share_class: countByShareClass(existing),
      source_active_status_counts: {},
      pages,
      gaps,
      warnings,
    };
    writeMeta(metaPath, meta);
    console.log(JSON.stringify({ status: 'failed', error: errMsg, meta_path: `data/meta/securities-${targetDate}.json` }));
    process.exit(0);
  }

  const incoming: Array<{ row: ShareHubSecurityRow; sourceUrl: string; rawSha256: string }> = [];
  const aggregateHasher = createHash('sha256');
  if (firstPage.bytes) aggregateHasher.update(firstPage.bytes);
  for (const row of firstContent) {
    incoming.push({ row, sourceUrl: firstPage.url, rawSha256: firstSha ?? '' });
  }

  let failedAnyPage = false;
  for (let p = 2; p <= totalPages; p++) {
    const res = await fetchPage(p);
    const pSha = res.bytes && res.bytes.length > 0 ? sha256Hex(res.bytes) : null;
    const content = res.json?.data?.content;
    pages.push({
      page: p,
      url: res.url,
      http_status: res.status,
      item_count: Array.isArray(content) ? content.length : 0,
      raw_sha256: pSha,
      error: res.error,
    });
    if (!res.ok || !Array.isArray(content)) {
      failedAnyPage = true;
      gaps.push(`${res.url}: ${res.error ?? 'Unexpected page payload'}`);
      continue;
    }
    if (res.bytes) aggregateHasher.update(res.bytes);
    for (const row of content) {
      incoming.push({ row, sourceUrl: res.url, rawSha256: pSha ?? '' });
    }
  }

  const aggregateSha = aggregateHasher.digest('hex');

  if (failedAnyPage || (totalItemsReported !== null && incoming.length < totalItemsReported)) {
    const reason = failedAnyPage
      ? 'One or more ShareHub security pages failed; refusing to update master.json with a partial snapshot.'
      : `Fetched ${incoming.length} items, fewer than totalItems ${totalItemsReported}; refusing to update master.json.`;
    gaps.push(reason);
    const meta: SecuritiesRunMeta = {
      date: targetDate,
      fetched_at: fetchedAt,
      status: 'failed',
      source_url: `${SECURITY_BASE_URL}?Page=1..${totalPages}&Size=${PAGE_SIZE}`,
      http_status: firstPage.status,
      raw_sha256: aggregateSha,
      total_items_reported: totalItemsReported,
      fetched_count: incoming.length,
      master_total: existing.length,
      newly_added: 0,
      disappeared_symbols: [],
      name_changes: [],
      counts_by_status: countByStatus(existing),
      counts_by_share_class: countByShareClass(existing),
      source_active_status_counts: {},
      pages,
      gaps,
      warnings,
    };
    writeMeta(metaPath, meta);
    console.log(JSON.stringify({ status: 'failed', reason, meta_path: `data/meta/securities-${targetDate}.json` }));
    process.exit(0);
  }

  const { merged, newlyAdded, disappearedSymbols, nameChanges, sourceActiveStatusCounts } =
    mergeSecuritiesAppendOnly(existing, incoming, targetDate);

  const countsByStatus = countByStatus(merged);
  const countsByShareClass = countByShareClass(merged);

  if (disappearedSymbols.length > 0) {
    warnings.push(
      `${disappearedSymbols.length} previously seen symbol(s) absent from current ShareHub response; retained in append-only master with last_seen preserved.`,
    );
  }

  const masterPayload: SecurityMasterFile = {
    schema_version: 'sharehub-security-v1-append-only',
    updated_at: fetchedAt,
    total_securities: merged.length,
    counts_by_status: countsByStatus,
    counts_by_share_class: countsByShareClass,
    securities: merged,
  };

  writeFileSync(masterPath, JSON.stringify(masterPayload, null, 2) + '\n', 'utf8');

  const meta: SecuritiesRunMeta = {
    date: targetDate,
    fetched_at: fetchedAt,
    status: 'ok',
    source_url: `${SECURITY_BASE_URL}?Page=1..${totalPages}&Size=${PAGE_SIZE}`,
    http_status: firstPage.status,
    raw_sha256: aggregateSha,
    total_items_reported: totalItemsReported,
    fetched_count: incoming.length,
    master_total: merged.length,
    newly_added: newlyAdded,
    disappeared_symbols: disappearedSymbols,
    name_changes: nameChanges,
    counts_by_status: countsByStatus,
    counts_by_share_class: countsByShareClass,
    source_active_status_counts: sourceActiveStatusCounts,
    pages,
    gaps,
    warnings,
  };
  writeMeta(metaPath, meta);

  console.log(
    JSON.stringify({
      status: 'ok',
      date: targetDate,
      fetched_count: incoming.length,
      master_total: merged.length,
      newly_added: newlyAdded,
      disappeared_count: disappearedSymbols.length,
      counts_by_status: countsByStatus,
      counts_by_share_class: countsByShareClass,
      source_active_status_counts: sourceActiveStatusCounts,
      master_path: 'data/securities/master.json',
      meta_path: `data/meta/securities-${targetDate}.json`,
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
    const fetchedAt = new Date().toISOString();
    const secDir = path.join(process.cwd(), 'data', 'securities');
    const metaDir = path.join(process.cwd(), 'data', 'meta');
    try {
      ensureDir(metaDir);
      const existing = loadExistingMaster(path.join(secDir, 'master.json'));
      writeMeta(path.join(metaDir, `securities-${targetDate}.json`), {
        date: targetDate,
        fetched_at: fetchedAt,
        status: 'failed',
        source_url: `${SECURITY_BASE_URL}?Page=1&Size=${PAGE_SIZE}`,
        http_status: null,
        raw_sha256: null,
        total_items_reported: null,
        fetched_count: 0,
        master_total: existing.length,
        newly_added: 0,
        disappeared_symbols: [],
        name_changes: [],
        counts_by_status: countByStatus(existing),
        counts_by_share_class: countByShareClass(existing),
        source_active_status_counts: {},
        pages: [],
        gaps: [NEPSE_SPA_GAP, `Unexpected error: ${message}`],
        warnings: [],
      });
    } catch (writeErr) {
      console.error('[fetch-securities] failed to write failure meta:', writeErr);
    }
    console.error('[fetch-securities] unexpected error:', err);
    process.exit(0);
  });
}
