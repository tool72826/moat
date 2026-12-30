/**
 * EFFECTIVE-DATED NEPSE COST & CGT MODEL
 * ------------------------------------------------------------------
 * Canonical source of truth for NEPSE brokerage slabs, SEBON regulatory fee,
 * CDSC DP fee, and Capital Gains Tax (CGT) regimes across dates.
 *
 * Aligns with Docs/cost_tax_model.md and RULING 18 (AS-0002):
 *  - Default CGT revival boundary: 2026-09-16 (hiked 10%/7.5% window 2026-07-17..2026-09-15;
 *    revival 5%/3.75% from 2026-09-16 onward).
 *  - Alternate CGT revival boundary: 2026-09-22 (hiked window 2026-07-17..2026-09-21;
 *    revival from 2026-09-22 onward). Backtests spanning CGT boundaries evaluate both.
 *  - Brokerage 0.36/0.33/0.31/0.27/0.24% effective since 2024-05-14;
 *    0.40/0.37/0.34/0.30/0.27% from 2021-01-04 to 2024-05-13;
 *    0.60/0.55/0.50/0.45/0.40% from 2016-07-16 to 2021-01-03.
 *  - SEBON fee: 0.015% (0.00015), CDSC DP fee: Rs 25 (sell side only, Docs B.3), min brokerage Rs 10.
 *  - Dividend withholding tax: 5% (SECONDARY — confirm against Finance Act 2083 schedule).
 *  - Short-delivery close-out penalty: 20% (SECONDARY — Docs A.8; cost_tax_model.md §1.3 notes A62 rule 21(2)).
 *  - 2016-07-16..2021-01-03 broker tiers: UNKNOWN pending lock verification.
 *
 * Pure TypeScript, zero Node/browser I/O — safe for client and server.
 */

export type CgtBoundaryMode = 'default_2026_09_16' | 'alt_2026_09_22';
export type InvestorType = 'INDIVIDUAL' | 'INSTITUTIONAL';

export interface NepseBrokerTier {
  maxAmountNpr: number | null;
  rate: number;
}

export interface NepseCostSchedule {
  effectiveFrom: string;
  effectiveTo: string | null;
  label: string;
  sebonFeeRate: number;
  dpFeeNpr: number;
  minCommissionNpr: number;
  brokerTiers: NepseBrokerTier[];
  brokerTiersVerificationStatus: 'VERIFIED_SECONDARY' | 'UNKNOWN';
  brokerTiersNote?: string;
  cgtIndividualShortPct: number;
  cgtIndividualLongPct: number;
  cgtInstitutionalPct: number;
  dividendTaxPct: number;
  dividendTaxEvidenceTier: 'SECONDARY';
  closeOutPenaltyPct: number;
  closeOutPenaltyEvidenceTier: 'SECONDARY';
}

// UNKNOWN — 2016-07-16..2021-01-03 broker tiers are NOT present in Docs/cost_tax_model.md; pending lock verification.
export const BROKER_TIERS_PRE_2021_VERIFICATION_STATUS = 'UNKNOWN' as const;
export const BROKER_TIERS_PRE_2021: NepseBrokerTier[] = [
  { maxAmountNpr: 50_000, rate: 0.006 },
  { maxAmountNpr: 500_000, rate: 0.0055 },
  { maxAmountNpr: 2_000_000, rate: 0.005 },
  { maxAmountNpr: 10_000_000, rate: 0.0045 },
  { maxAmountNpr: null, rate: 0.004 },
];

export const BROKER_TIERS_2021_TO_2024: NepseBrokerTier[] = [
  { maxAmountNpr: 50_000, rate: 0.004 },
  { maxAmountNpr: 500_000, rate: 0.0037 },
  { maxAmountNpr: 2_000_000, rate: 0.0034 },
  { maxAmountNpr: 10_000_000, rate: 0.003 },
  { maxAmountNpr: null, rate: 0.0027 },
];

export const BROKER_TIERS_SINCE_2024_05_14: NepseBrokerTier[] = [
  { maxAmountNpr: 50_000, rate: 0.0036 },
  { maxAmountNpr: 500_000, rate: 0.0033 },
  { maxAmountNpr: 2_000_000, rate: 0.0031 },
  { maxAmountNpr: 10_000_000, rate: 0.0027 },
  { maxAmountNpr: null, rate: 0.0024 },
];

