import fs from 'fs';
import path from 'path';
import { GoogleGenAI } from '@google/genai';
import { MarketSnapshotEngine } from './marketSnapshotEngine.ts';
import { nepseRealDataService } from './nepseRealDataService.ts';
import type {
  AgmVideoSummary,
  CompanyDossier,
  CompanyFutureProject,
  CorporatePublication,
  EditorialNewsArticle,
  MarketNewsFeedPayload,
  NewsCategory,
  PodcastAudioBrief,
  ProjectStage,
  TickerSentimentPoint,
  TickerSentimentTrend,
  TrendingTopicItem,
  VettedVideoBriefing
} from '../../src/types/researchAndStrategy.ts';
import {
  classifyChannelTier,
  computeVettingOutcome,
  discoverMarketMediaFeed,
  discoverTickerIntelligence,
  normalizeNepseTickerMatches,
  validateFinanceMediaRelevance
} from './corporateIntelligenceEngine.ts';

const CACHE_DIR = path.join(process.cwd(), 'server', 'cache');
const DOSSIER_CACHE_PATH = path.join(CACHE_DIR, 'company_dossiers_v1.json');
const NEWS_CACHE_PATH = path.join(CACHE_DIR, 'market_news_v1.json');

const DOSSIER_TTL_MS = 24 * 60 * 60 * 1000;
const NEWS_TTL_MS = 30 * 60 * 1000;

interface DossierCacheStore {
  dossiers: Record<string, CompanyDossier>;
}

interface NewsCacheStore {
  researchedAt: string | null;
  articles: EditorialNewsArticle[];
}

const KNOWN_OUTLET_MAP: Array<{ match: string; label: string }> = [
  { match: 'sharesansar', label: 'ShareSansar' },
  { match: 'merolagani', label: 'Merolagani' },
  { match: 'nepsealpha', label: 'NepseAlpha' },
  { match: 'bizmandu', label: 'Bizmandu' },
  { match: 'clickmandu', label: 'Clickmandu' },
  { match: 'kathmandupost', label: 'The Kathmandu Post' },
  { match: 'myrepublica', label: 'MyRepublica' },
  { match: 'fiscalnepal', label: 'Fiscal Nepal' },
  { match: 'nepalstock', label: 'NEPSE Official' },
  { match: 'nrb.org.np', label: 'Nepal Rastra Bank (NRB)' },
  { match: 'sebon.gov.np', label: 'SEBON' },
  { match: 'onlinekhabar', label: 'OnlineKhabar' },
  { match: 'setopati', label: 'Setopati' },
  { match: 'ekantipur', label: 'Ekantipur' },
  { match: 'risingnepal', label: 'The Rising Nepal' }
];

function ensureCacheDir(): void {
  if (!fs.existsSync(CACHE_DIR)) {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
  }
}

