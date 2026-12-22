import { NepseStock } from '../data/nepseData';
import type { TechnicalIndicatorPulse } from '../../types/marketStream';

export interface SparklinePoint {
  day: number;
  date: string;
  fullDate: string;
  price: number;
  changeFromBase: number;
}

export interface SparklineSummary {
  points: SparklinePoint[];
  startPrice: number;
  endPrice: number;
  netChange: number;
  netChangePercent: number;
  high: number;
  low: number;
  isPositive: boolean;
  startDate: string;
  endDate: string;
}

function formatShortDate(iso: string): string {
  const d = new Date(iso + 'T00:00:00Z');
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-US', { month: 'short', day: '2-digit', timeZone: 'UTC' });
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function computeEmaSeries(prices: number[], period: number): number[] {
  if (prices.length === 0) return [];
  const k = 2 / (period + 1);
  const out: number[] = [prices[0]];
  for (let i = 1; i < prices.length; i++) {
    out.push(prices[i] * k + out[i - 1] * (1 - k));
  }
  return out;
}

/**
 * Computes RSI(14), MACD(12, 26, 9), SMA(20), and EMA(50) from chronological closing prices.
 */
export function computeTechnicalIndicators(
  series: Array<{ date?: string; price: number }>,
  symbol: string,
  updatedAt: string = new Date().toISOString()
): TechnicalIndicatorPulse {
  const closes = series.map((p) => p.price).filter((p) => Number.isFinite(p) && p > 0);
  const ltp = closes.length > 0 ? closes[closes.length - 1] : 0;

  let sma20: number | null = null;
  if (closes.length >= 20) {
    const slice20 = closes.slice(-20);
    sma20 = round2(slice20.reduce((acc, v) => acc + v, 0) / 20);
  } else if (closes.length >= 5) {
    sma20 = round2(closes.reduce((acc, v) => acc + v, 0) / closes.length);
  }

  let ema50: number | null = null;
  if (closes.length >= 10) {
    const emaArr = computeEmaSeries(closes, Math.min(50, closes.length));
    ema50 = round2(emaArr[emaArr.length - 1]);
  }

  let rsi14: number | null = null;
  if (closes.length >= 15) {
    const recent = closes.slice(-15);
    let gains = 0;
    let losses = 0;
    for (let i = 1; i < recent.length; i++) {
      const diff = recent[i] - recent[i - 1];
      if (diff > 0) gains += diff;
      else if (diff < 0) losses += Math.abs(diff);
    }
    const avgGain = gains / 14;
    const avgLoss = losses / 14;
    if (avgLoss === 0) {
      rsi14 = avgGain > 0 ? 100 : 50;
    } else {
      const rs = avgGain / avgLoss;
      rsi14 = round2(100 - 100 / (1 + rs));
    }
  }

  let macd: number | null = null;
  let macdSignal: number | null = null;
  let macdHistogram: number | null = null;
  if (closes.length >= 26) {
    const ema12 = computeEmaSeries(closes, 12);
    const ema26 = computeEmaSeries(closes, 26);
    const macdLine = closes.map((_, idx) => ema12[idx] - ema26[idx]);
    const signalLine = computeEmaSeries(macdLine, 9);
    const lastMacd = macdLine[macdLine.length - 1];
    const lastSig = signalLine[signalLine.length - 1];
    macd = round2(lastMacd);
    macdSignal = round2(lastSig);
    macdHistogram = round2(lastMacd - lastSig);
  }

  return {
    symbol,
    ltp,
    rsi14,
    macd,
    macdSignal,
    macdHistogram,
    sma20,
    ema50,
    updatedAt
  };
}

/**
 * Builds a SparklineSummary strictly from real recorded trading day closing prices
 * plus optional live LTP override for the active session.
 */
export function buildSparklineFromRealSeries(
  series: Array<{ date: string; price: number }>,
  stock?: NepseStock
): SparklineSummary {
  const valid = (series || []).filter((p) => p && p.price > 0).map((p) => ({ ...p }));
  if (stock && stock.ltp > 0 && valid.length > 0) {
    const todayIso = new Date().toISOString().slice(0, 10);
    const last = valid[valid.length - 1];
    if (last.date === 'Live' || last.date === todayIso) {
      valid[valid.length - 1] = { date: last.date, price: stock.ltp };
    } else {
      valid.push({ date: 'Live', price: stock.ltp });
    }
  }

  const rawPoints =
    valid.length > 0
      ? valid
      : stock && stock.ltp > 0
      ? [{ date: 'Latest', price: stock.ltp }]
      : [];

  if (rawPoints.length === 0) {
    return {
      points: [],
      startPrice: 0,
      endPrice: 0,
      netChange: 0,
      netChangePercent: 0,
      high: 0,
      low: 0,
      isPositive: true,
      startDate: '—',
      endDate: '—'
    };
  }

  const startPrice = rawPoints[0].price;
  const endPrice = rawPoints[rawPoints.length - 1].price;
  const points: SparklinePoint[] = rawPoints.map((pt, i) => {
    const changeFromBase =
      startPrice > 0 ? Math.round(((pt.price - startPrice) / startPrice) * 10000) / 100 : 0;
    return {
      day: i + 1,
      date: formatShortDate(pt.date),
      fullDate: pt.date,
      price: pt.price,
      changeFromBase
    };
  });

  const prices = points.map((p) => p.price);
  const high = Math.max(...prices);
  const low = Math.min(...prices);
  const netChange = Math.round((endPrice - startPrice) * 100) / 100;
  const netChangePercent =
    startPrice > 0 ? Math.round(((endPrice - startPrice) / startPrice) * 10000) / 100 : 0;

  return {
    points,
    startPrice,
    endPrice,
    netChange,
    netChangePercent,
    high,
    low,
    isPositive: netChange >= 0,
    startDate: points[0].date,
    endDate: points[points.length - 1].date
  };
}

export function generate30DayPriceHistory(
  stock: NepseStock,
  realSeries?: Array<{ date: string; price: number }>
): SparklineSummary {
  if (realSeries && realSeries.length > 0) {
    return buildSparklineFromRealSeries(realSeries, stock);
  }
  return buildSparklineFromRealSeries(stock.historicalPrices || [], stock);
}
