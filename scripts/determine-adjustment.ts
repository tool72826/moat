import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const VWAP_START = '2025-03-20';
const VWAP_END = '2025-09-23';
const SCHEMA_BREAK_DATE = '2026-07-23';
const SCAN_HALF_WIDTH = 10;
const MIN_CLASS_SAMPLE_SIZE = 10;

const DAILY_DIR = path.join('data', 'history', 'daily');
const PRICES_DIR = path.join('data', 'prices');
const CALENDAR_PATH = path.join('data', 'calendar', 'corporate-actions.json');
const MASTER_PATH = path.join('data', 'securities', 'master.json');
const OUTPUT_PATH = path.join('data', 'derived', 'adjustment-determination.json');

type EventClass = 'CASH_ONLY' | 'BONUS_ONLY' | 'RIGHTS_ONLY' | 'COMBINED';

interface MasterSecurity {
  symbol?: string;
  name?: string | null;
  face_value?: number | string | null;
  faceValue?: number | string | null;
  par_value?: number | string | null;
  parValue?: number | string | null;
}

interface MasterFile {
  securities?: MasterSecurity[];
}

interface DailyBar {
  date?: string | null;
  close?: number | string | null;
  volume?: number | string | null;
}

interface DailyHistoryFile {
  symbol?: string;
  bars?: DailyBar[];
}

interface PriceFile {
  date?: string;
  schema_version?: string;
  rows?: Array<Record<string, unknown>>;
}

interface CalendarEntry {
  symbol?: string | null;
  event_type?: string | null;
  date?: string | null;
  date_basis?: string | null;
  announced_at?: string | null;
  fiscal_year?: string | null;
  bonus_pct?: number | string | null;
  cash_pct?: number | string | null;
  total_pct?: number | string | null;
  right_share_ratio?: string | null;
  title?: string | null;
  security_name?: string | null;
  company_name_extracted?: string | null;
  source_url?: string | null;
}

interface CalendarFile {
  updated_at?: string;
  entry_count?: number;
  entries?: CalendarEntry[];
}

interface RatioStep {
  offset: number;
  date: string | null;
  prev_date: string | null;
  close_prev: number | null;
  close: number | null;
  ratio: number | null;
  log_return: number | null;
}

interface ParsedRightsRatio {
  raw_string: string;
  parsed_existing: number | null;
  parsed_new: number | null;
  parsed_R: number | null;
  assumed_direction: string;
  parse_ok: boolean;
}

interface HaltRef {
  symbol: string | null;
  date: string;
  title: string | null;
  security_name: string | null;
  company_name_extracted: string | null;
}

interface CandidateEvent {
  event_class: EventClass;
  symbol: string;
  fiscal_year: string | null;
  book_closure_date: string;
  announcement_date: string | null;
  bonus_pct: number | null;
  cash_pct: number | null;
  right_share_ratio_raw: string | null;
  rights_parsed: ParsedRightsRatio | null;
  face_value: number | null;
  face_value_source: string;
  calendar_source_url: string | null;
}

interface ExclusionFlags {
  outside_price_calendar: boolean;
  window_spans_vwap: boolean;
  window_spans_schema_break: boolean;
  trading_halt_overlaps_window: boolean;
  fewer_than_2_recorded_sessions: boolean;
  all_ratios_null_close: boolean;
  unparseable_rights_ratio: boolean;
}

