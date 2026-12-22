import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import {
  createChart,
  IChartApi,
  ISeriesApi,
  ColorType,
  CandlestickData,
  BarData,
  LineData,
  HistogramData,
  Time,
  CandlestickSeries,
  BarSeries,
  LineSeries,
  HistogramSeries,
  AreaSeries,
  BaselineSeries,
  CrosshairMode,
  PriceScaleMode,
  LineStyle,
  Logical,
  LogicalRange
} from 'lightweight-charts';
import { NepseStock } from '../../data/nepseData';
import {
  Maximize2,
  Minimize2,
  Sliders,
  RefreshCw,
  Check,
  X,
  MousePointer,
  TrendingUp,
  Minus,
  MoveVertical,
  ArrowUpRight,
  Columns,
  Ruler,
  Square,
  Type,
  Undo2,
  Trash2,
  Camera,
  Magnet,
  Lock,
  GitCompare,
  Eye,
  EyeOff
} from 'lucide-react';
import { useEscapeToClose, useClickOutside } from '../../hooks/useOverlayDismiss';
import { PriceAdjustmentMode } from '../../utils/priceAdjuster';
import {
  fetchBackendTechnicalSeries,
  TechnicalSeriesPayload,
  TechnicalTimeFrame
} from '../../services/quantMathClient';

export type TimeFrame = TechnicalTimeFrame;
export type ChartStyle =
  | 'Candlestick'
  | 'Hollow'
  | 'HeikinAshi'
  | 'Bars'
  | 'Line'
  | 'Baseline'
  | 'Area';

export type ScaleModeType = 'Normal' | 'Logarithmic' | 'Percentage';

export type DrawingToolType =
  | 'cursor'
  | 'trendline'
  | 'ray'
  | 'hline'
  | 'vline'
  | 'fib'
  | 'channel'
  | 'ruler'
  | 'box'
  | 'text';

export interface IndicatorConfig {
  sma20: boolean;
  sma50: boolean;
  sma200: boolean;
  ema9: boolean;
  ema20: boolean;
  ema50: boolean;
  vwap: boolean;
  bollingerBands: boolean;
  superTrend: boolean;
  volume: boolean;
  rsi: boolean;
  macd: boolean;
  atr: boolean;
}

interface ChartPoint {
  logical: number;
  price: number;
}

interface ChartDrawing {
  id: string;
  tool: Exclude<DrawingToolType, 'cursor'>;
  p1: ChartPoint;
  p2?: ChartPoint;
  p3?: ChartPoint;
  label?: string;
  color: string;
}

interface Props {
  stock: NepseStock;
  allStocks?: NepseStock[];
  onSelectSymbol?: (symbol: string) => void;
  height?: number;
  initialTimeFrame?: TimeFrame;
  onTimeFrameChange?: (tf: TimeFrame) => void;
  adjustmentMode?: PriceAdjustmentMode;
  onAdjustmentModeChange?: (mode: PriceAdjustmentMode) => void;
  showDrawingToolbar?: boolean;
}

const FIB_LEVELS = [
  { ratio: 0, label: '0%', color: '#94a3b8' },
  { ratio: 0.236, label: '23.6%', color: '#38bdf8' },
  { ratio: 0.382, label: '38.2%', color: '#22c55e' },
  { ratio: 0.5, label: '50.0%', color: '#f59e0b' },
  { ratio: 0.618, label: '61.8%', color: '#eab308' },
  { ratio: 0.786, label: '78.6%', color: '#fb7185' },
  { ratio: 1, label: '100%', color: '#94a3b8' }
];

const DRAWING_STORAGE_PREFIX = 'nepse_tv_drawings_v1_';

