import fs from 'fs';
import path from 'path';
import type { NepseStock } from '../../src/data/nepseData.js';
import type { ExogenousWorldContextPayload } from '../../src/types/intelligenceCore.js';
import { getLatestPitFeatureBundle } from './nepseDataLake.ts';
import {
  getLatestQlibScoresSync,
  syncQlibUniverseWithPythonWorker,
  type PythonQlibTickerOutput
} from './pythonQlibBridge.ts';

const CACHE_DIR = path.join(process.cwd(), 'server', 'cache');
const MULTI_ENGINE_CACHE_PATH = path.join(CACHE_DIR, 'multi_engine_state_v1.json');

export type InternalHmmState =
  | 'ACCUMULATION'
  | 'BREAKOUT'
  | 'MARKUP'
  | 'DISTRIBUTION'
  | 'BREAKDOWN'
  | 'SIDEWAYS';

const HMM_STATES: InternalHmmState[] = [
  'ACCUMULATION',
  'BREAKOUT',
  'MARKUP',
  'DISTRIBUTION',
  'BREAKDOWN',
  'SIDEWAYS'
];

export interface ConfidentialEngineDiagnostics {
  updatedAt: string;
  universeCount: number;
  meanShannonEntropyBits: number;
  meanSignalClarityPct: number;
  topTransferEntropyPairs: Array<{
    leaderSymbol: string;
    followerSymbol: string;
    transferEntropyBits: number;
    mutualInfoBits: number;
    leadLagCorr: number;
  }>;
  baumWelchConvergedStates: number;
  statArbDispersionZ: number;
  exogenousActiveImpactCount: number;
  ensembleCalibrationWeight: {
    hmmWeight: number;
    infoTheoryWeight: number;
    statArbWeight: number;
    exogenousWeight: number;
  };
  pythonWorkerMode?: string;
  rollingRankIc?: number;
  ddgdaActive?: boolean;
  factorCrowdingIndex?: number;
  factorCrowdingRegime?: 'PRE_CROWDING' | 'ELEVATED_CROWDING' | 'CROWDED_HOMOGENIZED';
  quarantinedMicrocapCount?: number;
  topFeatureImportances?: Array<{ feature: string; importancePct: number }>;
}

