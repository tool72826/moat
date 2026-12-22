/**
 * PROSPECTOR TYPES (Phase 1)
 * ------------------------------------------------------------------
 * The Prospector's contract surface. This folder is deliberately
 * framework-free and import-portable: nothing here imports Next.js,
 * Prisma, or any app-specific client. All exchange access flows
 * through the `ProspectorApi` interface, so the same collectors run
 * unchanged under the CLI (Node 22 + tsx) or the
 * Nepse_Stonk Express server.
 */

/* ---------------- exchange feed row shapes (minimal, ours) --------------- */

export interface CompanyNewsRow {
  id: number;
  publishedDate: string;       // ISO date-time
  newsHeadline: string;
  newsBody: string;            // deterministic key-value block
  securityId: number;
  symbol: string;
  securityName: string | null;
}

export interface ExchangeMessage {
  id: number;
  messageTitle: string;        // "Price Adjusted - LSL"
  messageBody: string;         // "…|Adjusted Price for … Rs. 273.33 for 5 % of Bonus Share."
  expiryDate: string | null;   // effective date on the exchange board
}

export interface Holiday {
  holidayDate: string;          // YYYY-MM-DD
  holidayDescription: string;
}

export interface FloorsheetPage {
  trades: Array<{
    contractId: number;
    symbol: string;
    buyerBroker: number | null;
    sellerBroker: number | null;
    qty: number;
    rate: number;
    amount: number;
    businessDate: string;
    tradeTime?: string | null;
  }>;
  totalElements: number;
}

export interface MarketOpenStatus {
  isOpen: string;
  asOf: string;
}

export interface SecurityListItem {
  id: number;
  symbol: string;
  companyName: string;
  sectorName: string;
}

export interface SecurityHistoryRow {
  businessDate: string;
  openPrice?: number | null;
  highPrice: number;
  lowPrice: number;
  closePrice: number;
  totalTradedQuantity: number;
  totalTradedValue: number;
  totalTrades?: number;
}

/**
 * The single exchange-access seam. The Nepse_Stonk server wraps its own
 * WASM-Salter client. Collectors never import a client directly.
 */
export interface ProspectorApi {
  getCompanyNews(): Promise<CompanyNewsRow[] | null>;
  getExchangeMessages(): Promise<ExchangeMessage[] | null>;
  getHolidayYears(): Promise<number[] | null>;
  getHolidayList(year: number): Promise<Holiday[] | null>;
  getFloorsheetPage(page: number, size: number): Promise<FloorsheetPage | null>;
  getMarketOpenStatus(): Promise<MarketOpenStatus | null>;
  getCompanyList?(): Promise<SecurityListItem[] | null>;
  getSecurityHistory?(
    securityId: number,
    startDate: string,
    endDate: string,
    size?: number,
    page?: number
  ): Promise<{ rows: SecurityHistoryRow[]; totalElements: number } | null>;
}

/* ---------------- collector reports -------------------------------------- */

export interface DayManifest {
  date: string;                 // YYYY-MM-DD
  source: 'archive-csv' | 'live-api';
  rowsTotal: number;
  rowsValid: number;
  rowsQuarantined: number;
  coverage: number;              // rowsValid / rowsTotal
  bytes: number;
  fetchedAt: string;             // ISO
  topRejectReasons?: Record<string, number>;
}

export interface CollectorReport {
  ok: boolean;
  detail: string;
  daysIngested?: number;
  daysSkipped?: number;
  rowsValid?: number;
  rowsQuarantined?: number;
  coverage?: number;              // weighted rowsValid / rowsTotal
  failures?: string[];
  extras?: Record<string, unknown>;
}
