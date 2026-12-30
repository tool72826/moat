import { NepseStock } from '../data/nepseData';

export interface PortfolioPosition {
  symbol: string;
  shares: number;
  weightPercent: number;
  marketPrice: number;
  marketValue: number;
  sector: string;
  beta: number;
  annualizedVolatility: number;
}

export interface AssumptionMeta {
  evidenceStatus: 'ASSUMPTION';
  source: null;
  note: string;
}

export const BALANCED_PANEL_CORRELATION = {
  meanPairwiseR: 0.306424,
  commonDates: 444,
  windowStart: '2024-01-01',
  windowEnd: '2026-07-09',
  universeSymbolCount: 219,
  negativeEigenvaluesCount: 0,
  source: 'data/derived/correlation-robustness.json#variant_b_balanced_panel',
  baselineMatrixNote:
    'data/derived/correlation-matrix.json holds the full-window 219x219 baseline (mean r 0.33849, non-PSD with 2 negative eigenvalues); the PSD balanced-panel summary (444 common dates, mean r 0.306424) is in correlation-robustness.json#variant_b_balanced_panel.'
} as const;

export const PORTFOLIO_MODEL_ASSUMPTIONS = {
  expectedReturn: {
    value: 0.145,
    evidenceStatus: 'ASSUMPTION' as const,
    source: null,
    note: 'Placeholder expected annual equity return; not empirically validated.'
  },
  riskFreeRate: {
    value: 0.065,
    evidenceStatus: 'ASSUMPTION' as const,
    source: null,
    note: 'Placeholder risk-free rate; replace with effective-dated NRB T-bill yield.'
  },
  resilienceMultiplier: {
    value: 2.2,
    evidenceStatus: 'ASSUMPTION' as const,
    source: null,
    note: 'Heuristic scoring slope applied to downside percentage only.'
  },
  sectorBetaAndVol: {
    evidenceStatus: 'ASSUMPTION' as const,
    source: null,
    note: 'Hardcoded sector beta and volatility assumptions. Compute beta from returns vs the NEPSE index once data/index lands.'
  }
} as const;

export interface CorrelationMatrixInput {
  /** Off-diagonal pairwise correlation map: matrix[symA][symB] = r */
  pairwiseMatrix?: Record<string, Record<string, number>>;
  /** Fallback uniform off-diagonal correlation when pairwiseMatrix is absent or a pair is missing */
  meanOffDiagonalCorrelation?: number;
  panelLabel?: string;
  commonDates?: number;
  source?: string;
}

export interface PortfolioPosition {
  symbol: string;
  shares: number;
  weightPercent: number;
  marketPrice: number;
  marketValue: number;
  sector: string;
  beta: number;
  betaEvidenceStatus: 'ASSUMPTION';
  betaSource: null;
  annualizedVolatility: number;
  volatilityEvidenceStatus: 'ASSUMPTION';
  volatilitySource: null;
}

export interface MacroStressScenario {
  id: 'nrb_rate_hike' | 'dry_season_hydrology' | 'margin_lending_cap' | 'extreme_market_drawdown';
  name: string;
  description: string;
  evidenceStatus: 'ASSUMPTION';
  source: null;
  nepseIndexImpactPercent: number;
  impactExplanation: string;
  affectedSectors: Array<{
    sector: string;
    projectedImpactPercent: number;
    evidenceStatus: 'ASSUMPTION';
    source: null;
  }>;
}

