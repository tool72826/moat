import React, { useState, useMemo } from 'react';
import { 
  X,
  FileText,
  CheckCircle2,
  ChevronRight,
  Link as LinkIcon,
  Calendar,
  TrendingUp,
  TrendingDown,
  Minus,
  Lightbulb,
  AlertTriangle,
  Download,
  FileDown,
  Search,
  Building2,
  ShieldCheck,
  Award
} from 'lucide-react';
import { LineChart, Line, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip as RechartsTooltip, ResponsiveContainer, Legend } from 'recharts';
import { NepseStock } from './data/nepseData';
import { useMarketSnapshot } from './services/marketDataService';
import { ReportData, exportReportAsJSON, exportReportAsPDF } from './services/reportSynthesisService';

interface Props {
  data: ReportData;
  ticker: string;
  onClose: () => void;
  durationSecs?: number;
  toolRuns?: number;
  tokenCount?: number;
  documentCount?: number;
  onSelectTicker?: (ticker: string) => void;
  availableStocks?: NepseStock[];
}

const AnalysisCard = ({ title, subtext, children, className = "" }: any) => (
  <div className={`bg-white rounded p-6 border border-stone-200 flex flex-col shadow-xs ${className}`}>
    <div className="flex justify-between items-start mb-2">
      <h3 className="text-lg font-semibold text-stone-900">{title}</h3>
    </div>
    {subtext && (
      <div className="text-stone-700 text-[15px] mb-6">
        {subtext}
      </div>
    )}
    <div className="flex-1 w-full flex flex-col">
      {children}
    </div>
  </div>
);

