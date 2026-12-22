import React, { useState } from 'react';
import {
  Bot,
  Send,
  Loader2,
  ShieldCheck,
  AlertTriangle,
  ArrowRight,
  CandlestickChart,
  Activity
} from 'lucide-react';
import type {
  FactorRiskDecompositionPayload,
  IntelligencePortfolioInput,
  RiskCopilotResponse,
  StressScenarioPresetId,
  StressSimulationResult
} from '../../types/intelligenceCore';
import { askRiskCopilot, formatNprCompact } from '../../services/intelligenceCoreService';

interface Props {
  portfolio: IntelligencePortfolioInput;
  baselineRisk: FactorRiskDecompositionPayload | null;
  activeStressResult: StressSimulationResult | null;
  onApplyScenarioPreset: (presetId: StressScenarioPresetId) => void;
  onInspectTicker: (symbol: string) => void;
  onOpenChart: (symbol: string) => void;
}

const QUICK_RISK_PROMPTS = [
  'Which holding drives the largest share of my portfolio tail risk and volatility?',
  'What happens to my positions if Nepal Rastra Bank raises policy rates by +150 bps?',
  'Where can I reduce hidden correlation overlap across my portfolio holdings?',
  'Which stocks face liquidity bottlenecks or -10% circuit-lock risk in a market freeze?'
];

export const RiskCopilotPanel: React.FC<Props> = ({
  portfolio,
  baselineRisk,
  activeStressResult,
  onApplyScenarioPreset,
  onInspectTicker,
  onOpenChart
}) => {
  const [query, setQuery] = useState('');
  const [response, setResponse] = useState<RiskCopilotResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleAsk = async (rawPrompt: string) => {
    const clean = rawPrompt.trim();
    if (!clean) return;
    setQuery(clean);
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const res = await askRiskCopilot({
        query: clean,
        portfolio,
        activeStressResult
      });
      setResponse(res);
    } catch (e: any) {
      setErrorMsg(e?.message || 'Risk Copilot could not synthesize a response right now.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Grounded Common Data Language Strip */}
      <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-stone-800">
          <div className="flex items-center gap-2">
            <Bot className="w-4 h-4 text-sky-400 shrink-0" />
            <div>
              <h3 className="text-sm font-semibold text-white">Risk OS Copilot</h3>
              <p className="text-xs text-stone-400">
                Ask questions grounded in your active factor attribution, correlation overlap, exit liquidity, and Monte Carlo tail metrics
              </p>
            </div>
          </div>

          {baselineRisk && (
            <div className="text-[11px] font-mono text-stone-300 tabular-nums">
              {portfolio.name} · NAV {formatNprCompact(baselineRisk.totalPortfolioValueNpr)} · VaR95{' '}
              <span className="text-rose-400">-{baselineRisk.var95DailyPct.toFixed(2)}%</span>
            </div>
          )}
        </div>

        {/* Starter Question Prompts */}
        <div className="flex flex-wrap gap-1.5">
          {QUICK_RISK_PROMPTS.map((prompt) => (
            <button
              key={prompt}
              type="button"
              disabled={isLoading || portfolio.positions.length === 0}
              onClick={() => void handleAsk(prompt)}
              className="px-2.5 py-1.5 rounded bg-stone-950 hover:bg-stone-800 disabled:opacity-50 border border-stone-800 text-[11px] font-mono text-stone-200 text-left cursor-pointer transition-colors"
            >
              {prompt}
            </button>
          ))}
        </div>

        {/* Question Form */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleAsk(query);
          }}
          className="flex flex-col sm:flex-row gap-2"
        >
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Ask about portfolio VaR, factor concentration, NRB rate shock, or exit liquidity..."
            disabled={isLoading}
            className="flex-1 bg-stone-950 border border-stone-800 focus:border-sky-500 rounded-md px-3 py-2 text-xs font-mono text-white placeholder-stone-500 outline-none"
          />
          <button
            type="submit"
            disabled={isLoading || !query.trim() || portfolio.positions.length === 0}
            className="px-4 py-2 rounded-md bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-black font-mono font-semibold text-xs inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            <span>{isLoading ? 'Analyzing...' : 'Ask Risk Copilot'}</span>
          </button>
        </form>

        {errorMsg && (
          <div className="p-3 rounded bg-rose-500/10 border border-rose-500/30 flex items-center gap-2 text-xs font-mono text-rose-300">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}
      </div>

      {/* Copilot Answer Stage */}
      {response && (
        <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-stone-800">
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] font-mono text-emerald-400">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                <span>Grounded Portfolio Risk Briefing</span>
              </div>
              <h4 className="text-base font-display font-bold text-white">{response.headline}</h4>
            </div>

            {response.recommendedScenarioPreset && (
              <button
                type="button"
                onClick={() => onApplyScenarioPreset(response.recommendedScenarioPreset!)}
                className="px-3 py-1.5 rounded bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/50 text-sky-300 font-mono text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Run Recommended Stress Test</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <p className="text-sm text-stone-200 leading-relaxed whitespace-pre-line">{response.answer}</p>

          {response.keyMetrics.length > 0 && (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
              {response.keyMetrics.map((m, idx) => {
                const colorClass =
                  m.tone === 'rose'
                    ? 'text-rose-400'
                    : m.tone === 'amber'
                    ? 'text-amber-300'
                    : m.tone === 'emerald'
                    ? 'text-emerald-400'
                    : m.tone === 'sky'
                    ? 'text-sky-300'
                    : 'text-white';
                return (
                  <div key={idx} className="bg-stone-950/70 border border-stone-800 rounded-md p-2.5">
                    <div className="text-[10px] font-mono text-stone-400 truncate">{m.label}</div>
                    <div className={`mt-0.5 text-sm font-mono font-semibold tabular-nums ${colorClass}`}>
                      {m.value}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
            {response.riskDrivers.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-mono font-semibold text-amber-300">Primary Risk Drivers</div>
                <ul className="space-y-1 text-xs text-stone-300 list-disc pl-4">
                  {response.riskDrivers.map((d, i) => (
                    <li key={i} className="leading-relaxed">{d}</li>
                  ))}
                </ul>
              </div>
            )}

            {response.actionableSteps.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-mono font-semibold text-emerald-400">Risk Controls to Review</div>
                <ul className="space-y-1 text-xs text-stone-300 list-disc pl-4">
                  {response.actionableSteps.map((s, i) => (
                    <li key={i} className="leading-relaxed">{s}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {response.referencedSymbols.length > 0 && (
            <div className="pt-3 border-t border-stone-800 flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-mono text-stone-400">Referenced Tickers:</span>
              {response.referencedSymbols.map((sym) => (
                <div key={sym} className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onInspectTicker(sym)}
                    className="px-2 py-0.5 rounded bg-stone-950 hover:bg-stone-800 border border-stone-800 text-[11px] font-mono text-sky-300 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Activity className="w-3 h-3" />
                    <span>{sym}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenChart(sym)}
                    title={`Open ${sym} chart`}
                    className="p-1 rounded bg-stone-950 hover:bg-stone-800 border border-stone-800 text-stone-300 cursor-pointer"
                  >
                    <CandlestickChart className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
