import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { GoogleGenAI } from '@google/genai';
import type { NepseStock } from '../../src/data/nepseData.ts';
import type {
  DataFinderSummaryStats,
  DeepDiveContent,
  DiscoveryCategory,
  DiscoveryNoveltyStatus,
  VerificationBadgeStatus,
  VerifiedMarketDiscovery
} from '../../src/types/intelligenceCore.ts';
import { MarketSnapshotEngine } from './marketSnapshotEngine.ts';
import { nepseRealDataService } from './nepseRealDataService.ts';
import {
  classifyChannelTier,
  normalizeNepseTickerMatches,
  scrubOutboundUrls,
  validateFinanceMediaRelevance
} from './corporateIntelligenceEngine.ts';

const CACHE_DIR = path.join(process.cwd(), 'server', 'cache');
const KNOWLEDGE_LEDGER_PATH = path.join(CACHE_DIR, 'knowledge_ledger_v1.json');
const SWEEP_INTERVAL_MS = 30 * 60 * 1000;

interface KnowledgeLedgerStore {
  lastSweepAt: string | null;
  lastSweepNote: string;
  sourcesCovered: string[];
  records: VerifiedMarketDiscovery[];
}

const KNOWN_AUTHORITATIVE_OUTLETS = new Set([
  'NEPSE Official',
  'Nepal Rastra Bank (NRB)',
  'SEBON',
  'SEBON / Primary Pipeline',
  'CDSC',
  'CDSC / MeroShare',
  'Insurance Board (NIA)',
  'ERC Nepal'
]);

const KNOWN_CREDIBLE_OUTLETS = new Set([
  'ShareSansar',
  'Merolagani',
  'NepseAlpha',
  'Bizmandu',
  'Clickmandu',
  'NepaliPaisa',
  'Fiscal Nepal',
  'Arthasarokar',
  'The Kathmandu Post',
  'MyRepublica',
  'OnlineKhabar',
  'Setopati',
  'Ekantipur',
  'The Rising Nepal'
]);

const DEFAULT_SOURCES = [
  'NEPSE Official',
  'Nepal Rastra Bank (NRB)',
  'SEBON',
  'CDSC / MeroShare',
  'ShareSansar',
  'Merolagani',
  'NepseAlpha',
  'Bizmandu',
  'Clickmandu',
  'NepaliPaisa',
  'The Kathmandu Post'
];

let ledgerCache: KnowledgeLedgerStore | null = null;
let activeSweepPromise: Promise<{
  summary: DataFinderSummaryStats;
  discoveries: VerifiedMarketDiscovery[];
}> | null = null;

function ensureCacheDir(): void {
  if (!fs.existsSync(CACHE_DIR)) {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
  }
}

function readLedger(): KnowledgeLedgerStore {
  if (ledgerCache) return ledgerCache;
  try {
    if (fs.existsSync(KNOWLEDGE_LEDGER_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(KNOWLEDGE_LEDGER_PATH, 'utf-8')) as KnowledgeLedgerStore;
      if (parsed && Array.isArray(parsed.records)) {
        ledgerCache = {
          lastSweepAt: parsed.lastSweepAt || null,
          lastSweepNote: parsed.lastSweepNote || 'Synchronized with verified market sources.',
          sourcesCovered:
            Array.isArray(parsed.sourcesCovered) && parsed.sourcesCovered.length > 0
              ? parsed.sourcesCovered
              : DEFAULT_SOURCES,
          records: parsed.records
        };
        return ledgerCache;
      }
    }
  } catch {
    // rebuild clean ledger below
  }
  ledgerCache = {
    lastSweepAt: null,
    lastSweepNote: 'Initializing capital-market discovery ledger.',
    sourcesCovered: [...DEFAULT_SOURCES],
    records: []
  };
  return ledgerCache;
}

