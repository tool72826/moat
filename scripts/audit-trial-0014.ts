import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildInputSnapshot } from './lib/input-snapshot.ts';

const TRIAL_ID = 'TRIAL-0014';
const PRIOR_TRIAL_ID = 'TRIAL-0013';
const SCHEMA_VERSION = '1.0';
const MAX_AFTER_DAYS = 30;
const SCHEMA_BREAK_DATE = '2026-07-23';
const MATCH_TOL_RS = 0.01;
const MIN_BUCKET_N = 10;

const TARGET_WEEKEND_FILES = [
  { file_date: '2026-12-12', symbols: ['BGWT'] },
  { file_date: '2026-12-05', symbols: ['SARBTM', 'SIKLES'] },
  { file_date: '2026-11-28', symbols: ['GILB'] },
];

const ROOT_DIR = process.env.ENGINE_DATA_DIR?.trim() || process.cwd();
const CALENDAR_REL = 'data/calendar/corporate-actions.json';
const NOTICES_REL = 'data/derived/price-adjusted-notices.json';
const MASTER_REL = 'data/securities/master.json';
const DAILY_DIR_REL = 'data/history/daily';
const PRICES_DIR_REL = 'data/prices';
const OUTPUT_REL = 'data/derived/trial-0014-audit.json';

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
  title?: string | null;
  security_name?: string | null;
  company_name_extracted?: string | null;
}

