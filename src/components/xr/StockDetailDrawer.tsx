import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  X,
  TrendingUp,
  TrendingDown,
  ArrowUpRight,
  ArrowDownRight,
  Minus,
  Building2,
  Sparkles,
  Volume2,
  FileText,
  ChevronRight,
  ExternalLink,
  ShieldCheck,
  CheckCircle2,
  Loader2,
  Play,
  Square,
  Share2,
  Gift,
  Coins,
  Download,
  Award,
  BarChart3,
  Info,
  Calculator,
  AlertCircle,
  Scale,
  Users,
  Activity,
  CandlestickChart,
  Zap,
  Layers,
  Bookmark,
  Briefcase,
  NotebookPen,
  Trash2,
  Compass,
  BookOpen
} from 'lucide-react';
import { useEscapeToClose } from '../../hooks/useOverlayDismiss';
import { fetchTickerPulseSummary } from '../../services/intelligenceCoreService';
import type { TickerPulseSummaryPayload } from '../../types/intelligenceCore';
import { useDeepDive } from '../../context/DeepDiveContext';
import { NepseStock, NEPSE_SECTORS } from '../../data/nepseData';
import { classifyNepseSecurity } from '../../utils/securityClassifier';
import { buildStockFullHistoryFromReal, CorporateAction, StockFullHistory } from '../../data/nepseHistoryData';
import {
  computeTechnicalIndicators,
  generate30DayPriceHistory,
  SparklinePoint,
  SparklineSummary
} from '../../utils/sparklineData';
import {
  useMarketSnapshot,
  useStockDetail,
  useFloorsheetData,
  useOrderBook,
  useLiveChartPulse,
  useStreamTelemetry
} from '../../services/marketDataService';
import { TradingViewCandlestickChart } from '../terminal/TradingViewCandlestickChart';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
  CartesianGrid,
  ReferenceLine,
  Cell
} from 'recharts';
import { spatialAudio } from '../../utils/spatialAudio';
import { PeerComparisonScatterPlot } from './PeerComparisonScatterPlot';
import { SectorPerformanceSummary } from './SectorPerformanceSummary';
import { SentimentAnalysisGauge } from './SentimentAnalysisGauge';
import {
  buildSymbolFloorsheetFlowMap,
  getStockSmartMoneyProfile
} from '../../services/institutionalSmartMoney';
import { VolatilityAlertBanner } from './VolatilityAlertBanner';
import { PeerComparisonCard } from './PeerComparisonCard';
import { FundamentalsExplainerDesk } from './FundamentalsExplainerDesk';
import { AccumulationDistributionGauge } from './AccumulationDistributionGauge';
import { StockVsNepseComparisonCard } from './StockVsNepseComparisonCard';
import { SmartMoneyAlertBanner } from './SmartMoneyAlertBanner';
import { RegimeAnalysisPanel } from '../terminal/RegimeAnalysisPanel';
import { RegimeProofModal } from '../terminal/RegimeProofModal';
import { computeStockRegimeModel, RegimeInferenceRecord } from '../../utils/regimeMarkovModel';
import {
  adjustHistoricalSeries,
  adjustPriceSeries,
  PriceAdjustmentMode
} from '../../utils/priceAdjuster';
import { CompanyDossierTab } from './CompanyDossierTab';
import { OneClickTradeModal } from '../terminal/OneClickTradeModal';
import { StockContextMenu } from '../terminal/StockContextMenu';

const RESEARCH_NOTES_STORAGE_KEY = 'nepse_research_notes_v1';

interface StoredResearchNote {
  text: string;
  updatedAt: string;
}

function readStockResearchNote(symbol: string): StoredResearchNote {
  try {
    const raw = localStorage.getItem(RESEARCH_NOTES_STORAGE_KEY);
    if (!raw) return { text: '', updatedAt: '' };
    const parsed = JSON.parse(raw) as Record<string, StoredResearchNote | string>;
    const entry = parsed[symbol.toUpperCase()];
    if (typeof entry === 'string') {
      return { text: entry, updatedAt: '' };
    }
    if (entry && typeof entry.text === 'string') {
      return { text: entry.text, updatedAt: entry.updatedAt || '' };
    }
  } catch {
    // ignore storage read errors
  }
  return { text: '', updatedAt: '' };
}

function writeStockResearchNote(symbol: string, text: string): string {
  const nowIso = new Date().toISOString();
  try {
    const raw = localStorage.getItem(RESEARCH_NOTES_STORAGE_KEY);
    const parsed: Record<string, StoredResearchNote> = raw ? JSON.parse(raw) : {};
    const key = symbol.toUpperCase();
    if (!text.trim()) {
      delete parsed[key];
    } else {
      parsed[key] = { text, updatedAt: nowIso };
    }
    localStorage.setItem(RESEARCH_NOTES_STORAGE_KEY, JSON.stringify(parsed));
  } catch {
    // ignore storage write errors
  }
  return text.trim() ? nowIso : '';
}

interface Props {
  stock: NepseStock;
  onClose: () => void;
  onViewReport?: (symbol: string) => void;
  onSelectStock?: (stock: NepseStock) => void;
  onOpenBrokerFlow?: (symbol?: string) => void;
  onOpenTechnicalChart?: (symbol: string) => void;
  isWatched?: boolean;
  onToggleWatchlist?: (symbol: string) => void;
}

