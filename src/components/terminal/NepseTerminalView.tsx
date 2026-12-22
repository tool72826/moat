import React, { useState, useMemo, useCallback } from 'react';
import {
  TrendingUp,
  TrendingDown,
  Search,
  ArrowUpDown,
  Filter,
  Sparkles,
  Grid,
  ChevronRight,
  ChevronDown,
  ExternalLink,
  Layers,
  Building2,
  PieChart,
  Landmark,
  DollarSign,
  BarChart3,
  Users,
  PanelRightClose,
  PanelRight,
  ShieldCheck,
  CheckCircle2,
  History,
  Zap,
  Activity,
  Bookmark,
  X,
  Flame,
  CandlestickChart,
  ArrowUpRight,
  ArrowDownRight,
  Minus,
  GitBranch,
  RotateCw
} from 'lucide-react';
import { AppNavSection } from '../xr/TopMarketBar';
import { AssetClass, NepseStock, NepseSector, NEPSE_SECTORS, MarketSummary, getNepseScheduleNpt } from '../../data/nepseData';
import {
  classifyNepseSecurity,
  PartitionedAssets,
  partitionStocksByAssetClass
} from '../../utils/securityClassifier';
import {
  computeBrokerAnalytics,
  NepseFloorSheetTrade,
  BrokerPerformance,
  getStockBrokerActivity,
  StockBrokerActivity
} from '../../data/floorsheetData';
import {
  useFloorsheetData,
  useMarketSnapshot,
  useLiveChartPulse,
  useStreamTelemetry
} from '../../services/marketDataService';
import { BrokerFloorAlertTicker } from './BrokerFloorAlertTicker';
import { NepseBrokerIntelligence } from './NepseBrokerIntelligence';
import { NepseOrderBook } from './NepseOrderBook';
import { NepseStockHistoryModal } from './NepseStockHistoryModal';
import { NepseFinancialNewsFeed } from './NepseFinancialNewsFeed';
import { WatchlistTray } from './WatchlistTray';
import { NepseMarketHeatmap } from './NepseMarketHeatmap';
import { computeStockVolatility } from './VolatilityVoltmeter';
import { FloorsheetExplanationPanel } from './FloorsheetExplanationPanel';
import { RegimeAnalysisPanel } from './RegimeAnalysisPanel';
import { RegimeProofModal } from './RegimeProofModal';
import { computeStockRegimeModel, RegimeInferenceRecord } from '../../utils/regimeMarkovModel';
import {
  buildSymbolFloorsheetFlowMap,
  getActiveSmartMoneyAlerts,
  SymbolFloorsheetFlowMetric
} from '../../services/institutionalSmartMoney';
import { NepseNewsWorkspace } from '../news/NepseNewsWorkspace';
import { BroadcastWatchPortal } from '../news/BroadcastWatchPortal';
import { StrategyLabWorkspace } from '../strategy/StrategyLabWorkspace';
import { IntelligenceCoreWorkspace } from '../intelligence/IntelligenceCoreWorkspace';
import { OneClickTradeModal } from './OneClickTradeModal';
import { StockContextMenu } from './StockContextMenu';
import { useDeepDive } from '../../context/DeepDiveContext';
import type { IntelligencePortfolioInput } from '../../types/intelligenceCore';

interface Props {
  stocks: NepseStock[];
  partitionedAssets?: PartitionedAssets;
  marketSummary: MarketSummary;
  activeSection: AppNavSection;
  onSelectSection: (section: AppNavSection) => void;
  chartTargetSymbol?: string | null;
  onSelectChartSymbol?: (symbol: string) => void;
  onOpenChart?: (symbol: string) => void;
  onSendBasketToRiskOs?: (portfolio: IntelligencePortfolioInput) => void;
  brokerJumpRequest?: { symbol?: string; brokerNo?: number; ts: number } | null;
  onSelectStock: (stock: NepseStock) => void;
  activeDrawerSymbol?: string | null;
  watchlistSymbols: string[];
  onToggleWatchlist: (symbol: string) => void;
  onClearWatchlist: () => void;
  onViewReport?: (symbol: string) => void;
}

type BrokerSubTab = 'floorsheet' | 'broker_flow';

