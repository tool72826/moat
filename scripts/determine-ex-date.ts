import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildInputSnapshot } from './lib/input-snapshot.ts';

const TRIAL_ID = 'TRIAL-0012';
const PRIOR_TRIAL_ID = 'TRIAL-0011';
const SCHEMA_VERSION = '1.1';
const MAX_AFTER_DAYS = 30;
const SCHEMA_BREAK_DATE = '2026-07-23';
const PREV_CLOSE_DIFF_TOL_RS = 0.01;
const MIN_SAMPLE_SIZE = 10;

const ROOT_DIR = process.env.ENGINE_DATA_DIR?.trim() || process.cwd();
const CALENDAR_REL = 'data/calendar/corporate-actions.json';
const NOTICES_REL = 'data/derived/price-adjusted-notices.json';
const MASTER_REL = 'data/securities/master.json';
const DAILY_DIR_REL = 'data/history/daily';
const PRICES_DIR_REL = 'data/prices';
const OUTPUT_REL = 'data/derived/ex-date-determination.json';

const CALENDAR_PATH = path.join(ROOT_DIR, CALENDAR_REL);
const NOTICES_PATH = path.join(ROOT_DIR, NOTICES_REL);
const MASTER_PATH = path.join(ROOT_DIR, MASTER_REL);
const DAILY_DIR = path.join(ROOT_DIR, DAILY_DIR_REL);
const PRICES_DIR = path.join(ROOT_DIR, PRICES_DIR_REL);
const OUTPUT_PATH = path.join(ROOT_DIR, OUTPUT_REL);

interface CalendarEntry {
  symbol?: string | null;
  event_type?: string | null;
  date?: string | null;
  date_basis?: string | null;
  announced_at?: string | null;
  fiscal_year?: string | null;
  bonus_pct?: number | string | null;
  cash_pct?: number | string | null;
  title?: string | null;
  security_name?: string | null;
  company_name_extracted?: string | null;
  source_url?: string | null;
}

interface CalendarFile {
  updated_at?: string;
  entries?: CalendarEntry[];
}

interface ParsedNoticeRow {
  date?: string | null;
  symbol?: string | null;
  notice_kind?: string | null;
  bonus_pct?: number | null;
  previous_close_rs?: number | null;
  adjusted_price_rs?: number | null;
  bonus_exact_within_0_01?: boolean | null;
  title_raw?: string | null;
}

interface PriceAdjustedNoticesFile {
  schema_version?: string;
  generated_at?: string;
  trial_id?: string;
  matched_notice_count?: number;
  counts_by_kind?: Record<string, number>;
  notices?: ParsedNoticeRow[];
}

interface MasterSecurity {
  symbol?: string;
  name?: string | null;
}

interface MasterFile {
  securities?: MasterSecurity[];
}

interface DailyHistoryFile {
  bars?: Array<{ date?: string | null }>;
}

interface PriceFile {
  date?: string;
  schema_version?: string;
  rows?: Array<Record<string, unknown>>;
}

interface PricesRow {
  close: number | null;
  prev_close: number | null;
  schema_version: string | null;
  file_date: string;
  row_date: string | null;
}

interface StaleSnapshotFileInfo {
  file_date: string;
  doc_date: string | null;
  schema_version: string | null;
  row_date_counts: Record<string, number>;
}

interface HaltRef {
  symbol: string | null;
  date: string;
  title: string | null;
  security_name: string | null;
  company_name_extracted: string | null;
}

interface SessionCheckDetail {
  session_date: string | null;
  prev_session_date: string | null;
  original_file_date: string | null;
  original_row_date: string | null;
  anchor_file_date: string | null;
  anchor_row_date: string | null;
  stale_snapshot_rule_triggered: boolean;
  estimated_trading_session_distance: number | null;
  stale_anchor: boolean;
  has_halt_overlap: boolean;
  close_prior: number | null;
  prev_close_recorded: number | null;
  abs_diff_rs: number | null;
  prev_close_differs_from_close_prior: boolean | null;
  status:
    | 'ADJUSTED'
    | 'EQUAL'
    | 'EXCLUDED_STALE_ANCHOR'
    | 'EXCLUDED_TRADING_HALT'
    | 'NO_POST_BREAK_PRICES'
    | 'MISSING_DATA';
}

