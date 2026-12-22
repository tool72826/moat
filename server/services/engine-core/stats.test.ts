import { describe, expect, it } from 'vitest';
import {
  normCdf,
  inverseNormCdf,
  moments,
  sharpeStd,
  expectedMaxSharpe,
  probabilisticSharpeRatio,
  deflatedSharpeRatio,
  annualizeSharpe,
} from './stats.ts';
import * as trialRegistry from './trial-registry.ts';
import * as cpcv from './cpcv.ts';

describe('engine-core/stats unified module', () => {
  it('re-exports identical functions from trial-registry and cpcv without drift', () => {
    expect(trialRegistry.normCdf).toBe(normCdf);
    expect(trialRegistry.inverseNormCdf).toBe(inverseNormCdf);
    expect(trialRegistry.sharpeStd).toBe(sharpeStd);
    expect(trialRegistry.expectedMaxSharpe).toBe(expectedMaxSharpe);
    expect(trialRegistry.probabilisticSharpeRatio).toBe(probabilisticSharpeRatio);
    expect(trialRegistry.deflatedSharpeRatio).toBe(deflatedSharpeRatio);
    expect(trialRegistry.annualizeSharpe).toBe(annualizeSharpe);
    expect(cpcv.moments).toBe(moments);
  });

  it('computes Abramowitz–Stegun normCdf accurately across standard quantiles', () => {
    expect(normCdf(0)).toBeCloseTo(0.5, 6);
    expect(normCdf(1)).toBeCloseTo(0.841344746, 6);
    expect(normCdf(-1)).toBeCloseTo(0.158655254, 6);
    expect(normCdf(1.959963984540054)).toBeCloseTo(0.975, 6);
    expect(normCdf(-2.5758293035489004)).toBeCloseTo(0.005, 6);
    expect(normCdf(Infinity)).toBe(1);
    expect(normCdf(-Infinity)).toBe(0);
    expect(Number.isNaN(normCdf(NaN))).toBe(true);
  });

  it('computes Acklam inverseNormCdf with verified coefficients and <= 1.15e-9 rel precision', () => {
    // Regression check: p = 0.72 & 0.975 exercise the central rational branch (a[3], b[1])
    expect(inverseNormCdf(0.5)).toBe(0);
    expect(inverseNormCdf(0.72)).toBeCloseTo(0.5828415078694396, 8);
    expect(inverseNormCdf(0.975)).toBeCloseTo(1.959963984540054, 8);
    expect(inverseNormCdf(0.995)).toBeCloseTo(2.5758293035489004, 8);
    // Tail regions (|p - 0.5| > 0.47575)
    expect(inverseNormCdf(0.01)).toBeCloseTo(-2.3263478740408408, 8);
    expect(inverseNormCdf(0.99)).toBeCloseTo(2.3263478740408408, 8);
    // Exact odd symmetry
    for (const p of [0.005, 0.02, 0.15, 0.35]) {
      expect(inverseNormCdf(p)).toBeCloseTo(-inverseNormCdf(1 - p), 12);
    }
    expect(inverseNormCdf(0)).toBe(-Infinity);
    expect(inverseNormCdf(1)).toBe(Infinity);
  });

  it('satisfies Bailey & López de Prado (2014) PSR/DSR numerical snapshots', () => {
    // Normal benchmark check (Lo 2002 / B&LdP 2014 Eq. 2):
    // nObs = 250, SR = 2 / sqrt(250) ≈ 0.1264911, skew = 0, kurt = 3 (normal)
    const srNormal = 2 / Math.sqrt(250);
    const sigmaNormal = sharpeStd(srNormal, 250, 0, 3);
    expect(sigmaNormal).toBeCloseTo(Math.sqrt((1 + 0.5 * srNormal * srNormal) / 249), 12);
    const psrNormal = probabilisticSharpeRatio(srNormal, 250, 0, 3, 0);
    expect(psrNormal).toBeCloseTo(0.9765975195, 7);

    // Non-normal negatively skewed fat-tailed returns (Bailey & López de Prado 2014):
    // SR = 0.1264911, nObs = 250, skew = -3, raw kurt = 10, nTrials = 100
    const sigmaFat = sharpeStd(srNormal, 250, -3, 10);
    expect(sigmaFat).toBeCloseTo(0.0753964973, 8);

    const psrFat = probabilisticSharpeRatio(srNormal, 250, -3, 10, 0);
    expect(psrFat).toBeCloseTo(0.9532951149, 7);
    expect(psrFat).toBeLessThan(psrNormal);

    const eMax100 = expectedMaxSharpe(srNormal, 250, -3, 10, 100);
    expect(eMax100).toBeCloseTo(0.1907985943, 8);

    const dsr100 = deflatedSharpeRatio({
      sr: srNormal,
      nObs: 250,
      skew: -3,
      kurt: 10,
      nTrials: 100,
    });
    expect(dsr100).toBeCloseTo(0.1968506586, 7);

    // Single-trial equivalence: DSR(N=1) === PSR(benchmark=0)
    const dsr1 = deflatedSharpeRatio({
      sr: srNormal,
      nObs: 250,
      skew: -3,
      kurt: 10,
      nTrials: 1,
    });
    expect(dsr1).toBeCloseTo(psrFat, 12);

    // Monotonicity in trial count N
    const dsr10 = deflatedSharpeRatio({ sr: srNormal, nObs: 250, skew: -3, kurt: 10, nTrials: 10 });
    expect(dsr1).toBeGreaterThan(dsr10);
    expect(dsr10).toBeGreaterThan(dsr100);
  });

  it('computes raw moments and per-observation Sharpe consistently', () => {
    const m = moments([-0.02, -0.01, 0, 0.01, 0.02, 0.04]);
    expect(m.n).toBe(6);
    expect(m.mean).toBeCloseTo(0.04 / 6, 12);
    expect(m.std).toBeGreaterThan(0);
    expect(m.sr).toBeCloseTo(m.mean / m.std, 12);
    expect(m.kurt).toBeGreaterThan(1);
    expect(Number.isNaN(moments([0.01, 0.02]).sr)).toBe(true);
  });
});
