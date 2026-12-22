import React, { useMemo, useState } from 'react';
import {
  Bell,
  X,
  Zap,
  ShieldAlert,
  TrendingUp,
  TrendingDown,
  Activity,
  ExternalLink,
  RefreshCw,
  ArrowUpRight,
  GitBranch
} from 'lucide-react';
import type { NepseStock } from '../../data/nepseData';
import {
  useFloorsheetData,
  useMarketSnapshot,
  type MacroRegulatoryPayload
} from '../../services/marketDataService';
import { computeStockVolatility } from '../terminal/VolatilityVoltmeter';
import { useEscapeToClose } from '../../hooks/useOverlayDismiss';
import { useDeepDive } from '../../context/DeepDiveContext';

interface MarketAlertsModalProps {
  isOpen: boolean;
  onClose: () => void;
  stocks: NepseStock[];
  macroRegulatory?: MacroRegulatoryPayload | null;
  onSelectStock: (stock: NepseStock) => void;
  onOpenBrokerFlow?: (symbol?: string) => void;
  onRefreshData?: () => void;
  isRefreshing?: boolean;
}

type AlertCategory = 'ALL' | 'SURGE' | 'BLOCK' | 'REGULATORY';

interface UnifiedMarketAlert {
  id: string;
  category: Exclude<AlertCategory, 'ALL'>;
  severity: 'critical' | 'high' | 'normal';
  symbol?: string;
  time: string;
  title: string;
  detail: string;
  metricBadge: string;
  isPositive?: boolean;
}

