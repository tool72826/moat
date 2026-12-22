import React, { useState, useMemo } from 'react';
import {
  Zap,
  Activity,
  Download,
  ArrowUpRight,
  ArrowDownRight,
  Search,
  Filter,
  Calculator
} from 'lucide-react';
import { NepseStock } from '../../data/nepseData';
import { useFloorsheetData, useMarketSnapshot } from '../../services/marketDataService';
import type { NepseFloorSheetTrade } from '../../data/floorsheetData';
import { buildSymbolFloorsheetFlowMap } from '../../services/institutionalSmartMoney';
import {
  computeStockRegimeModel,
  REGIME_IDS,
  REGIME_META,
  RegimeId,
  RegimeInferenceRecord
} from '../../utils/regimeMarkovModel';
import { RegimeProofModal } from './RegimeProofModal';
import {
  ResponsiveContainer,
  ComposedChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Legend
} from 'recharts';

export interface VolatilitySpike {
  symbol: string;
  name: string;
  sector: string;
  ltp: number;
  delta15m: number; // Real session high-low swing % or directional change %
  tradeVelocityMin: number; // Verified floorsheet prints count or scaled volume activity
  volumeSpikeRatio: number; // Session turnover relative to median baseline
  surgeType: 'BULLISH_SURGE' | 'BEARISH_PLUNGE' | 'MODERATE';
  volatilityScore: number; // 0 - 100
  lastSpikeTime: string;
  price15mAgo: number;
}

interface Props {
  stocks: NepseStock[];
  onSelectStock?: (stock: NepseStock) => void;
  onSelectVolatileStock?: (stock: NepseStock) => void;
}

type RegimeFilter = 'ALL' | RegimeId;
type RegimeSortKey = 'flipRisk' | 'breakout5D' | 'confidence' | 'volatility' | 'delta';

/**
 * Preserved lightweight quote-volatility helper imported by NepseTerminalView and MarketAlertsModal.
 */
export function computeStockVolatility(
  stock: NepseStock,
  _unusedSeed?: number,
  symTradeCount: number = 0
): VolatilitySpike {
  const ref = stock.previousClose > 0 ? stock.previousClose : stock.ltp || 1;
  const intradaySwingPct =
    stock.high > stock.low && ref > 0
      ? ((stock.high - stock.low) / ref) * 100
      : Math.abs(stock.changePercent);

  const delta = Number(
    (stock.changePercent || (stock.ltp >= ref ? intradaySwingPct : -intradaySwingPct)).toFixed(2)
  );
  const absMove = Math.max(Math.abs(delta), intradaySwingPct);

  let surgeType: 'BULLISH_SURGE' | 'BEARISH_PLUNGE' | 'MODERATE' = 'MODERATE';
  if (delta >= 4.0) surgeType = 'BULLISH_SURGE';
  else if (delta <= -4.0) surgeType = 'BEARISH_PLUNGE';

  const tradeVelocityMin =
    symTradeCount > 0 ? symTradeCount : Math.max(1, Math.round(stock.volume / 250));
  const turnoverCrores = stock.turnover / 10000000;
  const volumeSpikeRatio = Number(Math.max(0.2, Math.min(12.0, turnoverCrores / 2.5)).toFixed(1));
  const volatilityScore = Math.min(
    100,
    Math.round(absMove * 8.5 + Math.min(30, volumeSpikeRatio * 5))
  );

  return {
    symbol: stock.symbol,
    name: stock.name,
    sector: stock.sector,
    ltp: stock.ltp,
    delta15m: delta,
    tradeVelocityMin,
    volumeSpikeRatio,
    surgeType,
    volatilityScore,
    lastSpikeTime: stock.previousClose > 0 ? `Prev रू ${stock.previousClose.toFixed(1)}` : 'Session Close',
    price15mAgo: stock.previousClose || stock.open || stock.ltp
  };
}

