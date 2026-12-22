import React, { useMemo, useState, useRef, useEffect } from 'react';
import * as d3 from 'd3';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine
} from 'recharts';
import { Activity, Layers, BarChart3, LineChart as LineChartIcon, Clock } from 'lucide-react';
import type { NepseStock } from '../../data/nepseData';
import type { SymbolFloorsheetFlowMetric } from '../../services/institutionalSmartMoney';
import {
  computeStockRegimeModel,
  REGIME_IDS,
  REGIME_META,
  RegimeId,
  RegimeInputBar,
  RegimeInferenceRecord
} from '../../utils/regimeMarkovModel';
import { RegimeCorrelationHeatmap } from './RegimeCorrelationHeatmap';
import { fetchBackendRegimeModel } from '../../services/quantMathClient';

interface RegimeAnalysisPanelProps {
  stock: NepseStock;
  historyBars: RegimeInputBar[];
  flowMetric?: SymbolFloorsheetFlowMetric | null;
  brokersMasked?: boolean;
  compact?: boolean;
  allStocks?: NepseStock[];
  historyMap?: Record<string, RegimeInputBar[]>;
  onSelectPeerStock?: (stock: NepseStock) => void;
  onInspectFullProof?: () => void;
}

interface HoveredMatrixCell {
  from: RegimeId;
  to: RegimeId;
  prob1D: number;
  prob5D: number;
  isActiveRow: boolean;
}

