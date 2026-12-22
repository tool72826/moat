import React, { useState } from 'react';
import { Zap, X, ArrowUpRight, ArrowDownRight, GitBranch } from 'lucide-react';
import {
  StockSmartMoneyProfile,
  SymbolFloorsheetFlowMetric
} from '../../services/institutionalSmartMoney';
import { useDeepDive } from '../../context/DeepDiveContext';

interface Props {
  symbol: string;
  smartMoneyProfile: StockSmartMoneyProfile;
  flowMetric?: SymbolFloorsheetFlowMetric | null;
  onOpenBrokerFlow?: (symbol?: string) => void;
}

export const SmartMoneyAlertBanner: React.FC<Props> = ({
  symbol,
  smartMoneyProfile,
  flowMetric,
  onOpenBrokerFlow
}) => {
  const [dismissedSymbol, setDismissedSymbol] = useState<string | null>(null);
  const { openSmartMoneyDeepDive } = useDeepDive();

  const isTriggered = Boolean(
    flowMetric?.isSmartMoneyAlert ||
      smartMoneyProfile.blockTrades.length >= 2 ||
      Math.abs(smartMoneyProfile.smartMoneyRatio) >= 0.25
  );

  if (!isTriggered) return null;

  const isDismissed = dismissedSymbol === symbol;
  const direction = flowMetric?.direction || (smartMoneyProfile.smartMoneyRatio >= 0 ? 'ACCUMULATION' : 'DISTRIBUTION');
  const isBull = direction !== 'DISTRIBUTION';

  if (isDismissed) {
    return (
      <div className="rounded-lg px-3 py-1.5 bg-stone-900/60 border border-stone-800 flex items-center justify-between text-[11px] font-mono">
        <span className="text-stone-400">
          Smart Money concentration active in <strong className="text-stone-200">{symbol}</strong>
        </span>
        <button
          type="button"
          onClick={() => setDismissedSymbol(null)}
          className="text-amber-300 hover:text-amber-200 underline cursor-pointer whitespace-nowrap shrink-0"
        >
          Show Alert
        </button>
      </div>
    );
  }

  const headline = flowMetric?.alertHeadline || (isBull ? 'Smart Money Accumulation Alert' : 'Institutional Distribution Alert');
  const reason =
    flowMetric?.alertReason ||
    `SMR ${smartMoneyProfile.smartMoneyRatio >= 0 ? '+' : ''}${smartMoneyProfile.smartMoneyRatio.toFixed(2)} across ${smartMoneyProfile.blockTrades.length} tracked block executions.`;
  const netLakhs = ((flowMetric?.top5NetAmount ?? smartMoneyProfile.institutionalNetTurnover) / 100000);

  return (
    <div
      role="status"
      aria-live="polite"
      className={`rounded-xl p-3 border text-xs transition-all ${
        isBull
          ? 'bg-emerald-950/35 border-emerald-500/45 text-stone-100'
          : 'bg-rose-950/35 border-rose-500/45 text-stone-100'
      }`}
    >
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex items-start gap-2.5 min-w-0">
          <div
            className={`mt-0.5 p-1.5 rounded-lg border shrink-0 ${
              isBull
                ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                : 'bg-rose-500/15 border-rose-500/35 text-rose-300'
            }`}
          >
            {isBull ? <ArrowUpRight className="w-4 h-4" /> : <ArrowDownRight className="w-4 h-4" />}
          </div>

          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
              <Zap className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span className={`font-bold ${isBull ? 'text-emerald-300' : 'text-rose-300'}`}>
                {headline}
              </span>
              <span className="text-stone-500">·</span>
              <span className="text-stone-300 tabular-nums">
                Net {netLakhs >= 0 ? '+' : ''}रू {netLakhs.toFixed(1)} L
              </span>
            </div>

            <p className="text-xs text-stone-200 font-sans leading-snug">{reason}</p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() =>
              openSmartMoneyDeepDive({
                symbol,
                direction: direction === 'DISTRIBUTION' ? 'DISTRIBUTION' : 'ACCUMULATION',
                netLakhs,
                smartMoneyRatio: smartMoneyProfile.smartMoneyRatio,
                blockTradesCount: smartMoneyProfile.blockTrades.length,
                topBuyers: smartMoneyProfile.topAccumulatingBrokers.map((b) => ({
                  brokerNo: b.brokerNo,
                  name: b.name,
                  netLakhs: Math.round((b.netAmount / 100000) * 10) / 10
                })),
                topSellers: smartMoneyProfile.topDistributingBrokers.map((b) => ({
                  brokerNo: b.brokerNo,
                  name: b.name,
                  netLakhs: Math.round((b.netAmount / 100000) * 10) / 10
                }))
              })
            }
            className="px-2 py-1 rounded-md bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/45 text-sky-300 text-[11px] font-mono font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            title="Explain Smart Money concentration visually"
          >
            <GitBranch className="w-3 h-3" />
            <span>Explain</span>
          </button>
          {onOpenBrokerFlow && (
            <button
              type="button"
              onClick={() => onOpenBrokerFlow(symbol)}
              className="px-2 py-1 rounded-md bg-stone-900/90 hover:bg-stone-800 border border-stone-700 text-amber-300 text-[11px] font-mono whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              Floor Flow
            </button>
          )}
          <button
            type="button"
            onClick={() => setDismissedSymbol(symbol)}
            aria-label="Dismiss Smart Money notification"
            title="Dismiss Smart Money alert"
            className="p-1 rounded-md text-stone-400 hover:text-white hover:bg-stone-800/70 transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
