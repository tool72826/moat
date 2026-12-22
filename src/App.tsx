import React, { useState, useRef, useEffect, useMemo } from 'react';
import { TopMarketBar, AppNavSection } from './components/xr/TopMarketBar';
import { StockDetailDrawer } from './components/xr/StockDetailDrawer';
import ReportTemplate from './ReportTemplate';
import { NepseStock, MarketSummary } from './data/nepseData';
import { useMarketSnapshot } from './services/marketDataService';
import { Loader2, RefreshCw, Bell, Maximize2, Minimize2, PanelRightClose, ChevronLeft, Settings as SettingsIcon, Volume2, VolumeX, X } from 'lucide-react';
import { spatialAudio } from './utils/spatialAudio';
import { normalizeAndClassifyStock, partitionStocksByAssetClass } from './utils/securityClassifier';
import { NepseTerminalView } from './components/terminal/NepseTerminalView';
import { MarketChartDrawer } from './components/terminal/MarketChartDrawer';
import { RiskOsWorkspace } from './components/riskos/RiskOsWorkspace';
import { MarketAlertsModal } from './components/xr/MarketAlertsModal';
import { DeepDiveProvider } from './context/DeepDiveContext';
import { useEscapeToClose } from './hooks/useOverlayDismiss';
import { saveCustomPortfolioLocal } from './services/intelligenceCoreService';
import type { IntelligencePortfolioInput } from './types/intelligenceCore';
import {
  ReportData,
  DocumentFinding,
  DeepInsight,
  synthesizeReportForStock,
  synthesizeReportForSymbol
} from './services/reportSynthesisService';
import { auth, syncWatchlistToCloud } from './lib/firebase';

export type { ReportData, DocumentFinding, DeepInsight };

