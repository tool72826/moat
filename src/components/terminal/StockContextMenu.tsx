import React, { useEffect, useRef } from 'react';
import {
  FileText,
  Bookmark,
  CandlestickChart,
  Zap
} from 'lucide-react';
import { useClickOutside, useEscapeToClose } from '../../hooks/useOverlayDismiss';

interface Props {
  position: { x: number; y: number } | null;
  symbol: string;
  isWatched: boolean;
  onClose: () => void;
  onViewReport?: (symbol: string) => void;
  onToggleWatchlist?: (symbol: string) => void;
  onOpenTechnicalChart?: (symbol: string) => void;
  onOneClickTrade?: (symbol: string) => void;
}

export const StockContextMenu: React.FC<Props> = ({
  position,
  symbol,
  isWatched,
  onClose,
  onViewReport,
  onToggleWatchlist,
  onOpenTechnicalChart,
  onOneClickTrade
}) => {
  const menuRef = useRef<HTMLDivElement>(null);
  const isOpen = Boolean(position);

  useEscapeToClose(isOpen, onClose);
  useClickOutside(menuRef, isOpen, onClose);

  useEffect(() => {
    if (!isOpen) return;
    const handleScroll = () => onClose();
    window.addEventListener('scroll', handleScroll, true);
    return () => window.removeEventListener('scroll', handleScroll, true);
  }, [isOpen, onClose]);

  if (!position) return null;

  const menuWidth = 228;
  const menuHeight = 196;
  const clampedX =
    typeof window !== 'undefined'
      ? Math.min(position.x, Math.max(8, window.innerWidth - menuWidth - 12))
      : position.x;
  const clampedY =
    typeof window !== 'undefined'
      ? Math.min(position.y, Math.max(8, window.innerHeight - menuHeight - 12))
      : position.y;

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label={`${symbol} Quick Actions`}
      style={{ top: clampedY, left: clampedX, width: menuWidth }}
      className="fixed z-[110] rounded-xl bg-stone-950/98 border border-stone-700/90 shadow-2xl py-1.5 backdrop-blur-md text-xs font-mono text-stone-200 select-none"
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="px-3 py-1.5 border-b border-stone-800/90 flex items-center justify-between text-[10px] text-stone-400">
        <span className="font-bold text-white tracking-wider">{symbol} Actions</span>
        <span>Right-Click Menu</span>
      </div>

      <div className="p-1 space-y-0.5">
        {onOneClickTrade && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onClose();
              onOneClickTrade(symbol);
            }}
            className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-emerald-500/15 text-emerald-300 hover:text-emerald-200 flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Zap className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span>One-Click Trade ({symbol})</span>
          </button>
        )}

        {onViewReport && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onClose();
              onViewReport(symbol);
            }}
            className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-stone-800/90 text-stone-200 hover:text-white flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
          >
            <FileText className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            <span>View Detailed Report</span>
          </button>
        )}

        {onToggleWatchlist && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onClose();
              onToggleWatchlist(symbol);
            }}
            className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-stone-800/90 text-stone-200 hover:text-white flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Bookmark
              className={`w-3.5 h-3.5 shrink-0 ${
                isWatched ? 'text-amber-400 fill-amber-400' : 'text-amber-400'
              }`}
            />
            <span>{isWatched ? 'Remove from Watchlist' : 'Add to Watchlist'}</span>
          </button>
        )}

        {onOpenTechnicalChart && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onClose();
              onOpenTechnicalChart(symbol);
            }}
            className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-stone-800/90 text-stone-200 hover:text-white flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
          >
            <CandlestickChart className="w-3.5 h-3.5 text-purple-400 shrink-0" />
            <span>Open Technical Chart</span>
          </button>
        )}
      </div>
    </div>
  );
};
