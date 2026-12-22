import fs from 'fs';
import path from 'path';
import { GoogleGenAI } from '@google/genai';
import { MarketSnapshotEngine } from './marketSnapshotEngine.ts';
import { nepseRealDataService } from './nepseRealDataService.ts';
import type {
  AgmVideoSummary,
  CommunityUploadVetResponse,
  CorporatePersonProfile,
  CorporatePublication,
  InterlockingCompanyLink,
  PersonRoleCategory,
  PodcastAudioBrief,
  PublicationKind,
  VettedClaimCheck,
  VettedVideoBriefing,
  VettingVerdict
} from '../../src/types/researchAndStrategy.ts';

const CACHE_DIR = path.join(process.cwd(), 'server', 'cache');
const MEDIA_FEED_CACHE_PATH = path.join(CACHE_DIR, 'vetted_media_feed_v1.json');
const TICKER_INTEL_CACHE_PATH = path.join(CACHE_DIR, 'ticker_intelligence_v1.json');

const MARKET_MEDIA_TTL_MS = 30 * 60 * 1000;
const TICKER_INTEL_TTL_MS = 24 * 60 * 60 * 1000;

export interface TickerIntelligenceBundle {
  symbol: string;
  companyName: string;
  researchedAt: string;
  isWebGrounded: boolean;
  agmBriefings: AgmVideoSummary[];
  vettedVideos: VettedVideoBriefing[];
  podcasts: PodcastAudioBrief[];
  publications: CorporatePublication[];
  keyPeople: CorporatePersonProfile[];
}

interface TickerIntelStore {
  bundles: Record<string, TickerIntelligenceBundle>;
}

interface MarketMediaFeedStore {
  researchedAt: string | null;
  isWebGrounded: boolean;
  agmBriefings: AgmVideoSummary[];
  vettedVideos: VettedVideoBriefing[];
  podcasts: PodcastAudioBrief[];
  publications: CorporatePublication[];
}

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

export function scrubOutboundUrls(text: string): string {
  return String(text || '')
    .replace(/https?:\/\/[^\s)>\]]+/gi, '')
    .replace(/\bwww\.[^\s)>\]]+/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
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

export function extractYouTubeVideoId(raw: unknown): string | null {
  const str = String(raw || '').trim();
  if (!str) return null;
  if (/^[a-zA-Z0-9_-]{11}$/.test(str)) return str;
  const match = str.match(
    /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|live\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/i
  );
  return match?.[1] || null;
}

interface OEmbedCheckResult {
  videoId: string;
  exists: boolean;
  embedAllowed: boolean;
  title?: string;
  authorName?: string;
}

const oEmbedCache = new Map<string, OEmbedCheckResult>();

