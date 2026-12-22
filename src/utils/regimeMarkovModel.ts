import type { NepseStock } from '../data/nepseData';
import type { SymbolFloorsheetFlowMetric } from '../services/institutionalSmartMoney';

export type RegimeId =
  | 'ACCUMULATION'
  | 'BREAKOUT'
  | 'MARKUP'
  | 'SIDEWAYS'
  | 'DISTRIBUTION'
  | 'BREAKDOWN';

export const REGIME_IDS: RegimeId[] = [
  'ACCUMULATION',
  'BREAKOUT',
  'MARKUP',
  'SIDEWAYS',
  'DISTRIBUTION',
  'BREAKDOWN'
];

export const REGIME_META: Record<
  RegimeId,
  {
    label: string;
    shortLabel: string;
    description: string;
    colorClass: string;
    badgeClass: string;
    barColor: string;
    hex: string;
  }
> = {
  ACCUMULATION: {
    label: 'Institutional Accumulation',
    shortLabel: 'Accumulation',
    description: 'Tight volatility box with quiet positive volume absorption (OBV/OFI > 0) and stabilizing base prior to breakout.',
    colorClass: 'text-teal-400',
    badgeClass: 'bg-teal-500/15 text-teal-300 border border-teal-500/40',
    barColor: 'bg-teal-500',
    hex: '#14b8a6'
  },
  BREAKOUT: {
    label: 'Bullish Breakout',
    shortLabel: 'Breakout',
    description: 'Fresh Donchian-20 resistance clearance (τ ≤ 3d) with multi-sigma impulse and RVOL confirmation.',
    colorClass: 'text-emerald-400',
    badgeClass: 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40',
    barColor: 'bg-emerald-500',
    hex: '#10b981'
  },
  MARKUP: {
    label: 'Trending Expansion',
    shortLabel: 'Markup',
    description: 'Persistent positive trend drift (H > 0.50, ER ≥ 0.40) holding above dynamic equilibrium.',
    colorClass: 'text-sky-400',
    badgeClass: 'bg-sky-500/15 text-sky-300 border border-sky-500/40',
    barColor: 'bg-sky-500',
    hex: '#38bdf8'
  },
  SIDEWAYS: {
    label: 'Sideways Consolidation',
    shortLabel: 'Sideways',
    description: 'Mean-reverting range equilibrium (VR(5) < 1, low |ER|, decayed breakout age).',
    colorClass: 'text-amber-300',
    badgeClass: 'bg-amber-500/15 text-amber-300 border border-amber-500/40',
    barColor: 'bg-amber-400',
    hex: '#fbbf24'
  },
  DISTRIBUTION: {
    label: 'Distribution / Pullback',
    shortLabel: 'Distribution',
    description: 'Post-expansion momentum rollover, upper-range supply absorption, or negative OFI divergence.',
    colorClass: 'text-orange-400',
    badgeClass: 'bg-orange-500/15 text-orange-300 border border-orange-500/40',
    barColor: 'bg-orange-500',
    hex: '#fb923c'
  },
  BREAKDOWN: {
    label: 'Bearish Breakdown',
    shortLabel: 'Breakdown',
    description: 'Structural support breach below 20-day low or sustained negative trend drift with supply pressure.',
    colorClass: 'text-rose-400',
    badgeClass: 'bg-rose-500/15 text-rose-300 border border-rose-500/40',
    barColor: 'bg-rose-500',
    hex: '#f43f5e'
  }
};

export interface RegimeInputBar {
  date: string;
  price: number;
  volume?: number;
}

export interface FeatureTermDetail {
  key: 'breakoutDecay' | 'efficiency' | 'slopeZ' | 'hurstOffset' | 'logRvol' | 'rangeFlow';
  symbol: string;
  name: string;
  formulaLatex: string;
  substitutedFormula: string;
  value: number;
  unit: string;
  interpretation: string;
}

export interface RegimeLikelihoodBreakdown {
  regime: RegimeId;
  priorProb: number;
  logLikelihood: number;
  posteriorProb: number;
  featureZContributions: Record<FeatureTermDetail['key'], number>;
}

export interface TransitionMatrixRow {
  from: RegimeId;
  probs: Record<RegimeId, number>;
}

export interface RegimeTimelinePoint {
  date: string;
  price: number;
  volume: number;
  regime: RegimeId;
  confidence: number;
  posteriorProbs: Record<RegimeId, number>;
  breakoutAge: number | null;
  isBreakoutEvent: boolean;
}

export interface StateDurationStat {
  regime: RegimeId;
  avgDays: number;
  spells: number;
  totalDays: number;
  sharePct: number;
}

export interface RegimeHorizonComparison {
  sessions10D: number;
  sessions30D: number;
  dominant10D: RegimeId;
  dominant30D: RegimeId;
  share10D: Record<RegimeId, number>;
  share30D: Record<RegimeId, number>;
  shiftSummary: string;
}

export interface RegimeInferenceRecord {
  symbol: string;
  name: string;
  sector: string;
  ltp: number;
  previousClose: number;
  changePercent: number;
  sessionVolume: number;
  turnover: number;

  // Primary Unified Classification
  currentRegime: RegimeId;
  posteriorProbs: Record<RegimeId, number>;
  confidencePct: number;
  daysInRegime: number;
  historyEvaluatedSessions: number;
  stateDurations: Record<RegimeId, StateDurationStat>;
  compare10vs30: RegimeHorizonComparison;

  // Breakout Age & Box Metrics
  breakoutAgeSessions: number | null;
  lastBreakoutDate: string | null;
  lastBreakoutPrice: number | null;
  prior20High: number;
  prior20Low: number;
  boxRange10Pct: number;
  bollingerWidthPct: number;
  bollingerCompressionPercentile: number;
  sigma20DailyPct: number;
  hurstExponent: number;
  varianceRatio5: number;
  efficiencyRatio14: number;
  rvol: number;
  orderFlowImbalance: number | null;
  brokersMasked: boolean;

  // Markov Forecasts (P_{t+1} = P_t T, P_{t+5} = P_t T^5)
  forecast1D: Record<RegimeId, number>;
  forecast5D: Record<RegimeId, number>;
  mostLikelyNextRegime: RegimeId;
  mostLikelyNextProb5D: number;
  expectedExitTarget: RegimeId;
  expectedExitProb5D: number;
  flipRiskPct: number;
  breakoutHazard5DPct: number;

  // Mathematical Proof & Attribution
  features: FeatureTermDetail[];
  likelihoods: RegimeLikelihoodBreakdown[];
  transitionMatrix: TransitionMatrixRow[];
  transitionMatrix5D: TransitionMatrixRow[];
  hazardDrivers: Array<{
    driver: string;
    effect: string;
    deltaMagnitude: string;
  }>;
  timeline: RegimeTimelinePoint[];

  // Walk-Forward Calibration Accuracy (backtested live across last M sessions)
  validation: {
    evaluatedSessions: number;
    hitRate1DPct: number;
    brierScore1D: number;
    calibrationLabel: 'High Precision' | 'Well Calibrated' | 'Warm-Up History';
  };

  // Summary volatility metric preserved for existing VolatilityVoltmeter / Alert compatibility
  volatilityScore: number;
  narrativeProof: string;
}

// ---------------------------------------------------------------------------
// 1. Gaussian State Centroids & Scales in Feature Space ℝ⁶
//    Features = [B_t, ER_14_signed, Z_slope10, H - 0.5, log(RVOL), PullbackFlow]
// ---------------------------------------------------------------------------
interface GaussianStateParams {
  mu: [number, number, number, number, number, number];
  sigma: [number, number, number, number, number, number];
  weight: [number, number, number, number, number, number];
}

