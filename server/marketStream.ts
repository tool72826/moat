import type { Express, Request, Response } from 'express';
import type { Server as HttpServer, IncomingMessage } from 'http';
import type { Duplex } from 'stream';
import { WebSocketServer, WebSocket, type RawData } from 'ws';
import type {
  ClientSubscribeCommand,
  FloorSheetEntry,
  MarketClosedMessage,
  MarketDeltaMessage,
  MarketHeartbeatMessage,
  MarketSnapshotMessage,
  NepseStreamSchedule,
  OrderBookLevel,
  OrderBookSnapshot,
  StreamMarketSummary,
  StreamQuoteItem,
  StreamSubIndex
} from '../types/marketStream.ts';
import type { NepseStock, OrderBookPayload, SubIndexItem } from '../src/data/nepseData.ts';
import type { NepseFloorSheetTrade } from '../src/data/floorsheetData.ts';
import {
  nepseLiveClient,
  type OfficialDepthRow,
  type OfficialFloorsheetRecord,
  type OfficialIndexEntry,
  type OfficialLiveQuote
} from './services/nepseLiveClient.ts';
import { nepseRealDataService } from './services/nepseRealDataService.ts';

const ACTIVE_PULSE_MS = 3_000;
const OFF_HOURS_SLEEP_MS = 300_000; // 5 minutes
const SSE_HEARTBEAT_INTERVAL_MS = 20_000;
const MAX_ACTIVE_ORDERBOOK_SYMBOLS = 6;
const DEFAULT_DEPTH_SYMBOLS = ['NABIL', 'NICA', 'GBIME', 'SHIVM', 'UPPER', 'HIDCL'];

