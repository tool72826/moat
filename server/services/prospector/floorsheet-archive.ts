/**
 * FLOORSHEET HISTORY COLLECTOR (Phase 1)
 * ------------------------------------------------------------------
 * Ingests the multi-year daily floorsheet CSV archive
 * (github.com/socrateai-official/nepse-open-data — verified live:
 * 2024-01-01 → present, ~660 trading days, broker codes present,
 * actively updated) into the raw landing zone, validating every row
 * against the Phase 0 FloorsheetTrade contract before it may enter
 * the parsed store. Kill criteria live in the auditor: history must
 * reach 2 years and parse coverage 95%.
 *
 * CSV grammar (measured, stable):
 *   transaction,symbol,buyer,seller,quantity,rate,amount,date
 *   2026112505000001,STC,49,58,10.0,6000.0,60000.0,2026-11-25
 *
 * Resume-safe: days already in the manifest are skipped unless
 * --force. One manifest entry per day keeps the audit honest.
 */

import { validateRows, validateFloorsheetTrade, type FloorsheetTrade } from '../engine-core/contracts';
import type { CollectorReport, DayManifest, Holiday } from './types';
import { TradingCalendar, nptDateString } from './calendar';
import { cachedHolidays } from './announcements';
import {
  floorsheetParsedPath,
  floorsheetRawPath,
  readJson,
  readText,
  saveDayManifest,
  dayManifestFor,
  writeJson,
  writeText,
  writeJsonl,
} from './store';

const ARCHIVE_OWNER = 'socrateai-official';
const ARCHIVE_REPO = 'nepse-open-data';
const ARCHIVE_DIR = 'floorsheet';
const RAW_BASE = `https://raw.githubusercontent.com/${ARCHIVE_OWNER}/${ARCHIVE_REPO}/main/${ARCHIVE_DIR}`;
const TREES_URL = `https://api.github.com/repos/${ARCHIVE_OWNER}/${ARCHIVE_REPO}/git/trees/main?recursive=1`;
const ARCHIVE_START = '2024-01-01'; // first file in the archive (verified)
const LISTING_CACHE_PATH = 'manifests/archive-listing.json';
const LISTING_TTL_MS = 24 * 3600_000;

