import React, { useState, useMemo } from 'react';
import {
  Filter,
  Search,
  Download,
  Calendar,
  ArrowUpDown,
  X,
  ChevronRight
} from 'lucide-react';
import { useEscapeToClose } from '../../hooks/useOverlayDismiss';
import { NepseStock, NEPSE_SECTORS } from '../../data/nepseData';
import { useStockDetail } from '../../services/marketDataService';
import {
  ResponsiveContainer,
  ComposedChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Legend
} from 'recharts';

interface Props {
  stocks: NepseStock[];
  onSelectStock?: (stock: NepseStock) => void;
}

export type HeatmapMetricMode = 'eps' | 'pe_ratio' | 'pb_ratio' | 'earnings_cr';

export interface StockFundamentalsRow {
  symbol: string;
  name: string;
  sector: string;
  ltp: number;
  eps: number;
  peRatio: number;
  bookValue: number;
  pbRatio: number;
  dividendYield: number;
  marketCapCrores: number;
  estAnnualEarningsCr: number;
}

function buildFundamentalRow(stock: NepseStock): StockFundamentalsRow {
  const pbRatio = stock.bookValue > 0 ? Number((stock.ltp / stock.bookValue).toFixed(2)) : 0;
  const estAnnualEarningsCr =
    stock.peRatio > 0 && stock.marketCapCrores > 0
      ? Number((stock.marketCapCrores / stock.peRatio).toFixed(2))
      : 0;

  return {
    symbol: stock.symbol,
    name: stock.name,
    sector: stock.sector,
    ltp: stock.ltp,
    eps: Number((stock.eps || 0).toFixed(2)),
    peRatio: Number((stock.peRatio || 0).toFixed(2)),
    bookValue: Number((stock.bookValue || 0).toFixed(2)),
    pbRatio,
    dividendYield: Number((stock.dividendYield || 0).toFixed(2)),
    marketCapCrores: stock.marketCapCrores,
    estAnnualEarningsCr
  };
}

