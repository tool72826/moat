import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Compass,
  RefreshCw,
  Search,
  Send,
  TrendingUp,
  TrendingDown,
  ShieldAlert,
  Sparkles,
  CandlestickChart,
  Layers,
  Building2,
  ArrowRight,
  HelpCircle,
  Loader2,
  Globe,
  Star,
  Activity
} from 'lucide-react';
import type { NepseStock } from '../../data/nepseData';
import type {
  DiscoveryCategory,
  MarketGuideAnswerPayload,
  PredictedMoverSignal,
  ProcessedMarketBriefingPayload
} from '../../types/intelligenceCore';
import {
  buildWatchlistPortfolioInput,
  fetchProcessedMarketBriefing,
  askMarketGuide,
  loadDematPortfolioInput,
  triggerDataFinderSweep
} from '../../services/intelligenceCoreService';
import { useDeepDive } from '../../context/DeepDiveContext';

interface Props {
  stocks: NepseStock[];
  watchlistSymbols: string[];
  onInspectTicker: (symbol: string) => void;
  onOpenChart: (symbol: string) => void;
  onOpenBroker: (brokerNo: number) => void;
  onOpenRiskOs?: () => void;
  compact?: boolean;
  onOpenFullPulse?: () => void;
}

type PulseSectionTab = 'MOVERS' | 'SECTOR_FLOW' | 'WATCHLIST_NEWS';
type NewsCategoryFilter = 'ALL' | DiscoveryCategory;

const NEWS_FILTERS: Array<{ id: NewsCategoryFilter; label: string }> = [
  { id: 'ALL', label: 'All Updates' },
  { id: 'DIVIDEND_AGM', label: 'Dividends & AGM' },
  { id: 'EARNINGS', label: 'Quarterly Profit' },
  { id: 'POLICY_MACRO', label: 'NRB & Policy' },
  { id: 'IPO_RIGHTS', label: 'IPO, Rights & Notices' },
  { id: 'PROJECT_EXPANSION', label: 'Sector & Projects' }
];

const STARTER_QUESTIONS = [
  'Which sectors are seeing the strongest smart-money rotation this week?',
  'Which stocks in my watchlist look extended or carry thin liquidity risk?',
  'How does current NRB bank liquidity affect Commercial Banks vs Hydropower?'
];

function formatAdtvCompact(adtvNpr: number): string {
  if (adtvNpr >= 10_000_000) return `रू ${(adtvNpr / 10_000_000).toFixed(2)} Cr`;
  return `रू ${(adtvNpr / 100_000).toFixed(1)} L`;
}

