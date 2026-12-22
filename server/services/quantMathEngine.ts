import { MarketSnapshotEngine } from './marketSnapshotEngine.ts';
import { nepseRealDataService } from './nepseRealDataService.ts';
import { adjustHistoricalSeries, type PriceAdjustmentMode } from '../../src/utils/priceAdjuster.ts';
import {
  computeStockRegimeModel,
  computeMultiTickerRegimeCorrelation,
  type RegimeInferenceRecord,
  type RegimeInputBar,
  type MultiTickerCorrelationResult
} from '../../src/utils/regimeMarkovModel.ts';
import { buildSymbolFloorsheetFlowMap } from '../../src/services/institutionalSmartMoney.ts';

export type TechnicalTimeFrame = '5M' | '1H' | '4H' | '1D' | '1W' | '1M_MONTH';

export interface OhlcvCandle {
  time: string | number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface TimeValuePoint {
  time: string | number;
  value: number;
  color?: string;
}

export interface TechnicalSeriesPayload {
  symbol: string;
  timeframe: TechnicalTimeFrame;
  adjustmentMode: PriceAdjustmentMode;
  compareSymbol: string | null;
  computedAt: string;
  barsCount: number;
  candles: OhlcvCandle[];
  heikinCandles: OhlcvCandle[];
  volumes: TimeValuePoint[];
  sma20: TimeValuePoint[];
  sma50: TimeValuePoint[];
  sma200: TimeValuePoint[];
  ema9: TimeValuePoint[];
  ema20: TimeValuePoint[];
  ema50: TimeValuePoint[];
  vwap: TimeValuePoint[];
  bollingerUpper: TimeValuePoint[];
  bollingerLower: TimeValuePoint[];
  superTrend: TimeValuePoint[];
  rsi14: TimeValuePoint[];
  macdLine: TimeValuePoint[];
  macdSignal: TimeValuePoint[];
  macdHist: TimeValuePoint[];
  atr14: TimeValuePoint[];
  instFlow: TimeValuePoint[];
  compareSeries: TimeValuePoint[];
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function aggregateDailyBuckets(
  daily: Array<{ date: string; open: number; high: number; low: number; close: number; volume: number }>,
  mode: 'DAILY' | 'WEEKLY' | 'MONTHLY'
): OhlcvCandle[] {
  if (!daily || daily.length === 0) return [];
  if (mode === 'DAILY') {
    const seen = new Set<string>();
    const out: OhlcvCandle[] = [];
    for (const pt of daily) {
      if (!pt.date || pt.close <= 0 || seen.has(pt.date)) continue;
      seen.add(pt.date);
      out.push({
        time: pt.date,
        open: round2(pt.open > 0 ? pt.open : pt.close),
        high: round2(Math.max(pt.high || pt.close, pt.open || pt.close, pt.close)),
        low: round2(Math.min(pt.low > 0 ? pt.low : pt.close, pt.open || pt.close, pt.close)),
        close: round2(pt.close),
        volume: Math.max(0, Number(pt.volume || 0))
      });
    }
    return out;
  }

  const buckets = new Map<string, OhlcvCandle>();
  for (const pt of daily) {
    if (!pt.date || pt.close <= 0) continue;
    let key = `${pt.date.slice(0, 7)}-01`;
    if (mode === 'WEEKLY') {
      const d = new Date(`${pt.date}T00:00:00Z`);
      if (!Number.isNaN(d.getTime())) {
        const day = d.getUTCDay();
        const monday = new Date(d);
        monday.setUTCDate(d.getUTCDate() - ((day + 6) % 7));
        key = monday.toISOString().slice(0, 10);
      }
    }
    const existing = buckets.get(key);
    const o = pt.open > 0 ? pt.open : pt.close;
    const h = pt.high > 0 ? pt.high : pt.close;
    const l = pt.low > 0 ? pt.low : pt.close;
    if (!existing) {
      buckets.set(key, {
        time: key,
        open: round2(o),
        high: round2(Math.max(h, o, pt.close)),
        low: round2(Math.min(l, o, pt.close)),
        close: round2(pt.close),
        volume: Math.max(0, Number(pt.volume || 0))
      });
    } else {
      existing.high = round2(Math.max(existing.high, h, pt.close));
      existing.low = round2(Math.min(existing.low, l, pt.close));
      existing.close = round2(pt.close);
      existing.volume += Math.max(0, Number(pt.volume || 0));
    }
  }
  return Array.from(buckets.values());
}

function buildHeikinAshi(candles: OhlcvCandle[]): OhlcvCandle[] {
  if (candles.length === 0) return [];
  const out: OhlcvCandle[] = [];
  let prevOpen = candles[0].open;
  let prevClose = candles[0].close;

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const haClose = (c.open + c.high + c.low + c.close) / 4;
    const haOpen = i === 0 ? (c.open + c.close) / 2 : (prevOpen + prevClose) / 2;
    const haHigh = Math.max(c.high, haOpen, haClose);
    const haLow = Math.min(c.low, haOpen, haClose);
    out.push({
      time: c.time,
      open: round2(haOpen),
      high: round2(haHigh),
      low: round2(haLow),
      close: round2(haClose),
      volume: c.volume
    });
    prevOpen = haOpen;
    prevClose = haClose;
  }
  return out;
}

export function computeTechnicalIndicatorsFromCandles(
  candles: OhlcvCandle[],
  symbol: string,
  timeframe: TechnicalTimeFrame,
  adjustmentMode: PriceAdjustmentMode,
  compareCandles?: Array<{ time: string | number; close: number }>,
  compareSymbol?: string | null
): TechnicalSeriesPayload {
  const n = candles.length;
  const heikinCandles = buildHeikinAshi(candles);
  const volumes: TimeValuePoint[] = [];
  const sma20: TimeValuePoint[] = [];
  const sma50: TimeValuePoint[] = [];
  const sma200: TimeValuePoint[] = [];
  const ema9: TimeValuePoint[] = [];
  const ema20: TimeValuePoint[] = [];
  const ema50: TimeValuePoint[] = [];
  const vwap: TimeValuePoint[] = [];
  const bollingerUpper: TimeValuePoint[] = [];
  const bollingerLower: TimeValuePoint[] = [];
  const superTrend: TimeValuePoint[] = [];
  const rsi14: TimeValuePoint[] = [];
  const macdLine: TimeValuePoint[] = [];
  const macdSignal: TimeValuePoint[] = [];
  const macdHist: TimeValuePoint[] = [];
  const atr14: TimeValuePoint[] = [];
  const instFlow: TimeValuePoint[] = [];

  if (n === 0) {
    return {
      symbol,
      timeframe,
      adjustmentMode,
      compareSymbol: compareSymbol || null,
      computedAt: new Date().toISOString(),
      barsCount: 0,
      candles: [],
      heikinCandles: [],
      volumes,
      sma20,
      sma50,
      sma200,
      ema9,
      ema20,
      ema50,
      vwap,
      bollingerUpper,
      bollingerLower,
      superTrend,
      rsi14,
      macdLine,
      macdSignal,
      macdHist,
      atr14,
      instFlow,
      compareSeries: []
    };
  }

  let ema9Val = candles[0].close;
  let ema20Val = candles[0].close;
  let ema50Val = candles[0].close;
  let ema12Val = candles[0].close;
  let ema26Val = candles[0].close;
  let signalVal = 0;

  let wilderAvgGain = 0;
  let wilderAvgLoss = 0;
  let atrVal = 0;

  // SuperTrend(10, 3.0) state
  const trValues: number[] = [];
  let prevFinalUpper = 0;
  let prevFinalLower = 0;
  let prevSuperTrend = candles[0].close;
  let inUptrend = true;

  for (let i = 0; i < n; i++) {
    const c = candles[i];
    volumes.push({
      time: c.time,
      value: c.volume,
      color: c.close >= c.open ? 'rgba(16, 185, 129, 0.5)' : 'rgba(244, 63, 94, 0.5)'
    });

    // SMAs & Bollinger Bands
    if (i >= 19) {
      let sum20 = 0;
      for (let j = i - 19; j <= i; j++) sum20 += candles[j].close;
      const avg20 = sum20 / 20;
      sma20.push({ time: c.time, value: round2(avg20) });

      let sq = 0;
      for (let j = i - 19; j <= i; j++) {
        const d = candles[j].close - avg20;
        sq += d * d;
      }
      const sd = Math.sqrt(sq / 20);
      bollingerUpper.push({ time: c.time, value: round2(avg20 + 2 * sd) });
      bollingerLower.push({ time: c.time, value: round2(avg20 - 2 * sd) });
    }

    if (i >= 49) {
      let sum50 = 0;
      for (let j = i - 49; j <= i; j++) sum50 += candles[j].close;
      sma50.push({ time: c.time, value: round2(sum50 / 50) });
    }

    if (i >= 199) {
      let sum200 = 0;
      for (let j = i - 199; j <= i; j++) sum200 += candles[j].close;
      sma200.push({ time: c.time, value: round2(sum200 / 200) });
    }

    // EMAs
    ema9Val = i === 0 ? c.close : c.close * (2 / 10) + ema9Val * (1 - 2 / 10);
    ema20Val = i === 0 ? c.close : c.close * (2 / 21) + ema20Val * (1 - 2 / 21);
    ema50Val = i === 0 ? c.close : c.close * (2 / 51) + ema50Val * (1 - 2 / 51);
    ema9.push({ time: c.time, value: round2(ema9Val) });
    ema20.push({ time: c.time, value: round2(ema20Val) });
    ema50.push({ time: c.time, value: round2(ema50Val) });

    // Rolling 20-bar VWAP (anchor resets cleanly over trailing 20 bars so long multi-year charts stay meaningful)
    {
      const startIdx = Math.max(0, i - 19);
      let pvSum = 0;
      let vSum = 0;
      for (let j = startIdx; j <= i; j++) {
        const bar = candles[j];
        const typical = (bar.high + bar.low + bar.close) / 3;
        const w = Math.max(1, bar.volume);
        pvSum += typical * w;
        vSum += w;
      }
      vwap.push({ time: c.time, value: round2(vSum > 0 ? pvSum / vSum : c.close) });
    }

    // MACD (12, 26, 9)
    ema12Val = i === 0 ? c.close : c.close * (2 / 13) + ema12Val * (1 - 2 / 13);
    ema26Val = i === 0 ? c.close : c.close * (2 / 27) + ema26Val * (1 - 2 / 27);
    const macd = ema12Val - ema26Val;
    signalVal = i === 0 ? macd : macd * (2 / 10) + signalVal * (1 - 2 / 10);
    if (i >= 25) {
      const hist = macd - signalVal;
      macdLine.push({ time: c.time, value: round2(macd) });
      macdSignal.push({ time: c.time, value: round2(signalVal) });
      macdHist.push({
        time: c.time,
        value: round2(hist),
        color: hist >= 0 ? 'rgba(16, 185, 129, 0.75)' : 'rgba(244, 63, 94, 0.75)'
      });
    }

    // True Range + ATR(14) & SuperTrend(10, 3)
    const prevC = i > 0 ? candles[i - 1].close : c.open;
    const tr = Math.max(c.high - c.low, Math.abs(c.high - prevC), Math.abs(c.low - prevC));
    trValues.push(tr);

    if (i === 13) {
      atrVal = trValues.reduce((a, b) => a + b, 0) / 14;
      atr14.push({ time: c.time, value: round2(atrVal) });
    } else if (i > 13) {
      atrVal = (atrVal * 13 + tr) / 14;
      atr14.push({ time: c.time, value: round2(atrVal) });
    }

    if (i >= 9) {
      let atr10 = 0;
      for (let j = i - 9; j <= i; j++) atr10 += trValues[j];
      atr10 /= 10;
      const hl2 = (c.high + c.low) / 2;
      const basicUpper = hl2 + 3.0 * atr10;
      const basicLower = hl2 - 3.0 * atr10;
      const finalUpper =
        i === 9 || basicUpper < prevFinalUpper || candles[i - 1].close > prevFinalUpper
          ? basicUpper
          : prevFinalUpper;
      const finalLower =
        i === 9 || basicLower > prevFinalLower || candles[i - 1].close < prevFinalLower
          ? basicLower
          : prevFinalLower;

      if (i === 9) {
        inUptrend = c.close >= hl2;
      } else if (prevSuperTrend === prevFinalUpper) {
        inUptrend = c.close > finalUpper;
      } else {
        inUptrend = c.close >= finalLower;
      }
      const st = inUptrend ? finalLower : finalUpper;
      superTrend.push({
        time: c.time,
        value: round2(st),
        color: inUptrend ? '#10b981' : '#f43f5e'
      });
      prevFinalUpper = finalUpper;
      prevFinalLower = finalLower;
      prevSuperTrend = st;
    }

    // Wilder RSI(14)
    if (i >= 1 && i <= 14) {
      const diff = c.close - candles[i - 1].close;
      if (diff >= 0) wilderAvgGain += diff;
      else wilderAvgLoss += Math.abs(diff);
      if (i === 14) {
        wilderAvgGain /= 14;
        wilderAvgLoss /= 14;
        const rs = wilderAvgLoss === 0 ? 100 : wilderAvgGain / wilderAvgLoss;
        rsi14.push({ time: c.time, value: round2(100 - 100 / (1 + rs)) });
      }
    } else if (i > 14) {
      const diff = c.close - candles[i - 1].close;
      const g = diff > 0 ? diff : 0;
      const l = diff < 0 ? Math.abs(diff) : 0;
      wilderAvgGain = (wilderAvgGain * 13 + g) / 14;
      wilderAvgLoss = (wilderAvgLoss * 13 + l) / 14;
      const rs = wilderAvgLoss === 0 ? 100 : wilderAvgGain / wilderAvgLoss;
      rsi14.push({ time: c.time, value: round2(100 - 100 / (1 + rs)) });
    }

    // Signed Volume-Weighted Flow proxy
    const delta = c.close - c.open;
    const flowLakhs = round2(((delta / (c.open || 1)) * c.volume * c.close) / 100_000);
    instFlow.push({
      time: c.time,
      value: flowLakhs,
      color: flowLakhs >= 0 ? '#10b981' : '#f43f5e'
    });
  }

  // Normalized % Comparison Series aligned cleanly on matching dates
  const compareSeries: TimeValuePoint[] = [];
  if (compareCandles && compareCandles.length > 0 && candles.length > 0) {
    const compareMap = new Map<string, number>();
    for (const pt of compareCandles) {
      if (pt.close > 0) compareMap.set(String(pt.time), pt.close);
    }
    let baseCompareVal: number | null = null;
    for (const c of candles) {
      const matchVal = compareMap.get(String(c.time));
      if (matchVal !== undefined && matchVal > 0) {
        if (baseCompareVal === null) baseCompareVal = matchVal;
        const pct = ((matchVal - baseCompareVal) / baseCompareVal) * 100;
        compareSeries.push({ time: c.time, value: round2(pct) });
      }
    }
  }

  return {
    symbol,
    timeframe,
    adjustmentMode,
    compareSymbol: compareSymbol || null,
    computedAt: new Date().toISOString(),
    barsCount: candles.length,
    candles,
    heikinCandles,
    volumes,
    sma20,
    sma50,
    sma200,
    ema9,
    ema20,
    ema50,
    vwap,
    bollingerUpper,
    bollingerLower,
    superTrend,
    rsi14,
    macdLine,
    macdSignal,
    macdHist,
    atr14,
    instFlow,
    compareSeries
  };
}

export async function computeRegimePayloadServer(symbolRaw: string): Promise<{
  source: 'backend-ts-quant-api';
  computedAt: string;
  record: RegimeInferenceRecord;
}> {
  const symbol = symbolRaw.trim().toUpperCase();
  const [snapshot, fsPayload, regimeHistories, detail] = await Promise.all([
    MarketSnapshotEngine.getCurrentSnapshot(),
    nepseRealDataService.getFloorsheetPayload({ symbol, limit: 800, all: true }),
    nepseRealDataService.getAllRegimeHistories(75),
    nepseRealDataService.getStockDetail(symbol, false)
  ]);

  const stock = snapshot.stocks.find((s) => s.symbol.toUpperCase() === symbol);
  if (!stock) {
    throw new Error(`Stock symbol "${symbol}" not found in active NEPSE snapshot.`);
  }

  // Prefer corporate-action adjusted 1Y closing series when available for undistorted regime dynamics
  let bars: RegimeInputBar[] = [];
  if (detail.history1Y && detail.history1Y.length >= 15) {
    const adjusted = adjustHistoricalSeries(
      detail.history1Y,
      detail.corporateActions || [],
      'adjusted'
    ).series;
    bars = adjusted.slice(-75).map((pt) => ({
      date: pt.date,
      price: pt.close,
      volume: pt.volume
    }));
  } else {
    bars = regimeHistories[symbol] || [];
  }

  const flowMap = buildSymbolFloorsheetFlowMap(snapshot.stocks, fsPayload.trades, fsPayload.brokers);
  const flowMetric = flowMap.get(stock.symbol) || null;

  const record = computeStockRegimeModel(
    stock,
    bars,
    flowMetric,
    Boolean(fsPayload.brokersMaskedIntraday)
  );

  return {
    source: 'backend-ts-quant-api',
    computedAt: new Date().toISOString(),
    record
  };
}

export async function computeCorrelationPayloadServer(
  targetSymbolRaw: string,
  peerSymbolsRaw: string[]
): Promise<{
  source: 'backend-ts-quant-api';
  computedAt: string;
  result: MultiTickerCorrelationResult;
}> {
  const targetSymbol = targetSymbolRaw.trim().toUpperCase();
  const [snapshot, regimeHistories, fsPayload] = await Promise.all([
    MarketSnapshotEngine.getCurrentSnapshot(),
    nepseRealDataService.getAllRegimeHistories(75),
    nepseRealDataService.getFloorsheetPayload({ symbol: targetSymbol, limit: 600, all: true })
  ]);

  const targetStock = snapshot.stocks.find((s) => s.symbol.toUpperCase() === targetSymbol);
  if (!targetStock) {
    throw new Error(`Target stock "${targetSymbol}" not found.`);
  }

  const targetBars = regimeHistories[targetSymbol] || [];
  const flowMap = buildSymbolFloorsheetFlowMap(snapshot.stocks, fsPayload.trades, fsPayload.brokers);
  const targetRecord = computeStockRegimeModel(
    targetStock,
    targetBars,
    flowMap.get(targetStock.symbol) || null,
    Boolean(fsPayload.brokersMaskedIntraday)
  );

  const cleanPeers = peerSymbolsRaw
    .map((s) => s.trim().toUpperCase())
    .filter((s) => Boolean(s) && s !== targetSymbol)
    .slice(0, 6);

  const result = computeMultiTickerRegimeCorrelation(
    targetSymbol,
    targetRecord.timeline,
    cleanPeers,
    regimeHistories,
    snapshot.stocks
  );
  return {
    source: 'backend-ts-quant-api',
    computedAt: new Date().toISOString(),
    result
  };
}

export async function computeTechnicalSeriesServer(params: {
  symbol: string;
  timeframe: TechnicalTimeFrame;
  adjustmentMode: PriceAdjustmentMode;
  compareSymbol?: string | null;
  includeLive?: boolean;
}): Promise<TechnicalSeriesPayload> {
  const symbol = params.symbol.trim().toUpperCase();
  const timeframe = params.timeframe || '1D';
  const adjustmentMode = params.adjustmentMode || 'adjusted';
  const compareSymbol = params.compareSymbol ? params.compareSymbol.trim().toUpperCase() : null;

  const [snapshot, detail] = await Promise.all([
    MarketSnapshotEngine.getCurrentSnapshot(),
    nepseRealDataService.getStockDetail(symbol, Boolean(params.includeLive))
  ]);

  const stock = snapshot.stocks.find((s) => s.symbol.toUpperCase() === symbol);

  if (timeframe === '5M') {
    const intradayCandles: OhlcvCandle[] = [];
    if (detail.intradayBars && detail.intradayBars.length >= 2) {
      let lastUnix = 0;
      for (const bar of detail.intradayBars) {
        let unixSec = Number(bar.time);
        if (!Number.isFinite(unixSec) || unixSec <= 0) {
          const parsed = Date.parse(String(bar.time));
          unixSec = Number.isFinite(parsed) ? Math.floor(parsed / 1000) : 0;
        }
        if (unixSec <= 0 || !Number.isFinite(bar.close) || bar.close <= 0) continue;
        if (unixSec <= lastUnix) unixSec = lastUnix + 60;
        lastUnix = unixSec;
        intradayCandles.push({
          time: unixSec,
          open: round2(bar.open > 0 ? bar.open : bar.close),
          high: round2(bar.high > 0 ? bar.high : bar.close),
          low: round2(bar.low > 0 ? bar.low : bar.close),
          close: round2(bar.close),
          volume: Math.max(0, Number(bar.volume || 0))
        });
      }
    } else {
      const fsPayload = await nepseRealDataService.getFloorsheetPayload({ symbol, all: true, limit: 1500 });
      const symTrades = [...fsPayload.trades]
        .filter((t) => t.symbol.toUpperCase() === symbol)
        .sort((a, b) => a.tradeId - b.tradeId);

      if (symTrades.length >= 3) {
        const bucketCount = Math.min(48, Math.max(5, Math.floor(symTrades.length / 2)));
        const chunkSize = Math.max(1, Math.ceil(symTrades.length / bucketCount));
        const dateBase = fsPayload.date || snapshot.date || new Date().toISOString().slice(0, 10);
        let prevTime = 0;

        for (let idx = 0; idx < symTrades.length; idx += chunkSize) {
          const slice = symTrades.slice(idx, idx + chunkSize);
          const firstTimeStr = (slice[0].time || '11:00:00').trim();
          const hms = firstTimeStr.length === 5 ? `${firstTimeStr}:00` : firstTimeStr.slice(0, 8);
          let unixSec = Math.floor(Date.parse(`${dateBase}T${hms}+05:45`) / 1000);
          if (!Number.isFinite(unixSec) || unixSec <= 0) {
            unixSec = Math.floor(Date.now() / 1000) - (bucketCount - intradayCandles.length) * 300;
          }
          if (unixSec <= prevTime) unixSec = prevTime + 60;
          prevTime = unixSec;

          const open = slice[0].rate;
          const close = slice[slice.length - 1].rate;
          const high = Math.max(...slice.map((s) => s.rate));
          const low = Math.min(...slice.map((s) => s.rate));
          const volume = slice.reduce((acc, s) => acc + s.quantity, 0);
          intradayCandles.push({
            time: unixSec,
            open: round2(open),
            high: round2(high),
            low: round2(low),
            close: round2(close),
            volume
          });
        }
      }
    }

    if (intradayCandles.length > 0) {
      return computeTechnicalIndicatorsFromCandles(intradayCandles, symbol, timeframe, adjustmentMode);
    }
  }

  const isMonthly = timeframe === '1M_MONTH';
  const isWeekly = timeframe === '1W';
  const rawDaily =
    isMonthly || isWeekly
      ? detail.historyMAX?.length
        ? detail.historyMAX
        : detail.history5Y || []
      : timeframe === '1H' || timeframe === '4H'
      ? detail.history1Y || []
      : detail.history5Y?.length
      ? detail.history5Y
      : detail.history1Y || [];

  const dailyAdjusted =
    adjustmentMode !== 'unadjusted' && detail.corporateActions?.length
      ? adjustHistoricalSeries(rawDaily, detail.corporateActions, adjustmentMode).series
      : rawDaily;

  let candles = aggregateDailyBuckets(
    dailyAdjusted,
    isMonthly ? 'MONTHLY' : isWeekly ? 'WEEKLY' : 'DAILY'
  );

  if (candles.length === 0 && stock && stock.ltp > 0) {
    candles = [
      {
        time: snapshot.date || new Date().toISOString().slice(0, 10),
        open: round2(stock.open || stock.previousClose || stock.ltp),
        high: round2(stock.high || stock.ltp),
        low: round2(stock.low || stock.ltp),
        close: round2(stock.ltp),
        volume: stock.volume || 0
      }
    ];
  }

  let compareCandles: Array<{ time: string | number; close: number }> | undefined;
  if (compareSymbol && compareSymbol !== symbol) {
    if (compareSymbol === 'NEPSE') {
      const bench = await nepseRealDataService.getNepseDailyBenchmark(2000);
      compareCandles = aggregateDailyBuckets(
        bench.series.map((pt) => ({
          date: pt.date,
          open: pt.close,
          high: pt.high || pt.close,
          low: pt.low || pt.close,
          close: pt.close,
          volume: 0
        })),
        isMonthly ? 'MONTHLY' : isWeekly ? 'WEEKLY' : 'DAILY'
      ).map((c) => ({ time: c.time, close: c.close }));
    } else {
      const peerDetail = await nepseRealDataService.getStockDetail(compareSymbol, false);
      const peerRaw =
        isMonthly || isWeekly
          ? peerDetail.historyMAX?.length
            ? peerDetail.historyMAX
            : peerDetail.history5Y || []
          : peerDetail.history5Y?.length
          ? peerDetail.history5Y
          : peerDetail.history1Y || [];
      const peerAdj =
        adjustmentMode !== 'unadjusted' && peerDetail.corporateActions?.length
          ? adjustHistoricalSeries(peerRaw, peerDetail.corporateActions, adjustmentMode).series
          : peerRaw;
      compareCandles = aggregateDailyBuckets(
        peerAdj,
        isMonthly ? 'MONTHLY' : isWeekly ? 'WEEKLY' : 'DAILY'
      ).map((c) => ({ time: c.time, close: c.close }));
    }
  }

  return computeTechnicalIndicatorsFromCandles(
    candles,
    symbol,
    timeframe,
    adjustmentMode,
    compareCandles,
    compareSymbol
  );
}