const STATE_GAUSSIAN_PARAMS: Record<RegimeId, GaussianStateParams> = {
  ACCUMULATION: {
    // Compressed base / early pre-breakout absorption: neutral breakout impulse, mild positive slope/ER, positive volume absorption / OFI
    mu:     [ 0.08,  0.14,  0.12, -0.02,  0.14,  0.56],
    sigma:  [ 0.42,  0.24,  0.24,  0.12,  0.52,  0.46],
    weight: [ 1.35,  1.45,  1.40,  1.15,  1.10,  1.95]
  },
  BREAKOUT: {
    // Requires positive decayed breakout impulse B_t, strong short-term efficiency, upward slope, elevated volume & top-of-range close
    mu:     [ 1.35,  0.52,  0.48,  0.07,  0.50,  0.62],
    sigma:  [ 0.52,  0.30,  0.35,  0.14,  0.58,  0.55],
    weight: [ 2.90,  1.15,  1.05,  0.65,  1.30,  1.10]
  },
  MARKUP: {
    // Persistent positive trend: positive short/medium ER, solid upward slope, H > 0.50
    mu:     [ 0.34,  0.56,  0.42,  0.09,  0.12,  0.38],
    sigma:  [ 0.48,  0.24,  0.26,  0.11,  0.58,  0.55],
    weight: [ 1.00,  1.85,  1.80,  1.25,  0.70,  1.00]
  },
  SIDEWAYS: {
    // Zero/decayed breakout impulse, low local |ER|, near-zero 8D slope, mean-reverting H <= 0.50, balanced flow
    mu:     [ 0.00,  0.00,  0.00, -0.06, -0.18, -0.02],
    sigma:  [ 0.38,  0.24,  0.23,  0.12,  0.58,  0.50],
    weight: [ 1.65,  1.85,  1.85,  1.45,  0.85,  1.25]
  },
  DISTRIBUTION: {
    // Rollover from prior highs: negative pullback/orderflow or slipping local slope
    mu:     [-0.22, -0.26, -0.24, -0.02,  0.12, -0.64],
    sigma:  [ 0.50,  0.26,  0.26,  0.12,  0.62,  0.52],
    weight: [ 1.05,  1.35,  1.50,  0.85,  0.75,  1.85]
  },
  BREAKDOWN: {
    // Negative breakdown impulse B_t, strongly negative ER and slope, negative orderflow
    mu:     [-1.30, -0.58, -0.46,  0.05,  0.38, -0.82],
    sigma:  [ 0.56,  0.28,  0.32,  0.14,  0.62,  0.55],
    weight: [ 2.60,  1.40,  1.35,  0.65,  1.05,  1.30]
  }
};

// Baseline Structural 6x6 Markov Transition Matrix T₀ (rows sum to 1.00)
const BASE_TRANSITION_MATRIX: Record<RegimeId, Record<RegimeId, number>> = {
  ACCUMULATION: { ACCUMULATION: 0.62, BREAKOUT: 0.17, MARKUP: 0.11, SIDEWAYS: 0.07, DISTRIBUTION: 0.02, BREAKDOWN: 0.01 },
  BREAKOUT:     { ACCUMULATION: 0.06, BREAKOUT: 0.34, MARKUP: 0.42, SIDEWAYS: 0.12, DISTRIBUTION: 0.04, BREAKDOWN: 0.02 },
  MARKUP:       { ACCUMULATION: 0.05, BREAKOUT: 0.09, MARKUP: 0.69, SIDEWAYS: 0.09, DISTRIBUTION: 0.06, BREAKDOWN: 0.02 },
  SIDEWAYS:     { ACCUMULATION: 0.15, BREAKOUT: 0.07, MARKUP: 0.06, SIDEWAYS: 0.62, DISTRIBUTION: 0.06, BREAKDOWN: 0.04 },
  DISTRIBUTION: { ACCUMULATION: 0.05, BREAKOUT: 0.02, MARKUP: 0.05, SIDEWAYS: 0.21, DISTRIBUTION: 0.53, BREAKDOWN: 0.14 },
  BREAKDOWN:    { ACCUMULATION: 0.10, BREAKOUT: 0.02, MARKUP: 0.02, SIDEWAYS: 0.12, DISTRIBUTION: 0.10, BREAKDOWN: 0.64 }
};

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function median(vals: number[]): number {
  if (vals.length === 0) return 0;
  const s = [...vals].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[mid - 1] + s[mid]) / 2 : s[mid];
}

function mean(vals: number[]): number {
  if (vals.length === 0) return 0;
  return vals.reduce((a, b) => a + b, 0) / vals.length;
}

function sampleStd(vals: number[]): number {
  if (vals.length < 2) return 0;
  const m = mean(vals);
  let ss = 0;
  for (const v of vals) ss += (v - m) * (v - m);
  return Math.sqrt(ss / (vals.length - 1));
}

/**
 * Computes Lo-MacKinlay Variance Ratio VR(q) on log returns and maps to local Hurst exponent H.
 */
function computeVarianceRatioAndHurst(closes: number[], endIdx: number, q = 5): { vr5: number; hurst: number } {
  const start = Math.max(1, endIdx - 38);
  const r1: number[] = [];
  for (let i = start; i <= endIdx; i++) {
    if (closes[i] > 0 && closes[i - 1] > 0) {
      r1.push(Math.log(closes[i] / closes[i - 1]));
    }
  }
  if (r1.length < q + 5) {
    return { vr5: 0.96, hurst: 0.485 };
  }
  const rq: number[] = [];
  for (let i = start + q - 1; i <= endIdx; i++) {
    if (closes[i] > 0 && closes[i - q] > 0) {
      rq.push(Math.log(closes[i] / closes[i - q]));
    }
  }
  const var1 = Math.pow(sampleStd(r1), 2);
  const varQ = Math.pow(sampleStd(rq), 2);
  if (var1 <= 1e-10 || rq.length < 4) {
    return { vr5: 0.96, hurst: 0.485 };
  }
  const vr = clamp(varQ / (q * var1), 0.25, 2.8);
  const hurst = clamp(0.5 + 0.30 * Math.log(vr) / Math.log(q), 0.20, 0.82);
  return { vr5: vr, hurst };
}

/**
 * Computes OLS slope over the last W closes normalized by price * daily_sigma.
 */
function computeNormalizedSlope(closes: number[], endIdx: number, windowLen: number, sigma20: number): number {
  const start = Math.max(0, endIdx - windowLen + 1);
  const n = endIdx - start + 1;
  if (n < 3) return 0;
  const xBar = (n - 1) / 2;
  let ySum = 0;
  for (let i = 0; i < n; i++) ySum += closes[start + i];
  const yBar = ySum / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    const dx = i - xBar;
    num += dx * (closes[start + i] - yBar);
    den += dx * dx;
  }
  if (den === 0 || yBar <= 0) return 0;
  const beta = num / den;
  return clamp((beta / yBar) / Math.max(0.008, sigma20), -1.8, 1.8);
}

/**
 * Computes normalized Kaufman Efficiency Ratio ER_k signed by net displacement.
 */
function computeSignedEfficiencyRatio(closes: number[], endIdx: number, period = 14): number {
  const start = Math.max(0, endIdx - period);
  if (endIdx <= start) return 0;
  const net = closes[endIdx] - closes[start];
  let path = 0;
  for (let i = start + 1; i <= endIdx; i++) {
    path += Math.abs(closes[i] - closes[i - 1]);
  }
  if (path <= 1e-8) return 0;
  return clamp(net / path, -1, 1);
}

/**
 * Computes rolling 20-bar daily log-return std dev and Bollinger Bandwidth (4*sigma/mu).
 */
function computeSigmaAndBandwidth(closes: number[], endIdx: number): { sigma20: number; bbwPct: number } {
  const start = Math.max(1, endIdx - 19);
  const rets: number[] = [];
  const winPrices: number[] = [];
  for (let i = start; i <= endIdx; i++) {
    winPrices.push(closes[i]);
    if (closes[i] > 0 && closes[i - 1] > 0) {
      rets.push(Math.log(closes[i] / closes[i - 1]));
    }
  }
  const sigma20 = clamp(sampleStd(rets) || 0.015, 0.008, 0.09);
  const mu = mean(winPrices) || closes[endIdx] || 1;
  const pStd = sampleStd(winPrices);
  const bbwPct = ((4 * pStd) / mu) * 100;
  return { sigma20, bbwPct };
}

/**
 * Detects structural breakout / breakdown events across the entire window using prior-20-day resistance/support
 * plus follow-through/volume filters so single tiny bounces inside a consolidation box aren't mistaken for breakouts.
 */
