import { NepseStock } from '../data/nepseData';
import { NepseFloorSheetTrade, NepseBroker } from '../data/floorsheetData';
import { marketDataService } from './marketDataService';

export interface BlockTradeAlert {
  tradeId: number;
  time: string;
  symbol: string;
  buyerBroker: number;
  buyerName: string;
  sellerBroker: number;
  sellerName: string;
  quantity: number;
  rate: number;
  amount: number;
  vwapDeviationPercent: number | null;
  sentiment: 'BULLISH_BLOCK' | 'BEARISH_BLOCK' | 'NEUTRAL_CROSS';
}

const VWAP_ARCHIVE_SCHEMA_START = '2026-07-23';

/**
 * Computes trade-rate deviation vs the archived VWAP column where present
 * (post-2026-07-23 schema). Elsewhere returns null — never LTP deviation.
 */
export function computeVwapDeviationPercent(
  rate: number,
  archivedVwap: number | null | undefined,
  tradeDate?: string | null
): number | null {
  if (tradeDate && tradeDate < VWAP_ARCHIVE_SCHEMA_START) return null;
  if (typeof archivedVwap !== 'number' || !Number.isFinite(archivedVwap) || archivedVwap <= 0) {
    return null;
  }
  if (!Number.isFinite(rate) || rate <= 0) return null;
  return Number((((rate - archivedVwap) / archivedVwap) * 100).toFixed(2));
}

export interface BrokerSyndicateSummary {
  brokerNo: number;
  name: string;
  location: string;
  totalTurnover: number;
  buyTurnover: number;
  sellTurnover: number;
  netTurnover: number;
  accumulatingTickers: string[];
  distributingTickers: string[];
  blockTradeCount: number;
  marketSharePercent: number;
}

export interface StockSmartMoneyProfile {
  symbol: string;
  smartMoneyRatio: number;
  sentiment:
    | 'HEAVY ACCUMULATION'
    | 'MILD ACCUMULATION'
    | 'NEUTRAL'
    | 'MILD DISTRIBUTION'
    | 'AGGRESSIVE DISTRIBUTION';
  institutionalNetTurnover: number;
  institutionalBuyVolume: number;
  institutionalSellVolume: number;
  topAccumulatingBrokers: Array<{ brokerNo: number; name: string; netAmount: number; sharePercent: number }>;
  topDistributingBrokers: Array<{ brokerNo: number; name: string; netAmount: number; sharePercent: number }>;
  blockTrades: BlockTradeAlert[];
  institutionalConcentrationHHI: number;
  totalDailyVolume: number;
}

