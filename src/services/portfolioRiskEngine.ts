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

export interface MacroStressScenario {
  id: 'nrb_rate_hike' | 'dry_season_hydrology' | 'margin_lending_cap' | 'extreme_market_drawdown';
  name: string;
  description: string;
  nepseIndexImpactPercent: number;
  impactExplanation: string;
  affectedSectors: Array<{ sector: string; projectedImpactPercent: number }>;
}

export interface PortfolioRiskReport {
  totalMarketValue: number;
  portfolioBeta: number;
  weightedVolatility: number;
  var95_1Day: { amount: number; percent: number };
  var99_1Day: { amount: number; percent: number };
  var95_10Day: { amount: number; percent: number };
  cvar95_1Day: { amount: number; percent: number }; // Expected Shortfall
  sharpeRatio: number;
  stressTestResults: Array<{
    scenarioId: string;
    scenarioName: string;
    projectedLossAmount: number;
    projectedLossPercent: number;
    resilienceScore: number; // 0 - 100
    riskRating: 'LOW RISK' | 'MODERATE' | 'HIGH RISK' | 'CRITICAL DOWNSIDE';
    keyVulnerabilities: string[];
    recommendedHedge: string;
  }>;
  sectorConcentration: Array<{ sector: string; value: number; percent: number }>;
}

// Preset verified macro stress scenarios reflecting Nepal financial realities
export const NEPAL_MACRO_STRESS_SCENARIOS: MacroStressScenario[] = [
  {
    id: 'nrb_rate_hike',
    name: 'NRB Policy Rate Hike (+150 bps)',
    description: 'Nepal Rastra Bank tightens liquidity, raising policy rate by 150 bps to 8.5% and interbank rates above 8.0%.',
    nepseIndexImpactPercent: -8.5,
    impactExplanation: 'Substantially increases finance costs for debt-heavy hydropowers (UPPER, CHCL) while compressing commercial bank net interest margins as deposit costs escalate.',
    affectedSectors: [
      { sector: 'Hydropower', projectedImpactPercent: -14.2 },
      { sector: 'Commercial Banks', projectedImpactPercent: -6.4 },
      { sector: 'Finance', projectedImpactPercent: -12.0 },
      { sector: 'Microfinance', projectedImpactPercent: -13.5 },
      { sector: 'Manufacturing & Processing', projectedImpactPercent: -4.8 },
      { sector: 'Life Insurance', projectedImpactPercent: -7.5 }
    ]
  },
  {
    id: 'dry_season_hydrology',
    name: 'Dry Season Hydrology Energy Contraction (Mangsir-Baisakh)',
    description: 'Severe winter drought reduces glacial & river discharge by 45–60% for Run-of-River (RoR) plants, triggering dry-season PPA revenue troughs.',
    nepseIndexImpactPercent: -5.8,
    impactExplanation: 'Run-of-River hydropowers experience steep quarterly earnings drops due to reduced energy generation sold to Nepal Electricity Authority (NEA).',
    affectedSectors: [
      { sector: 'Hydropower', projectedImpactPercent: -18.5 },
      { sector: 'Manufacturing & Processing', projectedImpactPercent: -7.2 },
      { sector: 'Commercial Banks', projectedImpactPercent: -3.5 },
      { sector: 'Life Insurance', projectedImpactPercent: -2.0 }
    ]
  },
  {
    id: 'margin_lending_cap',
    name: 'NRB Margin Lending Single-Borrower Ceiling Clamp',
    description: 'NRB strictly enforces single-borrower margin loan ceiling (रू 15 Crore cap) and mandates higher risk-weights on stock-backed lending.',
    nepseIndexImpactPercent: -15.4,
    impactExplanation: 'Forces institutional syndicates and high-net-worth retail borrowers to liquidate speculative positions, precipitating cascading floor-sheet margin calls.',
    affectedSectors: [
      { sector: 'Finance', projectedImpactPercent: -22.5 },
      { sector: 'Microfinance', projectedImpactPercent: -24.0 },
      { sector: 'Hydropower', projectedImpactPercent: -19.8 },
      { sector: 'Non-Life Insurance', projectedImpactPercent: -16.0 },
      { sector: 'Commercial Banks', projectedImpactPercent: -9.5 },
      { sector: 'Mutual Funds', projectedImpactPercent: -8.0 }
    ]
  },
  {
    id: 'extreme_market_drawdown',
    name: 'Macro Bear Cycle Liquidity Freeze (2021 ATH Reversal Replay)',
    description: 'Systemic liquidity contraction mimicking the 3,198 ATH reversal to sub-2,000 index trough.',
    nepseIndexImpactPercent: -26.0,
    impactExplanation: 'Broad-based capital flight, drying floor-sheet turnover down to रू 1.5 Arba/day, and maximum asset re-rating.',
    affectedSectors: [
      { sector: 'Hydropower', projectedImpactPercent: -34.0 },
      { sector: 'Finance', projectedImpactPercent: -32.5 },
      { sector: 'Microfinance', projectedImpactPercent: -35.0 },
      { sector: 'Commercial Banks', projectedImpactPercent: -21.0 },
      { sector: 'Manufacturing & Processing', projectedImpactPercent: -18.5 },
      { sector: 'Life Insurance', projectedImpactPercent: -24.0 }
    ]
  }
];

