/**
 * DATA FLOOR (Phase 2) — the engine's typed window onto real data.
 * ------------------------------------------------------------------
 * Loads DailyBar / IndexBar / EventRecord / FloorsheetTrade from the
 * SQLite store (node:sqlite) and gates every row through its Phase 0
 * contract before it may reach a signal family. Rejected rows are
 * counted and quarantined with reasons — the same discipline as the
 * Prospector store, one layer up.
 *
 * Also owns the EX-DATE GUARD: NEPSE closes are unadjusted, so a
 * bonus/rights ex-date prints as a huge fake "return". A symbol-day
 * |ret| >= threshold with a BOOK_CLOSURE / DIVIDEND_BONUS /
 * RIGHT_ISSUE event within a few days is treated as missing data,
 * never as performance. This is a data-honesty rule, not a choice.
 *
 * node:sqlite here (Node 22 runner-side loader); the signal families and the
 * CPCV harness consume the returned plain objects and stay portable
 * to the Nepse_Stonk server, which can inject its own rows
 * through the same shapes.
 */

import { DatabaseSync } from 'node:sqlite';
import { validateDailyBar, type DailyBar } from './contracts';

/**
 * Close-tier validation for DailyBar: the fields close-consuming
 * signal families actually use — symbol grammar, ISO date, not a
 * Saturday, close > 0, and close inside [low, high] when both
 * exist. Rows failing ONLY on open-band / turnover defects stay
 * usable (their closes are sound — the 2011-2017 era's open field
 * is the exchange's unadjusted-prev-close quirk, and 2010-2011
 * turnover is simply absent at the source). Both tiers are counted
 * in the load report so nothing is hidden.
 */
export function validateDailyBarClose(raw: unknown): { ok: boolean; errors: string[] } {
  const r = raw as Record<string, unknown>;
  const errs: string[] = [];
  const symbol = typeof r.symbol === 'string' ? r.symbol.trim().toUpperCase() : '';
  if (!symbol || !/^[A-Z0-9][A-Z0-9\/\-]{0,19}$/.test(symbol)) errs.push(`bad symbol grammar: ${r.symbol}`);
  const businessDate = typeof r.businessDate === 'string' ? r.businessDate.trim() : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(businessDate)) errs.push(`bad businessDate: ${businessDate}`);
  else {
    const [y, m, d] = businessDate.split('-').map(Number);
    if (new Date(Date.UTC(y, m - 1, d)).getUTCDay() === 6) errs.push('businessDate is a Saturday');
  }
  const close = Number(r.close);
  const high = r.high == null ? null : Number(r.high);
  const low = r.low == null ? null : Number(r.low);
  if (!Number.isFinite(close) || close <= 0) errs.push(`bad close: ${r.close}`);
  if (high != null && low != null) {
    if (high < low) errs.push(`high < low: ${high} < ${low}`);
    if (Number.isFinite(close) && close > high) errs.push(`close > high`);
    if (Number.isFinite(close) && close < low) errs.push(`close < low`);
  }
  return { ok: errs.length === 0, errors: errs };
}

export interface FloorEvent {
  eventId: string;
  type: string;
  symbol: string | null;
  announcedAt: string;
  eventDate: string | null;
  fields: Record<string, number | string>;
}

export interface FloorIndexBar {
  businessDate: string;
  close: number;
}

export interface FloorFlowDay {
  symbol: string;
  businessDate: string;
  qty: number;
  amount: number;
  distinctBuyers: number;
  distinctSellers: number;
}

export interface DataFloor {
  dbPath: string;
  /** symbol -> close-tier bars in ascending businessDate order (families consume these) */
  bars: Map<string, DailyBar[]>;
  /** union trading timeline (sorted YYYY-MM-DD) */
  dates: string[];
  /** NEPSE index close by date */
  indexByDate: Map<string, number>;
  events: FloorEvent[];
  /** floorsheet aggregates keyed by businessDate */
  flowByDate: Map<string, FloorFlowDay[]>;
  loadReport: {
    barsLoaded: number;
    barsRejected: number;
    rejectReasons: Record<string, number>;
    /** tier accounting: strict = full Phase 0 contract; close = close-consuming tier */
    strictValid: number;
    closeTierValid: number;
    closeTierOpenDefects: number;
    closeTierTurnoverDefects: number;
    indexBars: number;
    events: number;
    floorsheetDays: number;
    floorsheetRows: number;
    symbols: string[];
    firstDate: string | null;
    lastDate: string | null;
  };
}

