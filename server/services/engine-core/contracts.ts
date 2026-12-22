/**
 * DATA CONTRACTS — engine-core (Phase 0)
 * ------------------------------------------------------------------
 * Typed schemas + runtime validators for every dataset the engine
 * consumes. The rule: NOTHING enters the feature layer without
 * passing its contract. Contracts encode domain knowledge Prisma
 * cannot: OHLC consistency, Saturday closure, floorsheet amount
 * arithmetic, symbol grammar, event typing.
 *
 * Validators return a Validation<T> (never throw), so a bad row is
 * QUARANTINED with a reason, not dropped silently. Coverage and
 * rejection counts feed SourceHealth — a source that starts failing
 * its own contract is a distribution-drift alarm, not a bug.
 *
 * Framework-free, dependency-free, client-safe (no node imports).
 * Field names deliberately mirror the Prisma models (businessDate,
 * qty/rate/amount, buyerBroker/sellerBroker) so rows flow 1:1.
 */

import { isOntologyCode, type OntologyCode } from './ontology';

export type Validation<T> = { ok: true; value: T } | { ok: false; errors: string[] };

/* ------------------------------------------------------------------ */
/* Shared primitives                                                    */
/* ------------------------------------------------------------------ */

export interface EventSource {
  name: string;
  url?: string;
  retrievedAt: string; // ISO date-time
}

function isFiniteNumber(x: unknown): x is number {
  return typeof x === 'number' && Number.isFinite(x);
}

function asTrimmedString(x: unknown): string | null {
  if (typeof x !== 'string') return null;
  const t = x.trim();
  return t.length > 0 ? t : null;
}

