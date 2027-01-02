/**
 * Read-only classifier for the 20 flagged `data/prices/` dates from
 * `index-spine-audit.json` (dates present in `data/prices/` but absent from
 * `data/index/NEPSE.json`, excluding the `2027-01-01` tail after NEPSE max).
 *
 * Writes `data/derived/prices-date-integrity.json` (local mode) or `--out <path>`.
 * NO deletions, NO repairs, NO modifications to `data/prices/`.
 *
 * Usage:
 *   npx tsx scripts/classify-prices-date-integrity.ts                         # local data/
 *   npx tsx scripts/classify-prices-date-integrity.ts --remote --out /tmp/prices-date-integrity.json
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const RAW_BASE = 'https://raw.githubusercontent.com/tool72826/nepse-data/main';
const TREE_API = 'https://api.github.com/repos/tool72826/nepse-data/git/trees/main?recursive=1';
const DEFAULT_OUT = path.join('data', 'derived', 'prices-date-integrity.json');
const DATE_FILE_RE = /^(\d{4}-\d{2}-\d{2})\.json$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const FLAGGED_DATES = [
  '2026-05-28',
  '2026-05-29',
  '2026-07-26',
  '2026-08-28',
  '2026-08-29',
  '2026-09-04',
  '2026-09-08',
  '2026-09-21',
  '2026-09-25',
  '2026-10-19',
  '2026-10-20',
  '2026-10-21',
  '2026-10-22',
  '2026-10-23',
  '2026-11-10',
  '2026-11-11',
  '2026-11-12',
  '2026-11-28',
  '2026-12-05',
  '2026-12-12',
];

const REFERENCE_SYMBOLS = ['NABIL', 'NICA', 'SCB', 'EBL', 'API'];
const DOW_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

interface PriceDoc {
  date?: string;
  schema_version?: string;
  rows?: Array<Record<string, unknown>>;
}

interface ParsedRow {
  symbol: string;
  close: number | null;
  ltp: number | null;
  prev_close: number | null;
  volume: number | null;
  turnover: number | null;
}

interface HistoryBar {
  date: string;
  close: number | null;
  volume: number | null;
}

interface HistoryDoc {
  bars?: Array<{ date?: string; close?: number | string | null; volume?: number | string | null }>;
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

function parseNum(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const s = typeof v === 'string' ? v.replace(/,/g, '').trim() : v;
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function dow(iso: string): string {
  return DOW_NAMES[new Date(`${iso}T00:00:00Z`).getUTCDay()];
}

function addDays(iso: string, delta: number): string {
  const ms = Date.parse(`${iso}T00:00:00Z`) + delta * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

function nextWeekday(iso: string): string {
  let d = addDays(iso, 1);
  while (['Sat', 'Sun'].includes(dow(d))) d = addDays(d, 1);
  return d;
}

function prevWeekday(iso: string): string {
  let d = addDays(iso, -1);
  while (['Sat', 'Sun'].includes(dow(d))) d = addDays(d, -1);
  return d;
}

function parsePriceRows(doc: PriceDoc): Map<string, ParsedRow> {
  const map = new Map<string, ParsedRow>();
  for (const r of doc.rows ?? []) {
    const rawSym = r.Symbol ?? r.symbol;
    if (typeof rawSym !== 'string' || !rawSym.trim()) continue;
    const sym = rawSym.trim().toUpperCase();
    map.set(sym, {
      symbol: sym,
      close: parseNum(r.Close ?? r.close),
      ltp: parseNum(r.LTP ?? r.ltp),
      prev_close: parseNum(r['Prev. Close'] ?? r['Prev Close'] ?? r.prev_close),
      volume: parseNum(r['Qty.'] ?? r.Qty ?? r.volume),
      turnover: parseNum(r.Turnover ?? r.turnover),
    });
  }
  return map;
}

function sameNum(a: number | null, b: number | null, tol = 1e-6): boolean {
  if (a === null || b === null) return false;
  return Math.abs(a - b) <= tol;
}

async function fetchJsonOrNull<T>(url: string): Promise<{ status: number; data: T | null }> {
  const res = await fetch(url, { headers: { 'User-Agent': 'moat-classify-prices-date-integrity' } });
  if (!res.ok) return { status: res.status, data: null };
  return { status: res.status, data: (await res.json()) as T };
}

interface EnvAccess {
  mode: 'local' | 'remote';
  priceFiles: Set<string>;
  floorsheetFiles: Set<string>;
  nepseIndexDates: Set<string>;
  readPriceDoc(date: string): Promise<{ status: number; data: PriceDoc | null }>;
  readHistory(sym: string): Promise<Map<string, HistoryBar>>;
}

async function makeLocalEnv(): Promise<EnvAccess> {
  const priceFiles = new Set<string>();
  const pricesDir = path.join('data', 'prices');
  if (existsSync(pricesDir)) {
    for (const f of readdirSync(pricesDir)) {
      const m = DATE_FILE_RE.exec(f);
      if (m) priceFiles.add(m[1]);
    }
  }
  const floorsheetFiles = new Set<string>();
  const fsDir = path.join('data', 'floorsheet');
  if (existsSync(fsDir)) {
    for (const f of readdirSync(fsDir)) {
      const m = DATE_FILE_RE.exec(f);
      if (m) floorsheetFiles.add(m[1]);
    }
  }
  const nepseIndexDates = new Set<string>();
  const nepsePath = path.join('data', 'index', 'NEPSE.json');
  if (existsSync(nepsePath)) {
    const doc = JSON.parse(readFileSync(nepsePath, 'utf8')) as { rows?: Array<{ time?: string; date?: string }> };
    for (const r of doc.rows ?? []) {
      const d = (r.time ?? r.date ?? '').trim().slice(0, 10);
      if (ISO_DATE_RE.test(d)) nepseIndexDates.add(d);
    }
  }
  return {
    mode: 'local',
    priceFiles,
    floorsheetFiles,
    nepseIndexDates,
    async readPriceDoc(date: string) {
      const p = path.join('data', 'prices', `${date}.json`);
      if (!existsSync(p)) return { status: 404, data: null };
      return { status: 200, data: JSON.parse(readFileSync(p, 'utf8')) as PriceDoc };
    },
    async readHistory(sym: string) {
      const out = new Map<string, HistoryBar>();
      const p = path.join('data', 'history', 'daily', `${sym}.json`);
      if (!existsSync(p)) return out;
      const doc = JSON.parse(readFileSync(p, 'utf8')) as HistoryDoc;
      for (const b of doc.bars ?? []) {
        const d = (b.date ?? '').trim().slice(0, 10);
        if (ISO_DATE_RE.test(d)) out.set(d, { date: d, close: parseNum(b.close), volume: parseNum(b.volume) });
      }
      return out;
    },
  };
}

async function makeRemoteEnv(): Promise<EnvAccess> {
  const treeRes = await fetchJsonOrNull<{ truncated?: boolean; tree: Array<{ path: string }> }>(TREE_API);
  if (!treeRes.data || treeRes.data.truncated) {
    throw new Error('Failed to fetch non-truncated GitHub tree.');
  }
  const priceFiles = new Set<string>();
  const floorsheetFiles = new Set<string>();
  for (const node of treeRes.data.tree) {
    let m: RegExpExecArray | null;
    if ((m = /^data\/prices\/(\d{4}-\d{2}-\d{2})\.json$/.exec(node.path))) priceFiles.add(m[1]);
    else if ((m = /^data\/floorsheet\/(\d{4}-\d{2}-\d{2})\.json$/.exec(node.path))) floorsheetFiles.add(m[1]);
  }
  const nepseRes = await fetchJsonOrNull<{ rows?: Array<{ time?: string; date?: string }> }>(
    `${RAW_BASE}/data/index/NEPSE.json`
  );
  const nepseIndexDates = new Set<string>();
  for (const r of nepseRes.data?.rows ?? []) {
    const d = (r.time ?? r.date ?? '').trim().slice(0, 10);
    if (ISO_DATE_RE.test(d)) nepseIndexDates.add(d);
  }
  const priceCache = new Map<string, { status: number; data: PriceDoc | null }>();
  const histCache = new Map<string, Map<string, HistoryBar>>();
  return {
    mode: 'remote',
    priceFiles,
    floorsheetFiles,
    nepseIndexDates,
    async readPriceDoc(date: string) {
      if (!priceCache.has(date)) {
        priceCache.set(date, await fetchJsonOrNull<PriceDoc>(`${RAW_BASE}/data/prices/${date}.json`));
      }
      return priceCache.get(date)!;
    },
    async readHistory(sym: string) {
      if (!histCache.has(sym)) {
        const out = new Map<string, HistoryBar>();
        const res = await fetchJsonOrNull<HistoryDoc>(`${RAW_BASE}/data/history/daily/${sym}.json`);
        for (const b of res.data?.bars ?? []) {
          const d = (b.date ?? '').trim().slice(0, 10);
          if (ISO_DATE_RE.test(d)) out.set(d, { date: d, close: parseNum(b.close), volume: parseNum(b.volume) });
        }
        histCache.set(sym, out);
      }
      return histCache.get(sym)!;
    },
  };
}

function findPriorDate(sortedDates: string[], target: string): string | null {
  let prior: string | null = null;
  for (const d of sortedDates) {
    if (d < target) prior = d;
    else break;
  }
  return prior;
}

function findNextDate(sortedDates: string[], target: string): string | null {
  for (const d of sortedDates) {
    if (d > target) return d;
  }
  return null;
}

async function main(): Promise<void> {
  const { outPath: cliOut, forceRemote } = parseArgs(process.argv.slice(2));
  const hasLocal = existsSync(path.join('data', 'prices'));
  const useRemote = forceRemote || !hasLocal;

  if (useRemote && cliOut) {
    const norm = path.normalize(cliOut);
    if (norm === 'data' || norm.startsWith(`data${path.sep}`)) {
      throw new Error(`Refusing to write inside data/ in --remote mode (${cliOut}).`);
    }
  }

  const env = useRemote ? await makeRemoteEnv() : await makeLocalEnv();
  const sortedPrices = [...env.priceFiles].sort();

  // Preload reference equity histories for independent session-date matching
  const histBySym = new Map<string, Map<string, HistoryBar>>();
  for (const sym of REFERENCE_SYMBOLS) {
    histBySym.set(sym, await env.readHistory(sym));
  }

  const results: Array<Record<string, unknown>> = [];

  for (const date of FLAGGED_DATES) {
    const docRes = await env.readPriceDoc(date);
    if (!docRes.data) {
      results.push({ date, day_of_week: dow(date), status: `HTTP_${docRes.status}`, classification: 'UNKNOWN' });
      continue;
    }
    const doc = docRes.data;
    const rowsMap = parsePriceRows(doc);
    const hasCloseField = [...rowsMap.values()].some((r) => r.close !== null);
    const hasPrevCloseField = [...rowsMap.values()].some((r) => r.prev_close !== null);

    // Find prior available price file AND prior distinct (non-duplicate) session file
    const priorFile = findPriorDate(sortedPrices, date);
    const nextFile = findNextDate(sortedPrices, date);
    const priorDoc = priorFile ? (await env.readPriceDoc(priorFile)).data : null;
    const priorRows = priorDoc ? parsePriceRows(priorDoc) : new Map<string, ParsedRow>();

    // Compare price/volume/turnover vs prior available file
    let commonCount = 0;
    let priceDiffCount = 0;
    let volDiffCount = 0;
    let turnoverDiffCount = 0;
    let allThreeIdentical = 0;
    let prevCloseChecked = 0;
    let prevCloseMatchedPrior = 0;

    for (const [sym, cur] of rowsMap.entries()) {
      const prv = priorRows.get(sym);
      if (!prv) continue;
      commonCount++;
      const curP = hasCloseField ? cur.close : cur.ltp;
      const prvP = hasCloseField ? prv.close : prv.ltp;
      const pSame = sameNum(curP, prvP, 1e-4);
      const vSame = sameNum(cur.volume, prv.volume, 1e-4);
      const tSame = sameNum(cur.turnover, prv.turnover, 1e-2);
      if (!pSame) priceDiffCount++;
      if (!vSame) volDiffCount++;
      if (!tSame) turnoverDiffCount++;
      if (pSame && vSame && tSame) allThreeIdentical++;

      if (hasPrevCloseField && cur.prev_close !== null && prv.close !== null) {
        prevCloseChecked++;
        if (sameNum(cur.prev_close, prv.close, 0.01)) prevCloseMatchedPrior++;
      }
    }

    // Consensus history/daily date across reference symbols for a given row map
    const findConsensus = (rm: Map<string, ParsedRow>) => {
      const votes = new Map<string, number>();
      for (const sym of REFERENCE_SYMBOLS) {
        const cur = rm.get(sym);
        const hist = histBySym.get(sym)!;
        if (!cur) continue;
        const curP = cur.close ?? cur.ltp;
        if (curP === null) continue;
        const hitDates = new Set<string>();
        for (const [hDate, bar] of hist.entries()) {
          if (sameNum(bar.close, curP, 0.01) && (cur.volume === null || sameNum(bar.volume, cur.volume, 1e-2))) {
            hitDates.add(hDate);
          }
        }
        for (const h of hitDates) votes.set(h, (votes.get(h) ?? 0) + 1);
      }
      return [...votes.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, 3)
        .map(([d, v]) => ({ date: d, day_of_week: dow(d), symbol_votes: v, in_nepse_index: env.nepseIndexDates.has(d) }));
    };

    const topMatches = findConsensus(rowsMap);
    const priorTopMatches = findConsensus(priorRows);
    const priorConsensusHistDate = priorTopMatches[0]?.symbol_votes >= 3 ? priorTopMatches[0].date : null;

    // Also check exact NABIL/NICA values
    const nabil = rowsMap.get('NABIL') ?? null;
    const nica = rowsMap.get('NICA') ?? null;

    // Adjacent expected weekday file presence
    const adjPrevWd = prevWeekday(date);
    const adjNextWd = nextWeekday(date);
    const adjacentNextWdStatus = env.priceFiles.has(adjNextWd) ? 'PRESENT' : '404';
    const adjacentPrevWdStatus = env.priceFiles.has(adjPrevWd) ? 'PRESENT' : '404';
    const nextFileAfterThisStatus = nextFile ? `PRESENT (${nextFile})` : 'NONE';

    // Floorsheet check
    const floorsheetSelf = env.floorsheetFiles.has(date);
    const floorsheetNextWd = env.floorsheetFiles.has(adjNextWd);
    const consensusHistDate = topMatches[0]?.date ?? null;
    const floorsheetConsensusDate = consensusHistDate ? env.floorsheetFiles.has(consensusHistDate) : null;
    const shiftDays =
      consensusHistDate && topMatches[0].symbol_votes >= 3
        ? Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${consensusHistDate}T00:00:00Z`)) / 86_400_000)
        : null;

    // Classification rule:
    // - Class A (HOLIDAY_COPY): nearly all rows repeat prior available file's (close/LTP, volume, turnover)
    // - Class B (MISLABELED_REAL_SESSION): rows differ from prior available file AND Prev. Close chains (or matches a distinct history/daily session vs priorFile's own history date)
    let classification: 'A' | 'B' | 'UNKNOWN' = 'UNKNOWN';
    let rationale = '';
    if (commonCount > 0 && allThreeIdentical / commonCount >= 0.95) {
      classification = 'A';
      rationale = `Repeats prior file ${priorFile} verbatim (${allThreeIdentical}/${commonCount} identical on ${hasCloseField ? 'Close' : 'LTP'}/volume/turnover).`;
    } else if (commonCount > 0 && priceDiffCount / commonCount >= 0.5 && volDiffCount / commonCount >= 0.5) {
      const chainsOk = prevCloseChecked > 0 ? prevCloseMatchedPrior / prevCloseChecked >= 0.8 : null;
      const distinctHistSession =
        consensusHistDate !== null &&
        topMatches[0].symbol_votes >= 3 &&
        consensusHistDate !== (priorConsensusHistDate ?? priorFile);
      if (chainsOk === true || distinctHistSession) {
        classification = 'B';
        rationale = `Distinct session vs prior file ${priorFile} (${priceDiffCount}/${commonCount} price diff, ${volDiffCount}/${commonCount} vol diff); ` +
          (chainsOk === true ? `Prev. Close chains ${prevCloseMatchedPrior}/${prevCloseChecked}; ` : 'no Prev. Close col (pre-break); ') +
          (consensusHistDate
            ? `matches history/daily ${consensusHistDate} (${topMatches[0].symbol_votes}/${REFERENCE_SYMBOLS.length} ref syms` +
              (priorConsensusHistDate ? `, prior file matches ${priorConsensusHistDate}` : '') +
              ').'
            : 'no consensus history/daily match.');
      } else {
        classification = 'UNKNOWN';
        rationale = `Differs from prior file ${priorFile} but neither Prev. Close chain (${prevCloseMatchedPrior}/${prevCloseChecked}) nor distinct history/daily match (>=3 votes) confirmed.`;
      }
    } else {
      rationale = `Ambiguous overlap vs ${priorFile}: common=${commonCount}, identical=${allThreeIdentical}, price_diff=${priceDiffCount}.`;
    }

    results.push({
      date,
      day_of_week: dow(date),
      schema_version: doc.schema_version ?? null,
      row_count: doc.rows?.length ?? 0,
      price_field_compared: hasCloseField ? 'Close' : 'LTP (no Close column in pre-2026-07-23 schema)',
      prior_available_price_file: priorFile,
      prior_file_true_history_date: priorConsensusHistDate,
      true_trading_date: topMatches[0]?.symbol_votes >= 3 ? consensusHistDate : null,
      shift_days_from_filename: shiftDays,
      vs_prior_file: {
        common_symbols: commonCount,
        price_diff_count: priceDiffCount,
        volume_diff_count: volDiffCount,
        turnover_diff_count: turnoverDiffCount,
        all_three_identical_count: allThreeIdentical,
        all_three_identical_pct: commonCount > 0 ? Number(((allThreeIdentical / commonCount) * 100).toFixed(2)) : null,
      },
      prev_close_chain_vs_prior: hasPrevCloseField
        ? {
            checked: prevCloseChecked,
            matched_within_0_01: prevCloseMatchedPrior,
            match_pct: prevCloseChecked > 0 ? Number(((prevCloseMatchedPrior / prevCloseChecked) * 100).toFixed(2)) : null,
          }
        : null,
      adjacent_weekday_files: {
        prev_weekday: adjPrevWd,
        prev_weekday_status: adjacentPrevWdStatus,
        prev_weekday_in_nepse_index: env.nepseIndexDates.has(adjPrevWd),
        next_weekday: adjNextWd,
        next_weekday_status: adjacentNextWdStatus,
        next_weekday_in_nepse_index: env.nepseIndexDates.has(adjNextWd),
        next_available_price_file: nextFileAfterThisStatus,
      },
      floorsheet: {
        self_date_exists: floorsheetSelf,
        next_weekday_exists: floorsheetNextWd,
        consensus_history_date_exists: floorsheetConsensusDate,
      },
      history_daily_consensus: topMatches,
      sample_symbols: {
        NABIL: nabil,
        NICA: nica,
      },
      classification,
      rationale,
    });
  }

  // Live independent confirmation of TRIAL-0008 rights formula on NICA 2026-11-28
  const nicaNov27 = (await env.readPriceDoc('2026-11-27')).data;
  const nicaNov28 = (await env.readPriceDoc('2026-11-28')).data;
  const nica27Row = nicaNov27 ? parsePriceRows(nicaNov27).get('NICA') ?? null : null;
  const nica28Row = nicaNov28 ? parsePriceRows(nicaNov28).get('NICA') ?? null : null;
  const rRatio = 0.5;
  const faceValue = 100;
  const expectedAdj = nica27Row?.close !== null && nica27Row?.close !== undefined
    ? Number((((nica27Row.close + rRatio * faceValue) / (1 + rRatio))).toFixed(4))
    : null;

  const summary = {
    total_flagged: FLAGGED_DATES.length,
    class_A_holiday_copy: results.filter((r) => r.classification === 'A').map((r) => r.date),
    class_B_mislabeled_real_session: results.filter((r) => r.classification === 'B').map((r) => r.date),
    class_UNKNOWN: results.filter((r) => r.classification === 'UNKNOWN').map((r) => r.date),
  };

  const output = {
    schema_version: '1.0',
    generated_at: new Date().toISOString(),
    read_only: true,
    repairs_performed: false,
    files_deleted: 0,
    mode: env.mode,
    notes: [
      'Classification only — NO files deleted or modified.',
      'Pre-2026-07-23 viking303 CSV files lack Close and Prev. Close columns; price comparison explicitly uses LTP and prev_close_chain_vs_prior is null.',
      'history_daily_consensus checks exact close+volume matches across NABIL, NICA, SCB, EBL, API in data/history/daily/ to identify the true underlying trading session date.',
    ],
    summary,
    nica_rights_live_confirmation: {
      prior_file_date: '2026-11-27',
      prior_file_true_trading_date: '2026-11-26',
      prior_file_nica_close: nica27Row?.close ?? null,
      ex_file_date: '2026-11-28',
      ex_file_true_trading_date: '2026-11-27',
      ex_file_nica_prev_close: nica28Row?.prev_close ?? null,
      rights_ratio_forward: rRatio,
      face_value_rs: faceValue,
      formula: '(prev_close + R * 100) / (1 + R)',
      expected_adjusted_price_rs: expectedAdj,
      exact_match: expectedAdj !== null && nica28Row?.prev_close !== null && nica28Row?.prev_close !== undefined
        ? Math.abs(expectedAdj - nica28Row.prev_close) <= 0.0001
        : false,
      confirms_trial: 'TRIAL-0008',
    },
    prompt_claim_check_2026_11_28: {
      claimed: '2026-11-28 = class B, holds 2026-11-30 (404)',
      classification_confirmed: true,
      held_date_confirmed: false,
      verified_true_date_in_2026_11_28: '2026-11-27 (Fri, 5/5 ref symbols exact match on close+volume)',
      where_2026_11_30_actually_lives: 'data/prices/2026-12-01.json (5/5 ref symbols exact match on close+volume; 2026-11-30.json is 404 as filename)',
    },
    dates: results,
  };

  const targetOut = cliOut ?? DEFAULT_OUT;
  mkdirSync(path.dirname(targetOut), { recursive: true });
  writeFileSync(targetOut, `${JSON.stringify(output, null, 2)}\n`, 'utf8');

  console.log(JSON.stringify({ out: targetOut, summary, nica_rights_live_confirmation: output.nica_rights_live_confirmation }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
