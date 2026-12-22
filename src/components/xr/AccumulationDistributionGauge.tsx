import React, { useMemo } from 'react';
import { Gauge, ArrowUpRight, ArrowDownRight, Minus, ShieldCheck } from 'lucide-react';
import { NepseStock } from '../../data/nepseData';
import {
  StockSmartMoneyProfile,
  SymbolFloorsheetFlowMetric
} from '../../services/institutionalSmartMoney';

interface Props {
  stock: NepseStock;
  smartMoneyProfile: StockSmartMoneyProfile;
  flowMetric?: SymbolFloorsheetFlowMetric | null;
  onOpenBrokerFlow?: (symbol?: string) => void;
}

export const AccumulationDistributionGauge: React.FC<Props> = ({
  stock,
  smartMoneyProfile,
  flowMetric,
  onOpenBrokerFlow
}) => {
  const stats = useMemo(() => {
    const score = flowMetric ? flowMetric.pressureScore : Math.max(0, Math.min(100, 50 + smartMoneyProfile.smartMoneyRatio * 50));
    const smr = flowMetric ? flowMetric.smartMoneyRatio : smartMoneyProfile.smartMoneyRatio;
    const concRatio = flowMetric ? flowMetric.concentrationFlowRatio : 0;
    const top5BuyVol = flowMetric ? flowMetric.top5BuyVolume : smartMoneyProfile.institutionalBuyVolume;
    const top5SellVol = flowMetric ? flowMetric.top5SellVolume : smartMoneyProfile.institutionalSellVolume;
    const top5NetAmt = flowMetric ? flowMetric.top5NetAmount : smartMoneyProfile.institutionalNetTurnover;
    const top3BuyPct = flowMetric ? flowMetric.top3BuyConcentrationPct : 0;
    const top3SellPct = flowMetric ? flowMetric.top3SellConcentrationPct : 0;
    const totalVol = top5BuyVol + top5SellVol;
    const buyPct = totalVol > 0 ? (top5BuyVol / totalVol) * 100 : 50;
    const sellPct = totalVol > 0 ? 100 - buyPct : 50;
    const brokersMasked = flowMetric ? flowMetric.brokersMasked : false;
    const direction = flowMetric
      ? flowMetric.direction
      : smr >= 0.15
      ? 'ACCUMULATION'
      : smr <= -0.15
      ? 'DISTRIBUTION'
      : 'NEUTRAL';

    return {
      score,
      smr,
      concRatio,
      top5BuyVol,
      top5SellVol,
      top5NetAmt,
      top3BuyPct,
      top3SellPct,
      buyPct,
      sellPct,
      brokersMasked,
      direction,
      totalTrades: flowMetric?.totalTrades || 0
    };
  }, [flowMetric, smartMoneyProfile]);

  const angle = -90 + (stats.score / 100) * 180;
  const needleRad = (angle * Math.PI) / 180;
  const cx = 100;
  const cy = 94;
  const needleLen = 54;
  const nx = cx + needleLen * Math.sin(needleRad);
  const ny = cy - needleLen * Math.cos(needleRad);

  const verdictColor =
    stats.direction === 'ACCUMULATION'
      ? 'text-emerald-400'
      : stats.direction === 'DISTRIBUTION'
      ? 'text-rose-400'
      : 'text-amber-300';

  const verdictLabel =
    stats.brokersMasked
      ? 'Intraday IDs Masked'
      : stats.score >= 68
      ? 'Strong Institutional Accumulation'
      : stats.score >= 56
      ? 'Net Broker Accumulation'
      : stats.score <= 32
      ? 'Heavy Institutional Distribution'
      : stats.score <= 44
      ? 'Net Broker Distribution'
      : 'Balanced Order Absorption';

  return (
    <div className="bg-stone-900/60 border border-stone-800 rounded-xl p-4 space-y-3 font-mono text-xs">
      <div className="flex items-center justify-between gap-2 border-b border-stone-800 pb-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <Gauge className="w-4 h-4 text-sky-400 shrink-0" />
          <div className="min-w-0">
            <h4 className="text-sm font-bold text-white font-sans truncate">
              Accumulation / Distribution Pressure
            </h4>
            <span className="text-[10px] text-stone-400 block truncate">
              Processed floorsheet Top-5 broker concentration · {stats.totalTrades.toLocaleString()} trades
            </span>
          </div>
        </div>
        {onOpenBrokerFlow && (
          <button
            type="button"
            onClick={() => onOpenBrokerFlow(stock.symbol)}
            className="px-2.5 py-1 rounded-md bg-stone-950 hover:bg-stone-800 border border-stone-800 text-sky-400 text-[11px] whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            Live Floor Flow
          </button>
        )}
      </div>

      {stats.brokersMasked ? (
        <div className="p-3 rounded-lg bg-stone-950/70 border border-amber-500/30 text-[11px] font-sans text-amber-300 leading-relaxed">
          NEPSE masks individual buyer and seller broker IDs during live continuous matching for {stock.symbol}. Institutional accumulation pressure updates automatically once post-close unmasked floorsheet settlements publish (~15:15 NPT).
        </div>
      ) : stats.totalTrades === 0 ? (
        <div className="p-3 rounded-lg bg-stone-950/70 border border-stone-800 text-[11px] font-sans text-stone-400">
          No floorsheet prints recorded for {stock.symbol} in the loaded trading session.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5 items-center">
            {/* Semicircular SVG Pressure Gauge */}
            <div className="md:col-span-5 flex flex-col items-center">
              <div className="w-44 h-24">
                <svg viewBox="0 0 200 110" className="w-full h-full overflow-visible">
                  <defs>
                    <linearGradient id="accumDistGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                      <stop offset="0%" stopColor="#f43f5e" />
                      <stop offset="45%" stopColor="#f59e0b" />
                      <stop offset="100%" stopColor="#10b981" />
                    </linearGradient>
                  </defs>
                  <path
                    d="M 28 94 A 72 72 0 0 1 172 94"
                    fill="none"
                    stroke="#1c1917"
                    strokeWidth="13"
                    strokeLinecap="round"
                  />
                  <path
                    d="M 28 94 A 72 72 0 0 1 172 94"
                    fill="none"
                    stroke="url(#accumDistGrad)"
                    strokeWidth="10"
                    strokeLinecap="round"
                    opacity="0.9"
                  />
                  <circle cx={cx} cy={cy} r="5.5" fill="#38bdf8" />
                  <circle cx={cx} cy={cy} r="2.5" fill="#ffffff" />
                  <line
                    x1={cx}
                    y1={cy}
                    x2={nx}
                    y2={ny}
                    stroke="#ffffff"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                  />
                  <text x="24" y="109" fill="#fb7185" fontSize="8.5" fontWeight="bold" textAnchor="middle" fontFamily="monospace">
                    DISTRIB
                  </text>
                  <text x="100" y="72" fill="#a8a29e" fontSize="8" textAnchor="middle" fontFamily="monospace">
                    50 NEUTRAL
                  </text>
                  <text x="176" y="109" fill="#34d399" fontSize="8.5" fontWeight="bold" textAnchor="middle" fontFamily="monospace">
                    ACCUM
                  </text>
                </svg>
              </div>
              <div className="text-center -mt-1">
                <span className="text-xl font-bold text-white tabular-nums">{stats.score.toFixed(1)}</span>
                <span className="text-stone-500 text-[11px]"> / 100</span>
              </div>
            </div>

            {/* Pressure Metrics & Buy/Sell Balance */}
            <div className="md:col-span-7 space-y-2.5">
              <div>
                <span className="text-[10px] text-stone-400 uppercase block">Session Flow Verdict</span>
                <div className={`text-sm font-bold font-sans flex items-center gap-1 mt-0.5 ${verdictColor}`}>
                  {stats.direction === 'ACCUMULATION' ? (
                    <ArrowUpRight className="w-4 h-4 shrink-0" />
                  ) : stats.direction === 'DISTRIBUTION' ? (
                    <ArrowDownRight className="w-4 h-4 shrink-0" />
                  ) : (
                    <Minus className="w-4 h-4 shrink-0" />
                  )}
                  <span>{verdictLabel}</span>
                </div>
              </div>

              {/* Top-5 Buy vs Sell Volume Imbalance Bar */}
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] tabular-nums">
                  <span className="text-emerald-400">
                    Top-5 Buy {stats.buyPct.toFixed(1)}% ({stats.top5BuyVol.toLocaleString()} sh)
                  </span>
                  <span className="text-rose-400">
                    Sell {stats.sellPct.toFixed(1)}%
                  </span>
                </div>
                <div className="w-full h-2 rounded-full bg-stone-950 border border-stone-800 overflow-hidden flex">
                  <div
                    className="h-full bg-emerald-500 transition-all duration-200"
                    style={{ width: `${stats.buyPct}%` }}
                  />
                  <div
                    className="h-full bg-rose-500 transition-all duration-200"
                    style={{ width: `${stats.sellPct}%` }}
                  />
                </div>
              </div>

              {/* Tabular Key Metrics */}
              <div className="grid grid-cols-3 gap-2 pt-1.5 border-t border-stone-800/80 text-[11px] tabular-nums">
                <div>
                  <span className="text-[10px] text-stone-500 block">Top-5 Net Flow</span>
                  <span className={`font-bold ${stats.top5NetAmt >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {stats.top5NetAmt >= 0 ? '+' : ''}रू {(stats.top5NetAmt / 100000).toFixed(1)} L
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-stone-500 block">Top-3 Conc.</span>
                  <span className="font-bold text-stone-200">
                    {stats.top3BuyPct.toFixed(0)}%B / {stats.top3SellPct.toFixed(0)}%S
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-stone-500 block">Inst. SMR</span>
                  <span className={`font-bold ${stats.smr >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {stats.smr >= 0 ? '+' : ''}{stats.smr.toFixed(2)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Unboxed Top Buyer vs Top Seller Desks */}
          {(smartMoneyProfile.topAccumulatingBrokers.length > 0 || smartMoneyProfile.topDistributingBrokers.length > 0) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2.5 border-t border-stone-800/80 text-[11px]">
              <div>
                <div className="text-[10px] text-emerald-400 font-semibold uppercase mb-1 flex items-center gap-1">
                  <ShieldCheck className="w-3 h-3" />
                  <span>Lead Accumulating Desks</span>
                </div>
                <div className="space-y-1">
                  {smartMoneyProfile.topAccumulatingBrokers.slice(0, 3).map((b) => (
                    <div key={b.brokerNo} className="flex items-center justify-between text-stone-300 tabular-nums">
                      <span className="truncate pr-2">
                        <strong className="text-emerald-400">#{b.brokerNo}</strong> {b.name.split(' ')[0]}
                      </span>
                      <span className="text-emerald-300 shrink-0">
                        {b.sharePercent}% · +रू {(b.netAmount / 100000).toFixed(1)}L
                      </span>
                    </div>
                  ))}
                  {smartMoneyProfile.topAccumulatingBrokers.length === 0 && (
                    <span className="text-stone-500 font-sans">No net buying desks</span>
                  )}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-rose-400 font-semibold uppercase mb-1">
                  Lead Distributing Desks
                </div>
                <div className="space-y-1">
                  {smartMoneyProfile.topDistributingBrokers.slice(0, 3).map((b) => (
                    <div key={b.brokerNo} className="flex items-center justify-between text-stone-300 tabular-nums">
                      <span className="truncate pr-2">
                        <strong className="text-rose-400">#{b.brokerNo}</strong> {b.name.split(' ')[0]}
                      </span>
                      <span className="text-rose-300 shrink-0">
                        {b.sharePercent}% · -रू {(b.netAmount / 100000).toFixed(1)}L
                      </span>
                    </div>
                  ))}
                  {smartMoneyProfile.topDistributingBrokers.length === 0 && (
                    <span className="text-stone-500 font-sans">No net selling desks</span>
                  )}
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
