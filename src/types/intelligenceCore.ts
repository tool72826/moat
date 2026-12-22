export type SignalFamilyId =
  | 'MARKOV_REGIME'
  | 'BROKER_FLOW'
  | 'MEDIA_SENTIMENT'
  | 'FUNDAMENTAL_QUALITY'
  | 'LIQUIDITY_DEPTH'
  | 'NRB_MACRO';

export type LearningHorizon = '1D' | '5D' | '20D';
export type ProjectionMode = 'BASELINE' | 'STRESS';
export type StudentTDof = 3 | 5 | 8 | 12 | 30;
export type LookbackWindowDays = 30 | 60 | 90 | 130;

export type StressScenarioPresetId =
  | 'NRB_RATE_HIKE_150BPS'
  | 'CD_RATIO_CRUNCH_90'
  | 'CHINA_FEB24_CRASH_FREEZE'
  | 'CHINA_SEP24_MELTUP_SQUEEZE'
  | 'HYDRO_MONSOON_DEFICIT'
  | 'SEVERE_MONSOON_FLOOD'
  | 'DRY_HYDROLOGY_DROUGHT'
  | 'SEISMIC_INFRASTRUCTURE_SHOCK'
  | 'NEPSE_2021_UNWIND_REPLAY'
  | 'BROKER_SYNDICATE_FREEZE'
  | 'CUSTOM';

export interface SignalPerformanceMetric {
  signalFamily: SignalFamilyId;
  label: string;
  description: string;
  sampleSize: number;
  hitRatePct: number;
  meanIC: number;
  brierScore: number;
  priorWeightPct: number;
  calibratedWeightPct: number;
  weightDeltaPct: number;
  statusNote: string;
}

export interface BrokerAlphaRecord {
  brokerNo: number;
  brokerName: string;
  location: string;
  sessionsAnalyzed: number;
  accumulationEvents: number;
  hitRatePct: number;
  avgPost1dReturnPct: number;
  avgPost5dReturnPct: number;
  avgPost20dReturnPct: number;
  netFlowCrores: number;
  consistencyScore: number;
  topAccumulatedTickers: string[];
}

export interface CalibrationHistoryEntry {
  cycleId: string;
  trigger: 'STARTUP' | 'SCHEDULED' | 'MANUAL';
  asOfDate: string;
  executedAt: string;
  evaluatedPredictions: number;
  horizon: LearningHorizon;
  overallBrier: number;
  overallHitRatePct: number;
  topPerformingSignal: string;
  weightsSnapshot: Record<SignalFamilyId, number>;
}

export interface TickerIntelligenceSignal {
  symbol: string;
  name: string;
  sector: string;
  ltp: number;
  changePercent: number;
  regimeId: string;
  regimeConfidencePct: number;
  smartMoneyScore: number;
  sentimentScore: number;
  qualityScore: number;
  liquidityScore: number;
  macroSensitivityScore: number;
  compositeConvictionPct: number;
  adtv20dNpr: number;
  realizedVolAnnualPct: number;
  lastCalibratedDate: string;
}

export interface MacroLiquidityTelemetry {
  stance: 'ACCOMMODATIVE' | 'NEUTRAL' | 'TIGHTENING';
  usdNprSell: number | null;
  nrbDocumentsCount: number;
  exchangeNoticesCount: number;
  nepseIndex: number;
  nepseChangePercent: number;
  realizedMarketVol20dPct: number;
  marketBreadthRatio: number;
  summaryNote: string;
}

export interface LearningLedgerState {
  asOfDate: string;
  lastCalibratedAt: string;
  nextScheduledAt: string;
  totalCyclesRun: number;
  trackedSessionsCount: number;
  floorsheetSessionsAnalyzed: number;
  horizon: LearningHorizon;
  overallRegimeBrier: number;
  overallDirectionalHitRatePct: number;
  systemicStressLevel: 'LOW' | 'MODERATE' | 'ELEVATED' | 'CRITICAL';
  systemicStressScore: number;
  macroTelemetry: MacroLiquidityTelemetry;
  factorMetrics: SignalPerformanceMetric[];
  brokerAlphaLeaderboard: BrokerAlphaRecord[];
  calibrationHistory: CalibrationHistoryEntry[];
  topConvictionSignals: TickerIntelligenceSignal[];
  bottomRiskSignals: TickerIntelligenceSignal[];
}

