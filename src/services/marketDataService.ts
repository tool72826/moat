import { useState, useEffect, useCallback, useRef } from 'react';
import {
  INITIAL_MARKET_SUMMARY,
  NepseStock,
  MarketSummary,
  SubIndexItem,
  OrderBookPayload,
  IntradayBar,
  NepseScheduleStatus,
  getNepseScheduleNpt
} from '../data/nepseData';
import type { NepseFloorSheetTrade, NepseBroker } from '../data/floorsheetData';
import type { HistoricalPricePoint, CorporateAction, MultiYearFinancial, NepseIndexMilestone } from '../data/nepseHistoryData';
import { adaptiveNepseClient } from '../../client/useAdaptiveNepseStream';
import type {
  FloorSheetEntry,
  OrderBookSnapshot,
  StreamConnectionStatus,
  StreamQuoteItem,
  TransportMode
} from '../../types/marketStream';
import { normalizeAndClassifyStock } from '../utils/securityClassifier';

export interface SnapshotMetadata {
  id: string;
  date: string;
  displayDate: string;
  eventName: string;
  category: string;
  nepseIndex: number;
  nepseChangePercent: number;
  turnoverArba: number;
  totalStocks: number;
  isCurrentSession: boolean;
  source?: string;
}

export interface MarketSnapshotPayload {
  id: string;
  date: string;
  displayDate: string;
  eventName: string;
  eraDescription: string;
  category: string;
  marketSummary: MarketSummary;
  stocks: NepseStock[];
  totalListedSecurities: number;
  indices?: any[];
  subIndices?: SubIndexItem[];
  syncMeta?: {
    lastSyncedAt: string | null;
    sourceLabel: string;
  };
  validationStatus?: {
    passed: boolean;
    violations: any[];
  };
}

export interface RealDisclosureItem {
  id: string;
  symbol: string;
  title: string;
  body: string;
  publishedAt: string;
  source: string;
  category: string;
  documentUrl?: string;
}

export interface MacroRegulatoryPayload {
  asOfDate: string | null;
  forexDate: string | null;
  forexRates: Array<{ iso3: string; name: string; unit: number; buy: number; sell: number }>;
  nrbDocuments: Array<{
    title: string;
    date: string;
    category: string;
    department: string;
    fileUrl: string;
    fileType: string;
    fileSize: string;
  }>;
  disclosures: RealDisclosureItem[];
  exchangeNotices: RealDisclosureItem[];
  upcomingIpos: any[];
  institutionalPortals: Array<{
    institution: string;
    title: string;
    url: string;
    format: string;
    description: string;
  }>;
}

export interface RealStockDetailPayload {
  symbol: string;
  history30D: { date: string; price: number; volume: number; turnover: number }[];
  history1Y: HistoricalPricePoint[];
  history5Y: HistoricalPricePoint[];
  historyMAX: HistoricalPricePoint[];
  intradayBars?: IntradayBar[];
  allTimeHigh: number;
  allTimeHighDate: string;
  allTimeLow: number;
  allTimeLowDate: string;
  corporateActions: CorporateAction[];
  financials5Y: MultiYearFinancial[];
  filingDocuments: Array<{
    fiscalYear: string;
    quarter: string;
    type: string;
    submittedDate: string;
    pe: number | null;
    eps: number | null;
    profit: number | null;
    paidUpCapital: number | null;
    netWorthPerShare: number | null;
    documentUrl: string | null;
  }>;
  profile: {
    email?: string;
    phone?: string;
    address?: string;
    contactPerson?: string;
    logoUrl?: string;
    status?: string;
    irPortalUrl?: string;
  } | null;
  disclosures: RealDisclosureItem[];
  liveWorkerQuote?: { ltp: number; lastUpdated: string } | null;
}

export interface FloorsheetPayload {
  date: string;
  availableDates: string[];
  totalTradesInSession: number;
  trades: NepseFloorSheetTrade[];
  brokers: Record<number, NepseBroker>;
  brokersMaskedIntraday?: boolean;
  isLiveSession?: boolean;
}

