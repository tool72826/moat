import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpDown,
  ArrowUpRight,
  Bot,
  CandlestickChart,
  GitCompareArrows,
  Layers,
  ShieldAlert,
  Zap
} from 'lucide-react';
import type { NepseStock } from '../../data/nepseData';
import type {
  FactorRiskDecompositionPayload,
  IntelligencePortfolioInput,
  LookbackWindowDays,
  ShockSensitivityMatrixPayload,
  StressScenarioPresetId,
  StressSimulationResult,
  WatchlistCorrelationMatrixPayload
} from '../../types/intelligenceCore';
import { formatNprCompact } from '../../services/intelligenceCoreService';
import { ShockSensitivityHeatmap } from './ShockSensitivityHeatmap';
import { WatchlistCorrelationMatrix } from './WatchlistCorrelationMatrix';
import { RiskCopilotPanel } from './RiskCopilotPanel';

export type RiskOsStageTab = 'RISK_STRESS' | 'CORRELATION_MATRIX' | 'RISK_COPILOT';

interface Props {
  activeStageTab: RiskOsStageTab;
  onSelectStageTab: (tab: RiskOsStageTab) => void;
  activePortfolio: IntelligencePortfolioInput;
  risk: FactorRiskDecompositionPayload | null;
  isLoadingRisk: boolean;
  riskError: string | null;
  onRetryRisk: () => void;
  stress: StressSimulationResult | null;
  isLoadingStress: boolean;
  stressError: string | null;
  isStressStale: boolean;
  loadedSnapshotLabel?: string | null;
  onClearLoadedSnapshot?: () => void;
  onRetryStress: () => void;
  shockMatrix: ShockSensitivityMatrixPayload | null;
  isLoadingShockMatrix: boolean;
  shockMatrixError: string | null;
  activeScenarioId: StressScenarioPresetId;
  onRetryShockMatrix: () => void;
  onSelectScenarioColumn?: (scenarioId: StressScenarioPresetId) => void;
  watchlistSymbols: string[];
  stocks: NepseStock[];
  lookbackDays: LookbackWindowDays;
  onChangeLookbackDays: (days: LookbackWindowDays) => void;
  correlationMatrix: WatchlistCorrelationMatrixPayload | null;
  isLoadingCorrelations: boolean;
  correlationError: string | null;
  onRetryCorrelations: () => void;
  onToggleWatchlist?: (symbol: string) => void;
  onInspectTicker: (symbol: string) => void;
  onOpenChart: (symbol: string) => void;
}

type SortKey =
  | 'weightPct'
  | 'marketValueNpr'
  | 'mctrPct'
  | 'componentRiskPct'
  | 'daysToLiquidate'
  | 'expectedShockPct'
  | 'circuitLockProbPct';

