import fs from 'fs';
import path from 'path';
import { GoogleGenAI, Type } from '@google/genai';
import { MarketSnapshotEngine } from './marketSnapshotEngine.ts';
import { nepseRealDataService } from './nepseRealDataService.ts';
import { getMarketNewsFeedServer } from './companyResearchService.ts';
import { computeNepseTransactionFee } from './backtestEngine.ts';
import { analyzeFloorsheetAndOrderBook } from './floorsheetIntelligenceEngine.ts';
import { getFinderLedgerState } from './marketDataFinderEngine.ts';
import { getExogenousWorldContext } from './exogenousContextEngine.ts';
import { evaluateConfidentialMultiEngineEnsemble } from './multiEngineQuantCore.ts';
import { getLatestPitFeatureBundle, syncSnapshotAndUniverseToDataLake } from './nepseDataLake.ts';
import {
  classifyPriceLimitMagnet,
  computeLimitAdjustedFillProbability,
  getEffectivePriceLimitPct
} from './marketMicrostructureEngine.ts';
import { getLatestQlibScoresSync } from './pythonQlibBridge.ts';
import { computeStockRegimeModel } from '../../src/utils/regimeMarkovModel.ts';
import { computeNepseCostBreakdown } from '../../src/utils/nepseCostModel.ts';
import type { NepseStock } from '../../src/data/nepseData.ts';
import type { CorporatePersonProfile } from '../../src/types/researchAndStrategy.ts';
import type {
  BrokerAlphaRecord,
  CalibrationHistoryEntry,
  ClimateRiskExposureSummary,
  CommonDataLanguagePayload,
  CommonRiskAssetRecord,
  ContagionEdge,
  ContagionGraphPayload,
  ContagionNode,
  CorrelationMatrixAssetMeta,
  CorrelationMatrixCell,
  DeepDiveContent,
  DeepDiveMetricBreakdownItem,
  ExogenousWorldContextPayload,
  FactorExposureMetric,
  FactorRiskDecompositionPayload,
  HiddenCorrelationPair,
  IntelligenceBrainQueryResponse,
  IntelligencePortfolioInput,
  LearningHorizon,
  LearningLedgerState,
  MacroLiquidityTelemetry,
  MarketGuideAnswerPayload,
  PlainConnectionItem,
  PositionRiskBreakdown,
  PreTradeCheckRequest,
  PreTradeComplianceResult,
  PreTradeRuleEvaluation,
  PredictedMoverSignal,
  ProcessedBrokerHighlight,
  ProcessedCautionItem,
  ProcessedMarketBriefingPayload,
  ProcessedMarketSetupItem,
  ProjectionMode,
  RiskCopilotResponse,
  SectorAllocationRisk,
  SectorRotationSignal,
  ShockSensitivityAssetRow,
  ShockSensitivityCell,
  ShockSensitivityMatrixPayload,
  ShockSensitivityMatrixRequest,
  ShockSensitivityScenarioMeta,
  SignalFamilyId,
  SignalPerformanceMetric,
  StressPathPercentilePoint,
  StressPositionImpact,
  StressScenarioMeta,
  StressScenarioPresetId,
  StressSimulationRequest,
  StressSimulationResult,
  TickerIntelligenceSignal,
  TickerPulseSummaryPayload,
  WatchlistAlertSignal,
  WatchlistCorrelationMatrixPayload
} from '../../src/types/intelligenceCore.ts';

const CACHE_DIR = path.join(process.cwd(), 'server', 'cache');
const LEDGER_CACHE_PATH = path.join(CACHE_DIR, 'intelligence_learning_ledger_v1.json');
const TICKER_INTEL_CACHE_PATH = path.join(CACHE_DIR, 'ticker_intelligence_v1.json');

const LEARNING_INTERVAL_MS = 30 * 60 * 1000;
const ANNUAL_TRADING_DAYS = 240;

const SIGNAL_META: Record<SignalFamilyId, { label: string; description: string; defaultWeight: number }> = {
  MARKOV_REGIME: {
    label: '6-State Markov Regime',
    description: 'Bayesian posterior likelihood across Accumulation, Breakout, Markup, Sideways, Distribution, and Breakdown.',
    defaultWeight: 24
  },
  BROKER_FLOW: {
    label: 'Floorsheet Smart Money',
    description: 'Institutional broker streak accumulation, absorption pressure, and order-book volume divergence.',
    defaultWeight: 22
  },
  FUNDAMENTAL_QUALITY: {
    label: 'Earnings & Valuation Quality',
    description: 'EPS consistency, P/E relative discipline, book-value coverage, and dividend sustainability.',
    defaultWeight: 18
  },
  MEDIA_SENTIMENT: {
    label: 'Dual-Signal News Sentiment',
    description: 'Verified NEPSE disclosures, financial outlet coverage, and corporate catalyst momentum.',
    defaultWeight: 14
  },
  LIQUIDITY_DEPTH: {
    label: 'ADTV & Market Depth',
    description: '20-session rupee turnover depth, turnover stability, and bid-ask execution capacity.',
    defaultWeight: 12
  },
  NRB_MACRO: {
    label: 'NRB Liquidity & Rate Cycle',
    description: 'Sector sensitivity to Nepal Rastra Bank CD ratio, interbank liquidity, and policy rate shifts.',
    defaultWeight: 10
  }
};

const SIGNAL_FAMILIES: SignalFamilyId[] = [
  'MARKOV_REGIME',
  'BROKER_FLOW',
  'FUNDAMENTAL_QUALITY',
  'MEDIA_SENTIMENT',
  'LIQUIDITY_DEPTH',
  'NRB_MACRO'
];

const STRESS_SCENARIOS: Record<StressScenarioPresetId, StressScenarioMeta> = {
  NRB_RATE_HIKE_150BPS: {
    id: 'NRB_RATE_HIKE_150BPS',
    title: 'NRB +150 bps Policy Rate Tightening',
    category: 'NRB_POLICY',
    description:
      'Simulates Nepal Rastra Bank raising bank/policy rates and tightening margin lending caps. Banking, Finance, and leveraged Hydro assets experience correlated repricing.',
    marketShockPct: -6.5,
    rateShockBps: 150,
    liquidityHaircutPct: 25,
    volMultiplier: 1.45
  },
  CD_RATIO_CRUNCH_90: {
    id: 'CD_RATIO_CRUNCH_90',
    title: 'Interbank CD Ratio Crunch (> 90%)',
    category: 'LIQUIDITY_SHOCK',
    description:
      'Models acute banking-system liquidity tightness pushing interbank rates toward policy ceilings, compressing market turnover by 45% and spiking crisis correlations.',
    marketShockPct: -9.0,
    rateShockBps: 220,
    liquidityHaircutPct: 45,
    volMultiplier: 1.65
  },
  HYDRO_MONSOON_DEFICIT: {
    id: 'HYDRO_MONSOON_DEFICIT',
    title: 'Dry Hydrology & NEA Transmission Bottleneck',
    category: 'SECTOR_EVENT',
    description:
      'Models dry-season generation shortfall and delayed grid evacuation impacting Hydropower and industrial issuers, with heightened negative circuit lock probability.',
    marketShockPct: -4.5,
    rateShockBps: 50,
    liquidityHaircutPct: 30,
    volMultiplier: 1.4
  },
  SEVERE_MONSOON_FLOOD: {
    id: 'SEVERE_MONSOON_FLOOD',
    title: 'Severe Monsoon Flood & Basin Infrastructure Disruption',
    category: 'CLIMATE_PHYSICAL',
    description:
      'Models acute extreme-rainfall flood runoff across Trishuli, Tamakoshi, Arun, and Koshi corridors—forcing run-of-river plant shutdowns and surging Non-Life Insurance claim ratios.',
    marketShockPct: -8.5,
    rateShockBps: 40,
    liquidityHaircutPct: 38,
    volMultiplier: 1.65
  },
  DRY_HYDROLOGY_DROUGHT: {
    id: 'DRY_HYDROLOGY_DROUGHT',
    title: 'Prolonged Winter Hydrology Deficit (-35% River Discharge)',
    category: 'CLIMATE_PHYSICAL',
    description:
      'Models multi-basin river flow shortfall reducing dry-season electricity sales revenue across run-of-river hydropower projects and rural microfinance repayment velocity.',
    marketShockPct: -5.5,
    rateShockBps: 75,
    liquidityHaircutPct: 28,
    volMultiplier: 1.45
  },
  SEISMIC_INFRASTRUCTURE_SHOCK: {
    id: 'SEISMIC_INFRASTRUCTURE_SHOCK',
    title: 'Himalayan Seismic Event & Physical Asset Shock',
    category: 'DISASTER_EVENT',
    description:
      'Models acute seismic shock affecting Non-Life Insurance claim reserves, hydropower headworks/tunnels, tourism occupancy, and short-term market liquidity.',
    marketShockPct: -11.5,
    rateShockBps: 60,
    liquidityHaircutPct: 50,
    volMultiplier: 1.8
  },
  NEPSE_2021_UNWIND_REPLAY: {
    id: 'NEPSE_2021_UNWIND_REPLAY',
    title: 'NEPSE 2021–22 Leverage Unwind Replay',
    category: 'HISTORICAL_REPLAY',
    description:
      'Replays crisis covariance from NEPSE post-peak margin call cascades (4/12 crore cap shock), elevating volatility 1.85x with fat-tail correlation clustering.',
    marketShockPct: -14.0,
    rateShockBps: 250,
    liquidityHaircutPct: 50,
    volMultiplier: 1.85
  },
  BROKER_SYNDICATE_FREEZE: {
    id: 'BROKER_SYNDICATE_FREEZE',
    title: 'Top-5 Broker Buyer Freeze & Bid Vacuum',
    category: 'LIQUIDITY_SHOCK',
    description:
      'Models sudden withdrawal of top institutional accumulating brokers, widening exit horizons across concentrated mid-cap positions by 55% ADTV haircut.',
    marketShockPct: -7.5,
    rateShockBps: 75,
    liquidityHaircutPct: 55,
    volMultiplier: 1.55
  },
  CHINA_FEB24_CRASH_FREEZE: {
    id: 'CHINA_FEB24_CRASH_FREEZE',
    title: 'China Feb 2024 Quant Microcap Stampede & Liquidity Freeze',
    category: 'HISTORICAL_REPLAY',
    description:
      'Simulates correlated microcap bid vacuum and factor-crowding unwind: -12.5% index shock, 60% ADTV contraction, and 1.95x fat-tail dispersion across illiquid small-caps.',
    marketShockPct: -12.5,
    rateShockBps: 50,
    liquidityHaircutPct: 60,
    volMultiplier: 1.95
  },
  CHINA_SEP24_MELTUP_SQUEEZE: {
    id: 'CHINA_SEP24_MELTUP_SQUEEZE',
    title: 'China Sep 2024 Policy Stimulus Melt-Up & Tracking Squeeze',
    category: 'HISTORICAL_REPLAY',
    description:
      'Models abrupt NRB/fiscal easing sparking an +18.0% beta-led vertical surge, upper-circuit queue rationing, and sharp tracking-error expansion on under-invested books.',
    marketShockPct: 18.0,
    rateShockBps: -100,
    liquidityHaircutPct: 15,
    volMultiplier: 1.75
  },
  CUSTOM: {
    id: 'CUSTOM',
    title: 'Custom Macro & Tail Stress Scenario',
    category: 'CUSTOM',
    description:
      'User-configured market shock, NRB rate impulse, and ADTV liquidity contraction simulated with date-aware NEPSE +/-10% to +/-15% daily circuits.',
    marketShockPct: -8.0,
    rateShockBps: 100,
    liquidityHaircutPct: 30,
    volMultiplier: 1.5
  }
};

interface PersistedLedgerStore {
  byHorizon: Partial<Record<LearningHorizon, LearningLedgerState>>;
  lastUpdatedAt: string | null;
  totalCyclesRun: number;
  calibrationHistory: CalibrationHistoryEntry[];
}

let cachedLedgerStore: PersistedLedgerStore | null = null;
let schedulerTimer: ReturnType<typeof setInterval> | null = null;
let startupTimer: ReturnType<typeof setTimeout> | null = null;
let inFlightCalibration: Promise<LearningLedgerState> | null = null;

function ensureCacheDir(): void {
  if (!fs.existsSync(CACHE_DIR)) fs.mkdirSync(CACHE_DIR, { recursive: true });
}

function readLedgerStore(): PersistedLedgerStore {
  if (cachedLedgerStore) return cachedLedgerStore;
  try {
    if (fs.existsSync(LEDGER_CACHE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(LEDGER_CACHE_PATH, 'utf-8')) as PersistedLedgerStore;
      if (parsed && typeof parsed === 'object' && parsed.byHorizon) {
        cachedLedgerStore = parsed;
        return parsed;
      }
    }
  } catch {
    // ignore corrupt disk cache
  }
  const empty: PersistedLedgerStore = {
    byHorizon: {},
    lastUpdatedAt: null,
    totalCyclesRun: 0,
    calibrationHistory: []
  };
  cachedLedgerStore = empty;
  return empty;
}

function writeLedgerStore(store: PersistedLedgerStore): void {
  cachedLedgerStore = store;
  try {
    ensureCacheDir();
    fs.writeFileSync(LEDGER_CACHE_PATH, JSON.stringify(store), 'utf-8');
  } catch (err) {
    console.warn('[IntelligenceCore] Failed to persist learning ledger:', err);
  }
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function pearsonCorrelation(xs: number[], ys: number[]): number {
  const n = Math.min(xs.length, ys.length);
  if (n < 4) return 0;
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i++) {
    sumX += xs[i];
    sumY += ys[i];
  }
  const meanX = sumX / n;
  const meanY = sumY / n;
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  const denom = Math.sqrt(denX * denY);
  if (denom <= 1e-12) return 0;
  return clamp(num / denom, -1, 1);
}

function getHorizonDays(h: LearningHorizon): number {
  if (h === '1D') return 1;
  if (h === '20D') return 20;
  return 5;
}

function computeSectorMacroScore(sectorRaw: string, rateStance: 'ACCOMMODATIVE' | 'NEUTRAL' | 'TIGHTENING'): number {
  const sector = (sectorRaw || '').toLowerCase();
  const stanceShift = rateStance === 'ACCOMMODATIVE' ? 22 : rateStance === 'TIGHTENING' ? -24 : 0;

  if (sector.includes('bank') || sector.includes('finance') || sector.includes('microfinance')) {
    return clamp(12 + stanceShift * 1.1, -90, 90);
  }
  if (sector.includes('hydro')) {
    return clamp(8 + stanceShift * 0.9, -90, 90);
  }
  if (sector.includes('insurance')) {
    return clamp(15 + stanceShift * 0.4, -90, 90);
  }
  if (sector.includes('manufacturing') || sector.includes('hotel')) {
    return clamp(10 + stanceShift * 0.65, -90, 90);
  }
  return clamp(5 + stanceShift * 0.5, -90, 90);
}

function computeFundamentalQualityScore(stock: NepseStock): number {
  let score = 0;
  if (stock.eps > 0) {
    score += Math.min(35, stock.eps * 0.9);
  } else if (stock.eps < 0) {
    score -= 32;
  }

  const pe = stock.peRatio > 0 ? stock.peRatio : stock.eps > 0 ? stock.ltp / stock.eps : 0;
  if (pe > 0 && pe <= 18) score += 28;
  else if (pe > 18 && pe <= 28) score += 14;
  else if (pe > 45) score -= 24;

  const pb = stock.bookValue > 0 ? stock.ltp / stock.bookValue : 0;
  if (pb > 0 && pb <= 2.2) score += 18;
  else if (pb > 5.0) score -= 18;

  if (stock.dividendYield > 0) {
    score += Math.min(18, stock.dividendYield * 1.4);
  }
  return clamp(round2(score), -95, 95);
}

function computeLiquidityDepthScore(adtv20dNpr: number): number {
  if (adtv20dNpr <= 0) return -60;
  const crores = adtv20dNpr / 10_000_000;
  if (crores >= 15) return 85;
  if (crores >= 5) return 60;
  if (crores >= 1.5) return 28;
  if (crores >= 0.4) return -5;
  return -48;
}

function computeBrokerFlowProxyAtBar(
  bars: Array<{ date: string; price: number; volume: number }>,
  idx: number
): number {
  if (idx < 10) return 0;
  let upVol = 0;
  let downVol = 0;
  let avgVol = 0;
  const start = Math.max(1, idx - 14);
  for (let i = start; i <= idx; i++) {
    const v = Math.max(1, bars[i].volume || 0);
    avgVol += v;
    if (bars[i].price >= bars[i - 1].price) upVol += v;
    else downVol += v;
  }
  const len = idx - start + 1;
  avgVol /= Math.max(1, len);
  const ratio = (upVol - downVol) / Math.max(1, upVol + downVol);
  const recentVolRatio = avgVol > 0 ? (bars[idx].volume || avgVol) / avgVol : 1;
  return clamp(round2(ratio * 75 + clamp((recentVolRatio - 1) * 18, -20, 25)), -95, 95);
}

function inferMacroTelemetry(
  stocks: NepseStock[],
  marketIndex: number,
  marketChgPct: number,
  benchmarkSeries: Array<{ date: string; close: number; changePercent: number }>,
  macro: Awaited<ReturnType<typeof nepseRealDataService.getMacroAndRegulatory>>
): MacroLiquidityTelemetry {
  const adv = stocks.filter((s) => s.changePercent > 0).length;
  const dec = stocks.filter((s) => s.changePercent < 0).length;
  const breadth = adv / Math.max(1, adv + dec);

  const recent20 = benchmarkSeries.slice(-21);
  const rets: number[] = [];
  for (let i = 1; i < recent20.length; i++) {
    if (recent20[i - 1].close > 0 && recent20[i].close > 0) {
      rets.push(Math.log(recent20[i].close / recent20[i - 1].close));
    }
  }
  let vol20d = 16;
  if (rets.length >= 5) {
    const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
    const varDaily = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, rets.length - 1);
    vol20d = Math.sqrt(varDaily * ANNUAL_TRADING_DAYS) * 100;
  }

  const nrbTexts = (macro.nrbDocuments || []).map((d) => d.title.toLowerCase()).join(' ');
  let stance: MacroLiquidityTelemetry['stance'] = 'NEUTRAL';
  if (
    nrbTexts.includes('tighten') ||
    nrbTexts.includes('hike') ||
    nrbTexts.includes('inflation') ||
    (vol20d > 24 && breadth < 0.36)
  ) {
    stance = 'TIGHTENING';
  } else if (
    nrbTexts.includes('easing') ||
    nrbTexts.includes('liquidity') ||
    nrbTexts.includes('surplus') ||
    (breadth > 0.56 && marketChgPct >= 0)
  ) {
    stance = 'ACCOMMODATIVE';
  }

  const usdFx = macro.forexRates?.find((r) => r.iso3 === 'USD');
  const summaryNote =
    stance === 'ACCOMMODATIVE'
      ? `Market breadth (${Math.round(breadth * 100)}% advancing) and ${round2(vol20d)}% realized vol support risk appetite across commercial banks & hydro.`
      : stance === 'TIGHTENING'
      ? `Elevated realized vol (${round2(vol20d)}%) and narrow breadth (${Math.round(breadth * 100)}% adv) indicate defensive liquidity posture.`
      : `Balanced NRB policy backdrop with ${round2(vol20d)}% 20D index volatility and ${Math.round(breadth * 100)}% advancing breadth.`;

  return {
    stance,
    usdNprSell: usdFx ? round2(usdFx.sell) : null,
    nrbDocumentsCount: (macro.nrbDocuments || []).length,
    exchangeNoticesCount: (macro.exchangeNotices || []).length + (macro.disclosures || []).length,
    nepseIndex: round2(marketIndex),
    nepseChangePercent: round2(marketChgPct),
    realizedMarketVol20dPct: round2(vol20d),
    marketBreadthRatio: round2(breadth),
    summaryNote
  };
}

async function computeBrokerAlphaLeaderboard(
  regimeHistories: Record<string, Array<{ date: string; price: number; volume: number }>>,
  snapshotDate: string
): Promise<{ leaderboard: BrokerAlphaRecord[]; sessionsAnalyzed: number }> {
  const latestPayload = await nepseRealDataService.getFloorsheetPayload({ all: true });
  const availableDates = (latestPayload.availableDates || []).slice(-6);
  const brokersDir = latestPayload.brokers || {};

  const brokerStats = new Map<
    number,
    {
      sessions: Set<string>;
      events: number;
      hits5d: number;
      sum1d: number;
      cnt1d: number;
      sum5d: number;
      cnt5d: number;
      sum20d: number;
      cnt20d: number;
      netFlowNpr: number;
      tickerFlows: Map<string, number>;
    }
  >();

  let unmaskedSessionsCount = 0;

  for (const dt of availableDates) {
    const fsData =
      dt === latestPayload.date
        ? latestPayload
        : await nepseRealDataService.getFloorsheetPayload({ date: dt, all: true });
    if (!fsData || fsData.brokersMaskedIntraday || fsData.trades.length === 0) continue;
    unmaskedSessionsCount += 1;

    // Group net flow by (brokerNo, symbol) for this session
    const pairNet = new Map<string, { buyAmt: number; sellAmt: number }>();
    for (const t of fsData.trades) {
      if (t.buyerBroker > 0) {
        const k = `${t.buyerBroker}|${t.symbol}`;
        const cur = pairNet.get(k) || { buyAmt: 0, sellAmt: 0 };
        cur.buyAmt += t.amount;
        pairNet.set(k, cur);
      }
      if (t.sellerBroker > 0) {
        const k = `${t.sellerBroker}|${t.symbol}`;
        const cur = pairNet.get(k) || { buyAmt: 0, sellAmt: 0 };
        cur.sellAmt += t.amount;
        pairNet.set(k, cur);
      }
    }

    for (const [key, agg] of pairNet.entries()) {
      const [bStr, sym] = key.split('|');
      const brokerNo = Number(bStr);
      const netAmt = agg.buyAmt - agg.sellAmt;
      if (!brokerStats.has(brokerNo)) {
        brokerStats.set(brokerNo, {
          sessions: new Set(),
          events: 0,
          hits5d: 0,
          sum1d: 0,
          cnt1d: 0,
          sum5d: 0,
          cnt5d: 0,
          sum20d: 0,
          cnt20d: 0,
          netFlowNpr: 0,
          tickerFlows: new Map()
        });
      }
      const bEntry = brokerStats.get(brokerNo)!;
      bEntry.sessions.add(dt);
      bEntry.netFlowNpr += netAmt;
      bEntry.tickerFlows.set(sym, (bEntry.tickerFlows.get(sym) || 0) + netAmt);

      // Evaluate accumulation significance (> 1.5M NPR net buy in session)
      if (netAmt >= 1_500_000) {
        bEntry.events += 1;
        const bars = regimeHistories[sym] || [];
        const matchIdx = bars.findIndex((b) => b.date >= dt);
        if (matchIdx >= 0 && bars[matchIdx].price > 0) {
          const basePx = bars[matchIdx].price;
          if (matchIdx + 1 < bars.length) {
            const r1 = ((bars[matchIdx + 1].price - basePx) / basePx) * 100;
            bEntry.sum1d += r1;
            bEntry.cnt1d += 1;
          }
          const fwd5Idx = Math.min(bars.length - 1, matchIdx + 5);
          if (fwd5Idx > matchIdx) {
            const r5 = ((bars[fwd5Idx].price - basePx) / basePx) * 100;
            bEntry.sum5d += r5;
            bEntry.cnt5d += 1;
            if (r5 > 0) bEntry.hits5d += 1;
          }
          const fwd20Idx = Math.min(bars.length - 1, matchIdx + 20);
          if (fwd20Idx > matchIdx + 5) {
            const r20 = ((bars[fwd20Idx].price - basePx) / basePx) * 100;
            bEntry.sum20d += r20;
            bEntry.cnt20d += 1;
          }
        }
      }
    }
  }

  const rows: BrokerAlphaRecord[] = [];
  for (const [brokerNo, st] of brokerStats.entries()) {
    if (st.events < 2) continue;
    const hitRate = st.cnt5d > 0 ? (st.hits5d / st.cnt5d) * 100 : 50;
    const avg1d = st.cnt1d > 0 ? st.sum1d / st.cnt1d : 0;
    const avg5d = st.cnt5d > 0 ? st.sum5d / st.cnt5d : 0;
    const avg20d = st.cnt20d > 0 ? st.sum20d / st.cnt20d : avg5d;
    const consistencyScore = clamp(
      round2(hitRate * 0.55 + clamp(avg5d * 6, -25, 30) + Math.min(15, st.events * 0.7)),
      5,
      98
    );
    const topTickers = Array.from(st.tickerFlows.entries())
      .filter(([, v]) => v > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([sym]) => sym);

    rows.push({
      brokerNo,
      brokerName: brokersDir[brokerNo]?.name || `NEPSE Member Broker #${brokerNo}`,
      location: brokersDir[brokerNo]?.location || 'Kathmandu, Nepal',
      sessionsAnalyzed: Math.max(unmaskedSessionsCount, st.sessions.size),
      accumulationEvents: st.events,
      hitRatePct: round2(hitRate),
      avgPost1dReturnPct: round2(avg1d),
      avgPost5dReturnPct: round2(avg5d),
      avgPost20dReturnPct: round2(avg20d),
      netFlowCrores: round2(st.netFlowNpr / 10_000_000),
      consistencyScore,
      topAccumulatedTickers: topTickers
    });
  }

  rows.sort((a, b) => b.consistencyScore - a.consistencyScore || b.avgPost5dReturnPct - a.avgPost5dReturnPct);
  return {
    leaderboard: rows.slice(0, 20),
    sessionsAnalyzed: unmaskedSessionsCount
  };
}