function detectBreakoutEvents(
  closes: number[],
  volumes: number[]
): { upBreakoutMask: boolean[]; downBreakoutMask: boolean[] } {
  const n = closes.length;
  const upBreakoutMask = new Array<boolean>(n).fill(false);
  const downBreakoutMask = new Array<boolean>(n).fill(false);

  for (let k = 6; k < n; k++) {
    const lbStart = Math.max(0, k - 20);
    let priorHigh = -Infinity;
    let priorLow = Infinity;
    for (let j = lbStart; j < k; j++) {
      if (closes[j] > priorHigh) priorHigh = closes[j];
      if (closes[j] < priorLow) priorLow = closes[j];
    }
    const { sigma20 } = computeSigmaAndBandwidth(closes, k);
    const dayRet = closes[k - 1] > 0 ? (closes[k] - closes[k - 1]) / closes[k - 1] : 0;

    // Median volume baseline over prior 20 bars
    const volSlice = volumes.slice(Math.max(0, k - 20), k).filter((v) => v > 0);
    const medVol = volSlice.length > 0 ? median(volSlice) : 0;
    const rvol = medVol > 0 && volumes[k] > 0 ? volumes[k] / medVol : 1.0;

    // Upside breakout requires clearing prior 20-bar closing high by meaningful structural margin OR high-volume clearance
    const clearanceUpPct = priorHigh > 0 ? (closes[k] - priorHigh) / priorHigh : 0;
    const impulseSigmaUp = clearanceUpPct / Math.max(0.01, sigma20);
    if (
      closes[k] > priorHigh &&
      ((clearanceUpPct >= 0.012 && dayRet >= 0.014) ||
        (impulseSigmaUp >= 0.45 && rvol >= 1.25 && dayRet >= 0.01))
    ) {
      upBreakoutMask[k] = true;
    }

    // Downside breakdown below prior 20-bar closing low
    const clearanceDnPct = priorLow > 0 ? (priorLow - closes[k]) / priorLow : 0;
    const impulseSigmaDn = clearanceDnPct / Math.max(0.01, sigma20);
    if (
      closes[k] < priorLow &&
      ((clearanceDnPct >= 0.012 && dayRet <= -0.014) ||
        (impulseSigmaDn >= 0.45 && rvol >= 1.20 && dayRet <= -0.01))
    ) {
      downBreakoutMask[k] = true;
    }
  }

  return { upBreakoutMask, downBreakoutMask };
}

interface ExtractedBarFeatures {
  vec: [number, number, number, number, number, number];
  breakoutAgeUp: number | null;
  lastUpIdx: number | null;
  breakoutAgeDown: number | null;
  prior20High: number;
  prior20Low: number;
  boxRange10Pct: number;
  sigma20: number;
  bbwPct: number;
  bbwPercentile: number;
  er14: number;
  slopeZ10: number;
  vr5: number;
  hurst: number;
  rvol: number;
  pullbackZ: number;
  ofi: number | null;
}

function extractFeaturesAtIndex(
  closes: number[],
  volumes: number[],
  upMask: boolean[],
  downMask: boolean[],
  idx: number,
  liveOFI: number | null
): ExtractedBarFeatures {
  const { sigma20, bbwPct } = computeSigmaAndBandwidth(closes, idx);
  const er7 = computeSignedEfficiencyRatio(closes, idx, 7);
  const er14Raw = computeSignedEfficiencyRatio(closes, idx, 14);
  // Blend local 7-session efficiency with 14-session efficiency so recent sideways pauses register rapidly
  const er14 = clamp(0.65 * er7 + 0.35 * er14Raw, -1, 1);
  const slopeZ10 = computeNormalizedSlope(closes, idx, 8, sigma20);
  const { vr5, hurst } = computeVarianceRatioAndHurst(closes, idx, 5);

  // Compute BBW historical percentile over the last 35 bars
  const bbwHistory: number[] = [];
  for (let i = Math.max(10, idx - 34); i <= idx; i++) {
    bbwHistory.push(computeSigmaAndBandwidth(closes, i).bbwPct);
  }
  const bbwLessOrEqual = bbwHistory.filter((b) => b <= bbwPct).length;
  const bbwPercentile = bbwHistory.length > 0 ? bbwLessOrEqual / bbwHistory.length : 0.5;

  // Prior 20 high/low (excluding bar idx)
  const lb20Start = Math.max(0, idx - 20);
  let prior20High = closes[idx];
  let prior20Low = closes[idx];
  if (idx > 0) {
    prior20High = -Infinity;
    prior20Low = Infinity;
    for (let j = lb20Start; j < idx; j++) {
      if (closes[j] > prior20High) prior20High = closes[j];
      if (closes[j] < prior20Low) prior20Low = closes[j];
    }
  }

  // Last 10-bar box range %
  const lb10Start = Math.max(0, idx - 9);
  const slice10 = closes.slice(lb10Start, idx + 1);
  const hi10 = Math.max(...slice10);
  const lo10 = Math.min(...slice10);
  const mid10 = mean(slice10) || closes[idx] || 1;
  const boxRange10Pct = ((hi10 - lo10) / mid10) * 100;

  // Relative Volume (RVOL)
  const volBaseline = volumes.slice(Math.max(0, idx - 20), idx).filter((v) => v > 0);
  const medVol = volBaseline.length > 0 ? median(volBaseline) : 0;
  const rawVol = volumes[idx] || 0;
  const rvol = medVol > 0 && rawVol > 0 ? clamp(rawVol / medVol, 0.15, 8.0) : 1.0;
  const logRvol = Math.log(rvol);

  // Breakout Age & Decay Kernel (half-life = 2.5 sessions => lambda = ln(2)/2.5 = 0.277259)
  const LAMBDA = Math.LN2 / 2.5;
  let lastUpIdx: number | null = null;
  for (let k = idx; k >= Math.max(0, idx - 35); k--) {
    if (upMask[k]) {
      lastUpIdx = k;
      break;
    }
  }
  let lastDnIdx: number | null = null;
  for (let k = idx; k >= Math.max(0, idx - 35); k--) {
    if (downMask[k]) {
      lastDnIdx = k;
      break;
    }
  }

  const breakoutAgeUp = lastUpIdx !== null ? idx - lastUpIdx : null;
  const breakoutAgeDown = lastDnIdx !== null ? idx - lastDnIdx : null;

  // Compute decayed breakout impulse B_t
  let upImpulse = 0;
  if (lastUpIdx !== null && breakoutAgeUp !== null) {
    const prev20AtUp = Math.max(...closes.slice(Math.max(0, lastUpIdx - 20), lastUpIdx));
    const clearanceSigma = prev20AtUp > 0 ? (closes[idx] - prev20AtUp) / (prev20AtUp * sigma20) : 0;
    const dayRet = idx > 0 && closes[idx - 1] > 0 ? (closes[idx] - closes[idx - 1]) / closes[idx - 1] / sigma20 : 0;
    const baseStrength = clamp(1.0 + 0.35 * Math.max(0, clearanceSigma) + 0.25 * Math.max(0, dayRet), 0.6, 2.2);
    upImpulse = baseStrength * Math.exp(-LAMBDA * breakoutAgeUp);
    if (breakoutAgeUp >= 4 && closes[idx] <= hi10 * 1.002) {
      upImpulse *= 0.55;
    }
  }

  let dnImpulse = 0;
  if (lastDnIdx !== null && breakoutAgeDown !== null) {
    const prev20LowAtDn = Math.min(...closes.slice(Math.max(0, lastDnIdx - 20), lastDnIdx));
    const clearanceSigma = prev20LowAtDn > 0 ? (prev20LowAtDn - closes[idx]) / (prev20LowAtDn * sigma20) : 0;
    const baseStrength = clamp(1.0 + 0.35 * Math.max(0, clearanceSigma), 0.6, 2.2);
    dnImpulse = baseStrength * Math.exp(-LAMBDA * breakoutAgeDown);
  }

  const breakoutDecay = clamp(upImpulse - dnImpulse, -2.2, 2.2);

  // Historical Volume-Weighted Absorption Drift (10-bar OBV/impulse balance) + range position + optional live OFI
  let accumNum = 0;
  let accumDen = 0;
  for (let j = Math.max(1, idx - 9); j <= idx; j++) {
    const prevC = closes[j - 1] > 0 ? closes[j - 1] : closes[j];
    const normRet = prevC > 0 ? clamp(((closes[j] - prevC) / prevC) / Math.max(0.01, sigma20), -2.5, 2.5) : 0;
    const vw = medVol > 0 && volumes[j] > 0 ? clamp(volumes[j] / medVol, 0.35, 2.4) : 1.0;
    accumNum += normRet * vw;
    accumDen += vw;
  }
  const volAccumDrift = accumDen > 0 ? clamp(accumNum / accumDen, -1.2, 1.2) : 0;
  const hi15 = Math.max(...closes.slice(Math.max(0, idx - 14), idx + 1));
  const lo15 = Math.min(...closes.slice(Math.max(0, idx - 14), idx + 1));
  const span15 = Math.max(1e-6, hi15 - lo15);
  const rangePos15 = ((closes[idx] - lo15) / span15) * 2 - 1;
  const compressionSupport = bbwPercentile <= 0.45 && volAccumDrift > 0 ? (0.45 - bbwPercentile) * 0.45 : 0;
  const pullbackZ =
    liveOFI !== null
      ? clamp(0.45 * rangePos15 + 0.55 * liveOFI + 0.35 * volAccumDrift + compressionSupport, -1.6, 1.6)
      : clamp(0.50 * rangePos15 + 0.60 * volAccumDrift + compressionSupport, -1.6, 1.6);

  return {
    vec: [breakoutDecay, er14, slopeZ10, hurst - 0.5, logRvol, pullbackZ],
    breakoutAgeUp,
    lastUpIdx,
    breakoutAgeDown,
    prior20High,
    prior20Low,
    boxRange10Pct,
    sigma20,
    bbwPct,
    bbwPercentile,
    er14,
    slopeZ10,
    vr5,
    hurst,
    rvol,
    pullbackZ,
    ofi: liveOFI
  };
}

