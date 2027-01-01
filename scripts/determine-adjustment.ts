import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildInputSnapshot } from './lib/input-snapshot.ts';

const VWAP_START = '2025-03-20';
const VWAP_END = '2025-09-22'; // A86: reverted to LTP on 2025-09-23 (last VWAP trading day 2025-09-18; inclusive comparisons <= VWAP_END)
const SCHEMA_BREAK_DATE = '2026-07-23';
const SCAN_HALF_WIDTH = 10;
const MIN_CLASS_SAMPLE_SIZE = 10;

const ROOT_DIR = process.env.ENGINE_DATA_DIR?.trim() || process.cwd();
const DAILY_DIR = path.join(ROOT_DIR, 'data', 'history', 'daily');
const PRICES_DIR = path.join(ROOT_DIR, 'data', 'prices');
const CALENDAR_PATH = path.join(ROOT_DIR, 'data', 'calendar', 'corporate-actions.json');
const MASTER_PATH = path.join(ROOT_DIR, 'data', 'securities', 'master.json');
const OUTPUT_PATH = path.join(ROOT_DIR, 'data', 'derived', 'adjustment-determination.json');

type EventClass = 'CASH_ONLY' | 'BONUS_ONLY' | 'RIGHTS_ONLY' | 'COMBINED';
type InstrumentClass =
  | 'equity'
  | 'mutual_fund'
  | 'debenture'
  | 'preference_share'
  | 'promoter'
  | 'unknown';

const EXCLUDED_NON_EQUITY_CLASSES = new Set<InstrumentClass>([
  'mutual_fund',
  'debenture',
  'preference_share',
  'promoter',
]);

interface MasterSecurity {
  symbol?: string;
  name?: string | null;
  sector?: string | null;
  instrument_type?: string | null;
  share_class?: string | null;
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
  status?: string | null;
  source_status?: string | null;
  approved_date?: string | null;
  approvedDate?: string | null;
  announcement_date?: string | null;
  announcementDate?: string | null;
  details?: string | null;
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
  non_equity_instrument_class: boolean;
  window_spans_vwap: boolean;
  window_spans_schema_break: boolean;
  trading_halt_overlaps_window: boolean;
  fewer_than_2_recorded_sessions: boolean;
  all_ratios_null_close: boolean;
  unparseable_rights_ratio: boolean;
}

