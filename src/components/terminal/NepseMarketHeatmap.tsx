import React, { useMemo, useState } from 'react';
import {
  Flame,
  TrendingUp,
  TrendingDown,
  Layers,
  Eye,
  BarChart3,
  CandlestickChart,
  ChevronDown,
  ChevronUp
} from 'lucide-react';
import { NepseStock, NEPSE_SECTORS, NepseSector } from '../../data/nepseData';
import {
  computeStock30DayVolatility,
  computeUniverseVolatility,
  VOLATILITY_HEATMAP_LEGEND,
  type StockVolatilityProfile
} from '../../utils/volatilityCalculator';

interface Props {
  stocks: NepseStock[];
  onSelectStock: (stock: NepseStock) => void;
  onOpenChart?: (symbol: string) => void;
  selectedSector?: string;
  onSectorChange?: (sector: string) => void;
  activeSymbol?: string | null;
  hideSectorBar?: boolean;
}

type HeatmapMode = 'performance' | 'volatility';
type SizingMetric = 'market_cap' | 'turnover' | 'volume' | 'change_percent';

export const NepseMarketHeatmap: React.FC<Props> = ({
  stocks,
  onSelectStock,
  onOpenChart,
  selectedSector: controlledSector,
  onSectorChange,
  activeSymbol = null,
  hideSectorBar = false
}) => {
  const [heatmapMode, setHeatmapMode] = useState<HeatmapMode>('performance');
  const [sizingMetric, setSizingMetric] = useState<SizingMetric>('market_cap');
  const [internalSector, setInternalSector] = useState<string>('ALL');
  const [hoveredSymbol, setHoveredSymbol] = useState<string | null>(null);
  const [expandedAllSectors, setExpandedAllSectors] = useState(false);

  const selectedSector = controlledSector !== undefined ? controlledSector : internalSector;
  const setSelectedSector = (sec: string) => {
    if (onSectorChange) {
      onSectorChange(sec);
    } else {
      setInternalSector(sec);
    }
  };

  const universeVol = useMemo(() => computeUniverseVolatility(stocks), [stocks]);
  const sectorOptions = useMemo(() => ['ALL', ...Object.keys(NEPSE_SECTORS)], []);

  const getMetricNumeric = (s: NepseStock): number => {
    switch (sizingMetric) {
      case 'market_cap':
        return Math.max(1, s.marketCapCrores || 1);
      case 'turnover':
        return Math.max(1, s.turnover || 1);
      case 'volume':
        return Math.max(1, s.volume || 1);
      case 'change_percent':
        return Math.max(0.25, Math.abs(s.changePercent));
    }
  };

  const formatMetricLabel = (s: NepseStock): string => {
    switch (sizingMetric) {
      case 'market_cap':
        return s.marketCapCrores > 0 ? `रू ${(s.marketCapCrores / 100).toFixed(1)} Arba` : 'N/A';
      case 'turnover':
        return s.turnover >= 10_000_000
          ? `रू ${(s.turnover / 10_000_000).toFixed(2)} Cr`
          : `रू ${(s.turnover / 100_000).toFixed(1)} L`;
      case 'volume':
        return `${s.volume.toLocaleString()} sh`;
      case 'change_percent':
        return `${s.changePercent >= 0 ? '+' : ''}${s.changePercent.toFixed(2)}%`;
    }
  };

  const sectorClusters = useMemo(() => {
    const filtered =
      selectedSector === 'ALL' ? stocks : stocks.filter((s) => s.sector === selectedSector);

    const bySector = new Map<string, NepseStock[]>();
    for (const st of filtered) {
      const list = bySector.get(st.sector) || [];
      list.push(st);
      bySector.set(st.sector, list);
    }

    return Array.from(bySector.entries())
      .map(([sector, items]) => {
        const sorted = [...items].sort((a, b) => getMetricNumeric(b) - getMetricNumeric(a));
        const totalTurnoverCr = sorted.reduce((acc, s) => acc + s.turnover, 0) / 10_000_000;
        const avgChange =
          sorted.length > 0
            ? sorted.reduce((acc, s) => acc + s.changePercent, 0) / sorted.length
            : 0;
        const totalWeight = sorted.reduce((acc, s) => acc + getMetricNumeric(s), 0);
        return {
          sector,
          items: sorted,
          totalTurnoverCr,
          avgChange,
          totalWeight
        };
      })
      .sort((a, b) => b.totalWeight - a.totalWeight);
  }, [stocks, selectedSector, sizingMetric]);

  const visibleClusters = useMemo(() => {
    if (selectedSector !== 'ALL' || expandedAllSectors) return sectorClusters;
    return sectorClusters.slice(0, 4);
  }, [sectorClusters, selectedSector, expandedAllSectors]);

  const hoveredStock = useMemo(
    () => (hoveredSymbol ? stocks.find((s) => s.symbol === hoveredSymbol) || null : null),
    [stocks, hoveredSymbol]
  );

  const hoveredVol: StockVolatilityProfile | null = useMemo(() => {
    if (!hoveredStock) return null;
    return universeVol.profiles.get(hoveredStock.symbol) || computeStock30DayVolatility(hoveredStock);
  }, [hoveredStock, universeVol.profiles]);

  const getPerformanceTileStyle = (chg: number, isActive: boolean) => {
    const activeRing = isActive ? 'ring-1 ring-sky-400 border-sky-400' : '';
    if (chg >= 4) return `bg-emerald-500/25 border-emerald-500/50 text-emerald-100 hover:border-emerald-300 ${activeRing}`;
    if (chg > 0) return `bg-emerald-500/12 border-emerald-500/30 text-emerald-200 hover:border-emerald-400 ${activeRing}`;
    if (chg <= -4) return `bg-rose-500/25 border-rose-500/50 text-rose-100 hover:border-rose-300 ${activeRing}`;
    if (chg < 0) return `bg-rose-500/12 border-rose-500/30 text-rose-200 hover:border-rose-400 ${activeRing}`;
    return `bg-stone-900/80 border-stone-800 text-stone-200 hover:border-stone-600 ${activeRing}`;
  };

  return (
    <div className="space-y-3">
      {/* Unified Heatmap Control Bar */}
      <div className="p-3.5 rounded-lg bg-stone-950/90 border border-stone-800 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <Layers className="w-4 h-4 text-sky-400" />
              <span>Interactive Sector Heatmap</span>
              <span className="text-xs font-mono font-normal text-stone-400 tabular-nums">
                · {stocks.length} matched securities
              </span>
            </h2>
            <p className="text-xs text-stone-400 mt-0.5">
              Click any tile to focus the side inspector or click the chart icon to open the slide-over technical drawer.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Heatmap Mode Toggle */}
            <div className="flex items-center gap-1 p-1 bg-stone-900 border border-stone-800 rounded-lg text-xs font-mono">
              <button
                type="button"
                onClick={() => setHeatmapMode('performance')}
                className={`px-2.5 py-1 rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                  heatmapMode === 'performance'
                    ? 'bg-sky-500 text-black font-bold'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                <BarChart3 className="w-3.5 h-3.5" />
                <span>1D Price Action</span>
              </button>
              <button
                type="button"
                onClick={() => setHeatmapMode('volatility')}
                className={`px-2.5 py-1 rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                  heatmapMode === 'volatility'
                    ? 'bg-rose-500 text-black font-bold'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                <Flame className="w-3.5 h-3.5" />
                <span>30D Volatility Risk</span>
              </button>
            </div>

            {/* Sizing Metric Selector */}
            <div className="flex items-center gap-1 p-1 bg-stone-900 border border-stone-800 rounded-lg text-xs font-mono">
              {(
                [
                  { id: 'market_cap', label: 'Mkt Cap' },
                  { id: 'turnover', label: 'Turnover' },
                  { id: 'volume', label: 'Volume' },
                  { id: 'change_percent', label: '1D %' }
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setSizingMetric(m.id)}
                  className={`px-2 py-1 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    sizingMetric === m.id
                      ? 'bg-stone-800 text-white font-bold'
                      : 'text-stone-400 hover:text-stone-200'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Summary Strip & Legend */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-stone-800/80 text-xs font-mono">
          {heatmapMode === 'volatility' ? (
            <div className="flex flex-wrap items-center gap-4">
              {VOLATILITY_HEATMAP_LEGEND.map((tier) => (
                <div key={tier.tier} className="flex items-center gap-1.5 text-[11px]">
                  <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: tier.color }} />
                  <span className="text-stone-200 font-semibold">{tier.label}</span>
                  <span className="text-stone-500">({tier.range})</span>
                </div>
              ))}
              <span className="text-stone-400 tabular-nums">
                Mean 30D Vol: <strong className="text-amber-300">{universeVol.marketMeanStdDev.toFixed(1)}%</strong>
              </span>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-4 text-[11px] text-stone-400 tabular-nums">
              <span className="flex items-center gap-1.5 text-emerald-400">
                <TrendingUp className="w-3.5 h-3.5" />
                <span>Gainers: {stocks.filter((s) => s.changePercent > 0).length}</span>
              </span>
              <span className="flex items-center gap-1.5 text-rose-400">
                <TrendingDown className="w-3.5 h-3.5" />
                <span>Losers: {stocks.filter((s) => s.changePercent < 0).length}</span>
              </span>
              <span>Unchanged: {stocks.filter((s) => s.changePercent === 0).length}</span>
            </div>
          )}

          {hoveredStock && hoveredVol && (
            <div className="flex items-center gap-2.5 text-[11px] text-stone-200 tabular-nums">
              <span className="font-bold text-white">{hoveredStock.symbol}</span>
              <span>रू {hoveredStock.ltp.toFixed(1)}</span>
              <span className={hoveredStock.changePercent >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                {hoveredStock.changePercent >= 0 ? '+' : ''}
                {hoveredStock.changePercent.toFixed(2)}%
              </span>
              <span className="text-stone-400">
                {hoveredVol.volBasis === 'INSUFFICIENT_DATA'
                  ? 'Vol: INSUFFICIENT_DATA'
                  : hoveredVol.isRangeProxy
                  ? '52W range proxy: '
                  : 'Vol: '}
                {hoveredVol.volBasis !== 'INSUFFICIENT_DATA' && (
                  <strong style={{ color: hoveredVol.colorHex }}>{hoveredVol.stdDev30D.toFixed(1)}%</strong>
                )}
                {hoveredVol.flat_session_pct !== null && (
                  <span className="ml-1.5 text-[10px] text-stone-500">
                    (flat {hoveredVol.flat_session_pct.toFixed(1)}%)
                  </span>
                )}
              </span>
            </div>
          )}
        </div>

        {!hideSectorBar && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            {sectorOptions.map((sec) => (
              <button
                key={sec}
                type="button"
                onClick={() => setSelectedSector(sec)}
                className={`whitespace-nowrap shrink-0 px-2.5 py-1 text-xs rounded transition-colors cursor-pointer ${
                  selectedSector === sec
                    ? 'bg-sky-500/20 text-sky-300 border border-sky-500/50 font-semibold'
                    : 'bg-stone-900/60 text-stone-400 hover:text-stone-200 border border-stone-800/80'
                }`}
              >
                {sec}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Sector Heatmap Clusters */}
      {visibleClusters.length === 0 ? (
        <div className="rounded-lg bg-stone-950/90 border border-stone-800 p-6 text-center text-xs font-mono text-stone-400">
          No securities in heatmap match the active screener filter.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {visibleClusters.map((cluster) => {
            const sectorMeta = NEPSE_SECTORS[cluster.sector as NepseSector];
            const maxWeightInSector = Math.max(1, getMetricNumeric(cluster.items[0]));
            const displayedItems = selectedSector === 'ALL' ? cluster.items.slice(0, 14) : cluster.items;

            return (
              <div
                key={cluster.sector}
                className="rounded-lg bg-stone-950/90 border border-stone-800 p-3 space-y-2.5"
              >
                {/* Cluster Header */}
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-stone-800/80">
                  <button
                    type="button"
                    onClick={() => setSelectedSector(selectedSector === cluster.sector ? 'ALL' : cluster.sector)}
                    className="flex items-center gap-2 min-w-0 hover:text-sky-300 transition-colors cursor-pointer"
                    title="Filter both Heatmap and Inline Screener by this sector"
                  >
                    <span
                      className="w-2.5 h-2.5 rounded-sm shrink-0"
                      style={{ backgroundColor: sectorMeta?.color || '#38bdf8' }}
                    />
                    <h3 className="text-xs font-bold text-white truncate">{cluster.sector}</h3>
                    <span className="text-[11px] font-mono text-stone-400 tabular-nums">
                      · {cluster.items.length} issues
                    </span>
                  </button>

                  <div className="flex items-center gap-3 text-[11px] font-mono tabular-nums">
                    <span className="text-stone-400">
                      Turn: <strong className="text-stone-200">रू {cluster.totalTurnoverCr.toFixed(1)} Cr</strong>
                    </span>
                    <span className={cluster.avgChange >= 0 ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
                      Avg {cluster.avgChange >= 0 ? '+' : ''}
                      {cluster.avgChange.toFixed(2)}%
                    </span>
                  </div>
                </div>

                {/* Proportional Flex Tile Grid */}
                <div className="flex flex-wrap gap-1.5">
                  {displayedItems.map((stock) => {
                    const weight = getMetricNumeric(stock);
                    const ratio = weight / maxWeightInSector;
                    const basisPercent = Math.max(18, Math.min(46, Math.round(18 + ratio * 26)));
                    const vol = universeVol.profiles.get(stock.symbol) || computeStock30DayVolatility(stock);
                    const isPositive = stock.changePercent >= 0;
                    const isActive = activeSymbol === stock.symbol;

                    const volStyle =
                      heatmapMode === 'volatility'
                        ? {
                            backgroundColor: `${vol.colorHex}1F`,
                            borderColor: isActive ? '#38bdf8' : `${vol.colorHex}66`
                          }
                        : undefined;

                    return (
                      <div
                        key={stock.symbol}
                        onClick={() => onSelectStock(stock)}
                        onMouseEnter={() => setHoveredSymbol(stock.symbol)}
                        onMouseLeave={() => setHoveredSymbol((prev) => (prev === stock.symbol ? null : prev))}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onSelectStock(stock);
                          }
                        }}
                        style={{
                          flexGrow: Math.max(1, Math.round(ratio * 4)),
                          flexBasis: `${basisPercent}%`,
                          ...(volStyle || {})
                        }}
                        className={`group relative text-left p-2 rounded-md border transition-colors cursor-pointer min-w-[112px] ${
                          heatmapMode === 'performance'
                            ? getPerformanceTileStyle(stock.changePercent, isActive)
                            : 'text-stone-100 hover:brightness-110'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1 font-mono">
                          <span className="font-bold text-xs text-white truncate">{stock.symbol}</span>
                          <div className="flex items-center gap-1 shrink-0">
                            {onOpenChart && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenChart(stock.symbol);
                                }}
                                title={`Open ${stock.symbol} Slide-Over Chart Drawer`}
                                className="p-0.5 rounded bg-black/35 hover:bg-sky-500 text-stone-300 hover:text-black opacity-75 group-hover:opacity-100 transition-colors cursor-pointer"
                              >
                                <CandlestickChart className="w-3 h-3" />
                              </button>
                            )}
                            {heatmapMode === 'volatility' ? (
                              <span
                                className="text-[11px] font-bold tabular-nums shrink-0"
                                style={{ color: vol.colorHex }}
                                title={vol.volBasisLabel}
                              >
                                {vol.volBasis === 'INSUFFICIENT_DATA'
                                  ? 'N/A'
                                  : `${vol.stdDev30D.toFixed(1)}%${vol.isRangeProxy ? ' (52W proxy)' : ''}`}
                              </span>
                            ) : (
                              <span
                                className={`text-[11px] font-bold tabular-nums shrink-0 ${
                                  isPositive ? 'text-emerald-300' : 'text-rose-300'
                                }`}
                              >
                                {isPositive ? '+' : ''}
                                {stock.changePercent.toFixed(2)}%
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center justify-between gap-1 mt-1 text-[10px] font-mono text-stone-300 tabular-nums">
                          <span>रू {stock.ltp.toFixed(1)}</span>
                          <span className="text-stone-400 truncate">
                            {heatmapMode === 'volatility' ? vol.riskTier : formatMetricLabel(stock)}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {selectedSector === 'ALL' && cluster.items.length > 14 && (
                  <div className="flex items-center justify-between pt-0.5 text-[11px] font-mono text-stone-400">
                    <span>Top 14 of {cluster.items.length} issues</span>
                    <button
                      type="button"
                      onClick={() => setSelectedSector(cluster.sector)}
                      className="text-sky-400 hover:text-sky-300 flex items-center gap-1 cursor-pointer"
                    >
                      <Eye className="w-3 h-3" />
                      <span>Scope Sector ({cluster.items.length})</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {selectedSector === 'ALL' && sectorClusters.length > 4 && (
        <div className="flex justify-center">
          <button
            type="button"
            onClick={() => setExpandedAllSectors((v) => !v)}
            className="px-3 py-1 rounded bg-stone-900 hover:bg-stone-800 border border-stone-800 text-xs font-mono text-stone-300 inline-flex items-center gap-1.5 cursor-pointer"
          >
            {expandedAllSectors ? (
              <>
                <ChevronUp className="w-3.5 h-3.5 text-sky-400" />
                <span>Show Top 4 Sectors</span>
              </>
            ) : (
              <>
                <ChevronDown className="w-3.5 h-3.5 text-sky-400" />
                <span>Expand All {sectorClusters.length} Sectors in Heatmap</span>
              </>
            )}
          </button>
        </div>
      )}
    </div>
  );
};