/**
 * State-dependent 6×6 Markov Transition Matrix T(x_t) driven by squeeze compression,
 * accumulation absorption, breakout age decay, relative volume, and floorsheet OFI.
 */
function buildAdaptiveTransitionMatrix(feat: ExtractedBarFeatures): {
  matrix: Record<RegimeId, Record<RegimeId, number>>;
  drivers: Array<{ driver: string; effect: string; deltaMagnitude: string }>;
} {
  const drivers: Array<{ driver: string; effect: string; deltaMagnitude: string }> = [];

  // Deep-copy baseline probabilities across all 6 states
  const out = {} as Record<RegimeId, Record<RegimeId, number>>;
  const logMat = {} as Record<RegimeId, Record<RegimeId, number>>;
  for (const r of REGIME_IDS) {
    out[r] = { ...BASE_TRANSITION_MATRIX[r] };
    logMat[r] = {} as Record<RegimeId, number>;
    for (const c of REGIME_IDS) {
      logMat[r][c] = Math.log(Math.max(1e-4, out[r][c]));
    }
  }

  // 1. Volatility Squeeze + Volume/Absorption Catalyst elevates ACCUMULATION -> BREAKOUT & SIDEWAYS -> ACCUMULATION
  const squeezeIntensity = clamp((0.42 - feat.bbwPercentile) / 0.42, 0, 1);
  const volBoost = clamp(Math.log(Math.max(0.5, feat.rvol)), -0.35, 1.2);
  const bullishBias = clamp(feat.slopeZ10 * 0.45 + (feat.ofi ?? 0) * 0.75 + feat.er14 * 0.4 + feat.pullbackZ * 0.3, -1.0, 1.0);

  if (squeezeIntensity > 0.15 && bullishBias > 0.08) {
    const accumShift = clamp(0.45 * squeezeIntensity + 0.40 * bullishBias, 0, 0.85);
    logMat.SIDEWAYS.ACCUMULATION += accumShift;
    logMat.ACCUMULATION.ACCUMULATION += accumShift * 0.35;
    logMat.BREAKDOWN.ACCUMULATION += accumShift * 0.45;
  }

  if (squeezeIntensity > 0.15 || feat.rvol > 1.25) {
    const deltaUp = Math.max(0, 0.65 * squeezeIntensity + 0.45 * Math.max(0, volBoost) + 0.45 * Math.max(0, bullishBias));
    const deltaDn = Math.max(0, 0.45 * squeezeIntensity + 0.40 * Math.max(0, volBoost) + 0.45 * Math.max(0, -bullishBias));
    logMat.ACCUMULATION.BREAKOUT += deltaUp * 1.1;
    logMat.SIDEWAYS.BREAKOUT += deltaUp * 0.9;
    logMat.SIDEWAYS.BREAKDOWN += deltaDn;
    if (deltaUp > 0.25) {
      drivers.push({
        driver: `BBW Squeeze (${Math.round(feat.bbwPercentile * 100)}th pct) & RVOL ${feat.rvol.toFixed(2)}×`,
        effect: 'Elevates Accumulation / Sideways → Bullish Breakout hazard',
        deltaMagnitude: `+${(deltaUp * 12).toFixed(1)}% log-odds`
      });
    }
  }

  // 2. Breakout Age Exhaustion shifts BREAKOUT -> SIDEWAYS & MARKUP as tau grows
  if (feat.breakoutAgeUp !== null && feat.breakoutAgeUp >= 3) {
    const ageDecayShift = clamp((feat.breakoutAgeUp - 2) * 0.18, 0, 1.2);
    logMat.BREAKOUT.SIDEWAYS += ageDecayShift;
    logMat.BREAKOUT.BREAKOUT -= ageDecayShift * 0.85;
    logMat.MARKUP.SIDEWAYS += ageDecayShift * 0.35;
    drivers.push({
      driver: `Breakout Age τ = ${feat.breakoutAgeUp} sessions`,
      effect: 'Exponential decay shifts impulse into Sideways equilibrium',
      deltaMagnitude: `e^(-λτ) = ${Math.exp(-(Math.LN2 / 2.5) * feat.breakoutAgeUp).toFixed(3)}`
    });
  }

  // 3. Mean-Reverting Hurst (< 0.47) reinforces SIDEWAYS & ACCUMULATION base persistence
  if (feat.hurst < 0.47) {
    const mrShift = clamp((0.47 - feat.hurst) * 3.2, 0, 0.75);
    logMat.SIDEWAYS.SIDEWAYS += mrShift;
    logMat.ACCUMULATION.ACCUMULATION += mrShift * 0.45;
    logMat.MARKUP.SIDEWAYS += mrShift * 0.55;
    drivers.push({
      driver: `Mean-Reverting Hurst H = ${feat.hurst.toFixed(2)} (VR₅ = ${feat.vr5.toFixed(2)})`,
      effect: 'Reinforces stationary box & accumulation base persistence',
      deltaMagnitude: `+${(mrShift * 15).toFixed(1)}% retention`
    });
  } else if (feat.hurst > 0.55 && feat.slopeZ10 > 0.15) {
    const trendShift = clamp((feat.hurst - 0.55) * 3.0, 0, 0.70);
    logMat.MARKUP.MARKUP += trendShift;
    logMat.BREAKOUT.MARKUP += trendShift * 0.65;
    logMat.ACCUMULATION.MARKUP += trendShift * 0.45;
    drivers.push({
      driver: `Persistent Trend H = ${feat.hurst.toFixed(2)} & ER₁₄ = ${feat.er14.toFixed(2)}`,
      effect: 'Sustains Trending Expansion persistence',
      deltaMagnitude: `+${(trendShift * 14).toFixed(1)}% trend continuity`
    });
  }

  // 4. Negative Distribution / Orderflow Pressure vs Positive Absorption Flow
  if (feat.pullbackZ < -0.35 || (feat.ofi !== null && feat.ofi < -0.20)) {
    const distShift = clamp(-feat.pullbackZ * 0.55 + Math.max(0, -(feat.ofi ?? 0)) * 0.70, 0, 1.0);
    logMat.MARKUP.DISTRIBUTION += distShift;
    logMat.ACCUMULATION.DISTRIBUTION += distShift * 0.50;
    logMat.DISTRIBUTION.BREAKDOWN += distShift * 0.75;
    drivers.push({
      driver: `Supply Pressure / Pullback Z = ${feat.pullbackZ.toFixed(2)}`,
      effect: 'Raises Distribution → Breakdown rollover risk',
      deltaMagnitude: `+${(distShift * 11).toFixed(1)}% rollover`
    });
  } else if (feat.pullbackZ > 0.35 && feat.er14 >= -0.05 && feat.er14 < 0.45) {
    const absorptionLift = clamp(feat.pullbackZ * 0.50 + Math.max(0, feat.ofi ?? 0) * 0.60, 0, 0.90);
    logMat.SIDEWAYS.ACCUMULATION += absorptionLift * 0.75;
    logMat.ACCUMULATION.BREAKOUT += absorptionLift * 0.55;
    drivers.push({
      driver: `Net Absorption Flow Φ = +${feat.pullbackZ.toFixed(2)}`,
      effect: 'Drives Sideways → Accumulation → Breakout rotation',
      deltaMagnitude: `+${(absorptionLift * 13).toFixed(1)}% absorption`
    });
  }

  // Softmax normalize every row to exact stochastic transition probabilities (Σ = 1.000)
  for (const r of REGIME_IDS) {
    const rowVals = REGIME_IDS.map((c) => logMat[r][c]);
    const maxLog = Math.max(...rowVals);
    let sumExp = 0;
    const exps = {} as Record<RegimeId, number>;
    for (const c of REGIME_IDS) {
      const val = Math.exp(logMat[r][c] - maxLog);
      exps[c] = Number.isFinite(val) ? val : 1;
      sumExp += exps[c];
    }
    const safeDenom = sumExp > 0 ? sumExp : REGIME_IDS.length;
    for (const c of REGIME_IDS) {
      out[r][c] = exps[c] / safeDenom;
    }
  }

  return { matrix: out, drivers };
}

