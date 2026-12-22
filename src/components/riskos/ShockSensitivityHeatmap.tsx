import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import { Flame, RefreshCw } from 'lucide-react';
import type {
  ShockSensitivityAssetRow,
  ShockSensitivityCell,
  ShockSensitivityMatrixPayload,
  StressScenarioPresetId
} from '../../types/intelligenceCore';
import { formatNprCompact } from '../../services/intelligenceCoreService';

type HeatmapMetricMode = 'p5TailDrawdownPct' | 'expectedDrawdownPct' | 'tailLossNpr';

interface Props {
  matrix: ShockSensitivityMatrixPayload | null;
  isLoading: boolean;
  error: string | null;
  activeScenarioId: StressScenarioPresetId;
  onRetry: () => void;
  onSelectScenarioColumn?: (scenarioId: StressScenarioPresetId) => void;
}

export const ShockSensitivityHeatmap: React.FC<Props> = ({
  matrix,
  isLoading,
  error,
  activeScenarioId,
  onRetry,
  onSelectScenarioColumn
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [metricMode, setMetricMode] = useState<HeatmapMetricMode>('p5TailDrawdownPct');
  const [hoveredCell, setHoveredCell] = useState<{
    cell: ShockSensitivityCell;
    asset: ShockSensitivityAssetRow;
  } | null>(null);

  const assetMap = useMemo(() => {
    const map = new Map<string, ShockSensitivityAssetRow>();
    (matrix?.assetClasses || []).forEach((a) => map.set(a.assetClass, a));
    return map;
  }, [matrix]);

  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl || !matrix || matrix.assetClasses.length === 0 || matrix.scenarios.length === 0) {
      return;
    }

    const rowKeys = matrix.assetClasses.map((a) => a.assetClass);
    const colKeys = matrix.scenarios.map((s) => s.id);

    const rowHeight = 42;
    const margin = { top: 48, right: 16, bottom: 18, left: 175 };
    const svgWidth = Math.max(760, margin.left + margin.right + colKeys.length * 108);
    const innerWidth = svgWidth - margin.left - margin.right;
    const innerHeight = Math.max(120, rowKeys.length * rowHeight);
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
      .padding(0.14);

    // Calibrated drawdown severity color scale (percentage scale: -30% severe crimson to +4% emerald)
    const pctColorScale = d3
      .scaleLinear<string>()
      .domain([-28, -16, -8, -2, 0, 5])
      .range(['#881337', '#be123c', '#b45309', '#44403c', '#1c1917', '#065f46'])
      .clamp(true);

    // Column Headers (Scenarios)
    const colGroups = g
      .selectAll('.shock-col-header')
      .data(matrix.scenarios)
      .enter()
      .append('g')
      .attr('class', 'shock-col-header')
      .attr('transform', (d) => `translate(${(x(d.id) ?? 0) + x.bandwidth() / 2}, 0)`)
      .style('cursor', onSelectScenarioColumn ? 'pointer' : 'default')
      .on('click', (_evt, d) => {
        if (onSelectScenarioColumn && d.id !== 'CUSTOM') {
          onSelectScenarioColumn(d.id);
        }
      });

    colGroups
      .append('text')
      .attr('y', -22)
      .attr('text-anchor', 'middle')
      .attr('fill', (d) => (d.id === activeScenarioId ? '#38bdf8' : '#e7e5e4'))
      .attr('font-size', '11px')
      .attr('font-family', 'ui-monospace, SFMono-Regular, monospace')
      .attr('font-weight', (d) => (d.id === activeScenarioId ? '700' : '600'))
      .text((d) => d.shortLabel);

    colGroups
      .append('text')
      .attr('y', -8)
      .attr('text-anchor', 'middle')
      .attr('fill', '#78716c')
      .attr('font-size', '9.5px')
      .attr('font-family', 'ui-monospace, SFMono-Regular, monospace')
      .text((d) => `${d.marketShockPct >= 0 ? '+' : ''}${d.marketShockPct}% · ${d.rateShockBps >= 0 ? '+' : ''}${d.rateShockBps}bp`);

    // Row Headers (Asset Class / Sector + Weight)
    const rowGroups = g
      .selectAll('.shock-row-header')
      .data(matrix.assetClasses)
      .enter()
      .append('g')
      .attr('class', 'shock-row-header')
      .attr('transform', (d) => `translate(-10, ${(y(d.assetClass) ?? 0) + y.bandwidth() / 2})`);

    rowGroups
      .append('text')
      .attr('y', -1)
      .attr('text-anchor', 'end')
      .attr('fill', (d) => (d.isAggregate ? '#38bdf8' : '#f5f5f4'))
      .attr('font-size', '11px')
      .attr('font-family', 'ui-monospace, SFMono-Regular, monospace')
      .attr('font-weight', (d) => (d.isAggregate ? '700' : '600'))
      .text((d) => (d.assetClass.length > 22 ? `${d.assetClass.slice(0, 21)}…` : d.assetClass));

    rowGroups
      .append('text')
      .attr('y', 11)
      .attr('text-anchor', 'end')
      .attr('fill', '#78716c')
      .attr('font-size', '9.5px')
      .attr('font-family', 'ui-monospace, SFMono-Regular, monospace')
      .text((d) => `${d.weightPct.toFixed(1)}% · ${formatNprCompact(d.marketValueNpr)}`);

    // Hairline separator above Total Portfolio aggregate row
    const aggRow = matrix.assetClasses.find((a) => a.isAggregate);
    if (aggRow) {
      const aggY = (y(aggRow.assetClass) ?? 0) - 3;
      g.append('line')
        .attr('x1', -margin.left + 12)
        .attr('x2', innerWidth)
        .attr('y1', aggY)
        .attr('y2', aggY)
        .attr('stroke', '#44403c')
        .attr('stroke-dasharray', '3 3');
    }

    // Active scenario column subtle frame highlight
    if (colKeys.includes(activeScenarioId)) {
      g.append('rect')
        .attr('x', (x(activeScenarioId) ?? 0) - 2)
        .attr('y', -2)
        .attr('width', x.bandwidth() + 4)
        .attr('height', innerHeight + 4)
        .attr('rx', 6)
        .attr('fill', 'none')
        .attr('stroke', '#38bdf8')
        .attr('stroke-opacity', 0.45)
        .attr('stroke-width', 1.2);
    }

    // Drawdown Cells
    const cellGroups = g
      .selectAll('.shock-cell')
      .data(matrix.cells)
      .enter()
      .append('g')
      .attr('class', 'shock-cell')
      .style('cursor', onSelectScenarioColumn ? 'pointer' : 'default')
      .on('mouseenter', function (_event, d) {
        d3.select(this)
          .select('rect')
          .attr('stroke', '#fbbf24')
          .attr('stroke-width', 1.6);
        const asset = assetMap.get(d.assetClass);
        if (asset) {
          setHoveredCell({ cell: d, asset });
        }
      })
      .on('mouseleave', function (_event, d) {
        const isAgg = assetMap.get(d.assetClass)?.isAggregate;
        d3.select(this)
          .select('rect')
          .attr('stroke', isAgg ? '#0284c7' : '#292524')
          .attr('stroke-width', 1);
        setHoveredCell(null);
      })
      .on('click', (_event, d) => {
        if (onSelectScenarioColumn && d.scenarioId !== 'CUSTOM') {
          onSelectScenarioColumn(d.scenarioId);
        }
      });

    cellGroups
      .append('rect')
      .attr('x', (d) => x(d.scenarioId) ?? 0)
      .attr('y', (d) => y(d.assetClass) ?? 0)
      .attr('width', x.bandwidth())
      .attr('height', y.bandwidth())
      .attr('rx', 4)
      .attr('fill', (d) => {
        const pctForColor =
          metricMode === 'expectedDrawdownPct' ? d.expectedDrawdownPct : d.p5TailDrawdownPct;
        return pctColorScale(pctForColor);
      })
      .attr('stroke', (d) => (assetMap.get(d.assetClass)?.isAggregate ? '#0284c7' : '#292524'))
      .attr('stroke-width', 1);

    cellGroups
      .append('text')
      .attr('x', (d) => (x(d.scenarioId) ?? 0) + x.bandwidth() / 2)
      .attr('y', (d) => (y(d.assetClass) ?? 0) + y.bandwidth() / 2 + 4)
      .attr('text-anchor', 'middle')
      .attr('fill', (d) => {
        const pct = metricMode === 'expectedDrawdownPct' ? d.expectedDrawdownPct : d.p5TailDrawdownPct;
        return pct <= -6 ? '#ffffff' : '#e7e5e4';
      })
      .attr('font-size', '11px')
      .attr('font-family', 'ui-monospace, SFMono-Regular, monospace')
      .attr('font-weight', (d) => (assetMap.get(d.assetClass)?.isAggregate ? '700' : '600'))
      .text((d) => {
        if (metricMode === 'tailLossNpr') {
          return formatNprCompact(d.tailLossNpr);
        }
        const val =
          metricMode === 'expectedDrawdownPct' ? d.expectedDrawdownPct : d.p5TailDrawdownPct;
        return `${val >= 0 ? '+' : ''}${val.toFixed(1)}%`;
      });

    // Corner axis label
    g.append('text')
      .attr('x', -10)
      .attr('y', -14)
      .attr('text-anchor', 'end')
      .attr('fill', '#78716c')
      .attr('font-size', '10px')
      .attr('font-family', 'ui-monospace, SFMono-Regular, monospace')
      .text('Asset Class / Weight');
  }, [matrix, metricMode, activeScenarioId, assetMap, onSelectScenarioColumn]);

  return (
    <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-2.5 border-b border-stone-800">
        <div className="flex items-center gap-2 min-w-0">
          <Flame className="w-4 h-4 text-rose-400 shrink-0" />
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-white">
              Shock Sensitivity Heatmap
            </h3>
            <p className="text-xs text-stone-400">
              {matrix
                ? `Sector drawdown matrix across ${matrix.scenarios.length} NEPSE stress regimes · ν=${matrix.studentTDof} · ${matrix.lookbackDays}D vol · ${matrix.horizonDays}D horizon`
                : 'Portfolio drawdown potential across asset classes & macro stress scenarios'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-stone-950 border border-stone-800 rounded-md text-[11px] font-mono">
            <button
              type="button"
              onClick={() => setMetricMode('p5TailDrawdownPct')}
              className={`px-2.5 py-1 rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                metricMode === 'p5TailDrawdownPct'
                  ? 'bg-stone-800 text-rose-300 font-semibold'
                  : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              P5 Tail (%)
            </button>
            <button
              type="button"
              onClick={() => setMetricMode('expectedDrawdownPct')}
              className={`px-2.5 py-1 rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                metricMode === 'expectedDrawdownPct'
                  ? 'bg-stone-800 text-amber-300 font-semibold'
                  : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              Median (%)
            </button>
            <button
              type="button"
              onClick={() => setMetricMode('tailLossNpr')}
              className={`px-2.5 py-1 rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                metricMode === 'tailLossNpr'
                  ? 'bg-stone-800 text-sky-300 font-semibold'
                  : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              Tail P&amp;L (NPR)
            </button>
          </div>

          <button
            type="button"
            onClick={onRetry}
            disabled={isLoading}
            title="Refresh multi-scenario shock sensitivity matrix"
            className="p-1.5 rounded bg-stone-950 hover:bg-stone-800 border border-stone-800 text-stone-400 hover:text-white cursor-pointer shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin text-sky-400' : ''}`} />
          </button>
        </div>
      </div>

      {error && !matrix && (
        <div className="p-4 rounded bg-rose-500/10 border border-rose-500/30 flex items-center justify-between gap-3 text-xs font-mono text-rose-300">
          <span>{error}</span>
          <button
            type="button"
            onClick={onRetry}
            className="px-3 py-1 rounded bg-rose-500/20 hover:bg-rose-500/30 text-white cursor-pointer shrink-0"
          >
            Retry Heatmap
          </button>
        </div>
      )}

      {!matrix && isLoading && (
        <div className="h-56 bg-stone-950/60 border border-stone-800 rounded flex items-center justify-center text-xs font-mono text-stone-400">
          Running multi-scenario Student-t Monte Carlo sensitivity sweep...
        </div>
      )}

      {matrix && (
        <>
          <div className="relative w-full overflow-x-auto">
            {isLoading && (
              <div className="absolute inset-0 z-10 bg-stone-950/55 backdrop-blur-[1px] flex items-center justify-center text-xs font-mono text-sky-300">
                Updating scenario sensitivity grid...
              </div>
            )}
            <svg
              ref={svgRef}
              className="w-full min-w-[680px] select-none"
              role="img"
              aria-label="Shock Sensitivity Heatmap across NEPSE asset classes and stress scenarios"
            />
          </div>

          {/* Interactive Inspector & Severity Scale Legend */}
          <div className="pt-2 border-t border-stone-800/80 flex flex-wrap items-center justify-between gap-3 text-[11px] font-mono">
            {hoveredCell ? (
              <div className="text-stone-200 tabular-nums">
                <strong className="text-white">{hoveredCell.asset.assetClass}</strong>
                {' · '}
                <span className="text-sky-300">{hoveredCell.cell.scenarioLabel}</span>
                {' · '}
                Median{' '}
                <span className={hoveredCell.cell.expectedDrawdownPct < 0 ? 'text-amber-300' : 'text-emerald-400'}>
                  {hoveredCell.cell.expectedDrawdownPct >= 0 ? '+' : ''}
                  {hoveredCell.cell.expectedDrawdownPct.toFixed(2)}%
                </span>
                {' · '}
                P5 Tail{' '}
                <span className="text-rose-400">
                  {hoveredCell.cell.p5TailDrawdownPct.toFixed(2)}% ({formatNprCompact(hoveredCell.cell.tailLossNpr)})
                </span>
                {' · '}
                -10% Circuit Freq{' '}
                <span className="text-stone-300">{hoveredCell.cell.circuitLockProbPct.toFixed(1)}%</span>
              </div>
            ) : (
              <div className="text-stone-400">
                Hover any cell for P5 tail NPR impact · Click a scenario column to apply it to the Stress Panel
              </div>
            )}

            <div className="flex items-center gap-2 text-[10px] text-stone-400 tabular-nums shrink-0">
              <span>Severe (-25%)</span>
              <div className="flex items-center h-2.5 w-28 rounded overflow-hidden border border-stone-800">
                <span className="flex-1 h-full bg-[#881337]" />
                <span className="flex-1 h-full bg-[#be123c]" />
                <span className="flex-1 h-full bg-[#b45309]" />
                <span className="flex-1 h-full bg-[#44403c]" />
                <span className="flex-1 h-full bg-[#1c1917]" />
                <span className="flex-1 h-full bg-[#065f46]" />
              </div>
              <span>Resilient (+5%)</span>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
