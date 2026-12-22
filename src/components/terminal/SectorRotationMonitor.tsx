import React, { useState, useMemo } from 'react';
import {
  RotateCw,
  Search,
  Activity,
  Download,
  X
} from 'lucide-react';
import { useEscapeToClose } from '../../hooks/useOverlayDismiss';
import { NepseStock, NEPSE_SECTORS, SubIndexItem } from '../../data/nepseData';
import {
  useMarketSnapshot,
  useFloorsheetData,
  useSubIndices,
  useLiveChartPulse
} from '../../services/marketDataService';
import type { NepseFloorSheetTrade } from '../../data/floorsheetData';
import {
  ResponsiveContainer,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  ScatterChart,
  Scatter,
  ZAxis,
  Cell
} from 'recharts';

export type RotationPhase = 'ACCUMULATION_LEAD' | 'WEAKENING_OUTFLOW' | 'LAGGING_CAPITAL' | 'RECOVERY_EMERGENCE';

export interface SectorRotationData {
  sector: string;
  color: string;
  stockCount: number;
  marketCapCrores: number;
  totalTurnoverArba: number;
  turnoverSharePercent: number;
  turnoverShareDelta: number;
  return30D: number;
  return7D: number;
  velocity7D: number;
  momentumScore: number;
  phase: RotationPhase;
  leaderStock: { symbol: string; changePercent: number };
  laggerStock: { symbol: string; changePercent: number };
  netBrokerFlowLakhs: number;
  subIndexPoints?: number;
  subIndexChangePercent?: number;
}

interface Props {
  stocks: NepseStock[];
  onSelectSector?: (sector: string) => void;
  onSelectStock?: (stock: NepseStock) => void;
}

function matchSubIndexForSector(sector: string, subIndices: SubIndexItem[]): SubIndexItem | undefined {
  const norm = (str: string) => str.toLowerCase().replace(/[^a-z]/g, '');
  const sKey = norm(sector);
  return subIndices.find((sub) => {
    if (sub.sectorKey === sector) return true;
    const subKey = norm(sub.name);
    if (subKey === sKey) return true;
    if (sKey === 'commercialbanks' && (subKey.includes('banking') || subKey === 'commercialbank')) return true;
    if (sKey.includes('manufacturing') && subKey.includes('manufacturing')) return true;
    if (sKey.includes('hotels') && subKey.includes('hotel')) return true;
    if (sKey.includes('hydropower') && subKey.includes('hydro')) return true;
    if (sKey.includes('nonlife') && subKey.includes('nonlife')) return true;
    if (sKey.includes('lifeinsurance') && subKey === 'lifeinsurance') return true;
    if (sKey.includes('developmentbanks') && subKey.includes('developmentbank')) return true;
    return subKey.includes(sKey) || sKey.includes(subKey);
  });
}

