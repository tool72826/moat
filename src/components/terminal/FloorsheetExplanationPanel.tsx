import React, { useEffect, useState, useCallback } from 'react';
import {
  TrendingUp,
  TrendingDown,
  Clock,
  Layers,
  BookOpen,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  ArrowRight,
  Scale,
  BarChart2,
  GitBranch
} from 'lucide-react';
import {
  FloorsheetAnalysisPayload,
  BrokerStreakItem,
  marketDataService
} from '../../services/marketDataService';
import { useDeepDive } from '../../context/DeepDiveContext';

interface Props {
  date?: string;
  symbolFilter: string;
  brokerFilter: string;
  onFilterSymbol?: (symbol: string) => void;
  onFilterBroker?: (brokerNo: number) => void;
}

function formatRupees(val: number): string {
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  if (abs >= 10_000_000) return `${sign}रू ${(abs / 10_000_000).toFixed(2)} Cr`;
  if (abs >= 100_000) return `${sign}रू ${(abs / 100_000).toFixed(2)} L`;
  return `${sign}रू ${Math.round(abs).toLocaleString()}`;
}

function verdictMeta(badge: FloorsheetAnalysisPayload['verdictBadge']) {
  switch (badge) {
    case 'STRONG_ACCUMULATION':
      return {
        label: 'Strong Accumulation',
        textClass: 'text-emerald-400',
        borderClass: 'border-emerald-500/40 bg-emerald-500/10'
      };
    case 'STEADY_ACCUMULATION':
      return {
        label: 'Steady Accumulation',
        textClass: 'text-emerald-300',
        borderClass: 'border-emerald-500/30 bg-emerald-500/10'
      };
    case 'HEAVY_DISTRIBUTION':
      return {
        label: 'Heavy Distribution',
        textClass: 'text-rose-400',
        borderClass: 'border-rose-500/40 bg-rose-500/10'
      };
    case 'STEADY_DISTRIBUTION':
      return {
        label: 'Steady Distribution',
        textClass: 'text-rose-300',
        borderClass: 'border-rose-500/30 bg-rose-500/10'
      };
    case 'INTRADAY_MASKED':
      return {
        label: 'Intraday Masked Matching',
        textClass: 'text-amber-300',
        borderClass: 'border-amber-500/30 bg-amber-500/10'
      };
    default:
      return {
        label: 'Neutral Rotation',
        textClass: 'text-sky-300',
        borderClass: 'border-sky-500/30 bg-sky-500/10'
      };
  }
}

function pressureText(label: FloorsheetAnalysisPayload['orderBookAnalysis']['pressureLabel']) {
  switch (label) {
    case 'STRONG_BID_SUPPORT':
      return { text: 'Strong Bid Support', color: 'text-emerald-400' };
    case 'MODERATE_BID_LEAN':
      return { text: 'Moderate Bid Lean', color: 'text-emerald-300' };
    case 'HEAVY_ASK_WALL':
      return { text: 'Heavy Ask Supply Wall', color: 'text-rose-400' };
    case 'MODERATE_ASK_PRESSURE':
      return { text: 'Moderate Ask Pressure', color: 'text-rose-300' };
    case 'POST_CLOSE_CLEARED':
      return { text: 'Book Cleared Post-Close', color: 'text-stone-400' };
    default:
      return { text: 'Balanced Two-Way Book', color: 'text-sky-300' };
  }
}

