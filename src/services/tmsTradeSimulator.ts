import { NepseBroker } from '../data/floorsheetData';
import { computeNepseCostBreakdown, type CgtBoundaryMode } from '../utils/nepseCostModel';

export type OrderSide = 'BUY' | 'SELL';
export type OrderType = 'MARKET' | 'LIMIT';
export type CgtHorizon = 'SHORT_TERM' | 'LONG_TERM';

export interface TmsBrokerOption {
  brokerNo: number;
  name: string;
  location: string;
  tmsUrl: string;
}

export interface SimulatedTmsOrder {
  id: string;
  timestamp: string;
  symbol: string;
  side: OrderSide;
  orderType: OrderType;
  quantity: number;
  price: number;
  grossAmount: number;
  brokerCommission: number;
  sebonFee: number;
  dpCharge: number;
  estimatedCgt: number;
  totalCharges: number;
  netCashImpact: number;
  brokerNo: number;
  brokerName: string;
  tmsUrl: string;
  clientCode: string;
  status: 'FILLED' | 'QUEUED_LIMIT';
}

export interface SimulatedPosition {
  symbol: string;
  shares: number;
  avgCost: number;
  lastUpdated: string;
}

export interface TmsSimulationState {
  selectedBrokerNo: number;
  clientCode: string;
  cashCollateral: number;
  positions: Record<string, SimulatedPosition>;
  orders: SimulatedTmsOrder[];
}

export interface NepseChargeBreakdown {
  grossAmount: number;
  commissionRatePct: number;
  brokerCommission: number;
  sebonFee: number;
  sebonFeeRatePct?: number;
  dpCharge: number;
  estimatedCgt: number;
  cgtRatePct?: number;
  totalCharges: number;
  netCashImpact: number;
  scheduleLabel?: string;
}

const STORAGE_KEY = 'nepse_tms_sim_state_v1';
const DEFAULT_COLLATERAL = 1_000_000;

