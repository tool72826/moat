import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import {
  ArrowUpRight,
  CandlestickChart,
  GitCompareArrows,
  Plus,
  RefreshCw,
  X
} from 'lucide-react';
import type { NepseStock } from '../../data/nepseData';
import type {
  CorrelationMatrixCell,
  LookbackWindowDays,
  WatchlistCorrelationMatrixPayload
} from '../../types/intelligenceCore';
import { formatNprCompact } from '../../services/intelligenceCoreService';

interface Props {
  watchlistSymbols: string[];
  stocks: NepseStock[];
  lookbackDays: LookbackWindowDays;
  onChangeLookbackDays: (days: LookbackWindowDays) => void;
  matrix: WatchlistCorrelationMatrixPayload | null;
  isLoading: boolean;
  error: string | null;
  onRetry: () => void;
  onToggleWatchlist?: (symbol: string) => void;
  onInspectTicker: (symbol: string) => void;
  onOpenChart: (symbol: string) => void;
}

const LOOKBACK_OPTIONS: LookbackWindowDays[] = [30, 60, 90, 130];

export const WatchlistCorrelationMatrix: React.FC<Props> = ({
  watchlistSymbols,
  stocks,
  lookbackDays,
  onChangeLookbackDays,
  matrix,
  isLoading,
  error,
  onRetry,
  onToggleWatchlist,
  onInspectTicker,
  onOpenChart
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [hoveredCell, setHoveredCell] = useState<CorrelationMatrixCell | null>(null);
  const [tickerToAdd, setTickerToAdd] = useState<string>('');

  const availableAddStocks = useMemo(() => {
    const pinnedSet = new Set(watchlistSymbols.map((s) => s.toUpperCase()));
    return stocks.filter((s) => !pinnedSet.has(s.symbol.toUpperCase())).slice(0, 120);
  }, [stocks, watchlistSymbols]);

  useEffect(() => {
    if (availableAddStocks.length > 0 && !availableAddStocks.some((s) => s.symbol === tickerToAdd)) {
      setTickerToAdd(availableAddStocks[0].symbol);
    }
  }, [availableAddStocks, tickerToAdd]);

  const assetMap = useMemo(() => {
    const m = new Map<string, WatchlistCorrelationMatrixPayload['assets'][number]>();
    (matrix?.assets || []).forEach((a) => m.set(a.symbol, a));
    return m;
  }, [matrix]);

  // Sorted pairwise off-diagonal relationships for analytical breakdown table
  const rankedPairs = useMemo(() => {
    if (!matrix || matrix.symbols.length < 2) return [];
    const pairs: Array<{
      symbolA: string;
      symbolB: string;
      sectorA: string;
      sectorB: string;
      correlation: number;
    }> = [];
    const syms = matrix.symbols;
    for (let i = 0; i < syms.length; i++) {
      for (let j = i + 1; j < syms.length; j++) {
        const found = matrix.cells.find(
          (c) => c.rowSymbol === syms[i] && c.colSymbol === syms[j]
        );
        if (found) {
          pairs.push({
            symbolA: syms[i],
            symbolB: syms[j],
            sectorA: assetMap.get(syms[i])?.sector || 'NEPSE',
            sectorB: assetMap.get(syms[j])?.sector || 'NEPSE',
            correlation: found.correlation
          });
        }
      }
    }
    return pairs.sort((a, b) => Math.abs(b.correlation) - Math.abs(a.correlation));
  }, [matrix, assetMap]);

  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl || !matrix || matrix.symbols.length < 2) return;

    const keys = matrix.symbols;
    const cellSize = Math.max(36, Math.min(58, Math.floor(520 / keys.length)));
    const margin = { top: 44, right: 16, bottom: 16, left: 74 };
    const innerWidth = Math.max(320, keys.length * cellSize);
    const innerHeight = Math.max(240, keys.length * cellSize);
    const svgWidth = innerWidth + margin.left + margin.right;
    const svgHeight = innerHeight + margin.top + margin.bottom;

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();
    svg.attr('viewBox', `0 0 ${svgWidth} ${svgHeight}`);

    const g = svg
      .append('g')
      .attr('transform', `translate(${margin.left},${margin.top})`);

    const x = d3
      .scaleBand<string>()
      .domain(keys)
      .range([0, innerWidth])
      .padding(0.08);

    const y = d3
      .scaleBand<string>()
      .domain(keys)
      .range([0, innerHeight])
      .padding(0.08);

    const colorScale = d3
      .scaleLinear<string>()
      .domain([-1, 0, 1])
      .range(['#e11d48', '#1c1917', '#10b981'])
      .clamp(true);

    // Column labels
    g.selectAll('.wl-col-label')
      .data(keys)
      .enter()
      .append('text')
      .attr('class', 'wl-col-label')
      .attr('x', (d) => (x(d) ?? 0) + x.bandwidth() / 2)
      .attr('y', -12)
      .attr('text-anchor', 'middle')
      .attr('fill', '#e7e5e4')
      .attr('font-size', keys.length > 10 ? '9.5px' : '10.5px')
      .attr('font-family', 'ui-monospace, SFMono-Regular, monospace')
      .attr('font-weight', '700')
      .text((d) => d);

    // Row labels
    g.selectAll('.wl-row-label')
      .data(keys)
      .enter()
      .append('text')
      .attr('class', 'wl-row-label')
      .attr('x', -10)
      .attr('y', (d) => (y(d) ?? 0) + y.bandwidth() / 2 + 4)
      .attr('text-anchor', 'end')
      .attr('fill', '#e7e5e4')
      .attr('font-size', keys.length > 10 ? '9.5px' : '10.5px')
      .attr('font-family', 'ui-monospace, SFMono-Regular, monospace')
      .attr('font-weight', '700')
      .style('cursor', 'pointer')
      .text((d) => d)
      .on('click', (_evt, sym) => onInspectTicker(sym));

    // Cells
    const cellGroups = g
      .selectAll('.wl-corr-cell')
      .data(matrix.cells)
      .enter()
      .append('g')
      .attr('class', 'wl-corr-cell')
      .style('cursor', 'pointer')
      .on('mouseenter', function (_event, d) {
        d3.select(this)
          .select('rect')
          .attr('stroke', '#38bdf8')
          .attr('stroke-width', 1.8);
        setHoveredCell(d);
      })
      .on('mouseleave', function (_event, d) {
        d3.select(this)
          .select('rect')
          .attr('stroke', d.isDiagonal ? '#44403c' : '#292524')
          .attr('stroke-width', 1);
        setHoveredCell(null);
      })
      .on('click', (_evt, d) => {
        onInspectTicker(d.rowSymbol);
      });

    cellGroups
      .append('rect')
      .attr('x', (d) => x(d.colSymbol) ?? 0)
      .attr('y', (d) => y(d.rowSymbol) ?? 0)
      .attr('width', x.bandwidth())
      .attr('height', y.bandwidth())
      .attr('rx', 4)
      .attr('fill', (d) => (d.isDiagonal ? '#292524' : colorScale(d.correlation)))
      .attr('stroke', (d) => (d.isDiagonal ? '#44403c' : '#292524'))
      .attr('stroke-width', 1);

    cellGroups
      .append('text')
      .attr('x', (d) => (x(d.colSymbol) ?? 0) + x.bandwidth() / 2)
      .attr('y', (d) => (y(d.rowSymbol) ?? 0) + y.bandwidth() / 2 + 4)
      .attr('text-anchor', 'middle')
      .attr('fill', (d) => {
        if (d.isDiagonal) return '#a8a29e';
        return Math.abs(d.correlation) >= 0.45 ? '#ffffff' : '#d6d3d1';
      })
      .attr('font-size', keys.length > 10 ? '9px' : '10.5px')
      .attr('font-family', 'ui-monospace, SFMono-Regular, monospace')
      .attr('font-weight', (d) => (d.isDiagonal ? '500' : '700'))
      .text((d) => `${d.correlation >= 0 && !d.isDiagonal ? '+' : ''}${d.correlation.toFixed(2)}`);

    g.append('text')
      .attr('x', -10)
      .attr('y', -12)
      .attr('text-anchor', 'end')
      .attr('fill', '#78716c')
      .attr('font-size', '9.5px')
      .attr('font-family', 'ui-monospace, SFMono-Regular, monospace')
      .text(`${matrix.lookbackDays}D ρ`);
  }, [matrix, onInspectTicker]);

  return (
    <div className="space-y-4">
      {/* Header & Watchlist/Lookback Bar */}
      <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-stone-800">
          <div className="flex items-center gap-2 min-w-0">
            <GitCompareArrows className="w-4 h-4 text-sky-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-white">
                Watchlist Pairwise Correlation Matrix
              </h2>
              <p className="text-xs text-stone-400">
                EWMA (λ=0.94) + crisis-tail pairwise log-return correlations over trailing {lookbackDays} NEPSE sessions
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Synchronized Historical Lookback Switcher */}
            <div className="flex items-center gap-1 p-1 bg-stone-950 border border-stone-800 rounded-md text-[11px] font-mono">
              {LOOKBACK_OPTIONS.map((days) => (
                <button
                  key={days}
                  type="button"
                  onClick={() => onChangeLookbackDays(days)}
                  className={`px-2.5 py-1 rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    lookbackDays === days
                      ? 'bg-sky-500/20 text-sky-300 font-semibold'
                      : 'text-stone-400 hover:text-stone-200'
                  }`}
                >
                  {days}D
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={onRetry}
              disabled={isLoading}
              title="Recalculate watchlist pairwise correlations"
              className="px-2.5 py-1.5 rounded bg-stone-950 hover:bg-stone-800 border border-stone-800 text-xs font-mono text-stone-200 inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin text-sky-400' : ''}`} />
              <span>Recalculate</span>
            </button>
          </div>
        </div>

        {/* Selected Watchlist Bar (Add / Unpin directly in Risk OS) */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-mono text-stone-400 mr-1">
              Selected Watchlist ({watchlistSymbols.length}):
            </span>
            {watchlistSymbols.map((sym) => (
              <button
                key={sym}
                type="button"
                onClick={() => onToggleWatchlist?.(sym)}
                title={onToggleWatchlist ? `Remove ${sym} from Watchlist` : sym}
                className="px-2 py-1 rounded bg-stone-950 hover:bg-stone-800 border border-stone-800 font-mono text-[11px] text-stone-200 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
              >
                <span>{sym}</span>
                {onToggleWatchlist && <X className="w-3 h-3 text-stone-500 hover:text-rose-400" />}
              </button>
            ))}
          </div>

          {onToggleWatchlist && availableAddStocks.length > 0 && (
            <div className="flex items-center gap-1.5 shrink-0">
              <select
                aria-label="Add NEPSE ticker to Watchlist"
                value={tickerToAdd}
                onChange={(e) => setTickerToAdd(e.target.value)}
                className="bg-stone-950 border border-stone-800 rounded px-2 py-1 text-xs font-mono text-white outline-none focus:border-sky-500"
              >
                {availableAddStocks.map((stk) => (
                  <option key={stk.symbol} value={stk.symbol}>
                    {stk.symbol} · {stk.sector}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => {
                  if (tickerToAdd) onToggleWatchlist(tickerToAdd);
                }}
                className="px-2.5 py-1 rounded bg-sky-500 hover:bg-sky-400 text-black font-mono font-semibold text-xs inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-3 h-3" />
                <span>Add to Watchlist</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Empty / Insufficient Watchlist Tickers State */}
      {watchlistSymbols.length < 2 ? (
        <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-10 text-center space-y-3">
          <div className="text-sm font-semibold text-white">
            Select at Least 2 Watchlist Assets
          </div>
          <p className="text-xs font-mono text-stone-400 max-w-md mx-auto">
            Your watchlist currently has {watchlistSymbols.length} asset. Add at least one more ticker above to calculate pairwise historical return correlations over the {lookbackDays}D lookback window.
          </p>
          {onToggleWatchlist && (
            <button
              type="button"
              onClick={() => {
                ['NABIL', 'UPPER', 'SHIVM', 'CHCL'].forEach((sym) => {
                  if (!watchlistSymbols.includes(sym)) onToggleWatchlist(sym);
                });
              }}
              className="px-3.5 py-1.5 rounded bg-sky-500 hover:bg-sky-400 text-black text-xs font-mono font-semibold cursor-pointer"
            >
              Load Starter 4-Stock Watchlist
            </button>
          )}
        </div>
      ) : error && !matrix ? (
        <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-6 space-y-3">
          <div className="text-sm font-semibold text-rose-400">Correlation Matrix Calculation Error</div>
          <p className="text-xs font-mono text-stone-400">{error}</p>
          <button
            type="button"
            onClick={onRetry}
            className="px-3 py-1.5 rounded bg-sky-500 hover:bg-sky-400 text-black text-xs font-mono font-semibold cursor-pointer"
          >
            Retry Calculation
          </button>
        </div>
      ) : !matrix && isLoading ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-20 bg-stone-900/60 border border-stone-800 rounded-lg animate-pulse" />
            ))}
          </div>
          <div className="h-80 bg-stone-900/60 border border-stone-800 rounded-lg flex items-center justify-center font-mono text-xs text-stone-400">
            Computing aligned {lookbackDays}D return vectors and pairwise EWMA correlation matrix...
          </div>
        </div>
      ) : matrix ? (
        <>
          {/* Summary KPI Strip */}
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
            <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-3.5">
              <div className="text-[11px] font-mono text-stone-400">Watchlist Universe · Window</div>
              <div className="mt-1 text-base font-mono font-semibold text-white tabular-nums">
                {matrix.symbols.length} Assets · {matrix.lookbackDays}D
              </div>
              <div className="mt-0.5 text-[11px] font-mono text-stone-400 tabular-nums">
                {matrix.sessionsAnalyzed} aligned sessions ({matrix.asOfDate})
              </div>
            </div>

            <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-3.5">
              <div className="text-[11px] font-mono text-stone-400">Avg Pairwise Correlation (ρ̄)</div>
              <div
                className={`mt-1 text-base font-mono font-semibold tabular-nums ${
                  matrix.avgPairwiseCorrelation >= 0.5
                    ? 'text-amber-300'
                    : matrix.avgPairwiseCorrelation <= 0.25
                    ? 'text-emerald-400'
                    : 'text-sky-300'
                }`}
              >
                {matrix.avgPairwiseCorrelation >= 0 ? '+' : ''}
                {matrix.avgPairwiseCorrelation.toFixed(2)}
              </div>
              <div className="mt-0.5 text-[11px] font-mono text-stone-400 tabular-nums">
                Diversification Index {matrix.diversificationScorePct.toFixed(0)} / 100
              </div>
            </div>

            <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-3.5">
              <div className="text-[11px] font-mono text-stone-400">Tightest Co-Movement Pair</div>
              <div className="mt-1 text-base font-mono font-semibold text-emerald-400 tabular-nums">
                {matrix.strongestPositivePair
                  ? `${matrix.strongestPositivePair.symbolA} ↔ ${matrix.strongestPositivePair.symbolB}`
                  : '—'}
              </div>
              <div className="mt-0.5 text-[11px] font-mono text-stone-400 tabular-nums">
                {matrix.strongestPositivePair
                  ? `ρ = +${matrix.strongestPositivePair.correlation.toFixed(2)}`
                  : 'Insufficient pairs'}
              </div>
            </div>

            <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-3.5">
              <div className="text-[11px] font-mono text-stone-400">Best Diversifier / Hedge Pair</div>
              <div className="mt-1 text-base font-mono font-semibold text-sky-300 tabular-nums">
                {matrix.weakestOrInversePair
                  ? `${matrix.weakestOrInversePair.symbolA} ↔ ${matrix.weakestOrInversePair.symbolB}`
                  : '—'}
              </div>
              <div className="mt-0.5 text-[11px] font-mono text-stone-400 tabular-nums">
                {matrix.weakestOrInversePair
                  ? `ρ = ${matrix.weakestOrInversePair.correlation >= 0 ? '+' : ''}${matrix.weakestOrInversePair.correlation.toFixed(2)}`
                  : 'Insufficient pairs'}
              </div>
            </div>
          </div>

          {/* Main D3 Heatmap + Asset Volatility & Pair Breakdown */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
            {/* D3 Correlation Heatmap */}
            <div className="xl:col-span-7 bg-stone-900/70 border border-stone-800 rounded-lg p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-stone-800">
                <h3 className="text-sm font-semibold text-white">
                  Pairwise Correlation Grid ({matrix.lookbackDays}D)
                </h3>
                <div className="flex items-center gap-2 text-[10px] font-mono text-stone-400 tabular-nums">
                  <span>Inverse (-1.0)</span>
                  <div className="flex items-center h-2.5 w-24 rounded overflow-hidden border border-stone-800">
                    <span className="flex-1 h-full bg-[#e11d48]" />
                    <span className="flex-1 h-full bg-[#7f1d1d]" />
                    <span className="flex-1 h-full bg-[#1c1917]" />
                    <span className="flex-1 h-full bg-[#065f46]" />
                    <span className="flex-1 h-full bg-[#10b981]" />
                  </div>
                  <span>Co-Moving (+1.0)</span>
                </div>
              </div>

              <div className="relative w-full overflow-x-auto">
                {isLoading && (
                  <div className="absolute inset-0 z-10 bg-stone-950/60 backdrop-blur-[1px] flex items-center justify-center font-mono text-xs text-sky-300">
                    Recalculating {lookbackDays}D pairwise correlations...
                  </div>
                )}
                <svg
                  ref={svgRef}
                  className="w-full max-w-[680px] mx-auto select-none"
                  role="img"
                  aria-label="Pairwise correlation heatmap for selected watchlist securities"
                />
              </div>

              <div className="pt-2 border-t border-stone-800/80 text-[11px] font-mono text-stone-300 tabular-nums">
                {hoveredCell ? (
                  <span>
                    <strong className="text-white">
                      {hoveredCell.rowSymbol} ↔ {hoveredCell.colSymbol}
                    </strong>
                    {' · '}
                    Pairwise ρ ={' '}
                    <span
                      className={
                        hoveredCell.correlation >= 0.55
                          ? 'text-emerald-400 font-semibold'
                          : hoveredCell.correlation < 0
                          ? 'text-rose-400 font-semibold'
                          : 'text-sky-300 font-semibold'
                      }
                    >
                      {hoveredCell.correlation >= 0 ? '+' : ''}
                      {hoveredCell.correlation.toFixed(2)}
                    </span>
                    {!hoveredCell.isDiagonal && (
                      <>
                        {' · '}
                        <span className="text-stone-400">
                          {assetMap.get(hoveredCell.rowSymbol)?.sector} vs{' '}
                          {assetMap.get(hoveredCell.colSymbol)?.sector}
                        </span>
                      </>
                    )}
                  </span>
                ) : (
                  <span className="text-stone-400">
                    Hover any pair cell to inspect sector pairing · Click any ticker or cell to inspect dossier
                  </span>
                )}
              </div>
            </div>

            {/* Ranked Pairwise Table + Watchlist Asset Vol/Beta */}
            <div className="xl:col-span-5 space-y-4">
              <div className="bg-stone-900/70 border border-stone-800 rounded-lg overflow-hidden">
                <div className="px-4 py-3 border-b border-stone-800">
                  <h3 className="text-sm font-semibold text-white">Pairwise Strength Ranking</h3>
                  <p className="text-xs text-stone-400">
                    Sorted by absolute correlation strength |ρ| over {matrix.lookbackDays}D
                  </p>
                </div>
                <div className="max-h-72 overflow-y-auto divide-y divide-stone-800/70">
                  {rankedPairs.map((pair) => {
                    const highPositive = pair.correlation >= 0.55;
                    const negativeHedge = pair.correlation < 0;
                    return (
                      <div
                        key={`${pair.symbolA}-${pair.symbolB}`}
                        className="px-4 py-2 flex items-center justify-between gap-2 text-xs hover:bg-stone-800/35"
                      >
                        <div className="min-w-0">
                          <div className="font-mono font-semibold text-white">
                            {pair.symbolA} ↔ {pair.symbolB}
                          </div>
                          <div className="text-[11px] text-stone-400 truncate">
                            {pair.sectorA} · {pair.sectorB}
                          </div>
                        </div>
                        <div className="font-mono tabular-nums text-right shrink-0">
                          <div
                            className={`font-semibold ${
                              highPositive
                                ? 'text-emerald-400'
                                : negativeHedge
                                ? 'text-rose-400'
                                : 'text-stone-200'
                            }`}
                          >
                            {pair.correlation >= 0 ? '+' : ''}
                            {pair.correlation.toFixed(2)}
                          </div>
                          <div className="text-[10px] text-stone-500">
                            {highPositive
                              ? 'Clustered'
                              : negativeHedge
                              ? 'Hedge'
                              : 'Diversified'}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="bg-stone-900/70 border border-stone-800 rounded-lg overflow-hidden">
                <div className="px-4 py-3 border-b border-stone-800">
                  <h3 className="text-sm font-semibold text-white">Watchlist Asset Telemetry</h3>
                </div>
                <div className="max-h-60 overflow-y-auto divide-y divide-stone-800/70">
                  {matrix.assets.map((asset) => (
                    <div
                      key={asset.symbol}
                      className="px-4 py-2 flex items-center justify-between gap-2 text-xs hover:bg-stone-800/35"
                    >
                      <div className="min-w-0">
                        <div className="font-mono font-semibold text-white">
                          {asset.symbol}{' '}
                          <span className="text-[11px] font-normal text-stone-400">
                            रू {asset.ltp.toFixed(1)}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono text-stone-400 tabular-nums truncate">
                          Vol {asset.annualVolPct.toFixed(1)}% · β {asset.betaToNepse.toFixed(2)} · ADTV{' '}
                          {formatNprCompact(asset.adtv20dNpr)}
                        </div>
                      </div>
                      <div className="inline-flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => onInspectTicker(asset.symbol)}
                          title={`Inspect ${asset.symbol}`}
                          className="p-1 rounded bg-stone-800 hover:bg-stone-700 text-stone-200 cursor-pointer"
                        >
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenChart(asset.symbol)}
                          title={`Open ${asset.symbol} Chart`}
                          className="p-1 rounded bg-stone-800 hover:bg-stone-700 text-sky-300 cursor-pointer"
                        >
                          <CandlestickChart className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
};