export interface BrokerStreakItem {
  brokerNo: number;
  brokerName: string;
  symbol: string;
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
  imbalancePct: number;
  bestBid: number;
  bestAsk: number;
  spread: number;
  spreadPct: number;
  topBidWall: { price: number; quantity: number; orders: number } | null;
  topAskWall: { price: number; quantity: number; orders: number } | null;
  buys: Array<{ price: number; quantity: number; orders: number }>;
  sells: Array<{ price: number; quantity: number; orders: number }>;
  pressureLabel:
    | 'STRONG_BID_SUPPORT'
    | 'MODERATE_BID_LEAN'
    | 'BALANCED_BOOK'
    | 'MODERATE_ASK_PRESSURE'
    | 'HEAVY_ASK_WALL'
    | 'POST_CLOSE_CLEARED';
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
}

export interface DailyFlowPoint {
  date: string;
  totalTurnover: number;
  totalVolume: number;
  netInstitutionalAmount: number;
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
  }>;
}

export interface SyncStatus {
  initialized: boolean;
  isSyncing: boolean;
  lastSyncedAt: string | null;
  activeDate: string | null;
  lastError: string | null;
  totalStocks: number;
  totalFloorsheetTrades: number;
  totalBrokers: number;
  isLiveSession?: boolean;
  brokersMaskedIntraday?: boolean;
  lastLiveTickAt?: string | null;
  schedule?: NepseScheduleStatus;
}

interface LiveMarketBroadcast {
  type: 'snapshot_delta';
  ts: string;
  activeDate: string;
  isLiveSession: boolean;
  brokersMaskedIntraday: boolean;
  schedule: NepseScheduleStatus;
  marketSummary: MarketSummary;
  stocks: NepseStock[];
  subIndices: SubIndexItem[];
  latestTrades: NepseFloorSheetTrade[];
  totalTradesInSession: number;
}

type Listener = () => void;

class CentralMarketDataService {
  private activeSnapshot: MarketSnapshotPayload = {
    id: 'pending_sync',
    date: '',
    displayDate: 'Syncing...',
    eventName: 'Synchronizing NEPSE Market Feeds',
    eraDescription: 'Loading real NEPSE quotes, financials, and floorsheet prints.',
    category: 'CURRENT_SESSION',
    marketSummary: INITIAL_MARKET_SUMMARY,
    stocks: [],
    totalListedSecurities: 0,
    validationStatus: { passed: true, violations: [] }
  };

  private availableSnapshots: SnapshotMetadata[] = [];
  private history30dMap: Record<string, Array<{ date: string; price: number }>> = {};
  private regimeHistoryMap: Record<string, Array<{ date: string; price: number; volume: number }>> = {};
  private macroRegulatory: MacroRegulatoryPayload | null = null;
  private subIndices: SubIndexItem[] = [];
  private floorsheetPayload: FloorsheetPayload = {
    date: '',
    availableDates: [],
    totalTradesInSession: 0,
    trades: [],
    brokers: {},
    brokersMaskedIntraday: false,
    isLiveSession: false
  };
  private indexHistory: {
    seriesAllTime: Array<{ date: string; index: number; volumeArba: number }>;
    series5Y: Array<{ date: string; index: number; volumeArba: number }>;
    milestones: NepseIndexMilestone[];
  } = { seriesAllTime: [], series5Y: [], milestones: [] };

  private syncStatus: SyncStatus = {
    initialized: false,
    isSyncing: true,
    lastSyncedAt: null,
    activeDate: null,
    lastError: null,
    totalStocks: 0,
    totalFloorsheetTrades: 0,
    totalBrokers: 0,
    isLiveSession: false,
    brokersMaskedIntraday: false,
    lastLiveTickAt: null,
    schedule: getNepseScheduleNpt()
  };

  private orderBooksMap: Record<string, OrderBookSnapshot> = {};
  private streamTelemetry: {
    status: StreamConnectionStatus;
    mode: TransportMode;
    lastUpdated: string | null;
  } = {
    status: 'CONNECTING',
    mode: 'WS',
    lastUpdated: null
  };

  private isBootstrapping = true;
  private errorMessage: string | null = null;
  private listeners: Set<Listener> = new Set();
  private streamUnsubscribe: (() => void) | null = null;

  constructor() {
    if (typeof window !== 'undefined') {
      void this.bootstrapAll();
      this.initLiveStream();
    } else {
      this.isBootstrapping = false;
    }
  }

