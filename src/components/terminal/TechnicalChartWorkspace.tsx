import React, { useEffect, useState } from 'react';
import { NepseStock } from '../../data/nepseData';
import { TradingViewCandlestickChart } from './TradingViewCandlestickChart';
import { PanelRightOpen, Bookmark, TrendingUp, TrendingDown } from 'lucide-react';

interface Props {
  activeStock: NepseStock;
  allStocks: NepseStock[];
  onSelectSymbol: (symbol: string) => void;
  onInspectStock: (stock: NepseStock) => void;
  watchlistSymbols: string[];
  onToggleWatchlist: (symbol: string) => void;
}

export const TechnicalChartWorkspace: React.FC<Props> = ({
  activeStock,
  allStocks,
  onSelectSymbol,
  onInspectStock,
  watchlistSymbols,
  onToggleWatchlist
}) => {
  const [chartHeight, setChartHeight] = useState<number>(() =>
    typeof window !== 'undefined' ? Math.max(500, window.innerHeight - 230) : 600
  );

  useEffect(() => {
    const onResize = () => {
      setChartHeight(Math.max(500, window.innerHeight - 230));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const isPos = activeStock.changePercent >= 0;
  const isPinned = watchlistSymbols.includes(activeStock.symbol);
  const effectivePe =
    activeStock.peRatio > 0
      ? activeStock.peRatio
      : activeStock.eps > 0
      ? activeStock.ltp / activeStock.eps
      : 0;

  return (
    <div className="max-w-[1780px] mx-auto px-4 py-4 space-y-3 font-sans">
      {/* Workspace Header & Key Quote Summary */}
      <div className="bg-stone-950 border border-stone-800 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-4 min-w-0">
          <div>
            <div className="text-[10px] font-mono uppercase tracking-wider text-stone-400">
              Technical Charting Desk · Zoom-Locked Snapshot
            </div>
            <div className="flex items-center gap-2.5 mt-0.5">
              <h1 className="text-base font-bold text-white tracking-tight">
                {activeStock.symbol}
              </h1>
              <span className="text-xs text-stone-400 truncate max-w-[260px]">
                {activeStock.name}
              </span>
              <span className="text-[11px] font-mono text-sky-400">
                {activeStock.sector}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-5 border-l border-stone-800 pl-4 text-xs font-mono tabular-nums">
            <div>
              <span className="text-[10px] text-stone-500 block">Last Traded</span>
              <div className="flex items-center gap-1.5">
                <span className="font-bold text-white text-sm">
                  रू {activeStock.ltp.toLocaleString('en-US', { minimumFractionDigits: 1 })}
                </span>
                <span
                  className={`flex items-center gap-0.5 font-semibold ${
                    isPos ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {isPos ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
                  {isPos ? '+' : ''}
                  {activeStock.changePercent.toFixed(2)}%
                </span>
              </div>
            </div>

            <div className="hidden sm:block">
              <span className="text-[10px] text-stone-500 block">52W Band</span>
              <span className="text-stone-200">
                {activeStock.low52w.toFixed(0)} – {activeStock.high52w.toFixed(0)}
              </span>
            </div>

            <div className="hidden md:block">
              <span className="text-[10px] text-stone-500 block">P/E · EPS</span>
              <span className="text-stone-200">
                {effectivePe > 0 ? `${effectivePe.toFixed(1)}x` : 'N/A'} · रू {activeStock.eps.toFixed(1)}
              </span>
            </div>

            <div className="hidden lg:block">
              <span className="text-[10px] text-stone-500 block">Session Vol</span>
              <span className="text-stone-200">{activeStock.volume.toLocaleString()} sh</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 font-mono text-xs">
          <button
            type="button"
            onClick={() => onToggleWatchlist(activeStock.symbol)}
            className={`px-2.5 py-1.5 rounded-lg border flex items-center gap-1.5 transition-colors cursor-pointer ${
              isPinned
                ? 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                : 'bg-stone-900 border-stone-800 text-stone-300 hover:text-white'
            }`}
          >
            <Bookmark className={`w-3.5 h-3.5 ${isPinned ? 'fill-amber-400 text-amber-400' : ''}`} />
            <span>{isPinned ? 'Pinned' : 'Watchlist'}</span>
          </button>

          <button
            type="button"
            onClick={() => onInspectStock(activeStock)}
            className="px-3 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-black font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <PanelRightOpen className="w-3.5 h-3.5" />
            <span>Fundamentals &amp; Regime</span>
          </button>
        </div>
      </div>

      {/* Main TradingView Chart */}
      <TradingViewCandlestickChart
        stock={activeStock}
        allStocks={allStocks}
        onSelectSymbol={onSelectSymbol}
        height={chartHeight}
        initialTimeFrame="1D"
        showDrawingToolbar
      />
    </div>
  );
};