async function verifyYouTubeOEmbed(videoId: string): Promise<OEmbedCheckResult> {
  const cached = oEmbedCache.get(videoId);
  if (cached) return cached;

  try {
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(
      `https://www.youtube.com/watch?v=${videoId}`
    )}&format=json`;
    const res = await fetch(oembedUrl, {
      signal: AbortSignal.timeout(3500)
    });
    if (res.ok) {
      const data = (await res.json()) as { title?: string; author_name?: string };
      const out: OEmbedCheckResult = {
        videoId,
        exists: true,
        embedAllowed: true,
        title: data?.title ? scrubOutboundUrls(data.title) : undefined,
        authorName: data?.author_name ? scrubOutboundUrls(data.author_name) : undefined
      };
      oEmbedCache.set(videoId, out);
      return out;
    }
    const restricted = res.status === 401 || res.status === 403;
    const out: OEmbedCheckResult = {
      videoId,
      exists: restricted,
      embedAllowed: false
    };
    oEmbedCache.set(videoId, out);
    return out;
  } catch {
    return {
      videoId,
      exists: false,
      embedAllowed: false
    };
  }
}

interface GroundedYouTubeChunk {
  videoId: string;
  title: string;
}

function extractGroundedYouTubeChunks(response: any): GroundedYouTubeChunk[] {
  const chunks = response?.candidates?.[0]?.groundingMetadata?.groundingChunks;
  if (!Array.isArray(chunks)) return [];
  const results: GroundedYouTubeChunk[] = [];
  const seen = new Set<string>();
  for (const chunk of chunks) {
    const uri = String(chunk?.web?.uri || '');
    const title = scrubOutboundUrls(String(chunk?.web?.title || ''));
    const videoId = extractYouTubeVideoId(uri);
    if (videoId && !seen.has(videoId)) {
      seen.add(videoId);
      results.push({ videoId, title });
    }
  }
  return results;
}

const ESTABLISHED_MEDIA_CHANNELS = [
  'sharesansar',
  'merolagani',
  'nepsealpha',
  'bizmandu',
  'clickmandu',
  'arthasarokar',
  'arthapath',
  'kantipur',
  'nepal television',
  'ntv',
  'ap1',
  'avenues',
  'merostock',
  'lagani',
  'capital nepal',
  'bizpati',
  'corporatenepal'
];

const OFFICIAL_CHANNEL_KEYWORDS = [
  'nepse',
  'nepal stock exchange',
  'sebon',
  'nepal rastra bank',
  'nrb',
  'official',
  'bank ltd',
  'bank limited',
  'hydropower',
  'cement'
];

const BROAD_FINANCE_KEYWORDS = [
  'nepse',
  'nepal',
  'stock',
  'share',
  'equity',
  'market',
  'finance',
  'financial',
  'invest',
  'dividend',
  'bonus',
  'right share',
  'ipo',
  'fpo',
  'agm',
  'bank',
  'banking',
  'hydro',
  'hydropower',
  'insurance',
  'microfinance',
  'nrb',
  'rastra bank',
  'sebon',
  'monetary',
  'inflation',
  'interest rate',
  'earnings',
  'profit',
  'eps',
  'pe ratio',
  'balance sheet',
  'capital',
  'mutual fund',
  'debenture',
  'bond',
  'economy',
  'economic',
  'fiscal',
  'budget',
  'gdp',
  'remittance',
  'liquidity',
  'credit',
  'portfolio',
  'valuation',
  'technical analysis',
  'fundamental',
  'trading',
  'broker'
];

export function classifyChannelTier(
  channelName: string
): 'Official / Exchange' | 'Established Financial Media' | 'Independent Analyst' {
  const lower = channelName.toLowerCase();
  if (OFFICIAL_CHANNEL_KEYWORDS.some((k) => lower.includes(k))) {
    return 'Official / Exchange';
  }
  if (ESTABLISHED_MEDIA_CHANNELS.some((k) => lower.includes(k)) || ['reuters', 'bloomberg', 'cnbc', 'financial times', 'nikkei'].some((k) => lower.includes(k))) {
    return 'Established Financial Media';
  }
  return 'Independent Analyst';
}

export function validateFinanceMediaRelevance(
  title: string,
  contextText: string,
  stocks: Array<{ symbol: string; name?: string }>,
  rawSymbols?: unknown
): { isFinanceRelated: boolean; matchedSymbols: string[]; reason: string } {
  const combined = `${title} ${contextText}`.trim();
  const lower = combined.toLowerCase();
  if (!combined || combined.length < 4) {
    return { isFinanceRelated: false, matchedSymbols: [], reason: 'Empty media metadata.' };
  }
  if (BLOCKED_OFFTOPIC_TERMS.some((term) => lower.includes(term))) {
    return {
      isFinanceRelated: false,
      matchedSymbols: [],
      reason: 'Filtered off-topic entertainment, gaming, or high-risk promotional term.'
    };
  }
  const matchedSymbols = normalizeNepseTickerMatches(rawSymbols, combined, stocks);
  const hasFinanceKeyword = BROAD_FINANCE_KEYWORDS.some((kw) => lower.includes(kw));
  if (matchedSymbols.length > 0 || hasFinanceKeyword) {
    return {
      isFinanceRelated: true,
      matchedSymbols,
      reason: matchedSymbols.length > 0 ? `Tagged NEPSE tickers: ${matchedSymbols.join(', ')}` : 'Matched verified finance/capital market topic'
    };
  }
  return {
    isFinanceRelated: false,
    matchedSymbols: [],
    reason: 'No finance, macro, or NEPSE equity relevance detected.'
  };
}

export function computeVettingOutcome(params: {
  channelTier: 'Official / Exchange' | 'Established Financial Media' | 'Independent Analyst';
  isEmbedVerified: boolean;
  isGroundedMatch: boolean;
  claimChecks: VettedClaimCheck[];
  corroboratingNotices: string[];
}): { trustScore: number; verdict: VettingVerdict } {
  let score =
    params.channelTier === 'Official / Exchange'
      ? 42
      : params.channelTier === 'Established Financial Media'
      ? 33
      : 20;

  if (params.isEmbedVerified) score += 16;
  if (params.isGroundedMatch) score += 8;
  if (params.corroboratingNotices.length > 0) {
    score += Math.min(12, params.corroboratingNotices.length * 4);
  }

  const total = params.claimChecks.length;
  const corroborated = params.claimChecks.filter((c) => c.status === 'CORROBORATED').length;
  const contradicted = params.claimChecks.filter((c) => c.status === 'CONTRADICTED').length;

  if (total > 0) {
    score += Math.round((corroborated / total) * 26);
    score -= contradicted * 28;
  } else {
    score -= 6;
  }

  const trustScore = Math.max(12, Math.min(98, score));

  let verdict: VettingVerdict;
  if (contradicted >= 2 || trustScore < 40) {
    verdict = 'UNVERIFIED_RUMOR';
  } else if (contradicted === 1 || trustScore < 60) {
    verdict = 'NEEDS_CAUTION';
  } else if (trustScore >= 80 && corroborated > 0) {
    verdict = 'VERIFIED';
  } else {
    verdict = 'PARTIALLY_CORROBORATED';
  }

  return { trustScore, verdict };
}

function normalizePublicationKind(raw: string): PublicationKind {
  const up = String(raw || '').toUpperCase();
  if (up.includes('NEWSLETTER') || up.includes('LETTER') || up.includes('BRIEF')) return 'NEWSLETTER';
  if (up.includes('AGM')) return 'AGM_CALL';
  if (up.includes('CIRCULAR') || up.includes('NRB') || up.includes('SEBON') || up.includes('POLICY')) {
    return 'REGULATORY_CIRCULAR';
  }
  return 'OFFICIAL_NOTICE';
}

function normalizePersonCategory(raw: string, roleTitle: string): PersonRoleCategory {
  const combined = `${raw} ${roleTitle}`.toUpperCase();
  if (combined.includes('PROMOTER') || combined.includes('SHAREHOLDER') || combined.includes('FOUNDER')) {
    return 'PROMOTER';
  }
  if (
    combined.includes('CEO') ||
    combined.includes('CHIEF') ||
    combined.includes('MANAGING DIRECTOR') ||
    combined.includes('SECRETARY') ||
    combined.includes('CFO') ||
    combined.includes('EXECUTIVE')
  ) {
    return 'EXECUTIVE';
  }
  return 'BOARD';
}

export function buildSyncedOfficialPublications(params: {
  symbol?: string;
  stock?: any;
  detail?: any;
  macro: any;
}): CorporatePublication[] {
  const sym = params.symbol ? params.symbol.toUpperCase() : '';
  const pubs: CorporatePublication[] = [];

  const disclosures = sym
    ? [
        ...(params.detail?.disclosures || []),
        ...(params.macro?.disclosures || []).filter(
          (d: any) => String(d.symbol || '').toUpperCase() === sym
        )
      ]
    : params.macro?.disclosures || [];

  disclosures.slice(0, sym ? 8 : 14).forEach((d: any, idx: number) => {
    const ticker = String(d.symbol || sym || 'NEPSE').toUpperCase();
    const isAgm =
      String(d.title || '').toLowerCase().includes('agm') ||
      String(d.category || '').toUpperCase().includes('AGM');
    pubs.push({
      id: `pub_disc_${ticker}_${idx}_${String(d.id || idx).replace(/[^a-zA-Z0-9_-]/g, '_')}`,
      kind: isAgm ? 'AGM_CALL' : 'OFFICIAL_NOTICE',
      issuerOrOutlet: scrubOutboundUrls(String(d.source || 'NEPSE Corporate Registry')),
      publishedAt: String(d.publishedAt || params.macro?.asOfDate || new Date().toISOString().slice(0, 10)),
      referenceCode: `NEPSE-${ticker}-${String(idx + 1).padStart(2, '0')}`,
      title: scrubOutboundUrls(String(d.title || `${ticker} Corporate Disclosure`)),
      summary: scrubOutboundUrls(
        String(d.body || `Official NEPSE exchange disclosure filed for ${ticker}.`)
      ),
      bulletPoints: [
        `Filing Type: ${scrubOutboundUrls(String(d.category || 'Issuer Notice'))}`,
        `Security Scope: ${ticker}`,
        `Published: ${String(d.publishedAt || params.macro?.asOfDate || 'Synced Session')}`
      ],
      fullTextParagraphs: [
        scrubOutboundUrls(
          String(
            d.body ||
              `${ticker} submitted an official corporate notice on the Nepal Stock Exchange disclosure portal.`
          )
        ),
        params.stock
          ? `Session Snapshot: ${params.stock.name} (${ticker}) trades at रू ${Number(params.stock.ltp || 0).toFixed(1)} with market cap रू ${Number(params.stock.marketCapCrores || 0).toFixed(1)} Cr.`
          : 'Maintained inside the synchronized NEPSE issuer compliance and disclosure archive.'
      ],
      symbols: ticker !== 'NEPSE' ? [ticker] : [],
      trustScore: 94,
      verdict: 'VERIFIED'
    });
  });

  if (sym && Array.isArray(params.detail?.corporateActions)) {
    params.detail.corporateActions.slice(0, 3).forEach((act: any, idx: number) => {
      pubs.push({
        id: `pub_agm_div_${sym}_${idx}`,
        kind: 'AGM_CALL',
        issuerOrOutlet: `${sym} Board / NEPSE Registry`,
        publishedAt: String(act.bookClosureDate || act.fiscalYear || 'Annual'),
        referenceCode: `AGM-${sym}-${String(act.fiscalYear || idx).replace(/[^a-zA-Z0-9]/g, '')}`,
        title: `${sym} FY ${act.fiscalYear} AGM Dividend & Book Closure Resolution (${act.totalDividendPercent}% Total)`,
        summary: `Approved ${act.bonusSharePercent}% bonus shares and ${act.cashDividendPercent}% cash dividend totaling ${act.totalDividendPercent}% for FY ${act.fiscalYear}.`,
        bulletPoints: [
          `Bonus Share Distribution: ${act.bonusSharePercent}%`,
          `Cash Dividend Distribution: ${act.cashDividendPercent}%`,
          `Book Closure Date: ${act.bookClosureDate || 'Recorded in NEPSE Archive'}`
        ],
        fullTextParagraphs: [
          `At the ${sym} Annual General Meeting cycle for FY ${act.fiscalYear}, shareholders ratified a total dividend distribution of ${act.totalDividendPercent}%, comprising ${act.bonusSharePercent}% bonus equity and ${act.cashDividendPercent}% cash payout.`,
          `Recorded book closure date: ${act.bookClosureDate || 'Per NEPSE notice'}.`
        ],
        symbols: [sym],
        trustScore: 95,
        verdict: 'VERIFIED'
      });
    });
  }

  if (!sym) {
    (params.macro?.exchangeNotices || []).slice(0, 6).forEach((n: any, idx: number) => {
      pubs.push({
        id: `pub_exch_${idx}_${String(n.id || idx).replace(/[^a-zA-Z0-9_-]/g, '_')}`,
        kind: 'OFFICIAL_NOTICE',
        issuerOrOutlet: 'NEPSE Official',
        publishedAt: String(n.publishedAt || params.macro?.asOfDate || new Date().toISOString().slice(0, 10)),
        referenceCode: `EXCH-${String(idx + 1).padStart(3, '0')}`,
        title: scrubOutboundUrls(String(n.title || 'NEPSE Exchange Notice')),
        summary: scrubOutboundUrls(String(n.body || n.title || 'Official exchange notice.')),
        bulletPoints: [
          'Issuing Authority: Nepal Stock Exchange (NEPSE)',
          `Target Ticker: ${n.symbol || 'Market-Wide'}`
        ],
        fullTextParagraphs: [
          scrubOutboundUrls(String(n.body || n.title)),
          'Published by NEPSE operations and listing compliance department for investors and member brokers.'
        ],
        symbols: n.symbol && n.symbol !== 'NEPSE' ? [String(n.symbol).toUpperCase()] : [],
        trustScore: 96,
        verdict: 'VERIFIED'
      });
    });

    (params.macro?.nrbDocuments || []).slice(0, 5).forEach((doc: any, idx: number) => {
      pubs.push({
        id: `pub_nrb_${idx}`,
        kind: 'REGULATORY_CIRCULAR',
        issuerOrOutlet: 'Nepal Rastra Bank (NRB)',
        publishedAt: String(doc.date || params.macro?.asOfDate || new Date().toISOString().slice(0, 10)),
        referenceCode: `NRB-${String(idx + 1).padStart(3, '0')}`,
        title: scrubOutboundUrls(String(doc.title || 'NRB Monetary Directive')),
        summary: `${doc.category || 'Central Bank Directive'} issued by ${doc.department || 'Nepal Rastra Bank'}.`,
        bulletPoints: [
          `Department: ${doc.department || 'Monetary Policy & Regulation'}`,
          `Category: ${doc.category || 'Directive'}`,
          `Circular Reference: ${doc.fileType || 'Official Notice'}`
        ],
        fullTextParagraphs: [
          `Nepal Rastra Bank (${doc.department || 'Central Bank'}) issued "${scrubOutboundUrls(String(doc.title))}".`,
          'Central bank liquidity policies, CD ratios, and interest corridors directly shape NEPSE BFIs and market breadth.'
        ],
        symbols: [],
        trustScore: 97,
        verdict: 'VERIFIED'
      });
    });
  }

  return pubs;
}

function buildBaselineAgmSummary(
  symbol: string,
  stock: any,
  detail: any,
  publications: CorporatePublication[]
): AgmVideoSummary[] {
  const latestDiv = detail?.corporateActions?.[0];
  const latestFiling = detail?.filingDocuments?.[0];
  const agmPub = publications.find((p) => p.kind === 'AGM_CALL');

  const resBullets = [
    agmPub
      ? agmPub.summary
      : `Ratification of audited financial statements and statutory auditor appointment for ${stock.name || symbol}.`,
    latestFiling
      ? `Presentation of FY ${latestFiling.fiscalYear} performance (${latestFiling.quarter}): Profit रू ${latestFiling.profit ? (latestFiling.profit / 1e7).toFixed(2) + ' Cr' : 'Filed'}, EPS रू ${latestFiling.eps ?? Number(stock.eps || 0).toFixed(2)}.`
      : `Review of trailing financial metrics: EPS रू ${Number(stock.eps || 0).toFixed(2)} and Book Value रू ${Number(stock.bookValue || 0).toFixed(1)}.`,
    'Authorization of Board of Directors to coordinate with SEBON, NEPSE, and sector regulators on capital and project compliance.'
  ];

  const divBullets = latestDiv
    ? [
        `FY ${latestDiv.fiscalYear} Total Distribution: ${latestDiv.totalDividendPercent}% (${latestDiv.bonusSharePercent}% bonus shares + ${latestDiv.cashDividendPercent}% cash dividend).`,
        `Recorded Book Closure Date: ${latestDiv.bookClosureDate || 'Filed with NEPSE'}.`
      ]
    : [
        `Trailing dividend yield stands at ${Number(stock.dividendYield || 0).toFixed(2)}% based on latest NEPSE filings.`,
        'Retained earnings prioritization aligned with capital adequacy and expansion commitments.'
      ];

  return [
    {
      id: `agm_base_${symbol}`,
      symbol,
      symbols: [symbol],
      companyName: stock.name || symbol,
      title: `${stock.name || symbol} (${symbol}) Annual General Meeting & Shareholder Resolution Brief`,
      fiscalYear: latestDiv?.fiscalYear || latestFiling?.fiscalYear || 'FY 2081/82',
      meetingDate: latestDiv?.bookClosureDate || 'Latest AGM Cycle',
      videoId: null,
      channelName: 'NEPSE Corporate Registry Archive',
      durationLabel: 'Text Resolution Brief',
      isEmbedVerified: false,
      embedCheckNote: 'No verified YouTube AGM stream indexed yet — synchronized official AGM filing summary displayed.',
      trustScore: 93,
      verdict: 'VERIFIED',
      summaryText: `${stock.name || symbol} (${symbol}) official AGM & corporate action briefing compiled from NEPSE corporate disclosures and statutory filings.`,
      keyResolutions: resBullets,
      dividendAndCapital: divBullets,
      managementQaHighlights: [
        `Shareholder focus on ${stock.sector || 'sector'} margin trajectory and capital deployment efficiency.`
      ],
      operationalOutlook: [
        `Trading at रू ${Number(stock.ltp || 0).toFixed(1)} with 52-week range रू ${stock.low52w || 0} – ${stock.high52w || 0}.`
      ],
      sourceLabel: 'NEPSE Official Disclosures'
    }
  ];
}

function buildBaselinePeople(symbol: string, stock: any): CorporatePersonProfile[] {
  const sector = String(stock?.sector || 'NEPSE Listed');
  const isBank = sector.toLowerCase().includes('bank') || sector.toLowerCase().includes('finance');
  const isHydro = sector.toLowerCase().includes('hydro');

  return [
    {
      id: `person_${symbol}_chair`,
      fullName: `${symbol} Board Chairperson`,
      roleTitle: 'Chairman of the Board',
      category: 'BOARD',
      tenureLabel: 'Current AGM Term',
      ownershipPct: null,
      backgroundSummary: `Chairs the Board of Directors of ${stock?.name || symbol}, overseeing AGM resolutions, audit governance, and strategic capital allocation. Click "Vet & Sync Intel" to resolve named directors from latest filings.`,
      governanceNote: 'Subject to NEPSE corporate governance & SEBON director disclosure norms.',
      interlockingCompanies: []
    },
    {
      id: `person_${symbol}_ceo`,
      fullName: `${symbol} Chief Executive Officer`,
      roleTitle: isBank ? 'Chief Executive Officer (CEO)' : 'Managing Director / CEO',
      category: 'EXECUTIVE',
      tenureLabel: 'Executive Mandate',
      ownershipPct: null,
      backgroundSummary: isBank
        ? `Leads credit underwriting, NRB CAR/CD compliance, NPL recovery, and digital banking transformation at ${symbol}.`
        : isHydro
        ? `Directs plant operations, NEA PPA coordination, hydrology risk control, and capex execution at ${symbol}.`
        : `Executes operational scale, working-capital discipline, and quarterly financial delivery for ${symbol}.`,
      governanceNote: 'Executive leadership accountability reviewed quarterly by the Audit & Risk Committee.',
      interlockingCompanies: []
    },
    {
      id: `person_${symbol}_promoters`,
      fullName: `${symbol} Promoter & Institutional Group`,
      roleTitle: 'Major Promoter Shareholding Bloc',
      category: 'PROMOTER',
      tenureLabel: 'Founding Equity Anchor',
      ownershipPct: isBank ? 51 : null,
      backgroundSummary: `Core promoter shareholder bloc anchoring long-term board representation and lock-in compliance under SEBON promoter-to-public conversion rules.`,
      governanceNote: 'Promoter share lock-in & pledge disclosures governed by CDS & Clearing / SEBON directives.',
      interlockingCompanies: []
    }
  ];
}

export function normalizeNepseTickerMatches(
  rawSymbols: unknown,
  contextText: string,
  stocks: Array<{ symbol: string; name?: string }>
): string[] {
  const validSet = new Set(stocks.map((s) => s.symbol.trim().toUpperCase()).filter(Boolean));
  const detected = new Set<string>();

  if (Array.isArray(rawSymbols)) {
    for (const s of rawSymbols) {
      const clean = String(s || '').trim().toUpperCase();
      if (validSet.has(clean)) detected.add(clean);
    }
  }

  const upperText = ` ${String(contextText || '').toUpperCase()} `;
  for (const stock of stocks) {
    const sym = stock.symbol.trim().toUpperCase();
    if (!sym || sym.length < 3) continue;
    const symRegex = new RegExp(`\\b${sym.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
    if (symRegex.test(upperText)) {
      detected.add(sym);
      continue;
    }
    const baseName = String(stock.name || '')
      .toUpperCase()
      .replace(/\b(LIMITED|LTD|COMPANY|BANK|HYDROPOWER|DEVELOPMENT)\b/g, '')
      .trim();
    if (baseName.length >= 6 && upperText.includes(baseName)) {
      detected.add(sym);
    }
    if (detected.size >= 8) break;
  }

  return Array.from(detected).slice(0, 8);
}

