import React, { useMemo } from 'react';
import { Play, Zap, ShieldAlert, TrendingDown } from 'lucide-react';
import type {
  StressScenarioPresetId,
  StressSimulationResult
} from '../../types/intelligenceCore';
import { formatNprCompact } from '../../services/intelligenceCoreService';

interface Props {
  presetId: StressScenarioPresetId;
  onChangePreset: (id: StressScenarioPresetId) => void;
  horizonDays: number;
  onChangeHorizonDays: (days: number) => void;
  pathsCount: number;
  onChangePathsCount: (count: number) => void;
  customMarketShockPct: number;
  onChangeCustomMarketShockPct: (v: number) => void;
  customRateShockBps: number;
  onChangeCustomRateShockBps: (v: number) => void;
  customLiquidityFreezePct: number;
  onChangeCustomLiquidityFreezePct: (v: number) => void;
  result: StressSimulationResult | null;
  isLoading: boolean;
  error: string | null;
  onRunSimulation: () => void;
  onInspectTicker: (symbol: string) => void;
}

const PRESET_OPTIONS: Array<{ id: StressScenarioPresetId; label: string; hint: string }> = [
  { id: 'NRB_RATE_HIKE_150BPS', label: 'NRB +150 bps Rate Shock', hint: 'Policy tightening across BFIs & Finance' },
  { id: 'CD_RATIO_CRUNCH_90', label: 'CD Ratio > 90% Crunch', hint: 'Interbank liquidity freeze & margin calls' },
  { id: 'HYDRO_MONSOON_DEFICIT', label: 'Dry Hydrology Bottleneck', hint: 'Low-flow Q3 generation & transmission curtailment' },
  { id: 'NEPSE_2021_UNWIND_REPLAY', label: '2021–22 Unwind Replay', hint: 'Multi-week collateral cap & index deleveraging' },
  { id: 'BROKER_SYNDICATE_FREEZE', label: 'Top-5 Broker Freeze', hint: 'Settlement halt & clearing liquidity drop' },
  { id: 'CHINA_FEB24_CRASH_FREEZE', label: 'Feb-24 Quant Microcap Freeze', hint: 'Synchronized microcap liquidity dry-up & lower-circuit stampede' },
  { id: 'CHINA_SEP24_MELTUP_SQUEEZE', label: 'Sep-24 Policy Melt-Up Squeeze', hint: 'Sudden NRB easing & upper-circuit tracking squeeze (+18%)' },
  { id: 'CUSTOM', label: 'Custom Shock', hint: 'User-configured index, NRB rate & ADTV freeze' }
];