export interface ExDateGuard {
  /** |ret| >= this triggers suspicion (0.10 = 10%). */
  retThreshold: number;
  /** calendar days around an ex-type event that count as a hit */
  windowDays: number;
  /** event types treated as ex-date suspects */
  types: string[];
}

export const DEFAULT_EX_GUARD: ExDateGuard = {
  retThreshold: 0.1,
  windowDays: 7,
  types: ['BOOK_CLOSURE', 'DIVIDEND_BONUS', 'RIGHT_ISSUE'],
};

/** Pre-computed suspect windows: date -> involved symbols. */
export function exDateSuspects(events: FloorEvent[], guard: ExDateGuard): Map<string, Set<string>> {
  const hits = new Map<string, Set<string>>();
  const add = (date: string, symbol: string) => {
    if (!hits.has(date)) hits.set(date, new Set());
    hits.get(date)!.add(symbol);
  };
  for (const e of events) {
    if (!e.symbol || !guard.types.includes(e.type)) continue;
    for (const anchor of [e.eventDate, e.announcedAt]) {
      if (!anchor || !/^\d{4}-\d{2}-\d{2}$/.test(anchor)) continue;
      const base = Date.parse(anchor + 'T00:00:00Z');
      if (!Number.isFinite(base)) continue;
      for (let d = -guard.windowDays; d <= guard.windowDays; d++) {
        const dt = new Date(base + d * 86_400_000);
        add(dt.toISOString().slice(0, 10), e.symbol.toUpperCase());
      }
    }
  }
  return hits;
}