function readJsonFile<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf-8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJsonFile(filePath: string, payload: unknown): void {
  ensureCacheDir();
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), 'utf-8');
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)}s`));
        }, timeoutMs);
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Scrub any raw external URLs or .pdf pointers so ZERO outbound links or PDF references leak into UI payloads.
 */
function scrubOutboundUrls(text: string): string {
  return String(text || '')
    .replace(/https?:\/\/[^\s)>\]]+/gi, '')
    .replace(/\bwww\.[^\s)>\]]+/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function mapUriToOutletName(uriOrTitle: string): string | null {
  const lower = uriOrTitle.toLowerCase();
  for (const entry of KNOWN_OUTLET_MAP) {
    if (lower.includes(entry.match)) {
      return entry.label;
    }
  }
  try {
    if (lower.startsWith('http')) {
      const hostname = new URL(uriOrTitle).hostname.replace(/^www\./, '');
      const root = hostname.split('.')[0];
      if (root && root.length >= 3) {
        return root.charAt(0).toUpperCase() + root.slice(1);
      }
    }
  } catch {
    // ignore invalid URI
  }
  return null;
}

function extractGroundingOutlets(response: any): string[] {
  const chunks = response?.candidates?.[0]?.groundingMetadata?.groundingChunks;
  if (!Array.isArray(chunks)) return [];
  const outlets = new Set<string>();
  for (const chunk of chunks) {
    const uri = chunk?.web?.uri || '';
    const title = chunk?.web?.title || '';
    const mapped = mapUriToOutletName(`${uri} ${title}`);
    if (mapped) outlets.add(mapped);
  }
  return Array.from(outlets).slice(0, 12);
}

function parseJsonFromGeminiText(rawText: string): any | null {
  const cleaned = rawText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        return JSON.parse(match[0]);
      } catch {
        return null;
      }
    }
    return null;
  }
}

function normalizeStage(raw: string): ProjectStage {
  const up = String(raw || '').toLowerCase();
  if (up.includes('construct')) return 'Under Construction';
  if (up.includes('ppa') || up.includes('licen') || up.includes('permit')) return 'PPA / License Signed';
  if (up.includes('commiss') || up.includes('test')) return 'Commissioning';
  if (up.includes('approv') || up.includes('agm')) return 'Board Approved';
  if (up.includes('operat') || up.includes('active')) return 'Operational';
  return 'Expansion Planned';
}

function normalizeCategory(raw: string): NewsCategory {
  const up = String(raw || '').toUpperCase();
  if (up.includes('POLICY') || up.includes('NRB') || up.includes('MACRO')) return 'MARKET_POLICY';
  if (up.includes('EARN') || up.includes('PROFIT') || up.includes('QUARTER') || up.includes('FINANC')) {
    return 'CORPORATE_EARNINGS';
  }
  if (up.includes('PROJECT') || up.includes('CAPEX') || up.includes('HYDRO') || up.includes('MW')) {
    return 'PROJECTS_CAPEX';
  }
  if (up.includes('DIVIDEND') || up.includes('AGM') || up.includes('BONUS')) return 'DIVIDEND_AGM';
  if (up.includes('IPO') || up.includes('RIGHT') || up.includes('FPO')) return 'IPO_RIGHTS';
  if (up.includes('REGULAT') || up.includes('NOTICE') || up.includes('SEBON')) return 'REGULATORY';
  return 'SECTOR_TREND';
}

function sanitizeArticle(
  raw: any,
  fallbackId: string,
  defaultSymbols: string[] = []
): EditorialNewsArticle {
  const sentimentUp = String(raw?.sentiment || 'NEUTRAL').toUpperCase();
  const sentiment =
    sentimentUp === 'BULLISH' || sentimentUp === 'BEARISH' ? sentimentUp : 'NEUTRAL';

  const bodyArr = Array.isArray(raw?.bodyParagraphs)
    ? raw.bodyParagraphs.map((p: unknown) => scrubOutboundUrls(String(p || ''))).filter(Boolean)
    : raw?.body
    ? [scrubOutboundUrls(String(raw.body))]
    : [];

  const summary = scrubOutboundUrls(
    String(raw?.summary || bodyArr[0] || 'Verified NEPSE market intelligence update.')
  );
  if (bodyArr.length === 0) {
    bodyArr.push(summary);
  }

  const takeaways = Array.isArray(raw?.takeaways)
    ? raw.takeaways.map((t: unknown) => scrubOutboundUrls(String(t || ''))).filter(Boolean).slice(0, 6)
    : [];

  const symbols: string[] = Array.isArray(raw?.symbols)
    ? Array.from(
        new Set<string>(
          raw.symbols
            .map((s: unknown) => String(s || '').trim().toUpperCase())
            .filter((s: string) => s.length >= 2 && s.length <= 16)
        )
      ).slice(0, 10)
    : defaultSymbols;

  const outletName = scrubOutboundUrls(String(raw?.outletName || raw?.source || 'ShareSansar'));
  const cleanId = String(raw?.id || fallbackId)
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 120);

  let trustScore = typeof raw?.trustScore === 'number' && Number.isFinite(raw.trustScore)
    ? Math.max(12, Math.min(98, Math.round(raw.trustScore)))
    : undefined;
  let verdict = raw?.verdict;
  if (trustScore === undefined || !verdict) {
    const tier = classifyChannelTier(outletName);
    const outcome = computeVettingOutcome({
      channelTier: tier,
      isEmbedVerified: false,
      isGroundedMatch: true,
      claimChecks: [
        {
          claim: summary,
          status: tier === 'Official / Exchange' || tier === 'Established Financial Media' ? 'CORROBORATED' : 'UNVERIFIED',
          matchedNoticeOrFiling: outletName || 'Open-Web Financial Desk'
        }
      ],
      corroboratingNotices: tier === 'Official / Exchange' ? [outletName] : symbols.map((s) => `${s} Snapshot`)
    });
    trustScore = outcome.trustScore;
    verdict = outcome.verdict;
  }

  return {
    id: cleanId || fallbackId,
    title: scrubOutboundUrls(String(raw?.title || 'NEPSE Market Update')).slice(0, 220),
    summary: summary.slice(0, 1100),
    outletName: outletName || 'NEPSE Official',
    category: normalizeCategory(String(raw?.category || 'SECTOR_TREND')),
    sentiment,
    publishedAt: scrubOutboundUrls(String(raw?.publishedAt || new Date().toISOString().slice(0, 10))).slice(0, 36),
    symbols,
    bodyParagraphs: bodyArr.slice(0, 12),
    takeaways,
    sourceLabel: raw?.sourceLabel ? scrubOutboundUrls(String(raw.sourceLabel)) : undefined,
    trustScore,
    verdict
  };
}

function buildFallbackDossier(
  symbol: string,
  stock: any,
  detail: any,
  macro: any
): CompanyDossier {
  const sym = symbol.toUpperCase();
  const sector = stock?.sector || 'NEPSE Listed';
  const name = stock?.name || sym;
  const pe = stock?.peRatio > 0 ? stock.peRatio : stock?.eps > 0 ? stock.ltp / stock.eps : 0;
  const pb = stock?.bookValue > 0 ? stock.ltp / stock.bookValue : 0;
  const latestFiling = detail?.filingDocuments?.[0];
  const latestDiv = detail?.corporateActions?.[0];

  const isHydro = sector.toLowerCase().includes('hydro');
  const isBank = sector.toLowerCase().includes('bank') || sector.toLowerCase().includes('microfinance');
  const isMfg = sector.toLowerCase().includes('manufact') || sector.toLowerCase().includes('process');

  const futureProjects: CompanyFutureProject[] = [];
  if (isHydro) {
    futureProjects.push({
      name: `${name} Generation & Grid Evacuation Expansion`,
      category: 'Hydropower & Clean Energy',
      stage: 'Expansion Planned',
      capacityOrScale: 'Generation & Transmission Capacity Enhancement',
      targetTimeline: 'FY 2082/83 – 2084/85',
      investmentNote:
        'Capital deployment focus remains on NEA transmission corridor alignment, dry-season hydrological optimization, and debt-service de-leveraging from operational plants.',
      investorImpact:
        'Stabilizes dry-season PPA revenue and supports long-term debt reduction before dividend expansion.'
    });
  } else if (isBank) {
    futureProjects.push({
      name: `${sym} Digital Core & Capital Adequacy Roadmap`,
      category: 'Banking & Credit Infrastructure',
      stage: 'Operational',
      capacityOrScale: 'CAR Compliance & SME/Infrastructure Lending',
      targetTimeline: 'FY 2082/83 – 2083/84',
      investmentNote:
        'Management focus centers on NRB Tier-1/CAR buffer management, non-performing loan (NPL) recovery, and digital treasury fee expansion.',
      investorImpact:
        'Stronger capital adequacy headroom governs sustainable cash and bonus share distribution capacity.'
    });
  } else if (isMfg) {
    futureProjects.push({
      name: `${sym} Plant Utilization & Domestic Capacity Upgrade`,
      category: 'Industrial Expansion',
      stage: 'Board Approved',
      capacityOrScale: 'Production Line Efficiency & Export Readiness',
      targetTimeline: 'FY 2082/83',
      investmentNote:
        'Focused on clinker/plant capacity utilization, captive power cost control, and working capital optimization amid domestic construction demand.',
      investorImpact:
        'Higher plant utilization expands operating leverage and protects gross margins.'
    });
  } else {
    futureProjects.push({
      name: `${sym} Core Business Expansion & Balance-Sheet Initiative`,
      category: sector,
      stage: 'Expansion Planned',
      capacityOrScale: 'Operational Scaling',
      targetTimeline: 'FY 2082/83',
      investmentNote:
        'Ongoing initiatives reflected in recent NEPSE disclosures and AGM capital allocation resolutions.',
      investorImpact:
        'Drives medium-term earnings visibility and market share resilience within the sector.'
    });
  }

  const companyDisclosures = [
    ...(detail?.disclosures || []),
    ...(macro?.disclosures || []).filter((d: any) => String(d.symbol || '').toUpperCase() === sym)
  ];

  const companyNews: EditorialNewsArticle[] = companyDisclosures.slice(0, 6).map((d: any, idx: number) =>
    sanitizeArticle(
      {
        id: `disc_${sym}_${idx}_${d.id || idx}`,
        title: d.title,
        summary: d.body || `${sym} official exchange filing reported on ${d.publishedAt || 'recent session'}.`,
        outletName: d.source || 'NEPSE Disclosures',
        category: d.category || 'REGULATORY',
        sentiment: 'NEUTRAL',
        publishedAt: d.publishedAt || new Date().toISOString().slice(0, 10),
        symbols: [sym],
        bodyParagraphs: [
          d.body || `${name} (${sym}) submitted an official disclosure regarding ${d.title}.`,
          `Market Context: ${sym} trades at रू ${Number(stock?.ltp || 0).toFixed(1)} within the ${sector} sector, carrying a 52-week range of रू ${stock?.low52w || 0} to रू ${stock?.high52w || 0}.`
        ],
        takeaways: [
          `Filing Category: ${d.category || 'Corporate Disclosure'}`,
          latestFiling
            ? `Latest Financial Filing (${latestFiling.fiscalYear} ${latestFiling.quarter}): EPS रू ${latestFiling.eps ?? 'N/A'}`
            : `Tracked Sector: ${sector}`
        ]
      },
      `disc_${sym}_${idx}`,
      [sym]
    )
  );

  return {
    symbol: sym,
    companyName: name,
    sector,
    researchedAt: new Date().toISOString(),
    isWebGrounded: false,
    groundingOutlets: ['NEPSE Official', 'NEPSE Corporate Filings'],
    currentSituation: {
      headline: `${name} (${sym}) Trades at रू ${Number(stock?.ltp || 0).toFixed(1)} Amid ${sector} Cycle`,
      statusBadge:
        stock?.changePercent >= 2
          ? 'Positive Price Momentum'
          : stock?.changePercent <= -2
          ? 'Consolidation Pressure'
          : 'Active Operational Baseline',
      summaryParagraphs: [
        `${name} (${sym}) operates in NEPSE's ${sector} segment with a market capitalization of रू ${(Number(stock?.marketCapCrores || 0) / 100).toFixed(2)} Arba and trailing EPS of रू ${Number(stock?.eps || 0).toFixed(2)}.`,
        latestFiling
          ? `In its latest recorded filing (${latestFiling.fiscalYear} · ${latestFiling.quarter}), ${sym} reported net profit of ${latestFiling.profit ? `रू ${(latestFiling.profit / 10_000_000).toFixed(2)} Cr` : 'N/A'} and book value of ${latestFiling.netWorthPerShare ? `रू ${latestFiling.netWorthPerShare.toFixed(1)}/share` : 'N/A'}.`
          : `${sym} maintains active secondary market liquidity on NEPSE with trailing dividend yield of ${Number(stock?.dividendYield || 0).toFixed(2)}%.`,
        latestDiv
          ? `Its most recent corporate distribution (${latestDiv.fiscalYear}) totaled ${latestDiv.totalDividendPercent}% (${latestDiv.bonusSharePercent}% bonus / ${latestDiv.cashDividendPercent}% cash).`
          : `Capital allocation currently prioritizes balance-sheet retention and ongoing sector positioning.`
      ],
      financialHighlights: [
        {
          label: 'Last Traded Price',
          value: `रू ${Number(stock?.ltp || 0).toFixed(1)}`,
          note: `52W: रू ${stock?.low52w || 0} – ${stock?.high52w || 0}`
        },
        {
          label: 'Valuation Multiple',
          value: pe > 0 ? `${pe.toFixed(1)}x P/E` : 'Negative/Zero EPS',
          note: pb > 0 ? `${pb.toFixed(2)}x Price-to-Book` : 'Book Value Check Pending'
        },
        {
          label: 'Earnings / Book Value',
          value: `EPS रू ${Number(stock?.eps || 0).toFixed(2)}`,
          note: `BV रू ${Number(stock?.bookValue || 0).toFixed(1)}`
        },
        {
          label: 'Latest Distribution',
          value: latestDiv ? `${latestDiv.totalDividendPercent}% (${latestDiv.fiscalYear})` : `${Number(stock?.dividendYield || 0).toFixed(2)}% Yield`,
          note: latestDiv ? `${latestDiv.bonusSharePercent}% Bonus · ${latestDiv.cashDividendPercent}% Cash` : 'Payout Registry'
        }
      ],
      keyStrengths: [
        ...(stock?.keyInsights?.slice(0, 2) || []),
        `Market capitalization scale of रू ${Number(stock?.marketCapCrores || 0).toFixed(1)} Cr in ${sector}`
      ],
      keyRisks: [
        pe > 40
          ? `Elevated valuation multiple (${pe.toFixed(1)}x P/E) requires sustained earnings growth`
          : `Sector macro sensitivity to NRB interest rates and liquidity cycles`,
        'Quarterly profit execution and working-capital turnover consistency'
      ]
    },
    futureProjects,
    companyNews
  };
}