export const StressMonteCarloPanel: React.FC<Props> = ({
  presetId,
  onChangePreset,
  horizonDays,
  onChangeHorizonDays,
  pathsCount,
  onChangePathsCount,
  customMarketShockPct,
  onChangeCustomMarketShockPct,
  customRateShockBps,
  onChangeCustomRateShockBps,
  customLiquidityFreezePct,
  onChangeCustomLiquidityFreezePct,
  result,
  isLoading,
  error,
  onRunSimulation,
  onInspectTicker
}) => {
  const activeLimitBandPct = result?.asOfDate && result.asOfDate >= '2026-04-01' ? 15 : 10;

  const chartGeometry = useMemo(() => {
    if (!result || result.percentilePaths.length === 0) return null;
    const pts = result.percentilePaths;
    const width = 760;
    const height = 250;
    const padL = 52;
    const padR = 20;
    const padT = 18;
    const padB = 30;
    const innerW = width - padL - padR;
    const innerH = height - padT - padB;

    const allVals = pts.flatMap((p) => [p.p5ReturnPct, p.p95ReturnPct, 0]);
    const minVal = Math.min(...allVals, -5);
    const maxVal = Math.max(...allVals, 5);
    const span = Math.max(4, maxVal - minVal);
    const maxDay = Math.max(1, pts[pts.length - 1].day);

    const xOf = (day: number) => padL + (day / maxDay) * innerW;
    const yOf = (val: number) => padT + ((maxVal - val) / span) * innerH;

    const buildLine = (getter: (p: typeof pts[number]) => number) =>
      pts.map((p, idx) => `${idx === 0 ? 'M' : 'L'}${xOf(p.day).toFixed(1)},${yOf(getter(p)).toFixed(1)}`).join(' ');

    const buildBand = (
      upper: (p: typeof pts[number]) => number,
      lower: (p: typeof pts[number]) => number
    ) => {
      const top = pts.map((p, idx) => `${idx === 0 ? 'M' : 'L'}${xOf(p.day).toFixed(1)},${yOf(upper(p)).toFixed(1)}`).join(' ');
      const bottom = [...pts]
        .reverse()
        .map((p) => `L${xOf(p.day).toFixed(1)},${yOf(lower(p)).toFixed(1)}`)
        .join(' ');
      return `${top} ${bottom} Z`;
    };

    const yTicks = 5;
    const ticks = Array.from({ length: yTicks }, (_, i) => minVal + (span * i) / (yTicks - 1));

    return {
      width,
      height,
      padL,
      padR,
      padT,
      padB,
      xOf,
      yOf,
      ticks,
      bandOuter: buildBand((p) => p.p95ReturnPct, (p) => p.p5ReturnPct),
      bandInner: buildBand((p) => p.p75ReturnPct, (p) => p.p25ReturnPct),
      lineP5: buildLine((p) => p.p5ReturnPct),
      lineP50: buildLine((p) => p.p50ReturnPct),
      lineP95: buildLine((p) => p.p95ReturnPct),
      zeroY: yOf(0),
      lastPoint: pts[pts.length - 1]
    };
  }, [result]);

  return (
    <div className="space-y-4">
      {/* Scenario Preset Selector & Controls */}
      <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-white">
              NEPSE Portfolio Stress Test &amp; Circuit-Lock Simulator
            </h2>
            <p className="text-xs text-stone-400">
              Tests how your holdings could perform during rate hikes, dry hydro seasons, or market sell-offs while respecting NEPSE ±{activeLimitBandPct}% daily price limits
            </p>
          </div>
          <button
            type="button"
            onClick={onRunSimulation}
            disabled={isLoading}
            className="px-3.5 py-2 rounded-md bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-black text-xs font-mono font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{isLoading ? 'Running Monte Carlo...' : 'Run Stress Simulation'}</span>
          </button>
        </div>

        {/* Preset Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {PRESET_OPTIONS.map((opt) => {
            const active = presetId === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onChangePreset(opt.id)}
                className={`p-3 rounded-md border text-left transition-colors cursor-pointer ${
                  active
                    ? 'bg-sky-500/12 border-sky-500/60 text-white'
                    : 'bg-stone-950/60 border-stone-800 text-stone-300 hover:border-stone-700'
                }`}
              >
                <div className="text-xs font-semibold flex items-center justify-between">
                  <span>{opt.label}</span>
                  {active && <span className="text-[10px] font-mono text-sky-400">ACTIVE</span>}
                </div>
                <div className="text-[11px] text-stone-400 mt-0.5">{opt.hint}</div>
              </button>
            );
          })}
        </div>

        {/* Simulation Parameters & Custom Shock Sliders */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3 pt-2 border-t border-stone-800/80 text-xs">
          <div>
            <label className="block text-[11px] font-mono text-stone-400 mb-1">
              Horizon (Trading Days)
            </label>
            <select
              value={horizonDays}
              onChange={(e) => onChangeHorizonDays(Number(e.target.value))}
              className="w-full bg-stone-950 border border-stone-800 rounded px-2.5 py-1.5 font-mono text-white outline-none"
            >
              <option value={5}>5 Sessions (1 Week)</option>
              <option value={10}>10 Sessions (2 Weeks)</option>
              <option value={20}>20 Sessions (1 Month)</option>
              <option value={30}>30 Sessions (6 Weeks)</option>
              <option value={60}>60 Sessions (1 Quarter)</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-mono text-stone-400 mb-1">
              Monte Carlo Paths
            </label>
            <select
              value={pathsCount}
              onChange={(e) => onChangePathsCount(Number(e.target.value))}
              className="w-full bg-stone-950 border border-stone-800 rounded px-2.5 py-1.5 font-mono text-white outline-none"
            >
              <option value={500}>500 Paths</option>
              <option value={1200}>1,200 Paths</option>
              <option value={2500}>2,500 Paths</option>
              <option value={5000}>5,000 Paths</option>
            </select>
          </div>

          <div>
            <div className="flex justify-between text-[11px] font-mono text-stone-400 mb-1">
              <span>Market Shock</span>
              <span className={customMarketShockPct >= 0 ? 'text-emerald-400 tabular-nums' : 'text-rose-400 tabular-nums'}>
                {customMarketShockPct >= 0 ? '+' : ''}{customMarketShockPct}%
              </span>
            </div>
            <input
              type="range"
              min={-35}
              max={20}
              step={1}
              disabled={presetId !== 'CUSTOM'}
              value={customMarketShockPct}
              onChange={(e) => onChangeCustomMarketShockPct(Number(e.target.value))}
              className="w-full accent-sky-400 disabled:opacity-40"
            />
          </div>

          <div>
            <div className="flex justify-between text-[11px] font-mono text-stone-400 mb-1">
              <span>NRB Rate Shock</span>
              <span className="text-amber-300 tabular-nums">+{customRateShockBps} bps</span>
            </div>
            <input
              type="range"
              min={-150}
              max={300}
              step={25}
              disabled={presetId !== 'CUSTOM'}
              value={customRateShockBps}
              onChange={(e) => onChangeCustomRateShockBps(Number(e.target.value))}
              className="w-full accent-sky-400 disabled:opacity-40"
            />
          </div>

          <div>
            <div className="flex justify-between text-[11px] font-mono text-stone-400 mb-1">
              <span>ADTV Freeze</span>
              <span className="text-sky-300 tabular-nums">{customLiquidityFreezePct}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={85}
              step={5}
              disabled={presetId !== 'CUSTOM'}
              value={customLiquidityFreezePct}
              onChange={(e) => onChangeCustomLiquidityFreezePct(Number(e.target.value))}
              className="w-full accent-sky-400 disabled:opacity-40"
            />
          </div>
        </div>
      </div>

      {error && (
        <div className="bg-stone-900/70 border border-rose-500/40 rounded-lg p-4 text-xs font-mono text-rose-400">
          {error}
        </div>
      )}

      {result && (
        <>
          {/* Stressed Horizon Outcome Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-3.5">
              <div className="text-[11px] font-mono text-stone-400">Median Stressed NAV ({result.horizonDays}D)</div>
              <div className="mt-1 text-lg font-mono font-semibold text-white tabular-nums">
                {formatNprCompact(result.shockedMedianNavNpr)}
              </div>
              <div
                className={`mt-0.5 text-[11px] font-mono tabular-nums ${
                  result.expectedReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                Expected {result.expectedReturnPct >= 0 ? '+' : ''}
                {result.expectedReturnPct.toFixed(2)}%
              </div>
            </div>

            <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-3.5">
              <div className="text-[11px] font-mono text-stone-400">95% Horizon VaR</div>
              <div className="mt-1 text-lg font-mono font-semibold text-amber-300 tabular-nums">
                -{result.var95HorizonPct.toFixed(2)}%
              </div>
              <div className="mt-0.5 text-[11px] font-mono text-stone-400 tabular-nums">
                {formatNprCompact(-result.var95HorizonNpr)}
              </div>
            </div>

            <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-3.5">
              <div className="text-[11px] font-mono text-stone-400">99% Tail VaR</div>
              <div className="mt-1 text-lg font-mono font-semibold text-rose-400 tabular-nums">
                -{result.var99HorizonPct.toFixed(2)}%
              </div>
              <div className="mt-0.5 text-[11px] font-mono text-stone-400 tabular-nums">
                {formatNprCompact(-result.var99HorizonNpr)}
              </div>
            </div>

            <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-3.5">
              <div className="text-[11px] font-mono text-stone-400">99% Expected Shortfall</div>
              <div className="mt-1 text-lg font-mono font-semibold text-rose-400 tabular-nums">
                -{result.cvar99HorizonPct.toFixed(2)}%
              </div>
              <div className="mt-0.5 text-[11px] font-mono text-stone-400 tabular-nums">
                P5 NAV {formatNprCompact(result.shockedP5NavNpr)}
              </div>
            </div>

            <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-3.5">
              <div className="text-[11px] font-mono text-stone-400">Circuit-Lock &amp; Exit Stress</div>
              <div className="mt-1 text-lg font-mono font-semibold text-amber-300 tabular-nums">
                {result.circuitLockFrequencyPct.toFixed(1)}% · {result.stressedDaysToLiquidate.toFixed(1)}d
              </div>
              <div className="mt-0.5 text-[11px] font-mono text-stone-500 truncate">
                {result.circuitLockedSymbols.length > 0
                  ? `Locked: ${result.circuitLockedSymbols.join(', ')}`
                  : 'No systematic lock clusters'}
              </div>
            </div>
          </div>

          {/* Percentile Fan Chart + Sector Shock Breakdown */}
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
            <div className="xl:col-span-2 bg-stone-900/70 border border-stone-800 rounded-lg p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-stone-800">
                <div>
                  <h3 className="text-sm font-semibold text-white">
                    Simulated Portfolio Return Fan ({result.pathsCount.toLocaleString()} Paths · {result.scenario.title})
                  </h3>
                  <p className="text-xs text-stone-400">{result.scenario.description}</p>
                </div>
                <div className="flex items-center gap-3 text-[11px] font-mono">
                  <span className="text-emerald-400">P95</span>
                  <span className="text-sky-300">P50 Median</span>
                  <span className="text-rose-400">P5 Tail</span>
                </div>
              </div>

              {chartGeometry && (
                <div className="w-full overflow-x-auto">
                  <svg
                    viewBox={`0 0 ${chartGeometry.width} ${chartGeometry.height}`}
                    className="w-full min-w-[520px] h-60 select-none"
                  >
                    {/* Horizontal grid & zero reference */}
                    {chartGeometry.ticks.map((tickVal) => {
                      const y = chartGeometry.yOf(tickVal);
                      return (
                        <g key={tickVal}>
                          <line
                            x1={chartGeometry.padL}
                            x2={chartGeometry.width - chartGeometry.padR}
                            y1={y}
                            y2={y}
                            stroke="#292524"
                            strokeDasharray="3 3"
                          />
                          <text
                            x={chartGeometry.padL - 8}
                            y={y + 3}
                            textAnchor="end"
                            fill="#a8a29e"
                            fontSize="10"
                            fontFamily="monospace"
                          >
                            {tickVal >= 0 ? '+' : ''}
                            {tickVal.toFixed(1)}%
                          </text>
                        </g>
                      );
                    })}

                    <line
                      x1={chartGeometry.padL}
                      x2={chartGeometry.width - chartGeometry.padR}
                      y1={chartGeometry.zeroY}
                      y2={chartGeometry.zeroY}
                      stroke="#57534e"
                      strokeWidth="1"
                    />

                    {/* Percentile confidence bands */}
                    <path d={chartGeometry.bandOuter} fill="#38bdf8" fillOpacity="0.10" />
                    <path d={chartGeometry.bandInner} fill="#38bdf8" fillOpacity="0.18" />

                    {/* Percentile lines */}
                    <path d={chartGeometry.lineP95} fill="none" stroke="#34d399" strokeWidth="1.5" strokeDasharray="4 3" />
                    <path d={chartGeometry.lineP50} fill="none" stroke="#38bdf8" strokeWidth="2.2" />
                    <path d={chartGeometry.lineP5} fill="none" stroke="#fb7185" strokeWidth="2" />

                    {/* Terminal value annotations */}
                    <text
                      x={chartGeometry.width - chartGeometry.padR - 4}
                      y={chartGeometry.yOf(chartGeometry.lastPoint.p95ReturnPct) - 5}
                      textAnchor="end"
                      fill="#34d399"
                      fontSize="10"
                      fontFamily="monospace"
                    >
                      P95 {chartGeometry.lastPoint.p95ReturnPct >= 0 ? '+' : ''}
                      {chartGeometry.lastPoint.p95ReturnPct.toFixed(1)}%
                    </text>
                    <text
                      x={chartGeometry.width - chartGeometry.padR - 4}
                      y={chartGeometry.yOf(chartGeometry.lastPoint.p5ReturnPct) + 12}
                      textAnchor="end"
                      fill="#fb7185"
                      fontSize="10"
                      fontFamily="monospace"
                    >
                      P5 {chartGeometry.lastPoint.p5ReturnPct.toFixed(1)}%
                    </text>

                    {/* X-axis label */}
                    <text
                      x={chartGeometry.padL}
                      y={chartGeometry.height - 6}
                      fill="#78716c"
                      fontSize="10"
                      fontFamily="monospace"
                    >
                      Session 0
                    </text>
                    <text
                      x={chartGeometry.width - chartGeometry.padR}
                      y={chartGeometry.height - 6}
                      textAnchor="end"
                      fill="#78716c"
                      fontSize="10"
                      fontFamily="monospace"
                    >
                      Session {result.horizonDays}
                    </text>
                  </svg>
                </div>
              )}
            </div>

            {/* Sector Impact Breakdown */}
            <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-4 space-y-3">
              <div className="flex items-center gap-2 pb-2 border-b border-stone-800">
                <TrendingDown className="w-4 h-4 text-rose-400" />
                <h3 className="text-sm font-semibold text-white">Sector Stress Impact</h3>
              </div>
              <div className="space-y-2.5 max-h-[280px] overflow-y-auto pr-1">
                {result.sectorImpacts.map((sec) => (
                  <div key={sec.sector} className="py-1.5 border-b border-stone-800/60 last:border-b-0 space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-stone-100 truncate pr-2">{sec.sector}</span>
                      <span className="font-mono tabular-nums text-rose-400 font-semibold">
                        {sec.avgDrawdownPct.toFixed(2)}%
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] font-mono text-stone-400 tabular-nums">
                      <span>Wt {sec.currentWeightPct.toFixed(1)}%</span>
                      <span>{formatNprCompact(sec.nprImpact)}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Position Stress & Circuit-Lock Table */}
          <div className="bg-stone-900/70 border border-stone-800 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-stone-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-amber-400" />
                <h3 className="text-sm font-semibold text-white">
                  Position-Level Tail Drawdown &amp; Circuit-Lock Probabilities
                </h3>
              </div>
              <span className="text-[11px] font-mono text-stone-400">
                Click row to inspect security
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-stone-800 text-[11px] font-mono text-stone-400 bg-stone-950/60">
                    <th className="py-2.5 px-4 font-medium">Symbol</th>
                    <th className="py-2.5 px-3 font-medium text-right">Current Value</th>
                    <th className="py-2.5 px-3 font-medium text-right">P5 Tail Value</th>
                    <th className="py-2.5 px-3 font-medium text-right">Expected Shock</th>
                    <th className="py-2.5 px-3 font-medium text-right">Worst Path</th>
                    <th className="py-2.5 px-3 font-medium text-right">±{activeLimitBandPct}% Lock Prob</th>
                    <th className="py-2.5 px-4 font-medium text-right">Est. Recovery</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-800/70 text-xs">
                  {result.positionImpacts.map((imp) => (
                    <tr
                      key={imp.symbol}
                      onClick={() => onInspectTicker(imp.symbol)}
                      className="hover:bg-stone-800/35 transition-colors cursor-pointer"
                    >
                      <td className="py-2.5 px-4">
                        <div className="font-mono font-semibold text-white">{imp.symbol}</div>
                        <div className="text-[11px] text-stone-400">{imp.sector}</div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-stone-200">
                        {formatNprCompact(imp.currentValueNpr)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-rose-300">
                        {formatNprCompact(imp.stressedP5ValueNpr)}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono tabular-nums font-medium ${
                          imp.expectedDrawdownPct >= 0 ? 'text-emerald-400' : 'text-amber-300'
                        }`}
                      >
                        {imp.expectedDrawdownPct >= 0 ? '+' : ''}
                        {imp.expectedDrawdownPct.toFixed(2)}%
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-rose-400 font-semibold">
                        {imp.worstPathDrawdownPct.toFixed(2)}%
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        <span
                          className={
                            imp.circuitLockProbabilityPct >= 20
                              ? 'text-rose-400 font-semibold inline-flex items-center gap-1'
                              : 'text-stone-300'
                          }
                        >
                          {imp.circuitLockProbabilityPct >= 20 && <Zap className="w-3 h-3" />}
                          {imp.circuitLockProbabilityPct.toFixed(1)}%
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-stone-300">
                        {imp.estimatedRecoverySessions} sessions
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
