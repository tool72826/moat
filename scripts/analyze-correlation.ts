import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const MIN_BAR_COUNT = 750;
const MIN_PAIR_OBS = 250;
const LEAST_CORR_MIN_OBS = 500;
const VWAP_WINDOW_START = '2025-03-20';
const VWAP_WINDOW_END = '2025-09-23';
const SCHEMA_BREAK_DATE = '2026-07-23';

interface PanelEquityRow {
  symbol: string;
  bar_count: number;
  instrument_class: string;
  status: string | null;
}

interface EquityPanelStatsFile {
  equities?: PanelEquityRow[];
}

interface MasterSecurityRecord {
  symbol?: string;
  sector?: string | null;
  status?: string | null;
}

interface MasterFile {
  securities?: MasterSecurityRecord[];
}

interface DailyBar {
  date: string | null;
  close: number | null;
}

interface DailyHistoryFile {
  symbol?: string;
  bars?: DailyBar[];
}

interface PairEntry {
  symbol_a: string;
  symbol_b: string;
  sector_a: string;
  sector_b: string;
  same_sector: boolean;
  r: number;
  abs_r: number;
  n_obs: number;
  first_common_date: string;
  last_common_date: string;
  spans_vwap_close_window: boolean;
  vwap_window_obs: number;
  spans_schema_break_2026_07_23: boolean;
}

function safeSymbolFilename(symbol: string): string {
  return symbol.replace(/[^A-Za-z0-9._-]/g, '_');
}

function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

function round4(n: number): number {
  return Math.round(n * 1e4) / 1e4;
}

function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  let sum = 0;
  for (let i = 0; i < values.length; i++) sum += values[i];
  return sum / values.length;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function stdDevSample(values: number[], avg: number): number | null {
  if (values.length < 2) return null;
  let sumSq = 0;
  for (let i = 0; i < values.length; i++) {
    const d = values[i] - avg;
    sumSq += d * d;
  }
  return Math.sqrt(sumSq / (values.length - 1));
}

/**
 * Cyclic Jacobi eigendecomposition for real symmetric matrices.
 * Operates on a copy of a flat row-major Float64Array of length n*n.
 */
function symmetricEigenvaluesJacobi(
  matrix: Float64Array,
  n: number,
  tol = 1e-10,
  maxSweeps = 100,
): { eigenvalues: number[]; sweeps: number; converged: boolean; maxOffDiag: number } {
  const a = new Float64Array(matrix);
  let sweeps = 0;
  let maxOffDiag = 0;

  for (sweeps = 1; sweeps <= maxSweeps; sweeps++) {
    maxOffDiag = 0;
    for (let p = 0; p < n - 1; p++) {
      for (let q = p + 1; q < n; q++) {
        const apq = a[p * n + q];
        const absApq = Math.abs(apq);
        if (absApq > maxOffDiag) maxOffDiag = absApq;
        if (absApq <= tol) continue;

        const app = a[p * n + p];
        const aqq = a[q * n + q];
        const tau = (aqq - app) / (2 * apq);
        const t =
          tau >= 0
            ? 1 / (tau + Math.sqrt(1 + tau * tau))
            : -1 / (-tau + Math.sqrt(1 + tau * tau));
        const c = 1 / Math.sqrt(1 + t * t);
        const s = t * c;

        a[p * n + p] = app - t * apq;
        a[q * n + q] = aqq + t * apq;
        a[p * n + q] = 0;
        a[q * n + p] = 0;

        for (let k = 0; k < n; k++) {
          if (k === p || k === q) continue;
          const akp = a[k * n + p];
          const akq = a[k * n + q];
          const newKp = c * akp - s * akq;
          const newKq = s * akp + c * akq;
          a[k * n + p] = newKp;
          a[p * n + k] = newKp;
          a[k * n + q] = newKq;
          a[q * n + k] = newKq;
        }
      }
    }
    if (maxOffDiag <= tol) {
      break;
    }
  }

  const eigenvalues: number[] = [];
  for (let i = 0; i < n; i++) {
    eigenvalues.push(a[i * n + i]);
  }
  eigenvalues.sort((x, y) => y - x);
  return { eigenvalues, sweeps, converged: maxOffDiag <= tol, maxOffDiag };
}