interface EvaluatedEvent {
  event_class: EventClass;
  symbol: string;
  fiscal_year: string | null;
  book_closure_date: string;
  bc_anchor_date: string | null;
  bc_anchor_exact: boolean;
  announcement_date: string | null;
  window_start: string | null;
  window_end: string | null;
  recorded_sessions_in_window: number;
  valid_ratio_steps: number;
  null_close_steps_in_window: number;
  bonus_pct: number | null;
  cash_pct: number | null;
  tax_cover_ratio: number | null;
  is_tax_cover: boolean;
  suspected_hidden_bonus: boolean;
  is_round_declared_cash: boolean;
  is_clean_cash_only: boolean;
  combined_subtype: 'tax_cover_combined' | 'genuine_cash_combined' | null;
  face_value: number | null;
  face_value_source: string;
  cash_per_share: number | null;
  rights_parsed: ParsedRightsRatio | null;
  overlapping_halts: HaltRef[];
  exclusion_flags: ExclusionFlags;
  excluded: boolean;
  primary_exclusion_reason: string | null;
  max_drop_offset: number | null;
  max_drop_ratio: number | null;
  max_drop_close_prev: number | null;
  max_drop_close: number | null;
  max_abs_log_move_offset: number | null;
  offset_0_ratio: number | null;
  offset_0_close_prev: number | null;
  offset_0_close: number | null;
  // Class-specific diagnostics
  expected_bonus_ratio: number | null;
  cash_yield_at_max_drop_pct: number | null;
  cash_form_a_err_at_max_drop: number | null;
  cash_form_b_err_at_max_drop: number | null;
  cash_form_a_err_at_k0: number | null;
  cash_form_b_err_at_k0: number | null;
  implied_sub_at_max_drop: number | null;
  implied_sub_at_k0: number | null;
  combined_form_a_bonus_only_err_at_max_drop: number | null;
  combined_form_a_bonus_only_err_at_k0: number | null;
  combined_form_b_div_then_sub_err_at_max_drop: number | null;
  combined_form_b_sub_then_div_err_at_max_drop: number | null;
  combined_form_b_div_then_sub_err_at_k0: number | null;
  combined_form_b_sub_then_div_err_at_k0: number | null;
  ratio_path: RatioStep[];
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

function normalizeIsoDate(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const m = raw.trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

function normalizeFiscalYear(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.replace(/\s+/g, '').trim();
  return s ? s : null;
}

function round(n: number | null, digits = 6): number | null {
  if (n === null || !Number.isFinite(n)) return null;
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((acc, v) => acc + v, 0) / values.length;
}

function quantile(values: number[], q: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function summarize(values: number[], digits = 6): {
  n: number;
  min: number | null;
  p25: number | null;
  median: number | null;
  mean: number | null;
  p75: number | null;
  max: number | null;
  mae: number | null;
  rmse: number | null;
} {
  if (values.length === 0) {
    return { n: 0, min: null, p25: null, median: null, mean: null, p75: null, max: null, mae: null, rmse: null };
  }
  const absVals = values.map((v) => Math.abs(v));
  const sqMean = mean(values.map((v) => v * v));
  return {
    n: values.length,
    min: round(Math.min(...values), digits),
    p25: round(quantile(values, 0.25), digits),
    median: round(quantile(values, 0.5), digits),
    mean: round(mean(values), digits),
    p75: round(quantile(values, 0.75), digits),
    max: round(Math.max(...values), digits),
    mae: round(mean(absVals), digits),
    rmse: sqMean === null ? null : round(Math.sqrt(sqMean), digits),
  };
}

function parseRightShareRatio(raw: string | null | undefined): ParsedRightsRatio {
  const rawStr = typeof raw === 'string' ? raw.trim() : '';
  const assumedDirection = 'existing:new (R = new_shares / existing_shares)';
  if (!rawStr) {
    return { raw_string: '', parsed_existing: null, parsed_new: null, parsed_R: null, assumed_direction: assumedDirection, parse_ok: false };
  }
  const m = rawStr.match(/^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)$/);
  if (!m) {
    return { raw_string: rawStr, parsed_existing: null, parsed_new: null, parsed_R: null, assumed_direction: assumedDirection, parse_ok: false };
  }
  const existing = Number(m[1]);
  const newShares = Number(m[2]);
  if (!Number.isFinite(existing) || !Number.isFinite(newShares) || existing <= 0 || newShares <= 0) {
    return { raw_string: rawStr, parsed_existing: null, parsed_new: null, parsed_R: null, assumed_direction: assumedDirection, parse_ok: false };
  }
  return {
    raw_string: rawStr,
    parsed_existing: existing,
    parsed_new: newShares,
    parsed_R: round(newShares / existing, 8),
    assumed_direction: assumedDirection,
    parse_ok: true,
  };
}

function classifyTaxCover(bonusPct: number | null, cashPct: number | null): {
  tax_cover_ratio: number | null;
  is_tax_cover: boolean;
  suspected_hidden_bonus: boolean;
  is_round_declared_cash: boolean;
  is_clean_cash_only: boolean;
} {
  const b = bonusPct ?? 0;
  const c = cashPct ?? 0;
  const taxCoverRatio = b > 0 && c >= 0 ? round((c * 19) / b, 6) : null;
  const isTaxCover = b > 0 && c > 0 && Math.abs(c - b / 19) < 0.002;
  const c19 = c * 19;
  const nearestInt = Math.round(c19);
  const suspectedHiddenBonus =
    b === 0 && c > 0 && nearestInt >= 1 && Math.abs(c19 - nearestInt) <= 0.01;
  const isRoundDeclaredCash = c > 0 && Math.abs(c * 10 - Math.round(c * 10)) < 1e-6;
  const isCleanCashOnly =
    b === 0 && c > 0 && !isTaxCover && !suspectedHiddenBonus && isRoundDeclaredCash;
  return {
    tax_cover_ratio: taxCoverRatio,
    is_tax_cover: isTaxCover,
    suspected_hidden_bonus: suspectedHiddenBonus,
    is_round_declared_cash: isRoundDeclaredCash,
    is_clean_cash_only: isCleanCashOnly,
  };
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
  const fields = [halt.title, halt.security_name, halt.company_name_extracted];
  for (const f of fields) {
    if (!f) continue;
    if (symRegex.test(f)) return true;
    const norm = f.replace(/\s+/g, ' ').trim().toLowerCase();
    for (const t of nameTerms) {
      if (norm.includes(t.toLowerCase())) return true;
    }
  }
  return false;
}

function loadMaster(): Map<string, MasterSecurity> {
  const map = new Map<string, MasterSecurity>();
  if (!existsSync(MASTER_PATH)) return map;
  const doc = JSON.parse(readFileSync(MASTER_PATH, 'utf8')) as MasterFile;
  for (const sec of doc.securities ?? []) {
    const sym = typeof sec.symbol === 'string' ? sec.symbol.trim().toUpperCase() : '';
    if (sym) map.set(sym, sec);
  }
  return map;
}

function extractFaceValue(master: MasterSecurity | undefined): { value: number | null; source: string } {
  if (!master) return { value: null, source: 'missing_master_record' };
  const candidate = master.face_value ?? master.faceValue ?? master.par_value ?? master.parValue;
  const n = toPositiveNumber(candidate);
  if (n !== null) return { value: n, source: 'master.json' };
  return { value: null, source: 'not_present_in_master_json' };
}

interface LoadedBars {
  sessionCalendar: string[];
  // symbol -> date -> close (null if source has no close; NEVER aliased to LTP)
  closeBySymbolDate: Map<string, Map<string, number | null>>;
  // symbol -> set of recorded dates (even if close is null)
  recordedDatesBySymbol: Map<string, Set<string>>;
  dailyHistoryAvailable: boolean;
  dailyHistoryFileCount: number;
  pricesDirAvailable: boolean;
  pricesFileCount: number;
  sourceNullCloseCount: number;
  sourceNonNullCloseCount: number;
  sourceVikingPreSchemaCount: number;
}

function loadPriceData(): LoadedBars {
  const sessionSet = new Set<string>();
  const closeBySymbolDate = new Map<string, Map<string, number | null>>();
  const recordedDatesBySymbol = new Map<string, Set<string>>();

  let dailyHistoryAvailable = false;
  let dailyHistoryFileCount = 0;
  let pricesDirAvailable = false;
  let pricesFileCount = 0;
  let sourceNullCloseCount = 0;
  let sourceNonNullCloseCount = 0;
  let sourceVikingPreSchemaCount = 0;

  const record = (symbol: string, date: string, close: number | null, overwriteExisting: boolean): void => {
    sessionSet.add(date);
    let recDates = recordedDatesBySymbol.get(symbol);
    if (!recDates) {
      recDates = new Set<string>();
      recordedDatesBySymbol.set(symbol, recDates);
    }
    recDates.add(date);

    let symMap = closeBySymbolDate.get(symbol);
    if (!symMap) {
      symMap = new Map<string, number | null>();
      closeBySymbolDate.set(symbol, symMap);
    }
    if (!symMap.has(date) || overwriteExisting || (symMap.get(date) === null && close !== null)) {
      symMap.set(date, close);
    }
  };

  // 1) Primary source: data/history/daily/*.json (UNADJUSTED 5Y daily OHLCV)
  if (existsSync(DAILY_DIR)) {
    const files = readdirSync(DAILY_DIR)
      .filter((f) => f.endsWith('.json'))
      .sort();
    dailyHistoryAvailable = files.length > 0;
    dailyHistoryFileCount = files.length;
    for (const file of files) {
      let doc: DailyHistoryFile;
      try {
        doc = JSON.parse(readFileSync(path.join(DAILY_DIR, file), 'utf8')) as DailyHistoryFile;
      } catch {
        continue;
      }
      const sym = (typeof doc.symbol === 'string' && doc.symbol.trim()
        ? doc.symbol.trim()
        : file.replace(/\.json$/, '')
      ).toUpperCase();
      for (const bar of Array.isArray(doc.bars) ? doc.bars : []) {
        const d = normalizeIsoDate(bar?.date);
        if (!d) continue;
        // Strictly use close; NEVER alias LTP or open/high/low.
        const close = toPositiveNumber(bar?.close);
        if (close === null) sourceNullCloseCount++;
        else sourceNonNullCloseCount++;
        record(sym, d, close, true);
      }
    }
  }

  // 2) Secondary/supplemental source: data/prices/*.json
  // Keep close strictly NULL when source lacks Close (e.g. viking303 CSV has LTP only, ShareHub live v1 has close: null).
  if (existsSync(PRICES_DIR)) {
    const files = readdirSync(PRICES_DIR)
      .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
      .sort();
    pricesDirAvailable = files.length > 0;
    pricesFileCount = files.length;
    for (const file of files) {
      const fileDate = file.slice(0, 10);
      let doc: PriceFile;
      try {
        doc = JSON.parse(readFileSync(path.join(PRICES_DIR, file), 'utf8')) as PriceFile;
      } catch {
        continue;
      }
      const isViking = doc.schema_version === 'viking303-csv-pre-2026-07-23';
      if (isViking) sourceVikingPreSchemaCount++;
      const rows = Array.isArray(doc.rows) ? doc.rows : [];
      for (const row of rows) {
        const symRaw = row.symbol ?? row.Symbol;
        if (typeof symRaw !== 'string' || !symRaw.trim()) continue;
        const sym = symRaw.trim().toUpperCase();
        const d = normalizeIsoDate(row.date ?? row.Date ?? doc.date ?? fileDate) ?? fileDate;
        const close = isViking ? null : toPositiveNumber(row.close ?? row.Close);
        if (close === null) sourceNullCloseCount++;
        else sourceNonNullCloseCount++;
        record(sym, d, close, false);
      }
    }
  }

  return {
    sessionCalendar: [...sessionSet].sort(),
    closeBySymbolDate,
    recordedDatesBySymbol,
    dailyHistoryAvailable,
    dailyHistoryFileCount,
    pricesDirAvailable,
    pricesFileCount,
    sourceNullCloseCount,
    sourceNonNullCloseCount,
    sourceVikingPreSchemaCount,
  };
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

function buildOffsetHistogram(events: EvaluatedEvent[], field: 'max_drop_offset' | 'max_abs_log_move_offset'): {
  histogram: Record<string, number>;
  modal_offset_k: number | null;
  modal_count: number;
  tied_modal_offsets: number[];
} {
  const counts = new Map<number, number>();
  for (let k = -SCAN_HALF_WIDTH; k <= SCAN_HALF_WIDTH; k++) counts.set(k, 0);
  for (const ev of events) {
    const v = ev[field];
    if (typeof v === 'number') counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  const histogram: Record<string, number> = {};
  let maxCount = 0;
  for (let k = -SCAN_HALF_WIDTH; k <= SCAN_HALF_WIDTH; k++) {
    const c = counts.get(k) ?? 0;
    histogram[String(k)] = c;
    if (c > maxCount) maxCount = c;
  }
  if (maxCount === 0) {
    return { histogram, modal_offset_k: null, modal_count: 0, tied_modal_offsets: [] };
  }
  const tied: number[] = [];
  for (let k = -SCAN_HALF_WIDTH; k <= SCAN_HALF_WIDTH; k++) {
    if ((counts.get(k) ?? 0) === maxCount) tied.push(k);
  }
  return {
    histogram,
    modal_offset_k: tied.length === 1 ? tied[0] : tied[0],
    modal_count: maxCount,
    tied_modal_offsets: tied,
  };
}

function aggregateRatioPath(events: EvaluatedEvent[]): Array<{
  offset: number;
  n: number;
  mean_ratio: number | null;
  median_ratio: number | null;
  min_ratio: number | null;
  max_ratio: number | null;
}> {
  const out = [];
  for (let k = -SCAN_HALF_WIDTH; k <= SCAN_HALF_WIDTH; k++) {
    const vals: number[] = [];
    for (const ev of events) {
      const step = ev.ratio_path.find((s) => s.offset === k);
      if (step && step.ratio !== null && Number.isFinite(step.ratio)) {
        vals.push(step.ratio);
      }
    }
    out.push({
      offset: k,
      n: vals.length,
      mean_ratio: round(mean(vals), 6),
      median_ratio: round(quantile(vals, 0.5), 6),
      min_ratio: vals.length > 0 ? round(Math.min(...vals), 6) : null,
      max_ratio: vals.length > 0 ? round(Math.max(...vals), 6) : null,
    });
  }
  return out;
}

function countExclusions(events: EvaluatedEvent[]): {
  total_candidates: number;
  included_count: number;
  excluded_count: number;
  by_primary_reason: Record<string, number>;
  by_flag_non_exclusive: Record<string, number>;
  total_null_close_steps_across_windows: number;
} {
  const byPrimary: Record<string, number> = {};
  const byFlag: Record<string, number> = {
    outside_price_calendar: 0,
    window_spans_vwap_2025_03_20_to_2025_09_23: 0,
    window_spans_schema_break_2026_07_23: 0,
    trading_halt_overlaps_window: 0,
    fewer_than_2_recorded_sessions_in_window: 0,
    all_ratios_null_close: 0,
    unparseable_rights_ratio: 0,
  };
  let included = 0;
  let totalNullCloseSteps = 0;
  for (const ev of events) {
    totalNullCloseSteps += ev.null_close_steps_in_window;
    if (!ev.excluded) included++;
    else {
      const r = ev.primary_exclusion_reason ?? 'unknown';
      byPrimary[r] = (byPrimary[r] ?? 0) + 1;
    }
    if (ev.exclusion_flags.outside_price_calendar) byFlag.outside_price_calendar++;
    if (ev.exclusion_flags.window_spans_vwap) byFlag.window_spans_vwap_2025_03_20_to_2025_09_23++;
    if (ev.exclusion_flags.window_spans_schema_break) byFlag.window_spans_schema_break_2026_07_23++;
    if (ev.exclusion_flags.trading_halt_overlaps_window) byFlag.trading_halt_overlaps_window++;
    if (ev.exclusion_flags.fewer_than_2_recorded_sessions) byFlag.fewer_than_2_recorded_sessions_in_window++;
    if (ev.exclusion_flags.all_ratios_null_close) byFlag.all_ratios_null_close++;
    if (ev.exclusion_flags.unparseable_rights_ratio) byFlag.unparseable_rights_ratio++;
  }
  return {
    total_candidates: events.length,
    included_count: included,
    excluded_count: events.length - included,
    by_primary_reason: byPrimary,
    by_flag_non_exclusive: byFlag,
    total_null_close_steps_across_windows: totalNullCloseSteps,
  };
}

function main(): void {
  const masterBySymbol = loadMaster();
  const bars = loadPriceData();
  const calendarExists = existsSync(CALENDAR_PATH);
  const calendarDoc: CalendarFile = calendarExists
    ? (JSON.parse(readFileSync(CALENDAR_PATH, 'utf8')) as CalendarFile)
    : { entries: [] };
  const entries = Array.isArray(calendarDoc.entries) ? calendarDoc.entries : [];

  // Index trading_halt events from corporate-actions.json
  const halts: HaltRef[] = [];
  for (const e of entries) {
    if (e.event_type !== 'trading_halt') continue;
    const d = normalizeIsoDate(e.date) ?? normalizeIsoDate(e.announced_at);
    if (!d) continue;
    halts.push({
      symbol: typeof e.symbol === 'string' ? e.symbol.trim().toUpperCase() : null,
      date: d,
      title: e.title ?? null,
      security_name: e.security_name ?? null,
      company_name_extracted: e.company_name_extracted ?? null,
    });
  }

  // Index dividend_announcement entries by symbol|fiscal_year
  const divAnnBySymFy = new Map<string, CalendarEntry[]>();
  for (const e of entries) {
    if (e.event_type !== 'dividend_announcement') continue;
    const sym = typeof e.symbol === 'string' ? e.symbol.trim().toUpperCase() : '';
    const fy = normalizeFiscalYear(e.fiscal_year);
    const bonus = toFiniteNumber(e.bonus_pct);
    const cash = toFiniteNumber(e.cash_pct);
    if (!sym || !fy) continue;
    if (!((bonus !== null && bonus > 0) || (cash !== null && cash > 0))) continue;
    const key = `${sym}|${fy}`;
    let list = divAnnBySymFy.get(key);
    if (!list) {
      list = [];
      divAnnBySymFy.set(key, list);
    }
    list.push(e);
  }

  // Build candidate events from book_closure (date_basis === 'event_date')
  const candidates: CandidateEvent[] = [];
  const seenCandidateKeys = new Set<string>();
  let dividendBcMatchedCount = 0;
  let dividendBcUnmatchedNoAnnouncement = 0;
  let rightsBcCount = 0;

  for (const e of entries) {
    if (e.event_type !== 'book_closure') continue;
    if (e.date_basis !== 'event_date') continue;
    const sym = typeof e.symbol === 'string' ? e.symbol.trim().toUpperCase() : '';
    const bcDate = normalizeIsoDate(e.date);
    if (!sym || !bcDate) continue;

    const fy = normalizeFiscalYear(e.fiscal_year);
    const fv = extractFaceValue(masterBySymbol.get(sym));

    // Class 3: RIGHTS_ONLY
    if (typeof e.right_share_ratio === 'string' && e.right_share_ratio.trim()) {
      const cKey = `RIGHTS_ONLY|${sym}|${bcDate}`;
      if (!seenCandidateKeys.has(cKey)) {
        seenCandidateKeys.add(cKey);
        rightsBcCount++;
        candidates.push({
          event_class: 'RIGHTS_ONLY',
          symbol: sym,
          fiscal_year: fy,
          book_closure_date: bcDate,
          announcement_date: normalizeIsoDate(e.announced_at),
          bonus_pct: null,
          cash_pct: null,
          right_share_ratio_raw: e.right_share_ratio.trim(),
          rights_parsed: parseRightShareRatio(e.right_share_ratio),
          face_value: fv.value,
          face_value_source: fv.source,
          calendar_source_url: e.source_url ?? null,
        });
      }
      continue;
    }

    // Classes 1, 2, 4: dividend_announcement with bonus_pct > 0 or cash_pct > 0 AND matching book_closure by symbol/fiscal_year
    if (!fy) {
      dividendBcUnmatchedNoAnnouncement++;
      continue;
    }
    const matchingAnns = divAnnBySymFy.get(`${sym}|${fy}`);
    if (!matchingAnns || matchingAnns.length === 0) {
      dividendBcUnmatchedNoAnnouncement++;
      continue;
    }

    const ann = matchingAnns[0];
    const bonus = toFiniteNumber(ann.bonus_pct) ?? 0;
    const cash = toFiniteNumber(ann.cash_pct) ?? 0;
    const hasBonus = bonus > 0;
    const hasCash = cash > 0;
    if (!hasBonus && !hasCash) continue;

    const eventClass: EventClass = hasBonus && hasCash
      ? 'COMBINED'
      : hasBonus
        ? 'BONUS_ONLY'
        : 'CASH_ONLY';

    const cKey = `${eventClass}|${sym}|${fy}|${bcDate}`;
    if (seenCandidateKeys.has(cKey)) continue;
    seenCandidateKeys.add(cKey);
    dividendBcMatchedCount++;

    candidates.push({
      event_class: eventClass,
      symbol: sym,
      fiscal_year: fy,
      book_closure_date: bcDate,
      announcement_date: normalizeIsoDate(ann.announced_at ?? ann.date ?? e.announced_at),
      bonus_pct: bonus,
      cash_pct: cash,
      right_share_ratio_raw: null,
      rights_parsed: null,
      face_value: fv.value,
      face_value_source: fv.source,
      calendar_source_url: e.source_url ?? null,
    });
  }

  // Evaluate each candidate across the session calendar
  const calendar = bars.sessionCalendar;
  const calMin = calendar[0] ?? null;
  const calMax = calendar[calendar.length - 1] ?? null;

  const evaluated: EvaluatedEvent[] = candidates.map((cand) => {
    const master = masterBySymbol.get(cand.symbol);
    const nameTerms = buildNameTerms(cand.symbol, master);
    const symCloseMap = bars.closeBySymbolDate.get(cand.symbol);
    const symRecDates = bars.recordedDatesBySymbol.get(cand.symbol);

    const anchorIdx = calendar.length > 0 ? findFirstSessionOnOrAfter(calendar, cand.book_closure_date) : -1;
    const outsideCalendar =
      calendar.length === 0 ||
      cand.book_closure_date < (calMin ?? '') ||
      cand.book_closure_date > (calMax ?? '') ||
      anchorIdx < 0 ||
      anchorIdx >= calendar.length;

    const bcAnchorDate = !outsideCalendar ? calendar[anchorIdx] : null;
    const bcAnchorExact = bcAnchorDate === cand.book_closure_date;

    const winLoIdx = !outsideCalendar ? Math.max(0, anchorIdx - SCAN_HALF_WIDTH) : -1;
    const winHiIdx = !outsideCalendar ? Math.min(calendar.length - 1, anchorIdx + SCAN_HALF_WIDTH) : -1;
    const windowStart = !outsideCalendar ? calendar[winLoIdx] : null;
    const windowEnd = !outsideCalendar ? calendar[winHiIdx] : null;

    const ratioPath: RatioStep[] = [];
    let recordedSessionsInWindow = 0;
    let nullCloseSteps = 0;
    let validRatioSteps = 0;

    if (!outsideCalendar) {
      for (let k = -SCAN_HALF_WIDTH; k <= SCAN_HALF_WIDTH; k++) {
        const idx = anchorIdx + k;
        const prevIdx = idx - 1;
        const date = idx >= 0 && idx < calendar.length ? calendar[idx] : null;
        const prevDate = prevIdx >= 0 && prevIdx < calendar.length ? calendar[prevIdx] : null;
        if (date && symRecDates?.has(date)) recordedSessionsInWindow++;
        const close = date ? (symCloseMap?.get(date) ?? null) : null;
        const closePrev = prevDate ? (symCloseMap?.get(prevDate) ?? null) : null;
        let ratio: number | null = null;
        let logRet: number | null = null;
        if (close !== null && closePrev !== null && close > 0 && closePrev > 0) {
          ratio = round(close / closePrev, 8);
          logRet = round(Math.log(close / closePrev), 8);
          validRatioSteps++;
        } else {
          nullCloseSteps++;
        }
        ratioPath.push({
          offset: k,
          date,
          prev_date: prevDate,
          close_prev: closePrev,
          close,
          ratio,
          log_return: logRet,
        });
      }
    }

    const windowSpansVwap =
      windowStart !== null && windowEnd !== null && windowStart <= VWAP_END && windowEnd >= VWAP_START;
    const windowSpansSchemaBreak =
      windowStart !== null && windowEnd !== null && windowStart <= SCHEMA_BREAK_DATE && windowEnd >= SCHEMA_BREAK_DATE;

    const overlappingHalts: HaltRef[] =
      windowStart !== null && windowEnd !== null
        ? halts.filter(
            (h) => h.date >= windowStart && h.date <= windowEnd && haltMatchesSymbol(h, cand.symbol, nameTerms),
          )
        : [];

    const flags: ExclusionFlags = {
      outside_price_calendar: outsideCalendar,
      window_spans_vwap: windowSpansVwap,
      window_spans_schema_break: windowSpansSchemaBreak,
      trading_halt_overlaps_window: overlappingHalts.length > 0,
      fewer_than_2_recorded_sessions: !outsideCalendar && recordedSessionsInWindow < 2,
      all_ratios_null_close: !outsideCalendar && recordedSessionsInWindow >= 2 && validRatioSteps === 0,
      unparseable_rights_ratio: cand.event_class === 'RIGHTS_ONLY' && !cand.rights_parsed?.parse_ok,
    };

    let primaryExclusion: string | null = null;
    if (flags.outside_price_calendar) primaryExclusion = 'outside_price_calendar';
    else if (flags.unparseable_rights_ratio) primaryExclusion = 'unparseable_rights_ratio';
    else if (flags.window_spans_vwap) primaryExclusion = 'window_spans_vwap_2025_03_20_to_2025_09_23';
    else if (flags.window_spans_schema_break) primaryExclusion = 'window_spans_schema_break_2026_07_23';
    else if (flags.trading_halt_overlaps_window) primaryExclusion = 'trading_halt_overlaps_window';
    else if (flags.fewer_than_2_recorded_sessions) primaryExclusion = 'fewer_than_2_recorded_sessions_in_window';
    else if (flags.all_ratios_null_close) primaryExclusion = 'all_ratios_null_close';

    const excluded = primaryExclusion !== null;

    // Identify max downward drop offset & max |log_return| offset
    let maxDropStep: RatioStep | null = null;
    let maxAbsLogStep: RatioStep | null = null;
    for (const step of ratioPath) {
      if (step.ratio === null || step.log_return === null) continue;
      if (maxDropStep === null || step.ratio < (maxDropStep.ratio ?? Infinity)) {
        maxDropStep = step;
      }
      if (maxAbsLogStep === null || Math.abs(step.log_return) > Math.abs(maxAbsLogStep.log_return ?? 0)) {
        maxAbsLogStep = step;
      }
    }
    const step0 = ratioPath.find((s) => s.offset === 0) ?? null;

    const bonusFrac = cand.bonus_pct !== null ? cand.bonus_pct / 100 : 0;
    const expectedBonusRatio = cand.bonus_pct !== null && cand.bonus_pct > 0 ? 1 / (1 + bonusFrac) : null;
    const cashPerShare =
      cand.cash_pct !== null && cand.cash_pct > 0 && cand.face_value !== null
        ? (cand.cash_pct * cand.face_value) / 100
        : null;

    // Class 1 metrics
    let cashYieldAtMaxDrop: number | null = null;
    let cashFormAErrMax: number | null = null;
    let cashFormBErrMax: number | null = null;
    let cashFormAErrK0: number | null = null;
    let cashFormBErrK0: number | null = null;

    if (cand.event_class === 'CASH_ONLY' && maxDropStep?.ratio !== null && maxDropStep?.close_prev) {
      cashFormAErrMax = round(maxDropStep.ratio! - 1.0, 6);
      if (cashPerShare !== null) {
        cashYieldAtMaxDrop = round((cashPerShare / maxDropStep.close_prev) * 100, 4);
        const expSub = 1 - cashPerShare / maxDropStep.close_prev;
        cashFormBErrMax = round(maxDropStep.ratio! - expSub, 6);
      }
    }
    if (cand.event_class === 'CASH_ONLY' && step0?.ratio !== null && step0?.close_prev) {
      cashFormAErrK0 = round(step0.ratio! - 1.0, 6);
      if (cashPerShare !== null) {
        const expSub0 = 1 - cashPerShare / step0.close_prev;
        cashFormBErrK0 = round(step0.ratio! - expSub0, 6);
      }
    }

    // Class 3 metrics
    let impliedSubMax: number | null = null;
    let impliedSubK0: number | null = null;
    const R = cand.rights_parsed?.parsed_R ?? null;
    if (cand.event_class === 'RIGHTS_ONLY' && R !== null && R > 0) {
      if (maxDropStep?.ratio !== null && maxDropStep?.close_prev) {
        impliedSubMax = round(maxDropStep.close_prev * (maxDropStep.ratio! * (1 + R) - 1) / R, 4);
      }
      if (step0?.ratio !== null && step0?.close_prev) {
        impliedSubK0 = round(step0.close_prev * (step0.ratio! * (1 + R) - 1) / R, 4);
      }
    }

    // Class 4 metrics
    const tc = classifyTaxCover(cand.bonus_pct, cand.cash_pct);
    const combinedSubtype: EvaluatedEvent['combined_subtype'] =
      cand.event_class === 'COMBINED'
        ? tc.is_tax_cover
          ? 'tax_cover_combined'
          : 'genuine_cash_combined'
        : null;

    let combinedFormA: number | null = null;
    let combinedFormAK0: number | null = null;
    let combinedFormBDivSub: number | null = null;
    let combinedFormBSubDiv: number | null = null;
    let combinedFormBDivSubK0: number | null = null;
    let combinedFormBSubDivK0: number | null = null;
    if (cand.event_class === 'COMBINED' && expectedBonusRatio !== null && maxDropStep?.ratio !== null && maxDropStep?.close_prev) {
      combinedFormA = round(maxDropStep.ratio! - expectedBonusRatio, 6);
      if (cashPerShare !== null) {
        const cp = maxDropStep.close_prev;
        // Variant B1: subtract cash AFTER bonus division: ((cp / (1 + B)) - cash) / cp
        const expB1 = (cp / (1 + bonusFrac) - cashPerShare) / cp;
        // Variant B2: subtract cash BEFORE bonus division: ((cp - cash) / (1 + B)) / cp
        const expB2 = ((cp - cashPerShare) / (1 + bonusFrac)) / cp;
        combinedFormBDivSub = round(maxDropStep.ratio! - expB1, 6);
        combinedFormBSubDiv = round(maxDropStep.ratio! - expB2, 6);
      }
    }
    if (cand.event_class === 'COMBINED' && expectedBonusRatio !== null && step0?.ratio !== null && step0?.close_prev) {
      combinedFormAK0 = round(step0.ratio! - expectedBonusRatio, 6);
      if (cashPerShare !== null) {
        const cp0 = step0.close_prev;
        const expB10 = (cp0 / (1 + bonusFrac) - cashPerShare) / cp0;
        const expB20 = ((cp0 - cashPerShare) / (1 + bonusFrac)) / cp0;
        combinedFormBDivSubK0 = round(step0.ratio! - expB10, 6);
        combinedFormBSubDivK0 = round(step0.ratio! - expB20, 6);
      }
    }

    return {
      event_class: cand.event_class,
      symbol: cand.symbol,
      fiscal_year: cand.fiscal_year,
      book_closure_date: cand.book_closure_date,
      bc_anchor_date: bcAnchorDate,
      bc_anchor_exact: bcAnchorExact,
      announcement_date: cand.announcement_date,
      window_start: windowStart,
      window_end: windowEnd,
      recorded_sessions_in_window: recordedSessionsInWindow,
      valid_ratio_steps: validRatioSteps,
      null_close_steps_in_window: nullCloseSteps,
      bonus_pct: cand.bonus_pct,
      cash_pct: cand.cash_pct,
      tax_cover_ratio: tc.tax_cover_ratio,
      is_tax_cover: tc.is_tax_cover,
      suspected_hidden_bonus: tc.suspected_hidden_bonus,
      is_round_declared_cash: tc.is_round_declared_cash,
      is_clean_cash_only: tc.is_clean_cash_only,
      combined_subtype: combinedSubtype,
      face_value: cand.face_value,
      face_value_source: cand.face_value_source,
      cash_per_share: cashPerShare,
      rights_parsed: cand.rights_parsed,
      overlapping_halts: overlappingHalts,
      exclusion_flags: flags,
      excluded,
      primary_exclusion_reason: primaryExclusion,
      max_drop_offset: maxDropStep?.offset ?? null,
      max_drop_ratio: maxDropStep?.ratio ?? null,
      max_drop_close_prev: maxDropStep?.close_prev ?? null,
      max_drop_close: maxDropStep?.close ?? null,
      max_abs_log_move_offset: maxAbsLogStep?.offset ?? null,
      offset_0_ratio: step0?.ratio ?? null,
      offset_0_close_prev: step0?.close_prev ?? null,
      offset_0_close: step0?.close ?? null,
      expected_bonus_ratio: round(expectedBonusRatio, 8),
      cash_yield_at_max_drop_pct: cashYieldAtMaxDrop,
      cash_form_a_err_at_max_drop: cashFormAErrMax,
      cash_form_b_err_at_max_drop: cashFormBErrMax,
      cash_form_a_err_at_k0: cashFormAErrK0,
      cash_form_b_err_at_k0: cashFormBErrK0,
      implied_sub_at_max_drop: impliedSubMax,
      implied_sub_at_k0: impliedSubK0,
      combined_form_a_bonus_only_err_at_max_drop: combinedFormA,
      combined_form_a_bonus_only_err_at_k0: combinedFormAK0,
      combined_form_b_div_then_sub_err_at_max_drop: combinedFormBDivSub,
      combined_form_b_sub_then_div_err_at_max_drop: combinedFormBSubDiv,
      combined_form_b_div_then_sub_err_at_k0: combinedFormBDivSubK0,
      combined_form_b_sub_then_div_err_at_k0: combinedFormBSubDivK0,
      ratio_path: ratioPath,
    };
  });

  const byClass = (cls: EventClass) => evaluated.filter((e) => e.event_class === cls);
  const incClass = (cls: EventClass) => evaluated.filter((e) => e.event_class === cls && !e.excluded);

  // Class 1: CASH_ONLY (dual forms per RULING 10; NEVER assume Rs 100 face_value)
  const cashAll = byClass('CASH_ONLY');
  const cashInc = incClass('CASH_ONLY');
  const cashWithFv = cashInc.filter((e) => e.face_value !== null && e.cash_form_b_err_at_max_drop !== null);
  const cashMissingFvCount = cashInc.filter((e) => e.face_value === null).length;
  const cashFormAWins = cashWithFv.filter(
    (e) => Math.abs(e.cash_form_a_err_at_max_drop!) <= Math.abs(e.cash_form_b_err_at_max_drop!),
  ).length;
  const cashFormBWins = cashWithFv.length - cashFormAWins;
  const cashHighYield = cashWithFv.filter((e) => (e.cash_yield_at_max_drop_pct ?? 0) >= 3.0);
  const cashLowYield = cashWithFv.filter((e) => (e.cash_yield_at_max_drop_pct ?? 0) < 3.0);

  // Class 2: BONUS_ONLY
  const bonusAll = byClass('BONUS_ONLY');
  const bonusInc = incClass('BONUS_ONLY');
  const bonusErrsMax = bonusInc
    .filter((e) => e.max_drop_ratio !== null && e.expected_bonus_ratio !== null)
    .map((e) => e.max_drop_ratio! - e.expected_bonus_ratio!);
  const bonusNoneErrsMax = bonusInc
    .filter((e) => e.max_drop_ratio !== null)
    .map((e) => e.max_drop_ratio! - 1.0);
  const bonusErrsK0 = bonusInc
    .filter((e) => e.offset_0_ratio !== null && e.expected_bonus_ratio !== null)
    .map((e) => e.offset_0_ratio! - e.expected_bonus_ratio!);
  const bonusWinsOverNone = bonusInc.filter(
    (e) =>
      e.max_drop_ratio !== null &&
      e.expected_bonus_ratio !== null &&
      Math.abs(e.max_drop_ratio - e.expected_bonus_ratio) < Math.abs(e.max_drop_ratio - 1.0),
  ).length;

  // Class 3: RIGHTS_ONLY
  const rightsAll = byClass('RIGHTS_ONLY');
  const rightsInc = incClass('RIGHTS_ONLY');
  const impliedSubsMax = rightsInc
    .map((e) => e.implied_sub_at_max_drop)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const impliedSubsK0 = rightsInc
    .map((e) => e.implied_sub_at_k0)
    .filter((v): v is number => v !== null && Number.isFinite(v));

  // Class 4: COMBINED + Tax-Cover vs Genuine-Cash split
  const combAll = byClass('COMBINED');
  const combInc = incClass('COMBINED');
  const combWithFv = combInc.filter((e) => e.face_value !== null);
  const combFormAErrs = combInc
    .map((e) => e.combined_form_a_bonus_only_err_at_max_drop)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const combFormBDivSubErrs = combWithFv
    .map((e) => e.combined_form_b_div_then_sub_err_at_max_drop)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const combFormBSubDivErrs = combWithFv
    .map((e) => e.combined_form_b_sub_then_div_err_at_max_drop)
    .filter((v): v is number => v !== null && Number.isFinite(v));

  const combTaxCoverAll = combAll.filter((e) => e.is_tax_cover);
  const combTaxCoverInc = combInc.filter((e) => e.is_tax_cover);
  const combTaxCoverWithFv = combTaxCoverInc.filter((e) => e.face_value !== null);

  const combGenuineAll = combAll.filter((e) => !e.is_tax_cover);
  const combGenuineInc = combInc.filter((e) => !e.is_tax_cover);
  const combGenuineWithFv = combGenuineInc.filter((e) => e.face_value !== null);

  // CLEAN_CASH_ONLY & suspected_hidden_bonus audit
  const cashSuspectedHiddenAll = cashAll.filter((e) => e.suspected_hidden_bonus);
  const cashSuspectedHiddenInc = cashInc.filter((e) => e.suspected_hidden_bonus);
  const cashNonRoundAll = cashAll.filter((e) => !e.is_round_declared_cash);
  const cashNonRoundInc = cashInc.filter((e) => !e.is_round_declared_cash);
  const cleanCashAll = cashAll.filter((e) => e.is_clean_cash_only);
  const cleanCashInc = cashInc.filter((e) => e.is_clean_cash_only);
  const cleanCashWithFv = cleanCashInc.filter((e) => e.face_value !== null);

  const allIncluded = evaluated.filter((e) => !e.excluded);
  const confoundingNotice =
    'The earlier Class 4 Form A fit was confounded by tax-cover cash and is NOT evidence about cash adjustment.';

  const report = {
    schema_version: '1.1',
    generated_at: new Date().toISOString(),
    trial_id: 'TRIAL-0002',
    evidence_only: true,
    config_modified: false,
    confounding_notice: confoundingNotice,
    note: `${confoundingNotice} Evidence for the Architect only. NO formula written into any config. close stays NULL when source lacks Close (never aliased to LTP). face_value is never assumed to be Rs 100.`,
    min_sample_size_threshold: MIN_CLASS_SAMPLE_SIZE,
    read_only_sources: {
      daily_history_dir: DAILY_DIR,
      daily_history_available: bars.dailyHistoryAvailable,
      daily_history_file_count: bars.dailyHistoryFileCount,
      prices_dir: PRICES_DIR,
      prices_dir_available: bars.pricesDirAvailable,
      prices_file_count: bars.pricesFileCount,
      prices_viking_pre_schema_files: bars.sourceVikingPreSchemaCount,
      source_non_null_close_rows: bars.sourceNonNullCloseCount,
      source_null_close_rows: bars.sourceNullCloseCount,
      session_calendar_count: calendar.length,
      session_calendar_range: { first_date: calMin, last_date: calMax },
      calendar_path: CALENDAR_PATH,
      calendar_entry_count: entries.length,
      trading_halt_entries_loaded: halts.length,
      master_path: MASTER_PATH,
      master_securities_count: masterBySymbol.size,
      master_with_face_value_count: [...masterBySymbol.values()].filter(
        (s) => extractFaceValue(s).value !== null,
      ).length,
      dividend_book_closures_matched_by_symbol_fy: dividendBcMatchedCount,
      dividend_book_closures_unmatched_no_announcement_or_fy: dividendBcUnmatchedNoAnnouncement,
      rights_book_closures_found: rightsBcCount,
    },
    tax_cover_classifier_counts: {
      formula: 'tax_cover_ratio = cash_pct * 19 / bonus_pct (bonus > 0); is_tax_cover = |cash_pct - bonus_pct/19| < 0.002; suspected_hidden_bonus = (bonus_pct == 0 && cash_pct * 19 within 0.01 of integer >= 1)',
      combined_total: { n_candidates: combAll.length, n_included: combInc.length },
      tax_cover_combined: { n_candidates: combTaxCoverAll.length, n_included: combTaxCoverInc.length },
      genuine_cash_combined: { n_candidates: combGenuineAll.length, n_included: combGenuineInc.length },
      cash_only_total: { n_candidates: cashAll.length, n_included: cashInc.length },
      cash_only_suspected_hidden_bonus: { n_candidates: cashSuspectedHiddenAll.length, n_included: cashSuspectedHiddenInc.length },
      cash_only_non_round_gt_1_decimal: { n_candidates: cashNonRoundAll.length, n_included: cashNonRoundInc.length },
      clean_cash_only: { n_candidates: cleanCashAll.length, n_included: cleanCashInc.length, n_with_face_value: cleanCashWithFv.length },
    },
    exclusions_overall: countExclusions(evaluated),
    classes: {
      class_1_cash_only: {
        description: 'CASH-ONLY (bonus_pct == 0, cash_pct > 0). Dual cash forms reported per RULING 10; face_value read from master.json only (never assumed Rs 100).',
        n_candidates: cashAll.length,
        n_included: cashInc.length,
        n_with_face_value: cashWithFv.length,
        n_missing_face_value: cashMissingFvCount,
        verdict:
          cashWithFv.length < MIN_CLASS_SAMPLE_SIZE
            ? 'INCONCLUSIVE'
            : 'EMPIRICAL_EVIDENCE_AVAILABLE',
        verdict_reason:
          cashInc.length === 0
            ? 'n_included == 0 (< 10 threshold)'
            : cashMissingFvCount > 0 && cashWithFv.length < MIN_CLASS_SAMPLE_SIZE
              ? `face_value missing in master.json for ${cashMissingFvCount}/${cashInc.length} included symbols (n_with_face_value=${cashWithFv.length} < 10); Rs 100 NOT assumed.`
              : `n_with_face_value=${cashWithFv.length} (>= 10 threshold).`,
        exclusions: countExclusions(cashAll),
        form_a_H_none_at_max_drop: summarize(
          cashInc.map((e) => e.cash_form_a_err_at_max_drop).filter((v): v is number => v !== null),
        ),
        form_a_H_none_at_k0: summarize(
          cashInc.map((e) => e.cash_form_a_err_at_k0).filter((v): v is number => v !== null),
        ),
        form_b_H_subtract_at_max_drop: summarize(
          cashWithFv.map((e) => e.cash_form_b_err_at_max_drop).filter((v): v is number => v !== null),
        ),
        form_b_H_subtract_at_k0: summarize(
          cashWithFv.map((e) => e.cash_form_b_err_at_k0).filter((v): v is number => v !== null),
        ),
        ruling_10_sensitivity: {
          wins_form_a_no_adjust: cashFormAWins,
          wins_form_b_subtract: cashFormBWins,
          low_yield_lt_3pct: {
            n: cashLowYield.length,
            form_a_err: summarize(cashLowYield.map((e) => e.cash_form_a_err_at_max_drop!)),
            form_b_err: summarize(cashLowYield.map((e) => e.cash_form_b_err_at_max_drop!)),
          },
          high_yield_gte_3pct: {
            n: cashHighYield.length,
            form_a_err: summarize(cashHighYield.map((e) => e.cash_form_a_err_at_max_drop!)),
            form_b_err: summarize(cashHighYield.map((e) => e.cash_form_b_err_at_max_drop!)),
          },
        },
        aggregate_ratio_path: aggregateRatioPath(cashInc),
      },
      class_1b_clean_cash_only: {
        description: 'CLEAN_CASH_ONLY: bonus_pct == 0, cash_pct > 0, NOT is_tax_cover, NOT suspected_hidden_bonus, and cash_pct has one decimal place or fewer.',
        n_candidates: cleanCashAll.length,
        n_included: cleanCashInc.length,
        n_with_face_value: cleanCashWithFv.length,
        n_missing_face_value: cleanCashInc.length - cleanCashWithFv.length,
        verdict: cleanCashWithFv.length < MIN_CLASS_SAMPLE_SIZE ? 'INCONCLUSIVE' : 'EMPIRICAL_EVIDENCE_AVAILABLE',
        verdict_reason:
          cleanCashInc.length < MIN_CLASS_SAMPLE_SIZE
            ? `n_included=${cleanCashInc.length} < 10 threshold.`
            : cleanCashWithFv.length < MIN_CLASS_SAMPLE_SIZE
              ? `face_value missing in master.json for ${cleanCashInc.length - cleanCashWithFv.length}/${cleanCashInc.length} included symbols (n_with_face_value=${cleanCashWithFv.length} < 10); Rs 100 NOT assumed.`
              : `n_with_face_value=${cleanCashWithFv.length} (>= 10 threshold).`,
        suspected_hidden_bonus_excluded_candidates: cashSuspectedHiddenAll.length,
        suspected_hidden_bonus_excluded_included: cashSuspectedHiddenInc.length,
        non_round_cash_excluded_candidates: cashNonRoundAll.length,
        non_round_cash_excluded_included: cashNonRoundInc.length,
        form_a_H_none_at_max_drop: summarize(
          cleanCashInc.map((e) => e.cash_form_a_err_at_max_drop).filter((v): v is number => v !== null),
        ),
        form_a_H_none_at_k0: summarize(
          cleanCashInc.map((e) => e.cash_form_a_err_at_k0).filter((v): v is number => v !== null),
        ),
        form_b_H_subtract_at_max_drop: summarize(
          cleanCashWithFv.map((e) => e.cash_form_b_err_at_max_drop).filter((v): v is number => v !== null),
        ),
        form_b_H_subtract_at_k0: summarize(
          cleanCashWithFv.map((e) => e.cash_form_b_err_at_k0).filter((v): v is number => v !== null),
        ),
        aggregate_ratio_path: aggregateRatioPath(cleanCashInc),
      },
      class_2_bonus_only: {
        description: 'BONUS-ONLY (bonus_pct > 0, cash_pct == 0). Expected ratio = 1 / (1 + bonus_pct / 100).',
        n_candidates: bonusAll.length,
        n_included: bonusInc.length,
        verdict: bonusInc.length < MIN_CLASS_SAMPLE_SIZE ? 'INCONCLUSIVE' : 'EMPIRICAL_EVIDENCE_AVAILABLE',
        exclusions: countExclusions(bonusAll),
        err_vs_bonus_formula_at_max_drop: summarize(bonusErrsMax),
        err_vs_H_none_at_max_drop: summarize(bonusNoneErrsMax),
        err_vs_bonus_formula_at_k0: summarize(bonusErrsK0),
        wins_bonus_formula_over_H_none: bonusWinsOverNone,
        aggregate_ratio_path: aggregateRatioPath(bonusInc),
      },
      class_3_rights_only: {
        description: 'RIGHTS-ONLY. Direction assumed: existing:new (R = new_shares / existing_shares). implied_sub = close_before * (ratio * (1 + R) - 1) / R.',
        assumed_direction: 'existing:new (R = new_shares / existing_shares)',
        n_candidates: rightsAll.length,
        n_included: rightsInc.length,
        verdict: rightsInc.length < MIN_CLASS_SAMPLE_SIZE ? 'INCONCLUSIVE' : 'EMPIRICAL_EVIDENCE_AVAILABLE',
        exclusions: countExclusions(rightsAll),
        implied_sub_at_max_drop: summarize(impliedSubsMax, 4),
        implied_sub_at_k0: summarize(impliedSubsK0, 4),
        aggregate_ratio_path: aggregateRatioPath(rightsInc),
      },
      class_4_combined: {
        description: 'COMBINED (bonus_pct > 0 AND cash_pct > 0). Reports Form A (bonus-only) and Form B sensitivity (cash+bonus, master.json face_value only).',
        confounding_warning: confoundingNotice,
        n_candidates: combAll.length,
        n_included: combInc.length,
        n_with_face_value: combWithFv.length,
        verdict: combInc.length < MIN_CLASS_SAMPLE_SIZE ? 'INCONCLUSIVE' : 'EMPIRICAL_EVIDENCE_AVAILABLE',
        exclusions: countExclusions(combAll),
        form_a_bonus_only_err_at_max_drop: summarize(combFormAErrs),
        form_b_div_then_sub_err_at_max_drop: summarize(combFormBDivSubErrs),
        form_b_sub_then_div_err_at_max_drop: summarize(combFormBSubDivErrs),
        tax_cover_combined: {
          description: 'COMBINED where |cash_pct - bonus_pct/19| < 0.002 (5% bonus dividend tax cover = bonus/19).',
          n_candidates: combTaxCoverAll.length,
          n_included: combTaxCoverInc.length,
          n_with_face_value: combTaxCoverWithFv.length,
          verdict: combTaxCoverInc.length < MIN_CLASS_SAMPLE_SIZE ? 'INCONCLUSIVE' : 'EMPIRICAL_EVIDENCE_AVAILABLE',
          form_a_bonus_only_err_at_max_drop: summarize(
            combTaxCoverInc.map((e) => e.combined_form_a_bonus_only_err_at_max_drop).filter((v): v is number => v !== null),
          ),
          form_a_bonus_only_err_at_k0: summarize(
            combTaxCoverInc.map((e) => e.combined_form_a_bonus_only_err_at_k0).filter((v): v is number => v !== null),
          ),
          form_b_div_then_sub_err_at_max_drop: summarize(
            combTaxCoverWithFv.map((e) => e.combined_form_b_div_then_sub_err_at_max_drop).filter((v): v is number => v !== null),
          ),
          form_b_sub_then_div_err_at_max_drop: summarize(
            combTaxCoverWithFv.map((e) => e.combined_form_b_sub_then_div_err_at_max_drop).filter((v): v is number => v !== null),
          ),
          form_b_div_then_sub_err_at_k0: summarize(
            combTaxCoverWithFv.map((e) => e.combined_form_b_div_then_sub_err_at_k0).filter((v): v is number => v !== null),
          ),
          form_b_sub_then_div_err_at_k0: summarize(
            combTaxCoverWithFv.map((e) => e.combined_form_b_sub_then_div_err_at_k0).filter((v): v is number => v !== null),
          ),
          aggregate_ratio_path: aggregateRatioPath(combTaxCoverInc),
        },
        genuine_cash_combined: {
          description: 'COMBINED where |cash_pct - bonus_pct/19| >= 0.002 (cash exceeds or differs from pure 5% bonus tax cover).',
          n_candidates: combGenuineAll.length,
          n_included: combGenuineInc.length,
          n_with_face_value: combGenuineWithFv.length,
          verdict: combGenuineInc.length < MIN_CLASS_SAMPLE_SIZE ? 'INCONCLUSIVE' : 'EMPIRICAL_EVIDENCE_AVAILABLE',
          form_a_bonus_only_err_at_max_drop: summarize(
            combGenuineInc.map((e) => e.combined_form_a_bonus_only_err_at_max_drop).filter((v): v is number => v !== null),
          ),
          form_a_bonus_only_err_at_k0: summarize(
            combGenuineInc.map((e) => e.combined_form_a_bonus_only_err_at_k0).filter((v): v is number => v !== null),
          ),
          form_b_div_then_sub_err_at_max_drop: summarize(
            combGenuineWithFv.map((e) => e.combined_form_b_div_then_sub_err_at_max_drop).filter((v): v is number => v !== null),
          ),
          form_b_sub_then_div_err_at_max_drop: summarize(
            combGenuineWithFv.map((e) => e.combined_form_b_sub_then_div_err_at_max_drop).filter((v): v is number => v !== null),
          ),
          form_b_div_then_sub_err_at_k0: summarize(
            combGenuineWithFv.map((e) => e.combined_form_b_div_then_sub_err_at_k0).filter((v): v is number => v !== null),
          ),
          form_b_sub_then_div_err_at_k0: summarize(
            combGenuineWithFv.map((e) => e.combined_form_b_sub_then_div_err_at_k0).filter((v): v is number => v !== null),
          ),
          aggregate_ratio_path: aggregateRatioPath(combGenuineInc),
        },
        aggregate_ratio_path: aggregateRatioPath(combInc),
      },
      class_5_timing: {
        description: 'Modal offset k relative to book_closure event_date (-10..+10 trading sessions) where max drop / max |log_return| appears.',
        overall: {
          n_included: allIncluded.length,
          verdict: allIncluded.length < MIN_CLASS_SAMPLE_SIZE ? 'INCONCLUSIVE' : 'EMPIRICAL_EVIDENCE_AVAILABLE',
          max_drop_offset: buildOffsetHistogram(allIncluded, 'max_drop_offset'),
          max_abs_log_move_offset: buildOffsetHistogram(allIncluded, 'max_abs_log_move_offset'),
        },
        by_class: {
          CASH_ONLY: {
            n: cashInc.length,
            verdict: cashInc.length < MIN_CLASS_SAMPLE_SIZE ? 'INCONCLUSIVE' : 'EMPIRICAL_EVIDENCE_AVAILABLE',
            max_drop_offset: buildOffsetHistogram(cashInc, 'max_drop_offset'),
          },
          BONUS_ONLY: {
            n: bonusInc.length,
            verdict: bonusInc.length < MIN_CLASS_SAMPLE_SIZE ? 'INCONCLUSIVE' : 'EMPIRICAL_EVIDENCE_AVAILABLE',
            max_drop_offset: buildOffsetHistogram(bonusInc, 'max_drop_offset'),
          },
          RIGHTS_ONLY: {
            n: rightsInc.length,
            verdict: rightsInc.length < MIN_CLASS_SAMPLE_SIZE ? 'INCONCLUSIVE' : 'EMPIRICAL_EVIDENCE_AVAILABLE',
            max_drop_offset: buildOffsetHistogram(rightsInc, 'max_drop_offset'),
          },
          COMBINED: {
            n: combInc.length,
            verdict: combInc.length < MIN_CLASS_SAMPLE_SIZE ? 'INCONCLUSIVE' : 'EMPIRICAL_EVIDENCE_AVAILABLE',
            max_drop_offset: buildOffsetHistogram(combInc, 'max_drop_offset'),
          },
        },
      },
    },
    events: evaluated,
  };

  mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  writeFileSync(OUTPUT_PATH, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  console.log(
    JSON.stringify(
      {
        output_file: OUTPUT_PATH,
        trial_id: 'TRIAL-0002',
        confounding_notice: confoundingNotice,
        daily_history_available: bars.dailyHistoryAvailable,
        prices_file_count: bars.pricesFileCount,
        session_calendar_count: calendar.length,
        source_non_null_close_rows: bars.sourceNonNullCloseCount,
        source_null_close_rows: bars.sourceNullCloseCount,
        master_with_face_value_count: report.read_only_sources.master_with_face_value_count,
        tax_cover_classifier_counts: report.tax_cover_classifier_counts,
        exclusions_overall: report.exclusions_overall,
      },
      null,
      2,
    ),
  );
}

main();