export const SeasonalEarningsHeatmap: React.FC<Props> = ({ stocks, onSelectStock }) => {
  const [metricMode, setMetricMode] = useState<HeatmapMetricMode>('eps');
  const [selectedSector, setSelectedSector] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortField, setSortField] = useState<'symbol' | 'eps' | 'peRatio' | 'pbRatio' | 'bookValue' | 'estAnnualEarningsCr' | 'dividendYield'>('eps');
  const [sortAsc, setSortAsc] = useState(false);
  const [activeRow, setActiveRow] = useState<StockFundamentalsRow | null>(null);

  useEscapeToClose(activeRow !== null, () => setActiveRow(null));

  const { detail: activeDetail, isLoading: detailLoading } = useStockDetail(activeRow?.symbol || null, false);

  const rows: StockFundamentalsRow[] = useMemo(() => {
    return stocks.map(buildFundamentalRow);
  }, [stocks]);

  const sectorSummaries = useMemo(() => {
    const map: Record<string, { count: number; avgEps: number; totalEarnings: number }> = {};
    rows.forEach((p) => {
      if (!map[p.sector]) map[p.sector] = { count: 0, avgEps: 0, totalEarnings: 0 };
      map[p.sector].count += 1;
      map[p.sector].avgEps += p.eps;
      map[p.sector].totalEarnings += p.estAnnualEarningsCr;
    });

    return Object.entries(map).map(([sector, data]) => ({
      sector,
      count: data.count,
      avgEps: Number((data.avgEps / data.count).toFixed(2)),
      totalEarnings: Number(data.totalEarnings.toFixed(1))
    }));
  }, [rows]);

  const filteredRows = useMemo(() => {
    return rows
      .filter((p) => {
        const matchesSearch =
          p.symbol.toLowerCase().includes(searchQuery.toLowerCase()) ||
          p.name.toLowerCase().includes(searchQuery.toLowerCase());
        const matchesSector = selectedSector === 'ALL' || p.sector === selectedSector;
        return matchesSearch && matchesSector;
      })
      .sort((a, b) => {
        const factor = sortAsc ? 1 : -1;
        if (sortField === 'symbol') return a.symbol.localeCompare(b.symbol) * factor;
        return ((a[sortField] as number) - (b[sortField] as number)) * factor;
      });
  }, [rows, searchQuery, selectedSector, sortField, sortAsc]);

  const handleSort = (field: typeof sortField) => {
    if (sortField === field) setSortAsc(!sortAsc);
    else {
      setSortField(field);
      setSortAsc(false);
    }
  };

  const getEpsColor = (eps: number) => {
    if (eps >= 35) return 'bg-emerald-500 text-black font-bold';
    if (eps >= 15) return 'bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 font-semibold';
    if (eps > 0) return 'bg-teal-500/20 text-teal-300 border border-teal-500/30';
    if (eps === 0) return 'bg-stone-800 text-stone-400';
    return 'bg-rose-600/80 text-white font-bold';
  };

  const handleExportCSV = () => {
    const headers = [
      'Symbol',
      'Company Name',
      'Sector',
      'LTP (NPR)',
      'EPS (NPR)',
      'P/E Ratio',
      'Book Value (NPR)',
      'P/B Ratio',
      'Dividend Yield %',
      'Est. Annual Net Profit (Cr NPR)'
    ];

    const csvRows = filteredRows.map((p) => [
      p.symbol,
      `"${p.name.replace(/"/g, '""')}"`,
      `"${p.sector}"`,
      p.ltp,
      p.eps,
      p.peRatio,
      p.bookValue,
      p.pbRatio,
      p.dividendYield,
      p.estAnnualEarningsCr
    ]);

    const csvContent =
      'data:text/csv;charset=utf-8,' +
      [headers.join(','), ...csvRows.map((e) => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute(
      'download',
      `nepse_fundamentals_matrix_${selectedSector.toLowerCase()}_${new Date().toISOString().slice(0, 10)}.csv`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const sectorList = ['ALL', ...Array.from(new Set(Object.keys(NEPSE_SECTORS).concat(stocks.map((s) => s.sector))))];

  return (
    <div className="space-y-4">
      {/* Header Banner */}
      <div className="p-4 bg-stone-950 border border-stone-800 rounded-lg shadow-md flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <Calendar className="w-5 h-5 text-emerald-400" />
            <h2 className="text-base font-bold text-white font-sans tracking-wide">
              NEPSE Earnings, EPS &amp; Valuation Heatmap Matrix
            </h2>
            <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
              AUDITED TTM FUNDAMENTALS
            </span>
          </div>
          <p className="text-xs text-stone-400 mt-1">
            Compares reported EPS, Price/Earnings, Book Value, P/B ratios, and implied earnings yield across all {stocks.length} listed companies. Click any row for multi-year statements.
          </p>
        </div>

        <button
          onClick={handleExportCSV}
          className="px-3 py-1.5 rounded bg-emerald-500 hover:bg-emerald-400 text-black font-semibold text-xs transition-colors flex items-center gap-1.5 shadow-sm font-mono whitespace-nowrap shrink-0"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Export Fundamentals CSV</span>
        </button>
      </div>

      {/* Controls & Filters */}
      <div className="p-3 bg-stone-950 border border-stone-800 rounded-lg space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-stone-900 border border-stone-800 rounded-lg text-xs font-mono">
            {[
              { id: 'eps' as const, label: 'EPS (NPR)', sort: 'eps' as const },
              { id: 'pe_ratio' as const, label: 'P/E Multiples', sort: 'peRatio' as const },
              { id: 'pb_ratio' as const, label: 'P/B Ratio', sort: 'pbRatio' as const },
              { id: 'earnings_cr' as const, label: 'Annual Profit (Cr)', sort: 'estAnnualEarningsCr' as const }
            ].map((m) => (
              <button
                key={m.id}
                onClick={() => {
                  setMetricMode(m.id);
                  setSortField(m.sort);
                }}
                className={`px-3 py-1.5 rounded transition-colors whitespace-nowrap shrink-0 ${
                  metricMode === m.id ? 'bg-emerald-500 text-black font-bold shadow-sm' : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none" />
            <input
              type="text"
              placeholder="Search ticker or company..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-stone-900 border border-stone-700/80 rounded text-white placeholder-stone-400 focus:outline-none focus:border-emerald-500 font-mono"
            />
          </div>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-thin">
          <span className="text-xs text-stone-400 shrink-0 mr-1 flex items-center gap-1 font-mono">
            <Filter className="w-3 h-3 text-emerald-400" /> Sector:
          </span>
          {sectorList.map((sec) => {
            const count = sec === 'ALL' ? stocks.length : stocks.filter((s) => s.sector === sec).length;
            if (sec !== 'ALL' && count === 0) return null;
            return (
              <button
                key={sec}
                onClick={() => setSelectedSector(sec)}
                className={`whitespace-nowrap shrink-0 px-2.5 py-1 text-xs rounded transition-colors ${
                  selectedSector === sec
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/50 font-semibold'
                    : 'bg-stone-900 text-stone-400 hover:text-stone-200 border border-stone-800'
                }`}
              >
                {sec} <span className="font-mono text-[10px] text-stone-400">({count})</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Sector Summary Strip */}
      {selectedSector === 'ALL' && (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2">
          {sectorSummaries.slice(0, 6).map((sec) => (
            <div
              key={sec.sector}
              onClick={() => setSelectedSector(sec.sector)}
              className="p-2.5 bg-stone-950/80 border border-stone-800 rounded hover:border-emerald-500/40 transition-colors cursor-pointer"
            >
              <div className="text-[11px] text-stone-400 truncate font-semibold">{sec.sector}</div>
              <div className="flex items-center justify-between mt-1">
                <span className="text-xs font-mono font-bold text-white">{sec.count} Stocks</span>
                <span className={`text-xs font-mono font-bold tabular-nums ${sec.avgEps >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                  EPS {sec.avgEps}
                </span>
              </div>
              <div className="text-[10px] text-stone-500 font-mono mt-0.5 truncate tabular-nums">
                Est Profit: रू {sec.totalEarnings} Cr
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Main Matrix Table */}
      <div className="border border-stone-800 rounded-lg overflow-hidden bg-stone-950/90 shadow-xl">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs font-mono">
            <thead className="bg-stone-900 text-stone-400 uppercase text-[11px] tracking-wider border-b border-stone-800">
              <tr>
                <th className="py-3 px-3 cursor-pointer hover:text-white" onClick={() => handleSort('symbol')}>
                  <div className="flex items-center gap-1"><span>Symbol</span><ArrowUpDown className="w-3 h-3" /></div>
                </th>
                <th className="py-3 px-3 font-sans">Company Name</th>
                <th className="py-3 px-3 font-sans">Sector</th>
                <th className="py-3 px-3 text-right">LTP (रू)</th>
                <th className="py-3 px-3 text-center cursor-pointer hover:text-white" onClick={() => handleSort('eps')}>
                  <div className="flex items-center justify-center gap-1"><span>EPS (रू)</span><ArrowUpDown className="w-3 h-3" /></div>
                </th>
                <th className="py-3 px-3 text-right cursor-pointer hover:text-white" onClick={() => handleSort('peRatio')}>
                  <div className="flex items-center justify-end gap-1"><span>P/E Ratio</span><ArrowUpDown className="w-3 h-3" /></div>
                </th>
                <th className="py-3 px-3 text-right cursor-pointer hover:text-white" onClick={() => handleSort('bookValue')}>
                  <div className="flex items-center justify-end gap-1"><span>Book Value</span><ArrowUpDown className="w-3 h-3" /></div>
                </th>
                <th className="py-3 px-3 text-right cursor-pointer hover:text-white" onClick={() => handleSort('pbRatio')}>
                  <div className="flex items-center justify-end gap-1"><span>P/B Ratio</span><ArrowUpDown className="w-3 h-3" /></div>
                </th>
                <th className="py-3 px-3 text-right cursor-pointer hover:text-white" onClick={() => handleSort('dividendYield')}>
                  <div className="flex items-center justify-end gap-1"><span>Div Yield</span><ArrowUpDown className="w-3 h-3" /></div>
                </th>
                <th className="py-3 px-3 text-right cursor-pointer hover:text-white" onClick={() => handleSort('estAnnualEarningsCr')}>
                  <div className="flex items-center justify-end gap-1"><span>Implied Profit (Cr)</span><ArrowUpDown className="w-3 h-3" /></div>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-900">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-12 text-center text-stone-400 font-sans">
                    No equities matching search &quot;{searchQuery}&quot; in sector &quot;{selectedSector}&quot;
                  </td>
                </tr>
              ) : (
                filteredRows.slice(0, 120).map((p) => (
                  <tr
                    key={p.symbol}
                    onClick={() => setActiveRow(p)}
                    className="hover:bg-stone-900/60 transition-colors cursor-pointer"
                  >
                    <td className="py-2.5 px-3 font-bold text-white text-sm">{p.symbol}</td>
                    <td className="py-2.5 px-3 text-stone-300 font-sans max-w-[200px] truncate">{p.name}</td>
                    <td className="py-2.5 px-3 text-stone-400 text-[11px] font-sans whitespace-nowrap">{p.sector}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums text-white font-bold">रू {p.ltp.toFixed(1)}</td>
                    <td className="py-2.5 px-2 text-center">
                      <span className={`inline-block min-w-[68px] py-1 px-2 rounded text-xs tabular-nums ${getEpsColor(p.eps)}`}>
                        {p.eps.toFixed(2)}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums text-stone-300">
                      {p.peRatio > 0 ? `${p.peRatio.toFixed(1)}x` : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums text-stone-300">
                      {p.bookValue > 0 ? `रू ${p.bookValue.toFixed(1)}` : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums text-sky-300">
                      {p.pbRatio > 0 ? `${p.pbRatio.toFixed(2)}x` : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums text-amber-300">
                      {p.dividendYield > 0 ? `${p.dividendYield.toFixed(2)}%` : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums font-bold text-white">
                      {p.estAnnualEarningsCr > 0 ? `रू ${p.estAnnualEarningsCr} Cr` : '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Multi-Year Financials Modal */}
      {activeRow && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4"
          onClick={() => setActiveRow(null)}
        >
          <div
            className="bg-stone-950 border border-stone-800 rounded-xl w-full max-w-3xl max-h-[90vh] shadow-2xl flex flex-col overflow-hidden text-stone-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="shrink-0 sticky top-0 z-10 px-6 py-4 bg-stone-950/95 backdrop-blur-sm flex items-start justify-between border-b border-stone-800">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xl font-mono font-bold text-white">{activeRow.symbol}</span>
                  <span className="px-2 py-0.5 rounded text-xs bg-stone-900 border border-stone-800 text-stone-300 font-mono">
                    {activeRow.sector}
                  </span>
                </div>
                <div className="text-sm text-stone-400 mt-1">{activeRow.name}</div>
              </div>
              <button
                onClick={() => setActiveRow(null)}
                aria-label="Close multi-year financials breakdown"
                className="p-1.5 rounded-lg bg-stone-900 border border-stone-800 hover:bg-stone-800 text-stone-300 hover:text-white transition-colors shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-6 space-y-5">

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono tabular-nums">
              <div className="p-3 bg-stone-900/60 rounded-lg border border-stone-800">
                <span className="text-[10px] text-stone-400 uppercase block">Reported EPS</span>
                <span className={`text-lg font-bold ${activeRow.eps >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                  रू {activeRow.eps.toFixed(2)}
                </span>
              </div>
              <div className="p-3 bg-stone-900/60 rounded-lg border border-stone-800">
                <span className="text-[10px] text-stone-400 uppercase block">P/E Ratio</span>
                <span className="text-lg font-bold text-white">{activeRow.peRatio > 0 ? `${activeRow.peRatio}x` : '—'}</span>
              </div>
              <div className="p-3 bg-stone-900/60 rounded-lg border border-stone-800">
                <span className="text-[10px] text-stone-400 uppercase block">Book Value / Share</span>
                <span className="text-lg font-bold text-sky-300">रू {activeRow.bookValue.toFixed(1)}</span>
              </div>
              <div className="p-3 bg-stone-900/60 rounded-lg border border-stone-800">
                <span className="text-[10px] text-stone-400 uppercase block">Market Cap</span>
                <span className="text-lg font-bold text-emerald-300">रू {activeRow.marketCapCrores.toLocaleString()} Cr</span>
              </div>
            </div>

            {/* Real Synced Multi-Year Financial Statements Chart */}
            <div className="p-4 bg-stone-900/40 rounded-xl border border-stone-800 space-y-2">
              <h4 className="text-xs font-semibold text-stone-300 font-mono flex items-center justify-between">
                <span>Multi-Year Audited Net Profit &amp; EPS Trajectory</span>
                <span className="text-stone-500 font-normal">
                  {detailLoading ? 'Loading archive...' : 'Audited NEPSE Statements'}
                </span>
              </h4>

              {detailLoading ? (
                <div className="h-48 flex items-center justify-center text-xs text-stone-400 font-mono">
                  Fetching verified financial reports...
                </div>
              ) : !activeDetail || activeDetail.financials5Y.length === 0 ? (
                <div className="h-40 flex items-center justify-center text-xs text-stone-500 font-mono">
                  No multi-year statement series archived for {activeRow.symbol}.
                </div>
              ) : (
                <div className="h-64 w-full pt-2">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={activeDetail.financials5Y}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#262626" />
                      <XAxis dataKey="fiscalYear" stroke="#a8a29e" fontSize={11} />
                      <YAxis yAxisId="left" stroke="#a8a29e" fontSize={11} />
                      <YAxis yAxisId="right" orientation="right" stroke="#f59e0b" fontSize={11} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#090b0e',
                          borderColor: '#44403c',
                          borderRadius: '0.5rem',
                          fontSize: '12px'
                        }}
                      />
                      <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '8px' }} />
                      <Bar yAxisId="left" dataKey="netIncomeCrores" name="Net Profit (Cr NPR)" fill="#10b981" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                      <Bar yAxisId="left" dataKey="paidUpCapitalCrores" name="Paid-Up Capital (Cr)" fill="#0284c7" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                      <Line yAxisId="right" type="monotone" dataKey="eps" name="EPS (NPR)" stroke="#f59e0b" strokeWidth={2} isAnimationActive={false} />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="pt-2 flex items-center justify-between border-t border-stone-800">
              {onSelectStock && (
                <button
                  onClick={() => {
                    const original = stocks.find((s) => s.symbol === activeRow.symbol);
                    if (original) {
                      onSelectStock(original);
                      setActiveRow(null);
                    }
                  }}
                  className="px-4 py-2 rounded bg-sky-500 hover:bg-sky-400 text-black font-semibold text-xs transition-colors flex items-center gap-1.5"
                >
                  <span>Open Terminal Inspector</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              )}

              <button
                onClick={() => setActiveRow(null)}
                className="px-4 py-2 rounded bg-stone-800 hover:bg-stone-700 text-stone-300 font-medium text-xs transition-colors ml-auto"
              >
                Close Breakdown
              </button>
            </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