function loadDrawings(symbol: string): ChartDrawing[] {
  try {
    const raw = localStorage.getItem(`${DRAWING_STORAGE_PREFIX}${symbol.toUpperCase()}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveDrawings(symbol: string, drawings: ChartDrawing[]) {
  try {
    localStorage.setItem(`${DRAWING_STORAGE_PREFIX}${symbol.toUpperCase()}`, JSON.stringify(drawings));
  } catch {
    // ignore quota errors
  }
}

export const TradingViewCandlestickChart: React.FC<Props> = ({
  stock,
  allStocks = [],
  onSelectSymbol,
  height = 460,
  initialTimeFrame = '1D',
  onTimeFrameChange,
  adjustmentMode: controlledAdjMode,
  onAdjustmentModeChange,
  showDrawingToolbar = true
}) => {
  const symbol = stock.symbol.toUpperCase();
  const chartContainerRef = useRef<HTMLDivElement>(null);
  const svgOverlayRef = useRef<SVGSVGElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const mainSeriesRef = useRef<ISeriesApi<any> | null>(null);
  const activeSeriesRef = useRef<ISeriesApi<any>[]>([]);

  const indicatorsMenuRef = useRef<HTMLDivElement>(null);
  const compareMenuRef = useRef<HTMLDivElement>(null);

  const [timeframe, setTimeframe] = useState<TimeFrame>(initialTimeFrame);
  const [chartStyle, setChartStyle] = useState<ChartStyle>('Candlestick');
  const [scaleMode, setScaleMode] = useState<ScaleModeType>('Normal');
  const [autoScale, setAutoScale] = useState<boolean>(true);
  const [magnetCrosshair, setMagnetCrosshair] = useState<boolean>(true);
  const [localAdjMode, setLocalAdjMode] = useState<PriceAdjustmentMode>('adjusted');
  const adjustmentMode = controlledAdjMode ?? localAdjMode;

  const [compareSymbol, setCompareSymbol] = useState<string | null>(null);
  const [compareSearch, setCompareSearch] = useState('');
  const [showCompareMenu, setShowCompareMenu] = useState(false);

  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [showIndicatorsMenu, setShowIndicatorsMenu] = useState<boolean>(false);
  const [manualSyncTick, setManualSyncTick] = useState<number>(0);

  // Frozen technical dataset loaded from Backend TypeScript Math API
  const [seriesPayload, setSeriesPayload] = useState<TechnicalSeriesPayload | null>(null);
  const [isFetchingSeries, setIsFetchingSeries] = useState<boolean>(false);
  const [fetchError, setFetchError] = useState<string | null>(null);

  // Persistent Zoom/Pan Tracking
  const lastFittedKeyRef = useRef<string>('');
  const pendingZoomPresetRef = useRef<'FIT' | number | null>(null);

  // Interactive Drawing State
  const [activeTool, setActiveTool] = useState<DrawingToolType>('cursor');
  const [drawings, setDrawings] = useState<ChartDrawing[]>(() => loadDrawings(symbol));
  const [drawingsVisible, setDrawingsVisible] = useState<boolean>(true);
  const [draftPoints, setDraftPoints] = useState<ChartPoint[]>([]);
  const [previewPoint, setPreviewPoint] = useState<ChartPoint | null>(null);
  const [pendingTextAnchor, setPendingTextAnchor] = useState<ChartPoint | null>(null);
  const [textInputVal, setTextInputVal] = useState<string>('');
  const [, setCoordTick] = useState<number>(0);

  const [indicators, setIndicators] = useState<IndicatorConfig>({
    sma20: true,
    sma50: false,
    sma200: false,
    ema9: false,
    ema20: true,
    ema50: false,
    vwap: false,
    bollingerBands: false,
    superTrend: false,
    volume: true,
    rsi: false,
    macd: false,
    atr: false
  });

  const [hoverDetail, setHoverDetail] = useState<{
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
    change: number;
    changePct: number;
    timeStr: string;
    sma20?: number;
    ema20?: number;
    rsi14?: number;
    macd?: number;
    atr14?: number;
  } | null>(null);

  useClickOutside(indicatorsMenuRef, showIndicatorsMenu, () => setShowIndicatorsMenu(false));
  useClickOutside(compareMenuRef, showCompareMenu, () => setShowCompareMenu(false));
  useEscapeToClose(isFullscreen, () => setIsFullscreen(false));
  useEscapeToClose(showIndicatorsMenu, () => setShowIndicatorsMenu(false));
  useEscapeToClose(showCompareMenu, () => setShowCompareMenu(false));

  // Sync drawings per symbol cleanly
  useEffect(() => {
    setDrawings(loadDrawings(symbol));
    setDraftPoints([]);
    setPreviewPoint(null);
    setPendingTextAnchor(null);
  }, [symbol]);

  useEffect(() => {
    saveDrawings(symbol, drawings);
  }, [symbol, drawings]);

  useEffect(() => {
    if (initialTimeFrame) setTimeframe(initialTimeFrame);
  }, [initialTimeFrame]);

  // Cancel draft drawing on Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDraftPoints([]);
        setPreviewPoint(null);
        setPendingTextAnchor(null);
        setActiveTool('cursor');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Fetch immutable technical OHLCV + indicator payload from Backend TypeScript Math API
  // Note: NEVER triggers on live background stock object updates -> ZERO unwanted auto-refresh!
  useEffect(() => {
    const controller = new AbortController();
    setIsFetchingSeries(true);
    setFetchError(null);

    fetchBackendTechnicalSeries(
      {
        symbol,
        timeframe,
        adjustmentMode,
        compareSymbol,
        includeLive: manualSyncTick > 0
      },
      controller.signal
    )
      .then((payload) => {
        if (!controller.signal.aborted) {
          setSeriesPayload(payload);
          setIsFetchingSeries(false);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted && err?.name !== 'AbortError') {
          setFetchError(err?.message || 'Unable to load technical bars');
          setIsFetchingSeries(false);
        }
      });

    return () => controller.abort();
  }, [symbol, timeframe, adjustmentMode, compareSymbol, manualSyncTick]);

  const effectiveCandles = useMemo(() => {
    if (!seriesPayload) return [];
    return chartStyle === 'HeikinAshi' ? seriesPayload.heikinCandles : seriesPayload.candles;
  }, [seriesPayload, chartStyle]);

  const chartHeightPx = isFullscreen ? Math.max(460, (typeof window !== 'undefined' ? window.innerHeight : 820) - 135) : height;

  // 1. Initialize chart ONCE per container mount (updates size/options smoothly without destroying zoom)
  useEffect(() => {
    const container = chartContainerRef.current;
    if (!container) return;

    const chart = createChart(container, {
      width: container.clientWidth || 720,
      height: chartHeightPx,
      layout: {
        background: { type: ColorType.Solid, color: '#090b10' },
        textColor: '#94a3b8',
        panes: {
          separatorColor: '#1e293b',
          separatorHoverColor: '#38bdf8',
          enableResize: true
        }
      },
      grid: {
        vertLines: { color: 'rgba(30, 41, 59, 0.45)' },
        horzLines: { color: 'rgba(30, 41, 59, 0.45)' }
      },
      crosshair: {
        mode: CrosshairMode.Magnet,
        vertLine: {
          color: '#38bdf8',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#0f172a'
        },
        horzLine: {
          color: '#38bdf8',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#0f172a'
        }
      },
      rightPriceScale: {
        borderColor: '#1e293b',
        autoScale: true,
        mode: PriceScaleMode.Normal,
        scaleMargins: { top: 0.08, bottom: 0.08 }
      },
      leftPriceScale: {
        visible: false,
        borderColor: '#1e293b'
      },
      timeScale: {
        borderColor: '#1e293b',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 6,
        barSpacing: 7,
        minBarSpacing: 1.5
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: true
      },
      handleScale: {
        axisPressedMouseMove: true,
        mouseWheel: true,
        pinch: true
      }
    });

    chartRef.current = chart;

    const unsubRange = () => setCoordTick((t) => (t + 1) % 1000000);
    chart.timeScale().subscribeVisibleLogicalRangeChange(unsubRange);

    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry || !chartRef.current) return;
      const w = Math.floor(entry.contentRect.width);
      if (w > 0) {
        chartRef.current.applyOptions({ width: w });
        setCoordTick((t) => (t + 1) % 1000000);
      }
    });
    ro.observe(container);

    return () => {
      ro.disconnect();
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(unsubRange);
      activeSeriesRef.current = [];
      mainSeriesRef.current = null;
      chart.remove();
      chartRef.current = null;
    };
  }, []);

  // Update chart height, scale mode & crosshair options cleanly without resetting zoom
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const priceScaleEnum =
      scaleMode === 'Logarithmic'
        ? PriceScaleMode.Logarithmic
        : scaleMode === 'Percentage'
        ? PriceScaleMode.Percentage
        : PriceScaleMode.Normal;

    chart.applyOptions({
      height: chartHeightPx,
      crosshair: {
        mode: magnetCrosshair ? CrosshairMode.Magnet : CrosshairMode.Normal
      },
      rightPriceScale: {
        mode: priceScaleEnum,
        autoScale
      }
    });
    setCoordTick((t) => (t + 1) % 1000000);
  }, [chartHeightPx, scaleMode, autoScale, magnetCrosshair]);

  // 2. Populate/update series and multi-panes while STRICTLY preserving logical zoom range
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !seriesPayload) return;

    const datasetKey = `${seriesPayload.symbol}::${seriesPayload.timeframe}`;
    const shouldFitInitial =
      lastFittedKeyRef.current !== datasetKey || pendingZoomPresetRef.current === 'FIT';

    let savedRange: LogicalRange | null = null;
    if (!shouldFitInitial) {
      try {
        savedRange = chart.timeScale().getVisibleLogicalRange();
      } catch {
        savedRange = null;
      }
    }

    // Cleanly clear previous series and extra panes without destroying the chart container
    for (const s of activeSeriesRef.current) {
      try {
        chart.removeSeries(s);
      } catch {
        // ignore if already removed with pane
      }
    }
    activeSeriesRef.current = [];
    mainSeriesRef.current = null;

    const existingPanes = chart.panes();
    for (let idx = existingPanes.length - 1; idx >= 1; idx--) {
      try {
        chart.removePane(idx);
      } catch {
        // ignore pane cleanup error
      }
    }

    const addTracked = (s: ISeriesApi<any>): ISeriesApi<any> => {
      activeSeriesRef.current.push(s);
      return s;
    };

    const candles = effectiveCandles.map((c) => ({
      time: c.time as Time,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close
    }));

    // Main Series (Pane 0)
    let mainSeries: ISeriesApi<any>;
    if (chartStyle === 'Candlestick' || chartStyle === 'HeikinAshi') {
      mainSeries = addTracked(
        chart.addSeries(CandlestickSeries, {
          upColor: '#10b981',
          downColor: '#f43f5e',
          borderUpColor: '#10b981',
          borderDownColor: '#f43f5e',
          wickUpColor: '#10b981',
          wickDownColor: '#f43f5e'
        })
      );
      mainSeries.setData(candles as CandlestickData<Time>[]);
    } else if (chartStyle === 'Hollow') {
      mainSeries = addTracked(
        chart.addSeries(CandlestickSeries, {
          upColor: 'transparent',
          downColor: '#f43f5e',
          borderUpColor: '#10b981',
          borderDownColor: '#f43f5e',
          wickUpColor: '#10b981',
          wickDownColor: '#f43f5e'
        })
      );
      mainSeries.setData(candles as CandlestickData<Time>[]);
    } else if (chartStyle === 'Bars') {
      mainSeries = addTracked(
        chart.addSeries(BarSeries, {
          upColor: '#10b981',
          downColor: '#f43f5e',
          thinBars: false
        })
      );
      mainSeries.setData(candles as BarData<Time>[]);
    } else if (chartStyle === 'Line') {
      mainSeries = addTracked(
        chart.addSeries(LineSeries, {
          color: '#38bdf8',
          lineWidth: 2
        })
      );
      mainSeries.setData(candles.map((c) => ({ time: c.time, value: c.close })) as LineData<Time>[]);
    } else if (chartStyle === 'Baseline') {
      const baseVal = candles[0]?.close || stock.ltp || 0;
      mainSeries = addTracked(
        chart.addSeries(BaselineSeries, {
          baseValue: { type: 'price', price: baseVal },
          topLineColor: '#10b981',
          topFillColor1: 'rgba(16, 185, 129, 0.28)',
          topFillColor2: 'rgba(16, 185, 129, 0.02)',
          bottomLineColor: '#f43f5e',
          bottomFillColor1: 'rgba(244, 63, 94, 0.02)',
          bottomFillColor2: 'rgba(244, 63, 94, 0.28)'
        })
      );
      mainSeries.setData(candles.map((c) => ({ time: c.time, value: c.close })) as LineData<Time>[]);
    } else {
      mainSeries = addTracked(
        chart.addSeries(AreaSeries, {
          topColor: 'rgba(56, 189, 248, 0.36)',
          bottomColor: 'rgba(56, 189, 248, 0.02)',
          lineColor: '#38bdf8',
          lineWidth: 2
        })
      );
      mainSeries.setData(candles.map((c) => ({ time: c.time, value: c.close })) as LineData<Time>[]);
    }
    mainSeriesRef.current = mainSeries;

    // Optional Benchmark / Peer Compare Overlay on Left Axis (%)
    if (seriesPayload.compareSymbol && seriesPayload.compareSeries.length > 0) {
      chart.applyOptions({
        leftPriceScale: {
          visible: true,
          borderColor: '#334155',
          mode: PriceScaleMode.Normal
        }
      });
      const cmpSeries = addTracked(
        chart.addSeries(LineSeries, {
          color: '#facc15',
          lineWidth: 2,
          priceScaleId: 'left',
          title: `${seriesPayload.compareSymbol} %`
        })
      );
      cmpSeries.setData(
        seriesPayload.compareSeries.map((pt) => ({ time: pt.time as Time, value: pt.value }))
      );
    } else {
      chart.applyOptions({ leftPriceScale: { visible: false } });
    }

    // Price Overlay Indicators (Pane 0)
    const addOverlayLine = (
      enabled: boolean,
      pts: Array<{ time: string | number; value: number; color?: string }>,
      color: string,
      title: string,
      lineStyle: LineStyle = LineStyle.Solid
    ) => {
      if (!enabled || pts.length === 0) return;
      const s = addTracked(
        chart.addSeries(LineSeries, {
          color,
          lineWidth: 1,
          lineStyle,
          priceLineVisible: false,
          lastValueVisible: true,
          title
        })
      );
      s.setData(pts.map((p) => ({ time: p.time as Time, value: p.value, ...(p.color ? { color: p.color } : {}) })));
    };

    addOverlayLine(indicators.sma20, seriesPayload.sma20, '#f59e0b', 'SMA 20');
    addOverlayLine(indicators.sma50, seriesPayload.sma50, '#a855f7', 'SMA 50');
    addOverlayLine(indicators.sma200, seriesPayload.sma200, '#ef4444', 'SMA 200');
    addOverlayLine(indicators.ema9, seriesPayload.ema9, '#22d3ee', 'EMA 9');
    addOverlayLine(indicators.ema20, seriesPayload.ema20, '#38bdf8', 'EMA 20');
    addOverlayLine(indicators.ema50, seriesPayload.ema50, '#fb923c', 'EMA 50');
    addOverlayLine(indicators.vwap, seriesPayload.vwap, '#eab308', 'VWAP', LineStyle.Dashed);
    addOverlayLine(indicators.superTrend, seriesPayload.superTrend, '#10b981', 'SuperTrend');

    if (indicators.bollingerBands && seriesPayload.bollingerUpper.length > 0) {
      addOverlayLine(true, seriesPayload.bollingerUpper, 'rgba(56, 189, 248, 0.65)', 'BB Upper', LineStyle.Dashed);
      addOverlayLine(true, seriesPayload.bollingerLower, 'rgba(56, 189, 248, 0.65)', 'BB Lower', LineStyle.Dashed);
    }

    // Lower Dedicated Panes (True TradingView Multi-Pane Stack!)
    let nextPaneIdx = 1;

    if (indicators.volume && seriesPayload.volumes.length > 0) {
      const paneIdx = nextPaneIdx++;
      const volSeries = addTracked(
        chart.addSeries(
          HistogramSeries,
          {
            priceFormat: { type: 'volume' },
            priceLineVisible: false,
            title: 'Volume'
          },
          paneIdx
        )
      );
      volSeries.setData(
        seriesPayload.volumes.map((v) => ({
          time: v.time as Time,
          value: v.value,
          color: v.color
        })) as HistogramData<Time>[]
      );
      chart.panes()[paneIdx]?.setHeight(Math.max(58, Math.round(chartHeightPx * 0.16)));
    }

    if (indicators.rsi && seriesPayload.rsi14.length > 0) {
      const paneIdx = nextPaneIdx++;
      const rsiSeries = addTracked(
        chart.addSeries(
          LineSeries,
          {
            color: '#c084fc',
            lineWidth: 2,
            priceLineVisible: false,
            title: 'RSI (14)'
          },
          paneIdx
        )
      );
      rsiSeries.setData(seriesPayload.rsi14.map((p) => ({ time: p.time as Time, value: p.value })));
      rsiSeries.createPriceLine({
        price: 70,
        color: 'rgba(244, 63, 94, 0.55)',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: 'OB 70'
      });
      rsiSeries.createPriceLine({
        price: 30,
        color: 'rgba(16, 185, 129, 0.55)',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: 'OS 30'
      });
      chart.panes()[paneIdx]?.setHeight(Math.max(66, Math.round(chartHeightPx * 0.18)));
    }

    if (indicators.macd && seriesPayload.macdHist.length > 0) {
      const paneIdx = nextPaneIdx++;
      const macdHist = addTracked(
        chart.addSeries(
          HistogramSeries,
          { priceLineVisible: false, title: 'MACD Hist' },
          paneIdx
        )
      );
      const macdLine = addTracked(
        chart.addSeries(
          LineSeries,
          { color: '#38bdf8', lineWidth: 2, priceLineVisible: false, title: 'MACD' },
          paneIdx
        )
      );
      const sigLine = addTracked(
        chart.addSeries(
          LineSeries,
          { color: '#f59e0b', lineWidth: 1, priceLineVisible: false, title: 'Signal' },
          paneIdx
        )
      );
      macdHist.setData(
        seriesPayload.macdHist.map((p) => ({
          time: p.time as Time,
          value: p.value,
          color: p.color
        })) as HistogramData<Time>[]
      );
      macdLine.setData(seriesPayload.macdLine.map((p) => ({ time: p.time as Time, value: p.value })));
      sigLine.setData(seriesPayload.macdSignal.map((p) => ({ time: p.time as Time, value: p.value })));
      chart.panes()[paneIdx]?.setHeight(Math.max(70, Math.round(chartHeightPx * 0.19)));
    }

    if (indicators.atr && seriesPayload.atr14.length > 0) {
      const paneIdx = nextPaneIdx++;
      const atrSeries = addTracked(
        chart.addSeries(
          LineSeries,
          {
            color: '#2dd4bf',
            lineWidth: 2,
            priceLineVisible: false,
            title: 'ATR (14)'
          },
          paneIdx
        )
      );
      atrSeries.setData(seriesPayload.atr14.map((p) => ({ time: p.time as Time, value: p.value })));
      chart.panes()[paneIdx]?.setHeight(Math.max(58, Math.round(chartHeightPx * 0.15)));
    }

    // Set initial legend bar readout
    if (candles.length > 0) {
      const last = candles[candles.length - 1];
      const lastVol = seriesPayload.volumes[seriesPayload.volumes.length - 1]?.value || 0;
      const chg = last.close - last.open;
      const chgPct = last.open > 0 ? Number(((chg / last.open) * 100).toFixed(2)) : 0;
      setHoverDetail({
        open: last.open,
        high: last.high,
        low: last.low,
        close: last.close,
        volume: lastVol,
        change: chg,
        changePct: chgPct,
        timeStr: String(last.time),
        sma20: seriesPayload.sma20[seriesPayload.sma20.length - 1]?.value,
        ema20: seriesPayload.ema20[seriesPayload.ema20.length - 1]?.value,
        rsi14: seriesPayload.rsi14[seriesPayload.rsi14.length - 1]?.value,
        macd: seriesPayload.macdLine[seriesPayload.macdLine.length - 1]?.value,
        atr14: seriesPayload.atr14[seriesPayload.atr14.length - 1]?.value
      });
    }

    // Crosshair HUD subscription
    const handleCrosshair = (param: any) => {
      if (!param.time || !param.seriesData.has(mainSeries)) return;
      const bar = param.seriesData.get(mainSeries);
      if (!bar) return;
      const open = bar.open ?? bar.value ?? stock.ltp;
      const high = bar.high ?? bar.value ?? stock.ltp;
      const low = bar.low ?? bar.value ?? stock.ltp;
      const close = bar.close ?? bar.value ?? stock.ltp;
      const chg = close - open;
      const chgPct = open > 0 ? Number(((chg / open) * 100).toFixed(2)) : 0;
      const tKey = String(param.time);
      const matchedVol = seriesPayload.volumes.find((v) => String(v.time) === tKey)?.value ?? 0;
      const matchedSma20 = seriesPayload.sma20.find((v) => String(v.time) === tKey)?.value;
      const matchedEma20 = seriesPayload.ema20.find((v) => String(v.time) === tKey)?.value;
      const matchedRsi = seriesPayload.rsi14.find((v) => String(v.time) === tKey)?.value;
      const matchedMacd = seriesPayload.macdLine.find((v) => String(v.time) === tKey)?.value;
      const matchedAtr = seriesPayload.atr14.find((v) => String(v.time) === tKey)?.value;

      setHoverDetail({
        open,
        high,
        low,
        close,
        volume: matchedVol,
        change: chg,
        changePct: chgPct,
        timeStr: tKey,
        sma20: matchedSma20,
        ema20: matchedEma20,
        rsi14: matchedRsi,
        macd: matchedMacd,
        atr14: matchedAtr
      });
    };
    chart.subscribeCrosshairMove(handleCrosshair);

    // Apply requested zoom ONLY on initial dataset mount or explicit user preset; otherwise strictly preserve saved range!
    if (typeof pendingZoomPresetRef.current === 'number') {
      const barsToShow = pendingZoomPresetRef.current;
      const total = candles.length;
      const from = Math.max(0, total - barsToShow);
      chart.timeScale().setVisibleLogicalRange({ from, to: total + 3 });
      pendingZoomPresetRef.current = null;
      lastFittedKeyRef.current = datasetKey;
    } else if (shouldFitInitial) {
      // On initial load for daily multi-year datasets, default to comfortable last ~180 bars if very long, or full content if shorter
      if (candles.length > 220 && pendingZoomPresetRef.current !== 'FIT') {
        chart.timeScale().setVisibleLogicalRange({
          from: candles.length - 180,
          to: candles.length + 4
        });
      } else {
        chart.timeScale().fitContent();
      }
      pendingZoomPresetRef.current = null;
      lastFittedKeyRef.current = datasetKey;
    } else if (savedRange) {
      chart.timeScale().setVisibleLogicalRange(savedRange);
    }

    setCoordTick((t) => (t + 1) % 1000000);

    return () => {
      chart.unsubscribeCrosshairMove(handleCrosshair);
    };
  }, [seriesPayload, effectiveCandles, chartStyle, indicators, chartHeightPx, stock.ltp]);

  // Helper: convert pointer pixel (x, y) into anchored (logical bar index, price)
  const pixelToChartPoint = useCallback((clientX: number, clientY: number): ChartPoint | null => {
    const chart = chartRef.current;
    const series = mainSeriesRef.current;
    const svg = svgOverlayRef.current;
    if (!chart || !series || !svg) return null;

    const rect = svg.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;

    const logical = chart.timeScale().coordinateToLogical(x);
    let price = series.coordinateToPrice(y);
    if (logical === null || price === null) return null;

    // Optional OHLC magnet snapping when magnet mode is ON
    if (magnetCrosshair && effectiveCandles.length > 0) {
      const nearestIdx = Math.max(0, Math.min(effectiveCandles.length - 1, Math.round(logical)));
      const candle = effectiveCandles[nearestIdx];
      if (candle) {
        const candidates = [candle.open, candle.high, candle.low, candle.close];
        let bestPrice = Number(price);
        let bestDistPx = 14; // snap threshold in px
        for (const cand of candidates) {
          const candY = series.priceToCoordinate(cand);
          if (candY !== null && Math.abs(Number(candY) - y) < bestDistPx) {
            bestDistPx = Math.abs(Number(candY) - y);
            bestPrice = cand;
          }
        }
        price = bestPrice as any;
      }
    }

    return {
      logical: Number(logical),
      price: Number(price)
    };
  }, [magnetCrosshair, effectiveCandles]);

  // Helper: convert anchored (logical, price) back to current pixels inside Pane 0
  const chartPointToPixel = useCallback((pt: ChartPoint): { x: number; y: number } | null => {
    const chart = chartRef.current;
    const series = mainSeriesRef.current;
    if (!chart || !series) return null;
    const x = chart.timeScale().logicalToCoordinate(pt.logical as Logical);
    const y = series.priceToCoordinate(pt.price);
    if (x === null || y === null) return null;
    return { x: Number(x), y: Number(y) };
  }, []);

  const handleOverlayPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (activeTool === 'cursor') return;
    const pt = pixelToChartPoint(e.clientX, e.clientY);
    if (!pt) return;

    if (activeTool === 'hline' || activeTool === 'vline') {
      const color = activeTool === 'hline' ? '#38bdf8' : '#a855f7';
      setDrawings((prev) => [
        ...prev,
        { id: `d_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, tool: activeTool, p1: pt, color }
      ]);
      setActiveTool('cursor');
      return;
    }

    if (activeTool === 'text') {
      setPendingTextAnchor(pt);
      setTextInputVal('');
      return;
    }

    if (activeTool === 'channel') {
      if (draftPoints.length === 0) {
        setDraftPoints([pt]);
        setPreviewPoint(pt);
      } else if (draftPoints.length === 1) {
        setDraftPoints([draftPoints[0], pt]);
        setPreviewPoint(pt);
      } else {
        setDrawings((prev) => [
          ...prev,
          {
            id: `d_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            tool: 'channel',
            p1: draftPoints[0],
            p2: draftPoints[1],
            p3: pt,
            color: '#38bdf8'
          }
        ]);
        setDraftPoints([]);
        setPreviewPoint(null);
        setActiveTool('cursor');
      }
      return;
    }

    // Standard 2-click tools: trendline, ray, fib, ruler, box
    if (draftPoints.length === 0) {
      setDraftPoints([pt]);
      setPreviewPoint(pt);
    } else {
      const colorMap: Record<string, string> = {
        trendline: '#38bdf8',
        ray: '#22d3ee',
        fib: '#f59e0b',
        ruler: '#10b981',
        box: '#a855f7'
      };
      setDrawings((prev) => [
        ...prev,
        {
          id: `d_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          tool: activeTool,
          p1: draftPoints[0],
          p2: pt,
          color: colorMap[activeTool] || '#38bdf8'
        }
      ]);
      setDraftPoints([]);
      setPreviewPoint(null);
      setActiveTool('cursor');
    }
  };

  const handleOverlayPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (activeTool === 'cursor' || draftPoints.length === 0) return;
    const pt = pixelToChartPoint(e.clientX, e.clientY);
    if (pt) setPreviewPoint(pt);
  };

  const handleConfirmTextNote = () => {
    if (pendingTextAnchor && textInputVal.trim()) {
      setDrawings((prev) => [
        ...prev,
        {
          id: `d_${Date.now()}`,
          tool: 'text',
          p1: pendingTextAnchor,
          label: textInputVal.trim(),
          color: '#facc15'
        }
      ]);
    }
    setPendingTextAnchor(null);
    setTextInputVal('');
    setActiveTool('cursor');
  };

  const handleTimeframeSelect = (tf: TimeFrame) => {
    lastFittedKeyRef.current = ''; // Fitting allowed once on explicit timeframe switch
    setTimeframe(tf);
    if (onTimeFrameChange) onTimeFrameChange(tf);
  };

  const handleApplyZoomPreset = (barsOrFit: 'FIT' | number) => {
    const chart = chartRef.current;
    if (!chart || effectiveCandles.length === 0) return;
    if (barsOrFit === 'FIT') {
      chart.timeScale().fitContent();
    } else {
      const total = effectiveCandles.length;
      chart.timeScale().setVisibleLogicalRange({
        from: Math.max(0, total - barsOrFit),
        to: total + 4
      });
    }
  };

  const handleExportPng = () => {
    const chart = chartRef.current;
    if (!chart) return;
    try {
      const baseCanvas = chart.takeScreenshot(true, false);
      const url = baseCanvas.toDataURL('image/png');
      const link = document.createElement('a');
      link.download = `${symbol}_${timeframe}_chart.png`;
      link.href = url;
      link.click();
    } catch {
      // ignore screenshot error in restricted frames
    }
  };

  const toggleIndicator = (key: keyof IndicatorConfig) => {
    setIndicators((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleAdjModeChange = (mode: PriceAdjustmentMode) => {
    if (onAdjustmentModeChange) onAdjustmentModeChange(mode);
    else setLocalAdjMode(mode);
  };

  const filteredCompareStocks = useMemo(() => {
    const q = compareSearch.trim().toLowerCase();
    return allStocks
      .filter((s) => s.symbol !== symbol && (!q || s.symbol.toLowerCase().includes(q) || s.name.toLowerCase().includes(q)))
      .slice(0, 12);
  }, [allStocks, symbol, compareSearch]);

  const timeframesList: { label: string; value: TimeFrame; subtitle: string }[] = [
    { label: 'Tape', value: '5M', subtitle: 'Intraday Execution Tape' },
    { label: '1H', value: '1H', subtitle: '1-Year Daily Bars' },
    { label: '1D', value: '1D', subtitle: 'Multi-Year Daily Bars' },
    { label: '1W', value: '1W', subtitle: 'Weekly Aggregated' },
    { label: '1M', value: '1M_MONTH', subtitle: 'Monthly Aggregated' }
  ];

  // Pane 0 SVG height restriction so drawings align purely within main price pane
  const pane0Height = chartRef.current?.panes()?.[0]?.getHeight?.() || chartHeightPx;
  const chartPlotWidth = chartRef.current?.timeScale()?.width?.() || 900;

  // Build combined list of persisted + active draft drawing for rendering
  const renderedDrawings: ChartDrawing[] = useMemo(() => {
    if (!drawingsVisible) return [];
    const list = [...drawings];
    if (activeTool !== 'cursor' && draftPoints.length >= 1 && previewPoint) {
      if (activeTool === 'channel' && draftPoints.length === 2) {
        list.push({
          id: '__draft__',
          tool: 'channel',
          p1: draftPoints[0],
          p2: draftPoints[1],
          p3: previewPoint,
          color: '#38bdf8'
        });
      } else if (activeTool !== 'hline' && activeTool !== 'vline' && activeTool !== 'text') {
        list.push({
          id: '__draft__',
          tool: activeTool,
          p1: draftPoints[0],
          p2: previewPoint,
          color: activeTool === 'fib' ? '#f59e0b' : activeTool === 'ruler' ? '#10b981' : '#38bdf8'
        });
      }
    }
    return list;
  }, [drawings, drawingsVisible, activeTool, draftPoints, previewPoint]);

  const drawingTools: Array<{ id: DrawingToolType; label: string; icon: React.FC<any> }> = [
    { id: 'cursor', label: 'Crosshair / Pan & Zoom', icon: MousePointer },
    { id: 'trendline', label: 'Trend Line', icon: TrendingUp },
    { id: 'ray', label: 'Extended Ray', icon: ArrowUpRight },
    { id: 'hline', label: 'Horizontal S/R Line', icon: Minus },
    { id: 'vline', label: 'Vertical Session Line', icon: MoveVertical },
    { id: 'fib', label: 'Fibonacci Retracement', icon: Columns },
    { id: 'channel', label: 'Parallel Channel (3 clicks)', icon: Sliders },
    { id: 'ruler', label: 'Price & Bar Ruler', icon: Ruler },
    { id: 'box', label: 'Zone Highlight Box', icon: Square },
    { id: 'text', label: 'Text Callout', icon: Type }
  ];

  return (
    <div
      className={`relative bg-[#090b10] border border-stone-800 rounded-xl overflow-hidden font-mono text-stone-200 flex flex-col select-none ${
        isFullscreen ? 'fixed inset-0 z-50 rounded-none border-none' : ''
      }`}
    >
      {/* Top TradingView Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-stone-950 border-b border-stone-800 text-xs">
        <div className="flex items-center gap-2.5 flex-wrap">
          {onSelectSymbol && allStocks.length > 0 ? (
            <select
              aria-label="Select ticker symbol"
              value={symbol}
              onChange={(e) => {
                lastFittedKeyRef.current = '';
                onSelectSymbol(e.target.value);
              }}
              className="bg-stone-900 border border-stone-700 rounded px-2 py-1 text-xs font-bold text-white outline-none focus:border-sky-500 cursor-pointer"
            >
              {allStocks.map((s) => (
                <option key={s.symbol} value={s.symbol}>
                  {s.symbol} · {s.sector}
                </option>
              ))}
            </select>
          ) : (
            <div className="flex items-center gap-1.5 font-bold text-white text-sm">
              <span>{symbol}</span>
              <span className="text-[11px] px-2 py-0.5 rounded bg-stone-900 border border-stone-800 text-stone-400 font-normal">
                {stock.sector}
              </span>
            </div>
          )}

          {/* Timeframes */}
          <div className="flex items-center gap-0.5 p-0.5 bg-stone-900 rounded border border-stone-800">
            {timeframesList.map((tf) => (
              <button
                key={tf.value}
                type="button"
                onClick={() => handleTimeframeSelect(tf.value)}
                className={`px-2 py-1 rounded text-[11px] font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  timeframe === tf.value
                    ? 'bg-sky-500 text-black'
                    : 'text-stone-400 hover:text-white hover:bg-stone-800'
                }`}
                title={tf.subtitle}
              >
                {tf.label}
              </button>
            ))}
          </div>

          {/* Chart Styles */}
          <select
            aria-label="Chart candle style"
            value={chartStyle}
            onChange={(e) => setChartStyle(e.target.value as ChartStyle)}
            className="bg-stone-900 border border-stone-800 rounded px-2 py-1 text-[11px] text-sky-300 font-semibold outline-none cursor-pointer"
          >
            <option value="Candlestick">Candles</option>
            <option value="Hollow">Hollow Candles</option>
            <option value="HeikinAshi">Heikin Ashi</option>
            <option value="Bars">OHLC Bars</option>
            <option value="Line">Line</option>
            <option value="Baseline">Baseline</option>
            <option value="Area">Area</option>
          </select>

          {/* Price Basis */}
          <select
            aria-label="Corporate action price basis"
            value={adjustmentMode}
            onChange={(e) => handleAdjModeChange(e.target.value as PriceAdjustmentMode)}
            className="bg-stone-900 border border-stone-800 rounded px-2 py-1 text-[11px] text-stone-300 outline-none cursor-pointer"
          >
            <option value="adjusted">Adj (Bonus+Rights)</option>
            <option value="total_return">+ Cash Return</option>
            <option value="unadjusted">Unadjusted Raw</option>
          </select>
        </div>

        {/* Right Controls: Indicators, Compare, Scale, Magnet, Zoom Lock, PNG, Fullscreen */}
        <div className="flex items-center gap-1.5 flex-wrap">
          {/* Indicators Dropdown */}
          <div className="relative" ref={indicatorsMenuRef}>
            <button
              type="button"
              onClick={() => setShowIndicatorsMenu((v) => !v)}
              className={`px-2.5 py-1 rounded text-[11px] font-bold border flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                showIndicatorsMenu
                  ? 'bg-sky-500/20 border-sky-500 text-sky-300'
                  : 'bg-stone-900 border-stone-800 text-stone-300 hover:text-white'
              }`}
            >
              <Sliders className="w-3.5 h-3.5 text-sky-400" />
              <span>Indicators</span>
            </button>

            {showIndicatorsMenu && (
              <div className="absolute right-0 mt-1.5 w-64 bg-stone-950 border border-stone-800 rounded-lg shadow-2xl p-2 z-50 text-xs space-y-0.5 max-h-80 overflow-y-auto">
                <div className="px-2 py-1 text-[10px] font-bold text-stone-400 uppercase border-b border-stone-800 flex items-center justify-between mb-1">
                  <span>Overlays &amp; Lower Panes</span>
                  <button
                    type="button"
                    onClick={() => setShowIndicatorsMenu(false)}
                    aria-label="Close indicators menu"
                    className="p-0.5 rounded text-stone-400 hover:text-white cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                {[
                  { key: 'sma20', label: 'SMA 20 (Short Trend)', color: 'text-amber-400' },
                  { key: 'sma50', label: 'SMA 50 (Medium Trend)', color: 'text-purple-400' },
                  { key: 'sma200', label: 'SMA 200 (Long Baseline)', color: 'text-rose-400' },
                  { key: 'ema9', label: 'EMA 9 (Fast Ribbon)', color: 'text-cyan-300' },
                  { key: 'ema20', label: 'EMA 20 (Momentum)', color: 'text-sky-400' },
                  { key: 'ema50', label: 'EMA 50 (Swing Line)', color: 'text-orange-400' },
                  { key: 'vwap', label: 'VWAP (20-Bar Rolling)', color: 'text-yellow-400' },
                  { key: 'bollingerBands', label: 'Bollinger Bands (20, 2)', color: 'text-sky-300' },
                  { key: 'superTrend', label: 'SuperTrend (10, 3.0)', color: 'text-emerald-400' },
                  { key: 'volume', label: 'Pane: Volume Histogram', color: 'text-emerald-300' },
                  { key: 'rsi', label: 'Pane: RSI (14) OB/OS', color: 'text-purple-300' },
                  { key: 'macd', label: 'Pane: MACD (12, 26, 9)', color: 'text-sky-300' },
                  { key: 'atr', label: 'Pane: ATR (14) Volatility', color: 'text-teal-300' }
                ].map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => toggleIndicator(item.key as keyof IndicatorConfig)}
                    className="w-full text-left px-2 py-1.5 rounded hover:bg-stone-900 flex items-center justify-between transition-colors cursor-pointer"
                  >
                    <span className={item.color}>{item.label}</span>
                    {indicators[item.key as keyof IndicatorConfig] && (
                      <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Compare Benchmark / Peer Overlay */}
          <div className="relative" ref={compareMenuRef}>
            <button
              type="button"
              onClick={() => setShowCompareMenu((v) => !v)}
              className={`px-2 py-1 rounded text-[11px] font-bold border flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                compareSymbol
                  ? 'bg-amber-500/20 border-amber-500/60 text-amber-300'
                  : 'bg-stone-900 border-stone-800 text-stone-300 hover:text-white'
              }`}
              title="Overlay % performance against NEPSE Index or another ticker"
            >
              <GitCompare className="w-3.5 h-3.5" />
              <span>{compareSymbol ? `vs ${compareSymbol}` : 'Compare'}</span>
            </button>

            {showCompareMenu && (
              <div className="absolute right-0 mt-1.5 w-60 bg-stone-950 border border-stone-800 rounded-lg shadow-2xl p-2 z-50 text-xs space-y-1.5">
                <div className="flex items-center justify-between text-[10px] text-stone-400 uppercase font-bold">
                  <span>Compare Overlay (%)</span>
                  {compareSymbol && (
                    <button
                      type="button"
                      onClick={() => {
                        setCompareSymbol(null);
                        setShowCompareMenu(false);
                      }}
                      className="text-rose-400 hover:text-rose-300 cursor-pointer"
                    >
                      Remove
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setCompareSymbol('NEPSE');
                    setShowCompareMenu(false);
                  }}
                  className={`w-full text-left px-2 py-1.5 rounded border text-[11px] font-bold cursor-pointer ${
                    compareSymbol === 'NEPSE'
                      ? 'bg-amber-500/20 border-amber-500 text-amber-300'
                      : 'bg-stone-900 border-stone-800 text-stone-200 hover:bg-stone-800'
                  }`}
                >
                  NEPSE Benchmark Index
                </button>
                <input
                  type="text"
                  value={compareSearch}
                  onChange={(e) => setCompareSearch(e.target.value)}
                  placeholder="Filter peer ticker..."
                  className="w-full px-2 py-1 bg-stone-900 border border-stone-800 rounded text-[11px] text-white outline-none focus:border-sky-500"
                />
                <div className="max-h-40 overflow-y-auto space-y-0.5">
                  {filteredCompareStocks.map((s) => (
                    <button
                      key={s.symbol}
                      type="button"
                      onClick={() => {
                        setCompareSymbol(s.symbol);
                        setShowCompareMenu(false);
                      }}
                      className="w-full text-left px-2 py-1 rounded hover:bg-stone-900 flex items-center justify-between text-[11px] cursor-pointer"
                    >
                      <span className="font-bold text-stone-200">{s.symbol}</span>
                      <span className="text-stone-400 text-[10px] truncate max-w-[110px]">{s.sector}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Scale Modes */}
          <div className="flex items-center gap-0.5 p-0.5 bg-stone-900 border border-stone-800 rounded text-[10px]">
            {(['Normal', 'Logarithmic', 'Percentage'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setScaleMode(m)}
                className={`px-1.5 py-0.5 rounded cursor-pointer ${
                  scaleMode === m ? 'bg-stone-700 text-white font-bold' : 'text-stone-400 hover:text-white'
                }`}
                title={`${m} Price Scale`}
              >
                {m === 'Normal' ? 'Reg' : m === 'Logarithmic' ? 'Log' : '%'}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setAutoScale((v) => !v)}
              className={`px-1.5 py-0.5 rounded cursor-pointer ${
                autoScale ? 'text-sky-400 font-bold' : 'text-stone-500 hover:text-white'
              }`}
              title="Toggle Y-Axis Auto-Scale"
            >
              Auto
            </button>
          </div>

          {/* Magnet Crosshair */}
          <button
            type="button"
            onClick={() => setMagnetCrosshair((v) => !v)}
            className={`p-1.5 rounded border cursor-pointer ${
              magnetCrosshair
                ? 'bg-sky-500/15 border-sky-500/50 text-sky-300'
                : 'bg-stone-900 border-stone-800 text-stone-400 hover:text-white'
            }`}
            title={magnetCrosshair ? 'Magnet Crosshair ON (Snaps to OHLC)' : 'Free Crosshair'}
          >
            <Magnet className="w-3.5 h-3.5" />
          </button>

          {/* Manual Sync Latest Bar (Zoom stays preserved!) */}
          <button
            type="button"
            onClick={() => setManualSyncTick((n) => n + 1)}
            className="px-2 py-1 rounded bg-stone-900 border border-stone-800 hover:border-sky-500/60 text-stone-300 hover:text-sky-300 text-[10px] flex items-center gap-1 cursor-pointer"
            title="Fetch latest bar on demand without resetting your zoom"
          >
            <RefreshCw className={`w-3 h-3 ${isFetchingSeries ? 'animate-spin text-sky-400' : ''}`} />
            <span className="hidden xl:inline">Sync Bar</span>
          </button>

          {/* Fit / Reset Zoom */}
          <button
            type="button"
            onClick={() => handleApplyZoomPreset('FIT')}
            className="px-2 py-1 rounded bg-stone-900 border border-stone-800 hover:border-stone-600 text-stone-300 hover:text-white text-[10px] cursor-pointer"
            title="Reset Zoom to Fit All Loaded Bars"
          >
            Fit
          </button>

          {/* Snapshot PNG */}
          <button
            type="button"
            onClick={handleExportPng}
            className="p-1.5 rounded bg-stone-900 border border-stone-800 hover:border-stone-600 text-stone-300 hover:text-white cursor-pointer"
            title="Download Chart PNG Snapshot"
          >
            <Camera className="w-3.5 h-3.5" />
          </button>

          {/* Fullscreen */}
          <button
            type="button"
            onClick={() => setIsFullscreen((v) => !v)}
            className="p-1.5 rounded bg-stone-900 border border-stone-800 hover:border-stone-600 text-stone-300 hover:text-white cursor-pointer"
            title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen Chart'}
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Main Chart Body: Left Drawing Toolbar + Interactive Canvas + Overlay SVG */}
      <div className="flex flex-1 min-h-0 relative">
        {/* Left Vertical Drawing Tools Sidebar */}
        {showDrawingToolbar && (
          <div className="w-10 shrink-0 bg-stone-950 border-r border-stone-800 py-1.5 flex flex-col items-center gap-1 z-20 overflow-y-auto no-scrollbar">
            {drawingTools.map((tool) => {
              const Icon = tool.icon;
              const isActive = activeTool === tool.id;
              return (
                <button
                  key={tool.id}
                  type="button"
                  onClick={() => {
                    setDraftPoints([]);
                    setPreviewPoint(null);
                    setActiveTool(tool.id);
                  }}
                  title={tool.label}
                  aria-label={tool.label}
                  className={`w-7 h-7 rounded flex items-center justify-center transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-sky-500 text-black shadow-sm'
                      : 'text-stone-400 hover:text-white hover:bg-stone-900'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                </button>
              );
            })}

            <div className="w-6 border-t border-stone-800 my-1" />

            <button
              type="button"
              onClick={() => setDrawingsVisible((v) => !v)}
              title={drawingsVisible ? 'Hide Drawings' : 'Show Drawings'}
              className="w-7 h-7 rounded flex items-center justify-center text-stone-400 hover:text-white hover:bg-stone-900 cursor-pointer"
            >
              {drawingsVisible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => setDrawings((prev) => prev.slice(0, -1))}
              disabled={drawings.length === 0}
              title="Undo Last Drawing"
              className="w-7 h-7 rounded flex items-center justify-center text-stone-400 hover:text-white hover:bg-stone-900 disabled:opacity-30 cursor-pointer"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setDrawings([])}
              disabled={drawings.length === 0}
              title="Clear All Drawings"
              className="w-7 h-7 rounded flex items-center justify-center text-rose-400 hover:text-rose-300 hover:bg-stone-900 disabled:opacity-30 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Plot Surface */}
        <div className="flex-1 min-w-0 relative" style={{ height: `${chartHeightPx}px` }}>
          {/* Floating Top-Left OHLCV & Indicator Legend */}
          <div className="absolute top-2 left-2.5 z-10 pointer-events-none flex flex-col gap-0.5 text-[11px] tabular-nums bg-[#090b10]/75 backdrop-blur-xs px-2 py-1 rounded border border-stone-800/70 max-w-[85%]">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="font-bold text-white">{symbol}</span>
              <span className="text-stone-400">{timeframe}</span>
              {hoverDetail && (
                <>
                  <span>O <strong className="text-white">{hoverDetail.open.toFixed(1)}</strong></span>
                  <span>H <strong className="text-emerald-400">{hoverDetail.high.toFixed(1)}</strong></span>
                  <span>L <strong className="text-rose-400">{hoverDetail.low.toFixed(1)}</strong></span>
                  <span>C <strong className={hoverDetail.change >= 0 ? 'text-emerald-400' : 'text-rose-400'}>{hoverDetail.close.toFixed(1)}</strong></span>
                  <span className={hoverDetail.change >= 0 ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                    {hoverDetail.change >= 0 ? '+' : ''}{hoverDetail.change.toFixed(1)} ({hoverDetail.changePct >= 0 ? '+' : ''}{hoverDetail.changePct}%)
                  </span>
                  <span className="text-stone-400">Vol {hoverDetail.volume.toLocaleString()}</span>
                </>
              )}
            </div>
            {hoverDetail && (
              <div className="flex flex-wrap items-center gap-2.5 text-[10px] text-stone-400">
                {indicators.sma20 && hoverDetail.sma20 !== undefined && (
                  <span className="text-amber-400">SMA20: {hoverDetail.sma20.toFixed(1)}</span>
                )}
                {indicators.ema20 && hoverDetail.ema20 !== undefined && (
                  <span className="text-sky-400">EMA20: {hoverDetail.ema20.toFixed(1)}</span>
                )}
                {indicators.rsi && hoverDetail.rsi14 !== undefined && (
                  <span className="text-purple-300">RSI(14): {hoverDetail.rsi14.toFixed(1)}</span>
                )}
                {indicators.macd && hoverDetail.macd !== undefined && (
                  <span className="text-cyan-300">MACD: {hoverDetail.macd.toFixed(2)}</span>
                )}
                {indicators.atr && hoverDetail.atr14 !== undefined && (
                  <span className="text-teal-300">ATR(14): {hoverDetail.atr14.toFixed(2)}</span>
                )}
                {compareSymbol && <span className="text-yellow-400">Compare: {compareSymbol} (%)</span>}
              </div>
            )}
          </div>

          {/* Drawing Prompt Hint Pill when a drawing tool is armed */}
          {activeTool !== 'cursor' && (
            <div className="absolute top-2 right-16 z-20 px-2.5 py-1 rounded bg-sky-500/90 text-black text-[10px] font-bold shadow-md pointer-events-none">
              {activeTool === 'hline' || activeTool === 'vline' || activeTool === 'text'
                ? `Click chart to place ${activeTool.toUpperCase()} (Esc to cancel)`
                : activeTool === 'channel'
                ? `Channel step ${draftPoints.length + 1}/3: click point (Esc to cancel)`
                : `Step ${draftPoints.length + 1}/2: click anchor on chart (Esc to cancel)`}
            </div>
          )}

          {/* Inline Text Callout Input Modal (Zero browser prompt()) */}
          {pendingTextAnchor && (
            <div className="absolute top-12 left-1/2 -translate-x-1/2 z-30 bg-stone-950 border border-sky-500/60 rounded-lg p-2.5 shadow-2xl flex items-center gap-2">
              <input
                type="text"
                autoFocus
                value={textInputVal}
                onChange={(e) => setTextInputVal(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleConfirmTextNote();
                  if (e.key === 'Escape') setPendingTextAnchor(null);
                }}
                placeholder="Enter chart note..."
                className="px-2 py-1 bg-stone-900 border border-stone-700 rounded text-xs text-white outline-none focus:border-sky-500 w-48"
              />
              <button
                type="button"
                onClick={handleConfirmTextNote}
                className="px-2 py-1 rounded bg-sky-500 text-black text-xs font-bold cursor-pointer"
              >
                Add
              </button>
              <button
                type="button"
                onClick={() => setPendingTextAnchor(null)}
                className="px-2 py-1 rounded bg-stone-800 text-stone-300 text-xs cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}

          {/* TradingView Lightweight Charts Canvas Container */}
          <div ref={chartContainerRef} className="w-full h-full relative" />

          {/* Coordinate-Synced Interactive Drawings SVG Overlay (Bounded to Main Price Pane) */}
          <svg
            ref={svgOverlayRef}
            onPointerDown={handleOverlayPointerDown}
            onPointerMove={handleOverlayPointerMove}
            style={{
              height: `${pane0Height}px`,
              width: `${chartPlotWidth}px`,
              pointerEvents: activeTool === 'cursor' ? 'none' : 'auto',
              cursor: activeTool === 'cursor' ? 'default' : 'crosshair'
            }}
            className="absolute top-0 left-0 z-10 overflow-hidden"
          >
            {renderedDrawings.map((d) => {
              const px1 = chartPointToPixel(d.p1);
              if (!px1) return null;

              if (d.tool === 'hline') {
                return (
                  <g key={d.id}>
                    <line x1={0} y1={px1.y} x2={chartPlotWidth} y2={px1.y} stroke={d.color} strokeWidth={1.5} strokeDasharray="5 3" />
                    <rect x={Math.max(4, chartPlotWidth - 78)} y={px1.y - 10} width={72} height={18} rx={3} fill="#0c4a6e" stroke={d.color} strokeWidth={1} />
                    <text x={Math.max(40, chartPlotWidth - 42)} y={px1.y + 3} textAnchor="middle" fill="#e0f2fe" fontSize={10} fontFamily="monospace">
                      रू {d.p1.price.toFixed(1)}
                    </text>
                  </g>
                );
              }

              if (d.tool === 'vline') {
                return (
                  <line key={d.id} x1={px1.x} y1={0} x2={px1.x} y2={pane0Height} stroke={d.color} strokeWidth={1.5} strokeDasharray="4 4" />
                );
              }

              if (d.tool === 'text') {
                return (
                  <g key={d.id}>
                    <circle cx={px1.x} cy={px1.y} r={3} fill={d.color} />
                    <text x={px1.x + 6} y={px1.y - 4} fill={d.color} fontSize={11} fontWeight="bold" fontFamily="sans-serif">
                      {d.label}
                    </text>
                  </g>
                );
              }

              if (!d.p2) return null;
              const px2 = chartPointToPixel(d.p2);
              if (!px2) return null;

              if (d.tool === 'trendline') {
                return (
                  <g key={d.id}>
                    <line x1={px1.x} y1={px1.y} x2={px2.x} y2={px2.y} stroke={d.color} strokeWidth={2} />
                    <circle cx={px1.x} cy={px1.y} r={3.5} fill="#090b10" stroke={d.color} strokeWidth={1.5} />
                    <circle cx={px2.x} cy={px2.y} r={3.5} fill="#090b10" stroke={d.color} strokeWidth={1.5} />
                  </g>
                );
              }

              if (d.tool === 'ray') {
                const dx = px2.x - px1.x;
                const dy = px2.y - px1.y;
                const len = Math.hypot(dx, dy) || 1;
                const scale = Math.max(chartPlotWidth, pane0Height) * 2 / len;
                const extX = px1.x + dx * scale;
                const extY = px1.y + dy * scale;
                return (
                  <g key={d.id}>
                    <line x1={px1.x} y1={px1.y} x2={extX} y2={extY} stroke={d.color} strokeWidth={1.8} />
                    <circle cx={px1.x} cy={px1.y} r={3.5} fill={d.color} />
                    <circle cx={px2.x} cy={px2.y} r={3.5} fill={d.color} />
                  </g>
                );
              }

              if (d.tool === 'box') {
                const x = Math.min(px1.x, px2.x);
                const y = Math.min(px1.y, px2.y);
                const w = Math.max(2, Math.abs(px2.x - px1.x));
                const h = Math.max(2, Math.abs(px2.y - px1.y));
                return (
                  <rect
                    key={d.id}
                    x={x}
                    y={y}
                    width={w}
                    height={h}
                    fill="rgba(168, 85, 247, 0.14)"
                    stroke={d.color}
                    strokeWidth={1.5}
                  />
                );
              }

              if (d.tool === 'ruler') {
                const x = Math.min(px1.x, px2.x);
                const y = Math.min(px1.y, px2.y);
                const w = Math.max(2, Math.abs(px2.x - px1.x));
                const h = Math.max(2, Math.abs(px2.y - px1.y));
                const diff = d.p2.price - d.p1.price;
                const pct = d.p1.price > 0 ? (diff / d.p1.price) * 100 : 0;
                const bars = Math.abs(Math.round(d.p2.logical - d.p1.logical));
                const isUp = diff >= 0;
                return (
                  <g key={d.id}>
                    <rect
                      x={x}
                      y={y}
                      width={w}
                      height={h}
                      fill={isUp ? 'rgba(16, 185, 129, 0.14)' : 'rgba(244, 63, 94, 0.14)'}
                      stroke={isUp ? '#10b981' : '#f43f5e'}
                      strokeWidth={1}
                      strokeDasharray="3 3"
                    />
                    <rect x={x + w / 2 - 72} y={y + h / 2 - 11} width={144} height={22} rx={4} fill="#0c0a09" stroke={isUp ? '#10b981' : '#f43f5e'} strokeWidth={1} />
                    <text x={x + w / 2} y={y + h / 2 + 4} textAnchor="middle" fill="#f8fafc" fontSize={10} fontFamily="monospace">
                      {isUp ? '+' : ''}{diff.toFixed(1)} ({isUp ? '+' : ''}{pct.toFixed(1)}%) · {bars} bars
                    </text>
                  </g>
                );
              }

              if (d.tool === 'fib') {
                const xStart = Math.min(px1.x, px2.x);
                const xEnd = Math.max(px1.x, px2.x, xStart + 90);
                const pDiff = d.p2.price - d.p1.price;
                return (
                  <g key={d.id}>
                    {FIB_LEVELS.map((lvl) => {
                      const lvlPrice = d.p1.price + pDiff * lvl.ratio;
                      const lvlY = mainSeriesRef.current?.priceToCoordinate(lvlPrice);
                      if (lvlY === null || lvlY === undefined) return null;
                      return (
                        <g key={lvl.label}>
                          <line x1={xStart} y1={Number(lvlY)} x2={xEnd} y2={Number(lvlY)} stroke={lvl.color} strokeWidth={1} strokeDasharray={lvl.ratio === 0.5 || lvl.ratio === 0.618 ? undefined : '4 3'} />
                          <text x={xStart + 4} y={Number(lvlY) - 3} fill={lvl.color} fontSize={9.5} fontFamily="monospace">
                            {lvl.label} (रू {lvlPrice.toFixed(1)})
                          </text>
                        </g>
                      );
                    })}
                  </g>
                );
              }

              if (d.tool === 'channel' && d.p3) {
                const px3 = chartPointToPixel(d.p3);
                if (!px3) return null;
                const dy = px3.y - px2.y;
                return (
                  <g key={d.id}>
                    <polygon
                      points={`${px1.x},${px1.y} ${px2.x},${px2.y} ${px2.x},${px2.y + dy} ${px1.x},${px1.y + dy}`}
                      fill="rgba(56, 189, 248, 0.1)"
                    />
                    <line x1={px1.x} y1={px1.y} x2={px2.x} y2={px2.y} stroke={d.color} strokeWidth={1.8} />
                    <line x1={px1.x} y1={px1.y + dy} x2={px2.x} y2={px2.y + dy} stroke={d.color} strokeWidth={1.8} />
                    <line x1={px1.x} y1={px1.y + dy / 2} x2={px2.x} y2={px2.y + dy / 2} stroke={d.color} strokeWidth={1} strokeDasharray="4 4" />
                  </g>
                );
              }

              return null;
            })}
          </svg>

          {fetchError && (
            <div className="absolute bottom-3 left-3 z-20 px-2.5 py-1 rounded bg-rose-950/90 border border-rose-500/40 text-rose-200 text-[11px]">
              {fetchError}
            </div>
          )}
        </div>
      </div>

      {/* Bottom TradingView Quick Zoom Presets & Lock Status Bar */}
      <div className="px-3 py-1.5 bg-stone-950 border-t border-stone-800 flex flex-wrap items-center justify-between gap-2 text-[10px] text-stone-400">
        <div className="flex items-center gap-1">
          {[
            { label: '1M', bars: 22 },
            { label: '3M', bars: 66 },
            { label: '6M', bars: 132 },
            { label: '1Y', bars: 245 },
            { label: 'ALL', bars: 'FIT' as const }
          ].map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => handleApplyZoomPreset(preset.bars)}
              className="px-2 py-0.5 rounded hover:bg-stone-900 hover:text-sky-300 transition-colors font-bold cursor-pointer"
            >
              {preset.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1 text-emerald-400">
            <Lock className="w-3 h-3" />
            <span>Zoom Locked · Manual Sync Only</span>
          </span>
          <span className="hidden sm:inline">•</span>
          <span className="hidden sm:inline">Bars: {seriesPayload?.barsCount || 0}</span>
          <span className="hidden sm:inline">•</span>
          <span className="hidden md:inline">NPT (+5:45)</span>
        </div>
      </div>
    </div>
  );
};