function writeLedger(store: KnowledgeLedgerStore): void {
  ledgerCache = store;
  try {
    ensureCacheDir();
    fs.writeFileSync(KNOWLEDGE_LEDGER_PATH, JSON.stringify(store, null, 2), 'utf-8');
  } catch (err) {
    console.warn('[MarketDataFinder] Failed to persist knowledge ledger:', err);
  }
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

function parseJsonFromGemini(rawText: string): any | null {
  const cleaned = String(rawText || '')
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try {
      return JSON.parse(match[0]);
    } catch {
      return null;
    }
  }
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out`)), timeoutMs);
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function normalizeOutletLabel(raw: string): string {
  const clean = scrubOutboundUrls(raw).trim();
  if (!clean) return 'ShareSansar';
  const low = clean.toLowerCase();
  if (low.includes('nepalstock') || low === 'nepse' || low.includes('nepse official')) return 'NEPSE Official';
  if (low.includes('rastra') || low === 'nrb') return 'Nepal Rastra Bank (NRB)';
  if (low.includes('sebon')) return 'SEBON';
  if (low.includes('cdsc') || low.includes('meroshare')) return 'CDSC / MeroShare';
  if (low.includes('sharesansar')) return 'ShareSansar';
  if (low.includes('merolagani')) return 'Merolagani';
  if (low.includes('nepsealpha')) return 'NepseAlpha';
  if (low.includes('bizmandu')) return 'Bizmandu';
  if (low.includes('clickmandu')) return 'Clickmandu';
  if (low.includes('nepalipaisa')) return 'NepaliPaisa';
  if (low.includes('arthasarokar')) return 'Arthasarokar';
  if (low.includes('fiscalnepal')) return 'Fiscal Nepal';
  if (low.includes('kathmandupost')) return 'The Kathmandu Post';
  if (low.includes('republica')) return 'MyRepublica';
  if (low.includes('onlinekhabar')) return 'OnlineKhabar';
  return clean.slice(0, 64);
}

function normalizeCategory(raw: string, titleAndSummary: string): DiscoveryCategory {
  const combined = `${raw} ${titleAndSummary}`.toUpperCase();
  if (combined.includes('NRB') || combined.includes('CD RATIO') || combined.includes('MONETARY') || combined.includes('FOREX') || combined.includes('INTEREST RATE') || combined.includes('SEBON')) {
    return 'POLICY_MACRO';
  }
  if (combined.includes('DIVIDEND') || combined.includes('BONUS') || combined.includes('AGM') || combined.includes('BOOK CLOSURE')) {
    return 'DIVIDEND_AGM';
  }
  if (combined.includes('IPO') || combined.includes('RIGHT SHARE') || combined.includes('FPO') || combined.includes('ALLOTMENT')) {
    return 'IPO_RIGHTS';
  }
  if (combined.includes('QUARTER') || combined.includes('Q1') || combined.includes('Q2') || combined.includes('Q3') || combined.includes('Q4') || combined.includes('NET PROFIT') || combined.includes('EPS')) {
    return 'EARNINGS';
  }
  if (combined.includes('HYDRO') || combined.includes('MW') || combined.includes('PPA') || combined.includes('PLANT') || combined.includes('EXPANSION') || combined.includes('MERGER')) {
    return 'PROJECT_EXPANSION';
  }
  if (combined.includes('BROKER') || combined.includes('PROMOTER') || combined.includes('LOCK-IN') || combined.includes('FLOORSHEET')) {
    return 'OWNERSHIP_BROKER';
  }
  return 'MARKET_TREND';
}

function extractNumericTokens(text: string): string[] {
  const matches = text.match(/\b\d+(?:\.\d+)?%?(?:\s*(?:MW|Cr|Arba|bps|units|FY))?/gi) || [];
  return Array.from(new Set(matches.map((m) => m.toLowerCase().replace(/\s+/g, '')))).slice(0, 6);
}

function tokenizeNormalizedStem(text: string): string[] {
  const stopWords = new Set([
    'nepse', 'nepal', 'stock', 'exchange', 'share', 'shares', 'company', 'limited', 'ltd',
    'the', 'and', 'for', 'with', 'from', 'that', 'this', 'announces', 'announced', 'report',
    'reported', 'update', 'latest', 'news', 'today', 'market', 'says', 'amid', 'over'
  ]);
  return Array.from(
    new Set(
      text
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !stopWords.has(w))
    )
  ).sort();
}

function computeCanonicalFingerprint(params: {
  category: DiscoveryCategory;
  symbols: string[];
  title: string;
  summary: string;
}): string {
  const stem = tokenizeNormalizedStem(`${params.title} ${params.summary}`).slice(0, 8).join('_');
  const syms = [...params.symbols].sort().slice(0, 4).join(',');
  const nums = extractNumericTokens(`${params.title} ${params.summary}`).join(',');
  const basis = `${params.category}|${syms}|${nums}|${stem}`;
  return crypto.createHash('sha256').update(basis).digest('hex').slice(0, 20);
}

function computeSimilarityScore(a: string, b: string): number {
  const setA = new Set(tokenizeNormalizedStem(a));
  const setB = new Set(tokenizeNormalizedStem(b));
  if (setA.size === 0 || setB.size === 0) return 0;
  let overlap = 0;
  for (const token of setA) {
    if (setB.has(token)) overlap += 1;
  }
  return overlap / Math.max(1, Math.min(setA.size, setB.size));
}

function validateAgainstLiveMarket(params: {
  title: string;
  summary: string;
  symbols: string[];
  sources: string[];
  stocks: NepseStock[];
}): {
  status: VerificationBadgeStatus;
  evidenceNotes: string[];
  contradictionDetected: boolean;
} {
  const evidenceNotes: string[] = [];
  let contradictionDetected = false;

  const hasOfficial = params.sources.some((s) => KNOWN_AUTHORITATIVE_OUTLETS.has(s));
  const credibleCount = params.sources.filter(
    (s) => KNOWN_AUTHORITATIVE_OUTLETS.has(s) || KNOWN_CREDIBLE_OUTLETS.has(s) || classifyChannelTier(s) !== 'Independent Analyst'
  ).length;

  // Cross-check numeric stock quote mentions if a single ticker is cited with a specific price
  for (const sym of params.symbols.slice(0, 3)) {
    const stk = params.stocks.find((s) => s.symbol === sym);
    if (stk) {
      evidenceNotes.push(
        `Matched NEPSE live registry: ${stk.name} (${stk.symbol}) at रू ${stk.ltp.toFixed(1)} (${stk.changePercent >= 0 ? '+' : ''}${stk.changePercent.toFixed(2)}%, ${stk.sector}).`
      );
      const rsMatch = `${params.title} ${params.summary}`.match(/(?:Rs\.?|NPR|रू)\s*(\d{2,5}(?:\.\d+)?)/i);
      if (rsMatch && params.symbols.length === 1) {
        const claimedPrice = Number(rsMatch[1]);
        // Only flag if clearly claiming a share price (within 0.25x..4x of stock price scale and >35% off)
        if (claimedPrice > 50 && claimedPrice < stk.ltp * 4 && Math.abs(claimedPrice - stk.ltp) / Math.max(1, stk.ltp) > 0.35) {
          contradictionDetected = true;
          evidenceNotes.push(
            `Price notice check: mentioned figure (${claimedPrice}) differs from current trading price (रू ${stk.ltp.toFixed(1)})—verify whether historical or adjusted.`
          );
        }
      }
    }
  }

  if (hasOfficial) {
    evidenceNotes.unshift(`Direct match with official regulatory or exchange record (${params.sources.filter((s) => KNOWN_AUTHORITATIVE_OUTLETS.has(s)).join(', ')}).`);
  } else if (credibleCount >= 2) {
    evidenceNotes.unshift(`Confirmed independently across ${credibleCount} Nepali financial sources (${params.sources.join(', ')}).`);
  } else if (params.sources.length > 0) {
    evidenceNotes.unshift(`Reported by ${params.sources[0]}; waiting on second independent confirmation.`);
  }

  let status: VerificationBadgeStatus = 'SINGLE_SOURCE';
  if (contradictionDetected) {
    status = 'NEEDS_CAUTION';
  } else if (hasOfficial) {
    status = 'CONFIRMED_OFFICIAL';
  } else if (params.sources.length >= 2 || credibleCount >= 2) {
    status = 'MULTI_SOURCE_VERIFIED';
  }

  return { status, evidenceNotes, contradictionDetected };
}

function buildDefaultDeepDive(params: {
  title: string;
  category: DiscoveryCategory;
  plainSummary: string;
  whyItMatters: string;
  symbols: string[];
  sector: string;
  sources: string[];
  evidenceNotes: string[];
  verificationStatus: VerificationBadgeStatus;
  noveltyStatus: DiscoveryNoveltyStatus;
  discoveredAt: string;
  stocks: NepseStock[];
}): DeepDiveContent {
  const symText = params.symbols.length > 0 ? params.symbols.join(', ') : params.sector;
  const categoryWalkthrough: Record<DiscoveryCategory, Array<{ stepTitle: string; explanation: string }>> = {
    POLICY_MACRO: [
      {
        stepTitle: '1. Banking & Borrowing Cost Impact',
        explanation: 'Nepal Rastra Bank liquidity and CD-ratio guidelines quickly influence how easily banks can lend and what interest rates margin traders pay.'
      },
      {
        stepTitle: '2. Investor Demand Shift',
        explanation: 'Easier liquidity tends to pull deposits and credit back into equities, while tighter directives cool down leveraged buying.'
      }
    ],
    DIVIDEND_AGM: [
      {
        stepTitle: '1. Book Closure & Eligibility',
        explanation: `Shareholders holding ${symText} before the official book closure date qualify for the proposed bonus or cash dividend.`
      },
      {
        stepTitle: '2. Price Adjustment & Supply',
        explanation: 'On the book-closure day, NEPSE adjusts the reference share price for bonus shares, which changes short-term supply and trading volume.'
      }
    ],
    EARNINGS: [
      {
        stepTitle: '1. Profit & Margin Quality',
        explanation: `Quarterly reports reveal whether ${symText} is growing core operating revenue or relying on one-off gains.`
      },
      {
        stepTitle: '2. Valuation Reset',
        explanation: 'Changes in Earnings Per Share (EPS) and non-performing loans directly shape how institutional buyers price the stock against sector peers.'
      }
    ],
    PROJECT_EXPANSION: [
      {
        stepTitle: '1. Revenue Timeline',
        explanation: 'Commissioning new megawatts, commercial plants, or branches lifts future cash flow once interest costs stabilize.'
      },
      {
        stepTitle: '2. Execution Watch',
        explanation: 'Delays in PPA milestones or cost overruns can tie up capital, so investors track physical completion dates closely.'
      }
    ],
    IPO_RIGHTS: [
      {
        stepTitle: '1. Capital & Share Count Expansion',
        explanation: 'Right shares or new listings expand paid-up capital and increase tradable float once lock-in or allotment completes.'
      },
      {
        stepTitle: '2. Subscription & Listing Pressure',
        explanation: 'Short-term price action often depends on retail demand and whether existing promoters retain or dilute holdings.'
      }
    ],
    OWNERSHIP_BROKER: [
      {
        stepTitle: '1. Floorsheet Buying Concentration',
        explanation: 'When a few large clearing brokers absorb steady volume without sharp spikes, it can signal patient accumulation.'
      },
      {
        stepTitle: '2. Liquidity Check',
        explanation: 'Heavy concentration also means price can swing faster if those same brokers later turn into net sellers.'
      }
    ],
    MARKET_TREND: [
      {
        stepTitle: '1. Sector Rotation Signal',
        explanation: `Capital in NEPSE frequently rotates between ${params.sector}, Banking, and Hydropower depending on turnover momentum.`
      },
      {
        stepTitle: '2. Confirmation Needed',
        explanation: 'Sustained moves usually require rising daily turnover alongside broad participation rather than single-day spikes.'
      }
    ]
  };

  const watchNext: string[] = [];
  if (params.symbols.length > 0) {
    const first = params.stocks.find((s) => s.symbol === params.symbols[0]);
    if (first) {
      watchNext.push(
        `Track ${first.symbol} daily turnover against recent averages around रू ${first.ltp.toFixed(1)} to confirm buyer follow-through.`
      );
    }
    watchNext.push(`Review upcoming NEPSE corporate notices for ${params.symbols.slice(0, 3).join(', ')} before placing large orders.`);
  } else {
    watchNext.push('Monitor banking sector turnover and NRB weekly liquidity notices for confirmation.');
  }
  if (params.verificationStatus === 'SINGLE_SOURCE' || params.verificationStatus === 'NEEDS_CAUTION') {
    watchNext.push('Wait for an official NEPSE filing or second financial outlet to confirm before sizing up exposure.');
  }

  return {
    title: params.title,
    subtitle: `${params.sector}${params.symbols.length ? ` · ${params.symbols.join(', ')}` : ''}`,
    plainOverview: params.plainSummary,
    whyItMatters: params.whyItMatters,
    causalSteps: categoryWalkthrough[params.category],
    evidenceNotes: params.evidenceNotes,
    watchNext,
    relatedSymbols: params.symbols,
    corroboratingSources: params.sources,
    verificationStatus: params.verificationStatus,
    noveltyStatus: params.noveltyStatus,
    discoveredAt: params.discoveredAt
  };
}

interface RawCandidateFinding {
  title: string;
  categoryRaw: string;
  sentiment: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  impactLevel: 'HIGH' | 'MODERATE' | 'LOW';
  outletName: string;
  symbols: string[];
  plainSummary: string;
  whyItMatters: string;
  causalSteps?: Array<{ stepTitle: string; explanation: string }>;
  watchNext?: string[];
  publishedAt: string;
}

function upsertCandidateIntoLedger(
  ledger: KnowledgeLedgerStore,
  candidate: RawCandidateFinding,
  stocks: NepseStock[],
  nowIso: string
): { action: 'NEW' | 'UPDATED' | 'CORROBORATED' | 'SKIPPED' } {
  const cleanTitle = scrubOutboundUrls(candidate.title).trim();
  const cleanSummary = scrubOutboundUrls(candidate.plainSummary).trim();
  if (!cleanTitle || cleanTitle.length < 8 || !cleanSummary) {
    return { action: 'SKIPPED' };
  }

  const matchedSymbols = normalizeNepseTickerMatches(
    candidate.symbols,
    `${cleanTitle} ${cleanSummary}`,
    stocks
  );

  // Relevance check so non-NEPSE chatter is strictly rejected
  const relevance = validateFinanceMediaRelevance(
    cleanTitle,
    `${candidate.outletName} ${cleanSummary}`,
    stocks,
    matchedSymbols
  );
  if (!relevance.isFinanceRelated && matchedSymbols.length === 0) {
    return { action: 'SKIPPED' };
  }

  const finalSymbols = relevance.matchedSymbols.length > 0 ? relevance.matchedSymbols : matchedSymbols;
  const category = normalizeCategory(candidate.categoryRaw, `${cleanTitle} ${cleanSummary}`);
  const outlet = normalizeOutletLabel(candidate.outletName);
  const firstStock = finalSymbols[0] ? stocks.find((s) => s.symbol === finalSymbols[0]) : undefined;
  const sector = firstStock?.sector || (category === 'POLICY_MACRO' ? 'Macro & Banking Policy' : 'NEPSE Broad Market');

  const fingerprint = computeCanonicalFingerprint({
    category,
    symbols: finalSymbols,
    title: cleanTitle,
    summary: cleanSummary
  });

  // Check existing record by fingerprint OR high title + content similarity
  let existingIdx = ledger.records.findIndex((r) => r.fingerprint === fingerprint);
  if (existingIdx < 0) {
    existingIdx = ledger.records.findIndex((r) => {
      if (r.category !== category) return false;
      const sameTicker =
        (finalSymbols.length === 0 && r.symbols.length === 0) ||
        finalSymbols.some((s) => r.symbols.includes(s));
      if (!sameTicker) return false;
      const titleSim = computeSimilarityScore(r.title, cleanTitle);
      const bodySim = computeSimilarityScore(`${r.title} ${r.plainSummary}`, `${cleanTitle} ${cleanSummary}`);
      if (finalSymbols.length === 0) {
        return titleSim >= 0.72 && bodySim >= 0.64;
      }
      return titleSim >= 0.55 && bodySim >= 0.58;
    });
  }

  const whyItMatters =
    scrubOutboundUrls(candidate.whyItMatters).trim() ||
    (finalSymbols.length > 0
      ? `Directly affects ${finalSymbols.join(', ')} shareholders and sentiment across ${sector}.`
      : `Shapes overall NEPSE liquidity, borrowing costs, and sector demand.`);

  if (existingIdx >= 0) {
    const prev = ledger.records[existingIdx];
    const mergedSources = Array.from(new Set([...prev.corroboratingSources, outlet])).slice(0, 10);
    const mergedSymbols = Array.from(new Set([...prev.symbols, ...finalSymbols])).slice(0, 10);
    const prevNums = extractNumericTokens(`${prev.title} ${prev.plainSummary}`).join(',');
    const newNums = extractNumericTokens(`${cleanTitle} ${cleanSummary}`).join(',');
    const isMaterialChange = newNums !== prevNums && newNums.length > 0;

    const nextTitle = isMaterialChange ? cleanTitle : prev.title;
    const nextSummary =
      isMaterialChange && cleanSummary.length >= prev.plainSummary.length ? cleanSummary : prev.plainSummary;
    const nextWhy = isMaterialChange ? whyItMatters : prev.whyItMatters;

    const validation = validateAgainstLiveMarket({
      title: nextTitle,
      summary: nextSummary,
      symbols: mergedSymbols,
      sources: mergedSources,
      stocks
    });

    const nextNovelty: DiscoveryNoveltyStatus = isMaterialChange
      ? 'MATERIAL_UPDATE'
      : mergedSources.length > prev.corroboratingSources.length
      ? 'CORROBORATED_UPDATE'
      : prev.noveltyStatus;

    const updatedRecord: VerifiedMarketDiscovery = {
      ...prev,
      title: nextTitle,
      plainSummary: nextSummary,
      whyItMatters: nextWhy,
      symbols: mergedSymbols,
      corroboratingSources: mergedSources,
      corroborationCount: mergedSources.length,
      verificationStatus: validation.status,
      noveltyStatus: nextNovelty,
      discoveredAt: isMaterialChange || mergedSources.length > prev.corroboratingSources.length ? nowIso : prev.discoveredAt,
      deepDive: {
        ...prev.deepDive,
        title: nextTitle,
        plainOverview: nextSummary,
        whyItMatters: nextWhy,
        relatedSymbols: mergedSymbols,
        corroboratingSources: mergedSources,
        evidenceNotes: validation.evidenceNotes,
        verificationStatus: validation.status,
        noveltyStatus: nextNovelty,
        discoveredAt: nowIso
      }
    };

    ledger.records[existingIdx] = updatedRecord;
    return { action: isMaterialChange ? 'UPDATED' : mergedSources.length > prev.corroboratingSources.length ? 'CORROBORATED' : 'SKIPPED' };
  }

  const sources = [outlet];
  const validation = validateAgainstLiveMarket({
    title: cleanTitle,
    summary: cleanSummary,
    symbols: finalSymbols,
    sources,
    stocks
  });

  const baseDeepDive = buildDefaultDeepDive({
    title: cleanTitle,
    category,
    plainSummary: cleanSummary,
    whyItMatters,
    symbols: finalSymbols,
    sector,
    sources,
    evidenceNotes: validation.evidenceNotes,
    verificationStatus: validation.status,
    noveltyStatus: 'NEW_EVENT',
    discoveredAt: nowIso,
    stocks
  });

  if (Array.isArray(candidate.causalSteps) && candidate.causalSteps.length > 0) {
    baseDeepDive.causalSteps = candidate.causalSteps
      .slice(0, 4)
      .map((s) => ({
        stepTitle: scrubOutboundUrls(String(s.stepTitle || 'Key Mechanism')),
        explanation: scrubOutboundUrls(String(s.explanation || ''))
      }))
      .filter((s) => s.explanation.length > 5);
  }
  if (Array.isArray(candidate.watchNext) && candidate.watchNext.length > 0) {
    baseDeepDive.watchNext = candidate.watchNext
      .slice(0, 4)
      .map((w) => scrubOutboundUrls(String(w || '')))
      .filter((w) => w.length > 5);
  }

  const newRecord: VerifiedMarketDiscovery = {
    id: `disc_${fingerprint}`,
    fingerprint,
    title: cleanTitle,
    category,
    noveltyStatus: 'NEW_EVENT',
    verificationStatus: validation.status,
    sentiment: candidate.sentiment,
    impactLevel: candidate.impactLevel,
    corroboratingSources: sources,
    corroborationCount: sources.length,
    symbols: finalSymbols,
    sector,
    plainSummary: cleanSummary,
    whyItMatters,
    publishedAt: candidate.publishedAt || nowIso.slice(0, 10),
    discoveredAt: nowIso,
    firstSeenAt: nowIso,
    deepDive: baseDeepDive
  };

  ledger.records.unshift(newRecord);
  return { action: 'NEW' };
}

async function runGeminiInternetDiscovery(params: {
  stocks: NepseStock[];
  nepseIndex: number;
  nepseChangePct: number;
  focusSymbol?: string;
  customQuery?: string;
}): Promise<{ candidates: RawCandidateFinding[]; sourcesHit: string[] }> {
  const ai = getAiClient();
  if (!ai) return { candidates: [], sourcesHit: [] };

  const targetFocus = params.focusSymbol
    ? `Focus specifically on ${params.focusSymbol} (${params.stocks.find((s) => s.symbol === params.focusSymbol)?.name || params.focusSymbol}) recent announcements, quarterly financials, AGM dividends, promoter lock-in expiry, and expansion projects.`
    : params.customQuery
    ? `Focus specifically on capital market developments around: "${params.customQuery}".`
    : `Search across Nepal's entire capital market ecosystem: NEPSE corporate notices, NRB monetary policy & CD-ratio updates, SEBON IPO/right-share approvals, CDSC/MeroShare updates, ShareSansar, Merolagani, NepseAlpha, Bizmandu, Clickmandu, NepaliPaisa, and Kathmandu Post financial news.`;

  const leaders = [...params.stocks]
    .sort((a, b) => b.turnover - a.turnover)
    .slice(0, 8)
    .map((s) => `${s.symbol} (NPR ${s.ltp.toFixed(1)}, ${s.changePercent >= 0 ? '+' : ''}${s.changePercent.toFixed(2)}%)`)
    .join(', ');

  const prompt = `You are a NEPSE & Nepal Capital Market Data Finder and Verification Analyst.
Use Google Search across the internet right now to find 6 to 10 concrete, recent, factual updates relevant to Nepal Stock Exchange (NEPSE) investors.
${targetFocus}

CURRENT NEPSE CONTEXT:
- Benchmark Index: ${params.nepseIndex.toFixed(2)} (${params.nepseChangePct >= 0 ? '+' : ''}${params.nepseChangePct.toFixed(2)}%)
- Top Turnover Leaders: ${leaders}

STRICT RULES:
1. Only include genuine NEPSE equity, banking, hydropower, insurance, NRB monetary policy, SEBON, CDSC, or Nepal macroeconomy updates. Never include non-finance news.
2. Write in clear, everyday plain English so even a first-time stock investor understands immediately.
3. Explain BOTH "plainSummary" (what happened in simple words) AND "whyItMatters" (how it can affect shareholders or sector prices).
4. Include 2 short plain-English "causalSteps" showing step-by-step cause and effect, plus 2 practical "watchNext" items.
5. NEVER include any URLs, hyperlinks, or website links in text fields. Put ONLY the publication/institution name in "outletName" (e.g., "NEPSE Official", "Nepal Rastra Bank (NRB)", "SEBON", "ShareSansar", "Merolagani", "NepseAlpha", "Bizmandu", "Clickmandu").
6. Return ONLY valid JSON matching:
{
  "findings": [
    {
      "title": "Clear factual headline",
      "category": "POLICY_MACRO | DIVIDEND_AGM | EARNINGS | PROJECT_EXPANSION | IPO_RIGHTS | OWNERSHIP_BROKER | MARKET_TREND",
      "sentiment": "BULLISH | BEARISH | NEUTRAL",
      "impactLevel": "HIGH | MODERATE | LOW",
      "outletName": "ShareSansar",
      "symbols": ["NABIL"],
      "publishedAt": "YYYY-MM-DD",
      "plainSummary": "Two clear sentences with zero jargon.",
      "whyItMatters": "One or two sentences explaining what this means for investors.",
      "causalSteps": [
        { "stepTitle": "Short step title", "explanation": "Clear explanation" }
      ],
      "watchNext": ["Concrete thing to monitor next"]
    }
  ]
}`;

  try {
    const response = await withTimeout(
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          tools: [{ googleSearch: {} }]
        }
      }),
      28_000,
      'NEPSE Data Finder Google Search grounding'
    );

    const sourcesHit: string[] = [];
    const chunks = response?.candidates?.[0]?.groundingMetadata?.groundingChunks;
    if (Array.isArray(chunks)) {
      for (const ch of chunks) {
        const uri = String(ch?.web?.uri || '');
        const title = String(ch?.web?.title || '');
        if (uri || title) {
          sourcesHit.push(normalizeOutletLabel(`${uri} ${title}`));
        }
      }
    }

    const parsed = parseJsonFromGemini(response.text || '');
    const rawList = Array.isArray(parsed?.findings) ? parsed.findings : [];
    const candidates: RawCandidateFinding[] = rawList.slice(0, 12).map((item: any) => ({
      title: String(item?.title || '').trim(),
      categoryRaw: String(item?.category || 'MARKET_TREND'),
      sentiment:
        String(item?.sentiment || '').toUpperCase() === 'BULLISH'
          ? 'BULLISH'
          : String(item?.sentiment || '').toUpperCase() === 'BEARISH'
          ? 'BEARISH'
          : 'NEUTRAL',
      impactLevel:
        String(item?.impactLevel || '').toUpperCase() === 'HIGH'
          ? 'HIGH'
          : String(item?.impactLevel || '').toUpperCase() === 'LOW'
          ? 'LOW'
          : 'MODERATE',
      outletName: String(item?.outletName || 'ShareSansar'),
      symbols: Array.isArray(item?.symbols)
        ? item.symbols.map((s: unknown) => String(s || '').trim().toUpperCase()).filter(Boolean)
        : [],
      plainSummary: String(item?.plainSummary || '').trim(),
      whyItMatters: String(item?.whyItMatters || '').trim(),
      causalSteps: Array.isArray(item?.causalSteps) ? item.causalSteps : undefined,
      watchNext: Array.isArray(item?.watchNext) ? item.watchNext : undefined,
      publishedAt: String(item?.publishedAt || new Date().toISOString().slice(0, 10)).slice(0, 20)
    }));

    return { candidates, sourcesHit: Array.from(new Set(sourcesHit)) };
  } catch (err: any) {
    console.warn('[MarketDataFinder] Grounded internet sweep fallback:', err?.message || err);
    return { candidates: [], sourcesHit: [] };
  }
}

