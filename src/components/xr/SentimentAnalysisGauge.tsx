import React, { useState } from 'react';
import {
  TrendingUp,
  TrendingDown,
  Minus,
  Sparkles,
  Newspaper,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  ShieldCheck,
  Info,
  Clock
} from 'lucide-react';
import { NepseStock } from '../../data/nepseData';
import { computeStockSentiment, StockSentimentProfile, NewsHeadlineItem } from '../../utils/sentimentAnalysis';
import { useMacroRegulatory } from '../../services/marketDataService';

interface Props {
  stock: NepseStock;
}

export const SentimentAnalysisGauge: React.FC<Props> = ({ stock }) => {
  const [showAllHeadlines, setShowAllHeadlines] = useState(false);
  const [selectedHeadline, setSelectedHeadline] = useState<NewsHeadlineItem | null>(null);
  const macroRegulatory = useMacroRegulatory();

  const realDisclosures = [
    ...(macroRegulatory?.disclosures || []),
    ...(macroRegulatory?.exchangeNotices || [])
  ];
  const sentimentProfile: StockSentimentProfile = computeStockSentiment(stock, realDisclosures);
  const {
    overallScore,
    verdictLabel,
    color,
    confidencePercent,
    bullishCount,
    bearishCount,
    neutralCount,
    headlines,
    narrativeSummary
  } = sentimentProfile;

  // Semicircular SVG Gauge Calculations
  // Angle runs from -90 degrees (0 score / extreme bearish) to +90 degrees (100 score / extreme bullish)
  const angle = -90 + (overallScore / 100) * 180;
  const needleRadians = (angle * Math.PI) / 180;
  const gaugeRadius = 72;
  const cx = 100;
  const cy = 95;
  const needleLength = 54;
  const needleX = cx + needleLength * Math.sin(needleRadians);
  const needleY = cy - needleLength * Math.cos(needleRadians);

  const displayedHeadlines = showAllHeadlines ? headlines : headlines.slice(0, 3);

  return (
    <div className="bg-stone-900/60 border border-stone-800 rounded-xl p-4 space-y-3.5 font-mono text-xs">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-stone-800/80 pb-2.5">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
            <Newspaper className="w-4 h-4" />
          </div>
          <div>
            <h4 className="text-sm font-bold text-white font-sans flex items-center gap-1.5">
              <span>News Sentiment Analysis</span>
              <span className="text-[10px] font-normal text-stone-400 font-mono">
                (Media & Disclosures)
              </span>
            </h4>
            <span className="text-[10px] text-stone-500 block">
              Natural language parsing across audited filings & financial media
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 text-[11px]">
          <span className="px-2 py-0.5 rounded bg-stone-950 border border-stone-800 text-stone-400">
            Confidence: <strong className="text-stone-200">{confidencePercent}%</strong>
          </span>
        </div>
      </div>

      {/* Main Gauge & Score Display Card */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5 items-center p-3 rounded-lg bg-stone-950/70 border border-stone-800/70">
        {/* SVG Semicircle Gauge */}
        <div className="md:col-span-5 flex flex-col items-center justify-center">
          <div className="relative w-48 h-28 flex items-center justify-center">
            <svg viewBox="0 0 200 115" className="w-full h-full overflow-visible">
              <defs>
                <linearGradient id="gaugeGradient" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#ef4444" />
                  <stop offset="35%" stopColor="#f87171" />
                  <stop offset="50%" stopColor="#f59e0b" />
                  <stop offset="65%" stopColor="#34d399" />
                  <stop offset="100%" stopColor="#10b981" />
                </linearGradient>
                <filter id="glowNeedle" x="-20%" y="-20%" width="140%" height="140%">
                  <feDropShadow dx="0" dy="0" stdDeviation="2" floodColor="#ffffff" floodOpacity="0.4" />
                </filter>
              </defs>

              {/* Gauge Background Track */}
              <path
                d="M 28 95 A 72 72 0 0 1 172 95"
                fill="none"
                stroke="#1f2937"
                strokeWidth="14"
                strokeLinecap="round"
              />

              {/* Gradient Arc */}
              <path
                d="M 28 95 A 72 72 0 0 1 172 95"
                fill="none"
                stroke="url(#gaugeGradient)"
                strokeWidth="11"
                strokeLinecap="round"
                opacity="0.85"
              />

              {/* Center Pivot Point */}
              <circle cx={cx} cy={cy} r="6" fill="#38bdf8" />
              <circle cx={cx} cy={cy} r="3" fill="#ffffff" />

              {/* Needle Pointer */}
              <line
                x1={cx}
                y1={cy}
                x2={needleX}
                y2={needleY}
                stroke="#ffffff"
                strokeWidth="2.5"
                strokeLinecap="round"
                filter="url(#glowNeedle)"
              />

              {/* Min/Max Text Labels */}
              <text x="24" y="112" fill="#ef4444" fontSize="9" fontWeight="bold" textAnchor="middle" fontFamily="monospace">
                BEAR
              </text>
              <text x="100" y="70" fill="#f59e0b" fontSize="8" textAnchor="middle" fontFamily="monospace">
                50 (NEUTRAL)
              </text>
              <text x="176" y="112" fill="#10b981" fontSize="9" fontWeight="bold" textAnchor="middle" fontFamily="monospace">
                BULL
              </text>
            </svg>
          </div>

          <div className="text-center mt-[-4px]">
            <span className="text-[10px] text-stone-500 uppercase tracking-wider block">
              Sentiment Index
            </span>
            <div className="flex items-center justify-center gap-1.5">
              <span className="text-2xl font-bold font-mono text-white tabular-nums">
                {overallScore}
              </span>
              <span className="text-stone-500 text-xs">/ 100</span>
            </div>
          </div>
        </div>

        {/* Verdict & Distribution Details */}
        <div className="md:col-span-7 flex flex-col justify-between space-y-2.5">
          <div>
            <span className="text-[10px] text-stone-400 uppercase tracking-wider block">
              Market Sentiment Verdict
            </span>
            <div
              className="text-sm font-bold font-sans mt-0.5 flex items-center gap-1.5"
              style={{ color }}
            >
              {overallScore >= 60 ? (
                <TrendingUp className="w-4 h-4 text-emerald-400" />
              ) : overallScore <= 45 ? (
                <TrendingDown className="w-4 h-4 text-rose-400" />
              ) : (
                <Minus className="w-4 h-4 text-amber-400" />
              )}
              <span>{verdictLabel}</span>
            </div>
          </div>

          <p className="text-[11px] text-stone-300 font-sans leading-relaxed line-clamp-3">
            {narrativeSummary}
          </p>

          {/* Headline Sentiment Distribution Pills */}
          <div className="grid grid-cols-3 gap-1.5 text-center text-[10px] pt-1 border-t border-stone-800/80">
            <div className="p-1.5 rounded bg-emerald-500/10 border border-emerald-500/30">
              <span className="text-emerald-400 font-bold block text-xs tabular-nums">
                {bullishCount}
              </span>
              <span className="text-emerald-300/80 text-[9px] uppercase">Bullish</span>
            </div>
            <div className="p-1.5 rounded bg-amber-500/10 border border-amber-500/30">
              <span className="text-amber-400 font-bold block text-xs tabular-nums">
                {neutralCount}
              </span>
              <span className="text-amber-300/80 text-[9px] uppercase">Neutral</span>
            </div>
            <div className="p-1.5 rounded bg-rose-500/10 border border-rose-500/30">
              <span className="text-rose-400 font-bold block text-xs tabular-nums">
                {bearishCount}
              </span>
              <span className="text-rose-300/80 text-[9px] uppercase">Bearish</span>
            </div>
          </div>
        </div>
      </div>

      {/* Parsed Headlines List */}
      <div className="space-y-2">
        <div className="flex items-center justify-between text-[11px] text-stone-400">
          <span className="font-bold text-stone-300 uppercase tracking-wider flex items-center gap-1">
            <Clock className="w-3 h-3 text-sky-400" />
            <span>Synchronized NEPSE Disclosures ({headlines.length})</span>
          </span>
          {headlines.length > 3 && (
            <button
              onClick={() => setShowAllHeadlines(!showAllHeadlines)}
              className="text-sky-400 hover:text-sky-300 flex items-center gap-1 transition-colors"
            >
              <span>{showAllHeadlines ? 'Show Less' : `View All (${headlines.length})`}</span>
              {showAllHeadlines ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </button>
          )}
        </div>

        <div className="space-y-2">
          {displayedHeadlines.length === 0 && (
            <div className="p-3 rounded-lg bg-stone-950/50 border border-stone-800/80 text-[11px] text-stone-400 font-sans">
              No recent NEPSE corporate disclosures or exchange notices found for {stock.symbol} in the current sync feed.
            </div>
          )}
          {displayedHeadlines.map((h) => {
            const isSelected = selectedHeadline?.id === h.id;
            return (
              <div
                key={h.id}
                onClick={() => setSelectedHeadline(isSelected ? null : h)}
                className={`p-2.5 rounded-lg border transition-all cursor-pointer ${
                  isSelected
                    ? 'bg-stone-900 border-sky-500/50 shadow-md ring-1 ring-sky-500/20'
                    : 'bg-stone-950/60 hover:bg-stone-900/60 border-stone-800/80'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex-1 min-w-0">
                    <p className="text-xs text-stone-200 font-sans leading-snug line-clamp-2">
                      {h.headline}
                    </p>
                    <div className="flex flex-wrap items-center gap-2 mt-1.5 text-[10px] text-stone-500">
                      <span className="text-sky-400 font-bold">{h.source}</span>
                      <span>•</span>
                      <span>{h.date}</span>
                      <span>•</span>
                      <span className="px-1.5 py-0.2 rounded bg-stone-900 text-stone-400 border border-stone-800 uppercase text-[9px]">
                        {h.category}
                      </span>
                    </div>
                  </div>

                  {/* Sentiment Score Tag */}
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-bold shrink-0 tracking-wider tabular-nums ${
                      h.sentiment === 'BULLISH'
                        ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                        : h.sentiment === 'BEARISH'
                        ? 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
                        : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                    }`}
                  >
                    {h.score > 0 ? `+${h.score.toFixed(2)}` : h.score.toFixed(2)} {h.sentiment}
                  </span>
                </div>

                {/* Expanded Snippet Detail */}
                {isSelected && (
                  <div className="mt-2 pt-2 border-t border-stone-800/80 text-[11px] text-stone-300 font-sans leading-relaxed animate-in fade-in duration-150">
                    {h.snippet}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
