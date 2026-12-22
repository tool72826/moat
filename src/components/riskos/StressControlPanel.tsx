import React from 'react';
import {
  Play,
  Sliders,
  RotateCcw,
  AlertCircle
} from 'lucide-react';
import type {
  LookbackWindowDays,
  ProjectionMode,
  StressScenarioPresetId,
  StudentTDof
} from '../../types/intelligenceCore';

export interface StressPresetDefinition {
  id: StressScenarioPresetId;
  label: string;
  categoryLabel: string;
  summary: string;
  marketShockPct: number;
  rateShockBps: number;
  liquidityFreezePct: number;
}

export const RISK_OS_STRESS_PRESETS: StressPresetDefinition[] = [
  {
    id: 'NRB_RATE_HIKE_150BPS',
    label: 'NRB +150 bps Rate Tightening',
    categoryLabel: 'NRB Policy',
    summary: 'Policy rate hike & margin tightening across commercial banks, finance & leveraged hydro.',
    marketShockPct: -7,
    rateShockBps: 150,
    liquidityFreezePct: 25
  },
  {
    id: 'CD_RATIO_CRUNCH_90',
    label: 'CD Ratio > 90% Liquidity Crunch',
    categoryLabel: 'Liquidity Shock',
    summary: 'Acute interbank liquidity freeze contracting NEPSE daily turnover by 45%.',
    marketShockPct: -9,
    rateShockBps: 220,
    liquidityFreezePct: 45
  },
  {
    id: 'NEPSE_2021_UNWIND_REPLAY',
    label: '2021–22 Leverage Unwind Replay',
    categoryLabel: 'Historical Replay',
    summary: 'Multi-session margin collateral unwind with 1.85x crisis correlation expansion.',
    marketShockPct: -14,
    rateShockBps: 250,
    liquidityFreezePct: 50
  },
  {
    id: 'BROKER_SYNDICATE_FREEZE',
    label: 'Top-5 Broker Buyer Freeze',
    categoryLabel: 'Market Structure',
    summary: 'Institutional bid withdrawal expanding mid-cap liquidation horizons by 55%.',
    marketShockPct: -8,
    rateShockBps: 75,
    liquidityFreezePct: 55
  },
  {
    id: 'CHINA_FEB24_CRASH_FREEZE',
    label: 'Feb-24 Quant Microcap Freeze',
    categoryLabel: 'China Template Stress',
    summary: 'Microcap liquidity dry-up & synchronized lower-circuit stampede (-12.5%, 60% ADTV freeze).',
    marketShockPct: -12.5,
    rateShockBps: 50,
    liquidityFreezePct: 60
  },
  {
    id: 'CHINA_SEP24_MELTUP_SQUEEZE',
    label: 'Sep-24 Policy Melt-Up Squeeze',
    categoryLabel: 'China Template Stress',
    summary: 'Sudden NRB easing & upper-circuit tracking squeeze (+18% surge, -100bp easing).',
    marketShockPct: 18,
    rateShockBps: -100,
    liquidityFreezePct: 15
  }
];

interface Props {
  projectionMode: ProjectionMode;
  onChangeProjectionMode: (mode: ProjectionMode) => void;
  lookbackDays: LookbackWindowDays;
  onChangeLookbackDays: (days: LookbackWindowDays) => void;
  studentTDof: StudentTDof;
  onChangeStudentTDof: (dof: StudentTDof) => void;
  presetId: StressScenarioPresetId;
  onSelectPreset: (preset: StressPresetDefinition) => void;
  marketShockPct: number;
  onChangeMarketShockPct: (v: number) => void;
  rateShockBps: number;
  onChangeRateShockBps: (v: number) => void;
  liquidityFreezePct: number;
  onChangeLiquidityFreezePct: (v: number) => void;
  horizonDays: number;
  onChangeHorizonDays: (days: number) => void;
  pathsCount: number;
  onChangePathsCount: (paths: number) => void;
  isDirty: boolean;
  isSimulating: boolean;
  hasPortfolioHoldings: boolean;
  onRunSimulation: () => void;
  onResetDefaults: () => void;
}