export function getInstitutionalSmartMoneyOverview(
  stocks: NepseStock[],
  tradesParam?: NepseFloorSheetTrade[],
  brokersParam?: Record<number, NepseBroker>,
  archivedVwapBySymbol?: Record<string, number | null | undefined>
): {
  brokerSummaries: BrokerSyndicateSummary[];
  recentBlockTrades: BlockTradeAlert[];
  topAccumulatedStocks: Array<{ symbol: string; smr: number; netFlow: number; sector: string }>;
  topDistributedStocks: Array<{ symbol: string; smr: number; netFlow: number; sector: string }>;
  marketSmartMoneyIndex: number;
} {
  const fs = marketDataService.getFloorsheetPayload();
  const allTrades = tradesParam || fs.trades || [];
  const brokers = brokersParam || fs.brokers || {};

  const stockMap = new Map<string, NepseStock>();
  stocks.forEach((s) => stockMap.set(s.symbol, s));

  const totalMarketTurnover = allTrades.reduce((acc, t) => acc + t.amount, 0);
  const brokerMap = new Map<
    number,
    {
      buyAmt: number;
      sellAmt: number;
      buys: Map<string, number>;
      sells: Map<string, number>;
      blockCount: number;
    }
  >();
  const blockTrades: BlockTradeAlert[] = [];

  allTrades.forEach((t) => {
    const stock = stockMap.get(t.symbol);
    const ltp = stock ? stock.ltp : t.rate;
    const archivedVwap = archivedVwapBySymbol?.[t.symbol] ?? stock?.vwap ?? null;
    const vwapDev = computeVwapDeviationPercent(t.rate, archivedVwap, t.date);

    if (t.buyerBroker > 0) {
      if (!brokerMap.has(t.buyerBroker)) {
        brokerMap.set(t.buyerBroker, {
          buyAmt: 0,
          sellAmt: 0,
          buys: new Map(),
          sells: new Map(),
          blockCount: 0
        });
      }
      const bEntry = brokerMap.get(t.buyerBroker)!;
      bEntry.buyAmt += t.amount;
      bEntry.buys.set(t.symbol, (bEntry.buys.get(t.symbol) || 0) + t.amount);
    }

    if (t.sellerBroker > 0) {
      if (!brokerMap.has(t.sellerBroker)) {
        brokerMap.set(t.sellerBroker, {
          buyAmt: 0,
          sellAmt: 0,
          buys: new Map(),
          sells: new Map(),
          blockCount: 0
        });
      }
      const sEntry = brokerMap.get(t.sellerBroker)!;
      sEntry.sellAmt += t.amount;
      sEntry.sells.set(t.symbol, (sEntry.sells.get(t.symbol) || 0) + t.amount);
    }

    if (t.quantity >= 3000 || t.amount >= 1500000) {
      const bEntry = brokerMap.get(t.buyerBroker);
      const sEntry = brokerMap.get(t.sellerBroker);
      if (bEntry) bEntry.blockCount += 1;
      if (sEntry) sEntry.blockCount += 1;

      const sentiment: BlockTradeAlert['sentiment'] =
        t.rate >= ltp ? 'BULLISH_BLOCK' : 'BEARISH_BLOCK';

      blockTrades.push({
        tradeId: t.tradeId,
        time: t.time,
        symbol: t.symbol,
        buyerBroker: t.buyerBroker,
        buyerName: brokers[t.buyerBroker]?.name || `Broker #${t.buyerBroker}`,
        sellerBroker: t.sellerBroker,
        sellerName: brokers[t.sellerBroker]?.name || `Broker #${t.sellerBroker}`,
        quantity: t.quantity,
        rate: t.rate,
        amount: t.amount,
        vwapDeviationPercent: vwapDev,
        sentiment
      });
    }
  });

  const brokerSummaries: BrokerSyndicateSummary[] = [];
  brokerMap.forEach((data, brokerNo) => {
    const meta = brokers[brokerNo] || { name: `Broker #${brokerNo}`, location: 'Nepal' };
    const totalTurnover = data.buyAmt + data.sellAmt;
    const netTurnover = data.buyAmt - data.sellAmt;

    const accumulatingTickers = Array.from(data.buys.entries())
      .filter(([sym, amt]) => amt > (data.sells.get(sym) || 0))
      .sort((a, b) => b[1] - a[1])
      .map(([sym]) => sym)
      .slice(0, 4);

    const distributingTickers = Array.from(data.sells.entries())
      .filter(([sym, amt]) => amt > (data.buys.get(sym) || 0))
      .sort((a, b) => b[1] - a[1])
      .map(([sym]) => sym)
      .slice(0, 4);

    brokerSummaries.push({
      brokerNo,
      name: meta.name,
      location: meta.location || 'Nepal',
      totalTurnover,
      buyTurnover: data.buyAmt,
      sellTurnover: data.sellAmt,
      netTurnover,
      accumulatingTickers,
      distributingTickers,
      blockTradeCount: data.blockCount,
      marketSharePercent: totalMarketTurnover > 0 ? (totalTurnover / totalMarketTurnover) * 100 : 0
    });
  });

  brokerSummaries.sort((a, b) => b.totalTurnover - a.totalTurnover);

  // Rank only actively printed stocks in the floorsheet
  const activeSymbols = Array.from(new Set(allTrades.map((t) => t.symbol)));
  const stockSmrList = activeSymbols
    .map((sym) => {
      const s = stockMap.get(sym);
      const profile = getStockSmartMoneyProfile(sym, stocks, allTrades, brokers, archivedVwapBySymbol);
      return {
        symbol: sym,
        smr: profile.smartMoneyRatio,
        netFlow: profile.institutionalNetTurnover,
        sector: s?.sector || 'Others'
      };
    })
    .filter((item) => item.netFlow !== 0);

  const topAccumulatedStocks = [...stockSmrList].sort((a, b) => b.smr - a.smr).slice(0, 6);
  const topDistributedStocks = [...stockSmrList].sort((a, b) => a.smr - b.smr).slice(0, 6);

  const marketSmartMoneyIndex =
    stockSmrList.length > 0
      ? Number((stockSmrList.reduce((acc, s) => acc + s.smr, 0) / stockSmrList.length).toFixed(2))
      : 0;

  return {
    brokerSummaries,
    recentBlockTrades: blockTrades.slice(0, 40),
    topAccumulatedStocks,
    topDistributedStocks,
    marketSmartMoneyIndex
  };
}

