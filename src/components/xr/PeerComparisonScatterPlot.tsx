import React, { useState, useMemo, useEffect } from 'react';
import {
  ResponsiveContainer,
  ScatterChart,
  Scatter,
  XAxis,
  YAxis,
  ZAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  Cell,
  ReferenceLine
} from 'recharts';
import {
  ArrowUpRight,
  Scale,
  ChevronDown,
  RotateCcw,
  SlidersHorizontal,
  Info,
  Trophy
} from 'lucide-react';
import { NepseStock } from '../../data/nepseData';
import { classifyNepseSecurity } from '../../utils/securityClassifier';
import { computeStock30DayVolatility } from '../../utils/volatilityCalculator';
import { useLiveChartPulse } from '../../services/marketDataService';

export type ScatterMetricKey =
  | 'peRatio'
  | 'pbRatio'
  | 'roe'
  | 'dividendYield'
  | 'marketCapArba'
  | 'eps'
  | 'bookValue'
  | 'turnoverCr'
  | 'distFrom52wHigh'
  | 'stdDev30D'
  | 'changePercent';

interface MetricConfig {
  key: ScatterMetricKey;
  label: string;
  shortLabel: string;
  unit: string;
  direction: 'higher' | 'lower';
  positiveOnlyForFilter?: boolean;
  format: (val: number) => string;
  getValue: (stock: NepseStock) => number;
}

const getEffectivePe = (s: NepseStock): number => {
  if (s.peRatio > 0 && Number.isFinite(s.peRatio)) return Math.round(s.peRatio * 10) / 10;
  if (s.eps > 0 && s.ltp > 0) return Math.round((s.ltp / s.eps) * 10) / 10;
  return 0;
};

const getEffectivePb = (s: NepseStock): number => {
  if (s.bookValue > 0 && s.ltp > 0) return Math.round((s.ltp / s.bookValue) * 100) / 100;
  return 0;
};

const getEffectiveRoe = (s: NepseStock): number => {
  if (s.bookValue > 0 && s.eps !== 0) {
    return Math.round(((s.eps / s.bookValue) * 100) * 10) / 10;
  }
  return 0;
};

const METRICS: Record<ScatterMetricKey, MetricConfig> = {
  peRatio: {
    key: 'peRatio',
    label: 'P/E Ratio (Valuation Multiple)',
    shortLabel: 'P/E Ratio',
    unit: 'x',
    direction: 'lower',
    positiveOnlyForFilter: true,
    format: (val) => (val > 0 ? `${val.toFixed(1)}x` : 'N/A'),
    getValue: getEffectivePe
  },
  pbRatio: {
    key: 'pbRatio',
    label: 'Price-to-Book Ratio (P/B)',
    shortLabel: 'P/B Ratio',
    unit: 'x',
    direction: 'lower',
    positiveOnlyForFilter: true,
    format: (val) => (val > 0 ? `${val.toFixed(2)}x` : 'N/A'),
    getValue: getEffectivePb
  },
  roe: {
    key: 'roe',
    label: 'Return on Equity (ROE %)',
    shortLabel: 'ROE %',
    unit: '%',
    direction: 'higher',
    positiveOnlyForFilter: true,
    format: (val) => `${val.toFixed(1)}%`,
    getValue: getEffectiveRoe
  },
  dividendYield: {
    key: 'dividendYield',
    label: 'Dividend Yield (%)',
    shortLabel: 'Div Yield',
    unit: '%',
    direction: 'higher',
    positiveOnlyForFilter: false,
    format: (val) => `${val.toFixed(2)}%`,
    getValue: (s) => (Number.isFinite(s.dividendYield) ? s.dividendYield : 0)
  },
  marketCapArba: {
    key: 'marketCapArba',
    label: 'Market Capitalization (रू Arba)',
    shortLabel: 'Market Cap',
    unit: 'Arba',
    direction: 'higher',
    positiveOnlyForFilter: true,
    format: (val) => (val > 0 ? `रू ${val.toFixed(2)} Arba` : 'N/A'),
    getValue: (s) => (s.marketCapCrores > 0 ? Math.round((s.marketCapCrores / 100) * 100) / 100 : 0)
  },
  eps: {
    key: 'eps',
    label: 'Earnings Per Share (EPS रू)',
    shortLabel: 'EPS',
    unit: 'रू',
    direction: 'higher',
    positiveOnlyForFilter: false,
    format: (val) => (val !== 0 ? `रू ${val.toFixed(2)}` : 'N/A'),
    getValue: (s) => (Number.isFinite(s.eps) ? s.eps : 0)
  },
  bookValue: {
    key: 'bookValue',
    label: 'Book Value / Net Worth (रू)',
    shortLabel: 'Book Value',
    unit: 'रू',
    direction: 'higher',
    positiveOnlyForFilter: true,
    format: (val) => (val > 0 ? `रू ${val.toFixed(1)}` : 'N/A'),
    getValue: (s) => (Number.isFinite(s.bookValue) ? s.bookValue : 0)
  },
  turnoverCr: {
    key: 'turnoverCr',
    label: 'Daily Turnover (रू Crores)',
    shortLabel: 'Turnover',
    unit: 'Cr',
    direction: 'higher',
    positiveOnlyForFilter: false,
    format: (val) => `रू ${val.toFixed(2)} Cr`,
    getValue: (s) => Math.round((s.turnover / 10_000_000) * 100) / 100
  },
  distFrom52wHigh: {
    key: 'distFrom52wHigh',
    label: 'Discount Off 52-Week High (%)',
    shortLabel: 'Off 52W High',
    unit: '%',
    direction: 'lower',
    positiveOnlyForFilter: false,
    format: (val) => `${val.toFixed(1)}%`,
    getValue: (s) =>
      s.high52w > 0 ? Math.max(0, Math.round((((s.high52w - s.ltp) / s.high52w) * 100) * 10) / 10) : 0
  },
  stdDev30D: {
    key: 'stdDev30D',
    label: '30-Day Annualized Volatility (%)',
    shortLabel: '30D Volatility',
    unit: '%',
    direction: 'lower',
    positiveOnlyForFilter: false,
    format: (val) => `${val.toFixed(1)}%`,
    getValue: (s) => computeStock30DayVolatility(s).stdDev30D
  },
  changePercent: {
    key: 'changePercent',
    label: 'Daily Session Change (%)',
    shortLabel: '1D Change',
    unit: '%',
    direction: 'higher',
    positiveOnlyForFilter: false,
    format: (val) => `${val >= 0 ? '+' : ''}${val.toFixed(2)}%`,
    getValue: (s) => s.changePercent
  }
};