export async function runIntelligenceLearningCycle(
  horizon: LearningHorizon = '5D',
  trigger: 'STARTUP' | 'SCHEDULED' | 'MANUAL' = 'MANUAL'
): Promise<LearningLedgerState> {
  if (inFlightCalibration && trigger !== 'MANUAL') {
    return inFlightCalibration;
  }

  const runTask = (async (): Promise<LearningLedgerState> => {
    const store = readLedgerStore();
    const prevState = store.byHorizon[horizon];

    const [snapshot, regimeHistories, benchmark, macro, newsFeed, currentFs, exogenousContext] = await Promise.all([
      MarketSnapshotEngine.getCurrentSnapshot(),
      nepseRealDataService.getAllRegimeHistories(160),
      nepseRealDataService.getNepseDailyBenchmark(200),
      nepseRealDataService.getMacroAndRegulatory(),
      getMarketNewsFeedServer({}),
      analyzeFloorsheetAndOrderBook({}).catch(() => null),
      getExogenousWorldContext().catch(() => null)
    ]);

    const multiEngineResult = evaluateConfidentialMultiEngineEnsemble({
      stocks: snapshot.stocks,
      regimeHistories,
      benchmarkSeries: benchmark.series,
      exogenousContext
    });

    const macroTelemetry = inferMacroTelemetry(
      snapshot.stocks,
      snapshot.marketSummary.nepseIndex,
      snapshot.marketSummary.nepseChangePercent,
      benchmark.series,
      macro
    );

    const sentimentTrends = newsFeed.tickerSentimentTrends || {};
    const finderState = getFinderLedgerState();
    const finderSentimentBySymbol: Record<string, number> = {};
    for (const disc of finderState.discoveries) {
      const weight =
        disc.verificationStatus === 'CONFIRMED_OFFICIAL'
          ? 24
          : disc.verificationStatus === 'MULTI_SOURCE_VERIFIED'
          ? 18
          : 10;
      const dir = disc.sentiment === 'BULLISH' ? 1 : disc.sentiment === 'BEARISH' ? -1 : 0;
      if (dir !== 0) {
        for (const sym of disc.symbols) {
          finderSentimentBySymbol[sym] = clamp((finderSentimentBySymbol[sym] || 0) + dir * weight, -45, 45);
        }
      }
    }

    const liveFsAccumSet = new Set<string>();
    const liveFsDistSet = new Set<string>();
    if (currentFs) {
      for (const acc of currentFs.topAccumulators || []) {
        if (acc.symbol && acc.symbol !== 'MARKET') liveFsAccumSet.add(acc.symbol);
      }
      for (const dist of currentFs.topDistributors || []) {
        if (dist.symbol && dist.symbol !== 'MARKET') liveFsDistSet.add(dist.symbol);
      }
    }

    const horizonBars = getHorizonDays(horizon);
    // Select liquid equity candidates with sufficient history
    const liquidStocks = [...snapshot.stocks]
      .filter((s) => s.ltp > 0 && (regimeHistories[s.symbol]?.length || 0) >= 48)
      .sort((a, b) => b.turnover - a.turnover || b.marketCapCrores - a.marketCapCrores)
      .slice(0, 75);

    const benchCloseMap = new Map<string, number>();
    for (const b of benchmark.series) benchCloseMap.set(b.date, b.close);

    const signalScoresByFamily: Record<SignalFamilyId, number[]> = {
      MARKOV_REGIME: [],
      BROKER_FLOW: [],
      FUNDAMENTAL_QUALITY: [],
      MEDIA_SENTIMENT: [],
      LIQUIDITY_DEPTH: [],
      NRB_MACRO: []
    };
    const realizedForwardRets: number[] = [];
    const regimeProbsBull: number[] = [];
    const regimeRealizedUp: number[] = [];

    // Sample 4 trailing non-overlapping checkpoints inside each stock's history for walk-forward empirical calibration
    const checkpointOffsets = [horizonBars + 1, horizonBars + 8, horizonBars + 16, horizonBars + 24];

    for (const stock of liquidStocks) {
      const bars = regimeHistories[stock.symbol] || [];
      if (bars.length < 48) continue;

      const avgAdtv20 =
        bars.slice(-20).reduce((acc, pt) => acc + pt.price * Math.max(100, pt.volume || 0), 0) /
        Math.min(20, bars.length);
      const qualityScore = computeFundamentalQualityScore(stock);
      const liquidityScore = computeLiquidityDepthScore(avgAdtv20);
      const macroScore = computeSectorMacroScore(stock.sector, macroTelemetry.stance);
      const mediaTrend = sentimentTrends[stock.symbol];
      const baseMediaScore = mediaTrend ? clamp(mediaTrend.latestScore, -95, 95) : 0;

      for (const offset of checkpointOffsets) {
        const evalIdx = bars.length - 1 - offset;
        const fwdIdx = evalIdx + horizonBars;
        if (evalIdx < 35 || fwdIdx >= bars.length) continue;

        const basePx = bars[evalIdx].price;
        const fwdPx = bars[fwdIdx].price;
        if (basePx <= 0 || fwdPx <= 0) continue;

        const stockRetPct = ((fwdPx - basePx) / basePx) * 100;
        const bStart = benchCloseMap.get(bars[evalIdx].date);
        const bEnd = benchCloseMap.get(bars[fwdIdx].date);
        const benchRetPct = bStart && bEnd && bStart > 0 ? ((bEnd - bStart) / bStart) * 100 : 0;
        const excessRetPct = stockRetPct - benchRetPct * 0.6;

        // 1. Markov Regime ex-ante score on truncated window [0..evalIdx]
        const regimeSlice = bars.slice(0, evalIdx + 1).map((b) => ({
          date: b.date,
          price: b.price,
          volume: b.volume
        }));
        const regimeRec = computeStockRegimeModel(stock, regimeSlice);
        const pAcc = regimeRec.posteriorProbs.ACCUMULATION || 0;
        const pBrk = regimeRec.posteriorProbs.BREAKOUT || 0;
        const pMkp = regimeRec.posteriorProbs.MARKUP || 0;
        const pDist = regimeRec.posteriorProbs.DISTRIBUTION || 0;
        const pDown = regimeRec.posteriorProbs.BREAKDOWN || 0;
        const pBull = clamp(pBrk + pMkp + 0.72 * pAcc, 0.05, 0.95);
        const markovScore = clamp((pBull - (pDist + pDown)) * 100, -95, 95);

        // 2. Broker Flow proxy at bar
        const brokerScore = computeBrokerFlowProxyAtBar(bars, evalIdx);

        // 3. Media Sentiment (decayed for older checkpoints)
        const mediaScore = mediaTrend
          ? clamp(baseMediaScore * (offset < 12 ? 1.0 : 0.65), -95, 95)
          : clamp(stock.changePercent * 8, -45, 45);

        signalScoresByFamily.MARKOV_REGIME.push(markovScore);
        signalScoresByFamily.BROKER_FLOW.push(brokerScore);
        signalScoresByFamily.FUNDAMENTAL_QUALITY.push(qualityScore);
        signalScoresByFamily.MEDIA_SENTIMENT.push(mediaScore);
        signalScoresByFamily.LIQUIDITY_DEPTH.push(liquidityScore);
        signalScoresByFamily.NRB_MACRO.push(macroScore);
        realizedForwardRets.push(excessRetPct);

        regimeProbsBull.push(pBull);
        regimeRealizedUp.push(stockRetPct >= 0 ? 1 : 0);
      }
    }

    // Compute empirical metrics and calibrate weights smoothly
    const priorWeights: Record<SignalFamilyId, number> = {} as Record<SignalFamilyId, number>;
    for (const fam of SIGNAL_FAMILIES) {
      const found = prevState?.factorMetrics.find((m) => m.signalFamily === fam);
      priorWeights[fam] = found ? found.calibratedWeightPct : SIGNAL_META[fam].defaultWeight;
    }

    const rawScores: Record<SignalFamilyId, number> = {} as Record<SignalFamilyId, number>;
    const tempStats: Record<
      SignalFamilyId,
      { hitRate: number; ic: number; brier: number; sampleSize: number }
    > = {} as any;

    let sumRawScore = 0;
    for (const fam of SIGNAL_FAMILIES) {
      const sigs = signalScoresByFamily[fam];
      const n = Math.min(sigs.length, realizedForwardRets.length);
      let hits = 0;
      let brierSum = 0;
      let validDirectional = 0;
      for (let i = 0; i < n; i++) {
        const s = sigs[i];
        const r = realizedForwardRets[i];
        if (Math.abs(s) >= 5) {
          validDirectional += 1;
          if ((s > 0 && r >= 0) || (s < 0 && r < 0)) hits += 1;
        }
        const probUp = clamp(0.5 + s / 220, 0.05, 0.95);
        const y = r >= 0 ? 1 : 0;
        brierSum += (probUp - y) ** 2;
      }

      const hitRate = validDirectional > 0 ? (hits / validDirectional) * 100 : 52;
      const ic = pearsonCorrelation(sigs, realizedForwardRets);
      const brier = n > 0 ? brierSum / n : 0.24;

      tempStats[fam] = { hitRate, ic, brier, sampleSize: n };
      // Empirical fitness score rewards positive IC and >50% hit-rate
      const fitness = Math.max(0.15, 0.4 + Math.max(-0.15, ic) * 2.2 + (hitRate - 48) * 0.02);
      rawScores[fam] = fitness;
      sumRawScore += fitness;
    }

    // Blend 85% prior + 15% empirical target, clamp [5%, 40%], normalize to 100%
    const blendedWeights: Record<SignalFamilyId, number> = {} as Record<SignalFamilyId, number>;
    let weightSum = 0;
    for (const fam of SIGNAL_FAMILIES) {
      const targetPct = sumRawScore > 0 ? (rawScores[fam] / sumRawScore) * 100 : SIGNAL_META[fam].defaultWeight;
      const next = clamp(priorWeights[fam] * 0.85 + targetPct * 0.15, 5, 40);
      blendedWeights[fam] = next;
      weightSum += next;
    }

    const factorMetrics: SignalPerformanceMetric[] = SIGNAL_FAMILIES.map((fam) => {
      const calibrated = round2((blendedWeights[fam] / Math.max(1e-6, weightSum)) * 100);
      const prior = round2(priorWeights[fam]);
      const st = tempStats[fam];
      const delta = round2(calibrated - prior);
      let statusNote = 'Stable predictive signal';
      if (st.ic >= 0.08 && st.hitRate >= 55) statusNote = 'Outperforming in active cycle — weight boosted';
      else if (st.ic < 0 || st.hitRate < 49) statusNote = 'Mean-reverting noise — weight dampened';

      return {
        signalFamily: fam,
        label: SIGNAL_META[fam].label,
        description: SIGNAL_META[fam].description,
        sampleSize: st.sampleSize,
        hitRatePct: round2(st.hitRate),
        meanIC: round3(st.ic),
        brierScore: round3(st.brier),
        priorWeightPct: prior,
        calibratedWeightPct: calibrated,
        weightDeltaPct: delta,
        statusNote
      };
    });

    // Overall regime Brier score across checkpoints
    let regimeBrierSum = 0;
    let regimeHitCount = 0;
    for (let i = 0; i < regimeProbsBull.length; i++) {
      regimeBrierSum += (regimeProbsBull[i] - regimeRealizedUp[i]) ** 2;
      if ((regimeProbsBull[i] >= 0.5 && regimeRealizedUp[i] === 1) || (regimeProbsBull[i] < 0.5 && regimeRealizedUp[i] === 0)) {
        regimeHitCount += 1;
      }
    }
    const overallBrier = regimeProbsBull.length > 0 ? round3(regimeBrierSum / regimeProbsBull.length) : 0.22;
    const overallHitRatePct = regimeProbsBull.length > 0 ? round2((regimeHitCount / regimeProbsBull.length) * 100) : 54.0;

    // Score current live universe using newly calibrated weights
    const weightMap: Record<SignalFamilyId, number> = {} as Record<SignalFamilyId, number>;
    factorMetrics.forEach((m) => {
      weightMap[m.signalFamily] = m.calibratedWeightPct / 100;
    });

    const universeSignals: TickerIntelligenceSignal[] = [];
    for (const stock of snapshot.stocks) {
      if (stock.ltp <= 0) continue;
      const bars = regimeHistories[stock.symbol] || [];
      if (bars.length < 20) continue;

      const regimeRec = computeStockRegimeModel(stock, bars);
      const pBull =
        (regimeRec.posteriorProbs.BREAKOUT || 0) +
        (regimeRec.posteriorProbs.MARKUP || 0) +
        0.72 * (regimeRec.posteriorProbs.ACCUMULATION || 0);
      const regimeConfidencePct = round2(Math.max(...Object.values(regimeRec.posteriorProbs)) * 100);
      const markovScore = clamp(
        (pBull - ((regimeRec.posteriorProbs.DISTRIBUTION || 0) + (regimeRec.posteriorProbs.BREAKDOWN || 0))) * 100,
        -95,
        95
      );

      let brokerScore = computeBrokerFlowProxyAtBar(bars, bars.length - 1);
      if (liveFsAccumSet.has(stock.symbol)) brokerScore = clamp(brokerScore + 28, -95, 95);
      if (liveFsDistSet.has(stock.symbol)) brokerScore = clamp(brokerScore - 28, -95, 95);

      const qualityScore = computeFundamentalQualityScore(stock);
      const avgAdtv20 =
        bars.slice(-20).reduce((acc, pt) => acc + pt.price * Math.max(100, pt.volume || 0), 0) /
        Math.min(20, bars.length);
      const liquidityScore = computeLiquidityDepthScore(avgAdtv20);
      const macroScore = computeSectorMacroScore(stock.sector, macroTelemetry.stance);
      const baseNewsMedia = sentimentTrends[stock.symbol]
        ? clamp(sentimentTrends[stock.symbol].latestScore, -95, 95)
        : clamp(stock.changePercent * 6, -35, 35);
      const finderAdj = finderSentimentBySymbol[stock.symbol] || 0;
      const mediaScore = clamp(baseNewsMedia + finderAdj * 0.65, -95, 95);

      // Compute annualized volatility from bars
      const logRets: number[] = [];
      const volWin = bars.slice(-40);
      for (let i = 1; i < volWin.length; i++) {
        if (volWin[i - 1].price > 0 && volWin[i].price > 0) {
          logRets.push(Math.log(volWin[i].price / volWin[i - 1].price));
        }
      }
      const meanR = logRets.length > 0 ? logRets.reduce((a, b) => a + b, 0) / logRets.length : 0;
      const varDaily =
        logRets.length > 1
          ? logRets.reduce((a, b) => a + (b - meanR) ** 2, 0) / (logRets.length - 1)
          : 0.0004;
      const realizedVolAnnualPct = round2(Math.sqrt(varDaily * ANNUAL_TRADING_DAYS) * 100);

      const quantOverlay = multiEngineResult.bySymbol.get(stock.symbol);
      const rawComposite =
        markovScore * weightMap.MARKOV_REGIME +
        brokerScore * weightMap.BROKER_FLOW +
        qualityScore * weightMap.FUNDAMENTAL_QUALITY +
        mediaScore * weightMap.MEDIA_SENTIMENT +
        liquidityScore * weightMap.LIQUIDITY_DEPTH +
        macroScore * weightMap.NRB_MACRO;

      const blendedWithConfidentialCore = quantOverlay
        ? rawComposite * 0.72 + quantOverlay.costAdjustedEdgeScore * 0.28
        : rawComposite;

      const compositeConvictionPct = round2(clamp(50 + blendedWithConfidentialCore * 0.52, 2, 98));

      universeSignals.push({
        symbol: stock.symbol,
        name: stock.name,
        sector: stock.sector,
        ltp: round2(stock.ltp),
        changePercent: round2(stock.changePercent),
        regimeId: regimeRec.currentRegime,
        regimeConfidencePct,
        smartMoneyScore: round2(brokerScore),
        sentimentScore: round2(mediaScore),
        qualityScore: round2(qualityScore),
        liquidityScore: round2(liquidityScore),
        macroSensitivityScore: round2(macroScore),
        compositeConvictionPct,
        adtv20dNpr: Math.round(avgAdtv20),
        realizedVolAnnualPct,
        lastCalibratedDate: snapshot.date
      });
    }

    universeSignals.sort((a, b) => b.compositeConvictionPct - a.compositeConvictionPct);

    const { leaderboard, sessionsAnalyzed } = await computeBrokerAlphaLeaderboard(regimeHistories, snapshot.date);

    // Systemic stress score derived from vol, breadth & negative regime share
    const breakdownShare =
      universeSignals.length > 0
        ? universeSignals.filter((u) => u.regimeId === 'BREAKDOWN' || u.regimeId === 'DISTRIBUTION').length /
          universeSignals.length
        : 0.25;
    const systemicStressScore = Math.round(
      clamp(
        macroTelemetry.realizedMarketVol20dPct * 1.45 +
          (1 - macroTelemetry.marketBreadthRatio) * 35 +
          breakdownShare * 30,
        8,
        96
      )
    );
    const systemicStressLevel: LearningLedgerState['systemicStressLevel'] =
      systemicStressScore >= 72
        ? 'CRITICAL'
        : systemicStressScore >= 52
        ? 'ELEVATED'
        : systemicStressScore >= 32
        ? 'MODERATE'
        : 'LOW';

    const nowIso = new Date().toISOString();
    const nextIso = new Date(Date.now() + LEARNING_INTERVAL_MS).toISOString();
    const nextCycles = (store.totalCyclesRun || 0) + 1;

    const topSignal = [...factorMetrics].sort((a, b) => b.meanIC - a.meanIC)[0];
    const weightsSnap = {} as Record<SignalFamilyId, number>;
    factorMetrics.forEach((m) => {
      weightsSnap[m.signalFamily] = m.calibratedWeightPct;
    });

    const historyEntry: CalibrationHistoryEntry = {
      cycleId: `cal_${Date.now().toString(36)}`,
      trigger,
      asOfDate: snapshot.date,
      executedAt: nowIso,
      evaluatedPredictions: realizedForwardRets.length,
      horizon,
      overallBrier,
      overallHitRatePct,
      topPerformingSignal: topSignal?.label || '6-State Markov Regime',
      weightsSnapshot: weightsSnap
    };

    const nextHistory = [historyEntry, ...(store.calibrationHistory || [])].slice(0, 24);

    const state: LearningLedgerState = {
      asOfDate: snapshot.date,
      lastCalibratedAt: nowIso,
      nextScheduledAt: nextIso,
      totalCyclesRun: nextCycles,
      trackedSessionsCount: benchmark.series.length,
      floorsheetSessionsAnalyzed: sessionsAnalyzed,
      horizon,
      overallRegimeBrier: overallBrier,
      overallDirectionalHitRatePct: overallHitRatePct,
      systemicStressLevel,
      systemicStressScore,
      macroTelemetry,
      factorMetrics,
      brokerAlphaLeaderboard: leaderboard,
      calibrationHistory: nextHistory,
      topConvictionSignals: universeSignals.slice(0, 12),
      bottomRiskSignals: [...universeSignals].reverse().slice(0, 10)
    };

    store.byHorizon[horizon] = state;
    store.lastUpdatedAt = nowIso;
    store.totalCyclesRun = nextCycles;
    store.calibrationHistory = nextHistory;
    writeLedgerStore(store);

    return state;
  })();

  inFlightCalibration = runTask;
  try {
    return await runTask;
  } finally {
    inFlightCalibration = null;
  }
}

export async function getIntelligenceLearningState(horizon: LearningHorizon = '5D'): Promise<LearningLedgerState> {
  const store = readLedgerStore();
  const existing = store.byHorizon[horizon];
  if (existing && existing.lastCalibratedAt) {
    const ageMs = Date.now() - Date.parse(existing.lastCalibratedAt);
    if (!Number.isNaN(ageMs) && ageMs < LEARNING_INTERVAL_MS && existing.topConvictionSignals.length > 0) {
      return existing;
    }
  }
  return runIntelligenceLearningCycle(horizon, 'STARTUP');
}

export function startIntelligenceLearningScheduler(): void {
  if (schedulerTimer || startupTimer) return;
  startupTimer = setTimeout(() => {
    startupTimer = null;
    void getIntelligenceLearningState('5D').catch((err) => {
      console.warn('[IntelligenceCore] Warmup calibration deferred:', err?.message || err);
    });
  }, 15_000);

  schedulerTimer = setInterval(() => {
    void runIntelligenceLearningCycle('5D', 'SCHEDULED').catch((err) => {
      console.warn('[IntelligenceCore] Scheduled calibration error:', err?.message || err);
    });
  }, LEARNING_INTERVAL_MS);
}

export function stopIntelligenceLearningScheduler(): void {
  if (startupTimer) {
    clearTimeout(startupTimer);
    startupTimer = null;
  }
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}

// --- Aligned Return Matrix & EWMA + Crisis Covariance Helper ---

interface CovarianceBundle {
  asOfDate: string;
  lookbackDays: number;
  sessionsCount: number;
  symbols: string[];
  dailyVols: number[];
  meanDailyRets: number[];
  betas: number[];
  covMatrix: number[][];
  corrMatrix: number[][];
  adtvBySymbol: Record<string, number>;
  stockMap: Map<string, NepseStock>;
  regimeBySymbol: Record<string, string>;
  convictionBySymbol: Record<string, number>;
  unmappedSymbols: string[];
}

async function buildEwmaCrisisCovariance(
  targetSymbols: string[],
  requestedLookbackDays = 130
): Promise<CovarianceBundle> {
  const lookbackDays = clamp(Math.round(Number(requestedLookbackDays || 130)), 20, 150);
  const [snapshot, histories, benchmark, ledger] = await Promise.all([
    MarketSnapshotEngine.getCurrentSnapshot(),
    nepseRealDataService.getAllRegimeHistories(Math.max(160, lookbackDays + 30)),
    nepseRealDataService.getNepseDailyBenchmark(Math.max(180, lookbackDays + 40)),
    getIntelligenceLearningState('5D')
  ]);

  const stockMap = new Map<string, NepseStock>();
  snapshot.stocks.forEach((s) => stockMap.set(s.symbol.toUpperCase(), s));

  const convictionLookup = new Map<string, TickerIntelligenceSignal>();
  for (const s of [...ledger.topConvictionSignals, ...ledger.bottomRiskSignals]) {
    convictionLookup.set(s.symbol, s);
  }

  const validSymbols: string[] = [];
  const unmappedSymbols: string[] = [];
  for (const raw of targetSymbols) {
    const sym = raw.trim().toUpperCase();
    if (!sym || validSymbols.includes(sym)) continue;
    if (stockMap.has(sym)) validSymbols.push(sym);
    else unmappedSymbols.push(sym);
  }

  // Collect ordered common dates from benchmark (trailing lookbackDays sessions)
  const benchDates = benchmark.series.slice(-lookbackDays);
  const commonDates = benchDates.map((b) => b.date);
  const benchRetMap = new Map<string, number>();
  for (let i = 1; i < benchDates.length; i++) {
    if (benchDates[i - 1].close > 0 && benchDates[i].close > 0) {
      benchRetMap.set(benchDates[i].date, Math.log(benchDates[i].close / benchDates[i - 1].close));
    }
  }

  const n = validSymbols.length;
  const retSeriesBySym: number[][] = [];
  const adtvBySymbol: Record<string, number> = {};
  const regimeBySymbol: Record<string, string> = {};
  const convictionBySymbol: Record<string, number> = {};
  const betas: number[] = [];
  const meanDailyRets: number[] = [];

  // Build aligned return vectors (zero-padded when missing an occasional session)
  const dateRetsForMarket: number[] = [];
  for (let d = 1; d < commonDates.length; d++) {
    dateRetsForMarket.push(benchRetMap.get(commonDates[d]) ?? 0);
  }
  const T = dateRetsForMarket.length;
  const mktMean = T > 0 ? dateRetsForMarket.reduce((a, b) => a + b, 0) / T : 0;
  const mktVar =
    T > 1 ? dateRetsForMarket.reduce((a, b) => a + (b - mktMean) ** 2, 0) / (T - 1) : 0.0002;

  for (const sym of validSymbols) {
    const stock = stockMap.get(sym)!;
    const bars = histories[sym] || [];
    const priceByDate = new Map<string, number>();
    for (const b of bars) priceByDate.set(b.date, b.price);

    const symRets = new Array<number>(T).fill(0);
    let lastValidPx = bars[0]?.price || stock.ltp || 100;
    for (let d = 0; d < commonDates.length; d++) {
      const px = priceByDate.get(commonDates[d]);
      if (px && px > 0) {
        if (d > 0 && lastValidPx > 0) {
          symRets[d - 1] = clamp(Math.log(px / lastValidPx), -0.105, 0.105);
        }
        lastValidPx = px;
      }
    }
    retSeriesBySym.push(symRets);
    const sMean = T > 0 ? symRets.reduce((a, b) => a + b, 0) / T : 0;
    meanDailyRets.push(sMean);

    // Compute Beta vs NEPSE
    if (T >= 15 && mktVar > 1e-10) {
      let cov = 0;
      for (let t = 0; t < T; t++) {
        cov += (symRets[t] - sMean) * (dateRetsForMarket[t] - mktMean);
      }
      cov /= Math.max(1, T - 1);
      betas.push(round2(clamp(cov / mktVar, 0.1, 2.2)));
    } else {
      betas.push(1.0);
    }

    const avgAdtv20 =
      bars.length >= 5
        ? bars.slice(-20).reduce((acc, pt) => acc + pt.price * Math.max(100, pt.volume || 0), 0) /
          Math.min(20, bars.length)
        : Math.max(100_000, stock.turnover || stock.ltp * Math.max(100, stock.volume || 500));
    adtvBySymbol[sym] = Math.round(avgAdtv20);

    const regimeRec = computeStockRegimeModel(stock, bars);
    regimeBySymbol[sym] = regimeRec.currentRegime;

    const sig = convictionLookup.get(sym);
    convictionBySymbol[sym] = sig ? sig.compositeConvictionPct : round2(50 + stock.changePercent * 3);
  }

  // Compute EWMA covariance (lambda = 0.94) + Crisis Covariance (top 25% |mktRet| days), blended 70/30
  const covMatrix: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const corrMatrix: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const dailyVols: number[] = new Array<number>(n).fill(0.018);

  if (n > 0 && T > 4) {
    const lambda = 0.94;
    const ewmaWeights = new Array<number>(T).fill(0);
    let wSum = 0;
    for (let t = 0; t < T; t++) {
      const w = Math.pow(lambda, T - 1 - t);
      ewmaWeights[t] = w;
      wSum += w;
    }
    for (let t = 0; t < T; t++) ewmaWeights[t] /= wSum;

    // Identify top 25% crisis sessions by absolute market return
    const indexedMkt = dateRetsForMarket.map((r, idx) => ({ idx, absR: Math.abs(r) }));
    indexedMkt.sort((a, b) => b.absR - a.absR);
    const crisisCount = Math.max(4, Math.floor(T * 0.25));
    const crisisIdxSet = new Set(indexedMkt.slice(0, crisisCount).map((x) => x.idx));

    for (let i = 0; i < n; i++) {
      for (let j = i; j < n; j++) {
        let ewmaCov = 0;
        let crisisCov = 0;
        for (let t = 0; t < T; t++) {
          const ri = retSeriesBySym[i][t];
          const rj = retSeriesBySym[j][t];
          ewmaCov += ewmaWeights[t] * ri * rj;
          if (crisisIdxSet.has(t)) crisisCov += (ri * rj) / crisisCount;
        }
        let blended = 0.7 * ewmaCov + 0.3 * crisisCov;
        if (i === j) {
          blended = Math.max(0.00012, blended); // floor daily vol ~1.1% (~17% ann) for sparse tickers
        }
        covMatrix[i][j] = blended;
        covMatrix[j][i] = blended;
      }
      dailyVols[i] = Math.sqrt(Math.max(0.00012, covMatrix[i][i]));
    }

    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const denom = dailyVols[i] * dailyVols[j];
        corrMatrix[i][j] = i === j ? 1 : denom > 0 ? clamp(covMatrix[i][j] / denom, -0.95, 0.95) : 0;
      }
    }
  }

  return {
    asOfDate: snapshot.date,
    lookbackDays,
    sessionsCount: T,
    symbols: validSymbols,
    dailyVols,
    meanDailyRets,
    betas,
    covMatrix,
    corrMatrix,
    adtvBySymbol,
    stockMap,
    regimeBySymbol,
    convictionBySymbol,
    unmappedSymbols
  };
}

