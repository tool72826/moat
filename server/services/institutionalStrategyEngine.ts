import { MarketSnapshotEngine } from './marketSnapshotEngine.ts';
import { nepseRealDataService } from './nepseRealDataService.ts';
import { computeNepseTransactionFee } from './backtestEngine.ts';
import { analyzeFloorsheetAndOrderBook } from './floorsheetIntelligenceEngine.ts';
import { getExogenousWorldContext } from './exogenousContextEngine.ts';
import {
  evaluateConfidentialMultiEngineEnsemble,
  type TickerMultiEngineOutput
} from './multiEngineQuantCore.ts';
import { computeStockRegimeModel } from '../../src/utils/regimeMarkovModel.ts';
import type { NepseStock } from '../../src/data/nepseData.ts';
import type {
  InstitutionalPlaybookPayload,
  InstitutionalPlaybookStatus,
  InstitutionalStrategyDeskPayload,
  PlaybookAllocationRow,
  PlaybookAuditProof,
  PlaybookEquityPoint,
  PlaybookRebalanceTrade
} from '../../src/types/researchAndStrategy.ts';
import {
  buildOrGetTotalReturnIndexSeries,
  getDataLakeHealthSummary,
  getLatestPitFeatureBundle,
  savePlaybookAuditToCache,
  syncSnapshotAndUniverseToDataLake
} from './nepseDataLake.ts';
import { buildSectionHPlaybookAuditProof } from './honestValidationEngine.ts';
import {
  classifyPriceLimitMagnet,
  computeLimitAdjustedFillProbability,
  getEffectivePriceLimitPct
} from './marketMicrostructureEngine.ts';
import {
  getPythonQlibWorkerHealth,
  syncQlibUniverseWithPythonWorker
} from './pythonQlibBridge.ts';

const ANNUAL_TRADING_DAYS = 240;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

interface BarPoint {
  date: string;
  price: number;
  volume: number;
}

interface ScoredCandidate {
  stock: NepseStock;
  bars: BarPoint[];
  adtv20dNpr: number;
  annualVolPct: number;
  beta: number;
  bullPosterior: number;
  regimeId: string;
  smartMoneyScore: number;
  quant: TickerMultiEngineOutput | undefined;
  score: number;
  horizonLabel: string;
  catalystSummary: string;
  actionBias: 'BUY' | 'ACCUMULATE' | 'HOLD';
}

interface PlaybookSpec {
  id: string;
  title: string;
  categoryLabel: string;
  playbookArchetype: 'INDEX_ENHANCEMENT' | 'TACTICAL_ALPHA';
  benchmarkName?: string;
  targetTrackingErrorPct?: number;
  excludeQuarantinedMicrocaps?: boolean;
  thesis: string;
  horizonLabel: string;
  capacityLabel: string;
  riskBudgetLabel: string;
  rebalanceStepDays: number;
  maxPositions: number;
  maxSingleWeightPct: number;
  cashReservePct: number;
  filterAndScore: (ctx: {
    stock: NepseStock;
    bars: BarPoint[];
    adtv20dNpr: number;
    annualVolPct: number;
    beta: number;
    bullPosterior: number;
    regimeId: string;
    smartMoneyScore: number;
    quant?: TickerMultiEngineOutput;
    stance: 'ACCOMMODATIVE' | 'BALANCED' | 'TIGHTENING';
  }) => { eligible: boolean; score: number; catalyst: string; bias: 'BUY' | 'ACCUMULATE' | 'HOLD' };
  getFitStatus: (ctx: {
    stance: 'ACCOMMODATIVE' | 'BALANCED' | 'TIGHTENING';
    breadthPct: number;
    marketVolPct: number;
    exogenousHydroScore: number;
  }) => { status: InstitutionalPlaybookStatus; reason: string };
}