  private async parseJsonSafe<T>(res: Response, endpoint: string): Promise<T> {
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const raw = await res.text();
    const trimmed = raw.trimStart();
    if (
      trimmed.startsWith('<') ||
      (contentType.includes('text/html') && !contentType.includes('application/json'))
    ) {
      throw new Error(`Backend warmup/HTML response on ${endpoint} (HTTP ${res.status})`);
    }
    try {
      return JSON.parse(raw) as T;
    } catch {
      throw new Error(`Invalid JSON payload from ${endpoint} (HTTP ${res.status})`);
    }
  }

  public async bootstrapAll(retryCount = 0): Promise<void> {
    this.isBootstrapping = true;
    this.errorMessage = null;
    this.notify();

    try {
      const [currentRes, snapsRes, histRes, regimeHistRes, fsRes, macroRes, statusRes, subIdxRes] = await Promise.all([
        fetch('/api/market/snapshot/current'),
        fetch('/api/market/snapshots'),
        fetch('/api/market/histories/30d'),
        fetch('/api/market/histories/regime'),
        fetch('/api/market/floorsheet?all=true'),
        fetch('/api/market/macro-regulatory'),
        fetch('/api/market/status'),
        fetch('/api/market/subindices')
      ]);

      if (currentRes.ok) {
        const snap = await this.parseJsonSafe<MarketSnapshotPayload>(currentRes, '/api/market/snapshot/current');
        if (snap && Array.isArray(snap.stocks)) {
          this.activeSnapshot = {
            ...snap,
            stocks: snap.stocks.map((s) => normalizeAndClassifyStock(s))
          };
          if (Array.isArray(snap.subIndices) && snap.subIndices.length > 0) {
            this.subIndices = snap.subIndices;
          }
        }
      } else {
        throw new Error(`Failed to fetch current NEPSE snapshot (${currentRes.status})`);
      }

      if (snapsRes.ok) {
        const data = await this.parseJsonSafe<{ snapshots?: SnapshotMetadata[] }>(snapsRes, '/api/market/snapshots');
        if (Array.isArray(data.snapshots)) {
          this.availableSnapshots = data.snapshots;
        }
      }

      if (histRes.ok) {
        const data = await this.parseJsonSafe<{ histories?: Record<string, Array<{ date: string; price: number }>> }>(
          histRes,
          '/api/market/histories/30d'
        );
        if (data?.histories) {
          this.history30dMap = data.histories;
        }
      }

      if (regimeHistRes.ok) {
        const data = await this.parseJsonSafe<{
          histories?: Record<string, Array<{ date: string; price: number; volume: number }>>;
        }>(regimeHistRes, '/api/market/histories/regime');
        if (data?.histories) {
          this.regimeHistoryMap = data.histories;
        }
      }

      if (fsRes.ok) {
        const data = await this.parseJsonSafe<FloorsheetPayload>(fsRes, '/api/market/floorsheet');
        if (data && Array.isArray(data.trades)) {
          this.floorsheetPayload = data;
        }
      }

      if (macroRes.ok) {
        this.macroRegulatory = await this.parseJsonSafe<MacroRegulatoryPayload>(
          macroRes,
          '/api/market/macro-regulatory'
        );
      }

      if (statusRes.ok) {
        this.syncStatus = await this.parseJsonSafe<SyncStatus>(statusRes, '/api/market/status');
      }

      if (subIdxRes.ok) {
        const data = await this.parseJsonSafe<{ subIndices?: SubIndexItem[] }>(subIdxRes, '/api/market/subindices');
        if (Array.isArray(data?.subIndices)) {
          this.subIndices = data.subIndices;
        }
      }
    } catch (err: any) {
      const msg = String(err?.message || '');
      if (retryCount < 2 && (msg.includes('HTML response') || msg.includes('Failed to fetch'))) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        return this.bootstrapAll(retryCount + 1);
      }
      console.error('[MarketDataService] Bootstrap error:', err);
      this.errorMessage = err?.message || 'Unable to reach NEPSE backend sync service.';
    } finally {
      this.isBootstrapping = false;
      this.notify();
    }
  }

  private mergeStreamQuoteIntoExisting(existingStocks: NepseStock[], incoming: StreamQuoteItem[]): NepseStock[] {
    if (incoming.length === 0) return existingStocks;
    const bySymbol = new Map<string, NepseStock>(existingStocks.map((s) => [s.symbol, s]));
    for (const q of incoming) {
      const prev = bySymbol.get(q.symbol);
      if (prev) {
        bySymbol.set(
          q.symbol,
          normalizeAndClassifyStock({
            ...prev,
            sector: q.sector || prev.sector,
            assetClass: q.assetClass || prev.assetClass,
            ltp: q.ltp,
            change: q.change,
            changePercent: q.changePercent,
            high: q.high,
            low: q.low,
            open: q.open,
            previousClose: q.previousClose,
            volume: q.volume,
            turnover: q.turnover,
            marketCapCrores: q.marketCapCrores,
            peRatio: q.peRatio,
            eps: q.eps,
            bookValue: q.bookValue,
            dividendYield: q.dividendYield,
            high52w: q.high52w,
            low52w: q.low52w
          })
        );
      } else {
        bySymbol.set(
          q.symbol,
          normalizeAndClassifyStock({
            symbol: q.symbol,
            name: q.name,
            sector: q.sector,
            assetClass: q.assetClass,
            ltp: q.ltp,
            change: q.change,
            changePercent: q.changePercent,
            high: q.high,
            low: q.low,
            open: q.open,
            previousClose: q.previousClose,
            volume: q.volume,
            turnover: q.turnover,
            marketCapCrores: q.marketCapCrores,
            peRatio: q.peRatio,
            eps: q.eps,
            bookValue: q.bookValue,
            dividendYield: q.dividendYield,
            high52w: q.high52w,
            low52w: q.low52w,
            historicalPrices: [{ date: 'Live', price: q.ltp }],
            quarterlyFinancials: [],
            description: `${q.name} (${q.symbol}) — Listed on Nepal Stock Exchange (${q.sector} Sector).`,
            keyInsights: [`Live NEPSE quote: NPR ${q.ltp.toFixed(2)}`]
          })
        );
      }
    }
    return Array.from(bySymbol.values()).sort((a, b) => b.turnover - a.turnover);
  }

  private mapEntryToTrade(entry: FloorSheetEntry): NepseFloorSheetTrade {
    return {
      tradeId: entry.contractId,
      time: entry.time,
      symbol: entry.symbol,
      buyerBroker: entry.buyerBroker,
      sellerBroker: entry.sellerBroker,
      quantity: entry.quantity,
      rate: entry.rate,
      amount: entry.amount
    };
  }

  private initLiveStream(): void {
    if (typeof window === 'undefined') return;
    if (this.streamUnsubscribe) return;

    this.streamUnsubscribe = adaptiveNepseClient.subscribe((streamState) => {
      this.streamTelemetry = {
        status: streamState.status,
        mode: streamState.mode,
        lastUpdated: streamState.lastUpdated
      };

      if (Object.keys(streamState.orderBooks).length > 0) {
        this.orderBooksMap = {
          ...this.orderBooksMap,
          ...streamState.orderBooks
        };
      }

      if (streamState.schedule) {
        this.syncStatus = {
          ...this.syncStatus,
          isLiveSession: streamState.isLiveSession,
          brokersMaskedIntraday: streamState.brokersMaskedIntraday,
          schedule: streamState.schedule,
          lastLiveTickAt: streamState.lastUpdated || this.syncStatus.lastLiveTickAt,
          totalStocks: streamState.stocks.length || this.syncStatus.totalStocks,
          totalFloorsheetTrades: streamState.totalTradesInSession || this.syncStatus.totalFloorsheetTrades
        };
      }

      if (streamState.subIndices.length > 0) {
        this.subIndices = streamState.subIndices;
      }

      if (this.activeSnapshot.category === 'CURRENT_SESSION') {
        const nextStocks =
          streamState.stocks.length > 0
            ? this.mergeStreamQuoteIntoExisting(this.activeSnapshot.stocks, streamState.stocks)
            : this.activeSnapshot.stocks;

        this.activeSnapshot = {
          ...this.activeSnapshot,
          date: streamState.activeDate || this.activeSnapshot.date,
          marketSummary: streamState.marketSummary || this.activeSnapshot.marketSummary,
          stocks: nextStocks,
          subIndices: this.subIndices
        };
      }

      if (streamState.floorsheet.length > 0) {
        const incomingTrades = streamState.floorsheet.map((entry) => this.mapEntryToTrade(entry));
        const incomingIds = new Set(incomingTrades.map((t) => t.tradeId));
        const preserved = this.floorsheetPayload.trades.filter((t) => !incomingIds.has(t.tradeId));
        const merged = [...incomingTrades, ...preserved]
          .sort((a, b) => b.tradeId - a.tradeId)
          .slice(0, 250000);

        this.floorsheetPayload = {
          ...this.floorsheetPayload,
          date: streamState.activeDate || this.floorsheetPayload.date,
          totalTradesInSession: Math.max(streamState.totalTradesInSession, merged.length),
          trades: merged,
          brokersMaskedIntraday: streamState.brokersMaskedIntraday,
          isLiveSession: streamState.isLiveSession
        };
      }

      this.notify();
    });
  }

  public async manualSync(): Promise<boolean> {
    this.syncStatus = { ...this.syncStatus, isSyncing: true };
    this.errorMessage = null;
    this.notify();
    try {
      const res = await fetch('/api/market/sync', { method: 'POST' });
      if (!res.ok) throw new Error(`Upstream sync returned HTTP ${res.status}`);
      await this.parseJsonSafe<{ success?: boolean }>(res, '/api/market/sync');
      await this.bootstrapAll();
      return true;
    } catch (err: any) {
      this.errorMessage = err?.message || 'Manual NEPSE sync failed.';
      this.syncStatus = { ...this.syncStatus, isSyncing: false, lastError: this.errorMessage };
      this.notify();
      return false;
    }
  }

  public async loadSnapshot(dateOrId: string): Promise<boolean> {
    try {
      const res = await fetch(`/api/market/snapshot?date=${encodeURIComponent(dateOrId)}`);
      if (res.ok) {
        const payload = (await res.json()) as MarketSnapshotPayload;
        this.activeSnapshot = {
          ...payload,
          stocks: Array.isArray(payload.stocks) ? payload.stocks.map((s) => normalizeAndClassifyStock(s)) : []
        };
        this.notify();
        return true;
      }
    } catch (e) {
      console.warn(`[MarketDataService] Failed to load snapshot ${dateOrId}:`, e);
    }
    return false;
  }

  public async loadFloorsheet(params?: {
    date?: string;
    symbol?: string;
    broker?: number;
    limit?: number;
    all?: boolean;
    live?: boolean;
  }): Promise<FloorsheetPayload> {
    const qs = new URLSearchParams();
    if (params?.date) qs.set('date', params.date);
    if (params?.symbol) qs.set('symbol', params.symbol);
    if (params?.broker) qs.set('broker', String(params.broker));
    if (params?.all || params?.limit === undefined || params?.limit === 0) {
      qs.set('all', 'true');
    } else if (params?.limit) {
      qs.set('limit', String(params.limit));
    }
    if (params?.live) qs.set('live', 'true');

    const res = await fetch(`/api/market/floorsheet?${qs.toString()}`);
    if (res.ok) {
      const data = (await res.json()) as FloorsheetPayload;
      if (!params?.symbol && !params?.broker) {
        this.floorsheetPayload = data;
        this.notify();
      } else if (data.brokers && Object.keys(data.brokers).length > Object.keys(this.floorsheetPayload.brokers || {}).length) {
        this.floorsheetPayload = {
          ...this.floorsheetPayload,
          brokers: data.brokers
        };
        this.notify();
      }
      return data;
    }
    return this.floorsheetPayload;
  }

  public async fetchFloorsheetAnalysis(params?: {
    date?: string;
    symbol?: string;
    broker?: string | number;
    focusSymbol?: string;
    days?: number;
  }): Promise<FloorsheetAnalysisPayload | null> {
    try {
      const qs = new URLSearchParams();
      if (params?.date) qs.set('date', params.date);
      if (params?.symbol?.trim()) qs.set('symbol', params.symbol.trim().toUpperCase());
      if (params?.broker && params.broker !== 'ALL') qs.set('broker', String(params.broker));
      if (params?.focusSymbol?.trim()) qs.set('focusSymbol', params.focusSymbol.trim().toUpperCase());
      if (params?.days) qs.set('days', String(params.days));
      const res = await fetch(`/api/market/floorsheet/analysis?${qs.toString()}`);
      if (res.ok) {
        return (await res.json()) as FloorsheetAnalysisPayload;
      }
    } catch (e) {
      console.warn('[MarketDataService] Floorsheet analysis fetch failed:', e);
    }
    return null;
  }

  public async fetchOrderBook(symbol: string): Promise<OrderBookPayload | null> {
    try {
      const res = await fetch(`/api/market/orderbook/${encodeURIComponent(symbol.trim().toUpperCase())}`);
      if (res.ok) {
        return (await res.json()) as OrderBookPayload;
      }
    } catch (e) {
      console.warn(`[MarketDataService] Order book fetch failed for ${symbol}:`, e);
    }
    return null;
  }

  public async fetchSubIndices(): Promise<SubIndexItem[]> {
    try {
      const res = await fetch('/api/market/subindices');
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.subIndices)) {
          this.subIndices = data.subIndices;
          this.notify();
        }
      }
    } catch (e) {
      console.warn('[MarketDataService] Sub-indices fetch failed:', e);
    }
    return this.subIndices;
  }

  public async fetchStockDetail(symbol: string, live = false): Promise<RealStockDetailPayload | null> {
    try {
      const res = await fetch(`/api/market/stock/${encodeURIComponent(symbol)}${live ? '?live=true' : ''}`);
      if (res.ok) {
        return (await res.json()) as RealStockDetailPayload;
      }
    } catch (e) {
      console.warn(`[MarketDataService] Stock detail fetch failed for ${symbol}:`, e);
    }
    return null;
  }

  public async loadIndexHistory() {
    if (this.indexHistory.seriesAllTime.length > 0) return this.indexHistory;
    try {
      const res = await fetch('/api/market/index-history');
      if (res.ok) {
        this.indexHistory = await res.json();
        this.notify();
      }
    } catch (e) {
      console.warn('[MarketDataService] Index history fetch failed:', e);
    }
    return this.indexHistory;
  }

  public getActiveSnapshot(): MarketSnapshotPayload {
    return this.activeSnapshot;
  }

  public getAvailableSnapshots(): SnapshotMetadata[] {
    return this.availableSnapshots;
  }

  public getHistory30dMap(): Record<string, Array<{ date: string; price: number }>> {
    return this.history30dMap;
  }

  public getRegimeHistoryMap(): Record<string, Array<{ date: string; price: number; volume: number }>> {
    return this.regimeHistoryMap;
  }

  public getMacroRegulatory(): MacroRegulatoryPayload | null {
    return this.macroRegulatory;
  }

  public getFloorsheetPayload(): FloorsheetPayload {
    return this.floorsheetPayload;
  }

  public getSubIndices(): SubIndexItem[] {
    return this.subIndices;
  }

  public getSyncState() {
    return {
      isBootstrapping: this.isBootstrapping,
      syncStatus: this.syncStatus,
      errorMessage: this.errorMessage
    };
  }

  public getOrderBooksMap(): Record<string, OrderBookSnapshot> {
    return this.orderBooksMap;
  }

  public getStreamTelemetry() {
    return this.streamTelemetry;
  }

  public getIndexHistorySnapshot() {
    return this.indexHistory;
  }

  private dailyBenchmarkCache: {
    asOfDate: string;
    currentIndex: number;
    high52w: number;
    low52w: number;
    series: Array<{ date: string; close: number; high: number; low: number; changePercent: number }>;
  } = {
    asOfDate: '',
    currentIndex: 0,
    high52w: 0,
    low52w: 0,
    series: []
  };

  public async loadNepseDailyBenchmark(days = 400) {
    if (this.dailyBenchmarkCache.series.length > 0) return this.dailyBenchmarkCache;
    try {
      const res = await fetch(`/api/market/benchmark/nepse?days=${encodeURIComponent(String(days))}`);
      if (res.ok) {
        this.dailyBenchmarkCache = await res.json();
        this.notify();
      }
    } catch (e) {
      console.warn('[MarketDataService] Daily NEPSE benchmark fetch failed:', e);
    }
    return this.dailyBenchmarkCache;
  }

  public getNepseDailyBenchmarkSnapshot() {
    return this.dailyBenchmarkCache;
  }

  public subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify() {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch (err) {
        console.error('[MarketDataService] Listener error:', err);
      }
    }
  }
}