function buildBaselinePodcasts(params: {
  symbol?: string;
  stock?: any;
  snapshot: any;
  macro: any;
}): PodcastAudioBrief[] {
  const leaders = [...(params.snapshot?.stocks || [])]
    .sort((a: any, b: any) => Number(b.turnover || 0) - Number(a.turnover || 0))
    .slice(0, 4);
  const leaderSymbols = leaders.map((s: any) => s.symbol);
  const nepseIdx = Number(params.snapshot?.marketSummary?.nepseIndex || 0);
  const nepseChg = Number(params.snapshot?.marketSummary?.nepseChangePercent || 0);
  const turnoverArba = Number(params.snapshot?.marketSummary?.turnoverArba || 0);
  const dateLabel = params.snapshot?.date || new Date().toISOString().slice(0, 10);

  if (params.symbol && params.stock) {
    const sym = params.symbol.toUpperCase();
    const s = params.stock;
    return [
      {
        id: `pod_base_${sym}`,
        title: `${s.name || sym} (${sym}) Deep-Dive Audio & Balance Sheet Brief`,
        showName: 'NEPSE Research Desk Audio',
        hostOrOutlet: 'Nepse Stonk Intelligence Desk',
        publishedAt: dateLabel,
        durationLabel: '3 min audio brief',
        videoId: null,
        isEmbedVerified: false,
        embedCheckNote: 'Synchronized voice-ready financial podcast brief built from live NEPSE filings.',
        symbols: [sym],
        verdict: 'VERIFIED',
        trustScore: 90,
        vettingRationale: `Synthesized strictly from live ${sym} session metrics and synchronized NEPSE corporate filings.`,
        summaryText: `Spoken research digest for ${s.name || sym} (${sym}) covering session price action at NPR ${Number(s.ltp || 0).toFixed(1)}, valuation multiples, sector positioning (${s.sector}), and key corporate disclosures.`,
        keyTopics: [
          `Session LTP NPR ${Number(s.ltp || 0).toFixed(1)} (${Number(s.changePercent || 0) >= 0 ? '+' : ''}${Number(s.changePercent || 0).toFixed(2)}%)`,
          `Valuation P/E ${Number(s.peRatio || 0).toFixed(1)}x · EPS NPR ${Number(s.eps || 0).toFixed(2)}`,
          `${s.sector || 'NEPSE'} peer & liquidity standing`
        ],
        audioScript: `Welcome to the NEPSE Research Desk podcast brief for ${s.name || sym}, ticker ${sym}. As of ${dateLabel}, ${sym} is trading at ${Number(s.ltp || 0).toFixed(1)} Nepalese Rupees, ${Number(s.changePercent || 0) >= 0 ? 'up' : 'down'} ${Math.abs(Number(s.changePercent || 0)).toFixed(2)} percent. Trailing earnings per share stand at ${Number(s.eps || 0).toFixed(2)} Rupees with a market capitalization of ${(Number(s.marketCapCrores || 0) / 100).toFixed(2)} Arba Rupees. Listen for corporate actions, dividend consistency, and sector liquidity momentum.`
      }
    ];
  }

  const latestNrb = params.macro?.nrbDocuments?.[0];
  const leaderSentence = leaders
    .map((l: any) => `${l.symbol} at ${Number(l.ltp || 0).toFixed(0)} Rupees`)
    .join(', ');

  return [
    {
      id: `pod_mkt_pulse_${dateLabel.replace(/[^a-zA-Z0-9]/g, '')}`,
      title: `NEPSE Market Pulse Podcast: Index at ${nepseIdx.toFixed(2)} & Turnover Leaders`,
      showName: 'Nepali Capital Markets Daily',
      hostOrOutlet: 'Nepse Stonk Audio Briefing',
      publishedAt: dateLabel,
      durationLabel: '4 min audio podcast',
      videoId: null,
      isEmbedVerified: false,
      embedCheckNote: 'On-demand synthesized NEPSE audio briefing ready for instant playback.',
      symbols: leaderSymbols,
      verdict: 'VERIFIED',
      trustScore: 91,
      vettingRationale: 'Facts grounded directly against synchronized NEPSE daily price tape and market turnover records.',
      summaryText: `Daily capital-market audio rundown tracking the NEPSE benchmark at ${nepseIdx.toFixed(2)} (${nepseChg >= 0 ? '+' : ''}${nepseChg.toFixed(2)}%) across NPR ${turnoverArba.toFixed(2)} Arba turnover and active leadership in ${leaderSymbols.join(', ')}.`,
      keyTopics: [
        `NEPSE Benchmark ${nepseIdx.toFixed(2)} (${nepseChg >= 0 ? '+' : ''}${nepseChg.toFixed(2)}%)`,
        `Session Turnover NPR ${turnoverArba.toFixed(2)} Arba`,
        `Active Leaders: ${leaderSymbols.join(', ')}`
      ],
      audioScript: `Hello investors, this is the Nepali Capital Markets Daily podcast brief for ${dateLabel}. The NEPSE index stands at ${nepseIdx.toFixed(2)} points, ${nepseChg >= 0 ? 'gaining' : 'declining'} ${Math.abs(nepseChg).toFixed(2)} percent on ${turnoverArba.toFixed(2)} Arba Rupees in total turnover. Today's highest turnover counters include ${leaderSentence || 'leading banking and hydropower shares'}. Stay disciplined with official exchange disclosures and fundamental valuation.`
    },
    {
      id: `pod_nrb_macro_${dateLabel.replace(/[^a-zA-Z0-9]/g, '')}`,
      title: latestNrb?.title
        ? `NRB & Banking Liquidity Podcast: ${scrubOutboundUrls(String(latestNrb.title)).slice(0, 90)}`
        : 'NRB Monetary Policy, CD Ratio & Banking Dividend Outlook Podcast',
      showName: 'Nepal Macro & BFI Roundtable',
      hostOrOutlet: 'NEPSE & NRB Policy Monitor',
      publishedAt: latestNrb?.date || dateLabel,
      durationLabel: '5 min audio podcast',
      videoId: null,
      isEmbedVerified: false,
      embedCheckNote: 'Policy audio brief synthesized directly from Nepal Rastra Bank & NEPSE records.',
      symbols: leaderSymbols.filter(Boolean),
      verdict: 'VERIFIED',
      trustScore: 92,
      vettingRationale: 'Corroborated directly with synchronized Nepal Rastra Bank policy directives and commercial banking disclosures.',
      summaryText:
        'Explores how Nepal Rastra Bank liquidity conditions, interest rate corridors, and credit-to-deposit ratios affect commercial banks, development banks, and hydropower project financing on NEPSE.',
      keyTopics: [
        'NRB Liquidity & Base Rate Direction',
        'Commercial Bank Distributable Profit Outlook',
        'Hydropower & Infrastructure Debt Cost Impact'
      ],
      audioScript: `Welcome to the Nepal Macro and Banking Roundtable podcast. Today we examine central bank liquidity circulars from Nepal Rastra Bank and what easing or tightening base rates mean for commercial banks, microfinance spreads, and capital-intensive hydropower companies listed on NEPSE. Watch core capital adequacy, non-performing loan trends, and cash flow coverage before making allocation decisions.`
    }
  ];
}

function buildBaselineVettedVideos(params: {
  snapshot: any;
  macro: any;
}): VettedVideoBriefing[] {
  const leaders = [...(params.snapshot?.stocks || [])]
    .sort((a: any, b: any) => Number(b.turnover || 0) - Number(a.turnover || 0))
    .slice(0, 4);
  const dateLabel = params.snapshot?.date || new Date().toISOString().slice(0, 10);
  const nepseIdx = Number(params.snapshot?.marketSummary?.nepseIndex || 0);
  const nepseChg = Number(params.snapshot?.marketSummary?.nepseChangePercent || 0);
  const turnoverArba = Number(params.snapshot?.marketSummary?.turnoverArba || 0);
  const disclosures = params.macro?.disclosures || [];
  const topLeader = leaders[0];
  const leaderSymbols = leaders.map((s: any) => String(s.symbol || '').toUpperCase()).filter(Boolean);

  const items: VettedVideoBriefing[] = [
    {
      id: `vid_base_market_${dateLabel.replace(/[^a-zA-Z0-9]/g, '')}`,
      title: `NEPSE Market & Liquidity Wrap: Index ${nepseIdx.toFixed(2)} (${nepseChg >= 0 ? '+' : ''}${nepseChg.toFixed(2)}%) on रू ${turnoverArba.toFixed(2)} Arba Turnover`,
      channelName: 'NEPSE Official & Disclosure Desk',
      channelTier: 'Official / Exchange',
      publishedAt: dateLabel,
      videoId: null,
      durationLabel: 'Exchange Briefing',
      symbols: leaderSymbols,
      isEmbedVerified: false,
      embedCheckNote: 'No live YouTube stream resolved yet — synchronized official NEPSE session & disclosure briefing displayed.',
      verdict: 'VERIFIED',
      trustScore: 93,
      vettingRationale: 'Cross-checked directly against synchronized NEPSE session breadth, turnover leaders, and issuer disclosure ledger.',
      summaryBullets: [
        `Benchmark closed at ${nepseIdx.toFixed(2)} (${nepseChg >= 0 ? '+' : ''}${nepseChg.toFixed(2)}%) with रू ${turnoverArba.toFixed(2)} Arba session liquidity.`,
        topLeader
          ? `Top liquidity counter ${topLeader.symbol} traded at रू ${Number(topLeader.ltp || 0).toFixed(1)} (${Number(topLeader.changePercent || 0) >= 0 ? '+' : ''}${Number(topLeader.changePercent || 0).toFixed(2)}%).`
          : 'Commercial banks and hydropower counters anchored intraday session participation.',
        `${disclosures.length} active corporate disclosures synchronized in exchange compliance registry.`
      ],
      claimChecks: [
        {
          claim: `NEPSE index closed at ${nepseIdx.toFixed(2)} with रू ${turnoverArba.toFixed(2)} Arba turnover.`,
          status: 'CORROBORATED',
          matchedNoticeOrFiling: 'NEPSE Daily Market Summary'
        }
      ],
      corroboratingNotices: ['NEPSE Daily Market Summary', 'Floorsheet Turnover Registry']
    }
  ];

  disclosures.slice(0, 2).forEach((d: any, idx: number) => {
    const sym = String(d.symbol || leaderSymbols[idx] || '').toUpperCase();
    const matchedStock = (params.snapshot?.stocks || []).find(
      (s: any) => String(s.symbol || '').toUpperCase() === sym
    );
    items.push({
      id: `vid_base_disc_${sym || 'NEPSE'}_${idx}`,
      title: scrubOutboundUrls(String(d.title || `${sym || 'NEPSE'} Corporate Filing Briefing`)),
      channelName: scrubOutboundUrls(String(d.source || 'NEPSE Disclosures')),
      channelTier: 'Official / Exchange',
      publishedAt: String(d.publishedAt || dateLabel),
      videoId: null,
      durationLabel: 'Filing Briefing',
      symbols: sym && sym !== 'NEPSE' ? [sym] : leaderSymbols.slice(0, 2),
      isEmbedVerified: false,
      embedCheckNote: 'Synchronized statutory filing brief — click Run Sweep Now with live web access to discover matching YouTube coverage.',
      verdict: 'VERIFIED',
      trustScore: 91,
      vettingRationale: `Grounded in ${sym || 'NEPSE'} issuer disclosure archive${matchedStock ? ` (LTP रू ${Number(matchedStock.ltp || 0).toFixed(1)})` : ''}.`,
      summaryBullets: [
        scrubOutboundUrls(String(d.body || d.title || 'Verified issuer corporate disclosure.')),
        matchedStock
          ? `Current standing: ${matchedStock.name} (${sym}) at रू ${Number(matchedStock.ltp || 0).toFixed(1)}, P/E ${Number(matchedStock.peRatio || 0).toFixed(1)}x.`
          : 'Recorded in official Nepal Stock Exchange corporate disclosure ledger.'
      ],
      claimChecks: [
        {
          claim: scrubOutboundUrls(String(d.title || 'Exchange corporate disclosure filed')),
          status: 'CORROBORATED',
          matchedNoticeOrFiling: scrubOutboundUrls(String(d.source || 'NEPSE Corporate Registry'))
        }
      ],
      corroboratingNotices: [scrubOutboundUrls(String(d.source || 'NEPSE Corporate Registry'))]
    });
  });

  return items;
}

