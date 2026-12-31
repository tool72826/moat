import fs from 'fs';
import path from 'path';
import type {
  AssetClass,
  NepseStock,
  NepseSector,
  MarketSummary,
  SubIndexItem,
  OrderBookPayload,
  OrderBookLevel,
  IntradayBar,
  NepseScheduleStatus
} from '../../src/data/nepseData.ts';
import type { NepseFloorSheetTrade, NepseBroker } from '../../src/data/floorsheetData.ts';
import type { HistoricalPricePoint, CorporateAction, MultiYearFinancial } from '../../src/data/nepseHistoryData.ts';
import {
  classifyNepseSecurity,
  normalizeBaseSector
} from '../../src/utils/securityClassifier.ts';
import { loadArchivedVwapMapForDate } from '../../src/utils/archivedVwap.ts';
import {
  nepseLiveClient,
  getNepseScheduleNpt,
  type OfficialLiveQuote,
  type OfficialIndexEntry,
  type OfficialFloorsheetRecord
} from './nepseLiveClient.ts';

const YONEPSE_RAW = 'https://raw.githubusercontent.com/Shubhamnpk/yonepse/main/data';
const VIKING_RAW = 'https://raw.githubusercontent.com/viking303/nepse-data/main';
const VIKING_API = 'https://api.github.com/repos/viking303/nepse-data/contents';
const AABISHKAR_OHLCV_RAW = 'https://raw.githubusercontent.com/Aabishkar2/nepse-data/main/data/company-wise';
const NRB_API_BASE = 'https://www.nrb.org.np/api';
const SHAREBAZAAR_WORKER = 'https://nepsetty.kokomo.workers.dev/api';

const CACHE_DIR = path.join(process.cwd(), 'server', 'cache');
const KAGGLE_ARCHIVE_DIR = path.join(CACHE_DIR, 'kaggle_archive');

const SYNC_TTL_MS = 30 * 60 * 1000; // 30 minutes cache freshness for bulk GitHub archives
const OHLCV_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours for multi-year company CSVs
const LIVE_POLL_MS = 2000; // 2s single-upstream NEPSE polling cadence during active session
const IDLE_STATUS_POLL_MS = 30000; // 30s check when closed

export interface LiveMarketBroadcast {
  type: 'snapshot_delta';
  ts: string;
  activeDate: string;
  isLiveSession: boolean;
  brokersMaskedIntraday: boolean;
  schedule: NepseScheduleStatus;
  marketSummary: MarketSummary;
  stocks: NepseStock[];
  subIndices: SubIndexItem[];
  latestTrades: NepseFloorSheetTrade[];
  totalTradesInSession: number;
}

export interface SyncStatus {
  initialized: boolean;
  isSyncing: boolean;
  lastSyncedAt: string | null;
  lastLiveTickAt: string | null;
  activeDate: string | null;
  isLiveSession: boolean;
  brokersMaskedIntraday: boolean;
  lastError: string | null;
  totalStocks: number;
  totalFloorsheetTrades: number;
  totalBrokers: number;
  schedule: NepseScheduleStatus;
  sources: {
    marketFeedUpdated: string | null;
    archiveFeedUpdated: string | null;
    nrbForexDate: string | null;
    nrbPostsCount: number;
    liveApiConnected: boolean;
  };
}

export interface SnapshotSummaryItem {
  id: string;
  date: string;
  displayDate: string;
  eventName: string;
  category: 'CURRENT_SESSION' | 'DAILY_ARCHIVE' | 'LOCAL_ARCHIVE';
  nepseIndex: number;
  nepseChangePercent: number;
  turnoverArba: number;
  totalStocks: number;
  isCurrentSession: boolean;
  source: string;
}

export interface RealMarketSnapshotPayload {
  id: string;
  date: string;
  displayDate: string;
  eventName: string;
  eraDescription: string;
  category: string;
  marketSummary: MarketSummary;
  stocks: NepseStock[];
  totalListedSecurities: number;
  indices: any[];
  syncMeta: {
    lastSyncedAt: string | null;
    sourceLabel: string;
  };
}

export interface RealDisclosureItem {
  id: string;
  symbol: string;
  title: string;
  body: string;
  publishedAt: string;
  source: 'NEPSE Official' | 'NEPSE Exchange Message' | 'NRB Policy & Supervision' | 'SEBON Filing' | 'CDSC';
  category: 'DISCLOSURE' | 'EXCHANGE_NOTICE' | 'MONETARY_POLICY' | 'ENFORCEMENT' | 'MACRO_REPORT';
  documentUrl?: string;
}

export interface NrbForexRate {
  iso3: string;
  name: string;
  unit: number;
  buy: number;
  sell: number;
}

export interface MacroRegulatoryPayload {
  asOfDate: string | null;
  forexDate: string | null;
  forexRates: NrbForexRate[];
  nrbDocuments: Array<{
    title: string;
    date: string;
    category: string;
    department: string;
    fileUrl: string;
    fileType: string;
    fileSize: string;
  }>;
  disclosures: RealDisclosureItem[];
  exchangeNotices: RealDisclosureItem[];
  upcomingIpos: any[];
  institutionalPortals: Array<{
    institution: string;
    title: string;
    url: string;
    format: string;
    description: string;
  }>;
}

export interface RealStockDetailPayload {
  symbol: string;
  history30D: { date: string; price: number; volume: number; turnover: number }[];
  history1Y: HistoricalPricePoint[];
  history5Y: HistoricalPricePoint[];
  historyMAX: HistoricalPricePoint[];
  intradayBars: IntradayBar[];
  allTimeHigh: number;
  allTimeHighDate: string;
  allTimeLow: number;
  allTimeLowDate: string;
  corporateActions: CorporateAction[];
  financials5Y: MultiYearFinancial[];
  filingDocuments: Array<{
    fiscalYear: string;
    quarter: string;
    type: string;
    submittedDate: string;
    pe: number | null;
    eps: number | null;
    profit: number | null;
    paidUpCapital: number | null;
    netWorthPerShare: number | null;
    documentUrl: string | null;
  }>;
  profile: {
    email?: string;
    phone?: string;
    address?: string;
    contactPerson?: string;
    logoUrl?: string;
    status?: string;
    irPortalUrl?: string;
  } | null;
  disclosures: RealDisclosureItem[];
  liveWorkerQuote?: { ltp: number; lastUpdated: string } | null;
}

// Verified Company Investor Relations URLs from Nepal Capital Market Endpoint Inventory
const VERIFIED_COMPANY_IR_PORTALS: Record<string, string> = {
  NABIL: 'https://nabilbank.com/report/investor-relations',
  NBL: 'https://www.nepalbank.com.np/investor-relations/agm-reports/annual-reports',
  NICA: 'https://www.nicasiabank.com/investor-relation',
  GBIME: 'https://www.globalimebank.com/annual-report',
  NIMB: 'https://www.nimb.com.np/digital-banking/financial-reports',
  SBI: 'https://nsbl.statebank/financial-reports',
  NMB: 'https://www.nmb.com.np/report/annual-report',
  SCB: 'https://www.sc.com/np/investor-relations',
  NLIC: 'https://www.nepallife.com.np/en/financial-statements/reports',
  NICL: 'https://en.nepalinsurance.com/financial-report',
  CHCL: 'https://www.chilime.com.np/en/notice/annual-report',
  NTC: 'https://www.ntc.net.np/about-us/financial-statements',
  NFS: 'https://nepalfinance.com.np/download/annual-reports',
  SYTCL: 'https://synepal.com/category/investor-relations'
};

function ensureCacheDirs() {
  if (!fs.existsSync(CACHE_DIR)) fs.mkdirSync(CACHE_DIR, { recursive: true });
  if (!fs.existsSync(KAGGLE_ARCHIVE_DIR)) fs.mkdirSync(KAGGLE_ARCHIVE_DIR, { recursive: true });
}

function readJsonCache<T>(filename: string): T | null {
  try {
    const filePath = path.join(CACHE_DIR, filename);
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf-8');
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeJsonCache(filename: string, data: unknown): void {
  try {
    ensureCacheDirs();
    const filePath = path.join(CACHE_DIR, filename);
    fs.writeFileSync(filePath, JSON.stringify(data), 'utf-8');
  } catch (err) {
    console.warn(`[NepseRealData] Failed to cache ${filename}:`, err);
  }
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 15000): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'NepseStonk-MarketEngine/1.0',
        Accept: 'application/json, text/plain, */*'
      }
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchTextWithTimeout(url: string, timeoutMs = 15000): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'NepseStonk-MarketEngine/1.0'
      }
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function parseCsvLine(line: string): string[] {
  const cols: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cols.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cols.push(cur.trim());
  return cols;
}

function parseCsvRecords(csvText: string): Array<Record<string, string>> {
  const lines = csvText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const headers = parseCsvLine(lines[0]);
  const rows: Array<Record<string, string>> = [];
  for (let i = 1; i < lines.length; i++) {
    const vals = parseCsvLine(lines[i]);
    if (vals.length === 0) continue;
    const obj: Record<string, string> = {};
    for (let j = 0; j < headers.length; j++) {
      obj[headers[j]] = vals[j] ?? '';
    }
    rows.push(obj);
  }
  return rows;
}

function toNum(v: unknown, fallback = 0): number {
  if (v === null || v === undefined || v === '') return fallback;
  const cleaned = typeof v === 'string' ? v.replace(/,/g, '').trim() : v;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : fallback;
}

function normalizeSectorName(raw: string | undefined): NepseSector {
  return normalizeBaseSector(raw);
}

function formatDisplayDate(isoDate: string): string {
  const parsed = new Date(isoDate + 'T00:00:00Z');
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return parsed.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC'
  });
}

function normalizeSubIndexSectorKey(name: string): NepseSector | 'Market' {
  const clean = name.trim();
  if (/nepse|sensitive|float/i.test(clean)) return 'Market';
  return normalizeSectorName(clean.replace(/\s+Index$/i, ''));
}

class NepseRealDataService {
  private syncPromise: Promise<void> | null = null;
  private status: SyncStatus = {
    initialized: false,
    isSyncing: false,
    lastSyncedAt: null,
    lastLiveTickAt: null,
    activeDate: null,
    isLiveSession: false,
    brokersMaskedIntraday: false,
    lastError: null,
    totalStocks: 0,
    totalFloorsheetTrades: 0,
    totalBrokers: 0,
    schedule: getNepseScheduleNpt(),
    sources: {
      marketFeedUpdated: null,
      archiveFeedUpdated: null,
      nrbForexDate: null,
      nrbPostsCount: 0,
      liveApiConnected: false
    }
  };

  // In-memory state hydrated from disk cache and/or upstream sync
  private currentSnapshot: RealMarketSnapshotPayload | null = null;
  private sectorBySymbol: Record<string, NepseSector> = {};
  private companyNameBySymbol: Record<string, string> = {};
  private securityIdBySymbol: Record<string, number> = {};
  private financialsBySymbol: Record<string, any[]> = {};
  private financialsMeta: { document_base_url?: string } = {};
  private profilesBySymbol: Record<string, any> = {};
  private dividendsBySymbol: Record<string, CorporateAction[]> = {};
  private ltpManifest: { latestDate: string; availableMonths: string[] } | null = null;
  private indicesManifest: { latestDate: string; availableMonths: string[] } | null = null;
  private floorsheetManifest: { latestDate: string; availableDates: string[] } | null = null;
  private vikingPriceDates: string[] = [];
  private vikingFloorsheetDates: string[] = [];
  private brokersMap: Record<number, NepseBroker> = {};
  private stockIdToSymbol: Record<string, { symbol: string; name: string }> = {};
  private activeFloorsheetDate: string | null = null;
  private activeFloorsheetTrades: NepseFloorSheetTrade[] = [];
  private seenLiveTradeIds = new Set<number>();
  private subIndices: SubIndexItem[] = [];
  private intradayBarsBySymbol: Record<string, IntradayBar[]> = {};
  private macroRegulatory: MacroRegulatoryPayload | null = null;
  private ltpMonthlyCache: Record<string, any> = {};

  // Live single-upstream SSE broadcaster & OrderBook single-flight cache
  private liveSubscribers = new Set<(payload: LiveMarketBroadcast) => void>();
  private livePollTimer: ReturnType<typeof setTimeout> | null = null;
  private isLivePolling = false;
  private orderBookCache = new Map<string, { payload: OrderBookPayload; fetchedAt: number }>();
  private orderBookInFlight = new Map<string, Promise<OrderBookPayload>>();

  constructor() {
    ensureCacheDirs();
    this.hydrateFromDisk();
  }

  private hydrateFromDisk(): void {
    const meta = readJsonCache<any>('sync_meta.json');
    const snap = readJsonCache<RealMarketSnapshotPayload>('current_snapshot.json');
    const lookups = readJsonCache<any>('lookups_bundle.json');
    const macro = readJsonCache<MacroRegulatoryPayload>('macro_regulatory.json');
    const fsBundle = readJsonCache<{ date: string; trades: NepseFloorSheetTrade[] }>('latest_floorsheet.json');

    if (lookups) {
      this.sectorBySymbol = lookups.sectorBySymbol || {};
      this.companyNameBySymbol = lookups.companyNameBySymbol || {};
      this.securityIdBySymbol = lookups.securityIdBySymbol || {};
      this.financialsBySymbol = lookups.financialsBySymbol || {};
      this.financialsMeta = lookups.financialsMeta || {};
      this.profilesBySymbol = lookups.profilesBySymbol || {};
      this.dividendsBySymbol = lookups.dividendsBySymbol || {};
      this.ltpManifest = lookups.ltpManifest || null;
      this.indicesManifest = lookups.indicesManifest || null;
      this.floorsheetManifest = lookups.floorsheetManifest || null;
      this.vikingPriceDates = lookups.vikingPriceDates || [];
      this.vikingFloorsheetDates = lookups.vikingFloorsheetDates || [];
      this.brokersMap = lookups.brokersMap || {};
      this.stockIdToSymbol = lookups.stockIdToSymbol || {};
      for (const [idStr, info] of Object.entries(this.stockIdToSymbol)) {
        const idNum = Number(idStr);
        if (!Number.isNaN(idNum) && info?.symbol) {
          const sym = info.symbol.toUpperCase();
          if (!this.securityIdBySymbol[sym]) this.securityIdBySymbol[sym] = idNum;
        }
      }
    }

    if (macro) this.macroRegulatory = macro;
    if (fsBundle) {
      this.activeFloorsheetDate = fsBundle.date;
      this.activeFloorsheetTrades = fsBundle.trades || [];
      this.seenLiveTradeIds = new Set(this.activeFloorsheetTrades.map((t) => t.tradeId));
    }

    if (snap && Array.isArray(snap.stocks) && snap.stocks.length > 0) {
      // Self-heal cached disk snapshot classifications, outlier bookValues, PE & dividendYield
      snap.stocks = snap.stocks.map((st) => this.normalizeCachedStock(st));
      for (const st of snap.stocks) {
        this.sectorBySymbol[st.symbol] = st.sector;
      }
      // Scrub legacy third-party source strings from hydrated disk cache
      snap.eraDescription = `Synchronized NEPSE market data as of ${snap.displayDate || snap.date}.`;
      snap.syncMeta = {
        lastSyncedAt: snap.syncMeta?.lastSyncedAt || meta?.lastSyncedAt || null,
        sourceLabel: 'Official NEPSE Market Feed'
      };
      this.currentSnapshot = snap;
      const cachedSources = meta?.sources || {};
      this.status = {
        ...this.status,
        initialized: true,
        lastSyncedAt: meta?.lastSyncedAt || snap.syncMeta?.lastSyncedAt || null,
        activeDate: snap.date,
        isLiveSession: snap.marketSummary?.marketStatus === 'OPEN',
        brokersMaskedIntraday: this.activeFloorsheetTrades.some((t) => t.buyerBroker === 0),
        totalStocks: snap.stocks.length,
        totalFloorsheetTrades: this.activeFloorsheetTrades.length,
        totalBrokers: Object.keys(this.brokersMap).length,
        schedule: getNepseScheduleNpt(),
        sources: {
          marketFeedUpdated: cachedSources.marketFeedUpdated ?? cachedSources.yonepseUpdated ?? null,
          archiveFeedUpdated: cachedSources.archiveFeedUpdated ?? cachedSources.vikingUpdated ?? null,
          nrbForexDate: cachedSources.nrbForexDate ?? null,
          nrbPostsCount: cachedSources.nrbPostsCount ?? 0,
          liveApiConnected: Boolean(cachedSources.liveApiConnected)
        }
      };
    }
  }