export const marketDataService = new CentralMarketDataService();

export function useMarketSnapshot() {
  const [, setTick] = useState(0);
  const [isSelectingSnapshot, setIsSelectingSnapshot] = useState(false);

  useEffect(() => {
    return marketDataService.subscribe(() => setTick((t) => t + 1));
  }, []);

  const selectSnapshot = useCallback(async (dateOrId: string) => {
    setIsSelectingSnapshot(true);
    try {
      await marketDataService.loadSnapshot(dateOrId);
    } finally {
      setIsSelectingSnapshot(false);
    }
  }, []);

  const syncNow = useCallback(async () => {
    return marketDataService.manualSync();
  }, []);

  const snapshot = marketDataService.getActiveSnapshot();
  const { isBootstrapping, syncStatus, errorMessage } = marketDataService.getSyncState();

  return {
    snapshot,
    stocks: snapshot.stocks,
    marketSummary: snapshot.marketSummary,
    asOfDate: snapshot.displayDate,
    fullDate: snapshot.date,
    eventName: snapshot.eventName,
    isCurrentSession: snapshot.category === 'CURRENT_SESSION',
    snapshotsCatalog: marketDataService.getAvailableSnapshots(),
    history30dMap: marketDataService.getHistory30dMap(),
    regimeHistoryMap: marketDataService.getRegimeHistoryMap(),
    macroRegulatory: marketDataService.getMacroRegulatory(),
    floorsheet: marketDataService.getFloorsheetPayload(),
    subIndices: marketDataService.getSubIndices(),
    syncStatus,
    errorMessage,
    selectSnapshot,
    syncNow,
    isLoading: isBootstrapping || isSelectingSnapshot || syncStatus.isSyncing
  };
}

