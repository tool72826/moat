import React, { useMemo, useState, useRef, useEffect } from 'react';
import * as d3 from 'd3';
import { GitCompare, Search, X, RotateCcw } from 'lucide-react';
import type { NepseStock } from '../../data/nepseData';
import {
  computeMultiTickerRegimeCorrelation,
  CorrelationCellResult,
  MultiTickerCorrelationResult,
  REGIME_IDS,
  REGIME_META,
  RegimeId,
  RegimeInferenceRecord,
  RegimeInputBar
} from '../../utils/regimeMarkovModel';
import { fetchBackendCorrelationMatrix } from '../../services/quantMathClient';

interface RegimeCorrelationHeatmapProps {
  targetStock: NepseStock;
  targetRecord: RegimeInferenceRecord;
  allStocks: NepseStock[];
  historyMap: Record<string, RegimeInputBar[]>;
  onSelectPeer?: (stock: NepseStock) => void;
}

type CorrelationMode = 'regimes' | 'peers';

function pickDefaultPeers(targetStock: NepseStock, allStocks: NepseStock[]): string[] {
  const targetSym = targetStock.symbol.toUpperCase();
  const sameSector = [...allStocks]
    .filter((s) => s.symbol.toUpperCase() !== targetSym && s.sector === targetStock.sector && s.ltp > 0)
    .sort((a, b) => b.turnover - a.turnover)
    .map((s) => s.symbol.toUpperCase());

  if (sameSector.length >= 4) {
    return sameSector.slice(0, 4);
  }

  const broader = [...allStocks]
    .filter((s) => s.symbol.toUpperCase() !== targetSym && !sameSector.includes(s.symbol.toUpperCase()) && s.ltp > 0)
    .sort((a, b) => b.turnover - a.turnover)
    .map((s) => s.symbol.toUpperCase());

  return [...sameSector, ...broader].slice(0, 4);
}

function describeCorrelationStrength(r: number | null): { label: string; colorClass: string } {
  if (r === null) return { label: 'Insufficient Overlap', colorClass: 'text-stone-400' };
  if (r >= 0.65) return { label: 'Strong Co-Movement', colorClass: 'text-emerald-400' };
  if (r >= 0.30) return { label: 'Moderate Positive Link', colorClass: 'text-emerald-300' };
  if (r > -0.30) return { label: 'Weak / Independent', colorClass: 'text-stone-300' };
  if (r > -0.65) return { label: 'Moderate Inverse Link', colorClass: 'text-rose-300' };
  return { label: 'Strong Inverse Move', colorClass: 'text-rose-400' };
}