const COMPARISON_PRESETS: Array<{
  id: string;
  label: string;
  x: ScatterMetricKey;
  y: ScatterMetricKey;
}> = [
  { id: 'val-yield', label: 'P/E vs Div Yield', x: 'peRatio', y: 'dividendYield' },
  { id: 'pe-pb', label: 'P/E vs P/B', x: 'peRatio', y: 'pbRatio' },
  { id: 'roe-pb', label: 'ROE vs P/B', x: 'pbRatio', y: 'roe' },
  { id: 'risk-ret', label: '30D Risk vs 1D%', x: 'stdDev30D', y: 'changePercent' },
  { id: 'cap-turn', label: 'Cap vs Turnover', x: 'marketCapArba', y: 'turnoverCr' }
];

const METRIC_ORDER: ScatterMetricKey[] = [
  'peRatio',
  'pbRatio',
  'roe',
  'dividendYield',
  'marketCapArba',
  'eps',
  'bookValue',
  'turnoverCr',
  'distFrom52wHigh',
  'stdDev30D',
  'changePercent'
];

interface Props {
  stock: NepseStock;
  allStocks?: NepseStock[];
  onSelectStock?: (stock: NepseStock) => void;
}

export const PeerComparisonScatterPlot: React.FC<Props> = ({
  stock,
  allStocks: propAllStocks,
  onSelectStock
}) => {
  const { pulsedStocks: snapshotStocks } = useLiveChartPulse(10_000);
  const allStocks = propAllStocks && propAllStocks.length > 0 ? propAllStocks : snapshotStocks;

  const [xMetricKey, setXMetricKey] = useState<ScatterMetricKey>('peRatio');
  const [yMetricKey, setYMetricKey] = useState<ScatterMetricKey>('dividendYield');
  const [scope, setScope] = useState<'sector' | 'assetClass' | 'all'>('sector');
  const [hideZeroInvalid, setHideZeroInvalid] = useState<boolean>(false);
  const [selectedPeerSymbol, setSelectedPeerSymbol] = useState<string | null>(null);
  const [explainAxis, setExplainAxis] = useState<'y' | 'x'>('y');

  // Reset selected peer if drawer switches primary stock
  useEffect(() => {
    setSelectedPeerSymbol(null);
  }, [stock.symbol]);

  const targetAssetClass = useMemo(
    () =>
      stock.assetClass ||
      classifyNepseSecurity({
        symbol: stock.symbol,
        name: stock.name,
        rawSector: stock.sector,
        ltp: stock.ltp
      }).assetClass,
    [stock]
  );

  const xConfig = METRICS[xMetricKey];
  const yConfig = METRICS[yMetricKey];

  // Scope peers cleanly with asset-class awareness
  const { peers, sectorCount, assetClassCount } = useMemo(() => {
    const sectorPeers = allStocks.filter((s) => s.sector === stock.sector);
    const assetPeers = allStocks.filter((s) => {
      const cls =
        s.assetClass ||
        classifyNepseSecurity({
          symbol: s.symbol,
          name: s.name,
          rawSector: s.sector,
          ltp: s.ltp
        }).assetClass;
      return cls === targetAssetClass;
    });

    const resolved =
      scope === 'sector'
        ? sectorPeers.length > 0
          ? sectorPeers
          : [stock]
        : scope === 'assetClass'
        ? assetPeers.length > 0
          ? assetPeers
          : [stock]
        : allStocks.length > 0
        ? allStocks
        : [stock];

    return {
      peers: resolved,
      sectorCount: sectorPeers.length,
      assetClassCount: assetPeers.length
    };
  }, [allStocks, stock, scope, targetAssetClass]);

  // Build scatter dataset and optionally filter out N/A (0) values for positive-only metrics
  const scatterData = useMemo(() => {
    const raw = peers.map((p) => {
      const xVal = xConfig.getValue(p);
      const yVal = yConfig.getValue(p);
      const effPe = getEffectivePe(p);
      const effPb = getEffectivePb(p);
      const effRoe = getEffectiveRoe(p);
      const capBase = p.marketCapCrores > 0 ? p.marketCapCrores : p.turnover / 10_000_000;
      const zVal = Math.max(15, Math.min(900, Math.round(capBase / 8)));
      const vol = computeStock30DayVolatility(p);
      const isCurrent = p.symbol === stock.symbol;
      const isSelected = selectedPeerSymbol === p.symbol;

      return {
        symbol: p.symbol,
        name: p.name,
        sector: p.sector,
        ltp: p.ltp,
        changePercent: p.changePercent,
        x: xVal,
        y: yVal,
        z: zVal,
        peRatio: effPe,
        pbRatio: effPb,
        roe: effRoe,
        dividendYield: p.dividendYield,
        marketCapCrores: p.marketCapCrores,
        eps: p.eps,
        bookValue: p.bookValue,
        volatility: vol.stdDev30D,
        riskTier: vol.riskTier,
        isCurrent,
        isSelected,
        stockRef: p
      };
    });

    if (!hideZeroInvalid) return raw;

    return raw.filter((item) => {
      if (item.isCurrent || item.isSelected) return true;
      const xBad = xConfig.positiveOnlyForFilter && item.x <= 0;
      const yBad = yConfig.positiveOnlyForFilter && item.y <= 0;
      return !xBad && !yBad;
    });
  }, [peers, xConfig, yConfig, stock.symbol, selectedPeerSymbol, hideZeroInvalid]);

  // Compute medians across valid points (or all points if none strictly positive)
  const { medianX, medianY } = useMemo(() => {
    if (scatterData.length === 0) return { medianX: 0, medianY: 0 };
    const xPool = xConfig.positiveOnlyForFilter
      ? scatterData.filter((d) => d.x > 0).map((d) => d.x)
      : scatterData.map((d) => d.x);
    const yPool = yConfig.positiveOnlyForFilter
      ? scatterData.filter((d) => d.y > 0).map((d) => d.y)
      : scatterData.map((d) => d.y);

    const xSorted = (xPool.length > 0 ? xPool : scatterData.map((d) => d.x)).sort((a, b) => a - b);
    const ySorted = (yPool.length > 0 ? yPool : scatterData.map((d) => d.y)).sort((a, b) => a - b);

    return {
      medianX: Math.round(xSorted[Math.floor(xSorted.length / 2)] * 100) / 100,
      medianY: Math.round(ySorted[Math.floor(ySorted.length / 2)] * 100) / 100
    };
  }, [scatterData, xConfig.positiveOnlyForFilter, yConfig.positiveOnlyForFilter]);

  // Live reference to the inspected peer (always stays up-to-date on live price ticks!)
  const activeInspection = useMemo(() => {
    if (selectedPeerSymbol) {
      return allStocks.find((s) => s.symbol === selectedPeerSymbol) || stock;
    }
    return stock;
  }, [allStocks, selectedPeerSymbol, stock]);

  const activeInspectionAssetClass = useMemo(
    () =>
      activeInspection.assetClass ||
      classifyNepseSecurity({
        symbol: activeInspection.symbol,
        name: activeInspection.name,
        rawSector: activeInspection.sector,
        ltp: activeInspection.ltp
      }).assetClass,
    [activeInspection]
  );

  const activeVol = useMemo(() => computeStock30DayVolatility(activeInspection), [activeInspection]);
  const activePe = getEffectivePe(activeInspection);
  const activePb = getEffectivePb(activeInspection);
  const activeRoe = getEffectiveRoe(activeInspection);

  // Compute exact competition ranking + leaders + immediate rank neighbors for X & Y axes
  const computeAxisStanding = (
    metric: MetricConfig,
    targetStock: NepseStock,
    medianVal: number
  ) => {
    const items = scatterData.map((d) => ({
      symbol: d.symbol,
      name: d.name,
      sector: d.sector,
      ltp: d.ltp,
      value: metric.getValue(d.stockRef),
      stockRef: d.stockRef
    }));

    const isPositiveValuation = metric.positiveOnlyForFilter;

    // Sort best-to-worst respecting metric direction and putting <=0/N/A after valid values for positiveOnly metrics
    const sorted = [...items].sort((a, b) => {
      if (isPositiveValuation) {
        const aValid = a.value > 0;
        const bValid = b.value > 0;
        if (aValid && !bValid) return -1;
        if (!aValid && bValid) return 1;
        if (!aValid && !bValid) return a.symbol.localeCompare(b.symbol);
      }
      const diff = metric.direction === 'lower' ? a.value - b.value : b.value - a.value;
      return diff !== 0 ? diff : a.symbol.localeCompare(b.symbol);
    });

    const targetValue = metric.getValue(targetStock);
    const idx = sorted.findIndex((i) => i.symbol === targetStock.symbol);
    const positionIdx = idx >= 0 ? idx : 0;

    // Competition rank (1 + count strictly better than target)
    let strictlyBetterCount = 0;
    let tiedCount = 0;
    for (const item of sorted) {
      if (isPositiveValuation) {
        const tValid = targetValue > 0;
        const iValid = item.value > 0;
        if (!tValid && iValid) {
          strictlyBetterCount++;
          continue;
        }
        if (tValid && !iValid) continue;
        if (!tValid && !iValid) {
          tiedCount++;
          continue;
        }
      }
      if (Math.abs(item.value - targetValue) < 1e-6) {
        tiedCount++;
      } else if (
        (metric.direction === 'lower' && item.value < targetValue) ||
        (metric.direction === 'higher' && item.value > targetValue)
      ) {
        strictlyBetterCount++;
      }
    }

    const rank = strictlyBetterCount + 1;
    const total = sorted.length || 1;
    const leader = sorted[0] || null;
    const aheadNeighbor = positionIdx > 0 ? sorted[positionIdx - 1] : null;
    const behindNeighbor = positionIdx < sorted.length - 1 ? sorted[positionIdx + 1] : null;
    const behindCount = Math.max(0, total - rank - Math.max(0, tiedCount - 1));

    // Clear investor ranking explanation
    let driverNote = '';
    if (isPositiveValuation && targetValue <= 0) {
      driverNote = `${targetStock.symbol} ranks #${rank} of ${total} in ${metric.shortLabel} because it currently reports N/A or zero/negative data (${metric.format(targetValue)}), placing it behind the ${strictlyBetterCount} peers with valid positive readings.`;
    } else if (rank === 1) {
      driverNote = `${targetStock.symbol} holds #1 out of ${total} peers in ${metric.shortLabel} at ${metric.format(targetValue)} — ${
        metric.direction === 'lower' ? 'the lowest (most attractively priced / calmest)' : 'the highest'
      } in this comparison group${behindNeighbor ? `, ahead of #2 ${behindNeighbor.symbol} (${metric.format(behindNeighbor.value)})` : ''}.`;
    } else {
      const gapFromLeader = Math.abs(targetValue - (leader?.value ?? targetValue));
      const directionWord = metric.direction === 'lower' ? 'lower' : 'higher';
      driverNote = `${targetStock.symbol} ranks #${rank} out of ${total} (${metric.format(targetValue)}) because ${strictlyBetterCount} ${
        strictlyBetterCount === 1 ? 'peer achieves' : 'peers achieve'
      } a ${directionWord} ${metric.shortLabel}${
        leader ? ` (led by #1 ${leader.symbol} at ${metric.format(leader.value)}, a gap of ${metric.format(gapFromLeader)})` : ''
      }${tiedCount > 1 ? `, while ${tiedCount - 1} peers are tied at this exact level` : ''}.`;
    }

    // Add denominator / financial mechanics context
    let mechanismNote = '';
    if (metric.key === 'dividendYield') {
      mechanismNote =
        targetStock.dividendYield <= 0
          ? `Zero recorded payout in the trailing dividend cycle pushes ${targetStock.symbol} toward the bottom tier alongside ${Math.max(0, tiedCount - 1)} other non-payers.`
          : `Dividend Yield = Latest Dividend ÷ LTP (रू ${targetStock.ltp.toFixed(1)}). Either a higher payout % or a lower share price boosts yield rank.`;
    } else if (metric.key === 'peRatio') {
      const effEps = targetStock.eps;
      mechanismNote =
        targetValue <= 0
          ? `Negative or uncomputed EPS (रू ${effEps.toFixed(1)}) prevents a positive P/E multiple.`
          : `P/E = Share Price (रू ${targetStock.ltp.toFixed(1)}) ÷ EPS (रू ${effEps.toFixed(1)}). Lower P/E ranks closer to #1 for value seekers.`;
    } else if (metric.key === 'pbRatio') {
      mechanismNote =
        targetValue <= 0
          ? `Book value per share is unavailable for ${targetStock.symbol}, so P/B cannot rank among asset-backed peers.`
          : `P/B = LTP (रू ${targetStock.ltp.toFixed(1)}) ÷ Book Value (रू ${targetStock.bookValue.toFixed(1)}). A ratio closer to or below 1.0x ranks higher on asset discount.`;
    } else if (metric.key === 'roe') {
      mechanismNote = `ROE = (EPS ÷ Book Value) × 100. Higher percentages mean ${targetStock.symbol} extracts more net profit per रू 100 of equity.`;
    } else if (metric.key === 'marketCapArba') {
      mechanismNote = `Market Cap = Listed Shares × LTP (रू ${targetStock.ltp.toFixed(1)}). Larger institutions rank closer to #1.`;
    } else if (metric.key === 'stdDev30D') {
      mechanismNote = `Measures 30-day daily return swings. Calmer, low-swing stocks rank closer to #1 stability.`;
    } else {
      mechanismNote = `Compared against group median (${metric.format(medianVal)}) across ${total} securities in ${scope === 'sector' ? stock.sector : scope === 'assetClass' ? targetAssetClass : 'All NEPSE'}.`;
    }

    return {
      metric,
      rank,
      total,
      tiedCount,
      behindCount,
      value: targetValue,
      median: medianVal,
      leader,
      aheadNeighbor,
      behindNeighbor,
      driverNote,
      mechanismNote
    };
  };

  // Relative quadrant positioning & rankings of activeInspection vs peers
  const activeStanding = useMemo(() => {
    const xStanding = computeAxisStanding(xConfig, activeInspection, medianX);
    const yStanding = computeAxisStanding(yConfig, activeInspection, medianY);

    const xBetter =
      xConfig.direction === 'lower'
        ? xStanding.value > 0 && xStanding.value <= medianX
        : xStanding.value >= medianX;
    const yBetter =
      yConfig.direction === 'lower'
        ? yStanding.value > 0 && yStanding.value <= medianY
        : yStanding.value >= medianY;

    const quadrantSummary =
      xBetter && yBetter
        ? `Favorable Quadrant: Better than group median on both ${xConfig.shortLabel} and ${yConfig.shortLabel}.`
        : !xBetter && yBetter
        ? `Trade-Off Quadrant: Outperforms median on ${yConfig.shortLabel}, while trading/scoring behind median on ${xConfig.shortLabel}.`
        : xBetter && !yBetter
        ? `Selective Quadrant: Strong/discounted on ${xConfig.shortLabel}, but trails median on ${yConfig.shortLabel}.`
        : `Lagging Quadrant: Trails group median on both ${xConfig.shortLabel} and ${yConfig.shortLabel}.`;

    const xDiffText =
      medianX !== 0
        ? `${xStanding.value <= medianX ? 'Below' : 'Above'} median (${xConfig.format(medianX)})`
        : 'At baseline';

    return {
      x: xStanding,
      y: yStanding,
      quadrantSummary,
      xDiffText
    };
  }, [activeInspection, xConfig, yConfig, scatterData, medianX, medianY, scope, stock.sector, targetAssetClass]);

  return (
    <div className="p-4 bg-stone-900/50 border border-stone-800 rounded-xl space-y-3.5 font-mono text-xs">
      {/* Header Row */}
      <div className="flex flex-col gap-2.5 border-b border-stone-800 pb-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
              <Scale className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h4 className="text-sm font-bold text-white font-sans flex items-center gap-1.5 flex-wrap">
                <span>Peer Comparison Matrix</span>
                <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-stone-800 text-stone-300">
                  {stock.sector}
                </span>
              </h4>
              <span className="text-[11px] text-stone-400 block font-mono">
                Plotting {scatterData.length} of {peers.length} securities · Click any bubble to inspect
              </span>
            </div>
          </div>

          {/* Scope Toggle (Cleanly wrapped, zero overlap) */}
          <div className="flex items-center gap-1 p-1 bg-stone-950 rounded-lg border border-stone-800 text-[10px] flex-wrap">
            <button
              type="button"
              onClick={() => setScope('sector')}
              className={`px-2 py-1 rounded transition-colors whitespace-nowrap cursor-pointer ${
                scope === 'sector'
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-bold'
                  : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              Sector ({sectorCount})
            </button>
            <button
              type="button"
              onClick={() => setScope('assetClass')}
              className={`px-2 py-1 rounded transition-colors whitespace-nowrap cursor-pointer ${
                scope === 'assetClass'
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40 font-bold'
                  : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              {targetAssetClass} ({assetClassCount})
            </button>
            <button
              type="button"
              onClick={() => setScope('all')}
              className={`px-2 py-1 rounded transition-colors whitespace-nowrap cursor-pointer ${
                scope === 'all'
                  ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40 font-bold'
                  : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              All ({allStocks.length})
            </button>
          </div>
        </div>

        {/* Comparison Presets + Data Filter Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[10px] text-stone-500 uppercase flex items-center gap-1 mr-0.5">
              <SlidersHorizontal className="w-3 h-3" /> Presets:
            </span>
            {COMPARISON_PRESETS.map((preset) => {
              const isActive = xMetricKey === preset.x && yMetricKey === preset.y;
              return (
                <button
                  type="button"
                  key={preset.id}
                  onClick={() => {
                    setXMetricKey(preset.x);
                    setYMetricKey(preset.y);
                  }}
                  className={`px-2 py-1 rounded text-[10px] border transition-colors whitespace-nowrap cursor-pointer ${
                    isActive
                      ? 'bg-sky-500/20 text-sky-300 border-sky-500/50 font-bold'
                      : 'bg-stone-950 hover:bg-stone-800 text-stone-400 hover:text-stone-200 border-stone-800'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          <label className="flex items-center gap-1.5 text-[10px] text-stone-300 cursor-pointer select-none px-2 py-1 rounded bg-stone-950 border border-stone-800">
            <input
              type="checkbox"
              checked={hideZeroInvalid}
              onChange={(e) => setHideZeroInvalid(e.target.checked)}
              className="rounded border-stone-700 bg-stone-900 text-sky-500 focus:ring-0 cursor-pointer"
            />
            <span>Hide 0 / N/A</span>
          </label>
        </div>
      </div>

      {/* Clear Non-Overlapping X & Y Axis Selectors */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-stone-950/80 p-3 rounded-lg border border-stone-800/80">
        <div className="space-y-1 min-w-0">
          <label
            htmlFor="peer-scatter-x-axis"
            className="block text-[10px] text-stone-400 uppercase tracking-wider font-bold"
          >
            X-Axis Comparison Metric
          </label>
          <div className="relative">
            <select
              id="peer-scatter-x-axis"
              value={xMetricKey}
              onChange={(e) => setXMetricKey(e.target.value as ScatterMetricKey)}
              className="w-full appearance-none bg-stone-900 border border-stone-700/80 hover:border-stone-600 text-stone-100 rounded-md pl-2.5 pr-8 py-1.5 text-xs font-mono focus:outline-none focus:border-emerald-500 cursor-pointer truncate"
            >
              {METRIC_ORDER.map((k) => (
                <option key={k} value={k}>
                  {METRICS[k].label}
                </option>
              ))}
            </select>
            <ChevronDown className="w-3.5 h-3.5 text-stone-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>
        </div>

        <div className="space-y-1 min-w-0">
          <label
            htmlFor="peer-scatter-y-axis"
            className="block text-[10px] text-stone-400 uppercase tracking-wider font-bold"
          >
            Y-Axis Comparison Metric
          </label>
          <div className="relative">
            <select
              id="peer-scatter-y-axis"
              value={yMetricKey}
              onChange={(e) => setYMetricKey(e.target.value as ScatterMetricKey)}
              className="w-full appearance-none bg-stone-900 border border-stone-700/80 hover:border-stone-600 text-stone-100 rounded-md pl-2.5 pr-8 py-1.5 text-xs font-mono focus:outline-none focus:border-emerald-500 cursor-pointer truncate"
            >
              {METRIC_ORDER.map((k) => (
                <option key={k} value={k}>
                  {METRICS[k].label}
                </option>
              ))}
            </select>
            <ChevronDown className="w-3.5 h-3.5 text-stone-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>
        </div>
      </div>

      {/* Dedicated Benchmark Summary Strip (Prevents SVG Text Overlap) */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-stone-950/60 border border-stone-800/70 text-[10px]">
        <div className="flex items-center gap-3 flex-wrap">
          <span className="text-stone-400">
            Median {xConfig.shortLabel}:{' '}
            <strong className="text-stone-100">{xConfig.format(medianX)}</strong>
          </span>
          <span className="text-stone-600">·</span>
          <span className="text-stone-400">
            Median {yConfig.shortLabel}:{' '}
            <strong className="text-emerald-400">{yConfig.format(medianY)}</strong>
          </span>
        </div>
        <span className="text-stone-500">Dashed crosshairs = group medians</span>
      </div>

      {/* Recharts Scatter Chart */}
      <div className="relative pt-1">
        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ScatterChart margin={{ top: 12, right: 16, bottom: 12, left: -8 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#262626" />
              <XAxis
                type="number"
                dataKey="x"
                name={xConfig.shortLabel}
                unit={` ${xConfig.unit}`}
                stroke="#a8a29e"
                fontSize={10}
                tickLine={false}
              />
              <YAxis
                type="number"
                dataKey="y"
                name={yConfig.shortLabel}
                unit={` ${yConfig.unit}`}
                stroke="#a8a29e"
                fontSize={10}
                tickLine={false}
              />
              <ZAxis type="number" dataKey="z" range={[65, 420]} name="Market Cap" />
              <RechartsTooltip
                cursor={{ strokeDasharray: '3 3', stroke: '#52525b' }}
                content={({ active, payload }) => {
                  if (active && payload && payload.length) {
                    const data = payload[0].payload;
                    return (
                      <div className="bg-stone-950 border border-stone-700 rounded-lg p-2.5 shadow-2xl text-xs font-mono space-y-1 z-50">
                        <div className="flex items-center justify-between gap-3 border-b border-stone-800 pb-1">
                          <span className="font-bold text-white text-sm">{data.symbol}</span>
                          <span
                            className={`text-[10px] px-1.5 py-0.5 rounded font-bold ${
                              data.isCurrent
                                ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40'
                                : 'bg-stone-800 text-stone-300'
                            }`}
                          >
                            {data.isCurrent ? 'Target' : data.sector}
                          </span>
                        </div>
                        <div className="text-[11px] text-stone-400 truncate max-w-[210px]">{data.name}</div>
                        <div className="pt-1 space-y-0.5 text-[11px] tabular-nums">
                          <div className="flex justify-between gap-3">
                            <span className="text-stone-500">LTP:</span>
                            <span className="font-bold text-white">
                              रू {data.ltp.toFixed(1)} ({data.changePercent >= 0 ? '+' : ''}
                              {data.changePercent.toFixed(2)}%)
                            </span>
                          </div>
                          <div className="flex justify-between gap-3">
                            <span className="text-stone-500">{xConfig.shortLabel}:</span>
                            <span className="font-bold text-stone-200">{xConfig.format(data.x)}</span>
                          </div>
                          <div className="flex justify-between gap-3">
                            <span className="text-stone-500">{yConfig.shortLabel}:</span>
                            <span className="font-bold text-emerald-400">{yConfig.format(data.y)}</span>
                          </div>
                          <div className="flex justify-between gap-3">
                            <span className="text-stone-500">P/B · ROE:</span>
                            <span className="font-bold text-sky-300">
                              {data.pbRatio > 0 ? `${data.pbRatio.toFixed(2)}x` : 'N/A'} ·{' '}
                              {data.roe !== 0 ? `${data.roe.toFixed(1)}%` : 'N/A'}
                            </span>
                          </div>
                          <div className="flex justify-between gap-3">
                            <span className="text-stone-500">Market Cap:</span>
                            <span className="font-bold text-amber-300">
                              {data.marketCapCrores > 0
                                ? `रू ${(data.marketCapCrores / 100).toFixed(2)} Arba`
                                : 'N/A'}
                            </span>
                          </div>
                        </div>
                        <div className="text-[9px] text-stone-500 pt-1 border-t border-stone-800/80">
                          Click bubble to pin to inspector card
                        </div>
                      </div>
                    );
                  }
                  return null;
                }}
              />
              <ReferenceLine x={medianX} stroke="#52525b" strokeDasharray="4 4" />
              <ReferenceLine y={medianY} stroke="#52525b" strokeDasharray="4 4" />
              <Scatter
                data={scatterData}
                isAnimationActive={false}
                onClick={(entry: unknown) => {
                  const node = entry as { stockRef?: NepseStock; payload?: { stockRef?: NepseStock } } | null;
                  const clickedStock = node?.stockRef || node?.payload?.stockRef;
                  if (clickedStock) {
                    setSelectedPeerSymbol(clickedStock.symbol);
                  }
                }}
                className="cursor-pointer"
              >
                {scatterData.map((entry, index) => {
                  let fill = '#38bdf8';
                  let stroke = '#0284c7';
                  let strokeWidth = 1;

                  if (entry.isCurrent) {
                    fill = '#10b981';
                    stroke = '#34d399';
                    strokeWidth = 2.5;
                  } else if (entry.isSelected) {
                    fill = '#f59e0b';
                    stroke = '#fbbf24';
                    strokeWidth = 2.5;
                  } else if (entry.dividendYield === 0) {
                    fill = '#78716c';
                    stroke = '#57534e';
                  }

                  return (
                    <Cell
                      key={`scatter-cell-${entry.symbol}-${index}`}
                      fill={fill}
                      stroke={stroke}
                      strokeWidth={strokeWidth}
                    />
                  );
                })}
              </Scatter>
            </ScatterChart>
          </ResponsiveContainer>
        </div>

        {/* Legend Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-[10px] text-stone-400 font-mono border-t border-stone-800/80">
          <div className="flex items-center gap-3 flex-wrap">
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-emerald-400/50" />
              <span className="font-bold text-white">{stock.symbol} (Target)</span>
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-sky-400" />
              <span>Dividend Payer</span>
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-stone-500" />
              <span>0% Div / Non-Payer</span>
            </span>
            {selectedPeerSymbol && selectedPeerSymbol !== stock.symbol && (
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-400 ring-2 ring-amber-400/50" />
                <span className="font-bold text-amber-300">{selectedPeerSymbol} (Selected)</span>
              </span>
            )}
          </div>
          <span className="text-stone-500">Bubble size = Market Cap</span>
        </div>
      </div>

      {/* Production-Grade Populated Inspected Stock Card */}
      <div className="p-3.5 bg-stone-950/90 border border-stone-800 rounded-xl space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-bold text-base text-white">{activeInspection.symbol}</span>
              <span className="text-[11px] font-mono text-stone-400">
                {activeInspectionAssetClass} ·{' '}
                {activeInspection.symbol === stock.symbol ? 'Target Stock' : 'Selected Peer'}
              </span>
            </div>
            <div className="text-[11px] text-stone-400 truncate max-w-md">
              {activeInspection.name} · {activeInspection.sector}
            </div>
            <div className="flex items-center gap-3 text-[11px] font-mono tabular-nums pt-0.5 flex-wrap">
              <span className="text-emerald-400 font-semibold">
                {yConfig.shortLabel} Rank: #{activeStanding.y.rank} of {activeStanding.y.total}
              </span>
              <span className="text-stone-600">·</span>
              <span className="text-sky-300 font-semibold">
                {xConfig.shortLabel} Rank: #{activeStanding.x.rank} of {activeStanding.x.total}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {selectedPeerSymbol && selectedPeerSymbol !== stock.symbol && (
              <button
                type="button"
                onClick={() => setSelectedPeerSymbol(null)}
                className="px-2 py-1 rounded bg-stone-900 hover:bg-stone-800 text-stone-300 border border-stone-700 text-[10px] flex items-center gap-1 transition-colors cursor-pointer"
                title="Reset inspection card to primary stock"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset</span>
              </button>
            )}
            {activeInspection.symbol !== stock.symbol && onSelectStock && (
              <button
                type="button"
                onClick={() => onSelectStock(activeInspection)}
                className="px-2.5 py-1 rounded bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/40 text-[10px] font-bold flex items-center gap-1 transition-all cursor-pointer"
              >
                <span>Open {activeInspection.symbol} Dossier</span>
                <ArrowUpRight className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>

        {/* Rich 8-Metric Populated Comparison Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] tabular-nums">
          <div className="p-2 bg-stone-900/70 rounded-lg border border-stone-800/70">
            <span className="text-[9px] text-stone-500 block uppercase">LTP &amp; 1D Change</span>
            <span className="font-bold text-white block mt-0.5">
              रू {activeInspection.ltp.toFixed(1)}
            </span>
            <span
              className={`text-[10px] font-semibold ${
                activeInspection.changePercent >= 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {activeInspection.changePercent >= 0 ? '+' : ''}
              {activeInspection.changePercent.toFixed(2)}%
            </span>
          </div>

          <div className="p-2 bg-stone-900/70 rounded-lg border border-stone-800/70">
            <span className="text-[9px] text-stone-500 block uppercase">P/E Ratio</span>
            <span className="font-bold text-stone-100 block mt-0.5">
              {activePe > 0 ? `${activePe.toFixed(1)}x` : 'N/A'}
            </span>
            <span className="text-[10px] text-stone-400">
              EPS: {activeInspection.eps !== 0 ? `रू ${activeInspection.eps.toFixed(1)}` : 'N/A'}
            </span>
          </div>

          <div className="p-2 bg-stone-900/70 rounded-lg border border-stone-800/70">
            <span className="text-[9px] text-stone-500 block uppercase">P/B Ratio</span>
            <span className="font-bold text-stone-100 block mt-0.5">
              {activePb > 0 ? `${activePb.toFixed(2)}x` : 'N/A'}
            </span>
            <span className="text-[10px] text-stone-400">
              BV: {activeInspection.bookValue > 0 ? `रू ${activeInspection.bookValue.toFixed(1)}` : 'N/A'}
            </span>
          </div>

          <div className="p-2 bg-stone-900/70 rounded-lg border border-stone-800/70">
            <span className="text-[9px] text-stone-500 block uppercase">ROE %</span>
            <span
              className={`font-bold block mt-0.5 ${
                activeRoe >= 12 ? 'text-emerald-400' : activeRoe > 0 ? 'text-sky-300' : 'text-stone-400'
              }`}
            >
              {activeRoe !== 0 ? `${activeRoe.toFixed(1)}%` : 'N/A'}
            </span>
            <span className="text-[10px] text-stone-400">EPS / Book Value</span>
          </div>

          <div className="p-2 bg-stone-900/70 rounded-lg border border-stone-800/70">
            <span className="text-[9px] text-stone-500 block uppercase">Dividend Yield</span>
            <span
              className={`font-bold block mt-0.5 ${
                activeInspection.dividendYield > 0 ? 'text-emerald-400' : 'text-amber-400'
              }`}
            >
              {activeInspection.dividendYield.toFixed(2)}%
            </span>
            <span className="text-[10px] text-stone-400">Trailing Yield</span>
          </div>

          <div className="p-2 bg-stone-900/70 rounded-lg border border-stone-800/70">
            <span className="text-[9px] text-stone-500 block uppercase">Market Cap</span>
            <span className="font-bold text-sky-300 block mt-0.5">
              {activeInspection.marketCapCrores > 0
                ? `रू ${(activeInspection.marketCapCrores / 100).toFixed(2)} Arba`
                : 'N/A'}
            </span>
            <span className="text-[10px] text-stone-400">
              {activeInspection.marketCapCrores > 0
                ? `${activeInspection.marketCapCrores.toLocaleString()} Cr`
                : 'Fixed / Uncomputed'}
            </span>
          </div>

          <div className="p-2 bg-stone-900/70 rounded-lg border border-stone-800/70">
            <span className="text-[9px] text-stone-500 block uppercase">Daily Turnover</span>
            <span className="font-bold text-stone-100 block mt-0.5">
              रू {(activeInspection.turnover / 10_000_000).toFixed(2)} Cr
            </span>
            <span className="text-[10px] text-stone-400">
              {activeInspection.volume.toLocaleString()} sh
            </span>
          </div>

          <div className="p-2 bg-stone-900/70 rounded-lg border border-stone-800/70">
            <span className="text-[9px] text-stone-500 block uppercase">
              {activeVol.isRangeProxy ? '52W Range Proxy' : 'Realized Vol'}
            </span>
            <span
              className={`font-bold block mt-0.5 ${
                activeVol.volBasis === 'INSUFFICIENT_DATA'
                  ? 'text-stone-400'
                  : activeVol.riskTier === 'HIGH' || activeVol.riskTier === 'EXTREME'
                  ? 'text-rose-400'
                  : 'text-emerald-400'
              }`}
              title={activeVol.volBasisLabel}
            >
              {activeVol.volBasis === 'INSUFFICIENT_DATA'
                ? 'INSUFFICIENT_DATA'
                : `${activeVol.stdDev30D.toFixed(1)}% (${activeVol.riskTier}${activeVol.isRangeProxy ? ' · proxy' : ''})`}
            </span>
            <span className="text-[10px] text-stone-400">
              {activeStanding.xDiffText}
            </span>
          </div>
        </div>

        {/* Peer Ranking & Positioning Explanation Desk */}
        <div className="pt-3 border-t border-stone-800 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-sans font-bold text-white">
              <Info className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              <span>
                Why {activeInspection.symbol} Ranks #
                {explainAxis === 'y' ? activeStanding.y.rank : activeStanding.x.rank} of{' '}
                {explainAxis === 'y' ? activeStanding.y.total : activeStanding.x.total}
              </span>
            </div>

            <div className="flex items-center gap-1 p-0.5 bg-stone-900 rounded-md border border-stone-800 text-[10px]">
              <button
                type="button"
                onClick={() => setExplainAxis('y')}
                className={`px-2 py-1 rounded transition-colors cursor-pointer whitespace-nowrap ${
                  explainAxis === 'y'
                    ? 'bg-emerald-500/20 text-emerald-300 font-bold'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                {yConfig.shortLabel} (#{activeStanding.y.rank})
              </button>
              <button
                type="button"
                onClick={() => setExplainAxis('x')}
                className={`px-2 py-1 rounded transition-colors cursor-pointer whitespace-nowrap ${
                  explainAxis === 'x'
                    ? 'bg-sky-500/20 text-sky-300 font-bold'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                {xConfig.shortLabel} (#{activeStanding.x.rank})
              </button>
            </div>
          </div>

          {(() => {
            const exp = explainAxis === 'y' ? activeStanding.y : activeStanding.x;
            return (
              <div className="space-y-2.5">
                <div className="p-2.5 rounded-lg bg-stone-900/70 border border-stone-800/80 text-xs font-sans text-stone-300 leading-relaxed space-y-1">
                  <p>{exp.driverNote}</p>
                  <p className="text-[11px] text-stone-400">{exp.mechanismNote}</p>
                  <p className="text-[11px] text-sky-300/90 pt-0.5">{activeStanding.quadrantSummary}</p>
                </div>

                {/* Clickable Rank Neighbor Ladder (#1 Leader, Just Ahead, Active, Just Behind) */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[10px] text-stone-400 uppercase font-mono">
                    <span>Peer Rank Comparison Ladder (Click peer to inspect)</span>
                    <span>Group Median: {exp.metric.format(exp.median)}</span>
                  </div>

                  <div className="border border-stone-800/80 rounded-lg overflow-hidden divide-y divide-stone-800/70 text-[11px] font-mono tabular-nums bg-stone-900/40">
                    {exp.leader && exp.leader.symbol !== activeInspection.symbol && (
                      <button
                        type="button"
                        onClick={() => setSelectedPeerSymbol(exp.leader!.symbol)}
                        className="w-full px-2.5 py-1.5 flex items-center justify-between gap-2 text-left hover:bg-stone-800/70 transition-colors cursor-pointer"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-amber-400 font-bold w-10 shrink-0">#1</span>
                          <Trophy className="w-3 h-3 text-amber-400 shrink-0" />
                          <span className="font-bold text-white">{exp.leader.symbol}</span>
                          <span className="text-stone-400 font-sans truncate text-[10px]">
                            Leader · {exp.leader.sector}
                          </span>
                        </div>
                        <span className="text-amber-300 font-bold shrink-0">
                          {exp.metric.format(exp.leader.value)}
                        </span>
                      </button>
                    )}

                    {exp.aheadNeighbor &&
                      exp.aheadNeighbor.symbol !== exp.leader?.symbol && (
                        <button
                          type="button"
                          onClick={() => setSelectedPeerSymbol(exp.aheadNeighbor!.symbol)}
                          className="w-full px-2.5 py-1.5 flex items-center justify-between gap-2 text-left hover:bg-stone-800/70 transition-colors cursor-pointer"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-stone-400 w-10 shrink-0">
                              #{Math.max(1, exp.rank - 1)}
                            </span>
                            <span className="font-semibold text-stone-200">
                              {exp.aheadNeighbor.symbol}
                            </span>
                            <span className="text-stone-500 font-sans truncate text-[10px]">
                              Just Ahead · {exp.aheadNeighbor.sector}
                            </span>
                          </div>
                          <span className="text-stone-200 shrink-0">
                            {exp.metric.format(exp.aheadNeighbor.value)}
                          </span>
                        </button>
                      )}

                    <div className="w-full px-2.5 py-1.5 flex items-center justify-between gap-2 bg-emerald-500/10">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-emerald-400 font-bold w-10 shrink-0">#{exp.rank}</span>
                        <span className="font-bold text-white">{activeInspection.symbol}</span>
                        <span className="text-emerald-300/90 font-sans truncate text-[10px]">
                          Inspected · {activeInspection.sector}
                        </span>
                      </div>
                      <span className="text-emerald-300 font-bold shrink-0">
                        {exp.metric.format(exp.value)}
                      </span>
                    </div>

                    {exp.behindNeighbor && (
                      <button
                        type="button"
                        onClick={() => setSelectedPeerSymbol(exp.behindNeighbor!.symbol)}
                        className="w-full px-2.5 py-1.5 flex items-center justify-between gap-2 text-left hover:bg-stone-800/70 transition-colors cursor-pointer"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-stone-400 w-10 shrink-0">
                            #{Math.min(exp.total, exp.rank + 1)}
                          </span>
                          <span className="font-semibold text-stone-200">
                            {exp.behindNeighbor.symbol}
                          </span>
                          <span className="text-stone-500 font-sans truncate text-[10px]">
                            Just Behind · {exp.behindNeighbor.sector}
                          </span>
                        </div>
                        <span className="text-stone-300 shrink-0">
                          {exp.metric.format(exp.behindNeighbor.value)}
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })()}
        </div>
      </div>
    </div>
  );
};