export interface PortfolioPositionInput {
  symbol: string;
  shares: number;
  avgCostNpr: number;
}

export interface IntelligencePortfolioInput {
  id: string;
  name: string;
  source: 'DEMAT' | 'WATCHLIST' | 'CUSTOM';
  cashNpr: number;
  positions: PortfolioPositionInput[];
}

export interface RiskMandatePolicy {
  maxSingleStockPct: number;
  maxSectorPct: number;
  minLiquidityAdtvMultiple: number;
  maxPortfolioVaR95Pct: number;
  circuitLockAlertThreshold: number;
}

export interface FactorExposureMetric {
  factorId: SignalFamilyId | 'IDIOSYNCRATIC';
  label: string;
  portfolioLoading: number;
  riskContributionPct: number;
  varianceShareNpr: number;
  interpretation: string;
}

export interface PositionRiskBreakdown {
  symbol: string;
  name: string;
  sector: string;
  shares: number;
  ltp: number;
  marketValueNpr: number;
  weightPct: number;
  betaToNepse: number;
  annualVolPct: number;
  mctrPct: number;
  componentRiskPct: number;
  adtv20dNpr: number;
  daysToLiquidate: number;
  regimeId: string;
  compositeConvictionPct: number;
  liquidityFlag: 'LIQUID' | 'TIGHT' | 'ILLIQUID';
}

export interface HiddenCorrelationPair {
  symbolA: string;
  symbolB: string;
  sectorA: string;
  sectorB: string;
  correlation: number;
  combinedWeightPct: number;
  warningNote: string;
}

export interface SectorAllocationRisk {
  sector: string;
  weightPct: number;
  marketValueNpr: number;
  riskSharePct: number;
  avgBeta: number;
}

export interface DualKillSwitchTelemetry {
  crashTriggerActive: boolean;
  meltUpTriggerActive: boolean;
  statusLabel: 'NOMINAL' | 'CRASH_DEFENSIVE_LOCK' | 'MELTUP_TRACKING_ALERT' | 'DUAL_TURBULENCE';
  recommendedCashOverlayPct: number;
  breadthPct: number;
  adtvCompressionPct: number;
  bench5dReturnPct: number;
  rationale: string;
}

export interface FactorCrowdingTelemetry {
  indexScore: number; // 0-100
  regime: 'PRE_CROWDING' | 'ELEVATED_CROWDING' | 'CROWDED_HOMOGENIZED';
  pythonWorkerActive: boolean;
  rollingRankIc: number;
  rationale: string;
}

export interface SettlementCompliancePosture {
  settlementCycle: 'T+2' | 'T+1';
  grossEquityExposurePct: number;
  unsettledCashRatioPct: number;
  sebonAug2026Compliant: boolean;
  preMarginJan2027Compliant: boolean;
}

export interface FactorRiskDecompositionPayload {
  computedAt: string;
  asOfDate: string;
  lookbackDays?: number;
  totalPortfolioValueNpr: number;
  investedValueNpr: number;
  cashNpr: number;
  cashWeightPct: number;
  totalAnnualVolPct: number;
  portfolioBetaToNepse: number;
  diversificationRatio: number;
  var95DailyPct: number;
  var95DailyNpr: number;
  var99DailyPct: number;
  var99DailyNpr: number;
  cvar99DailyPct: number;
  cvar99DailyNpr: number;
  daysToLiquidate90Pct: number;
  effectiveHoldingsCount: number;
  factorExposures: FactorExposureMetric[];
  positionRisks: PositionRiskBreakdown[];
  sectorAllocations: SectorAllocationRisk[];
  hiddenCorrelations: HiddenCorrelationPair[];
  unmappedSymbols: string[];
  dualKillSwitch?: DualKillSwitchTelemetry;
  factorCrowding?: FactorCrowdingTelemetry;
  settlementPosture?: SettlementCompliancePosture;
}