// Helper to determine sector beta & volatility based on NEPSE history
export function getStockRiskProfile(stock: NepseStock): { beta: number; volatility: number } {
  const sector = stock.sector;
  let baseBeta = 1.0;
  let baseVol = 0.28; // 28% annualized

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

  // Adjust for idiosyncratic company volatility
  const rangeVariance = (stock.high - stock.low) / (stock.low || 1);
  const adjustedVol = Number((baseVol + Math.min(0.15, rangeVariance * 0.5)).toFixed(3));
  const adjustedBeta = Number((baseBeta + (stock.changePercent > 0 ? 0.05 : -0.05)).toFixed(2));

  return { beta: adjustedBeta, volatility: adjustedVol };
}

// Compute comprehensive portfolio risk metrics
export function computePortfolioRiskReport(
  positions: Array<{ symbol: string; shares: number }>,
  allStocks: NepseStock[]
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

    const { beta, volatility } = getStockRiskProfile(stock);
    enrichedPositions.push({
      symbol: p.symbol,
      shares: p.shares,
      weightPercent: 0, // will compute after totalMarketValue
      marketPrice,
      marketValue,
      sector: stock.sector,
      beta,
      annualizedVolatility: volatility,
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

  // Calculate Portfolio Beta & Weighted Volatility
  let portfolioBeta = 0;
  let weightedVol = 0;
  const sectorMap = new Map<string, number>();

  enrichedPositions.forEach((p) => {
    const weight = p.weightPercent / 100;
    portfolioBeta += p.beta * weight;
    weightedVol += p.annualizedVolatility * weight;
    sectorMap.set(p.sector, (sectorMap.get(p.sector) || 0) + p.marketValue);
  });

  portfolioBeta = Number(portfolioBeta.toFixed(2));
  weightedVol = Number(weightedVol.toFixed(3));

  // Daily volatility = Annualized / sqrt(252)
  const dailyVol = weightedVol / Math.sqrt(252);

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

  // Sharpe ratio assuming 6.5% NRB risk-free treasury yield
  const expectedReturn = 0.145; // 14.5% expected NEPSE equity return
  const sharpe = Number(((expectedReturn - 0.065) / (weightedVol || 0.25)).toFixed(2));

  // Compute Macro Stress Scenarios
  const stressTestResults = NEPAL_MACRO_STRESS_SCENARIOS.map((sc) => {
    let projectedLossAmt = 0;

    enrichedPositions.forEach((p) => {
      const sectorImpact = sc.affectedSectors.find((s) => s.sector === p.sector);
      const impactPct = sectorImpact ? sectorImpact.projectedImpactPercent : sc.nepseIndexImpactPercent;
      const positionLoss = (p.marketValue * Math.abs(impactPct)) / 100;
      projectedLossAmt += positionLoss;
    });

    const projectedLossPercent = Number(((projectedLossAmt / totalMarketValue) * 100).toFixed(2));
    const resilienceScore = Math.max(10, Math.min(95, Math.round(100 - projectedLossPercent * 2.2)));

    let riskRating: 'LOW RISK' | 'MODERATE' | 'HIGH RISK' | 'CRITICAL DOWNSIDE' = 'MODERATE';
    if (projectedLossPercent > 20) riskRating = 'CRITICAL DOWNSIDE';
    else if (projectedLossPercent > 12) riskRating = 'HIGH RISK';
    else if (projectedLossPercent < 7) riskRating = 'LOW RISK';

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
      projectedLossAmount: Math.round(projectedLossAmt),
      projectedLossPercent,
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
    weightedVolatility: weightedVol,
    var95_1Day: { amount: var95_1DayAmt, percent: var95_1DayPct },
    var99_1Day: { amount: var99_1DayAmt, percent: var99_1DayPct },
    var95_10Day: { amount: var95_10DayAmt, percent: var95_10DayPct },
    cvar95_1Day: { amount: cvar95_1DayAmt, percent: cvar95_1DayPct },
    sharpeRatio: sharpe,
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
