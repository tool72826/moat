import { NepseStock } from '../data/nepseData';
import { marketDataService } from '../services/marketDataService';

export type VolatilityRiskTier = 'LOW' | 'MODERATE' | 'HIGH' | 'EXTREME' | 'INSUFFICIENT_DATA';
export type VolatilityBasis = 'REALIZED_DAILY_LOG_RETURN' | 'RANGE_PROXY_52W' | 'INSUFFICIENT_DATA';

export interface StockVolatilityProfile {
  symbol: string;
  name: string;
  sector: string;
  ltp: number;
  /** Annualized realized daily log-return vol (%) when volBasis === 'REALIZED_DAILY_LOG_RETURN'; otherwise 52-week range proxy (%) — never confused with realized daily vol. */
  stdDev30D: number;
  annualizedVol: number;
  volBasis: VolatilityBasis;
  volBasisLabel: string;
  isRangeProxy: boolean;
  /** Percentage of return intervals with zero price change (curr === prev), or null if no return observations. */
  flat_session_pct: number | null;
  returnCount: number;
  riskTier: VolatilityRiskTier;
  colorHex: string;
  colorNum: number;
  emissiveHex: string;
  emissiveNum: number;
  emissiveIntensity: number;
  wireframeColorNum: number;
  relativeVsSectorRatio: number;
  description: string;
}

/**
 * Computes realized annualized daily log-return volatility (%) from synchronized close prices.
 * Removes the artificial 5.0% floor and reports flat_session_pct per symbol.
 * When fewer than 5 bars / 3 returns exist and valid 52-week high/low exist, returns a
 * 52-week Parkinson range proxy EXPLICITLY labelled as RANGE_PROXY_52W (not annualized daily vol).
 */
export function computeStock30DayVolatility(
  stock: NepseStock,
  historySeries?: Array<{ date: string; price: number }>
): StockVolatilityProfile {
  const series = historySeries || marketDataService.getHistory30dMap()[stock.symbol] || [];

  let sectorBaseVol = 24.0;
  if (stock.sector === 'Hydropower') sectorBaseVol = 34.0;
  else if (stock.sector === 'Microfinance' || stock.sector === 'Finance') sectorBaseVol = 36.0;
  else if (stock.sector === 'Commercial Banks') sectorBaseVol = 18.5;
  else if (stock.sector === 'Manufacturing & Processing') sectorBaseVol = 27.0;
  else if (stock.sector === 'Hotels & Tourism') sectorBaseVol = 30.0;
  else if (stock.sector === 'Mutual Funds') sectorBaseVol = 12.0;

  let stdDev30D = 0;
  let flatSessions = 0;
  let returnCount = 0;
  let volBasis: VolatilityBasis = 'INSUFFICIENT_DATA';
  let volBasisLabel = 'INSUFFICIENT_DATA';

  if (series.length >= 2) {
    const returns: number[] = [];
    for (let i = 1; i < series.length; i++) {
      const prev = series[i - 1].price;
      const curr = series[i].price;
      if (prev > 0 && curr > 0) {
        returns.push(Math.log(curr / prev));
        if (curr === prev) flatSessions++;
      }
    }
    returnCount = returns.length;

    if (series.length >= 5 && returns.length >= 3) {
      const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
      const variance = returns.reduce((a, r) => a + Math.pow(r - mean, 2), 0) / (returns.length - 1);
      const dailyStd = Math.sqrt(variance);
      stdDev30D = Math.round(dailyStd * Math.sqrt(252) * 100 * 10) / 10;
      volBasis = 'REALIZED_DAILY_LOG_RETURN';
      volBasisLabel = `Realized daily log-return vol (annualized, n=${returnCount})`;
    }
  }

  const flat_session_pct =
    returnCount > 0 ? Math.round((flatSessions / returnCount) * 1000) / 10 : null;

  if (volBasis === 'INSUFFICIENT_DATA') {
    if (stock.high52w > 0 && stock.low52w > 0 && stock.high52w >= stock.low52w) {
      // Explicit 52-week Parkinson range proxy — NOT annualized daily volatility
      const ratio52 = Math.log(stock.high52w / stock.low52w);
      const parkinson52wProxy = (ratio52 / (2 * Math.sqrt(Math.log(2)))) * 100;
      stdDev30D = Math.round(parkinson52wProxy * 10) / 10;
      volBasis = 'RANGE_PROXY_52W';
      volBasisLabel = '52-week range proxy (NOT annualized daily vol)';
    } else {
      stdDev30D = 0;
      volBasis = 'INSUFFICIENT_DATA';
      volBasisLabel = 'INSUFFICIENT_DATA (no daily history or valid 52W range)';
    }
  }

  const isRangeProxy = volBasis === 'RANGE_PROXY_52W';
  const annualizedVol = stdDev30D;

  let riskTier: VolatilityRiskTier = 'MODERATE';
  let colorHex = '#f59e0b';
  let colorNum = 0xb45309;
  let emissiveHex = '#f59e0b';
  let emissiveNum = 0x78350f;
  let emissiveIntensity = 0.3;
  let wireframeColorNum = 0xfbbf24;
  let description = '';

  if (volBasis === 'INSUFFICIENT_DATA') {
    riskTier = 'INSUFFICIENT_DATA';
    colorHex = '#64748b';
    colorNum = 0x334155;
    emissiveHex = '#475569';
    emissiveNum = 0x1e293b;
    emissiveIntensity = 0.1;
    wireframeColorNum = 0x64748b;
    description = 'Insufficient price history and no valid 52-week range.';
  } else if (stdDev30D < 20.0) {
    riskTier = 'LOW';
    colorHex = '#10b981';
    colorNum = 0x064e3b;
    emissiveHex = '#059669';
    emissiveNum = 0x065f46;
    emissiveIntensity = 0.25;
    wireframeColorNum = 0x34d399;
    description = isRangeProxy
      ? '52-week range proxy (NOT annualized daily vol); narrow 52-week band.'
      : 'Low realized daily return dispersion (no artificial 5% floor applied).';
  } else if (stdDev30D < 32.0) {
    riskTier = 'MODERATE';
    colorHex = '#f59e0b';
    colorNum = 0x78350f;
    emissiveHex = '#d97706';
    emissiveNum = 0x451a03;
    emissiveIntensity = 0.35;
    wireframeColorNum = 0xfbbf24;
    description = isRangeProxy
      ? '52-week range proxy (NOT annualized daily vol); moderate 52-week band.'
      : 'Moderate realized daily log-return standard deviation.';
  } else if (stdDev30D < 45.0) {
    riskTier = 'HIGH';
    colorHex = '#f43f5e';
    colorNum = 0x881337;
    emissiveHex = '#e11d48';
    emissiveNum = 0x4c0519;
    emissiveIntensity = 0.6;
    wireframeColorNum = 0xfb7185;
    description = isRangeProxy
      ? '52-week range proxy (NOT annualized daily vol); wide 52-week band.'
      : 'Elevated realized daily return dispersion.';
  } else {
    riskTier = 'EXTREME';
    colorHex = '#ef4444';
    colorNum = 0x7f1d1d;
    emissiveHex = '#dc2626';
    emissiveNum = 0x450a0a;
    emissiveIntensity = 0.85;
    wireframeColorNum = 0xff2222;
    description = isRangeProxy
      ? '52-week range proxy (NOT annualized daily vol); extreme 52-week band.'
      : 'High realized daily variance observed across synced sessions.';
  }

  const relativeVsSectorRatio = Math.round((stdDev30D / sectorBaseVol) * 100) / 100;

  return {
    symbol: stock.symbol,
    name: stock.name,
    sector: stock.sector,
    ltp: stock.ltp,
    stdDev30D,
    annualizedVol,
    volBasis,
    volBasisLabel,
    isRangeProxy,
    flat_session_pct,
    returnCount,
    riskTier,
    colorHex,
    colorNum,
    emissiveHex,
    emissiveNum,
    emissiveIntensity,
    wireframeColorNum,
    relativeVsSectorRatio,
    description
  };
}

