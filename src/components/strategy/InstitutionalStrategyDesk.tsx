import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  GitBranch,
  RefreshCw,
  Loader2,
  ShieldAlert,
  CandlestickChart,
  Building2,
  TrendingUp,
  Layers,
  CheckCircle2,
  Clock,
  PauseCircle,
  ArrowUpRight,
  ShieldCheck
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip
} from 'recharts';
import type { NepseStock } from '../../data/nepseData';
import type {
  InstitutionalStrategyDeskPayload,
  InstitutionalPlaybookPayload,
  PlaybookAuditProof
} from '../../types/researchAndStrategy';
import type { IntelligencePortfolioInput } from '../../types/intelligenceCore';
import { fetchInstitutionalPlaybooks } from '../../services/quantMathClient';
import { StrategyAuditDrawer } from './StrategyAuditDrawer';

export interface InstitutionalStrategyDeskProps {
  stocks: NepseStock[];
  watchlistSymbols?: string[];
  initialSymbol?: string | null;
  onInspectTicker?: (symbol: string) => void;
  onOpenChart?: (symbol: string) => void;
  onSendBasketToRiskOs?: (portfolio: IntelligencePortfolioInput) => void;
}

type RegimeFitFilter = 'ALL' | 'ACTIVE_FIT' | 'SELECTIVE';
type ArchetypeFilter = 'ALL' | 'INDEX_ENHANCEMENT' | 'TACTICAL_ALPHA';

function formatAdtvCompact(adtvNpr: number): string {
  if (adtvNpr >= 10_000_000) return `रू ${(adtvNpr / 10_000_000).toFixed(2)} Cr`;
  return `रू ${(adtvNpr / 100_000).toFixed(1)} L`;
}

function getStatusDisplay(status: InstitutionalPlaybookPayload['regimeFitStatus']) {
  if (status === 'ACTIVE_FIT') {
    return {
      label: 'Active Fit',
      textClass: 'text-emerald-400',
      Icon: CheckCircle2
    };
  }
  if (status === 'SELECTIVE') {
    return {
      label: 'Selective',
      textClass: 'text-amber-300',
      Icon: Clock
    };
  }
  return {
    label: 'Standby',
    textClass: 'text-stone-400',
    Icon: PauseCircle
  };
}

