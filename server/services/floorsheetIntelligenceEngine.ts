import fs from 'fs';
import path from 'path';
import type { OrderBookLevel, OrderBookPayload } from '../../src/data/nepseData.ts';
import type { NepseBroker, NepseFloorSheetTrade } from '../../src/data/floorsheetData.ts';
import { nepseRealDataService } from './nepseRealDataService.ts';
import {
  recordFloorsheetHygieneToDataLake,
  recordOrderBookDepthSnapshot
} from './nepseDataLake.ts';
import {
  classifyPriceLimitMagnet,
  computeJonesSizeTierBreakdown,
  getEffectivePriceLimitPct,
  type JonesSizeTierBreakdown,
  type LimitMagnetRegime
} from './marketMicrostructureEngine.ts';

const CACHE_DIR = path.join(process.cwd(), 'server', 'cache');

interface BrokerSymbolAgg {
  buyQty: number;
  sellQty: number;
  buyAmt: number;
  sellAmt: number;
  trades: number;
}

interface DailyFloorsheetSummary {
  date: string;
  totalTrades: number;
  totalVolume: number;
  totalTurnover: number;
  brokersMasked: boolean;
  byBroker: Record<number, BrokerSymbolAgg>;
  bySymbol: Record<string, { turnover: number; volume: number; trades: number; vwap: number }>;
  // Keyed as `${symbol}|${brokerNo}`
  byPair: Record<string, BrokerSymbolAgg>;
}

export interface BrokerStreakItem {
  brokerNo: number;
  brokerName: string;
  symbol: string; // 'MARKET' when market-wide
  side: 'ACCUMULATING' | 'DISTRIBUTING';
  streakDays: number;
  calendarSpanDays: number;
  streakStartDate: string;
  latestDate: string;
  todayBuyShares: number;
  todaySellShares: number;
  todayNetShares: number;
  todayNetAmount: number;
  todaySharePct: number;
  streakNetShares: number;
  streakNetAmount: number;
  avgExecutionPrice: number;
  dailyHistory: Array<{
    date: string;
    buyAmt: number;
    sellAmt: number;
    netAmt: number;
    netShares: number;
  }>;
}

export interface OrderBookAnalysis {
  symbol: string;
  marketStatus: 'OPEN' | 'CLOSED';
  isLiveDepth: boolean;
  ltp: number;
  prevClose: number;
  totalBuyQty: number;
  totalSellQty: number;
  imbalancePct: number; // +100 = all bids, -100 = all asks
  bestBid: number;
  bestAsk: number;
  spread: number;
  spreadPct: number;
  topBidWall: OrderBookLevel | null;
  topAskWall: OrderBookLevel | null;
  buys: OrderBookLevel[];
  sells: OrderBookLevel[];
  pressureLabel: 'STRONG_BID_SUPPORT' | 'MODERATE_BID_LEAN' | 'BALANCED_BOOK' | 'MODERATE_ASK_PRESSURE' | 'HEAVY_ASK_WALL' | 'POST_CLOSE_CLEARED';
  explanation: string;
}

export interface FloorsheetMicrostructure {
  totalTrades: number;
  totalShares: number;
  totalTurnover: number;
  vwap: number;
  avgTicketAmount: number;
  top5BuyersConcentrationPct: number;
  top5SellersConcentrationPct: number;
  concentrationSpreadPct: number;
  blockTradesCount: number;
  blockTurnoverPct: number;
  retailTradesCount: number;
  retailTurnoverPct: number;
  crossTradesCount: number;
  crossTurnoverPct: number;
  firstHalfTurnover: number;
  secondHalfTurnover: number;
  firstHalfVwap: number;
  secondHalfVwap: number;
  absorptionRegime:
    | 'INSTITUTIONAL_ABSORPTION'
    | 'SYNDICATE_DISTRIBUTION'
    | 'BALANCED_AUCTION'
    | 'INTRADAY_MASKED';
  sizeTierSummary?: JonesSizeTierBreakdown;
}

export interface DailyFlowPoint {
  date: string;
  totalTurnover: number;
  totalVolume: number;
  netInstitutionalAmount: number; // Net flow of top accumulating vs distributing cluster or filtered entity
  topBuyerBrokerNo: number | null;
  topBuyerNetAmount: number;
  topSellerBrokerNo: number | null;
  topSellerNetAmount: number;
  vwap: number;
  stance: 'ACCUMULATION' | 'DISTRIBUTION' | 'BALANCED';
}

export interface FloorsheetAnalysisPayload {
  asOfDate: string;
  analyzedDates: string[];
  lookbackSessionsCount: number;
  scope: {
    mode: 'MARKET' | 'SYMBOL' | 'BROKER' | 'SYMBOL_AND_BROKER';
    symbol: string | null;
    brokerNo: number | null;
    brokerName: string | null;
    focusOrderBookSymbol: string;
  };
  brokersMaskedIntraday: boolean;
  verdictBadge:
    | 'STRONG_ACCUMULATION'
    | 'STEADY_ACCUMULATION'
    | 'NEUTRAL_ROTATION'
    | 'STEADY_DISTRIBUTION'
    | 'HEAVY_DISTRIBUTION'
    | 'INTRADAY_MASKED';
  headline: string;
  narrativeBullets: string[];
  microstructure: FloorsheetMicrostructure;
  topAccumulators: BrokerStreakItem[];
  topDistributors: BrokerStreakItem[];
  dailyTimeline: DailyFlowPoint[];
  orderBookAnalysis: OrderBookAnalysis;
  topActiveSymbolsInSession: Array<{
    symbol: string;
    turnover: number;
    volume: number;
    trades: number;
    limitBandWidthPct?: number;
    limitMagnetRegime?: LimitMagnetRegime;
  }>;
}

function readSummaryCache(date: string): DailyFloorsheetSummary | null {
  try {
    const file = path.join(CACHE_DIR, `fs_summary_${date}.json`);
    if (!fs.existsSync(file)) return null;
    return JSON.parse(fs.readFileSync(file, 'utf-8')) as DailyFloorsheetSummary;
  } catch {
    return null;
  }
}

function writeSummaryCache(summary: DailyFloorsheetSummary): void {
  try {
    if (!fs.existsSync(CACHE_DIR)) fs.mkdirSync(CACHE_DIR, { recursive: true });
    const file = path.join(CACHE_DIR, `fs_summary_${summary.date}.json`);
    fs.writeFileSync(file, JSON.stringify(summary));
  } catch {
    // ignore disk cache write failure
  }
}

