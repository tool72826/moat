import React, { useMemo, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  Legend,
  Cell,
  PieChart,
  Pie
} from 'recharts';
import {
  BrokerPerformance,
  computeBrokerAnalytics,
  computeJonesTradeSizeTiers
} from '../../data/floorsheetData';
import { useFloorsheetData } from '../../services/marketDataService';
import {
  TrendingUp,
  TrendingDown,
  Award,
  PieChart as PieIcon,
  BarChart3,
  Filter,
  ExternalLink,
  X,
  Building2,
  Phone,
  Globe,
  MapPin,
  Download,
  Calendar,
  Layers,
  GitBranch
} from 'lucide-react';
import { useEscapeToClose } from '../../hooks/useOverlayDismiss';
import { useDeepDive } from '../../context/DeepDiveContext';

interface Props {
  onSelectBrokerFilter?: (brokerNo: number) => void;
}

export const NepseBrokerIntelligence: React.FC<Props> = ({ onSelectBrokerFilter }) => {
  const { trades, brokers, date: activeSessionDate, availableDates, loadFloorsheet } = useFloorsheetData();
  const [selectedMetric, setSelectedMetric] = useState<'total' | 'net' | 'trades' | 'share'>('total');
  const [inspectBrokerNo, setInspectBrokerNo] = useState<number | null>(null);
  const { openBrokerClusterDeepDive } = useDeepDive();

  useEscapeToClose(inspectBrokerNo !== null, () => setInspectBrokerNo(null));

  const analytics: BrokerPerformance[] = useMemo(() => {
    return computeBrokerAnalytics(trades, brokers);
  }, [trades, brokers]);

  const jonesSizeTiers = useMemo(() => {
    return computeJonesTradeSizeTiers(trades);
  }, [trades]);

  // Format data for Recharts
  const totalMarketVolumeLakhs = useMemo(() => {
    return analytics.reduce((acc, b) => acc + b.totalTurnover, 0) / 100000;
  }, [analytics]);

  const chartData = useMemo(() => {
    return analytics.slice(0, 10).map((b) => {
      const totalLakhs = Math.round((b.totalTurnover / 100000) * 10) / 10;
      const sharePct = totalMarketVolumeLakhs > 0 ? Math.round(((totalLakhs / totalMarketVolumeLakhs) * 100) * 10) / 10 : 0;
      return {
        brokerNo: `#${b.brokerNo}`,
        rawBrokerNo: b.brokerNo,
        name: b.name.split(' ')[0],
        fullName: b.name,
        buyLakhs: Math.round((b.buyTurnover / 100000) * 10) / 10,
        sellLakhs: Math.round((b.sellTurnover / 100000) * 10) / 10,
        totalLakhs,
        netLakhs: Math.round((b.netTurnover / 100000) * 10) / 10,
        trades: b.tradeCount,
        sharePct,
        topBought: b.topBoughtSymbols.join(', ') || 'N/A',
        topSold: b.topSoldSymbols.join(', ') || 'N/A'
      };
    });
  }, [analytics, totalMarketVolumeLakhs]);

  const marketSharePieData = useMemo(() => {
    const top5 = analytics.slice(0, 5);
    const otherVol = analytics.slice(5).reduce((acc, b) => acc + b.totalTurnover, 0);
    const colors = ['#0284c7', '#10b981', '#a855f7', '#f59e0b', '#ec4899', '#64748b'];

    const items = top5.map((b, i) => ({
      name: `Broker #${b.brokerNo} (${b.name.split(' ')[0]})`,
      value: Math.round((b.totalTurnover / 100000) * 10) / 10,
      color: colors[i]
    }));

    if (otherVol > 0) {
      items.push({
        name: 'Other Broker Desks',
        value: Math.round((otherVol / 100000) * 10) / 10,
        color: colors[5]
      });
    }

    return items;
  }, [analytics]);

  // Selected Broker Detail Object
  const inspectedBroker = useMemo(() => {
    if (!inspectBrokerNo) return null;
    const meta = brokers[inspectBrokerNo];
    const perf = analytics.find((b) => b.brokerNo === inspectBrokerNo);

    // Calculate counterparties from real floorsheet ledger
    const counterpartiesMap: Record<number, number> = {};
    trades.forEach((t) => {
      if (t.buyerBroker === inspectBrokerNo) {
        counterpartiesMap[t.sellerBroker] = (counterpartiesMap[t.sellerBroker] || 0) + t.amount;
      } else if (t.sellerBroker === inspectBrokerNo) {
        counterpartiesMap[t.buyerBroker] = (counterpartiesMap[t.buyerBroker] || 0) + t.amount;
      }
    });

    const counterparties = Object.entries(counterpartiesMap)
      .map(([bNo, amt]) => ({
        brokerNo: Number(bNo),
        name: brokers[Number(bNo)]?.name || `Broker #${bNo}`,
        amountLakhs: Math.round((amt / 100000) * 10) / 10
      }))
      .sort((a, b) => b.amountLakhs - a.amountLakhs)
      .slice(0, 4);

    return {
      meta,
      perf,
      counterparties
    };
  }, [inspectBrokerNo, analytics, trades, brokers]);

  const handleExportLeaderboard = () => {
    const headers = ['Rank', 'BrokerNo', 'BrokerName', 'BuyVolumeLakhs', 'SellVolumeLakhs', 'TotalTurnoverLakhs', 'NetTurnoverLakhs', 'MatchedTrades', 'TopBought', 'TopSold'];
    const rows = analytics.map((b, idx) => [
      idx + 1,
      b.brokerNo,
      `"${b.name}"`,
      (b.buyTurnover / 100000).toFixed(2),
      (b.sellTurnover / 100000).toFixed(2),
      (b.totalTurnover / 100000).toFixed(2),
      (b.netTurnover / 100000).toFixed(2),
      b.tradeCount,
      `"${b.topBoughtSymbols.join(', ')}"`,
      `"${b.topSoldSymbols.join(', ')}"`
    ]);
    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `nepse_broker_intelligence_${activeSessionDate || 'latest'}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="w-full space-y-4 font-sans text-stone-200">
      {/* Top Controls & Session Date Selector Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-3 bg-stone-950/90 border border-stone-800 rounded-lg font-mono text-xs">
        <div className="flex items-center gap-2">
          <Award className="w-4 h-4 text-sky-400" />
          <span className="font-bold text-white uppercase tracking-wider">NEPSE Floor Intelligence Desk</span>
          <span className="text-stone-600">│</span>
          <span className="text-stone-400">Institutional Counterparty &amp; Clearing Analytics</span>
        </div>

        <div className="flex items-center gap-3">
          {/* Real Floorsheet Session Date Selector */}
          {availableDates.length > 0 && (
            <div className="flex items-center gap-1.5 px-2 py-1 bg-stone-900 rounded border border-stone-800">
              <Calendar className="w-3.5 h-3.5 text-stone-400" />
              <select
                value={activeSessionDate}
                onChange={(e) => void loadFloorsheet({ date: e.target.value, limit: 2500 })}
                className="bg-transparent text-sky-300 text-[11px] font-bold outline-none cursor-pointer"
              >
                {availableDates.map((d) => (
                  <option key={d} value={d} className="bg-stone-950 text-stone-200">
                    Session {d}
                  </option>
                ))}
              </select>
            </div>
          )}

          <button
            onClick={handleExportLeaderboard}
            className="px-2.5 py-1 rounded bg-stone-900 border border-stone-800 hover:border-stone-700 text-sky-400 hover:text-white flex items-center gap-1 text-xs transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {/* Top Banner KPI Cards */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
        <div
          onClick={() => setInspectBrokerNo(analytics[0]?.brokerNo || 58)}
          className="p-3.5 bg-stone-950/80 border border-stone-800 hover:border-sky-500/50 rounded-lg cursor-pointer transition-colors group"
        >
          <div className="flex items-center justify-between text-stone-400 text-xs mb-1">
            <span>Dominant Clearing Desk</span>
            <Award className="w-4 h-4 text-sky-400" />
          </div>
          <div className="font-mono font-bold text-white text-base group-hover:text-sky-300">
            Broker #{analytics[0]?.brokerNo || 58}
          </div>
          <div className="text-[11px] text-stone-400 truncate mt-0.5">
            {analytics[0]?.name || 'Naasa Securities'}
          </div>
        </div>

        <div className="p-3.5 bg-stone-950/80 border border-stone-800 rounded-lg">
          <div className="flex items-center justify-between text-stone-400 text-xs mb-1">
            <span>Total Floor Turnover</span>
            <BarChart3 className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="font-mono font-bold text-emerald-400 text-base tabular-nums">
            रू {(totalMarketVolumeLakhs / 100).toFixed(2)} Crore
          </div>
          <div className="text-[11px] text-stone-400 mt-0.5">Session {activeSessionDate || 'Latest'} ledger ({trades.length} prints)</div>
        </div>

        <div className="p-3.5 bg-stone-950/80 border border-stone-800 rounded-lg">
          <div className="flex items-center justify-between text-stone-400 text-xs mb-1">
            <span>Top Net Accumulator</span>
            <TrendingUp className="w-4 h-4 text-emerald-400" />
          </div>
          {(() => {
            const topAcc = analytics.find((b) => b.netTurnover > 0);
            return (
              <>
                <div className="flex items-center justify-between gap-2">
                  <div
                    onClick={() => topAcc && setInspectBrokerNo(topAcc.brokerNo)}
                    className="font-mono font-bold text-emerald-400 text-base cursor-pointer hover:underline"
                  >
                    Broker #{topAcc?.brokerNo || 58}
                  </div>
                  {topAcc && (
                    <button
                      type="button"
                      onClick={() =>
                        openBrokerClusterDeepDive({
                          brokerNo: topAcc.brokerNo,
                          brokerName: topAcc.name,
                          netTurnoverLakhs: topAcc.netTurnover / 100000,
                          buyTurnoverLakhs: topAcc.buyTurnover / 100000,
                          sellTurnoverLakhs: topAcc.sellTurnover / 100000,
                          topBoughtSymbols: topAcc.topBoughtSymbols,
                          topSoldSymbols: topAcc.topSoldSymbols,
                          focusSymbol: topAcc.topBoughtSymbols[0]
                        })
                      }
                      className="px-2 py-0.5 rounded bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-sky-300 font-mono text-[10px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <GitBranch className="w-3 h-3" />
                      <span>Explain</span>
                    </button>
                  )}
                </div>
                <div className="text-[11px] text-stone-400 mt-0.5">
                  +रू {((topAcc?.netTurnover || 0) / 100000).toFixed(1)} L net buy
                </div>
              </>
            );
          })()}
        </div>

        <div className="p-3.5 bg-stone-950/80 border border-stone-800 rounded-lg">
          <div className="flex items-center justify-between text-stone-400 text-xs mb-1">
            <span>Top Net Distributor</span>
            <TrendingDown className="w-4 h-4 text-rose-400" />
          </div>
          {(() => {
            const topDist = analytics.find((b) => b.netTurnover < 0);
            return (
              <>
                <div className="flex items-center justify-between gap-2">
                  <div
                    onClick={() => topDist && setInspectBrokerNo(topDist.brokerNo)}
                    className="font-mono font-bold text-rose-400 text-base cursor-pointer hover:underline"
                  >
                    Broker #{topDist?.brokerNo || 45}
                  </div>
                  {topDist && (
                    <button
                      type="button"
                      onClick={() =>
                        openBrokerClusterDeepDive({
                          brokerNo: topDist.brokerNo,
                          brokerName: topDist.name,
                          netTurnoverLakhs: topDist.netTurnover / 100000,
                          buyTurnoverLakhs: topDist.buyTurnover / 100000,
                          sellTurnoverLakhs: topDist.sellTurnover / 100000,
                          topBoughtSymbols: topDist.topBoughtSymbols,
                          topSoldSymbols: topDist.topSoldSymbols,
                          focusSymbol: topDist.topSoldSymbols[0]
                        })
                      }
                      className="px-2 py-0.5 rounded bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-sky-300 font-mono text-[10px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <GitBranch className="w-3 h-3" />
                      <span>Explain</span>
                    </button>
                  )}
                </div>
                <div className="text-[11px] text-stone-400 mt-0.5">
                  -रू {(Math.abs(topDist?.netTurnover || 0) / 100000).toFixed(1)} L net sell
                </div>
              </>
            );
          })()}
        </div>
      </div>

      {/* Jones et al. (2025) Trade-Size Flow Segmentation Panel */}
      <div className="p-4 bg-stone-950/80 border border-stone-800 rounded-lg space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-stone-800">
          <div>
            <h3 className="font-bold text-white text-sm">
              Floorsheet Ticket-Size Flow Segmentation (Jones et al.)
            </h3>
            <p className="text-[11px] text-stone-400">
              Separates noisy sub-रू 50K retail crowd flow from informed रू 5L+ block institutional accumulation across {trades.length} session prints
            </p>
          </div>
          <div className="text-xs font-mono tabular-nums">
            Big Money vs Retail Spread:{' '}
            <strong className={jonesSizeTiers.retailVsBigMoneySpreadPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
              {jonesSizeTiers.retailVsBigMoneySpreadPct >= 0 ? '+' : ''}
              {jonesSizeTiers.retailVsBigMoneySpreadPct.toFixed(1)}%
            </strong>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {[jonesSizeTiers.smallRetail, jonesSizeTiers.midActive, jonesSizeTiers.bigMoney].map((tier) => (
            <div key={tier.tierId} className="p-3 bg-stone-900/70 border border-stone-800 rounded-md space-y-1.5 font-mono text-xs tabular-nums">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-white">{tier.label}</span>
                <span className="text-sky-300 font-bold">{tier.turnoverSharePct.toFixed(1)}% share</span>
              </div>
              <div className="flex items-center justify-between text-[11px] text-stone-400">
                <span>Buy रू {(tier.buyTurnoverNpr / 100_000).toFixed(1)} L</span>
                <span>Sell रू {(tier.sellTurnoverNpr / 100_000).toFixed(1)} L</span>
              </div>
              <div className="flex items-center justify-between text-[11px] pt-1 border-t border-stone-800/80">
                <span className="text-stone-400">{tier.tradeCount.toLocaleString()} prints</span>
                <span className={tier.netTurnoverNpr >= 0 ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
                  Net {tier.netTurnoverNpr >= 0 ? '+' : ''}रू {(tier.netTurnoverNpr / 100_000).toFixed(1)} L
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Main Charts Split: Bar Chart Leaderboard + Pie Market Share */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left 8 Cols: Recharts Daily Volume Leaderboard Bar Chart */}
        <div className="lg:col-span-8 p-4 bg-stone-950/80 border border-stone-800 rounded-lg space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-stone-800">
            <div>
              <h3 className="font-bold text-white text-sm flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-sky-400" />
                <span>Broker Floor Volume Distribution</span>
              </h3>
              <p className="text-[11px] text-stone-400">
                Turnover in Lakhs NPR across top active floor sheet clearing desks (Click bar to inspect desk profile)
              </p>
            </div>

            {/* Metric toggle */}
            <div className="flex items-center gap-1 p-1 bg-stone-900 rounded border border-stone-800 text-xs font-mono">
              <button
                onClick={() => setSelectedMetric('total')}
                className={`px-2 py-0.5 rounded transition-colors ${
                  selectedMetric === 'total'
                    ? 'bg-sky-500 text-black font-bold'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                Buy vs Sell
              </button>
              <button
                onClick={() => setSelectedMetric('net')}
                className={`px-2 py-0.5 rounded transition-colors ${
                  selectedMetric === 'net'
                    ? 'bg-emerald-500 text-black font-bold'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                Net Stance
              </button>
              <button
                onClick={() => setSelectedMetric('share')}
                className={`px-2 py-0.5 rounded transition-colors ${
                  selectedMetric === 'share'
                    ? 'bg-amber-500 text-black font-bold'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                Share %
              </button>
              <button
                onClick={() => setSelectedMetric('trades')}
                className={`px-2 py-0.5 rounded transition-colors ${
                  selectedMetric === 'trades'
                    ? 'bg-purple-500 text-black font-bold'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                Trades
              </button>
            </div>
          </div>

          <div className="w-full h-[320px]">
            <ResponsiveContainer width="100%" height="100%">
              {selectedMetric === 'total' ? (
                <BarChart
                  data={chartData}
                  margin={{ top: 10, right: 10, left: -10, bottom: 0 }}
                  onClick={(e: any) => {
                    if (e && e.activePayload && e.activePayload.length > 0) {
                      setInspectBrokerNo(e.activePayload[0].payload.rawBrokerNo);
                    }
                  }}
                >
                  <XAxis dataKey="brokerNo" stroke="#78716c" fontSize={11} fontFamily="monospace" />
                  <YAxis stroke="#78716c" fontSize={11} fontFamily="monospace" />
                  <Tooltip
                    contentStyle={{ backgroundColor: '#0c0e12', borderColor: '#27272a', borderRadius: '8px', fontSize: '12px' }}
                    formatter={(value: any, name: string) => [
                      `रू ${value} Lakhs`,
                      name === 'buyLakhs' ? 'Buy Volume' : 'Sell Volume'
                    ]}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
                  <Bar dataKey="buyLakhs" name="Buy Volume (रू Lakhs)" fill="#10b981" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                  <Bar dataKey="sellLakhs" name="Sell Volume (रू Lakhs)" fill="#ef4444" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                </BarChart>
              ) : selectedMetric === 'net' ? (
                <BarChart
                  data={chartData}
                  margin={{ top: 10, right: 10, left: -10, bottom: 0 }}
                  onClick={(e: any) => {
                    if (e && e.activePayload && e.activePayload.length > 0) {
                      setInspectBrokerNo(e.activePayload[0].payload.rawBrokerNo);
                    }
                  }}
                >
                  <XAxis dataKey="brokerNo" stroke="#78716c" fontSize={11} fontFamily="monospace" />
                  <YAxis stroke="#78716c" fontSize={11} fontFamily="monospace" />
                  <Tooltip
                    contentStyle={{ backgroundColor: '#0c0e12', borderColor: '#27272a', borderRadius: '8px', fontSize: '12px' }}
                    formatter={(value: any) => [`रू ${value} Lakhs`, 'Net Accumulation']}
                  />
                  <Bar dataKey="netLakhs" name="Net Stance (Buy - Sell)" radius={[4, 4, 0, 0]} isAnimationActive={false}>
                    {chartData.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={entry.netLakhs >= 0 ? '#10b981' : '#ef4444'} />
                    ))}
                  </Bar>
                </BarChart>
              ) : selectedMetric === 'share' ? (
                <BarChart
                  data={chartData}
                  margin={{ top: 10, right: 10, left: -10, bottom: 0 }}
                  onClick={(e: any) => {
                    if (e && e.activePayload && e.activePayload.length > 0) {
                      setInspectBrokerNo(e.activePayload[0].payload.rawBrokerNo);
                    }
                  }}
                >
                  <XAxis dataKey="brokerNo" stroke="#78716c" fontSize={11} fontFamily="monospace" />
                  <YAxis stroke="#78716c" fontSize={11} fontFamily="monospace" unit="%" />
                  <Tooltip
                    contentStyle={{ backgroundColor: '#0c0e12', borderColor: '#27272a', borderRadius: '8px', fontSize: '12px' }}
                    formatter={(value: any) => [`${value}%`, 'Market Volume Share']}
                  />
                  <Bar dataKey="sharePct" name="Floor Market Share %" fill="#f59e0b" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                </BarChart>
              ) : (
                <BarChart
                  data={chartData}
                  margin={{ top: 10, right: 10, left: -10, bottom: 0 }}
                  onClick={(e: any) => {
                    if (e && e.activePayload && e.activePayload.length > 0) {
                      setInspectBrokerNo(e.activePayload[0].payload.rawBrokerNo);
                    }
                  }}
                >
                  <XAxis dataKey="brokerNo" stroke="#78716c" fontSize={11} fontFamily="monospace" />
                  <YAxis stroke="#78716c" fontSize={11} fontFamily="monospace" />
                  <Tooltip
                    contentStyle={{ backgroundColor: '#0c0e12', borderColor: '#27272a', borderRadius: '8px', fontSize: '12px' }}
                    formatter={(value: any) => [`${value} Matched Executions`, 'Trade Count']}
                  />
                  <Bar dataKey="trades" name="Matched Trades Count" fill="#a855f7" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                </BarChart>
              )}
            </ResponsiveContainer>
          </div>
        </div>

        {/* Right 4 Cols: Market Share Pie Chart */}
        <div className="lg:col-span-4 p-4 bg-stone-950/80 border border-stone-800 rounded-lg flex flex-col justify-between space-y-3">
          <div>
            <h3 className="font-bold text-white text-sm flex items-center justify-between pb-2 border-b border-stone-800">
              <span className="flex items-center gap-2">
                <PieIcon className="w-4 h-4 text-purple-400" />
                <span>Broker Volume Concentration</span>
              </span>
            </h3>
            <div className="w-full h-[220px] mt-2">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={marketSharePieData}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    outerRadius={75}
                    innerRadius={42}
                    paddingAngle={3}
                    isAnimationActive={false}
                  >
                    {marketSharePieData.map((entry, index) => (
                      <Cell key={`pie-cell-${index}`} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{ backgroundColor: '#0c0e12', borderColor: '#27272a', borderRadius: '8px', fontSize: '11px' }}
                    formatter={(val: any) => [`रू ${val} Lakhs`, 'Volume']}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="space-y-1.5 text-xs font-mono border-t border-stone-800/80 pt-2">
            {marketSharePieData.slice(0, 4).map((item) => (
              <div key={item.name} className="flex items-center justify-between text-[11px]">
                <div className="flex items-center gap-1.5 truncate max-w-[200px]">
                  <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: item.color }} />
                  <span className="text-stone-300 truncate">{item.name}</span>
                </div>
                <span className="font-bold text-white">रू {item.value} L</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Broker Profile Modal / Drawer */}
      {inspectedBroker && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in"
          onClick={() => setInspectBrokerNo(null)}
        >
          <div
            className="w-full max-w-xl max-h-[90vh] bg-stone-950 border border-stone-800 rounded-xl shadow-2xl flex flex-col overflow-hidden font-sans text-stone-200"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="shrink-0 sticky top-0 z-10 px-4 py-3 bg-stone-950/95 backdrop-blur-sm flex items-center justify-between border-b border-stone-800">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-sky-500/10 border border-sky-500/30 rounded-lg">
                  <Building2 className="w-5 h-5 text-sky-400" />
                </div>
                <div>
                  <h3 className="font-bold text-white text-base font-mono">
                    Broker #{inspectedBroker.meta?.brokerNo || inspectBrokerNo} - {inspectedBroker.meta?.name || `Broker #${inspectBrokerNo}`}
                  </h3>
                  <p className="text-xs text-stone-400 font-mono">
                    Licensed Member Stock Broker Firm • NEPSE Clearing Desk
                  </p>
                </div>
              </div>
              <button
                onClick={() => setInspectBrokerNo(null)}
                aria-label="Close broker profile"
                className="p-1.5 rounded bg-stone-900 border border-stone-800 text-stone-300 hover:text-white shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 space-y-4">

            {/* Meta Directory Info Grid */}
            <div className="grid grid-cols-2 gap-2 text-xs font-mono bg-stone-900/60 p-3 rounded-lg border border-stone-800/80">
              <div className="flex items-center gap-2 text-stone-300">
                <MapPin className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span className="truncate">{inspectedBroker.meta?.location || 'Nepal'}</span>
              </div>
              <div className="flex items-center gap-2 text-stone-300">
                <Building2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span className="truncate">NEPSE Member #{inspectedBroker.meta?.brokerNo || inspectBrokerNo}</span>
              </div>
              <div className="flex items-center gap-2 text-sky-400">
                <Globe className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">
                  TMS Desk #{inspectedBroker.meta?.brokerNo || inspectBrokerNo}
                </span>
              </div>
              <div className="flex items-center gap-2 text-stone-300">
                <Layers className="w-3.5 h-3.5 text-purple-400 shrink-0" />
                <span>{inspectedBroker.perf?.tradeCount || 0} Matched Prints</span>
              </div>
            </div>

            {/* Trading Performance Stats */}
            {inspectedBroker.perf && (
              <div className="grid grid-cols-3 gap-2 font-mono text-xs text-center">
                <div className="p-2.5 bg-stone-900/80 border border-stone-800 rounded">
                  <span className="text-[10px] text-stone-400 uppercase">Buy Volume</span>
                  <div className="font-bold text-emerald-400 text-sm mt-0.5">
                    रू {((inspectedBroker.perf.buyTurnover || 0) / 100000).toFixed(1)} L
                  </div>
                </div>
                <div className="p-2.5 bg-stone-900/80 border border-stone-800 rounded">
                  <span className="text-[10px] text-stone-400 uppercase">Sell Volume</span>
                  <div className="font-bold text-rose-400 text-sm mt-0.5">
                    रू {((inspectedBroker.perf.sellTurnover || 0) / 100000).toFixed(1)} L
                  </div>
                </div>
                <div className="p-2.5 bg-stone-900/80 border border-stone-800 rounded">
                  <span className="text-[10px] text-stone-400 uppercase">Net Stance</span>
                  <div className={`font-bold text-sm mt-0.5 ${inspectedBroker.perf.netTurnover >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {inspectedBroker.perf.netTurnover >= 0 ? '+' : ''}रू {((inspectedBroker.perf.netTurnover || 0) / 100000).toFixed(1)} L
                  </div>
                </div>
              </div>
            )}

            {/* Top Accumulated vs Liquidated Stocks */}
            <div className="grid grid-cols-2 gap-3 text-xs font-mono">
              <div className="p-3 bg-emerald-950/20 border border-emerald-900/40 rounded-lg space-y-1.5">
                <span className="font-bold text-emerald-400 flex items-center gap-1 text-[11px] uppercase">
                  <TrendingUp className="w-3 h-3" /> Top Accumulated Stocks
                </span>
                <div className="space-y-1">
                  {inspectedBroker.perf?.topBoughtSymbols.map((sym) => (
                    <div key={sym} className="flex items-center justify-between text-stone-200 text-[11px]">
                      <span className="font-bold text-white">{sym}</span>
                      <span className="text-emerald-400 font-mono">Buyer Desk</span>
                    </div>
                  )) || <span className="text-stone-500">None</span>}
                </div>
              </div>

              <div className="p-3 bg-rose-950/20 border border-rose-900/40 rounded-lg space-y-1.5">
                <span className="font-bold text-rose-400 flex items-center gap-1 text-[11px] uppercase">
                  <TrendingDown className="w-3 h-3" /> Top Liquidated Stocks
                </span>
                <div className="space-y-1">
                  {inspectedBroker.perf?.topSoldSymbols.map((sym) => (
                    <div key={sym} className="flex items-center justify-between text-stone-200 text-[11px]">
                      <span className="font-bold text-white">{sym}</span>
                      <span className="text-rose-400 font-mono">Seller Desk</span>
                    </div>
                  )) || <span className="text-stone-500">None</span>}
                </div>
              </div>
            </div>

            {/* Top Counterparties */}
            <div className="space-y-1.5 font-mono text-xs">
              <span className="text-stone-400 text-[11px] uppercase font-bold">Top Matched Counterparties</span>
              <div className="space-y-1">
                {inspectedBroker.counterparties.map((cp) => (
                  <div key={cp.brokerNo} className="p-2 bg-stone-900/60 border border-stone-800 rounded flex items-center justify-between text-[11px]">
                    <span className="text-stone-300">Broker #{cp.brokerNo} ({cp.name.split(' ')[0]})</span>
                    <span className="font-bold text-white">रू {cp.amountLakhs} L matched</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="pt-2 border-t border-stone-800 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  const bNo = inspectedBroker.meta?.brokerNo || inspectBrokerNo || 58;
                  openBrokerClusterDeepDive({
                    brokerNo: bNo,
                    brokerName: inspectedBroker.meta?.name || `Broker #${bNo}`,
                    location: inspectedBroker.meta?.location,
                    netTurnoverLakhs: inspectedBroker.perf ? inspectedBroker.perf.netTurnover / 100000 : 0,
                    buyTurnoverLakhs: inspectedBroker.perf ? inspectedBroker.perf.buyTurnover / 100000 : 0,
                    sellTurnoverLakhs: inspectedBroker.perf ? inspectedBroker.perf.sellTurnover / 100000 : 0,
                    topBoughtSymbols: inspectedBroker.perf?.topBoughtSymbols,
                    topSoldSymbols: inspectedBroker.perf?.topSoldSymbols,
                    peerBrokers: inspectedBroker.counterparties.map((cp) => ({
                      brokerNo: cp.brokerNo,
                      brokerName: cp.name,
                      amountLakhs: cp.amountLakhs
                    })),
                    focusSymbol:
                      inspectedBroker.perf?.topBoughtSymbols?.[0] ||
                      inspectedBroker.perf?.topSoldSymbols?.[0]
                  });
                }}
                className="px-3 py-1.5 rounded bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/45 text-sky-300 text-xs font-mono font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <GitBranch className="w-3.5 h-3.5" />
                <span>Explain Cluster Visually</span>
              </button>
              <button
                type="button"
                onClick={() => setInspectBrokerNo(null)}
                className="px-4 py-1.5 rounded bg-stone-800 hover:bg-stone-700 text-stone-200 text-xs font-mono cursor-pointer"
              >
                Close Dossier
              </button>
            </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