function toNum(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Resolves exact Nepal Standard Time (Asia/Kathmandu, UTC+5:45) calendar & session boundaries.
 * Official NEPSE trading window enforced: Monday–Friday, 11:00–15:05 NPT (worker active window),
 * Saturday & Sunday strictly CLOSED.
 */
export function getNptSessionSchedule(now: Date = new Date()): NepseStreamSchedule {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kathmandu',
    weekday: 'long',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  }).formatToParts(now);

  const lookup: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      lookup[part.type] = part.value;
    }
  }

  const nptDayName = lookup.weekday || 'Unknown';
  const year = lookup.year || '1970';
  const month = lookup.month || '01';
  const day = lookup.day || '01';
  const rawHour = Number(lookup.hour || '0');
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(lookup.minute || '0');
  const second = Number(lookup.second || '0');

  const nptDate = `${year}-${month}-${day}`;
  const nptTime = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')} NPT`;

  const isTradingDay =
    nptDayName === 'Monday' ||
    nptDayName === 'Tuesday' ||
    nptDayName === 'Wednesday' ||
    nptDayName === 'Thursday' ||
    nptDayName === 'Friday';

  const minutesSinceMidnight = hour * 60 + minute;
  const isWithinTradingHours =
    isTradingDay && minutesSinceMidnight >= 11 * 60 && minutesSinceMidnight < 15 * 60 + 5;

  let statusNote = 'Continuous Session Open (Mon–Fri 11:00–15:00 NPT)';
  if (!isTradingDay) {
    statusNote = `Exchange Closed (${nptDayName} · Sat & Sun Closed)`;
  } else if (minutesSinceMidnight < 11 * 60) {
    statusNote =
      minutesSinceMidnight >= 10 * 60 + 30
        ? 'Pre-Open Session (10:30–10:45 NPT)'
        : 'Pre-Market (Opens 11:00 NPT)';
  } else if (minutesSinceMidnight >= 15 * 60 + 5) {
    statusNote = 'Post-Close / Daily Settlement (Closed 15:00 NPT)';
  } else if (minutesSinceMidnight >= 15 * 60) {
    statusNote = 'Closing Settlement Window (15:00–15:05 NPT)';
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

function mapQuoteToStreamItem(s: NepseStock): StreamQuoteItem {
  return {
    symbol: s.symbol,
    name: s.name,
    sector: s.sector,
    assetClass: s.assetClass,
    ltp: s.ltp,
    change: s.change,
    changePercent: s.changePercent,
    high: s.high,
    low: s.low,
    open: s.open,
    previousClose: s.previousClose,
    volume: s.volume,
    turnover: s.turnover,
    marketCapCrores: s.marketCapCrores,
    peRatio: s.peRatio,
    eps: s.eps,
    bookValue: s.bookValue,
    dividendYield: s.dividendYield,
    high52w: s.high52w,
    low52w: s.low52w
  };
}

function mapSubIndexToStream(idx: SubIndexItem): StreamSubIndex {
  return {
    id: idx.id,
    name: idx.name,
    sectorKey: idx.sectorKey,
    currentValue: idx.currentValue,
    change: idx.change,
    perChange: idx.perChange,
    high: idx.high,
    low: idx.low,
    previousClose: idx.previousClose
  };
}

function mapTradeToFloorSheetEntry(t: NepseFloorSheetTrade): FloorSheetEntry {
  return {
    contractId: t.tradeId,
    time: t.time,
    symbol: t.symbol,
    buyerBroker: t.buyerBroker,
    sellerBroker: t.sellerBroker,
    quantity: t.quantity,
    rate: t.rate,
    amount: t.amount
  };
}

function enrichOrderBookSnapshot(ob: OrderBookPayload): OrderBookSnapshot {
  const bestBid = ob.buys[0]?.price || 0;
  const bestAsk = ob.sells[0]?.price || 0;
  const spread = bestAsk > 0 && bestBid > 0 ? Math.round((bestAsk - bestBid) * 100) / 100 : 0;
  const spreadPercent = bestBid > 0 && spread > 0 ? Math.round((spread / bestBid) * 10000) / 100 : 0;
  const depthVol = ob.totalBuyQty + ob.totalSellQty;
  const buyImbalancePercent = depthVol > 0 ? Math.round((ob.totalBuyQty / depthVol) * 1000) / 10 : 50;

  return {
    symbol: ob.symbol,
    securityId: ob.securityId,
    marketStatus: ob.marketStatus,
    scheduleNote: ob.scheduleNote,
    lastUpdated: ob.lastUpdated,
    totalBuyQty: ob.totalBuyQty,
    totalSellQty: ob.totalSellQty,
    ltp: ob.ltp,
    prevClose: ob.prevClose,
    open: ob.open,
    high: ob.high,
    low: ob.low,
    volume: ob.volume,
    turnover: ob.turnover,
    totalTrades: ob.totalTrades,
    high52w: ob.high52w,
    low52w: ob.low52w,
    buys: ob.buys,
    sells: ob.sells,
    spread,
    spreadPercent,
    buyImbalancePercent,
    source: ob.source,
    isLiveDepth: ob.isLiveDepth
  };
}

function serializeOrderBookSignature(ob: OrderBookSnapshot): string {
  const buysKey = ob.buys.map((l) => `${l.price}:${l.quantity}:${l.orders}`).join('|');
  const sellsKey = ob.sells.map((l) => `${l.price}:${l.quantity}:${l.orders}`).join('|');
  return `${ob.ltp}|${ob.volume}|${ob.totalTrades}|${ob.totalBuyQty}|${ob.totalSellQty}|${ob.marketStatus}|${buysKey}|${sellsKey}`;
}

function serializeStockSignature(q: StreamQuoteItem): string {
  return `${q.ltp}|${q.changePercent}|${q.volume}|${q.turnover}|${q.high}|${q.low}`;
}

function serializeSummarySignature(s: StreamMarketSummary): string {
  return `${s.nepseIndex}|${s.nepseChange}|${s.nepseChangePercent}|${s.turnoverArba}|${s.totalTransactions}|${s.marketStatus}`;
}

function isClientSubscribeCommand(value: unknown): value is ClientSubscribeCommand {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  const action = record.action;
  if (action !== 'SUBSCRIBE' && action !== 'UNSUBSCRIBE') return false;
  return Array.isArray(record.symbols) && record.symbols.every((item) => typeof item === 'string');
}

class NepseMarketStreamService {
  private wss: WebSocketServer | null = null;
  private sseClients: Set<Response> = new Set();
  private wsSubscriptions: Map<WebSocket, Set<string>> = new Map();

  private workerTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private isWorkerRunning = false;
  private isCycleActive = false;

  private seq = 0;
  private wasLiveSession = false;
  private lastDeltaOrHeartbeatMs = 0;

  private seenContractIds: Set<number> = new Set();
  private lastStockSignatures: Map<string, string> = new Map();
  private lastOrderBookSignatures: Map<string, string> = new Map();
  private lastSummarySignature = '';
  private lastSubIndicesSignature = '';
  private securityListWarmed = false;

  public attachToServer(app: Express, httpServer: HttpServer): void {
    if (!this.wss) {
      this.wss = new WebSocketServer({ noServer: true });
      this.wss.on('connection', (socket: WebSocket) => {
        this.handleWsConnection(socket);
      });

      httpServer.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
        const rawUrl = request.url || '/';
        const pathname = rawUrl.split('?')[0];
        if (pathname !== '/ws/market') {
          // Leave other WebSocket paths (e.g. Vite) untouched
          return;
        }
        if (!this.wss) return;
        this.wss.handleUpgrade(request, socket, head, (ws: WebSocket) => {
          this.wss?.emit('connection', ws, request);
        });
      });
    }

    const handleSseRequest = (req: Request, res: Response) => {
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders();

      // Strictly read cached memory snapshot — client connection NEVER triggers upstream fetches
      const snapshot = this.getSnapshotPayload();
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(snapshot)}\n\n`);
      }

      this.sseClients.add(res);
      req.on('close', () => {
        this.sseClients.delete(res);
      });
    };

    app.get('/api/market/stream', handleSseRequest);
    app.get('/api/market/live-stream', handleSseRequest);
  }

  public startWorker(): void {
    if (this.isWorkerRunning) return;
    this.isWorkerRunning = true;

    this.heartbeatTimer = setInterval(() => {
      if (this.sseClients.size === 0 && (!this.wss || this.wss.clients.size === 0)) return;
      if (Date.now() - this.lastDeltaOrHeartbeatMs < SSE_HEARTBEAT_INTERVAL_MS - 1000) return;
      const schedule = getNptSessionSchedule();
      const status = nepseRealDataService.getStatus();
      const heartbeat: MarketHeartbeatMessage = {
        type: 'HEARTBEAT',
        seq: ++this.seq,
        ts: new Date().toISOString(),
        isLiveSession: status.isLiveSession || schedule.isWithinTradingHours,
        schedule
      };
      this.broadcastJson(heartbeat);
      this.lastDeltaOrHeartbeatMs = Date.now();
    }, SSE_HEARTBEAT_INTERVAL_MS);

    this.scheduleNextCycle(1500);
  }

  public stopWorker(): void {
    this.isWorkerRunning = false;
    if (this.workerTimer) {
      clearTimeout(this.workerTimer);
      this.workerTimer = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.wss) {
      for (const client of this.wss.clients) {
        if (client.readyState === WebSocket.OPEN) {
          client.close(1001, 'Server shutting down');
        }
      }
      this.wss.close();
      this.wss = null;
    }
    for (const res of this.sseClients) {
      if (!res.writableEnded) {
        res.end();
      }
    }
    this.sseClients.clear();
  }

  public getSnapshotPayload(): MarketSnapshotMessage {
    const schedule = getNptSessionSchedule();
    const status = nepseRealDataService.getStatus();
    const broadcast = nepseRealDataService.getLatestBroadcastPayload();
    const fsState = nepseRealDataService.getActiveFloorsheetState();
    const rawBooks = nepseRealDataService.getCachedOrderBooksRecord();

    const orderBooks: Record<string, OrderBookSnapshot> = {};
    for (const [sym, ob] of Object.entries(rawBooks)) {
      orderBooks[sym] = enrichOrderBookSnapshot(ob);
    }

    const stocks = (broadcast?.stocks || nepseRealDataService.getActiveStocksSnapshot()).map(mapQuoteToStreamItem);
    const subIndices = (broadcast?.subIndices || nepseRealDataService.getCachedSubIndices()).map(mapSubIndexToStream);
    const floorsheet = fsState.trades.slice(0, 500).map(mapTradeToFloorSheetEntry);

    const summaryRaw = broadcast?.marketSummary;
    const marketSummary: StreamMarketSummary = summaryRaw
      ? {
          nepseIndex: summaryRaw.nepseIndex,
          nepseChange: summaryRaw.nepseChange,
          nepseChangePercent: summaryRaw.nepseChangePercent,
          sensitiveIndex: summaryRaw.sensitiveIndex,
          sensitiveChange: summaryRaw.sensitiveChange,
          sensitiveChangePercent: summaryRaw.sensitiveChangePercent,
          floatIndex: summaryRaw.floatIndex,
          floatChange: summaryRaw.floatChange,
          floatChangePercent: summaryRaw.floatChangePercent,
          turnoverArba: summaryRaw.turnoverArba,
          totalSharesTraded: summaryRaw.totalSharesTraded,
          totalTransactions: summaryRaw.totalTransactions,
          marketStatus: status.isLiveSession ? 'OPEN' : summaryRaw.marketStatus,
          lastUpdated: summaryRaw.lastUpdated
        }
      : {
          nepseIndex: 0,
          nepseChange: 0,
          nepseChangePercent: 0,
          sensitiveIndex: 0,
          sensitiveChange: 0,
          sensitiveChangePercent: 0,
          turnoverArba: 0,
          totalSharesTraded: 0,
          totalTransactions: 0,
          marketStatus: status.isLiveSession ? 'OPEN' : 'CLOSED',
          lastUpdated: schedule.nptTime
        };

    return {
      type: 'SNAPSHOT',
      seq: this.seq,
      ts: new Date().toISOString(),
      activeDate: broadcast?.activeDate || fsState.date || schedule.nptDate,
      isLiveSession: status.isLiveSession,
      brokersMaskedIntraday: fsState.brokersMaskedIntraday,
      schedule,
      marketSummary,
      floorsheet,
      totalTradesInSession: fsState.trades.length,
      orderBooks,
      stocks,
      subIndices
    };
  }

  private handleWsConnection(ws: WebSocket): void {
    this.wsSubscriptions.set(ws, new Set());

    // Strictly emit cached SNAPSHOT from memory; never call upstream NEPSE endpoints on connect
    const snapshot = this.getSnapshotPayload();
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(snapshot));
    }

    ws.on('message', (data: RawData) => {
      try {
        const text = typeof data === 'string' ? data : data.toString('utf8');
        const parsed: unknown = JSON.parse(text);
        if (!isClientSubscribeCommand(parsed)) return;

        const clientSet = this.wsSubscriptions.get(ws) || new Set<string>();
        for (const rawSym of parsed.symbols) {
          const sym = rawSym.trim().toUpperCase();
          if (!sym) continue;
          if (parsed.action === 'SUBSCRIBE') {
            clientSet.add(sym);
          } else {
            clientSet.delete(sym);
          }
        }
        this.wsSubscriptions.set(ws, clientSet);
      } catch {
        // ignore malformed control frame
      }
    });

    ws.on('close', () => {
      this.wsSubscriptions.delete(ws);
    });

    ws.on('error', () => {
      this.wsSubscriptions.delete(ws);
    });
  }

  private getPrioritizedDepthSymbols(): string[] {
    const requested = new Set<string>();
    for (const set of this.wsSubscriptions.values()) {
      for (const sym of set) {
        requested.add(sym);
      }
    }

    const combined = Array.from(requested);
    if (combined.length < MAX_ACTIVE_ORDERBOOK_SYMBOLS) {
      const topLeaders = nepseRealDataService
        .getActiveStocksSnapshot()
        .slice(0, MAX_ACTIVE_ORDERBOOK_SYMBOLS)
        .map((s) => s.symbol);
      for (const sym of [...topLeaders, ...DEFAULT_DEPTH_SYMBOLS]) {
        if (!combined.includes(sym)) combined.push(sym);
        if (combined.length >= MAX_ACTIVE_ORDERBOOK_SYMBOLS) break;
      }
    }
    return combined.slice(0, MAX_ACTIVE_ORDERBOOK_SYMBOLS);
  }

  private scheduleNextCycle(delayMs: number): void {
    if (!this.isWorkerRunning) return;
    if (this.workerTimer) clearTimeout(this.workerTimer);
    this.workerTimer = setTimeout(() => {
      void this.runWorkerCycle();
    }, delayMs);
  }

  private async runWorkerCycle(): Promise<void> {
    if (!this.isWorkerRunning) return;
    if (this.isCycleActive) {
      this.scheduleNextCycle(ACTIVE_PULSE_MS);
      return;
    }

    this.isCycleActive = true;
    const schedule = getNptSessionSchedule();

    try {
      await nepseRealDataService.ensureInitialized();

      // Outside NEPSE trading window (Mon-Fri 11:00-15:05 NPT), check status only when not backed off
      let officialOpen: { isOpen: string; asOf: string; id: number } | null = null;
      if (schedule.isWithinTradingHours || this.wasLiveSession) {
        officialOpen = await nepseLiveClient.getMarketOpenStatus();
      } else {
        // Off-hours light check at 5-min cadence to catch special extended sessions without hammering
        officialOpen = await nepseLiveClient.getMarketOpenStatus();
      }

      const isOfficialOpen = officialOpen?.isOpen === 'OPEN';
      const isLiveNow = schedule.isWithinTradingHours || isOfficialOpen;

      if (!isLiveNow) {
        // Handle transition from Live Session -> Market Closed cleanly
        if (this.wasLiveSession) {
          this.handleMarketCloseTransition(schedule);
        } else {
          // Off-hours maintenance: reset seen contractId memory and sleep 300,000 ms (5 minutes)
          this.seenContractIds.clear();
          nepseRealDataService.clearTrackedContracts();
        }
        this.wasLiveSession = false;
        this.scheduleNextCycle(OFF_HOURS_SLEEP_MS);
        return;
      }

      this.wasLiveSession = true;

      if (!this.securityListWarmed) {
        this.securityListWarmed = true;
        // Prime securityId mapping silently on first live tick
        await nepseLiveClient.getCompanyList();
      }

      if (nepseLiveClient.isBackedOff()) {
        this.scheduleNextCycle(ACTIVE_PULSE_MS);
        return;
      }

      const activeDate = (officialOpen?.asOf && officialOpen.asOf.slice(0, 10)) || schedule.nptDate;
      const asOfRaw = officialOpen?.asOf || new Date().toISOString();

      // Single upstream server pulse every 3,000 ms
      const [liveQuotes, liveIndices, liveSubIndices, liveSummary, liveFloorsheetResp] = await Promise.all([
        nepseLiveClient.getLiveMarketQuotes(),
        nepseLiveClient.getNepseIndices(),
        nepseLiveClient.getSubIndices(),
        nepseLiveClient.getMarketSummary(),
        nepseLiveClient.getLiveFloorsheet(0, 200)
      ]);

      // Fetch Top-5 order books strictly for prioritized/subscribed symbols inside this single worker loop
      const depthSymbols = this.getPrioritizedDepthSymbols();
      const updatedOrderBooksRaw: Record<string, OrderBookPayload> = {};
      const depthResults = await Promise.all(
        depthSymbols.map(async (sym) => {
          const secId = nepseRealDataService.getSecurityIdForSymbol(sym);
          if (!secId) return null;
          const [depthRes, secRes] = await Promise.all([
            nepseLiveClient.getMarketDepth(secId),
            nepseLiveClient.getSecurityDetail(secId)
          ]);
          return { sym, secId, depthRes, secRes };
        })
      );

      for (const item of depthResults) {
        if (!item) continue;
        const { sym, secId, depthRes, secRes } = item;
        if (!depthRes && !secRes) continue;
        const built = this.buildOrderBookPayload(sym, secId, depthRes, secRes, schedule, isLiveNow, asOfRaw);
        updatedOrderBooksRaw[sym] = built;
      }

      const liveQuotesArr: OfficialLiveQuote[] | null = liveQuotes;
      const liveIndicesArr: OfficialIndexEntry[] | null = liveIndices;
      const liveSubIndicesArr: OfficialIndexEntry[] | null = liveSubIndices;
      const liveSummaryArr: Array<{ detail: string; value: number }> | null = liveSummary;
      const liveFloorsheetTrades: OfficialFloorsheetRecord[] | null = liveFloorsheetResp?.trades || null;

      nepseRealDataService.ingestWorkerLiveTick({
        activeDate,
        asOfRaw,
        isLiveNow,
        apiConnected: officialOpen !== null || liveQuotesArr !== null || liveFloorsheetTrades !== null,
        liveQuotes: liveQuotesArr,
        liveIndices: liveIndicesArr,
        liveSubIndices: liveSubIndicesArr,
        liveSummary: liveSummaryArr,
        liveFloorsheet: liveFloorsheetTrades,
        updatedOrderBooks: updatedOrderBooksRaw
      });

      this.computeAndEmitDelta(activeDate, isLiveNow, schedule, updatedOrderBooksRaw);
      this.scheduleNextCycle(ACTIVE_PULSE_MS);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.warn('[MarketStream] Worker tick error:', message);
      this.scheduleNextCycle(schedule.isWithinTradingHours ? ACTIVE_PULSE_MS : OFF_HOURS_SLEEP_MS);
    } finally {
      this.isCycleActive = false;
    }
  }

  private buildOrderBookPayload(
    symbol: string,
    securityId: number,
    depthRes: { totalBuyQty: number; totalSellQty: number; marketDepth?: { buyMarketDepthList?: OfficialDepthRow[]; sellMarketDepthList?: OfficialDepthRow[] } } | null,
    secRes: { securityDailyTradeDto?: Record<string, unknown> } | null,
    schedule: NepseStreamSchedule,
    isLiveNow: boolean,
    asOfRaw: string
  ): OrderBookPayload {
    const snapStock = nepseRealDataService.getActiveStocksSnapshot().find((s) => s.symbol === symbol);

    const buys: OrderBookLevel[] = (depthRes?.marketDepth?.buyMarketDepthList || [])
      .filter((d) => toNum(d.orderBookOrderPrice, 0) > 0 && toNum(d.quantity, 0) > 0)
      .sort((a, b) => toNum(b.orderBookOrderPrice, 0) - toNum(a.orderBookOrderPrice, 0))
      .slice(0, 5)
      .map((d) => ({
        price: toNum(d.orderBookOrderPrice, 0),
        quantity: toNum(d.quantity, 0),
        orders: toNum(d.orderCount, 1)
      }));

    const sells: OrderBookLevel[] = (depthRes?.marketDepth?.sellMarketDepthList || [])
      .filter((d) => toNum(d.orderBookOrderPrice, 0) > 0 && toNum(d.quantity, 0) > 0)
      .sort((a, b) => toNum(a.orderBookOrderPrice, 0) - toNum(b.orderBookOrderPrice, 0))
      .slice(0, 5)
      .map((d) => ({
        price: toNum(d.orderBookOrderPrice, 0),
        quantity: toNum(d.quantity, 0),
        orders: toNum(d.orderCount, 1)
      }));

    const dto = secRes?.securityDailyTradeDto || {};
    return {
      symbol,
      securityId,
      marketStatus: isLiveNow ? 'OPEN' : 'CLOSED',
      scheduleNote: schedule.statusNote,
      lastUpdated: String(dto.lastUpdatedDateTime || asOfRaw || new Date().toISOString()),
      totalBuyQty: toNum(depthRes?.totalBuyQty, buys.reduce((acc, b) => acc + b.quantity, 0)),
      totalSellQty: toNum(depthRes?.totalSellQty, sells.reduce((acc, s) => acc + s.quantity, 0)),
      ltp: toNum(dto.lastTradedPrice, snapStock?.ltp || 0),
      prevClose: toNum(dto.previousClose, snapStock?.previousClose || 0),
      open: toNum(dto.openPrice, snapStock?.open || 0),
      high: toNum(dto.highPrice, snapStock?.high || 0),
      low: toNum(dto.lowPrice, snapStock?.low || 0),
      volume: toNum(dto.totalTradeQuantity, snapStock?.volume || 0),
      turnover: snapStock?.turnover || 0,
      totalTrades: toNum(dto.totalTrades, 0),
      high52w: toNum(dto.fiftyTwoWeekHigh, snapStock?.high52w || 0),
      low52w: toNum(dto.fiftyTwoWeekLow, snapStock?.low52w || 0),
      buys,
      sells,
      source: depthRes ? 'NEPSE Official Order Book (marketdepth)' : 'NEPSE Session Quote Cache',
      isLiveDepth: Boolean(depthRes && (buys.length > 0 || sells.length > 0))
    };
  }

  private computeAndEmitDelta(
    activeDate: string,
    isLiveNow: boolean,
    schedule: NepseStreamSchedule,
    updatedOrderBooksRaw: Record<string, OrderBookPayload>
  ): void {
    const fsState = nepseRealDataService.getActiveFloorsheetState();
    const addedTrades: FloorSheetEntry[] = [];
    for (const trade of fsState.trades) {
      if (!this.seenContractIds.has(trade.tradeId)) {
        this.seenContractIds.add(trade.tradeId);
        addedTrades.push(mapTradeToFloorSheetEntry(trade));
      }
    }

    const updatedOrderBooks: Record<string, OrderBookSnapshot> = {};
    for (const [sym, obRaw] of Object.entries(updatedOrderBooksRaw)) {
      const ob = enrichOrderBookSnapshot(obRaw);
      const sig = serializeOrderBookSignature(ob);
      if (this.lastOrderBookSignatures.get(sym) !== sig) {
        this.lastOrderBookSignatures.set(sym, sig);
        updatedOrderBooks[sym] = ob;
      }
    }

    const updatedStocks: StreamQuoteItem[] = [];
    for (const stock of nepseRealDataService.getActiveStocksSnapshot()) {
      const item = mapQuoteToStreamItem(stock);
      const sig = serializeStockSignature(item);
      if (this.lastStockSignatures.get(item.symbol) !== sig) {
        this.lastStockSignatures.set(item.symbol, sig);
        updatedStocks.push(item);
      }
    }

    const snapshot = this.getSnapshotPayload();
    const summarySig = serializeSummarySignature(snapshot.marketSummary);
    const summaryChanged = summarySig !== this.lastSummarySignature;
    if (summaryChanged) {
      this.lastSummarySignature = summarySig;
    }

    const subSig = snapshot.subIndices
      .map((s) => `${s.id}:${s.currentValue}:${s.perChange}`)
      .join('|');
    const subIndicesChanged = subSig !== this.lastSubIndicesSignature;
    if (subIndicesChanged) {
      this.lastSubIndicesSignature = subSig;
    }

    const hasChanges =
      addedTrades.length > 0 ||
      Object.keys(updatedOrderBooks).length > 0 ||
      updatedStocks.length > 0 ||
      summaryChanged ||
      subIndicesChanged;

    if (!hasChanges) {
      return;
    }

    const deltaMsg: MarketDeltaMessage = {
      type: 'DELTA',
      seq: ++this.seq,
      ts: new Date().toISOString(),
      activeDate,
      isLiveSession: isLiveNow,
      brokersMaskedIntraday: fsState.brokersMaskedIntraday,
      schedule,
      marketSummary: summaryChanged ? snapshot.marketSummary : undefined,
      addedTrades: addedTrades.sort((a, b) => b.contractId - a.contractId).slice(0, 300),
      totalTradesInSession: fsState.trades.length,
      updatedOrderBooks,
      updatedStocks,
      subIndices: subIndicesChanged ? snapshot.subIndices : undefined
    };

    this.broadcastJson(deltaMsg);
    this.lastDeltaOrHeartbeatMs = Date.now();
  }

  private handleMarketCloseTransition(schedule: NepseStreamSchedule): void {
    const closedMsg: MarketClosedMessage = {
      type: 'MARKET_CLOSED',
      seq: ++this.seq,
      ts: new Date().toISOString(),
      reason: 'Market Closed',
      schedule
    };

    this.broadcastJson(closedMsg);

    // Clear seen contractIds on close and close live WS connections with code 1000
    this.seenContractIds.clear();
    nepseRealDataService.clearTrackedContracts();

    if (this.wss) {
      for (const client of this.wss.clients) {
        if (client.readyState === WebSocket.OPEN) {
          client.close(1000, 'Market Closed');
        }
      }
    }
  }

  private broadcastJson(payload: MarketDeltaMessage | MarketClosedMessage | MarketHeartbeatMessage): void {
    const serialized = JSON.stringify(payload);

    if (this.wss) {
      for (const client of this.wss.clients) {
        if (client.readyState === WebSocket.OPEN) {
          client.send(serialized);
        }
      }
    }

    const sseLine = `data: ${serialized}\n\n`;
    for (const res of this.sseClients) {
      if (!res.writableEnded) {
        res.write(sseLine);
      }
    }
  }
}

export const marketStreamService = new NepseMarketStreamService();
