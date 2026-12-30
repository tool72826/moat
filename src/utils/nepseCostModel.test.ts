import { describe, expect, it } from 'vitest';
import {
  resolveNepseCostSchedule,
  resolveCgtRatePct,
  computeNepseCostBreakdown,
  inspectCgtBoundaryCrossings,
  BROKER_TIERS_PRE_2021_VERIFICATION_STATUS,
} from './nepseCostModel.ts';
import { computeNepseOrderCharges } from '../services/tmsTradeSimulator.ts';
import { calculateExecutionCosts } from '../services/algorithmicExecutionEngine.ts';

describe('nepseCostModel effective-dated schedules (Docs cost_tax_model.md)', () => {
  it('applies exact brokerage regimes across 2021-01-04 and 2024-05-14 boundaries', () => {
    const pre2024 = computeNepseCostBreakdown({
      grossAmountNpr: 100_000,
      side: 'BUY',
      tradeDate: '2024-05-13',
    });
    expect(pre2024.brokerRatePct).toBe(0.37);

    const since2024 = computeNepseCostBreakdown({
      grossAmountNpr: 100_000,
      side: 'BUY',
      tradeDate: '2024-05-14',
    });
    expect(since2024.brokerRatePct).toBe(0.33);
    expect(since2024.sebonFeeRate).toBe(0.00015);
    expect(since2024.dpFeeNpr).toBe(0); // Docs B.3: sell side only

    // Full post-2024-05-14 5-tier ladder: 0.36 / 0.33 / 0.31 / 0.27 / 0.24%
    const amounts = [20_000, 100_000, 1_000_000, 5_000_000, 20_000_000];
    const rates = amounts.map(
      (amt) =>
        computeNepseCostBreakdown({
          grossAmountNpr: amt,
          side: 'BUY',
          tradeDate: '2026-12-01',
        }).brokerRatePct
    );
    expect(rates).toEqual([0.36, 0.33, 0.31, 0.27, 0.24]);
  });

  it('enforces CGT regime windows and carries both 2026-09-16 default and 2026-09-22 alt boundaries', () => {
    const preBudget = resolveNepseCostSchedule('2026-07-16');
    expect(preBudget.cgtIndividualShortPct).toBe(7.5);
    expect(preBudget.cgtIndividualLongPct).toBe(5.0);

    const budgetHike = resolveNepseCostSchedule('2026-07-17');
    expect(budgetHike.cgtIndividualShortPct).toBe(10.0);
    expect(budgetHike.cgtIndividualLongPct).toBe(7.5);

    // Ambiguity window: 2026-09-16 .. 2026-09-21 differs by boundary mode
    const sept16Default = resolveNepseCostSchedule('2026-09-16', 'default_2026_09_16');
    const sept16Alt = resolveNepseCostSchedule('2026-09-16', 'alt_2026_09_22');
    expect(sept16Default.cgtIndividualShortPct).toBe(5.0);
    expect(sept16Default.cgtIndividualLongPct).toBe(3.75);
    expect(sept16Alt.cgtIndividualShortPct).toBe(10.0);
    expect(sept16Alt.cgtIndividualLongPct).toBe(7.5);

    const sept22Alt = resolveNepseCostSchedule('2026-09-22', 'alt_2026_09_22');
    expect(sept22Alt.cgtIndividualShortPct).toBe(5.0);
    expect(sept22Alt.cgtIndividualLongPct).toBe(3.75);
  });

  it('detects CGT boundary crossings for backtest sensitivity runs', () => {
    const crossing = inspectCgtBoundaryCrossings('2026-06-01', '2026-10-01');
    expect(crossing.crossesAnyBoundary).toBe(true);
    expect(crossing.crosses20260717).toBe(true);
    expect(crossing.spansAmbiguityWindow).toBe(true);

    const postWindow = inspectCgtBoundaryCrossings('2026-10-01', '2026-12-15');
    expect(postWindow.crossesAnyBoundary).toBe(false);
  });

  it('keeps client TMS simulator & algo execution aligned with effective-dated schedule', () => {
    const tmsCharges = computeNepseOrderCharges({
      quantity: 1000,
      price: 5000, // 5,000,000 NPR -> 0.27% slab
      side: 'SELL',
      avgCost: 4000,
      cgtHorizon: 'LONG_TERM',
      tradeDate: '2026-12-15',
    });
    expect(tmsCharges.commissionRatePct).toBe(0.27);
    expect(tmsCharges.cgtRatePct).toBe(3.75);
    expect(tmsCharges.dpCharge).toBe(25);
    expect(tmsCharges.sebonFee).toBe(750);

    const algoCosts = calculateExecutionCosts(20_000_000, '2026-12-15');
    expect(algoCosts.commission).toBe(48_000); // 0.24% slab
    expect(algoCosts.sebonFee).toBe(3_000); // 0.015%
    expect(algoCosts.dpFee).toBe(0); // calculateExecutionCosts uses side: 'BUY'; Docs B.3 sell side only
  });

  it('treats holdingDays === 365 as short-term CGT (holdingDays > 365 per Docs B.1)', () => {
    const sched = resolveNepseCostSchedule('2026-12-15');
    expect(resolveCgtRatePct(sched, 364, 'INDIVIDUAL')).toBe(5.0);
    expect(resolveCgtRatePct(sched, 365, 'INDIVIDUAL')).toBe(5.0);
    expect(resolveCgtRatePct(sched, 366, 'INDIVIDUAL')).toBe(3.75);
    expect(resolveCgtRatePct(sched, 365, 'INSTITUTIONAL')).toBe(10.0);

    const buyDp = computeNepseCostBreakdown({ grossAmountNpr: 100_000, side: 'BUY', tradeDate: '2026-12-15' });
    const sellDp = computeNepseCostBreakdown({ grossAmountNpr: 100_000, side: 'SELL', tradeDate: '2026-12-15' });
    expect(buyDp.dpFeeNpr).toBe(0);
    expect(sellDp.dpFeeNpr).toBe(25);
  });

  it('exposes SECONDARY dividend tax (5%) and close-out penalty (20%) and marks 2016 broker tiers UNKNOWN', () => {
    const pre2021 = resolveNepseCostSchedule('2018-01-01');
    expect(pre2021.brokerTiersVerificationStatus).toBe('UNKNOWN');
    expect(BROKER_TIERS_PRE_2021_VERIFICATION_STATUS).toBe('UNKNOWN');
    expect(pre2021.dividendTaxPct).toBe(5.0);
    expect(pre2021.dividendTaxEvidenceTier).toBe('SECONDARY');
    expect(pre2021.closeOutPenaltyPct).toBe(20.0);
    expect(pre2021.closeOutPenaltyEvidenceTier).toBe('SECONDARY');

    const active = resolveNepseCostSchedule('2026-12-15');
    expect(active.brokerTiersVerificationStatus).toBe('VERIFIED_SECONDARY');
    expect(active.dividendTaxPct).toBe(5.0);
    expect(active.dividendTaxEvidenceTier).toBe('SECONDARY');
    expect(active.closeOutPenaltyPct).toBe(20.0);
    expect(active.closeOutPenaltyEvidenceTier).toBe('SECONDARY');
  });
});
