import React, { useMemo } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Legend
} from 'recharts';
import { Scale, ChevronRight, Building2 } from 'lucide-react';
import { NepseStock } from '../../data/nepseData';
import { useLiveChartPulse } from '../../services/marketDataService';

interface Props {
  stock: NepseStock;
  allStocks?: NepseStock[];
  onOpenPeerScatter?: () => void;
}

interface ComparisonRow {
  entity: string;
  fullLabel: string;
  peRatio: number;
  marketCapArba: number;
  marketCapCrores: number;
}

export const PeerComparisonCard: React.FC<Props> = ({
  stock,
  allStocks,
  onOpenPeerScatter
}) => {
  const { pulsedStocks: snapshotStocks } = useLiveChartPulse(10_000);

  const { chartData, stats } = useMemo(() => {
    const universe =
      allStocks && allStocks.length > 0
        ? allStocks
        : snapshotStocks || [];

    const sectorPeers = universe.filter((s) => s.sector === stock.sector);
    const peers = sectorPeers.length > 0 ? sectorPeers : [stock];

    const getEffectivePe = (s: NepseStock) =>
      s.peRatio > 0 ? s.peRatio : s.eps > 0 ? s.ltp / s.eps : 0;

    // Sector average P/E across positive-earning peers to preserve meaningful benchmark
    const positivePePeers = peers.filter((p) => getEffectivePe(p) > 0);
    const pePool = positivePePeers.length > 0 ? positivePePeers : peers;
    const rawAvgPe = pePool.reduce((sum, p) => sum + Math.max(0, getEffectivePe(p)), 0) / pePool.length;
    const sectorAvgPe = Math.round(rawAvgPe * 10) / 10;

    // Sector average Market Cap
    const rawAvgCapCrores = peers.reduce((sum, p) => sum + p.marketCapCrores, 0) / peers.length;
    const sectorAvgCapCrores = Math.round(rawAvgCapCrores);
    const sectorAvgCapArba = Math.round((rawAvgCapCrores / 100) * 100) / 100;

    const rawStockPe = getEffectivePe(stock);
    const stockPe = rawStockPe > 0 ? Math.round(rawStockPe * 10) / 10 : 0;
    const stockCapArba = Math.round((stock.marketCapCrores / 100) * 100) / 100;

    const peSpreadPct =
      sectorAvgPe > 0 && stockPe > 0
        ? Math.round(((stockPe - sectorAvgPe) / sectorAvgPe) * 1000) / 10
        : null;

    const capSpreadPct =
      sectorAvgCapCrores > 0
        ? Math.round(((stock.marketCapCrores - sectorAvgCapCrores) / sectorAvgCapCrores) * 1000) / 10
        : 0;

    const rows: ComparisonRow[] = [
      {
        entity: stock.symbol,
        fullLabel: stock.name,
        peRatio: stockPe,
        marketCapArba: stockCapArba,
        marketCapCrores: stock.marketCapCrores
      },
      {
        entity: 'Sector Avg',
        fullLabel: `${stock.sector} Average (${peers.length} peers)`,
        peRatio: sectorAvgPe,
        marketCapArba: sectorAvgCapArba,
        marketCapCrores: sectorAvgCapCrores
      }
    ];

    return {
      chartData: rows,
      stats: {
        peerCount: peers.length,
        stockPe,
        sectorAvgPe,
        stockCapArba,
        sectorAvgCapArba,
        sectorAvgCapCrores,
        peSpreadPct,
        capSpreadPct
      }
    };
  }, [stock, allStocks, snapshotStocks]);

  return (
    <div className="bg-stone-900/60 border border-stone-800 rounded-xl p-4 space-y-3 font-mono text-xs">
      {/* Section Header */}
      <div className="flex items-center justify-between border-b border-stone-800/80 pb-2.5">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-sky-500/10 border border-sky-500/30 flex items-center justify-center text-sky-400">
            <Scale className="w-4 h-4" />
          </div>
          <div>
            <h4 className="text-sm font-bold text-white font-sans flex items-center gap-1.5">
              <span>Peer Comparison</span>
              <span className="text-[10px] font-normal text-stone-400 font-mono">
                ({stats.peerCount} Sector Peers)
              </span>
            </h4>
            <span className="text-[10px] text-stone-400 block">
              {stock.symbol} P/E Ratio & Market Cap vs. {stock.sector} Average
            </span>
          </div>
        </div>

        {onOpenPeerScatter && (
          <button
            onClick={onOpenPeerScatter}
            className="text-[11px] text-sky-400 hover:text-sky-300 flex items-center gap-0.5 transition-colors font-medium cursor-pointer"
          >
            <span>Scatter</span>
            <ChevronRight className="w-3 h-3" />
          </button>
        )}
      </div>

      {/* Recharts Small Dual-Metric Bar Chart */}
      <div className="h-48 w-full -mx-1">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={chartData} margin={{ top: 10, right: 6, left: -12, bottom: 2 }} barGap={6}>
            <CartesianGrid strokeDasharray="3 3" stroke="#292524" vertical={false} />
            <XAxis
              dataKey="entity"
              tick={{ fill: '#d6d3d1', fontSize: 11, fontFamily: 'monospace' }}
              axisLine={{ stroke: '#44403c' }}
              tickLine={false}
            />
            <YAxis
              yAxisId="pe"
              orientation="left"
              tick={{ fill: '#38bdf8', fontSize: 10, fontFamily: 'monospace' }}
              axisLine={false}
              tickLine={false}
              tickFormatter={(v) => `${v}x`}
              width={42}
            />
            <YAxis
              yAxisId="cap"
              orientation="right"
              tick={{ fill: '#10b981', fontSize: 10, fontFamily: 'monospace' }}
              axisLine={false}
              tickLine={false}
              tickFormatter={(v) => `${v}A`}
              width={44}
            />
            <Tooltip
              cursor={{ fill: 'rgba(255,255,255,0.04)' }}
              content={({ active, payload }) => {
                if (active && payload && payload.length) {
                  const row = payload[0].payload as ComparisonRow;
                  return (
                    <div className="bg-stone-950/95 border border-stone-700 px-3 py-2 rounded-lg shadow-xl text-[11px] font-mono text-stone-200 space-y-1">
                      <div className="font-bold text-white flex items-center gap-1.5">
                        <Building2 className="w-3 h-3 text-sky-400" />
                        <span>{row.fullLabel}</span>
                      </div>
                      <div className="flex items-center justify-between gap-4">
                        <span className="text-sky-400">P/E Ratio:</span>
                        <span className="font-bold text-white tabular-nums">
                          {row.peRatio > 0 ? `${row.peRatio.toFixed(1)}x` : 'N/A (Neg. EPS)'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-4">
                        <span className="text-emerald-400">Market Cap:</span>
                        <span className="font-bold text-white tabular-nums">
                          रू {row.marketCapArba.toFixed(2)} Arba ({row.marketCapCrores.toLocaleString()} Cr)
                        </span>
                      </div>
                    </div>
                  );
                }
                return null;
              }}
            />
            <Legend
              wrapperStyle={{ fontSize: '10px', fontFamily: 'monospace', paddingTop: '4px' }}
              iconType="rect"
              iconSize={8}
            />
            <Bar
              yAxisId="pe"
              dataKey="peRatio"
              name="P/E Ratio (x)"
              fill="#38bdf8"
              radius={[4, 4, 0, 0]}
              maxBarSize={36}
              isAnimationActive={false}
            />
            <Bar
              yAxisId="cap"
              dataKey="marketCapArba"
              name="Market Cap (Arba)"
              fill="#10b981"
              radius={[4, 4, 0, 0]}
              maxBarSize={36}
              isAnimationActive={false}
            />
          </BarChart>
        </ResponsiveContainer>
      </div>

      {/* Relative Variance Strips */}
      <div className="grid grid-cols-2 gap-2 pt-1 border-t border-stone-800/70">
        <div className="p-2 rounded-lg bg-stone-950/70 border border-stone-800/60">
          <span className="text-[10px] text-stone-400 uppercase block">P/E vs Sector Avg</span>
          <div className="flex items-baseline justify-between mt-0.5">
            <span className="text-sm font-bold text-sky-300 tabular-nums">
              {stats.stockPe > 0 ? `${stats.stockPe.toFixed(1)}x` : 'N/A'}
            </span>
            <span className="text-[10px] text-stone-400 tabular-nums">
              Avg {stats.sectorAvgPe.toFixed(1)}x
            </span>
          </div>
          <span
            className={`text-[10px] block mt-0.5 tabular-nums ${
              stats.peSpreadPct === null
                ? 'text-amber-400'
                : stats.peSpreadPct <= 0
                ? 'text-emerald-400'
                : 'text-amber-300'
            }`}
          >
            {stats.peSpreadPct === null
              ? 'Negative EPS multiple'
              : `${stats.peSpreadPct >= 0 ? '+' : ''}${stats.peSpreadPct}% ${stats.peSpreadPct <= 0 ? 'discount' : 'premium'}`}
          </span>
        </div>

        <div className="p-2 rounded-lg bg-stone-950/70 border border-stone-800/60">
          <span className="text-[10px] text-stone-400 uppercase block">Cap vs Sector Avg</span>
          <div className="flex items-baseline justify-between mt-0.5">
            <span className="text-sm font-bold text-emerald-400 tabular-nums">
              {stats.stockCapArba.toFixed(1)}A
            </span>
            <span className="text-[10px] text-stone-400 tabular-nums">
              Avg {stats.sectorAvgCapArba.toFixed(1)}A
            </span>
          </div>
          <span
            className={`text-[10px] block mt-0.5 tabular-nums ${
              stats.capSpreadPct >= 0 ? 'text-emerald-400' : 'text-stone-400'
            }`}
          >
            {stats.capSpreadPct >= 0 ? '+' : ''}
            {stats.capSpreadPct}% vs sector mean
          </span>
        </div>
      </div>
    </div>
  );
};
