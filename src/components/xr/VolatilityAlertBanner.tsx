import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Bell,
  BellRing,
  AlertTriangle,
  X,
  Volume2,
  VolumeX,
  SlidersHorizontal,
  TrendingUp,
  TrendingDown,
  CheckCircle2,
  GitBranch
} from 'lucide-react';
import { NepseStock } from '../../data/nepseData';
import { useMarketSnapshot } from '../../services/marketDataService';
import { spatialAudio } from '../../utils/spatialAudio';
import { useDeepDive } from '../../context/DeepDiveContext';

export const DEFAULT_INTRADAY_VOLATILITY_THRESHOLD = 3.0; // % intraday swing / move threshold
const THRESHOLD_PRESETS = [1.5, 2.0, 3.0, 5.0, 7.5];

export interface IntradayVolatilityAlert {
  id: string;
  symbol: string;
  volatilityPercent: number;
  thresholdPercent: number;
  high: number;
  low: number;
  ltp: number;
  changePercent: number;
  timestamp: string;
  asOfDate: string;
  severity: 'HIGH' | 'CRITICAL';
}

interface Props {
  stock: NepseStock;
}

export const VolatilityAlertBanner: React.FC<Props> = ({ stock }) => {
  const { stocks: snapshotStocks, asOfDate, isCurrentSession } = useMarketSnapshot();
  const { openVolatilityAlertDeepDive } = useDeepDive();

  const [threshold, setThreshold] = useState<number>(DEFAULT_INTRADAY_VOLATILITY_THRESHOLD);
  const [showThresholdConfig, setShowThresholdConfig] = useState(false);
  const [soundAlerts, setSoundAlerts] = useState(true);
  const [dismissedKeys, setDismissedKeys] = useState<Set<string>>(new Set());
  const [alertHistory, setAlertHistory] = useState<IntradayVolatilityAlert[]>([]);

  const lastChimedKeyRef = useRef<string | null>(null);

  // Reconcile incoming stock prop with active snapshot from useMarketSnapshot()
  const activeStock = useMemo(() => {
    const fromSnapshot = snapshotStocks.find((s) => s.symbol === stock.symbol);
    if (!fromSnapshot) return stock;
    // Prefer whichever has newer intraday range/ltp updates while preserving snapshot alignment
    if (isCurrentSession && (stock.ltp !== fromSnapshot.ltp || stock.high !== fromSnapshot.high || stock.low !== fromSnapshot.low)) {
      return stock;
    }
    return fromSnapshot;
  }, [snapshotStocks, stock, isCurrentSession]);

  // Compute intraday volatility metrics
  const volatilityMetrics = useMemo(() => {
    const base = activeStock.previousClose > 0 ? activeStock.previousClose : activeStock.ltp || 1;
    const intradayRangePct = activeStock.high >= activeStock.low
      ? ((activeStock.high - activeStock.low) / base) * 100
      : 0;
    const absMovePct = Math.abs(activeStock.changePercent);
    const effectiveVolatilityPct = Math.round(Math.max(intradayRangePct, absMovePct) * 100) / 100;

    return {
      intradayRangePct: Math.round(intradayRangePct * 100) / 100,
      absMovePct: Math.round(absMovePct * 100) / 100,
      effectiveVolatilityPct
    };
  }, [activeStock]);

  const isBreached = volatilityMetrics.effectiveVolatilityPct > threshold;
  const breachKey = `${activeStock.symbol}_${threshold}_${asOfDate}`;
  const isDismissed = dismissedKeys.has(breachKey);

  // Trigger notification record & spatial chime on threshold breach
  useEffect(() => {
    if (!isBreached) return;

    const severity: 'HIGH' | 'CRITICAL' =
      volatilityMetrics.effectiveVolatilityPct >= threshold * 1.6 ? 'CRITICAL' : 'HIGH';

    const newAlert: IntradayVolatilityAlert = {
      id: `${breachKey}_${Date.now()}`,
      symbol: activeStock.symbol,
      volatilityPercent: volatilityMetrics.effectiveVolatilityPct,
      thresholdPercent: threshold,
      high: activeStock.high,
      low: activeStock.low,
      ltp: activeStock.ltp,
      changePercent: activeStock.changePercent,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      asOfDate: asOfDate || 'Latest',
      severity
    };

    setAlertHistory((prev) => {
      const latestSame = prev[0];
      if (
        latestSame &&
        latestSame.symbol === newAlert.symbol &&
        latestSame.thresholdPercent === newAlert.thresholdPercent &&
        Math.abs(latestSame.volatilityPercent - newAlert.volatilityPercent) < 0.05
      ) {
        return prev;
      }
      return [newAlert, ...prev].slice(0, 6);
    });

    if (soundAlerts && lastChimedKeyRef.current !== breachKey) {
      lastChimedKeyRef.current = breachKey;
      spatialAudio.playTransition();
    }
  }, [
    isBreached,
    breachKey,
    activeStock.symbol,
    activeStock.high,
    activeStock.low,
    activeStock.ltp,
    activeStock.changePercent,
    volatilityMetrics.effectiveVolatilityPct,
    threshold,
    asOfDate,
    soundAlerts
  ]);

  const handleDismiss = () => {
    setDismissedKeys((prev) => {
      const next = new Set(prev);
      next.add(breachKey);
      return next;
    });
  };

  const handleThresholdSelect = (val: number) => {
    setThreshold(val);
    setDismissedKeys((prev) => {
      const next = new Set(prev);
      next.delete(`${activeStock.symbol}_${val}_${asOfDate}`);
      return next;
    });
  };

  const isCritical = volatilityMetrics.effectiveVolatilityPct >= threshold * 1.6;
  const isUp = activeStock.changePercent >= 0;

  return (
    <div className="space-y-2" role="region" aria-label="Intraday Volatility Notification System">
      {/* Triggered Intraday Volatility Notification Banner */}
      {isBreached && !isDismissed ? (
        <div
          role="alert"
          className={`rounded-xl p-3 border backdrop-blur-sm transition-all animate-in fade-in duration-200 ${
            isCritical
              ? 'bg-rose-950/60 border-rose-500/60 shadow-lg shadow-rose-950/40'
              : 'bg-amber-950/50 border-amber-500/50 shadow-lg shadow-amber-950/30'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2.5">
              <div
                className={`mt-0.5 p-1.5 rounded-lg border shrink-0 ${
                  isCritical
                    ? 'bg-rose-500/20 border-rose-400/40 text-rose-300'
                    : 'bg-amber-500/20 border-amber-400/40 text-amber-300'
                }`}
              >
                <BellRing className="w-4 h-4" />
              </div>

              <div className="space-y-1">
                <div className="flex items-center flex-wrap gap-1.5">
                  <span
                    className={`text-[10px] font-mono font-bold uppercase tracking-wider px-1.5 py-0.5 rounded border ${
                      isCritical
                        ? 'bg-rose-500/20 text-rose-200 border-rose-400/40'
                        : 'bg-amber-500/20 text-amber-200 border-amber-400/40'
                    }`}
                  >
                    {isCritical ? 'Critical Volatility Alert' : 'Volatility Threshold Exceeded'}
                  </span>
                  <span className="text-[10px] font-mono text-stone-400">
                    {activeStock.symbol} · As of {asOfDate}
                  </span>
                </div>

                <p className="text-xs text-stone-100 font-sans leading-snug">
                  Intraday volatility at{' '}
                  <span className={`font-mono font-bold tabular-nums ${isCritical ? 'text-rose-300' : 'text-amber-300'}`}>
                    {volatilityMetrics.effectiveVolatilityPct.toFixed(2)}%
                  </span>{' '}
                  exceeded the <span className="font-mono font-semibold text-white">{threshold.toFixed(1)}%</span> threshold.
                </p>

                <div className="flex items-center flex-wrap gap-3 text-[11px] font-mono text-stone-300 pt-0.5">
                  <span className="tabular-nums">
                    Range: <strong className="text-white">रू {activeStock.low.toFixed(1)}–{activeStock.high.toFixed(1)}</strong> ({volatilityMetrics.intradayRangePct.toFixed(2)}%)
                  </span>
                  <span className={`inline-flex items-center gap-0.5 tabular-nums font-semibold ${isUp ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {isUp ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
                    {isUp ? '+' : ''}{activeStock.changePercent.toFixed(2)}%
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() =>
                  openVolatilityAlertDeepDive({
                    symbol: activeStock.symbol,
                    name: activeStock.name,
                    sector: activeStock.sector,
                    ltp: activeStock.ltp,
                    changePercent: activeStock.changePercent,
                    low: activeStock.low,
                    high: activeStock.high,
                    volatilityPercent: volatilityMetrics.effectiveVolatilityPct,
                    thresholdPercent: threshold
                  })
                }
                className="px-2 py-1 rounded-md bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/45 text-sky-300 text-[10px] font-mono font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                title="Explain intraday swing risk in plain English"
              >
                <GitBranch className="w-3 h-3" />
                <span>Explain</span>
              </button>
              <button
                onClick={() => setShowThresholdConfig((v) => !v)}
                className="p-1 rounded-md text-stone-400 hover:text-white hover:bg-stone-800/70 transition-colors cursor-pointer"
                title="Configure Volatility Threshold"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => setSoundAlerts((v) => !v)}
                className="p-1 rounded-md text-stone-400 hover:text-white hover:bg-stone-800/70 transition-colors cursor-pointer"
                title={soundAlerts ? 'Mute Alert Chime' : 'Enable Alert Chime'}
              >
                {soundAlerts ? <Volume2 className="w-3.5 h-3.5 text-amber-300" /> : <VolumeX className="w-3.5 h-3.5" />}
              </button>
              <button
                onClick={handleDismiss}
                className="p-1 rounded-md text-stone-400 hover:text-white hover:bg-stone-800/70 transition-colors cursor-pointer"
                title="Dismiss Notification"
                aria-label="Dismiss Volatility Notification"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      ) : (
        /* Compact Standby / Dismissed Volatility Monitor Bar */
        <div className="rounded-xl px-3 py-2 bg-stone-900/50 border border-stone-800/80 flex items-center justify-between text-[11px] font-mono">
          <div className="flex items-center gap-2 text-stone-300">
            {isBreached ? (
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            )}
            <span>
              Intraday Swing:{' '}
              <strong className={`tabular-nums ${isBreached ? 'text-amber-300' : 'text-emerald-400'}`}>
                {volatilityMetrics.effectiveVolatilityPct.toFixed(2)}%
              </strong>
            </span>
            <span className="text-stone-600">|</span>
            <span className="text-stone-400 tabular-nums">Alert &gt; {threshold.toFixed(1)}%</span>
          </div>

          <div className="flex items-center gap-1.5">
            {isBreached && isDismissed && (
              <button
                onClick={() =>
                  setDismissedKeys((prev) => {
                    const next = new Set(prev);
                    next.delete(breachKey);
                    return next;
                  })
                }
                className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 hover:bg-amber-500/25 text-[10px] cursor-pointer"
              >
                Show Alert
              </button>
            )}
            <button
              onClick={() => setShowThresholdConfig((v) => !v)}
              className="px-2 py-0.5 rounded bg-stone-850 hover:bg-stone-800 text-stone-300 border border-stone-700/70 flex items-center gap-1 text-[10px] cursor-pointer"
              title="Adjust Intraday Volatility Alert Threshold"
            >
              <Bell className="w-3 h-3 text-sky-400" />
              <span>Threshold</span>
            </button>
          </div>
        </div>
      )}

      {/* Expandable Threshold Configurator & Recent Alert Log */}
      {showThresholdConfig && (
        <div className="rounded-xl p-3 bg-stone-950/90 border border-stone-800 space-y-2.5 text-xs font-mono">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-stone-300 uppercase tracking-wider">
              Intraday Volatility Alert Threshold
            </span>
            <span className="text-[10px] text-stone-500">Triggered via NEPSE Snapshot Feed</span>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {THRESHOLD_PRESETS.map((preset) => (
              <button
                key={preset}
                onClick={() => handleThresholdSelect(preset)}
                className={`px-2.5 py-1 rounded-md text-[11px] border transition-colors cursor-pointer tabular-nums ${
                  threshold === preset
                    ? 'bg-sky-500/20 text-sky-300 border-sky-500/50 font-bold'
                    : 'bg-stone-900 text-stone-400 border-stone-800 hover:text-stone-200'
                }`}
              >
                {preset.toFixed(1)}%
              </button>
            ))}
          </div>

          {alertHistory.length > 0 && (
            <div className="pt-2 border-t border-stone-800/80 space-y-1">
              <div className="text-[10px] text-stone-400 uppercase">Recent Session Triggers</div>
              <div className="max-h-24 overflow-y-auto space-y-1">
                {alertHistory.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between text-[10px] px-2 py-1 rounded bg-stone-900/70 border border-stone-800/60"
                  >
                    <span className="text-stone-200 font-bold">
                      {item.symbol} · {item.volatilityPercent.toFixed(2)}% (&gt;{item.thresholdPercent.toFixed(1)}%)
                    </span>
                    <span className="text-stone-500 tabular-nums">{item.timestamp}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
