import React, { useEffect, useRef, useState } from 'react';
import {
  createChart,
  createSeriesMarkers,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  IChartApi,
  ISeriesApi,
  ISeriesMarkersPluginApi,
  SeriesMarker,
  Time
} from 'lightweight-charts';
import { RotateCcw, CandlestickChart } from 'lucide-react';
import type { BacktestCandleBar, BacktestTradeRecord } from '../../types/researchAndStrategy';

interface Props {
  symbol: string;
  candles: BacktestCandleBar[];
  trades: BacktestTradeRecord[];
  selectedTradeId?: number | null;
}

export const StrategyTradeReplayChart: React.FC<Props> = ({
  symbol,
  candles,
  trades,
  selectedTradeId = null
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const markersPluginRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);

  const [hoveredBar, setHoveredBar] = useState<{
    time: string;
    open: number;
    high: number;
    low: number;
    close: number;
  } | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = createChart(el, {
      width: el.clientWidth || 720,
      height: 410,
      layout: {
        background: { type: ColorType.Solid, color: '#090b0e' },
        textColor: '#a8a29e',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
        fontSize: 11
      },
      grid: {
        vertLines: { color: '#1c1917' },
        horzLines: { color: '#1c1917' }
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: '#38bdf8', width: 1, style: 2, labelBackgroundColor: '#0c4a6e' },
        horzLine: { color: '#38bdf8', width: 1, style: 2, labelBackgroundColor: '#0c4a6e' }
      },
      rightPriceScale: {
        borderColor: '#292524',
        scaleMargins: { top: 0.08, bottom: 0.12 }
      },
      timeScale: {
        borderColor: '#292524',
        timeVisible: true,
        secondsVisible: false
      },
      handleScroll: true,
      handleScale: true
    });

    const series = chart.addSeries(CandlestickSeries, {
      upColor: '#10b981',
      downColor: '#f43f5e',
      borderUpColor: '#10b981',
      borderDownColor: '#f43f5e',
      wickUpColor: '#10b981',
      wickDownColor: '#f43f5e'
    });

    const markersPlugin = createSeriesMarkers(series, []);

    chartRef.current = chart;
    candleSeriesRef.current = series;
    markersPluginRef.current = markersPlugin;

    chart.subscribeCrosshairMove((param) => {
      if (!param.time || !param.seriesData) {
        setHoveredBar(null);
        return;
      }
      const bar = param.seriesData.get(series) as
        | { open: number; high: number; low: number; close: number }
        | undefined;
      if (bar) {
        setHoveredBar({
          time: String(param.time),
          open: bar.open,
          high: bar.high,
          low: bar.low,
          close: bar.close
        });
      }
    });

    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry || !chartRef.current) return;
      chartRef.current.applyOptions({
        width: Math.max(320, Math.floor(entry.contentRect.width))
      });
    });
    resizeObserver.observe(el);

    return () => {
      resizeObserver.disconnect();
      markersPlugin.detach();
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      markersPluginRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!candleSeriesRef.current || !markersPluginRef.current || !chartRef.current) return;

    const dedupMap = new Map<string, BacktestCandleBar>();
    for (const c of candles) {
      if (!c.time) continue;
      dedupMap.set(c.time, c);
    }
    const sortedCandles = Array.from(dedupMap.values()).sort((a, b) =>
      a.time.localeCompare(b.time)
    );

    candleSeriesRef.current.setData(
      sortedCandles.map((c) => ({
        time: c.time as Time,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close
      }))
    );

    const candleTimeSet = new Set(sortedCandles.map((c) => c.time));
    const markers: SeriesMarker<Time>[] = [];

    for (const trade of trades) {
      const isFocused = selectedTradeId !== null && trade.id === selectedTradeId;
      if (candleTimeSet.has(trade.entryDate)) {
        markers.push({
          time: trade.entryDate as Time,
          position: 'belowBar',
          color: isFocused ? '#38bdf8' : '#10b981',
          shape: 'arrowUp',
          text: `BUY #${trade.id} @ ${trade.entryPrice.toFixed(0)}`,
          size: isFocused ? 2 : 1
        });
      }
      if (candleTimeSet.has(trade.exitDate)) {
        const win = trade.netPnlNpr >= 0;
        markers.push({
          time: trade.exitDate as Time,
          position: 'aboveBar',
          color: isFocused ? '#f59e0b' : win ? '#34d399' : '#f43f5e',
          shape: 'arrowDown',
          text: `SELL #${trade.id} (${trade.returnPct >= 0 ? '+' : ''}${trade.returnPct.toFixed(1)}%)`,
          size: isFocused ? 2 : 1
        });
      }
    }

    markers.sort((a, b) => String(a.time).localeCompare(String(b.time)));
    markersPluginRef.current.setMarkers(markers);

    if (sortedCandles.length > 0 && selectedTradeId === null) {
      chartRef.current.timeScale().fitContent();
    }
  }, [candles, trades, selectedTradeId]);

  // Focus range when user clicks a specific trade row in the ledger
  useEffect(() => {
    if (selectedTradeId === null || !chartRef.current || candles.length === 0) return;
    const target = trades.find((t) => t.id === selectedTradeId);
    if (!target) return;

    const times = candles.map((c) => c.time);
    const entryIdx = times.indexOf(target.entryDate);
    const exitIdx = times.indexOf(target.exitDate);
    if (entryIdx === -1) return;

    const fromIdx = Math.max(0, entryIdx - 12);
    const toIdx = Math.min(candles.length - 1, (exitIdx === -1 ? entryIdx : exitIdx) + 12);
    if (toIdx > fromIdx) {
      chartRef.current.timeScale().setVisibleLogicalRange({
        from: fromIdx,
        to: toIdx
      });
    }
  }, [selectedTradeId, trades, candles]);

  const handleResetView = () => {
    chartRef.current?.timeScale().fitContent();
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] font-mono">
        <div className="flex items-center gap-2 text-stone-300">
          <CandlestickChart className="w-3.5 h-3.5 text-sky-400" />
          <span className="font-bold text-white">{symbol} Trade Execution Replay</span>
          <span className="text-stone-500">·</span>
          <span className="text-stone-400 tabular-nums">{trades.length} executed round-trips</span>
        </div>

        <div className="flex items-center gap-3">
          {hoveredBar && (
            <div className="hidden sm:flex items-center gap-2 text-[10px] text-stone-300 tabular-nums bg-stone-900 px-2 py-0.5 rounded border border-stone-800">
              <span className="text-stone-400">{hoveredBar.time}</span>
              <span>O: {hoveredBar.open.toFixed(1)}</span>
              <span>H: {hoveredBar.high.toFixed(1)}</span>
              <span>L: {hoveredBar.low.toFixed(1)}</span>
              <span className="font-bold text-white">C: {hoveredBar.close.toFixed(1)}</span>
            </div>
          )}
          <button
            type="button"
            onClick={handleResetView}
            className="px-2 py-1 rounded bg-stone-900 hover:bg-stone-800 border border-stone-800 text-stone-300 hover:text-white flex items-center gap-1 cursor-pointer transition-colors"
            title="Reset zoom to full test window"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Fit Range</span>
          </button>
        </div>
      </div>

      <div className="rounded-lg border border-stone-800 overflow-hidden bg-[#090b0e]">
        <div ref={containerRef} className="w-full h-[410px]" />
      </div>
    </div>
  );
};