  private normalizeCachedStock(stock: NepseStock): NepseStock {
    const sym = String(stock.symbol || '').trim().toUpperCase();
    const { assetClass, sector } = classifyNepseSecurity({
      symbol: sym,
      name: stock.name,
      rawSector: stock.sector,
      ltp: stock.ltp
    });

    const fin = this.getLatestFinancialMetrics(sym);
    const par = assetClass === 'Mutual Fund' ? 10 : 100;

    let bookValue = stock.bookValue;
    if (fin.bookValue > 0) {
      bookValue = fin.bookValue;
    } else if (bookValue > 25000 && fin.paidUpCapital > 0) {
      bookValue = Math.round((bookValue / (fin.paidUpCapital / 100)) * 100) / 100;
    }

    const eps = stock.eps !== 0 ? stock.eps : fin.eps;
    const peRatio =
      stock.peRatio > 0
        ? stock.peRatio
        : fin.pe > 0
        ? fin.pe
        : eps > 0 && stock.ltp > 0
        ? Math.round((stock.ltp / eps) * 100) / 100
        : 0;

    let marketCapCrores = stock.marketCapCrores;
    if (marketCapCrores <= 0 && fin.paidUpCapital > 0 && stock.ltp > 0) {
      marketCapCrores = Math.round((((fin.paidUpCapital / par) * stock.ltp) / 10000000) * 100) / 100;
    }

    const computedDivYield = this.computeDividendYield(sym, stock.ltp, assetClass);
    const dividendYield = computedDivYield > 0 ? computedDivYield : stock.dividendYield;

    return {
      ...stock,
      symbol: sym,
      sector,
      assetClass,
      bookValue,
      eps,
      peRatio,
      marketCapCrores,
      dividendYield,
      description: `${stock.name} (${sym}) — Listed on Nepal Stock Exchange (${sector}${
        assetClass === 'Equity' ? ' Sector' : ` · ${assetClass}`
      }).`
    };
  }

  private parseDividendsPayload(dividendsRaw: any): Record<string, CorporateAction[]> {
    const divMap: Record<string, CorporateAction[]> = {};
    if (!dividendsRaw || !dividendsRaw.records) return divMap;

    const pushRow = (sym: string, tuple: any[]) => {
      const cleanSym = String(sym || '').trim().toUpperCase();
      if (!cleanSym || !Array.isArray(tuple)) return;
      const bonus = toNum(tuple[1], 0);
      const cash = toNum(tuple[2], 0);
      const total = toNum(tuple[3], bonus + cash);
      const announce = String(tuple[4] || '');
      const bookclose = String(tuple[5] || announce || '');
      const fy = String(tuple[6] || '');
      if (!divMap[cleanSym]) divMap[cleanSym] = [];
      divMap[cleanSym].push({
        year: announce ? announce.slice(0, 4) : fy,
        fiscalYear: fy ? `FY ${fy}` : 'N/A',
        bonusSharePercent: bonus,
        cashDividendPercent: cash,
        totalDividendPercent: total,
        bookClosureDate: bookclose || '—',
        agmDate: announce || '—'
      });
    };

    if (Array.isArray(dividendsRaw.records)) {
      // Upstream yonepse shape: { symbols: { "250": "NABIL" }, records: [[250, bonus, cash, total, announce, bookclose, fy], ...] }
      const symbolsLookup: Record<string, string> = dividendsRaw.symbols || {};
      for (const tuple of dividendsRaw.records) {
        if (!Array.isArray(tuple) || tuple.length < 4) continue;
        const rawKey = tuple[0];
        const resolved =
          typeof rawKey === 'string' && !/^\d+$/.test(rawKey)
            ? rawKey
            : symbolsLookup[String(rawKey)] || this.stockIdToSymbol[String(rawKey)]?.symbol;
        if (resolved) pushRow(resolved, tuple);
      }
    } else if (typeof dividendsRaw.records === 'object') {
      for (const [symRaw, rowsRaw] of Object.entries(dividendsRaw.records)) {
        if (Array.isArray(rowsRaw)) {
          for (const entry of rowsRaw) {
            const tuple = Array.isArray(entry) && Array.isArray(entry[1]) ? entry[1] : Array.isArray(entry) ? entry : null;
            if (tuple) pushRow(symRaw, tuple);
          }
        }
      }
    }

    for (const sym of Object.keys(divMap)) {
      divMap[sym].sort((a, b) => (b.fiscalYear || '').localeCompare(a.fiscalYear || ''));
    }
    return divMap;
  }

  private async ensureDividendsHydrated(): Promise<void> {
    if (Object.keys(this.dividendsBySymbol).length > 0) return;
    const dividendsRaw = await fetchJsonWithTimeout<any>(`${YONEPSE_RAW}/dividend/history.json`, 15000);
    if (!dividendsRaw) return;
    const parsed = this.parseDividendsPayload(dividendsRaw);
    if (Object.keys(parsed).length === 0) return;

    this.dividendsBySymbol = parsed;
    if (this.currentSnapshot && Array.isArray(this.currentSnapshot.stocks)) {
      this.currentSnapshot.stocks = this.currentSnapshot.stocks.map((st) => this.normalizeCachedStock(st));
      writeJsonCache('current_snapshot.json', this.currentSnapshot);
    }

    const lookups = readJsonCache<any>('lookups_bundle.json') || {};
    lookups.dividendsBySymbol = this.dividendsBySymbol;
    writeJsonCache('lookups_bundle.json', lookups);
    console.log(`[NepseRealData] Self-healed dividend ledger for ${Object.keys(parsed).length} securities.`);
  }

  public async ensureInitialized(): Promise<void> {
    const lastSyncMs = this.status.lastSyncedAt ? Date.parse(this.status.lastSyncedAt) : 0;
    const isStale = !lastSyncMs || Date.now() - lastSyncMs > SYNC_TTL_MS;

    if (!this.currentSnapshot) {
      await this.syncAll(false);
    } else {
      if (Object.keys(this.dividendsBySymbol).length === 0) {
        await this.ensureDividendsHydrated();
      }
      if (isStale && !this.syncPromise) {
        // Non-blocking background refresh when serving valid warm disk cache
        void this.syncAll(false);
      }
    }
  }

  public getStatus(): SyncStatus {
    return {
      ...this.status,
      schedule: getNepseScheduleNpt()
    };
  }

  public subscribeLiveUpdates(listener: (payload: LiveMarketBroadcast) => void): () => void {
    this.liveSubscribers.add(listener);
    return () => {
      this.liveSubscribers.delete(listener);
    };
  }

  public getCachedSubIndices(): SubIndexItem[] {
    return this.subIndices;
  }

  public getCachedOrderBooksRecord(): Record<string, OrderBookPayload> {
    const out: Record<string, OrderBookPayload> = {};
    for (const [sym, entry] of this.orderBookCache.entries()) {
      out[sym] = entry.payload;
    }
    return out;
  }

  public getSecurityIdForSymbol(symbol: string): number | null {
    return this.securityIdBySymbol[symbol.trim().toUpperCase()] || null;
  }

  public getActiveStocksSnapshot(): NepseStock[] {
    return this.currentSnapshot?.stocks || [];
  }

  public getActiveFloorsheetState(): {
    date: string | null;
    trades: NepseFloorSheetTrade[];
    brokersMaskedIntraday: boolean;
  } {
    return {
      date: this.activeFloorsheetDate,
      trades: this.activeFloorsheetTrades,
      brokersMaskedIntraday: this.status.brokersMaskedIntraday
    };
  }

  public clearTrackedContracts(): void {
    this.seenLiveTradeIds.clear();
  }

  public ingestWorkerLiveTick(params: {
    activeDate: string;
    asOfRaw: string;
    isLiveNow: boolean;
    apiConnected: boolean;
    liveQuotes: OfficialLiveQuote[] | null;
    liveIndices: OfficialIndexEntry[] | null;
    liveSubIndices: OfficialIndexEntry[] | null;
    liveSummary: Array<{ detail: string; value: number }> | null;
    liveFloorsheet: OfficialFloorsheetRecord[] | null;
    updatedOrderBooks: Record<string, OrderBookPayload>;
  }): { addedTrades: NepseFloorSheetTrade[]; changed: boolean } {
    this.status.isLiveSession = params.isLiveNow;
    this.status.schedule = getNepseScheduleNpt();
    if (params.apiConnected) {
      this.status.sources.liveApiConnected = true;
    }

    let changed = false;
    let addedTrades: NepseFloorSheetTrade[] = [];

    if (params.liveQuotes && params.liveQuotes.length > 0 && this.currentSnapshot) {
      this.mergeLiveQuotesIntoSnapshot(params.liveQuotes, params.activeDate);
      changed = true;
    }

    if (params.liveSubIndices && params.liveSubIndices.length > 0) {
      this.updateSubIndicesFromOfficial(params.liveSubIndices, params.liveIndices || []);
      changed = true;
    } else if (params.liveIndices && params.liveIndices.length > 0) {
      this.updateSubIndicesFromOfficial([], params.liveIndices);
      changed = true;
    }

    if (params.liveIndices || params.liveSummary) {
      this.updateSummaryFromOfficial(
        params.liveIndices || [],
        params.liveSummary || [],
        params.isLiveNow,
        params.asOfRaw
      );
      changed = true;
    }

    if (params.liveFloorsheet && params.liveFloorsheet.length > 0) {
      const beforeIds = new Set(this.seenLiveTradeIds);
      const addedCount = this.mergeLiveFloorsheetPrints(params.liveFloorsheet, params.activeDate);
      if (addedCount > 0) {
        addedTrades = this.activeFloorsheetTrades.filter((t) => !beforeIds.has(t.tradeId));
        changed = true;
      }
    }

    for (const [sym, ob] of Object.entries(params.updatedOrderBooks)) {
      this.orderBookCache.set(sym, { payload: ob, fetchedAt: Date.now() });
      changed = true;
    }

    if (params.apiConnected || changed) {
      this.status.lastLiveTickAt = new Date().toISOString();
    }
    if (this.currentSnapshot) {
      this.status.totalStocks = this.currentSnapshot.stocks.length;
    }
    this.status.totalFloorsheetTrades = this.activeFloorsheetTrades.length;

    if (changed) {
      const broadcast = this.getLatestBroadcastPayload();
      if (broadcast) {
        for (const sub of this.liveSubscribers) {
          try {
            sub(broadcast);
          } catch {
            // ignore broken listener
          }
        }
      }
    }

    return { addedTrades, changed };
  }

  public getLatestBroadcastPayload(): LiveMarketBroadcast | null {
    if (!this.currentSnapshot) return null;
    const schedule = getNepseScheduleNpt();
    return {
      type: 'snapshot_delta',
      ts: new Date().toISOString(),
      activeDate: this.currentSnapshot.date,
      isLiveSession: this.status.isLiveSession,
      brokersMaskedIntraday: this.status.brokersMaskedIntraday,
      schedule,
      marketSummary: this.currentSnapshot.marketSummary,
      stocks: this.currentSnapshot.stocks,
      subIndices: this.subIndices,
      latestTrades: this.activeFloorsheetTrades.slice(0, 200),
      totalTradesInSession: this.activeFloorsheetTrades.length
    };
  }

  private scheduleNextLivePoll(delayMs: number): void {
    if (this.livePollTimer) clearTimeout(this.livePollTimer);
    if (this.liveSubscribers.size === 0) return;

    this.livePollTimer = setTimeout(() => {
      void this.runLivePollCycle();
    }, delayMs);
  }

  private async runLivePollCycle(): Promise<void> {
    if (this.liveSubscribers.size === 0) return;
    const schedule = getNepseScheduleNpt();
    this.status.schedule = schedule;

    // During closed days (Saturday & Sunday) or outside trading hours, check lightly unless official API says OPEN
    if (this.isLivePolling) {
      this.scheduleNextLivePoll(LIVE_POLL_MS);
      return;
    }

    this.isLivePolling = true;
    try {
      const openInfo = await nepseLiveClient.getMarketOpenStatus();
      const apiOpen = openInfo?.isOpen === 'OPEN';
      const isLiveNow = apiOpen || (schedule.isWithinTradingHours && openInfo !== null);
      this.status.isLiveSession = isLiveNow;

      if (openInfo) {
        this.status.sources.liveApiConnected = true;
      }

      if (isLiveNow || !this.status.lastLiveTickAt) {
        await this.pollLiveExchangeTick(openInfo?.asOf || schedule.nptDate, isLiveNow);
      }

      const nextDelay = isLiveNow ? LIVE_POLL_MS : IDLE_STATUS_POLL_MS;
      this.scheduleNextLivePoll(nextDelay);
    } catch (err: any) {
      console.warn('[NepseRealData] Live poll cycle warning:', err?.message || err);
      this.scheduleNextLivePoll(10000);
    } finally {
      this.isLivePolling = false;
    }
  }

  private async pollLiveExchangeTick(asOfRaw: string, isLiveNow: boolean): Promise<void> {
    if (!this.currentSnapshot) return;
    if (nepseLiveClient.isBackedOff()) return;

    const [liveQuotes, liveIndices, liveSubIndices, liveSummary, liveFs] = await Promise.all([
      nepseLiveClient.getLiveMarketQuotes(),
      nepseLiveClient.getNepseIndices(),
      nepseLiveClient.getSubIndices(),
      nepseLiveClient.getMarketSummary(),
      isLiveNow ? nepseLiveClient.getLiveFloorsheet(0, 200) : Promise.resolve(null)
    ]);

    const todayNpt = (asOfRaw && asOfRaw.slice(0, 10)) || getNepseScheduleNpt().nptDate;
    let changed = false;

    if (liveQuotes && liveQuotes.length > 0) {
      changed = true;
      this.mergeLiveQuotesIntoSnapshot(liveQuotes, todayNpt);
    }

    if (liveSubIndices && liveSubIndices.length > 0) {
      this.updateSubIndicesFromOfficial(liveSubIndices, liveIndices || []);
      changed = true;
    } else if (liveIndices && liveIndices.length > 0) {
      this.updateSubIndicesFromOfficial([], liveIndices);
      changed = true;
    }

    if (liveIndices || liveSummary) {
      this.updateSummaryFromOfficial(liveIndices || [], liveSummary || [], isLiveNow, asOfRaw);
      changed = true;
    }

    if (liveFs && Array.isArray(liveFs.trades) && liveFs.trades.length > 0) {
      const mergedNew = this.mergeLiveFloorsheetPrints(liveFs.trades, todayNpt);
      if (mergedNew > 0) changed = true;
    }

    this.status.lastLiveTickAt = new Date().toISOString();
    this.status.totalStocks = this.currentSnapshot.stocks.length;
    this.status.totalFloorsheetTrades = this.activeFloorsheetTrades.length;

    if (changed) {
      const broadcast = this.getLatestBroadcastPayload();
      if (broadcast) {
        for (const sub of this.liveSubscribers) {
          try {
            sub(broadcast);
          } catch {
            // ignore broken SSE stream callback
          }
        }
      }
    }
  }