function summarizeTrades(date: string, trades: NepseFloorSheetTrade[]): DailyFloorsheetSummary {
  const byBroker: Record<number, BrokerSymbolAgg> = {};
  const bySymbolRaw: Record<string, { turnover: number; volume: number; trades: number }> = {};
  const byPair: Record<string, BrokerSymbolAgg> = {};

  let totalVolume = 0;
  let totalTurnover = 0;
  let nonZeroBrokerTrades = 0;

  for (const t of trades) {
    totalVolume += t.quantity;
    totalTurnover += t.amount;
    if (t.buyerBroker > 0 || t.sellerBroker > 0) nonZeroBrokerTrades += 1;

    if (!bySymbolRaw[t.symbol]) {
      bySymbolRaw[t.symbol] = { turnover: 0, volume: 0, trades: 0 };
    }
    bySymbolRaw[t.symbol].turnover += t.amount;
    bySymbolRaw[t.symbol].volume += t.quantity;
    bySymbolRaw[t.symbol].trades += 1;

    if (t.buyerBroker > 0) {
      if (!byBroker[t.buyerBroker]) {
        byBroker[t.buyerBroker] = { buyQty: 0, sellQty: 0, buyAmt: 0, sellAmt: 0, trades: 0 };
      }
      byBroker[t.buyerBroker].buyQty += t.quantity;
      byBroker[t.buyerBroker].buyAmt += t.amount;
      byBroker[t.buyerBroker].trades += 1;

      const pairKey = `${t.symbol}|${t.buyerBroker}`;
      if (!byPair[pairKey]) {
        byPair[pairKey] = { buyQty: 0, sellQty: 0, buyAmt: 0, sellAmt: 0, trades: 0 };
      }
      byPair[pairKey].buyQty += t.quantity;
      byPair[pairKey].buyAmt += t.amount;
      byPair[pairKey].trades += 1;
    }

    if (t.sellerBroker > 0) {
      if (!byBroker[t.sellerBroker]) {
        byBroker[t.sellerBroker] = { buyQty: 0, sellQty: 0, buyAmt: 0, sellAmt: 0, trades: 0 };
      }
      byBroker[t.sellerBroker].sellQty += t.quantity;
      byBroker[t.sellerBroker].sellAmt += t.amount;
      byBroker[t.sellerBroker].trades += 1;

      const pairKey = `${t.symbol}|${t.sellerBroker}`;
      if (!byPair[pairKey]) {
        byPair[pairKey] = { buyQty: 0, sellQty: 0, buyAmt: 0, sellAmt: 0, trades: 0 };
      }
      byPair[pairKey].sellQty += t.quantity;
      byPair[pairKey].sellAmt += t.amount;
      byPair[pairKey].trades += 1;
    }
  }

  const bySymbol: Record<string, { turnover: number; volume: number; trades: number; vwap: number }> = {};
  for (const [sym, agg] of Object.entries(bySymbolRaw)) {
    bySymbol[sym] = {
      ...agg,
      vwap: agg.volume > 0 ? Math.round((agg.turnover / agg.volume) * 100) / 100 : 0
    };
  }

  return {
    date,
    totalTrades: trades.length,
    totalVolume,
    totalTurnover,
    brokersMasked: trades.length > 0 && nonZeroBrokerTrades === 0,
    byBroker,
    bySymbol,
    byPair
  };
}

function calendarDaysBetween(startIso: string, endIso: string): number {
  const s = Date.parse(startIso);
  const e = Date.parse(endIso);
  if (Number.isNaN(s) || Number.isNaN(e)) return 1;
  return Math.max(1, Math.round(Math.abs(e - s) / 86_400_000) + 1);
}

function formatRupeesCompact(val: number): string {
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  if (abs >= 10_000_000) return `${sign}रू ${(abs / 10_000_000).toFixed(2)} Cr`;
  if (abs >= 100_000) return `${sign}रू ${(abs / 100_000).toFixed(2)} L`;
  return `${sign}रू ${Math.round(abs).toLocaleString()}`;
}

