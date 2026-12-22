import { useState, useEffect, useCallback, useRef } from 'react';
import type {
  ClientSubscribeCommand,
  FloorSheetEntry,
  MarketDelta,
  MarketSnapshotMessage,
  NepseStreamSchedule,
  OrderBookSnapshot,
  StreamConnectionStatus,
  StreamMarketSummary,
  StreamQuoteItem,
  StreamSubIndex,
  TransportMode
} from '../types/marketStream';

const INACTIVITY_CUTOFF_MS = 30_000;
const IDLE_POLL_INTERVAL_MS = 60_000;
const MAX_STORED_FLOORSHEET_ROWS = 3_000;

export interface AdaptiveStreamState {
  status: StreamConnectionStatus;
  mode: TransportMode;
  lastUpdated: string | null;
  activeDate: string;
  isLiveSession: boolean;
  brokersMaskedIntraday: boolean;
  schedule: NepseStreamSchedule | null;
  marketSummary: StreamMarketSummary | null;
  floorsheet: FloorSheetEntry[];
  totalTradesInSession: number;
  orderBooks: Record<string, OrderBookSnapshot>;
  stocks: StreamQuoteItem[];
  subIndices: StreamSubIndex[];
}

type StreamListener = (state: AdaptiveStreamState) => void;

function isMarketDeltaPayload(value: unknown): value is MarketDelta {
  if (typeof value !== 'object' || value === null) return false;
  const rec = value as Record<string, unknown>;
  return (
    rec.type === 'SNAPSHOT' ||
    rec.type === 'DELTA' ||
    rec.type === 'MARKET_CLOSED' ||
    rec.type === 'HEARTBEAT'
  );
}

function clampPulseMs(ms?: number): number {
  if (!ms || !Number.isFinite(ms)) return 10_000;
  return Math.min(15_000, Math.max(5_000, Math.round(ms)));
}

export class AdaptiveNepseClient {
  private ws: WebSocket | null = null;
  private eventSource: EventSource | null = null;
  private idlePollTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private inactivityTimer: ReturnType<typeof setTimeout> | null = null;

  private isStarted = false;
  private isDestroyed = false;
  private isIdleByInactivity = false;
  private isMarketClosedDowngraded = false;
  private wsFailedThisAttempt = false;
  private seenContractIds: Set<number> = new Set();
  private symbolRefCounts: Map<string, number> = new Map();
  private listeners: Set<StreamListener> = new Set();

  private state: AdaptiveStreamState = {
    status: 'CONNECTING',
    mode: 'WS',
    lastUpdated: null,
    activeDate: '',
    isLiveSession: false,
    brokersMaskedIntraday: false,
    schedule: null,
    marketSummary: null,
    floorsheet: [],
    totalTradesInSession: 0,
    orderBooks: {},
    stocks: [],
    subIndices: []
  };

  private readonly handleVisibilityChange = (): void => {
    if (typeof document === 'undefined' || this.isDestroyed) return;

    if (document.hidden) {
      if (this.inactivityTimer) clearTimeout(this.inactivityTimer);
      this.inactivityTimer = setTimeout(() => {
        if (this.isDestroyed || !document.hidden) return;
        this.isIdleByInactivity = true;
        this.downgradeToIdlePoll('DEGRADED_IDLE');
      }, INACTIVITY_CUTOFF_MS);
      return;
    }

    // Tab became visible again
    if (this.inactivityTimer) {
      clearTimeout(this.inactivityTimer);
      this.inactivityTimer = null;
    }

    if (this.isIdleByInactivity) {
      this.isIdleByInactivity = false;
      if (!this.isMarketClosedDowngraded) {
        this.stopIdlePolling();
        this.connectPrimaryWebSocket();
      } else {
        void this.fetchHttpSnapshot();
      }
    }
  };

  public start(): void {
    if (this.isStarted || typeof window === 'undefined') return;
    this.isStarted = true;
    this.isDestroyed = false;

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
    }

