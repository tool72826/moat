export interface NepseBroker {
  brokerNo: number;
  name: string;
  location: string;
  status: 'Active' | 'Clearing Member';
  address?: string;
  phone?: string;
  website?: string;
  tmsUrl?: string;
}

export interface NepseFloorSheetTrade {
  tradeId: number;
  symbol: string;
  buyerBroker: number;
  sellerBroker: number;
  quantity: number;
  rate: number;
  amount: number;
  time: string;
  date?: string;
}

export interface BrokerPerformance {
  brokerNo: number;
  name: string;
  buyTurnover: number;
  sellTurnover: number;
  totalTurnover: number;
  netTurnover: number;
  buyShares: number;
  sellShares: number;
  tradeCount: number;
  topBoughtSymbols: string[];
  topSoldSymbols: string[];
}

export interface StockBrokerSideEntry {
  brokerNo: number;
  name: string;
  shares: number;
  amount: number;
  avgRate: number;
  tradeCount: number;
  percent: number;
}

export interface StockBrokerActivity {
  symbol: string;
  totalBuyShares: number;
  totalSellShares: number;
  totalBuyAmount: number;
  totalSellAmount: number;
  netAmount: number;
  sentiment: 'ACCUMULATION' | 'DISTRIBUTION' | 'NEUTRAL';
  topBuyers: StockBrokerSideEntry[];
  topSellers: StockBrokerSideEntry[];
  matchedDirectTrades: NepseFloorSheetTrade[];
  brokersMaskedIntraday: boolean;
}

export interface JonesTradeSizeTier {
  tierId: 'small_retail' | 'mid_active' | 'big_money';
  label: string;
  buyTurnoverNpr: number;
  sellTurnoverNpr: number;
  netTurnoverNpr: number;
  totalTurnoverNpr: number;
  turnoverSharePct: number;
  tradeCount: number;
}

export interface JonesTradeSizeSegmentation {
  smallRetail: JonesTradeSizeTier;
  midActive: JonesTradeSizeTier;
  bigMoney: JonesTradeSizeTier;
  retailVsBigMoneySpreadPct: number;
}

export function computeBrokerAnalytics(
  trades: NepseFloorSheetTrade[],
  brokers: Record<number, NepseBroker>
): BrokerPerformance[] {
  const map = new Map<
    number,
    {
      buyTurnover: number;
      sellTurnover: number;
      buyShares: number;
      sellShares: number;
      tradeCount: number;
      boughtBySym: Map<string, number>;
      soldBySym: Map<string, number>;
    }
  >();

  const getOrInit = (bNo: number) => {
    let acc = map.get(bNo);
    if (!acc) {
      acc = {
        buyTurnover: 0,
        sellTurnover: 0,
        buyShares: 0,
        sellShares: 0,
        tradeCount: 0,
        boughtBySym: new Map(),
        soldBySym: new Map()
      };
      map.set(bNo, acc);
    }
    return acc;
  };

  for (const t of trades) {
    const amt = Number(t.amount || 0);
    const qty = Number(t.quantity || 0);
    if (amt <= 0 || qty <= 0) continue;

    if (t.buyerBroker > 0) {
      const b = getOrInit(t.buyerBroker);
      b.buyTurnover += amt;
      b.buyShares += qty;
      b.tradeCount += 1;
      b.boughtBySym.set(t.symbol, (b.boughtBySym.get(t.symbol) || 0) + amt);
    }
    if (t.sellerBroker > 0) {
      const s = getOrInit(t.sellerBroker);
      s.sellTurnover += amt;
      s.sellShares += qty;
      s.tradeCount += 1;
      s.soldBySym.set(t.symbol, (s.soldBySym.get(t.symbol) || 0) + amt);
    }
  }

  const out: BrokerPerformance[] = [];
  for (const [brokerNo, acc] of map.entries()) {
    const topBoughtSymbols = [...acc.boughtBySym.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([sym]) => sym);
    const topSoldSymbols = [...acc.soldBySym.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([sym]) => sym);

    out.push({
      brokerNo,
      name: brokers[brokerNo]?.name || `Broker #${brokerNo}`,
      buyTurnover: acc.buyTurnover,
      sellTurnover: acc.sellTurnover,
      totalTurnover: acc.buyTurnover + acc.sellTurnover,
      netTurnover: acc.buyTurnover - acc.sellTurnover,
      buyShares: acc.buyShares,
      sellShares: acc.sellShares,
      tradeCount: acc.tradeCount,
      topBoughtSymbols,
      topSoldSymbols
    });
  }

  return out.sort((a, b) => b.totalTurnover - a.totalTurnover);
}

