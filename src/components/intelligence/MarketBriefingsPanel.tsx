import React, { useMemo, useState } from 'react';
import {
  Compass,
  Landmark,
  Search,
  Globe,
  ShieldCheck,
  AlertTriangle,
  TrendingUp,
  ArrowUpRight,
  CandlestickChart,
  BookOpen,
  Building2,
  Sparkles,
  CheckCircle2
} from 'lucide-react';
import type {
  DeepDiveContent,
  DiscoveryCategory,
  DiscoveryNoveltyStatus,
  ProcessedMarketBriefingPayload,
  VerificationBadgeStatus
} from '../../types/intelligenceCore';

interface Props {
  briefing: ProcessedMarketBriefingPayload | null;
  isLoading: boolean;
  isSweeping: boolean;
  sweepNotice?: string | null;
  onRunWebSweep: (query?: string) => void;
  onInspectTicker: (symbol: string) => void;
  onOpenChart: (symbol: string) => void;
  onOpenBroker: (brokerNo: number) => void;
  onOpenDeepDive: (deepDive: DeepDiveContent) => void;
}

type DiscoveryFilterId =
  | 'ALL'
  | 'NEW_TODAY'
  | 'OFFICIAL_CONFIRMED'
  | DiscoveryCategory;

const FILTER_OPTIONS: Array<{ id: DiscoveryFilterId; label: string }> = [
  { id: 'ALL', label: 'All Updates' },
  { id: 'NEW_TODAY', label: 'New Today' },
  { id: 'OFFICIAL_CONFIRMED', label: 'Official Confirmed' },
  { id: 'POLICY_MACRO', label: 'NRB & Policy' },
  { id: 'DIVIDEND_AGM', label: 'Dividends & AGM' },
  { id: 'EARNINGS', label: 'Earnings' },
  { id: 'PROJECT_EXPANSION', label: 'Projects' },
  { id: 'IPO_RIGHTS', label: 'IPO & Rights' }
];

function noveltyMeta(status: DiscoveryNoveltyStatus): { label: string; colorClass: string } {
  if (status === 'NEW_EVENT') {
    return { label: 'New Discovery', colorClass: 'text-emerald-300' };
  }
  if (status === 'MATERIAL_UPDATE') {
    return { label: 'Material Update', colorClass: 'text-amber-300' };
  }
  return { label: 'Confirmed Across Sources', colorClass: 'text-sky-300' };
}

function verificationMeta(status: VerificationBadgeStatus): { label: string; colorClass: string } {
  switch (status) {
    case 'CONFIRMED_OFFICIAL':
      return { label: 'Confirmed Official Filing', colorClass: 'text-emerald-400' };
    case 'MULTI_SOURCE_VERIFIED':
      return { label: 'Multi-Source Verified', colorClass: 'text-sky-300' };
    case 'NEEDS_CAUTION':
      return { label: 'Unconfirmed · Use Caution', colorClass: 'text-amber-300' };
    default:
      return { label: 'Single Source Report', colorClass: 'text-stone-300' };
  }
}

