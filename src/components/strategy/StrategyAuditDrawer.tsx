import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  ShieldCheck,
  RefreshCw,
  Loader2,
  CloudUpload,
  CheckCircle2,
  AlertTriangle,
  Layers,
  Scale
} from 'lucide-react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip
} from 'recharts';
import type {
  CapacityImpactTier,
  DataLakeHealthSummary,
  InstitutionalPlaybookPayload,
  PlaybookAuditProof
} from '../../types/researchAndStrategy';
import { runPlaybookSectionHAudit } from '../../services/quantMathClient';
import { auth, savePlaybookAuditToCloud } from '../../lib/firebase';

export interface StrategyAuditDrawerProps {
  isOpen: boolean;
  playbook: InstitutionalPlaybookPayload | null;
  dataLakeHealth?: DataLakeHealthSummary;
  watchlistSymbols?: string[];
  onClose: () => void;
  onAuditUpdated?: (playbookId: string, proof: PlaybookAuditProof) => void;
}

function getVerdictMeta(verdict: PlaybookAuditProof['auditVerdict']) {
  if (verdict === 'VERIFIED_EDGE') {
    return {
      label: 'VERIFIED EDGE',
      textClass: 'text-emerald-400',
      Icon: CheckCircle2
    };
  }
  if (verdict === 'SELECTIVE_CAUTION') {
    return {
      label: 'SELECTIVE CAUTION',
      textClass: 'text-amber-300',
      Icon: AlertTriangle
    };
  }
  return {
    label: 'OVERFIT RISK',
    textClass: 'text-rose-400',
    Icon: AlertTriangle
  };
}