export function getStockSmartMoneyProfile(
  symbol: string,
  stocks: NepseStock[],
  tradesParam?: NepseFloorSheetTrade[],
  brokersParam?: Record<number, NepseBroker>,
  archivedVwapBySymbol?: Record<string, number | null | undefined>
): StockSmartMoneyProfile {
  const sym = symbol.trim().toUpperCase();
  const fs = marketDataService.getFloorsheetPayload();
  const allTrades = tradesParam || fs.trades || [];
  const brokers = brokersParam || fs.brokers || {};
  const stock = stocks.find((s) => s.symbol === sym);
  const trades = allTrades.filter((t) => t.symbol === sym);

  const institutionalBrokers = new Set([58, 45, 34, 49, 57, 28, 17, 38, 42, 44]);

  let instBuyAmt = 0;
  let instSellAmt = 0;
  let instBuyVol = 0;
  let instSellVol = 0;
  let totalVol = 0;

  const buyerMap = new Map<number, { amt: number; vol: number }>();
  const sellerMap = new Map<number, { amt: number; vol: number }>();
  const blockTrades: BlockTradeAlert[] = [];

  trades.forEach((t) => {
    totalVol += t.quantity;
    const ltp = stock ? stock.ltp : t.rate;
    const archivedVwap = archivedVwapBySymbol?.[t.symbol] ?? stock?.vwap ?? null;
    const vwapDev = computeVwapDeviationPercent(t.rate, archivedVwap, t.date);

    if (institutionalBrokers.has(t.buyerBroker)) {
      instBuyAmt += t.amount;
      instBuyVol += t.quantity;
    }
    if (institutionalBrokers.has(t.sellerBroker)) {
      instSellAmt += t.amount;
      instSellVol += t.quantity;
    }

    const bCurrent = buyerMap.get(t.buyerBroker) || { amt: 0, vol: 0 };
    bCurrent.amt += t.amount;
    bCurrent.vol += t.quantity;
    buyerMap.set(t.buyerBroker, bCurrent);

    const sCurrent = sellerMap.get(t.sellerBroker) || { amt: 0, vol: 0 };
    sCurrent.amt += t.amount;
    sCurrent.vol += t.quantity;
    sellerMap.set(t.sellerBroker, sCurrent);

    if (t.quantity >= 3000 || t.amount >= 1500000) {
      blockTrades.push({
        tradeId: t.tradeId,
        time: t.time,
        symbol: t.symbol,
        buyerBroker: t.buyerBroker,
        buyerName: brokers[t.buyerBroker]?.name || `Broker #${t.buyerBroker}`,
        sellerBroker: t.sellerBroker,
        sellerName: brokers[t.sellerBroker]?.name || `Broker #${t.sellerBroker}`,
        quantity: t.quantity,
        rate: t.rate,
        amount: t.amount,
        vwapDeviationPercent: vwapDev,
        sentiment: t.rate >= ltp ? 'BULLISH_BLOCK' : 'BEARISH_BLOCK'
      });
    }
  });

  const totalStockTurnover = trades.reduce((acc, t) => acc + t.amount, 0);
  let hhi = 0;
  if (totalStockTurnover > 0) {
    buyerMap.forEach((v) => {
      const share = (v.amt / totalStockTurnover) * 100;
      hhi += share * share;
    });
  }

  const totalInstTurnover = instBuyAmt + instSellAmt;
  const smr =
    totalInstTurnover > 0
      ? Number(((instBuyAmt - instSellAmt) / totalInstTurnover).toFixed(2))
      : 0;

  let sentiment: StockSmartMoneyProfile['sentiment'] = 'NEUTRAL';
  if (smr >= 0.45) sentiment = 'HEAVY ACCUMULATION';
  else if (smr >= 0.15) sentiment = 'MILD ACCUMULATION';
  else if (smr <= -0.45) sentiment = 'AGGRESSIVE DISTRIBUTION';
  else if (smr <= -0.15) sentiment = 'MILD DISTRIBUTION';

  const denom = totalStockTurnover || 1;
  const topAccumulatingBrokers = Array.from(buyerMap.entries())
    .map(([brokerNo, data]) => ({
      brokerNo,
      name: brokers[brokerNo]?.name || `Broker #${brokerNo}`,
      netAmount: data.amt - (sellerMap.get(brokerNo)?.amt || 0),
      sharePercent: Number(((data.amt / denom) * 100).toFixed(1))
    }))
    .filter((b) => b.netAmount > 0)
    .sort((a, b) => b.netAmount - a.netAmount)
    .slice(0, 3);

  const topDistributingBrokers = Array.from(sellerMap.entries())
    .map(([brokerNo, data]) => ({
      brokerNo,
      name: brokers[brokerNo]?.name || `Broker #${brokerNo}`,
      netAmount: data.amt - (buyerMap.get(brokerNo)?.amt || 0),
      sharePercent: Number(((data.amt / denom) * 100).toFixed(1))
    }))
    .filter((b) => b.netAmount > 0)
    .sort((a, b) => b.netAmount - a.netAmount)
    .slice(0, 3);

  return {
    symbol: sym,
    smartMoneyRatio: smr,
    sentiment,
    institutionalNetTurnover: instBuyAmt - instSellAmt,
    institutionalBuyVolume: instBuyVol,
    institutionalSellVolume: instSellVol,
    topAccumulatingBrokers,
    topDistributingBrokers,
    blockTrades,
    institutionalConcentrationHHI: Math.round(hhi),
    totalDailyVolume: totalVol || (stock ? stock.volume : 0)
  };
}

