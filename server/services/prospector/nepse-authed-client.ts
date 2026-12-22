/**
 * NEPSE Official API client — REAL exchange data.
 *
 * Talks directly to the Nepal Stock Exchange's public web API
 * (https://www.nepalstock.com/api/...), which is protected by a
 * WASM-Salter anti-bot scheme:
 *
 *   1. GET  /assets/prod/css.wasm            — obfuscation module
 *   2. GET  /api/authenticate/prove         — accessToken + 5 salts (35s TTL)
 *   3. Token parsed by removing chars at positions computed via WASM exports
 *      (cdx/rdx/bdx/ndx/mdx), then sent as `Authorization: Salter <token>`.
 *   4. Floorsheet POST additionally requires a per-session computed body id:
 *      pid = DUMMY[marketId] + marketId + 2*dayOfMonth(NPT)
 *      bodyId = pid + salts[pid%10<4 ? 1 : 3]*day - salts[(pid%10<4 ? 1 : 3)-1]
 *      (verified against the live exchange web bundle).
 *
 * Ported and corrected from Nepse_Stonk's server/services/nepseLiveClient.ts
 * (their floorsheet salt indexing is off by one vs the current production bundle).
 */
import fs from 'fs';
import path from 'path';

const NEPSE_BASE = 'https://www.nepalstock.com';
const WASM_CACHE = path.join(process.cwd(), '.nepse-cache', 'css.wasm');

const DUMMY_DATA = [
  147, 117, 239, 143, 157, 312, 161, 612, 512, 804, 411, 527, 170, 511, 421, 667, 764, 621, 301, 106, 133, 793, 411,
  511, 312, 423, 344, 346, 653, 758, 342, 222, 236, 811, 711, 611, 122, 447, 128, 199, 183, 135, 489, 703, 800, 745,
  152, 863, 134, 211, 142, 564, 375, 793, 212, 153, 138, 153, 648, 611, 151, 649, 318, 143, 117, 756, 119, 141, 717,
  113, 112, 146, 162, 660, 693, 261, 362, 354, 251, 641, 157, 178, 631, 192, 734, 445, 192, 883, 187, 122, 591, 731,
  852, 384, 565, 596, 451, 772, 624, 691
];

interface NepseWasmExports {
  cdx: (a: number, b: number, c: number, d: number, e: number) => number;
  rdx: (a: number, b: number, c: number, d: number, e: number) => number;
  bdx: (a: number, b: number, c: number, d: number, e: number) => number;
  ndx: (a: number, b: number, c: number, d: number, e: number) => number;
  mdx: (a: number, b: number, c: number, d: number, e: number) => number;
}

export interface ProveResponse {
  serverTime: number;
  accessToken: string;
  salt1: number; salt2: number; salt3: number; salt4: number; salt5: number;
  isDisplayActive?: boolean;
}

export interface MarketOpen { isOpen: string; asOf: string; id: number }

export interface LiveQuote {
  securityId: number;
  symbol: string;
  securityName: string;
  openPrice: number;
  highPrice: number;
  lowPrice: number;
  totalTradeQuantity: number;
  totalTradeValue: number;
  lastTradedPrice: number;
  percentageChange: number;
  previousClose: number;
  lastUpdatedDateTime?: string;
}

export interface IndexEntry {
  id: number;
  index: string;
  currentValue: number;
  change: number;
  perChange: number;
  high?: number;
  low?: number;
  previousClose?: number;
}

export interface HistoryRow {
  businessDate: string;
  totalTrades: number;
  totalTradedQuantity: number;
  totalTradedValue: number;
  highPrice: number;
  lowPrice: number;
  closePrice: number;
  openPrice?: number;
  previousClose?: number;
}

export interface IndexHistoryRow {
  id?: number;
  businessDate: string;
  openIndex: number;
  highIndex: number;
  lowIndex: number;
  closingIndex: number;
  turnoverValue?: number;
  turnoverVolume?: number;
  totalTransaction?: number;
}