export const MarketBriefingsPanel: React.FC<Props> = ({
  briefing,
  isLoading,
  isSweeping,
  sweepNotice,
  onRunWebSweep,
  onInspectTicker,
  onOpenChart,
  onOpenBroker,
  onOpenDeepDive
}) => {
  const [activeFilter, setActiveFilter] = useState<DiscoveryFilterId>('ALL');
  const [webSearchQuery, setWebSearchQuery] = useState('');

  const filteredDiscoveries = useMemo(() => {
    if (!briefing) return [];
    const q = webSearchQuery.trim().toLowerCase();
    return briefing.discoveries.filter((item) => {
      if (activeFilter === 'NEW_TODAY' && item.noveltyStatus !== 'NEW_EVENT') return false;
      if (
        activeFilter === 'OFFICIAL_CONFIRMED' &&
        item.verificationStatus !== 'CONFIRMED_OFFICIAL' &&
        item.verificationStatus !== 'MULTI_SOURCE_VERIFIED'
      ) {
        return false;
      }
      if (
        activeFilter !== 'ALL' &&
        activeFilter !== 'NEW_TODAY' &&
        activeFilter !== 'OFFICIAL_CONFIRMED' &&
        item.category !== activeFilter
      ) {
        return false;
      }

      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.plainSummary.toLowerCase().includes(q) ||
        item.sector.toLowerCase().includes(q) ||
        item.symbols.some((s) => s.toLowerCase().includes(q))
      );
    });
  }, [briefing, activeFilter, webSearchQuery]);

  if (isLoading && !briefing) {
    return (
      <div className="bg-stone-900/60 border border-stone-800 rounded-lg p-8 text-center font-mono text-xs text-stone-400">
        Preparing today&apos;s NEPSE Market Briefings, verified updates, and guided breakdowns...
      </div>
    );
  }

  if (!briefing) {
    return (
      <div className="bg-stone-900/60 border border-stone-800 rounded-lg p-8 text-center space-y-3">
        <div className="text-sm font-medium text-stone-200">
          Market Briefings are temporarily unavailable
        </div>
        <button
          type="button"
          onClick={() => onRunWebSweep()}
          className="px-3.5 py-1.5 rounded bg-sky-500 hover:bg-sky-400 text-black text-xs font-mono font-semibold cursor-pointer"
        >
          Refresh Market Updates
        </button>
      </div>
    );
  }

  const policyTone =
    briefing.policyBackdropLabel === 'SUPPORTIVE'
      ? 'text-emerald-400'
      : briefing.policyBackdropLabel === 'TIGHTENING'
      ? 'text-rose-400'
      : 'text-amber-300';

  return (
    <div className="space-y-4">
      {/* Section A: Today's Market Direction & NRB Policy Backdrop */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-7 bg-stone-900/70 border border-stone-800 rounded-lg p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-stone-800/80">
            <div className="flex items-center gap-2">
              <Compass className="w-4 h-4 text-sky-400" />
              <span className="text-[11px] font-mono uppercase tracking-wider text-stone-400">
                Today&apos;s Market Direction
              </span>
            </div>
            <span className="text-xs font-mono font-semibold text-sky-300">
              {briefing.marketDirectionLabel}
            </span>
          </div>

          <h2 className="text-base font-display font-bold text-white leading-snug">
            {briefing.marketHeadline}
          </h2>
          <p className="text-xs text-stone-300 leading-relaxed">{briefing.marketPlainSummary}</p>

          <div className="pt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono text-stone-400 tabular-nums">
            <span>
              <strong className="text-emerald-300">{briefing.finderSummary.newTodayCount}</strong> New Today
            </span>
            <span>
              <strong className="text-amber-300">{briefing.finderSummary.updatedTodayCount}</strong> Updated
            </span>
            <span>
              <strong className="text-sky-300">{briefing.finderSummary.corroboratedCount}</strong> Multi-Source Verified
            </span>
            <span>{briefing.finderSummary.totalKnownRecords} Tracked Records</span>
          </div>
        </div>

        <div className="xl:col-span-5 bg-stone-900/70 border border-stone-800 rounded-lg p-4 space-y-2.5 flex flex-col justify-between">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-stone-800/80">
              <div className="flex items-center gap-2">
                <Landmark className="w-4 h-4 text-amber-400" />
                <span className="text-[11px] font-mono uppercase tracking-wider text-stone-400">
                  Interest Rates &amp; NRB Policy Backdrop
                </span>
              </div>
              <span className={`text-xs font-mono font-semibold ${policyTone}`}>
                {briefing.policyBackdropLabel}
              </span>
            </div>

            <p className="text-xs text-stone-200 leading-relaxed">{briefing.policyPlainSummary}</p>
          </div>

          <div className="bg-stone-950/70 border border-stone-800/80 rounded-md p-2.5 text-[11px] text-stone-300 leading-relaxed">
            <span className="font-mono font-semibold text-amber-300">Portfolio Takeaway: </span>
            {briefing.suggestedStressReason}
          </div>
        </div>
      </div>

      {/* Section B: Verified Web Discoveries (Data Finder Live Feed) */}
      <div className="bg-stone-900/70 border border-stone-800 rounded-lg overflow-hidden">
        <div className="p-4 border-b border-stone-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                <Globe className="w-4 h-4 text-emerald-400" />
                <span>Verified NEPSE Web Discoveries</span>
              </h3>
              <p className="text-xs text-stone-400 mt-0.5">
                Continuously checked across official notices and Nepali financial outlets for truly new events and validated updates
              </p>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                onRunWebSweep(webSearchQuery.trim() || undefined);
              }}
              className="flex items-center gap-2 flex-wrap"
            >
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none" />
                <input
                  type="text"
                  value={webSearchQuery}
                  onChange={(e) => setWebSearchQuery(e.target.value)}
                  placeholder="Search or scan symbol/topic..."
                  className="bg-stone-950 border border-stone-800 focus:border-sky-500 rounded-md pl-8 pr-3 py-1.5 text-xs font-mono text-white placeholder-stone-500 outline-none w-56"
                />
              </div>
              <button
                type="submit"
                disabled={isSweeping}
                className="px-3 py-1.5 rounded-md bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-black font-mono font-semibold text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Globe className={`w-3.5 h-3.5 ${isSweeping ? 'animate-spin' : ''}`} />
                <span>
                  {isSweeping
                    ? 'Scanning Web...'
                    : webSearchQuery.trim()
                    ? 'Scan Topic on Web'
                    : 'Scan Web for Updates'}
                </span>
              </button>
            </form>
          </div>

          {sweepNotice && (
            <div className="text-[11px] font-mono text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded px-3 py-1.5">
              {sweepNotice}
            </div>
          )}

          {/* Interactive Category Filter Buttons */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-0.5">
            {FILTER_OPTIONS.map((opt) => {
              const active = activeFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setActiveFilter(opt.id)}
                  className={`px-2.5 py-1 rounded text-[11px] font-mono border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-sky-500/20 border-sky-400/60 text-sky-200 font-semibold'
                      : 'bg-stone-950 border-stone-800 text-stone-400 hover:text-stone-200 hover:border-stone-700'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Discovery Rows */}
        <div className="divide-y divide-stone-800/75">
          {filteredDiscoveries.length === 0 ? (
            <div className="p-6 text-center text-xs font-mono text-stone-400">
              No matching verified updates in this view. Try clearing your filter or scanning the web for a specific ticker or topic.
            </div>
          ) : (
            filteredDiscoveries.map((item) => {
              const nov = noveltyMeta(item.noveltyStatus);
              const ver = verificationMeta(item.verificationStatus);
              const primarySym = item.symbols?.[0];

              return (
                <div
                  key={item.id}
                  className="p-4 hover:bg-stone-800/25 transition-colors flex flex-col lg:flex-row lg:items-start justify-between gap-4"
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex items-center flex-wrap gap-x-2 gap-y-1 text-[11px] font-mono">
                      <span className={`font-semibold inline-flex items-center gap-1 ${ver.colorClass}`}>
                        {item.verificationStatus === 'NEEDS_CAUTION' ? (
                          <AlertTriangle className="w-3 h-3" />
                        ) : (
                          <ShieldCheck className="w-3 h-3" />
                        )}
                        <span>{ver.label}</span>
                      </span>
                      <span className="text-stone-600">·</span>
                      <span className={`font-semibold ${nov.colorClass}`}>{nov.label}</span>
                      <span className="text-stone-600">·</span>
                      <span className="text-stone-400">{item.sector}</span>
                      <span className="text-stone-600">·</span>
                      <span className="text-stone-400 tabular-nums">{item.publishedAt}</span>
                    </div>

                    <h4 className="text-sm font-semibold text-white leading-snug">{item.title}</h4>
                    <p className="text-xs text-stone-300 leading-relaxed">{item.plainSummary}</p>

                    <div className="text-xs text-stone-300 bg-stone-950/60 border border-stone-800/70 rounded px-3 py-2">
                      <span className="font-mono text-[11px] text-emerald-300 font-semibold">
                        Why this matters:{' '}
                      </span>
                      <span>{item.whyItMatters}</span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono text-stone-400 pt-0.5">
                      <span>
                        Sources:{' '}
                        <span className="text-stone-200">{item.corroboratingSources.join(' · ')}</span>
                      </span>
                      {item.symbols.length > 0 && (
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-stone-500">Tickers:</span>
                          {item.symbols.map((sym) => (
                            <button
                              key={sym}
                              type="button"
                              onClick={() => onInspectTicker(sym)}
                              className="px-1.5 py-0.5 rounded bg-stone-800 hover:bg-stone-700 text-sky-300 font-semibold cursor-pointer"
                            >
                              {sym}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex lg:flex-col items-center lg:items-end gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onOpenDeepDive(item.deepDive)}
                      className="px-3 py-1.5 rounded-md bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/50 text-sky-300 font-mono text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      <span>Open Deep-Dive</span>
                    </button>

                    {primarySym && (
                      <button
                        type="button"
                        onClick={() => onOpenChart(primarySym)}
                        className="px-2.5 py-1 rounded bg-stone-950 hover:bg-stone-800 border border-stone-800 text-stone-300 hover:text-white font-mono text-[11px] inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                      >
                        <CandlestickChart className="w-3 h-3 text-sky-400" />
                        <span>{primarySym} Chart</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Section C: Actionable Setups, Caution Watch & Broker Activity */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Left 7 Cols: Strongest Setups + Caution Watch */}
        <div className="xl:col-span-7 space-y-4">
          <div className="bg-stone-900/70 border border-stone-800 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-stone-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-emerald-400" />
                <div>
                  <h3 className="text-sm font-semibold text-white">Strongest Market Setups</h3>
                  <p className="text-xs text-stone-400">
                    Stocks showing healthy buyer participation, liquid volume, and positive news backing
                  </p>
                </div>
              </div>
            </div>

            <div className="divide-y divide-stone-800/70">
              {briefing.topSetups.map((item) => (
                <div
                  key={item.symbol}
                  className="p-3.5 hover:bg-stone-800/25 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => onInspectTicker(item.symbol)}
                        className="font-mono font-bold text-sm text-white hover:text-sky-300 cursor-pointer"
                      >
                        {item.symbol}
                      </button>
                      <span className="text-xs font-mono text-stone-300 tabular-nums">
                        रू {item.ltp.toFixed(1)}{' '}
                        <span className={item.changePercent >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                          ({item.changePercent >= 0 ? '+' : ''}
                          {item.changePercent.toFixed(2)}%)
                        </span>
                      </span>
                      <span className="text-[11px] font-mono text-emerald-300">
                        · {item.stanceLabel}
                      </span>
                    </div>
                    <p className="text-xs text-stone-300 leading-relaxed">{item.plainReason}</p>
                    <p className="text-[11px] font-mono text-stone-400">{item.watchPriceNote}</p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onOpenDeepDive(item.deepDive)}
                      className="px-2.5 py-1.5 rounded bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-sky-300 font-mono text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                    >
                      <BookOpen className="w-3 h-3" />
                      <span>Open Deep-Dive</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenChart(item.symbol)}
                      title={`Open ${item.symbol} Chart`}
                      className="p-1.5 rounded bg-stone-800 hover:bg-stone-700 text-sky-300 cursor-pointer"
                    >
                      <CandlestickChart className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Caution Watch */}
          <div className="bg-stone-900/70 border border-stone-800 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-stone-800 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-400" />
              <div>
                <h3 className="text-sm font-semibold text-white">Caution Watch</h3>
                <p className="text-xs text-stone-400">
                  Stocks facing higher price swings, thin liquidity, or heavier selling pressure
                </p>
              </div>
            </div>

            <div className="divide-y divide-stone-800/70">
              {briefing.cautionWatch.map((item) => (
                <div
                  key={item.symbol}
                  className="p-3.5 hover:bg-stone-800/25 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => onInspectTicker(item.symbol)}
                        className="font-mono font-bold text-sm text-white hover:text-amber-300 cursor-pointer"
                      >
                        {item.symbol}
                      </button>
                      <span className="text-xs font-mono text-stone-300 tabular-nums">
                        रू {item.ltp.toFixed(1)}{' '}
                        <span className={item.changePercent >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                          ({item.changePercent >= 0 ? '+' : ''}
                          {item.changePercent.toFixed(2)}%)
                        </span>
                      </span>
                      <span className="text-[11px] font-mono text-amber-300">· {item.cautionLabel}</span>
                    </div>
                    <p className="text-xs text-stone-300 leading-relaxed">{item.plainReason}</p>
                  </div>

                  <button
                    type="button"
                    onClick={() => onOpenDeepDive(item.deepDive)}
                    className="px-2.5 py-1.5 rounded bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 font-mono text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <BookOpen className="w-3 h-3" />
                    <span>Open Deep-Dive</span>
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right 5 Cols: Notable Brokerage Activity */}
        <div className="xl:col-span-5 bg-stone-900/70 border border-stone-800 rounded-lg overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-stone-800 flex items-center gap-2">
            <Building2 className="w-4 h-4 text-indigo-400" />
            <div>
              <h3 className="text-sm font-semibold text-white">Notable Brokerage Activity</h3>
              <p className="text-xs text-stone-400">
                Where major licensed brokers have been steadily accumulating or rotating capital
              </p>
            </div>
          </div>

          <div className="divide-y divide-stone-800/70 flex-1">
            {briefing.notableBrokerActivity.map((broker) => (
              <div key={broker.brokerNo} className="p-4 space-y-2 hover:bg-stone-800/25 transition-colors">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono text-xs font-bold text-white flex items-center gap-2">
                      <span>Broker #{broker.brokerNo}</span>
                      <span className="text-indigo-300 font-medium truncate">· {broker.brokerName}</span>
                    </div>
                    <div className="text-[11px] font-mono text-stone-400">
                      {broker.location} · {broker.activityLabel}
                    </div>
                  </div>
                  <span
                    className={`font-mono text-xs font-semibold tabular-nums shrink-0 ${
                      broker.netFlowCrores >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {broker.netFlowCrores >= 0 ? '+' : ''}रू {broker.netFlowCrores.toFixed(2)} Cr
                  </span>
                </div>

                <p className="text-xs text-stone-300 leading-relaxed">{broker.plainTakeaway}</p>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex items-center gap-1 flex-wrap text-[11px] font-mono">
                    <span className="text-stone-500">Focus:</span>
                    {broker.topSymbols.map((sym) => (
                      <button
                        key={sym}
                        type="button"
                        onClick={() => onInspectTicker(sym)}
                        className="px-1.5 py-0.5 rounded bg-stone-800 hover:bg-stone-700 text-sky-300 cursor-pointer"
                      >
                        {sym}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onOpenDeepDive(broker.deepDive)}
                      className="px-2.5 py-1 rounded bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-sky-300 font-mono text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <BookOpen className="w-3 h-3" />
                      <span>Open Deep-Dive</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenBroker(broker.brokerNo)}
                      className="px-2 py-1 rounded bg-stone-950 hover:bg-stone-800 border border-stone-800 text-stone-300 hover:text-white font-mono text-[11px] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <span>Floorsheet</span>
                      <ArrowUpRight className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="px-4 py-2.5 border-t border-stone-800 bg-stone-950/60 text-[11px] font-mono text-stone-400 flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span>Every briefing opens a plain-English step-by-step Deep-Dive breakdown.</span>
          </div>
        </div>
      </div>
    </div>
  );
};