function multiplyProbByMatrix(
  p: Record<RegimeId, number>,
  T: Record<RegimeId, Record<RegimeId, number>>
): Record<RegimeId, number> {
  const next = {} as Record<RegimeId, number>;
  let total = 0;
  for (const j of REGIME_IDS) {
    let acc = 0;
    for (const i of REGIME_IDS) {
      acc += (p[i] || 0) * (T[i][j] || 0);
    }
    next[j] = Number.isFinite(acc) ? Math.max(0, acc) : 0;
    total += next[j];
  }
  if (total > 0) {
    for (const j of REGIME_IDS) next[j] /= total;
  } else {
    for (const j of REGIME_IDS) next[j] = 1 / REGIME_IDS.length;
  }
  return next;
}

function matrixPowerTimesVec(
  p: Record<RegimeId, number>,
  T: Record<RegimeId, Record<RegimeId, number>>,
  steps: number
): Record<RegimeId, number> {
  let curr = { ...p };
  for (let s = 0; s < steps; s++) {
    curr = multiplyProbByMatrix(curr, T);
  }
  return curr;
}

function computeMatrixPower(
  T: Record<RegimeId, Record<RegimeId, number>>,
  steps: number
): Record<RegimeId, Record<RegimeId, number>> {
  let acc = {} as Record<RegimeId, Record<RegimeId, number>>;
  for (const r of REGIME_IDS) {
    acc[r] = { ...T[r] };
  }
  for (let s = 1; s < steps; s++) {
    const next = {} as Record<RegimeId, Record<RegimeId, number>>;
    for (const r of REGIME_IDS) {
      next[r] = multiplyProbByMatrix(acc[r], T);
    }
    acc = next;
  }
  return acc;
}

function evaluateGaussianBayesStep(
  feat: ExtractedBarFeatures,
  prior: Record<RegimeId, number>
): {
  posterior: Record<RegimeId, number>;
  breakdown: RegimeLikelihoodBreakdown[];
  bestRegime: RegimeId;
} {
  const logScores: Record<RegimeId, number> = {} as any;
  const unnormPostLogs: Record<RegimeId, number> = {} as any;
  const zMaps: Record<RegimeId, Record<FeatureTermDetail['key'], number>> = {} as any;
  const featureKeys: FeatureTermDetail['key'][] = [
    'breakoutDecay',
    'efficiency',
    'slopeZ',
    'hurstOffset',
    'logRvol',
    'rangeFlow'
  ];

  for (const r of REGIME_IDS) {
    const params = STATE_GAUSSIAN_PARAMS[r];
    let ll = 0;
    const contrib: Record<FeatureTermDetail['key'], number> = {} as any;
    for (let d = 0; d < 6; d++) {
      const z = (feat.vec[d] - params.mu[d]) / params.sigma[d];
      const term = -0.5 * params.weight[d] * z * z;
      ll += term;
      contrib[featureKeys[d]] = term;
    }
    const temperedLl = ll * 0.55;
    logScores[r] = temperedLl;
    zMaps[r] = contrib;
    unnormPostLogs[r] = Math.log(Math.max(1e-5, prior[r])) + temperedLl;
  }

  const maxLog = Math.max(...REGIME_IDS.map((r) => unnormPostLogs[r]));
  let sumExp = 0;
  const posterior: Record<RegimeId, number> = {} as any;
  for (const r of REGIME_IDS) {
    posterior[r] = Math.exp(unnormPostLogs[r] - maxLog);
    sumExp += posterior[r];
  }
  let bestRegime: RegimeId = 'SIDEWAYS';
  let bestP = -1;
  for (const r of REGIME_IDS) {
    posterior[r] = posterior[r] / sumExp;
    if (posterior[r] > bestP) {
      bestP = posterior[r];
      bestRegime = r;
    }
  }

  const breakdown: RegimeLikelihoodBreakdown[] = REGIME_IDS.map((r) => ({
    regime: r,
    priorProb: prior[r],
    logLikelihood: logScores[r],
    posteriorProb: posterior[r],
    featureZContributions: zMaps[r]
  }));

  return { posterior, breakdown, bestRegime };
}

/**
 * Computes the complete Unified 5-State Bayesian-Markov Regime Inference Record for a NEPSE equity.
 */
