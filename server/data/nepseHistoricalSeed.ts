export interface SeedSecurityMasterEntry {
  symbol: string;
  companyName: string;
  sector: string;
  status: 'ACTIVE' | 'MERGED' | 'DELISTED';
  listedDate: string;
  delistedDate: string | null;
  successorSymbol: string | null;
  mergerSwapRatio: number | null;
  terminalReturnPct: number | null;
  note: string;
}

export interface SeedCalendarEvent {
  sessionDate: string;
  isTradingDay: boolean;
  sessionType: 'REGULAR' | 'PARTIAL' | 'HOLIDAY' | 'BANDH' | 'ELECTION';
  reason: string;
}

import {
  NEPSE_COST_SCHEDULES_DEFAULT,
  NEPSE_COST_SCHEDULES_ALT_2026_09_22,
  type NepseCostSchedule,
} from '../../src/utils/nepseCostModel.ts';

export type SeedNepseCostSchedule = NepseCostSchedule;

export interface SeedMacroPoint {
  seriesKey: string;
  regionOrSector: string;
  effectiveDate: string;
  knownAt: string;
  valueNum: number;
  unit: string;
  source: string;
}

export interface SeedPoliticalAndPolicyEvent {
  eventId: string;
  eventDate: string;
  knownAt: string;
  category:
    | 'BANDH_STRIKE'
    | 'ELECTION'
    | 'GOVERNMENT_CHANGE'
    | 'NRB_POLICY'
    | 'SEBON_CGT_TAX'
    | 'BILATERAL_INDIA_CHINA'
    | 'GLOBAL_FED_OIL_GOLD'
    | 'DISASTER_HEALTH'
    | 'IPO_LIQUIDITY';
  title: string;
  impactScore: number; // -100 to +100
  affectedSectors: string[];
  source: string;
}

export interface SeedMutualFundMeta {
  symbol: string;
  name: string;
  schemeManager: string;
  baselineNavNpr: number;
}

export interface SeedIpoLiquidityWindow {
  symbol: string;
  companyName: string;
  issueType: 'IPO' | 'FPO' | 'RIGHTS';
  openDate: string;
  closeDate: string;
  allotmentDate: string;
  refundReleaseDate: string;
  issueSizeCrores: number;
  oversubscriptionMultiple: number;
  estimatedFreezeCrores: number;
}

/**
 * Item 1: Survivorship-Free Historical Delistings, Acquisitions & Mergers on NEPSE
 */