export function useFloorsheetData() {
  const [, setTick] = useState(0);
  useEffect(() => marketDataService.subscribe(() => setTick((t) => t + 1)), []);
  return {
    ...marketDataService.getFloorsheetPayload(),
    loadFloorsheet: marketDataService.loadFloorsheet.bind(marketDataService)
  };
}

export function useMacroRegulatory() {
  const [, setTick] = useState(0);
  useEffect(() => marketDataService.subscribe(() => setTick((t) => t + 1)), []);
  return marketDataService.getMacroRegulatory();
}

export function useSubIndices() {
  const [, setTick] = useState(0);
  useEffect(() => {
    const unsub = marketDataService.subscribe(() => setTick((t) => t + 1));
    if (marketDataService.getSubIndices().length === 0) {
      void marketDataService.fetchSubIndices();
    }
    return unsub;
  }, []);
  return marketDataService.getSubIndices();
}

export function useOrderBook(symbol: string | null, enabled = true) {
  const normalizedSymbol = symbol ? symbol.trim().toUpperCase() : null;
  const [orderBook, setOrderBook] = useState<OrderBookPayload | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const refresh = useCallback(async () => {
    if (!normalizedSymbol || !enabled) return;
    const data = await marketDataService.fetchOrderBook(normalizedSymbol);
    if (data) {
      setOrderBook(data);
    }
  }, [normalizedSymbol, enabled]);

  useEffect(() => {
    if (!normalizedSymbol || !enabled) {
      setOrderBook(null);
      return;
    }

    adaptiveNepseClient.subscribeSymbols([normalizedSymbol]);
    let cancelled = false;
    setIsLoading(true);

    const cachedPushed = marketDataService.getOrderBooksMap()[normalizedSymbol];
    if (cachedPushed) {
      setOrderBook(cachedPushed);
      setIsLoading(false);
    }

    marketDataService.fetchOrderBook(normalizedSymbol).then((data) => {
      if (!cancelled && data) {
        setOrderBook(data);
        setIsLoading(false);
      } else if (!cancelled) {
        setIsLoading(false);
      }
    });

    const unsub = marketDataService.subscribe(() => {
      const pushed = marketDataService.getOrderBooksMap()[normalizedSymbol];
      if (!cancelled && pushed) {
        setOrderBook(pushed);
      }
    });

    return () => {
      cancelled = true;
      unsub();
      adaptiveNepseClient.unsubscribeSymbols([normalizedSymbol]);
    };
  }, [normalizedSymbol, enabled]);

  return { orderBook, isLoading, refresh };
}

