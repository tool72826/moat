import React, { useState, useMemo, useRef, useCallback } from 'react';
import {
  Bookmark,
  Plus,
  X,
  TrendingUp,
  TrendingDown,
  Activity,
  Maximize2,
  ChevronDown,
  ChevronUp,
  ChevronRight,
  Trash2,
  Search,
  Building2,
  PieChart,
  Landmark
} from 'lucide-react';
import { AssetClass, NepseStock } from '../../data/nepseData';
import { classifyNepseSecurity, partitionStocksByAssetClass } from '../../utils/securityClassifier';
import { useClickOutside, useEscapeToClose } from '../../hooks/useOverlayDismiss';

interface Props {
  stocks: NepseStock[];
  watchlistSymbols: string[];
  activeInspectorSymbol: string | null;
  activeDrawerSymbol: string | null;
  onToggleWatchlist: (symbol: string) => void;
  onClearWatchlist: () => void;
  onFocusInspector: (stock: NepseStock) => void;
  onInspectDrawer: (stock: NepseStock) => void;
}

interface WatchlistCardProps {
  stock: NepseStock;
  assetClass: AssetClass;
  isInspectorActive: boolean;
  isDrawerActive: boolean;
  onToggleWatchlist: (symbol: string) => void;
  onFocusInspector: (stock: NepseStock) => void;
  onInspectDrawer: (stock: NepseStock) => void;
}

