import React, { useMemo } from 'react';
import {
  Building2,
  TrendingUp,
  TrendingDown,
  Scale,
  Award,
  Layers,
  BarChart2,
  PieChart,
  ArrowUpRight,
  ArrowDownRight,
  Minus,
  Sparkles
} from 'lucide-react';
import { NepseStock, NEPSE_SECTORS } from '../../data/nepseData';
import { useMarketSnapshot } from '../../services/marketDataService';
import { generate30DayPriceHistory } from '../../utils/sparklineData';

interface Props {
  stock: NepseStock;
  allStocks?: NepseStock[];
  onSelectPeer?: (stock: NepseStock) => void;
}

export const SectorPerformanceSummary: React.FC<Props> = ({
  stock,
  allStocks = [],
  onSelectPeer
}) => {
  const { stocks: snapshotStocks, marketSummary, history30dMap } = useMarketSnapshot();

  const sectorPeers = useMemo(() => {
    const pool = allStocks.length > 0 ? allStocks : (snapshotStocks && snapshotStocks.length > 0 ? snapshotStocks : [stock]);
    const matched = pool.filter((s) => s.sector === stock.sector);
    return matched.length > 0 ? matched : [stock];
  }, [allStocks, snapshotStocks, stock]);

  const sectorAnalytics = useMemo(() => {
    const totalPeers = sectorPeers.length;
    const total1DChange = sectorPeers.reduce((sum, s) => sum + s.changePercent, 0);
    const avg1DChange = Math.round((total1DChange / totalPeers) * 100) / 100;

    // 30-day comparative returns from real LTP historical shards
    const stock30D = generate30DayPriceHistory(stock, history30dMap[stock.symbol]);
    const peer30DReturns = sectorPeers.map((s) => {
      const hist = generate30DayPriceHistory(s, history30dMap[s.symbol]);
      return hist.netChangePercent;
    });
    const avg30DChange = Math.round((peer30DReturns.reduce((a, b) => a + b, 0) / totalPeers) * 100) / 100;

    // Alpha spreads
    const alpha1D = Math.round((stock.changePercent - avg1DChange) * 100) / 100;
    const alpha30D = Math.round((stock30D.netChangePercent - avg30DChange) * 100) / 100;

    // Sector breadth
    const advancers = sectorPeers.filter((s) => s.changePercent > 0).length;
    const decliners = sectorPeers.filter((s) => s.changePercent < 0).length;
    const unchanged = sectorPeers.filter((s) => s.changePercent === 0).length;

    // Sector totals
    const sectorTotalTurnover = sectorPeers.reduce((sum, s) => sum + s.turnover, 0);
    const stockTurnoverShare = sectorTotalTurnover > 0 ? (stock.turnover / sectorTotalTurnover) * 100 : 100;

    const sectorTotalCapCrores = sectorPeers.reduce((sum, s) => sum + s.marketCapCrores, 0);

    // Sorted peers by 1D performance
    const sortedByChange = [...sectorPeers].sort((a, b) => b.changePercent - a.changePercent);
    const topGainer = sortedByChange[0];
    const stockRank = sortedByChange.findIndex((s) => s.symbol === stock.symbol) + 1;

    return {
      totalPeers,
      avg1DChange,
      avg30DChange,
      alpha1D,
      alpha30D,
      stock30DNetPercent: stock30D.netChangePercent,
      advancers,
      decliners,
      unchanged,
      sectorTotalTurnover,
      stockTurnoverShare: Math.round(stockTurnoverShare * 10) / 10,
      sectorTotalCapCrores,
      topGainer,
      stockRank
    };
  }, [sectorPeers, stock, history30dMap]);

  const sectorMeta = NEPSE_SECTORS[stock.sector];
  const isAlpha1DPositive = sectorAnalytics.alpha1D >= 0;
  const isAlpha30DPositive = sectorAnalytics.alpha30D >= 0;

  return (
    <div className="bg-stone-900/60 border border-stone-800 rounded-xl p-4 space-y-3 font-mono text-xs">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-stone-800/80 pb-2.5">
        <div className="flex items-center gap-2">
          <div
            className="w-7 h-7 rounded-lg flex items-center justify-center font-bold text-white shadow-sm"
            style={{ backgroundColor: sectorMeta ? `${sectorMeta.color}30` : '#0284c7', border: `1px solid ${sectorMeta ? sectorMeta.color : '#38bdf8'}` }}
          >
            <Building2 className="w-4 h-4" style={{ color: sectorMeta ? sectorMeta.color : '#38bdf8' }} />
          </div>
          <div>
            <h4 className="text-sm font-bold text-white font-sans flex items-center gap-1.5">
              <span>Sector Performance Summary</span>
              <span className="text-[10px] font-normal text-stone-400 font-mono">
                ({stock.sector})
              </span>
            </h4>
            <span className="text-[10px] text-stone-500 block">
              Relative growth benchmark across {sectorAnalytics.totalPeers} verified sector peers
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <span
            className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider"
            style={{
              backgroundColor: sectorMeta ? `${sectorMeta.color}20` : '#38bdf820',
              color: sectorMeta ? sectorMeta.color : '#38bdf8',
              border: `1px solid ${sectorMeta ? sectorMeta.color : '#38bdf8'}40`
            }}
          >
            Rank #{sectorAnalytics.stockRank} of {sectorAnalytics.totalPeers}
          </span>
        </div>
      </div>

      {/* Primary Comparative Spread Banner */}
      <div className="p-3 bg-stone-950/70 border border-stone-800/80 rounded-lg space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-stone-400 text-[11px] font-sans">
            Relative Sector Momentum Posture:
          </span>
          <span
            className={`px-2.5 py-0.5 rounded text-[10px] font-bold tracking-wider flex items-center gap-1 ${
              isAlpha1DPositive
                ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
            }`}
          >
            {isAlpha1DPositive ? <ArrowUpRight className="w-3 h-3" /> : <ArrowDownRight className="w-3 h-3" />}
            <span>
              {isAlpha1DPositive ? `Outperforming Sector (+${sectorAnalytics.alpha1D.toFixed(2)}%)` : `Trailing Sector (${sectorAnalytics.alpha1D.toFixed(2)}%)`}
            </span>
          </span>
        </div>

        {/* 2-Column Metric Comparison: 1-Day vs 30-Day Growth */}
        <div className="grid grid-cols-2 gap-2 text-xs">
          {/* 1-Day Comparison */}
          <div className="p-2.5 rounded bg-stone-900/60 border border-stone-800/60 space-y-1">
            <span className="text-[10px] text-stone-500 uppercase block font-bold">1-Day Growth</span>
            <div className="flex items-center justify-between">
              <span className="text-stone-300 text-[11px]">{stock.symbol}:</span>
              <span className={`font-bold tabular-nums ${stock.changePercent >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                {stock.changePercent >= 0 ? '+' : ''}{stock.changePercent.toFixed(2)}%
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-stone-500 text-[11px]">Sector Avg:</span>
              <span className="font-bold text-stone-200 tabular-nums">
                {sectorAnalytics.avg1DChange >= 0 ? '+' : ''}{sectorAnalytics.avg1DChange.toFixed(2)}%
              </span>
            </div>
            <div className="flex items-center justify-between pt-1 border-t border-stone-800/60 text-[10px]">
              <span className="text-stone-400">1D Spread:</span>
              <span className={`font-bold tabular-nums ${isAlpha1DPositive ? 'text-emerald-400' : 'text-amber-400'}`}>
                {isAlpha1DPositive ? '+' : ''}{sectorAnalytics.alpha1D.toFixed(2)}%
              </span>
            </div>
          </div>

          {/* 30-Day Comparison */}
          <div className="p-2.5 rounded bg-stone-900/60 border border-stone-800/60 space-y-1">
            <span className="text-[10px] text-stone-500 uppercase block font-bold">30-Day Trend</span>
            <div className="flex items-center justify-between">
              <span className="text-stone-300 text-[11px]">{stock.symbol}:</span>
              <span className={`font-bold tabular-nums ${sectorAnalytics.stock30DNetPercent >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                {sectorAnalytics.stock30DNetPercent >= 0 ? '+' : ''}{sectorAnalytics.stock30DNetPercent.toFixed(2)}%
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-stone-500 text-[11px]">Sector Avg:</span>
              <span className="font-bold text-stone-200 tabular-nums">
                {sectorAnalytics.avg30DChange >= 0 ? '+' : ''}{sectorAnalytics.avg30DChange.toFixed(2)}%
              </span>
            </div>
            <div className="flex items-center justify-between pt-1 border-t border-stone-800/60 text-[10px]">
              <span className="text-stone-400">30D Spread:</span>
              <span className={`font-bold tabular-nums ${isAlpha30DPositive ? 'text-emerald-400' : 'text-amber-400'}`}>
                {isAlpha30DPositive ? '+' : ''}{sectorAnalytics.alpha30D.toFixed(2)}%
              </span>
            </div>
          </div>
        </div>

        {/* Visual Benchmark Bar */}
        <div className="space-y-1 pt-1">
          <div className="flex items-center justify-between text-[10px] text-stone-400">
            <span>Visual Benchmark ({stock.symbol} vs Sector Avg vs NEPSE Index)</span>
          </div>
          <div className="grid grid-cols-3 gap-1.5 text-center text-[10px]">
            <div className="p-1 rounded bg-stone-900/80 border border-stone-800">
              <span className="text-stone-400 block text-[9px] uppercase">{stock.symbol}</span>
              <span className={`font-bold tabular-nums ${stock.changePercent >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                {stock.changePercent >= 0 ? '+' : ''}{stock.changePercent.toFixed(2)}%
              </span>
            </div>
            <div className="p-1 rounded bg-stone-900/80 border border-stone-800">
              <span className="text-stone-400 block text-[9px] uppercase">Sector Mean</span>
              <span className="font-bold text-stone-200 tabular-nums">
                {sectorAnalytics.avg1DChange >= 0 ? '+' : ''}{sectorAnalytics.avg1DChange.toFixed(2)}%
              </span>
            </div>
            <div className="p-1 rounded bg-stone-900/80 border border-stone-800">
              <span className="text-stone-400 block text-[9px] uppercase">NEPSE Index</span>
              <span className={`font-bold tabular-nums ${marketSummary.nepseChangePercent >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                {marketSummary.nepseChangePercent >= 0 ? '+' : ''}{marketSummary.nepseChangePercent.toFixed(2)}%
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Sector Breadth & Market Share Details */}
      <div className="grid grid-cols-2 gap-2 text-[11px]">
        {/* Sector Breadth (Advancers/Decliners) */}
        <div className="p-2.5 rounded-lg bg-stone-950/60 border border-stone-800/70 space-y-1">
          <span className="text-[10px] text-stone-400 uppercase font-bold block">
            Sector Breadth
          </span>
          <div className="flex items-center gap-2 text-xs">
            <span className="text-emerald-400 font-bold tabular-nums">{sectorAnalytics.advancers} Adv</span>
            <span className="text-stone-600">/</span>
            <span className="text-rose-400 font-bold tabular-nums">{sectorAnalytics.decliners} Dec</span>
            <span className="text-stone-600">/</span>
            <span className="text-stone-400 tabular-nums">{sectorAnalytics.unchanged} Unch</span>
          </div>
          <span className="text-[10px] text-stone-500 block">
            Top Gainer: <strong className="text-stone-300">{sectorAnalytics.topGainer.symbol} ({sectorAnalytics.topGainer.changePercent >= 0 ? '+' : ''}{sectorAnalytics.topGainer.changePercent.toFixed(2)}%)</strong>
          </span>
        </div>

        {/* Sector Turnover Share */}
        <div className="p-2.5 rounded-lg bg-stone-950/60 border border-stone-800/70 space-y-1">
          <span className="text-[10px] text-stone-400 uppercase font-bold block">
            Sector Turnover Share
          </span>
          <div className="flex items-center justify-between text-xs font-bold text-white tabular-nums">
            <span>{sectorAnalytics.stockTurnoverShare}%</span>
            <span className="text-[10px] font-normal text-stone-400">
              रू {(stock.turnover / 10000000).toFixed(2)} Cr
            </span>
          </div>
          <span className="text-[10px] text-stone-500 block">
            Total Sector Vol: <strong className="text-stone-300">रू {(sectorAnalytics.sectorTotalTurnover / 10000000).toFixed(1)} Cr</strong>
          </span>
        </div>
      </div>
    </div>
  );
};