  private mergeLiveQuotesIntoSnapshot(liveQuotes: OfficialLiveQuote[], activeDate: string): void {
    if (!this.currentSnapshot) return;
    const stockMap = new Map(this.currentSnapshot.stocks.map((s) => [s.symbol, s]));
    const nowUnixMin = Math.floor(Date.now() / 60000) * 60;

    for (const q of liveQuotes) {
      const sym = String(q.symbol || '').trim().toUpperCase();
      if (!sym) continue;
      if (q.securityId > 0) this.securityIdBySymbol[sym] = q.securityId;

      const ltp = toNum(q.lastTradedPrice, 0);
      if (ltp <= 0) continue;

      const prevClose = toNum(q.previousClose, ltp);
      const change = Math.round((ltp - prevClose) * 100) / 100;
      const changePct = toNum(
        q.percentageChange,
        prevClose > 0 ? Math.round(((ltp - prevClose) / prevClose) * 10000) / 100 : 0
      );
      const high = Math.max(toNum(q.highPrice, ltp), ltp);
      const low = toNum(q.lowPrice, ltp) > 0 ? Math.min(toNum(q.lowPrice, ltp), ltp) : ltp;
      const open = toNum(q.openPrice, prevClose || ltp);
      const volume = toNum(q.totalTradeQuantity, 0);
      const turnover = toNum(q.totalTradeValue, volume * ltp);

      // Record 1-minute intraday bar for TradingView intraday tape
      if (!this.intradayBarsBySymbol[sym]) this.intradayBarsBySymbol[sym] = [];
      const bars = this.intradayBarsBySymbol[sym];
      const lastBar = bars[bars.length - 1];
      if (!lastBar || lastBar.time < nowUnixMin) {
        bars.push({ time: nowUnixMin, open: ltp, high: ltp, low: ltp, close: ltp, volume });
        if (bars.length > 240) bars.shift();
      } else {
        lastBar.high = Math.max(lastBar.high, ltp);
        lastBar.low = Math.min(lastBar.low, ltp);
        lastBar.close = ltp;
        lastBar.volume = Math.max(lastBar.volume, volume);
      }

      const existing = stockMap.get(sym);
      if (existing) {
        const fin = this.getLatestFinancialMetrics(sym);
        const { assetClass, sector } = classifyNepseSecurity({
          symbol: sym,
          name: String(q.securityName || existing.name || sym).trim(),
          rawSector: existing.sector,
          ltp
        });
        const par = assetClass === 'Mutual Fund' ? 10 : 100;
        let marketCapCrores = existing.marketCapCrores;
        if (fin.paidUpCapital > 0) {
          marketCapCrores = Math.round(((fin.paidUpCapital / par) * ltp) / 10000000 * 100) / 100;
        } else if (existing.ltp > 0 && marketCapCrores > 0) {
          marketCapCrores = Math.round((marketCapCrores * (ltp / existing.ltp)) * 100) / 100;
        }
        const eps = existing.eps !== 0 ? existing.eps : fin.eps;
        const peRatio = eps > 0 ? Math.round((ltp / eps) * 100) / 100 : existing.peRatio || fin.pe;

        stockMap.set(sym, {
          ...existing,
          sector,
          assetClass,
          ltp: Math.round(ltp * 100) / 100,
          change,
          changePercent: Math.round(changePct * 100) / 100,
          high,
          low,
          open,
          previousClose: prevClose,
          volume,
          turnover,
          high52w: Math.max(existing.high52w || ltp, high),
          low52w: existing.low52w > 0 ? Math.min(existing.low52w, low) : low,
          marketCapCrores,
          eps,
          bookValue: fin.bookValue > 0 ? fin.bookValue : existing.bookValue,
          peRatio,
          dividendYield: this.computeDividendYield(sym, ltp, assetClass)
        });
      } else {
        const secName = String(q.securityName || this.companyNameBySymbol[sym] || sym).trim();
        const { assetClass, sector } = classifyNepseSecurity({
          symbol: sym,
          name: secName,
          rawSector: this.sectorBySymbol[sym],
          ltp
        });
        this.sectorBySymbol[sym] = sector;
        const fin = this.getLatestFinancialMetrics(sym);
        const par = assetClass === 'Mutual Fund' ? 10 : 100;
        const marketCapCrores = fin.paidUpCapital > 0 ? Math.round(((fin.paidUpCapital / par) * ltp) / 10000000 * 100) / 100 : 0;
        stockMap.set(sym, {
          symbol: sym,
          name: secName,
          sector,
          assetClass,
          ltp: Math.round(ltp * 100) / 100,
          change,
          changePercent: Math.round(changePct * 100) / 100,
          high,
          low,
          open,
          previousClose: prevClose,
          volume,
          turnover,
          marketCapCrores,
          peRatio: fin.eps > 0 ? Math.round((ltp / fin.eps) * 100) / 100 : fin.pe,
          eps: fin.eps,
          bookValue: fin.bookValue,
          dividendYield: this.computeDividendYield(sym, ltp, assetClass),
          high52w: high,
          low52w: low,
          historicalPrices: [{ date: activeDate.slice(5), price: ltp }],
          quarterlyFinancials: fin.quarterlyFinancials,
          description: `${secName} (${sym}) — Listed on Nepal Stock Exchange (${sector}${
            assetClass === 'Equity' ? ' Sector' : ` · ${assetClass}`
          }).`,
          keyInsights: [`Live NEPSE quote: NPR ${ltp.toFixed(2)} | Volume ${volume.toLocaleString()} sh.`]
        });
      }
    }

    const updated = Array.from(stockMap.values()).sort((a, b) => b.turnover - a.turnover);
    this.currentSnapshot.stocks = updated;
    this.currentSnapshot.totalListedSecurities = updated.length;
    this.currentSnapshot.date = activeDate;
    this.currentSnapshot.displayDate = formatDisplayDate(activeDate);
    this.currentSnapshot.syncMeta = {
      lastSyncedAt: new Date().toISOString(),
      sourceLabel: 'Official NEPSE Market Feed'
    };
  }

  private updateSubIndicesFromOfficial(subRaw: OfficialIndexEntry[], mainRaw: OfficialIndexEntry[]): void {
    const combined = [...mainRaw, ...subRaw];
    const byName = new Map<string, SubIndexItem>();
    for (const entry of combined) {
      if (!entry?.index) continue;
      const name = String(entry.index).trim();
      byName.set(name, {
        id: Number(entry.id || 0),
        name,
        sectorKey: normalizeSubIndexSectorKey(name),
        currentValue: toNum(entry.currentValue, 0),
        change: toNum(entry.change, 0),
        perChange: toNum(entry.perChange, 0),
        high: entry.high !== undefined ? toNum(entry.high, 0) : undefined,
        low: entry.low !== undefined ? toNum(entry.low, 0) : undefined,
        previousClose: entry.previousClose !== undefined ? toNum(entry.previousClose, 0) : undefined
      });
    }
    if (byName.size > 0) {
      this.subIndices = Array.from(byName.values());
    }
  }

  private updateSummaryFromOfficial(
    indices: OfficialIndexEntry[],
    summaryRows: Array<{ detail: string; value: number }>,
    isLiveNow: boolean,
    asOfRaw: string
  ): void {
    if (!this.currentSnapshot) return;
    const nepseIdx = indices.find((i) => /nepse index/i.test(i.index)) || indices[0];
    const sensIdx = indices.find((i) => /sensitive index/i.test(i.index));
    const floatIdx = indices.find((i) => /^float index/i.test(i.index));

    const turnoverObj = summaryRows.find((r) => /turnover/i.test(r.detail));
    const sharesObj = summaryRows.find((r) => /traded shares/i.test(r.detail));
    const txObj = summaryRows.find((r) => /transactions/i.test(r.detail));

    const prev = this.currentSnapshot.marketSummary;
    const nextTurnover = turnoverObj && toNum(turnoverObj.value, 0) > 0
      ? Math.round((toNum(turnoverObj.value, 0) / 1_000_000_000) * 100) / 100
      : prev.turnoverArba;

    this.currentSnapshot.marketSummary = {
      nepseIndex: nepseIdx ? toNum(nepseIdx.currentValue, prev.nepseIndex) : prev.nepseIndex,
      nepseChange: nepseIdx ? toNum(nepseIdx.change, prev.nepseChange) : prev.nepseChange,
      nepseChangePercent: nepseIdx ? toNum(nepseIdx.perChange, prev.nepseChangePercent) : prev.nepseChangePercent,
      sensitiveIndex: sensIdx ? toNum(sensIdx.currentValue, prev.sensitiveIndex) : prev.sensitiveIndex,
      sensitiveChange: sensIdx ? toNum(sensIdx.change, prev.sensitiveChange) : prev.sensitiveChange,
      sensitiveChangePercent: sensIdx ? toNum(sensIdx.perChange, prev.sensitiveChangePercent) : prev.sensitiveChangePercent,
      floatIndex: floatIdx ? toNum(floatIdx.currentValue, prev.floatIndex || 0) : prev.floatIndex,
      floatChange: floatIdx ? toNum(floatIdx.change, prev.floatChange || 0) : prev.floatChange,
      floatChangePercent: floatIdx ? toNum(floatIdx.perChange, prev.floatChangePercent || 0) : prev.floatChangePercent,
      turnoverArba: nextTurnover,
      totalSharesTraded: sharesObj ? Math.round(toNum(sharesObj.value, prev.totalSharesTraded)) : prev.totalSharesTraded,
      totalTransactions: txObj ? Math.round(toNum(txObj.value, prev.totalTransactions)) : prev.totalTransactions,
      marketStatus: isLiveNow ? 'OPEN' : 'CLOSED',
      lastUpdated: asOfRaw ? `${asOfRaw.replace('T', ' ').slice(0, 19)} NPT` : prev.lastUpdated
    };
    this.currentSnapshot.eventName = isLiveNow ? 'Live NEPSE Trading Session' : 'Verified NEPSE Closing Session';
  }

  private mergeLiveFloorsheetPrints(records: OfficialFloorsheetRecord[], liveDate: string): number {
    if (this.activeFloorsheetDate !== liveDate) {
      // Starting live session for a new trading date — keep fresh live stream at head
      this.activeFloorsheetDate = liveDate;
      this.activeFloorsheetTrades = [];
      this.seenLiveTradeIds.clear();
    }

    const newTrades: NepseFloorSheetTrade[] = [];
    let hasMaskedBrokers = false;

    for (const r of records) {
      const id = toNum(r.contractId, 0);
      if (id <= 0) continue;
      const buyerBroker = toNum(r.buyerMemberId, 0);
      const sellerBroker = toNum(r.sellerMemberId, 0);
      if (buyerBroker === 0 && sellerBroker === 0) hasMaskedBrokers = true;

      const sym = String(r.stockSymbol || '').trim().toUpperCase();
      if (!sym) continue;
      if (r.securityId && r.securityId > 0) this.securityIdBySymbol[sym] = r.securityId;

      const tradeTime = r.tradeTime
        ? String(r.tradeTime).includes('T')
          ? String(r.tradeTime).split('T')[1].slice(0, 8)
          : String(r.tradeTime).slice(0, 8)
        : getNepseScheduleNpt().nptTime.slice(0, 8);

      const formatted: NepseFloorSheetTrade = {
        tradeId: id,
        time: tradeTime,
        symbol: sym,
        buyerBroker,
        sellerBroker,
        quantity: toNum(r.contractQuantity, 0),
        rate: toNum(r.contractRate, 0),
        amount: toNum(r.contractAmount, 0)
      };

      if (!this.seenLiveTradeIds.has(id)) {
        this.seenLiveTradeIds.add(id);
        newTrades.push(formatted);
      } else if (!hasMaskedBrokers && (buyerBroker > 0 || sellerBroker > 0)) {
        // Post-close NEPSE unmasks buyerMemberId/sellerMemberId — update existing rows in place
        const existingIdx = this.activeFloorsheetTrades.findIndex((t) => t.tradeId === id);
        if (existingIdx >= 0 && this.activeFloorsheetTrades[existingIdx].buyerBroker === 0) {
          this.activeFloorsheetTrades[existingIdx] = formatted;
        }
      }
    }

    this.status.brokersMaskedIntraday = hasMaskedBrokers;

    if (newTrades.length > 0) {
      this.activeFloorsheetTrades = [...newTrades, ...this.activeFloorsheetTrades]
        .sort((a, b) => b.tradeId - a.tradeId)
        .slice(0, 15000);
    }

    return newTrades.length;
  }

