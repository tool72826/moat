import { NepseStock } from '../data/nepseData';

export type CorrelationStrength =
  | 'VERY_STRONG'
  | 'STRONG'
  | 'MODERATE'
  | 'WEAK'
  | 'INVERSE';

export interface PeerCorrelationItem {
  peerSymbol: string;
  peerName: string;
  correlation: number;
  rSquared: number;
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
  matrix: number[][];
  targetStockCorrelations: PeerCorrelationItem[];
  meanSectorCorrelation: number;
  highestCorrelatedPeer: PeerCorrelationItem | null;
  lowestCorrelatedPeer: PeerCorrelationItem | null;
}

/**
 * Calculates Pearson correlation coefficient between date-aligned return series.
 */
function calculateAlignedPearson(
  seriesA: Array<{ date: string; price: number }>,
  seriesB: Array<{ date: string; price: number }>
): number {
  if (seriesA.length < 3 || seriesB.length < 3) return 0;

  const mapA = new Map<string, number>();
  for (let i = 1; i < seriesA.length; i++) {
    const prev = seriesA[i - 1].price;
    const curr = seriesA[i].price;
    if (prev > 0) mapA.set(seriesA[i].date, (curr - prev) / prev);
  }

  const x: number[] = [];
  const y: number[] = [];
  for (let i = 1; i < seriesB.length; i++) {
    const prev = seriesB[i - 1].price;
    const curr = seriesB[i].price;
    const retA = mapA.get(seriesB[i].date);
    if (retA !== undefined && prev > 0) {
      x.push(retA);
      y.push((curr - prev) / prev);
    }
  }

  const n = x.length;
  if (n < 3) return 0;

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
  if (denominator === 0) return 0;

  const r = numerator / denominator;
  return Math.max(-1.0, Math.min(1.0, Math.round(r * 100) / 100));
}

export function getCorrelationStrength(r: number): {
  strength: CorrelationStrength;
  label: string;
  color: string;
} {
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

function getPairRationale(sector: string, r: number): string {
  if (r >= 0.7) {
    return `High observed 30D return co-movement across shared ${sector} liquidity and macro rate sensitivity.`;
  }
  if (r >= 0.4) {
    return `Moderate observed 30D co-movement; shares ${sector} sector beta while retaining idiosyncratic price drivers.`;
  }
  if (r < 0) {
    return `Inverse 30D return trajectory relative to peer group, offering diversification within ${sector}.`;
  }
  return `Low observed 30D correlation; independent trading cadence relative to ${sector} peers.`;
}

/**
 * Computes complete sector correlation matrix strictly from real 30-day closing price histories.
 */
export function computeSectorCorrelationMatrix(
  targetStock: NepseStock,
  allStocks: NepseStock[],
  history30dMap: Record<string, Array<{ date: string; price: number }>> = {}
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
  const matrix: number[][] = Array(n)
    .fill(0)
    .map(() => Array(n).fill(1.0));

  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (i === j) {
        matrix[i][j] = 1.0;
      } else if (j > i) {
        const serI = history30dMap[symbols[i]] || sectorStocks[i].historicalPrices || [];
        const serJ = history30dMap[symbols[j]] || sectorStocks[j].historicalPrices || [];
        const r = calculateAlignedPearson(serI, serJ);
        matrix[i][j] = r;
        matrix[j][i] = r;
      }
    }
  }

  const targetIndex = symbols.indexOf(targetStock.symbol);
  const targetCorrelations: PeerCorrelationItem[] = sectorStocks.map((peer, idx) => {
    const r = targetIndex >= 0 ? matrix[targetIndex][idx] : 1.0;
    const rSquared = Math.round(r * r * 100) / 100;
    const strengthMeta = getCorrelationStrength(r);
    return {
      peerSymbol: peer.symbol,
      peerName: peer.name,
      correlation: r,
      rSquared,
      strength: strengthMeta.strength,
      strengthLabel: strengthMeta.label,
      color: strengthMeta.color,
      rationale: getPairRationale(sector, r),
      isTargetStock: peer.symbol === targetStock.symbol,
      peerStock: peer
    };
  });

  targetCorrelations.sort((a, b) => {
    if (a.isTargetStock) return -1;
    if (b.isTargetStock) return 1;
    return b.correlation - a.correlation;
  });

  const otherPeers = targetCorrelations.filter((p) => !p.isTargetStock);
  const meanSectorCorrelation =
    otherPeers.length > 0
      ? Math.round((otherPeers.reduce((sum, p) => sum + p.correlation, 0) / otherPeers.length) * 100) / 100
      : 1.0;

  return {
    sector,
    symbols,
    stocks: sectorStocks,
    matrix,
    targetStockCorrelations: targetCorrelations,
    meanSectorCorrelation,
    highestCorrelatedPeer: otherPeers[0] || null,
    lowestCorrelatedPeer: otherPeers.length > 0 ? otherPeers[otherPeers.length - 1] : null
  };
}