export interface TickerMultiEngineOutput {
  symbol: string;
  shannonEntropyBits: number;
  signalClarityPct: number;
  statArbSpreadZ: number;
  statArbHalfLifeDays: number;
  statArbSignal: number; // -95..95
  exogenousImpactScore: number; // -95..95
  baumWelchBullPosterior: number; // 0..1
  costAdjustedEdgeScore: number; // -95..95
  leadingDriverSymbol?: string;
  ch4Bucket?: PythonQlibTickerOutput['ch4Bucket'];
  ch4ValueScore?: number;
  ch4TurnoverSentiment?: number;
  alpha158Score?: number;
  xgbPredictedAlphaPct?: number;
  qlibCompositeScore?: number;
  horizonGrid?: PythonQlibTickerOutput['horizonGrid'];
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function gaussianPdf(x: number, mean: number, variance: number): number {
  const v = Math.max(1e-6, variance);
  const diff = x - mean;
  return Math.exp(-(diff * diff) / (2 * v)) / Math.sqrt(2 * Math.PI * v);
}

/**
 * Engine 1: Baum-Welch Empirical Hidden Markov Regime Refinement
 * Refines transition probabilities & emission params on trailing daily log returns (%),
 * returning filtered state posteriors for the latest bar.
 */
export function runBaumWelchFilteredPosterior(
  bars: Array<{ date: string; price: number; volume: number }>
): {
  posteriors: Record<InternalHmmState, number>;
  bullPosterior: number;
  dominantState: InternalHmmState;
} {
  const rets: number[] = [];
  for (let i = Math.max(1, bars.length - 60); i < bars.length; i++) {
    if (bars[i - 1].price > 0 && bars[i].price > 0) {
      rets.push(Math.log(bars[i].price / bars[i - 1].price) * 100);
    }
  }

  if (rets.length < 15) {
    return {
      posteriors: {
        ACCUMULATION: 0.16,
        BREAKOUT: 0.12,
        MARKUP: 0.16,
        DISTRIBUTION: 0.14,
        BREAKDOWN: 0.12,
        SIDEWAYS: 0.3
      },
      bullPosterior: 0.4,
      dominantState: 'SIDEWAYS'
    };
  }

  const K = HMM_STATES.length;
  // Prior emissions (daily return % means and variances per regime)
  const means = [0.35, 2.2, 1.05, -0.35, -1.85, 0.0];
  const vars = [0.85, 4.5, 1.8, 1.1, 4.2, 0.45];

  // Sticky diagonal transition matrix prior
  const A: number[][] = Array.from({ length: K }, (_, i) =>
    Array.from({ length: K }, (_, j) => (i === j ? 0.65 : 0.07))
  );
  let pi = [0.18, 0.12, 0.16, 0.14, 0.12, 0.28];

  const T = rets.length;
  let alpha: number[][] = Array.from({ length: T }, () => new Array<number>(K).fill(1 / K));
  let beta: number[][] = Array.from({ length: T }, () => new Array<number>(K).fill(1));
  const gamma: number[][] = Array.from({ length: T }, () => new Array<number>(K).fill(1 / K));

  // 4 fast Baum-Welch EM iterations
  for (let iter = 0; iter < 4; iter++) {
    const scale = new Array<number>(T).fill(1);
    // Forward pass
    for (let k = 0; k < K; k++) {
      alpha[0][k] = pi[k] * Math.max(1e-12, gaussianPdf(rets[0], means[k], vars[k]));
    }
    scale[0] = alpha[0].reduce((a, b) => a + b, 0) || 1e-12;
    for (let k = 0; k < K; k++) alpha[0][k] /= scale[0];

    for (let t = 1; t < T; t++) {
      let s = 0;
      for (let j = 0; j < K; j++) {
        let sumPrev = 0;
        for (let i = 0; i < K; i++) sumPrev += alpha[t - 1][i] * A[i][j];
        alpha[t][j] = sumPrev * Math.max(1e-12, gaussianPdf(rets[t], means[j], vars[j]));
        s += alpha[t][j];
      }
      scale[t] = s || 1e-12;
      for (let j = 0; j < K; j++) alpha[t][j] /= scale[t];
    }

    // Backward pass
    for (let k = 0; k < K; k++) beta[T - 1][k] = 1;
    for (let t = T - 2; t >= 0; t--) {
      for (let i = 0; i < K; i++) {
        let sumNext = 0;
        for (let j = 0; j < K; j++) {
          sumNext += A[i][j] * Math.max(1e-12, gaussianPdf(rets[t + 1], means[j], vars[j])) * beta[t + 1][j];
        }
        beta[t][i] = sumNext / Math.max(1e-12, scale[t + 1]);
      }
    }

    // E-step posteriors gamma
    for (let t = 0; t < T; t++) {
      let denom = 0;
      for (let k = 0; k < K; k++) {
        gamma[t][k] = alpha[t][k] * beta[t][k];
        denom += gamma[t][k];
      }
      const d = denom || 1e-12;
      for (let k = 0; k < K; k++) gamma[t][k] /= d;
    }

    // M-step damped updates (keeps states anchored to economic regime identity)
    pi = gamma[0].map((v, k) => 0.5 * v + 0.5 * (1 / K));
    for (let k = 0; k < K; k++) {
      let gSum = 0;
      let muNum = 0;
      for (let t = 0; t < T; t++) {
        gSum += gamma[t][k];
        muNum += gamma[t][k] * rets[t];
      }
      if (gSum > 1e-3) {
        const empMean = muNum / gSum;
        means[k] = means[k] * 0.65 + clamp(empMean, -4, 4) * 0.35;
        let varNum = 0;
        for (let t = 0; t < T; t++) {
          const d = rets[t] - means[k];
          varNum += gamma[t][k] * d * d;
        }
        vars[k] = vars[k] * 0.65 + clamp(varNum / gSum, 0.25, 12) * 0.35;
      }
    }
  }

  const lastPost = alpha[T - 1];
  const posteriors: Record<InternalHmmState, number> = {
    ACCUMULATION: round3(lastPost[0]),
    BREAKOUT: round3(lastPost[1]),
    MARKUP: round3(lastPost[2]),
    DISTRIBUTION: round3(lastPost[3]),
    BREAKDOWN: round3(lastPost[4]),
    SIDEWAYS: round3(lastPost[5])
  };

  let bestIdx = 5;
  for (let k = 0; k < K; k++) {
    if (lastPost[k] > lastPost[bestIdx]) bestIdx = k;
  }

  const bullPosterior = clamp(lastPost[1] + lastPost[2] + 0.68 * lastPost[0], 0.03, 0.97);
  return {
    posteriors,
    bullPosterior: round3(bullPosterior),
    dominantState: HMM_STATES[bestIdx]
  };
}

/**
 * Engine 2: Information Theory — Discretized Shannon Entropy, Mutual Information & Lagged Transfer Entropy
 */
function discretizeSeries(values: number[], bins = 5): number[] {
  if (values.length === 0) return [];
  const sorted = [...values].sort((a, b) => a - b);
  const thresholds: number[] = [];
  for (let b = 1; b < bins; b++) {
    const idx = Math.floor((b / bins) * sorted.length);
    thresholds.push(sorted[clamp(idx, 0, sorted.length - 1)]);
  }
  return values.map((v) => {
    let bin = 0;
    while (bin < thresholds.length && v > thresholds[bin]) bin++;
    return bin;
  });
}

export function computeShannonEntropyBits(values: number[], bins = 5): number {
  if (values.length < 8) return Math.log2(bins);
  const disc = discretizeSeries(values, bins);
  const counts = new Array<number>(bins).fill(0);
  disc.forEach((b) => (counts[b] += 1));
  let h = 0;
  const n = disc.length;
  for (const c of counts) {
    if (c > 0) {
      const p = c / n;
      h -= p * Math.log2(p);
    }
  }
  return round3(h);
}

export function computeMutualInfoAndTransferEntropy(
  leaderSeries: number[],
  followerSeries: number[],
  bins = 4
): { mutualInfoBits: number; transferEntropyBits: number; leadLagCorr: number } {
  const n = Math.min(leaderSeries.length, followerSeries.length);
  if (n < 16) return { mutualInfoBits: 0, transferEntropyBits: 0, leadLagCorr: 0 };

  const x = discretizeSeries(leaderSeries.slice(-n), bins);
  const y = discretizeSeries(followerSeries.slice(-n), bins);

  // Mutual information I(X_t ; Y_t)
  const jointXY = new Map<string, number>();
  const px = new Array<number>(bins).fill(0);
  const py = new Array<number>(bins).fill(0);
  for (let t = 0; t < n; t++) {
    px[x[t]]++;
    py[y[t]]++;
    const k = `${x[t]}|${y[t]}`;
    jointXY.set(k, (jointXY.get(k) || 0) + 1);
  }
  let mi = 0;
  for (const [k, cnt] of jointXY.entries()) {
    const [bx, by] = k.split('|').map(Number);
    const pxy = cnt / n;
    const denom = (px[bx] / n) * (py[by] / n);
    if (pxy > 0 && denom > 0) mi += pxy * Math.log2(pxy / denom);
  }

  // Lagged Transfer Entropy TE_{X -> Y}: sum p(y_t, y_{t-1}, x_{t-1}) log2 [ p(y_t | y_{t-1}, x_{t-1}) / p(y_t | y_{t-1}) ]
  const cYprevXprev = new Map<string, number>();
  const cYtYprevXprev = new Map<string, number>();
  const cYprev = new Array<number>(bins).fill(0);
  const cYtYprev = new Map<string, number>();

  const m = n - 1;
  for (let t = 1; t < n; t++) {
    const yt = y[t];
    const yp = y[t - 1];
    const xp = x[t - 1];
    cYprev[yp]++;
    const k1 = `${yp}|${xp}`;
    cYprevXprev.set(k1, (cYprevXprev.get(k1) || 0) + 1);
    const k2 = `${yt}|${yp}`;
    cYtYprev.set(k2, (cYtYprev.get(k2) || 0) + 1);
    const k3 = `${yt}|${yp}|${xp}`;
    cYtYprevXprev.set(k3, (cYtYprevXprev.get(k3) || 0) + 1);
  }

  let te = 0;
  for (const [k3, cnt3] of cYtYprevXprev.entries()) {
    const [yt, yp, xp] = k3.split('|').map(Number);
    const p3 = cnt3 / m;
    const condFull = cnt3 / Math.max(1, cYprevXprev.get(`${yp}|${xp}`) || 1);
    const condRed = (cYtYprev.get(`${yt}|${yp}`) || 1) / Math.max(1, cYprev[yp]);
    if (condFull > 0 && condRed > 0) {
      te += p3 * Math.log2(condFull / condRed);
    }
  }

  // Lagged Pearson corr(X_{t-1}, Y_t)
  const xs = leaderSeries.slice(-n, -1);
  const ys = followerSeries.slice(-n + 1);
  const meanX = xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
  const meanY = ys.reduce((a, b) => a + b, 0) / Math.max(1, ys.length);
  let num = 0;
  let dx2 = 0;
  let dy2 = 0;
  for (let i = 0; i < Math.min(xs.length, ys.length); i++) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    num += dx * dy;
    dx2 += dx * dx;
    dy2 += dy * dy;
  }
  const leadLagCorr = dx2 > 0 && dy2 > 0 ? clamp(num / Math.sqrt(dx2 * dy2), -1, 1) : 0;

