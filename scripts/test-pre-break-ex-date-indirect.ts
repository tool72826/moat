/**
 * Pre-break INDIRECT ex-date timing test (TRIAL-0022 — evidence tier: WEAKER_INDIRECT).
 *
 * Pre-break `data/history/daily/*.json` bars lack `Prev. Close`. This script
 * locates the `history/daily` session whose `close` equals `notice.previous_close_rs`
 * (±Rs 0.01) for all 93 `NO_POST_BREAK_PRICES` notices (book_closure_date <= 2026-07-23),
 * and takes the symbol's NEXT traded session as `inferred_ex_date`.
 *
 * Flat-close ambiguity rule (pre-registered in TRIAL-0022 BEFORE execution):
 *   - 0 matches  -> NO_PREV_CLOSE_MATCH
 *   - >=2 matches -> AMBIGUOUS_FLAT_CLOSE (EXCLUDED from primary unambiguous histogram;
 *                    separate non-primary sensitivity picks latest match < book_closure_date)
 *   - 1 match    -> inferred_ex_date = symbol_sessions[k + 1]; offset scored on clean NEPSE.json
 *
 * WEAKER_INDIRECT ONLY — does NOT upgrade A.10 to post-2026-07-23 direct Prev. Close tier.
 * Flags UAIL (implied B ~4.2847%, non-round) and any other non-round implied bonus separately.
 *
 * Usage:
 *   npx tsx scripts/test-pre-break-ex-date-indirect.ts
 *   npx tsx scripts/test-pre-break-ex-date-indirect.ts --remote --out /tmp/pre-break-indirect.json
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const TRIAL_ID = 'TRIAL-0022';
const RAW_BASE = 'https://raw.githubusercontent.com/tool72826/nepse-data/main';
const DEFAULT_OUT = path.join('data', 'derived', 'pre-break-ex-date-indirect.json');
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MATCH_TOL_RS = 0.01;
const MIN_BUCKET_N = 10;

interface ExMatchRow {
  symbol: string;
  notice_date: string;
  book_closure_date: string;
  days_after_notice: number;
  notice_bonus_pct: number | null;
  notice_prev_close_rs: number | null;
  notice_adjusted_price_rs: number | null;
  bucket: string;
}

interface HistoryBar {
  date: string;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
  volume: number | null;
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

function addDays(iso: string, delta: number): string {
  const ms = Date.parse(`${iso}T00:00:00Z`) + delta * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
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

function fmtBucket(offset: number): string {
  return offset >= 0 ? `BC+${offset}` : `BC${offset}`;
}

function round(n: number | null, digits = 4): number | null {
  if (n === null || !Number.isFinite(n)) return null;
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { 'User-Agent': 'moat-pre-break-ex-date-indirect' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  return (await res.json()) as T;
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

  const exMatchDoc = useRemote
    ? await fetchJson<{ rows?: ExMatchRow[] }>(`${RAW_BASE}/data/derived/ex-date-first-match.json`)
    : (JSON.parse(readFileSync(path.join('data', 'derived', 'ex-date-first-match.json'), 'utf8')) as {
        rows?: ExMatchRow[];
      });

  const nepseDoc = useRemote
    ? await fetchJson<{ rows?: Array<{ time?: string; date?: string }> }>(`${RAW_BASE}/data/index/NEPSE.json`)
    : (JSON.parse(readFileSync(path.join('data', 'index', 'NEPSE.json'), 'utf8')) as {
        rows?: Array<{ time?: string; date?: string }>;
      });

  const nepseSet = new Set<string>();
  for (const r of nepseDoc.rows ?? []) {
    const d = (r.time ?? r.date ?? '').trim().slice(0, 10);
    if (ISO_DATE_RE.test(d)) nepseSet.add(d);
  }
  const nepseDates = [...nepseSet].sort();

  const preBreakRows = (exMatchDoc.rows ?? []).filter((r) => r.bucket === 'NO_POST_BREAK_PRICES');
  const symbols = [...new Set(preBreakRows.map((r) => r.symbol))].sort();

  const histBySym = new Map<string, HistoryBar[]>();
  const loadSym = async (sym: string): Promise<HistoryBar[]> => {
    let rawBars: Array<Record<string, unknown>> = [];
    if (useRemote) {
      const res = await fetch(`${RAW_BASE}/data/history/daily/${sym}.json`, {
        headers: { 'User-Agent': 'moat-pre-break-ex-date-indirect' },
      });
      if (res.ok) {
        const doc = (await res.json()) as { bars?: Array<Record<string, unknown>> };
        rawBars = doc.bars ?? [];
      }
    } else {
      const p = path.join('data', 'history', 'daily', `${sym}.json`);
      if (existsSync(p)) {
        const doc = JSON.parse(readFileSync(p, 'utf8')) as { bars?: Array<Record<string, unknown>> };
        rawBars = doc.bars ?? [];
      }
    }
    return rawBars
      .map((b) => ({
        date: typeof b.date === 'string' ? b.date.trim().slice(0, 10) : '',
        open: toNum(b.open),
        high: toNum(b.high),
        low: toNum(b.low),
        close: toNum(b.close),
        volume: toNum(b.volume),
      }))
      .filter((b) => ISO_DATE_RE.test(b.date))
      .sort((a, b) => a.date.localeCompare(b.date));
  };

  for (let i = 0; i < symbols.length; i += 12) {
    const batch = symbols.slice(i, i + 12);
    const loaded = await Promise.all(batch.map(async (sym) => ({ sym, bars: await loadSym(sym) })));
    for (const { sym, bars } of loaded) histBySym.set(sym, bars);
  }

  const primaryHist: Record<string, number> = { 'BC+0': 0, 'BC+1': 0, 'BC+2': 0 };
  const sensitivityHist: Record<string, number> = { 'BC+0': 0, 'BC+1': 0, 'BC+2': 0 };
  const statusCounts: Record<string, number> = {
    UNIQUE_MATCH: 0,
    AMBIGUOUS_FLAT_CLOSE: 0,
    NO_PREV_CLOSE_MATCH: 0,
    MISSING_PREV_CLOSE_IN_NOTICE: 0,
    NO_NEXT_SESSION: 0,
    MISSING_HISTORY_FILE: 0,
  };

  const results: Array<Record<string, unknown>> = [];
  const ambiguousRows: Array<Record<string, unknown>> = [];
  const nonBc0UniqueRows: Array<Record<string, unknown>> = [];
  const nonRoundBonusRows: Array<Record<string, unknown>> = [];

  for (const r of preBreakRows) {
    const bars = histBySym.get(r.symbol) ?? [];
    const impliedB =
      r.notice_prev_close_rs !== null && r.notice_adjusted_price_rs !== null && r.notice_adjusted_price_rs > 0
        ? round((r.notice_prev_close_rs / r.notice_adjusted_price_rs - 1) * 100, 4)
        : null;
    const isNonRoundImpliedB =
      impliedB !== null && Math.abs(impliedB - Math.round(impliedB * 2) / 2) > 0.05;
    const isUailFlagged = r.symbol === 'UAIL';

    const winStart = addDays(r.notice_date < r.book_closure_date ? r.notice_date : r.book_closure_date, -7);
    const winStartWide = winStart < addDays(r.book_closure_date, -10) ? winStart : addDays(r.book_closure_date, -10);
    const winEnd = addDays(r.book_closure_date, 2);

    const bcIdx = findFirstOnOrAfter(nepseDates, r.book_closure_date);
    const bcAnchor = bcIdx < nepseDates.length ? nepseDates[bcIdx] : null;

    if (bars.length === 0) {
      statusCounts.MISSING_HISTORY_FILE++;
      results.push({ ...r, status: 'MISSING_HISTORY_FILE', implied_bonus_pct: impliedB, non_round_implied_b: isNonRoundImpliedB, uail_flag: isUailFlagged });
      continue;
    }
    if (r.notice_prev_close_rs === null) {
      statusCounts.MISSING_PREV_CLOSE_IN_NOTICE++;
      results.push({ ...r, status: 'MISSING_PREV_CLOSE_IN_NOTICE', implied_bonus_pct: impliedB, non_round_implied_b: isNonRoundImpliedB, uail_flag: isUailFlagged });
      continue;
    }

    const matchIndices: number[] = [];
    for (let idx = 0; idx < bars.length; idx++) {
      const b = bars[idx];
      if (b.date < winStartWide || b.date > winEnd) continue;
      if (b.close !== null && Math.abs(b.close - r.notice_prev_close_rs) <= MATCH_TOL_RS) {
        matchIndices.push(idx);
      }
    }

    let status: string;
    let chosenIdx: number | null = null;
    let sensIdx: number | null = null;

    if (matchIndices.length === 0) {
      status = 'NO_PREV_CLOSE_MATCH';
    } else if (matchIndices.length === 1) {
      status = 'UNIQUE_MATCH';
      chosenIdx = matchIndices[0];
      sensIdx = matchIndices[0];
    } else {
      status = 'AMBIGUOUS_FLAT_CLOSE';
      // Non-primary sensitivity only: latest matching session strictly < book_closure_date, else latest in window.
      const beforeBc = matchIndices.filter((i) => bars[i].date < r.book_closure_date);
      sensIdx = beforeBc.length > 0 ? beforeBc[beforeBc.length - 1] : matchIndices[matchIndices.length - 1];
    }

    const evalOffset = (mIdx: number | null) => {
      if (mIdx === null) return { nextDate: null, offset: null, bucket: null, nextOpen: null, nextClose: null };
      if (mIdx + 1 >= bars.length) return { nextDate: null, offset: null, bucket: 'NO_NEXT_SESSION', nextOpen: null, nextClose: null };
      const nb = bars[mIdx + 1];
      const nIdx = findFirstOnOrAfter(nepseDates, nb.date);
      if (!bcAnchor || nIdx >= nepseDates.length) {
        return { nextDate: nb.date, offset: null, bucket: 'NO_CALENDAR_ANCHOR', nextOpen: nb.open, nextClose: nb.close };
      }
      const off = nIdx - bcIdx;
      return { nextDate: nb.date, offset: off, bucket: fmtBucket(off), nextOpen: nb.open, nextClose: nb.close };
    };

    const primaryRes = evalOffset(chosenIdx);
    const sensRes = evalOffset(sensIdx);

    if (status === 'UNIQUE_MATCH' && primaryRes.bucket === 'NO_NEXT_SESSION') {
      status = 'NO_NEXT_SESSION';
    }
    statusCounts[status] = (statusCounts[status] ?? 0) + 1;

    if (status === 'UNIQUE_MATCH' && primaryRes.bucket) {
      primaryHist[primaryRes.bucket] = (primaryHist[primaryRes.bucket] ?? 0) + 1;
    }
    if ((status === 'UNIQUE_MATCH' || status === 'AMBIGUOUS_FLAT_CLOSE') && sensRes.bucket) {
      sensitivityHist[sensRes.bucket] = (sensitivityHist[sensRes.bucket] ?? 0) + 1;
    }

    const predAdjFromNoticeB =
      r.notice_prev_close_rs !== null && r.notice_bonus_pct !== null
        ? round(r.notice_prev_close_rs / (1 + r.notice_bonus_pct / 100), 2)
        : null;
    const noticeBVsAdjDiffRs =
      predAdjFromNoticeB !== null && r.notice_adjusted_price_rs !== null
        ? round(Math.abs(predAdjFromNoticeB - r.notice_adjusted_price_rs), 4)
        : null;
    const paisaRoundingExact = noticeBVsAdjDiffRs !== null && noticeBVsAdjDiffRs <= MATCH_TOL_RS;

    let exceptionClass: string | null = null;
    let exceptionReason: string | null = null;
    if (status === 'UNIQUE_MATCH' && primaryRes.bucket !== 'BC+0') {
      const bcDow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][
        new Date(`${r.book_closure_date}T00:00:00Z`).getUTCDay()
      ];
      if (r.symbol === 'NLG' && r.book_closure_date === '2024-02-08') {
        exceptionClass = 'EQUITY_HOLE_ARTIFACT';
        exceptionReason =
          'Book closure 2024-02-08 is present in NEPSE.json but absent from all 981 data/history/daily/ files (known equity hole); next available bar is 2024-02-11.';
      } else if (r.symbol === 'NLO' && r.book_closure_date === '2022-09-30') {
        exceptionClass = 'NON_SESSION_FRIDAY_AND_DORMANCY';
        exceptionReason = `Book closure 2022-09-30 is a ${bcDow} (non-session under SUN_THU; absent from NEPSE.json, followed by Dashain closure). Zero symbol trades until 2022-11-28 (BC+28).`;
      } else if (primaryRes.offset !== null && primaryRes.offset >= 100) {
        const calGapDays =
          primaryRes.nextDate !== null
            ? Math.round(
                (Date.parse(`${primaryRes.nextDate}T00:00:00Z`) -
                  Date.parse(`${r.book_closure_date}T00:00:00Z`)) /
                  86_400_000,
              )
            : null;
        exceptionClass = 'GAP_MULTI_YEAR_MISJOIN_OR_HALT';
        exceptionReason = `BC+${primaryRes.offset} (${calGapDays} calendar days / ${
          calGapDays !== null ? (calGapDays / 365.25).toFixed(2) : '?'
        } yr) gap between ${r.book_closure_date} and next history bar ${primaryRes.nextDate}; misjoin or prolonged halt.`;
      } else {
        exceptionClass = 'SOLE_OPEN_CASE';
        exceptionReason = `Unresolved non-BC+0 unique match (bc=${r.book_closure_date} ${bcDow}, next_bar=${primaryRes.nextDate}, bucket=${primaryRes.bucket}, open=${primaryRes.nextOpen}, adj=${r.notice_adjusted_price_rs}).`;
      }
    }

    const rec = {
      symbol: r.symbol,
      notice_date: r.notice_date,
      book_closure_date: r.book_closure_date,
      bc_session_anchor_clean: bcAnchor,
      notice_bonus_pct: r.notice_bonus_pct,
      notice_prev_close_rs: r.notice_prev_close_rs,
      notice_adjusted_price_rs: r.notice_adjusted_price_rs,
      predicted_adj_from_notice_bonus_rs: predAdjFromNoticeB,
      notice_bonus_vs_adj_diff_rs: noticeBVsAdjDiffRs,
      paisa_rounding_exact_within_0_01: paisaRoundingExact,
      implied_bonus_pct: impliedB,
      non_round_implied_b: isNonRoundImpliedB,
      uail_flag: isUailFlagged,
      window_start: winStartWide,
      window_end: winEnd,
      match_count: matchIndices.length,
      match_dates: matchIndices.map((i) => ({ date: bars[i].date, close: bars[i].close })),
      status,
      inferred_ex_date: primaryRes.nextDate,
      session_offset_from_bc: primaryRes.offset,
      bucket: primaryRes.bucket,
      exception_class: exceptionClass,
      exception_reason: exceptionReason,
      next_session_open: primaryRes.nextOpen,
      next_session_close: primaryRes.nextClose,
      sensitivity_latest_before_bc_date: sensIdx !== null ? bars[sensIdx].date : null,
      sensitivity_inferred_ex_date: sensRes.nextDate,
      sensitivity_offset: sensRes.offset,
      sensitivity_bucket: sensRes.bucket,
    };

    results.push(rec);
    if (status === 'AMBIGUOUS_FLAT_CLOSE') ambiguousRows.push(rec);
    if (status === 'UNIQUE_MATCH' && primaryRes.bucket !== 'BC+0') nonBc0UniqueRows.push(rec);
    if (isNonRoundImpliedB || isUailFlagged) nonRoundBonusRows.push(rec);
  }

  const paisaRoundingSummary = {
    non_round_implied_b_total: nonRoundBonusRows.length,
    exact_within_0_01_rs: nonRoundBonusRows.filter((x) => x.paisa_rounding_exact_within_0_01 === true).length,
    failed_over_0_01_rs: nonRoundBonusRows.filter((x) => x.paisa_rounding_exact_within_0_01 !== true).length,
    all_paisa_rounding_artifacts: nonRoundBonusRows.every((x) => x.paisa_rounding_exact_within_0_01 === true),
  };

  const exceptionDecomposition = nonBc0UniqueRows.map((x) => ({
    symbol: x.symbol,
    book_closure_date: x.book_closure_date,
    inferred_ex_date: x.inferred_ex_date,
    bucket: x.bucket,
    exception_class: x.exception_class,
    exception_reason: x.exception_reason,
  }));

  const report = {
    schema_version: '1.1',
    generated_at: new Date().toISOString(),
    trial_id: TRIAL_ID,
    evidence_tier: 'WEAKER_INDIRECT',
    evidence_tier_note:
      'WEAKER_INDIRECT proxy (history/daily lacks Prev. Close). Does NOT upgrade A.10 to post-2026-07-23 direct Prev. Close tier (TRIAL-0021). BC+0 stays scoped to post-2026-07-23 in every config note.',
    config_modified: false,
    mode: useRemote ? 'remote' : 'local',
    tolerance_rs: MATCH_TOL_RS,
    min_bucket_n_threshold: MIN_BUCKET_N,
    summary: {
      n_total_pre_break: preBreakRows.length,
      status_counts: statusCounts,
      n_unambiguous_unique: statusCounts.UNIQUE_MATCH,
      n_ambiguous_flat_close: statusCounts.AMBIGUOUS_FLAT_CLOSE,
      primary_histogram_unambiguous_only: primaryHist,
      sensitivity_histogram_latest_match_before_bc: sensitivityHist,
      non_bc0_unique_count: nonBc0UniqueRows.length,
      exception_decomposition: exceptionDecomposition,
      non_round_implied_b_count: nonRoundBonusRows.length,
      paisa_rounding_summary: paisaRoundingSummary,
      uail_summary: nonRoundBonusRows.filter((x) => x.symbol === 'UAIL'),
    },
    exception_decomposition: exceptionDecomposition,
    non_round_implied_b_rows: nonRoundBonusRows,
    non_bc0_unique_rows: nonBc0UniqueRows,
    ambiguous_flat_close_rows: ambiguousRows,
    rows: results,
  };

  const targetOut = cliOut ?? DEFAULT_OUT;
  mkdirSync(path.dirname(targetOut), { recursive: true });
  writeFileSync(targetOut, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  console.log(
    JSON.stringify(
      {
        out: targetOut,
        trial_id: TRIAL_ID,
        evidence_tier: report.evidence_tier,
        summary: report.summary,
        non_bc0_unique_rows: nonBc0UniqueRows.map((x) => ({
          sym: x.symbol,
          bc: x.book_closure_date,
          match: x.match_dates,
          ex: x.inferred_ex_date,
          off: x.session_offset_from_bc,
          b: x.bucket,
          adj: x.notice_adjusted_price_rs,
          n_open: x.next_session_open,
        })),
        ambiguous_flat_close_rows: ambiguousRows.map((x) => ({
          sym: x.symbol,
          bc: x.book_closure_date,
          matches: x.match_dates,
          sens_ex: x.sensitivity_inferred_ex_date,
          sens_b: x.sensitivity_bucket,
        })),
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
