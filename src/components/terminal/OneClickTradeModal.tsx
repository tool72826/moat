import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  Zap,
  TrendingUp,
  TrendingDown,
  ShieldCheck,
  CheckCircle2,
  Copy,
  Check,
  RefreshCw,
  Building2,
  ArrowUpRight,
  ArrowDownRight,
  AlertCircle
} from 'lucide-react';
import type { NepseStock } from '../../data/nepseData';
import type { NepseBroker } from '../../data/floorsheetData';
import { useOrderBook } from '../../services/marketDataService';
import { useEscapeToClose } from '../../hooks/useOverlayDismiss';
import {
  CgtHorizon,
  OrderSide,
  OrderType,
  SimulatedTmsOrder,
  TmsSimulationState,
  buildMergedTmsBrokers,
  computeNepseOrderCharges,
  executeSimulatedTmsOrder,
  formatTmsUrl,
  loadTmsSimulationState,
  saveTmsSimulationState
} from '../../services/tmsTradeSimulator';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  stock: NepseStock;
  brokersMap?: Record<number, NepseBroker>;
}

export const OneClickTradeModal: React.FC<Props> = ({
  isOpen,
  onClose,
  stock,
  brokersMap
}) => {
  useEscapeToClose(isOpen, onClose);

  const { orderBook } = useOrderBook(stock.symbol, isOpen);

  const brokerOptions = useMemo(() => buildMergedTmsBrokers(brokersMap), [brokersMap]);

  const [simState, setSimState] = useState<TmsSimulationState>(() => loadTmsSimulationState());
  const [side, setSide] = useState<OrderSide>('BUY');
  const [orderType, setOrderType] = useState<OrderType>('MARKET');
  const [quantity, setQuantity] = useState<number>(10);
  const [limitPrice, setLimitPrice] = useState<number>(stock.ltp || 100);
  const [cgtHorizon, setCgtHorizon] = useState<CgtHorizon>('SHORT_TERM');
  const [customBrokerNo, setCustomBrokerNo] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastExecutedOrder, setLastExecutedOrder] = useState<SimulatedTmsOrder | null>(null);
  const [copiedKey, setCopiedKey] = useState<'url' | 'slip' | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setSimState(loadTmsSimulationState());
    setLimitPrice(stock.ltp || 100);
    setErrorMsg(null);
    setLastExecutedOrder(null);
  }, [isOpen, stock.symbol, stock.ltp]);

  const activeBrokerNo = useMemo(() => {
    const parsedCustom = Number(customBrokerNo);
    if (customBrokerNo.trim() && Number.isInteger(parsedCustom) && parsedCustom >= 1 && parsedCustom <= 120) {
      return parsedCustom;
    }
    return simState.selectedBrokerNo || 49;
  }, [customBrokerNo, simState.selectedBrokerNo]);

  const activeBroker = useMemo(() => {
    const found = brokerOptions.find((b) => b.brokerNo === activeBrokerNo);
    return (
      found || {
        brokerNo: activeBrokerNo,
        name: `NEPSE Member Broker #${activeBrokerNo}`,
        location: 'Nepal',
        tmsUrl: formatTmsUrl(activeBrokerNo)
      }
    );
  }, [brokerOptions, activeBrokerNo]);

  const bestAsk = orderBook?.sells?.[0]?.price || stock.ltp;
  const bestBid = orderBook?.buys?.[0]?.price || stock.ltp;

  const effectiveExecutionPrice = useMemo(() => {
    if (orderType === 'MARKET') {
      return side === 'BUY' ? bestAsk || stock.ltp : bestBid || stock.ltp;
    }
    return limitPrice > 0 ? limitPrice : stock.ltp;
  }, [orderType, side, bestAsk, bestBid, limitPrice, stock.ltp]);

  const activeHolding = simState.positions[stock.symbol.toUpperCase()];

  const charges = useMemo(
    () =>
      computeNepseOrderCharges({
        quantity,
        price: effectiveExecutionPrice,
        side,
        avgCost: activeHolding?.avgCost,
        cgtHorizon
      }),
    [quantity, effectiveExecutionPrice, side, activeHolding?.avgCost, cgtHorizon]
  );

  const maxBuyQty = useMemo(() => {
    if (effectiveExecutionPrice <= 0) return 0;
    const rawMax = Math.floor((simState.cashCollateral * 0.994) / effectiveExecutionPrice);
    return Math.max(0, Math.floor(rawMax / 10) * 10);
  }, [simState.cashCollateral, effectiveExecutionPrice]);

  if (!isOpen) return null;

  const isPositive = stock.changePercent >= 0;

  const handleBrokerSelect = (brokerNo: number) => {
    setCustomBrokerNo('');
    const next = { ...simState, selectedBrokerNo: brokerNo };
    setSimState(next);
    saveTmsSimulationState(next);
  };

  const handleClientCodeChange = (code: string) => {
    const next = { ...simState, clientCode: code };
    setSimState(next);
    saveTmsSimulationState(next);
  };

  const handleTopUpCollateral = () => {
    const next = {
      ...simState,
      cashCollateral: Math.round((simState.cashCollateral + 500_000) * 100) / 100
    };
    setSimState(next);
    saveTmsSimulationState(next);
    setErrorMsg(null);
  };

  const handleResetPaperAccount = () => {
    const next: TmsSimulationState = {
      selectedBrokerNo: simState.selectedBrokerNo,
      clientCode: simState.clientCode,
      cashCollateral: 1_000_000,
      positions: {},
      orders: []
    };
    setSimState(next);
    saveTmsSimulationState(next);
    setLastExecutedOrder(null);
    setErrorMsg(null);
  };

  const handleExecuteTrade = () => {
    setErrorMsg(null);
    const { nextState, order, error } = executeSimulatedTmsOrder(simState, {
      symbol: stock.symbol,
      side,
      orderType,
      quantity,
      price: effectiveExecutionPrice,
      brokerNo: activeBroker.brokerNo,
      brokerName: activeBroker.name,
      clientCode: simState.clientCode,
      cgtHorizon
    });

    if (error) {
      setErrorMsg(error);
      return;
    }

    setSimState(nextState);
    setLastExecutedOrder(order);
  };

  const handleCopyText = async (text: string, key: 'url' | 'slip') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // clipboard blocked fallback ignored
    }
  };

  const formattedTmsOrderSlip = [
    `NEPSE TMS ORDER PREP SLIP`,
    `Broker: #${activeBroker.brokerNo} ${activeBroker.name}`,
    `Portal: ${activeBroker.tmsUrl}`,
    `Client Code: ${simState.clientCode.trim() || '(Your TMS Client Code)'}`,
    `Action: ${side} | Order Type: ${orderType === 'MARKET' ? 'MKT / Immediate' : 'LMT'}`,
    `Symbol: ${stock.symbol}`,
    `Quantity: ${quantity} kitta`,
    `Rate: रू ${effectiveExecutionPrice.toFixed(1)}`,
    `Gross Amount: रू ${charges.grossAmount.toLocaleString()}`,
    `Est. NEPSE Commission + SEBON + DP: रू ${(charges.brokerCommission + charges.sebonFee + charges.dpCharge).toFixed(2)}`,
    `Net Payable / Receivable: रू ${charges.netCashImpact.toLocaleString()}`
  ].join('\n');

  const positionList = Object.values(simState.positions);

  return (
    <div
      className="fixed inset-0 z-[105] bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`One-Click Trade ${stock.symbol}`}
    >
      <div
        className="w-full max-w-4xl max-h-[90vh] bg-stone-950 border border-stone-800 rounded-xl shadow-2xl flex flex-col overflow-hidden text-stone-100"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Modal Bar */}
        <div className="shrink-0 px-5 py-3.5 bg-stone-900/90 border-b border-stone-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center text-emerald-400 shrink-0">
              <Zap className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 font-mono">
                <span className="text-base font-bold text-white">{stock.symbol}</span>
                <span className="text-stone-400">·</span>
                <span className="text-sm font-bold text-white tabular-nums">
                  रू {stock.ltp.toFixed(1)}
                </span>
                <span
                  className={`inline-flex items-center gap-0.5 text-xs font-semibold tabular-nums ${
                    isPositive ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {isPositive ? (
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  ) : (
                    <ArrowDownRight className="w-3.5 h-3.5" />
                  )}
                  {isPositive ? '+' : ''}
                  {stock.changePercent.toFixed(2)}%
                </span>
              </div>
              <p className="text-[11px] text-stone-400 truncate">
                One-Click Simulated Execution Desk · NEPSE TMS Broker Order Preparation
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="hidden sm:block text-right font-mono tabular-nums">
              <span className="text-[10px] text-stone-400 block uppercase">Paper Collateral</span>
              <span className="text-xs font-bold text-emerald-400">
                रू {simState.cashCollateral.toLocaleString(undefined, { maximumFractionDigits: 0 })}
              </span>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close One-Click Trade desk"
              className="p-1.5 rounded-lg bg-stone-800 hover:bg-stone-700 text-stone-300 hover:text-white border border-stone-700 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body Content */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 no-scrollbar">
          {/* NEPSE Broker TMS Routing & Architecture Transparency Card */}
          <section className="p-3.5 rounded-lg bg-stone-900/60 border border-stone-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-mono font-bold text-white">
                <Building2 className="w-4 h-4 text-sky-400" />
                <span>Broker TMS Portal Configuration</span>
              </div>
              <span className="text-[11px] font-mono text-stone-400 tabular-nums">
                Active Portal: <strong className="text-sky-300">{activeBroker.tmsUrl}</strong>
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 text-xs font-mono">
              <label className="md:col-span-6 space-y-1">
                <span className="text-[10px] text-stone-400 uppercase block">
                  Licensed NEPSE Member Broker
                </span>
                <select
                  value={activeBroker.brokerNo}
                  onChange={(e) => handleBrokerSelect(Number(e.target.value))}
                  className="w-full bg-stone-950 border border-stone-800 rounded-lg px-2.5 py-2 text-stone-100 outline-none focus:border-sky-500 cursor-pointer"
                >
                  {brokerOptions.map((b) => (
                    <option key={b.brokerNo} value={b.brokerNo}>
                      #{String(b.brokerNo).padStart(2, '0')} · {b.name} (tms{String(b.brokerNo).padStart(2, '0')})
                    </option>
                  ))}
                </select>
              </label>

              <label className="md:col-span-3 space-y-1">
                <span className="text-[10px] text-stone-400 uppercase block">
                  Or Broker # (1–96)
                </span>
                <input
                  type="number"
                  min={1}
                  max={120}
                  placeholder={`#${activeBroker.brokerNo}`}
                  value={customBrokerNo}
                  onChange={(e) => {
                    const val = e.target.value;
                    setCustomBrokerNo(val);
                    const n = Number(val);
                    if (Number.isInteger(n) && n >= 1 && n <= 120) {
                      const next = { ...simState, selectedBrokerNo: n };
                      setSimState(next);
                      saveTmsSimulationState(next);
                    }
                  }}
                  className="w-full bg-stone-950 border border-stone-800 rounded-lg px-2.5 py-2 text-white tabular-nums outline-none focus:border-sky-500"
                />
              </label>

              <label className="md:col-span-3 space-y-1">
                <span className="text-[10px] text-stone-400 uppercase block">
                  TMS Client Code (Optional)
                </span>
                <input
                  type="text"
                  placeholder="e.g. 2024018"
                  value={simState.clientCode}
                  onChange={(e) => handleClientCodeChange(e.target.value)}
                  className="w-full bg-stone-950 border border-stone-800 rounded-lg px-2.5 py-2 text-white outline-none focus:border-sky-500"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-stone-800/80 text-[11px] text-stone-400">
              <div className="flex items-start gap-1.5 leading-relaxed max-w-2xl">
                <ShieldCheck className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                <span>
                  NEPSE member TMS instances require browser login + CAPTCHA with no public retail order API. Instant execution runs cleanly in your local paper ledger while preparing your exact broker order slip below.
                </span>
              </div>
              <button
                type="button"
                onClick={() => void handleCopyText(activeBroker.tmsUrl, 'url')}
                className="px-2.5 py-1.5 rounded-lg bg-stone-950 hover:bg-stone-800 border border-stone-700 text-sky-300 font-mono flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
              >
                {copiedKey === 'url' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    <span className="text-emerald-300">Copied TMS URL</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy Portal URL</span>
                  </>
                )}
              </button>
            </div>
          </section>

          {/* 2-Column Order Entry & Live Fee Breakdown */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            {/* LEFT (7 cols): Instant Order Ticket */}
            <section className="lg:col-span-7 p-4 rounded-lg bg-stone-900/50 border border-stone-800 space-y-3.5">
              {/* Side & Order Type Toggles */}
              <div className="grid grid-cols-2 gap-2 text-xs font-mono">
                <div className="flex items-center p-1 rounded-lg bg-stone-950 border border-stone-800">
                  <button
                    type="button"
                    onClick={() => setSide('BUY')}
                    className={`flex-1 py-2 rounded-md font-bold transition-colors cursor-pointer flex items-center justify-center gap-1 ${
                      side === 'BUY'
                        ? 'bg-emerald-500 text-black'
                        : 'text-stone-400 hover:text-stone-200'
                    }`}
                  >
                    <TrendingUp className="w-3.5 h-3.5" />
                    <span>BUY</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSide('SELL')}
                    className={`flex-1 py-2 rounded-md font-bold transition-colors cursor-pointer flex items-center justify-center gap-1 ${
                      side === 'SELL'
                        ? 'bg-rose-500 text-white'
                        : 'text-stone-400 hover:text-stone-200'
                    }`}
                  >
                    <TrendingDown className="w-3.5 h-3.5" />
                    <span>SELL</span>
                  </button>
                </div>

                <div className="flex items-center p-1 rounded-lg bg-stone-950 border border-stone-800">
                  <button
                    type="button"
                    onClick={() => setOrderType('MARKET')}
                    className={`flex-1 py-2 rounded-md font-bold transition-colors cursor-pointer ${
                      orderType === 'MARKET'
                        ? 'bg-sky-500 text-black'
                        : 'text-stone-400 hover:text-stone-200'
                    }`}
                  >
                    MARKET (Instant)
                  </button>
                  <button
                    type="button"
                    onClick={() => setOrderType('LIMIT')}
                    className={`flex-1 py-2 rounded-md font-bold transition-colors cursor-pointer ${
                      orderType === 'LIMIT'
                        ? 'bg-amber-500 text-black'
                        : 'text-stone-400 hover:text-stone-200'
                    }`}
                  >
                    LIMIT
                  </button>
                </div>
              </div>

              {/* Quantity & Rate Inputs */}
              <div className="grid grid-cols-2 gap-3 text-xs font-mono">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[10px] text-stone-400 uppercase">
                    <span>Quantity (Kitta)</span>
                    <span className="tabular-nums">
                      {side === 'BUY'
                        ? `Max: ${maxBuyQty}`
                        : `Held: ${activeHolding?.shares || 0}`}
                    </span>
                  </div>
                  <input
                    type="number"
                    min={10}
                    step={10}
                    value={quantity}
                    onChange={(e) => setQuantity(Math.max(1, Number(e.target.value) || 0))}
                    className="w-full bg-stone-950 border border-stone-800 rounded-lg px-3 py-2 text-sm font-bold text-white tabular-nums outline-none focus:border-sky-500"
                  />
                  <div className="flex items-center gap-1 flex-wrap">
                    {[10, 50, 100, 500].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setQuantity(preset)}
                        className="px-2 py-0.5 rounded bg-stone-950 hover:bg-stone-800 border border-stone-800 text-[10px] text-stone-300 cursor-pointer tabular-nums"
                      >
                        {preset}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        setQuantity(
                          side === 'BUY'
                            ? Math.max(10, maxBuyQty)
                            : Math.max(10, activeHolding?.shares || 10)
                        )
                      }
                      className="px-2 py-0.5 rounded bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-[10px] text-sky-300 cursor-pointer"
                    >
                      MAX
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[10px] text-stone-400 uppercase">
                    <span>{orderType === 'MARKET' ? 'Market Fill Rate' : 'Limit Price (रू)'}</span>
                    {orderBook && (
                      <button
                        type="button"
                        onClick={() => {
                          setOrderType('LIMIT');
                          setLimitPrice(side === 'BUY' ? bestAsk : bestBid);
                        }}
                        className="text-sky-400 hover:text-sky-300 cursor-pointer tabular-nums"
                      >
                        {side === 'BUY'
                          ? `Ask रू ${bestAsk.toFixed(1)}`
                          : `Bid रू ${bestBid.toFixed(1)}`}
                      </button>
                    )}
                  </div>
                  <input
                    type="number"
                    step={0.1}
                    disabled={orderType === 'MARKET'}
                    value={effectiveExecutionPrice}
                    onChange={(e) => setLimitPrice(Math.max(1, Number(e.target.value) || 0))}
                    className="w-full bg-stone-950 border border-stone-800 rounded-lg px-3 py-2 text-sm font-bold text-white tabular-nums outline-none focus:border-sky-500 disabled:opacity-75"
                  />
                  {side === 'SELL' && (
                    <div className="flex items-center justify-between text-[10px] text-stone-400 pt-0.5">
                      <span>CGT Holding:</span>
                      <div className="flex gap-1">
                        <button
                          type="button"
                          onClick={() => setCgtHorizon('SHORT_TERM')}
                          className={`px-1.5 py-0.5 rounded border cursor-pointer ${
                            cgtHorizon === 'SHORT_TERM'
                              ? 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                              : 'border-stone-800 text-stone-400'
                          }`}
                        >
                          7.5% (&lt;1Y)
                        </button>
                        <button
                          type="button"
                          onClick={() => setCgtHorizon('LONG_TERM')}
                          className={`px-1.5 py-0.5 rounded border cursor-pointer ${
                            cgtHorizon === 'LONG_TERM'
                              ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                              : 'border-stone-800 text-stone-400'
                          }`}
                        >
                          5% (&gt;1Y)
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {errorMsg && (
                <div className="p-2.5 rounded-lg bg-rose-950/40 border border-rose-500/40 text-xs text-rose-300 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {lastExecutedOrder && (
                <div className="p-2.5 rounded-lg bg-emerald-950/35 border border-emerald-500/40 text-xs text-emerald-200 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span className="font-mono">
                      Executed {lastExecutedOrder.side} {lastExecutedOrder.quantity} {lastExecutedOrder.symbol} @ रू{' '}
                      {lastExecutedOrder.price.toFixed(1)} via Broker #{lastExecutedOrder.brokerNo}
                    </span>
                  </div>
                  <span className="text-[10px] font-mono text-emerald-400 shrink-0">
                    {lastExecutedOrder.id}
                  </span>
                </div>
              )}

              {/* Primary Execution & Slip Prep CTAs */}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleExecuteTrade}
                  className={`flex-1 py-2.5 px-4 rounded-lg font-mono font-bold text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                    side === 'BUY'
                      ? 'bg-emerald-500 hover:bg-emerald-400 text-black'
                      : 'bg-rose-500 hover:bg-rose-400 text-white'
                  }`}
                >
                  <Zap className="w-4 h-4" />
                  <span>
                    Execute Simulated {side} ({quantity} × रू {effectiveExecutionPrice.toFixed(1)})
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleCopyText(formattedTmsOrderSlip, 'slip')}
                  className="py-2.5 px-3 rounded-lg bg-stone-950 hover:bg-stone-800 border border-stone-700 text-stone-200 text-xs font-mono flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
                >
                  {copiedKey === 'slip' ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                      <span className="text-emerald-300">Slip Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5 text-sky-400" />
                      <span>Copy TMS Order Slip</span>
                    </>
                  )}
                </button>
              </div>
            </section>

            {/* RIGHT (5 cols): Statutory NEPSE Charges Breakdown */}
            <section className="lg:col-span-5 p-4 rounded-lg bg-stone-900/50 border border-stone-800 space-y-2.5 text-xs font-mono tabular-nums">
              <div className="flex items-center justify-between pb-2 border-b border-stone-800">
                <span className="font-bold text-white uppercase tracking-wider">
                  NEPSE Fee &amp; Settlement Breakdown
                </span>
                <span className="text-[10px] text-stone-400">
                  Broker #{activeBroker.brokerNo}
                </span>
              </div>

              <div className="space-y-1.5 text-stone-300">
                <div className="flex justify-between">
                  <span className="text-stone-400">Gross Order Value</span>
                  <span className="font-semibold text-white">
                    रू {charges.grossAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-stone-400">
                    Broker Commission ({charges.commissionRatePct.toFixed(2)}%)
                  </span>
                  <span>रू {charges.brokerCommission.toFixed(2)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-stone-400">
                    SEBON Regulatory Fee ({(charges.sebonFeeRatePct ?? 0.015).toFixed(3)}%)
                  </span>
                  <span>रू {charges.sebonFee.toFixed(2)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-stone-400">CDSC DP Charge</span>
                  <span>रू {charges.dpCharge.toFixed(2)}</span>
                </div>
                {side === 'SELL' && (
                  <div className="flex justify-between">
                    <span className="text-stone-400">
                      Est. Capital Gains Tax (
                      {charges.cgtRatePct !== undefined
                        ? `${charges.cgtRatePct}%`
                        : cgtHorizon === 'LONG_TERM'
                        ? '3.75%'
                        : '5%'}
                      )
                    </span>
                    <span className="text-amber-300">रू {charges.estimatedCgt.toFixed(2)}</span>
                  </div>
                )}
              </div>

              <div className="pt-2 border-t border-stone-800 flex items-center justify-between">
                <span className="text-stone-200 font-bold">
                  {side === 'BUY' ? 'Total Payable Amount' : 'Net Receivable'}
                </span>
                <span
                  className={`text-base font-bold ${
                    side === 'BUY' ? 'text-rose-300' : 'text-emerald-400'
                  }`}
                >
                  रू {charges.netCashImpact.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </span>
              </div>

              <div className="pt-2 border-t border-stone-800/80 flex items-center justify-between gap-2 text-[11px]">
                <button
                  type="button"
                  onClick={handleTopUpCollateral}
                  className="px-2.5 py-1 rounded bg-stone-950 hover:bg-stone-800 border border-stone-700 text-sky-300 cursor-pointer"
                >
                  + Top Up रू 5L Paper Cash
                </button>
                <button
                  type="button"
                  onClick={handleResetPaperAccount}
                  className="px-2 py-1 rounded bg-stone-950 hover:bg-stone-800 border border-stone-800 text-stone-400 hover:text-stone-200 flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Reset</span>
                </button>
              </div>
            </section>
          </div>

          {/* Paper Portfolio Holdings & Recent Simulated Order Ledger */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <section className="p-3.5 rounded-lg bg-stone-900/40 border border-stone-800 space-y-2 text-xs font-mono">
              <div className="flex items-center justify-between pb-1.5 border-b border-stone-800">
                <span className="font-bold text-stone-200">
                  Simulated Demat Holdings ({positionList.length})
                </span>
                <span className="text-[10px] text-stone-400 tabular-nums">
                  Cash: रू {simState.cashCollateral.toLocaleString(undefined, { maximumFractionDigits: 0 })}
                </span>
              </div>

              {positionList.length === 0 ? (
                <div className="py-4 text-center text-stone-500">
                  No simulated holdings yet. Place a quick Buy order above to start paper tracking.
                </div>
              ) : (
                <div className="space-y-1.5 max-h-40 overflow-y-auto no-scrollbar tabular-nums">
                  {positionList.map((pos) => (
                    <div
                      key={pos.symbol}
                      className={`p-2 rounded border flex items-center justify-between ${
                        pos.symbol === stock.symbol
                          ? 'bg-sky-950/30 border-sky-500/35'
                          : 'bg-stone-950/60 border-stone-800/80'
                      }`}
                    >
                      <div>
                        <span className="font-bold text-white">{pos.symbol}</span>
                        <span className="text-stone-400 ml-2">{pos.shares.toLocaleString()} sh</span>
                      </div>
                      <div className="text-right">
                        <span className="text-stone-300">Avg रू {pos.avgCost.toFixed(1)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="p-3.5 rounded-lg bg-stone-900/40 border border-stone-800 space-y-2 text-xs font-mono">
              <div className="flex items-center justify-between pb-1.5 border-b border-stone-800">
                <span className="font-bold text-stone-200">
                  Simulated TMS Order Book ({simState.orders.length})
                </span>
                <span className="text-[10px] text-stone-400">Latest Fills</span>
              </div>

              {simState.orders.length === 0 ? (
                <div className="py-4 text-center text-stone-500">
                  Order ledger is empty. Every simulated execution records broker fees &amp; fill rate here.
                </div>
              ) : (
                <div className="space-y-1.5 max-h-40 overflow-y-auto no-scrollbar tabular-nums">
                  {simState.orders.slice(0, 12).map((ord) => (
                    <div
                      key={ord.id}
                      className="p-2 rounded bg-stone-950/60 border border-stone-800/80 flex items-center justify-between gap-2 text-[11px]"
                    >
                      <div className="min-w-0">
                        <span
                          className={`font-bold mr-1.5 ${
                            ord.side === 'BUY' ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {ord.side}
                        </span>
                        <span className="font-bold text-white">{ord.symbol}</span>
                        <span className="text-stone-400 ml-1.5">
                          {ord.quantity} @ रू {ord.price.toFixed(1)}
                        </span>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="text-stone-300">#{ord.brokerNo}</span>
                        <span className="text-stone-500 ml-1.5">
                          {new Date(ord.timestamp).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit'
                          })}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      </div>
    </div>
  );
};