function getAiClient(): GoogleGenAI | null {
  if (!process.env.GEMINI_API_KEY) return null;
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build'
      }
    }
  });
}

export async function getCompanyDossierServer(
  rawSymbol: string,
  forceRefresh = false
): Promise<CompanyDossier> {
  const symbol = String(rawSymbol || '').trim().toUpperCase();
  if (!symbol) {
    throw new Error('Missing stock symbol.');
  }

  const store = readJsonFile<DossierCacheStore>(DOSSIER_CACHE_PATH, { dossiers: {} });
  const cached = store.dossiers[symbol];
  if (!forceRefresh && cached) {
    const ageMs = Date.now() - new Date(cached.researchedAt).getTime();
    if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs < DOSSIER_TTL_MS && cached.isWebGrounded) {
      if (
        Array.isArray(cached.agmBriefings) &&
        Array.isArray(cached.publications) &&
        Array.isArray(cached.podcasts) &&
        Array.isArray(cached.keyPeople) &&
        cached.keyPeople.length > 0
      ) {
        return cached;
      }
      const intel = await discoverTickerIntelligence(symbol, false);
      const upgraded: CompanyDossier = {
        ...cached,
        agmBriefings: intel.agmBriefings,
        vettedVideos: intel.vettedVideos,
        podcasts: intel.podcasts,
        publications: intel.publications,
        keyPeople: intel.keyPeople
      };
      store.dossiers[symbol] = upgraded;
      writeJsonFile(DOSSIER_CACHE_PATH, store);
      return upgraded;
    }
  }

  const [snapshot, detail, macro, intel] = await Promise.all([
    MarketSnapshotEngine.getCurrentSnapshot(),
    nepseRealDataService.getStockDetail(symbol, false),
    nepseRealDataService.getMacroAndRegulatory(),
    discoverTickerIntelligence(symbol, forceRefresh)
  ]);

  const stock = snapshot.stocks.find((s) => s.symbol.toUpperCase() === symbol) || {
    symbol,
    name: symbol,
    sector: 'NEPSE Listed',
    ltp: 0,
    change: 0,
    changePercent: 0,
    eps: 0,
    peRatio: 0,
    bookValue: 0,
    marketCapCrores: 0,
    dividendYield: 0,
    high52w: 0,
    low52w: 0,
    description: '',
    keyInsights: []
  };

  const fallbackDossier: CompanyDossier = {
    ...buildFallbackDossier(symbol, stock, detail, macro),
    agmBriefings: intel.agmBriefings,
    vettedVideos: intel.vettedVideos,
    podcasts: intel.podcasts,
    publications: intel.publications,
    keyPeople: intel.keyPeople
  };
  const ai = getAiClient();
  if (!ai) {
    store.dossiers[symbol] = fallbackDossier;
    writeJsonFile(DOSSIER_CACHE_PATH, store);
    return fallbackDossier;
  }

  try {
    const filingsSummary = detail.filingDocuments
      .slice(0, 5)
      .map(
        (f) =>
          `${f.fiscalYear} ${f.quarter}: Profit ${f.profit ? (f.profit / 1e7).toFixed(2) + ' Cr' : 'N/A'}, EPS ${f.eps ?? 'N/A'}, BV ${f.netWorthPerShare ?? 'N/A'}`
      )
      .join(' | ');

    const divSummary = detail.corporateActions
      .slice(0, 5)
      .map((c) => `${c.fiscalYear}: ${c.bonusSharePercent}% Bonus + ${c.cashDividendPercent}% Cash`)
      .join(' | ');

    const prompt = `You are a Senior Nepal Equity Research Analyst preparing an exhaustive, factual in-app company dossier for **${stock.name} (${symbol})** listed on the Nepal Stock Exchange (NEPSE), Sector: ${stock.sector}.

Use Google Search grounding across respected Nepali financial publications (ShareSansar, Merolagani, NepseAlpha, Bizmandu, Clickmandu, The Kathmandu Post, MyRepublica, Fiscal Nepal, NEPSE disclosures, Nepal Rastra Bank) to research:
1. **Current Business & Operational Situation**: Recent quarterly/annual financial trajectory (NPL/CAR/credit growth for banks; generation/PPA/hydrology/debt for hydro; capacity/demand for manufacturing; solvency/claims for insurance), recent AGM/right-share/debenture updates, management outlook, strengths, and concrete operational risks.
2. **All Future Projects & Expansion Pipeline**: Every upcoming or in-progress project, MW hydropower under construction/PPA/license, subsidiary pipeline, plant capacity addition, branch/digital rollout, or approved expansion capital plan with stage, capacity/scale, timeline, and investor impact.
3. **Respected Outlet News Coverage (Full In-App Articles)**: 3 to 5 recent, real news stories/updates about ${symbol} (or its direct sector catalyst if few individual articles exist) rewritten cleanly as full self-contained in-app articles with multi-paragraph reporting and bullet takeaways.

SYNCHRONIZED LIVE NEPSE DATA FOR ${symbol}:
- LTP: रू ${stock.ltp} (${stock.changePercent >= 0 ? '+' : ''}${stock.changePercent}%) | Market Cap: रू ${stock.marketCapCrores} Cr | 52W: रू ${stock.low52w} - ${stock.high52w}
- EPS: रू ${stock.eps} | P/E: ${stock.peRatio}x | Book Value: रू ${stock.bookValue} | Trailing Yield: ${stock.dividendYield}%
- Recent Filings: ${filingsSummary || 'Unavailable'}
- Recent Dividends: ${divSummary || 'None recorded'}

STRICT COMPLIANCE RULES:
- DO NOT include any URLs, hyperlinks, http/https strings, or .pdf links anywhere in any text field. Cite outlets ONLY by name (e.g. "ShareSansar", "Bizmandu", "Clickmandu", "Merolagani", "NepseAlpha", "The Kathmandu Post", "NEPSE Official").
- Return ONLY a single valid JSON object matching this exact structure (no markdown commentary outside JSON):
{
  "currentSituation": {
    "headline": "Concise 1-line assessment of current situation",
    "statusBadge": "2-4 word status label",
    "summaryParagraphs": ["Paragraph 1...", "Paragraph 2...", "Paragraph 3..."],
    "financialHighlights": [
      { "label": "Metric name", "value": "Exact figure", "note": "Context" }
    ],
    "keyStrengths": ["Strength 1", "Strength 2", "Strength 3"],
    "keyRisks": ["Risk 1", "Risk 2", "Risk 3"]
  },
  "futureProjects": [
    {
      "name": "Project / Pipeline Name",
      "category": "Hydro / Banking Expansion / Plant Capex / Subsidiary",
      "stage": "Under Construction | PPA / License Signed | Commissioning | Board Approved | Expansion Planned | Operational",
      "capacityOrScale": "e.g. 42.5 MW / NPR 1.5 Arba Capex / Subsidiary Rollout",
      "targetTimeline": "e.g. FY 2083/84 Q2 or Ongoing",
      "investmentNote": "Details on financing, PPA/regulatory status, or progress",
      "investorImpact": "Why this matters to shareholders"
    }
  ],
  "companyNews": [
    {
      "title": "Headline without URLs",
      "summary": "2-sentence deck",
      "outletName": "ShareSansar | Bizmandu | Merolagani | Clickmandu | NepseAlpha | The Kathmandu Post | MyRepublica | NEPSE Official",
      "category": "CORPORATE_EARNINGS | PROJECTS_CAPEX | DIVIDEND_AGM | IPO_RIGHTS | MARKET_POLICY | SECTOR_TREND",
      "sentiment": "BULLISH | BEARISH | NEUTRAL",
      "publishedAt": "YYYY-MM-DD or Month YYYY",
      "symbols": ["${symbol}"],
      "bodyParagraphs": ["Detailed paragraph 1...", "Detailed paragraph 2...", "Detailed paragraph 3..."],
      "takeaways": ["Key takeaway 1", "Key takeaway 2", "Key takeaway 3"]
    }
  ]
}`;

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        tools: [{ googleSearch: {} }]
      }
    });

    const parsed = parseJsonFromGeminiText(response.text || '');
    const groundedOutlets = extractGroundingOutlets(response);

    if (!parsed || typeof parsed !== 'object') {
      store.dossiers[symbol] = fallbackDossier;
      writeJsonFile(DOSSIER_CACHE_PATH, store);
      return fallbackDossier;
    }

    const rawSituation = parsed.currentSituation || {};
    const summaryParagraphs = Array.isArray(rawSituation.summaryParagraphs)
      ? rawSituation.summaryParagraphs
          .map((p: unknown) => scrubOutboundUrls(String(p || '')))
          .filter(Boolean)
          .slice(0, 6)
      : fallbackDossier.currentSituation.summaryParagraphs;

    const financialHighlights = Array.isArray(rawSituation.financialHighlights) && rawSituation.financialHighlights.length > 0
      ? rawSituation.financialHighlights.slice(0, 6).map((item: any) => ({
          label: scrubOutboundUrls(String(item?.label || 'Metric')),
          value: scrubOutboundUrls(String(item?.value || 'N/A')),
          note: scrubOutboundUrls(String(item?.note || ''))
        }))
      : fallbackDossier.currentSituation.financialHighlights;

    const futureProjects: CompanyFutureProject[] = Array.isArray(parsed.futureProjects) && parsed.futureProjects.length > 0
      ? parsed.futureProjects.slice(0, 12).map((p: any) => ({
          name: scrubOutboundUrls(String(p?.name || `${symbol} Pipeline Initiative`)),
          category: scrubOutboundUrls(String(p?.category || stock.sector)),
          stage: normalizeStage(String(p?.stage || 'Expansion Planned')),
          capacityOrScale: scrubOutboundUrls(String(p?.capacityOrScale || 'Strategic Expansion')),
          targetTimeline: scrubOutboundUrls(String(p?.targetTimeline || 'Ongoing')),
          investmentNote: scrubOutboundUrls(String(p?.investmentNote || 'Verified project pipeline details.')),
          investorImpact: scrubOutboundUrls(String(p?.investorImpact || 'Supports long-term operational scale.'))
        }))
      : fallbackDossier.futureProjects;

    const aiNews: EditorialNewsArticle[] = Array.isArray(parsed.companyNews)
      ? parsed.companyNews
          .slice(0, 8)
          .map((item: any, idx: number) =>
            sanitizeArticle(item, `ai_${symbol}_${idx}_${Date.now()}`, [symbol])
          )
      : [];

    // Merge grounded outlet articles with real NEPSE corporate disclosures
    const mergedNews = [...aiNews, ...fallbackDossier.companyNews].slice(0, 10);

    const allOutlets = Array.from(
      new Set([
        ...groundedOutlets,
        ...aiNews.map((n) => n.outletName),
        'NEPSE Official'
      ])
    ).slice(0, 12);

    const finalDossier: CompanyDossier = {
      symbol,
      companyName: stock.name || symbol,
      sector: stock.sector || 'NEPSE Listed',
      researchedAt: new Date().toISOString(),
      isWebGrounded: true,
      groundingOutlets: allOutlets,
      currentSituation: {
        headline: scrubOutboundUrls(
          String(rawSituation.headline || fallbackDossier.currentSituation.headline)
        ),
        statusBadge: scrubOutboundUrls(
          String(rawSituation.statusBadge || fallbackDossier.currentSituation.statusBadge)
        ),
        summaryParagraphs:
          summaryParagraphs.length > 0
            ? summaryParagraphs
            : fallbackDossier.currentSituation.summaryParagraphs,
        financialHighlights,
        keyStrengths: Array.isArray(rawSituation.keyStrengths) && rawSituation.keyStrengths.length > 0
          ? rawSituation.keyStrengths.map((s: unknown) => scrubOutboundUrls(String(s))).filter(Boolean).slice(0, 6)
          : fallbackDossier.currentSituation.keyStrengths,
        keyRisks: Array.isArray(rawSituation.keyRisks) && rawSituation.keyRisks.length > 0
          ? rawSituation.keyRisks.map((s: unknown) => scrubOutboundUrls(String(s))).filter(Boolean).slice(0, 6)
          : fallbackDossier.currentSituation.keyRisks
      },
      futureProjects,
      companyNews: mergedNews,
      agmBriefings: intel.agmBriefings,
      vettedVideos: intel.vettedVideos,
      podcasts: intel.podcasts,
      publications: intel.publications,
      keyPeople: intel.keyPeople
    };

    store.dossiers[symbol] = finalDossier;
    writeJsonFile(DOSSIER_CACHE_PATH, store);
    return finalDossier;
  } catch (err: any) {
    console.warn(`[CompanyResearch] Grounded dossier fallback for ${symbol}:`, err?.message || err);
    store.dossiers[symbol] = fallbackDossier;
    writeJsonFile(DOSSIER_CACHE_PATH, store);
    return fallbackDossier;
  }
}