export const FloorsheetExplanationPanel: React.FC<Props> = ({
  date,
  symbolFilter,
  brokerFilter,
  onFilterSymbol,
  onFilterBroker
}) => {
  const [expanded, setExpanded] = useState(true);
  const [lookbackDays, setLookbackDays] = useState<number>(10);
  const [customOrderBookSymbol, setCustomOrderBookSymbol] = useState<string>('');
  const [analysis, setAnalysis] = useState<FloorsheetAnalysisPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const { openBrokerClusterDeepDive, openFloorAlertDeepDive } = useDeepDive();

  const normalizedSymbol = symbolFilter.trim().toUpperCase();
  const effectiveFocusSymbol = normalizedSymbol || customOrderBookSymbol;

  const loadAnalysis = useCallback(async () => {
    setLoading(true);
    try {
      const res = await marketDataService.fetchFloorsheetAnalysis({
        date: date || undefined,
        symbol: normalizedSymbol || undefined,
        broker: brokerFilter !== 'ALL' ? brokerFilter : undefined,
        focusSymbol: effectiveFocusSymbol || undefined,
        days: lookbackDays
      });
      if (res) {
        setAnalysis(res);
      }
    } finally {
      setLoading(false);
    }
  }, [date, normalizedSymbol, brokerFilter, effectiveFocusSymbol, lookbackDays]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadAnalysis();
    }, 180);
    return () => clearTimeout(timer);
  }, [loadAnalysis]);

  const vMeta = analysis ? verdictMeta(analysis.verdictBadge) : null;
  const maxTimelineAbs = analysis
    ? Math.max(
        1,
        ...analysis.dailyTimeline.map((d) => Math.abs(d.netInstitutionalAmount))
      )
    : 1;

  const renderStreakRow = (item: BrokerStreakItem, isAcc: boolean) => {
    const maxHist = Math.max(1, ...item.dailyHistory.map((h) => Math.abs(h.netAmt)));
    return (
      <div
        key={`${item.brokerNo}-${item.symbol}-${item.side}`}
        className="py-2.5 border-b border-stone-800/70 last:border-b-0 flex flex-col gap-1.5"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => onFilterBroker?.(item.brokerNo)}
                title={`Filter floorsheet by Broker #${item.brokerNo}`}
                className={`font-mono font-bold text-xs hover:underline cursor-pointer ${
                  isAcc ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                Broker #{item.brokerNo}
              </button>
              <span className="text-xs text-stone-200 font-medium truncate max-w-[200px]">
                {item.brokerName}
              </span>
              {item.symbol !== 'MARKET' && (
                <button
                  type="button"
                  onClick={() => onFilterSymbol?.(item.symbol)}
                  className="text-[11px] font-mono font-semibold text-sky-300 hover:underline cursor-pointer"
                >
                  / {item.symbol}
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  openBrokerClusterDeepDive({
                    brokerNo: item.brokerNo,
                    brokerName: item.brokerName,
                    netTurnoverLakhs: item.streakNetAmount / 100_000,
                    topBoughtSymbols: isAcc && item.symbol !== 'MARKET' ? [item.symbol] : [],
                    topSoldSymbols: !isAcc && item.symbol !== 'MARKET' ? [item.symbol] : [],
                    focusSymbol: item.symbol !== 'MARKET' ? item.symbol : undefined,
                    streakDays: item.streakDays
                  })
                }
                className="px-1.5 py-0.5 rounded bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-sky-300 font-mono text-[10px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                title={`Explain Broker #${item.brokerNo}'s multi-day streak visually`}
              >
                <GitBranch className="w-2.5 h-2.5" />
                <span>Explain</span>
              </button>
            </div>
            <div className="text-[11px] text-stone-400 mt-0.5 flex items-center gap-2 flex-wrap font-mono tabular-nums">
              <span className={isAcc ? 'text-emerald-300 font-semibold' : 'text-rose-300 font-semibold'}>
                {item.streakDays} trading session{item.streakDays === 1 ? '' : 's'} in a row
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {item.calendarSpanDays} calendar day{item.calendarSpanDays === 1 ? '' : 's'} (since {item.streakStartDate})
              </span>
              {item.avgExecutionPrice > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Avg रू {item.avgExecutionPrice.toFixed(1)}</span>
                </>
              )}
            </div>
          </div>

          <div className="text-right shrink-0 font-mono tabular-nums">
            <div className={`text-xs font-bold ${isAcc ? 'text-emerald-400' : 'text-rose-400'}`}>
              {item.streakNetAmount >= 0 ? '+' : ''}
              {formatRupees(item.streakNetAmount)}
            </div>
            <div className="text-[11px] text-stone-400">
              {item.streakNetShares >= 0 ? '+' : ''}
              {item.streakNetShares.toLocaleString()} sh · {item.todaySharePct.toFixed(1)}% today
            </div>
          </div>
        </div>

        {/* Multi-session streak bar strip */}
        {item.dailyHistory.length > 0 && (
          <div className="flex items-end gap-1 h-4 pt-0.5">
            {item.dailyHistory.map((d) => {
              const hPct = Math.max(15, Math.round((Math.abs(d.netAmt) / maxHist) * 100));
              const isPos = d.netAmt > 0;
              const isZero = d.netAmt === 0;
              return (
                <div
                  key={d.date}
                  title={`${d.date}: ${d.netAmt >= 0 ? '+' : ''}${formatRupees(d.netAmt)} (${d.netShares >= 0 ? '+' : ''}${d.netShares.toLocaleString()} sh)`}
                  className="flex-1 h-full flex items-end bg-stone-900/70 rounded-xs overflow-hidden"
                >
                  <div
                    className={`w-full transition-all ${
                      isZero
                        ? 'bg-stone-700'
                        : isPos
                        ? 'bg-emerald-500/80'
                        : 'bg-rose-500/80'
                    }`}
                    style={{ height: `${isZero ? 20 : hPct}%` }}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  return (
    <section
      aria-label="Floorsheet, Broker Streak & Order Book Intelligence"
      className="border border-stone-800 rounded-lg bg-stone-950/90 overflow-hidden"
    >
      {/* Top Engine Bar */}
      <div className="px-4 py-3 border-b border-stone-800 flex flex-wrap items-center justify-between gap-3 bg-stone-900/50">
        <div className="flex items-center gap-3 min-w-0">
          <BookOpen className="w-4 h-4 text-sky-400 shrink-0" />
          <div className="min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h3 className="text-sm font-semibold text-white tracking-tight">
                Floorsheet, Multi-Day Broker &amp; Order Book Intelligence
              </h3>
              {vMeta && (
                <span className={`text-xs font-mono font-semibold px-2 py-0.5 rounded border ${vMeta.borderClass} ${vMeta.textClass}`}>
                  {vMeta.label}
                </span>
              )}
            </div>
            <div className="text-[11px] text-stone-400 font-mono flex items-center gap-2 flex-wrap mt-0.5">
              <span>
                Scope:{' '}
                <strong className="text-stone-200">
                  {normalizedSymbol && brokerFilter !== 'ALL'
                    ? `${normalizedSymbol} · Broker #${brokerFilter}`
                    : normalizedSymbol
                    ? normalizedSymbol
                    : brokerFilter !== 'ALL'
                    ? `Broker #${brokerFilter}`
                    : 'Market-Wide Session'}
                </strong>
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {analysis
                  ? `${analysis.lookbackSessionsCount} sessions (${analysis.analyzedDates[analysis.analyzedDates.length - 1]} to ${analysis.asOfDate})`
                  : 'Scanning multi-session ledger...'}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <label className="flex items-center gap-1.5 text-[11px] font-mono text-stone-400">
            <span>Lookback:</span>
            <select
              value={lookbackDays}
              onChange={(e) => setLookbackDays(Number(e.target.value))}
              className="bg-stone-900 border border-stone-700 rounded px-2 py-1 text-xs text-stone-200 focus:outline-none focus:border-sky-500 cursor-pointer"
            >
              <option value={5}>5 Sessions</option>
              <option value={10}>10 Sessions</option>
              <option value={15}>15 Sessions</option>
            </select>
          </label>

          {analysis && analysis.topActiveSymbolsInSession.length > 0 && !normalizedSymbol && (
            <label className="flex items-center gap-1.5 text-[11px] font-mono text-stone-400">
              <span>Order Book:</span>
              <select
                value={analysis.orderBookAnalysis.symbol}
                onChange={(e) => setCustomOrderBookSymbol(e.target.value)}
                className="bg-stone-900 border border-stone-700 rounded px-2 py-1 text-xs text-sky-300 focus:outline-none focus:border-sky-500 cursor-pointer"
              >
                {analysis.topActiveSymbolsInSession.map((s) => (
                  <option key={s.symbol} value={s.symbol}>
                    {s.symbol} ({formatRupees(s.turnover)})
                  </option>
                ))}
              </select>
            </label>
          )}

          <button
            type="button"
            onClick={() => void loadAnalysis()}
            disabled={loading}
            className="px-2.5 py-1 rounded bg-stone-900 border border-stone-700 hover:border-sky-500/60 text-stone-300 hover:text-white text-xs font-mono flex items-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin text-sky-400' : ''}`} />
            <span>Re-analyze</span>
          </button>

          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            className="px-2.5 py-1 rounded bg-stone-900 border border-stone-700 hover:border-stone-500 text-stone-300 text-xs font-mono flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {expanded ? (
              <>
                <ChevronUp className="w-3.5 h-3.5" />
                <span>Hide Desk</span>
              </>
            ) : (
              <>
                <ChevronDown className="w-3.5 h-3.5" />
                <span>Show Desk</span>
              </>
            )}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="divide-y divide-stone-800/80">
          {loading && !analysis ? (
            <div className="p-6 text-xs font-mono text-stone-400 flex items-center gap-2">
              <RefreshCw className="w-3.5 h-3.5 animate-spin text-sky-400" />
              <span>Analyzing multi-session floorsheet ledger, broker duration streaks, and order book depth...</span>
            </div>
          ) : !analysis ? (
            <div className="p-6 text-xs font-mono text-stone-400">
              Unable to generate floorsheet analysis right now. Click Re-analyze to retry.
            </div>
          ) : (
            <>
              {/* Row 1: Everyday Investor Headline & Narrative Bullets */}
              <div className="p-4 space-y-2.5">
                <p className="text-sm font-medium text-stone-100 leading-relaxed">
                  {analysis.headline}
                </p>
                <ul className="space-y-1.5 text-xs text-stone-300 leading-relaxed">
                  {analysis.narrativeBullets.map((bullet, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <ArrowRight className="w-3.5 h-3.5 text-sky-400 shrink-0 mt-0.5" />
                      <span>{bullet}</span>
                    </li>
                  ))}
                </ul>
              </div>

              {/* Row 2: Microstructure Strip + Multi-Session Daily Flow Timeline */}
              <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-stone-800/80">
                <div className="lg:col-span-6 p-4 grid grid-cols-2 sm:grid-cols-4 gap-4 font-mono tabular-nums">
                  <div>
                    <div className="text-[11px] text-stone-400">Top 5 Buy / Sell</div>
                    <div className="text-sm font-bold text-white mt-0.5">
                      <span className="text-emerald-400">
                        {analysis.microstructure.top5BuyersConcentrationPct.toFixed(1)}%
                      </span>
                      <span className="text-stone-500 mx-1">/</span>
                      <span className="text-rose-400">
                        {analysis.microstructure.top5SellersConcentrationPct.toFixed(1)}%
                      </span>
                    </div>
                    <div className="text-[11px] text-stone-400 mt-0.5">
                      Edge {analysis.microstructure.concentrationSpreadPct >= 0 ? '+' : ''}
                      {analysis.microstructure.concentrationSpreadPct.toFixed(1)}%
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] text-stone-400">Block Prints</div>
                    <div className="text-sm font-bold text-sky-300 mt-0.5">
                      {analysis.microstructure.blockTurnoverPct.toFixed(1)}% vol
                    </div>
                    <div className="text-[11px] text-stone-400 mt-0.5">
                      {analysis.microstructure.blockTradesCount.toLocaleString()} blocks
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] text-stone-400">Session VWAP</div>
                    <div className="text-sm font-bold text-stone-100 mt-0.5">
                      रू {analysis.microstructure.vwap.toFixed(1)}
                    </div>
                    <div className="text-[11px] text-stone-400 mt-0.5">
                      Avg {formatRupees(analysis.microstructure.avgTicketAmount)}
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] text-stone-400 flex items-center gap-1.5">
                      <span>Cross / Match</span>
                      <button
                        type="button"
                        onClick={() =>
                          openFloorAlertDeepDive({
                            type: 'CROSS_TRADE',
                            brokerNo: analysis.topAccumulators[0]?.brokerNo || 58,
                            counterBrokerNo:
                              analysis.topDistributors[0]?.brokerNo ||
                              analysis.topAccumulators[0]?.brokerNo ||
                              58,
                            symbol:
                              normalizedSymbol ||
                              analysis.scope.symbol ||
                              analysis.topActiveSymbolsInSession[0]?.symbol ||
                              'NEPSE',
                            quantity: analysis.microstructure.crossTradesCount * 100 || 500,
                            rate: analysis.microstructure.vwap || 500,
                            amountLakhs:
                              Math.round((analysis.microstructure.avgTicketAmount / 100_000) * 10) /
                                10 || 5
                          })
                        }
                        className="text-[10px] font-mono text-sky-300 hover:text-sky-200 underline cursor-pointer whitespace-nowrap"
                      >
                        Explain
                      </button>
                    </div>
                    <div className="text-sm font-bold text-amber-300 mt-0.5">
                      {analysis.microstructure.crossTradesCount.toLocaleString()}
                    </div>
                    <div className="text-[11px] text-stone-400 mt-0.5">
                      {analysis.microstructure.crossTurnoverPct.toFixed(1)}% of tape
                    </div>
                  </div>
                </div>

                {/* Multi-Day Institutional Flow Timeline */}
                <div className="lg:col-span-6 p-4">
                  <div className="flex items-center justify-between text-[11px] font-mono text-stone-400 mb-2">
                    <span className="flex items-center gap-1.5 text-stone-300 font-semibold">
                      <BarChart2 className="w-3.5 h-3.5 text-sky-400" />
                      <span>Multi-Session Net Accumulation / Distribution Timeline</span>
                    </span>
                    <span className="tabular-nums">{analysis.dailyTimeline.length} trading days</span>
                  </div>
                  <div className="grid grid-flow-col auto-cols-fr gap-1.5 items-end h-14">
                    {analysis.dailyTimeline.map((pt) => {
                      const heightPct = Math.max(
                        18,
                        Math.round((Math.abs(pt.netInstitutionalAmount) / maxTimelineAbs) * 100)
                      );
                      const isPos = pt.netInstitutionalAmount >= 0;
                      return (
                        <div
                          key={pt.date}
                          title={`${pt.date} · Stance: ${pt.stance} · Net: ${pt.netInstitutionalAmount >= 0 ? '+' : ''}${formatRupees(pt.netInstitutionalAmount)} · Turnover: ${formatRupees(pt.totalTurnover)}${pt.topBuyerBrokerNo ? ` · Top Buyer #${pt.topBuyerBrokerNo}` : ''}${pt.topSellerBrokerNo ? ` · Top Seller #${pt.topSellerBrokerNo}` : ''}`}
                          className="flex flex-col items-center h-full justify-end gap-1 group cursor-default"
                        >
                          <div className="w-full flex-1 bg-stone-900/80 rounded-xs flex items-end overflow-hidden">
                            <div
                              className={`w-full transition-all ${
                                pt.stance === 'BALANCED'
                                  ? 'bg-sky-500/60 group-hover:bg-sky-400'
                                  : isPos
                                  ? 'bg-emerald-500/80 group-hover:bg-emerald-400'
                                  : 'bg-rose-500/80 group-hover:bg-rose-400'
                              }`}
                              style={{ height: `${heightPct}%` }}
                            />
                          </div>
                          <span className="text-[9px] font-mono text-stone-400 tabular-nums">
                            {pt.date.slice(5)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Row 3: Accumulation vs Distribution Broker Duration Campaigns */}
              <div className="grid grid-cols-1 xl:grid-cols-2 divide-y xl:divide-y-0 xl:divide-x divide-stone-800/80">
                <div className="p-4">
                  <div className="flex items-center justify-between pb-2 border-b border-stone-800 mb-1">
                    <span className="text-xs font-semibold text-emerald-400 flex items-center gap-1.5">
                      <TrendingUp className="w-3.5 h-3.5" />
                      <span>Active Accumulation Campaigns (Duration &amp; Flow)</span>
                    </span>
                    <span className="text-[11px] font-mono text-stone-400 flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      <span>Consecutive sessions</span>
                    </span>
                  </div>
                  {analysis.topAccumulators.length === 0 ? (
                    <div className="py-4 text-xs font-mono text-stone-400">
                      {analysis.brokersMaskedIntraday
                        ? 'Broker accumulation streaks unmask after ~15:15 NPT clearing reconciliation.'
                        : 'No sustained multi-day accumulation streak detected in current filter scope.'}
                    </div>
                  ) : (
                    <div>{analysis.topAccumulators.map((item) => renderStreakRow(item, true))}</div>
                  )}
                </div>

                <div className="p-4">
                  <div className="flex items-center justify-between pb-2 border-b border-stone-800 mb-1">
                    <span className="text-xs font-semibold text-rose-400 flex items-center gap-1.5">
                      <TrendingDown className="w-3.5 h-3.5" />
                      <span>Active Distribution Campaigns (Duration &amp; Supply)</span>
                    </span>
                    <span className="text-[11px] font-mono text-stone-400 flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      <span>Consecutive sessions</span>
                    </span>
                  </div>
                  {analysis.topDistributors.length === 0 ? (
                    <div className="py-4 text-xs font-mono text-stone-400">
                      {analysis.brokersMaskedIntraday
                        ? 'Broker distribution streaks unmask after ~15:15 NPT clearing reconciliation.'
                        : 'No sustained multi-day distribution streak detected in current filter scope.'}
                    </div>
                  ) : (
                    <div>{analysis.topDistributors.map((item) => renderStreakRow(item, false))}</div>
                  )}
                </div>
              </div>

              {/* Row 4: Live / Closing Order Book Depth & Floorsheet Cross-Analysis */}
              <div className="p-4 bg-stone-900/25">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-stone-800/80 mb-3">
                  <div className="flex items-center gap-2">
                    <Layers className="w-4 h-4 text-sky-400" />
                    <span className="text-xs font-semibold text-white">
                      Order Book Depth Engine ({analysis.orderBookAnalysis.symbol})
                    </span>
                    <span className={`text-xs font-mono font-semibold ${pressureText(analysis.orderBookAnalysis.pressureLabel).color}`}>
                      · {pressureText(analysis.orderBookAnalysis.pressureLabel).text}
                    </span>
                  </div>

                  <div className="flex items-center gap-4 text-xs font-mono tabular-nums text-stone-300">
                    <span>
                      LTP: <strong className="text-white">रू {analysis.orderBookAnalysis.ltp.toFixed(1)}</strong>
                    </span>
                    {analysis.orderBookAnalysis.isLiveDepth && (
                      <>
                        <span>
                          Spread:{' '}
                          <strong className="text-amber-300">
                            रू {analysis.orderBookAnalysis.spread.toFixed(1)} ({analysis.orderBookAnalysis.spreadPct.toFixed(2)}%)
                          </strong>
                        </span>
                        <span className="flex items-center gap-1">
                          <Scale className="w-3 h-3 text-sky-400" />
                          <span>
                            Imbalance:{' '}
                            <strong
                              className={
                                analysis.orderBookAnalysis.imbalancePct >= 0
                                  ? 'text-emerald-400'
                                  : 'text-rose-400'
                              }
                            >
                              {analysis.orderBookAnalysis.imbalancePct >= 0 ? '+' : ''}
                              {analysis.orderBookAnalysis.imbalancePct.toFixed(1)}%
                            </strong>
                          </span>
                        </span>
                      </>
                    )}
                  </div>
                </div>

                {analysis.orderBookAnalysis.isLiveDepth ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs font-mono tabular-nums">
                    <div>
                      <div className="flex items-center justify-between text-[11px] text-emerald-400 font-semibold mb-1.5">
                        <span>Top 5 Resting Bids</span>
                        <span>{analysis.orderBookAnalysis.totalBuyQty.toLocaleString()} shares</span>
                      </div>
                      <div className="space-y-1">
                        {analysis.orderBookAnalysis.buys.map((b, i) => {
                          const maxQty = Math.max(
                            1,
                            ...analysis.orderBookAnalysis.buys.map((x) => x.quantity),
                            ...analysis.orderBookAnalysis.sells.map((x) => x.quantity)
                          );
                          const pct = Math.max(6, Math.round((b.quantity / maxQty) * 100));
                          return (
                            <div
                              key={`${b.price}-${i}`}
                              className="relative flex items-center justify-between px-2 py-1 rounded bg-stone-900/70 border border-stone-800/70 overflow-hidden"
                            >
                              <div
                                className="absolute inset-y-0 left-0 bg-emerald-500/15"
                                style={{ width: `${pct}%` }}
                              />
                              <span className="relative text-stone-400">{b.orders} ord</span>
                              <span className="relative text-stone-200">{b.quantity.toLocaleString()} sh</span>
                              <span className="relative font-bold text-emerald-400">रू {b.price.toFixed(1)}</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between text-[11px] text-rose-400 font-semibold mb-1.5">
                        <span>Top 5 Resting Asks</span>
                        <span>{analysis.orderBookAnalysis.totalSellQty.toLocaleString()} shares</span>
                      </div>
                      <div className="space-y-1">
                        {analysis.orderBookAnalysis.sells.map((s, i) => {
                          const maxQty = Math.max(
                            1,
                            ...analysis.orderBookAnalysis.buys.map((x) => x.quantity),
                            ...analysis.orderBookAnalysis.sells.map((x) => x.quantity)
                          );
                          const pct = Math.max(6, Math.round((s.quantity / maxQty) * 100));
                          return (
                            <div
                              key={`${s.price}-${i}`}
                              className="relative flex items-center justify-between px-2 py-1 rounded bg-stone-900/70 border border-stone-800/70 overflow-hidden"
                            >
                              <div
                                className="absolute inset-y-0 right-0 bg-rose-500/15"
                                style={{ width: `${pct}%` }}
                              />
                              <span className="relative font-bold text-rose-400">रू {s.price.toFixed(1)}</span>
                              <span className="relative text-stone-200">{s.quantity.toLocaleString()} sh</span>
                              <span className="relative text-stone-400">{s.orders} ord</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-stone-400 leading-relaxed">
                    {analysis.orderBookAnalysis.explanation}
                  </p>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
};
