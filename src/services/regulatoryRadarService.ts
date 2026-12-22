import { NepseStock } from '../data/nepseData';
import type { MacroRegulatoryPayload } from './marketDataService';

export interface IssuerComplianceMetric {
  symbol: string;
  name: string;
  sector: string;
  ltp: number;
  peRatio: number;
  eps: number;
  bookValue: number;
  priceToBook: number;
  dividendYield: number;
  status: 'FUNDAMENTALLY_SOUND' | 'WATCHLIST' | 'NEGATIVE_EARNINGS';
  notes: string;
}

export interface CorporateDisclosureSummary {
  id: string;
  symbol: string;
  title: string;
  body: string;
  publishedAt: string;
  source: string;
  documentUrl?: string;
}

export function getRegulatoryOverview(
  stocks: NepseStock[],
  macroRegulatory?: MacroRegulatoryPayload | null
) {
  const bankStocks = stocks
    .filter((s) => s.sector === 'Commercial Banks' || s.sector === 'Development Banks' || s.sector === 'Finance')
    .sort((a, b) => b.marketCapCrores - a.marketCapCrores)
    .slice(0, 20);

  const issuerMetrics: IssuerComplianceMetric[] = bankStocks.map((s) => {
    const pb = s.bookValue > 0 ? Math.round((s.ltp / s.bookValue) * 100) / 100 : 0;
    let status: IssuerComplianceMetric['status'] = 'FUNDAMENTALLY_SOUND';
    let notes = 'Positive quarterly EPS and book value coverage.';

    if (s.eps < 0) {
      status = 'NEGATIVE_EARNINGS';
      notes = `Negative reported EPS (NPR ${s.eps.toFixed(2)}); monitor quarterly solvency disclosures.`;
    } else if (s.peRatio > 40 || (pb > 4.5 && s.dividendYield === 0)) {
      status = 'WATCHLIST';
      notes = `Elevated valuation multiple (P/E ${s.peRatio.toFixed(1)}x, P/B ${pb.toFixed(2)}x) relative to peer medians.`;
    }

    return {
      symbol: s.symbol,
      name: s.name,
      sector: s.sector,
      ltp: s.ltp,
      peRatio: s.peRatio,
      eps: s.eps,
      bookValue: s.bookValue,
      priceToBook: pb,
      dividendYield: s.dividendYield,
      status,
      notes
    };
  });

  const disclosures: CorporateDisclosureSummary[] = [
    ...(macroRegulatory?.disclosures || []),
    ...(macroRegulatory?.exchangeNotices || [])
  ];

  const nrbDocuments = macroRegulatory?.nrbDocuments || [];
  const upcomingIpos = macroRegulatory?.upcomingIpos || [];
  const institutionalPortals = macroRegulatory?.institutionalPortals || [];

  const totalAlerts = issuerMetrics.filter((m) => m.status !== 'FUNDAMENTALLY_SOUND').length;

  return {
    issuerMetrics,
    disclosures,
    nrbDocuments,
    upcomingIpos,
    institutionalPortals,
    forexRates: macroRegulatory?.forexRates || [],
    forexDate: macroRegulatory?.forexDate || null,
    totalAlerts,
    totalFilings: disclosures.length + nrbDocuments.length
  };
}