export interface SymbolFloorsheetFlowMetric {
  symbol: string;
  sector: string;
  ltp: number;
  changePercent: number;
  totalTrades: number;
  totalVolume: number;
  totalTurnover: number;
  smartMoneyRatio: number;
  concentrationFlowRatio: number;
  pressureScore: number; // 0..100 (0 = extreme distribution, 50 = neutral, 100 = extreme accumulation)
  direction: 'ACCUMULATION' | 'DISTRIBUTION' | 'NEUTRAL';
  sentimentLabel: StockSmartMoneyProfile['sentiment'];
  institutionalNetTurnover: number;
  top5BuyVolume: number;
  top5SellVolume: number;
  top5NetAmount: number;
  topBuyerBrokerNo: number | null;
  topBuyerName: string;
  topBuyerSharePct: number;
  topSellerBrokerNo: number | null;
  topSellerName: string;
  topSellerSharePct: number;
  top3BuyConcentrationPct: number;
  top3SellConcentrationPct: number;
  hhi: number;
  blockTradeCount: number;
  brokersMasked: boolean;
  isSmartMoneyAlert: boolean;
  alertHeadline: string;
  alertReason: string;
}

const INSTITUTIONAL_BROKER_SET = new Set([58, 45, 34, 49, 57, 28, 17, 38, 42, 44]);

/**
 * Single-pass O(N) floorsheet aggregator across all active symbols.
 * Powers Screener sentiment row overlays, Terminal Smart Money banner, and Gauge components.
 */