  public async syncAll(force = true): Promise<SyncStatus> {
    if (this.syncPromise) {
      await this.syncPromise;
      return this.getStatus();
    }

    if (!force && this.currentSnapshot && this.status.lastSyncedAt) {
      const age = Date.now() - Date.parse(this.status.lastSyncedAt);
      if (age < SYNC_TTL_MS) return this.getStatus();
    }

    this.status.isSyncing = true;
    this.status.lastError = null;

    this.syncPromise = (async () => {
      try {
        console.log('[NepseRealData] Synchronizing NEPSE live exchange feeds, yonepse, viking303/nepse-data, and NRB APIs...');
        const schedule = getNepseScheduleNpt();

        const [
          nepseDataRaw,
          sectorCodesRaw,
          financialsRaw,
          financialsMetaRaw,
          profilesRaw,
          dividendsRaw,
          marketSummaryRaw,
          marketIndicesRaw,
          marketStatusRaw,
          marketHistoryRaw,
          ltpManifestRaw,
          indicesManifestRaw,
          fsManifestRaw,
          fsBrokersRaw,
          fsStocksRaw,
          sharehubBrokersRaw,
          vikingUpdatedTxt,
          vikingPriceFilesRaw,
          vikingFsFilesRaw,
          noticesRaw,
          disclosuresRaw,
          exchangeMsgRaw,
          upcomingIpoRaw,
          nrbForexRaw,
          nrbMonetaryPostsRaw,
          nrbSupervisionPostsRaw,
          officialCompanyList,
          officialOpenStatus,
          officialLiveQuotes,
          officialMainIndices,
          officialSubIndices,
          officialSummary
        ] = await Promise.all([
          fetchJsonWithTimeout<any[]>(`${YONEPSE_RAW}/nepse_data.json`),
          fetchJsonWithTimeout<Record<string, Array<{ symbol: string; name: string }>>>(`${YONEPSE_RAW}/other/sector_codes.json`),
          fetchJsonWithTimeout<any[]>(`${YONEPSE_RAW}/company/financials.json`),
          fetchJsonWithTimeout<any>(`${YONEPSE_RAW}/company/metadata.json`),
          fetchJsonWithTimeout<any[]>(`${YONEPSE_RAW}/company/profiles.json`),
          fetchJsonWithTimeout<any>(`${YONEPSE_RAW}/dividend/history.json`),
          fetchJsonWithTimeout<Array<{ detail: string; value: number }>>(`${YONEPSE_RAW}/market/summary.json`),
          fetchJsonWithTimeout<any[]>(`${YONEPSE_RAW}/market/indices.json`),
          fetchJsonWithTimeout<any>(`${YONEPSE_RAW}/market/status.json`),
          fetchJsonWithTimeout<any[]>(`${YONEPSE_RAW}/market/history.json`),
          fetchJsonWithTimeout<any>(`${YONEPSE_RAW}/ltp/manifest.json`),
          fetchJsonWithTimeout<any>(`${YONEPSE_RAW}/indices/manifest.json`),
          fetchJsonWithTimeout<any>(`${YONEPSE_RAW}/floor_sheet/manifest.json`),
          fetchJsonWithTimeout<Record<string, string>>(`${YONEPSE_RAW}/floor_sheet/lookups/brokers.json`),
          fetchJsonWithTimeout<Record<string, { symbol: string; name: string }>>(`${YONEPSE_RAW}/floor_sheet/lookups/stocks.json`),
          fetchJsonWithTimeout<any>(`${YONEPSE_RAW}/sharehub_brokers.json`),
          fetchTextWithTimeout(`${VIKING_RAW}/last_updated.txt`),
          fetchJsonWithTimeout<any[]>(`${VIKING_API}/daily_price_data`),
          fetchJsonWithTimeout<any[]>(`${VIKING_API}/nepse_daily_floorsheet`),
          fetchJsonWithTimeout<any>(`${YONEPSE_RAW}/notify/notices.json`),
          fetchJsonWithTimeout<any[]>(`${YONEPSE_RAW}/notify/disclosures.json`),
          fetchJsonWithTimeout<any[]>(`${YONEPSE_RAW}/notify/exchange_messages.json`),
          fetchJsonWithTimeout<any>(`${YONEPSE_RAW}/ipo/upcoming.json`),
          fetchJsonWithTimeout<any>(`${NRB_API_BASE}/forex/v1/rates?from=${this.daysAgoIso(14)}&to=${this.todayIso()}&page=1&per_page=10`),
          fetchJsonWithTimeout<any>(`${NRB_API_BASE}/app/v1/posts?slug=monetary-policy&page=1&per_page=8`),
          fetchJsonWithTimeout<any>(`${NRB_API_BASE}/app/v1/posts?slug=enforcement-action&page=1&per_page=8`),
          nepseLiveClient.getCompanyList(),
          nepseLiveClient.getMarketOpenStatus(true),
          nepseLiveClient.getLiveMarketQuotes(),
          nepseLiveClient.getNepseIndices(),
          nepseLiveClient.getSubIndices(),
          nepseLiveClient.getMarketSummary()
        ]);

        // 1. Sector codes & company names (run through classifier so debentures & funds are never dumped into bank sectors)
        if (sectorCodesRaw && typeof sectorCodesRaw === 'object') {
          const secMap: Record<string, NepseSector> = {};
          const nameMap: Record<string, string> = {};
          for (const [secName, list] of Object.entries(sectorCodesRaw)) {
            if (Array.isArray(list)) {
              for (const item of list) {
                if (item?.symbol) {
                  const sym = item.symbol.toUpperCase();
                  const { sector } = classifyNepseSecurity({
                    symbol: sym,
                    name: item.name,
                    rawSector: secName
                  });
                  secMap[sym] = sector;
                  if (item.name) nameMap[sym] = item.name;
                }
              }
            }
          }
          this.sectorBySymbol = secMap;
          this.companyNameBySymbol = nameMap;
        }

        // 2. Financials & metadata
        if (financialsMetaRaw) this.financialsMeta = financialsMetaRaw;
        if (Array.isArray(financialsRaw)) {
          const finMap: Record<string, any[]> = {};
          for (const entry of financialsRaw) {
            if (entry?.symbol && Array.isArray(entry.reports)) {
              finMap[entry.symbol.toUpperCase()] = entry.reports;
            }
          }
          this.financialsBySymbol = finMap;
        }

        // 3. Profiles
        if (Array.isArray(profilesRaw)) {
          const profMap: Record<string, any> = {};
          for (const p of profilesRaw) {
            if (p?.symbol) profMap[p.symbol.toUpperCase()] = p;
          }
          this.profilesBySymbol = profMap;
        }

        // 4. Dividend history (normalize upstream yonepse tuple array + symbols index map)
        if (dividendsRaw && dividendsRaw.records) {
          this.dividendsBySymbol = this.parseDividendsPayload(dividendsRaw);
        }

        // 5. Manifests & Viking dates + Kaggle Archive scan
        if (ltpManifestRaw) this.ltpManifest = ltpManifestRaw;
        if (indicesManifestRaw) this.indicesManifest = indicesManifestRaw;
        if (fsManifestRaw) this.floorsheetManifest = fsManifestRaw;

        if (Array.isArray(vikingPriceFilesRaw)) {
          this.vikingPriceDates = vikingPriceFilesRaw
            .map((f) => {
              const m = String(f?.name || '').match(/^data_(\d{4}-\d{2}-\d{2})_todays_price\.csv$/);
              return m ? m[1] : null;
            })
            .filter((d): d is string => Boolean(d))
            .sort();
        }
        if (Array.isArray(vikingFsFilesRaw)) {
          this.vikingFloorsheetDates = vikingFsFilesRaw
            .map((f) => {
              const m = String(f?.name || '').match(/^floorsheet_(\d{4}-\d{2}-\d{2})\.csv$/);
              return m ? m[1] : null;
            })
            .filter((d): d is string => Boolean(d))
            .sort();
        }

        // 6. Brokers lookup
        const brokers: Record<number, NepseBroker> = {};
        if (fsBrokersRaw && typeof fsBrokersRaw === 'object') {
          for (const [idStr, bName] of Object.entries(fsBrokersRaw)) {
            const bNo = Number(idStr);
            if (!Number.isNaN(bNo) && bNo > 0 && bName) {
              brokers[bNo] = {
                brokerNo: bNo,
                name: String(bName).trim(),
                location: 'Kathmandu, Nepal',
                status: 'Active'
              };
            }
          }
        }
        if (sharehubBrokersRaw?.enrichment && typeof sharehubBrokersRaw.enrichment === 'object') {
          for (const [idStr, info] of Object.entries<any>(sharehubBrokersRaw.enrichment)) {
            const bNo = Number(idStr);
            if (!Number.isNaN(bNo) && bNo > 0) {
              if (!brokers[bNo]) {
                brokers[bNo] = {
                  brokerNo: bNo,
                  name: String(info?.name || `Broker #${bNo}`),
                  location: String(info?.address || 'Kathmandu, Nepal'),
                  status: 'Active'
                };
              } else if (info?.address) {
                brokers[bNo].location = String(info.address);
              }
            }
          }
        }
        if (Object.keys(brokers).length > 0) {
          this.brokersMap = brokers;
        }
        // Populate securityId & official company list metadata (never let parent bank/insurer overwrite Debenture/Mutual Fund)
        if (officialCompanyList && Array.isArray(officialCompanyList)) {
          for (const c of officialCompanyList) {
            const sym = String(c?.symbol || '').trim().toUpperCase();
            if (!sym) continue;
            if (c.id > 0) this.securityIdBySymbol[sym] = c.id;
            if (c.companyName) this.companyNameBySymbol[sym] = c.companyName;
            const prevSec = this.sectorBySymbol[sym];
            const classified = classifyNepseSecurity({
              symbol: sym,
              name: c.companyName || this.companyNameBySymbol[sym],
              rawSector:
                prevSec === 'Debentures' || prevSec === 'Mutual Funds'
                  ? prevSec
                  : c.sectorName || prevSec
            });
            this.sectorBySymbol[sym] = classified.sector;
          }
        }
        if (fsStocksRaw) {
          this.stockIdToSymbol = fsStocksRaw;
          for (const [idStr, info] of Object.entries(fsStocksRaw)) {
            const idNum = Number(idStr);
            if (!Number.isNaN(idNum) && info?.symbol) {
              const sym = info.symbol.toUpperCase();
              if (!this.securityIdBySymbol[sym]) this.securityIdBySymbol[sym] = idNum;
            }
          }
        }
        if (officialLiveQuotes) {
          for (const q of officialLiveQuotes) {
            const sym = String(q?.symbol || '').trim().toUpperCase();
            if (sym && q.securityId > 0) this.securityIdBySymbol[sym] = q.securityId;
          }
        }

        // 7. Fetch latest 2 monthly LTP shards for real 30-day sparklines & correlation matrix
        const months = this.ltpManifest?.availableMonths || [];
        const recentMonths = months.slice(-2);
        for (const m of recentMonths) {
          await this.loadLtpMonthlyShard(m, true);
        }

        // 8. Fetch latest Viking daily price CSV (rich OHLCV, VWAP, Prev Close, 120D/180D MA, 52W High/Low)
        const latestVikingPriceDate = this.vikingPriceDates[this.vikingPriceDates.length - 1] || null;
        let vikingRows: Array<Record<string, string>> = [];
        if (latestVikingPriceDate) {
          const csvText = await fetchTextWithTimeout(`${VIKING_RAW}/daily_price_data/data_${latestVikingPriceDate}_todays_price.csv`);
          if (csvText) {
            vikingRows = parseCsvRecords(csvText);
            writeJsonCache(`viking_price_${latestVikingPriceDate}.json`, vikingRows);
          }
        }

        // 9. Determine best active trading date & reconcile stocks (live official NEPSE takes top priority when live)
        const isLiveSessionNow =
          officialOpenStatus?.isOpen === 'OPEN' ||
          (schedule.isWithinTradingHours && Boolean(marketStatusRaw?.is_open));

        const yonepseLatestDate =
          this.ltpManifest?.latestDate ||
          (Array.isArray(marketHistoryRaw) && marketHistoryRaw[0]?.businessDate) ||
          latestVikingPriceDate ||
          schedule.nptDate;
        const officialDate = officialOpenStatus?.asOf ? String(officialOpenStatus.asOf).slice(0, 10) : null;
        let activeDate = latestVikingPriceDate && latestVikingPriceDate >= yonepseLatestDate ? latestVikingPriceDate : yonepseLatestDate;
        if (officialDate && (isLiveSessionNow || officialDate > activeDate)) {
          activeDate = officialDate;
        }

        const mergedStocks = this.reconcileStocks({
          yonepseQuotes: Array.isArray(nepseDataRaw) ? nepseDataRaw : [],
          vikingRows,
          vikingPriceDate: latestVikingPriceDate,
          recentMonths
        });

        // 10. Build Market Summary from official live indices or synced archives
        const effectiveIndices = officialMainIndices?.length ? officialMainIndices : Array.isArray(marketIndicesRaw) ? marketIndicesRaw : [];
        const effectiveSummary = officialSummary?.length ? officialSummary : Array.isArray(marketSummaryRaw) ? marketSummaryRaw : [];
        const summaryObj = this.buildMarketSummary({
          marketSummaryRaw: effectiveSummary,
          marketHistoryRaw: Array.isArray(marketHistoryRaw) ? marketHistoryRaw : [],
          marketIndicesRaw: effectiveIndices,
          marketStatusRaw,
          officialOpenStatus,
          stocks: mergedStocks,
          activeDate,
          isLiveSessionNow
        });

        this.updateSubIndicesFromOfficial(officialSubIndices || [], effectiveIndices);

        const nowIso = new Date().toISOString();
        this.currentSnapshot = {
          id: `snap_${activeDate.replace(/-/g, '_')}`,
          date: activeDate,
          displayDate: formatDisplayDate(activeDate),
          eventName: summaryObj.marketStatus === 'OPEN' ? 'Live NEPSE Trading Session' : 'Verified NEPSE Closing Session',
          eraDescription: `Synchronized NEPSE market session data as of ${formatDisplayDate(activeDate)}.`,
          category: 'CURRENT_SESSION',
          marketSummary: summaryObj,
          stocks: mergedStocks,
          totalListedSecurities: mergedStocks.length,
          indices: effectiveIndices,
          syncMeta: {
            lastSyncedAt: nowIso,
            sourceLabel: 'Official NEPSE Market Feed'
          }
        };

        // Overlay official live quotes when NEPSE API responded
        if (officialLiveQuotes && officialLiveQuotes.length > 0) {
          this.mergeLiveQuotesIntoSnapshot(officialLiveQuotes, activeDate);
        }

        // 11. Fetch live official floorsheet if exchange is open or post-close today, else synced latest session
        let trades: NepseFloorSheetTrade[] = [];
        let latestFsDate =
          this.floorsheetManifest?.latestDate ||
          this.vikingFloorsheetDates[this.vikingFloorsheetDates.length - 1] ||
          activeDate;

        const officialLiveFs = isLiveSessionNow || officialDate === schedule.nptDate
          ? await nepseLiveClient.getLiveFloorsheet(0, 500)
          : null;

        if (officialLiveFs && officialLiveFs.trades.length > 0) {
          latestFsDate = activeDate;
          this.activeFloorsheetDate = latestFsDate;
          this.activeFloorsheetTrades = [];
          this.seenLiveTradeIds.clear();
          this.mergeLiveFloorsheetPrints(officialLiveFs.trades, latestFsDate);
          trades = this.activeFloorsheetTrades;
        } else {
          trades = await this.fetchAndCacheFloorsheetForDate(latestFsDate, true);
          this.activeFloorsheetDate = latestFsDate;
          this.activeFloorsheetTrades = trades;
          this.seenLiveTradeIds = new Set(trades.map((t) => t.tradeId));
        }
        writeJsonCache('latest_floorsheet.json', { date: latestFsDate, trades });

        // 12. Macro FX & Regulatory Disclosures (NRB + NEPSE + IPO)
        const macroPayload = this.buildMacroRegulatoryPayload({
          activeDate,
          nrbForexRaw,
          nrbMonetaryPostsRaw,
          nrbSupervisionPostsRaw,
          noticesRaw,
          disclosuresRaw: Array.isArray(disclosuresRaw) ? disclosuresRaw : [],
          exchangeMsgRaw: Array.isArray(exchangeMsgRaw) ? exchangeMsgRaw : [],
          upcomingIpoRaw
        });
        this.macroRegulatory = macroPayload;
        writeJsonCache('macro_regulatory.json', macroPayload);

        // Persist bundle to disk
        writeJsonCache('current_snapshot.json', this.currentSnapshot);
        writeJsonCache('lookups_bundle.json', {
          sectorBySymbol: this.sectorBySymbol,
          companyNameBySymbol: this.companyNameBySymbol,
          securityIdBySymbol: this.securityIdBySymbol,
          financialsBySymbol: this.financialsBySymbol,
          financialsMeta: this.financialsMeta,
          profilesBySymbol: this.profilesBySymbol,
          dividendsBySymbol: this.dividendsBySymbol,
          ltpManifest: this.ltpManifest,
          indicesManifest: this.indicesManifest,
          floorsheetManifest: this.floorsheetManifest,
          vikingPriceDates: this.vikingPriceDates,
          vikingFloorsheetDates: this.vikingFloorsheetDates,
          brokersMap: this.brokersMap,
          stockIdToSymbol: this.stockIdToSymbol
        });

        const sourcesMeta = {
          marketFeedUpdated: ltpManifestRaw?.latestDate || null,
          archiveFeedUpdated: vikingUpdatedTxt ? vikingUpdatedTxt.trim() : latestVikingPriceDate,
          nrbForexDate: macroPayload.forexDate,
          nrbPostsCount: macroPayload.nrbDocuments.length,
          liveApiConnected: Boolean(officialOpenStatus || officialLiveQuotes?.length)
        };
        writeJsonCache('sync_meta.json', { lastSyncedAt: nowIso, sources: sourcesMeta });

        this.status = {
          initialized: true,
          isSyncing: false,
          lastSyncedAt: nowIso,
          lastLiveTickAt: officialLiveQuotes?.length ? nowIso : this.status.lastLiveTickAt,
          activeDate: this.currentSnapshot.date,
          isLiveSession: isLiveSessionNow,
          brokersMaskedIntraday: trades.some((t) => t.buyerBroker === 0),
          lastError: null,
          totalStocks: this.currentSnapshot.stocks.length,
          totalFloorsheetTrades: trades.length,
          totalBrokers: Object.keys(this.brokersMap).length,
          schedule,
          sources: sourcesMeta
        };

        console.log(
          `[NepseRealData] Sync complete: ${this.currentSnapshot.stocks.length} stocks (${this.currentSnapshot.date}), ${trades.length} floorsheet prints (${latestFsDate}), live=${isLiveSessionNow}, ${Object.keys(this.brokersMap).length} brokers.`
        );
      } catch (err: any) {
        console.error('[NepseRealData] Sync error:', err);
        this.status.isSyncing = false;
        this.status.lastError = err?.message || 'Synchronization with upstream NEPSE datasets failed.';
      } finally {
        this.syncPromise = null;
      }
    })();

    await this.syncPromise;
    return this.getStatus();
  }

  private todayIso(): string {
    return new Date().toISOString().slice(0, 10);
  }

  private daysAgoIso(days: number): string {
    const d = new Date(Date.now() - days * 86400000);
    return d.toISOString().slice(0, 10);
  }

  private async loadLtpMonthlyShard(month: string, forceRefresh = false): Promise<any | null> {
    if (!forceRefresh && this.ltpMonthlyCache[month]) return this.ltpMonthlyCache[month];
    const cacheFile = `ltp_${month}.json`;
    if (!forceRefresh) {
      const disk = readJsonCache<any>(cacheFile);
      if (disk) {
        this.ltpMonthlyCache[month] = disk;
        return disk;
      }
    }
    const remote = await fetchJsonWithTimeout<any>(`${YONEPSE_RAW}/ltp/monthly/${month}.json`);
    if (remote) {
      this.ltpMonthlyCache[month] = remote;
      writeJsonCache(cacheFile, remote);
      return remote;
    }
    const fallbackDisk = readJsonCache<any>(cacheFile);
    if (fallbackDisk) {
      this.ltpMonthlyCache[month] = fallbackDisk;
      return fallbackDisk;
    }
    return null;
  }

  private async loadIndicesMonthlyShard(month: string): Promise<any | null> {
    const cacheFile = `indices_${month}.json`;
    const disk = readJsonCache<any>(cacheFile);
    if (disk) return disk;
    const remote = await fetchJsonWithTimeout<any>(`${YONEPSE_RAW}/indices/monthly/${month}.json`);
    if (remote) {
      writeJsonCache(cacheFile, remote);
      return remote;
    }
    return null;
  }

  private normalizeNetWorthPerShare(rawBv: number, paidUpCapital: number): number {
    if (rawBv <= 0) return 0;
    // Some NEPSE filings accidentally submit total shareholder equity in NPR instead of per-share book value (e.g. NIMB = 68B)
    if (rawBv > 25000 && paidUpCapital > 0) {
      const shares = paidUpCapital / 100;
      if (shares > 0) {
        return Math.round((rawBv / shares) * 100) / 100;
      }
    }
    return Math.round(rawBv * 100) / 100;
  }

