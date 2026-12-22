import fs from 'fs';
import path from 'path';

const NEPSE_BASE = 'https://www.nepalstock.com';
const WASM_CACHE_PATH = path.join(process.cwd(), 'server', 'cache', 'nepse_css.wasm');

// Verified NEPSE floorsheet & market-depth salt offset table from official web client bundle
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

interface ProveTokenResponse {
  serverTime: number;
  accessToken: string;
  refreshToken: string;
  salt1: number;
  salt2: number;
  salt3: number;
  salt4: number;
  salt5: number;
}

export interface NepseScheduleInfo {
  isTradingDay: boolean;
  isWithinTradingHours: boolean;
  nptDate: string;
  nptTime: string;
  nptDayName: string;
  tradingDaysLabel: string;
  hoursLabel: string;
  statusNote: string;
}

export interface OfficialMarketOpen {
  isOpen: string; // 'OPEN' | 'CLOSE'
  asOf: string;
  id: number;
}

export interface OfficialDepthRow {
  securityId: number;
  orderBookOrderPrice: number;
  quantity: number;
  orderCount: number;
  isBuy: number; // 1 = buy, 2 = sell
}

export interface OfficialMarketDepthResponse {
  totalBuyQty: number;
  totalSellQty: number;
  marketDepth?: {
    buyMarketDepthList?: OfficialDepthRow[];
    sellMarketDepthList?: OfficialDepthRow[];
  };
}

export interface OfficialLiveQuote {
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
  averageTradedPrice?: number;
}

export interface OfficialIndexEntry {
  id: number;
  index: string;
  currentValue: number;
  change: number;
  perChange: number;
  high?: number;
  low?: number;
  previousClose?: number;
}

export interface OfficialFloorsheetRecord {
  contractId: number;
  stockSymbol: string;
  buyerMemberId: number | null;
  sellerMemberId: number | null;
  contractQuantity: number;
  contractRate: number;
  contractAmount: number;
  businessDate: string;
  tradeTime: string;
  securityId?: number;
}

function getNepseHeaders(token?: string): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    Accept: 'application/json, text/plain, */*',
    Referer: 'https://www.nepalstock.com/',
    Origin: 'https://www.nepalstock.com'
  };
  if (token) {
    headers.Authorization = `Salter ${token}`;
  }
  return headers;
}

/**
 * Computes current Nepal Time (+5:45) and enforces official Mon–Fri (11:00–15:00 NPT)
 * schedule (Saturday & Sunday closed until further official notice).
 */
export function getNepseScheduleNpt(nowMs = Date.now()): NepseScheduleInfo {
  const nptMs = nowMs + (5 * 60 + 45) * 60 * 1000;
  const nptDateObj = new Date(nptMs);
  const day = nptDateObj.getUTCDay(); // 0 = Sun, 1 = Mon ... 5 = Fri, 6 = Sat
  const hour = nptDateObj.getUTCHours();
  const minute = nptDateObj.getUTCMinutes();
  const second = nptDateObj.getUTCSeconds();

  const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const nptDayName = dayNames[day] || 'Unknown';
  const nptDate = nptDateObj.toISOString().slice(0, 10);
  const nptTime = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')} NPT`;

  // Monday (1) through Friday (5) are official trading days; Sunday (0) and Saturday (6) are CLOSED
  const isTradingDay = day >= 1 && day <= 5;
  const minutesSinceMidnight = hour * 60 + minute;
  const isWithinTradingHours = isTradingDay && minutesSinceMidnight >= 11 * 60 && minutesSinceMidnight < 15 * 60;

  let statusNote = 'Continuous Session Open (Mon–Fri 11:00–15:00 NPT)';
  if (!isTradingDay) {
    statusNote = `Exchange Closed (${nptDayName} · Sat & Sun Closed)`;
  } else if (minutesSinceMidnight < 11 * 60) {
    statusNote = minutesSinceMidnight >= 10 * 60 + 30 ? 'Pre-Open Session (10:30–10:45 NPT)' : 'Pre-Market (Opens 11:00 NPT)';
  } else if (minutesSinceMidnight >= 15 * 60) {
    statusNote = 'Post-Close / Daily Settlement (Closed 15:00 NPT)';
  }

  return {
    isTradingDay,
    isWithinTradingHours,
    nptDate,
    nptTime,
    nptDayName,
    tradingDaysLabel: 'Mon–Fri (Sun & Sat Closed)',
    hoursLabel: '11:00–15:00 NPT',
    statusNote
  };
}