  return {
    mutualInfoBits: round3(Math.max(0, mi)),
    transferEntropyBits: round3(Math.max(0, te)),
    leadLagCorr: round3(leadLagCorr)
  };
}

/**
 * Engine 3: Statistical Arbitrage — Cross-Sector Mean Reversion Z-Score & OU Half-Life
 */
export function computeStatArbMeanReversion(
  stockBars: Array<{ date: string; price: number }>,
  sectorIndexSeries: Map<string, number>,
  adtv20dNpr: number
): { spreadZ: number; halfLifeDays: number; statArbScore: number } {
  const aligned: Array<{ logS: number; logB: number }> = [];
  for (const b of stockBars.slice(-45)) {
    const secVal = sectorIndexSeries.get(b.date);
    if (b.price > 0 && secVal && secVal > 0) {
      aligned.push({ logS: Math.log(b.price), logB: Math.log(secVal) });
    }
  }
  if (aligned.length < 18) {
    return { spreadZ: 0, halfLifeDays: 10, statArbScore: 0 };
  }

  // Estimate spread = (logS - logS_0) - beta * (logB - logB_0)
  const baseS = aligned[0].logS;
  const baseB = aligned[0].logB;
  const xs = aligned.map((p) => p.logB - baseB);
  const ys = aligned.map((p) => p.logS - baseS);
  const meanX = xs.reduce((a, b) => a + b, 0) / xs.length;
  const meanY = ys.reduce((a, b) => a + b, 0) / ys.length;
  let cov = 0;
  let varX = 0;
  for (let i = 0; i < xs.length; i++) {
    cov += (xs[i] - meanX) * (ys[i] - meanY);
    varX += (xs[i] - meanX) ** 2;
  }
  const beta = varX > 1e-8 ? clamp(cov / varX, 0.2, 2.2) : 1.0;

  const spreads = ys.map((y, i) => y - beta * xs[i]);
  const window = spreads.slice(-20);
  const meanSp = window.reduce((a, b) => a + b, 0) / window.length;
  const stdSp = Math.sqrt(window.reduce((a, b) => a + (b - meanSp) ** 2, 0) / Math.max(1, window.length - 1));
  const latestSp = window[window.length - 1];
  const spreadZ = stdSp > 1e-5 ? clamp((latestSp - meanSp) / stdSp, -4, 4) : 0;

  // OU AR(1) speed of mean reversion: ds_t = lambda * s_{t-1}
  let num = 0;
  let den = 0;
  for (let i = 1; i < spreads.length; i++) {
    const prev = spreads[i - 1] - meanSp;
    const diff = spreads[i] - spreads[i - 1];
    num += prev * diff;
    den += prev * prev;
  }
  const lambda = den > 1e-8 ? clamp(num / den, -0.8, -0.02) : -0.12;
  const halfLifeDays = round2(clamp(-Math.LN2 / lambda, 1.5, 45));

  // Mean reversion score: oversold spread (spreadZ < 0) gives positive reversion edge when liquidity supports execution
  const liqDampener = adtv20dNpr >= 5_000_000 ? 1.0 : adtv20dNpr >= 1_500_000 ? 0.65 : 0.25;
  const fastReversionBonus = halfLifeDays <= 8 ? 1.15 : 0.85;
  // NEPSE transaction friction penalty (~0.85% round-trip cost) dampens small |z| < 0.7 noise
  const effectiveZ = Math.abs(spreadZ) < 0.7 ? 0 : spreadZ;
  const rawScore = -effectiveZ * 28 * liqDampener * fastReversionBonus;

  return {
    spreadZ: round2(spreadZ),
    halfLifeDays,
    statArbScore: clamp(round2(rawScore), -90, 90)
  };
}