const WatchlistItemCard = React.memo<WatchlistCardProps>(
  ({
    stock,
    assetClass,
    isInspectorActive,
    isDrawerActive,
    onToggleWatchlist,
    onFocusInspector,
    onInspectDrawer
  }) => {
    const isPos = stock.changePercent >= 0;
    const isActive = isInspectorActive || isDrawerActive;

    const badgeTone =
      assetClass === 'Debenture'
        ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
        : assetClass === 'Mutual Fund'
        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
        : 'bg-sky-500/15 text-sky-300 border-sky-500/30';

    return (
      <div
        className={`rounded-lg border p-3 transition-colors flex flex-col justify-between gap-2.5 ${
          isActive
            ? 'bg-sky-950/30 border-sky-500/60'
            : 'bg-stone-900/60 border-stone-800 hover:border-stone-700'
        }`}
      >
        {/* Top Row: Identity + Remove */}
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => onFocusInspector(stock)}
                className="font-mono font-bold text-sm text-white hover:text-sky-300 transition-colors cursor-pointer"
              >
                {stock.symbol}
              </button>
              <span className={`px-1.5 py-0.2 rounded border text-[9px] font-mono uppercase ${badgeTone}`}>
                {assetClass === 'Mutual Fund' ? 'Fund' : assetClass}
              </span>
              <span className="text-[11px] text-stone-400 truncate">· {stock.sector}</span>
            </div>
            <div className="text-[11px] text-stone-400 truncate mt-0.5">{stock.name}</div>
          </div>

          <button
            type="button"
            onClick={() => onToggleWatchlist(stock.symbol)}
            aria-label={`Remove ${stock.symbol} from watchlist`}
            title={`Remove ${stock.symbol} from watchlist`}
            className="p-1 rounded text-stone-400 hover:text-rose-400 hover:bg-stone-800/80 transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Middle Row: Price & Status Role */}
        <div className="flex items-baseline justify-between gap-2 font-mono tabular-nums">
          <div className="flex items-baseline gap-2">
            <span className="text-sm font-bold text-white">
              रू {stock.ltp.toLocaleString('en-US', { minimumFractionDigits: 1 })}
            </span>
            <span
              className={`text-xs font-semibold inline-flex items-center gap-0.5 ${
                isPos ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {isPos ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
              {isPos ? '+' : ''}
              {stock.changePercent.toFixed(2)}%
            </span>
          </div>

          <span
            className={`text-[10px] font-sans ${
              isDrawerActive
                ? 'text-sky-300 font-semibold'
                : isInspectorActive
                ? 'text-amber-300 font-semibold'
                : 'text-stone-500'
            }`}
          >
            {isDrawerActive ? 'Open in Dossier' : isInspectorActive ? 'In Floor Inspector' : 'Pinned'}
          </span>
        </div>

        {/* Bottom Row: Clear Navigation Actions */}
        <div className="flex items-center gap-1.5 pt-2 border-t border-stone-800/80">
          <button
            type="button"
            onClick={() => onFocusInspector(stock)}
            className={`flex-1 py-1 px-2 rounded text-[11px] font-mono flex items-center justify-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              isInspectorActive
                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40 font-semibold'
                : 'bg-stone-950 hover:bg-stone-800 text-stone-300 border border-stone-800'
            }`}
            title="Show broker flow & order book in right-side inspector"
          >
            <Activity className="w-3 h-3" />
            <span>Floor Flow</span>
          </button>
          <button
            type="button"
            onClick={() => onInspectDrawer(stock)}
            className={`flex-1 py-1 px-2 rounded text-[11px] font-mono flex items-center justify-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              isDrawerActive
                ? 'bg-sky-500 text-black font-bold'
                : 'bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/30'
            }`}
            title="Open full chart, volatility alerts, P/E comparison & dividends"
          >
            <Maximize2 className="w-3 h-3" />
            <span>Deep Dive</span>
          </button>
        </div>
      </div>
    );
  },
  (prev, next) =>
    prev.stock.symbol === next.stock.symbol &&
    prev.stock.ltp === next.stock.ltp &&
    prev.stock.changePercent === next.stock.changePercent &&
    prev.stock.volume === next.stock.volume &&
    prev.stock.sector === next.stock.sector &&
    prev.assetClass === next.assetClass &&
    prev.isInspectorActive === next.isInspectorActive &&
    prev.isDrawerActive === next.isDrawerActive &&
    prev.onToggleWatchlist === next.onToggleWatchlist &&
    prev.onFocusInspector === next.onFocusInspector &&
    prev.onInspectDrawer === next.onInspectDrawer
);

WatchlistItemCard.displayName = 'WatchlistItemCard';

export const WatchlistTray: React.FC<Props> = ({
  stocks,
  watchlistSymbols,
  activeInspectorSymbol,
  activeDrawerSymbol,
  onToggleWatchlist,
  onClearWatchlist,
  onFocusInspector,
  onInspectDrawer
}) => {
  const [collapsed, setCollapsed] = useState(false);
  const [openGroups, setOpenGroups] = useState<Record<AssetClass, boolean>>({
    Equity: true,
    'Mutual Fund': true,
    Debenture: true
  });
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState('');
  const pickerRef = useRef<HTMLDivElement>(null);

  useClickOutside(pickerRef, pickerOpen, () => setPickerOpen(false));
  useEscapeToClose(pickerOpen, () => setPickerOpen(false));

  const toggleGroup = useCallback((assetClass: AssetClass) => {
    setOpenGroups((prev) => ({ ...prev, [assetClass]: !prev[assetClass] }));
  }, []);

  const watchedStocks = useMemo(() => {
    const map = new Map(stocks.map((s) => [s.symbol, s]));
    return watchlistSymbols
      .map((sym) => map.get(sym))
      .filter((s): s is NepseStock => Boolean(s));
  }, [stocks, watchlistSymbols]);

  const groupedWatchlist = useMemo(() => {
    const partitioned = partitionStocksByAssetClass(watchedStocks);
    return [
      {
        assetClass: 'Equity' as AssetClass,
        label: 'Equities',
        items: partitioned.equities,
        icon: Building2,
        accentClass: 'text-sky-400 border-sky-500/30 bg-sky-500/10'
      },
      {
        assetClass: 'Mutual Fund' as AssetClass,
        label: 'Mutual Funds',
        items: partitioned.mutualFunds,
        icon: PieChart,
        accentClass: 'text-emerald-400 border-emerald-500/30 bg-emerald-500/10'
      },
      {
        assetClass: 'Debenture' as AssetClass,
        label: 'Debentures & Bonds',
        items: partitioned.debentures,
        icon: Landmark,
        accentClass: 'text-amber-400 border-amber-500/30 bg-amber-500/10'
      }
    ].filter((g) => g.items.length > 0);
  }, [watchedStocks]);

  const quickSuggestedStocks = useMemo(() => {
    const pinnedSet = new Set(watchlistSymbols);
    return [...stocks]
      .filter((s) => !pinnedSet.has(s.symbol))
      .sort((a, b) => b.turnover - a.turnover)
      .slice(0, 4);
  }, [stocks, watchlistSymbols]);

  const pickerResults = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    const pinnedSet = new Set(watchlistSymbols);
    const pool = stocks.filter((s) => !pinnedSet.has(s.symbol));
    if (!q) {
      return [...pool].sort((a, b) => b.turnover - a.turnover).slice(0, 12);
    }
    return pool
      .filter(
        (s) =>
          s.symbol.toLowerCase().includes(q) ||
          s.name.toLowerCase().includes(q) ||
          s.sector.toLowerCase().includes(q) ||
          (s.assetClass || '').toLowerCase().includes(q)
      )
      .slice(0, 12);
  }, [stocks, watchlistSymbols, pickerQuery]);

  return (
    <section
      aria-label="Selected Tickers Watchlist"
      className="bg-stone-950/90 border border-stone-800 rounded-xl p-3.5 space-y-3"
    >
      {/* Tray Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start sm:items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0">
            <Bookmark className="w-3.5 h-3.5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-xs font-bold text-white tracking-wide">
                Selected Tickers Watchlist
              </h3>
              <span className="text-[11px] font-mono text-stone-400 tabular-nums">
                · {watchedStocks.length} Pinned across {groupedWatchlist.length || 0} asset classes
              </span>
            </div>
            <p className="text-[11px] text-stone-400 truncate">
              Grouped by Equities, Mutual Funds, and Debentures for isolated tick updates and instant Floor Flow lookup.
            </p>
          </div>
        </div>

        {/* Tray Controls */}
        <div className="flex items-center gap-2 shrink-0">
          {/* Quick Pin Picker */}
          <div className="relative" ref={pickerRef}>
            <button
              type="button"
              onClick={() => setPickerOpen((v) => !v)}
              className="px-2.5 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-sky-300 text-xs font-mono font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Pin Ticker</span>
            </button>

            {pickerOpen && (
              <div className="absolute right-0 top-full mt-1.5 w-80 bg-stone-900 border border-stone-700 rounded-xl shadow-2xl z-30 overflow-hidden">
                <div className="flex items-center justify-between px-3 py-2 border-b border-stone-800 text-[11px] font-mono text-stone-400">
                  <span>Add Security to Watchlist</span>
                  <button
                    type="button"
                    onClick={() => setPickerOpen(false)}
                    aria-label="Close ticker picker"
                    className="p-0.5 rounded text-stone-400 hover:text-white hover:bg-stone-800 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="p-2 border-b border-stone-800/80">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none" />
                    <input
                      type="text"
                      value={pickerQuery}
                      onChange={(e) => setPickerQuery(e.target.value)}
                      placeholder="Filter symbol, sector, fund, bond..."
                      autoFocus
                      className="w-full pl-8 pr-2.5 py-1.5 bg-stone-950 border border-stone-800 rounded-lg text-xs text-white placeholder-stone-500 font-mono focus:outline-none focus:border-sky-500"
                    />
                  </div>
                </div>

                <div className="max-h-60 overflow-y-auto divide-y divide-stone-800/60">
                  {pickerResults.length === 0 ? (
                    <div className="px-3 py-4 text-center text-xs text-stone-400 font-mono">
                      No matching unpinned securities.
                    </div>
                  ) : (
                    pickerResults.map((s) => {
                      const cls =
                        s.assetClass ||
                        classifyNepseSecurity({
                          symbol: s.symbol,
                          name: s.name,
                          rawSector: s.sector,
                          ltp: s.ltp
                        }).assetClass;
                      return (
                        <button
                          type="button"
                          key={s.symbol}
                          onClick={() => {
                            onToggleWatchlist(s.symbol);
                            setPickerQuery('');
                          }}
                          className="w-full px-3 py-2 text-left hover:bg-stone-800/80 flex items-center justify-between gap-2 transition-colors cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-mono font-bold text-white flex items-center gap-1.5">
                              <span>{s.symbol}</span>
                              <span
                                className={`text-[9px] px-1 py-0.2 rounded border uppercase ${
                                  cls === 'Debenture'
                                    ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                                    : cls === 'Mutual Fund'
                                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                                    : 'bg-sky-500/15 text-sky-300 border-sky-500/30'
                                }`}
                              >
                                {cls === 'Mutual Fund' ? 'Fund' : cls}
                              </span>
                              <span className="text-[10px] font-normal text-stone-400 truncate">
                                · {s.sector}
                              </span>
                            </div>
                            <div className="text-[11px] text-stone-400 truncate">{s.name}</div>
                          </div>
                          <span className="text-xs font-mono tabular-nums text-sky-400 shrink-0">
                            + Pin
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>

          {watchedStocks.length > 0 && (
            <button
              type="button"
              onClick={onClearWatchlist}
              className="px-2.5 py-1.5 rounded-lg bg-stone-900 hover:bg-stone-800 border border-stone-800 text-stone-400 hover:text-rose-300 text-xs font-mono flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              title="Remove all pinned tickers from watchlist"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Clear All</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            aria-expanded={!collapsed}
            className="px-2 py-1.5 rounded-lg bg-stone-900 hover:bg-stone-800 border border-stone-800 text-stone-300 hover:text-white text-xs font-mono flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            title={collapsed ? 'Expand Watchlist' : 'Collapse Watchlist'}
          >
            {collapsed ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{collapsed ? 'Show' : 'Hide'}</span>
          </button>
        </div>
      </div>

      {/* Tray Body */}
      {!collapsed &&
        (watchedStocks.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5 rounded-lg bg-stone-900/50 border border-stone-800/80 text-xs">
            <span className="text-stone-400">
              No tickers pinned yet. Click the bookmark button on any Screener row or pin top-turnover securities:
            </span>
            <div className="flex items-center gap-1.5 flex-wrap">
              {quickSuggestedStocks.map((s) => (
                <button
                  type="button"
                  key={s.symbol}
                  onClick={() => onToggleWatchlist(s.symbol)}
                  className="px-2.5 py-1 rounded-md bg-stone-950 hover:bg-stone-800 border border-stone-700/80 text-stone-200 hover:text-white font-mono text-[11px] flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Plus className="w-3 h-3 text-sky-400" />
                  <span>{s.symbol}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            {groupedWatchlist.map((group) => {
              const isOpen = openGroups[group.assetClass];
              const GroupIcon = group.icon;
              const avgChange =
                group.items.reduce((sum, s) => sum + s.changePercent, 0) / group.items.length;

              return (
                <div
                  key={group.assetClass}
                  className="rounded-lg border border-stone-800/90 bg-stone-900/35 overflow-hidden"
                >
                  {/* Accordion Group Header */}
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.assetClass)}
                    aria-expanded={isOpen}
                    className="w-full px-3 py-2 flex items-center justify-between gap-3 bg-stone-900/70 hover:bg-stone-900 transition-colors text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {isOpen ? (
                        <ChevronDown className="w-3.5 h-3.5 text-stone-400 shrink-0" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-stone-400 shrink-0" />
                      )}
                      <span
                        className={`w-5 h-5 rounded border flex items-center justify-center shrink-0 ${group.accentClass}`}
                      >
                        <GroupIcon className="w-3 h-3" />
                      </span>
                      <span className="text-xs font-bold text-stone-100">{group.label}</span>
                      <span className="px-1.5 py-0.2 rounded bg-stone-950 border border-stone-800 text-[10px] font-mono text-stone-300 tabular-nums">
                        {group.items.length}
                      </span>
                    </div>

                    <div className="flex items-center gap-3 text-[11px] font-mono tabular-nums shrink-0">
                      <span
                        className={
                          avgChange >= 0 ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'
                        }
                      >
                        Avg {avgChange >= 0 ? '+' : ''}
                        {avgChange.toFixed(2)}%
                      </span>
                      <span className="text-[10px] text-stone-500 hidden sm:inline">
                        {isOpen ? 'Collapse' : 'Expand'}
                      </span>
                    </div>
                  </button>

                  {/* Accordion Group Cards */}
                  {isOpen && (
                    <div className="p-2.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5 border-t border-stone-800/70">
                      {group.items.map((stock) => (
                        <WatchlistItemCard
                          key={stock.symbol}
                          stock={stock}
                          assetClass={group.assetClass}
                          isInspectorActive={activeInspectorSymbol === stock.symbol}
                          isDrawerActive={activeDrawerSymbol === stock.symbol}
                          onToggleWatchlist={onToggleWatchlist}
                          onFocusInspector={onFocusInspector}
                          onInspectDrawer={onInspectDrawer}
                        />
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ))}
    </section>
  );
};
