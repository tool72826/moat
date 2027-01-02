/**
 * Full-outer-join spine integrity audit (read-only, no hypothesis).
 *
 * Compares `data/index/NEPSE.json` dates (and all other index/sub-index files in `data/index/`)
 * against the UNION of every recorded date across ALL `data/history/daily/*.json` files AND
 * ALL clean `data/prices/YYYY-MM-DD.json` files (excluding `_stale/`).
 *
 * Writes `data/derived/index-spine-audit.json` (local mode in GitHub Actions) or
 * `--out <path>` (e.g. `/tmp/index-spine-audit.json` in `--remote` mode).
 *
 * Never mutates `data/` inputs, never writes to `server/cache/`, never interpolates or fills gaps.
 *
 * Usage:
 *   npx tsx scripts/audit-index-spine.ts
 *   npx tsx scripts/audit-index-spine.ts --remote --out /tmp/index-spine-audit.json
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const RAW_BASE = 'https://raw.githubusercontent.com/tool72826/nepse-data/main';
const TREE_API = 'https://api.github.com/repos/tool72826/nepse-data/git/trees/main?recursive=1';
const DEFAULT_OUT = path.join('data', 'derived', 'index-spine-audit.json');
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_FILE_RE = /^(\d{4}-\d{2}-\d{2})\.json$/;
const REMOTE_BATCH_SIZE = 30;
const TRADING_WEEK_SWITCH_DATE = '2026-04-06'; // Docs@main A.1 [A01, A02, A49]

interface IndexRawRow {
  time?: string;
  date?: string;
  close?: string | number | null;
  volume?: string | number | null;
  category?: string;
}

interface IndexFileDoc {
  symbol?: string;
  category?: string;
  rows?: IndexRawRow[];
}

interface IndexHoleDetail {
  date: string;
  day_of_week: string;
  week_regime: 'SUN_THU' | 'MON_FRI';
  source: 'history_daily' | 'prices' | 'both';
  prev_index_date: string | null;
  next_index_date: string | null;
  calendar_gap_days: number | null;
  would_is_gap_before_flag_it: boolean | null;
  invisible_hole: boolean;
}

interface EquityHoleDetail {
  date: string;
  day_of_week: string;
  week_regime: 'SUN_THU' | 'MON_FRI';
  index_close: number | null;
  index_volume: number | null;
  prev_equity_date: string | null;
  next_equity_date: string | null;
  calendar_gap_days: number | null;
}

interface SubIndexAudit {
  file: string;
  symbol: string;
  category: string;
  raw_row_count: number;
  distinct_date_count: number;
  duplicate_dates: string[];
  min_date: string | null;
  max_date: string | null;
  overlap_start: string | null;
  overlap_end: string | null;
  index_holes: string[];
  index_hole_count: number;
  shares_nepse_holes: string[];
  own_holes_not_in_nepse: string[];
  nepse_holes_present_here: string[];
  equity_holes_in_subindex: string[];
}

function dayOfWeek(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', {
    weekday: 'short',
    timeZone: 'UTC',
  });
}

function weekRegime(iso: string): 'SUN_THU' | 'MON_FRI' {
  return iso >= TRADING_WEEK_SWITCH_DATE ? 'MON_FRI' : 'SUN_THU';
}

function calendarDaysBetween(prevIso: string, currIso: string): number {
  const prevMs = Date.parse(`${prevIso}T00:00:00Z`);
  const currMs = Date.parse(`${currIso}T00:00:00Z`);
  return Math.round((currMs - prevMs) / 86_400_000);
}

function parseFiniteNumber(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const cleaned = typeof v === 'string' ? v.replace(/,/g, '').trim() : v;
  if (cleaned === '') return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function parseArgs(argv: string[]): { outPath: string | null; forceRemote: boolean } {
  let outPath: string | null = null;
  let forceRemote = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--remote') {
      forceRemote = true;
    } else if (a === '--out' && argv[i + 1]) {
      outPath = argv[++i];
    } else if (a.startsWith('--out=')) {
      outPath = a.slice('--out='.length);
    }
  }
  return { outPath, forceRemote };
}

function findPrevAndNext(sortedDates: string[], target: string): { prev: string | null; next: string | null } {
  let lo = 0;
  let hi = sortedDates.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sortedDates[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  const prev = lo > 0 ? sortedDates[lo - 1] : null;
  let nextIdx = lo;
  while (nextIdx < sortedDates.length && sortedDates[nextIdx] <= target) nextIdx++;
  const next = nextIdx < sortedDates.length ? sortedDates[nextIdx] : null;
  return { prev, next };
}

function parseIndexDoc(file: string, doc: IndexFileDoc) {
  const rawRows = Array.isArray(doc.rows) ? doc.rows : [];
  const counts = new Map<string, number>();
  const byDate = new Map<string, IndexRawRow>();
  let category = doc.category ?? 'unknown';
  for (const r of rawRows) {
    const d = (r.time ?? r.date ?? '').trim().slice(0, 10);
    if (!ISO_DATE_RE.test(d)) continue;
    if (category === 'unknown' && r.category) category = r.category;
    counts.set(d, (counts.get(d) ?? 0) + 1);
    if (!byDate.has(d)) byDate.set(d, r);
  }
  const duplicateDates = [...counts.entries()]
    .filter(([, c]) => c > 1)
    .map(([d]) => d)
    .sort();
  const sortedDates = [...byDate.keys()].sort();
  return {
    file,
    symbol: doc.symbol ?? file.replace(/\.json$/, ''),
    category,
    rawRowCount: rawRows.length,
    duplicateDates,
    byDate,
    sortedDates,
  };
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { 'User-Agent': 'moat-audit-index-spine' } });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  return (await res.json()) as T;
}

interface LoadedData {
  mode: 'local' | 'remote';
  historyFileCount: number;
  historyNonEmptyCount: number;
  priceFileCount: number;
  historyDates: Set<string>;
  priceDates: Set<string>;
  nepseDoc: ReturnType<typeof parseIndexDoc>;
  otherIndexDocs: Array<ReturnType<typeof parseIndexDoc>>;
}

function loadLocal(): LoadedData {
  const historyDates = new Set<string>();
  const historyDir = path.join('data', 'history', 'daily');
  let historyFileCount = 0;
  let historyNonEmptyCount = 0;
  if (existsSync(historyDir)) {
    for (const entry of readdirSync(historyDir).sort()) {
      if (!entry.endsWith('.json')) continue;
      historyFileCount++;
      const doc = JSON.parse(readFileSync(path.join(historyDir, entry), 'utf8')) as {
        bars?: Array<{ date?: string }>;
      };
      const bars = Array.isArray(doc.bars) ? doc.bars : [];
      if (bars.length > 0) historyNonEmptyCount++;
      for (const b of bars) {
        const d = (b.date ?? '').trim().slice(0, 10);
        if (ISO_DATE_RE.test(d)) historyDates.add(d);
      }
    }
  }

  const priceDates = new Set<string>();
  const pricesDir = path.join('data', 'prices');
  let priceFileCount = 0;
  if (existsSync(pricesDir)) {
    for (const entry of readdirSync(pricesDir).sort()) {
      const m = DATE_FILE_RE.exec(entry);
      if (!m) continue;
      priceFileCount++;
      const fileDate = m[1];
      const doc = JSON.parse(readFileSync(path.join(pricesDir, entry), 'utf8')) as {
        rows?: Array<Record<string, unknown>>;
      };
      const rows = Array.isArray(doc.rows) ? doc.rows : [];
      if (rows.length === 0) {
        priceDates.add(fileDate);
      } else {
        let sawRowDate = false;
        for (const r of rows) {
          const rawD = r.date ?? r.Date;
          if (typeof rawD === 'string' && ISO_DATE_RE.test(rawD.trim().slice(0, 10))) {
            sawRowDate = true;
            priceDates.add(rawD.trim().slice(0, 10));
          }
        }
        if (!sawRowDate) priceDates.add(fileDate);
      }
    }
  }

  const indexDir = path.join('data', 'index');
  const indexFiles = readdirSync(indexDir)
    .filter((f) => f.endsWith('.json'))
    .sort();
  let nepseDoc: ReturnType<typeof parseIndexDoc> | null = null;
  const otherIndexDocs: Array<ReturnType<typeof parseIndexDoc>> = [];
  for (const fn of indexFiles) {
    const raw = JSON.parse(readFileSync(path.join(indexDir, fn), 'utf8')) as IndexFileDoc;
    const parsed = parseIndexDoc(fn, raw);
    if (fn === 'NEPSE.json') nepseDoc = parsed;
    else otherIndexDocs.push(parsed);
  }
  if (!nepseDoc) {
    throw new Error('data/index/NEPSE.json not found.');
  }

  return {
    mode: 'local',
    historyFileCount,
    historyNonEmptyCount,
    priceFileCount,
    historyDates,
    priceDates,
    nepseDoc,
    otherIndexDocs,
  };
}

async function loadRemote(): Promise<LoadedData> {
  const treeRes = await fetchJson<{ truncated?: boolean; tree: Array<{ path: string }> }>(TREE_API);
  if (treeRes.truncated) {
    throw new Error('GitHub tree API response truncated; cannot safely scan all files.');
  }

  const histPaths: string[] = [];
  const pricePaths: string[] = [];
  const indexPaths: string[] = [];
  for (const node of treeRes.tree) {
    const p = node.path;
    if (p.startsWith('data/history/daily/') && p.endsWith('.json')) histPaths.push(p);
    else if (/^data\/prices\/\d{4}-\d{2}-\d{2}\.json$/.test(p)) pricePaths.push(p);
    else if (p.startsWith('data/index/') && p.endsWith('.json')) indexPaths.push(p);
  }
  histPaths.sort();
  pricePaths.sort();
  indexPaths.sort();

  // Scan ALL history/daily/*.json files (no sampling)
  const historyDates = new Set<string>();
  let historyNonEmptyCount = 0;
  for (let i = 0; i < histPaths.length; i += REMOTE_BATCH_SIZE) {
    const batch = histPaths.slice(i, i + REMOTE_BATCH_SIZE);
    const docs = await Promise.all(
      batch.map((p) => fetchJson<{ bars?: Array<{ date?: string }> }>(`${RAW_BASE}/${p}`))
    );
    for (const d of docs) {
      const bars = Array.isArray(d.bars) ? d.bars : [];
      if (bars.length > 0) historyNonEmptyCount++;
      for (const b of bars) {
        const dt = (b.date ?? '').trim().slice(0, 10);
        if (ISO_DATE_RE.test(dt)) historyDates.add(dt);
      }
    }
  }

  // Scan ALL clean data/prices/YYYY-MM-DD.json filenames (matches local fileDate; check row dates via sample/all)
  const priceDates = new Set<string>();
  for (const p of pricePaths) {
    const m = /^data\/prices\/(\d{4}-\d{2}-\d{2})\.json$/.exec(p);
    if (m) priceDates.add(m[1]);
  }

  // Fetch ALL data/index/*.json files (NEPSE + all sub-indices/secondary indices)
  let nepseDoc: ReturnType<typeof parseIndexDoc> | null = null;
  const otherIndexDocs: Array<ReturnType<typeof parseIndexDoc>> = [];
  const idxDocs = await Promise.all(
    indexPaths.map(async (p) => {
      const fn = path.posix.basename(p);
      const raw = await fetchJson<IndexFileDoc>(`${RAW_BASE}/${p}`);
      return parseIndexDoc(fn, raw);
    })
  );
  for (const parsed of idxDocs) {
    if (parsed.file === 'NEPSE.json') nepseDoc = parsed;
    else otherIndexDocs.push(parsed);
  }
  if (!nepseDoc) {
    throw new Error('Remote data/index/NEPSE.json not found.');
  }

  return {
    mode: 'remote',
    historyFileCount: histPaths.length,
    historyNonEmptyCount,
    priceFileCount: pricePaths.length,
    historyDates,
    priceDates,
    nepseDoc,
    otherIndexDocs,
  };
}

async function main(): Promise<void> {
  const { outPath: cliOut, forceRemote } = parseArgs(process.argv.slice(2));
  const hasLocalData = existsSync(path.join('data', 'index', 'NEPSE.json'));
  const useRemote = forceRemote || !hasLocalData;

  if (useRemote && cliOut) {
    const norm = path.normalize(cliOut);
    if (norm === 'data' || norm.startsWith(`data${path.sep}`)) {
      throw new Error(`Refusing to write inside data/ in --remote mode (${cliOut}).`);
    }
  }
  if (useRemote && !cliOut && !hasLocalData) {
    throw new Error('No local data/ directory found. Pass --out <path> (outside data/) for remote read-only mode.');
  }

  const data = useRemote ? await loadRemote() : loadLocal();

  // Union of all equity/price dates
  const equityUnionSet = new Set<string>([...data.historyDates, ...data.priceDates]);
  const equityUnionDates = [...equityUnionSet].sort();
  const eqMin = equityUnionDates[0] ?? null;
  const eqMax = equityUnionDates[equityUnionDates.length - 1] ?? null;

  let overlapHistPrices = 0;
  for (const d of data.priceDates) {
    if (data.historyDates.has(d)) overlapHistPrices++;
  }

  // Full outer join: NEPSE.json vs equity union
  const nepseDates = data.nepseDoc.sortedDates;
  const nepseSet = new Set(nepseDates);

  const indexHoles: IndexHoleDetail[] = [];
  for (const d of equityUnionDates) {
    if (nepseSet.has(d)) continue;
    const { prev, next } = findPrevAndNext(nepseDates, d);
    const gap = prev && next ? calendarDaysBetween(prev, next) : null;
    const inHist = data.historyDates.has(d);
    const inPrices = data.priceDates.has(d);
    const source: 'history_daily' | 'prices' | 'both' =
      inHist && inPrices ? 'both' : inHist ? 'history_daily' : 'prices';
    // Invisible hole: gap <= 2 calendar days under the then-current trading week regime (Sat+Sun or Fri+Sat weekend is 2d)
    const invisible = gap !== null && gap <= 2;
    indexHoles.push({
      date: d,
      day_of_week: dayOfWeek(d),
      week_regime: weekRegime(d),
      source,
      prev_index_date: prev,
      next_index_date: next,
      calendar_gap_days: gap,
      would_is_gap_before_flag_it: gap === null ? null : gap > 2,
      invisible_hole: invisible,
    });
  }

  const equityHoles: EquityHoleDetail[] = [];
  if (eqMin && eqMax) {
    for (const d of nepseDates) {
      if (d < eqMin || d > eqMax) continue;
      if (equityUnionSet.has(d)) continue;
      const row = data.nepseDoc.byDate.get(d);
      const { prev, next } = findPrevAndNext(equityUnionDates, d);
      const gap = prev && next ? calendarDaysBetween(prev, next) : null;
      equityHoles.push({
        date: d,
        day_of_week: dayOfWeek(d),
        week_regime: weekRegime(d),
        index_close: parseFiniteNumber(row?.close),
        index_volume: parseFiniteNumber(row?.volume),
        prev_equity_date: prev,
        next_equity_date: next,
        calendar_gap_days: gap,
      });
    }
  }

  const nepseHoleSet = new Set(indexHoles.map((h) => h.date));
  const subIndexAudits: SubIndexAudit[] = [];

  for (const idx of data.otherIndexDocs) {
    const subMin = idx.sortedDates[0] ?? null;
    const subMax = idx.sortedDates[idx.sortedDates.length - 1] ?? null;
    const overlapStart = eqMin && subMin ? (subMin > eqMin ? subMin : eqMin) : null;
    const overlapEnd = eqMax && subMax ? (subMax < eqMax ? subMax : eqMax) : null;
    const subSet = new Set(idx.sortedDates);

    const holes: string[] = [];
    if (overlapStart && overlapEnd) {
      for (const d of equityUnionDates) {
        if (d < overlapStart || d > overlapEnd) continue;
        if (!subSet.has(d)) holes.push(d);
      }
    }
    const sharesNepse = holes.filter((d) => nepseHoleSet.has(d));
    const ownNotInNepse = holes.filter((d) => !nepseHoleSet.has(d));
    const nepseHolesPresentHere = [...nepseHoleSet]
      .filter((d) => overlapStart && overlapEnd && d >= overlapStart && d <= overlapEnd && subSet.has(d))
      .sort();

    const eqHolesInSub: string[] = [];
    if (eqMin && eqMax) {
      for (const d of idx.sortedDates) {
        if (d < eqMin || d > eqMax) continue;
        if (!equityUnionSet.has(d)) eqHolesInSub.push(d);
      }
    }

    subIndexAudits.push({
      file: idx.file,
      symbol: idx.symbol,
      category: idx.category,
      raw_row_count: idx.rawRowCount,
      distinct_date_count: idx.sortedDates.length,
      duplicate_dates: idx.duplicateDates,
      min_date: subMin,
      max_date: subMax,
      overlap_start: overlapStart,
      overlap_end: overlapEnd,
      index_holes: holes,
      index_hole_count: holes.length,
      shares_nepse_holes: sharesNepse,
      own_holes_not_in_nepse: ownNotInNepse,
      nepse_holes_present_here: nepseHolesPresentHere,
      equity_holes_in_subindex: eqHolesInSub,
    });
  }

  const sectorSubIndices = subIndexAudits.filter((s) => s.category === 'subindex');
  const secondaryBroadIndices = subIndexAudits.filter((s) => s.category !== 'subindex');
  const invisibleIndexHoles = indexHoles.filter((h) => h.invisible_hole);

  const output = {
    schema_version: '1.0',
    generated_at: new Date().toISOString(),
    read_only: true,
    hypothesis_id: null,
    mode: data.mode,
    sources: {
      nepse_index: 'data/index/NEPSE.json',
      other_indices_count: data.otherIndexDocs.length,
      sector_subindex_count: sectorSubIndices.length,
      secondary_broad_index_count: secondaryBroadIndices.length,
      history_daily_files_scanned: data.historyFileCount,
      history_daily_non_empty_files: data.historyNonEmptyCount,
      price_files_scanned: data.priceFileCount,
      price_date_basis:
        data.mode === 'local'
          ? 'row.date ?? row.Date inside each clean data/prices/YYYY-MM-DD.json (fallback fileDate)'
          : 'clean data/prices/YYYY-MM-DD.json filenames (excluding _stale/)',
    },
    coverage_summary: {
      equity_union_min_date: eqMin,
      equity_union_max_date: eqMax,
      history_daily_distinct_dates: data.historyDates.size,
      prices_distinct_dates: data.priceDates.size,
      history_prices_overlap_dates: overlapHistPrices,
      equity_union_distinct_dates: equityUnionDates.length,
      nepse_raw_row_count: data.nepseDoc.rawRowCount,
      nepse_distinct_dates: data.nepseDoc.sortedDates.length,
      nepse_duplicate_dates: data.nepseDoc.duplicateDates,
      nepse_min_date: data.nepseDoc.sortedDates[0] ?? null,
      nepse_max_date: data.nepseDoc.sortedDates[data.nepseDoc.sortedDates.length - 1] ?? null,
      nepse_dates_before_equity_union: data.nepseDoc.sortedDates.filter((d) => eqMin && d < eqMin).length,
      nepse_dates_after_equity_union: data.nepseDoc.sortedDates.filter((d) => eqMax && d > eqMax).length,
    },
    nepse_full_outer_join: {
      index_hole_count: indexHoles.length,
      history_daily_backed_index_hole_count: indexHoles.filter((h) => h.source === 'history_daily' || h.source === 'both').length,
      prices_only_index_hole_count: indexHoles.filter((h) => h.source === 'prices').length,
      invisible_index_hole_count: invisibleIndexHoles.length,
      history_daily_invisible_index_hole_count: invisibleIndexHoles.filter((h) => h.source === 'history_daily' || h.source === 'both').length,
      invisible_rule: 'calendar_gap_days <= 2 between prev_index_date and next_index_date (matches Sat+Sun / Fri+Sat weekend width under SUN_THU or MON_FRI)',
      index_holes: indexHoles,
      equity_hole_count: equityHoles.length,
      equity_holes: equityHoles,
    },
    other_indices_audit: {
      all_13_subindices_share_exact_nepse_holes: sectorSubIndices.every(
        (s) => s.own_holes_not_in_nepse.length === 0 && s.nepse_holes_present_here.length === 0
      ),
      sector_subindices: sectorSubIndices,
      secondary_broad_indices: secondaryBroadIndices,
    },
    history_daily_dates: [...data.historyDates].sort(),
    equity_union_dates: equityUnionDates,
  };

  const targetOut = cliOut ?? DEFAULT_OUT;
  mkdirSync(path.dirname(targetOut), { recursive: true });
  writeFileSync(targetOut, JSON.stringify(output, null, 2) + '\n', 'utf8');

  const { equity_union_dates: _omitU, history_daily_dates: _omitH, ...printable } = output;
  console.log(JSON.stringify({ out: targetOut, ...printable }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