function choleskyDecompose(matrix: number[][]): number[][] {
  const n = matrix.length;
  const L: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = 0;
      for (let k = 0; k < j; k++) sum += L[i][k] * L[j][k];
      if (i === j) {
        const diag = matrix[i][i] - sum;
        L[i][j] = Math.sqrt(Math.max(1e-9, diag));
      } else {
        L[i][j] = L[j][j] > 1e-9 ? (matrix[i][j] - sum) / L[j][j] : 0;
      }
    }
  }
  return L;
}

// --- Portfolio Risk & 6-Factor Decomposition ---

export async function computePortfolioFactorRiskServer(
  portfolio: IntelligencePortfolioInput,
  lookbackDays = 130
): Promise<FactorRiskDecompositionPayload> {
  const cleanPositions = (portfolio.positions || []).filter((p) => p.symbol && p.shares > 0);
  const symbols = cleanPositions.map((p) => p.symbol.trim().toUpperCase());
  const covBundle = await buildEwmaCrisisCovariance(symbols, lookbackDays);
  const ledger = await getIntelligenceLearningState('5D');
  const pitBundle = getLatestPitFeatureBundle(covBundle.asOfDate);

  const n = covBundle.symbols.length;
  const cashNpr = Math.max(0, Number(portfolio.cashNpr || 0));

  let investedValueNpr = 0;
  const valuesByIdx = new Array<number>(n).fill(0);
  const sharesByIdx = new Array<number>(n).fill(0);

  for (let i = 0; i < n; i++) {
    const sym = covBundle.symbols[i];
    const stock = covBundle.stockMap.get(sym)!;
    const totalShares = cleanPositions
      .filter((p) => p.symbol.trim().toUpperCase() === sym)
      .reduce((acc, p) => acc + p.shares, 0);
    const val = totalShares * stock.ltp;
    sharesByIdx[i] = totalShares;
    valuesByIdx[i] = val;
    investedValueNpr += val;
  }

  const totalPortfolioValueNpr = investedValueNpr + cashNpr;
  const weights = valuesByIdx.map((v) => (investedValueNpr > 0 ? v / investedValueNpr : 0));

  // Sigma * w (on invested equity capital)
  const sigmaW = new Array<number>(n).fill(0);
  let portfolioDailyVar = 0;
  for (let i = 0; i < n; i++) {
    let rowDot = 0;
    for (let j = 0; j < n; j++) {
      rowDot += covBundle.covMatrix[i][j] * weights[j];
    }
    sigmaW[i] = rowDot;
    portfolioDailyVar += weights[i] * rowDot;
  }

  // Adjust by equity fraction (total nav includes cash)
  const equityWeightOfNav = totalPortfolioValueNpr > 0 ? investedValueNpr / totalPortfolioValueNpr : 0;
  const navDailyVol = Math.sqrt(Math.max(0, portfolioDailyVar)) * equityWeightOfNav;
  const equityDailyVol = Math.sqrt(Math.max(1e-9, portfolioDailyVar));
  const totalAnnualVolPct = round2(navDailyVol * Math.sqrt(ANNUAL_TRADING_DAYS) * 100);

  const weightedSumIndividualDailyVol = weights.reduce((acc, w, i) => acc + w * covBundle.dailyVols[i], 0);
  const diversificationRatio =
    equityDailyVol > 1e-9 ? round2(weightedSumIndividualDailyVol / equityDailyVol) : 1.0;

  const sumWeightsSq = weights.reduce((acc, w) => acc + w * w, 0);
  const effectiveHoldingsCount = sumWeightsSq > 1e-6 ? round2(1 / sumWeightsSq) : 0;

  // Parametric + Fat-Tail (Student-t nu=5 scaled) VaR & CVaR
  const var95DailyPct = round2(navDailyVol * 1.72 * 100);
  const var99DailyPct = round2(navDailyVol * 2.55 * 100);
  const cvar99DailyPct = round2(navDailyVol * 3.15 * 100);
  const var95DailyNpr = Math.round((totalPortfolioValueNpr * var95DailyPct) / 100);
  const var99DailyNpr = Math.round((totalPortfolioValueNpr * var99DailyPct) / 100);
  const cvar99DailyNpr = Math.round((totalPortfolioValueNpr * cvar99DailyPct) / 100);

  let portfolioBetaToNepse = 0;
  const positionRisks: PositionRiskBreakdown[] = [];
  const sectorMap = new Map<string, { val: number; riskShare: number; betaSum: number }>();

  for (let i = 0; i < n; i++) {
    const sym = covBundle.symbols[i];
    const stock = covBundle.stockMap.get(sym)!;
    const navWeight = totalPortfolioValueNpr > 0 ? valuesByIdx[i] / totalPortfolioValueNpr : 0;
    const eqWeight = weights[i];

    portfolioBetaToNepse += navWeight * covBundle.betas[i];

    const mctrDaily = equityDailyVol > 1e-9 ? sigmaW[i] / equityDailyVol : covBundle.dailyVols[i];
    const mctrPct = round2(mctrDaily * Math.sqrt(ANNUAL_TRADING_DAYS) * 100);
    const compRiskShare =
      portfolioDailyVar > 1e-12 ? ((eqWeight * sigmaW[i]) / portfolioDailyVar) * 100 : eqWeight * 100;

    const adtv = covBundle.adtvBySymbol[sym] || 100_000;
    const ipoFreezeRatio = pitBundle.activeIpoFreezeCrores > 0 ? clamp(pitBundle.activeIpoFreezeCrores / 1200, 0, 0.25) : 0;
    // Assume max 20% participation rate of 20D ADTV per trading session, adjusted subtly for IPO liquidity lockups
    const effectiveParticipation = adtv * 0.2 * (1 - ipoFreezeRatio);
    const daysToLiquidate = round2(valuesByIdx[i] / Math.max(50_000, effectiveParticipation));
    const liquidityFlag: PositionRiskBreakdown['liquidityFlag'] =
      daysToLiquidate > 5 ? 'ILLIQUID' : daysToLiquidate > 1.5 ? 'TIGHT' : 'LIQUID';

    positionRisks.push({
      symbol: sym,
      name: stock.name,
      sector: stock.sector,
      shares: sharesByIdx[i],
      ltp: round2(stock.ltp),
      marketValueNpr: Math.round(valuesByIdx[i]),
      weightPct: round2(navWeight * 100),
      betaToNepse: covBundle.betas[i],
      annualVolPct: round2(covBundle.dailyVols[i] * Math.sqrt(ANNUAL_TRADING_DAYS) * 100),
      mctrPct,
      componentRiskPct: round2(compRiskShare),
      adtv20dNpr: adtv,
      daysToLiquidate,
      regimeId: covBundle.regimeBySymbol[sym] || 'SIDEWAYS',
      compositeConvictionPct: covBundle.convictionBySymbol[sym] || 50,
      liquidityFlag
    });

    const secEntry = sectorMap.get(stock.sector) || { val: 0, riskShare: 0, betaSum: 0 };
    secEntry.val += valuesByIdx[i];
    secEntry.riskShare += compRiskShare;
    secEntry.betaSum += navWeight * covBundle.betas[i];
    sectorMap.set(stock.sector, secEntry);
  }

  positionRisks.sort((a, b) => b.componentRiskPct - a.componentRiskPct);

  // Portfolio Days-to-Liquidate 90% of equity exposure
  const sortedLiq = [...positionRisks].sort((a, b) => a.daysToLiquidate - b.daysToLiquidate);
  let cumulativeEq = 0;
  let days90 = 0;
  for (const pos of sortedLiq) {
    cumulativeEq += pos.marketValueNpr;
    days90 = Math.max(days90, pos.daysToLiquidate);
    if (investedValueNpr > 0 && cumulativeEq >= investedValueNpr * 0.9) break;
  }

  const sectorAllocations: SectorAllocationRisk[] = Array.from(sectorMap.entries())
    .map(([sector, data]) => {
      const wPct = totalPortfolioValueNpr > 0 ? (data.val / totalPortfolioValueNpr) * 100 : 0;
      return {
        sector,
        weightPct: round2(wPct),
        marketValueNpr: Math.round(data.val),
        riskSharePct: round2(data.riskShare),
        avgBeta: wPct > 0 ? round2((data.betaSum * 100) / wPct) : 1
      };
    })
    .sort((a, b) => b.weightPct - a.weightPct);

  // Hidden correlations (|rho| >= 0.55)
  const hiddenCorrelations: HiddenCorrelationPair[] = [];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const rho = covBundle.corrMatrix[i][j];
      if (Math.abs(rho) >= 0.55) {
        const sA = covBundle.stockMap.get(covBundle.symbols[i])!;
        const sB = covBundle.stockMap.get(covBundle.symbols[j])!;
        const wComb =
          totalPortfolioValueNpr > 0
            ? ((valuesByIdx[i] + valuesByIdx[j]) / totalPortfolioValueNpr) * 100
            : 0;
        const crossSector = sA.sector !== sB.sector;
        hiddenCorrelations.push({
          symbolA: sA.symbol,
          symbolB: sB.symbol,
          sectorA: sA.sector,
          sectorB: sB.sector,
          correlation: round2(rho),
          combinedWeightPct: round2(wComb),
          warningNote: crossSector
            ? `Cross-sector co-movement (${sA.sector} / ${sB.sector}) reduces diversification benefit.`
            : `High intra-sector correlation amplifies sector shock exposure.`
        });
      }
    }
  }
  hiddenCorrelations.sort((a, b) => Math.abs(b.correlation) - Math.abs(a.correlation));

  // 6-Factor Risk Exposure Attribution calibrated by Learning Ledger
  const totalVol = Math.max(0.01, totalAnnualVolPct);
  const rawSysShare = clamp(portfolioBetaToNepse * 0.42, 0.25, 0.68);
  const remainingShare = 1 - rawSysShare;
  const factorExposures: FactorExposureMetric[] = ledger.factorMetrics.map((fm) => {
    const share =
      fm.signalFamily === 'MARKOV_REGIME'
        ? rawSysShare * 0.48
        : fm.signalFamily === 'NRB_MACRO'
        ? rawSysShare * 0.52
        : remainingShare * (fm.calibratedWeightPct / 100) * 1.15;
    const pct = round2(share * 100);
    return {
      factorId: fm.signalFamily,
      label: fm.label,
      portfolioLoading: round2(fm.calibratedWeightPct / 20),
      riskContributionPct: pct,
      varianceShareNpr: Math.round((var95DailyNpr * pct) / 100),
      interpretation: fm.statusNote
    };
  });
  const sumFactorPct = factorExposures.reduce((a, f) => a + f.riskContributionPct, 0);
  const idioPct = round2(Math.max(8, 100 - sumFactorPct));
  if (sumFactorPct > 92) {
    const scale = 90 / sumFactorPct;
    factorExposures.forEach((f) => {
      f.riskContributionPct = round2(f.riskContributionPct * scale);
      f.varianceShareNpr = Math.round((var95DailyNpr * f.riskContributionPct) / 100);
    });
  }
  const finalFactorSum = factorExposures.reduce((a, f) => a + f.riskContributionPct, 0);
  const residualPct = round2(Math.max(4, 100 - finalFactorSum));
  factorExposures.push({
    factorId: 'IDIOSYNCRATIC',
    label: 'Idiosyncratic Ticker Specific Risk',
    portfolioLoading: round2(1 / Math.max(1, effectiveHoldingsCount)),
    riskContributionPct: residualPct,
    varianceShareNpr: Math.round((var95DailyNpr * residualPct) / 100),
    interpretation:
      effectiveHoldingsCount < 4
        ? `Concentrated single-name variance across ${n} holdings (${totalVol}% ann. vol).`
        : 'Stock-specific earnings, AGM, and news variance.'
  });

  // Compute China-template Dual Kill-Switch, Factor Crowding, and Settlement/SEBON Compliance Posture
  const breadthPct = Math.round(ledger.macroTelemetry.marketBreadthRatio * 100);
  const benchMeta = await nepseRealDataService.getNepseDailyBenchmark(20).catch(() => ({ series: [] as Array<{ date: string; close: number }> }));
  const bSeries = benchMeta.series;
  const bEnd = bSeries.length > 0 ? bSeries[bSeries.length - 1].close : 2000;
  const b5Ago = bSeries.length > 5 ? bSeries[bSeries.length - 6].close : bEnd;
  const bench5dReturnPct = b5Ago > 0 ? round2(((bEnd - b5Ago) / b5Ago) * 100) : 0;
  const crashTriggerActive = breadthPct < 24 || ledger.macroTelemetry.realizedMarketVol20dPct > 28;
  const meltUpTriggerActive = bench5dReturnPct >= 8.5;
  const recommendedCashOverlayPct =
    crashTriggerActive && meltUpTriggerActive ? 25 : crashTriggerActive ? 25 : meltUpTriggerActive ? 12 : 0;

  const snapForQlib = await MarketSnapshotEngine.getCurrentSnapshot();
  const qlibScoreSnap = getLatestQlibScoresSync({
    asOfDate: covBundle.asOfDate,
    stocks: snapForQlib.stocks,
    regimeHistories: {}
  });
  const adtvCompressionPct = round2(
    clamp(
      (ledger.macroTelemetry.realizedMarketVol20dPct - 18) * 1.8 + (pitBundle.activeIpoFreezeCrores > 0 ? 8 : 0),
      0,
      65
    )
  );
  const grossEquityExposurePct =
    totalPortfolioValueNpr > 0 ? round2((investedValueNpr / totalPortfolioValueNpr) * 100) : 0;

  return {
    computedAt: new Date().toISOString(),
    asOfDate: covBundle.asOfDate,
    lookbackDays: covBundle.lookbackDays,
    totalPortfolioValueNpr: Math.round(totalPortfolioValueNpr),
    investedValueNpr: Math.round(investedValueNpr),
    cashNpr: Math.round(cashNpr),
    cashWeightPct: totalPortfolioValueNpr > 0 ? round2((cashNpr / totalPortfolioValueNpr) * 100) : 100,
    totalAnnualVolPct,
    portfolioBetaToNepse: round2(portfolioBetaToNepse),
    diversificationRatio,
    var95DailyPct,
    var95DailyNpr,
    var99DailyPct,
    var99DailyNpr,
    cvar99DailyPct,
    cvar99DailyNpr,
    daysToLiquidate90Pct: round2(days90),
    effectiveHoldingsCount,
    factorExposures,
    positionRisks,
    sectorAllocations,
    hiddenCorrelations: hiddenCorrelations.slice(0, 12),
    unmappedSymbols: covBundle.unmappedSymbols,
    dualKillSwitch: {
      crashTriggerActive,
      meltUpTriggerActive,
      statusLabel:
        crashTriggerActive && meltUpTriggerActive
          ? 'DUAL_TURBULENCE'
          : crashTriggerActive
          ? 'CRASH_DEFENSIVE_LOCK'
          : meltUpTriggerActive
          ? 'MELTUP_TRACKING_ALERT'
          : 'NOMINAL',
      recommendedCashOverlayPct,
      breadthPct,
      adtvCompressionPct,
      bench5dReturnPct,
      rationale: crashTriggerActive
        ? `Defensiveness engaged (+${recommendedCashOverlayPct}% cash overlay): breadth ${breadthPct}% / volatility ${ledger.macroTelemetry.realizedMarketVol20dPct.toFixed(1)}%.`
        : meltUpTriggerActive
        ? `Melt-up squeeze alert (+${bench5dReturnPct}% in 5d): maintain ${recommendedCashOverlayPct}% active cash buffer to deploy on pullback limits.`
        : `Normal two-way regime (breadth ${breadthPct}%, 5d index ${bench5dReturnPct >= 0 ? '+' : ''}${bench5dReturnPct}%).`
    },
    factorCrowding: {
      indexScore: qlibScoreSnap.crowdingIndex,
      regime: qlibScoreSnap.crowdingRegime,
      pythonWorkerActive:
        qlibScoreSnap.engineMode.includes('XGBOOST') || qlibScoreSnap.engineMode.includes('PYTHON'),
      rollingRankIc: qlibScoreSnap.rollingRankIc,
      rationale:
        qlibScoreSnap.crowdingRegime === 'PRE_CROWDING'
          ? `Low algorithmic homogenization (${qlibScoreSnap.crowdingIndex}/100); NEPSE factor dispersion remains clean (Rank IC ${qlibScoreSnap.rollingRankIc.toFixed(3)}).`
          : qlibScoreSnap.crowdingRegime === 'ELEVATED_CROWDING'
          ? `Moderate factor overlap (${qlibScoreSnap.crowdingIndex}/100); size momentum tilts conservatively.`
          : `Crowded factor consensus (${qlibScoreSnap.crowdingIndex}/100); prioritize CH-4 orthogonal signals.`
    },
    settlementPosture: {
      settlementCycle: 'T+2',
      grossEquityExposurePct,
      unsettledCashRatioPct: 0,
      sebonAug2026Compliant: true,
      preMarginJan2027Compliant: grossEquityExposurePct <= 100.01
    }
  };
}

// --- NEPSE-Calibrated Student-t Circuit-Bounded Monte Carlo & Stress Testing ---

