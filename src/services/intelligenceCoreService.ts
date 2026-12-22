import type { NepseStock } from '../data/nepseData';
import { loadTmsSimulationState } from './tmsTradeSimulator';
import type {
  CommonDataLanguagePayload,
  ContagionGraphPayload,
  DataFinderSummaryStats,
  ExogenousWorldContextPayload,
  FactorRiskDecompositionPayload,
  IntelligenceBrainQueryResponse,
  IntelligencePortfolioInput,
  LearningHorizon,
  LearningLedgerState,
  MarketGuideAnswerPayload,
  PreTradeCheckRequest,
  PreTradeComplianceResult,
  ProcessedMarketBriefingPayload,
  RiskCopilotRequest,
  RiskCopilotResponse,
  RiskMandatePolicy,
  ShockSensitivityMatrixPayload,
  ShockSensitivityMatrixRequest,
  StressSimulationRequest,
  StressSimulationResult,
  TickerPulseSummaryPayload,
  VerifiedMarketDiscovery,
  WatchlistCorrelationMatrixPayload
} from '../types/intelligenceCore';

const CUSTOM_PORTFOLIO_KEY = 'nepse_intelligence_custom_portfolio_v1';
const RISK_MANDATE_KEY = 'nepse_intelligence_risk_mandate_v1';

export const DEFAULT_RISK_MANDATE: RiskMandatePolicy = {
  maxSingleStockPct: 25,
  maxSectorPct: 45,
  minLiquidityAdtvMultiple: 5,
  maxPortfolioVaR95Pct: 3.5,
  circuitLockAlertThreshold: 20
};

async function parseApiJson<T>(res: Response, fallbackMsg: string): Promise<T> {
  const text = await res.text();
  let parsed: any = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    // non-json response
  }
  if (!res.ok) {
    throw new Error(parsed?.error || `${fallbackMsg} (HTTP ${res.status})`);
  }
  if (!parsed) {
    throw new Error(fallbackMsg);
  }
  return parsed as T;
}

export async function fetchIntelligenceState(horizon: LearningHorizon = '5D'): Promise<LearningLedgerState> {
  const res = await fetch(`/api/intelligence/state?horizon=${encodeURIComponent(horizon)}`);
  return parseApiJson<LearningLedgerState>(res, 'Failed to load Intelligence Core learning state');
}

export async function triggerCalibrationCycle(horizon: LearningHorizon = '5D'): Promise<LearningLedgerState> {
  const res = await fetch('/api/intelligence/learn', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ horizon })
  });
  return parseApiJson<LearningLedgerState>(res, 'Failed to run walk-forward calibration cycle');
}

export async function computePortfolioRisk(
  portfolio: IntelligencePortfolioInput,
  lookbackDays = 130
): Promise<FactorRiskDecompositionPayload> {
  const res = await fetch('/api/intelligence/risk', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ portfolio, lookbackDays })
  });
  return parseApiJson<FactorRiskDecompositionPayload>(res, 'Failed to compute portfolio factor risk');
}

export async function runStressSimulation(
  request: StressSimulationRequest
): Promise<StressSimulationResult> {
  const res = await fetch('/api/intelligence/stress', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request)
  });
  return parseApiJson<StressSimulationResult>(res, 'Failed to run NEPSE stress simulation');
}

export async function fetchShockSensitivityMatrix(
  request: ShockSensitivityMatrixRequest
): Promise<ShockSensitivityMatrixPayload> {
  const res = await fetch('/api/intelligence/shock-sensitivity', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request)
  });
  return parseApiJson<ShockSensitivityMatrixPayload>(res, 'Failed to compute multi-scenario shock sensitivity matrix');
}

export async function fetchWatchlistCorrelationMatrix(
  symbols: string[],
  lookbackDays = 130
): Promise<WatchlistCorrelationMatrixPayload> {
  const res = await fetch('/api/intelligence/correlations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ symbols, lookbackDays })
  });
  return parseApiJson<WatchlistCorrelationMatrixPayload>(res, 'Failed to compute watchlist pairwise correlation matrix');
}

export async function checkPreTradeCompliance(
  request: PreTradeCheckRequest
): Promise<PreTradeComplianceResult> {
  const res = await fetch('/api/intelligence/pretrade', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request)
  });
  return parseApiJson<PreTradeComplianceResult>(res, 'Pre-trade mandate evaluation failed');
}

export async function fetchContagionGraph(
  portfolio: IntelligencePortfolioInput,
  focusSymbol?: string
): Promise<ContagionGraphPayload> {
  const res = await fetch('/api/intelligence/contagion', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ portfolio, focusSymbol: focusSymbol || undefined })
  });
  return parseApiJson<ContagionGraphPayload>(res, 'Failed to construct NEPSE contagion network');
}

export async function queryIntelligenceBrain(params: {
  query: string;
  portfolio: IntelligencePortfolioInput;
  focusSymbol?: string;
}): Promise<IntelligenceBrainQueryResponse> {
  const res = await fetch('/api/intelligence/brain', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params)
  });
  return parseApiJson<IntelligenceBrainQueryResponse>(res, 'Market analysis request failed');
}