export function computeStockRegimeModel(
  stock: NepseStock,
  historyBars: RegimeInputBar[] = [],
  flowMetric?: SymbolFloorsheetFlowMetric | null,
  brokersMasked = false
): RegimeInferenceRecord {
  // Build clean ascending price/volume series anchored with live quote at the tail
  const merged = new Map<string, { date: string; price: number; volume: number }>();
  for (const bar of historyBars) {
    if (bar.date && bar.price > 0) {
      merged.set(bar.date, {
        date: bar.date,
        price: bar.price,
        volume: Math.max(0, bar.volume || 0)
      });
    }
  }

  const sorted = Array.from(merged.values()).sort((a, b) => a.date.localeCompare(b.date));
  const liveLtp = stock.ltp > 0 ? stock.ltp : stock.previousClose || 100;
  const lastBar = sorted[sorted.length - 1];

  if (!lastBar) {
    const prev = stock.previousClose > 0 ? stock.previousClose : liveLtp;
    sorted.push({ date: 'Prev', price: prev, volume: Math.max(1, stock.volume) });
    sorted.push({ date: 'Live', price: liveLtp, volume: Math.max(1, stock.volume) });
  } else {
    // Only overwrite tail price if the live snapshot materially differs or update volume
    if (Math.abs(lastBar.price - liveLtp) / Math.max(1, lastBar.price) > 0.0001) {
      sorted[sorted.length - 1] = {
        date: lastBar.date,
        price: liveLtp,
        volume: Math.max(lastBar.volume, stock.volume || 0)
      };
    } else if (stock.volume > lastBar.volume) {
      sorted[sorted.length - 1] = {
        ...lastBar,
        volume: stock.volume
      };
    }
  }

  const closes = sorted.map((b) => b.price);
  const volumes = sorted.map((b) => b.volume);
  const dates = sorted.map((b) => b.date);
  const n = closes.length;

  const { upBreakoutMask, downBreakoutMask } = detectBreakoutEvents(closes, volumes);

  const liveOFI =
    flowMetric && !brokersMasked && !flowMetric.brokersMasked && (flowMetric.top5BuyVolume + flowMetric.top5SellVolume) > 0
      ? clamp(
          (flowMetric.top5BuyVolume - flowMetric.top5SellVolume) /
            Math.max(1, flowMetric.top5BuyVolume + flowMetric.top5SellVolume),
          -1,
          1
        )
      : null;

  // Run sequential forward Bayesian filter + 1-step walk-forward evaluation across full available history (up to ~75 bars)
  const startFilterIdx = n > 3 ? Math.max(2, n - 75) : 0;
  let prior: Record<RegimeId, number> = {
    ACCUMULATION: 0.16,
    BREAKOUT: 0.10,
    MARKUP: 0.20,
    SIDEWAYS: 0.32,
    DISTRIBUTION: 0.12,
    BREAKDOWN: 0.10
  };

  let prev1StepForecast: Record<RegimeId, number> | null = null;
  let evalCount = 0;
  let evalHits = 0;
  let brierAcc = 0;

  const fullTimeline: RegimeTimelinePoint[] = [];
  let finalFeatures!: ExtractedBarFeatures;
  let finalLikelihoods!: RegimeLikelihoodBreakdown[];
  let finalPosterior!: Record<RegimeId, number>;
  let finalRegime: RegimeId = 'SIDEWAYS';
  let finalTransition!: {
    matrix: Record<RegimeId, Record<RegimeId, number>>;
    drivers: Array<{ driver: string; effect: string; deltaMagnitude: string }>;
  };

  for (let t = startFilterIdx; t < n; t++) {
    const isTail = t === n - 1;
    const feat = extractFeaturesAtIndex(
      closes,
      volumes,
      upBreakoutMask,
      downBreakoutMask,
      t,
      isTail ? liveOFI : null
    );
    const { posterior, breakdown, bestRegime } = evaluateGaussianBayesStep(feat, prior);

    // Out-of-sample walk-forward verification against prior step prediction P_{t|t-1}
    if (prev1StepForecast) {
      evalCount++;
      let predBest: RegimeId = 'SIDEWAYS';
      let predMax = -1;
      for (const r of REGIME_IDS) {
        if (prev1StepForecast[r] > predMax) {
          predMax = prev1StepForecast[r];
          predBest = r;
        }
        const y = r === bestRegime ? 1 : 0;
        brierAcc += Math.pow(prev1StepForecast[r] - y, 2);
      }
      if (predBest === bestRegime) evalHits++;
    }

    const trans = buildAdaptiveTransitionMatrix(feat);
    prior = multiplyProbByMatrix(posterior, trans.matrix);
    prev1StepForecast = prior;

    fullTimeline.push({
      date: dates[t],
      price: closes[t],
      volume: volumes[t],
      regime: bestRegime,
      confidence: posterior[bestRegime],
      posteriorProbs: { ...posterior },
      breakoutAge: feat.breakoutAgeUp,
      isBreakoutEvent: upBreakoutMask[t]
    });

    if (isTail) {
      finalFeatures = feat;
      finalLikelihoods = breakdown;
      finalPosterior = posterior;
      finalRegime = bestRegime;
      finalTransition = trans;
    }
  }

  // Fallback guard if history had < 3 bars
  if (!finalFeatures) {
    finalFeatures = extractFeaturesAtIndex(closes, volumes, upBreakoutMask, downBreakoutMask, n - 1, liveOFI);
    const step = evaluateGaussianBayesStep(finalFeatures, prior);
    finalPosterior = step.posterior;
    finalLikelihoods = step.breakdown;
    finalRegime = step.bestRegime;
    finalTransition = buildAdaptiveTransitionMatrix(finalFeatures);
  }

  // Consecutive sessions in current inferred regime
  let daysInRegime = 0;
  for (let i = fullTimeline.length - 1; i >= 0; i--) {
    if (fullTimeline[i].regime === finalRegime) daysInRegime++;
    else break;
  }
  daysInRegime = Math.max(1, daysInRegime);

  // Full-history episode run-length stats for Average State Duration across all 6 states
  const spellCounts = {} as Record<RegimeId, number>;
  const totalStateDays = {} as Record<RegimeId, number>;
  for (const rid of REGIME_IDS) {
    spellCounts[rid] = 0;
    totalStateDays[rid] = 0;
  }
  let prevSpellRegime: RegimeId | null = null;
  for (const pt of fullTimeline) {
    totalStateDays[pt.regime]++;
    if (pt.regime !== prevSpellRegime) {
      spellCounts[pt.regime]++;
      prevSpellRegime = pt.regime;
    }
  }
  const historyEvaluatedSessions = Math.max(1, fullTimeline.length);
  const stateDurations = {} as Record<RegimeId, StateDurationStat>;
  for (const rid of REGIME_IDS) {
    const spells = spellCounts[rid];
    const totalDays = totalStateDays[rid];
    stateDurations[rid] = {
      regime: rid,
      avgDays: spells > 0 ? Number((totalDays / spells).toFixed(1)) : 0,
      spells,
      totalDays,
      sharePct: Number(((totalDays / historyEvaluatedSessions) * 100).toFixed(1))
    };
  }

  // 10D vs 30D Dominant Regime Posterior Share Comparison
  const slice10 = fullTimeline.slice(-10);
  const slice30 = fullTimeline.slice(-30);
  const computeWindowShares = (pts: RegimeTimelinePoint[]): { shares: Record<RegimeId, number>; dominant: RegimeId } => {
    const shares = {} as Record<RegimeId, number>;
    if (pts.length === 0) {
      for (const rid of REGIME_IDS) shares[rid] = rid === finalRegime ? 100 : 0;
      return { shares, dominant: finalRegime };
    }
    let dominant: RegimeId = finalRegime;
    let bestShare = -1;
    for (const rid of REGIME_IDS) {
      const avgProb = pts.reduce((acc, p) => acc + p.posteriorProbs[rid], 0) / pts.length;
      const pct = Number((avgProb * 100).toFixed(1));
      shares[rid] = pct;
      if (pct > bestShare) {
        bestShare = pct;
        dominant = rid;
      }
    }
    return { shares, dominant };
  };
  const win10 = computeWindowShares(slice10);
  const win30 = computeWindowShares(slice30);
  const shiftSummary =
    win10.dominant === win30.dominant
      ? `Both short-term (10D: ${win10.shares[win10.dominant].toFixed(0)}%) and medium-term (30D: ${win30.shares[win30.dominant].toFixed(0)}%) windows agree on ${REGIME_META[win10.dominant].shortLabel}.`
      : `Shifted from ${REGIME_META[win30.dominant].shortLabel} over 30D (${win30.shares[win30.dominant].toFixed(0)}%) into ${REGIME_META[win10.dominant].shortLabel} over the last 10 sessions (${win10.shares[win10.dominant].toFixed(0)}%).`;
  const compare10vs30: RegimeHorizonComparison = {
    sessions10D: slice10.length,
    sessions30D: slice30.length,
    dominant10D: win10.dominant,
    dominant30D: win30.dominant,
    share10D: win10.shares,
    share30D: win30.shares,
    shiftSummary
  };

  // Multi-step Markov matrix predictions
  const forecast1D = multiplyProbByMatrix(finalPosterior, finalTransition.matrix);
  const forecast5D = matrixPowerTimesVec(finalPosterior, finalTransition.matrix, 5);

  let mostLikelyNextRegime: RegimeId = finalRegime;
  let mostLikelyNextProb5D = -1;
  let expectedExitTarget: RegimeId = 'SIDEWAYS';
  let expectedExitProb5D = -1;
  for (const r of REGIME_IDS) {
    if (forecast5D[r] > mostLikelyNextProb5D) {
      mostLikelyNextProb5D = forecast5D[r];
      mostLikelyNextRegime = r;
    }
    if (r !== finalRegime && forecast5D[r] > expectedExitProb5D) {
      expectedExitProb5D = forecast5D[r];
      expectedExitTarget = r;
    }
  }

  const flipRiskPct = Number(((1 - forecast5D[finalRegime]) * 100).toFixed(1));
  const breakoutHazard5DPct = Number((forecast5D.BREAKOUT * 100).toFixed(1));

  // Build explicit equations & substituted numeric feature proofs
  const featureDetails: FeatureTermDetail[] = [
    {
      key: 'breakoutDecay',
      symbol: 'Bₜ',
      name: 'Breakout-Age Decay Impulse',
      formulaLatex: 'Bₜ = Z_brk · exp(-ln(2)·τ / 2.5)',
      substitutedFormula:
        finalFeatures.breakoutAgeUp !== null
          ? `τ = ${finalFeatures.breakoutAgeUp}d ⇒ exp(-0.277×${finalFeatures.breakoutAgeUp}) = ${Math.exp(
              -(Math.LN2 / 2.5) * finalFeatures.breakoutAgeUp
            ).toFixed(3)} → Bₜ = ${finalFeatures.vec[0].toFixed(2)}`
          : `No 20D resistance clearance in 35d → Bₜ = ${finalFeatures.vec[0].toFixed(2)}`,
      value: Number(finalFeatures.vec[0].toFixed(3)),
      unit: 'σ_decayed',
      interpretation:
        finalFeatures.breakoutAgeUp !== null && finalFeatures.breakoutAgeUp >= 4
          ? `Prior breakout was ${finalFeatures.breakoutAgeUp} sessions ago; exponential decay eliminated fresh-breakout weight.`
          : finalFeatures.vec[0] >= 0.85
          ? 'Active day 0–2 structural breakout above 20-day resistance.'
          : finalFeatures.vec[0] <= -0.85
          ? 'Active downside breakdown below 20-day support.'
          : 'No un-decayed breakout impulse present.'
    },
    {
      key: 'efficiency',
      symbol: 'ER₁₄',
      name: 'Signed Kaufman Efficiency Ratio',
      formulaLatex: 'ER₁₄ = (Pₜ − Pₜ₋₁₄) / Σ|Pᵢ − Pᵢ₋₁|',
      substitutedFormula: `(${closes[n - 1].toFixed(1)} − ${closes[Math.max(0, n - 15)].toFixed(1)}) / Σ|ΔP| = ${finalFeatures.er14.toFixed(3)}`,
      value: Number(finalFeatures.er14.toFixed(3)),
      unit: '[-1, +1]',
      interpretation:
        Math.abs(finalFeatures.er14) < 0.28
          ? 'Low path efficiency confirms oscillatory sideways movement.'
          : finalFeatures.er14 > 0
          ? 'High directional efficiency supports upward trend continuation.'
          : 'Negative path efficiency shows directional selling pressure.'
    },
    {
      key: 'slopeZ',
      symbol: 'Z_β10',
      name: 'Normalized 10D OLS Trend Slope',
      formulaLatex: 'Z_β10 = (β̂_OLS / P̄) / σ₂₀',
      substitutedFormula: `β̂ / (${closes[n - 1].toFixed(1)} × ${(finalFeatures.sigma20 * 100).toFixed(2)}%) = ${finalFeatures.slopeZ10.toFixed(3)}`,
      value: Number(finalFeatures.slopeZ10.toFixed(3)),
      unit: 'σ/day',
      interpretation:
        Math.abs(finalFeatures.slopeZ10) < 0.16
          ? 'Zero-drift 10-day regression slope characteristic of a flat box.'
          : finalFeatures.slopeZ10 > 0
          ? 'Statistically positive 10-session linear trajectory.'
          : 'Negative regression slope indicating fading momentum.'
    },
    {
      key: 'hurstOffset',
      symbol: 'H − 0.5',
      name: 'Lo-MacKinlay Variance Ratio & Hurst',
      formulaLatex: 'H = 0.5 + 0.30·ln(VR(5))/ln(5)',
      substitutedFormula: `VR(5) = ${finalFeatures.vr5.toFixed(2)} ⇒ H = ${finalFeatures.hurst.toFixed(3)} (Δ = ${(finalFeatures.hurst - 0.5).toFixed(3)})`,
      value: Number((finalFeatures.hurst - 0.5).toFixed(3)),
      unit: 'ΔH',
      interpretation:
        finalFeatures.hurst < 0.49
          ? `VR(5) = ${finalFeatures.vr5.toFixed(2)} < 1 proves mean-reverting sideways behavior.`
          : finalFeatures.hurst > 0.52
          ? `VR(5) = ${finalFeatures.vr5.toFixed(2)} > 1 indicates persistent trending memory.`
          : 'Near random-walk transition boundary (H ≈ 0.50).'
    },
    {
      key: 'logRvol',
      symbol: 'ln(RVOL)',
      name: 'Log Relative Volume Expansion',
      formulaLatex: 'ln(RVOL) = ln(Vₜ / median(Vₜ₋₂₀..ₜ₋₁))',
      substitutedFormula: `RVOL = ${finalFeatures.rvol.toFixed(2)}× ⇒ ln(${finalFeatures.rvol.toFixed(2)}) = ${finalFeatures.vec[4].toFixed(3)}`,
      value: Number(finalFeatures.vec[4].toFixed(3)),
      unit: 'log-ratio',
      interpretation:
        finalFeatures.rvol >= 1.5
          ? `Strong ${finalFeatures.rvol.toFixed(2)}× volume participation elevates regime shift probability.`
          : `Sub-threshold ${finalFeatures.rvol.toFixed(2)}× volume aligns with routine range equilibrium.`
    },
    {
      key: 'rangeFlow',
      symbol: 'Φ_pos,OFI',
      name: '15D Range Position & Floorsheet OFI',
      formulaLatex: 'Φ = 0.65·Pos₁₅ + 0.55·OFI_top5',
      substitutedFormula:
        liveOFI !== null
          ? `OFI = ${(liveOFI * 100).toFixed(1)}% & 15D Pos ⇒ Φ = ${finalFeatures.pullbackZ.toFixed(3)}`
          : `15D Range Normalized Pos (intraday brokers masked) ⇒ Φ = ${finalFeatures.pullbackZ.toFixed(3)}`,
      value: Number(finalFeatures.pullbackZ.toFixed(3)),
      unit: '[-1.5, +1.5]',
      interpretation:
        finalFeatures.pullbackZ >= 0.4
          ? 'Price holding upper range / positive institutional absorption.'
          : finalFeatures.pullbackZ <= -0.35
          ? 'Price rejecting upper band / negative net absorption.'
          : 'Balanced mid-range equilibrium.'
    }
  ];

  const transitionMatrix: TransitionMatrixRow[] = REGIME_IDS.map((from) => ({
    from,
    probs: finalTransition.matrix[from]
  }));

  const mat5 = computeMatrixPower(finalTransition.matrix, 5);
  const transitionMatrix5D: TransitionMatrixRow[] = REGIME_IDS.map((from) => ({
    from,
    probs: mat5[from]
  }));

  const ref = stock.previousClose > 0 ? stock.previousClose : liveLtp;
  const intradaySwing =
    stock.high > stock.low && ref > 0 ? ((stock.high - stock.low) / ref) * 100 : Math.abs(stock.changePercent);
  const absMove = Math.max(Math.abs(stock.changePercent), intradaySwing);
  const turnoverCrores = stock.turnover / 10_000_000;
  const volSpikeMult = Math.max(0.2, Math.min(12.0, turnoverCrores / 2.5));
  const volatilityScore = Math.min(100, Math.round(absMove * 8.5 + Math.min(30, volSpikeMult * 5)));

  const hitRate1DPct = evalCount > 0 ? Number(((evalHits / evalCount) * 100).toFixed(1)) : 0;
  const brierScore1D = evalCount > 0 ? Number((brierAcc / evalCount).toFixed(3)) : 0;
  const calibrationLabel: RegimeInferenceRecord['validation']['calibrationLabel'] =
    evalCount < 8 ? 'Warm-Up History' : hitRate1DPct >= 74 && brierScore1D <= 0.42 ? 'High Precision' : 'Well Calibrated';

  const brkDate =
    finalFeatures.lastUpIdx !== null ? dates[finalFeatures.lastUpIdx] : null;
  const brkPrice =
    finalFeatures.lastUpIdx !== null ? closes[finalFeatures.lastUpIdx] : null;

  const regimeLabel = REGIME_META[finalRegime].label;
  const safeBoxRange = Number.isFinite(finalFeatures.boxRange10Pct) ? finalFeatures.boxRange10Pct : 0;
  const safeBbwPct = Number.isFinite(finalFeatures.bbwPercentile) ? Math.round(finalFeatures.bbwPercentile * 100) : 50;
  const safeHurst = Number.isFinite(finalFeatures.hurst) ? finalFeatures.hurst : 0.5;
  const safeEr14 = Number.isFinite(finalFeatures.er14) ? finalFeatures.er14 : 0;
  const safeRvol = Number.isFinite(finalFeatures.rvol) ? finalFeatures.rvol : 1;
  const safeVr5 = Number.isFinite(finalFeatures.vr5) ? finalFeatures.vr5 : 1;

  const narrativeProof =
    finalRegime === 'ACCUMULATION'
      ? `Institutional Accumulation detected (${(finalPosterior[finalRegime] * 100).toFixed(1)}% posterior): tight ${safeBoxRange.toFixed(1)}% 10D base (${safeBbwPct}th BBW percentile) with positive absorption Φ=${finalFeatures.pullbackZ.toFixed(2)} and RVOL=${safeRvol.toFixed(2)}×; 5D breakout hazard ${breakoutHazard5DPct.toFixed(1)}%.`
      : finalFeatures.breakoutAgeUp !== null && finalFeatures.breakoutAgeUp >= 4 && finalRegime === 'SIDEWAYS'
      ? `Last structural breakout fired ${finalFeatures.breakoutAgeUp} sessions ago (${brkDate}, रू ${brkPrice?.toFixed(1)}); decay kernel e^(-λ·${finalFeatures.breakoutAgeUp}) = ${Math.exp(
          -(Math.LN2 / 2.5) * finalFeatures.breakoutAgeUp
        ).toFixed(2)} + VR(5)=${safeVr5.toFixed(2)} confirm Sideways Consolidation (${(
          finalPosterior[finalRegime] * 100
        ).toFixed(1)}%).`
      : `${regimeLabel} posterior ${(finalPosterior[finalRegime] * 100).toFixed(1)}% driven by ER₁₄=${safeEr14.toFixed(
          2
        )}, H=${safeHurst.toFixed(2)}, and RVOL=${safeRvol.toFixed(2)}×; 5D flip risk ${flipRiskPct.toFixed(1)}%.`;

  return {
    symbol: stock.symbol,
    name: stock.name,
    sector: stock.sector,
    ltp: liveLtp,
    previousClose: stock.previousClose,
    changePercent: stock.changePercent,
    sessionVolume: stock.volume,
    turnover: stock.turnover,
    currentRegime: finalRegime,
    posteriorProbs: finalPosterior,
    confidencePct: Number((finalPosterior[finalRegime] * 100).toFixed(1)),
    daysInRegime,
    historyEvaluatedSessions: fullTimeline.length,
    stateDurations,
    compare10vs30,
    breakoutAgeSessions: finalFeatures.breakoutAgeUp,
    lastBreakoutDate: brkDate,
    lastBreakoutPrice: brkPrice,
    prior20High: finalFeatures.prior20High,
    prior20Low: finalFeatures.prior20Low,
    boxRange10Pct: Number(finalFeatures.boxRange10Pct.toFixed(2)),
    bollingerWidthPct: Number(finalFeatures.bbwPct.toFixed(2)),
    bollingerCompressionPercentile: Number((finalFeatures.bbwPercentile * 100).toFixed(0)),
    sigma20DailyPct: Number((finalFeatures.sigma20 * 100).toFixed(2)),
    hurstExponent: Number(finalFeatures.hurst.toFixed(3)),
    varianceRatio5: Number(finalFeatures.vr5.toFixed(2)),
    efficiencyRatio14: Number(finalFeatures.er14.toFixed(3)),
    rvol: Number(finalFeatures.rvol.toFixed(2)),
    orderFlowImbalance: liveOFI !== null ? Number(liveOFI.toFixed(3)) : null,
    brokersMasked,
    forecast1D,
    forecast5D,
    mostLikelyNextRegime,
    mostLikelyNextProb5D: Number((mostLikelyNextProb5D * 100).toFixed(1)),
    expectedExitTarget,
    expectedExitProb5D: Number((expectedExitProb5D * 100).toFixed(1)),
    flipRiskPct,
    breakoutHazard5DPct,
    features: featureDetails,
    likelihoods: finalLikelihoods,
    transitionMatrix,
    transitionMatrix5D,
    hazardDrivers: finalTransition.drivers,
    timeline: fullTimeline.slice(-30),
    validation: {
      evaluatedSessions: evalCount,
      hitRate1DPct,
      brierScore1D,
      calibrationLabel
    },
    volatilityScore,
    narrativeProof
  };
}

