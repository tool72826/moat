import React from 'react';
import {
  Newspaper,
  Calendar,
  TrendingUp,
  TrendingDown,
  Minus,
  CheckCircle2,
  CandlestickChart,
  Building2,
  X,
  ShieldCheck
} from 'lucide-react';
import type { EditorialNewsArticle } from '../../types/researchAndStrategy';
import type { NepseStock } from '../../data/nepseData';
import { useEscapeToClose } from '../../hooks/useOverlayDismiss';

interface ReaderProps {
  article: EditorialNewsArticle;
  stocks?: NepseStock[];
  onInspectTicker?: (symbol: string) => void;
  onOpenChart?: (symbol: string) => void;
}

const CATEGORY_LABEL: Record<string, string> = {
  MARKET_POLICY: 'NRB & Macro Policy',
  CORPORATE_EARNINGS: 'Corporate Earnings',
  PROJECTS_CAPEX: 'Projects & Capex',
  DIVIDEND_AGM: 'Dividends & AGM',
  IPO_RIGHTS: 'IPO & Rights',
  SECTOR_TREND: 'Sector & Market',
  REGULATORY: 'NEPSE Regulatory'
};

export const InAppArticleReader: React.FC<ReaderProps> = ({
  article,
  stocks = [],
  onInspectTicker,
  onOpenChart
}) => {
  const SentimentIcon =
    article.sentiment === 'BULLISH'
      ? TrendingUp
      : article.sentiment === 'BEARISH'
      ? TrendingDown
      : Minus;

  return (
    <article className="max-w-2xl mx-auto py-4 px-2 sm:px-4 space-y-6 font-sans text-stone-200 select-text">
      {/* Kicker & Outlet Citation Attribution */}
      <header className="space-y-3 pb-4 border-b border-stone-800">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
          <div className="flex items-center gap-2 flex-wrap text-stone-400">
            <span className="text-sky-300 font-semibold">{article.outletName}</span>
            <span aria-hidden="true">·</span>
            <span>{CATEGORY_LABEL[article.category] || article.category}</span>
          </div>

          <div className="flex items-center gap-2.5 text-stone-400 tabular-nums">
            {typeof article.trustScore === 'number' && (
              <>
                <span className="flex items-center gap-1 text-emerald-400 font-semibold">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Trust {article.trustScore}/100</span>
                </span>
                <span aria-hidden="true">·</span>
              </>
            )}
            <span className="flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5 text-stone-500" />
              <span>{article.publishedAt}</span>
            </span>
            <span aria-hidden="true">·</span>
            <span
              className={`font-semibold flex items-center gap-1 ${
                article.sentiment === 'BULLISH'
                  ? 'text-emerald-400'
                  : article.sentiment === 'BEARISH'
                  ? 'text-rose-400'
                  : 'text-stone-300'
              }`}
            >
              <SentimentIcon className="w-3.5 h-3.5" />
              <span>{article.sentiment}</span>
            </span>
          </div>
        </div>

        <h1 className="text-xl sm:text-2xl font-display font-bold text-white leading-snug tracking-tight">
          {article.title}
        </h1>

        <p className="text-sm text-stone-300 leading-relaxed font-medium pt-1">
          {article.summary}
        </p>
      </header>

      {/* Editorial Multi-Paragraph Reading Column */}
      <div className="space-y-4 text-[15px] leading-[1.78] text-stone-200">
        {(article.bodyParagraphs && article.bodyParagraphs.length > 0
          ? article.bodyParagraphs
          : [article.summary]
        ).map((para, idx) => (
          <p
            key={idx}
            className={
              idx === 0
                ? 'first-letter:text-3xl first-letter:font-display first-letter:font-bold first-letter:text-sky-300 first-letter:mr-1.5'
                : ''
            }
          >
            {para}
          </p>
        ))}
      </div>

      {/* Key Investor Takeaways */}
      {article.takeaways && article.takeaways.length > 0 && (
        <section className="p-4 rounded-xl bg-stone-900/70 border border-stone-800 space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-sky-400 font-bold">
            <ShieldCheck className="w-4 h-4" />
            <span>Key Investor Takeaways</span>
          </div>
          <ul className="space-y-2">
            {article.takeaways.map((point, idx) => (
              <li key={idx} className="flex items-start gap-2 text-xs sm:text-sm text-stone-200 leading-relaxed">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <span>{point}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Referenced Tickers & In-App Navigation */}
      {article.symbols && article.symbols.length > 0 && (
        <section className="pt-3 border-t border-stone-800 space-y-2.5">
          <div className="text-[11px] font-mono uppercase tracking-wider text-stone-400">
            Referenced NEPSE Companies
          </div>
          <div className="flex flex-wrap gap-2">
            {article.symbols.map((sym) => {
              const matched = stocks.find((s) => s.symbol === sym);
              return (
                <div
                  key={sym}
                  className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-stone-900 border border-stone-800 text-xs font-mono"
                >
                  <span className="font-bold text-white">{sym}</span>
                  {matched && (
                    <span className="text-stone-400 tabular-nums">
                      रू {matched.ltp.toFixed(1)}{' '}
                      <span className={matched.changePercent >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                        ({matched.changePercent >= 0 ? '+' : ''}{matched.changePercent.toFixed(2)}%)
                      </span>
                    </span>
                  )}
                  {onInspectTicker && (
                    <button
                      type="button"
                      onClick={() => onInspectTicker(sym)}
                      className="px-2 py-0.5 rounded bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/30 text-[10px] flex items-center gap-1 cursor-pointer transition-colors"
                    >
                      <Building2 className="w-3 h-3" />
                      <span>Dossier</span>
                    </button>
                  )}
                  {onOpenChart && (
                    <button
                      type="button"
                      onClick={() => onOpenChart(sym)}
                      className="px-2 py-0.5 rounded bg-stone-800 hover:bg-stone-700 text-stone-200 text-[10px] flex items-center gap-1 cursor-pointer transition-colors"
                    >
                      <CandlestickChart className="w-3 h-3 text-amber-400" />
                      <span>Chart</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Self-Contained Citation Footer (No External Links) */}
      <footer className="pt-3 border-t border-stone-800/80 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-stone-400">
        <span className="flex items-center gap-1.5">
          <Newspaper className="w-3.5 h-3.5 text-stone-500" />
          <span>Source Attribution: <strong className="text-stone-200">{article.outletName}</strong></span>
        </span>
        <span>In-App Editorial Reader · Verified Citation Only</span>
      </footer>
    </article>
  );
};

interface ModalProps extends ReaderProps {
  isOpen: boolean;
  onClose: () => void;
}

export const InAppArticleModal: React.FC<ModalProps> = ({
  isOpen,
  onClose,
  article,
  stocks,
  onInspectTicker,
  onOpenChart
}) => {
  useEscapeToClose(isOpen, onClose);
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[80] bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={article.title}
    >
      <div
        className="w-full max-w-3xl max-h-[88vh] bg-stone-950 border border-stone-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="shrink-0 px-5 py-3 bg-stone-900/90 border-b border-stone-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-mono text-stone-300 truncate">
            <Newspaper className="w-4 h-4 text-sky-400 shrink-0" />
            <span className="font-bold text-white truncate">{article.outletName}</span>
            <span className="text-stone-500">·</span>
            <span className="text-stone-400 shrink-0">{article.publishedAt}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close article reader"
            className="p-1.5 rounded-lg bg-stone-800 hover:bg-stone-700 text-stone-300 hover:text-white border border-stone-700 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-6 no-scrollbar">
          <InAppArticleReader
            article={article}
            stocks={stocks}
            onInspectTicker={(sym) => {
              onClose();
              onInspectTicker?.(sym);
            }}
            onOpenChart={(sym) => {
              onClose();
              onOpenChart?.(sym);
            }}
          />
        </div>
      </div>
    </div>
  );
};
