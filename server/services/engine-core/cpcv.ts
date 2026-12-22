/**
 * CPCV HARNESS (Phase 2) — combinatorial purged cross-validation.
 * ------------------------------------------------------------------
 * Implements the evaluation discipline from Bailey & López de Prado:
 *
 *   - Split the observation index [0, n) into G contiguous groups.
 *   - All C(G, T) combinations of T test groups form the folds; the
 *     remaining groups are TRAIN, purged: observations within `purge`
 *     of a test boundary are removed from train, and train is also
 *     embargoed by `embargo` observations AFTER each test group (a
 *     train label computed after a test point leaks the test period
 *     forward).
 *
 * For Phase 2 the signal rules are pre-registered (fixed parameters,
 * no refitting), so train sets are recorded but unused; the OOS
 * estimate is the TEST-side result. Two statistics are produced:
 *
 *   pooled  — the disjoint rotation {{g0,g1},{g2,g3},...}: every
 *             observation appears in exactly one test slice, giving
 *             a clean single-pass sample (nObs, SR, skew, kurt for
 *             the Deflated Sharpe Ratio).
 *   folds   — weighted mean SR over all C(G,T) folds (combinatorial
 *             variance reduction; reported alongside pooled).
 *
 * Pure functions, no node imports — portable to any runtime.
 */

import { moments, type SampleMoments } from './stats.ts';

export interface CpcvConfig {
  groups: number; // G
  testPerFold: number; // T
  purge: number; // observations removed from train adjacent to test boundaries
  embargo: number; // observations after each test group removed from train
}

export const DEFAULT_CPCV: CpcvConfig = { groups: 6, testPerFold: 2, purge: 5, embargo: 5 };

export interface CpcvFold {
  /** test group indices (into the group table) */
  testGroups: number[];
  /** test observation ranges [start, end) on the series index */
  testRanges: Array<[number, number]>;
  /** purged+embargoed train ranges (recorded; unused for fixed rules) */
  trainRanges: Array<[number, number]>;
  testObs: number;
}

export function combinations(n: number, k: number): number[][] {
  const out: number[][] = [];
  const rec = (start: number, acc: number[]) => {
    if (acc.length === k) {
      out.push([...acc]);
      return;
    }
    for (let i = start; i < n; i++) {
      acc.push(i);
      rec(i + 1, acc);
      acc.pop();
    }
  };
  rec(0, []);
  return out;
}

/** Build all C(G,T) folds over an observation series of length n. */
export function cpcvFolds(n: number, cfg: CpcvConfig = DEFAULT_CPCV): CpcvFold[] {
  const G = cfg.groups;
  const T = cfg.testPerFold;
  if (n < G * 8) throw new Error(`series too short for CPCV (n=${n}, groups=${G})`);
  const groupSize = n / G; // fractional allowed; ranges use floor boundaries

  const bounds: Array<[number, number]> = [];
  for (let g = 0; g < G; g++) {
    const start = Math.floor(g * groupSize);
    const end = g === G - 1 ? n : Math.floor((g + 1) * groupSize);
    bounds.push([start, Math.max(end, start + 1)]);
  }

  const folds: CpcvFold[] = [];
  for (const testGroups of combinations(G, T)) {
    const testRanges = testGroups.map((g) => bounds[g]);
    const testObs = testRanges.reduce((a, [s, e]) => a + (e - s), 0);

    // Train = complement groups, with purge+embargo around test ranges.
    const trainRanges: Array<[number, number]> = [];
    for (let g = 0; g < G; g++) {
      if (testGroups.includes(g)) continue;
      const [gs, ge] = bounds[g];
      let start = gs;
      let end = ge;
      // purge before a following test group / embargo after a preceding one
      for (const [ts, te] of testRanges) {
        if (ts >= ge) {
          // test group lies after this train group: cut the tail
          if (ts - end < cfg.purge + cfg.embargo) end = Math.min(end, ts - cfg.purge - cfg.embargo);
          // (for a BEFORE test group, embargo removes train AFTER test;
          //  here train is before test, so only purge applies)
        }
        if (te <= gs) {
          // test group lies before this train group: embargo the head
          if (start - te < cfg.purge + cfg.embargo) start = Math.max(start, te + cfg.purge + cfg.embargo);
        }
      }
      if (end > start) trainRanges.push([start, end]);
    }

    folds.push({ testGroups, testRanges, trainRanges, testObs });
  }
  return folds;
}

/** The disjoint rotation covering every group exactly once as test
 *  (the "pooled" single-pass evaluation): groups paired {0,1},{2,3},…
 *  when T=2; generalized as consecutive chunks of T groups. */
export function disjointRotation(n: number, cfg: CpcvConfig = DEFAULT_CPCV): Array<[number, number]> {
  const G = cfg.groups;
  const T = cfg.testPerFold;
  const groupSize = n / G;
  const ranges: Array<[number, number]> = [];
  for (let g = 0; g < G; g += T) {
    const start = Math.floor(g * groupSize);
    const end = Math.floor((g + T) * groupSize);
    ranges.push([start, Math.max(end, start + 1)]);
  }
  const covered = ranges.reduce((a, [s, e]) => a + (e - s), 0);
  if (covered !== n) {
    // fall back to a single contiguous range if chunking lost observations
    return [[0, n]];
  }
  return ranges;
}

/* ---------------- moments over a return sample -------------------------- */

export { moments, type SampleMoments };

export interface CpcvEval {
  cfg: CpcvConfig;
  nFolds: number;
  /** pooled single-pass sample (every observation once) */
  pooled: SampleMoments;
  /** weighted mean of per-fold SRs across all C(G,T) folds */
  foldMeanSr: number;
  foldSrs: Array<{ fold: string; sr: number; n: number }>;
  testFraction: number;
}

export function cpcvEvaluate(
  rets: number[],
  cfg: CpcvConfig = DEFAULT_CPCV
): CpcvEval {
  const n = rets.length;
  const folds = cpcvFolds(n, cfg);
  const pooledRanges = disjointRotation(n, cfg);
  const pooledRets: number[] = [];
  for (const [s, e] of pooledRanges) for (let i = s; i < e; i++) pooledRets.push(rets[i]);

  const foldSrs = folds.map((f) => {
    const fr: number[] = [];
    for (const [s, e] of f.testRanges) for (let i = s; i < e; i++) fr.push(rets[i]);
    return { fold: f.testGroups.join('+'), sr: moments(fr).sr, n: fr.length };
  });
  const wSum = foldSrs.reduce((a, f) => a + f.n, 0);
  const foldMeanSr = wSum > 0 ? foldSrs.reduce((a, f) => a + f.sr * f.n, 0) / wSum : NaN;

  return {
    cfg,
    nFolds: folds.length,
    pooled: moments(pooledRets),
    foldMeanSr,
    foldSrs,
    testFraction: pooledRanges.length / cfg.groups,
  };
}