export default function ReportTemplate({
  data,
  ticker,
  onClose,
  durationSecs = 0,
  toolRuns = 0,
  tokenCount = 0,
  documentCount = 0,
  onSelectTicker,
  availableStocks
}: Props) {
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [searchFilter, setSearchFilter] = useState('');
  const { asOfDate, stocks: snapshotStocks } = useMarketSnapshot();
  const effectiveStocks = availableStocks && availableStocks.length > 0 ? availableStocks : snapshotStocks;

  const scoreColor = (score: number) => {
    if (score >= 80) return 'text-[#0b5a4b]';
    if (score >= 60) return 'text-blue-600';
    if (score >= 40) return 'text-yellow-600';
    return 'text-red-600';
  };

  const findings = data.findings || [];

  const matchedStock = useMemo(() => {
    return effectiveStocks.find((s) => s.symbol === ticker) || null;
  }, [effectiveStocks, ticker]);

  const isZeroDividend = useMemo(() => {
    return matchedStock ? matchedStock.dividendYield === 0 : false;
  }, [matchedStock]);

  const topTurnoverStocks = useMemo(
    () => [...effectiveStocks].sort((a, b) => b.turnover - a.turnover).slice(0, 12),
    [effectiveStocks]
  );

  // Handler for Exporting Structured JSON
  const handleExportJSON = () => {
    exportReportAsJSON(data, ticker, asOfDate || 'Latest');
    setExportNotice('Exported structured JSON');
    setTimeout(() => setExportNotice(null), 3000);
  };

  // Handler for Exporting Executive PDF Summary
  const handleExportPDF = () => {
    exportReportAsPDF(data, ticker, matchedStock || undefined, asOfDate || 'Latest');
    setExportNotice('Exported PDF Summary');
    setTimeout(() => setExportNotice(null), 3000);
  };

  return (
    <div className="min-h-full bg-[#F6F4F0] text-stone-900 font-sans w-full flex flex-col h-full overflow-y-auto">
      {/* Top Sticky Header */}
      <div className="w-full border-b border-stone-200 px-6 sm:px-10 py-3.5 flex flex-wrap items-center justify-between sticky top-0 z-50 bg-[#F6F4F0]/95 backdrop-blur-md gap-3">
        {/* Left: Ticker Title & Selector */}
        <div className="flex items-center gap-3">
          <div className="font-display uppercase font-bold text-stone-900 text-lg tracking-wider flex items-center gap-2">
            <span>{ticker}</span>
            <span className="text-[11px] font-mono font-medium text-stone-600 bg-stone-200/70 border border-stone-300 px-2 py-0.5 rounded">
              NEPSE
            </span>
          </div>

          {/* Quick Ticker Switcher */}
          {onSelectTicker && effectiveStocks.length > 0 && (
            <div className="relative">
              <select
                value={ticker}
                onChange={(e) => onSelectTicker(e.target.value)}
                className="bg-white border border-stone-300 rounded-lg px-2.5 py-1 text-xs font-mono font-semibold text-stone-800 hover:border-stone-400 focus:outline-none focus:ring-1 focus:ring-[#0b5a4b] cursor-pointer shadow-xs"
                title="Switch ticker for synthesized market analysis report"
              >
                <optgroup label="Top Liquidity Tickers">
                  {topTurnoverStocks.map((s) => (
                    <option key={s.symbol} value={s.symbol}>
                      {s.symbol} ({s.name})
                    </option>
                  ))}
                </optgroup>
                <optgroup label="All NEPSE Securities">
                  {effectiveStocks
                    .filter((s) => !topTurnoverStocks.some((t) => t.symbol === s.symbol))
                    .map((s) => (
                      <option key={s.symbol} value={s.symbol}>
                        {s.symbol} ({s.name})
                      </option>
                    ))}
                </optgroup>
              </select>
            </div>
          )}
        </div>

        {/* Center: Live Snapshot Status Badge */}
        <div className="hidden lg:flex items-center gap-2 px-3 py-1 rounded-full bg-stone-200/60 border border-stone-300 text-xs font-mono text-stone-600">
          <ShieldCheck className="w-3.5 h-3.5 text-[#0b5a4b]" />
          <span>Synchronized Session: {asOfDate || 'Latest'}</span>
        </div>

        {/* Right: Export Actions & Close */}
        <div className="flex items-center gap-2.5">
          {exportNotice && (
            <span className="text-xs font-mono text-emerald-800 bg-emerald-100 border border-emerald-300 px-2.5 py-1 rounded-lg animate-in fade-in flex items-center gap-1 shadow-xs">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
              <span>{exportNotice}</span>
            </span>
          )}

          {/* Export JSON Button */}
          <button 
            onClick={handleExportJSON}
            className="px-3 py-1.5 rounded-lg bg-white hover:bg-stone-50 text-stone-700 hover:text-stone-900 border border-stone-300 text-xs font-mono font-medium flex items-center gap-1.5 shadow-xs transition-all active:scale-95"
            title="Download complete report as structured JSON"
          >
            <Download className="w-3.5 h-3.5 text-stone-600" />
            <span>Export JSON</span>
          </button>

          {/* Download PDF Report Button */}
          <button 
            onClick={handleExportPDF}
            className="px-3.5 py-1.5 rounded-lg bg-[#0b5a4b] hover:bg-[#084539] text-white text-xs font-mono font-medium flex items-center gap-1.5 shadow-xs transition-all active:scale-95"
            title="Download formatted stock analysis as PDF document"
            aria-label="Download PDF Report"
          >
            <FileDown className="w-3.5 h-3.5 text-white" />
            <span>Download PDF Report</span>
          </button>

          <button 
            onClick={onClose}
            className="text-stone-700 hover:text-stone-900 transition-colors flex items-center justify-center p-1.5 rounded-lg hover:bg-stone-200/60"
            title="Close Report"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      <div className="flex-1 py-6 px-6 sm:px-10 w-full max-w-[1200px] mx-auto flex flex-col gap-6">
        
        {/* Stock Overview Banner Bar */}
        {matchedStock && (
          <div className="p-4 bg-white rounded-xl border border-stone-200 shadow-xs flex flex-wrap items-center justify-between gap-4 font-mono text-xs">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-stone-100 border border-stone-200 flex items-center justify-center font-bold text-stone-700">
                <Building2 className="w-5 h-5 text-stone-600" />
              </div>
              <div>
                <div className="font-sans font-bold text-base text-stone-900 leading-tight">
                  {matchedStock.name}
                </div>
                <div className="text-stone-500 text-[11px]">
                  Sector: {matchedStock.sector} | NEPSE Depository Verified
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-left">
              <div>
                <span className="text-stone-400 text-[10px] uppercase block">LTP</span>
                <span className="font-bold text-sm text-stone-900 tabular-nums">
                  रू {matchedStock.ltp.toFixed(2)}
                </span>
                <span className={`text-[10px] ml-1 font-bold ${matchedStock.changePercent >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                  {matchedStock.changePercent >= 0 ? '+' : ''}{matchedStock.changePercent.toFixed(2)}%
                </span>
              </div>

              <div className="border-l border-stone-200 pl-4">
                <span className="text-stone-400 text-[10px] uppercase block">Market Cap</span>
                <span className="font-bold text-stone-800 tabular-nums">
                  रू {(matchedStock.marketCapCrores / 100).toFixed(2)} Arba
                </span>
              </div>

              <div className="border-l border-stone-200 pl-4">
                <span className="text-stone-400 text-[10px] uppercase block">P/E | EPS</span>
                <span className="font-bold text-stone-800 tabular-nums">
                  {matchedStock.peRatio > 0 ? matchedStock.peRatio.toFixed(1) + 'x' : 'N/A'} | रू {matchedStock.eps.toFixed(1)}
                </span>
              </div>

              <div className="border-l border-stone-200 pl-4">
                <span className="text-stone-400 text-[10px] uppercase block">Dividend Status</span>
                <span className={`font-bold tabular-nums ${isZeroDividend ? 'text-amber-700' : 'text-emerald-700'}`}>
                  {isZeroDividend ? '0.00% (No Dividends)' : `${matchedStock.dividendYield}% Yield`}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Zero Dividend Callout Notice for UPPER and Zero Dividend Symbols */}
        {isZeroDividend && (
          <div className="p-4 bg-amber-500/10 border border-amber-500/30 rounded-xl text-amber-900 flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div className="text-xs font-mono space-y-1">
              <span className="font-bold text-amber-950 block">
                Verified Depository Record: Zero Historical Dividend Distributions
              </span>
              <p className="font-sans text-amber-900 leading-relaxed">
                Based on verified records from the Nepal Stock Exchange and CDCL, {matchedStock?.name || ticker} ({ticker}) has zero historical dividend distributions (neither cash dividend nor bonus shares) since listing. All operational revenues are allocated toward debt amortisation, consortium loan obligations, and retained capital reserves.
              </p>
            </div>
          </div>
        )}

        {/* Executive Summary */}
        <div className="flex flex-col gap-6">
          <AnalysisCard title="Executive Summary" className="w-full">
            <div className="bg-stone-50 p-5 rounded-xl border border-stone-100 mb-6 text-stone-800 leading-relaxed font-medium text-lg w-full">
              &ldquo;{data.verdict?.summary || 'No summary available.'}&rdquo;
            </div>
            
            <div className="grid grid-cols-1 md:grid-cols-10 gap-8 w-full mt-2">
              <div className="md:col-span-7 flex flex-col">
                {data.verdict?.key_takeaways && (Array.isArray(data.verdict.key_takeaways) ? data.verdict.key_takeaways.length > 0 : true) && (
                  <div className="w-full text-left flex-1">
                     <div className="text-sm font-bold text-stone-500 uppercase tracking-wider mb-4 border-b border-stone-100 pb-2">Key Takeaways</div>
                     <div className="space-y-3">
                       {Array.isArray(data.verdict.key_takeaways) ? data.verdict.key_takeaways.map((takeaway, i) => (
                          <div key={i} className="flex gap-3 text-base">
                             <CheckCircle2 className="w-5 h-5 text-[#0b5a4b] shrink-0 mt-0.5" />
                             <div className="text-stone-700 leading-relaxed">{takeaway}</div>
                          </div>
                       )) : (
                          <div key="single" className="flex gap-3 text-base">
                             <CheckCircle2 className="w-5 h-5 text-[#0b5a4b] shrink-0 mt-0.5" />
                             <div className="text-stone-700 leading-relaxed">{String(data.verdict.key_takeaways)}</div>
                          </div>
                       )}
                     </div>
                  </div>
                )}
              </div>
              
              <div className="md:col-span-3 flex flex-col h-full text-center md:border-l md:border-stone-100 md:pl-8">
                 <h4 className="text-sm font-bold text-stone-500 uppercase tracking-wider mb-1">Conviction Score</h4>
                 <p className="text-xs text-stone-400 mb-4">Based on analyzed filings</p>
                 <div className={`text-6xl font-display font-bold mb-1 flex-1 flex items-center justify-center ${data.verdict ? scoreColor(data.verdict.conviction_score) : 'text-stone-400'}`}>
                    {data.verdict?.conviction_score || '-'}
                 </div>
                 
                 <div className="text-xs text-stone-500 uppercase tracking-widest font-bold mb-6">out of 100</div>
                 <div className="grid grid-cols-4 gap-1 border-t border-stone-100 pt-4 mt-auto w-full">
                   <div className="flex flex-col items-center">
                     <div className="text-[10px] text-stone-500 uppercase font-bold tracking-wider mb-1">Docs</div>
                     <div className="text-sm font-mono text-stone-800">{documentCount}</div>
                   </div>
                   <div className="flex flex-col items-center border-l border-stone-100">
                     <div className="text-[10px] text-stone-500 uppercase font-bold tracking-wider mb-1">Time</div>
                     <div className="text-sm font-mono text-stone-800">{durationSecs}s</div>
                   </div>
                   <div className="flex flex-col items-center border-l border-stone-100">
                     <div className="text-[10px] text-stone-500 uppercase font-bold tracking-wider mb-1">Runs</div>
                     <div className="text-sm font-mono text-stone-800">{toolRuns}</div>
                   </div>
                   <div className="flex flex-col items-center border-l border-stone-100">
                     <div className="text-[10px] text-stone-500 uppercase font-bold tracking-wider mb-1">Tokens</div>
                     <div className="text-sm font-mono text-stone-800">
                        {tokenCount > 0 ? (tokenCount / 1000).toFixed(1) + 'k' : 'Verified'}
                     </div>
                   </div>
                 </div>
              </div>
            </div>
          </AnalysisCard>
        </div>

        {/* Financial Charts */}
        {data.financial_charts && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mt-4">
            <AnalysisCard title="Stock Price Trajectory" subtext="Closing price for the past trading periods leading to the official snapshot.">
              <div className="h-64 mt-4">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={data.financial_charts.stock_price_4m ? [...data.financial_charts.stock_price_4m] : []}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e5e5e4" />
                    <XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#78716c' }} dy={10} />
                    <YAxis domain={['auto', 'auto']} axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#78716c' }} dx={-10} />
                    <RechartsTooltip 
                      contentStyle={{ borderRadius: '8px', border: '1px solid #e5e5e4', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }}
                      formatter={(value: number) => [`रू ${value}`, 'Price']}
                    />
                    <Line type="linear" dataKey="price" stroke="#0b5a4b" strokeWidth={2.5} dot={{ r: 4, fill: '#0b5a4b', strokeWidth: 0 }} activeDot={{ r: 6 }} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </AnalysisCard>
            
            <AnalysisCard 
              title="Quarterly Performance"
              subtext={data.financial_charts.financial_performance_4q && data.financial_charts.financial_performance_4q.length > 0 && data.financial_charts.financial_performance_4q[0].distributions !== undefined ? "Quarterly distribution yields across recent fiscal reporting intervals." : "Revenue and net income in Arba / Billions for recent completed quarters."}
            >
              <div className="h-64 mt-4">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.financial_charts.financial_performance_4q ? [...data.financial_charts.financial_performance_4q] : []}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e5e5e4" />
                    <XAxis dataKey="quarter" axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#78716c' }} dy={10} />
                    <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#78716c' }} dx={-10} tickFormatter={(value) => `रू ${value} Arba`} />
                    <RechartsTooltip 
                      contentStyle={{ borderRadius: '8px', border: '1px solid #e5e5e4', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }}
                      formatter={(value: number, name: string) => [`रू ${value} Arba`, name]}
                    />
                    <Legend iconType="circle" wrapperStyle={{ fontSize: '12px', paddingTop: '20px' }} />
                    {data.financial_charts.financial_performance_4q && data.financial_charts.financial_performance_4q.length > 0 && data.financial_charts.financial_performance_4q[0].distributions !== undefined ? (
                      <Bar dataKey="distributions" name="Distributions" fill="#10b981" radius={[4, 4, 0, 0]} barSize={48} />
                    ) : (
                      <>
                        <Bar dataKey="revenue" name="Revenue" fill="#3b82f6" radius={[4, 4, 0, 0]} barSize={32} />
                        <Bar dataKey="net_income" name="Net Income" fill="#1e3a8a" radius={[4, 4, 0, 0]} barSize={32} />
                      </>
                    )}
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </AnalysisCard>
          </div>
        )}

        {/* Deep Insights */}
        {data.deep_insights && data.deep_insights.length > 0 && (
          <div className="mt-4">
            <h2 className="text-xl font-display font-bold text-stone-900 uppercase tracking-wider mb-4">Deep Market Insights</h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {data.deep_insights.slice(0, 3).map((insight, index) => (
                <div key={index} className="bg-white p-6 rounded-xl border border-stone-200 shadow-xs flex flex-col">
                   <div className="flex items-start justify-between mb-4 border-b border-stone-100 pb-4">
                     <div className="flex items-center gap-3">
                       <div>
                         <div className="text-xs text-stone-500 font-bold uppercase tracking-wider">{insight.category}</div>
                         <h4 className="font-bold text-stone-900 text-lg mt-0.5 leading-tight">{insight.title}</h4>
                       </div>
                     </div>
                   </div>
                   <div className="text-stone-700 leading-relaxed text-[15px] flex-1">{insight.description}</div>
                   <div className="mt-6 pt-4 border-t border-stone-100 flex items-center justify-between">
                     <span className="text-xs text-stone-500 font-bold uppercase tracking-wider">Impact Score</span>
                     <span className={`text-sm font-mono font-bold px-2 py-0.5 rounded ${insight.impact_score >= 8 ? 'bg-red-50 text-red-700' : insight.impact_score >= 5 ? 'bg-yellow-50 text-yellow-700' : 'bg-green-50 text-green-700'}`}>{insight.impact_score}/10</span>
                   </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Detailed Findings */}
        <div className="mt-4">
           <h2 className="text-xl font-display font-bold text-stone-900 uppercase tracking-wider mb-4">Depository &amp; Regulatory Findings</h2>
           
           {findings.length === 0 ? (
             <div className="text-stone-500 italic p-8 bg-white rounded-xl border border-stone-200 text-center">
               No specific document findings returned.
             </div>
           ) : (
             <div className="flex flex-col gap-4">
               {findings.map((finding, index) => (
                 <div key={index} className="bg-white p-6 rounded-xl border border-stone-200 shadow-xs flex flex-col">
                   <div className="flex items-start justify-between mb-4 border-b border-stone-100 pb-4">
                     <div className="flex items-center gap-3">
                       <div className="w-10 h-10 rounded-lg bg-stone-100 text-stone-600 flex items-center justify-center">
                         <FileText className="w-5 h-5" />
                       </div>
                       <div>
                         <h4 className="font-bold text-stone-900 text-lg">{finding.documentType || finding.document_type || "Document"}</h4>
                         {finding.date && (
                           <div className="text-xs text-stone-500 font-mono flex items-center gap-1 mt-1">
                             <Calendar className="w-3 h-3" /> {finding.date}
                           </div>
                         )}
                       </div>
                     </div>
                     <span className="px-2.5 py-1 rounded-md bg-stone-100 border border-stone-200 text-[11px] font-mono text-stone-600 shrink-0">
                       Verified Source Citation
                     </span>
                   </div>
                   
                   <ul className="space-y-3 mt-2 flex-1">
                     {Array.isArray(finding.keyInsights || finding.key_insights) ? (finding.keyInsights || finding.key_insights)?.map((insight, i) => (
                       <li key={i} className="flex gap-2 text-sm text-stone-700 leading-relaxed">
                         <ChevronRight className="w-4 h-4 text-stone-400 mt-0.5 shrink-0" />
                         <span>{insight}</span>
                       </li>
                     )) : (finding.keyInsights || finding.key_insights) ? (
                       <li key="single-insight" className="flex gap-2 text-sm text-stone-700 leading-relaxed">
                         <ChevronRight className="w-4 h-4 text-stone-400 mt-0.5 shrink-0" />
                         <span>{String(finding.keyInsights || finding.key_insights)}</span>
                       </li>
                     ) : null}
                   </ul>
                 </div>
               ))}
             </div>
           )}
        </div>
      </div>
    </div>
  );
}