export const CORE_NEPSE_BROKERS: Array<{ brokerNo: number; name: string; location: string }> = [
  { brokerNo: 1, name: 'Kumari Securities Pvt. Ltd.', location: 'Dillibazar, Kathmandu' },
  { brokerNo: 3, name: 'Arun Securities Pvt. Ltd.', location: 'Putalisadak, Kathmandu' },
  { brokerNo: 4, name: 'Opal Securities Investment Pvt. Ltd.', location: 'Lazimpat, Kathmandu' },
  { brokerNo: 6, name: 'Agrawal Securities Pvt. Ltd.', location: 'Kamaladi, Kathmandu' },
  { brokerNo: 7, name: 'J.F. Securities Company Pvt. Ltd.', location: 'Putalisadak, Kathmandu' },
  { brokerNo: 8, name: 'Ashutosh Brokerage & Securities Pvt. Ltd.', location: 'Battisputali, Kathmandu' },
  { brokerNo: 10, name: 'Pragyan Securities Pvt. Ltd.', location: 'Kamaladi, Kathmandu' },
  { brokerNo: 11, name: 'Malla & Malla Stock Broking Co. Pvt. Ltd.', location: 'Hattisar, Kathmandu' },
  { brokerNo: 13, name: 'Thrive Brokerage House Pvt. Ltd.', location: 'Naxal, Kathmandu' },
  { brokerNo: 14, name: 'Nepal Stock House Pvt. Ltd.', location: 'Kalikasthan, Kathmandu' },
  { brokerNo: 16, name: 'Primo Securities Pvt. Ltd.', location: 'Putalisadak, Kathmandu' },
  { brokerNo: 17, name: 'ABC Securities Pvt. Ltd.', location: 'Indrachowk, Kathmandu' },
  { brokerNo: 18, name: 'Sagarmatha Securities Pvt. Ltd.', location: 'Dillibazar, Kathmandu' },
  { brokerNo: 19, name: 'Nepal Investment & Securities Trading Pvt. Ltd.', location: 'Purano Baneshwor, Kathmandu' },
  { brokerNo: 20, name: 'Sipla Securities Pvt. Ltd.', location: 'New Road, Kathmandu' },
  { brokerNo: 21, name: 'Midas Stock Broking Company Pvt. Ltd.', location: 'Kamaladi, Kathmandu' },
  { brokerNo: 22, name: 'Siprabi Securities Pvt. Ltd.', location: 'Pulchowk, Lalitpur' },
  { brokerNo: 25, name: 'Sweta Securities Pvt. Ltd.', location: 'Putalisadak, Kathmandu' },
  { brokerNo: 26, name: 'Asian Securities Pvt. Ltd.', location: 'Putalisadak, Kathmandu' },
  { brokerNo: 28, name: 'Shree Krishna Securities Ltd.', location: 'Dillibazar, Kathmandu' },
  { brokerNo: 29, name: 'Trishul Securities & Investment Ltd.', location: 'Putalisadak, Kathmandu' },
  { brokerNo: 32, name: 'Premier Securities Company Ltd.', location: 'Putalisadak, Kathmandu' },
  { brokerNo: 33, name: 'Dakshinkali Investment Securities Pvt. Ltd.', location: 'Kamaladi, Kathmandu' },
  { brokerNo: 34, name: 'Vision Securities Pvt. Ltd.', location: 'Anamnagar, Kathmandu' },
  { brokerNo: 35, name: 'Kohinoor Investment & Securities Pvt. Ltd.', location: 'Hattisar, Kathmandu' },
  { brokerNo: 36, name: 'Secured Securities Ltd.', location: 'Pradarshani Marg, Kathmandu' },
  { brokerNo: 37, name: 'Swarna Laxmi Securities Pvt. Ltd.', location: 'Putalisadak, Kathmandu' },
  { brokerNo: 38, name: 'Dipshikha Dhitopatra Karobar Co. Pvt. Ltd.', location: 'Anamnagar, Kathmandu' },
  { brokerNo: 39, name: 'Sumeru Securities Pvt. Ltd.', location: 'Gyaneshwor, Kathmandu' },
  { brokerNo: 40, name: 'Creative Securities Pvt. Ltd.', location: 'Kamalpokhari, Kathmandu' },
  { brokerNo: 41, name: 'Linch Stock Market Ltd.', location: 'New Baneshwor, Kathmandu' },
  { brokerNo: 42, name: 'Sani Securities Company Ltd.', location: 'Naxal, Kathmandu' },
  { brokerNo: 43, name: 'South Asian Bulls Pvt. Ltd.', location: 'Kuleshwor, Kathmandu' },
  { brokerNo: 44, name: 'Dynamic Money Managers Securities Pvt. Ltd.', location: 'Kamalpokhari, Kathmandu' },
  { brokerNo: 45, name: 'Imperial Securities Company Pvt. Ltd.', location: 'Anamnagar, Kathmandu' },
  { brokerNo: 46, name: 'Kalika Securities Pvt. Ltd.', location: 'Anamnagar, Kathmandu' },
  { brokerNo: 47, name: 'Neev Securities Pvt. Ltd.', location: 'Putalisadak, Kathmandu' },
  { brokerNo: 48, name: 'Trishakti Securities Public Ltd.', location: 'Putalisadak, Kathmandu' },
  { brokerNo: 49, name: 'Online Securities Ltd.', location: 'Putalisadak, Kathmandu' },
  { brokerNo: 50, name: 'Crystal Kanchanjungha Securities Pvt. Ltd.', location: 'New Plaza, Kathmandu' },
  { brokerNo: 51, name: 'Oxford Securities Pvt. Ltd.', location: 'Kalimati, Kathmandu' },
  { brokerNo: 52, name: 'Sundhara Securities Ltd.', location: 'Sundhara, Kathmandu' },
  { brokerNo: 53, name: 'Investment Management Nepal Pvt. Ltd.', location: 'Tripureshwor, Kathmandu' },
  { brokerNo: 54, name: 'Sewa Securities Pvt. Ltd.', location: 'Tripureshwor, Kathmandu' },
  { brokerNo: 55, name: 'Bhrikuti Stock Broking Co. Pvt. Ltd.', location: 'New Road, Kathmandu' },
  { brokerNo: 56, name: 'Sri Hari Securities Pvt. Ltd.', location: 'Kamaladi, Kathmandu' },
  { brokerNo: 57, name: 'Aryatara Investment & Securities Pvt. Ltd.', location: 'Anamnagar, Kathmandu' },
  { brokerNo: 58, name: 'Naasa Securities Co. Ltd.', location: 'Naxal, Kathmandu' },
  { brokerNo: 59, name: 'Divya Securities & Stock House Pvt. Ltd.', location: 'Putalisadak, Kathmandu' },
  { brokerNo: 60, name: 'Nagarik Stock Dealer Company Ltd.', location: 'New Baneshwor, Kathmandu' },
  { brokerNo: 62, name: 'Capital Max Securities Ltd.', location: 'Kamaladi, Kathmandu' },
  { brokerNo: 64, name: 'Sun Securities Pvt. Ltd.', location: 'Kathmandu' },
  { brokerNo: 65, name: 'Sharepro Securities Pvt. Ltd.', location: 'Kathmandu' },
  { brokerNo: 66, name: 'Miyo Securities Pvt. Ltd.', location: 'Kathmandu' },
  { brokerNo: 69, name: 'Index Securities Ltd.', location: 'Kathmandu' },
  { brokerNo: 75, name: 'NIMB Stock Markets Ltd.', location: 'Lazimpat, Kathmandu' },
  { brokerNo: 76, name: 'Machhapuchchhre Securities Ltd.', location: 'Lazimpat, Kathmandu' },
  { brokerNo: 80, name: 'Indira Securities Pvt. Ltd.', location: 'Kathmandu' },
  { brokerNo: 85, name: 'Sanima Securities Ltd.', location: 'Naxal, Kathmandu' },
  { brokerNo: 90, name: 'Sajilo Broker Ltd.', location: 'Kathmandu' }
];