function computeMicrostructure(trades: NepseFloorSheetTrade[]): FloorsheetMicrostructure {
  if (trades.length === 0) {
    return {
      totalTrades: 0,
      totalShares: 0,
      totalTurnover: 0,
      vwap: 0,
      avgTicketAmount: 0,
      top5BuyersConcentrationPct: 0,
      top5SellersConcentrationPct: 0,
      concentrationSpreadPct: 0,
      blockTradesCount: 0,
      blockTurnoverPct: 0,
      retailTradesCount: 0,
      retailTurnoverPct: 0,
      crossTradesCount: 0,
      crossTurnoverPct: 0,
      firstHalfTurnover: 0,
      secondHalfTurnover: 0,
      firstHalfVwap: 0,
      secondHalfVwap: 0,
      absorptionRegime: 'BALANCED_AUCTION',
      sizeTierSummary: computeJonesSizeTierBreakdown([])
    };
  }

  let totalShares = 0;
  let totalTurnover = 0;
  let blockTradesCount = 0;
  let blockTurnover = 0;
  let retailTradesCount = 0;
  let retailTurnover = 0;
  let crossTradesCount = 0;
  let crossTurnover = 0;
  let firstHalfTurnover = 0;
  let firstHalfQty = 0;
  let secondHalfTurnover = 0;
  let secondHalfQty = 0;
  let nonZeroBrokerTrades = 0;

  const buyByBroker: Record<number, number> = {};
  const sellByBroker: Record<number, number> = {};

  for (const t of trades) {
    totalShares += t.quantity;
    totalTurnover += t.amount;

    if (t.amount >= 500_000 || t.quantity >= 1000) {
      blockTradesCount += 1;
      blockTurnover += t.amount;
    } else if (t.amount < 100_000) {
      retailTradesCount += 1;
      retailTurnover += t.amount;
    }

    if (t.buyerBroker > 0 && t.buyerBroker === t.sellerBroker) {
      crossTradesCount += 1;
      crossTurnover += t.amount;
    }

    if (t.buyerBroker > 0) {
      buyByBroker[t.buyerBroker] = (buyByBroker[t.buyerBroker] || 0) + t.amount;
      nonZeroBrokerTrades += 1;
    }
    if (t.sellerBroker > 0) {
      sellByBroker[t.sellerBroker] = (sellByBroker[t.sellerBroker] || 0) + t.amount;
      nonZeroBrokerTrades += 1;
    }

    const hh = Number((t.time || '13:00').slice(0, 2));
    if (!Number.isNaN(hh) && hh < 13) {
      firstHalfTurnover += t.amount;
      firstHalfQty += t.quantity;
    } else {
      secondHalfTurnover += t.amount;
      secondHalfQty += t.quantity;
    }
  }

  const top5BuyAmt = Object.values(buyByBroker)
    .sort((a, b) => b - a)
    .slice(0, 5)
    .reduce((acc, v) => acc + v, 0);
  const top5SellAmt = Object.values(sellByBroker)
    .sort((a, b) => b - a)
    .slice(0, 5)
    .reduce((acc, v) => acc + v, 0);

  const top5BuyersConcentrationPct = totalTurnover > 0 ? Math.round((top5BuyAmt / totalTurnover) * 1000) / 10 : 0;
  const top5SellersConcentrationPct = totalTurnover > 0 ? Math.round((top5SellAmt / totalTurnover) * 1000) / 10 : 0;
  const concentrationSpreadPct = Math.round((top5BuyersConcentrationPct - top5SellersConcentrationPct) * 10) / 10;

  let absorptionRegime: FloorsheetMicrostructure['absorptionRegime'] = 'BALANCED_AUCTION';
  if (nonZeroBrokerTrades === 0) {
    absorptionRegime = 'INTRADAY_MASKED';
  } else if (concentrationSpreadPct >= 5) {
    absorptionRegime = 'INSTITUTIONAL_ABSORPTION';
  } else if (concentrationSpreadPct <= -5) {
    absorptionRegime = 'SYNDICATE_DISTRIBUTION';
  }

  return {
    totalTrades: trades.length,
    totalShares,
    totalTurnover,
    vwap: totalShares > 0 ? Math.round((totalTurnover / totalShares) * 100) / 100 : 0,
    avgTicketAmount: trades.length > 0 ? Math.round(totalTurnover / trades.length) : 0,
    top5BuyersConcentrationPct,
    top5SellersConcentrationPct,
    concentrationSpreadPct,
    blockTradesCount,
    blockTurnoverPct: totalTurnover > 0 ? Math.round((blockTurnover / totalTurnover) * 1000) / 10 : 0,
    retailTradesCount,
    retailTurnoverPct: totalTurnover > 0 ? Math.round((retailTurnover / totalTurnover) * 1000) / 10 : 0,
    crossTradesCount,
    crossTurnoverPct: totalTurnover > 0 ? Math.round((crossTurnover / totalTurnover) * 1000) / 10 : 0,
    firstHalfTurnover,
    secondHalfTurnover,
    firstHalfVwap: firstHalfQty > 0 ? Math.round((firstHalfTurnover / firstHalfQty) * 100) / 100 : 0,
    secondHalfVwap: secondHalfQty > 0 ? Math.round((secondHalfTurnover / secondHalfQty) * 100) / 100 : 0,
    absorptionRegime,
    sizeTierSummary: computeJonesSizeTierBreakdown(trades)
  };
}

function analyzeOrderBookDepth(ob: OrderBookPayload): OrderBookAnalysis {
  const bestBid = ob.buys[0]?.price || 0;
  const bestAsk = ob.sells[0]?.price || 0;
  const spread = bestAsk > 0 && bestBid > 0 ? Math.round((bestAsk - bestBid) * 100) / 100 : 0;
  const spreadPct = bestBid > 0 && spread > 0 ? Math.round((spread / bestBid) * 10000) / 100 : 0;

  const totalBuyQty = ob.totalBuyQty || ob.buys.reduce((a, b) => a + b.quantity, 0);
  const totalSellQty = ob.totalSellQty || ob.sells.reduce((a, s) => a + s.quantity, 0);
  const denom = totalBuyQty + totalSellQty;
  const imbalancePct = denom > 0 ? Math.round(((totalBuyQty - totalSellQty) / denom) * 1000) / 10 : 0;

  const topBidWall =
    ob.buys.length > 0 ? [...ob.buys].sort((a, b) => b.quantity - a.quantity)[0] : null;
  const topAskWall =
    ob.sells.length > 0 ? [...ob.sells].sort((a, b) => b.quantity - a.quantity)[0] : null;

  if (!ob.isLiveDepth || (ob.buys.length === 0 && ob.sells.length === 0)) {
    return {
      symbol: ob.symbol,
      marketStatus: ob.marketStatus,
      isLiveDepth: false,
      ltp: ob.ltp,
      prevClose: ob.prevClose,
      totalBuyQty,
      totalSellQty,
      imbalancePct: 0,
      bestBid: 0,
      bestAsk: 0,
      spread: 0,
      spreadPct: 0,
      topBidWall: null,
      topAskWall: null,
      buys: ob.buys,
      sells: ob.sells,
      pressureLabel: 'POST_CLOSE_CLEARED',
      explanation:
        ob.marketStatus === 'OPEN'
          ? `NEPSE continuous matching is live for ${ob.symbol} (LTP रू ${ob.ltp.toFixed(1)}); waiting for active top-5 bid/ask queue levels to post.`
          : `NEPSE trading session is currently CLOSED (${ob.scheduleNote}). Intraday resting limit orders clear at 15:00 NPT — latest closing LTP stands at रू ${ob.ltp.toFixed(1)} (Prev Close रू ${ob.prevClose.toFixed(1)}). Live 5-level bid/ask imbalance tracking resumes automatically on the next trading session (11:00–15:00 NPT).`
    };
  }

  let pressureLabel: OrderBookAnalysis['pressureLabel'] = 'BALANCED_BOOK';
  if (imbalancePct >= 25) pressureLabel = 'STRONG_BID_SUPPORT';
  else if (imbalancePct >= 8) pressureLabel = 'MODERATE_BID_LEAN';
  else if (imbalancePct <= -25) pressureLabel = 'HEAVY_ASK_WALL';
  else if (imbalancePct <= -8) pressureLabel = 'MODERATE_ASK_PRESSURE';

  const explanation =
    `${ob.symbol} live 5-level order book shows ${totalBuyQty.toLocaleString()} shares on bids vs ${totalSellQty.toLocaleString()} shares on asks (${imbalancePct >= 0 ? '+' : ''}${imbalancePct.toFixed(1)}% depth imbalance, spread रू ${spread.toFixed(1)} / ${spreadPct.toFixed(2)}%). ` +
    `${topBidWall ? `Strongest bid support sits at रू ${topBidWall.price.toFixed(1)} (${topBidWall.quantity.toLocaleString()} sh across ${topBidWall.orders} orders)` : ''}` +
    `${topAskWall ? ` while heaviest overhead supply rests at रू ${topAskWall.price.toFixed(1)} (${topAskWall.quantity.toLocaleString()} sh across ${topAskWall.orders} orders).` : '.'}`;

  return {
    symbol: ob.symbol,
    marketStatus: ob.marketStatus,
    isLiveDepth: true,
    ltp: ob.ltp,
    prevClose: ob.prevClose,
    totalBuyQty,
    totalSellQty,
    imbalancePct,
    bestBid,
    bestAsk,
    spread,
    spreadPct,
    topBidWall,
    topAskWall,
    buys: ob.buys,
    sells: ob.sells,
    pressureLabel,
    explanation
  };
}