export const SEED_HISTORICAL_SECURITIES: SeedSecurityMasterEntry[] = [
  {
    symbol: 'BOKL',
    companyName: 'Bank of Kathmandu Limited',
    sector: 'Commercial Banks',
    status: 'MERGED',
    listedDate: '1997-07-14',
    delistedDate: '2023-01-09',
    successorSymbol: 'GBIME',
    mergerSwapRatio: 1.0,
    terminalReturnPct: 14.2,
    note: 'Merged 1:1 with Global IME Bank Limited (GBIME) in Jan 2023.'
  },
  {
    symbol: 'MEGA',
    companyName: 'Mega Bank Nepal Limited',
    sector: 'Commercial Banks',
    status: 'MERGED',
    listedDate: '2013-07-01',
    delistedDate: '2023-01-11',
    successorSymbol: 'NIMB',
    mergerSwapRatio: 0.9,
    terminalReturnPct: 8.6,
    note: 'Merged with Nepal Investment Bank (NIB) to form Nepal Investment Mega Bank (NIMB).'
  },
  {
    symbol: 'NCCB',
    companyName: 'Nepal Credit & Commerce Bank Limited',
    sector: 'Commercial Banks',
    status: 'MERGED',
    listedDate: '2004-06-15',
    delistedDate: '2023-01-01',
    successorSymbol: 'KBL',
    mergerSwapRatio: 1.0,
    terminalReturnPct: 11.4,
    note: 'Merged 1:1 into Kumari Bank Limited (KBL).'
  },
  {
    symbol: 'SRBL',
    companyName: 'Sunrise Bank Limited',
    sector: 'Commercial Banks',
    status: 'MERGED',
    listedDate: '2009-05-11',
    delistedDate: '2023-07-14',
    successorSymbol: 'LSL',
    mergerSwapRatio: 1.0,
    terminalReturnPct: 5.8,
    note: 'Merged 1:1 with Laxmi Bank (LBL) to form Laxmi Sunrise Bank (LSL).'
  },
  {
    symbol: 'CCBL',
    companyName: 'Century Commercial Bank Limited',
    sector: 'Commercial Banks',
    status: 'MERGED',
    listedDate: '2014-03-19',
    delistedDate: '2023-01-10',
    successorSymbol: 'PRVU',
    mergerSwapRatio: 1.0,
    terminalReturnPct: 4.5,
    note: 'Acquired 1:1 by Prabhu Bank Limited (PRVU).'
  },
  {
    symbol: 'NBB',
    companyName: 'Nepal Bangladesh Bank Limited',
    sector: 'Commercial Banks',
    status: 'MERGED',
    listedDate: '1995-12-20',
    delistedDate: '2022-07-11',
    successorSymbol: 'NABIL',
    mergerSwapRatio: 0.43,
    terminalReturnPct: -6.2,
    note: 'Acquired by Nabil Bank Limited (NABIL) at 100:43 swap ratio.'
  },
  {
    symbol: 'CBL',
    companyName: 'Civil Bank Limited',
    sector: 'Commercial Banks',
    status: 'MERGED',
    listedDate: '2013-02-04',
    delistedDate: '2023-02-24',
    successorSymbol: 'HBL',
    mergerSwapRatio: 0.8028,
    terminalReturnPct: -2.4,
    note: 'Acquired by Himalayan Bank Limited (HBL) at 100:80.28 swap ratio.'
  },
  {
    symbol: 'SLICL',
    companyName: 'Surya Life Insurance Company Limited',
    sector: 'Life Insurance',
    status: 'MERGED',
    listedDate: '2010-08-22',
    delistedDate: '2022-12-22',
    successorSymbol: 'SJLIC',
    mergerSwapRatio: 1.0,
    terminalReturnPct: 9.1,
    note: 'Merged with Jyoti Life (JLI) to form Suryajyoti Life Insurance (SJLIC).'
  },
  {
    symbol: 'ULICL',
    companyName: 'Union Life Insurance Company Limited',
    sector: 'Life Insurance',
    status: 'MERGED',
    listedDate: '2021-08-08',
    delistedDate: '2023-07-10',
    successorSymbol: 'HLI',
    mergerSwapRatio: 1.0,
    terminalReturnPct: -11.5,
    note: 'Merged into Himalayan Life Insurance (HLI).'
  },
  {
    symbol: 'PIC',
    companyName: 'Premier Insurance Company Limited',
    sector: 'Non-Life Insurance',
    status: 'MERGED',
    listedDate: '1996-04-10',
    delistedDate: '2023-03-01',
    successorSymbol: 'SICL',
    mergerSwapRatio: 0.794,
    terminalReturnPct: 6.4,
    note: 'Merged with Siddhartha Insurance to form Siddhartha Premier Insurance (SPIL).'
  },
  {
    symbol: 'PICL',
    companyName: 'Prudential Insurance Company Limited',
    sector: 'Non-Life Insurance',
    status: 'MERGED',
    listedDate: '2006-05-14',
    delistedDate: '2023-05-05',
    successorSymbol: 'IGI',
    mergerSwapRatio: 1.0,
    terminalReturnPct: 3.8,
    note: 'Merged with IME General Insurance to form IGI Prudential Insurance (IGI).'
  },
  {
    symbol: 'RMDC',
    companyName: 'RMDC Laghubitta Bittiya Sanstha Limited',
    sector: 'Microfinance',
    status: 'MERGED',
    listedDate: '2014-01-15',
    delistedDate: '2023-07-07',
    successorSymbol: 'SKBBL',
    mergerSwapRatio: 0.87,
    terminalReturnPct: 7.3,
    note: 'Merged with Sana Kisan Bikas Laghubitta (SKBBL).'
  },
  {
    symbol: 'HFL',
    companyName: 'Himalayan Finance Limited',
    sector: 'Finance',
    status: 'DELISTED',
    listedDate: '2008-03-11',
    delistedDate: '2020-02-14',
    successorSymbol: null,
    mergerSwapRatio: null,
    terminalReturnPct: -88.0,
    note: 'NRB distressed resolution & delisting; retained to prevent survivorship inflation in Finance backtests.'
  },
  {
    symbol: 'CFL',
    companyName: 'Crystal Finance Limited',
    sector: 'Finance',
    status: 'DELISTED',
    listedDate: '2009-09-02',
    delistedDate: '2019-11-18',
    successorSymbol: null,
    mergerSwapRatio: null,
    terminalReturnPct: -92.0,
    note: 'Distressed finance delisting retained in survivorship-free master.'
  },
  {
    symbol: 'KLBSL',
    companyName: 'Kisan Laghubitta Bittiya Sanstha',
    sector: 'Microfinance',
    status: 'MERGED',
    listedDate: '2016-05-01',
    delistedDate: '2024-07-15',
    successorSymbol: 'MATRI',
    mergerSwapRatio: 1.0,
    terminalReturnPct: 2.1,
    note: 'Merged into Matribhumi Laghubitta Bittiya Sanstha.'
  }
];