function main(): void {
  const root = process.cwd();
  const panelPath = path.join(root, 'data', 'derived', 'equity-panel-stats.json');
  const masterPath = path.join(root, 'data', 'securities', 'master.json');
  const dailyDir = path.join(root, 'data', 'history', 'daily');
  const outPath = path.join(root, 'data', 'derived', 'correlation-matrix.json');

  const panel = JSON.parse(readFileSync(panelPath, 'utf8')) as EquityPanelStatsFile;
  const master = JSON.parse(readFileSync(masterPath, 'utf8')) as MasterFile;

  const sectorBySymbol = new Map<string, string>();
  const statusBySymbol = new Map<string, string | null>();
  for (const sec of Array.isArray(master.securities) ? master.securities : []) {
    if (!sec?.symbol) continue;
    const sym = sec.symbol.trim().toUpperCase();
    sectorBySymbol.set(sym, typeof sec.sector === 'string' && sec.sector.trim() ? sec.sector.trim() : 'Unknown');
    statusBySymbol.set(sym, sec.status ?? null);
  }

  const universeRows = (Array.isArray(panel.equities) ? panel.equities : [])
    .filter((row) => row.instrument_class === 'equity' && row.bar_count >= MIN_BAR_COUNT)
    .sort((a, b) => a.symbol.localeCompare(b.symbol));

  // Build dense close-to-close log return series per symbol WITHOUT forward-filling missing dates.
  const symbols: string[] = [];
  const sectors: string[] = [];
  const returnDateIndicesList: Int32Array[] = [];
  const returnValuesList: Float64Array[] = [];
  const allDatesSet = new Set<string>();
  const rawReturnsBySymbol: Array<{ dates: string[]; values: number[] }> = [];
  const universeMeta: Array<{
    symbol: string;
    sector: string;
    status: string | null;
    bar_count: number;
    log_return_count: number;
    first_return_date: string | null;
    last_return_date: string | null;
    duplicate_dates_skipped: number;
    non_positive_or_null_closes_skipped: number;
  }> = [];

  for (const row of universeRows) {
    const symbol = row.symbol.trim().toUpperCase();
    const filePath = path.join(dailyDir, `${safeSymbolFilename(symbol)}.json`);
    if (!existsSync(filePath)) continue;

    const history = JSON.parse(readFileSync(filePath, 'utf8')) as DailyHistoryFile;
    const bars = Array.isArray(history.bars) ? [...history.bars] : [];
    bars.sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''));

    // Deduplicate identical dates if present; keep only recorded bars with valid positive close.
    const validBars: Array<{ date: string; close: number }> = [];
    const seenDates = new Set<string>();
    let duplicateDatesSkipped = 0;
    let invalidClosesSkipped = 0;

    for (const bar of bars) {
      if (typeof bar.date !== 'string' || !bar.date) {
        invalidClosesSkipped++;
        continue;
      }
      if (seenDates.has(bar.date)) {
        duplicateDatesSkipped++;
        continue;
      }
      if (typeof bar.close !== 'number' || !Number.isFinite(bar.close) || bar.close <= 0) {
        invalidClosesSkipped++;
        continue;
      }
      seenDates.add(bar.date);
      validBars.push({ date: bar.date, close: bar.close });
    }

    const rDates: string[] = [];
    const rVals: number[] = [];
    for (let i = 1; i < validBars.length; i++) {
      const prevClose = validBars[i - 1].close;
      const curClose = validBars[i].close;
      const logRet = Math.log(curClose / prevClose);
      if (!Number.isFinite(logRet)) continue;
      const dt = validBars[i].date;
      rDates.push(dt);
      rVals.push(logRet);
      allDatesSet.add(dt);
    }

    const sector = sectorBySymbol.get(symbol) ?? 'Unknown';
    symbols.push(symbol);
    sectors.push(sector);
    rawReturnsBySymbol.push({ dates: rDates, values: rVals });
    universeMeta.push({
      symbol,
      sector,
      status: statusBySymbol.get(symbol) ?? row.status ?? null,
      bar_count: row.bar_count,
      log_return_count: rVals.length,
      first_return_date: rDates[0] ?? null,
      last_return_date: rDates[rDates.length - 1] ?? null,
      duplicate_dates_skipped: duplicateDatesSkipped,
      non_positive_or_null_closes_skipped: invalidClosesSkipped,
    });
  }

  const allDates = Array.from(allDatesSet).sort();
  const dateToIdx = new Map<string, number>();
  const isVwapDate = new Uint8Array(allDates.length);
  for (let i = 0; i < allDates.length; i++) {
    dateToIdx.set(allDates[i], i);
    if (allDates[i] >= VWAP_WINDOW_START && allDates[i] <= VWAP_WINDOW_END) {
      isVwapDate[i] = 1;
    }
  }

  const n = symbols.length;
  for (let i = 0; i < n; i++) {
    const { dates, values } = rawReturnsBySymbol[i];
    const idxArr = new Int32Array(dates.length);
    const valArr = new Float64Array(values.length);
    for (let k = 0; k < dates.length; k++) {
      idxArr[k] = dateToIdx.get(dates[k])!;
      valArr[k] = values[k];
    }
    returnDateIndicesList.push(idxArr);
    returnValuesList.push(valArr);
  }

  // Pairwise Pearson correlation on exact common date intersection (two-pointer merge).
  const corrFlat = new Float64Array(n * n);
  const rMatrixJson: Array<Array<number | null>> = Array.from({ length: n }, () =>
    new Array<number | null>(n).fill(null),
  );
  const nObsMatrixJson: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));

  for (let i = 0; i < n; i++) {
    corrFlat[i * n + i] = 1;
    rMatrixJson[i][i] = 1;
    nObsMatrixJson[i][i] = returnDateIndicesList[i].length;
  }

  const allPairRs: number[] = [];
  const allPairNObs: number[] = [];
  const withinPairRs: number[] = [];
  const crossPairRs: number[] = [];
  const eligibleLeastPairs: PairEntry[] = [];

  const withinBySector = new Map<string, { rs: number[]; obs: number[] }>();
  const crossBySectorPair = new Map<string, { rs: number[]; obs: number[] }>();

  let totalPossiblePairs = 0;
  let pairsEvaluated = 0;
  let pairsSkippedLt250 = 0;
  let pairsSkippedZeroVar = 0;
  let pairsSpanningVwapWindow = 0;
  let pairsSpanningSchemaBreak = 0;
  let pairsWithNObsGte500 = 0;

  for (let i = 0; i < n - 1; i++) {
    const idxA = returnDateIndicesList[i];
    const valA = returnValuesList[i];
    const lenA = idxA.length;

    for (let j = i + 1; j < n; j++) {
      totalPossiblePairs++;
      const idxB = returnDateIndicesList[j];
      const valB = returnValuesList[j];
      const lenB = idxB.length;

      let p = 0;
      let q = 0;
      let count = 0;
      let sumX = 0;
      let sumY = 0;
      let sumXX = 0;
      let sumYY = 0;
      let sumXY = 0;
      let firstIdx = -1;
      let lastIdx = -1;
      let vwapObs = 0;

      while (p < lenA && q < lenB) {
        const da = idxA[p];
        const db = idxB[q];
        if (da === db) {
          const x = valA[p];
          const y = valB[q];
          if (count === 0) firstIdx = da;
          lastIdx = da;
          if (isVwapDate[da] === 1) vwapObs++;
          count++;
          sumX += x;
          sumY += y;
          sumXX += x * x;
          sumYY += y * y;
          sumXY += x * y;
          p++;
          q++;
        } else if (da < db) {
          p++;
        } else {
          q++;
        }
      }

      nObsMatrixJson[i][j] = count;
      nObsMatrixJson[j][i] = count;

      if (count < MIN_PAIR_OBS) {
        pairsSkippedLt250++;
        continue;
      }

      const num = count * sumXY - sumX * sumY;
      const varX = count * sumXX - sumX * sumX;
      const varY = count * sumYY - sumY * sumY;
      const denom = Math.sqrt(Math.max(0, varX) * Math.max(0, varY));
      if (denom === 0 || !Number.isFinite(num / denom)) {
        pairsSkippedZeroVar++;
        continue;
      }

      const r = Math.max(-1, Math.min(1, num / denom));
      pairsEvaluated++;
      corrFlat[i * n + j] = r;
      corrFlat[j * n + i] = r;
      const rRounded = round6(r);
      rMatrixJson[i][j] = rRounded;
      rMatrixJson[j][i] = rRounded;

      const firstDate = allDates[firstIdx];
      const lastDate = allDates[lastIdx];
      const spansVwap = vwapObs > 0;
      const spansSchemaBreak = firstDate < SCHEMA_BREAK_DATE && lastDate >= SCHEMA_BREAK_DATE;
      if (spansVwap) pairsSpanningVwapWindow++;
      if (spansSchemaBreak) pairsSpanningSchemaBreak++;

      allPairRs.push(r);
      allPairNObs.push(count);

      const secA = sectors[i];
      const secB = sectors[j];
      const sameSector = secA === secB;
      if (sameSector) {
        withinPairRs.push(r);
        let bucket = withinBySector.get(secA);
        if (!bucket) {
          bucket = { rs: [], obs: [] };
          withinBySector.set(secA, bucket);
        }
        bucket.rs.push(r);
        bucket.obs.push(count);
      } else {
        crossPairRs.push(r);
        const key = secA < secB ? `${secA}||${secB}` : `${secB}||${secA}`;
        let bucket = crossBySectorPair.get(key);
        if (!bucket) {
          bucket = { rs: [], obs: [] };
          crossBySectorPair.set(key, bucket);
        }
        bucket.rs.push(r);
        bucket.obs.push(count);
      }

      if (count >= LEAST_CORR_MIN_OBS) {
        pairsWithNObsGte500++;
        eligibleLeastPairs.push({
          symbol_a: symbols[i],
          symbol_b: symbols[j],
          sector_a: secA,
          sector_b: secB,
          same_sector: sameSector,
          r: rRounded,
          abs_r: round6(Math.abs(r)),
          n_obs: count,
          first_common_date: firstDate,
          last_common_date: lastDate,
          spans_vwap_close_window: spansVwap,
          vwap_window_obs: vwapObs,
          spans_schema_break_2026_07_23: spansSchemaBreak,
        });
      }
    }
  }

  // Sort sector statistics.
  const uniqueSectors = Array.from(new Set(sectors)).sort();
  const sectorSymbolCounts = new Map<string, number>();
  for (const s of sectors) sectorSymbolCounts.set(s, (sectorSymbolCounts.get(s) ?? 0) + 1);

  const bySector = uniqueSectors.map((sector) => {
    const bucket = withinBySector.get(sector);
    const rs = bucket?.rs ?? [];
    const obs = bucket?.obs ?? [];
    const avgR = mean(rs);
    return {
      sector,
      symbol_count: sectorSymbolCounts.get(sector) ?? 0,
      within_pair_count: rs.length,
      within_mean_r: avgR !== null ? round6(avgR) : null,
      within_median_r: median(rs) !== null ? round6(median(rs)!) : null,
      min_n_obs: obs.length > 0 ? Math.min(...obs) : null,
      median_n_obs: obs.length > 0 ? median(obs) : null,
      max_n_obs: obs.length > 0 ? Math.max(...obs) : null,
    };
  });

  const sectorMatrix: Record<string, Record<string, { mean_r: number | null; pair_count: number; median_n_obs: number | null }>> = {};
  for (const sa of uniqueSectors) {
    sectorMatrix[sa] = {};
    for (const sb of uniqueSectors) {
      if (sa === sb) {
        const b = withinBySector.get(sa);
        const rs = b?.rs ?? [];
        sectorMatrix[sa][sb] = {
          mean_r: mean(rs) !== null ? round6(mean(rs)!) : null,
          pair_count: rs.length,
          median_n_obs: median(b?.obs ?? []),
        };
      } else {
        const key = sa < sb ? `${sa}||${sb}` : `${sb}||${sa}`;
        const b = crossBySectorPair.get(key);
        const rs = b?.rs ?? [];
        sectorMatrix[sa][sb] = {
          mean_r: mean(rs) !== null ? round6(mean(rs)!) : null,
          pair_count: rs.length,
          median_n_obs: median(b?.obs ?? []),
        };
      }
    }
  }

  // Eigenvalues & Effective Number of Independent Bets (Shannon entropy of eigenvalue spectrum).
  const eigen = symmetricEigenvaluesJacobi(corrFlat, n);
  const rawSum = eigen.eigenvalues.reduce((s, v) => s + v, 0);
  const positiveEigenvalues = eigen.eigenvalues.filter((v) => v > 0);
  const negativeEigenvaluesCount = eigen.eigenvalues.filter((v) => v < 0).length;
  const positiveSum = positiveEigenvalues.reduce((s, v) => s + v, 0);

  let entropy = 0;
  for (const lam of positiveEigenvalues) {
    const p = lam / positiveSum;
    if (p > 0) entropy -= p * Math.log(p);
  }
  const effectiveBets = Math.exp(entropy);

  const topKVarPct = (k: number): number =>
    round4(
      (positiveEigenvalues.slice(0, k).reduce((s, v) => s + v, 0) / Math.max(positiveSum, 1e-12)) *
        100,
    );

  // Least-correlated 20 pairs with n_obs >= 500.
  const leastCorrelatedBySignedR = [...eligibleLeastPairs]
    .sort((a, b) => a.r - b.r || b.n_obs - a.n_obs)
    .slice(0, 20);
  const leastCorrelatedByAbsR = [...eligibleLeastPairs]
    .sort((a, b) => a.abs_r - b.abs_r || b.n_obs - a.n_obs)
    .slice(0, 20);

  const overallMean = mean(allPairRs);
  const overallMedian = median(allPairRs);
  const overallStd = overallMean !== null ? stdDevSample(allPairRs, overallMean) : null;
  const withinMean = mean(withinPairRs);
  const crossMean = mean(crossPairRs);
  const sectorEqualWeightedWithinMean = mean(
    bySector.map((s) => s.within_mean_r).filter((v): v is number => v !== null),
  );

  const output = {
    generated_at: new Date().toISOString(),
    price_basis: 'UNADJUSTED',
    method: 'Daily close-to-close log returns; pairwise Pearson correlation on common observed dates (no forward-fill).',
    warning_corporate_actions:
      'Prices are UNADJUSTED (ShareHub isAdjust is non-functional). Corporate actions (bonus shares, rights issues, cash dividends, splits) will distort close-to-close log returns and resulting correlations.',
    universe: {
      source_panel: 'data/derived/equity-panel-stats.json',
      min_bar_count: MIN_BAR_COUNT,
      symbol_count: n,
      total_possible_pairs: totalPossiblePairs,
      pairs_evaluated: pairsEvaluated,
      pairs_skipped_lt_250_obs: pairsSkippedLt250,
      pairs_skipped_zero_variance: pairsSkippedZeroVar,
      pairs_with_n_obs_gte_500: pairsWithNObsGte500,
      symbols_meta: universeMeta,
    },
    regime_flags_summary: {
      vwap_close_window: { start: VWAP_WINDOW_START, end: VWAP_WINDOW_END },
      pairs_spanning_vwap_close_window: pairsSpanningVwapWindow,
      schema_break_date: SCHEMA_BREAK_DATE,
      pairs_spanning_schema_break_2026_07_23: pairsSpanningSchemaBreak,
    },
    nrb_claim_test: {
      overall_mean_pairwise_r: overallMean !== null ? round6(overallMean) : null,
      overall_median_pairwise_r: overallMedian !== null ? round6(overallMedian) : null,
      overall_std_pairwise_r: overallStd !== null ? round6(overallStd) : null,
      overall_pairs_count: allPairRs.length,
      min_n_obs: allPairNObs.length > 0 ? Math.min(...allPairNObs) : null,
      median_n_obs: median(allPairNObs),
      max_n_obs: allPairNObs.length > 0 ? Math.max(...allPairNObs) : null,
      within_sector_mean_r: withinMean !== null ? round6(withinMean) : null,
      within_sector_equal_weighted_mean_r:
        sectorEqualWeightedWithinMean !== null ? round6(sectorEqualWeightedWithinMean) : null,
      within_sector_pairs_count: withinPairRs.length,
      cross_sector_mean_r: crossMean !== null ? round6(crossMean) : null,
      cross_sector_pairs_count: crossPairRs.length,
      cross_minus_within_delta:
        crossMean !== null && withinMean !== null ? round6(crossMean - withinMean) : null,
      verdict: 'NONE — numbers reported without asserting the NRB claim is confirmed or refuted.',
    },
    sector_correlations: {
      by_sector: bySector,
      sector_matrix: sectorMatrix,
    },
    effective_number_of_bets: {
      formula: 'exp(-sum(p_i * ln(p_i))) where p_i = lambda_i / sum(lambda) over positive eigenvalues',
      matrix_dimension: n,
      skipped_pairs_filled_with_zero: pairsSkippedLt250 + pairsSkippedZeroVar,
      jacobi_sweeps: eigen.sweeps,
      jacobi_converged: eigen.converged,
      max_off_diagonal_residual: eigen.maxOffDiag,
      sum_raw_eigenvalues: round6(rawSum),
      sum_positive_eigenvalues: round6(positiveSum),
      positive_eigenvalues_count: positiveEigenvalues.length,
      negative_eigenvalues_count: negativeEigenvaluesCount,
      min_eigenvalue: round6(eigen.eigenvalues[eigen.eigenvalues.length - 1]),
      max_eigenvalue: round6(eigen.eigenvalues[0]),
      top_10_eigenvalues: eigen.eigenvalues.slice(0, 10).map(round6),
      top_1_explained_variance_pct: topKVarPct(1),
      top_5_explained_variance_pct: topKVarPct(5),
      top_10_explained_variance_pct: topKVarPct(10),
      shannon_entropy: round6(entropy),
      effective_bets_enb: round4(effectiveBets),
      enb_pct_of_universe: round4((effectiveBets / Math.max(n, 1)) * 100),
      note:
        negativeEigenvaluesCount > 0
          ? 'Pairwise-intersection correlation matrix is slightly non-PSD due to differing date overlaps; negative eigenvalues were clipped to 0 when normalizing p_i for Shannon entropy.'
          : 'All eigenvalues are positive (matrix is strictly PSD).',
    },
    least_correlated_pairs_n_gte_500: leastCorrelatedBySignedR,
    least_correlated_pairs_by_abs_r_n_gte_500: leastCorrelatedByAbsR,
    notes: [
      'Read-only analysis on data/; no network requests were made and no source files were modified.',
      'Prices are UNADJUSTED; corporate actions will distort close-to-close log returns.',
      'No forward-filling is performed: pairwise correlations use only the exact intersection of recorded return dates for each pair.',
      'Pairs with n_obs < 250 are skipped; least-correlated rankings require n_obs >= 500.',
      'Every pair overlapping 2025-03-20..2025-09-23 (VWAP-close window) or spanning 2026-07-23 (price schema break) is flagged.',
      'NRB claim test reports measured numbers only, without asserting confirmation or refutation.',
    ],
    matrix: {
      symbols,
      sectors,
      r: rMatrixJson,
      n_obs: nObsMatrixJson,
    },
  };

  mkdirSync(path.dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(output, null, 2) + '\n', 'utf8');

  console.log(
    JSON.stringify({
      wrote: 'data/derived/correlation-matrix.json',
      symbol_count: n,
      pairs_evaluated: pairsEvaluated,
      pairs_skipped_lt_250: pairsSkippedLt250,
      overall_mean_r: output.nrb_claim_test.overall_mean_pairwise_r,
      within_sector_mean_r: output.nrb_claim_test.within_sector_mean_r,
      cross_sector_mean_r: output.nrb_claim_test.cross_sector_mean_r,
      effective_bets_enb: output.effective_number_of_bets.effective_bets_enb,
      negative_eigenvalues: negativeEigenvaluesCount,
      jacobi_converged: eigen.converged,
      pairs_spanning_vwap: pairsSpanningVwapWindow,
      pairs_spanning_schema_break: pairsSpanningSchemaBreak,
    }),
  );
}

main();
