import { describe, expect, it } from 'vitest';
import { adjustHistoricalSeries, computeAdjustmentLedger } from './priceAdjuster.ts';
import type { CorporateAction, HistoricalPricePoint } from '../data/nepseHistoryData';

describe('priceAdjuster surgical fixes (TRIAL-0016)', () => {
  it('adjusts volume by 1/multiplier so price*volume turnover is invariant', () => {
    const rawSeries: HistoricalPricePoint[] = [
      { date: '2026-01-01', open: 1000, high: 1020, low: 990, close: 1000, volume: 10_000 },
      { date: '2026-02-01', open: 900, high: 910, low: 890, close: 900, volume: 8_000 },
    ];
    const actions: CorporateAction[] = [
      {
        fiscalYear: '2082/83',
        bonusSharePercent: 10,
        rightSharePercent: 0,
        cashDividendPercent: 0,
        totalDividendPercent: 10,
        bookClosureDate: '2026-01-15',
        agmDate: '2026-01-05',
      },
    ];

    const { series, adjustment } = adjustHistoricalSeries(rawSeries, actions, 'adjusted');
    const mult = adjustment.getMultiplierForDate('2026-01-01');
    const expectedMult = 1 / 1.1; // unrounded rawStepFactor
    expect(mult).toBeCloseTo(expectedMult, 12);

    const rawTurnover = rawSeries[0].close * rawSeries[0].volume;
    const unroundedAdjTurnover = (rawSeries[0].close * mult) * series[0].volume;
    expect(unroundedAdjTurnover).toBeCloseTo(rawTurnover, 6);
    expect(series[0].volume).toBeCloseTo(rawSeries[0].volume / mult, 6);
    // Bar on/after ex-date stays unadjusted
    expect(series[1].close).toBe(rawSeries[1].close);
    expect(series[1].volume).toBe(rawSeries[1].volume);
  });

  it('sets rightsSkippedReason when rights are skipped because refClose <= 100', () => {
    const rawSeries = [
      { date: '2026-01-01', close: 95 },
      { date: '2026-02-01', close: 98 },
    ];
    const actions: CorporateAction[] = [
      {
        fiscalYear: '2082/83',
        bonusSharePercent: 0,
        rightSharePercent: 50,
        cashDividendPercent: 0,
        totalDividendPercent: 0,
        bookClosureDate: '2026-01-15',
        agmDate: '2026-01-05',
      },
    ];

    const res = computeAdjustmentLedger(rawSeries, actions, 'adjusted');
    expect(res.ledger).toHaveLength(1);
    expect(res.ledger[0].rightFactor).toBe(1);
    expect(res.ledger[0].applied).toBe(false);
    expect(res.ledger[0].rightsSkippedReason).toMatch(/RIGHTS_SKIPPED_REF_CLOSE_LE_100/);
    expect(res.unappliedCount).toBe(1);
  });

  it('removes agmDate fallback and marks actions lacking bookClosureDate UNAPPLIED with count', () => {
    const rawSeries = [
      { date: '2026-01-01', close: 500 },
      { date: '2026-02-01', close: 480 },
    ];
    const actions: CorporateAction[] = [
      {
        fiscalYear: '2081/82',
        bonusSharePercent: 15,
        rightSharePercent: 0,
        cashDividendPercent: 0,
        totalDividendPercent: 15,
        bookClosureDate: '',
        agmDate: '2026-01-15',
      },
      {
        fiscalYear: '2082/83',
        bonusSharePercent: 10,
        rightSharePercent: 0,
        cashDividendPercent: 0,
        totalDividendPercent: 10,
        bookClosureDate: '2026-01-20',
        agmDate: '2026-01-10',
      },
    ];

    const res = computeAdjustmentLedger(rawSeries, actions, 'adjusted');
    expect(res.unappliedCount).toBe(1);
    const missing = res.ledger.find((e) => e.fiscalYear === '2081/82');
    expect(missing).toBeDefined();
    expect(missing?.applied).toBe(false);
    expect(missing?.status).toBe('UNAPPLIED');
    expect(missing?.unappliedReason).toBe('MISSING_BOOK_CLOSURE_DATE');
    // Only the 10% bonus action with bookClosureDate applies (not the 15% agmDate-only action)
    expect(res.getMultiplierForDate('2026-01-01')).toBeCloseTo(1 / 1.1, 12);
  });

  it('uses unrounded rawStepFactor in getMultiplierForDate while rounding display factors', () => {
    const rawSeries = [
      { date: '2025-01-01', close: 600 },
      { date: '2026-01-01', close: 550 },
    ];
    const actions: CorporateAction[] = [
      {
        fiscalYear: '2081/82',
        bonusSharePercent: 7,
        cashDividendPercent: 0,
        totalDividendPercent: 7,
        bookClosureDate: '2025-06-01',
        agmDate: '',
      },
      {
        fiscalYear: '2082/83',
        bonusSharePercent: 13,
        cashDividendPercent: 0,
        totalDividendPercent: 13,
        bookClosureDate: '2025-12-01',
        agmDate: '',
      },
    ];

    const res = computeAdjustmentLedger(rawSeries, actions, 'adjusted');
    const exactProduct = (1 / 1.07) * (1 / 1.13);
    const roundedProduct = (Math.round((1 / 1.07) * 1e6) / 1e6) * (Math.round((1 / 1.13) * 1e6) / 1e6);
    const actualMult = res.getMultiplierForDate('2025-01-01');
    expect(Math.abs(actualMult - exactProduct)).toBeLessThan(1e-12);
    expect(Math.abs(actualMult - roundedProduct)).toBeGreaterThan(1e-8);
    expect(res.ledger[0].stepFactor).toBe(Math.round((1 / 1.13) * 1e6) / 1e6);
  });
});