/**
 * Item 3: Major Nepal Trading Calendar Closures (Dashain, Tihar, Elections, Bandhs, Circuit Halts)
 * Note: Regular NEPSE trading days run Sunday–Thursday (Fri & Sat closed).
 */
export const SEED_CALENDAR_OVERRIDES: SeedCalendarEvent[] = [
  // Historical Earthquakes, Lockdowns & Elections
  { sessionDate: '2015-04-26', isTradingDay: false, sessionType: 'HOLIDAY', reason: 'Gorkha Earthquake Exchange Closure' },
  { sessionDate: '2015-05-12', isTradingDay: false, sessionType: 'HOLIDAY', reason: 'Dolakha Aftershock Market Suspension' },
  { sessionDate: '2017-05-14', isTradingDay: false, sessionType: 'ELECTION', reason: 'Local Level Election Holiday' },
  { sessionDate: '2017-11-26', isTradingDay: false, sessionType: 'ELECTION', reason: 'Federal Parliament Election Phase 1' },
  { sessionDate: '2017-12-07', isTradingDay: false, sessionType: 'ELECTION', reason: 'Federal Parliament Election Phase 2' },
  { sessionDate: '2020-03-24', isTradingDay: false, sessionType: 'BANDH', reason: 'COVID-19 Nationwide Lockdown Suspension Start' },
  { sessionDate: '2022-05-13', isTradingDay: false, sessionType: 'ELECTION', reason: 'Nepal Local Election Holiday' },
  { sessionDate: '2022-11-20', isTradingDay: false, sessionType: 'ELECTION', reason: 'House of Representatives & Provincial Election' },
  // Recent Multi-Week Dashain / Tihar & National Holidays (2024–2026)
  { sessionDate: '2024-10-10', isTradingDay: false, sessionType: 'HOLIDAY', reason: 'Fulpati / Dashain Closure' },
  { sessionDate: '2024-10-13', isTradingDay: false, sessionType: 'HOLIDAY', reason: 'Dashain Tika Break' },
  { sessionDate: '2024-10-14', isTradingDay: false, sessionType: 'HOLIDAY', reason: 'Dashain Ekadashi Break' },
  { sessionDate: '2024-10-31', isTradingDay: false, sessionType: 'HOLIDAY', reason: 'Laxmi Puja / Tihar Break' },
  { sessionDate: '2024-11-03', isTradingDay: false, sessionType: 'HOLIDAY', reason: 'Bhai Tika Break' },
  { sessionDate: '2025-02-26', isTradingDay: false, sessionType: 'HOLIDAY', reason: 'Maha Shivaratri' },
  { sessionDate: '2025-03-13', isTradingDay: false, sessionType: 'HOLIDAY', reason: 'Fagu Purnima (Holi)' },
  { sessionDate: '2025-05-29', isTradingDay: false, sessionType: 'HOLIDAY', reason: 'Republic Day' },
  { sessionDate: '2025-09-19', isTradingDay: false, sessionType: 'HOLIDAY', reason: 'Constitution Day' },
  { sessionDate: '2025-09-29', isTradingDay: false, sessionType: 'HOLIDAY', reason: 'Dashain Fulpati Break' },
  { sessionDate: '2025-09-30', isTradingDay: false, sessionType: 'HOLIDAY', reason: 'Maha Ashtami' },
  { sessionDate: '2025-10-01', isTradingDay: false, sessionType: 'HOLIDAY', reason: 'Maha Navami' },
  { sessionDate: '2025-10-02', isTradingDay: false, sessionType: 'HOLIDAY', reason: 'Vijaya Dashami' },
  { sessionDate: '2025-10-20', isTradingDay: false, sessionType: 'HOLIDAY', reason: 'Laxmi Puja / Tihar' },
  { sessionDate: '2025-10-21', isTradingDay: false, sessionType: 'HOLIDAY', reason: 'Govardhan Puja' },
  { sessionDate: '2025-10-22', isTradingDay: false, sessionType: 'HOLIDAY', reason: 'Bhai Tika' },
  { sessionDate: '2026-02-15', isTradingDay: false, sessionType: 'HOLIDAY', reason: 'Maha Shivaratri' },
  { sessionDate: '2026-03-03', isTradingDay: false, sessionType: 'HOLIDAY', reason: 'Fagu Purnima (Holi)' },
  { sessionDate: '2026-04-14', isTradingDay: false, sessionType: 'HOLIDAY', reason: 'Nepali New Year 2083' },
  { sessionDate: '2026-05-29', isTradingDay: false, sessionType: 'HOLIDAY', reason: 'Republic Day' },
  { sessionDate: '2026-09-19', isTradingDay: false, sessionType: 'HOLIDAY', reason: 'Constitution Day' },
  { sessionDate: '2026-10-18', isTradingDay: false, sessionType: 'HOLIDAY', reason: 'Dashain Fulpati Break' },
  { sessionDate: '2026-10-19', isTradingDay: false, sessionType: 'HOLIDAY', reason: 'Maha Ashtami' },
  { sessionDate: '2026-10-20', isTradingDay: false, sessionType: 'HOLIDAY', reason: 'Maha Navami' },
  { sessionDate: '2026-10-21', isTradingDay: false, sessionType: 'HOLIDAY', reason: 'Vijaya Dashami' },
  { sessionDate: '2026-11-08', isTradingDay: false, sessionType: 'HOLIDAY', reason: 'Laxmi Puja / Tihar' },
  { sessionDate: '2026-11-09', isTradingDay: false, sessionType: 'HOLIDAY', reason: 'Govardhan Puja' },
  { sessionDate: '2026-11-10', isTradingDay: false, sessionType: 'HOLIDAY', reason: 'Bhai Tika' }
];