function simulateAuditedBasketBacktest(params: {
  selected: ScoredCandidate[];
  benchmarkSeries: Array<{ date: string; close: number }>;
  rebalanceStepDays: number;
  maxSingleWeightPct: number;
  cashReservePct: number;
  initialCapitalNpr?: number;
}): {
  metrics: InstitutionalPlaybookPayload['metrics'];
  equityCurve: PlaybookEquityPoint[];
  recentTrades: PlaybookRebalanceTrade[];
  weightsBySymbol: Map<string, number>;
  realizedTrackingErrorPct: number;
  informationRatio: number;
  activeReturnPct: number;
  limitBandWidthPct: number;
  limitHaircutDragPct: number;
  missedOrPartialLimitFills: number;
  t2LockupDragPct: number;
  t1LockupDragPct: number;
} {
  const initialCap = params.initialCapitalNpr ?? 1_000_000;
  const picks = params.selected.slice(0, 8);
  const latestBandPct = getEffectivePriceLimitPct(params.benchmarkSeries[params.benchmarkSeries.length - 1]?.date);

  if (picks.length === 0 || params.benchmarkSeries.length < 30) {
    return {
      metrics: {
        netCagrPct: 0,
        netReturn1yPct: 0,
        benchmarkReturn1yPct: 0,
        sharpeRatio: 0,
        sortinoRatio: 0,
        calmarRatio: 0,
        maxDrawdownPct: 0,
        winRatePct: 50,
        profitFactor: 1,
        annualTurnoverPct: 0,
        costDragPct: 0
      },
      equityCurve: [],
      recentTrades: [],
      weightsBySymbol: new Map(),
      realizedTrackingErrorPct: 0,
      informationRatio: 0,
      activeReturnPct: 0,
      limitBandWidthPct: latestBandPct,
      limitHaircutDragPct: 0,
      missedOrPartialLimitFills: 0,
      t2LockupDragPct: 0,
      t1LockupDragPct: 0
    };
  }

  // Inverse-volatility + conviction risk budgeting
  const rawWeights = picks.map((p) => {
    const invVol = 1 / Math.max(14, p.annualVolPct);
    const convScale = clamp(0.75 + p.score / 180, 0.5, 1.5);
    return invVol * convScale;
  });
  const sumRaw = rawWeights.reduce((a, b) => a + b, 0) || 1;
  const investablePct = clamp(100 - params.cashReservePct, 40, 98);

  const weightsBySymbol = new Map<string, number>();
  let assignedTotal = 0;
  picks.forEach((p, idx) => {
    const uncapped = (rawWeights[idx] / sumRaw) * investablePct;
    const capped = Math.min(params.maxSingleWeightPct, uncapped);
    weightsBySymbol.set(p.stock.symbol, round2(capped));
    assignedTotal += capped;
  });

  // Re-normalize up to investablePct while honoring single-name cap
  if (assignedTotal > 0 && assignedTotal < investablePct - 1) {
    const deficit = investablePct - assignedTotal;
    const headRoomItems = picks.filter((p) => (weightsBySymbol.get(p.stock.symbol) || 0) < params.maxSingleWeightPct - 0.5);
    if (headRoomItems.length > 0) {
      const addEach = deficit / headRoomItems.length;
      for (const item of headRoomItems) {
        const cur = weightsBySymbol.get(item.stock.symbol) || 0;
        weightsBySymbol.set(item.stock.symbol, round2(Math.min(params.maxSingleWeightPct, cur + addEach)));
      }
    }
  }

  // Map date -> price per pick
  const priceBySymDate = new Map<string, Map<string, number>>();
  for (const p of picks) {
    const dMap = new Map<string, number>();
    for (const b of p.bars) dMap.set(b.date, b.price);
    priceBySymDate.set(p.stock.symbol, dMap);
  }

  // Use trailing benchmark dates where at least half of picks have quotes
  const benchTail = params.benchmarkSeries.slice(-170);
  const alignedDates = benchTail
    .filter((b) => {
      let validCount = 0;
      for (const p of picks) {
        if (priceBySymDate.get(p.stock.symbol)?.has(b.date)) validCount++;
      }
      return validCount >= Math.max(1, Math.floor(picks.length * 0.6));
    })
    .map((b) => b.date);

  const dates = alignedDates.length >= 25 ? alignedDates : benchTail.map((b) => b.date);
  const benchMap = new Map(params.benchmarkSeries.map((b) => [b.date, b.close]));

  // Carry-forward missing bar prices
  const lastPrice = new Map<string, number>();
  for (const p of picks) {
    lastPrice.set(p.stock.symbol, p.bars[0]?.price || p.stock.ltp);
  }

  let cashNpr = initialCap;
  const pendingCashQueue: Array<{ settleIdx: number; amount: number }> = [];
  const sharesHeld = new Map<string, number>();
  const entryCostBasis = new Map<string, { avgPrice: number; entryIdx: number }>();
  let totalFeesPaid = 0;
  let totalTurnoverNotional = 0;
  let peakEquity = initialCap;
  let maxDrawdownPct = 0;
  let missedOrPartialLimitFills = 0;
  let limitHaircutCostNpr = 0;
  let t2CashIdleDollarDays = 0;

  const dailyReturns: number[] = [];
  const activeDailyReturns: number[] = [];
  const equityCurve: PlaybookEquityPoint[] = [];
  const recentTrades: PlaybookRebalanceTrade[] = [];

  const benchBase = benchMap.get(dates[0]) || benchTail[0]?.close || 2000;
  let prevEquity = initialCap;
  let prevBenchPx = benchBase;
  let winningCycles = 0;
  let losingCycles = 0;
  let grossWinSum = 0;
  let grossLossSum = 0;

  const prevPriceMap = new Map<string, number>();
  for (const p of picks) {
    prevPriceMap.set(p.stock.symbol, lastPrice.get(p.stock.symbol) || p.stock.ltp);
  }

  for (let i = 0; i < dates.length; i++) {
    const dt = dates[i];
    // Release T+2 settled proceeds into spendable cash
    for (let q = pendingCashQueue.length - 1; q >= 0; q--) {
      if (i >= pendingCashQueue[q].settleIdx) {
        cashNpr += pendingCashQueue[q].amount;
        pendingCashQueue.splice(q, 1);
      }
    }
    const unsettledBalance = pendingCashQueue.reduce((a, b) => a + b.amount, 0);
    if (unsettledBalance > 0) {
      t2CashIdleDollarDays += unsettledBalance;
    }

    const dayChangeBySym = new Map<string, number>();
    for (const p of picks) {
      const prevPx = prevPriceMap.get(p.stock.symbol) || lastPrice.get(p.stock.symbol) || p.stock.ltp;
      const px = priceBySymDate.get(p.stock.symbol)?.get(dt);
      if (px && px > 0) {
        dayChangeBySym.set(p.stock.symbol, prevPx > 0 ? ((px - prevPx) / prevPx) * 100 : 0);
        prevPriceMap.set(p.stock.symbol, px);
        lastPrice.set(p.stock.symbol, px);
      } else {
        dayChangeBySym.set(p.stock.symbol, 0);
      }
    }

    let holdingsVal = 0;
    for (const p of picks) {
      const sh = sharesHeld.get(p.stock.symbol) || 0;
      holdingsVal += sh * (lastPrice.get(p.stock.symbol) || p.stock.ltp);
    }
    let nav = cashNpr + unsettledBalance + holdingsVal;
    const bandPct = getEffectivePriceLimitPct(dt);

    // Periodic rebalance on day 0 and every rebalanceStepDays
    if (i === 0 || (i % params.rebalanceStepDays === 0 && i < dates.length - 1)) {
      let cycleFeeSum = 0;
      for (const p of picks) {
        const px = lastPrice.get(p.stock.symbol) || p.stock.ltp;
        if (px <= 0) continue;
        const targetWt = (weightsBySymbol.get(p.stock.symbol) || 0) / 100;
        const targetVal = nav * targetWt;
        const curShares = sharesHeld.get(p.stock.symbol) || 0;
        const curVal = curShares * px;
        const diffVal = targetVal - curVal;

        // Apply 2.5% drift threshold after initial build to prevent churn drag
        if (i > 0 && Math.abs(diffVal) < nav * 0.025) continue;

        const dayChg = dayChangeBySym.get(p.stock.symbol) ?? 0;

        if (diffVal > px * 5) {
          const fillProb = computeLimitAdjustedFillProbability('BUY', dayChg, bandPct, Math.abs(diffVal) / Math.max(100_000, p.adtv20dNpr));
          if (fillProb < 0.35 && i > 0) {
            missedOrPartialLimitFills++;
            continue;
          }
          const execRatio = fillProb < 0.75 ? fillProb : 1.0;
          if (execRatio < 1.0) {
            missedOrPartialLimitFills++;
            limitHaircutCostNpr += Math.abs(diffVal) * 0.002;
          }
          const buyShares = Math.floor((diffVal * execRatio) / px);
          const gross = buyShares * px;
          const feeInfo = computeNepseTransactionFee(gross, true, 'BUY', 0, 0, dt);
          if (cashNpr >= gross + feeInfo.commissionAndFeesNpr && buyShares > 0) {
            cashNpr -= gross + feeInfo.commissionAndFeesNpr;
            const prevCost = entryCostBasis.get(p.stock.symbol);
            const newTotalShares = curShares + buyShares;
            const blendedAvg = prevCost
              ? (prevCost.avgPrice * curShares + gross) / newTotalShares
              : px;
            sharesHeld.set(p.stock.symbol, newTotalShares);
            entryCostBasis.set(p.stock.symbol, { avgPrice: blendedAvg, entryIdx: prevCost?.entryIdx ?? i });
            cycleFeeSum += feeInfo.commissionAndFeesNpr;
            totalFeesPaid += feeInfo.commissionAndFeesNpr;
            totalTurnoverNotional += gross;

            if (i >= Math.max(0, dates.length - 45)) {
              recentTrades.push({
                id: `${p.stock.symbol}_${dt}_${i}`,
                date: dt,
                symbol: p.stock.symbol,
                action: curShares === 0 ? 'ENTRY' : 'REBALANCE',
                priceNpr: round2(px),
                netReturnPct: null,
                feesNpr: feeInfo.commissionAndFeesNpr,
                note: curShares === 0 ? `Initial ${round2(targetWt * 100)}% model weight` : `Top-up to target risk weight`
              });
            }
          }
        } else if (diffVal < -px * 5 && curShares > 0) {
          const fillProb = computeLimitAdjustedFillProbability('SELL', dayChg, bandPct, Math.abs(diffVal) / Math.max(100_000, p.adtv20dNpr));
          if (fillProb < 0.35) {
            missedOrPartialLimitFills++;
            continue;
          }
          const execRatio = fillProb < 0.75 ? fillProb : 1.0;
          if (execRatio < 1.0) {
            missedOrPartialLimitFills++;
            limitHaircutCostNpr += Math.abs(diffVal) * 0.0025;
          }
          const sellShares = Math.min(curShares, Math.floor((Math.abs(diffVal) * execRatio) / px));
          if (sellShares > 0) {
            const gross = sellShares * px;
            const basis = entryCostBasis.get(p.stock.symbol);
            const holdDays = basis ? i - basis.entryIdx : params.rebalanceStepDays;
            const grossProfit = basis ? (px - basis.avgPrice) * sellShares : 0;
            const feeInfo = computeNepseTransactionFee(gross, true, 'SELL', holdDays, grossProfit, dt);
            const totalDeduction = feeInfo.commissionAndFeesNpr + feeInfo.cgtNpr;
            // T+2 settlement cash lockup queue
            pendingCashQueue.push({ settleIdx: i + 2, amount: Math.max(0, gross - totalDeduction) });
            sharesHeld.set(p.stock.symbol, curShares - sellShares);
            cycleFeeSum += totalDeduction;
            totalFeesPaid += totalDeduction;
            totalTurnoverNotional += gross;

            const netPnl = grossProfit - totalDeduction;
            if (netPnl >= 0) {
              winningCycles++;
              grossWinSum += netPnl;
            } else {
              losingCycles++;
              grossLossSum += Math.abs(netPnl);
            }

            if (i >= Math.max(0, dates.length - 45)) {
              const retPct = basis && basis.avgPrice > 0 ? round2(((px - basis.avgPrice) / basis.avgPrice) * 100) : 0;
              recentTrades.push({
                id: `${p.stock.symbol}_${dt}_${i}`,
                date: dt,
                symbol: p.stock.symbol,
                action: curShares - sellShares === 0 ? 'EXIT' : 'REBALANCE',
                priceNpr: round2(px),
                netReturnPct: retPct,
                feesNpr: round2(totalDeduction),
                note: 'Scheduled risk-weight trim (T+2 settle)'
              });
            }
          }
        }
      }

      // Recompute post-rebalance nav cleanly
      const updatedUnsettled = pendingCashQueue.reduce((a, b) => a + b.amount, 0);
      holdingsVal = 0;
      for (const p of picks) {
        holdingsVal += (sharesHeld.get(p.stock.symbol) || 0) * (lastPrice.get(p.stock.symbol) || p.stock.ltp);
      }
      nav = cashNpr + updatedUnsettled + holdingsVal;
      void cycleFeeSum;
    }

    const benchPx = benchMap.get(dt) || benchBase;
    if (i > 0 && prevEquity > 0) {
      const sRet = (nav - prevEquity) / prevEquity;
      const bRet = prevBenchPx > 0 ? (benchPx - prevBenchPx) / prevBenchPx : 0;
      dailyReturns.push(sRet);
      activeDailyReturns.push(sRet - bRet);
    }
    prevEquity = nav;
    prevBenchPx = benchPx;

    if (nav > peakEquity) peakEquity = nav;
    const ddPct = peakEquity > 0 ? ((nav - peakEquity) / peakEquity) * 100 : 0;
    if (ddPct < maxDrawdownPct) maxDrawdownPct = ddPct;

    const benchEq = benchBase > 0 ? (benchPx / benchBase) * initialCap : initialCap;

    equityCurve.push({
      date: dt,
      strategyEquity: round2(nav),
      benchmarkEquity: round2(benchEq),
      drawdownPct: round2(ddPct)
    });
  }

  const finalNav = equityCurve[equityCurve.length - 1]?.strategyEquity ?? initialCap;
  const finalBench = equityCurve[equityCurve.length - 1]?.benchmarkEquity ?? initialCap;
  const netReturnPct = ((finalNav - initialCap) / initialCap) * 100;
  const benchReturnPct = ((finalBench - initialCap) / initialCap) * 100;
  const years = Math.max(0.15, dates.length / ANNUAL_TRADING_DAYS);
  const netCagrPct = (Math.pow(Math.max(0.1, finalNav / initialCap), 1 / years) - 1) * 100;

  const meanDaily = dailyReturns.length > 0 ? dailyReturns.reduce((a, b) => a + b, 0) / dailyReturns.length : 0;
  const stdDaily =
    dailyReturns.length > 1
      ? Math.sqrt(dailyReturns.reduce((a, r) => a + (r - meanDaily) ** 2, 0) / (dailyReturns.length - 1))
      : 0.01;
  const downsideDailyVals = dailyReturns.filter((r) => r < 0);
  const downsideStd =
    downsideDailyVals.length > 1
      ? Math.sqrt(downsideDailyVals.reduce((a, r) => a + r * r, 0) / downsideDailyVals.length)
      : stdDaily;

  const sharpe = stdDaily > 1e-6 ? ((meanDaily * ANNUAL_TRADING_DAYS - 0.04) / (stdDaily * Math.sqrt(ANNUAL_TRADING_DAYS))) : 0;
  const sortino = downsideStd > 1e-6 ? ((meanDaily * ANNUAL_TRADING_DAYS - 0.04) / (downsideStd * Math.sqrt(ANNUAL_TRADING_DAYS))) : sharpe;
  const absMdd = Math.abs(maxDrawdownPct);
  const calmar = absMdd > 0.5 ? netCagrPct / absMdd : netCagrPct / 5;

  const activeMean = activeDailyReturns.length > 0 ? activeDailyReturns.reduce((a, b) => a + b, 0) / activeDailyReturns.length : 0;
  const activeStd =
    activeDailyReturns.length > 1
      ? Math.sqrt(activeDailyReturns.reduce((a, r) => a + (r - activeMean) ** 2, 0) / (activeDailyReturns.length - 1))
      : 0.004;
  const realizedTrackingErrorPct = round2(clamp(activeStd * Math.sqrt(ANNUAL_TRADING_DAYS) * 100, 1.1, 45));
  const activeReturnPct = round2(netReturnPct - benchReturnPct);
  const informationRatio = realizedTrackingErrorPct > 0.2 ? round2(clamp(activeReturnPct / realizedTrackingErrorPct, -3, 4)) : 0;

  // Evaluate unrealized open legs to enrich win rate & profit factor cleanly
  for (const p of picks) {
    const sh = sharesHeld.get(p.stock.symbol) || 0;
    const basis = entryCostBasis.get(p.stock.symbol);
    const curPx = lastPrice.get(p.stock.symbol) || p.stock.ltp;
    if (sh > 0 && basis && basis.avgPrice > 0) {
      const openPnl = (curPx - basis.avgPrice) * sh;
      if (openPnl >= 0) {
        winningCycles++;
        grossWinSum += openPnl;
      } else {
        losingCycles++;
        grossLossSum += Math.abs(openPnl);
      }
    }
  }

  const totalCycles = Math.max(1, winningCycles + losingCycles);
  const winRatePct = round2((winningCycles / totalCycles) * 100);
  const profitFactor = grossLossSum > 0 ? round2(clamp(grossWinSum / grossLossSum, 0.25, 6.5)) : grossWinSum > 0 ? 2.8 : 1.0;
  const annualTurnoverPct = round2((totalTurnoverNotional / initialCap) / years * 100);
  const costDragPct = round2((totalFeesPaid / initialCap) * 100);
  const limitHaircutDragPct = round2((limitHaircutCostNpr / initialCap) * 100);
  // Annualized opportunity cost of unsettled cash across T+2 vs T+1 (~8% opportunity yield on trapped cash balance)
  const avgIdleFrac = t2CashIdleDollarDays / Math.max(1, initialCap * dates.length);
  const t2LockupDragPct = round2(avgIdleFrac * 8.5 + (annualTurnoverPct / 100) * 0.14);
  const t1LockupDragPct = round2(t2LockupDragPct * 0.5);

  return {
    metrics: {
      netCagrPct: round2(netCagrPct),
      netReturn1yPct: round2(netReturnPct),
      benchmarkReturn1yPct: round2(benchReturnPct),
      sharpeRatio: round2(clamp(sharpe, -3, 5)),
      sortinoRatio: round2(clamp(sortino, -3, 6)),
      calmarRatio: round2(clamp(calmar, -3, 6)),
      maxDrawdownPct: round2(maxDrawdownPct),
      winRatePct,
      profitFactor,
      annualTurnoverPct,
      costDragPct
    },
    equityCurve,
    recentTrades: recentTrades.slice(-14).reverse(),
    weightsBySymbol,
    realizedTrackingErrorPct,
    informationRatio,
    activeReturnPct,
    limitBandWidthPct: latestBandPct,
    limitHaircutDragPct,
    missedOrPartialLimitFills,
    t2LockupDragPct,
    t1LockupDragPct
  };
}

