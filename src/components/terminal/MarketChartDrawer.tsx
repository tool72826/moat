import React, { useMemo, useState } from 'react';
import { X, Star, FileText, Building2, Search, TrendingUp, TrendingDown } from 'lucide-react';
import type { NepseStock } from '../../data/nepseData';
import { TradingViewCandlestickChart } from './TradingViewCandlestickChart';
import { useEscapeToClose } from '../../hooks/useOverlayDismiss';

interface Props {
  isOpen: boolean;
  symbol: string | null;
  stocks: NepseStock[];
  watchlistSymbols: string[];
  onClose: () => void;
  onSelectSymbol: (symbol: string) => void;
  onToggleWatchlist: (symbol: string) => void;
  onInspectTicker?: (symbol: string) => void;
  onViewReport?: (symbol: string) => void;
}

export const MarketChartDrawer: React.FC<Props> = ({
  isOpen,
  symbol,
  stocks,
  watchlistSymbols,
  onClose,
  onSelectSymbol,
  onToggleWatchlist,
  onInspectTicker,
  onViewReport
}) => {
  const [tickerSearch, setTickerSearch] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);

  useEscapeToClose(isOpen, onClose);

  const activeStock = useMemo(() => {
    if (!stocks.length) return null;
    if (symbol) {
      const found = stocks.find((s) => s.symbol.toUpperCase() === symbol.toUpperCase());
      if (found) return found;
    }
    return stocks[0];
  }, [stocks, symbol]);

  const sectorPeers = useMemo(() => {
    if (!activeStock) return [];
    return stocks
      .filter((s) => s.sector === activeStock.sector && s.symbol !== activeStock.symbol)
      .sort((a, b) => (b.turnover || 0) - (a.turnover || 0))
      .slice(0, 7);
  }, [stocks, activeStock]);

  const filteredMatches = useMemo(() => {
    const q = tickerSearch.trim().toLowerCase();
    if (!q) return stocks.slice(0, 10);
    return stocks
      .filter((s) => s.symbol.toLowerCase().includes(q) || s.name.toLowerCase().includes(q))
      .slice(0, 12);
  }, [stocks, tickerSearch]);

  if (!isOpen || !activeStock) return null;

  const isPositive = activeStock.changePercent >= 0;
  const isWatched = watchlistSymbols.includes(activeStock.symbol);

  return (
    <div
      className="fixed inset-0 z-[78] bg-black/65 backdrop-blur-[2px] flex justify-end"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${activeStock.symbol} Technical Chart Drawer`}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[1140px] h-full bg-stone-950 border-l border-stone-800 shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Top Drawer Bar */}
        <div className="shrink-0 px-4 py-3 border-b border-stone-800 bg-stone-950/95 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-base font-mono font-bold text-white tracking-tight">
                  {activeStock.symbol}
                </span>
                <span className="text-stone-600">·</span>
                <span className="text-xs text-stone-300 truncate max-w-[220px]">
                  {activeStock.name}
                </span>
                <span className="text-stone-600 hidden sm:inline">·</span>
                <span className="text-xs font-mono text-stone-400 hidden sm:inline">
                  {activeStock.sector}
                </span>
              </div>
              <div className="flex items-center gap-2.5 mt-0.5 text-xs font-mono tabular-nums">
                <span className="text-white font-semibold">
                  रू {activeStock.ltp.toLocaleString('en-NP')}
                </span>
                <span
                  className={`inline-flex items-center gap-1 font-semibold ${
                    isPositive ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {isPositive ? (
                    <TrendingUp className="w-3.5 h-3.5" />
                  ) : (
                    <TrendingDown className="w-3.5 h-3.5" />
                  )}
                  {isPositive ? '+' : ''}
                  {activeStock.changePercent.toFixed(2)}%
                </span>
                <span className="text-stone-600">·</span>
                <span className="text-stone-400">
                  Turnover रू {(activeStock.turnover / 10_000_000).toFixed(2)} Cr
                </span>
              </div>
            </div>

            {/* Quick Ticker Switcher */}
            <div className="relative">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-stone-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={tickerSearch}
                  onFocus={() => setSearchFocused(true)}
                  onBlur={() => setTimeout(() => setSearchFocused(false), 160)}
                  onChange={(e) => setTickerSearch(e.target.value)}
                  placeholder="Switch ticker..."
                  className="w-36 sm:w-44 pl-8 pr-2.5 py-1.5 rounded bg-stone-900 border border-stone-800 focus:border-sky-500 text-xs font-mono text-white placeholder-stone-500 outline-none"
                />
              </div>
              {searchFocused && filteredMatches.length > 0 && (
                <div className="absolute left-0 top-full mt-1 w-64 max-h-64 overflow-y-auto bg-stone-950 border border-stone-800 rounded-lg shadow-2xl z-30">
                  {filteredMatches.map((stk) => (
                    <button
                      key={stk.symbol}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        onSelectSymbol(stk.symbol);
                        setTickerSearch('');
                        setSearchFocused(false);
                      }}
                      className="w-full px-3 py-1.5 text-left hover:bg-stone-900 flex items-center justify-between gap-2 text-xs font-mono border-b border-stone-900 last:border-b-0 cursor-pointer"
                    >
                      <span className="text-white font-semibold">{stk.symbol}</span>
                      <span
                        className={`tabular-nums ${
                          stk.changePercent >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        रू {stk.ltp.toLocaleString('en-NP')} ({stk.changePercent >= 0 ? '+' : ''}
                        {stk.changePercent.toFixed(2)}%)
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onToggleWatchlist(activeStock.symbol)}
              className={`px-2.5 py-1.5 rounded border text-xs font-mono inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                isWatched
                  ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                  : 'bg-stone-900 border-stone-800 text-stone-300 hover:text-white'
              }`}
            >
              <Star className={`w-3.5 h-3.5 ${isWatched ? 'fill-amber-400 text-amber-400' : ''}`} />
              <span>{isWatched ? 'Watchlisted' : 'Watchlist'}</span>
            </button>

            {onInspectTicker && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onInspectTicker(activeStock.symbol);
                }}
                className="px-2.5 py-1.5 rounded bg-stone-900 hover:bg-stone-800 border border-stone-800 text-stone-200 text-xs font-mono inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Building2 className="w-3.5 h-3.5 text-sky-400" />
                <span>Fundamentals</span>
              </button>
            )}

            {onViewReport && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onViewReport(activeStock.symbol);
                }}
                className="px-2.5 py-1.5 rounded bg-sky-500 hover:bg-sky-400 text-black text-xs font-mono font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Report</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close chart drawer"
              className="p-1.5 rounded bg-stone-900 hover:bg-stone-800 border border-stone-800 text-stone-400 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Seamless Same-Sector Peer Switcher Strip */}
        {sectorPeers.length > 0 && (
          <div className="shrink-0 px-4 py-2 border-b border-stone-800/80 bg-stone-950/80 flex items-center gap-2 overflow-x-auto text-xs font-mono">
            <span className="text-stone-500 whitespace-nowrap shrink-0">
              {activeStock.sector} Peers:
            </span>
            {sectorPeers.map((peer) => {
              const pPos = peer.changePercent >= 0;
              return (
                <button
                  key={peer.symbol}
                  type="button"
                  onClick={() => onSelectSymbol(peer.symbol)}
                  className="px-2.5 py-1 rounded bg-stone-900 hover:bg-stone-800 border border-stone-800 text-stone-200 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer tabular-nums"
                >
                  <span className="font-semibold text-white">{peer.symbol}</span>
                  <span className={pPos ? 'text-emerald-400' : 'text-rose-400'}>
                    {pPos ? '+' : ''}
                    {peer.changePercent.toFixed(1)}%
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* Interactive Chart Canvas */}
        <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-4 bg-[#090b0e]">
          <TradingViewCandlestickChart
            stock={activeStock}
            allStocks={stocks}
            onSelectSymbol={onSelectSymbol}
            height={520}
            showDrawingToolbar={true}
          />
        </div>
      </div>
    </div>
  );
};
