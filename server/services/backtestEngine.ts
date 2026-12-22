import { MarketSnapshotEngine } from './marketSnapshotEngine.ts';
import {
  computeLimitAdjustedFillProbability,
  getEffectivePriceLimitPct
} from './marketMicrostructureEngine.ts';
import { nepseRealDataService } from './nepseRealDataService.ts';
import { computeDateAwareNepseCost } from './honestValidationEngine.ts';
import { adjustHistoricalSeries } from '../../src/utils/priceAdjuster.ts';
import {
  inspectCgtBoundaryCrossings,
  type CgtBoundaryMode
} from '../../src/utils/nepseCostModel.ts';
import type {
  BacktestCandleBar,
  BacktestCgtBoundarySensitivity,
  BacktestEquityPoint,
  BacktestResultPayload,
  BacktestSummaryMetrics,
  BacktestTradeRecord,
  StrategyBlueprint,
  StrategyMetricKey,
  StrategyRuleNode,
  WalkForwardConfig,
  WalkForwardFoldResult,
  WalkForwardResultPayload
} from '../../src/types/researchAndStrategy.ts';

interface PreparedBarSeries {
  bars: BacktestCandleBar[];
  metrics: Record<StrategyMetricKey, number[]>;
  regimeLabels: string[];
  benchmarkCloseByDate: Map<string, number>;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/**
 * Authentic NEPSE Equity Commission + SEBON + रू 25 DP Fee Calculation (Date-Aware Historical CGT & Brokerage Brackets)
 */
export function computeNepseTransactionFee(
  grossAmountNpr: number,
  applyNepseFees: boolean,
  side: 'BUY' | 'SELL',
  holdingDays = 0,
  grossProfitNpr = 0,
  tradeDate?: string,
  boundaryMode: CgtBoundaryMode = 'default_2026_09_16'
): { commissionAndFeesNpr: number; cgtNpr: number } {
  const res = computeDateAwareNepseCost(
    grossAmountNpr,
    applyNepseFees,
    side,
    tradeDate,
    holdingDays,
    grossProfitNpr,
    'INDIVIDUAL',
    boundaryMode
  );
  return {
    commissionAndFeesNpr: res.commissionAndFeesNpr,
    cgtNpr: res.cgtNpr
  };
}

function computeSmaArray(closes: number[], period: number): number[] {
  const out = new Array<number>(closes.length).fill(Number.NaN);
  let sum = 0;
  for (let i = 0; i < closes.length; i++) {
    sum += closes[i];
    if (i >= period) sum -= closes[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

function computeEmaArray(closes: number[], period: number): number[] {
  const out = new Array<number>(closes.length).fill(Number.NaN);
  if (closes.length === 0) return out;
  const k = 2 / (period + 1);
  let ema = closes[0];
  out[0] = ema;
  for (let i = 1; i < closes.length; i++) {
    ema = closes[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

function computeRsi14Array(closes: number[]): number[] {
  const out = new Array<number>(closes.length).fill(50);
  if (closes.length < 15) return out;
  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= 14; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum += Math.abs(diff);
  }
  let avgGain = gainSum / 14;
  let avgLoss = lossSum / 14;
  out[14] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = 15; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const g = diff > 0 ? diff : 0;
    const l = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * 13 + g) / 14;
    avgLoss = (avgLoss * 13 + l) / 14;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

function computeMacdArrays(closes: number[]): {
  line: number[];
  signal: number[];
  hist: number[];
} {
  const ema12 = computeEmaArray(closes, 12);
  const ema26 = computeEmaArray(closes, 26);
  const line = closes.map((_, i) => ema12[i] - ema26[i]);
  const signal = computeEmaArray(line, 9);
  const hist = line.map((v, i) => v - signal[i]);
  return { line, signal, hist };
}

function computeBollingerArrays(closes: number[], period = 20, mult = 2): {
  upper: number[];
  lower: number[];
} {
  const sma = computeSmaArray(closes, period);
  const upper = new Array<number>(closes.length).fill(Number.NaN);
  const lower = new Array<number>(closes.length).fill(Number.NaN);
  for (let i = period - 1; i < closes.length; i++) {
    let variance = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = closes[j] - sma[i];
      variance += d * d;
    }
    const sd = Math.sqrt(variance / period);
    upper[i] = sma[i] + mult * sd;
    lower[i] = sma[i] - mult * sd;
  }
  return { upper, lower };
}

function computeSuperTrendArray(bars: BacktestCandleBar[], period = 10, mult = 3): number[] {
  const out = new Array<number>(bars.length).fill(Number.NaN);
  if (bars.length === 0) return out;
  const tr = bars.map((b, i) => {
    if (i === 0) return b.high - b.low;
    const pc = bars[i - 1].close;
    return Math.max(b.high - b.low, Math.abs(b.high - pc), Math.abs(b.low - pc));
  });
  const atr = computeSmaArray(tr, period);
  let upperBand = bars[0].close;
  let lowerBand = bars[0].close;
  let trendUp = true;

  for (let i = 0; i < bars.length; i++) {
    const a = Number.isFinite(atr[i]) ? atr[i] : tr[i];
    const hl2 = (bars[i].high + bars[i].low) / 2;
    const basicUpper = hl2 + mult * a;
    const basicLower = hl2 - mult * a;

    if (i > 0) {
      upperBand =
        basicUpper < upperBand || bars[i - 1].close > upperBand ? basicUpper : upperBand;
      lowerBand =
        basicLower > lowerBand || bars[i - 1].close < lowerBand ? basicLower : lowerBand;
      if (bars[i].close > upperBand) trendUp = true;
      else if (bars[i].close < lowerBand) trendUp = false;
    }
    out[i] = trendUp ? lowerBand : upperBand;
  }
  return out;
}

/**
 * Rolling Causal 5-State Market Regime Inference (Zero Look-Ahead Bias)
 * States: 0=Crash, 1=Bear, 2=Sideways, 3=Bull, 4=Euphoria
 */
function computeCausalRegimeSeries(bars: BacktestCandleBar[]): {
  codes: number[];
  bullProbs: number[];
  labels: string[];
} {
  const n = bars.length;
  const codes = new Array<number>(n).fill(2);
  const bullProbs = new Array<number>(n).fill(35);
  const labels = new Array<string>(n).fill('Sideways');
  const names = ['Crash', 'Bear', 'Sideways', 'Bull', 'Euphoria'];

  const sma20 = computeSmaArray(
    bars.map((b) => b.close),
    20
  );

  for (let i = 10; i < n; i++) {
    const c = Number.isFinite(bars[i].close) && bars[i].close > 0 ? bars[i].close : 1;
    const c5 = bars[Math.max(0, i - 5)].close;
    const c20 = bars[Math.max(0, i - 20)].close;
    const ret5 = c5 > 0 && Number.isFinite(c5) ? ((c - c5) / c5) * 100 : 0;
    const ret20 = c20 > 0 && Number.isFinite(c20) ? ((c - c20) / c20) * 100 : 0;
    const ma20 = Number.isFinite(sma20[i]) && sma20[i] > 0 ? sma20[i] : c;
    const distMa = ma20 > 0 ? ((c - ma20) / ma20) * 100 : 0;

    // Causal 20-day realized annualized volatility
    let sqSum = 0;
    let cnt = 0;
    for (let j = Math.max(1, i - 19); j <= i; j++) {
      const prevClose = bars[j - 1].close;
      const currClose = bars[j].close;
      const r = prevClose > 0 && Number.isFinite(prevClose) && Number.isFinite(currClose)
        ? (currClose - prevClose) / prevClose
        : 0;
      if (Number.isFinite(r)) {
        sqSum += r * r;
        cnt++;
      }
    }
    const vol = cnt > 1 ? Math.sqrt(sqSum / cnt) * Math.sqrt(252) * 100 : 25;

    // Score states using structural return + trend + volatility alignment
    const compositeRaw = ret20 * 0.45 + ret5 * 0.35 + distMa * 0.45;
    const composite = Number.isFinite(compositeRaw) ? compositeRaw : 0;
    let state = 2;
    if (composite <= -10 || (ret5 <= -6 && vol > 40)) state = 0;
    else if (composite <= -3) state = 1;
    else if (composite >= 14 && vol > 34) state = 4;
    else if (composite >= 3.5) state = 3;
    else state = 2;

    const bullProb = Math.max(
      5,
      Math.min(95, Math.round(50 + composite * 2.8 - Math.max(0, vol - 40) * 0.4))
    );
    codes[i] = state;
    bullProbs[i] = Number.isFinite(bullProb) ? bullProb : 50;
    labels[i] = names[state];
  }

  return { codes, bullProbs, labels };
}

async function prepareHistoricalSeries(
  symbol: string,
  adjustmentMode: StrategyBlueprint['adjustmentMode'],
  lookbackBars: number
): Promise<PreparedBarSeries> {
  const cleanSym = symbol.trim().toUpperCase();
  const [snapshot, detail, nepseBenchmark] = await Promise.all([
    MarketSnapshotEngine.getCurrentSnapshot(),
    nepseRealDataService.getStockDetail(cleanSym, false),
    nepseRealDataService.getNepseDailyBenchmark(1600).catch(() => ({ series: [] }))
  ]);

  const rawHistory =
    detail.history5Y && detail.history5Y.length > 0
      ? detail.history5Y
      : detail.history1Y || [];

  const adjusted = adjustHistoricalSeries(rawHistory, detail.corporateActions || [], adjustmentMode).series;

  const seen = new Set<string>();
  let bars: BacktestCandleBar[] = [];
  for (const pt of adjusted) {
    if (!pt.date || pt.close <= 0 || seen.has(pt.date)) continue;
    seen.add(pt.date);
    const o = pt.open > 0 ? pt.open : pt.close;
    bars.push({
      time: pt.date,
      open: round2(o),
      high: round2(Math.max(pt.high || pt.close, o, pt.close)),
      low: round2(Math.min(pt.low || pt.close, o, pt.close)),
      close: round2(pt.close),
      volume: Math.max(0, Number(pt.volume || 0))
    });
  }

  const liveStock = snapshot.stocks.find((s) => s.symbol.toUpperCase() === cleanSym);
  if (liveStock && liveStock.ltp > 0) {
    const activeDate = snapshot.date || new Date().toISOString().slice(0, 10);
    if (bars.length === 0 || bars[bars.length - 1].time < activeDate) {
      bars.push({
        time: activeDate,
        open: round2(liveStock.open > 0 ? liveStock.open : liveStock.ltp),
        high: round2(liveStock.high > 0 ? liveStock.high : liveStock.ltp),
        low: round2(liveStock.low > 0 ? liveStock.low : liveStock.ltp),
        close: round2(liveStock.ltp),
        volume: Math.max(0, liveStock.volume || 0)
      });
    }
  }

  const boundedLookback = Math.max(90, Math.min(2000, lookbackBars || 500));
  if (bars.length > boundedLookback) {
    bars = bars.slice(-boundedLookback);
  }

  if (bars.length < 30) {
    throw new Error(`Insufficient historical OHLCV bars for ${cleanSym} (${bars.length} sessions available).`);
  }

  const closes = bars.map((b) => b.close);
  const volumes = bars.map((b) => b.volume);

  const sma10 = computeSmaArray(closes, 10);
  const sma20 = computeSmaArray(closes, 20);
  const sma50 = computeSmaArray(closes, 50);
  const sma200 = computeSmaArray(closes, 200);
  const ema9 = computeEmaArray(closes, 9);
  const ema20 = computeEmaArray(closes, 20);
  const ema50 = computeEmaArray(closes, 50);
  const rsi14 = computeRsi14Array(closes);
  const macd = computeMacdArrays(closes);
  const bb = computeBollingerArrays(closes, 20, 2);
  const superTrend = computeSuperTrendArray(bars, 10, 3);
  const volAvg20 = computeSmaArray(volumes, 20);
  const regime = computeCausalRegimeSeries(bars);

  // Rolling 20-bar VWAP & distance from rolling 52W (240 bar) high
  const vwap = new Array<number>(bars.length).fill(Number.NaN);
  const volRatio20 = new Array<number>(bars.length).fill(1);
  const pctFrom52wHigh = new Array<number>(bars.length).fill(0);

  for (let i = 0; i < bars.length; i++) {
    let pvSum = 0;
    let vSum = 0;
    for (let j = Math.max(0, i - 19); j <= i; j++) {
      const typical = (bars[j].high + bars[j].low + bars[j].close) / 3;
      const v = Math.max(1, bars[j].volume);
      pvSum += typical * v;
      vSum += v;
    }
    vwap[i] = vSum > 0 ? pvSum / vSum : bars[i].close;
    volRatio20[i] =
      Number.isFinite(volAvg20[i]) && volAvg20[i] > 0 ? bars[i].volume / volAvg20[i] : 1;

    let high52 = bars[i].high;
    for (let j = Math.max(0, i - 239); j <= i; j++) {
      if (bars[j].high > high52) high52 = bars[j].high;
    }
    pctFrom52wHigh[i] = high52 > 0 ? ((bars[i].close - high52) / high52) * 100 : 0;
  }

  const benchmarkCloseByDate = new Map<string, number>();
  for (const pt of nepseBenchmark.series || []) {
    if (pt.date && pt.close > 0) {
      benchmarkCloseByDate.set(pt.date, pt.close);
    }
  }

  return {
    bars,
    metrics: {
      CLOSE: closes,
      SMA_10: sma10,
      SMA_20: sma20,
      SMA_50: sma50,
      SMA_200: sma200,
      EMA_9: ema9,
      EMA_20: ema20,
      EMA_50: ema50,
      VWAP: vwap,
      BB_UPPER: bb.upper,
      BB_LOWER: bb.lower,
      SUPERTREND: superTrend,
      RSI_14: rsi14,
      MACD_LINE: macd.line,
      MACD_SIGNAL: macd.signal,
      MACD_HIST: macd.hist,
      VOLUME_RATIO_20: volRatio20,
      PCT_FROM_52W_HIGH: pctFrom52wHigh,
      REGIME_CODE: regime.codes,
      REGIME_BULL_PROB: regime.bullProbs
    },
    regimeLabels: regime.labels,
    benchmarkCloseByDate
  };
}

function evalRuleAtBar(
  rule: StrategyRuleNode,
  i: number,
  metrics: Record<StrategyMetricKey, number[]>
): boolean {
  if (i < 1) return false;
  const leftArr = metrics[rule.leftMetric];
  if (!leftArr) return false;
  const lNow = leftArr[i];
  const lPrev = leftArr[i - 1];
  if (!Number.isFinite(lNow) || !Number.isFinite(lPrev)) return false;

  let rNow: number;
  let rPrev: number;
  if (rule.rightType === 'METRIC' && rule.rightMetric && metrics[rule.rightMetric]) {
    rNow = metrics[rule.rightMetric][i];
    rPrev = metrics[rule.rightMetric][i - 1];
  } else {
    rNow = Number(rule.rightValue ?? 0);
    rPrev = rNow;
  }
  if (!Number.isFinite(rNow) || !Number.isFinite(rPrev)) return false;

  switch (rule.operator) {
    case 'CROSS_ABOVE':
      return lPrev <= rPrev && lNow > rNow;
    case 'CROSS_BELOW':
      return lPrev >= rPrev && lNow < rNow;
    case 'GT':
      return lNow > rNow;
    case 'LT':
      return lNow < rNow;
    default:
      return false;
  }
}

function evalRuleGroup(
  rules: StrategyRuleNode[],
  combinator: 'AND' | 'OR',
  i: number,
  metrics: Record<StrategyMetricKey, number[]>
): boolean {
  if (!rules || rules.length === 0) return false;
  if (combinator === 'AND') {
    for (const r of rules) {
      if (!evalRuleAtBar(r, i, metrics)) return false;
    }
    return true;
  }
  for (const r of rules) {
    if (evalRuleAtBar(r, i, metrics)) return true;
  }
  return false;
}

function daysBetween(startDate: string, endDate: string): number {
  const a = new Date(startDate).getTime();
  const b = new Date(endDate).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 1;
  return Math.max(1, Math.round((b - a) / 86_400_000));
}

function simulateWindow(
  prepared: PreparedBarSeries,
  blueprint: StrategyBlueprint,
  startIdx: number,
  endIdx: number,
  boundaryMode: CgtBoundaryMode = 'default_2026_09_16'
): {
  metrics: BacktestSummaryMetrics;
  equityCurve: BacktestEquityPoint[];
  trades: BacktestTradeRecord[];
} {
  const { bars, metrics: metricSeries, regimeLabels, benchmarkCloseByDate } = prepared;
  const risk = blueprint.riskConfig;
  const initialCapital = Math.max(10_000, risk.initialCapital || 1_000_000);
  const posPct = Math.max(0.05, Math.min(1, (risk.positionSizePct || 100) / 100));
  const slip = Math.max(0, (risk.slippageBps || 0) / 10_000);

  let cash = initialCapital;
  const pendingCashQueue: Array<{ settleIdx: number; amount: number }> = [];
  let shares = 0;
  let entryPrice = 0;
  let entryDate = '';
  let entryBarIdx = -1;
  let entryFeePaid = 0;
  let highestSinceEntry = 0;
  let inPositionBars = 0;
  let blockedByLimitCount = 0;

  let peakEquity = initialCapital;
  let maxDrawdownPct = 0;
  let totalFeesPaidNpr = 0;
  let totalCgtPaidNpr = 0;

  const trades: BacktestTradeRecord[] = [];
  const equityCurve: BacktestEquityPoint[] = [];
  const dailyReturns: number[] = [];

  const firstClose = bars[startIdx].close;
  const firstBench = benchmarkCloseByDate.get(bars[startIdx].time) ?? null;

  let prevEquity = initialCapital;

  for (let i = startIdx; i <= endIdx; i++) {
    const bar = bars[i];
    // Release T+2 settled proceeds into available cash
    for (let q = pendingCashQueue.length - 1; q >= 0; q--) {
      if (i >= pendingCashQueue[q].settleIdx) {
        cash += pendingCashQueue[q].amount;
        pendingCashQueue.splice(q, 1);
      }
    }

    const prevBar = i > 0 ? bars[i - 1] : bar;
    const barChangePct = prevBar.close > 0 ? ((bar.close - prevBar.close) / prevBar.close) * 100 : 0;
    const adtvStart = Math.max(0, i - 19);
    let adtvSum = 0;
    for (let k = adtvStart; k <= i; k++) {
      adtvSum += bars[k].close * Math.max(100, bars[k].volume || 0);
    }
    const adtv20 = Math.max(500_000, adtvSum / Math.max(1, i - adtvStart + 1));
    const effectiveBandPct = getEffectivePriceLimitPct(bar.time);

    // Check exit conditions if currently holding position
    if (shares > 0) {
      inPositionBars++;
      if (bar.high > highestSinceEntry) highestSinceEntry = bar.high;
      const heldDays = daysBetween(entryDate, bar.time);

      let exitReason: BacktestTradeRecord['exitReason'] | null = null;
      let fillPrice = bar.close;

      if (risk.stopLossPct > 0) {
        const stopPrice = entryPrice * (1 - risk.stopLossPct / 100);
        if (bar.low <= stopPrice) {
          exitReason = 'STOP_LOSS';
          fillPrice = Math.min(bar.open, stopPrice);
        }
      }
      if (!exitReason && risk.takeProfitPct > 0) {
        const targetPrice = entryPrice * (1 + risk.takeProfitPct / 100);
        if (bar.high >= targetPrice) {
          exitReason = 'TAKE_PROFIT';
          fillPrice = Math.max(bar.open, targetPrice);
        }
      }
      if (!exitReason && risk.trailingStopPct > 0) {
        const trailStop = highestSinceEntry * (1 - risk.trailingStopPct / 100);
        if (bar.low <= trailStop) {
          exitReason = 'TRAILING_STOP';
          fillPrice = Math.min(bar.open, trailStop);
        }
      }
      if (!exitReason && risk.maxHoldingDays > 0 && heldDays >= risk.maxHoldingDays) {
        exitReason = 'MAX_HOLD';
        fillPrice = bar.close;
      }
      if (!exitReason && evalRuleGroup(blueprint.exitRules, blueprint.exitCombinator, i, metricSeries)) {
        exitReason = 'RULE_EXIT';
        fillPrice = bar.close;
      }
      if (!exitReason && i === endIdx) {
        exitReason = 'END_OF_SERIES';
        fillPrice = bar.close;
      }

      if (exitReason) {
        const sellNotionalEst = shares * fillPrice;
        const sellFillProb =
          i === endIdx
            ? 1.0
            : computeLimitAdjustedFillProbability('SELL', barChangePct, effectiveBandPct, sellNotionalEst / adtv20);

        if (sellFillProb < 0.35 && i < endIdx) {
          blockedByLimitCount++;
        } else {
          const queueHaircut = sellFillProb < 0.7 ? 0.0025 : 0;
          const execSell = fillPrice * (1 - slip - queueHaircut);
          const grossSell = shares * execSell;
          const grossBuy = shares * entryPrice;
          const grossPnl = grossSell - grossBuy;
          const { commissionAndFeesNpr: sellFee, cgtNpr } = computeNepseTransactionFee(
            grossSell,
            risk.applyNepseFees,
            'SELL',
            heldDays,
            grossPnl,
            bar.time,
            boundaryMode
          );
          const netProceeds = Math.max(0, grossSell - sellFee - cgtNpr);
          // Authentic T+2 settlement lockup before proceeds can fund fresh buys
          if (i === endIdx) {
            cash += netProceeds;
          } else {
            pendingCashQueue.push({ settleIdx: i + 2, amount: netProceeds });
          }

          const totalFees = round2(entryFeePaid + sellFee);
          totalFeesPaidNpr += sellFee;
          totalCgtPaidNpr += cgtNpr;

          const netPnl = round2(grossPnl - totalFees - cgtNpr);
          const costBasis = grossBuy + entryFeePaid;
          const retPct = costBasis > 0 ? round2((netPnl / costBasis) * 100) : 0;

          trades.push({
            id: trades.length + 1,
            entryDate,
            exitDate: bar.time,
            entryPrice: round2(entryPrice),
            exitPrice: round2(execSell),
            shares,
            holdingDays: heldDays,
            exitReason,
            grossPnlNpr: round2(grossPnl),
            feesNpr: totalFees,
            cgtNpr,
            netPnlNpr: netPnl,
            returnPct: retPct
          });

          shares = 0;
          entryPrice = 0;
          entryDate = '';
          entryBarIdx = -1;
          entryFeePaid = 0;
          highestSinceEntry = 0;
        }
      }
    } else if (i < endIdx) {
      // Check entry signal (avoid entering on final bar of window)
      if (evalRuleGroup(blueprint.entryRules, blueprint.entryCombinator, i, metricSeries)) {
        const budget = cash * posPct;
        const buyFillProb = computeLimitAdjustedFillProbability('BUY', barChangePct, effectiveBandPct, budget / adtv20);
        if (buyFillProb < 0.35) {
          blockedByLimitCount++;
        } else {
          const queueSlip = buyFillProb < 0.7 ? 0.0025 : 0;
          const execBuy = bar.close * (1 + slip + queueSlip);
          const estGrossShares = Math.floor((budget * 0.992) / execBuy);
          if (estGrossShares >= 1) {
            const grossBuy = estGrossShares * execBuy;
            const { commissionAndFeesNpr: buyFee } = computeNepseTransactionFee(
              grossBuy,
              risk.applyNepseFees,
              'BUY',
              0,
              0,
              bar.time,
              boundaryMode
            );
            if (cash >= grossBuy + buyFee) {
              cash -= grossBuy + buyFee;
              shares = estGrossShares;
              entryPrice = execBuy;
              entryDate = bar.time;
              entryBarIdx = i;
              entryFeePaid = buyFee;
              highestSinceEntry = bar.high;
              totalFeesPaidNpr += buyFee;
            }
          }
        }
      }
    }

    const unsettledCash = pendingCashQueue.reduce((s, q) => s + q.amount, 0);
    const equity = cash + unsettledCash + shares * bar.close;
    if (equity > peakEquity) peakEquity = equity;
    const ddPct = peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0;
    if (ddPct > maxDrawdownPct) maxDrawdownPct = ddPct;

    if (i > startIdx && prevEquity > 0) {
      dailyReturns.push((equity - prevEquity) / prevEquity);
    }
    prevEquity = equity;

    const buyHoldEquity = firstClose > 0 ? initialCapital * (bar.close / firstClose) : initialCapital;
    const benchNow = benchmarkCloseByDate.get(bar.time) ?? null;
    const benchmarkEquity =
      firstBench && benchNow ? round2(initialCapital * (benchNow / firstBench)) : null;

    equityCurve.push({
      date: bar.time,
      strategyEquity: round2(equity),
      buyHoldEquity: round2(buyHoldEquity),
      benchmarkEquity,
      drawdownPct: round2(-ddPct),
      close: bar.close,
      regimeLabel: regimeLabels[i] || 'Sideways'
    });
  }

  const finalEquity = equityCurve[equityCurve.length - 1]?.strategyEquity ?? initialCapital;
  const finalBuyHold = equityCurve[equityCurve.length - 1]?.buyHoldEquity ?? initialCapital;
  const finalBench = equityCurve[equityCurve.length - 1]?.benchmarkEquity ?? null;

  const netReturnPct = round2(((finalEquity - initialCapital) / initialCapital) * 100);
  const buyHoldReturnPct = round2(((finalBuyHold - initialCapital) / initialCapital) * 100);
  const benchmarkReturnPct =
    finalBench !== null ? round2(((finalBench - initialCapital) / initialCapital) * 100) : null;

  const spanYears = Math.max(
    1 / 12,
    daysBetween(bars[startIdx].time, bars[endIdx].time) / 365.25
  );
  const cagrPct =
    finalEquity > 0
      ? round2((Math.pow(finalEquity / initialCapital, 1 / spanYears) - 1) * 100)
      : -100;

  const meanRet =
    dailyReturns.length > 0
      ? dailyReturns.reduce((a, b) => a + b, 0) / dailyReturns.length
      : 0;
  const stdRet =
    dailyReturns.length > 1
      ? Math.sqrt(
          dailyReturns.reduce((s, r) => s + (r - meanRet) * (r - meanRet), 0) /
            (dailyReturns.length - 1)
        )
      : 0;
  const negReturns = dailyReturns.filter((r) => r < 0);
  const downDev =
    negReturns.length > 0
      ? Math.sqrt(negReturns.reduce((s, r) => s + r * r, 0) / dailyReturns.length)
      : 0;

  const rfDaily = 0.05 / 252;
  const sharpeRatio = stdRet > 1e-8 ? round3(((meanRet - rfDaily) / stdRet) * Math.sqrt(252)) : 0;
  const sortinoRatio =
    downDev > 1e-8 ? round3(((meanRet - rfDaily) / downDev) * Math.sqrt(252)) : sharpeRatio;
  const calmarRatio =
    maxDrawdownPct > 0.1 ? round3(cagrPct / maxDrawdownPct) : cagrPct > 0 ? 3 : 0;

  const winningTradesList = trades.filter((t) => t.netPnlNpr > 0);
  const losingTradesList = trades.filter((t) => t.netPnlNpr <= 0);
  const grossWin = winningTradesList.reduce((s, t) => s + t.netPnlNpr, 0);
  const grossLoss = Math.abs(losingTradesList.reduce((s, t) => s + t.netPnlNpr, 0));

  const profitFactor =
    grossLoss > 0 ? round2(grossWin / grossLoss) : grossWin > 0 ? 9.99 : 0;
  const winRatePct =
    trades.length > 0 ? round2((winningTradesList.length / trades.length) * 100) : 0;
  const expectancyNpr =
    trades.length > 0
      ? round2(trades.reduce((s, t) => s + t.netPnlNpr, 0) / trades.length)
      : 0;
  const avgHoldingDays =
    trades.length > 0
      ? round2(trades.reduce((s, t) => s + t.holdingDays, 0) / trades.length)
      : 0;
  const windowBars = Math.max(1, endIdx - startIdx + 1);
  const exposurePct = round2((inPositionBars / windowBars) * 100);

  return {
    metrics: {
      finalEquityNpr: round2(finalEquity),
      netReturnPct,
      buyHoldReturnPct,
      benchmarkReturnPct,
      alphaVsBuyHoldPct: round2(netReturnPct - buyHoldReturnPct),
      cagrPct,
      sharpeRatio,
      sortinoRatio,
      calmarRatio,
      maxDrawdownPct: round2(maxDrawdownPct),
      winRatePct,
      profitFactor,
      expectancyNpr,
      totalTrades: trades.length,
      winningTrades: winningTradesList.length,
      losingTrades: losingTradesList.length,
      avgHoldingDays,
      exposurePct,
      totalFeesPaidNpr: round2(totalFeesPaidNpr),
      totalCgtPaidNpr: round2(totalCgtPaidNpr)
    },
    equityCurve,
    trades
  };
}

export async function runBacktestServer(
  blueprint: StrategyBlueprint
): Promise<BacktestResultPayload> {
  const prepared = await prepareHistoricalSeries(
    blueprint.symbol,
    blueprint.adjustmentMode,
    blueprint.lookbackBars
  );
  const startDate = prepared.bars[0].time;
  const endDate = prepared.bars[prepared.bars.length - 1].time;
  const sim = simulateWindow(prepared, blueprint, 0, prepared.bars.length - 1, 'default_2026_09_16');
  const m = sim.metrics;

  const boundaryCrossing = inspectCgtBoundaryCrossings(startDate, endDate);
  let cgtBoundarySensitivity: BacktestCgtBoundarySensitivity | undefined;
  if (boundaryCrossing.crossesAnyBoundary) {
    const altSim = simulateWindow(
      prepared,
      blueprint,
      0,
      prepared.bars.length - 1,
      'alt_2026_09_22'
    );
    const altM = altSim.metrics;
    cgtBoundarySensitivity = {
      crossesAnyBoundary: true,
      crosses20260717: boundaryCrossing.crosses20260717,
      spansAmbiguityWindow20260916To20260921: boundaryCrossing.spansAmbiguityWindow,
      defaultBoundary: {
        revivalDate: '2026-09-16',
        netReturnPct: m.netReturnPct,
        totalCgtPaidNpr: m.totalCgtPaidNpr,
        sharpeRatio: m.sharpeRatio
      },
      altBoundary: {
        revivalDate: '2026-09-22',
        netReturnPct: altM.netReturnPct,
        totalCgtPaidNpr: altM.totalCgtPaidNpr,
        sharpeRatio: altM.sharpeRatio
      },
      deltaNetReturnPct: round2(m.netReturnPct - altM.netReturnPct),
      deltaCgtPaidNpr: round2(m.totalCgtPaidNpr - altM.totalCgtPaidNpr)
    };
  }

  let diagnosticVerdict = `Generated ${m.netReturnPct >= 0 ? '+' : ''}${m.netReturnPct}% net return under NEPSE T+2 cash lockup & date-aware ±10%/±15% circuit limits across ${m.totalTrades} trades.`;
  if (m.totalTrades === 0) {
    diagnosticVerdict =
      'Zero trades triggered over this lookback window. Relax one entry threshold or switch entry logic from AND to OR.';
  } else if (m.alphaVsBuyHoldPct > 0 && m.sharpeRatio >= 1.0) {
    diagnosticVerdict = `Outperformed passive holding by +${m.alphaVsBuyHoldPct.toFixed(1)}% under T+2 cash settlement and ±10%/±15% price-limit queue haircuts (Sharpe ${m.sharpeRatio.toFixed(2)}, ${m.maxDrawdownPct.toFixed(1)}% max DD).`;
  } else if (m.maxDrawdownPct > 28) {
    diagnosticVerdict = `Drawdown reached ${m.maxDrawdownPct.toFixed(1)}%. Consider tightening the Stop Loss % or adding a Markov Bull Regime filter to avoid sharp downtrends.`;
  }

  return {
    symbol: blueprint.symbol.trim().toUpperCase(),
    strategyName: blueprint.name || 'Custom Strategy',
    computedAt: new Date().toISOString(),
    barsEvaluated: prepared.bars.length,
    startDate,
    endDate,
    metrics: m,
    ...(cgtBoundarySensitivity ? { cgtBoundarySensitivity } : {}),
    equityCurve: sim.equityCurve,
    candles: prepared.bars,
    trades: sim.trades,
    diagnosticVerdict
  };
}

function scoreObjective(m: BacktestSummaryMetrics, obj: WalkForwardConfig['objective']): number {
  if (m.totalTrades < 2) return -9999;
  switch (obj) {
    case 'RETURN':
      return m.netReturnPct;
    case 'PROFIT_FACTOR':
      return m.profitFactor * 10 + m.winRatePct * 0.1;
    case 'CALMAR':
      return m.calmarRatio;
    case 'SHARPE':
    default:
      return m.sharpeRatio + (m.netReturnPct > 0 ? 0.05 : -0.2);
  }
}

export async function runWalkForwardServer(
  blueprint: StrategyBlueprint,
  wfoConfig: WalkForwardConfig
): Promise<WalkForwardResultPayload> {
  const prepared = await prepareHistoricalSeries(
    blueprint.symbol,
    blueprint.adjustmentMode,
    blueprint.lookbackBars
  );
  const totalBars = prepared.bars.length;
  const foldsCount = Math.max(3, Math.min(8, wfoConfig.foldCount || 5));
  const inSampleRatio = Math.max(0.55, Math.min(0.85, wfoConfig.inSampleRatio || 0.7));

  if (totalBars < foldsCount * 28) {
    throw new Error(
      `Need at least ${foldsCount * 28} bars for ${foldsCount}-fold Walk-Forward Optimization (${totalBars} available).`
    );
  }

  const slList =
    wfoConfig.stopLossCandidates.length > 0
      ? wfoConfig.stopLossCandidates.slice(0, 5)
      : [blueprint.riskConfig.stopLossPct];
  const tpList =
    wfoConfig.takeProfitCandidates.length > 0
      ? wfoConfig.takeProfitCandidates.slice(0, 5)
      : [blueprint.riskConfig.takeProfitPct];

  const targetRule = blueprint.entryRules[wfoConfig.sweepTargetRuleIndex ?? 0];
  const canSweepThreshold = targetRule && targetRule.rightType === 'VALUE';
  const threshList: Array<number | null> =
    canSweepThreshold && wfoConfig.entryThresholdCandidates.length > 0
      ? wfoConfig.entryThresholdCandidates.slice(0, 5)
      : [null];

  const combinationsPerFold = slList.length * tpList.length * threshList.length;

  // Partition bars into chronological OOS test blocks
  const initialTrainSpan = Math.floor(totalBars * 0.35);
  const remainingOosPool = totalBars - initialTrainSpan;
  const oosBlockLen = Math.max(15, Math.floor(remainingOosPool / foldsCount));

  const folds: WalkForwardFoldResult[] = [];
  const stitchedCurve: WalkForwardResultPayload['stitchedCurve'] = [];

  let cumulativeOosCapital = blueprint.riskConfig.initialCapital || 1_000_000;
  const baseFirstClose = prepared.bars[initialTrainSpan].close;
  let stitchedPeak = cumulativeOosCapital;
  let stitchedMaxDd = 0;
  const stitchedDailyReturns: number[] = [];
  let totalOosTrades = 0;

  for (let f = 0; f < foldsCount; f++) {
    const oosStart = initialTrainSpan + f * oosBlockLen;
    const oosEnd = f === foldsCount - 1 ? totalBars - 1 : Math.min(totalBars - 1, oosStart + oosBlockLen - 1);
    if (oosEnd - oosStart < 10) break;

    const rollingTrainLen = Math.max(
      60,
      Math.round((oosBlockLen * inSampleRatio) / (1 - inSampleRatio))
    );
    const isStart = wfoConfig.mode === 'ANCHORED' ? 0 : Math.max(0, oosStart - rollingTrainLen);
    const isEnd = oosStart - 1;
    if (isEnd - isStart < 35) continue;

    // 1. In-Sample Optimization Sweep
    let bestScore = Number.NEGATIVE_INFINITY;
    let bestCandidate: {
      stopLossPct: number;
      takeProfitPct: number;
      entryThreshold: number | null;
      isMetrics: BacktestSummaryMetrics;
      clonedBlueprint: StrategyBlueprint;
    } | null = null;

    for (const sl of slList) {
      for (const tp of tpList) {
        for (const th of threshList) {
          const cloned: StrategyBlueprint = {
            ...blueprint,
            entryRules: blueprint.entryRules.map((r, idx) =>
              th !== null && idx === (wfoConfig.sweepTargetRuleIndex ?? 0)
                ? { ...r, rightValue: th }
                : r
            ),
            riskConfig: {
              ...blueprint.riskConfig,
              stopLossPct: sl,
              takeProfitPct: tp
            }
          };

          const isSim = simulateWindow(prepared, cloned, isStart, isEnd);
          const sc = scoreObjective(isSim.metrics, wfoConfig.objective);
          if (sc > bestScore || !bestCandidate) {
            bestScore = sc;
            bestCandidate = {
              stopLossPct: sl,
              takeProfitPct: tp,
              entryThreshold: th,
              isMetrics: isSim.metrics,
              clonedBlueprint: cloned
            };
          }
        }
      }
    }

    if (!bestCandidate) continue;

    // 2. Blind Out-of-Sample Evaluation on Unseen Test Block
    const oosBlueprint: StrategyBlueprint = {
      ...bestCandidate.clonedBlueprint,
      riskConfig: {
        ...bestCandidate.clonedBlueprint.riskConfig,
        initialCapital: cumulativeOosCapital
      }
    };

    const oosSim = simulateWindow(prepared, oosBlueprint, oosStart, oosEnd);
    const isM = bestCandidate.isMetrics;
    const oosM = oosSim.metrics;

    // Stitched continuous OOS equity curve & drawdown
    let prevFoldEq = cumulativeOosCapital;
    for (let k = 0; k < oosSim.equityCurve.length; k++) {
      const pt = oosSim.equityCurve[k];
      const eq = pt.strategyEquity;
      if (eq > stitchedPeak) stitchedPeak = eq;
      const dd = stitchedPeak > 0 ? ((stitchedPeak - eq) / stitchedPeak) * 100 : 0;
      if (dd > stitchedMaxDd) stitchedMaxDd = dd;
      if (k > 0 && prevFoldEq > 0) {
        stitchedDailyReturns.push((eq - prevFoldEq) / prevFoldEq);
      }
      prevFoldEq = eq;

      const bhEq =
        baseFirstClose > 0
          ? round2((blueprint.riskConfig.initialCapital || 1_000_000) * (pt.close / baseFirstClose))
          : blueprint.riskConfig.initialCapital;

      stitchedCurve.push({
        date: pt.date,
        oosEquity: eq,
        buyHoldEquity: bhEq,
        drawdownPct: round2(-dd),
        foldIndex: f + 1
      });
    }

    cumulativeOosCapital = oosM.finalEquityNpr;
    totalOosTrades += oosM.totalTrades;

    const foldEfficiency =
      Math.abs(isM.cagrPct) > 0.5
        ? round2(Math.max(-200, Math.min(250, (oosM.cagrPct / Math.abs(isM.cagrPct)) * 100)))
        : oosM.netReturnPct > 0
        ? 100
        : 0;

    folds.push({
      foldIndex: f + 1,
      isStartDate: prepared.bars[isStart].time,
      isEndDate: prepared.bars[isEnd].time,
      oosStartDate: prepared.bars[oosStart].time,
      oosEndDate: prepared.bars[oosEnd].time,
      selectedParams: {
        stopLossPct: bestCandidate.stopLossPct,
        takeProfitPct: bestCandidate.takeProfitPct,
        entryThreshold: bestCandidate.entryThreshold
      },
      isReturnPct: isM.netReturnPct,
      isSharpe: isM.sharpeRatio,
      oosReturnPct: oosM.netReturnPct,
      oosSharpe: oosM.sharpeRatio,
      oosMaxDrawdownPct: oosM.maxDrawdownPct,
      oosTrades: oosM.totalTrades,
      oosWinRatePct: oosM.winRatePct,
      efficiencyPct: foldEfficiency
    });
  }

  const startCap = blueprint.riskConfig.initialCapital || 1_000_000;
  const stitchedOosReturnPct = round2(((cumulativeOosCapital - startCap) / startCap) * 100);
  const oosYears =
    stitchedCurve.length >= 2
      ? Math.max(
          1 / 12,
          daysBetween(stitchedCurve[0].date, stitchedCurve[stitchedCurve.length - 1].date) / 365.25
        )
      : 1;
  const stitchedOosCagrPct =
    cumulativeOosCapital > 0
      ? round2((Math.pow(cumulativeOosCapital / startCap, 1 / oosYears) - 1) * 100)
      : -100;

  const meanR =
    stitchedDailyReturns.length > 0
      ? stitchedDailyReturns.reduce((a, b) => a + b, 0) / stitchedDailyReturns.length
      : 0;
  const stdR =
    stitchedDailyReturns.length > 1
      ? Math.sqrt(
          stitchedDailyReturns.reduce((s, r) => s + (r - meanR) * (r - meanR), 0) /
            (stitchedDailyReturns.length - 1)
        )
      : 0;
  const stitchedOosSharpe =
    stdR > 1e-8 ? round3(((meanR - 0.05 / 252) / stdR) * Math.sqrt(252)) : 0;

  const avgInSampleReturnPct =
    folds.length > 0 ? round2(folds.reduce((s, x) => s + x.isReturnPct, 0) / folds.length) : 0;
  const avgOutOfSampleReturnPct =
    folds.length > 0 ? round2(folds.reduce((s, x) => s + x.oosReturnPct, 0) / folds.length) : 0;

  const walkForwardEfficiencyPct =
    Math.abs(avgInSampleReturnPct) > 0.25
      ? round2(
          Math.max(-150, Math.min(200, (avgOutOfSampleReturnPct / Math.abs(avgInSampleReturnPct)) * 100))
        )
      : avgOutOfSampleReturnPct > 0
      ? 100
      : 0;

  const profitableFoldsCount = folds.filter((f) => f.oosReturnPct > 0).length;
  const foldConsistencyPct =
    folds.length > 0 ? round2((profitableFoldsCount / folds.length) * 100) : 0;

  let overfitRiskLabel: 'ROBUST' | 'MODERATE' | 'OVERFIT_WARNING' = 'MODERATE';
  let diagnosticVerdict = '';
  if (walkForwardEfficiencyPct >= 55 && foldConsistencyPct >= 60 && stitchedOosReturnPct > 0) {
    overfitRiskLabel = 'ROBUST';
    diagnosticVerdict = `Strategy passed Walk-Forward validation with ${walkForwardEfficiencyPct.toFixed(1)}% OOS Efficiency and ${profitableFoldsCount}/${folds.length} profitable blind test folds. Parameters generalize cleanly across NEPSE market cycles.`;
  } else if (walkForwardEfficiencyPct < 25 || stitchedOosReturnPct < -5) {
    overfitRiskLabel = 'OVERFIT_WARNING';
    diagnosticVerdict = `Warning: In-sample performance averaged ${avgInSampleReturnPct.toFixed(1)}% but out-of-sample fell to ${avgOutOfSampleReturnPct.toFixed(1)}% (${walkForwardEfficiencyPct.toFixed(1)}% efficiency). Simplify rule thresholds or widen stop/target zones.`;
  } else {
    overfitRiskLabel = 'MODERATE';
    diagnosticVerdict = `Moderate out-of-sample stability (${profitableFoldsCount}/${folds.length} profitable folds, ${walkForwardEfficiencyPct.toFixed(1)}% WFE). Useful signal base, though adding a Markov regime filter could cut whipsaws.`;
  }

  return {
    symbol: blueprint.symbol.trim().toUpperCase(),
    strategyName: blueprint.name || 'Walk-Forward Strategy',
    computedAt: new Date().toISOString(),
    mode: wfoConfig.mode,
    objective: wfoConfig.objective,
    foldsCount: folds.length,
    combinationsTestedPerFold: combinationsPerFold,
    summary: {
      stitchedOosReturnPct,
      stitchedOosCagrPct,
      stitchedOosSharpe,
      stitchedOosMaxDrawdownPct: round2(stitchedMaxDd),
      avgInSampleReturnPct,
      avgOutOfSampleReturnPct,
      walkForwardEfficiencyPct,
      profitableFoldsCount,
      foldConsistencyPct,
      totalOosTrades,
      overfitRiskLabel,
      diagnosticVerdict
    },
    folds,
    stitchedCurve
  };
}