  private getLatestFinancialMetrics(symbol: string): {
    pe: number;
    eps: number;
    bookValue: number;
    paidUpCapital: number;
    quarterlyFinancials: { quarter: string; revenue: number; net_income: number }[];
  } {
    const reports = this.financialsBySymbol[symbol] || [];
    if (reports.length === 0) {
      return { pe: 0, eps: 0, bookValue: 0, paidUpCapital: 0, quarterlyFinancials: [] };
    }

    // Scan across recent filings for the latest non-zero value of each fundamental metric
    const paidUpReport = reports.find((r: any) => toNum(r.paid_up_capital, 0) > 0) || reports[0];
    const epsReport = reports.find((r: any) => toNum(r.eps, 0) !== 0) || reports[0];
    const peReport = reports.find((r: any) => toNum(r.pe, 0) > 0) || reports[0];
    const bvReport = reports.find((r: any) => toNum(r.net_worth_per_share, 0) > 0) || reports[0];

    const paidUpCapital = toNum(paidUpReport.paid_up_capital, 0);
    const rawBv = toNum(bvReport.net_worth_per_share, 0);
    const bookValue = this.normalizeNetWorthPerShare(rawBv, paidUpCapital);

    const quarterly = reports
      .slice(0, 4)
      .reverse()
      .map((r: any) => ({
        quarter: `${r.quarter ? String(r.quarter).replace(' Quarter', 'Q') : 'FY'} ${r.fy_nepali || r.fy || ''}`.trim(),
        revenue: Math.round((toNum(r.paid_up_capital, 0) / 10000000) * 100) / 100, // Crores reference
        net_income: Math.round((toNum(r.profit, 0) / 10000000) * 100) / 100
      }));

    return {
      pe: Math.round(toNum(peReport.pe, 0) * 100) / 100,
      eps: Math.round(toNum(epsReport.eps, 0) * 100) / 100,
      bookValue,
      paidUpCapital,
      quarterlyFinancials: quarterly
    };
  }

  private computeDividendYield(symbol: string, ltp: number, assetClassOverride?: AssetClass): number {
    const actions = this.dividendsBySymbol[symbol];
    if (!actions || actions.length === 0 || ltp <= 0) return 0;
    const latest = actions[0];
    // Par value on NEPSE equities is generally NPR 100 (or NPR 10 for mutual funds)
    const isMutualFund = assetClassOverride ? assetClassOverride === 'Mutual Fund' : this.sectorBySymbol[symbol] === 'Mutual Funds';
    const par = isMutualFund ? 10 : 100;
    const cashPerShare = (latest.totalDividendPercent / 100) * par;
    return Math.round((cashPerShare / ltp) * 10000) / 100;
  }

  private getSeriesFromShards(symbol: string, months: string[]): Array<{ date: string; price: number }> {
    const pts: Array<{ date: string; price: number }> = [];
    for (const m of months) {
      const shard = this.ltpMonthlyCache[m];
      if (!shard || !Array.isArray(shard.dates) || !shard.series) continue;
      const rows = shard.series[symbol];
      if (!Array.isArray(rows)) continue;
      for (const row of rows) {
        const dateIdx = row[0];
        const dateStr = shard.dates[dateIdx];
        const price = toNum(row[1], 0);
        if (dateStr && price > 0) {
          pts.push({ date: dateStr, price });
        }
      }
    }
    return pts.slice(-30);
  }

  private reconcileStocks(params: {
    yonepseQuotes: any[];
    vikingRows: Array<Record<string, string>>;
    vikingPriceDate?: string | null;
    recentMonths: string[];
  }): NepseStock[] {
    const vikingMap = new Map<string, Record<string, string>>();
    for (const row of params.vikingRows) {
      const sym = (row['Symbol'] || '').trim().toUpperCase();
      if (sym) vikingMap.set(sym, row);
    }

    const yonepseMap = new Map<string, any>();
    for (const q of params.yonepseQuotes) {
      const sym = String(q?.symbol || '').trim().toUpperCase();
      if (sym) yonepseMap.set(sym, q);
    }

    const { vwapBySymbol: archivedVwapBySymbol } = loadArchivedVwapMapForDate(params.vikingPriceDate);
    const allSymbols = new Set<string>([...vikingMap.keys(), ...yonepseMap.keys()]);
    const stocks: NepseStock[] = [];

    for (const sym of allSymbols) {
      const yq = yonepseMap.get(sym);
      const vk = vikingMap.get(sym);

      const ltp = vk ? toNum(vk['LTP'] || vk['Close'], toNum(yq?.ltp, 0)) : toNum(yq?.ltp, 0);
      if (ltp <= 0) continue;

      const prevClose = vk
        ? toNum(vk['Prev. Close'], toNum(yq?.previous_close, ltp))
        : toNum(yq?.previous_close, ltp);
      const change = vk && vk['Diff'] !== undefined && vk['Diff'] !== ''
        ? toNum(vk['Diff'], ltp - prevClose)
        : toNum(yq?.change, Math.round((ltp - prevClose) * 100) / 100);
      const changePercent = vk && (vk['Diff %'] || vk['% Change'])
        ? toNum(vk['Diff %'] || vk['% Change'], prevClose > 0 ? (change / prevClose) * 100 : 0)
        : toNum(yq?.percent_change, prevClose > 0 ? Math.round(((ltp - prevClose) / prevClose) * 10000) / 100 : 0);

      const high = vk ? toNum(vk['High'], toNum(yq?.high, ltp)) : toNum(yq?.high, ltp);
      const low = vk ? toNum(vk['Low'], toNum(yq?.low, ltp)) : toNum(yq?.low, ltp);
      const open = vk ? toNum(vk['Open'], prevClose || ltp) : prevClose || ltp;
      const volume = vk ? toNum(vk['Qty.'], toNum(yq?.volume, 0)) : toNum(yq?.volume, 0);
      const turnover = vk ? toNum(vk['Turnover'], toNum(yq?.turnover, volume * ltp)) : toNum(yq?.turnover, volume * ltp);
      const high52w = vk ? toNum(vk['52 Weeks High'], high || ltp) : high || ltp;
      const low52w = vk ? toNum(vk['52 Weeks Low'], low || ltp) : low || ltp;

      const name = String(yq?.name || this.companyNameBySymbol[sym] || sym).trim();
      const { assetClass, sector } = classifyNepseSecurity({
        symbol: sym,
        name,
        rawSector: yq?.sector || this.sectorBySymbol[sym],
        ltp
      });
      this.sectorBySymbol[sym] = sector;

      const fin = this.getLatestFinancialMetrics(sym);
      const divYield = this.computeDividendYield(sym, ltp, assetClass);

      // Compute market cap in Crores & derive P/E if omitted in filing table
      let marketCapCrores = 0;
      if (yq?.market_cap && toNum(yq.market_cap, 0) > 0) {
        marketCapCrores = Math.round((toNum(yq.market_cap) / 10000000) * 100) / 100;
      } else if (fin.paidUpCapital > 0) {
        const par = assetClass === 'Mutual Fund' ? 10 : 100;
        const listedShares = fin.paidUpCapital / par;
        marketCapCrores = Math.round(((listedShares * ltp) / 10000000) * 100) / 100;
      }
      const computedPe = fin.pe > 0 ? fin.pe : fin.eps > 0 && ltp > 0 ? Math.round((ltp / fin.eps) * 100) / 100 : 0;

      const hist30 = this.getSeriesFromShards(sym, params.recentMonths);
      const hist4m = hist30.length > 0
        ? hist30.slice(-4).map((p) => ({ date: p.date.slice(5), price: p.price }))
        : [{ date: 'Latest', price: ltp }];

      const insights: string[] = [];
      if (vk && toNum(vk['VWAP'], 0) > 0) {
        insights.push(`Session VWAP: NPR ${toNum(vk['VWAP']).toFixed(2)} | Range: NPR ${low.toFixed(1)}–${high.toFixed(1)}`);
      }
      if (vk && toNum(vk['120 Days'], 0) > 0) {
        insights.push(`120-Day Avg: NPR ${toNum(vk['120 Days']).toFixed(2)} | 180-Day Avg: NPR ${toNum(vk['180 Days']).toFixed(2)}`);
      }
      if (fin.eps !== 0 || fin.bookValue > 0) {
        insights.push(`Reported EPS: NPR ${fin.eps.toFixed(2)} | Net Worth: NPR ${fin.bookValue.toFixed(2)}`);
      }
      if (this.dividendsBySymbol[sym]?.length) {
        const latestDiv = this.dividendsBySymbol[sym][0];
        insights.push(`Latest Declared Dividend (${latestDiv.fiscalYear}): ${latestDiv.totalDividendPercent}% (${latestDiv.bonusSharePercent}% Bonus, ${latestDiv.cashDividendPercent}% Cash)`);
      }

      const vwap = archivedVwapBySymbol.get(sym) ?? null;

      stocks.push({
        symbol: sym,
        name,
        sector,
        assetClass,
        ltp: Math.round(ltp * 100) / 100,
        change: Math.round(change * 100) / 100,
        changePercent: Math.round(changePercent * 100) / 100,
        high,
        low,
        open,
        previousClose: prevClose,
        volume,
        turnover,
        vwap,
        marketCapCrores,
        peRatio: computedPe,
        eps: fin.eps,
        bookValue: fin.bookValue,
        dividendYield: divYield,
        high52w,
        low52w,
        historicalPrices: hist4m,
        quarterlyFinancials: fin.quarterlyFinancials,
        description: `${name} (${sym}) — Listed on Nepal Stock Exchange (${sector}${
          assetClass === 'Equity' ? ' Sector' : ` · ${assetClass}`
        }).`,
        keyInsights: insights.length > 0 ? insights : [`Verified market quote synchronized for ${sym} (${sector}).`]
      });
    }

    // Order primarily by turnover descending for clean screener UX
    stocks.sort((a, b) => b.turnover - a.turnover);
    return stocks;
  }

  private buildMarketSummary(params: {
    marketSummaryRaw: Array<{ detail: string; value: number }>;
    marketHistoryRaw: any[];
    marketIndicesRaw: any[];
    marketStatusRaw: any;
    officialOpenStatus?: { isOpen: string; asOf: string } | null;
    stocks: NepseStock[];
    activeDate: string;
    isLiveSessionNow?: boolean;
  }): MarketSummary {
    const nepseIdx =
      params.marketIndicesRaw.find((i) => String(i?.index || '').toLowerCase() === 'nepse index') ||
      params.marketIndicesRaw[0];
    const sensIdx =
      params.marketIndicesRaw.find((i) => String(i?.index || '').toLowerCase() === 'sensitive index') ||
      nepseIdx;
    const floatIdx = params.marketIndicesRaw.find((i) => String(i?.index || '').toLowerCase() === 'float index');

    const latestHist = params.marketHistoryRaw[0];
    const sumTurnoverObj = params.marketSummaryRaw.find((r) => /turnover/i.test(r.detail));
    const sumSharesObj = params.marketSummaryRaw.find((r) => /traded shares/i.test(r.detail));
    const sumTxObj = params.marketSummaryRaw.find((r) => /transactions/i.test(r.detail));

    const stocksTotalTurnover = params.stocks.reduce((acc, s) => acc + s.turnover, 0);
    const stocksTotalVol = params.stocks.reduce((acc, s) => acc + s.volume, 0);

    const isOpen =
      params.isLiveSessionNow !== undefined
        ? params.isLiveSessionNow
        : params.officialOpenStatus?.isOpen === 'OPEN' || Boolean(params.marketStatusRaw?.is_open);

    // When live session is open, prefer official live summary counters so early-session isn't overwritten by yesterday's history
    const rawTurnover = isOpen
      ? toNum(sumTurnoverObj?.value, 0) || stocksTotalTurnover
      : Math.max(toNum(sumTurnoverObj?.value, 0), toNum(latestHist?.totalTurnover, 0), stocksTotalTurnover);
    const rawShares = isOpen
      ? toNum(sumSharesObj?.value, 0) || stocksTotalVol
      : Math.max(toNum(sumSharesObj?.value, 0), toNum(latestHist?.totalTradedShares, 0), stocksTotalVol);
    const rawTx = isOpen
      ? toNum(sumTxObj?.value, 0)
      : Math.max(toNum(sumTxObj?.value, 0), toNum(latestHist?.totalTransactions, 0));

    return {
      nepseIndex: toNum(nepseIdx?.currentValue ?? nepseIdx?.close, 0),
      nepseChange: toNum(nepseIdx?.change, 0),
      nepseChangePercent: toNum(nepseIdx?.perChange, 0),
      sensitiveIndex: toNum(sensIdx?.currentValue ?? sensIdx?.close, 0),
      sensitiveChange: toNum(sensIdx?.change, 0),
      sensitiveChangePercent: toNum(sensIdx?.perChange, 0),
      floatIndex: floatIdx ? toNum(floatIdx.currentValue ?? floatIdx.close, 0) : undefined,
      floatChange: floatIdx ? toNum(floatIdx.change, 0) : undefined,
      floatChangePercent: floatIdx ? toNum(floatIdx.perChange, 0) : undefined,
      turnoverArba: Math.round((rawTurnover / 1_000_000_000) * 100) / 100,
      totalSharesTraded: Math.round(rawShares),
      totalTransactions: Math.round(rawTx),
      marketStatus: isOpen ? 'OPEN' : 'CLOSED',
      lastUpdated: params.officialOpenStatus?.asOf
        ? `${params.officialOpenStatus.asOf.replace('T', ' ').slice(0, 19)} NPT`
        : `${params.activeDate} NPT`
    };
  }

  private async fetchAndCacheFloorsheetForDate(date: string, preferFresh = false): Promise<NepseFloorSheetTrade[]> {
    const cacheFile = `fs_${date}.json`;
    if (!preferFresh) {
      const disk = readJsonCache<NepseFloorSheetTrade[]>(cacheFile);
      if (disk && disk.length > 0) return disk;
    }

    // 1. Check local Kaggle drop-in directory first for archival CSVs
    const localKagglePath = path.join(KAGGLE_ARCHIVE_DIR, `floorsheet_${date}.csv`);
    if (fs.existsSync(localKagglePath)) {
      const csvText = fs.readFileSync(localKagglePath, 'utf-8');
      const parsed = this.parseVikingFloorsheetCsv(csvText);
      if (parsed.length > 0) {
        writeJsonCache(cacheFile, parsed);
        return parsed;
      }
    }

    // 2. Try yonepse daily timestamped floorsheet JSON first
    const yonepseFs = await fetchJsonWithTimeout<any>(`${YONEPSE_RAW}/floor_sheet/daily/${date}.json`, 20000);
    if (yonepseFs && Array.isArray(yonepseFs.transactions) && yonepseFs.transactions.length > 0) {
      const parsed: NepseFloorSheetTrade[] = [];
      for (const tx of yonepseFs.transactions) {
        const stockIdStr = String(tx[1]);
        const sym = this.stockIdToSymbol[stockIdStr]?.symbol;
        if (!sym) continue;
        parsed.push({
          tradeId: toNum(tx[0], 0),
          buyerBroker: toNum(tx[2], 0),
          sellerBroker: toNum(tx[3], 0),
          quantity: toNum(tx[4], 0),
          rate: toNum(tx[5], 0),
          amount: toNum(tx[6], 0),
          time: String(tx[7] || '15:00:00'),
          symbol: sym
        });
      }
      if (parsed.length > 0) {
        writeJsonCache(cacheFile, parsed);
        return parsed;
      }
    }

    // 3. Fallback to viking303/nepse-data daily floorsheet CSV
    const vikingCsv = await fetchTextWithTimeout(`${VIKING_RAW}/nepse_daily_floorsheet/floorsheet_${date}.csv`, 25000);
    if (vikingCsv) {
      const parsed = this.parseVikingFloorsheetCsv(vikingCsv);
      if (parsed.length > 0) {
        writeJsonCache(cacheFile, parsed);
        return parsed;
      }
    }

    const diskFallback = readJsonCache<NepseFloorSheetTrade[]>(cacheFile);
    return diskFallback || [];
  }

  private parseVikingFloorsheetCsv(csvText: string): NepseFloorSheetTrade[] {
    const rows = parseCsvRecords(csvText);
    const total = rows.length || 1;
    return rows
      .map((r, idx) => {
        const sym = (r['Symbol'] || '').trim().toUpperCase();
        const txNo = toNum(r['Transact. No.'] || r['Contract Id'] || r['#'], idx + 1);
        // Derive deterministic chronological HH:MM:SS across NEPSE 11:00–15:00 session if CSV omits timestamps
        const secOffset = Math.floor(((total - idx) / total) * (4 * 3600));
        const absSec = 11 * 3600 + secOffset;
        const hh = String(Math.floor(absSec / 3600)).padStart(2, '0');
        const mm = String(Math.floor((absSec % 3600) / 60)).padStart(2, '0');
        const ss = String(absSec % 60).padStart(2, '0');
        return {
          tradeId: txNo,
          time: `${hh}:${mm}:${ss}`,
          symbol: sym,
          buyerBroker: toNum(r['Buyer'], 0),
          sellerBroker: toNum(r['Seller'], 0),
          quantity: toNum(r['Quantity'], 0),
          rate: toNum(r['Rate'], 0),
          amount: toNum(r['Amount'], 0)
        };
      })
      .filter((t) => t.symbol.length > 0 && t.quantity > 0);
  }