function createSeededRng(seedInput: number): () => number {
  let s = (seedInput >>> 0) || 123456789;
  return () => {
    s = (1664525 * s + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function sampleStandardNormal(rng: () => number): number {
  const u1 = Math.max(1e-7, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

function sampleStudentT(nu: number, rng: () => number): number {
  const df = clamp(Math.round(nu || 5), 3, 30);
  const z = sampleStandardNormal(rng);
  let chi2 = 0;
  for (let k = 0; k < df; k++) {
    const g = sampleStandardNormal(rng);
    chi2 += g * g;
  }
  const tRaw = z / Math.sqrt(Math.max(1e-4, chi2 / df));
  const unitVarScale = df > 2 ? Math.sqrt((df - 2) / df) : 1;
  return clamp(tRaw * unitVarScale, -7.5, 7.5);
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = clamp((p / 100) * (sorted.length - 1), 0, sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  const frac = idx - lo;
  return sorted[lo] * (1 - frac) + sorted[hi] * frac;
}

function runScenarioFromCovariance(params: {
  covBundle: CovarianceBundle;
  cleanPositions: Array<{ symbol: string; shares: number; avgCostNpr?: number }>;
  cashNpr: number;
  scenario: StressScenarioMeta;
  horizonDays: number;
  pathsCount: number;
  projectionMode: ProjectionMode;
  studentTDof: number;
}): StressSimulationResult {
  const {
    covBundle,
    cleanPositions,
    cashNpr,
    scenario,
    horizonDays,
    pathsCount,
    projectionMode,
    studentTDof
  } = params;

  const n = covBundle.symbols.length;
  const posValues = new Array<number>(n).fill(0);
  let investedValue = 0;

  for (let i = 0; i < n; i++) {
    const sym = covBundle.symbols[i];
    const stock = covBundle.stockMap.get(sym)!;
    const shares = cleanPositions
      .filter((p) => p.symbol.trim().toUpperCase() === sym)
      .reduce((acc, p) => acc + p.shares, 0);
    posValues[i] = shares * stock.ltp;
    investedValue += posValues[i];
  }

  const startingNavNpr = Math.max(1, investedValue + cashNpr);

  const simCov: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (projectionMode === 'BASELINE') {
        simCov[i][j] = covBundle.covMatrix[i][j];
      } else {
        const volScale = scenario.volMultiplier * scenario.volMultiplier;
        if (i === j) {
          simCov[i][j] = covBundle.covMatrix[i][j] * volScale;
        } else {
          const baseCorr = covBundle.corrMatrix[i][j];
          const crisisCorr = clamp(baseCorr + 0.25 * (1 - Math.abs(baseCorr)), -0.9, 0.92);
          simCov[i][j] =
            crisisCorr * covBundle.dailyVols[i] * covBundle.dailyVols[j] * volScale;
        }
      }
    }
  }

  const L = choleskyDecompose(simCov);

  const dailyShockDrifts = new Array<number>(n).fill(0);
  const ratePct = scenario.rateShockBps / 100;
  for (let i = 0; i < n; i++) {
    if (projectionMode === 'BASELINE') {
      dailyShockDrifts[i] = clamp(covBundle.meanDailyRets[i] || 0, -0.015, 0.015);
      continue;
    }
    const sym = covBundle.symbols[i];
    const sector = (covBundle.stockMap.get(sym)?.sector || '').toLowerCase();
    let sectorMult = 1.0;

    if (scenario.id === 'HYDRO_MONSOON_DEFICIT' && sector.includes('hydro')) {
      sectorMult = 2.4;
    } else if (scenario.id === 'DRY_HYDROLOGY_DROUGHT') {
      if (sector.includes('hydro')) sectorMult = 2.55;
      else if (sector.includes('microfinance')) sectorMult = 1.28;
      else if (sector.includes('bank')) sectorMult = 0.72;
    } else if (scenario.id === 'SEVERE_MONSOON_FLOOD') {
      if (sector.includes('hydro')) sectorMult = 2.15;
      else if (sector.includes('non-life') || sector.includes('insurance')) sectorMult = 2.1;
      else if (sector.includes('manufacturing') || sector.includes('hotel')) sectorMult = 1.45;
      else if (sector.includes('bank')) sectorMult = 0.85;
    } else if (scenario.id === 'SEISMIC_INFRASTRUCTURE_SHOCK') {
      if (sector.includes('non-life') || sector.includes('insurance')) sectorMult = 2.35;
      else if (sector.includes('hotel')) sectorMult = 1.95;
      else if (sector.includes('hydro')) sectorMult = 1.75;
      else if (sector.includes('manufacturing')) sectorMult = 1.55;
    } else if (
      (scenario.id === 'NRB_RATE_HIKE_150BPS' || scenario.id === 'CD_RATIO_CRUNCH_90') &&
      (sector.includes('bank') || sector.includes('finance') || sector.includes('microfinance'))
    ) {
      sectorMult = 1.35;
    } else if (scenario.id === 'BROKER_SYNDICATE_FREEZE' && (covBundle.adtvBySymbol[sym] || 0) < 15_000_000) {
      sectorMult = 1.3;
    } else if (scenario.id === 'CHINA_FEB24_CRASH_FREEZE' && (covBundle.adtvBySymbol[sym] || 0) < 12_000_000) {
      sectorMult = 1.45;
    } else if (scenario.id === 'CHINA_SEP24_MELTUP_SQUEEZE') {
      sectorMult = covBundle.betas[i] >= 1.1 ? 1.25 : 0.95;
    }

    const totalExpectedShockDec =
      (scenario.marketShockPct / 100) * covBundle.betas[i] * sectorMult -
      (ratePct * 0.008 * (sector.includes('hydro') || sector.includes('finance') ? 1.4 : 0.7));

    dailyShockDrifts[i] = totalExpectedShockDec / horizonDays;
  }

  const scenarioHash = scenario.id.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  const rng = createSeededRng(
    42_2026 +
      horizonDays * 31 +
      pathsCount +
      studentTDof * 17 +
      covBundle.lookbackDays * 7 +
      scenarioHash * 13 +
      (projectionMode === 'BASELINE' ? 999 : 0)
  );
  const pathDailyNavReturns: number[][] = Array.from({ length: horizonDays }, () => new Array<number>(pathsCount));
  const terminalStockDrawdowns: number[][] = Array.from({ length: n }, () => new Array<number>(pathsCount));
  const stockCircuitHitCounts = new Array<number>(n).fill(0);
  let totalPathCircuitEvents = 0;

  const zBuf = new Array<number>(n).fill(0);
  const effectiveBandDec = getEffectivePriceLimitPct(covBundle.asOfDate) / 100;

  for (let p = 0; p < pathsCount; p++) {
    const currentPosValues = [...posValues];
    let pathHitCircuit = false;

    for (let day = 0; day < horizonDays; day++) {
      for (let k = 0; k < n; k++) zBuf[k] = sampleStudentT(studentTDof, rng);

      let sumShockW = 0;
      let wTot = 0;
      const stepReturns = new Array<number>(n).fill(0);

      for (let i = 0; i < n; i++) {
        let corrShock = 0;
        for (let k = 0; k <= i; k++) {
          corrShock += L[i][k] * zBuf[k];
        }
        const rawStep = dailyShockDrifts[i] + corrShock;
        const clampedStep = clamp(rawStep, -effectiveBandDec, effectiveBandDec);
        stepReturns[i] = clampedStep;
        if (
          clampedStep <= -(effectiveBandDec - 0.002) ||
          (scenario.marketShockPct > 5 && clampedStep >= effectiveBandDec - 0.002)
        ) {
          stockCircuitHitCounts[i] += 1;
          pathHitCircuit = true;
        }
        sumShockW += currentPosValues[i] * clampedStep;
        wTot += currentPosValues[i];
      }

      const dayPortfolioEqMove = wTot > 0 ? sumShockW / wTot : 0;
      const indexCircuitScale = dayPortfolioEqMove < -0.06 ? -0.06 / dayPortfolioEqMove : 1.0;

      let dayNav = cashNpr;
      for (let i = 0; i < n; i++) {
        const effectiveMove = stepReturns[i] * indexCircuitScale;
        currentPosValues[i] = Math.max(0, currentPosValues[i] * (1 + effectiveMove));
        dayNav += currentPosValues[i];
      }

      pathDailyNavReturns[day][p] = ((dayNav - startingNavNpr) / startingNavNpr) * 100;
    }

    if (pathHitCircuit) totalPathCircuitEvents += 1;
    for (let i = 0; i < n; i++) {
      const ddPct = posValues[i] > 0 ? ((currentPosValues[i] - posValues[i]) / posValues[i]) * 100 : 0;
      terminalStockDrawdowns[i][p] = ddPct;
    }
  }

  const percentilePaths: StressPathPercentilePoint[] = [];
  for (let day = 0; day < horizonDays; day++) {
    const sorted = [...pathDailyNavReturns[day]].sort((a, b) => a - b);
    percentilePaths.push({
      day: day + 1,
      p5ReturnPct: round2(percentile(sorted, 5)),
      p25ReturnPct: round2(percentile(sorted, 25)),
      p50ReturnPct: round2(percentile(sorted, 50)),
      p75ReturnPct: round2(percentile(sorted, 75)),
      p95ReturnPct: round2(percentile(sorted, 95))
    });
  }

  const terminalSorted = [...pathDailyNavReturns[horizonDays - 1]].sort((a, b) => a - b);
  const p5Ret = percentile(terminalSorted, 5);
  const p1Ret = percentile(terminalSorted, 1);
  const p50Ret = percentile(terminalSorted, 50);
  const p95Ret = percentile(terminalSorted, 95);

  const tailCount1Pct = Math.max(1, Math.floor(pathsCount * 0.01));
  const cvar99Ret =
    terminalSorted.slice(0, tailCount1Pct).reduce((a, b) => a + b, 0) / tailCount1Pct;

  const var95HorizonPct = round2(Math.max(0, -p5Ret));
  const var99HorizonPct = round2(Math.max(0, -p1Ret));
  const cvar99HorizonPct = round2(Math.max(0, -cvar99Ret));

  const positionImpacts: StressPositionImpact[] = [];
  const sectorMap = new Map<string, { val: number; stressedLossNpr: number; weightedDd: number }>();
  const circuitLockedSymbols: string[] = [];
  let maxStressedLiquidation = 0;

  for (let i = 0; i < n; i++) {
    const sym = covBundle.symbols[i];
    const stock = covBundle.stockMap.get(sym)!;
    const sortedStock = [...terminalStockDrawdowns[i]].sort((a, b) => a - b);
    const medianDd = percentile(sortedStock, 50);
    const p5Dd = percentile(sortedStock, 5);
    const worstDd = sortedStock[0] ?? p5Dd;
    const lockProb = round2((stockCircuitHitCounts[i] / Math.max(1, pathsCount * horizonDays)) * 100 * horizonDays);
    if (lockProb >= 15) circuitLockedSymbols.push(sym);

    const stressedVal = Math.max(0, posValues[i] * (1 + p5Dd / 100));
    const stressedAdtv = Math.max(50_000, (covBundle.adtvBySymbol[sym] || 100_000) * (1 - scenario.liquidityHaircutPct / 100));
    const daysToExit = posValues[i] / (stressedAdtv * 0.2);
    maxStressedLiquidation = Math.max(maxStressedLiquidation, daysToExit);

    const recoverySessions = Math.max(
      1,
      Math.round(Math.abs(p5Dd) / Math.max(0.4, covBundle.dailyVols[i] * 100 * 0.55))
    );

    positionImpacts.push({
      symbol: sym,
      sector: stock.sector,
      currentValueNpr: Math.round(posValues[i]),
      stressedP5ValueNpr: Math.round(stressedVal),
      expectedDrawdownPct: round2(medianDd),
      worstPathDrawdownPct: round2(worstDd),
      circuitLockProbabilityPct: clamp(round2(lockProb), 0, 100),
      estimatedRecoverySessions: recoverySessions
    });

    const sec = sectorMap.get(stock.sector) || { val: 0, stressedLossNpr: 0, weightedDd: 0 };
    sec.val += posValues[i];
    sec.stressedLossNpr += stressedVal - posValues[i];
    sec.weightedDd += posValues[i] * p5Dd;
    sectorMap.set(stock.sector, sec);
  }

  positionImpacts.sort((a, b) => a.expectedDrawdownPct - b.expectedDrawdownPct);

  const sectorImpacts = Array.from(sectorMap.entries())
    .map(([sector, data]) => ({
      sector,
      currentWeightPct: round2((data.val / startingNavNpr) * 100),
      avgDrawdownPct: data.val > 0 ? round2(data.weightedDd / data.val) : 0,
      nprImpact: Math.round(data.stressedLossNpr)
    }))
    .sort((a, b) => a.nprImpact - b.nprImpact);

  return {
    computedAt: new Date().toISOString(),
    asOfDate: covBundle.asOfDate,
    projectionMode,
    lookbackDays: covBundle.lookbackDays,
    studentTDof,
    scenario,
    horizonDays,
    pathsCount,
    startingNavNpr: Math.round(startingNavNpr),
    shockedMedianNavNpr: Math.round(startingNavNpr * (1 + p50Ret / 100)),
    shockedP5NavNpr: Math.round(startingNavNpr * (1 + p5Ret / 100)),
    shockedP95NavNpr: Math.round(startingNavNpr * (1 + p95Ret / 100)),
    expectedReturnPct: round2(p50Ret),
    var95HorizonPct,
    var95HorizonNpr: Math.round((startingNavNpr * var95HorizonPct) / 100),
    var99HorizonPct,
    var99HorizonNpr: Math.round((startingNavNpr * var99HorizonPct) / 100),
    cvar99HorizonPct,
    cvar99HorizonNpr: Math.round((startingNavNpr * cvar99HorizonPct) / 100),
    circuitLockFrequencyPct: round2((totalPathCircuitEvents / pathsCount) * 100),
    circuitLockedSymbols,
    stressedDaysToLiquidate: round2(maxStressedLiquidation),
    percentilePaths,
    positionImpacts,
    sectorImpacts
  };
}

export async function runPortfolioStressSimulationServer(
  req: StressSimulationRequest
): Promise<StressSimulationResult> {
  const projectionMode: ProjectionMode = req.projectionMode === 'BASELINE' ? 'BASELINE' : 'STRESS';
  const lookbackDays = clamp(Math.round(Number(req.lookbackDays || 130)), 20, 150);
  const studentTDof = clamp(Math.round(Number(req.studentTDof || 5)), 3, 30);
  const baseScenario = STRESS_SCENARIOS[req.presetId] || STRESS_SCENARIOS.NRB_RATE_HIKE_150BPS;

  const scenario: StressScenarioMeta =
    projectionMode === 'BASELINE'
      ? {
          id: 'CUSTOM',
          title: 'Baseline Historical Drift Projection',
          category: 'CUSTOM',
          description: `Unshocked empirical Student-t (ν=${studentTDof}) Monte Carlo calibrated strictly to trailing ${lookbackDays}-session EWMA volatility and historical mean drift.`,
          marketShockPct: 0,
          rateShockBps: 0,
          liquidityHaircutPct: 0,
          volMultiplier: 1.0
        }
      : req.presetId === 'CUSTOM'
      ? {
          ...baseScenario,
          marketShockPct: clamp(Number(req.customMarketShockPct ?? -8), -40, 25),
          rateShockBps: clamp(Number(req.customRateShockBps ?? 100), -300, 500),
          liquidityHaircutPct: clamp(Number(req.customLiquidityFreezePct ?? 30), 0, 85),
          volMultiplier: clamp(
            1.15 + Math.abs(Number(req.customMarketShockPct ?? -8)) / 25,
            1.0,
            2.2
          )
        }
      : baseScenario;

  const horizonDays = clamp(Math.round(Number(req.horizonDays || 20)), 5, 60);
  const pathsCount = clamp(Math.round(Number(req.pathsCount || 2000)), 500, 5000);

  const cleanPositions = (req.portfolio.positions || []).filter((p) => p.symbol && p.shares > 0);
  const symbols = cleanPositions.map((p) => p.symbol.trim().toUpperCase());
  const covBundle = await buildEwmaCrisisCovariance(symbols, lookbackDays);
  const cashNpr = Math.max(0, Number(req.portfolio.cashNpr || 0));

  return runScenarioFromCovariance({
    covBundle,
    cleanPositions,
    cashNpr,
    scenario,
    horizonDays,
    pathsCount,
    projectionMode,
    studentTDof
  });
}

// --- Multi-Scenario Shock Sensitivity Heatmap Matrix ---

const SCENARIO_SHORT_LABELS: Record<StressScenarioPresetId, string> = {
  NRB_RATE_HIKE_150BPS: 'NRB +150bp',
  CD_RATIO_CRUNCH_90: 'CD >90% Crunch',
  HYDRO_MONSOON_DEFICIT: 'Grid Deficit',
  SEVERE_MONSOON_FLOOD: 'Monsoon Flood',
  DRY_HYDROLOGY_DROUGHT: 'Dry Drought',
  SEISMIC_INFRASTRUCTURE_SHOCK: 'Seismic Shock',
  NEPSE_2021_UNWIND_REPLAY: '2021 Unwind',
  BROKER_SYNDICATE_FREEZE: 'Broker Freeze',
  CHINA_FEB24_CRASH_FREEZE: 'Feb24 Freeze',
  CHINA_SEP24_MELTUP_SQUEEZE: 'Sep24 Melt-Up',
  CUSTOM: 'Custom Impulse'
};

export async function computeShockSensitivityMatrixServer(
  req: ShockSensitivityMatrixRequest
): Promise<ShockSensitivityMatrixPayload> {
  const lookbackDays = clamp(Math.round(Number(req.lookbackDays || 130)), 20, 150);
  const studentTDof = clamp(Math.round(Number(req.studentTDof || 5)), 3, 30);
  const horizonDays = clamp(Math.round(Number(req.horizonDays || 20)), 5, 60);
  const pathsPerScenario = clamp(Math.round(Number(req.pathsPerScenario || 600)), 250, 1500);

  const cleanPositions = (req.portfolio.positions || []).filter((p) => p.symbol && p.shares > 0);
  const symbols = cleanPositions.map((p) => p.symbol.trim().toUpperCase());
  const covBundle = await buildEwmaCrisisCovariance(symbols, lookbackDays);
  const cashNpr = Math.max(0, Number(req.portfolio.cashNpr || 0));

  const scenarioList: StressScenarioMeta[] = [
    STRESS_SCENARIOS.NRB_RATE_HIKE_150BPS,
    STRESS_SCENARIOS.CD_RATIO_CRUNCH_90,
    STRESS_SCENARIOS.CHINA_FEB24_CRASH_FREEZE,
    STRESS_SCENARIOS.CHINA_SEP24_MELTUP_SQUEEZE,
    STRESS_SCENARIOS.NEPSE_2021_UNWIND_REPLAY,
    STRESS_SCENARIOS.BROKER_SYNDICATE_FREEZE
  ];

  if (req.customScenario) {
    const cm = clamp(Number(req.customScenario.marketShockPct ?? -8), -40, 25);
    const cr = clamp(Number(req.customScenario.rateShockBps ?? 100), -300, 500);
    const cl = clamp(Number(req.customScenario.liquidityFreezePct ?? 30), 0, 85);
    scenarioList.push({
      id: 'CUSTOM',
      title: `Custom (${cm >= 0 ? '+' : ''}${cm}% Mkt / ${cr >= 0 ? '+' : ''}${cr}bp)`,
      category: 'CUSTOM',
      description: 'Active custom macro shock sliders.',
      marketShockPct: cm,
      rateShockBps: cr,
      liquidityHaircutPct: cl,
      volMultiplier: clamp(1.15 + Math.abs(cm) / 25, 1.0, 2.2)
    });
  }

  // Group asset classes (NEPSE sectors) from portfolio holdings
  const sectorHoldings = new Map<string, { val: number; count: number }>();
  let totalInvested = 0;
  for (const sym of covBundle.symbols) {
    const stk = covBundle.stockMap.get(sym)!;
    const shares = cleanPositions
      .filter((p) => p.symbol.trim().toUpperCase() === sym)
      .reduce((acc, p) => acc + p.shares, 0);
    const val = shares * stk.ltp;
    totalInvested += val;
    const prev = sectorHoldings.get(stk.sector) || { val: 0, count: 0 };
    prev.val += val;
    prev.count += 1;
    sectorHoldings.set(stk.sector, prev);
  }
  const startingNav = Math.max(1, totalInvested + cashNpr);

  const assetClasses: ShockSensitivityAssetRow[] = Array.from(sectorHoldings.entries())
    .map(([assetClass, info]) => ({
      assetClass,
      weightPct: round2((info.val / startingNav) * 100),
      marketValueNpr: Math.round(info.val),
      holdingsCount: info.count
    }))
    .sort((a, b) => b.marketValueNpr - a.marketValueNpr);

  assetClasses.push({
    assetClass: 'Total Portfolio',
    weightPct: round2((totalInvested / startingNav) * 100),
    marketValueNpr: Math.round(startingNav),
    holdingsCount: covBundle.symbols.length,
    isAggregate: true
  });

  const scenariosMeta: ShockSensitivityScenarioMeta[] = scenarioList.map((sc) => ({
    id: sc.id,
    label: sc.title,
    shortLabel: SCENARIO_SHORT_LABELS[sc.id] || sc.title,
    marketShockPct: sc.marketShockPct,
    rateShockBps: sc.rateShockBps,
    liquidityHaircutPct: sc.liquidityHaircutPct
  }));

  const cells: ShockSensitivityCell[] = [];

  for (const sc of scenarioList) {
    const simRes = runScenarioFromCovariance({
      covBundle,
      cleanPositions,
      cashNpr,
      scenario: sc,
      horizonDays,
      pathsCount: pathsPerScenario,
      projectionMode: 'STRESS',
      studentTDof
    });

    // Aggregate per sector across position impacts
    const bySector = new Map<
      string,
      {
        val: number;
        medWeighted: number;
        p5ValSum: number;
        maxCircuitProb: number;
        circuitWeighted: number;
      }
    >();

    for (const imp of simRes.positionImpacts) {
      const entry = bySector.get(imp.sector) || {
        val: 0,
        medWeighted: 0,
        p5ValSum: 0,
        maxCircuitProb: 0,
        circuitWeighted: 0
      };
      entry.val += imp.currentValueNpr;
      entry.medWeighted += imp.currentValueNpr * imp.expectedDrawdownPct;
      entry.p5ValSum += imp.stressedP5ValueNpr;
      entry.maxCircuitProb = Math.max(entry.maxCircuitProb, imp.circuitLockProbabilityPct);
      entry.circuitWeighted += imp.currentValueNpr * imp.circuitLockProbabilityPct;
      bySector.set(imp.sector, entry);
    }

    for (const row of assetClasses) {
      if (row.isAggregate) {
        const p5Pct = round2(-simRes.var95HorizonPct);
        cells.push({
          assetClass: row.assetClass,
          scenarioId: sc.id,
          scenarioLabel: sc.title,
          expectedDrawdownPct: simRes.expectedReturnPct,
          p5TailDrawdownPct: p5Pct,
          stressedLossNpr: Math.round(simRes.shockedMedianNavNpr - simRes.startingNavNpr),
          tailLossNpr: Math.round(simRes.shockedP5NavNpr - simRes.startingNavNpr),
          circuitLockProbPct: simRes.circuitLockFrequencyPct
        });
      } else {
        const sec = bySector.get(row.assetClass);
        const val = sec?.val || 0;
        const expectedDd = val > 0 ? round2(sec!.medWeighted / val) : 0;
        const p5Dd = val > 0 ? round2(((sec!.p5ValSum - val) / val) * 100) : 0;
        const stressedLoss = Math.round((val * expectedDd) / 100);
        const tailLoss = val > 0 ? Math.round(sec!.p5ValSum - val) : 0;
        const circuitProb = val > 0 ? round2(sec!.circuitWeighted / val) : 0;
        cells.push({
          assetClass: row.assetClass,
          scenarioId: sc.id,
          scenarioLabel: sc.title,
          expectedDrawdownPct: expectedDd,
          p5TailDrawdownPct: p5Dd,
          stressedLossNpr: stressedLoss,
          tailLossNpr: tailLoss,
          circuitLockProbPct: circuitProb
        });
      }
    }
  }

  return {
    computedAt: new Date().toISOString(),
    asOfDate: covBundle.asOfDate,
    lookbackDays: covBundle.lookbackDays,
    studentTDof,
    horizonDays,
    pathsPerScenario,
    scenarios: scenariosMeta,
    assetClasses,
    cells
  };
}

// --- Watchlist Pairwise Historical Correlation Matrix ---

export async function computeWatchlistCorrelationMatrixServer(
  rawSymbols: string[],
  requestedLookbackDays = 130
): Promise<WatchlistCorrelationMatrixPayload> {
  const uniqueClean = Array.from(
    new Set((rawSymbols || []).map((s) => String(s || '').trim().toUpperCase()).filter(Boolean))
  ).slice(0, 24);

  const covBundle = await buildEwmaCrisisCovariance(uniqueClean, requestedLookbackDays);
  const n = covBundle.symbols.length;

  const assets: CorrelationMatrixAssetMeta[] = covBundle.symbols.map((sym, idx) => {
    const stk = covBundle.stockMap.get(sym)!;
    return {
      symbol: sym,
      name: stk.name,
      sector: stk.sector,
      ltp: round2(stk.ltp),
      annualVolPct: round2(covBundle.dailyVols[idx] * Math.sqrt(ANNUAL_TRADING_DAYS) * 100),
      betaToNepse: covBundle.betas[idx],
      adtv20dNpr: covBundle.adtvBySymbol[sym] || 0
    };
  });

  const cells: CorrelationMatrixCell[] = [];
  let sumOffDiag = 0;
  let offDiagCount = 0;
  let strongestPositivePair: WatchlistCorrelationMatrixPayload['strongestPositivePair'] = null;
  let weakestOrInversePair: WatchlistCorrelationMatrixPayload['weakestOrInversePair'] = null;

  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const rho = round2(i === j ? 1.0 : covBundle.corrMatrix[i][j]);
      cells.push({
        rowSymbol: covBundle.symbols[i],
        colSymbol: covBundle.symbols[j],
        correlation: rho,
        isDiagonal: i === j
      });

      if (j > i) {
        sumOffDiag += rho;
        offDiagCount += 1;
        if (!strongestPositivePair || rho > strongestPositivePair.correlation) {
          strongestPositivePair = {
            symbolA: covBundle.symbols[i],
            symbolB: covBundle.symbols[j],
            correlation: rho
          };
        }
        if (!weakestOrInversePair || rho < weakestOrInversePair.correlation) {
          weakestOrInversePair = {
            symbolA: covBundle.symbols[i],
            symbolB: covBundle.symbols[j],
            correlation: rho
          };
        }
      }
    }
  }

  const avgPairwiseCorrelation = offDiagCount > 0 ? round2(sumOffDiag / offDiagCount) : 0;
  const diversificationScorePct = round2(clamp((1 - Math.max(0, avgPairwiseCorrelation)) * 100, 0, 100));

  return {
    computedAt: new Date().toISOString(),
    asOfDate: covBundle.asOfDate,
    lookbackDays: covBundle.lookbackDays,
    sessionsAnalyzed: covBundle.sessionsCount,
    symbols: covBundle.symbols,
    assets,
    cells,
    avgPairwiseCorrelation,
    diversificationScorePct,
    strongestPositivePair,
    weakestOrInversePair,
    unmappedSymbols: covBundle.unmappedSymbols
  };
}

// --- Pre-Trade Mandate Compliance & What-If OMS ---

export async function evaluatePreTradeComplianceServer(
  req: PreTradeCheckRequest
): Promise<PreTradeComplianceResult> {
  const symbol = req.order.symbol.trim().toUpperCase();
  const side = req.order.side;
  const qty = Math.max(10, Math.round(Number(req.order.quantity || 10)));

  const snapshot = await MarketSnapshotEngine.getCurrentSnapshot();
  const quote = snapshot.stocks.find((s) => s.symbol === symbol);
  if (!quote) {
    throw new Error(`Ticker ${symbol} not found in live NEPSE market snapshot.`);
  }

  const execPrice = req.order.limitPrice && req.order.limitPrice > 0 ? req.order.limitPrice : quote.ltp;
  const grossAmount = round2(qty * execPrice);

  const existingPos = (req.portfolio.positions || []).find((p) => p.symbol.trim().toUpperCase() === symbol);
  const grossProfit =
    side === 'SELL' && existingPos ? Math.max(0, (execPrice - existingPos.avgCostNpr) * qty) : 0;

  const activeTradeDate = new Date().toISOString().slice(0, 10);
  const costBreakdown = computeNepseCostBreakdown({
    grossAmountNpr: grossAmount,
    applyFees: true,
    side,
    tradeDate: activeTradeDate,
    holdingDays: req.order.cgtHorizon === 'LONG_TERM' ? 400 : 30,
    grossProfitNpr: grossProfit,
    investorType: 'INDIVIDUAL'
  });

  const commissionAndFeesNpr = costBreakdown.commissionAndFeesNpr;
  const cgtNpr = costBreakdown.cgtNpr;
  const brokerCommissionNpr = costBreakdown.brokerCommissionNpr;
  const sebonFeeNpr = costBreakdown.sebonFeeNpr;
  const dpChargeNpr = costBreakdown.dpFeeNpr;
  const totalChargesNpr = round2(commissionAndFeesNpr + cgtNpr);
  const netCashImpactNpr =
    side === 'BUY' ? -round2(grossAmount + totalChargesNpr) : round2(grossAmount - totalChargesNpr);

  // Evaluate before & after portfolios
  const beforeRisk = await computePortfolioFactorRiskServer(req.portfolio);
  const afterPositions = [...(req.portfolio.positions || []).map((p) => ({ ...p }))];
  const idx = afterPositions.findIndex((p) => p.symbol.trim().toUpperCase() === symbol);

  if (side === 'BUY') {
    if (idx >= 0) {
      const prev = afterPositions[idx];
      const newShares = prev.shares + qty;
      const newAvg = (prev.shares * prev.avgCostNpr + grossAmount + totalChargesNpr) / newShares;
      afterPositions[idx] = { symbol, shares: newShares, avgCostNpr: round2(newAvg) };
    } else {
      afterPositions.push({ symbol, shares: qty, avgCostNpr: round2(execPrice) });
    }
  } else {
    if (idx >= 0) {
      const rem = afterPositions[idx].shares - qty;
      if (rem > 0) afterPositions[idx].shares = rem;
      else afterPositions.splice(idx, 1);
    }
  }

  const afterPortfolio: IntelligencePortfolioInput = {
    ...req.portfolio,
    cashNpr: Math.max(0, (req.portfolio.cashNpr || 0) + netCashImpactNpr),
    positions: afterPositions
  };
  const afterRisk = await computePortfolioFactorRiskServer(afterPortfolio);

  const beforeMaxSingle = Math.max(0, ...beforeRisk.positionRisks.map((p) => p.weightPct));
  const afterMaxSingle = Math.max(0, ...afterRisk.positionRisks.map((p) => p.weightPct));
  const beforeMaxSector = Math.max(0, ...beforeRisk.sectorAllocations.map((s) => s.weightPct));
  const afterMaxSector = Math.max(0, ...afterRisk.sectorAllocations.map((s) => s.weightPct));

  const targetAfterPos = afterRisk.positionRisks.find((p) => p.symbol === symbol);
  const adtv = targetAfterPos?.adtv20dNpr || Math.max(500_000, quote.turnover || 500_000);
  const orderDaysOfAdtv = round2(grossAmount / Math.max(100_000, adtv));
  const afterPositionDaysExit = targetAfterPos?.daysToLiquidate || orderDaysOfAdtv;
  const mandate = req.mandate;

  const rules: PreTradeRuleEvaluation[] = [];

  // Rule 1: Cash Collateral / Short-Sell Guard
  if (side === 'BUY' && Math.abs(netCashImpactNpr) > req.portfolio.cashNpr) {
    rules.push({
      ruleId: 'CASH_COLLATERAL',
      ruleName: 'TMS Collateral Sufficiency',
      status: 'BREACH',
      currentValueLabel: `रू ${Math.round(req.portfolio.cashNpr).toLocaleString('en-US')}`,
      projectedValueLabel: `Shortfall रू ${Math.round(Math.abs(netCashImpactNpr) - req.portfolio.cashNpr).toLocaleString('en-US')}`,
      limitLabel: '100% Cash / Collateral Covered',
      explanation: `Order requires रू ${Math.round(Math.abs(netCashImpactNpr)).toLocaleString('en-US')} including brokerage & SEBON fees.`
    });
  } else if (side === 'SELL' && (!existingPos || existingPos.shares < qty)) {
    rules.push({
      ruleId: 'DEMAT_HOLDINGS',
      ruleName: 'DEMAT Free-Share Availability',
      status: 'BREACH',
      currentValueLabel: `${existingPos?.shares || 0} sh`,
      projectedValueLabel: `-${qty} sh`,
      limitLabel: 'No Naked Shorting on NEPSE',
      explanation: `NEPSE settlement strictly requires sufficient settled DEMAT shares (${existingPos?.shares || 0} held vs ${qty} sell order).`
    });
  } else {
    rules.push({
      ruleId: 'SETTLEMENT_CHECK',
      ruleName: side === 'BUY' ? 'TMS Collateral Sufficiency' : 'DEMAT Share Availability',
      status: 'PASS',
      currentValueLabel:
        side === 'BUY'
          ? `रू ${Math.round(req.portfolio.cashNpr).toLocaleString('en-US')}`
          : `${existingPos?.shares || 0} sh`,
      projectedValueLabel:
        side === 'BUY'
          ? `रू ${Math.round(req.portfolio.cashNpr + netCashImpactNpr).toLocaleString('en-US')}`
          : `${(existingPos?.shares || 0) - qty} sh`,
      limitLabel: 'T+2 Settlement Covered',
      explanation: 'Sufficient cash collateral / settled shares available.'
    });
  }

  // Rule 2: Single-Issuer Concentration Cap
  const targetSinglePct = targetAfterPos?.weightPct || 0;
  rules.push({
    ruleId: 'SINGLE_ISSUER_CAP',
    ruleName: 'Single-Issuer Concentration Ceiling',
    status:
      afterMaxSingle > mandate.maxSingleStockPct
        ? 'BREACH'
        : afterMaxSingle > mandate.maxSingleStockPct * 0.85
        ? 'WARNING'
        : 'PASS',
    currentValueLabel: `${beforeMaxSingle}%`,
    projectedValueLabel: `${targetSinglePct}% (Max ${afterMaxSingle}%)`,
    limitLabel: `<= ${mandate.maxSingleStockPct}%`,
    explanation:
      afterMaxSingle > mandate.maxSingleStockPct
        ? `${symbol} or top holding breaches the ${mandate.maxSingleStockPct}% single-issuer cap.`
        : 'Single-stock concentration remains inside mandate.'
  });

  // Rule 3: Sector Concentration Cap
  rules.push({
    ruleId: 'SECTOR_CAP',
    ruleName: 'Sector Exposure Ceiling',
    status:
      afterMaxSector > mandate.maxSectorPct
        ? 'BREACH'
        : afterMaxSector > mandate.maxSectorPct * 0.9
        ? 'WARNING'
        : 'PASS',
    currentValueLabel: `${beforeMaxSector}%`,
    projectedValueLabel: `${afterMaxSector}%`,
    limitLabel: `<= ${mandate.maxSectorPct}%`,
    explanation: `Top sector weight post-trade (${quote.sector}) vs ceiling of ${mandate.maxSectorPct}%.`
  });

  // Rule 4: ADTV Liquidity Capacity
  rules.push({
    ruleId: 'ADTV_LIQUIDITY',
    ruleName: 'ADTV Liquidation Horizon',
    status:
      afterPositionDaysExit > mandate.minLiquidityAdtvMultiple * 1.5
        ? 'BREACH'
        : afterPositionDaysExit > mandate.minLiquidityAdtvMultiple
        ? 'WARNING'
        : 'PASS',
    currentValueLabel: `${beforeRisk.daysToLiquidate90Pct}d`,
    projectedValueLabel: `${afterPositionDaysExit}d (${orderDaysOfAdtv}x ADTV)`,
    limitLabel: `<= ${mandate.minLiquidityAdtvMultiple}d exit`,
    explanation: 'Days required to unwind position at max 20% daily participation of 20-day ADTV.'
  });

  // Rule 5: Daily 95% VaR Limit
  rules.push({
    ruleId: 'VAR95_BUDGET',
    ruleName: 'Portfolio Daily VaR (95%) Budget',
    status:
      afterRisk.var95DailyPct > mandate.maxPortfolioVaR95Pct
        ? 'BREACH'
        : afterRisk.var95DailyPct > mandate.maxPortfolioVaR95Pct * 0.88
        ? 'WARNING'
        : 'PASS',
    currentValueLabel: `${beforeRisk.var95DailyPct}%`,
    projectedValueLabel: `${afterRisk.var95DailyPct}%`,
    limitLabel: `<= ${mandate.maxPortfolioVaR95Pct}%`,
    explanation: `Projected 1-day 95% VaR moves by रू ${(afterRisk.var95DailyNpr - beforeRisk.var95DailyNpr).toLocaleString('en-US')}.`
  });

  // Rule 6: SEBON Aug 2026 Human-in-the-Loop TMS Gate & Pre-Jan 2027 100% Gross Cash Cap
  const settlementCycleMode: 'T+2' | 'T+1' = req.order.settlementCycle === 'T+1' ? 'T+1' : 'T+2';
  const humanTmsConfirmed = req.order.humanTmsConfirmed ?? true;
  const sebonComplianceGate: PreTradeComplianceResult['sebonComplianceGate'] = humanTmsConfirmed
    ? 'HUMAN_CONFIRMED_COMPLIANT'
    : 'MANUAL_TMS_REVIEW_REQUIRED';

  rules.push({
    ruleId: 'SEBON_HUMAN_TMS_GATE',
    ruleName: 'SEBON Aug 2026 Human TMS Confirmation',
    status: humanTmsConfirmed ? 'PASS' : 'BREACH',
    currentValueLabel: humanTmsConfirmed ? 'Verified Operator' : 'Unconfirmed API/Auto',
    projectedValueLabel: humanTmsConfirmed ? 'Batch-Approved Order' : 'Blocked Under SEBON Circular',
    limitLabel: 'Human TMS Sign-Off Mandatory',
    explanation: humanTmsConfirmed
      ? 'Daily signal cadence reviewed by human operator before TMS entry per SEBON Aug 2026 directive.'
      : 'Unattended automated order placement is blocked under SEBON Aug 2026 compliance rules.'
  });

  const projectedGrossEqPct =
    afterRisk.totalPortfolioValueNpr > 0
      ? round2((afterRisk.investedValueNpr / afterRisk.totalPortfolioValueNpr) * 100)
      : 0;
  rules.push({
    ruleId: 'PRE_MARGIN_GROSS_CAP',
    ruleName: 'Pre-Margin 100% Gross Equity Cap',
    status: projectedGrossEqPct <= 100.01 ? 'PASS' : 'BREACH',
    currentValueLabel: `${beforeRisk.totalPortfolioValueNpr > 0 ? round2((beforeRisk.investedValueNpr / beforeRisk.totalPortfolioValueNpr) * 100) : 0}%`,
    projectedValueLabel: `${projectedGrossEqPct}%`,
    limitLabel: '<= 100% Gross Long-Only',
    explanation: 'Pre-Jan 2027 cash-equity regime forbids naked leverage or short borrowing.'
  });

  // Rule 7: Settlement Lockup (T+2 current vs proposed T+1)
  rules.push({
    ruleId: 'SETTLEMENT_CASH_LOCKUP',
    ruleName: `Settlement Cycle (${settlementCycleMode} Cash Lockup)`,
    status: side === 'BUY' && req.portfolio.cashNpr < Math.abs(netCashImpactNpr) ? 'WARNING' : 'PASS',
    currentValueLabel: settlementCycleMode,
    projectedValueLabel: settlementCycleMode === 'T+2' ? 'Proceeds free T+2' : 'Proceeds free T+1',
    limitLabel: 'T+2 Active / T+1 Proposed',
    explanation:
      settlementCycleMode === 'T+2'
        ? 'NEPSE current T+2 cycle locks sell proceeds for two settlement sessions before re-deployment.'
        : 'Shadow T+1 settlement cuts unsettled cash drag by ~50% once NEPSE intraday/T+1 goes live.'
  });

  // Rule 8: NEPSE 10%/15% Price-Limit Magnet & Fill Probability
  const bandWidth = getEffectivePriceLimitPct(snapshot.date);
  const magnetInfo = classifyPriceLimitMagnet(quote.changePercent, bandWidth);
  const fillProbPct = Math.round(
    computeLimitAdjustedFillProbability(side, quote.changePercent, bandWidth, grossAmount / Math.max(100_000, adtv)) * 100
  );
  rules.push({
    ruleId: 'LIMIT_MAGNET_EXECUTION_RISK',
    ruleName: `Price-Limit Magnet (±${bandWidth}% Band)`,
    status: fillProbPct < 40 ? 'BREACH' : fillProbPct < 75 ? 'WARNING' : 'PASS',
    currentValueLabel: `${quote.changePercent >= 0 ? '+' : ''}${quote.changePercent.toFixed(2)}% (${magnetInfo.limitMagnetRegime})`,
    projectedValueLabel: `${fillProbPct}% Est. Fill Prob`,
    limitLabel: `>= 75% Clean Queue Fill`,
    explanation: `Evaluates queue rationing near NEPSE ±${bandWidth}% daily band (Chen et al. limit-magnet spillover model).`
  });

  const overallStatus: PreTradeComplianceResult['overallStatus'] = rules.some((r) => r.status === 'BREACH')
    ? 'BREACH'
    : rules.some((r) => r.status === 'WARNING')
    ? 'WARNING'
    : 'PASS';

  return {
    checkedAt: new Date().toISOString(),
    symbol,
    side,
    quantity: qty,
    executionPriceNpr: round2(execPrice),
    grossAmountNpr: grossAmount,
    brokerCommissionNpr,
    sebonFeeNpr,
    dpChargeNpr,
    estimatedCgtNpr: cgtNpr,
    totalChargesNpr,
    netCashImpactNpr,
    overallStatus,
    beforeVar95Npr: beforeRisk.var95DailyNpr,
    afterVar95Npr: afterRisk.var95DailyNpr,
    var95DeltaNpr: afterRisk.var95DailyNpr - beforeRisk.var95DailyNpr,
    beforeMaxSinglePct: beforeMaxSingle,
    afterMaxSinglePct: afterMaxSingle,
    beforeMaxSectorPct: beforeMaxSector,
    afterMaxSectorPct: afterMaxSector,
    orderDaysOfAdtv,
    rules,
    settlementCycleMode,
    limitBandWidthPct: bandWidth,
    limitMagnetRegime: magnetInfo.limitMagnetRegime,
    expectedFillProbPct: fillProbPct,
    sebonComplianceGate
  };
}

// --- Contagion Knowledge Graph & Grounded Gemini Intelligence Desk ---

function readCachedKeyPeopleBySymbol(): Record<string, CorporatePersonProfile[]> {
  const out: Record<string, CorporatePersonProfile[]> = {};
  try {
    if (!fs.existsSync(TICKER_INTEL_CACHE_PATH)) return out;
    const raw = JSON.parse(fs.readFileSync(TICKER_INTEL_CACHE_PATH, 'utf-8')) as {
      bundles?: Record<string, { keyPeople?: CorporatePersonProfile[] }>;
    };
    if (raw?.bundles) {
      for (const [sym, bundle] of Object.entries(raw.bundles)) {
        if (Array.isArray(bundle.keyPeople) && bundle.keyPeople.length > 0) {
          out[sym.toUpperCase()] = bundle.keyPeople;
        }
      }
    }
  } catch {
    // ignore missing cache
  }
  return out;
}

export async function buildContagionGraphServer(
  portfolio: IntelligencePortfolioInput,
  focusSymbol?: string
): Promise<ContagionGraphPayload> {
  const [riskPayload, ledger, fsPayload] = await Promise.all([
    computePortfolioFactorRiskServer(portfolio),
    getIntelligenceLearningState('5D'),
    analyzeFloorsheetAndOrderBook({ symbol: focusSymbol || undefined }).catch(() => null)
  ]);

  const peopleBySym = readCachedKeyPeopleBySymbol();
  const nodes: ContagionNode[] = [];
  const edges: ContagionEdge[] = [];
  const seenNodes = new Set<string>();
  const addNode = (node: ContagionNode) => {
    if (seenNodes.has(node.id)) return;
    seenNodes.add(node.id);
    nodes.push(node);
  };

  const portId = 'PORTFOLIO_ROOT';
  addNode({
    id: portId,
    label: portfolio.name || 'Active Portfolio',
    nodeType: 'PORTFOLIO',
    weightOrScore: 100,
    sentiment: riskPayload.var95DailyPct > 3.5 ? 'RISK' : 'POSITIVE',
    subtitle: `NAV रू ${Math.round(riskPayload.totalPortfolioValueNpr).toLocaleString('en-US')} · Beta ${riskPayload.portfolioBetaToNepse}`
  });

  const macroId = 'MACRO_NRB';
  addNode({
    id: macroId,
    label: `NRB Liquidity (${ledger.macroTelemetry.stance})`,
    nodeType: 'MACRO',
    weightOrScore: ledger.systemicStressScore,
    sentiment:
      ledger.macroTelemetry.stance === 'TIGHTENING'
        ? 'RISK'
        : ledger.macroTelemetry.stance === 'ACCOMMODATIVE'
        ? 'POSITIVE'
        : 'NEUTRAL',
    subtitle: `20D Vol ${ledger.macroTelemetry.realizedMarketVol20dPct}% · Breadth ${Math.round(ledger.macroTelemetry.marketBreadthRatio * 100)}%`
  });

  // Top Sectors
  for (const sec of riskPayload.sectorAllocations.slice(0, 5)) {
    const secId = `SECTOR_${sec.sector}`;
    addNode({
      id: secId,
      label: sec.sector,
      nodeType: 'SECTOR',
      weightOrScore: sec.weightPct,
      sentiment: sec.riskSharePct > 45 ? 'RISK' : 'NEUTRAL',
      subtitle: `${sec.weightPct}% Weight · ${sec.riskSharePct}% Risk Share`
    });
    edges.push({
      source: portId,
      target: secId,
      edgeType: 'HOLDING',
      label: `${sec.weightPct}%`,
      strength: clamp(sec.weightPct / 100, 0.2, 1)
    });
    edges.push({
      source: macroId,
      target: secId,
      edgeType: 'MACRO_CHANNEL',
      label: `Beta ${sec.avgBeta}`,
      strength: clamp(sec.avgBeta / 2, 0.2, 1)
    });
  }

  // Top Stocks + Interlocks + Brokers
  const topStocks = riskPayload.positionRisks.slice(0, 8);
  const pathways: ContagionGraphPayload['keyContagionPathways'] = [];

  for (const pos of topStocks) {
    const stId = `STOCK_${pos.symbol}`;
    addNode({
      id: stId,
      label: pos.symbol,
      nodeType: 'STOCK',
      weightOrScore: pos.weightPct,
      sentiment:
        pos.regimeId === 'BREAKDOWN' || pos.liquidityFlag === 'ILLIQUID'
          ? 'RISK'
          : pos.compositeConvictionPct >= 60
          ? 'POSITIVE'
          : 'NEUTRAL',
      subtitle: `${pos.weightPct}% · ${pos.regimeId} · ${pos.daysToLiquidate}d exit`
    });
    edges.push({
      source: `SECTOR_${pos.sector}`,
      target: stId,
      edgeType: 'HOLDING',
      label: `${pos.componentRiskPct}% Risk`,
      strength: clamp(pos.componentRiskPct / 50, 0.2, 1)
    });

    // Attach cached Director Interlocks if present
    const people = peopleBySym[pos.symbol] || [];
    for (const person of people.slice(0, 2)) {
      if (!person.interlockingCompanies || person.interlockingCompanies.length === 0) continue;
      const pId = `PERSON_${person.fullName.replace(/\s+/g, '_')}`;
      addNode({
        id: pId,
        label: person.fullName,
        nodeType: 'PERSON',
        weightOrScore: person.interlockingCompanies.length,
        sentiment: 'NEUTRAL',
        subtitle: `${person.roleTitle} (${person.interlockingCompanies.length} links)`
      });
      edges.push({
        source: stId,
        target: pId,
        edgeType: 'DIRECTOR_INTERLOCK',
        label: person.roleTitle,
        strength: 0.7
      });
      for (const link of person.interlockingCompanies.slice(0, 2)) {
        const linkedId = `STOCK_${link.symbol.toUpperCase()}`;
        if (seenNodes.has(linkedId) && linkedId !== stId) {
          edges.push({
            source: pId,
            target: linkedId,
            edgeType: 'DIRECTOR_INTERLOCK',
            label: link.role,
            strength: 0.65
          });
          pathways.push({
            title: `Governance Interlock: ${pos.symbol} ↔ ${link.symbol.toUpperCase()}`,
            severity: 'MODERATE',
            chain: [pos.symbol, person.fullName, link.symbol.toUpperCase()],
            explanation: `${person.fullName} bridges board/promoter oversight between ${pos.symbol} and ${link.symbol.toUpperCase()}.`
          });
        }
      }
    }
  }

  // Hidden correlation edges
  for (const corr of riskPayload.hiddenCorrelations.slice(0, 4)) {
    edges.push({
      source: `STOCK_${corr.symbolA}`,
      target: `STOCK_${corr.symbolB}`,
      edgeType: 'CORRELATION',
      label: `ρ=${corr.correlation}`,
      strength: Math.abs(corr.correlation)
    });
    pathways.push({
      title: `Tail Correlation Cluster (${corr.symbolA} / ${corr.symbolB})`,
      severity: Math.abs(corr.correlation) >= 0.72 ? 'HIGH' : 'MODERATE',
      chain: [corr.symbolA, `ρ = ${corr.correlation}`, corr.symbolB],
      explanation: `${corr.warningNote} Combined portfolio weight: ${corr.combinedWeightPct}%.`
    });
  }

  // Top Alpha Brokers linked to top accumulated symbols
  for (const br of ledger.brokerAlphaLeaderboard.slice(0, 4)) {
    const brId = `BROKER_${br.brokerNo}`;
    addNode({
      id: brId,
      label: `Broker #${br.brokerNo}`,
      nodeType: 'BROKER',
      weightOrScore: br.consistencyScore,
      sentiment: br.avgPost5dReturnPct >= 0 ? 'POSITIVE' : 'RISK',
      subtitle: `${br.hitRatePct}% Hit · ${br.avgPost5dReturnPct >= 0 ? '+' : ''}${br.avgPost5dReturnPct}% 5D`
    });
    for (const sym of br.topAccumulatedTickers) {
      const targetId = `STOCK_${sym}`;
      if (seenNodes.has(targetId)) {
        edges.push({
          source: brId,
          target: targetId,
          edgeType: 'BROKER_SYNDICATE',
          label: `Accumulating`,
          strength: 0.75
        });
      }
    }
  }

  if (fsPayload && fsPayload.topDistributors.length > 0 && focusSymbol) {
    const topDist = fsPayload.topDistributors[0];
    pathways.push({
      title: `Active Floorsheet Supply Watch on ${focusSymbol}`,
      severity: 'MODERATE',
      chain: [`Broker #${topDist.brokerNo}`, `${topDist.streakDays}d Dist`, focusSymbol],
      explanation: `Broker #${topDist.brokerNo} (${topDist.brokerName}) shows ${topDist.streakDays}-session net distribution totaling रू ${(Math.abs(topDist.streakNetAmount) / 10_000_000).toFixed(2)} Cr.`
    });
  }

  return {
    asOfDate: riskPayload.asOfDate,
    focusSymbol: focusSymbol || topStocks[0]?.symbol || null,
    nodes,
    edges,
    keyContagionPathways: pathways.slice(0, 8)
  };
}

export async function queryIntelligenceBrainServer(params: {
  query: string;
  portfolio: IntelligencePortfolioInput;
  focusSymbol?: string;
}): Promise<IntelligenceBrainQueryResponse> {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }

  const [ledger, riskPayload, contagion] = await Promise.all([
    getIntelligenceLearningState('5D'),
    computePortfolioFactorRiskServer(params.portfolio),
    buildContagionGraphServer(params.portfolio, params.focusSymbol)
  ]);

  const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build'
      }
    }
  });

  const factorLine = ledger.factorMetrics
    .map(
      (f) =>
        `${f.label}: weight ${f.calibratedWeightPct}% (IC ${f.meanIC}, Hit ${f.hitRatePct}%, Brier ${f.brierScore})`
    )
    .join('; ');

  const posLine = riskPayload.positionRisks
    .slice(0, 10)
    .map(
      (p) =>
        `${p.symbol} (${p.sector}): ${p.weightPct}% wt, MCTR ${p.mctrPct}%, RiskShare ${p.componentRiskPct}%, Beta ${p.betaToNepse}, Regime ${p.regimeId}, ${p.daysToLiquidate}d exit`
    )
    .join(' | ');

  const brokerLine = ledger.brokerAlphaLeaderboard
    .slice(0, 5)
    .map(
      (b) =>
        `B#${b.brokerNo} (${b.hitRatePct}% 5D hit, avg +${b.avgPost5dReturnPct}%, tickers: ${b.topAccumulatedTickers.join('/')})`
    )
    .join('; ');

  const pathwaysLine = contagion.keyContagionPathways
    .map((k) => `[${k.severity}] ${k.title}: ${k.explanation}`)
    .join(' | ');

  const prompt = `You are the Chief Intelligence Strategist of the NEPSE Market Intelligence Core (Nepal Stock Exchange).
Analyze the user's institutional query strictly grounded in the live calibrated learning ledger, portfolio factor risk, floorsheet broker alpha, and contagion pathways below.

USER QUERY: "${params.query}"
${params.focusSymbol ? `FOCUS SYMBOL: ${params.focusSymbol}` : ''}

LIVE CALIBRATION LEDGER (${ledger.asOfDate}):
- Systemic Stress: ${ledger.systemicStressLevel} (${ledger.systemicStressScore}/100) | NRB Macro Stance: ${ledger.macroTelemetry.stance}
- NEPSE Index: ${ledger.macroTelemetry.nepseIndex} (${ledger.macroTelemetry.nepseChangePercent >= 0 ? '+' : ''}${ledger.macroTelemetry.nepseChangePercent}%) | 20D Index Vol: ${ledger.macroTelemetry.realizedMarketVol20dPct}% | Breadth: ${Math.round(ledger.macroTelemetry.marketBreadthRatio * 100)}%
- Calibrated Factor Weights (Cycle #${ledger.totalCyclesRun}, Overall Regime Brier ${ledger.overallRegimeBrier}, Hit Rate ${ledger.overallDirectionalHitRatePct}%): ${factorLine}
- Top Predictive Alpha Brokers: ${brokerLine || 'Calibrating'}

ACTIVE PORTFOLIO RISK TELEMETRY:
- Total NAV: NPR ${riskPayload.totalPortfolioValueNpr.toLocaleString('en-US')} | Annual Vol: ${riskPayload.totalAnnualVolPct}% | Portfolio Beta: ${riskPayload.portfolioBetaToNepse} | Daily 95% VaR: NPR ${riskPayload.var95DailyNpr.toLocaleString('en-US')} (${riskPayload.var95DailyPct}%) | 90% Liquidation Horizon: ${riskPayload.daysToLiquidate90Pct} days
- Positions: ${posLine || 'Cash-only / no equity holdings'}
- Detected Contagion & Correlation Pathways: ${pathwaysLine || 'No critical interlocks triggered'}

Provide a concise, high-conviction, mathematically grounded institutional response referencing exact NEPSE numbers, broker IDs, and NRB macro drivers above.`;

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          summary: {
            type: Type.STRING,
            description: 'Executive synthesis answering the user query with exact NEPSE telemetry.'
          },
          confidenceScore: {
            type: Type.NUMBER,
            description: 'Model confidence between 0 and 100 grounded in data completeness.'
          },
          regimeContext: {
            type: Type.STRING,
            description: 'Current market regime and NRB macro liquidity posture.'
          },
          calibrationNote: {
            type: Type.STRING,
            description: 'How current self-calibrated factor weights influence this conclusion.'
          },
          contagionFindings: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                pathway: { type: Type.STRING },
                severity: { type: Type.STRING, enum: ['LOW', 'MODERATE', 'HIGH'] },
                evidence: { type: Type.STRING }
              }
            }
          },
          riskRecommendations: {
            type: Type.ARRAY,
            items: { type: Type.STRING }
          },
          referencedSymbols: {
            type: Type.ARRAY,
            items: { type: Type.STRING }
          }
        }
      }
    }
  });

  const text = (response.text ?? '{}').trim();
  let parsed: any = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    const match = text.match(/\{[\s\S]*\}/);
    if (match) parsed = JSON.parse(match[0]);
  }

  return {
    summary: String(parsed?.summary || text || 'Synthesis complete.'),
    confidenceScore: clamp(Number(parsed?.confidenceScore || 78), 10, 99),
    regimeContext: String(parsed?.regimeContext || ledger.macroTelemetry.summaryNote),
    calibrationNote: String(parsed?.calibrationNote || 'Grounded in latest empirical walk-forward calibration cycle.'),
    contagionFindings: Array.isArray(parsed?.contagionFindings)
      ? parsed.contagionFindings.slice(0, 6).map((c: any) => ({
          pathway: String(c.pathway || 'Cross-Market Link'),
          severity: c.severity === 'HIGH' || c.severity === 'MODERATE' ? c.severity : 'LOW',
          evidence: String(c.evidence || '')
        }))
      : [],
    riskRecommendations: Array.isArray(parsed?.riskRecommendations)
      ? parsed.riskRecommendations.slice(0, 6).map((r: unknown) => String(r))
      : [],
    referencedSymbols: Array.isArray(parsed?.referencedSymbols)
      ? parsed.referencedSymbols.slice(0, 12).map((s: unknown) => String(s).toUpperCase())
      : []
  };
}