function buildStreakForKey(params: {
  orderedDates: string[];
  summaries: Record<string, DailyFloorsheetSummary>;
  getEntry: (sum: DailyFloorsheetSummary) => BrokerSymbolAgg | undefined;
  getDenominator: (sum: DailyFloorsheetSummary) => number;
  brokerNo: number;
  brokerName: string;
  symbol: string;
}): BrokerStreakItem | null {
  const { orderedDates, summaries, getEntry, getDenominator, brokerNo, brokerName, symbol } = params;
  const latestDate = orderedDates[0];
  const latestSum = summaries[latestDate];
  if (!latestSum) return null;

  const latestAgg = getEntry(latestSum);
  if (!latestAgg) return null;

  const todayNetAmount = latestAgg.buyAmt - latestAgg.sellAmt;
  const todayNetShares = latestAgg.buyQty - latestAgg.sellQty;
  if (Math.abs(todayNetAmount) < 10_000 && Math.abs(todayNetShares) === 0) return null;

  const side: 'ACCUMULATING' | 'DISTRIBUTING' = todayNetAmount >= 0 ? 'ACCUMULATING' : 'DISTRIBUTING';
  const denomToday = getDenominator(latestSum);
  const dominantTodayAmt = side === 'ACCUMULATING' ? latestAgg.buyAmt : latestAgg.sellAmt;
  const todaySharePct = denomToday > 0 ? Math.round((dominantTodayAmt / denomToday) * 1000) / 10 : 0;

  let streakDays = 0;
  let streakStartDate = latestDate;
  let streakNetShares = 0;
  let streakNetAmount = 0;
  let streakDomQty = 0;
  let streakDomAmt = 0;
  let missedDaysInRow = 0;

  const dailyHistory: BrokerStreakItem['dailyHistory'] = [];

  for (const d of orderedDates) {
    const sum = summaries[d];
    if (!sum || sum.brokersMasked) {
      // Do not break streak on masked intraday day if we are looking backwards from closed days
      if (d !== latestDate) missedDaysInRow += 1;
      if (missedDaysInRow >= 2) break;
      continue;
    }

    const entry = getEntry(sum);
    if (!entry || (entry.buyAmt === 0 && entry.sellAmt === 0)) {
      missedDaysInRow += 1;
      dailyHistory.push({ date: d, buyAmt: 0, sellAmt: 0, netAmt: 0, netShares: 0 });
      if (missedDaysInRow >= 2) break; // Allow 1 quiet day without breaking active multi-day campaign, stop at 2 inactive days
      continue;
    }

    const netAmt = entry.buyAmt - entry.sellAmt;
    const netSh = entry.buyQty - entry.sellQty;
    const sameDirection = side === 'ACCUMULATING' ? netAmt > 0 : netAmt < 0;

    if (!sameDirection) {
      break;
    }

    missedDaysInRow = 0;
    streakDays += 1;
    streakStartDate = d;
    streakNetShares += netSh;
    streakNetAmount += netAmt;
    streakDomQty += side === 'ACCUMULATING' ? entry.buyQty : entry.sellQty;
    streakDomAmt += side === 'ACCUMULATING' ? entry.buyAmt : entry.sellAmt;

    dailyHistory.push({
      date: d,
      buyAmt: entry.buyAmt,
      sellAmt: entry.sellAmt,
      netAmt,
      netShares: netSh
    });
  }

  if (streakDays === 0) return null;

  return {
    brokerNo,
    brokerName,
    symbol,
    side,
    streakDays,
    calendarSpanDays: calendarDaysBetween(streakStartDate, latestDate),
    streakStartDate,
    latestDate,
    todayBuyShares: latestAgg.buyQty,
    todaySellShares: latestAgg.sellQty,
    todayNetShares,
    todayNetAmount,
    todaySharePct,
    streakNetShares,
    streakNetAmount,
    avgExecutionPrice: streakDomQty > 0 ? Math.round((streakDomAmt / streakDomQty) * 100) / 100 : 0,
    dailyHistory: dailyHistory.reverse()
  };
}