export interface FloorsheetRecord {
  contractId: number;
  stockSymbol: string;
  buyerMemberId: number | null;
  sellerMemberId: number | null;
  contractQuantity: number;
  contractRate: number;
  contractAmount: number;
  businessDate: string;
  tradeTime?: string;
  stockId?: number;
  buyerBrokerName?: string | null;
  sellerBrokerName?: string | null;
}

export interface CorporateActionRow {
  activeStatus: string;
  submittedDate?: string;
  ratioNum?: number | null;
  ratioDen?: number | null;
  cashDividend?: number | null;
  bonusPercentage?: number | null;
  rightPercentage?: number | null;
  rightAmountPerShare?: number | null;
  fiscalYear?: string | null;
  sdId?: number;
}

export interface SecurityRow {
  id: number;
  symbol: string;
  companyName: string;
  sectorName: string;
  status?: string;
  instrumentType?: string;
}

export interface MarketSummaryRow { detail: string; value: number }
export interface MarketDayHistoryRow { businessDate: string; totalTurnover: number; totalTradedShares: number; totalTransactions: number; tradedScrips: number }
export interface SectorRow { businessDate: string; sectorName: string; turnOverValues: number; turnOverVolume: number; totalTransaction: number }
export interface TopTenRow { symbol: string; shareTraded: number; closingPrice: number; securityName: string; securityId: number }

/* --------- Phase 1 (Data Prospector) endpoint types — verified live --------- */

/** One row of /api/nots/news/media/company-news — the event-calendar corpus.
 *  newsBody is a deterministic key-value block (AGM Date: …, Book Close Date: …,
 *  Cash Dividend: …); ~9k rows spanning 2019→present. */
export interface CompanyNewsRow {
  id: number;
  boardMeetingDate: string | null;
  publishedDate: string;      // ISO date-time
  approvedDate?: string;
  newsHeadline: string;
  newsBody: string;
  newsSource?: string;
  newsType?: string | null;
  securityId: number;
  symbol: string;
  securityName: string | null;
  filePath?: string | null;
}

/** Exchange disclosure messages — price adjustments for bonus/right issues. */
export interface ExchangeMessage {
  id: number;
  messageTitle: string;      // "Price Adjusted - LSL"
  messageBody: string;       // "Price Adjusted - LSL|Adjusted Price for … is Rs. 273.33 for 5 % of Bonus Share."
  expiryDate: string | null; // effective date shown on the exchange
  filePath?: string | null;
}

export interface HolidayRow {
  holidayDate: string;        // YYYY-MM-DD
  holidayDescription: string;
}

/** NEPSE notice (circular notices, mostly Devanagari), paged. */
export interface NepseNoticeRow {
  id: number;
  noticeHeading: string;
  noticeBody: string;
  noticeExpiryDate?: string;
  noticeFilePath?: string;
  noticeTypeId?: { id: number; noticeType: string } | null;
}

function baseHeaders(token?: string): Record<string, string> {
  const h: Record<string, string> = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    Accept: 'application/json, text/plain, */*',
    Referer: 'https://www.nepalstock.com/',
    Origin: 'https://www.nepalstock.com'
  };
  if (token) h.Authorization = `Salter ${token}`;
  return h;
}

/** Nepal Standard Time (UTC+5:45) day-of-month. */
export function nptDayOfMonth(now = new Date()): number {
  return new Date(now.getTime() + (5 * 60 + 45) * 60 * 1000).getUTCDate();
}

class NepseOfficialClient {
  private wasm: NepseWasmExports | null = null;
  private wasmPromise: Promise<NepseWasmExports> | null = null;
  private token: string | null = null;
  private salts: number[] = [0, 0, 0, 0, 0];
  private tokenAt = 0;
  private tokenPromise: Promise<void> | null = null;
  private marketOpenCache: { data: MarketOpen; at: number } | null = null;
  private backoffUntil = 0;

