import React, { useState, useEffect } from 'react';
import {
  Bell,
  Volume2,
  VolumeX,
  ShieldAlert,
  Zap,
  CheckCircle2,
  Sliders,
  Settings,
  X,
  Play,
  Download,
  Plus,
  Trash2,
  Radio,
  Check,
  TrendingUp,
  TrendingDown,
  Building2,
  Sparkles
} from 'lucide-react';
import { NepseStock } from '../../data/nepseData';
import { useFloorsheetData, useMarketSnapshot } from '../../services/marketDataService';
import { spatialAudio } from '../../utils/spatialAudio';
import { useEscapeToClose } from '../../hooks/useOverlayDismiss';

export interface PushNotificationToast {
  id: string;
  title: string;
  message: string;
  symbol: string;
  brokerNo: number;
  brokerName: string;
  volumeShares: number;
  amountCrores: number;
  type: 'BUY_BLOCK' | 'SELL_BLOCK' | 'CROSS_HOLDING' | 'ACCUMULATION_BURST';
  timestamp: string;
}

export interface InstitutionalAlertSettings {
  minVolumeShares: number;
  minAmountLakhs: number;
  enableBrowserPushToasts: boolean;
  enableAudioChime: boolean;
  enableTickerHighlight: boolean;
  targetBroker: number | 'ALL';
  targetSymbol: string | 'ALL';
  eventTypes: {
    buyBlock: boolean;
    sellBlock: boolean;
    crossHolding: boolean;
    accumulationBurst: boolean;
  };
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onApplySettings?: (settings: InstitutionalAlertSettings) => void;
  stocks?: NepseStock[];
}

