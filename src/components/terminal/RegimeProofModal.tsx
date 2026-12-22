import React, { useState } from 'react';
import { X, Calculator, ArrowUpRight, Layers, ShieldCheck } from 'lucide-react';
import { useEscapeToClose } from '../../hooks/useOverlayDismiss';
import {
  REGIME_IDS,
  REGIME_META,
  RegimeId,
  RegimeInferenceRecord
} from '../../utils/regimeMarkovModel';

interface RegimeProofModalProps {
  record: RegimeInferenceRecord | null;
  onClose: () => void;
  onInspectStock?: () => void;
}

type HorizonView = 'CURRENT' | '1D' | '5D';

export const RegimeProofModal: React.FC<RegimeProofModalProps> = ({
  record,
  onClose,
  onInspectStock
}) => {
  const [horizon, setHorizon] = useState<HorizonView>('CURRENT');

  useEscapeToClose(record !== null, onClose);

  if (!record) return null;

  const activeProbs: Record<RegimeId, number> =
    horizon === 'CURRENT'
      ? record.posteriorProbs
      : horizon === '1D'
      ? record.forecast1D
      : record.forecast5D;

  const currentMeta = REGIME_META[record.currentRegime];

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-stone-950 border border-stone-800 rounded-xl w-full max-w-5xl max-h-[92vh] shadow-2xl flex flex-col overflow-hidden text-stone-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Sticky Header */}
        <div className="shrink-0 px-6 py-4 bg-stone-950 border-b border-stone-800 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <Calculator className="w-4 h-4 text-amber-400 shrink-0" />
              <span className="text-lg font-mono font-bold text-white tracking-tight">
                {record.symbol}
              </span>
              <span className="text-sm text-stone-300 font-medium truncate">
                {record.name}
              </span>
              <span className="text-xs text-stone-500 font-mono">·</span>
              <span className="text-xs text-stone-400">{record.sector}</span>
            </div>

            <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums text-stone-400">
              <span className="text-white font-semibold">
                LTP रू {record.ltp.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
              </span>
              <span aria-hidden="true">·</span>
              <span className={record.changePercent >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                {record.changePercent >= 0 ? '+' : ''}
                {record.changePercent.toFixed(2)}%
              </span>
              <span aria-hidden="true">·</span>
              <span className={`px-2 py-0.5 rounded font-semibold ${currentMeta.badgeClass}`}>
                {currentMeta.label} ({record.confidencePct.toFixed(1)}%)
              </span>
              <span aria-hidden="true">·</span>
              <span>Duration: {record.daysInRegime}d</span>
              <span aria-hidden="true">·</span>
              <span>
                {record.breakoutAgeSessions !== null
                  ? `Last 20D Breakout: ${record.breakoutAgeSessions}d ago (${record.lastBreakoutDate})`
                  : 'No 20D Breakout in 35d'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onInspectStock && (
              <button
                onClick={onInspectStock}
                className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-black font-semibold text-xs flex items-center gap-1 transition-colors whitespace-nowrap shrink-0"
              >
                <span>Open Full Chart</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              onClick={onClose}
              aria-label="Close mathematical proof inspector"
              className="p-1.5 rounded-lg bg-stone-900 border border-stone-800 hover:bg-stone-800 text-stone-300 hover:text-white transition-colors shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Summary Diagnosis */}
          <div className="p-4 bg-stone-900/70 border border-stone-800 rounded-lg space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-stone-200 tracking-wide">
                01. Unified Bayesian-Markov Diagnosis &amp; Multi-Horizon Posterior
              </h3>
              <div className="flex items-center gap-1 p-0.5 bg-stone-950 border border-stone-800 rounded-lg text-[11px] font-mono">
                <button
                  onClick={() => setHorizon('CURRENT')}
                  className={`px-2.5 py-1 rounded transition-colors whitespace-nowrap shrink-0 ${
                    horizon === 'CURRENT'
                      ? 'bg-amber-500 text-black font-bold'
                      : 'text-stone-400 hover:text-white'
                  }`}
                >
                  Current Pₜ
                </button>
                <button
                  onClick={() => setHorizon('1D')}
                  className={`px-2.5 py-1 rounded transition-colors whitespace-nowrap shrink-0 ${
                    horizon === '1D'
                      ? 'bg-amber-500 text-black font-bold'
                      : 'text-stone-400 hover:text-white'
                  }`}
                >
                  1-Session Pₜ₊₁ = Pₜ·T
                </button>
                <button
                  onClick={() => setHorizon('5D')}
                  className={`px-2.5 py-1 rounded transition-colors whitespace-nowrap shrink-0 ${
                    horizon === '5D'
                      ? 'bg-amber-500 text-black font-bold'
                      : 'text-stone-400 hover:text-white'
                  }`}
                >
                  5-Session Pₜ₊₅ = Pₜ·T⁵
                </button>
              </div>
            </div>

            <p className="text-xs text-stone-300 leading-relaxed font-mono">
              {record.narrativeProof}
            </p>

            {/* 6-State Probability Bars */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 pt-1">
              {REGIME_IDS.map((r) => {
                const meta = REGIME_META[r];
                const pct = (activeProbs[r] ?? 0) * 100;
                const isDominant = r === record.currentRegime && horizon === 'CURRENT';
                return (
                  <div
                    key={r}
                    className={`p-2.5 rounded border font-mono tabular-nums ${
                      isDominant
                        ? 'bg-stone-950 border-amber-500/60'
                        : 'bg-stone-950/60 border-stone-800'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <span className={`font-semibold ${meta.colorClass}`}>
                        {meta.shortLabel}
                      </span>
                      <span className="text-white font-bold">{pct.toFixed(1)}%</span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full bg-stone-900 rounded-full overflow-hidden">
                      <div
                        className={`h-full ${meta.barColor}`}
                        style={{ width: `${Math.min(100, Math.max(2, pct))}%` }}
                      />
                    </div>
                    <div className="mt-1.5 text-[10px] text-stone-500">
                      P₁D {(record.forecast1D[r] * 100).toFixed(1)}% · P₅D {(record.forecast5D[r] * 100).toFixed(1)}%
                    </div>
                  </div>
                );
              })}
            </div>

            {/* 22-Session Inferred Regime History Barcode */}
            <div className="pt-2 border-t border-stone-800/80">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2 text-[11px] font-mono text-stone-400">
                <span>Trailing 22-Session Filtered Regime Sequence (Breakout ★ vs. Sideways Transition)</span>
                <span>
                  10D Box Width: {record.boxRange10Pct}% · 20D Daily σ: {record.sigma20DailyPct}%
                </span>
              </div>
              <div className="grid grid-cols-11 sm:grid-cols-[repeat(22,minmax(0,1fr))] gap-1">
                {record.timeline.slice(-22).map((pt) => {
                  const m = REGIME_META[pt.regime];
                  return (
                    <div
                      key={pt.date}
                      title={`${pt.date} | रू ${pt.price.toFixed(1)} | ${m.label} (${(pt.confidence * 100).toFixed(
                        0
                      )}%)${pt.isBreakoutEvent ? ' [20D Breakout Trigger]' : ''}`}
                      className="flex flex-col items-center gap-1 group cursor-default"
                    >
                      <div
                        className={`w-full h-5 rounded-sm ${m.barColor} opacity-85 group-hover:opacity-100 flex items-center justify-center text-[9px] font-mono font-bold text-black`}
                      >
                        {pt.isBreakoutEvent ? '★' : ''}
                      </div>
                      <span className="text-[9px] font-mono text-stone-500 tabular-nums">
                        {pt.date.slice(5)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Section 2: Observable Feature Vector & Mathematical Formulas */}
          <div className="border border-stone-800 rounded-lg overflow-hidden bg-stone-950">
            <div className="px-4 py-3 bg-stone-900/80 border-b border-stone-800 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-stone-200 tracking-wide">
                02. Exact State-Space Equations &amp; Substituted Live Values (xₜ ∈ ℝ⁶)
              </h3>
              <span className="text-[11px] font-mono text-stone-400 tabular-nums">
                Prior 20D Band: रू {record.prior20Low.toFixed(1)} – रू {record.prior20High.toFixed(1)}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs font-mono">
                <thead className="bg-stone-900/50 text-stone-400 text-[11px] border-b border-stone-800">
                  <tr>
                    <th className="py-2.5 px-3">Term</th>
                    <th className="py-2.5 px-3 font-sans">Metric</th>
                    <th className="py-2.5 px-3">Governing Equation</th>
                    <th className="py-2.5 px-3">Live Substitution &amp; Output</th>
                    <th className="py-2.5 px-3 font-sans">Quantitative Proof</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-900">
                  {record.features.map((f) => (
                    <tr key={f.key} className="hover:bg-stone-900/40">
                      <td className="py-2.5 px-3 font-bold text-amber-300 whitespace-nowrap">
                        {f.symbol}
                      </td>
                      <td className="py-2.5 px-3 font-sans text-stone-200 whitespace-nowrap">
                        {f.name}
                      </td>
                      <td className="py-2.5 px-3 text-sky-300 whitespace-nowrap">
                        {f.formulaLatex}
                      </td>
                      <td className="py-2.5 px-3 text-stone-100 tabular-nums">
                        {f.substitutedFormula}
                      </td>
                      <td className="py-2.5 px-3 font-sans text-stone-400 min-w-[220px]">
                        {f.interpretation}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Section 3: Gaussian Log-Likelihood & Posterior Attribution */}
          <div className="border border-stone-800 rounded-lg overflow-hidden bg-stone-950">
            <div className="px-4 py-3 bg-stone-900/80 border-b border-stone-800 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-stone-200 tracking-wide">
                03. Bayesian Log-Likelihood Attribution · ℓ(s | xₜ) = −0.55 · Σ wₛ,d · [(xₜ,d − μₛ,d) / σₛ,d]²
              </h3>
              <span className="text-[11px] font-mono text-stone-400">
                Posterior Pₜ(s) ∝ πₜ|ₜ₋₁(s) · exp(ℓ(s | xₜ))
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs font-mono tabular-nums">
                <thead className="bg-stone-900/50 text-stone-400 text-[11px] border-b border-stone-800">
                  <tr>
                    <th className="py-2 px-3 text-left">Latent Regime s</th>
                    <th className="py-2 px-3">Markov Prior π</th>
                    <th className="py-2 px-3">Bₜ Term</th>
                    <th className="py-2 px-3">ER Term</th>
                    <th className="py-2 px-3">Slope Term</th>
                    <th className="py-2 px-3">Hurst Term</th>
                    <th className="py-2 px-3">RVOL Term</th>
                    <th className="py-2 px-3">Flow/Pos Term</th>
                    <th className="py-2 px-3">Total ℓ(s|xₜ)</th>
                    <th className="py-2 px-3 text-amber-300">Posterior Pₜ(s)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-900">
                  {record.likelihoods.map((row) => {
                    const meta = REGIME_META[row.regime];
                    const isWinner = row.regime === record.currentRegime;
                    return (
                      <tr
                        key={row.regime}
                        className={isWinner ? 'bg-stone-900/80 font-semibold' : 'hover:bg-stone-900/30'}
                      >
                        <td className={`py-2 px-3 text-left ${meta.colorClass}`}>
                          {meta.label}
                        </td>
                        <td className="py-2 px-3 text-stone-300">
                          {(row.priorProb * 100).toFixed(1)}%
                        </td>
                        <td className="py-2 px-3 text-stone-400">
                          {row.featureZContributions.breakoutDecay.toFixed(2)}
                        </td>
                        <td className="py-2 px-3 text-stone-400">
                          {row.featureZContributions.efficiency.toFixed(2)}
                        </td>
                        <td className="py-2 px-3 text-stone-400">
                          {row.featureZContributions.slopeZ.toFixed(2)}
                        </td>
                        <td className="py-2 px-3 text-stone-400">
                          {row.featureZContributions.hurstOffset.toFixed(2)}
                        </td>
                        <td className="py-2 px-3 text-stone-400">
                          {row.featureZContributions.logRvol.toFixed(2)}
                        </td>
                        <td className="py-2 px-3 text-stone-400">
                          {row.featureZContributions.rangeFlow.toFixed(2)}
                        </td>
                        <td className="py-2 px-3 text-stone-200">
                          {row.logLikelihood.toFixed(2)}
                        </td>
                        <td className="py-2 px-3 font-bold text-white">
                          {(row.posteriorProb * 100).toFixed(1)}%
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Section 4: 6x6 Markov Transition Matrix T(x_t) + Validation */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 border border-stone-800 rounded-lg overflow-hidden bg-stone-950">
              <div className="px-4 py-3 bg-stone-900/80 border-b border-stone-800 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Layers className="w-3.5 h-3.5 text-amber-400" />
                  <h3 className="text-xs font-semibold text-stone-200 tracking-wide">
                    04. Dynamic 6×6 Markov Transition Matrix T(xₜ)
                  </h3>
                </div>
                <span className="text-[11px] font-mono text-stone-400">
                  Row i → Col j (Σⱼ Tᵢ,ⱼ = 100.0%)
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-right text-xs font-mono tabular-nums">
                  <thead className="bg-stone-900/50 text-stone-400 text-[11px] border-b border-stone-800">
                    <tr>
                      <th className="py-2 px-3 text-left">From \ To</th>
                      {REGIME_IDS.map((col) => (
                        <th key={col} className={`py-2 px-3 ${REGIME_META[col].colorClass}`}>
                          {REGIME_META[col].shortLabel}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-900">
                    {record.transitionMatrix.map((row) => {
                      const isActiveRow = row.from === record.currentRegime;
                      return (
                        <tr
                          key={row.from}
                          className={isActiveRow ? 'bg-stone-900/80' : ''}
                        >
                          <td className={`py-2.5 px-3 text-left font-semibold ${REGIME_META[row.from].colorClass}`}>
                            {REGIME_META[row.from].shortLabel}
                            {isActiveRow ? ' · Active' : ''}
                          </td>
                          {REGIME_IDS.map((col) => {
                            const val = row.probs[col] * 100;
                            const isSelf = row.from === col;
                            return (
                              <td
                                key={col}
                                className={`py-2.5 px-3 ${
                                  isSelf
                                    ? 'text-white font-bold bg-stone-800/50'
                                    : val >= 20
                                    ? 'text-amber-300 font-semibold'
                                    : 'text-stone-400'
                                }`}
                              >
                                {val.toFixed(1)}%
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Calibration & Dynamic Hazard Drivers */}
            <div className="border border-stone-800 rounded-lg bg-stone-950 p-4 flex flex-col justify-between space-y-4">
              <div className="space-y-2.5">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                  <h3 className="text-xs font-semibold text-stone-200">
                    Walk-Forward Backtest &amp; Hazard Adjustments
                  </h3>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs font-mono tabular-nums pt-1">
                  <div className="p-2.5 rounded bg-stone-900/70 border border-stone-800">
                    <span className="text-[10px] text-stone-400 block">1D Walk-Forward Hit</span>
                    <span className="text-base font-bold text-emerald-400">
                      {record.validation.hitRate1DPct.toFixed(1)}%
                    </span>
                    <span className="text-[10px] text-stone-500 block">
                      {record.validation.evaluatedSessions} trailing sessions
                    </span>
                  </div>
                  <div className="p-2.5 rounded bg-stone-900/70 border border-stone-800">
                    <span className="text-[10px] text-stone-400 block">Multi-Class Brier Score</span>
                    <span className="text-base font-bold text-sky-300">
                      {record.validation.brierScore1D.toFixed(3)}
                    </span>
                    <span className="text-[10px] text-stone-500 block">
                      {record.validation.calibrationLabel}
                    </span>
                  </div>
                </div>

                <div className="pt-2 space-y-1.5">
                  <span className="text-[11px] font-mono text-stone-400 block">
                    Live Transition Kernel Modulators:
                  </span>
                  {record.hazardDrivers.length === 0 ? (
                    <div className="text-xs text-stone-500 font-mono p-2 rounded bg-stone-900/40 border border-stone-800">
                      Baseline stationary Markov hazard active (no extreme volatility or age stress).
                    </div>
                  ) : (
                    record.hazardDrivers.map((d, idx) => (
                      <div
                        key={idx}
                        className="p-2 rounded bg-stone-900/50 border border-stone-800 text-[11px] space-y-0.5"
                      >
                        <div className="flex items-center justify-between font-mono text-amber-300">
                          <span className="font-semibold">{d.driver}</span>
                          <span className="tabular-nums">{d.deltaMagnitude}</span>
                        </div>
                        <div className="text-stone-400">{d.effect}</div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="pt-3 border-t border-stone-800 text-[11px] font-mono text-stone-400 flex items-center justify-between">
                <span>5D Exit Target: {REGIME_META[record.expectedExitTarget].shortLabel}</span>
                <span className="text-white font-bold tabular-nums">
                  {record.expectedExitProb5D.toFixed(1)}% · Flip Risk {record.flipRiskPct.toFixed(1)}%
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