/** Strict YYYY-MM-DD. */
export function isIsoDate(s: unknown): s is string {
  if (typeof s !== 'string') return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/**
 * NEPSE trades Sunday–Friday; Saturday is the hard closure.
 * A "daily bar" dated Saturday is a data bug, full stop.
 */
export function isTradingDayDate(s: string): boolean {
  const [y, m, d] = s.split('-').map(Number);
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return day !== 6; // 6 = Saturday
}

/** NEPSE symbol grammar: uppercase alphanumerics plus '/' and '-'
 *  (e.g. GBILD86/87, MND84/85, HIDCLP). */
const SYMBOL_RE = /^[A-Z0-9][A-Z0-9\/\-]{0,19}$/;

export function isValidSymbol(s: unknown): boolean {
  return typeof s === 'string' && SYMBOL_RE.test(s);
}

function errorsFor(x: unknown, ...errs: string[]): string[] {
  return errs.length > 0 ? errs : [`invalid value: ${safeDescribe(x)}`];
}

function safeDescribe(x: unknown): string {
  if (x === null) return 'null';
  if (x === undefined) return 'undefined';
  if (typeof x === 'object') return JSON.stringify(String(x));
  return String(x);
}

/* ------------------------------------------------------------------ */
/* DailyBar — aligns with Prisma model DailyBar                         */
/* ------------------------------------------------------------------ */

export interface DailyBar {
  symbol: string;
  businessDate: string; // YYYY-MM-DD (NPT)
  open: number | null;
  high: number;
  low: number;
  close: number;
  volume: number;
  turnover: number; // totalTradedValue, NPR
  trades?: number;
  securityId?: number;
}

export function validateDailyBar(raw: unknown): Validation<DailyBar> {
  const errs: string[] = [];
  const r = raw as Record<string, unknown>;

  const symbol = asTrimmedString(r.symbol);
  if (!symbol) errs.push('missing symbol');
  else if (!isValidSymbol(symbol.toUpperCase())) errs.push(`bad symbol grammar: ${symbol}`);

  const businessDate = asTrimmedString(r.businessDate);
  if (!businessDate) errs.push('missing businessDate');
  else {
    if (!isIsoDate(businessDate)) errs.push(`bad businessDate format: ${businessDate}`);
    else if (!isTradingDayDate(businessDate)) errs.push(`businessDate is a Saturday: ${businessDate}`);
  }

  const high = r.high;
  const low = r.low;
  const close = r.close;
  const open = r.open ?? null;
  if (!isFiniteNumber(high) || high <= 0) errs.push(`bad high: ${safeDescribe(high)}`);
  if (!isFiniteNumber(low) || low <= 0) errs.push(`bad low: ${safeDescribe(low)}`);
  if (!isFiniteNumber(close) || close <= 0) errs.push(`bad close: ${safeDescribe(close)}`);
  if (open != null && !isFiniteNumber(open)) errs.push('bad open');
  if (open != null && isFiniteNumber(open) && open <= 0) errs.push(`bad open: ${open}`);

  if (isFiniteNumber(high) && isFiniteNumber(low) && high < low) errs.push(`high < low: ${high} < ${low}`);
  if (isFiniteNumber(high) && isFiniteNumber(close) && close > high) errs.push(`close > high: ${close} > ${high}`);
  if (isFiniteNumber(low) && isFiniteNumber(close) && close < low) errs.push(`close < low: ${close} < ${low}`);
  if (open != null && isFiniteNumber(open) && isFiniteNumber(high) && open > high) errs.push('open > high');
  if (open != null && isFiniteNumber(open) && isFiniteNumber(low) && open < low) errs.push('open < low');

  const volume = r.volume;
  if (!isFiniteNumber(volume) || volume < 0) errs.push(`bad volume: ${safeDescribe(volume)}`);
  const turnover = r.turnover ?? r.value;
  if (!isFiniteNumber(turnover) || turnover < 0) errs.push(`bad turnover: ${safeDescribe(turnover)}`);
  if (isFiniteNumber(volume) && isFiniteNumber(turnover) && volume > 0 && turnover <= 0) {
    errs.push('volume > 0 but turnover = 0');
  }

  const trades = r.trades;
  if (trades != null && (!Number.isFinite(Number(trades)) || Number(trades) < 0)) errs.push('bad trades count');

  if (errs.length > 0) return { ok: false, errors: errs };

  return {
    ok: true,
    value: {
      symbol: symbol !== null ? symbol.toUpperCase() : '',
      businessDate: businessDate as string,
      open: open != null && isFiniteNumber(open) ? open : null,
      high: high as number,
      low: low as number,
      close: close as number,
      volume: volume as number,
      turnover: turnover as number,
      trades: trades != null ? Math.trunc(Number(trades)) : undefined,
      securityId: isFiniteNumber(r.securityId) ? (r.securityId as number) : undefined,
    },
  };
}

/* ------------------------------------------------------------------ */
/* FloorsheetTrade — aligns with Prisma model FloorsheetTrade          */
/* ------------------------------------------------------------------ */

export interface FloorsheetTrade {
  contractId: string; // stringified BigInt — JSON-safe
  symbol: string;
  qty: number;
  rate: number;
  amount: number;
  buyerBroker: number | null; // null while masked intraday
  sellerBroker: number | null;
  businessDate: string;
  tradeTime: string | null;
}

/** amount ≈ qty × rate. NEPSE floorsheets compute amount exactly;
 *  tolerance covers paisa rounding on thin trades. */
const AMOUNT_TOL_ABS = 0.01;
const AMOUNT_TOL_REL = 0.005;

export function validateFloorsheetTrade(raw: unknown): Validation<FloorsheetTrade> {
  const errs: string[] = [];
  const r = raw as Record<string, unknown>;

  const contractId =
    r.contractId != null ? String(r.contractId) : asTrimmedString(r.contractId);
  if (!contractId) errs.push('missing contractId');

  const symbol = asTrimmedString(r.symbol);
  if (!symbol) errs.push('missing symbol');
  else if (!isValidSymbol(symbol.toUpperCase())) errs.push(`bad symbol grammar: ${symbol}`);

  const businessDate = asTrimmedString(r.businessDate);
  if (!businessDate) errs.push('missing businessDate');
  else if (!isIsoDate(businessDate)) errs.push(`bad businessDate: ${businessDate}`);

  const qty = r.qty;
  const rate = r.rate;
  const amount = r.amount;
  if (!isFiniteNumber(qty) || qty <= 0 || !Number.isInteger(qty)) errs.push(`bad qty: ${safeDescribe(qty)}`);
  if (!isFiniteNumber(rate) || rate <= 0) errs.push(`bad rate: ${safeDescribe(rate)}`);
  if (!isFiniteNumber(amount) || amount <= 0) errs.push(`bad amount: ${safeDescribe(amount)}`);

  if (isFiniteNumber(qty) && isFiniteNumber(rate) && isFiniteNumber(amount)) {
    const expected = qty * rate;
    const tol = Math.max(AMOUNT_TOL_ABS, AMOUNT_TOL_REL * expected);
    if (Math.abs(amount - expected) > tol) {
      errs.push(`amount arithmetic: ${amount} vs qty*rate=${expected.toFixed(2)}`);
    }
  }

  const buyerBroker = r.buyerBroker ?? null;
  const sellerBroker = r.sellerBroker ?? null;
  if (buyerBroker != null && !isFiniteNumber(Number(buyerBroker))) errs.push('bad buyerBroker');
  if (sellerBroker != null && !isFiniteNumber(Number(sellerBroker))) errs.push('bad sellerBroker');
  if (buyerBroker != null && sellerBroker != null && Number(buyerBroker) === Number(sellerBroker)) {
    // self-trade through same broker desk is legal in NEPSE, so warn softly:
    // contract passes, but flag via field on the caller's side if needed.
  }

  const tradeTime = asTrimmedString(r.tradeTime ?? null);

  if (errs.length > 0) return { ok: false, errors: errs };

  return {
    ok: true,
    value: {
      contractId: contractId as string,
      symbol: (symbol as string).toUpperCase(),
      qty: qty as number,
      rate: rate as number,
      amount: amount as number,
      buyerBroker: buyerBroker != null ? Math.trunc(Number(buyerBroker)) : null,
      sellerBroker: sellerBroker != null ? Math.trunc(Number(sellerBroker)) : null,
      businessDate: businessDate as string,
      tradeTime: tradeTime ?? null,
    },
  };
}

/* ------------------------------------------------------------------ */
/* CorporateEvent — the ontology made concrete                          */
/* ------------------------------------------------------------------ */

export interface CorporateEvent {
  eventId: string; // stable id: sha1-ish of source+symbol+date+code by caller
  type: OntologyCode;
  symbol: string | null; // null for market-wide regulatory events
  announcedAt: string; // YYYY-MM-DD the notice appeared
  eventDate: string | null; // YYYY-MM-DD the event takes/became effective
  effectiveAt: string | null;
  fields: Record<string, number | string>; // ratio, amounts, parties, ...
  source: EventSource;
  /** unresolved notice text kept for audit + future grammar tuning */
  rawText?: string;
}

export function validateCorporateEvent(raw: unknown): Validation<CorporateEvent> {
  const errs: string[] = [];
  const r = raw as Record<string, unknown>;

  const eventId = asTrimmedString(r.eventId);
  if (!eventId) errs.push('missing eventId');

  if (!isOntologyCode(r.type)) errs.push(`unknown event type: ${safeDescribe(r.type)}`);

  const symbolRaw = asTrimmedString(r.symbol);
  const symbol = symbolRaw ? symbolRaw.toUpperCase() : null;
  if (symbol && !isValidSymbol(symbol)) errs.push(`bad symbol grammar: ${symbol}`);

  const announcedAt = asTrimmedString(r.announcedAt);
  if (!announcedAt) errs.push('missing announcedAt');
  else if (!isIsoDate(announcedAt)) errs.push(`bad announcedAt: ${announcedAt}`);

  const eventDate = asTrimmedString(r.eventDate ?? null);
  if (eventDate && !isIsoDate(eventDate)) errs.push(`bad eventDate: ${eventDate}`);
  const effectiveAt = asTrimmedString(r.effectiveAt ?? null);
  if (effectiveAt && !isIsoDate(effectiveAt)) errs.push(`bad effectiveAt: ${effectiveAt}`);

  if (announcedAt && eventDate && isIsoDate(announcedAt) && isIsoDate(eventDate) && eventDate < announcedAt) {
    errs.push(`eventDate ${eventDate} before announcedAt ${announcedAt}`);
  }

  if (r.fields != null && typeof r.fields !== 'object') errs.push('fields must be an object');
  if (r.fields != null && typeof r.fields === 'object' && Array.isArray(r.fields)) {
    errs.push('fields must be an object, not array');
  }

  const src = r.source as Record<string, unknown> | undefined;
  const srcName = src ? asTrimmedString(src.name) : null;
  if (!srcName) errs.push('missing source.name');
  const srcRetrieved = src ? asTrimmedString(src.retrievedAt) : null;
  if (src && !srcRetrieved) errs.push('missing source.retrievedAt');
  else if (src && srcRetrieved && !isIsoDate(srcRetrieved.slice(0, 10))) {
    errs.push(`bad source.retrievedAt: ${srcRetrieved}`);
  }

  const rawText = asTrimmedString(r.rawText ?? null);

  if (errs.length > 0) return { ok: false, errors: errs };

  const fields =
    r.fields != null && typeof r.fields === 'object' && !Array.isArray(r.fields)
      ? (r.fields as Record<string, number | string>)
      : {};

  return {
    ok: true,
    value: {
      eventId: eventId as string,
      type: r.type as OntologyCode,
      symbol,
      announcedAt: announcedAt as string,
      eventDate: eventDate ?? null,
      effectiveAt: effectiveAt ?? null,
      fields,
      source: {
        name: srcName as string,
        url: (src ? asTrimmedString(src.url ?? undefined) : undefined) ?? undefined,
        retrievedAt: (srcRetrieved as string) ?? '',
      },
      rawText: rawText ?? undefined,
    },
  };
}

/* ------------------------------------------------------------------ */
/* MacroPoint — NRB rates, margin balance, remittance, NIFTY/WTI, ...   */
/* ------------------------------------------------------------------ */

export interface MacroPoint {
  series: string; // e.g. 'NRB_CD_RATE' | 'MARGIN_BALANCE' | 'NIFTY_CLOSE'
  businessDate: string;
  value: number;
  unit: string; // 'pct' | 'NPR_bn' | 'index' | 'USD' | ...
  source: EventSource;
}

export function validateMacroPoint(raw: unknown): Validation<MacroPoint> {
  const errs: string[] = [];
  const r = raw as Record<string, unknown>;

  const series = asTrimmedString(r.series);
  if (!series) errs.push('missing series');

  const businessDate = asTrimmedString(r.businessDate);
  if (!businessDate) errs.push('missing businessDate');
  else if (!isIsoDate(businessDate)) errs.push(`bad businessDate: ${businessDate}`);

  if (!isFiniteNumber(r.value)) errs.push(`bad value: ${safeDescribe(r.value)}`);
  const unit = asTrimmedString(r.unit);
  if (!unit) errs.push('missing unit');

  const src = r.source as Record<string, unknown> | undefined;
  const srcName = src ? asTrimmedString(src.name) : null;
  if (!srcName) errs.push('missing source.name');

  if (errs.length > 0) return { ok: false, errors: errs };

  return {
    ok: true,
    value: {
      series: series as string,
      businessDate: businessDate as string,
      value: r.value as number,
      unit: unit as string,
      source: {
        name: srcName as string,
        url: (src ? asTrimmedString(src.url ?? undefined) : undefined) ?? undefined,
        retrievedAt: asTrimmedString((src && src.retrievedAt) ?? '') ?? '',
      },
    },
  };
}

/* ------------------------------------------------------------------ */
/* SecurityMeta — aligns with Prisma model Security                    */
/* ------------------------------------------------------------------ */

export interface SecurityMeta {
  symbol: string;
  companyName: string;
  sectorName: string;
  securityId?: number;
  status?: string | null;
  instrumentType?: string | null;
}

export function validateSecurityMeta(raw: unknown): Validation<SecurityMeta> {
  const errs: string[] = [];
  const r = raw as Record<string, unknown>;

  const symbol = asTrimmedString(r.symbol);
  if (!symbol) errs.push('missing symbol');
  else if (!isValidSymbol(symbol.toUpperCase())) errs.push(`bad symbol grammar: ${symbol}`);

  const companyName = asTrimmedString(r.companyName);
  if (!companyName) errs.push('missing companyName');
  const sectorName = asTrimmedString(r.sectorName);
  if (!sectorName) errs.push('missing sectorName');

  if (r.securityId != null && !isFiniteNumber(Number(r.securityId))) errs.push('bad securityId');

  if (errs.length > 0) return { ok: false, errors: errs };

  return {
    ok: true,
    value: {
      symbol: (symbol as string).toUpperCase(),
      companyName: companyName as string,
      sectorName: sectorName as string,
      securityId: r.securityId != null ? Math.trunc(Number(r.securityId)) : undefined,
      status: asTrimmedString(r.status ?? null) ?? null,
      instrumentType: asTrimmedString(r.instrumentType ?? null) ?? null,
    },
  };
}

/* ------------------------------------------------------------------ */
/* SourceHealth — the Prospector's heartbeat                           */
/* ------------------------------------------------------------------ */

export interface SourceHealth {
  source: string;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  consecutiveFailures: number;
  coverageDays?: number;
  parseSuccessRate?: number; // [0,1]
}

export function validateSourceHealth(raw: unknown): Validation<SourceHealth> {
  const errs: string[] = [];
  const r = raw as Record<string, unknown>;

  const source = asTrimmedString(r.source);
  if (!source) errs.push('missing source');

  const lastSuccessAt = asTrimmedString(r.lastSuccessAt ?? null);
  if (lastSuccessAt && !isIsoDate(lastSuccessAt.slice(0, 10))) errs.push(`bad lastSuccessAt: ${lastSuccessAt}`);
  const lastFailureAt = asTrimmedString(r.lastFailureAt ?? null);
  if (lastFailureAt && !isIsoDate(lastFailureAt.slice(0, 10))) errs.push(`bad lastFailureAt: ${lastFailureAt}`);

  if (!isFiniteNumber(r.consecutiveFailures) || (r.consecutiveFailures as number) < 0) {
    errs.push('bad consecutiveFailures');
  }
  if (r.parseSuccessRate != null && (!isFiniteNumber(r.parseSuccessRate) || (r.parseSuccessRate as number) < 0 || (r.parseSuccessRate as number) > 1)) {
    errs.push('parseSuccessRate must be in [0,1]');
  }

  if (errs.length > 0) return { ok: false, errors: errs };

  return {
    ok: true,
    value: {
      source: source as string,
      lastSuccessAt: lastSuccessAt ?? null,
      lastFailureAt: lastFailureAt ?? null,
      consecutiveFailures: (r.consecutiveFailures as number) ?? 0,
      coverageDays: isFiniteNumber(r.coverageDays) ? (r.coverageDays as number) : undefined,
      parseSuccessRate: isFiniteNumber(r.parseSuccessRate) ? (r.parseSuccessRate as number) : undefined,
    },
  };
}

/* ------------------------------------------------------------------ */
/* Batch helper — quarantine, don't drop                                */
/* ------------------------------------------------------------------ */

export interface BatchResult<T> {
  valid: T[];
  rejected: Array<{ index: number; errors: string[]; raw: unknown }>;
  parseSuccessRate: number;
}

export function validateRows<T>(
  rows: unknown[],
  validator: (raw: unknown) => Validation<T>
): BatchResult<T> {
  const valid: T[] = [];
  const rejected: BatchResult<T>['rejected'] = [];
  for (let i = 0; i < rows.length; i++) {
    const res = validator(rows[i]);
    if (res.ok) valid.push(res.value);
    else rejected.push({ index: i, errors: 'errors' in res ? res.errors : [], raw: rows[i] });
  }
  const total = rows.length;
  return {
    valid,
    rejected,
    parseSuccessRate: total === 0 ? 0 : valid.length / total,
  };
}

export const CONTRACT_NAMES = [
  'DailyBar',
  'FloorsheetTrade',
  'CorporateEvent',
  'MacroPoint',
  'SecurityMeta',
  'SourceHealth',
] as const;