    this.connectPrimaryWebSocket();
  }

  public destroy(): void {
    this.isDestroyed = true;
    this.isStarted = false;

    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    }
    this.clearTimers();
    this.closeLiveTransports();
    this.listeners.clear();
  }

  public getState(): AdaptiveStreamState {
    return this.state;
  }

  public subscribe(listener: StreamListener): () => void {
    if (!this.isStarted) {
      this.start();
    }
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public subscribeSymbols(symbols: string[]): void {
    const newlyAdded: string[] = [];
    for (const raw of symbols) {
      const sym = raw.trim().toUpperCase();
      if (!sym) continue;
      const prev = this.symbolRefCounts.get(sym) || 0;
      this.symbolRefCounts.set(sym, prev + 1);
      if (prev === 0) newlyAdded.push(sym);
    }

    if (newlyAdded.length > 0) {
      this.sendSubscribeCommand('SUBSCRIBE', newlyAdded);
    }
  }

  public unsubscribeSymbols(symbols: string[]): void {
    const removed: string[] = [];
    for (const raw of symbols) {
      const sym = raw.trim().toUpperCase();
      if (!sym) continue;
      const prev = this.symbolRefCounts.get(sym) || 0;
      if (prev <= 1) {
        this.symbolRefCounts.delete(sym);
        if (prev === 1) removed.push(sym);
      } else {
        this.symbolRefCounts.set(sym, prev - 1);
      }
    }

    if (removed.length > 0) {
      this.sendSubscribeCommand('UNSUBSCRIBE', removed);
    }
  }

  public async refreshSnapshotNow(): Promise<void> {
    await this.fetchHttpSnapshot();
  }

  private sendSubscribeCommand(action: ClientSubscribeCommand['action'], symbols: string[]): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || symbols.length === 0) return;
    const cmd: ClientSubscribeCommand = { action, symbols };
    this.ws.send(JSON.stringify(cmd));
  }

  private getSubscribedSymbolList(): string[] {
    return Array.from(this.symbolRefCounts.keys());
  }

  private clearTimers(): void {
    if (this.inactivityTimer) {
      clearTimeout(this.inactivityTimer);
      this.inactivityTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.stopIdlePolling();
  }

  private stopIdlePolling(): void {
    if (this.idlePollTimer) {
      clearInterval(this.idlePollTimer);
      this.idlePollTimer = null;
    }
  }

  private closeLiveTransports(): void {
    if (this.ws) {
      this.ws.onopen = null;
      this.ws.onmessage = null;
      this.ws.onerror = null;
      this.ws.onclose = null;
      if (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) {
        this.ws.close();
      }
      this.ws = null;
    }
    if (this.eventSource) {
      this.eventSource.onopen = null;
      this.eventSource.onmessage = null;
      this.eventSource.onerror = null;
      this.eventSource.close();
      this.eventSource = null;
    }
  }

  private connectPrimaryWebSocket(): void {
    if (this.isDestroyed || typeof window === 'undefined') return;
    if (this.isIdleByInactivity) return;

    this.closeLiveTransports();
    this.stopIdlePolling();
    this.wsFailedThisAttempt = false;

    if (typeof WebSocket === 'undefined') {
      this.connectSseFallback();
      return;
    }

    const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${wsProtocol}//${window.location.host}/ws/market`;

    this.updateState({
      mode: 'WS',
      status: 'CONNECTING'
    });

    try {
      const socket = new WebSocket(wsUrl);
      this.ws = socket;

      socket.onopen = () => {
        if (this.ws !== socket || this.isDestroyed) return;
        this.wsFailedThisAttempt = false;
        this.isMarketClosedDowngraded = false;
        this.updateState({
          mode: 'WS',
          status: 'LIVE'
        });

        const existingSubs = this.getSubscribedSymbolList();
        if (existingSubs.length > 0) {
          this.sendSubscribeCommand('SUBSCRIBE', existingSubs);
        }
      };

      socket.onmessage = (event: MessageEvent<string>) => {
        if (this.ws !== socket || this.isDestroyed) return;
        this.handleRawPayload(event.data);
      };

      socket.onerror = () => {
        if (this.ws !== socket || this.isDestroyed) return;
        this.wsFailedThisAttempt = true;
      };

      socket.onclose = (event: CloseEvent) => {
        if (this.ws !== socket) return;
        this.ws = null;
        if (this.isDestroyed || this.isIdleByInactivity) return;

        // Market Close Downgrade on WS close code 1000 ("Market Closed")
        if (event.code === 1000) {
          this.handleMarketClosedSignal();
          return;
        }

        // If WS failed before handshake / transport blocked, automatically fall back to SSE
        if (this.wsFailedThisAttempt || event.code === 1006) {
          this.connectSseFallback();
          return;
        }

        // Jittered reconnect between 1,000 ms and 5,000 ms while tab is visible
        this.scheduleJitteredReconnect(() => this.connectPrimaryWebSocket());
      };
    } catch {
      this.connectSseFallback();
    }
  }

  private connectSseFallback(): void {
    if (this.isDestroyed || typeof window === 'undefined') return;
    if (this.isIdleByInactivity) return;

    this.closeLiveTransports();
    this.stopIdlePolling();

    if (typeof EventSource === 'undefined') {
      this.downgradeToIdlePoll('DISCONNECTED');
      return;
    }

    this.updateState({
      mode: 'SSE',
      status: 'CONNECTING'
    });

    try {
      const es = new EventSource('/api/market/stream');
      this.eventSource = es;

      es.onopen = () => {
        if (this.eventSource !== es || this.isDestroyed) return;
        this.isMarketClosedDowngraded = false;
        this.updateState({
          mode: 'SSE',
          status: 'LIVE'
        });
      };

      es.onmessage = (event: MessageEvent<string>) => {
        if (this.eventSource !== es || this.isDestroyed) return;
        this.handleRawPayload(event.data);
      };

      es.onerror = () => {
        if (this.eventSource !== es) return;
        es.close();
        this.eventSource = null;
        if (this.isDestroyed || this.isIdleByInactivity || this.isMarketClosedDowngraded) return;

        this.updateState({ status: 'DISCONNECTED' });
        // Jittered reconnect 1000..5000 ms (retry primary WS first, SSE fallback if blocked)
        this.scheduleJitteredReconnect(() => this.connectPrimaryWebSocket());
      };
    } catch {
      this.downgradeToIdlePoll('DISCONNECTED');
    }
  }

  private scheduleJitteredReconnect(fn: () => void): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (typeof document !== 'undefined' && document.hidden) return;
    const jitterMs = 1000 + Math.random() * 4000;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.isDestroyed && !this.isIdleByInactivity && !this.isMarketClosedDowngraded) {
        fn();
      }
    }, jitterMs);
  }

  private downgradeToIdlePoll(targetStatus: StreamConnectionStatus): void {
    this.closeLiveTransports();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    this.updateState({
      mode: 'IDLE_POLL',
      status: targetStatus
    });

    void this.fetchHttpSnapshot();

    if (!this.idlePollTimer) {
      this.idlePollTimer = setInterval(() => {
        if (this.isDestroyed) return;
        void this.fetchHttpSnapshot();
      }, IDLE_POLL_INTERVAL_MS);
    }
  }

  private handleMarketClosedSignal(): void {
    this.isMarketClosedDowngraded = true;
    this.downgradeToIdlePoll('MARKET_CLOSED');
  }

  private async fetchHttpSnapshot(): Promise<void> {
    if (typeof fetch === 'undefined' || this.isDestroyed) return;
    try {
      const res = await fetch('/api/market/snapshot');
      if (!res.ok) return;
      const json: unknown = await res.json();
      if (isMarketDeltaPayload(json) && json.type === 'SNAPSHOT') {
        this.applySnapshotMessage(json);

        // Automatically upgrade back to WS when next live session opens while tab is visible
        const nextSessionLive = json.isLiveSession || json.schedule.isWithinTradingHours;
        if (
          this.isMarketClosedDowngraded &&
          nextSessionLive &&
          !this.isIdleByInactivity &&
          (typeof document === 'undefined' || !document.hidden)
        ) {
          this.isMarketClosedDowngraded = false;
          this.connectPrimaryWebSocket();
        }
      }
    } catch {
      // ignore transient poll failures during idle hours
    }
  }

  private handleRawPayload(raw: string): void {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!isMarketDeltaPayload(parsed)) return;

      if (parsed.type === 'SNAPSHOT') {
        this.applySnapshotMessage(parsed);
        // When off-hours outside trading window, settle into low-power idle polling after initial hydration
        if (!parsed.isLiveSession && !parsed.schedule.isWithinTradingHours) {
          this.handleMarketClosedSignal();
        }
        return;
      }

      if (parsed.type === 'DELTA') {
        const mergedTrades = this.mergeFloorSheetTrades(parsed.addedTrades);
        const mergedStocks = this.mergeQuotes(this.state.stocks, parsed.updatedStocks);
        const mergedOrderBooks: Record<string, OrderBookSnapshot> = {
          ...this.state.orderBooks,
          ...parsed.updatedOrderBooks
        };

        this.updateState({
          status: parsed.isLiveSession ? 'LIVE' : this.state.status,
          lastUpdated: parsed.ts,
          activeDate: parsed.activeDate || this.state.activeDate,
          isLiveSession: parsed.isLiveSession,
          brokersMaskedIntraday: parsed.brokersMaskedIntraday,
          schedule: parsed.schedule,
          marketSummary: parsed.marketSummary || this.state.marketSummary,
          floorsheet: mergedTrades,
          totalTradesInSession: Math.max(parsed.totalTradesInSession, mergedTrades.length),
          orderBooks: mergedOrderBooks,
          stocks: mergedStocks,
          subIndices: parsed.subIndices || this.state.subIndices
        });
        return;
      }

      if (parsed.type === 'HEARTBEAT') {
        this.updateState({
          lastUpdated: parsed.ts,
          isLiveSession: parsed.isLiveSession,
          schedule: parsed.schedule
        });
        return;
      }

      if (parsed.type === 'MARKET_CLOSED') {
        this.updateState({
          lastUpdated: parsed.ts,
          isLiveSession: false,
          schedule: parsed.schedule
        });
        this.handleMarketClosedSignal();
      }
    } catch {
      // ignore malformed JSON frames
    }
  }

  private applySnapshotMessage(msg: MarketSnapshotMessage): void {
    this.seenContractIds.clear();
    const dedupedTrades: FloorSheetEntry[] = [];
    for (const row of msg.floorsheet) {
      if (!this.seenContractIds.has(row.contractId)) {
        this.seenContractIds.add(row.contractId);
        dedupedTrades.push(row);
      }
    }
    dedupedTrades.sort((a, b) => b.contractId - a.contractId);

    this.updateState({
      status: this.isIdleByInactivity
        ? 'DEGRADED_IDLE'
        : msg.isLiveSession
        ? 'LIVE'
        : 'MARKET_CLOSED',
      lastUpdated: msg.ts,
      activeDate: msg.activeDate,
      isLiveSession: msg.isLiveSession,
      brokersMaskedIntraday: msg.brokersMaskedIntraday,
      schedule: msg.schedule,
      marketSummary: msg.marketSummary,
      floorsheet: dedupedTrades.slice(0, MAX_STORED_FLOORSHEET_ROWS),
      totalTradesInSession: Math.max(msg.totalTradesInSession, dedupedTrades.length),
      orderBooks: msg.orderBooks,
      stocks: msg.stocks,
      subIndices: msg.subIndices
    });
  }

  private mergeFloorSheetTrades(addedTrades: FloorSheetEntry[]): FloorSheetEntry[] {
    if (addedTrades.length === 0) return this.state.floorsheet;

    const freshRows: FloorSheetEntry[] = [];
    for (const entry of addedTrades) {
      if (!this.seenContractIds.has(entry.contractId)) {
        this.seenContractIds.add(entry.contractId);
        freshRows.push(entry);
      }
    }

    if (freshRows.length === 0) {
      return this.state.floorsheet;
    }

    const merged = [...freshRows, ...this.state.floorsheet];
    merged.sort((a, b) => b.contractId - a.contractId);
    return merged.slice(0, MAX_STORED_FLOORSHEET_ROWS);
  }

  private mergeQuotes(existing: StreamQuoteItem[], updates: StreamQuoteItem[]): StreamQuoteItem[] {
    if (updates.length === 0) return existing;
    if (existing.length === 0) return updates;

    const bySymbol = new Map<string, StreamQuoteItem>();
    for (const item of existing) {
      bySymbol.set(item.symbol, item);
    }
    for (const upd of updates) {
      bySymbol.set(upd.symbol, upd);
    }
    return Array.from(bySymbol.values()).sort((a, b) => b.turnover - a.turnover);
  }

  private updateState(partial: Partial<AdaptiveStreamState>): void {
    this.state = {
      ...this.state,
      ...partial
    };
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }
}

