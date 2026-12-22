import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  AlertTriangle,
  XCircle,
  ShieldCheck,
  Save,
  Cloud
} from 'lucide-react';
import type { NepseStock } from '../../data/nepseData';
import type {
  PreTradeComplianceResult,
  RiskMandatePolicy
} from '../../types/intelligenceCore';
import { formatNprCompact } from '../../services/intelligenceCoreService';

interface Props {
  stocks: NepseStock[];
  mandate: RiskMandatePolicy;
  onUpdateMandate: (next: RiskMandatePolicy) => void;
  onSaveMandateCloud?: () => void;
  isCloudSignedIn: boolean;
  isSavingMandateCloud: boolean;
  orderSymbol: string;
  onChangeOrderSymbol: (sym: string) => void;
  orderSide: 'BUY' | 'SELL';
  onChangeOrderSide: (side: 'BUY' | 'SELL') => void;
  orderQuantity: number;
  onChangeOrderQuantity: (qty: number) => void;
  orderLimitPrice: string;
  onChangeOrderLimitPrice: (val: string) => void;
  cgtHorizon: 'SHORT_TERM' | 'LONG_TERM';
  onChangeCgtHorizon: (h: 'SHORT_TERM' | 'LONG_TERM') => void;
  settlementCycle?: 'T+2' | 'T+1';
  onChangeSettlementCycle?: (cycle: 'T+2' | 'T+1') => void;
  humanTmsConfirmed?: boolean;
  onChangeHumanTmsConfirmed?: (confirmed: boolean) => void;
  result: PreTradeComplianceResult | null;
  isLoading: boolean;
  error: string | null;
  onRunCheck: (opts?: { settlementCycle: 'T+2' | 'T+1'; humanTmsConfirmed: boolean }) => void;
}

