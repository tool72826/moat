export type AssetClass = 'Equity' | 'Mutual Fund' | 'Debenture';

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
  | 'Trading'
  | 'Mutual Funds'
  | 'Debentures'
  | 'Others';

export interface NepseSectorMeta {
  name: NepseSector;
  shortName: string;
  color: string;
  description: string;
}

export const NEPSE_SECTORS: Record<NepseSector, NepseSectorMeta> = {
  'Commercial Banks': {
    name: 'Commercial Banks',
    shortName: 'Banks',
    color: '#0ea5e9',
    description: 'Class A NRB-licensed commercial banks.'
  },
  'Development Banks': {
    name: 'Development Banks',
    shortName: 'Dev Banks',
    color: '#38bdf8',
    description: 'Class B national and regional development banks.'
  },
  Finance: {
    name: 'Finance',
    shortName: 'Finance',
    color: '#6366f1',
    description: 'Class C finance companies.'
  },
  Hydropower: {
    name: 'Hydropower',
    shortName: 'Hydro',
    color: '#10b981',
    description: 'Hydroelectric generation and energy developers.'
  },
  Microfinance: {
    name: 'Microfinance',
    shortName: 'Microfin',
    color: '#f59e0b',
    description: 'Class D laghubitta microfinance institutions.'
  },
  'Life Insurance': {
    name: 'Life Insurance',
    shortName: 'Life Ins',
    color: '#a855f7',
    description: 'Life insurance underwriters.'
  },
  'Non-Life Insurance': {
    name: 'Non-Life Insurance',
    shortName: 'Non-Life',
    color: '#c084fc',
    description: 'General and non-life insurers.'
  },
  'Manufacturing & Processing': {
    name: 'Manufacturing & Processing',
    shortName: 'Mfg',
    color: '#f97316',
    description: 'Cement, distillery, and industrial manufacturers.'
  },
  'Hotels & Tourism': {
    name: 'Hotels & Tourism',
    shortName: 'Hotels',
    color: '#ec4899',
    description: 'Hospitality, resorts, and cable cars.'
  },
  Investment: {
    name: 'Investment',
    shortName: 'Invest',
    color: '#14b8a6',
    description: 'Holding and institutional investment companies.'
  },
  Trading: {
    name: 'Trading',
    shortName: 'Trading',
    color: '#84cc16',
    description: 'Wholesale and distribution companies.'
  },
  'Mutual Funds': {
    name: 'Mutual Funds',
    shortName: 'MF',
    color: '#64748b',
    description: 'Closed-end and open-end mutual fund schemes.'
  },
  Debentures: {
    name: 'Debentures',
    shortName: 'Bonds',
    color: '#94a3b8',
    description: 'Corporate debentures and fixed-income bonds.'
  },
  Others: {
    name: 'Others',
    shortName: 'Others',
    color: '#78716c',
    description: 'Telecom, reinsurance, and miscellaneous listings.'
  }
};

export interface NepseStock {
  symbol: string;
  name: string;
  sector: NepseSector;
  assetClass?: AssetClass;
  ltp: number;
  change: number;
  changePercent: number;
  high: number;
  low: number;
  open: number;
  previousClose: number;
  volume: number;
  turnover: number;
  vwap?: number | null;
  marketCapCrores: number;
  peRatio: number;
  eps: number;
  bookValue: number;
  dividendYield: number;
  high52w: number;
  low52w: number;
  historicalPrices: Array<{ date: string; price: number; volume?: number; turnover?: number }>;
  quarterlyFinancials: Array<{
    quarter: string;
    revenue: number;
    net_income: number;
    distributions?: number;
  }>;
  description: string;
  keyInsights: string[];
}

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

export const INITIAL_MARKET_SUMMARY: MarketSummary = {
  nepseIndex: 0,
  nepseChange: 0,
  nepseChangePercent: 0,
  sensitiveIndex: 0,
  sensitiveChange: 0,
  sensitiveChangePercent: 0,
  floatIndex: 0,
  floatChange: 0,
  floatChangePercent: 0,
  turnoverArba: 0,
  totalSharesTraded: 0,
  totalTransactions: 0,
  marketStatus: 'CLOSED',
  lastUpdated: ''
};

export interface SubIndexItem {
  id?: number;
  name: string;
  sectorKey: NepseSector | 'Market';
  currentValue: number;
  change: number;
  perChange: number;
  high?: number;
  low?: number;
  previousClose?: number;
  turnoverArba?: number;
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
  time: number;
  timestamp?: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  turnover?: number;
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
  const nptDateObj = new Date(nptMs);
  const day = nptDateObj.getUTCDay();
  const hour = nptDateObj.getUTCHours();
  const minute = nptDateObj.getUTCMinutes();
  const second = nptDateObj.getUTCSeconds();

  const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const nptDayName = dayNames[day] || 'Unknown';
  const nptDate = nptDateObj.toISOString().slice(0, 10);
  const nptTime = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')} NPT`;

  const isTradingDay = day >= 1 && day <= 5;
  const minutesSinceMidnight = hour * 60 + minute;
  const isWithinTradingHours =
    isTradingDay && minutesSinceMidnight >= 11 * 60 && minutesSinceMidnight < 15 * 60;

  let statusNote = 'Continuous Session Open (Mon–Fri 11:00–15:00 NPT)';
  if (!isTradingDay) {
    statusNote = `Exchange Closed (${nptDayName} · Sat & Sun Closed)`;
  } else if (minutesSinceMidnight < 11 * 60) {
    statusNote =
      minutesSinceMidnight >= 10 * 60 + 30
        ? 'Pre-Open Session (10:30–10:45 NPT)'
        : 'Pre-Market (Opens 11:00 NPT)';
  } else if (minutesSinceMidnight >= 15 * 60) {
    statusNote = 'Post-Close / Daily Settlement (Closed 15:00 NPT)';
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