export function useStreamTelemetry() {
  const [, setTick] = useState(0);
  useEffect(() => marketDataService.subscribe(() => setTick((t) => t + 1)), []);
  return marketDataService.getStreamTelemetry();
}

export function useLiveChartPulse(intervalMs = 10_000) {
  const clampedMs = Math.min(15_000, Math.max(5_000, intervalMs));
  const [pulseState, setPulseState] = useState(() => {
    const snap = marketDataService.getActiveSnapshot();
    return {
      pulseSeq: 0,
      pulsedStocks: snap.stocks,
      pulsedMarketSummary: snap.marketSummary,
      pulsedSubIndices: marketDataService.getSubIndices(),
      lastPulseAt: marketDataService.getStreamTelemetry().lastUpdated
    };
  });

  const latestSnapRef = useRef(marketDataService.getActiveSnapshot());
  const latestSubRef = useRef(marketDataService.getSubIndices());

  useEffect(() => {
    const unsub = marketDataService.subscribe(() => {
      const snap = marketDataService.getActiveSnapshot();
      latestSnapRef.current = snap;
      latestSubRef.current = marketDataService.getSubIndices();

      setPulseState((prev) => {
        if (prev.pulsedStocks.length === 0 && snap.stocks.length > 0) {
          return {
            pulseSeq: prev.pulseSeq + 1,
            pulsedStocks: snap.stocks,
            pulsedMarketSummary: snap.marketSummary,
            pulsedSubIndices: latestSubRef.current,
            lastPulseAt: marketDataService.getStreamTelemetry().lastUpdated
          };
        }
        return prev;
      });
    });

    const timer = setInterval(() => {
      const snap = latestSnapRef.current;
      setPulseState((prev) => ({
        pulseSeq: prev.pulseSeq + 1,
        pulsedStocks: snap.stocks,
        pulsedMarketSummary: snap.marketSummary,
        pulsedSubIndices: latestSubRef.current,
        lastPulseAt: marketDataService.getStreamTelemetry().lastUpdated || new Date().toISOString()
      }));
    }, clampedMs);

    return () => {
      unsub();
      clearInterval(timer);
    };
  }, [clampedMs]);

  return pulseState;
}