interface ExDateJoinRow {
  symbol: string | null;
  notice_date: string | null;
  notice_bonus_pct: number | null;
  notice_prev_close_rs: number | null;
  notice_adjusted_price_rs: number | null;
  match_method: 'nearest_30d_after' | 'unmatched';
  window_candidate_count: number;
  is_unambiguous_match: boolean | null;
  book_closure_date: string | null;
  book_closure_fiscal_year: string | null;
  days_after_notice: number | null;
  strictly_after_notice: boolean | null;
  notice_on_session: boolean | null;
  bc_on_session: boolean | null;
  notice_session_anchor: string | null;
  bc_session_anchor: string | null;
  session_offset: number | null;
  halt_overlap_in_span: boolean;
  overlapping_halts: HaltRef[];
  window_candidates: Array<{
    book_closure_date: string;
    days_after_notice: number;
    fiscal_year: string | null;
    bonus_pct: number | null;
    cash_pct: number | null;
  }>;
  price_timing_eligible: boolean;
  price_timing_exclusion_reason: string | null;
  price_check_on_book_closure: SessionCheckDetail;
  price_check_on_notice: SessionCheckDetail;
  adjustment_location:
    | 'BOOK_CLOSURE_ONLY'
    | 'NOTICE_ONLY'
    | 'BOTH'
    | 'NEITHER'
    | 'EXCLUDED_HALT'
    | 'EXCLUDED_STALE_ANCHOR'
    | 'NO_POST_BREAK_PRICES'
    | 'MISSING_DATA'
    | 'UNMATCHED';
}