export const RiskOsAnalyticsStage: React.FC<Props> = ({
  activeStageTab,
  onSelectStageTab,
  activePortfolio,
  risk,
  isLoadingRisk,
  riskError,
  onRetryRisk,
  stress,
  isLoadingStress,
  stressError,
  isStressStale,
  loadedSnapshotLabel = null,
  onClearLoadedSnapshot,
  onRetryStress,
  shockMatrix,
  isLoadingShockMatrix,
  shockMatrixError,
  activeScenarioId,
  onRetryShockMatrix,
  onSelectScenarioColumn,
  watchlistSymbols,
  stocks,
  lookbackDays,
  onChangeLookbackDays,
  correlationMatrix,
  isLoadingCorrelations,
  correlationError,
  onRetryCorrelations,
  onToggleWatchlist,
  onInspectTicker,
  onOpenChart
}) => {
  const [sortKey, setSortKey] = useState<SortKey>('componentRiskPct');
  const [sortAsc, setSortAsc] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const effectiveAsOf = stress?.asOfDate || risk?.asOfDate || '';
  const activeLimitBandPct = effectiveAsOf >= '2026-04-01' ? 15 : 10;

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortAsc((prev) => !prev);
    } else {
      setSortKey(key);
      setSortAsc(false);
    }
  };

  const fanChart = useMemo(() => {
    if (!stress || stress.percentilePaths.length === 0) return null;
    const pts = stress.percentilePaths;
    const width = 760;
    const height = 245;
    const padL = 52;
    const padR = 20;
    const padT = 18;
    const padB = 28;
    const innerW = width - padL - padR;
    const innerH = height - padT - padB;

    const allVals = pts.flatMap((p) => [p.p5ReturnPct, p.p95ReturnPct, 0]);
    const minVal = Math.min(...allVals, -5);
    const maxVal = Math.max(...allVals, 5);
    const span = Math.max(4, maxVal - minVal);
    const maxDay = Math.max(1, pts[pts.length - 1].day);

    const xOf = (day: number) => padL + (day / maxDay) * innerW;
    const yOf = (val: number) => padT + ((maxVal - val) / span) * innerH;

    const lineFor = (getter: (p: typeof pts[number]) => number) =>
      pts
        .map((p, idx) => `${idx === 0 ? 'M' : 'L'}${xOf(p.day).toFixed(1)},${yOf(getter(p)).toFixed(1)}`)
        .join(' ');

    const bandFor = (
      upper: (p: typeof pts[number]) => number,
      lower: (p: typeof pts[number]) => number
    ) => {
      const top = pts
        .map((p, idx) => `${idx === 0 ? 'M' : 'L'}${xOf(p.day).toFixed(1)},${yOf(upper(p)).toFixed(1)}`)
        .join(' ');
      const bottom = [...pts]
        .reverse()
        .map((p) => `L${xOf(p.day).toFixed(1)},${yOf(lower(p)).toFixed(1)}`)
        .join(' ');
      return `${top} ${bottom} Z`;
    };

    const ticks = Array.from({ length: 5 }, (_, i) => minVal + (span * i) / 4);

    return {
      width,
      height,
      padL,
      padR,
      padT,
      padB,
      yOf,
      ticks,
      bandOuter: bandFor((p) => p.p95ReturnPct, (p) => p.p5ReturnPct),
      bandInner: bandFor((p) => p.p75ReturnPct, (p) => p.p25ReturnPct),
      lineP95: lineFor((p) => p.p95ReturnPct),
      lineP50: lineFor((p) => p.p50ReturnPct),
      lineP5: lineFor((p) => p.p5ReturnPct),
      zeroY: yOf(0),
      lastPoint: pts[pts.length - 1]
    };
  }, [stress]);

  // Merge baseline MCTR position risk + simulated stress impacts per ticker
  const unifiedRows = useMemo(() => {
    if (!risk) return [];
    const stressMap = new Map(
      (stress?.positionImpacts || []).map((imp) => [imp.symbol, imp])
    );

    const rows = risk.positionRisks.map((pos) => {
      const st = stressMap.get(pos.symbol);
      return {
        ...pos,
        stressedP5ValueNpr: st?.stressedP5ValueNpr ?? pos.marketValueNpr,
        expectedShockPct: st?.expectedDrawdownPct ?? 0,
        worstPathDrawdownPct: st?.worstPathDrawdownPct ?? 0,
        circuitLockProbPct: st?.circuitLockProbabilityPct ?? 0,
        estimatedRecoverySessions: st?.estimatedRecoverySessions ?? 0
      };
    });

    const q = searchQuery.trim().toLowerCase();
    const filtered = q
      ? rows.filter(
          (r) =>
            r.symbol.toLowerCase().includes(q) ||
            r.name.toLowerCase().includes(q) ||
            r.sector.toLowerCase().includes(q)
        )
      : rows;

    return [...filtered].sort((a, b) => {
      const diff = Number(a[sortKey]) - Number(b[sortKey]);
      return sortAsc ? diff : -diff;
    });
  }, [risk, stress, searchQuery, sortKey, sortAsc]);

  const tabNavigation = (
    <div className="flex flex-wrap items-center justify-between gap-3 bg-stone-900/70 border border-stone-800 rounded-lg p-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => onSelectStageTab('RISK_STRESS')}
          className={`px-3.5 py-1.5 rounded-md text-xs font-mono transition-colors inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
            activeStageTab === 'RISK_STRESS'
              ? 'bg-sky-500 text-black font-semibold'
              : 'bg-stone-950 text-stone-300 hover:text-white border border-stone-800'
          }`}
        >
          <ShieldAlert className="w-3.5 h-3.5" />
          <span>Risk &amp; Stress Simulation</span>
        </button>
        <button
          type="button"
          onClick={() => onSelectStageTab('CORRELATION_MATRIX')}
          className={`px-3.5 py-1.5 rounded-md text-xs font-mono transition-colors inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
            activeStageTab === 'CORRELATION_MATRIX'
              ? 'bg-sky-500 text-black font-semibold'
              : 'bg-stone-950 text-stone-300 hover:text-white border border-stone-800'
          }`}
        >
          <GitCompareArrows className="w-3.5 h-3.5" />
          <span>Correlation Matrix</span>
        </button>
        <button
          type="button"
          onClick={() => onSelectStageTab('RISK_COPILOT')}
          className={`px-3.5 py-1.5 rounded-md text-xs font-mono transition-colors inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
            activeStageTab === 'RISK_COPILOT'
              ? 'bg-sky-500 text-black font-semibold'
              : 'bg-stone-950 text-stone-300 hover:text-white border border-stone-800'
          }`}
        >
          <Bot className="w-3.5 h-3.5" />
          <span>Risk Copilot</span>
        </button>
      </div>
      <div className="text-[11px] font-mono text-stone-400 px-2 tabular-nums">
        {activeStageTab === 'CORRELATION_MATRIX'
          ? `Watchlist ${watchlistSymbols.length} tickers · ${lookbackDays}D historical lookback`
          : activeStageTab === 'RISK_COPILOT'
          ? `Grounded Q&A · ${activePortfolio.positions.length} active positions`
          : `Active Lookback ${lookbackDays}D · Student-t ν=${stress?.studentTDof ?? 5}`}
      </div>
    </div>
  );

  if (activeStageTab === 'RISK_COPILOT') {
    return (
      <div className="space-y-4">
        {tabNavigation}
        <RiskCopilotPanel
          portfolio={activePortfolio}
          baselineRisk={risk}
          activeStressResult={stress}
          onApplyScenarioPreset={(presetId) => {
            onSelectScenarioColumn?.(presetId);
            onSelectStageTab('RISK_STRESS');
          }}
          onInspectTicker={onInspectTicker}
          onOpenChart={onOpenChart}
        />
      </div>
    );
  }

  if (activeStageTab === 'CORRELATION_MATRIX') {
    return (
      <div className="space-y-4">
        {tabNavigation}
        <WatchlistCorrelationMatrix
          watchlistSymbols={watchlistSymbols}
          stocks={stocks}
          lookbackDays={lookbackDays}
          onChangeLookbackDays={onChangeLookbackDays}
          matrix={correlationMatrix}
          isLoading={isLoadingCorrelations}
          error={correlationError}
          onRetry={onRetryCorrelations}
          onToggleWatchlist={onToggleWatchlist}
          onInspectTicker={onInspectTicker}
          onOpenChart={onOpenChart}
        />
      </div>
    );
  }

  if (riskError && !risk) {
    return (
      <div className="space-y-4">
        {tabNavigation}
        <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-6 space-y-3">
          <div className="text-sm font-semibold text-rose-400">Multi-Factor Risk Engine Error</div>
          <p className="text-xs font-mono text-stone-400">{riskError}</p>
          <button
            type="button"
            onClick={onRetryRisk}
            className="px-3 py-1.5 rounded bg-sky-500 hover:bg-sky-400 text-black text-xs font-mono font-semibold cursor-pointer"
          >
            Retry Factor Risk
          </button>
        </div>
      </div>
    );
  }

  if (!risk && isLoadingRisk) {
    return (
      <div className="space-y-4">
        {tabNavigation}
        <div className="grid grid-cols-2 xl:grid-cols-5 gap-3">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-20 bg-stone-900/60 border border-stone-800 rounded-lg animate-pulse" />
          ))}
        </div>
        <div className="h-64 bg-stone-900/60 border border-stone-800 rounded-lg p-8 flex items-center justify-center font-mono text-xs text-stone-400">
          Computing EWMA covariance matrix, multi-factor loadings, and 20D-ADTV exit depths...
        </div>
      </div>
    );
  }

  if (!risk) {
    return (
      <div className="space-y-4">
        {tabNavigation}
        <div className="bg-stone-900/60 border border-stone-800 rounded-lg p-10 text-center space-y-2">
          <div className="text-sm font-semibold text-stone-200">No Active Portfolio Holdings Selected</div>
          <p className="text-xs font-mono text-stone-400 max-w-md mx-auto">
            Choose a saved Firestore book, TMS DEMAT ledger, Watchlist basket, or add positions in the left portfolio selector to compute factor risk and run Monte Carlo stress tests.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {tabNavigation}
      {/* 1. Baseline vs. Stressed Executive KPI Strip */}
      <div className="grid grid-cols-2 xl:grid-cols-5 gap-3">
        <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-3.5">
          <div className="text-[11px] font-mono text-stone-400">Portfolio NAV · Stressed Median</div>
          <div className="mt-1 text-base font-mono font-semibold text-white tabular-nums">
            {formatNprCompact(risk.totalPortfolioValueNpr)}
          </div>
          <div className="mt-0.5 text-[11px] font-mono text-stone-400 tabular-nums">
            {stress
              ? `Median ${formatNprCompact(stress.shockedMedianNavNpr)} (${stress.expectedReturnPct >= 0 ? '+' : ''}${stress.expectedReturnPct.toFixed(1)}%)`
              : `Cash ${risk.cashWeightPct.toFixed(1)}% · N=${risk.effectiveHoldingsCount.toFixed(1)}`}
          </div>
        </div>

        <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-3.5">
          <div className="text-[11px] font-mono text-stone-400">Annual Vol · Portfolio Beta</div>
          <div className="mt-1 text-base font-mono font-semibold text-amber-300 tabular-nums">
            {risk.totalAnnualVolPct.toFixed(1)}% · β {risk.portfolioBetaToNepse.toFixed(2)}
          </div>
          <div className="mt-0.5 text-[11px] font-mono text-stone-400 tabular-nums">
            Diversification {risk.diversificationRatio.toFixed(2)}x
          </div>
        </div>

        <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-3.5">
          <div className="text-[11px] font-mono text-stone-400">Baseline 1D VaR95 · Stressed VaR95</div>
          <div className="mt-1 text-base font-mono font-semibold text-rose-400 tabular-nums">
            -{risk.var95DailyPct.toFixed(2)}%
            {stress ? ` → -${stress.var95HorizonPct.toFixed(1)}%` : ''}
          </div>
          <div className="mt-0.5 text-[11px] font-mono text-stone-400 tabular-nums">
            {stress
              ? `Tail Loss ${formatNprCompact(-stress.var95HorizonNpr)} (${stress.horizonDays}D)`
              : `${formatNprCompact(-risk.var95DailyNpr)} / session`}
          </div>
        </div>

        <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-3.5">
          <div className="text-[11px] font-mono text-stone-400">Tail Expected Shortfall (CVaR 99%)</div>
          <div className="mt-1 text-base font-mono font-semibold text-rose-400 tabular-nums">
            {stress ? `-${stress.cvar99HorizonPct.toFixed(2)}%` : `-${risk.cvar99DailyPct.toFixed(2)}%`}
          </div>
          <div className="mt-0.5 text-[11px] font-mono text-stone-400 tabular-nums">
            {stress
              ? `P5 NAV ${formatNprCompact(stress.shockedP5NavNpr)}`
              : `${formatNprCompact(-risk.cvar99DailyNpr)} 1D tail`}
          </div>
        </div>

        <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-3.5">
          <div className="text-[11px] font-mono text-stone-400">Exit Horizon (90% ADTV)</div>
          <div
            className={`mt-1 text-base font-mono font-semibold tabular-nums ${
              (stress?.stressedDaysToLiquidate ?? risk.daysToLiquidate90Pct) > 6
                ? 'text-rose-400'
                : (stress?.stressedDaysToLiquidate ?? risk.daysToLiquidate90Pct) > 2
                ? 'text-amber-300'
                : 'text-emerald-400'
            }`}
          >
            {risk.daysToLiquidate90Pct.toFixed(1)}d
            {stress ? ` → ${stress.stressedDaysToLiquidate.toFixed(1)}d` : ''}
          </div>
          <div className="mt-0.5 text-[11px] font-mono text-stone-400 tabular-nums">
            {stress
              ? `±${activeLimitBandPct}% Lock Freq ${stress.circuitLockFrequencyPct.toFixed(1)}%`
              : 'At 25% of 20D-ADTV'}
          </div>
        </div>
      </div>

      {/* 1B. Dual Kill-Switch, Factor Crowding & SEBON/Settlement Guardrails */}
      {(risk.dualKillSwitch || risk.factorCrowding || risk.settlementPosture) && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
          {risk.dualKillSwitch && (
            <div className="bg-stone-900/70 border border-stone-800 rounded-lg px-4 py-3 space-y-1">
              <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                <span className="text-stone-400 uppercase tracking-wide">Dual Kill-Switch</span>
                <span
                  className={
                    risk.dualKillSwitch.crashTriggerActive
                      ? 'text-rose-400 font-semibold'
                      : risk.dualKillSwitch.meltUpTriggerActive
                      ? 'text-amber-300 font-semibold'
                      : 'text-emerald-400 font-semibold'
                  }
                >
                  {risk.dualKillSwitch.statusLabel.replace(/_/g, ' ')}
                </span>
              </div>
              <div className="text-xs font-mono tabular-nums text-white">
                Cash Overlay{' '}
                <strong className="text-sky-300">
                  +{risk.dualKillSwitch.recommendedCashOverlayPct.toFixed(0)}%
                </strong>
                <span className="text-stone-600 mx-1.5">·</span>
                <span>Breadth {risk.dualKillSwitch.breadthPct.toFixed(0)}%</span>
                <span className="text-stone-600 mx-1.5">·</span>
                <span>5D {risk.dualKillSwitch.bench5dReturnPct >= 0 ? '+' : ''}{risk.dualKillSwitch.bench5dReturnPct.toFixed(1)}%</span>
              </div>
              <p className="text-[11px] text-stone-400 truncate">{risk.dualKillSwitch.rationale}</p>
            </div>
          )}

          {risk.factorCrowding && (
            <div className="bg-stone-900/70 border border-stone-800 rounded-lg px-4 py-3 space-y-1">
              <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                <span className="text-stone-400 uppercase tracking-wide">Factor Crowding Index</span>
                <span
                  className={
                    risk.factorCrowding.regime === 'PRE_CROWDING'
                      ? 'text-emerald-400 font-semibold'
                      : risk.factorCrowding.regime === 'ELEVATED_CROWDING'
                      ? 'text-amber-300 font-semibold'
                      : 'text-rose-400 font-semibold'
                  }
                >
                  {risk.factorCrowding.regime.replace(/_/g, ' ')}
                </span>
              </div>
              <div className="text-xs font-mono tabular-nums text-white">
                Index <strong className="text-sky-300">{risk.factorCrowding.indexScore.toFixed(0)}/100</strong>
                <span className="text-stone-600 mx-1.5">·</span>
                <span>Qlib Rank IC {risk.factorCrowding.rollingRankIc.toFixed(3)}</span>
                <span className="text-stone-600 mx-1.5">·</span>
                <span className="text-stone-300">{risk.factorCrowding.pythonWorkerActive ? 'Python Live' : 'TS Fallback'}</span>
              </div>
              <p className="text-[11px] text-stone-400 truncate">{risk.factorCrowding.rationale}</p>
            </div>
          )}

          {risk.settlementPosture && (
            <div className="bg-stone-900/70 border border-stone-800 rounded-lg px-4 py-3 space-y-1">
              <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                <span className="text-stone-400 uppercase tracking-wide">Settlement &amp; SEBON Gate</span>
                <span className={risk.settlementPosture.preMarginJan2027Compliant && risk.settlementPosture.sebonAug2026Compliant ? 'text-emerald-400 font-semibold' : 'text-amber-300 font-semibold'}>
                  {risk.settlementPosture.settlementCycle} · {risk.settlementPosture.preMarginJan2027Compliant ? '100% Cash Cap OK' : 'Margin Alert'}
                </span>
              </div>
              <div className="text-xs font-mono tabular-nums text-white">
                Gross Equity <strong className="text-sky-300">{risk.settlementPosture.grossEquityExposurePct.toFixed(1)}%</strong>
                <span className="text-stone-600 mx-1.5">·</span>
                <span>Unsettled Lock {risk.settlementPosture.unsettledCashRatioPct.toFixed(1)}%</span>
              </div>
              <p className="text-[11px] text-stone-400 truncate">
                {risk.settlementPosture.sebonAug2026Compliant
                  ? 'SEBON Aug 2026 Daily Batch + Human TMS Gate active'
                  : 'Requires manual TMS confirmation before submission'}
              </p>
            </div>
          )}
        </div>
      )}

      {/* 2. NEPSE-Calibrated Student-t Monte Carlo Fan Chart */}
      <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-stone-800">
          <div>
            <h3 className="text-sm font-semibold text-white">
              NEPSE-Calibrated Student-t (ν={stress?.studentTDof ?? 5}) Monte Carlo Simulation
            </h3>
            <p className="text-xs text-stone-400">
              {stress
                ? `${stress.projectionMode === 'BASELINE' ? 'Baseline Drift' : stress.scenario.title} · ${stress.lookbackDays ?? risk.lookbackDays ?? 130}D lookback · ${stress.pathsCount.toLocaleString()} paths · ${stress.horizonDays} sessions · ±${activeLimitBandPct}% stock & ±6% index circuit bounds`
                : 'Trigger the Monte Carlo simulation on the left panel to project percentile return trajectories'}
            </p>
          </div>
          <div className="flex items-center gap-3 text-[11px] font-mono">
            {isStressStale && <span className="text-amber-300">Stale · Re-run</span>}
            <span className="text-emerald-400">P95</span>
            <span className="text-sky-300">P50 Median</span>
            <span className="text-rose-400">P5 Tail</span>
          </div>
        </div>

        {loadedSnapshotLabel && (
          <div className="px-3 py-2 rounded bg-sky-500/10 border border-sky-500/30 flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-sky-200">
            <span>
              Viewing Saved Snapshot: <strong className="text-white">{loadedSnapshotLabel}</strong>
            </span>
            {onClearLoadedSnapshot && (
              <button
                type="button"
                onClick={onClearLoadedSnapshot}
                className="text-[11px] text-sky-300 hover:text-white underline cursor-pointer"
              >
                Re-run Live Engine
              </button>
            )}
          </div>
        )}

        {stressError && (
          <div className="p-3 rounded bg-rose-500/10 border border-rose-500/30 flex items-center justify-between gap-3 text-xs font-mono text-rose-400">
            <span>{stressError}</span>
            <button
              type="button"
              onClick={onRetryStress}
              className="px-2.5 py-1 rounded bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 cursor-pointer shrink-0"
            >
              Retry Simulation
            </button>
          </div>
        )}

        {fanChart ? (
          <div className="relative w-full overflow-x-auto">
            {isLoadingStress && (
              <div className="absolute inset-0 z-10 bg-stone-950/60 backdrop-blur-[1px] flex items-center justify-center font-mono text-xs text-sky-300">
                Simulating correlated NEPSE tail paths...
              </div>
            )}
            <svg
              viewBox={`0 0 ${fanChart.width} ${fanChart.height}`}
              className="w-full min-w-[520px] h-60 select-none"
            >
              {fanChart.ticks.map((tickVal) => {
                const y = fanChart.yOf(tickVal);
                return (
                  <g key={tickVal}>
                    <line
                      x1={fanChart.padL}
                      x2={fanChart.width - fanChart.padR}
                      y1={y}
                      y2={y}
                      stroke="#292524"
                      strokeDasharray="3 3"
                    />
                    <text
                      x={fanChart.padL - 8}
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
                x1={fanChart.padL}
                x2={fanChart.width - fanChart.padR}
                y1={fanChart.zeroY}
                y2={fanChart.zeroY}
                stroke="#57534e"
                strokeWidth="1"
              />

              <path d={fanChart.bandOuter} fill="#38bdf8" fillOpacity="0.10" />
              <path d={fanChart.bandInner} fill="#38bdf8" fillOpacity="0.18" />
              <path d={fanChart.lineP95} fill="none" stroke="#34d399" strokeWidth="1.5" strokeDasharray="4 3" />
              <path d={fanChart.lineP50} fill="none" stroke="#38bdf8" strokeWidth="2.2" />
              <path d={fanChart.lineP5} fill="none" stroke="#fb7185" strokeWidth="2" />

              <text
                x={fanChart.width - fanChart.padR - 4}
                y={fanChart.yOf(fanChart.lastPoint.p95ReturnPct) - 5}
                textAnchor="end"
                fill="#34d399"
                fontSize="10"
                fontFamily="monospace"
              >
                P95 {fanChart.lastPoint.p95ReturnPct >= 0 ? '+' : ''}
                {fanChart.lastPoint.p95ReturnPct.toFixed(1)}%
              </text>
              <text
                x={fanChart.width - fanChart.padR - 4}
                y={fanChart.yOf(fanChart.lastPoint.p50ReturnPct) - 5}
                textAnchor="end"
                fill="#7dd3fc"
                fontSize="10"
                fontFamily="monospace"
              >
                P50 {fanChart.lastPoint.p50ReturnPct >= 0 ? '+' : ''}
                {fanChart.lastPoint.p50ReturnPct.toFixed(1)}%
              </text>
              <text
                x={fanChart.width - fanChart.padR - 4}
                y={fanChart.yOf(fanChart.lastPoint.p5ReturnPct) + 12}
                textAnchor="end"
                fill="#fb7185"
                fontSize="10"
                fontFamily="monospace"
              >
                P5 {fanChart.lastPoint.p5ReturnPct.toFixed(1)}%
              </text>

              <text x={fanChart.padL} y={fanChart.height - 6} fill="#78716c" fontSize="10" fontFamily="monospace">
                Session 0
              </text>
              <text
                x={fanChart.width - fanChart.padR}
                y={fanChart.height - 6}
                textAnchor="end"
                fill="#78716c"
                fontSize="10"
                fontFamily="monospace"
              >
                Session {stress?.horizonDays}
              </text>
            </svg>
          </div>
        ) : (
          <div className="h-52 flex items-center justify-center font-mono text-xs text-stone-400">
            {isLoadingStress
              ? 'Generating Student-t correlated simulation paths...'
              : 'No simulation paths generated yet.'}
          </div>
        )}

        {stress && stress.circuitLockedSymbols.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-stone-800/80 text-xs">
            <div className="flex items-center gap-2 text-amber-300 font-mono">
              <Zap className="w-3.5 h-3.5 shrink-0" />
              <span>
                Elevated ±{activeLimitBandPct}% Circuit-Lock Risk ({stress.circuitLockFrequencyPct.toFixed(1)}% of paths):{' '}
                <strong className="text-white">{stress.circuitLockedSymbols.join(' · ')}</strong>
              </span>
            </div>
            <span className="text-[11px] font-mono text-stone-400">
              Stressed Exit Horizon {stress.stressedDaysToLiquidate.toFixed(1)} Days
            </span>
          </div>
        )}
      </div>

      {/* 3. D3 Multi-Scenario Shock Sensitivity Heatmap */}
      <ShockSensitivityHeatmap
        matrix={shockMatrix}
        isLoading={isLoadingShockMatrix}
        error={shockMatrixError}
        activeScenarioId={activeScenarioId}
        onRetry={onRetryShockMatrix}
        onSelectScenarioColumn={onSelectScenarioColumn}
      />

      {/* 4. Multi-Factor Risk Summary & Sector Stress Split */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <div className="xl:col-span-2 bg-stone-900/70 border border-stone-800 rounded-lg p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-stone-800">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-sky-400" />
              <h3 className="text-sm font-semibold text-white">
                Multi-Factor Risk Summary &amp; Variance Attribution
              </h3>
            </div>
            <span className="text-[11px] font-mono text-stone-400">
              EWMA λ=0.94 + Crisis Blend · {risk.lookbackDays ?? 130}D Lookback · {risk.asOfDate}
            </span>
          </div>

          <div className="space-y-2.5">
            {risk.factorExposures.map((f) => {
              const barW = Math.max(2, Math.min(100, f.riskContributionPct));
              const isIdio = f.factorId === 'IDIOSYNCRATIC';
              return (
                <div key={f.factorId} className="space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-medium text-stone-100">{f.label}</span>
                      <span className="text-[11px] font-mono text-stone-500 tabular-nums">
                        Loading {f.portfolioLoading >= 0 ? '+' : ''}
                        {f.portfolioLoading.toFixed(2)}
                      </span>
                    </div>
                    <div className="font-mono tabular-nums flex items-center gap-3">
                      <span className="text-stone-400">{formatNprCompact(f.varianceShareNpr)}</span>
                      <span className={isIdio ? 'text-amber-300 font-semibold' : 'text-sky-300 font-semibold'}>
                        {f.riskContributionPct.toFixed(1)}%
                      </span>
                    </div>
                  </div>
                  <div className="w-full h-1.5 bg-stone-950 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${isIdio ? 'bg-amber-400/80' : 'bg-sky-500/85'}`}
                      style={{ width: `${barW}%` }}
                    />
                  </div>
                  <div className="text-[11px] text-stone-400">{f.interpretation}</div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Sector Concentration vs Stressed Drawdown */}
        <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-4 space-y-3">
          <div className="flex items-center justify-between pb-2 border-b border-stone-800">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-white">Sector Risk &amp; Shock</h3>
            </div>
            <span className="text-[11px] font-mono text-stone-400">Weight · Stress</span>
          </div>
          <div className="divide-y divide-stone-800/70 max-h-[340px] overflow-y-auto pr-1">
            {risk.sectorAllocations.map((sec) => {
              const secStress = stress?.sectorImpacts.find((s) => s.sector === sec.sector);
              return (
                <div key={sec.sector} className="py-2 first:pt-0 last:pb-0 space-y-1">
                  <div className="flex items-center justify-between text-xs gap-2">
                    <span className="font-medium text-stone-100 truncate">{sec.sector}</span>
                    <span className="font-mono tabular-nums shrink-0">
                      <span className="text-stone-300">{sec.weightPct.toFixed(1)}%</span>
                      {secStress && (
                        <span className="ml-2 text-rose-400 font-semibold">
                          {secStress.avgDrawdownPct.toFixed(1)}%
                        </span>
                      )}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] font-mono text-stone-400 tabular-nums">
                    <span>{formatNprCompact(sec.marketValueNpr)} · β {sec.avgBeta.toFixed(2)}</span>
                    <span>Risk {sec.riskSharePct.toFixed(1)}%</span>
                  </div>
                </div>
              );
            })}
          </div>

          {risk.hiddenCorrelations.length > 0 && (
            <div className="pt-2 border-t border-stone-800 space-y-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-mono text-amber-300">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>Co-Movement Clusters (|ρ| ≥ 0.55)</span>
              </div>
              {risk.hiddenCorrelations.slice(0, 3).map((pair) => (
                <div key={`${pair.symbolA}-${pair.symbolB}`} className="text-[11px] font-mono text-stone-400 flex justify-between">
                  <span>{pair.symbolA} ↔ {pair.symbolB}</span>
                  <span className="text-amber-300 tabular-nums">ρ={pair.correlation.toFixed(2)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 4. Unified Position Risk, MCTR & Stress Drawdown Table */}
      <div className="bg-stone-900/70 border border-stone-800 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-stone-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-amber-400" />
            <div>
              <h3 className="text-sm font-semibold text-white">
                Position MCTR, Liquidity Depth &amp; Stress Impact Matrix
              </h3>
              <p className="text-xs text-stone-400">
                Unified baseline marginal risk shares paired with simulated stress drawdowns and ±{activeLimitBandPct}% circuit probabilities
              </p>
            </div>
          </div>
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter ticker or sector..."
            className="bg-stone-950 border border-stone-800 focus:border-sky-500 rounded-md px-3 py-1.5 text-xs font-mono text-white placeholder-stone-500 outline-none w-48"
          />
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-stone-800 text-[11px] font-mono text-stone-400 bg-stone-950/60">
                <th className="py-2.5 px-4 font-medium">Security</th>
                <th className="py-2.5 px-3 font-medium text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('marketValueNpr')}
                    className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                  >
                    <span>Value</span>
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 font-medium text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('weightPct')}
                    className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                  >
                    <span>Wt</span>
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 font-medium text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('componentRiskPct')}
                    className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                  >
                    <span>Risk Share</span>
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 font-medium text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('daysToLiquidate')}
                    className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                  >
                    <span>Exit Horizon</span>
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 font-medium text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('expectedShockPct')}
                    className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                  >
                    <span>Stress Median</span>
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 font-medium text-right">P5 Tail Value</th>
                <th className="py-2.5 px-3 font-medium text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('circuitLockProbPct')}
                    className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                  >
                    <span>±{activeLimitBandPct}% Lock</span>
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-4 font-medium text-right">Inspect</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-800/70 text-xs">
              {unifiedRows.map((row) => (
                <tr key={row.symbol} className="hover:bg-stone-800/35 transition-colors">
                  <td className="py-2.5 px-4">
                    <div className="font-mono font-semibold text-white flex items-center gap-2">
                      <span>{row.symbol}</span>
                      <span className="text-[10px] font-normal text-sky-300">{row.regimeId}</span>
                    </div>
                    <div className="text-[11px] text-stone-400 truncate max-w-[175px]">
                      {row.shares.toLocaleString()} sh · β {row.betaToNepse.toFixed(2)} · {row.sector}
                    </div>
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-stone-100">
                    {formatNprCompact(row.marketValueNpr)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-stone-200">
                    {row.weightPct.toFixed(1)}%
                  </td>
                  <td
                    className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${
                      row.componentRiskPct > row.weightPct * 1.25 ? 'text-rose-400' : 'text-sky-300'
                    }`}
                  >
                    {row.componentRiskPct.toFixed(1)}%
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                    <span
                      className={
                        row.liquidityFlag === 'ILLIQUID'
                          ? 'text-rose-400 font-semibold'
                          : row.liquidityFlag === 'TIGHT'
                          ? 'text-amber-300'
                          : 'text-emerald-400'
                      }
                    >
                      {row.daysToLiquidate.toFixed(1)}d · {row.liquidityFlag}
                    </span>
                  </td>
                  <td
                    className={`py-2.5 px-3 text-right font-mono tabular-nums font-medium ${
                      row.expectedShockPct >= 0 ? 'text-emerald-400' : 'text-amber-300'
                    }`}
                  >
                    {stress ? `${row.expectedShockPct >= 0 ? '+' : ''}${row.expectedShockPct.toFixed(1)}%` : '—'}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-rose-300">
                    {stress ? formatNprCompact(row.stressedP5ValueNpr) : '—'}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                    {stress ? (
                      <span
                        className={
                          row.circuitLockProbPct >= 20
                            ? 'text-rose-400 font-semibold'
                            : 'text-stone-300'
                        }
                      >
                        {row.circuitLockProbPct.toFixed(1)}%
                      </span>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="py-2.5 px-4 text-right">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onInspectTicker(row.symbol)}
                        title={`Inspect ${row.symbol}`}
                        className="p-1 rounded bg-stone-800 hover:bg-stone-700 text-stone-200 cursor-pointer"
                      >
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenChart(row.symbol)}
                        title={`Open ${row.symbol} Chart`}
                        className="p-1 rounded bg-stone-800 hover:bg-stone-700 text-sky-300 cursor-pointer"
                      >
                        <CandlestickChart className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