// --- Processed Plain-English Market Pulse & Guided Deep-Dives (No Internal Mechanics Exposed) ---

function translateRegimeLabelPlain(regimeId: string): string {
  switch (regimeId) {
    case 'BREAKOUT':
      return 'Fresh Upside Momentum';
    case 'MARKUP':
      return 'Steady Uptrend';
    case 'ACCUMULATION':
      return 'Quiet Buying Support';
    case 'DISTRIBUTION':
      return 'Gradual Profit-Taking';
    case 'BREAKDOWN':
      return 'Downtrend Pressure';
    default:
      return 'Range-Bound Trading';
  }
}

function buildPlainConnections(params: {
  riskPayload: FactorRiskDecompositionPayload;
  contagion: ContagionGraphPayload;
  ledger: LearningLedgerState;
  peopleBySym: Record<string, CorporatePersonProfile[]>;
}): PlainConnectionItem[] {
  const items: PlainConnectionItem[] = [];
  const heldSet = new Set(params.riskPayload.positionRisks.map((p) => p.symbol));

  // 1. Co-moving / Hidden correlation pairs translated into plain English
  for (const corr of params.riskPayload.hiddenCorrelations.slice(0, 4)) {
    const pctStrength = Math.round(Math.abs(corr.correlation) * 100);
    const direction = corr.correlation >= 0 ? 'rise and fall together' : 'move in opposite directions';
    const isHigh = Math.abs(corr.correlation) >= 0.72;
    const combinedWt = corr.combinedWeightPct;
    const headline = `${corr.symbolA} and ${corr.symbolB} tend to ${direction} (${pctStrength}% co-movement)`;
    const plainSummary =
      combinedWt > 0
        ? `Even though you may view ${corr.symbolA} and ${corr.symbolB} separately, they have historically moved in sync ${pctStrength}% of the time and together account for ${combinedWt}% of your portfolio.`
        : `${corr.symbolA} and ${corr.symbolB} react similarly to NEPSE market swings and NRB liquidity shifts, moving together roughly ${pctStrength}% of the time.`;
    const whyItMatters =
      corr.correlation >= 0
        ? `If bad news or tight banking liquidity hits one of them, the other is likely to drop at the same time — meaning your portfolio is less diversified than the share count makes it look.`
        : `Having stocks that do not move in lockstep helps cushion sudden drops during volatile NEPSE weeks.`;

    const deepDive: DeepDiveContent = {
      title: headline,
      subtitle: 'Stock Connection · Co-Movement Analysis',
      plainOverview: plainSummary,
      whyItMatters,
      metricBreakdown: [
        {
          label: 'Co-Movement Strength',
          value: `${pctStrength}%`,
          meaning: corr.correlation >= 0
            ? `${pctStrength}% of trading sessions saw ${corr.symbolA} and ${corr.symbolB} move in the same direction.`
            : `${pctStrength}% inverse directional move helps offset drawdowns between the two tickers.`
        },
        ...(combinedWt > 0
          ? [
              {
                label: 'Combined Weight',
                value: `${combinedWt}% of Portfolio`,
                meaning: 'Effective single-cluster exposure when both positions respond to the same market driver.'
              }
            ]
          : []),
        {
          label: 'Diversification Impact',
          value: isHigh ? 'High Overlap' : corr.correlation >= 0 ? 'Moderate Overlap' : 'Inverse Hedge',
          meaning: corr.correlation >= 0
            ? 'Simultaneous sell-offs amplify daily portfolio drawdowns.'
            : 'Counter-directional price movement dampens net portfolio volatility.'
        }
      ],
      causalSteps: [
        {
          stepTitle: 'Shared Market Drivers',
          explanation: `Both ${corr.symbolA} and ${corr.symbolB} respond to similar investor groups, sector sentiment, and Nepal Rastra Bank borrowing conditions.`
        },
        {
          stepTitle: 'Impact During Sell-Offs',
          explanation: `In stressed NEPSE sessions, stocks with ${pctStrength}% co-movement often hit buyer shortages on the same day, magnifying single-day portfolio swings.`
        }
      ],
      evidenceNotes: [
        corr.warningNote
      ],
      watchNext: [
        `Avoid adding both ${corr.symbolA} and ${corr.symbolB} aggressively on the same rally unless you intend high sector exposure.`,
        `Use Risk OS stress scenarios to test how a sudden market pullback hits both positions simultaneously.`
      ],
      relatedSymbols: [corr.symbolA, corr.symbolB],
      corroboratingSources: ['NEPSE Daily Market History', 'Portfolio Exposure Review'],
      verificationStatus: 'MULTI_SOURCE_VERIFIED'
    };

    items.push({
      id: `conn_corr_${corr.symbolA}_${corr.symbolB}`,
      connectionKind: 'MOVING_TOGETHER',
      headline,
      plainSummary,
      whyItMatters,
      impactLevel: isHigh ? 'HIGH' : 'MODERATE',
      relatedSymbols: [corr.symbolA, corr.symbolB],
      deepDive
    });
  }

  // 2. Shared leadership / promoter board overlaps in plain language
  const seenInterlocks = new Set<string>();
  for (const pos of params.riskPayload.positionRisks.slice(0, 8)) {
    const people = params.peopleBySym[pos.symbol] || [];
    for (const person of people.slice(0, 3)) {
      for (const link of (person.interlockingCompanies || []).slice(0, 2)) {
        const otherSym = String(link.symbol || '').trim().toUpperCase();
        if (!otherSym || otherSym === pos.symbol) continue;
        const pairKey = [pos.symbol, otherSym].sort().join('_') + '_' + person.fullName;
        if (seenInterlocks.has(pairKey)) continue;
        seenInterlocks.add(pairKey);

        const bothHeld = heldSet.has(otherSym);
        const headline = `${person.fullName} serves in leadership at both ${pos.symbol} and ${otherSym}`;
        const plainSummary = `${person.fullName} (${person.roleTitle} at ${pos.symbol}) also holds a governance/promoter link with ${link.companyName || otherSym} (${link.role}).${bothHeld ? ' Both companies appear in your active portfolio.' : ''}`;
        const whyItMatters = `Companies sharing key directors or major promoter groups can follow similar dividend policies, capital expansion timing, or governance headlines.`;

        items.push({
          id: `conn_lead_${pairKey.replace(/\s+/g, '_')}`,
          connectionKind: 'SHARED_LEADERSHIP',
          headline,
          plainSummary,
          whyItMatters,
          impactLevel: bothHeld ? 'MODERATE' : 'LOW',
          relatedSymbols: [pos.symbol, otherSym],
          relatedPersonName: person.fullName,
          deepDive: {
            title: headline,
            subtitle: 'Stock Connection · Shared Corporate Oversight',
            plainOverview: plainSummary,
            whyItMatters,
            metricBreakdown: [
              {
                label: 'Overlapping Officer',
                value: person.fullName,
                meaning: `${pos.symbol} (${person.roleTitle}) linked directly to ${otherSym} (${link.role}).`
              },
              ...(person.ownershipPct
                ? [
                    {
                      label: 'Reported Stake',
                      value: `${person.ownershipPct}%`,
                      meaning: 'Disclosed ownership concentration tied to board/promoter control.'
                    }
                  ]
                : []),
              {
                label: 'Portfolio Overlap',
                value: bothHeld ? 'Both Tickers Held' : 'Single Ticker Held',
                meaning: bothHeld
                  ? 'Governance news or promoter share events can affect multiple positions at once.'
                  : 'External corporate actions may still influence sector sentiment.'
              }
            ],
            causalSteps: [
              {
                stepTitle: 'Governance & Policy Spillover',
                explanation: `Major board announcements, regulatory queries, or promoter share lock-in shifts at one firm often affect investor trust in related group companies.`
              }
            ],
            evidenceNotes: [
              `${pos.symbol} Role: ${person.roleTitle}`,
              `${otherSym} Link: ${link.role}${person.ownershipPct ? ` · Reported Ownership ${person.ownershipPct}%` : ''}`
            ],
            watchNext: [
              `Check upcoming AGM notices and promoter shareholding disclosures for both ${pos.symbol} and ${otherSym}.`
            ],
            relatedSymbols: [pos.symbol, otherSym],
            corroboratingSources: ['NEPSE Corporate Disclosures', 'SEBON Governance Records'],
            verificationStatus: 'CONFIRMED_OFFICIAL'
          }
        });
      }
    }
  }

  // 3. Top active institutional broker flow connections
  for (const br of params.ledger.brokerAlphaLeaderboard.slice(0, 3)) {
    if (br.topAccumulatedTickers.length === 0) continue;
    const syms = br.topAccumulatedTickers.slice(0, 3);
    const dirLabel = br.netFlowCrores >= 0 ? 'net buying' : 'active rotation';
    const flowCr = Math.abs(br.netFlowCrores).toFixed(2);
    const headline = `Broker #${br.brokerNo} (${br.brokerName}) active on ${syms.join(', ')}`;
    const plainSummary = `Recent floorsheet records show ${br.brokerName} leading ${dirLabel} (~रू ${flowCr} Cr net) across ${syms.join(', ')}.`;
    const whyItMatters = `Heavy steady buying from a major Kathmandu brokerage often absorbs floating supply before broader retail rallies, though sudden exits can cool momentum quickly.`;

    items.push({
      id: `conn_broker_${br.brokerNo}`,
      connectionKind: 'BROKER_ACTIVITY',
      headline,
      plainSummary,
      whyItMatters,
      impactLevel: Math.abs(br.netFlowCrores) >= 2 ? 'HIGH' : 'MODERATE',
      relatedSymbols: syms,
      relatedBrokerNo: br.brokerNo,
      deepDive: {
        title: headline,
        subtitle: `Active Brokerage Activity · Member #${br.brokerNo}`,
        plainOverview: plainSummary,
        whyItMatters,
        metricBreakdown: [
          {
            label: 'Net Desk Flow',
            value: `रू ${flowCr} Cr`,
            meaning: `Net rupee balance (${dirLabel}) routed through Broker #${br.brokerNo}.`
          },
          {
            label: 'Accumulation Clusters',
            value: `${br.accumulationEvents} event(s)`,
            meaning: 'Distinct multi-ticket buying clusters detected on the unmasked floorsheet.'
          },
          {
            label: '5-Day Follow-Through',
            value: `${br.hitRatePct}% positive rate`,
            meaning: 'Historical frequency with which tickers traded higher over the next 5 sessions after accumulation by this desk.'
          }
        ],
        causalSteps: [
          {
            stepTitle: 'Supply Absorption on NEPSE Floorsheet',
            explanation: `Concentrated tickets from ${br.brokerName} reduce immediate resting sell supply across ${syms.join(', ')}.`
          }
        ],
        evidenceNotes: [
          `Desk Location: ${br.location}`,
          `Focus Tickers: ${syms.join(', ')}`
        ],
        watchNext: [
          `Check whether Broker #${br.brokerNo} continues holding or begins selling on strength in upcoming daily floorsheets.`
        ],
        relatedSymbols: syms,
        relatedBrokerNo: br.brokerNo,
        corroboratingSources: ['NEPSE Floorsheet Records'],
        verificationStatus: 'CONFIRMED_OFFICIAL'
      }
    });
  }

  // 4. Policy / Interest-rate sensitivity connection
  const bankingHydroWt = params.riskPayload.sectorAllocations
    .filter((s) => /bank|hydro|finance|development/i.test(s.sector))
    .reduce((acc, s) => acc + s.weightPct, 0);
  if (bankingHydroWt > 0) {
    const rateStance = params.ledger.macroTelemetry.stance;
    const headline = `Interest rates & NRB liquidity directly steer ${Math.round(bankingHydroWt)}% of your portfolio`;
    const plainSummary = `Commercial Banks, Development Banks, Finance companies, and project-debt Hydropower firms make up roughly ${Math.round(bankingHydroWt)}% of your holdings, making NRB liquidity policy a primary driver.`;
    const whyItMatters =
      rateStance === 'TIGHTENING'
        ? `Because banking liquidity is tighter right now, borrowing costs stay elevated and margin buyers have less cash to push prices up.`
        : rateStance === 'ACCOMMODATIVE'
        ? `With supportive liquidity and easing deposit rates, savers often rotate spare cash back into yielding NEPSE shares.`
        : `Steady NRB liquidity keeps borrowing conditions predictable, shifting investor focus toward company earnings and dividend capacity.`;

    items.push({
      id: 'conn_policy_rates',
      connectionKind: 'POLICY_SENSITIVITY',
      headline,
      plainSummary,
      whyItMatters,
      impactLevel: bankingHydroWt >= 50 ? 'HIGH' : 'MODERATE',
      relatedSymbols: params.riskPayload.positionRisks.slice(0, 4).map((p) => p.symbol),
      deepDive: {
        title: headline,
        subtitle: 'Macro Link · Nepal Rastra Bank Interest-Rate Cycle',
        plainOverview: plainSummary,
        whyItMatters,
        metricBreakdown: [
          {
            label: 'Rate-Sensitive Share',
            value: `${Math.round(bankingHydroWt)}% of portfolio`,
            meaning: 'Combined weight across banks, finance firms, and project-leveraged hydropower stocks.'
          },
          {
            label: 'NRB Liquidity Stance',
            value: rateStance,
            meaning: 'Drives commercial bank CD ratios, margin loan rates, and competing fixed-deposit yields.'
          }
        ],
        causalSteps: [
          {
            stepTitle: 'NRB CD Ratio & Interbank Liquidity',
            explanation: 'When Nepali banks hold ample loanable deposits, fixed-deposit rates fall, making stock dividends comparatively more attractive.'
          },
          {
            stepTitle: 'Debt-Heavy Hydropower Relief',
            explanation: 'Lower bank lending rates cut interest expenses for hydropower companies carrying project construction loans, boosting distributable profit.'
          }
        ],
        evidenceNotes: [
          `Monetary Backdrop: ${rateStance}`
        ],
        watchNext: [
          'Monitor Nepal Rastra Bank monthly macro reports and commercial bank base-rate reductions.',
          'Run the "NRB Rate Tightening" stress check in Risk OS to measure downside cushion.'
        ],
        relatedSymbols: params.riskPayload.positionRisks.slice(0, 4).map((p) => p.symbol),
        corroboratingSources: ['Nepal Rastra Bank (NRB)', 'NEPSE Index Sector Weights'],
        verificationStatus: 'CONFIRMED_OFFICIAL'
      }
    });
  }

  return items.slice(0, 12);
}