interface CalendarFile {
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

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

function normalizeIsoDate(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const m = raw.trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

function getUtcDow(isoDate: string): number {
  return new Date(`${isoDate}T00:00:00Z`).getUTCDay();
}

function getUtcDayName(isoDate: string): string {
  return DAY_NAMES[getUtcDow(isoDate)];
}

function isWeekendIso(isoDate: string | null): boolean {
  if (!isoDate) return false;
  const d = getUtcDow(isoDate);
  return d === 0 || d === 6;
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
  return Math.round(
    (Date.parse(`${laterIso}T00:00:00Z`) - Date.parse(`${earlierIso}T00:00:00Z`)) / 86_400_000,
  );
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

  // Scan ALL data/prices/*.json files for Part 1 AND load post-2026-07-23 rows for Parts 2 & 3.
  const priceRowsBySymbol = new Map<string, PriceHitRow[]>();
  const postBreakFileDates: string[] = [];
  const weekendTargetMap = new Map(TARGET_WEEKEND_FILES.map((t) => [t.file_date, t.symbols]));
  const weekendFileReports: Array<Record<string, unknown>> = [];

  let totalPriceFiles = 0;
  let totalRowsScanned = 0;
  let totalRowsWithDate = 0;
  let totalRowsMissingDate = 0;
  let totalSatRows = 0;
  let totalSunRows = 0;
  const satSunRowDateCounts = new Map<string, { day: string; row_count: number; file_dates: Set<string> }>();
  const satSunRowFiles: Array<Record<string, unknown>> = [];
  const satSunFileDatesOnly: Array<Record<string, unknown>> = [];
  const satSunBySchema = new Map<string, { files: number; rows: number }>();

  if (existsSync(PRICES_DIR)) {
    const files = readdirSync(PRICES_DIR)
      .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
      .sort();
    totalPriceFiles = files.length;

    for (const file of files) {
      const fileDate = file.slice(0, 10);
      let doc: PriceFile;
      try {
        doc = JSON.parse(readFileSync(path.join(PRICES_DIR, file), 'utf8')) as PriceFile;
      } catch {
        continue;
      }
      const docDate = normalizeIsoDate(doc.date) ?? doc.date ?? null;
      const schemaVer = doc.schema_version ?? 'UNKNOWN';
      const rows = Array.isArray(doc.rows) ? doc.rows : [];
      const isVikingPre = doc.schema_version === 'viking303-csv-pre-2026-07-23';
      if (fileDate > SCHEMA_BREAK_DATE) postBreakFileDates.push(fileDate);

      if (isWeekendIso(fileDate)) {
        satSunFileDatesOnly.push({
          file_date: fileDate,
          file_day: getUtcDayName(fileDate),
          doc_date: docDate,
          schema_version: schemaVer,
          row_count: rows.length,
        });
      }

      const distinctRowDates = new Map<string, number>();
      let fileMatchingFileDate = 0;
      let fileMismatchingFileDate = 0;
      let fileMissingRowDate = 0;
      let fileSatSunRowCount = 0;
      const fileSatSunDates = new Set<string>();
      const targetSyms = weekendTargetMap.get(fileDate);
      const targetSymRows: Array<Record<string, unknown>> = [];

      for (const row of rows) {
        totalRowsScanned += 1;
        const symRaw = row.symbol ?? row.Symbol;
        const sym = typeof symRaw === 'string' && symRaw.trim() ? symRaw.trim().toUpperCase() : null;
        const rawRowDateField = row.Date ?? row.date ?? null;
        const rawRowDate = normalizeIsoDate(rawRowDateField);

        if (rawRowDate === null) {
          totalRowsMissingDate += 1;
          fileMissingRowDate += 1;
          distinctRowDates.set('NULL', (distinctRowDates.get('NULL') ?? 0) + 1);
        } else {
          totalRowsWithDate += 1;
          distinctRowDates.set(rawRowDate, (distinctRowDates.get(rawRowDate) ?? 0) + 1);
          if (rawRowDate === fileDate) fileMatchingFileDate += 1;
          else fileMismatchingFileDate += 1;

          const dow = getUtcDow(rawRowDate);
          if (dow === 6 || dow === 0) {
            if (dow === 6) totalSatRows += 1;
            else totalSunRows += 1;
            fileSatSunRowCount += 1;
            fileSatSunDates.add(rawRowDate);
            let entry = satSunRowDateCounts.get(rawRowDate);
            if (!entry) {
              entry = { day: DAY_NAMES[dow], row_count: 0, file_dates: new Set<string>() };
              satSunRowDateCounts.set(rawRowDate, entry);
            }
            entry.row_count += 1;
            entry.file_dates.add(fileDate);
          }
        }

        if (targetSyms && sym && targetSyms.includes(sym)) {
          targetSymRows.push({
            symbol: sym,
            raw_Date_field: rawRowDateField,
            normalized_row_date: rawRowDate,
            row_date_equals_file_date: rawRowDate === fileDate,
            prev_close: toPositiveNumber(row['Prev. Close'] ?? row['Prev Close'] ?? row.prev_close),
            close: toPositiveNumber(row.close ?? row.Close),
            open: toPositiveNumber(row.open ?? row.Open),
            high: toPositiveNumber(row.high ?? row.High),
            low: toPositiveNumber(row.low ?? row.Low),
          });
        }

        if (sym) {
          const calDate = rawRowDate ?? normalizeIsoDate(doc.date) ?? fileDate;
          sessionSet.add(calDate);
          if (fileDate > SCHEMA_BREAK_DATE && !isVikingPre) {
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

      if (fileSatSunRowCount > 0) {
        satSunRowFiles.push({
          file_date: fileDate,
          file_day: getUtcDayName(fileDate),
          doc_date: docDate,
          schema_version: schemaVer,
          row_count: rows.length,
          sat_sun_row_count: fileSatSunRowCount,
          sat_sun_dates: [...fileSatSunDates].sort(),
        });
        const sc = satSunBySchema.get(schemaVer) ?? { files: 0, rows: 0 };
        sc.files += 1;
        sc.rows += fileSatSunRowCount;
        satSunBySchema.set(schemaVer, sc);
      }

      if (targetSyms) {
        const distinctObj: Record<string, number> = {};
        for (const [k, v] of [...distinctRowDates.entries()].sort()) distinctObj[k] = v;
        weekendFileReports.push({
          file_date: fileDate,
          file_day: getUtcDayName(fileDate),
          expected_match_symbols: targetSyms,
          doc_date: docDate,
          schema_version: schemaVer,
          total_rows: rows.length,
          distinct_row_dates: distinctObj,
          n_rows_date_equals_file_date: fileMatchingFileDate,
          n_rows_date_ne_file_date: fileMismatchingFileDate,
          n_rows_date_missing: fileMissingRowDate,
          all_rows_date_equals_file_date:
            rows.length > 0 && fileMatchingFileDate === rows.length,
          target_symbol_rows: targetSymRows,
        });
      }
    }
  }

  const sessionCalendar = [...sessionSet].sort();
  const postBreakFileIndexMap = new Map<string, number>();
  postBreakFileDates.forEach((d, idx) => postBreakFileIndexMap.set(d, idx));

  // Index book_closure event_date and trading_halt entries (exact TRIAL-0013 reproduction).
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

  interface Trial13Row {
    symbol: string;
    notice_date: string;
    book_closure_date: string;
    notice_bonus_pct: number | null;
    notice_prev_close_rs: number | null;
    notice_adjusted_price_rs: number | null;
    first_match_file_date: string | null;
    first_match_row_date: string | null;
    first_match_prev_close: number | null;
    first_match_abs_diff_rs: number | null;
    first_match_schema_version: string | null;
    session_offset_from_bc: number | null;
    price_file_offset_from_bc: number | null;
    bucket: string;
  }

  const trial13Matched: Trial13Row[] = [];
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

    if (adjPrice === null || bcDate <= SCHEMA_BREAK_DATE) {
      continue;
    }

    const bcSessIdx = findFirstSessionOnOrAfter(sessionCalendar, bcDate);
    const bcAnchor = bcSessIdx < sessionCalendar.length ? sessionCalendar[bcSessIdx] : null;
    const bcFileIdx = findFirstSessionOnOrAfter(postBreakFileDates, bcDate);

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

    const symHalts = halts.filter((h) =>
      haltMatchesSymbol(h, symbol, buildNameTerms(symbol, masterBySymbol.get(symbol))),
    );
    const spanEnd = firstHit ? (firstHit.file_date > bcDate ? firstHit.file_date : bcDate) : bcDate;
    const spanHalts = symHalts.filter((h) => h.date >= noticeDate && h.date <= spanEnd);
    if (spanHalts.length > 0) continue;

    if (bcAnchor === null) {
      trial13Matched.push({
        symbol,
        notice_date: noticeDate,
        book_closure_date: bcDate,
        notice_bonus_pct: n.bonus_pct ?? null,
        notice_prev_close_rs: n.previous_close_rs ?? null,
        notice_adjusted_price_rs: adjPrice,
        first_match_file_date: firstHit?.file_date ?? null,
        first_match_row_date: firstHit?.row_date ?? null,
        first_match_prev_close: firstHit?.prev_close ?? null,
        first_match_abs_diff_rs: firstDiff,
        first_match_schema_version: firstHit?.schema_version ?? null,
        session_offset_from_bc: null,
        price_file_offset_from_bc: null,
        bucket: 'FUTURE_BC_NO_SESSION',
      });
      continue;
    }

    if (!firstHit) {
      trial13Matched.push({
        symbol,
        notice_date: noticeDate,
        book_closure_date: bcDate,
        notice_bonus_pct: n.bonus_pct ?? null,
        notice_prev_close_rs: n.previous_close_rs ?? null,
        notice_adjusted_price_rs: adjPrice,
        first_match_file_date: null,
        first_match_row_date: null,
        first_match_prev_close: null,
        first_match_abs_diff_rs: null,
        first_match_schema_version: null,
        session_offset_from_bc: null,
        price_file_offset_from_bc: null,
        bucket: 'NO_MATCH_FOUND',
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

    trial13Matched.push({
      symbol,
      notice_date: noticeDate,
      book_closure_date: bcDate,
      notice_bonus_pct: n.bonus_pct ?? null,
      notice_prev_close_rs: n.previous_close_rs ?? null,
      notice_adjusted_price_rs: adjPrice,
      first_match_file_date: firstHit.file_date,
      first_match_row_date: firstHit.row_date,
      first_match_prev_close: firstHit.prev_close,
      first_match_abs_diff_rs: firstDiff,
      first_match_schema_version: firstHit.schema_version,
      session_offset_from_bc: sessOffset,
      price_file_offset_from_bc: fileOffset,
      bucket: sessOffset !== null ? formatOffsetBucket(sessOffset) : 'NO_MATCH_FOUND',
    });
  }

  // PART 2: Drop the book_closure join for the 9 NO_MATCH_FOUND rows.
  // Search ALL post-2026-07-23 price files dated strictly AFTER notice_date (also check == notice_date separately).
  const noMatchRows = trial13Matched.filter((r) => r.bucket === 'NO_MATCH_FOUND');
  const part2Results = noMatchRows.map((nm) => {
    const adjPrice = nm.notice_adjusted_price_rs!;
    const allSymRows = priceRowsBySymbol.get(nm.symbol) ?? [];
    const sameDayHits = allSymRows.filter(
      (r) =>
        r.file_date === nm.notice_date &&
        r.prev_close !== null &&
        Math.abs(r.prev_close - adjPrice) <= MATCH_TOL_RS,
    );
    const afterRows = allSymRows.filter((r) => r.file_date > nm.notice_date);
    const afterHits = afterRows.filter(
      (r) => r.prev_close !== null && Math.abs(r.prev_close - adjPrice) <= MATCH_TOL_RS,
    );
    const beforeHits = allSymRows.filter(
      (r) =>
        r.file_date < nm.notice_date &&
        r.prev_close !== null &&
        Math.abs(r.prev_close - adjPrice) <= MATCH_TOL_RS,
    );

    const firstHit = afterHits[0] ?? null;
    const noticeSessIdx = findFirstSessionOnOrAfter(sessionCalendar, nm.notice_date);
    const noticeFileIdx = findFirstSessionOnOrAfter(postBreakFileDates, nm.notice_date);

    let calDaysFromNotice: number | null = null;
    let sessOffsetFromNotice: number | null = null;
    let fileOffsetFromNotice: number | null = null;
    if (firstHit) {
      calDaysFromNotice = daysBetweenIso(nm.notice_date, firstHit.file_date);
      const matchCalDate = firstHit.row_date ?? firstHit.file_date;
      const matchSessIdx = findFirstSessionOnOrAfter(sessionCalendar, matchCalDate);
      if (noticeSessIdx < sessionCalendar.length && matchSessIdx < sessionCalendar.length) {
        sessOffsetFromNotice = matchSessIdx - noticeSessIdx;
      }
      const matchFileIdx = postBreakFileIndexMap.get(firstHit.file_date);
      if (matchFileIdx !== undefined && noticeFileIdx < postBreakFileDates.length) {
        fileOffsetFromNotice = matchFileIdx - noticeFileIdx;
      }
    }

    const lastRow = afterRows[afterRows.length - 1] ?? allSymRows[allSymRows.length - 1] ?? null;
    const firstAfterRow = afterRows[0] ?? null;

    // Also provide nearest prev_close distance after notice_date for diagnostic transparency.
    let closestAfter: { file_date: string; row_date: string | null; prev_close: number; diff_rs: number } | null = null;
    for (const r of afterRows) {
      if (r.prev_close === null) continue;
      const diff = Math.abs(r.prev_close - adjPrice);
      if (closestAfter === null || diff < closestAfter.diff_rs) {
        closestAfter = {
          file_date: r.file_date,
          row_date: r.row_date,
          prev_close: r.prev_close,
          diff_rs: round(diff, 4)!,
        };
      }
    }

    return {
      symbol: nm.symbol,
      notice_date: nm.notice_date,
      notice_day: getUtcDayName(nm.notice_date),
      trial_0013_joined_bc_date: nm.book_closure_date,
      notice_bonus_pct: nm.notice_bonus_pct,
      notice_prev_close_rs: nm.notice_prev_close_rs,
      notice_adjusted_price_rs: adjPrice,
      n_price_files_after_notice_for_symbol: afterRows.length,
      first_price_file_after_notice: firstAfterRow?.file_date ?? null,
      last_price_file_for_symbol: lastRow?.file_date ?? null,
      last_prev_close_for_symbol: lastRow?.prev_close ?? null,
      same_day_notice_hits_count: sameDayHits.length,
      before_notice_hits_count: beforeHits.length,
      after_notice_hits_count: afterHits.length,
      first_match_file_date: firstHit?.file_date ?? null,
      first_match_file_day: firstHit ? getUtcDayName(firstHit.file_date) : null,
      first_match_row_date: firstHit?.row_date ?? null,
      first_match_row_day: firstHit?.row_date ? getUtcDayName(firstHit.row_date) : null,
      first_match_prev_close: firstHit?.prev_close ?? null,
      first_match_abs_diff_rs: firstHit ? round(Math.abs(firstHit.prev_close! - adjPrice), 4) : null,
      first_match_schema_version: firstHit?.schema_version ?? null,
      calendar_days_from_notice: calDaysFromNotice,
      session_offset_from_notice: sessOffsetFromNotice,
      file_offset_from_notice: fileOffsetFromNotice,
      is_match_weekend_file_date: firstHit ? isWeekendIso(firstHit.file_date) : false,
      is_match_weekend_row_date: firstHit ? isWeekendIso(firstHit.row_date) : false,
      closest_after_notice_prev_close: closestAfter,
    };
  });

  // PART 3: Re-report BC+0 / BC+1 split EXCLUDING weekend-file matches.
  const numericMatches = trial13Matched.filter((r) => r.session_offset_from_bc !== null);
  const fullNumericHist: Record<string, number> = { 'BC+0': 0, 'BC+1': 0, 'BC+2': 0 };
  const exclWeekendFileHist: Record<string, number> = { 'BC+0': 0, 'BC+1': 0, 'BC+2': 0 };
  const exclWeekendFileOffsetHist: Record<string, number> = { 'BC+0': 0, 'BC+1': 0, 'BC+2': 0 };
  const excludedWeekendMatches: Array<Record<string, unknown>> = [];
  let rowDateWeekendDiffersCount = 0;

  for (const r of numericMatches) {
    fullNumericHist[r.bucket] = (fullNumericHist[r.bucket] ?? 0) + 1;
    const fileWeekend = isWeekendIso(r.first_match_file_date);
    const rowWeekend = isWeekendIso(r.first_match_row_date);
    if (fileWeekend !== rowWeekend) rowDateWeekendDiffersCount += 1;

    if (fileWeekend) {
      excludedWeekendMatches.push({
        symbol: r.symbol,
        notice_date: r.notice_date,
        book_closure_date: r.book_closure_date,
        first_match_file_date: r.first_match_file_date,
        first_match_file_day: r.first_match_file_date ? getUtcDayName(r.first_match_file_date) : null,
        first_match_row_date: r.first_match_row_date,
        first_match_row_day: r.first_match_row_date ? getUtcDayName(r.first_match_row_date) : null,
        bucket: r.bucket,
        session_offset_from_bc: r.session_offset_from_bc,
        price_file_offset_from_bc: r.price_file_offset_from_bc,
        schema_version: r.first_match_schema_version,
      });
    } else {
      exclWeekendFileHist[r.bucket] = (exclWeekendFileHist[r.bucket] ?? 0) + 1;
      if (r.price_file_offset_from_bc !== null) {
        const fk = formatOffsetBucket(r.price_file_offset_from_bc);
        exclWeekendFileOffsetHist[fk] = (exclWeekendFileOffsetHist[fk] ?? 0) + 1;
      }
    }
  }

  const bc0Excl = exclWeekendFileHist['BC+0'] ?? 0;
  const bc1Excl = exclWeekendFileHist['BC+1'] ?? 0;
  const splitVerdict =
    bc0Excl >= MIN_BUCKET_N && bc1Excl >= MIN_BUCKET_N
      ? 'SPLIT_UNRESOLVED'
      : 'INCONCLUSIVE';

  const inputSnapshot = buildInputSnapshot({
    rootDir: ROOT_DIR,
    inputPaths: [NOTICES_REL, CALENDAR_REL, MASTER_REL, DAILY_DIR_REL, PRICES_DIR_REL],
    countsOverride: {
      calendar_entry_count: entries.length,
      price_file_count: totalPriceFiles,
      matched_notice_count:
        typeof noticesDoc.matched_notice_count === 'number'
          ? noticesDoc.matched_notice_count
          : null,
    },
  });

  const satSunRowDateList = [...satSunRowDateCounts.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, info]) => ({
      row_date: date,
      day: info.day,
      row_count: info.row_count,
      file_dates: [...info.file_dates].sort(),
    }));

  const bySchemaObj: Record<string, { files: number; rows: number }> = {};
  for (const [k, v] of [...satSunBySchema.entries()].sort()) bySchemaObj[k] = v;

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
    input_snapshot: inputSnapshot,
    part1_weekend_audit: {
      target_weekend_files: weekendFileReports,
      all_prices_scan: {
        total_price_files: totalPriceFiles,
        total_rows_scanned: totalRowsScanned,
        total_rows_with_date: totalRowsWithDate,
        total_rows_missing_date: totalRowsMissingDate,
        n_distinct_sat_sun_row_dates: satSunRowDateList.length,
        n_files_with_any_sat_sun_row_date: satSunRowFiles.length,
        n_files_with_sat_sun_file_date: satSunFileDatesOnly.length,
        total_sat_row_occurrences: totalSatRows,
        total_sun_row_occurrences: totalSunRows,
        total_sat_sun_row_occurrences: totalSatRows + totalSunRows,
        sat_sun_by_schema_version: bySchemaObj,
        sat_sun_row_dates: satSunRowDateList,
        files_with_any_sat_sun_row_date: satSunRowFiles,
        files_with_sat_sun_file_date: satSunFileDatesOnly,
      },
      note: 'Counts reported verbatim without inferring mechanism.',
    },
    part2_no_match_found_without_bc_join: {
      n_no_match_rows_from_trial_0013: noMatchRows.length,
      n_matched_after_notice_no_bc_join: part2Results.filter((r) => r.first_match_file_date !== null).length,
      n_matched_on_weekend_after_notice: part2Results.filter((r) => r.is_match_weekend_file_date || r.is_match_weekend_row_date).length,
      n_matched_same_day_as_notice: part2Results.filter((r) => r.same_day_notice_hits_count > 0).length,
      n_matched_before_notice: part2Results.filter((r) => r.before_notice_hits_count > 0).length,
      rows: part2Results,
    },
    part3_bc_split_excluding_weekend_files: {
      n_trial_0013_numeric_matches_total: numericMatches.length,
      n_excluded_weekend_file_matches: excludedWeekendMatches.length,
      n_rows_where_file_weekend_differs_from_row_weekend: rowDateWeekendDiffersCount,
      n_remaining_matches: numericMatches.length - excludedWeekendMatches.length,
      trial_0013_full_session_offset_histogram: fullNumericHist,
      excl_weekend_session_offset_histogram: exclWeekendFileHist,
      excl_weekend_file_offset_histogram: exclWeekendFileOffsetHist,
      bc0_count_excl_weekend: bc0Excl,
      bc1_count_excl_weekend: bc1Excl,
      min_bucket_n_threshold: MIN_BUCKET_N,
      verdict: splitVerdict,
      rule_written_to_config: false,
      excluded_matches: excludedWeekendMatches,
    },
  };

  mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  writeFileSync(OUTPUT_PATH, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  console.log(JSON.stringify({
    output_file: OUTPUT_REL,
    trial_id: TRIAL_ID,
    daily_history_file_count: dailyHistoryFileCount,
    total_price_files: totalPriceFiles,
    part1_target_files: weekendFileReports,
    part1_all_prices_summary: {
      total_price_files: totalPriceFiles,
      total_rows_scanned: totalRowsScanned,
      total_rows_with_date: totalRowsWithDate,
      total_rows_missing_date: totalRowsMissingDate,
      n_distinct_sat_sun_row_dates: satSunRowDateList.length,
      n_files_with_any_sat_sun_row_date: satSunRowFiles.length,
      n_files_with_sat_sun_file_date: satSunFileDatesOnly.length,
      total_sat_row_occurrences: totalSatRows,
      total_sun_row_occurrences: totalSunRows,
      total_sat_sun_row_occurrences: totalSatRows + totalSunRows,
      sat_sun_by_schema_version: bySchemaObj,
      sat_sun_row_dates: satSunRowDateList,
      files_with_sat_sun_file_date: satSunFileDatesOnly,
    },
    part2_summary: report.part2_no_match_found_without_bc_join,
    part3_summary: report.part3_bc_split_excluding_weekend_files,
  }, null, 2));
}

main();