const SHARED_HISTORICAL_PREFIX: NepseCostSchedule[] = [
  {
    effectiveFrom: '2016-07-16',
    effectiveTo: '2021-01-03',
    label: 'Pre-2021 SEBON Fee & CGT Schedule (2016 broker tiers UNKNOWN pending lock verification + 7.5%/5% CGT)',
    sebonFeeRate: 0.00015,
    dpFeeNpr: 25,
    minCommissionNpr: 10,
    brokerTiers: BROKER_TIERS_PRE_2021,
    brokerTiersVerificationStatus: BROKER_TIERS_PRE_2021_VERIFICATION_STATUS,
    brokerTiersNote: 'UNKNOWN — 2016 broker tier rates (0.60/0.55/0.50/0.45/0.40%) pending lock verification.',
    cgtIndividualShortPct: 7.5,
    cgtIndividualLongPct: 5.0,
    cgtInstitutionalPct: 10.0,
    dividendTaxPct: 5.0,
    dividendTaxEvidenceTier: 'SECONDARY',
    closeOutPenaltyPct: 20.0,
    closeOutPenaltyEvidenceTier: 'SECONDARY',
  },
  {
    effectiveFrom: '2021-01-04',
    effectiveTo: '2024-05-13',
    label: '2021-2024 SEBON Tiered Brokerage (0.27%-0.40%) + 7.5%/5% CGT',
    sebonFeeRate: 0.00015,
    dpFeeNpr: 25,
    minCommissionNpr: 10,
    brokerTiers: BROKER_TIERS_2021_TO_2024,
    brokerTiersVerificationStatus: 'VERIFIED_SECONDARY',
    cgtIndividualShortPct: 7.5,
    cgtIndividualLongPct: 5.0,
    cgtInstitutionalPct: 10.0,
    dividendTaxPct: 5.0,
    dividendTaxEvidenceTier: 'SECONDARY',
    closeOutPenaltyPct: 20.0,
    closeOutPenaltyEvidenceTier: 'SECONDARY',
  },
  {
    effectiveFrom: '2024-05-14',
    effectiveTo: '2026-07-16',
    label: '2024-05-14 SEBON Reduced Brokerage (0.24%-0.36%) + 7.5%/5% CGT',
    sebonFeeRate: 0.00015,
    dpFeeNpr: 25,
    minCommissionNpr: 10,
    brokerTiers: BROKER_TIERS_SINCE_2024_05_14,
    brokerTiersVerificationStatus: 'VERIFIED_SECONDARY',
    cgtIndividualShortPct: 7.5,
    cgtIndividualLongPct: 5.0,
    cgtInstitutionalPct: 10.0,
    dividendTaxPct: 5.0,
    dividendTaxEvidenceTier: 'SECONDARY',
    closeOutPenaltyPct: 20.0,
    closeOutPenaltyEvidenceTier: 'SECONDARY',
  },
];

export const NEPSE_COST_SCHEDULES_DEFAULT: NepseCostSchedule[] = [
  ...SHARED_HISTORICAL_PREFIX,
  {
    effectiveFrom: '2026-07-17',
    effectiveTo: '2026-09-15',
    label: 'FY 2083/84 Budget CGT Hike Window (10% Short / 7.5% Long, default boundary)',
    sebonFeeRate: 0.00015,
    dpFeeNpr: 25,
    minCommissionNpr: 10,
    brokerTiers: BROKER_TIERS_SINCE_2024_05_14,
    brokerTiersVerificationStatus: 'VERIFIED_SECONDARY',
    cgtIndividualShortPct: 10.0,
    cgtIndividualLongPct: 7.5,
    cgtInstitutionalPct: 10.0,
    dividendTaxPct: 5.0,
    dividendTaxEvidenceTier: 'SECONDARY',
    closeOutPenaltyPct: 20.0,
    closeOutPenaltyEvidenceTier: 'SECONDARY',
  },
  {
    effectiveFrom: '2026-09-16',
    effectiveTo: null,
    label: 'Active Sec. 18(1) Revival CGT Schedule (5% Short / 3.75% Long, default >= 2026-09-16)',
    sebonFeeRate: 0.00015,
    dpFeeNpr: 25,
    minCommissionNpr: 10,
    brokerTiers: BROKER_TIERS_SINCE_2024_05_14,
    brokerTiersVerificationStatus: 'VERIFIED_SECONDARY',
    cgtIndividualShortPct: 5.0,
    cgtIndividualLongPct: 3.75,
    cgtInstitutionalPct: 10.0,
    dividendTaxPct: 5.0,
    dividendTaxEvidenceTier: 'SECONDARY',
    closeOutPenaltyPct: 20.0,
    closeOutPenaltyEvidenceTier: 'SECONDARY',
  },
];