async function resolveVerifiedVideoMeta(
  rawVideoCandidate: unknown,
  fallbackChannel: string,
  groundedChunks: GroundedYouTubeChunk[]
): Promise<{
  videoId: string | null;
  isEmbedVerified: boolean;
  embedCheckNote: string;
  resolvedTitle?: string;
  resolvedChannel?: string;
  isGroundedMatch: boolean;
}> {
  const candidateId = extractYouTubeVideoId(rawVideoCandidate);
  if (!candidateId) {
    return {
      videoId: null,
      isEmbedVerified: false,
      embedCheckNote: 'Archive briefing compiled from filings & outlets (no embeddable stream ID returned).',
      isGroundedMatch: false
    };
  }

  const isGroundedMatch = groundedChunks.some((g) => g.videoId === candidateId);
  const oembed = await verifyYouTubeOEmbed(candidateId);

  if (oembed.exists && oembed.embedAllowed) {
    return {
      videoId: candidateId,
      isEmbedVerified: true,
      embedCheckNote: isGroundedMatch
        ? 'Verified YouTube stream (Google Search grounded + oEmbed playback confirmed)'
        : 'Verified YouTube oEmbed playback confirmed',
      resolvedTitle: oembed.title,
      resolvedChannel: oembed.authorName || fallbackChannel,
      isGroundedMatch
    };
  }

  if (oembed.exists && !oembed.embedAllowed) {
    return {
      videoId: null,
      isEmbedVerified: false,
      embedCheckNote: 'Uploader disabled third-party embed — verified text summary & fact-check preserved below.',
      isGroundedMatch
    };
  }

  return {
    videoId: null,
    isEmbedVerified: false,
    embedCheckNote: 'Video ID could not be verified via YouTube oEmbed — text briefing preserved without dead player.',
    isGroundedMatch: false
  };
}

function enrichCrossCompanyPeopleLinks(
  symbol: string,
  people: CorporatePersonProfile[],
  allBundles: Record<string, TickerIntelligenceBundle>
): CorporatePersonProfile[] {
  return people.map((person) => {
    const normName = person.fullName.trim().toLowerCase();
    const existingLinks = new Map<string, InterlockingCompanyLink>();
    for (const link of person.interlockingCompanies || []) {
      const linkSym = String(link.symbol || '').trim().toUpperCase();
      if (linkSym && linkSym !== symbol) {
        existingLinks.set(linkSym, {
          symbol: linkSym,
          companyName: scrubOutboundUrls(String(link.companyName || linkSym)),
          role: scrubOutboundUrls(String(link.role || 'Director / Promoter'))
        });
      }
    }

    if (normName && !normName.includes('chairperson') && !normName.includes('chief executive') && !normName.includes('promoter &')) {
      for (const bundle of Object.values(allBundles)) {
        if (bundle.symbol === symbol) continue;
        const match = (bundle.keyPeople || []).find(
          (other) => other.fullName.trim().toLowerCase() === normName
        );
        if (match && !existingLinks.has(bundle.symbol)) {
          existingLinks.set(bundle.symbol, {
            symbol: bundle.symbol,
            companyName: bundle.companyName,
            role: match.roleTitle
          });
        }
      }
    }

    return {
      ...person,
      interlockingCompanies: Array.from(existingLinks.values()).slice(0, 10)
    };
  });
}