export default function App() {
  // Centralized NEPSE Market Snapshot Service State
  const {
    stocks: activeSnapshotStocks,
    marketSummary: activeMarketSummary,
    asOfDate,
    macroRegulatory,
    syncNow,
    syncStatus,
    isLoading,
    errorMessage,
  } = useMarketSnapshot();

  const [stocks, setStocks] = useState<NepseStock[]>(activeSnapshotStocks);
  const [marketSummary, setMarketSummary] = useState<MarketSummary>(activeMarketSummary);
  const [selectedStock, setSelectedStock] = useState<NepseStock | null>(null);
  const [tickerQuery, setTickerQuery] = useState('');

  // Normalize & partition stocks into Equities, Mutual Funds, and Debentures whenever snapshot updates
  useEffect(() => {
    setStocks(activeSnapshotStocks.map((s) => normalizeAndClassifyStock(s)));
    setMarketSummary(activeMarketSummary);
  }, [activeSnapshotStocks, activeMarketSummary]);

  const partitionedAssets = useMemo(() => partitionStocksByAssetClass(stocks), [stocks]);

  // Viewport Fullscreen & Header Navigation Section
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [activeSection, setActiveSection] = useState<AppNavSection>('home');
  const [chartTargetSymbol, setChartTargetSymbol] = useState<string | null>(null);
  const [chartDrawerOpen, setChartDrawerOpen] = useState(false);
  const [customPortfolioSeed, setCustomPortfolioSeed] = useState<{ portfolio: IntelligencePortfolioInput; ts: number } | null>(null);
  const [brokerJumpRequest, setBrokerJumpRequest] = useState<{
    symbol?: string;
    brokerNo?: number;
    ts: number;
  } | null>(null);
  const [marketAlertsOpen, setMarketAlertsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [audioEnabled, setAudioEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('nepse_audio_enabled_v1');
      const val = saved === null ? true : saved === 'true';
      spatialAudio.enabled = val;
      return val;
    } catch {
      return true;
    }
  });

  useEffect(() => {
    spatialAudio.enabled = audioEnabled;
    try {
      localStorage.setItem('nepse_audio_enabled_v1', String(audioEnabled));
    } catch {
      // ignore storage errors
    }
  }, [audioEnabled]);

  useEscapeToClose(settingsOpen, () => setSettingsOpen(false));

  const handleOpenBrokerFlow = (symbol?: string) => {
    const clean = symbol?.trim().toUpperCase();
    setBrokerJumpRequest({ symbol: clean || undefined, ts: Date.now() });
    setSelectedStock(null);
    setActiveSection('brokers');
  };

  const handleOpenBrokerByNo = (brokerNo: number) => {
    setBrokerJumpRequest({ brokerNo, ts: Date.now() });
    setSelectedStock(null);
    setActiveSection('brokers');
  };

  const handleOpenTechnicalChart = (symbol: string) => {
    const clean = symbol.trim().toUpperCase();
    setChartTargetSymbol(clean);
    setActiveTicker(clean);
    setSelectedStock(null);
    setChartDrawerOpen(true);
  };

  const handleSendBasketToRiskOs = (portfolio: IntelligencePortfolioInput) => {
    saveCustomPortfolioLocal(portfolio);
    setCustomPortfolioSeed({ portfolio, ts: Date.now() });
    setSelectedStock(null);
    setChartDrawerOpen(false);
    setActiveSection('risk_os');
  };

  // Hideable & Auto-Tucking Floating Quick Actions Aside
  const [userAsideHidden, setUserAsideHidden] = useState<boolean>(() => {
    try {
      return localStorage.getItem('nepse_aside_hidden_v1') === 'true';
    } catch {
      return false;
    }
  });
  const [asideOverrideOpen, setAsideOverrideOpen] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem('nepse_aside_hidden_v1', String(userAsideHidden));
    } catch {
      // ignore storage errors
    }
  }, [userAsideHidden]);

  const hasBlockingOverlay = Boolean(selectedStock || chartDrawerOpen || marketAlertsOpen || settingsOpen);

  useEffect(() => {
    // Auto-tuck whenever a drawer or modal opens so quick actions never cover drawer controls
    if (hasBlockingOverlay) {
      setAsideOverrideOpen(false);
    }
  }, [hasBlockingOverlay, selectedStock]);

  const isAsideTucked = !asideOverrideOpen && (userAsideHidden || hasBlockingOverlay);

  const viewportContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isFullscreen && !document.fullscreenElement) {
        setIsFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isFullscreen]);

  const toggleFullscreen = async () => {
    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch {
        // ignore native fullscreen exit failure
      }
      setIsFullscreen(false);
      return;
    }

    if (isFullscreen) {
      setIsFullscreen(false);
      return;
    }

    const target = viewportContainerRef.current || document.documentElement;
    if (target?.requestFullscreen) {
      try {
        await target.requestFullscreen();
        setIsFullscreen(true);
        return;
      } catch {
        // iFrame/sandbox may block native Fullscreen API; fall back cleanly to maximized theater mode
      }
    }
    setIsFullscreen(true);
  };

  const marketAlertCount = useMemo(() => {
    const surgeCount = stocks.filter((s) => Math.abs(s.changePercent) >= 2.5).length;
    const noticeCount =
      (macroRegulatory?.exchangeNotices?.length || 0) +
      (macroRegulatory?.disclosures?.length || 0) +
      (macroRegulatory?.nrbDocuments?.length || 0);
    return surgeCount + Math.min(8, noticeCount);
  }, [stocks, macroRegulatory]);

  const lastUpdatedLabel = useMemo(() => {
    const ts = syncStatus.lastLiveTickAt || syncStatus.lastSyncedAt;
    if (!ts) return null;
    const parsed = new Date(ts);
    if (Number.isNaN(parsed.getTime())) return null;
    return parsed.toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit' });
  }, [syncStatus.lastLiveTickAt, syncStatus.lastSyncedAt]);

  // Persisted Selected Tickers Watchlist
  const [watchlistSymbols, setWatchlistSymbols] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('nepse_stonk_watchlist_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parsed.filter((s): s is string => typeof s === 'string' && s.trim().length > 0);
        }
      }
    } catch {
      // ignore localStorage read errors
    }
    return ['NABIL', 'UPPER', 'SHIVM', 'CHCL'];
  });

  useEffect(() => {
    try {
      localStorage.setItem('nepse_stonk_watchlist_v1', JSON.stringify(watchlistSymbols));
    } catch {
      // ignore localStorage write errors
    }
    if (auth.currentUser?.emailVerified) {
      void syncWatchlistToCloud(watchlistSymbols);
    }
  }, [watchlistSymbols]);

  const toggleWatchlist = (symbol: string) => {
    const sym = symbol.trim().toUpperCase();
    if (!sym) return;
    setWatchlistSymbols((prev) =>
      prev.includes(sym) ? prev.filter((item) => item !== sym) : [sym, ...prev]
    );
  };

  const clearWatchlist = () => {
    setWatchlistSymbols([]);
  };

  // Active Equity Report State
  const [activeTicker, setActiveTicker] = useState('NABIL');
  const [reportData, setReportData] = useState<ReportData | null>(null);

  // Keep selectedStock updated when synchronized snapshot updates
  useEffect(() => {
    setSelectedStock((prev) => {
      if (!prev) return null;
      const latest = stocks.find((s) => s.symbol === prev.symbol);
      return latest || prev;
    });
  }, [stocks]);

  const handleViewReport = (symbol: string) => {
    const sym = symbol.trim().toUpperCase();
    setActiveTicker(sym);
    const matched = stocks.find((s) => s.symbol === sym);
    if (matched) {
      setSelectedStock(matched);
      setReportData(synthesizeReportForStock(matched, asOfDate));
    } else {
      const syn = synthesizeReportForSymbol(sym, asOfDate, stocks);
      if (syn.stock) setSelectedStock(syn.stock);
      setReportData(syn.report);
    }
    setActiveSection('report');
  };

  const handleSearchSelect = (symbol: string) => {
    const found = stocks.find((s) => s.symbol.toUpperCase() === symbol.toUpperCase());
    if (found) {
      setActiveTicker(found.symbol);
      setChartTargetSymbol(found.symbol);
      spatialAudio.playSelect(found.changePercent >= 0);
      if (activeSection === 'brokers') {
        setBrokerJumpRequest({ symbol: found.symbol, ts: Date.now() });
      } else {
        setSelectedStock(found);
      }
    } else {
      handleViewReport(symbol);
    }
  };

  if (activeSection === 'report') {
    const targetTicker = activeTicker || (selectedStock ? selectedStock.symbol : stocks[0]?.symbol || 'NABIL');
    const matched = stocks.find((s) => s.symbol === targetTicker);
    const currentReport =
      reportData ||
      (matched
        ? synthesizeReportForStock(matched, asOfDate)
        : synthesizeReportForSymbol(targetTicker, asOfDate, stocks).report);
    return (
      <div className="w-full h-screen bg-[#F6F4F0] flex flex-col overflow-hidden">
        <ReportTemplate
          data={currentReport}
          ticker={targetTicker}
          onClose={() => setActiveSection('home')}
          durationSecs={0}
          toolRuns={0}
          tokenCount={0}
          documentCount={currentReport.findings?.length || 3}
          availableStocks={stocks}
          onSelectTicker={(newTicker) => {
            handleViewReport(newTicker);
          }}
        />
      </div>
    );
  }

  return (
    <DeepDiveProvider
      onInspectTicker={(sym) => {
        const clean = sym.trim().toUpperCase();
        const found = stocks.find((s) => s.symbol === clean);
        if (found) {
          setSelectedStock(found);
          setActiveTicker(found.symbol);
          setChartTargetSymbol(found.symbol);
          spatialAudio.playSelect(true);
        }
      }}
      onOpenChart={handleOpenTechnicalChart}
      onOpenBroker={handleOpenBrokerByNo}
      onOpenRiskOs={() => setActiveSection('risk_os')}
    >
    <div className="relative w-full h-screen bg-stone-950 text-stone-100 overflow-hidden font-sans select-none flex flex-col">
      {/* 1. Top Market Status and Section Navigation Bar */}
      <TopMarketBar
        marketSummary={marketSummary}
        tickerQuery={tickerQuery}
        setTickerQuery={setTickerQuery}
        onSearchSelect={handleSearchSelect}
        stocks={stocks}
        activeSection={activeSection}
        onSelectSection={(section) => setActiveSection(section)}
        hasReport={!!reportData}
        macroRegulatory={macroRegulatory}
        onSyncData={syncNow}
        isSyncing={isLoading}
        syncStatus={syncStatus}
        settingsOpen={settingsOpen}
        onToggleSettings={() => setSettingsOpen((prev) => !prev)}
      />

      {/* 2. Main Interactive Viewport */}
      <div
        ref={viewportContainerRef}
        className={
          isFullscreen
            ? 'fixed inset-0 z-40 bg-stone-950 overflow-hidden'
            : 'relative flex-1 min-h-0 w-full overflow-hidden'
        }
      >
        {stocks.length === 0 && (
          <div className="absolute inset-0 z-40 bg-stone-950/90 backdrop-blur-sm flex flex-col items-center justify-center p-6 text-center">
            {isLoading ? (
              <div className="max-w-md space-y-3">
                <Loader2 className="w-8 h-8 text-sky-400 animate-spin mx-auto" />
                <h2 className="text-base font-display font-bold text-white tracking-wide">
                  Synchronizing Live NEPSE Datasets
                </h2>
                <p className="text-xs font-mono text-stone-400">
                  Fetching market quotes, historical price shards, floorsheet trades, and NRB macro feeds into local cache...
                </p>
              </div>
            ) : (
              <div className="max-w-md space-y-3 bg-stone-900 border border-stone-800 rounded-xl p-6">
                <h2 className="text-base font-display font-bold text-white">
                  Market Feed Synchronization Required
                </h2>
                <p className="text-xs font-mono text-stone-400">
                  {errorMessage || 'No cached NEPSE market snapshot found on server.'}
                </p>
                <button
                  onClick={() => void syncNow()}
                  className="px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-black text-xs font-mono font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Sync NEPSE Datasets</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* NEPSE WORKSPACE / DIRECT TOP-LEVEL RISK OS */}
        <div className="absolute inset-0 overflow-y-auto z-10">
          {activeSection === 'risk_os' ? (
            <div className="min-h-full bg-[#090b0e] text-stone-200">
              <div className="max-w-[1780px] mx-auto px-4 pt-4">
                <RiskOsWorkspace
                  stocks={stocks}
                  watchlistSymbols={watchlistSymbols}
                  onToggleWatchlist={toggleWatchlist}
                  customPortfolioSeed={customPortfolioSeed}
                  onInspectTicker={(sym) => {
                    const found = stocks.find((s) => s.symbol === sym);
                    if (found) {
                      setSelectedStock(found);
                      setActiveTicker(found.symbol);
                      setChartTargetSymbol(found.symbol);
                      spatialAudio.playSelect(true);
                    }
                  }}
                  onOpenChart={handleOpenTechnicalChart}
                />
              </div>
            </div>
          ) : (
            <NepseTerminalView
              stocks={stocks}
              partitionedAssets={partitionedAssets}
              marketSummary={marketSummary}
              activeSection={activeSection}
              onSelectSection={(section) => setActiveSection(section)}
              chartTargetSymbol={chartTargetSymbol}
              onSelectChartSymbol={(sym) => {
                setChartTargetSymbol(sym);
                setActiveTicker(sym);
              }}
              onOpenChart={handleOpenTechnicalChart}
              onSendBasketToRiskOs={handleSendBasketToRiskOs}
              brokerJumpRequest={brokerJumpRequest}
              onSelectStock={(stock) => {
                setSelectedStock(stock);
                setChartTargetSymbol(stock.symbol);
                spatialAudio.playSelect(true);
              }}
              activeDrawerSymbol={selectedStock?.symbol || null}
              watchlistSymbols={watchlistSymbols}
              onToggleWatchlist={toggleWatchlist}
              onClearWatchlist={clearWatchlist}
              onViewReport={handleViewReport}
            />
          )}
        </div>

        {/* Selected Stock Detail Inspection Drawer (Docked cleanly inside viewport below header) */}
        {selectedStock && (
          <StockDetailDrawer
            stock={selectedStock}
            onClose={() => setSelectedStock(null)}
            onViewReport={handleViewReport}
            onSelectStock={(stk) => {
              setSelectedStock(stk);
              setActiveTicker(stk.symbol);
              setChartTargetSymbol(stk.symbol);
            }}
            onOpenBrokerFlow={handleOpenBrokerFlow}
            onOpenTechnicalChart={handleOpenTechnicalChart}
            isWatched={watchlistSymbols.includes(selectedStock.symbol)}
            onToggleWatchlist={toggleWatchlist}
          />
        )}

        {/* Slide-Over Interactive Candlestick Chart Drawer */}
        <MarketChartDrawer
          isOpen={chartDrawerOpen}
          symbol={chartTargetSymbol || activeTicker}
          stocks={stocks}
          watchlistSymbols={watchlistSymbols}
          onClose={() => setChartDrawerOpen(false)}
          onSelectSymbol={(sym) => {
            setChartTargetSymbol(sym);
            setActiveTicker(sym);
          }}
          onToggleWatchlist={toggleWatchlist}
          onInspectTicker={(sym) => {
            const found = stocks.find((s) => s.symbol === sym);
            if (found) {
              setSelectedStock(found);
              setActiveTicker(found.symbol);
            }
          }}
          onViewReport={handleViewReport}
        />

        {/* Auto-Tucking & Hideable Right-Side Floating Quick Action Aside */}
        <aside
          aria-label="Viewport Quick Actions"
          className={
            isAsideTucked
              ? 'fixed right-0 top-[68%] -translate-y-1/2 z-[70] pointer-events-auto'
              : 'fixed right-4 top-1/2 -translate-y-1/2 z-[70] pointer-events-auto flex flex-col items-center gap-2.5 p-2 rounded-2xl bg-stone-950/92 border border-stone-800/90 shadow-2xl backdrop-blur-md transition-all duration-200'
          }
        >
          {isAsideTucked ? (
            <div className="relative group">
              <button
                type="button"
                onClick={() => {
                  if (hasBlockingOverlay) {
                    setAsideOverrideOpen(true);
                  } else {
                    setUserAsideHidden(false);
                  }
                  spatialAudio.playTick();
                }}
                aria-label="Show Quick Actions"
                className="flex flex-col items-center justify-center gap-1 w-7 py-3 rounded-l-xl bg-stone-950/95 hover:bg-stone-900 border border-r-0 border-stone-700/90 hover:border-sky-400/60 text-stone-300 hover:text-white shadow-xl backdrop-blur-md transition-all cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5 text-sky-400" />
                {marketAlertCount > 0 && (
                  <span className="w-4 h-4 rounded-full bg-amber-500 text-stone-950 text-[8px] font-mono font-extrabold flex items-center justify-center tabular-nums">
                    {marketAlertCount > 9 ? '9+' : marketAlertCount}
                  </span>
                )}
              </button>
              <div
                role="tooltip"
                className="pointer-events-none absolute right-full top-1/2 -translate-y-1/2 mr-2 px-2.5 py-1.5 rounded-lg bg-stone-950/95 border border-stone-700 text-stone-100 text-[11px] font-mono whitespace-nowrap shadow-xl opacity-0 translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 group-focus-within:opacity-100 group-focus-within:translate-x-0 transition-all duration-150"
              >
                Show Quick Actions
              </div>
            </div>
          ) : (
            <>
              {/* Refresh Live Data */}
              <div className="relative group">
                <button
                  type="button"
                  onClick={() => {
                    void syncNow();
                    spatialAudio.playTick();
                  }}
                  disabled={isLoading || syncStatus.isSyncing}
                  aria-label="Refresh Live Data"
                  className="w-10 h-10 rounded-xl bg-stone-900/95 hover:bg-stone-800 border border-stone-700/80 hover:border-sky-400/60 text-sky-400 hover:text-sky-300 flex items-center justify-center shadow-lg transition-all duration-200 hover:scale-110 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 disabled:opacity-60 cursor-pointer"
                >
                  <RefreshCw
                    className={`w-4 h-4 ${isLoading || syncStatus.isSyncing ? 'animate-spin' : ''}`}
                  />
                </button>
                <div
                  role="tooltip"
                  className="pointer-events-none absolute right-full top-1/2 -translate-y-1/2 mr-3 px-2.5 py-1.5 rounded-lg bg-stone-950/95 border border-stone-700 text-stone-100 text-[11px] font-mono whitespace-nowrap shadow-xl opacity-0 translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 group-focus-within:opacity-100 group-focus-within:translate-x-0 transition-all duration-150"
                >
                  <span>Refresh Live Data</span>
                  {lastUpdatedLabel && (
                    <span className="ml-1.5 text-emerald-400 tabular-nums">({lastUpdatedLabel})</span>
                  )}
                </div>
              </div>

              {/* Toggle Alerts */}
              <div className="relative group">
                <button
                  type="button"
                  onClick={() => {
                    setMarketAlertsOpen((prev) => !prev);
                    spatialAudio.playTick();
                  }}
                  aria-label="Toggle Alerts"
                  aria-pressed={marketAlertsOpen}
                  className={`relative w-10 h-10 rounded-xl border flex items-center justify-center shadow-lg transition-all duration-200 hover:scale-110 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 cursor-pointer ${
                    marketAlertsOpen
                      ? 'bg-amber-500/20 border-amber-400/70 text-amber-300'
                      : 'bg-stone-900/95 hover:bg-stone-800 border-stone-700/80 hover:border-amber-400/60 text-amber-400 hover:text-amber-300'
                  }`}
                >
                  <Bell className="w-4 h-4" />
                  {marketAlertCount > 0 && (
                    <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-amber-500 text-stone-950 text-[9px] font-mono font-extrabold flex items-center justify-center tabular-nums shadow">
                      {marketAlertCount > 99 ? '99+' : marketAlertCount}
                    </span>
                  )}
                </button>
                <div
                  role="tooltip"
                  className="pointer-events-none absolute right-full top-1/2 -translate-y-1/2 mr-3 px-2.5 py-1.5 rounded-lg bg-stone-950/95 border border-stone-700 text-stone-100 text-[11px] font-mono whitespace-nowrap shadow-xl opacity-0 translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 group-focus-within:opacity-100 group-focus-within:translate-x-0 transition-all duration-150"
                >
                  <span>{marketAlertsOpen ? 'Close Alerts' : 'Toggle Alerts'}</span>
                  {marketAlertCount > 0 && (
                    <span className="ml-1.5 text-amber-400 tabular-nums">({marketAlertCount})</span>
                  )}
                </div>
              </div>

              {/* Enter / Exit Fullscreen */}
              <div className="relative group">
                <button
                  type="button"
                  onClick={() => {
                    void toggleFullscreen();
                    spatialAudio.playTransition();
                  }}
                  aria-label={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
                  aria-pressed={isFullscreen}
                  className={`w-10 h-10 rounded-xl border flex items-center justify-center shadow-lg transition-all duration-200 hover:scale-110 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 cursor-pointer ${
                    isFullscreen
                      ? 'bg-emerald-500/20 border-emerald-400/70 text-emerald-300'
                      : 'bg-stone-900/95 hover:bg-stone-800 border-stone-700/80 hover:border-emerald-400/60 text-emerald-400 hover:text-emerald-300'
                  }`}
                >
                  {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                </button>
                <div
                  role="tooltip"
                  className="pointer-events-none absolute right-full top-1/2 -translate-y-1/2 mr-3 px-2.5 py-1.5 rounded-lg bg-stone-950/95 border border-stone-700 text-stone-100 text-[11px] font-mono whitespace-nowrap shadow-xl opacity-0 translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 group-focus-within:opacity-100 group-focus-within:translate-x-0 transition-all duration-150"
                >
                  {isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
                </div>
              </div>

              {/* Hide Quick Actions Bar */}
              <div className="relative group pt-1 border-t border-stone-800/80">
                <button
                  type="button"
                  onClick={() => {
                    setAsideOverrideOpen(false);
                    if (!hasBlockingOverlay) {
                      setUserAsideHidden(true);
                    }
                    spatialAudio.playTick();
                  }}
                  aria-label="Hide Quick Actions"
                  className="w-10 h-8 rounded-xl bg-stone-900/80 hover:bg-stone-800 border border-stone-800 hover:border-stone-600 text-stone-400 hover:text-stone-100 flex items-center justify-center transition-all duration-200 cursor-pointer"
                >
                  <PanelRightClose className="w-3.5 h-3.5" />
                </button>
                <div
                  role="tooltip"
                  className="pointer-events-none absolute right-full top-1/2 -translate-y-1/2 mr-3 px-2.5 py-1.5 rounded-lg bg-stone-950/95 border border-stone-700 text-stone-100 text-[11px] font-mono whitespace-nowrap shadow-xl opacity-0 translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 group-focus-within:opacity-100 group-focus-within:translate-x-0 transition-all duration-150"
                >
                  {hasBlockingOverlay ? 'Tuck Action Bar' : 'Hide Action Bar'}
                </div>
              </div>
            </>
          )}
        </aside>
      </div>

      {/* Live Market Alerts Modal (Quick Action Menu) */}
      <MarketAlertsModal
        isOpen={marketAlertsOpen}
        onClose={() => setMarketAlertsOpen(false)}
        stocks={stocks}
        macroRegulatory={macroRegulatory}
        onSelectStock={(stk) => {
          setSelectedStock(stk);
          setActiveTicker(stk.symbol);
        }}
        onOpenBrokerFlow={handleOpenBrokerFlow}
        onRefreshData={() => void syncNow()}
        isRefreshing={isLoading || syncStatus.isSyncing}
      />

      {/* Workspace Settings Modal */}
      {settingsOpen && (
        <div
          className="fixed inset-0 z-[95] bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setSettingsOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Workspace Settings"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-stone-950 border border-stone-800 rounded-xl shadow-2xl overflow-hidden"
          >
            <div className="px-4 py-3 border-b border-stone-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <SettingsIcon className="w-4 h-4 text-sky-400" />
                <h2 className="text-sm font-display font-bold text-white">Workspace Settings</h2>
              </div>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                aria-label="Close Workspace Settings"
                className="p-1 rounded-md text-stone-400 hover:text-white hover:bg-stone-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between gap-3 p-3 rounded-lg bg-stone-900/70 border border-stone-800">
                <div className="min-w-0">
                  <div className="font-medium text-white flex items-center gap-1.5">
                    {audioEnabled ? (
                      <Volume2 className="w-3.5 h-3.5 text-sky-400" />
                    ) : (
                      <VolumeX className="w-3.5 h-3.5 text-stone-400" />
                    )}
                    <span>Tactile Audio Cues</span>
                  </div>
                  <p className="text-[11px] text-stone-400 mt-0.5">
                    Subtle acoustic feedback on ticker selection and transitions
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setAudioEnabled((prev) => !prev)}
                  className={`px-3 py-1.5 rounded-md font-mono font-semibold border cursor-pointer shrink-0 ${
                    audioEnabled
                      ? 'bg-sky-500/20 border-sky-400/70 text-sky-300'
                      : 'bg-stone-950 border-stone-800 text-stone-400'
                  }`}
                >
                  {audioEnabled ? 'Enabled' : 'Muted'}
                </button>
              </div>

              <div className="flex items-center justify-between gap-3 p-3 rounded-lg bg-stone-900/70 border border-stone-800">
                <div className="min-w-0">
                  <div className="font-medium text-white">Floating Quick Actions Dock</div>
                  <p className="text-[11px] text-stone-400 mt-0.5">
                    Right-edge utility dock for Alerts, Fullscreen, and Data Sync
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setUserAsideHidden((prev) => !prev)}
                  className={`px-3 py-1.5 rounded-md font-mono font-semibold border cursor-pointer shrink-0 ${
                    !userAsideHidden
                      ? 'bg-sky-500/20 border-sky-400/70 text-sky-300'
                      : 'bg-stone-950 border-stone-800 text-stone-400'
                  }`}
                >
                  {!userAsideHidden ? 'Visible' : 'Tucked'}
                </button>
              </div>

              <div className="flex items-center justify-between gap-3 p-3 rounded-lg bg-stone-900/70 border border-stone-800">
                <div className="min-w-0">
                  <div className="font-medium text-white">NEPSE Market Snapshot</div>
                  <p className="text-[11px] font-mono text-stone-400 mt-0.5 tabular-nums">
                    As of {asOfDate} {lastUpdatedLabel ? `· Updated ${lastUpdatedLabel}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void syncNow()}
                  disabled={isLoading || syncStatus.isSyncing}
                  className="px-3 py-1.5 rounded-md bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-black font-mono font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <RefreshCw className={`w-3 h-3 ${isLoading || syncStatus.isSyncing ? 'animate-spin' : ''}`} />
                  <span>Sync Now</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
    </DeepDiveProvider>
  );
}