  public isBackedOff(): boolean { return Date.now() < this.backoffUntil; }
  private fail(): void { this.backoffUntil = Date.now() + 15000; }
  private ok(): void { this.backoffUntil = 0; }

  private async getWasm(): Promise<NepseWasmExports> {
    if (this.wasm) return this.wasm;
    if (this.wasmPromise) return this.wasmPromise;
    this.wasmPromise = (async () => {
      try {
        let bytes: Buffer | null = null;
        try {
          const res = await fetch(`${NEPSE_BASE}/assets/prod/css.wasm`, { headers: baseHeaders(), signal: AbortSignal.timeout(10000) });
          if (res.ok) bytes = Buffer.from(await res.arrayBuffer());
        } catch { /* fall back to disk */ }
        if (!bytes && fs.existsSync(WASM_CACHE)) bytes = fs.readFileSync(WASM_CACHE);
        if (!bytes) throw new Error('css.wasm unavailable');
        const cacheDir = path.dirname(WASM_CACHE);
        if (!fs.existsSync(cacheDir)) fs.mkdirSync(cacheDir, { recursive: true });
        fs.writeFileSync(WASM_CACHE, bytes);
        const { instance } = await WebAssembly.instantiate(new Uint8Array(bytes));
        const exp = instance.exports as unknown as NepseWasmExports;
        if (typeof exp.cdx !== 'function') throw new Error('bad wasm exports');
        this.wasm = exp;
        return exp;
      } finally {
        this.wasmPromise = null;
      }
    })();
    return this.wasmPromise;
  }

  /** Fresh Salter token (35 s TTL — the exchange rotates it). */
  private async auth(force = false): Promise<void> {
    if (!force && this.token && Date.now() - this.tokenAt < 30000) return;
    if (this.tokenPromise && !force) return this.tokenPromise;
    this.tokenPromise = (async () => {
      const wasm = await this.getWasm();
      const res = await fetch(`${NEPSE_BASE}/api/authenticate/prove`, { headers: baseHeaders(), signal: AbortSignal.timeout(8000) });
      if (!res.ok) { this.fail(); throw new Error(`prove ${res.status}`); }
      const d = (await res.json()) as ProveResponse;
      const s = [d.salt1, d.salt2, d.salt3, d.salt4, d.salt5];
      const [s1, s2, s3, s4, s5] = s;
      // Exact WASM argument order (s4 before s3 for the last four).
      const n = wasm.cdx(s1, s2, s3, s4, s5);
      const l = wasm.rdx(s1, s2, s4, s3, s5);
      const o = wasm.bdx(s1, s2, s4, s3, s5);
      const p = wasm.ndx(s1, s2, s4, s3, s5);
      const q = wasm.mdx(s1, s2, s4, s3, s5);
      this.token = (
        d.accessToken.slice(0, n) + d.accessToken.slice(n + 1, l) + d.accessToken.slice(l + 1, o) +
        d.accessToken.slice(o + 1, p) + d.accessToken.slice(p + 1, q) + d.accessToken.slice(q + 1)
      );
      this.salts = s;
      this.tokenAt = Date.now();
      this.ok();
    })();
    try { await this.tokenPromise; } finally { this.tokenPromise = null; }
  }

  private async getJson<T>(apiPath: string, timeoutMs = 8000): Promise<T | null> {
    if (this.isBackedOff()) return null;
    try {
      await this.auth();
      const attempt = async (force: boolean): Promise<{ ok: boolean; status: number; data: T | null }> => {
        if (force) await this.auth(true);
        const res = await fetch(`${NEPSE_BASE}${apiPath}`, { headers: baseHeaders(this.token ?? undefined), signal: AbortSignal.timeout(timeoutMs) });
        if (!res.ok) return { ok: false, status: res.status, data: null };
        return { ok: true, status: res.status, data: (await res.json()) as T };
      };
      let r = await attempt(false);
      if (!r.ok && (r.status === 401 || r.status === 403)) r = await attempt(true);
      if (!r.ok) { if (r.status === 429 || r.status === 0 || r.status >= 500) this.fail(); return null; }
      this.ok();
      return r.data;
    } catch { this.fail(); return null; }
  }