/**
 * Item 50: Exact Date-Aware NEPSE Brokerage, SEBON, DP & CGT Schedules
 * Re-exported from canonical src/utils/nepseCostModel.ts (Docs cost_tax_model.md).
 */
export const SEED_COST_SCHEDULES: SeedNepseCostSchedule[] = NEPSE_COST_SCHEDULES_DEFAULT;
export const SEED_COST_SCHEDULES_ALT_2026_09_22: SeedNepseCostSchedule[] = NEPSE_COST_SCHEDULES_ALT_2026_09_22;

/**
 * Items 9, 11, 16, 17, 18-24, 32, 45-49:
 * Seeded Baseline Macro, CDSC, NRB Liquidity, NEA & Real-Economy Covariates
 */
export const SEED_MACRO_AND_REAL_ECONOMY_SERIES: SeedMacroPoint[] = [
  // NRB Monetary & Banking Liquidity (Items 18-23)
  { seriesKey: 'NRB_POLICY_RATE_PCT', regionOrSector: 'MACRO', effectiveDate: '2026-10-15', knownAt: '2026-10-18', valueNum: 5.0, unit: '%', source: 'NRB Monetary Policy' },
  { seriesKey: 'NRB_CRR_PCT', regionOrSector: 'MACRO', effectiveDate: '2026-10-15', knownAt: '2026-10-18', valueNum: 4.0, unit: '%', source: 'NRB Directive' },
  { seriesKey: 'NRB_BANK_RATE_PCT', regionOrSector: 'MACRO', effectiveDate: '2026-10-15', knownAt: '2026-10-18', valueNum: 6.5, unit: '%', source: 'NRB Directive' },
  { seriesKey: 'NRB_CALL_MONEY_RATE_PCT', regionOrSector: 'MACRO', effectiveDate: '2026-11-15', knownAt: '2026-11-16', valueNum: 3.12, unit: '%', source: 'NRB Daily Liquidity' },
  { seriesKey: 'NRB_OMO_NET_LIQUIDITY_CR', regionOrSector: 'MACRO', effectiveDate: '2026-11-15', knownAt: '2026-11-16', valueNum: 4850, unit: 'NPR Cr', source: 'NRB OMO Desk' },
  { seriesKey: 'NRB_CD_RATIO_PCT', regionOrSector: 'Commercial Banks', effectiveDate: '2026-11-15', knownAt: '2026-11-16', valueNum: 78.9, unit: '%', source: 'NRB Daily Banking' },
  { seriesKey: 'NRB_DEPOSIT_GROWTH_YOY_PCT', regionOrSector: 'Commercial Banks', effectiveDate: '2026-10-17', knownAt: '2026-11-10', valueNum: 12.8, unit: '%', source: 'NRB Monthly Macro' },
  { seriesKey: 'NRB_CREDIT_GROWTH_YOY_PCT', regionOrSector: 'Commercial Banks', effectiveDate: '2026-10-17', knownAt: '2026-11-10', valueNum: 7.4, unit: '%', source: 'NRB Monthly Macro' },
  { seriesKey: 'NRB_REMITTANCE_GROWTH_YOY_PCT', regionOrSector: 'MACRO', effectiveDate: '2026-10-17', knownAt: '2026-11-10', valueNum: 14.6, unit: '%', source: 'NRB Current Macro' },
  { seriesKey: 'DOFE_FOREIGN_APPROVALS_MONTHLY', regionOrSector: 'MACRO', effectiveDate: '2026-10-17', knownAt: '2026-11-05', valueNum: 68400, unit: 'Approvals', source: 'DoFE Monthly Bulletin' },
  { seriesKey: 'CBS_CPI_INFLATION_YOY_PCT', regionOrSector: 'MACRO', effectiveDate: '2026-10-17', knownAt: '2026-11-10', valueNum: 4.35, unit: '%', source: 'NRB/CBS Price Index' },
  { seriesKey: 'NRB_AVG_DEPOSIT_RATE_PCT', regionOrSector: 'Commercial Banks', effectiveDate: '2026-10-17', knownAt: '2026-11-10', valueNum: 5.55, unit: '%', source: 'NRB Weighted Avg' },
  { seriesKey: 'REAL_DEPOSIT_RATE_PCT', regionOrSector: 'MACRO', effectiveDate: '2026-10-17', knownAt: '2026-11-10', valueNum: 1.2, unit: '%', source: 'Derived (Deposit - CPI)' },
  { seriesKey: 'NRB_USD_NPR_RATE', regionOrSector: 'MACRO', effectiveDate: '2026-11-20', knownAt: '2026-11-20', valueNum: 135.4, unit: 'NPR', source: 'NRB FX Reference' },
  { seriesKey: 'NRB_FX_RESERVE_MONTHS_COVER', regionOrSector: 'MACRO', effectiveDate: '2026-10-17', knownAt: '2026-11-10', valueNum: 13.8, unit: 'Months', source: 'NRB BOP Report' },
  { seriesKey: 'NRB_M2_BROAD_MONEY_GROWTH_PCT', regionOrSector: 'MACRO', effectiveDate: '2026-10-17', knownAt: '2026-11-10', valueNum: 11.9, unit: '%', source: 'NRB Monetary Survey' },
  { seriesKey: 'MOF_CAPEX_DISBURSEMENT_PCT', regionOrSector: 'Hydropower', effectiveDate: '2026-11-15', knownAt: '2026-11-16', valueNum: 18.4, unit: '% YTD', source: 'FCGO / MoF' },
  // Microstructure & CDSC Aggregates (Items 9, 11, 16, 17)
  { seriesKey: 'CDSC_TOTAL_DEMAT_LAKHS', regionOrSector: 'MARKET', effectiveDate: '2026-11-15', knownAt: '2026-11-16', valueNum: 64.8, unit: 'Lakh Accounts', source: 'CDSC Nepal' },
  { seriesKey: 'CDSC_MONTHLY_NEW_DEMAT', regionOrSector: 'MARKET', effectiveDate: '2026-10-30', knownAt: '2026-11-02', valueNum: 54200, unit: 'New Accounts', source: 'CDSC Monthly' },
  { seriesKey: 'NRB_MARGIN_LENDING_CR', regionOrSector: 'Commercial Banks', effectiveDate: '2026-10-17', knownAt: '2026-11-10', valueNum: 9640, unit: 'NPR Cr', source: 'NRB Share Pledged Loan' },
  { seriesKey: 'CDSC_BAGMATI_INVESTOR_SHARE_PCT', regionOrSector: 'MARKET', effectiveDate: '2026-10-17', knownAt: '2026-11-01', valueNum: 46.2, unit: '%', source: 'CDSC Demographics' },
  // NEA Power Generation & Real Economy (Items 32, 45-49)
  { seriesKey: 'NEA_DRY_SEASON_IMPORT_MW', regionOrSector: 'Hydropower', effectiveDate: '2026-11-15', knownAt: '2026-11-16', valueNum: 185, unit: 'MW', source: 'NEA Load Dispatch' },
  { seriesKey: 'NEA_INSTALLED_CAPACITY_MW', regionOrSector: 'Hydropower', effectiveDate: '2026-11-15', knownAt: '2026-11-16', valueNum: 3420, unit: 'MW', source: 'NEA Grid Profile' },
  { seriesKey: 'NTB_MONTHLY_TOURIST_ARRIVALS', regionOrSector: 'Hotels And Tourism', effectiveDate: '2026-10-31', knownAt: '2026-11-04', valueNum: 124500, unit: 'Visitors', source: 'Nepal Tourism Board' },
  { seriesKey: 'NOC_DIESEL_AVIATION_INDEX', regionOrSector: 'Hotels And Tourism', effectiveDate: '2026-10-31', knownAt: '2026-11-05', valueNum: 108.4, unit: 'Index', source: 'Nepal Oil Corp Sales' },
  { seriesKey: 'CUSTOMS_CLINKER_STEEL_EV_IMPORT_INDEX', regionOrSector: 'Manufacturing And Processing', effectiveDate: '2026-10-17', knownAt: '2026-11-08', valueNum: 104.2, unit: 'Index', source: 'Dept of Customs' },
  { seriesKey: 'CEMENT_DOMESTIC_DISPATCH_YOY_PCT', regionOrSector: 'Manufacturing And Processing', effectiveDate: '2026-10-31', knownAt: '2026-11-10', valueNum: 6.5, unit: '% YoY', source: 'Cement Producers Proxy' },
  { seriesKey: 'NRB_HOUSING_REAL_ESTATE_LOAN_YOY_PCT', regionOrSector: 'Development Banks', effectiveDate: '2026-10-17', knownAt: '2026-11-10', valueNum: 5.8, unit: '% YoY', source: 'NRB Credit Breakdown' },
  // Telegram / Forum Baseline Attention Index (Item 43)
  { seriesKey: 'NEPSE_FORUM_SENTIMENT_MENTIONS', regionOrSector: 'MARKET', effectiveDate: '2026-11-20', knownAt: '2026-11-20', valueNum: 1420, unit: 'Daily Mentions', source: 'Community & Forum Baseline' }
];