const CSV_HEADER = 'transaction,symbol,buyer,seller,quantity,rate,amount,date';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function githubHeaders(): Record<string, string> {
  const h: Record<string, string> = {
    'User-Agent': 'nepse-prospector/1.0 (market research; contact: repo owner)',
    Accept: 'application/vnd.github+json',
  };
  const token = process.env.GITHUB_TOKEN;
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

export interface ArchiveDayFile {
  date: string;
  path: string;
  size: number;
}

interface ListingCache {
  fetchedAt: string;
  via: 'github-trees' | 'head-probe';
  days: ArchiveDayFile[];
}

/**
 * List all floorsheet_YYYY-MM-DD.csv files in the archive.
 * Strategy chain (each rate-limit-proof in its own way):
 *   1. fresh local cache (24h TTL);
 *   2. GitHub git/trees API (needs no auth for public repos, but
 *      rate-limits unauthenticated IPs);
 *   3. HEAD-probe the raw CDN for every expected trading day from
 *      the era-aware calendar (Fastly CDN — effectively unrate-limited).
 */
export async function listArchiveDays(today: string, holidays: Holiday[] = []): Promise<ArchiveDayFile[]> {
  const cache = readJson<ListingCache>(LISTING_CACHE_PATH);
  if (cache && Date.now() - Date.parse(cache.fetchedAt) < LISTING_TTL_MS && cache.days.length > 0) {
    return cache.days;
  }

  // 2. GitHub trees API
  try {
    const res = await fetch(TREES_URL, { headers: githubHeaders(), signal: AbortSignal.timeout(20_000) });
    if (res.ok) {
      const data = (await res.json()) as { tree?: Array<{ path: string; type: string; size?: number }> };
      const days: ArchiveDayFile[] = [];
      for (const node of data.tree ?? []) {
        const m = node.path.match(/^floorsheet\/floorsheet_(\d{4}-\d{2}-\d{2})\.csv$/);
        if (m) days.push({ date: m[1], path: node.path, size: node.size ?? 0 });
      }
      if (days.length > 0) {
        days.sort((a, b) => (a.date < b.date ? -1 : 1));
        writeJson(LISTING_CACHE_PATH, { fetchedAt: new Date().toISOString(), via: 'github-trees', days } satisfies ListingCache);
        return days;
      }
    }
  } catch {
    /* fall through to HEAD probing */
  }

  // 3. HEAD-probe the CDN for every candidate trading day.
  const calendar = new TradingCalendar(holidays);
  const candidates = calendar.tradingDaysBetween(ARCHIVE_START, today);
  const days: ArchiveDayFile[] = [];
  for (const d of candidates) {
    const url = `${RAW_BASE}/floorsheet_${d}.csv`;
    try {
      const res = await fetch(url, { method: 'HEAD', headers: { 'User-Agent': 'nepse-prospector/1.0' }, signal: AbortSignal.timeout(10_000) });
      if (res.ok) {
        const size = Number(res.headers.get('content-length') ?? 0);
        days.push({ date: d, path: `floorsheet/floorsheet_${d}.csv`, size });
      }
    } catch {
      /* network hiccup: treat as absent; a later --force run can retry */
    }
    await sleep(60); // polite CDN spacing
  }
  if (days.length > 0) {
    writeJson(LISTING_CACHE_PATH, { fetchedAt: new Date().toISOString(), via: 'head-probe', days } satisfies ListingCache);
  }
  return days;
}

export interface ArchiveOptions {
  from?: string;   // YYYY-MM-DD
  to?: string;     // YYYY-MM-DD
  limit?: number;  // cap on downloads per run
  force?: boolean; // re-download days already in the manifest
  delayMs?: number;
  today?: string;  // NPT today (injected for determinism in tests)
  holidays?: Holiday[];
}

function parseCsvDay(csv: string, fileNameDate: string): { rows: unknown[]; badHeader: boolean } {
  const lines = csv.split(/\r?\n/).filter((l) => l.trim() !== '');
  if (lines.length === 0) return { rows: [], badHeader: false };
  const header = lines[0].trim().toLowerCase().replace(/\s+/g, '');
  if (header !== CSV_HEADER) return { rows: [], badHeader: true };

  const rows: unknown[] = [];
  for (const line of lines.slice(1)) {
    const c = line.split(',');
    if (c.length !== 8) {
      rows.push({ __malformed: true, raw: line });
      continue;
    }
    const qty = Number(c[4]);
    const rate = Number(c[5]);
    const amount = Number(c[6]);
    rows.push({
      contractId: String(c[0].trim()),
      symbol: c[1].trim().toUpperCase(),
      buyerBroker: c[2].trim() === '' ? null : Number(c[2]),
      sellerBroker: c[3].trim() === '' ? null : Number(c[3]),
      qty: Number.isFinite(qty) ? Math.trunc(qty) : NaN,
      rate,
      amount,
      businessDate: (c[7] ?? '').trim().slice(0, 10) || fileNameDate,
    });
  }
  return { rows, badHeader: false };
}

export async function collectFloorsheetArchive(opts: ArchiveOptions = {}): Promise<CollectorReport> {
  const failures: string[] = [];
  let days: ArchiveDayFile[];
  try {
    days = await listArchiveDays(opts.today ?? nptDateString(), opts.holidays ?? cachedHolidays());
  } catch (e) {
    return { ok: false, detail: `archive listing failed: ${e}`, failures: [String(e)] };
  }

  const inWindow = days.filter(
    (d) => (!opts.from || d.date >= opts.from) && (!opts.to || d.date <= opts.to)
  );

  const pending = opts.force ? inWindow : inWindow.filter((d) => !dayManifestFor(d.date));
  const capped = opts.limit ? pending.slice(0, opts.limit) : pending;
  const skipped = inWindow.length - capped.length;

  let rowsValid = 0;
  let rowsTotal = 0;
  let ingested = 0;
  const delay = opts.delayMs ?? 600;

  for (const day of capped) {
    const fileName = `floorsheet_${day.date}.csv`;
    const relRaw = floorsheetRawPath(day.date);
    let csv: string | null = readText(relRaw);

    if (!csv || opts.force) {
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          const res = await fetch(`${RAW_BASE}/${fileName}`, {
            headers: { 'User-Agent': 'nepse-prospector/1.0', Accept: 'text/csv,*/*' },
            signal: AbortSignal.timeout(90_000),
          });
          if (res.ok) {
            csv = await res.text();
            writeText(relRaw, csv);
            break;
          }
          if (res.status === 404) {
            failures.push(`${day.date}: 404 (file vanished from archive)`);
            csv = null;
            break;
          }
          await sleep(500 * attempt);
        } catch (e) {
          if (attempt === 3) failures.push(`${day.date}: ${e}`);
          await sleep(500 * attempt);
        }
      }
      await sleep(delay);
    }

    if (!csv) continue;

    const { rows, badHeader } = parseCsvDay(csv, day.date);
    if (badHeader) {
      failures.push(`${day.date}: unexpected CSV header`);
      continue;
    }

    const batch = validateRows<FloorsheetTrade>(rows, (raw) => {
      if (raw && typeof raw === 'object' && (raw as { __malformed?: boolean }).__malformed) {
        return { ok: false, errors: ['malformed CSV line (≠8 columns)'] } as const;
      }
      return validateFloorsheetTrade(raw);
    });

    writeJsonl(floorsheetParsedPath(day.date), batch.valid);

    const rejectReasons: Record<string, number> = {};
    for (const rej of batch.rejected.slice(0, 5000)) {
      for (const err of rej.errors) {
        rejectReasons[err.split(':')[0]] = (rejectReasons[err.split(':')[0]] ?? 0) + 1;
      }
    }

    const manifest: DayManifest = {
      date: day.date,
      source: 'archive-csv',
      rowsTotal: rows.length,
      rowsValid: batch.valid.length,
      rowsQuarantined: batch.rejected.length,
      coverage: rows.length === 0 ? 0 : batch.valid.length / rows.length,
      bytes: Buffer.byteLength(csv),
      fetchedAt: new Date().toISOString(),
      topRejectReasons: rejectReasons,
    };
    saveDayManifest(manifest);

    rowsValid += batch.valid.length;
    rowsTotal += rows.length;
    ingested++;
  }

  const coverage = rowsTotal === 0 ? 0 : rowsValid / rowsTotal;
  return {
    ok: ingested > 0 || skipped > 0,
    detail:
      `archive: ${ingested} days ingested, ${skipped} already present/` +
      `${inWindow.length} in window${opts.from ? ` (${opts.from}→${opts.to ?? days[days.length - 1]?.date ?? '?'})` : ''}` +
      (failures.length > 0 ? `; ${failures.length} failures` : ''),
    daysIngested: ingested,
    daysSkipped: skipped,
    rowsValid,
    rowsQuarantined: rowsTotal - rowsValid,
    coverage,
    failures,
    extras: { archiveDaysAvailable: days.length, firstDay: days[0]?.date ?? null, lastDay: days[days.length - 1]?.date ?? null },
  };
}