export const MarketPulse: React.FC<Props> = ({
  stocks,
  watchlistSymbols,
  onInspectTicker,
  onOpenChart,
  onOpenBroker,
  onOpenRiskOs,
  compact = false,
  onOpenFullPulse
}) => {
  const { openDeepDive } = useDeepDive();

  const [briefing, setBriefing] = useState<ProcessedMarketBriefingPayload | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isSweepingWeb, setIsSweepingWeb] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<PulseSectionTab>('MOVERS');
  const [newsFilter, setNewsFilter] = useState<NewsCategoryFilter>('ALL');
  const [searchText, setSearchText] = useState('');

  // Market Guide interactive Q&A
  const [question, setQuestion] = useState('');
  const [isAsking, setIsAsking] = useState(false);
  const [guideAnswer, setGuideAnswer] = useState<MarketGuideAnswerPayload | null>(null);
  const [guideError, setGuideError] = useState<string | null>(null);

  const activePortfolio = useMemo(() => {
    const demat = loadDematPortfolioInput(stocks);
    if (demat.positions.length > 0) return demat;
    return buildWatchlistPortfolioInput(watchlistSymbols, stocks, 1_000_000);
  }, [stocks, watchlistSymbols]);

  const watchlistSig = useMemo(
    () => watchlistSymbols.map((s) => s.trim().toUpperCase()).sort().join(','),
    [watchlistSymbols]
  );

  const loadBriefing = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const payload = await fetchProcessedMarketBriefing({
        portfolio: activePortfolio,
        horizon: '5D',
        watchlistSymbols
      });
      setBriefing(payload);
    } catch (e: any) {
      setError(e?.message || 'Unable to load Market Pulse.');
    } finally {
      setIsLoading(false);
    }
  }, [activePortfolio, watchlistSymbols, watchlistSig]);

  useEffect(() => {
    void loadBriefing();
  }, [loadBriefing]);

  const handleRefreshWebFinder = async () => {
    setIsSweepingWeb(true);
    try {
      await triggerDataFinderSweep({ includeWebSearch: true });
      await loadBriefing();
    } catch (e: any) {
      setError(e?.message || 'Unable to refresh market updates.');
    } finally {
      setIsSweepingWeb(false);
    }
  };

  const handleAskGuide = async (customQuery?: string) => {
    const q = (customQuery ?? question).trim();
    if (!q || isAsking) return;
    setIsAsking(true);
    setGuideError(null);
    try {
      const res = await askMarketGuide({ query: q, portfolio: activePortfolio });
      setGuideAnswer(res);
      if (!customQuery) setQuestion('');
    } catch (e: any) {
      setGuideError(e?.message || 'Unable to answer right now.');
    } finally {
      setIsAsking(false);
    }
  };

  const filteredDiscoveries = useMemo(() => {
    if (!briefing) return [];
    const q = searchText.trim().toLowerCase();
    return briefing.discoveries.filter((d) => {
      if (newsFilter !== 'ALL' && d.category !== newsFilter) return false;
      if (!q) return true;
      return (
        d.title.toLowerCase().includes(q) ||
        d.plainSummary.toLowerCase().includes(q) ||
        d.sector.toLowerCase().includes(q) ||
        d.symbols.some((s) => s.toLowerCase().includes(q))
      );
    });
  }, [briefing, newsFilter, searchText]);

  const filterMoverList = useCallback(
    (items: PredictedMoverSignal[]) => {
      const q = searchText.trim().toLowerCase();
      if (!q) return items;
      return items.filter(
        (m) =>
          m.symbol.toLowerCase().includes(q) ||
          m.name.toLowerCase().includes(q) ||
          m.sector.toLowerCase().includes(q) ||
          m.primaryCatalyst.toLowerCase().includes(q)
      );
    },
    [searchText]
  );

  // COMPACT INLINE STRIP ON MAIN MARKET VIEW
  if (compact) {
    const picks = briefing?.dailyTopPicks?.slice(0, 3) || [];
    return (
      <section
        aria-label="NEPSE Market Pulse Top Signals"
        className="bg-stone-900/65 border border-stone-800 rounded-lg px-3.5 py-2.5 space-y-2.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-300">
              <Compass className="w-3.5 h-3.5 text-sky-400" />
              <span>Market Pulse</span>
            </span>
            <span className="text-stone-600">·</span>
            {briefing ? (
              <span className="text-xs text-stone-200 truncate max-w-[680px]">
                {briefing.marketDirectionLabel} · NRB Policy{' '}
                <strong
                  className={
                    briefing.policyBackdropLabel === 'SUPPORTIVE'
                      ? 'text-emerald-400'
                      : briefing.policyBackdropLabel === 'TIGHTENING'
                      ? 'text-rose-400'
                      : 'text-amber-300'
                  }
                >
                  {briefing.policyBackdropLabel}
                </strong>
              </span>
            ) : (
              <span className="text-xs text-stone-400">
                {isLoading ? 'Generating automated market signals...' : 'Zero-parameter market intelligence'}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onOpenRiskOs && (
              <button
                type="button"
                onClick={onOpenRiskOs}
                className="px-2 py-1 rounded bg-stone-950 hover:bg-stone-800 border border-stone-800 text-[11px] font-mono text-stone-300 hover:text-white inline-flex items-center gap-1 cursor-pointer"
              >
                <ShieldAlert className="w-3 h-3 text-rose-400" />
                <span>Risk OS</span>
              </button>
            )}
            {onOpenFullPulse && (
              <button
                type="button"
                onClick={onOpenFullPulse}
                className="px-2.5 py-1 rounded bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-[11px] font-mono font-semibold text-sky-300 inline-flex items-center gap-1 cursor-pointer"
              >
                <span>Open Full Pulse</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>

        {briefing?.microstructurePulse && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono tabular-nums text-stone-400 border-t border-stone-800/80 pt-2">
            <span>
              Big Money (&gt;रू 5L):{' '}
              <strong className={briefing.microstructurePulse.bigMoneyNetImbalanceCr >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                {briefing.microstructurePulse.bigMoneyNetImbalanceCr >= 0 ? '+' : ''}
                रू {briefing.microstructurePulse.bigMoneyNetImbalanceCr.toFixed(2)} Cr
              </strong>{' '}
              ({briefing.microstructurePulse.bigMoneyTurnoverPct.toFixed(0)}% share)
            </span>
            <span className="text-stone-700">·</span>
            <span>
              Limit Band ±{briefing.microstructurePulse.limitBandWidthPct}%:{' '}
              <strong className="text-sky-300">
                {briefing.microstructurePulse.upperMagnetCount} upper / {briefing.microstructurePulse.lowerMagnetCount} lower magnets
              </strong>
            </span>
            <span className="text-stone-700">·</span>
            <span>
              Qlib Rank IC <strong className="text-white">{briefing.microstructurePulse.rollingRankIc.toFixed(3)}</strong> · Crowding{' '}
              <strong className="text-emerald-400">{briefing.microstructurePulse.crowdingIndex.toFixed(0)}/100</strong>
            </span>
          </div>
        )}

        {picks.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
            {picks.map((pick) => (
              <div
                key={pick.symbol}
                className="bg-stone-950/85 hover:bg-stone-950 border border-stone-800/90 hover:border-stone-700 rounded-md px-3 py-2 flex items-center justify-between gap-2 transition-colors"
              >
                <button
                  type="button"
                  onClick={() => openDeepDive(pick.deepDive)}
                  className="text-left min-w-0 flex-1 cursor-pointer"
                >
                  <div className="flex items-center gap-1.5 text-xs font-mono">
                    <span className="font-bold text-white">{pick.symbol}</span>
                    <span className="text-stone-600">·</span>
                    <span className="text-emerald-400 font-semibold tabular-nums">
                      {pick.convictionScore}% conv
                    </span>
                    <span className="text-stone-600">·</span>
                    <span className="text-stone-400 tabular-nums">{pick.expectedMoveRangePct}</span>
                  </div>
                  <p className="text-[11px] text-stone-400 truncate mt-0.5">
                    {pick.primaryCatalyst}
                  </p>
                </button>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenChart(pick.symbol)}
                    title={`Open Chart Drawer for ${pick.symbol}`}
                    className="p-1.5 rounded bg-stone-900 hover:bg-stone-800 border border-stone-800 text-sky-300 cursor-pointer"
                  >
                    <CandlestickChart className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    );
  }

  // FULL MARKET PULSE VIEW
  const bullishMovers = filterMoverList(briefing?.predictedMovers || []);
  const bearishMovers = filterMoverList(briefing?.cautionMovers || []);
  const dailyPicks = filterMoverList(briefing?.dailyTopPicks || []);

  return (
    <div className="space-y-4">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-800 pb-3">
        <div>
          <h1 className="text-sm font-bold text-white tracking-wide flex items-center gap-2">
            <Compass className="w-4 h-4 text-sky-400" />
            <span>NEPSE Market Pulse</span>
          </h1>
          <p className="text-[11px] text-stone-400 mt-0.5">
            Automated stock movement forecasts, sector money rotation &amp; watchlist alerts — zero manual configuration required
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleRefreshWebFinder()}
            disabled={isSweepingWeb || isLoading}
            className="px-2.5 py-1.5 rounded bg-stone-900 hover:bg-stone-800 disabled:opacity-50 border border-stone-700 text-xs font-mono text-sky-300 inline-flex items-center gap-1.5 cursor-pointer"
          >
            {isSweepingWeb ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Globe className="w-3.5 h-3.5" />
            )}
            <span>{isSweepingWeb ? 'Scanning Market...' : 'Refresh Signals'}</span>
          </button>

          {onOpenRiskOs && (
            <button
              type="button"
              onClick={onOpenRiskOs}
              className="px-2.5 py-1.5 rounded bg-stone-900 hover:bg-stone-800 border border-stone-700 text-xs font-mono text-stone-200 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ShieldAlert className="w-3.5 h-3.5 text-rose-400" />
              <span>Open Risk OS</span>
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="px-3.5 py-2.5 rounded-lg bg-rose-950/40 border border-rose-500/40 text-xs font-mono text-rose-200 flex items-center justify-between gap-2">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadBriefing()}
            className="px-2.5 py-1 rounded bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Market & Policy Overview Strip */}
      {briefing && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
          <div className="lg:col-span-2 bg-stone-900/75 border border-stone-800 rounded-lg p-4 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-stone-400">
              <span className="text-sky-300 font-semibold">{briefing.marketDirectionLabel}</span>
              <span className="text-stone-600">·</span>
              <span className="tabular-nums">Session {briefing.asOfDate}</span>
            </div>
            <h2 className="text-base font-bold text-white leading-snug">{briefing.marketHeadline}</h2>
            <p className="text-xs text-stone-300 leading-relaxed">{briefing.marketPlainSummary}</p>
          </div>

          <div className="bg-stone-900/75 border border-stone-800 rounded-lg p-4 flex flex-col justify-between gap-2">
            <div>
              <div className="flex items-center gap-2 text-[11px] font-mono text-stone-400">
                <span>NRB Liquidity Stance</span>
                <span className="text-stone-600">·</span>
                <strong
                  className={
                    briefing.policyBackdropLabel === 'SUPPORTIVE'
                      ? 'text-emerald-400'
                      : briefing.policyBackdropLabel === 'TIGHTENING'
                      ? 'text-rose-400'
                      : 'text-amber-300'
                  }
                >
                  {briefing.policyBackdropLabel}
                </strong>
              </div>
              <p className="text-xs text-stone-200 mt-1.5 leading-relaxed">{briefing.policyPlainSummary}</p>
            </div>
            <div className="text-[11px] font-mono text-stone-400 pt-2 border-t border-stone-800/80">
              {briefing.suggestedStressReason}
            </div>
          </div>
        </div>
      )}

      {/* China-Template Microstructure, Limit-Magnet & Factor Crowding Strip */}
      {briefing?.microstructurePulse && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-stone-900/75 border border-stone-800 rounded-lg px-3.5 py-2.5 space-y-1">
            <div className="text-[10px] font-mono text-stone-400 uppercase tracking-wide">
              Jones Ticket Segmentation
            </div>
            <div className="text-xs font-mono tabular-nums text-white">
              Big Money &gt;रू 5L:{' '}
              <strong className="text-sky-300">{briefing.microstructurePulse.bigMoneyTurnoverPct.toFixed(1)}%</strong>
              <span className="text-stone-600 mx-1">·</span>
              <span>Small &lt;50K: {briefing.microstructurePulse.smallRetailTurnoverPct.toFixed(1)}%</span>
            </div>
            <div className="text-[11px] font-mono text-stone-400 tabular-nums">
              Net Flow:{' '}
              <span className={briefing.microstructurePulse.bigMoneyNetImbalanceCr >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                Big {briefing.microstructurePulse.bigMoneyNetImbalanceCr >= 0 ? '+' : ''}
                {briefing.microstructurePulse.bigMoneyNetImbalanceCr.toFixed(2)} Cr
              </span>
              {' · '}
              Retail {briefing.microstructurePulse.retailFlowImbalanceCr >= 0 ? '+' : ''}
              {briefing.microstructurePulse.retailFlowImbalanceCr.toFixed(2)} Cr
            </div>
          </div>

          <div className="bg-stone-900/75 border border-stone-800 rounded-lg px-3.5 py-2.5 space-y-1">
            <div className="text-[10px] font-mono text-stone-400 uppercase tracking-wide">
              Price-Limit Magnet Regime
            </div>
            <div className="text-xs font-mono tabular-nums text-white">
              Active Band <strong className="text-sky-300">±{briefing.microstructurePulse.limitBandWidthPct}%</strong>
            </div>
            <div className="text-[11px] font-mono text-stone-400 tabular-nums">
              <span className="text-emerald-400">{briefing.microstructurePulse.upperMagnetCount} upper magnets</span>
              {' · '}
              <span className="text-rose-400">{briefing.microstructurePulse.lowerMagnetCount} lower magnets</span>
            </div>
          </div>

          <div className="bg-stone-900/75 border border-stone-800 rounded-lg px-3.5 py-2.5 space-y-1">
            <div className="text-[10px] font-mono text-stone-400 uppercase tracking-wide">
              Qlib Alpha158 + CH-4 Filter
            </div>
            <div className="text-xs font-mono tabular-nums text-white">
              Rank IC <strong className="text-sky-300">{briefing.microstructurePulse.rollingRankIc.toFixed(3)}</strong>
              <span className="text-stone-600 mx-1.5">·</span>
              <span className={briefing.microstructurePulse.pythonWorkerActive ? 'text-emerald-400' : 'text-amber-300'}>
                {briefing.microstructurePulse.pythonWorkerActive ? 'Python Live' : 'TS Fallback'}
              </span>
            </div>
            <div className="text-[11px] font-mono text-stone-400 tabular-nums">
              {briefing.microstructurePulse.quarantinedMicrocapCount} CH-4 microcaps quarantined
            </div>
          </div>

          <div className="bg-stone-900/75 border border-stone-800 rounded-lg px-3.5 py-2.5 space-y-1">
            <div className="text-[10px] font-mono text-stone-400 uppercase tracking-wide">
              Factor Crowding Index
            </div>
            <div className="text-xs font-mono tabular-nums text-white">
              Score <strong className="text-sky-300">{briefing.microstructurePulse.crowdingIndex.toFixed(0)}/100</strong>
            </div>
            <div className="text-[11px] font-mono text-emerald-400">
              {briefing.microstructurePulse.crowdingRegime.replace(/_/g, ' ')}
            </div>
          </div>
        </div>
      )}

      {/* Ask Market Guide Bar */}
      <div className="bg-stone-900/75 border border-stone-800 rounded-lg p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[240px]">
            <Search className="w-3.5 h-3.5 text-stone-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleAskGuide();
              }}
              placeholder="Ask why a stock or sector is moving (e.g., 'What is driving Hydropower and Commercial Banks today?')"
              className="w-full pl-9 pr-3 py-2 rounded-md bg-stone-950 border border-stone-800 focus:border-sky-500 text-xs text-white placeholder-stone-500 outline-none"
            />
          </div>
          <button
            type="button"
            onClick={() => void handleAskGuide()}
            disabled={isAsking || !question.trim()}
            className="px-3.5 py-2 rounded-md bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-black text-xs font-mono font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            {isAsking ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            <span>{isAsking ? 'Analyzing...' : 'Ask Market Guide'}</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px] text-stone-400">
          <span className="font-mono text-stone-500">Quick prompts:</span>
          {STARTER_QUESTIONS.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => void handleAskGuide(q)}
              className="text-left text-sky-300/90 hover:text-sky-200 underline decoration-sky-500/40 underline-offset-2 cursor-pointer"
            >
              {q}
            </button>
          ))}
        </div>

        {guideError && (
          <div className="text-xs font-mono text-rose-400">{guideError}</div>
        )}

        {guideAnswer && (
          <div className="mt-2 pt-3 border-t border-stone-800 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-white">{guideAnswer.headline}</h3>
              <button
                type="button"
                onClick={() => openDeepDive(guideAnswer.deepDive)}
                className="text-xs font-mono text-sky-300 hover:text-sky-200 inline-flex items-center gap-1 cursor-pointer"
              >
                <HelpCircle className="w-3.5 h-3.5" />
                <span>Full Breakdown</span>
              </button>
            </div>
            <p className="text-xs text-stone-200 leading-relaxed">{guideAnswer.plainAnswer}</p>
            {guideAnswer.referencedSymbols.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-xs font-mono pt-1">
                <span className="text-stone-500">Mentioned:</span>
                {guideAnswer.referencedSymbols.map((sym) => (
                  <button
                    key={sym}
                    type="button"
                    onClick={() => onOpenChart(sym)}
                    className="text-sky-300 hover:text-sky-200 underline cursor-pointer"
                  >
                    {sym}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Section Navigation + Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-stone-950 border border-stone-800 rounded-lg">
          <button
            type="button"
            onClick={() => setActiveTab('MOVERS')}
            className={`px-3 py-1.5 rounded-md text-xs font-mono transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'MOVERS'
                ? 'bg-sky-500 text-black font-bold'
                : 'text-stone-400 hover:text-stone-200'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Predicted Movers &amp; Picks</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('SECTOR_FLOW')}
            className={`px-3 py-1.5 rounded-md text-xs font-mono transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'SECTOR_FLOW'
                ? 'bg-sky-500 text-black font-bold'
                : 'text-stone-400 hover:text-stone-200'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            <span>Sector Rotation &amp; Broker Flow</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('WATCHLIST_NEWS')}
            className={`px-3 py-1.5 rounded-md text-xs font-mono transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'WATCHLIST_NEWS'
                ? 'bg-sky-500 text-black font-bold'
                : 'text-stone-400 hover:text-stone-200'
            }`}
          >
            <Star className="w-3.5 h-3.5" />
            <span>Watchlist Alerts &amp; Updates</span>
          </button>
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-3.5 h-3.5 text-stone-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="Filter ticker, sector, catalyst..."
            className="w-full pl-8 pr-3 py-1.5 rounded-md bg-stone-950 border border-stone-800 focus:border-sky-500 text-xs font-mono text-white placeholder-stone-500 outline-none"
          />
        </div>
      </div>

      {isLoading && !briefing ? (
        <div className="bg-stone-900/60 border border-stone-800 rounded-lg p-12 flex flex-col items-center justify-center gap-2 text-stone-400 text-xs font-mono">
          <Loader2 className="w-6 h-6 text-sky-400 animate-spin" />
          <span>Running multi-engine market signal synthesis...</span>
        </div>
      ) : null}

      {/* TAB 1: PREDICTED MOVERS & DAILY TOP PICKS */}
      {briefing && activeTab === 'MOVERS' && (
        <div className="space-y-4">
          {/* Daily Top Picks Strip */}
          <div className="bg-stone-900/75 border border-stone-800 rounded-lg p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-stone-800">
              <div>
                <h2 className="text-sm font-bold text-white">Today&apos;s High-Clarity Top Picks</h2>
                <p className="text-[11px] text-stone-400">
                  Highest-liquidity NEPSE stocks combining regime momentum, peer positioning, and sector operating tailwinds
                </p>
              </div>
              <span className="text-[11px] font-mono text-stone-400 tabular-nums">
                {dailyPicks.length} curated setups
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
              {dailyPicks.map((pick) => (
                <div
                  key={pick.symbol}
                  className="bg-stone-950/90 border border-stone-800 rounded-lg p-3.5 flex flex-col justify-between gap-2.5"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span className="text-sm font-mono font-bold text-white">{pick.symbol}</span>
                          <span className="text-[11px] font-mono text-emerald-400 font-semibold tabular-nums">
                            {pick.convictionScore}% conv
                          </span>
                        </div>
                        <div className="text-[11px] text-stone-400 truncate max-w-[200px]">
                          {pick.name} · {pick.sector}
                        </div>
                      </div>
                      <div className="text-right font-mono tabular-nums">
                        <div className="text-xs font-bold text-white">रू {pick.ltp.toLocaleString('en-NP')}</div>
                        <div
                          className={`text-[11px] ${
                            pick.changePercent >= 0 ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {pick.changePercent >= 0 ? '+' : ''}
                          {pick.changePercent.toFixed(2)}%
                        </div>
                      </div>
                    </div>

                    <div className="text-xs font-semibold text-sky-300">{pick.primaryCatalyst}</div>
                    <p className="text-[11px] text-stone-300 leading-relaxed">{pick.catalystDetail}</p>
                  </div>

                  <div className="space-y-2 pt-2 border-t border-stone-800/80">
                    <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                      <span className="text-stone-400">{pick.expectedHorizon} Target</span>
                      <span className="text-emerald-400 font-semibold">{pick.expectedMoveRangePct}</span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                      <span className="text-stone-400">Entry Zone</span>
                      <span className="text-stone-200">{pick.entryZoneLabel}</span>
                    </div>
                    {(pick.ch4Tier || pick.limitMagnetStatus || pick.horizonGridNote) && (
                      <div className="text-[10px] font-mono text-stone-400 tabular-nums truncate">
                        {pick.ch4Tier === 'CORE_TOP_70' ? 'CH-4 Core 70%' : pick.ch4Tier === 'MICROCAP_QUARANTINED_30' ? 'CH-4 Microcap' : 'Liquid Core'}
                        {pick.fillProbabilityPct !== undefined ? ` · ±${pick.limitBandWidthPct ?? 10}% (${pick.fillProbabilityPct}% fill)` : ''}
                        {pick.horizonGridNote ? ` · ${pick.horizonGridNote}` : ''}
                      </div>
                    )}
                    <div className="flex items-center gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={() => openDeepDive(pick.deepDive)}
                        className="flex-1 py-1.5 px-2 rounded bg-stone-900 hover:bg-stone-800 border border-stone-800 text-[11px] font-mono text-stone-200 cursor-pointer"
                      >
                        Why It Moves
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenChart(pick.symbol)}
                        className="py-1.5 px-2.5 rounded bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-[11px] font-mono text-sky-300 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <CandlestickChart className="w-3 h-3" />
                        <span>Chart</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onInspectTicker(pick.symbol)}
                        className="py-1.5 px-2 rounded bg-stone-900 hover:bg-stone-800 border border-stone-800 text-[11px] font-mono text-stone-300 cursor-pointer"
                      >
                        <Building2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Two-Column Ranked Movers: Bullish Catalysts vs Caution Risks */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {/* Ranked Bullish Movement Signals */}
            <div className="bg-stone-900/75 border border-stone-800 rounded-lg overflow-hidden">
              <div className="px-4 py-3 border-b border-stone-800 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-emerald-400" />
                  <h3 className="text-sm font-semibold text-white">Upside Movement Candidates</h3>
                </div>
                <span className="text-[11px] font-mono text-stone-400">Sorted by Multi-Factor Conviction</span>
              </div>
              <div className="divide-y divide-stone-800/80">
                {bullishMovers.map((m) => (
                  <div key={m.symbol} className="p-3.5 hover:bg-stone-900/90 transition-colors space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
                        <span className="text-sm font-bold text-white">{m.symbol}</span>
                        <span className="text-stone-400">{m.sector}</span>
                        <span className="text-stone-600">·</span>
                        <span className="text-emerald-400 font-semibold tabular-nums">
                          {m.convictionScore}% Conv ({m.expectedHorizon}: {m.expectedMoveRangePct})
                        </span>
                      </div>
                      <div className="flex items-center gap-2 font-mono text-xs tabular-nums">
                        <span className="text-white font-semibold">रू {m.ltp.toLocaleString('en-NP')}</span>
                        <span className={m.changePercent >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                          {m.changePercent >= 0 ? '+' : ''}
                          {m.changePercent.toFixed(2)}%
                        </span>
                      </div>
                    </div>

                    <div className="text-xs text-stone-200 font-medium">{m.primaryCatalyst}</div>
                    <p className="text-[11px] text-stone-400 leading-relaxed">{m.catalystDetail}</p>
                    {(m.ch4Tier || m.sizeTierNetLabel || m.limitMagnetStatus || m.horizonGridNote) && (
                      <div className="text-[10px] font-mono text-stone-400 tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        {m.ch4Tier && (
                          <span className={m.ch4Tier === 'CORE_TOP_70' ? 'text-emerald-400' : 'text-amber-300'}>
                            {m.ch4Tier === 'CORE_TOP_70' ? 'CH-4 Core' : 'CH-4 Microcap'}
                          </span>
                        )}
                        {m.sizeTierNetLabel && <span>{m.sizeTierNetLabel}</span>}
                        {m.limitMagnetStatus && (
                          <span>
                            ±{m.limitBandWidthPct ?? 10}% {m.limitMagnetStatus.replace(/_/g, ' ')} ({m.fillProbabilityPct ?? 100}% fill)
                          </span>
                        )}
                        {m.horizonGridNote && <span className="text-sky-300">{m.horizonGridNote}</span>}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] font-mono">
                      <span className="text-stone-400 tabular-nums">
                        Zone: <strong className="text-stone-200">{m.entryZoneLabel}</strong> · ADTV {formatAdtvCompact(m.adtv20dNpr)}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openDeepDive(m.deepDive)}
                          className="text-sky-300 hover:text-sky-200 underline cursor-pointer"
                        >
                          Explain
                        </button>
                        <span className="text-stone-700">|</span>
                        <button
                          type="button"
                          onClick={() => onOpenChart(m.symbol)}
                          className="text-sky-300 hover:text-sky-200 underline cursor-pointer"
                        >
                          Chart
                        </button>
                        <span className="text-stone-700">|</span>
                        <button
                          type="button"
                          onClick={() => onInspectTicker(m.symbol)}
                          className="text-stone-300 hover:text-white underline cursor-pointer"
                        >
                          Inspect
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Downside / Overextension Caution List */}
            <div className="bg-stone-900/75 border border-stone-800 rounded-lg overflow-hidden">
              <div className="px-4 py-3 border-b border-stone-800 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <TrendingDown className="w-4 h-4 text-rose-400" />
                  <h3 className="text-sm font-semibold text-white">Downside &amp; Thin-Liquidity Caution</h3>
                </div>
                <span className="text-[11px] font-mono text-stone-400">Selling Pressure &amp; Slippage</span>
              </div>
              <div className="divide-y divide-stone-800/80">
                {bearishMovers.map((m) => (
                  <div key={m.symbol} className="p-3.5 hover:bg-stone-900/90 transition-colors space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
                        <span className="text-sm font-bold text-white">{m.symbol}</span>
                        <span className="text-stone-400">{m.sector}</span>
                        <span className="text-stone-600">·</span>
                        <span className="text-rose-400 font-semibold tabular-nums">
                          {m.expectedHorizon}: {m.expectedMoveRangePct}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 font-mono text-xs tabular-nums">
                        <span className="text-white font-semibold">रू {m.ltp.toLocaleString('en-NP')}</span>
                        <span className={m.changePercent >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                          {m.changePercent >= 0 ? '+' : ''}
                          {m.changePercent.toFixed(2)}%
                        </span>
                      </div>
                    </div>

                    <div className="text-xs text-rose-300 font-medium">{m.primaryCatalyst}</div>
                    <p className="text-[11px] text-stone-400 leading-relaxed">{m.catalystDetail}</p>
                    {(m.ch4Tier || m.limitMagnetStatus || m.sizeTierNetLabel) && (
                      <div className="text-[10px] font-mono text-stone-400 tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        {m.ch4Tier && (
                          <span className={m.ch4Tier === 'CORE_TOP_70' ? 'text-stone-300' : 'text-amber-300'}>
                            {m.ch4Tier === 'CORE_TOP_70' ? 'CH-4 Core' : 'CH-4 Microcap'}
                          </span>
                        )}
                        {m.sizeTierNetLabel && <span>{m.sizeTierNetLabel}</span>}
                        {m.limitMagnetStatus && (
                          <span>
                            ±{m.limitBandWidthPct ?? 10}% {m.limitMagnetStatus.replace(/_/g, ' ')} ({m.fillProbabilityPct ?? 100}% fill)
                          </span>
                        )}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] font-mono">
                      <span className="text-stone-400 tabular-nums">
                        {m.entryZoneLabel} · ADTV {formatAdtvCompact(m.adtv20dNpr)}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openDeepDive(m.deepDive)}
                          className="text-sky-300 hover:text-sky-200 underline cursor-pointer"
                        >
                          Explain Risk
                        </button>
                        <span className="text-stone-700">|</span>
                        <button
                          type="button"
                          onClick={() => onOpenChart(m.symbol)}
                          className="text-sky-300 hover:text-sky-200 underline cursor-pointer"
                        >
                          Chart
                        </button>
                        <span className="text-stone-700">|</span>
                        <button
                          type="button"
                          onClick={() => onInspectTicker(m.symbol)}
                          className="text-stone-300 hover:text-white underline cursor-pointer"
                        >
                          Inspect
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: SECTOR ROTATION & BROKER FLOW */}
      {briefing && activeTab === 'SECTOR_FLOW' && (
        <div className="space-y-4">
          <div className="bg-stone-900/75 border border-stone-800 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-stone-800 flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold text-white">Sector Rotation &amp; Capital Flow</h2>
                <p className="text-[11px] text-stone-400">
                  Real-time ranking of NEPSE sectors by net accumulation, breadth, and relative momentum
                </p>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-stone-800 text-[11px] font-mono text-stone-400 bg-stone-950/60">
                    <th className="py-2.5 px-4">Sector</th>
                    <th className="py-2.5 px-3">Flow Stance</th>
                    <th className="py-2.5 px-3 text-right">Breadth</th>
                    <th className="py-2.5 px-3 text-right">Avg Move</th>
                    <th className="py-2.5 px-3 text-right">Turnover</th>
                    <th className="py-2.5 px-3">Leaders</th>
                    <th className="py-2.5 px-4">Driver Summary</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-800/70">
                  {briefing.sectorRotationSignals.map((sec) => (
                    <tr key={sec.sector} className="hover:bg-stone-900/90 transition-colors">
                      <td className="py-2.5 px-4 font-semibold text-white whitespace-nowrap">{sec.sector}</td>
                      <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                        <span
                          className={
                            sec.flowDirection === 'INFLOW'
                              ? 'text-emerald-400 font-semibold'
                              : sec.flowDirection === 'OUTFLOW'
                              ? 'text-rose-400 font-semibold'
                              : 'text-amber-300 font-semibold'
                          }
                        >
                          {sec.flowDirection} ({sec.momentumScore >= 0 ? '+' : ''}
                          {sec.momentumScore})
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-stone-200">
                        {sec.breadthPct}% up
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${
                          sec.avgChangePct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {sec.avgChangePct >= 0 ? '+' : ''}
                        {sec.avgChangePct.toFixed(2)}%
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-sky-300">
                        रू {sec.turnoverCr.toFixed(2)} Cr
                      </td>
                      <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          {sec.leaderSymbols.map((sym) => (
                            <button
                              key={sym}
                              type="button"
                              onClick={() => onOpenChart(sym)}
                              className="text-sky-300 hover:text-sky-200 underline cursor-pointer"
                            >
                              {sym}
                            </button>
                          ))}
                        </div>
                      </td>
                      <td className="py-2.5 px-4 text-[11px] text-stone-300 min-w-[260px]">
                        {sec.plainDriver}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Institutional Broker Clearing Flow */}
          <div className="bg-stone-900/75 border border-stone-800 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-stone-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-emerald-400" />
                <h3 className="text-sm font-semibold text-white">Notable Clearing Broker Accumulation</h3>
              </div>
              <span className="text-[11px] font-mono text-stone-400">Recent NEPSE Floorsheets</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 p-4">
              {briefing.notableBrokerActivity.map((br) => (
                <div
                  key={br.brokerNo}
                  className="bg-stone-950 border border-stone-800 rounded-lg p-3.5 flex flex-col justify-between gap-2.5"
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2 font-mono text-xs">
                      <span className="font-bold text-white">
                        Broker #{br.brokerNo} · {br.activityLabel}
                      </span>
                      <span className="text-emerald-400 font-semibold tabular-nums">
                        रू {Math.abs(br.netFlowCrores).toFixed(2)} Cr
                      </span>
                    </div>
                    <div className="text-[11px] text-stone-400 truncate">
                      {br.brokerName} · {br.location}
                    </div>
                    <p className="text-[11px] text-stone-300 leading-relaxed pt-1">{br.plainTakeaway}</p>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-stone-800/80 text-[11px] font-mono">
                    <button
                      type="button"
                      onClick={() => openDeepDive(br.deepDive)}
                      className="text-sky-300 hover:text-sky-200 underline cursor-pointer"
                    >
                      View Evidence
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenBroker(br.brokerNo)}
                      className="text-stone-300 hover:text-white underline cursor-pointer"
                    >
                      Open Floorsheet
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: WATCHLIST ALERTS & VERIFIED MARKET UPDATES */}
      {briefing && activeTab === 'WATCHLIST_NEWS' && (
        <div className="space-y-4">
          {/* Watchlist Opportunity Alerts */}
          <div className="bg-stone-900/75 border border-stone-800 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-stone-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Star className="w-4 h-4 text-amber-400" />
                <h2 className="text-sm font-bold text-white">Watchlist &amp; Holdings Alerts</h2>
              </div>
              <span className="text-[11px] font-mono text-stone-400">
                Tailored to your pinned tickers
              </span>
            </div>

            {briefing.watchlistAlerts.length === 0 ? (
              <div className="p-6 text-center text-xs text-stone-400">
                Pin stocks to your Watchlist in Market to track customized alerts here.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-4">
                {briefing.watchlistAlerts.map((al) => (
                  <div
                    key={al.symbol}
                    className="bg-stone-950 border border-stone-800 rounded-lg p-3.5 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2 font-mono text-xs">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-white">{al.symbol}</span>
                        <span
                          className={`font-semibold ${
                            al.alertType === 'CAUTION'
                              ? 'text-rose-400'
                              : al.alertType === 'ACCUMULATION' || al.alertType === 'OPPORTUNITY'
                              ? 'text-emerald-400'
                              : 'text-amber-300'
                          }`}
                        >
                          {al.alertType}
                        </span>
                      </div>
                      <span className="text-stone-300 tabular-nums">
                        रू {al.ltp.toLocaleString('en-NP')} ({al.changePercent >= 0 ? '+' : ''}
                        {al.changePercent.toFixed(2)}%)
                      </span>
                    </div>
                    <div className="text-xs font-semibold text-white">{al.headline}</div>
                    <p className="text-[11px] text-stone-400 leading-relaxed">{al.actionNote}</p>
                    <div className="flex items-center gap-3 pt-1 text-[11px] font-mono">
                      <button
                        type="button"
                        onClick={() => openDeepDive(al.deepDive)}
                        className="text-sky-300 hover:text-sky-200 underline cursor-pointer"
                      >
                        Explain Signal
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenChart(al.symbol)}
                        className="text-sky-300 hover:text-sky-200 underline cursor-pointer"
                      >
                        Open Chart
                      </button>
                      <button
                        type="button"
                        onClick={() => onInspectTicker(al.symbol)}
                        className="text-stone-300 hover:text-white underline cursor-pointer"
                      >
                        Fundamentals
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Verified Market Updates */}
          <div className="bg-stone-900/75 border border-stone-800 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-stone-800 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <RefreshCw className="w-3.5 h-3.5 text-sky-400" />
                <h3 className="text-sm font-semibold text-white">Verified NEPSE Filings &amp; Corporate Updates</h3>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                {NEWS_FILTERS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setNewsFilter(f.id)}
                    className={`px-2 py-1 rounded text-[11px] font-mono cursor-pointer transition-colors ${
                      newsFilter === f.id
                        ? 'bg-sky-500 text-black font-bold'
                        : 'text-stone-400 hover:text-stone-200'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="divide-y divide-stone-800/70">
              {filteredDiscoveries.slice(0, 14).map((disc) => (
                <div key={disc.id} className="p-3.5 hover:bg-stone-900/90 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                    <div className="flex items-center gap-2">
                      <span
                        className={
                          disc.sentiment === 'BULLISH'
                            ? 'text-emerald-400 font-semibold'
                            : disc.sentiment === 'BEARISH'
                            ? 'text-rose-400 font-semibold'
                            : 'text-stone-400'
                        }
                      >
                        {disc.sentiment}
                      </span>
                      <span className="text-stone-600">·</span>
                      <span className="text-stone-400">{disc.sector}</span>
                      <span className="text-stone-600">·</span>
                      <span className="text-stone-400">{disc.corroboratingSources.join(', ')}</span>
                    </div>
                    <span className="text-stone-500 tabular-nums">{disc.publishedAt.slice(0, 10)}</span>
                  </div>
                  <div className="text-xs font-semibold text-white">{disc.title}</div>
                  <p className="text-[11px] text-stone-400 leading-relaxed">{disc.plainSummary}</p>
                  <div className="flex flex-wrap items-center gap-3 pt-0.5 text-[11px] font-mono">
                    <button
                      type="button"
                      onClick={() => openDeepDive(disc.deepDive)}
                      className="text-sky-300 hover:text-sky-200 underline cursor-pointer"
                    >
                      Read Breakdown
                    </button>
                    {disc.symbols.slice(0, 3).map((sym) => (
                      <button
                        key={sym}
                        type="button"
                        onClick={() => onOpenChart(sym)}
                        className="text-stone-300 hover:text-white underline cursor-pointer"
                      >
                        Chart {sym}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