  /* ---------------------------- Endpoints ---------------------------- */

  async getMarketOpen(force = false): Promise<MarketOpen | null> {
    if (!force && this.marketOpenCache && Date.now() - this.marketOpenCache.at < 5000) return this.marketOpenCache.data;
    const res = await this.getJson<MarketOpen>('/api/nots/nepse-data/market-open', 6000);
    if (res && typeof res.id === 'number') { this.marketOpenCache = { data: res, at: Date.now() }; return res; }
    return this.marketOpenCache?.data ?? null;
  }

  async getLiveQuotes(): Promise<LiveQuote[] | null> {
    const raw = await this.getJson<Array<Partial<LiveQuote>>>('/api/nots/lives-market', 8000);
    if (!Array.isArray(raw)) return null;
    // The exchange serializes numbers as strings — coerce once at the boundary.
    return raw.map((q) => ({
      securityId: Number(q.securityId),
      symbol: String(q.symbol ?? ''),
      securityName: String(q.securityName ?? ''),
      openPrice: Number(q.openPrice) || 0,
      highPrice: Number(q.highPrice) || 0,
      lowPrice: Number(q.lowPrice) || 0,
      totalTradeQuantity: Number(q.totalTradeQuantity) || 0,
      totalTradeValue: Number(q.totalTradeValue) || 0,
      lastTradedPrice: Number(q.lastTradedPrice) || 0,
      percentageChange: Number(q.percentageChange) || 0,
      previousClose: Number(q.previousClose) || 0,
      lastUpdatedDateTime: q.lastUpdatedDateTime,
    }));
  }

  async getIndices(): Promise<IndexEntry[] | null> {
    const res = await this.getJson<IndexEntry[]>('/api/nots/nepse-index', 6000);
    return Array.isArray(res) ? res : null;
  }

  async getSubIndices(): Promise<IndexEntry[] | null> {
    const res = await this.getJson<IndexEntry[]>('/api/nots', 6000);
    return Array.isArray(res) ? res : null;
  }

  async getMarketSummary(): Promise<MarketSummaryRow[] | null> {
    const res = await this.getJson<MarketSummaryRow[]>('/api/nots/market-summary', 6000);
    return Array.isArray(res) ? res : null;
  }

  async getCompanyList(): Promise<SecurityRow[] | null> {
    const res = await this.getJson<SecurityRow[]>('/api/nots/company/list', 12000);
    return Array.isArray(res) ? res : null;
  }

  async getSectorwise(): Promise<SectorRow[] | null> {
    const res = await this.getJson<SectorRow[]>('/api/nots/sectorwise', 6000);
    return Array.isArray(res) ? res : null;
  }

  async getTopTen(): Promise<TopTenRow[] | null> {
    const res = await this.getJson<TopTenRow[]>('/api/nots/top-ten/trade', 6000);
    return Array.isArray(res) ? res : null;
  }

  async getMarketSummaryHistory(): Promise<MarketDayHistoryRow[] | null> {
    const res = await this.getJson<MarketDayHistoryRow[]>('/api/nots/market-summary-history', 8000);
    return Array.isArray(res) ? res : null;
  }

  /** Paged OHLCV history for one security (dates as YYYY-MM-DD, NPT). */
  async getSecurityHistory(securityId: number, startDate: string, endDate: string, size = 500, page = 0): Promise<{ rows: HistoryRow[]; totalElements: number } | null> {
    const res = await this.getJson<{ content: HistoryRow[]; totalElements?: number }>(
      `/api/nots/market/history/security/${securityId}?page=${page}&size=${size}&sort=businessDate,desc&startDate=${startDate}&endDate=${endDate}`, 9000
    );
    if (!res || !Array.isArray(res.content)) return null;
    return { rows: res.content, totalElements: res.totalElements ?? res.content.length };
  }