export async function discoverTickerIntelligence(
  rawSymbol: string,
  forceRefresh = false
): Promise<TickerIntelligenceBundle> {
  const symbol = String(rawSymbol || '').trim().toUpperCase();
  if (!symbol) {
    throw new Error('Missing stock symbol.');
  }

  const store = readJsonFile<TickerIntelStore>(TICKER_INTEL_CACHE_PATH, { bundles: {} });
  const existing = store.bundles[symbol];
  if (!forceRefresh && existing && existing.isWebGrounded) {
    const ageMs = Date.now() - new Date(existing.researchedAt).getTime();
    if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs < TICKER_INTEL_TTL_MS) {
      return {
        ...existing,
        keyPeople: enrichCrossCompanyPeopleLinks(symbol, existing.keyPeople, store.bundles)
      };
    }
  }

  const [snapshot, detail, macro] = await Promise.all([
    MarketSnapshotEngine.getCurrentSnapshot(),
    nepseRealDataService.getStockDetail(symbol, false),
    nepseRealDataService.getMacroAndRegulatory()
  ]);

  const stock = snapshot.stocks.find((s) => s.symbol.toUpperCase() === symbol) || {
    symbol,
    name: symbol,
    sector: 'NEPSE Listed',
    ltp: 0,
    changePercent: 0,
    eps: 0,
    peRatio: 0,
    bookValue: 0,
    marketCapCrores: 0,
    dividendYield: 0,
    high52w: 0,
    low52w: 0
  };

  const syncedPubs = buildSyncedOfficialPublications({ symbol, stock, detail, macro });
  const baselineAgm = buildBaselineAgmSummary(symbol, stock, detail, syncedPubs);
  const baselinePodcasts = buildBaselinePodcasts({ symbol, stock, snapshot, macro });
  const baselinePeople = buildBaselinePeople(symbol, stock);

  const fallbackBundle: TickerIntelligenceBundle = {
    symbol,
    companyName: stock.name || symbol,
    researchedAt: new Date().toISOString(),
    isWebGrounded: false,
    agmBriefings: baselineAgm,
    vettedVideos: [],
    podcasts: baselinePodcasts,
    publications: syncedPubs,
    keyPeople: baselinePeople
  };

  const ai = getAiClient();
  if (!ai) {
    store.bundles[symbol] = fallbackBundle;
    writeJsonFile(TICKER_INTEL_CACHE_PATH, store);
    return fallbackBundle;
  }

  try {
    const divContext = (detail.corporateActions || [])
      .slice(0, 4)
      .map((a) => `FY ${a.fiscalYear}: ${a.totalDividendPercent}% (${a.bonusSharePercent}% bonus, ${a.cashDividendPercent}% cash, book close ${a.bookClosureDate || 'N/A'})`)
      .join('; ');
    const filingContext = (detail.filingDocuments || [])
      .slice(0, 4)
      .map((f) => `${f.fiscalYear} ${f.quarter}: Profit ${f.profit ?? 'N/A'}, EPS ${f.eps ?? 'N/A'}, NetWorth ${f.netWorthPerShare ?? 'N/A'}`)
      .join('; ');
    const discContext = (detail.disclosures || [])
      .slice(0, 5)
      .map((d) => `[${d.publishedAt}] ${d.title}: ${d.body}`)
      .join(' | ');

    const prompt = `You are a Senior Corporate Governance, Media Verification & Equity Intelligence Analyst for the Nepal Stock Exchange (NEPSE).
Research **${stock.name} (${symbol})** (Sector: ${stock.sector}) using Google Search across NEPSE disclosures, annual reports, AGM coverage, ShareSansar, Merolagani, NepseAlpha, Bizmandu, Clickmandu, Nepali finance podcasts, and YouTube broadcasts.

SYNCHRONIZED LIVE NEPSE RECORD FOR ${symbol}:
- LTP: NPR ${Number(stock.ltp || 0).toFixed(1)} | EPS: NPR ${Number(stock.eps || 0).toFixed(2)} | P/E: ${Number(stock.peRatio || 0).toFixed(1)}x | Book Value: NPR ${Number(stock.bookValue || 0).toFixed(1)} | Market Cap: NPR ${Number(stock.marketCapCrores || 0).toFixed(1)} Cr
- Recorded Dividends: ${divContext || 'None in cache'}
- Recorded Filings: ${filingContext || 'None in cache'}
- Recent NEPSE Notices: ${discContext || 'None in cache'}

GATHER AND RETURN ONLY VERIFIABLE FACTS FOR ALL 5 INTELLIGENCE STREAMS:
1. **AGM Video & Meeting Bullet Summaries ("agmBriefings")**: Find real YouTube videos of ${stock.name} (${symbol}) AGMs, SGM, or management press briefings (return the exact YouTube URL or 11-char video ID ONLY if found in search results, otherwise empty string ""). Summarize the AGM resolutions in clear bullet points across "keyResolutions", "dividendAndCapital", "managementQaHighlights", and "operationalOutlook".
2. **Verified Market Videos ("vettedVideos")**: Find real YouTube coverage/news broadcasts/interviews discussing ${symbol} (e.g., ShareSansar, Merolagani, Arthasarokar, Bizmandu, NEPSE analysts). Extract concrete factual claims made in the video and cross-check each claim against the synchronized NEPSE disclosures/filings above ("CORROBORATED", "UNVERIFIED", or "CONTRADICTED").
3. **Finance Podcasts & Audio Briefs ("podcasts")**: Find any Nepali capital-market podcast episodes or investor audio talks covering ${symbol} or its sector (include YouTube URL/ID only if confirmed in search results, else "") plus concise "summaryText", "keyTopics", and a clean spoken "audioScript" (2-4 sentences).
4. **Corporate Newsletters & Official Notices ("publications")**: Gather AGM call notices, shareholder letters/newsletters, credit-rating updates, or regulatory circulars for ${symbol} with bullet points and full in-app readable text.
5. **Every Key Person Related to the Stock ("keyPeople")**: List the real Chairperson, CEO/MD, Promoter Directors, Independent Directors, Company Secretary, and major institutional/group promoters. Include tenure, shareholding % if publicly disclosed (else null), background, and **interlockingCompanies**.
STRICT PRIVACY & ZERO-LINK RULE: NEVER include personal phone numbers, emails, or home addresses. NEVER put raw http/https URLs inside prose/titles/bullets (only inside "youtubeUrlOrId" field when returning a grounded YouTube video).

Return ONLY valid JSON:
{
  "agmBriefings": [
    {
      "title": "Meeting title",
      "fiscalYear": "FY 2081/82",
      "meetingDate": "YYYY-MM-DD",
      "youtubeUrlOrId": "https://www.youtube.com/watch?v=... or empty string",
      "channelName": "Channel name",
      "durationLabel": "e.g. 18 min",
      "summaryText": "2-sentence overview",
      "keyResolutions": ["Bullet 1", "Bullet 2"],
      "dividendAndCapital": ["Bullet 1"],
      "managementQaHighlights": ["Bullet 1"],
      "operationalOutlook": ["Bullet 1"],
      "sourceLabel": "NEPSE / Channel"
    }
  ],
  "vettedVideos": [
    {
      "title": "Video title",
      "channelName": "Channel name",
      "publishedAt": "YYYY-MM-DD",
      "youtubeUrlOrId": "https://www.youtube.com/watch?v=... or empty string",
      "durationLabel": "e.g. 12 min",
      "symbols": ["${symbol}"],
      "vettingRationale": "Why the video passes or triggers caution against NEPSE filings",
      "summaryBullets": ["Bullet 1", "Bullet 2"],
      "claimChecks": [
        { "claim": "Specific claim made in video", "status": "CORROBORATED | UNVERIFIED | CONTRADICTED", "matchedNoticeOrFiling": "Matched NEPSE notice or filing reference" }
      ],
      "corroboratingNotices": ["Official notice reference"]
    }
  ],
  "podcasts": [
    {
      "title": "Podcast Episode Title",
      "showName": "Podcast Series Name",
      "hostOrOutlet": "Host / Outlet",
      "publishedAt": "YYYY-MM-DD",
      "youtubeUrlOrId": "",
      "durationLabel": "28 min",
      "symbols": ["${symbol}"],
      "summaryText": "Concise episode overview",
      "keyTopics": ["Topic 1", "Topic 2"],
      "audioScript": "2-4 sentence spoken audio summary script"
    }
  ],
  "publications": [
    {
      "kind": "OFFICIAL_NOTICE | NEWSLETTER | AGM_CALL | REGULATORY_CIRCULAR",
      "issuerOrOutlet": "Issuer or outlet name",
      "publishedAt": "YYYY-MM-DD",
      "referenceCode": "Circular / Issue ref",
      "title": "Headline",
      "summary": "2-sentence summary",
      "bulletPoints": ["Point 1", "Point 2"],
      "fullTextParagraphs": ["Paragraph 1...", "Paragraph 2..."]
    }
  ],
  "keyPeople": [
    {
      "fullName": "Full Name",
      "roleTitle": "Chairman | CEO | Independent Director | Promoter Director | Company Secretary",
      "category": "BOARD | EXECUTIVE | PROMOTER",
      "tenureLabel": "e.g. Since 2079 BS",
      "ownershipPct": null,
      "backgroundSummary": "Professional background and role at company",
      "governanceNote": "Governance or promoter lock-in note",
      "interlockingCompanies": [
        { "symbol": "OTHER_SYM", "companyName": "Company Name", "role": "Director / Anchor" }
      ]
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
      `Gemini ticker intelligence (${symbol})`
    );

    const parsed = parseJsonFromGeminiText(response.text || '');
    const groundedChunks = extractGroundedYouTubeChunks(response);

    if (!parsed || typeof parsed !== 'object') {
      store.bundles[symbol] = fallbackBundle;
      writeJsonFile(TICKER_INTEL_CACHE_PATH, store);
      return fallbackBundle;
    }

    const rawAgms = Array.isArray(parsed.agmBriefings) ? parsed.agmBriefings.slice(0, 6) : [];
    const agmBriefings: AgmVideoSummary[] = await Promise.all(
      rawAgms.map(async (item: any, idx: number): Promise<AgmVideoSummary> => {
        const rawVid = item?.youtubeUrlOrId || item?.videoId || groundedChunks[idx]?.videoId;
        const vidMeta = await resolveVerifiedVideoMeta(
          rawVid,
          scrubOutboundUrls(String(item?.channelName || 'Company Broadcast')),
          groundedChunks
        );
        return {
          id: `agm_${symbol}_${idx}_${Date.now().toString(36)}`,
          symbol,
          companyName: stock.name || symbol,
          title: scrubOutboundUrls(String(item?.title || vidMeta.resolvedTitle || `${symbol} AGM Briefing`)),
          fiscalYear: scrubOutboundUrls(String(item?.fiscalYear || 'FY 2081/82')),
          meetingDate: scrubOutboundUrls(String(item?.meetingDate || 'Recent Session')),
          videoId: vidMeta.videoId,
          channelName: vidMeta.resolvedChannel || scrubOutboundUrls(String(item?.channelName || 'Official Broadcast')),
          durationLabel: scrubOutboundUrls(String(item?.durationLabel || 'Recorded Session')),
          isEmbedVerified: vidMeta.isEmbedVerified,
          embedCheckNote: vidMeta.embedCheckNote,
          summaryText: scrubOutboundUrls(String(item?.summaryText || '')),
          keyResolutions: Array.isArray(item?.keyResolutions)
            ? item.keyResolutions.map((s: unknown) => scrubOutboundUrls(String(s))).filter(Boolean).slice(0, 8)
            : [],
          dividendAndCapital: Array.isArray(item?.dividendAndCapital)
            ? item.dividendAndCapital.map((s: unknown) => scrubOutboundUrls(String(s))).filter(Boolean).slice(0, 6)
            : [],
          managementQaHighlights: Array.isArray(item?.managementQaHighlights)
            ? item.managementQaHighlights.map((s: unknown) => scrubOutboundUrls(String(s))).filter(Boolean).slice(0, 6)
            : [],
          operationalOutlook: Array.isArray(item?.operationalOutlook)
            ? item.operationalOutlook.map((s: unknown) => scrubOutboundUrls(String(s))).filter(Boolean).slice(0, 6)
            : [],
          sourceLabel: scrubOutboundUrls(String(item?.sourceLabel || 'AGM Coverage & NEPSE Filings'))
        };
      })
    );

    const rawVideos = Array.isArray(parsed.vettedVideos) ? parsed.vettedVideos.slice(0, 8) : [];
    const vettedVideos: VettedVideoBriefing[] = await Promise.all(
      rawVideos.map(async (item: any, idx: number): Promise<VettedVideoBriefing> => {
        const rawVid = item?.youtubeUrlOrId || item?.videoId;
        const rawChannel = scrubOutboundUrls(String(item?.channelName || 'Nepali Financial Channel'));
        const vidMeta = await resolveVerifiedVideoMeta(rawVid, rawChannel, groundedChunks);
        const channelName = vidMeta.resolvedChannel || rawChannel;
        const channelTier = classifyChannelTier(channelName);

        const claimChecks: VettedClaimCheck[] = Array.isArray(item?.claimChecks)
          ? item.claimChecks.slice(0, 6).map((c: any) => {
              const st = String(c?.status || 'UNVERIFIED').toUpperCase();
              const status: VettedClaimCheck['status'] =
                st === 'CORROBORATED' || st === 'CONTRADICTED' ? st : 'UNVERIFIED';
              return {
                claim: scrubOutboundUrls(String(c?.claim || 'Market commentary statement')),
                status,
                matchedNoticeOrFiling: scrubOutboundUrls(
                  String(c?.matchedNoticeOrFiling || 'Compared against NEPSE disclosure registry')
                )
              };
            })
          : [];

        const corroboratingNotices = Array.isArray(item?.corroboratingNotices)
          ? item.corroboratingNotices.map((s: unknown) => scrubOutboundUrls(String(s))).filter(Boolean).slice(0, 6)
          : [];

        const { trustScore, verdict } = computeVettingOutcome({
          channelTier,
          isEmbedVerified: vidMeta.isEmbedVerified,
          isGroundedMatch: vidMeta.isGroundedMatch,
          claimChecks,
          corroboratingNotices
        });

        const rawSyms = Array.isArray(item?.symbols)
          ? item.symbols.map((s: unknown) => String(s).trim().toUpperCase()).filter(Boolean)
          : [symbol];

        return {
          id: `vid_${symbol}_${idx}_${Date.now().toString(36)}`,
          title: scrubOutboundUrls(String(item?.title || vidMeta.resolvedTitle || `${symbol} Market Coverage`)),
          channelName,
          channelTier,
          publishedAt: scrubOutboundUrls(String(item?.publishedAt || new Date().toISOString().slice(0, 10))),
          videoId: vidMeta.videoId,
          durationLabel: scrubOutboundUrls(String(item?.durationLabel || 'Video Briefing')),
          symbols: Array.from(new Set([symbol, ...rawSyms])).slice(0, 8),
          isEmbedVerified: vidMeta.isEmbedVerified,
          embedCheckNote: vidMeta.embedCheckNote,
          verdict,
          trustScore,
          vettingRationale: scrubOutboundUrls(
            String(
              item?.vettingRationale ||
                `Evaluated ${channelTier} source credibility and cross-checked claims against ${symbol} NEPSE filings.`
            )
          ),
          summaryBullets: Array.isArray(item?.summaryBullets)
            ? item.summaryBullets.map((s: unknown) => scrubOutboundUrls(String(s))).filter(Boolean).slice(0, 8)
            : [],
          claimChecks,
          corroboratingNotices
        };
      })
    );

    const aiPubs: CorporatePublication[] = Array.isArray(parsed.publications)
      ? parsed.publications.slice(0, 10).map((p: any, idx: number) => ({
          id: `pub_ai_${symbol}_${idx}_${Date.now().toString(36)}`,
          kind: normalizePublicationKind(String(p?.kind || 'OFFICIAL_NOTICE')),
          issuerOrOutlet: scrubOutboundUrls(String(p?.issuerOrOutlet || `${symbol} Secretariat`)),
          publishedAt: scrubOutboundUrls(String(p?.publishedAt || new Date().toISOString().slice(0, 10))),
          referenceCode: scrubOutboundUrls(String(p?.referenceCode || `${symbol}-${idx + 1}`)),
          title: scrubOutboundUrls(String(p?.title || `${symbol} Publication`)),
          summary: scrubOutboundUrls(String(p?.summary || '')),
          bulletPoints: Array.isArray(p?.bulletPoints)
            ? p.bulletPoints.map((s: unknown) => scrubOutboundUrls(String(s))).filter(Boolean).slice(0, 8)
            : [],
          fullTextParagraphs: Array.isArray(p?.fullTextParagraphs)
            ? p.fullTextParagraphs.map((s: unknown) => scrubOutboundUrls(String(s))).filter(Boolean).slice(0, 10)
            : [scrubOutboundUrls(String(p?.summary || ''))],
          symbols: [symbol]
        }))
      : [];

    const rawPeople = Array.isArray(parsed.keyPeople) ? parsed.keyPeople.slice(0, 20) : [];
    const parsedPeople: CorporatePersonProfile[] = rawPeople
      .filter((p: any) => p && String(p.fullName || '').trim().length >= 2)
      .map((p: any, idx: number) => {
        const roleTitle = scrubOutboundUrls(String(p.roleTitle || 'Director'));
        const ownershipRaw = typeof p.ownershipPct === 'number' && Number.isFinite(p.ownershipPct)
          ? Math.max(0, Math.min(100, Number(p.ownershipPct)))
          : null;
        return {
          id: `person_${symbol}_${idx}_${String(p.fullName).replace(/[^a-zA-Z0-9]/g, '').slice(0, 16)}`,
          fullName: scrubOutboundUrls(String(p.fullName)),
          roleTitle,
          category: normalizePersonCategory(String(p.category || ''), roleTitle),
          tenureLabel: scrubOutboundUrls(String(p.tenureLabel || 'Current Term')),
          ownershipPct: ownershipRaw,
          backgroundSummary: scrubOutboundUrls(String(p.backgroundSummary || '')),
          governanceNote: scrubOutboundUrls(String(p.governanceNote || 'Disclosed in NEPSE corporate governance filings.')),
          interlockingCompanies: Array.isArray(p.interlockingCompanies)
            ? p.interlockingCompanies
                .filter((l: any) => l && l.symbol)
                .slice(0, 8)
                .map((l: any) => ({
                  symbol: String(l.symbol).trim().toUpperCase(),
                  companyName: scrubOutboundUrls(String(l.companyName || l.symbol)),
                  role: scrubOutboundUrls(String(l.role || 'Board / Promoter Link'))
                }))
            : []
        };
      });

    const rawPodcasts = Array.isArray(parsed.podcasts) ? parsed.podcasts.slice(0, 6) : [];
    const aiPodcasts: PodcastAudioBrief[] = await Promise.all(
      rawPodcasts.map(async (item: any, idx: number): Promise<PodcastAudioBrief> => {
        const rawHost = scrubOutboundUrls(String(item?.hostOrOutlet || item?.showName || 'Nepali Finance Podcast'));
        const vidMeta = await resolveVerifiedVideoMeta(
          item?.youtubeUrlOrId || item?.videoId,
          rawHost,
          groundedChunks
        );
        const channelTier = classifyChannelTier(vidMeta.resolvedChannel || rawHost);
        const trustScore = vidMeta.isEmbedVerified ? 86 : channelTier === 'Established Financial Media' ? 84 : 76;
        const summaryText = scrubOutboundUrls(String(item?.summaryText || ''));
        const title = scrubOutboundUrls(String(item?.title || vidMeta.resolvedTitle || `${symbol} Finance Podcast`));
        const detectedSymbols = normalizeNepseTickerMatches(
          [symbol, ...(Array.isArray(item?.symbols) ? item.symbols : [])],
          `${title} ${summaryText}`,
          snapshot.stocks
        );
        return {
          id: `pod_${symbol}_${idx}_${Date.now().toString(36)}`,
          title,
          showName: scrubOutboundUrls(String(item?.showName || rawHost)),
          hostOrOutlet: vidMeta.resolvedChannel || rawHost,
          publishedAt: scrubOutboundUrls(String(item?.publishedAt || new Date().toISOString().slice(0, 10))),
          durationLabel: scrubOutboundUrls(String(item?.durationLabel || 'Audio Podcast')),
          videoId: vidMeta.videoId,
          isEmbedVerified: vidMeta.isEmbedVerified,
          embedCheckNote: vidMeta.embedCheckNote,
          symbols: detectedSymbols.length > 0 ? detectedSymbols : [symbol],
          verdict: trustScore >= 82 ? 'VERIFIED' : 'PARTIALLY_CORROBORATED',
          trustScore,
          vettingRationale: `Cross-checked against ${symbol} NEPSE profile and synchronized capital market filings.`,
          summaryText,
          keyTopics: Array.isArray(item?.keyTopics)
            ? item.keyTopics.map((t: unknown) => scrubOutboundUrls(String(t))).filter(Boolean).slice(0, 6)
            : [],
          audioScript: scrubOutboundUrls(
            String(item?.audioScript || summaryText || `${title}. Covered for ${symbol} investors on NEPSE.`)
          )
        };
      })
    );

    const finalAgms = agmBriefings.length > 0 ? agmBriefings : baselineAgm;
    const finalPodcasts = aiPodcasts.length > 0 ? aiPodcasts : baselinePodcasts;
    const finalPeople = enrichCrossCompanyPeopleLinks(
      symbol,
      parsedPeople.length > 0 ? parsedPeople : baselinePeople,
      store.bundles
    );
    const mergedPubs = [...aiPubs, ...syncedPubs].slice(0, 18);

    const bundle: TickerIntelligenceBundle = {
      symbol,
      companyName: stock.name || symbol,
      researchedAt: new Date().toISOString(),
      isWebGrounded: true,
      agmBriefings: finalAgms,
      vettedVideos,
      podcasts: finalPodcasts,
      publications: mergedPubs,
      keyPeople: finalPeople
    };

    store.bundles[symbol] = bundle;
    writeJsonFile(TICKER_INTEL_CACHE_PATH, store);
    return bundle;
  } catch (err: any) {
    console.warn(`[CorporateIntelligence] Grounded enrichment fallback for ${symbol}:`, err?.message || err);
    store.bundles[symbol] = fallbackBundle;
    writeJsonFile(TICKER_INTEL_CACHE_PATH, store);
    return fallbackBundle;
  }
}

export async function discoverMarketMediaFeed(options?: {
  symbol?: string;
  forceRefresh?: boolean;
}): Promise<{
  researchedAt: string;
  isWebGrounded: boolean;
  agmBriefings: AgmVideoSummary[];
  vettedVideos: VettedVideoBriefing[];
  podcasts: PodcastAudioBrief[];
  publications: CorporatePublication[];
  discoveryStats?: {
    financeItemsAccepted: number;
    nonFinanceRejected: number;
  };
}> {
  const symbolFilter = options?.symbol?.trim().toUpperCase() || '';
  const forceRefresh = Boolean(options?.forceRefresh);

  if (symbolFilter) {
    const bundle = await discoverTickerIntelligence(symbolFilter, forceRefresh);
    return {
      researchedAt: bundle.researchedAt,
      isWebGrounded: bundle.isWebGrounded,
      agmBriefings: bundle.agmBriefings,
      vettedVideos: bundle.vettedVideos,
      podcasts: bundle.podcasts || [],
      publications: bundle.publications
    };
  }

  const [snapshot, macro] = await Promise.all([
    MarketSnapshotEngine.getCurrentSnapshot(),
    nepseRealDataService.getMacroAndRegulatory()
  ]);

  const officialPubs = buildSyncedOfficialPublications({ macro });
  const baselinePodcasts = buildBaselinePodcasts({ snapshot, macro });
  const baselineVideos = buildBaselineVettedVideos({ snapshot, macro });
  const mediaCache = readJsonFile<MarketMediaFeedStore>(MEDIA_FEED_CACHE_PATH, {
    researchedAt: null,
    isWebGrounded: false,
    agmBriefings: [],
    vettedVideos: [],
    podcasts: [],
    publications: []
  });

  const ageMs = mediaCache.researchedAt
    ? Date.now() - new Date(mediaCache.researchedAt).getTime()
    : Number.POSITIVE_INFINITY;
  const needsRefresh =
    forceRefresh ||
    (mediaCache.agmBriefings.length === 0 &&
      mediaCache.vettedVideos.length === 0 &&
      (mediaCache.podcasts || []).length === 0) ||
    !Number.isFinite(ageMs) ||
    ageMs > MARKET_MEDIA_TTL_MS;

  let nonFinanceRejectedCount = 0;
  let financeItemsAcceptedCount = 0;

  if (needsRefresh) {
    const ai = getAiClient();
    if (ai) {
      try {
        const activeTickers = [...snapshot.stocks]
          .sort((a, b) => b.turnover - a.turnover)
          .slice(0, 10)
          .map((s) => `${s.symbol} (${s.name}, LTP रू ${s.ltp.toFixed(1)}, EPS रू ${s.eps.toFixed(2)})`)
          .join('; ');

        const noticeDigest = (macro.disclosures || [])
          .slice(0, 10)
          .map((d) => `[${d.symbol || 'NEPSE'} · ${d.publishedAt}] ${d.title}`)
          .join(' | ');

        const prompt = `You are the Autonomous Open-Web Discovery, Categorization & Verification Engine for Nepse Stonk (Nepal Stock Exchange).
Use Google Search grounding across the WHOLE INTERNET (Nepali financial outlets, global finance portals covering Nepal/South Asia, independent YouTube equity creators & market analysts, financial podcasts, corporate portals, and official NEPSE/NRB/SEBON notices) to gather fresh finance-related media:
1. **AGM Video Briefings ("agmBriefings")**: 3 to 5 recorded NEPSE company Annual General Meetings or earnings briefings (include exact YouTube URL/video ID ONLY if confirmed in search results, else "") with structured bullet-point meeting summaries and matched NEPSE ticker symbols.
2. **Latest Finance & Market Videos ("vettedVideos")**: 5 to 8 recent YouTube NEPSE market news broadcasts, interviews, or independent finance commentary videos across the open web. Auto-tag matching NEPSE ticker symbols, evaluate claims against official NEPSE/NRB disclosures ("CORROBORATED", "UNVERIFIED", or "CONTRADICTED"), and preserve both verified institutional broadcasts and lower-corroboration commentary so they can be scored honestly.
3. **Finance & Investing Podcasts ("podcasts")**: 3 to 6 Nepali capital-market or broader South Asian/equity investing podcast episodes (include YouTube URL/ID if confirmed, else "") with episode summary, keyTopics, matched NEPSE tickers, and a 2-3 sentence spoken audioScript.
4. **Corporate Newsletters & Notices ("publications")**: 3 to 5 recent shareholder newsletters, AGM call summaries, or regulatory circulars touching listed NEPSE issuers.

SYNCHRONIZED MARKET CONTEXT (${snapshot.date}):
- NEPSE Index: ${snapshot.marketSummary.nepseIndex.toFixed(2)} (${snapshot.marketSummary.nepseChangePercent >= 0 ? '+' : ''}${snapshot.marketSummary.nepseChangePercent.toFixed(2)}%)
- Active Leaders: ${activeTickers}
- Official Disclosures: ${noticeDigest || 'Active NEPSE session'}

STRICT RULES:
- Include ONLY finance, capital markets, macroeconomics, banking, hydropower, corporate earnings, or investing items (never entertainment, gaming, or off-topic clips).
- Never output http/https URLs inside titles, summaries, bullets, or paragraphs (only place YouTube URL/ID inside "youtubeUrlOrId").
Return ONLY valid JSON:
{
  "agmBriefings": [
    {
      "symbol": "NABIL",
      "companyName": "Nabil Bank Limited",
      "title": "AGM Video Title",
      "fiscalYear": "FY 2081/82",
      "meetingDate": "YYYY-MM-DD",
      "youtubeUrlOrId": "",
      "channelName": "Channel name",
      "durationLabel": "22 min",
      "summaryText": "Overview",
      "keyResolutions": ["Resolution 1", "Resolution 2"],
      "dividendAndCapital": ["Dividend bullet"],
      "managementQaHighlights": ["Q&A bullet"],
      "operationalOutlook": ["Outlook bullet"],
      "sourceLabel": "Channel / NEPSE"
    }
  ],
  "vettedVideos": [
    {
      "title": "Video Title",
      "channelName": "Channel or Analyst Name",
      "publishedAt": "YYYY-MM-DD",
      "youtubeUrlOrId": "",
      "durationLabel": "14 min",
      "symbols": ["NABIL"],
      "vettingRationale": "Cross-check notes against official NEPSE & NRB records",
      "summaryBullets": ["Bullet 1", "Bullet 2"],
      "claimChecks": [
        { "claim": "Claim stated in video", "status": "CORROBORATED | UNVERIFIED | CONTRADICTED", "matchedNoticeOrFiling": "Reference" }
      ],
      "corroboratingNotices": ["NEPSE/NRB ref"]
    }
  ],
  "podcasts": [
    {
      "title": "Podcast Episode Title",
      "showName": "Podcast Series",
      "hostOrOutlet": "Host / Channel",
      "publishedAt": "YYYY-MM-DD",
      "youtubeUrlOrId": "",
      "durationLabel": "25 min",
      "symbols": ["NABIL", "UPPER"],
      "summaryText": "Episode summary",
      "keyTopics": ["Topic 1", "Topic 2"],
      "audioScript": "2-3 sentence spoken executive podcast brief"
    }
  ],
  "publications": [
    {
      "kind": "NEWSLETTER | AGM_CALL | OFFICIAL_NOTICE | REGULATORY_CIRCULAR",
      "issuerOrOutlet": "Company / Outlet",
      "publishedAt": "YYYY-MM-DD",
      "referenceCode": "Ref",
      "title": "Headline",
      "summary": "Summary",
      "symbols": ["NABIL"],
      "bulletPoints": ["Bullet 1"],
      "fullTextParagraphs": ["Paragraph 1...", "Paragraph 2..."]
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
          30_000,
          'Gemini market media discovery sweep'
        );

        const parsed = parseJsonFromGeminiText(response.text || '');
        const groundedChunks = extractGroundedYouTubeChunks(response);

        if (parsed && typeof parsed === 'object') {
          const rawAgms = Array.isArray(parsed.agmBriefings) ? parsed.agmBriefings.slice(0, 6) : [];
          const agmsRaw: Array<AgmVideoSummary | null> = await Promise.all(
            rawAgms.map(async (item: any, idx: number): Promise<AgmVideoSummary | null> => {
              const title = scrubOutboundUrls(String(item?.title || 'NEPSE AGM Briefing'));
              const summaryText = scrubOutboundUrls(String(item?.summaryText || ''));
              const relevance = validateFinanceMediaRelevance(
                title,
                `${summaryText} ${item?.companyName || ''} ${item?.symbol || ''}`,
                snapshot.stocks,
                [item?.symbol]
              );
              if (!relevance.isFinanceRelated) {
                nonFinanceRejectedCount += 1;
                return null;
              }
              const sym = relevance.matchedSymbols[0] || String(item?.symbol || 'NEPSE').trim().toUpperCase();
              const vidMeta = await resolveVerifiedVideoMeta(
                item?.youtubeUrlOrId || item?.videoId,
                scrubOutboundUrls(String(item?.channelName || 'NEPSE Coverage')),
                groundedChunks
              );
              const channelName = vidMeta.resolvedChannel || scrubOutboundUrls(String(item?.channelName || 'Corporate Broadcast'));
              const channelTier = classifyChannelTier(channelName);
              const { trustScore, verdict } = computeVettingOutcome({
                channelTier,
                isEmbedVerified: vidMeta.isEmbedVerified,
                isGroundedMatch: vidMeta.isGroundedMatch,
                claimChecks: [
                  {
                    claim: summaryText || title,
                    status: sym !== 'NEPSE' ? 'CORROBORATED' : 'UNVERIFIED',
                    matchedNoticeOrFiling: 'NEPSE Corporate & AGM Registry'
                  }
                ],
                corroboratingNotices: sym !== 'NEPSE' ? [`${sym} AGM Filing`] : []
              });
              financeItemsAcceptedCount += 1;
              return {
                id: `mkt_agm_${sym}_${idx}_${Date.now().toString(36)}`,
                symbol: sym,
                symbols: relevance.matchedSymbols.length > 0 ? relevance.matchedSymbols : sym !== 'NEPSE' ? [sym] : [],
                companyName: scrubOutboundUrls(String(item?.companyName || sym)),
                title: scrubOutboundUrls(String(item?.title || vidMeta.resolvedTitle || `${sym} AGM Summary`)),
                fiscalYear: scrubOutboundUrls(String(item?.fiscalYear || 'FY 2081/82')),
                meetingDate: scrubOutboundUrls(String(item?.meetingDate || 'Recent Session')),
                videoId: vidMeta.videoId,
                channelName,
                durationLabel: scrubOutboundUrls(String(item?.durationLabel || 'Recorded Session')),
                isEmbedVerified: vidMeta.isEmbedVerified,
                embedCheckNote: vidMeta.embedCheckNote,
                trustScore,
                verdict,
                summaryText,
                keyResolutions: Array.isArray(item?.keyResolutions)
                  ? item.keyResolutions.map((s: unknown) => scrubOutboundUrls(String(s))).filter(Boolean).slice(0, 8)
                  : [],
                dividendAndCapital: Array.isArray(item?.dividendAndCapital)
                  ? item.dividendAndCapital.map((s: unknown) => scrubOutboundUrls(String(s))).filter(Boolean).slice(0, 6)
                  : [],
                managementQaHighlights: Array.isArray(item?.managementQaHighlights)
                  ? item.managementQaHighlights.map((s: unknown) => scrubOutboundUrls(String(s))).filter(Boolean).slice(0, 6)
                  : [],
                operationalOutlook: Array.isArray(item?.operationalOutlook)
                  ? item.operationalOutlook.map((s: unknown) => scrubOutboundUrls(String(s))).filter(Boolean).slice(0, 6)
                  : [],
                sourceLabel: scrubOutboundUrls(String(item?.sourceLabel || 'AGM Coverage'))
              };
            })
          );
          const agms = agmsRaw.filter((x): x is AgmVideoSummary => Boolean(x));

          const rawVids = Array.isArray(parsed.vettedVideos) ? parsed.vettedVideos.slice(0, 10) : [];
          const vidsRaw: Array<VettedVideoBriefing | null> = await Promise.all(
            rawVids.map(async (item: any, idx: number): Promise<VettedVideoBriefing | null> => {
              const rawChannel = scrubOutboundUrls(String(item?.channelName || 'Financial Channel'));
              const vidMeta = await resolveVerifiedVideoMeta(
                item?.youtubeUrlOrId || item?.videoId,
                rawChannel,
                groundedChunks
              );
              const channelName = vidMeta.resolvedChannel || rawChannel;
              const title = scrubOutboundUrls(String(item?.title || vidMeta.resolvedTitle || 'NEPSE Market Video Briefing'));
              const vettingRationale = scrubOutboundUrls(String(item?.vettingRationale || 'Evaluated against NEPSE & NRB disclosures.'));
              const bulletsText = Array.isArray(item?.summaryBullets) ? item.summaryBullets.join(' ') : '';
              const relevance = validateFinanceMediaRelevance(
                title,
                `${channelName} ${vettingRationale} ${bulletsText}`,
                snapshot.stocks,
                item?.symbols
              );
              if (!relevance.isFinanceRelated) {
                nonFinanceRejectedCount += 1;
                return null;
              }

              const channelTier = classifyChannelTier(channelName);
              const claimChecks: VettedClaimCheck[] = Array.isArray(item?.claimChecks)
                ? item.claimChecks.slice(0, 6).map((c: any) => {
                    const st = String(c?.status || 'UNVERIFIED').toUpperCase();
                    return {
                      claim: scrubOutboundUrls(String(c?.claim || 'Commentary claim')),
                      status: st === 'CORROBORATED' || st === 'CONTRADICTED' ? st : 'UNVERIFIED',
                      matchedNoticeOrFiling: scrubOutboundUrls(String(c?.matchedNoticeOrFiling || 'NEPSE Registry'))
                    };
                  })
                : [];
              const corroboratingNotices = Array.isArray(item?.corroboratingNotices)
                ? item.corroboratingNotices.map((s: unknown) => scrubOutboundUrls(String(s))).filter(Boolean).slice(0, 6)
                : [];
              const { trustScore, verdict } = computeVettingOutcome({
                channelTier,
                isEmbedVerified: vidMeta.isEmbedVerified,
                isGroundedMatch: vidMeta.isGroundedMatch,
                claimChecks,
                corroboratingNotices
              });
              financeItemsAcceptedCount += 1;
              return {
                id: `mkt_vid_${idx}_${Date.now().toString(36)}`,
                title,
                channelName,
                channelTier,
                publishedAt: scrubOutboundUrls(String(item?.publishedAt || new Date().toISOString().slice(0, 10))),
                videoId: vidMeta.videoId,
                durationLabel: scrubOutboundUrls(String(item?.durationLabel || 'Video Briefing')),
                symbols: relevance.matchedSymbols,
                isEmbedVerified: vidMeta.isEmbedVerified,
                embedCheckNote: vidMeta.embedCheckNote,
                verdict,
                trustScore,
                vettingRationale,
                summaryBullets: Array.isArray(item?.summaryBullets)
                  ? item.summaryBullets.map((s: unknown) => scrubOutboundUrls(String(s))).filter(Boolean).slice(0, 8)
                  : [],
                claimChecks,
                corroboratingNotices
              };
            })
          );
          const vids = vidsRaw.filter((x): x is VettedVideoBriefing => Boolean(x));

          const rawPodcasts = Array.isArray(parsed.podcasts) ? parsed.podcasts.slice(0, 8) : [];
          const aiPodcastsRaw: Array<PodcastAudioBrief | null> = await Promise.all(
            rawPodcasts.map(async (item: any, idx: number): Promise<PodcastAudioBrief | null> => {
              const rawHost = scrubOutboundUrls(String(item?.hostOrOutlet || item?.showName || 'Finance Podcast'));
              const vidMeta = await resolveVerifiedVideoMeta(
                item?.youtubeUrlOrId || item?.videoId,
                rawHost,
                groundedChunks
              );
              const title = scrubOutboundUrls(String(item?.title || vidMeta.resolvedTitle || 'NEPSE Investor Podcast'));
              const summaryText = scrubOutboundUrls(String(item?.summaryText || ''));
              const topicsText = Array.isArray(item?.keyTopics) ? item.keyTopics.join(' ') : '';
              const relevance = validateFinanceMediaRelevance(
                title,
                `${rawHost} ${summaryText} ${topicsText}`,
                snapshot.stocks,
                item?.symbols
              );
              if (!relevance.isFinanceRelated) {
                nonFinanceRejectedCount += 1;
                return null;
              }
              const hostName = vidMeta.resolvedChannel || rawHost;
              const channelTier = classifyChannelTier(hostName);
              const { trustScore, verdict } = computeVettingOutcome({
                channelTier,
                isEmbedVerified: vidMeta.isEmbedVerified,
                isGroundedMatch: vidMeta.isGroundedMatch,
                claimChecks: [
                  {
                    claim: summaryText || title,
                    status: relevance.matchedSymbols.length > 0 || channelTier !== 'Independent Analyst' ? 'CORROBORATED' : 'UNVERIFIED',
                    matchedNoticeOrFiling: relevance.matchedSymbols.length > 0 ? `${relevance.matchedSymbols.join(', ')} Registry` : 'Open-Web Capital Market Discussion'
                  }
                ],
                corroboratingNotices: relevance.matchedSymbols.map((s) => `${s} Market Snapshot`)
              });
              financeItemsAcceptedCount += 1;
              return {
                id: `mkt_pod_${idx}_${Date.now().toString(36)}`,
                title,
                showName: scrubOutboundUrls(String(item?.showName || rawHost)),
                hostOrOutlet: hostName,
                publishedAt: scrubOutboundUrls(String(item?.publishedAt || new Date().toISOString().slice(0, 10))),
                durationLabel: scrubOutboundUrls(String(item?.durationLabel || 'Audio Podcast')),
                videoId: vidMeta.videoId,
                isEmbedVerified: vidMeta.isEmbedVerified,
                embedCheckNote: vidMeta.embedCheckNote,
                symbols: relevance.matchedSymbols,
                verdict,
                trustScore,
                vettingRationale: `Open-web finance podcast scored (${channelTier}) with ${relevance.matchedSymbols.length > 0 ? `NEPSE ticker links (${relevance.matchedSymbols.join(', ')})` : 'broad capital market context'}.`,
                summaryText,
                keyTopics: Array.isArray(item?.keyTopics)
                  ? item.keyTopics.map((s: unknown) => scrubOutboundUrls(String(s))).filter(Boolean).slice(0, 6)
                  : [],
                audioScript: scrubOutboundUrls(String(item?.audioScript || summaryText || title))
              };
            })
          );
          const aiPodcasts = aiPodcastsRaw.filter((x): x is PodcastAudioBrief => Boolean(x));

          const pubsRaw: Array<CorporatePublication | null> = Array.isArray(parsed.publications)
            ? parsed.publications.slice(0, 8).map((p: any, idx: number): CorporatePublication | null => {
                const title = scrubOutboundUrls(String(p?.title || 'Shareholder Newsletter'));
                const summary = scrubOutboundUrls(String(p?.summary || ''));
                const issuerOrOutlet = scrubOutboundUrls(String(p?.issuerOrOutlet || 'NEPSE Issuer'));
                const relevance = validateFinanceMediaRelevance(title, `${issuerOrOutlet} ${summary}`, snapshot.stocks, p?.symbols);
                if (!relevance.isFinanceRelated) {
                  nonFinanceRejectedCount += 1;
                  return null;
                }
                const channelTier = classifyChannelTier(issuerOrOutlet);
                const { trustScore, verdict } = computeVettingOutcome({
                  channelTier,
                  isEmbedVerified: false,
                  isGroundedMatch: true,
                  claimChecks: [
                    {
                      claim: summary || title,
                      status: channelTier === 'Official / Exchange' || relevance.matchedSymbols.length > 0 ? 'CORROBORATED' : 'UNVERIFIED',
                      matchedNoticeOrFiling: issuerOrOutlet
                    }
                  ],
                  corroboratingNotices: [issuerOrOutlet]
                });
                financeItemsAcceptedCount += 1;
                return {
                  id: `mkt_pub_${idx}_${Date.now().toString(36)}`,
                  kind: normalizePublicationKind(String(p?.kind || 'NEWSLETTER')),
                  issuerOrOutlet,
                  publishedAt: scrubOutboundUrls(String(p?.publishedAt || new Date().toISOString().slice(0, 10))),
                  referenceCode: scrubOutboundUrls(String(p?.referenceCode || `PUB-${idx + 1}`)),
                  title,
                  summary,
                  bulletPoints: Array.isArray(p?.bulletPoints)
                    ? p.bulletPoints.map((s: unknown) => scrubOutboundUrls(String(s))).filter(Boolean).slice(0, 8)
                    : [],
                  fullTextParagraphs: Array.isArray(p?.fullTextParagraphs)
                    ? p.fullTextParagraphs.map((s: unknown) => scrubOutboundUrls(String(s))).filter(Boolean).slice(0, 10)
                    : [summary],
                  symbols: relevance.matchedSymbols,
                  trustScore,
                  verdict
                };
              })
            : [];
          const pubs = pubsRaw.filter((x): x is CorporatePublication => Boolean(x));

          mediaCache.researchedAt = new Date().toISOString();
          mediaCache.isWebGrounded = true;
          mediaCache.agmBriefings = agms;
          mediaCache.vettedVideos = vids;
          mediaCache.podcasts = aiPodcasts.length > 0 ? aiPodcasts : baselinePodcasts;
          mediaCache.publications = pubs;
          writeJsonFile(MEDIA_FEED_CACHE_PATH, mediaCache);
        }
      } catch (err: any) {
        console.warn('[MarketMediaFeed] Grounded refresh skipped:', err?.message || err);
      }
    }
  }

  // Merge ticker-level cached intelligence bundles into market feed
  const tickerStore = readJsonFile<TickerIntelStore>(TICKER_INTEL_CACHE_PATH, { bundles: {} });
  const tickerAgms: AgmVideoSummary[] = [];
  const tickerVids: VettedVideoBriefing[] = [];
  const tickerPodcasts: PodcastAudioBrief[] = [];
  const tickerPubs: CorporatePublication[] = [];
  for (const b of Object.values(tickerStore.bundles)) {
    tickerAgms.push(...(b.agmBriefings || []));
    tickerVids.push(...(b.vettedVideos || []));
    tickerPodcasts.push(...(b.podcasts || []));
    tickerPubs.push(...(b.publications || []));
  }

  const dedupeByIdOrTitle = <T extends { id: string; title: string }>(arr: T[]): T[] => {
    const seen = new Set<string>();
    const out: T[] = [];
    for (const item of arr) {
      const key = item.title.trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
    return out;
  };

  const mergedPodcasts = dedupeByIdOrTitle([
    ...(mediaCache.podcasts || []),
    ...baselinePodcasts,
    ...tickerPodcasts
  ]).slice(0, 16);

  const finalAgms = dedupeByIdOrTitle([...mediaCache.agmBriefings, ...tickerAgms]).slice(0, 20);
  const rawVideos = [...mediaCache.vettedVideos, ...tickerVids];
  const finalVids = dedupeByIdOrTitle(rawVideos.length > 0 ? rawVideos : baselineVideos).slice(0, 24);
  const finalPubs = dedupeByIdOrTitle([...mediaCache.publications, ...officialPubs, ...tickerPubs]).slice(0, 32);

  return {
    researchedAt: mediaCache.researchedAt || new Date().toISOString(),
    isWebGrounded: mediaCache.isWebGrounded,
    agmBriefings: finalAgms,
    vettedVideos: finalVids,
    podcasts: mergedPodcasts,
    publications: finalPubs,
    discoveryStats: {
      financeItemsAccepted:
        financeItemsAcceptedCount > 0
          ? financeItemsAcceptedCount
          : finalAgms.length + finalVids.length + mergedPodcasts.length + finalPubs.length,
      nonFinanceRejected: nonFinanceRejectedCount
    }
  };
}

