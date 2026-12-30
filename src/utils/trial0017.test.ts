import { describe, expect, it } from 'vitest';
import type { NepseStock } from '../data/nepseData';
import {
  BALANCED_PANEL_CORRELATION,
  DEFAULT_INSTITUTIONAL_PORTFOLIO,
  NEPAL_MACRO_STRESS_SCENARIOS,
  PORTFOLIO_MODEL_ASSUMPTIONS,
  computePortfolioRiskReport
} from '../services/portfolioRiskEngine';
import {
  calculateAlignedPearson,
  computeSectorCorrelationMatrix,
  getCorrelationStrength
} from './sectorCorrelation';
import { classifyNepseSecurity } from './securityClassifier';
import { computeStock30DayVolatility } from './volatilityCalculator';

function makeStock(overrides: Partial<NepseStock> & { symbol: string; sector: NepseStock['sector'] }): NepseStock {
  return {
    name: overrides.name ?? overrides.symbol,
    ltp: 500,
    change: 0,
    changePercent: 0,
    open: 500,
    previousClose: 500,
    high: 505,
    low: 495,
    volume: 10000,
    turnover: 5000000,
    marketCapCrores: 1000,
    peRatio: 20,
    eps: 25,
    bookValue: 200,
    dividendYield: 2,
    high52w: 600,
    low52w: 400,
    historicalPrices: [],
    quarterlyFinancials: [],
    description: '',
    keyInsights: [],
    ...overrides
  };
}