export async function fetchProcessedMarketBriefing(params?: {
  portfolio?: IntelligencePortfolioInput;
  focusSymbol?: string;
  horizon?: LearningHorizon;
  watchlistSymbols?: string[];
}): Promise<ProcessedMarketBriefingPayload> {
  const res = await fetch('/api/pulse/briefing', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params || {})
  });
  return parseApiJson<ProcessedMarketBriefingPayload>(res, 'Failed to load Market Pulse briefings');
}

export async function fetchTickerPulseSummary(symbol: string): Promise<TickerPulseSummaryPayload> {
  const res = await fetch(`/api/pulse/ticker/${encodeURIComponent(symbol.trim().toUpperCase())}`);
  return parseApiJson<TickerPulseSummaryPayload>(res, 'Failed to load ticker Market Pulse summary');
}

export async function askMarketGuide(params: {
  query: string;
  portfolio: IntelligencePortfolioInput;
  focusSymbol?: string;
}): Promise<MarketGuideAnswerPayload> {
  const res = await fetch('/api/pulse/ask', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params)
  });
  return parseApiJson<MarketGuideAnswerPayload>(res, 'Market Guide could not answer this question');
}

export async function fetchVerifiedDiscoveries(
  symbol?: string
): Promise<{ summary: DataFinderSummaryStats; discoveries: VerifiedMarketDiscovery[] }> {
  const qs = symbol ? `?symbol=${encodeURIComponent(symbol.trim().toUpperCase())}` : '';
  const res = await fetch(`/api/finder/discoveries${qs}`);
  return parseApiJson<{ summary: DataFinderSummaryStats; discoveries: VerifiedMarketDiscovery[] }>(
    res,
    'Failed to load verified market discoveries'
  );
}

export async function triggerDataFinderSweep(params?: {
  symbol?: string;
  query?: string;
  includeWebSearch?: boolean;
}): Promise<{ summary: DataFinderSummaryStats; discoveries: VerifiedMarketDiscovery[] }> {
  const res = await fetch('/api/finder/sweep', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params || { includeWebSearch: true })
  });
  return parseApiJson<{ summary: DataFinderSummaryStats; discoveries: VerifiedMarketDiscovery[] }>(
    res,
    'Failed to run live web discovery sweep'
  );
}

export function loadDematPortfolioInput(stocks: NepseStock[]): IntelligencePortfolioInput {
  const sim = loadTmsSimulationState();
  const heldPositions = Object.values(sim.positions || {})
    .filter((p) => p && p.shares > 0)
    .map((p) => ({
      symbol: p.symbol.toUpperCase(),
      shares: Math.round(p.shares),
      avgCostNpr: Math.round((p.avgCost || 100) * 100) / 100
    }));

  if (heldPositions.length > 0) {
    return {
      id: 'demat_active',
      name: 'TMS Simulated DEMAT',
      source: 'DEMAT',
      cashNpr: Math.max(0, Math.round(sim.cashCollateral || 0)),
      positions: heldPositions
    };
  }

  // Fallback starter positions anchored to live snapshot top liquid stocks when DEMAT is empty
  const starterSymbols = ['NABIL', 'UPPER', 'SHIVM', 'NTC'];
  const starterPositions = starterSymbols
    .map((sym) => {
      const stk = stocks.find((s) => s.symbol === sym);
      if (!stk || stk.ltp <= 0) return null;
      const targetAlloc = 150_000;
      return {
        symbol: stk.symbol,
        shares: Math.max(10, Math.round(targetAlloc / stk.ltp / 10) * 10),
        avgCostNpr: Math.round(stk.ltp * 100) / 100
      };
    })
    .filter((p): p is NonNullable<typeof p> => Boolean(p));

  if (starterPositions.length === 0 && stocks.length > 0) {
    for (const stk of stocks.slice(0, 4)) {
      if (stk.ltp > 0) {
        starterPositions.push({
          symbol: stk.symbol,
          shares: Math.max(10, Math.round(150_000 / stk.ltp)),
          avgCostNpr: Math.round(stk.ltp * 100) / 100
        });
      }
    }
  }

  return {
    id: 'demat_active',
    name: 'TMS Simulated DEMAT (Starter Allocation)',
    source: 'DEMAT',
    cashNpr: Math.max(0, Math.round(sim.cashCollateral || 250_000)),
    positions: starterPositions
  };
}