interface ThemeDefinition {
  id: string;
  label: string;
  category: string;
  keywords: string[];
  filterQuery: string;
  categories?: NewsCategory[];
}

const NEPSE_MARKET_THEMES: ThemeDefinition[] = [
  {
    id: 'nrb_policy',
    label: 'NRB Policy & Liquidity',
    category: 'Policy & Macro',
    keywords: ['nrb', 'rastra bank', 'monetary', 'cd ratio', 'base rate', 'interest rate', 'liquidity', 'policy rate', 'working capital'],
    filterQuery: 'NRB',
    categories: ['MARKET_POLICY']
  },
  {
    id: 'agm_dividends',
    label: 'AGM & Bonus Dividends',
    category: 'Corporate Actions',
    keywords: ['agm', 'annual general', 'dividend', 'bonus share', 'cash dividend', 'book closure', 'distribution'],
    filterQuery: 'Dividend',
    categories: ['DIVIDEND_AGM']
  },
  {
    id: 'ipo_pipeline',
    label: 'IPO & Rights Pipeline',
    category: 'Primary Market',
    keywords: ['ipo', 'fpo', 'right share', 'primary issue', 'allotment', 'debenture', 'mutual fund'],
    filterQuery: 'IPO',
    categories: ['IPO_RIGHTS']
  },
  {
    id: 'hydro_energy',
    label: 'Hydropower & PPA Grid',
    category: 'Sector Focus',
    keywords: ['hydro', 'hydropower', 'mw', 'megawatt', 'ppa', 'nea', 'transmission', 'power', 'generation'],
    filterQuery: 'Hydro',
    categories: ['PROJECTS_CAPEX']
  },
  {
    id: 'banking_credit',
    label: 'Commercial Banking & NPL',
    category: 'Banking & BFIs',
    keywords: ['bank', 'banking', 'bfi', 'npl', 'car ', 'credit', 'deposit', 'microfinance', 'lending'],
    filterQuery: 'Bank'
  },
  {
    id: 'quarterly_earnings',
    label: 'Q-Results & EPS',
    category: 'Earnings',
    keywords: ['earnings', 'net profit', 'eps', 'quarter', 'q1', 'q2', 'q3', 'q4', 'balance sheet', 'book value'],
    filterQuery: 'Profit',
    categories: ['CORPORATE_EARNINGS']
  },
  {
    id: 'regulatory_filings',
    label: 'NEPSE & SEBON Notices',
    category: 'Regulatory',
    keywords: ['sebon', 'nepse', 'cdsc', 'meroshare', 'notice', 'circular', 'disclosure', 'listing', 'compliance'],
    filterQuery: 'NEPSE',
    categories: ['REGULATORY']
  },
  {
    id: 'industrial_insurance',
    label: 'Cement, Tourism & Insurance',
    category: 'Industrial & Insurance',
    keywords: ['cement', 'clinker', 'manufacturing', 'hotel', 'tourism', 'insurance', 'reinsurance', 'capex', 'plant'],
    filterQuery: 'Insurance'
  }
];