export interface StressSimulationRequest {
  portfolio: IntelligencePortfolioInput;
  presetId: StressScenarioPresetId;
  horizonDays: number;
  pathsCount: number;
  projectionMode?: ProjectionMode;
  lookbackDays?: number;
  studentTDof?: number;
  customMarketShockPct?: number;
  customRateShockBps?: number;
  customLiquidityFreezePct?: number;
}

export interface StressPathPercentilePoint {
  day: number;
  p5ReturnPct: number;
  p25ReturnPct: number;
  p50ReturnPct: number;
  p75ReturnPct: number;
  p95ReturnPct: number;
}

export interface StressPositionImpact {
  symbol: string;
  sector: string;
  currentValueNpr: number;
  stressedP5ValueNpr: number;
  expectedDrawdownPct: number;
  worstPathDrawdownPct: number;
  circuitLockProbabilityPct: number;
  estimatedRecoverySessions: number;
}

export interface StressScenarioMeta {
  id: StressScenarioPresetId;
  title: string;
  category:
    | 'NRB_POLICY'
    | 'LIQUIDITY_SHOCK'
    | 'SECTOR_EVENT'
    | 'CLIMATE_PHYSICAL'
    | 'DISASTER_EVENT'
    | 'HISTORICAL_REPLAY'
    | 'CUSTOM';
  description: string;
  marketShockPct: number;
  rateShockBps: number;
  liquidityHaircutPct: number;
  volMultiplier: number;
}

export interface StressSimulationResult {
  computedAt: string;
  asOfDate: string;
  projectionMode?: ProjectionMode;
  lookbackDays?: number;
  studentTDof?: number;
  scenario: StressScenarioMeta;
  horizonDays: number;
  pathsCount: number;
  startingNavNpr: number;
  shockedMedianNavNpr: number;
  shockedP5NavNpr: number;
  shockedP95NavNpr: number;
  expectedReturnPct: number;
  var95HorizonPct: number;
  var95HorizonNpr: number;
  var99HorizonPct: number;
  var99HorizonNpr: number;
  cvar99HorizonPct: number;
  cvar99HorizonNpr: number;
  circuitLockFrequencyPct: number;
  circuitLockedSymbols: string[];
  stressedDaysToLiquidate: number;
  percentilePaths: StressPathPercentilePoint[];
  positionImpacts: StressPositionImpact[];
  sectorImpacts: Array<{
    sector: string;
    currentWeightPct: number;
    avgDrawdownPct: number;
    nprImpact: number;
  }>;
}

export interface PreTradeCheckRequest {
  portfolio: IntelligencePortfolioInput;
  mandate: RiskMandatePolicy;
  order: {
    symbol: string;
    side: 'BUY' | 'SELL';
    quantity: number;
    limitPrice?: number;
    cgtHorizon: 'SHORT_TERM' | 'LONG_TERM';
    settlementCycle?: 'T+2' | 'T+1';
    humanTmsConfirmed?: boolean;
  };
}

export interface PreTradeRuleEvaluation {
  ruleId: string;
  ruleName: string;
  status: 'PASS' | 'WARNING' | 'BREACH';
  currentValueLabel: string;
  projectedValueLabel: string;
  limitLabel: string;
  explanation: string;
}

export interface PreTradeComplianceResult {
  checkedAt: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  quantity: number;
  executionPriceNpr: number;
  grossAmountNpr: number;
  brokerCommissionNpr: number;
  sebonFeeNpr: number;
  dpChargeNpr: number;
  estimatedCgtNpr: number;
  totalChargesNpr: number;
  netCashImpactNpr: number;
  overallStatus: 'PASS' | 'WARNING' | 'BREACH';
  beforeVar95Npr: number;
  afterVar95Npr: number;
  var95DeltaNpr: number;
  beforeMaxSinglePct: number;
  afterMaxSinglePct: number;
  beforeMaxSectorPct: number;
  afterMaxSectorPct: number;
  orderDaysOfAdtv: number;
  rules: PreTradeRuleEvaluation[];
  settlementCycleMode?: 'T+2' | 'T+1';
  limitBandWidthPct?: number;
  limitMagnetRegime?: 'NORMAL' | 'UPPER_MAGNET' | 'LOWER_MAGNET' | 'LOCKED_UPPER' | 'LOCKED_LOWER';
  expectedFillProbPct?: number;
  sebonComplianceGate?: 'HUMAN_CONFIRMED_COMPLIANT' | 'MANUAL_TMS_REVIEW_REQUIRED';
}