export async function analyzeFloorsheetAndOrderBook(params?: {
  date?: string;
  symbol?: string;
  broker?: number;
  focusSymbol?: string;
  lookbackDays?: number;
}): Promise<FloorsheetAnalysisPayload> {
  const brokersMap: Record<number, NepseBroker> = await nepseRealDataService.ensureBrokersPopulated();
  const allDates = nepseRealDataService.getAvailableFloorsheetDatesList();
  const lookbackLimit = Math.min(Math.max(params?.lookbackDays || 10, 3), 15);

  const requestedDate = params?.date && allDates.includes(params.date) ? params.date : allDates[0];
  const startIdx = requestedDate ? Math.max(0, allDates.indexOf(requestedDate)) : 0;
  const candidateDates = allDates.slice(startIdx, startIdx + lookbackLimit);
  const activeSessionDate = allDates[0] || requestedDate;

  // Load or build compact per-date summaries in bounded parallel (uncached historical CSVs fetched cleanly)
  const summaries: Record<string, DailyFloorsheetSummary> = {};
  let activeDayTrades: NepseFloorSheetTrade[] = [];

  await Promise.all(
    candidateDates.map(async (d) => {
      try {
        // Active top session is always computed fresh from memory (in case live prints keep arriving)
        if (d === requestedDate || d === activeSessionDate) {
          const trades = await nepseRealDataService.getFloorsheetTradesForDate(d);
          let effectiveTrades = trades;
          if (trades.length > 0) {
            const hygiene = recordFloorsheetHygieneToDataLake({ tradeDate: d, trades });
            if (hygiene.cleanedTrades.length > 0) {
              effectiveTrades = hygiene.cleanedTrades;
            }
          }
          if (d === requestedDate) activeDayTrades = effectiveTrades;
          if (effectiveTrades.length > 0) {
            const sum = summarizeTrades(d, effectiveTrades);
            summaries[d] = sum;
            if (!sum.brokersMasked) writeSummaryCache(sum);
          }
          return;
        }

        const cached = readSummaryCache(d);
        if (cached && cached.totalTrades > 0 && !cached.brokersMasked) {
          summaries[d] = cached;
          return;
        }

        const trades = await nepseRealDataService.getFloorsheetTradesForDate(d);
        if (trades.length > 0) {
          const hygiene = recordFloorsheetHygieneToDataLake({ tradeDate: d, trades });
          const effectiveTrades = hygiene.cleanedTrades.length > 0 ? hygiene.cleanedTrades : trades;
          const sum = summarizeTrades(d, effectiveTrades);
          summaries[d] = sum;
          if (!sum.brokersMasked) writeSummaryCache(sum);
        }
      } catch (err) {
        console.warn(`[FloorsheetIntelligence] Skipped date ${d}:`, err);
      }
    })
  );

  const orderedDates = candidateDates.filter((d) => Boolean(summaries[d]));
  const primaryDate = orderedDates[0] || requestedDate || activeSessionDate || new Date().toISOString().slice(0, 10);
  const primarySummary = summaries[primaryDate];

  const symbolFilter = params?.symbol?.trim().toUpperCase() || null;
  const brokerFilter = params?.broker && !Number.isNaN(params.broker) && params.broker > 0 ? params.broker : null;

  const getBrokerName = (bNo: number): string => brokersMap[bNo]?.name || `Broker #${bNo}`;

  // Filter active session trades strictly to current user scope for exact microstructure breakdown
  let scopedTrades = activeDayTrades;
  if (symbolFilter) {
    scopedTrades = scopedTrades.filter((t) => t.symbol === symbolFilter);
  }
  if (brokerFilter) {
    scopedTrades = scopedTrades.filter((t) => t.buyerBroker === brokerFilter || t.sellerBroker === brokerFilter);
  }

  const microstructure = computeMicrostructure(scopedTrades);
  const brokersMaskedIntraday =
    scopedTrades.length > 0 && microstructure.absorptionRegime === 'INTRADAY_MASKED';

  const effectiveBandPct = getEffectivePriceLimitPct(primaryDate);
  const topActiveSymbolsInSession = primarySummary
    ? Object.entries(primarySummary.bySymbol)
        .map(([sym, stats]) => {
          const q = nepseRealDataService.getCachedStockQuote(sym);
          const magnet = classifyPriceLimitMagnet(q?.changePercent ?? 0, effectiveBandPct);
          return {
            symbol: sym,
            ...stats,
            limitBandWidthPct: effectiveBandPct,
            limitMagnetRegime: magnet.limitMagnetRegime
          };
        })
        .sort((a, b) => b.turnover - a.turnover)
        .slice(0, 12)
    : [];

  const focusOrderBookSymbol =
    symbolFilter ||
    params?.focusSymbol?.trim().toUpperCase() ||
    topActiveSymbolsInSession[0]?.symbol ||
    'NABIL';

  // Fetch official live/closing Order Book for the focus symbol
  let orderBookPayload: OrderBookPayload;
  try {
    orderBookPayload = await nepseRealDataService.getOrderBook(focusOrderBookSymbol);
    recordOrderBookDepthSnapshot(orderBookPayload, 'NEPSE_LIVE');
  } catch {
    const q = nepseRealDataService.getCachedStockQuote(focusOrderBookSymbol);
    orderBookPayload = {
      symbol: focusOrderBookSymbol,
      securityId: null,
      marketStatus: 'CLOSED',
      scheduleNote: 'Market Closed',
      lastUpdated: new Date().toISOString(),
      totalBuyQty: 0,
      totalSellQty: 0,
      ltp: q?.ltp || 0,
      prevClose: q?.previousClose || 0,
      open: q?.open || 0,
      high: q?.high || 0,
      low: q?.low || 0,
      volume: q?.volume || 0,
      turnover: q?.turnover || 0,
      totalTrades: 0,
      high52w: q?.high52w || 0,
      low52w: q?.low52w || 0,
      buys: [],
      sells: [],
      source: 'Cached Quote',
      isLiveDepth: false
    };
  }
  const orderBookAnalysis = analyzeOrderBookDepth(orderBookPayload);

  // Build Multi-Day Accumulation & Distribution Streaks tailored to Scope
  const accStreaks: BrokerStreakItem[] = [];
  const distStreaks: BrokerStreakItem[] = [];

  if (primarySummary && !brokersMaskedIntraday) {
    if (symbolFilter && brokerFilter) {
      // Single (symbol, broker) streak
      const st = buildStreakForKey({
        orderedDates,
        summaries,
        getEntry: (sum) => sum.byPair[`${symbolFilter}|${brokerFilter}`],
        getDenominator: (sum) => sum.bySymbol[symbolFilter]?.turnover || 1,
        brokerNo: brokerFilter,
        brokerName: getBrokerName(brokerFilter),
        symbol: symbolFilter
      });
      if (st) {
        if (st.side === 'ACCUMULATING') accStreaks.push(st);
        else distStreaks.push(st);
      }
    } else if (symbolFilter) {
      // Every broker trading symbolFilter on primaryDate
      const prefix = `${symbolFilter}|`;
      for (const pairKey of Object.keys(primarySummary.byPair)) {
        if (!pairKey.startsWith(prefix)) continue;
        const bNo = Number(pairKey.slice(prefix.length));
        if (!bNo) continue;
        const st = buildStreakForKey({
          orderedDates,
          summaries,
          getEntry: (sum) => sum.byPair[`${symbolFilter}|${bNo}`],
          getDenominator: (sum) => sum.bySymbol[symbolFilter]?.turnover || 1,
          brokerNo: bNo,
          brokerName: getBrokerName(bNo),
          symbol: symbolFilter
        });
        if (st) {
          if (st.side === 'ACCUMULATING') accStreaks.push(st);
          else distStreaks.push(st);
        }
      }
    } else if (brokerFilter) {
      // Every stock traded by brokerFilter on primaryDate
      const suffix = `|${brokerFilter}`;
      for (const pairKey of Object.keys(primarySummary.byPair)) {
        if (!pairKey.endsWith(suffix)) continue;
        const sym = pairKey.slice(0, pairKey.length - suffix.length);
        const st = buildStreakForKey({
          orderedDates,
          summaries,
          getEntry: (sum) => sum.byPair[`${sym}|${brokerFilter}`],
          getDenominator: (sum) => sum.bySymbol[sym]?.turnover || 1,
          brokerNo: brokerFilter,
          brokerName: getBrokerName(brokerFilter),
          symbol: sym
        });
        if (st) {
          if (st.side === 'ACCUMULATING') accStreaks.push(st);
          else distStreaks.push(st);
        }
      }
    } else {
      // Market-wide: combine Top Market-Wide Brokers AND Top Individual (Symbol + Broker) Conviction Streaks
      const brokerIds = Object.keys(primarySummary.byBroker)
        .map(Number)
        .filter((n) => n > 0);
      for (const bNo of brokerIds) {
        const st = buildStreakForKey({
          orderedDates,
          summaries,
          getEntry: (sum) => sum.byBroker[bNo],
          getDenominator: (sum) => sum.totalTurnover || 1,
          brokerNo: bNo,
          brokerName: getBrokerName(bNo),
          symbol: 'MARKET'
        });
        if (st) {
          if (st.side === 'ACCUMULATING') accStreaks.push(st);
          else distStreaks.push(st);
        }
      }

      // Also scan top 15 active symbols' biggest pairs so traders see concrete ticker campaigns
      const topSymsSet = new Set(topActiveSymbolsInSession.slice(0, 12).map((s) => s.symbol));
      for (const pairKey of Object.keys(primarySummary.byPair)) {
        const [sym, bStr] = pairKey.split('|');
        if (!topSymsSet.has(sym)) continue;
        const bNo = Number(bStr);
        const agg = primarySummary.byPair[pairKey];
        if (!bNo || Math.abs(agg.buyAmt - agg.sellAmt) < 1_000_000) continue; // focus >= रू 10L net conviction
        const st = buildStreakForKey({
          orderedDates,
          summaries,
          getEntry: (sum) => sum.byPair[pairKey],
          getDenominator: (sum) => sum.bySymbol[sym]?.turnover || 1,
          brokerNo: bNo,
          brokerName: getBrokerName(bNo),
          symbol: sym
        });
        if (st && st.streakDays >= 2) {
          if (st.side === 'ACCUMULATING') accStreaks.push(st);
          else distStreaks.push(st);
        }
      }
    }
  }

  // Sort streaks by conviction: multi-day persistence first, then rupee magnitude
  accStreaks.sort((a, b) => {
    const scoreA = a.streakDays * 1.4 + Math.log10(Math.max(1000, Math.abs(a.streakNetAmount)));
    const scoreB = b.streakDays * 1.4 + Math.log10(Math.max(1000, Math.abs(b.streakNetAmount)));
    return scoreB - scoreA;
  });
  distStreaks.sort((a, b) => {
    const scoreA = a.streakDays * 1.4 + Math.log10(Math.max(1000, Math.abs(a.streakNetAmount)));
    const scoreB = b.streakDays * 1.4 + Math.log10(Math.max(1000, Math.abs(b.streakNetAmount)));
    return scoreB - scoreA;
  });

  // Build Daily Timeline across all analyzed dates
  const dailyTimeline: DailyFlowPoint[] = [...orderedDates]
    .reverse()
    .map((d) => {
      const sum = summaries[d];
      if (!sum) {
        return {
          date: d,
          totalTurnover: 0,
          totalVolume: 0,
          netInstitutionalAmount: 0,
          topBuyerBrokerNo: null,
          topBuyerNetAmount: 0,
          topSellerBrokerNo: null,
          topSellerNetAmount: 0,
          vwap: 0,
          stance: 'BALANCED'
        };
      }

      let totalTurnover = sum.totalTurnover;
      let totalVolume = sum.totalVolume;
      let vwap = totalVolume > 0 ? Math.round((totalTurnover / totalVolume) * 100) / 100 : 0;

      const netMap: Array<{ bNo: number; net: number }> = [];

      if (symbolFilter && brokerFilter) {
        const pair = sum.byPair[`${symbolFilter}|${brokerFilter}`];
        totalTurnover = pair ? pair.buyAmt + pair.sellAmt : 0;
        totalVolume = pair ? pair.buyQty + pair.sellQty : 0;
        vwap = sum.bySymbol[symbolFilter]?.vwap || 0;
        const net = pair ? pair.buyAmt - pair.sellAmt : 0;
        return {
          date: d,
          totalTurnover,
          totalVolume,
          netInstitutionalAmount: net,
          topBuyerBrokerNo: net > 0 ? brokerFilter : null,
          topBuyerNetAmount: net > 0 ? net : 0,
          topSellerBrokerNo: net < 0 ? brokerFilter : null,
          topSellerNetAmount: net < 0 ? Math.abs(net) : 0,
          vwap,
          stance: net > 100_000 ? 'ACCUMULATION' : net < -100_000 ? 'DISTRIBUTION' : 'BALANCED'
        };
      } else if (symbolFilter) {
        const symStats = sum.bySymbol[symbolFilter];
        totalTurnover = symStats?.turnover || 0;
        totalVolume = symStats?.volume || 0;
        vwap = symStats?.vwap || 0;
        const prefix = `${symbolFilter}|`;
        for (const [k, v] of Object.entries(sum.byPair)) {
          if (k.startsWith(prefix)) {
            netMap.push({ bNo: Number(k.slice(prefix.length)), net: v.buyAmt - v.sellAmt });
          }
        }
      } else if (brokerFilter) {
        const bAgg = sum.byBroker[brokerFilter];
        totalTurnover = bAgg ? bAgg.buyAmt + bAgg.sellAmt : 0;
        totalVolume = bAgg ? bAgg.buyQty + bAgg.sellQty : 0;
        const net = bAgg ? bAgg.buyAmt - bAgg.sellAmt : 0;
        return {
          date: d,
          totalTurnover,
          totalVolume,
          netInstitutionalAmount: net,
          topBuyerBrokerNo: net > 0 ? brokerFilter : null,
          topBuyerNetAmount: net > 0 ? net : 0,
          topSellerBrokerNo: net < 0 ? brokerFilter : null,
          topSellerNetAmount: net < 0 ? Math.abs(net) : 0,
          vwap: totalVolume > 0 ? Math.round((totalTurnover / totalVolume) * 100) / 100 : 0,
          stance: net > 100_000 ? 'ACCUMULATION' : net < -100_000 ? 'DISTRIBUTION' : 'BALANCED'
        };
      } else {
        for (const [bStr, v] of Object.entries(sum.byBroker)) {
          netMap.push({ bNo: Number(bStr), net: v.buyAmt - v.sellAmt });
        }
      }

      const sortedBuyers = netMap.filter((x) => x.net > 0).sort((a, b) => b.net - a.net);
      const sortedSellers = netMap.filter((x) => x.net < 0).sort((a, b) => a.net - b.net);
      const top3BuyNet = sortedBuyers.slice(0, 3).reduce((a, x) => a + x.net, 0);
      const top3SellNet = sortedSellers.slice(0, 3).reduce((a, x) => a + Math.abs(x.net), 0);
      const netInst = top3BuyNet - top3SellNet;

      return {
        date: d,
        totalTurnover,
        totalVolume,
        netInstitutionalAmount: netInst,
        topBuyerBrokerNo: sortedBuyers[0]?.bNo || null,
        topBuyerNetAmount: sortedBuyers[0]?.net || 0,
        topSellerBrokerNo: sortedSellers[0]?.bNo || null,
        topSellerNetAmount: Math.abs(sortedSellers[0]?.net || 0),
        vwap,
        stance:
          netInst > Math.max(200_000, totalTurnover * 0.03)
            ? 'ACCUMULATION'
            : netInst < -Math.max(200_000, totalTurnover * 0.03)
            ? 'DISTRIBUTION'
            : 'BALANCED'
      };
    });

  // Synthesize Verdict & Everyday Investor Narrative
  const leadAcc = accStreaks[0] || null;
  const leadDist = distStreaks[0] || null;

  let verdictBadge: FloorsheetAnalysisPayload['verdictBadge'] = 'NEUTRAL_ROTATION';
  let headline = '';
  const narrativeBullets: string[] = [];

  if (brokersMaskedIntraday) {
    verdictBadge = 'INTRADAY_MASKED';
    headline = `Live continuous matching active across ${microstructure.totalTrades.toLocaleString()} prints (${formatRupeesCompact(microstructure.totalTurnover)}); broker IDs unmask post-close at ~15:15 NPT.`;
    narrativeBullets.push(
      `While NEPSE masks intraday broker IDs during trading hours, order-size clustering shows ${microstructure.blockTradesCount.toLocaleString()} institutional block prints (${microstructure.blockTurnoverPct.toFixed(1)}% of turnover) vs ${microstructure.retailTradesCount.toLocaleString()} retail lots.`
    );
  } else {
    const netBiasScore =
      (leadAcc ? leadAcc.streakDays * 1.2 + Math.abs(leadAcc.todayNetAmount) / 2_000_000 : 0) -
      (leadDist ? leadDist.streakDays * 1.2 + Math.abs(leadDist.todayNetAmount) / 2_000_000 : 0) +
      microstructure.concentrationSpreadPct * 0.15;

    if (brokerFilter) {
      const bTimelineTotal = dailyTimeline.reduce((a, x) => a + x.netInstitutionalAmount, 0);
      const streakDir = dailyTimeline[dailyTimeline.length - 1]?.netInstitutionalAmount >= 0 ? 'ACCUMULATING' : 'DISTRIBUTING';
      let bConsec = 0;
      for (let i = dailyTimeline.length - 1; i >= 0; i--) {
        const pt = dailyTimeline[i];
        if ((streakDir === 'ACCUMULATING' && pt.netInstitutionalAmount > 0) || (streakDir === 'DISTRIBUTING' && pt.netInstitutionalAmount < 0)) {
          bConsec += 1;
        } else break;
      }
      verdictBadge = streakDir === 'ACCUMULATING' ? (bConsec >= 3 ? 'STRONG_ACCUMULATION' : 'STEADY_ACCUMULATION') : (bConsec >= 3 ? 'HEAVY_DISTRIBUTION' : 'STEADY_DISTRIBUTION');
      headline = `Broker #${brokerFilter} (${getBrokerName(brokerFilter)}) has been net ${streakDir.toLowerCase()} for ${bConsec} consecutive trading session${bConsec === 1 ? '' : 's'} (${formatRupeesCompact(bTimelineTotal)} net over ${orderedDates.length} analyzed sessions).`;
    } else if (symbolFilter) {
      if (microstructure.concentrationSpreadPct >= 10 || netBiasScore >= 4) {
        verdictBadge = 'STRONG_ACCUMULATION';
        headline = `${symbolFilter} shows concentrated institutional accumulation — Top 5 buyers control ${microstructure.top5BuyersConcentrationPct.toFixed(1)}% of volume vs ${microstructure.top5SellersConcentrationPct.toFixed(1)}% on the sell side.`;
      } else if (microstructure.concentrationSpreadPct >= 3 || netBiasScore >= 1.5) {
        verdictBadge = 'STEADY_ACCUMULATION';
        headline = `${symbolFilter} shows steady net accumulation (${formatRupeesCompact(microstructure.totalTurnover)} turnover across ${microstructure.totalTrades.toLocaleString()} full-session trades).`;
      } else if (microstructure.concentrationSpreadPct <= -10 || netBiasScore <= -4) {
        verdictBadge = 'HEAVY_DISTRIBUTION';
        headline = `${symbolFilter} shows concentrated broker distribution — Top 5 sellers supply ${microstructure.top5SellersConcentrationPct.toFixed(1)}% of volume into fragmented retail bids.`;
      } else if (microstructure.concentrationSpreadPct <= -3 || netBiasScore <= -1.5) {
        verdictBadge = 'STEADY_DISTRIBUTION';
        headline = `${symbolFilter} shows net supply overhang across recent floorsheet sessions (VWAP रू ${microstructure.vwap.toFixed(1)}).`;
      } else {
        verdictBadge = 'NEUTRAL_ROTATION';
        headline = `${symbolFilter} is experiencing two-way balanced rotation between buyers (${microstructure.top5BuyersConcentrationPct.toFixed(1)}%) and sellers (${microstructure.top5SellersConcentrationPct.toFixed(1)}%).`;
      }
    } else {
      if (microstructure.concentrationSpreadPct >= 4 || (leadAcc && leadAcc.streakDays >= 3 && netBiasScore > 1)) {
        verdictBadge = 'STEADY_ACCUMULATION';
        headline = `Full session analysis of ${microstructure.totalTrades.toLocaleString()} prints (${formatRupeesCompact(microstructure.totalTurnover)}) highlights multi-day accumulation campaigns led by ${leadAcc ? `Broker #${leadAcc.brokerNo}` : 'top desks'}.`;
      } else if (microstructure.concentrationSpreadPct <= -4 || netBiasScore < -1) {
        verdictBadge = 'STEADY_DISTRIBUTION';
        headline = `Full session analysis of ${microstructure.totalTrades.toLocaleString()} prints (${formatRupeesCompact(microstructure.totalTurnover)}) shows heavier multi-day distribution among top desks.`;
      } else {
        verdictBadge = 'NEUTRAL_ROTATION';
        headline = `Full session (${microstructure.totalTrades.toLocaleString()} prints, ${formatRupeesCompact(microstructure.totalTurnover)}) shows active sector rotation across ${orderedDates.length} analyzed NEPSE sessions.`;
      }
    }

    if (leadAcc) {
      narrativeBullets.push(
        `Sustained Buyer Campaign: Broker #${leadAcc.brokerNo} (${leadAcc.brokerName}) has been net-accumulating ${leadAcc.symbol === 'MARKET' ? 'across the market' : leadAcc.symbol} for ${leadAcc.streakDays} consecutive trading session${leadAcc.streakDays === 1 ? '' : 's'} (spanning ${leadAcc.calendarSpanDays} calendar day${leadAcc.calendarSpanDays === 1 ? '' : 's'} since ${leadAcc.streakStartDate}), absorbing ${formatRupeesCompact(leadAcc.streakNetAmount)} net${leadAcc.avgExecutionPrice > 0 ? ` at an average execution price of रू ${leadAcc.avgExecutionPrice.toFixed(1)}` : ''}.`
      );
    }

    if (leadDist) {
      narrativeBullets.push(
        `Sustained Seller Supply: Broker #${leadDist.brokerNo} (${leadDist.brokerName}) has been net-distributing ${leadDist.symbol === 'MARKET' ? 'across the market' : leadDist.symbol} for ${leadDist.streakDays} consecutive session${leadDist.streakDays === 1 ? '' : 's'} (spanning ${leadDist.calendarSpanDays} calendar day${leadDist.calendarSpanDays === 1 ? '' : 's'} since ${leadDist.streakStartDate}), offloading ${formatRupeesCompact(Math.abs(leadDist.streakNetAmount))} net${leadDist.avgExecutionPrice > 0 ? ` around रू ${leadDist.avgExecutionPrice.toFixed(1)}` : ''}.`
      );
    }

    narrativeBullets.push(
      `Tape Concentration & Block Activity: Top 5 buyers hold ${microstructure.top5BuyersConcentrationPct.toFixed(1)}% of buy value vs ${microstructure.top5SellersConcentrationPct.toFixed(1)}% for top 5 sellers (${microstructure.concentrationSpreadPct >= 0 ? '+' : ''}${microstructure.concentrationSpreadPct.toFixed(1)}% buy concentration edge). ${microstructure.blockTradesCount.toLocaleString()} block trades (>= रू 5L or 1,000+ sh) represent ${microstructure.blockTurnoverPct.toFixed(1)}% of total turnover${microstructure.crossTradesCount > 0 ? `, with ${microstructure.crossTradesCount} matched self-broker prints (${microstructure.crossTurnoverPct.toFixed(1)}%)` : ''}.`
    );

    if (microstructure.firstHalfTurnover > 0 && microstructure.secondHalfTurnover > 0) {
      const afternoonShare = Math.round(
        (microstructure.secondHalfTurnover / (microstructure.firstHalfTurnover + microstructure.secondHalfTurnover)) * 100
      );
      narrativeBullets.push(
        `Intraday Timing & VWAP Drift: ${afternoonShare}% of session turnover printed in the closing half (13:00–15:00 NPT), shifting VWAP from रू ${microstructure.firstHalfVwap.toFixed(1)} early to रू ${microstructure.secondHalfVwap.toFixed(1)} late (${microstructure.secondHalfVwap >= microstructure.firstHalfVwap ? 'buyers lifting offers into the close' : 'supply capping afternoon bounces'}).`
      );
    }
  }

  if (microstructure.sizeTierSummary && microstructure.sizeTierSummary.totalTrades > 0) {
    const jones = microstructure.sizeTierSummary;
    const bigSign = jones.bigMoneyNetImbalanceCr >= 0 ? '+' : '';
    const retSign = jones.retailFlowImbalanceCr >= 0 ? '+' : '';
    narrativeBullets.push(
      `Ticket-Size Segmentation (Jones et al.): Big Money (> रू 5L) prints account for ${jones.bigMoney.turnoverPct.toFixed(1)}% of value (${bigSign}रू ${jones.bigMoneyNetImbalanceCr.toFixed(2)} Cr net tick flow) vs Small Retail (< रू 50K) at ${jones.smallRetail.turnoverPct.toFixed(1)}% (${retSign}रू ${jones.retailFlowImbalanceCr.toFixed(2)} Cr net).`
    );
  }

  narrativeBullets.push(`Order Book Depth (${focusOrderBookSymbol}): ${orderBookAnalysis.explanation}`);

  return {
    asOfDate: primaryDate,
    analyzedDates: orderedDates,
    lookbackSessionsCount: orderedDates.length,
    scope: {
      mode:
        symbolFilter && brokerFilter
          ? 'SYMBOL_AND_BROKER'
          : symbolFilter
          ? 'SYMBOL'
          : brokerFilter
          ? 'BROKER'
          : 'MARKET',
      symbol: symbolFilter,
      brokerNo: brokerFilter,
      brokerName: brokerFilter ? getBrokerName(brokerFilter) : null,
      focusOrderBookSymbol
    },
    brokersMaskedIntraday,
    verdictBadge,
    headline,
    narrativeBullets,
    microstructure,
    topAccumulators: accStreaks.slice(0, 6),
    topDistributors: distStreaks.slice(0, 6),
    dailyTimeline,
    orderBookAnalysis,
    topActiveSymbolsInSession
  };
}