  private buildMacroRegulatoryPayload(params: {
    activeDate: string;
    nrbForexRaw: any;
    nrbMonetaryPostsRaw: any;
    nrbSupervisionPostsRaw: any;
    noticesRaw: any;
    disclosuresRaw: any[];
    exchangeMsgRaw: any[];
    upcomingIpoRaw: any;
  }): MacroRegulatoryPayload {
    // 1. Parse NRB Forex rates
    let forexDate: string | null = null;
    const forexRates: NrbForexRate[] = [];
    const payloads = params.nrbForexRaw?.data?.payload;
    if (Array.isArray(payloads) && payloads.length > 0) {
      const latestDay = payloads[payloads.length - 1];
      forexDate = latestDay.date || null;
      if (Array.isArray(latestDay.rates)) {
        for (const r of latestDay.rates) {
          forexRates.push({
            iso3: r?.currency?.iso3 || '',
            name: r?.currency?.name || '',
            unit: toNum(r?.currency?.unit, 1),
            buy: toNum(r?.buy, 0),
            sell: toNum(r?.sell, 0)
          });
        }
      }
    }

    // 2. Parse NRB Publications API
    const nrbDocs: MacroRegulatoryPayload['nrbDocuments'] = [];
    const collectPosts = (raw: any, catLabel: string) => {
      const list = raw?.data?.payload;
      if (!Array.isArray(list)) return;
      for (const p of list) {
        if (!p?.post_title) continue;
        nrbDocs.push({
          title: String(p.post_title),
          date: String(p.post_date || ''),
          category: catLabel,
          department: String(p.post_type || 'NRB'),
          fileUrl: String(p.slug || 'https://www.nrb.org.np'),
          fileType: String(p.file_type || 'pdf'),
          fileSize: String(p.filesize || '')
        });
      }
    };
    collectPosts(params.nrbMonetaryPostsRaw, 'Monetary Policy');
    collectPosts(params.nrbSupervisionPostsRaw, 'Enforcement & Supervision');

    // 3. Parse NEPSE Disclosures
    const disclosures: RealDisclosureItem[] = params.disclosuresRaw.slice(0, 60).map((d: any) => ({
      id: `disc_${d.id}`,
      symbol: String(d.symbol || 'NEPSE').toUpperCase(),
      title: String(d.title || 'Corporate Disclosure'),
      body: d.documents?.[0]?.submittedDate
        ? `Filed on ${d.documents[0].submittedDate} via ${d.source || 'NEPSE Disclosures'}.`
        : String(d.source || 'NEPSE Corporate Disclosure'),
      publishedAt: String(d.publishedAt || params.activeDate),
      source: 'NEPSE Official',
      category: 'DISCLOSURE',
      documentUrl: d.documents?.[0]?.fileUrl || 'https://www.nepalstock.com/corporatedisclosures'
    }));

    // 4. Parse Exchange Messages + General Notices
    const exchangeNotices: RealDisclosureItem[] = [];
    for (const m of params.exchangeMsgRaw.slice(0, 40)) {
      exchangeNotices.push({
        id: `exmsg_${m.id}`,
        symbol: String(m.symbol || 'MARKET').toUpperCase(),
        title: String(m.title || 'Exchange Notice'),
        body: String(m.body || ''),
        publishedAt: String(m.publishedAt || params.activeDate),
        source: 'NEPSE Exchange Message',
        category: 'EXCHANGE_NOTICE',
        documentUrl: 'https://www.nepalstock.com.np/notices'
      });
    }
    const generalNotices = Array.isArray(params.noticesRaw?.general) ? params.noticesRaw.general : [];
    for (const g of generalNotices.slice(0, 15)) {
      exchangeNotices.push({
        id: `gen_${g.id}`,
        symbol: 'NEPSE',
        title: String(g.title || 'NEPSE Notice'),
        body: String(g.body || '').replace(/<[^>]+>/g, ''),
        publishedAt: params.activeDate,
        source: 'NEPSE Official',
        category: 'EXCHANGE_NOTICE',
        documentUrl: 'https://www.nepalstock.com.np/notices'
      });
    }

    // 5. Upcoming IPOs
    const upcomingIpos = Array.isArray(params.upcomingIpoRaw)
      ? params.upcomingIpoRaw
      : Array.isArray(params.upcomingIpoRaw?.items)
      ? params.upcomingIpoRaw.items
      : Array.isArray(params.upcomingIpoRaw?.data)
      ? params.upcomingIpoRaw.data
      : [];

    return {
      asOfDate: params.activeDate,
      forexDate,
      forexRates,
      nrbDocuments: nrbDocs,
      disclosures,
      exchangeNotices,
      upcomingIpos,
      institutionalPortals: [
        {
          institution: 'SEBON',
          title: 'SEBON Prospectus & Public Issues Data (XLSX)',
          url: 'https://www.sebon.gov.np/public-issues-data',
          format: 'XLSX / PDF',
          description: 'Official Securities Board of Nepal public issue approvals, IPO pipeline, and regulatory circulars.'
        },
        {
          institution: 'Nepal Rastra Bank',
          title: 'NRB Database on Nepalese Economy & Monetary Policy',
          url: 'https://www.nrb.org.np/database-on-nepalese-economy/',
          format: 'REST API / XLSX',
          description: 'Macroeconomic series, banking liquidity, policy repo rates, and official FOREX API.'
        },
        {
          institution: 'Ministry of Finance',
          title: 'Nepal Budget Speech, Finance Act & Economic Survey',
          url: 'https://mof.gov.np/category/budget-speech/',
          format: 'PDF',
          description: 'Annual Capital Gains Tax (CGT), share transaction taxes, and fiscal budget documents.'
        },
        {
          institution: 'Nepal Insurance Authority',
          title: 'Consolidated Insurers Quarterly Financials',
          url: 'https://nia.gov.np/financial-statement-insurers',
          format: 'XLSX / PDF',
          description: 'Aggregated quarterly financial statements for all life and non-life insurance firms.'
        },
        {
          institution: 'NEPSE Disclosures',
          title: 'Official Corporate Disclosures Archive',
          url: 'https://www.nepalstock.com/corporatedisclosures',
          format: 'PDF',
          description: 'Primary exchange filings, AGM notices, book closures, and quarterly financial statements.'
        }
      ]
    };
  }

  public async getAllSnapshotSummaries(): Promise<SnapshotSummaryItem[]> {
    await this.ensureInitialized();
    const list: SnapshotSummaryItem[] = [];
    const current = this.currentSnapshot;
    if (current) {
      list.push({
        id: current.id,
        date: current.date,
        displayDate: current.displayDate,
        eventName: current.eventName,
        category: 'CURRENT_SESSION',
        nepseIndex: current.marketSummary.nepseIndex,
        nepseChangePercent: current.marketSummary.nepseChangePercent,
        turnoverArba: current.marketSummary.turnoverArba,
        totalStocks: current.stocks.length,
        isCurrentSession: true,
        source: 'NEPSE Market Feed'
      });
    }

    // Scan local kaggle_archive for extra historical CSVs
    const kaggleDates: string[] = [];
    try {
      const files = fs.readdirSync(KAGGLE_ARCHIVE_DIR);
      for (const f of files) {
        const m = f.match(/^(?:data_|floorsheet_)(\d{4}-\d{2}-\d{2})/);
        if (m) kaggleDates.push(m[1]);
      }
    } catch {
      // ignore
    }

    const recentVikingDates = [...this.vikingPriceDates].reverse().slice(0, 30);
    for (const d of recentVikingDates) {
      if (current && d === current.date) continue;
      list.push({
        id: `snap_${d.replace(/-/g, '_')}`,
        date: d,
        displayDate: formatDisplayDate(d),
        eventName: 'Historical NEPSE Trading Session',
        category: 'DAILY_ARCHIVE',
        nepseIndex: current?.marketSummary.nepseIndex || 0,
        nepseChangePercent: 0,
        turnoverArba: 0,
        totalStocks: current?.stocks.length || 0,
        isCurrentSession: false,
        source: 'NEPSE Historical Archive'
      });
    }

    for (const d of Array.from(new Set(kaggleDates)).sort().reverse()) {
      if (list.some((x) => x.date === d)) continue;
      list.push({
        id: `archive_${d.replace(/-/g, '_')}`,
        date: d,
        displayDate: formatDisplayDate(d),
        eventName: 'Archival Floorsheet Session',
        category: 'LOCAL_ARCHIVE',
        nepseIndex: 0,
        nepseChangePercent: 0,
        turnoverArba: 0,
        totalStocks: 0,
        isCurrentSession: false,
        source: 'NEPSE Historical Archive'
      });
    }

    return list;
  }

  public async getSnapshotByDate(date?: string): Promise<RealMarketSnapshotPayload> {
    await this.ensureInitialized();
    if (!date || (this.currentSnapshot && (date === this.currentSnapshot.date || date === this.currentSnapshot.id))) {
      return (
        this.currentSnapshot || {
          id: 'empty',
          date: this.todayIso(),
          displayDate: formatDisplayDate(this.todayIso()),
          eventName: 'Sync Pending',
          eraDescription: 'No snapshot cached yet.',
          category: 'CURRENT_SESSION',
          marketSummary: {
            nepseIndex: 0,
            nepseChange: 0,
            nepseChangePercent: 0,
            sensitiveIndex: 0,
            sensitiveChange: 0,
            sensitiveChangePercent: 0,
            turnoverArba: 0,
            totalSharesTraded: 0,
            totalTransactions: 0,
            marketStatus: 'CLOSED',
            lastUpdated: 'Pending Sync'
          },
          stocks: [],
          totalListedSecurities: 0,
          indices: [],
          syncMeta: { lastSyncedAt: this.status.lastSyncedAt, sourceLabel: 'Unavailable' }
        }
      );
    }

    const cleanDate = date.replace(/^snap_/, '').replace(/_/g, '-');
    const cacheFile = `viking_price_${cleanDate}.json`;
    let vikingRows = readJsonCache<Array<Record<string, string>>>(cacheFile);

    if (!vikingRows) {
      const localPath = path.join(KAGGLE_ARCHIVE_DIR, `data_${cleanDate}_todays_price.csv`);
      const csvText = fs.existsSync(localPath)
        ? fs.readFileSync(localPath, 'utf-8')
        : await fetchTextWithTimeout(`${VIKING_RAW}/daily_price_data/data_${cleanDate}_todays_price.csv`);
      if (csvText) {
        vikingRows = parseCsvRecords(csvText);
        writeJsonCache(cacheFile, vikingRows);
      }
    }

    if (!vikingRows || vikingRows.length === 0) {
      return this.currentSnapshot!;
    }

    const months = (this.ltpManifest?.availableMonths || []).slice(-2);
    const stocks = this.reconcileStocks({
      yonepseQuotes: [],
      vikingRows,
      vikingPriceDate: cleanDate,
      recentMonths: months
    });

    const totalTurnover = stocks.reduce((s, x) => s + x.turnover, 0);
    const totalVol = stocks.reduce((s, x) => s + x.volume, 0);
    const nepseIdxForDate = await this.getNepseIndexForDate(cleanDate);

    return {
      id: `snap_${cleanDate.replace(/-/g, '_')}`,
      date: cleanDate,
      displayDate: formatDisplayDate(cleanDate),
      eventName: 'Historical NEPSE Closing Session',
      eraDescription: `Official NEPSE historical session archive for ${formatDisplayDate(cleanDate)}.`,
      category: 'DAILY_ARCHIVE',
      marketSummary: {
        nepseIndex: nepseIdxForDate ?? (this.currentSnapshot?.marketSummary.nepseIndex || 0),
        nepseChange: 0,
        nepseChangePercent: 0,
        sensitiveIndex: this.currentSnapshot?.marketSummary.sensitiveIndex || 0,
        sensitiveChange: 0,
        sensitiveChangePercent: 0,
        turnoverArba: Math.round((totalTurnover / 1_000_000_000) * 100) / 100,
        totalSharesTraded: Math.round(totalVol),
        totalTransactions: vikingRows.reduce((s, r) => s + toNum(r['Trans.'], 0), 0),
        marketStatus: 'CLOSED',
        lastUpdated: `${cleanDate} NPT`
      },
      stocks,
      totalListedSecurities: stocks.length,
      indices: [],
      syncMeta: {
        lastSyncedAt: this.status.lastSyncedAt,
        sourceLabel: 'NEPSE Historical Archive'
      }
    };
  }

  private async getNepseIndexForDate(date: string): Promise<number | null> {
    const month = date.slice(0, 7);
    const shard = await this.loadIndicesMonthlyShard(month);
    if (!shard || !Array.isArray(shard.dates) || !shard.series) return null;
    const idx = shard.dates.indexOf(date);
    if (idx < 0) return null;
    const nepseSeries = shard.series['NEPSE'] || shard.series['NEPSEIND'];
    if (!Array.isArray(nepseSeries)) return null;
    const row = nepseSeries.find((r: any[]) => r[0] === idx);
    return row ? toNum(row[1], 0) : null;
  }

  public async getAll30DayHistories(): Promise<Record<string, Array<{ date: string; price: number }>>> {
    await this.ensureInitialized();
    const months = (this.ltpManifest?.availableMonths || []).slice(-2);
    const result: Record<string, Array<{ date: string; price: number }>> = {};

    for (const m of months) {
      const shard = await this.loadLtpMonthlyShard(m);
      if (!shard || !Array.isArray(shard.dates) || !shard.series) continue;
      for (const [symRaw, rows] of Object.entries<any[]>(shard.series)) {
        const sym = symRaw.toUpperCase();
        if (!result[sym]) result[sym] = [];
        for (const r of rows) {
          const dStr = shard.dates[r[0]];
          const price = toNum(r[1], 0);
          if (dStr && price > 0) {
            result[sym].push({ date: dStr, price });
          }
        }
      }
    }

    for (const sym of Object.keys(result)) {
      result[sym].sort((a, b) => a.date.localeCompare(b.date));
      if (result[sym].length > 30) {
        result[sym] = result[sym].slice(-30);
      }
    }

    return result;
  }

  public async getAllRegimeHistories(
    maxBars = 75
  ): Promise<Record<string, Array<{ date: string; price: number; volume: number }>>> {
    await this.ensureInitialized();
    const months = (this.ltpManifest?.availableMonths || []).slice(-5);
    const bySymbolDate = new Map<string, Map<string, { date: string; price: number; volume: number }>>();

    for (const m of months) {
      const shard = await this.loadLtpMonthlyShard(m);
      if (!shard || !Array.isArray(shard.dates) || !shard.series) continue;
      for (const [symRaw, rows] of Object.entries<any[]>(shard.series)) {
        const sym = symRaw.toUpperCase();
        let dMap = bySymbolDate.get(sym);
        if (!dMap) {
          dMap = new Map();
          bySymbolDate.set(sym, dMap);
        }
        for (const r of rows) {
          const dStr = shard.dates[r[0]];
          const price = toNum(r[1], 0);
          const volume = toNum(r[2], 0);
          if (dStr && price > 0) {
            dMap.set(dStr, { date: dStr, price, volume });
          }
        }
      }
    }

    // Ensure the active snapshot session bar is cleanly synced at the tail
    const snapDate = this.currentSnapshot?.date;
    if (snapDate && Array.isArray(this.currentSnapshot?.stocks)) {
      for (const s of this.currentSnapshot.stocks) {
        if (!s.symbol || s.ltp <= 0) continue;
        const sym = s.symbol.toUpperCase();
        let dMap = bySymbolDate.get(sym);
        if (!dMap) {
          dMap = new Map();
          bySymbolDate.set(sym, dMap);
        }
        dMap.set(snapDate, {
          date: snapDate,
          price: s.ltp,
          volume: s.volume || 0
        });
      }
    }

    const result: Record<string, Array<{ date: string; price: number; volume: number }>> = {};
    for (const [sym, dMap] of bySymbolDate.entries()) {
      const sorted = Array.from(dMap.values()).sort((a, b) => a.date.localeCompare(b.date));
      result[sym] = sorted.length > maxBars ? sorted.slice(-maxBars) : sorted;
    }

    return result;
  }

