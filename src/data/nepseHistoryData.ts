export interface HistoricalPricePoint {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  sma50?: number;
  sma200?: number;
}

export interface CorporateAction {
  year: string;
  fiscalYear: string;
  bonusSharePercent: number;
  cashDividendPercent: number;
  totalDividendPercent: number;
  rightSharePercent?: number;
  bookClosureDate: string;
  agmDate: string;
}

export interface MultiYearFinancial {
  fiscalYear: string;
  revenueCrores: number;
  netIncomeCrores: number;
  eps: number;
  bookValue: number;
  nplPercent?: number;
  carPercent?: number;
  paidUpCapitalCrores: number;
}

export interface StockFullHistory {
  symbol: string;
  priceHistory1Y: HistoricalPricePoint[];
  priceHistory5Y: HistoricalPricePoint[];
  priceHistoryMAX: HistoricalPricePoint[];
  corporateActions: CorporateAction[];
  financials5Y: MultiYearFinancial[];
  allTimeHigh: number;
  allTimeHighDate: string;
  allTimeLow: number;
  allTimeLowDate: string;
  cagr5YPercent: number;
}

export interface NepseIndexMilestone {
  year: string;
  date: string;
  indexLevel: number;
  eventName: string;
  description: string;
  category: 'BULL_PEAK' | 'BEAR_TROUGH' | 'REGULATORY' | 'INFRASTRUCTURE';
}

/**
 * Formats synchronized API detail into a typed StockFullHistory model with real CAGR computation.
 */
export function buildStockFullHistoryFromReal(payload: {
  symbol: string;
  history1Y: HistoricalPricePoint[];
  history5Y: HistoricalPricePoint[];
  historyMAX: HistoricalPricePoint[];
  corporateActions: CorporateAction[];
  financials5Y: MultiYearFinancial[];
  allTimeHigh: number;
  allTimeHighDate: string;
  allTimeLow: number;
  allTimeLowDate: string;
}): StockFullHistory {
  const h5 = payload.history5Y || [];
  let cagr5YPercent = 0;
  if (h5.length >= 2) {
    const startP = h5[0].close;
    const endP = h5[h5.length - 1].close;
    const startMs = Date.parse(h5[0].date);
    const endMs = Date.parse(h5[h5.length - 1].date);
    const years = Math.max(1, (endMs - startMs) / (365.25 * 86400000));
    if (startP > 0 && endP > 0) {
      cagr5YPercent = Math.round(((Math.pow(endP / startP, 1 / years) - 1) * 100) * 100) / 100;
    }
  }

  return {
    symbol: payload.symbol,
    priceHistory1Y: payload.history1Y || [],
    priceHistory5Y: h5,
    priceHistoryMAX: payload.historyMAX || [],
    corporateActions: payload.corporateActions || [],
    financials5Y: payload.financials5Y || [],
    allTimeHigh: payload.allTimeHigh || 0,
    allTimeHighDate: payload.allTimeHighDate || '—',
    allTimeLow: payload.allTimeLow || 0,
    allTimeLowDate: payload.allTimeLowDate || '—',
    cagr5YPercent
  };
}
