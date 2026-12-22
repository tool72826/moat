import type { PriceAdjustmentMode } from '../utils/priceAdjuster';

export type EditorialSentiment = 'BULLISH' | 'BEARISH' | 'NEUTRAL';

export type NewsCategory =
  | 'MARKET_POLICY'
  | 'CORPORATE_EARNINGS'
  | 'PROJECTS_CAPEX'
  | 'DIVIDEND_AGM'
  | 'IPO_RIGHTS'
  | 'SECTOR_TREND'
  | 'REGULATORY';

export interface EditorialNewsArticle {
  id: string;
  title: string;
  summary: string;
  outletName: string;
  category: NewsCategory;
  sentiment: EditorialSentiment;
  publishedAt: string;
  symbols: string[];
  bodyParagraphs: string[];
  takeaways: string[];
  sourceLabel?: string;
  trustScore?: number;
  verdict?: VettingVerdict;
}

export type ProjectStage =
  | 'Under Construction'
  | 'PPA / License Signed'
  | 'Commissioning'
  | 'Board Approved'
  | 'Expansion Planned'
  | 'Operational';

export interface CompanyFutureProject {
  name: string;
  category: string;
  stage: ProjectStage;
  capacityOrScale: string;
  targetTimeline: string;
  investmentNote: string;
  investorImpact: string;
}

export interface CompanySituationReport {
  headline: string;
  statusBadge: string;
  summaryParagraphs: string[];
  financialHighlights: Array<{
    label: string;
    value: string;
    note: string;
  }>;
  keyStrengths: string[];
  keyRisks: string[];
}

export interface AgmVideoSummary {
  id: string;
  symbol: string;
  symbols?: string[];
  companyName: string;
  title: string;
  fiscalYear: string;
  meetingDate: string;
  videoId: string | null;
  channelName: string;
  durationLabel: string;
  isEmbedVerified: boolean;
  embedCheckNote: string;
  trustScore?: number;
  verdict?: VettingVerdict;
  summaryText: string;
  keyResolutions: string[];
  dividendAndCapital: string[];
  managementQaHighlights: string[];
  operationalOutlook: string[];
  sourceLabel: string;
}

export type VettingVerdict =
  | 'VERIFIED'
  | 'PARTIALLY_CORROBORATED'
  | 'NEEDS_CAUTION'
  | 'UNVERIFIED_RUMOR';

export interface VettedClaimCheck {
  claim: string;
  status: 'CORROBORATED' | 'UNVERIFIED' | 'CONTRADICTED';
  matchedNoticeOrFiling: string;
}

export interface VettedVideoBriefing {
  id: string;
  title: string;
  channelName: string;
  channelTier: 'Official / Exchange' | 'Established Financial Media' | 'Independent Analyst';
  publishedAt: string;
  videoId: string | null;
  durationLabel: string;
  symbols: string[];
  isEmbedVerified: boolean;
  embedCheckNote: string;
  verdict: VettingVerdict;
  trustScore: number;
  vettingRationale: string;
  summaryBullets: string[];
  claimChecks: VettedClaimCheck[];
  corroboratingNotices: string[];
}

export type PublicationKind =
  | 'OFFICIAL_NOTICE'
  | 'NEWSLETTER'
  | 'AGM_CALL'
  | 'REGULATORY_CIRCULAR';

export interface CorporatePublication {
  id: string;
  kind: PublicationKind;
  issuerOrOutlet: string;
  publishedAt: string;
  referenceCode: string;
  title: string;
  summary: string;
  bulletPoints: string[];
  fullTextParagraphs: string[];
  symbols: string[];
  trustScore?: number;
  verdict?: VettingVerdict;
}

export type PersonRoleCategory = 'BOARD' | 'EXECUTIVE' | 'PROMOTER';

export interface InterlockingCompanyLink {
  symbol: string;
  companyName: string;
  role: string;
}

export interface CorporatePersonProfile {
  id: string;
  fullName: string;
  roleTitle: string;
  category: PersonRoleCategory;
  tenureLabel: string;
  ownershipPct: number | null;
  backgroundSummary: string;
  governanceNote: string;
  interlockingCompanies: InterlockingCompanyLink[];
}

export interface PodcastAudioBrief {
  id: string;
  title: string;
  showName: string;
  hostOrOutlet: string;
  publishedAt: string;
  durationLabel: string;
  videoId: string | null;
  isEmbedVerified: boolean;
  embedCheckNote: string;
  symbols: string[];
  verdict: VettingVerdict;
  trustScore: number;
  vettingRationale: string;
  summaryText: string;
  keyTopics: string[];
  audioScript: string;
}