export const RegimeAnalysisPanel: React.FC<RegimeAnalysisPanelProps> = ({
  stock,
  historyBars,
  flowMetric = null,
  brokersMasked = false,
  compact = false,
  allStocks = [],
  historyMap = {},
  onSelectPeerStock,
  onInspectFullProof
}) => {
  const [visibleRegimes, setVisibleRegimes] = useState<Set<RegimeId>>(
    () => new Set(REGIME_IDS)
  );
  const [matrixHorizon, setMatrixHorizon] = useState<'1D' | '5D'>('1D');
  const [hoveredCell, setHoveredCell] = useState<HoveredMatrixCell | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const localRecord: RegimeInferenceRecord = useMemo(() => {
    return computeStockRegimeModel(stock, historyBars, flowMetric, brokersMasked);
  }, [stock, historyBars, flowMetric, brokersMasked]);

  const [serverRecord, setServerRecord] = useState<RegimeInferenceRecord | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setServerRecord(null);
    fetchBackendRegimeModel(stock.symbol, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted && res?.record) {
          setServerRecord(res.record);
        }
      })
      .catch(() => {
        // Silent fallback to local TypeScript model if offline
      });
    return () => controller.abort();
  }, [stock.symbol]);

  const record = serverRecord && serverRecord.symbol === stock.symbol.toUpperCase() ? serverRecord : localRecord;

  const toggleRegimeLine = (rid: RegimeId) => {
    setVisibleRegimes((prev) => {
      const next = new Set(prev);
      if (next.has(rid)) {
        if (next.size > 1) next.delete(rid);
      } else {
        next.add(rid);
      }
      return next;
    });
  };

  // 30-Session Probability Curves (0..100%)
  const line30Data = useMemo(() => {
    return record.timeline.map((pt) => ({
      date: pt.date.length >= 10 ? pt.date.slice(5) : pt.date,
      fullDate: pt.date,
      price: pt.price,
      regimeLabel: REGIME_META[pt.regime].shortLabel,
      ACCUMULATION: Number(((pt.posteriorProbs.ACCUMULATION ?? 0) * 100).toFixed(1)),
      BREAKOUT: Number((pt.posteriorProbs.BREAKOUT * 100).toFixed(1)),
      MARKUP: Number((pt.posteriorProbs.MARKUP * 100).toFixed(1)),
      SIDEWAYS: Number((pt.posteriorProbs.SIDEWAYS * 100).toFixed(1)),
      DISTRIBUTION: Number((pt.posteriorProbs.DISTRIBUTION * 100).toFixed(1)),
      BREAKDOWN: Number((pt.posteriorProbs.BREAKDOWN * 100).toFixed(1))
    }));
  }, [record.timeline]);

  // Last 10 Sessions + Forward Markov Transitions (T+1 and T+5) Stacked Probabilities
  const bar10Data = useMemo(() => {
    const tail10 = record.timeline.slice(-10).map((pt) => ({
      slot: pt.date.length >= 10 ? pt.date.slice(5) : pt.date,
      kind: 'HIST',
      priceLabel: `रू ${pt.price.toFixed(1)}`,
      ACCUMULATION: Number(((pt.posteriorProbs.ACCUMULATION ?? 0) * 100).toFixed(1)),
      BREAKOUT: Number((pt.posteriorProbs.BREAKOUT * 100).toFixed(1)),
      MARKUP: Number((pt.posteriorProbs.MARKUP * 100).toFixed(1)),
      SIDEWAYS: Number((pt.posteriorProbs.SIDEWAYS * 100).toFixed(1)),
      DISTRIBUTION: Number((pt.posteriorProbs.DISTRIBUTION * 100).toFixed(1)),
      BREAKDOWN: Number((pt.posteriorProbs.BREAKDOWN * 100).toFixed(1))
    }));

    const appendForecast = (slot: string, probs: Record<RegimeId, number>) => ({
      slot,
      kind: 'FORECAST',
      priceLabel: 'Markov Forecast',
      ACCUMULATION: Number(((probs.ACCUMULATION ?? 0) * 100).toFixed(1)),
      BREAKOUT: Number((probs.BREAKOUT * 100).toFixed(1)),
      MARKUP: Number((probs.MARKUP * 100).toFixed(1)),
      SIDEWAYS: Number((probs.SIDEWAYS * 100).toFixed(1)),
      DISTRIBUTION: Number((probs.DISTRIBUTION * 100).toFixed(1)),
      BREAKDOWN: Number((probs.BREAKDOWN * 100).toFixed(1))
    });

    return [
      ...tail10,
      appendForecast('T+1', record.forecast1D),
      appendForecast('T+5', record.forecast5D)
    ];
  }, [record.timeline, record.forecast1D, record.forecast5D]);

  // Interactive D3 6x6 Markov Transition Probability Heatmap
  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl) return;

    const rows =
      matrixHorizon === '1D' ? record.transitionMatrix : record.transitionMatrix5D;
    const altRows =
      matrixHorizon === '1D' ? record.transitionMatrix5D : record.transitionMatrix;

    const svgWidth = compact ? 388 : 536;
    const svgHeight = compact ? 270 : 300;
    const margin = {
      top: 32,
      right: 12,
      bottom: 10,
      left: compact ? 86 : 104
    };
    const innerWidth = svgWidth - margin.left - margin.right;
    const innerHeight = svgHeight - margin.top - margin.bottom;

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();
    svg.attr('viewBox', `0 0 ${svgWidth} ${svgHeight}`);

    const g = svg
      .append('g')
      .attr('transform', `translate(${margin.left},${margin.top})`);

    const labels = REGIME_IDS.map((id) => REGIME_META[id].shortLabel);

    const x = d3
      .scaleBand<RegimeId>()
      .domain(REGIME_IDS)
      .range([0, innerWidth])
      .padding(0.08);

    const y = d3
      .scaleBand<RegimeId>()
      .domain(REGIME_IDS)
      .range([0, innerHeight])
      .padding(0.08);

    const colorScale = d3
      .scaleLinear<string>()
      .domain([0, 0.2, 0.45, 0.75])
      .range(['#111318', '#1e3a5f', '#0f766e', '#10b981'])
      .clamp(true);

    // Column Headers ("To")
    g.selectAll('.col-label')
      .data(REGIME_IDS)
      .enter()
      .append('text')
      .attr('class', 'col-label')
      .attr('x', (d) => (x(d) ?? 0) + x.bandwidth() / 2)
      .attr('y', -10)
      .attr('text-anchor', 'middle')
      .attr('fill', (d) => REGIME_META[d].hex)
      .attr('font-size', compact ? '9.5px' : '10.5px')
      .attr('font-family', 'ui-monospace, SFMono-Regular, monospace')
      .attr('font-weight', '700')
      .text((d) => REGIME_META[d].shortLabel);

    // Row Headers ("From")
    g.selectAll('.row-label')
      .data(REGIME_IDS)
      .enter()
      .append('text')
      .attr('class', 'row-label')
      .attr('x', -8)
      .attr('y', (d) => (y(d) ?? 0) + y.bandwidth() / 2 + 3.5)
      .attr('text-anchor', 'end')
      .attr('fill', (d) =>
        d === record.currentRegime ? '#fbbf24' : REGIME_META[d].hex
      )
      .attr('font-size', compact ? '9.5px' : '10.5px')
      .attr('font-family', 'ui-monospace, SFMono-Regular, monospace')
      .attr('font-weight', (d) => (d === record.currentRegime ? '800' : '600'))
      .text((d, idx) =>
        d === record.currentRegime ? `▸ ${labels[idx]}` : labels[idx]
      );

    interface CellDatum {
      from: RegimeId;
      to: RegimeId;
      val: number;
      prob1D: number;
      prob5D: number;
    }

    const cells: CellDatum[] = [];
    for (let rIdx = 0; rIdx < rows.length; rIdx++) {
      const r = rows[rIdx];
      const alt = altRows[rIdx];
      for (const col of REGIME_IDS) {
        const val = r.probs[col];
        const p1 = matrixHorizon === '1D' ? val : alt.probs[col];
        const p5 = matrixHorizon === '5D' ? val : alt.probs[col];
        cells.push({
          from: r.from,
          to: col,
          val,
          prob1D: p1,
          prob5D: p5
        });
      }
    }

    const cellGroup = g
      .selectAll('.matrix-cell')
      .data(cells)
      .enter()
      .append('g')
      .attr('class', 'matrix-cell')
      .style('cursor', 'pointer')
      .on('mouseenter', function (_event, d) {
        d3.select(this)
          .select('rect')
          .attr('stroke', '#fbbf24')
          .attr('stroke-width', 1.8);
        setHoveredCell({
          from: d.from,
          to: d.to,
          prob1D: d.prob1D,
          prob5D: d.prob5D,
          isActiveRow: d.from === record.currentRegime
        });
      })
      .on('mouseleave', function (_event, d) {
        d3.select(this)
          .select('rect')
          .attr(
            'stroke',
            d.from === record.currentRegime ? '#f59e0b80' : '#292524'
          )
          .attr('stroke-width', d.from === record.currentRegime ? 1.2 : 1);
      });

    cellGroup
      .append('rect')
      .attr('x', (d) => x(d.to) ?? 0)
      .attr('y', (d) => y(d.from) ?? 0)
      .attr('width', x.bandwidth())
      .attr('height', y.bandwidth())
      .attr('rx', 4)
      .attr('fill', (d) => colorScale(d.val))
      .attr('stroke', (d) =>
        d.from === record.currentRegime ? '#f59e0b80' : '#292524'
      )
      .attr('stroke-width', (d) => (d.from === record.currentRegime ? 1.2 : 1));

    cellGroup
      .append('text')
      .attr('x', (d) => (x(d.to) ?? 0) + x.bandwidth() / 2)
      .attr('y', (d) => (y(d.from) ?? 0) + y.bandwidth() / 2 + 4)
      .attr('text-anchor', 'middle')
      .attr('fill', (d) => (d.val >= 0.35 ? '#ffffff' : '#d6d3d1'))
      .attr('font-size', compact ? '10px' : '11px')
      .attr('font-family', 'ui-monospace, SFMono-Regular, monospace')
      .attr('font-weight', (d) => (d.from === d.to ? '700' : '500'))
      .text((d) => `${(d.val * 100).toFixed(1)}%`);

    // Subtle "From \ To" corner annotation
    g.append('text')
      .attr('x', -8)
      .attr('y', -10)
      .attr('text-anchor', 'end')
      .attr('fill', '#78716c')
      .attr('font-size', '9px')
      .attr('font-family', 'ui-monospace, SFMono-Regular, monospace')
      .text('From \\ To');
  }, [record, matrixHorizon, compact]);

  const currentMeta = REGIME_META[record.currentRegime];
  const dom10Meta = REGIME_META[record.compare10vs30.dominant10D];
  const dom30Meta = REGIME_META[record.compare10vs30.dominant30D];

  return (
    <div className="space-y-4">
      {/* Header Summary Strip + Layman Model Guide */}
      <div className="p-3 bg-stone-900/60 border border-stone-800 rounded-lg space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            <Activity className="w-4 h-4 text-amber-400 shrink-0" />
            <span className="text-xs font-semibold text-white">
              Bayesian-Markov Regime Analysis
            </span>
            <span className={`font-mono text-xs font-semibold ${currentMeta.colorClass}`}>
              · {currentMeta.label} ({record.confidencePct.toFixed(1)}%)
            </span>
          </div>
          {onInspectFullProof && (
            <button
              type="button"
              onClick={onInspectFullProof}
              className="px-2.5 py-1 rounded bg-stone-950 hover:bg-stone-800 border border-stone-700 text-[11px] font-mono text-amber-300 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Equation Proof
            </button>
          )}
        </div>

        <p className="text-[11px] font-mono text-stone-300 leading-relaxed">
          {record.narrativeProof}
        </p>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-[11px] font-mono tabular-nums">
          <div className="p-2 rounded bg-stone-950/70 border border-stone-800">
            <span className="text-[10px] text-stone-400 block">Breakout Age</span>
            <span className="font-bold text-stone-100">
              {record.breakoutAgeSessions !== null
                ? `${record.breakoutAgeSessions}d ago`
                : 'None (35d)'}
            </span>
          </div>
          <div className="p-2 rounded bg-stone-950/70 border border-stone-800">
            <span className="text-[10px] text-stone-400 block">Hurst · VR(5)</span>
            <span className="font-bold text-sky-300">
              {record.hurstExponent.toFixed(2)} · {record.varianceRatio5.toFixed(2)}
            </span>
          </div>
          <div className="p-2 rounded bg-stone-950/70 border border-stone-800">
            <span className="text-[10px] text-stone-400 block">5D Flip Risk</span>
            <span className="font-bold text-amber-300">
              {record.flipRiskPct.toFixed(1)}%
            </span>
          </div>
          <div className="p-2 rounded bg-stone-950/70 border border-stone-800">
            <span className="text-[10px] text-stone-400 block">Walk-Fwd Hit</span>
            <span className="font-bold text-emerald-400">
              {record.validation.hitRate1DPct.toFixed(1)}%
            </span>
          </div>
        </div>

        {/* Everyday Investor Guide for Quantitative Telemetry */}
        <div className="p-2.5 rounded bg-stone-950/70 border border-stone-800/80 text-[11px] font-sans text-stone-300 leading-relaxed space-y-1">
          <div className="font-semibold text-stone-200">
            Quick Investor Takeaway: What These Numbers Tell You
          </div>
          <p className="text-stone-400">
            This model evaluates whether <strong className="text-stone-200">{stock.symbol}</strong> is sustaining genuine upward momentum or settling into a trading range.{' '}
            <strong className="text-stone-200">Breakout Age</strong> tracks how many sessions have passed since the last resistance clearance (initial momentum halves every 2.5 trading days).{' '}
            <strong className="text-stone-200">Hurst &amp; VR(5)</strong> readings under 0.50 and 1.00 signal range-bound oscillation rather than steady directional expansion.{' '}
            <strong className="text-stone-200">5D Flip Risk</strong> estimates the likelihood of shifting phases within 5 sessions, while{' '}
            <strong className="text-stone-200">Walk-Fwd Hit ({record.validation.hitRate1DPct.toFixed(0)}%)</strong> measures how often prior-day forecasts matched the actual next session.
          </p>
        </div>
      </div>

      {/* Summary Card: 6-State Average Regime Duration (Full Available History) */}
      <div className="p-3 bg-stone-950 border border-stone-800 rounded-lg space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <h4 className="text-xs font-semibold text-stone-200">
              Average State Duration (Historical Cycles)
            </h4>
          </div>
          <span className="text-[10px] font-mono text-stone-400 tabular-nums">
            {record.historyEvaluatedSessions} sessions analyzed · Current streak: {record.daysInRegime}d
          </span>
        </div>

        <div className={`grid gap-2 ${compact ? 'grid-cols-2 sm:grid-cols-3' : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-6'} font-mono tabular-nums`}>
          {REGIME_IDS.map((rid) => {
            const stat = record.stateDurations[rid] || {
              regime: rid,
              avgDays: 0,
              spells: 0,
              totalDays: 0,
              sharePct: 0
            };
            const meta = REGIME_META[rid];
            const isCurrent = rid === record.currentRegime;
            return (
              <div
                key={rid}
                className={`p-2 rounded border transition-colors ${
                  isCurrent
                    ? 'bg-amber-500/10 border-amber-500/50'
                    : 'bg-stone-900/60 border-stone-800'
                }`}
              >
                <div className="flex items-center justify-between gap-1 text-[10px]">
                  <span className={`font-bold ${meta.colorClass}`}>{meta.shortLabel}</span>
                  {isCurrent && (
                    <span className="text-amber-300 font-semibold">Active</span>
                  )}
                </div>
                <div className="text-sm font-bold text-white mt-0.5">
                  {stat.spells > 0 ? `${stat.avgDays.toFixed(1)}d` : '—'}
                </div>
                <div className="text-[10px] text-stone-400">
                  {stat.spells} {stat.spells === 1 ? 'visit' : 'visits'} · {stat.sharePct.toFixed(0)}%
                </div>
              </div>
            );
          })}
        </div>

        <p className="text-[11px] font-sans text-stone-400 leading-snug">
          Shows how many trading days <strong className="text-stone-200">{stock.symbol}</strong> normally spends inside each market phase per visit before shifting. Extended <strong className="text-teal-300">Accumulation</strong> bases signal tight institutional absorption before breakouts, while larger Sideways spells reflect neutral consolidation boxes.
        </p>
      </div>

      {/* Chart 1: 30-Session Regime Probability Curve (Recharts LineChart) */}
      <div className="p-3 bg-stone-950 border border-stone-800 rounded-lg space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <LineChartIcon className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            <h4 className="text-xs font-semibold text-stone-200">
              30-Session Regime Posterior Distribution
            </h4>
          </div>
          <span className="text-[10px] font-mono text-stone-400 tabular-nums">
            {line30Data.length} sessions · Click state to isolate
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {REGIME_IDS.map((rid) => {
            const active = visibleRegimes.has(rid);
            const meta = REGIME_META[rid];
            return (
              <button
                key={rid}
                type="button"
                onClick={() => toggleRegimeLine(rid)}
                className={`px-2 py-0.5 rounded text-[10px] font-mono border transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5 ${
                  active
                    ? 'bg-stone-900 border-stone-700 text-stone-100 font-semibold'
                    : 'bg-stone-950 border-stone-800/70 text-stone-500 opacity-60'
                }`}
              >
                <span
                  className="inline-block w-2.5 h-0.5 shrink-0"
                  style={{ backgroundColor: meta.hex }}
                />
                <span>{meta.shortLabel}</span>
              </button>
            );
          })}
        </div>

        <div className={compact ? 'h-48 w-full' : 'h-60 w-full'}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={line30Data} margin={{ top: 6, right: 8, left: -18, bottom: 2 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#262626" />
              <XAxis
                dataKey="date"
                stroke="#78716c"
                fontSize={10}
                tickLine={false}
                minTickGap={16}
              />
              <YAxis
                stroke="#78716c"
                fontSize={10}
                domain={[0, 100]}
                unit="%"
                tickLine={false}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#090b0e',
                  borderColor: '#44403c',
                  borderRadius: '0.5rem',
                  fontSize: '11px',
                  fontFamily: 'ui-monospace, SFMono-Regular, monospace'
                }}
                formatter={(val: any, name: any) => [
                  `${Number(val).toFixed(1)}%`,
                  REGIME_META[name as RegimeId]?.shortLabel || name
                ]}
                labelFormatter={(label: any, payload: any[]) => {
                  const pt = payload?.[0]?.payload;
                  return pt
                    ? `${pt.fullDate} · रू ${Number(pt.price).toFixed(1)} (${pt.regimeLabel})`
                    : String(label);
                }}
              />
              {REGIME_IDS.map((rid) =>
                visibleRegimes.has(rid) ? (
                  <Line
                    key={rid}
                    type="monotone"
                    dataKey={rid}
                    name={rid}
                    stroke={REGIME_META[rid].hex}
                    strokeWidth={rid === record.currentRegime ? 2.4 : 1.5}
                    dot={false}
                    isAnimationActive={false}
                  />
                ) : null
              )}
            </LineChart>
          </ResponsiveContainer>
        </div>

        {/* Investor Explanation Panel for 30-Session Regime Confidence Curve */}
        <div className="p-2.5 rounded bg-stone-900/50 border border-stone-800/80 text-[11px] font-sans text-stone-300 leading-relaxed space-y-1">
          <div className="font-semibold text-stone-200">
            How to Read the 30-Session Confidence Curve
          </div>
          <p className="text-stone-400">
            Each daily reading allocates <strong className="text-stone-200">0% to 100%</strong> across the six structural market phases (summing to 100% every day). When one line climbs above 60%–80%, that phase firmly dominates price behavior; line crossovers pinpoint the exact session where momentum shifted. Currently, <strong className={currentMeta.colorClass}>{currentMeta.label}</strong> leads at <strong className="text-white">{record.confidencePct.toFixed(1)}%</strong>
            {record.breakoutAgeSessions !== null && record.breakoutAgeSessions >= 4
              ? ` because the earlier breakout impulse cooled after ${record.breakoutAgeSessions} trading sessions.`
              : '.'}
          </p>
        </div>
      </div>

      {/* Chart 2: 10-Session Regime Probabilities + 10D vs 30D Comparison + Transition Likelihoods */}
      <div className="p-3 bg-stone-950 border border-stone-800 rounded-lg space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <BarChart3 className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <h4 className="text-xs font-semibold text-stone-200">
              10-Session State Shift &amp; Forward Transition Bars
            </h4>
          </div>
          <span className="text-[10px] font-mono text-stone-400 tabular-nums">
            t-9..t Posteriors + T+1 / T+5
          </span>
        </div>

        {/* 10D vs 30D Regime Horizon Comparison Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] font-mono tabular-nums">
          <div className="p-2 rounded bg-stone-900/60 border border-stone-800 flex items-center justify-between gap-2">
            <span className="text-stone-400">Last 10D Avg Mood</span>
            <span className={`font-bold ${dom10Meta.colorClass}`}>
              {dom10Meta.shortLabel} ({record.compare10vs30.share10D[record.compare10vs30.dominant10D].toFixed(0)}%)
            </span>
          </div>
          <div className="p-2 rounded bg-stone-900/60 border border-stone-800 flex items-center justify-between gap-2">
            <span className="text-stone-400">Last 30D Avg Mood</span>
            <span className={`font-bold ${dom30Meta.colorClass}`}>
              {dom30Meta.shortLabel} ({record.compare10vs30.share30D[record.compare10vs30.dominant30D].toFixed(0)}%)
            </span>
          </div>
        </div>

        <div className={compact ? 'h-48 w-full' : 'h-56 w-full'}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={bar10Data} margin={{ top: 6, right: 8, left: -18, bottom: 2 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#262626" vertical={false} />
              <XAxis
                dataKey="slot"
                stroke="#78716c"
                fontSize={10}
                tickLine={false}
              />
              <YAxis
                stroke="#78716c"
                fontSize={10}
                domain={[0, 100]}
                unit="%"
                tickLine={false}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#090b0e',
                  borderColor: '#44403c',
                  borderRadius: '0.5rem',
                  fontSize: '11px',
                  fontFamily: 'ui-monospace, SFMono-Regular, monospace'
                }}
                formatter={(val: any, name: any) => [
                  `${Number(val).toFixed(1)}%`,
                  REGIME_META[name as RegimeId]?.shortLabel || name
                ]}
                labelFormatter={(label: any, payload: any[]) => {
                  const pt = payload?.[0]?.payload;
                  return pt ? `${label} · ${pt.priceLabel}` : String(label);
                }}
              />
              <ReferenceLine x="T+1" stroke="#fbbf24" strokeDasharray="3 3" />
              {REGIME_IDS.map((rid) => (
                <Bar
                  key={rid}
                  dataKey={rid}
                  stackId="regime"
                  fill={REGIME_META[rid].hex}
                  isAnimationActive={false}
                />
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* Investor Guide for 10D Bars vs 30D Comparison */}
        <div className="p-2.5 rounded bg-stone-900/50 border border-stone-800/80 text-[11px] font-sans text-stone-300 leading-relaxed space-y-1">
          <div className="font-semibold text-stone-200">
            Short- vs. Medium-Term Shift (10D vs. 30D) &amp; Next-5-Day Outlook
          </div>
          <p className="text-stone-400">
            <strong className="text-stone-200">{record.compare10vs30.shiftSummary}</strong> Each stacked bar breaks a single session into its 100% phase composition, highlighting the latest 10 sessions against the broader 30-day backdrop. The final two columns beyond the amber marker (<strong className="text-amber-300">T+1</strong> and <strong className="text-amber-300">T+5</strong>) project the model&apos;s forward transition odds for tomorrow and five sessions ahead.
          </p>
        </div>
      </div>

      {/* Chart 3: Interactive D3 6x6 Markov Transition Probability Heat-Map */}
      <div className="p-3 bg-stone-950 border border-stone-800 rounded-lg space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <h4 className="text-xs font-semibold text-stone-200">
              D3 6×6 Markov Transition Heatmap
            </h4>
          </div>

          <div className="flex items-center gap-1 p-0.5 bg-stone-900 border border-stone-800 rounded text-[10px] font-mono">
            <button
              type="button"
              onClick={() => setMatrixHorizon('1D')}
              className={`px-2 py-0.5 rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                matrixHorizon === '1D'
                  ? 'bg-emerald-500 text-black font-bold'
                  : 'text-stone-400 hover:text-white'
              }`}
            >
              1D Matrix (T)
            </button>
            <button
              type="button"
              onClick={() => setMatrixHorizon('5D')}
              className={`px-2 py-0.5 rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                matrixHorizon === '5D'
                  ? 'bg-emerald-500 text-black font-bold'
                  : 'text-stone-400 hover:text-white'
              }`}
            >
              5D Matrix (T⁵)
            </button>
          </div>
        </div>

        <div className="w-full overflow-x-auto">
          <svg
            ref={svgRef}
            className="w-full h-auto block select-none"
            role="img"
            aria-label={`6 by 6 Markov transition heatmap for ${stock.symbol}`}
          />
        </div>

        {/* Live Cell Hover Inspection Readout */}
        <div className="p-2.5 rounded bg-stone-900/70 border border-stone-800 text-[11px] font-mono tabular-nums flex flex-wrap items-center justify-between gap-2">
          {hoveredCell ? (
            <>
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className={`font-bold ${REGIME_META[hoveredCell.from].colorClass}`}>
                  {REGIME_META[hoveredCell.from].shortLabel}
                </span>
                <span className="text-stone-500">&rarr;</span>
                <span className={`font-bold ${REGIME_META[hoveredCell.to].colorClass}`}>
                  {REGIME_META[hoveredCell.to].shortLabel}
                </span>
                {hoveredCell.isActiveRow && (
                  <span className="text-amber-300">(Current Active State)</span>
                )}
              </div>
              <div className="text-stone-200">
                1D: <strong className="text-white">{(hoveredCell.prob1D * 100).toFixed(1)}%</strong>
                {' · '}
                5D: <strong className="text-emerald-400">{(hoveredCell.prob5D * 100).toFixed(1)}%</strong>
              </div>
            </>
          ) : (
            <div className="text-stone-400 w-full flex items-center justify-between gap-2 flex-wrap">
              <span>Hover any heatmap cell to inspect 1D &amp; 5D transition probability</span>
              <span className="text-stone-300">
                Exit → <strong className={REGIME_META[record.expectedExitTarget].colorClass}>
                  {REGIME_META[record.expectedExitTarget].shortLabel}
                </strong> ({record.expectedExitProb5D.toFixed(1)}%)
              </span>
            </div>
          )}
        </div>

        {/* Investor Guide for 5x5 Markov Matrix */}
        <div className="p-2.5 rounded bg-stone-900/50 border border-stone-800/80 text-[11px] font-sans text-stone-300 leading-relaxed space-y-1">
          <div className="font-semibold text-stone-200">
            How to Read the Transition Odds Grid
          </div>
          <p className="text-stone-400">
            Begin at the highlighted row on the left (<strong className="text-amber-300">▸ {currentMeta.shortLabel}</strong>) and scan across to read the exact probability of remaining in this phase or rotating into a different phase tomorrow (<strong className="text-stone-200">1D</strong>) or over the coming week (<strong className="text-stone-200">5D</strong>). Brighter emerald cells mark the highest-likelihood trajectory.
          </p>
        </div>
      </div>

      {/* Chart 4: Interactive Multi-Ticker D3 Correlation Matrix Heatmap (Full Drawer View) */}
      {!compact && allStocks.length > 0 && (
        <RegimeCorrelationHeatmap
          targetStock={stock}
          targetRecord={record}
          allStocks={allStocks}
          historyMap={historyMap}
          onSelectPeer={onSelectPeerStock}
        />
      )}
    </div>
  );
};