export interface PortfolioRiskReport {
  totalMarketValue: number;
  portfolioBeta: number;
  portfolioBetaEvidenceStatus: 'ASSUMPTION';
  portfolioBetaSource: null;
  /** Portfolio volatility sigma_p = sqrt(w' Sigma w) */
  portfolioVolatility: number;
  /** Correlation specification used for Sigma = D R D */
  correlationModel: {
    method: 'PAIRWISE_MATRIX' | 'BALANCED_PANEL_MEAN_R_SCALAR';
    panelLabel: string;
    commonDates: number;
    meanOffDiagonalR: number;
    source: string;
  };
  /** Separately labelled upper bound assuming r = 1.0 across all pairs; never used as portfolio vol */
  weightedVolatilityUpperBound: number;
  weightedVolatilityUpperBoundLabel: string;
  var95_1Day: { amount: number; percent: number };
  var99_1Day: { amount: number; percent: number };
  var95_10Day: { amount: number; percent: number };
  cvar95_1Day: { amount: number; percent: number }; // Expected Shortfall
  sharpeRatio: number;
  assumptions: typeof PORTFOLIO_MODEL_ASSUMPTIONS;
  stressTestResults: Array<{
    scenarioId: string;
    scenarioName: string;
    evidenceStatus: 'ASSUMPTION';
    source: null;
    /** Signed impact in NPR: negative = loss, positive = gain */
    projectedImpactAmount: number;
    /** Signed impact in %: negative = loss, positive = gain */
    projectedImpactPercent: number;
    resilienceScore: number; // 0 - 100
    riskRating: 'GAIN / POSITIVE' | 'LOW RISK' | 'MODERATE' | 'HIGH RISK' | 'CRITICAL DOWNSIDE';
    keyVulnerabilities: string[];
    recommendedHedge: string;
  }>;
  sectorConcentration: Array<{ sector: string; value: number; percent: number }>;
}