  async getIndexHistory(indexId: number, page = 0, size = 500, startDate?: string, endDate?: string): Promise<IndexHistoryRow[] | null> {
    let apiPath = `/api/nots/index/history/${indexId}?page=${page}&size=${size}&sort=businessDate,desc`;
    if (startDate) apiPath += `&startDate=${startDate}`;
    if (endDate) apiPath += `&endDate=${endDate}`;
    const res = await this.getJson<{ content: IndexHistoryRow[] }>(apiPath, 12000);
    if (!res || !Array.isArray(res.content)) return null;
    return res.content;
  }

  async getCorporateActions(securityId: number): Promise<CorporateActionRow[] | null> {
    const res = await this.getJson<CorporateActionRow[]>(`/api/nots/security/corporate-actions/${securityId}`, 6000);
    return Array.isArray(res) ? res : null;
  }

  /* ---------------- Phase 1 (Data Prospector) endpoints ---------------- */

  /** Full company-news corpus — the event calendar (~5 MB, single request). */
  async getCompanyNews(): Promise<CompanyNewsRow[] | null> {
    const res = await this.getJson<CompanyNewsRow[]>('/api/nots/news/media/company-news', 90_000);
    if (!Array.isArray(res)) return null;
    return res.map((r) => ({
      id: Number(r.id),
      boardMeetingDate: r.boardMeetingDate ?? null,
      publishedDate: String(r.publishedDate ?? ''),
      approvedDate: r.approvedDate,
      newsHeadline: String(r.newsHeadline ?? ''),
      newsBody: String(r.newsBody ?? ''),
      newsSource: r.newsSource,
      newsType: r.newsType ?? null,
      securityId: Number(r.securityId),
      symbol: String(r.symbol ?? ''),
      securityName: r.securityName ?? null,
      filePath: r.filePath ?? null,
    }));
  }

  /** Exchange disclosure messages (price adjustments for bonus/right issues). */
  async getExchangeMessages(): Promise<ExchangeMessage[] | null> {
    const res = await this.getJson<{ exchangeMessages?: ExchangeMessage[] }>(
      '/api/nots/news/companies/disclosure', 20_000
    );
    const msgs = res?.exchangeMessages;
    if (!Array.isArray(msgs)) return null;
    return msgs.map((m) => ({
      id: Number(m.id),
      messageTitle: String(m.messageTitle ?? ''),
      messageBody: String(m.messageBody ?? ''),
      expiryDate: m.expiryDate ?? null,
      filePath: m.filePath ?? null,
    }));
  }

  /** Years with published holiday calendars (2007 … 2027). */
  async getHolidayYears(): Promise<number[] | null> {
    const res = await this.getJson<number[]>('/api/nots/holiday/year', 8000);
    return Array.isArray(res) ? res.map(Number) : null;
  }

  /** Holiday calendar for one Gregorian year. */
  async getHolidayList(year: number): Promise<HolidayRow[] | null> {
    const res = await this.getJson<HolidayRow[]>(`/api/nots/holiday/list?year=${year}`, 8000);
    if (!Array.isArray(res)) return null;
    return res
      .map((h) => ({ holidayDate: String(h.holidayDate ?? '').slice(0, 10), holidayDescription: String(h.holidayDescription ?? '') }))
      .filter((h) => /^\d{4}-\d{2}-\d{2}$/.test(h.holidayDate));
  }

  /** NEPSE official notices, paged (Spring pageable, 0-indexed). */
  async getNoticesPage(page = 0): Promise<{ rows: NepseNoticeRow[]; totalElements: number } | null> {
    const res = await this.getJson<{ content?: NepseNoticeRow[]; totalElements?: number }>(
      `/api/nots/news/notice/all?page=${page}`, 10_000
    );
    if (!res || !Array.isArray(res.content)) return null;
    return { rows: res.content, totalElements: res.totalElements ?? res.content.length };
  }