export const PreTradeCompliancePanel: React.FC<Props> = ({
  stocks,
  mandate,
  onUpdateMandate,
  onSaveMandateCloud,
  isCloudSignedIn,
  isSavingMandateCloud,
  orderSymbol,
  onChangeOrderSymbol,
  orderSide,
  onChangeOrderSide,
  orderQuantity,
  onChangeOrderQuantity,
  orderLimitPrice,
  onChangeOrderLimitPrice,
  cgtHorizon,
  onChangeCgtHorizon,
  settlementCycle: controlledSettlementCycle,
  onChangeSettlementCycle,
  humanTmsConfirmed: controlledHumanTmsConfirmed,
  onChangeHumanTmsConfirmed,
  result,
  isLoading,
  error,
  onRunCheck
}) => {
  const [symbolQuery, setSymbolQuery] = useState('');
  const [localSettlementCycle, setLocalSettlementCycle] = useState<'T+2' | 'T+1'>('T+2');
  const [localHumanTmsConfirmed, setLocalHumanTmsConfirmed] = useState(true);

  const settlementCycle = controlledSettlementCycle ?? localSettlementCycle;
  const setSettlementCycle = (next: 'T+2' | 'T+1') => {
    setLocalSettlementCycle(next);
    onChangeSettlementCycle?.(next);
  };

  const humanTmsConfirmed = controlledHumanTmsConfirmed ?? localHumanTmsConfirmed;
  const setHumanTmsConfirmed = (next: boolean) => {
    setLocalHumanTmsConfirmed(next);
    onChangeHumanTmsConfirmed?.(next);
  };

  const selectableStocks = useMemo(() => {
    const q = symbolQuery.trim().toLowerCase();
    const list = q
      ? stocks.filter(
          (s) =>
            s.symbol.toLowerCase().includes(q) || s.name.toLowerCase().includes(q)
        )
      : stocks;
    return list.slice(0, 80);
  }, [stocks, symbolQuery]);

  const activeStock = useMemo(
    () => stocks.find((s) => s.symbol === orderSymbol) || null,
    [stocks, orderSymbol]
  );

  const statusTone = (status: 'PASS' | 'WARNING' | 'BREACH') => {
    if (status === 'BREACH') {
      return {
        border: 'border-rose-500/50 bg-rose-500/10',
        text: 'text-rose-400',
        Icon: XCircle
      };
    }
    if (status === 'WARNING') {
      return {
        border: 'border-amber-500/50 bg-amber-500/10',
        text: 'text-amber-300',
        Icon: AlertTriangle
      };
    }
    return {
      border: 'border-emerald-500/50 bg-emerald-500/10',
      text: 'text-emerald-400',
      Icon: CheckCircle2
    };
  };

  return (
    <div className="space-y-4">
      {/* Editable Institutional Mandate Policy */}
      <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-stone-800">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-sky-400" />
            <h2 className="text-sm font-semibold text-white">
              Portfolio Safety Guardrails &amp; Limits
            </h2>
          </div>
          {isCloudSignedIn && onSaveMandateCloud && (
            <button
              type="button"
              onClick={onSaveMandateCloud}
              disabled={isSavingMandateCloud}
              className="px-2.5 py-1 rounded bg-stone-800 hover:bg-stone-700 border border-stone-700 text-xs font-mono text-sky-300 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Cloud className="w-3.5 h-3.5" />
              <span>{isSavingMandateCloud ? 'Saving...' : 'Sync Policy to Cloud'}</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xs">
          <div>
            <label className="block text-[11px] font-mono text-stone-400 mb-1">
              Max Single Issuer (%)
            </label>
            <input
              type="number"
              min={5}
              max={100}
              step={1}
              value={mandate.maxSingleStockPct}
              onChange={(e) =>
                onUpdateMandate({ ...mandate, maxSingleStockPct: Number(e.target.value) || 25 })
              }
              className="w-full bg-stone-950 border border-stone-800 rounded px-2.5 py-1.5 font-mono text-white outline-none focus:border-sky-500"
            />
          </div>

          <div>
            <label className="block text-[11px] font-mono text-stone-400 mb-1">
              Max Sector Cap (%)
            </label>
            <input
              type="number"
              min={10}
              max={100}
              step={1}
              value={mandate.maxSectorPct}
              onChange={(e) =>
                onUpdateMandate({ ...mandate, maxSectorPct: Number(e.target.value) || 45 })
              }
              className="w-full bg-stone-950 border border-stone-800 rounded px-2.5 py-1.5 font-mono text-white outline-none focus:border-sky-500"
            />
          </div>

          <div>
            <label className="block text-[11px] font-mono text-stone-400 mb-1">
              Max Order Exit (Days ADTV)
            </label>
            <input
              type="number"
              min={0.5}
              max={30}
              step={0.5}
              value={mandate.minLiquidityAdtvMultiple}
              onChange={(e) =>
                onUpdateMandate({
                  ...mandate,
                  minLiquidityAdtvMultiple: Number(e.target.value) || 5
                })
              }
              className="w-full bg-stone-950 border border-stone-800 rounded px-2.5 py-1.5 font-mono text-white outline-none focus:border-sky-500"
            />
          </div>

          <div>
            <label className="block text-[11px] font-mono text-stone-400 mb-1">
              Max Daily 95% VaR (%)
            </label>
            <input
              type="number"
              min={0.5}
              max={15}
              step={0.25}
              value={mandate.maxPortfolioVaR95Pct}
              onChange={(e) =>
                onUpdateMandate({
                  ...mandate,
                  maxPortfolioVaR95Pct: Number(e.target.value) || 3.5
                })
              }
              className="w-full bg-stone-950 border border-stone-800 rounded px-2.5 py-1.5 font-mono text-white outline-none focus:border-sky-500"
            />
          </div>

          <div>
            <label className="block text-[11px] font-mono text-stone-400 mb-1">
              Circuit-Lock Alert (%)
            </label>
            <input
              type="number"
              min={5}
              max={95}
              step={5}
              value={mandate.circuitLockAlertThreshold}
              onChange={(e) =>
                onUpdateMandate({
                  ...mandate,
                  circuitLockAlertThreshold: Number(e.target.value) || 20
                })
              }
              className="w-full bg-stone-950 border border-stone-800 rounded px-2.5 py-1.5 font-mono text-white outline-none focus:border-sky-500"
            />
          </div>
        </div>
      </div>

      {/* What-If Order Stager */}
      <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-stone-800">
          <div>
            <h3 className="text-sm font-semibold text-white">
              Check a Buy or Sell Order Before Placing It
            </h3>
            <p className="text-xs text-stone-400">
              Checks concentration, portfolio risk change, exit liquidity, and exact NEPSE broker, SEBON, DP &amp; CGT fees
            </p>
          </div>
          {activeStock && (
            <div className="text-xs font-mono text-stone-300 tabular-nums">
              {activeStock.symbol} LTP: रू {activeStock.ltp.toFixed(1)} · {activeStock.sector}
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-6 gap-3 text-xs items-end">
          <div className="md:col-span-2 space-y-1">
            <label className="block text-[11px] font-mono text-stone-400">
              Security (Search &amp; Select)
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              <input
                type="text"
                value={symbolQuery}
                onChange={(e) => setSymbolQuery(e.target.value)}
                placeholder="Filter ticker..."
                className="bg-stone-950 border border-stone-800 rounded px-2.5 py-1.5 font-mono text-white placeholder-stone-500 outline-none focus:border-sky-500"
              />
              <select
                value={orderSymbol}
                onChange={(e) => onChangeOrderSymbol(e.target.value)}
                className="bg-stone-950 border border-stone-800 rounded px-2.5 py-1.5 font-mono text-white outline-none focus:border-sky-500"
              >
                {selectableStocks.map((s) => (
                  <option key={s.symbol} value={s.symbol}>
                    {s.symbol} ({s.ltp.toFixed(0)})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-mono text-stone-400 mb-1">Side</label>
            <div className="grid grid-cols-2 gap-1 bg-stone-950 border border-stone-800 rounded p-0.5">
              {(['BUY', 'SELL'] as const).map((side) => (
                <button
                  key={side}
                  type="button"
                  onClick={() => onChangeOrderSide(side)}
                  className={`py-1 rounded font-mono text-xs font-semibold cursor-pointer ${
                    orderSide === side
                      ? side === 'BUY'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-rose-500/20 text-rose-300'
                      : 'text-stone-400 hover:text-stone-200'
                  }`}
                >
                  {side}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-mono text-stone-400 mb-1">Shares (Kitta)</label>
            <input
              type="number"
              min={10}
              step={10}
              value={orderQuantity}
              onChange={(e) => onChangeOrderQuantity(Math.max(10, Math.round(Number(e.target.value) || 10)))}
              className="w-full bg-stone-950 border border-stone-800 rounded px-2.5 py-1.5 font-mono text-white outline-none focus:border-sky-500"
            />
          </div>

          <div>
            <label className="block text-[11px] font-mono text-stone-400 mb-1">
              Price (Optional) · CGT
            </label>
            <div className="grid grid-cols-2 gap-1">
              <input
                type="number"
                min={1}
                step={0.5}
                placeholder="LTP"
                value={orderLimitPrice}
                onChange={(e) => onChangeOrderLimitPrice(e.target.value)}
                className="bg-stone-950 border border-stone-800 rounded px-2 py-1.5 font-mono text-white placeholder-stone-500 outline-none focus:border-sky-500"
              />
              <select
                value={cgtHorizon}
                onChange={(e) =>
                  onChangeCgtHorizon(e.target.value === 'LONG_TERM' ? 'LONG_TERM' : 'SHORT_TERM')
                }
                className="bg-stone-950 border border-stone-800 rounded px-1.5 py-1.5 font-mono text-white outline-none"
              >
                <option value="SHORT_TERM">7.5%</option>
                <option value="LONG_TERM">5.0%</option>
              </select>
            </div>
          </div>

          <div>
            <button
              type="button"
              onClick={() => onRunCheck({ settlementCycle, humanTmsConfirmed })}
              disabled={isLoading || !orderSymbol}
              className="w-full py-2 px-3 rounded-md bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-black font-mono font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{isLoading ? 'Checking...' : 'Evaluate Order'}</span>
            </button>
          </div>
        </div>

        {/* Settlement Mode & SEBON Aug 2026 Human TMS Confirmation Gate */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2.5 border-t border-stone-800/80 text-xs">
          <div className="flex items-center gap-2 font-mono">
            <span className="text-[11px] text-stone-400">Settlement Rule:</span>
            <div className="flex items-center gap-1 p-0.5 bg-stone-950 border border-stone-800 rounded text-[11px]">
              {(['T+2', 'T+1'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setSettlementCycle(mode)}
                  className={`px-2 py-0.5 rounded transition-colors cursor-pointer ${
                    settlementCycle === mode
                      ? 'bg-sky-500 text-black font-semibold'
                      : 'text-stone-400 hover:text-stone-200'
                  }`}
                >
                  {mode === 'T+2' ? 'T+2 Current' : 'T+1 Proposed'}
                </button>
              ))}
            </div>
          </div>

          <label className="flex items-center gap-2 font-mono text-[11px] text-stone-200 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={humanTmsConfirmed}
              onChange={(e) => setHumanTmsConfirmed(e.target.checked)}
              className="accent-sky-400 w-3.5 h-3.5 rounded cursor-pointer"
            />
            <span>Human TMS Order Review Confirmed (SEBON Aug 2026 Directive)</span>
          </label>
        </div>
      </div>

      {error && (
        <div className="bg-stone-900/70 border border-rose-500/40 rounded-lg p-4 text-xs font-mono text-rose-400">
          {error}
        </div>
      )}

      {/* Compliance Evaluation Result */}
      {result && (
        <div className="space-y-4">
          {(() => {
            const tone = statusTone(result.overallStatus);
            const StatusIcon = tone.Icon;
            return (
              <div className={`border rounded-lg p-4 flex flex-wrap items-center justify-between gap-3 ${tone.border}`}>
                <div className="flex items-center gap-3">
                  <StatusIcon className={`w-5 h-5 shrink-0 ${tone.text}`} />
                  <div>
                    <div className={`text-sm font-mono font-bold ${tone.text}`}>
                      PRE-TRADE COMPLIANCE: {result.overallStatus}
                    </div>
                    <div className="text-xs text-stone-300 font-mono tabular-nums">
                      {result.side} {result.quantity.toLocaleString()} {result.symbol} @ रू {result.executionPriceNpr.toFixed(1)} · Gross {formatNprCompact(result.grossAmountNpr)} · Exit impact {result.orderDaysOfAdtv.toFixed(2)} days ADTV
                    </div>
                    {(result.limitBandWidthPct !== undefined || result.sebonComplianceGate) && (
                      <div className="text-[11px] font-mono text-stone-400 tabular-nums mt-0.5">
                        Limit Band ±{result.limitBandWidthPct ?? 10}% ({result.limitMagnetRegime?.replace(/_/g, ' ') || 'NORMAL'} · {result.expectedFillProbPct ?? 100}% Est. Fill) ·{' '}
                        {result.settlementCycleMode || settlementCycle} ·{' '}
                        <span className={result.sebonComplianceGate === 'HUMAN_CONFIRMED_COMPLIANT' ? 'text-emerald-400' : 'text-amber-300'}>
                          {result.sebonComplianceGate === 'HUMAN_CONFIRMED_COMPLIANT'
                            ? 'SEBON Aug 2026 TMS Gate Passed'
                            : 'Manual TMS Review Required'}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
                <div className="text-right font-mono text-xs tabular-nums">
                  <div className="text-stone-300">
                    VaR95 Delta:{' '}
                    <span className={result.var95DeltaNpr > 0 ? 'text-rose-400 font-semibold' : 'text-emerald-400 font-semibold'}>
                      {result.var95DeltaNpr >= 0 ? '+' : ''}
                      {formatNprCompact(result.var95DeltaNpr)}
                    </span>
                  </div>
                  <div className="text-[11px] text-stone-400">
                    Before {formatNprCompact(result.beforeVar95Npr)} → After {formatNprCompact(result.afterVar95Npr)}
                  </div>
                </div>
              </div>
            );
          })()}

          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
            {/* Mandate Rules Matrix */}
            <div className="xl:col-span-2 bg-stone-900/70 border border-stone-800 rounded-lg overflow-hidden">
              <div className="px-4 py-3 border-b border-stone-800">
                <h3 className="text-sm font-semibold text-white">Mandate Rule Evaluation Matrix</h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-stone-800 text-[11px] font-mono text-stone-400 bg-stone-950/60">
                      <th className="py-2 px-4 font-medium">Rule</th>
                      <th className="py-2 px-3 font-medium text-right">Current</th>
                      <th className="py-2 px-3 font-medium text-right">Post-Trade</th>
                      <th className="py-2 px-3 font-medium text-right">Mandate Limit</th>
                      <th className="py-2 px-4 font-medium text-right">Verdict</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-800/70 text-xs">
                    {result.rules.map((r) => {
                      const tone = statusTone(r.status);
                      return (
                        <tr key={r.ruleId} className="hover:bg-stone-800/35">
                          <td className="py-2.5 px-4">
                            <div className="font-semibold text-stone-100">{r.ruleName}</div>
                            <div className="text-[11px] text-stone-400">{r.explanation}</div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-stone-300">
                            {r.currentValueLabel}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-white">
                            {r.projectedValueLabel}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-stone-400">
                            {r.limitLabel}
                          </td>
                          <td className={`py-2.5 px-4 text-right font-mono font-bold ${tone.text}`}>
                            {r.status}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* NEPSE Regulatory Fee & Settlement Card */}
            <div className="bg-stone-900/70 border border-stone-800 rounded-lg p-4 space-y-3">
              <div className="pb-2 border-b border-stone-800">
                <h3 className="text-sm font-semibold text-white">NEPSE Settlement &amp; Fee Breakdown</h3>
                <p className="text-[11px] text-stone-400 font-mono">
                  SEBON tiered commission · 0.015% regulatory fee · NPR 25 DP · CGT
                </p>
              </div>
              <div className="space-y-2 text-xs font-mono tabular-nums">
                <div className="flex justify-between text-stone-300">
                  <span>Gross Trade Value</span>
                  <span>रू {result.grossAmountNpr.toLocaleString('en-NP', { minimumFractionDigits: 2 })}</span>
                </div>
                <div className="flex justify-between text-stone-300">
                  <span>Broker Commission</span>
                  <span>रू {result.brokerCommissionNpr.toFixed(2)}</span>
                </div>
                <div className="flex justify-between text-stone-300">
                  <span>SEBON Fee (0.015%)</span>
                  <span>रू {result.sebonFeeNpr.toFixed(2)}</span>
                </div>
                <div className="flex justify-between text-stone-300">
                  <span>CDSC DP Charge</span>
                  <span>रू {result.dpChargeNpr.toFixed(2)}</span>
                </div>
                <div className="flex justify-between text-stone-300">
                  <span>Estimated CGT</span>
                  <span>रू {result.estimatedCgtNpr.toFixed(2)}</span>
                </div>
                <div className="pt-2 border-t border-stone-800 flex justify-between font-semibold text-amber-300">
                  <span>Total Regulatory &amp; Broker Charges</span>
                  <span>रू {result.totalChargesNpr.toFixed(2)}</span>
                </div>
                <div className="flex justify-between font-semibold text-white">
                  <span>Net Cash Settlement Impact</span>
                  <span>
                    {result.side === 'BUY' ? '-' : '+'}रू{' '}
                    {result.netCashImpactNpr.toLocaleString('en-NP', { minimumFractionDigits: 2 })}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