export const MarketAlertsModal: React.FC<MarketAlertsModalProps> = ({
  isOpen,
  onClose,
  stocks,
  macroRegulatory,
  onSelectStock,
  onOpenBrokerFlow,
  onRefreshData,
  isRefreshing = false
}) => {
  const [category, setCategory] = useState<AlertCategory>('ALL');
  const { trades, brokers } = useFloorsheetData();
  const { syncStatus } = useMarketSnapshot();
  const { openMarketAlertDeepDive } = useDeepDive();

  useEscapeToClose(isOpen, onClose);

  const alerts = useMemo<UnifiedMarketAlert[]>(() => {
    const items: UnifiedMarketAlert[] = [];

    // 1. Live Price / Volatility Surges from active stocks
    const movers = [...stocks]
      .filter((s) => Math.abs(s.changePercent) >= 2.5 || s.turnover >= 50_000_000)
      .sort((a, b) => Math.abs(b.changePercent) - Math.abs(a.changePercent))
      .slice(0, 18);

    for (const s of movers) {
      const vol = computeStockVolatility(s, 1);
      const isPos = s.changePercent >= 0;
      const isCircuit = Math.abs(s.changePercent) >= 9.0;
      items.push({
        id: `surge_${s.symbol}`,
        category: 'SURGE',
        severity: isCircuit ? 'critical' : Math.abs(s.changePercent) >= 5 ? 'high' : 'normal',
        symbol: s.symbol,
        time: syncStatus.schedule?.nptTime?.slice(0, 5) || 'Live',
        title: `${s.symbol} · ${isCircuit ? (isPos ? 'Positive Circuit Zone' : 'Negative Circuit Zone') : isPos ? 'Bullish Momentum Surge' : 'Selloff Pressure'}`,
        detail: `${s.name} (${s.sector}) trading at रू ${s.ltp.toFixed(1)} · Vol ${(s.volume / 1000).toFixed(1)}k sh · 15m Δ ${vol.delta15m}%`,
        metricBadge: `${isPos ? '+' : ''}${s.changePercent.toFixed(2)}%`,
        isPositive: isPos
      });
    }

    // 2. Live Block Prints from NEPSE Floorsheet
    const blockTrades = [...trades]
      .filter((t) => t.amount >= 500_000 || t.quantity >= 1_000)
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 14);

    for (const t of blockTrades) {
      const lakhs = (t.amount / 100_000).toFixed(1);
      const buyerName = brokers[t.buyerBroker]?.name?.split(' ')[0] || `Broker #${t.buyerBroker}`;
      const isCross = t.buyerBroker === t.sellerBroker;
      items.push({
        id: `block_${t.tradeId}`,
        category: 'BLOCK',
        severity: t.amount >= 2_500_000 ? 'critical' : 'high',
        symbol: t.symbol,
        time: t.time || 'Floor',
        title: `${t.symbol} · ${isCross ? 'Cross-Match Block' : 'Floor-Sheet Block Print'}`,
        detail: `Broker #${t.buyerBroker} (${buyerName}) ← #${t.sellerBroker} · ${t.quantity.toLocaleString()} sh @ रू ${t.rate.toFixed(1)}`,
        metricBadge: `रू ${lakhs} L`,
        isPositive: !isCross
      });
    }

    // 3. Macro & Regulatory Feed Alerts (NEPSE Exchange Notices, Disclosures & NRB Circulars)
    const exchangeNotices = macroRegulatory?.exchangeNotices || [];
    for (let i = 0; i < Math.min(4, exchangeNotices.length); i++) {
      const notice = exchangeNotices[i];
      items.push({
        id: `ex_${notice.id || i}`,
        category: 'REGULATORY',
        severity: 'high',
        symbol: notice.symbol || undefined,
        time: notice.publishedAt || 'NEPSE',
        title: `${notice.source || 'NEPSE'} · ${notice.category || 'Exchange Notice'}`,
        detail: notice.title,
        metricBadge: notice.symbol || notice.category || 'NOTICE'
      });
    }

    const macroDisclosures = macroRegulatory?.disclosures || [];
    for (let i = 0; i < Math.min(4, macroDisclosures.length); i++) {
      const disc = macroDisclosures[i];
      items.push({
        id: `disc_${disc.id || i}`,
        category: 'REGULATORY',
        severity: 'normal',
        symbol: disc.symbol || undefined,
        time: disc.publishedAt || 'Filing',
        title: `${disc.source || 'Company Disclosure'} · ${disc.symbol || 'NEPSE'}`,
        detail: disc.title,
        metricBadge: disc.category || 'DISCLOSURE'
      });
    }

    const nrbDocs = macroRegulatory?.nrbDocuments || [];
    for (let i = 0; i < Math.min(3, nrbDocs.length); i++) {
      const doc = nrbDocs[i];
      items.push({
        id: `nrb_${i}`,
        category: 'REGULATORY',
        severity: 'normal',
        time: doc.date || 'NRB',
        title: `NRB · ${doc.department || doc.category || 'Circular'}`,
        detail: doc.title,
        metricBadge: doc.fileType || 'NRB'
      });
    }

    return items;
  }, [stocks, trades, brokers, macroRegulatory, syncStatus.schedule?.nptTime]);

  const filteredAlerts = useMemo(() => {
    if (category === 'ALL') return alerts;
    return alerts.filter((a) => a.category === category);
  }, [alerts, category]);

  if (!isOpen) return null;

  const surgeCount = alerts.filter((a) => a.category === 'SURGE').length;
  const blockCount = alerts.filter((a) => a.category === 'BLOCK').length;
  const regCount = alerts.filter((a) => a.category === 'REGULATORY').length;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[85vh] bg-stone-950 border border-stone-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden text-stone-100"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Sticky Header */}
        <div className="shrink-0 sticky top-0 z-10 px-5 py-3.5 bg-stone-950/95 backdrop-blur-md border-b border-stone-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-amber-500/15 border border-amber-500/40 flex items-center justify-center text-amber-400">
              <Bell className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-display font-bold text-white tracking-wide flex items-center gap-2">
                <span>Live NEPSE Market Alerts</span>
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
                  {alerts.length} Active
                </span>
              </h3>
              <p className="text-[11px] font-mono text-stone-400">
                Real-time volatility circuits, floorsheet blocks &amp; NRB/NEPSE circulars
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {onRefreshData && (
              <button
                type="button"
                onClick={onRefreshData}
                disabled={isRefreshing}
                className="px-2.5 py-1.5 rounded-lg bg-stone-900 hover:bg-stone-800 border border-stone-800 text-xs font-mono text-sky-300 flex items-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">Refresh</span>
              </button>
            )}
            {onOpenBrokerFlow && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenBrokerFlow();
                }}
                className="px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-xs font-mono font-semibold text-amber-300 flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Brokers &amp; Floor Sheet</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close market alerts"
              className="p-1.5 rounded-lg bg-stone-900 hover:bg-stone-800 border border-stone-800 text-stone-400 hover:text-white transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Category Filter Tabs */}
        <div className="shrink-0 px-5 py-2.5 bg-stone-900/60 border-b border-stone-800/80 flex flex-wrap items-center gap-1.5 font-mono text-xs">
          {(
            [
              { id: 'ALL', label: `All Signals (${alerts.length})` },
              { id: 'SURGE', label: `Price & Vol Surges (${surgeCount})` },
              { id: 'BLOCK', label: `Block Prints (${blockCount})` },
              { id: 'REGULATORY', label: `Regulatory (${regCount})` }
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setCategory(tab.id)}
              className={`px-3 py-1 rounded-lg transition-colors cursor-pointer ${
                category === tab.id
                  ? 'bg-sky-500 text-black font-bold'
                  : 'bg-stone-900 text-stone-400 hover:text-white border border-stone-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Alerts Feed */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2 font-mono text-xs">
          {filteredAlerts.length === 0 ? (
            <div className="py-12 text-center text-stone-400">
              No active market alerts in this category yet.
            </div>
          ) : (
            filteredAlerts.map((alert) => {
              const matchedStock = alert.symbol
                ? stocks.find((s) => s.symbol === alert.symbol)
                : undefined;

              return (
                <div
                  key={alert.id}
                  onClick={() => {
                    if (matchedStock) {
                      onSelectStock(matchedStock);
                      onClose();
                    }
                  }}
                  className={`p-3 rounded-xl border transition-all flex items-center justify-between gap-3 ${
                    matchedStock ? 'cursor-pointer hover:border-sky-500/50 hover:bg-stone-900/90' : ''
                  } ${
                    alert.severity === 'critical'
                      ? 'bg-rose-950/20 border-rose-500/40'
                      : alert.severity === 'high'
                      ? 'bg-amber-950/15 border-amber-500/30'
                      : 'bg-stone-900/60 border-stone-800'
                  }`}
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className={`mt-0.5 p-1.5 rounded-lg border shrink-0 ${
                        alert.category === 'BLOCK'
                          ? 'bg-amber-500/15 border-amber-500/40 text-amber-400'
                          : alert.category === 'REGULATORY'
                          ? 'bg-purple-500/15 border-purple-500/40 text-purple-400'
                          : alert.isPositive
                          ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                          : 'bg-rose-500/15 border-rose-500/40 text-rose-400'
                      }`}
                    >
                      {alert.category === 'BLOCK' ? (
                        <Zap className="w-3.5 h-3.5" />
                      ) : alert.category === 'REGULATORY' ? (
                        <ShieldAlert className="w-3.5 h-3.5" />
                      ) : alert.isPositive ? (
                        <TrendingUp className="w-3.5 h-3.5" />
                      ) : (
                        <TrendingDown className="w-3.5 h-3.5" />
                      )}
                    </div>

                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[10px] text-stone-500 font-bold">{alert.time}</span>
                        <span className="font-bold text-white truncate">{alert.title}</span>
                      </div>
                      <p className="text-[11px] text-stone-400 mt-0.5 leading-snug">{alert.detail}</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openMarketAlertDeepDive({
                          category: alert.category,
                          symbol: alert.symbol,
                          title: alert.title,
                          detail: alert.detail,
                          time: alert.time,
                          metricBadge: alert.metricBadge,
                          isPositive: alert.isPositive
                        });
                      }}
                      className="px-2 py-1 rounded bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/45 text-sky-300 font-semibold text-[11px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                      title="Open visual Deep-Dive explanation"
                    >
                      <GitBranch className="w-3 h-3" />
                      <span>Explain</span>
                    </button>
                    <span
                      className={`px-2 py-0.5 rounded font-bold text-[11px] tabular-nums border ${
                        alert.category === 'REGULATORY'
                          ? 'bg-purple-500/15 border-purple-500/30 text-purple-300'
                          : alert.isPositive === false
                          ? 'bg-rose-500/15 border-rose-500/30 text-rose-300'
                          : 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                      }`}
                    >
                      {alert.metricBadge}
                    </span>
                    {matchedStock && <ArrowUpRight className="w-3.5 h-3.5 text-sky-400" />}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="shrink-0 px-5 py-2.5 bg-stone-950 border-t border-stone-800 flex items-center justify-between text-[11px] font-mono text-stone-400">
          <div className="flex items-center gap-2">
            <Activity className="w-3.5 h-3.5 text-emerald-400" />
            <span>Click any ticker alert to inspect order book &amp; fundamentals</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1 rounded bg-stone-800 hover:bg-stone-700 text-stone-200 cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