interface EvaluatedEvent {
  event_class: EventClass;
  instrument_class: InstrumentClass;
  excluded_non_equity: boolean;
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

const HIDDEN_BONUS_RATIONALE =
  '19 is prime, k/19 terminates only at multiples of 19, so tax-cover cash always has 3-4 decimals. Integer cash is NOT evidence of a hidden bonus.';
const MAX_DROP_WARNING =
  'max_drop alone cannot distinguish adjustment from volatility, and k=0 is the primary statistic.';
const NULL_ACTION_BUFFER_SESSIONS = 20;

const TAX_COVER_TOLERANCE = 0.005;
const PREV_TAX_COVER_TOLERANCE = 0.002;

function classifyTaxCover(bonusPct: number | null, cashPct: number | null): {
  tax_cover_ratio: number | null;
  is_tax_cover: boolean;
  prev_is_tax_cover_0002: boolean;
  suspected_hidden_bonus: boolean;
  is_round_declared_cash: boolean;
  is_clean_cash_only: boolean;
  prev_rule_is_clean_cash_only: boolean;
} {
  const b = bonusPct ?? 0;
  const c = cashPct ?? 0;
  const taxCoverRatio = b > 0 && c >= 0 ? round((c * 19) / b, 6) : null;
  const isTaxCover = b > 0 && c > 0 && Math.abs(c - b / 19) <= TAX_COVER_TOLERANCE;
  const prevIsTaxCover = b > 0 && c > 0 && Math.abs(c - b / 19) < PREV_TAX_COVER_TOLERANCE;
  const c19 = c * 19;
  const nearestInt = Math.round(c19);

  // Previous TRIAL-0002 rule (<= 1 decimal, integer cash flagged as suspected_hidden_bonus) — kept ONLY for before/after reporting.
  const prevIsRound = c > 0 && Math.abs(c * 10 - Math.round(c * 10)) < 1e-6;
  const prevSuspectedHidden =
    b === 0 && c > 0 && nearestInt >= 1 && Math.abs(c19 - nearestInt) <= 0.01;
  const prevIsCleanCashOnly =
    b === 0 && c > 0 && !prevIsTaxCover && !prevSuspectedHidden && prevIsRound;

  // Updated TRIAL-0003/0004 rule (<= 2 decimals; only non-round cash can be suspected_hidden_bonus).
  const isRoundDeclaredCash = c > 0 && Math.abs(c * 100 - Math.round(c * 100)) < 1e-6;
  const suspectedHiddenBonus =
    b === 0 && c > 0 && !isRoundDeclaredCash && nearestInt >= 1 && Math.abs(c19 - nearestInt) <= 0.01;
  const isCleanCashOnly =
    b === 0 && c > 0 && !isTaxCover && !suspectedHiddenBonus && isRoundDeclaredCash;

  return {
    tax_cover_ratio: taxCoverRatio,
    is_tax_cover: isTaxCover,
    prev_is_tax_cover_0002: prevIsTaxCover,
    suspected_hidden_bonus: suspectedHiddenBonus,
    is_round_declared_cash: isRoundDeclaredCash,
    is_clean_cash_only: isCleanCashOnly,
    prev_rule_is_clean_cash_only: prevIsCleanCashOnly,
  };
}

interface MatchedNullResult {
  pseudo_event_date: string;
  pseudo_anchor_idx: number;
  window_start: string;
  window_end: string;
  distance_sessions_from_event: number | null;
  min_distance_to_any_action: number;
  valid_ratio_steps: number;
  max_drop_offset: number | null;
  max_drop_ratio: number | null;
  offset_0_ratio: number | null;
}

function stdDevSample(values: number[]): number | null {
  if (values.length < 2) return null;
  const m = mean(values);
  if (m === null) return null;
  const sq = values.reduce((acc, v) => acc + (v - m) * (v - m), 0) / (values.length - 1);
  return Math.sqrt(sq);
}

function findMatchedNullForEvent(params: {
  symbol: string;
  eventAnchorDate: string | null;
  calendar: string[];
  symCloseMap: Map<string, number | null> | undefined;
  symRecDates: Set<string> | undefined;
  actionIndices: number[];
  symHalts: HaltRef[];
}): MatchedNullResult | null {
  const { calendar, symCloseMap, symRecDates, actionIndices, symHalts } = params;
  if (!symCloseMap || !symRecDates || calendar.length === 0) return null;

  const eventIdx = params.eventAnchorDate ? findFirstSessionOnOrAfter(calendar, params.eventAnchorDate) : -1;

  // Collect all candidate indices sorted by closeness to eventIdx (deterministic, regime-matched).
  const candidateIndices: Array<{ idx: number; distFromEvent: number; minActionDist: number }> = [];
  for (let idx = SCAN_HALF_WIDTH; idx < calendar.length - SCAN_HALF_WIDTH; idx++) {
    let minActionDist = Infinity;
    for (const aIdx of actionIndices) {
      const d = Math.abs(idx - aIdx);
      if (d < minActionDist) minActionDist = d;
    }
    if (minActionDist <= NULL_ACTION_BUFFER_SESSIONS) continue;
    const distFromEvent = eventIdx >= 0 && eventIdx < calendar.length ? Math.abs(idx - eventIdx) : idx;
    candidateIndices.push({ idx, distFromEvent, minActionDist });
  }
  candidateIndices.sort((a, b) => a.distFromEvent - b.distFromEvent || a.idx - b.idx);

  for (const cand of candidateIndices) {
    const winStart = calendar[cand.idx - SCAN_HALF_WIDTH];
    const winEnd = calendar[cand.idx + SCAN_HALF_WIDTH];
    if (winStart <= VWAP_END && winEnd >= VWAP_START) continue;
    if (winStart <= SCHEMA_BREAK_DATE && winEnd >= SCHEMA_BREAK_DATE) continue;
    if (symHalts.some((h) => h.date >= winStart && h.date <= winEnd)) continue;

    let recordedInWin = 0;
    let validSteps = 0;
    let maxDropOffset: number | null = null;
    let maxDropRatio: number | null = null;
    let offset0Ratio: number | null = null;

    for (let k = -SCAN_HALF_WIDTH; k <= SCAN_HALF_WIDTH; k++) {
      const i = cand.idx + k;
      const d = calendar[i];
      const pd = i > 0 ? calendar[i - 1] : null;
      if (symRecDates.has(d)) recordedInWin++;
      const c = symCloseMap.get(d) ?? null;
      const cp = pd ? (symCloseMap.get(pd) ?? null) : null;
      if (c !== null && cp !== null && c > 0 && cp > 0) {
        const ratio = c / cp;
        validSteps++;
        if (k === 0) offset0Ratio = round(ratio, 8);
        if (maxDropRatio === null || ratio < maxDropRatio) {
          maxDropRatio = ratio;
          maxDropOffset = k;
        }
      }
    }

    if (recordedInWin < 2 || validSteps === 0) continue;
    return {
      pseudo_event_date: calendar[cand.idx],
      pseudo_anchor_idx: cand.idx,
      window_start: winStart,
      window_end: winEnd,
      distance_sessions_from_event:
        eventIdx >= 0 && eventIdx < calendar.length ? cand.distFromEvent : null,
      min_distance_to_any_action: Number.isFinite(cand.minActionDist) ? cand.minActionDist : calendar.length,
      valid_ratio_steps: validSteps,
      max_drop_offset: maxDropOffset,
      max_drop_ratio: maxDropRatio === null ? null : round(maxDropRatio, 8),
      offset_0_ratio: offset0Ratio,
    };
  }
  return null;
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

function classifyInstrument(master: MasterSecurity | undefined): InstrumentClass {
  if (!master) return 'unknown';
  const it = String(master.instrument_type ?? '').trim().toLowerCase();
  const sc = String(master.share_class ?? '').trim().toLowerCase();
  const sec = String(master.sector ?? '').trim().toLowerCase();
  const nm = String(master.name ?? '').trim().toLowerCase();
  if (it.includes('mutual fund') || sec === 'mutual fund') return 'mutual_fund';
  if (it.includes('debenture') || it.includes('bond')) return 'debenture';
  if (it.includes('preference')) return 'preference_share';
  if (sc === 'promoter' || /\bpromoter\b/.test(nm)) return 'promoter';
  if (it === 'equity') return 'equity';
  return 'unknown';
}

function extractFaceValue(master: MasterSecurity | undefined): { value: number | null; source: string } {
  if (!master) return { value: null, source: 'missing_master_record' };
  const candidate = master.face_value ?? master.faceValue ?? master.par_value ?? master.parValue;
  const n = toPositiveNumber(candidate);
  if (n !== null) return { value: n, source: 'master.json' };
  return { value: null, source: 'not_present_in_master_json' };
}

interface PricesSameSourceRow {
  close: number | null;
  prev_close: number | null;
  pct_change: number | null;
  pct_change_field: string | null;
  schema_version: string | null;
}

interface LoadedBars {
  sessionCalendar: string[];
  // symbol -> date -> close (null if source has no close; NEVER aliased to LTP)
  closeBySymbolDate: Map<string, Map<string, number | null>>;
  // symbol -> date -> same-source data/prices row (strictly data/prices ONLY, never mixed with data/history)
  pricesRowBySymbolDate: Map<string, Map<string, PricesSameSourceRow>>;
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
  const pricesRowBySymbolDate = new Map<string, Map<string, PricesSameSourceRow>>();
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
        const prevClose = isViking ? null : toPositiveNumber(row['Prev. Close'] ?? row['Prev Close'] ?? row.prev_close);
        let pctChange: number | null = null;
        let pctChangeField: string | null = null;
        for (const [k, v] of [
          ['Diff %', row['Diff %']],
          ['% Change', row['% Change']],
          ['pct_change', row.pct_change],
          ['diff_pct', row.diff_pct],
        ] as Array<[string, unknown]>) {
          const parsedPct = toFiniteNumber(v);
          if (parsedPct !== null) {
            pctChange = parsedPct;
            pctChangeField = k;
            break;
          }
        }
        if (close === null) sourceNullCloseCount++;
        else sourceNonNullCloseCount++;
        record(sym, d, close, false);
        let symPriceMap = pricesRowBySymbolDate.get(sym);
        if (!symPriceMap) {
          symPriceMap = new Map<string, PricesSameSourceRow>();
          pricesRowBySymbolDate.set(sym, symPriceMap);
        }
        symPriceMap.set(d, {
          close,
          prev_close: prevClose,
          pct_change: pctChange,
          pct_change_field: pctChangeField,
          schema_version: doc.schema_version ?? null,
        });
      }
    }
  }

  return {
    sessionCalendar: [...sessionSet].sort(),
    closeBySymbolDate,
    pricesRowBySymbolDate,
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
    non_equity_instrument_class: 0,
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
    if (ev.exclusion_flags.non_equity_instrument_class) byFlag.non_equity_instrument_class++;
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
    const instrumentClass = classifyInstrument(master);
    const isExcludedNonEquity = EXCLUDED_NON_EQUITY_CLASSES.has(instrumentClass);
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
      non_equity_instrument_class: isExcludedNonEquity,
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
    else if (flags.non_equity_instrument_class) primaryExclusion = `non_equity_instrument_class:${instrumentClass}`;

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
      instrument_class: instrumentClass,
      excluded_non_equity: isExcludedNonEquity,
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

  // Build per-symbol corporate-action date indices (ALL event types except generic other_announcement/exchange_alert)
  // so matched null controls and empirical daily sigma exclude +/-20 sessions around ANY action.
  const ACTION_EVENT_TYPES = new Set([
    'dividend_announcement',
    'book_closure',
    'rights_opening',
    'rights_closing',
    'rights_extended_closing',
    'lock_in_expiry',
    'trading_halt',
    'trading_resumption',
  ]);
  const actionIndicesBySymbol = new Map<string, number[]>();
  const haltsBySymbol = new Map<string, HaltRef[]>();
  const addActionIdx = (sym: string, d: string | null) => {
    if (!d || calendar.length === 0) return;
    const idx = findFirstSessionOnOrAfter(calendar, d);
    if (idx < 0 || idx >= calendar.length) return;
    let list = actionIndicesBySymbol.get(sym);
    if (!list) {
      list = [];
      actionIndicesBySymbol.set(sym, list);
    }
    list.push(idx);
  };
  for (const e of entries) {
    if (!e.event_type || !ACTION_EVENT_TYPES.has(e.event_type)) continue;
    const d = normalizeIsoDate(e.date) ?? normalizeIsoDate(e.announced_at);
    if (!d) continue;
    const sym = typeof e.symbol === 'string' ? e.symbol.trim().toUpperCase() : '';
    if (sym && sym !== 'N/A') {
      addActionIdx(sym, d);
    }
  }
  for (const ev of evaluated) {
    const master = masterBySymbol.get(ev.symbol);
    const nameTerms = buildNameTerms(ev.symbol, master);
    if (!haltsBySymbol.has(ev.symbol)) {
      const symHalts = halts.filter((h) => haltMatchesSymbol(h, ev.symbol, nameTerms));
      haltsBySymbol.set(ev.symbol, symHalts);
      for (const h of symHalts) addActionIdx(ev.symbol, h.date);
    }
    // Also ensure the event's own book_closure / announcement dates are marked.
    addActionIdx(ev.symbol, ev.book_closure_date);
    addActionIdx(ev.symbol, ev.announcement_date);
  }

  // Compute matched null control for every included event.
  const nullByEventKey = new Map<string, MatchedNullResult | null>();
  const eventKeyOf = (e: EvaluatedEvent) => `${e.event_class}|${e.symbol}|${e.fiscal_year ?? ''}|${e.book_closure_date}`;
  for (const ev of evaluated) {
    if (ev.excluded) continue;
    const nullRes = findMatchedNullForEvent({
      symbol: ev.symbol,
      eventAnchorDate: ev.bc_anchor_date ?? ev.book_closure_date,
      calendar,
      symCloseMap: bars.closeBySymbolDate.get(ev.symbol),
      symRecDates: bars.recordedDatesBySymbol.get(ev.symbol),
      actionIndices: actionIndicesBySymbol.get(ev.symbol) ?? [],
      symHalts: haltsBySymbol.get(ev.symbol) ?? [],
    });
    nullByEventKey.set(eventKeyOf(ev), nullRes);
  }

  const computeEmpiricalSigma = (events: EvaluatedEvent[]) => {
    const syms = [...new Set(events.map((e) => e.symbol))];
    const simpleRets: number[] = [];
    const logRets: number[] = [];
    for (const sym of syms) {
      const symCloseMap = bars.closeBySymbolDate.get(sym);
      if (!symCloseMap) continue;
      const actionIndices = actionIndicesBySymbol.get(sym) ?? [];
      for (let i = 1; i < calendar.length; i++) {
        const d = calendar[i];
        const pd = calendar[i - 1];
        if (d >= VWAP_START && d <= VWAP_END) continue;
        if (pd >= VWAP_START && pd <= VWAP_END) continue;
        if (pd < SCHEMA_BREAK_DATE && d >= SCHEMA_BREAK_DATE) continue;
        // Skip sessions within +/-20 of any corporate action for that symbol.
        let nearAction = false;
        for (const aIdx of actionIndices) {
          if (Math.abs(i - aIdx) <= NULL_ACTION_BUFFER_SESSIONS) {
            nearAction = true;
            break;
          }
        }
        if (nearAction) continue;
        const c = symCloseMap.get(d) ?? null;
        const cp = symCloseMap.get(pd) ?? null;
        if (c !== null && cp !== null && c > 0 && cp > 0) {
          const r = c / cp - 1;
          simpleRets.push(r);
          logRets.push(Math.log(c / cp));
        }
      }
    }
    return {
      n_symbols: syms.length,
      n_returns: simpleRets.length,
      mean_simple_return: round(mean(simpleRets), 6),
      sigma_simple_return: round(stdDevSample(simpleRets), 6),
      sigma_log_return: round(stdDevSample(logRets), 6),
    };
  };

  const summarizeDist = (values: number[]) => {
    if (values.length === 0) {
      return { n: 0, median: null, p25: null, p75: null, mean: null };
    }
    return {
      n: values.length,
      median: round(quantile(values, 0.5), 6),
      p25: round(quantile(values, 0.25), 6),
      p75: round(quantile(values, 0.75), 6),
      mean: round(mean(values), 6),
    };
  };

  const buildNullComparison = (events: EvaluatedEvent[]) => {
    const matched = events
      .map((ev) => ({ ev, nullRes: nullByEventKey.get(eventKeyOf(ev)) ?? null }))
      .filter((x): x is { ev: EvaluatedEvent; nullRes: MatchedNullResult } => x.nullRes !== null);

    const evMaxDrops = events
      .map((e) => e.max_drop_ratio)
      .filter((v): v is number => v !== null && Number.isFinite(v));
    const nullMaxDrops = matched
      .map((x) => x.nullRes.max_drop_ratio)
      .filter((v): v is number => v !== null && Number.isFinite(v));
    const pairedMaxDropDiffs = matched
      .filter((x) => x.ev.max_drop_ratio !== null && x.nullRes.max_drop_ratio !== null)
      .map((x) => x.ev.max_drop_ratio! - x.nullRes.max_drop_ratio!);

    const evK0s = events
      .map((e) => e.offset_0_ratio)
      .filter((v): v is number => v !== null && Number.isFinite(v));
    const nullK0s = matched
      .map((x) => x.nullRes.offset_0_ratio)
      .filter((v): v is number => v !== null && Number.isFinite(v));
    const pairedK0Diffs = matched
      .filter((x) => x.ev.offset_0_ratio !== null && x.nullRes.offset_0_ratio !== null)
      .map((x) => x.ev.offset_0_ratio! - x.nullRes.offset_0_ratio!);

    const evMd = summarizeDist(evMaxDrops);
    const nullMd = summarizeDist(nullMaxDrops);
    const evK0 = summarizeDist(evK0s);
    const nullK0 = summarizeDist(nullK0s);

    return {
      n_included_events: events.length,
      n_matched_null: matched.length,
      n_unmatched_no_clean_date: events.length - matched.length,
      max_drop_ratio: {
        event: evMd,
        null: nullMd,
        event_minus_null_median_diff:
          evMd.median !== null && nullMd.median !== null ? round(evMd.median - nullMd.median, 6) : null,
        event_minus_null_mean_diff:
          evMd.mean !== null && nullMd.mean !== null ? round(evMd.mean - nullMd.mean, 6) : null,
        paired_event_minus_null: summarizeDist(pairedMaxDropDiffs),
      },
      k0_ratio_primary: {
        event: evK0,
        null: nullK0,
        event_minus_null_median_diff:
          evK0.median !== null && nullK0.median !== null ? round(evK0.median - nullK0.median, 6) : null,
        event_minus_null_mean_diff:
          evK0.mean !== null && nullK0.mean !== null ? round(evK0.mean - nullK0.mean, 6) : null,
        paired_event_minus_null: summarizeDist(pairedK0Diffs),
      },
      empirical_daily_return_sigma: computeEmpiricalSigma(events),
    };
  };

  // CLEAN_CASH_ONLY & suspected_hidden_bonus audit (with before/after comparison vs TRIAL-0002 <=1 decimal rule)
  const cashSuspectedHiddenAll = cashAll.filter((e) => e.suspected_hidden_bonus);
  const cashSuspectedHiddenInc = cashInc.filter((e) => e.suspected_hidden_bonus);
  const cashNonRoundAll = cashAll.filter((e) => !e.is_round_declared_cash);
  const cashNonRoundInc = cashInc.filter((e) => !e.is_round_declared_cash);
  const cleanCashAll = cashAll.filter((e) => e.is_clean_cash_only);
  const cleanCashInc = cashInc.filter((e) => e.is_clean_cash_only);
  const cleanCashWithFv = cleanCashInc.filter((e) => e.face_value !== null);

  const prevCleanCashAll = cashAll.filter((e) =>
    classifyTaxCover(e.bonus_pct, e.cash_pct).prev_rule_is_clean_cash_only,
  );
  const prevCleanCashInc = cashInc.filter((e) =>
    classifyTaxCover(e.bonus_pct, e.cash_pct).prev_rule_is_clean_cash_only,
  );

  const allIncluded = evaluated.filter((e) => !e.excluded);
  const confoundingNotice =
    'The earlier Class 4 Form A fit was confounded by tax-cover cash and is NOT evidence about cash adjustment.';

  // Track tax-cover reclassification under tolerance widening (±0.002 -> ±0.005)
  const reclassifiedCombinedAll = combAll.filter((e) => {
    const tc = classifyTaxCover(e.bonus_pct, e.cash_pct);
    return !tc.prev_is_tax_cover_0002 && tc.is_tax_cover;
  });
  const reclassifiedCombinedInc = combInc.filter((e) => {
    const tc = classifyTaxCover(e.bonus_pct, e.cash_pct);
    return !tc.prev_is_tax_cover_0002 && tc.is_tax_cover;
  });

  // TRIAL-0004: Post-2026-07-23 same-source Prev. Close vs close[k-1] reference-price check
  // Strictly uses data/prices/*.json for BOTH prev_close_recorded and close_prior.
  const PCT_TOLERANCE = 0.05;
  let allPostPctChecked = 0;
  let allPostPctMatches = 0;
  let allPostPctMismatches = 0;
  let allPostPctMaxAbsDiff = 0;
  const allPostPctSampleMismatches: Array<{
    symbol: string;
    date: string;
    close: number;
    prev_close: number;
    recorded_pct: number;
    recorded_field: string | null;
    computed_pct: number;
    abs_diff: number;
  }> = [];
  for (const [sym, dateMap] of bars.pricesRowBySymbolDate.entries()) {
    for (const [d, row] of dateMap.entries()) {
      if (d <= SCHEMA_BREAK_DATE) continue;
      if (row.close === null || row.prev_close === null || row.pct_change === null) continue;
      const computed = ((row.close - row.prev_close) / row.prev_close) * 100;
      const absDiff = Math.abs(row.pct_change - computed);
      allPostPctChecked++;
      if (absDiff > allPostPctMaxAbsDiff) allPostPctMaxAbsDiff = absDiff;
      if (absDiff <= PCT_TOLERANCE) {
        allPostPctMatches++;
      } else {
        allPostPctMismatches++;
        if (allPostPctSampleMismatches.length < 15) {
          allPostPctSampleMismatches.push({
            symbol: sym,
            date: d,
            close: row.close,
            prev_close: row.prev_close,
            recorded_pct: row.pct_change,
            recorded_field: row.pct_change_field,
            computed_pct: round(computed, 4)!,
            abs_diff: round(absDiff, 4)!,
          });
        }
      }
    }
  }

  const LEDGER_DEFECT_TOLERANCE = 0.0005;
  const LEDGER_DEFECT_HIGH_CONF_TOL = 0.00005;
  const BONUS_CONFIRM_TOLERANCE_RS = 0.01;

  interface RefPriceCheckRow {
    event_class: EventClass;
    instrument_class: InstrumentClass;
    excluded_non_equity: boolean;
    combined_subtype: EvaluatedEvent['combined_subtype'];
    is_clean_cash_only: boolean;
    symbol: string;
    fiscal_year: string | null;
    book_closure_date: string;
    k0_date: string;
    prev_date: string | null;
    prev_schema_version: string | null;
    k0_schema_version: string | null;
    schema_differs: boolean;
    calendar_index_distance: number | null;
    calendar_days_between: number | null;
    estimated_trading_session_distance: number | null;
    duplicate_snapshot_row: boolean;
    next_session_date: string | null;
    next_session_prev_close: number | null;
    next_session_matches_bonus_only_0_01: boolean | null;
    bonus_pct: number | null;
    cash_pct: number | null;
    right_share_ratio_raw: string | null;
    rights_R_forward: number | null;
    rights_R_reverse: number | null;
    rights_sub_forward: number | null;
    rights_sub_reverse: number | null;
    close_prior: number | null;
    prev_close_recorded: number | null;
    close_k0: number | null;
    adjustment: number | null;
    close_prior_over_prev_close_recorded: number | null;
    ref_case: 'EQUAL' | 'LOWER' | 'HIGHER' | 'MISSING_DATA';
    implied_cash_per_share: number | null;
    implied_face_value: number | null;
    expected_prev_close_bonus_only: number | null;
    prev_close_vs_bonus_only_abs_diff: number | null;
    matches_bonus_only_within_0_01: boolean | null;
    suspected_unrecorded_bonus: boolean;
    implied_bonus_k: number | null;
    implied_bonus_ratio_diff: number | null;
    ledger_defect_confidence: 'HIGH' | 'LOW' | null;
    recorded_pct_change: number | null;
    pct_change_field: string | null;
    computed_pct_change: number | null;
    pct_change_abs_diff: number | null;
    pct_change_consistent: boolean | null;
  }

  // Evaluate reference-price check across ALL window-eligible post-2026-07-23 events
  // (both equity-guarded AND non-equity, so we can audit the non-equity CASH_ONLY LOWER rows verbatim).
  const windowEligiblePost = evaluated.filter(
    (ev) =>
      !ev.exclusion_flags.outside_price_calendar &&
      !ev.exclusion_flags.unparseable_rights_ratio &&
      !ev.exclusion_flags.window_spans_vwap &&
      !ev.exclusion_flags.window_spans_schema_break &&
      !ev.exclusion_flags.trading_halt_overlaps_window &&
      !ev.exclusion_flags.fewer_than_2_recorded_sessions &&
      !ev.exclusion_flags.all_ratios_null_close &&
      ev.bc_anchor_date !== null &&
      ev.bc_anchor_date > SCHEMA_BREAK_DATE,
  );

  const TRADING_WEEK_REGIME_CHANGE_DATE = '2026-04-06';

  const countMonFriUtcDaysExclusiveStart = (startIso: string, endIso: string): number => {
    const start = new Date(`${startIso}T00:00:00Z`).getTime();
    const end = new Date(`${endIso}T00:00:00Z`).getTime();
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
    let count = 0;
    for (let t = start + 86400000; t <= end; t += 86400000) {
      const dow = new Date(t).getUTCDay();
      if (dow >= 1 && dow <= 5) count++;
    }
    return count;
  };

  // Regime-aware NEPSE trading-week estimator:
  // Sun-Thu (dow 0..4) before 2026-04-06; Mon-Fri (dow 1..5) on/after 2026-04-06.
  const countRegimeAwareTradingDaysExclusiveStart = (startIso: string, endIso: string): number => {
    const start = new Date(`${startIso}T00:00:00Z`).getTime();
    const end = new Date(`${endIso}T00:00:00Z`).getTime();
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
    let count = 0;
    for (let t = start + 86400000; t <= end; t += 86400000) {
      const dt = new Date(t);
      const iso = dt.toISOString().slice(0, 10);
      const dow = dt.getUTCDay();
      if (iso < TRADING_WEEK_REGIME_CHANGE_DATE) {
        if (dow >= 0 && dow <= 4) count++;
      } else {
        if (dow >= 1 && dow <= 5) count++;
      }
    }
    return count;
  };

  const refCheckRowsAll: RefPriceCheckRow[] = [];
  for (const ev of windowEligiblePost) {
    const k0Date = ev.bc_anchor_date!;
    const anchorIdx = findFirstSessionOnOrAfter(calendar, k0Date);
    const prevIdx = anchorIdx > 0 ? anchorIdx - 1 : -1;
    const prevDate = prevIdx >= 0 ? calendar[prevIdx] : null;
    const nextDate = anchorIdx + 1 < calendar.length ? calendar[anchorIdx + 1] : null;
    const symPriceMap = bars.pricesRowBySymbolDate.get(ev.symbol);
    const k0Row = symPriceMap?.get(k0Date) ?? null;
    const prevRow = prevDate ? (symPriceMap?.get(prevDate) ?? null) : null;
    const nextRow = nextDate ? (symPriceMap?.get(nextDate) ?? null) : null;

    const closePrior = prevRow?.close ?? null;
    const prevCloseRec = k0Row?.prev_close ?? null;
    const closeK0 = k0Row?.close ?? null;
    const prevSchema = prevRow?.schema_version ?? null;
    const k0Schema = k0Row?.schema_version ?? null;
    const schemaDiffers = prevSchema !== null && k0Schema !== null && prevSchema !== k0Schema;
    const calIndexDistance = prevIdx >= 0 ? anchorIdx - prevIdx : null;
    const calDaysBetween = prevDate
      ? Math.round(
          (new Date(`${k0Date}T00:00:00Z`).getTime() - new Date(`${prevDate}T00:00:00Z`).getTime()) /
            86400000,
        )
      : null;
    const estTradingDist = prevDate ? countRegimeAwareTradingDaysExclusiveStart(prevDate, k0Date) : null;
    const duplicateSnapshotRow =
      prevRow !== null &&
      k0Row !== null &&
      prevRow.close !== null &&
      k0Row.close !== null &&
      prevRow.prev_close !== null &&
      k0Row.prev_close !== null &&
      prevRow.close === k0Row.close &&
      prevRow.prev_close === k0Row.prev_close;

    let adjustment: number | null = null;
    let ratioPriorOverPrev: number | null = null;
    let refCase: RefPriceCheckRow['ref_case'] = 'MISSING_DATA';
    let impliedCash: number | null = null;
    let impliedFv: number | null = null;
    let expectedPcBonusOnly: number | null = null;
    let pcVsBonusOnlyAbsDiff: number | null = null;
    let matchesBonusOnly001: boolean | null = null;
    let nextMatchesBonusOnly001: boolean | null = null;
    let suspectedUnrecordedBonus = false;
    let impliedBonusK: number | null = null;
    let impliedBonusRatioDiff: number | null = null;
    let ledgerDefectConfidence: 'HIGH' | 'LOW' | null = null;

    let rightsRFwd: number | null = null;
    let rightsRRev: number | null = null;
    let rightsSubFwd: number | null = null;
    let rightsSubRev: number | null = null;
    if (
      ev.event_class === 'RIGHTS_ONLY' &&
      ev.rights_parsed?.parse_ok &&
      ev.rights_parsed.parsed_existing !== null &&
      ev.rights_parsed.parsed_new !== null &&
      ev.rights_parsed.parsed_existing > 0 &&
      ev.rights_parsed.parsed_new > 0
    ) {
      rightsRFwd = ev.rights_parsed.parsed_new / ev.rights_parsed.parsed_existing;
      rightsRRev = ev.rights_parsed.parsed_existing / ev.rights_parsed.parsed_new;
      if (closePrior !== null && prevCloseRec !== null) {
        rightsSubFwd = round((prevCloseRec * (1 + rightsRFwd) - closePrior) / rightsRFwd, 4);
        rightsSubRev = round((prevCloseRec * (1 + rightsRRev) - closePrior) / rightsRRev, 4);
      }
    }

    if (closePrior !== null && prevCloseRec !== null && prevCloseRec > 0) {
      adjustment = round(closePrior - prevCloseRec, 6)!;
      ratioPriorOverPrev = round(closePrior / prevCloseRec, 8)!;
      if (Math.abs(adjustment) < 0.01) {
        refCase = 'EQUAL';
      } else if (adjustment > 0) {
        refCase = 'LOWER';
        impliedCash = adjustment;
        if (ev.event_class === 'CASH_ONLY' && ev.cash_pct !== null && ev.cash_pct > 0) {
          impliedFv = round((adjustment * 100) / ev.cash_pct, 4);
        }
      } else {
        refCase = 'HIGHER';
      }

      if (ev.event_class === 'COMBINED' && ev.bonus_pct !== null && ev.bonus_pct > 0) {
        expectedPcBonusOnly = round(closePrior / (1 + ev.bonus_pct / 100), 6);
        pcVsBonusOnlyAbsDiff = round(Math.abs(prevCloseRec - expectedPcBonusOnly!), 6);
        matchesBonusOnly001 = pcVsBonusOnlyAbsDiff! <= BONUS_CONFIRM_TOLERANCE_RS;
        if (nextRow?.prev_close !== null && nextRow?.prev_close !== undefined) {
          nextMatchesBonusOnly001 = Math.abs(nextRow.prev_close - expectedPcBonusOnly!) <= BONUS_CONFIRM_TOLERANCE_RS;
        }
      }

      // Ledger-defect detector: ratio within 0.0005 of (1 + k/100) for integer k in 1..50, bonus_pct != k.
      // Confidence: HIGH if diff <= 0.00005, else LOW. NEVER rewrites bonus_pct.
      let bestK: number | null = null;
      let bestDiff = Infinity;
      const rawRatio = closePrior / prevCloseRec;
      for (let k = 1; k <= 50; k++) {
        const diff = Math.abs(rawRatio - (1 + k / 100));
        if (diff < bestDiff) {
          bestDiff = diff;
          bestK = k;
        }
      }
      const recordedBonus = ev.bonus_pct ?? 0;
      if (bestK !== null && bestDiff <= LEDGER_DEFECT_TOLERANCE && Math.abs(recordedBonus - bestK) > 1e-6) {
        suspectedUnrecordedBonus = true;
        impliedBonusK = bestK;
        impliedBonusRatioDiff = round(bestDiff, 6);
        ledgerDefectConfidence = bestDiff <= LEDGER_DEFECT_HIGH_CONF_TOL ? 'HIGH' : 'LOW';
      }
    }

    let computedPct: number | null = null;
    let pctAbsDiff: number | null = null;
    let pctConsistent: boolean | null = null;
    if (closeK0 !== null && prevCloseRec !== null && k0Row?.pct_change !== null && k0Row?.pct_change !== undefined) {
      computedPct = round(((closeK0 - prevCloseRec) / prevCloseRec) * 100, 4);
      pctAbsDiff = round(Math.abs(k0Row.pct_change - computedPct!), 4);
      pctConsistent = pctAbsDiff! <= PCT_TOLERANCE;
    }

    refCheckRowsAll.push({
      event_class: ev.event_class,
      instrument_class: ev.instrument_class,
      excluded_non_equity: ev.excluded_non_equity,
      combined_subtype: ev.combined_subtype,
      is_clean_cash_only: ev.is_clean_cash_only,
      symbol: ev.symbol,
      fiscal_year: ev.fiscal_year,
      book_closure_date: ev.book_closure_date,
      k0_date: k0Date,
      prev_date: prevDate,
      prev_schema_version: prevSchema,
      k0_schema_version: k0Schema,
      schema_differs: schemaDiffers,
      calendar_index_distance: calIndexDistance,
      calendar_days_between: calDaysBetween,
      estimated_trading_session_distance: estTradingDist,
      duplicate_snapshot_row: duplicateSnapshotRow,
      next_session_date: nextDate,
      next_session_prev_close: nextRow?.prev_close ?? null,
      next_session_matches_bonus_only_0_01: nextMatchesBonusOnly001,
      bonus_pct: ev.bonus_pct,
      cash_pct: ev.cash_pct,
      right_share_ratio_raw: ev.rights_parsed?.raw_string ?? null,
      rights_R_forward: rightsRFwd !== null ? round(rightsRFwd, 8) : null,
      rights_R_reverse: rightsRRev !== null ? round(rightsRRev, 8) : null,
      rights_sub_forward: rightsSubFwd,
      rights_sub_reverse: rightsSubRev,
      close_prior: closePrior,
      prev_close_recorded: prevCloseRec,
      close_k0: closeK0,
      adjustment,
      close_prior_over_prev_close_recorded: ratioPriorOverPrev,
      ref_case: refCase,
      implied_cash_per_share: impliedCash,
      implied_face_value: impliedFv,
      expected_prev_close_bonus_only: expectedPcBonusOnly,
      prev_close_vs_bonus_only_abs_diff: pcVsBonusOnlyAbsDiff,
      matches_bonus_only_within_0_01: matchesBonusOnly001,
      suspected_unrecorded_bonus: suspectedUnrecordedBonus,
      implied_bonus_k: impliedBonusK,
      implied_bonus_ratio_diff: impliedBonusRatioDiff,
      ledger_defect_confidence: ledgerDefectConfidence,
      recorded_pct_change: k0Row?.pct_change ?? null,
      pct_change_field: k0Row?.pct_change_field ?? null,
      computed_pct_change: computedPct,
      pct_change_abs_diff: pctAbsDiff,
      pct_change_consistent: pctConsistent,
    });
  }

  const refCheckRows = refCheckRowsAll.filter((r) => !r.excluded_non_equity);
  const refCheckRowsNonEquity = refCheckRowsAll.filter((r) => r.excluded_non_equity);
  const cashOnlyLowerAll = refCheckRowsAll.filter((r) => r.event_class === 'CASH_ONLY' && r.ref_case === 'LOWER');
  const cashOnlyLowerNonEquity = cashOnlyLowerAll.filter((r) => r.excluded_non_equity);
  const cashOnlyLowerEquity = cashOnlyLowerAll.filter((r) => !r.excluded_non_equity);
  const combinedLowerRows = refCheckRows.filter((r) => r.event_class === 'COMBINED' && r.ref_case === 'LOWER');
  const combinedLowerExactBonus = combinedLowerRows.filter((r) => r.matches_bonus_only_within_0_01 === true);
  const combinedLowerNonExact = combinedLowerRows.filter((r) => r.matches_bonus_only_within_0_01 === false);
  const ledgerDefectRows = refCheckRowsAll.filter((r) => r.suspected_unrecorded_bonus);

  // Split 10 non-exact COMBINED LOWER rows by session_distance between prev_date and k0_date.
  const nonExactDistGt1 = combinedLowerNonExact.filter(
    (r) => (r.estimated_trading_session_distance ?? 0) > 1,
  );
  const nonExactDistEq1All = combinedLowerNonExact.filter(
    (r) => (r.estimated_trading_session_distance ?? 0) === 1,
  );
  const nonExactDistEq1DupSnap = nonExactDistEq1All.filter((r) => r.duplicate_snapshot_row);
  const nonExactDistEq1Clean = nonExactDistEq1All.filter((r) => !r.duplicate_snapshot_row);

  // RIGHTS_ONLY post-2026-07-23 reference-based subscription price solve (forward vs reverse).
  const rightsRefRows = refCheckRows.filter(
    (r) => r.event_class === 'RIGHTS_ONLY' && r.rights_sub_forward !== null && r.rights_sub_reverse !== null,
  );
  const summarizeRightsSubs = (vals: number[]) => {
    const within1OfMult10 = vals.filter((v) => Math.abs(v - Math.round(v / 10) * 10) <= 1.0).length;
    return {
      n: vals.length,
      median: round(quantile(vals, 0.5), 4),
      p25: round(quantile(vals, 0.25), 4),
      p75: round(quantile(vals, 0.75), 4),
      min: vals.length > 0 ? round(Math.min(...vals), 4) : null,
      max: vals.length > 0 ? round(Math.max(...vals), 4) : null,
      within_rs1_of_multiple_of_10: within1OfMult10,
      verdict: vals.length < MIN_CLASS_SAMPLE_SIZE ? 'INCONCLUSIVE' : 'EMPIRICAL_EVIDENCE_AVAILABLE',
    };
  };
  const rightsForwardDist = summarizeRightsSubs(rightsRefRows.map((r) => r.rights_sub_forward!));
  const rightsReverseDist = summarizeRightsSubs(rightsRefRows.map((r) => r.rights_sub_reverse!));
  const rightsClusteringDirection =
    rightsRefRows.length < MIN_CLASS_SAMPLE_SIZE
      ? 'INCONCLUSIVE'
      : rightsForwardDist.within_rs1_of_multiple_of_10 > rightsReverseDist.within_rs1_of_multiple_of_10
        ? 'FORWARD (R = new/existing)'
        : rightsReverseDist.within_rs1_of_multiple_of_10 > rightsForwardDist.within_rs1_of_multiple_of_10
          ? 'REVERSE (R = existing/new)'
          : 'TIED';

  const summarizeRefSubset = (rows: RefPriceCheckRow[]) => {
    const equalRows = rows.filter((x) => x.ref_case === 'EQUAL');
    const lowerRows = rows.filter((x) => x.ref_case === 'LOWER');
    const higherRows = rows.filter((x) => x.ref_case === 'HIGHER');
    const missingRows = rows.filter((x) => x.ref_case === 'MISSING_DATA');
    const impliedFvs = lowerRows
      .map((x) => x.implied_face_value)
      .filter((v): v is number => v !== null && Number.isFinite(v));
    const roundBuckets: Record<string, number> = {
      near_10_plus_minus_2: 0,
      near_50_plus_minus_5: 0,
      near_100_plus_minus_10: 0,
      near_1000_plus_minus_100: 0,
      other: 0,
    };
    for (const fv of impliedFvs) {
      if (Math.abs(fv - 10) <= 2) roundBuckets.near_10_plus_minus_2++;
      else if (Math.abs(fv - 50) <= 5) roundBuckets.near_50_plus_minus_5++;
      else if (Math.abs(fv - 100) <= 10) roundBuckets.near_100_plus_minus_10++;
      else if (Math.abs(fv - 1000) <= 100) roundBuckets.near_1000_plus_minus_100++;
      else roundBuckets.other++;
    }
    const nonMissing = rows.length - missingRows.length;
    return {
      n_total: rows.length,
      n_non_missing: nonMissing,
      verdict: nonMissing < MIN_CLASS_SAMPLE_SIZE ? 'INCONCLUSIVE' : 'EMPIRICAL_EVIDENCE_AVAILABLE',
      counts: {
        EQUAL: equalRows.length,
        LOWER: lowerRows.length,
        HIGHER: higherRows.length,
        MISSING_DATA: missingRows.length,
      },
      adjustment_lower_summary: summarize(
        lowerRows.map((x) => x.adjustment!).filter((v) => Number.isFinite(v)),
        4,
      ),
      implied_face_value_summary: summarize(impliedFvs, 4),
      implied_face_value_clusters: roundBuckets,
    };
  };

  const k0PctChecked = refCheckRows.filter((x) => x.pct_change_consistent !== null).length;
  const k0PctMismatches = refCheckRows.filter((x) => x.pct_change_consistent === false);

  const nonEquityByClass: Record<string, number> = {};
  for (const ev of evaluated.filter((e) => e.excluded_non_equity)) {
    const k = `${ev.instrument_class}|${ev.event_class}`;
    nonEquityByClass[k] = (nonEquityByClass[k] ?? 0) + 1;
  }
  const nonEquityWindowEligibleByClass: Record<string, number> = {};
  for (const r of refCheckRowsNonEquity) {
    const k = `${r.instrument_class}|${r.event_class}`;
    nonEquityWindowEligibleByClass[k] = (nonEquityWindowEligibleByClass[k] ?? 0) + 1;
  }

  // TRIAL-0007: Read-only corporate-actions dividend status / revised-entry / NEPSE Price Adjusted alert audit
  const allDivAnnsBySymFy = new Map<string, CalendarEntry[]>();
  for (const e of entries) {
    if (e.event_type !== 'dividend_announcement') continue;
    const sym = typeof e.symbol === 'string' ? e.symbol.trim().toUpperCase() : '';
    const fy = normalizeFiscalYear(e.fiscal_year);
    if (!sym || !fy) continue;
    const k = `${sym}|${fy}`;
    let list = allDivAnnsBySymFy.get(k);
    if (!list) {
      list = [];
      allDivAnnsBySymFy.set(k, list);
    }
    list.push(e);
  }

  const priceAdjustedAlerts = entries
    .filter((e) => e.event_type === 'exchange_alert' && /price adjust/i.test(e.title ?? ''))
    .map((e) => {
      const plainDetails = (e.details ?? '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      const symFromTitle = (e.title ?? '').match(/\(([A-Z0-9]+)\)/i)?.[1]?.toUpperCase() ?? null;
      const symRaw = typeof e.symbol === 'string' && e.symbol.trim() && e.symbol.trim() !== 'N/A'
        ? e.symbol.trim().toUpperCase()
        : symFromTitle;
      const m = plainDetails.match(
        /Adjusted price of.*?is\s*Rs\.?\s*([\d,]+(?:\.\d+)?)\s*for\s*([\d.]+)\s*%\s*Bonus shares?\s*on previous closing price of\s*Rs\.?\s*([\d,]+(?:\.\d+)?)/i,
      );
      return {
        symbol: symRaw,
        date: normalizeIsoDate(e.date ?? e.announced_at),
        title: e.title ?? null,
        details_plain: plainDetails,
        adjusted_price: m ? toFiniteNumber(m[1]) : null,
        bonus_pct_in_alert: m ? toFiniteNumber(m[2]) : null,
        prev_closing_in_alert: m ? toFiniteNumber(m[3]) : null,
      };
    });

  const findPriceAdjustedAlert = (symbol: string, k0Date: string) => {
    const k0Ms = new Date(`${k0Date}T00:00:00Z`).getTime();
    let best: (typeof priceAdjustedAlerts)[number] | null = null;
    let bestDelta = Infinity;
    for (const a of priceAdjustedAlerts) {
      if (a.symbol !== symbol || !a.date) continue;
      const deltaDays = Math.abs(new Date(`${a.date}T00:00:00Z`).getTime() - k0Ms) / 86400000;
      if (deltaDays <= 5 && deltaDays < bestDelta) {
        bestDelta = deltaDays;
        best = a;
      }
    }
    return best;
  };

  const inspectDividendMetadata = (row: RefPriceCheckRow) => {
    const key = `${row.symbol}|${row.fiscal_year ?? ''}`;
    const anns = allDivAnnsBySymFy.get(key) ?? [];
    const distinctBonuses = [
      ...new Set(
        anns
          .map((a) => toFiniteNumber(a.bonus_pct))
          .filter((v): v is number => v !== null),
      ),
    ];
    const hasSecondDifferentBonus = distinctBonuses.length > 1;
    const isProposedOnly =
      anns.length > 0 &&
      anns.every((a) => {
        const approved = normalizeIsoDate(a.approved_date ?? a.approvedDate);
        return approved === null && a.status === 'NotAnnounced';
      });
    const alert = findPriceAdjustedAlert(row.symbol, row.k0_date);
    return {
      symbol: row.symbol,
      fiscal_year: row.fiscal_year,
      k0_date: row.k0_date,
      prev_date: row.prev_date,
      bonus_pct_in_ledger: row.bonus_pct,
      cash_pct_in_ledger: row.cash_pct,
      dividend_entries_same_sym_fy_count: anns.length,
      distinct_bonus_pct_values: distinctBonuses,
      has_second_entry_different_bonus_pct: hasSecondDifferentBonus,
      proposed_only: isProposedOnly,
      dividend_entries: anns.map((a) => ({
        date: normalizeIsoDate(a.date),
        announced_at: normalizeIsoDate(a.announced_at ?? a.announcement_date ?? a.announcementDate),
        status: a.status ?? null,
        source_status: a.source_status ?? null,
        approvedDate: normalizeIsoDate(a.approved_date ?? a.approvedDate),
        bonus_pct: toFiniteNumber(a.bonus_pct),
        cash_pct: toFiniteNumber(a.cash_pct),
      })),
      price_adjusted_alert: alert,
      close_prior_in_prices: row.close_prior,
      prev_close_recorded_in_prices: row.prev_close_recorded,
      expected_prev_close_from_prices: row.expected_prev_close_bonus_only,
      abs_diff_vs_prices_rs: row.prev_close_vs_bonus_only_abs_diff,
      nepse_alert_matches_ledger_bonus_pct:
        alert?.bonus_pct_in_alert !== null && alert?.bonus_pct_in_alert !== undefined && row.bonus_pct !== null
          ? Math.abs(alert.bonus_pct_in_alert - row.bonus_pct) < 1e-6
          : null,
      nepse_alert_matches_recorded_prev_close_0_01:
        alert?.adjusted_price !== null && alert?.adjusted_price !== undefined && row.prev_close_recorded !== null
          ? Math.abs(alert.adjusted_price - row.prev_close_recorded) <= 0.01
          : null,
    };
  };

  const combinedLowerWithMeta = combinedLowerRows.map((r) => ({
    row: r,
    meta: inspectDividendMetadata(r),
    is_stale_anchor: (r.estimated_trading_session_distance ?? 0) > 1,
    is_duplicate_snapshot: r.duplicate_snapshot_row,
  }));
  const proposedOnlyCombLowerCount = combinedLowerWithMeta.filter((x) => x.meta.proposed_only).length;
  const cleanCombLowerExProposedAndStale = combinedLowerWithMeta.filter(
    (x) => !x.meta.proposed_only && !x.is_stale_anchor,
  );
  const cleanCombLowerExProposedStaleExact = cleanCombLowerExProposedAndStale.filter(
    (x) => x.row.matches_bonus_only_within_0_01 === true,
  );
  const cleanCombLowerExProposedStaleDup = cleanCombLowerExProposedAndStale.filter(
    (x) => !x.is_duplicate_snapshot,
  );
  const cleanCombLowerExProposedStaleDupExact = cleanCombLowerExProposedStaleDup.filter(
    (x) => x.row.matches_bonus_only_within_0_01 === true,
  );
  const sbiMakarAudit = ['SBI', 'MAKAR']
    .map((sym) => combinedLowerWithMeta.find((x) => x.row.symbol === sym)?.meta ?? null)
    .filter((x): x is NonNullable<typeof x> => x !== null);
  const allNonExactAlertCheck = combinedLowerWithMeta
    .filter((x) => x.row.matches_bonus_only_within_0_01 === false)
    .map((x) => ({
      symbol: x.row.symbol,
      k0_date: x.row.k0_date,
      bonus_pct_ledger: x.row.bonus_pct,
      bonus_pct_alert: x.meta.price_adjusted_alert?.bonus_pct_in_alert ?? null,
      prev_closing_alert: x.meta.price_adjusted_alert?.prev_closing_in_alert ?? null,
      adjusted_price_alert: x.meta.price_adjusted_alert?.adjusted_price ?? null,
      close_prior_prices: x.row.close_prior,
      prev_close_prices: x.row.prev_close_recorded,
      alert_date: x.meta.price_adjusted_alert?.date ?? null,
      details_plain: x.meta.price_adjusted_alert?.details_plain ?? null,
    }));
  const manduRow = refCheckRowsAll.find((r) => r.symbol === 'MANDU' && r.event_class === 'CASH_ONLY') ?? null;
  const manduAlert = manduRow ? findPriceAdjustedAlert('MANDU', manduRow.k0_date) : null;

  const regimeAuditChangedDistance: Array<Record<string, unknown>> = [];
  const regimeAuditChangedStale: Array<Record<string, unknown>> = [];
  let regimeAuditTrueToFalse = 0;
  let regimeAuditFalseToTrue = 0;
  let regimeAuditPostBreakChangedStale = 0;
  let regimeAuditPreCutoffCount = 0;
  let regimeAuditPostCutoffCount = 0;
  let regimeAuditSpanningCutoffCount = 0;

  for (const ev of allIncluded) {
    if (!ev.bc_anchor_date) continue;
    const k0Date = ev.bc_anchor_date;
    const anchorIdx = findFirstSessionOnOrAfter(calendar, k0Date);
    const prevDate = anchorIdx > 0 ? calendar[anchorIdx - 1] : null;
    if (!prevDate) continue;

    if (k0Date < TRADING_WEEK_REGIME_CHANGE_DATE) regimeAuditPreCutoffCount++;
    else if (prevDate >= TRADING_WEEK_REGIME_CHANGE_DATE) regimeAuditPostCutoffCount++;
    else regimeAuditSpanningCutoffCount++;

    const oldMonFriDist = countMonFriUtcDaysExclusiveStart(prevDate, k0Date);
    const newRegimeDist = countRegimeAwareTradingDaysExclusiveStart(prevDate, k0Date);
    const oldStale = oldMonFriDist > 1;
    const newStale = newRegimeDist > 1;

    if (oldMonFriDist !== newRegimeDist) {
      regimeAuditChangedDistance.push({
        symbol: ev.symbol,
        event_class: ev.event_class,
        book_closure_date: ev.book_closure_date,
        prev_date: prevDate,
        k0_date: k0Date,
        old_mon_fri_dist: oldMonFriDist,
        new_regime_dist: newRegimeDist,
        old_stale_anchor: oldStale,
        new_stale_anchor: newStale,
      });
    }
    if (oldStale !== newStale) {
      if (oldStale && !newStale) regimeAuditTrueToFalse++;
      if (!oldStale && newStale) regimeAuditFalseToTrue++;
      if (k0Date > SCHEMA_BREAK_DATE) regimeAuditPostBreakChangedStale++;
      regimeAuditChangedStale.push({
        symbol: ev.symbol,
        event_class: ev.event_class,
        book_closure_date: ev.book_closure_date,
        prev_date: prevDate,
        k0_date: k0Date,
        old_mon_fri_dist: oldMonFriDist,
        new_regime_dist: newRegimeDist,
        old_stale_anchor: oldStale,
        new_stale_anchor: newStale,
        direction: oldStale && !newStale ? 'STALE_TO_NON_STALE' : 'NON_STALE_TO_STALE',
      });
    }
  }

  const report = {
    schema_version: '1.7',
    generated_at: new Date().toISOString(),
    trial_id: 'TRIAL-0015',
    session_distance_regime_audit: {
      trial_id: 'TRIAL-0015',
      regime_change_date: TRADING_WEEK_REGIME_CHANGE_DATE,
      regime_before: 'Sun-Thu (UTC dow 0..4)',
      regime_on_or_after: 'Mon-Fri (UTC dow 1..5)',
      n_included_events_total: allIncluded.length,
      n_pre_cutoff_events: regimeAuditPreCutoffCount,
      n_post_cutoff_events: regimeAuditPostCutoffCount,
      n_spanning_cutoff_events: regimeAuditSpanningCutoffCount,
      n_events_changed_distance_value: regimeAuditChangedDistance.length,
      n_events_changed_stale_anchor_status: regimeAuditChangedStale.length,
      stale_to_non_stale_count: regimeAuditTrueToFalse,
      non_stale_to_stale_count: regimeAuditFalseToTrue,
      post_2026_07_23_changed_stale_count: regimeAuditPostBreakChangedStale,
      changed_stale_anchor_events: regimeAuditChangedStale,
    },
    input_snapshot: buildInputSnapshot({
      rootDir: ROOT_DIR,
      inputPaths: [DAILY_DIR, PRICES_DIR, CALENDAR_PATH, MASTER_PATH],
    }),
    evidence_only: true,
    config_modified: false,
    confounding_notice: confoundingNotice,
    hidden_bonus_rationale: HIDDEN_BONUS_RATIONALE,
    max_drop_interpretation_warning: MAX_DROP_WARNING,
    note: `${confoundingNotice} ${MAX_DROP_WARNING} ${HIDDEN_BONUS_RATIONALE} Evidence for the Architect only. NO formula written into any config. close stays NULL when source lacks Close (never aliased to LTP). face_value is never assumed to be Rs 100.`,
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
      rationale: HIDDEN_BONUS_RATIONALE,
      formula: 'tax_cover_ratio = cash_pct * 19 / bonus_pct (bonus > 0); is_tax_cover = |cash_pct - bonus_pct/19| <= 0.005 (was < 0.002); is_round_declared_cash = <=2 decimals; suspected_hidden_bonus = (bonus_pct == 0 && cash_pct > 0 && !is_round_declared_cash && |cash_pct * 19 - round(cash_pct * 19)| <= 0.01)',
      tolerance_change_0002_to_0005: {
        reclassified_candidates_count: reclassifiedCombinedAll.length,
        reclassified_included_count: reclassifiedCombinedInc.length,
        reclassified_candidates: reclassifiedCombinedAll.map((e) => ({
          symbol: e.symbol,
          fiscal_year: e.fiscal_year,
          book_closure_date: e.book_closure_date,
          bonus_pct: e.bonus_pct,
          cash_pct: e.cash_pct,
          diff_from_bonus_div_19: round(Math.abs((e.cash_pct ?? 0) - (e.bonus_pct ?? 0) / 19), 6),
          included: !e.excluded,
        })),
      },
      combined_total: { n_candidates: combAll.length, n_included: combInc.length },
      tax_cover_combined: { n_candidates: combTaxCoverAll.length, n_included: combTaxCoverInc.length },
      genuine_cash_combined: { n_candidates: combGenuineAll.length, n_included: combGenuineInc.length },
      cash_only_total: { n_candidates: cashAll.length, n_included: cashInc.length },
      cash_only_suspected_hidden_bonus: { n_candidates: cashSuspectedHiddenAll.length, n_included: cashSuspectedHiddenInc.length },
      cash_only_non_round_gt_2_decimals: { n_candidates: cashNonRoundAll.length, n_included: cashNonRoundInc.length },
      clean_cash_only_before_trial_0002: {
        n_candidates: prevCleanCashAll.length,
        n_included: prevCleanCashInc.length,
      },
      clean_cash_only_after_trial_0003: {
        n_candidates: cleanCashAll.length,
        n_included: cleanCashInc.length,
        n_with_face_value: cleanCashWithFv.length,
      },
    },
    instrument_class_guard: {
      excluded_classes: [...EXCLUDED_NON_EQUITY_CLASSES],
      candidates_excluded_count: evaluated.filter((e) => e.excluded_non_equity).length,
      candidates_excluded_by_instrument_and_event_class: nonEquityByClass,
      post_2026_07_23_window_eligible_excluded_count: refCheckRowsNonEquity.length,
      post_2026_07_23_excluded_by_instrument_and_event_class: nonEquityWindowEligibleByClass,
      cash_only_lower_non_equity_audit: {
        all_instruments_cash_only_lower_count: cashOnlyLowerAll.length,
        non_equity_count: cashOnlyLowerNonEquity.length,
        equity_remaining_count: cashOnlyLowerEquity.length,
        non_equity_rows: cashOnlyLowerNonEquity.map((r) => ({
          symbol: r.symbol,
          instrument_class: r.instrument_class,
          k0_date: r.k0_date,
          cash_pct: r.cash_pct,
          close_prior: r.close_prior,
          prev_close_recorded: r.prev_close_recorded,
          adjustment: r.adjustment,
          implied_face_value: r.implied_face_value,
        })),
        equity_remaining_rows: cashOnlyLowerEquity.map((r) => ({
          symbol: r.symbol,
          instrument_class: r.instrument_class,
          k0_date: r.k0_date,
          cash_pct: r.cash_pct,
          close_prior: r.close_prior,
          prev_close_recorded: r.prev_close_recorded,
          adjustment: r.adjustment,
          implied_face_value: r.implied_face_value,
          suspected_unrecorded_bonus: r.suspected_unrecorded_bonus,
          implied_bonus_k: r.implied_bonus_k,
        })),
      },
    },
    ledger_defect_detector: {
      rule: 'close_prior / prev_close_recorded within 0.0005 of (1 + k/100) for integer k in 1..50, AND bonus_pct != k. Confidence: HIGH if diff <= 0.00005, else LOW. Never rewrites bonus_pct.',
      tolerance: LEDGER_DEFECT_TOLERANCE,
      high_confidence_tolerance: LEDGER_DEFECT_HIGH_CONF_TOL,
      bonus_pct_rewritten: false,
      checked_non_missing_events: refCheckRowsAll.filter((r) => r.close_prior_over_prev_close_recorded !== null).length,
      suspected_unrecorded_bonus_count: ledgerDefectRows.length,
      high_confidence_count: ledgerDefectRows.filter((r) => r.ledger_defect_confidence === 'HIGH').length,
      low_confidence_count: ledgerDefectRows.filter((r) => r.ledger_defect_confidence === 'LOW').length,
      rows: ledgerDefectRows.map((r) => ({
        symbol: r.symbol,
        instrument_class: r.instrument_class,
        event_class: r.event_class,
        fiscal_year: r.fiscal_year,
        book_closure_date: r.book_closure_date,
        k0_date: r.k0_date,
        bonus_pct_recorded: r.bonus_pct,
        cash_pct_recorded: r.cash_pct,
        close_prior: r.close_prior,
        prev_close_recorded: r.prev_close_recorded,
        ratio: r.close_prior_over_prev_close_recorded,
        implied_bonus_k: r.implied_bonus_k,
        ratio_diff_from_1_plus_k_pct: r.implied_bonus_ratio_diff,
        confidence: r.ledger_defect_confidence,
        duplicate_snapshot_row: r.duplicate_snapshot_row,
      })),
    },
    reference_field_coverage_constraint: {
      statement: 'prev_close is available ONLY after 2026-07-23; the 5Y data/history/daily/ candle archive has NO reference field.',
      daily_history_has_prev_close: false,
      prices_prev_close_available_after: SCHEMA_BREAK_DATE,
      max_achievable_n_local: {
        all_instruments_window_eligible: refCheckRowsAll.length,
        all_instruments_non_missing_prev_close: refCheckRowsAll.filter((r) => r.ref_case !== 'MISSING_DATA').length,
        equity_only_window_eligible: refCheckRows.length,
        equity_only_non_missing_prev_close: refCheckRows.filter((r) => r.ref_case !== 'MISSING_DATA').length,
        note: 'Upper bound grows only as new post-2026-07-23 daily snapshots are collected (Actions archive had 7 additional events on 2026-12-29 beyond local 2026-12-25).',
      },
      rights_structural_limit: {
        statement: 'Reference-based RIGHTS_ONLY solving requires prev_close (available ONLY after 2026-07-23). The 5Y data/history/daily/ candle archive lacks prev_close, and 0 of 312 RIGHTS_ONLY book_closure candidates occur on or after 2026-05-27. Therefore reference-based rights solving is structurally bounded to n=0 on the landed archive (INCONCLUSIVE) and can only accumulate from future post-2026-07-23 rights book closures.',
        total_rights_candidates: rightsAll.length,
        rights_candidates_on_or_after_2026_05_27: rightsAll.filter((e) => e.book_closure_date >= '2026-05-27').length,
        rights_post_2026_07_23_with_prev_close: rightsRefRows.length,
        verdict: 'INCONCLUSIVE',
      },
    },
    clean_anchor_audit_sbi_makar: {
      hypothesis: 'The ledger carries a PROPOSED bonus_pct differing from the APPROVED bonus_pct used by NEPSE to adjust prev_close.',
      bonus_pct_rewritten: false,
      proposed_only_rule: 'approvedDate == null && status == "NotAnnounced"',
      note: 'Local corporate-actions.json predates the fetch-calendar.ts edit capturing approved_date, so approvedDate is null on all dividend entries; status/source_status are both "Closed" (not "NotAnnounced"). NEPSE own Price Adjusted exchange_alert notices confirm bonus_pct matches 100% and explain both Rs 2-3 diffs via prior closing price mismatch in viking303 CSV.',
      rows: sbiMakarAudit,
      all_10_non_exact_price_adjusted_alerts: allNonExactAlertCheck,
      mandu_price_adjusted_alert: manduAlert,
    },
    rights_only_reference_solve_post_2026_07_23: {
      description: 'Post-2026-07-23 reference-based subscription price solve: sub = (prev_close_recorded * (1 + R) - close_prior) / R. Forward uses R = new/existing; reverse uses R = existing/new.',
      n_candidates_total: rightsAll.length,
      n_post_2026_07_23_non_missing: rightsRefRows.length,
      verdict: rightsRefRows.length < MIN_CLASS_SAMPLE_SIZE ? 'INCONCLUSIVE' : 'EMPIRICAL_EVIDENCE_AVAILABLE',
      clustering_direction: rightsClusteringDirection,
      forward_new_over_existing: rightsForwardDist,
      reverse_existing_over_new: rightsReverseDist,
      rows: rightsRefRows.map((r) => ({
        symbol: r.symbol,
        k0_date: r.k0_date,
        right_share_ratio_raw: r.right_share_ratio_raw,
        R_forward: r.rights_R_forward,
        R_reverse: r.rights_R_reverse,
        close_prior: r.close_prior,
        prev_close_recorded: r.prev_close_recorded,
        sub_forward: r.rights_sub_forward,
        sub_reverse: r.rights_sub_reverse,
      })),
    },
    reference_price_check_post_2026_07_23: {
      description: 'Same-source data/prices comparison at k=0 (strictly after 2026-07-23): adjustment = close[k-1] - row["Prev. Close"]. Equity-guarded by default; all-instruments audit preserved separately.',
      overall_equity_only: summarizeRefSubset(refCheckRows),
      overall_all_instruments: summarizeRefSubset(refCheckRowsAll),
      by_class: {
        CASH_ONLY: summarizeRefSubset(refCheckRows.filter((x) => x.event_class === 'CASH_ONLY')),
        CLEAN_CASH_ONLY: summarizeRefSubset(refCheckRows.filter((x) => x.is_clean_cash_only)),
        COMBINED: summarizeRefSubset(refCheckRows.filter((x) => x.event_class === 'COMBINED')),
        TAX_COVER_COMBINED: summarizeRefSubset(refCheckRows.filter((x) => x.combined_subtype === 'tax_cover_combined')),
        GENUINE_CASH_COMBINED: summarizeRefSubset(refCheckRows.filter((x) => x.combined_subtype === 'genuine_cash_combined')),
        BONUS_ONLY: summarizeRefSubset(refCheckRows.filter((x) => x.event_class === 'BONUS_ONLY')),
        RIGHTS_ONLY: summarizeRefSubset(refCheckRows.filter((x) => x.event_class === 'RIGHTS_ONLY')),
      },
      by_class_all_instruments: {
        CASH_ONLY: summarizeRefSubset(refCheckRowsAll.filter((x) => x.event_class === 'CASH_ONLY')),
        CLEAN_CASH_ONLY: summarizeRefSubset(refCheckRowsAll.filter((x) => x.is_clean_cash_only)),
        COMBINED: summarizeRefSubset(refCheckRowsAll.filter((x) => x.event_class === 'COMBINED')),
        TAX_COVER_COMBINED: summarizeRefSubset(refCheckRowsAll.filter((x) => x.combined_subtype === 'tax_cover_combined')),
        GENUINE_CASH_COMBINED: summarizeRefSubset(refCheckRowsAll.filter((x) => x.combined_subtype === 'genuine_cash_combined')),
        BONUS_ONLY: summarizeRefSubset(refCheckRowsAll.filter((x) => x.event_class === 'BONUS_ONLY')),
        RIGHTS_ONLY: summarizeRefSubset(refCheckRowsAll.filter((x) => x.event_class === 'RIGHTS_ONLY')),
      },
      combined_lower_bonus_formula_confirmation: {
        rule: '|prev_close_recorded - close_prior / (1 + bonus_pct / 100)| <= Rs 0.01',
        tolerance_rs: BONUS_CONFIRM_TOLERANCE_RS,
        n_combined_lower: combinedLowerRows.length,
        n_exact_match_within_0_01: combinedLowerExactBonus.length,
        n_non_exact: combinedLowerNonExact.length,
        clean_confirmation_excluding_proposed_and_stale: {
          proposed_only_excluded_count: proposedOnlyCombLowerCount,
          stale_anchor_distance_gt_1_excluded_count: combinedLowerWithMeta.filter((x) => x.is_stale_anchor).length,
          stale_anchor_non_exact_count: nonExactDistGt1.length,
          stale_anchor_exact_count: combinedLowerWithMeta.filter((x) => x.is_stale_anchor && x.row.matches_bonus_only_within_0_01 === true).length,
          clean_denominator: cleanCombLowerExProposedAndStale.length,
          exact_match_count: cleanCombLowerExProposedStaleExact.length,
          exact_match_rate:
            cleanCombLowerExProposedAndStale.length > 0
              ? round(cleanCombLowerExProposedStaleExact.length / cleanCombLowerExProposedAndStale.length, 4)
              : null,
          also_excluding_duplicate_snapshots: {
            duplicate_snapshots_excluded_count: nonExactDistEq1DupSnap.length,
            clean_denominator: cleanCombLowerExProposedStaleDup.length,
            exact_match_count: cleanCombLowerExProposedStaleDupExact.length,
            exact_match_rate:
              cleanCombLowerExProposedStaleDup.length > 0
                ? round(cleanCombLowerExProposedStaleDupExact.length / cleanCombLowerExProposedStaleDup.length, 4)
                : null,
          },
        },
        non_exact_session_distance_split: {
          note: 'calendar_index_distance is 1 by construction (prev_date = calendar[anchorIdx-1]); estimated_trading_session_distance is regime-aware (Sun-Thu before 2026-04-06, Mon-Fri on/after 2026-04-06) over (prev_date, k0_date]. Also flags duplicate_snapshot_row.',
          distance_gt_1_stale_anchor_confirmed_count: nonExactDistGt1.length,
          distance_eq_1_total_count: nonExactDistEq1All.length,
          distance_eq_1_duplicate_snapshot_count: nonExactDistEq1DupSnap.length,
          distance_eq_1_clean_consecutive_formula_refuted_count: nonExactDistEq1Clean.length,
        },
        non_exact_rows: combinedLowerNonExact.map((r) => ({
          symbol: r.symbol,
          combined_subtype: r.combined_subtype,
          k0_date: r.k0_date,
          prev_date: r.prev_date,
          prev_schema_version: r.prev_schema_version,
          k0_schema_version: r.k0_schema_version,
          schema_differs: r.schema_differs,
          calendar_index_distance: r.calendar_index_distance,
          calendar_days_between: r.calendar_days_between,
          estimated_trading_session_distance: r.estimated_trading_session_distance,
          duplicate_snapshot_row: r.duplicate_snapshot_row,
          next_session_date: r.next_session_date,
          next_session_prev_close: r.next_session_prev_close,
          next_session_matches_bonus_only_0_01: r.next_session_matches_bonus_only_0_01,
          bonus_pct: r.bonus_pct,
          cash_pct: r.cash_pct,
          close_prior: r.close_prior,
          prev_close_recorded: r.prev_close_recorded,
          expected_prev_close_bonus_only: r.expected_prev_close_bonus_only,
          abs_diff_rs: r.prev_close_vs_bonus_only_abs_diff,
          classification:
            (r.estimated_trading_session_distance ?? 0) > 1
              ? 'STALE_ANCHOR_DISTANCE_GT_1'
              : r.duplicate_snapshot_row
                ? 'DUPLICATE_SNAPSHOT_ROW'
                : 'FORMULA_FAILS_CONSECUTIVE_SESSION',
        })),
      },
      internal_consistency_pct_change: {
        note: 'Post-2026-07-23 viking303 CSV uses "Diff %" and sharehub-live-v1 uses "pct_change" (no literal "%Change" column). Tolerance: ±0.05 percentage points.',
        all_post_2026_07_23_rows: {
          checked: allPostPctChecked,
          matches: allPostPctMatches,
          mismatches: allPostPctMismatches,
          max_abs_diff_pct_pts: round(allPostPctMaxAbsDiff, 4),
          sample_mismatches: allPostPctSampleMismatches,
        },
        k0_event_rows: {
          checked: k0PctChecked,
          mismatches: k0PctMismatches.length,
          mismatch_rows: k0PctMismatches,
        },
      },
      rows: refCheckRowsAll,
    },
    matched_null_control: {
      warning: MAX_DROP_WARNING,
      pseudo_event_rule: `Same symbol, no corporate action (dividend/book_closure/rights/lock_in/halt/resumption) within +/-${NULL_ACTION_BUFFER_SESSIONS} trading sessions, identical +/-${SCAN_HALF_WIDTH} session scan, deterministic selection closest to event anchor date.`,
      by_class: {
        ALL_INCLUDED: buildNullComparison(allIncluded),
        CASH_ONLY: buildNullComparison(cashInc),
        CLEAN_CASH_ONLY: buildNullComparison(cleanCashInc),
        BONUS_ONLY: buildNullComparison(bonusInc),
        RIGHTS_ONLY: buildNullComparison(rightsInc),
        COMBINED: buildNullComparison(combInc),
        TAX_COVER_COMBINED: buildNullComparison(combTaxCoverInc),
        GENUINE_CASH_COMBINED: buildNullComparison(combGenuineInc),
      },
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
        description: 'CLEAN_CASH_ONLY: bonus_pct == 0, cash_pct > 0, NOT is_tax_cover, NOT suspected_hidden_bonus, and cash_pct has two decimal places or fewer.',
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
        trial_id: 'TRIAL-0015',
        clean_confirmation_excluding_proposed_and_stale:
          report.reference_price_check_post_2026_07_23.combined_lower_bonus_formula_confirmation
            .clean_confirmation_excluding_proposed_and_stale,
        rights_structural_limit: report.reference_field_coverage_constraint.rights_structural_limit,
        clean_anchor_audit_sbi_makar: report.clean_anchor_audit_sbi_makar.rows,
        mandu_price_adjusted_alert: report.clean_anchor_audit_sbi_makar.mandu_price_adjusted_alert,
        all_10_non_exact_price_adjusted_alerts_count:
          report.clean_anchor_audit_sbi_makar.all_10_non_exact_price_adjusted_alerts.filter(
            (x) => x.details_plain !== null,
          ).length,
      },
      null,
      2,
    ),
  );
}

main();
