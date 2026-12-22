import { NepseStock } from '../data/nepseData';

export type SentimentVerdict = 'STRONG_BULLISH' | 'BULLISH' | 'NEUTRAL' | 'BEARISH' | 'STRONG_BEARISH';

export interface NewsHeadlineItem {
  id: string;
  headline: string;
  source: string;
  date: string;
  sentiment: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  score: number;
  impactWeight: number;
  category: 'DIVIDEND' | 'EARNINGS' | 'REGULATORY' | 'MACRO' | 'OPERATIONS';
  snippet: string;
  documentUrl?: string;
}

export interface StockSentimentProfile {
  symbol: string;
  overallScore: number;
  verdict: SentimentVerdict;
  verdictLabel: string;
  color: string;
  confidencePercent: number;
  bullishCount: number;
  bearishCount: number;
  neutralCount: number;
  headlines: NewsHeadlineItem[];
  narrativeSummary: string;
}

export interface ExternalDisclosureInput {
  id: string;
  symbol: string;
  title: string;
  body: string;
  publishedAt: string;
  source: string;
  category: string;
  documentUrl?: string;
}

const BULLISH_TERMS = [
  'bonus',
  'dividend',
  'cash',
  'profit',
  'growth',
  'approval',
  'agm',
  'right share',
  'commissioning',
  'surplus',
  'increase',
  'expansion',
  'allotment'
];

const BEARISH_TERMS = [
  'suspend',
  'suspension',
  'penalty',
  'enforcement',
  'fine',
  'loss',
  'decline',
  'halt',
  'delay',
  'warning',
  'clarification',
  'default',
  'violation'
];

function scoreDisclosureText(title: string, body: string): {
  sentiment: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  score: number;
  category: NewsHeadlineItem['category'];
} {
  const txt = `${title} ${body}`.toLowerCase();
  let posHits = 0;
  let negHits = 0;

  for (const w of BULLISH_TERMS) if (txt.includes(w)) posHits++;
  for (const w of BEARISH_TERMS) if (txt.includes(w)) negHits++;

  let category: NewsHeadlineItem['category'] = 'REGULATORY';
  if (/dividend|bonus|book clos|agm|cash/.test(txt)) category = 'DIVIDEND';
  else if (/quarter|financial|profit|eps|unaudited|annual report/.test(txt)) category = 'EARNINGS';
  else if (/monetary|repo|forex|inflation|policy/.test(txt)) category = 'MACRO';
  else if (/generation|capacity|plant|project|dispatch/.test(txt)) category = 'OPERATIONS';

  if (posHits > negHits) {
    return { sentiment: 'BULLISH', score: Math.min(0.9, 0.45 + posHits * 0.15), category };
  }
  if (negHits > posHits) {
    return { sentiment: 'BEARISH', score: Math.max(-0.9, -0.45 - negHits * 0.15), category };
  }
  return { sentiment: 'NEUTRAL', score: 0.05, category };
}

/**
 * Computes issuer sentiment strictly from real synchronized NEPSE disclosures,
 * exchange messages, and NRB supervisory filings (no fabricated headlines).
 */
export function computeStockSentiment(
  stock: NepseStock,
  realDisclosures: ExternalDisclosureInput[] = []
): StockSentimentProfile {
  const sym = stock.symbol.toUpperCase();
  const matched = realDisclosures.filter(
    (d) => d.symbol?.toUpperCase() === sym
  );

  const headlines: NewsHeadlineItem[] = matched.map((d) => {
    const scored = scoreDisclosureText(d.title, d.body);
    return {
      id: d.id,
      headline: d.title,
      source: d.source,
      date: d.publishedAt.slice(0, 10),
      sentiment: scored.sentiment,
      score: scored.score,
      impactWeight: scored.sentiment === 'NEUTRAL' ? 2 : 4,
      category: scored.category,
      snippet: d.body || d.source,
      documentUrl: d.documentUrl
    };
  });

  if (headlines.length === 0) {
    const priceDriftScore = Math.max(-0.4, Math.min(0.4, stock.changePercent / 10));
    const overallScore = Math.round(((priceDriftScore + 1) / 2) * 100);
    return {
      symbol: sym,
      overallScore,
      verdict: 'NEUTRAL',
      verdictLabel: 'No Recent Issuer Disclosures',
      color: '#94a3b8',
      confidencePercent: 35,
      bullishCount: 0,
      bearishCount: 0,
      neutralCount: 0,
      headlines: [],
      narrativeSummary: `No recent NEPSE corporate disclosures or exchange notices matched ${sym} in the current sync window. Market score reflects session price momentum (${stock.changePercent >= 0 ? '+' : ''}${stock.changePercent.toFixed(2)}%).`
    };
  }

  let totalWeightedScore = 0;
  let totalWeight = 0;
  let bullishCount = 0;
  let bearishCount = 0;
  let neutralCount = 0;

  for (const item of headlines) {
    totalWeightedScore += item.score * item.impactWeight;
    totalWeight += item.impactWeight;
    if (item.sentiment === 'BULLISH') bullishCount++;
    else if (item.sentiment === 'BEARISH') bearishCount++;
    else neutralCount++;
  }

  const normalized = totalWeight > 0 ? totalWeightedScore / totalWeight : 0;
  const overallScore = Math.max(10, Math.min(95, Math.round(((normalized + 1) / 2) * 100)));

  let verdict: SentimentVerdict = 'NEUTRAL';
  let verdictLabel = 'Neutral / Balanced Disclosures';
  let color = '#f59e0b';

  if (overallScore >= 75) {
    verdict = 'STRONG_BULLISH';
    verdictLabel = 'Strongly Constructive Disclosures';
    color = '#10b981';
  } else if (overallScore >= 60) {
    verdict = 'BULLISH';
    verdictLabel = 'Constructive Disclosure Flow';
    color = '#34d399';
  } else if (overallScore <= 35) {
    verdict = 'STRONG_BEARISH';
    verdictLabel = 'Cautionary Regulatory / Filing Signal';
    color = '#ef4444';
  } else if (overallScore <= 45) {
    verdict = 'BEARISH';
    verdictLabel = 'Slightly Cautious Disclosures';
    color = '#f87171';
  }

  return {
    symbol: sym,
    overallScore,
    verdict,
    verdictLabel,
    color,
    confidencePercent: Math.min(95, 55 + headlines.length * 8),
    bullishCount,
    bearishCount,
    neutralCount,
    headlines,
    narrativeSummary: `Evaluated ${headlines.length} synchronized NEPSE filing(s) for ${sym}: ${bullishCount} constructive, ${neutralCount} procedural/neutral, and ${bearishCount} cautionary disclosure(s).`
  };
}