export const adaptiveNepseClient = new AdaptiveNepseClient();

export interface UseAdaptiveNepseStreamOptions {
  pulseIntervalMs?: number;
  subscribeSymbols?: string[];
}

export interface UseAdaptiveNepseStreamResult extends AdaptiveStreamState {
  pulseSeq: number;
  pulsedStocks: StreamQuoteItem[];
  pulsedMarketSummary: StreamMarketSummary | null;
  pulsedSubIndices: StreamSubIndex[];
  subscribeSymbols: (symbols: string[]) => void;
  unsubscribeSymbols: (symbols: string[]) => void;
  refreshSnapshotNow: () => Promise<void>;
}

export function useAdaptiveNepseStream(
  options?: UseAdaptiveNepseStreamOptions
): UseAdaptiveNepseStreamResult {
  const [streamState, setStreamState] = useState<AdaptiveStreamState>(() =>
    adaptiveNepseClient.getState()
  );

  const pulseMs = clampPulseMs(options?.pulseIntervalMs);
  const [pulseSeq, setPulseSeq] = useState(0);
  const [pulsedSnapshot, setPulsedSnapshot] = useState<{
    stocks: StreamQuoteItem[];
    marketSummary: StreamMarketSummary | null;
    subIndices: StreamSubIndex[];
  }>(() => {
    const initial = adaptiveNepseClient.getState();
    return {
      stocks: initial.stocks,
      marketSummary: initial.marketSummary,
      subIndices: initial.subIndices
    };
  });

  const latestRef = useRef<AdaptiveStreamState>(streamState);
  latestRef.current = streamState;

  useEffect(() => {
    return adaptiveNepseClient.subscribe((next) => {
      setStreamState(next);
      latestRef.current = next;
    });
  }, []);

  // Synchronize pulsed Recharts snapshot on initial arrival & at configurable 5-15s cadence
  useEffect(() => {
    if (pulsedSnapshot.stocks.length === 0 && streamState.stocks.length > 0) {
      setPulsedSnapshot({
        stocks: streamState.stocks,
        marketSummary: streamState.marketSummary,
        subIndices: streamState.subIndices
      });
    }
  }, [streamState.stocks, streamState.marketSummary, streamState.subIndices, pulsedSnapshot.stocks.length]);

  useEffect(() => {
    const timer = setInterval(() => {
      const cur = latestRef.current;
      setPulsedSnapshot({
        stocks: cur.stocks,
        marketSummary: cur.marketSummary,
        subIndices: cur.subIndices
      });
      setPulseSeq((s) => s + 1);
    }, pulseMs);

    return () => {
      clearInterval(timer);
    };
  }, [pulseMs]);

  const subsKey = (options?.subscribeSymbols || [])
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean)
    .sort()
    .join(',');

  useEffect(() => {
    if (!subsKey) return;
    const symbols = subsKey.split(',');
    adaptiveNepseClient.subscribeSymbols(symbols);
    return () => {
      adaptiveNepseClient.unsubscribeSymbols(symbols);
    };
  }, [subsKey]);

  const subscribeSymbols = useCallback((symbols: string[]) => {
    adaptiveNepseClient.subscribeSymbols(symbols);
  }, []);

  const unsubscribeSymbols = useCallback((symbols: string[]) => {
    adaptiveNepseClient.unsubscribeSymbols(symbols);
  }, []);

  const refreshSnapshotNow = useCallback(async () => {
    await adaptiveNepseClient.refreshSnapshotNow();
  }, []);

  return {
    ...streamState,
    pulseSeq,
    pulsedStocks: pulsedSnapshot.stocks,
    pulsedMarketSummary: pulsedSnapshot.marketSummary,
    pulsedSubIndices: pulsedSnapshot.subIndices,
    subscribeSymbols,
    unsubscribeSymbols,
    refreshSnapshotNow
  };
}