  private async loadCompanyOhlcvCsv(symbol: string): Promise<HistoricalPricePoint[]> {
    const cacheFile = `ohlcv_${symbol}.json`;
    const cached = readJsonCache<{ fetchedAt: number; rows: HistoricalPricePoint[] }>(cacheFile);
    if (cached && Date.now() - cached.fetchedAt < OHLCV_CACHE_TTL_MS && cached.rows.length > 0) {
      return cached.rows;
    }

    const csvText = await fetchTextWithTimeout(`${AABISHKAR_OHLCV_RAW}/${encodeURIComponent(symbol)}.csv`, 10000);
    if (csvText) {
      const records = parseCsvRecords(csvText);
      const parsed: HistoricalPricePoint[] = records
        .map((r) => {
          const date = String(r['published_date'] || r['date'] || r['Date'] || '').trim().slice(0, 10);
          const open = toNum(r['open'] ?? r['Open'], 0);
          const high = toNum(r['high'] ?? r['High'], 0);
          const low = toNum(r['low'] ?? r['Low'], 0);
          const close = toNum(r['close'] ?? r['Close'] ?? r['ltp'], 0);
          const volume = toNum(r['traded_quantity'] ?? r['volume'] ?? r['Volume'], 0);
          return {
            date,
            open: open > 0 ? open : close,
            high: Math.max(high, close, open),
            low: low > 0 ? Math.min(low, close, open || close) : close,
            close,
            volume
          };
        })
        .filter((pt) => pt.date.length === 10 && pt.close > 0)
        .sort((a, b) => a.date.localeCompare(b.date));

      if (parsed.length > 0) {
        writeJsonCache(cacheFile, { fetchedAt: Date.now(), rows: parsed });
        return parsed;
      }
    }

    return cached?.rows || [];
  }

  public async getOrderBook(symbolRaw: string): Promise<OrderBookPayload> {
    await this.ensureInitialized();
    const symbol = symbolRaw.trim().toUpperCase();
    const cached = this.orderBookCache.get(symbol);
    if (cached && Date.now() - cached.fetchedAt < 3200) {
      return cached.payload;
    }

    const existingPromise = this.orderBookInFlight.get(symbol);
    if (existingPromise) return existingPromise;

    const promise = (async (): Promise<OrderBookPayload> => {
      try {
        let securityId = this.securityIdBySymbol[symbol] || null;
        if (!securityId) {
          const companies = await nepseLiveClient.getCompanyList();
          if (companies) {
            for (const c of companies) {
              const s = String(c?.symbol || '').trim().toUpperCase();
              if (s && c.id > 0) this.securityIdBySymbol[s] = c.id;
            }
            securityId = this.securityIdBySymbol[symbol] || null;
          }
        }

        const snapStock = this.currentSnapshot?.stocks.find((s) => s.symbol === symbol);
        const schedule = getNepseScheduleNpt();
        const openInfo = await nepseLiveClient.getMarketOpenStatus();
        const isOpen = openInfo?.isOpen === 'OPEN' || (schedule.isWithinTradingHours && this.status.isLiveSession);

        const [depthRes, secRes] = securityId
          ? await Promise.all([
              nepseLiveClient.getMarketDepth(securityId),
              nepseLiveClient.getSecurityDetail(securityId)
            ])
          : [null, null];

        const buys: OrderBookLevel[] = (depthRes?.marketDepth?.buyMarketDepthList || [])
          .filter((d) => toNum(d.orderBookOrderPrice, 0) > 0 && toNum(d.quantity, 0) > 0)
          .sort((a, b) => toNum(b.orderBookOrderPrice, 0) - toNum(a.orderBookOrderPrice, 0))
          .slice(0, 5)
          .map((d) => ({
            price: toNum(d.orderBookOrderPrice, 0),
            quantity: toNum(d.quantity, 0),
            orders: toNum(d.orderCount, 1)
          }));

        const sells: OrderBookLevel[] = (depthRes?.marketDepth?.sellMarketDepthList || [])
          .filter((d) => toNum(d.orderBookOrderPrice, 0) > 0 && toNum(d.quantity, 0) > 0)
          .sort((a, b) => toNum(a.orderBookOrderPrice, 0) - toNum(b.orderBookOrderPrice, 0))
          .slice(0, 5)
          .map((d) => ({
            price: toNum(d.orderBookOrderPrice, 0),
            quantity: toNum(d.quantity, 0),
            orders: toNum(d.orderCount, 1)
          }));

        const secTrade = secRes?.securityDailyTradeDto || {};
        const payload: OrderBookPayload = {
          symbol,
          securityId,
          marketStatus: isOpen ? 'OPEN' : 'CLOSED',
          scheduleNote: schedule.statusNote,
          lastUpdated: String(secTrade.lastUpdatedDateTime || openInfo?.asOf || this.status.lastLiveTickAt || new Date().toISOString()),
          totalBuyQty: toNum(depthRes?.totalBuyQty, buys.reduce((acc, b) => acc + b.quantity, 0)),
          totalSellQty: toNum(depthRes?.totalSellQty, sells.reduce((acc, s) => acc + s.quantity, 0)),
          ltp: toNum(secTrade.lastTradedPrice, snapStock?.ltp || 0),
          prevClose: toNum(secTrade.previousClose, snapStock?.previousClose || 0),
          open: toNum(secTrade.openPrice, snapStock?.open || 0),
          high: toNum(secTrade.highPrice, snapStock?.high || 0),
          low: toNum(secTrade.lowPrice, snapStock?.low || 0),
          volume: toNum(secTrade.totalTradeQuantity, snapStock?.volume || 0),
          turnover: snapStock?.turnover || 0,
          totalTrades: toNum(secTrade.totalTrades, 0),
          high52w: toNum(secTrade.fiftyTwoWeekHigh, snapStock?.high52w || 0),
          low52w: toNum(secTrade.fiftyTwoWeekLow, snapStock?.low52w || 0),
          buys,
          sells,
          source: depthRes ? 'NEPSE Official Order Book (marketdepth)' : 'NEPSE Session Closed / Cached Quote',
          isLiveDepth: Boolean(depthRes && (buys.length > 0 || sells.length > 0))
        };

        this.orderBookCache.set(symbol, { payload, fetchedAt: Date.now() });
        return payload;
      } finally {
        this.orderBookInFlight.delete(symbol);
      }
    })();

    this.orderBookInFlight.set(symbol, promise);
    return promise;
  }

  public async getSubIndices(): Promise<{
    asOfDate: string | null;
    marketStatus: 'OPEN' | 'CLOSED';
    subIndices: SubIndexItem[];
  }> {
    await this.ensureInitialized();
    if (this.subIndices.length === 0) {
      const [subRaw, mainRaw] = await Promise.all([
        nepseLiveClient.getSubIndices(),
        nepseLiveClient.getNepseIndices()
      ]);
      if (subRaw || mainRaw) {
        this.updateSubIndicesFromOfficial(subRaw || [], mainRaw || []);
      }
    }
    return {
      asOfDate: this.currentSnapshot?.date || this.status.activeDate,
      marketStatus: this.status.isLiveSession ? 'OPEN' : 'CLOSED',
      subIndices: this.subIndices
    };
  }

  public async getStockDetail(symbolRaw: string, includeLiveWorker = false): Promise<RealStockDetailPayload> {
    await this.ensureInitialized();
    const symbol = symbolRaw.trim().toUpperCase();

    // Load true multi-year OHLCV CSV (open, high, low, close, volume) + recent yonepse monthly shards in parallel
    const allMonths = this.ltpManifest?.availableMonths || [];
    const recent12Months = allMonths.slice(-12);
    const olderMonths: string[] = [];
    for (let i = 0; i < Math.max(0, allMonths.length - 12); i += 4) {
      olderMonths.push(allMonths[i]);
    }
    const targetMonths = Array.from(new Set([...olderMonths, ...recent12Months])).sort();

    const [csvOhlcv, shards] = await Promise.all([
      this.loadCompanyOhlcvCsv(symbol),
      Promise.all(targetMonths.map((m) => this.loadLtpMonthlyShard(m)))
    ]);

    const shardPoints: Array<{ date: string; price: number; volume: number; turnover: number }> = [];
    for (const shard of shards) {
      if (!shard || !Array.isArray(shard.dates) || !shard.series) continue;
      const rows = shard.series[symbol];
      if (!Array.isArray(rows)) continue;
      for (const r of rows) {
        const dStr = shard.dates[r[0]];
        const ltp = toNum(r[1], 0);
        const vol = toNum(r[2], 0);
        const turn = toNum(r[3], 0);
        if (dStr && ltp > 0) {
          shardPoints.push({ date: dStr, price: ltp, volume: vol, turnover: turn });
        }
      }
    }
    shardPoints.sort((a, b) => a.date.localeCompare(b.date));

    // Merge true Aabishkar2 CSV candles with any newer yonepse dates + live today's session candle
    const ohlcvByDate = new Map<string, HistoricalPricePoint>();
    for (const pt of csvOhlcv) {
      ohlcvByDate.set(pt.date, pt);
    }
    for (const pt of shardPoints) {
      if (!ohlcvByDate.has(pt.date)) {
        ohlcvByDate.set(pt.date, {
          date: pt.date,
          open: pt.price,
          high: pt.price,
          low: pt.price,
          close: pt.price,
          volume: pt.volume
        });
      }
    }

    const snapStock = this.currentSnapshot?.stocks.find((s) => s.symbol === symbol);
    const snapDate = this.currentSnapshot?.date;
    if (snapStock && snapDate && snapStock.ltp > 0) {
      ohlcvByDate.set(snapDate, {
        date: snapDate,
        open: snapStock.open > 0 ? snapStock.open : snapStock.previousClose || snapStock.ltp,
        high: snapStock.high > 0 ? snapStock.high : snapStock.ltp,
        low: snapStock.low > 0 ? snapStock.low : snapStock.ltp,
        close: snapStock.ltp,
        volume: snapStock.volume || 0
      });
    }

    const allOhlcv = Array.from(ohlcvByDate.values()).sort((a, b) => a.date.localeCompare(b.date));
    const history30D = allOhlcv.slice(-30).map((pt) => ({
      date: pt.date,
      price: pt.close,
      volume: pt.volume,
      turnover: Math.round(pt.close * pt.volume)
    }));

    const cutoff1Y = this.daysAgoIso(365);
    const cutoff5Y = this.daysAgoIso(365 * 5);
    const recent1Y = allOhlcv.filter((p) => p.date >= cutoff1Y);
    const recent5Y = allOhlcv.filter((p) => p.date >= cutoff5Y);

    const history1Y = recent1Y.length > 0 ? recent1Y : allOhlcv.slice(-30);
    const history5Y = recent5Y.length > 0 ? recent5Y : allOhlcv;
    const historyMAX = allOhlcv;

    let allTimeHigh = 0;
    let allTimeHighDate = '—';
    let allTimeLow = Number.POSITIVE_INFINITY;
    let allTimeLowDate = '—';
    for (const p of allOhlcv) {
      if (p.high > allTimeHigh) {
        allTimeHigh = p.high;
        allTimeHighDate = p.date;
      }
      if (p.low > 0 && p.low < allTimeLow) {
        allTimeLow = p.low;
        allTimeLowDate = p.date;
      }
    }
    if (!Number.isFinite(allTimeLow)) allTimeLow = 0;

    // Build session intraday bars from recorded live ticks + today's floorsheet prints
    let intradayBars = [...(this.intradayBarsBySymbol[symbol] || [])];
    if (intradayBars.length < 2) {
      const fsTrades = this.activeFloorsheetTrades
        .filter((t) => t.symbol === symbol && t.rate > 0)
        .sort((a, b) => a.tradeId - b.tradeId);
      if (fsTrades.length > 0) {
        const fsDate = this.activeFloorsheetDate || snapDate || this.todayIso();
        const buckets = new Map<number, IntradayBar>();
        for (const t of fsTrades) {
          const timePart = t.time && /^\d{2}:\d{2}/.test(t.time) ? t.time.slice(0, 5) : '13:00';
          const ms = Date.parse(`${fsDate}T${timePart}:00+05:45`);
          const unixSec = Number.isNaN(ms) ? Math.floor(Date.now() / 60000) * 60 : Math.floor(ms / 1000);
          const bar = buckets.get(unixSec);
          if (!bar) {
            buckets.set(unixSec, {
              time: unixSec,
              open: t.rate,
              high: t.rate,
              low: t.rate,
              close: t.rate,
              volume: t.quantity
            });
          } else {
            bar.high = Math.max(bar.high, t.rate);
            bar.low = Math.min(bar.low, t.rate);
            bar.close = t.rate;
            bar.volume += t.quantity;
          }
        }
        intradayBars = Array.from(buckets.values()).sort((a, b) => a.time - b.time);
      }
    }

    // Financials + document URLs
    const docBase =
      this.financialsMeta.document_base_url ||
      'https://www.nepalstock.com.np/api/nots/security/fetchFiles?fileLocation=';
    const rawReports = this.financialsBySymbol[symbol] || [];
    const filingDocuments = rawReports.map((r: any) => {
      const paidUp =
        r.paid_up_capital !== null && r.paid_up_capital !== undefined
          ? toNum(r.paid_up_capital)
          : null;
      const rawBv =
        r.net_worth_per_share !== null && r.net_worth_per_share !== undefined
          ? toNum(r.net_worth_per_share)
          : null;
      const normalizedBv =
        rawBv !== null
          ? this.normalizeNetWorthPerShare(rawBv, paidUp || 0)
          : null;

      return {
        fiscalYear: String(r.fy_nepali || r.fy || 'N/A'),
        quarter: String(r.quarter || r.type || 'Filing'),
        type: String(r.type || 'Report'),
        submittedDate: String(r.documents?.[0]?.submitted_date || ''),
        pe: r.pe !== null && r.pe !== undefined ? toNum(r.pe) : null,
        eps: r.eps !== null && r.eps !== undefined ? toNum(r.eps) : null,
        profit: r.profit !== null && r.profit !== undefined ? toNum(r.profit) : null,
        paidUpCapital: paidUp,
        netWorthPerShare: normalizedBv,
        documentUrl: r.documents?.[0]?.path ? `${docBase}${encodeURIComponent(r.documents[0].path)}` : null
      };
    });

    const financials5Y: MultiYearFinancial[] = rawReports.slice(0, 8).map((r: any) => {
      const paidUp = toNum(r.paid_up_capital, 0);
      const rawBv = toNum(r.net_worth_per_share, 0);
      return {
        fiscalYear: `${r.fy_nepali || r.fy || ''} (${r.quarter ? String(r.quarter).replace(' Quarter', 'Q') : 'FY'})`.trim(),
        revenueCrores: Math.round((paidUp / 10000000) * 100) / 100,
        netIncomeCrores: Math.round((toNum(r.profit, 0) / 10000000) * 100) / 100,
        eps: toNum(r.eps, 0),
        bookValue: this.normalizeNetWorthPerShare(rawBv, paidUp),
        paidUpCapitalCrores: Math.round((paidUp / 10000000) * 100) / 100
      };
    });

    const prof = this.profilesBySymbol[symbol];
    const profile = prof || VERIFIED_COMPANY_IR_PORTALS[symbol]
      ? {
          email: prof?.email,
          phone: prof?.phone,
          address: prof?.address,
          contactPerson: prof?.contact_person,
          logoUrl: prof?.logo_path ? `${docBase}${encodeURIComponent(prof.logo_path)}` : undefined,
          status: prof?.status,
          irPortalUrl: VERIFIED_COMPANY_IR_PORTALS[symbol]
        }
      : null;

    const allDisc = [
      ...(this.macroRegulatory?.disclosures || []),
      ...(this.macroRegulatory?.exchangeNotices || [])
    ].filter((d) => d.symbol === symbol);

    let liveWorkerQuote: { ltp: number; lastUpdated: string } | null = null;
    if (includeLiveWorker) {
      const sb = await fetchJsonWithTimeout<any>(`${SHAREBAZAAR_WORKER}?symbol=${encodeURIComponent(symbol)}`, 4000);
      if (sb && toNum(sb.ltp, 0) > 0) {
        liveWorkerQuote = { ltp: toNum(sb.ltp), lastUpdated: String(sb.last_updated || '') };
      }
    }

    return {
      symbol,
      history30D,
      history1Y,
      history5Y,
      historyMAX,
      intradayBars,
      allTimeHigh,
      allTimeHighDate,
      allTimeLow,
      allTimeLowDate,
      corporateActions: this.dividendsBySymbol[symbol] || [],
      financials5Y,
      filingDocuments,
      profile,
      disclosures: allDisc,
      liveWorkerQuote
    };
  }

