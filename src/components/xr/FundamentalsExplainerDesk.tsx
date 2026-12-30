import React, { useMemo, useState, useEffect } from 'react';
import {
  BookOpen,
  FileSpreadsheet,
  ExternalLink,
  TrendingUp,
  TrendingDown,
  ShieldCheck,
  Scale,
  Wallet,
  Loader2,
  HelpCircle,
  ArrowRight
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip as RechartsTooltip,
  CartesianGrid
} from 'recharts';
import { AssetClass, NepseStock } from '../../data/nepseData';
import { classifyNepseSecurity } from '../../utils/securityClassifier';
import { computeStock30DayVolatility } from '../../utils/volatilityCalculator';
import type { RealStockDetailPayload } from '../../services/marketDataService';

interface Props {
  stock: NepseStock;
  allStocks: NepseStock[];
  stockDetail: RealStockDetailPayload | null;
  isLoading: boolean;
}

const formatCroresOrArba = (nprAmount: number): string => {
  const crores = nprAmount / 10_000_000;
  if (Math.abs(crores) >= 100) {
    return `रू ${(crores / 100).toFixed(2)} Arba`;
  }
  return `रू ${crores.toFixed(2)} Cr`;
};

const computeMedian = (values: number[]): number => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

export const FundamentalsExplainerDesk: React.FC<Props> = ({
  stock,
  allStocks,
  stockDetail,
  isLoading
}) => {
  const filings = useMemo(() => stockDetail?.filingDocuments || [], [stockDetail]);
  const [selectedFilingIdx, setSelectedFilingIdx] = useState(0);
  const [showGlossary, setShowGlossary] = useState(false);

  useEffect(() => {
    setSelectedFilingIdx(0);
  }, [stock.symbol]);

  const assetClass: AssetClass = useMemo(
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

  // Sector benchmarks computed dynamically from live peer dataset
  const sectorBenchmarks = useMemo(() => {
    const peers = allStocks.filter((s) => s.sector === stock.sector);
    const peList = peers
      .map((p) => (p.peRatio > 0 ? p.peRatio : p.eps > 0 ? p.ltp / p.eps : 0))
      .filter((v) => v > 0 && v < 250);
    const pbList = peers
      .map((p) => (p.bookValue > 0 ? p.ltp / p.bookValue : 0))
      .filter((v) => v > 0 && v < 40);
    const roeList = peers
      .map((p) => (p.bookValue > 0 && p.eps !== 0 ? (p.eps / p.bookValue) * 100 : 0))
      .filter((v) => Number.isFinite(v) && Math.abs(v) < 120);
    const yieldList = peers.map((p) => p.dividendYield).filter((v) => v >= 0);

    return {
      peerCount: peers.length,
      medianPe: computeMedian(peList),
      medianPb: computeMedian(pbList),
      medianRoe: computeMedian(roeList),
      avgYield:
        yieldList.length > 0
          ? Math.round((yieldList.reduce((a, b) => a + b, 0) / yieldList.length) * 100) / 100
          : 0
    };
  }, [allStocks, stock.sector]);

  // Derived per-share fundamentals (combining live quote + latest filing fallback)
  const latestFiling = filings[0] || null;
  const activeFiling = filings[selectedFilingIdx] || latestFiling;
  const priorFiling = filings[selectedFilingIdx + 1] || null;

  const effectiveEps =
    stock.eps !== 0
      ? stock.eps
      : latestFiling?.eps !== null && latestFiling?.eps !== undefined
      ? latestFiling.eps
      : 0;
  const effectiveBookValue =
    stock.bookValue > 0
      ? stock.bookValue
      : latestFiling?.netWorthPerShare && latestFiling.netWorthPerShare > 0
      ? latestFiling.netWorthPerShare
      : 0;
  const effectivePe =
    stock.peRatio > 0
      ? stock.peRatio
      : effectiveEps > 0
      ? Math.round((stock.ltp / effectiveEps) * 10) / 10
      : latestFiling?.pe && latestFiling.pe > 0
      ? latestFiling.pe
      : 0;
  const effectivePb =
    effectiveBookValue > 0 ? Math.round((stock.ltp / effectiveBookValue) * 100) / 100 : 0;
  const effectiveRoe =
    effectiveBookValue > 0 && effectiveEps !== 0
      ? Math.round(((effectiveEps / effectiveBookValue) * 100) * 10) / 10
      : 0;

  // Balance sheet reconstruction for selected filing
  const filingBalanceSheet = useMemo(() => {
    if (!activeFiling) return null;
    const paidUp = activeFiling.paidUpCapital || 0;
    const bvPerShare = activeFiling.netWorthPerShare || 0;
    const parValue = assetClass === 'Debenture' ? 1000 : assetClass === 'Mutual Fund' ? 10 : 100;
    const estShares = paidUp > 0 ? paidUp / parValue : 0;
    const totalEquityNpr = estShares > 0 && bvPerShare > 0 ? estShares * bvPerShare : 0;
    const reservesNpr = totalEquityNpr > 0 && paidUp > 0 ? totalEquityNpr - paidUp : null;
    const profitNpr = activeFiling.profit;
    const filingRoe =
      bvPerShare > 0 && activeFiling.eps !== null
        ? Math.round(((activeFiling.eps / bvPerShare) * 100) * 10) / 10
        : totalEquityNpr > 0 && profitNpr !== null
        ? Math.round(((profitNpr / totalEquityNpr) * 100) * 10) / 10
        : null;

    let profitDeltaPct: number | null = null;
    if (
      profitNpr !== null &&
      priorFiling &&
      priorFiling.profit !== null &&
      Math.abs(priorFiling.profit) > 0
    ) {
      profitDeltaPct =
        Math.round((((profitNpr - priorFiling.profit) / Math.abs(priorFiling.profit)) * 100) * 10) / 10;
    }

    let epsDeltaPct: number | null = null;
    if (
      activeFiling.eps !== null &&
      priorFiling &&
      priorFiling.eps !== null &&
      Math.abs(priorFiling.eps) > 0.01
    ) {
      epsDeltaPct =
        Math.round((((activeFiling.eps - priorFiling.eps) / Math.abs(priorFiling.eps)) * 100) * 10) / 10;
    }

    return {
      paidUp,
      bvPerShare,
      totalEquityNpr,
      reservesNpr,
      profitNpr,
      filingRoe,
      profitDeltaPct,
      epsDeltaPct
    };
  }, [activeFiling, priorFiling, assetClass]);

  // Chart series for financial filings trajectory (chronological)
  const filingChartData = useMemo(() => {
    return [...filings]
      .slice(0, 6)
      .reverse()
      .map((f) => {
        const qShort = f.quarter.includes('Annual')
          ? 'FY'
          : f.quarter.replace('First Quarter', 'Q1').replace('Second Quarter', 'Q2').replace('Third Quarter', 'Q3').replace('Fourth Quarter', 'Q4');
        const fyShort = f.fiscalYear.replace(/^20/, '').replace(/-20/, '/');
        return {
          label: `${fyShort} ${qShort}`.trim(),
          profitCr: f.profit !== null ? Math.round((f.profit / 10_000_000) * 100) / 100 : 0,
          eps: f.eps !== null ? Math.round(f.eps * 100) / 100 : 0,
          bv: f.netWorthPerShare !== null ? Math.round(f.netWorthPerShare * 10) / 10 : 0
        };
      });
  }, [filings]);

  // Everyday investor takeaways tailored to Asset Class & actual numbers
  const investorTakeaways = useMemo(() => {
    const vol = computeStock30DayVolatility(stock);
    const rangePct =
      stock.high52w > stock.low52w
        ? Math.round(((stock.ltp - stock.low52w) / (stock.high52w - stock.low52w)) * 100)
        : 50;

    if (assetClass === 'Mutual Fund') {
      const navDiffFromPar = Math.round(((stock.ltp - 10) / 10) * 1000) / 10;
      return [
        {
          title: 'What Price Means (vs रू 10 Par Value)',
          tag: stock.ltp < 10 ? 'Below Par' : 'Above Par',
          tone: stock.ltp < 10 ? 'emerald' : 'sky',
          explanation:
            stock.ltp < 10
              ? `${stock.symbol} trades at रू ${stock.ltp.toFixed(2)}, which is ${Math.abs(navDiffFromPar).toFixed(1)}% below its रू 10 starting par value. Mutual funds do not earn traditional company EPS — returns come from underlying stock portfolio gains and annual cash dividends.`
              : `${stock.symbol} trades at रू ${stock.ltp.toFixed(2)}, ${navDiffFromPar.toFixed(1)}% above its रू 10 starting par value, reflecting net asset appreciation above initial issue price.`
        },
        {
          title: 'Cash Income & Peer Yield',
          tag: stock.dividendYield > 0 ? `${stock.dividendYield.toFixed(2)}% Yield` : 'Zero Trailing Payout',
          tone: stock.dividendYield >= sectorBenchmarks.avgYield ? 'emerald' : 'amber',
          explanation:
            stock.dividendYield > 0
              ? `Trailing cash distribution yield is ${stock.dividendYield.toFixed(2)}% vs the Mutual Funds average of ${sectorBenchmarks.avgYield.toFixed(2)}%. On a रू 1,00,000 holding at current LTP, this rate equals roughly रू ${Math.round(stock.dividendYield * 1000).toLocaleString()} per year before tax.`
              : `No trailing dividend yield is recorded in the current cycle. Fund growth may currently remain inside unit Net Asset Value (NAV).`
        }
      ];
    }

    if (assetClass === 'Debenture') {
      const diffPar = Math.round(((stock.ltp - 1000) / 1000) * 1000) / 10;
      return [
        {
          title: 'Fixed-Income Pricing (vs रू 1,000 Face Value)',
          tag: stock.ltp > 1000 ? 'Trading at Premium' : 'At / Below Face Value',
          tone: stock.ltp > 1000 ? 'amber' : 'emerald',
          explanation: `${stock.symbol} is a fixed-income corporate bond/debenture with रू 1,000 face value at maturity. At रू ${stock.ltp.toFixed(1)} (${diffPar >= 0 ? '+' : ''}${diffPar.toFixed(1)}% vs par), buyers earn fixed annual coupon interest rather than variable equity profits — P/E and EPS do not apply.`
        }
      ];
    }

    // Equity Valuation Breakdown
    const peStatus =
      effectivePe <= 0
        ? { label: 'Loss / Zero Earnings', tone: 'rose' as const }
        : sectorBenchmarks.medianPe > 0 && effectivePe < sectorBenchmarks.medianPe * 0.85
        ? { label: 'Cheaper Than Peers', tone: 'emerald' as const }
        : sectorBenchmarks.medianPe > 0 && effectivePe > sectorBenchmarks.medianPe * 1.2
        ? { label: 'Expensive vs Peers', tone: 'amber' as const }
        : { label: 'Fairly Priced vs Peers', tone: 'sky' as const };

    const peSentence =
      effectivePe > 0
        ? `At a P/E of ${effectivePe.toFixed(1)}x, buyers are paying रू ${effectivePe.toFixed(1)} for every रू 1 of annual net profit (${sectorBenchmarks.medianPe > 0 ? `${stock.sector} sector median is ${sectorBenchmarks.medianPe.toFixed(1)}x` : 'no sector median'}). All else equal, it would take ~${Math.round(effectivePe)} years of current profits to match the share price.`
        : `Earnings per share are currently रू ${effectiveEps.toFixed(2)} (zero or negative), so no positive P/E multiple exists — check recent quarterly filings below to see whether profits are recovering.`;

    const pbStatus =
      effectiveBookValue <= 0
        ? { label: 'Book Value Unavailable', tone: 'stone' as const }
        : effectivePb <= 1.2
        ? { label: 'Near Net Asset Value', tone: 'emerald' as const }
        : effectivePb <= 2.5
        ? { label: 'Moderate Asset Premium', tone: 'sky' as const }
        : { label: 'High Growth / Asset Premium', tone: 'amber' as const };

    const pbSentence =
      effectiveBookValue > 0
        ? `Each share is backed by रू ${effectiveBookValue.toFixed(1)} in net accounting assets (Book Value) versus रू 100 par value. That means the company holds ${effectiveBookValue > 100 ? `रू ${(effectiveBookValue - 100).toFixed(1)}/share in accumulated reserves` : 'minimal/eroded reserves'}. Paying रू ${stock.ltp.toFixed(1)} equals ${effectivePb.toFixed(2)}x Book Value${sectorBenchmarks.medianPb > 0 ? ` (Sector median: ${sectorBenchmarks.medianPb.toFixed(2)}x)` : ''}.`
        : `Per-share net worth has not been published in recent filings for ${stock.symbol}.`;

    const roeStatus =
      effectiveRoe >= 14
        ? { label: 'Strong Capital Efficiency', tone: 'emerald' as const }
        : effectiveRoe >= 8
        ? { label: 'Healthy Returns', tone: 'sky' as const }
        : effectiveRoe > 0
        ? { label: 'Modest Profitability', tone: 'amber' as const }
        : { label: 'Unprofitable Period', tone: 'rose' as const };

    const roeSentence =
      effectiveRoe !== 0
        ? `Return on Equity (ROE) is ${effectiveRoe.toFixed(1)}%${sectorBenchmarks.medianRoe !== 0 ? ` vs ${stock.sector} median of ${sectorBenchmarks.medianRoe.toFixed(1)}%` : ''}. In practical terms, for every रू 100 of shareholders' capital inside the company, management generated रू ${effectiveRoe.toFixed(1)} in net profit.`
        : `ROE cannot be computed cleanly without positive book value and reported EPS.`;

    const volSummary =
      vol.volBasis === 'INSUFFICIENT_DATA'
        ? 'volatility INSUFFICIENT_DATA'
        : vol.isRangeProxy
        ? `52-week range proxy ${vol.stdDev30D.toFixed(1)}% (NOT annualized daily vol)`
        : `${vol.riskTier.toLowerCase()} realized daily log-return vol (${vol.stdDev30D.toFixed(1)}% ann., n=${vol.returnCount}${vol.flat_session_pct !== null ? `, flat ${vol.flat_session_pct.toFixed(1)}%` : ''})`;
    const riskSentence = `${stock.symbol} trades at ${rangePct}% inside its 52-week band (रू ${stock.low52w} low to रू ${stock.high52w} high) with ${volSummary} and a ${stock.dividendYield.toFixed(2)}% trailing dividend yield (Sector avg: ${sectorBenchmarks.avgYield.toFixed(2)}%).`;

    return [
      {
        title: '1. Valuation Multiple: Cheap or Expensive? (P/E Ratio)',
        tag: peStatus.label,
        tone: peStatus.tone,
        explanation: peSentence
      },
      {
        title: '2. Asset Backing per Share (Balance-Sheet Cushion)',
        tag: pbStatus.label,
        tone: pbStatus.tone,
        explanation: pbSentence
      },
      {
        title: '3. Capital Efficiency & Profit Return (ROE %)',
        tag: roeStatus.label,
        tone: roeStatus.tone,
        explanation: roeSentence
      },
      {
        title: '4. Dividend Yield & Price Range Position',
        tag: `${vol.riskTier} Volatility`,
        tone: vol.riskTier === 'HIGH' || vol.riskTier === 'EXTREME' ? ('rose' as const) : ('sky' as const),
        explanation: riskSentence
      }
    ];
  }, [assetClass, stock, effectivePe, effectiveEps, effectiveBookValue, effectivePb, effectiveRoe, sectorBenchmarks]);

  const toneTextColor: Record<string, string> = {
    emerald: 'text-emerald-400',
    sky: 'text-sky-400',
    amber: 'text-amber-400',
    rose: 'text-rose-400',
    stone: 'text-stone-400'
  };

  return (
    <div className="space-y-4">
      {/* SECTION A: FUNDAMENTALS INVESTOR GUIDE */}
      <section className="bg-stone-900/60 border border-stone-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2 pb-2.5 border-b border-stone-800">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-sky-400 shrink-0" />
              <h4 className="text-sm font-bold text-white font-sans">
                Financial Fundamentals: Investor Guide
              </h4>
            </div>
            <p className="text-[11px] text-stone-400 font-sans">
              Clear breakdown of {stock.symbol}&apos;s valuation, reserves, profitability, and sector standing — accessible for every investor.
            </p>
          </div>

          <button
            type="button"
            onClick={() => setShowGlossary((v) => !v)}
            className="px-2.5 py-1 rounded-md bg-stone-950 hover:bg-stone-800 border border-stone-800 text-[11px] font-mono text-stone-300 flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <HelpCircle className="w-3.5 h-3.5 text-sky-400" />
            <span>{showGlossary ? 'Hide Term Guide' : 'What Terms Mean'}</span>
          </button>
        </div>

        {showGlossary && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 p-3 rounded-lg bg-stone-950/90 border border-stone-800 text-[11px] font-sans text-stone-300">
            <div>
              <strong className="text-white block">EPS (Earnings Per Share)</strong>
              Total net profit divided by total shares — how much profit each single share earned.
            </div>
            <div>
              <strong className="text-white block">P/E Ratio (Price / EPS)</strong>
              Years of current profit needed to pay back the share price. Lower often signals better value.
            </div>
            <div>
              <strong className="text-white block">Book Value / Net Worth</strong>
              Accounting net assets (Capital + Reserves) per share above रू 100 face value.
            </div>
            <div>
              <strong className="text-white block">ROE (Return on Equity)</strong>
              How much profit (%) the company makes on every रू 100 of shareholders&apos; equity.
            </div>
          </div>
        )}

        {/* Everyday Breakdown Items (Clean Divider List) */}
        <div className="divide-y divide-stone-800/80">
          {investorTakeaways.map((item) => (
            <div key={item.title} className="py-2.5 first:pt-0 last:pb-0 space-y-1">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-stone-100 font-sans">{item.title}</span>
                <span className={`font-mono text-[11px] font-semibold shrink-0 ${toneTextColor[item.tone] || 'text-stone-300'}`}>
                  {item.tag}
                </span>
              </div>
              <p className="text-xs text-stone-300 font-sans leading-relaxed">{item.explanation}</p>
            </div>
          ))}
        </div>
      </section>

      {/* SECTION B: IN-APP FINANCIAL REPORTS & BALANCE SHEET EXPLORER */}
      <section className="bg-stone-900/60 border border-stone-800 rounded-xl p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-stone-800">
          <div className="flex items-center gap-2 min-w-0">
            <FileSpreadsheet className="w-4 h-4 text-emerald-400 shrink-0" />
            <div className="min-w-0">
              <h4 className="text-sm font-bold text-white font-sans">
                In-App Financial Report &amp; Balance Sheet Data
              </h4>
              <span className="text-[11px] text-stone-400 font-mono">
                {filings.length > 0
                  ? `${filings.length} synchronized NEPSE reports · Read metrics directly below`
                  : 'Verified NEPSE Corporate Filings'}
              </span>
            </div>
          </div>

          {activeFiling && (
            <span className="px-2.5 py-1 rounded-md bg-stone-950 border border-stone-800 text-[11px] font-mono text-emerald-300 flex items-center gap-1 whitespace-nowrap shrink-0">
              <span>In-App Filing Extract</span>
            </span>
          )}
        </div>

        {isLoading ? (
          <div className="py-8 flex flex-col items-center justify-center gap-2 text-xs font-mono text-stone-400">
            <Loader2 className="w-5 h-5 animate-spin text-sky-400" />
            <span>Extracting NEPSE quarterly &amp; annual financial statements...</span>
          </div>
        ) : filings.length === 0 ? (
          <div className="p-4 rounded-lg bg-stone-950/70 border border-stone-800/80 text-xs text-stone-400 font-sans leading-relaxed">
            No structured quarterly balance-sheet tables are published for <strong className="text-stone-200">{stock.symbol}</strong> ({assetClass}).{' '}
            {assetClass === 'Mutual Fund'
              ? 'Mutual funds publish weekly/monthly NAV and annual cash dividends instead of corporate quarterly P&L filings.'
              : assetClass === 'Debenture'
              ? 'Corporate debentures pay fixed coupon interest backed by the issuing institution rather than standalone quarterly equity filings.'
              : 'Use the overview metrics and dividend ledger above to evaluate current performance.'}
          </div>
        ) : (
          <>
            {/* Period Switcher Tabs */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
              {filings.slice(0, 6).map((doc, idx) => {
                const isSelected = idx === selectedFilingIdx;
                const qLabel = doc.quarter
                  .replace('First Quarter', 'Q1')
                  .replace('Second Quarter', 'Q2')
                  .replace('Third Quarter', 'Q3')
                  .replace('Fourth Quarter', 'Q4')
                  .replace('Annual Report', 'Annual');
                return (
                  <button
                    type="button"
                    key={`${doc.fiscalYear}-${doc.quarter}-${idx}`}
                    onClick={() => setSelectedFilingIdx(idx)}
                    className={`px-2.5 py-1.5 rounded-md text-[11px] font-mono whitespace-nowrap shrink-0 transition-colors cursor-pointer border ${
                      isSelected
                        ? 'bg-sky-500/20 text-sky-300 border-sky-500/50 font-bold'
                        : 'bg-stone-950 text-stone-400 hover:text-stone-200 border-stone-800'
                    }`}
                  >
                    {doc.fiscalYear} · {qLabel}
                  </button>
                );
              })}
            </div>

            {/* Active Report Decoded Breakdown */}
            {activeFiling && filingBalanceSheet && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-stone-400">
                  <span>
                    Period: <strong className="text-white">{activeFiling.fiscalYear} · {activeFiling.quarter}</strong>
                  </span>
                  <span>Filed: {activeFiling.submittedDate || 'Verified'}</span>
                </div>

                {/* Structured In-App Balance Sheet & Income Statement Table */}
                <div className="border border-stone-800 rounded-lg overflow-hidden bg-stone-950/80">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-stone-900/80 text-stone-400 text-[10px] font-mono uppercase border-b border-stone-800">
                      <tr>
                        <th className="py-2 px-3">Report Line Item</th>
                        <th className="py-2 px-3 text-right">Reported Value</th>
                        <th className="py-2 px-3 hidden sm:table-cell">Investor Meaning</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-800/70 font-mono tabular-nums">
                      <tr>
                        <td className="py-2 px-3 font-sans font-medium text-stone-200">Net Profit</td>
                        <td className="py-2 px-3 text-right font-bold text-emerald-400 whitespace-nowrap">
                          {filingBalanceSheet.profitNpr !== null
                            ? formatCroresOrArba(filingBalanceSheet.profitNpr)
                            : 'N/A'}
                          {filingBalanceSheet.profitDeltaPct !== null && (
                            <span
                              className={`block text-[10px] ${
                                filingBalanceSheet.profitDeltaPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                              }`}
                            >
                              {filingBalanceSheet.profitDeltaPct >= 0 ? '+' : ''}
                              {filingBalanceSheet.profitDeltaPct}% vs prior filing
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-3 font-sans text-[11px] text-stone-400 hidden sm:table-cell">
                          Actual profit kept after expenses &amp; taxes.
                        </td>
                      </tr>

                      <tr>
                        <td className="py-2 px-3 font-sans font-medium text-stone-200">Paid-Up Capital</td>
                        <td className="py-2 px-3 text-right font-bold text-stone-100 whitespace-nowrap">
                          {filingBalanceSheet.paidUp > 0
                            ? formatCroresOrArba(filingBalanceSheet.paidUp)
                            : 'N/A'}
                        </td>
                        <td className="py-2 px-3 font-sans text-[11px] text-stone-400 hidden sm:table-cell">
                          Face-value capital contributed by shareholders.
                        </td>
                      </tr>

                      <tr>
                        <td className="py-2 px-3 font-sans font-medium text-stone-200">
                          Est. Reserves &amp; Surplus
                        </td>
                        <td className="py-2 px-3 text-right font-bold text-sky-300 whitespace-nowrap">
                          {filingBalanceSheet.reservesNpr !== null
                            ? formatCroresOrArba(filingBalanceSheet.reservesNpr)
                            : 'N/A'}
                        </td>
                        <td className="py-2 px-3 font-sans text-[11px] text-stone-400 hidden sm:table-cell">
                          Extra retained profit cushion built above par value.
                        </td>
                      </tr>

                      <tr>
                        <td className="py-2 px-3 font-sans font-medium text-stone-200">
                          Book Value / Share
                        </td>
                        <td className="py-2 px-3 text-right font-bold text-stone-100 whitespace-nowrap">
                          {filingBalanceSheet.bvPerShare > 0
                            ? `रू ${filingBalanceSheet.bvPerShare.toFixed(2)}`
                            : 'N/A'}
                        </td>
                        <td className="py-2 px-3 font-sans text-[11px] text-stone-400 hidden sm:table-cell">
                          Net accounting asset value backing 1 share.
                        </td>
                      </tr>

                      <tr>
                        <td className="py-2 px-3 font-sans font-medium text-stone-200">
                          EPS (Earnings / Share)
                        </td>
                        <td className="py-2 px-3 text-right font-bold text-amber-300 whitespace-nowrap">
                          {activeFiling.eps !== null ? `रू ${activeFiling.eps.toFixed(2)}` : 'N/A'}
                          {filingBalanceSheet.epsDeltaPct !== null && (
                            <span
                              className={`block text-[10px] ${
                                filingBalanceSheet.epsDeltaPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                              }`}
                            >
                              {filingBalanceSheet.epsDeltaPct >= 0 ? '+' : ''}
                              {filingBalanceSheet.epsDeltaPct}% vs prior
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-3 font-sans text-[11px] text-stone-400 hidden sm:table-cell">
                          Annualized profit generated per share held.
                        </td>
                      </tr>

                      <tr>
                        <td className="py-2 px-3 font-sans font-medium text-stone-200">
                          ROE (Return on Equity)
                        </td>
                        <td className="py-2 px-3 text-right font-bold text-emerald-300 whitespace-nowrap">
                          {filingBalanceSheet.filingRoe !== null
                            ? `${filingBalanceSheet.filingRoe.toFixed(1)}%`
                            : 'N/A'}
                        </td>
                        <td className="py-2 px-3 font-sans text-[11px] text-stone-400 hidden sm:table-cell">
                          Profit efficiency per रू 100 of shareholders&apos; equity.
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                {/* Multi-Filing Profit Trajectory Chart inside the App */}
                {filingChartData.length >= 2 && (
                  <div className="p-3 rounded-lg bg-stone-950/70 border border-stone-800/80 space-y-2">
                    <div className="flex items-center justify-between text-[11px] font-mono">
                      <span className="text-stone-200 font-semibold">
                        Reported Net Profit Trend (रू Crores)
                      </span>
                      <span className="text-stone-400">Across {filingChartData.length} recent filings</span>
                    </div>
                    <div className="h-32 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={filingChartData} margin={{ top: 6, right: 8, left: -16, bottom: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#262626" vertical={false} />
                          <XAxis dataKey="label" stroke="#a8a29e" fontSize={9} tickLine={false} />
                          <YAxis stroke="#a8a29e" fontSize={9} tickLine={false} />
                          <RechartsTooltip
                            contentStyle={{
                              backgroundColor: '#090b0e',
                              borderColor: '#44403c',
                              borderRadius: '0.5rem',
                              fontSize: '11px'
                            }}
                            formatter={(val: unknown, name: unknown) => [
                              name === 'profitCr' ? `रू ${Number(val).toFixed(2)} Cr` : `रू ${Number(val).toFixed(2)}`,
                              name === 'profitCr' ? 'Net Profit' : 'EPS'
                            ]}
                          />
                          <Bar
                            dataKey="profitCr"
                            name="profitCr"
                            fill="#10b981"
                            radius={[3, 3, 0, 0]}
                            isAnimationActive={false}
                          />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                )}

                {/* Filing Verdict & Takeaway */}
                <div className="p-3 rounded-lg bg-stone-950/70 border border-stone-800/80 text-xs font-sans text-stone-300 leading-relaxed space-y-1">
                  <div className="flex items-center gap-1.5 text-[11px] font-mono font-semibold text-sky-400">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>Report Takeaway ({activeFiling.fiscalYear} · {activeFiling.quarter})</span>
                  </div>
                  <p>
                    {filingBalanceSheet.profitNpr !== null ? (
                      <>
                        In this filing, <strong>{stock.symbol}</strong> earned{' '}
                        <strong className="text-emerald-400">
                          {formatCroresOrArba(filingBalanceSheet.profitNpr)}
                        </strong>{' '}
                        in net profit on a paid-up capital base of{' '}
                        <strong>
                          {filingBalanceSheet.paidUp > 0
                            ? formatCroresOrArba(filingBalanceSheet.paidUp)
                            : 'N/A'}
                        </strong>
                        {filingBalanceSheet.reservesNpr !== null && filingBalanceSheet.reservesNpr > 0
                          ? `, backed by an estimated ${formatCroresOrArba(filingBalanceSheet.reservesNpr)} in reserves & surplus.`
                          : '.'}{' '}
                        {filingBalanceSheet.profitDeltaPct !== null && (
                          <>
                            Compared to the previous recorded filing ({priorFiling?.fiscalYear} · {priorFiling?.quarter}), net profit{' '}
                            <strong
                              className={
                                filingBalanceSheet.profitDeltaPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                              }
                            >
                              {filingBalanceSheet.profitDeltaPct >= 0 ? 'rose' : 'changed by'}{' '}
                              {filingBalanceSheet.profitDeltaPct >= 0 ? '+' : ''}
                              {filingBalanceSheet.profitDeltaPct}%
                            </strong>
                            .
                          </>
                        )}
                      </>
                    ) : (
                      `Financial line items for this filing were partially reported by the company.`
                    )}
                  </p>
                </div>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
};
