/**
 * SIGNAL FAMILIES (Phase 2) — three pre-registered hypotheses.
 * ------------------------------------------------------------------
 * Every family is a FIXED rule with parameters declared before any
 * evaluation (the runner registers the hypothesis in the trial
 * registry first, then computes). Each family emits a daily EXCESS
 * return stream over its own control, so CPCV/DSR see apples-to-
 * apples per-observation returns.
 *
 *   momentum   — cross-sectional relative strength among the 25
 *                blue-chip floor: daily top-quartile by (60d formation,
 *                5d skip) momentum, equal weight, excess over the
 *                equal-weight eligible universe. EX-DATE GUARD applies:
 *                unadjusted closes make bonus/rights ex-dates print as
 *                fake returns; suspects are excluded from the
 *                cross-section, not harvested as alpha.
 *
 *   event-drift— post-announcement drift: DIVIDEND_CASH / DIVIDEND_BONUS
 *                announcements, buy at the close of the first trading
 *                day AFTER announcedAt, hold 10 sessions, excess over
 *                the NEPSE index. RAW returns (no ex guard): the ex-day
 *                move inside the window is part of the phenomenon.
 *
 *   flow       — broker-breadth imbalance from the floorsheet tape:
 *                next-day long top-quartile by (distinctBuyers -
 *                distinctSellers) / (distinctBuyers + distinctSellers),
 *                excess over the traded universe. Needs >= 50 floorsheet
 *                days to be decidable; below that the family is
 *                explicitly NOT evaluated (no fake verdicts).
 *
 * Pure functions over the DataFloor. No node imports.
 */

import type { DataFloor, ExDateGuard, FloorEvent } from './datafloor';
import { DEFAULT_EX_GUARD, exDateSuspects } from './datafloor';

export interface DayReturn {
  date: string;
  ret: number;
}

export interface FamilySpec {
  family: string;
  hypothesis: string;
  params: Record<string, number | string>;
}

export interface EventDetail {
  sym: string;
  announcedAt: string;
  lastDate: string;
  ret: number;
}

export interface FamilyResult {
  spec: FamilySpec;
  stream: DayReturn[];
  /** diagnostics, not verdicts */
  notes: Record<string, number | string>;
  /** null => not evaluated (insufficient depth) */
  insufficientReason?: string;
  /** per-event metadata for the event families (decomposition in the runner) */
  details?: EventDetail[];
}

/* ---------------- shared helpers ---------------------------------------- */

/** |ret| >= threshold AND an ex-type event nearby => suspect (exclude). */
function buildExGuard(suspects: Map<string, Set<string>>, guard: ExDateGuard) {
  return (date: string, symbol: string, ret: number): boolean => {
    if (Math.abs(ret) < guard.retThreshold) return false;
    return suspects.get(date)?.has(symbol) ?? false;
  };
}

/* ---------------- family 1: cross-sectional momentum --------------------- */

export const MOMENTUM_SPEC: FamilySpec = {
  family: 'momentum',
  hypothesis:
    'Top-quartile of 25 NEPSE blue chips ranked monthly by trailing 60-session return (skip 5 most recent sessions), equal-weight, held one calendar month (non-overlapping), earns positive cumulative excess log-return per month over the equal-weight eligible universe under CPCV, with corrected DSR >= 0.95.',
  params: {
    formationSessions: 60,
    skipSessions: 5,
    topQuartile: 0.25,
    rebalance: 'monthly',
    evaluation: 'non-overlapping monthly',
    exGuard: 0.1,
    exWindowDays: 7,
  },
};