export function useStockDetail(symbol: string | null, live = false) {
  const [detail, setDetail] = useState<RealStockDetailPayload | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (!symbol) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setIsLoading(true);
    marketDataService.fetchStockDetail(symbol, live).then((res) => {
      if (!cancelled) {
        setDetail(res);
        setIsLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [symbol, live]);

  return { detail, isLoading };
}

export function useNepseIndexHistory() {
  const [, setTick] = useState(0);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    const unsub = marketDataService.subscribe(() => setTick((t) => t + 1));
    const current = marketDataService.getIndexHistorySnapshot();
    if (current.seriesAllTime.length === 0) {
      setIsLoading(true);
      marketDataService.loadIndexHistory().finally(() => setIsLoading(false));
    }
    return unsub;
  }, []);

  return {
    ...marketDataService.getIndexHistorySnapshot(),
    isLoading
  };
}

export function useNepseDailyBenchmark(days = 400) {
  const [, setTick] = useState(0);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    const unsub = marketDataService.subscribe(() => setTick((t) => t + 1));
    const current = marketDataService.getNepseDailyBenchmarkSnapshot();
    if (current.series.length === 0) {
      setIsLoading(true);
      marketDataService.loadNepseDailyBenchmark(days).finally(() => setIsLoading(false));
    }
    return unsub;
  }, [days]);

  return {
    ...marketDataService.getNepseDailyBenchmarkSnapshot(),
    isLoading
  };
}
