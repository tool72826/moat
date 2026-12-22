import React, { useState, useRef, useCallback } from 'react';
import {
  Search,
  TrendingUp,
  TrendingDown,
  FileText,
  RefreshCw,
  X,
  Home,
  Layers,
  Newspaper,
  GitBranch,
  Compass,
  ShieldAlert,
  Settings,
  Video
} from 'lucide-react';
import { MarketSummary, NepseStock, getNepseScheduleNpt } from '../../data/nepseData';
import { MacroRegulatoryPayload, SyncStatus } from '../../services/marketDataService';
import { useClickOutside, useEscapeToClose } from '../../hooks/useOverlayDismiss';

export type AppNavSection =
  | 'home'
  | 'brokers'
  | 'news'
  | 'video_news'
  | 'strategy_lab'
  | 'intelligence'
  | 'risk_os'
  | 'report';

interface Props {
  marketSummary: MarketSummary;
  tickerQuery: string;
  setTickerQuery: (q: string) => void;
  onSearchSelect: (symbol: string) => void;
  stocks: NepseStock[];
  activeSection: AppNavSection;
  onSelectSection: (section: AppNavSection) => void;
  hasReport: boolean;
  macroRegulatory?: MacroRegulatoryPayload | null;
  onSyncData?: () => void;
  isSyncing?: boolean;
  syncStatus?: SyncStatus;
  settingsOpen?: boolean;
  onToggleSettings?: () => void;
}

interface HoveredTooltipState {
  title: string;
  description: string;
  centerX: number;
  bottomY: number;
}

