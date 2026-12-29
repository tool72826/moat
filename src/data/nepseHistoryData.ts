export interface HistoricalPricePoint {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  turnover?: number;
}

export interface CorporateAction {
  year?: string;
  fiscalYear: string;
  bonusSharePercent: number;
  rightSharePercent?: number;
  cashDividendPercent: number;
  totalDividendPercent: number;
  bookClosureDate: string;
  agmDate: string;
  status?: string;
  announcementDate?: string;
}

export interface MultiYearFinancial {
  fiscalYear: string;
  eps: number;
  peRatio?: number;
  bookValue: number;
  netIncomeCrores: number;
  netProfitCrores?: number;
  paidUpCapitalCrores: number;
  roePercent?: number;
  revenueCrores?: number;
}

export interface NepseIndexMilestone {
  year: string;
  date: string;
  indexLevel: number;
  eventName: string;
  description: string;
  category: 'BULL_PEAK' | 'BEAR_TROUGH' | 'REGULATORY' | 'INFRASTRUCTURE';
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

export function buildStockFullHistoryFromReal(params: {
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
  const series = params.history5Y.length >= 2 ? params.history5Y : params.historyMAX;
  let cagr5YPercent = 0;
  if (series.length >= 2) {
    const first = series[0];
    const last = series[series.length - 1];
    if (first.close > 0 && last.close > 0) {
      const startMs = Date.parse(first.date);
      const endMs = Date.parse(last.date);
      const years = Math.max(0.25, (endMs - startMs) / (365.25 * 86_400_000));
      if (Number.isFinite(years)) {
        cagr5YPercent = Math.round((Math.pow(last.close / first.close, 1 / years) - 1) * 10000) / 100;
      }
    }
  }

  return {
    symbol: params.symbol,
    priceHistory1Y: params.history1Y,
    priceHistory5Y: params.history5Y,
    priceHistoryMAX: params.historyMAX,
    corporateActions: params.corporateActions,
    financials5Y: params.financials5Y,
    allTimeHigh: params.allTimeHigh,
    allTimeHighDate: params.allTimeHighDate,
    allTimeLow: params.allTimeLow,
    allTimeLowDate: params.allTimeLowDate,
    cagr5YPercent
  };
}
