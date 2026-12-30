import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildInputSnapshot } from './lib/input-snapshot.ts';

const TRIAL_ID = 'TRIAL-0013';
const PRIOR_TRIAL_ID = 'TRIAL-0012';
const SCHEMA_VERSION = '1.0';
const MAX_AFTER_DAYS = 30;
const SCHEMA_BREAK_DATE = '2026-07-23';
const MATCH_TOL_RS = 0.01;
const MIN_BUCKET_N = 10;

const ROOT_DIR = process.env.ENGINE_DATA_DIR?.trim() || process.cwd();
const CALENDAR_REL = 'data/calendar/corporate-actions.json';
const NOTICES_REL = 'data/derived/price-adjusted-notices.json';
const MASTER_REL = 'data/securities/master.json';
const DAILY_DIR_REL = 'data/history/daily';
const PRICES_DIR_REL = 'data/prices';
const OUTPUT_REL = 'data/derived/ex-date-first-match.json';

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
}

interface PriceAdjustedNoticesFile {
  schema_version?: string;
  generated_at?: string;
  trial_id?: string;
  matched_notice_count?: number;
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

interface PriceHitRow {
  file_date: string;
  row_date: string | null;
  prev_close: number | null;
  close: number | null;
  schema_version: string | null;
}

interface HaltRef {
  symbol: string | null;
  date: string;
  title: string | null;
  security_name: string | null;
  company_name_extracted: string | null;
}

type OffsetBucket =
  | 'BC+0'
  | 'BC+1'
  | 'BC+2'
  | 'NO_MATCH_FOUND'
  | 'NO_POST_BREAK_PRICES'
  | 'EXCLUDED_TRADING_HALT'
  | 'MISSING_ADJUSTED_PRICE'
  | 'FUTURE_BC_NO_SESSION'
  | string;

interface FirstMatchRow {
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
  bucket: OffsetBucket;
  halt_overlap: boolean;
  overlapping_halts: HaltRef[];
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
  return Math.round((Date.parse(`${laterIso}T00:00:00Z`) - Date.parse(`${earlierIso}T00:00:00Z`)) / 86_400_000);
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
    if (stripped.length >= 6 && stripped.toLowerCase() !== symbol.toLowerCase()) terms.add(stripped);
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

function round(n: number | null, digits = 6): number | null {
  if (n === null || !Number.isFinite(n)) return null;
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

function formatOffsetBucket(offset: number): string {
  return offset >= 0 ? `BC+${offset}` : `BC${offset}`;
}

function main(): void {
  if (!existsSync(NOTICES_PATH) || !existsSync(CALENDAR_PATH)) {
    throw new Error(`Missing required read-only inputs under ${ROOT_DIR}`);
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

  // Observed session calendar (no invented/interpolated dates).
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

  // Load post-2026-07-23 data/prices/*.json files strictly in ascending file_date order.
  const priceRowsBySymbol = new Map<string, PriceHitRow[]>();
  const postBreakFileDates: string[] = [];
  let priceFileCount = 0;
  if (existsSync(PRICES_DIR)) {
    const files = readdirSync(PRICES_DIR)
      .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
      .sort();
    priceFileCount = files.length;
    for (const file of files) {
      const fileDate = file.slice(0, 10);
      let doc: PriceFile;
      try {
        doc = JSON.parse(readFileSync(path.join(PRICES_DIR, file), 'utf8')) as PriceFile;
      } catch {
        continue;
      }
      const isViking = doc.schema_version === 'viking303-csv-pre-2026-07-23';
      if (fileDate > SCHEMA_BREAK_DATE) postBreakFileDates.push(fileDate);
      for (const row of Array.isArray(doc.rows) ? doc.rows : []) {
        const symRaw = row.symbol ?? row.Symbol;
        if (typeof symRaw !== 'string' || !symRaw.trim()) continue;
        const sym = symRaw.trim().toUpperCase();
        const rawRowDate = normalizeIsoDate(row.date ?? row.Date);
        const calDate = rawRowDate ?? normalizeIsoDate(doc.date) ?? fileDate;
        sessionSet.add(calDate);
        if (fileDate <= SCHEMA_BREAK_DATE || isViking) continue;
        const prevClose = toPositiveNumber(row['Prev. Close'] ?? row['Prev Close'] ?? row.prev_close);
        const close = toPositiveNumber(row.close ?? row.Close);
        let list = priceRowsBySymbol.get(sym);
        if (!list) {
          list = [];
          priceRowsBySymbol.set(sym, list);
        }
        list.push({
          file_date: fileDate,
          row_date: rawRowDate,
          prev_close: prevClose,
          close,
          schema_version: doc.schema_version ?? null,
        });
      }
    }
  }

  const sessionCalendar = [...sessionSet].sort();
  const sessionIndexMap = new Map<string, number>();
  sessionCalendar.forEach((d, idx) => sessionIndexMap.set(d, idx));

  const postBreakFileIndexMap = new Map<string, number>();
  postBreakFileDates.forEach((d, idx) => postBreakFileIndexMap.set(d, idx));

  // Index book_closure event_date and trading_halt entries.
  const bcBySymbol = new Map<string, Array<{ date: string; fiscal_year: string | null }>>();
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
    if (!list.some((x) => x.date === dt)) {
      list.push({ date: dt, fiscal_year: typeof e.fiscal_year === 'string' ? e.fiscal_year : null });
      bcBySymbol.set(sym, list);
    }
  }
  for (const list of bcBySymbol.values()) list.sort((a, b) => a.date.localeCompare(b.date));

  const bonusNotices = (noticesDoc.notices ?? []).filter(
    (n) => n.notice_kind === 'BONUS' && n.bonus_exact_within_0_01 !== null,
  );

  const matchedRows: FirstMatchRow[] = [];
  for (const n of bonusNotices) {
    const symbol = typeof n.symbol === 'string' && n.symbol.trim() ? n.symbol.trim().toUpperCase() : null;
    const noticeDate = normalizeIsoDate(n.date);
    if (!symbol || !noticeDate) continue;
    const cands = (bcBySymbol.get(symbol) ?? [])
      .map((bc) => ({ bc, days: daysBetweenIso(noticeDate, bc.date) }))
      .filter((x) => x.days >= 0 && x.days <= MAX_AFTER_DAYS)
      .sort((a, b) => a.days - b.days);
    const best = cands[0];
    if (!best) continue;

    const bcDate = best.bc.date;
    const adjPrice = typeof n.adjusted_price_rs === 'number' && Number.isFinite(n.adjusted_price_rs)
      ? n.adjusted_price_rs
      : null;

    const bcSessIdx = findFirstSessionOnOrAfter(sessionCalendar, bcDate);
    const bcAnchor = bcSessIdx < sessionCalendar.length ? sessionCalendar[bcSessIdx] : null;
    const bcFileIdx = findFirstSessionOnOrAfter(postBreakFileDates, bcDate);

    const symHalts = halts.filter((h) =>
      haltMatchesSymbol(h, symbol, buildNameTerms(symbol, masterBySymbol.get(symbol))),
    );

    if (adjPrice === null) {
      matchedRows.push({
        symbol,
        notice_date: noticeDate,
        book_closure_date: bcDate,
        days_after_notice: best.days,
        notice_bonus_pct: n.bonus_pct ?? null,
        notice_prev_close_rs: n.previous_close_rs ?? null,
        notice_adjusted_price_rs: adjPrice,
        bc_session_anchor: bcAnchor,
        first_match_file_date: null,
        first_match_row_date: null,
        first_match_prev_close: null,
        first_match_abs_diff_rs: null,
        first_match_schema_version: null,
        session_offset_from_bc: null,
        price_file_offset_from_bc: null,
        bucket: 'MISSING_ADJUSTED_PRICE',
        halt_overlap: false,
        overlapping_halts: [],
      });
      continue;
    }

    if (bcDate <= SCHEMA_BREAK_DATE) {
      const spanHalts = symHalts.filter((h) => h.date >= noticeDate && h.date <= bcDate);
      matchedRows.push({
        symbol,
        notice_date: noticeDate,
        book_closure_date: bcDate,
        days_after_notice: best.days,
        notice_bonus_pct: n.bonus_pct ?? null,
        notice_prev_close_rs: n.previous_close_rs ?? null,
        notice_adjusted_price_rs: adjPrice,
        bc_session_anchor: bcAnchor,
        first_match_file_date: null,
        first_match_row_date: null,
        first_match_prev_close: null,
        first_match_abs_diff_rs: null,
        first_match_schema_version: null,
        session_offset_from_bc: null,
        price_file_offset_from_bc: null,
        bucket: spanHalts.length > 0 ? 'EXCLUDED_TRADING_HALT' : 'NO_POST_BREAK_PRICES',
        halt_overlap: spanHalts.length > 0,
        overlapping_halts: spanHalts,
      });
      continue;
    }

    // Search all post-2026-07-23 price files on or after notice_date (ascending) for FIRST prev_close match within Rs 0.01.
    const symRows = (priceRowsBySymbol.get(symbol) ?? []).filter((r) => r.file_date >= noticeDate);
    let firstHit: PriceHitRow | null = null;
    let firstDiff: number | null = null;
    for (const r of symRows) {
      if (r.prev_close === null) continue;
      const diff = Math.abs(r.prev_close - adjPrice);
      if (diff <= MATCH_TOL_RS) {
        firstHit = r;
        firstDiff = round(diff, 4);
        break;
      }
    }

    const spanEnd = firstHit ? (firstHit.file_date > bcDate ? firstHit.file_date : bcDate) : bcDate;
    const spanHalts = symHalts.filter((h) => h.date >= noticeDate && h.date <= spanEnd);
    if (spanHalts.length > 0) {
      matchedRows.push({
        symbol,
        notice_date: noticeDate,
        book_closure_date: bcDate,
        days_after_notice: best.days,
        notice_bonus_pct: n.bonus_pct ?? null,
        notice_prev_close_rs: n.previous_close_rs ?? null,
        notice_adjusted_price_rs: adjPrice,
        bc_session_anchor: bcAnchor,
        first_match_file_date: firstHit?.file_date ?? null,
        first_match_row_date: firstHit?.row_date ?? null,
        first_match_prev_close: firstHit?.prev_close ?? null,
        first_match_abs_diff_rs: firstDiff,
        first_match_schema_version: firstHit?.schema_version ?? null,
        session_offset_from_bc: null,
        price_file_offset_from_bc: null,
        bucket: 'EXCLUDED_TRADING_HALT',
        halt_overlap: true,
        overlapping_halts: spanHalts,
      });
      continue;
    }

    if (bcAnchor === null) {
      matchedRows.push({
        symbol,
        notice_date: noticeDate,
        book_closure_date: bcDate,
        days_after_notice: best.days,
        notice_bonus_pct: n.bonus_pct ?? null,
        notice_prev_close_rs: n.previous_close_rs ?? null,
        notice_adjusted_price_rs: adjPrice,
        bc_session_anchor: null,
        first_match_file_date: firstHit?.file_date ?? null,
        first_match_row_date: firstHit?.row_date ?? null,
        first_match_prev_close: firstHit?.prev_close ?? null,
        first_match_abs_diff_rs: firstDiff,
        first_match_schema_version: firstHit?.schema_version ?? null,
        session_offset_from_bc: null,
        price_file_offset_from_bc: null,
        bucket: 'FUTURE_BC_NO_SESSION',
        halt_overlap: false,
        overlapping_halts: [],
      });
      continue;
    }

    if (!firstHit) {
      matchedRows.push({
        symbol,
        notice_date: noticeDate,
        book_closure_date: bcDate,
        days_after_notice: best.days,
        notice_bonus_pct: n.bonus_pct ?? null,
        notice_prev_close_rs: n.previous_close_rs ?? null,
        notice_adjusted_price_rs: adjPrice,
        bc_session_anchor: bcAnchor,
        first_match_file_date: null,
        first_match_row_date: null,
        first_match_prev_close: null,
        first_match_abs_diff_rs: null,
        first_match_schema_version: null,
        session_offset_from_bc: null,
        price_file_offset_from_bc: null,
        bucket: 'NO_MATCH_FOUND',
        halt_overlap: false,
        overlapping_halts: [],
      });
      continue;
    }

    const matchCalDate = firstHit.row_date ?? firstHit.file_date;
    const matchSessIdx = findFirstSessionOnOrAfter(sessionCalendar, matchCalDate);
    const matchFileIdx = postBreakFileIndexMap.get(firstHit.file_date);
    const sessOffset =
      matchSessIdx < sessionCalendar.length ? matchSessIdx - bcSessIdx : null;
    const fileOffset =
      matchFileIdx !== undefined && bcFileIdx < postBreakFileDates.length
        ? matchFileIdx - bcFileIdx
        : null;

    // Explicit BC+0, BC+1, BC+2 categories (using trading-session offset from book_closure).
    const bucket: OffsetBucket = sessOffset !== null ? formatOffsetBucket(sessOffset) : 'NO_MATCH_FOUND';

    matchedRows.push({
      symbol,
      notice_date: noticeDate,
      book_closure_date: bcDate,
      days_after_notice: best.days,
      notice_bonus_pct: n.bonus_pct ?? null,
      notice_prev_close_rs: n.previous_close_rs ?? null,
      notice_adjusted_price_rs: adjPrice,
      bc_session_anchor: bcAnchor,
      first_match_file_date: firstHit.file_date,
      first_match_row_date: firstHit.row_date,
      first_match_prev_close: firstHit.prev_close,
      first_match_abs_diff_rs: firstDiff,
      first_match_schema_version: firstHit.schema_version,
      session_offset_from_bc: sessOffset,
      price_file_offset_from_bc: fileOffset,
      bucket,
      halt_overlap: false,
      overlapping_halts: [],
    });
  }

  // Full bucket histogram (always include BC+0, BC+1, BC+2 explicitly).
  const fullHistogram: Record<string, number> = {
    'BC+0': 0,
    'BC+1': 0,
    'BC+2': 0,
  };
  const fileOffsetHistogram: Record<string, number> = {
    'BC+0': 0,
    'BC+1': 0,
    'BC+2': 0,
  };
  const numericOffsetHistogram: Record<string, number> = {
    'BC+0': 0,
    'BC+1': 0,
    'BC+2': 0,
  };
  for (const r of matchedRows) {
    fullHistogram[r.bucket] = (fullHistogram[r.bucket] ?? 0) + 1;
    if (r.session_offset_from_bc !== null) {
      numericOffsetHistogram[r.bucket] = (numericOffsetHistogram[r.bucket] ?? 0) + 1;
    }
    if (r.price_file_offset_from_bc !== null) {
      const fk = formatOffsetBucket(r.price_file_offset_from_bc);
      fileOffsetHistogram[fk] = (fileOffsetHistogram[fk] ?? 0) + 1;
    }
  }

  // Modal value across numeric session-offset matches (excluding NO_POST_BREAK_PRICES, EXCLUDED_TRADING_HALT, NO_MATCH_FOUND, FUTURE_BC_NO_SESSION).
  const numericRows = matchedRows.filter((r) => r.session_offset_from_bc !== null);
  let maxCount = 0;
  for (const c of Object.values(numericOffsetHistogram)) {
    if (c > maxCount) maxCount = c;
  }
  const modalBuckets = maxCount > 0
    ? Object.entries(numericOffsetHistogram)
        .filter(([, c]) => c === maxCount)
        .map(([k]) => k)
    : [];
  const primaryModalBucket = modalBuckets[0] ?? null;

  const bucketVerdicts: Record<string, 'INCONCLUSIVE' | 'EMPIRICAL_EVIDENCE_AVAILABLE'> = {};
  for (const [b, c] of Object.entries(fullHistogram)) {
    bucketVerdicts[b] = c < MIN_BUCKET_N ? 'INCONCLUSIVE' : 'EMPIRICAL_EVIDENCE_AVAILABLE';
  }

  // Every non-modal row among post-break non-halt matched-attempt rows (numeric non-modal + NO_MATCH_FOUND + FUTURE_BC_NO_SESSION).
  const nonModalRows = matchedRows.filter(
    (r) =>
      r.bucket !== primaryModalBucket &&
      r.bucket !== 'NO_POST_BREAK_PRICES' &&
      r.bucket !== 'EXCLUDED_TRADING_HALT',
  );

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
    tolerance_rs: MATCH_TOL_RS,
    min_bucket_n_threshold: MIN_BUCKET_N,
    input_snapshot: inputSnapshot,
    summary: {
      n_matched_bonus_notices_total: matchedRows.length,
      n_post_break_non_halt_evaluated: matchedRows.filter(
        (r) => r.bucket !== 'NO_POST_BREAK_PRICES' && r.bucket !== 'EXCLUDED_TRADING_HALT',
      ).length,
      n_with_first_match_found: numericRows.length,
      modal_bucket: primaryModalBucket,
      modal_count: maxCount,
      tied_modal_buckets: modalBuckets,
      full_histogram_session_offset: fullHistogram,
      numeric_histogram_session_offset: numericOffsetHistogram,
      file_offset_histogram: fileOffsetHistogram,
      bucket_verdicts: bucketVerdicts,
    },
    non_modal_rows: nonModalRows,
    rows: matchedRows,
  };

  mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  writeFileSync(OUTPUT_PATH, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  console.log(JSON.stringify({
    output_file: OUTPUT_REL,
    trial_id: TRIAL_ID,
    daily_history_file_count: dailyHistoryFileCount,
    price_file_count: priceFileCount,
    post_break_price_file_count: postBreakFileDates.length,
    summary: report.summary,
    non_modal_row_count: nonModalRows.length,
    non_modal_rows: nonModalRows,
  }, null, 2));
}

main();