export const InstitutionalStrategyDesk: React.FC<InstitutionalStrategyDeskProps> = ({
  stocks,
  watchlistSymbols = [],
  onInspectTicker,
  onOpenChart,
  onSendBasketToRiskOs
}) => {
  const [deskData, setDeskData] = useState<InstitutionalStrategyDeskPayload | null>(null);
  const [selectedPlaybookId, setSelectedPlaybookId] = useState<string>('ZHIZENG_BALANCED_TE5');
  const [auditDrawerPlaybookId, setAuditDrawerPlaybookId] = useState<string | null>(null);
  const [fitFilter, setFitFilter] = useState<RegimeFitFilter>('ALL');
  const [archetypeFilter, setArchetypeFilter] = useState<ArchetypeFilter>('ALL');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deskNotice, setDeskNotice] = useState<string | null>(null);
  const workbenchRef = useRef<HTMLDivElement | null>(null);

  const loadPlaybooks = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const payload = await fetchInstitutionalPlaybooks(watchlistSymbols);
      setDeskData(payload);
      if (payload.playbooks.length > 0 && !payload.playbooks.some((p) => p.id === selectedPlaybookId)) {
        setSelectedPlaybookId(payload.playbooks[0].id);
      }
    } catch (e: any) {
      setError(e?.message || 'Unable to load Institutional Strategy Desk.');
    } finally {
      setIsLoading(false);
    }
  }, [watchlistSymbols, selectedPlaybookId]);

  useEffect(() => {
    void loadPlaybooks();
  }, [loadPlaybooks]);

  const filteredPlaybooks = useMemo(() => {
    const all = deskData?.playbooks || [];
    return all.filter((p) => {
      if (fitFilter !== 'ALL' && p.regimeFitStatus !== fitFilter) return false;
      if (archetypeFilter !== 'ALL') {
        const arch = p.playbookArchetype || 'TACTICAL_ALPHA';
        if (arch !== archetypeFilter) return false;
      }
      return true;
    });
  }, [deskData, fitFilter, archetypeFilter]);

  const activePlaybook = useMemo(() => {
    const pool = filteredPlaybooks.length > 0 ? filteredPlaybooks : deskData?.playbooks || [];
    if (!pool.length) return null;
    return pool.find((p) => p.id === selectedPlaybookId) || pool[0];
  }, [filteredPlaybooks, deskData, selectedPlaybookId]);

  const auditDrawerPlaybook = useMemo(() => {
    if (!auditDrawerPlaybookId || !deskData) return null;
    return deskData.playbooks.find((p) => p.id === auditDrawerPlaybookId) || null;
  }, [auditDrawerPlaybookId, deskData]);

  const handleAuditUpdated = useCallback((playbookId: string, proof: PlaybookAuditProof) => {
    setDeskData((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        playbooks: prev.playbooks.map((p) => (p.id === playbookId ? { ...p, auditProof: proof } : p))
      };
    });
  }, []);

  const handleSelectPlaybook = (playbookId: string, scrollIntoView = false) => {
    setSelectedPlaybookId(playbookId);
    if (scrollIntoView && workbenchRef.current) {
      workbenchRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleStressTestInRiskOs = (playbook: InstitutionalPlaybookPayload | null) => {
    if (!playbook) return;
    const modelNotionalNpr = 1_000_000;
    const positions = playbook.allocations
      .map((row) => {
        const liveStock = stocks.find((s) => s.symbol === row.symbol);
        const px = liveStock?.ltp && liveStock.ltp > 0 ? liveStock.ltp : row.ltp;
        if (px <= 0) return null;
        const targetRupees = (row.targetWeightPct / 100) * modelNotionalNpr;
        const shares = Math.max(10, Math.round(targetRupees / px));
        return {
          symbol: row.symbol,
          shares,
          avgCostNpr: Math.round(px * 100) / 100
        };
      })
      .filter((p): p is NonNullable<typeof p> => Boolean(p));

    if (positions.length === 0) return;

    const totalAllocated = positions.reduce((acc, p) => acc + p.shares * p.avgCostNpr, 0);
    const portfolio: IntelligencePortfolioInput = {
      id: `playbook_${playbook.id.toLowerCase()}`,
      name: `${playbook.title} (Model Basket)`,
      source: 'CUSTOM',
      cashNpr: Math.max(0, Math.round(modelNotionalNpr - totalAllocated)),
      positions
    };

    if (onSendBasketToRiskOs) {
      onSendBasketToRiskOs(portfolio);
    } else {
      setDeskNotice(`Constructed ${positions.length}-stock Risk OS basket for ${playbook.title}.`);
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Institutional Strategy Desk Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-stone-800 pb-3.5">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-stone-400">
            <span className="font-semibold text-white text-base tracking-tight inline-flex items-center gap-2">
              <GitBranch className="w-4 h-4 text-sky-400 shrink-0" />
              <span>Institutional Strategy Desk</span>
            </span>
            {deskData && (
              <>
                <span aria-hidden="true" className="text-stone-600">·</span>
                <span className="font-mono text-sky-300">{deskData.marketRegimeLabel}</span>
                <span aria-hidden="true" className="text-stone-600">·</span>
                <span className="font-mono tabular-nums">{deskData.playbooks.length} Audited Playbooks</span>
                {deskData.dataLakeHealth && (
                  <>
                    <span aria-hidden="true" className="text-stone-600">·</span>
                    <span className="font-mono tabular-nums text-stone-300">
                      {deskData.dataLakeHealth.totalSecuritiesMaster} securities ({deskData.dataLakeHealth.delistedMergedCount} delisted/merged · calendar gap-aware)
                    </span>
                  </>
                )}
              </>
            )}
          </div>
          <p className="text-xs text-stone-400">
            Ready-to-execute NEPSE quantitative playbooks driven directly by hidden multi-engine signals and real brokerage, SEBON, DP &amp; CGT accounting.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* Playbook Archetype Filter */}
          <div className="flex items-center gap-1 p-1 bg-stone-950 border border-stone-800 rounded-lg text-xs font-mono">
            {(
              [
                { id: 'ALL', label: 'All Tiers' },
                { id: 'INDEX_ENHANCEMENT', label: 'ZhiZeng Index' },
                { id: 'TACTICAL_ALPHA', label: 'Tactical Alpha' }
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setArchetypeFilter(tab.id)}
                className={`px-2.5 py-1 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  archetypeFilter === tab.id
                    ? 'bg-emerald-500 text-black font-semibold'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Interactive Regime Fit Filter */}
          <div className="flex items-center gap-1 p-1 bg-stone-950 border border-stone-800 rounded-lg text-xs font-mono">
            {(
              [
                { id: 'ALL', label: 'All Fit' },
                { id: 'ACTIVE_FIT', label: 'Active Fit' },
                { id: 'SELECTIVE', label: 'Selective' }
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFitFilter(tab.id)}
                className={`px-2.5 py-1 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  fitFilter === tab.id
                    ? 'bg-sky-500 text-black font-semibold'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void loadPlaybooks()}
            disabled={isLoading}
            className="px-3.5 py-1.5 rounded-lg bg-stone-900 hover:bg-stone-800 disabled:opacity-50 border border-stone-700 text-xs font-mono text-sky-300 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
            <span>{isLoading ? 'Recalculating...' : 'Re-Audit Desk'}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="px-4 py-3 rounded-lg bg-rose-950/40 border border-rose-500/40 text-xs font-mono text-rose-200 flex items-center justify-between gap-2">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadPlaybooks()}
            className="px-3 py-1 rounded bg-rose-500/20 border border-rose-500/40 cursor-pointer whitespace-nowrap shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {deskNotice && (
        <div className="px-4 py-2.5 rounded-lg bg-emerald-950/30 border border-emerald-500/35 text-xs font-mono text-emerald-300">
          {deskNotice}
        </div>
      )}

      {isLoading && !deskData && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-52 rounded-lg bg-stone-900/60 border border-stone-800 animate-pulse" />
          ))}
        </div>
      )}

      {/* DEDICATED PLAYBOOKS GRID */}
      {deskData && (
        <>
          {(deskData.pythonMlStatus || deskData.dualKillSwitchPosture) && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
              {deskData.pythonMlStatus && (
                <div className="bg-stone-900/75 border border-stone-800 rounded-lg px-4 py-3 space-y-1">
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                    <span className="text-stone-400 uppercase tracking-wide">Qlib Alpha158 + XGBoost</span>
                    <span className={deskData.pythonMlStatus.workerActive ? 'text-emerald-400 font-semibold' : 'text-amber-300 font-semibold'}>
                      {deskData.pythonMlStatus.workerActive ? 'PYTHON WORKER LIVE' : 'TS DETERMINISTIC FALLBACK'}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums text-white pt-0.5">
                    <span>
                      Rank IC <strong className="text-sky-300">{deskData.pythonMlStatus.rollingRankIc.toFixed(3)}</strong>
                    </span>
                    <span className="text-stone-600">·</span>
                    <span>
                      DDG-DA <strong className={deskData.pythonMlStatus.ddgdaActive ? 'text-emerald-400' : 'text-stone-300'}>
                        {deskData.pythonMlStatus.ddgdaActive ? 'Drift-Weighted' : 'Nominal'}
                      </strong>
                    </span>
                    <span className="text-stone-600">·</span>
                    <span>
                      CH-4 Core <strong>{deskData.pythonMlStatus.coreUniverseCount}</strong> / Quarantined{' '}
                      <strong className="text-amber-300">{deskData.pythonMlStatus.quarantinedMicrocapCount}</strong>
                    </span>
                  </div>
                  {deskData.pythonMlStatus.topFeatureImportances.length > 0 && (
                    <div className="text-[11px] font-mono text-stone-400 truncate">
                      Top Drivers:{' '}
                      {deskData.pythonMlStatus.topFeatureImportances
                        .slice(0, 3)
                        .map((f) => `${f.feature} ${f.importancePct.toFixed(0)}%`)
                        .join(' · ')}
                    </div>
                  )}
                </div>
              )}

              {deskData.dualKillSwitchPosture && (
                <div className="bg-stone-900/75 border border-stone-800 rounded-lg px-4 py-3 space-y-1">
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                    <span className="text-stone-400 uppercase tracking-wide">Dual-Regime Kill-Switch</span>
                    <span
                      className={
                        deskData.dualKillSwitchPosture.crashTriggerActive
                          ? 'text-rose-400 font-semibold'
                          : deskData.dualKillSwitchPosture.meltUpTriggerActive
                          ? 'text-amber-300 font-semibold'
                          : 'text-emerald-400 font-semibold'
                      }
                    >
                      {deskData.dualKillSwitchPosture.statusLabel}
                    </span>
                  </div>
                  <div className="text-xs font-mono tabular-nums text-white pt-0.5">
                    Dynamic Cash Overlay:{' '}
                    <strong className="text-sky-300">
                      {deskData.dualKillSwitchPosture.recommendedCashOverlayPct.toFixed(0)}%
                    </strong>{' '}
                    <span className="text-stone-400">
                      ({deskData.dualKillSwitchPosture.crashTriggerActive ? 'Crash Freeze Defense' : deskData.dualKillSwitchPosture.meltUpTriggerActive ? 'Melt-Up Discipline' : 'Fully Invested Band'})
                    </span>
                  </div>
                  <div className="text-[11px] text-stone-400 truncate">
                    {deskData.dualKillSwitchPosture.rationale}
                  </div>
                </div>
              )}

              {deskData.pythonMlStatus && (
                <div className="bg-stone-900/75 border border-stone-800 rounded-lg px-4 py-3 space-y-1">
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                    <span className="text-stone-400 uppercase tracking-wide">Crowding &amp; SEBON Aug 2026</span>
                    <span
                      className={
                        deskData.pythonMlStatus.crowdingRegime === 'PRE_CROWDING'
                          ? 'text-emerald-400 font-semibold'
                          : deskData.pythonMlStatus.crowdingRegime === 'ELEVATED_CROWDING'
                          ? 'text-amber-300 font-semibold'
                          : 'text-rose-400 font-semibold'
                      }
                    >
                      {deskData.pythonMlStatus.crowdingRegime.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <div className="text-xs font-mono tabular-nums text-white pt-0.5">
                    Crowding Index <strong className="text-sky-300">{deskData.pythonMlStatus.crowdingIndex.toFixed(0)}/100</strong>
                    <span className="text-stone-600 mx-1.5">·</span>
                    <span className="text-stone-300">Daily Batch + Human TMS Gate</span>
                  </div>
                  <div className="text-[11px] text-stone-400 truncate">
                    Long-only ≤100% cash equity (pre-Jan 2027 margin window) · T+2 settlement aware
                  </div>
                </div>
              )}
            </div>
          )}

          {filteredPlaybooks.length === 0 ? (
            <div className="bg-stone-900/60 border border-stone-800 rounded-lg p-8 text-center space-y-2">
              <p className="text-xs font-mono text-stone-300">No playbooks match the selected filters right now.</p>
              <button
                type="button"
                onClick={() => {
                  setFitFilter('ALL');
                  setArchetypeFilter('ALL');
                }}
                className="px-3 py-1.5 rounded bg-sky-500 text-black text-xs font-mono font-semibold cursor-pointer"
              >
                Show All Playbooks
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {filteredPlaybooks.map((pb) => {
                const selected = activePlaybook?.id === pb.id;
                const statusMeta = getStatusDisplay(pb.regimeFitStatus);
                const StatusIcon = statusMeta.Icon;
                const alphaPct = pb.metrics.netReturn1yPct - pb.metrics.benchmarkReturn1yPct;

                return (
                  <div
                    key={pb.id}
                    onClick={() => handleSelectPlaybook(pb.id, true)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleSelectPlaybook(pb.id, true);
                      }
                    }}
                    className={`rounded-lg border p-4 flex flex-col justify-between gap-3 transition-colors cursor-pointer ${
                      selected
                        ? 'bg-stone-900 border-sky-500/75'
                        : 'bg-stone-950/90 hover:bg-stone-900/75 border-stone-800'
                    }`}
                  >
                    <div className="space-y-2.5">
                      {/* Clean zero-pill metadata header line */}
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-1.5 text-stone-400 font-mono truncate">
                          <span className="text-sky-300 font-medium truncate">{pb.categoryLabel}</span>
                          <span aria-hidden="true" className="text-stone-600">·</span>
                          <span className="truncate">{pb.horizonLabel}</span>
                        </div>
                        <span className={`inline-flex items-center gap-1 text-xs font-mono font-semibold shrink-0 whitespace-nowrap ${statusMeta.textClass}`}>
                          <StatusIcon className="w-3.5 h-3.5 shrink-0" />
                          <span>{statusMeta.label}</span>
                        </span>
                      </div>

                      <h2 className="text-sm font-bold text-white leading-snug">{pb.title}</h2>
                      <p className="text-xs text-stone-400 leading-relaxed line-clamp-2">{pb.thesis}</p>

                      {/* Top Model Allocation Tickers Inline Preview */}
                      <div className="pt-1 text-[11px] font-mono text-stone-300 tabular-nums truncate">
                        <span className="text-stone-500 mr-1.5">Top Weights:</span>
                        {pb.allocations.slice(0, 3).map((a, idx) => (
                          <React.Fragment key={a.symbol}>
                            {idx > 0 && <span className="text-stone-600 mx-1.5">·</span>}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenChart?.(a.symbol);
                              }}
                              className="text-stone-200 hover:text-sky-300 underline decoration-stone-700 cursor-pointer"
                            >
                              {a.symbol} {a.targetWeightPct.toFixed(0)}%
                            </button>
                          </React.Fragment>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-3 pt-2.5 border-t border-stone-800/80">
                      {/* 4-Metric Tabular Audit Row */}
                      <div className="grid grid-cols-4 gap-2 text-xs font-mono tabular-nums">
                        <div>
                          <div className="text-[10px] text-stone-500">Net CAGR</div>
                          <div className={pb.metrics.netCagrPct >= 0 ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
                            {pb.metrics.netCagrPct >= 0 ? '+' : ''}
                            {pb.metrics.netCagrPct.toFixed(1)}%
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-stone-500">
                            {pb.playbookArchetype === 'INDEX_ENHANCEMENT' && pb.realizedTrackingErrorPct !== undefined
                              ? 'TE / IR'
                              : 'Sharpe'}
                          </div>
                          <div className="text-white font-semibold">
                            {pb.playbookArchetype === 'INDEX_ENHANCEMENT' && pb.realizedTrackingErrorPct !== undefined
                              ? `${pb.realizedTrackingErrorPct.toFixed(1)}% · ${(pb.informationRatio ?? 0).toFixed(2)}`
                              : pb.metrics.sharpeRatio.toFixed(2)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-stone-500">Max DD</div>
                          <div className="text-rose-400 font-semibold">{pb.metrics.maxDrawdownPct.toFixed(1)}%</div>
                        </div>
                        <div>
                          <div className="text-[10px] text-stone-500">
                            {pb.playbookArchetype === 'INDEX_ENHANCEMENT' ? 'Active Alpha' : 'vs NEPSE'}
                          </div>
                          <div className={alphaPct >= 0 ? 'text-sky-300 font-semibold' : 'text-amber-300 font-semibold'}>
                            {alphaPct >= 0 ? '+' : ''}
                            {alphaPct.toFixed(1)}%
                          </div>
                        </div>
                      </div>

                      {/* Grid Card Actions */}
                      <div className="flex items-center justify-between gap-2 pt-1">
                        <span className="text-[11px] font-mono text-stone-400 tabular-nums inline-flex items-center gap-1.5 truncate">
                          {pb.auditProof ? (
                            <span>
                              DSR {pb.auditProof.deflatedSharpeRatio.toFixed(2)} · WFE {pb.auditProof.walkForwardEfficiencyPct.toFixed(0)}%
                              {(pb.cashOverlayPct ?? 0) > 0 ? ` · ${pb.cashOverlayPct?.toFixed(0)}% Cash` : ''}
                            </span>
                          ) : (
                            <span>{selected ? 'Active Workbench Below' : 'Inspect Basket & Curve'}</span>
                          )}
                          <ArrowUpRight className="w-3 h-3 text-sky-400 shrink-0" />
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setAuditDrawerPlaybookId(pb.id);
                            }}
                            className="px-2 py-1 rounded bg-stone-900 hover:bg-stone-800 border border-stone-700 text-[11px] font-mono text-emerald-300 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <ShieldCheck className="w-3 h-3" />
                            <span>Audit Proof</span>
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleStressTestInRiskOs(pb);
                            }}
                            className="px-2 py-1 rounded bg-stone-900 hover:bg-stone-800 border border-stone-700 text-[11px] font-mono text-sky-300 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <ShieldAlert className="w-3 h-3" />
                            <span>Stress</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* SELECTED PLAYBOOK DEEP WORKBENCH */}
          {activePlaybook && (
            <div ref={workbenchRef} className="space-y-4 pt-2 border-t border-stone-800">
              {/* Audited Summary & Risk OS Stress Handoff */}
              <div className="bg-stone-900/75 border border-stone-800 rounded-lg p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 max-w-3xl">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-stone-400">
                      <span className="text-sky-300 font-semibold">{activePlaybook.categoryLabel}</span>
                      <span aria-hidden="true" className="text-stone-600">·</span>
                      <span>{activePlaybook.horizonLabel}</span>
                      <span aria-hidden="true" className="text-stone-600">·</span>
                      <span>{activePlaybook.capacityLabel}</span>
                      <span aria-hidden="true" className="text-stone-600">·</span>
                      <span>{activePlaybook.riskBudgetLabel}</span>
                    </div>
                    <h2 className="text-base font-bold text-white">{activePlaybook.title}</h2>
                    <p className="text-xs text-stone-300 leading-relaxed">{activePlaybook.thesis}</p>
                    <p className="text-xs font-mono text-stone-400 pt-0.5">
                      Current Regime Assessment: <strong className="text-stone-200">{activePlaybook.regimeFitReason}</strong>
                    </p>
                    {(activePlaybook.signalCadenceLabel || activePlaybook.executionGateLabel) && (
                      <p className="text-[11px] font-mono text-stone-400">
                        {activePlaybook.signalCadenceLabel || 'Daily Batch Rebalance'} · {activePlaybook.executionGateLabel || 'SEBON Aug 2026 Human TMS Gate'}
                        {activePlaybook.ch4QuarantinedCount !== undefined ? ` · ${activePlaybook.ch4QuarantinedCount} CH-4 microcaps excluded` : ''}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setAuditDrawerPlaybookId(activePlaybook.id)}
                      className="px-3.5 py-2 rounded-lg bg-stone-950 hover:bg-stone-800 border border-stone-700 text-emerald-300 text-xs font-mono font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>Inspect Section H Audit Proof</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleStressTestInRiskOs(activePlaybook)}
                      className="px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-black text-xs font-mono font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <ShieldAlert className="w-3.5 h-3.5" />
                      <span>Stress Test Basket in Risk OS</span>
                    </button>
                  </div>
                </div>

                {/* Audited Metrics Summary Strip */}
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 pt-3 border-t border-stone-800">
                  <div>
                    <div className="text-[11px] font-mono text-stone-400">Net CAGR</div>
                    <div
                      className={`text-sm font-mono font-bold tabular-nums mt-0.5 ${
                        activePlaybook.metrics.netCagrPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {activePlaybook.metrics.netCagrPct >= 0 ? '+' : ''}
                      {activePlaybook.metrics.netCagrPct.toFixed(1)}%
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-mono text-stone-400">
                      {activePlaybook.realizedTrackingErrorPct !== undefined ? 'Tracking Error / IR' : 'Sharpe / Sortino'}
                    </div>
                    <div className="text-sm font-mono font-bold tabular-nums text-white mt-0.5">
                      {activePlaybook.realizedTrackingErrorPct !== undefined
                        ? `${activePlaybook.realizedTrackingErrorPct.toFixed(1)}% / ${(activePlaybook.informationRatio ?? 0).toFixed(2)}`
                        : `${activePlaybook.metrics.sharpeRatio.toFixed(2)} / ${activePlaybook.metrics.sortinoRatio.toFixed(2)}`}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-mono text-stone-400">Max Drawdown</div>
                    <div className="text-sm font-mono font-bold tabular-nums text-rose-400 mt-0.5">
                      {activePlaybook.metrics.maxDrawdownPct.toFixed(2)}%
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-mono text-stone-400">Win Rate / PF</div>
                    <div className="text-sm font-mono font-bold tabular-nums text-sky-300 mt-0.5">
                      {activePlaybook.metrics.winRatePct.toFixed(0)}% · {activePlaybook.metrics.profitFactor.toFixed(2)}x
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-mono text-stone-400">
                      {activePlaybook.cashOverlayPct !== undefined ? 'Kill-Switch Cash' : 'Calmar Ratio'}
                    </div>
                    <div className="text-sm font-mono font-bold tabular-nums text-stone-200 mt-0.5">
                      {activePlaybook.cashOverlayPct !== undefined
                        ? `${activePlaybook.cashOverlayPct.toFixed(0)}% Cash Buffer`
                        : activePlaybook.metrics.calmarRatio.toFixed(2)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-mono text-stone-400">NEPSE Fee &amp; Tax Drag</div>
                    <div className="text-sm font-mono font-bold tabular-nums text-amber-300 mt-0.5">
                      {activePlaybook.metrics.costDragPct.toFixed(2)}%
                    </div>
                  </div>
                </div>
              </div>

              {/* Live Model Allocations Table */}
              <div className="bg-stone-900/75 border border-stone-800 rounded-lg overflow-hidden">
                <div className="px-4 py-3 border-b border-stone-800 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Layers className="w-4 h-4 text-sky-400" />
                    <h3 className="text-sm font-semibold text-white">Live Model Allocations &amp; Risk Levels</h3>
                  </div>
                  <span className="text-xs font-mono text-stone-400">
                    As of {deskData.asOfDate} · Inverse-volatility risk weighted
                  </span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-stone-800 text-[11px] font-mono text-stone-400 bg-stone-950/60">
                        <th className="py-2.5 px-4">Ticker · CH-4 Tier</th>
                        <th className="py-2.5 px-3 text-right">Weight · Active</th>
                        <th className="py-2.5 px-3 text-right">LTP</th>
                        <th className="py-2.5 px-3">Bias</th>
                        <th className="py-2.5 px-3">Limit Band &amp; Fill</th>
                        <th className="py-2.5 px-3 text-right">Invalidation Stop</th>
                        <th className="py-2.5 px-3 text-right">20D ADTV</th>
                        <th className="py-2.5 px-3">Signal Driver</th>
                        <th className="py-2.5 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-800/70">
                      {activePlaybook.allocations.map((row) => (
                        <tr key={row.symbol} className="hover:bg-stone-900/90 transition-colors">
                          <td className="py-2.5 px-4 whitespace-nowrap">
                            <div className="font-mono font-bold text-white flex items-center gap-1.5">
                              <span>{row.symbol}</span>
                              {row.ch4Bucket && (
                                <span className={`text-[10px] font-normal ${row.ch4Bucket === 'CORE_TOP_70' ? 'text-emerald-400' : 'text-amber-300'}`}>
                                  {row.ch4Bucket === 'CORE_TOP_70' ? 'CH-4 Core' : 'Microcap'}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-stone-400">{row.sector}</div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                            <div className="font-bold text-sky-300">{row.targetWeightPct.toFixed(1)}%</div>
                            {row.activeWeightPct !== undefined && (
                              <div className={`text-[10px] ${row.activeWeightPct >= 0 ? 'text-emerald-400' : 'text-stone-400'}`}>
                                {row.activeWeightPct >= 0 ? '+' : ''}{row.activeWeightPct.toFixed(1)}% act
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                            <div className="text-white">रू {row.ltp.toLocaleString('en-NP')}</div>
                            <div className={`text-[11px] ${row.changePercent >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {row.changePercent >= 0 ? '+' : ''}
                              {row.changePercent.toFixed(2)}%
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-mono font-semibold whitespace-nowrap">
                            <span
                              className={
                                row.actionBias === 'BUY'
                                  ? 'text-emerald-400'
                                  : row.actionBias === 'ACCUMULATE'
                                  ? 'text-sky-300'
                                  : 'text-stone-300'
                              }
                            >
                              {row.actionBias}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 font-mono tabular-nums whitespace-nowrap">
                            <div className="text-stone-200">{row.entryBandLabel}</div>
                            {row.expectedFillProbPct !== undefined && (
                              <div className={`text-[10px] ${row.limitMagnetRegime && row.limitMagnetRegime !== 'NORMAL' ? 'text-amber-300' : 'text-stone-400'}`}>
                                ±{row.limitBandWidthPct ?? 10}% · {row.expectedFillProbPct}% fill
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-rose-400 whitespace-nowrap">
                            रू {row.invalidationLevelNpr.toLocaleString('en-NP')}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-stone-300 whitespace-nowrap">
                            {formatAdtvCompact(row.adtv20dNpr)}
                          </td>
                          <td className="py-2.5 px-3 text-xs text-stone-300 min-w-[210px]">
                            {row.catalystSummary}
                          </td>
                          <td className="py-2.5 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {onOpenChart && (
                                <button
                                  type="button"
                                  onClick={() => onOpenChart(row.symbol)}
                                  title={`Open Chart Drawer for ${row.symbol}`}
                                  className="px-2 py-1 rounded bg-stone-950 hover:bg-stone-800 border border-stone-800 text-sky-300 inline-flex items-center gap-1 text-[11px] font-mono cursor-pointer"
                                >
                                  <CandlestickChart className="w-3.5 h-3.5" />
                                  <span>Chart</span>
                                </button>
                              )}
                              {onInspectTicker && (
                                <button
                                  type="button"
                                  onClick={() => onInspectTicker(row.symbol)}
                                  title={`Inspect Fundamentals for ${row.symbol}`}
                                  className="p-1.5 rounded bg-stone-950 hover:bg-stone-800 border border-stone-800 text-stone-300 hover:text-white cursor-pointer"
                                >
                                  <Building2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Dual Equity vs NEPSE & Drawdown Charts */}
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                <div className="bg-stone-900/75 border border-stone-800 rounded-lg p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-xs font-semibold text-white">
                      <TrendingUp className="w-4 h-4 text-emerald-400" />
                      <span>Model Equity Curve vs NEPSE Index (रू 10L Base)</span>
                    </div>
                    <span className="text-[11px] font-mono text-stone-400">Net of NEPSE brokerage + CGT</span>
                  </div>
                  <div className="h-56 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={activePlaybook.equityCurve}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#292524" />
                        <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#a8a29e' }} minTickGap={28} />
                        <YAxis
                          tick={{ fontSize: 10, fill: '#a8a29e' }}
                          tickFormatter={(v) => `${(Number(v) / 100_000).toFixed(1)}L`}
                          domain={['auto', 'auto']}
                        />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#0c0a09',
                            border: '1px solid #292524',
                            fontSize: '11px',
                            fontFamily: 'monospace'
                          }}
                          formatter={(val: any, name: string) => [
                            `रू ${Math.round(Number(val)).toLocaleString('en-NP')}`,
                            name === 'strategyEquity' ? 'Playbook NAV' : 'NEPSE Benchmark'
                          ]}
                        />
                        <Line type="monotone" dataKey="strategyEquity" stroke="#38bdf8" strokeWidth={2} dot={false} name="strategyEquity" />
                        <Line
                          type="monotone"
                          dataKey="benchmarkEquity"
                          stroke="#78716c"
                          strokeWidth={1.5}
                          strokeDasharray="4 4"
                          dot={false}
                          name="benchmarkEquity"
                        />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="bg-stone-900/75 border border-stone-800 rounded-lg p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-white">Trailing Drawdown Profile (%)</span>
                    <span className="text-[11px] font-mono text-rose-400 tabular-nums">
                      Max {activePlaybook.metrics.maxDrawdownPct.toFixed(2)}%
                    </span>
                  </div>
                  <div className="h-56 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={activePlaybook.equityCurve}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#292524" />
                        <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#a8a29e' }} minTickGap={28} />
                        <YAxis tick={{ fontSize: 10, fill: '#a8a29e' }} tickFormatter={(v) => `${Number(v).toFixed(0)}%`} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#0c0a09',
                            border: '1px solid #292524',
                            fontSize: '11px',
                            fontFamily: 'monospace'
                          }}
                          formatter={(val: any) => [`${Number(val).toFixed(2)}%`, 'Drawdown']}
                        />
                        <Area
                          type="monotone"
                          dataKey="drawdownPct"
                          stroke="#fb7185"
                          fill="#fb7185"
                          fillOpacity={0.18}
                          strokeWidth={1.75}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>

              {/* Audited Rebalance Ledger */}
              {activePlaybook.recentTrades.length > 0 && (
                <div className="bg-stone-900/75 border border-stone-800 rounded-lg overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-stone-800 flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-white">Recent Audited Rebalance Ledger</h3>
                    <span className="text-[11px] font-mono text-stone-400 tabular-nums">
                      Annual Turnover ~{activePlaybook.metrics.annualTurnoverPct.toFixed(0)}%
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs font-mono">
                      <thead>
                        <tr className="border-b border-stone-800 text-[10px] text-stone-400 bg-stone-950/60">
                          <th className="py-2 px-4">Date</th>
                          <th className="py-2 px-3">Ticker</th>
                          <th className="py-2 px-3">Action</th>
                          <th className="py-2 px-3 text-right">Exec Price</th>
                          <th className="py-2 px-3 text-right">Realized Return</th>
                          <th className="py-2 px-3 text-right">Fees &amp; CGT</th>
                          <th className="py-2 px-4">Audit Note</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-800/60">
                        {activePlaybook.recentTrades.map((tr) => (
                          <tr key={tr.id} className="hover:bg-stone-900/90">
                            <td className="py-2 px-4 text-stone-400 tabular-nums whitespace-nowrap">{tr.date}</td>
                            <td className="py-2 px-3 font-bold text-white">{tr.symbol}</td>
                            <td className="py-2 px-3">
                              <span
                                className={
                                  tr.action === 'ENTRY'
                                    ? 'text-emerald-400'
                                    : tr.action === 'EXIT'
                                    ? 'text-rose-400'
                                    : 'text-sky-300'
                                }
                              >
                                {tr.action}
                              </span>
                            </td>
                            <td className="py-2 px-3 text-right tabular-nums text-stone-200">
                              रू {tr.priceNpr.toLocaleString('en-NP')}
                            </td>
                            <td className="py-2 px-3 text-right tabular-nums">
                              {tr.netReturnPct !== null ? (
                                <span className={tr.netReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                                  {tr.netReturnPct >= 0 ? '+' : ''}
                                  {tr.netReturnPct.toFixed(2)}%
                                </span>
                              ) : (
                                <span className="text-stone-500">—</span>
                              )}
                            </td>
                            <td className="py-2 px-3 text-right tabular-nums text-amber-300">
                              रू {Math.round(tr.feesNpr).toLocaleString('en-NP')}
                            </td>
                            <td className="py-2 px-4 text-stone-400 font-sans text-xs">{tr.note}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}

      <StrategyAuditDrawer
        isOpen={Boolean(auditDrawerPlaybookId && auditDrawerPlaybook)}
        playbook={auditDrawerPlaybook}
        dataLakeHealth={deskData?.dataLakeHealth}
        watchlistSymbols={watchlistSymbols}
        onClose={() => setAuditDrawerPlaybookId(null)}
        onAuditUpdated={handleAuditUpdated}
      />
    </div>
  );
};