export function buildWatchlistPortfolioInput(
  watchlistSymbols: string[],
  stocks: NepseStock[],
  targetCapitalNpr = 1_000_000
): IntelligencePortfolioInput {
  const validSymbols = Array.from(new Set(watchlistSymbols.map((s) => s.trim().toUpperCase()))).filter((sym) =>
    stocks.some((s) => s.symbol === sym && s.ltp > 0)
  );
  const chosen = validSymbols.length > 0 ? validSymbols.slice(0, 20) : ['NABIL', 'UPPER', 'SHIVM', 'CHCL'];
  const perStockCapital = targetCapitalNpr / Math.max(1, chosen.length);

  const positions = chosen
    .map((sym) => {
      const stk = stocks.find((s) => s.symbol === sym);
      if (!stk || stk.ltp <= 0) return null;
      return {
        symbol: stk.symbol,
        shares: Math.max(10, Math.round(perStockCapital / stk.ltp / 10) * 10),
        avgCostNpr: Math.round(stk.ltp * 100) / 100
      };
    })
    .filter((p): p is NonNullable<typeof p> => Boolean(p));

  return {
    id: 'watchlist_equal_weight',
    name: 'Equal-Weight Watchlist Basket',
    source: 'WATCHLIST',
    cashNpr: 100_000,
    positions
  };
}

export function loadSavedCustomPortfolio(stocks: NepseStock[]): IntelligencePortfolioInput {
  try {
    const raw = localStorage.getItem(CUSTOM_PORTFOLIO_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.positions)) {
        return {
          id: typeof parsed.id === 'string' && parsed.id ? parsed.id : 'custom_primary',
          name: typeof parsed.name === 'string' && parsed.name ? parsed.name : 'Custom NEPSE Portfolio',
          source: 'CUSTOM',
          cashNpr: typeof parsed.cashNpr === 'number' && Number.isFinite(parsed.cashNpr) ? parsed.cashNpr : 200_000,
          positions: parsed.positions.filter(
            (p: any) => p && typeof p.symbol === 'string' && Number(p.shares) > 0
          )
        };
      }
    }
  } catch {
    // ignore storage errors
  }

  const base = buildWatchlistPortfolioInput(['NABIL', 'NICA', 'UPPER', 'SHIVM', 'NLIC'], stocks, 1_200_000);
  return {
    ...base,
    id: 'custom_primary',
    name: 'Custom NEPSE Portfolio',
    source: 'CUSTOM'
  };
}

export function saveCustomPortfolioLocal(portfolio: IntelligencePortfolioInput): void {
  try {
    localStorage.setItem(CUSTOM_PORTFOLIO_KEY, JSON.stringify(portfolio));
  } catch {
    // ignore storage errors
  }
}

export function loadRiskMandateLocal(): RiskMandatePolicy {
  try {
    const raw = localStorage.getItem(RISK_MANDATE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.maxSingleStockPct === 'number') {
        return {
          maxSingleStockPct: Number(parsed.maxSingleStockPct) || DEFAULT_RISK_MANDATE.maxSingleStockPct,
          maxSectorPct: Number(parsed.maxSectorPct) || DEFAULT_RISK_MANDATE.maxSectorPct,
          minLiquidityAdtvMultiple:
            Number(parsed.minLiquidityAdtvMultiple) || DEFAULT_RISK_MANDATE.minLiquidityAdtvMultiple,
          maxPortfolioVaR95Pct: Number(parsed.maxPortfolioVaR95Pct) || DEFAULT_RISK_MANDATE.maxPortfolioVaR95Pct,
          circuitLockAlertThreshold:
            Number(parsed.circuitLockAlertThreshold) || DEFAULT_RISK_MANDATE.circuitLockAlertThreshold
        };
      }
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_RISK_MANDATE;
}

export function saveRiskMandateLocal(mandate: RiskMandatePolicy): void {
  try {
    localStorage.setItem(RISK_MANDATE_KEY, JSON.stringify(mandate));
  } catch {
    // ignore storage errors
  }
}

export function formatNprCompact(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1e9) return `${sign}रू ${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e7) return `${sign}रू ${(abs / 1e7).toFixed(2)} Cr`;
  if (abs >= 1e5) return `${sign}रू ${(abs / 1e5).toFixed(2)} L`;
  return `${sign}रू ${Math.round(abs).toLocaleString('en-NP')}`;
}

export async function fetchExogenousWorldContext(): Promise<ExogenousWorldContextPayload> {
  const res = await fetch('/api/exogenous/context');
  return parseApiJson<ExogenousWorldContextPayload>(res, 'Failed to load Nepal weather & disaster context');
}

export async function refreshExogenousWorldContextClient(): Promise<ExogenousWorldContextPayload> {
  const res = await fetch('/api/exogenous/refresh', { method: 'POST' });
  return parseApiJson<ExogenousWorldContextPayload>(res, 'Failed to refresh Nepal weather & disaster feeds');
}

export async function fetchCommonDataLanguage(
  portfolio: IntelligencePortfolioInput,
  lookbackDays = 130
): Promise<CommonDataLanguagePayload> {
  const res = await fetch('/api/risk/common-language', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ portfolio, lookbackDays })
  });
  return parseApiJson<CommonDataLanguagePayload>(res, 'Failed to compute Common Data Language model');
}

export async function askRiskCopilot(payload: RiskCopilotRequest): Promise<RiskCopilotResponse> {
  const res = await fetch('/api/risk/copilot', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  return parseApiJson<RiskCopilotResponse>(res, 'Risk Copilot failed to respond');
}
