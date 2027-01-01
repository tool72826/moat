import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildInputSnapshot } from './lib/input-snapshot.ts';

const MIN_BAR_COUNT = 750;
const VWAP_WINDOW_START = '2025-03-20';
const VWAP_WINDOW_END = '2025-09-22'; // A86: reverted to LTP on 2025-09-23 (last VWAP trading day 2025-09-18; inclusive <= VWAP_WINDOW_END)
const SCHEMA_BREAK_DATE = '2026-07-23';
const LIQUIDATION_POSITION_RS = 500_000;
const TARGET_PORTFOLIO_SIZES_RS = [1_000_000, 5_000_000, 20_000_000] as const;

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

interface PriceFileShape {
  date?: string;
  schema_version?: string;
  rows?: Array<Record<string, unknown>>;
}

interface DailyBar {
  date: string | null;
  close: number | null;
}

interface DailyHistoryFile {
  symbol?: string;
  bars?: DailyBar[];
}

interface CapacityRow {
  symbol: string;
  sector: string;
  status: string | null;
  bar_count: number;
  turnover_obs_count: number;
  median_daily_turnover: number | null;
  p10_daily_turnover: number | null;
  max_position_at_1pct_adv: number | null;
  max_position_at_5pct_adv: number | null;
  days_to_liquidate_500k: number | null;
  eligible_for_capacity: boolean;
  exclusion_reason: string | null;
}

interface SectorCompositionRow {
  sector: string;
  count: number;
  pct_of_subset: number;
  universe_sector_total: number;
  pct_of_universe_sector_kept: number;
}

function safeSymbolFilename(symbol: string): string {
  return symbol.replace(/[^A-Za-z0-9._-]/g, '_');
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 1e4) / 1e4;
}

function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

function parseFiniteNumber(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw === 'string') {
    const cleaned = raw.replace(/,/g, '').trim();
    if (!cleaned) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function percentileLinear(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 1) return sorted[0];
  const idx = p * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return sorted[lo] + (idx - lo) * (sorted[hi] - sorted[lo]);
}

function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  let sum = 0;
  for (let i = 0; i < values.length; i++) sum += values[i];
  return sum / values.length;
}

/**
 * Load daily turnover samples exclusively from data/prices/*.json,
 * supporting both viking303 CSV (Symbol/Turnover) and ShareHub live v1 (symbol/turnover)
 * schemas, deduplicated by symbol|trading_date.
 */