export interface CommunityUploadVideo {
  uploadId: string;
  videoId: string;
  title: string;
  channelName: string;
  durationLabel: string;
  symbols: string[];
  isFinanceNepseVerified: boolean;
  relevanceScore: number;
  relevanceCategory: string;
  trustScore: number;
  verdict: VettingVerdict;
  vettingRationale: string;
  summaryBullets: string[];
  claimChecks: VettedClaimCheck[];
  uploaderUid: string;
  uploaderName: string;
  uploaderMaskedHandle: string;
  disclaimerVersion: string;
  disclaimerAcceptedAt: string;
  auditRecordId: string;
  flagCount: number;
  status: 'ACTIVE' | 'FLAGGED_REVIEW';
  createdAtIso: string;
}

export interface CommunityUploadVetResponse {
  accepted: boolean;
  rejectionReason?: string;
  videoId?: string;
  title?: string;
  channelName?: string;
  durationLabel?: string;
  symbols?: string[];
  relevanceScore: number;
  relevanceCategory: string;
  trustScore: number;
  verdict: VettingVerdict;
  vettingRationale: string;
  summaryBullets: string[];
  claimChecks: VettedClaimCheck[];
}

export interface MediaEngineCycleSummary {
  cycleId: string;
  trigger: 'STARTUP' | 'SCHEDULED' | 'MANUAL';
  startedAt: string;
  completedAt: string;
  durationMs: number;
  status: 'SUCCESS' | 'PARTIAL' | 'ERROR';
  sourceScope: 'WHOLE_INTERNET';
  itemsDiscovered: number;
  financeItemsAccepted: number;
  nonFinanceRejected: number;
  categoryCounts: {
    agmVideos: number;
    marketVideos: number;
    podcasts: number;
    publications: number;
    articles: number;
  };
  tickersTaggedCount: number;
  trendingTopicsCount?: number;
  sentimentTickersTracked?: number;
  note: string;
}

export interface TrendingTopicItem {
  id: string;
  label: string;
  category: string;
  mentionCount: number;
  momentumScore: number;
  dominantSentiment: EditorialSentiment;
  relatedSymbols: string[];
  sampleHeadline: string;
  filterQuery: string;
}

export interface TickerSentimentPoint {
  dateLabel: string;
  compositeScore: number; // -100 to +100 dual signal (market momentum + media sentiment)
  marketScore: number;
  mediaScore: number;
}

export interface TickerSentimentTrend {
  symbol: string;
  latestScore: number;
  avgScore: number;
  deltaScore: number;
  direction: 'RISING' | 'FALLING' | 'STEADY';
  points: TickerSentimentPoint[];
}

export interface MediaEngineStatus {
  isRunning: boolean;
  intervalMinutes: number;
  lastRunAt: string | null;
  nextRunAt: string | null;
  sourceScope: 'WHOLE_INTERNET';
  validationMode: 'ALL_FINANCE_WITH_TRUST_SCORE';
  totalCyclesCompleted: number;
  lastCycle: MediaEngineCycleSummary | null;
}

export interface CompanyDossier {
  symbol: string;
  companyName: string;
  sector: string;
  researchedAt: string;
  isWebGrounded: boolean;
  groundingOutlets: string[];
  currentSituation: CompanySituationReport;
  futureProjects: CompanyFutureProject[];
  companyNews: EditorialNewsArticle[];
  agmBriefings?: AgmVideoSummary[];
  vettedVideos?: VettedVideoBriefing[];
  podcasts?: PodcastAudioBrief[];
  publications?: CorporatePublication[];
  keyPeople?: CorporatePersonProfile[];
}

export interface MarketNewsFeedPayload {
  researchedAt: string;
  isWebGrounded: boolean;
  outlets: string[];
  articles: EditorialNewsArticle[];
  agmBriefings: AgmVideoSummary[];
  vettedVideos: VettedVideoBriefing[];
  podcasts: PodcastAudioBrief[];
  publications: CorporatePublication[];
  trendingTopics?: TrendingTopicItem[];
  tickerSentimentTrends?: Record<string, TickerSentimentTrend>;
  engineStatus?: MediaEngineStatus;
}