export const NepseTerminalView: React.FC<Props> = ({
  stocks,
  partitionedAssets,
  marketSummary,
  activeSection,
  onSelectSection,
  chartTargetSymbol = null,
  onSelectChartSymbol,
  onOpenChart,
  onSendBasketToRiskOs,
  brokerJumpRequest = null,
  onSelectStock,
  activeDrawerSymbol = null,
  watchlistSymbols,
  onToggleWatchlist,
  onClearWatchlist,
  onViewReport,
}) => {
  const { openBrokerClusterDeepDive, openFloorAlertDeepDive } = useDeepDive();
  const [brokerSubTab, setBrokerSubTab] = useState<BrokerSubTab>('floorsheet');
  const [showHeatmap, setShowHeatmap] = useState(true);
  const [tradeModalStock, setTradeModalStock] = useState<NepseStock | null>(null);
  const [inspectorContextMenu, setInspectorContextMenu] = useState<{ x: number; y: number } | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [assetFilter, setAssetFilter] = useState<'ALL' | AssetClass>('ALL');
  const [selectedSector, setSelectedSector] = useState<string>('ALL');
  const [collapsedAssetSections, setCollapsedAssetSections] = useState<Record<AssetClass, boolean>>({
    Equity: false,
    'Mutual Fund': false,
    Debenture: false
  });
  const [sortField, setSortField] = useState<
    'turnover' | 'changePercent' | 'ltp' | 'volume' | 'marketCapCrores' | 'symbol' | 'name' | 'sector'
  >('turnover');
  const [sortAsc, setSortAsc] = useState(false);

  const [historyModalStock, setHistoryModalStock] = useState<NepseStock | null>(null);

  const { syncStatus, regimeHistoryMap, history30dMap } = useMarketSnapshot();
  const streamTelemetry = useStreamTelemetry();
  const { pulsedStocks } = useLiveChartPulse(10_000);
  const effectiveChartStocks = pulsedStocks.length > 0 ? pulsedStocks : stocks;
  const schedule = syncStatus.schedule || getNepseScheduleNpt();
  const isMarketLive = Boolean(syncStatus.isLiveSession) || marketSummary.marketStatus === 'OPEN';

  const openChartDrawer = useCallback(
    (sym: string) => {
      const clean = sym.trim().toUpperCase();
      if (onSelectChartSymbol) onSelectChartSymbol(clean);
      if (onOpenChart) onOpenChart(clean);
    },
    [onSelectChartSymbol, onOpenChart]
  );

  const {
    trades: floorsheetTrades,
    brokers: floorsheetBrokers,
    date: floorsheetDate,
    availableDates: floorsheetDates,
    totalTradesInSession: fsSessionTotal,
    brokersMaskedIntraday: fsBrokersMasked,
    loadFloorsheet
  } = useFloorsheetData();

  // Merge directory brokers with any active broker IDs seen in loaded floorsheet prints
  const mergedBrokersMap = useMemo(() => {
    const out: Record<number, { brokerNo: number; name: string; location: string; status: 'Active' | 'Clearing Member' }> = {
      ...floorsheetBrokers
    };
    for (const t of floorsheetTrades) {
      if (t.buyerBroker > 0 && !out[t.buyerBroker]) {
        out[t.buyerBroker] = {
          brokerNo: t.buyerBroker,
          name: `Broker #${t.buyerBroker}`,
          location: 'Nepal',
          status: 'Active'
        };
      }
      if (t.sellerBroker > 0 && !out[t.sellerBroker]) {
        out[t.sellerBroker] = {
          brokerNo: t.sellerBroker,
          name: `Broker #${t.sellerBroker}`,
          location: 'Nepal',
          status: 'Active'
        };
      }
    }
    return out;
  }, [floorsheetBrokers, floorsheetTrades]);

  const sortedBrokersList = useMemo(
    () => Object.values(mergedBrokersMap).sort((a, b) => a.brokerNo - b.brokerNo),
    [mergedBrokersMap]
  );

  // Side-panel stock selection, mode & visibility
  const [selectedPanelStock, setSelectedPanelStock] = useState<NepseStock | null>(() => stocks[0] || null);
  React.useEffect(() => {
    if (!selectedPanelStock && stocks.length > 0) {
      setSelectedPanelStock(stocks[0]);
    } else if (selectedPanelStock && stocks.length > 0) {
      const updated = stocks.find((s) => s.symbol === selectedPanelStock.symbol);
      if (updated && updated !== selectedPanelStock) {
        setSelectedPanelStock(updated);
      }
    }
  }, [stocks, selectedPanelStock]);

  const [showBrokerPanel, setShowBrokerPanel] = useState(true);
  const [panelMode, setPanelMode] = useState<'depth_flow' | 'regime' | 'news_feed'>('depth_flow');
  const [regimeProofRecord, setRegimeProofRecord] = useState<RegimeInferenceRecord | null>(null);
  const [sentimentOverlayEnabled, setSentimentOverlayEnabled] = useState(true);
  const [smartMoneyBannerDismissed, setSmartMoneyBannerDismissed] = useState(false);

  // Floorsheet specific filters & pagination
  const [fsSymbolFilter, setFsSymbolFilter] = useState('');
  const [fsBrokerFilter, setFsBrokerFilter] = useState<string>('ALL');
  const [fsPage, setFsPage] = useState(0);
  const [fsPageSize, setFsPageSize] = useState<number>(100);
  const [fsLiveAuto, setFsLiveAuto] = useState(false);

  React.useEffect(() => {
    setFsPage(0);
  }, [fsSymbolFilter, fsBrokerFilter, floorsheetDate, fsPageSize]);

  React.useEffect(() => {
    if (!brokerJumpRequest) return;
    setBrokerSubTab('floorsheet');
    const clean = brokerJumpRequest.symbol?.trim().toUpperCase() || '';
    setFsSymbolFilter(clean);
    if (typeof brokerJumpRequest.brokerNo === 'number' && brokerJumpRequest.brokerNo > 0) {
      setFsBrokerFilter(String(brokerJumpRequest.brokerNo));
    } else {
      setFsBrokerFilter('ALL');
    }
  }, [brokerJumpRequest]);

  React.useEffect(() => {
    if (activeSection !== 'brokers' || brokerSubTab !== 'floorsheet' || !fsLiveAuto) return;
    // Unified WS/SSE backend pulse delivers real-time floorsheet deltas automatically; only fallback-poll cache if disconnected
    if (streamTelemetry.status === 'LIVE') return;
    const pull = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void loadFloorsheet({
        symbol: fsSymbolFilter.trim().toUpperCase() || undefined,
        all: true,
        live: false
      });
    };
    pull();
    const timer = setInterval(pull, 5000);
    return () => clearInterval(timer);
  }, [activeSection, brokerSubTab, fsLiveAuto, fsSymbolFilter, loadFloorsheet, streamTelemetry.status]);

  // Broker analytics strictly from real floorsheet trades
  const brokerAnalytics: BrokerPerformance[] = useMemo(() => {
    return computeBrokerAnalytics(floorsheetTrades, mergedBrokersMap);
  }, [floorsheetTrades, mergedBrokersMap]);

  // Single-pass O(N) Accumulation vs Distribution sentiment map across all active tickers
  const symbolFlowMap = useMemo(
    () => buildSymbolFloorsheetFlowMap(stocks, floorsheetTrades, mergedBrokersMap),
    [stocks, floorsheetTrades, mergedBrokersMap]
  );

  const activeSmartMoneyAlerts = useMemo(
    () => getActiveSmartMoneyAlerts(symbolFlowMap, 8),
    [symbolFlowMap]
  );

  // Selected Stock's Broker Activity
  const stockBrokerActivity: StockBrokerActivity = useMemo(() => {
    const sym = selectedPanelStock?.symbol || stocks[0]?.symbol || '';
    return getStockBrokerActivity(sym, floorsheetTrades, mergedBrokersMap);
  }, [selectedPanelStock, stocks, floorsheetTrades, mergedBrokersMap]);

  const partitionedAllAssets = useMemo(
    () => partitionedAssets || partitionStocksByAssetClass(stocks),
    [partitionedAssets, stocks]
  );

  const handleFocusInspector = useCallback((stk: NepseStock) => {
    setSelectedPanelStock(stk);
    setShowBrokerPanel(true);
  }, []);

  const handleInspectDrawer = useCallback(
    (stk: NepseStock) => {
      setSelectedPanelStock(stk);
      onSelectStock(stk);
    },
    [onSelectStock]
  );

  const handleAssetFilterChange = (nextFilter: 'ALL' | AssetClass) => {
    setAssetFilter(nextFilter);
    if (nextFilter === 'Mutual Fund' || nextFilter === 'Debenture') {
      setSelectedSector('ALL');
    } else if (
      nextFilter === 'Equity' &&
      (selectedSector === 'Mutual Funds' || selectedSector === 'Debentures')
    ) {
      setSelectedSector('ALL');
    }
  };

  const toggleAssetSection = (assetClass: AssetClass) => {
    setCollapsedAssetSections((prev) => ({
      ...prev,
      [assetClass]: !prev[assetClass]
    }));
  };

  // Filtered & Sorted Stocks
  const filteredStocks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return stocks
      .filter((s) => {
        const assetClass =
          s.assetClass ||
          classifyNepseSecurity({
            symbol: s.symbol,
            name: s.name,
            rawSector: s.sector,
            ltp: s.ltp
          }).assetClass;
        const matchesAsset = assetFilter === 'ALL' || assetClass === assetFilter;
        const matchesSearch =
          !q ||
          s.symbol.toLowerCase().includes(q) ||
          s.name.toLowerCase().includes(q) ||
          s.sector.toLowerCase().includes(q);
        const matchesSector =
          selectedSector === 'ALL' || s.sector === selectedSector;
        return matchesAsset && matchesSearch && matchesSector;
      })
      .sort((a, b) => {
        const factor = sortAsc ? 1 : -1;
        if (sortField === 'symbol' || sortField === 'name' || sortField === 'sector') {
          return a[sortField].localeCompare(b[sortField]) * factor;
        }
        return ((a[sortField] as number) - (b[sortField] as number)) * factor;
      });
  }, [stocks, assetFilter, searchQuery, selectedSector, sortField, sortAsc]);

  const partitionedFiltered = useMemo(
    () => partitionStocksByAssetClass(filteredStocks),
    [filteredStocks]
  );

  // Floorsheet trades filtered
  const filteredTrades = useMemo(() => {
    return floorsheetTrades.filter((t) => {
      const matchSym = fsSymbolFilter
        ? t.symbol.toLowerCase().includes(fsSymbolFilter.toLowerCase())
        : true;
      const matchBroker =
        fsBrokerFilter === 'ALL'
          ? true
          : t.buyerBroker === Number(fsBrokerFilter) ||
            t.sellerBroker === Number(fsBrokerFilter);
      return matchSym && matchBroker;
    });
  }, [floorsheetTrades, fsSymbolFilter, fsBrokerFilter]);

  const handleSort = (field: typeof sortField) => {
    if (sortField === field) {
      setSortAsc(!sortAsc);
    } else {
      setSortField(field);
      setSortAsc(false);
    }
  };

  const sectorList = useMemo(() => {
    const allSectorKeys = Object.keys(NEPSE_SECTORS);
    if (assetFilter === 'Equity') {
      return [
        'ALL',
        ...allSectorKeys.filter((sec) => sec !== 'Mutual Funds' && sec !== 'Debentures')
      ];
    }
    if (assetFilter === 'Mutual Fund') {
      return ['Mutual Funds'];
    }
    if (assetFilter === 'Debenture') {
      return ['Debentures'];
    }
    return ['ALL', ...allSectorKeys];
  }, [assetFilter]);
  const watchlistSet = useMemo(() => new Set(watchlistSymbols), [watchlistSymbols]);

  const marketSentiment = useMemo(() => {
    let gainers = 0;
    let losers = 0;
    let unchanged = 0;
    for (const s of stocks) {
      if (s.change > 0) gainers += 1;
      else if (s.change < 0) losers += 1;
      else unchanged += 1;
    }
    const total = stocks.length;
    const ratio = losers > 0 ? gainers / losers : gainers > 0 ? gainers : 1;
    let label = 'Neutral';
    let tone: 'emerald' | 'rose' | 'stone' = 'stone';
    if (ratio >= 1.75) {
      label = 'Strongly Bullish';
      tone = 'emerald';
    } else if (ratio >= 1.15) {
      label = 'Bullish';
      tone = 'emerald';
    } else if (ratio <= 0.57) {
      label = 'Strongly Bearish';
      tone = 'rose';
    } else if (ratio <= 0.87) {
      label = 'Bearish';
      tone = 'rose';
    }
    return { gainers, losers, unchanged, total, ratio, label, tone };
  }, [stocks]);

  return (
    <div className="w-full min-h-full bg-[#090b0e] text-stone-200 font-sans pb-16">
      {/* Top High-Density Market Tape Banner */}
      <div className="border-b border-stone-800/80 bg-stone-950/70 px-4 py-2.5 backdrop-blur flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-6 text-xs">
          <div className="flex items-center gap-2">
            <span className="text-stone-400">NEPSE Index</span>
            <span className="font-mono tabular-nums font-bold text-white text-sm">
              {marketSummary.nepseIndex.toFixed(2)}
            </span>
            <span
              className={`font-mono tabular-nums font-semibold flex items-center text-xs ${
                marketSummary.nepseChange >= 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {marketSummary.nepseChange >= 0 ? '+' : ''}
              {marketSummary.nepseChange.toFixed(2)} ({marketSummary.nepseChangePercent.toFixed(2)}%)
            </span>
          </div>

          <div className="hidden sm:flex items-center gap-2 text-stone-400 border-l border-stone-800 pl-6">
            <span>Turnover</span>
            <span className="font-mono tabular-nums text-stone-100 font-medium">
              रू {marketSummary.turnoverArba.toFixed(2)} Arba
            </span>
          </div>

          <div className="hidden md:flex items-center gap-2 text-stone-400 border-l border-stone-800 pl-6">
            <span>Market Breadth</span>
            <span className="font-mono tabular-nums text-emerald-400 font-medium">
              {marketSentiment.gainers} Up
            </span>
            <span className="text-stone-600">/</span>
            <span className="font-mono tabular-nums text-rose-400 font-medium">
              {marketSentiment.losers} Down
            </span>
            <span className="text-stone-600">/</span>
            <span className="font-mono tabular-nums text-stone-400 font-medium">
              {marketSentiment.unchanged} Unch.
            </span>
          </div>

          <div
            className="hidden lg:flex items-center gap-2 text-stone-400 border-l border-stone-800 pl-6"
            title={`Aggregate Gainers vs Losers Ratio: ${marketSentiment.gainers} advancing / ${marketSentiment.losers} declining`}
          >
            <span>Market Sentiment</span>
            <span
              className={`inline-flex items-center gap-1 font-mono tabular-nums font-bold ${
                marketSentiment.tone === 'emerald'
                  ? 'text-emerald-400'
                  : marketSentiment.tone === 'rose'
                  ? 'text-rose-400'
                  : 'text-stone-300'
              }`}
            >
              {marketSentiment.tone === 'emerald' ? (
                <TrendingUp className="w-3.5 h-3.5 shrink-0" />
              ) : marketSentiment.tone === 'rose' ? (
                <TrendingDown className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Minus className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{marketSentiment.label}</span>
            </span>
            <span className="text-stone-600">·</span>
            <span className="font-mono tabular-nums text-stone-200 font-semibold">
              A/D {marketSentiment.ratio.toFixed(2)}x
            </span>
          </div>

          <div className="hidden 2xl:flex items-center gap-2 text-stone-400 border-l border-stone-800 pl-6">
            <span>Listed Universe</span>
            <span className="font-mono tabular-nums text-sky-400 font-semibold">
              {stocks.length} Companies
            </span>
            <span className="text-stone-500">·</span>
            <span>{Object.keys(NEPSE_SECTORS).length} Sectors</span>
          </div>
        </div>

        {/* Quick Search */}
        <div className="relative w-full sm:w-64">
          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none" />
          <input
            type="text"
            placeholder={`Search ${stocks.length} stocks...`}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-8 pr-3 py-1.5 text-xs bg-stone-900/90 border border-stone-700/80 rounded-md text-white placeholder-stone-400 focus:outline-none focus:border-sky-500 font-mono"
          />
        </div>
      </div>

      {/* Real-Time Broker Floor Alert Ticker */}
      <BrokerFloorAlertTicker />

      {/* Pinned Real-Time Smart Money Concentration Alert Banner */}
      {activeSmartMoneyAlerts.length > 0 && !smartMoneyBannerDismissed && (
        <div
          role="region"
          aria-label="Smart Money Institutional Concentration Alerts"
          className="border-b border-amber-500/30 bg-amber-950/20 px-4 py-2 text-xs font-mono"
        >
          <div className="max-w-[1780px] mx-auto flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0 flex-wrap">
              <span className="inline-flex items-center gap-1.5 text-amber-300 font-bold shrink-0">
                <Zap className="w-3.5 h-3.5 text-amber-400" />
                <span>Smart Money Desk Alerts ({activeSmartMoneyAlerts.length})</span>
              </span>
              <span className="text-stone-600 hidden sm:inline">|</span>
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
                {activeSmartMoneyAlerts.slice(0, 5).map((alert) => {
                  const isAccum = alert.direction !== 'DISTRIBUTION';
                  const leadBroker = isAccum ? alert.topBuyerBrokerNo : alert.topSellerBrokerNo;
                  const leadShare = isAccum ? alert.topBuyerSharePct : alert.topSellerSharePct;
                  const matchedStock = stocks.find((s) => s.symbol === alert.symbol);
                  return (
                    <button
                      key={alert.symbol}
                      type="button"
                      onClick={() => {
                        if (matchedStock) {
                          setSelectedPanelStock(matchedStock);
                          setShowBrokerPanel(true);
                          setPanelMode('depth_flow');
                          onSelectStock(matchedStock);
                        }
                      }}
                      title={alert.alertReason}
                      className={`px-2 py-1 rounded-md border text-[11px] flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                        isAccum
                          ? 'bg-emerald-950/50 hover:bg-emerald-900/60 border-emerald-500/35 text-emerald-300'
                          : 'bg-rose-950/50 hover:bg-rose-900/60 border-rose-500/35 text-rose-300'
                      }`}
                    >
                      <span className="font-bold text-white">{alert.symbol}</span>
                      <span>{isAccum ? 'Accum.' : 'Distrib.'}</span>
                      {leadBroker && (
                        <span className="text-stone-300">
                          #{leadBroker} ({leadShare.toFixed(0)}%)
                        </span>
                      )}
                      <span className="text-stone-400">
                        {alert.blockTradeCount > 0 ? `· ${alert.blockTradeCount} blk` : ''}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setBrokerSubTab('broker_flow');
                  onSelectSection('brokers');
                }}
                className="text-[11px] text-sky-400 hover:text-sky-300 underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                Full Broker Flow
              </button>
              <button
                type="button"
                onClick={() => setSmartMoneyBannerDismissed(true)}
                aria-label="Dismiss Smart Money alerts banner"
                className="p-1 rounded text-stone-400 hover:text-white hover:bg-stone-800/70 transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Workspace Container */}
      <div className="max-w-[1780px] mx-auto px-4 pt-4">
        {/* HOME SECTION HEADER */}
        {activeSection === 'home' && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-800 pb-3 mb-4">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-sm font-bold text-white tracking-wide flex items-center gap-2">
                <span>NEPSE Market Overview</span>
                <span className="text-xs font-mono font-normal text-stone-400">
                  · {filteredStocks.length} securities
                </span>
              </h1>
            </div>

            <div className="flex items-center gap-2 text-xs text-stone-400 flex-wrap">
              <button
                type="button"
                onClick={() => openChartDrawer(selectedPanelStock?.symbol || stocks[0]?.symbol || 'NABIL')}
                className="px-2.5 py-1 rounded bg-sky-500 hover:bg-sky-400 text-black font-semibold flex items-center gap-1.5 transition-colors font-mono whitespace-nowrap shrink-0 cursor-pointer"
                title="Open Slide-Over Candlestick Chart Drawer"
              >
                <CandlestickChart className="w-3.5 h-3.5" />
                <span>Chart Drawer</span>
              </button>
              <button
                type="button"
                onClick={() => setShowHeatmap((v) => !v)}
                aria-pressed={showHeatmap}
                className={`px-2.5 py-1 rounded border flex items-center gap-1.5 transition-colors font-mono whitespace-nowrap shrink-0 cursor-pointer ${
                  showHeatmap
                    ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
                    : 'bg-stone-900 border-stone-800 text-stone-400 hover:text-white'
                }`}
                title="Toggle integrated Sector Heatmap panel above the screener"
              >
                <Flame className="w-3.5 h-3.5" />
                <span>Heatmap: {showHeatmap ? 'Shown' : 'Hidden'}</span>
              </button>
              <button
                type="button"
                onClick={() => setSentimentOverlayEnabled((v) => !v)}
                aria-pressed={sentimentOverlayEnabled}
                className={`px-2.5 py-1 rounded border flex items-center gap-1.5 transition-colors font-mono whitespace-nowrap shrink-0 cursor-pointer ${
                  sentimentOverlayEnabled
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                    : 'bg-stone-900 border-stone-800 text-stone-400 hover:text-white'
                }`}
                title="Toggle dynamic Accumulation vs Distribution broker flow overlay on rows"
              >
                <Activity className="w-3.5 h-3.5" />
                <span>Flow Overlay: {sentimentOverlayEnabled ? 'On' : 'Off'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowBrokerPanel(true);
                  setPanelMode('depth_flow');
                }}
                className={`px-2.5 py-1 rounded border flex items-center gap-1.5 transition-colors font-mono whitespace-nowrap shrink-0 cursor-pointer ${
                  showBrokerPanel && panelMode === 'depth_flow'
                    ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
                    : 'bg-stone-900 border-stone-800 text-stone-300 hover:text-white'
                }`}
                title="Inspect Real-Time Order Book Volume Density & Broker Flow"
              >
                <Layers className="w-3.5 h-3.5 text-sky-400" />
                <span>Depth &amp; Flow</span>
              </button>
              <button
                type="button"
                onClick={() => setShowBrokerPanel(!showBrokerPanel)}
                className="px-2.5 py-1 rounded bg-stone-900 border border-stone-800 hover:border-stone-700 text-stone-300 hover:text-white flex items-center gap-1.5 transition-colors font-mono whitespace-nowrap shrink-0 cursor-pointer"
              >
                {showBrokerPanel ? (
                  <>
                    <PanelRightClose className="w-3.5 h-3.5 text-sky-400" />
                    <span>Hide Inspector</span>
                  </>
                ) : (
                  <>
                    <PanelRight className="w-3.5 h-3.5 text-sky-400" />
                    <span>Show Inspector</span>
                  </>
                )}
              </button>
              <div className="hidden sm:flex items-center gap-2 pl-2 border-l border-stone-800">
                <span className={`font-mono font-semibold ${isMarketLive ? 'text-emerald-400' : 'text-amber-400'}`}>
                  {isMarketLive ? 'LIVE Continuous Matching' : 'Market Closed'}
                </span>
                <span className="text-stone-600">·</span>
                <span className="font-mono text-stone-400">{schedule.tradingDaysLabel} {schedule.hoursLabel}</span>
              </div>
            </div>
          </div>
        )}

        {/* BROKERS SECTION HEADER & SUB-TABS */}
        {activeSection === 'brokers' && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-800 pb-3 mb-4">
            <div>
              <h1 className="text-sm font-bold text-white tracking-wide">
                Brokers &amp; Live Floor Sheet
              </h1>
              <p className="text-[11px] font-mono text-stone-400">
                Real-time trade ledger, member broker net money flow &amp; clearing concentration
              </p>
            </div>
            <div className="flex items-center gap-1.5 p-1 bg-stone-950 border border-stone-800 rounded-lg">
              <button
                type="button"
                onClick={() => setBrokerSubTab('floorsheet')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  brokerSubTab === 'floorsheet'
                    ? 'bg-sky-500 text-black font-bold'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                Live Floor Sheet ({(fsSymbolFilter || fsBrokerFilter !== 'ALL' ? filteredTrades.length : Math.max(filteredTrades.length, fsSessionTotal || 0)).toLocaleString()} Trades)
              </button>
              <button
                type="button"
                onClick={() => setBrokerSubTab('broker_flow')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  brokerSubTab === 'broker_flow'
                    ? 'bg-emerald-500 text-black font-bold'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                Broker Money Flow
              </button>
            </div>
          </div>
        )}

        {/* HOME: SCREENER + MARKET HEATMAP + WATCHLIST + INSIGHTS */}
        {activeSection === 'home' && (
          <div className="space-y-3">
            {/* Dedicated Selected Tickers Watchlist Tray */}
            <WatchlistTray
              stocks={stocks}
              watchlistSymbols={watchlistSymbols}
              activeInspectorSymbol={showBrokerPanel && selectedPanelStock ? selectedPanelStock.symbol : null}
              activeDrawerSymbol={activeDrawerSymbol}
              onToggleWatchlist={onToggleWatchlist}
              onClearWatchlist={onClearWatchlist}
              onFocusInspector={handleFocusInspector}
              onInspectDrawer={handleInspectDrawer}
            />

            {/* Integrated NEPSE Market Pulse Narrative Story Strip on Main App View */}
            <IntelligenceCoreWorkspace
              compact
              stocks={stocks}
              watchlistSymbols={watchlistSymbols}
              onInspectTicker={(sym) => {
                const found = stocks.find((s) => s.symbol === sym);
                if (found) handleInspectDrawer(found);
              }}
              onOpenChart={openChartDrawer}
              onOpenBroker={(brokerNo) => {
                setBrokerSubTab('floorsheet');
                setFsSymbolFilter('');
                setFsBrokerFilter(String(brokerNo));
                onSelectSection('brokers');
              }}
              onOpenRiskOs={() => onSelectSection('risk_os')}
              onOpenFullPulse={() => onSelectSection('intelligence')}
            />

            {/* Asset Class Partition Tabs (Equities vs Mutual Funds vs Debentures) */}
            <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
              <div className="flex items-center gap-1.5 p-1 bg-stone-950 border border-stone-800 rounded-lg overflow-x-auto">
                <button
                  type="button"
                  onClick={() => handleAssetFilterChange('ALL')}
                  className={`px-3 py-1.5 text-xs font-mono rounded-md transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer ${
                    assetFilter === 'ALL'
                      ? 'bg-stone-800 text-white font-bold shadow-sm'
                      : 'text-stone-400 hover:text-stone-200'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5 text-sky-400" />
                  <span>All Securities ({stocks.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleAssetFilterChange('Equity')}
                  className={`px-3 py-1.5 text-xs font-mono rounded-md transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer ${
                    assetFilter === 'Equity'
                      ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40 font-bold shadow-sm'
                      : 'text-stone-400 hover:text-stone-200'
                  }`}
                >
                  <Building2 className="w-3.5 h-3.5 text-sky-400" />
                  <span>Equities ({partitionedAllAssets.equities.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleAssetFilterChange('Mutual Fund')}
                  className={`px-3 py-1.5 text-xs font-mono rounded-md transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer ${
                    assetFilter === 'Mutual Fund'
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-bold shadow-sm'
                      : 'text-stone-400 hover:text-stone-200'
                  }`}
                >
                  <PieChart className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Mutual Funds ({partitionedAllAssets.mutualFunds.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleAssetFilterChange('Debenture')}
                  className={`px-3 py-1.5 text-xs font-mono rounded-md transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer ${
                    assetFilter === 'Debenture'
                      ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40 font-bold shadow-sm'
                      : 'text-stone-400 hover:text-stone-200'
                  }`}
                >
                  <Landmark className="w-3.5 h-3.5 text-amber-400" />
                  <span>Debentures ({partitionedAllAssets.debentures.length})</span>
                </button>
              </div>
              <span className="text-[11px] font-mono text-stone-400">
                Showing {filteredStocks.length} securities across{' '}
                {[
                  partitionedFiltered.equities.length > 0 ? 'Equities' : null,
                  partitionedFiltered.mutualFunds.length > 0 ? 'Mutual Funds' : null,
                  partitionedFiltered.debentures.length > 0 ? 'Debentures' : null
                ]
                  .filter(Boolean)
                  .join(' · ') || '0 categories'}
              </span>
            </div>

            {/* Scoped Sector Filters Strip */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-2 scrollbar-thin">
              <span className="text-xs text-stone-400 shrink-0 mr-1 flex items-center gap-1">
                <Filter className="w-3 h-3" /> Sectors:
              </span>
              {sectorList.map((sec) => {
                const isSelected =
                  sec === selectedSector ||
                  (assetFilter === 'Mutual Fund' && sec === 'Mutual Funds') ||
                  (assetFilter === 'Debenture' && sec === 'Debentures');
                const pool =
                  assetFilter === 'Equity'
                    ? partitionedAllAssets.equities
                    : assetFilter === 'Mutual Fund'
                    ? partitionedAllAssets.mutualFunds
                    : assetFilter === 'Debenture'
                    ? partitionedAllAssets.debentures
                    : stocks;
                const count =
                  sec === 'ALL'
                    ? pool.length
                    : pool.filter((s) => s.sector === sec).length;
                return (
                  <button
                    key={sec}
                    onClick={() => setSelectedSector(sec)}
                    className={`whitespace-nowrap shrink-0 px-2.5 py-1 text-xs rounded transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-sky-500/20 text-sky-300 border border-sky-500/50 font-semibold'
                        : 'bg-stone-900/60 text-stone-400 hover:text-stone-200 border border-stone-800/80'
                    }`}
                  >
                    {sec} <span className="font-mono text-[10px] text-stone-400">({count})</span>
                  </button>
                );
              })}
            </div>

            {/* Integrated Interactive Market Heatmap Synchronized With Screener Filters */}
            {showHeatmap && (
              <NepseMarketHeatmap
                stocks={filteredStocks}
                selectedSector={selectedSector}
                onSectorChange={setSelectedSector}
                onSelectStock={handleFocusInspector}
                onOpenChart={openChartDrawer}
                activeSymbol={showBrokerPanel && selectedPanelStock ? selectedPanelStock.symbol : null}
                hideSectorBar
              />
            )}

            {/* Split Screen: Left Categorized Inline Screener + Right Broker Activity Side-Panel */}
            <div className="flex flex-col xl:flex-row gap-4 items-start">
              {/* Left Categorized Collapsible Security Sections */}
              <div className="flex-1 w-full min-w-0 space-y-4">
                {filteredStocks.length === 0 ? (
                  <div className="border border-stone-800 rounded-lg bg-stone-950/80 py-12 text-center text-stone-400 font-sans text-xs">
                    No securities found matching &quot;{searchQuery}&quot; in{' '}
                    {assetFilter === 'ALL' ? 'All Asset Classes' : assetFilter} ({selectedSector})
                  </div>
                ) : (
                  (
                    [
                      {
                        assetClass: 'Equity' as AssetClass,
                        title: 'Equities & Ordinary Shares',
                        items: partitionedFiltered.equities,
                        icon: Building2,
                        badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
                        accentBorder: 'border-sky-500/30'
                      },
                      {
                        assetClass: 'Mutual Fund' as AssetClass,
                        title: 'Mutual Funds & Closed/Open Schemes',
                        items: partitionedFiltered.mutualFunds,
                        icon: PieChart,
                        badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
                        accentBorder: 'border-emerald-500/30'
                      },
                      {
                        assetClass: 'Debenture' as AssetClass,
                        title: 'Corporate Debentures & Bonds',
                        items: partitionedFiltered.debentures,
                        icon: Landmark,
                        badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
                        accentBorder: 'border-amber-500/30'
                      }
                    ] as const
                  )
                    .filter((group) => group.items.length > 0)
                    .map((group) => {
                      const isCollapsed = collapsedAssetSections[group.assetClass];
                      const GroupIcon = group.icon;
                      const groupTurnoverCr =
                        group.items.reduce((acc, s) => acc + s.turnover, 0) / 10_000_000;
                      const groupAvgChange =
                        group.items.reduce((acc, s) => acc + s.changePercent, 0) /
                        group.items.length;

                      return (
                        <div
                          key={group.assetClass}
                          className={`border border-stone-800 rounded-lg overflow-hidden bg-stone-950/80 shadow-md`}
                        >
                          {/* Collapsible Asset Category Header */}
                          <button
                            type="button"
                            onClick={() => toggleAssetSection(group.assetClass)}
                            aria-expanded={!isCollapsed}
                            className="w-full px-3.5 py-2.5 bg-stone-900/90 hover:bg-stone-900 border-b border-stone-800 flex flex-wrap items-center justify-between gap-2 text-left transition-colors cursor-pointer"
                          >
                            <div className="flex items-center gap-2.5">
                              {isCollapsed ? (
                                <ChevronRight className="w-4 h-4 text-stone-400" />
                              ) : (
                                <ChevronDown className="w-4 h-4 text-stone-400" />
                              )}
                              <span
                                className={`w-6 h-6 rounded-md border flex items-center justify-center ${group.badgeClass}`}
                              >
                                <GroupIcon className="w-3.5 h-3.5" />
                              </span>
                              <span className="text-xs font-bold text-white tracking-wide">
                                {group.title}
                              </span>
                              <span className="px-2 py-0.5 rounded bg-stone-950 border border-stone-800 text-[11px] font-mono text-stone-200 tabular-nums">
                                {group.items.length}
                              </span>
                            </div>

                            <div className="flex items-center gap-4 text-[11px] font-mono tabular-nums">
                              <span className="text-stone-400">
                                Turnover:{' '}
                                <strong className="text-stone-200">
                                  रू {groupTurnoverCr.toFixed(2)} Cr
                                </strong>
                              </span>
                              <span
                                className={
                                  groupAvgChange >= 0
                                    ? 'text-emerald-400 font-semibold'
                                    : 'text-rose-400 font-semibold'
                                }
                              >
                                Avg {groupAvgChange >= 0 ? '+' : ''}
                                {groupAvgChange.toFixed(2)}%
                              </span>
                              <span className="text-[10px] text-stone-500 hidden sm:inline">
                                {isCollapsed ? 'Expand' : 'Collapse'}
                              </span>
                            </div>
                          </button>

                          {!isCollapsed && (
                            <div className="overflow-x-auto">
                              <table className="w-full text-left text-xs">
                                <thead className="bg-stone-900/60 text-stone-400 uppercase text-[11px] font-mono tracking-wider border-b border-stone-800">
                                  <tr>
                                    <th className="py-2.5 px-2.5 text-center w-9" title="Pin ticker to Watchlist">
                                      Pin
                                    </th>
                                    <th
                                      className="py-2.5 px-3 cursor-pointer hover:text-white"
                                      onClick={() => handleSort('symbol')}
                                    >
                                      <div className="flex items-center gap-1">
                                        <span>Symbol</span>
                                        <ArrowUpDown className={`w-3 h-3 ${sortField === 'symbol' ? 'text-sky-400' : 'text-stone-500'}`} />
                                      </div>
                                    </th>
                                    <th
                                      className="py-2.5 px-3 cursor-pointer hover:text-white"
                                      onClick={() => handleSort('name')}
                                    >
                                      <div className="flex items-center gap-1">
                                        <span>Security Name</span>
                                        <ArrowUpDown className={`w-3 h-3 ${sortField === 'name' ? 'text-sky-400' : 'text-stone-500'}`} />
                                      </div>
                                    </th>
                                    <th
                                      className="py-2.5 px-3 cursor-pointer hover:text-white"
                                      onClick={() => handleSort('sector')}
                                    >
                                      <div className="flex items-center gap-1">
                                        <span>Sector</span>
                                        <ArrowUpDown className={`w-3 h-3 ${sortField === 'sector' ? 'text-sky-400' : 'text-stone-500'}`} />
                                      </div>
                                    </th>
                                    <th
                                      className="py-2.5 px-3 text-right cursor-pointer hover:text-white"
                                      onClick={() => handleSort('ltp')}
                                    >
                                      <div className="flex items-center justify-end gap-1">
                                        <span>LTP (रू)</span>
                                        <ArrowUpDown className="w-3 h-3" />
                                      </div>
                                    </th>
                                    <th
                                      className="py-2.5 px-3 text-right cursor-pointer hover:text-white"
                                      onClick={() => handleSort('changePercent')}
                                    >
                                      <div className="flex items-center justify-end gap-1">
                                        <span>Change %</span>
                                        <ArrowUpDown className="w-3 h-3" />
                                      </div>
                                    </th>
                                    <th className="py-2.5 px-3 text-right">Day High/Low</th>
                                    <th className="py-2.5 px-3 text-center min-w-[120px]">52-Week Range</th>
                                    <th
                                      className="py-2.5 px-3 text-right cursor-pointer hover:text-white"
                                      onClick={() => handleSort('volume')}
                                    >
                                      <div className="flex items-center justify-end gap-1">
                                        <span>Volume</span>
                                        <ArrowUpDown className="w-3 h-3" />
                                      </div>
                                    </th>
                                    <th
                                      className="py-2.5 px-3 text-right cursor-pointer hover:text-white"
                                      onClick={() => handleSort('turnover')}
                                    >
                                      <div className="flex items-center justify-end gap-1">
                                        <span>Turnover</span>
                                        <ArrowUpDown className="w-3 h-3" />
                                      </div>
                                    </th>
                                    <th className="py-2.5 px-3 text-right">P/E</th>
                                    <th className="py-2.5 px-3 text-right">Broker Flow</th>
                                    <th className="py-2.5 px-3 text-center">Action</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-stone-900">
                                  {group.items.map((stock) => {
                                    const isPos = stock.changePercent >= 0;
                                    const isPanelActive = showBrokerPanel && selectedPanelStock?.symbol === stock.symbol;
                                    const isPinned = watchlistSet.has(stock.symbol);
                                    const range52wPercent = Math.min(
                                      100,
                                      Math.max(
                                        0,
                                        ((stock.ltp - stock.low52w) / (stock.high52w - stock.low52w || 1)) * 100
                                      )
                                    );

                                    const vol = computeStockVolatility(stock, 1);
                                    const isBullishSurge = vol.surgeType === 'BULLISH_SURGE';
                                    const isBearishPlunge = vol.surgeType === 'BEARISH_PLUNGE';
                                    const flowMetric: SymbolFloorsheetFlowMetric | undefined =
                                      symbolFlowMap.get(stock.symbol);
                                    const flowDir = flowMetric?.direction || 'NEUTRAL';

                                    let pulseRowClass = '';
                                    if (isBullishSurge) {
                                      pulseRowClass = 'bg-emerald-950/35 text-emerald-200';
                                    } else if (isBearishPlunge) {
                                      pulseRowClass = 'bg-rose-950/35 text-rose-200';
                                    } else if (isPanelActive) {
                                      pulseRowClass = 'bg-sky-950/35 ring-1 ring-inset ring-sky-500/40';
                                    } else if (sentimentOverlayEnabled && flowDir === 'ACCUMULATION') {
                                      pulseRowClass = 'bg-emerald-950/15 hover:bg-emerald-950/30';
                                    } else if (sentimentOverlayEnabled && flowDir === 'DISTRIBUTION') {
                                      pulseRowClass = 'bg-rose-950/15 hover:bg-rose-950/30';
                                    } else {
                                      pulseRowClass = 'hover:bg-stone-900/60';
                                    }

                                    return (
                                      <tr
                                        key={stock.symbol}
                                        onClick={() => {
                                          setSelectedPanelStock(stock);
                                          setShowBrokerPanel(true);
                                        }}
                                        className={`transition-colors cursor-pointer group ${pulseRowClass}`}
                                      >
                                        <td className="py-2.5 px-2 text-center" onClick={(e) => e.stopPropagation()}>
                                          <button
                                            type="button"
                                            onClick={() => onToggleWatchlist(stock.symbol)}
                                            aria-label={isPinned ? `Unpin ${stock.symbol} from watchlist` : `Pin ${stock.symbol} to watchlist`}
                                            title={isPinned ? 'Remove from Watchlist' : 'Pin to Watchlist'}
                                            className={`p-1 rounded transition-colors cursor-pointer ${
                                              isPinned
                                                ? 'text-amber-400 bg-amber-500/15'
                                                : 'text-stone-500 hover:text-amber-300 hover:bg-stone-800/80'
                                            }`}
                                          >
                                            <Bookmark className={`w-3.5 h-3.5 ${isPinned ? 'fill-amber-400' : ''}`} />
                                          </button>
                                        </td>
                                        <td className="py-2.5 px-3 font-mono font-bold text-white text-sm">
                                          <div className="flex items-center gap-1.5">
                                            <span>{stock.symbol}</span>
                                            {isBullishSurge && (
                                              <span className="inline-flex items-center px-1 py-0.5 rounded text-[9px] font-mono font-bold bg-emerald-500/30 text-emerald-300 border border-emerald-400/50 gap-0.5">
                                                <Zap className="w-2.5 h-2.5" />
                                                <span>+{vol.delta15m}%</span>
                                              </span>
                                            )}
                                            {isBearishPlunge && (
                                              <span className="inline-flex items-center px-1 py-0.5 rounded text-[9px] font-mono font-bold bg-rose-500/30 text-rose-300 border border-rose-400/50 animate-pulse gap-0.5">
                                                <Zap className="w-2.5 h-2.5" />
                                                <span>{vol.delta15m}%</span>
                                              </span>
                                            )}
                                          </div>
                                        </td>
                                        <td className="py-2.5 px-3 text-stone-300 font-medium max-w-[190px] truncate">
                                          {stock.name}
                                        </td>
                                        <td className="py-2.5 px-3 text-stone-400 text-[11px] whitespace-nowrap">
                                          {stock.sector}
                                        </td>
                                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-stone-100 text-sm">
                                          {stock.ltp.toLocaleString('en-US', { minimumFractionDigits: 1 })}
                                        </td>
                                        <td
                                          className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${
                                            isPos ? 'text-emerald-400' : 'text-rose-400'
                                          }`}
                                        >
                                          {isPos ? '+' : ''}
                                          {stock.change.toFixed(1)} ({isPos ? '+' : ''}
                                          {stock.changePercent.toFixed(2)}%)
                                        </td>
                                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-stone-400 text-[11px]">
                                          {stock.high.toFixed(1)} / {stock.low.toFixed(1)}
                                        </td>
                                        <td className="py-2.5 px-3">
                                          <div className="w-full flex items-center gap-1 text-[10px] font-mono tabular-nums text-stone-400">
                                            <span>{stock.low52w}</span>
                                            <div className="flex-1 h-1.5 bg-stone-800 rounded-full relative overflow-hidden">
                                              <div
                                                className="h-full bg-sky-500 rounded-full"
                                                style={{ width: `${range52wPercent}%` }}
                                              />
                                            </div>
                                            <span>{stock.high52w}</span>
                                          </div>
                                        </td>
                                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-stone-300">
                                          {stock.volume.toLocaleString()}
                                        </td>
                                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-stone-200 font-medium whitespace-nowrap">
                                          {stock.turnover >= 10000000
                                            ? `${(stock.turnover / 10000000).toFixed(2)} Cr`
                                            : `${(stock.turnover / 100000).toFixed(1)} L`}
                                        </td>
                                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-stone-400">
                                          {(() => {
                                            const effectivePe = stock.peRatio > 0 ? stock.peRatio : stock.eps > 0 ? stock.ltp / stock.eps : 0;
                                            return effectivePe > 0 ? `${effectivePe.toFixed(1)}x` : 'N/A';
                                          })()}
                                        </td>
                                        <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                                          {!flowMetric || flowMetric.totalTrades === 0 ? (
                                            <span className="text-[10px] text-stone-500">—</span>
                                          ) : flowMetric.brokersMasked ? (
                                            <span className="text-[10px] text-amber-300/90">
                                              {flowMetric.totalTrades} prints
                                            </span>
                                          ) : (
                                            <div className="inline-flex flex-col items-end leading-tight">
                                              <span
                                                className={`text-[11px] font-bold ${
                                                  flowDir === 'ACCUMULATION'
                                                    ? 'text-emerald-400'
                                                    : flowDir === 'DISTRIBUTION'
                                                    ? 'text-rose-400'
                                                    : 'text-stone-300'
                                                }`}
                                              >
                                                {flowDir === 'ACCUMULATION'
                                                  ? 'Accum.'
                                                  : flowDir === 'DISTRIBUTION'
                                                  ? 'Distrib.'
                                                  : 'Balanced'}
                                                {' · '}
                                                {flowMetric.top5NetAmount >= 0 ? '+' : ''}
                                                {(flowMetric.top5NetAmount / 100000).toFixed(1)}L
                                              </span>
                                              <span className="text-[9px] text-stone-400">
                                                {flowDir === 'DISTRIBUTION' && flowMetric.topSellerBrokerNo
                                                  ? `Sell #${flowMetric.topSellerBrokerNo} (${flowMetric.topSellerSharePct.toFixed(0)}%)`
                                                  : flowMetric.topBuyerBrokerNo
                                                  ? `Buy #${flowMetric.topBuyerBrokerNo} (${flowMetric.topBuyerSharePct.toFixed(0)}%)`
                                                  : `${flowMetric.totalTrades} trades`}
                                              </span>
                                            </div>
                                          )}
                                        </td>
                                        <td className="py-2.5 px-3 text-center" onClick={(e) => e.stopPropagation()}>
                                          <div className="flex items-center justify-center gap-1.5">
                                            <button
                                              type="button"
                                              onClick={() => openChartDrawer(stock.symbol)}
                                              className="px-2 py-0.5 text-[11px] rounded bg-sky-500/15 border border-sky-500/35 text-sky-300 hover:bg-sky-500/25 transition-colors font-mono inline-flex items-center gap-1 cursor-pointer"
                                              title={`Open ${stock.symbol} Slide-Over Chart Drawer`}
                                            >
                                              <CandlestickChart className="w-3 h-3" />
                                              <span>Chart</span>
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => onSelectStock(stock)}
                                              className="px-2 py-0.5 text-[11px] rounded bg-stone-800 hover:bg-stone-700 text-stone-200 transition-colors cursor-pointer"
                                            >
                                              Inspect
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => setHistoryModalStock(stock)}
                                              className="px-2 py-0.5 text-[11px] rounded bg-amber-500/15 border border-amber-500/30 text-amber-300 hover:bg-amber-500/25 transition-colors font-mono flex items-center gap-1 cursor-pointer"
                                              title="View Full Historical Charts & Dividends"
                                            >
                                              <History className="w-3 h-3" />
                                              <span>History</span>
                                            </button>
                                          </div>
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      );
                    })
                )}
              </div>

              {/* Right Side-Panel: SINGLE-STOCK FLOOR INSPECTOR (Right-Click Menu Enabled) */}
              {showBrokerPanel && selectedPanelStock && (
                <div
                  className="w-full xl:w-[410px] shrink-0 border border-stone-800 rounded-lg p-4 bg-stone-950/90 shadow-xl space-y-4"
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setInspectorContextMenu({ x: e.clientX, y: e.clientY });
                  }}
                >
                  {/* Clear Inspector Context Header */}
                  <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-stone-800">
                    <div>
                      <div className="text-[10px] font-mono uppercase tracking-wider text-stone-400">
                        Single-Stock Floor Inspector
                      </div>
                      <div className="text-xs font-mono font-bold text-white">
                        {selectedPanelStock.symbol} ·{' '}
                        {panelMode === 'depth_flow'
                          ? 'Order Book & Broker Flow'
                          : panelMode === 'regime'
                          ? '6-State Regime & Markov'
                          : 'Company News & Filings'}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onToggleWatchlist(selectedPanelStock.symbol)}
                        className={`px-2 py-1 rounded text-[11px] font-mono flex items-center gap-1 border transition-colors cursor-pointer ${
                          watchlistSet.has(selectedPanelStock.symbol)
                            ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                            : 'bg-stone-900 hover:bg-stone-800 text-stone-300 border-stone-800'
                        }`}
                        title={watchlistSet.has(selectedPanelStock.symbol) ? 'Remove from Watchlist' : 'Pin to Watchlist'}
                      >
                        <Bookmark className={`w-3 h-3 ${watchlistSet.has(selectedPanelStock.symbol) ? 'fill-amber-400 text-amber-400' : ''}`} />
                        <span>{watchlistSet.has(selectedPanelStock.symbol) ? 'Pinned' : 'Pin'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowBrokerPanel(false)}
                        aria-label="Close floor inspector panel"
                        title="Hide Inspector Panel"
                        className="p-1 rounded bg-stone-900 hover:bg-stone-800 text-stone-400 hover:text-white border border-stone-800 transition-colors cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Mode Selector Toggle (Consolidated: Depth & Flow | Regime | News) */}
                  <div className="flex items-center gap-1 p-1 bg-stone-900 rounded-lg border border-stone-800 text-[11px] font-mono">
                    <button
                      type="button"
                      onClick={() => setPanelMode('depth_flow')}
                      className={`flex-1 py-1.5 px-2 rounded transition-colors text-center whitespace-nowrap shrink-0 cursor-pointer ${
                        panelMode === 'depth_flow'
                          ? 'bg-sky-500 text-black font-bold shadow-sm'
                          : 'text-stone-400 hover:text-stone-200'
                      }`}
                    >
                      Depth &amp; Flow
                    </button>
                    <button
                      type="button"
                      onClick={() => setPanelMode('regime')}
                      className={`flex-1 py-1.5 px-2 rounded transition-colors text-center whitespace-nowrap shrink-0 cursor-pointer ${
                        panelMode === 'regime'
                          ? 'bg-emerald-500 text-black font-bold shadow-sm'
                          : 'text-stone-400 hover:text-stone-200'
                      }`}
                    >
                      Regime
                    </button>
                    <button
                      type="button"
                      onClick={() => setPanelMode('news_feed')}
                      className={`flex-1 py-1.5 px-2 rounded transition-colors text-center whitespace-nowrap shrink-0 cursor-pointer ${
                        panelMode === 'news_feed'
                          ? 'bg-amber-500 text-black font-bold shadow-sm'
                          : 'text-stone-400 hover:text-stone-200'
                      }`}
                    >
                      News
                    </button>
                  </div>

                  {/* Panel Header with Selected Stock Summary */}
                  <div className="border-b border-stone-800 pb-3">
                    <div className="flex items-center justify-between mb-1.5">
                      <div className="flex items-center gap-2">
                        <Building2 className="w-4 h-4 text-sky-400" />
                        <span className="font-mono text-base font-bold text-white">
                          {selectedPanelStock.symbol}
                        </span>
                        <span className="text-[11px] text-stone-400">· {selectedPanelStock.sector}</span>
                      </div>
                      <span
                        className={`text-xs font-mono font-bold px-2 py-0.5 rounded ${
                          stockBrokerActivity.sentiment === 'ACCUMULATION'
                            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                            : stockBrokerActivity.sentiment === 'DISTRIBUTION'
                            ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                            : 'bg-stone-800 text-stone-300'
                        }`}
                      >
                        {stockBrokerActivity.sentiment === 'ACCUMULATION'
                          ? 'NET ACCUMULATION'
                          : stockBrokerActivity.sentiment === 'DISTRIBUTION'
                          ? 'NET DISTRIBUTION'
                          : 'BALANCED FLOW'}
                      </span>
                    </div>

                    <div className="text-xs text-stone-300 truncate mb-2">
                      {selectedPanelStock.name}
                    </div>

                    <div className="relative p-2.5 bg-stone-900/60 rounded-lg border border-stone-800/80 text-xs font-mono space-y-2">
                      <div className="grid grid-cols-2 gap-2 items-start">
                        <div>
                          <span className="text-[10px] text-stone-400 block">LTP / Change</span>
                          <div className="font-bold text-white text-sm tabular-nums flex items-center gap-1 flex-wrap">
                            <span>रू {selectedPanelStock.ltp.toFixed(1)}</span>
                            {selectedPanelStock.changePercent > 0 ? (
                              <ArrowUpRight
                                aria-label="Daily trend up"
                                className="w-3.5 h-3.5 text-emerald-400 shrink-0"
                              />
                            ) : selectedPanelStock.changePercent < 0 ? (
                              <ArrowDownRight
                                aria-label="Daily trend down"
                                className="w-3.5 h-3.5 text-rose-400 shrink-0"
                              />
                            ) : (
                              <Minus
                                aria-label="Daily trend flat"
                                className="w-3.5 h-3.5 text-stone-400 shrink-0"
                              />
                            )}
                            <span
                              className={`text-xs ${
                                selectedPanelStock.changePercent >= 0 ? 'text-emerald-400' : 'text-rose-400'
                              }`}
                            >
                              ({selectedPanelStock.changePercent >= 0 ? '+' : ''}
                              {selectedPanelStock.changePercent.toFixed(2)}%)
                            </span>
                          </div>
                        </div>
                        <div className="text-right">
                          <span className="text-[10px] text-stone-400 font-mono block">Net Turnover</span>
                          <div
                            className={`font-bold text-sm tabular-nums ${
                              stockBrokerActivity.netAmount >= 0 ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {stockBrokerActivity.netAmount >= 0 ? '+' : ''}रू{' '}
                            {(stockBrokerActivity.netAmount / 100000).toFixed(1)} Lakhs
                          </div>
                        </div>
                      </div>

                      <div className="pt-2 border-t border-stone-800/80 flex items-center justify-between gap-2">
                        <span className="text-[10px] text-stone-500">
                          Right-click inspector for quick actions
                        </span>
                        <button
                          type="button"
                          onClick={() => setTradeModalStock(selectedPanelStock)}
                          className="px-2.5 py-1 rounded-md bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-[11px] flex items-center gap-1 shadow-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                          title="Open One-Click Simulated Trade & Broker TMS Portal Prep"
                        >
                          <Zap className="w-3 h-3" />
                          <span>One-Click Trade</span>
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Panel Mode Content */}
                  {panelMode === 'news_feed' ? (
                    <NepseFinancialNewsFeed
                      selectedStock={selectedPanelStock}
                      onSelectStock={(s) => {
                        setSelectedPanelStock(s);
                        onSelectStock(s);
                      }}
                      stocks={stocks}
                    />
                  ) : panelMode === 'regime' ? (
                    <RegimeAnalysisPanel
                      stock={selectedPanelStock}
                      historyBars={
                        regimeHistoryMap[selectedPanelStock.symbol.toUpperCase()] &&
                        regimeHistoryMap[selectedPanelStock.symbol.toUpperCase()].length > 0
                          ? regimeHistoryMap[selectedPanelStock.symbol.toUpperCase()]
                          : history30dMap[selectedPanelStock.symbol.toUpperCase()] || []
                      }
                      flowMetric={symbolFlowMap.get(selectedPanelStock.symbol) || null}
                      brokersMasked={fsBrokersMasked}
                      compact
                      onInspectFullProof={() => {
                        const sym = selectedPanelStock.symbol.toUpperCase();
                        const series =
                          regimeHistoryMap[sym] && regimeHistoryMap[sym].length > 0
                            ? regimeHistoryMap[sym]
                            : history30dMap[sym] || [];
                        setRegimeProofRecord(
                          computeStockRegimeModel(
                            selectedPanelStock,
                            series,
                            symbolFlowMap.get(selectedPanelStock.symbol) || null,
                            fsBrokersMasked
                          )
                        );
                      }}
                    />
                  ) : (
                    <>
                      <div className="pb-2 border-b border-stone-800/80">
                        <NepseOrderBook stock={selectedPanelStock} />
                      </div>
                      {stockBrokerActivity.brokersMaskedIntraday ? (
                        <div className="p-3 bg-stone-900/50 border border-amber-500/30 rounded-lg text-[11px] font-mono text-amber-300 leading-relaxed">
                          NEPSE masks buyer/seller broker IDs during active intraday trading hours. Broker accumulation clusters populate automatically once NEPSE publishes unmasked floorsheet settlements (~15:15 NPT).
                        </div>
                      ) : (
                        <>
                          {/* Top Buying Broker Clusters */}
                          <div>
                            <div className="flex items-center justify-between pb-1.5 mb-2 border-b border-stone-800/80">
                              <span className="text-xs font-semibold text-emerald-400 flex items-center gap-1.5">
                                <TrendingUp className="w-3.5 h-3.5" />
                                <span>Top Buying Broker Clusters</span>
                              </span>
                              <span className="text-[10px] font-mono text-stone-400">
                                {stockBrokerActivity.totalBuyShares.toLocaleString()} shares
                              </span>
                            </div>
                            <div className="space-y-2">
                              {stockBrokerActivity.topBuyers.map((b) => (
                                <div
                                  key={b.brokerNo}
                                  className="p-2 bg-stone-900/40 rounded border border-stone-800/60 text-xs font-mono space-y-1"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-1.5 min-w-0">
                                      <span className="font-bold text-emerald-400">Broker #{b.brokerNo}</span>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          openBrokerClusterDeepDive({
                                            brokerNo: b.brokerNo,
                                            brokerName: b.name,
                                            netTurnoverLakhs: b.amount / 100000,
                                            buyTurnoverLakhs: b.amount / 100000,
                                            topBoughtSymbols: selectedPanelStock ? [selectedPanelStock.symbol] : [],
                                            focusSymbol: selectedPanelStock?.symbol
                                          })
                                        }
                                        className="px-1.5 py-0.5 rounded bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-sky-300 text-[9px] font-semibold inline-flex items-center gap-0.5 whitespace-nowrap shrink-0 cursor-pointer"
                                        title={`Explain Broker #${b.brokerNo} cluster`}
                                      >
                                        <GitBranch className="w-2.5 h-2.5" />
                                        <span>Explain</span>
                                      </button>
                                    </div>
                                    <span className="text-stone-300 tabular-nums shrink-0">
                                      रू {(b.amount / 100000).toFixed(1)} L ({b.shares.toLocaleString()} sh)
                                    </span>
                                  </div>
                                  <div className="flex items-center justify-between text-[11px] text-stone-400 font-sans">
                                    <span className="truncate max-w-[210px]">{b.name}</span>
                                    <span className="font-mono text-emerald-300 font-bold">{b.percent.toFixed(0)}%</span>
                                  </div>
                                  <div className="w-full h-1 bg-stone-800 rounded-full overflow-hidden">
                                    <div
                                      className="h-full bg-emerald-500 rounded-full"
                                      style={{ width: `${b.percent}%` }}
                                    />
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>

                          {/* Top Selling Broker Clusters */}
                          <div>
                            <div className="flex items-center justify-between pb-1.5 mb-2 border-b border-stone-800/80">
                              <span className="text-xs font-semibold text-rose-400 flex items-center gap-1.5">
                                <TrendingDown className="w-3.5 h-3.5" />
                                <span>Top Selling Broker Clusters</span>
                              </span>
                              <span className="text-[10px] font-mono text-stone-400">
                                {stockBrokerActivity.totalSellShares.toLocaleString()} shares
                              </span>
                            </div>
                            <div className="space-y-2">
                              {stockBrokerActivity.topSellers.map((b) => (
                                <div
                                  key={b.brokerNo}
                                  className="p-2 bg-stone-900/40 rounded border border-stone-800/60 text-xs font-mono space-y-1"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-1.5 min-w-0">
                                      <span className="font-bold text-rose-400">Broker #{b.brokerNo}</span>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          openBrokerClusterDeepDive({
                                            brokerNo: b.brokerNo,
                                            brokerName: b.name,
                                            netTurnoverLakhs: -(b.amount / 100000),
                                            sellTurnoverLakhs: b.amount / 100000,
                                            topSoldSymbols: selectedPanelStock ? [selectedPanelStock.symbol] : [],
                                            focusSymbol: selectedPanelStock?.symbol
                                          })
                                        }
                                        className="px-1.5 py-0.5 rounded bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-sky-300 text-[9px] font-semibold inline-flex items-center gap-0.5 whitespace-nowrap shrink-0 cursor-pointer"
                                        title={`Explain Broker #${b.brokerNo} cluster`}
                                      >
                                        <GitBranch className="w-2.5 h-2.5" />
                                        <span>Explain</span>
                                      </button>
                                    </div>
                                    <span className="text-stone-300 tabular-nums shrink-0">
                                      रू {(b.amount / 100000).toFixed(1)} L ({b.shares.toLocaleString()} sh)
                                    </span>
                                  </div>
                                  <div className="flex items-center justify-between text-[11px] text-stone-400 font-sans">
                                    <span className="truncate max-w-[210px]">{b.name}</span>
                                    <span className="font-mono text-rose-300 font-bold">{b.percent.toFixed(0)}%</span>
                                  </div>
                                  <div className="w-full h-1 bg-stone-800 rounded-full overflow-hidden">
                                    <div
                                      className="h-full bg-rose-500 rounded-full"
                                      style={{ width: `${b.percent}%` }}
                                    />
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        </>
                      )}

                      {/* Matched Direct Trades */}
                      {stockBrokerActivity.matchedDirectTrades.length > 0 && (
                        <div>
                          <span className="text-xs font-semibold text-white block mb-1.5">
                            Matched Direct Trade Executions
                          </span>
                          <div className="space-y-1.5 max-h-36 overflow-y-auto no-scrollbar font-mono text-xs">
                            {stockBrokerActivity.matchedDirectTrades.map((t) => (
                              <div
                                key={t.tradeId}
                                className="p-1.5 bg-stone-900/30 rounded border border-stone-800/60 flex items-center justify-between gap-2 text-[11px]"
                              >
                                <span className="text-stone-400">{t.time}</span>
                                <span>
                                  {t.buyerBroker > 0 && t.sellerBroker > 0 ? (
                                    <>
                                      <span className="text-emerald-400 font-bold">#{t.buyerBroker}</span> &rarr;{' '}
                                      <span className="text-rose-400 font-bold">#{t.sellerBroker}</span>
                                    </>
                                  ) : (
                                    <span className="text-amber-300 font-bold">LIVE MATCH</span>
                                  )}
                                </span>
                                <span className="text-stone-200 tabular-nums">
                                  {t.quantity.toLocaleString()} @ {t.rate.toFixed(1)}
                                </span>
                                {t.buyerBroker > 0 && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      openFloorAlertDeepDive({
                                        type: t.buyerBroker === t.sellerBroker ? 'CROSS_TRADE' : 'BUY_BLOCK',
                                        brokerNo: t.buyerBroker,
                                        counterBrokerNo: t.sellerBroker,
                                        symbol: selectedPanelStock?.symbol || t.symbol,
                                        quantity: t.quantity,
                                        rate: t.rate,
                                        amountLakhs: Math.round(((t.amount || t.quantity * t.rate) / 100000) * 10) / 10,
                                        time: t.time
                                      })
                                    }
                                    className="text-[10px] text-sky-300 hover:text-sky-200 underline cursor-pointer shrink-0"
                                  >
                                    Explain
                                  </button>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                    </>
                  )}

                  {/* Action Buttons */}
                  <div className="pt-2 border-t border-stone-800/80 grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      onClick={() => onSelectStock(selectedPanelStock)}
                      className="py-1.5 px-2 rounded bg-sky-500 hover:bg-sky-400 text-black font-semibold text-xs transition-colors shadow-sm cursor-pointer"
                    >
                      Inspect
                    </button>
                    <button
                      type="button"
                      onClick={() => openChartDrawer(selectedPanelStock.symbol)}
                      className="py-1.5 px-2 rounded bg-stone-900 hover:bg-stone-800 text-sky-300 border border-sky-500/30 text-xs transition-colors flex items-center justify-center gap-1 font-mono cursor-pointer"
                      title={`Open Technical Chart for ${selectedPanelStock.symbol}`}
                    >
                      <CandlestickChart className="w-3.5 h-3.5" />
                      <span>Chart</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setHistoryModalStock(selectedPanelStock)}
                      className="py-1.5 px-2 rounded bg-stone-900 hover:bg-stone-800 text-stone-200 border border-stone-700 text-xs transition-colors flex items-center justify-center gap-1 font-mono cursor-pointer"
                    >
                      <History className="w-3.5 h-3.5 text-amber-400" />
                      <span>History</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* BROKERS SUB-TAB: LIVE FLOOR SHEET */}
        {activeSection === 'brokers' && brokerSubTab === 'floorsheet' && (
          <div className="space-y-4">
            {/* Filter controls */}
            <div className="flex flex-wrap items-center justify-between gap-3 p-3 bg-stone-950 border border-stone-800 rounded-lg">
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <div className="flex items-center gap-1.5">
                  <span className="text-stone-400">Filter Symbol:</span>
                  <input
                    type="text"
                    placeholder="e.g. NABIL, UPPER"
                    value={fsSymbolFilter}
                    onChange={(e) => setFsSymbolFilter(e.target.value)}
                    className="px-2.5 py-1 bg-stone-900 border border-stone-700 rounded text-white text-xs w-36 uppercase focus:outline-none focus:border-sky-500 font-mono"
                  />
                </div>

                <div className="flex items-center gap-1.5">
                  <span className="text-stone-400">Filter Broker:</span>
                  <select
                    value={fsBrokerFilter}
                    onChange={(e) => setFsBrokerFilter(e.target.value)}
                    className="px-2.5 py-1 bg-stone-900 border border-stone-700 rounded text-white text-xs focus:outline-none focus:border-sky-500 max-w-[260px]"
                  >
                    <option value="ALL">All Brokers ({sortedBrokersList.length})</option>
                    {sortedBrokersList.map((b) => (
                      <option key={b.brokerNo} value={b.brokerNo}>
                        #{b.brokerNo} - {b.name}
                      </option>
                    ))}
                  </select>
                </div>

                {floorsheetDates.length > 0 && (
                  <div className="flex items-center gap-1.5">
                    <span className="text-stone-400">Session:</span>
                    <select
                      value={floorsheetDate}
                      onChange={(e) => void loadFloorsheet({ date: e.target.value, all: true })}
                      className="px-2.5 py-1 bg-stone-900 border border-stone-700 rounded text-sky-300 text-xs focus:outline-none focus:border-sky-500 font-mono"
                    >
                      {floorsheetDates.map((d) => (
                        <option key={d} value={d}>{d}</option>
                      ))}
                    </select>
                  </div>
                )}

                {(fsSymbolFilter.trim() !== '' || fsBrokerFilter !== 'ALL') && (
                  <button
                    type="button"
                    onClick={() => {
                      setFsSymbolFilter('');
                      setFsBrokerFilter('ALL');
                    }}
                    className="px-2.5 py-1 rounded bg-stone-900 border border-stone-700 hover:border-stone-500 text-stone-300 hover:text-white text-xs font-mono flex items-center gap-1 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                    <span>Clear Filters</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2 flex-wrap text-xs text-stone-400 font-mono">
                <button
                  type="button"
                  onClick={() => setFsLiveAuto((v) => !v)}
                  className={`px-2.5 py-1 rounded border text-[11px] font-bold transition-colors flex items-center gap-1.5 cursor-pointer ${
                    fsLiveAuto
                      ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                      : 'bg-stone-900 border-stone-700 text-stone-300 hover:text-white'
                  }`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${fsLiveAuto ? 'bg-emerald-400 animate-pulse' : 'bg-stone-500'}`} />
                  <span>{fsLiveAuto ? 'Live Tape ON (2s)' : 'Live Tape OFF'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void loadFloorsheet({ date: floorsheetDate || undefined, all: true, live: true })}
                  className="px-2.5 py-1 rounded bg-stone-900 border border-stone-700 hover:border-sky-500/60 text-sky-300 text-[11px] font-bold transition-colors flex items-center gap-1 cursor-pointer"
                >
                  <RotateCw className="w-3 h-3" />
                  <span>Pull Latest</span>
                </button>
                <select
                  aria-label="Rows per page"
                  value={fsPageSize}
                  onChange={(e) => setFsPageSize(Number(e.target.value))}
                  className="px-2 py-1 bg-stone-900 border border-stone-700 rounded text-stone-300 text-[11px] focus:outline-none focus:border-sky-500 font-mono cursor-pointer"
                >
                  <option value={100}>100 / page</option>
                  <option value={250}>250 / page</option>
                  <option value={500}>500 / page</option>
                  <option value={1000}>1,000 / page</option>
                </select>
                <span className="tabular-nums">
                  Page {fsPage + 1}/{Math.max(1, Math.ceil(filteredTrades.length / fsPageSize))} ·{' '}
                  {filteredTrades.length.toLocaleString()} /{' '}
                  {Math.max(floorsheetTrades.length, fsSessionTotal || 0).toLocaleString()} trades ({floorsheetDate || 'Active Session'})
                </span>
              </div>
            </div>

            {fsBrokersMasked && (
              <div className="px-3.5 py-2 rounded-lg bg-amber-950/30 border border-amber-500/30 text-amber-300 text-xs font-mono">
                Intraday live prints stream with NEPSE masked clearing counterparties until official post-close settlement reconciliation (~15:15 NPT).
              </div>
            )}

            {/* Multi-Day Floorsheet, Broker Streak & Order Book Intelligence Panel */}
            <FloorsheetExplanationPanel
              date={floorsheetDate}
              symbolFilter={fsSymbolFilter}
              brokerFilter={fsBrokerFilter}
              onFilterSymbol={(sym) => setFsSymbolFilter(sym)}
              onFilterBroker={(bNo) => setFsBrokerFilter(String(bNo))}
            />

            {/* Floorsheet Ledger Table */}
            <div className="border border-stone-800 rounded-lg overflow-hidden bg-stone-950/80 shadow-md">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-stone-900/80 text-stone-400 uppercase text-[11px] font-mono tracking-wider border-b border-stone-800">
                    <tr>
                      <th className="py-2.5 px-3">Trade ID</th>
                      <th className="py-2.5 px-3">Time (NPT)</th>
                      <th className="py-2.5 px-3">Symbol</th>
                      <th className="py-2.5 px-3 text-right">Buyer Broker</th>
                      <th className="py-2.5 px-3 text-right">Seller Broker</th>
                      <th className="py-2.5 px-3 text-right">Quantity</th>
                      <th className="py-2.5 px-3 text-right">Rate (रू)</th>
                      <th className="py-2.5 px-3 text-right">Total Amount (रू)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-900 font-mono tabular-nums">
                    {filteredTrades
                      .slice(fsPage * fsPageSize, (fsPage + 1) * fsPageSize)
                      .map((t) => {
                        const buyer = mergedBrokersMap[t.buyerBroker];
                        const seller = mergedBrokersMap[t.sellerBroker];
                        return (
                          <tr key={t.tradeId} className="hover:bg-stone-900/50 transition-colors">
                            <td className="py-2 px-3 text-stone-400 text-[11px]">#{t.tradeId}</td>
                            <td className="py-2 px-3 text-stone-400">{t.time}</td>
                            <td className="py-2 px-3 font-bold text-white font-sans">
                              <button
                                type="button"
                                onClick={() => setFsSymbolFilter(t.symbol)}
                                title={`Filter & analyze ${t.symbol}`}
                                className="hover:text-sky-300 hover:underline cursor-pointer"
                              >
                                {t.symbol}
                              </button>
                            </td>
                            <td className="py-2 px-3 text-right">
                              {t.buyerBroker > 0 ? (
                                <button
                                  type="button"
                                  onClick={() => setFsBrokerFilter(String(t.buyerBroker))}
                                  title={buyer ? `Filter by #${t.buyerBroker} - ${buyer.name}` : `Filter by Broker #${t.buyerBroker}`}
                                  className="hover:underline cursor-pointer"
                                >
                                  <span className="text-emerald-400 font-bold">#{t.buyerBroker}</span>{' '}
                                  <span className="text-stone-400 text-[11px] font-sans">
                                    ({buyer ? buyer.name.split(' ')[0] : 'Broker'})
                                  </span>
                                </button>
                              ) : (
                                <span className="px-1.5 py-0.5 rounded bg-amber-500/10 border border-amber-500/30 text-amber-300 text-[10px] font-bold">
                                  LIVE MATCH
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-3 text-right">
                              {t.sellerBroker > 0 ? (
                                <button
                                  type="button"
                                  onClick={() => setFsBrokerFilter(String(t.sellerBroker))}
                                  title={seller ? `Filter by #${t.sellerBroker} - ${seller.name}` : `Filter by Broker #${t.sellerBroker}`}
                                  className="hover:underline cursor-pointer"
                                >
                                  <span className="text-rose-400 font-bold">#{t.sellerBroker}</span>{' '}
                                  <span className="text-stone-400 text-[11px] font-sans">
                                    ({seller ? seller.name.split(' ')[0] : 'Broker'})
                                  </span>
                                </button>
                              ) : (
                                <span className="px-1.5 py-0.5 rounded bg-amber-500/10 border border-amber-500/30 text-amber-300 text-[10px] font-bold">
                                  LIVE MATCH
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-3 text-right text-stone-200">
                              {t.quantity.toLocaleString()}
                            </td>
                            <td className="py-2 px-3 text-right text-stone-100 font-semibold">
                              {t.rate.toFixed(1)}
                            </td>
                            <td className="py-2 px-3 text-right text-sky-300 font-bold">
                              <div className="inline-flex items-center justify-end gap-2">
                                <span>रू {t.amount.toLocaleString()}</span>
                                {t.buyerBroker > 0 && t.buyerBroker === t.sellerBroker && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      openFloorAlertDeepDive({
                                        type: 'CROSS_TRADE',
                                        brokerNo: t.buyerBroker,
                                        brokerName: buyer?.name,
                                        counterBrokerNo: t.sellerBroker,
                                        counterBrokerName: seller?.name,
                                        symbol: t.symbol,
                                        quantity: t.quantity,
                                        rate: t.rate,
                                        amountLakhs: Math.round((t.amount / 100000) * 10) / 10,
                                        time: t.time
                                      })
                                    }
                                    className="px-1.5 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 text-[10px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                                    title="Explain this same-broker cross-match"
                                  >
                                    Cross?
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
              {filteredTrades.length > fsPageSize && (
                <div className="px-4 py-2.5 bg-stone-900/70 border-t border-stone-800 flex items-center justify-between text-xs font-mono tabular-nums">
                  <button
                    type="button"
                    disabled={fsPage === 0}
                    onClick={() => setFsPage((p) => Math.max(0, p - 1))}
                    className="px-3 py-1 rounded bg-stone-900 border border-stone-700 text-stone-200 disabled:opacity-40 hover:border-sky-500 cursor-pointer"
                  >
                    Previous {fsPageSize}
                  </button>
                  <span className="text-stone-400">
                    Showing {(fsPage * fsPageSize + 1).toLocaleString()}–{Math.min((fsPage + 1) * fsPageSize, filteredTrades.length).toLocaleString()} of {filteredTrades.length.toLocaleString()}
                  </span>
                  <button
                    type="button"
                    disabled={(fsPage + 1) * fsPageSize >= filteredTrades.length}
                    onClick={() => setFsPage((p) => p + 1)}
                    className="px-3 py-1 rounded bg-stone-900 border border-stone-700 text-stone-200 disabled:opacity-40 hover:border-sky-500 cursor-pointer"
                  >
                    Next {fsPageSize}
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* BROKERS SUB-TAB: BROKER MONEY FLOW ANALYTICS */}
        {activeSection === 'brokers' && brokerSubTab === 'broker_flow' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Net Accumulators */}
              <div className="border border-stone-800 rounded-lg p-4 bg-stone-950/80">
                <div className="flex items-center justify-between pb-3 border-b border-stone-800 mb-3">
                  <div className="flex items-center gap-2">
                    <TrendingUp className="w-4 h-4 text-emerald-400" />
                    <h3 className="font-semibold text-white text-sm">Top Net Accumulators (Buyers)</h3>
                  </div>
                  <span className="text-xs text-stone-400 font-mono">By Net Buy Volume</span>
                </div>
                <div className="space-y-3">
                  {brokerAnalytics
                    .filter((b) => b.netTurnover > 0)
                    .slice(0, 6)
                    .map((b) => (
                      <div
                        key={b.brokerNo}
                        className="p-3 bg-stone-900/60 border border-stone-800/80 rounded-md flex items-center justify-between"
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-emerald-400 text-sm">
                              #{b.brokerNo}
                            </span>
                            <span className="font-medium text-stone-200 text-xs">{b.name}</span>
                          </div>
                          <div className="text-[11px] text-stone-400 mt-1 flex items-center gap-2">
                            <span>Top Accumulations:</span>
                            <span className="font-mono text-stone-300">
                              {b.topBoughtSymbols.join(', ') || 'N/A'}
                            </span>
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="font-mono tabular-nums text-emerald-400 font-bold text-sm">
                            +रू {(b.netTurnover / 100000).toFixed(1)} L
                          </div>
                          <div className="text-[10px] text-stone-400 font-mono">
                            Total: रू {(b.totalTurnover / 100000).toFixed(1)} L
                          </div>
                        </div>
                      </div>
                    ))}
                </div>
              </div>

              {/* Net Distributors */}
              <div className="border border-stone-800 rounded-lg p-4 bg-stone-950/80">
                <div className="flex items-center justify-between pb-3 border-b border-stone-800 mb-3">
                  <div className="flex items-center gap-2">
                    <TrendingDown className="w-4 h-4 text-rose-400" />
                    <h3 className="font-semibold text-white text-sm">Top Net Distributors (Sellers)</h3>
                  </div>
                  <span className="text-xs text-stone-400 font-mono">By Net Sell Volume</span>
                </div>
                <div className="space-y-3">
                  {brokerAnalytics
                    .filter((b) => b.netTurnover < 0)
                    .slice(0, 6)
                    .map((b) => (
                      <div
                        key={b.brokerNo}
                        className="p-3 bg-stone-900/60 border border-stone-800/80 rounded-md flex items-center justify-between"
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-rose-400 text-sm">
                              #{b.brokerNo}
                            </span>
                            <span className="font-medium text-stone-200 text-xs">{b.name}</span>
                          </div>
                          <div className="text-[11px] text-stone-400 mt-1 flex items-center gap-2">
                            <span>Top Sold:</span>
                            <span className="font-mono text-stone-300">
                              {b.topSoldSymbols.join(', ') || 'N/A'}
                            </span>
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="font-mono tabular-nums text-rose-400 font-bold text-sm">
                            -रू {(Math.abs(b.netTurnover) / 100000).toFixed(1)} L
                          </div>
                          <div className="text-[10px] text-stone-400 font-mono">
                            Total: रू {(b.totalTurnover / 100000).toFixed(1)} L
                          </div>
                        </div>
                      </div>
                    ))}
                </div>
              </div>
            </div>

            {/* Complete Broker Market Share Table */}
            <div className="border border-stone-800 rounded-lg overflow-hidden bg-stone-950/80 shadow-md">
              <div className="px-4 py-3 border-b border-stone-800 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-white">
                  Active Broker Desks Turnover Leaderboard
                </h3>
                <span className="text-xs text-stone-400 font-mono">
                  Market Dominance Breakdown
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs font-mono">
                  <thead className="bg-stone-900/80 text-stone-400 uppercase text-[11px] border-b border-stone-800">
                    <tr>
                      <th className="py-2.5 px-3">Broker #</th>
                      <th className="py-2.5 px-3 font-sans">Broker Desk Name</th>
                      <th className="py-2.5 px-3 text-right">Trades Count</th>
                      <th className="py-2.5 px-3 text-right">Buy Turnover (रू)</th>
                      <th className="py-2.5 px-3 text-right">Sell Turnover (रू)</th>
                      <th className="py-2.5 px-3 text-right">Total Volume (रू)</th>
                      <th className="py-2.5 px-3 text-right">Net Stance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-900">
                    {brokerAnalytics.map((b) => (
                      <tr key={b.brokerNo} className="hover:bg-stone-900/50">
                        <td className="py-2.5 px-3 font-bold text-sky-400">#{b.brokerNo}</td>
                        <td className="py-2.5 px-3 font-sans font-medium text-stone-200">
                          {b.name}
                        </td>
                        <td className="py-2.5 px-3 text-right text-stone-400">{b.tradeCount}</td>
                        <td className="py-2.5 px-3 text-right text-emerald-400">
                          रू {(b.buyTurnover / 100000).toFixed(1)} L
                        </td>
                        <td className="py-2.5 px-3 text-right text-rose-400">
                          रू {(b.sellTurnover / 100000).toFixed(1)} L
                        </td>
                        <td className="py-2.5 px-3 text-right text-white font-semibold">
                          रू {(b.totalTurnover / 100000).toFixed(1)} L
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-bold ${
                            b.netTurnover >= 0 ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {b.netTurnover >= 0 ? 'NET BUYER' : 'NET SELLER'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* NEWS SECTION: IN-APP FINANCIAL NEWSROOM */}
        {activeSection === 'news' && (
          <NepseNewsWorkspace
            stocks={stocks}
            onInspectTicker={(sym) => {
              const found = stocks.find((s) => s.symbol === sym);
              if (found) handleInspectDrawer(found);
            }}
            onOpenChart={openChartDrawer}
          />
        )}

        {/* AI VIDEO NEWS BROADCAST WATCH PORTAL */}
        {activeSection === 'video_news' && (
          <div className="max-w-[1600px] mx-auto px-4 py-5 font-sans">
            <BroadcastWatchPortal
              stocks={stocks}
              onInspectTicker={(sym) => {
                const found = stocks.find((s) => s.symbol === sym);
                if (found) handleInspectDrawer(found);
              }}
              onOpenChart={openChartDrawer}
            />
          </div>
        )}

        {/* INSTITUTIONAL STRATEGY DESK */}
        {activeSection === 'strategy_lab' && (
          <StrategyLabWorkspace
            stocks={stocks}
            watchlistSymbols={watchlistSymbols}
            initialSymbol={chartTargetSymbol || selectedPanelStock?.symbol || null}
            onInspectTicker={(sym) => {
              const found = stocks.find((s) => s.symbol === sym);
              if (found) handleInspectDrawer(found);
            }}
            onOpenChart={openChartDrawer}
            onSendBasketToRiskOs={onSendBasketToRiskOs}
          />
        )}

        {/* NEPSE MARKET PULSE & GUIDED DEEP-DIVES SECTION */}
        {activeSection === 'intelligence' && (
          <IntelligenceCoreWorkspace
            stocks={stocks}
            watchlistSymbols={watchlistSymbols}
            onInspectTicker={(sym) => {
              const found = stocks.find((s) => s.symbol === sym);
              if (found) handleInspectDrawer(found);
            }}
            onOpenChart={openChartDrawer}
            onOpenBroker={(brokerNo) => {
              setBrokerSubTab('floorsheet');
              setFsSymbolFilter('');
              setFsBrokerFilter(String(brokerNo));
              onSelectSection('brokers');
            }}
            onOpenRiskOs={() => onSelectSection('risk_os')}
          />
        )}
      </div>

      {/* Stock History & Corporate Actions Modal */}
      {historyModalStock && (
        <NepseStockHistoryModal
          stock={historyModalStock}
          onClose={() => setHistoryModalStock(null)}
        />
      )}

      {/* Mathematical Regime Proof Modal from Floor Inspector */}
      <RegimeProofModal
        record={regimeProofRecord}
        onClose={() => setRegimeProofRecord(null)}
        onInspectStock={
          regimeProofRecord
            ? () => {
                const orig = stocks.find((s) => s.symbol === regimeProofRecord.symbol);
                if (orig) onSelectStock(orig);
                setRegimeProofRecord(null);
              }
            : undefined
        }
      />

      {/* Simulated One-Click Trade & Broker TMS Prep Modal */}
      {tradeModalStock && (
        <OneClickTradeModal
          isOpen={Boolean(tradeModalStock)}
          onClose={() => setTradeModalStock(null)}
          stock={tradeModalStock}
          brokersMap={mergedBrokersMap}
        />
      )}

      {/* Side Floor Inspector Right-Click Context Menu */}
      {selectedPanelStock && (
        <StockContextMenu
          position={inspectorContextMenu}
          symbol={selectedPanelStock.symbol}
          isWatched={watchlistSet.has(selectedPanelStock.symbol)}
          onClose={() => setInspectorContextMenu(null)}
          onOneClickTrade={() => setTradeModalStock(selectedPanelStock)}
          onViewReport={(sym) => {
            if (onViewReport) {
              onViewReport(sym);
            } else {
              onSelectStock(selectedPanelStock);
            }
          }}
          onToggleWatchlist={onToggleWatchlist}
          onOpenTechnicalChart={openChartDrawer}
        />
      )}
    </div>
  );
};