export interface ContagionNode {
  id: string;
  label: string;
  nodeType: 'PORTFOLIO' | 'SECTOR' | 'STOCK' | 'PERSON' | 'BROKER' | 'MACRO';
  weightOrScore: number;
  sentiment: 'POSITIVE' | 'NEUTRAL' | 'RISK';
  subtitle: string;
}

export interface ContagionEdge {
  source: string;
  target: string;
  edgeType: 'HOLDING' | 'DIRECTOR_INTERLOCK' | 'BROKER_SYNDICATE' | 'CORRELATION' | 'MACRO_CHANNEL';
  label: string;
  strength: number;
}

export interface ContagionGraphPayload {
  asOfDate: string;
  focusSymbol: string | null;
  nodes: ContagionNode[];
  edges: ContagionEdge[];
  keyContagionPathways: Array<{
    title: string;
    severity: 'LOW' | 'MODERATE' | 'HIGH';
    chain: string[];
    explanation: string;
  }>;
}

export interface IntelligenceBrainQueryResponse {
  summary: string;
  confidenceScore: number;
  regimeContext: string;
  calibrationNote: string;
  contagionFindings: Array<{
    pathway: string;
    severity: 'LOW' | 'MODERATE' | 'HIGH';
    evidence: string;
  }>;
  riskRecommendations: string[];
  referencedSymbols: string[];
}

export interface RiskMonteCarloSnapshot {
  id: string;
  label: string;
  portfolioName: string;
  projectionMode: ProjectionMode;
  presetId: StressScenarioPresetId;
  lookbackDays: number;
  studentTDof: number;
  horizonDays: number;
  pathsCount: number;
  marketShockPct: number;
  rateShockBps: number;
  liquidityFreezePct: number;
  startingNavNpr: number;
  medianNavNpr: number;
  var95HorizonPct: number;
  cvar99HorizonPct: number;
  expectedReturnPct: number;
  circuitLockFreqPct: number;
  percentilePaths: StressPathPercentilePoint[];
  savedAtIso: string;
}

export interface ShockSensitivityScenarioMeta {
  id: StressScenarioPresetId;
  label: string;
  shortLabel: string;
  marketShockPct: number;
  rateShockBps: number;
  liquidityHaircutPct: number;
}

export interface ShockSensitivityAssetRow {
  assetClass: string;
  weightPct: number;
  marketValueNpr: number;
  holdingsCount: number;
  isAggregate?: boolean;
}

export interface ShockSensitivityCell {
  assetClass: string;
  scenarioId: StressScenarioPresetId;
  scenarioLabel: string;
  expectedDrawdownPct: number;
  p5TailDrawdownPct: number;
  stressedLossNpr: number;
  tailLossNpr: number;
  circuitLockProbPct: number;
}

export interface ShockSensitivityMatrixRequest {
  portfolio: IntelligencePortfolioInput;
  lookbackDays?: number;
  studentTDof?: number;
  horizonDays?: number;
  pathsPerScenario?: number;
  customScenario?: {
    marketShockPct: number;
    rateShockBps: number;
    liquidityFreezePct: number;
  };
}

export interface ShockSensitivityMatrixPayload {
  computedAt: string;
  asOfDate: string;
  lookbackDays: number;
  studentTDof: number;
  horizonDays: number;
  pathsPerScenario: number;
  scenarios: ShockSensitivityScenarioMeta[];
  assetClasses: ShockSensitivityAssetRow[];
  cells: ShockSensitivityCell[];
}