/**
 * Item 12: Major NEPSE IPO / Rights Liquidity Freeze & Refund Windows
 */
export const SEED_IPO_LIQUIDITY_WINDOWS: SeedIpoLiquidityWindow[] = [
  {
    symbol: 'SARBTM',
    companyName: 'Sarbottam Cement Limited',
    issueType: 'IPO',
    openDate: '2024-02-25',
    closeDate: '2024-02-29',
    allotmentDate: '2024-03-08',
    refundReleaseDate: '2024-03-10',
    issueSizeCrores: 100.2,
    oversubscriptionMultiple: 14.5,
    estimatedFreezeCrores: 1450
  },
  {
    symbol: 'HRL',
    companyName: 'Himalayan Reinsurance Limited',
    issueType: 'IPO',
    openDate: '2023-12-13',
    closeDate: '2023-12-17',
    allotmentDate: '2023-12-27',
    refundReleaseDate: '2023-12-29',
    issueSizeCrores: 618.0,
    oversubscriptionMultiple: 2.3,
    estimatedFreezeCrores: 1420
  },
  {
    symbol: 'RELI',
    companyName: 'Reliance Spinning Mills Limited',
    issueType: 'IPO',
    openDate: '2025-02-10',
    closeDate: '2025-02-14',
    allotmentDate: '2025-02-24',
    refundReleaseDate: '2025-02-26',
    issueSizeCrores: 95.0,
    oversubscriptionMultiple: 11.8,
    estimatedFreezeCrores: 1120
  },
  {
    symbol: 'GMLI',
    companyName: 'Guardian Micro Life Insurance',
    issueType: 'IPO',
    openDate: '2025-01-05',
    closeDate: '2025-01-09',
    allotmentDate: '2025-01-19',
    refundReleaseDate: '2025-01-21',
    issueSizeCrores: 18.4,
    oversubscriptionMultiple: 95.0,
    estimatedFreezeCrores: 1750
  }
];