export function formatTmsUrl(brokerNo: number): string {
  const padded = brokerNo < 10 ? `0${brokerNo}` : String(brokerNo);
  return `https://tms${padded}.nepsetms.com.np/login`;
}

export function buildMergedTmsBrokers(
  liveBrokers?: Record<number, NepseBroker>
): TmsBrokerOption[] {
  const map = new Map<number, TmsBrokerOption>();
  for (const b of CORE_NEPSE_BROKERS) {
    map.set(b.brokerNo, {
      brokerNo: b.brokerNo,
      name: b.name,
      location: b.location,
      tmsUrl: formatTmsUrl(b.brokerNo)
    });
  }
  if (liveBrokers) {
    for (const val of Object.values(liveBrokers)) {
      if (val.brokerNo > 0) {
        const existing = map.get(val.brokerNo);
        map.set(val.brokerNo, {
          brokerNo: val.brokerNo,
          name:
            val.name && !val.name.startsWith('Broker #')
              ? val.name
              : existing?.name || `NEPSE Member Broker #${val.brokerNo}`,
          location: val.location || existing?.location || 'Nepal',
          tmsUrl: formatTmsUrl(val.brokerNo)
        });
      }
    }
  }
  return Array.from(map.values()).sort((a, b) => a.brokerNo - b.brokerNo);
}

/**
 * Effective-dated NEPSE equity transaction fee & CGT schedule.
 * Delegates to canonical src/utils/nepseCostModel.ts (Docs cost_tax_model.md).
 */
export function computeNepseOrderCharges(params: {
  quantity: number;
  price: number;
  side: OrderSide;
  avgCost?: number;
  cgtHorizon?: CgtHorizon;
  tradeDate?: string;
  boundaryMode?: CgtBoundaryMode;
}): NepseChargeBreakdown {
  const grossAmount = Math.max(0, params.quantity * params.price);
  const holdingDays = params.cgtHorizon === 'LONG_TERM' ? 400 : 30;
  const grossProfit =
    params.side === 'SELL' && params.avgCost && params.avgCost > 0
      ? Math.max(0, grossAmount - params.avgCost * params.quantity)
      : 0;

  const breakdown = computeNepseCostBreakdown({
    grossAmountNpr: grossAmount,
    applyFees: grossAmount > 0,
    side: params.side,
    tradeDate: params.tradeDate,
    holdingDays,
    grossProfitNpr: grossProfit,
    investorType: 'INDIVIDUAL',
    boundaryMode: params.boundaryMode
  });

  if (grossAmount <= 0) {
    return {
      grossAmount: 0,
      commissionRatePct: breakdown.brokerRatePct,
      brokerCommission: 0,
      sebonFee: 0,
      sebonFeeRatePct: breakdown.sebonFeeRatePct,
      dpCharge: 0,
      estimatedCgt: 0,
      cgtRatePct: breakdown.cgtRatePct,
      totalCharges: 0,
      netCashImpact: 0,
      scheduleLabel: breakdown.scheduleLabel
    };
  }

  const totalCharges =
    Math.round((breakdown.commissionAndFeesNpr + breakdown.cgtNpr) * 100) / 100;
  const netCashImpact =
    params.side === 'BUY'
      ? Math.round((grossAmount + totalCharges) * 100) / 100
      : Math.round((grossAmount - totalCharges) * 100) / 100;

  return {
    grossAmount: Math.round(grossAmount * 100) / 100,
    commissionRatePct: breakdown.brokerRatePct,
    brokerCommission: breakdown.brokerCommissionNpr,
    sebonFee: breakdown.sebonFeeNpr,
    sebonFeeRatePct: breakdown.sebonFeeRatePct,
    dpCharge: breakdown.dpFeeNpr,
    estimatedCgt: breakdown.cgtNpr,
    cgtRatePct: breakdown.cgtRatePct,
    totalCharges,
    netCashImpact,
    scheduleLabel: breakdown.scheduleLabel
  };
}