export function momentumExcessStream(
  floor: DataFloor,
  spec: FamilySpec = MOMENTUM_SPEC
): FamilyResult {
  const formation = Number(spec.params.formationSessions);
  const skip = Number(spec.params.skipSessions);
  const topQ = Number(spec.params.topQuartile);
  const guard = DEFAULT_EX_GUARD;
  const suspects = exDateSuspects(floor.events, guard);
  const isSuspect = buildExGuard(suspects, guard);

  // per symbol: bar index by date + bars array
  const per = new Map<
    string,
    { byDate: Map<string, { i: number; close: number }>; bars: Array<{ businessDate: string; close: number }> }
  >();
  for (const [sym, bars] of floor.bars) {
    per.set(sym, {
      byDate: new Map(bars.map((b, i) => [b.businessDate, { i, close: b.close }])),
      bars,
    });
  }

  // month-start trading days on the union timeline
  const monthStarts: string[] = [];
  let lastMonth = '';
  for (const d of floor.dates) {
    const m = d.slice(0, 7);
    if (m !== lastMonth) {
      monthStarts.push(d);
      lastMonth = m;
    }
  }

  /** resolve a symbol's own bar at or shortly after a date (<= 5 sessions ahead) */
  const resolveBar = (sym: string, date: string, dir: 'after' | 'before'): { i: number } | null => {
    const p = per.get(sym)!;
    // find i with bars[i].businessDate >= date (for 'after')
    const bars = p.bars;
    let lo = 0;
    let hi = bars.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (bars[mid].businessDate < date) lo = mid + 1;
      else hi = mid;
    }
    if (dir === 'after') {
      if (lo < bars.length) return { i: lo };
      return null;
    }
    // before: i = lo-1
    if (lo - 1 >= 0) return { i: lo - 1 };
    return null;
  };

  const stream: DayReturn[] = [];
  let suspectExcluded = 0;
  let csSizeTotal = 0;

  for (let mi = 0; mi < monthStarts.length - 1; mi++) {
    const t = monthStarts[mi];
    const tEnd = monthStarts[mi + 1];

    const cs: Array<{ sym: string; mom: number }> = [];
    const symbolWindowR = new Map<string, number>(); // per-symbol log return over window

    for (const [sym, p] of per) {
      const today = p.byDate.get(t);
      if (!today) continue;
      if (today.i < formation + skip) continue;
      const anchorBar = p.bars[today.i - skip];
      const startBar = p.bars[today.i - skip - formation];
      if (!anchorBar || !startBar || anchorBar.close <= 0 || startBar.close <= 0) continue;

      // window: symbol's own bars from bar at/after tEnd backward to session after t
      const end = resolveBar(sym, tEnd, 'before');
      const after = resolveBar(sym, t, 'before');
      if (!end || !after) continue;
      const iStart = after.i + 1; // first session AFTER t
      const iEnd = end.i;
      if (iEnd < iStart) continue;

      // ex-date guard: any suspect session inside the window excludes the symbol this month
      let suspectHit = false;
      let logRet = 0;
      let prevClose = p.bars[iStart - 1].close;
      for (let k = iStart; k <= iEnd; k++) {
        const curClose = p.bars[k].close;
        if (prevClose <= 0 || curClose <= 0) {
          prevClose = curClose;
          continue;
        }
        const r = curClose / prevClose - 1;
        if (isSuspect(p.bars[k].businessDate, sym, r)) {
          suspectHit = true;
          break;
        }
        logRet += Math.log(1 + r);
        prevClose = curClose;
      }
      if (suspectHit) {
        suspectExcluded++;
        continue;
      }
      symbolWindowR.set(sym, logRet);
      cs.push({ sym, mom: anchorBar.close / startBar.close - 1 });
    }

    if (cs.length < 8) continue;
    csSizeTotal += cs.length;
    cs.sort((a, b) => b.mom - a.mom);
    const q = Math.max(1, Math.ceil(cs.length * topQ));
    const portLog = cs.slice(0, q).reduce((a, x) => a + (symbolWindowR.get(x.sym) ?? 0), 0) / q;
    const uniLog = cs.reduce((a, x) => a + (symbolWindowR.get(x.sym) ?? 0), 0) / cs.length;
    stream.push({ date: t, ret: portLog - uniLog });
  }

  return {
    spec,
    stream,
    notes: {
      months: stream.length,
      universeSymbols: floor.bars.size,
      suspectExclusions: suspectExcluded,
      avgCrossSection: stream.length === 0 ? 0 : Number((csSizeTotal / stream.length).toFixed(1)),
    },
  };
}

/* ---------------- family 2: post-announcement drift --------------------- */

export const EVENT_DRIFT_SPEC: FamilySpec = {
  family: 'event-drift',
  hypothesis:
    'NEPSE DIVIDEND_CASH / DIVIDEND_BONUS announcements drift upward: buy at the first close AFTER announcedAt, hold 10 trading sessions, cumulative excess log-return over the NEPSE index per EVENT (non-overlapping observation unit = one event) is positive on average under CPCV, with corrected DSR >= 0.95.',
  params: { holdSessions: 10, types: 'DIVIDEND_CASH|DIVIDEND_BONUS', entry: 'next-close', evaluation: 'per-event cumulative' },
};