/**
 * Item 13: NEPSE Mutual Fund NAV Tracking Roster
 */
export const SEED_MUTUAL_FUNDS: SeedMutualFundMeta[] = [
  { symbol: 'NIBSF2', name: 'NIBL Sahabhagita Fund / Growth', schemeManager: 'NIMB Ace Capital', baselineNavNpr: 11.45 },
  { symbol: 'NBF2', name: 'Nabil Balanced Fund 2', schemeManager: 'Nabil Investment', baselineNavNpr: 11.92 },
  { symbol: 'KEF', name: 'Kumari Equity Fund', schemeManager: 'Kumari Capital', baselineNavNpr: 11.24 },
  { symbol: 'SAEF', name: 'Sanima Equity Fund', schemeManager: 'Sanima Capital', baselineNavNpr: 12.15 },
  { symbol: 'SIGS2', name: 'Siddhartha Investment Growth Scheme 2', schemeManager: 'Siddhartha Capital', baselineNavNpr: 11.68 },
  { symbol: 'CMF2', name: 'Citizens Mutual Fund 2', schemeManager: 'Citizens Capital', baselineNavNpr: 11.30 },
  { symbol: 'LVF2', name: 'Laxmi Unnati Kosh / Value Fund 2', schemeManager: 'Laxmi Sunrise Capital', baselineNavNpr: 11.12 },
  { symbol: 'NMB50', name: 'NMB 50', schemeManager: 'NMB Capital', baselineNavNpr: 11.85 },
  { symbol: 'SBCF', name: 'Sunrise Bluechip Fund', schemeManager: 'Laxmi Sunrise Capital', baselineNavNpr: 11.05 }
];