export const NEPSE_COST_SCHEDULES_ALT_2026_09_22: NepseCostSchedule[] = [
  ...SHARED_HISTORICAL_PREFIX,
  {
    effectiveFrom: '2026-07-17',
    effectiveTo: '2026-09-21',
    label: 'FY 2083/84 Budget CGT Hike Window (10% Short / 7.5% Long, alt boundary)',
    sebonFeeRate: 0.00015,
    dpFeeNpr: 25,
    minCommissionNpr: 10,
    brokerTiers: BROKER_TIERS_SINCE_2024_05_14,
    brokerTiersVerificationStatus: 'VERIFIED_SECONDARY',
    cgtIndividualShortPct: 10.0,
    cgtIndividualLongPct: 7.5,
    cgtInstitutionalPct: 10.0,
    dividendTaxPct: 5.0,
    dividendTaxEvidenceTier: 'SECONDARY',
    closeOutPenaltyPct: 20.0,
    closeOutPenaltyEvidenceTier: 'SECONDARY',
  },
  {
    effectiveFrom: '2026-09-22',
    effectiveTo: null,
    label: 'Active Sec. 18(1) Revival CGT Schedule (5% Short / 3.75% Long, alt >= 2026-09-22)',
    sebonFeeRate: 0.00015,
    dpFeeNpr: 25,
    minCommissionNpr: 10,
    brokerTiers: BROKER_TIERS_SINCE_2024_05_14,
    brokerTiersVerificationStatus: 'VERIFIED_SECONDARY',
    cgtIndividualShortPct: 5.0,
    cgtIndividualLongPct: 3.75,
    cgtInstitutionalPct: 10.0,
    dividendTaxPct: 5.0,
    dividendTaxEvidenceTier: 'SECONDARY',
    closeOutPenaltyPct: 20.0,
    closeOutPenaltyEvidenceTier: 'SECONDARY',
  },
];

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function getNepseCostSchedules(
  boundaryMode: CgtBoundaryMode = 'default_2026_09_16'
): NepseCostSchedule[] {
  return boundaryMode === 'alt_2026_09_22'
    ? NEPSE_COST_SCHEDULES_ALT_2026_09_22
    : NEPSE_COST_SCHEDULES_DEFAULT;
}