export function computeSectorRotationData(
  stocks: NepseStock[],
  timeframeDays: number = 30,
  history30dMap: Record<string, Array<{ date: string; price: number }>> = {},
  trades: NepseFloorSheetTrade[] = [],
  subIndices: SubIndexItem[] = []
): SectorRotationData[] {
  const sectorSet = new Set<string>(stocks.map((s) => s.sector));
  const sectors = Array.from(sectorSet).filter(Boolean);
  const totalMarketTurnover = stocks.reduce((acc, s) => acc + s.turnover, 0) || 1;

  // Compute institutional net turnover per symbol from real floorsheet prints
  const institutionalBrokers = new Set([58, 45, 34, 49, 57, 28, 17, 38, 42, 44]);
  const symbolNetFlowMap = new Map<string, number>();
  for (const t of trades) {
    const buyInst = institutionalBrokers.has(t.buyerBroker) ? t.amount : 0;
    const sellInst = institutionalBrokers.has(t.sellerBroker) ? t.amount : 0;
    if (buyInst !== 0 || sellInst !== 0) {
      symbolNetFlowMap.set(t.symbol, (symbolNetFlowMap.get(t.symbol) || 0) + (buyInst - sellInst));
    }
  }

  const rawSectors = sectors.map((sec) => {
    const secStocks = stocks.filter((s) => s.sector === sec);
    const count = secStocks.length || 1;
    const marketCapCrores = secStocks.reduce((acc, s) => acc + s.marketCapCrores, 0);
    const sectorTurnover = secStocks.reduce((acc, s) => acc + s.turnover, 0);
    const totalTurnoverArba = Number((sectorTurnover / 100000000).toFixed(2));
    const turnoverSharePercent = Number(((sectorTurnover / totalMarketTurnover) * 100).toFixed(1));

    // Real 30D and 7D returns averaged across stocks with real history series
    let sumRet30 = 0;
    let sumRet7 = 0;
    let histCount = 0;
    let instFlowSum = 0;

    for (const s of secStocks) {
      instFlowSum += symbolNetFlowMap.get(s.symbol) || 0;
      const pts = history30dMap[s.symbol];
      if (pts && pts.length >= 2) {
        const last = pts[pts.length - 1].price;
        const firstIdx = Math.max(0, pts.length - 1 - Math.min(timeframeDays, pts.length - 1));
        const first = pts[firstIdx].price;
        const idx7 = Math.max(0, pts.length - 1 - Math.min(7, pts.length - 1));
        const base7 = pts[idx7].price;
        if (first > 0 && base7 > 0 && last > 0) {
          sumRet30 += ((last - first) / first) * 100;
          sumRet7 += ((last - base7) / base7) * 100;
          histCount++;
        }
      }
    }

    const avgDailyChange = secStocks.reduce((acc, s) => acc + s.changePercent, 0) / count;
    const return30D = histCount > 0 ? Number((sumRet30 / histCount).toFixed(1)) : Number(avgDailyChange.toFixed(1));
    const return7D = histCount > 0 ? Number((sumRet7 / histCount).toFixed(1)) : Number(avgDailyChange.toFixed(1));
    const velocity7D = Number((return7D - return30D / 4).toFixed(1));
    const turnoverShareDelta = Number(avgDailyChange.toFixed(1));

    const sortedStocks = [...secStocks].sort((a, b) => b.changePercent - a.changePercent);
    const leaderStock = sortedStocks[0]
      ? { symbol: sortedStocks[0].symbol, changePercent: sortedStocks[0].changePercent }
      : { symbol: 'N/A', changePercent: 0 };
    const laggerStock = sortedStocks[sortedStocks.length - 1]
      ? { symbol: sortedStocks[sortedStocks.length - 1].symbol, changePercent: sortedStocks[sortedStocks.length - 1].changePercent }
      : { symbol: 'N/A', changePercent: 0 };

    const netBrokerFlowLakhs = Math.round(instFlowSum / 100000);
    const momentumScore = Math.min(100, Math.max(-100, Math.round(return30D * 3 + velocity7D * 6 + avgDailyChange * 4)));

    let phase: RotationPhase = 'ACCUMULATION_LEAD';
    if (return30D >= 0 && velocity7D >= 0) phase = 'ACCUMULATION_LEAD';
    else if (return30D >= 0 && velocity7D < 0) phase = 'WEAKENING_OUTFLOW';
    else if (return30D < 0 && velocity7D < 0) phase = 'LAGGING_CAPITAL';
    else phase = 'RECOVERY_EMERGENCE';

    const meta = NEPSE_SECTORS[sec] || { color: '#38bdf8' };
    const matchedSubIdx = matchSubIndexForSector(sec, subIndices);

    return {
      sector: sec,
      color: meta.color,
      stockCount: count,
      marketCapCrores,
      totalTurnoverArba,
      turnoverSharePercent,
      turnoverShareDelta,
      return30D,
      return7D,
      velocity7D,
      momentumScore,
      phase,
      leaderStock,
      laggerStock,
      netBrokerFlowLakhs,
      subIndexPoints: matchedSubIdx?.currentValue,
      subIndexChangePercent: matchedSubIdx?.perChange
    };
  });

  return rawSectors.sort((a, b) => b.momentumScore - a.momentumScore);
}