/**
 * Items 33–39: Dated Nepal Political, Regulatory, Tax, Bilateral & Global Shock Ledger
 */
export const SEED_POLITICAL_AND_POLICY_EVENTS: SeedPoliticalAndPolicyEvent[] = [
  {
    eventId: 'nrb_4_12_cap_2021',
    eventDate: '2021-08-13',
    knownAt: '2021-08-13',
    category: 'NRB_POLICY',
    title: 'NRB 4/12 Crore Margin Lending Single-Borrower Cap Introduced',
    impactScore: -78,
    affectedSectors: ['Commercial Banks', 'Development Banks', 'Finance', 'Hydropower'],
    source: 'NRB Unified Directive FY 2078/79'
  },
  {
    eventId: 'nepse_election_2022',
    eventDate: '2022-11-20',
    knownAt: '2022-11-20',
    category: 'ELECTION',
    title: 'Nepal Federal & Provincial General Election Polling & Liquidity Cycle',
    impactScore: 18,
    affectedSectors: ['Commercial Banks', 'Hotels And Tourism', 'Manufacturing And Processing'],
    source: 'Election Commission Nepal'
  },
  {
    eventId: 'india_power_10000mw_2024',
    eventDate: '2024-01-04',
    knownAt: '2024-01-04',
    category: 'BILATERAL_INDIA_CHINA',
    title: 'Nepal–India 10,000 MW 10-Year Long-Term Power Export Agreement Signed',
    impactScore: 68,
    affectedSectors: ['Hydropower', 'Commercial Banks'],
    source: 'Ministry of Energy & MEA Bilateral Accord'
  },
  {
    eventId: 'nrb_cap_removal_2024',
    eventDate: '2024-07-26',
    knownAt: '2024-07-26',
    category: 'NRB_POLICY',
    title: 'NRB Removes Rs 20 Crore Institutional Margin Loan Ceiling & Cuts Policy Rate to 5.0%',
    impactScore: 72,
    affectedSectors: ['Commercial Banks', 'Development Banks', 'Finance', 'Hydropower', 'Microfinance'],
    source: 'NRB Monetary Policy FY 2081/82'
  },
  {
    eventId: 'budget_cgt_hike_2026_07',
    eventDate: '2026-07-17',
    knownAt: '2026-07-17',
    category: 'SEBON_CGT_TAX',
    title: 'FY 2083/84 Budget Raises Individual Share CGT (10% Short / 7.5% Long)',
    impactScore: -62,
    affectedSectors: ['Commercial Banks', 'Hydropower', 'Finance', 'Microfinance', 'Life Insurance'],
    source: 'Ministry of Finance Nepal Finance Act'
  },
  {
    eventId: 'cabinet_cgt_revival_cut_2026_09',
    eventDate: '2026-09-16',
    knownAt: '2026-09-16',
    category: 'SEBON_CGT_TAX',
    title: 'Cabinet Sec. 18(1) Capital Market Revival Cuts Individual CGT to 5% Short / 3.75% Long (default 2026-09-16; alt notice 2026-09-22)',
    impactScore: 64,
    affectedSectors: ['Commercial Banks', 'Hydropower', 'Finance', 'Life Insurance', 'Non-Life Insurance'],
    source: 'Cabinet / Ministry of Finance Gazette'
  },
  {
    eventId: 'nepal_monsoon_highway_disruption',
    eventDate: '2024-09-28',
    knownAt: '2024-09-28',
    category: 'DISASTER_HEALTH',
    title: 'Severe Bagmati–Trishuli–Koshi Monsoon Floods & Highway Closures',
    impactScore: -54,
    affectedSectors: ['Hydropower', 'Non-Life Insurance', 'Hotels And Tourism'],
    source: 'NDRRMA & Dept of Roads'
  }
];
