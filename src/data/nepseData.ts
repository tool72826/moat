export type AssetClass = 'Equity' | 'Mutual Fund' | 'Debenture';

export interface NepseStock {
  symbol: string;
  name: string;
  sector: NepseSector;
  assetClass?: AssetClass;
  ltp: number; // Last traded price (NPR)
  change: number; // NPR change
  changePercent: number; // % change
  high: number;
  low: number;
  open: number;
  previousClose: number;
  volume: number; // shares
  turnover: number; // in NPR
  marketCapCrores: number; // in Crores NPR (1 Arba = 100 Crores)
  peRatio: number;
  eps: number;
  bookValue: number;
  dividendYield: number;
  high52w: number;
  low52w: number;
  historicalPrices: { date: string; price: number }[];
  quarterlyFinancials: { quarter: string; revenue: number; net_income: number }[];
  description: string;
  keyInsights: string[];
}

export type NepseSector =
  | 'Commercial Banks'
  | 'Development Banks'
  | 'Finance'
  | 'Hydropower'
  | 'Microfinance'
  | 'Life Insurance'
  | 'Non-Life Insurance'
  | 'Manufacturing & Processing'
  | 'Hotels & Tourism'
  | 'Investment'
  | 'Mutual Funds'
  | 'Debentures'
  | 'Trading'
  | 'Others';

export interface SectorMeta {
  name: NepseSector;
  shortName: string;
  color: string;
  icon: string;
  weight: number;
  avgChange: number;
}

export const NEPSE_SECTORS: Record<NepseSector, SectorMeta> = {
  'Commercial Banks': {
    name: 'Commercial Banks',
    shortName: 'Banks',
    color: '#3b82f6',
    icon: 'Building2',
    weight: 0.35,
    avgChange: 0,
  },
  'Development Banks': {
    name: 'Development Banks',
    shortName: 'Dev. Banks',
    color: '#0284c7',
    icon: 'Landmark',
    weight: 0.08,
    avgChange: 0,
  },
  'Finance': {
    name: 'Finance',
    shortName: 'Finance',
    color: '#14b8a6',
    icon: 'TrendingUp',
    weight: 0.04,
    avgChange: 0,
  },
  'Hydropower': {
    name: 'Hydropower',
    shortName: 'Hydro',
    color: '#06b6d4',
    icon: 'Zap',
    weight: 0.22,
    avgChange: 0,
  },
  'Microfinance': {
    name: 'Microfinance',
    shortName: 'Micro',
    color: '#8b5cf6',
    icon: 'Users',
    weight: 0.09,
    avgChange: 0,
  },
  'Life Insurance': {
    name: 'Life Insurance',
    shortName: 'Life Ins.',
    color: '#ec4899',
    icon: 'HeartHandshake',
    weight: 0.07,
    avgChange: 0,
  },
  'Non-Life Insurance': {
    name: 'Non-Life Insurance',
    shortName: 'Non-Life',
    color: '#f43f5e',
    icon: 'Shield',
    weight: 0.05,
    avgChange: 0,
  },
  'Manufacturing & Processing': {
    name: 'Manufacturing & Processing',
    shortName: 'Manufact.',
    color: '#f59e0b',
    icon: 'Factory',
    weight: 0.04,
    avgChange: 0,
  },
  'Hotels & Tourism': {
    name: 'Hotels & Tourism',
    shortName: 'Tourism',
    color: '#10b981',
    icon: 'Palmtree',
    weight: 0.025,
    avgChange: 0,
  },
  'Investment': {
    name: 'Investment',
    shortName: 'Invest',
    color: '#6366f1',
    icon: 'Briefcase',
    weight: 0.025,
    avgChange: 0,
  },
  'Mutual Funds': {
    name: 'Mutual Funds',
    shortName: 'Funds',
    color: '#a855f7',
    icon: 'PieChart',
    weight: 0.015,
    avgChange: 0,
  },
  'Debentures': {
    name: 'Debentures',
    shortName: 'Debentures',
    color: '#0ea5e9',
    icon: 'Landmark',
    weight: 0.01,
    avgChange: 0,
  },
  'Trading': {
    name: 'Trading',
    shortName: 'Trading',
    color: '#eab308',
    icon: 'ShoppingBag',
    weight: 0.005,
    avgChange: 0,
  },
  'Others': {
    name: 'Others',
    shortName: 'Others',
    color: '#94a3b8',
    icon: 'Radio',
    weight: 0.01,
    avgChange: 0,
  },
};

