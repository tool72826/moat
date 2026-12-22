/**
 * TRADING CALENDAR (Phase 1)
 * ------------------------------------------------------------------
 * Era-aware NEPSE trading-day model: weekday rule + official holiday
 * list, both empirically verified. Pure functions over data — no
 * network, no clock reads inside the math (callers pass "today").
 *
 * Weekday eras (empirically derived from the floorsheet archive's
 * actual trading days, cross-checked against the holiday API):
 *   2000-01-01 → 2025-01-31 : open Sunday–Friday (closed Saturday)
 *   2025-02-01 → now        : open Monday–Friday (closed Sat + Sun)
 * The transition matches the last Sunday session in the archive
 * (2025-01-26) and the first Monday-only week (2025-02-03).
 */

import type { Holiday } from './types';

export interface WeekdayEra {
  from: string; // YYYY-MM-DD inclusive
  weekdays: number[]; // 0=Sunday … 6=Saturday — the OPEN days
}

export const WEEKDAY_ERAS: WeekdayEra[] = [
  { from: '2000-01-01', weekdays: [0, 1, 2, 3, 4, 5] }, // Sun–Fri
  { from: '2025-02-01', weekdays: [1, 2, 3, 4, 5] },    // Mon–Fri
];

export function isTradingWeekday(date: string): boolean {
  const era = weekdayEraFor(date);
  const dow = dayOfWeek(date);
  return era.weekdays.includes(dow);
}

function weekdayEraFor(date: string): WeekdayEra {
  let current = WEEKDAY_ERAS[0];
  for (const era of WEEKDAY_ERAS) {
    if (date >= era.from) current = era;
  }
  return current;
}

export function dayOfWeek(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export class TradingCalendar {
  private readonly holidays: Map<string, string>;

  constructor(holidays: Holiday[]) {
    this.holidays = new Map(holidays.map((h) => [h.holidayDate, h.holidayDescription]));
  }

  isTradingDay(date: string): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
    if (this.holidays.has(date)) return false;
    return isTradingWeekday(date);
  }

  /** All valid calendar days between two dates (inclusive), step +1 day. */
  *iterateDays(from: string, to: string): Generator<string> {
    let cursor = from;
    let guard = 0;
    while (cursor <= to && guard < 20_000) {
      yield cursor;
      cursor = addDays(cursor, 1);
      guard++;
    }
  }

  tradingDaysBetween(from: string, to: string): string[] {
    const out: string[] = [];
    for (const d of this.iterateDays(from, to)) {
      if (this.isTradingDay(d)) out.push(d);
    }
    return out;
  }

  expectedTradingDayCount(from: string, to: string): number {
    return this.tradingDaysBetween(from, to).length;
  }

  holidayName(date: string): string | undefined {
    return this.holidays.get(date);
  }
}

/* ---------------- date helpers (UTC math only) --------------------------- */

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export function daysBetween(a: string, b: string): number {
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000);
}

/** Nepal Standard Time (UTC+5:45) date for a given instant. */
export function nptDateString(now: Date = new Date()): string {
  return new Date(now.getTime() + (5 * 60 + 45) * 60_000).toISOString().slice(0, 10);
}

/** Last plausible trading session: most recent calendar day at or before
 *  `today` that satisfies the weekday rule (holiday knowledge is the
 *  caller's — the calendar is available at the call site). */
export function lastWeekdayOnOrBefore(date: string): string {
  let cursor = date;
  for (let i = 0; i < 7 && !isTradingWeekday(cursor); i++) {
    cursor = addDays(cursor, -1);
  }
  return cursor;
}