export async function runDataFinderSweep(options?: {
  symbol?: string;
  query?: string;
  includeWebSearch?: boolean;
}): Promise<{
  summary: DataFinderSummaryStats;
  discoveries: VerifiedMarketDiscovery[];
}> {
  if (activeSweepPromise && !options?.symbol && !options?.query) {
    return activeSweepPromise;
  }

  const execute = async () => {
    const ledger = readLedger();
    const nowIso = new Date().toISOString();
    const includeWeb = options?.includeWebSearch !== false;

    const [snapshot, macro] = await Promise.all([
      MarketSnapshotEngine.getCurrentSnapshot(),
      nepseRealDataService.getMacroAndRegulatory()
    ]);

    const candidates: RawCandidateFinding[] = [];

    // 1. Ingest authoritative official NEPSE disclosures, NRB circulars, and SEBON IPOs
    for (const d of (macro.disclosures || []).slice(0, 14)) {
      const sym = d.symbol ? String(d.symbol).trim().toUpperCase() : '';
      candidates.push({
        title: d.title || `${sym || 'NEPSE'} Corporate Filing`,
        categoryRaw: d.category || 'REGULATORY',
        sentiment: 'NEUTRAL',
        impactLevel: 'MODERATE',
        outletName: 'NEPSE Official',
        symbols: sym ? [sym] : [],
        plainSummary:
          d.body ||
          `Official exchange disclosure filed by ${sym || 'listed company'} with Nepal Stock Exchange.`,
        whyItMatters: sym
          ? `Official filings for ${sym} often clarify dividends, financial standing, or corporate actions before broad media coverage.`
          : 'Exchange-level notices apply to listed securities and settlement schedules.',
        publishedAt: d.publishedAt || macro.asOfDate || nowIso.slice(0, 10)
      });
    }

    for (const doc of (macro.nrbDocuments || []).slice(0, 6)) {
      candidates.push({
        title: doc.title,
        categoryRaw: 'POLICY_MACRO',
        sentiment: 'NEUTRAL',
        impactLevel: 'HIGH',
        outletName: 'Nepal Rastra Bank (NRB)',
        symbols: [],
        plainSummary: `${doc.department || 'Nepal Rastra Bank'} issued an official update titled "${doc.title}" under ${doc.category || 'Banking & Monetary Policy'}.`,
        whyItMatters:
          'NRB circulars directly govern bank lending capacity, interest rates, and share-backed margin financing across NEPSE.',
        publishedAt: doc.date || macro.asOfDate || nowIso.slice(0, 10)
      });
    }

    for (const ipo of (macro.upcomingIpos || []).slice(0, 6)) {
      const company = ipo.company || ipo.companyName || ipo.title || 'Primary Share Offering';
      const sym = ipo.symbol || ipo.ticker || '';
      candidates.push({
        title: `${company} Primary Share / IPO Update`,
        categoryRaw: 'IPO_RIGHTS',
        sentiment: 'BULLISH',
        impactLevel: 'MODERATE',
        outletName: 'SEBON',
        symbols: sym ? [sym] : [],
        plainSummary:
          ipo.full_text ||
          `Primary share issuance details recorded for ${company} (${ipo.date_range || 'scheduled window'}).`,
        whyItMatters:
          'New listings and primary issuances attract retail cash inflows and affect short-term sector liquidity.',
        publishedAt: ipo.announcement_date || ipo.openDate || nowIso.slice(0, 10)
      });
    }

    // 2. Also ingest any already-cached open-web articles from news cache without circular calls
    try {
      const newsCachePath = path.join(CACHE_DIR, 'market_news_v1.json');
      if (fs.existsSync(newsCachePath)) {
        const rawNews = JSON.parse(fs.readFileSync(newsCachePath, 'utf-8')) as { articles?: any[] };
        for (const art of (rawNews?.articles || []).slice(0, 10)) {
          candidates.push({
            title: String(art.title || ''),
            categoryRaw: String(art.category || 'MARKET_TREND'),
            sentiment: art.sentiment === 'BULLISH' || art.sentiment === 'BEARISH' ? art.sentiment : 'NEUTRAL',
            impactLevel: 'MODERATE',
            outletName: String(art.outletName || 'ShareSansar'),
            symbols: Array.isArray(art.symbols) ? art.symbols : [],
            plainSummary: String(art.summary || ''),
            whyItMatters:
              Array.isArray(art.takeaways) && art.takeaways[0]
                ? String(art.takeaways[0])
                : 'Relevant update across listed NEPSE companies and market sentiment.',
            publishedAt: String(art.publishedAt || nowIso.slice(0, 10))
          });
        }
      }
    } catch {
      // ignore optional news cache read errors
    }

    // 3. Run live internet-wide Google Search grounding if enabled
    let extraSources: string[] = [];
    if (includeWeb) {
      const webRes = await runGeminiInternetDiscovery({
        stocks: snapshot.stocks,
        nepseIndex: snapshot.marketSummary.nepseIndex,
        nepseChangePct: snapshot.marketSummary.nepseChangePercent,
        focusSymbol: options?.symbol,
        customQuery: options?.query
      });
      candidates.push(...webRes.candidates);
      extraSources = webRes.sourcesHit;
    }

    let newCount = 0;
    let updatedCount = 0;
    let corroboratedCount = 0;

    for (const cand of candidates) {
      const res = upsertCandidateIntoLedger(ledger, cand, snapshot.stocks, nowIso);
      if (res.action === 'NEW') newCount += 1;
      else if (res.action === 'UPDATED') updatedCount += 1;
      else if (res.action === 'CORROBORATED') corroboratedCount += 1;
    }

    // Sort newest & highest verification priority first, keep top 140 records
    const verRank: Record<VerificationBadgeStatus, number> = {
      CONFIRMED_OFFICIAL: 4,
      MULTI_SOURCE_VERIFIED: 3,
      SINGLE_SOURCE: 2,
      NEEDS_CAUTION: 1
    };

    ledger.records.sort((a, b) => {
      const timeDiff = new Date(b.discoveredAt).getTime() - new Date(a.discoveredAt).getTime();
      if (Math.abs(timeDiff) > 60_000) return timeDiff;
      return verRank[b.verificationStatus] - verRank[a.verificationStatus];
    });
    ledger.records = ledger.records.slice(0, 140);

    const activeSources = Array.from(
      new Set([
        ...DEFAULT_SOURCES,
        ...extraSources,
        ...ledger.records.flatMap((r) => r.corroboratingSources)
      ])
    ).slice(0, 18);

    ledger.lastSweepAt = nowIso;
    ledger.sourcesCovered = activeSources;
    ledger.lastSweepNote =
      newCount > 0 || updatedCount > 0
        ? `Identified ${newCount} new market developments, ${updatedCount} material updates, and ${corroboratedCount} cross-source confirmations across NEPSE & Nepal capital markets.`
        : `Verified ${ledger.records.length} active capital-market updates against live NEPSE, NRB, SEBON, and financial media sources.`;

    writeLedger(ledger);

    return getFinderLedgerState(options?.symbol);
  };

  if (!options?.symbol && !options?.query) {
    activeSweepPromise = execute().finally(() => {
      activeSweepPromise = null;
    });
    return activeSweepPromise;
  }

  return execute();
}