// Synchronized dynamically from /api/market/snapshot/current (no hardcoded mock securities)
export const NEPSE_STOCKS: NepseStock[] = [];

export interface MarketSummary {
  nepseIndex: number;
  nepseChange: number;
  nepseChangePercent: number;
  sensitiveIndex: number;
  sensitiveChange: number;
  sensitiveChangePercent: number;
  floatIndex?: number;
  floatChange?: number;
  floatChangePercent?: number;
  turnoverArba: number;
  totalSharesTraded: number;
  totalTransactions: number;
  marketStatus: 'OPEN' | 'CLOSED';
  lastUpdated: string;
}

export interface SubIndexItem {
  id: number;
  name: string;
  sectorKey: NepseSector | 'Market';
  currentValue: number;
  change: number;
  perChange: number;
  high?: number;
  low?: number;
  previousClose?: number;
}

export interface OrderBookLevel {
  price: number;
  quantity: number;
  orders: number;
}

export interface OrderBookPayload {
  symbol: string;
  securityId: number | null;
  marketStatus: 'OPEN' | 'CLOSED';
  scheduleNote: string;
  lastUpdated: string;
  totalBuyQty: number;
  totalSellQty: number;
  ltp: number;
  prevClose: number;
  open: number;
  high: number;
  low: number;
  volume: number;
  turnover: number;
  totalTrades: number;
  high52w: number;
  low52w: number;
  buys: OrderBookLevel[];
  sells: OrderBookLevel[];
  source: string;
  isLiveDepth: boolean;
}

export interface IntradayBar {
  time: number; // unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface NepseScheduleStatus {
  isTradingDay: boolean;
  isWithinTradingHours: boolean;
  nptDate: string;
  nptTime: string;
  nptDayName: string;
  tradingDaysLabel: string;
  hoursLabel: string;
  statusNote: string;
}

export function getNepseScheduleNpt(nowMs = Date.now()): NepseScheduleStatus {
  const nptMs = nowMs + (5 * 60 + 45) * 60 * 1000;
  const d = new Date(nptMs);
  const day = d.getUTCDay();
  const hour = d.getUTCHours();
  const minute = d.getUTCMinutes();
  const second = d.getUTCSeconds();
  const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const nptDayName = dayNames[day] || 'Unknown';
  const nptDate = d.toISOString().slice(0, 10);
  const nptTime = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')} NPT`;
  // Mon–Fri trading days; Sun & Sat CLOSED until further official notice
  const isTradingDay = day >= 1 && day <= 5;
  const mins = hour * 60 + minute;
  const isWithinTradingHours = isTradingDay && mins >= 11 * 60 && mins < 15 * 60;

  let statusNote = 'Live Continuous Trading (Mon–Fri 11:00–15:00 NPT)';
  if (!isTradingDay) {
    statusNote = `Closed (${nptDayName} · Sun & Sat Closed)`;
  } else if (mins < 11 * 60) {
    statusNote = mins >= 10 * 60 + 30 ? 'Pre-Open Session (10:30–10:45 NPT)' : 'Pre-Market (Opens 11:00 NPT)';
  } else if (mins >= 15 * 60) {
    statusNote = 'Closed (Post-Close 15:00 NPT)';
  }

  return {
    isTradingDay,
    isWithinTradingHours,
    nptDate,
    nptTime,
    nptDayName,
    tradingDaysLabel: 'Mon–Fri (Sun & Sat Closed)',
    hoursLabel: '11:00–15:00 NPT',
    statusNote
  };
}

export const INITIAL_MARKET_SUMMARY: MarketSummary = {
  nepseIndex: 0,
  nepseChange: 0,
  nepseChangePercent: 0,
  sensitiveIndex: 0,
  sensitiveChange: 0,
  sensitiveChangePercent: 0,
  turnoverArba: 0,
  totalSharesTraded: 0,
  totalTransactions: 0,
  marketStatus: 'CLOSED',
  lastUpdated: 'Pending Sync'
};