  async getMarketDepth(securityId: number): Promise<{ totalBuyQty: number; totalSellQty: number; marketDepth?: { buyMarketDepthList?: Array<{ orderBookOrderPrice: number; quantity: number; orderCount: number }>; sellMarketDepthList?: Array<{ orderBookOrderPrice: number; quantity: number; orderCount: number }> } } | null> {
    return this.getJson(`/api/nots/nepse-data/marketdepth/${securityId}`, 6000);
  }

  /** Live floorsheet page — the full trade tape, with the session's body id. */
  async getFloorsheet(page = 0, size = 500): Promise<{ trades: FloorsheetRecord[]; totalElements: number; totalAmount?: number; totalQty?: number } | null> {
    if (this.isBackedOff()) return null;
    try {
      const open = await this.getMarketOpen(true);
      if (!open || typeof open.id !== 'number') return null;
      await this.auth();
      const day = nptDayOfMonth();
      const dummy = DUMMY_DATA[open.id] ?? DUMMY_DATA[open.id % DUMMY_DATA.length] ?? 147;
      const pid = dummy + open.id + 2 * day;
      const a = pid % 10 < 4 ? 1 : 3;
      // Bundle-accurate indexing: salts[a] * day - salts[a-1].
      const bodyId = Math.round(pid + this.salts[a] * day - this.salts[a - 1]);
      const doFetch = async (): Promise<Response> => {
        const h = baseHeaders(this.token ?? undefined);
        h['Content-Type'] = 'application/json';
        return fetch(`${NEPSE_BASE}/api/nots/nepse-data/floorsheet?page=${page}&size=${size}&sort=contractId,desc`, {
          method: 'POST', headers: h, body: JSON.stringify({ id: bodyId }), signal: AbortSignal.timeout(9000)
        });
      };
      let res = await doFetch();
      if (res.status === 401 || res.status === 403) {
        await this.auth(true);
        res = await doFetch();
      }
      if (!res.ok) { if (res.status === 429) this.fail(); return null; }
      const raw = (await res.json()) as {
        floorsheets?: { content: FloorsheetRecord[]; totalElements?: number };
        content?: FloorsheetRecord[];
        totalElements?: number; totalAmount?: number; totalQty?: number;
      };
      const rawTrades = raw?.floorsheets?.content ?? raw?.content ?? [];
      if (!Array.isArray(rawTrades)) return null;
      // Coerce stringified numbers from the exchange at the boundary.
      const trades: FloorsheetRecord[] = rawTrades.map((t) => ({
        contractId: Number(t.contractId),
        stockSymbol: String(t.stockSymbol ?? ''),
        buyerMemberId: t.buyerMemberId == null ? null : Number(t.buyerMemberId),
        sellerMemberId: t.sellerMemberId == null ? null : Number(t.sellerMemberId),
        contractQuantity: Number(t.contractQuantity) || 0,
        contractRate: Number(t.contractRate) || 0,
        contractAmount: Number(t.contractAmount) || 0,
        businessDate: String(t.businessDate ?? ''),
        tradeTime: t.tradeTime,
        stockId: t.stockId == null ? undefined : Number(t.stockId),
        buyerBrokerName: t.buyerBrokerName ?? null,
        sellerBrokerName: t.sellerBrokerName ?? null,
      }));
      return {
        trades,
        totalElements: raw?.floorsheets?.totalElements ?? raw?.totalElements ?? trades.length,
        totalAmount: raw?.totalAmount, totalQty: raw?.totalQty
      };
    } catch { this.fail(); return null; }
  }
}

const g = globalThis as unknown as { __nepseClient?: NepseOfficialClient };
export const nepse: NepseOfficialClient = g.__nepseClient ?? new NepseOfficialClient();
g.__nepseClient = nepse;