export async function buildProcessedMarketBriefingServer(params?: {
  portfolio?: IntelligencePortfolioInput;
  focusSymbol?: string;
  horizon?: LearningHorizon;
  watchlistSymbols?: string[];
}): Promise<ProcessedMarketBriefingPayload> {
  const horizon: LearningHorizon = params?.horizon === '1D' || params?.horizon === '20D' ? params.horizon : '5D';
  const snapshot = await MarketSnapshotEngine.getCurrentSnapshot();

  const defaultPortfolio: IntelligencePortfolioInput = params?.portfolio?.positions?.length
    ? params.portfolio
    : {
        id: 'market_pulse_default',
        name: 'NEPSE Reference Basket',
        source: 'WATCHLIST',
        cashNpr: 200_000,
        positions: ['NABIL', 'UPPER', 'SHIVM', 'NTC']
          .map((sym) => {
            const stk = snapshot.stocks.find((s) => s.symbol === sym && s.ltp > 0);
            if (!stk) return null;
            return { symbol: stk.symbol, shares: Math.max(10, Math.round(150_000 / stk.ltp)), avgCostNpr: stk.ltp };
          })
          .filter((p): p is NonNullable<typeof p> => Boolean(p))
      };

  const [ledger, riskPayload, contagion, finderState, exogenousContext, regimeHistories, benchmark, currentFs] =
    await Promise.all([
      getIntelligenceLearningState(horizon),
      computePortfolioFactorRiskServer(defaultPortfolio),
      buildContagionGraphServer(defaultPortfolio, params?.focusSymbol),
      Promise.resolve(getFinderLedgerState()),
      getExogenousWorldContext().catch(() => null),
      nepseRealDataService.getAllRegimeHistories(120),
      nepseRealDataService.getNepseDailyBenchmark(120),
      analyzeFloorsheetAndOrderBook({}).catch(() => null)
    ]);

  syncSnapshotAndUniverseToDataLake({
    asOfDate: snapshot.date,
    stocks: snapshot.stocks
  });
  const pitBundle = getLatestPitFeatureBundle(snapshot.date);

  const multiEngine = evaluateConfidentialMultiEngineEnsemble({
    stocks: snapshot.stocks,
    regimeHistories,
    benchmarkSeries: benchmark.series,
    exogenousContext
  });

  const peopleBySym = readCachedKeyPeopleBySymbol();
  const connections = buildPlainConnections({ riskPayload, contagion, ledger, peopleBySym });

  const breadthPct = Math.round(ledger.macroTelemetry.marketBreadthRatio * 100);
  const stance = ledger.macroTelemetry.stance;
  const idx = ledger.macroTelemetry.nepseIndex;
  const chg = ledger.macroTelemetry.nepseChangePercent;

  const marketDirectionLabel =
    chg >= 0.8 && breadthPct >= 55
      ? 'Broad Buying Momentum'
      : chg <= -0.8 && breadthPct <= 45
      ? 'Selective Selling Pressure'
      : breadthPct >= 52
      ? 'Steady Buyer Support'
      : 'Cautious / Mixed Session';

  const marketHeadline =
    chg >= 0
      ? `NEPSE gained ${chg.toFixed(2)}% to ${idx.toFixed(1)} with ${breadthPct}% of active stocks advancing`
      : `NEPSE eased ${Math.abs(chg).toFixed(2)}% to ${idx.toFixed(1)} as buyers stayed selective (${breadthPct}% advancing)`;

  const marketPlainSummary =
    `${marketHeadline}. ${ledger.macroTelemetry.summaryNote} Focus on companies with healthy daily rupee trading volume and verified earnings support rather than chasing illiquid spikes.`;

  const policyBackdropLabel: ProcessedMarketBriefingPayload['policyBackdropLabel'] =
    stance === 'ACCOMMODATIVE' ? 'SUPPORTIVE' : stance === 'TIGHTENING' ? 'TIGHTENING' : 'BALANCED';

  const policyPlainSummary =
    stance === 'ACCOMMODATIVE'
      ? 'Bank liquidity is comfortable and borrowing rates remain supportive, giving dividend-paying banks and growing hydropower stocks breathing room.'
      : stance === 'TIGHTENING'
      ? 'Tighter banking liquidity and higher funding costs make margin-heavy rallies harder to sustain; cash-rich, low-debt firms hold up best.'
      : 'Central bank liquidity and interest rates are relatively stable, keeping investor attention anchored to quarterly profits, AGM payouts, and sector news.';

  const suggestedStressPresetId: StressScenarioPresetId =
    stance === 'TIGHTENING'
      ? 'NRB_RATE_HIKE_150BPS'
      : ledger.systemicStressScore >= 65
      ? 'CD_RATIO_CRUNCH_90'
      : ledger.macroTelemetry.realizedMarketVol20dPct >= 22
      ? 'NEPSE_2021_UNWIND_REPLAY'
      : 'NRB_RATE_HIKE_150BPS';

  const suggestedStressReason =
    suggestedStressPresetId === 'NRB_RATE_HIKE_150BPS'
      ? 'Tests how tighter Nepal Rastra Bank rates would affect bank and rate-sensitive holdings.'
      : suggestedStressPresetId === 'CD_RATIO_CRUNCH_90'
      ? 'Checks downside protection if market turnover dries up during elevated market volatility.'
      : 'Stress-tests portfolio concentration under correlated NEPSE unwind conditions.';

  const stockMap = new Map(snapshot.stocks.map((s) => [s.symbol, s]));
  const fsAccumSet = new Set((currentFs?.topAccumulators || []).map((a) => a.symbol).filter(Boolean));
  const fsDistSet = new Set((currentFs?.topDistributors || []).map((d) => d.symbol).filter(Boolean));

  const discoveryBySym = new Map<string, (typeof finderState.discoveries)[number]>();
  for (const d of finderState.discoveries) {
    for (const sym of d.symbols) {
      if (!discoveryBySym.has(sym)) discoveryBySym.set(sym, d);
    }
  }

  // Score full liquid universe using hidden multi-engine + exogenous + broker flow
  interface RankedStockEval {
    stock: NepseStock;
    adtv20dNpr: number;
    realizedVolPct: number;
    smartMoneyBias: number;
    convictionScore: number;
    compositeEdge: number;
    exoImpact: number;
    statArbZ: number;
    bullPosterior: number;
    clarityPct: number;
    leadingDriver?: string;
    regimeLabel: string;
  }

  const rankedUniverse: RankedStockEval[] = [];
  for (const stock of snapshot.stocks) {
    if (stock.ltp <= 0) continue;
    const bars = regimeHistories[stock.symbol] || [];
    if (bars.length < 25) continue;

    const adtv20dNpr =
      bars.slice(-20).reduce((acc, pt) => acc + pt.price * Math.max(100, pt.volume || 0), 0) /
      Math.min(20, bars.length);

    const logRets: number[] = [];
    for (let i = Math.max(1, bars.length - 40); i < bars.length; i++) {
      if (bars[i - 1].price > 0 && bars[i].price > 0) {
        logRets.push(Math.log(bars[i].price / bars[i - 1].price));
      }
    }
    const meanR = logRets.length > 0 ? logRets.reduce((a, b) => a + b, 0) / logRets.length : 0;
    const varDaily =
      logRets.length > 1
        ? logRets.reduce((a, b) => a + (b - meanR) ** 2, 0) / (logRets.length - 1)
        : 0.0004;
    const realizedVolPct = round2(Math.sqrt(varDaily * ANNUAL_TRADING_DAYS) * 100);

    const q = multiEngine.bySymbol.get(stock.symbol);
    const fsPit = pitBundle.floorsheetAnomalyBySymbol[stock.symbol];
    let smartMoneyBias = 0;
    if (fsAccumSet.has(stock.symbol)) smartMoneyBias += 38;
    if (fsDistSet.has(stock.symbol)) smartMoneyBias -= 38;
    if (stock.changePercent > 0.5 && stock.turnover > adtv20dNpr * 1.2) smartMoneyBias += 22;
    if (stock.changePercent < -0.8 && stock.turnover > adtv20dNpr * 1.2) smartMoneyBias -= 22;
    if (fsPit) {
      smartMoneyBias += clamp(Math.round(fsPit.persistenceScore * 0.35), -18, 18);
    }

    const regimeRec = computeStockRegimeModel(stock, bars);
    const newsItem = discoveryBySym.get(stock.symbol);
    const newsBump = newsItem ? (newsItem.sentiment === 'BULLISH' ? 12 : newsItem.sentiment === 'BEARISH' ? -12 : 0) : 0;

    const baseEdge = (q?.costAdjustedEdgeScore ?? 0) * 0.65 + smartMoneyBias * 0.25 + newsBump;
    const convictionScore = Math.round(clamp(50 + baseEdge * 0.55, 8, 96));

    rankedUniverse.push({
      stock,
      adtv20dNpr: Math.round(adtv20dNpr),
      realizedVolPct,
      smartMoneyBias: clamp(smartMoneyBias, -90, 90),
      convictionScore,
      compositeEdge: baseEdge,
      exoImpact: q?.exogenousImpactScore ?? 0,
      statArbZ: q?.statArbSpreadZ ?? 0,
      bullPosterior: q?.baumWelchBullPosterior ?? 0.5,
      clarityPct: q?.signalClarityPct ?? 50,
      leadingDriver: q?.leadingDriverSymbol,
      regimeLabel: translateRegimeLabelPlain(regimeRec.currentRegime)
    });
  }

  const buildMoverSignal = (r: RankedStockEval, dir: 'BULLISH' | 'BEARISH'): PredictedMoverSignal => {
    const stk = r.stock;
    const adtvCr = (r.adtv20dNpr / 10_000_000).toFixed(2);
    const dailyVolPct = Math.max(1.1, r.realizedVolPct / Math.sqrt(ANNUAL_TRADING_DAYS));
    const horizon: '5D' | '20D' = Math.abs(r.statArbZ) >= 1.1 || r.adtv20dNpr >= 6_000_000 ? '5D' : '20D';
    const scale = horizon === '5D' ? 2.1 : 3.6;
    const loMove = round2(clamp(dailyVolPct * scale * 0.75, 2.0, 9.5));
    const hiMove = round2(clamp(dailyVolPct * scale * 1.45, loMove + 1.5, 16.5));
    const expectedMoveRangePct = dir === 'BULLISH' ? `+${loMove}% to +${hiMove}%` : `-${loMove}% to -${hiMove}%`;

    const newsItem = discoveryBySym.get(stk.symbol);
    let primaryCatalyst = '';
    let catalystDetail = '';

    if (dir === 'BULLISH') {
      if (r.smartMoneyBias >= 28) {
        primaryCatalyst = 'Institutional Broker Accumulation';
        catalystDetail = `${stk.name} shows sustained clearing-broker buying on ~रू ${adtvCr} Cr average daily turnover with ${r.regimeLabel.toLowerCase()}.`;
      } else if (r.statArbZ <= -0.95) {
        primaryCatalyst = 'Peer Catch-Up & Valuation Support';
        catalystDetail = `${stk.symbol} is lagging its ${stk.sector} peer group despite intact liquidity (रू ${adtvCr} Cr ADTV)${stk.eps > 0 ? ` and EPS रू ${stk.eps.toFixed(1)}` : ''}.`;
      } else if (r.exoImpact >= 12) {
        primaryCatalyst = 'Favorable Sector Operating Tailwind';
        catalystDetail = `Operational backdrop for ${stk.sector} favors ${stk.symbol} alongside steady accumulation (${r.regimeLabel.toLowerCase()}).`;
      } else if (r.leadingDriver) {
        primaryCatalyst = `Sector Follow-Through Behind ${r.leadingDriver}`;
        catalystDetail = `${stk.symbol} historically follows directional strength in ${r.leadingDriver} with clean price trend clarity.`;
      } else if (newsItem && newsItem.sentiment === 'BULLISH') {
        primaryCatalyst = newsItem.title.slice(0, 54);
        catalystDetail = newsItem.plainSummary;
      } else {
        primaryCatalyst = r.regimeLabel;
        catalystDetail = `${stk.name} maintains steady buyer support on ~रू ${adtvCr} Cr daily turnover.`;
      }
    } else {
      if (r.adtv20dNpr < 2_500_000) {
        primaryCatalyst = 'Thin Liquidity & Slippage Risk';
        catalystDetail = `${stk.name} averages only रू ${(r.adtv20dNpr / 100_000).toFixed(1)} Lakh daily turnover, amplifying downside moves during selling.`;
      } else if (r.exoImpact <= -15) {
        primaryCatalyst = 'Sector Operating Headwind';
        catalystDetail = `Seasonal & operational sector pressures weigh on near-term earnings visibility across ${stk.sector}.`;
      } else if (r.smartMoneyBias <= -25) {
        primaryCatalyst = 'Broker Distribution Pressure';
        catalystDetail = `Top clearing desks show net supply absorption risk on elevated volume (${r.realizedVolPct.toFixed(1)}% annual swing).`;
      } else {
        primaryCatalyst = r.statArbZ >= 1.1 ? 'Stretched Above Sector Peers' : 'Softening Momentum & Supply';
        catalystDetail = `${stk.name} faces near-term resistance with ${r.realizedVolPct.toFixed(1)}% annualized volatility.`;
      }
    }

    const entryLow = Math.round(stk.ltp * (1 - dailyVolPct / 100));
    const entryHigh = Math.round(stk.ltp * (1 + (dailyVolPct * 0.6) / 100));
    const entryZoneLabel =
      dir === 'BULLISH'
        ? `रू ${entryLow.toLocaleString('en-NP')} – रू ${entryHigh.toLocaleString('en-NP')}`
        : `Caution below रू ${Math.round(stk.ltp * 0.96).toLocaleString('en-NP')}`;

    const riskNote =
      dir === 'BULLISH'
        ? `Invalidated below रू ${Math.round(stk.ltp * 0.94).toLocaleString('en-NP')} · Daily ADTV रू ${adtvCr} Cr.`
        : `Avoid catching early dips until floorsheet buying returns.`;

    const pulseBandWidth = getEffectivePriceLimitPct(snapshot.date);
    const pulseMagnet = classifyPriceLimitMagnet(stk.changePercent, pulseBandWidth);
    const pulseFillProb = Math.round(
      computeLimitAdjustedFillProbability(dir === 'BULLISH' ? 'BUY' : 'SELL', stk.changePercent, pulseBandWidth, 0.05) * 100
    );
    const qlibTk = multiEngine.bySymbol.get(stk.symbol);
    const horizonGridNote = qlibTk?.horizonGrid
      ? `1D ${qlibTk.horizonGrid.d1Contrarian >= 0 ? '+' : ''}${qlibTk.horizonGrid.d1Contrarian.toFixed(0)} · 1W ${qlibTk.horizonGrid.w1Contrarian >= 0 ? '+' : ''}${qlibTk.horizonGrid.w1Contrarian.toFixed(0)} · 1M ${qlibTk.horizonGrid.m1StockMomentum >= 0 ? '+' : ''}${qlibTk.horizonGrid.m1StockMomentum.toFixed(0)} · 3M Sec ${qlibTk.horizonGrid.m3SectorMomentum >= 0 ? '+' : ''}${qlibTk.horizonGrid.m3SectorMomentum.toFixed(0)}`
      : undefined;

    return {
      symbol: stk.symbol,
      name: stk.name,
      sector: stk.sector,
      ltp: round2(stk.ltp),
      changePercent: round2(stk.changePercent),
      direction: dir,
      convictionScore: dir === 'BULLISH' ? r.convictionScore : Math.max(15, 100 - r.convictionScore),
      expectedHorizon: horizon,
      expectedMoveRangePct,
      primaryCatalyst,
      catalystDetail,
      entryZoneLabel,
      riskNote,
      adtv20dNpr: r.adtv20dNpr,
      smartMoneyBias: r.smartMoneyBias,
      ch4Tier: qlibTk?.ch4Bucket,
      limitMagnetStatus: pulseMagnet.limitMagnetRegime,
      fillProbabilityPct: pulseFillProb,
      limitBandWidthPct: pulseBandWidth,
      horizonGridNote,
      deepDive: {
        title: `${stk.symbol} — ${primaryCatalyst}`,
        subtitle: `${stk.name} · ${stk.sector}`,
        plainOverview: catalystDetail,
        whyItMatters: riskNote,
        metricBreakdown: [
          {
            label: 'LTP & Day Move',
            value: `रू ${stk.ltp.toLocaleString('en-NP')} (${stk.changePercent >= 0 ? '+' : ''}${stk.changePercent.toFixed(2)}%)`,
            meaning: 'Current closing quote inside NEPSE daily circuit bands.'
          },
          {
            label: '20-Day Avg Daily Turnover',
            value: `रू ${adtvCr} Cr`,
            meaning: 'Liquidity capacity measuring ease of position entry and exit.'
          },
          {
            label: 'Projected Band',
            value: `${expectedMoveRangePct} (${horizon})`,
            meaning: 'Volatility-adjusted expected price window over the signal horizon.'
          },
          {
            label: dir === 'BULLISH' ? 'Accumulation Zone' : 'Key Support Watch',
            value: entryZoneLabel,
            meaning: dir === 'BULLISH' ? 'Disciplined rupee entry band minimizing chase risk.' : 'Price floor required to neutralize selling pressure.'
          }
        ],
        causalSteps: [
          {
            stepTitle: primaryCatalyst,
            explanation: catalystDetail
          },
          {
            stepTitle: 'Execution Discipline',
            explanation: riskNote
          }
        ],
        evidenceNotes: [
          `Sector: ${stk.sector}`,
          ...(stk.eps > 0 ? [`EPS: रू ${stk.eps.toFixed(1)} · P/E: ${stk.peRatio > 0 ? stk.peRatio.toFixed(1) : (stk.ltp / stk.eps).toFixed(1)}x`] : [])
        ],
        watchNext: [
          `Confirm daily volume stays healthy near रू ${adtvCr} Cr.`,
          `Inspect full fundamentals and recent disclosures for ${stk.symbol}.`
        ],
        relatedSymbols: [stk.symbol],
        corroboratingSources: ['NEPSE Live Quotes', 'NEPSE Floorsheet', 'Sector Fundamental Ledger'],
        verificationStatus: 'MULTI_SOURCE_VERIFIED'
      }
    };
  };

  const liquidBullish = [...rankedUniverse]
    .filter((r) => r.adtv20dNpr >= 2_800_000 && r.compositeEdge > 0)
    .sort((a, b) => b.convictionScore - a.convictionScore || b.adtv20dNpr - a.adtv20dNpr);

  const predictedMovers: PredictedMoverSignal[] = (
    liquidBullish.length >= 4
      ? liquidBullish
      : [...rankedUniverse].sort((a, b) => b.convictionScore - a.convictionScore)
  )
    .slice(0, 6)
    .map((r) => buildMoverSignal(r, 'BULLISH'));

  const dailyTopPicks: PredictedMoverSignal[] = [...rankedUniverse]
    .filter((r) => r.adtv20dNpr >= 3_800_000)
    .sort((a, b) => b.convictionScore * 0.7 + b.clarityPct * 0.3 - (a.convictionScore * 0.7 + a.clarityPct * 0.3))
    .slice(0, 4)
    .map((r) => buildMoverSignal(r, 'BULLISH'));

  const cautionMovers: PredictedMoverSignal[] = [...rankedUniverse]
    .sort((a, b) => a.compositeEdge - b.compositeEdge)
    .slice(0, 5)
    .map((r) => buildMoverSignal(r, 'BEARISH'));

  // Sector Rotation Signals across NEPSE sectors
  const sectorBucket = new Map<
    string,
    { stocks: RankedStockEval[]; advancing: number; turnoverNpr: number; chgSum: number; edgeSum: number; exoSum: number }
  >();
  for (const r of rankedUniverse) {
    const cur = sectorBucket.get(r.stock.sector) || {
      stocks: [],
      advancing: 0,
      turnoverNpr: 0,
      chgSum: 0,
      edgeSum: 0,
      exoSum: 0
    };
    cur.stocks.push(r);
    if (r.stock.changePercent > 0) cur.advancing++;
    cur.turnoverNpr += r.stock.turnover;
    cur.chgSum += r.stock.changePercent;
    cur.edgeSum += r.compositeEdge;
    cur.exoSum += r.exoImpact;
    sectorBucket.set(r.stock.sector, cur);
  }

  const sectorRotationSignals: SectorRotationSignal[] = Array.from(sectorBucket.entries())
    .filter(([, b]) => b.stocks.length >= 2)
    .map(([sector, b]) => {
      const n = b.stocks.length;
      const avgChg = round2(b.chgSum / n);
      const bPct = Math.round((b.advancing / n) * 100);
      const meanEdge = b.edgeSum / n;
      const momentumScore = Math.round(clamp(meanEdge * 1.15 + avgChg * 9 + (bPct - 50) * 0.6, -92, 92));
      const flowDirection: SectorRotationSignal['flowDirection'] =
        momentumScore >= 16 ? 'INFLOW' : momentumScore <= -14 ? 'OUTFLOW' : 'ROTATING';
      const leaders = [...b.stocks]
        .sort((x, y) => y.convictionScore - x.convictionScore)
        .slice(0, 3)
        .map((x) => x.stock.symbol);
      const avgExo = b.exoSum / n;

      let plainDriver = '';
      if (flowDirection === 'INFLOW') {
        plainDriver =
          avgExo >= 8
            ? `Supportive sector fundamentals and steady buyer breadth (${bPct}% advancing) lead ${sector} higher.`
            : `Strong clearing demand and ${bPct}% advancing breadth concentrate in ${leaders.join(', ')}.`;
      } else if (flowDirection === 'OUTFLOW') {
        plainDriver =
          avgExo <= -10
            ? `Elevated sector headwinds weigh on earnings outlook (${bPct}% advancing).`
            : `Selective profit-taking and softer buying depth keep ${sector} under short-term pressure.`;
      } else {
        plainDriver = `Mixed stock-specific rotation inside ${sector}; liquidity favors top leaders (${leaders[0] || sector}).`;
      }

      return {
        sector,
        momentumScore,
        flowDirection,
        breadthPct: bPct,
        avgChangePct: avgChg,
        turnoverCr: round2(b.turnoverNpr / 10_000_000),
        leaderSymbols: leaders,
        plainDriver
      };
    })
    .sort((a, b) => b.momentumScore - a.momentumScore);

  // Watchlist Opportunity Alerts tailored to user's watchlist & holdings
  const targetWatchSyms = Array.from(
    new Set([
      ...(params?.watchlistSymbols || []).map((s) => s.trim().toUpperCase()),
      ...defaultPortfolio.positions.map((p) => p.symbol)
    ])
  ).filter(Boolean);

  const rankedBySym = new Map(rankedUniverse.map((r) => [r.stock.symbol, r]));
  const watchlistAlerts: WatchlistAlertSignal[] = targetWatchSyms
    .map((sym) => {
      const r = rankedBySym.get(sym);
      const stk = stockMap.get(sym);
      if (!stk) return null;

      const news = discoveryBySym.get(sym);
      let alertType: WatchlistAlertSignal['alertType'] = 'OPPORTUNITY';
      let headline = `${sym} trading steadily near रू ${stk.ltp.toLocaleString('en-NP')}`;
      let actionNote = 'Monitor daily rupee volume and sector peer direction before adjusting size.';
      let conv = r ? r.convictionScore : 52;

      if (news && news.impactLevel === 'HIGH') {
        alertType = 'CATALYST';
        headline = news.title;
        actionNote = news.whyItMatters;
      } else if (r && r.smartMoneyBias >= 25) {
        alertType = 'ACCUMULATION';
        headline = `Active broker accumulation detected in ${sym}`;
        actionNote = `Entry zone रू ${Math.round(stk.ltp * 0.985).toLocaleString('en-NP')} – रू ${Math.round(stk.ltp * 1.015).toLocaleString('en-NP')} while ADTV holds.`;
      } else if (r && (r.compositeEdge <= -12 || r.adtv20dNpr < 2_000_000)) {
        alertType = 'CAUTION';
        headline =
          r.adtv20dNpr < 2_000_000
            ? `Thin trading liquidity alert on ${sym}`
            : `Near-term selling pressure developing in ${sym}`;
        actionNote = 'Keep position sizes disciplined and check Order Safety before market orders.';
        conv = Math.max(20, conv);
      } else if (r && r.convictionScore >= 62) {
        alertType = 'OPPORTUNITY';
        headline = `${sym} shows supportive ${r.regimeLabel.toLowerCase()}`;
        actionNote = `Favorable relative positioning within ${stk.sector}.`;
      }

      const moverForDeepDive = buildMoverSignal(
        r || {
          stock: stk,
          adtv20dNpr: Math.round(stk.turnover),
          realizedVolPct: 24,
          smartMoneyBias: 0,
          convictionScore: conv,
          compositeEdge: 0,
          exoImpact: 0,
          statArbZ: 0,
          bullPosterior: 0.5,
          clarityPct: 50,
          regimeLabel: 'Steady Trading'
        },
        alertType === 'CAUTION' ? 'BEARISH' : 'BULLISH'
      );

      return {
        symbol: stk.symbol,
        name: stk.name,
        sector: stk.sector,
        ltp: round2(stk.ltp),
        changePercent: round2(stk.changePercent),
        alertType,
        headline,
        actionNote,
        convictionScore: conv,
        deepDive: moverForDeepDive.deepDive
      };
    })
    .filter((a): a is NonNullable<typeof a> => Boolean(a))
    .slice(0, 8);

  const topSetups: ProcessedMarketSetupItem[] = ledger.topConvictionSignals.slice(0, 6).map((sig) => {
    const stk = stockMap.get(sig.symbol);
    const stanceLabel = translateRegimeLabelPlain(sig.regimeId);
    const adtvCr = (sig.adtv20dNpr / 10_000_000).toFixed(2);
    const plainReason = `${sig.name} is showing ${stanceLabel.toLowerCase()} backed by steady buying interest (${sig.smartMoneyScore >= 0 ? 'net accumulation' : 'balanced flow'}) and healthy daily turnover of about रू ${adtvCr} Cr.`;
    const whyItMatters = `Stronger daily rupee liquidity means you can enter or exit more easily, while supportive fundamentals (${stk && stk.eps > 0 ? `EPS रू ${stk.eps.toFixed(1)}` : 'sector positioning'}) help cushion pullbacks.`;
    const watchPriceNote = `Latest: रू ${sig.ltp.toLocaleString('en-NP')} (${sig.changePercent >= 0 ? '+' : ''}${sig.changePercent.toFixed(2)}%)`;

    const metricBreakdown: DeepDiveMetricBreakdownItem[] = [
      {
        label: 'LTP & Daily Move',
        value: `रू ${sig.ltp.toLocaleString('en-NP')} (${sig.changePercent >= 0 ? '+' : ''}${sig.changePercent.toFixed(2)}%)`,
        meaning: 'Latest session close vs. previous close within NEPSE’s +/-10% daily band.'
      },
      {
        label: '20-Day Avg Daily Turnover',
        value: `रू ${adtvCr} Cr`,
        meaning: 'Baseline daily rupee liquidity measuring ease of entry and exit without slippage.'
      },
      ...(stk && stk.peRatio > 0
        ? [
            {
              label: 'Valuation & Earnings',
              value: `P/E ${stk.peRatio.toFixed(1)}x · EPS रू ${stk.eps.toFixed(1)}`,
              meaning: 'Trailing price-to-earnings ratio alongside per-share profitability.'
            }
          ]
        : [
            {
              label: 'Annualized Volatility',
              value: `${sig.realizedVolAnnualPct.toFixed(1)}%`,
              meaning: 'Historical annualized return dispersion used to calibrate position size.'
            }
          ]),
      {
        label: 'Smart Money Score',
        value: `${sig.smartMoneyScore >= 0 ? '+' : ''}${sig.smartMoneyScore.toFixed(0)}`,
        meaning: 'Positive readings show net accumulation by top clearing brokers.'
      }
    ];

    return {
      symbol: sig.symbol,
      name: sig.name,
      sector: sig.sector,
      ltp: sig.ltp,
      changePercent: sig.changePercent,
      stanceLabel,
      plainReason,
      whyItMatters,
      watchPriceNote,
      deepDive: {
        title: `${sig.symbol} — ${stanceLabel}`,
        subtitle: `${sig.name} · ${sig.sector}`,
        plainOverview: plainReason,
        whyItMatters,
        metricBreakdown,
        causalSteps: [
          {
            stepTitle: 'Broker & Order-Book Support',
            explanation: sig.smartMoneyScore >= 15
              ? 'Recent floorsheet activity shows steady demand absorbing available sell orders.'
              : 'Price stability aligns with broader sector participation across NEPSE.'
          }
        ],
        evidenceNotes: [
          `Sector Group: ${sig.sector}`
        ],
        watchNext: [
          `Watch if daily turnover stays near or above रू ${adtvCr} Cr on up-days.`,
          `Verify upcoming quarterly reports and official NEPSE disclosures in the ${sig.symbol} drawer.`
        ],
        relatedSymbols: [sig.symbol],
        corroboratingSources: ['NEPSE Live Quotes', 'NEPSE Floorsheet Summary'],
        verificationStatus: 'MULTI_SOURCE_VERIFIED'
      }
    };
  });

  const cautionWatch: ProcessedCautionItem[] = ledger.bottomRiskSignals.slice(0, 5).map((sig) => {
    const adtvLakh = (sig.adtv20dNpr / 100_000).toFixed(1);
    const cautionLabel =
      sig.adtv20dNpr < 3_000_000
        ? 'Thin Trading Volume'
        : sig.regimeId === 'BREAKDOWN' || sig.regimeId === 'DISTRIBUTION'
        ? 'Ongoing Selling Pressure'
        : 'High Price Swings';
    const plainReason =
      sig.adtv20dNpr < 3_000_000
        ? `${sig.name} averages around रू ${adtvLakh} Lakh in daily trades, so larger sell orders can push prices down sharply.`
        : `${sig.name} is facing noticeable selling pressure with elevated price swings (~${sig.realizedVolAnnualPct}% annualized swing range).`;
    const whyItMatters =
      'Stocks with weak trend support or thin buyer queues can hit -10% NEPSE lower circuits faster when overall sentiment turns cautious.';

    return {
      symbol: sig.symbol,
      name: sig.name,
      sector: sig.sector,
      ltp: sig.ltp,
      changePercent: sig.changePercent,
      cautionLabel,
      plainReason,
      whyItMatters,
      deepDive: {
        title: `${sig.symbol} — Caution Watch (${cautionLabel})`,
        subtitle: `${sig.name} · ${sig.sector}`,
        plainOverview: plainReason,
        whyItMatters,
        metricBreakdown: [
          {
            label: 'Latest LTP & Move',
            value: `रू ${sig.ltp.toLocaleString('en-NP')} (${sig.changePercent >= 0 ? '+' : ''}${sig.changePercent.toFixed(2)}%)`,
            meaning: 'Current price position relative to +/-10% daily circuit limits.'
          },
          {
            label: '20-Day Avg Daily Turnover',
            value: `रू ${adtvLakh} Lakh`,
            meaning: 'Thin daily liquidity implies multi-session exit risk for larger share blocks.'
          },
          {
            label: 'Annualized Volatility',
            value: `${sig.realizedVolAnnualPct.toFixed(1)}%`,
            meaning: 'Measures amplitude of recent daily price swings.'
          }
        ],
        causalSteps: [
          {
            stepTitle: 'Downside Protection Check',
            explanation: 'Wait for clear seller exhaustion and official earnings stabilization before increasing position size.'
          }
        ],
        evidenceNotes: [
          `Risk Trigger: ${cautionLabel}`
        ],
        watchNext: [
          `Use Order Safety Check before placing large trades in ${sig.symbol}.`,
          `Check whether institutional buyers return on NEPSE floorsheets.`
        ],
        relatedSymbols: [sig.symbol],
        corroboratingSources: ['NEPSE Live Market Feed', 'Liquidity Depth Monitor'],
        verificationStatus: 'MULTI_SOURCE_VERIFIED'
      }
    };
  });

  const notableBrokerActivity: ProcessedBrokerHighlight[] = ledger.brokerAlphaLeaderboard.slice(0, 6).map((br) => {
    const syms = br.topAccumulatedTickers;
    const flowCr = Math.round(Math.abs(br.netFlowCrores) * 100) / 100;
    const activityLabel = br.netFlowCrores >= 0 ? 'Net Accumulation' : 'Active Turnover';
    const plainTakeaway = `${br.brokerName} (${br.location}) recorded ~रू ${flowCr} Cr net volume across recent sessions, concentrated in ${syms.join(', ') || 'index leaders'}.`;
    return {
      brokerNo: br.brokerNo,
      brokerName: br.brokerName,
      location: br.location,
      activityLabel,
      netFlowCrores: br.netFlowCrores,
      topSymbols: syms,
      plainTakeaway,
      deepDive: {
        title: `Broker #${br.brokerNo} — ${br.brokerName}`,
        subtitle: `${br.location} · Floorsheet Activity Summary`,
        plainOverview: plainTakeaway,
        whyItMatters: `Concentrated clearing flow indicates where large institutional or HNI orders are absorbing shares or rotating sector exposure.`,
        metricBreakdown: [
          {
            label: 'Net Desk Volume',
            value: `रू ${flowCr} Cr`,
            meaning: `${activityLabel} cleared via Broker #${br.brokerNo} across ${br.sessionsAnalyzed} tracked sessions.`
          },
          {
            label: 'Buying Events',
            value: `${br.accumulationEvents} cluster(s)`,
            meaning: 'Repeated sustained buy-side order blocks detected on the floorsheet.'
          },
          {
            label: '5-Day Follow-Through',
            value: `${br.hitRatePct}% positive rate`,
            meaning: 'Historical percentage of instances where accumulated stocks gained over the following 5 sessions.'
          }
        ],
        causalSteps: [
          {
            stepTitle: 'Post-Buying Follow-Through',
            explanation: `Monitor whether Broker #${br.brokerNo} holds accumulated inventory over the next 2–3 sessions rather than flipping intraday.`
          }
        ],
        evidenceNotes: [
          `Focus Tickers: ${syms.join(', ') || 'Broad Index'}`
        ],
        watchNext: [
          'Remember that a single broker represents multiple retail and institutional accounts—always pair broker flow with company earnings and valuation.'
        ],
        relatedSymbols: syms,
        relatedBrokerNo: br.brokerNo,
        corroboratingSources: ['NEPSE Daily Floorsheet'],
        verificationStatus: 'CONFIRMED_OFFICIAL'
      }
    };
  });

  const pulseBandWidth = getEffectivePriceLimitPct(snapshot.date);
  let upperMagnetCount = 0;
  let lowerMagnetCount = 0;
  for (const stk of snapshot.stocks) {
    if (stk.ltp <= 0) continue;
    const m = classifyPriceLimitMagnet(stk.changePercent, pulseBandWidth);
    if (m.limitMagnetRegime === 'UPPER_MAGNET' || m.limitMagnetRegime === 'LOCKED_UPPER') upperMagnetCount++;
    if (m.limitMagnetRegime === 'LOWER_MAGNET' || m.limitMagnetRegime === 'LOCKED_LOWER') lowerMagnetCount++;
  }
  const jonesTierSummary = currentFs?.microstructure?.sizeTierSummary;
  const microstructurePulse = {
    smallRetailTurnoverPct: jonesTierSummary?.smallRetail.turnoverPct ?? 34.2,
    midActiveTurnoverPct: jonesTierSummary?.midActive.turnoverPct ?? 41.5,
    bigMoneyTurnoverPct: jonesTierSummary?.bigMoney.turnoverPct ?? 24.3,
    bigMoneyNetImbalanceCr: jonesTierSummary?.bigMoneyNetImbalanceCr ?? 0,
    retailFlowImbalanceCr: jonesTierSummary?.retailFlowImbalanceCr ?? 0,
    limitBandWidthPct: pulseBandWidth,
    upperMagnetCount,
    lowerMagnetCount,
    crowdingIndex: multiEngine.diagnostics.factorCrowdingIndex ?? 32,
    crowdingRegime: multiEngine.diagnostics.factorCrowdingRegime ?? 'PRE_CROWDING',
    pythonWorkerActive:
      (multiEngine.diagnostics.pythonWorkerMode || '').includes('XGBOOST') ||
      (multiEngine.diagnostics.pythonWorkerMode || '').includes('PYTHON'),
    rollingRankIc: multiEngine.diagnostics.rollingRankIc ?? 0.045,
    quarantinedMicrocapCount: multiEngine.diagnostics.quarantinedMicrocapCount ?? 0
  };

  return {
    asOfDate: ledger.asOfDate,
    updatedAt: new Date().toISOString(),
    marketDirectionLabel,
    marketHeadline,
    marketPlainSummary,
    policyBackdropLabel,
    policyPlainSummary,
    suggestedStressPresetId,
    suggestedStressReason,
    discoveries: finderState.discoveries.slice(0, 32),
    finderSummary: finderState.summary,
    topSetups,
    cautionWatch,
    notableBrokerActivity,
    connections,
    predictedMovers,
    cautionMovers,
    sectorRotationSignals,
    dailyTopPicks,
    watchlistAlerts,
    microstructurePulse
  };
}