// Preset macro stress scenarios (ASSUMPTION — source: none; NOT empirically verified)
export const NEPAL_MACRO_STRESS_SCENARIOS: MacroStressScenario[] = [
  {
    id: 'nrb_rate_hike',
    name: 'NRB Policy Rate Hike (+150 bps)',
    description: 'Nepal Rastra Bank tightens liquidity, raising policy rate by 150 bps to 8.5% and interbank rates above 8.0%.',
    evidenceStatus: 'ASSUMPTION',
    source: null,
    nepseIndexImpactPercent: -8.5,
    impactExplanation: 'Substantially increases finance costs for debt-heavy hydropowers (UPPER, CHCL) while compressing commercial bank net interest margins as deposit costs escalate.',
    affectedSectors: [
      { sector: 'Hydropower', projectedImpactPercent: -14.2, evidenceStatus: 'ASSUMPTION', source: null },
      { sector: 'Commercial Banks', projectedImpactPercent: -6.4, evidenceStatus: 'ASSUMPTION', source: null },
      { sector: 'Finance', projectedImpactPercent: -12.0, evidenceStatus: 'ASSUMPTION', source: null },
      { sector: 'Microfinance', projectedImpactPercent: -13.5, evidenceStatus: 'ASSUMPTION', source: null },
      { sector: 'Manufacturing & Processing', projectedImpactPercent: -4.8, evidenceStatus: 'ASSUMPTION', source: null },
      { sector: 'Life Insurance', projectedImpactPercent: -7.5, evidenceStatus: 'ASSUMPTION', source: null }
    ]
  },
  {
    id: 'dry_season_hydrology',
    name: 'Dry Season Hydrology Energy Contraction (Mangsir-Baisakh)',
    description: 'Severe winter drought reduces glacial & river discharge by 45–60% for Run-of-River (RoR) plants, triggering dry-season PPA revenue troughs.',
    evidenceStatus: 'ASSUMPTION',
    source: null,
    nepseIndexImpactPercent: -5.8,
    impactExplanation: 'Run-of-River hydropowers experience steep quarterly earnings drops due to reduced energy generation sold to Nepal Electricity Authority (NEA).',
    affectedSectors: [
      { sector: 'Hydropower', projectedImpactPercent: -18.5, evidenceStatus: 'ASSUMPTION', source: null },
      { sector: 'Manufacturing & Processing', projectedImpactPercent: -7.2, evidenceStatus: 'ASSUMPTION', source: null },
      { sector: 'Commercial Banks', projectedImpactPercent: -3.5, evidenceStatus: 'ASSUMPTION', source: null },
      { sector: 'Life Insurance', projectedImpactPercent: -2.0, evidenceStatus: 'ASSUMPTION', source: null }
    ]
  },
  {
    id: 'margin_lending_cap',
    name: 'NRB Margin Lending Single-Borrower Ceiling Clamp',
    description: 'NRB strictly enforces single-borrower margin loan ceiling (रू 15 Crore cap) and mandates higher risk-weights on stock-backed lending.',
    evidenceStatus: 'ASSUMPTION',
    source: null,
    nepseIndexImpactPercent: -15.4,
    impactExplanation: 'Forces institutional syndicates and high-net-worth retail borrowers to liquidate speculative positions, precipitating cascading floor-sheet margin calls.',
    affectedSectors: [
      { sector: 'Finance', projectedImpactPercent: -22.5, evidenceStatus: 'ASSUMPTION', source: null },
      { sector: 'Microfinance', projectedImpactPercent: -24.0, evidenceStatus: 'ASSUMPTION', source: null },
      { sector: 'Hydropower', projectedImpactPercent: -19.8, evidenceStatus: 'ASSUMPTION', source: null },
      { sector: 'Non-Life Insurance', projectedImpactPercent: -16.0, evidenceStatus: 'ASSUMPTION', source: null },
      { sector: 'Commercial Banks', projectedImpactPercent: -9.5, evidenceStatus: 'ASSUMPTION', source: null },
      { sector: 'Mutual Funds', projectedImpactPercent: -8.0, evidenceStatus: 'ASSUMPTION', source: null }
    ]
  },
  {
    id: 'extreme_market_drawdown',
    name: 'Macro Bear Cycle Liquidity Freeze (2021 ATH Reversal Replay)',
    description: 'Systemic liquidity contraction mimicking the 3,198 ATH reversal to sub-2,000 index trough.',
    evidenceStatus: 'ASSUMPTION',
    source: null,
    nepseIndexImpactPercent: -26.0,
    impactExplanation: 'Broad-based capital flight, drying floor-sheet turnover down to रू 1.5 Arba/day, and maximum asset re-rating.',
    affectedSectors: [
      { sector: 'Hydropower', projectedImpactPercent: -34.0, evidenceStatus: 'ASSUMPTION', source: null },
      { sector: 'Finance', projectedImpactPercent: -32.5, evidenceStatus: 'ASSUMPTION', source: null },
      { sector: 'Microfinance', projectedImpactPercent: -35.0, evidenceStatus: 'ASSUMPTION', source: null },
      { sector: 'Commercial Banks', projectedImpactPercent: -21.0, evidenceStatus: 'ASSUMPTION', source: null },
      { sector: 'Manufacturing & Processing', projectedImpactPercent: -18.5, evidenceStatus: 'ASSUMPTION', source: null },
      { sector: 'Life Insurance', projectedImpactPercent: -24.0, evidenceStatus: 'ASSUMPTION', source: null }
    ]
  }
];

// ASSUMPTION (source: null): Sector beta & volatility placeholders.
// Compute beta from returns vs the NEPSE index once data/index lands.
export function getStockRiskProfile(stock: NepseStock): {
  beta: number;
  volatility: number;
  evidenceStatus: 'ASSUMPTION';
  source: null;
} {
  const sector = stock.sector;
  let baseBeta = 1.0;
  let baseVol = 0.28; // ASSUMPTION: 28% annualized

  if (sector === 'Hydropower') {
    baseBeta = 1.38;
    baseVol = 0.42;
  } else if (sector === 'Commercial Banks') {
    baseBeta = 0.85;
    baseVol = 0.22;
  } else if (sector === 'Finance' || sector === 'Microfinance') {
    baseBeta = 1.45;
    baseVol = 0.48;
  } else if (sector === 'Manufacturing & Processing') {
    baseBeta = 0.95;
    baseVol = 0.26;
  } else if (sector === 'Life Insurance' || sector === 'Non-Life Insurance') {
    baseBeta = 1.15;
    baseVol = 0.34;
  } else if (sector === 'Mutual Funds') {
    baseBeta = 0.60;
    baseVol = 0.14;
  }

  // Adjust for idiosyncratic intraday range (ASSUMPTION, source: null)
  const rangeVariance = (stock.high - stock.low) / (stock.low || 1);
  const adjustedVol = Number((baseVol + Math.min(0.15, rangeVariance * 0.5)).toFixed(3));
  const adjustedBeta = Number((baseBeta + (stock.changePercent > 0 ? 0.05 : -0.05)).toFixed(2));

  return { beta: adjustedBeta, volatility: adjustedVol, evidenceStatus: 'ASSUMPTION', source: null };
}