export const StrategyAuditDrawer: React.FC<StrategyAuditDrawerProps> = ({
  isOpen,
  playbook,
  dataLakeHealth,
  watchlistSymbols = [],
  onClose,
  onAuditUpdated
}) => {
  const [selectedTierId, setSelectedTierId] = useState<CapacityImpactTier['tierId']>('50L');
  const [settlementCycle, setSettlementCycle] = useState<'T+2' | 'T+1'>('T+2');
  const [isAuditing, setIsAuditing] = useState(false);
  const [isSavingCloud, setIsSavingCloud] = useState(false);
  const [drawerNotice, setDrawerNotice] = useState<string | null>(null);
  const [drawerError, setDrawerError] = useState<string | null>(null);
  const [liveProof, setLiveProof] = useState<PlaybookAuditProof | null>(null);

  useEffect(() => {
    setLiveProof(playbook?.auditProof || null);
    setDrawerNotice(null);
    setDrawerError(null);
  }, [playbook?.id, playbook?.auditProof]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  const proof = liveProof || playbook?.auditProof || null;

  const activeTier = useMemo(() => {
    if (!proof || !proof.capacityTiers.length) return null;
    return (
      proof.capacityTiers.find((t) => t.tierId === selectedTierId) ||
      proof.capacityTiers[1] ||
      proof.capacityTiers[0]
    );
  }, [proof, selectedTierId]);

  const handleReRunAudit = async () => {
    if (!playbook) return;
    setIsAuditing(true);
    setDrawerError(null);
    setDrawerNotice(null);
    try {
      const updated = await runPlaybookSectionHAudit(playbook.id, watchlistSymbols);
      setLiveProof(updated);
      onAuditUpdated?.(playbook.id, updated);
      setDrawerNotice('Recomputed 5-fold Purged & Embargoed CV, DSR, and NEPSE Total-Return benchmark.');
    } catch (err: any) {
      setDrawerError(err?.message || 'Failed to execute Section H audit.');
    } finally {
      setIsAuditing(false);
    }
  };

  const handleSaveToCloud = async () => {
    if (!proof || !playbook) return;
    const user = auth.currentUser;
    if (!user || !user.emailVerified) {
      setDrawerNotice('Sign in with Google Workspace in the top bar to persist Section H audit snapshots.');
      return;
    }
    setIsSavingCloud(true);
    setDrawerError(null);
    setDrawerNotice(null);
    try {
      await savePlaybookAuditToCloud({
        ...proof,
        title: playbook.title
      });
      setDrawerNotice('Saved Section H audit snapshot to your encrypted Firebase Workspace.');
    } catch (err: any) {
      setDrawerError(err?.message || 'Unable to save audit snapshot to cloud.');
    } finally {
      setIsSavingCloud(false);
    }
  };

  if (!isOpen || !playbook) return null;

  const verdictMeta = proof ? getVerdictMeta(proof.auditVerdict) : null;
  const VerdictIcon = verdictMeta?.Icon || ShieldCheck;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-[2px]" onClick={onClose}>
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={`Section H Audit Proof for ${playbook.title}`}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl h-full bg-stone-950 border-l border-stone-800 flex flex-col overflow-hidden text-stone-100"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-stone-800 flex items-start justify-between gap-3 bg-stone-950">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-stone-400">
              <span className="inline-flex items-center gap-1.5 text-sky-400 font-semibold">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                <span>Section H Honest Validation Audit</span>
              </span>
              {verdictMeta && (
                <>
                  <span aria-hidden="true" className="text-stone-600">·</span>
                  <span className={`inline-flex items-center gap-1 font-semibold ${verdictMeta.textClass}`}>
                    <VerdictIcon className="w-3.5 h-3.5 shrink-0" />
                    <span>{verdictMeta.label}</span>
                  </span>
                </>
              )}
            </div>
            <h2 className="text-base font-bold text-white truncate">{playbook.title}</h2>
            {proof && (
              <p className="text-[11px] font-mono text-stone-400 tabular-nums">
                {proof.universeIncludedCount} securities ({proof.delistedMergedIncludedCount} delisted/merged PIT) · Calendar gap-aware · {proof.feeScheduleApplied}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close audit drawer"
            className="p-1.5 rounded-lg bg-stone-900 hover:bg-stone-800 border border-stone-800 text-stone-300 hover:text-white cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Action Toolbar */}
        <div className="px-5 py-2.5 border-b border-stone-800 bg-stone-900/50 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-mono text-stone-400 tabular-nums">
            {proof ? `Audited ${new Date(proof.auditedAt).toLocaleString('en-NP')}` : 'Audit ready'}
            {dataLakeHealth ? ` · ${dataLakeHealth.totalReturnIndexBars} TRI bars` : ''}
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleReRunAudit()}
              disabled={isAuditing}
              className="px-3 py-1.5 rounded bg-stone-900 hover:bg-stone-800 disabled:opacity-50 border border-stone-700 text-xs font-mono text-sky-300 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              {isAuditing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
              <span>{isAuditing ? 'Auditing...' : 'Run Full Purged Audit'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleSaveToCloud()}
              disabled={isSavingCloud || !proof}
              className="px-3 py-1.5 rounded bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-black text-xs font-mono font-bold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              {isSavingCloud ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CloudUpload className="w-3.5 h-3.5" />}
              <span>Save Snapshot</span>
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {drawerError && (
            <div className="px-3.5 py-2.5 rounded-lg bg-rose-950/40 border border-rose-500/40 text-xs font-mono text-rose-200">
              {drawerError}
            </div>
          )}
          {drawerNotice && (
            <div className="px-3.5 py-2.5 rounded-lg bg-emerald-950/35 border border-emerald-500/40 text-xs font-mono text-emerald-300">
              {drawerNotice}
            </div>
          )}

          {!proof ? (
            <div className="bg-stone-900/60 border border-stone-800 rounded-lg p-6 text-center space-y-3">
              <p className="text-xs font-mono text-stone-300">
                Section H audit metrics have not been computed for this playbook yet.
              </p>
              <button
                type="button"
                onClick={() => void handleReRunAudit()}
                className="px-4 py-2 rounded bg-sky-500 text-black text-xs font-mono font-bold cursor-pointer"
              >
                Run Full Purged Audit
              </button>
            </div>
          ) : (
            <>
              {/* Audit Summary & Core Statistical Strip */}
              <div className="bg-stone-900/75 border border-stone-800 rounded-lg p-4 space-y-3">
                <p className="text-xs text-stone-300 leading-relaxed">{proof.auditSummary}</p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2.5 border-t border-stone-800 font-mono tabular-nums">
                  <div>
                    <div className="text-[10px] text-stone-400">Deflated Sharpe (DSR)</div>
                    <div className={`text-sm font-bold mt-0.5 ${proof.deflatedSharpeRatio >= 0.65 ? 'text-emerald-400' : proof.deflatedSharpeRatio >= 0.4 ? 'text-amber-300' : 'text-rose-400'}`}>
                      {proof.deflatedSharpeRatio.toFixed(2)}
                    </div>
                    <div className="text-[10px] text-stone-500">{proof.trialsTestedCount} trials adj.</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-stone-400">Probabilistic Sharpe</div>
                    <div className="text-sm font-bold text-white mt-0.5">{proof.probabilisticSharpePct.toFixed(1)}%</div>
                    <div className="text-[10px] text-stone-500">Skew {proof.sampleSkewness.toFixed(2)} · Kurt {proof.excessKurtosis.toFixed(1)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-stone-400">Purged CV WFE</div>
                    <div className="text-sm font-bold text-sky-300 mt-0.5">{proof.walkForwardEfficiencyPct.toFixed(0)}%</div>
                    <div className="text-[10px] text-stone-500">OOS Sharpe {proof.purgedCvMeanOosSharpe.toFixed(2)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-stone-400">Alpha vs Total-Return</div>
                    <div className={`text-sm font-bold mt-0.5 ${proof.alphaVsTotalReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {proof.alphaVsTotalReturnPct >= 0 ? '+' : ''}
                      {proof.alphaVsTotalReturnPct.toFixed(2)}%
                    </div>
                    <div className="text-[10px] text-stone-500">
                      vs Price-Only {proof.alphaVsPriceOnlyPct >= 0 ? '+' : ''}{proof.alphaVsPriceOnlyPct.toFixed(1)}%
                    </div>
                  </div>
                </div>
              </div>

              {/* Execution Frictions, Price Limits & Python ML Validation */}
              {(proof.limitBandWidthPct !== undefined || proof.qlibRollingRankIc !== undefined) && (
                <div className="bg-stone-900/75 border border-stone-800 rounded-lg p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-white">
                      Execution Frictions &amp; Python ML Validation
                    </div>
                    <div className="flex items-center gap-1 p-0.5 bg-stone-950 border border-stone-800 rounded text-[11px] font-mono">
                      {(['T+2', 'T+1'] as const).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => setSettlementCycle(mode)}
                          className={`px-2 py-0.5 rounded transition-colors cursor-pointer whitespace-nowrap ${
                            settlementCycle === mode
                              ? 'bg-sky-500 text-black font-semibold'
                              : 'text-stone-400 hover:text-stone-200'
                          }`}
                        >
                          {mode === 'T+2' ? 'T+2 Current' : 'T+1 Proposed'}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-stone-800 font-mono tabular-nums text-xs">
                    <div>
                      <div className="text-[10px] text-stone-400">Price Limit Drag (±{proof.limitBandWidthPct ?? 10}%)</div>
                      <div className="text-amber-300 font-bold mt-0.5">
                        -{(proof.limitHaircutDragPct ?? 0).toFixed(2)}%
                      </div>
                      <div className="text-[10px] text-stone-500">
                        {proof.missedOrPartialLimitFills ?? 0} circuit blocks/partials
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-stone-400">{settlementCycle} Cash-Lockup Drag</div>
                      <div className="text-white font-bold mt-0.5">
                        -{(settlementCycle === 'T+2' ? (proof.t2LockupDragPct ?? 0) : (proof.t1LockupDragPct ?? 0)).toFixed(2)}%
                      </div>
                      <div className="text-[10px] text-emerald-400">
                        T+1 saves {Math.max(0, ((proof.t2LockupDragPct ?? 0) - (proof.t1LockupDragPct ?? 0)) * 100).toFixed(0)} bps
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-stone-400">Qlib Rank IC / Drift</div>
                      <div className="text-sky-300 font-bold mt-0.5">
                        {(proof.qlibRollingRankIc ?? 0).toFixed(3)} · {proof.ddgdaDriftActive ? 'DDG-DA' : 'Static'}
                      </div>
                      <div className="text-[10px] text-stone-500">
                        {proof.ch4QuarantinedCount ?? 0} CH-4 microcaps quarantined
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-stone-400">Factor Crowding</div>
                      <div className="text-emerald-400 font-bold mt-0.5">
                        {(proof.factorCrowdingIndex ?? 0).toFixed(0)}/100
                      </div>
                      <div className="text-[10px] text-stone-500 truncate">
                        {(proof.factorCrowdingRegime ?? 'PRE_CROWDING').replace(/_/g, ' ')}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Capital Tier Market Impact & Floorsheet Capacity Curve (Item 53) */}
              <div className="bg-stone-900/75 border border-stone-800 rounded-lg p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-white">
                    <Scale className="w-4 h-4 text-sky-400 shrink-0" />
                    <span>Floorsheet Capacity &amp; Market Impact Tier</span>
                  </div>
                  <div className="flex items-center gap-1 p-0.5 bg-stone-950 border border-stone-800 rounded text-[11px] font-mono">
                    {proof.capacityTiers.map((t) => (
                      <button
                        key={t.tierId}
                        type="button"
                        onClick={() => setSelectedTierId(t.tierId)}
                        className={`px-2 py-1 rounded transition-colors whitespace-nowrap cursor-pointer ${
                          selectedTierId === t.tierId
                            ? 'bg-sky-500 text-black font-semibold'
                            : 'text-stone-400 hover:text-stone-200'
                        }`}
                      >
                        {t.tierId}
                      </button>
                    ))}
                  </div>
                </div>

                {activeTier && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-stone-800 font-mono tabular-nums text-xs">
                    <div>
                      <div className="text-[10px] text-stone-400">Est. Slippage Impact</div>
                      <div className="text-amber-300 font-bold mt-0.5">{activeTier.estimatedImpactBps.toFixed(1)} bps</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-stone-400">Max Days to Exit (20% ADV)</div>
                      <div className="text-white font-bold mt-0.5">{activeTier.daysToLiquidateMax.toFixed(2)} days</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-stone-400">Peak ADV Participation</div>
                      <div className="text-stone-200 font-bold mt-0.5">{activeTier.advParticipationPct.toFixed(1)}%</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-stone-400">Post-Impact CAGR / SR</div>
                      <div className={activeTier.netCagrAfterImpactPct >= 0 ? 'text-emerald-400 font-bold mt-0.5' : 'text-rose-400 font-bold mt-0.5'}>
                        {activeTier.netCagrAfterImpactPct.toFixed(1)}% · {activeTier.netSharpeAfterImpact.toFixed(2)}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Self-Built Survivorship-Free Total-Return vs Price-Only Index Chart (Item 52) */}
              {proof.totalReturnComparison.length > 2 && (
                <div className="bg-stone-900/75 border border-stone-800 rounded-lg p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-white">
                      Playbook vs NEPSE Total-Return &amp; Price-Only Index (Base 100)
                    </span>
                    <span className="text-[11px] font-mono text-stone-400 tabular-nums">
                      TRI {proof.totalReturnBenchmarkReturnPct >= 0 ? '+' : ''}{proof.totalReturnBenchmarkReturnPct.toFixed(1)}% · Price {proof.priceOnlyBenchmarkReturnPct >= 0 ? '+' : ''}{proof.priceOnlyBenchmarkReturnPct.toFixed(1)}%
                    </span>
                  </div>
                  <div className="h-48 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={proof.totalReturnComparison}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#292524" />
                        <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#a8a29e' }} minTickGap={26} />
                        <YAxis tick={{ fontSize: 10, fill: '#a8a29e' }} domain={['auto', 'auto']} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#0c0a09',
                            border: '1px solid #292524',
                            fontSize: '11px',
                            fontFamily: 'monospace'
                          }}
                          formatter={(val: any, name: string) => [
                            Number(val).toFixed(2),
                            name === 'playbookNav'
                              ? 'Playbook NAV'
                              : name === 'totalReturnIndexNav'
                              ? 'NEPSE Total-Return Index'
                              : 'NEPSE Price-Only Index'
                          ]}
                        />
                        <Line type="monotone" dataKey="playbookNav" stroke="#38bdf8" strokeWidth={2} dot={false} name="playbookNav" />
                        <Line type="monotone" dataKey="totalReturnIndexNav" stroke="#34d399" strokeWidth={1.6} dot={false} name="totalReturnIndexNav" />
                        <Line type="monotone" dataKey="priceOnlyIndexNav" stroke="#78716c" strokeWidth={1.3} strokeDasharray="4 4" dot={false} name="priceOnlyIndexNav" />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}

              {/* 5-Fold Purged & Embargoed Cross-Validation Table (Item 51) */}
              {proof.purgedFolds.length > 0 && (
                <div className="bg-stone-900/75 border border-stone-800 rounded-lg overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-stone-800 flex items-center justify-between">
                    <div className="flex items-center gap-2 text-xs font-semibold text-white">
                      <Layers className="w-3.5 h-3.5 text-sky-400" />
                      <span>5-Fold Purged &amp; Embargoed CV Breakdown</span>
                    </div>
                    <span className="text-[11px] font-mono text-stone-400 tabular-nums">
                      Mean OOS Return {proof.purgedCvMeanOosReturnPct >= 0 ? '+' : ''}{proof.purgedCvMeanOosReturnPct.toFixed(2)}%
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-[11px] font-mono tabular-nums">
                      <thead>
                        <tr className="border-b border-stone-800 text-stone-400 bg-stone-950/60">
                          <th className="py-2 px-3">Fold</th>
                          <th className="py-2 px-3">Test Window</th>
                          <th className="py-2 px-2 text-right">Train / Purge / Embargo</th>
                          <th className="py-2 px-2 text-right">IS SR</th>
                          <th className="py-2 px-2 text-right">OOS SR</th>
                          <th className="py-2 px-2 text-right">OOS Ret</th>
                          <th className="py-2 px-3 text-right">Max DD</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-800/60">
                        {proof.purgedFolds.map((f) => (
                          <tr key={f.foldIndex} className="hover:bg-stone-900/90">
                            <td className="py-2 px-3 text-white font-semibold">F{f.foldIndex}</td>
                            <td className="py-2 px-3 text-stone-300 whitespace-nowrap">
                              {f.testStartDate} → {f.testEndDate}
                            </td>
                            <td className="py-2 px-2 text-right text-stone-400">
                              {f.trainBars} / {f.purgedBars} / {f.embargoBars}
                            </td>
                            <td className="py-2 px-2 text-right text-stone-300">{f.isSharpe.toFixed(2)}</td>
                            <td className={`py-2 px-2 text-right font-semibold ${f.oosSharpe >= 0 ? 'text-sky-300' : 'text-rose-400'}`}>
                              {f.oosSharpe.toFixed(2)}
                            </td>
                            <td className={`py-2 px-2 text-right font-semibold ${f.oosNetReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {f.oosNetReturnPct >= 0 ? '+' : ''}{f.oosNetReturnPct.toFixed(2)}%
                            </td>
                            <td className="py-2 px-3 text-right text-rose-400">{f.oosMaxDrawdownPct.toFixed(1)}%</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Regime-Conditional Attribution Matrix */}
              {proof.regimeAttribution.length > 0 && (
                <div className="bg-stone-900/75 border border-stone-800 rounded-lg overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-stone-800">
                    <h3 className="text-xs font-semibold text-white">Regime-Conditional Attribution</h3>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-[11px] font-mono tabular-nums">
                      <thead>
                        <tr className="border-b border-stone-800 text-stone-400 bg-stone-950/60">
                          <th className="py-2 px-3">Regime Dimension &amp; Slice</th>
                          <th className="py-2 px-2 text-right">Sessions</th>
                          <th className="py-2 px-2 text-right">Ann. Ret</th>
                          <th className="py-2 px-2 text-right">Sharpe</th>
                          <th className="py-2 px-2 text-right">Win Rate</th>
                          <th className="py-2 px-3 text-right">Max DD</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-800/60">
                        {proof.regimeAttribution.map((r, i) => (
                          <tr key={`${r.regimeDimension}_${i}`} className="hover:bg-stone-900/90">
                            <td className="py-2 px-3">
                              <div className="text-stone-200 font-sans text-xs">{r.regimeLabel}</div>
                              <div className="text-[10px] text-stone-500">{r.regimeDimension.replace(/_/g, ' ')}</div>
                            </td>
                            <td className="py-2 px-2 text-right text-stone-300">{r.sessionsCount}</td>
                            <td className={`py-2 px-2 text-right font-semibold ${r.annualizedReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {r.annualizedReturnPct >= 0 ? '+' : ''}{r.annualizedReturnPct.toFixed(1)}%
                            </td>
                            <td className="py-2 px-2 text-right text-white">{r.sharpeRatio.toFixed(2)}</td>
                            <td className="py-2 px-2 text-right text-sky-300">{r.winRatePct.toFixed(0)}%</td>
                            <td className="py-2 px-3 text-right text-rose-400">{r.maxDrawdownPct.toFixed(1)}%</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </aside>
    </div>
  );
};