export type StrategyMetricKey =
  | 'CLOSE'
  | 'SMA_10'
  | 'SMA_20'
  | 'SMA_50'
  | 'SMA_200'
  | 'EMA_9'
  | 'EMA_20'
  | 'EMA_50'
  | 'VWAP'
  | 'BB_UPPER'
  | 'BB_LOWER'
  | 'SUPERTREND'
  | 'RSI_14'
  | 'MACD_LINE'
  | 'MACD_SIGNAL'
  | 'MACD_HIST'
  | 'VOLUME_RATIO_20'
  | 'PCT_FROM_52W_HIGH'
  | 'REGIME_CODE'
  | 'REGIME_BULL_PROB';

export type RuleOperator = 'CROSS_ABOVE' | 'CROSS_BELOW' | 'GT' | 'LT';

export interface StrategyRuleNode {
  id: string;
  label: string;
  leftMetric: StrategyMetricKey;
  operator: RuleOperator;
  rightType: 'METRIC' | 'VALUE';
  rightMetric?: StrategyMetricKey;
  rightValue?: number;
}

export interface StrategyRiskConfig {
  initialCapital: number;
  positionSizePct: number;
  stopLossPct: number;
  takeProfitPct: number;
  trailingStopPct: number;
  maxHoldingDays: number;
  slippageBps: number;
  applyNepseFees: boolean;
}

export interface StrategyBlueprint {
  id?: string;
  name: string;
  symbol: string;
  adjustmentMode: PriceAdjustmentMode;
  lookbackBars: number;
  entryCombinator: 'AND' | 'OR';
  exitCombinator: 'AND' | 'OR';
  entryRules: StrategyRuleNode[];
  exitRules: StrategyRuleNode[];
  riskConfig: StrategyRiskConfig;
}

export interface BacktestTradeRecord {
  id: number;
  entryDate: string;
  exitDate: string;
  entryPrice: number;
  exitPrice: number;
  shares: number;
  holdingDays: number;
  exitReason: 'RULE_EXIT' | 'STOP_LOSS' | 'TAKE_PROFIT' | 'TRAILING_STOP' | 'MAX_HOLD' | 'END_OF_SERIES';
  grossPnlNpr: number;
  feesNpr: number;
  cgtNpr: number;
  netPnlNpr: number;
  returnPct: number;
}

export interface BacktestEquityPoint {
  date: string;
  strategyEquity: number;
  buyHoldEquity: number;
  benchmarkEquity: number | null;
  drawdownPct: number;
  close: number;
  regimeLabel: string;
}