export const StockDetailDrawer: React.FC<Props> = ({
  stock,
  onClose,
  onViewReport,
  onSelectStock,
  onOpenBrokerFlow,
  onOpenTechnicalChart,
  isWatched = false,
  onToggleWatchlist,
}) => {
  const [activeTab, setActiveTab] = useState<'overview' | 'dossier' | 'regime' | 'dividends' | 'peerscatter'>('overview');
  const [regimeProofRecord, setRegimeProofRecord] = useState<RegimeInferenceRecord | null>(null);
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);
  const [loadingAudio, setLoadingAudio] = useState(false);
  const [audioElement, setAudioElement] = useState<HTMLAudioElement | null>(null);
  const [audioError, setAudioError] = useState<string | null>(null);
  const audioObjectUrlRef = useRef<string | null>(null);

  const [pulseIntervalMs, setPulseIntervalMs] = useState<number>(10_000);
  const [priceAdjustmentMode, setPriceAdjustmentMode] = useState<PriceAdjustmentMode>('adjusted');
  const [showAdjustmentLedger, setShowAdjustmentLedger] = useState<boolean>(false);
  const [tradeModalOpen, setTradeModalOpen] = useState<boolean>(false);
  const [contextMenuPos, setContextMenuPos] = useState<{ x: number; y: number } | null>(null);
  const [researchNote, setResearchNote] = useState<string>(() => readStockResearchNote(stock.symbol).text);
  const [noteSavedAt, setNoteSavedAt] = useState<string>(() => readStockResearchNote(stock.symbol).updatedAt);
  const { openDeepDive } = useDeepDive();
  const [tickerPulse, setTickerPulse] = useState<TickerPulseSummaryPayload | null>(null);
  const [isLoadingPulse, setIsLoadingPulse] = useState(false);

  useEffect(() => {
    const loaded = readStockResearchNote(stock.symbol);
    setResearchNote(loaded.text);
    setNoteSavedAt(loaded.updatedAt);
    setContextMenuPos(null);
    setAudioError(null);

    let cancelled = false;
    setIsLoadingPulse(true);
    void fetchTickerPulseSummary(stock.symbol)
      .then((res) => {
        if (!cancelled) setTickerPulse(res);
      })
      .catch(() => {
        if (!cancelled) setTickerPulse(null);
      })
      .finally(() => {
        if (!cancelled) setIsLoadingPulse(false);
      });

    return () => {
      cancelled = true;
    };
  }, [stock.symbol]);

  useEffect(() => {
    return () => {
      if (audioElement) {
        audioElement.pause();
        audioElement.src = '';
      }
      if (audioObjectUrlRef.current) {
        URL.revokeObjectURL(audioObjectUrlRef.current);
        audioObjectUrlRef.current = null;
      }
      setIsPlayingAudio(false);
    };
  }, [audioElement, stock.symbol]);

  const handleResearchNoteChange = (nextText: string) => {
    setResearchNote(nextText);
    const savedIso = writeStockResearchNote(stock.symbol, nextText);
    setNoteSavedAt(savedIso);
  };

  useEscapeToClose(!tradeModalOpen && !contextMenuPos && !regimeProofRecord, onClose);

  // Active Snapshot Service, Floorsheet, Live Pulse & Real Stock Detail Context
  const { asOfDate, fullDate, stocks: snapshotStocks, history30dMap, regimeHistoryMap } = useMarketSnapshot();
  const { pulsedStocks, lastPulseAt } = useLiveChartPulse(pulseIntervalMs);
  const streamTelemetry = useStreamTelemetry();
  const { trades: floorsheetTrades, brokers: floorsheetBrokers, brokersMaskedIntraday } = useFloorsheetData();
  const { detail: stockDetail, isLoading: isDetailLoading } = useStockDetail(stock.symbol, true);
  const { orderBook } = useOrderBook(stock.symbol, activeTab === 'overview');

  const pulsedActiveStock = useMemo(() => {
    return pulsedStocks.find((s) => s.symbol === stock.symbol) || stock;
  }, [pulsedStocks, stock]);

  const effectivePeerUniverse = pulsedStocks.length > 0 ? pulsedStocks : snapshotStocks;

  const combinedRegimeHistoryMap = useMemo(() => {
    const out: Record<string, Array<{ date: string; price: number; volume?: number }>> = {};
    for (const [sym, bars] of Object.entries(history30dMap)) {
      out[sym.toUpperCase()] = bars;
    }
    for (const [sym, bars] of Object.entries(regimeHistoryMap)) {
      if (bars && bars.length > 0) {
        out[sym.toUpperCase()] = bars;
      }
    }
    return out;
  }, [history30dMap, regimeHistoryMap]);
  const isPositive = pulsedActiveStock.changePercent >= 0;
  const sectorMeta = NEPSE_SECTORS[pulsedActiveStock.sector];
  const resolvedAssetClass =
    pulsedActiveStock.assetClass ||
    classifyNepseSecurity({
      symbol: pulsedActiveStock.symbol,
      name: pulsedActiveStock.name,
      rawSector: pulsedActiveStock.sector,
      ltp: pulsedActiveStock.ltp
    }).assetClass;

  // Fetch 5-year dividend & corporate actions history from real API payload
  const stockHistory: StockFullHistory | null = useMemo(() => {
    if (!stockDetail) return null;
    return buildStockFullHistoryFromReal(stockDetail);
  }, [stockDetail]);

  const corporateActions: CorporateAction[] = useMemo(() => {
    return stockHistory?.corporateActions || [];
  }, [stockHistory]);

  // Backward-adjusted 1Y and 5Y OHLCV series + cumulative adjustment ledger
  const adjusted1YResult = useMemo(() => {
    return adjustHistoricalSeries(stockDetail?.history1Y || [], corporateActions, priceAdjustmentMode);
  }, [stockDetail?.history1Y, corporateActions, priceAdjustmentMode]);

  const adjusted5YResult = useMemo(() => {
    return adjustHistoricalSeries(
      stockDetail?.history5Y || stockDetail?.history1Y || [],
      corporateActions,
      priceAdjustmentMode
    );
  }, [stockDetail?.history5Y, stockDetail?.history1Y, corporateActions, priceAdjustmentMode]);

  // 30-Day historical daily price series (adjusted or raw per mode) + live session LTP
  const sparklineSummary: SparklineSummary = useMemo(() => {
    const rawSeries =
      stockDetail?.history30D && stockDetail.history30D.length > 0
        ? stockDetail.history30D.map((d) => ({ date: d.date, price: d.price }))
        : history30dMap[stock.symbol] || [];

    const adjustedCompact = adjustPriceSeries(
      rawSeries,
      stockDetail?.history5Y || stockDetail?.history1Y || [],
      corporateActions,
      priceAdjustmentMode
    ).series;

    return generate30DayPriceHistory(pulsedActiveStock, adjustedCompact);
  }, [
    pulsedActiveStock,
    stock.symbol,
    stockDetail,
    history30dMap,
    corporateActions,
    priceAdjustmentMode
  ]);

  // Live technical indicators pulse (RSI-14, MACD 12/26/9, SMA-20, EMA-50)
  const technicalPulse = useMemo(() => {
    const hist1Y = adjusted1YResult.series;
    const baseSeries =
      hist1Y.length > 0
        ? hist1Y.map((pt) => ({ date: pt.date, price: pt.close }))
        : sparklineSummary.points.map((pt) => ({ date: pt.fullDate, price: pt.price }));

    const merged = [...baseSeries];
    if (pulsedActiveStock.ltp > 0) {
      if (merged.length > 0) {
        merged[merged.length - 1] = { ...merged[merged.length - 1], price: pulsedActiveStock.ltp };
      } else {
        merged.push({ date: 'Live', price: pulsedActiveStock.ltp });
      }
    }
    return computeTechnicalIndicators(merged, stock.symbol, lastPulseAt || new Date().toISOString());
  }, [adjusted1YResult.series, sparklineSummary.points, pulsedActiveStock.ltp, stock.symbol, lastPulseAt]);

  // Compute Adjusted vs Unadjusted 52-Week High/Low
  const range52wStats = useMemo(() => {
    const rawHigh = stock.high52w || pulsedActiveStock.ltp;
    const rawLow = stock.low52w || pulsedActiveStock.ltp;
    const adjSeries = adjusted1YResult.series;
    if (priceAdjustmentMode === 'unadjusted' || adjSeries.length === 0) {
      return {
        high52w: rawHigh,
        low52w: rawLow,
        rawHigh,
        rawLow,
        isAdjustedDifferent: false
      };
    }
    let adjH = pulsedActiveStock.ltp;
    let adjL = pulsedActiveStock.ltp > 0 ? pulsedActiveStock.ltp : Number.POSITIVE_INFINITY;
    for (const pt of adjSeries) {
      const h = pt.high > 0 ? pt.high : pt.close;
      const l = pt.low > 0 ? pt.low : pt.close;
      if (h > adjH) adjH = h;
      if (l > 0 && l < adjL) adjL = l;
    }
    if (!Number.isFinite(adjL)) adjL = rawLow;
    const high52w = Math.round(adjH * 100) / 100;
    const low52w = Math.round(adjL * 100) / 100;
    const isAdjustedDifferent =
      Math.abs(high52w - rawHigh) > 0.5 || Math.abs(low52w - rawLow) > 0.5;
    return { high52w, low52w, rawHigh, rawLow, isAdjustedDifferent };
  }, [stock.high52w, stock.low52w, pulsedActiveStock.ltp, adjusted1YResult.series, priceAdjustmentMode]);

  // Summary Metrics
  const total5YrBonus = useMemo(() => {
    return corporateActions.reduce((acc, c) => acc + c.bonusSharePercent, 0);
  }, [corporateActions]);

  const total5YrCash = useMemo(() => {
    return corporateActions.reduce((acc, c) => acc + c.cashDividendPercent, 0);
  }, [corporateActions]);

  const avgAnnualPayout = useMemo(() => {
    if (corporateActions.length === 0) return '0.0';
    return (
      corporateActions.reduce((acc, c) => acc + c.totalDividendPercent, 0) /
      corporateActions.length
    ).toFixed(1);
  }, [corporateActions]);

  // Chronological dividend history (from earliest to latest) for time-series trend analysis
  const chronologicalDividendHistory = useMemo(() => {
    return [...corporateActions].reverse().map((c) => ({
      ...c,
      dividendYieldPercent: c.totalDividendPercent,
      cashYieldPercent: c.cashDividendPercent,
      bonusYieldPercent: c.bonusSharePercent,
    }));
  }, [corporateActions]);

  const peakDividendYield = useMemo(() => {
    if (corporateActions.length === 0) return 0;
    return Math.max(...corporateActions.map((c) => c.totalDividendPercent));
  }, [corporateActions]);

  const minDividendYield = useMemo(() => {
    if (corporateActions.length === 0) return 0;
    return Math.min(...corporateActions.map((c) => c.totalDividendPercent));
  }, [corporateActions]);

  const smartMoneyProfile = useMemo(() => {
    return getStockSmartMoneyProfile(
      stock.symbol,
      snapshotStocks,
      floorsheetTrades,
      floorsheetBrokers
    );
  }, [stock.symbol, snapshotStocks, floorsheetTrades, floorsheetBrokers]);

  const flowMetric = useMemo(() => {
    return (
      buildSymbolFloorsheetFlowMap(snapshotStocks, floorsheetTrades, floorsheetBrokers).get(
        stock.symbol
      ) || null
    );
  }, [stock.symbol, snapshotStocks, floorsheetTrades, floorsheetBrokers]);

  // Peer-Average Dividend Yield Comparison for the same sector (driven by pulsed stocks)
  const sectorPeers = useMemo(() => {
    return effectivePeerUniverse.filter((s) => s.sector === stock.sector);
  }, [effectivePeerUniverse, stock.sector]);

  const peerAnalytics = useMemo(() => {
    if (sectorPeers.length === 0) {
      return {
        avgYield: stock.dividendYield,
        topYield: stock.dividendYield,
        topPeer: stock.symbol,
        zeroCount: stock.dividendYield === 0 ? 1 : 0,
        payingCount: stock.dividendYield > 0 ? 1 : 0,
        spread: 0,
        rank: 1,
        totalPeers: 1,
        benchmarkPeers: [stock],
        chartData: []
      };
    }

    const totalYield = sectorPeers.reduce((acc, p) => acc + p.dividendYield, 0);
    const avgYield = Math.round((totalYield / sectorPeers.length) * 100) / 100;

    const sorted = [...sectorPeers].sort((a, b) => b.dividendYield - a.dividendYield);
    const topPeer = sorted[0];
    const topYield = topPeer.dividendYield;

    const zeroCount = sectorPeers.filter((p) => p.dividendYield === 0).length;
    const payingCount = sectorPeers.length - zeroCount;
    const spread = Math.round((stock.dividendYield - avgYield) * 100) / 100;
    const rank = sorted.findIndex((p) => p.symbol === stock.symbol) + 1;

    // Pick top representative peers + include current stock
    const benchmarkPeers: NepseStock[] = [];
    for (const p of sorted) {
      if (benchmarkPeers.length < 5) {
        benchmarkPeers.push(p);
      }
    }
    if (!benchmarkPeers.some((p) => p.symbol === stock.symbol)) {
      benchmarkPeers.push(stock);
    }

    const chartData = [
      ...benchmarkPeers.map((p) => ({
        symbol: p.symbol,
        name: p.name,
        dividendYield: p.dividendYield,
        isCurrentStock: p.symbol === stock.symbol,
        isSectorAvg: false,
        fill: p.symbol === stock.symbol ? '#10b981' : '#38bdf8'
      })),
      {
        symbol: 'PEER AVG',
        name: `${stock.sector} Average`,
        dividendYield: avgYield,
        isCurrentStock: false,
        isSectorAvg: true,
        fill: '#f59e0b'
      }
    ];

    return {
      avgYield,
      topYield,
      topPeer: topPeer.symbol,
      zeroCount,
      payingCount,
      spread,
      rank: rank > 0 ? rank : sectorPeers.length,
      totalPeers: sectorPeers.length,
      benchmarkPeers,
      chartData
    };
  }, [sectorPeers, stock]);

  const isZeroDividend = useMemo(() => {
    return corporateActions.length === 0 && stock.dividendYield === 0;
  }, [corporateActions, stock.dividendYield]);

  // Forward Dividend Outlook calculation based on historical payout ratio and current earnings growth trend
  const forwardDividendOutlook = useMemo(() => {
    // 1. Calculate quarterly earnings growth trend
    let earningsGrowthTrend = 0;
    if (stock.quarterlyFinancials && stock.quarterlyFinancials.length >= 2) {
      const qFirst = stock.quarterlyFinancials[0].net_income;
      const qLast = stock.quarterlyFinancials[stock.quarterlyFinancials.length - 1].net_income;
      if (Math.abs(qFirst) > 0.01) {
        earningsGrowthTrend = Math.round(((qLast - qFirst) / Math.abs(qFirst)) * 1000) / 10;
      }
    } else {
      earningsGrowthTrend = 0;
    }

    // 2. Handle zero dividend / negative EPS stocks
    if (isZeroDividend || stock.eps <= 0) {
      return {
        isZeroDividend: true,
        historicalPayoutRatio: 0.0,
        earningsGrowthTrend,
        projectedTotalPercent: 0.0,
        projectedBonusPercent: 0.0,
        projectedCashPercent: 0.0,
        projectedForwardYield: 0.0,
        payoutRange: '0.00%',
        outlookStance: 'Zero Distribution (Capital Conservation)',
        keyDriver: stock.eps <= 0 ? `Negative / Zero EPS (रू ${stock.eps.toFixed(2)})` : 'No Recorded Dividend Declarations',
        outlookDescription: `${stock.name} (${stock.symbol}) has no recorded dividend distribution declarations or is operating under capital conservation (trailing EPS रू ${stock.eps.toFixed(2)}).`
      };
    }

    // 3. For dividend-paying stocks
    const totalHistoricalPayout = corporateActions.reduce((sum, c) => sum + c.totalDividendPercent, 0);
    const avgHistoricalPayout = corporateActions.length > 0 ? totalHistoricalPayout / corporateActions.length : stock.dividendYield;
    // Calculate payout ratio relative to par value रू 100
    const historicalPayoutRatio = Math.min(85, Math.max(20, Math.round((avgHistoricalPayout / Math.max(1, stock.eps)) * 1000) / 10));

    // Clamp earnings growth impact between -25% and +30%
    const growthMultiplier = 1 + Math.max(-0.25, Math.min(0.30, earningsGrowthTrend / 100));
    const projectedEps = Math.max(1, stock.eps * growthMultiplier);

    // Projected total dividend %
    const projectedTotalPercent = Math.max(0, Math.round((projectedEps * (historicalPayoutRatio / 100)) * 10) / 10);

    // Historical bonus vs cash breakdown
    const totalBonus = corporateActions.reduce((sum, c) => sum + c.bonusSharePercent, 0);
    const bonusRatio = totalHistoricalPayout > 0 ? totalBonus / totalHistoricalPayout : 0.4;
    const projectedBonusPercent = Math.round((projectedTotalPercent * bonusRatio) * 10) / 10;
    const projectedCashPercent = Math.round((projectedTotalPercent - projectedBonusPercent) * 10) / 10;
    const projectedForwardYield = Math.round((projectedTotalPercent / stock.ltp) * 10000) / 100;

    const lowRange = Math.max(0, Math.round(projectedTotalPercent * 0.9 * 10) / 10);
    const highRange = Math.round(projectedTotalPercent * 1.15 * 10) / 10;
    const payoutRange = `${lowRange.toFixed(1)}% – ${highRange.toFixed(1)}%`;

    let outlookStance = 'Stable Distribution Capacity';
    if (projectedForwardYield >= 4.0) outlookStance = 'High-Yield Distribution Outlook';
    else if (earningsGrowthTrend > 15) outlookStance = 'Growth-Accretive Dividend Horizon';

    return {
      isZeroDividend: false,
      historicalPayoutRatio,
      earningsGrowthTrend,
      projectedTotalPercent,
      projectedBonusPercent,
      projectedCashPercent,
      projectedForwardYield,
      payoutRange,
      outlookStance,
      keyDriver: `Historical Payout Ratio (${historicalPayoutRatio.toFixed(1)}%) & Quarterly Trajectory (${earningsGrowthTrend >= 0 ? '+' : ''}${earningsGrowthTrend.toFixed(1)}%)`,
      outlookDescription: `Based on a ${historicalPayoutRatio.toFixed(1)}% historical payout ratio and a trailing earnings momentum of ${earningsGrowthTrend >= 0 ? '+' : ''}${earningsGrowthTrend.toFixed(1)}%, ${stock.symbol} is projected to maintain a potential dividend distribution capacity of ${payoutRange} (estimated ~${projectedBonusPercent.toFixed(1)}% bonus / ~${projectedCashPercent.toFixed(1)}% cash) for the upcoming fiscal review.`
    };
  }, [stock, corporateActions, isZeroDividend]);

  const handlePlayVoiceBriefing = async () => {
    if (isPlayingAudio && audioElement) {
      audioElement.pause();
      audioElement.currentTime = 0;
      setIsPlayingAudio(false);
      return;
    }

    try {
      setAudioError(null);
      setLoadingAudio(true);
      spatialAudio.playTick();

      if (audioElement) {
        audioElement.pause();
        audioElement.src = '';
      }
      if (audioObjectUrlRef.current) {
        URL.revokeObjectURL(audioObjectUrlRef.current);
        audioObjectUrlRef.current = null;
      }

      const liveStock = pulsedActiveStock;
      const livePositive = liveStock.changePercent >= 0;
      const peSentence =
        Number.isFinite(liveStock.peRatio) && liveStock.peRatio > 0
          ? ` with a price to earnings ratio of ${liveStock.peRatio.toFixed(1)}`
          : '';
      const insightText = liveStock.keyInsights?.[0] || liveStock.description || '';
      const textToSpeak = `Executive briefing for ${liveStock.name}, trading under ticker ${liveStock.symbol} on the Nepal Stock Exchange. Current price is ${liveStock.ltp.toFixed(1)} Nepalese Rupees, ${livePositive ? 'up' : 'down'} ${Math.abs(liveStock.changePercent).toFixed(2)} percent today. Market capitalization stands at ${(liveStock.marketCapCrores / 100).toFixed(2)} Arba Rupees${peSentence}.${insightText ? ` Key highlight: ${insightText}` : ''}`;

      const res = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: textToSpeak }),
      });

      if (!res.ok) {
        const errPayload = await res.json().catch(() => null);
        throw new Error(errPayload?.error || `TTS request failed (HTTP ${res.status})`);
      }

      const blob = await res.blob();
      if (!blob || blob.size === 0) {
        throw new Error('Received empty audio stream from server');
      }

      const audioUrl = URL.createObjectURL(blob);
      audioObjectUrlRef.current = audioUrl;
      const audio = new Audio(audioUrl);

      audio.onended = () => {
        setIsPlayingAudio(false);
        if (audioObjectUrlRef.current === audioUrl) {
          URL.revokeObjectURL(audioUrl);
          audioObjectUrlRef.current = null;
        }
      };

      audio.onerror = () => {
        setIsPlayingAudio(false);
        setAudioError('Browser failed to decode audio briefing.');
        if (audioObjectUrlRef.current === audioUrl) {
          URL.revokeObjectURL(audioUrl);
          audioObjectUrlRef.current = null;
        }
      };

      setAudioElement(audio);
      await audio.play();
      setIsPlayingAudio(true);
    } catch (e: any) {
      const msg = e?.message || 'Unable to generate voice briefing';
      setAudioError(msg);
      setIsPlayingAudio(false);
      console.warn('Audio briefing unavailable:', msg);
    } finally {
      setLoadingAudio(false);
    }
  };

  const handleExportDividendsCSV = () => {
    const headers = [
      'Fiscal Year',
      'Year',
      'Bonus Share %',
      'Cash Dividend %',
      'Total Dividend %',
      'Book Closure Date',
      'AGM Date'
    ];

    const rows = corporateActions.map((c) => [
      c.fiscalYear,
      c.year,
      c.bonusSharePercent,
      c.cashDividendPercent,
      c.totalDividendPercent,
      c.bookClosureDate,
      c.agmDate
    ]);

    const csvContent =
      'data:text/csv;charset=utf-8,' +
      [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute(
      'download',
      `nepse_${stock.symbol}_dividend_history_${new Date().toISOString().slice(0, 10)}.csv`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-[1px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`${stock.symbol} Stock Inspector`}
    >
      <div
        className="w-full md:max-w-xl h-full bg-stone-950/95 border-l border-stone-800 text-stone-100 shadow-2xl backdrop-blur-md flex flex-col overflow-hidden animate-in slide-in-from-right duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Sticky Top Header (supports Right-Click Context Menu) */}
        <div
          className="shrink-0 p-4 border-b border-stone-800/80 bg-stone-900/90 backdrop-blur-sm"
          onContextMenu={(e) => {
            e.preventDefault();
            setContextMenuPos({ x: e.clientX, y: e.clientY });
          }}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 mb-1 text-[11px] font-mono text-stone-400 flex-wrap">
                <span
                  className={`px-1.5 py-0.2 rounded border text-[9px] uppercase font-bold ${
                    resolvedAssetClass === 'Debenture'
                      ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                      : resolvedAssetClass === 'Mutual Fund'
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                      : 'bg-sky-500/15 text-sky-300 border-sky-500/30'
                  }`}
                >
                  {resolvedAssetClass}
                </span>
                <span className="font-semibold" style={{ color: sectorMeta?.color || '#38bdf8' }}>
                  {stock.sector}
                </span>
                <span aria-hidden="true">·</span>
                <span>NEPSE Dossier</span>
              </div>
              <h2 className="text-2xl font-bold font-display tracking-tight text-white flex items-center gap-2">
                {stock.symbol}
                <span className="text-xs font-normal font-sans text-stone-400">रू</span>
              </h2>
              <p className="text-xs text-stone-400 line-clamp-1">{stock.name}</p>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {onToggleWatchlist && (
                <button
                  type="button"
                  onClick={() => onToggleWatchlist(stock.symbol)}
                  className={`px-2.5 py-1.5 rounded-lg border text-xs font-mono font-medium flex items-center gap-1 transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                    isWatched
                      ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                      : 'bg-stone-800/80 hover:bg-stone-800 text-stone-300 hover:text-white border-stone-700'
                  }`}
                  title={isWatched ? 'Remove from Watchlist' : 'Pin to Watchlist'}
                >
                  <Bookmark className={`w-3.5 h-3.5 ${isWatched ? 'fill-amber-400 text-amber-400' : ''}`} />
                  <span>{isWatched ? 'Pinned' : 'Pin'}</span>
                </button>
              )}
              {onViewReport && (
                <button
                  type="button"
                  onClick={() => onViewReport(stock.symbol)}
                  className="px-2.5 py-1.5 rounded-lg bg-sky-500/10 hover:bg-sky-500/20 text-sky-400 border border-sky-500/30 text-xs font-mono font-medium flex items-center gap-1.5 transition-all shadow-sm whitespace-nowrap shrink-0 cursor-pointer"
                  title="View Synthesized Market Analysis Report"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Report</span>
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close stock inspector"
                title="Close (Esc)"
                className="p-1.5 rounded-lg bg-stone-800/80 text-stone-300 hover:text-white hover:bg-stone-700 border border-stone-700/80 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

        {/* Tab Navigation Segmented Control */}
        <div className="flex items-center gap-1 mt-3 p-1 bg-stone-950 rounded-lg border border-stone-800 text-xs font-mono">
          <button
            onClick={() => setActiveTab('overview')}
            className={`flex-1 py-1.5 rounded transition-colors text-center whitespace-nowrap shrink-0 ${
              activeTab === 'overview'
                ? 'bg-stone-800 text-white font-bold shadow-sm'
                : 'text-stone-400 hover:text-stone-200'
            }`}
          >
            Overview
          </button>
          <button
            onClick={() => setActiveTab('dossier')}
            className={`flex-1 py-1.5 rounded transition-colors text-center flex items-center justify-center gap-1 whitespace-nowrap shrink-0 ${
              activeTab === 'dossier'
                ? 'bg-purple-500 text-black font-bold shadow-sm'
                : 'text-purple-300 hover:text-purple-200'
            }`}
          >
            <Briefcase className="w-3.5 h-3.5" />
            <span>Dossier</span>
          </button>
          <button
            onClick={() => setActiveTab('regime')}
            className={`flex-1 py-1.5 rounded transition-colors text-center flex items-center justify-center gap-1 whitespace-nowrap shrink-0 ${
              activeTab === 'regime'
                ? 'bg-amber-500 text-black font-bold shadow-sm'
                : 'text-amber-400 hover:text-amber-300'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            <span>Regime</span>
          </button>
          <button
            onClick={() => setActiveTab('dividends')}
            className={`flex-1 py-1.5 rounded transition-colors text-center flex items-center justify-center gap-1 whitespace-nowrap shrink-0 ${
              activeTab === 'dividends'
                ? 'bg-emerald-500 text-black font-bold shadow-sm'
                : 'text-emerald-400 hover:text-emerald-300'
            }`}
          >
            <Gift className="w-3.5 h-3.5" />
            <span>Dividends</span>
          </button>
          <button
            onClick={() => setActiveTab('peerscatter')}
            className={`flex-1 py-1.5 rounded transition-colors text-center flex items-center justify-center gap-1 whitespace-nowrap shrink-0 ${
              activeTab === 'peerscatter'
                ? 'bg-sky-500 text-black font-bold shadow-sm'
                : 'text-sky-400 hover:text-sky-300'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>Peers</span>
          </button>
        </div>
      </div>

      {/* Content Area */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4 no-scrollbar">
        {/* Live Intraday Price Volatility Notification Banner (uses useMarketSnapshot) */}
        <VolatilityAlertBanner stock={stock} />

        {/* Real-Time Smart Money Institutional Concentration Notification Banner */}
        <SmartMoneyAlertBanner
          symbol={stock.symbol}
          smartMoneyProfile={smartMoneyProfile}
          flowMetric={flowMetric}
          onOpenBrokerFlow={onOpenBrokerFlow}
        />

        {/* TAB 1: OVERVIEW */}
        {activeTab === 'overview' && (
          <>
            {/* Price & Change Hero with Trend Arrow + One-Click Trade Overlay (supports Right-Click Menu) */}
            <div
              className="relative bg-stone-900/60 border border-stone-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3"
              onContextMenu={(e) => {
                e.preventDefault();
                setContextMenuPos({ x: e.clientX, y: e.clientY });
              }}
            >
              <div>
                <div className="text-xs font-mono text-stone-400 uppercase tracking-wider mb-1 flex items-center gap-2">
                  <span>Last Traded Price</span>
                  {stockDetail?.liveWorkerQuote && (
                    <span className="text-emerald-300 font-mono text-[10px] tabular-nums">
                      · LIVE रू {stockDetail.liveWorkerQuote.ltp.toFixed(1)}
                    </span>
                  )}
                </div>
                <div className="text-3xl font-bold font-mono text-white tabular-nums flex items-center gap-2">
                  <span>रू {(stockDetail?.liveWorkerQuote?.ltp || pulsedActiveStock.ltp).toFixed(1)}</span>
                  {pulsedActiveStock.changePercent > 0 ? (
                    <ArrowUpRight
                      aria-label="Daily price up"
                      className="w-6 h-6 text-emerald-400 shrink-0"
                    />
                  ) : pulsedActiveStock.changePercent < 0 ? (
                    <ArrowDownRight
                      aria-label="Daily price down"
                      className="w-6 h-6 text-rose-400 shrink-0"
                    />
                  ) : (
                    <Minus
                      aria-label="Daily price flat"
                      className="w-5 h-5 text-stone-400 shrink-0"
                    />
                  )}
                </div>
              </div>

              <div className="flex flex-col items-end gap-2">
                <button
                  type="button"
                  onClick={() => setTradeModalOpen(true)}
                  className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-black font-mono font-bold text-xs flex items-center gap-1.5 shadow-lg shadow-emerald-950/50 transition-colors whitespace-nowrap cursor-pointer"
                  title="Instant simulated market/limit order & NEPSE TMS broker portal prep"
                >
                  <Zap className="w-3.5 h-3.5" />
                  <span>One-Click Trade</span>
                </button>

                <div
                  className={`text-xs font-mono font-bold flex items-center gap-1 tabular-nums ${
                    isPositive ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {isPositive ? <TrendingUp className="w-3.5 h-3.5" /> : <TrendingDown className="w-3.5 h-3.5" />}
                  <span>
                    {isPositive ? '+' : ''}
                    {pulsedActiveStock.change.toFixed(1)} ({isPositive ? '+' : ''}
                    {pulsedActiveStock.changePercent.toFixed(2)}%)
                  </span>
                </div>
              </div>
            </div>

            {/* Quick Workspace Jumps */}
            {(onOpenTechnicalChart || onOpenBrokerFlow) && (
              <div className="grid grid-cols-2 gap-2 text-xs font-mono">
                {onOpenTechnicalChart && (
                  <button
                    type="button"
                    onClick={() => onOpenTechnicalChart(pulsedActiveStock.symbol)}
                    className="py-2 px-2.5 rounded-lg bg-sky-950/40 hover:bg-sky-900/60 border border-sky-500/40 text-sky-300 hover:text-white flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                    title={`Open full TradingView Technical Chart for ${pulsedActiveStock.symbol}`}
                  >
                    <CandlestickChart className="w-3.5 h-3.5" />
                    <span className="truncate">Full Technical Chart</span>
                  </button>
                )}
                {onOpenBrokerFlow && (
                  <button
                    type="button"
                    onClick={() => onOpenBrokerFlow(pulsedActiveStock.symbol)}
                    className="py-2 px-2.5 rounded-lg bg-amber-950/40 hover:bg-amber-900/60 border border-amber-500/40 text-amber-300 hover:text-white flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                    title={`Open Live Floor Sheet & Broker Flow for ${pulsedActiveStock.symbol}`}
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span className="truncate">Broker Flow</span>
                  </button>
                )}
              </div>
            )}

            {/* Market Pulse & Verified Updates Plain-English Card */}
            {(tickerPulse || isLoadingPulse) && (
              <div className="bg-stone-900/70 border border-stone-800 rounded-xl p-3.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                    <Compass className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                    <span>Market Pulse &amp; Verified Updates</span>
                  </div>
                  {tickerPulse && (
                    <span className="text-[11px] font-mono font-semibold text-sky-300">
                      {tickerPulse.stanceLabel}
                    </span>
                  )}
                </div>

                {tickerPulse ? (
                  <>
                    <p className="text-xs text-stone-200 leading-relaxed">{tickerPulse.plainSummary}</p>
                    <p className="text-[11px] text-stone-400 leading-relaxed">
                      <span className="text-emerald-300 font-semibold">Why it matters: </span>
                      {tickerPulse.whyItMatters}
                    </p>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <span className="text-[11px] font-mono text-stone-400">
                        {tickerPulse.recentDiscoveries.length > 0
                          ? `${tickerPulse.recentDiscoveries.length} verified update(s) linked`
                          : `${tickerPulse.connections.length} connection highlight(s)`}
                      </span>
                      <button
                        type="button"
                        onClick={() => openDeepDive(tickerPulse.deepDive)}
                        className="px-2.5 py-1 rounded bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-sky-300 font-mono text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <BookOpen className="w-3 h-3" />
                        <span>Open Deep-Dive</span>
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="text-[11px] font-mono text-stone-400">
                    Checking verified news and key connections for {pulsedActiveStock.symbol}...
                  </div>
                )}
              </div>
            )}

            {/* Corporate-Action Price Basis Selector & Adjustment Ledger */}
            <div className="bg-stone-900/60 border border-stone-800 rounded-xl p-3 space-y-2.5 text-xs font-mono">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-stone-200 font-sans font-bold">
                  <Scale className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  <span>Historical Price Basis</span>
                </div>
                <div className="flex items-center gap-1 p-0.5 bg-stone-950 border border-stone-800 rounded-lg text-[10px]">
                  <button
                    type="button"
                    onClick={() => setPriceAdjustmentMode('adjusted')}
                    className={`px-2 py-1 rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      priceAdjustmentMode === 'adjusted'
                        ? 'bg-sky-500 text-black font-bold'
                        : 'text-stone-400 hover:text-stone-200'
                    }`}
                  >
                    Adj (Bonus+Rights)
                  </button>
                  <button
                    type="button"
                    onClick={() => setPriceAdjustmentMode('total_return')}
                    className={`px-2 py-1 rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      priceAdjustmentMode === 'total_return'
                        ? 'bg-emerald-500 text-black font-bold'
                        : 'text-stone-400 hover:text-stone-200'
                    }`}
                  >
                    + Cash Return
                  </button>
                  <button
                    type="button"
                    onClick={() => setPriceAdjustmentMode('unadjusted')}
                    className={`px-2 py-1 rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      priceAdjustmentMode === 'unadjusted'
                        ? 'bg-stone-700 text-white font-bold'
                        : 'text-stone-400 hover:text-stone-200'
                    }`}
                  >
                    Unadjusted (Raw)
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-400 tabular-nums">
                <span>
                  {corporateActions.length === 0
                    ? 'No book-closure corporate actions recorded · Raw & Adjusted prices match.'
                    : priceAdjustmentMode === 'unadjusted'
                    ? `Raw NEPSE historical prints shown (${corporateActions.length} book-closure events unadjusted)`
                    : `Cumulative ${priceAdjustmentMode === 'total_return' ? 'Bonus+Rights+Cash' : 'Bonus+Rights'} historical multiplier: ${adjusted5YResult.adjustment.cumulativeFactorEarliest.toFixed(4)}x`}
                </span>
                {adjusted5YResult.adjustment.ledger.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowAdjustmentLedger((v) => !v)}
                    className="text-sky-400 hover:text-sky-300 underline whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {showAdjustmentLedger
                      ? 'Hide Factor Ledger'
                      : `Factor Ledger (${adjusted5YResult.adjustment.ledger.length})`}
                  </button>
                )}
              </div>

              {showAdjustmentLedger && adjusted5YResult.adjustment.ledger.length > 0 && (
                <div className="border-t border-stone-800 pt-2 overflow-x-auto">
                  <table className="w-full text-left text-[10px] font-mono tabular-nums">
                    <thead className="text-stone-500 border-b border-stone-800/80">
                      <tr>
                        <th className="py-1 pr-2">FY</th>
                        <th className="py-1 px-2">Ex-Date</th>
                        <th className="py-1 px-1.5 text-right">Bonus</th>
                        <th className="py-1 px-1.5 text-right">Cash</th>
                        <th className="py-1 px-1.5 text-right">Step Factor</th>
                        <th className="py-1 pl-1.5 text-right">Cum. Mult</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-800/50 text-stone-300">
                      {adjusted5YResult.adjustment.ledger.slice(0, 8).map((row) => (
                        <tr key={`${row.fiscalYear}_${row.bookClosureDate}`}>
                          <td className="py-1 pr-2 text-stone-200 font-semibold">{row.fiscalYear}</td>
                          <td className="py-1 px-2 text-stone-400">{row.bookClosureDate}</td>
                          <td className="py-1 px-1.5 text-right text-emerald-400">{row.bonusSharePercent}%</td>
                          <td className="py-1 px-1.5 text-right text-sky-300">{row.cashDividendPercent}%</td>
                          <td className="py-1 px-1.5 text-right">{row.stepFactor.toFixed(4)}x</td>
                          <td className="py-1 pl-1.5 text-right font-bold text-amber-300">
                            {row.cumulativeMultiplierBeforeEx.toFixed(4)}x
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* 30-Day Historical Price Movement Mini Sparkline + Technical Indicators Pulse */}
            <div className="bg-stone-900/60 border border-stone-800 rounded-xl p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-1.5 font-mono min-w-0">
                  <Activity className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  <span className="font-bold text-stone-200 truncate">30-Day Price &amp; Technicals</span>
                  <span className="text-[10px] text-stone-500 font-mono hidden sm:inline">
                    ({sparklineSummary.startDate} – {sparklineSummary.endDate})
                  </span>
                </div>
                <div className="flex items-center gap-1.5 font-mono text-xs shrink-0">
                  <span className="text-[9px] px-1.5 py-0.5 rounded bg-stone-950 border border-stone-800 text-stone-400 tabular-nums">
                    {streamTelemetry.mode}
                  </span>
                  <select
                    aria-label="Live chart pulse cadence"
                    value={pulseIntervalMs}
                    onChange={(e) => setPulseIntervalMs(Number(e.target.value))}
                    className="bg-stone-950 border border-stone-800 rounded px-1.5 py-0.5 text-[10px] text-sky-300 font-mono outline-none cursor-pointer"
                  >
                    <option value={5000}>5s pulse</option>
                    <option value={10000}>10s pulse</option>
                    <option value={15000}>15s pulse</option>
                  </select>
                  <span className={`font-bold tabular-nums ${sparklineSummary.isPositive ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {sparklineSummary.isPositive ? '+' : ''}{sparklineSummary.netChange.toFixed(1)} ({sparklineSummary.isPositive ? '+' : ''}{sparklineSummary.netChangePercent.toFixed(2)}%)
                  </span>
                </div>
              </div>

              {/* Recharts Mini Sparkline Chart */}
              <div className="h-16 w-full -mx-1">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={sparklineSummary.points} margin={{ top: 4, right: 6, left: 6, bottom: 4 }}>
                    <XAxis dataKey="date" hide />
                    <YAxis domain={['dataMin - 1', 'dataMax + 1']} hide />
                    <Tooltip
                      content={({ active, payload }) => {
                        if (active && payload && payload.length) {
                          const dataPoint = payload[0].payload as SparklinePoint;
                          return (
                            <div className="bg-stone-950/95 border border-stone-800 px-2.5 py-1.5 rounded-lg shadow-xl text-[11px] font-mono text-stone-200 pointer-events-none">
                              <div className="text-stone-400 text-[10px]">{dataPoint.fullDate}</div>
                              <div className="font-bold text-white text-xs">रू {dataPoint.price.toFixed(1)}</div>
                              <div className={dataPoint.changeFromBase >= 0 ? 'text-emerald-400 text-[10px]' : 'text-rose-400 text-[10px]'}>
                                {dataPoint.changeFromBase >= 0 ? '+' : ''}{dataPoint.changeFromBase.toFixed(2)}% vs 30D base
                              </div>
                            </div>
                          );
                        }
                        return null;
                      }}
                    />
                    <Line
                      type="monotone"
                      dataKey="price"
                      stroke={sparklineSummary.isPositive ? '#10b981' : '#f43f5e'}
                      strokeWidth={2}
                      dot={false}
                      isAnimationActive={false}
                      activeDot={{
                        r: 4,
                        fill: '#ffffff',
                        stroke: sparklineSummary.isPositive ? '#10b981' : '#f43f5e',
                        strokeWidth: 2
                      }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>

              {/* Live Technical Indicator Telemetry Strip (RSI-14 / MACD / SMA-20 / EMA-50) */}
              <div className="grid grid-cols-4 gap-1.5 pt-1.5 border-t border-stone-800/60 text-[10px] font-mono tabular-nums">
                <div className="p-1.5 rounded bg-stone-950/70 border border-stone-800/60">
                  <span className="text-stone-500 block text-[9px]">RSI (14)</span>
                  <span
                    className={`font-bold ${
                      technicalPulse.rsi14 === null
                        ? 'text-stone-400'
                        : technicalPulse.rsi14 >= 70
                        ? 'text-rose-400'
                        : technicalPulse.rsi14 <= 30
                        ? 'text-emerald-400'
                        : 'text-sky-300'
                    }`}
                  >
                    {technicalPulse.rsi14 !== null ? technicalPulse.rsi14.toFixed(1) : '—'}
                  </span>
                </div>
                <div className="p-1.5 rounded bg-stone-950/70 border border-stone-800/60">
                  <span className="text-stone-500 block text-[9px]">MACD</span>
                  <span
                    className={`font-bold ${
                      technicalPulse.macdHistogram !== null && technicalPulse.macdHistogram >= 0
                        ? 'text-emerald-400'
                        : 'text-rose-400'
                    }`}
                  >
                    {technicalPulse.macd !== null ? `${technicalPulse.macd >= 0 ? '+' : ''}${technicalPulse.macd.toFixed(1)}` : '—'}
                  </span>
                </div>
                <div className="p-1.5 rounded bg-stone-950/70 border border-stone-800/60">
                  <span className="text-stone-500 block text-[9px]">SMA (20)</span>
                  <span className="font-bold text-stone-200">
                    {technicalPulse.sma20 !== null ? `रू ${technicalPulse.sma20.toFixed(0)}` : '—'}
                  </span>
                </div>
                <div className="p-1.5 rounded bg-stone-950/70 border border-stone-800/60">
                  <span className="text-stone-500 block text-[9px]">EMA (50)</span>
                  <span className="font-bold text-amber-300">
                    {technicalPulse.ema50 !== null ? `रू ${technicalPulse.ema50.toFixed(0)}` : '—'}
                  </span>
                </div>
              </div>

              {/* High / Low / 30D Spread Footnote */}
              <div className="flex items-center justify-between text-[11px] font-mono text-stone-400 pt-1 border-t border-stone-800/60">
                <span>30D Low: <strong className="text-stone-300 tabular-nums">रू {sparklineSummary.low.toFixed(1)}</strong></span>
                <span>30D High: <strong className="text-stone-300 tabular-nums">रू {sparklineSummary.high.toFixed(1)}</strong></span>
                <span>30D Base: <strong className="text-stone-300 tabular-nums">रू {sparklineSummary.startPrice.toFixed(1)}</strong></span>
              </div>
            </div>

            {/* Institutional Smart Money & Broker Syndicate Radar Card */}
            <div className="bg-stone-900/60 border border-stone-800 rounded-xl p-3.5 space-y-2.5 text-xs font-mono">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <Zap className="w-3.5 h-3.5 text-amber-400" />
                  <span className="font-bold text-stone-200 uppercase tracking-wider">Smart Money & Broker Flow</span>
                </div>
                <span
                  className={`text-[10px] px-1.5 py-0.5 rounded font-bold border ${
                    smartMoneyProfile.smartMoneyRatio >= 0.15
                      ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                      : smartMoneyProfile.smartMoneyRatio <= -0.15
                      ? 'bg-rose-500/10 text-rose-400 border-rose-500/30'
                      : 'bg-stone-800 text-stone-300 border-stone-700'
                  }`}
                >
                  {smartMoneyProfile.sentiment}
                </span>
              </div>

              {/* SMR Meter & Net Volume */}
              <div className="grid grid-cols-2 gap-2 text-stone-300">
                <div className="p-2 rounded bg-stone-950/70 border border-stone-850">
                  <div className="text-[10px] text-stone-500 uppercase">Smart Money Ratio (SMR)</div>
                  <div
                    className={`font-bold tabular-nums text-sm ${
                      smartMoneyProfile.smartMoneyRatio >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {smartMoneyProfile.smartMoneyRatio >= 0 ? '+' : ''}
                    {smartMoneyProfile.smartMoneyRatio.toFixed(2)}
                  </div>
                </div>
                <div className="p-2 rounded bg-stone-950/70 border border-stone-850">
                  <div className="text-[10px] text-stone-500 uppercase">Tracked Block Trades</div>
                  <div className="font-bold text-amber-300 tabular-nums text-sm">
                    {smartMoneyProfile.blockTrades.length} Blocks
                  </div>
                </div>
              </div>

              {/* Top Accumulating Brokers */}
              {smartMoneyProfile.topAccumulatingBrokers.length > 0 && (
                <div className="space-y-1 pt-1 border-t border-stone-850">
                  <div className="text-[10px] text-stone-400 uppercase">Primary Accumulating Desks:</div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {smartMoneyProfile.topAccumulatingBrokers.map((b) => (
                      <span
                        key={b.brokerNo}
                        className="px-2 py-0.5 rounded bg-stone-950 border border-stone-800 text-[11px] text-stone-300 flex items-center gap-1"
                      >
                        <span className="text-amber-400 font-bold">#{b.brokerNo}</span>
                        <span>{b.name.split(' ')[0]}</span>
                        <span className="text-emerald-400 font-bold tabular-nums">+{b.sharePercent}%</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Audio Briefing Action */}
            <div className="grid grid-cols-1 gap-1.5">
              <button
                type="button"
                onClick={handlePlayVoiceBriefing}
                disabled={loadingAudio}
                className="py-2 px-3 rounded-lg bg-stone-900 hover:bg-stone-850 border border-stone-800 text-stone-200 text-xs font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                {loadingAudio ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400" />
                ) : isPlayingAudio ? (
                  <Square className="w-3.5 h-3.5 text-rose-400 fill-rose-400" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5 text-sky-400" />
                )}
                <span>{isPlayingAudio ? 'Stop Voice Briefing' : 'Play Audio Briefing'}</span>
              </button>
              {audioError && (
                <div className="text-[11px] text-rose-300 bg-rose-950/40 border border-rose-500/30 rounded-md px-2.5 py-1.5 flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 text-rose-400" />
                  <span className="truncate">{audioError}</span>
                </div>
              )}
            </div>

            {/* TradingView Interactive Candlestick Chart (Zoom-Locked, Respects Adjusted vs Unadjusted Basis) */}
            <div className="w-full">
              <TradingViewCandlestickChart
                stock={stock}
                allStocks={effectivePeerUniverse}
                onSelectSymbol={(sym) => {
                  const found = effectivePeerUniverse.find((x) => x.symbol === sym);
                  if (found && onSelectStock) onSelectStock(found);
                }}
                height={380}
                initialTimeFrame="1D"
                adjustmentMode={priceAdjustmentMode}
              />
            </div>

            {/* Key NEPSE Financial Metrics Grid */}
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="bg-stone-900/50 p-2.5 rounded-lg border border-stone-800/80">
                <div className="text-[10px] text-stone-400 uppercase font-mono">Market Cap</div>
                <div className="font-mono font-bold text-stone-200 mt-0.5 tabular-nums">
                  {pulsedActiveStock.marketCapCrores > 0
                    ? `रू ${(pulsedActiveStock.marketCapCrores / 100).toFixed(2)} Arba`
                    : 'N/A'}
                </div>
                <div className="text-[10px] text-stone-400 tabular-nums">
                  {pulsedActiveStock.marketCapCrores > 0
                    ? `${pulsedActiveStock.marketCapCrores.toLocaleString()} Crores`
                    : `${resolvedAssetClass} Security`}
                </div>
              </div>

              <div className="bg-stone-900/50 p-2.5 rounded-lg border border-stone-800/80">
                <div className="text-[10px] text-stone-400 uppercase font-mono">Turnover Today</div>
                <div className="font-mono font-bold text-stone-200 mt-0.5 tabular-nums">
                  रू {(pulsedActiveStock.turnover / 10000000).toFixed(2)} Cr
                </div>
                <div className="text-[10px] text-stone-400 tabular-nums">
                  {pulsedActiveStock.volume.toLocaleString()} shares
                </div>
              </div>

              <div className="bg-stone-900/50 p-2.5 rounded-lg border border-stone-800/80">
                <div className="text-[10px] text-stone-400 uppercase font-mono">P/E &amp; EPS</div>
                <div className="font-mono font-bold text-stone-200 mt-0.5 tabular-nums">
                  {(() => {
                    const effectivePe =
                      pulsedActiveStock.peRatio > 0
                        ? pulsedActiveStock.peRatio
                        : pulsedActiveStock.eps > 0
                        ? pulsedActiveStock.ltp / pulsedActiveStock.eps
                        : 0;
                    return effectivePe > 0 ? `${effectivePe.toFixed(1)}x` : 'N/A';
                  })()}
                </div>
                <div className="text-[10px] text-stone-400 tabular-nums">
                  EPS: {pulsedActiveStock.eps !== 0 ? `रू ${pulsedActiveStock.eps.toFixed(1)}` : 'N/A'}
                </div>
              </div>

              <div className="bg-stone-900/50 p-2.5 rounded-lg border border-stone-800/80">
                <div className="text-[10px] text-stone-400 uppercase font-mono">P/B &amp; Book Value</div>
                <div className="font-mono font-bold text-stone-200 mt-0.5 tabular-nums">
                  {pulsedActiveStock.bookValue > 0
                    ? `${(pulsedActiveStock.ltp / pulsedActiveStock.bookValue).toFixed(2)}x · रू ${pulsedActiveStock.bookValue.toFixed(1)}`
                    : 'N/A'}
                </div>
                <div className="text-[10px] text-stone-400 tabular-nums">
                  Div Yield: {pulsedActiveStock.dividendYield.toFixed(2)}%
                </div>
              </div>
            </div>

            {orderBook && orderBook.isLiveDepth && (orderBook.buys.length > 0 || orderBook.sells.length > 0) && (
              <div className="bg-stone-900/50 border border-emerald-500/30 rounded-xl p-3 text-xs font-mono space-y-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-emerald-400 font-bold flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    Official NEPSE Top-5 Depth
                  </span>
                  <span className="text-stone-400">
                    {(() => {
                      const bid = orderBook.buys[0]?.price || 0;
                      const ask = orderBook.sells[0]?.price || 0;
                      const spreadVal = bid > 0 && ask > 0 ? Math.max(0, ask - bid) : 0;
                      const spreadPctVal = orderBook.ltp > 0 ? (spreadVal / orderBook.ltp) * 100 : 0;
                      return `Spread: रू ${spreadVal.toFixed(1)} (${spreadPctVal.toFixed(2)}%)`;
                    })()}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 text-[11px] tabular-nums">
                  <div className="p-2 rounded bg-emerald-950/30 border border-emerald-900/40 flex items-center justify-between">
                    <span className="text-stone-400">Best Bid</span>
                    <span className="font-bold text-emerald-400">
                      रू {(orderBook.buys[0]?.price || 0).toFixed(1)} × {(orderBook.buys[0]?.quantity || 0).toLocaleString()}
                    </span>
                  </div>
                  <div className="p-2 rounded bg-rose-950/30 border border-rose-900/40 flex items-center justify-between">
                    <span className="text-stone-400">Best Ask</span>
                    <span className="font-bold text-rose-400">
                      रू {(orderBook.sells[0]?.price || 0).toFixed(1)} × {(orderBook.sells[0]?.quantity || 0).toLocaleString()}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* 52-Week Range Bar (Adjusted vs Unadjusted) */}
            <div className="bg-stone-900/40 border border-stone-800/80 rounded-xl p-3 text-xs space-y-1.5">
              <div className="flex justify-between text-stone-400 font-mono tabular-nums">
                <span>52W L: रू {range52wStats.low52w.toFixed(1)}</span>
                <span className="text-white font-medium">
                  {priceAdjustmentMode === 'unadjusted' ? 'Raw 52-Week Range' : 'Adjusted 52-Week Range'}
                </span>
                <span>52W H: रू {range52wStats.high52w.toFixed(1)}</span>
              </div>
              <div className="w-full h-2 bg-stone-800 rounded-full overflow-hidden relative">
                <div
                  className="h-full bg-gradient-to-r from-sky-500 to-emerald-400 rounded-full"
                  style={{
                    width: `${Math.max(
                      5,
                      Math.min(
                        95,
                        ((pulsedActiveStock.ltp - range52wStats.low52w) /
                          (range52wStats.high52w - range52wStats.low52w || 1)) *
                          100
                      )
                    )}%`,
                  }}
                />
              </div>
              {range52wStats.isAdjustedDifferent && (
                <div className="flex justify-between text-[10px] font-mono text-stone-500 tabular-nums">
                  <span>Unadjusted Raw 52W: रू {range52wStats.rawLow.toFixed(1)} – रू {range52wStats.rawHigh.toFixed(1)}</span>
                  <span className="text-sky-400">Book-closure adjusted</span>
                </div>
              )}
            </div>

            {/* Stock vs NEPSE Index & Industry Peers Historical Performance Comparison */}
            <StockVsNepseComparisonCard
              stock={pulsedActiveStock}
              stockHistory={adjusted1YResult.series}
              adjustmentMode={priceAdjustmentMode}
              stockHigh52w={range52wStats.high52w}
              stockLow52w={range52wStats.low52w}
              allStocks={effectivePeerUniverse}
              peerHistoryMap={combinedRegimeHistoryMap}
            />

            {/* Forward Dividend Outlook Summary Banner (Overview Teaser) */}
            <div className="bg-stone-900/50 border border-stone-800 rounded-xl p-3 text-xs font-mono space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-stone-200 font-bold">
                  <Calculator className="w-3.5 h-3.5 text-sky-400" />
                  <span>Forward Dividend Outlook</span>
                </div>
                <button
                  onClick={() => setActiveTab('dividends')}
                  className="text-[11px] text-sky-400 hover:text-sky-300 flex items-center gap-0.5 transition-colors font-medium cursor-pointer"
                >
                  <span>Ledger & Full Outlook</span>
                  <ChevronRight className="w-3 h-3" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="p-2 bg-stone-950/70 rounded-lg border border-stone-800/60">
                  <span className="text-[10px] text-stone-400 uppercase block">Potential Distribution</span>
                  <span className={`text-sm font-bold tabular-nums ${forwardDividendOutlook.isZeroDividend ? 'text-amber-400' : 'text-emerald-400'}`}>
                    {forwardDividendOutlook.payoutRange}
                  </span>
                  <span className="text-[10px] text-stone-500 block truncate mt-0.5">
                    {forwardDividendOutlook.outlookStance}
                  </span>
                </div>

                <div className="p-2 bg-stone-950/70 rounded-lg border border-stone-800/60">
                  <span className="text-[10px] text-stone-400 uppercase block">Historical Payout Ratio</span>
                  <span className="text-sm font-bold text-stone-200 tabular-nums">
                    {forwardDividendOutlook.historicalPayoutRatio.toFixed(1)}%
                  </span>
                  <span className="text-[10px] text-stone-400 block mt-0.5">
                    Trend: <span className={forwardDividendOutlook.earningsGrowthTrend >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                      {forwardDividendOutlook.earningsGrowthTrend >= 0 ? '+' : ''}{forwardDividendOutlook.earningsGrowthTrend.toFixed(1)}%
                    </span>
                  </span>
                </div>
              </div>

              <p className="text-[11px] text-stone-400 font-sans leading-relaxed">
                {forwardDividendOutlook.isZeroDividend
                  ? `${stock.symbol} carries an official zero dividend distribution history per the verified snapshot service.`
                  : `Model estimates potential forward yield of ~${forwardDividendOutlook.projectedForwardYield.toFixed(2)}% on current LTP रू ${stock.ltp}.`}
              </p>
            </div>

            {/* Sector Performance Summary Component */}
            <SectorPerformanceSummary
              stock={stock}
              allStocks={snapshotStocks}
              onSelectPeer={(peer) => {
                if (onSelectStock) {
                  onSelectStock(peer);
                }
              }}
            />

            {/* Peer Comparison Bar Chart Section (P/E Ratio & Market Cap vs Sector Avg) */}
            <PeerComparisonCard
              stock={pulsedActiveStock}
              allStocks={effectivePeerUniverse}
              onOpenPeerScatter={() => setActiveTab('peerscatter')}
            />

            {/* Institutional Floorsheet Accumulation / Distribution Pressure Gauge */}
            <AccumulationDistributionGauge
              stock={pulsedActiveStock}
              smartMoneyProfile={smartMoneyProfile}
              flowMetric={flowMetric}
              onOpenBrokerFlow={onOpenBrokerFlow}
            />

            {/* Sentiment Analysis Gauge Component */}
            <SentimentAnalysisGauge stock={stock} />

            {/* Operational Overview */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-mono uppercase tracking-wider text-stone-400">
                  Company Overview
                </h4>
                <button
                  type="button"
                  onClick={() => setActiveTab('dossier')}
                  className="text-[11px] font-mono text-purple-300 hover:text-purple-200 flex items-center gap-1 cursor-pointer"
                >
                  <span>Projects &amp; Situation Dossier</span>
                  <ChevronRight className="w-3 h-3" />
                </button>
              </div>
              <p className="text-xs text-stone-300 leading-relaxed bg-stone-900/30 p-3 rounded-lg border border-stone-800/60">
                {stock.description}
              </p>
            </div>

            {/* In-App Financial Reports & Everyday Investor Fundamentals Guide */}
            <FundamentalsExplainerDesk
              stock={pulsedActiveStock}
              allStocks={effectivePeerUniverse}
              stockDetail={stockDetail}
              isLoading={isDetailLoading}
            />

            {/* Key Insights */}
            <div className="space-y-2">
              <h4 className="text-xs font-mono uppercase tracking-wider text-stone-400">
                Key Insights
              </h4>
              <div className="space-y-1.5">
                {stock.keyInsights.map((insight, idx) => (
                  <div
                    key={idx}
                    className="flex items-start gap-2 text-xs text-stone-300 bg-stone-900/30 p-2 rounded border border-stone-800/40"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 text-sky-400 shrink-0 mt-0.5" />
                    <span className="leading-snug">{insight}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Personal Research Note (Persisted per Symbol in localStorage) */}
            <div className="bg-stone-900/60 border border-stone-800 rounded-xl p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={`research-note-${stock.symbol}`}
                  className="text-xs font-mono uppercase tracking-wider text-stone-200 font-bold flex items-center gap-1.5"
                >
                  <NotebookPen className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span>Research Note · {stock.symbol}</span>
                </label>
                <div className="flex items-center gap-2 text-[10px] font-mono text-stone-400">
                  <span className="tabular-nums">
                    {noteSavedAt
                      ? `Saved ${new Date(noteSavedAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit'
                        })}`
                      : 'Local browser storage'}
                  </span>
                  {researchNote.length > 0 && (
                    <button
                      type="button"
                      onClick={() => handleResearchNoteChange('')}
                      className="text-stone-400 hover:text-rose-400 flex items-center gap-0.5 cursor-pointer"
                      title="Clear research note"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Clear</span>
                    </button>
                  )}
                </div>
              </div>

              <textarea
                id={`research-note-${stock.symbol}`}
                rows={4}
                value={researchNote}
                onChange={(e) => handleResearchNoteChange(e.target.value)}
                placeholder={`Record thesis, catalyst targets, TMS entry levels, or dividend notes for ${stock.symbol}...`}
                className="w-full rounded-lg bg-stone-950 border border-stone-800 focus:border-sky-500 p-2.5 text-xs text-stone-100 placeholder-stone-500 outline-none resize-y leading-relaxed"
              />
              <div className="flex items-center justify-between text-[10px] font-mono text-stone-500 tabular-nums">
                <span>Automatically persisted per ticker in localStorage</span>
                <span>{researchNote.length} chars</span>
              </div>
            </div>
          </>
        )}

        {/* TAB 2: DIVIDEND LEDGER & FORWARD OUTLOOK */}
        {activeTab === 'dividends' && (
          <div className="space-y-5">
            {/* 1. DIVIDEND LEDGER SECTION */}
            <div className="space-y-3">
              <div className="p-3 bg-stone-900/60 border border-stone-800 rounded-xl flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
                    <Gift className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-bold text-white font-sans">Dividend Ledger</h3>
                      <span className="text-[10px] font-mono text-emerald-400/90 bg-emerald-500/10 border border-emerald-500/20 px-1.5 py-0.5 rounded">
                        Verified Snapshot Service
                      </span>
                    </div>
                    <span className="text-[11px] text-stone-400 font-mono">
                      Historical Payout History · As of {asOfDate || fullDate || 'Latest'}
                    </span>
                  </div>
                </div>
                {corporateActions.length > 0 && (
                  <button
                    onClick={handleExportDividendsCSV}
                    className="px-2.5 py-1 rounded bg-stone-800 hover:bg-stone-700 text-stone-200 border border-stone-700 text-xs font-mono flex items-center gap-1 transition-colors cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export CSV</span>
                  </button>
                )}
              </div>

              {isDetailLoading ? (
                <div className="p-8 border border-stone-800 rounded-xl bg-stone-900/40 text-center font-mono space-y-2">
                  <Loader2 className="w-6 h-6 animate-spin text-sky-400 mx-auto" />
                  <div className="text-xs text-stone-400">Loading NEPSE dividend ledger & filings...</div>
                </div>
              ) : corporateActions.length === 0 ? (
                /* Explicit 'No dividends recorded' state based on verified snapshot service */
                <div className="p-6 border border-stone-800 rounded-xl bg-stone-900/40 text-center font-mono space-y-3">
                  <div className="w-10 h-10 rounded-full bg-stone-800/80 border border-stone-700/60 flex items-center justify-center mx-auto text-stone-400">
                    <FileText className="w-5 h-5 text-stone-400" />
                  </div>
                  <div>
                    <div className="text-base font-bold text-stone-200">No dividends recorded</div>
                    <div className="text-[11px] text-stone-400 mt-1 font-sans">
                      Based on synchronized NEPSE corporate filings, {stock.name} ({stock.symbol}) has zero recorded historical dividend distributions.
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2 pt-2 border-t border-stone-800/80 text-left text-xs font-mono">
                    <div className="p-2 bg-stone-950/60 rounded border border-stone-800/50">
                      <span className="text-[10px] text-stone-500 block uppercase">Est. Listed Shares</span>
                      <span className="font-bold text-stone-300">
                        {stock.marketCapCrores > 0 && stock.ltp > 0
                          ? Math.round((stock.marketCapCrores * 10000000) / stock.ltp).toLocaleString()
                          : 'N/A'}
                      </span>
                    </div>
                    <div className="p-2 bg-stone-950/60 rounded border border-stone-800/50">
                      <span className="text-[10px] text-stone-500 block uppercase">Historical Yield</span>
                      <span className="font-bold text-stone-300">{stock.dividendYield.toFixed(2)}%</span>
                    </div>
                    <div className="p-2 bg-stone-950/60 rounded border border-stone-800/50">
                      <span className="text-[10px] text-stone-500 block uppercase">Status</span>
                      <span className="font-bold text-emerald-400">No Payouts</span>
                    </div>
                  </div>

                  <div className="text-[10px] text-stone-500 font-mono">
                    NEPSE Upstream Registry · As of {asOfDate || fullDate || 'Latest'}
                  </div>
                </div>
              ) : (
                /* Populated 5-Year Aggregates, Chart, and Table */
                <>
                  <div className="grid grid-cols-2 gap-2 text-xs font-mono">
                    <div className="p-2.5 bg-stone-900/50 border border-stone-800 rounded-lg">
                      <span className="text-[10px] text-stone-400 uppercase block">5-Yr Total Bonus</span>
                      <span className="text-lg font-bold text-emerald-400">{total5YrBonus}%</span>
                      <span className="text-[10px] text-stone-500 block mt-0.5">Stock Capitalizations</span>
                    </div>

                    <div className="p-2.5 bg-stone-900/50 border border-stone-800 rounded-lg">
                      <span className="text-[10px] text-stone-400 uppercase block">5-Yr Total Cash</span>
                      <span className="text-lg font-bold text-sky-300">{total5YrCash}%</span>
                      <span className="text-[10px] text-stone-500 block mt-0.5">Cash Distributions</span>
                    </div>

                    <div className="p-2.5 bg-stone-900/50 border border-stone-800 rounded-lg">
                      <span className="text-[10px] text-stone-400 uppercase block">Avg Annual Dividend</span>
                      <span className="text-lg font-bold text-amber-300">{avgAnnualPayout}%</span>
                      <span className="text-[10px] text-stone-500 block mt-0.5">Combined Payout</span>
                    </div>

                    <div className="p-2.5 bg-stone-900/50 border border-stone-800 rounded-lg">
                      <span className="text-[10px] text-stone-400 uppercase block">Current Yield</span>
                      <span className="text-lg font-bold text-purple-300">{stock.dividendYield}%</span>
                      <span className="text-[10px] text-stone-500 block mt-0.5">On LTP रू {stock.ltp}</span>
                    </div>
                  </div>

                  {/* 1. Historical Dividend Yield Trend Chart (Recharts) */}
                  <div className="p-3 bg-stone-900/40 border border-stone-800 rounded-xl space-y-2.5">
                    <div className="flex items-center justify-between text-xs font-mono">
                      <span className="text-stone-300 font-semibold flex items-center gap-1.5">
                        <TrendingUp className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Historical Dividend Yield Trend Over Time</span>
                      </span>
                      <span className="text-[10px] text-stone-500 font-mono">Chronological Trajectory</span>
                    </div>

                    {/* Yield Analytics Strip */}
                    <div className="grid grid-cols-4 gap-1.5 text-center p-2 rounded-lg bg-stone-950/70 border border-stone-800/80 text-[10px] font-mono">
                      <div className="flex flex-col">
                        <span className="text-stone-500 uppercase text-[9px]">LTP Yield</span>
                        <span className="font-bold text-purple-300 tabular-nums">{stock.dividendYield.toFixed(2)}%</span>
                      </div>
                      <div className="flex flex-col border-l border-stone-800">
                        <span className="text-stone-500 uppercase text-[9px]">Peak Yield</span>
                        <span className="font-bold text-emerald-400 tabular-nums">{peakDividendYield.toFixed(1)}%</span>
                      </div>
                      <div className="flex flex-col border-l border-stone-800">
                        <span className="text-stone-500 uppercase text-[9px]">Min Yield</span>
                        <span className="font-bold text-stone-300 tabular-nums">{minDividendYield.toFixed(1)}%</span>
                      </div>
                      <div className="flex flex-col border-l border-stone-800">
                        <span className="text-stone-500 uppercase text-[9px]">Cycles</span>
                        <span className="font-bold text-sky-400">{corporateActions.length} Years</span>
                      </div>
                    </div>

                    {/* Recharts Dividend Yield Trend Line Chart */}
                    <div className="h-44 w-full pt-1">
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={chronologicalDividendHistory} margin={{ top: 8, right: 10, left: -22, bottom: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#262626" vertical={false} />
                          <XAxis dataKey="fiscalYear" stroke="#a8a29e" fontSize={10} tickLine={false} />
                          <YAxis stroke="#a8a29e" fontSize={10} unit="%" tickLine={false} />
                          <Tooltip
                            contentStyle={{
                              backgroundColor: '#090b0e',
                              borderColor: '#44403c',
                              borderRadius: '0.5rem',
                              fontSize: '11px',
                              boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.5)'
                            }}
                            formatter={(value: any, name: any) => [`${value}%`, name]}
                          />
                          <Legend wrapperStyle={{ fontSize: '10px', paddingTop: '4px' }} />
                          <Line
                            type="monotone"
                            dataKey="totalDividendPercent"
                            name="Total Dividend Yield %"
                            stroke="#10b981"
                            strokeWidth={2.5}
                            dot={{ r: 4, fill: '#10b981', strokeWidth: 0 }}
                            activeDot={{ r: 6 }}
                            isAnimationActive={false}
                          />
                          <Line
                            type="monotone"
                            dataKey="cashDividendPercent"
                            name="Cash Dividend Yield %"
                            stroke="#38bdf8"
                            strokeWidth={1.8}
                            strokeDasharray="3 3"
                            dot={{ r: 3, fill: '#38bdf8', strokeWidth: 0 }}
                            isAnimationActive={false}
                          />
                          <Line
                            type="monotone"
                            dataKey="bonusSharePercent"
                            name="Bonus Capitalization %"
                            stroke="#fbbf24"
                            strokeWidth={1.5}
                            dot={{ r: 3, fill: '#fbbf24', strokeWidth: 0 }}
                            isAnimationActive={false}
                          />
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                  </div>

                  <div className="p-3 bg-stone-900/40 border border-stone-800 rounded-xl space-y-2">
                    <div className="flex items-center justify-between text-xs font-mono">
                      <span className="text-stone-300 font-semibold flex items-center gap-1.5">
                        <BarChart3 className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Historical Dividend Distribution (% Payout)</span>
                      </span>
                      <span className="text-stone-500">By Fiscal Year</span>
                    </div>

                    <div className="h-44 w-full pt-2">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={corporateActions}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#262626" />
                          <XAxis dataKey="fiscalYear" stroke="#a8a29e" fontSize={10} />
                          <YAxis stroke="#a8a29e" fontSize={10} unit="%" />
                          <Tooltip
                            contentStyle={{
                              backgroundColor: '#090b0e',
                              borderColor: '#44403c',
                              borderRadius: '0.5rem',
                              fontSize: '11px'
                            }}
                          />
                          <Legend wrapperStyle={{ fontSize: '10px', paddingTop: '4px' }} />
                          <Bar dataKey="bonusSharePercent" name="Bonus Share %" fill="#10b981" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                          <Bar dataKey="cashDividendPercent" name="Cash Dividend %" fill="#0284c7" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>

                  <div className="border border-stone-800 rounded-lg overflow-hidden bg-stone-900/30">
                    <div className="px-3 py-2 bg-stone-900/80 border-b border-stone-800 flex items-center justify-between">
                      <span className="text-xs font-mono font-bold text-white">5-Year Distribution Archive</span>
                      <span className="text-[10px] font-mono text-stone-400">Depository Verified</span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs font-mono">
                        <thead className="bg-stone-900/60 text-stone-400 uppercase text-[10px]">
                          <tr>
                            <th className="py-2 px-2.5">FY</th>
                            <th className="py-2 px-2 text-right">Bonus %</th>
                            <th className="py-2 px-2 text-right">Cash %</th>
                            <th className="py-2 px-2 text-right">Total %</th>
                            <th className="py-2 px-2.5 text-right">Book Closure</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-stone-800/80">
                          {corporateActions.map((c) => (
                            <tr key={c.fiscalYear} className="hover:bg-stone-900/60 transition-colors">
                              <td className="py-2 px-2.5 font-bold text-white">{c.fiscalYear}</td>
                              <td className="py-2 px-2 text-right text-emerald-400 font-semibold">
                                {c.bonusSharePercent}%
                              </td>
                              <td className="py-2 px-2 text-right text-sky-300 font-semibold">
                                {c.cashDividendPercent}%
                              </td>
                              <td className="py-2 px-2 text-right font-bold text-amber-300">
                                {c.totalDividendPercent}%
                              </td>
                              <td className="py-2 px-2.5 text-right text-stone-400 text-[10px]">
                                {c.bookClosureDate}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              )}

              {/* 3. SECTOR PEER DIVIDEND YIELD BENCHMARK (Direct Industry Benchmarking) */}
              <div className="p-3.5 bg-stone-900/40 border border-stone-800 rounded-xl space-y-3 font-mono">
                <div className="flex items-center justify-between border-b border-stone-800 pb-2">
                  <div className="flex items-center gap-2">
                    <div className="w-6 h-6 rounded-md bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400">
                      <Scale className="w-3.5 h-3.5" />
                    </div>
                    <div>
                      <h4 className="text-xs font-bold text-white font-sans flex items-center gap-1.5">
                        <span>Sector Peer Dividend Benchmark</span>
                        <span className="text-[10px] font-normal text-stone-400">({stock.sector})</span>
                      </h4>
                      <span className="text-[10px] text-stone-500 block">
                        Benchmarking historical payout against {peerAnalytics.totalPeers} industry peers
                      </span>
                    </div>
                  </div>

                  {/* Peer Spread Badge */}
                  <div className="text-right">
                    <span
                      className={`text-[11px] font-bold px-2 py-0.5 rounded border ${
                        peerAnalytics.spread > 0
                          ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                          : peerAnalytics.spread === 0
                          ? 'bg-stone-800 text-stone-300 border-stone-700'
                          : 'bg-amber-500/10 text-amber-400 border-amber-500/30'
                      }`}
                    >
                      {peerAnalytics.spread > 0
                        ? `+${peerAnalytics.spread.toFixed(2)}% Premium`
                        : peerAnalytics.spread === 0
                        ? 'At Peer Avg'
                        : `${peerAnalytics.spread.toFixed(2)}% Discount`}
                    </span>
                  </div>
                </div>

                {/* 4-KPI Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div className="p-2 bg-stone-950/70 border border-stone-800 rounded-lg">
                    <span className="text-[9px] text-stone-500 uppercase block">{stock.symbol} Yield</span>
                    <span className="text-base font-bold text-stone-100 tabular-nums">
                      {stock.dividendYield.toFixed(2)}%
                    </span>
                    <span className="text-[9px] text-stone-500 block">
                      {isZeroDividend ? '0.00% Verified' : 'Evaluated Yield'}
                    </span>
                  </div>

                  <div className="p-2 bg-stone-950/70 border border-stone-800 rounded-lg">
                    <span className="text-[9px] text-stone-500 uppercase block">Peer Avg Yield</span>
                    <span className="text-base font-bold text-amber-400 tabular-nums">
                      {peerAnalytics.avgYield.toFixed(2)}%
                    </span>
                    <span className="text-[9px] text-stone-500 block">
                      {stock.sector} Mean
                    </span>
                  </div>

                  <div className="p-2 bg-stone-950/70 border border-stone-800 rounded-lg">
                    <span className="text-[9px] text-stone-500 uppercase block">Sector Rank</span>
                    <span className="text-base font-bold text-sky-400 tabular-nums">
                      #{peerAnalytics.rank}
                      <span className="text-xs text-stone-500 font-normal"> / {peerAnalytics.totalPeers}</span>
                    </span>
                    <span className="text-[9px] text-stone-500 block">
                      {peerAnalytics.payingCount} Payers ({peerAnalytics.zeroCount} Zero)
                    </span>
                  </div>

                  <div className="p-2 bg-stone-950/70 border border-stone-800 rounded-lg">
                    <span className="text-[9px] text-stone-500 uppercase block">Sector Peer High</span>
                    <span className="text-base font-bold text-emerald-400 tabular-nums">
                      {peerAnalytics.topYield.toFixed(1)}%
                    </span>
                    <span className="text-[9px] text-stone-500 block truncate">
                      Leader: {peerAnalytics.topPeer}
                    </span>
                  </div>
                </div>

                {/* Recharts Sector Peer BarChart */}
                <div className="space-y-1.5 pt-1">
                  <div className="flex items-center justify-between text-[11px] text-stone-400">
                    <span>Peer Yield Distribution vs Sector Average</span>
                    <span className="text-amber-400/90 text-[10px]">Reference: {peerAnalytics.avgYield}% Peer Avg</span>
                  </div>

                  <div className="h-44 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={peerAnalytics.chartData} margin={{ top: 8, right: 10, left: -22, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#262626" vertical={false} />
                        <XAxis dataKey="symbol" stroke="#a8a29e" fontSize={10} tickLine={false} />
                        <YAxis stroke="#a8a29e" fontSize={10} unit="%" tickLine={false} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#090b0e',
                            borderColor: '#44403c',
                            borderRadius: '0.5rem',
                            fontSize: '11px',
                            boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.5)'
                          }}
                          formatter={(value: any, name: any, item: any) => [
                            `${value}%`,
                            item.payload.name || item.payload.symbol
                          ]}
                        />
                        <ReferenceLine
                          y={peerAnalytics.avgYield}
                          stroke="#f59e0b"
                          strokeDasharray="3 3"
                          label={{ value: 'Avg', fill: '#f59e0b', fontSize: 10, position: 'right' }}
                        />
                        <Bar dataKey="dividendYield" radius={[4, 4, 0, 0]} isAnimationActive={false}>
                          {peerAnalytics.chartData.map((entry, index) => (
                            <Cell
                              key={`peer-cell-${index}`}
                              fill={
                                entry.isCurrentStock
                                  ? '#10b981'
                                  : entry.isSectorAvg
                                  ? '#f59e0b'
                                  : '#38bdf8'
                              }
                            />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                {/* Compact Peer Ranking Table */}
                <div className="border border-stone-800/80 rounded-lg overflow-hidden bg-stone-950/60 text-xs">
                  <div className="px-2.5 py-1.5 bg-stone-900/60 border-b border-stone-800 flex items-center justify-between text-[10px] text-stone-400 font-bold uppercase">
                    <span>Sector Peer Benchmark Ledger</span>
                    <span>Spread vs Sector</span>
                  </div>
                  <div className="divide-y divide-stone-800/60">
                    {peerAnalytics.benchmarkPeers.map((p) => {
                      const peerDiff = Math.round((p.dividendYield - peerAnalytics.avgYield) * 100) / 100;
                      const isSelected = p.symbol === stock.symbol;
                      return (
                        <div
                          key={p.symbol}
                          className={`flex items-center justify-between px-2.5 py-1.5 transition-colors ${
                            isSelected ? 'bg-emerald-500/10 font-bold text-white' : 'hover:bg-stone-900/40 text-stone-300'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className={`text-[11px] font-bold ${isSelected ? 'text-emerald-400' : 'text-stone-200'}`}>
                              {p.symbol}
                            </span>
                            <span className="text-[10px] text-stone-500 truncate max-w-[140px]">
                              {p.name}
                            </span>
                            {isSelected && (
                              <span className="text-[9px] px-1 py-0.2 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 uppercase">
                                Current
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-3 shrink-0 tabular-nums">
                            <span className="font-bold text-stone-200">{p.dividendYield.toFixed(2)}%</span>
                            <span
                              className={`text-[10px] w-14 text-right ${
                                peerDiff > 0
                                  ? 'text-emerald-400'
                                  : peerDiff === 0
                                  ? 'text-stone-500'
                                  : 'text-amber-400/90'
                              }`}
                            >
                              {peerDiff > 0 ? `+${peerDiff.toFixed(1)}%` : peerDiff === 0 ? '0.0%' : `${peerDiff.toFixed(1)}%`}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Quick Link to Multi-Metric Peer Scatter Plot */}
                <div className="pt-1 flex items-center justify-between text-xs">
                  <span className="text-[11px] text-stone-500">
                    Want multi-metric evaluation across P/E, Cap & 30D Risk?
                  </span>
                  <button
                    onClick={() => setActiveTab('peerscatter')}
                    className="px-2.5 py-1 rounded bg-sky-500/10 hover:bg-sky-500/20 text-sky-400 border border-sky-500/30 text-[11px] font-mono flex items-center gap-1.5 transition-colors"
                  >
                    <span>Open Peer Scatter Plot</span>
                    <ChevronRight className="w-3 h-3" />
                  </button>
                </div>
              </div>
            </div>

            {/* 2. FORWARD DIVIDEND OUTLOOK COMPONENT */}
            <div className="p-4 bg-stone-900/50 border border-stone-800 rounded-xl space-y-3 font-mono">
              <div className="flex items-center justify-between border-b border-stone-800 pb-2.5">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-sky-500/10 border border-sky-500/30 flex items-center justify-center text-sky-400">
                    <Calculator className="w-4 h-4" />
                  </div>
                  <div>
                    <h4 className="text-sm font-bold text-white font-sans flex items-center gap-1.5">
                      <span>Forward Dividend Outlook</span>
                      <span className="text-[10px] font-normal text-stone-400">(FY 81/82 Projection)</span>
                    </h4>
                    <span className="text-[10px] text-stone-400 block font-mono">
                      Analytical projection based on historical payout ratio & quarterly earnings momentum
                    </span>
                  </div>
                </div>
                <div className="text-right">
                  <span className={`text-xs font-bold px-2 py-0.5 rounded border text-[11px] ${
                    forwardDividendOutlook.isZeroDividend
                      ? 'bg-amber-500/10 text-amber-300 border-amber-500/30'
                      : 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                  }`}>
                    {forwardDividendOutlook.outlookStance}
                  </span>
                </div>
              </div>

              {/* Model Input Parameters & Projection Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <div className="p-2.5 bg-stone-950/70 border border-stone-800/80 rounded-lg">
                  <span className="text-[10px] text-stone-400 uppercase block">Historical Payout</span>
                  <span className="text-base font-bold text-stone-200 tabular-nums">
                    {forwardDividendOutlook.historicalPayoutRatio.toFixed(1)}%
                  </span>
                  <span className="text-[10px] text-stone-500 block">Avg Dividend/EPS</span>
                </div>

                <div className="p-2.5 bg-stone-950/70 border border-stone-800/80 rounded-lg">
                  <span className="text-[10px] text-stone-400 uppercase block">Earnings Growth</span>
                  <span className={`text-base font-bold tabular-nums ${
                    forwardDividendOutlook.earningsGrowthTrend >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}>
                    {forwardDividendOutlook.earningsGrowthTrend >= 0 ? '+' : ''}
                    {forwardDividendOutlook.earningsGrowthTrend.toFixed(1)}%
                  </span>
                  <span className="text-[10px] text-stone-500 block">Quarterly Momentum</span>
                </div>

                <div className="p-2.5 bg-stone-950/70 border border-stone-800/80 rounded-lg">
                  <span className="text-[10px] text-stone-400 uppercase block">Projected Payout</span>
                  <span className={`text-base font-bold tabular-nums ${
                    forwardDividendOutlook.isZeroDividend ? 'text-amber-400' : 'text-emerald-400'
                  }`}>
                    {forwardDividendOutlook.payoutRange}
                  </span>
                  <span className="text-[10px] text-stone-500 block">Estimated Distribution</span>
                </div>

                <div className="p-2.5 bg-stone-950/70 border border-stone-800/80 rounded-lg">
                  <span className="text-[10px] text-stone-400 uppercase block">Forward Yield</span>
                  <span className="text-base font-bold text-purple-300 tabular-nums">
                    {forwardDividendOutlook.projectedForwardYield.toFixed(2)}%
                  </span>
                  <span className="text-[10px] text-stone-500 block">On LTP रू {stock.ltp}</span>
                </div>
              </div>

              {/* Projection Breakdown & Financial Reasoning */}
              <div className="p-3 bg-stone-950/60 border border-stone-800/80 rounded-lg space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-stone-300 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-sky-400" />
                    <span>Distribution Driver Analysis</span>
                  </span>
                  <span className="text-[10px] text-stone-500 font-mono">
                    {forwardDividendOutlook.keyDriver}
                  </span>
                </div>

                <p className="text-xs text-stone-300 font-sans leading-relaxed">
                  {forwardDividendOutlook.outlookDescription}
                </p>

                {!forwardDividendOutlook.isZeroDividend && (
                  <div className="grid grid-cols-2 gap-2 pt-2 border-t border-stone-800/70 text-xs font-mono">
                    <div className="flex items-center justify-between px-2 py-1.5 rounded bg-stone-900/60 border border-stone-800/50">
                      <span className="text-stone-400 text-[11px]">Est. Bonus Share</span>
                      <span className="font-bold text-emerald-400">~{forwardDividendOutlook.projectedBonusPercent.toFixed(1)}%</span>
                    </div>
                    <div className="flex items-center justify-between px-2 py-1.5 rounded bg-stone-900/60 border border-stone-800/50">
                      <span className="text-stone-400 text-[11px]">Est. Cash Dividend</span>
                      <span className="font-bold text-sky-300">~{forwardDividendOutlook.projectedCashPercent.toFixed(1)}%</span>
                    </div>
                  </div>
                )}
              </div>

              {/* Clear Mandatory Projection Disclaimer */}
              <div className="p-3 rounded-lg bg-amber-500/5 border border-amber-500/20 text-xs text-stone-300 space-y-1">
                <div className="flex items-center gap-1.5 text-amber-400 font-bold font-mono text-[11px]">
                  <Info className="w-3.5 h-3.5 shrink-0" />
                  <span>Projection Disclaimer</span>
                </div>
                <p className="text-[11px] text-stone-400 font-sans leading-relaxed">
                  Disclaimer: The Forward Dividend Outlook is an automated analytical projection modeled from the company&apos;s historical payout ratio, quarterly earnings growth trends, and capital structure. It is strictly an estimation and does not represent a dividend forecast, performance guarantee, or financial advice. Actual dividend declarations depend entirely on Board of Directors recommendation, NRB/SEBON capital adequacy limits, and formal shareholder ratification at the Annual General Meeting (AGM).
                </p>
              </div>
            </div>
          </div>
        )}

        {/* TAB 1.5: WEB-GROUNDED COMPANY DOSSIER, FUTURE PROJECTS & OUTLET NEWS */}
        {activeTab === 'dossier' && (
          <CompanyDossierTab
            stock={pulsedActiveStock}
            allStocks={effectivePeerUniverse}
            onInspectTicker={(sym) => {
              const found = effectivePeerUniverse.find((s) => s.symbol === sym);
              if (found && onSelectStock) onSelectStock(found);
            }}
            onOpenChart={onOpenTechnicalChart}
          />
        )}

        {/* TAB 2: REGIME ANALYSIS PANEL (30D LINE, 10D BAR, D3 5x5 MARKOV HEATMAP & MULTI-TICKER CORRELATION) */}
        {activeTab === 'regime' && (() => {
          const sym = pulsedActiveStock.symbol.toUpperCase();
          const adjustedSeries =
            adjusted1YResult.series.length > 0
              ? adjusted1YResult.series.slice(-75).map((pt) => ({
                  date: pt.date,
                  price: pt.close,
                  volume: pt.volume
                }))
              : combinedRegimeHistoryMap[sym] || [];
          return (
            <div className="space-y-4">
              <RegimeAnalysisPanel
                stock={pulsedActiveStock}
                historyBars={adjustedSeries}
                flowMetric={flowMetric}
                brokersMasked={brokersMaskedIntraday}
                allStocks={effectivePeerUniverse}
                historyMap={combinedRegimeHistoryMap}
                onSelectPeerStock={(peer) => {
                  if (onSelectStock) onSelectStock(peer);
                }}
                onInspectFullProof={() =>
                  setRegimeProofRecord(
                    computeStockRegimeModel(
                      pulsedActiveStock,
                      adjustedSeries,
                      flowMetric,
                      brokersMaskedIntraday
                    )
                  )
                }
              />
            </div>
          );
        })()}

        {/* TAB 3: INTERACTIVE MULTI-METRIC PEER COMPARISON SCATTER PLOT */}
        {activeTab === 'peerscatter' && (
          <div className="space-y-4">
            <PeerComparisonScatterPlot
              stock={pulsedActiveStock}
              allStocks={effectivePeerUniverse}
              onSelectStock={onSelectStock}
            />
          </div>
        )}
      </div>
      </div>

      <RegimeProofModal
        record={regimeProofRecord}
        onClose={() => setRegimeProofRecord(null)}
      />

      <OneClickTradeModal
        isOpen={tradeModalOpen}
        onClose={() => setTradeModalOpen(false)}
        stock={pulsedActiveStock}
        brokersMap={floorsheetBrokers}
      />

      <StockContextMenu
        position={contextMenuPos}
        symbol={pulsedActiveStock.symbol}
        isWatched={isWatched}
        onClose={() => setContextMenuPos(null)}
        onOneClickTrade={() => setTradeModalOpen(true)}
        onViewReport={onViewReport}
        onToggleWatchlist={onToggleWatchlist}
        onOpenTechnicalChart={onOpenTechnicalChart}
      />
    </div>
  );
};