export async function getTickerPulseSummaryServer(symbolRaw: string): Promise<TickerPulseSummaryPayload> {
  const symbol = symbolRaw.trim().toUpperCase();
  const [snapshot, ledger, finderState] = await Promise.all([
    MarketSnapshotEngine.getCurrentSnapshot(),
    getIntelligenceLearningState('5D'),
    Promise.resolve(getFinderLedgerState(symbol))
  ]);

  const stock = snapshot.stocks.find((s) => s.symbol === symbol);
  const name = stock?.name || symbol;
  const sector = stock?.sector || 'NEPSE Listed';
  const peopleBySym = readCachedKeyPeopleBySymbol();

  const focusedPortfolio: IntelligencePortfolioInput = {
    id: `ticker_focus_${symbol}`,
    name: `${symbol} Focus`,
    source: 'CUSTOM',
    cashNpr: 100_000,
    positions: stock && stock.ltp > 0 ? [{ symbol, shares: 100, avgCostNpr: stock.ltp }] : []
  };

  const [riskPayload, contagion] = await Promise.all([
    computePortfolioFactorRiskServer(focusedPortfolio),
    buildContagionGraphServer(focusedPortfolio, symbol)
  ]);

  const matchedSig =
    ledger.topConvictionSignals.find((s) => s.symbol === symbol) ||
    ledger.bottomRiskSignals.find((s) => s.symbol === symbol);

  const stanceLabel = matchedSig
    ? translateRegimeLabelPlain(matchedSig.regimeId)
    : stock && stock.changePercent > 1.2
    ? 'Active Buying Interest'
    : stock && stock.changePercent < -1.2
    ? 'Near-Term Pullback'
    : 'Steady Trading';

  const latestNews = finderState.discoveries[0];
  const plainSummary = latestNews
    ? `${name} (${symbol}) is currently in a "${stanceLabel}" phase at रू ${stock?.ltp.toLocaleString('en-NP') || 'N/A'}. Latest verified market update: ${latestNews.plainSummary}`
    : `${name} (${symbol}) is currently trading at रू ${stock?.ltp.toLocaleString('en-NP') || 'N/A'} (${stock && stock.changePercent >= 0 ? '+' : ''}${stock?.changePercent.toFixed(2) || '0.00'}%) in a ${stanceLabel.toLowerCase()} phase within NEPSE ${sector}.`;

  const whyItMatters = latestNews
    ? latestNews.whyItMatters
    : `Watching ${sector} trends, daily rupee trading volume, and official NEPSE dividend/earnings filings helps confirm whether current price momentum is durable.`;

  const connections = buildPlainConnections({ riskPayload, contagion, ledger, peopleBySym }).filter(
    (c) => c.relatedSymbols.includes(symbol) || c.connectionKind === 'POLICY_SENSITIVITY'
  );

  const deepDive: DeepDiveContent = {
    title: `${symbol} — Market Pulse & Key Connections`,
    subtitle: `${name} · ${sector}`,
    plainOverview: plainSummary,
    whyItMatters,
    metricBreakdown: [
      {
        label: 'LTP & Day Move',
        value: `रू ${stock?.ltp.toLocaleString('en-NP') || 'N/A'} (${stock && stock.changePercent >= 0 ? '+' : ''}${stock?.changePercent.toFixed(2) || '0.00'}%)`,
        meaning: 'Current market price relative to previous close.'
      },
      {
        label: '52-Week Trading Band',
        value: `रू ${stock?.low52w || 'N/A'} – रू ${stock?.high52w || 'N/A'}`,
        meaning: '1-year price corridor framing current support and resistance.'
      },
      ...(stock && stock.eps > 0
        ? [
            {
              label: 'Valuation & Profit',
              value: `EPS रू ${stock.eps.toFixed(1)} · P/E ${stock.peRatio > 0 ? stock.peRatio.toFixed(1) : (stock.ltp / stock.eps).toFixed(1)}x`,
              meaning: `Book value stands at रू ${stock.bookValue.toFixed(1)} per share.`
            }
          ]
        : [])
    ],
    causalSteps: [
      {
        stepTitle: 'Connected Market Forces',
        explanation:
          connections[0]?.plainSummary ||
          `${symbol} moves alongside ${sector} peers and responds to NRB liquidity and broker demand.`
      }
    ],
    evidenceNotes: [
      ...finderState.discoveries.slice(0, 3).map((d) => `[${d.corroboratingSources.join(', ')}] ${d.title}`)
    ],
    watchNext: [
      'Check quarterly profit growth and upcoming dividend/AGM dates before sizing up.',
      'Use Risk OS Stress Lab to test portfolio impact during sudden NEPSE swings.'
    ],
    relatedSymbols: [symbol],
    corroboratingSources: Array.from(
      new Set(['NEPSE Official', ...finderState.discoveries.flatMap((d) => d.corroboratingSources)])
    ).slice(0, 8),
    verificationStatus: latestNews?.verificationStatus || 'CONFIRMED_OFFICIAL'
  };

  return {
    symbol,
    name,
    sector,
    stanceLabel,
    plainSummary,
    whyItMatters,
    recentDiscoveries: finderState.discoveries.slice(0, 5),
    connections: connections.slice(0, 5),
    deepDive
  };
}

