import React, { useMemo, useState } from 'react';
import {
  ArrowUpDown,
  CandlestickChart,
  ArrowUpRight,
  AlertTriangle,
  Layers,
  Activity
} from 'lucide-react';
import type { FactorRiskDecompositionPayload } from '../../types/intelligenceCore';
import { formatNprCompact } from '../../services/intelligenceCoreService';

interface Props {
  risk: FactorRiskDecompositionPayload | null;
  isLoading: boolean;
  error: string | null;
  onRefreshRisk: () => void;
  onInspectTicker: (symbol: string) => void;
  onOpenChart: (symbol: string) => void;
}

type SortKey =
  | 'weightPct'
  | 'marketValueNpr'
  | 'mctrPct'
  | 'componentRiskPct'
  | 'daysToLiquidate'
  | 'betaToNepse'
  | 'annualVolPct';

export const RiskFactorMatrixPanel: React.FC<Props> = ({
  risk,
  isLoading,
  error,
  onRefreshRisk,
  onInspectTicker,
  onOpenChart
}) => {
  const [sortKey, setSortKey] = useState<SortKey>('componentRiskPct');
  const [sortAsc, setSortAsc] = useState(false);
  const [symbolSearch, setSymbolSearch] = useState('');

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortAsc((prev) => !prev);
    } else {
      setSortKey(key);
      setSortAsc(false);
    }
  };

  const sortedPositions = useMemo(() => {
    if (!risk) return [];
    const q = symbolSearch.trim().toLowerCase();
    const filtered = q
      ? risk.positionRisks.filter(
          (p) =>
            p.symbol.toLowerCase().includes(q) ||
            p.name.toLowerCase().includes(q) ||
            p.sector.toLowerCase().includes(q)
        )
      : risk.positionRisks;

    return [...filtered].sort((a, b) => {
      const diff = Number(a[sortKey]) - Number(b[sortKey]);
      return sortAsc ? diff : -diff;
    });
  }, [risk, sortKey, sortAsc, symbolSearch]);

  if (error) {
    return (
      <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-6 space-y-3">
        <div className="text-sm font-semibold text-rose-400">Portfolio Factor Risk Calculation Error</div>
        <p className="text-xs font-mono text-stone-400">{error}</p>
        <button
          type="button"
          onClick={onRefreshRisk}
          className="px-3 py-1.5 rounded bg-sky-500 hover:bg-sky-400 text-black text-xs font-mono font-semibold cursor-pointer"
        >
          Retry Calculation
        </button>
      </div>
    );
  }

  if (!risk && isLoading) {
    return (
      <div className="bg-stone-900/60 border border-stone-800 rounded-lg p-8 text-center font-mono text-xs text-stone-400">
        Checking portfolio concentration, sector risk drivers, and how easily each holding can be sold on NEPSE...
      </div>
    );
  }

  if (!risk) {
    return (
      <div className="bg-stone-900/60 border border-stone-800 rounded-lg p-8 text-center font-mono text-xs text-stone-400">
        Select or add at least one NEPSE holding in the Portfolio Bar above to decompose factor and tail risk.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* 5-KPI Executive Risk Header */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-3.5">
          <div className="text-[11px] font-mono text-stone-400">Total Portfolio NAV</div>
          <div className="mt-1 text-lg font-mono font-semibold text-white tabular-nums">
            {formatNprCompact(risk.totalPortfolioValueNpr)}
          </div>
          <div className="mt-0.5 text-[11px] font-mono text-stone-500 tabular-nums">
            Cash {risk.cashWeightPct.toFixed(1)}% · Effective N {risk.effectiveHoldingsCount.toFixed(1)}
          </div>
        </div>

        <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-3.5">
          <div className="text-[11px] font-mono text-stone-400">Annualized Volatility &amp; Beta</div>
          <div className="mt-1 text-lg font-mono font-semibold text-amber-300 tabular-nums">
            {risk.totalAnnualVolPct.toFixed(1)}% · β {risk.portfolioBetaToNepse.toFixed(2)}
          </div>
          <div className="mt-0.5 text-[11px] font-mono text-stone-500 tabular-nums">
            Diversification ratio {risk.diversificationRatio.toFixed(2)}x
          </div>
        </div>

        <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-3.5">
          <div className="text-[11px] font-mono text-stone-400">Daily 95% Parametric VaR</div>
          <div className="mt-1 text-lg font-mono font-semibold text-rose-400 tabular-nums">
            -{risk.var95DailyPct.toFixed(2)}%
          </div>
          <div className="mt-0.5 text-[11px] font-mono text-stone-400 tabular-nums">
            {formatNprCompact(-risk.var95DailyNpr)} / session
          </div>
        </div>

        <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-3.5">
          <div className="text-[11px] font-mono text-stone-400">Daily 99% Expected Shortfall</div>
          <div className="mt-1 text-lg font-mono font-semibold text-rose-400 tabular-nums">
            -{risk.cvar99DailyPct.toFixed(2)}%
          </div>
          <div className="mt-0.5 text-[11px] font-mono text-stone-400 tabular-nums">
            {formatNprCompact(-risk.cvar99DailyNpr)} tail CVaR
          </div>
        </div>

        <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-3.5">
          <div className="text-[11px] font-mono text-stone-400">90% Liquidation Horizon</div>
          <div
            className={`mt-1 text-lg font-mono font-semibold tabular-nums ${
              risk.daysToLiquidate90Pct <= 2
                ? 'text-emerald-400'
                : risk.daysToLiquidate90Pct <= 6
                ? 'text-amber-300'
                : 'text-rose-400'
            }`}
          >
            {risk.daysToLiquidate90Pct.toFixed(2)} Days
          </div>
          <div className="mt-0.5 text-[11px] font-mono text-stone-500 tabular-nums">
            At 25% of 20D-ADTV cap
          </div>
        </div>
      </div>

      {/* Factor Attribution & Sector Allocation Row */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        {/* 6-Factor + Idiosyncratic Risk Decomposition */}
        <div className="xl:col-span-2 bg-stone-900/70 border border-stone-800 rounded-lg p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-stone-800">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-sky-400" />
              <h3 className="text-sm font-semibold text-white">
                What Drives Your Portfolio&apos;s Risk
              </h3>
            </div>
            <span className="text-[11px] font-mono text-stone-400">
              Recent &amp; Stress-Weighted Market Drivers · {risk.asOfDate}
            </span>
          </div>

          <div className="space-y-2.5">
            {risk.factorExposures.map((f) => {
              const barWidth = Math.max(2, Math.min(100, f.riskContributionPct));
              const isIdio = f.factorId === 'IDIOSYNCRATIC';
              return (
                <div key={f.factorId} className="space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-medium text-stone-100">{f.label}</span>
                      <span className="text-[11px] font-mono text-stone-500">
                        Loading {f.portfolioLoading >= 0 ? '+' : ''}
                        {f.portfolioLoading.toFixed(2)}
                      </span>
                    </div>
                    <div className="font-mono tabular-nums text-xs flex items-center gap-3">
                      <span className="text-stone-400">{formatNprCompact(f.varianceShareNpr)}</span>
                      <span className={isIdio ? 'text-amber-300 font-semibold' : 'text-sky-300 font-semibold'}>
                        {f.riskContributionPct.toFixed(1)}%
                      </span>
                    </div>
                  </div>
                  <div className="w-full h-1.5 bg-stone-950 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${isIdio ? 'bg-amber-400/80' : 'bg-sky-500/85'}`}
                      style={{ width: `${barWidth}%` }}
                    />
                  </div>
                  <div className="text-[11px] text-stone-400">{f.interpretation}</div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Sector Exposure & Risk Share */}
        <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-4 space-y-3">
          <div className="flex items-center justify-between pb-2.5 border-b border-stone-800">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-white">Sector Concentration</h3>
            </div>
            <span className="text-[11px] font-mono text-stone-400">Wt% vs Risk%</span>
          </div>

          <div className="space-y-2.5 max-h-[340px] overflow-y-auto pr-1">
            {risk.sectorAllocations.map((sec) => (
              <div key={sec.sector} className="py-1.5 border-b border-stone-800/60 last:border-b-0 space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-stone-100 truncate pr-2">{sec.sector}</span>
                  <span className="font-mono tabular-nums text-stone-300 shrink-0">
                    {sec.weightPct.toFixed(1)}% wt · <span className="text-amber-300">{sec.riskSharePct.toFixed(1)}% risk</span>
                  </span>
                </div>
                <div className="flex items-center justify-between text-[11px] font-mono text-stone-500 tabular-nums">
                  <span>{formatNprCompact(sec.marketValueNpr)}</span>
                  <span>Avg β {sec.avgBeta.toFixed(2)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Position-Level MCTR & Liquidity Matrix Table */}
      <div className="bg-stone-900/70 border border-stone-800 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-stone-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-white">
              Each Stock&apos;s Risk Share &amp; Exit Liquidity
            </h3>
            <p className="text-xs text-stone-400">
              Shows which stocks add the most price swing risk compared to their size and how many trading days it takes to exit smoothly
            </p>
          </div>
          <input
            type="text"
            value={symbolSearch}
            onChange={(e) => setSymbolSearch(e.target.value)}
            placeholder="Filter position or sector..."
            className="bg-stone-950 border border-stone-800 focus:border-sky-500 rounded-md px-3 py-1.5 text-xs font-mono text-white placeholder-stone-500 outline-none w-52"
          />
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-stone-800 text-[11px] font-mono text-stone-400 bg-stone-950/60">
                <th className="py-2.5 px-4 font-medium">Security</th>
                <th className="py-2.5 px-3 font-medium text-right">Shares · LTP</th>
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
                    <span>Weight</span>
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 font-medium text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('betaToNepse')}
                    className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                  >
                    <span>Beta</span>
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 font-medium text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('annualVolPct')}
                    className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                  >
                    <span>Vol</span>
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 font-medium text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('mctrPct')}
                    className="inline-flex items-center gap-1 hover:text-white cursor-pointer"
                  >
                    <span>MCTR</span>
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
                    <span>Exit Days</span>
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-4 font-medium text-right">Inspect</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-800/70 text-xs">
              {sortedPositions.map((pos) => (
                <tr key={pos.symbol} className="hover:bg-stone-800/35 transition-colors">
                  <td className="py-2.5 px-4">
                    <div className="font-mono font-semibold text-white flex items-center gap-2">
                      <span>{pos.symbol}</span>
                      <span className="text-[10px] font-normal text-sky-300">{pos.regimeId}</span>
                    </div>
                    <div className="text-[11px] text-stone-400 truncate max-w-[190px]">
                      {pos.sector}
                    </div>
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-stone-300">
                    {pos.shares.toLocaleString()} · {pos.ltp.toFixed(1)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-stone-100">
                    {formatNprCompact(pos.marketValueNpr)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-stone-200">
                    {pos.weightPct.toFixed(1)}%
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-stone-300">
                    {pos.betaToNepse.toFixed(2)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-300">
                    {pos.annualVolPct.toFixed(1)}%
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-stone-200">
                    {pos.mctrPct.toFixed(1)}%
                  </td>
                  <td
                    className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${
                      pos.componentRiskPct > pos.weightPct * 1.25
                        ? 'text-rose-400'
                        : 'text-sky-300'
                    }`}
                  >
                    {pos.componentRiskPct.toFixed(1)}%
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                    <span
                      className={
                        pos.liquidityFlag === 'ILLIQUID'
                          ? 'text-rose-400 font-semibold'
                          : pos.liquidityFlag === 'TIGHT'
                          ? 'text-amber-300'
                          : 'text-emerald-400'
                      }
                    >
                      {pos.daysToLiquidate.toFixed(2)}d · {pos.liquidityFlag}
                    </span>
                  </td>
                  <td className="py-2.5 px-4 text-right">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onInspectTicker(pos.symbol)}
                        title={`Inspect ${pos.symbol}`}
                        className="p-1 rounded bg-stone-800 hover:bg-stone-700 text-stone-200 cursor-pointer"
                      >
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenChart(pos.symbol)}
                        title={`Open ${pos.symbol} Chart`}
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

      {/* Hidden Cross-Sector Correlation Clusters */}
      {risk.hiddenCorrelations.length > 0 && (
        <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-4 space-y-3">
          <div className="flex items-center gap-2 pb-2 border-b border-stone-800">
            <AlertTriangle className="w-4 h-4 text-amber-400" />
            <h3 className="text-sm font-semibold text-white">
              Stocks in Different Sectors That Tend to Move Together (|ρ| ≥ 0.60)
            </h3>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {risk.hiddenCorrelations.map((pair) => (
              <div
                key={`${pair.symbolA}-${pair.symbolB}`}
                className="bg-stone-950/70 border border-stone-800/80 rounded-md p-3 space-y-1 text-xs"
              >
                <div className="flex items-center justify-between font-mono">
                  <span className="font-semibold text-white">
                    {pair.symbolA} ({pair.sectorA}) ↔ {pair.symbolB} ({pair.sectorB})
                  </span>
                  <span className="text-amber-300 font-semibold tabular-nums">
                    ρ = {pair.correlation.toFixed(2)} · {pair.combinedWeightPct.toFixed(1)}% wt
                  </span>
                </div>
                <p className="text-[11px] text-stone-400">{pair.warningNote}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