export const RegimeCorrelationHeatmap: React.FC<RegimeCorrelationHeatmapProps> = ({
  targetStock,
  targetRecord,
  allStocks,
  historyMap,
  onSelectPeer
}) => {
  const targetSym = targetStock.symbol.toUpperCase();

  const [mode, setMode] = useState<CorrelationMode>('regimes');
  const [selectedPeers, setSelectedPeers] = useState<string[]>(() =>
    pickDefaultPeers(targetStock, allStocks)
  );
  const [peerSearch, setPeerSearch] = useState('');
  const [hoveredCell, setHoveredCell] = useState<CorrelationCellResult | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  // Re-seed sector peers cleanly whenever the inspected stock changes
  useEffect(() => {
    setSelectedPeers(pickDefaultPeers(targetStock, allStocks));
    setHoveredCell(null);
    setPeerSearch('');
  }, [targetSym, targetStock.sector]);

  const localCorrelationResult = useMemo(() => {
    return computeMultiTickerRegimeCorrelation(
      targetSym,
      targetRecord.timeline,
      selectedPeers,
      historyMap,
      allStocks
    );
  }, [targetSym, targetRecord.timeline, selectedPeers, historyMap, allStocks]);

  const [serverCorrelationResult, setServerCorrelationResult] =
    useState<MultiTickerCorrelationResult | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchBackendCorrelationMatrix(targetSym, selectedPeers, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted && res?.result) {
          setServerCorrelationResult(res.result);
        }
      })
      .catch(() => {
        // Silent fallback to local calculation
      });
    return () => controller.abort();
  }, [targetSym, selectedPeers]);

  const correlationResult =
    serverCorrelationResult && serverCorrelationResult.tickers[0] === targetSym
      ? serverCorrelationResult
      : localCorrelationResult;

  const searchMatches = useMemo(() => {
    const q = peerSearch.trim().toUpperCase();
    if (!q) return [];
    const selectedSet = new Set([targetSym, ...selectedPeers]);
    return allStocks
      .filter(
        (s) =>
          !selectedSet.has(s.symbol.toUpperCase()) &&
          (s.symbol.toUpperCase().includes(q) || s.name.toUpperCase().includes(q))
      )
      .sort((a, b) => b.turnover - a.turnover)
      .slice(0, 6);
  }, [peerSearch, allStocks, targetSym, selectedPeers]);

  const addPeer = (sym: string) => {
    const upper = sym.trim().toUpperCase();
    if (!upper || upper === targetSym) return;
    setSelectedPeers((prev) => {
      if (prev.includes(upper)) return prev;
      return [...prev.slice(0, 5), upper];
    });
    setPeerSearch('');
  };

  const removePeer = (sym: string) => {
    setSelectedPeers((prev) => prev.filter((p) => p !== sym));
  };

  // Render interactive D3 Correlation Heatmap
  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl) return;

    const rowKeys = correlationResult.tickers;
    const colKeys = mode === 'regimes' ? REGIME_IDS : correlationResult.tickers;
    const cells =
      mode === 'regimes'
        ? correlationResult.peerVsRegimeCells
        : correlationResult.peerVsPeerCells;

    const cellHeight = 34;
    const margin = {
      top: 34,
      right: 12,
      bottom: 12,
      left: 78
    };
    const svgWidth = 540;
    const innerWidth = svgWidth - margin.left - margin.right;
    const innerHeight = Math.max(96, rowKeys.length * cellHeight);
    const svgHeight = innerHeight + margin.top + margin.bottom;

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();
    svg.attr('viewBox', `0 0 ${svgWidth} ${svgHeight}`);

    const g = svg
      .append('g')
      .attr('transform', `translate(${margin.left},${margin.top})`);

    const x = d3
      .scaleBand<string>()
      .domain(colKeys)
      .range([0, innerWidth])
      .padding(0.08);

    const y = d3
      .scaleBand<string>()
      .domain(rowKeys)
      .range([0, innerHeight])
      .padding(0.10);

    const colorScale = d3
      .scaleLinear<string>()
      .domain([-1, 0, 1])
      .range(['#e11d48', '#1c1917', '#10b981'])
      .clamp(true);

    // Column Headers
    g.selectAll('.corr-col-label')
      .data(colKeys)
      .enter()
      .append('text')
      .attr('class', 'corr-col-label')
      .attr('x', (d) => (x(d) ?? 0) + x.bandwidth() / 2)
      .attr('y', -11)
      .attr('text-anchor', 'middle')
      .attr('fill', (d) =>
        mode === 'regimes'
          ? REGIME_META[d as RegimeId].hex
          : d === targetSym
          ? '#fbbf24'
          : '#d6d3d1'
      )
      .attr('font-size', '10px')
      .attr('font-family', 'ui-monospace, SFMono-Regular, monospace')
      .attr('font-weight', '700')
      .text((d) =>
        mode === 'regimes' ? REGIME_META[d as RegimeId].shortLabel : d
      );

    // Row Headers
    g.selectAll('.corr-row-label')
      .data(rowKeys)
      .enter()
      .append('text')
      .attr('class', 'corr-row-label')
      .attr('x', -8)
      .attr('y', (d) => (y(d) ?? 0) + y.bandwidth() / 2 + 3.5)
      .attr('text-anchor', 'end')
      .attr('fill', (d) => (d === targetSym ? '#fbbf24' : '#e7e5e4'))
      .attr('font-size', '10.5px')
      .attr('font-family', 'ui-monospace, SFMono-Regular, monospace')
      .attr('font-weight', (d) => (d === targetSym ? '800' : '600'))
      .style('cursor', (d) => (d !== targetSym && onSelectPeer ? 'pointer' : 'default'))
      .text((d) => (d === targetSym ? `▸ ${d}` : d))
      .on('click', (_event, d) => {
        if (d !== targetSym && onSelectPeer) {
          const found = allStocks.find((s) => s.symbol.toUpperCase() === d);
          if (found) onSelectPeer(found);
        }
      });

    // Cells
    const cellGroups = g
      .selectAll('.corr-cell')
      .data(cells)
      .enter()
      .append('g')
      .attr('class', 'corr-cell')
      .style('cursor', 'pointer')
      .on('mouseenter', function (_event, d) {
        d3.select(this)
          .select('rect')
          .attr('stroke', '#fbbf24')
          .attr('stroke-width', 1.8);
        setHoveredCell(d);
      })
      .on('mouseleave', function (_event, d) {
        d3.select(this)
          .select('rect')
          .attr('stroke', d.row === targetSym ? '#f59e0b55' : '#292524')
          .attr('stroke-width', 1);
      });

    cellGroups
      .append('rect')
      .attr('x', (d) => x(d.col) ?? 0)
      .attr('y', (d) => y(d.row) ?? 0)
      .attr('width', x.bandwidth())
      .attr('height', y.bandwidth())
      .attr('rx', 4)
      .attr('fill', (d) => (d.r === null ? '#141416' : colorScale(d.r)))
      .attr('stroke', (d) => (d.row === targetSym ? '#f59e0b55' : '#292524'))
      .attr('stroke-width', 1);

    cellGroups
      .append('text')
      .attr('x', (d) => (x(d.col) ?? 0) + x.bandwidth() / 2)
      .attr('y', (d) => (y(d.row) ?? 0) + y.bandwidth() / 2 + 4)
      .attr('text-anchor', 'middle')
      .attr('fill', (d) => {
        if (d.r === null) return '#78716c';
        return Math.abs(d.r) >= 0.45 ? '#ffffff' : '#d6d3d1';
      })
      .attr('font-size', '10.5px')
      .attr('font-family', 'ui-monospace, SFMono-Regular, monospace')
      .attr('font-weight', (d) => (d.row === d.col ? '700' : '600'))
      .text((d) => (d.r === null ? '—' : `${d.r >= 0 ? '+' : ''}${d.r.toFixed(2)}`));

    g.append('text')
      .attr('x', -8)
      .attr('y', -11)
      .attr('text-anchor', 'end')
      .attr('fill', '#78716c')
      .attr('font-size', '9px')
      .attr('font-family', 'ui-monospace, SFMono-Regular, monospace')
      .text(mode === 'regimes' ? 'Ticker \\ State' : 'Return r');
  }, [correlationResult, mode, targetSym, allStocks, onSelectPeer]);

  const hoveredStrength = hoveredCell ? describeCorrelationStrength(hoveredCell.r) : null;

  return (
    <div className="p-3 bg-stone-950 border border-stone-800 rounded-lg space-y-3">
      {/* Header + Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <GitCompare className="w-3.5 h-3.5 text-sky-400 shrink-0" />
          <h4 className="text-xs font-semibold text-stone-200">
            D3 Multi-Ticker Regime Correlation Matrix
          </h4>
        </div>

        <div className="flex items-center gap-1 p-0.5 bg-stone-900 border border-stone-800 rounded text-[10px] font-mono">
          <button
            type="button"
            onClick={() => {
              setMode('regimes');
              setHoveredCell(null);
            }}
            className={`px-2 py-0.5 rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              mode === 'regimes'
                ? 'bg-sky-500 text-black font-bold'
                : 'text-stone-400 hover:text-white'
            }`}
          >
            Peers × 6 Regimes
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('peers');
              setHoveredCell(null);
            }}
            className={`px-2 py-0.5 rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              mode === 'peers'
                ? 'bg-sky-500 text-black font-bold'
                : 'text-stone-400 hover:text-white'
            }`}
          >
            Peer × Peer Returns
          </button>
        </div>
      </div>

      {/* Multi-Ticker Basket Builder */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
          <span className="px-2 py-1 rounded bg-amber-500/15 border border-amber-500/40 text-amber-300 font-bold whitespace-nowrap shrink-0">
            {targetSym} (Target)
          </span>
          {selectedPeers.map((sym) => (
            <button
              key={sym}
              type="button"
              onClick={() => removePeer(sym)}
              title={`Remove ${sym} from comparison`}
              className="px-2 py-1 rounded bg-stone-900 hover:bg-stone-800 border border-stone-700 text-stone-200 flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <span>{sym}</span>
              <X className="w-3 h-3 text-stone-400 hover:text-rose-400" />
            </button>
          ))}
          <button
            type="button"
            onClick={() => setSelectedPeers(pickDefaultPeers(targetStock, allStocks))}
            title="Reset to top sector peers"
            className="px-2 py-1 rounded bg-stone-950 hover:bg-stone-900 border border-stone-800 text-stone-400 hover:text-stone-200 flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Sector Peers</span>
          </button>
        </div>

        {/* Add Peer Search Box */}
        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-2 text-stone-500 pointer-events-none" />
          <input
            type="text"
            value={peerSearch}
            onChange={(e) => setPeerSearch(e.target.value)}
            placeholder="Add any NEPSE ticker to correlate (up to 6 peers)..."
            className="w-full bg-stone-900/80 border border-stone-800 rounded-md pl-8 pr-3 py-1.5 text-[11px] font-mono text-stone-100 placeholder-stone-500 outline-none focus:border-sky-500/60"
          />
          {searchMatches.length > 0 && (
            <div className="absolute left-0 right-0 top-full mt-1 z-20 bg-stone-900 border border-stone-700 rounded-lg shadow-xl overflow-hidden max-h-48 overflow-y-auto">
              {searchMatches.map((m) => (
                <button
                  key={m.symbol}
                  type="button"
                  onClick={() => addPeer(m.symbol)}
                  className="w-full px-3 py-1.5 text-left text-[11px] font-mono hover:bg-stone-800 flex items-center justify-between border-b border-stone-800/60 last:border-b-0 cursor-pointer"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-bold text-sky-300">{m.symbol}</span>
                    <span className="text-stone-400 truncate">{m.name}</span>
                  </div>
                  <span className="text-stone-400 tabular-nums shrink-0">{m.sector}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* D3 Correlation Heatmap SVG */}
      <div className="w-full overflow-x-auto">
        <svg
          ref={svgRef}
          className="w-full h-auto block select-none"
          role="img"
          aria-label={`Multi-ticker correlation heatmap for ${targetSym}`}
        />
      </div>

      {/* Interactive Cell Hover Readout */}
      <div className="p-2.5 rounded bg-stone-900/70 border border-stone-800 text-[11px] font-mono tabular-nums space-y-1">
        {hoveredCell ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span className="font-bold text-white">{hoveredCell.row}</span>
                <span className="text-stone-500">vs</span>
                <span
                  className={`font-bold ${
                    mode === 'regimes'
                      ? REGIME_META[hoveredCell.col as RegimeId].colorClass
                      : 'text-sky-300'
                  }`}
                >
                  {mode === 'regimes'
                    ? `${targetSym} ${REGIME_META[hoveredCell.col as RegimeId].shortLabel} Prob.`
                    : `${hoveredCell.col} Daily Return`}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className={hoveredStrength?.colorClass}>
                  r = {hoveredCell.r === null ? '—' : `${hoveredCell.r >= 0 ? '+' : ''}${hoveredCell.r.toFixed(2)}`}
                </span>
                <span className="text-stone-400">({hoveredCell.n}d overlap)</span>
              </div>
            </div>
            <p className="text-[11px] font-sans text-stone-300 leading-snug">
              {hoveredCell.r === null
                ? 'Not enough overlapping price sessions to measure correlation.'
                : mode === 'regimes'
                ? `${hoveredStrength?.label}: When ${hoveredCell.row} moves higher on daily returns, ${targetSym}'s ${REGIME_META[hoveredCell.col as RegimeId].shortLabel} probability ${
                    hoveredCell.r >= 0.25
                      ? 'tends to rise alongside it.'
                      : hoveredCell.r <= -0.25
                      ? 'tends to move in the opposite direction.'
                      : 'shows little consistent link.'
                  }`
                : `${hoveredStrength?.label}: ${hoveredCell.row} and ${hoveredCell.col} ${
                    hoveredCell.r >= 0.3
                      ? 'usually climb and dip on the same trading days.'
                      : hoveredCell.r <= -0.3
                      ? 'tend to offset each other in opposite directions.'
                      : 'mostly trade independently day to day.'
                  }`}
            </p>
          </>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 text-stone-400">
            <span>Hover any cell to inspect exact correlation score &amp; investor takeaway</span>
            <span className="text-stone-300">Scale: -1.00 Rose · 0.00 Neutral · +1.00 Emerald</span>
          </div>
        )}
      </div>

      {/* Investor Guide for Multi-Ticker Correlation */}
      <div className="p-2.5 rounded bg-stone-900/40 border border-stone-800/80 text-[11px] font-sans text-stone-300 leading-relaxed space-y-1">
        <div className="font-semibold text-stone-200">
          How to Read Cross-Ticker Return Correlations
        </div>
        <p className="text-stone-400">
          <strong className="text-stone-200">Peers × 6 Regimes</strong> reveals whether peer stocks gain or retreat while {targetSym} occupies Accumulation, Breakout, Markup, or Sideways phases. Switch to{' '}
          <strong className="text-stone-200">Peer × Peer Returns</strong> to spot tickers that rally in lockstep (+0.65 to +1.00) versus independent diversifiers (near 0.00 or negative).
        </p>
      </div>
    </div>
  );
};