function normalizeIsoDate(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const m = raw.trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

function toFiniteNumber(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw === 'string') {
    const cleaned = raw.replace(/,/g, '').trim();
    if (!cleaned) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function toPositiveNumber(raw: unknown): number | null {
  const n = toFiniteNumber(raw);
  return n !== null && n > 0 ? n : null;
}

function daysBetweenIso(earlierIso: string, laterIso: string): number {
  const a = Date.parse(`${earlierIso}T00:00:00Z`);
  const b = Date.parse(`${laterIso}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

function countMonFriUtcDaysExclusiveStart(startIso: string, endIso: string): number {
  const start = Date.parse(`${startIso}T00:00:00Z`);
  const end = Date.parse(`${endIso}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
  let count = 0;
  for (let t = start + 86_400_000; t <= end; t += 86_400_000) {
    const dow = new Date(t).getUTCDay();
    if (dow >= 1 && dow <= 5) count++;
  }
  return count;
}

function findFirstSessionOnOrAfter(calendar: string[], targetDate: string): number {
  let lo = 0;
  let hi = calendar.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (calendar[mid] < targetDate) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildNameTerms(symbol: string, master: MasterSecurity | undefined): string[] {
  const terms = new Set<string>();
  const nm = master?.name ? master.name.replace(/\s+/g, ' ').trim() : '';
  if (nm) {
    terms.add(nm);
    const stripped = nm.replace(/\b(limited|ltd\.?|company)\b/gi, '').replace(/\s+/g, ' ').trim();
    if (stripped.length >= 6 && stripped.toLowerCase() !== symbol.toLowerCase()) {
      terms.add(stripped);
    }
  }
  return [...terms];
}

function haltMatchesSymbol(halt: HaltRef, symbol: string, nameTerms: string[]): boolean {
  const hSym = halt.symbol ? halt.symbol.trim().toUpperCase() : '';
  if (hSym && hSym !== 'N/A') return hSym === symbol;
  const symRegex = new RegExp(`\\b${escapeRegExp(symbol)}\\b`, 'i');
  for (const f of [halt.title, halt.security_name, halt.company_name_extracted]) {
    if (!f) continue;
    if (symRegex.test(f)) return true;
    const norm = f.replace(/\s+/g, ' ').trim().toLowerCase();
    for (const t of nameTerms) {
      if (norm.includes(t.toLowerCase())) return true;
    }
  }
  return false;
}

function buildHistogram(values: number[]): {
  histogram: Record<string, number>;
  modal_offset: number | null;
  modal_count: number;
  tied_modal_offsets: number[];
  count_exactly_1: number;
} {
  const counts = new Map<number, number>();
  for (const v of values) {
    counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  const keys = [...counts.keys()].sort((a, b) => a - b);
  const histogram: Record<string, number> = {};
  let maxCount = 0;
  for (const k of keys) {
    const c = counts.get(k) ?? 0;
    histogram[String(k)] = c;
    if (c > maxCount) maxCount = c;
  }
  const tied = keys.filter((k) => (counts.get(k) ?? 0) === maxCount);
  return {
    histogram,
    modal_offset: maxCount > 0 ? tied[0] : null,
    modal_count: maxCount,
    tied_modal_offsets: tied,
    count_exactly_1: counts.get(1) ?? 0,
  };
}

function round(n: number | null, digits = 6): number | null {
  if (n === null || !Number.isFinite(n)) return null;
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

function main(): void {
  if (!existsSync(NOTICES_PATH)) {
    throw new Error(`Missing required read-only input: ${NOTICES_PATH}`);
  }
  if (!existsSync(CALENDAR_PATH)) {
    throw new Error(`Missing required read-only input: ${CALENDAR_PATH}`);
  }

  const noticesDoc = JSON.parse(readFileSync(NOTICES_PATH, 'utf8')) as PriceAdjustedNoticesFile;
  const calendarDoc = JSON.parse(readFileSync(CALENDAR_PATH, 'utf8')) as CalendarFile;
  const entries = Array.isArray(calendarDoc.entries) ? calendarDoc.entries : [];

  const masterBySymbol = new Map<string, MasterSecurity>();
  if (existsSync(MASTER_PATH)) {
    const masterDoc = JSON.parse(readFileSync(MASTER_PATH, 'utf8')) as MasterFile;
    for (const sec of masterDoc.securities ?? []) {
      const sym = typeof sec.symbol === 'string' ? sec.symbol.trim().toUpperCase() : '';
      if (sym) masterBySymbol.set(sym, sec);
    }
  }

  // Observed session calendar (NO invented/interpolated dates).
  const sessionSet = new Set<string>();
  let dailyHistoryFileCount = 0;
  if (existsSync(DAILY_DIR)) {
    const files = readdirSync(DAILY_DIR).filter((f) => f.endsWith('.json')).sort();
    dailyHistoryFileCount = files.length;
    for (const file of files) {
      let doc: DailyHistoryFile;
      try {
        doc = JSON.parse(readFileSync(path.join(DAILY_DIR, file), 'utf8')) as DailyHistoryFile;
      } catch {
        continue;
      }
      for (const bar of Array.isArray(doc.bars) ? doc.bars : []) {
        const d = normalizeIsoDate(bar?.date);
        if (d) sessionSet.add(d);
      }
    }
  }

  // Same-source post-2026-07-23 data/prices rows keyed by fileDate (never mixed with data/history/daily/).
  const pricesRowBySymbolFileDate = new Map<string, Map<string, PricesRow>>();
  const priceFileDates: string[] = [];
  const staleSnapshotFiles: StaleSnapshotFileInfo[] = [];
  let priceFileCount = 0;
  let priceFilesPostBreak = 0;
  if (existsSync(PRICES_DIR)) {
    const files = readdirSync(PRICES_DIR)
      .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
      .sort();
    priceFileCount = files.length;
    for (const file of files) {
      const fileDate = file.slice(0, 10);
      priceFileDates.push(fileDate);
      let doc: PriceFile;
      try {
        doc = JSON.parse(readFileSync(path.join(PRICES_DIR, file), 'utf8')) as PriceFile;
      } catch {
        continue;
      }
      const isViking = doc.schema_version === 'viking303-csv-pre-2026-07-23';
      if (fileDate > SCHEMA_BREAK_DATE) priceFilesPostBreak++;
      const rowDateCounts: Record<string, number> = {};
      for (const row of Array.isArray(doc.rows) ? doc.rows : []) {
        const symRaw = row.symbol ?? row.Symbol;
        if (typeof symRaw !== 'string' || !symRaw.trim()) continue;
        const sym = symRaw.trim().toUpperCase();
        const rawRowDate = normalizeIsoDate(row.date ?? row.Date);
        const dateKey = rawRowDate ?? 'null';
        rowDateCounts[dateKey] = (rowDateCounts[dateKey] ?? 0) + 1;
        const d = rawRowDate ?? normalizeIsoDate(doc.date) ?? fileDate;
        sessionSet.add(d);
        const close = isViking ? null : toPositiveNumber(row.close ?? row.Close);
        const prevClose = isViking
          ? null
          : toPositiveNumber(row['Prev. Close'] ?? row['Prev Close'] ?? row.prev_close);
        let symMap = pricesRowBySymbolFileDate.get(sym);
        if (!symMap) {
          symMap = new Map<string, PricesRow>();
          pricesRowBySymbolFileDate.set(sym, symMap);
        }
        symMap.set(fileDate, {
          close,
          prev_close: prevClose,
          schema_version: doc.schema_version ?? null,
          file_date: fileDate,
          row_date: rawRowDate,
        });
      }
      if (fileDate > SCHEMA_BREAK_DATE) {
        const dateKeys = Object.keys(rowDateCounts);
        if (dateKeys.length > 0 && (dateKeys.length !== 1 || dateKeys[0] !== fileDate)) {
          staleSnapshotFiles.push({
            file_date: fileDate,
            doc_date: normalizeIsoDate(doc.date),
            schema_version: doc.schema_version ?? null,
            row_date_counts: rowDateCounts,
          });
        }
      }
    }
  }

  const priceFileDateIndexMap = new Map<string, number>();
  priceFileDates.forEach((d, idx) => priceFileDateIndexMap.set(d, idx));

  const sessionCalendar = [...sessionSet].sort();
  const sessionIndexMap = new Map<string, number>();
  sessionCalendar.forEach((d, idx) => sessionIndexMap.set(d, idx));

  // Index book_closure event_date entries by symbol.
  const bcBySymbol = new Map<
    string,
    Array<{
      symbol: string;
      date: string;
      fiscal_year: string | null;
      bonus_pct: number | null;
      cash_pct: number | null;
    }>
  >();
  const halts: HaltRef[] = [];
  for (const e of entries) {
    if (e.event_type === 'trading_halt') {
      const hd = normalizeIsoDate(e.date) ?? normalizeIsoDate(e.announced_at);
      if (hd) {
        halts.push({
          symbol: typeof e.symbol === 'string' ? e.symbol.trim().toUpperCase() : null,
          date: hd,
          title: e.title ?? null,
          security_name: e.security_name ?? null,
          company_name_extracted: e.company_name_extracted ?? null,
        });
      }
    }
    if (e.event_type !== 'book_closure' || e.date_basis !== 'event_date') continue;
    const sym = typeof e.symbol === 'string' ? e.symbol.trim().toUpperCase() : '';
    const dt = normalizeIsoDate(e.date);
    if (!sym || !dt) continue;
    const list = bcBySymbol.get(sym) ?? [];
    // Deduplicate identical symbol+book_closure_date rows while keeping first seen metadata.
    if (!list.some((x) => x.date === dt)) {
      list.push({
        symbol: sym,
        date: dt,
        fiscal_year: typeof e.fiscal_year === 'string' ? e.fiscal_year : null,
        bonus_pct: toFiniteNumber(e.bonus_pct),
        cash_pct: toFiniteNumber(e.cash_pct),
      });
      bcBySymbol.set(sym, list);
    }
  }
  for (const list of bcBySymbol.values()) {
    list.sort((a, b) => a.date.localeCompare(b.date));
  }

  const bonusNotices = (noticesDoc.notices ?? []).filter(
    (n) => n.notice_kind === 'BONUS' && n.bonus_exact_within_0_01 !== null,
  );

  const checkSessionPrice = (
    symbol: string,
    anchorDate: string | null,
    symHalts: HaltRef[],
  ): SessionCheckDetail => {
    if (!anchorDate || anchorDate <= SCHEMA_BREAK_DATE) {
      return {
        session_date: anchorDate,
        prev_session_date: null,
        original_file_date: null,
        original_row_date: null,
        anchor_file_date: null,
        anchor_row_date: null,
        stale_snapshot_rule_triggered: false,
        estimated_trading_session_distance: null,
        stale_anchor: false,
        has_halt_overlap: false,
        close_prior: null,
        prev_close_recorded: null,
        abs_diff_rs: null,
        prev_close_differs_from_close_prior: null,
        status: 'NO_POST_BREAK_PRICES',
      };
    }

    const idx = findFirstSessionOnOrAfter(sessionCalendar, anchorDate);
    if (idx <= 0 || idx >= sessionCalendar.length) {
      return {
        session_date: anchorDate,
        prev_session_date: null,
        original_file_date: null,
        original_row_date: null,
        anchor_file_date: null,
        anchor_row_date: null,
        stale_snapshot_rule_triggered: false,
        estimated_trading_session_distance: null,
        stale_anchor: false,
        has_halt_overlap: false,
        close_prior: null,
        prev_close_recorded: null,
        abs_diff_rs: null,
        prev_close_differs_from_close_prior: null,
        status: 'MISSING_DATA',
      };
    }

    const origFileDate = sessionCalendar[idx];
    const prevDate = sessionCalendar[idx - 1];
    const symPriceMap = pricesRowBySymbolFileDate.get(symbol);
    const origRow = symPriceMap?.get(origFileDate) ?? null;
    const origRowDate = origRow?.row_date ?? null;

    // Pre-specified TRIAL-0012 stale-snapshot rule:
    // If a prices file's row date does not match its file date, treat the next prices file as the anchor (once).
    let staleRuleTriggered = false;
    let anchorFileDate = origFileDate;
    let sessRow = origRow;
    if (origRowDate !== null && origRowDate !== origFileDate) {
      staleRuleTriggered = true;
      const pfIdx = priceFileDateIndexMap.get(origFileDate);
      if (pfIdx !== undefined && pfIdx + 1 < priceFileDates.length) {
        anchorFileDate = priceFileDates[pfIdx + 1];
        sessRow = symPriceMap?.get(anchorFileDate) ?? null;
      } else {
        sessRow = null;
      }
    }

    const anchorRowDate = sessRow?.row_date ?? null;
    const estDist = countMonFriUtcDaysExclusiveStart(prevDate, anchorFileDate);
    const staleAnchor = estDist > 1;
    const hasHalt = symHalts.some((h) => h.date >= prevDate && h.date <= anchorFileDate);

    if (hasHalt) {
      return {
        session_date: anchorFileDate,
        prev_session_date: prevDate,
        original_file_date: origFileDate,
        original_row_date: origRowDate,
        anchor_file_date: anchorFileDate,
        anchor_row_date: anchorRowDate,
        stale_snapshot_rule_triggered: staleRuleTriggered,
        estimated_trading_session_distance: estDist,
        stale_anchor: staleAnchor,
        has_halt_overlap: true,
        close_prior: null,
        prev_close_recorded: null,
        abs_diff_rs: null,
        prev_close_differs_from_close_prior: null,
        status: 'EXCLUDED_TRADING_HALT',
      };
    }

    const prevRow = symPriceMap?.get(prevDate) ?? null;
    const closePrior = prevRow?.close ?? null;
    const prevCloseRec = sessRow?.prev_close ?? null;

    if (staleAnchor) {
      return {
        session_date: anchorFileDate,
        prev_session_date: prevDate,
        original_file_date: origFileDate,
        original_row_date: origRowDate,
        anchor_file_date: anchorFileDate,
        anchor_row_date: anchorRowDate,
        stale_snapshot_rule_triggered: staleRuleTriggered,
        estimated_trading_session_distance: estDist,
        stale_anchor: true,
        has_halt_overlap: false,
        close_prior: closePrior,
        prev_close_recorded: prevCloseRec,
        abs_diff_rs:
          closePrior !== null && prevCloseRec !== null
            ? round(Math.abs(prevCloseRec - closePrior), 4)
            : null,
        prev_close_differs_from_close_prior: null,
        status: 'EXCLUDED_STALE_ANCHOR',
      };
    }

    if (closePrior === null || prevCloseRec === null) {
      return {
        session_date: anchorFileDate,
        prev_session_date: prevDate,
        original_file_date: origFileDate,
        original_row_date: origRowDate,
        anchor_file_date: anchorFileDate,
        anchor_row_date: anchorRowDate,
        stale_snapshot_rule_triggered: staleRuleTriggered,
        estimated_trading_session_distance: estDist,
        stale_anchor: false,
        has_halt_overlap: false,
        close_prior: closePrior,
        prev_close_recorded: prevCloseRec,
        abs_diff_rs: null,
        prev_close_differs_from_close_prior: null,
        status: 'MISSING_DATA',
      };
    }

    const absDiff = round(Math.abs(prevCloseRec - closePrior), 4)!;
    const differs = absDiff >= PREV_CLOSE_DIFF_TOL_RS;
    return {
      session_date: anchorFileDate,
      prev_session_date: prevDate,
      original_file_date: origFileDate,
      original_row_date: origRowDate,
      anchor_file_date: anchorFileDate,
      anchor_row_date: anchorRowDate,
      stale_snapshot_rule_triggered: staleRuleTriggered,
      estimated_trading_session_distance: estDist,
      stale_anchor: false,
      has_halt_overlap: false,
      close_prior: closePrior,
      prev_close_recorded: prevCloseRec,
      abs_diff_rs: absDiff,
      prev_close_differs_from_close_prior: differs,
      status: differs ? 'ADJUSTED' : 'EQUAL',
    };
  };

  const rows: ExDateJoinRow[] = bonusNotices.map((n) => {
    const symbol = typeof n.symbol === 'string' && n.symbol.trim() ? n.symbol.trim().toUpperCase() : null;
    const noticeDate = normalizeIsoDate(n.date);
    const bcCandidatesAll = symbol ? (bcBySymbol.get(symbol) ?? []) : [];

    const windowCands =
      noticeDate !== null
        ? bcCandidatesAll
            .map((bc) => ({ bc, days: daysBetweenIso(noticeDate, bc.date) }))
            .filter((x) => x.days >= 0 && x.days <= MAX_AFTER_DAYS)
            .sort((a, b) => a.days - b.days)
        : [];

    const best = windowCands[0] ?? null;
    const symHalts =
      symbol !== null
        ? halts.filter((h) => haltMatchesSymbol(h, symbol, buildNameTerms(symbol, masterBySymbol.get(symbol))))
        : [];

    if (!best || !symbol || !noticeDate) {
      const emptyCheck = checkSessionPrice(symbol ?? '', null, symHalts);
      return {
        symbol,
        notice_date: noticeDate,
        notice_bonus_pct: n.bonus_pct ?? null,
        notice_prev_close_rs: n.previous_close_rs ?? null,
        notice_adjusted_price_rs: n.adjusted_price_rs ?? null,
        match_method: 'unmatched',
        window_candidate_count: 0,
        is_unambiguous_match: null,
        book_closure_date: null,
        book_closure_fiscal_year: null,
        days_after_notice: null,
        strictly_after_notice: null,
        notice_on_session: null,
        bc_on_session: null,
        notice_session_anchor: null,
        bc_session_anchor: null,
        session_offset: null,
        halt_overlap_in_span: false,
        overlapping_halts: [],
        window_candidates: [],
        price_timing_eligible: false,
        price_timing_exclusion_reason: 'unmatched',
        price_check_on_book_closure: emptyCheck,
        price_check_on_notice: emptyCheck,
        adjustment_location: 'UNMATCHED',
      };
    }

    const bcDate = best.bc.date;
    const noticeIdx = findFirstSessionOnOrAfter(sessionCalendar, noticeDate);
    const bcIdx = findFirstSessionOnOrAfter(sessionCalendar, bcDate);
    const noticeAnchor = noticeIdx < sessionCalendar.length ? sessionCalendar[noticeIdx] : null;
    const bcAnchor = bcIdx < sessionCalendar.length ? sessionCalendar[bcIdx] : null;
    const sessionOffset =
      noticeAnchor !== null && bcAnchor !== null ? bcIdx - noticeIdx : null;

    const overlappingHalts = symHalts.filter((h) => h.date >= noticeDate && h.date <= bcDate);
    const haltOverlapInSpan = overlappingHalts.length > 0;

    const bcCheck = checkSessionPrice(symbol, bcAnchor, symHalts);
    const noticeCheck = checkSessionPrice(symbol, noticeAnchor, symHalts);

    let priceTimingEligible = false;
    let priceExclusionReason: string | null = null;
    let adjustmentLocation: ExDateJoinRow['adjustment_location'] = 'MISSING_DATA';

    if (haltOverlapInSpan || bcCheck.status === 'EXCLUDED_TRADING_HALT' || noticeCheck.status === 'EXCLUDED_TRADING_HALT') {
      priceExclusionReason = 'trading_halt_overlap';
      adjustmentLocation = 'EXCLUDED_HALT';
    } else if (
      bcCheck.status === 'NO_POST_BREAK_PRICES' ||
      noticeCheck.status === 'NO_POST_BREAK_PRICES'
    ) {
      priceExclusionReason = 'no_post_2026_07_23_prices';
      adjustmentLocation = 'NO_POST_BREAK_PRICES';
    } else if (
      bcCheck.status === 'EXCLUDED_STALE_ANCHOR' ||
      noticeCheck.status === 'EXCLUDED_STALE_ANCHOR'
    ) {
      priceExclusionReason = 'stale_anchor_session_distance_gt_1';
      adjustmentLocation = 'EXCLUDED_STALE_ANCHOR';
    } else if (bcCheck.status === 'MISSING_DATA' || noticeCheck.status === 'MISSING_DATA') {
      priceExclusionReason = 'missing_close_or_prev_close';
      adjustmentLocation = 'MISSING_DATA';
    } else {
      priceTimingEligible = true;
      const onBc = bcCheck.status === 'ADJUSTED';
      const onNotice = noticeCheck.status === 'ADJUSTED';
      if (onBc && onNotice) adjustmentLocation = 'BOTH';
      else if (onBc) adjustmentLocation = 'BOOK_CLOSURE_ONLY';
      else if (onNotice) adjustmentLocation = 'NOTICE_ONLY';
      else adjustmentLocation = 'NEITHER';
    }

    return {
      symbol,
      notice_date: noticeDate,
      notice_bonus_pct: n.bonus_pct ?? null,
      notice_prev_close_rs: n.previous_close_rs ?? null,
      notice_adjusted_price_rs: n.adjusted_price_rs ?? null,
      match_method: 'nearest_30d_after',
      window_candidate_count: windowCands.length,
      is_unambiguous_match: windowCands.length === 1,
      book_closure_date: bcDate,
      book_closure_fiscal_year: best.bc.fiscal_year,
      days_after_notice: best.days,
      strictly_after_notice: best.days > 0,
      notice_on_session: sessionIndexMap.has(noticeDate),
      bc_on_session: sessionIndexMap.has(bcDate),
      notice_session_anchor: noticeAnchor,
      bc_session_anchor: bcAnchor,
      session_offset: sessionOffset,
      halt_overlap_in_span: haltOverlapInSpan,
      overlapping_halts: overlappingHalts,
      window_candidates: windowCands.map((x) => ({
        book_closure_date: x.bc.date,
        days_after_notice: x.days,
        fiscal_year: x.bc.fiscal_year,
        bonus_pct: x.bc.bonus_pct,
        cash_pct: x.bc.cash_pct,
      })),
      price_timing_eligible: priceTimingEligible,
      price_timing_exclusion_reason: priceExclusionReason,
      price_check_on_book_closure: bcCheck,
      price_check_on_notice: noticeCheck,
      adjustment_location: adjustmentLocation,
    };
  });

  const matchedRows = rows.filter((r) => r.match_method === 'nearest_30d_after');
  const matchedNoHaltRows = matchedRows.filter((r) => !r.halt_overlap_in_span);
  const matchedStrictAfterNoHalt = matchedNoHaltRows.filter((r) => r.strictly_after_notice === true);
  const allOffsetsNoHalt = matchedNoHaltRows
    .map((r) => r.session_offset)
    .filter((v): v is number => v !== null);
  const strictOffsetsNoHalt = matchedStrictAfterNoHalt
    .map((r) => r.session_offset)
    .filter((v): v is number => v !== null);

  const offsetSummary = buildHistogram(allOffsetsNoHalt);
  const strictOffsetSummary = buildHistogram(strictOffsetsNoHalt);

  const candidateCountHistogram: Record<string, number> = {};
  for (const r of matchedRows) {
    const k = String(r.window_candidate_count);
    candidateCountHistogram[k] = (candidateCountHistogram[k] ?? 0) + 1;
  }

  const priceEligibleRows = matchedRows.filter((r) => r.price_timing_eligible);
  const locCounts = {
    BOOK_CLOSURE_ONLY: priceEligibleRows.filter((r) => r.adjustment_location === 'BOOK_CLOSURE_ONLY').length,
    NOTICE_ONLY: priceEligibleRows.filter((r) => r.adjustment_location === 'NOTICE_ONLY').length,
    BOTH: priceEligibleRows.filter((r) => r.adjustment_location === 'BOTH').length,
    NEITHER: priceEligibleRows.filter((r) => r.adjustment_location === 'NEITHER').length,
  };
  const priceExclusionCounts: Record<string, number> = {};
  for (const r of matchedRows) {
    if (!r.price_timing_eligible) {
      const reason = r.price_timing_exclusion_reason ?? 'unknown';
      priceExclusionCounts[reason] = (priceExclusionCounts[reason] ?? 0) + 1;
    }
  }

  const onBookClosureAdjustedAny = priceEligibleRows.filter(
    (r) => r.price_check_on_book_closure.status === 'ADJUSTED',
  ).length;
  const onNoticeAdjustedAny = priceEligibleRows.filter(
    (r) => r.price_check_on_notice.status === 'ADJUSTED',
  ).length;

  const sessionOffsetVerdict =
    allOffsetsNoHalt.length < MIN_SAMPLE_SIZE ? 'INCONCLUSIVE' : 'EMPIRICAL_EVIDENCE_AVAILABLE';
  const priceTimingVerdict =
    priceEligibleRows.length < MIN_SAMPLE_SIZE ? 'INCONCLUSIVE' : 'EMPIRICAL_EVIDENCE_AVAILABLE';

  const inputSnapshot = buildInputSnapshot({
    rootDir: ROOT_DIR,
    inputPaths: [NOTICES_REL, CALENDAR_REL, MASTER_REL, DAILY_DIR_REL, PRICES_DIR_REL],
    countsOverride: {
      calendar_entry_count: entries.length,
      price_file_count: priceFileCount,
      matched_notice_count:
        typeof noticesDoc.matched_notice_count === 'number'
          ? noticesDoc.matched_notice_count
          : null,
    },
  });

  const report = {
    schema_version: SCHEMA_VERSION,
    generated_at: new Date().toISOString(),
    trial_id: TRIAL_ID,
    prior_trial_id: PRIOR_TRIAL_ID,
    evidence_only: true,
    evidence_tier: 'SOURCE_CONFIRMED',
    evidence_tier_note: 'NEPSE notice text accessed via ShareHub API (not official nepalstock.com host).',
    config_modified: false,
    ex_date_rule_written_to_config: false,
    stale_snapshot_rule: {
      description: 'When a post-2026-07-23 data/prices/<file_date>.json row date (Date field) does not match its file date, advance once to the next prices file as the check anchor.',
      stale_snapshot_file_count: staleSnapshotFiles.length,
      stale_snapshot_files: staleSnapshotFiles,
      rows_triggered_on_book_closure: matchedRows.filter((r) => r.price_check_on_book_closure.stale_snapshot_rule_triggered).length,
      rows_triggered_on_notice: matchedRows.filter((r) => r.price_check_on_notice.stale_snapshot_rule_triggered).length,
    },
    input_snapshot: inputSnapshot,
    read_only_sources: {
      notices_path: NOTICES_REL,
      notices_schema_version: noticesDoc.schema_version ?? null,
      notices_trial_id: noticesDoc.trial_id ?? null,
      notices_generated_at: noticesDoc.generated_at ?? null,
      matched_notice_count: noticesDoc.matched_notice_count ?? null,
      bonus_notices_input_count: bonusNotices.length,
      calendar_path: CALENDAR_REL,
      calendar_updated_at: calendarDoc.updated_at ?? null,
      calendar_entry_count: entries.length,
      trading_halt_entries_loaded: halts.length,
      daily_history_file_count: dailyHistoryFileCount,
      price_file_count: priceFileCount,
      price_files_post_2026_07_23: priceFilesPostBreak,
      observed_session_calendar_count: sessionCalendar.length,
      observed_session_calendar_range: {
        first_date: sessionCalendar[0] ?? null,
        last_date: sessionCalendar[sessionCalendar.length - 1] ?? null,
      },
    },
    join_rule: {
      match_method: 'nearest_30d_after',
      window_days: MAX_AFTER_DAYS,
      description:
        'Same symbol, event_type=="book_closure", date_basis=="event_date", nearest book_closure_date in [notice_date, notice_date + 30d]. Strictly-after subset (days > 0) also reported separately.',
    },
    match_summary: {
      n_bonus_notices_total: bonusNotices.length,
      n_matched: matchedRows.length,
      n_unmatched: rows.length - matchedRows.length,
      n_day_0_same_date: matchedRows.filter((r) => r.days_after_notice === 0).length,
      n_strictly_after_days_gt_0: matchedRows.filter((r) => r.strictly_after_notice === true).length,
      n_unambiguous_candidate_count_eq_1: matchedRows.filter((r) => r.window_candidate_count === 1).length,
      n_ambiguous_candidate_count_gte_2: matchedRows.filter((r) => r.window_candidate_count >= 2).length,
      candidate_count_histogram: candidateCountHistogram,
      n_excluded_trading_halt_in_span: matchedRows.filter((r) => r.halt_overlap_in_span).length,
      n_notice_off_session_mapped_forward: matchedRows.filter((r) => r.notice_on_session === false).length,
      n_bc_off_session_mapped_forward: matchedRows.filter((r) => r.bc_on_session === false).length,
    },
    session_offset_analysis: {
      definition:
        'session_offset = idx(firstSessionOnOrAfter(book_closure_date)) - idx(firstSessionOnOrAfter(notice_date)) on observed NEPSE session calendar (no invented dates). Excludes trading_halt overlaps in [notice_date, book_closure_date].',
      min_sample_size_threshold: MIN_SAMPLE_SIZE,
      verdict: sessionOffsetVerdict,
      n_evaluated_excluding_halts: allOffsetsNoHalt.length,
      ...offsetSummary,
      strictly_after_days_gt_0_subset: {
        n_evaluated_excluding_halts: strictOffsetsNoHalt.length,
        verdict:
          strictOffsetsNoHalt.length < MIN_SAMPLE_SIZE
            ? 'INCONCLUSIVE'
            : 'EMPIRICAL_EVIDENCE_AVAILABLE',
        ...strictOffsetSummary,
      },
    },
    price_timing_check_post_2026_07_23: {
      rule: '|prev_close_recorded - close_prior| >= Rs 0.01 (same-source data/prices/*.json only). Excludes trading_halt overlaps and stale anchors (estimated Mon-Fri UTC session distance > 1).',
      tolerance_rs: PREV_CLOSE_DIFF_TOL_RS,
      min_sample_size_threshold: MIN_SAMPLE_SIZE,
      n_matched_total: matchedRows.length,
      n_eligible_clean: priceEligibleRows.length,
      verdict: priceTimingVerdict,
      exclusions_by_reason: priceExclusionCounts,
      counts_on_eligible_clean: {
        ...locCounts,
        adjusted_on_book_closure_session_total: onBookClosureAdjustedAny,
        adjusted_on_notice_session_total: onNoticeAdjustedAny,
      },
      eligible_rows: priceEligibleRows.map((r) => ({
        symbol: r.symbol,
        notice_date: r.notice_date,
        book_closure_date: r.book_closure_date,
        days_after_notice: r.days_after_notice,
        session_offset: r.session_offset,
        adjustment_location: r.adjustment_location,
        price_check_on_notice: r.price_check_on_notice,
        price_check_on_book_closure: r.price_check_on_book_closure,
      })),
    },
    rows,
  };

  mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  writeFileSync(OUTPUT_PATH, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  console.log(
    JSON.stringify(
      {
        output_file: OUTPUT_REL,
        trial_id: TRIAL_ID,
        bonus_notices_total: bonusNotices.length,
        match_summary: report.match_summary,
        session_offset_analysis: report.session_offset_analysis,
        price_timing_check_post_2026_07_23: {
          n_eligible_clean: report.price_timing_check_post_2026_07_23.n_eligible_clean,
          verdict: report.price_timing_check_post_2026_07_23.verdict,
          exclusions_by_reason: report.price_timing_check_post_2026_07_23.exclusions_by_reason,
          counts_on_eligible_clean:
            report.price_timing_check_post_2026_07_23.counts_on_eligible_clean,
        },
        stale_snapshot_rule: report.stale_snapshot_rule,
        input_snapshot_counts: inputSnapshot.counts,
      },
      null,
      2,
    ),
  );
}

main();
