/**
 * UNIFIED STATISTICS LAYER — engine-core
 * ------------------------------------------------------------------
 * Single source of truth for normal CDF, Acklam inverse normal CDF,
 * return distribution moments, Probabilistic Sharpe Ratio (PSR), and
 * Deflated Sharpe Ratio (DSR) per Bailey & López de Prado (2014).
 *
 * Pure math, zero Node/browser I/O — safe for server, scripts, and tests.
 */

export interface SampleMoments {
  n: number;
  mean: number;
  std: number;
  skew: number;
  kurt: number; // raw kurtosis (normal = 3), NOT excess
  sr: number;   // per-observation Sharpe (non-annualized)
}

export interface DsrInput {
  sr: number;       // observed Sharpe, per-observation (non-annualized)
  nObs: number;     // number of return observations
  skew: number;     // skewness of returns
  kurt: number;     // raw kurtosis of returns (3 = normal; NOT excess)
  nTrials: number;  // independent trials before/including this one
}

/**
 * Standard normal CDF via Abramowitz–Stegun 7.1.26 erf approximation (|err| <= 1.5e-7).
 * Φ(z) = 0.5 · (1 + erf(z / √2)).
 */
export function normCdf(z: number): number {
  if (Number.isNaN(z)) return NaN;
  if (z === Infinity) return 1;
  if (z === -Infinity) return 0;
  const x = z / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const poly =
    0.254829592 +
    t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)));
  const y = 1 - t * poly * Math.exp(-x * x);
  return z >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
}

/**
 * Inverse standard normal CDF — Acklam's rational approximation (|rel err| <= 1.15e-9).
 * Unifies and fixes coefficient drift between legacy trial-registry.ts and honestValidationEngine.ts.
 */
export function inverseNormCdf(p: number): number {
  if (Number.isNaN(p)) return NaN;
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  const a = [
    -3.969683028665376e1,
    2.209460984245205e2,
    -2.759285104469687e2,
    1.38357751867269e2,
    -3.066479806614716e1,
    2.506628277459239,
  ];
  const b = [
    -5.447609879822406e1,
    1.615858368580409e2,
    -1.556989798598866e2,
    6.680131188771972e1,
    -1.328068155288572e1,
  ];
  const c = [
    -7.784894002430293e-3,
    -3.223964580411365e-1,
    -2.400758277161838,
    -2.549732539343734,
    4.374664141464968,
    2.938163982698783,
  ];
  const d = [
    7.784695709041462e-3,
    3.224671290700398e-1,
    2.445134137142996,
    3.754408661907416,
  ];
  const pLow = 0.02425;

  let q: number;
  let r: number;
  if (p < pLow) {
    q = Math.sqrt(-2 * Math.log(p));
    return (
      (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
    );
  }
  if (p <= 1 - pLow) {
    q = p - 0.5;
    r = q * q;
    return (
      ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) /
      (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
    );
  }
  q = Math.sqrt(-2 * Math.log(1 - p));
  return (
    -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
    ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
  );
}

/**
 * Skewness and raw kurtosis via sample cumulants.
 * `kurt` is the RAW fourth moment ratio (normal = 3, NOT excess).
 */
export function moments(rets: number[]): SampleMoments {
  const n = rets.length;
  if (n < 3) return { n, mean: NaN, std: NaN, skew: NaN, kurt: NaN, sr: NaN };
  const mean = rets.reduce((a, b) => a + b, 0) / n;
  let m2 = 0;
  let m3 = 0;
  let m4 = 0;
  for (const r of rets) {
    const d = r - mean;
    const d2 = d * d;
    m2 += d2;
    m3 += d2 * d;
    m4 += d2 * d2;
  }
  m2 /= n;
  m3 /= n;
  m4 /= n;
  const std = Math.sqrt(m2);
  const skew = std > 0 ? m3 / (std * std * std) : 0;
  const kurt = m2 > 0 ? m4 / (m2 * m2) : 3;
  return { n, mean, std, skew, kurt, sr: std > 0 ? mean / std : 0 };
}

const EULER_GAMMA = 0.5772156649015329;
const E = Math.E;

/**
 * Standard error of a Sharpe estimate under non-normal returns (Bailey & López de Prado, 2014):
 * σ(SR̂) = sqrt((1 − γ3·SR + (γ4−1)/4 · SR²) / (n−1)).
 */
export function sharpeStd(sr: number, nObs: number, skew: number, kurt: number): number {
  if (nObs <= 1) return NaN;
  const inner = 1 - skew * sr + ((kurt - 1) / 4) * sr * sr;
  return Math.sqrt(Math.max(inner, 1e-12) / (nObs - 1));
}

/**
 * Expected maximum SR of N independent null trials (False Strategy Theorem, Bailey & López de Prado 2014):
 * E[max] ≈ σ(SR̂) · ((1−γ)·Z₁₋₁/ₙ + γ·Z₁₋₁/(N·e)).
 */
export function expectedMaxSharpe(
  sr: number,
  nObs: number,
  skew: number,
  kurt: number,
  nTrials: number
): number {
  const sigma = sharpeStd(sr, nObs, skew, kurt);
  if (!Number.isFinite(sigma)) return NaN;
  if (nTrials <= 1) return 0;
  const z1 = inverseNormCdf(1 - 1 / nTrials);
  const z2 = inverseNormCdf(1 - 1 / (nTrials * E));
  return sigma * ((1 - EULER_GAMMA) * z1 + EULER_GAMMA * z2);
}

/** PSR: Prob[SR > benchmark] under non-normal returns. */
export function probabilisticSharpeRatio(
  sr: number,
  nObs: number,
  skew: number,
  kurt: number,
  benchmarkSr = 0
): number {
  const sigma = sharpeStd(sr, nObs, skew, kurt);
  if (!Number.isFinite(sigma) || sigma <= 0) return NaN;
  return normCdf((sr - benchmarkSr) / sigma);
}

/**
 * DSR: PSR evaluated at benchmark = E[max SR over N prior trials].
 * Inputs are per-observation (non-annualized) — annualize for display only.
 */
export function deflatedSharpeRatio(input: DsrInput): number {
  const { sr, nObs, skew, kurt, nTrials } = input;
  const sigma = sharpeStd(sr, nObs, skew, kurt);
  if (!Number.isFinite(sigma) || sigma <= 0) return NaN;
  const eMax = expectedMaxSharpe(sr, nObs, skew, kurt, nTrials);
  if (!Number.isFinite(eMax)) return NaN;
  return normCdf((sr - eMax) / sigma);
}

/** Annualization for DISPLAY only. Validation math runs per-observation. */
export function annualizeSharpe(sr: number, observationsPerYear: number): number {
  return sr * Math.sqrt(observationsPerYear);
}