export const SectorRotationMonitor: React.FC<Props> = ({
  stocks,
  onSelectSector
}) => {
  const { history30dMap } = useMarketSnapshot();
  const { trades, brokersMaskedIntraday } = useFloorsheetData();
  const subIndices = useSubIndices();
  const { pulsedSubIndices } = useLiveChartPulse(10_000);
  const liveSubIndices = pulsedSubIndices.length > 0 ? pulsedSubIndices : subIndices;

  const [timeframeDays, setTimeframeDays] = useState<number>(30);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [phaseFilter, setPhaseFilter] = useState<string>('ALL');
  const [activeSectorData, setActiveSectorData] = useState<SectorRotationData | null>(null);

  useEscapeToClose(activeSectorData !== null, () => setActiveSectorData(null));

  const sectorDataList = useMemo(
    () => computeSectorRotationData(stocks, timeframeDays, history30dMap, trades, liveSubIndices),
    [stocks, timeframeDays, history30dMap, trades, liveSubIndices]
  );

  const filteredSectors = useMemo(() => {
    return sectorDataList.filter((s) => {
      const matchSearch = s.sector.toLowerCase().includes(searchQuery.toLowerCase());
      const matchPhase = phaseFilter === 'ALL' || s.phase === phaseFilter;
      return matchSearch && matchPhase;
    });
  }, [sectorDataList, searchQuery, phaseFilter]);

  const topInflowSector = sectorDataList[0];
  const topOutflowSector = sectorDataList[sectorDataList.length - 1];

  const scatterData = useMemo(() => {
    return sectorDataList.map((s) => ({
      name: s.sector,
      x: s.velocity7D,
      y: s.return30D,
      z: Math.max(100, Math.round(s.turnoverSharePercent * 40)),
      color: s.color,
      phase: s.phase
    }));
  }, [sectorDataList]);

  const handleExportCSV = () => {
    const headers = [
      'Rank',
      'Sector',
      'Stock Count',
      'Period Return %',
      '7D Velocity',
      'Turnover Share %',
      'Momentum Score',
      'Rotation Phase',
      'Inst Floorsheet Net Flow (Lakhs)',
      'Top Leader Ticker'
    ];

    const rows = filteredSectors.map((s, idx) => [
      idx + 1,
      `"${s.sector}"`,
      s.stockCount,
      s.return30D,
      s.velocity7D,
      s.turnoverSharePercent,
      s.momentumScore,
      s.phase,
      s.netBrokerFlowLakhs,
      s.leaderStock.symbol
    ]);

    const csvContent =
      'data:text/csv;charset=utf-8,' +
      [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute(
      'download',
      `nepse_sector_rotation_monitor_${timeframeDays}d_${new Date().toISOString().slice(0, 10)}.csv`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const getPhaseBadge = (phase: RotationPhase) => {
    switch (phase) {
      case 'ACCUMULATION_LEAD':
        return (
          <span className="px-2.5 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 whitespace-nowrap">
            1. ACCUMULATION LEAD
          </span>
        );
      case 'WEAKENING_OUTFLOW':
        return (
          <span className="px-2.5 py-0.5 rounded text-[10px] font-mono font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40 whitespace-nowrap">
            2. WEAKENING OUTFLOW
          </span>
        );
      case 'LAGGING_CAPITAL':
        return (
          <span className="px-2.5 py-0.5 rounded text-[10px] font-mono font-bold bg-rose-500/20 text-rose-300 border border-rose-500/40 whitespace-nowrap">
            3. LAGGING CAPITAL
          </span>
        );
      case 'RECOVERY_EMERGENCE':
        return (
          <span className="px-2.5 py-0.5 rounded text-[10px] font-mono font-bold bg-sky-500/20 text-sky-300 border border-sky-500/40 whitespace-nowrap">
            4. RECOVERY EMERGENCE
          </span>
        );
    }
  };

  return (
    <div className="space-y-4">
      {/* Header Banner */}
      <div className="p-4 bg-stone-950 border border-stone-800 rounded-lg shadow-xl flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <div className="p-1.5 rounded-lg bg-sky-500/20 text-sky-400 border border-sky-500/30">
              <RotateCw className="w-5 h-5" />
            </div>
            <h2 className="text-base font-bold text-white font-sans tracking-wide">
              NEPSE Subsector Rotation &amp; Capital Flow Monitor
            </h2>
            <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-sky-500/20 text-sky-300 border border-sky-500/30">
              {timeframeDays}-Day Real Return Rank
            </span>
          </div>
          <p className="text-xs text-stone-400 mt-1 max-w-2xl">
            Ranks realized period returns, turnover market-share allocation, and session floorsheet net broker flow across {sectorDataList.length} active NEPSE sectors.
          </p>
        </div>

        <div className="flex items-center gap-2 font-mono">
          <div className="flex items-center gap-1 p-1 bg-stone-900 border border-stone-800 rounded-lg text-xs">
            {[7, 14, 30].map((days) => (
              <button
                key={days}
                onClick={() => setTimeframeDays(days)}
                className={`px-2.5 py-1 rounded transition-colors ${
                  timeframeDays === days
                    ? 'bg-sky-500 text-black font-bold shadow-sm'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                {days}D
              </button>
            ))}
          </div>

          <button
            onClick={handleExportCSV}
            className="px-3 py-1.5 rounded bg-emerald-500 hover:bg-emerald-400 text-black font-semibold text-xs transition-colors flex items-center gap-1 shadow-sm whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {/* Top Leader vs Lagger Spotlight Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 font-mono">
        {topInflowSector && (
          <div className="p-3.5 bg-stone-950 border border-emerald-500/40 rounded-lg shadow-lg flex items-center justify-between">
            <div className="space-y-1">
              <span className="text-[10px] text-stone-400 uppercase tracking-wider block">
                Top Momentum Leader ({timeframeDays}D)
              </span>
              <div className="text-base font-bold text-white flex items-center gap-2 font-sans">
                <span className="w-3 h-3 rounded-full" style={{ backgroundColor: topInflowSector.color }} />
                <span>{topInflowSector.sector}</span>
              </div>
              <div className="text-xs text-emerald-400 font-bold tabular-nums">
                {topInflowSector.return30D >= 0 ? '+' : ''}{topInflowSector.return30D}% Return │ {topInflowSector.turnoverSharePercent}% Turnover Share
              </div>
            </div>

            <div className="text-right tabular-nums">
              <span className="text-xs text-stone-400 block">
                {topInflowSector.subIndexPoints ? 'Official Sub-Index' : 'Floorsheet Net'}
              </span>
              {topInflowSector.subIndexPoints ? (
                <span className="text-lg font-bold text-emerald-400">
                  {topInflowSector.subIndexPoints.toFixed(1)}{' '}
                  <span className="text-xs">
                    ({(topInflowSector.subIndexChangePercent || 0) >= 0 ? '+' : ''}
                    {(topInflowSector.subIndexChangePercent || 0).toFixed(2)}%)
                  </span>
                </span>
              ) : brokersMaskedIntraday && topInflowSector.netBrokerFlowLakhs === 0 ? (
                <span className="text-xs font-bold text-amber-300">Masked Intraday</span>
              ) : (
                <span className={`text-lg font-bold ${topInflowSector.netBrokerFlowLakhs >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {topInflowSector.netBrokerFlowLakhs >= 0 ? '+' : ''}रू {(topInflowSector.netBrokerFlowLakhs / 100).toFixed(2)} Cr
                </span>
              )}
            </div>
          </div>
        )}

        {topOutflowSector && (
          <div className="p-3.5 bg-stone-950 border border-rose-500/40 rounded-lg shadow-lg flex items-center justify-between">
            <div className="space-y-1">
              <span className="text-[10px] text-stone-400 uppercase tracking-wider block">
                Lagging Sector ({timeframeDays}D)
              </span>
              <div className="text-base font-bold text-white flex items-center gap-2 font-sans">
                <span className="w-3 h-3 rounded-full" style={{ backgroundColor: topOutflowSector.color }} />
                <span>{topOutflowSector.sector}</span>
              </div>
              <div className="text-xs text-rose-400 font-bold tabular-nums">
                {topOutflowSector.return30D >= 0 ? '+' : ''}{topOutflowSector.return30D}% Return │ {topOutflowSector.turnoverSharePercent}% Turnover Share
              </div>
            </div>

            <div className="text-right tabular-nums">
              <span className="text-xs text-stone-400 block">
                {topOutflowSector.subIndexPoints ? 'Official Sub-Index' : 'Floorsheet Net'}
              </span>
              {topOutflowSector.subIndexPoints ? (
                <span className={`text-lg font-bold ${(topOutflowSector.subIndexChangePercent || 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {topOutflowSector.subIndexPoints.toFixed(1)}{' '}
                  <span className="text-xs">
                    ({(topOutflowSector.subIndexChangePercent || 0) >= 0 ? '+' : ''}
                    {(topOutflowSector.subIndexChangePercent || 0).toFixed(2)}%)
                  </span>
                </span>
              ) : brokersMaskedIntraday && topOutflowSector.netBrokerFlowLakhs === 0 ? (
                <span className="text-xs font-bold text-amber-300">Masked Intraday</span>
              ) : (
                <span className={`text-lg font-bold ${topOutflowSector.netBrokerFlowLakhs >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {topOutflowSector.netBrokerFlowLakhs >= 0 ? '+' : ''}रू {(topOutflowSector.netBrokerFlowLakhs / 100).toFixed(2)} Cr
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      {/* RRG Rotation Scatter Chart */}
      <div className="p-4 bg-stone-950 border border-stone-800 rounded-lg space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-800 pb-2">
          <div>
            <h3 className="text-xs font-semibold text-white font-mono flex items-center gap-2">
              <Activity className="w-4 h-4 text-sky-400" />
              <span>Sector Relative Rotation Graph ({timeframeDays}D Return vs 7D Velocity)</span>
            </h3>
            <span className="text-[11px] text-stone-400">
              Computed from synchronized historical closes across constituent equities
            </span>
          </div>

          <div className="flex items-center gap-3">
            <div className="relative w-48">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none" />
              <input
                type="text"
                placeholder="Search sector..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-8 pr-2 py-1 text-xs bg-stone-900 border border-stone-700 rounded text-white font-mono focus:outline-none focus:border-sky-500"
              />
            </div>

            <select
              value={phaseFilter}
              onChange={(e) => setPhaseFilter(e.target.value)}
              className="px-2 py-1 bg-stone-900 border border-stone-700 rounded text-xs text-white font-mono focus:outline-none"
            >
              <option value="ALL">All 4 Phases</option>
              <option value="ACCUMULATION_LEAD">1. Accumulation Lead</option>
              <option value="WEAKENING_OUTFLOW">2. Weakening Outflow</option>
              <option value="LAGGING_CAPITAL">3. Lagging Capital</option>
              <option value="RECOVERY_EMERGENCE">4. Recovery Emergence</option>
            </select>
          </div>
        </div>

        <div className="h-72 w-full pt-2">
          <ResponsiveContainer width="100%" height="100%">
            <ScatterChart margin={{ top: 20, right: 20, bottom: 20, left: 20 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#262626" />
              <XAxis type="number" dataKey="x" name="7D Velocity" unit="%" stroke="#a8a29e" fontSize={11} />
              <YAxis type="number" dataKey="y" name={`${timeframeDays}D Return`} unit="%" stroke="#a8a29e" fontSize={11} />
              <ZAxis type="number" dataKey="z" range={[100, 600]} name="Turnover Share" />
              <Tooltip
                cursor={{ strokeDasharray: '3 3' }}
                contentStyle={{
                  backgroundColor: '#090b0e',
                  borderColor: '#44403c',
                  borderRadius: '0.5rem',
                  fontSize: '12px'
                }}
              />
              <Scatter name="NEPSE Sectors" data={scatterData} isAnimationActive={false}>
                {scatterData.map((entry, index) => (
                  <Cell key={`cell-${index}`} fill={entry.color} />
                ))}
              </Scatter>
            </ScatterChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Main Sector Rotation Table */}
      <div className="border border-stone-800 rounded-lg overflow-hidden bg-stone-950/90 shadow-xl">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs font-mono">
            <thead className="bg-stone-900 text-stone-400 uppercase text-[11px] tracking-wider border-b border-stone-800">
              <tr>
                <th className="py-3 px-3">Rank</th>
                <th className="py-3 px-3 font-sans">Sector Name</th>
                <th className="py-3 px-3 text-right">Stocks</th>
                <th className="py-3 px-3 text-right">{timeframeDays}D Return %</th>
                <th className="py-3 px-3 text-right">7D Velocity</th>
                <th className="py-3 px-3 text-right">Turnover Share</th>
                <th className="py-3 px-3 text-center">Rotation Phase</th>
                <th className="py-3 px-3 text-right">Momentum</th>
                <th className="py-3 px-3 text-center">Top Leader</th>
                <th className="py-3 px-3 text-center">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-900">
              {filteredSectors.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-12 text-center text-stone-400 font-sans">
                    No sectors matching search &quot;{searchQuery}&quot; or phase &quot;{phaseFilter}&quot;
                  </td>
                </tr>
              ) : (
                filteredSectors.map((s, idx) => {
                  const isPos = s.return30D >= 0;
                  return (
                    <tr
                      key={s.sector}
                      onClick={() => setActiveSectorData(s)}
                      className="hover:bg-stone-900/60 transition-colors cursor-pointer group"
                    >
                      <td className="py-3 px-3 font-bold text-white text-sm">#{idx + 1}</td>
                      <td className="py-3 px-3 font-sans font-bold text-white text-sm">
                        <div className="flex items-center gap-2">
                          <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: s.color }} />
                          <span>{s.sector}</span>
                          {s.subIndexPoints && (
                            <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded bg-stone-900 border border-stone-800 ${(s.subIndexChangePercent || 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {s.subIndexPoints.toFixed(1)}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right text-stone-400 tabular-nums">{s.stockCount}</td>
                      <td className={`py-3 px-3 text-right font-bold text-sm tabular-nums ${isPos ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {isPos ? '+' : ''}{s.return30D}%
                      </td>
                      <td className={`py-3 px-3 text-right font-semibold tabular-nums ${s.velocity7D >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                        {s.velocity7D >= 0 ? '+' : ''}{s.velocity7D}%
                      </td>
                      <td className="py-3 px-3 text-right text-stone-200 font-bold tabular-nums">{s.turnoverSharePercent}%</td>
                      <td className="py-3 px-3 text-center">{getPhaseBadge(s.phase)}</td>
                      <td className="py-3 px-3 text-right">
                        <span className="font-bold text-white text-xs tabular-nums">{s.momentumScore}</span>
                      </td>
                      <td className="py-3 px-3 text-center">
                        <span className="px-2 py-0.5 rounded bg-stone-900 border border-stone-800 font-bold text-sky-300 whitespace-nowrap">
                          {s.leaderStock.symbol} ({s.leaderStock.changePercent >= 0 ? '+' : ''}{s.leaderStock.changePercent}%)
                        </span>
                      </td>
                      <td className="py-3 px-3 text-center" onClick={(e) => e.stopPropagation()}>
                        <button
                          onClick={() => {
                            setActiveSectorData(s);
                            if (onSelectSector) onSelectSector(s.sector);
                          }}
                          className="px-2.5 py-1 rounded bg-stone-800 hover:bg-sky-500 hover:text-black text-stone-300 text-[11px] transition-colors whitespace-nowrap"
                        >
                          Inspect
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Detailed Sector Modal */}
      {activeSectorData && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4"
          onClick={() => setActiveSectorData(null)}
        >
          <div
            className="bg-stone-950 border border-stone-800 rounded-xl w-full max-w-2xl max-h-[90vh] shadow-2xl flex flex-col overflow-hidden text-stone-200 font-sans"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="shrink-0 sticky top-0 z-10 px-6 py-4 bg-stone-950/95 backdrop-blur-sm flex items-start justify-between border-b border-stone-800 font-mono">
              <div>
                <div className="flex items-center gap-2">
                  <span className="w-4 h-4 rounded-full" style={{ backgroundColor: activeSectorData.color }} />
                  <span className="text-xl font-bold text-white">{activeSectorData.sector}</span>
                </div>
                <div className="text-xs text-stone-400 mt-1">
                  {activeSectorData.stockCount} Listed Companies │ Market Cap: रू {(activeSectorData.marketCapCrores / 100).toFixed(2)} Arba
                </div>
              </div>
              <button
                onClick={() => setActiveSectorData(null)}
                aria-label="Close sector detail"
                className="p-1.5 rounded-lg bg-stone-900 border border-stone-800 text-stone-300 hover:text-white transition-colors shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              <div className="grid grid-cols-2 gap-3 p-3 bg-stone-900/60 rounded-lg border border-stone-800 font-mono text-xs tabular-nums">
                <div>
                  <span className="text-[10px] text-stone-400 uppercase block">{timeframeDays}-Day Cumulative Return</span>
                  <span className={`text-lg font-bold ${activeSectorData.return30D >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {activeSectorData.return30D >= 0 ? '+' : ''}{activeSectorData.return30D}%
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-stone-400 uppercase block">Turnover Market Share</span>
                  <span className="text-lg font-bold text-white">
                    {activeSectorData.turnoverSharePercent}% ({activeSectorData.totalTurnoverArba} Arba)
                  </span>
                </div>
              </div>

              <div className="p-3 bg-stone-900/40 rounded-lg border border-stone-800 space-y-2 font-mono text-xs">
                <span className="font-bold text-white block">Session Leaders &amp; Outliers</span>
                <div className="grid grid-cols-2 gap-2">
                  <div className="p-2 bg-stone-950 rounded border border-stone-800">
                    <span className="text-[10px] text-stone-400 block">Top Performer:</span>
                    <span className="font-bold text-emerald-400">{activeSectorData.leaderStock.symbol}</span>
                    <span className="text-stone-300 ml-1">({activeSectorData.leaderStock.changePercent}%)</span>
                  </div>
                  <div className="p-2 bg-stone-950 rounded border border-stone-800">
                    <span className="text-[10px] text-stone-400 block">Lagging Stock:</span>
                    <span className="font-bold text-rose-400">{activeSectorData.laggerStock.symbol}</span>
                    <span className="text-stone-300 ml-1">({activeSectorData.laggerStock.changePercent}%)</span>
                  </div>
                </div>
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  onClick={() => {
                    if (onSelectSector) onSelectSector(activeSectorData.sector);
                    setActiveSectorData(null);
                  }}
                  className="px-4 py-2 rounded bg-sky-500 hover:bg-sky-400 text-black font-bold text-xs transition-colors"
                >
                  Filter Screener by {activeSectorData.sector}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