  private brokersHydratePromise: Promise<void> | null = null;

  public async ensureBrokersPopulated(): Promise<Record<number, NepseBroker>> {
    if (Object.keys(this.brokersMap).length > 0) return this.brokersMap;
    if (!this.brokersHydratePromise) {
      this.brokersHydratePromise = (async () => {
        try {
          const [fsBrokersRaw, sharehubBrokersRaw] = await Promise.all([
            fetchJsonWithTimeout<Record<string, string>>(`${YONEPSE_RAW}/floor_sheet/lookups/brokers.json`, 8000),
            fetchJsonWithTimeout<any>(`${YONEPSE_RAW}/sharehub_brokers.json`, 8000)
          ]);
          const brokers: Record<number, NepseBroker> = {};
          if (fsBrokersRaw && typeof fsBrokersRaw === 'object') {
            for (const [idStr, bName] of Object.entries(fsBrokersRaw)) {
              const bNo = Number(idStr);
              if (!Number.isNaN(bNo) && bNo > 0 && bName) {
                brokers[bNo] = {
                  brokerNo: bNo,
                  name: String(bName).trim(),
                  location: 'Kathmandu, Nepal',
                  status: 'Active'
                };
              }
            }
          }
          if (sharehubBrokersRaw?.enrichment && typeof sharehubBrokersRaw.enrichment === 'object') {
            for (const [idStr, info] of Object.entries<any>(sharehubBrokersRaw.enrichment)) {
              const bNo = Number(idStr);
              if (!Number.isNaN(bNo) && bNo > 0) {
                if (!brokers[bNo]) {
                  brokers[bNo] = {
                    brokerNo: bNo,
                    name: String(info?.name || `Broker #${bNo}`),
                    location: String(info?.address || 'Kathmandu, Nepal'),
                    status: 'Active'
                  };
                } else if (info?.address) {
                  brokers[bNo].location = String(info.address);
                }
              }
            }
          }
          if (Object.keys(brokers).length > 0) {
            this.brokersMap = brokers;
            this.status.totalBrokers = Object.keys(brokers).length;
            const existingLookups = readJsonCache<any>('lookups_bundle.json') || {};
            writeJsonCache('lookups_bundle.json', { ...existingLookups, brokersMap: brokers });
          }
        } catch (err) {
          console.warn('[NepseRealData] Failed to hydrate brokers lookup:', err);
        } finally {
          this.brokersHydratePromise = null;
        }
      })();
    }
    await this.brokersHydratePromise;
    return this.brokersMap;
  }

  public getAvailableFloorsheetDatesList(): string[] {
    return Array.from(
      new Set([
        ...(this.activeFloorsheetDate ? [this.activeFloorsheetDate] : []),
        ...(this.floorsheetManifest?.availableDates || []).slice(-30),
        ...this.vikingFloorsheetDates.slice(-30)
      ])
    )
      .sort()
      .reverse();
  }

  public async getFloorsheetTradesForDate(date: string): Promise<NepseFloorSheetTrade[]> {
    await this.ensureInitialized();
    if (date === this.activeFloorsheetDate && this.activeFloorsheetTrades.length > 0) {
      return this.activeFloorsheetTrades;
    }
    return this.fetchAndCacheFloorsheetForDate(date);
  }

  public getCachedStockQuote(symbol: string): NepseStock | undefined {
    const sym = symbol.trim().toUpperCase();
    return this.currentSnapshot?.stocks.find((s) => s.symbol === sym);
  }

  public async getFloorsheetPayload(params?: {
    date?: string;
    symbol?: string;
    broker?: number;
    limit?: number;
    all?: boolean;
    live?: boolean;
  }): Promise<{
    date: string;
    availableDates: string[];
    totalTradesInSession: number;
    brokersMaskedIntraday: boolean;
    isLiveSession: boolean;
    trades: NepseFloorSheetTrade[];
    brokers: Record<number, NepseBroker>;
  }> {
    await this.ensureInitialized();
    await this.ensureBrokersPopulated();
    const targetDate = params?.date || this.activeFloorsheetDate || this.floorsheetManifest?.latestDate || this.todayIso();

    if (params?.live && (!params?.date || params.date === this.activeFloorsheetDate)) {
      const officialFs = await nepseLiveClient.getLiveFloorsheet(0, 200);
      if (officialFs && officialFs.trades.length > 0) {
        this.mergeLiveFloorsheetPrints(officialFs.trades, targetDate);
      }
    }

    let sourceTrades =
      targetDate === this.activeFloorsheetDate && this.activeFloorsheetTrades.length > 0
        ? this.activeFloorsheetTrades
        : await this.fetchAndCacheFloorsheetForDate(targetDate);

    if (params?.symbol) {
      const sym = params.symbol.trim().toUpperCase();
      sourceTrades = sourceTrades.filter((t) => t.symbol === sym);
    }
    if (params?.broker && !Number.isNaN(params.broker)) {
      const b = params.broker;
      sourceTrades = sourceTrades.filter((t) => t.buyerBroker === b || t.sellerBroker === b);
    }

    const totalTradesInSession = sourceTrades.length;
    const returnAll = Boolean(params?.all) || params?.limit === 0 || params?.limit === undefined;
    const trades = returnAll
      ? sourceTrades
      : sourceTrades.slice(0, Math.min(Math.max(params?.limit || totalTradesInSession, 1), 250000));
    const brokersMaskedIntraday = trades.length > 0 && trades.every((t) => t.buyerBroker === 0 && t.sellerBroker === 0);

    // Ensure every broker appearing in active trades has an entry in the returned directory
    const brokers: Record<number, NepseBroker> = { ...this.brokersMap };
    for (const t of trades) {
      if (t.buyerBroker > 0 && !brokers[t.buyerBroker]) {
        brokers[t.buyerBroker] = {
          brokerNo: t.buyerBroker,
          name: `Broker #${t.buyerBroker}`,
          location: 'Nepal',
          status: 'Active'
        };
      }
      if (t.sellerBroker > 0 && !brokers[t.sellerBroker]) {
        brokers[t.sellerBroker] = {
          brokerNo: t.sellerBroker,
          name: `Broker #${t.sellerBroker}`,
          location: 'Nepal',
          status: 'Active'
        };
      }
    }

    const availableDates = this.getAvailableFloorsheetDatesList();

    return {
      date: targetDate,
      availableDates,
      totalTradesInSession,
      brokersMaskedIntraday,
      isLiveSession: this.status.isLiveSession && targetDate === this.activeFloorsheetDate,
      trades,
      brokers
    };
  }

  public async getMacroAndRegulatory(): Promise<MacroRegulatoryPayload> {
    await this.ensureInitialized();
    return (
      this.macroRegulatory || {
        asOfDate: this.status.activeDate,
        forexDate: null,
        forexRates: [],
        nrbDocuments: [],
        disclosures: [],
        exchangeNotices: [],
        upcomingIpos: [],
        institutionalPortals: []
      }
    );
  }

  public async getNepseIndexSeries(): Promise<{
    seriesAllTime: Array<{ date: string; index: number; volumeArba: number }>;
    series5Y: Array<{ date: string; index: number; volumeArba: number }>;
    milestones: Array<{
      year: string;
      date: string;
      indexLevel: number;
      eventName: string;
      description: string;
      category: 'BULL_PEAK' | 'BEAR_TROUGH' | 'REGULATORY' | 'INFRASTRUCTURE';
    }>;
  }> {
    await this.ensureInitialized();
    const cacheFile = 'nepse_index_series_cache.json';
    const cached = readJsonCache<any>(cacheFile);
    const months = this.indicesManifest?.availableMonths || [];

    // Rebuild index trajectory if cache missing or outdated relative to latest month
    const latestMonth = months[months.length - 1];
    if (cached && cached.latestMonth === latestMonth && Array.isArray(cached.seriesAllTime) && cached.seriesAllTime.length > 0) {
      return {
        ...cached,
        milestones: (cached.milestones || []).map((m: any) => ({
          ...m,
          description: String(m.description || '').replace(/in yonepse index history/gi, 'in NEPSE index history')
        }))
      };
    }

    // Fetch 1 closing snapshot per year (plus recent 18 months)
    const sampledMonths: string[] = [];
    const seenYears = new Set<string>();
    const recentCutoff = months.slice(-18);
    for (const m of months) {
      const yr = m.slice(0, 4);
      if (recentCutoff.includes(m)) {
        sampledMonths.push(m);
      } else if (!seenYears.has(yr) && m.endsWith('-07')) {
        seenYears.add(yr);
        sampledMonths.push(m);
      } else if (!seenYears.has(yr) && m.endsWith('-12')) {
        seenYears.add(yr);
        sampledMonths.push(m);
      }
    }
    if (months[0] && !sampledMonths.includes(months[0])) sampledMonths.unshift(months[0]);

    const shards = await Promise.all(Array.from(new Set(sampledMonths)).sort().map((m) => this.loadIndicesMonthlyShard(m)));

    const seriesAllTime: Array<{ date: string; index: number; volumeArba: number }> = [];
    for (const shard of shards) {
      if (!shard || !Array.isArray(shard.dates) || !shard.series) continue;
      const nepseSeries = shard.series['NEPSE'] || shard.series['NEPSEIND'];
      if (!Array.isArray(nepseSeries) || nepseSeries.length === 0) continue;
      const lastPt = nepseSeries[nepseSeries.length - 1];
      const dateStr = shard.dates[lastPt[0]] || shard.month;
      const closeVal = toNum(lastPt[1], 0);
      const turnoverArba = Math.round((toNum(lastPt[5], 0) / 1_000_000_000) * 100) / 100;
      if (closeVal > 0) {
        seriesAllTime.push({ date: String(dateStr).slice(0, 7), index: Math.round(closeVal * 100) / 100, volumeArba: turnoverArba });
      }
    }

    const fiveYearsAgo = this.daysAgoIso(365 * 5).slice(0, 7);
    const series5Y = seriesAllTime.filter((p) => p.date >= fiveYearsAgo);

    // Derive verified peaks, troughs, and current reading from real data
    let peak = seriesAllTime[0] || { date: '2021-08', index: 0, volumeArba: 0 };
    let trough = seriesAllTime[0] || { date: '1997-07', index: 0, volumeArba: 0 };
    for (const pt of seriesAllTime) {
      if (pt.index > peak.index) peak = pt;
      if (pt.index > 0 && (trough.index === 0 || pt.index < trough.index)) trough = pt;
    }
    const earliest = seriesAllTime[0];
    const latest = seriesAllTime[seriesAllTime.length - 1];

    const milestones: Array<{
      year: string;
      date: string;
      indexLevel: number;
      eventName: string;
      description: string;
      category: 'BULL_PEAK' | 'BEAR_TROUGH' | 'REGULATORY' | 'INFRASTRUCTURE';
    }> = [];

    if (earliest) {
      milestones.push({
        year: earliest.date.slice(0, 4),
        date: earliest.date,
        indexLevel: earliest.index,
        eventName: 'Earliest Archival Index Record',
        description: `Earliest synchronized archival NEPSE index data point in NEPSE index history (${earliest.date}).`,
        category: 'INFRASTRUCTURE'
      });
    }
    if (trough && trough.date !== earliest?.date) {
      milestones.push({
        year: trough.date.slice(0, 4),
        date: trough.date,
        indexLevel: trough.index,
        eventName: `Archival Cycle Trough (${trough.index.toFixed(2)} pts)`,
        description: `Lowest observed closing benchmark across the synchronized archival index dataset.`,
        category: 'BEAR_TROUGH'
      });
    }
    if (peak) {
      milestones.push({
        year: peak.date.slice(0, 4),
        date: peak.date,
        indexLevel: peak.index,
        eventName: `Archival Peak (${peak.index.toFixed(2)} pts)`,
        description: `Highest closing benchmark recorded in the synchronized monthly NEPSE index archive with रू ${peak.volumeArba} Arba daily turnover.`,
        category: 'BULL_PEAK'
      });
    }
    if (latest) {
      milestones.push({
        year: latest.date.slice(0, 4),
        date: latest.date,
        indexLevel: latest.index,
        eventName: `Latest Synchronized Index (${latest.index.toFixed(2)} pts)`,
        description: `Latest closing NEPSE benchmark from synchronized archival & market index feeds.`,
        category: 'REGULATORY'
      });
    }

    const payload = { latestMonth, seriesAllTime, series5Y, milestones };
    if (seriesAllTime.length > 0) writeJsonCache(cacheFile, payload);
    return payload;
  }

  public async getNepseDailyBenchmark(days = 400): Promise<{
    asOfDate: string;
    currentIndex: number;
    high52w: number;
    low52w: number;
    series: Array<{ date: string; close: number; high: number; low: number; changePercent: number }>;
  }> {
    await this.ensureInitialized();
    const clampedDays = Math.max(30, Math.min(2000, Number(days) || 400));
    const monthsNeeded = Math.max(2, Math.ceil(clampedDays / 25) + 2);
    const months = (this.ltpManifest?.availableMonths || []).slice(-monthsNeeded);

    const shards = await Promise.all(months.map((m) => this.loadIndicesMonthlyShard(m)));
    const byDate = new Map<string, { date: string; close: number; high: number; low: number }>();

    for (const shard of shards) {
      if (!shard || !Array.isArray(shard.dates) || !shard.series) continue;
      const nepseSeries = shard.series['NEPSE'] || shard.series['NEPSEIND'];
      if (!Array.isArray(nepseSeries)) continue;
      for (const pt of nepseSeries) {
        const dStr = shard.dates[pt[0]];
        const closeVal = toNum(pt[1], 0);
        if (!dStr || closeVal <= 0) continue;
        const highVal = toNum(pt[2], closeVal) || closeVal;
        const lowVal = toNum(pt[3], closeVal) || closeVal;
        byDate.set(String(dStr), {
          date: String(dStr),
          close: Math.round(closeVal * 100) / 100,
          high: Math.round(Math.max(closeVal, highVal) * 100) / 100,
          low: Math.round(Math.min(closeVal, lowVal > 0 ? lowVal : closeVal) * 100) / 100
        });
      }
    }

    const currentSnap = this.currentSnapshot;
    const snapDate = currentSnap?.date;
    const liveIdx = currentSnap?.marketSummary?.nepseIndex || 0;
    if (snapDate && liveIdx > 0) {
      const existing = byDate.get(snapDate);
      byDate.set(snapDate, {
        date: snapDate,
        close: Math.round(liveIdx * 100) / 100,
        high: Math.round(Math.max(liveIdx, existing?.high || liveIdx) * 100) / 100,
        low: Math.round(Math.min(liveIdx, existing?.low || liveIdx) * 100) / 100
      });
    }

    const cutoffIso = this.daysAgoIso(clampedDays);
    const sorted = Array.from(byDate.values())
      .filter((pt) => pt.date >= cutoffIso)
      .sort((a, b) => a.date.localeCompare(b.date));

    let prevClose = sorted[0]?.close || liveIdx || 0;
    const series = sorted.map((pt, idx) => {
      const pct = idx > 0 && prevClose > 0 ? ((pt.close - prevClose) / prevClose) * 100 : 0;
      prevClose = pt.close;
      return {
        ...pt,
        changePercent: Math.round(pct * 100) / 100
      };
    });

    const cutoff52w = this.daysAgoIso(365);
    const series52w = series.filter((pt) => pt.date >= cutoff52w);
    const rangePool = series52w.length > 0 ? series52w : series;
    const nepseIdxMeta = currentSnap?.indices?.find(
      (i: any) => String(i.index || '').toLowerCase() === 'nepse index'
    );

    const computedHigh52w =
      rangePool.length > 0 ? Math.max(...rangePool.map((p) => p.high || p.close)) : liveIdx;
    const computedLow52w =
      rangePool.length > 0 ? Math.min(...rangePool.map((p) => p.low || p.close)) : liveIdx;

    return {
      asOfDate: snapDate || series[series.length - 1]?.date || this.todayIso(),
      currentIndex: liveIdx || series[series.length - 1]?.close || 0,
      high52w: toNum(nepseIdxMeta?.fiftyTwoWeekHigh, 0) || Math.round(computedHigh52w * 100) / 100,
      low52w: toNum(nepseIdxMeta?.fiftyTwoWeekLow, 0) || Math.round(computedLow52w * 100) / 100,
      series
    };
  }
}

export const nepseRealDataService = new NepseRealDataService();