export const InstitutionalTradeAlertMenu: React.FC<Props> = ({
  isOpen,
  onClose,
  onApplySettings,
  stocks: propStocks
}) => {
  const { stocks: snapshotStocks } = useMarketSnapshot();
  const { brokers, trades } = useFloorsheetData();
  const stocks = propStocks && propStocks.length > 0 ? propStocks : snapshotStocks;
  // Config Settings State
  const [minVolumeShares, setMinVolumeShares] = useState<number>(10000);
  const [minAmountLakhs, setMinAmountLakhs] = useState<number>(25);
  const [enableBrowserPushToasts, setEnableBrowserPushToasts] = useState<boolean>(true);
  const [enableAudioChime, setEnableAudioChime] = useState<boolean>(true);
  const [enableTickerHighlight, setEnableTickerHighlight] = useState<boolean>(true);
  const [targetBroker, setTargetBroker] = useState<number | 'ALL'>('ALL');
  const [targetSymbol, setTargetSymbol] = useState<string | 'ALL'>('ALL');
  
  const [eventTypes, setEventTypes] = useState({
    buyBlock: true,
    sellBlock: true,
    crossHolding: true,
    accumulationBurst: true,
  });

  // Simulated Active Toasts List
  const [activeToasts, setActiveToasts] = useState<PushNotificationToast[]>([]);
  const [savedSuccess, setSavedSuccess] = useState(false);

  useEscapeToClose(isOpen, onClose);

  // Preset Strategy Profiles
  const applyPreset = (type: 'whale' | 'cross' | 'broker58') => {
    if (type === 'whale') {
      setMinVolumeShares(25000);
      setMinAmountLakhs(50);
      setTargetBroker('ALL');
      setTargetSymbol('ALL');
    } else if (type === 'cross') {
      setMinVolumeShares(15000);
      setMinAmountLakhs(100);
      setTargetBroker('ALL');
      setTargetSymbol('ALL');
      setEventTypes({ buyBlock: false, sellBlock: false, crossHolding: true, accumulationBurst: true });
    } else if (type === 'broker58') {
      setMinVolumeShares(10000);
      setMinAmountLakhs(20);
      setTargetBroker(58);
      setTargetSymbol('ALL');
    }
  };

  // Test Alert Notification Preview using top active real floorsheet print
  const handleTestTriggerAlert = () => {
    spatialAudio.playTick();

    const matchingTrade = trades.find(
      (t) =>
        (targetBroker === 'ALL' || t.buyerBroker === targetBroker) &&
        (targetSymbol === 'ALL' || t.symbol === targetSymbol)
    ) || trades[0];

    const chosenBrokerNo =
      targetBroker === 'ALL' ? matchingTrade?.buyerBroker || 58 : targetBroker;
    const chosenBrokerName = brokers[chosenBrokerNo]?.name || `Broker #${chosenBrokerNo}`;
    const chosenSymbol =
      targetSymbol === 'ALL' ? matchingTrade?.symbol || stocks[0]?.symbol || 'NABIL' : targetSymbol;
    const matchedStock = stocks.find((s) => s.symbol === chosenSymbol);
    const rate = matchingTrade?.rate || matchedStock?.ltp || 0;
    const vol = matchingTrade?.quantity || Math.max(minVolumeShares, 1000);
    const amountCr = Number(((vol * rate) / 10000000).toFixed(2));

    const now = new Date();
    const timeStr = `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}:${now.getSeconds().toString().padStart(2, '0')}`;

    const newToast: PushNotificationToast = {
      id: `toast-${Date.now()}`,
      title: 'INSTITUTIONAL BLOCK TRADE PREVIEW',
      message: `Broker #${chosenBrokerNo} (${chosenBrokerName.split(' ')[0]}) · ${vol.toLocaleString()} shares in ${chosenSymbol} @ रू ${rate.toFixed(1)} (Total: रू ${amountCr} Cr)`,
      symbol: chosenSymbol,
      brokerNo: chosenBrokerNo,
      brokerName: chosenBrokerName,
      volumeShares: vol,
      amountCrores: amountCr,
      type: 'BUY_BLOCK',
      timestamp: timeStr
    };

    setActiveToasts((prev) => [newToast, ...prev.slice(0, 3)]);

    setTimeout(() => {
      setActiveToasts((prev) => prev.filter((t) => t.id !== newToast.id));
    }, 6000);
  };

  const handleSaveSettings = () => {
    const config: InstitutionalAlertSettings = {
      minVolumeShares,
      minAmountLakhs,
      enableBrowserPushToasts,
      enableAudioChime,
      enableTickerHighlight,
      targetBroker,
      targetSymbol,
      eventTypes
    };

    if (onApplySettings) onApplySettings(config);

    setSavedSuccess(true);
    setTimeout(() => setSavedSuccess(false), 2000);
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4"
      onClick={onClose}
    >
      {/* Toast Notification Container Overlay */}
      <div className="fixed top-5 right-5 z-50 space-y-2 max-w-sm pointer-events-auto">
        {activeToasts.map((toast) => (
          <div
            key={toast.id}
            className="p-3 bg-stone-950 border-2 border-emerald-500 rounded-xl shadow-2xl text-xs font-mono space-y-1.5 animate-in slide-in-from-top duration-300 relative overflow-hidden"
          >
            <div className="flex items-center justify-between">
              <span className="font-bold text-emerald-400 flex items-center gap-1.5 text-[11px]">
                <Zap className="w-3.5 h-3.5 text-amber-400 animate-pulse" />
                <span>{toast.title}</span>
              </span>
              <span className="text-[10px] text-stone-500">{toast.timestamp}</span>
            </div>

            <p className="text-stone-200 text-xs font-sans leading-snug font-medium">
              {toast.message}
            </p>

            <div className="flex items-center justify-between text-[10px] pt-1 border-t border-stone-800 text-stone-400">
              <span>Broker #{toast.brokerNo}</span>
              <span className="font-bold text-white">रू {toast.amountCrores} Crores</span>
              <button
                onClick={() => setActiveToasts((prev) => prev.filter((t) => t.id !== toast.id))}
                className="text-stone-500 hover:text-white underline"
              >
                Dismiss
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* Main Settings Modal Card */}
      <div
        className="bg-stone-950 border border-stone-800 rounded-2xl w-full max-w-2xl max-h-[90vh] shadow-2xl flex flex-col overflow-hidden text-stone-200 font-sans"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="shrink-0 sticky top-0 z-10 px-6 py-4 bg-stone-950/95 backdrop-blur-sm flex items-start justify-between border-b border-stone-800">
          <div>
            <div className="flex items-center gap-2">
              <div className="p-2 rounded-xl bg-amber-500/20 text-amber-400 border border-amber-500/30">
                <Bell className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-white tracking-wide">
                  Institutional Trade Alert Configuration
                </h2>
                <span className="text-xs text-stone-400 font-mono">
                  Configure push-style notifications & audio alerts for high-volume block orders
                </span>
              </div>
            </div>
          </div>

          <button
            onClick={onClose}
            aria-label="Close trade alert configuration"
            className="p-1.5 rounded-lg bg-stone-900 border border-stone-800 hover:bg-stone-800 text-stone-300 hover:text-white transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">

        {/* Strategy Presets */}
        <div className="space-y-2">
          <span className="text-xs font-mono font-bold text-stone-400 uppercase tracking-wider block">
            Quick Strategy Presets
          </span>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <button
              onClick={() => applyPreset('whale')}
              className="p-3 bg-stone-900/60 hover:bg-stone-900 border border-stone-800 rounded-xl text-left transition-colors font-mono space-y-1"
            >
              <div className="text-xs font-bold text-emerald-400 flex items-center gap-1">
                <Zap className="w-3.5 h-3.5" />
                <span>Whale Accumulation</span>
              </div>
              <p className="text-[11px] text-stone-400 font-sans">
                &ge; 25,000 shares &amp; &ge; NPR 50 Lakhs
              </p>
            </button>

            <button
              onClick={() => applyPreset('cross')}
              className="p-3 bg-stone-900/60 hover:bg-stone-900 border border-stone-800 rounded-xl text-left transition-colors font-mono space-y-1"
            >
              <div className="text-xs font-bold text-sky-400 flex items-center gap-1">
                <Building2 className="w-3.5 h-3.5" />
                <span>Cross-Holding Move</span>
              </div>
              <p className="text-[11px] text-stone-400 font-sans">
                &ge; NPR 1 Crore Institutional Crosses
              </p>
            </button>

            <button
              onClick={() => applyPreset('broker58')}
              className="p-3 bg-stone-900/60 hover:bg-stone-900 border border-stone-800 rounded-xl text-left transition-colors font-mono space-y-1"
            >
              <div className="text-xs font-bold text-amber-400 flex items-center gap-1">
                <ShieldAlert className="w-3.5 h-3.5" />
                <span>Broker #58 (Naasa) Focus</span>
              </div>
              <p className="text-[11px] text-stone-400 font-sans">
                Target Broker #58 floor moves
              </p>
            </button>
          </div>
        </div>

        {/* Volume & Value Thresholds */}
        <div className="p-4 bg-stone-900/40 rounded-xl border border-stone-800 space-y-4 font-mono">
          <h4 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-2">
            <Sliders className="w-4 h-4 text-sky-400" />
            <span>Block Volume &amp; Value Thresholds</span>
          </h4>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="text-xs text-stone-400 block mb-1.5">
                Minimum Volume Threshold (Shares):
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  step="1000"
                  min="1000"
                  max="500000"
                  value={minVolumeShares}
                  onChange={(e) => setMinVolumeShares(Number(e.target.value))}
                  className="w-full bg-stone-950 border border-stone-800 rounded-lg p-2 text-sm text-white font-bold focus:outline-none focus:border-sky-500"
                />
                <span className="text-xs text-stone-400">shares</span>
              </div>
            </div>

            <div>
              <label className="text-xs text-stone-400 block mb-1.5">
                Minimum Rupee Value (Lakhs NPR):
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  step="5"
                  min="5"
                  max="1000"
                  value={minAmountLakhs}
                  onChange={(e) => setMinAmountLakhs(Number(e.target.value))}
                  className="w-full bg-stone-950 border border-stone-800 rounded-lg p-2 text-sm text-white font-bold focus:outline-none focus:border-sky-500"
                />
                <span className="text-xs text-stone-400">Lakhs</span>
              </div>
            </div>
          </div>
        </div>

        {/* Target Broker & Ticker Scope */}
        <div className="p-4 bg-stone-900/40 rounded-xl border border-stone-800 space-y-3 font-mono">
          <h4 className="text-xs font-bold text-white uppercase tracking-wider">
            Target Scope Filters
          </h4>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <span className="text-stone-400 block mb-1">Target Broker Desk:</span>
              <select
                value={targetBroker}
                onChange={(e) => setTargetBroker(e.target.value === 'ALL' ? 'ALL' : Number(e.target.value))}
                className="w-full bg-stone-950 border border-stone-800 rounded-lg p-2 text-stone-200 focus:outline-none"
              >
                <option value="ALL">All NEPSE Brokers ({Object.keys(brokers).length})</option>
                {Object.values(brokers)
                  .sort((a, b) => a.brokerNo - b.brokerNo)
                  .map((b) => (
                    <option key={b.brokerNo} value={b.brokerNo}>
                      Broker #{b.brokerNo} ({b.name})
                    </option>
                  ))}
              </select>
            </div>

            <div>
              <span className="text-stone-400 block mb-1">Target Stock Ticker:</span>
              <select
                value={targetSymbol}
                onChange={(e) => setTargetSymbol(e.target.value)}
                className="w-full bg-stone-950 border border-stone-800 rounded-lg p-2 text-stone-200 focus:outline-none"
              >
                <option value="ALL">All Listed Tickers ({stocks.length})</option>
                {stocks.slice(0, 50).map((s) => (
                  <option key={s.symbol} value={s.symbol}>
                    {s.symbol} - {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Alert Notification Channels */}
        <div className="p-4 bg-stone-900/40 rounded-xl border border-stone-800 space-y-3">
          <h4 className="text-xs font-bold text-white font-mono uppercase tracking-wider">
            Notification Delivery Channels
          </h4>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <label className="p-3 bg-stone-950 border border-stone-800 rounded-xl flex items-center justify-between cursor-pointer">
              <span className="font-medium text-stone-300">Push Toasts</span>
              <input
                type="checkbox"
                checked={enableBrowserPushToasts}
                onChange={(e) => setEnableBrowserPushToasts(e.target.checked)}
                className="w-4 h-4 rounded accent-emerald-500 cursor-pointer"
              />
            </label>

            <label className="p-3 bg-stone-950 border border-stone-800 rounded-xl flex items-center justify-between cursor-pointer">
              <span className="font-medium text-stone-300">Audio Chime</span>
              <input
                type="checkbox"
                checked={enableAudioChime}
                onChange={(e) => setEnableAudioChime(e.target.checked)}
                className="w-4 h-4 rounded accent-emerald-500 cursor-pointer"
              />
            </label>

            <label className="p-3 bg-stone-950 border border-stone-800 rounded-xl flex items-center justify-between cursor-pointer">
              <span className="font-medium text-stone-300">Ticker Highlight</span>
              <input
                type="checkbox"
                checked={enableTickerHighlight}
                onChange={(e) => setEnableTickerHighlight(e.target.checked)}
                className="w-4 h-4 rounded accent-emerald-500 cursor-pointer"
              />
            </label>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="pt-2 border-t border-stone-800 flex items-center justify-between">
          <button
            onClick={handleTestTriggerAlert}
            className="px-3.5 py-2 rounded-xl bg-stone-900 hover:bg-stone-800 border border-stone-700 text-amber-300 text-xs font-mono font-bold flex items-center gap-1.5 transition-colors"
          >
            <Play className="w-3.5 h-3.5" />
            <span>Test Trigger Push Alert</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-stone-900 hover:bg-stone-800 text-stone-400 hover:text-white text-xs font-medium transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={handleSaveSettings}
              className="px-5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs flex items-center gap-1.5 transition-colors shadow-sm font-mono"
            >
              {savedSuccess ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-black" />
                  <span>Alert Rules Saved!</span>
                </>
              ) : (
                <span>Save Alert Rules</span>
              )}
            </button>
          </div>
        </div>
        </div>
      </div>
    </div>
  );
};
