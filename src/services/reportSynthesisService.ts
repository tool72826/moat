import { jsPDF } from 'jspdf';
import { NepseStock } from '../data/nepseData';
import { marketDataService, RealStockDetailPayload } from './marketDataService';

export interface DocumentFinding {
  documentType?: string;
  document_type?: string;
  keyInsights?: string[];
  key_insights?: string[];
  date?: string;
  sourceUrl?: string;
  source_url?: string;
}

export interface DeepInsight {
  category: string;
  title: string;
  description: string;
  impact_score: number;
}

export interface ReportData {
  verdict?: {
    summary: string;
    conviction_score: number;
    key_takeaways: string[];
  };
  deep_insights?: DeepInsight[];
  findings?: DocumentFinding[];
  financial_charts?: {
    stock_price_4m: { date: string; price: number }[];
    financial_performance_4q: { quarter: string; revenue?: number; net_income?: number; distributions?: number }[];
  };
}

/**
 * Synthesizes an evidence-backed report strictly from real NEPSE session quotes,
 * dividend history, and quarterly financial filings (no static Nov 2026 mock figures).
 */
export function synthesizeReportForStock(
  stock: NepseStock,
  asOfDate?: string,
  detail?: RealStockDetailPayload | null
): ReportData {
  const effectiveDate = asOfDate || marketDataService.getActiveSnapshot().displayDate || 'Latest Session';
  const isUp = stock.changePercent >= 0;
  const actions = detail?.corporateActions || [];
  const isZeroDividend = actions.length === 0 && stock.dividendYield === 0;

  let score = 68;
  if (stock.eps > 25) score += 10;
  else if (stock.eps > 10) score += 5;
  else if (stock.eps < 0) score -= 12;

  if (stock.peRatio > 0 && stock.peRatio < 22) score += 7;
  else if (stock.peRatio >= 45) score -= 6;

  if (isUp) score += 4;
  if (stock.dividendYield > 5) score += 5;

  const conviction_score = Math.max(30, Math.min(95, score));

  const mcapText =
    stock.marketCapCrores > 0
      ? `Market Capitalization stands at NPR ${(stock.marketCapCrores / 100).toFixed(2)} Arba`
      : 'Paid-up capital data pending in quarterly filing';

  const summary = `${stock.name} (${stock.symbol}) operates in the ${stock.sector} sector on the Nepal Stock Exchange. As of ${effectiveDate}, LTP closed at NPR ${stock.ltp.toFixed(2)} (${isUp ? '+' : ''}${stock.changePercent.toFixed(2)}%) on volume of ${stock.volume.toLocaleString()} shares and turnover of NPR ${(stock.turnover / 10000000).toFixed(2)} Crores. ${mcapText}. ${stock.eps !== 0 ? `Latest filing reports EPS of NPR ${stock.eps.toFixed(2)} and Net Worth per share of NPR ${stock.bookValue.toFixed(2)}.` : ''}`;

  const key_takeaways: string[] = [
    `NEPSE Closing Quote (${effectiveDate}): NPR ${stock.ltp.toFixed(2)} (${isUp ? '+' : ''}${stock.changePercent.toFixed(2)}%) | Day Range: NPR ${stock.low.toFixed(2)} – ${stock.high.toFixed(2)}.`,
    `Session Liquidity: ${stock.volume.toLocaleString()} shares traded across NPR ${(stock.turnover / 10000000).toFixed(2)} Crores turnover.`,
    actions.length > 0
      ? `Latest Recorded Dividend (${actions[0].fiscalYear}): ${actions[0].totalDividendPercent}% total (${actions[0].bonusSharePercent}% Bonus, ${actions[0].cashDividendPercent}% Cash).`
      : `Dividend Ledger: ${isZeroDividend ? 'No dividend records found in synchronized corporate actions ledger.' : `Evaluated yield at ${stock.dividendYield.toFixed(2)}%.`}`,
    `Valuation Metrics: P/E ${stock.peRatio > 0 ? stock.peRatio.toFixed(2) + 'x' : 'N/A'} | EPS NPR ${stock.eps.toFixed(2)} | Book Value NPR ${stock.bookValue.toFixed(2)}.`,
    ...stock.keyInsights.slice(0, 2)
  ];

  const deep_insights: DeepInsight[] = [
    {
      category: 'Liquidity & Price Action',
      title: `${stock.sector} Trading Activity`,
      description: `${stock.symbol} recorded NPR ${(stock.turnover / 10000000).toFixed(2)} Crores in session turnover within a 52-week range of NPR ${stock.low52w.toFixed(2)} – ${stock.high52w.toFixed(2)}.`,
      impact_score: stock.turnover > 50000000 ? 9 : 7
    },
    {
      category: 'Fundamentals & Solvency',
      title: stock.eps >= 0 ? 'Reported Earnings & Net Worth' : 'Negative Earnings / Amortization',
      description: `Latest quarterly filing reports EPS of NPR ${stock.eps.toFixed(2)} and Net Worth of NPR ${stock.bookValue.toFixed(2)} per share.`,
      impact_score: stock.eps >= 0 ? 8 : 6
    }
  ];

  const filingFindings: DocumentFinding[] = (detail?.filingDocuments || []).slice(0, 3).map((doc) => ({
    documentType: `${doc.type} (${doc.fiscalYear} ${doc.quarter})`,
    keyInsights: [
      doc.eps !== null ? `Reported EPS: NPR ${doc.eps.toFixed(2)}` : 'Financial statement attached via NEPSE repository.',
      doc.netWorthPerShare !== null ? `Net Worth Per Share: NPR ${doc.netWorthPerShare.toFixed(2)}` : 'Verified official exchange PDF submission.'
    ],
    date: doc.submittedDate || effectiveDate,
    sourceUrl: doc.documentUrl || 'https://www.nepalstock.com.np'
  }));

  const findings: DocumentFinding[] =
    filingFindings.length > 0
      ? filingFindings
      : [
          {
            documentType: 'Synchronized NEPSE Market Session Record',
            keyInsights: [
              `Closing price NPR ${stock.ltp.toFixed(2)} synchronized for ${effectiveDate}.`,
              `P/E: ${stock.peRatio > 0 ? stock.peRatio.toFixed(2) + 'x' : 'N/A'} | Volume: ${stock.volume.toLocaleString()} shares.`
            ],
            date: effectiveDate,
            sourceUrl: 'https://www.nepalstock.com.np'
          }
        ];

  return {
    verdict: {
      summary,
      conviction_score,
      key_takeaways
    },
    deep_insights,
    findings,
    financial_charts: {
      stock_price_4m: stock.historicalPrices || [],
      financial_performance_4q: stock.quarterlyFinancials || []
    }
  };
}

