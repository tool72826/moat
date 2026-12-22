import { NepseStock } from '../data/nepseData';
import { computeNepseCostBreakdown } from '../utils/nepseCostModel';

export type AlgoStrategy = 'MARKET' | 'LIMIT' | 'TWAP' | 'VWAP' | 'ICEBERG';

export interface OrderSlice {
  sliceIndex: number;
  scheduledTime: string;
  targetQuantity: number;
  expectedExecutionPrice: number;
  simulatedSlippageBps: number;
  status: 'PENDING' | 'EXECUTED' | 'DISGUISED';
  filledQuantity: number;
}

export interface AlgorithmicOrderPlan {
  orderId: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  strategy: AlgoStrategy;
  totalQuantity: number;
  targetPrice: number;
  estimatedTotalGrossAmount: number;
  estimatedBrokerCommission: number;
  estimatedSebonFee: number;
  estimatedDpFee: number;
  estimatedNetCashOutflow: number;
  expectedAvgExecutionPrice: number;
  totalEstimatedSlippageBps: number;
  slices: OrderSlice[];
  executionTimeframe: string;
  riskWarnings: string[];
}

export interface SimulatedTradeExecution {
  executionId: string;
  orderId: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  strategy: AlgoStrategy;
  executedQuantity: number;
  avgPrice: number;
  grossAmount: number;
  commission: number;
  sebonFee: number;
  dpFee: number;
  netCashAmount: number;
  timestamp: string;
}

export interface CustodialDematAccount {
  cashBalance: number;
  portfolioHoldings: Record<string, { shares: number; avgCost: number; currentPrice: number; marketValue: number; unrealizedPnl: number }>;
  executedTrades: SimulatedTradeExecution[];
}

// Effective-dated SEBON Tiered Brokerage Commission Calculator (canonical nepseCostModel)
export function calculateNepseBrokerageCommission(amount: number, tradeDate?: string): number {
  const res = computeNepseCostBreakdown({
    grossAmountNpr: amount,
    applyFees: amount > 0,
    side: 'BUY',
    tradeDate
  });
  return res.brokerCommissionNpr;
}

export function calculateExecutionCosts(grossAmount: number, tradeDate?: string) {
  const res = computeNepseCostBreakdown({
    grossAmountNpr: grossAmount,
    applyFees: grossAmount > 0,
    side: 'BUY',
    tradeDate
  });
  return {
    commission: res.brokerCommissionNpr,
    sebonFee: res.sebonFeeNpr,
    dpFee: res.dpFeeNpr,
    totalFees: res.commissionAndFeesNpr
  };
}