export function eventDriftExcessStream(
  floor: DataFloor,
  spec: FamilySpec = EVENT_DRIFT_SPEC
): FamilyResult {
  const hold = Number(spec.params.holdSessions);
  const types = String(spec.params.types).split('|');
  const indexRet = new Map<string, number>();
  {
    const idxDates = [...floor.indexByDate.keys()].sort();
    for (let i = 1; i < idxDates.length; i++) {
      const prev = floor.indexByDate.get(idxDates[i - 1])!;
      const cur = floor.indexByDate.get(idxDates[i])!;
      if (prev > 0 && cur > 0) indexRet.set(idxDates[i], cur / prev - 1);
    }
  }

  const events = (floor.events as FloorEvent[])
    .filter((e) => e.symbol && types.includes(e.type))
    .sort((a, b) => (a.announcedAt < b.announcedAt ? -1 : a.announcedAt > b.announcedAt ? 1 : 0));

  const stream: DayReturn[] = [];
  const details: EventDetail[] = [];
  let eventsUsed = 0;
  let eventsSkipped = 0;

  for (const e of events) {
    const bars = floor.bars.get(e.symbol!);
    if (!bars) {
      eventsSkipped++;
      continue;
    }
    // entry = first bar strictly AFTER announcedAt
    let j = -1;
    for (let i = 0; i < bars.length; i++) {
      if (bars[i].businessDate > e.announcedAt) {
        j = i;
        break;
      }
    }
    if (j < 0 || j + 1 + hold > bars.length) {
      eventsSkipped++;
      continue;
    }
    // observation = one event: cumulative excess log-return over hold sessions
    let excessLog = 0;
    for (let k = j + 1; k <= j + hold; k++) {
      const prevClose = bars[k - 1].close;
      const curClose = bars[k].close;
      if (prevClose <= 0 || curClose <= 0) continue;
      excessLog += Math.log(curClose / prevClose);
      const idx = indexRet.get(bars[k].businessDate);
      if (idx != null && idx > -1) excessLog -= Math.log(1 + idx);
    }
    eventsUsed++;
    stream.push({ date: e.announcedAt, ret: excessLog });
    details.push({ sym: e.symbol!, announcedAt: e.announcedAt, lastDate: bars[j + hold].businessDate, ret: excessLog });
  }

  return {
    spec,
    stream,
    details,
    notes: {
      eventsUsed,
      eventsSkipped,
      observation: 'per-event cumulative excess log-return (hold=10 sessions)',
    },
  };
}

/* ---------------- family 3: broker-breadth flow -------------------------- */

export const FLOW_SPEC: FamilySpec = {
  family: 'flow',
  hypothesis:
    'Floorsheet broker-breadth imbalance predicts next-day returns: symbols in the top quartile by (distinctBuyers - distinctSellers) / (distinctBuyers + distinctSellers) outperform the traded universe next session under CPCV, with corrected DSR >= 0.95.',
  params: { minFloorsheetDays: 50, topQuartile: 0.25 },
};

export function flowImbalanceStream(
  floor: DataFloor,
  spec: FamilySpec = FLOW_SPEC
): FamilyResult {
  const minDays = Number(spec.params.minFloorsheetDays);
  const topQ = Number(spec.params.topQuartile);
  const fsDays = [...floor.flowByDate.keys()].sort();

  const notes: Record<string, number | string> = {
    floorsheetDays: fsDays.length,
    floorsheetSymbols: new Set([...floor.flowByDate.values()].flat().map((d) => d.symbol)).size,
  };

  if (fsDays.length < minDays) {
    return {
      spec,
      stream: [],
      notes,
      insufficientReason: `floorsheet depth ${fsDays.length} day(s) < ${minDays} required — run the archive backfill on this machine, then re-run phase2`,
    };
  }

  // next-day return per symbol from DailyBar
  const retByDate = new Map<string, Map<string, number>>();
  for (const [sym, bars] of floor.bars) {
    for (let i = 1; i < bars.length; i++) {
      const prev = bars[i - 1].close;
      if (prev <= 0) continue;
      const m = retByDate.get(bars[i].businessDate) ?? new Map<string, number>();
      m.set(sym, bars[i].close / prev - 1);
      retByDate.set(bars[i].businessDate, m);
    }
  }

  const stream: DayReturn[] = [];
  // date -> next trading date on the union timeline
  const dateIdx = new Map(floor.dates.map((d, i) => [d, i]));
  for (let di = 0; di < fsDays.length - 1; di++) {
    const day = fsDays[di];
    const next = fsDays[di + 1];
    const iToday = dateIdx.get(day);
    const iNext = dateIdx.get(next);
    if (iToday == null || iNext == null || iNext - iToday > 5) continue; // stale gap
    const rets = retByDate.get(next);
    if (!rets) continue;

    const rows = floor.flowByDate.get(day)!;
    const cs = rows
      .map((r) => {
        const breadth = r.distinctBuyers + r.distinctSellers;
        const imb = breadth > 0 ? (r.distinctBuyers - r.distinctSellers) / breadth : 0;
        const ret = rets.get(r.symbol);
        return ret == null ? null : { sym: r.symbol, ret, imb };
      })
      .filter((x): x is { sym: string; ret: number; imb: number } => x !== null);
    if (cs.length < 8) continue;

    cs.sort((a, b) => b.imb - a.imb);
    const q = Math.max(1, Math.ceil(cs.length * topQ));
    const port = cs.slice(0, q).reduce((a, x) => a + x.ret, 0) / q;
    const uni = cs.reduce((a, x) => a + x.ret, 0) / cs.length;
    stream.push({ date: next, ret: port - uni });
  }

  return { spec, stream, notes };
}