export function loadTmsSimulationState(): TmsSimulationState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        selectedBrokerNo:
          typeof parsed.selectedBrokerNo === 'number' && parsed.selectedBrokerNo > 0
            ? parsed.selectedBrokerNo
            : 49,
        clientCode: typeof parsed.clientCode === 'string' ? parsed.clientCode : '',
        cashCollateral:
          typeof parsed.cashCollateral === 'number' && Number.isFinite(parsed.cashCollateral)
            ? parsed.cashCollateral
            : DEFAULT_COLLATERAL,
        positions: parsed.positions && typeof parsed.positions === 'object' ? parsed.positions : {},
        orders: Array.isArray(parsed.orders) ? parsed.orders : []
      };
    }
  } catch {
    // ignore storage parse failure
  }
  return {
    selectedBrokerNo: 49,
    clientCode: '',
    cashCollateral: DEFAULT_COLLATERAL,
    positions: {},
    orders: []
  };
}

export function saveTmsSimulationState(state: TmsSimulationState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore quota errors
  }
}

export function executeSimulatedTmsOrder(
  state: TmsSimulationState,
  params: {
    symbol: string;
    side: OrderSide;
    orderType: OrderType;
    quantity: number;
    price: number;
    brokerNo: number;
    brokerName: string;
    clientCode: string;
    cgtHorizon: CgtHorizon;
  }
): { nextState: TmsSimulationState; order: SimulatedTmsOrder; error?: string } {
  const sym = params.symbol.trim().toUpperCase();
  const qty = Math.floor(params.quantity);
  const px = Math.round(params.price * 10) / 10;

  if (!sym || qty <= 0 || px <= 0) {
    return {
      nextState: state,
      order: null as unknown as SimulatedTmsOrder,
      error: 'Enter a valid positive share quantity and order rate.'
    };
  }

  const existingPos = state.positions[sym];
  const charges = computeNepseOrderCharges({
    quantity: qty,
    price: px,
    side: params.side,
    avgCost: existingPos?.avgCost,
    cgtHorizon: params.cgtHorizon
  });

  if (params.side === 'BUY' && charges.netCashImpact > state.cashCollateral) {
    return {
      nextState: state,
      order: null as unknown as SimulatedTmsOrder,
      error: `Insufficient TMS paper collateral (Need रू ${charges.netCashImpact.toLocaleString()}, Available रू ${state.cashCollateral.toLocaleString()}). Top up collateral below.`
    };
  }

  if (params.side === 'SELL') {
    const heldShares = existingPos?.shares || 0;
    if (qty > heldShares) {
      return {
        nextState: state,
        order: null as unknown as SimulatedTmsOrder,
        error: `Cannot sell ${qty} shares of ${sym}: simulated demat holds ${heldShares} shares. Buy first or adjust sell quantity.`
      };
    }
  }

  const nowIso = new Date().toISOString();
  const order: SimulatedTmsOrder = {
    id: `TMS-${Date.now().toString(36).toUpperCase()}`,
    timestamp: nowIso,
    symbol: sym,
    side: params.side,
    orderType: params.orderType,
    quantity: qty,
    price: px,
    grossAmount: charges.grossAmount,
    brokerCommission: charges.brokerCommission,
    sebonFee: charges.sebonFee,
    dpCharge: charges.dpCharge,
    estimatedCgt: charges.estimatedCgt,
    totalCharges: charges.totalCharges,
    netCashImpact: charges.netCashImpact,
    brokerNo: params.brokerNo,
    brokerName: params.brokerName,
    tmsUrl: formatTmsUrl(params.brokerNo),
    clientCode: params.clientCode.trim() || 'UNSET',
    status: 'FILLED'
  };

  const nextPositions = { ...state.positions };
  let nextCollateral = state.cashCollateral;

  if (params.side === 'BUY') {
    nextCollateral = Math.round((state.cashCollateral - charges.netCashImpact) * 100) / 100;
    const prevShares = existingPos?.shares || 0;
    const prevCostTotal = prevShares * (existingPos?.avgCost || 0);
    const newShares = prevShares + qty;
    const newAvgCost = (prevCostTotal + charges.grossAmount + charges.brokerCommission + charges.sebonFee + charges.dpCharge) / newShares;
    nextPositions[sym] = {
      symbol: sym,
      shares: newShares,
      avgCost: Math.round(newAvgCost * 100) / 100,
      lastUpdated: nowIso
    };
  } else {
    nextCollateral = Math.round((state.cashCollateral + charges.netCashImpact) * 100) / 100;
    const remaining = (existingPos?.shares || 0) - qty;
    if (remaining <= 0) {
      delete nextPositions[sym];
    } else {
      nextPositions[sym] = {
        symbol: sym,
        shares: remaining,
        avgCost: existingPos?.avgCost || px,
        lastUpdated: nowIso
      };
    }
  }

  const nextState: TmsSimulationState = {
    selectedBrokerNo: params.brokerNo,
    clientCode: params.clientCode,
    cashCollateral: nextCollateral,
    positions: nextPositions,
    orders: [order, ...state.orders].slice(0, 60)
  };
  saveTmsSimulationState(nextState);
  return { nextState, order };
}