export interface BacktestCandleBar {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface BacktestSummaryMetrics {
  finalEquityNpr: number;
  netReturnPct: number;
  buyHoldReturnPct: number;
  benchmarkReturnPct: number | null;
  alphaVsBuyHoldPct: number;
  cagrPct: number;
  sharpeRatio: number;
  sortinoRatio: number;
  calmarRatio: number;
  maxDrawdownPct: number;
  winRatePct: number;
  profitFactor: number;
  expectancyNpr: number;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  avgHoldingDays: number;
  exposurePct: number;
  totalFeesPaidNpr: number;
  totalCgtPaidNpr: number;
}

export interface BacktestCgtBoundarySensitivity {
  crossesAnyBoundary: boolean;
  crosses20260717: boolean;
  spansAmbiguityWindow20260916To20260921: boolean;
  defaultBoundary: {
    revivalDate: '2026-09-16';
    netReturnPct: number;
    totalCgtPaidNpr: number;
    sharpeRatio: number;
  };
  altBoundary: {
    revivalDate: '2026-09-22';
    netReturnPct: number;
    totalCgtPaidNpr: number;
    sharpeRatio: number;
  };
  deltaNetReturnPct: number;
  deltaCgtPaidNpr: number;
}

export interface BacktestResultPayload {
  symbol: string;
  strategyName: string;
  computedAt: string;
  barsEvaluated: number;
  startDate: string;
  endDate: string;
  metrics: BacktestSummaryMetrics;
  cgtBoundarySensitivity?: BacktestCgtBoundarySensitivity;
  equityCurve: BacktestEquityPoint[];
  candles: BacktestCandleBar[];
  trades: BacktestTradeRecord[];
  diagnosticVerdict: string;
}

export type WalkForwardObjective = 'SHARPE' | 'RETURN' | 'PROFIT_FACTOR' | 'CALMAR';
export type WalkForwardMode = 'ROLLING' | 'ANCHORED';

export interface WalkForwardConfig {
  foldCount: number;
  inSampleRatio: number;
  mode: WalkForwardMode;
  objective: WalkForwardObjective;
  stopLossCandidates: number[];
  takeProfitCandidates: number[];
  entryThresholdCandidates: number[];
  sweepTargetRuleIndex: number;
}

export interface WalkForwardFoldResult {
  foldIndex: number;
  isStartDate: string;
  isEndDate: string;
  oosStartDate: string;
  oosEndDate: string;
  selectedParams: {
    stopLossPct: number;
    takeProfitPct: number;
    entryThreshold: number | null;
  };
  isReturnPct: number;
  isSharpe: number;
  oosReturnPct: number;
  oosSharpe: number;
  oosMaxDrawdownPct: number;
  oosTrades: number;
  oosWinRatePct: number;
  efficiencyPct: number;
}

export interface WalkForwardResultPayload {
  symbol: string;
  strategyName: string;
  computedAt: string;
  mode: WalkForwardMode;
  objective: WalkForwardObjective;
  foldsCount: number;
  combinationsTestedPerFold: number;
  summary: {
    stitchedOosReturnPct: number;
    stitchedOosCagrPct: number;
    stitchedOosSharpe: number;
    stitchedOosMaxDrawdownPct: number;
    avgInSampleReturnPct: number;
    avgOutOfSampleReturnPct: number;
    walkForwardEfficiencyPct: number;
    profitableFoldsCount: number;
    foldConsistencyPct: number;
    totalOosTrades: number;
    overfitRiskLabel: 'ROBUST' | 'MODERATE' | 'OVERFIT_WARNING';
    diagnosticVerdict: string;
  };
  folds: WalkForwardFoldResult[];
  stitchedCurve: Array<{
    date: string;
    oosEquity: number;
    buyHoldEquity: number;
    drawdownPct: number;
    foldIndex: number;
  }>;
}

export type InstitutionalPlaybookStatus = 'ACTIVE_FIT' | 'SELECTIVE' | 'STANDBY';

export type PlaybookArchetype = 'INDEX_ENHANCEMENT' | 'TACTICAL_ALPHA';

export interface PlaybookAllocationRow {
  symbol: string;
  name: string;
  sector: string;
  targetWeightPct: number;
  benchmarkWeightPct?: number;
  activeWeightPct?: number;
  ltp: number;
  changePercent: number;
  actionBias: 'BUY' | 'ACCUMULATE' | 'HOLD';
  entryBandLabel: string;
  invalidationLevelNpr: number;
  targetHorizonLabel: string;
  convictionPct: number;
  adtv20dNpr: number;
  catalystSummary: string;
  ch4Bucket?: 'CORE_TOP_70' | 'MICROCAP_QUARANTINED_30';
  limitBandWidthPct?: number;
  limitMagnetRegime?: 'NORMAL' | 'UPPER_MAGNET' | 'LOWER_MAGNET' | 'LOCKED_UPPER' | 'LOCKED_LOWER';
  expectedFillProbPct?: number;
  qlibCompositeScore?: number;
}

export interface PlaybookEquityPoint {
  date: string;
  strategyEquity: number;
  benchmarkEquity: number;
  drawdownPct: number;
}

export interface PlaybookRebalanceTrade {
  id: string;
  date: string;
  symbol: string;
  action: 'ENTRY' | 'REBALANCE' | 'EXIT';
  priceNpr: number;
  netReturnPct: number | null;
  feesNpr: number;
  note: string;
}

export interface PurgedCvFoldResult {
  foldIndex: number;
  trainBars: number;
  purgedBars: number;
  embargoBars: number;
  testStartDate: string;
  testEndDate: string;
  isSharpe: number;
  oosSharpe: number;
  oosNetReturnPct: number;
  oosMaxDrawdownPct: number;
  oosTrades: number;
}

export interface CapacityImpactTier {
  tierId: '10L' | '50L' | '2CR' | '5CR';
  label: string;
  capitalNpr: number;
  estimatedImpactBps: number;
  daysToLiquidateMax: number;
  advParticipationPct: number;
  netCagrAfterImpactPct: number;
  netSharpeAfterImpact: number;
  capacityStatus: 'OPTIMAL' | 'MODERATE_IMPACT' | 'CAPACITY_CONSTRAINED';
}

export interface TotalReturnComparisonPoint {
  date: string;
  playbookNav: number;
  totalReturnIndexNav: number;
  priceOnlyIndexNav: number;
}

export interface RegimeConditionalSlice {
  regimeDimension: 'MARKET_STATE' | 'NRB_LIQUIDITY' | 'HYDROLOGY_SEASON';
  regimeLabel: string;
  sessionsCount: number;
  annualizedReturnPct: number;
  sharpeRatio: number;
  winRatePct: number;
  maxDrawdownPct: number;
}

export interface PlaybookAuditProof {
  playbookId: string;
  auditedAt: string;
  universeMode: 'SURVIVORSHIP_FREE_PIT';
  universeIncludedCount: number;
  delistedMergedIncludedCount: number;
  tradingCalendarGapAware: boolean;
  feeScheduleApplied: string;
  deflatedSharpeRatio: number;
  probabilisticSharpePct: number;
  trialsTestedCount: number;
  sampleSkewness: number;
  excessKurtosis: number;
  purgedCvMeanOosSharpe: number;
  purgedCvMeanOosReturnPct: number;
  walkForwardEfficiencyPct: number;
  totalReturnBenchmarkReturnPct: number;
  priceOnlyBenchmarkReturnPct: number;
  alphaVsTotalReturnPct: number;
  alphaVsPriceOnlyPct: number;
  auditVerdict: 'VERIFIED_EDGE' | 'SELECTIVE_CAUTION' | 'OVERFIT_RISK';
  auditSummary: string;
  purgedFolds: PurgedCvFoldResult[];
  capacityTiers: CapacityImpactTier[];
  totalReturnComparison: TotalReturnComparisonPoint[];
  regimeAttribution: RegimeConditionalSlice[];
  // China-template execution & ML audit additions
  limitBandWidthPct?: number;
  limitHaircutDragPct?: number;
  missedOrPartialLimitFills?: number;
  t2LockupDragPct?: number;
  t1LockupDragPct?: number;
  ch4QuarantinedCount?: number;
  qlibRollingRankIc?: number;
  ddgdaDriftActive?: boolean;
  factorCrowdingIndex?: number;
  factorCrowdingRegime?: 'PRE_CROWDING' | 'ELEVATED_CROWDING' | 'CROWDED_HOMOGENIZED';
}

export interface DataLakeHealthSummary {
  initializedAt: string;
  sqlitePath: string;
  totalSecuritiesMaster: number;
  delistedMergedCount: number;
  corporateActionsCount: number;
  calendarSessionsIndexed: number;
  pitFundamentalsCount: number;
  floorsheetHygieneDays: number;
  orderBookSnapshotsCount: number;
  macroExogenousPointsCount: number;
  politicalEventCount: number;
  totalReturnIndexBars: number;
  activeConnectors: string[];
}

export interface PythonQlibWorkerStatus {
  workerActive: boolean;
  engineMode: string;
  rollingRankIc: number;
  ddgdaActive: boolean;
  crowdingIndex: number;
  crowdingRegime: 'PRE_CROWDING' | 'ELEVATED_CROWDING' | 'CROWDED_HOMOGENIZED';
  coreUniverseCount: number;
  quarantinedMicrocapCount: number;
  topFeatureImportances: Array<{ feature: string; importancePct: number }>;
}

export interface InstitutionalPlaybookPayload {
  id: string;
  title: string;
  categoryLabel: string;
  playbookArchetype?: PlaybookArchetype;
  benchmarkName?: string;
  targetTrackingErrorPct?: number;
  realizedTrackingErrorPct?: number;
  informationRatio?: number;
  activeReturnPct?: number;
  cashOverlayPct?: number;
  ch4QuarantinedCount?: number;
  signalCadenceLabel?: string;
  executionGateLabel?: string;
  thesis: string;
  regimeFitStatus: InstitutionalPlaybookStatus;
  regimeFitReason: string;
  horizonLabel: string;
  capacityLabel: string;
  riskBudgetLabel: string;
  metrics: {
    netCagrPct: number;
    netReturn1yPct: number;
    benchmarkReturn1yPct: number;
    sharpeRatio: number;
    sortinoRatio: number;
    calmarRatio: number;
    maxDrawdownPct: number;
    winRatePct: number;
    profitFactor: number;
    annualTurnoverPct: number;
    costDragPct: number;
  };
  allocations: PlaybookAllocationRow[];
  equityCurve: PlaybookEquityPoint[];
  recentTrades: PlaybookRebalanceTrade[];
  auditProof?: PlaybookAuditProof;
}

export interface InstitutionalStrategyDeskPayload {
  computedAt: string;
  asOfDate: string;
  marketRegimeLabel: string;
  playbooks: InstitutionalPlaybookPayload[];
  dataLakeHealth?: DataLakeHealthSummary;
  pythonMlStatus?: PythonQlibWorkerStatus;
  dualKillSwitchPosture?: {
    crashTriggerActive: boolean;
    meltUpTriggerActive: boolean;
    recommendedCashOverlayPct: number;
    statusLabel: string;
    rationale: string;
  };
}