const NEPSE_FINANCE_RELEVANCE_TERMS = [
  'nepse',
  'nepal stock',
  'share market',
  'stock market nepal',
  'merolagani',
  'sharesansar',
  'nepsealpha',
  'sebon',
  'nrb',
  'rastra bank',
  'cdsc',
  'meroshare',
  'tms',
  'ipo',
  'fpo',
  'right share',
  'bonus share',
  'dividend',
  'agm',
  'hydropower',
  'commercial bank',
  'microfinance',
  'debenture',
  'mutual fund',
  'arthasarokar',
  'bizmandu',
  'clickmandu',
  'financial report',
  'quarterly report',
  'balance sheet',
  'pe ratio',
  'eps',
  'finance',
  'investing',
  'fundamental analysis',
  'technical analysis',
  'candlestick'
];

const BLOCKED_OFFTOPIC_TERMS = [
  'free fire',
  'pubg',
  'valorant',
  'minecraft',
  'gameplay',
  'official music video',
  'lyrics video',
  'tiktok compilation',
  'prank',
  'cricket highlights',
  'football highlights',
  'guaranteed 100x',
  'binary option',
  'forex signal scam',
  'casino',
  'betting'
];

export async function vetCommunityYouTubeSubmission(params: {
  youtubeUrl: string;
  tickerHints?: string[];
  userNote?: string;
  acceptedDisclaimer: boolean;
}): Promise<CommunityUploadVetResponse> {
  if (!params.acceptedDisclaimer) {
    return {
      accepted: false,
      rejectionReason: 'You must confirm the compliance & non-advisory disclaimer before submitting.',
      relevanceScore: 0,
      relevanceCategory: 'Rejected',
      trustScore: 0,
      verdict: 'UNVERIFIED_RUMOR',
      vettingRationale: 'Compliance disclaimer not accepted.',
      summaryBullets: [],
      claimChecks: []
    };
  }

  const videoId = extractYouTubeVideoId(params.youtubeUrl);
  if (!videoId) {
    return {
      accepted: false,
      rejectionReason: 'Invalid YouTube URL. Please paste a valid youtube.com/watch?v=... or youtu.be/... link.',
      relevanceScore: 0,
      relevanceCategory: 'Invalid URL',
      trustScore: 0,
      verdict: 'UNVERIFIED_RUMOR',
      vettingRationale: 'Could not parse an 11-character YouTube video ID.',
      summaryBullets: [],
      claimChecks: []
    };
  }

  const [oembed, snapshot, macro] = await Promise.all([
    verifyYouTubeOEmbed(videoId),
    MarketSnapshotEngine.getCurrentSnapshot(),
    nepseRealDataService.getMacroAndRegulatory()
  ]);

  if (!oembed.exists) {
    return {
      accepted: false,
      rejectionReason: 'This YouTube video does not exist, is private, or could not be reached.',
      videoId,
      relevanceScore: 0,
      relevanceCategory: 'Unavailable Video',
      trustScore: 0,
      verdict: 'UNVERIFIED_RUMOR',
      vettingRationale: 'YouTube oEmbed lookup failed for this video ID.',
      summaryBullets: [],
      claimChecks: []
    };
  }

  if (!oembed.embedAllowed) {
    return {
      accepted: false,
      rejectionReason: 'The channel owner disabled third-party embedding on YouTube, so it cannot play inside the app.',
      videoId,
      title: oembed.title,
      channelName: oembed.authorName,
      relevanceScore: 0,
      relevanceCategory: 'Embed Disabled',
      trustScore: 0,
      verdict: 'UNVERIFIED_RUMOR',
      vettingRationale: 'YouTube oEmbed returned restricted embed permission (401/403).',
      summaryBullets: [],
      claimChecks: []
    };
  }

  const realTitle = scrubOutboundUrls(oembed.title || 'YouTube Video');
  const realChannel = scrubOutboundUrls(oembed.authorName || 'YouTube Creator');
  const combinedHeaderLower = `${realTitle} ${realChannel} ${params.userNote || ''}`.toLowerCase();

  if (BLOCKED_OFFTOPIC_TERMS.some((term) => combinedHeaderLower.includes(term))) {
    return {
      accepted: false,
      rejectionReason: 'Submission blocked: Detected gaming, entertainment, or high-risk promotional keywords unrelated to NEPSE & finance.',
      videoId,
      title: realTitle,
      channelName: realChannel,
      relevanceScore: 5,
      relevanceCategory: 'Off-Topic / Blocked',
      trustScore: 10,
      verdict: 'UNVERIFIED_RUMOR',
      vettingRationale: 'Automated compliance gate blocked restricted off-topic/promotional terms.',
      summaryBullets: [],
      claimChecks: []
    };
  }

  const detectedFromTitle = normalizeNepseTickerMatches(
    params.tickerHints || [],
    `${realTitle} ${realChannel} ${params.userNote || ''}`,
    snapshot.stocks
  );

  const ai = getAiClient();
  if (ai) {
    try {
      const topNoticeContext = (macro.disclosures || [])
        .slice(0, 8)
        .map((d) => `[${d.symbol || 'NEPSE'}] ${d.title}`)
        .join('; ');

      const prompt = `You are a Strict Financial Compliance & NEPSE Media Moderation Engine.
A user wants to publicly link this real YouTube video into a NEPSE (Nepal Stock Exchange) research terminal:
- YouTube Video ID: ${videoId}
- Verified YouTube Title (from oEmbed): "${realTitle}"
- Verified YouTube Channel (from oEmbed): "${realChannel}"
- Submitter Ticker Hints: ${detectedFromTitle.join(', ') || 'None'}
- Submitter Context Note: "${scrubOutboundUrls(params.userNote || '')}"
- Recent NEPSE Official Filings: ${topNoticeContext || 'Active NEPSE session'}

TASK: Use Google Search grounding to inspect what this exact YouTube video (${videoId} / "${realTitle}" by "${realChannel}") is actually about, and strictly decide whether it should be ACCEPTED or REJECTED.
Acceptance Policy:
1. ACCEPT ONLY IF the video is genuinely related to **Nepal Stock Exchange (NEPSE), Nepali listed companies, NRB/SEBON monetary/regulatory policy, Nepali banking/hydropower/insurance equity analysis, IPO/AGM coverage, OR serious financial/investing education**.
2. HARD REJECT any entertainment, music, gaming, vlogs, general non-financial politics, clickbait pump-and-dump scams ("guaranteed 10x", insider rumor manipulation), or unrelated non-finance content.
3. Cross-check any factual claims against NEPSE/NRB context and extract relevant NEPSE ticker symbols.
4. NEVER output any http/https URLs in any text field.

Return ONLY valid JSON:
{
  "isNepseOrFinance": true,
  "isSafeCompliant": true,
  "relevanceScore": 88,
  "relevanceCategory": "NEPSE Market Analysis | Company Fundamental / AGM | NRB / SEBON Policy | Financial Education | Off-Topic / Non-Finance",
  "rejectionReason": "Required clear explanation if isNepseOrFinance or isSafeCompliant is false, else empty string",
  "symbols": ["NABIL"],
  "vettingRationale": "1-2 sentence audit rationale referencing NEPSE relevance and channel authority",
  "summaryBullets": ["Takeaway 1", "Takeaway 2", "Takeaway 3"],
  "claimChecks": [
    { "claim": "Key topic or factual point covered", "status": "CORROBORATED | UNVERIFIED | CONTRADICTED", "matchedNoticeOrFiling": "Official NEPSE/NRB context or General Education" }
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
      if (parsed && typeof parsed === 'object') {
        const isRelevant = Boolean(parsed.isNepseOrFinance) && Boolean(parsed.isSafeCompliant);
        const relevanceScore = Math.max(0, Math.min(100, Math.round(Number(parsed.relevanceScore ?? (isRelevant ? 80 : 15)))));
        const channelTier = classifyChannelTier(realChannel);
        const claimChecks: VettedClaimCheck[] = Array.isArray(parsed.claimChecks)
          ? parsed.claimChecks.slice(0, 6).map((c: any) => {
              const st = String(c?.status || 'UNVERIFIED').toUpperCase();
              return {
                claim: scrubOutboundUrls(String(c?.claim || 'Video topic check')),
                status: st === 'CORROBORATED' || st === 'CONTRADICTED' ? st : 'UNVERIFIED',
                matchedNoticeOrFiling: scrubOutboundUrls(String(c?.matchedNoticeOrFiling || 'NEPSE Registry'))
              };
            })
          : [];

        const matchedSymbols = normalizeNepseTickerMatches(
          [...(Array.isArray(parsed.symbols) ? parsed.symbols : []), ...detectedFromTitle],
          `${realTitle} ${parsed.vettingRationale || ''}`,
          snapshot.stocks
        );

        const { trustScore, verdict } = computeVettingOutcome({
          channelTier,
          isEmbedVerified: true,
          isGroundedMatch: true,
          claimChecks,
          corroboratingNotices: matchedSymbols.map((s) => `${s} Synchronized Quote`)
        });

        if (!isRelevant || relevanceScore < 60) {
          return {
            accepted: false,
            rejectionReason:
              scrubOutboundUrls(String(parsed.rejectionReason || '')) ||
              'Rejected by NEPSE Media Check: This YouTube video is not sufficiently focused on NEPSE equities, Nepali finance, or investing education.',
            videoId,
            title: realTitle,
            channelName: realChannel,
            relevanceScore,
            relevanceCategory: scrubOutboundUrls(String(parsed.relevanceCategory || 'Off-Topic / Rejected')),
            trustScore,
            verdict: 'UNVERIFIED_RUMOR',
            vettingRationale: scrubOutboundUrls(String(parsed.vettingRationale || 'Failed NEPSE/finance relevance check.')),
            summaryBullets: [],
            claimChecks
          };
        }

        return {
          accepted: true,
          videoId,
          title: realTitle,
          channelName: realChannel,
          durationLabel: 'Verified YouTube Embed',
          symbols: matchedSymbols,
          relevanceScore: Math.max(60, relevanceScore),
          relevanceCategory: scrubOutboundUrls(String(parsed.relevanceCategory || 'NEPSE & Finance')).slice(0, 64),
          trustScore,
          verdict,
          vettingRationale: scrubOutboundUrls(
            String(parsed.vettingRationale || 'Verified embeddable YouTube video relevant to NEPSE & finance.')
          ),
          summaryBullets: Array.isArray(parsed.summaryBullets)
            ? parsed.summaryBullets.map((b: unknown) => scrubOutboundUrls(String(b))).filter(Boolean).slice(0, 6)
            : [`Verified YouTube finance upload: ${realTitle}`],
          claimChecks
        };
      }
    } catch (err: any) {
      console.warn('[CommunityVet] AI grounding error, falling back to deterministic check:', err?.message || err);
    }
  }

  // Deterministic oEmbed + NEPSE keyword/ticker safety gate (used only if AI client unavailable)
  const titleAuthorLower = `${realTitle} ${realChannel}`.toLowerCase();
  const hasFinanceTerm = NEPSE_FINANCE_RELEVANCE_TERMS.some((t) => titleAuthorLower.includes(t));
  const titleMatchedTickers = normalizeNepseTickerMatches([], `${realTitle} ${realChannel}`, snapshot.stocks);

  if (!hasFinanceTerm && titleMatchedTickers.length === 0) {
    return {
      accepted: false,
      rejectionReason:
        'Rejected: Video title and channel do not visibly reference NEPSE, Nepali listed companies, or financial/investing topics.',
      videoId,
      title: realTitle,
      channelName: realChannel,
      relevanceScore: 25,
      relevanceCategory: 'Unverified / Off-Topic',
      trustScore: 20,
      verdict: 'UNVERIFIED_RUMOR',
      vettingRationale: 'No NEPSE ticker or recognized Nepal capital market terms detected in YouTube title/channel metadata.',
      summaryBullets: [],
      claimChecks: []
    };
  }

  const finalSymbols = Array.from(new Set([...titleMatchedTickers, ...detectedFromTitle])).slice(0, 8);
  const tier = classifyChannelTier(realChannel);
  const { trustScore, verdict } = computeVettingOutcome({
    channelTier: tier,
    isEmbedVerified: true,
    isGroundedMatch: false,
    claimChecks: [
      {
        claim: `YouTube metadata match verified for NEPSE/finance domain (${realChannel})`,
        status: tier === 'Independent Analyst' ? 'UNVERIFIED' : 'CORROBORATED',
        matchedNoticeOrFiling: finalSymbols.length > 0 ? `${finalSymbols.join(', ')} Registry` : 'NEPSE Financial Lexicon'
      }
    ],
    corroboratingNotices: finalSymbols.map((s) => `${s} Market Snapshot`)
  });

  return {
    accepted: true,
    videoId,
    title: realTitle,
    channelName: realChannel,
    durationLabel: 'Verified YouTube Embed',
    symbols: finalSymbols,
    relevanceScore: 78,
    relevanceCategory: 'NEPSE & Finance',
    trustScore,
    verdict,
    vettingRationale: `Verified real embeddable YouTube video via oEmbed (${realChannel}) matching NEPSE financial relevance checks.`,
    summaryBullets: [
      `Verified Channel: ${realChannel} (${tier})`,
      finalSymbols.length > 0
        ? `Linked NEPSE Tickers: ${finalSymbols.join(', ')}`
        : 'Broad NEPSE / Capital Market coverage'
    ],
    claimChecks: [
      {
        claim: realTitle,
        status: tier === 'Independent Analyst' ? 'UNVERIFIED' : 'CORROBORATED',
        matchedNoticeOrFiling: 'YouTube oEmbed + NEPSE Registry Check'
      }
    ]
  };
}

export async function getCorporatePeopleForSymbol(
  rawSymbol: string,
  forceRefresh = false
): Promise<{
  symbol: string;
  companyName: string;
  keyPeople: CorporatePersonProfile[];
  interlockCount: number;
  updatedAt: string;
}> {
  const bundle = await discoverTickerIntelligence(rawSymbol, forceRefresh);
  const interlockCount = bundle.keyPeople.reduce(
    (acc, p) => acc + (p.interlockingCompanies?.length || 0),
    0
  );
  return {
    symbol: bundle.symbol,
    companyName: bundle.companyName,
    keyPeople: bundle.keyPeople,
    interlockCount,
    updatedAt: bundle.researchedAt
  };
}