export function loadDataFloor(dbPath: string): DataFloor {
  const sqlite = new DatabaseSync(dbPath, { readOnly: true });
  try {
    /* ---- DailyBar through the contract ---- */
    const rawBars = sqlite
      .prepare(
        `SELECT symbol, businessDate, open, high, low, close, volume, value AS turnover, trades, securityId
         FROM DailyBar ORDER BY symbol, businessDate`
      )
      .all() as Array<Record<string, unknown>>;

    const bars = new Map<string, DailyBar[]>();
    const rejectReasons: Record<string, number> = {};
    let strictValid = 0;
    let closeTierValid = 0;
    let closeTierOpenDefects = 0;
    let closeTierTurnoverDefects = 0;
    for (const raw of rawBars) {
      const strictRes = validateDailyBar({
        ...raw,
        open: raw.open ?? null,
        volume: Number(raw.volume),
        turnover: Number(raw.turnover),
        trades: raw.trades != null ? Number(raw.trades) : undefined,
        securityId: raw.securityId != null ? Number(raw.securityId) : undefined,
      });
      if (strictRes.ok) strictValid++;

      // close tier: fields close-consuming families actually use
      const closeRes = validateDailyBarClose(raw);
      if (closeRes.ok) {
        closeTierValid++;
        // count tolerated defects (strict failed but close tier passed)
        if (!strictRes.ok && 'errors' in strictRes) {
          for (const e of strictRes.errors) {
            if (e.startsWith('open > high') || e.startsWith('open < low') || e.startsWith('open >') || e.startsWith('open <')) closeTierOpenDefects++;
            else if (e.startsWith('volume > 0 but turnover')) closeTierTurnoverDefects++;
          }
        }
        const bar: DailyBar = {
          symbol: String(raw.symbol).trim().toUpperCase(),
          businessDate: String(raw.businessDate).slice(0, 10),
          open: raw.open != null ? Number(raw.open) : null,
          high: Number(raw.high),
          low: Number(raw.low),
          close: Number(raw.close),
          volume: Number(raw.volume) || 0,
          turnover: Number(raw.turnover) || 0,
          trades: raw.trades != null ? Number(raw.trades) : undefined,
          securityId: raw.securityId != null ? Number(raw.securityId) : undefined,
        };
        const list = bars.get(bar.symbol) ?? [];
        list.push(bar);
        bars.set(bar.symbol, list);
      } else {
        for (const e of closeRes.errors) {
          const k = e.split(':')[0];
          rejectReasons[k] = (rejectReasons[k] ?? 0) + 1;
        }
      }
    }
    const barsLoaded = [...bars.values()].reduce((a, b) => a + b.length, 0);

    /* ---- union timeline ---- */
    const dateSet = new Set<string>();
    for (const list of bars.values()) for (const b of list) dateSet.add(b.businessDate);
    const dates = [...dateSet].sort();

    /* ---- index ---- */
    const indexRows = sqlite
      .prepare(`SELECT businessDate, close FROM IndexBar WHERE indexId = 58 ORDER BY businessDate`)
      .all() as Array<{ businessDate: string; close: number }>;
    const indexByDate = new Map<string, number>();
    for (const r of indexRows) indexByDate.set(r.businessDate, Number(r.close));

    /* ---- events ---- */
    const eventRows = sqlite
      .prepare(`SELECT eventId, type, symbol, announcedAt, eventDate, fieldsJson FROM EventRecord`)
      .all() as Array<{
      eventId: string;
      type: string;
      symbol: string | null;
      announcedAt: string;
      eventDate: string | null;
      fieldsJson: string;
    }>;
    const events: FloorEvent[] = eventRows.map((e) => {
      let fields: Record<string, number | string> = {};
      try {
        fields = JSON.parse(e.fieldsJson ?? '{}');
      } catch {
        fields = {};
      }
      return {
        eventId: e.eventId,
        type: e.type,
        symbol: e.symbol ? e.symbol.toUpperCase() : null,
        announcedAt: String(e.announcedAt).slice(0, 10),
        eventDate: e.eventDate ? String(e.eventDate).slice(0, 10) : null,
        fields,
      };
    });

    /* ---- floorsheet flow aggregates ---- */
    const flowRows = sqlite
      .prepare(`SELECT symbol, businessDate, qty, amount, buyerBroker, sellerBroker FROM FloorsheetTrade`)
      .all() as Array<{
      symbol: string;
      businessDate: string;
      qty: number;
      amount: number;
      buyerBroker: number | null;
      sellerBroker: number | null;
    }>;
    const flowByDate = new Map<string, FloorFlowDay[]>();
    const acc = new Map<string, FloorFlowDay & { buyerSet: Set<number>; sellerSet: Set<number> }>();
    for (const t of flowRows) {
      const key = `${t.symbol.toUpperCase()}|${t.businessDate}`;
      let row = acc.get(key);
      if (!row) {
        row = {
          symbol: t.symbol.toUpperCase(),
          businessDate: t.businessDate,
          qty: 0,
          amount: 0,
          distinctBuyers: 0,
          distinctSellers: 0,
          buyerSet: new Set<number>(),
          sellerSet: new Set<number>(),
        };
        acc.set(key, row);
      }
      row.qty += Number(t.qty);
      row.amount += Number(t.amount);
      if (t.buyerBroker != null) row.buyerSet.add(Number(t.buyerBroker));
      if (t.sellerBroker != null) row.sellerSet.add(Number(t.sellerBroker));
    }
    for (const row of acc.values()) {
      row.distinctBuyers = row.buyerSet.size;
      row.distinctSellers = row.sellerSet.size;
      const day = {
        symbol: row.symbol,
        businessDate: row.businessDate,
        qty: row.qty,
        amount: row.amount,
        distinctBuyers: row.distinctBuyers,
        distinctSellers: row.distinctSellers,
      };
      const list = flowByDate.get(row.businessDate) ?? [];
      list.push(day);
      flowByDate.set(row.businessDate, list);
    }

    const symbols = [...bars.keys()].sort();
    return {
      dbPath,
      bars,
      dates,
      indexByDate,
      events,
      flowByDate,
      loadReport: {
        barsLoaded,
        barsRejected: rawBars.length - barsLoaded,
        rejectReasons,
        strictValid,
        closeTierValid,
        closeTierOpenDefects,
        closeTierTurnoverDefects,
        indexBars: indexByDate.size,
        events: events.length,
        floorsheetDays: flowByDate.size,
        floorsheetRows: flowRows.length,
        symbols,
        firstDate: dates[0] ?? null,
        lastDate: dates[dates.length - 1] ?? null,
      },
    };
  } finally {
    sqlite.close();
  }
}

/** Distinct buyer/seller broker counts per symbol-day, straight from raw tape rows. */
export function floorFlowStats(flowByDate: Map<string, FloorFlowDay[]>): { days: number; symbolsPerDay: number } {
  const days = flowByDate.size;
  const symbolsPerDay = days === 0 ? 0 : [...flowByDate.values()].reduce((a, l) => a + l.length, 0) / days;
  return { days, symbolsPerDay };
}
