import { NepseStock } from '../data/nepseData';

export type CorrelationStrength =
  | 'VERY_STRONG'
  | 'STRONG'
  | 'MODERATE'
  | 'WEAK'
  | 'INVERSE'
  | 'INSUFFICIENT_DATA';

export interface PairCorrelationStats {
  r: number | null;
  n: number;
  ci95Low: number | null;
  ci95High: number | null;
  status: 'OK' | 'INSUFFICIENT_DATA';
}

export interface PeerCorrelationItem {
  peerSymbol: string;
  peerName: string;
  correlation: number | null;
  rSquared: number | null;
  nObs: number;
  ci95Low: number | null;
  ci95High: number | null;
  insufficientData: boolean;
  strength: CorrelationStrength;
  strengthLabel: string;
  color: string;
  rationale: string;
  isTargetStock: boolean;
  peerStock: NepseStock;
}

export interface SectorCorrelationMatrixResult {
  sector: string;
  symbols: string[];
  stocks: NepseStock[];
  matrix: Array<Array<number | null>>;
  sampleSizeMatrix: number[][];
  ci95Matrix: Array<Array<[number | null, number | null]>>;
  windowLabel: string;
  targetStockCorrelations: PeerCorrelationItem[];
  meanSectorCorrelation: number | null;
  highestCorrelatedPeer: PeerCorrelationItem | null;
  lowestCorrelatedPeer: PeerCorrelationItem | null;
}

/**
 * Computes Fisher z-transform 95% confidence interval for Pearson r.
 * Returns [null, null] when n <= 3 or |r| >= 1 (standard error undefined).
 */
export function computeFisherCi95(r: number, n: number): [number | null, number | null] {
  if (!Number.isFinite(r) || n <= 3 || Math.abs(r) >= 1) {
    return [null, null];
  }
  const z = 0.5 * Math.log((1 + r) / (1 - r));
  const se = 1 / Math.sqrt(n - 3);
  const margin = 1.959963984540054 * se;
  const low = Math.tanh(z - margin);
  const high = Math.tanh(z + margin);
  return [
    Math.max(-1.0, Math.min(1.0, Math.round(low * 1000) / 1000)),
    Math.max(-1.0, Math.min(1.0, Math.round(high * 1000) / 1000))
  ];
}

/**
 * Calculates Pearson correlation coefficient between date-aligned return series
 * over their longest common observed date history (no interpolation or forward-fill).
 * Returns r: null (never 0) when n < 3 or denominator === 0.
 */
export function calculateAlignedPearson(
  seriesA: Array<{ date: string; price: number }>,
  seriesB: Array<{ date: string; price: number }>
): PairCorrelationStats {
  const sortedA = [...seriesA]
    .filter((pt) => pt.date && Number.isFinite(pt.price) && pt.price > 0)
    .sort((a, b) => a.date.localeCompare(b.date));
  const sortedB = [...seriesB]
    .filter((pt) => pt.date && Number.isFinite(pt.price) && pt.price > 0)
    .sort((a, b) => a.date.localeCompare(b.date));

  const mapA = new Map<string, number>();
  for (let i = 1; i < sortedA.length; i++) {
    const prev = sortedA[i - 1].price;
    const curr = sortedA[i].price;
    if (prev > 0) mapA.set(sortedA[i].date, (curr - prev) / prev);
  }

  const x: number[] = [];
  const y: number[] = [];
  for (let i = 1; i < sortedB.length; i++) {
    const prev = sortedB[i - 1].price;
    const curr = sortedB[i].price;
    const retA = mapA.get(sortedB[i].date);
    if (retA !== undefined && prev > 0) {
      x.push(retA);
      y.push((curr - prev) / prev);
    }
  }

  const n = x.length;
  if (n < 3) {
    return { r: null, n, ci95Low: null, ci95High: null, status: 'INSUFFICIENT_DATA' };
  }

  const meanX = x.reduce((a, b) => a + b, 0) / n;
  const meanY = y.reduce((a, b) => a + b, 0) / n;

  let numerator = 0;
  let denomX = 0;
  let denomY = 0;

  for (let i = 0; i < n; i++) {
    const diffX = x[i] - meanX;
    const diffY = y[i] - meanY;
    numerator += diffX * diffY;
    denomX += diffX * diffX;
    denomY += diffY * diffY;
  }

  const denominator = Math.sqrt(denomX * denomY);
  if (denominator === 0) {
    return { r: null, n, ci95Low: null, ci95High: null, status: 'INSUFFICIENT_DATA' };
  }

  const rawR = Math.max(-1.0, Math.min(1.0, numerator / denominator));
  const [ci95Low, ci95High] = computeFisherCi95(rawR, n);
  const r = Math.round(rawR * 100) / 100;
  return { r, n, ci95Low, ci95High, status: 'OK' };
}