export interface CorrelationMatrixAssetMeta {
  symbol: string;
  name: string;
  sector: string;
  ltp: number;
  annualVolPct: number;
  betaToNepse: number;
  adtv20dNpr: number;
}

export interface CorrelationMatrixCell {
  rowSymbol: string;
  colSymbol: string;
  correlation: number;
  isDiagonal: boolean;
}

export interface WatchlistCorrelationMatrixPayload {
  computedAt: string;
  asOfDate: string;
  lookbackDays: number;
  sessionsAnalyzed: number;
  symbols: string[];
  assets: CorrelationMatrixAssetMeta[];
  cells: CorrelationMatrixCell[];
  avgPairwiseCorrelation: number;
  diversificationScorePct: number;
  strongestPositivePair: { symbolA: string; symbolB: string; correlation: number } | null;
  weakestOrInversePair: { symbolA: string; symbolB: string; correlation: number } | null;
  unmappedSymbols: string[];
}

export type DiscoveryNoveltyStatus = 'NEW_EVENT' | 'MATERIAL_UPDATE' | 'CORROBORATED_UPDATE';

export type VerificationBadgeStatus =
  | 'CONFIRMED_OFFICIAL'
  | 'MULTI_SOURCE_VERIFIED'
  | 'SINGLE_SOURCE'
  | 'NEEDS_CAUTION';

export type DiscoveryCategory =
  | 'POLICY_MACRO'
  | 'DIVIDEND_AGM'
  | 'EARNINGS'
  | 'PROJECT_EXPANSION'
  | 'IPO_RIGHTS'
  | 'OWNERSHIP_BROKER'
  | 'MARKET_TREND';

export type DeepDiveDiagramType =
  | 'CROSS_MATCH'
  | 'BROKER_CLUSTER'
  | 'POLICY_RIPPLE'
  | 'ECOSYSTEM_LINK';

export type DeepDiveDiagramNodeTone = 'sky' | 'emerald' | 'amber' | 'rose' | 'neutral';

export interface DeepDiveDiagramNode {
  id: string;
  label: string;
  roleTag: string;
  metricSubLabel?: string;
  tone: DeepDiveDiagramNodeTone;
  explanation: string;
  symbol?: string;
  brokerNo?: number;
}

export interface DeepDiveDiagramEdge {
  id: string;
  fromId: string;
  toId: string;
  label: string;
  highlight?: boolean;
  dashed?: boolean;
}

export interface DeepDiveVisualDiagram {
  diagramType: DeepDiveDiagramType;
  title: string;
  summaryCaption: string;
  legendNote?: string;
  nodes: DeepDiveDiagramNode[];
  edges: DeepDiveDiagramEdge[];
}

export interface DeepDiveCausalStep {
  stepTitle: string;
  explanation: string;
}

export interface DeepDiveMetricBreakdownItem {
  label: string;
  value: string;
  meaning: string;
}

export interface DeepDiveContent {
  title: string;
  subtitle: string;
  plainOverview: string;
  whyItMatters: string;
  metricBreakdown?: DeepDiveMetricBreakdownItem[];
  causalSteps: DeepDiveCausalStep[];
  evidenceNotes: string[];
  watchNext: string[];
  relatedSymbols: string[];
  relatedBrokerNo?: number;
  corroboratingSources: string[];
  verificationStatus?: VerificationBadgeStatus;
  noveltyStatus?: DiscoveryNoveltyStatus;
  discoveredAt?: string;
  visualDiagram?: DeepDiveVisualDiagram;
}

export interface VerifiedMarketDiscovery {
  id: string;
  fingerprint: string;
  title: string;
  category: DiscoveryCategory;
  noveltyStatus: DiscoveryNoveltyStatus;
  verificationStatus: VerificationBadgeStatus;
  sentiment: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  impactLevel: 'HIGH' | 'MODERATE' | 'LOW';
  corroboratingSources: string[];
  corroborationCount: number;
  symbols: string[];
  sector: string;
  plainSummary: string;
  whyItMatters: string;
  publishedAt: string;
  discoveredAt: string;
  firstSeenAt: string;
  deepDive: DeepDiveContent;
}