export function computeUniverseVolatility(stocks: NepseStock[]): {
  profiles: Map<string, StockVolatilityProfile>;
  marketMeanStdDev: number;
  highRiskCount: number;
  extremeRiskCount: number;
  lowRiskCount: number;
  moderateCount: number;
  proxyCount: number;
  insufficientDataCount: number;
  totalAssets: number;
} {
  const histMap = marketDataService.getHistory30dMap();
  const profiles = new Map<string, StockVolatilityProfile>();
  let totalStdDev = 0;
  let realizedCount = 0;
  let highRiskCount = 0;
  let extremeRiskCount = 0;
  let lowRiskCount = 0;
  let moderateCount = 0;
  let proxyCount = 0;
  let insufficientDataCount = 0;

  stocks.forEach((stock) => {
    const prof = computeStock30DayVolatility(stock, histMap[stock.symbol]);
    profiles.set(stock.symbol, prof);
    if (prof.volBasis === 'REALIZED_DAILY_LOG_RETURN') {
      totalStdDev += prof.stdDev30D;
      realizedCount++;
    } else if (prof.volBasis === 'RANGE_PROXY_52W') {
      proxyCount++;
    } else {
      insufficientDataCount++;
    }
    if (prof.riskTier === 'EXTREME') extremeRiskCount++;
    else if (prof.riskTier === 'HIGH') highRiskCount++;
    else if (prof.riskTier === 'LOW') lowRiskCount++;
    else if (prof.riskTier === 'MODERATE') moderateCount++;
  });

  const marketMeanStdDev =
    realizedCount > 0 ? Math.round((totalStdDev / realizedCount) * 10) / 10 : 0;

  return {
    profiles,
    marketMeanStdDev,
    highRiskCount,
    extremeRiskCount,
    lowRiskCount,
    moderateCount,
    proxyCount,
    insufficientDataCount,
    totalAssets: stocks.length
  };
}

export const VOLATILITY_HEATMAP_LEGEND = [
  { tier: 'LOW' as const, label: 'Low Risk', range: '< 20% ann.', color: '#10b981' },
  { tier: 'MODERATE' as const, label: 'Moderate Risk', range: '20 - 32% ann.', color: '#f59e0b' },
  { tier: 'HIGH' as const, label: 'High Risk', range: '32 - 45% ann.', color: '#f43f5e' },
  { tier: 'EXTREME' as const, label: 'Extreme Risk', range: '> 45% ann.', color: '#ef4444' },
  { tier: 'INSUFFICIENT_DATA' as const, label: 'Insufficient Data', range: 'N/A', color: '#64748b' }
];