// Generates an institutional execution plan with realistic slice dynamics
export function generateAlgorithmicOrderPlan(
  stock: NepseStock,
  side: 'BUY' | 'SELL',
  strategy: AlgoStrategy,
  totalQuantity: number,
  limitPrice?: number,
  icebergDisplaySize: number = 500,
  intervalCount: number = 8
): AlgorithmicOrderPlan {
  const targetPrice = limitPrice && limitPrice > 0 ? limitPrice : stock.ltp;
  const dailyVol = stock.volume || 60000;

  // Slippage model: quadratic impact curve based on size vs daily volume
  const volumeRatio = totalQuantity / (dailyVol || 1);
  const baseSlippageBps = Math.min(180, Math.round(volumeRatio * 150));
  
  // Strategy slippage reduction factors
  let strategyDiscount = 1.0;
  if (strategy === 'TWAP') strategyDiscount = 0.55;
  else if (strategy === 'VWAP') strategyDiscount = 0.40;
  else if (strategy === 'ICEBERG') strategyDiscount = 0.35;
  else if (strategy === 'LIMIT') strategyDiscount = 0.20;

  const totalSlippageBps = Math.round(baseSlippageBps * strategyDiscount);
  const slippageMultiplier = side === 'BUY' ? (1 + totalSlippageBps / 10000) : (1 - totalSlippageBps / 10000);
  const expectedAvgPrice = Number((targetPrice * slippageMultiplier).toFixed(1));

  // Generate Slices
  const slices: OrderSlice[] = [];
  const startHour = 11;
  const totalMinutes = 240; // 11:00 AM to 3:00 PM (4 hours)
  const stepMinutes = Math.floor(totalMinutes / intervalCount);

  // NEPSE Historical Intraday Volume Weights (V-curve: high at open & close)
  const vwapWeights = [0.22, 0.14, 0.11, 0.09, 0.08, 0.10, 0.12, 0.14];

  let remainingQty = totalQuantity;

  for (let i = 0; i < intervalCount; i++) {
    const minOffset = i * stepMinutes;
    const hour = startHour + Math.floor(minOffset / 60);
    const minute = minOffset % 60;
    const timeStr = `${hour.toString().padStart(2, '0')}:${minute.toString().padStart(2, '0')} NPT`;

    let sliceQty = 0;
    if (i === intervalCount - 1) {
      sliceQty = remainingQty;
    } else {
      if (strategy === 'TWAP') {
        sliceQty = Math.round(totalQuantity / intervalCount);
      } else if (strategy === 'VWAP') {
        const weight = vwapWeights[i % vwapWeights.length] || (1 / intervalCount);
        sliceQty = Math.round(totalQuantity * weight);
      } else if (strategy === 'ICEBERG') {
        sliceQty = Math.min(remainingQty, icebergDisplaySize);
      } else {
        sliceQty = Math.round(totalQuantity / intervalCount);
      }
      sliceQty = Math.min(remainingQty, Math.max(10, Math.round(sliceQty / 10) * 10));
    }
    remainingQty -= sliceQty;

    // Small intra-slice price variation
    const sliceDev = (i - intervalCount / 2) * 0.001;
    const slicePrice = Number((expectedAvgPrice * (1 + sliceDev)).toFixed(1));
    const sliceSlipBps = Math.round(totalSlippageBps * (sliceQty / (totalQuantity || 1)) * 1.5);

    slices.push({
      sliceIndex: i + 1,
      scheduledTime: timeStr,
      targetQuantity: sliceQty,
      expectedExecutionPrice: slicePrice,
      simulatedSlippageBps: sliceSlipBps,
      status: strategy === 'ICEBERG' && i > 0 ? 'DISGUISED' : 'PENDING',
      filledQuantity: 0,
    });
  }

  const estimatedGrossAmount = Math.round(totalQuantity * expectedAvgPrice);
  const costs = calculateExecutionCosts(estimatedGrossAmount);
  const estimatedNetCashOutflow = side === 'BUY'
    ? estimatedGrossAmount + costs.totalFees
    : estimatedGrossAmount - costs.totalFees;

  const riskWarnings: string[] = [];
  if (volumeRatio > 0.15) {
    riskWarnings.push(`Order represents ${(volumeRatio * 100).toFixed(1)}% of 30D volume; high adverse selection risk.`);
  }
  if (stock.sector === 'Commercial Banks' && totalQuantity > 20000) {
    riskWarnings.push('Large block trade: Notify SEBON/NEPSE clearing house if crossing 0.5% paid-up capital threshold.');
  }
  if (strategy === 'MARKET' && totalSlippageBps > 50) {
    riskWarnings.push(`Market order projected to suffer ${totalSlippageBps} bps slippage. Prefer VWAP/TWAP slicing.`);
  }

  return {
    orderId: `ORD-${Date.now().toString().slice(-6)}`,
    symbol: stock.symbol,
    side,
    strategy,
    totalQuantity,
    targetPrice,
    estimatedTotalGrossAmount: estimatedGrossAmount,
    estimatedBrokerCommission: costs.commission,
    estimatedSebonFee: costs.sebonFee,
    estimatedDpFee: costs.dpFee,
    estimatedNetCashOutflow,
    expectedAvgExecutionPrice: expectedAvgPrice,
    totalEstimatedSlippageBps: totalSlippageBps,
    slices,
    executionTimeframe: `11:00 AM – 03:00 PM (${intervalCount} Slices)`,
    riskWarnings,
  };
}

export const INITIAL_DEMAT_ACCOUNT: CustodialDematAccount = {
  cashBalance: 5000000,
  portfolioHoldings: {},
  executedTrades: []
};

export function createInitialDematAccount(stocks: NepseStock[]): CustodialDematAccount {
  const holdings: CustodialDematAccount['portfolioHoldings'] = {};
  const topLiquid = [...stocks].sort((a, b) => b.turnover - a.turnover).slice(0, 3);
  for (const s of topLiquid) {
    if (s.ltp > 0) {
      const shares = s.ltp > 1000 ? 500 : 2000;
      const cost = s.previousClose > 0 ? s.previousClose : s.ltp;
      holdings[s.symbol] = {
        shares,
        avgCost: cost,
        currentPrice: s.ltp,
        marketValue: Math.round(shares * s.ltp),
        unrealizedPnl: Math.round(shares * (s.ltp - cost))
      };
    }
  }
  return {
    cashBalance: 5000000,
    portfolioHoldings: holdings,
    executedTrades: []
  };
}