export interface PlainConnectionItem {
  id: string;
  connectionKind:
    | 'SHARED_LEADERSHIP'
    | 'MOVING_TOGETHER'
    | 'BROKER_ACTIVITY'
    | 'POLICY_SENSITIVITY'
    | 'SECTOR_EXPOSURE';
  headline: string;
  plainSummary: string;
  whyItMatters: string;
  impactLevel: 'HIGH' | 'MODERATE' | 'LOW';
  relatedSymbols: string[];
  relatedBrokerNo?: number;
  relatedPersonName?: string;
  deepDive: DeepDiveContent;
}

export interface ProcessedMarketSetupItem {
  symbol: string;
  name: string;
  sector: string;
  ltp: number;
  changePercent: number;
  stanceLabel: string;
  plainReason: string;
  whyItMatters: string;
  watchPriceNote: string;
  deepDive: DeepDiveContent;
}

export interface ProcessedCautionItem {
  symbol: string;
  name: string;
  sector: string;
  ltp: number;
  changePercent: number;
  cautionLabel: string;
  plainReason: string;
  whyItMatters: string;
  deepDive: DeepDiveContent;
}

export interface ProcessedBrokerHighlight {
  brokerNo: number;
  brokerName: string;
  location: string;
  activityLabel: string;
  netFlowCrores: number;
  topSymbols: string[];
  plainTakeaway: string;
  deepDive: DeepDiveContent;
}

export interface DataFinderSummaryStats {
  totalKnownRecords: number;
  newTodayCount: number;
  updatedTodayCount: number;
  corroboratedCount: number;
  sourcesCovered: string[];
  lastSweepAt: string | null;
  lastSweepNote: string;
}

export interface PredictedMoverSignal {
  symbol: string;
  name: string;
  sector: string;
  ltp: number;
  changePercent: number;
  direction: 'BULLISH' | 'BEARISH';
  convictionScore: number; // 0-100
  expectedHorizon: '1D' | '5D' | '20D';
  expectedMoveRangePct: string;
  primaryCatalyst: string;
  catalystDetail: string;
  entryZoneLabel: string;
  riskNote: string;
  adtv20dNpr: number;
  smartMoneyBias: number;
  deepDive: DeepDiveContent;
  ch4Tier?: 'CORE_TOP_70' | 'MICROCAP_QUARANTINED_30';
  sizeTierNetLabel?: string;
  limitMagnetStatus?: 'NORMAL' | 'UPPER_MAGNET' | 'LOWER_MAGNET' | 'LOCKED_UPPER' | 'LOCKED_LOWER';
  fillProbabilityPct?: number;
  limitBandWidthPct?: number;
  horizonGridNote?: string;
}

export interface SectorRotationSignal {
  sector: string;
  momentumScore: number; // -100..+100
  flowDirection: 'INFLOW' | 'ROTATING' | 'OUTFLOW';
  breadthPct: number;
  avgChangePct: number;
  turnoverCr: number;
  leaderSymbols: string[];
  plainDriver: string;
}

export interface WatchlistAlertSignal {
  symbol: string;
  name: string;
  sector: string;
  ltp: number;
  changePercent: number;
  alertType: 'OPPORTUNITY' | 'ACCUMULATION' | 'CAUTION' | 'CATALYST';
  headline: string;
  actionNote: string;
  convictionScore: number;
  deepDive: DeepDiveContent;
}

export interface PulseMicrostructureSnapshot {
  smallRetailTurnoverPct: number;
  midActiveTurnoverPct: number;
  bigMoneyTurnoverPct: number;
  bigMoneyNetImbalanceCr: number;
  retailFlowImbalanceCr: number;
  limitBandWidthPct: number;
  upperMagnetCount: number;
  lowerMagnetCount: number;
  crowdingIndex: number;
  crowdingRegime: 'PRE_CROWDING' | 'ELEVATED_CROWDING' | 'CROWDED_HOMOGENIZED';
  pythonWorkerActive: boolean;
  rollingRankIc: number;
  quarantinedMicrocapCount: number;
}

