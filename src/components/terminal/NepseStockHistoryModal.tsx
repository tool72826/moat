import React, { useState, useMemo } from 'react';
import { NepseStock } from '../../data/nepseData';
import {
  buildStockFullHistoryFromReal,
  StockFullHistory
} from '../../data/nepseHistoryData';
import { useStockDetail } from '../../services/marketDataService';
import { TradingViewCandlestickChart } from './TradingViewCandlestickChart';
import {
  X,
  Building2,
  Download,
  FileText,
  ExternalLink,
  RefreshCw
} from 'lucide-react';
import { useEscapeToClose } from '../../hooks/useOverlayDismiss';

interface Props {
  stock: NepseStock;
  onClose: () => void;
}

export const NepseStockHistoryModal: React.FC<Props> = ({ stock, onClose }) => {
  const [timeframe, setTimeframe] = useState<'1Y' | '5Y' | 'MAX'>('1Y');
  const [activeTab, setActiveTab] = useState<'chart' | 'dividends' | 'financials'>('chart');

  useEscapeToClose(true, onClose);

  const { detail, isLoading } = useStockDetail(stock.symbol, true);

  const fullHistory: StockFullHistory = useMemo(() => {
    if (!detail) {
      return {
        symbol: stock.symbol,
        priceHistory1Y: [],
        priceHistory5Y: [],
        priceHistoryMAX: [],
        corporateActions: [],
        financials5Y: [],
        allTimeHigh: stock.high52w || stock.ltp,
        allTimeHighDate: '—',
        allTimeLow: stock.low52w || stock.ltp,
        allTimeLowDate: '—',
        cagr5YPercent: 0
      };
    }
    return buildStockFullHistoryFromReal({
      symbol: detail.symbol,
      history1Y: detail.history1Y,
      history5Y: detail.history5Y,
      historyMAX: detail.historyMAX,
      corporateActions: detail.corporateActions,
      financials5Y: detail.financials5Y,
      allTimeHigh: detail.allTimeHigh,
      allTimeHighDate: detail.allTimeHighDate,
      allTimeLow: detail.allTimeLow,
      allTimeLowDate: detail.allTimeLowDate
    });
  }, [detail, stock.symbol, stock.high52w, stock.low52w, stock.ltp]);

  const activeTimeFrameForChart =
    timeframe === '1Y' ? '1D' : timeframe === '5Y' ? '1W' : '1M_MONTH';

  const handleExportHistoryCSV = () => {
    const headers = ['FiscalYear', 'BonusSharePercent', 'CashDividendPercent', 'TotalDividendPercent', 'BookClosureDate', 'AGMDate'];
    const rows = fullHistory.corporateActions.map((c) => [
      c.fiscalYear,
      c.bonusSharePercent,
      c.cashDividendPercent,
      c.totalDividendPercent,
      c.bookClosureDate,
      c.agmDate
    ]);
    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `${stock.symbol}_corporate_actions_history.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[92vh] bg-stone-950 border border-stone-800 rounded-xl shadow-2xl flex flex-col overflow-hidden font-sans text-stone-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Sticky Header */}
        <div className="shrink-0 sticky top-0 z-10 px-5 py-4 bg-stone-950/95 backdrop-blur-sm flex items-center justify-between border-b border-stone-800 font-mono">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-sky-500/10 border border-sky-500/30 rounded-lg">
              <Building2 className="w-5 h-5 text-sky-400" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="font-bold text-white text-base">{stock.symbol} - {stock.name}</h3>
                <span className="text-xs px-2 py-0.5 rounded bg-stone-800 text-stone-300">
                  {stock.sector}
                </span>
              </div>
              <p className="text-xs text-stone-400">
                Synchronized NEPSE Historical OHLCV, Dividend Registry, &amp; Quarterly Reports
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close stock history archive"
            className="p-1.5 rounded-lg bg-stone-900 border border-stone-800 text-stone-300 hover:text-white hover:bg-stone-800 transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">

        {/* All-Time Performance KPI Banner */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono">
          <div className="p-3 bg-stone-900/60 border border-stone-800 rounded-lg">
            <span className="text-[10px] text-stone-400 uppercase">Historical High</span>
            <div className="font-bold text-emerald-400 text-sm mt-0.5 tabular-nums">
              रू {fullHistory.allTimeHigh.toLocaleString(undefined, { maximumFractionDigits: 1 })}
            </div>
            <div className="text-[10px] text-stone-500">Date: {fullHistory.allTimeHighDate}</div>
          </div>

          <div className="p-3 bg-stone-900/60 border border-stone-800 rounded-lg">
            <span className="text-[10px] text-stone-400 uppercase">Historical Low</span>
            <div className="font-bold text-rose-400 text-sm mt-0.5 tabular-nums">
              रू {fullHistory.allTimeLow.toLocaleString(undefined, { maximumFractionDigits: 1 })}
            </div>
            <div className="text-[10px] text-stone-500">Date: {fullHistory.allTimeLowDate}</div>
          </div>

          <div className="p-3 bg-stone-900/60 border border-stone-800 rounded-lg">
            <span className="text-[10px] text-stone-400 uppercase">Multi-Year Price CAGR</span>
            <div className={`font-bold text-sm mt-0.5 tabular-nums ${fullHistory.cagr5YPercent >= 0 ? 'text-sky-400' : 'text-rose-400'}`}>
              {fullHistory.cagr5YPercent >= 0 ? '+' : ''}{fullHistory.cagr5YPercent}% p.a.
            </div>
            <div className="text-[10px] text-stone-500">Compounded Annual Return</div>
          </div>

          <div className="p-3 bg-stone-900/60 border border-stone-800 rounded-lg">
            <span className="text-[10px] text-stone-400 uppercase">Latest Dividend Payout</span>
            {isLoading ? (
              <div className="text-stone-400 text-xs mt-1 flex items-center gap-1">
                <RefreshCw className="w-3 h-3 animate-spin" /> Loading...
              </div>
            ) : fullHistory.corporateActions.length > 0 ? (
              <>
                <div className="font-bold text-amber-400 text-sm mt-0.5 tabular-nums">
                  {fullHistory.corporateActions[0].totalDividendPercent}% Total
                </div>
                <div className="text-[10px] text-stone-500 tabular-nums">
                  Bonus {fullHistory.corporateActions[0].bonusSharePercent}% / Cash {fullHistory.corporateActions[0].cashDividendPercent}%
                </div>
              </>
            ) : (
              <>
                <div className="font-bold text-stone-400 text-sm mt-0.5 tabular-nums">0.00%</div>
                <div className="text-[10px] text-stone-500">No dividend recorded</div>
              </>
            )}
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-2 border-b border-stone-800 font-mono text-xs">
          <div className="flex items-center gap-1.5 p-1 bg-stone-900 rounded-lg border border-stone-800">
            <button
              onClick={() => setActiveTab('chart')}
              className={`px-3 py-1 rounded transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'chart' ? 'bg-sky-500 text-black font-bold' : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              Price &amp; Technical Chart
            </button>
            <button
              onClick={() => setActiveTab('dividends')}
              className={`px-3 py-1 rounded transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'dividends' ? 'bg-amber-500 text-black font-bold' : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              Corporate Actions &amp; Dividends
            </button>
            <button
              onClick={() => setActiveTab('financials')}
              className={`px-3 py-1 rounded transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'financials' ? 'bg-emerald-500 text-black font-bold' : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              Financials &amp; Quarterly Filings
            </button>
          </div>

          {activeTab === 'chart' && (
            <div className="flex items-center gap-1 p-1 bg-stone-900 rounded border border-stone-800">
              {(['1Y', '5Y', 'MAX'] as const).map((tf) => (
                <button
                  key={tf}
                  onClick={() => setTimeframe(tf)}
                  className={`px-2.5 py-0.5 rounded font-bold text-[11px] whitespace-nowrap shrink-0 ${
                    timeframe === tf ? 'bg-sky-500 text-black' : 'text-stone-400 hover:text-stone-200'
                  }`}
                >
                  {tf}
                </button>
              ))}
            </div>
          )}

          {activeTab === 'dividends' && (
            <button
              onClick={handleExportHistoryCSV}
              className="px-2.5 py-1 rounded bg-stone-900 border border-stone-800 hover:border-stone-700 text-sky-400 hover:text-white flex items-center gap-1 text-xs whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
          )}
        </div>

        {/* Tab 1: Price & Technical Chart */}
        {activeTab === 'chart' && (
          <div className="w-full">
            <TradingViewCandlestickChart
              stock={stock}
              height={380}
              initialTimeFrame={activeTimeFrameForChart}
            />
          </div>
        )}

        {/* Tab 2: Corporate Actions & Dividends */}
        {activeTab === 'dividends' && (
          <div className="border border-stone-800 rounded-lg overflow-hidden bg-stone-900/50 font-mono text-xs">
            <table className="w-full text-left">
              <thead className="bg-stone-900 text-stone-400 uppercase text-[10px] border-b border-stone-800">
                <tr>
                  <th className="py-2.5 px-3">Fiscal Year</th>
                  <th className="py-2.5 px-3 text-right">Bonus Shares %</th>
                  <th className="py-2.5 px-3 text-right">Cash Dividend %</th>
                  <th className="py-2.5 px-3 text-right font-bold text-amber-400">Total Dividend %</th>
                  <th className="py-2.5 px-3">Book Closure Date</th>
                  <th className="py-2.5 px-3">AGM Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-800/80">
                {isLoading ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-stone-400">
                      Loading corporate actions registry...
                    </td>
                  </tr>
                ) : fullHistory.corporateActions.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-12 text-center text-stone-400 font-sans">
                      <div className="flex flex-col items-center justify-center space-y-2">
                        <FileText className="w-8 h-8 text-stone-600" />
                        <span className="text-sm font-semibold text-stone-300">
                          No Dividend Distributions or Bonus Shares Recorded
                        </span>
                        <p className="text-xs text-stone-400 max-w-md">
                          {stock.name} ({stock.symbol}) has no synchronized dividend payouts in the historical register.
                        </p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  fullHistory.corporateActions.map((c) => (
                    <tr key={`${c.fiscalYear}-${c.bookClosureDate}`} className="hover:bg-stone-900/80 transition-colors">
                      <td className="py-2.5 px-3 font-bold text-white">{c.fiscalYear} ({c.year})</td>
                      <td className="py-2.5 px-3 text-right text-emerald-400 font-bold tabular-nums">{c.bonusSharePercent}%</td>
                      <td className="py-2.5 px-3 text-right text-sky-400 font-bold tabular-nums">{c.cashDividendPercent}%</td>
                      <td className="py-2.5 px-3 text-right font-bold text-amber-400 tabular-nums">{c.totalDividendPercent}%</td>
                      <td className="py-2.5 px-3 text-stone-400">{c.bookClosureDate}</td>
                      <td className="py-2.5 px-3 text-stone-400">{c.agmDate}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* Tab 3: Financial Statements & Official Filing PDFs */}
        {activeTab === 'financials' && (
          <div className="space-y-4 font-mono text-xs">
            <div className="border border-stone-800 rounded-lg overflow-hidden bg-stone-900/50">
              <table className="w-full text-left">
                <thead className="bg-stone-900 text-stone-400 uppercase text-[10px] border-b border-stone-800">
                  <tr>
                    <th className="py-2.5 px-3">Fiscal Year</th>
                    <th className="py-2.5 px-3 text-right">Revenue (रू Cr)</th>
                    <th className="py-2.5 px-3 text-right">Net Profit (रू Cr)</th>
                    <th className="py-2.5 px-3 text-right">EPS (रू)</th>
                    <th className="py-2.5 px-3 text-right">Book Value (रू)</th>
                    <th className="py-2.5 px-3 text-right">Paid-up Capital (रू Cr)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-800/80">
                  {isLoading ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-stone-400">Loading historical statements...</td>
                    </tr>
                  ) : fullHistory.financials5Y.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-stone-400">No multi-year financial rows synced for {stock.symbol}</td>
                    </tr>
                  ) : (
                    fullHistory.financials5Y.map((f) => (
                      <tr key={f.fiscalYear} className="hover:bg-stone-900/80 transition-colors">
                        <td className="py-2.5 px-3 font-bold text-white">{f.fiscalYear}</td>
                        <td className="py-2.5 px-3 text-right text-stone-200 tabular-nums">रू {f.revenueCrores} Cr</td>
                        <td className="py-2.5 px-3 text-right font-bold text-emerald-400 tabular-nums">रू {f.netIncomeCrores} Cr</td>
                        <td className="py-2.5 px-3 text-right text-sky-300 font-bold tabular-nums">{f.eps}</td>
                        <td className="py-2.5 px-3 text-right text-stone-300 tabular-nums">{f.bookValue}</td>
                        <td className="py-2.5 px-3 text-right text-stone-400 tabular-nums">रू {f.paidUpCapitalCrores} Cr</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {detail?.filingDocuments && detail.filingDocuments.length > 0 && (
              <div className="p-3 bg-stone-900/50 border border-stone-800 rounded-lg space-y-2">
                <div className="text-[11px] font-bold text-stone-300 uppercase">Synchronized Quarterly &amp; Annual Filings</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {detail.filingDocuments.slice(0, 6).map((doc, idx) => (
                    <div key={`${doc.fiscalYear}-${doc.quarter}-${idx}`} className="p-2 rounded bg-stone-950 border border-stone-800 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-bold text-white">{doc.fiscalYear} · {doc.quarter}</div>
                        <div className="text-[10px] text-stone-400">
                          {doc.type} {doc.eps !== null ? `• EPS रू ${doc.eps}` : ''} {doc.pe !== null ? `• P/E ${doc.pe}x` : ''}
                        </div>
                      </div>
                      <span className="px-2 py-1 rounded bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-[10px] shrink-0">
                        In-App
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Footer */}
        <div className="pt-2 border-t border-stone-800 flex items-center justify-between text-xs font-mono">
          <span className="text-stone-500">Verified NEPSE &amp; SEBON Historical Archival Database</span>
          <button onClick={onClose} className="px-4 py-1.5 rounded bg-stone-800 hover:bg-stone-700 text-stone-200">
            Close Archive
          </button>
        </div>
        </div>
      </div>
    </div>
  );
};
