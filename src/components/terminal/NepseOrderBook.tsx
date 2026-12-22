import React, { useState, useEffect, useMemo } from 'react';
import { NepseStock, OrderBookLevel, getNepseScheduleNpt } from '../../data/nepseData';
import { useFloorsheetData, useOrderBook, useMarketSnapshot } from '../../services/marketDataService';
import { Layers, ArrowUpRight, ArrowDownRight, Calculator, Zap, CheckCircle2, RefreshCw, Activity } from 'lucide-react';

interface Props {
  stock: NepseStock;
}

export const NepseOrderBook: React.FC<Props> = ({ stock }) => {
  const { trades, date: sessionDate } = useFloorsheetData();
  const { syncStatus } = useMarketSnapshot();
  const { orderBook, isLoading, refresh } = useOrderBook(stock.symbol, true);

  const [orderSide, setOrderSide] = useState<'BUY' | 'SELL'>('BUY');
  const [orderPrice, setOrderPrice] = useState<number>(stock.ltp);
  const [orderQty, setOrderQty] = useState<number>(500);
  const [orderSuccessMsg, setOrderSuccessMsg] = useState<string | null>(null);

  const [impactQty, setImpactQty] = useState<number>(2500);
  const [showImpactModal, setShowImpactModal] = useState<boolean>(false);

  useEffect(() => {
    setOrderPrice(stock.ltp);
  }, [stock.symbol, stock.ltp]);

  const schedule = syncStatus.schedule || getNepseScheduleNpt();
  const hasOfficialDepth =
    Boolean(orderBook?.isLiveDepth) &&
    ((orderBook?.buys?.length || 0) > 0 || (orderBook?.sells?.length || 0) > 0);

  // Build fallback execution levels from recorded session floorsheet only when market is closed / depth unavailable
  const fallbackData = useMemo(() => {
    const symTrades = trades.filter((t) => t.symbol === stock.symbol);
    const refPrice = stock.previousClose > 0 ? stock.previousClose : stock.ltp;

    const byPrice = new Map<number, OrderBookLevel>();
    for (const t of symTrades) {
      const p = Number(t.rate.toFixed(1));
      const cur = byPrice.get(p) || { price: p, quantity: 0, orders: 0 };
      cur.orders += 1;
      cur.quantity += t.quantity;
      byPrice.set(p, cur);
    }

    const allLevels = Array.from(byPrice.values());
    const buys = allLevels
      .filter((l) => l.price <= stock.ltp)
      .sort((a, b) => b.price - a.price)
      .slice(0, 5);
    const sells = allLevels
      .filter((l) => l.price > stock.ltp)
      .sort((a, b) => a.price - b.price)
      .slice(0, 5);

    const lower = buys.length > 0 ? buys : [...allLevels].sort((a, b) => b.quantity - a.quantity).slice(0, 5);
    const upper =
      sells.length > 0
        ? sells
        : allLevels.filter((l) => l.price >= refPrice).sort((a, b) => a.price - b.price).slice(0, 5);

    const buyVol = lower.reduce((acc, l) => acc + l.quantity, 0);
    const sellVol = upper.reduce((acc, l) => acc + l.quantity, 0);
    const latest = symTrades[0];
    const dir: 'BUY' | 'SELL' = latest
      ? latest.rate >= refPrice
        ? 'BUY'
        : 'SELL'
      : stock.change >= 0
      ? 'BUY'
      : 'SELL';

    return {
      buys: lower,
      sells: upper,
      buyVol,
      sellVol,
      lastTradeDir: dir,
      symTradesCount: symTrades.length
    };
  }, [trades, stock.symbol, stock.ltp, stock.previousClose, stock.change]);

  const bidLevels = hasOfficialDepth ? orderBook!.buys.slice(0, 5) : fallbackData.buys;
  const askLevels = hasOfficialDepth ? orderBook!.sells.slice(0, 5) : fallbackData.sells;
  const totalBidQty = hasOfficialDepth ? orderBook!.totalBuyQty : fallbackData.buyVol;
  const totalAskQty = hasOfficialDepth ? orderBook!.totalSellQty : fallbackData.sellVol;

  const totalQty = totalBidQty + totalAskQty || 1;
  const bidRatio = Math.round((totalBidQty / totalQty) * 100);
  const askRatio = 100 - bidRatio;

  const bestBid = bidLevels[0]?.price || stock.low || stock.ltp;
  const bestAsk = askLevels[0]?.price || stock.high || stock.ltp;
  const spread = Math.max(0, bestAsk - bestBid);
  const spreadPercent =
    stock.ltp > 0 ? ((spread / stock.ltp) * 100).toFixed(2) : '0.00';

  const maxBidQty = Math.max(...bidLevels.map((b) => b.quantity), 1);
  const maxAskQty = Math.max(...askLevels.map((a) => a.quantity), 1);

  const computeMarketImpact = (targetQty: number, side: 'BUY' | 'SELL') => {
    const levels =
      side === 'BUY'
        ? askLevels.length
          ? askLevels
          : bidLevels
        : bidLevels.length
        ? bidLevels
        : askLevels;
    let remaining = targetQty;
    let totalCost = 0;
    let levelsConsumed = 0;

    for (const level of levels) {
      levelsConsumed++;
      const taken = Math.min(remaining, level.quantity);
      totalCost += taken * level.price;
      remaining -= taken;
      if (remaining <= 0) break;
    }

    const filledQty = targetQty - Math.max(0, remaining);
    const avgPrice = filledQty > 0 ? totalCost / filledQty : stock.ltp;
    const basePrice = stock.ltp || avgPrice || 1;
    const slippagePct = Math.abs(((avgPrice - basePrice) / basePrice) * 100);

    return {
      filledQty,
      unfilledQty: Math.max(0, remaining),
      avgPrice,
      totalCostLakhs: (totalCost / 100000).toFixed(2),
      slippagePct: slippagePct.toFixed(2),
      levelsConsumed,
      totalLevels: Math.max(1, levels.length)
    };
  };

  const impactResult = computeMarketImpact(impactQty, orderSide);

  const handleStageLocalPreview = () => {
    setOrderSuccessMsg(
      `Staged local limit preview: ${orderSide} ${orderQty.toLocaleString()} sh of ${stock.symbol} @ रू ${orderPrice.toFixed(1)}`
    );
    setTimeout(() => setOrderSuccessMsg(null), 3500);
  };

  return (
    <div className="w-full bg-stone-950/90 border border-stone-800 rounded-lg p-3.5 space-y-3 font-mono shadow-lg text-stone-200">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between pb-2 border-b border-stone-800 gap-2">
        <div className="flex items-center gap-2">
          <Layers className="w-4 h-4 text-sky-400" />
          <span className="font-bold text-white text-xs uppercase tracking-wider font-sans">
            {hasOfficialDepth
              ? `Official NEPSE Top-5 Order Book (${stock.symbol})`
              : `Session Price Depth Ladder (${stock.symbol})`}
          </span>
          {hasOfficialDepth ? (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/40 text-emerald-400 text-[10px] font-bold">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              LIVE TOP-5
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-stone-900 border border-stone-700 text-stone-400 text-[10px]">
              {schedule.isTradingDay ? 'Closed Session' : 'Weekend (Sun & Sat Closed)'}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 text-[10px] tabular-nums">
          <span className="text-stone-400">{hasOfficialDepth ? 'Bid/Ask Spread:' : 'Range Spread:'}</span>
          <span className="text-stone-200 font-bold">
            रू {spread.toFixed(1)} ({spreadPercent}%)
          </span>
          <button
            type="button"
            onClick={() => void refresh()}
            title="Refresh NEPSE Order Book Depth"
            className="p-1 rounded bg-stone-900 hover:bg-stone-800 border border-stone-800 text-stone-300 hover:text-sky-300 transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${isLoading ? 'animate-spin text-sky-400' : ''}`} />
          </button>
        </div>
      </div>

      {/* Order Imbalance Bar */}
      <div className="space-y-1">
        <div className="flex items-center justify-between text-[10px] text-stone-400 font-sans">
          <span className="text-emerald-400 font-bold flex items-center gap-1 tabular-nums">
            <ArrowUpRight className="w-3 h-3" />
            {hasOfficialDepth ? 'Buy Depth' : '≤ LTP Prints'} {bidRatio}% ({totalBidQty.toLocaleString()} sh)
          </span>
          <span className="text-rose-400 font-bold flex items-center gap-1 tabular-nums">
            {hasOfficialDepth ? 'Sell Depth' : '> LTP Prints'} {askRatio}% ({totalAskQty.toLocaleString()} sh)
            <ArrowDownRight className="w-3 h-3" />
          </span>
        </div>
        <div className="w-full h-2 bg-stone-900 rounded-full flex overflow-hidden border border-stone-800">
          <div className="h-full bg-emerald-500 transition-all duration-300" style={{ width: `${bidRatio}%` }} />
          <div className="h-full bg-rose-500 transition-all duration-300" style={{ width: `${askRatio}%` }} />
        </div>
      </div>

      {/* Dual Column Order Book / Execution Depth */}
      {bidLevels.length === 0 && askLevels.length === 0 ? (
        <div className="p-4 rounded border border-stone-800 bg-stone-900/40 text-center text-xs text-stone-400 font-sans space-y-1.5">
          <div className="flex items-center justify-center gap-1.5 text-stone-300 font-medium">
            <Activity className="w-3.5 h-3.5 text-sky-400" />
            <span>
              {schedule.isWithinTradingHours
                ? `Awaiting active Top-5 order book quotes for ${stock.symbol}...`
                : `NEPSE Market Closed (${schedule.tradingDaysLabel} ${schedule.hoursLabel}). Official Top-5 depth streams automatically at market open.`}
            </span>
          </div>
          <div className="text-[11px] font-mono text-stone-400">
            Session OHLC: Open रू {stock.open.toFixed(1)} · Low रू {stock.low.toFixed(1)} · High रू {stock.high.toFixed(1)} · Vol {stock.volume.toLocaleString()} sh
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2 text-xs">
          {/* BUY / BID SIDE */}
          <div className="border border-emerald-950/60 bg-emerald-950/10 rounded p-2 space-y-1">
            <div className="flex items-center justify-between text-[10px] text-emerald-400/80 uppercase font-bold border-b border-emerald-900/40 pb-1">
              <span>{hasOfficialDepth ? 'Orders' : 'Prints'}</span>
              <span>Qty</span>
              <span>{hasOfficialDepth ? 'Bid Price' : 'Exec Price'}</span>
            </div>
            <div className="space-y-1">
              {bidLevels.length === 0 ? (
                <div className="py-3 text-center text-[11px] text-stone-500">No active bids</div>
              ) : (
                bidLevels.map((b, idx) => {
                  const widthPct = Math.min(100, Math.round((b.quantity / maxBidQty) * 100));
                  return (
                    <div
                      key={`${b.price}-${idx}`}
                      onClick={() => {
                        setOrderSide('SELL');
                        setOrderPrice(b.price);
                        setOrderQty(b.quantity);
                      }}
                      className="relative flex items-center justify-between py-0.5 px-1 text-[11px] rounded overflow-hidden cursor-pointer hover:bg-emerald-500/20 transition-colors tabular-nums"
                      title="Click to populate SELL ticket at this bid level"
                    >
                      <div
                        className="absolute right-0 top-0 bottom-0 bg-emerald-500/15 transition-all duration-300 pointer-events-none"
                        style={{ width: `${widthPct}%` }}
                      />
                      <span className="text-stone-400 text-[10px] z-10">{b.orders}</span>
                      <span className="text-stone-200 z-10">{b.quantity.toLocaleString()}</span>
                      <span className="font-bold text-emerald-400 z-10">रू {b.price.toFixed(1)}</span>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* SELL / ASK SIDE */}
          <div className="border border-rose-950/60 bg-rose-950/10 rounded p-2 space-y-1">
            <div className="flex items-center justify-between text-[10px] text-rose-400/80 uppercase font-bold border-b border-rose-900/40 pb-1">
              <span>{hasOfficialDepth ? 'Ask Price' : 'Exec Price'}</span>
              <span>Qty</span>
              <span>{hasOfficialDepth ? 'Orders' : 'Prints'}</span>
            </div>
            <div className="space-y-1">
              {askLevels.length === 0 ? (
                <div className="py-3 text-center text-[11px] text-stone-500">No active asks</div>
              ) : (
                askLevels.map((a, idx) => {
                  const widthPct = Math.min(100, Math.round((a.quantity / maxAskQty) * 100));
                  return (
                    <div
                      key={`${a.price}-${idx}`}
                      onClick={() => {
                        setOrderSide('BUY');
                        setOrderPrice(a.price);
                        setOrderQty(a.quantity);
                      }}
                      className="relative flex items-center justify-between py-0.5 px-1 text-[11px] rounded overflow-hidden cursor-pointer hover:bg-rose-500/20 transition-colors tabular-nums"
                      title="Click to populate BUY ticket at this ask level"
                    >
                      <div
                        className="absolute left-0 top-0 bottom-0 bg-rose-500/15 transition-all duration-300 pointer-events-none"
                        style={{ width: `${widthPct}%` }}
                      />
                      <span className="font-bold text-rose-400 z-10">रू {a.price.toFixed(1)}</span>
                      <span className="text-stone-200 z-10">{a.quantity.toLocaleString()}</span>
                      <span className="text-stone-400 text-[10px] z-10">{a.orders}</span>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Quick Order Preview & Impact Calculator */}
      <div className="p-2.5 bg-stone-900/80 border border-stone-800 rounded-md space-y-2 text-xs">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1 font-bold text-white text-[11px] uppercase">
            <Zap className="w-3.5 h-3.5 text-amber-400" />
            <span>Quick Ticket &amp; Liquidity Check</span>
          </div>
          <button
            type="button"
            onClick={() => setShowImpactModal(!showImpactModal)}
            className="text-[10px] text-sky-400 hover:text-sky-300 flex items-center gap-1 font-sans cursor-pointer"
          >
            <Calculator className="w-3 h-3" />
            <span>Market Impact Calculator</span>
          </button>
        </div>

        {orderSuccessMsg && (
          <div className="p-1.5 rounded bg-emerald-950/60 border border-emerald-800/80 text-emerald-300 text-[11px] font-bold flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-400" />
            <span>{orderSuccessMsg}</span>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs font-mono">
          <div className="flex items-center gap-1 bg-stone-950 p-0.5 rounded border border-stone-800">
            <button
              type="button"
              onClick={() => setOrderSide('BUY')}
              className={`flex-1 py-1 rounded text-[10px] font-bold transition-colors cursor-pointer ${
                orderSide === 'BUY' ? 'bg-emerald-500 text-black' : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              BUY
            </button>
            <button
              type="button"
              onClick={() => setOrderSide('SELL')}
              className={`flex-1 py-1 rounded text-[10px] font-bold transition-colors cursor-pointer ${
                orderSide === 'SELL' ? 'bg-rose-500 text-black' : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              SELL
            </button>
          </div>

          <input
            type="number"
            placeholder="Price (NPR)"
            value={orderPrice}
            onChange={(e) => setOrderPrice(Number(e.target.value))}
            className="w-full bg-stone-950 border border-stone-800 rounded px-2 py-1 text-white text-xs focus:outline-none focus:border-sky-500 font-mono"
          />

          <input
            type="number"
            placeholder="Quantity"
            value={orderQty}
            onChange={(e) => setOrderQty(Number(e.target.value))}
            className="w-full bg-stone-950 border border-stone-800 rounded px-2 py-1 text-white text-xs focus:outline-none focus:border-sky-500 font-mono"
          />

          <button
            type="button"
            onClick={handleStageLocalPreview}
            className={`py-1 rounded font-bold text-xs font-sans transition-colors cursor-pointer ${
              orderSide === 'BUY'
                ? 'bg-emerald-500 hover:bg-emerald-400 text-black'
                : 'bg-rose-500 hover:bg-rose-400 text-white'
            }`}
          >
            Stage {orderSide}
          </button>
        </div>
      </div>

      {/* Market Impact Calculator */}
      {showImpactModal && (
        <div className="p-3 bg-stone-900/90 border border-sky-800/60 rounded-md space-y-2 text-xs font-sans">
          <div className="flex items-center justify-between pb-1 border-b border-stone-800 font-mono text-[11px]">
            <span className="font-bold text-sky-400 flex items-center gap-1">
              <Calculator className="w-3.5 h-3.5" />
              {hasOfficialDepth ? 'Live Order Book Impact Estimator' : 'Session Liquidity Impact Estimator'}
            </span>
            <button
              type="button"
              onClick={() => setShowImpactModal(false)}
              className="text-stone-400 hover:text-white cursor-pointer"
            >
              ✕
            </button>
          </div>

          <div className="flex items-center gap-3 font-mono text-xs">
            <span className="text-stone-400">Desired Order Size:</span>
            <input
              type="number"
              value={impactQty}
              onChange={(e) => setImpactQty(Number(e.target.value))}
              className="w-28 bg-stone-950 border border-stone-800 rounded px-2 py-1 text-white text-xs"
            />
            <span className="text-stone-400">shares of {stock.symbol}</span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-xs pt-1 tabular-nums">
            <div className="p-2 bg-stone-950 rounded border border-stone-800">
              <span className="text-[10px] text-stone-400">VWAP Est. Price</span>
              <div className="font-bold text-white text-xs mt-0.5">रू {impactResult.avgPrice.toFixed(1)}</div>
            </div>
            <div className="p-2 bg-stone-950 rounded border border-stone-800">
              <span className="text-[10px] text-stone-400">Filled Outlay</span>
              <div className="font-bold text-emerald-400 text-xs mt-0.5">रू {impactResult.totalCostLakhs} Lakhs</div>
            </div>
            <div className="p-2 bg-stone-950 rounded border border-stone-800">
              <span className="text-[10px] text-stone-400">vs LTP Slippage</span>
              <div className="font-bold text-amber-400 text-xs mt-0.5">±{impactResult.slippagePct}%</div>
            </div>
            <div className="p-2 bg-stone-950 rounded border border-stone-800">
              <span className="text-[10px] text-stone-400">Depth Levels</span>
              <div className="font-bold text-sky-400 text-xs mt-0.5">
                {impactResult.levelsConsumed} / {impactResult.totalLevels} Levels
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Footer Status */}
      <div className="flex items-center justify-between text-[10px] text-stone-400 pt-1 border-t border-stone-800/80">
        <span>
          {hasOfficialDepth
            ? `Official NEPSE Market Depth · Updated ${orderBook?.lastUpdated ? new Date(orderBook.lastUpdated).toLocaleTimeString() : 'Live'}`
            : `Session Floorsheet Fallback (${fallbackData.symTradesCount} prints${sessionDate ? ` · ${sessionDate}` : ''})`}
        </span>
        <span className="flex items-center gap-1 font-mono">
          Session Bias:{' '}
          <span className={fallbackData.lastTradeDir === 'BUY' ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
            {fallbackData.lastTradeDir === 'BUY' ? '↑ AT/ABOVE PREV CLOSE' : '↓ BELOW PREV CLOSE'}
          </span>
        </span>
      </div>
    </div>
  );
};