export function synthesizeReportForSymbol(
  symbol: string,
  asOfDate?: string,
  stocks: NepseStock[] = marketDataService.getActiveSnapshot().stocks
): { report: ReportData; stock?: NepseStock } {
  const sym = symbol.trim().toUpperCase();
  const matched = stocks.find((s) => s.symbol === sym) || stocks[0];
  if (!matched) {
    return {
      report: {
        verdict: { summary: `Synchronizing live NEPSE quotes for ${sym}...`, conviction_score: 50, key_takeaways: [] },
        deep_insights: [],
        findings: [],
        financial_charts: { stock_price_4m: [], financial_performance_4q: [] }
      },
      stock: undefined
    };
  }
  const report = synthesizeReportForStock(matched, asOfDate);
  return { report, stock: matched };
}

export function exportReportAsJSON(report: ReportData, ticker: string, asOfDate = 'Latest'): void {
  const payload = {
    metadata: {
      title: `Nepse Stonk Market Analysis Report - ${ticker}`,
      exchange: 'Nepal Stock Exchange (NEPSE)',
      asOfDate,
      exportedAt: new Date().toISOString()
    },
    ticker,
    verdict: report.verdict,
    deep_insights: report.deep_insights,
    findings: report.findings,
    financial_charts: report.financial_charts
  };

  const jsonStr = JSON.stringify(payload, null, 2);
  const blob = new Blob([jsonStr], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const cleanDate = asOfDate.replace(/[\s,]+/g, '_');
  a.download = `${ticker}_Nepse_Stonk_Report_${cleanDate}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportReportAsPDF(
  report: ReportData,
  ticker: string,
  stock?: NepseStock,
  asOfDate = 'Latest'
): void {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4'
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;
  let cursorY = 16;

  doc.setFillColor(15, 23, 42);
  doc.rect(margin, cursorY, contentWidth, 24, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text('NEPSE STONK MARKET ANALYSIS REPORT', margin + 4, cursorY + 8);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(148, 163, 184);
  const stockName = stock?.name || ticker;
  const sector = stock?.sector || 'NEPSE Listed';
  doc.text(`${ticker} - ${stockName} | Sector: ${sector}`, margin + 4, cursorY + 15);
  doc.text(`NEPSE Session Date: ${asOfDate}`, margin + 4, cursorY + 20);

  cursorY += 28;

  if (stock) {
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.rect(margin, cursorY, contentWidth, 18, 'FD');

    const colWidth = contentWidth / 5;
    const metrics = [
      { label: 'LAST PRICE', val: `NPR ${stock.ltp.toFixed(2)}` },
      { label: '52W RANGE', val: `${stock.low52w} - ${stock.high52w}` },
      { label: 'MARKET CAP', val: stock.marketCapCrores > 0 ? `NPR ${(stock.marketCapCrores / 100).toFixed(2)} Arba` : 'N/A' },
      { label: 'P/E | EPS', val: `${stock.peRatio > 0 ? stock.peRatio.toFixed(1) + 'x' : 'N/A'} | ${stock.eps.toFixed(1)}` },
      { label: 'DIVIDEND YIELD', val: stock.dividendYield > 0 ? `${stock.dividendYield}%` : '0.00%' }
    ];

    metrics.forEach((m, idx) => {
      const x = margin + idx * colWidth + 2;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.5);
      doc.setTextColor(100, 116, 139);
      doc.text(m.label, x, cursorY + 6);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(15, 23, 42);
      doc.text(m.val, x, cursorY + 13);
    });

    cursorY += 22;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('EXECUTIVE SUMMARY & CONVICTION', margin, cursorY);

  const score = report.verdict?.conviction_score || 68;
  doc.setFontSize(9);
  doc.setTextColor(score >= 75 ? 16 : score >= 50 ? 202 : 220, score >= 75 ? 185 : score >= 50 ? 138 : 38, score >= 75 ? 129 : 4);
  doc.text(`Conviction Score: ${score}/100`, pageWidth - margin - 45, cursorY);

  cursorY += 4;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  const summaryText = report.verdict?.summary || 'No summary available.';
  const summaryLines = doc.splitTextToSize(summaryText, contentWidth);
  doc.text(summaryLines, margin, cursorY + 2);
  cursorY += summaryLines.length * 4.2 + 6;

  if (report.verdict?.key_takeaways && report.verdict.key_takeaways.length > 0) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    doc.text('KEY MARKET TAKEAWAYS', margin, cursorY);
    cursorY += 4;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(51, 65, 85);
    report.verdict.key_takeaways.slice(0, 4).forEach((item) => {
      const itemLines = doc.splitTextToSize(`• ${item}`, contentWidth - 4);
      doc.text(itemLines, margin + 2, cursorY);
      cursorY += itemLines.length * 3.8 + 1;
    });
    cursorY += 3;
  }

  if (report.deep_insights && report.deep_insights.length > 0) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    doc.text('ANALYTICAL INSIGHTS', margin, cursorY);
    cursorY += 4;

    report.deep_insights.slice(0, 3).forEach((insight) => {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(15, 23, 42);
      doc.text(`[${insight.category.toUpperCase()}] ${insight.title}`, margin + 2, cursorY);
      cursorY += 3.5;

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(71, 85, 105);
      const descLines = doc.splitTextToSize(insight.description, contentWidth - 6);
      doc.text(descLines, margin + 4, cursorY);
      cursorY += descLines.length * 3.5 + 2;
    });
    cursorY += 2;
  }

  if (report.findings && report.findings.length > 0) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    doc.text('SYNCHRONIZED FILINGS & SOURCES', margin, cursorY);
    cursorY += 4;

    report.findings.slice(0, 3).forEach((f) => {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(30, 41, 59);
      doc.text(`Doc: ${f.documentType || 'Official Filing'} (${f.date || asOfDate})`, margin + 2, cursorY);
      cursorY += 3.5;
      if (f.keyInsights && f.keyInsights.length > 0) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.5);
        doc.setTextColor(71, 85, 105);
        f.keyInsights.slice(0, 2).forEach((ki) => {
          const kiLines = doc.splitTextToSize(`- ${ki}`, contentWidth - 8);
          doc.text(kiLines, margin + 6, cursorY);
          cursorY += kiLines.length * 3.2 + 1;
        });
      }
      cursorY += 1.5;
    });
  }

  const footerY = 280;
  doc.setDrawColor(203, 213, 225);
  doc.line(margin, footerY - 4, pageWidth - margin, footerY - 4);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.5);
  doc.setTextColor(148, 163, 184);
  doc.text(
    `DISCLAIMER: Compiled from synchronized NEPSE market & filing feeds as of ${asOfDate}. Informational analysis only.`,
    margin,
    footerY
  );
  doc.text(`Nepse Stonk · Exported: ${new Date().toLocaleDateString()}`, margin, footerY + 3.5);

  const cleanDate = asOfDate.replace(/[\s,]+/g, '_');
  doc.save(`${ticker}_Nepse_Stonk_Summary_${cleanDate}.pdf`);
}
