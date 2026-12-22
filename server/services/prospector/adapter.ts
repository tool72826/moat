/**
 * SERVER ADAPTER (Phase 1 wiring for Nepse_Stonk's Express server).
 * ------------------------------------------------------------------
 * Implements ProspectorApi over the self-contained WASM-Salter client
 * (nepse-authed-client.ts). Swap this file if the server's own
 * nepseLiveClient grows equivalent, live-verified methods — everything
 * else in the prospector stays byte-identical.
 */

import { nepse } from './nepse-authed-client';
import type { CompanyNewsRow, ExchangeMessage, FloorsheetPage, Holiday, MarketOpenStatus, ProspectorApi } from './types';

export const sandboxApi: ProspectorApi = {
  async getCompanyNews(): Promise<CompanyNewsRow[] | null> {
    const rows = await nepse.getCompanyNews();
    if (!rows) return null;
    return rows.map((r) => ({
      id: r.id,
      publishedDate: r.publishedDate,
      newsHeadline: r.newsHeadline,
      newsBody: r.newsBody,
      securityId: r.securityId,
      symbol: r.symbol,
      securityName: r.securityName,
    }));
  },

  async getExchangeMessages(): Promise<ExchangeMessage[] | null> {
    const msgs = await nepse.getExchangeMessages();
    if (!msgs) return null;
    return msgs.map((m) => ({
      id: m.id,
      messageTitle: m.messageTitle,
      messageBody: m.messageBody,
      expiryDate: m.expiryDate,
    }));
  },

  async getHolidayYears(): Promise<number[] | null> {
    return nepse.getHolidayYears();
  },

  async getHolidayList(year: number): Promise<Holiday[] | null> {
    return nepse.getHolidayList(year);
  },

  async getFloorsheetPage(page: number, size: number): Promise<FloorsheetPage | null> {
    const fs = await nepse.getFloorsheet(page, size);
    if (!fs) return null;
    return {
      totalElements: fs.totalElements,
      trades: fs.trades.map((t) => ({
        contractId: t.contractId,
        symbol: t.stockSymbol,
        buyerBroker: t.buyerMemberId,
        sellerBroker: t.sellerMemberId,
        qty: t.contractQuantity,
        rate: t.contractRate,
        amount: t.contractAmount,
        businessDate: t.businessDate ?? '',
        tradeTime: t.tradeTime ?? null,
      })),
    };
  },

  async getMarketOpenStatus(): Promise<MarketOpenStatus | null> {
    const open = await nepse.getMarketOpen();
    return open ? { isOpen: String(open.isOpen), asOf: String(open.asOf ?? '') } : null;
  },

  async getCompanyList() {
    const rows = await nepse.getCompanyList();
    if (!rows) return null;
    return rows.map((r) => ({
      id: r.id,
      symbol: r.symbol,
      companyName: r.companyName,
      sectorName: r.sectorName,
    }));
  },

  async getSecurityHistory(securityId: number, startDate: string, endDate: string, size = 500, page = 0) {
    return nepse.getSecurityHistory(securityId, startDate, endDate, size, page);
  },
};
