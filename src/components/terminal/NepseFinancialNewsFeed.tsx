import React, { useState, useMemo } from 'react';
import {
  Newspaper,
  Building2,
  Search,
  RefreshCw,
  Clock,
  TrendingUp,
  Download,
  Tag,
  BookOpen
} from 'lucide-react';
import { NepseStock } from '../../data/nepseData';
import { useMacroRegulatory, useMarketSnapshot } from '../../services/marketDataService';
import type { EditorialNewsArticle } from '../../types/researchAndStrategy';
import { InAppArticleModal } from '../news/InAppArticleReader';

export interface NepseNewsItem {
  id: string;
  title: string;
  summary: string;
  source: string;
  category: 'REGULATORY' | 'DIVIDEND_AGM' | 'FINANCIALS' | 'RIGHTS_IPO' | 'MARKET_POLICY';
  symbols: string[];
  sentiment: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  publishedAt: string;
}

interface Props {
  selectedStock?: NepseStock | null;
  onSelectStock?: (stock: NepseStock) => void;
  stocks?: NepseStock[];
}

export const NepseFinancialNewsFeed: React.FC<Props> = ({
  selectedStock,
  onSelectStock,
  stocks = []
}) => {
  const macroRegulatory = useMacroRegulatory();
  const { syncNow } = useMarketSnapshot();

  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [filterBySelectedStock, setFilterBySelectedStock] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [activeReaderArticle, setActiveReaderArticle] = useState<EditorialNewsArticle | null>(null);

  const newsList = useMemo<NepseNewsItem[]>(() => {
    const items: NepseNewsItem[] = [];

    (macroRegulatory?.disclosures || []).forEach((d) => {
      const catUpper = (d.category || '').toUpperCase();
      let category: NepseNewsItem['category'] = 'FINANCIALS';
      if (catUpper.includes('DIVIDEND') || catUpper.includes('AGM')) category = 'DIVIDEND_AGM';
      else if (catUpper.includes('IPO') || catUpper.includes('RIGHT')) category = 'RIGHTS_IPO';
      else if (catUpper.includes('REGULAT') || catUpper.includes('NOTICE')) category = 'REGULATORY';

      items.push({
        id: d.id,
        title: d.title,
        summary: d.body || 'Official issuer corporate disclosure synced from NEPSE archive.',
        source: d.source || 'NEPSE Disclosures',
        category,
        symbols: d.symbol ? [d.symbol] : [],
        sentiment: 'NEUTRAL',
        publishedAt: d.publishedAt || 'Synced'
      });
    });

    (macroRegulatory?.exchangeNotices || []).forEach((n) => {
      items.push({
        id: n.id,
        title: n.title,
        summary: n.body || 'Exchange notice published on NEPSE.',
        source: n.source || 'NEPSE Official',
        category: 'REGULATORY',
        symbols: n.symbol && n.symbol !== 'NEPSE' ? [n.symbol] : [],
        sentiment: 'NEUTRAL',
        publishedAt: n.publishedAt || 'Synced'
      });
    });

    (macroRegulatory?.nrbDocuments || []).forEach((doc, idx) => {
      items.push({
        id: `nrb-${idx}-${doc.title.slice(0, 16)}`,
        title: doc.title,
        summary: `${doc.category || 'Central Bank Filing'} — ${doc.department || 'Nepal Rastra Bank'} (${doc.fileType || 'Brief'}${doc.fileSize ? `, ${doc.fileSize}` : ''})`,
        source: 'Nepal Rastra Bank (NRB)',
        category: 'MARKET_POLICY',
        symbols: [],
        sentiment: 'NEUTRAL',
        publishedAt: doc.date || 'Synced'
      });
    });

    (macroRegulatory?.upcomingIpos || []).forEach((ipo: any, idx: number) => {
      const sym = ipo.symbol || ipo.ticker || '';
      const title = ipo.companyName || ipo.title || `${sym || 'Issuer'} Primary Offering Pipeline`;
      items.push({
        id: `ipo-${idx}-${sym || idx}`,
        title,
        summary: `Issue Manager: ${ipo.issueManager || 'Registered Merchant Bank'} • Units: ${ipo.units ? Number(ipo.units).toLocaleString() : 'Filed'} • Status: ${ipo.status || 'Pipeline'}`,
        source: 'SEBON / NEPSE Pipeline',
        category: 'RIGHTS_IPO',
        symbols: sym ? [sym] : [],
        sentiment: 'BULLISH',
        publishedAt: ipo.openDate || ipo.closeDate || 'Upcoming'
      });
    });

    return items;
  }, [macroRegulatory]);

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      await syncNow();
    } finally {
      setIsRefreshing(false);
    }
  };

  const filteredNews = useMemo(() => {
    return newsList.filter((item) => {
      const matchesSearch =
        item.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
        item.summary.toLowerCase().includes(searchQuery.toLowerCase()) ||
        item.symbols.some((s) => s.toLowerCase().includes(searchQuery.toLowerCase()));

      const matchesCategory = categoryFilter === 'ALL' || item.category === categoryFilter;
      const matchesStockFilter =
        !filterBySelectedStock ||
        !selectedStock ||
        item.symbols.includes(selectedStock.symbol);

      return matchesSearch && matchesCategory && matchesStockFilter;
    });
  }, [newsList, searchQuery, categoryFilter, filterBySelectedStock, selectedStock]);

  const handleExportCSV = () => {
    const headers = ['Title', 'Source', 'Category', 'Symbols', 'Published At', 'Summary'];
    const rows = filteredNews.map((n) => [
      `"${n.title.replace(/"/g, '""')}"`,
      `"${n.source}"`,
      n.category,
      `"${n.symbols.join(', ')}"`,
      n.publishedAt,
      `"${n.summary.replace(/"/g, '""')}"`
    ]);

    const csvContent =
      'data:text/csv;charset=utf-8,' +
      [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute(
      'download',
      `nepse_regulatory_disclosures_${new Date().toISOString().slice(0, 10)}.csv`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="space-y-3 font-sans">
      {/* Header Banner */}
      <div className="flex items-center justify-between pb-2 border-b border-stone-800">
        <div className="flex items-center gap-2">
          <Newspaper className="w-4 h-4 text-sky-400" />
          <h3 className="text-xs font-bold text-white font-mono uppercase tracking-wider">
            NEPSE &amp; NRB Official Disclosures ({newsList.length})
          </h3>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            onClick={handleRefresh}
            disabled={isRefreshing}
            className="p-1.5 rounded bg-stone-900 hover:bg-stone-800 text-stone-300 transition-colors"
            title="Sync Latest Official Disclosures"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-sky-400 ${isRefreshing ? 'animate-spin' : ''}`} />
          </button>
          <button
            onClick={handleExportCSV}
            className="p-1.5 rounded bg-stone-900 hover:bg-stone-800 text-stone-300 transition-colors"
            title="Export Disclosures CSV"
          >
            <Download className="w-3.5 h-3.5 text-emerald-400" />
          </button>
        </div>
      </div>

      {/* Selected Stock Filter Bar */}
      {selectedStock && (
        <div className="p-2 bg-stone-900/60 rounded border border-stone-800/80 flex items-center justify-between text-xs font-mono">
          <div className="flex items-center gap-1.5 text-stone-300">
            <Building2 className="w-3.5 h-3.5 text-sky-400" />
            <span>Target Ticker:</span>
            <span className="font-bold text-white">{selectedStock.symbol}</span>
          </div>

          <button
            onClick={() => setFilterBySelectedStock(!filterBySelectedStock)}
            className={`px-2 py-0.5 rounded text-[11px] transition-colors whitespace-nowrap shrink-0 ${
              filterBySelectedStock
                ? 'bg-sky-500 text-black font-bold'
                : 'bg-stone-800 text-stone-400 hover:text-white'
            }`}
          >
            {filterBySelectedStock ? 'Showing Ticker Filings' : 'Filter by Ticker'}
          </button>
        </div>
      )}

      {/* Search & Category Filter */}
      <div className="space-y-2">
        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none" />
          <input
            type="text"
            placeholder="Search NEPSE disclosures & NRB filings..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-8 pr-3 py-1.5 text-xs bg-stone-900 border border-stone-700/80 rounded text-white placeholder-stone-400 focus:outline-none focus:border-sky-500 font-mono"
          />
        </div>

        <div className="flex items-center gap-1 overflow-x-auto pb-1 scrollbar-thin text-[11px] font-mono">
          {[
            { id: 'ALL', label: 'All', active: 'bg-sky-500/20 text-sky-300 border-sky-500/40' },
            { id: 'MARKET_POLICY', label: 'NRB Policy', active: 'bg-purple-500/20 text-purple-300 border-purple-500/40' },
            { id: 'REGULATORY', label: 'NEPSE Notices', active: 'bg-sky-500/20 text-sky-300 border-sky-500/40' },
            { id: 'DIVIDEND_AGM', label: 'Dividends & AGM', active: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' },
            { id: 'RIGHTS_IPO', label: 'IPO / Rights', active: 'bg-amber-500/20 text-amber-300 border-amber-500/40' },
            { id: 'FINANCIALS', label: 'Disclosures', active: 'bg-sky-500/20 text-sky-300 border-sky-500/40' }
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setCategoryFilter(tab.id)}
              className={`px-2 py-0.5 rounded shrink-0 whitespace-nowrap transition-colors border ${
                categoryFilter === tab.id
                  ? `${tab.active} font-bold`
                  : 'bg-stone-900 text-stone-400 hover:text-stone-200 border-stone-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Disclosures Stream List */}
      <div className="space-y-2.5 max-h-[520px] overflow-y-auto pr-1 no-scrollbar">
        {filteredNews.length === 0 ? (
          <div className="py-8 text-center text-stone-400 text-xs font-mono">
            {newsList.length === 0
              ? 'Synchronizing NEPSE disclosures and NRB publications...'
              : 'No disclosures matching current filter criteria'}
          </div>
        ) : (
          filteredNews.map((news) => (
            <div
              key={news.id}
              className="p-3 rounded-lg border bg-stone-900/50 border-stone-800/80 hover:bg-stone-900 transition-colors space-y-2 relative"
            >
              <div className="flex items-center justify-between text-[11px] font-mono gap-2">
                <span
                  className={`px-1.5 py-0.5 rounded font-bold uppercase truncate ${
                    news.source.includes('NEPSE')
                      ? 'bg-sky-500/20 text-sky-300 border border-sky-500/30'
                      : news.source.includes('NRB') || news.source.includes('SEBON')
                      ? 'bg-purple-500/20 text-purple-300 border border-purple-500/30'
                      : 'bg-stone-800 text-stone-300'
                  }`}
                >
                  {news.source}
                </span>

                <span className="text-stone-400 flex items-center gap-1 shrink-0">
                  <Clock className="w-3 h-3" />
                  <span>{news.publishedAt}</span>
                </span>
              </div>

              <h4 className="text-xs font-bold text-white leading-snug font-sans">
                {news.title}
              </h4>

              <p className="text-[11px] text-stone-300 leading-relaxed font-sans line-clamp-3">
                {news.summary}
              </p>

              <div className="flex items-center justify-between pt-1 border-t border-stone-800/60 text-[11px] font-mono gap-2">
                <div className="flex items-center gap-1 flex-wrap">
                  {news.symbols.length > 0 && <Tag className="w-3 h-3 text-stone-500" />}
                  {news.symbols.map((sym) => (
                    <button
                      key={sym}
                      onClick={() => {
                        if (onSelectStock && stocks.length > 0) {
                          const found = stocks.find((s) => s.symbol === sym);
                          if (found) onSelectStock(found);
                        }
                      }}
                      className="px-1.5 py-0.5 rounded bg-stone-800 hover:bg-sky-500 hover:text-black text-sky-300 font-bold transition-colors"
                    >
                      {sym}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() =>
                    setActiveReaderArticle({
                      id: news.id,
                      title: news.title,
                      summary: news.summary,
                      outletName: news.source,
                      category:
                        news.category === 'FINANCIALS'
                          ? 'CORPORATE_EARNINGS'
                          : news.category === 'RIGHTS_IPO'
                          ? 'IPO_RIGHTS'
                          : news.category,
                      sentiment: news.sentiment,
                      publishedAt: news.publishedAt,
                      symbols: news.symbols,
                      bodyParagraphs: [
                        news.summary,
                        `This filing or regulatory update was cataloged directly from ${news.source} into the in-app ledger so NEPSE investors can review the announcement details, impacted tickers, and compliance date without opening external portals.`
                      ],
                      takeaways: [
                        `Published via ${news.source} (${news.publishedAt})`,
                        news.symbols.length > 0
                          ? `Directly relates to listed issuer(s): ${news.symbols.join(', ')}`
                          : 'Applies to broader NEPSE market participants and trading rules.'
                      ]
                    })
                  }
                  className="text-sky-400 hover:text-white flex items-center gap-1 shrink-0 font-bold cursor-pointer"
                >
                  <BookOpen className="w-3 h-3" />
                  <span>Read In-App</span>
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {activeReaderArticle && (
        <InAppArticleModal
          isOpen={Boolean(activeReaderArticle)}
          onClose={() => setActiveReaderArticle(null)}
          article={activeReaderArticle}
          stocks={stocks}
          onInspectTicker={(sym) => {
            const matched = stocks.find((s) => s.symbol === sym);
            if (matched && onSelectStock) onSelectStock(matched);
          }}
        />
      )}
    </div>
  );
};
