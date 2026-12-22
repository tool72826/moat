export interface StockValidationRule {
  id: string;
  name: string;
  description: string;
}

export interface ValidationViolation {
  ruleId: string;
  symbol: string;
  message: string;
  severity: 'ERROR' | 'WARNING';
}

export interface SnapshotValidationResult {
  snapshotDate: string;
  totalStocksAudited: number;
  passed: boolean;
  violations: ValidationViolation[];
  auditTimestamp: string;
}

export class DataValidationEngine {
  /**
   * Audits a synchronized real market snapshot against structural, price, and trading invariants.
   */
  public static validateSnapshot(snapshotDate: string, stocks: any[]): SnapshotValidationResult {
    const violations: ValidationViolation[] = [];

    for (const stock of stocks) {
      const sym = String(stock.symbol || '').trim();
      if (!sym) {
        violations.push({
          ruleId: 'SYMBOL_INTEGRITY',
          symbol: 'UNKNOWN',
          message: 'Encountered security record without a valid ticker symbol.',
          severity: 'ERROR'
        });
        continue;
      }

      // 1. Price Invariance Rule: low <= ltp <= high (only when intraday high/low > 0)
      if (stock.ltp > 0 && stock.high > 0 && stock.low > 0) {
        if (stock.low > stock.high) {
          violations.push({
            ruleId: 'PRICE_BOUND_RANGE',
            symbol: sym,
            message: `Invalid session range: low (${stock.low}) exceeds high (${stock.high}).`,
            severity: 'ERROR'
          });
        }
        if (stock.ltp < stock.low || stock.ltp > stock.high) {
          violations.push({
            ruleId: 'PRICE_BOUND_LTP',
            symbol: sym,
            message: `LTP (${stock.ltp}) falls outside daily range [${stock.low}, ${stock.high}].`,
            severity: 'WARNING'
          });
        }
      }

      // 2. 52-Week Range Invariance
      if (stock.low52w > 0 && stock.high52w > 0 && stock.low52w > stock.high52w) {
        violations.push({
          ruleId: '52W_BOUND_RANGE',
          symbol: sym,
          message: `52-week low (${stock.low52w}) exceeds 52-week high (${stock.high52w}).`,
          severity: 'ERROR'
        });
      }

      // 3. Volume & Turnover Invariance
      if (stock.volume < 0 || stock.turnover < 0) {
        violations.push({
          ruleId: 'NEGATIVE_TRADING_ACTIVITY',
          symbol: sym,
          message: `Negative trading volume or turnover reported.`,
          severity: 'ERROR'
        });
      }

      // 4. Market Capitalization completeness check (warning when upstream financial report omits paid-up capital)
      if (stock.marketCapCrores <= 0 && stock.ltp > 0) {
        violations.push({
          ruleId: 'MARKET_CAP_UNAVAILABLE',
          symbol: sym,
          message: `Market cap unavailable in upstream filing for ${sym}; LTP verified at NPR ${stock.ltp}.`,
          severity: 'WARNING'
        });
      }
    }

    const errorCount = violations.filter((v) => v.severity === 'ERROR').length;

    return {
      snapshotDate,
      totalStocksAudited: stocks.length,
      passed: errorCount === 0,
      violations,
      auditTimestamp: new Date().toISOString()
    };
  }
}