export interface ProcessedMarketBriefingPayload {
  asOfDate: string;
  updatedAt: string;
  marketDirectionLabel: string;
  marketHeadline: string;
  marketPlainSummary: string;
  policyBackdropLabel: 'SUPPORTIVE' | 'BALANCED' | 'TIGHTENING';
  policyPlainSummary: string;
  suggestedStressPresetId: StressScenarioPresetId;
  suggestedStressReason: string;
  discoveries: VerifiedMarketDiscovery[];
  finderSummary: DataFinderSummaryStats;
  topSetups: ProcessedMarketSetupItem[];
  cautionWatch: ProcessedCautionItem[];
  notableBrokerActivity: ProcessedBrokerHighlight[];
  connections: PlainConnectionItem[];
  predictedMovers: PredictedMoverSignal[];
  cautionMovers: PredictedMoverSignal[];
  sectorRotationSignals: SectorRotationSignal[];
  dailyTopPicks: PredictedMoverSignal[];
  watchlistAlerts: WatchlistAlertSignal[];
  microstructurePulse?: PulseMicrostructureSnapshot;
}

export interface TickerPulseSummaryPayload {
  symbol: string;
  name: string;
  sector: string;
  stanceLabel: string;
  plainSummary: string;
  whyItMatters: string;
  recentDiscoveries: VerifiedMarketDiscovery[];
  connections: PlainConnectionItem[];
  deepDive: DeepDiveContent;
}

export interface MarketGuideAnswerPayload {
  headline: string;
  plainAnswer: string;
  whyItMatters: string;
  stepByStepPoints: string[];
  actionableNextSteps: string[];
  referencedSymbols: string[];
  sourcesCited: string[];
  deepDive: DeepDiveContent;
}

// --- Exogenous World-Context Feeds (Nepal Weather, River Hydrology, Disasters & Calendar) ---

export type ExogenousEventCategory =
  | 'WEATHER_HYDROLOGY'
  | 'SEISMIC_DISASTER'
  | 'FLOOD_LANDSLIDE'
  | 'MACRO_POLICY'
  | 'CORPORATE_CALENDAR';

export type ExogenousSeverity = 'LOW' | 'MODERATE' | 'HIGH' | 'SEVERE';

export interface RiverBasinHydrologyReading {
  basinId: string;
  basinName: string;
  regionLabel: string;
  latitude: number;
  longitude: number;
  riverDischargeM3s: number;
  baselineDischargeM3s: number;
  dischargeAnomalyPct: number;
  rain7dForecastMm: number;
  maxDailyRainMm: number;
  tempMaxC: number;
  hydrologyRegime: 'DROUGHT_DEFICIT' | 'NORMAL_FLOW' | 'SURPLUS_GENERATION' | 'FLOOD_ALERT';
  affectedSectors: string[];
  representativeSymbols: string[];
  summaryNote: string;
}

export interface SeismicEventReading {
  id: string;
  title: string;
  place: string;
  magnitude: number;
  depthKm: number;
  latitude: number;
  longitude: number;
  occurredAt: string;
  severity: ExogenousSeverity;
}

export interface ExogenousWorldEvent {
  id: string;
  category: ExogenousEventCategory;
  title: string;
  regionOrBasin: string;
  severity: ExogenousSeverity;
  normalizedShockScore: number; // -100 adverse to +100 favorable
  directionImpact: 'ADVERSE' | 'FAVORABLE' | 'WATCH';
  effectiveWindow: string;
  sourceName: string;
  affectedSectors: string[];
  affectedSymbols: string[];
  plainSummary: string;
  whyItMatters: string;
  metricLabel: string;
  metricValue: string;
  publishedAt: string;
}