export const VolatilityVoltmeter: React.FC<Props> = ({
  stocks,
  onSelectStock,
  onSelectVolatileStock
}) => {
  const { trades, brokers, brokersMaskedIntraday } = useFloorsheetData();
  const { regimeHistoryMap, history30dMap } = useMarketSnapshot();

  const [regimeFilter, setRegimeFilter] = useState<RegimeFilter>('ALL');
  const [sortBy, setSortBy] = useState<RegimeSortKey>('flipRisk');
  const [selectedSector, setSelectedSector] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [activeTab, setActiveTab] = useState<'leaderboard' | 'analytics'>('leaderboard');
  const [selectedProofRecord, setSelectedProofRecord] = useState<RegimeInferenceRecord | null>(null);

  const flowMap = useMemo(() => {
    return buildSymbolFloorsheetFlowMap(stocks, trades as NepseFloorSheetTrade[], brokers);
  }, [stocks, trades, brokers]);

  // Unified 6-State Gaussian-Bayes Hidden Markov inference across all tickers
  const regimeRecords: RegimeInferenceRecord[] = useMemo(() => {
    return stocks.map((s) => {
      const sym = s.symbol.toUpperCase();
      const series =
        regimeHistoryMap[sym] && regimeHistoryMap[sym].length > 0
          ? regimeHistoryMap[sym]
          : history30dMap[sym] || [];
      return computeStockRegimeModel(s, series, flowMap.get(sym) || null, brokersMaskedIntraday);
    });
  }, [stocks, regimeHistoryMap, history30dMap, flowMap, brokersMaskedIntraday]);

  const regimeCounts = useMemo(() => {
    const counts: Record<RegimeId, number> = {
      ACCUMULATION: 0,
      BREAKOUT: 0,
      MARKUP: 0,
      SIDEWAYS: 0,
      DISTRIBUTION: 0,
      BREAKDOWN: 0
    };
    for (const r of regimeRecords) {
      counts[r.currentRegime]++;
    }
    return counts;
  }, [regimeRecords]);

  const dominantMarketRegime: RegimeId = useMemo(() => {
    let best: RegimeId = 'SIDEWAYS';
    let bestC = -1;
    for (const r of REGIME_IDS) {
      if (regimeCounts[r] > bestC) {
        bestC = regimeCounts[r];
        best = r;
      }
    }
    return best;
  }, [regimeCounts]);

  const voltmeterIndex = useMemo(() => {
    if (regimeRecords.length === 0) return 0;
    const avgScore =
      regimeRecords.reduce((acc, r) => acc + r.volatilityScore, 0) / regimeRecords.length;
    return Number(avgScore.toFixed(1));
  }, [regimeRecords]);

  const avgWalkForwardHit = useMemo(() => {
    const valid = regimeRecords.filter((r) => r.validation.evaluatedSessions >= 5);
    if (valid.length === 0) return 0;
    const sum = valid.reduce((acc, r) => acc + r.validation.hitRate1DPct, 0);
    return Number((sum / valid.length).toFixed(1));
  }, [regimeRecords]);

  // Top true fresh breakout / highest 5D breakout hazard candidates for quick header strip
  const topBreakoutAlerts = useMemo(() => {
    return [...regimeRecords]
      .filter((r) => r.currentRegime === 'BREAKOUT' || r.breakoutHazard5DPct >= 15.0)
      .sort((a, b) => b.breakoutHazard5DPct - a.breakoutHazard5DPct)
      .slice(0, 6);
  }, [regimeRecords]);

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = regimeRecords.filter((r) => {
      const matchesSearch =
        !q ||
        r.symbol.toLowerCase().includes(q) ||
        r.name.toLowerCase().includes(q) ||
        r.sector.toLowerCase().includes(q);
      const matchesSector = selectedSector === 'ALL' || r.sector === selectedSector;
      const matchesRegime = regimeFilter === 'ALL' || r.currentRegime === regimeFilter;
      return matchesSearch && matchesSector && matchesRegime;
    });

    list.sort((a, b) => {
      if (sortBy === 'flipRisk') return b.flipRiskPct - a.flipRiskPct;
      if (sortBy === 'breakout5D') return b.breakoutHazard5DPct - a.breakoutHazard5DPct;
      if (sortBy === 'confidence') return b.confidencePct - a.confidencePct;
      if (sortBy === 'volatility') return b.volatilityScore - a.volatilityScore;
      return Math.abs(b.changePercent) - Math.abs(a.changePercent);
    });

    return list;
  }, [regimeRecords, searchQuery, selectedSector, regimeFilter, sortBy]);

  const chartData = useMemo(() => {
    return [...filteredRecords]
      .sort((a, b) => b.breakoutHazard5DPct + b.flipRiskPct - (a.breakoutHazard5DPct + a.flipRiskPct))
      .slice(0, 14)
      .map((r) => ({
        symbol: r.symbol,
        flipRisk: r.flipRiskPct,
        breakout5D: r.breakoutHazard5DPct,
        sideways5D: Number((r.forecast5D.SIDEWAYS * 100).toFixed(1)),
        hitRate: r.validation.hitRate1DPct
      }));
  }, [filteredRecords]);

  const handleExportCSV = () => {
    const headers = [
      'Symbol',
      'Company Name',
      'Sector',
      'LTP (NPR)',
      'Session Delta %',
      'Inferred Regime',
      'Posterior Confidence %',
      'Regime Duration (Days)',
      'Last 20D Breakout Age (Days)',
      'Hurst Exponent',
      'VR(5)',
      'ER(14)',
      'RVOL',
      '5D Transition Target',
      '5D Flip Risk %',
      'Walk-Forward 1D Hit Rate %',
      'Brier Score'
    ];

    const rows = filteredRecords.map((r) => [
      r.symbol,
      `"${r.name.replace(/"/g, '""')}"`,
      `"${r.sector}"`,
      r.ltp,
      r.changePercent,
      `"${REGIME_META[r.currentRegime].label}"`,
      r.confidencePct,
      r.daysInRegime,
      r.breakoutAgeSessions ?? 'None',
      r.hurstExponent,
      r.varianceRatio5,
      r.efficiencyRatio14,
      r.rvol,
      `"${REGIME_META[r.expectedExitTarget].shortLabel} (${r.expectedExitProb5D}%)"`,
      r.flipRiskPct,
      r.validation.hitRate1DPct,
      r.validation.brierScore1D
    ]);

    const csvContent =
      'data:text/csv;charset=utf-8,' +
      [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute(
      'download',
      `nepse_markov_regime_predictions_${new Date().toISOString().slice(0, 10)}.csv`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const sectorList = ['ALL', ...Array.from(new Set(stocks.map((s) => s.sector)))];

  return (
    <div className="space-y-4">
      {/* Child 1: Unified Mathematical Regime Header */}
      <div className="p-4 bg-stone-950 border border-stone-800 rounded-lg shadow-xl">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <div className="p-1.5 rounded-lg bg-amber-500/20 text-amber-400 border border-amber-500/40 shrink-0">
                <Zap className="w-5 h-5" />
              </div>
              <h2 className="text-base font-bold text-white font-sans tracking-wide">
                NEPSE 6-State Bayesian-Markov Regime &amp; Prediction Engine
              </h2>
            </div>
            <p className="text-xs text-stone-400 mt-1.5 max-w-3xl">
              Single unified Gaussian-Bayes Hidden Markov model over 75-day close/volume paths and breakout-age decay
              {' '}(<span className="font-mono text-stone-300">t₁/₂ = 2.5d</span>) across {regimeRecords.length} listed securities
              {' · '}
              <span className="font-mono text-emerald-400 tabular-nums">
                Mean 1D Walk-Forward Hit Rate: {avgWalkForwardHit}%
              </span>
            </p>
          </div>

          <div className="flex items-center gap-4 bg-stone-900/90 border border-stone-800 p-3 rounded-lg shrink-0 font-mono tabular-nums">
            <div className="text-center border-r border-stone-800 pr-4">
              <span className="text-[10px] text-stone-400 block">Market Volatility</span>
              <div className="flex items-baseline gap-1 mt-0.5 justify-center">
                <span
                  className={`text-xl font-extrabold ${
                    voltmeterIndex > 60
                      ? 'text-rose-400'
                      : voltmeterIndex > 40
                      ? 'text-amber-400'
                      : 'text-emerald-400'
                  }`}
                >
                  {voltmeterIndex}
                </span>
                <span className="text-xs text-stone-400">idx</span>
              </div>
            </div>

            <div>
              <span className="text-[10px] text-stone-400 block">Dominant Market Regime</span>
              <span
                className={`text-xs font-bold px-2 py-0.5 rounded block mt-1 whitespace-nowrap ${REGIME_META[dominantMarketRegime].badgeClass}`}
              >
                {REGIME_META[dominantMarketRegime].label}
              </span>
            </div>
          </div>
        </div>

        {/* 5-Regime Market Composition & Active Breakout Hazard Strip */}
        <div className="mt-4 pt-3 border-t border-stone-800/80 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-3 overflow-x-auto scrollbar-thin flex-1 min-w-0 font-mono tabular-nums">
            <span className="text-stone-400 shrink-0 font-sans">Cross-Section:</span>
            {REGIME_IDS.map((r) => (
              <span key={r} className="shrink-0 flex items-center gap-1 text-stone-300">
                <span className={`font-semibold ${REGIME_META[r].colorClass}`}>
                  {REGIME_META[r].shortLabel}:
                </span>
                <span className="font-bold text-white">{regimeCounts[r]}</span>
              </span>
            ))}
            {topBreakoutAlerts.length > 0 && (
              <>
                <span className="text-stone-700 shrink-0">|</span>
                <span className="text-amber-400 font-semibold shrink-0 font-sans">
                  Top 5D Breakout P:
                </span>
                {topBreakoutAlerts.slice(0, 4).map((r) => (
                  <button
                    key={r.symbol}
                    onClick={() => {
                      setSelectedProofRecord(r);
                      if (onSelectVolatileStock) {
                        const orig = stocks.find((s) => s.symbol === r.symbol);
                        if (orig) onSelectVolatileStock(orig);
                      }
                    }}
                    className="shrink-0 px-2 py-0.5 rounded bg-stone-900 hover:bg-stone-800 border border-stone-700 text-stone-200 flex items-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    <span className="font-bold text-white">{r.symbol}</span>
                    <span className="text-emerald-400">{r.breakoutHazard5DPct}%</span>
                  </button>
                ))}
              </>
            )}
          </div>

          <button
            onClick={handleExportCSV}
            className="px-3 py-1 rounded bg-stone-900 hover:bg-stone-800 text-stone-300 border border-stone-700 text-xs font-mono flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5 text-emerald-400" />
            <span>Export Proofs CSV</span>
          </button>
        </div>
      </div>

      {/* Child 2: Segmented Controls, 5-Regime Filter & Sort */}
      <div className="p-3 bg-stone-950 border border-stone-800 rounded-lg space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-stone-900 border border-stone-800 rounded-lg text-xs font-mono">
            <button
              onClick={() => setActiveTab('leaderboard')}
              className={`px-3 py-1.5 rounded transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'leaderboard'
                  ? 'bg-amber-500 text-black font-bold'
                  : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              Regime &amp; Markov Leaderboard
            </button>
            <button
              onClick={() => setActiveTab('analytics')}
              className={`px-3 py-1.5 rounded transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'analytics'
                  ? 'bg-amber-500 text-black font-bold'
                  : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              5-Day Transition Risk Chart
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
            <span className="text-stone-400">Sort:</span>
            {[
              { id: 'flipRisk', label: '5D Flip Risk' },
              { id: 'breakout5D', label: 'Breakout Prob' },
              { id: 'confidence', label: 'Posterior Conf' },
              { id: 'volatility', label: 'Vol Score' },
              { id: 'delta', label: 'Session Δ%' }
            ].map((opt) => (
              <button
                key={opt.id}
                onClick={() => setSortBy(opt.id as RegimeSortKey)}
                className={`px-2.5 py-1 rounded transition-colors whitespace-nowrap shrink-0 ${
                  sortBy === opt.id
                    ? 'bg-amber-500 text-black font-bold'
                    : 'bg-stone-900 border border-stone-800 text-stone-400 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-56">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none" />
            <input
              type="text"
              placeholder="Search ticker or sector..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-stone-900 border border-stone-700/80 rounded text-white placeholder-stone-400 focus:outline-none focus:border-amber-500 font-mono"
            />
          </div>
        </div>

        {/* 5-Regime Filter Buttons */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-stone-900">
          <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-thin pb-0.5">
            <span className="text-xs text-stone-400 shrink-0 mr-1 font-mono">Regime:</span>
            <button
              onClick={() => setRegimeFilter('ALL')}
              className={`whitespace-nowrap shrink-0 px-2.5 py-1 text-xs rounded font-mono transition-colors ${
                regimeFilter === 'ALL'
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/50 font-semibold'
                  : 'bg-stone-900 text-stone-400 hover:text-stone-200 border border-stone-800'
              }`}
            >
              All ({regimeRecords.length})
            </button>
            {REGIME_IDS.map((rid) => (
              <button
                key={rid}
                onClick={() => setRegimeFilter(rid)}
                className={`whitespace-nowrap shrink-0 px-2.5 py-1 text-xs rounded font-mono transition-colors ${
                  regimeFilter === rid
                    ? 'bg-amber-500/20 text-amber-300 border border-amber-500/50 font-semibold'
                    : 'bg-stone-900 text-stone-400 hover:text-stone-200 border border-stone-800'
                }`}
              >
                {REGIME_META[rid].shortLabel} ({regimeCounts[rid]})
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-thin pb-0.5 max-w-full">
            <span className="text-xs text-stone-400 shrink-0 mr-1 flex items-center gap-1 font-mono">
              <Filter className="w-3 h-3 text-amber-400" /> Sector:
            </span>
            {sectorList.map((sec) => (
              <button
                key={sec}
                onClick={() => setSelectedSector(sec)}
                className={`whitespace-nowrap shrink-0 px-2 py-0.5 text-[11px] rounded transition-colors ${
                  selectedSector === sec
                    ? 'bg-stone-800 text-white border border-stone-600 font-semibold'
                    : 'bg-stone-900/70 text-stone-400 hover:text-stone-200 border border-stone-800/80'
                }`}
              >
                {sec}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Child 3: Focused Mathematical Regime Leaderboard Table / Chart */}
      {activeTab === 'leaderboard' && (
        <div className="border border-stone-800 rounded-lg overflow-hidden bg-stone-950/95">
          <div className="px-4 py-2.5 bg-stone-900/60 border-b border-stone-800 flex flex-wrap items-center justify-between gap-2 text-xs text-stone-400">
            <span>
              Click any equity row to inspect full Gaussian Log-Likelihoods, substituted equations, and its dynamic 6×6 Markov Transition Matrix.
            </span>
            <span className="font-mono tabular-nums text-stone-300">
              Showing {filteredRecords.length} of {regimeRecords.length} securities
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs font-mono">
              <thead className="bg-stone-900 text-stone-400 text-[11px] tracking-wider border-b border-stone-800">
                <tr>
                  <th className="py-2.5 px-3 font-sans">Symbol &amp; Sector</th>
                  <th className="py-2.5 px-3 text-right">LTP / Session Δ</th>
                  <th className="py-2.5 px-3">Inferred Regime (Pₜ)</th>
                  <th className="py-2.5 px-3">Breakout Age &amp; Hurst</th>
                  <th className="py-2.5 px-3">5-Session Markov Forecast</th>
                  <th className="py-2.5 px-3 text-right">Walk-Fwd Hit</th>
                  <th className="py-2.5 px-3 text-center">Math Proof</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-900">
                {filteredRecords.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-stone-400 font-sans">
                      No equities matching current regime &amp; sector filters.
                    </td>
                  </tr>
                ) : (
                  filteredRecords.map((r) => {
                    const isBullish = r.changePercent >= 0;
                    const meta = REGIME_META[r.currentRegime];
                    const nextMeta = REGIME_META[r.mostLikelyNextRegime];
                    const exitMeta = REGIME_META[r.expectedExitTarget];
                    return (
                      <tr
                        key={r.symbol}
                        onClick={() => setSelectedProofRecord(r)}
                        className="hover:bg-stone-900/70 transition-colors cursor-pointer"
                      >
                        <td className="py-2.5 px-3">
                          <div className="font-mono font-bold text-white text-sm">{r.symbol}</div>
                          <div className="text-[11px] text-stone-400 font-sans truncate max-w-[190px]">
                            {r.name} · {r.sector}
                          </div>
                        </td>

                        <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap">
                          <div className="font-bold text-white text-sm">
                            रू {r.ltp.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
                          </div>
                          <div
                            className={`text-[11px] font-semibold inline-flex items-center justify-end gap-0.5 ${
                              isBullish ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {isBullish ? (
                              <ArrowUpRight className="w-3.5 h-3.5" />
                            ) : (
                              <ArrowDownRight className="w-3.5 h-3.5" />
                            )}
                            <span>
                              {isBullish ? '+' : ''}
                              {r.changePercent.toFixed(2)}%
                            </span>
                          </div>
                        </td>

                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <span className={`px-2 py-0.5 rounded text-[11px] font-semibold ${meta.badgeClass}`}>
                              {meta.label}
                            </span>
                          </div>
                          <div className="text-[11px] text-stone-400 mt-1 tabular-nums">
                            P = <span className="text-stone-200 font-semibold">{r.confidencePct.toFixed(1)}%</span>
                            {' · '}
                            In state {r.daysInRegime}d
                          </div>
                        </td>

                        <td className="py-2.5 px-3 tabular-nums whitespace-nowrap">
                          <div className="text-stone-200">
                            {r.breakoutAgeSessions === null ? (
                              <span className="text-stone-500">No 20D brk in 35d</span>
                            ) : r.breakoutAgeSessions <= 2 ? (
                              <span className="text-emerald-400 font-bold">
                                Fresh Brk τ = {r.breakoutAgeSessions}d ({r.lastBreakoutDate?.slice(5)})
                              </span>
                            ) : (
                              <span className="text-amber-300">
                                Last Brk {r.breakoutAgeSessions}d ago ({r.lastBreakoutDate?.slice(5)})
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-stone-400 mt-0.5">
                            H = {r.hurstExponent.toFixed(2)} · ER = {r.efficiencyRatio14.toFixed(2)} · RVOL {r.rvol.toFixed(1)}×
                          </div>
                        </td>

                        <td className="py-2.5 px-3 tabular-nums whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span className={`font-semibold ${nextMeta.colorClass}`}>
                              {nextMeta.shortLabel} {r.mostLikelyNextProb5D.toFixed(1)}%
                            </span>
                            <span className="text-stone-600">·</span>
                            <span className="text-stone-300">
                              Flip {r.flipRiskPct.toFixed(1)}%
                            </span>
                          </div>
                          <div className="text-[11px] text-stone-400 mt-0.5">
                            Exit → <span className={exitMeta.colorClass}>{exitMeta.shortLabel}</span> ({r.expectedExitProb5D.toFixed(1)}%)
                            {' · '}
                            Brk₅D {r.breakoutHazard5DPct.toFixed(1)}%
                          </div>
                        </td>

                        <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap">
                          <div className="font-bold text-emerald-400">
                            {r.validation.hitRate1DPct.toFixed(1)}%
                          </div>
                          <div className="text-[11px] text-stone-500">
                            BS {r.validation.brierScore1D.toFixed(2)} ({r.validation.evaluatedSessions}d)
                          </div>
                        </td>

                        <td className="py-2.5 px-3 text-center whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              onClick={() => setSelectedProofRecord(r)}
                              className="px-2.5 py-1 rounded bg-stone-900 hover:bg-amber-500 hover:text-black text-amber-300 border border-stone-700 text-[11px] font-semibold inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0"
                            >
                              <Calculator className="w-3 h-3" />
                              <span>Math Proof</span>
                            </button>
                            {onSelectStock && (
                              <button
                                onClick={() => {
                                  const orig = stocks.find((s) => s.symbol === r.symbol);
                                  if (orig) onSelectStock(orig);
                                }}
                                className="px-2 py-1 rounded bg-stone-900 hover:bg-stone-800 text-stone-300 border border-stone-800 text-[11px] transition-colors whitespace-nowrap shrink-0"
                              >
                                Chart
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Analytics View inside Child 3 */}
      {activeTab === 'analytics' && (
        <div className="p-4 bg-stone-950 border border-stone-800 rounded-lg space-y-3">
          <div className="flex flex-wrap items-center justify-between border-b border-stone-800 pb-2 gap-2">
            <h3 className="text-xs font-semibold text-white font-mono flex items-center gap-2">
              <Activity className="w-4 h-4 text-amber-400" />
              <span>5-Session Markov Regime Transition Probabilities &amp; Flip Risk (Top Candidates)</span>
            </h3>
            <span className="text-[11px] font-mono text-stone-400">
              Computed from Pₜ₊₅ = Pₜ · T(xₜ)⁵
            </span>
          </div>

          <div className="h-80 w-full pt-2">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#262626" />
                <XAxis dataKey="symbol" stroke="#a8a29e" fontSize={11} />
                <YAxis yAxisId="left" stroke="#10b981" fontSize={11} domain={[0, 100]} unit="%" />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#090b0e',
                    borderColor: '#44403c',
                    borderRadius: '0.5rem',
                    fontSize: '12px'
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <Bar yAxisId="left" dataKey="breakout5D" name="5D Breakout Prob %" fill="#10b981" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                <Bar yAxisId="left" dataKey="sideways5D" name="5D Sideways Prob %" fill="#fbbf24" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                <Line yAxisId="left" type="monotone" dataKey="flipRisk" name="5D Flip Risk %" stroke="#f43f5e" strokeWidth={2} isAnimationActive={false} />
                <Line yAxisId="left" type="monotone" dataKey="hitRate" name="Walk-Forward Hit %" stroke="#38bdf8" strokeWidth={2} isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Mathematical Proof & Dynamic 5x5 Markov Matrix Inspector */}
      <RegimeProofModal
        record={selectedProofRecord}
        onClose={() => setSelectedProofRecord(null)}
        onInspectStock={
          selectedProofRecord && onSelectStock
            ? () => {
                const orig = stocks.find((s) => s.symbol === selectedProofRecord.symbol);
                if (orig) onSelectStock(orig);
                setSelectedProofRecord(null);
              }
            : undefined
        }
      />
    </div>
  );
};