function loadTurnoverBySymbol(pricesDir: string): {
  turnoverBySymbol: Map<string, number[]>;
  filesScanned: number;
  firstDate: string | null;
  lastDate: string | null;
  duplicateRowsSkipped: number;
  nullTurnoverRowsSkipped: number;
} {
  const turnoverBySymbol = new Map<string, number[]>();
  const seenSymbolDate = new Set<string>();
  if (!existsSync(pricesDir)) {
    return {
      turnoverBySymbol,
      filesScanned: 0,
      firstDate: null,
      lastDate: null,
      duplicateRowsSkipped: 0,
      nullTurnoverRowsSkipped: 0,
    };
  }

  const files = readdirSync(pricesDir)
    .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
    .sort();

  const datesSeen = new Set<string>();
  let duplicateRowsSkipped = 0;
  let nullTurnoverRowsSkipped = 0;

  for (const file of files) {
    const fileDate = file.slice(0, 10);
    let parsed: PriceFileShape;
    try {
      parsed = JSON.parse(readFileSync(path.join(pricesDir, file), 'utf8')) as PriceFileShape;
    } catch {
      continue;
    }
    const rows = Array.isArray(parsed.rows) ? parsed.rows : [];
    for (const row of rows) {
      const symRaw = row.symbol ?? row.Symbol;
      if (typeof symRaw !== 'string' || !symRaw.trim()) continue;
      const symbol = symRaw.trim().toUpperCase();

      const rowDateRaw = row.date ?? row.Date ?? parsed.date ?? fileDate;
      const tradingDate =
        typeof rowDateRaw === 'string' && /^\d{4}-\d{2}-\d{2}/.test(rowDateRaw.trim())
          ? rowDateRaw.trim().slice(0, 10)
          : fileDate;

      const dedupKey = `${symbol}|${tradingDate}`;
      if (seenSymbolDate.has(dedupKey)) {
        duplicateRowsSkipped++;
        continue;
      }
      seenSymbolDate.add(dedupKey);

      const turnover = parseFiniteNumber(row.turnover ?? row.Turnover);
      if (turnover === null) {
        nullTurnoverRowsSkipped++;
        continue;
      }

      datesSeen.add(tradingDate);
      let list = turnoverBySymbol.get(symbol);
      if (!list) {
        list = [];
        turnoverBySymbol.set(symbol, list);
      }
      list.push(turnover);
    }
  }

  const sortedDates = Array.from(datesSeen).sort();
  return {
    turnoverBySymbol,
    filesScanned: files.length,
    firstDate: sortedDates[0] ?? null,
    lastDate: sortedDates[sortedDates.length - 1] ?? null,
    duplicateRowsSkipped,
    nullTurnoverRowsSkipped,
  };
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

function buildSectorComposition(
  subsetSectors: string[],
  universeSectorCounts: Map<string, number>,
): {
  breakdown: SectorCompositionRow[];
  distinct_sectors_count: number;
  largest_sector: string | null;
  largest_sector_share_pct: number;
  top_3_sectors_share_pct: number;
  sector_hhi: number;
} {
  const counts = new Map<string, number>();
  for (const s of subsetSectors) {
    counts.set(s, (counts.get(s) ?? 0) + 1);
  }
  const total = subsetSectors.length;
  const breakdown: SectorCompositionRow[] = Array.from(counts.entries())
    .map(([sector, count]) => {
      const universeTotal = universeSectorCounts.get(sector) ?? 0;
      return {
        sector,
        count,
        pct_of_subset: total > 0 ? round2((count / total) * 100) : 0,
        universe_sector_total: universeTotal,
        pct_of_universe_sector_kept: universeTotal > 0 ? round2((count / universeTotal) * 100) : 0,
      };
    })
    .sort((a, b) => b.count - a.count || a.sector.localeCompare(b.sector));

  const hhi =
    total > 0
      ? breakdown.reduce((sum, row) => {
          const share = row.count / total;
          return sum + share * share;
        }, 0)
      : 0;

  const top3Count = breakdown.slice(0, 3).reduce((s, r) => s + r.count, 0);

  return {
    breakdown,
    distinct_sectors_count: breakdown.length,
    largest_sector: breakdown[0]?.sector ?? null,
    largest_sector_share_pct: breakdown[0]?.pct_of_subset ?? 0,
    top_3_sectors_share_pct: total > 0 ? round2((top3Count / total) * 100) : 0,
    sector_hhi: round4(hhi),
  };
}

function computeBalancedPanelEnb(
  subsetSymbols: string[],
  returnsBySymbol: Map<string, Map<string, number>>,
  allDatesSorted: string[],
  sectorBySymbol: Map<string, string>,
) {
  const k = subsetSymbols.length;
  if (k === 0) {
    return {
      subset_size: 0,
      n_obs_common: 0,
      first_common_date: null,
      last_common_date: null,
      vwap_window_obs_in_common_dates: 0,
      spans_schema_break_2026_07_23: false,
      overall_mean_pairwise_r: null,
      within_sector_mean_r: null,
      cross_sector_mean_r: null,
      cross_minus_within_delta: null,
      eigenvalue_validity: {
        is_computable: false,
        is_psd: false,
        is_full_rank: false,
        reason: 'empty_subset',
      },
      enb: null,
    };
  }

  // Exact common return-date intersection across ALL k symbols in this subset.
  const commonDates: string[] = [];
  for (const dt of allDatesSorted) {
    let presentAll = true;
    for (let i = 0; i < k; i++) {
      if (!returnsBySymbol.get(subsetSymbols[i])?.has(dt)) {
        presentAll = false;
        break;
      }
    }
    if (presentAll) commonDates.push(dt);
  }

  const m = commonDates.length;
  const vwapObs = commonDates.filter((dt) => dt >= VWAP_WINDOW_START && dt <= VWAP_WINDOW_END).length;
  const spansSchemaBreak =
    m > 0 && commonDates[0] < SCHEMA_BREAK_DATE && commonDates[m - 1] >= SCHEMA_BREAK_DATE;

  if (k < 2 || m < 2) {
    return {
      subset_size: k,
      n_obs_common: m,
      first_common_date: commonDates[0] ?? null,
      last_common_date: commonDates[m - 1] ?? null,
      vwap_window_obs_in_common_dates: vwapObs,
      spans_schema_break_2026_07_23: spansSchemaBreak,
      overall_mean_pairwise_r: null,
      within_sector_mean_r: null,
      cross_sector_mean_r: null,
      cross_minus_within_delta: null,
      eigenvalue_validity: {
        is_computable: false,
        is_psd: false,
        is_full_rank: false,
        reason: k < 2 ? 'fewer_than_2_symbols' : 'fewer_than_2_common_dates',
      },
      enb: null,
    };
  }

  // Build standardized return series (z-scores) on the shared date set for fast exact Pearson r.
  const zSeries: Float64Array[] = [];
  const sectors: string[] = [];
  let zeroVarianceCount = 0;
  for (let i = 0; i < k; i++) {
    const sym = subsetSymbols[i];
    sectors.push(sectorBySymbol.get(sym) ?? 'Unknown');
    const rMap = returnsBySymbol.get(sym)!;
    const raw = new Float64Array(m);
    let sum = 0;
    for (let t = 0; t < m; t++) {
      const v = rMap.get(commonDates[t])!;
      raw[t] = v;
      sum += v;
    }
    const avg = sum / m;
    let sumSq = 0;
    for (let t = 0; t < m; t++) {
      const d = raw[t] - avg;
      raw[t] = d;
      sumSq += d * d;
    }
    const norm = Math.sqrt(sumSq);
    if (norm === 0 || !Number.isFinite(norm)) {
      zeroVarianceCount++;
      zSeries.push(new Float64Array(m));
    } else {
      for (let t = 0; t < m; t++) raw[t] /= norm;
      zSeries.push(raw);
    }
  }

  const corrFlat = new Float64Array(k * k);
  for (let i = 0; i < k; i++) corrFlat[i * k + i] = 1;

  const allRs: number[] = [];
  const withinRs: number[] = [];
  const crossRs: number[] = [];

  for (let i = 0; i < k - 1; i++) {
    const zi = zSeries[i];
    for (let j = i + 1; j < k; j++) {
      const zj = zSeries[j];
      let dot = 0;
      for (let t = 0; t < m; t++) dot += zi[t] * zj[t];
      const r = Math.max(-1, Math.min(1, dot));
      corrFlat[i * k + j] = r;
      corrFlat[j * k + i] = r;
      allRs.push(r);
      if (sectors[i] === sectors[j]) withinRs.push(r);
      else crossRs.push(r);
    }
  }

  const eigen = symmetricEigenvaluesJacobi(corrFlat, k);
  const tolNeg = -1e-9;
  const negativeCount = eigen.eigenvalues.filter((v) => v < tolNeg).length;
  const nearZeroCount = eigen.eigenvalues.filter((v) => Math.abs(v) <= 1e-9).length;
  const positiveEigenvalues = eigen.eigenvalues.filter((v) => v > 0);
  const rawSum = eigen.eigenvalues.reduce((s, v) => s + v, 0);
  const positiveSum = positiveEigenvalues.reduce((s, v) => s + v, 0);

  let entropy = 0;
  for (const lam of positiveEigenvalues) {
    const p = lam / positiveSum;
    if (p > 0) entropy -= p * Math.log(p);
  }
  const effectiveBets = Math.exp(entropy);

  const topKVarPct = (topK: number): number =>
    round4(
      (positiveEigenvalues.slice(0, topK).reduce((s, v) => s + v, 0) / Math.max(positiveSum, 1e-12)) *
        100,
    );

  const overallMean = mean(allRs);
  const withinMean = mean(withinRs);
  const crossMean = mean(crossRs);
  const isPsd = negativeCount === 0 && zeroVarianceCount === 0;
  const isFullRank = m > k && eigen.eigenvalues[k - 1] > 1e-9;

  return {
    subset_size: k,
    n_obs_common: m,
    first_common_date: commonDates[0],
    last_common_date: commonDates[m - 1],
    vwap_window_obs_in_common_dates: vwapObs,
    spans_schema_break_2026_07_23: spansSchemaBreak,
    overall_mean_pairwise_r: overallMean !== null ? round6(overallMean) : null,
    within_sector_mean_r: withinMean !== null ? round6(withinMean) : null,
    within_sector_pairs_count: withinRs.length,
    cross_sector_mean_r: crossMean !== null ? round6(crossMean) : null,
    cross_sector_pairs_count: crossRs.length,
    cross_minus_within_delta:
      crossMean !== null && withinMean !== null ? round6(crossMean - withinMean) : null,
    eigenvalue_validity: {
      is_computable: true,
      is_psd: isPsd,
      is_full_rank: isFullRank,
      zero_variance_symbols_count: zeroVarianceCount,
      negative_eigenvalues_count: negativeCount,
      near_zero_eigenvalues_count: nearZeroCount,
      min_eigenvalue: round6(eigen.eigenvalues[eigen.eigenvalues.length - 1]),
      max_eigenvalue: round6(eigen.eigenvalues[0]),
      jacobi_converged: eigen.converged,
      max_off_diagonal_residual: eigen.maxOffDiag,
      reason: isPsd
        ? isFullRank
          ? 'Strictly positive-definite balanced-panel correlation matrix (n_obs_common > subset_size).'
          : 'Positive semi-definite balanced-panel correlation matrix with near-zero eigenvalues (rank-deficient: n_obs_common <= subset_size).'
        : 'Negative eigenvalue beyond numerical tolerance (-1e-9) detected.',
    },
    enb: {
      matrix_dimension: k,
      sum_raw_eigenvalues: round6(rawSum),
      sum_positive_eigenvalues: round6(positiveSum),
      positive_eigenvalues_count: positiveEigenvalues.length,
      negative_eigenvalues_count: negativeCount,
      top_10_eigenvalues: eigen.eigenvalues.slice(0, 10).map(round6),
      top_1_explained_variance_pct: topKVarPct(1),
      top_5_explained_variance_pct: topKVarPct(5),
      top_10_explained_variance_pct: topKVarPct(10),
      shannon_entropy: round6(entropy),
      effective_bets_enb: round4(effectiveBets),
      enb_pct_of_subset: round4((effectiveBets / Math.max(k, 1)) * 100),
      eigenvalues: eigen.eigenvalues.map(round6),
    },
  };
}

function main(): void {
  const root = process.cwd();
  const panelPath = path.join(root, 'data', 'derived', 'equity-panel-stats.json');
  const masterPath = path.join(root, 'data', 'securities', 'master.json');
  const pricesDir = path.join(root, 'data', 'prices');
  const dailyDir = path.join(root, 'data', 'history', 'daily');
  const outPath = path.join(root, 'data', 'derived', 'capacity-universe.json');

  const panel = JSON.parse(readFileSync(panelPath, 'utf8')) as EquityPanelStatsFile;
  const master = JSON.parse(readFileSync(masterPath, 'utf8')) as MasterFile;

  const sectorBySymbol = new Map<string, string>();
  const statusBySymbol = new Map<string, string | null>();
  for (const sec of Array.isArray(master.securities) ? master.securities : []) {
    if (!sec?.symbol) continue;
    const sym = sec.symbol.trim().toUpperCase();
    sectorBySymbol.set(
      sym,
      typeof sec.sector === 'string' && sec.sector.trim() ? sec.sector.trim() : 'Unknown',
    );
    statusBySymbol.set(sym, sec.status ?? null);
  }

  const universeRows = (Array.isArray(panel.equities) ? panel.equities : [])
    .filter((row) => row.instrument_class === 'equity' && row.bar_count >= MIN_BAR_COUNT)
    .sort((a, b) => a.symbol.localeCompare(b.symbol));

  const priceStats = loadTurnoverBySymbol(pricesDir);

  // Build per-equity capacity metrics using data/prices/*.json turnover ONLY.
  // zero_volume_pct is intentionally never read or used.
  const capacityRows: CapacityRow[] = [];
  const excludedSymbols: Array<{
    symbol: string;
    sector: string;
    status: string | null;
    bar_count: number;
    turnover_obs_count: number;
    median_daily_turnover: number | null;
    reason: string;
  }> = [];

  for (const row of universeRows) {
    const symbol = row.symbol.trim().toUpperCase();
    const sector = sectorBySymbol.get(symbol) ?? 'Unknown';
    const status = statusBySymbol.get(symbol) ?? row.status ?? null;
    const samples = priceStats.turnoverBySymbol.get(symbol) ?? [];
    const medRaw = percentileLinear(samples, 0.5);
    const p10Raw = percentileLinear(samples, 0.1);

    let exclusionReason: string | null = null;
    if (medRaw === null) {
      exclusionReason = 'missing_turnover_in_data_prices';
    } else if (medRaw <= 0) {
      exclusionReason = 'non_positive_median_turnover';
    }

    const eligible = exclusionReason === null;
    const maxPos1Pct = medRaw !== null && medRaw >= 0 ? round2(0.01 * medRaw) : null;
    const maxPos5Pct = medRaw !== null && medRaw >= 0 ? round2(0.05 * medRaw) : null;
    const daysToLiq500k =
      medRaw !== null && medRaw > 0 ? round2(LIQUIDATION_POSITION_RS / (0.05 * medRaw)) : null;

    capacityRows.push({
      symbol,
      sector,
      status,
      bar_count: row.bar_count,
      turnover_obs_count: samples.length,
      median_daily_turnover: medRaw !== null ? round2(medRaw) : null,
      p10_daily_turnover: p10Raw !== null ? round2(p10Raw) : null,
      max_position_at_1pct_adv: maxPos1Pct,
      max_position_at_5pct_adv: maxPos5Pct,
      days_to_liquidate_500k: daysToLiq500k,
      eligible_for_capacity: eligible,
      exclusion_reason: exclusionReason,
    });

    if (!eligible) {
      excludedSymbols.push({
        symbol,
        sector,
        status,
        bar_count: row.bar_count,
        turnover_obs_count: samples.length,
        median_daily_turnover: medRaw !== null ? round2(medRaw) : null,
        reason: exclusionReason!,
      });
    }
  }

  // Load close-to-close log return maps for all 219 symbols (no forward-filling).
  const returnsBySymbol = new Map<string, Map<string, number>>();
  const allDatesSet = new Set<string>();

  for (const row of capacityRows) {
    const filePath = path.join(dailyDir, `${safeSymbolFilename(row.symbol)}.json`);
    if (!existsSync(filePath)) continue;
    const history = JSON.parse(readFileSync(filePath, 'utf8')) as DailyHistoryFile;
    const bars = Array.isArray(history.bars) ? [...history.bars] : [];
    bars.sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''));

    const validBars: Array<{ date: string; close: number }> = [];
    const seenDates = new Set<string>();
    for (const bar of bars) {
      if (typeof bar.date !== 'string' || !bar.date) continue;
      if (seenDates.has(bar.date)) continue;
      if (typeof bar.close !== 'number' || !Number.isFinite(bar.close) || bar.close <= 0) continue;
      seenDates.add(bar.date);
      validBars.push({ date: bar.date, close: bar.close });
    }

    const rMap = new Map<string, number>();
    for (let i = 1; i < validBars.length; i++) {
      const lr = Math.log(validBars[i].close / validBars[i - 1].close);
      if (!Number.isFinite(lr)) continue;
      const dt = validBars[i].date;
      rMap.set(dt, lr);
      allDatesSet.add(dt);
    }
    returnsBySymbol.set(row.symbol, rMap);
  }

  const allDatesSorted = Array.from(allDatesSet).sort();

  // Universe sector counts (all 219) and balanced-panel reference ENB.
  const universeSectorCounts = new Map<string, number>();
  for (const row of capacityRows) {
    universeSectorCounts.set(row.sector, (universeSectorCounts.get(row.sector) ?? 0) + 1);
  }
  const fullUniverseSectorComp = buildSectorComposition(
    capacityRows.map((r) => r.sector),
    universeSectorCounts,
  );
  const fullUniverseBalanced = computeBalancedPanelEnb(
    capacityRows.map((r) => r.symbol),
    returnsBySymbol,
    allDatesSorted,
    sectorBySymbol,
  );
  const refEnb = fullUniverseBalanced.enb?.effective_bets_enb ?? null;

  // Eligible symbols sorted descending by max_position_at_5pct_adv (exact unrounded value computed from median).
  const eligibleRows = capacityRows
    .filter((r) => r.eligible_for_capacity && r.max_position_at_5pct_adv !== null)
    .sort(
      (a, b) =>
        b.max_position_at_5pct_adv! - a.max_position_at_5pct_adv! ||
        a.symbol.localeCompare(b.symbol),
    );

  // Target portfolio equal-weight capacity subsets:
  // Largest k such that the k-th most liquid name can hold an equal-weight slot (P / k) at <= 5% ADV:
  // i.e. c_k >= P / k  <=>  k * c_k >= P.
  const portfolios = TARGET_PORTFOLIO_SIZES_RS.map((targetRs) => {
    let bestK = 0;
    for (let k = 1; k <= eligibleRows.length; k++) {
      const capK = eligibleRows[k - 1].max_position_at_5pct_adv!;
      if (k * capK >= targetRs) {
        bestK = k;
      }
    }

    const included = eligibleRows.slice(0, bestK);
    const excludedForSize = eligibleRows.slice(bestK);
    const slotSizeRs = bestK > 0 ? round2(targetRs / bestK) : null;
    const minCap = bestK > 0 ? included[bestK - 1].max_position_at_5pct_adv! : null;
    const maxCap = bestK > 0 ? included[0].max_position_at_5pct_adv! : null;
    const medTurnoverIncluded = percentileLinear(
      included.map((r) => r.median_daily_turnover!),
      0.5,
    );
    const p10StressPassCount =
      slotSizeRs !== null
        ? included.filter((r) => r.p10_daily_turnover !== null && 0.05 * r.p10_daily_turnover >= slotSizeRs)
            .length
        : 0;

    const includedSymbols = included.map((r) => r.symbol);
    const sectorComp = buildSectorComposition(
      included.map((r) => r.sector),
      universeSectorCounts,
    );
    const balancedPanel = computeBalancedPanelEnb(
      includedSymbols,
      returnsBySymbol,
      allDatesSorted,
      sectorBySymbol,
    );
    const achievableEnb = balancedPanel.enb?.effective_bets_enb ?? null;

    return {
      target_portfolio_size_rs: targetRs,
      target_label: `Rs ${targetRs / 1_000_000}M`,
      participation_limit_pct_adv: 5,
      sizing_rule: 'max k such that top-k names each satisfy max_position_at_5pct_adv >= target_portfolio_size_rs / k',
      eligible_names_count: bestK,
      excluded_by_capacity_count: excludedForSize.length,
      excluded_by_missing_or_invalid_turnover_count: excludedSymbols.length,
      equal_weight_slot_rs: slotSizeRs,
      binding_name: bestK > 0 ? included[bestK - 1].symbol : null,
      binding_max_position_at_5pct_adv_rs: minCap,
      binding_total_equal_weight_capacity_rs: bestK > 0 && minCap !== null ? round2(bestK * minCap) : null,
      max_included_max_position_at_5pct_adv_rs: maxCap,
      median_turnover_of_subset_rs: medTurnoverIncluded !== null ? round2(medTurnoverIncluded) : null,
      p10_worst_day_stress_pass_count: p10StressPassCount,
      p10_worst_day_stress_fail_count: bestK - p10StressPassCount,
      achievable_enb: achievableEnb,
      delta_enb_vs_full_universe_balanced:
        achievableEnb !== null && refEnb !== null ? round4(achievableEnb - refEnb) : null,
      pct_of_full_universe_enb_retained:
        achievableEnb !== null && refEnb !== null && refEnb > 0
          ? round2((achievableEnb / refEnb) * 100)
          : null,
      sector_composition: sectorComp,
      balanced_panel_enb: balancedPanel,
      symbols_included: includedSymbols,
    };
  });

  // Sort output equities descending by median_daily_turnover (nulls last).
  const equitiesSorted = [...capacityRows].sort((a, b) => {
    if (a.median_daily_turnover === null && b.median_daily_turnover === null) {
      return a.symbol.localeCompare(b.symbol);
    }
    if (a.median_daily_turnover === null) return 1;
    if (b.median_daily_turnover === null) return -1;
    return b.median_daily_turnover - a.median_daily_turnover || a.symbol.localeCompare(b.symbol);
  });

  const medTurnovers = eligibleRows.map((r) => r.median_daily_turnover!);
  const p10Turnovers = eligibleRows
    .map((r) => r.p10_daily_turnover)
    .filter((v): v is number => v !== null);
  const daysToLiqValues = eligibleRows
    .map((r) => r.days_to_liquidate_500k)
    .filter((v): v is number => v !== null);

  const sideBySide = [
    {
      label: 'Full 219 universe (unconstrained balanced panel)',
      target_portfolio_size_rs: null,
      names_count: capacityRows.length,
      equal_weight_slot_rs: null,
      n_obs_common: fullUniverseBalanced.n_obs_common,
      enb: refEnb,
      enb_pct_of_subset: fullUniverseBalanced.enb?.enb_pct_of_subset ?? null,
      is_psd: fullUniverseBalanced.eigenvalue_validity.is_psd,
      negative_eigenvalues_count: fullUniverseBalanced.enb?.negative_eigenvalues_count ?? null,
      distinct_sectors: fullUniverseSectorComp.distinct_sectors_count,
      largest_sector: fullUniverseSectorComp.largest_sector,
      largest_sector_share_pct: fullUniverseSectorComp.largest_sector_share_pct,
      sector_hhi: fullUniverseSectorComp.sector_hhi,
    },
    ...portfolios.map((p) => ({
      label: p.target_label,
      target_portfolio_size_rs: p.target_portfolio_size_rs,
      names_count: p.eligible_names_count,
      equal_weight_slot_rs: p.equal_weight_slot_rs,
      n_obs_common: p.balanced_panel_enb.n_obs_common,
      enb: p.achievable_enb,
      enb_pct_of_subset: p.balanced_panel_enb.enb?.enb_pct_of_subset ?? null,
      is_psd: p.balanced_panel_enb.eigenvalue_validity.is_psd,
      negative_eigenvalues_count: p.balanced_panel_enb.enb?.negative_eigenvalues_count ?? null,
      distinct_sectors: p.sector_composition.distinct_sectors_count,
      largest_sector: p.sector_composition.largest_sector,
      largest_sector_share_pct: p.sector_composition.largest_sector_share_pct,
      sector_hhi: p.sector_composition.sector_hhi,
      p10_stress_pass_count: p.p10_worst_day_stress_pass_count,
    })),
  ];

  const output = {
    generated_at: new Date().toISOString(),
    price_basis: 'UNADJUSTED',
    input_snapshot: buildInputSnapshot({
      inputPaths: [
        'data/derived/equity-panel-stats.json',
        'data/securities/master.json',
        'data/history/daily',
        'data/prices',
      ],
    }),
    read_only_sources: {
      panel_stats: 'data/derived/equity-panel-stats.json',
      securities_master: 'data/securities/master.json',
      daily_history_dir: 'data/history/daily/',
      prices_dir: 'data/prices/',
      price_files_scanned: priceStats.filesScanned,
      price_date_range: { first_date: priceStats.firstDate, last_date: priceStats.lastDate },
      duplicate_symbol_date_rows_skipped: priceStats.duplicateRowsSkipped,
      null_turnover_rows_skipped: priceStats.nullTurnoverRowsSkipped,
    },
    rules: [
      'Read-only analysis on data/; no network requests and no modification of source files.',
      'Turnover is sourced exclusively from data/prices/*.json (deduplicated by symbol|trading_date).',
      'Null or non-positive turnover stays null and is excluded from capacity subsets with an explicit reason.',
      'zero_volume_pct is NEVER used as a liquidity proxy (it is 0 for every name because the source omits non-trading days).',
      'Equal-weight portfolio capacity finds the largest subset of size k such that every included name holds slot P/k <= 5% of median daily turnover (equivalently k * c_k >= P).',
      'ENB is recomputed via cyclic Jacobi eigendecomposition on the balanced-panel common return-date intersection of ONLY each liquid subset (unadjusted close-to-close log returns, no forward-fill).',
    ],
    universe_summary: {
      total_symbols: capacityRows.length,
      eligible_with_positive_turnover: eligibleRows.length,
      excluded_count: excludedSymbols.length,
      median_daily_turnover_distribution: {
        p10: percentileLinear(medTurnovers, 0.1) !== null ? round2(percentileLinear(medTurnovers, 0.1)!) : null,
        p25: percentileLinear(medTurnovers, 0.25) !== null ? round2(percentileLinear(medTurnovers, 0.25)!) : null,
        p50: percentileLinear(medTurnovers, 0.5) !== null ? round2(percentileLinear(medTurnovers, 0.5)!) : null,
        p75: percentileLinear(medTurnovers, 0.75) !== null ? round2(percentileLinear(medTurnovers, 0.75)!) : null,
        p90: percentileLinear(medTurnovers, 0.9) !== null ? round2(percentileLinear(medTurnovers, 0.9)!) : null,
      },
      p10_daily_turnover_median_across_universe:
        percentileLinear(p10Turnovers, 0.5) !== null ? round2(percentileLinear(p10Turnovers, 0.5)!) : null,
      days_to_liquidate_500k_distribution: {
        min: daysToLiqValues.length > 0 ? round2(Math.min(...daysToLiqValues)) : null,
        p50: percentileLinear(daysToLiqValues, 0.5) !== null ? round2(percentileLinear(daysToLiqValues, 0.5)!) : null,
        p90: percentileLinear(daysToLiqValues, 0.9) !== null ? round2(percentileLinear(daysToLiqValues, 0.9)!) : null,
        max: daysToLiqValues.length > 0 ? round2(Math.max(...daysToLiqValues)) : null,
      },
    },
    side_by_side: sideBySide,
    full_universe_sector_composition: fullUniverseSectorComp,
    full_universe_balanced_panel_reference: {
      ...fullUniverseBalanced,
      enb: fullUniverseBalanced.enb
        ? {
            ...fullUniverseBalanced.enb,
            // omit full 219 spectrum duplicate; stored in correlation-robustness.json
            eigenvalues_count: fullUniverseBalanced.enb.eigenvalues.length,
            eigenvalues: undefined,
          }
        : null,
    },
    portfolios,
    excluded_symbols: excludedSymbols,
    equities: equitiesSorted,
  };

  mkdirSync(path.dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(output, null, 2) + '\n', 'utf8');

  console.log(
    JSON.stringify({
      wrote: 'data/derived/capacity-universe.json',
      price_files_scanned: priceStats.filesScanned,
      price_date_range: [priceStats.firstDate, priceStats.lastDate],
      total_symbols: capacityRows.length,
      eligible: eligibleRows.length,
      excluded: excludedSymbols.length,
      side_by_side: sideBySide,
    }),
  );
}

main();