describe('TRIAL-0017 risk, correlation, classifier, and volatility fixes', () => {
  it('portfolioRiskEngine computes sigma_p = sqrt(w\' Sigma w) < weightedVolatilityUpperBound', () => {
    const stocks: NepseStock[] = [
      makeStock({ symbol: 'NABIL', sector: 'Commercial Banks', ltp: 555, high: 555, low: 550 }),
      makeStock({ symbol: 'GBIME', sector: 'Commercial Banks', ltp: 297, high: 300, low: 290 }),
      makeStock({ symbol: 'UPPER', sector: 'Hydropower', ltp: 186.8, high: 190, low: 184 }),
      makeStock({ symbol: 'CHCL', sector: 'Hydropower', ltp: 333, high: 335, low: 330 }),
      makeStock({ symbol: 'SHIVM', sector: 'Manufacturing & Processing', ltp: 579, high: 582, low: 572 }),
      makeStock({ symbol: 'HDL', sector: 'Manufacturing & Processing', ltp: 1303, high: 1310, low: 1300 }),
      makeStock({ symbol: 'NICA', sector: 'Commercial Banks', ltp: 250.5, high: 255, low: 248 }),
      makeStock({ symbol: 'CIT', sector: 'Investment', ltp: 1675, high: 1680, low: 1665 })
    ];

    const report = computePortfolioRiskReport(DEFAULT_INSTITUTIONAL_PORTFOLIO, stocks);
    expect(report.correlationModel.method).toBe('BALANCED_PANEL_MEAN_R_SCALAR');
    expect(report.correlationModel.meanOffDiagonalR).toBeCloseTo(BALANCED_PANEL_CORRELATION.meanPairwiseR, 4);
    expect(report.correlationModel.commonDates).toBe(444);
    expect(report.portfolioVolatility).toBeLessThan(report.weightedVolatilityUpperBound);
    expect(report.weightedVolatilityUpperBoundLabel).toContain('upper bound');
    expect(report.assumptions.expectedReturn.evidenceStatus).toBe('ASSUMPTION');
    expect(report.assumptions.expectedReturn.source).toBeNull();
    expect(report.assumptions.riskFreeRate.value).toBe(0.065);
    expect(report.assumptions.resilienceMultiplier.value).toBe(2.2);
    expect(PORTFOLIO_MODEL_ASSUMPTIONS.sectorBetaAndVol.note).toContain('data/index');
  });

  it('NEPAL_MACRO_STRESS_SCENARIOS removes "verified", marks ASSUMPTION/source:null, and preserves positive gains', () => {
    for (const sc of NEPAL_MACRO_STRESS_SCENARIOS) {
      expect(sc.evidenceStatus).toBe('ASSUMPTION');
      expect(sc.source).toBeNull();
      expect(JSON.stringify(sc).toLowerCase()).not.toContain('verified');
      for (const s of sc.affectedSectors) {
        expect(s.evidenceStatus).toBe('ASSUMPTION');
        expect(s.source).toBeNull();
      }
    }

    // Temporarily verify positive sector shock yields a positive gain, not a loss
    const original = NEPAL_MACRO_STRESS_SCENARIOS[0].affectedSectors[1].projectedImpactPercent;
    try {
      NEPAL_MACRO_STRESS_SCENARIOS[0].affectedSectors[1].projectedImpactPercent = 10;
      const bankOnly = [makeStock({ symbol: 'NABIL', sector: 'Commercial Banks', ltp: 500 })];
      const report = computePortfolioRiskReport([{ symbol: 'NABIL', shares: 100 }], bankOnly);
      const res = report.stressTestResults.find((r) => r.scenarioId === 'nrb_rate_hike')!;
      expect(res.projectedImpactPercent).toBe(10);
      expect(res.projectedImpactAmount).toBe(5000);
      expect(res.riskRating).toBe('GAIN / POSITIVE');
      expect(res.resilienceScore).toBe(95);
    } finally {
      NEPAL_MACRO_STRESS_SCENARIOS[0].affectedSectors[1].projectedImpactPercent = original;
    }
  });

  it('sectorCorrelation returns null (INSUFFICIENT_DATA) for n<3 and zero variance, with n and 95% CI', () => {
    const shortA = [
      { date: '2026-01-01', price: 100 },
      { date: '2026-01-02', price: 102 },
      { date: '2026-01-03', price: 101 }
    ];
    const shortB = [
      { date: '2026-01-01', price: 200 },
      { date: '2026-01-02', price: 204 },
      { date: '2026-01-03', price: 203 }
    ];
    const statsShort = calculateAlignedPearson(shortA, shortB);
    expect(statsShort.r).toBeNull();
    expect(statsShort.n).toBe(2);
    expect(statsShort.status).toBe('INSUFFICIENT_DATA');
    expect(getCorrelationStrength(statsShort.r).strength).toBe('INSUFFICIENT_DATA');
    expect(getCorrelationStrength(statsShort.r).label).toBe('INSUFFICIENT_DATA');

    const flatA = [100, 100, 100, 100, 100].map((p, i) => ({ date: `2026-01-0${i + 1}`, price: p }));
    const moveB = [100, 102, 101, 104, 103].map((p, i) => ({ date: `2026-01-0${i + 1}`, price: p }));
    const statsFlat = calculateAlignedPearson(flatA, moveB);
    expect(statsFlat.r).toBeNull();
    expect(statsFlat.n).toBe(4);
    expect(statsFlat.status).toBe('INSUFFICIENT_DATA');

    const a = makeStock({ symbol: 'A', sector: 'Commercial Banks' });
    const b = makeStock({ symbol: 'B', sector: 'Commercial Banks' });
    const mat = computeSectorCorrelationMatrix(a, [a, b], { A: flatA, B: moveB });
    expect(mat.matrix[0][1]).toBeNull();
    expect(mat.meanSectorCorrelation).toBeNull();
    expect(mat.sampleSizeMatrix[0][1]).toBe(4);
  });

  it('securityClassifier checks master.json instrument_type and isPromoter/share_class first, without isNavPriceFund', () => {
    // Equity priced at Rs 15 must NOT be hijacked into Mutual Fund
    const lowPriceEq = classifyNepseSecurity({ symbol: 'ACCL', name: 'ACCL Ltd', rawSector: 'Hydropower', ltp: 15 });
    expect(lowPriceEq.assetClass).toBe('Equity');
    expect(lowPriceEq.sector).toBe('Hydropower');

    // Promoter share priced at Rs 15 is ALWAYS Equity
    const prom = classifyNepseSecurity({
      symbol: 'NABILPO',
      name: 'Nabil Bank',
      rawSector: 'Commercial Banks',
      ltp: 15,
      isPromoter: true
    });
    expect(prom.assetClass).toBe('Equity');
    expect(prom.sector).toBe('Commercial Banks');

    // master.json instrument_type='Equity' overrides *MF ticker heuristic
    const nmbmf = classifyNepseSecurity({
      symbol: 'NMBMF',
      name: 'NMB Microfinance Bittiya Sanstha Ltd.',
      rawSector: 'Microfinance',
      instrument_type: 'Equity',
      share_class: 'public'
    });
    expect(nmbmf.assetClass).toBe('Equity');
    expect(nmbmf.sector).toBe('Microfinance');

    // master.json instrument_type='Mutual Fund' overrides Commercial Banks rawSector
    const gimes1 = classifyNepseSecurity({
      symbol: 'GIMES1',
      name: 'Global IME Samunnat Scheme-1',
      rawSector: 'Commercial Banks',
      instrument_type: 'Mutual Fund'
    });
    expect(gimes1.assetClass).toBe('Mutual Fund');
    expect(gimes1.sector).toBe('Mutual Funds');
  });

  it('volatilityCalculator removes 5.0 floor, reports flat_session_pct, and labels 52W proxy explicitly', () => {
    const stock = makeStock({ symbol: 'FLAT', sector: 'Commercial Banks', high52w: 520, low52w: 480 });
    const flatSeries = [100, 100, 100, 100, 100, 100].map((price, i) => ({
      date: `2026-01-0${i + 1}`,
      price
    }));
    const flatProf = computeStock30DayVolatility(stock, flatSeries);
    expect(flatProf.volBasis).toBe('REALIZED_DAILY_LOG_RETURN');
    expect(flatProf.stdDev30D).toBe(0);
    expect(flatProf.flat_session_pct).toBe(100);
    expect(flatProf.isRangeProxy).toBe(false);

    const proxyProf = computeStock30DayVolatility(stock, []);
    expect(proxyProf.volBasis).toBe('RANGE_PROXY_52W');
    expect(proxyProf.isRangeProxy).toBe(true);
    expect(proxyProf.volBasisLabel).toContain('NOT annualized daily vol');
    expect(proxyProf.flat_session_pct).toBeNull();
  });
});