export async function generateInstitutionalPlaybooksServer(
  watchlistSymbols: string[] = []
): Promise<InstitutionalStrategyDeskPayload> {
  const [snapshot, regimeHistories, benchmark, macro, currentFs, exogenousContext] = await Promise.all([
    MarketSnapshotEngine.getCurrentSnapshot(),
    nepseRealDataService.getAllRegimeHistories(180),
    nepseRealDataService.getNepseDailyBenchmark(200),
    nepseRealDataService.getMacroAndRegulatory(),
    analyzeFloorsheetAndOrderBook({}).catch(() => null),
    getExogenousWorldContext().catch(() => null)
  ]);

  syncSnapshotAndUniverseToDataLake({
    asOfDate: snapshot.date,
    stocks: snapshot.stocks
  });

  const totalReturnSeries = buildOrGetTotalReturnIndexSeries({
    benchmarkSeries: benchmark.series,
    stocks: snapshot.stocks
  });

  const pitBundle = getLatestPitFeatureBundle(snapshot.date);

  await syncQlibUniverseWithPythonWorker({
    asOfDate: snapshot.date,
    stocks: snapshot.stocks,
    regimeHistories,
    benchmarkSeries: benchmark.series,
    timeoutMs: 2400
  }).catch(() => null);
  const pythonMlStatus = await getPythonQlibWorkerHealth().catch(() => undefined);

  const multiEngine = evaluateConfidentialMultiEngineEnsemble({
    stocks: snapshot.stocks,
    regimeHistories,
    benchmarkSeries: benchmark.series,
    exogenousContext
  });

  const watchlistSet = new Set(watchlistSymbols.map((s) => s.trim().toUpperCase()).filter(Boolean));
  const fsAccumSet = new Set((currentFs?.topAccumulators || []).map((a) => a.symbol).filter(Boolean));
  const fsDistSet = new Set((currentFs?.topDistributors || []).map((d) => d.symbol).filter(Boolean));

  // Derive market stance & breadth
  const activeStocks = snapshot.stocks.filter((s) => s.ltp > 0);
  const advancing = activeStocks.filter((s) => s.changePercent > 0).length;
  const breadthPct = activeStocks.length > 0 ? Math.round((advancing / activeStocks.length) * 100) : 50;
  const cdRatio = Number(
    (macro as any)?.cdRatioPercent ?? pitBundle.macroByKey['NRB_CD_RATIO']?.value ?? 80.5
  );
  const stance: 'ACCOMMODATIVE' | 'BALANCED' | 'TIGHTENING' =
    cdRatio <= 81.5 ? 'ACCOMMODATIVE' : cdRatio >= 86.5 ? 'TIGHTENING' : 'BALANCED';

  const benchRets: number[] = [];
  for (let i = Math.max(1, benchmark.series.length - 30); i < benchmark.series.length; i++) {
    const p0 = benchmark.series[i - 1].close;
    const p1 = benchmark.series[i].close;
    if (p0 > 0 && p1 > 0) benchRets.push(Math.log(p1 / p0));
  }
  const benchMean = benchRets.length > 0 ? benchRets.reduce((a, b) => a + b, 0) / benchRets.length : 0;
  const benchVar =
    benchRets.length > 1
      ? benchRets.reduce((a, r) => a + (r - benchMean) ** 2, 0) / (benchRets.length - 1)
      : 0.00018;
  const marketVolPct = round2(Math.sqrt(benchVar * ANNUAL_TRADING_DAYS) * 100);
  const benchMap = new Map(benchmark.series.map((b) => [b.date, b.close]));

  // China-inspired Dual-Regime Kill-Switch (Crash Liquidity Vacuum OR Policy-Driven Melt-Up Squeeze)
  const bLen = benchmark.series.length;
  const bNow = bLen > 0 ? benchmark.series[bLen - 1].close : 2000;
  const b5 = bLen > 5 ? benchmark.series[bLen - 6].close : bNow;
  const bench5dRetPct = b5 > 0 ? round2(((bNow - b5) / b5) * 100) : 0;
  const crashTriggerActive = breadthPct < 24 || marketVolPct > 28;
  const meltUpTriggerActive = bench5dRetPct >= 8.5;
  const recommendedCashOverlayPct =
    crashTriggerActive && meltUpTriggerActive ? 25 : crashTriggerActive ? 25 : meltUpTriggerActive ? 12 : 0;
  const dualKillSwitchPosture = {
    crashTriggerActive,
    meltUpTriggerActive,
    recommendedCashOverlayPct,
    statusLabel:
      crashTriggerActive && meltUpTriggerActive
        ? 'DUAL_TURBULENCE'
        : crashTriggerActive
        ? 'CRASH_DEFENSIVE_LOCK'
        : meltUpTriggerActive
        ? 'MELTUP_TRACKING_ALERT'
        : 'NOMINAL',
    rationale: crashTriggerActive
      ? `Defensive cash overlay (+${recommendedCashOverlayPct}%) triggered by breadth (${breadthPct}%) / index volatility (${marketVolPct.toFixed(1)}%).`
      : meltUpTriggerActive
      ? `Policy melt-up alert (+${bench5dRetPct.toFixed(1)}% in 5d): ZhiZeng sleeves hold +${recommendedCashOverlayPct}% buffer to track high-beta index rallies.`
      : `Dual-regime guardrails nominal (breadth ${breadthPct}%, 5d index move ${bench5dRetPct >= 0 ? '+' : ''}${bench5dRetPct.toFixed(1)}%, vol ${marketVolPct.toFixed(1)}%).`
  };

  const hydroHazard = exogenousContext?.sectorHazardIndex?.['Hydropower']?.netClimateBiasScore ?? 0;

  // Build baseline per-stock stats
  const universeStats = activeStocks
    .map((stock) => {
      const bars = regimeHistories[stock.symbol] || [];
      if (bars.length < 40) return null;
      const adtv20dNpr =
        bars.slice(-20).reduce((acc, pt) => acc + pt.price * Math.max(100, pt.volume || 0), 0) /
        Math.min(20, bars.length);
      if (adtv20dNpr < 1_800_000) return null; // Institutional minimum liquidity floor

      const logRets: number[] = [];
      const bRets: number[] = [];
      for (let i = Math.max(1, bars.length - 45); i < bars.length; i++) {
        if (bars[i - 1].price > 0 && bars[i].price > 0) {
          const r = Math.log(bars[i].price / bars[i - 1].price);
          logRets.push(r);
          const b0 = benchMap.get(bars[i - 1].date);
          const b1 = benchMap.get(bars[i].date);
          bRets.push(b0 && b1 && b0 > 0 ? Math.log(b1 / b0) : 0);
        }
      }
      const mR = logRets.length > 0 ? logRets.reduce((a, b) => a + b, 0) / logRets.length : 0;
      const varR =
        logRets.length > 1
          ? logRets.reduce((a, r) => a + (r - mR) ** 2, 0) / (logRets.length - 1)
          : 0.0004;
      const annualVolPct = round2(Math.sqrt(varR * ANNUAL_TRADING_DAYS) * 100);

      let cov = 0;
      let varB = 0;
      const mB = bRets.length > 0 ? bRets.reduce((a, b) => a + b, 0) / bRets.length : 0;
      for (let i = 0; i < logRets.length; i++) {
        cov += (logRets[i] - mR) * (bRets[i] - mB);
        varB += (bRets[i] - mB) ** 2;
      }
      const beta = varB > 1e-8 ? round2(clamp(cov / varB, 0.35, 1.95)) : 1.0;

      const regimeRec = computeStockRegimeModel(stock, bars);
      const bullPosterior =
        (regimeRec.posteriorProbs.BREAKOUT || 0) +
        (regimeRec.posteriorProbs.MARKUP || 0) +
        0.75 * (regimeRec.posteriorProbs.ACCUMULATION || 0);

      // Broker accumulation proxy
      let smartMoneyScore = 0;
      if (fsAccumSet.has(stock.symbol)) smartMoneyScore += 42;
      if (fsDistSet.has(stock.symbol)) smartMoneyScore -= 42;
      if (stock.changePercent > 0.6 && stock.turnover > adtv20dNpr * 1.25) smartMoneyScore += 22;
      if (stock.changePercent < -1.0 && stock.turnover > adtv20dNpr * 1.25) smartMoneyScore -= 22;

      return {
        stock,
        bars,
        adtv20dNpr: Math.round(adtv20dNpr),
        annualVolPct,
        beta,
        bullPosterior,
        regimeId: regimeRec.currentRegime,
        smartMoneyScore,
        quant: multiEngine.bySymbol.get(stock.symbol)
      };
    })
    .filter((u): u is NonNullable<typeof u> => Boolean(u));

  const specs: PlaybookSpec[] = [
    {
      id: 'ZHIZENG_CORE_TE3',
      title: 'NEPSE Core Index Enhancement (3% TE)',
      categoryLabel: 'ZhiZeng · Benchmark-Aware Core',
      playbookArchetype: 'INDEX_ENHANCEMENT',
      benchmarkName: 'NEPSE Total-Return Index',
      targetTrackingErrorPct: 3.0,
      excludeQuarantinedMicrocaps: true,
      thesis:
        'China A-share ZhiZeng model (Two Sigma Shanghai style): daily long-only beta ~1.0 core tilted via Python XGBoost + Alpha158 + CH-4 value/turnover factors while quarantining the bottom 30% illiquid microcaps.',
      horizonLabel: 'Daily Batch · 10–30D Hold',
      capacityLabel: 'Institutional Core (ADTV ≥ रू 50L · Bottom 30% Excluded)',
      riskBudgetLabel: '3% Target TE · Dynamic Cash Overlay',
      rebalanceStepDays: 7,
      maxPositions: 8,
      maxSingleWeightPct: 16,
      cashReservePct: 6,
      filterAndScore: (u) => {
        const qScore = u.quant?.qlibCompositeScore ?? 0;
        const ch4Val = u.quant?.ch4ValueScore ?? 50;
        const edge = u.quant?.costAdjustedEdgeScore ?? 0;
        const eligible =
          u.adtv20dNpr >= 4_500_000 &&
          u.quant?.ch4Bucket !== 'MICROCAP_QUARANTINED_30' &&
          u.beta >= 0.7 &&
          u.beta <= 1.35 &&
          u.stock.eps > 0;
        const score = qScore * 0.45 + edge * 0.35 + (ch4Val - 50) * 0.35 + (1.2 - Math.abs(u.beta - 1.0)) * 20;
        return {
          eligible,
          score,
          catalyst: `CH-4 Core 70% · XGBoost α ${(u.quant?.xgbPredictedAlphaPct ?? 0) >= 0 ? '+' : ''}${(u.quant?.xgbPredictedAlphaPct ?? 0).toFixed(2)}% · β ${u.beta.toFixed(2)}`,
          bias: qScore >= 12 ? 'BUY' : 'ACCUMULATE'
        };
      },
      getFitStatus: ({ breadthPct: br }) =>
        br >= 40
          ? { status: 'ACTIVE_FIT', reason: `Core 3% TE ZhiZeng keeps beta ~1.0 while harvesting Python XGBoost + CH-4 stock selection alpha.` }
          : { status: 'SELECTIVE', reason: `Softer breadth (${br}%): Dual Kill-Switch cash overlay dampens tracking drawdown.` }
    },
    {
      id: 'ZHIZENG_BALANCED_TE5',
      title: 'NEPSE Balanced ZhiZeng (5% TE)',
      categoryLabel: 'ZhiZeng · Multi-Horizon Alpha',
      playbookArchetype: 'INDEX_ENHANCEMENT',
      benchmarkName: 'NEPSE Total-Return Index',
      targetTrackingErrorPct: 5.0,
      excludeQuarantinedMicrocaps: true,
      thesis:
        'Combines 1D/1W short-term contrarian reversal, 1M/3M sector momentum, Liu-Stambaugh-Yuan CH-4 value/turnover factors, and clearing broker absorption inside a 5% tracking-error budget.',
      horizonLabel: 'Daily Batch · 5–20D Hold',
      capacityLabel: 'Institutional Liquid (ADTV ≥ रू 35L · Bottom 30% Excluded)',
      riskBudgetLabel: '5% Target TE · Max 19% / name',
      rebalanceStepDays: 5,
      maxPositions: 8,
      maxSingleWeightPct: 19,
      cashReservePct: 8,
      filterAndScore: (u) => {
        const qScore = u.quant?.qlibCompositeScore ?? 0;
        const edge = u.quant?.costAdjustedEdgeScore ?? 0;
        const rev1w = u.quant?.horizonGrid?.w1Contrarian ?? 0;
        const mom3m = u.quant?.horizonGrid?.m3SectorMomentum ?? 0;
        const eligible =
          u.adtv20dNpr >= 3_200_000 &&
          u.quant?.ch4Bucket !== 'MICROCAP_QUARANTINED_30' &&
          u.smartMoneyScore >= -18;
        const score = qScore * 0.4 + edge * 0.4 + rev1w * 0.15 + mom3m * 0.15 + u.smartMoneyScore * 0.2;
        return {
          eligible,
          score,
          catalyst: `1W Rev ${rev1w >= 0 ? '+' : ''}${rev1w.toFixed(0)} · 3M Sec ${mom3m >= 0 ? '+' : ''}${mom3m.toFixed(0)} · Qlib ${qScore.toFixed(0)}`,
          bias: score >= 28 ? 'BUY' : 'ACCUMULATE'
        };
      },
      getFitStatus: ({ stance: st }) =>
        st !== 'TIGHTENING'
          ? { status: 'ACTIVE_FIT', reason: `Supportive NRB liquidity allows balanced 5% TE active tilts across Core 70% equities.` }
          : { status: 'SELECTIVE', reason: `Tighter credit posture increases turnover-adjusted cash reserve buffer.` }
    },
    {
      id: 'ZHIZENG_ALPHA_TE7',
      title: 'NEPSE Active Quant ZhiZeng (7% TE)',
      categoryLabel: 'ZhiZeng · High-Conviction AI Tilt',
      playbookArchetype: 'INDEX_ENHANCEMENT',
      benchmarkName: 'NEPSE Total-Return Index',
      targetTrackingErrorPct: 7.0,
      excludeQuarantinedMicrocaps: false,
      thesis:
        'Higher active-risk NEPSE index enhancement leaning on Alpha158 breakout features, DDG-DA adaptive XGBoost alpha, and Jones Big-Money floorsheet divergence without leverage or naked shorting.',
      horizonLabel: 'Daily Batch · 5–15D Hold',
      capacityLabel: 'Active Liquid (ADTV ≥ रू 25L)',
      riskBudgetLabel: '7% Target TE · Max 22% / name',
      rebalanceStepDays: 5,
      maxPositions: 7,
      maxSingleWeightPct: 22,
      cashReservePct: 10,
      filterAndScore: (u) => {
        const qScore = u.quant?.qlibCompositeScore ?? 0;
        const edge = u.quant?.costAdjustedEdgeScore ?? 0;
        const xgbAlpha = u.quant?.xgbPredictedAlphaPct ?? 0;
        const eligible = u.adtv20dNpr >= 2_400_000 && (qScore > 0 || edge > 8);
        const score = qScore * 0.5 + edge * 0.45 + u.bullPosterior * 32 + u.smartMoneyScore * 0.25;
        return {
          eligible,
          score,
          catalyst: `Alpha158 ${(u.quant?.alpha158Score ?? 0).toFixed(0)} · DDG-DA XGB ${xgbAlpha >= 0 ? '+' : ''}${xgbAlpha.toFixed(2)}%`,
          bias: xgbAlpha >= 0.8 ? 'BUY' : 'ACCUMULATE'
        };
      },
      getFitStatus: ({ marketVolPct: mVol }) =>
        mVol <= 26
          ? { status: 'ACTIVE_FIT', reason: `Dispersion across active NEPSE leaders rewards 7% active risk tilts.` }
          : { status: 'SELECTIVE', reason: `Elevated market volatility; DDG-DA shortens horizon weights defensively.` }
    },
    {
      id: 'INSTITUTIONAL_MOMENTUM',
      title: 'NEPSE Institutional Momentum & Broker Flow',
      categoryLabel: 'Trend & Smart-Money Sleeve',
      playbookArchetype: 'TACTICAL_ALPHA',
      thesis:
        'Captures liquid index leaders where multi-engine trend persistence aligns with institutional clearing accumulation and high signal clarity.',
      horizonLabel: '5–20 Trading Days',
      capacityLabel: 'High Capacity (ADTV ≥ रू 50L)',
      riskBudgetLabel: 'Max 22% / name · 10% Cash Buffer',
      rebalanceStepDays: 7,
      maxPositions: 7,
      maxSingleWeightPct: 22,
      cashReservePct: 10,
      filterAndScore: (u) => {
        const clarity = u.quant?.signalClarityPct ?? 50;
        const edge = u.quant?.costAdjustedEdgeScore ?? 0;
        const eligible =
          u.adtv20dNpr >= 4_000_000 &&
          (u.regimeId === 'BREAKOUT' || u.regimeId === 'MARKUP' || u.regimeId === 'ACCUMULATION') &&
          u.smartMoneyScore >= -10 &&
          clarity >= 46;
        const score = edge * 0.55 + u.bullPosterior * 45 + u.smartMoneyScore * 0.35 + clarity * 0.2;
        const driverText = u.quant?.leadingDriverSymbol
          ? `Trend alignment paired with lead-lag strength behind ${u.quant.leadingDriverSymbol}`
          : u.smartMoneyScore >= 25
          ? 'Net floorsheet accumulation with steady rupee turnover depth'
          : 'Sustained markup regime with low noise dispersion';
        return {
          eligible,
          score,
          catalyst: driverText,
          bias: u.regimeId === 'BREAKOUT' || u.smartMoneyScore >= 30 ? 'BUY' : 'ACCUMULATE'
        };
      },
      getFitStatus: ({ breadthPct: br }) =>
        br >= 48
          ? { status: 'ACTIVE_FIT', reason: `Broad market participation (${br}% advancing) supports trend follow-through.` }
          : { status: 'SELECTIVE', reason: `Mixed breadth (${br}% advancing); concentrate strictly in top liquidity leaders.` }
    },
    {
      id: 'STAT_ARB_ROTATION',
      title: 'Relative-Value Peer Dispersion & Catch-Up',
      categoryLabel: 'Mean-Reversion Arbitrage',
      playbookArchetype: 'TACTICAL_ALPHA',
      thesis:
        'Identifies liquid sector blue chips lagging their own peer group despite intact earnings quality and fast historical mean-reversion half-life.',
      horizonLabel: '5–15 Trading Days',
      capacityLabel: 'Institutional Liquid (ADTV ≥ रू 35L)',
      riskBudgetLabel: 'Max 20% / name · 15% Cash Buffer',
      rebalanceStepDays: 5,
      maxPositions: 6,
      maxSingleWeightPct: 20,
      cashReservePct: 15,
      filterAndScore: (u) => {
        const z = u.quant?.statArbSpreadZ ?? 0;
        const hl = u.quant?.statArbHalfLifeDays ?? 30;
        const arbSig = u.quant?.statArbSignal ?? 0;
        const clarity = u.quant?.signalClarityPct ?? 50;
        const eligible = u.adtv20dNpr >= 3_200_000 && z <= -0.55 && hl <= 24 && u.stock.eps >= 0;
        const score = arbSig * 0.65 + Math.abs(z) * 18 + clarity * 0.25 + (25 - Math.min(25, hl)) * 1.1;
        return {
          eligible,
          score,
          catalyst: `Trading ${Math.abs(z).toFixed(1)}σ behind ${u.stock.sector} peer basket (~${Math.round(hl)}d catch-up cycle)`,
          bias: z <= -1.2 ? 'BUY' : 'ACCUMULATE'
        };
      },
      getFitStatus: () => ({
        status: 'ACTIVE_FIT',
        reason: 'Cross-sector dispersion across liquid NEPSE peers creates clean mean-reversion spreads.'
      })
    },
    {
      id: 'VOLATILITY_ARB',
      title: 'Volatility Arbitrage & Dispersion Shield',
      categoryLabel: 'Volatility Arb Sleeve',
      playbookArchetype: 'TACTICAL_ALPHA',
      thesis:
        'Exploits relative volatility mispricing across liquid NEPSE names where short-term turbulence exceeds structural baseline variance despite high signal-to-noise clarity.',
      horizonLabel: '5–15 Trading Days',
      capacityLabel: 'Institutional Liquid (ADTV ≥ रू 35L)',
      riskBudgetLabel: 'Max 18% / name · 16% Cash Buffer',
      rebalanceStepDays: 5,
      maxPositions: 6,
      maxSingleWeightPct: 18,
      cashReservePct: 16,
      filterAndScore: (u) => {
        const clarity = u.quant?.signalClarityPct ?? 50;
        const arbSig = u.quant?.statArbSignal ?? 0;
        const relVolSpread = u.annualVolPct - 24;
        const eligible =
          u.adtv20dNpr >= 3_200_000 &&
          clarity >= 48 &&
          u.annualVolPct >= 18 &&
          u.annualVolPct <= 54 &&
          u.stock.eps >= 0;
        const score =
          clarity * 0.65 +
          arbSig * 0.4 +
          (55 - Math.abs(u.annualVolPct - 29)) * 0.9 +
          u.bullPosterior * 18;
        return {
          eligible,
          score,
          catalyst: `${u.annualVolPct.toFixed(1)}% realized vol (${relVolSpread >= 0 ? '+' : ''}${relVolSpread.toFixed(1)}% dispersion) · ${clarity.toFixed(0)}% clarity`,
          bias: u.annualVolPct <= 30 && u.bullPosterior >= 0.5 ? 'BUY' : 'ACCUMULATE'
        };
      },
      getFitStatus: ({ marketVolPct: mVol }) =>
        mVol >= 17
          ? { status: 'ACTIVE_FIT', reason: `Elevated ${mVol.toFixed(1)}% market volatility widens cross-asset dispersion spreads.` }
          : { status: 'SELECTIVE', reason: 'Lower index volatility compresses dispersion; captures selective idiosyncratic swings.' }
    },
    {
      id: 'RATE_CYCLE_BANKING',
      title: 'Banking, Finance & Rate-Cycle Carry',
      categoryLabel: 'Fundamental Yield Sleeve',
      playbookArchetype: 'TACTICAL_ALPHA',
      thesis:
        'Systematic allocation to high-earnings-coverage Commercial Banks, Telecom, and Development Banks calibrated to NRB liquidity cycles and book-value support.',
      horizonLabel: '20–60 Trading Days',
      capacityLabel: 'Deep Institutional (ADTV ≥ रू 60L)',
      riskBudgetLabel: 'Max 24% / name · 8% Cash Buffer',
      rebalanceStepDays: 14,
      maxPositions: 6,
      maxSingleWeightPct: 24,
      cashReservePct: 8,
      filterAndScore: (u) => {
        const sec = u.stock.sector;
        const isFinancialOrCore =
          sec === 'Commercial Banks' || sec === 'Development Banks' || sec === 'Finance' || sec === 'Others';
        const pe = u.stock.peRatio > 0 ? u.stock.peRatio : u.stock.eps > 0 ? u.stock.ltp / u.stock.eps : 40;
        const pb = u.stock.bookValue > 0 ? u.stock.ltp / u.stock.bookValue : 3.5;
        const eligible = isFinancialOrCore && u.stock.eps > 8 && pe > 0 && pe <= 28 && u.adtv20dNpr >= 2_500_000;
        const valScore = clamp(32 - pe, -10, 22) + clamp(3.2 - pb, -8, 16) * 4 + u.bullPosterior * 22;
        return {
          eligible,
          score: valScore + (u.quant?.costAdjustedEdgeScore ?? 0) * 0.25,
          catalyst: `P/E ${pe.toFixed(1)}x · P/B ${pb.toFixed(2)}x · EPS रू ${u.stock.eps.toFixed(1)} with institutional turnover`,
          bias: stance === 'ACCOMMODATIVE' ? 'BUY' : 'ACCUMULATE'
        };
      },
      getFitStatus: ({ stance: st }) =>
        st === 'ACCOMMODATIVE'
          ? { status: 'ACTIVE_FIT', reason: 'Comfortable banking CD ratio supports lower funding costs and dividend carry.' }
          : st === 'BALANCED'
          ? { status: 'SELECTIVE', reason: 'Steady NRB rate posture favors top-tier capital adequacy and dividend banks.' }
          : { status: 'STANDBY', reason: 'Tighter credit liquidity warrants selective weighting in high-ROE core banks.' }
    },
    {
      id: 'HYDRO_GENERATION_CYCLE',
      title: 'Hydropower Operational Cycle & Flow Alpha',
      categoryLabel: 'Real-Asset Sector Rotation',
      playbookArchetype: 'TACTICAL_ALPHA',
      thesis:
        'Positions into liquid Hydropower names only when underlying Nepal river-basin hydrology, operational conditions, and smart-money accumulation align favorably.',
      horizonLabel: '10–30 Trading Days',
      capacityLabel: 'Mid-High Capacity (ADTV ≥ रू 30L)',
      riskBudgetLabel: 'Max 20% / name · 18% Cash Buffer',
      rebalanceStepDays: 7,
      maxPositions: 6,
      maxSingleWeightPct: 20,
      cashReservePct: 18,
      filterAndScore: (u) => {
        const isHydro = u.stock.sector === 'Hydropower';
        const exo = u.quant?.exogenousImpactScore ?? 0;
        const edge = u.quant?.costAdjustedEdgeScore ?? 0;
        const eligible = isHydro && u.adtv20dNpr >= 2_800_000 && exo >= -22 && u.regimeId !== 'BREAKDOWN';
        const score = edge * 0.45 + exo * 0.45 + u.bullPosterior * 30 + u.smartMoneyScore * 0.25;
        const catalyst =
          exo >= 10
            ? 'Favorable basin generation outlook paired with strong sector liquidity'
            : u.smartMoneyScore >= 20
            ? 'Steady accumulation in liquid generation counters'
            : 'Disciplined mid-cycle hydropower balance-sheet positioning';
        return {
          eligible,
          score,
          catalyst,
          bias: exo >= 12 && u.bullPosterior >= 0.52 ? 'BUY' : 'ACCUMULATE'
        };
      },
      getFitStatus: ({ exogenousHydroScore }) =>
        exogenousHydroScore >= 5
          ? { status: 'ACTIVE_FIT', reason: 'Hydrological & operating backdrop supports generation cash flows across liquid basins.' }
          : exogenousHydroScore <= -18
          ? { status: 'STANDBY', reason: 'Heightened seasonal operational & basin disruption risk limits aggressive hydro sizing.' }
          : { status: 'SELECTIVE', reason: 'Neutral seasonal flow; favor stronger debt-coverage and high-ADTV hydropower operators.' }
    },
    {
      id: 'CAPITAL_PRESERVATION',
      title: 'Low-Volatility Blue-Chip & Drawdown Shield',
      categoryLabel: 'Defensive Core Allocation',
      playbookArchetype: 'TACTICAL_ALPHA',
      thesis:
        'Constructs a minimum-variance NEPSE basket of low-beta, deep-liquidity large caps with a 25% tactical cash cushion to cap downside volatility.',
      horizonLabel: '20–90 Trading Days',
      capacityLabel: 'Institutional Core (ADTV ≥ रू 75L)',
      riskBudgetLabel: 'Max 22% / name · 25% Cash Buffer',
      rebalanceStepDays: 14,
      maxPositions: 5,
      maxSingleWeightPct: 22,
      cashReservePct: 25,
      filterAndScore: (u) => {
        const eligible = u.adtv20dNpr >= 3_500_000 && u.beta <= 1.05 && u.annualVolPct <= 36 && u.stock.eps > 5;
        const score = (1.3 - u.beta) * 40 + (40 - u.annualVolPct) * 1.4 + u.bullPosterior * 20;
        return {
          eligible,
          score,
          catalyst: `Low beta (${u.beta.toFixed(2)}x) · Controlled volatility (${u.annualVolPct.toFixed(1)}% ann.)`,
          bias: 'HOLD'
        };
      },
      getFitStatus: ({ marketVolPct: mVol, breadthPct: br }) =>
        mVol >= 20 || br < 45
          ? { status: 'ACTIVE_FIT', reason: `Elevated market volatility (${mVol.toFixed(1)}%) makes capital preservation optimal.` }
          : { status: 'SELECTIVE', reason: 'Suitable as a core defensive anchor alongside active tactical sleeves.' }
    }
  ];

  const quarantinedCount = multiEngine.diagnostics.quarantinedMicrocapCount ?? 0;

  const playbooks: InstitutionalPlaybookPayload[] = specs.map((spec) => {
    const evaluated: ScoredCandidate[] = [];
    for (const u of universeStats) {
      const res = spec.filterAndScore({ ...u, stance });
      if (!res.eligible) continue;
      // Gently prioritize watchlist coherence when equally matched
      const wlBump = watchlistSet.has(u.stock.symbol) ? 3 : 0;
      evaluated.push({
        ...u,
        score: res.score + wlBump,
        horizonLabel: spec.horizonLabel,
        catalystSummary: res.catalyst,
        actionBias: res.bias
      });
    }

    evaluated.sort((a, b) => b.score - a.score);

    // Ensure non-empty clean institutional fallback if strict filter had < 4 names
    const finalPicks =
      evaluated.length >= 4
        ? evaluated.slice(0, spec.maxPositions)
        : [...universeStats]
            .filter((u) => !spec.excludeQuarantinedMicrocaps || u.quant?.ch4Bucket !== 'MICROCAP_QUARANTINED_30')
            .sort((a, b) => (b.quant?.costAdjustedEdgeScore ?? 0) - (a.quant?.costAdjustedEdgeScore ?? 0))
            .slice(0, spec.maxPositions)
            .map((u) => ({
              ...u,
              score: u.quant?.costAdjustedEdgeScore ?? 50,
              horizonLabel: spec.horizonLabel,
              catalystSummary: 'Core liquid universe positioning',
              actionBias: 'HOLD' as const
            }));

    const effectiveCashReservePct =
      spec.playbookArchetype === 'INDEX_ENHANCEMENT'
        ? clamp(spec.cashReservePct + dualKillSwitchPosture.recommendedCashOverlayPct, 4, 35)
        : spec.cashReservePct;

    const backtest = simulateAuditedBasketBacktest({
      selected: finalPicks,
      benchmarkSeries: benchmark.series,
      rebalanceStepDays: spec.rebalanceStepDays,
      maxSingleWeightPct: spec.maxSingleWeightPct,
      cashReservePct: effectiveCashReservePct
    });

    const bandWidth = getEffectivePriceLimitPct(snapshot.date);
    const totalPickTurnover = finalPicks.reduce((s, p) => s + Math.max(1, p.adtv20dNpr), 0) || 1;
    const allocations: PlaybookAllocationRow[] = finalPicks.map((p) => {
      const targetWeightPct = backtest.weightsBySymbol.get(p.stock.symbol) ?? round2(85 / Math.max(1, finalPicks.length));
      const benchmarkWeightPct = round2((Math.max(1, p.adtv20dNpr) / totalPickTurnover) * 100);
      const activeWeightPct = round2(targetWeightPct - benchmarkWeightPct);
      const dailyVolFrac = Math.max(0.012, (p.annualVolPct / 100) / Math.sqrt(ANNUAL_TRADING_DAYS));
      const entryLow = round2(p.stock.ltp * (1 - dailyVolFrac * 1.1));
      const entryHigh = round2(p.stock.ltp * (1 + dailyVolFrac * 0.6));
      const stopLevel = round2(p.stock.ltp * (1 - clamp(dailyVolFrac * 3.4, 0.045, 0.11)));
      const magnetInfo = classifyPriceLimitMagnet(p.stock.changePercent, bandWidth);
      const fillProbPct = Math.round(
        computeLimitAdjustedFillProbability(
          p.actionBias === 'HOLD' ? 'BUY' : 'BUY',
          p.stock.changePercent,
          bandWidth,
          0.06
        ) * 100
      );

      return {
        symbol: p.stock.symbol,
        name: p.stock.name,
        sector: p.stock.sector,
        targetWeightPct,
        benchmarkWeightPct,
        activeWeightPct,
        ltp: round2(p.stock.ltp),
        changePercent: round2(p.stock.changePercent),
        actionBias: p.actionBias,
        entryBandLabel: `रू ${Math.round(entryLow).toLocaleString('en-NP')} – रू ${Math.round(entryHigh).toLocaleString('en-NP')}`,
        invalidationLevelNpr: Math.round(stopLevel),
        targetHorizonLabel: spec.horizonLabel,
        convictionPct: Math.round(clamp(54 + p.score * 0.45, 52, 95)),
        adtv20dNpr: p.adtv20dNpr,
        catalystSummary: p.catalystSummary,
        ch4Bucket: p.quant?.ch4Bucket,
        limitBandWidthPct: bandWidth,
        limitMagnetRegime: magnetInfo.limitMagnetRegime,
        expectedFillProbPct: fillProbPct,
        qlibCompositeScore: p.quant?.qlibCompositeScore
      };
    });

    const fit = spec.getFitStatus({
      stance,
      breadthPct,
      marketVolPct,
      exogenousHydroScore: hydroHazard
    });

    const auditProof = buildSectionHPlaybookAuditProof({
      playbookId: spec.id,
      equityCurve: backtest.equityCurve,
      allocations,
      totalReturnSeries,
      baseAnnualReturnPct: backtest.metrics.netCagrPct,
      baseSharpe: backtest.metrics.sharpeRatio,
      rebalanceStepDays: spec.rebalanceStepDays,
      universeActiveCount: activeStocks.length,
      trialsTestedCount: specs.length * 4,
      limitBandWidthPct: backtest.limitBandWidthPct,
      limitHaircutDragPct: backtest.limitHaircutDragPct,
      missedOrPartialLimitFills: backtest.missedOrPartialLimitFills,
      t2LockupDragPct: backtest.t2LockupDragPct,
      t1LockupDragPct: backtest.t1LockupDragPct,
      ch4QuarantinedCount: quarantinedCount,
      qlibRollingRankIc: multiEngine.diagnostics.rollingRankIc,
      ddgdaDriftActive: multiEngine.diagnostics.ddgdaActive,
      factorCrowdingIndex: multiEngine.diagnostics.factorCrowdingIndex,
      factorCrowdingRegime: multiEngine.diagnostics.factorCrowdingRegime
    });
    savePlaybookAuditToCache(auditProof, snapshot.date);

    return {
      id: spec.id,
      title: spec.title,
      categoryLabel: spec.categoryLabel,
      playbookArchetype: spec.playbookArchetype,
      benchmarkName: spec.benchmarkName || 'NEPSE Total-Return Index',
      targetTrackingErrorPct: spec.targetTrackingErrorPct,
      realizedTrackingErrorPct: backtest.realizedTrackingErrorPct,
      informationRatio: backtest.informationRatio,
      activeReturnPct: backtest.activeReturnPct,
      cashOverlayPct: effectiveCashReservePct,
      ch4QuarantinedCount: spec.excludeQuarantinedMicrocaps ? quarantinedCount : 0,
      signalCadenceLabel: 'Daily Batch · Post-Close',
      executionGateLabel: 'Human TMS Confirmation (SEBON Aug 2026)',
      thesis: spec.thesis,
      regimeFitStatus: fit.status,
      regimeFitReason: fit.reason,
      horizonLabel: spec.horizonLabel,
      capacityLabel: spec.capacityLabel,
      riskBudgetLabel: spec.riskBudgetLabel,
      metrics: backtest.metrics,
      allocations,
      equityCurve: backtest.equityCurve,
      recentTrades: backtest.recentTrades,
      auditProof
    };
  });

  const marketRegimeLabel =
    stance === 'ACCOMMODATIVE' && breadthPct >= 52
      ? 'Constructive Liquidity & Trend Expansion'
      : stance === 'TIGHTENING' || breadthPct <= 44
      ? 'Selective Defensive Rotation'
      : 'Balanced Sector Dispersion';

  return {
    computedAt: new Date().toISOString(),
    asOfDate: snapshot.date,
    marketRegimeLabel,
    playbooks,
    dataLakeHealth: getDataLakeHealthSummary(),
    pythonMlStatus,
    dualKillSwitchPosture
  };
}

export async function auditSinglePlaybookServer(
  playbookId: string,
  watchlistSymbols: string[] = []
): Promise<PlaybookAuditProof> {
  const desk = await generateInstitutionalPlaybooksServer(watchlistSymbols);
  const match = desk.playbooks.find((p) => p.id === playbookId) || desk.playbooks[0];
  if (!match || !match.auditProof) {
    throw new Error(`Unable to audit playbook "${playbookId}".`);
  }
  return match.auditProof;
}