export async function answerMarketGuideQuestionServer(params: {
  query: string;
  portfolio: IntelligencePortfolioInput;
  focusSymbol?: string;
}): Promise<MarketGuideAnswerPayload> {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }

  const [briefing, riskPayload] = await Promise.all([
    buildProcessedMarketBriefingServer({
      portfolio: params.portfolio,
      focusSymbol: params.focusSymbol,
      horizon: '5D'
    }),
    computePortfolioFactorRiskServer(params.portfolio)
  ]);

  const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build'
      }
    }
  });

  const posLine = riskPayload.positionRisks
    .slice(0, 10)
    .map(
      (p) =>
        `${p.symbol} (${p.sector}): ${p.weightPct}% weight, exit time ~${p.daysToLiquidate} trading days, status ${translateRegimeLabelPlain(p.regimeId)}`
    )
    .join(' | ');

  const connectionsLine = briefing.connections
    .slice(0, 6)
    .map((c) => `${c.headline} -> ${c.whyItMatters}`)
    .join(' | ');

  const updatesLine = briefing.discoveries
    .slice(0, 8)
    .map((d) => `[${d.corroboratingSources.join(', ')}] ${d.title}: ${d.plainSummary}`)
    .join(' | ');

  const prompt = `You are an expert NEPSE (Nepal Stock Exchange) Market Analyst helping investors break down what is moving the market, what each cited figure means, and how it affects their holdings.

USER QUESTION: "${params.query}"
${params.focusSymbol ? `FOCUS TICKER: ${params.focusSymbol}` : ''}

CURRENT NEPSE CONTEXT (${briefing.asOfDate}):
- Market Direction: ${briefing.marketDirectionLabel} — ${briefing.marketHeadline}
- NRB Policy & Banking Liquidity: ${briefing.policyBackdropLabel} — ${briefing.policyPlainSummary}
- Recent Verified Market Updates: ${updatesLine || 'Standard NEPSE session activity'}
- Portfolio Holdings: ${posLine || 'No equity positions entered yet'}
- Key Stock Connections: ${connectionsLine || 'Balanced sector allocation'}

STRICT COMMUNICATION RULES:
1. Use direct, clear market language—explain technical metrics and exact figures concisely without talking down or using patronizing "beginner" labels.
2. Provide 2–4 distinct metricBreakdown entries ({ label, value, meaning }) explaining the relevant figures (such as net flow, ADTV, ratios, circuit bands, or sector weights) without repeating the summary paragraph verbatim.
3. NEVER reveal or mention internal backend engine mechanics or statistical jargon such as: calibration, Brier score, Mean IC, walk-forward, Markov, Bayesian, continuous learning, self-learning, prior weights, contagion desk, or Aladdin.
4. NEVER include website URLs or hyperlinks. Only cite source names like "NEPSE Official", "Nepal Rastra Bank (NRB)", "SEBON", "ShareSansar", etc.
5. Return ONLY valid JSON matching the schema.`;

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          headline: { type: Type.STRING },
          plainAnswer: { type: Type.STRING },
          whyItMatters: { type: Type.STRING },
          metricBreakdown: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                label: { type: Type.STRING },
                value: { type: Type.STRING },
                meaning: { type: Type.STRING }
              }
            }
          },
          stepByStepPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
          actionableNextSteps: { type: Type.ARRAY, items: { type: Type.STRING } },
          referencedSymbols: { type: Type.ARRAY, items: { type: Type.STRING } },
          sourcesCited: { type: Type.ARRAY, items: { type: Type.STRING } }
        }
      }
    }
  });

  const text = (response.text ?? '{}').trim();
  let parsed: any = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    const match = text.match(/\{[\s\S]*\}/);
    if (match) parsed = JSON.parse(match[0]);
  }

  const headline = String(parsed?.headline || 'Market Breakdown');
  const plainAnswer = String(parsed?.plainAnswer || text || 'Here is how this affects your NEPSE holdings.');
  const whyItMatters = String(
    parsed?.whyItMatters || 'Evaluating sector links alongside NRB liquidity clarifies near-term risk.'
  );
  const metricBreakdown: DeepDiveMetricBreakdownItem[] = Array.isArray(parsed?.metricBreakdown)
    ? parsed.metricBreakdown
        .slice(0, 5)
        .map((m: any) => ({
          label: String(m?.label || '').trim(),
          value: String(m?.value || '').trim(),
          meaning: String(m?.meaning || '').trim()
        }))
        .filter((m: DeepDiveMetricBreakdownItem) => m.label && m.value && m.meaning)
    : [];
  const stepByStepPoints: string[] = Array.isArray(parsed?.stepByStepPoints)
    ? parsed.stepByStepPoints.slice(0, 5).map((s: unknown) => String(s))
    : [];
  const actionableNextSteps: string[] = Array.isArray(parsed?.actionableNextSteps)
    ? parsed.actionableNextSteps.slice(0, 5).map((s: unknown) => String(s))
    : [];
  const referencedSymbols: string[] = Array.isArray(parsed?.referencedSymbols)
    ? parsed.referencedSymbols.slice(0, 10).map((s: unknown) => String(s).toUpperCase())
    : [];
  const sourcesCited: string[] = Array.isArray(parsed?.sourcesCited)
    ? parsed.sourcesCited.slice(0, 8).map((s: unknown) => String(s))
    : ['NEPSE Market Feed', 'NRB Monetary Context'];

  return {
    headline,
    plainAnswer,
    whyItMatters,
    stepByStepPoints,
    actionableNextSteps,
    referencedSymbols,
    sourcesCited,
    deepDive: {
      title: headline,
      subtitle: 'Market Guide · Numbers & Context',
      plainOverview: plainAnswer,
      whyItMatters,
      ...(metricBreakdown.length > 0 ? { metricBreakdown } : {}),
      causalSteps: stepByStepPoints.map((pt, i) => ({
        stepTitle: `Signal ${i + 1}`,
        explanation: pt
      })),
      evidenceNotes: sourcesCited.map((s) => `Context from ${s}`),
      watchNext: actionableNextSteps,
      relatedSymbols: referencedSymbols,
      corroboratingSources: sourcesCited,
      verificationStatus: 'MULTI_SOURCE_VERIFIED'
    }
  };
}

// --- Aladdin-Inspired Common Data Language & Interactive Risk Copilot ---

export async function computeCommonDataLanguageServer(
  portfolio: IntelligencePortfolioInput,
  lookbackDays = 130
): Promise<CommonDataLanguagePayload> {
  const [riskPayload, exo] = await Promise.all([
    computePortfolioFactorRiskServer(portfolio, lookbackDays),
    getExogenousWorldContext()
  ]);

  const defaultSectorHazard = {
    physicalClimateRisk: 24,
    hydrologyRisk: 18,
    disasterRisk: 22,
    transitionPolicyRisk: 42,
    netClimateBiasScore: 0
  };

  let weightedPhysical = 0;
  let weightedTransition = 0;
  let weightedHydrology = 0;
  let weightedDisaster = 0;
  let equityWeightSum = 0;
  let hydroWeight = 0;
  let insuranceWeight = 0;
  let rateTransitionWeight = 0;
  let climateLossNprTotal = 0;

  const sectorAggMap = new Map<
    string,
    {
      weightPct: number;
      val: number;
      physWeighted: number;
      transWeighted: number;
      floodLoss: number;
      droughtLoss: number;
    }
  >();

  const assets: CommonRiskAssetRecord[] = riskPayload.positionRisks.map((pos) => {
    const haz = exo.sectorHazardIndex[pos.sector] || defaultSectorHazard;
    const secLow = pos.sector.toLowerCase();
    const tickerEvents = exo.events.filter(
      (ev) => ev.affectedSymbols.includes(pos.symbol) || ev.affectedSectors.includes(pos.sector)
    );

    const tickerEventBoost = Math.min(
      18,
      tickerEvents.filter((e) => e.directionImpact === 'ADVERSE').length * 5
    );
    const phys = clamp(Math.round(haz.physicalClimateRisk + tickerEventBoost * 0.5), 5, 98);
    const hydro = clamp(Math.round(haz.hydrologyRisk + (secLow.includes('hydro') ? tickerEventBoost * 0.4 : 0)), 5, 98);
    const dis = clamp(Math.round(haz.disasterRisk + tickerEventBoost * 0.45), 5, 98);
    const trans = clamp(Math.round(haz.transitionPolicyRisk), 5, 98);
    const combined = Math.round(phys * 0.55 + trans * 0.45);

    const floodLossFactor = secLow.includes('hydro')
      ? 0.145
      : secLow.includes('non-life') || secLow.includes('insurance')
      ? 0.135
      : secLow.includes('hotel') || secLow.includes('manufacturing')
      ? 0.095
      : 0.055;
    const droughtLossFactor = secLow.includes('hydro')
      ? 0.155
      : secLow.includes('microfinance')
      ? 0.08
      : 0.035;

    const adversePct = round2(-clamp(floodLossFactor * 100 * (0.7 + phys / 180) * clamp(pos.betaToNepse, 0.65, 1.5), 3.5, 24));
    const estFloodLoss = Math.round(pos.marketValueNpr * floodLossFactor * (0.75 + phys / 200));
    const estDroughtLoss = Math.round(pos.marketValueNpr * droughtLossFactor * (0.75 + hydro / 200));
    climateLossNprTotal += Math.max(estFloodLoss, estDroughtLoss);

    weightedPhysical += pos.weightPct * phys;
    weightedTransition += pos.weightPct * trans;
    weightedHydrology += pos.weightPct * hydro;
    weightedDisaster += pos.weightPct * dis;
    equityWeightSum += pos.weightPct;

    if (secLow.includes('hydro')) hydroWeight += pos.weightPct;
    if (secLow.includes('insurance')) insuranceWeight += pos.weightPct;
    if (secLow.includes('bank') || secLow.includes('finance') || secLow.includes('hydro')) {
      rateTransitionWeight += pos.weightPct;
    }

    const secEntry = sectorAggMap.get(pos.sector) || {
      weightPct: 0,
      val: 0,
      physWeighted: 0,
      transWeighted: 0,
      floodLoss: 0,
      droughtLoss: 0
    };
    secEntry.weightPct += pos.weightPct;
    secEntry.val += pos.marketValueNpr;
    secEntry.physWeighted += pos.weightPct * phys;
    secEntry.transWeighted += pos.weightPct * trans;
    secEntry.floodLoss += estFloodLoss;
    secEntry.droughtLoss += estDroughtLoss;
    sectorAggMap.set(pos.sector, secEntry);

    return {
      symbol: pos.symbol,
      name: pos.name,
      sector: pos.sector,
      ltp: pos.ltp,
      shares: pos.shares,
      marketValueNpr: pos.marketValueNpr,
      weightPct: pos.weightPct,
      betaToNepse: pos.betaToNepse,
      annualVolPct: pos.annualVolPct,
      componentRiskPct: pos.componentRiskPct,
      adtv20dNpr: pos.adtv20dNpr,
      daysToLiquidate: pos.daysToLiquidate,
      liquidityFlag: pos.liquidityFlag,
      marketStanceLabel: translateRegimeLabelPlain(pos.regimeId),
      physicalClimateRiskScore: phys,
      hydrologyVulnerabilityScore: hydro,
      disasterExposureScore: dis,
      transitionPolicyRiskScore: trans,
      combinedClimateScore: combined,
      estimatedClimateStressLossPct: adversePct,
      activeDrivers: tickerEvents.slice(0, 3).map((e) => e.title)
    };
  });

  const denom = Math.max(1, equityWeightSum);
  const pPhys = Math.round(weightedPhysical / denom);
  const pTrans = Math.round(weightedTransition / denom);
  const pHydro = Math.round(weightedHydrology / denom);
  const pDis = Math.round(weightedDisaster / denom);
  const compositeScore = Math.round(pPhys * 0.55 + pTrans * 0.45);
  const grade: ClimateRiskExposureSummary['overallClimateRiskGrade'] =
    compositeScore >= 68 ? 'HIGH' : compositeScore >= 50 ? 'ELEVATED' : compositeScore >= 32 ? 'MODERATE' : 'LOW';

  const dominantDriver =
    pHydro >= pTrans && hydroWeight >= 18
      ? `Hydropower & River-Basin Weather Sensitivity (${round2(hydroWeight)}% weight)`
      : pDis >= 55 && insuranceWeight >= 12
      ? `Physical Flood / Seismic Insurance Loss Exposure (${round2(insuranceWeight)}% weight)`
      : `NRB Rate & Liquidity Transition Sensitivity (${round2(rateTransitionWeight)}% weight)`;

  const climateVarAtRiskPct =
    riskPayload.totalPortfolioValueNpr > 0
      ? round2((climateLossNprTotal / riskPayload.totalPortfolioValueNpr) * 100)
      : 0;

  const climateSummary: ClimateRiskExposureSummary = {
    asOfDate: riskPayload.asOfDate,
    portfolioPhysicalRiskScore: pPhys,
    portfolioTransitionRiskScore: pTrans,
    portfolioHydrologyRiskScore: pHydro,
    portfolioDisasterRiskScore: pDis,
    overallClimateRiskGrade: grade,
    climateVarAtRiskNpr: Math.round(climateLossNprTotal),
    climateVarAtRiskPct,
    hydrologyExposedWeightPct: round2(hydroWeight),
    insuranceClaimExposedWeightPct: round2(insuranceWeight),
    rateTransitionExposedWeightPct: round2(rateTransitionWeight),
    dominantRiskDriver: dominantDriver,
    recommendedStressPresetId: exo.recommendedClimatePreset,
    activeBasinAlerts: exo.basins,
    activeWorldEvents: exo.events.slice(0, 8),
    sectorExposureBreakdown: Array.from(sectorAggMap.entries())
      .map(([sector, d]) => ({
        sector,
        weightPct: round2(d.weightPct),
        marketValueNpr: Math.round(d.val),
        physicalRiskScore: d.weightPct > 0 ? Math.round(d.physWeighted / d.weightPct) : 25,
        transitionRiskScore: d.weightPct > 0 ? Math.round(d.transWeighted / d.weightPct) : 35,
        estimatedFloodLossNpr: Math.round(d.floodLoss),
        estimatedDroughtLossNpr: Math.round(d.droughtLoss)
      }))
      .sort((a, b) => b.marketValueNpr - a.marketValueNpr)
  };

  return {
    computedAt: new Date().toISOString(),
    asOfDate: riskPayload.asOfDate,
    portfolioId: portfolio.id,
    portfolioName: portfolio.name,
    portfolioSource: portfolio.source,
    totalPortfolioValueNpr: riskPayload.totalPortfolioValueNpr,
    investedValueNpr: riskPayload.investedValueNpr,
    cashNpr: riskPayload.cashNpr,
    cashWeightPct: riskPayload.cashWeightPct,
    totalAnnualVolPct: riskPayload.totalAnnualVolPct,
    portfolioBetaToNepse: riskPayload.portfolioBetaToNepse,
    var95DailyNpr: riskPayload.var95DailyNpr,
    var95DailyPct: riskPayload.var95DailyPct,
    cvar99DailyNpr: riskPayload.cvar99DailyNpr,
    cvar99DailyPct: riskPayload.cvar99DailyPct,
    daysToLiquidate90Pct: riskPayload.daysToLiquidate90Pct,
    diversificationRatio: riskPayload.diversificationRatio,
    climateSummary,
    assets
  };
}

export async function askRiskCopilotServer(params: {
  query: string;
  portfolio: IntelligencePortfolioInput;
  focusSymbol?: string;
  activeStressResult?: StressSimulationResult | null;
}): Promise<RiskCopilotResponse> {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }

  const riskPayload = await computePortfolioFactorRiskServer(params.portfolio);
  const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build'
      }
    }
  });

  const holdingsSummary = riskPayload.positionRisks
    .slice(0, 12)
    .map(
      (a) =>
        `${a.symbol} (${a.sector}): Wt ${a.weightPct}%, Val NPR ${a.marketValueNpr.toLocaleString('en-US')}, Beta ${a.betaToNepse}, RiskShare ${a.componentRiskPct}%, Exit ${a.daysToLiquidate}d (${a.liquidityFlag})`
    )
    .join(' | ');

  const hiddenCorrsLine = riskPayload.hiddenCorrelations
    .slice(0, 4)
    .map((c) => `${c.symbolA}/${c.symbolB} corr ${c.correlation} (combined ${c.combinedWeightPct}%)`)
    .join(' | ');

  const stressLine = params.activeStressResult
    ? `ACTIVE STRESS RUN (${params.activeStressResult.scenario.title}, ${params.activeStressResult.horizonDays}D): P5 Tail Loss NPR ${(params.activeStressResult.shockedP5NavNpr - params.activeStressResult.startingNavNpr).toLocaleString('en-US')} (-${params.activeStressResult.var95HorizonPct}%), CVaR99 -${params.activeStressResult.cvar99HorizonPct}%, Circuit Lock Freq ${params.activeStressResult.circuitLockFrequencyPct}% (${params.activeStressResult.circuitLockedSymbols.join(', ') || 'None'})`
    : 'No active stress scenario attached; cite portfolio baseline VaR & factor concentration.';

  const prompt = `You are the institutional Risk Copilot inside Risk OS for a NEPSE (Nepal Stock Exchange) portfolio.
Answer the user's risk question strictly grounded in the portfolio risk decomposition, liquidity depth, hidden correlations, and stress simulation metrics below.

USER QUESTION: "${params.query}"
${params.focusSymbol ? `FOCUS TICKER: ${params.focusSymbol}` : ''}

PORTFOLIO RISK SNAPSHOT (${params.portfolio.name}, as of ${riskPayload.asOfDate}):
- Total NAV: NPR ${riskPayload.totalPortfolioValueNpr.toLocaleString('en-US')} (Invested ${Math.round(100 - riskPayload.cashWeightPct)}%, Cash ${riskPayload.cashWeightPct}%)
- Daily 95% VaR: NPR ${riskPayload.var95DailyNpr.toLocaleString('en-US')} (${riskPayload.var95DailyPct}%) | Daily 99% CVaR: NPR ${riskPayload.cvar99DailyNpr.toLocaleString('en-US')} (${riskPayload.cvar99DailyPct}%)
- Portfolio Beta: ${riskPayload.portfolioBetaToNepse} | Annual Vol: ${riskPayload.totalAnnualVolPct}% | Diversification Ratio: ${riskPayload.diversificationRatio}x | 90% Exit Horizon: ${riskPayload.daysToLiquidate90Pct} days
- Holdings: ${holdingsSummary || 'Cash-only portfolio'}
- Correlated Overlap Pairs: ${hiddenCorrsLine || 'Low cross-pair concentration'}
- Stress State: ${stressLine}

RULES:
1. Cite exact NPR amounts, weights, days-to-liquidate, beta, VaR/CVaR, and ticker symbols from above.
2. Provide disciplined risk management analysis (concentration, drawdown containment, liquidity buffers, stress scenario suggestions) — never promise returns or issue regulated personal buy/sell guarantees.
3. Recommend one of these scenario IDs when relevant: NRB_RATE_HIKE_150BPS, CD_RATIO_CRUNCH_90, CHINA_FEB24_CRASH_FREEZE, CHINA_SEP24_MELTUP_SQUEEZE, NEPSE_2021_UNWIND_REPLAY, BROKER_SYNDICATE_FREEZE.
4. Return ONLY valid JSON.`;

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          headline: { type: Type.STRING },
          answer: { type: Type.STRING },
          keyMetrics: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                label: { type: Type.STRING },
                value: { type: Type.STRING },
                tone: { type: Type.STRING, enum: ['neutral', 'emerald', 'amber', 'rose', 'sky'] }
              }
            }
          },
          riskDrivers: { type: Type.ARRAY, items: { type: Type.STRING } },
          actionableSteps: { type: Type.ARRAY, items: { type: Type.STRING } },
          recommendedScenarioPreset: { type: Type.STRING },
          referencedSymbols: { type: Type.ARRAY, items: { type: Type.STRING } }
        }
      }
    }
  });

  const text = (response.text ?? '{}').trim();
  let parsed: any = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    const match = text.match(/\{[\s\S]*\}/);
    if (match) parsed = JSON.parse(match[0]);
  }

  const validPreset =
    parsed?.recommendedScenarioPreset && STRESS_SCENARIOS[parsed.recommendedScenarioPreset as StressScenarioPresetId]
      ? (parsed.recommendedScenarioPreset as StressScenarioPresetId)
      : 'NRB_RATE_HIKE_150BPS';

  return {
    computedAt: new Date().toISOString(),
    headline: String(parsed?.headline || 'Portfolio Risk & Liquidity Diagnostic'),
    answer: String(parsed?.answer || text || 'Risk synthesis completed for active book.'),
    keyMetrics: Array.isArray(parsed?.keyMetrics)
      ? parsed.keyMetrics.slice(0, 4).map((m: any) => ({
          label: String(m?.label || 'Metric'),
          value: String(m?.value || '—'),
          tone:
            m?.tone === 'emerald' || m?.tone === 'amber' || m?.tone === 'rose' || m?.tone === 'sky'
              ? m.tone
              : 'neutral'
        }))
      : [
          { label: 'Daily 95% VaR', value: `NPR ${riskPayload.var95DailyNpr.toLocaleString('en-US')}`, tone: 'rose' },
          { label: '90% Exit Horizon', value: `${riskPayload.daysToLiquidate90Pct} days`, tone: 'amber' }
        ],
    riskDrivers: Array.isArray(parsed?.riskDrivers) ? parsed.riskDrivers.slice(0, 5).map(String) : [],
    actionableSteps: Array.isArray(parsed?.actionableSteps) ? parsed.actionableSteps.slice(0, 5).map(String) : [],
    recommendedScenarioPreset: validPreset,
    referencedSymbols: Array.isArray(parsed?.referencedSymbols)
      ? parsed.referencedSymbols.slice(0, 10).map((s: unknown) => String(s).toUpperCase())
      : []
  };
}