class NepseLiveClient {
  private wasmExports: NepseWasmExports | null = null;
  private wasmPromise: Promise<NepseWasmExports> | null = null;

  private cachedToken: string | null = null;
  private cachedSalts: [number, number, number, number, number] = [0, 0, 0, 0, 0];
  private tokenFetchedAtMs = 0;
  private tokenPromise: Promise<{ token: string; salts: [number, number, number, number, number] }> | null = null;

  private marketOpenCache: { data: OfficialMarketOpen; fetchedAt: number } | null = null;
  private backoffUntilMs = 0;
  private consecutiveFailures = 0;

  public isBackedOff(): boolean {
    return Date.now() < this.backoffUntilMs;
  }

  public getRateLimitStatus() {
    return {
      isBackedOff: this.isBackedOff(),
      consecutiveFailures: this.consecutiveFailures,
      retryAfterMs: Math.max(0, this.backoffUntilMs - Date.now())
    };
  }

  private recordSuccess(): void {
    this.consecutiveFailures = 0;
    this.backoffUntilMs = 0;
  }

  private recordFailure(status?: number): void {
    this.consecutiveFailures += 1;
    const baseMs = status === 429 ? 15000 : 5000;
    const delay = Math.min(60000, baseMs * Math.pow(2, Math.min(4, this.consecutiveFailures - 1)));
    this.backoffUntilMs = Date.now() + delay;
  }