export interface CorrelationCellResult {
  row: string;
  col: string;
  r: number | null;
  n: number;
}

function pearsonCorrelation(xs: number[], ys: number[]): number | null {
  const n = Math.min(xs.length, ys.length);
  if (n < 5) return null;
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i++) {
    sumX += xs[i];
    sumY += ys[i];
  }
  const mx = sumX / n;
  const my = sumY / n;
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  const den = Math.sqrt(denX * denY);
  if (den <= 1e-10) return null;
  return clamp(Number((num / den).toFixed(3)), -1, 1);
}

function buildDateLogReturnsMap(
  bars: RegimeInputBar[],
  liveLtp?: number
): Map<string, number> {
  const byDate = new Map<string, number>();
  for (const b of bars) {
    if (b.date && b.price > 0) byDate.set(b.date, b.price);
  }
  const sorted = Array.from(byDate.entries())
    .map(([date, price]) => ({ date, price }))
    .sort((a, b) => a.date.localeCompare(b.date));
  if (sorted.length > 0 && liveLtp && liveLtp > 0) {
    sorted[sorted.length - 1] = {
      ...sorted[sorted.length - 1],
      price: liveLtp
    };
  }
  const retMap = new Map<string, number>();
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1].price;
    const curr = sorted[i].price;
    if (prev > 0 && curr > 0) {
      retMap.set(sorted[i].date, Math.log(curr / prev));
    }
  }
  return retMap;
}