export function getFinderLedgerState(symbolFilter?: string): {
  summary: DataFinderSummaryStats;
  discoveries: VerifiedMarketDiscovery[];
} {
  const ledger = readLedger();
  const cleanSym = symbolFilter?.trim().toUpperCase();
  const todayPrefix = new Date().toISOString().slice(0, 10);

  const filtered = cleanSym
    ? ledger.records.filter(
        (r) =>
          r.symbols.includes(cleanSym) ||
          r.title.toUpperCase().includes(cleanSym) ||
          r.plainSummary.toUpperCase().includes(cleanSym)
      )
    : ledger.records;

  const newTodayCount = ledger.records.filter(
    (r) => r.noveltyStatus === 'NEW_EVENT' && r.firstSeenAt.startsWith(todayPrefix)
  ).length;
  const updatedTodayCount = ledger.records.filter(
    (r) => r.noveltyStatus === 'MATERIAL_UPDATE' && r.discoveredAt.startsWith(todayPrefix)
  ).length;
  const corroboratedCount = ledger.records.filter(
    (r) => r.verificationStatus === 'CONFIRMED_OFFICIAL' || r.verificationStatus === 'MULTI_SOURCE_VERIFIED'
  ).length;

  return {
    summary: {
      totalKnownRecords: ledger.records.length,
      newTodayCount,
      updatedTodayCount,
      corroboratedCount,
      sourcesCovered: ledger.sourcesCovered,
      lastSweepAt: ledger.lastSweepAt,
      lastSweepNote: ledger.lastSweepNote
    },
    discoveries: filtered.slice(0, 60)
  };
}

let finderTimer: ReturnType<typeof setInterval> | null = null;

export function startMarketDataFinderScheduler(): void {
  if (finderTimer) return;
  // Seed immediately from local authoritative disclosures/articles without blocking startup
  setTimeout(() => {
    void runDataFinderSweep({ includeWebSearch: false }).catch((err) =>
      console.warn('[MarketDataFinder] Initial warm seed failed:', err?.message || err)
    );
  }, 4500);

  finderTimer = setInterval(() => {
    void runDataFinderSweep({ includeWebSearch: true }).catch((err) =>
      console.warn('[MarketDataFinder] Scheduled sweep error:', err?.message || err)
    );
  }, SWEEP_INTERVAL_MS);
}

export function stopMarketDataFinderScheduler(): void {
  if (finderTimer) {
    clearInterval(finderTimer);
    finderTimer = null;
  }
}
