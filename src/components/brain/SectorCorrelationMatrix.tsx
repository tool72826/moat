import React, { useState, useMemo } from 'react';
import {
  Building2,
  TrendingUp,
  TrendingDown,
  Layers,
  ArrowRight,
  Info,
  Sparkles,
  ExternalLink,
  ChevronRight,
  CheckCircle2,
  Grid,
  Scale,
  Zap,
  Activity
} from 'lucide-react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip as RechartsTooltip,
  Legend
} from 'recharts';
import { NepseStock, NEPSE_SECTORS } from '../../data/nepseData';
import { useMarketSnapshot, useLiveChartPulse } from '../../services/marketDataService';
import {
  computeSectorCorrelationMatrix,
  SectorCorrelationMatrixResult,
  PeerCorrelationItem,
  getCorrelationStrength
} from '../../utils/sectorCorrelation';
import { generate30DayPriceHistory } from '../../utils/sparklineData';
import { spatialAudio } from '../../utils/spatialAudio';

interface Props {
  initialSelectedSymbol?: string;
  onSelectStock?: (symbol: string) => void;
  onClose?: () => void;
}

export const SectorCorrelationMatrix: React.FC<Props> = ({
  initialSelectedSymbol = 'NABIL',
  onSelectStock,
  onClose
}) => {
  const { history30dMap } = useMarketSnapshot();
  const { pulsedStocks: allStocks } = useLiveChartPulse(10_000);

  const [activeSymbol, setActiveSymbol] = useState<string>(initialSelectedSymbol);
  const [hoveredCell, setHoveredCell] = useState<{ row: string; col: string; r: number } | null>(null);
  const [selectedPeerComparison, setSelectedPeerComparison] = useState<string | null>(null);

  const currentStock = useMemo(() => {
    return allStocks.find((s) => s.symbol === activeSymbol) || allStocks[0];
  }, [allStocks, activeSymbol]);

  // Compute correlation matrix for current stock's sector strictly from real 30-day closing price histories
  const correlationResult: SectorCorrelationMatrixResult = useMemo(() => {
    if (!currentStock) {
      return {
        sector: 'Commercial Banks',
        symbols: [],
        stocks: [],
        matrix: [],
        targetStockCorrelations: [],
        meanSectorCorrelation: 0,
        highestCorrelatedPeer: null,
        lowestCorrelatedPeer: null
      };
    }
    return computeSectorCorrelationMatrix(currentStock, allStocks, history30dMap);
  }, [currentStock, allStocks, history30dMap]);

  const {
    sector,
    symbols,
    stocks: sectorStocks,
    matrix,
    targetStockCorrelations,
    meanSectorCorrelation,
    highestCorrelatedPeer,
    lowestCorrelatedPeer
  } = correlationResult;

  // Selected peer for 30-day overlay chart
  const activeComparisonPeer = useMemo(() => {
    if (selectedPeerComparison) {
      return sectorStocks.find((s) => s.symbol === selectedPeerComparison) || highestCorrelatedPeer?.peerStock || null;
    }
    return highestCorrelatedPeer?.peerStock || null;
  }, [sectorStocks, selectedPeerComparison, highestCorrelatedPeer]);

  // Comparative 30-Day normalized returns for Recharts overlay
  const comparativeChartData = useMemo(() => {
    if (!activeComparisonPeer || !currentStock) return [];
    const stockHistory = generate30DayPriceHistory(currentStock, history30dMap[currentStock.symbol]);
    const peerHistory = generate30DayPriceHistory(activeComparisonPeer, history30dMap[activeComparisonPeer.symbol]);

    return stockHistory.points.map((p, idx) => {
      const peerPoint = peerHistory.points[idx] || peerHistory.points[peerHistory.points.length - 1];
      return {
        date: p.date,
        fullDate: p.fullDate,
        targetReturn: p.changeFromBase,
        peerReturn: peerPoint ? peerPoint.changeFromBase : 0,
        targetPrice: p.price,
        peerPrice: peerPoint ? peerPoint.price : 0
      };
    });
  }, [currentStock, activeComparisonPeer, history30dMap]);

  const sectorMeta = NEPSE_SECTORS[sector];

  if (!currentStock) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-stone-950 text-stone-400 font-mono text-xs p-8">
        Synchronizing NEPSE equity price histories for correlation matrix...
      </div>
    );
  }

  // Cell color helper
  const getCellBgColor = (val: number, isSelected: boolean) => {
    if (isSelected) return 'rgba(56, 189, 248, 0.35)'; // Sky highlight
    if (val >= 0.85) return 'rgba(16, 185, 129, 0.45)'; // Strong emerald
    if (val >= 0.65) return 'rgba(52, 211, 153, 0.35)'; // Green
    if (val >= 0.40) return 'rgba(56, 189, 248, 0.25)'; // Sky
    if (val >= 0.15) return 'rgba(148, 163, 184, 0.20)'; // Slate
    if (val >= 0.0) return 'rgba(148, 163, 184, 0.10)';
    return 'rgba(239, 68, 68, 0.30)'; // Red
  };

  return (
    <div className="w-full h-full flex flex-col bg-stone-950 text-stone-100 font-mono text-xs overflow-y-auto no-scrollbar p-5 space-y-5">
      {/* Top Controls: Sector Indicator & Stock Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 bg-stone-900/80 border border-stone-800 rounded-2xl shadow-xl backdrop-blur-md">
        <div className="flex items-center gap-3">
          <div
            className="w-10 h-10 rounded-xl flex items-center justify-center font-bold text-white shadow-md"
            style={{
              backgroundColor: sectorMeta ? `${sectorMeta.color}25` : '#0284c7',
              border: `1px solid ${sectorMeta ? sectorMeta.color : '#38bdf8'}`
            }}
          >
            <Grid className="w-5 h-5" style={{ color: sectorMeta ? sectorMeta.color : '#38bdf8' }} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="font-display font-bold text-base text-white tracking-wide">
                NEPSE Sector Correlation Matrix
              </h3>
              <span
                className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider"
                style={{
                  backgroundColor: sectorMeta ? `${sectorMeta.color}20` : '#38bdf820',
                  color: sectorMeta ? sectorMeta.color : '#38bdf8',
                  border: `1px solid ${sectorMeta ? sectorMeta.color : '#38bdf8'}40`
                }}
              >
                {sector}
              </span>
            </div>
            <p className="text-[11px] text-stone-400">
              Pearson co-movement coefficient ($r$) across 30-day daily return distributions
            </p>
          </div>
        </div>

        {/* Anchor Stock Selector */}
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-stone-400 uppercase">Anchor Stock:</span>
          <select
            value={activeSymbol}
            onChange={(e) => {
              setActiveSymbol(e.target.value);
              setSelectedPeerComparison(null);
              spatialAudio.playTick();
            }}
            className="bg-stone-900 border border-stone-700 hover:border-stone-500 rounded-lg px-3 py-1.5 text-xs text-white font-bold outline-none cursor-pointer shadow-sm transition-colors"
          >
            <optgroup label={`${sector} Sector Stocks`}>
              {sectorStocks.map((s) => (
                <option key={s.symbol} value={s.symbol}>
                  {s.symbol} - {s.name}
                </option>
              ))}
            </optgroup>
            <optgroup label="Switch to Other Tickers">
              {allStocks
                .filter((s) => s.sector !== sector)
                .map((s) => (
                  <option key={s.symbol} value={s.symbol}>
                    {s.symbol} ({s.sector})
                  </option>
                ))}
            </optgroup>
          </select>
        </div>
      </div>

      {/* Primary KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {/* Anchor Stock Card */}
        <div className="p-3.5 rounded-xl bg-stone-900/60 border border-stone-800 space-y-1">
          <span className="text-[10px] text-stone-400 uppercase tracking-wider block font-bold">
            Anchor Asset
          </span>
          <div className="flex items-baseline justify-between">
            <span className="text-xl font-bold text-white font-sans">{currentStock.symbol}</span>
            <span className="text-xs text-stone-400">रू {currentStock.ltp.toFixed(1)}</span>
          </div>
          <span className="text-[11px] text-stone-400 line-clamp-1">{currentStock.name}</span>
        </div>

        {/* Sector Mean Correlation */}
        <div className="p-3.5 rounded-xl bg-stone-900/60 border border-stone-800 space-y-1">
          <span className="text-[10px] text-stone-400 uppercase tracking-wider block font-bold">
            Sector Mean Co-Movement
          </span>
          <div className="flex items-baseline justify-between">
            <span className="text-xl font-bold text-sky-400 tabular-nums">
              +{meanSectorCorrelation.toFixed(2)}
            </span>
            <span className="text-[10px] text-stone-400">Sector Baseline</span>
          </div>
          <span className="text-[11px] text-stone-400">
            Average pairwise correlation across {symbols.length} peers
          </span>
        </div>

        {/* Highest Correlated Peer */}
        {highestCorrelatedPeer ? (
          <div
            onClick={() => {
              setSelectedPeerComparison(highestCorrelatedPeer.peerSymbol);
              spatialAudio.playTick();
            }}
            className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 space-y-1 cursor-pointer hover:bg-emerald-500/15 transition-all shadow-sm"
          >
            <div className="flex items-center justify-between">
              <span className="text-[10px] text-emerald-400 uppercase tracking-wider font-bold">
                Primary Co-Mover
              </span>
              <span className="text-[10px] text-emerald-300 font-bold tabular-nums">
                r = +{highestCorrelatedPeer.correlation.toFixed(2)}
              </span>
            </div>
            <div className="flex items-baseline justify-between">
              <span className="text-xl font-bold text-white font-sans">
                {highestCorrelatedPeer.peerSymbol}
              </span>
              <span className="text-[10px] text-emerald-300">
                R²: {(highestCorrelatedPeer.rSquared * 100).toFixed(0)}%
              </span>
            </div>
            <span className="text-[11px] text-stone-300 line-clamp-1">
              {highestCorrelatedPeer.peerName}
            </span>
          </div>
        ) : (
          <div className="p-3.5 rounded-xl bg-stone-900/60 border border-stone-800">
            <span className="text-stone-500">Sole listed asset in sub-segment</span>
          </div>
        )}

        {/* Lowest Correlated Peer (Diversifier) */}
        {lowestCorrelatedPeer ? (
          <div
            onClick={() => {
              setSelectedPeerComparison(lowestCorrelatedPeer.peerSymbol);
              spatialAudio.playTick();
            }}
            className="p-3.5 rounded-xl bg-purple-500/10 border border-purple-500/30 space-y-1 cursor-pointer hover:bg-purple-500/15 transition-all shadow-sm"
          >
            <div className="flex items-center justify-between">
              <span className="text-[10px] text-purple-400 uppercase tracking-wider font-bold">
                Key Diversifier
              </span>
              <span className="text-[10px] text-purple-300 font-bold tabular-nums">
                r = {lowestCorrelatedPeer.correlation >= 0 ? '+' : ''}{lowestCorrelatedPeer.correlation.toFixed(2)}
              </span>
            </div>
            <div className="flex items-baseline justify-between">
              <span className="text-xl font-bold text-white font-sans">
                {lowestCorrelatedPeer.peerSymbol}
              </span>
              <span className="text-[10px] text-purple-300">
                Lowest Coupling
              </span>
            </div>
            <span className="text-[11px] text-stone-300 line-clamp-1">
              {lowestCorrelatedPeer.peerName}
            </span>
          </div>
        ) : (
          <div className="p-3.5 rounded-xl bg-stone-900/60 border border-stone-800">
            <span className="text-stone-500">No alternate peers</span>
          </div>
        )}
      </div>

      {/* Main Grid & Comparative Chart Section */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Column: N x N Matrix Heatmap Grid */}
        <div className="lg:col-span-7 bg-stone-900/60 border border-stone-800 rounded-2xl p-4 shadow-xl space-y-3">
          <div className="flex items-center justify-between border-b border-stone-800 pb-2.5">
            <div className="flex items-center gap-2">
              <Grid className="w-4 h-4 text-sky-400" />
              <span className="font-bold text-sm text-white">
                {sector} Pairwise Correlation Grid
              </span>
            </div>
            <span className="text-[11px] text-stone-400">
              Hover cell to inspect pair rationale
            </span>
          </div>

          {/* Matrix Table */}
          <div className="overflow-x-auto pb-2">
            <table className="w-full text-center border-collapse">
              <thead>
                <tr>
                  <th className="p-2 text-left text-[11px] text-stone-500 border-b border-stone-800 font-bold">
                    Ticker
                  </th>
                  {symbols.map((sym) => (
                    <th
                      key={sym}
                      className={`p-2 text-xs font-bold border-b border-stone-800 ${
                        sym === activeSymbol ? 'text-sky-400 font-sans' : 'text-stone-300'
                      }`}
                    >
                      {sym}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {symbols.map((rowSym, rowIdx) => {
                  const isTargetRow = rowSym === activeSymbol;
                  return (
                    <tr
                      key={rowSym}
                      className={`transition-colors ${
                        isTargetRow ? 'bg-sky-500/10' : 'hover:bg-stone-800/40'
                      }`}
                    >
                      <td className="p-2 text-left font-bold text-xs text-stone-200 border-b border-stone-800/60">
                        <span className={rowSym === activeSymbol ? 'text-sky-400 font-bold' : ''}>
                          {rowSym}
                        </span>
                      </td>
                      {symbols.map((colSym, colIdx) => {
                        const val = matrix[rowIdx][colIdx];
                        const isSelf = rowIdx === colIdx;
                        const isCellHovered =
                          hoveredCell?.row === rowSym && hoveredCell?.col === colSym;

                        return (
                          <td
                            key={colSym}
                            onMouseEnter={() =>
                              setHoveredCell({ row: rowSym, col: colSym, r: val })
                            }
                            onMouseLeave={() => setHoveredCell(null)}
                            onClick={() => {
                              if (!isSelf) {
                                setSelectedPeerComparison(colSym);
                                spatialAudio.playTick();
                              }
                            }}
                            className={`p-2 border border-stone-800/40 text-xs font-bold cursor-pointer transition-transform tabular-nums ${
                              isCellHovered ? 'scale-105 ring-2 ring-sky-400 z-10' : ''
                            }`}
                            style={{
                              backgroundColor: getCellBgColor(val, isCellHovered),
                              color: isSelf ? '#94a3b8' : val >= 0.6 ? '#ffffff' : val >= 0.3 ? '#e2e8f0' : '#fca5a5'
                            }}
                          >
                            {isSelf ? '1.00' : (val >= 0 ? `+${val.toFixed(2)}` : val.toFixed(2))}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Color Scale Legend */}
          <div className="flex flex-wrap items-center justify-between text-[10px] text-stone-400 pt-2 border-t border-stone-800">
            <div className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-xs bg-[#10b981]/50 border border-emerald-400" />
              <span>Very High (&gt;0.80)</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-xs bg-[#34d399]/40 border border-green-400" />
              <span>Strong (0.60–0.80)</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-xs bg-[#38bdf8]/30 border border-sky-400" />
              <span>Moderate (0.35–0.60)</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-xs bg-[#94a3b8]/20 border border-slate-400" />
              <span>Low (0.00–0.35)</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-xs bg-[#ef4444]/30 border border-rose-400" />
              <span>Inverse (&lt;0.00)</span>
            </div>
          </div>

          {/* Hovered Cell Detail Card */}
          {hoveredCell && (
            <div className="p-3 rounded-xl bg-stone-950 border border-sky-500/40 text-xs text-stone-300 space-y-1 shadow-lg animate-in fade-in duration-150">
              <div className="flex items-center justify-between text-sky-400 font-bold">
                <span>
                  {hoveredCell.row} ↔ {hoveredCell.col}
                </span>
                <span className="tabular-nums">
                  Correlation: {hoveredCell.r >= 0 ? `+${hoveredCell.r.toFixed(2)}` : hoveredCell.r.toFixed(2)}
                </span>
              </div>
              <p className="text-[11px] text-stone-400 font-sans leading-relaxed">
                {hoveredCell.row === hoveredCell.col
                  ? `Identity self-correlation for ${hoveredCell.row}. Price movement is 100% matched to itself.`
                  : `Empirical 30-day co-movement coefficient. Indicates that approx. ${(hoveredCell.r * hoveredCell.r * 100).toFixed(0)}% of price variance between ${hoveredCell.row} and ${hoveredCell.col} moves in tandem.`}
              </p>
            </div>
          )}
        </div>

        {/* Right Column: Comparative Return Chart & Peer Rankings */}
        <div className="lg:col-span-5 space-y-4">
          {/* Comparative 30-Day Normalized Return Chart */}
          {activeComparisonPeer && (
            <div className="bg-stone-900/60 border border-stone-800 rounded-2xl p-4 shadow-xl space-y-3">
              <div className="flex items-center justify-between border-b border-stone-800 pb-2.5">
                <div className="flex items-center gap-2">
                  <Activity className="w-4 h-4 text-emerald-400" />
                  <span className="font-bold text-sm text-white">
                    30-Day Co-Movement Trajectory
                  </span>
                </div>
                <div className="flex items-center gap-3 text-[11px]">
                  <span className="flex items-center gap-1.5 text-sky-400 font-bold">
                    <span className="w-2.5 h-2.5 rounded-full bg-sky-400" />
                    {currentStock.symbol}
                  </span>
                  <span className="flex items-center gap-1.5 text-emerald-400 font-bold">
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-400" />
                    {activeComparisonPeer.symbol}
                  </span>
                </div>
              </div>

              {/* Recharts Dual-Trajectory Chart */}
              <div className="h-44 w-full -mx-1">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={comparativeChartData} margin={{ top: 5, right: 10, left: -20, bottom: 5 }}>
                    <XAxis dataKey="date" stroke="#64748b" fontSize={10} tickLine={false} />
                    <YAxis stroke="#64748b" fontSize={10} unit="%" tickLine={false} />
                    <RechartsTooltip
                      content={({ active, payload }) => {
                        if (active && payload && payload.length) {
                          const item = payload[0].payload;
                          return (
                            <div className="bg-stone-950/95 border border-stone-800 p-2.5 rounded-lg shadow-xl text-xs font-mono space-y-1">
                              <div className="text-stone-400 text-[10px]">{item.fullDate}</div>
                              <div className="text-sky-400 font-bold">
                                {currentStock.symbol}: {item.targetReturn >= 0 ? '+' : ''}{item.targetReturn.toFixed(2)}% (रू {item.targetPrice})
                              </div>
                              <div className="text-emerald-400 font-bold">
                                {activeComparisonPeer.symbol}: {item.peerReturn >= 0 ? '+' : ''}{item.peerReturn.toFixed(2)}% (रू {item.peerPrice})
                              </div>
                            </div>
                          );
                        }
                        return null;
                      }}
                    />
                    <Line
                      type="monotone"
                      dataKey="targetReturn"
                      stroke="#38bdf8"
                      strokeWidth={2.5}
                      dot={false}
                      isAnimationActive={false}
                      name={currentStock.symbol}
                    />
                    <Line
                      type="monotone"
                      dataKey="peerReturn"
                      stroke="#10b981"
                      strokeWidth={2}
                      strokeDasharray="4 2"
                      dot={false}
                      isAnimationActive={false}
                      name={activeComparisonPeer.symbol}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>

              <div className="p-2.5 rounded-lg bg-stone-950/70 border border-stone-800 text-[11px] text-stone-300 font-sans leading-relaxed">
                Co-movement between <strong>{currentStock.symbol}</strong> and <strong>{activeComparisonPeer.symbol}</strong> exhibits a Pearson correlation of <strong className="text-emerald-400">+{correlationResult.targetStockCorrelations.find((p) => p.peerSymbol === activeComparisonPeer.symbol)?.correlation.toFixed(2)}</strong>.
              </div>
            </div>
          )}

          {/* Sector Peers Correlation Ranking List */}
          <div className="bg-stone-900/60 border border-stone-800 rounded-2xl p-4 shadow-xl space-y-2.5">
            <div className="flex items-center justify-between border-b border-stone-800 pb-2">
              <span className="font-bold text-xs uppercase tracking-wider text-stone-300">
                {currentStock.symbol} Peer Rankings ({targetStockCorrelations.length})
              </span>
              <span className="text-[10px] text-stone-500">Sorted by correlation</span>
            </div>

            <div className="space-y-2 max-h-64 overflow-y-auto no-scrollbar pr-1">
              {targetStockCorrelations.map((p) => {
                const isSelected = p.peerSymbol === activeComparisonPeer?.symbol;
                return (
                  <div
                    key={p.peerSymbol}
                    onClick={() => {
                      if (!p.isTargetStock) {
                        setSelectedPeerComparison(p.peerSymbol);
                        spatialAudio.playTick();
                      }
                    }}
                    className={`p-2.5 rounded-xl border transition-all cursor-pointer space-y-1.5 ${
                      p.isTargetStock
                        ? 'bg-sky-500/10 border-sky-500/40 cursor-default'
                        : isSelected
                        ? 'bg-stone-850 border-emerald-500/50 shadow-md ring-1 ring-emerald-500/20'
                        : 'bg-stone-950/70 hover:bg-stone-850 border-stone-800/80'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-white text-xs">{p.peerSymbol}</span>
                        <span className="text-[10px] text-stone-400 truncate max-w-[140px]">
                          {p.peerName}
                        </span>
                        {p.isTargetStock && (
                          <span className="px-1.5 py-0.2 rounded bg-sky-500/20 text-sky-300 text-[9px] uppercase font-bold">
                            Target
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2 tabular-nums">
                        <span
                          className="font-bold text-xs"
                          style={{ color: p.color }}
                        >
                          {p.correlation >= 0 ? `+${p.correlation.toFixed(2)}` : p.correlation.toFixed(2)}
                        </span>
                        <span className="text-[10px] text-stone-500">
                          R²: {(p.rSquared * 100).toFixed(0)}%
                        </span>
                      </div>
                    </div>

                    {/* Progress Bar of Correlation Magnitude */}
                    <div className="w-full bg-stone-800 h-1.5 rounded-full overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all"
                        style={{
                          width: `${Math.max(8, Math.abs(p.correlation) * 100)}%`,
                          backgroundColor: p.color
                        }}
                      />
                    </div>

                    <div className="flex items-center justify-between text-[10px] text-stone-400 font-sans">
                      <span className="truncate pr-2">{p.rationale}</span>
                      {onSelectStock && !p.isTargetStock && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectStock(p.peerSymbol);
                            spatialAudio.playSelect(true);
                          }}
                          className="text-sky-400 hover:text-sky-300 font-mono text-[10px] flex items-center gap-1 shrink-0 hover:underline"
                        >
                          <span>Focus</span>
                          <ChevronRight className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