export const StressControlPanel: React.FC<Props> = ({
  projectionMode,
  onChangeProjectionMode,
  lookbackDays,
  onChangeLookbackDays,
  studentTDof,
  onChangeStudentTDof,
  presetId,
  onSelectPreset,
  marketShockPct,
  onChangeMarketShockPct,
  rateShockBps,
  onChangeRateShockBps,
  liquidityFreezePct,
  onChangeLiquidityFreezePct,
  horizonDays,
  onChangeHorizonDays,
  pathsCount,
  onChangePathsCount,
  isDirty,
  isSimulating,
  hasPortfolioHoldings,
  onRunSimulation,
  onResetDefaults
}) => {
  const isBaseline = projectionMode === 'BASELINE';

  return (
    <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-4 space-y-4">
      <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-stone-800">
        <div className="flex items-center gap-2 min-w-0">
          <Sliders className="w-4 h-4 text-sky-400 shrink-0" />
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-white truncate">
              Simulation &amp; Stress Controls
            </h2>
            <p className="text-[11px] font-mono text-stone-400 truncate">
              {isBaseline
                ? 'Empirical Historical Drift Baseline'
                : presetId === 'CUSTOM'
                ? 'Custom Macro Impulse (Derived)'
                : RISK_OS_STRESS_PRESETS.find((p) => p.id === presetId)?.categoryLabel || 'Calibrated Preset'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onResetDefaults}
          title="Reset simulation parameters"
          className="p-1.5 rounded bg-stone-950 hover:bg-stone-800 border border-stone-800 text-stone-400 hover:text-stone-100 transition-colors cursor-pointer shrink-0"
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Projection Mode Segmented Toggle */}
      <div className="space-y-1.5">
        <div className="text-[11px] font-mono text-stone-400">Projection Engine Mode</div>
        <div className="grid grid-cols-2 gap-1.5 text-xs font-mono">
          <button
            type="button"
            onClick={() => onChangeProjectionMode('STRESS')}
            className={`py-1.5 px-2 rounded border transition-colors cursor-pointer ${
              projectionMode === 'STRESS'
                ? 'bg-sky-500/20 border-sky-500/60 text-sky-300 font-semibold'
                : 'bg-stone-950 border-stone-800 text-stone-400 hover:text-stone-200'
            }`}
          >
            Macro Stress Test
          </button>
          <button
            type="button"
            onClick={() => onChangeProjectionMode('BASELINE')}
            className={`py-1.5 px-2 rounded border transition-colors cursor-pointer ${
              projectionMode === 'BASELINE'
                ? 'bg-emerald-500/20 border-emerald-500/60 text-emerald-300 font-semibold'
                : 'bg-stone-950 border-stone-800 text-stone-400 hover:text-stone-200'
            }`}
          >
            Baseline Drift
          </button>
        </div>
        {isBaseline && (
          <p className="text-[11px] font-mono text-emerald-300/90 leading-snug">
            Projects unshocked Student-t trajectories purely from trailing {lookbackDays}D EWMA volatility &amp; observed drift.
          </p>
        )}
      </div>

      {/* Distribution Calibration & Lookback */}
      <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-stone-800/80 text-xs">
        <div>
          <label htmlFor="riskos-lookback" className="block text-[11px] font-mono text-stone-400 mb-1">
            Vol Lookback
          </label>
          <select
            id="riskos-lookback"
            value={lookbackDays}
            onChange={(e) => onChangeLookbackDays(Number(e.target.value) as LookbackWindowDays)}
            className="w-full bg-stone-950 border border-stone-800 rounded px-2.5 py-1.5 font-mono text-white outline-none focus:border-sky-500"
          >
            <option value={30}>30D Window</option>
            <option value={60}>60D Window</option>
            <option value={90}>90D Window</option>
            <option value={130}>130D Window</option>
          </select>
        </div>

        <div>
          <label htmlFor="riskos-dof" className="block text-[11px] font-mono text-stone-400 mb-1">
            Student-t Tail (ν)
          </label>
          <select
            id="riskos-dof"
            value={studentTDof}
            onChange={(e) => onChangeStudentTDof(Number(e.target.value) as StudentTDof)}
            className="w-full bg-stone-950 border border-stone-800 rounded px-2.5 py-1.5 font-mono text-white outline-none focus:border-sky-500"
          >
            <option value={3}>ν=3 (Extreme Tail)</option>
            <option value={5}>ν=5 (NEPSE Stress)</option>
            <option value={8}>ν=8 (Moderate)</option>
            <option value={12}>ν=12 (Light Tail)</option>
            <option value={30}>ν=30 (Near-Gaussian)</option>
          </select>
        </div>

        <div>
          <label htmlFor="riskos-horizon" className="block text-[11px] font-mono text-stone-400 mb-1">
            Horizon (Sessions)
          </label>
          <select
            id="riskos-horizon"
            value={horizonDays}
            onChange={(e) => onChangeHorizonDays(Number(e.target.value))}
            className="w-full bg-stone-950 border border-stone-800 rounded px-2.5 py-1.5 font-mono text-white outline-none focus:border-sky-500"
          >
            <option value={5}>5 Days (1W)</option>
            <option value={10}>10 Days (2W)</option>
            <option value={20}>20 Days (1M)</option>
            <option value={30}>30 Days (6W)</option>
            <option value={60}>60 Days (1Q)</option>
          </select>
        </div>

        <div>
          <label htmlFor="riskos-paths" className="block text-[11px] font-mono text-stone-400 mb-1">
            Monte Carlo Paths
          </label>
          <select
            id="riskos-paths"
            value={pathsCount}
            onChange={(e) => onChangePathsCount(Number(e.target.value))}
            className="w-full bg-stone-950 border border-stone-800 rounded px-2.5 py-1.5 font-mono text-white outline-none focus:border-sky-500"
          >
            <option value={500}>500 Paths</option>
            <option value={1200}>1,200 Paths</option>
            <option value={2500}>2,500 Paths</option>
            <option value={5000}>5,000 Paths</option>
          </select>
        </div>
      </div>

      {/* Macro Scenario Presets */}
      <div className={`space-y-1.5 pt-2 border-t border-stone-800/80 ${isBaseline ? 'opacity-45 pointer-events-none' : ''}`}>
        <div className="text-[11px] font-mono text-stone-400">Macro-Economic Scenario Presets</div>
        <div className="divide-y divide-stone-800/70 border border-stone-800 rounded-md overflow-hidden bg-stone-950/60">
          {RISK_OS_STRESS_PRESETS.map((preset) => {
            const active = presetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                disabled={isBaseline}
                onClick={() => onSelectPreset(preset)}
                className={`w-full px-3 py-2 text-left transition-colors cursor-pointer ${
                  active ? 'bg-sky-500/14 text-white' : 'hover:bg-stone-900/80 text-stone-300'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className={active ? 'font-semibold text-sky-300' : 'font-medium'}>
                    {preset.label}
                  </span>
                  <span className="font-mono text-[11px] text-stone-400 tabular-nums shrink-0">
                    {preset.marketShockPct >= 0 ? '+' : ''}{preset.marketShockPct}% · {preset.rateShockBps >= 0 ? '+' : ''}{preset.rateShockBps}bp
                  </span>
                </div>
                <p className="text-[11px] text-stone-400 mt-0.5 leading-snug">
                  {preset.summary}
                </p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Custom Macro Shock Parameter Sliders */}
      <div className={`space-y-3 pt-2 border-t border-stone-800/80 ${isBaseline ? 'opacity-45 pointer-events-none' : ''}`}>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="riskos-market-shock" className="text-stone-300 font-medium">
              NEPSE Index Shock
            </label>
            <span
              className={`font-mono font-semibold tabular-nums ${
                marketShockPct < 0 ? 'text-rose-400' : 'text-emerald-400'
              }`}
            >
              {marketShockPct >= 0 ? '+' : ''}
              {marketShockPct}%
            </span>
          </div>
          <input
            id="riskos-market-shock"
            type="range"
            min={-30}
            max={20}
            step={1}
            disabled={isBaseline}
            value={marketShockPct}
            onChange={(e) => onChangeMarketShockPct(Number(e.target.value))}
            className="w-full accent-sky-400 cursor-pointer"
          />
          <div className="flex justify-between text-[10px] font-mono text-stone-500 tabular-nums">
            <span>-30% Crisis</span>
            <span>0% Flat</span>
            <span>+20% Melt-Up</span>
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="riskos-rate-shock" className="text-stone-300 font-medium">
              NRB Policy / Interbank Rate Shift
            </label>
            <span
              className={`font-mono font-semibold tabular-nums ${
                rateShockBps > 0 ? 'text-amber-300' : rateShockBps < 0 ? 'text-emerald-400' : 'text-stone-300'
              }`}
            >
              {rateShockBps > 0 ? '+' : ''}
              {rateShockBps} bps
            </span>
          </div>
          <input
            id="riskos-rate-shock"
            type="range"
            min={-150}
            max={350}
            step={25}
            disabled={isBaseline}
            value={rateShockBps}
            onChange={(e) => onChangeRateShockBps(Number(e.target.value))}
            className="w-full accent-sky-400 cursor-pointer"
          />
          <div className="flex justify-between text-[10px] font-mono text-stone-500 tabular-nums">
            <span>-150 bps Easing</span>
            <span>0</span>
            <span>+350 bps Tightening</span>
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="riskos-liquidity-freeze" className="text-stone-300 font-medium">
              Market Turnover &amp; ADTV Crunch
            </label>
            <span className="font-mono font-semibold text-sky-300 tabular-nums">
              -{liquidityFreezePct}% depth
            </span>
          </div>
          <input
            id="riskos-liquidity-freeze"
            type="range"
            min={0}
            max={85}
            step={5}
            disabled={isBaseline}
            value={liquidityFreezePct}
            onChange={(e) => onChangeLiquidityFreezePct(Number(e.target.value))}
            className="w-full accent-sky-400 cursor-pointer"
          />
          <div className="flex justify-between text-[10px] font-mono text-stone-500 tabular-nums">
            <span>0% Normal</span>
            <span>45% Crunch</span>
            <span>85% Freeze</span>
          </div>
        </div>
      </div>

      {isDirty && (
        <div className="flex items-center gap-2 text-[11px] font-mono text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded px-2.5 py-1.5">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>Parameters updated — re-run Monte Carlo to refresh projections.</span>
        </div>
      )}

      <button
        type="button"
        onClick={onRunSimulation}
        disabled={isSimulating || !hasPortfolioHoldings}
        className="w-full py-2.5 px-4 rounded-md bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-black font-mono font-semibold text-xs inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
      >
        <Play className="w-3.5 h-3.5" />
        <span>
          {isSimulating
            ? 'Running NEPSE Monte Carlo...'
            : isBaseline
            ? 'Run Baseline Monte Carlo'
            : 'Run Macro Stress Simulation'}
        </span>
      </button>
    </div>
  );
};
