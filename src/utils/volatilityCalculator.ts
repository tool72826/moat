import { NepseStock } from '../data/nepseData';
import { marketDataService } from '../services/marketDataService';

export type VolatilityRiskTier = 'LOW' | 'MODERATE' | 'HIGH' | 'EXTREME';

export interface StockVolatilityProfile {
  symbol: string;
  name: string;
  sector: string;
  ltp: number;
  stdDev30D: number; // Real annualized 30-Day return volatility (%)
  annualizedVol: number;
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
 * Computes 30-day realized annualized volatility (%) from synchronized daily close prices,
 * falling back to 52-week Parkinson range estimator if < 5 prints.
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

  if (series.length >= 5) {
    const returns: number[] = [];
    for (let i = 1; i < series.length; i++) {
      const prev = series[i - 1].price;
      const curr = series[i].price;
      if (prev > 0 && curr > 0) {
        returns.push(Math.log(curr / prev));
      }
    }
    if (returns.length >= 3) {
      const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
      const variance = returns.reduce((a, r) => a + Math.pow(r - mean, 2), 0) / (returns.length - 1);
      const dailyStd = Math.sqrt(variance);
      stdDev30D = dailyStd * Math.sqrt(252) * 100;
    }
  }

  if (stdDev30D <= 0) {
    // Parkinson range estimator from actual 52-week high/low and intraday range
    const ratio52 = stock.high52w > 0 && stock.low52w > 0 && stock.high52w >= stock.low52w
      ? Math.log(stock.high52w / stock.low52w)
      : 0.25;
    const parkinson = (ratio52 / (2 * Math.sqrt(Math.log(2)))) * 100 * 0.45;
    stdDev30D = parkinson + Math.abs(stock.changePercent) * 1.6;
  }

  stdDev30D = Math.max(5.0, Math.min(85.0, Math.round(stdDev30D * 10) / 10));
  const annualizedVol = stdDev30D;

  let riskTier: VolatilityRiskTier = 'MODERATE';
  let colorHex = '#f59e0b';
  let colorNum = 0xb45309;
  let emissiveHex = '#f59e0b';
  let emissiveNum = 0x78350f;
  let emissiveIntensity = 0.3;
  let wireframeColorNum = 0xfbbf24;
  let description = '';

  if (stdDev30D < 20.0) {
    riskTier = 'LOW';
    colorHex = '#10b981';
    colorNum = 0x064e3b;
    emissiveHex = '#059669';
    emissiveNum = 0x065f46;
    emissiveIntensity = 0.25;
    wireframeColorNum = 0x34d399;
    description = 'Low realized 30D return dispersion; defensive price stability.';
  } else if (stdDev30D < 32.0) {
    riskTier = 'MODERATE';
    colorHex = '#f59e0b';
    colorNum = 0x78350f;
    emissiveHex = '#d97706';
    emissiveNum = 0x451a03;
    emissiveIntensity = 0.35;
    wireframeColorNum = 0xfbbf24;
    description = 'Moderate 30D realized standard deviation consistent with NEPSE market beta.';
  } else if (stdDev30D < 45.0) {
    riskTier = 'HIGH';
    colorHex = '#f43f5e';
    colorNum = 0x881337;
    emissiveHex = '#e11d48';
    emissiveNum = 0x4c0519;
    emissiveIntensity = 0.6;
    wireframeColorNum = 0xfb7185;
    description = 'Elevated realized return dispersion; sensitive to session turnover swings.';
  } else {
    riskTier = 'EXTREME';
    colorHex = '#ef4444';
    colorNum = 0x7f1d1d;
    emissiveHex = '#dc2626';
    emissiveNum = 0x450a0a;
    emissiveIntensity = 0.85;
    wireframeColorNum = 0xff2222;
    description = 'High 30D realized variance; wide daily swings observed across synced sessions.';
  }

  const relativeVsSectorRatio = Math.round((stdDev30D / sectorBaseVol) * 100) / 100;

  return {
    symbol: stock.symbol,
    name: stock.name,
    sector: stock.sector,
    ltp: stock.ltp,
    stdDev30D,
    annualizedVol,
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
  totalAssets: number;
} {
  const histMap = marketDataService.getHistory30dMap();
  const profiles = new Map<string, StockVolatilityProfile>();
  let totalStdDev = 0;
  let highRiskCount = 0;
  let extremeRiskCount = 0;
  let lowRiskCount = 0;
  let moderateCount = 0;

  stocks.forEach((stock) => {
    const prof = computeStock30DayVolatility(stock, histMap[stock.symbol]);
    profiles.set(stock.symbol, prof);
    totalStdDev += prof.stdDev30D;
    if (prof.riskTier === 'EXTREME') extremeRiskCount++;
    else if (prof.riskTier === 'HIGH') highRiskCount++;
    else if (prof.riskTier === 'LOW') lowRiskCount++;
    else moderateCount++;
  });

  const marketMeanStdDev = stocks.length > 0 ? Math.round((totalStdDev / stocks.length) * 10) / 10 : 0;

  return {
    profiles,
    marketMeanStdDev,
    highRiskCount,
    extremeRiskCount,
    lowRiskCount,
    moderateCount,
    totalAssets: stocks.length
  };
}

export const VOLATILITY_HEATMAP_LEGEND = [
  { tier: 'LOW' as const, label: 'Low Risk', range: '< 20% 30D', color: '#10b981' },
  { tier: 'MODERATE' as const, label: 'Moderate Risk', range: '20 - 32% 30D', color: '#f59e0b' },
  { tier: 'HIGH' as const, label: 'High Risk', range: '32 - 45% 30D', color: '#f43f5e' },
  { tier: 'EXTREME' as const, label: 'Extreme Risk', range: '> 45% 30D', color: '#ef4444' }
];