function buildTrendingTopicsFromFeed(params: {
  articles: EditorialNewsArticle[];
  agmBriefings: AgmVideoSummary[];
  vettedVideos: VettedVideoBriefing[];
  podcasts: PodcastAudioBrief[];
  publications: CorporatePublication[];
  snapshot: any;
  macro: any;
}): TrendingTopicItem[] {
  const stockBySym = new Map<string, any>();
  for (const s of params.snapshot?.stocks || []) {
    stockBySym.set(String(s.symbol || '').toUpperCase(), s);
  }

  type NormalizedEntry = {
    text: string;
    category?: NewsCategory;
    sentimentScore: number;
    symbols: string[];
    headline: string;
    weight: number;
  };

  const entries: NormalizedEntry[] = [];

  for (const a of params.articles) {
    entries.push({
      text: `${a.title} ${a.summary} ${a.outletName}`.toLowerCase(),
      category: a.category,
      sentimentScore: a.sentiment === 'BULLISH' ? 1 : a.sentiment === 'BEARISH' ? -1 : 0,
      symbols: a.symbols || [],
      headline: a.title,
      weight: a.sourceLabel ? 1.2 : 1.0
    });
  }
  for (const agm of params.agmBriefings) {
    entries.push({
      text: `${agm.title} ${agm.summaryText} agm dividend`.toLowerCase(),
      category: 'DIVIDEND_AGM',
      sentimentScore: 0.4,
      symbols: Array.from(new Set([agm.symbol, ...(agm.symbols || [])].filter((x) => x && x !== 'NEPSE'))),
      headline: agm.title,
      weight: 1.25
    });
  }
  for (const v of params.vettedVideos) {
    const netClaims = (v.claimChecks || []).reduce(
      (acc, c) => acc + (c.status === 'CORROBORATED' ? 1 : c.status === 'CONTRADICTED' ? -1 : 0),
      0
    );
    entries.push({
      text: `${v.title} ${v.vettingRationale} ${(v.summaryBullets || []).join(' ')}`.toLowerCase(),
      sentimentScore: netClaims > 0 ? 0.5 : netClaims < 0 ? -0.5 : 0,
      symbols: v.symbols || [],
      headline: v.title,
      weight: 1.3
    });
  }
  for (const p of params.podcasts) {
    entries.push({
      text: `${p.title} ${p.summaryText} ${(p.keyTopics || []).join(' ')}`.toLowerCase(),
      sentimentScore: 0.15,
      symbols: p.symbols || [],
      headline: p.title,
      weight: 1.15
    });
  }
  for (const pub of params.publications) {
    entries.push({
      text: `${pub.title} ${pub.summary} ${pub.kind}`.toLowerCase(),
      category: pub.kind === 'REGULATORY_CIRCULAR' ? 'MARKET_POLICY' : pub.kind === 'AGM_CALL' ? 'DIVIDEND_AGM' : 'REGULATORY',
      sentimentScore: 0.1,
      symbols: pub.symbols || [],
      headline: pub.title,
      weight: 1.1
    });
  }

  const topics: TrendingTopicItem[] = [];

  for (const theme of NEPSE_MARKET_THEMES) {
    let mentions = 0;
    let weightedScore = 0;
    let sentSum = 0;
    const symCounts = new Map<string, number>();
    let sampleHeadline = '';

    for (const entry of entries) {
      const catMatch = theme.categories && entry.category && theme.categories.includes(entry.category);
      const kwMatches = theme.keywords.reduce((cnt, kw) => (entry.text.includes(kw) ? cnt + 1 : cnt), 0);
      if (!catMatch && kwMatches === 0) continue;

      mentions += 1;
      weightedScore += entry.weight * (1 + Math.min(3, kwMatches) * 0.35 + (catMatch ? 0.45 : 0));
      sentSum += entry.sentimentScore;
      if (!sampleHeadline) sampleHeadline = entry.headline;
      for (const sym of entry.symbols) {
        if (!sym || sym === 'NEPSE' || !stockBySym.has(sym)) continue;
        symCounts.set(sym, (symCounts.get(sym) || 0) + 1);
      }
    }

    // Factor in macro IPO / disclosure backlog when direct feed hits are sparse
    if (theme.id === 'ipo_pipeline' && Array.isArray(params.macro?.upcomingIpos)) {
      const ipoBonus = Math.min(4, params.macro.upcomingIpos.length);
      mentions += ipoBonus;
      weightedScore += ipoBonus * 1.1;
    }

    if (mentions === 0) continue;

    const relatedSymbols = Array.from(symCounts.entries())
      .sort((a, b) => {
        if (b[1] !== a[1]) return b[1] - a[1];
        const tA = Number(stockBySym.get(a[0])?.turnover || 0);
        const tB = Number(stockBySym.get(b[0])?.turnover || 0);
        return tB - tA;
      })
      .map(([sym]) => sym)
      .slice(0, 5);

    // Blend media sentiment with average price move of related symbols
    let priceBias = 0;
    if (relatedSymbols.length > 0) {
      const avgChg =
        relatedSymbols.reduce((acc, s) => acc + Number(stockBySym.get(s)?.changePercent || 0), 0) /
        relatedSymbols.length;
      priceBias = avgChg >= 0.75 ? 0.5 : avgChg <= -0.75 ? -0.5 : 0;
    }
    const netSent = sentSum / Math.max(1, mentions) + priceBias * 0.45;
    const dominantSentiment: TrendingTopicItem['dominantSentiment'] =
      netSent >= 0.22 ? 'BULLISH' : netSent <= -0.22 ? 'BEARISH' : 'NEUTRAL';

    topics.push({
      id: `topic_${theme.id}`,
      label: theme.label,
      category: theme.category,
      mentionCount: mentions,
      momentumScore: Math.min(100, Math.round(weightedScore * 12)),
      dominantSentiment,
      relatedSymbols,
      sampleHeadline: sampleHeadline || `${theme.label} activity across NEPSE filings`,
      filterQuery: theme.filterQuery
    });
  }

  // Dynamic Turnover Leaders & Sector Pulse theme anchored to live snapshot leaders
  const topLeaders = [...(params.snapshot?.stocks || [])]
    .filter((s: any) => Number(s.turnover || 0) > 0)
    .sort((a: any, b: any) => Number(b.turnover || 0) - Number(a.turnover || 0))
    .slice(0, 5);

  if (topLeaders.length > 0) {
    const leaderSyms = topLeaders.map((s: any) => String(s.symbol).toUpperCase());
    const avgLeaderMove =
      topLeaders.reduce((acc: number, s: any) => acc + Number(s.changePercent || 0), 0) /
      topLeaders.length;
    topics.push({
      id: 'topic_turnover_leaders',
      label: 'High-Turnover Leaders',
      category: 'Market Breadth',
      mentionCount: Math.max(2, leaderSyms.length),
      momentumScore: Math.min(100, Math.round(52 + Math.abs(avgLeaderMove) * 14)),
      dominantSentiment: avgLeaderMove >= 0.4 ? 'BULLISH' : avgLeaderMove <= -0.4 ? 'BEARISH' : 'NEUTRAL',
      relatedSymbols: leaderSyms,
      sampleHeadline: `${leaderSyms[0]} leads session turnover at रू ${Number(topLeaders[0].ltp || 0).toFixed(1)}`,
      filterQuery: leaderSyms[0]
    });
  }

  topics.sort((a, b) => b.momentumScore - a.momentumScore || b.mentionCount - a.mentionCount);
  const maxMom = topics[0]?.momentumScore || 1;
  return topics.slice(0, 9).map((t) => ({
    ...t,
    momentumScore: Math.max(28, Math.min(100, Math.round((t.momentumScore / maxMom) * 96)))
  }));
}

