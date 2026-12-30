import { describe, expect, it } from 'vitest';
import type { NepseFloorSheetTrade } from '../data/floorsheetData';
import type { NepseStock } from '../data/nepseData';
import {
  computeVwapDeviationPercent,
  getInstitutionalSmartMoneyOverview,
  getStockSmartMoneyProfile,
} from './institutionalSmartMoney';

function makeStock(overrides: Partial<NepseStock> = {}): NepseStock {
  return {
    symbol: 'NABIL',
    name: 'Nabil Bank Limited',
    sector: 'Commercial Banks',
    ltp: 520,
    change: 5,
    changePercent: 0.97,
    high: 525,
    low: 510,
    open: 515,
    previousClose: 515,
    volume: 100000,
    turnover: 52000000,
    marketCapCrores: 10000,
    peRatio: 20,
    eps: 26,
    bookValue: 220,
    dividendYield: 2,
    high52w: 600,
    low52w: 400,
    historicalPrices: [],
    quarterlyFinancials: [],
    description: '',
    keyInsights: [],
    ...overrides,
  };
}

function makeBlockTrade(overrides: Partial<NepseFloorSheetTrade> = {}): NepseFloorSheetTrade {
  return {
    tradeId: 1,
    symbol: 'NABIL',
    buyerBroker: 58,
    sellerBroker: 12,
    quantity: 4000,
    rate: 510,
    amount: 2040000,
    time: '',
    date: '2026-07-29',
    ...overrides,
  };
}

describe('computeVwapDeviationPercent', () => {
  it('computes deviation vs archived VWAP when post-2026-07-23 and VWAP is present', () => {
    expect(computeVwapDeviationPercent(510, 500, '2026-07-29')).toBe(2);
    expect(computeVwapDeviationPercent(490, 500, '2026-07-23')).toBe(-2);
  });

  it('returns null pre-2026-07-23 even if a VWAP number is passed', () => {
    expect(computeVwapDeviationPercent(510, 500, '2026-07-22')).toBeNull();
  });

  it('returns null when archived VWAP is absent, zero, or non-finite', () => {
    expect(computeVwapDeviationPercent(510, null, '2026-07-29')).toBeNull();
    expect(computeVwapDeviationPercent(510, undefined, '2026-07-29')).toBeNull();
    expect(computeVwapDeviationPercent(510, 0, '2026-07-29')).toBeNull();
    expect(computeVwapDeviationPercent(510, Number.NaN, '2026-07-29')).toBeNull();
  });
});

describe('institutionalSmartMoney VWAP deviation (no LTP fallback)', () => {
  it('returns null vwapDeviationPercent when stock.vwap is absent even when ltp is set', () => {
    const stocks = [makeStock({ ltp: 520, vwap: undefined })];
    const trades = [makeBlockTrade({ rate: 510, date: '2026-07-29' })];
    const overview = getInstitutionalSmartMoneyOverview(stocks, trades, {});
    const profile = getStockSmartMoneyProfile('NABIL', stocks, trades, {});

    expect(overview.recentBlockTrades).toHaveLength(1);
    expect(overview.recentBlockTrades[0].vwapDeviationPercent).toBeNull();
    expect(profile.blockTrades).toHaveLength(1);
    expect(profile.blockTrades[0].vwapDeviationPercent).toBeNull();
  });

  it('uses archived VWAP (not LTP) when present post-2026-07-23', () => {
    const stocks = [makeStock({ ltp: 520, vwap: 500 })];
    const trades = [makeBlockTrade({ rate: 510, date: '2026-07-29' })];
    const overview = getInstitutionalSmartMoneyOverview(stocks, trades, {});
    const profile = getStockSmartMoneyProfile('NABIL', stocks, trades, {});

    // Against LTP 520 this would have been -1.92%; against archived VWAP 500 it is +2%.
    expect(overview.recentBlockTrades[0].vwapDeviationPercent).toBe(2);
    expect(profile.blockTrades[0].vwapDeviationPercent).toBe(2);
  });

  it('returns null for pre-2026-07-23 trades even if archivedVwapBySymbol is passed', () => {
    const stocks = [makeStock({ ltp: 520, vwap: 500 })];
    const trades = [makeBlockTrade({ rate: 510, date: '2026-07-22' })];
    const overview = getInstitutionalSmartMoneyOverview(stocks, trades, {}, { NABIL: 500 });
    expect(overview.recentBlockTrades[0].vwapDeviationPercent).toBeNull();
  });
});