export function resolveNepseCostSchedule(
  tradeDate?: string,
  boundaryMode: CgtBoundaryMode = 'default_2026_09_16'
): NepseCostSchedule {
  const schedules = getNepseCostSchedules(boundaryMode);
  const iso = (tradeDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  if (iso < schedules[0].effectiveFrom) {
    return schedules[0];
  }
  for (const sched of schedules) {
    if (iso >= sched.effectiveFrom && (!sched.effectiveTo || iso <= sched.effectiveTo)) {
      return sched;
    }
  }
  return schedules[schedules.length - 1];
}

export function resolveBrokerageRate(grossAmountNpr: number, schedule: NepseCostSchedule): number {
  for (const tier of schedule.brokerTiers) {
    if (tier.maxAmountNpr === null || grossAmountNpr <= tier.maxAmountNpr) {
      return tier.rate;
    }
  }
  return schedule.brokerTiers[schedule.brokerTiers.length - 1].rate;
}

export function resolveCgtRatePct(
  schedule: NepseCostSchedule,
  holdingDays: number,
  investorType: InvestorType = 'INDIVIDUAL'
): number {
  if (investorType === 'INSTITUTIONAL') return schedule.cgtInstitutionalPct;
  // Docs research/verified_facts.md B.1 verbatim:
  // "Holding period is counted **in days from the settlement of the buy**; **exactly 365 days is still the short (higher) rate**. [B04]"
  return holdingDays > 365 ? schedule.cgtIndividualLongPct : schedule.cgtIndividualShortPct;
}

export interface NepseCostBreakdownResult {
  scheduleLabel: string;
  brokerRate: number;
  brokerRatePct: number;
  brokerCommissionNpr: number;
  sebonFeeRate: number;
  sebonFeeRatePct: number;
  sebonFeeNpr: number;
  dpFeeNpr: number;
  commissionAndFeesNpr: number;
  cgtRatePct: number;
  cgtNpr: number;
}

export function computeNepseCostBreakdown(params: {
  grossAmountNpr: number;
  applyFees?: boolean;
  side: 'BUY' | 'SELL';
  tradeDate?: string;
  holdingDays?: number;
  grossProfitNpr?: number;
  investorType?: InvestorType;
  boundaryMode?: CgtBoundaryMode;
}): NepseCostBreakdownResult {
  const {
    grossAmountNpr,
    applyFees = true,
    side,
    tradeDate,
    holdingDays = 0,
    grossProfitNpr = 0,
    investorType = 'INDIVIDUAL',
    boundaryMode = 'default_2026_09_16',
  } = params;

  const sched = resolveNepseCostSchedule(tradeDate, boundaryMode);
  const cgtRatePct = resolveCgtRatePct(sched, holdingDays, investorType);
  const baseRate = resolveBrokerageRate(Math.max(0, grossAmountNpr), sched);

  if (!applyFees || grossAmountNpr <= 0) {
    return {
      scheduleLabel: sched.label,
      brokerRate: baseRate,
      brokerRatePct: round2(baseRate * 10000) / 100,
      brokerCommissionNpr: 0,
      sebonFeeRate: sched.sebonFeeRate,
      sebonFeeRatePct: Math.round(sched.sebonFeeRate * 100000) / 1000,
      sebonFeeNpr: 0,
      dpFeeNpr: 0,
      commissionAndFeesNpr: 0,
      cgtRatePct,
      cgtNpr: 0,
    };
  }

  const brokerCommissionNpr = round2(Math.max(sched.minCommissionNpr, grossAmountNpr * baseRate));
  const sebonFeeNpr = round2(grossAmountNpr * sched.sebonFeeRate);
  // Docs research/verified_facts.md B.3 verbatim:
  // "**DP transaction charge: Rs 25 per scrip per transfer day** (sell side; collected by the depository participant). [B04, B05, B07]"
  const dpFeeNpr = side === 'SELL' ? sched.dpFeeNpr : 0;
  const commissionAndFeesNpr = round2(brokerCommissionNpr + sebonFeeNpr + dpFeeNpr);

  let cgtNpr = 0;
  if (side === 'SELL' && grossProfitNpr > 0) {
    const netTaxableGain = Math.max(0, grossProfitNpr - commissionAndFeesNpr);
    cgtNpr = round2(netTaxableGain * (cgtRatePct / 100));
  }

  return {
    scheduleLabel: sched.label,
    brokerRate: baseRate,
    brokerRatePct: round2(baseRate * 10000) / 100,
    brokerCommissionNpr,
    sebonFeeRate: sched.sebonFeeRate,
    sebonFeeRatePct: Math.round(sched.sebonFeeRate * 100000) / 1000,
    sebonFeeNpr,
    dpFeeNpr,
    commissionAndFeesNpr,
    cgtRatePct,
    cgtNpr,
  };
}

export interface CgtBoundaryCrossingInfo {
  crossesAnyBoundary: boolean;
  crosses20260717: boolean;
  crosses20260916: boolean;
  crosses20260922: boolean;
  spansAmbiguityWindow: boolean;
}

export function inspectCgtBoundaryCrossings(
  startDate: string,
  endDate: string
): CgtBoundaryCrossingInfo {
  const s = startDate.slice(0, 10);
  const e = endDate.slice(0, 10);
  const crosses20260717 = s <= '2026-07-17' && e >= '2026-07-17';
  const crosses20260916 = s <= '2026-09-16' && e >= '2026-09-16';
  const crosses20260922 = s <= '2026-09-22' && e >= '2026-09-22';
  // Ambiguity exists whenever trades could land in [2026-09-16, 2026-09-21]
  const spansAmbiguityWindow = s <= '2026-09-21' && e >= '2026-09-16';
  return {
    crossesAnyBoundary: crosses20260717 || crosses20260916 || crosses20260922 || spansAmbiguityWindow,
    crosses20260717,
    crosses20260916,
    crosses20260922,
    spansAmbiguityWindow,
  };
}