export function getCorrelationStrength(r: number | null): {
  strength: CorrelationStrength;
  label: string;
  color: string;
} {
  if (r === null || !Number.isFinite(r)) {
    return { strength: 'INSUFFICIENT_DATA', label: 'INSUFFICIENT_DATA', color: '#64748b' };
  }
  if (r >= 0.8) {
    return { strength: 'VERY_STRONG', label: 'Very Strong Co-Movement', color: '#10b981' };
  }
  if (r >= 0.6) {
    return { strength: 'STRONG', label: 'Strong Positive Correlation', color: '#34d399' };
  }
  if (r >= 0.35) {
    return { strength: 'MODERATE', label: 'Moderate Correlation', color: '#38bdf8' };
  }
  if (r >= 0.0) {
    return { strength: 'WEAK', label: 'Weak / Decorrelated', color: '#94a3b8' };
  }
  return { strength: 'INVERSE', label: 'Negative / Inverse Movement', color: '#f87171' };
}

function getPairRationale(sector: string, r: number | null, nObs: number): string {
  if (r === null) {
    return `INSUFFICIENT_DATA (n=${nObs}): fewer than 3 common return observations or zero price variance.`;
  }
  if (r >= 0.7) {
    return `High observed return co-movement across n=${nObs} common dates (${sector} shared drivers).`;
  }
  if (r >= 0.4) {
    return `Moderate observed co-movement over n=${nObs} common dates within ${sector}.`;
  }
  if (r < 0) {
    return `Inverse return trajectory over n=${nObs} common dates relative to ${sector} peer.`;
  }
  return `Low observed correlation over n=${nObs} common dates relative to ${sector} peer.`;
}

function pickLongestHistory(
  primary?: Array<{ date: string; price: number }>,
  fallback?: Array<{ date: string; price: number }>
): Array<{ date: string; price: number }> {
  const a = primary || [];
  const b = fallback || [];
  return b.length > a.length ? b : a;
}

/**
 * Computes complete sector correlation matrix using the longest common observed
 * closing price history available for each pair (no forward-fill or interpolation).
 */
