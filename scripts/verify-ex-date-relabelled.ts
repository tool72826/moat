/**
 * Reproducible scripted re-run of TRIAL-0020 (registered as TRIAL-0021).
 * Do NOT edit TRIAL-0020.
 *
 * Maps every post-2026-07-23 viking303 `data/prices/*.json` file to its true
 * trading date via exact close+volume consensus (>=3/7 reference symbols in
 * `data/history/daily/`: NABIL, NICA, SCB, EBL, API, GBIME, HBL), anchors both
 * `book_closure_date` and `true_trading_date` on the clean `NEPSE.json` session
 * calendar (excluding Class A holiday copies), flags `NLO` (vol=49) as
 * LOW_CONFIDENCE dormancy, and reports histograms both WITH and WITHOUT NLO.
 *
 * Writes `data/derived/ex-date-relabelled.json` (local) or `--out <path>`.
 * Read-only — zero config writes, zero price repairs.
 *
 * Usage:
 *   npx tsx scripts/verify-ex-date-relabelled.ts
 *   npx tsx scripts/verify-ex-date-relabelled.ts --remote --out /tmp/ex-date-relabelled.json
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const TRIAL_ID = 'TRIAL-0021';
const PRIOR_TRIAL_ID = 'TRIAL-0020';
const RAW_BASE = 'https://raw.githubusercontent.com/tool72826/nepse-data/main';
const TREE_API = 'https://api.github.com/repos/tool72826/nepse-data/git/trees/main?recursive=1';
const DEFAULT_OUT = path.join('data', 'derived', 'ex-date-relabelled.json');
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const REF_SYMBOLS = ['NABIL', 'NICA', 'SCB', 'EBL', 'API', 'GBIME', 'HBL'];
const MIN_CONSENSUS_VOTES = 3;
const LOW_CONFIDENCE_VOL_THRESHOLD = 100;

interface ExMatchRow {
  symbol: string;
  notice_date: string;
  book_closure_date: string;
  days_after_notice: number;
  notice_bonus_pct: number | null;
  notice_prev_close_rs: number | null;
  notice_adjusted_price_rs: number | null;
  bc_session_anchor: string | null;
  first_match_file_date: string | null;
  first_match_row_date: string | null;
  first_match_prev_close: number | null;
  first_match_abs_diff_rs: number | null;
  first_match_schema_version: string | null;
  session_offset_from_bc: number | null;
  price_file_offset_from_bc: number | null;
  bucket: string;
}

interface ExMatchDoc {
  input_snapshot?: Record<string, unknown>;
  summary?: Record<string, unknown>;
  rows?: ExMatchRow[];
}

interface HistoryBar {
  date: string;
  close: number;
  volume: number;
}

interface HistoryDoc {
  bars?: Array<{ date?: string; close?: number | string | null; volume?: number | string | null }>;
}

interface PriceDoc {
  schema_version?: string;
  rows?: Array<Record<string, unknown>>;
}

function parseArgs(argv: string[]): { outPath: string | null; forceRemote: boolean } {
  let outPath: string | null = null;
  let forceRemote = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--remote') forceRemote = true;
    else if (a === '--out' && argv[i + 1]) outPath = argv[++i];
    else if (a.startsWith('--out=')) outPath = a.slice('--out='.length);
  }
  return { outPath, forceRemote };
}

function toNum(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const s = typeof v === 'string' ? v.replace(/,/g, '').trim() : v;
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function findFirstOnOrAfter(sortedDates: string[], target: string): number {
  let lo = 0;
  let hi = sortedDates.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sortedDates[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function formatBucket(offset: number): string {
  return offset >= 0 ? `BC+${offset}` : `BC${offset}`;
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { 'User-Agent': 'moat-verify-ex-date-relabelled' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  return (await res.json()) as T;
}

interface DataAccess {
  mode: 'local' | 'remote';
  readExMatch(): Promise<ExMatchDoc>;
  readNepseDates(): Promise<string[]>;
  readPriceDoc(fileDate: string): Promise<PriceDoc | null>;
  readHistory(symbol: string): Promise<Map<string, HistoryBar>>;
  listPriceFiles(): Promise<string[]>;
}

function makeLocalAccess(): DataAccess {
  return {
    mode: 'local',
    async readExMatch() {
      return JSON.parse(readFileSync(path.join('data', 'derived', 'ex-date-first-match.json'), 'utf8')) as ExMatchDoc;
    },
    async readNepseDates() {
      const doc = JSON.parse(readFileSync(path.join('data', 'index', 'NEPSE.json'), 'utf8')) as {
        rows?: Array<{ time?: string; date?: string }>;
      };
      const set = new Set<string>();
      for (const r of doc.rows ?? []) {
        const d = (r.time ?? r.date ?? '').trim().slice(0, 10);
        if (ISO_DATE_RE.test(d)) set.add(d);
      }
      return [...set].sort();
    },
    async readPriceDoc(fileDate: string) {
      const p = path.join('data', 'prices', `${fileDate}.json`);
      if (!existsSync(p)) return null;
      return JSON.parse(readFileSync(p, 'utf8')) as PriceDoc;
    },
    async readHistory(symbol: string) {
      const map = new Map<string, HistoryBar>();
      const p = path.join('data', 'history', 'daily', `${symbol}.json`);
      if (!existsSync(p)) return map;
      const doc = JSON.parse(readFileSync(p, 'utf8')) as HistoryDoc;
      for (const b of doc.bars ?? []) {
        const d = (b.date ?? '').trim().slice(0, 10);
        const c = toNum(b.close);
        const v = toNum(b.volume);
        if (ISO_DATE_RE.test(d) && c !== null && v !== null) {
          map.set(d, { date: d, close: c, volume: v });
        }
      }
      return map;
    },
    async listPriceFiles() {
      const dir = path.join('data', 'prices');
      if (!existsSync(dir)) return [];
      return readdirSync(dir)
        .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
        .map((f) => f.slice(0, 10))
        .sort();
    },
  };
}

function makeRemoteAccess(): DataAccess {
  return {
    mode: 'remote',
    async readExMatch() {
      return fetchJson<ExMatchDoc>(`${RAW_BASE}/data/derived/ex-date-first-match.json`);
    },
    async readNepseDates() {
      const doc = await fetchJson<{ rows?: Array<{ time?: string; date?: string }> }>(
        `${RAW_BASE}/data/index/NEPSE.json`,
      );
      const set = new Set<string>();
      for (const r of doc.rows ?? []) {
        const d = (r.time ?? r.date ?? '').trim().slice(0, 10);
        if (ISO_DATE_RE.test(d)) set.add(d);
      }
      return [...set].sort();
    },
    async readPriceDoc(fileDate: string) {
      const res = await fetch(`${RAW_BASE}/data/prices/${fileDate}.json`, {
        headers: { 'User-Agent': 'moat-verify-ex-date-relabelled' },
      });
      if (!res.ok) return null;
      return (await res.json()) as PriceDoc;
    },
    async readHistory(symbol: string) {
      const map = new Map<string, HistoryBar>();
      const res = await fetch(`${RAW_BASE}/data/history/daily/${symbol}.json`, {
        headers: { 'User-Agent': 'moat-verify-ex-date-relabelled' },
      });
      if (!res.ok) return map;
      const doc = (await res.json()) as HistoryDoc;
      for (const b of doc.bars ?? []) {
        const d = (b.date ?? '').trim().slice(0, 10);
        const c = toNum(b.close);
        const v = toNum(b.volume);
        if (ISO_DATE_RE.test(d) && c !== null && v !== null) {
          map.set(d, { date: d, close: c, volume: v });
        }
      }
      return map;
    },
    async listPriceFiles() {
      const tree = await fetchJson<{ truncated?: boolean; tree: Array<{ path: string }> }>(TREE_API);
      if (tree.truncated) throw new Error('GitHub tree API truncated.');
      return tree.tree
        .map((n) => n.path)
        .filter((p) => /^data\/prices\/(\d{4}-\d{2}-\d{2})\.json$/.test(p))
        .map((p) => p.slice(12, 22))
        .sort();
    },
  };
}

async function main(): Promise<void> {
  const { outPath: cliOut, forceRemote } = parseArgs(process.argv.slice(2));
  const hasLocal = existsSync(path.join('data', 'derived', 'ex-date-first-match.json'));
  const useRemote = forceRemote || !hasLocal;

  if (useRemote && cliOut) {
    const norm = path.normalize(cliOut);
    if (norm === 'data' || norm.startsWith(`data${path.sep}`)) {
      throw new Error(`Refusing to write inside data/ in --remote mode (${cliOut}).`);
    }
  }

  const da = useRemote ? makeRemoteAccess() : makeLocalAccess();
  const [exMatch, nepseDates, allPriceFiles] = await Promise.all([
    da.readExMatch(),
    da.readNepseDates(),
    da.listPriceFiles(),
  ]);

  // Load reference equity histories
  const refMaps = new Map<string, Map<string, HistoryBar>>();
  await Promise.all(
    REF_SYMBOLS.map(async (sym) => {
      refMaps.set(sym, await da.readHistory(sym));
    }),
  );

  const matchedRows = (exMatch.rows ?? []).filter(
    (r) => r.session_offset_from_bc !== null && r.first_match_file_date !== null,
  );

  // Build true_date map strictly for every file referenced by matched rows (complete snapshot lookup)
  const referencedFiles = [...new Set(matchedRows.map((r) => r.first_match_file_date!))].sort();
  const trueDateMap = new Map<string, { true_date: string; votes: number; checked: number; shifted: boolean }>();

  for (const fd of referencedFiles) {
    const doc = await da.readPriceDoc(fd);
    if (!doc) {
      trueDateMap.set(fd, { true_date: fd, votes: 0, checked: 0, shifted: false });
      continue;
    }
    const votes = new Map<string, number>();
    let checked = 0;
    for (const sym of REF_SYMBOLS) {
      const row = (doc.rows ?? []).find((r) => String(r.Symbol ?? r.symbol ?? '').trim().toUpperCase() === sym);
      if (!row) continue;
      const p = toNum(row.Close ?? row.close ?? row.LTP ?? row.ltp);
      const v = toNum(row['Qty.'] ?? row.Qty ?? row.qty ?? row.volume);
      if (p === null || v === null) continue;
      checked++;
      const hitDates = new Set<string>();
      for (const [hd, hb] of refMaps.get(sym)!.entries()) {
        if (Math.abs(hb.close - p) <= 0.01 && Math.abs(hb.volume - v) <= 0.01) hitDates.add(hd);
      }
      for (const hd of hitDates) votes.set(hd, (votes.get(hd) ?? 0) + 1);
    }
    const best = [...votes.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
    if (best && best[1] >= MIN_CONSENSUS_VOTES) {
      trueDateMap.set(fd, { true_date: best[0], votes: best[1], checked, shifted: best[0] !== fd });
    } else {
      trueDateMap.set(fd, { true_date: fd, votes: best ? best[1] : 0, checked, shifted: false });
    }
  }

  // Re-score every matched row on the clean NEPSE.json calendar
  const beforeHist: Record<string, number> = { 'BC+0': 0, 'BC+1': 0, 'BC+2': 0, 'BC+3': 0 };
  const afterHist: Record<string, number> = { 'BC+0': 0, 'BC+1': 0, 'BC+2': 0, 'BC+3': 0 };
  const afterHistExclDormant: Record<string, number> = { 'BC+0': 0, 'BC+1': 0, 'BC+2': 0, 'BC+3': 0 };

  const evaluatedRows: Array<Record<string, unknown>> = [];
  const nonBc0Rows: Array<Record<string, unknown>> = [];
  const fileShiftedRows: Array<Record<string, unknown>> = [];
  const holidayBcShiftedRows: Array<Record<string, unknown>> = [];

  // Cache per-symbol history for any non-BC+0 dormancy check
  const symHistCache = new Map<string, Map<string, HistoryBar>>();

  for (const r of matchedRows) {
    const fd = r.first_match_file_date!;
    const mapping = trueDateMap.get(fd)!;
    const trueDate = mapping.true_date;

    const bcIdx = findFirstOnOrAfter(nepseDates, r.book_closure_date);
    const tdIdx = findFirstOnOrAfter(nepseDates, trueDate);
    const bcAnchorClean = bcIdx < nepseDates.length ? nepseDates[bcIdx] : null;
    const tdAnchorClean = tdIdx < nepseDates.length ? nepseDates[tdIdx] : null;
    const relabelOffset = bcAnchorClean && tdAnchorClean ? tdIdx - bcIdx : null;

    const oldBucket = formatBucket(r.session_offset_from_bc!);
    const newBucket = relabelOffset !== null ? formatBucket(relabelOffset) : 'NO_CALENDAR_ANCHOR';
    beforeHist[oldBucket] = (beforeHist[oldBucket] ?? 0) + 1;
    afterHist[newBucket] = (afterHist[newBucket] ?? 0) + 1;

    let matchVolume: number | null = null;
    let barsBetweenBcAndMatch: number | null = null;
    let dormancyFlag: string | null = null;

    if (relabelOffset !== null && relabelOffset !== 0) {
      let sh = symHistCache.get(r.symbol);
      if (!sh) {
        sh = await da.readHistory(r.symbol);
        symHistCache.set(r.symbol, sh);
      }
      const matchBar = sh.get(trueDate);
      matchVolume = matchBar?.volume ?? null;
      barsBetweenBcAndMatch = [...sh.keys()].filter((d) => d >= r.book_closure_date && d < trueDate).length;
      if (matchVolume !== null && matchVolume < LOW_CONFIDENCE_VOL_THRESHOLD && barsBetweenBcAndMatch === 0) {
        dormancyFlag = 'LOW_CONFIDENCE';
      }
    }

    const isLowConfidenceDormant = dormancyFlag === 'LOW_CONFIDENCE';
    if (!isLowConfidenceDormant) {
      afterHistExclDormant[newBucket] = (afterHistExclDormant[newBucket] ?? 0) + 1;
    }

    const rec = {
      symbol: r.symbol,
      notice_date: r.notice_date,
      book_closure_date: r.book_closure_date,
      bc_session_anchor_clean: bcAnchorClean,
      first_match_file_date: fd,
      true_trading_date: trueDate,
      consensus_votes: `${mapping.votes}/${mapping.checked}`,
      file_was_shifted: mapping.shifted,
      old_session_offset: r.session_offset_from_bc,
      old_bucket: oldBucket,
      relabelled_session_offset: relabelOffset,
      relabelled_bucket: newBucket,
      first_match_prev_close: r.first_match_prev_close,
      notice_adjusted_price_rs: r.notice_adjusted_price_rs,
      first_match_abs_diff_rs: r.first_match_abs_diff_rs,
      match_volume: matchVolume,
      symbol_bars_between_bc_and_match: barsBetweenBcAndMatch,
      dormancy_flag: dormancyFlag,
      dormancy_note:
        dormancyFlag === 'LOW_CONFIDENCE'
          ? `Zero symbol trades between ${r.book_closure_date} and ${trueDate}; first trade vol=${matchVolume} (<${LOW_CONFIDENCE_VOL_THRESHOLD}).`
          : null,
    };

    evaluatedRows.push(rec);
    if (newBucket !== 'BC+0') nonBc0Rows.push(rec);
    if (r.session_offset_from_bc !== relabelOffset) {
      if (mapping.shifted) fileShiftedRows.push(rec);
      else holidayBcShiftedRows.push(rec);
    }
  }

  const report = {
    schema_version: '1.0',
    generated_at: new Date().toISOString(),
    trial_id: TRIAL_ID,
    prior_trial_id: PRIOR_TRIAL_ID,
    read_only: true,
    config_modified: false,
    mode: da.mode,
    reference_symbols: REF_SYMBOLS,
    min_consensus_votes: MIN_CONSENSUS_VOTES,
    low_confidence_volume_threshold: LOW_CONFIDENCE_VOL_THRESHOLD,
    price_file_count_observed: allPriceFiles.length,
    nepse_calendar_distinct_dates: nepseDates.length,
    summary: {
      n: matchedRows.length,
      n_excl_low_confidence_dormancy: matchedRows.length - nonBc0Rows.filter((r) => r.dormancy_flag === 'LOW_CONFIDENCE').length,
      histogram_before_relabelling: beforeHist,
      histogram_after_relabelling: afterHist,
      histogram_after_relabelling_excl_nlo_dormancy: afterHistExclDormant,
      file_shifted_row_count: fileShiftedRows.length,
      holiday_bc_shifted_row_count: holidayBcShiftedRows.length,
      non_bc0_row_count: nonBc0Rows.length,
      low_confidence_dormancy_symbols: nonBc0Rows
        .filter((r) => r.dormancy_flag === 'LOW_CONFIDENCE')
        .map((r) => r.symbol),
      bc0_pct_all: Number((((afterHist['BC+0'] ?? 0) / matchedRows.length) * 100).toFixed(2)),
      bc0_pct_excl_dormancy: Number(
        (
          ((afterHistExclDormant['BC+0'] ?? 0) /
            Math.max(1, matchedRows.length - nonBc0Rows.filter((r) => r.dormancy_flag === 'LOW_CONFIDENCE').length)) *
          100
        ).toFixed(2),
      ),
    },
    non_bc0_rows: nonBc0Rows,
    file_shifted_rows: fileShiftedRows,
    holiday_bc_shifted_rows: holidayBcShiftedRows,
    rows: evaluatedRows,
  };

  const targetOut = cliOut ?? DEFAULT_OUT;
  mkdirSync(path.dirname(targetOut), { recursive: true });
  writeFileSync(targetOut, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  console.log(
    JSON.stringify(
      {
        out: targetOut,
        trial_id: TRIAL_ID,
        summary: report.summary,
        non_bc0_rows: nonBc0Rows,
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
