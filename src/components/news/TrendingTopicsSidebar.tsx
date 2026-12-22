import React from 'react';
import { Flame, TrendingUp, TrendingDown, Minus, X, ArrowUpRight } from 'lucide-react';
import type { TrendingTopicItem } from '../../types/researchAndStrategy';

interface Props {
  topics: TrendingTopicItem[];
  selectedTopicId: string | null;
  onSelectTopic: (topicId: string | null) => void;
  onInspectTicker: (symbol: string) => void;
}

export const TrendingTopicsSidebar: React.FC<Props> = ({
  topics,
  selectedTopicId,
  onSelectTopic,
  onInspectTicker
}) => {
  const activeTopic =
    topics.find((t) => t.id === selectedTopicId) || topics[0] || null;

  return (
    <aside
      aria-label="Trending NEPSE Topics"
      className="rounded-xl border border-stone-800 bg-stone-950/90 overflow-hidden flex flex-col"
    >
      <div className="px-4 py-2.5 bg-stone-900/80 border-b border-stone-800 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Flame className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <h3 className="text-xs font-semibold text-white truncate">
            Trending NEPSE Themes
          </h3>
        </div>
        {selectedTopicId ? (
          <button
            type="button"
            onClick={() => onSelectTopic(null)}
            className="text-[10px] font-mono text-amber-300 hover:text-white flex items-center gap-0.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <X className="w-3 h-3" />
            <span>Clear</span>
          </button>
        ) : (
          <span className="text-[10px] font-mono text-stone-400 tabular-nums whitespace-nowrap shrink-0">
            {topics.length} themes
          </span>
        )}
      </div>

      <div className="p-3.5 space-y-3.5">
        {topics.length === 0 ? (
          <div className="py-8 text-center text-xs font-mono text-stone-500">
            No trending themes extracted yet. Run a discovery sweep to index current NEPSE topics.
          </div>
        ) : (
          <>
            {/* Interactive Tag Cloud */}
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Trending market topic tags">
              {topics.map((topic) => {
                const isSelected = selectedTopicId === topic.id;
                const isHighMomentum = topic.momentumScore >= 72;
                const SentIcon =
                  topic.dominantSentiment === 'BULLISH'
                    ? TrendingUp
                    : topic.dominantSentiment === 'BEARISH'
                    ? TrendingDown
                    : Minus;
                const sentColor =
                  topic.dominantSentiment === 'BULLISH'
                    ? 'text-emerald-400'
                    : topic.dominantSentiment === 'BEARISH'
                    ? 'text-rose-400'
                    : 'text-amber-300';

                return (
                  <button
                    key={topic.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => onSelectTopic(isSelected ? null : topic.id)}
                    title={`${topic.label} · Momentum ${topic.momentumScore}/100 · ${topic.mentionCount} mentions`}
                    className={`px-2.5 py-1.5 rounded-lg border font-mono transition-colors cursor-pointer inline-flex items-center gap-1.5 text-left ${
                      isHighMomentum ? 'text-xs font-semibold' : 'text-[11px] font-medium'
                    } ${
                      isSelected
                        ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                        : 'bg-stone-900/90 border-stone-800 text-stone-300 hover:border-stone-700 hover:text-white'
                    }`}
                  >
                    <SentIcon className={`w-3 h-3 shrink-0 ${sentColor}`} />
                    <span>{topic.label}</span>
                    <span className="text-[10px] text-stone-500 tabular-nums">
                      ({topic.mentionCount})
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Highlighted Theme Breakdown */}
            {activeTopic && (
              <div className="pt-3 border-t border-stone-800/80 space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                  <span className="text-stone-400 uppercase tracking-wider text-[10px]">
                    {selectedTopicId ? 'Active Filter Theme' : 'Top Market Catalyst'}
                  </span>
                  <span className="text-amber-300 font-bold tabular-nums">
                    Score {activeTopic.momentumScore}/100
                  </span>
                </div>

                <div className="h-1.5 w-full rounded-full bg-stone-900 overflow-hidden">
                  <div
                    className={
                      activeTopic.dominantSentiment === 'BULLISH'
                        ? 'h-full bg-emerald-500'
                        : activeTopic.dominantSentiment === 'BEARISH'
                        ? 'h-full bg-rose-500'
                        : 'h-full bg-amber-400'
                    }
                    style={{ width: `${Math.max(12, activeTopic.momentumScore)}%` }}
                  />
                </div>

                <p className="text-xs text-stone-300 leading-snug line-clamp-2">
                  {activeTopic.sampleHeadline}
                </p>

                {activeTopic.relatedSymbols.length > 0 && (
                  <div className="space-y-1.5 pt-0.5">
                    <div className="text-[10px] font-mono text-stone-500 uppercase tracking-wider">
                      Linked NEPSE Tickers
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {activeTopic.relatedSymbols.map((sym) => (
                        <button
                          key={sym}
                          type="button"
                          onClick={() => onInspectTicker(sym)}
                          className="px-2 py-1 rounded bg-stone-900 hover:bg-stone-800 border border-stone-800 hover:border-sky-500/50 text-[11px] font-mono text-sky-300 inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <span className="font-bold">{sym}</span>
                          <ArrowUpRight className="w-3 h-3 text-stone-500" />
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
};