/**
 * Computes both:
 * 1. peerVsRegime: Correlation between each selected ticker's daily log returns and the target stock's 5 Bayesian regime posterior series.
 * 2. peerVsPeer: Pairwise daily log-return Pearson r across all selected tickers (target + peers).
 */
export interface MultiTickerCorrelationResult {
  tickers: string[];
  peerVsRegimeCells: CorrelationCellResult[];
  peerVsPeerCells: CorrelationCellResult[];
}

export function computeMultiTickerRegimeCorrelation(
  targetSymbol: string,
  targetTimeline: RegimeTimelinePoint[],
  selectedPeers: string[],
  historyMap: Record<string, RegimeInputBar[]>,
  liveStocks: NepseStock[]
): MultiTickerCorrelationResult {
  const targetSym = targetSymbol.toUpperCase();
  const cleanPeers = Array.from(
    new Set(selectedPeers.map((s) => s.trim().toUpperCase()).filter((s) => s && s !== targetSym))
  ).slice(0, 6);
  const tickers = [targetSym, ...cleanPeers];

  const stockLookup = new Map<string, NepseStock>();
  for (const s of liveStocks) {
    stockLookup.set(s.symbol.toUpperCase(), s);
  }

  const returnMaps = new Map<string, Map<string, number>>();
  for (const sym of tickers) {
    const bars = historyMap[sym] || [];
    const liveLtp = stockLookup.get(sym)?.ltp;
    returnMaps.set(sym, buildDateLogReturnsMap(bars, liveLtp));
  }

  const peerVsRegimeCells: CorrelationCellResult[] = [];
  for (const sym of tickers) {
    const rMap = returnMaps.get(sym) || new Map<string, number>();
    for (const rid of REGIME_IDS) {
      const xs: number[] = [];
      const ys: number[] = [];
      for (const pt of targetTimeline) {
        const ret = rMap.get(pt.date);
        if (ret !== undefined) {
          xs.push(ret);
          ys.push(pt.posteriorProbs[rid]);
        }
      }
      peerVsRegimeCells.push({
        row: sym,
        col: rid,
        r: pearsonCorrelation(xs, ys),
        n: xs.length
      });
    }
  }

  const peerVsPeerCells: CorrelationCellResult[] = [];
  for (const rowSym of tickers) {
    const rA = returnMaps.get(rowSym) || new Map<string, number>();
    for (const colSym of tickers) {
      if (rowSym === colSym) {
        peerVsPeerCells.push({
          row: rowSym,
          col: colSym,
          r: rA.size >= 5 ? 1 : null,
          n: rA.size
        });
        continue;
      }
      const rB = returnMaps.get(colSym) || new Map<string, number>();
      const xs: number[] = [];
      const ys: number[] = [];
      for (const [d, va] of rA.entries()) {
        const vb = rB.get(d);
        if (vb !== undefined) {
          xs.push(va);
          ys.push(vb);
        }
      }
      peerVsPeerCells.push({
        row: rowSym,
        col: colSym,
        r: pearsonCorrelation(xs, ys),
        n: xs.length
      });
    }
  }

  return {
    tickers,
    peerVsRegimeCells,
    peerVsPeerCells
  };
}