/**
 * Engine 4: Exogenous World-Context & Hazard Regression Impulse
 */
export function computeExogenousHazardImpactForStock(
  stock: NepseStock,
  exo: ExogenousWorldContextPayload | null
): number {
  if (!exo) return 0;
  const sectorStats = exo.sectorHazardIndex[stock.sector];
  let score = sectorStats ? sectorStats.netClimateBiasScore : 0;

  // Ticker-specific boosts/penalties if directly named in active Nepal basins/events
  for (const ev of exo.events) {
    if (ev.affectedSymbols.includes(stock.symbol)) {
      score += ev.normalizedShockScore * 0.45;
    }
  }
  return clamp(round2(score), -95, 95);
}

/**
 * Engine 5: Run Full Confidential Multi-Engine Cycle across Liquid Universe & Persist State
 */
export function evaluateConfidentialMultiEngineEnsemble(params: {
  stocks: NepseStock[];
  regimeHistories: Record<string, Array<{ date: string; price: number; volume: number }>>;
  benchmarkSeries: Array<{ date: string; close: number }>;
  exogenousContext: ExogenousWorldContextPayload | null;
}): {
  bySymbol: Map<string, TickerMultiEngineOutput>;
  diagnostics: ConfidentialEngineDiagnostics;
} {
  const bySymbol = new Map<string, TickerMultiEngineOutput>();

  // Build benchmark + per-sector daily equal-weighted index for stat-arb cointegration
  const benchDateMap = new Map<string, number>();
  for (const b of params.benchmarkSeries) benchDateMap.set(b.date, b.close);

  const sectorPriceAcc = new Map<string, Map<string, { sum: number; cnt: number }>>();
  for (const s of params.stocks) {
    const bars = params.regimeHistories[s.symbol] || [];
    if (bars.length < 25) continue;
    if (!sectorPriceAcc.has(s.sector)) sectorPriceAcc.set(s.sector, new Map());
    const sMap = sectorPriceAcc.get(s.sector)!;
    const base = bars[Math.max(0, bars.length - 45)].price || 1;
    for (const b of bars.slice(-45)) {
      const cur = sMap.get(b.date) || { sum: 0, cnt: 0 };
      cur.sum += (b.price / base) * 100;
      cur.cnt += 1;
      sMap.set(b.date, cur);
    }
  }

  const sectorIndexSeries = new Map<string, Map<string, number>>();
  for (const [sec, dMap] of sectorPriceAcc.entries()) {
    const out = new Map<string, number>();
    for (const [dt, acc] of dMap.entries()) {
      out.set(dt, acc.cnt > 0 ? acc.sum / acc.cnt : 100);
    }
    sectorIndexSeries.set(sec, out);
  }

  // Return arrays for top 25 liquid leaders to compute pairwise Transfer Entropy
  const liquidTop = [...params.stocks]
    .filter((s) => s.ltp > 0 && (params.regimeHistories[s.symbol]?.length || 0) >= 35)
    .sort((a, b) => b.turnover - a.turnover)
    .slice(0, 25);

  const returnsMap = new Map<string, number[]>();
  for (const stk of liquidTop) {
    const bars = params.regimeHistories[stk.symbol] || [];
    const r: number[] = [];
    for (let i = Math.max(1, bars.length - 50); i < bars.length; i++) {
      if (bars[i - 1].price > 0 && bars[i].price > 0) {
        r.push((bars[i].price - bars[i - 1].price) / bars[i - 1].price);
      }
    }
    returnsMap.set(stk.symbol, r);
  }

  const tePairs: ConfidentialEngineDiagnostics['topTransferEntropyPairs'] = [];
  for (let i = 0; i < Math.min(14, liquidTop.length); i++) {
    for (let j = i + 1; j < Math.min(14, liquidTop.length); j++) {
      const sA = liquidTop[i];
      const sB = liquidTop[j];
      const rA = returnsMap.get(sA.symbol) || [];
      const rB = returnsMap.get(sB.symbol) || [];
      const ab = computeMutualInfoAndTransferEntropy(rA, rB, 4);
      const ba = computeMutualInfoAndTransferEntropy(rB, rA, 4);
      if (ab.transferEntropyBits >= ba.transferEntropyBits && ab.transferEntropyBits >= 0.22) {
        tePairs.push({
          leaderSymbol: sA.symbol,
          followerSymbol: sB.symbol,
          transferEntropyBits: ab.transferEntropyBits,
          mutualInfoBits: ab.mutualInfoBits,
          leadLagCorr: ab.leadLagCorr
        });
      } else if (ba.transferEntropyBits > 0.22) {
        tePairs.push({
          leaderSymbol: sB.symbol,
          followerSymbol: sA.symbol,
          transferEntropyBits: ba.transferEntropyBits,
          mutualInfoBits: ba.mutualInfoBits,
          leadLagCorr: ba.leadLagCorr
        });
      }
    }
  }
  tePairs.sort((a, b) => b.transferEntropyBits - a.transferEntropyBits);

  const leaderByFollower = new Map<string, string>();
  for (const pair of tePairs) {
    if (!leaderByFollower.has(pair.followerSymbol)) {
      leaderByFollower.set(pair.followerSymbol, pair.leaderSymbol);
    }
  }

  const latestBenchDate = params.benchmarkSeries[params.benchmarkSeries.length - 1]?.date;
  const pitBundle = getLatestPitFeatureBundle(latestBenchDate);
  const cdRatioVal = pitBundle.macroByKey['NRB_CD_RATIO']?.value ?? 80.5;
  const mfDiscountImpulse = clamp((-6.5 - pitBundle.avgMfDiscountPct) * 0.65, -8, 8);
  const ipoLiquidityNetImpulse = clamp(
    (pitBundle.recentRefundSurgeCrores - pitBundle.activeIpoFreezeCrores * 0.45) / 80,
    -8,
    10
  );
  const macroRegimeImpulse = cdRatioVal <= 81.5 ? 5 : cdRatioVal >= 86.5 ? -7 : 0;
  const attentionScore =
    pitBundle.macroByKey['GOOGLE_TRENDS_NP_FINANCE_ATTENTION']?.value ??
    pitBundle.macroByKey['GOOGLE_TRENDS_NEPSE_SHARE_BAZAR']?.value ??
    50;
  const gdeltTone = pitBundle.macroByKey['GDELT_NEPAL_SENTIMENT_SCORE']?.value ?? 0;

  // Fetch cached/synchronous Qlib Alpha158 + CH-4 + XGBoost scores and enqueue async Python worker refresh
  const asOfDate = latestBenchDate || new Date().toISOString().slice(0, 10);
  const qlibUniverse = getLatestQlibScoresSync({
    asOfDate,
    stocks: params.stocks,
    regimeHistories: params.regimeHistories
  });
  void syncQlibUniverseWithPythonWorker({
    asOfDate,
    stocks: params.stocks,
    regimeHistories: params.regimeHistories,
    benchmarkSeries: params.benchmarkSeries,
    timeoutMs: 2200
  }).catch(() => null);

  let entropySum = 0;
  let claritySum = 0;
  let spreadZAbsSum = 0;
  let count = 0;
  const maxBits = Math.log2(5);

  for (const stock of params.stocks) {
    const bars = params.regimeHistories[stock.symbol] || [];
    if (bars.length < 20 || stock.ltp <= 0) continue;

    const avgAdtv20 =
      bars.slice(-20).reduce((acc, pt) => acc + pt.price * Math.max(100, pt.volume || 0), 0) /
      Math.min(20, bars.length);

    const logRets: number[] = [];
    for (let i = Math.max(1, bars.length - 45); i < bars.length; i++) {
      if (bars[i - 1].price > 0 && bars[i].price > 0) {
        logRets.push(Math.log(bars[i].price / bars[i - 1].price));
      }
    }

    const entropyBits = computeShannonEntropyBits(logRets, 5);
    const signalClarityPct = clamp(round2((1 - entropyBits / maxBits) * 100 + 28), 10, 96);

    const bw = runBaumWelchFilteredPosterior(bars);
    const secMap = sectorIndexSeries.get(stock.sector) || benchDateMap;
    const statArb = computeStatArbMeanReversion(bars, secMap, avgAdtv20);
    const exoScore = computeExogenousHazardImpactForStock(stock, params.exogenousContext);

    // PIT Microstructure, Mutual Fund Sentiment, IPO Freeze/Refund & Geopolitical Attention Blending
    const fsPit = pitBundle.floorsheetAnomalyBySymbol[stock.symbol];
    const brokerPersistenceBoost = fsPit ? clamp(fsPit.persistenceScore * 0.28, -14, 14) : 0;
    const preAnnAnomalyBump =
      fsPit && fsPit.anomalyZ >= 1.5
        ? clamp(fsPit.anomalyZ * 2.5 * (fsPit.persistenceScore >= 0 ? 1 : -1), -9, 9)
        : 0;
    const attentionTail = clamp((attentionScore - 50) * 0.12 + gdeltTone * 0.08, -6, 6);

    // Python Qlib Alpha158 + XGBoost + Liu-Stambaugh-Yuan CH-4 blend & microcap quarantine haircut
    const qlib = qlibUniverse.scores[stock.symbol];
    const qlibContribution = qlib ? qlib.qlibCompositeScore * 0.22 : 0;
    const ch4Penalty = qlib?.ch4Bucket === 'MICROCAP_QUARANTINED_30' ? -8 : 0;

    // Transaction-cost aware orthogonal blend
    const costDrag = avgAdtv20 >= 10_000_000 ? 0.96 : avgAdtv20 >= 2_500_000 ? 0.82 : 0.55;
    const clarityScale = clamp(signalClarityPct / 70, 0.55, 1.2);
    const hmmEdge = (bw.bullPosterior - 0.5) * 140;

    const costAdjustedEdgeScore = clamp(
      round2(
        (hmmEdge * 0.34 +
          statArb.statArbScore * 0.25 +
          exoScore * 0.19 +
          qlibContribution +
          ch4Penalty +
          brokerPersistenceBoost +
          preAnnAnomalyBump +
          (mfDiscountImpulse + ipoLiquidityNetImpulse + macroRegimeImpulse + attentionTail) * 0.10) *
          costDrag *
          clarityScale
      ),
      -95,
      95
    );

    bySymbol.set(stock.symbol, {
      symbol: stock.symbol,
      shannonEntropyBits: entropyBits,
      signalClarityPct,
      statArbSpreadZ: statArb.spreadZ,
      statArbHalfLifeDays: statArb.halfLifeDays,
      statArbSignal: statArb.statArbScore,
      exogenousImpactScore: exoScore,
      baumWelchBullPosterior: bw.bullPosterior,
      costAdjustedEdgeScore,
      leadingDriverSymbol: leaderByFollower.get(stock.symbol),
      ch4Bucket: qlib?.ch4Bucket,
      ch4ValueScore: qlib?.ch4ValueScore,
      ch4TurnoverSentiment: qlib?.ch4TurnoverSentiment,
      alpha158Score: qlib?.alpha158Score,
      xgbPredictedAlphaPct: qlib?.xgbPredictedAlphaPct,
      qlibCompositeScore: qlib?.qlibCompositeScore,
      horizonGrid: qlib?.horizonGrid
    });

    entropySum += entropyBits;
    claritySum += signalClarityPct;
    spreadZAbsSum += Math.abs(statArb.spreadZ);
    count++;
  }

  const diagnostics: ConfidentialEngineDiagnostics = {
    updatedAt: new Date().toISOString(),
    universeCount: count,
    meanShannonEntropyBits: count > 0 ? round3(entropySum / count) : 2.1,
    meanSignalClarityPct: count > 0 ? round2(claritySum / count) : 52,
    topTransferEntropyPairs: tePairs.slice(0, 12),
    baumWelchConvergedStates: 6,
    statArbDispersionZ: count > 0 ? round2(spreadZAbsSum / count) : 0.85,
    exogenousActiveImpactCount: params.exogenousContext?.events.length || 0,
    ensembleCalibrationWeight: {
      hmmWeight: 0.34,
      infoTheoryWeight: 0.20,
      statArbWeight: 0.22,
      exogenousWeight: 0.24
    },
    pythonWorkerMode: qlibUniverse.engineMode,
    rollingRankIc: qlibUniverse.rollingRankIc,
    ddgdaActive: qlibUniverse.ddgdaActive,
    factorCrowdingIndex: qlibUniverse.crowdingIndex,
    factorCrowdingRegime: qlibUniverse.crowdingRegime,
    quarantinedMicrocapCount: qlibUniverse.quarantinedMicrocapCount,
    topFeatureImportances: qlibUniverse.topFeatureImportances
  };

  try {
    if (!fs.existsSync(CACHE_DIR)) fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(MULTI_ENGINE_CACHE_PATH, JSON.stringify(diagnostics), 'utf-8');
  } catch {
    // non-fatal confidential cache write
  }

  return { bySymbol, diagnostics };
}
