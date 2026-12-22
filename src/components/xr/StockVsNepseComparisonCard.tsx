import React, { useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  ReferenceLine,
  CartesianGrid
} from 'recharts';
import { Scale, TrendingUp, TrendingDown, Users } from 'lucide-react';
import { NepseStock } from '../../data/nepseData';
import { HistoricalPricePoint } from '../../data/nepseHistoryData';
import { useNepseDailyBenchmark } from '../../services/marketDataService';
import { PriceAdjustmentMode } from '../../utils/priceAdjuster';

interface Props {
  stock: NepseStock;
  stockHistory: HistoricalPricePoint[];
  adjustmentMode: PriceAdjustmentMode;
  stockHigh52w: number;
  stockLow52w: number;
  allStocks?: NepseStock[];
  peerHistoryMap?: Record<string, Array<{ date: string; price: number }>>;
}

type ComparisonWindow = '1M' | '3M' | '6M' | '52W';

interface ComparisonPoint {
  date: string;
  label: string;
  stockClose: number;
  nepseClose: number;
  stockReturnPct: number;
  nepseReturnPct: number;
  alphaPct: number;
  peerAvgReturnPct: number | null;
  peerSpreadPct: number | null;
}

export const StockVsNepseComparisonCard: React.FC<Props> = ({
  stock,
  stockHistory,
  adjustmentMode,
  stockHigh52w,
  stockLow52w,
  allStocks = [],
  peerHistoryMap = {}
}) => {
  const [windowRange, setWindowRange] = useState<ComparisonWindow>('52W');
  const [comparePeers, setComparePeers] = useState<boolean>(false);
  const { series: nepseSeries, currentIndex, high52w: nepseHigh52w, low52w: nepseLow52w, isLoading } =
    useNepseDailyBenchmark(400);

  // Liquid sector peers for optional normalized % return overlay
  const sectorPeerSymbols = useMemo(() => {
    return allStocks
      .filter(
        (s) =>
          s.symbol !== stock.symbol &&
          s.sector === stock.sector &&
          (peerHistoryMap[s.symbol.toUpperCase()]?.length || 0) >= 2
      )
      .sort((a, b) => (b.turnover || 0) - (a.turnover || 0))
      .slice(0, 15)
      .map((s) => s.symbol.toUpperCase());
  }, [allStocks, stock.symbol, stock.sector, peerHistoryMap]);

  const comparison = useMemo(() => {
    if (!stockHistory || stockHistory.length < 2 || !nepseSeries || nepseSeries.length < 2) {
      return null;
    }

    const lookbackDays =
      windowRange === '1M' ? 30 : windowRange === '3M' ? 90 : windowRange === '6M' ? 180 : 365;
    const latestDate = stockHistory[stockHistory.length - 1].date;
    const latestMs = Date.parse(latestDate);
    const cutoffIso = Number.isFinite(latestMs)
      ? new Date(latestMs - lookbackDays * 86400000).toISOString().slice(0, 10)
      : '';

    const filteredStock = stockHistory.filter((pt) => (!cutoffIso || pt.date >= cutoffIso) && pt.close > 0);
    if (filteredStock.length < 2) return null;

    // Build NEPSE close lookup sorted ascending so each stock date matches exact or nearest prior NEPSE date
    const sortedNepse = [...nepseSeries].sort((a, b) => a.date.localeCompare(b.date));
    const exactNepse = new Map<string, number>();
    for (const pt of sortedNepse) {
      exactNepse.set(pt.date, pt.close);
    }

    let nCursor = 0;
    const matchedRaw: Array<{ date: string; stockClose: number; nepseClose: number }> = [];
    for (const pt of filteredStock) {
      let idxVal = exactNepse.get(pt.date);
      if (idxVal === undefined) {
        while (nCursor + 1 < sortedNepse.length && sortedNepse[nCursor + 1].date <= pt.date) {
          nCursor += 1;
        }
        if (sortedNepse[nCursor] && sortedNepse[nCursor].date <= pt.date) {
          idxVal = sortedNepse[nCursor].close;
        }
      }
      if (idxVal && idxVal > 0) {
        matchedRaw.push({ date: pt.date, stockClose: pt.close, nepseClose: idxVal });
      }
    }

    if (matchedRaw.length < 2) return null;

    const baseStock = matchedRaw[0].stockClose;
    const baseNepse = matchedRaw[0].nepseClose;
    const windowStartDate = matchedRaw[0].date;

    // Pre-align sector peers when toggled on (normalized from windowStartDate)
    const alignedPeers = comparePeers
      ? sectorPeerSymbols
          .map((sym) => {
            const rawBars = peerHistoryMap[sym] || [];
            const sortedBars = [...rawBars]
              .filter((b) => b.price > 0)
              .sort((a, b) => a.date.localeCompare(b.date));
            if (sortedBars.length < 2) return null;

            const exactMap = new Map<string, number>();
            for (const b of sortedBars) exactMap.set(b.date, b.price);

            // Baseline price at or just prior to windowStartDate (fallback to earliest point inside window)
            let basePrice = exactMap.get(windowStartDate);
            if (basePrice === undefined) {
              const prior = sortedBars.filter((b) => b.date <= windowStartDate);
              if (prior.length > 0) {
                basePrice = prior[prior.length - 1].price;
              } else {
                const inside = sortedBars.find((b) => b.date >= windowStartDate);
                basePrice = inside?.price;
              }
            }
            if (!basePrice || basePrice <= 0) return null;

            return { sym, sortedBars, exactMap, basePrice, cursor: 0 };
          })
          .filter((x): x is NonNullable<typeof x> => x !== null)
      : [];

    const points: ComparisonPoint[] = matchedRaw.map((row) => {
      const sRet = ((row.stockClose - baseStock) / baseStock) * 100;
      const nRet = ((row.nepseClose - baseNepse) / baseNepse) * 100;

      let peerAvgReturnPct: number | null = null;
      let peerSpreadPct: number | null = null;

      if (comparePeers && alignedPeers.length > 0) {
        let sumRet = 0;
        let countRet = 0;
        for (const p of alignedPeers) {
          let px = p.exactMap.get(row.date);
          if (px === undefined) {
            while (
              p.cursor + 1 < p.sortedBars.length &&
              p.sortedBars[p.cursor + 1].date <= row.date
            ) {
              p.cursor += 1;
            }
            if (p.sortedBars[p.cursor] && p.sortedBars[p.cursor].date <= row.date) {
              px = p.sortedBars[p.cursor].price;
            }
          }
          if (px && px > 0) {
            sumRet += ((px - p.basePrice) / p.basePrice) * 100;
            countRet += 1;
          }
        }
        if (countRet > 0) {
          const avg = sumRet / countRet;
          peerAvgReturnPct = Math.round(avg * 100) / 100;
          peerSpreadPct = Math.round((sRet - avg) * 100) / 100;
        }
      }

      return {
        date: row.date,
        label: row.date.slice(5),
        stockClose: row.stockClose,
        nepseClose: row.nepseClose,
        stockReturnPct: Math.round(sRet * 100) / 100,
        nepseReturnPct: Math.round(nRet * 100) / 100,
        alphaPct: Math.round((sRet - nRet) * 100) / 100,
        peerAvgReturnPct,
        peerSpreadPct
      };
    });

    const latest = points[points.length - 1];
    return {
      points,
      stockReturnPct: latest.stockReturnPct,
      nepseReturnPct: latest.nepseReturnPct,
      alphaPct: latest.alphaPct,
      peerAvgReturnPct: latest.peerAvgReturnPct,
      peerSpreadPct: latest.peerSpreadPct,
      peerCount: alignedPeers.length,
      startDate: points[0].date,
      endDate: latest.date
    };
  }, [stockHistory, nepseSeries, windowRange, comparePeers, sectorPeerSymbols, peerHistoryMap]);

  // 52-week percentile position comparison
  const stock52wPos = useMemo(() => {
    const span = stockHigh52w - stockLow52w;
    if (span <= 0) return 50;
    return Math.max(0, Math.min(100, ((stock.ltp - stockLow52w) / span) * 100));
  }, [stock.ltp, stockHigh52w, stockLow52w]);

  const nepse52wPos = useMemo(() => {
    const span = nepseHigh52w - nepseLow52w;
    if (span <= 0 || currentIndex <= 0) return 50;
    return Math.max(0, Math.min(100, ((currentIndex - nepseLow52w) / span) * 100));
  }, [currentIndex, nepseHigh52w, nepseLow52w]);

  const modeLabel =
    adjustmentMode === 'adjusted'
      ? 'Bonus+Rights Adj'
      : adjustmentMode === 'total_return'
      ? 'Total Return (+Cash)'
      : 'Unadjusted Raw';

  return (
    <div className="bg-stone-900/60 border border-stone-800 rounded-xl p-3.5 space-y-3 font-mono text-xs">
      {/* Header & Window Selector */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-800/80 pb-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-stone-200 font-bold font-sans text-sm">
            <Scale className="w-4 h-4 text-sky-400 shrink-0" />
            <span>
              {stock.symbol} vs. NEPSE{comparePeers ? ` & ${stock.sector} Peers` : ' Benchmark'}
            </span>
          </div>
          <span className="text-[10px] text-stone-400 block">
            Normalized % return ({modeLabel}) vs NEPSE Index{comparePeers ? ` & ${comparison?.peerCount || sectorPeerSymbols.length} sector peers` : ''}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setComparePeers((prev) => !prev)}
            disabled={sectorPeerSymbols.length === 0}
            aria-pressed={comparePeers}
            title={
              sectorPeerSymbols.length === 0
                ? 'No peer price history available for this sector'
                : `Overlay ${stock.sector} sector average normalized % return`
            }
            className={`px-2 py-1 rounded-lg border text-[10px] font-mono flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
              comparePeers
                ? 'bg-violet-500/20 border-violet-400/50 text-violet-200 font-bold'
                : 'bg-stone-950 border-stone-800 text-stone-300 hover:border-stone-600'
            }`}
          >
            <Users className="w-3 h-3 text-violet-400 shrink-0" />
            <span>Compare with Industry Peers</span>
          </button>

          <div className="flex items-center gap-1 p-0.5 bg-stone-950 border border-stone-800 rounded-lg text-[10px] shrink-0">
            {(['1M', '3M', '6M', '52W'] as ComparisonWindow[]).map((w) => (
              <button
                key={w}
                type="button"
                onClick={() => setWindowRange(w)}
                className={`px-2 py-1 rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  windowRange === w
                    ? 'bg-sky-500 text-black font-bold'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                {w}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Comparative Summary Strip */}
      {comparison ? (
        <>
          <div
            className={`grid gap-2 tabular-nums ${
              comparePeers && comparison.peerAvgReturnPct !== null
                ? 'grid-cols-2 sm:grid-cols-4'
                : 'grid-cols-3'
            }`}
          >
            <div className="p-2 rounded-lg bg-stone-950/70 border border-stone-800/80">
              <span className="text-[10px] text-stone-500 uppercase block">{stock.symbol} ({windowRange})</span>
              <span
                className={`text-sm font-bold flex items-center gap-1 ${
                  comparison.stockReturnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {comparison.stockReturnPct >= 0 ? (
                  <TrendingUp className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <TrendingDown className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>
                  {comparison.stockReturnPct >= 0 ? '+' : ''}
                  {comparison.stockReturnPct.toFixed(2)}%
                </span>
              </span>
            </div>

            <div className="p-2 rounded-lg bg-stone-950/70 border border-stone-800/80">
              <span className="text-[10px] text-stone-500 uppercase block">NEPSE Index ({windowRange})</span>
              <span
                className={`text-sm font-bold ${
                  comparison.nepseReturnPct >= 0 ? 'text-amber-300' : 'text-rose-300'
                }`}
              >
                {comparison.nepseReturnPct >= 0 ? '+' : ''}
                {comparison.nepseReturnPct.toFixed(2)}%
              </span>
            </div>

            {comparePeers && comparison.peerAvgReturnPct !== null && (
              <div className="p-2 rounded-lg bg-stone-950/70 border border-violet-500/35">
                <span className="text-[10px] text-violet-300 uppercase block truncate">
                  Sector Peers ({comparison.peerCount})
                </span>
                <span
                  className={`text-sm font-bold ${
                    comparison.peerAvgReturnPct >= 0 ? 'text-violet-300' : 'text-rose-300'
                  }`}
                >
                  {comparison.peerAvgReturnPct >= 0 ? '+' : ''}
                  {comparison.peerAvgReturnPct.toFixed(2)}%
                </span>
              </div>
            )}

            <div className="p-2 rounded-lg bg-stone-950/70 border border-stone-800/80">
              <span className="text-[10px] text-stone-500 uppercase block">
                {comparePeers && comparison.peerSpreadPct !== null ? 'vs. Peers Spread' : 'Relative Alpha'}
              </span>
              {comparePeers && comparison.peerSpreadPct !== null ? (
                <span
                  className={`text-sm font-bold ${
                    comparison.peerSpreadPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {comparison.peerSpreadPct >= 0 ? '+' : ''}
                  {comparison.peerSpreadPct.toFixed(2)}%
                </span>
              ) : (
                <span
                  className={`text-sm font-bold ${
                    comparison.alphaPct >= 0 ? 'text-sky-400' : 'text-rose-400'
                  }`}
                >
                  {comparison.alphaPct >= 0 ? '+' : ''}
                  {comparison.alphaPct.toFixed(2)}%
                </span>
              )}
            </div>
          </div>

          {comparePeers && comparison.peerAvgReturnPct === null && (
            <div className="text-[10px] text-stone-400 px-1">
              Peer history not synced for {stock.sector} over this window; showing NEPSE Index overlay only.
            </div>
          )}

          {/* Normalized Comparison Sparkline Chart */}
          <div className="h-36 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={comparison.points} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#262626" vertical={false} />
                <XAxis dataKey="label" stroke="#78716c" fontSize={9} minTickGap={24} tickLine={false} />
                <YAxis
                  stroke="#78716c"
                  fontSize={9}
                  tickFormatter={(v) => `${v > 0 ? '+' : ''}${v}%`}
                  tickLine={false}
                />
                <ReferenceLine y={0} stroke="#57534e" strokeDasharray="2 2" />
                <Tooltip
                  content={({ active, payload }) => {
                    if (!active || !payload || !payload.length) return null;
                    const pt = payload[0].payload as ComparisonPoint;
                    return (
                      <div className="bg-stone-950/95 border border-stone-800 px-2.5 py-2 rounded-lg shadow-xl text-[11px] font-mono space-y-1 pointer-events-none tabular-nums">
                        <div className="text-stone-400 text-[10px]">{pt.date}</div>
                        <div className="flex items-center justify-between gap-4">
                          <span className="text-sky-400">{stock.symbol} (रू {pt.stockClose.toFixed(1)})</span>
                          <span className={pt.stockReturnPct >= 0 ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                            {pt.stockReturnPct >= 0 ? '+' : ''}{pt.stockReturnPct.toFixed(2)}%
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-4">
                          <span className="text-amber-300">NEPSE ({pt.nepseClose.toFixed(1)})</span>
                          <span className="text-amber-200 font-bold">
                            {pt.nepseReturnPct >= 0 ? '+' : ''}{pt.nepseReturnPct.toFixed(2)}%
                          </span>
                        </div>
                        {comparePeers && pt.peerAvgReturnPct !== null && (
                          <div className="flex items-center justify-between gap-4">
                            <span className="text-violet-300">{stock.sector} Peers Avg</span>
                            <span className="text-violet-200 font-bold">
                              {pt.peerAvgReturnPct >= 0 ? '+' : ''}{pt.peerAvgReturnPct.toFixed(2)}%
                            </span>
                          </div>
                        )}
                        <div className="pt-1 border-t border-stone-800 flex items-center justify-between gap-4">
                          <span className="text-stone-400">Alpha Spread</span>
                          <span className={pt.alphaPct >= 0 ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                            {pt.alphaPct >= 0 ? '+' : ''}{pt.alphaPct.toFixed(2)}%
                          </span>
                        </div>
                      </div>
                    );
                  }}
                />
                <Line
                  type="monotone"
                  dataKey="stockReturnPct"
                  name={stock.symbol}
                  stroke="#38bdf8"
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="nepseReturnPct"
                  name="NEPSE Index"
                  stroke="#f59e0b"
                  strokeWidth={1.6}
                  strokeDasharray="4 3"
                  dot={false}
                  isAnimationActive={false}
                />
                {comparePeers && (
                  <Line
                    type="monotone"
                    dataKey="peerAvgReturnPct"
                    name={`${stock.sector} Peers Avg`}
                    stroke="#a78bfa"
                    strokeWidth={1.75}
                    strokeDasharray="3 3"
                    dot={false}
                    connectNulls
                    isAnimationActive={false}
                  />
                )}
              </LineChart>
            </ResponsiveContainer>
          </div>
        </>
      ) : (
        <div className="p-4 rounded-lg bg-stone-950/60 border border-stone-800/80 text-center text-[11px] text-stone-400">
          {isLoading
            ? 'Loading daily NEPSE Index benchmark history...'
            : `Insufficient matched historical sessions in ${windowRange} window for ${stock.symbol}.`}
        </div>
      )}

      {/* Dual 52-Week Range Position Comparison */}
      <div className="pt-2 border-t border-stone-800/70 space-y-2 tabular-nums">
        <div className="flex items-center justify-between text-[10px] text-stone-400">
          <span>52-Week Range Position vs. NEPSE Index</span>
          <span>
            {stock52wPos >= nepse52wPos
              ? `+${(stock52wPos - nepse52wPos).toFixed(0)} pts stronger range pos`
              : `${(stock52wPos - nepse52wPos).toFixed(0)} pts below index range`}
          </span>
        </div>

        <div className="space-y-1.5 text-[10px]">
          <div className="flex items-center gap-2">
            <span className="w-16 text-sky-400 font-bold shrink-0">{stock.symbol}</span>
            <span className="text-stone-500 w-14 text-right shrink-0">रू {stockLow52w.toFixed(0)}</span>
            <div className="flex-1 h-1.5 bg-stone-800 rounded-full overflow-hidden">
              <div
                className="h-full bg-sky-400 rounded-full"
                style={{ width: `${Math.max(4, Math.min(98, stock52wPos))}%` }}
              />
            </div>
            <span className="text-stone-500 w-14 shrink-0">रू {stockHigh52w.toFixed(0)}</span>
            <span className="text-stone-200 font-bold w-9 text-right shrink-0">{stock52wPos.toFixed(0)}%</span>
          </div>

          {currentIndex > 0 && nepseHigh52w > nepseLow52w && (
            <div className="flex items-center gap-2">
              <span className="w-16 text-amber-300 font-bold shrink-0">NEPSE</span>
              <span className="text-stone-500 w-14 text-right shrink-0">{nepseLow52w.toFixed(0)}</span>
              <div className="flex-1 h-1.5 bg-stone-800 rounded-full overflow-hidden">
                <div
                  className="h-full bg-amber-400 rounded-full"
                  style={{ width: `${Math.max(4, Math.min(98, nepse52wPos))}%` }}
                />
              </div>
              <span className="text-stone-500 w-14 shrink-0">{nepseHigh52w.toFixed(0)}</span>
              <span className="text-stone-200 font-bold w-9 text-right shrink-0">{nepse52wPos.toFixed(0)}%</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