export function buildSymbolFloorsheetFlowMap(
  stocks: NepseStock[],
  tradesParam?: NepseFloorSheetTrade[],
  brokersParam?: Record<number, NepseBroker>
): Map<string, SymbolFloorsheetFlowMetric> {
  const fs = marketDataService.getFloorsheetPayload();
  const allTrades = tradesParam || fs.trades || [];
  const brokers = brokersParam || fs.brokers || {};

  const stockMap = new Map<string, NepseStock>();
  for (const s of stocks) {
    stockMap.set(s.symbol, s);
  }

  interface Bucket {
    totalTrades: number;
    totalVol: number;
    totalTurnover: number;
    instBuyAmt: number;
    instSellAmt: number;
    buyers: Map<number, { amt: number; vol: number }>;
    sellers: Map<number, { amt: number; vol: number }>;
    blockCount: number;
    unmaskedTrades: number;
  }

  const buckets = new Map<string, Bucket>();

  for (const t of allTrades) {
    const sym = (t.symbol || '').trim().toUpperCase();
    if (!sym) continue;
    let b = buckets.get(sym);
    if (!b) {
      b = {
        totalTrades: 0,
        totalVol: 0,
        totalTurnover: 0,
        instBuyAmt: 0,
        instSellAmt: 0,
        buyers: new Map(),
        sellers: new Map(),
        blockCount: 0,
        unmaskedTrades: 0
      };
      buckets.set(sym, b);
    }

    b.totalTrades += 1;
    b.totalVol += t.quantity;
    b.totalTurnover += t.amount;

    if (t.buyerBroker > 0) {
      b.unmaskedTrades += 1;
      if (INSTITUTIONAL_BROKER_SET.has(t.buyerBroker)) {
        b.instBuyAmt += t.amount;
      }
      const prev = b.buyers.get(t.buyerBroker);
      if (prev) {
        prev.amt += t.amount;
        prev.vol += t.quantity;
      } else {
        b.buyers.set(t.buyerBroker, { amt: t.amount, vol: t.quantity });
      }
    }

    if (t.sellerBroker > 0) {
      if (INSTITUTIONAL_BROKER_SET.has(t.sellerBroker)) {
        b.instSellAmt += t.amount;
      }
      const prev = b.sellers.get(t.sellerBroker);
      if (prev) {
        prev.amt += t.amount;
        prev.vol += t.quantity;
      } else {
        b.sellers.set(t.sellerBroker, { amt: t.amount, vol: t.quantity });
      }
    }

    if (t.quantity >= 3000 || t.amount >= 1_500_000) {
      b.blockCount += 1;
    }
  }

  const out = new Map<string, SymbolFloorsheetFlowMetric>();

  buckets.forEach((b, sym) => {
    const stock = stockMap.get(sym);
    const denom = b.totalTurnover || 1;
    const brokersMasked = b.unmaskedTrades === 0;

    const sortedBuyers = Array.from(b.buyers.entries()).sort((x, y) => y[1].amt - x[1].amt);
    const sortedSellers = Array.from(b.sellers.entries()).sort((x, y) => y[1].amt - x[1].amt);

    const top3BuyAmt = sortedBuyers.slice(0, 3).reduce((acc, x) => acc + x[1].amt, 0);
    const top3SellAmt = sortedSellers.slice(0, 3).reduce((acc, x) => acc + x[1].amt, 0);
    const top5BuyAmt = sortedBuyers.slice(0, 5).reduce((acc, x) => acc + x[1].amt, 0);
    const top5SellAmt = sortedSellers.slice(0, 5).reduce((acc, x) => acc + x[1].amt, 0);
    const top5BuyVolume = sortedBuyers.slice(0, 5).reduce((acc, x) => acc + x[1].vol, 0);
    const top5SellVolume = sortedSellers.slice(0, 5).reduce((acc, x) => acc + x[1].vol, 0);

    const top3BuyConcentrationPct = Math.round((top3BuyAmt / denom) * 1000) / 10;
    const top3SellConcentrationPct = Math.round((top3SellAmt / denom) * 1000) / 10;

    const topBuyer = sortedBuyers[0];
    const topSeller = sortedSellers[0];
    const topBuyerBrokerNo = topBuyer ? topBuyer[0] : null;
    const topSellerBrokerNo = topSeller ? topSeller[0] : null;
    const topBuyerSharePct = topBuyer ? Math.round((topBuyer[1].amt / denom) * 1000) / 10 : 0;
    const topSellerSharePct = topSeller ? Math.round((topSeller[1].amt / denom) * 1000) / 10 : 0;

    let hhi = 0;
    for (const [, val] of sortedBuyers) {
      const share = (val.amt / denom) * 100;
      hhi += share * share;
    }

    const totalInst = b.instBuyAmt + b.instSellAmt;
    const smartMoneyRatio =
      totalInst > 0 ? Math.round(((b.instBuyAmt - b.instSellAmt) / totalInst) * 100) / 100 : 0;

    const top5Denom = top5BuyAmt + top5SellAmt;
    const concentrationFlowRatio =
      top5Denom > 0 ? Math.round(((top5BuyAmt - top5SellAmt) / top5Denom) * 100) / 100 : 0;

    // Blend Top-5 broker concentration imbalance + Institutional SMR for gauge needle
    const blendedSignal = brokersMasked
      ? 0
      : totalInst > 0
      ? smartMoneyRatio * 0.55 + concentrationFlowRatio * 0.45
      : concentrationFlowRatio;

    const clampedSignal = Math.max(-1, Math.min(1, blendedSignal));
    const pressureScore = Math.round((50 + clampedSignal * 50) * 10) / 10;

    let direction: SymbolFloorsheetFlowMetric['direction'] = 'NEUTRAL';
    if (!brokersMasked) {
      if (clampedSignal >= 0.12) direction = 'ACCUMULATION';
      else if (clampedSignal <= -0.12) direction = 'DISTRIBUTION';
    }

    let sentimentLabel: StockSmartMoneyProfile['sentiment'] = 'NEUTRAL';
    if (clampedSignal >= 0.4) sentimentLabel = 'HEAVY ACCUMULATION';
    else if (clampedSignal >= 0.12) sentimentLabel = 'MILD ACCUMULATION';
    else if (clampedSignal <= -0.4) sentimentLabel = 'AGGRESSIVE DISTRIBUTION';
    else if (clampedSignal <= -0.12) sentimentLabel = 'MILD DISTRIBUTION';

    const topBuyerName = topBuyerBrokerNo
      ? brokers[topBuyerBrokerNo]?.name || `Broker #${topBuyerBrokerNo}`
      : 'Unassigned';
    const topSellerName = topSellerBrokerNo
      ? brokers[topSellerBrokerNo]?.name || `Broker #${topSellerBrokerNo}`
      : 'Unassigned';

    // Smart money alert trigger conditions
    const highBuyConc = !brokersMasked && top3BuyConcentrationPct >= 35 && top5BuyAmt > top5SellAmt;
    const highSellConc = !brokersMasked && top3SellConcentrationPct >= 35 && top5SellAmt > top5BuyAmt;
    const strongSmr = !brokersMasked && Math.abs(smartMoneyRatio) >= 0.25 && totalInst >= 1_500_000;
    const blockSurge = b.blockCount >= 2 && b.totalTurnover >= 5_000_000;

    const isSmartMoneyAlert =
      b.totalTurnover >= 2_500_000 && (highBuyConc || highSellConc || strongSmr || blockSurge);

    let alertHeadline = 'Institutional Flow Detected';
    let alertReason = '';
    if (isSmartMoneyAlert) {
      if (brokersMasked) {
        alertHeadline = 'Institutional Block Volume Surge';
        alertReason = `${b.blockCount} block executions totaling रू ${(b.totalTurnover / 10_000_000).toFixed(2)} Cr`;
      } else if (direction === 'DISTRIBUTION' || (highSellConc && !highBuyConc)) {
        alertHeadline = 'Institutional Distribution Alert';
        alertReason = `Top-3 desks control ${top3SellConcentrationPct.toFixed(1)}% sell volume (Lead #${topSellerBrokerNo} at ${topSellerSharePct.toFixed(1)}%${b.blockCount > 0 ? ` · ${b.blockCount} blocks` : ''})`;
      } else if (direction === 'ACCUMULATION' || highBuyConc) {
        alertHeadline = 'Smart Money Accumulation Alert';
        alertReason = `Top-3 desks control ${top3BuyConcentrationPct.toFixed(1)}% buy volume (Lead #${topBuyerBrokerNo} at ${topBuyerSharePct.toFixed(1)}%${b.blockCount > 0 ? ` · ${b.blockCount} blocks` : ''})`;
      } else {
        alertHeadline = 'Concentrated Syndicate Activity';
        alertReason = `SMR ${smartMoneyRatio >= 0 ? '+' : ''}${smartMoneyRatio.toFixed(2)} · ${b.blockCount} block prints across रू ${(b.totalTurnover / 100000).toFixed(1)} L`;
      }
    }

    out.set(sym, {
      symbol: sym,
      sector: stock?.sector || 'Others',
      ltp: stock?.ltp || 0,
      changePercent: stock?.changePercent || 0,
      totalTrades: b.totalTrades,
      totalVolume: b.totalVol,
      totalTurnover: b.totalTurnover,
      smartMoneyRatio,
      concentrationFlowRatio,
      pressureScore,
      direction,
      sentimentLabel,
      institutionalNetTurnover: b.instBuyAmt - b.instSellAmt,
      top5BuyVolume,
      top5SellVolume,
      top5NetAmount: top5BuyAmt - top5SellAmt,
      topBuyerBrokerNo,
      topBuyerName,
      topBuyerSharePct,
      topSellerBrokerNo,
      topSellerName,
      topSellerSharePct,
      top3BuyConcentrationPct,
      top3SellConcentrationPct,
      hhi: Math.round(hhi),
      blockTradeCount: b.blockCount,
      brokersMasked,
      isSmartMoneyAlert,
      alertHeadline,
      alertReason
    });
  });

  return out;
}

export function getActiveSmartMoneyAlerts(
  flowMap: Map<string, SymbolFloorsheetFlowMetric>,
  limit = 12
): SymbolFloorsheetFlowMetric[] {
  return Array.from(flowMap.values())
    .filter((m) => m.isSmartMoneyAlert)
    .sort((a, b) => {
      const scoreA = a.totalTurnover * (1 + Math.abs(a.concentrationFlowRatio)) + a.blockTradeCount * 2_000_000;
      const scoreB = b.totalTurnover * (1 + Math.abs(b.concentrationFlowRatio)) + b.blockTradeCount * 2_000_000;
      return scoreB - scoreA;
    })
    .slice(0, limit);
}
