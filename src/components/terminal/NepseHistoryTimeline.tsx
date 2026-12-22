import React, { useState, useMemo, useEffect } from 'react';
import { NepseIndexMilestone } from '../../data/nepseHistoryData';
import { useNepseIndexHistory, useLiveChartPulse } from '../../services/marketDataService';
import {
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  Bar,
  Area,
  ComposedChart
} from 'recharts';
import {
  History,
  TrendingUp,
  Award,
  Calendar,
  RefreshCw
} from 'lucide-react';

export const NepseHistoryTimeline: React.FC = () => {
  const { seriesAllTime, series5Y, milestones, isLoading } = useNepseIndexHistory();
  const { pulsedMarketSummary } = useLiveChartPulse(10_000);
  const [chartSpan, setChartSpan] = useState<'33Y' | '5Y'>('33Y');
  const [selectedCategory, setSelectedCategory] = useState<'ALL' | NepseIndexMilestone['category']>('ALL');
  const [selectedMilestone, setSelectedMilestone] = useState<NepseIndexMilestone | null>(null);

  useEffect(() => {
    if (!selectedMilestone && milestones.length > 0) {
      setSelectedMilestone(
        milestones.find((m) => m.eventName.includes('All-Time High')) || milestones[0]
      );
    }
  }, [milestones, selectedMilestone]);

  const filteredMilestones = useMemo(
    () => milestones.filter((m) => selectedCategory === 'ALL' || m.category === selectedCategory),
    [milestones, selectedCategory]
  );

  const appendLivePoint = useMemo(() => {
    return (base: Array<{ date: string; index: number; volumeArba: number }>) => {
      if (base.length === 0 || !pulsedMarketSummary || pulsedMarketSummary.nepseIndex <= 0) {
        return base;
      }
      const out = [...base];
      const currentYm = new Date().toISOString().slice(0, 7);
      const last = out[out.length - 1];
      const livePt = {
        date: last.date === currentYm ? currentYm : 'LIVE',
        index: Math.round(pulsedMarketSummary.nepseIndex * 100) / 100,
        volumeArba: Math.round(pulsedMarketSummary.turnoverArba * 100) / 100
      };
      if (last.date === currentYm || last.date === 'LIVE') {
        out[out.length - 1] = livePt;
      } else {
        out.push(livePt);
      }
      return out;
    };
  }, [pulsedMarketSummary]);

  const liveAllTime = useMemo(() => appendLivePoint(seriesAllTime), [appendLivePoint, seriesAllTime]);
  const live5Y = useMemo(() => appendLivePoint(series5Y), [appendLivePoint, series5Y]);
  const chartSeries = chartSpan === '33Y' ? liveAllTime : live5Y;

  const stats = useMemo(() => {
    if (liveAllTime.length === 0) {
      return { peakIndex: 0, peakDate: '—', latestIndex: 0, latestDate: '—' };
    }
    let peak = liveAllTime[0];
    for (const pt of liveAllTime) {
      if (pt.index > peak.index) peak = pt;
    }
    const latest = liveAllTime[liveAllTime.length - 1];
    return {
      peakIndex: peak.index,
      peakDate: peak.date,
      latestIndex: latest.index,
      latestDate: latest.date
    };
  }, [liveAllTime]);

  return (
    <div className="w-full bg-[#0a0c10] border border-stone-800 rounded-xl p-4 shadow-2xl space-y-5 text-stone-200 font-sans">
      {/* Top Banner */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-3 border-b border-stone-800">
        <div>
          <div className="flex items-center gap-2 mb-1 font-mono">
            <History className="w-4 h-4 text-sky-400" />
            <span className="text-xs font-bold text-sky-400 uppercase tracking-wider">
              NEPSE Benchmark History (1993 – Present)
            </span>
          </div>
          <p className="text-xs text-stone-400">
            Verified NEPSE Composite Index timeline from base floor inception (100 points in 1993/94) through synchronized daily market archives.
          </p>
        </div>

        {/* Top Key Stats */}
        <div className="flex items-center gap-3 flex-wrap text-xs font-mono">
          <div className="px-3 py-1.5 rounded bg-stone-900 border border-stone-800">
            <span className="text-stone-400 mr-2">Inception Base:</span>
            <span className="text-white font-bold tabular-nums">100.0 (1993/94)</span>
          </div>
          <div className="px-3 py-1.5 rounded bg-stone-900 border border-stone-800">
            <span className="text-stone-400 mr-2">Series Peak:</span>
            <span className="text-emerald-400 font-bold tabular-nums">
              {stats.peakIndex > 0 ? `${stats.peakIndex.toLocaleString(undefined, { maximumFractionDigits: 2 })} (${stats.peakDate})` : '—'}
            </span>
          </div>
          <div className="px-3 py-1.5 rounded bg-stone-900 border border-stone-800">
            <span className="text-stone-400 mr-2">Latest Close:</span>
            <span className="text-sky-400 font-bold tabular-nums">
              {stats.latestIndex > 0 ? `${stats.latestIndex.toLocaleString(undefined, { maximumFractionDigits: 2 })} (${stats.latestDate})` : '—'}
            </span>
          </div>
        </div>
      </div>

      {/* Benchmark Area Chart */}
      <div className="p-4 bg-stone-950/90 border border-stone-800 rounded-lg space-y-2 font-mono">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-stone-800/80 text-xs">
          <span className="font-bold text-white flex items-center gap-2 font-sans">
            <TrendingUp className="w-4 h-4 text-sky-400" />
            <span>NEPSE Index Benchmark &amp; Daily Turnover ({chartSpan === '33Y' ? 'Multi-Decade All-Time' : 'Recent 5-Year Cycle'})</span>
          </span>

          <div className="flex items-center gap-1 p-0.5 bg-stone-900 rounded border border-stone-800">
            <button
              onClick={() => setChartSpan('33Y')}
              className={`px-2.5 py-1 rounded text-[11px] font-bold transition-all whitespace-nowrap shrink-0 ${
                chartSpan === '33Y' ? 'bg-sky-500 text-black' : 'text-stone-400 hover:text-white'
              }`}
            >
              All-Time Series
            </button>
            <button
              onClick={() => setChartSpan('5Y')}
              className={`px-2.5 py-1 rounded text-[11px] font-bold transition-all whitespace-nowrap shrink-0 ${
                chartSpan === '5Y' ? 'bg-sky-500 text-black' : 'text-stone-400 hover:text-white'
              }`}
            >
              5-Yr Recent
            </button>
          </div>
        </div>

        <div className="w-full h-[280px]">
          {isLoading && chartSeries.length === 0 ? (
            <div className="h-full flex items-center justify-center text-xs text-stone-400 gap-2">
              <RefreshCw className="w-4 h-4 animate-spin text-sky-400" />
              <span>Loading NEPSE index history...</span>
            </div>
          ) : chartSeries.length === 0 ? (
            <div className="h-full flex items-center justify-center text-xs text-stone-500">
              No synchronized NEPSE index points available. Trigger Sync in the top bar.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={chartSeries} margin={{ top: 10, right: 10, left: -10, bottom: 0 }}>
                <defs>
                  <linearGradient id="indexGradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#0284c7" stopOpacity={0.4} />
                    <stop offset="95%" stopColor="#0284c7" stopOpacity={0.0} />
                  </linearGradient>
                </defs>
                <XAxis dataKey="date" stroke="#78716c" fontSize={11} fontFamily="monospace" />
                <YAxis yAxisId="left" domain={['auto', 'auto']} stroke="#78716c" fontSize={11} fontFamily="monospace" />
                <YAxis yAxisId="right" orientation="right" stroke="#10b981" fontSize={10} fontFamily="monospace" unit="A" />
                <Tooltip
                  contentStyle={{ backgroundColor: '#0c0e12', borderColor: '#27272a', borderRadius: '8px', fontSize: '12px' }}
                  formatter={(val: any, name: string) => [
                    name === 'index' ? `${val} Points` : `रू ${val} Arba`,
                    name === 'index' ? 'NEPSE Index' : 'Turnover'
                  ]}
                />
                <Area yAxisId="left" type="monotone" dataKey="index" stroke="#38bdf8" strokeWidth={2} fillOpacity={1} fill="url(#indexGradient)" isAnimationActive={false} />
                <Bar yAxisId="right" dataKey="volumeArba" fill="#10b981" opacity={0.3} radius={[2, 2, 0, 0]} isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      {/* Historical Milestones Timeline Grid */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 font-mono text-xs">
          <span className="font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
            <Calendar className="w-4 h-4 text-amber-400" />
            <span>Structural &amp; Market Milestones</span>
          </span>

          <div className="flex items-center gap-1 p-1 bg-stone-900 rounded border border-stone-800">
            {(['ALL', 'BULL_PEAK', 'BEAR_TROUGH', 'INFRASTRUCTURE', 'REGULATORY'] as const).map((cat) => (
              <button
                key={cat}
                onClick={() => setSelectedCategory(cat)}
                className={`px-2.5 py-0.5 rounded text-[11px] font-bold uppercase transition-colors whitespace-nowrap shrink-0 ${
                  selectedCategory === cat ? 'bg-amber-500 text-black' : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                {cat === 'BULL_PEAK' ? 'Bull Peaks' : cat === 'BEAR_TROUGH' ? 'Bears' : cat === 'INFRASTRUCTURE' ? 'Tech/Infra' : cat === 'REGULATORY' ? 'Policy' : 'All'}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {filteredMilestones.map((m) => {
            const isSelected = selectedMilestone?.year === m.year && selectedMilestone?.eventName === m.eventName;
            return (
              <div
                key={`${m.year}-${m.eventName}`}
                onClick={() => setSelectedMilestone(m)}
                className={`p-3.5 rounded-lg border cursor-pointer transition-all space-y-2 font-mono ${
                  isSelected
                    ? 'bg-amber-950/20 border-amber-500/60 shadow-lg'
                    : 'bg-stone-950/80 border-stone-800 hover:border-stone-700'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="px-2 py-0.5 rounded bg-stone-900 border border-stone-800 text-amber-300 font-bold text-xs">
                    {m.year}
                  </span>
                  <span
                    className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded ${
                      m.category === 'BULL_PEAK'
                        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                        : m.category === 'BEAR_TROUGH'
                        ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                        : 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                    }`}
                  >
                    {m.category.replace('_', ' ')}
                  </span>
                </div>

                <h4 className="font-bold text-white text-xs font-sans">{m.eventName}</h4>

                <div className="flex items-center justify-between text-xs pt-1 border-t border-stone-800/80">
                  <span className="text-stone-400">Index Level:</span>
                  <span className="font-bold text-sky-400 tabular-nums">{m.indexLevel} Points</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Selected Milestone Dossier Inspector */}
      {selectedMilestone && (
        <div className="p-4 bg-stone-950 border border-amber-500/40 rounded-lg space-y-2 font-sans">
          <div className="flex items-center justify-between pb-2 border-b border-stone-800 font-mono">
            <div className="flex items-center gap-2">
              <Award className="w-4 h-4 text-amber-400" />
              <h3 className="font-bold text-white text-sm">
                {selectedMilestone.year} - {selectedMilestone.eventName}
              </h3>
            </div>
            <span className="text-xs text-stone-400">Date: {selectedMilestone.date}</span>
          </div>

          <p className="text-xs text-stone-300 leading-relaxed font-sans">{selectedMilestone.description}</p>
        </div>
      )}
    </div>
  );
};