async function buildDualSignalSentimentTrends(params: {
  articles: EditorialNewsArticle[];
  agmBriefings: AgmVideoSummary[];
  vettedVideos: VettedVideoBriefing[];
  podcasts: PodcastAudioBrief[];
  publications: CorporatePublication[];
  snapshot: any;
}): Promise<Record<string, TickerSentimentTrend>> {
  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

  // Collect all mentioned tickers + top 12 turnover leaders + 'NEPSE' benchmark
  const targetSymbols = new Set<string>(['NEPSE']);
  const addSyms = (arr?: string[]) => {
    for (const s of arr || []) {
      const clean = String(s || '').trim().toUpperCase();
      if (clean && clean.length >= 2) targetSymbols.add(clean);
    }
  };
  params.articles.forEach((a) => addSyms(a.symbols));
  params.agmBriefings.forEach((a) => {
    if (a.symbol) addSyms([a.symbol]);
    addSyms(a.symbols);
  });
  params.vettedVideos.forEach((v) => addSyms(v.symbols));
  params.podcasts.forEach((p) => addSyms(p.symbols));
  params.publications.forEach((p) => addSyms(p.symbols));

  [...(params.snapshot?.stocks || [])]
    .sort((a: any, b: any) => Number(b.turnover || 0) - Number(a.turnover || 0))
    .slice(0, 12)
    .forEach((s: any) => addSyms([s.symbol]));

  // Aggregate media sentiment pulse & mention count per ticker
  const mediaPulseMap = new Map<string, { scoreSum: number; weightSum: number; mentions: number }>();
  const recordMediaPulse = (syms: string[], rawBias: number, trustScore: number) => {
    const w = Math.max(0.35, Math.min(1.0, (trustScore || 75) / 100));
    const unique = Array.from(new Set(syms.map((s) => String(s || '').trim().toUpperCase()).filter(Boolean)));
    const targetList = unique.length > 0 ? unique : ['NEPSE'];
    for (const sym of targetList) {
      const cur = mediaPulseMap.get(sym) || { scoreSum: 0, weightSum: 0, mentions: 0 };
      cur.scoreSum += rawBias * w;
      cur.weightSum += w;
      cur.mentions += 1;
      mediaPulseMap.set(sym, cur);
    }
  };

  for (const a of params.articles) {
    const raw = a.sentiment === 'BULLISH' ? 68 : a.sentiment === 'BEARISH' ? -68 : 8;
    recordMediaPulse(a.symbols || [], raw, a.trustScore ?? 82);
  }
  for (const v of params.vettedVideos) {
    const net = (v.claimChecks || []).reduce(
      (acc, c) => acc + (c.status === 'CORROBORATED' ? 1 : c.status === 'CONTRADICTED' ? -1.4 : 0),
      0
    );
    const raw = net > 0 ? 48 : net < 0 ? -55 : v.verdict === 'NEEDS_CAUTION' ? -30 : 12;
    recordMediaPulse(v.symbols || [], raw, v.trustScore);
  }
  for (const p of params.podcasts) {
    const raw = p.verdict === 'VERIFIED' ? 28 : p.verdict === 'NEEDS_CAUTION' ? -24 : 10;
    recordMediaPulse(p.symbols || [], raw, p.trustScore);
  }
  for (const agm of params.agmBriefings) {
    recordMediaPulse(
      Array.from(new Set([agm.symbol, ...(agm.symbols || [])])),
      36,
      agm.trustScore ?? 90
    );
  }
  for (const pub of params.publications) {
    recordMediaPulse(pub.symbols || [], 14, pub.trustScore ?? 92);
  }

  const [histories, bench] = await Promise.all([
    nepseRealDataService.getAllRegimeHistories(18).catch(() => ({} as Record<string, Array<{ date: string; price: number; volume: number }>>)),
    nepseRealDataService.getNepseDailyBenchmark(22).catch(() => ({ series: [] as Array<{ date: string; close: number; changePercent?: number }> }))
  ]);

  const stockBySym = new Map<string, any>();
  for (const s of params.snapshot?.stocks || []) {
    stockBySym.set(String(s.symbol || '').toUpperCase(), s);
  }

  const out: Record<string, TickerSentimentTrend> = {};

  for (const sym of targetSymbols) {
    let bars: Array<{ date: string; price: number; volume: number }> = [];
    if (sym === 'NEPSE') {
      bars = (bench.series || []).slice(-14).map((b: any) => ({
        date: String(b.date || ''),
        price: Number(b.close || 0),
        volume: 100
      }));
    } else {
      const rawBars = histories[sym] || [];
      bars = rawBars.slice(-14);
      const liveStock = stockBySym.get(sym);
      if (liveStock && Number(liveStock.ltp || 0) > 0) {
        const snapDate = String(params.snapshot?.date || new Date().toISOString().slice(0, 10));
        if (bars.length === 0) {
          const prev = Number(liveStock.previousClose || liveStock.ltp);
          bars = [
            { date: 'Prev', price: prev, volume: Math.max(1, Number(liveStock.volume || 0)) },
            { date: snapDate, price: Number(liveStock.ltp), volume: Math.max(1, Number(liveStock.volume || 0)) }
          ];
        } else if (bars[bars.length - 1].date < snapDate) {
          bars = [
            ...bars,
            {
              date: snapDate,
              price: Number(liveStock.ltp),
              volume: Math.max(1, Number(liveStock.volume || 0))
            }
          ].slice(-14);
        }
      }
    }

    if (bars.length < 2) continue;

    const pulse = mediaPulseMap.get(sym);
    const currentMediaBias =
      pulse && pulse.weightSum > 0 ? clamp(pulse.scoreSum / pulse.weightSum, -100, 100) : 0;
    const nepsePulse = mediaPulseMap.get('NEPSE');
    const marketMacroMediaBias =
      nepsePulse && nepsePulse.weightSum > 0
        ? clamp(nepsePulse.scoreSum / nepsePulse.weightSum, -100, 100)
        : 0;
    const effectiveMediaAnchor =
      pulse && pulse.mentions > 0 ? currentMediaBias : marketMacroMediaBias * 0.5;

    const validVols = bars.map((b) => b.volume).filter((v) => v > 0).sort((a, b) => a - b);
    const medVol = validVols.length > 0 ? validVols[Math.floor(validVols.length / 2)] : 1;

    const points: TickerSentimentPoint[] = [];
    let emaDrift = 0;
    const tailSlice = bars.slice(-12);

    for (let i = 0; i < tailSlice.length; i++) {
      const curr = tailSlice[i];
      const prevPrice = i > 0 ? tailSlice[i - 1].price : curr.price;
      const ret1d = prevPrice > 0 && curr.price > 0 ? Math.log(curr.price / prevPrice) : 0;
      const winStart = tailSlice[Math.max(0, i - 3)].price;
      const ret3d = winStart > 0 && curr.price > 0 ? Math.log(curr.price / winStart) : 0;

      emaDrift = emaDrift * 0.55 + ret1d * 0.45;
      const rvol = medVol > 0 ? clamp(curr.volume / medVol, 0.5, 2.2) : 1.0;
      const volWeight = 0.8 + Math.min(0.45, Math.max(0, rvol - 0.85) * 0.35);

      const priceMomentum = clamp(
        Math.round((ret1d * 950 + ret3d * 480 + emaDrift * 620) * volWeight),
        -100,
        100
      );

      // Decay-weighted news/media sentiment anchored cleanly to current filings & editorial tone
      const stepsBack = tailSlice.length - 1 - i;
      const decay = Math.exp(-0.22 * stepsBack);
      const localPriceCarry = priceMomentum * (1 - decay) * 0.45;
      const mediaBias = clamp(
        Math.round(effectiveMediaAnchor * decay + localPriceCarry),
        -100,
        100
      );

      const compositeScore = clamp(
        Math.round(priceMomentum * 0.62 + mediaBias * 0.38),
        -100,
        100
      );

      points.push({
        dateLabel: curr.date,
        compositeScore,
        marketScore: priceMomentum,
        mediaScore: mediaBias
      });
    }

    const recentPoints = points.slice(-10);
    if (recentPoints.length === 0) continue;
    const latest = recentPoints[recentPoints.length - 1];
    const prevPt = recentPoints.length >= 2 ? recentPoints[recentPoints.length - 2] : latest;
    const deltaScore = latest.compositeScore - prevPt.compositeScore;
    const avgScore = Math.round(
      recentPoints.reduce((acc, pt) => acc + pt.compositeScore, 0) / recentPoints.length
    );
    const direction: TickerSentimentTrend['direction'] =
      deltaScore >= 4 ? 'RISING' : deltaScore <= -4 ? 'FALLING' : 'STEADY';

    out[sym] = {
      symbol: sym,
      latestScore: latest.compositeScore,
      avgScore,
      deltaScore,
      direction,
      points: recentPoints
    };
  }

  return out;
}