export function getStockBrokerActivity(
  symbol: string,
  trades: NepseFloorSheetTrade[],
  brokers: Record<number, NepseBroker>
): StockBrokerActivity {
  const sym = (symbol || '').trim().toUpperCase();
  const symTrades = trades.filter((t) => String(t.symbol || '').toUpperCase() === sym);

  const buyers = new Map<number, { shares: number; amount: number; tradeCount: number }>();
  const sellers = new Map<number, { shares: number; amount: number; tradeCount: number }>();
  let totalBuyShares = 0;
  let totalSellShares = 0;
  let totalBuyAmount = 0;
  let totalSellAmount = 0;
  let maskedCount = 0;

  for (const t of symTrades) {
    const qty = Number(t.quantity || 0);
    const amt = Number(t.amount || 0);
    if (qty <= 0 || amt <= 0) continue;
    if (t.buyerBroker <= 0 && t.sellerBroker <= 0) {
      maskedCount += 1;
    }

    totalBuyShares += qty;
    totalSellShares += qty;
    totalBuyAmount += amt;
    totalSellAmount += amt;

    if (t.buyerBroker > 0) {
      const b = buyers.get(t.buyerBroker) || { shares: 0, amount: 0, tradeCount: 0 };
      b.shares += qty;
      b.amount += amt;
      b.tradeCount += 1;
      buyers.set(t.buyerBroker, b);
    }
    if (t.sellerBroker > 0) {
      const s = sellers.get(t.sellerBroker) || { shares: 0, amount: 0, tradeCount: 0 };
      s.shares += qty;
      s.amount += amt;
      s.tradeCount += 1;
      sellers.set(t.sellerBroker, s);
    }
  }

  const toList = (
    m: Map<number, { shares: number; amount: number; tradeCount: number }>,
    totalAmt: number
  ): StockBrokerSideEntry[] =>
    [...m.entries()]
      .map(([brokerNo, v]) => ({
        brokerNo,
        name: brokers[brokerNo]?.name || `Broker #${brokerNo}`,
        shares: v.shares,
        amount: v.amount,
        avgRate: v.shares > 0 ? v.amount / v.shares : 0,
        tradeCount: v.tradeCount,
        percent: totalAmt > 0 ? Math.round((v.amount / totalAmt) * 1000) / 10 : 0
      }))
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 6);

  const topBuyers = toList(buyers, totalBuyAmount);
  const topSellers = toList(sellers, totalSellAmount);
  const top5BuyAmt = topBuyers.slice(0, 5).reduce((s, e) => s + e.amount, 0);
  const top5SellAmt = topSellers.slice(0, 5).reduce((s, e) => s + e.amount, 0);
  const netAmount = top5BuyAmt - top5SellAmt;

  let sentiment: 'ACCUMULATION' | 'DISTRIBUTION' | 'NEUTRAL' = 'NEUTRAL';
  if (totalBuyAmount > 0) {
    const ratio = netAmount / totalBuyAmount;
    if (ratio > 0.08) sentiment = 'ACCUMULATION';
    else if (ratio < -0.08) sentiment = 'DISTRIBUTION';
  }

  const matchedDirectTrades = [...symTrades]
    .filter((t) => t.buyerBroker > 0 && t.buyerBroker === t.sellerBroker)
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 10);

  return {
    symbol: sym,
    totalBuyShares,
    totalSellShares,
    totalBuyAmount,
    totalSellAmount,
    netAmount,
    sentiment,
    topBuyers,
    topSellers,
    matchedDirectTrades,
    brokersMaskedIntraday: symTrades.length > 0 && maskedCount === symTrades.length
  };
}

export function computeJonesTradeSizeTiers(
  trades: NepseFloorSheetTrade[]
): JonesTradeSizeSegmentation {
  const initTier = (
    tierId: JonesTradeSizeTier['tierId'],
    label: string
  ): JonesTradeSizeTier => ({
    tierId,
    label,
    buyTurnoverNpr: 0,
    sellTurnoverNpr: 0,
    netTurnoverNpr: 0,
    totalTurnoverNpr: 0,
    turnoverSharePct: 0,
    tradeCount: 0
  });

  const smallRetail = initTier('small_retail', 'Small Retail (< रू 50K)');
  const midActive = initTier('mid_active', 'Mid Active (रू 50K – 5L)');
  const bigMoney = initTier('big_money', 'Big Money (≥ रू 5L)');

  let grandTotal = 0;
  for (const t of trades) {
    const amt = Number(t.amount || 0);
    if (amt <= 0) continue;
    grandTotal += amt;
    const tier = amt < 50_000 ? smallRetail : amt < 500_000 ? midActive : bigMoney;
    tier.tradeCount += 1;
    tier.totalTurnoverNpr += amt;
    if (t.buyerBroker > 0) tier.buyTurnoverNpr += amt;
    if (t.sellerBroker > 0) tier.sellTurnoverNpr += amt;
  }

  for (const tier of [smallRetail, midActive, bigMoney]) {
    tier.netTurnoverNpr = tier.buyTurnoverNpr - tier.sellTurnoverNpr;
    tier.turnoverSharePct = grandTotal > 0 ? (tier.totalTurnoverNpr / grandTotal) * 100 : 0;
  }

  const retailVsBigMoneySpreadPct = bigMoney.turnoverSharePct - smallRetail.turnoverSharePct;

  return {
    smallRetail,
    midActive,
    bigMoney,
    retailVsBigMoneySpreadPct
  };
}
