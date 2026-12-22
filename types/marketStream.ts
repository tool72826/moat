import type { AssetClass, NepseSector } from '../src/data/nepseData';

export type TransportMode = 'WS' | 'SSE' | 'IDLE_POLL';

export type StreamConnectionStatus =
  | 'CONNECTING'
  | 'LIVE'
  | 'DEGRADED_IDLE'
  | 'MARKET_CLOSED'
  | 'DISCONNECTED';

export interface FloorSheetEntry {
  contractId: number;
  time: string;
  symbol: string;
  buyerBroker: number;
  sellerBroker: number;
  quantity: number;
  rate: number;
  amount: number;
}

export interface OrderBookLevel {
  price: number;
  quantity: number;
  orders: number;
}

export interface OrderBookSnapshot {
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
  spread: number;
  spreadPercent: number;
  buyImbalancePercent: number;
  source: string;
  isLiveDepth: boolean;
}

export interface NepseStreamSchedule {
  isTradingDay: boolean;
  isWithinTradingHours: boolean;
  nptDate: string;
  nptTime: string;
  nptDayName: string;
  tradingDaysLabel: string;
  hoursLabel: string;
  statusNote: string;
}

export interface StreamMarketSummary {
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

export interface StreamQuoteItem {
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
  marketCapCrores: number;
  peRatio: number;
  eps: number;
  bookValue: number;
  dividendYield: number;
  high52w: number;
  low52w: number;
}

export interface StreamSubIndex {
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

export interface TechnicalIndicatorPulse {
  symbol: string;
  ltp: number;
  rsi14: number | null;
  macd: number | null;
  macdSignal: number | null;
  macdHistogram: number | null;
  sma20: number | null;
  ema50: number | null;
  updatedAt: string;
}

export interface MarketSnapshotMessage {
  type: 'SNAPSHOT';
  seq: number;
  ts: string;
  activeDate: string;
  isLiveSession: boolean;
  brokersMaskedIntraday: boolean;
  schedule: NepseStreamSchedule;
  marketSummary: StreamMarketSummary;
  floorsheet: FloorSheetEntry[];
  totalTradesInSession: number;
  orderBooks: Record<string, OrderBookSnapshot>;
  stocks: StreamQuoteItem[];
  subIndices: StreamSubIndex[];
}

export interface MarketDeltaMessage {
  type: 'DELTA';
  seq: number;
  ts: string;
  activeDate: string;
  isLiveSession: boolean;
  brokersMaskedIntraday: boolean;
  schedule: NepseStreamSchedule;
  marketSummary?: StreamMarketSummary;
  addedTrades: FloorSheetEntry[];
  totalTradesInSession: number;
  updatedOrderBooks: Record<string, OrderBookSnapshot>;
  updatedStocks: StreamQuoteItem[];
  subIndices?: StreamSubIndex[];
}

export interface MarketClosedMessage {
  type: 'MARKET_CLOSED';
  seq: number;
  ts: string;
  reason: string;
  schedule: NepseStreamSchedule;
}

export interface MarketHeartbeatMessage {
  type: 'HEARTBEAT';
  seq: number;
  ts: string;
  isLiveSession: boolean;
  schedule: NepseStreamSchedule;
}

export type MarketDelta =
  | MarketSnapshotMessage
  | MarketDeltaMessage
  | MarketClosedMessage
  | MarketHeartbeatMessage;

export interface ClientSubscribeCommand {
  action: 'SUBSCRIBE' | 'UNSUBSCRIBE';
  symbols: string[];
}
