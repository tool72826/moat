import type {
  RegimeInferenceRecord,
  MultiTickerCorrelationResult
} from '../utils/regimeMarkovModel';
import type { PriceAdjustmentMode } from '../utils/priceAdjuster';
import type {
  StrategyBlueprint,
  BacktestResultPayload,
  WalkForwardConfig,
  WalkForwardResultPayload,
  InstitutionalStrategyDeskPayload,
  PlaybookAuditProof,
  DataLakeHealthSummary
} from '../types/researchAndStrategy';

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

export async function fetchBackendRegimeModel(
  symbol: string,
  signal?: AbortSignal
): Promise<{
  source: string;
  computedAt: string;
  record: RegimeInferenceRecord;
}> {
  const res = await fetch(`/api/math/regime/${encodeURIComponent(symbol)}`, { signal });
  if (!res.ok) {
    throw new Error(`Regime math API failed (${res.status})`);
  }
  return res.json();
}

export async function fetchBackendCorrelationMatrix(
  targetSymbol: string,
  peers: string[],
  signal?: AbortSignal
): Promise<{
  source: string;
  computedAt: string;
  result: MultiTickerCorrelationResult;
}> {
  const res = await fetch('/api/math/correlation', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ targetSymbol, peers }),
    signal
  });
  if (!res.ok) {
    throw new Error(`Correlation math API failed (${res.status})`);
  }
  return res.json();
}

export async function runBackendBacktest(
  blueprint: StrategyBlueprint,
  signal?: AbortSignal
): Promise<BacktestResultPayload> {
  const res = await fetch('/api/math/backtest', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ blueprint }),
    signal
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error || `Backtest simulation failed (${res.status})`);
  }
  return res.json();
}

export async function runBackendWalkForward(
  blueprint: StrategyBlueprint,
  wfoConfig: WalkForwardConfig,
  signal?: AbortSignal
): Promise<WalkForwardResultPayload> {
  const res = await fetch('/api/math/walk-forward', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ blueprint, wfoConfig }),
    signal
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error || `Walk-Forward optimization failed (${res.status})`);
  }
  return res.json();
}

export async function fetchBackendTechnicalSeries(
  params: {
    symbol: string;
    timeframe: TechnicalTimeFrame;
    adjustmentMode: PriceAdjustmentMode;
    compareSymbol?: string | null;
    includeLive?: boolean;
  },
  signal?: AbortSignal
): Promise<TechnicalSeriesPayload> {
  const search = new URLSearchParams({
    timeframe: params.timeframe,
    mode: params.adjustmentMode
  });
  if (params.compareSymbol) {
    search.set('compare', params.compareSymbol);
  }
  if (params.includeLive) {
    search.set('live', 'true');
  }
  const res = await fetch(
    `/api/math/technical/${encodeURIComponent(params.symbol)}?${search.toString()}`,
    { signal }
  );
  if (!res.ok) {
    throw new Error(`Technical math API failed (${res.status})`);
  }
  return res.json();
}

export async function fetchInstitutionalPlaybooks(
  watchlistSymbols: string[] = [],
  signal?: AbortSignal
): Promise<InstitutionalStrategyDeskPayload> {
  const res = await fetch('/api/strategy/playbooks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ watchlistSymbols }),
    signal
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error || `Failed to load Strategy Desk playbooks (${res.status})`);
  }
  return res.json();
}

export async function runPlaybookSectionHAudit(
  playbookId: string,
  watchlistSymbols: string[] = [],
  signal?: AbortSignal
): Promise<PlaybookAuditProof> {
  const res = await fetch(`/api/strategy/audit/${encodeURIComponent(playbookId)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ watchlistSymbols }),
    signal
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error || `Section H audit failed (${res.status})`);
  }
  return res.json();
}

export async function fetchDataLakeHealth(signal?: AbortSignal): Promise<DataLakeHealthSummary> {
  const res = await fetch('/api/datalake/health', { signal });
  if (!res.ok) {
    throw new Error(`Failed to fetch Data Lake health (${res.status})`);
  }
  return res.json();
}