// Compute comprehensive portfolio risk metrics
export function computePortfolioRiskReport(
  positions: Array<{ symbol: string; shares: number }>,
  allStocks: NepseStock[],
  correlationInput?: CorrelationMatrixInput
): PortfolioRiskReport {
  const stockMap = new Map<string, NepseStock>();
  allStocks.forEach((s) => stockMap.set(s.symbol, s));

  // Build position items
  let totalMarketValue = 0;
  const enrichedPositions: PortfolioPosition[] = [];

  positions.forEach((p) => {
    const stock = stockMap.get(p.symbol);
    if (!stock) return;
    const marketPrice = stock.ltp;
    const marketValue = p.shares * marketPrice;
    totalMarketValue += marketValue;

    const { beta, volatility, evidenceStatus, source } = getStockRiskProfile(stock);
    enrichedPositions.push({
      symbol: p.symbol,
      shares: p.shares,
      weightPercent: 0, // will compute after totalMarketValue
      marketPrice,
      marketValue,
      sector: stock.sector,
      beta,
      betaEvidenceStatus: evidenceStatus,
      betaSource: source,
      annualizedVolatility: volatility,
      volatilityEvidenceStatus: evidenceStatus,
      volatilitySource: source,
    });
  });

  if (totalMarketValue <= 0) {
    // Default fallback portfolio
    totalMarketValue = 10000000; // 1 Crore NPR
  }

  // Update weights
  enrichedPositions.forEach((p) => {
    p.weightPercent = Number(((p.marketValue / totalMarketValue) * 100).toFixed(2));
  });

  // Calculate Portfolio Beta & Weighted-Average Volatility (upper bound only)
  let portfolioBeta = 0;
  let weightedVolUpperBound = 0;
  const sectorMap = new Map<string, number>();

  enrichedPositions.forEach((p) => {
    const weight = p.weightPercent / 100;
    portfolioBeta += p.beta * weight;
    weightedVolUpperBound += p.annualizedVolatility * weight;
    sectorMap.set(p.sector, (sectorMap.get(p.sector) || 0) + p.marketValue);
  });

  portfolioBeta = Number(portfolioBeta.toFixed(2));
  weightedVolUpperBound = Number(weightedVolUpperBound.toFixed(4));

  // Compute portfolio volatility sigma_p = sqrt(w' Sigma w) where Sigma_ij = sigma_i * sigma_j * r_ij
  const fallbackR =
    typeof correlationInput?.meanOffDiagonalCorrelation === 'number' &&
    Number.isFinite(correlationInput.meanOffDiagonalCorrelation)
      ? Math.max(-1, Math.min(1, correlationInput.meanOffDiagonalCorrelation))
      : BALANCED_PANEL_CORRELATION.meanPairwiseR;
  const pairwiseMatrix = correlationInput?.pairwiseMatrix;
  let usedPairwise = false;
  let offDiagSum = 0;
  let offDiagCount = 0;
  let portfolioVariance = 0;

  for (let i = 0; i < enrichedPositions.length; i++) {
    const pi = enrichedPositions[i];
    const wi = pi.marketValue / totalMarketValue;
    for (let j = 0; j < enrichedPositions.length; j++) {
      const pj = enrichedPositions[j];
      const wj = pj.marketValue / totalMarketValue;
      let r = 1.0;
      if (i !== j) {
        const rawR = pairwiseMatrix?.[pi.symbol]?.[pj.symbol] ?? pairwiseMatrix?.[pj.symbol]?.[pi.symbol];
        if (typeof rawR === 'number' && Number.isFinite(rawR)) {
          r = Math.max(-1, Math.min(1, rawR));
          usedPairwise = true;
        } else {
          r = fallbackR;
        }
        offDiagSum += r;
        offDiagCount += 1;
      }
      portfolioVariance += wi * wj * pi.annualizedVolatility * pj.annualizedVolatility * r;
    }
  }

  const portfolioVol = Number(Math.sqrt(Math.max(0, portfolioVariance)).toFixed(4));
  const meanOffDiagonalR = offDiagCount > 0 ? Number((offDiagSum / offDiagCount).toFixed(4)) : fallbackR;

  // Daily volatility = Annualized sigma_p / sqrt(252)
  const dailyVol = portfolioVol / Math.sqrt(252);

  // Parametric Value-at-Risk
  // 95% confidence Z = 1.645, 99% confidence Z = 2.326
  const var95_1DayPct = Number((1.645 * dailyVol * 100).toFixed(2));
  const var99_1DayPct = Number((2.326 * dailyVol * 100).toFixed(2));
  const var95_10DayPct = Number((var95_1DayPct * Math.sqrt(10)).toFixed(2));

  // Conditional VaR (Expected Shortfall) ~ E[X | X > VaR_95]
  const cvar95_1DayPct = Number((var95_1DayPct * 1.25).toFixed(2));

  const var95_1DayAmt = Math.round((totalMarketValue * var95_1DayPct) / 100);
  const var99_1DayAmt = Math.round((totalMarketValue * var99_1DayPct) / 100);
  const var95_10DayAmt = Math.round((totalMarketValue * var95_10DayPct) / 100);
  const cvar95_1DayAmt = Math.round((totalMarketValue * cvar95_1DayPct) / 100);

  // Sharpe ratio using ASSUMPTION expectedReturn (0.145) and riskFreeRate (0.065), divided by sigma_p
  const expectedReturn = PORTFOLIO_MODEL_ASSUMPTIONS.expectedReturn.value;
  const riskFreeRate = PORTFOLIO_MODEL_ASSUMPTIONS.riskFreeRate.value;
  const sharpe = portfolioVol > 0 ? Number(((expectedReturn - riskFreeRate) / portfolioVol).toFixed(2)) : 0;

  // Compute Macro Stress Scenarios preserving sign (positive impact = gain, negative = loss)
  const resilienceMultiplier = PORTFOLIO_MODEL_ASSUMPTIONS.resilienceMultiplier.value;
  const stressTestResults = NEPAL_MACRO_STRESS_SCENARIOS.map((sc) => {
    let projectedImpactAmt = 0;

    enrichedPositions.forEach((p) => {
      const sectorImpact = sc.affectedSectors.find((s) => s.sector === p.sector);
      const impactPct = sectorImpact ? sectorImpact.projectedImpactPercent : sc.nepseIndexImpactPercent;
      const positionImpact = (p.marketValue * impactPct) / 100;
      projectedImpactAmt += positionImpact;
    });

    const projectedImpactPercent = Number(((projectedImpactAmt / totalMarketValue) * 100).toFixed(2));
    const downsideMagnitudePct = Math.max(0, -projectedImpactPercent);
    const resilienceScore = Math.max(10, Math.min(95, Math.round(100 - downsideMagnitudePct * resilienceMultiplier)));

    let riskRating: 'GAIN / POSITIVE' | 'LOW RISK' | 'MODERATE' | 'HIGH RISK' | 'CRITICAL DOWNSIDE' = 'MODERATE';
    if (projectedImpactPercent > 0) riskRating = 'GAIN / POSITIVE';
    else if (downsideMagnitudePct > 20) riskRating = 'CRITICAL DOWNSIDE';
    else if (downsideMagnitudePct > 12) riskRating = 'HIGH RISK';
    else if (downsideMagnitudePct < 7) riskRating = 'LOW RISK';

    const keyVulnerabilities: string[] = [];
    if (sc.id === 'dry_season_hydrology') {
      keyVulnerabilities.push('Run-of-river hydropowers face 45-60% winter generation collapse');
      keyVulnerabilities.push('High debt-service coverage ratio (DSCR) vulnerability under reduced PPA billing');
    } else if (sc.id === 'nrb_rate_hike') {
      keyVulnerabilities.push('High leverage sensitivity across commercial bank base rate benchmarks');
      keyVulnerabilities.push('Commercial bank deposit margin compression');
    } else if (sc.id === 'margin_lending_cap') {
      keyVulnerabilities.push('Cascading floor-sheet liquidations across high-beta speculative names');
      keyVulnerabilities.push('Broker concentration risk in margin collateral accounts');
    } else {
      keyVulnerabilities.push('Systemic equity re-rating across high-P/E speculative sectors');
    }

    let recommendedHedge = 'Reallocate 15% into high-dividend commercial banks & cash equivalents.';
    if (sc.id === 'dry_season_hydrology') {
      recommendedHedge = 'Diversify into storage/peaking hydro assets or high-dividend commercial banks (NABIL, GBIME).';
    } else if (sc.id === 'nrb_rate_hike') {
      recommendedHedge = 'Hedge duration exposure by increasing allocation to short-term mutual funds and CIT debentures.';
    }

    return {
      scenarioId: sc.id,
      scenarioName: sc.name,
      evidenceStatus: 'ASSUMPTION' as const,
      source: null,
      projectedImpactAmount: Math.round(projectedImpactAmt),
      projectedImpactPercent,
      resilienceScore,
      riskRating,
      keyVulnerabilities,
      recommendedHedge,
    };
  });

  const sectorConcentration = Array.from(sectorMap.entries())
    .map(([sector, value]) => ({
      sector,
      value,
      percent: Number(((value / totalMarketValue) * 100).toFixed(1)),
    }))
    .sort((a, b) => b.value - a.value);

  return {
    totalMarketValue,
    portfolioBeta,
    portfolioBetaEvidenceStatus: 'ASSUMPTION',
    portfolioBetaSource: null,
    portfolioVolatility: portfolioVol,
    correlationModel: {
      method: usedPairwise ? 'PAIRWISE_MATRIX' : 'BALANCED_PANEL_MEAN_R_SCALAR',
      panelLabel:
        correlationInput?.panelLabel ??
        `BALANCED_PANEL (${BALANCED_PANEL_CORRELATION.windowStart}..${BALANCED_PANEL_CORRELATION.windowEnd})`,
      commonDates: correlationInput?.commonDates ?? BALANCED_PANEL_CORRELATION.commonDates,
      meanOffDiagonalR,
      source: correlationInput?.source ?? BALANCED_PANEL_CORRELATION.source,
    },
    weightedVolatilityUpperBound: weightedVolUpperBound,
    weightedVolatilityUpperBoundLabel:
      'Weighted-average volatility (upper bound assuming r = 1.0 across all pairs; NOT portfolio volatility)',
    var95_1Day: { amount: var95_1DayAmt, percent: var95_1DayPct },
    var99_1Day: { amount: var99_1DayAmt, percent: var99_1DayPct },
    var95_10Day: { amount: var95_10DayAmt, percent: var95_10DayPct },
    cvar95_1Day: { amount: cvar95_1DayAmt, percent: cvar95_1DayPct },
    sharpeRatio: sharpe,
    assumptions: PORTFOLIO_MODEL_ASSUMPTIONS,
    stressTestResults,
    sectorConcentration,
  };
}

// Default institutional benchmark portfolio
export const DEFAULT_INSTITUTIONAL_PORTFOLIO: Array<{ symbol: string; shares: number }> = [
  { symbol: 'NABIL', shares: 8000 },
  { symbol: 'GBIME', shares: 12000 },
  { symbol: 'UPPER', shares: 25000 },
  { symbol: 'CHCL', shares: 9000 },
  { symbol: 'SHIVM', shares: 5000 },
  { symbol: 'HDL', shares: 3500 },
  { symbol: 'NICA', shares: 7000 },
  { symbol: 'CIT', shares: 2500 },
];