export async function getMarketNewsFeedServer(options?: {
  symbol?: string;
  forceRefresh?: boolean;
}): Promise<MarketNewsFeedPayload> {
  const forceRefresh = Boolean(options?.forceRefresh);
  const symbolFilter = options?.symbol?.trim().toUpperCase() || '';

  const [snapshot, macro] = await Promise.all([
    MarketSnapshotEngine.getCurrentSnapshot(),
    nepseRealDataService.getMacroAndRegulatory()
  ]);

  // 1. Always transform official live NEPSE/NRB/IPO feeds into zero-URL in-app readable articles
  const officialArticles: EditorialNewsArticle[] = [];

  (macro.disclosures || []).slice(0, 24).forEach((d, idx) => {
    const sym = d.symbol ? String(d.symbol).trim().toUpperCase() : '';
    const stock = sym ? snapshot.stocks.find((s) => s.symbol === sym) : null;
    officialArticles.push(
      sanitizeArticle(
        {
          id: `nepse_disc_${idx}_${d.id}`,
          title: d.title,
          summary:
            d.body ||
            `Official NEPSE corporate filing published for ${sym || 'listed issuer'} on ${d.publishedAt || 'recent session'}.`,
          outletName: 'NEPSE Official',
          category: d.category || 'REGULATORY',
          sentiment: 'NEUTRAL',
          publishedAt: d.publishedAt || macro.asOfDate || new Date().toISOString().slice(0, 10),
          symbols: sym ? [sym] : [],
          bodyParagraphs: [
            d.body ||
              `Official corporate disclosure recorded in the Nepal Stock Exchange registry under category "${d.category || 'Corporate Filing'}".`,
            stock
              ? `Live Market Standing: ${stock.name} (${stock.symbol}) last traded at रू ${stock.ltp.toFixed(1)} (${stock.changePercent >= 0 ? '+' : ''}${stock.changePercent.toFixed(2)}%) in the ${stock.sector} sector.`
              : `This filing forms part of the synchronized NEPSE corporate governance and issuer reporting ledger.`
          ],
          takeaways: [
            `Disclosure Source: ${d.source || 'NEPSE Corporate Registry'}`,
            `Filing Category: ${d.category || 'General Filing'}`,
            stock ? `Market Cap: रू ${stock.marketCapCrores.toFixed(1)} Cr · P/E ${stock.peRatio.toFixed(1)}x` : 'Exchange Verified Record'
          ]
        },
        `nepse_disc_${idx}`
      )
    );
  });

  (macro.exchangeNotices || []).slice(0, 10).forEach((n, idx) => {
    officialArticles.push(
      sanitizeArticle(
        {
          id: `nepse_notice_${idx}_${n.id}`,
          title: n.title,
          summary: n.body || 'Official exchange notice published by Nepal Stock Exchange.',
          outletName: 'NEPSE Official',
          category: 'REGULATORY',
          sentiment: 'NEUTRAL',
          publishedAt: n.publishedAt || macro.asOfDate || new Date().toISOString().slice(0, 10),
          symbols: n.symbol && n.symbol !== 'NEPSE' ? [n.symbol] : [],
          bodyParagraphs: [
            n.body || n.title,
            'Issued by the Nepal Stock Exchange operations and listing department for market participants and member brokers.'
          ],
          takeaways: ['Official Exchange Circular', `Publication Date: ${n.publishedAt || 'Synced'}`]
        },
        `nepse_notice_${idx}`
      )
    );
  });

  (macro.nrbDocuments || []).slice(0, 8).forEach((doc, idx) => {
    officialArticles.push(
      sanitizeArticle(
        {
          id: `nrb_doc_${idx}`,
          title: doc.title,
          summary: `${doc.category || 'Central Bank Directive'} issued by ${doc.department || 'Nepal Rastra Bank'} (${doc.date || 'Synced'}).`,
          outletName: 'Nepal Rastra Bank (NRB)',
          category: 'MARKET_POLICY',
          sentiment: 'NEUTRAL',
          publishedAt: doc.date || macro.asOfDate || new Date().toISOString().slice(0, 10),
          symbols: [],
          bodyParagraphs: [
            `Nepal Rastra Bank (${doc.department || 'Central Bank Policy Division'}) released "${doc.title}" under its ${doc.category || 'Monetary & Banking'} stream.`,
            'Central bank liquidity directives, CD-ratio rules, base-rate benchmarks, and working-capital circulars directly impact NEPSE commercial banks, development banks, finance companies, and overall market liquidity.'
          ],
          takeaways: [
            `Issuing Department: ${doc.department || 'Nepal Rastra Bank'}`,
            `Policy Category: ${doc.category || 'Regulatory Circular'}`,
            `Filing Format Reference: ${doc.fileType || 'Official Circular'}`
          ]
        },
        `nrb_doc_${idx}`
      )
    );
  });

  (macro.upcomingIpos || []).slice(0, 8).forEach((ipo: any, idx: number) => {
    const company = ipo.company || ipo.companyName || ipo.title || 'Primary Offering';
    const sym = ipo.symbol || ipo.ticker || '';
    officialArticles.push(
      sanitizeArticle(
        {
          id: `sebon_ipo_${idx}`,
          title: `${company}: Primary Issue / IPO Allocation Update`,
          summary:
            ipo.full_text ||
            `Primary offering of ${ipo.units || 'scheduled'} units (${ipo.date_range || ipo.openDate || 'Upcoming'}).`,
          outletName: 'SEBON / Primary Pipeline',
          category: 'IPO_RIGHTS',
          sentiment: 'BULLISH',
          publishedAt: ipo.announcement_date || ipo.openDate || new Date().toISOString().slice(0, 10),
          symbols: sym ? [sym] : [],
          bodyParagraphs: [
            ipo.full_text ||
              `${company} has scheduled a primary share issuance totaling ${ipo.units || 'filed'} units.`,
            `Allocation Window: ${ipo.date_range || 'As per issue schedule'}${ipo.reserved_for ? ` · Reserved Segment: ${ipo.reserved_for}` : ''}.`
          ],
          takeaways: [
            `Issue Size: ${ipo.units || 'Filed'} units`,
            `Target Category: ${ipo.reserved_for || 'General / Local'}`,
            `Schedule Window: ${ipo.date_range || 'Upcoming'}`
          ]
        },
        `sebon_ipo_${idx}`
      )
    );
  });

  // 2. Check cached web-grounded respected Nepali business outlet articles
  const newsCache = readJsonFile<NewsCacheStore>(NEWS_CACHE_PATH, {
    researchedAt: null,
    articles: []
  });
  let webArticles = newsCache.articles || [];
  const cacheAgeMs = newsCache.researchedAt
    ? Date.now() - new Date(newsCache.researchedAt).getTime()
    : Number.POSITIVE_INFINITY;

  const needsWebFetch =
    forceRefresh || webArticles.length === 0 || !Number.isFinite(cacheAgeMs) || cacheAgeMs > NEWS_TTL_MS;

  let isWebGrounded = webArticles.length > 0;

  let nonFinanceArticleRejected = 0;
  let financeArticleAccepted = 0;

  if (needsWebFetch) {
    const ai = getAiClient();
    if (ai) {
      try {
        const topMoversText = [...snapshot.stocks]
          .sort((a, b) => b.turnover - a.turnover)
          .slice(0, 10)
          .map((s) => `${s.symbol} (रू ${s.ltp}, ${s.changePercent >= 0 ? '+' : ''}${s.changePercent}%)`)
          .join(', ');

        const prompt = `You are the Autonomous Financial Discovery & Verification Editor for Nepse Stonk. Use Google Search grounding across the WHOLE INTERNET (Nepali business portals such as ShareSansar, Merolagani, NepseAlpha, Bizmandu, Clickmandu, Kathmandu Post, MyRepublica, Fiscal Nepal, plus global macro/South Asia finance coverage) to gather 8 to 12 high-signal, factual, current Nepal Stock Exchange (NEPSE), Nepal Rastra Bank (NRB), banking, hydropower, insurance, and listed-company finance stories.

CURRENT MARKET CONTEXT (${snapshot.date}):
- NEPSE Index: ${snapshot.marketSummary.nepseIndex.toFixed(2)} (${snapshot.marketSummary.nepseChangePercent >= 0 ? '+' : ''}${snapshot.marketSummary.nepseChangePercent.toFixed(2)}%)
- Session Turnover: रू ${snapshot.marketSummary.turnoverArba.toFixed(2)} Arba
- Active Leaders: ${topMoversText}

STRICT RULES:
1. Include ONLY finance, equity market, banking, hydropower, economic policy, or corporate filing stories (no entertainment, sports, or off-topic news).
2. Write complete, readable multi-paragraph in-app articles (at least 3 crisp paragraphs + 3 takeaways per article) so readers get full journalistic context without leaving the app.
3. NEVER include any URLs, hyperlinks, http/https strings, or .pdf links. Cite only the publication name in "outletName".
4. Tag all relevant NEPSE ticker symbols in "symbols" when applicable.
5. Return ONLY valid JSON matching:
{
  "articles": [
    {
      "title": "Headline",
      "summary": "2-sentence summary",
      "outletName": "ShareSansar",
      "category": "MARKET_POLICY | CORPORATE_EARNINGS | PROJECTS_CAPEX | DIVIDEND_AGM | IPO_RIGHTS | SECTOR_TREND",
      "sentiment": "BULLISH | BEARISH | NEUTRAL",
      "publishedAt": "YYYY-MM-DD",
      "symbols": ["NABIL"],
      "bodyParagraphs": ["Paragraph 1...", "Paragraph 2...", "Paragraph 3..."],
      "takeaways": ["Takeaway 1", "Takeaway 2", "Takeaway 3"]
    }
  ]
}`;

        const response = await withTimeout(
          ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: prompt,
            config: {
              tools: [{ googleSearch: {} }]
            }
          }),
          28_000,
          'Gemini market news feed refresh'
        );

        const parsed = parseJsonFromGeminiText(response.text || '');
        if (parsed && Array.isArray(parsed.articles) && parsed.articles.length > 0) {
          const validatedArticles: EditorialNewsArticle[] = [];
          parsed.articles.slice(0, 14).forEach((a: any, idx: number) => {
            const title = scrubOutboundUrls(String(a?.title || ''));
            const summary = scrubOutboundUrls(String(a?.summary || ''));
            const relevance = validateFinanceMediaRelevance(
              title,
              `${a?.outletName || ''} ${summary}`,
              snapshot.stocks,
              a?.symbols
            );
            if (!relevance.isFinanceRelated) {
              nonFinanceArticleRejected += 1;
              return;
            }
            financeArticleAccepted += 1;
            const enriched = {
              ...a,
              symbols: relevance.matchedSymbols.length > 0
                ? relevance.matchedSymbols
                : normalizeNepseTickerMatches(a?.symbols, `${title} ${summary}`, snapshot.stocks)
            };
            validatedArticles.push(sanitizeArticle(enriched, `web_news_${idx}_${Date.now()}`));
          });

          if (validatedArticles.length > 0) {
            webArticles = validatedArticles;
            writeJsonFile(NEWS_CACHE_PATH, {
              researchedAt: new Date().toISOString(),
              articles: webArticles
            });
            isWebGrounded = true;
          }
        }
      } catch (err: any) {
        console.warn('[MarketNews] Grounded refresh skipped:', err?.message || err);
      }
    }
  }

  // Pull any company-specific dossier articles already cached
  const dossierStore = readJsonFile<DossierCacheStore>(DOSSIER_CACHE_PATH, { dossiers: {} });
  const dossierArticles: EditorialNewsArticle[] = [];
  for (const dossier of Object.values(dossierStore.dossiers)) {
    if (symbolFilter && dossier.symbol !== symbolFilter) continue;
    for (const art of dossier.companyNews || []) {
      dossierArticles.push(art);
    }
  }

  // Combine, auto-tag any untagged NEPSE tickers, score trust, & deduplicate by normalized title
  const seenTitles = new Set<string>();
  const combined: EditorialNewsArticle[] = [];
  for (const rawItem of [...webArticles, ...dossierArticles, ...officialArticles]) {
    const item =
      rawItem.symbols && rawItem.symbols.length > 0 && rawItem.trustScore !== undefined
        ? rawItem
        : sanitizeArticle(
            {
              ...rawItem,
              symbols: normalizeNepseTickerMatches(
                rawItem.symbols,
                `${rawItem.title} ${rawItem.summary}`,
                snapshot.stocks
              )
            },
            rawItem.id,
            rawItem.symbols
          );
    const normTitle = item.title.toLowerCase().trim();
    if (!normTitle || seenTitles.has(normTitle)) continue;
    if (symbolFilter && !item.symbols.includes(symbolFilter)) continue;
    seenTitles.add(normTitle);
    combined.push(item);
  }

  const outlets = Array.from(new Set(combined.map((a) => a.outletName))).sort();

  const mediaFeed = await discoverMarketMediaFeed({
    symbol: symbolFilter || undefined,
    forceRefresh
  });

  const trendingTopics = buildTrendingTopicsFromFeed({
    articles: combined,
    agmBriefings: mediaFeed.agmBriefings,
    vettedVideos: mediaFeed.vettedVideos,
    podcasts: mediaFeed.podcasts || [],
    publications: mediaFeed.publications,
    snapshot,
    macro
  });

  const tickerSentimentTrends = await buildDualSignalSentimentTrends({
    articles: combined,
    agmBriefings: mediaFeed.agmBriefings,
    vettedVideos: mediaFeed.vettedVideos,
    podcasts: mediaFeed.podcasts || [],
    publications: mediaFeed.publications,
    snapshot
  });

  return {
    researchedAt: newsCache.researchedAt || mediaFeed.researchedAt || new Date().toISOString(),
    isWebGrounded: isWebGrounded || mediaFeed.isWebGrounded,
    outlets,
    articles: combined,
    agmBriefings: mediaFeed.agmBriefings,
    vettedVideos: mediaFeed.vettedVideos,
    podcasts: mediaFeed.podcasts || [],
    publications: mediaFeed.publications,
    trendingTopics,
    tickerSentimentTrends
  };
}

export async function runFullDiscoverySweepWithStats(): Promise<{
  payload: MarketNewsFeedPayload;
  stats: {
    financeItemsAccepted: number;
    nonFinanceRejected: number;
  };
}> {
  const payload = await getMarketNewsFeedServer({ forceRefresh: true });
  const mediaFeed = await discoverMarketMediaFeed({ forceRefresh: false });
  const totalAccepted =
    payload.articles.length +
    payload.agmBriefings.length +
    payload.vettedVideos.length +
    payload.podcasts.length +
    payload.publications.length;
  return {
    payload,
    stats: {
      financeItemsAccepted: totalAccepted,
      nonFinanceRejected: mediaFeed.discoveryStats?.nonFinanceRejected || 0
    }
  };
}