export interface ExogenousWorldContextPayload {
  fetchedAt: string;
  isStaleFallback: boolean;
  feedHealth: {
    openMeteoWeatherOk: boolean;
    openMeteoFloodOk: boolean;
    usgsSeismicOk: boolean;
    nasaEonetOk: boolean;
    reliefWebOk: boolean;
    nrbCalendarOk: boolean;
  };
  basins: RiverBasinHydrologyReading[];
  recentSeismicEvents: SeismicEventReading[];
  events: ExogenousWorldEvent[];
  sectorHazardIndex: Record<
    string,
    {
      physicalClimateRisk: number; // 0-100
      hydrologyRisk: number; // 0-100
      disasterRisk: number; // 0-100
      transitionPolicyRisk: number; // 0-100
      netClimateBiasScore: number; // -100 adverse to +100 favorable
    }
  >;
  recommendedClimatePreset: StressScenarioPresetId;
  climateHeadline: string;
}

// --- Aladdin-Inspired Common Data Language & Risk Copilot ---

export interface CommonRiskAssetRecord {
  symbol: string;
  name: string;
  sector: string;
  ltp: number;
  shares: number;
  marketValueNpr: number;
  weightPct: number;
  betaToNepse: number;
  annualVolPct: number;
  componentRiskPct: number;
  adtv20dNpr: number;
  daysToLiquidate: number;
  liquidityFlag: 'LIQUID' | 'TIGHT' | 'ILLIQUID';
  marketStanceLabel: string;
  physicalClimateRiskScore: number; // 0-100
  hydrologyVulnerabilityScore: number; // 0-100
  disasterExposureScore: number; // 0-100
  transitionPolicyRiskScore: number; // 0-100
  combinedClimateScore: number; // 0-100
  estimatedClimateStressLossPct: number; // negative % under adverse physical scenario
  activeDrivers: string[];
}

export interface ClimateRiskExposureSummary {
  asOfDate: string;
  portfolioPhysicalRiskScore: number; // 0-100
  portfolioTransitionRiskScore: number; // 0-100
  portfolioHydrologyRiskScore: number; // 0-100
  portfolioDisasterRiskScore: number; // 0-100
  overallClimateRiskGrade: 'LOW' | 'MODERATE' | 'ELEVATED' | 'HIGH';
  climateVarAtRiskNpr: number;
  climateVarAtRiskPct: number;
  hydrologyExposedWeightPct: number;
  insuranceClaimExposedWeightPct: number;
  rateTransitionExposedWeightPct: number;
  dominantRiskDriver: string;
  recommendedStressPresetId: StressScenarioPresetId;
  activeBasinAlerts: RiverBasinHydrologyReading[];
  activeWorldEvents: ExogenousWorldEvent[];
  sectorExposureBreakdown: Array<{
    sector: string;
    weightPct: number;
    marketValueNpr: number;
    physicalRiskScore: number;
    transitionRiskScore: number;
    estimatedFloodLossNpr: number;
    estimatedDroughtLossNpr: number;
  }>;
}

export interface CommonDataLanguagePayload {
  computedAt: string;
  asOfDate: string;
  portfolioId: string;
  portfolioName: string;
  portfolioSource: 'DEMAT' | 'WATCHLIST' | 'CUSTOM';
  totalPortfolioValueNpr: number;
  investedValueNpr: number;
  cashNpr: number;
  cashWeightPct: number;
  totalAnnualVolPct: number;
  portfolioBetaToNepse: number;
  var95DailyNpr: number;
  var95DailyPct: number;
  cvar99DailyNpr: number;
  cvar99DailyPct: number;
  daysToLiquidate90Pct: number;
  diversificationRatio: number;
  climateSummary: ClimateRiskExposureSummary;
  assets: CommonRiskAssetRecord[];
}

export interface RiskCopilotRequest {
  query: string;
  portfolio: IntelligencePortfolioInput;
  focusSymbol?: string;
  activeStressResult?: StressSimulationResult | null;
}

export interface RiskCopilotResponse {
  computedAt: string;
  headline: string;
  answer: string;
  keyMetrics: Array<{
    label: string;
    value: string;
    tone: 'neutral' | 'emerald' | 'amber' | 'rose' | 'sky';
  }>;
  riskDrivers: string[];
  actionableSteps: string[];
  recommendedScenarioPreset?: StressScenarioPresetId;
  referencedSymbols: string[];
}

