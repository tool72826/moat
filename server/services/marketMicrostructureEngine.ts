import type { NepseFloorSheetTrade } from '../../src/data/floorsheetData.ts';

export type LimitMagnetRegime =
  | 'NORMAL'
  | 'UPPER_MAGNET'
  | 'LOWER_MAGNET'
  | 'LOCKED_UPPER'
  | 'LOCKED_LOWER';

export interface PriceLimitMagnetInfo {
  bandPct: number;
  distanceToUpperPct: number;
  distanceToLowerPct: number;
  limitMagnetRegime: LimitMagnetRegime;
}

export interface JonesSizeTierStat {
  tradesCount: number;
  shares: number;
  turnoverNpr: number;
  turnoverPct: number;
  signedImbalanceNpr: number;
}

export interface JonesSizeTierBreakdown {
  totalTrades: number;
  totalTurnoverNpr: number;
  smallRetail: JonesSizeTierStat; // < NPR 50,000
  midActive: JonesSizeTierStat; // NPR 50,000 - 500,000
  bigMoney: JonesSizeTierStat; // > NPR 500,000
  bigMoneyNetImbalanceCr: number;
  retailFlowImbalanceCr: number;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * NEPSE migrated individual daily equity price limits from +/-10% to +/-15% effective April 2026.
 * Historical bars prior to 2026-04-01 use +/-10% to avoid lookahead distortion in backtests.
 */
export function getEffectivePriceLimitPct(dateIso?: string): number {
  const effectiveDate = (dateIso || new Date().toISOString().slice(0, 10)).slice(0, 10);
  return effectiveDate >= '2026-04-01' ? 15 : 10;
}

/**
 * Chen, Gao, He, Jiang & Xiong (price-limit magnet & volatility spillover model):
 * Detects whether a security is approaching or locked at its upper/lower daily circuit band.
 */
export function classifyPriceLimitMagnet(
  changePct: number,
  bandPct: number
): PriceLimitMagnetInfo {
  const band = Math.max(10, bandPct || 15);
  const safeChg = Number.isFinite(changePct) ? changePct : 0;
  const distanceToUpperPct = round2(band - safeChg);
  const distanceToLowerPct = round2(safeChg + band);

  let limitMagnetRegime: LimitMagnetRegime = 'NORMAL';
  if (safeChg >= band - 0.45) {
    limitMagnetRegime = 'LOCKED_UPPER';
  } else if (safeChg <= -band + 0.45) {
    limitMagnetRegime = 'LOCKED_LOWER';
  } else if (safeChg >= band - 2.5) {
    limitMagnetRegime = 'UPPER_MAGNET';
  } else if (safeChg <= -band + 2.5) {
    limitMagnetRegime = 'LOWER_MAGNET';
  }

  return {
    bandPct: band,
    distanceToUpperPct,
    distanceToLowerPct,
    limitMagnetRegime
  };
}

/**
 * Computes execution fill probability [0.12 .. 1.00] adjusted for price-limit queue rationing
 * and order-to-ADTV participation size.
 */
export function computeLimitAdjustedFillProbability(
  side: 'BUY' | 'SELL',
  changePct: number,
  bandPct: number,
  orderToAdtvRatio = 0.05
): number {
  const info = classifyPriceLimitMagnet(changePct, bandPct);
  let baseProb = 1.0;

  if (side === 'BUY') {
    if (info.limitMagnetRegime === 'LOCKED_UPPER') baseProb = 0.15;
    else if (info.limitMagnetRegime === 'UPPER_MAGNET') {
      const prox = clamp((2.5 - info.distanceToUpperPct) / 2.5, 0, 1);
      baseProb = 0.65 - prox * 0.3;
    } else if (info.limitMagnetRegime === 'LOWER_MAGNET') {
      baseProb = 0.92;
    } else if (info.limitMagnetRegime === 'LOCKED_LOWER') {
      baseProb = 0.94;
    }
  } else {
    if (info.limitMagnetRegime === 'LOCKED_LOWER') baseProb = 0.12;
    else if (info.limitMagnetRegime === 'LOWER_MAGNET') {
      const prox = clamp((2.5 - info.distanceToLowerPct) / 2.5, 0, 1);
      baseProb = 0.62 - prox * 0.3;
    } else if (info.limitMagnetRegime === 'UPPER_MAGNET') {
      baseProb = 0.94;
    } else if (info.limitMagnetRegime === 'LOCKED_UPPER') {
      baseProb = 0.96;
    }
  }

  // Heavy order participation vs 20D ADTV creates additional queue slippage
  const participationPenalty = clamp(Math.max(0, orderToAdtvRatio - 0.12) * 0.45, 0, 0.35);
  return round2(clamp(baseProb - participationPenalty, 0.12, 1.0));
}

/**
 * Jones, Shi, Zhang & Zhang (2025) retail vs. institutional ticket-size classification:
 *  - Small Retail:  < रू 50,000 per print
 *  - Mid Active:    रू 50,000 – रू 500,000 per print
 *  - Big Money:     > रू 500,000 per print
 * Signed order flow uses Lee-Ready tick rule per symbol so intraday masked broker IDs still emit clean flow imbalance.
 */
export function computeJonesSizeTierBreakdown(
  trades: NepseFloorSheetTrade[]
): JonesSizeTierBreakdown {
  const makeEmpty = (): JonesSizeTierStat => ({
    tradesCount: 0,
    shares: 0,
    turnoverNpr: 0,
    turnoverPct: 0,
    signedImbalanceNpr: 0
  });

  const smallRetail = makeEmpty();
  const midActive = makeEmpty();
  const bigMoney = makeEmpty();

  if (!trades || trades.length === 0) {
    return {
      totalTrades: 0,
      totalTurnoverNpr: 0,
      smallRetail,
      midActive,
      bigMoney,
      bigMoneyNetImbalanceCr: 0,
      retailFlowImbalanceCr: 0
    };
  }

  let totalTurnover = 0;
  const lastRateBySym = new Map<string, number>();
  const lastSignBySym = new Map<string, number>();

  for (let i = 0; i < trades.length; i++) {
    const t = trades[i];
    const amt = Number(t.amount || 0);
    const qty = Number(t.quantity || 0);
    if (amt <= 0) continue;

    totalTurnover += amt;

    const prevRate = lastRateBySym.get(t.symbol);
    let sign = lastSignBySym.get(t.symbol) ?? 1;
    if (prevRate !== undefined) {
      if (t.rate > prevRate) sign = 1;
      else if (t.rate < prevRate) sign = -1;
    }
    lastRateBySym.set(t.symbol, t.rate);
    lastSignBySym.set(t.symbol, sign);

    const bucket = amt < 50_000 ? smallRetail : amt <= 500_000 ? midActive : bigMoney;
    bucket.tradesCount += 1;
    bucket.shares += qty;
    bucket.turnoverNpr += amt;
    bucket.signedImbalanceNpr += sign * amt;
  }

  if (totalTurnover > 0) {
    smallRetail.turnoverPct = round2((smallRetail.turnoverNpr / totalTurnover) * 100);
    midActive.turnoverPct = round2((midActive.turnoverNpr / totalTurnover) * 100);
    bigMoney.turnoverPct = round2((bigMoney.turnoverNpr / totalTurnover) * 100);
  }

  return {
    totalTrades: trades.length,
    totalTurnoverNpr: Math.round(totalTurnover),
    smallRetail,
    midActive,
    bigMoney,
    bigMoneyNetImbalanceCr: round2(bigMoney.signedImbalanceNpr / 10_000_000),
    retailFlowImbalanceCr: round2(smallRetail.signedImbalanceNpr / 10_000_000)
  };
}