export function computeSectorCorrelationMatrix(
  targetStock: NepseStock,
  allStocks: NepseStock[],
  historyMap: Record<string, Array<{ date: string; price: number }>> = {}
): SectorCorrelationMatrixResult {
  const sector = targetStock.sector;
  let sectorStocks = allStocks.filter((s) => s.sector === sector);

  if (!sectorStocks.some((s) => s.symbol === targetStock.symbol)) {
    sectorStocks.unshift(targetStock);
  }

  // Prioritize highest-turnover peers in sector (max 15x15 matrix for readability)
  sectorStocks = [
    targetStock,
    ...sectorStocks
      .filter((s) => s.symbol !== targetStock.symbol)
      .sort((a, b) => b.turnover - a.turnover)
      .slice(0, 14)
  ];

  const symbols = sectorStocks.map((s) => s.symbol);
  const n = symbols.length;
  const matrix: Array<Array<number | null>> = Array(n)
    .fill(0)
    .map(() => Array(n).fill(null));
  const sampleSizeMatrix: number[][] = Array(n)
    .fill(0)
    .map(() => Array(n).fill(0));
  const ci95Matrix: Array<Array<[number | null, number | null]>> = Array(n)
    .fill(0)
    .map(() => Array(n).fill([null, null]));

  let maxPairObs = 0;

  for (let i = 0; i < n; i++) {
    const serI = pickLongestHistory(historyMap[symbols[i]], sectorStocks[i].historicalPrices);
    const selfObs = Math.max(0, serI.length - 1);
    matrix[i][i] = 1.0;
    sampleSizeMatrix[i][i] = selfObs;
    ci95Matrix[i][i] = [null, null];

    for (let j = i + 1; j < n; j++) {
      const serJ = pickLongestHistory(historyMap[symbols[j]], sectorStocks[j].historicalPrices);
      const stats = calculateAlignedPearson(serI, serJ);
      matrix[i][j] = stats.r;
      matrix[j][i] = stats.r;
      sampleSizeMatrix[i][j] = stats.n;
      sampleSizeMatrix[j][i] = stats.n;
      ci95Matrix[i][j] = [stats.ci95Low, stats.ci95High];
      ci95Matrix[j][i] = [stats.ci95Low, stats.ci95High];
      if (stats.n > maxPairObs) maxPairObs = stats.n;
    }
  }

  const targetIndex = symbols.indexOf(targetStock.symbol);
  const targetCorrelations: PeerCorrelationItem[] = sectorStocks.map((peer, idx) => {
    const isTarget = peer.symbol === targetStock.symbol;
    const r = targetIndex >= 0 ? matrix[targetIndex][idx] : (isTarget ? 1.0 : null);
    const nObs = targetIndex >= 0 ? sampleSizeMatrix[targetIndex][idx] : 0;
    const [ci95Low, ci95High] = targetIndex >= 0 ? ci95Matrix[targetIndex][idx] : [null, null];
    const rSquared = r !== null ? Math.round(r * r * 100) / 100 : null;
    const strengthMeta = getCorrelationStrength(r);
    return {
      peerSymbol: peer.symbol,
      peerName: peer.name,
      correlation: r,
      rSquared,
      nObs,
      ci95Low,
      ci95High,
      insufficientData: r === null,
      strength: strengthMeta.strength,
      strengthLabel: strengthMeta.label,
      color: strengthMeta.color,
      rationale: getPairRationale(sector, r, nObs),
      isTargetStock: isTarget,
      peerStock: peer
    };
  });

  targetCorrelations.sort((a, b) => {
    if (a.isTargetStock) return -1;
    if (b.isTargetStock) return 1;
    if (a.correlation === null && b.correlation === null) return 0;
    if (a.correlation === null) return 1;
    if (b.correlation === null) return -1;
    return b.correlation - a.correlation;
  });

  const validPeers = targetCorrelations.filter(
    (p): p is PeerCorrelationItem & { correlation: number } =>
      !p.isTargetStock && p.correlation !== null
  );
  const meanSectorCorrelation =
    validPeers.length > 0
      ? Math.round((validPeers.reduce((sum, p) => sum + p.correlation, 0) / validPeers.length) * 100) / 100
      : null;

  return {
    sector,
    symbols,
    stocks: sectorStocks,
    matrix,
    sampleSizeMatrix,
    ci95Matrix,
    windowLabel:
      maxPairObs > 0
        ? `Longest common observed history (max n=${maxPairObs} return pairs)`
        : 'Longest common observed history (INSUFFICIENT_DATA)',
    targetStockCorrelations: targetCorrelations,
    meanSectorCorrelation,
    highestCorrelatedPeer: validPeers[0] || null,
    lowestCorrelatedPeer: validPeers.length > 0 ? validPeers[validPeers.length - 1] : null
  };
}