export const TopMarketBar: React.FC<Props> = ({
  marketSummary,
  tickerQuery,
  setTickerQuery,
  onSearchSelect,
  stocks,
  activeSection,
  onSelectSection,
  hasReport,
  onSyncData,
  isSyncing = false,
  syncStatus,
  settingsOpen = false,
  onToggleSettings
}) => {
  const schedule = syncStatus?.schedule || getNepseScheduleNpt();
  const isLiveNow = Boolean(syncStatus?.isLiveSession) || marketSummary.marketStatus === 'OPEN';
  const [searchOpen, setSearchOpen] = useState(false);
  const [hoveredTooltip, setHoveredTooltip] = useState<HoveredTooltipState | null>(null);

  const searchRef = useRef<HTMLDivElement>(null);

  useClickOutside(searchRef, searchOpen, () => setSearchOpen(false));
  useEscapeToClose(searchOpen, () => setSearchOpen(false));

  const filteredStocks = tickerQuery.trim()
    ? stocks.filter(
        (s) =>
          s.symbol.toLowerCase().includes(tickerQuery.toLowerCase()) ||
          s.name.toLowerCase().includes(tickerQuery.toLowerCase())
      )
    : [];

  const handleSelect = (symbol: string) => {
    onSearchSelect(symbol);
    setTickerQuery('');
    setSearchOpen(false);
  };

  const showTooltipForTarget = useCallback(
    (el: HTMLElement, title: string, description: string) => {
      const rect = el.getBoundingClientRect();
      const viewportW = typeof window !== 'undefined' ? window.innerWidth : 1440;
      const clampedCenter = Math.max(120, Math.min(viewportW - 120, rect.left + rect.width / 2));
      setHoveredTooltip({
        title,
        description,
        centerX: clampedCenter,
        bottomY: rect.bottom + 8
      });
    },
    []
  );

  const hideTooltip = useCallback(() => {
    setHoveredTooltip(null);
  }, []);

  const navItems: Array<{
    id: AppNavSection;
    label: string;
    tooltipTitle: string;
    description: string;
    icon: React.FC<any>;
  }> = [
    {
      id: 'home',
      label: 'Market',
      tooltipTitle: 'Market · Screener & Heatmap',
      description: 'Stock Screener, Market Heatmap, Watchlist & Slide-Over Chart Drawer',
      icon: Home
    },
    {
      id: 'brokers',
      label: 'Brokers',
      tooltipTitle: 'Brokers · Floor Sheet',
      description: 'Live Floor Sheet & Broker Money Flow Analytics',
      icon: Layers
    },
    {
      id: 'news',
      label: 'Research',
      tooltipTitle: 'Research · Newsroom',
      description: 'In-App NEPSE Financial Newsroom & Outlet Coverage',
      icon: Newspaper
    },
    {
      id: 'video_news',
      label: 'Broadcast',
      tooltipTitle: 'Daily Video Broadcast',
      description: 'Watch Automated Daily NEPSE Market Video Reports & Briefings',
      icon: Video
    },
    {
      id: 'strategy_lab',
      label: 'Strategy',
      tooltipTitle: 'Institutional Strategy Desk',
      description: 'Audited NEPSE Quant Playbooks, Benchmarks & Live Allocations',
      icon: GitBranch
    },
    {
      id: 'intelligence',
      label: 'Pulse',
      tooltipTitle: 'Market Pulse',
      description: 'Zero-Parameter Predicted Movers, Sector Rotation & Watchlist Alerts',
      icon: Compass
    },
    {
      id: 'risk_os',
      label: 'Risk OS',
      tooltipTitle: 'Risk OS',
      description: 'Multi-Factor Portfolio Risk, Shock Heatmap & Monte Carlo Stress',
      icon: ShieldAlert
    }
  ];

  return (
    <header className="relative shrink-0 z-30 w-full pointer-events-auto px-4 py-1.5 bg-stone-950/95 backdrop-blur-md border-b border-stone-800/80 flex items-center justify-between gap-3 select-none">
      {/* Left Zone: Brand & Compact NEPSE Market Telemetry */}
      <div className="flex items-center gap-3.5 min-w-0 shrink-0">
        <button
          type="button"
          onClick={() => onSelectSection('home')}
          className="flex items-center gap-2 shrink-0 cursor-pointer text-left"
        >
          <div className="w-7 h-7 rounded-md bg-sky-500/10 border border-sky-500/30 flex items-center justify-center text-sky-400 font-bold font-mono text-xs">
            NS
          </div>
          <span className="font-display font-black text-sm sm:text-base tracking-wider uppercase text-white whitespace-nowrap">
            NEPSE STONK
          </span>
        </button>

        {/* Live Index & Session Status */}
        <div className="hidden lg:flex items-center gap-3 pl-3.5 border-l border-stone-800">
          <div className="flex flex-col">
            <span className="text-[10px] font-mono uppercase text-stone-400">NEPSE Index</span>
            <div className="flex items-center gap-1 text-xs font-mono font-bold text-white tabular-nums whitespace-nowrap">
              <span>{marketSummary.nepseIndex.toFixed(2)}</span>
              <span
                className={`flex items-center text-[11px] ${
                  marketSummary.nepseChangePercent >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {marketSummary.nepseChangePercent >= 0 ? (
                  <TrendingUp className="w-3 h-3" />
                ) : (
                  <TrendingDown className="w-3 h-3" />
                )}
                {marketSummary.nepseChangePercent >= 0 ? '+' : ''}
                {marketSummary.nepseChangePercent.toFixed(2)}%
              </span>
            </div>
          </div>

          <div className="hidden 2xl:flex flex-col pl-3 border-l border-stone-800/60">
            <span className="text-[10px] font-mono uppercase text-stone-400">Turnover</span>
            <div className="text-xs font-mono font-bold text-stone-200 tabular-nums whitespace-nowrap">
              रू {marketSummary.turnoverArba.toFixed(2)} Arba
            </div>
          </div>

          <div className="flex items-center gap-1.5 pl-3 border-l border-stone-800/60 text-xs font-mono whitespace-nowrap">
            <span className={`font-semibold ${isLiveNow ? 'text-emerald-400' : 'text-stone-300'}`}>
              {isLiveNow ? 'LIVE' : schedule.tradingDaysLabel}
            </span>
            {onSyncData && (
              <button
                type="button"
                onClick={onSyncData}
                disabled={isSyncing}
                aria-label="Refresh NEPSE data"
                onMouseEnter={(e) =>
                  showTooltipForTarget(
                    e.currentTarget,
                    'Sync NEPSE Data',
                    'Fetch latest market snapshot and floorsheet updates'
                  )
                }
                onMouseLeave={hideTooltip}
                className="p-1.5 rounded-md bg-stone-900 hover:bg-stone-800 border border-stone-800 text-stone-300 hover:text-sky-300 transition-colors disabled:opacity-50 shrink-0 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin text-sky-400' : ''}`} />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Center Zone: Global Stock Search */}
      <div ref={searchRef} className="relative w-32 sm:w-44 xl:w-48 2xl:w-56 shrink-0">
        <div className="relative flex items-center">
          <Search className="w-3.5 h-3.5 absolute left-2.5 text-stone-400 pointer-events-none" />
          <input
            type="text"
            value={tickerQuery}
            onChange={(e) => {
              setTickerQuery(e.target.value);
              setSearchOpen(true);
            }}
            onFocus={() => {
              if (tickerQuery.trim()) setSearchOpen(true);
            }}
            placeholder="Search symbol (NABIL...)"
            className="w-full bg-stone-900/90 border border-stone-800 focus:border-sky-500 rounded-md pl-8 pr-6 py-1.5 text-xs text-white placeholder-stone-500 font-mono transition-colors outline-none"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && filteredStocks.length > 0) {
                handleSelect(filteredStocks[0].symbol);
              }
            }}
          />
          {tickerQuery && (
            <button
              type="button"
              onClick={() => {
                setTickerQuery('');
                setSearchOpen(false);
              }}
              aria-label="Clear stock search"
              className="absolute right-1.5 p-0.5 rounded text-stone-400 hover:text-white hover:bg-stone-800 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {searchOpen && filteredStocks.length > 0 && (
          <div className="absolute top-full left-0 right-0 mt-1.5 bg-stone-900 border border-stone-800 rounded-lg shadow-2xl overflow-hidden max-h-64 overflow-y-auto z-50">
            <div className="sticky top-0 bg-stone-900/95 px-3 py-1.5 border-b border-stone-800 flex items-center justify-between text-[10px] font-mono text-stone-400">
              <span>Matches ({filteredStocks.length})</span>
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                aria-label="Close search results"
                className="p-0.5 rounded text-stone-400 hover:text-white hover:bg-stone-800 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            {filteredStocks.map((stock) => (
              <button
                type="button"
                key={stock.symbol}
                onClick={() => handleSelect(stock.symbol)}
                className="w-full px-3 py-2 text-left hover:bg-stone-800 flex items-center justify-between border-b border-stone-850 last:border-b-0 transition-colors cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="font-mono font-bold text-xs text-white flex items-center gap-1.5">
                    <span>{stock.symbol}</span>
                    <span className="text-[10px] font-normal text-stone-400 truncate">· {stock.sector}</span>
                  </div>
                  <div className="text-[11px] text-stone-400 truncate max-w-[160px]">{stock.name}</div>
                </div>
                <div className="text-right font-mono text-xs tabular-nums shrink-0">
                  <div className="text-stone-200">रू {stock.ltp.toFixed(1)}</div>
                  <div
                    className={
                      stock.changePercent >= 0 ? 'text-emerald-400 text-[10px]' : 'text-rose-400 text-[10px]'
                    }
                  >
                    {stock.changePercent >= 0 ? '+' : ''}
                    {stock.changePercent.toFixed(2)}%
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Right Zone: Primary Section Navigation with Icon + Label Below + Active Highlight + Hover Tooltips */}
      <nav
        aria-label="Main Navigation"
        className="flex items-center justify-end gap-1 overflow-x-auto no-scrollbar min-w-0 flex-1 py-0.5"
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setSearchOpen(false);
                hideTooltip();
                onSelectSection(item.id);
              }}
              onMouseEnter={(e) =>
                showTooltipForTarget(e.currentTarget, item.tooltipTitle, item.description)
              }
              onMouseLeave={hideTooltip}
              onFocus={(e) =>
                showTooltipForTarget(e.currentTarget, item.tooltipTitle, item.description)
              }
              onBlur={hideTooltip}
              aria-label={`${item.tooltipTitle}: ${item.description}`}
              aria-current={isActive ? 'page' : undefined}
              className={`min-w-[52px] px-2 py-1 rounded-lg flex flex-col items-center justify-center gap-0.5 transition-all duration-150 whitespace-nowrap shrink-0 cursor-pointer border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                isActive
                  ? 'bg-sky-500/18 text-white border-sky-400/80 shadow-[0_0_16px_rgba(56,189,248,0.32)] ring-1 ring-sky-400/35'
                  : 'bg-stone-900/40 text-stone-400 hover:text-stone-100 hover:bg-stone-900 border-stone-800/70 hover:border-stone-600/80'
              }`}
            >
              <Icon
                className={`w-3.5 h-3.5 shrink-0 transition-transform duration-150 ${
                  isActive
                    ? 'text-sky-300 drop-shadow-[0_0_6px_rgba(56,189,248,0.55)]'
                    : 'text-stone-400'
                }`}
              />
              <span
                className={`text-[10px] leading-tight font-mono tracking-tight ${
                  isActive ? 'text-sky-200 font-semibold' : 'text-stone-400 font-medium'
                }`}
              >
                {item.label}
              </span>
            </button>
          );
        })}

        {onToggleSettings && (
          <button
            type="button"
            onClick={() => {
              setSearchOpen(false);
              hideTooltip();
              onToggleSettings();
            }}
            onMouseEnter={(e) =>
              showTooltipForTarget(
                e.currentTarget,
                'Settings',
                'Workspace Audio, Quick Actions & Market Sync Preferences'
              )
            }
            onMouseLeave={hideTooltip}
            onFocus={(e) =>
              showTooltipForTarget(
                e.currentTarget,
                'Settings',
                'Workspace Audio, Quick Actions & Market Sync Preferences'
              )
            }
            onBlur={hideTooltip}
            aria-label="Settings: Workspace Preferences"
            aria-expanded={settingsOpen}
            className={`min-w-[52px] px-2 py-1 rounded-lg flex flex-col items-center justify-center gap-0.5 transition-all duration-150 whitespace-nowrap shrink-0 cursor-pointer border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
              settingsOpen
                ? 'bg-sky-500/18 text-white border-sky-400/80 shadow-[0_0_16px_rgba(56,189,248,0.32)] ring-1 ring-sky-400/35'
                : 'bg-stone-900/40 text-stone-400 hover:text-stone-100 hover:bg-stone-900 border-stone-800/70 hover:border-stone-600/80'
            }`}
          >
            <Settings
              className={`w-3.5 h-3.5 shrink-0 ${
                settingsOpen
                  ? 'text-sky-300 drop-shadow-[0_0_6px_rgba(56,189,248,0.55)]'
                  : 'text-stone-400'
              }`}
            />
            <span
              className={`text-[10px] leading-tight font-mono tracking-tight ${
                settingsOpen ? 'text-sky-200 font-semibold' : 'text-stone-400 font-medium'
              }`}
            >
              Settings
            </span>
          </button>
        )}

        {hasReport && (
          <button
            type="button"
            onClick={() => {
              setSearchOpen(false);
              hideTooltip();
              onSelectSection('report');
            }}
            onMouseEnter={(e) =>
              showTooltipForTarget(
                e.currentTarget,
                'Full Report',
                'Synthesized Company Intelligence Dossier & Valuation Report'
              )
            }
            onMouseLeave={hideTooltip}
            onFocus={(e) =>
              showTooltipForTarget(
                e.currentTarget,
                'Full Report',
                'Synthesized Company Intelligence Dossier & Valuation Report'
              )
            }
            onBlur={hideTooltip}
            aria-label="Full Report"
            aria-current={activeSection === 'report' ? 'page' : undefined}
            className={`min-w-[52px] px-2 py-1 rounded-lg border flex flex-col items-center justify-center gap-0.5 transition-all duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
              activeSection === 'report'
                ? 'bg-emerald-500/20 text-white border-emerald-400/80 shadow-[0_0_16px_rgba(52,211,153,0.32)] ring-1 ring-emerald-400/35'
                : 'bg-stone-900/40 text-emerald-400 hover:bg-stone-900 border-stone-800/70 hover:border-emerald-500/50'
            }`}
          >
            <FileText className="w-3.5 h-3.5 shrink-0" />
            <span className="text-[10px] leading-tight font-mono font-medium tracking-tight">
              Report
            </span>
          </button>
        )}
      </nav>

      {/* Fixed-positioned Hover / Focus Tooltip (prevents horizontal-nav overflow clipping) */}
      {hoveredTooltip && (
        <div
          role="tooltip"
          style={{
            left: `${hoveredTooltip.centerX}px`,
            top: `${hoveredTooltip.bottomY}px`
          }}
          className="pointer-events-none fixed -translate-x-1/2 z-[90] px-3 py-2 rounded-lg bg-stone-950/95 border border-stone-700/90 text-stone-100 shadow-2xl backdrop-blur-md max-w-[260px]"
        >
          <div className="text-[11px] font-mono font-semibold text-sky-300 whitespace-nowrap">
            {hoveredTooltip.title}
          </div>
          <div className="text-[10px] font-sans text-stone-300 leading-snug mt-0.5">
            {hoveredTooltip.description}
          </div>
        </div>
      )}
    </header>
  );
};