  private async getWasmExports(): Promise<NepseWasmExports> {
    if (this.wasmExports) return this.wasmExports;
    if (this.wasmPromise) return this.wasmPromise;

    this.wasmPromise = (async () => {
      try {
        let bytes: Buffer | null = null;
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 10000);
          const res = await fetch(`${NEPSE_BASE}/assets/prod/css.wasm`, {
            signal: controller.signal,
            headers: getNepseHeaders()
          });
          clearTimeout(timer);
          if (res.ok) {
            const arr = await res.arrayBuffer();
            bytes = Buffer.from(arr);
            const cacheDir = path.dirname(WASM_CACHE_PATH);
            if (!fs.existsSync(cacheDir)) fs.mkdirSync(cacheDir, { recursive: true });
            fs.writeFileSync(WASM_CACHE_PATH, bytes);
          }
        } catch {
          // fallback to disk copy
        }

        if (!bytes && fs.existsSync(WASM_CACHE_PATH)) {
          bytes = fs.readFileSync(WASM_CACHE_PATH);
        }

        if (!bytes) {
          throw new Error('Failed to load official NEPSE css.wasm authenticator');
        }

        const compiled = await WebAssembly.instantiate(new Uint8Array(bytes));
        const exports = compiled.instance.exports as unknown as NepseWasmExports;
        if (typeof exports.cdx !== 'function' || typeof exports.rdx !== 'function') {
          throw new Error('Unexpected WASM exports in NEPSE css.wasm');
        }
        this.wasmExports = exports;
        return exports;
      } finally {
        this.wasmPromise = null;
      }
    })();

    return this.wasmPromise;
  }

  private parseAccessToken(rawToken: string, salts: [number, number, number, number, number], wasm: NepseWasmExports): string {
    const [s1, s2, s3, s4, s5] = salts;
    // Exact NEPSE WASM argument ordering: note s4 before s3 for rdx/bdx/ndx/mdx
    const n = wasm.cdx(s1, s2, s3, s4, s5);
    const l = wasm.rdx(s1, s2, s4, s3, s5);
    const o = wasm.bdx(s1, s2, s4, s3, s5);
    const p = wasm.ndx(s1, s2, s4, s3, s5);
    const q = wasm.mdx(s1, s2, s4, s3, s5);

    return (
      rawToken.slice(0, n) +
      rawToken.slice(n + 1, l) +
      rawToken.slice(l + 1, o) +
      rawToken.slice(o + 1, p) +
      rawToken.slice(p + 1, q) +
      rawToken.slice(q + 1)
    );
  }

  private async getValidAuth(forceRefresh = false): Promise<{ token: string; salts: [number, number, number, number, number] }> {
    const tokenAge = Date.now() - this.tokenFetchedAtMs;
    if (!forceRefresh && this.cachedToken && tokenAge < 35000) {
      return { token: this.cachedToken, salts: this.cachedSalts };
    }

    if (this.tokenPromise && !forceRefresh) {
      return this.tokenPromise;
    }

    this.tokenPromise = (async () => {
      try {
        const wasm = await this.getWasmExports();
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        const res = await fetch(`${NEPSE_BASE}/api/authenticate/prove`, {
          signal: controller.signal,
          headers: getNepseHeaders()
        });
        clearTimeout(timer);

        if (!res.ok) {
          this.recordFailure(res.status);
          throw new Error(`NEPSE /api/authenticate/prove returned ${res.status}`);
        }

        const data = (await res.json()) as ProveTokenResponse;
        const salts: [number, number, number, number, number] = [
          data.salt1,
          data.salt2,
          data.salt3,
          data.salt4,
          data.salt5
        ];
        const parsed = this.parseAccessToken(data.accessToken, salts, wasm);

        this.cachedToken = parsed;
        this.cachedSalts = salts;
        this.tokenFetchedAtMs = Date.now();
        this.recordSuccess();
        return { token: parsed, salts };
      } finally {
        this.tokenPromise = null;
      }
    })();

    return this.tokenPromise;
  }

  private async requestAuthedJson<T>(
    apiPath: string,
    options: { method?: 'GET' | 'POST'; body?: unknown; timeoutMs?: number; skipIfBackedOff?: boolean } = {}
  ): Promise<T | null> {
    if (options.skipIfBackedOff !== false && this.isBackedOff()) {
      return null;
    }

    const doFetch = async (forceAuth: boolean): Promise<{ ok: boolean; status: number; data: T | null }> => {
      const { token } = await this.getValidAuth(forceAuth);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 8000);
      try {
        const headers = getNepseHeaders(token);
        if (options.method === 'POST') {
          headers['Content-Type'] = 'application/json';
        }
        const res = await fetch(`${NEPSE_BASE}${apiPath}`, {
          method: options.method || 'GET',
          headers,
          body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
          signal: controller.signal
        });
        clearTimeout(timer);
        if (!res.ok) {
          return { ok: false, status: res.status, data: null };
        }
        const data = (await res.json()) as T;
        return { ok: true, status: res.status, data };
      } catch {
        clearTimeout(timer);
        return { ok: false, status: 0, data: null };
      }
    };

    try {
      let attempt = await doFetch(false);
      if (!attempt.ok && (attempt.status === 401 || attempt.status === 403)) {
        // Refresh Salter token once cleanly
        this.cachedToken = null;
        attempt = await doFetch(true);
      }

      if (!attempt.ok) {
        if (attempt.status === 429 || attempt.status === 0 || attempt.status >= 500) {
          this.recordFailure(attempt.status);
        }
        return null;
      }

      this.recordSuccess();
      return attempt.data;
    } catch {
      return null;
    }
  }

  public async getMarketOpenStatus(force = false): Promise<OfficialMarketOpen | null> {
    if (!force && this.marketOpenCache && Date.now() - this.marketOpenCache.fetchedAt < 5000) {
      return this.marketOpenCache.data;
    }
    const res = await this.requestAuthedJson<OfficialMarketOpen>('/api/nots/nepse-data/market-open', {
      timeoutMs: 6000
    });
    if (res && typeof res.id === 'number') {
      this.marketOpenCache = { data: res, fetchedAt: Date.now() };
      return res;
    }
    return this.marketOpenCache?.data || null;
  }

  public async getLiveMarketQuotes(): Promise<OfficialLiveQuote[] | null> {
    const res = await this.requestAuthedJson<OfficialLiveQuote[]>('/api/nots/lives-market', {
      timeoutMs: 8000
    });
    return Array.isArray(res) ? res : null;
  }

  public async getNepseIndices(): Promise<OfficialIndexEntry[] | null> {
    const res = await this.requestAuthedJson<OfficialIndexEntry[]>('/api/nots/nepse-index', {
      timeoutMs: 6000
    });
    return Array.isArray(res) ? res : null;
  }

  public async getSubIndices(): Promise<OfficialIndexEntry[] | null> {
    const res = await this.requestAuthedJson<OfficialIndexEntry[]>('/api/nots', {
      timeoutMs: 6000
    });
    return Array.isArray(res) ? res : null;
  }

  public async getMarketSummary(): Promise<Array<{ detail: string; value: number }> | null> {
    const res = await this.requestAuthedJson<Array<{ detail: string; value: number }>>('/api/nots/market-summary', {
      timeoutMs: 6000
    });
    return Array.isArray(res) ? res : null;
  }

  public async getCompanyList(): Promise<
    Array<{
      id: number;
      symbol: string;
      companyName: string;
      sectorName: string;
      status?: string;
      instrumentType?: string;
      regulatoryBody?: string;
    }> | null
  > {
    const res = await this.requestAuthedJson<any[]>('/api/nots/company/list', {
      timeoutMs: 10000
    });
    return Array.isArray(res) ? res : null;
  }

  public async getSecurityDetail(securityId: number): Promise<any | null> {
    if (!securityId || securityId <= 0) return null;
    return this.requestAuthedJson<any>(`/api/nots/security/${securityId}`, {
      timeoutMs: 6000
    });
  }

  public async getMarketDepth(securityId: number): Promise<OfficialMarketDepthResponse | null> {
    if (!securityId || securityId <= 0) return null;
    return this.requestAuthedJson<OfficialMarketDepthResponse>(
      `/api/nots/nepse-data/marketdepth/${securityId}`,
      { timeoutMs: 6000 }
    );
  }

  public async getSupplyDemand(): Promise<{ supplyList?: any[]; demandList?: any[] } | null> {
    return this.requestAuthedJson<{ supplyList?: any[]; demandList?: any[] }>(
      '/api/nots/nepse-data/supplydemand',
      { timeoutMs: 6000 }
    );
  }

  private async buildFloorsheetBodyId(): Promise<number | null> {
    const openInfo = await this.getMarketOpenStatus();
    if (!openInfo || typeof openInfo.id !== 'number') return null;

    const auth = await this.getValidAuth();
    const salts = auth.salts;
    const todayDayOfMonth = new Date(Date.now() + (5 * 60 + 45) * 60 * 1000).getUTCDate();
    const dummyVal = DUMMY_DATA[openInfo.id] ?? DUMMY_DATA[openInfo.id % DUMMY_DATA.length] ?? 147;
    const pid = dummyVal + openInfo.id + 2 * todayDayOfMonth;

    const idx = pid % 10 < 4 ? 1 : 3;
    // Bundle-accurate indexing: salts[idx] * day - salts[idx - 1]
    const finalId = Math.round(pid + salts[idx] * todayDayOfMonth - salts[idx - 1]);
    return finalId;
  }

  public async getLiveFloorsheet(page = 0, size = 200): Promise<{
    trades: OfficialFloorsheetRecord[];
    totalElements: number;
    totalTrades?: number;
    totalQty?: number;
    totalAmount?: number;
  } | null> {
    const bodyId = await this.buildFloorsheetBodyId();
    if (bodyId === null) return null;

    const res = await this.requestAuthedJson<any>(
      `/api/nots/nepse-data/floorsheet?page=${page}&size=${size}&sort=contractId,desc`,
      {
        method: 'POST',
        body: { id: bodyId },
        timeoutMs: 9000
      }
    );

    const content: OfficialFloorsheetRecord[] = res?.floorsheets?.content || res?.content || [];
    if (!Array.isArray(content)) return null;

    return {
      trades: content,
      totalElements: Number(res?.floorsheets?.totalElements ?? res?.totalElements ?? content.length),
      totalTrades: Number(res?.totalTrades ?? content.length),
      totalQty: Number(res?.totalQty ?? 0),
      totalAmount: Number(res?.totalAmount ?? 0)
    };
  }
}

export const nepseLiveClient = new NepseLiveClient();
