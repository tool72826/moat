import { CorporateAction, HistoricalPricePoint } from '../data/nepseHistoryData';

export type PriceAdjustmentMode = 'adjusted' | 'total_return' | 'unadjusted';

export interface AdjustmentLedgerEntry {
  fiscalYear: string;
  bookClosureDate: string;
  bonusSharePercent: number;
  rightSharePercent: number;
  cashDividendPercent: number;
  referenceCloseBeforeEx: number;
  bonusFactor: number;
  rightFactor: number;
  cashFactor: number;
  stepFactor: number;
  cumulativeMultiplierBeforeEx: number;
  applied: boolean;
}

export interface AdjustmentResult {
  mode: PriceAdjustmentMode;
  ledger: AdjustmentLedgerEntry[];
  cumulativeFactorEarliest: number;
  getMultiplierForDate: (date: string) => number;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function resolveActionExDate(action: CorporateAction): string | null {
  const bc = (action.bookClosureDate || '').trim();
  if (ISO_DATE_RE.test(bc)) return bc;
  const agm = (action.agmDate || '').trim();
  if (ISO_DATE_RE.test(agm)) return agm;
  return null;
}

function findReferenceCloseBeforeDate(
  sortedAscSeries: Array<{ date: string; close: number }>,
  exDate: string
): number {
  let lastValid = 0;
  for (const pt of sortedAscSeries) {
    if (pt.date < exDate && pt.close > 0) {
      lastValid = pt.close;
    } else if (pt.date >= exDate) {
      break;
    }
  }
  if (lastValid > 0) return lastValid;
  // Fallback: earliest valid point if action predates series or matches first day
  const firstValid = sortedAscSeries.find((pt) => pt.close > 0);
  return firstValid ? firstValid.close : 0;
}

function roundFactor(val: number): number {
  return Math.round(val * 1000000) / 1000000;
}

function roundPrice(val: number): number {
  return Math.round(val * 100) / 100;
}

/**
 * Computes exact NEPSE backward corporate-action adjustment multipliers.
 * Today's live LTP remains anchored at 1.0x; dates strictly prior to each
 * book-closure date are multiplied by the cumulative factor of all subsequent
 * corporate actions.
 */
export function computeAdjustmentLedger(
  rawSeriesAsc: Array<{ date: string; close: number }>,
  corporateActions: CorporateAction[],
  mode: PriceAdjustmentMode
): AdjustmentResult {
  const sortedPrices = [...rawSeriesAsc]
    .filter((p) => p.date && p.close > 0)
    .sort((a, b) => a.date.localeCompare(b.date));

  // Normalize & sort corporate actions chronologically ascending by effective date
  const parsedActions = corporateActions
    .map((action) => {
      const exDate = resolveActionExDate(action);
      return exDate ? { action, exDate } : null;
    })
    .filter((item): item is { action: CorporateAction; exDate: string } => item !== null)
    .sort((a, b) => a.exDate.localeCompare(b.exDate));

  if (mode === 'unadjusted' || parsedActions.length === 0) {
    return {
      mode,
      ledger: parsedActions.map(({ action, exDate }) => ({
        fiscalYear: action.fiscalYear,
        bookClosureDate: exDate,
        bonusSharePercent: action.bonusSharePercent || 0,
        rightSharePercent: action.rightSharePercent || 0,
        cashDividendPercent: action.cashDividendPercent || 0,
        referenceCloseBeforeEx: findReferenceCloseBeforeDate(sortedPrices, exDate),
        bonusFactor: 1,
        rightFactor: 1,
        cashFactor: 1,
        stepFactor: 1,
        cumulativeMultiplierBeforeEx: 1,
        applied: false
      })),
      cumulativeFactorEarliest: 1,
      getMultiplierForDate: () => 1
    };
  }

  // Step factors per action (ascending ex-date)
  const stepEntries = parsedActions.map(({ action, exDate }) => {
    const bonusPct = Math.max(0, Number(action.bonusSharePercent || 0));
    const rightPct = Math.max(0, Number(action.rightSharePercent || 0));
    const cashPct = Math.max(0, Number(action.cashDividendPercent || 0));
    const refClose = findReferenceCloseBeforeDate(sortedPrices, exDate);

    // 1. Bonus share factor: P_ex / P_cum = 1 / (1 + b)
    const bonusFactor = bonusPct > 0 ? 1 / (1 + bonusPct / 100) : 1;

    // 2. Right share factor (NEPSE par issue price = NPR 100):
    // P_ex = (P_cum + r * 100) / (1 + r) => factor = P_ex / P_cum
    let rightFactor = 1;
    if (rightPct > 0 && refClose > 100) {
      const r = rightPct / 100;
      rightFactor = (refClose + r * 100) / (refClose * (1 + r));
    }

    // 3. Optional cash dividend factor (NPR per share = cashPct on par 100)
    let cashFactor = 1;
    if (mode === 'total_return' && cashPct > 0 && refClose > cashPct) {
      cashFactor = Math.max(0.5, (refClose - cashPct) / refClose);
    }

    const stepFactor = bonusFactor * rightFactor * cashFactor;
    const applied = Math.abs(stepFactor - 1) > 1e-6;

    return {
      fiscalYear: action.fiscalYear,
      bookClosureDate: exDate,
      bonusSharePercent: bonusPct,
      rightSharePercent: rightPct,
      cashDividendPercent: cashPct,
      referenceCloseBeforeEx: roundPrice(refClose),
      bonusFactor: roundFactor(bonusFactor),
      rightFactor: roundFactor(rightFactor),
      cashFactor: roundFactor(cashFactor),
      stepFactor: roundFactor(stepFactor),
      rawStepFactor: stepFactor,
      applied
    };
  });

  // Compute cumulative multiplier from newest -> oldest so each date < exDate gets product of all later actions
  let runningMult = 1;
  const stepDatesAndCumulative: Array<{ exDate: string; stepFactor: number; cumBeforeEx: number }> = [];
  const ledger: AdjustmentLedgerEntry[] = new Array(stepEntries.length);

  for (let i = stepEntries.length - 1; i >= 0; i--) {
    const item = stepEntries[i];
    runningMult *= item.rawStepFactor;
    const roundedCum = roundFactor(runningMult);
    stepDatesAndCumulative.unshift({
      exDate: item.bookClosureDate,
      stepFactor: item.rawStepFactor,
      cumBeforeEx: runningMult
    });
    ledger[i] = {
      fiscalYear: item.fiscalYear,
      bookClosureDate: item.bookClosureDate,
      bonusSharePercent: item.bonusSharePercent,
      rightSharePercent: item.rightSharePercent,
      cashDividendPercent: item.cashDividendPercent,
      referenceCloseBeforeEx: item.referenceCloseBeforeEx,
      bonusFactor: item.bonusFactor,
      rightFactor: item.rightFactor,
      cashFactor: item.cashFactor,
      stepFactor: item.stepFactor,
      cumulativeMultiplierBeforeEx: roundedCum,
      applied: item.applied
    };
  }

  // Return newest-first ledger for clean display
  const ledgerNewestFirst = [...ledger].reverse();

  const getMultiplierForDate = (date: string): number => {
    if (!date) return 1;
    let mult = 1;
    for (const s of stepDatesAndCumulative) {
      if (date < s.exDate) {
        mult *= s.stepFactor;
      }
    }
    return mult;
  };

  return {
    mode,
    ledger: ledgerNewestFirst,
    cumulativeFactorEarliest: roundFactor(runningMult),
    getMultiplierForDate
  };
}

/**
 * Adjusts full OHLCV daily historical bars according to corporate action mode.
 */
export function adjustHistoricalSeries(
  rawSeries: HistoricalPricePoint[],
  corporateActions: CorporateAction[],
  mode: PriceAdjustmentMode
): {
  series: HistoricalPricePoint[];
  adjustment: AdjustmentResult;
} {
  const adjustment = computeAdjustmentLedger(
    rawSeries.map((pt) => ({ date: pt.date, close: pt.close })),
    corporateActions,
    mode
  );

  if (mode === 'unadjusted') {
    return { series: rawSeries, adjustment };
  }

  const series = rawSeries.map((pt) => {
    const mult = adjustment.getMultiplierForDate(pt.date);
    if (Math.abs(mult - 1) <= 1e-6) return pt;
    return {
      ...pt,
      open: roundPrice((pt.open || pt.close) * mult),
      high: roundPrice((pt.high || pt.close) * mult),
      low: roundPrice((pt.low || pt.close) * mult),
      close: roundPrice(pt.close * mult)
    };
  });

  return { series, adjustment };
}

/**
 * Adjusts compact { date, price } sparkline series using full historical close references.
 */
export function adjustPriceSeries(
  compactSeries: Array<{ date: string; price: number }>,
  referenceSeries: HistoricalPricePoint[],
  corporateActions: CorporateAction[],
  mode: PriceAdjustmentMode
): {
  series: Array<{ date: string; price: number }>;
  adjustment: AdjustmentResult;
} {
  const refInput =
    referenceSeries.length > 0
      ? referenceSeries.map((pt) => ({ date: pt.date, close: pt.close }))
      : compactSeries.map((pt) => ({ date: pt.date, close: pt.price }));

  const adjustment = computeAdjustmentLedger(refInput, corporateActions, mode);
  if (mode === 'unadjusted') {
    return { series: compactSeries, adjustment };
  }

  const series = compactSeries.map((pt) => {
    const mult = adjustment.getMultiplierForDate(pt.date);
    if (Math.abs(mult - 1) <= 1e-6) return pt;
    return {
      ...pt,
      price: roundPrice(pt.price * mult)
    };
  });

  return { series, adjustment };
}
