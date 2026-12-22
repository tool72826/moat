import React, { useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Newspaper,
  Search,
  RefreshCw,
  Clock,
  TrendingUp,
  TrendingDown,
  Minus,
  Loader2,
  AlertCircle,
  Video,
  ShieldCheck,
  ShieldAlert,
  ScrollText,
  Sparkles,
  Headphones,
  UserCheck,
  Upload,
  Compass,
  BookOpen,
  GitBranch
} from 'lucide-react';
import type { NepseStock } from '../../data/nepseData';
import type {
  AgmVideoSummary,
  CommunityUploadVideo,
  CorporatePublication,
  EditorialNewsArticle,
  MarketNewsFeedPayload,
  MediaEngineStatus,
  PodcastAudioBrief,
  TickerSentimentTrend,
  TrendingTopicItem,
  VettedVideoBriefing,
  VettingVerdict
} from '../../types/researchAndStrategy';
import {
  fetchMarketNewsFeed,
  fetchMediaEngineStatus,
  triggerMediaEngineSweep,
  vetTickerMedia
} from '../../services/researchClient';
import {
  deleteCommunityVideoFromCloud,
  readCommunityVideosFromCloud,
  reportCommunityVideoToCloud,
  subscribeAuthUser
} from '../../lib/firebase';
import { InAppArticleReader } from './InAppArticleReader';
import {
  AgmVideoSummaryReader,
  CommunityUploadReader,
  PodcastAudioReader,
  PublicationInAppReader,
  VERDICT_META,
  VettedYouTubeReader
} from './MediaIntelligenceReader';
import { CommunityVideoUploadPanel } from './CommunityVideoUploadPanel';
import { BroadcastWatchPortal } from './BroadcastWatchPortal';
import { TickerSentimentSparkline } from './TickerSentimentSparkline';
import { TrendingTopicsSidebar } from './TrendingTopicsSidebar';
import {
  fetchVerifiedDiscoveries,
  triggerDataFinderSweep
} from '../../services/intelligenceCoreService';
import type {
  DataFinderSummaryStats,
  VerifiedMarketDiscovery
} from '../../types/intelligenceCore';
import { useDeepDive } from '../../context/DeepDiveContext';

interface Props {
  stocks: NepseStock[];
  onInspectTicker: (symbol: string) => void;
  onOpenChart: (symbol: string) => void;
}

type UnifiedFeedItem =
  | {
      kind: 'ARTICLE';
      id: string;
      title: string;
      summary: string;
      sourceLabel: string;
      dateLabel: string;
      symbols: string[];
      article: EditorialNewsArticle;
    }
  | {
      kind: 'AGM_VIDEO';
      id: string;
      title: string;
      summary: string;
      sourceLabel: string;
      dateLabel: string;
      symbols: string[];
      agm: AgmVideoSummary;
    }
  | {
      kind: 'VETTED_YOUTUBE';
      id: string;
      title: string;
      summary: string;
      sourceLabel: string;
      dateLabel: string;
      symbols: string[];
      video: VettedVideoBriefing;
    }
  | {
      kind: 'PODCAST';
      id: string;
      title: string;
      summary: string;
      sourceLabel: string;
      dateLabel: string;
      symbols: string[];
      podcast: PodcastAudioBrief;
    }
  | {
      kind: 'COMMUNITY_UPLOAD';
      id: string;
      title: string;
      summary: string;
      sourceLabel: string;
      dateLabel: string;
      symbols: string[];
      upload: CommunityUploadVideo;
    }
  | {
      kind: 'PUBLICATION';
      id: string;
      title: string;
      summary: string;
      sourceLabel: string;
      dateLabel: string;
      symbols: string[];
      publication: CorporatePublication;
    };

const CATEGORY_TABS = [
  { id: 'ALL', label: 'All Coverage' },
  { id: 'AI_VIDEO_NEWS', label: 'AI Video News' },
  { id: 'AGM_VIDEOS', label: 'AGM Videos & Summaries' },
  { id: 'MARKET_VIDEOS', label: 'Verified Market Videos' },
  { id: 'PODCASTS_AUDIO', label: 'Podcasts & Audio' },
  { id: 'COMMUNITY_UPLOADS', label: 'Community Uploads' },
  { id: 'NEWSLETTERS', label: 'Newsletters' },
  { id: 'OFFICIAL_NOTICES', label: 'Official Notices' },
  { id: 'PROJECTS_CAPEX', label: 'Projects & Capex' },
  { id: 'CORPORATE_EARNINGS', label: 'Earnings' },
  { id: 'MARKET_POLICY', label: 'NRB & Policy' }
] as const;

export const NepseNewsWorkspace: React.FC<Props> = ({
  stocks,
  onInspectTicker,
  onOpenChart
}) => {
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [articles, setArticles] = useState<EditorialNewsArticle[]>([]);
  const [agmBriefings, setAgmBriefings] = useState<AgmVideoSummary[]>([]);
  const [vettedVideos, setVettedVideos] = useState<VettedVideoBriefing[]>([]);
  const [podcasts, setPodcasts] = useState<PodcastAudioBrief[]>([]);
  const [communityUploads, setCommunityUploads] = useState<CommunityUploadVideo[]>([]);
  const [publications, setPublications] = useState<CorporatePublication[]>([]);
  const [trendingTopics, setTrendingTopics] = useState<TrendingTopicItem[]>([]);
  const [tickerSentimentTrends, setTickerSentimentTrends] = useState<Record<string, TickerSentimentTrend>>({});
  const [outlets, setOutlets] = useState<string[]>([]);
  const [researchedAt, setResearchedAt] = useState<string | null>(null);
  const [engineStatus, setEngineStatus] = useState<MediaEngineStatus | null>(null);
  const [isWebGrounded, setIsWebGrounded] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isVettingSearch, setIsVettingSearch] = useState(false);
  const [vetStatusBanner, setVetStatusBanner] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [selectedOutlet, setSelectedOutlet] = useState('ALL');
  const [selectedSentiment, setSelectedSentiment] = useState<'ALL' | 'BULLISH' | 'BEARISH' | 'NEUTRAL'>('ALL');
  const [verifiedOnlyFilter, setVerifiedOnlyFilter] = useState(false);
  const [selectedTopicId, setSelectedTopicId] = useState<string | null>(null);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [finderSummary, setFinderSummary] = useState<DataFinderSummaryStats | null>(null);
  const [verifiedDiscoveries, setVerifiedDiscoveries] = useState<VerifiedMarketDiscovery[]>([]);
  const { openDeepDive, openNewsItemDeepDive } = useDeepDive();

  useEffect(() => {
    return subscribeAuthUser((user) => {
      setAuthUser(user);
    });
  }, []);

  const applyFeedPayload = (data: MarketNewsFeedPayload) => {
    setArticles(data.articles || []);
    setAgmBriefings(data.agmBriefings || []);
    setVettedVideos(data.vettedVideos || []);
    setPodcasts(data.podcasts || []);
    setPublications(data.publications || []);
    setTrendingTopics(data.trendingTopics || []);
    setTickerSentimentTrends(data.tickerSentimentTrends || {});
    setOutlets(data.outlets || []);
    setResearchedAt(data.researchedAt);
    setIsWebGrounded(data.isWebGrounded);
    if (data.engineStatus) {
      setEngineStatus(data.engineStatus);
    }
  };

  const loadFeed = async (forceRefresh = false) => {
    if (forceRefresh) setIsRefreshing(true);
    else setIsLoading(true);
    setErrorMsg(null);

    try {
      const [data, uploads, finderRes] = await Promise.all([
        fetchMarketNewsFeed({ forceRefresh }),
        readCommunityVideosFromCloud(),
        fetchVerifiedDiscoveries().catch(() => null)
      ]);
      applyFeedPayload(data);
      setCommunityUploads(uploads);
      if (finderRes) {
        setFinderSummary(finderRes.summary);
        setVerifiedDiscoveries(finderRes.discoveries || []);
      }
    } catch (e: any) {
      setErrorMsg(e?.message || 'Unable to fetch financial news, video & podcast feed.');
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  };

  const handleRunManualSweep = async () => {
    setIsRefreshing(true);
    setErrorMsg(null);
    setVetStatusBanner(null);
    try {
      const [{ status, feed }, uploads, finderSweepRes] = await Promise.all([
        triggerMediaEngineSweep(),
        readCommunityVideosFromCloud(),
        triggerDataFinderSweep({ includeWebSearch: true }).catch(() => null)
      ]);
      applyFeedPayload(feed);
      setEngineStatus(status);
      setCommunityUploads(uploads);
      if (finderSweepRes) {
        setFinderSummary(finderSweepRes.summary);
        setVerifiedDiscoveries(finderSweepRes.discoveries || []);
      }
      if (status.lastCycle) {
        setVetStatusBanner(
          finderSweepRes
            ? `${status.lastCycle.note} · ${finderSweepRes.summary.lastSweepNote}`
            : status.lastCycle.note
        );
      }
    } catch (e: any) {
      setErrorMsg(e?.message || 'Unable to execute discovery & verification sweep.');
    } finally {
      setIsRefreshing(false);
    }
  };

  useEffect(() => {
    void loadFeed(false);
    const poll = setInterval(() => {
      void fetchMediaEngineStatus()
        .then((st) => setEngineStatus(st))
        .catch(() => {});
    }, 60_000);
    return () => clearInterval(poll);
  }, []);

  const resolvedSearchSymbol = useMemo(() => {
    const raw = searchQuery.trim().toUpperCase();
    if (!raw) return null;
    const exact = stocks.find((s) => s.symbol.toUpperCase() === raw);
    if (exact) return exact.symbol;
    const byName = stocks.find((s) => s.name.toUpperCase().includes(raw));
    if (byName) return byName.symbol;
    if (/^[A-Z0-9]{2,12}$/.test(raw)) return raw;
    return null;
  }, [searchQuery, stocks]);

  const handleDiscoverAndVet = async (overrideSymbol?: string) => {
    const targetSymbol = (overrideSymbol || resolvedSearchSymbol || '').trim().toUpperCase();
    if (!targetSymbol) {
      await loadFeed(true);
      setVetStatusBanner(
        'Refreshed autonomous NEPSE media engine across latest videos, audio podcasts, and official notices.'
      );
      return;
    }

    setIsVettingSearch(true);
    setVetStatusBanner(null);
    setErrorMsg(null);
    try {
      const bundle = await vetTickerMedia(targetSymbol, true);
      setAgmBriefings((prev) => {
        const merged = [...(bundle.agmBriefings || []), ...prev];
        const seen = new Set<string>();
        return merged.filter((x) => {
          const k = x.title.toLowerCase();
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
      });
      setVettedVideos((prev) => {
        const merged = [...(bundle.vettedVideos || []), ...prev];
        const seen = new Set<string>();
        return merged.filter((x) => {
          const k = x.title.toLowerCase();
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
      });
      setPodcasts((prev) => {
        const merged = [...(bundle.podcasts || []), ...prev];
        const seen = new Set<string>();
        return merged.filter((x) => {
          const k = x.title.toLowerCase();
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
      });
      setPublications((prev) => {
        const merged = [...(bundle.publications || []), ...prev];
        const seen = new Set<string>();
        return merged.filter((x) => {
          const k = x.title.toLowerCase();
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
      });

      const firstNewId =
        bundle.vettedVideos?.[0]?.id ||
        bundle.agmBriefings?.[0]?.id ||
        bundle.podcasts?.[0]?.id ||
        bundle.publications?.[0]?.id ||
        null;
      if (firstNewId) {
        setSelectedItemId(firstNewId);
      }
      setVetStatusBanner(
        `Engine verified ${targetSymbol}: ${bundle.vettedVideos.length} market video(s), ${(bundle.podcasts || []).length} podcast brief(s), ${bundle.agmBriefings.length} AGM brief(s), ${bundle.publications.length} notice(s).`
      );
    } catch (e: any) {
      setErrorMsg(e?.message || `Unable to discover & vet media for ${targetSymbol}.`);
    } finally {
      setIsVettingSearch(false);
    }
  };

  const handleCommunityPublished = (created: CommunityUploadVideo) => {
    setCommunityUploads((prev) => [created, ...prev.filter((u) => u.uploadId !== created.uploadId)]);
    setSelectedCategory('COMMUNITY_UPLOADS');
    setSelectedItemId(created.uploadId);
  };

  const handleDeleteCommunityUpload = async (uploadId: string) => {
    await deleteCommunityVideoFromCloud(uploadId);
    setCommunityUploads((prev) => prev.filter((u) => u.uploadId !== uploadId));
    if (selectedItemId === uploadId) {
      setSelectedItemId(null);
    }
  };

  const handleReportCommunityUpload = async (uploadId: string, reason: string) => {
    const res = await reportCommunityVideoToCloud({ uploadId, reason });
    setCommunityUploads((prev) =>
      prev.map((u) =>
        u.uploadId === uploadId
          ? { ...u, flagCount: res.flagCount, status: res.status }
          : u
      )
    );
  };

  const allUnifiedItems = useMemo<UnifiedFeedItem[]>(() => {
    const items: UnifiedFeedItem[] = [];

    for (const agm of agmBriefings) {
      const agmSyms = Array.from(
        new Set([agm.symbol, ...(agm.symbols || [])].filter((s) => s && s !== 'NEPSE'))
      );
      items.push({
        kind: 'AGM_VIDEO',
        id: agm.id,
        title: agm.title,
        summary: agm.summaryText || agm.keyResolutions[0] || `${agm.symbol} AGM resolutions & dividend brief.`,
        sourceLabel: agm.channelName,
        dateLabel: agm.meetingDate || agm.fiscalYear,
        symbols: agmSyms,
        agm
      });
    }

    for (const vid of vettedVideos) {
      items.push({
        kind: 'VETTED_YOUTUBE',
        id: vid.id,
        title: vid.title,
        summary: vid.vettingRationale || vid.summaryBullets[0] || 'Verified NEPSE news video briefing.',
        sourceLabel: vid.channelName,
        dateLabel: vid.publishedAt,
        symbols: vid.symbols || [],
        video: vid
      });
    }

    for (const pod of podcasts) {
      items.push({
        kind: 'PODCAST',
        id: pod.id,
        title: pod.title,
        summary: pod.summaryText || pod.keyTopics[0] || 'Verified Nepali finance audio podcast briefing.',
        sourceLabel: pod.showName || pod.hostOrOutlet,
        dateLabel: pod.publishedAt,
        symbols: pod.symbols || [],
        podcast: pod
      });
    }

    for (const up of communityUploads) {
      items.push({
        kind: 'COMMUNITY_UPLOAD',
        id: up.uploadId,
        title: up.title,
        summary: up.vettingRationale || up.summaryBullets[0] || `Submitted by ${up.uploaderName} (${up.uploaderMaskedHandle}).`,
        sourceLabel: `${up.channelName} · Contributor: ${up.uploaderName}`,
        dateLabel: up.createdAtIso.slice(0, 10),
        symbols: up.symbols || [],
        upload: up
      });
    }

    for (const pub of publications) {
      items.push({
        kind: 'PUBLICATION',
        id: pub.id,
        title: pub.title,
        summary: pub.summary,
        sourceLabel: pub.issuerOrOutlet,
        dateLabel: pub.publishedAt,
        symbols: pub.symbols || [],
        publication: pub
      });
    }

    for (const art of articles) {
      items.push({
        kind: 'ARTICLE',
        id: art.id,
        title: art.title,
        summary: art.summary,
        sourceLabel: art.outletName,
        dateLabel: art.publishedAt,
        symbols: art.symbols || [],
        article: art
      });
    }

    return items;
  }, [agmBriefings, vettedVideos, podcasts, communityUploads, publications, articles]);

  const allSourceOptions = useMemo(() => {
    const set = new Set<string>(outlets);
    agmBriefings.forEach((a) => set.add(a.channelName));
    vettedVideos.forEach((v) => set.add(v.channelName));
    podcasts.forEach((p) => set.add(p.showName || p.hostOrOutlet));
    publications.forEach((p) => set.add(p.issuerOrOutlet));
    return Array.from(set).filter(Boolean).sort();
  }, [outlets, agmBriefings, vettedVideos, podcasts, publications]);

  const activeTopicFilter = useMemo(() => {
    return trendingTopics.find((t) => t.id === selectedTopicId) || null;
  }, [trendingTopics, selectedTopicId]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const topicTokens = activeTopicFilter
      ? activeTopicFilter.label
          .toLowerCase()
          .split(/[^a-z0-9]+/)
          .filter((w) => w.length >= 3 && w !== 'and')
      : [];
    const topicFilterQuery = activeTopicFilter?.filterQuery.toLowerCase() || '';

    return allUnifiedItems.filter((item) => {
      if (selectedCategory === 'AGM_VIDEOS' && item.kind !== 'AGM_VIDEO') return false;
      if (selectedCategory === 'MARKET_VIDEOS' && item.kind !== 'VETTED_YOUTUBE') return false;
      if (selectedCategory === 'PODCASTS_AUDIO' && item.kind !== 'PODCAST') return false;
      if (selectedCategory === 'COMMUNITY_UPLOADS' && item.kind !== 'COMMUNITY_UPLOAD') return false;
      if (
        selectedCategory === 'NEWSLETTERS' &&
        !(item.kind === 'PUBLICATION' && item.publication.kind === 'NEWSLETTER')
      ) {
        return false;
      }
      if (
        selectedCategory === 'OFFICIAL_NOTICES' &&
        !(
          (item.kind === 'PUBLICATION' && item.publication.kind !== 'NEWSLETTER') ||
          (item.kind === 'ARTICLE' && item.article.category === 'REGULATORY')
        )
      ) {
        return false;
      }
      if (
        (selectedCategory === 'PROJECTS_CAPEX' ||
          selectedCategory === 'CORPORATE_EARNINGS' ||
          selectedCategory === 'MARKET_POLICY') &&
        !(item.kind === 'ARTICLE' && item.article.category === selectedCategory)
      ) {
        return false;
      }

      if (verifiedOnlyFilter) {
        if (
          item.kind === 'VETTED_YOUTUBE' &&
          item.video.verdict !== 'VERIFIED' &&
          item.video.verdict !== 'PARTIALLY_CORROBORATED'
        ) {
          return false;
        }
        if (
          item.kind === 'PODCAST' &&
          item.podcast.verdict !== 'VERIFIED' &&
          item.podcast.verdict !== 'PARTIALLY_CORROBORATED'
        ) {
          return false;
        }
        if (item.kind === 'COMMUNITY_UPLOAD' && item.upload.status !== 'ACTIVE') {
          return false;
        }
      }

      if (selectedOutlet !== 'ALL' && !item.sourceLabel.includes(selectedOutlet)) return false;

      if (selectedSentiment !== 'ALL') {
        if (item.kind === 'ARTICLE' && item.article.sentiment !== selectedSentiment) return false;
      }

      if (activeTopicFilter) {
        const hay = `${item.title} ${item.summary} ${item.sourceLabel}`.toLowerCase();
        const matchesSymbol = activeTopicFilter.relatedSymbols.some((sym) =>
          item.symbols.includes(sym)
        );
        const matchesQuery = topicFilterQuery ? hay.includes(topicFilterQuery) : false;
        const matchesToken = topicTokens.some((tok) => hay.includes(tok));
        if (!matchesSymbol && !matchesQuery && !matchesToken) return false;
      }

      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.summary.toLowerCase().includes(q) ||
        item.sourceLabel.toLowerCase().includes(q) ||
        item.symbols.some((s) => s.toLowerCase().includes(q))
      );
    });
  }, [
    allUnifiedItems,
    selectedCategory,
    verifiedOnlyFilter,
    selectedOutlet,
    selectedSentiment,
    activeTopicFilter,
    searchQuery
  ]);

  const activeItem = useMemo(() => {
    return (
      filteredItems.find((i) => i.id === selectedItemId) ||
      filteredItems[0] ||
      allUnifiedItems.find((i) => i.id === selectedItemId) ||
      null
    );
  }, [filteredItems, selectedItemId, allUnifiedItems]);

  return (
    <div className="max-w-[1600px] mx-auto px-4 py-5 space-y-4 font-sans">
      {/* Header Control Bar (Duplicate Search Removed — Consolidated into Filter Bar Below) */}
      <div className="p-4 rounded-xl bg-stone-950/90 border border-stone-800 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-sky-500/15 border border-sky-500/40 flex items-center justify-center text-sky-400 shrink-0">
            <Newspaper className="w-5 h-5" />
          </div>
          <div className="space-y-0.5">
            <h2 className="text-base sm:text-lg font-display font-bold text-white tracking-wide">
              NEPSE Corporate Intelligence &amp; Autonomous Media Engine
            </h2>
            <p
              data-testid="engine-schedule-telemetry"
              className="text-xs text-stone-400 font-mono tabular-nums"
            >
              Auto-Sweep Every {engineStatus?.intervalMinutes || 30}m · Whole Internet · Trust-Scored Finance Feed
              {engineStatus?.lastRunAt
                ? ` · Last Run ${engineStatus.lastRunAt.slice(11, 16)} UTC`
                : researchedAt
                ? ` · Synced ${researchedAt.slice(0, 16).replace('T', ' ')}`
                : ''}
              {engineStatus?.nextRunAt ? ` · Next ${engineStatus.nextRunAt.slice(11, 16)} UTC` : ''}
              {engineStatus?.lastCycle
                ? ` · ${engineStatus.lastCycle.financeItemsAccepted} Items · ${engineStatus.lastCycle.tickersTaggedCount} Tickers Tagged`
                : ''}
              {finderSummary
                ? ` · ${finderSummary.newTodayCount} New · ${finderSummary.updatedTodayCount} Updated · ${finderSummary.corroboratedCount} Multi-Source Verified`
                : ''}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSelectedCategory('AI_VIDEO_NEWS')}
            className={`px-3 py-1.5 rounded-lg border text-xs font-mono font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              selectedCategory === 'AI_VIDEO_NEWS'
                ? 'bg-sky-500/20 border-sky-400/60 text-sky-300'
                : 'bg-stone-900 hover:bg-stone-800 border-stone-700 text-stone-200'
            }`}
          >
            <Video className="w-3.5 h-3.5 text-sky-400" />
            <span>AI Video Broadcast</span>
          </button>

          <button
            type="button"
            onClick={() => setSelectedCategory('COMMUNITY_UPLOADS')}
            className={`px-3 py-1.5 rounded-lg border text-xs font-mono font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              selectedCategory === 'COMMUNITY_UPLOADS'
                ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                : 'bg-stone-900 hover:bg-stone-800 border-stone-700 text-stone-200'
            }`}
          >
            <Upload className="w-3.5 h-3.5 text-emerald-400" />
            <span>Link YouTube Video</span>
          </button>

          <button
            type="button"
            onClick={() => void handleRunManualSweep()}
            disabled={isRefreshing || isLoading || Boolean(engineStatus?.isRunning)}
            className="px-3 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-black text-xs font-mono font-bold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing || engineStatus?.isRunning ? 'animate-spin' : ''}`} />
            <span>{isRefreshing || engineStatus?.isRunning ? 'Sweeping Web...' : 'Run Sweep Now'}</span>
          </button>
        </div>
      </div>

      {vetStatusBanner && (
        <div className="px-4 py-2 rounded-lg bg-emerald-950/30 border border-emerald-500/30 text-xs font-mono text-emerald-300 flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>{vetStatusBanner}</span>
          </span>
          <button
            type="button"
            onClick={() => setVetStatusBanner(null)}
            className="text-stone-400 hover:text-white text-[11px] cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Unified Newsroom Search & Category Toolbar */}
      <div className="p-3 rounded-xl bg-stone-950/80 border border-stone-800 space-y-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleDiscoverAndVet();
            }}
            className="flex items-center gap-2 flex-1 min-w-[260px]"
          >
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                list="nepse-newsroom-unified-tickers"
                placeholder="Search or enter NEPSE ticker (NABIL, UPPER) to discover & vet videos, podcasts, AGMs..."
                aria-label="Unified Newsroom search and ticker vetting input"
                className="w-full pl-9 pr-3 py-1.5 rounded-lg bg-stone-900 border border-stone-800 focus:border-sky-500 text-xs text-white placeholder-stone-500 font-mono outline-none"
              />
              <datalist id="nepse-newsroom-unified-tickers">
                {stocks.slice(0, 120).map((s) => (
                  <option key={s.symbol} value={s.symbol}>
                    {s.name}
                  </option>
                ))}
              </datalist>
            </div>

            <button
              type="submit"
              disabled={isVettingSearch}
              className="px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300 text-xs font-mono font-semibold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {isVettingSearch ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>
                {isVettingSearch
                  ? 'Vetting...'
                  : resolvedSearchSymbol
                  ? `Vet ${resolvedSearchSymbol}`
                  : 'Discover & Vet'}
              </span>
            </button>
          </form>

          <select
            aria-label="Filter by outlet or channel"
            value={selectedOutlet}
            onChange={(e) => setSelectedOutlet(e.target.value)}
            className="px-3 py-1.5 rounded-lg bg-stone-900 border border-stone-800 text-xs font-mono text-stone-200 focus:border-sky-500 outline-none cursor-pointer"
          >
            <option value="ALL">All Channels &amp; Outlets ({allSourceOptions.length})</option>
            {allSourceOptions.map((outlet) => (
              <option key={outlet} value={outlet}>
                {outlet}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by sentiment"
            value={selectedSentiment}
            onChange={(e) => setSelectedSentiment(e.target.value as any)}
            className="px-3 py-1.5 rounded-lg bg-stone-900 border border-stone-800 text-xs font-mono text-stone-200 focus:border-sky-500 outline-none cursor-pointer"
          >
            <option value="ALL">All Sentiments</option>
            <option value="BULLISH">Bullish Bias</option>
            <option value="NEUTRAL">Neutral / Policy</option>
            <option value="BEARISH">Bearish / Risk</option>
          </select>

          <button
            type="button"
            onClick={() => setVerifiedOnlyFilter((v) => !v)}
            className={`px-3 py-1.5 rounded-lg border text-xs font-mono flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              verifiedOnlyFilter
                ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300 font-semibold'
                : 'bg-stone-900 border-stone-800 text-stone-400 hover:text-stone-200'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Corroborated Only</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar text-xs font-mono">
          {CATEGORY_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSelectedCategory(tab.id)}
              className={`px-3 py-1.5 rounded-md border whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                selectedCategory === tab.id
                  ? 'bg-sky-500/20 text-sky-300 border-sky-500/50 font-semibold'
                  : 'bg-stone-900 text-stone-400 hover:text-stone-200 border-stone-800'
              }`}
            >
              {tab.label}
              {tab.id === 'COMMUNITY_UPLOADS' && communityUploads.length > 0
                ? ` (${communityUploads.length})`
                : ''}
            </button>
          ))}
        </div>
      </div>

      {/* Dedicated Non-Anonymous Community Uploads Submission & Traceability Section */}
      {selectedCategory === 'COMMUNITY_UPLOADS' && (
        <CommunityVideoUploadPanel
          authUser={authUser}
          stocks={stocks}
          onPublished={handleCommunityPublished}
        />
      )}

      {/* AI Video & Audio Broadcast Watch View */}
      {selectedCategory === 'AI_VIDEO_NEWS' ? (
        <BroadcastWatchPortal
          stocks={stocks}
          onInspectTicker={onInspectTicker}
          onOpenChart={onOpenChart}
        />
      ) : (
      <>
      {/* Newly Verified Web Discoveries Ribbon */}
      {verifiedDiscoveries.length > 0 && (
        <div className="p-3 rounded-xl bg-stone-950/85 border border-stone-800 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
            <div className="flex items-center gap-1.5 text-sky-300 font-semibold">
              <Compass className="w-3.5 h-3.5" />
              <span>Verified Market Discoveries &amp; Guided Breakdowns</span>
            </div>
            {finderSummary && (
              <span className="text-[11px] text-stone-400 tabular-nums">
                {finderSummary.newTodayCount} New Discovery · {finderSummary.updatedTodayCount} Updated · {finderSummary.corroboratedCount} Verified Across Sources
              </span>
            )}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
            {verifiedDiscoveries.slice(0, 3).map((disc) => (
              <div
                key={disc.id}
                className="bg-stone-900/70 border border-stone-800/80 rounded-lg p-2.5 flex flex-col justify-between gap-2"
              >
                <div className="space-y-1">
                  <div className="text-[10px] font-mono text-stone-400 flex items-center gap-1.5">
                    <span
                      className={
                        disc.noveltyStatus === 'NEW_EVENT'
                          ? 'text-emerald-300 font-semibold'
                          : disc.noveltyStatus === 'MATERIAL_UPDATE'
                          ? 'text-amber-300 font-semibold'
                          : 'text-sky-300 font-semibold'
                      }
                    >
                      {disc.noveltyStatus === 'NEW_EVENT'
                        ? 'New Discovery'
                        : disc.noveltyStatus === 'MATERIAL_UPDATE'
                        ? 'Material Update'
                        : 'Verified Across Sources'}
                    </span>
                    <span>·</span>
                    <span className="truncate">{disc.corroboratingSources[0] || disc.sector}</span>
                  </div>
                  <div className="text-xs font-semibold text-white line-clamp-2 leading-snug">
                    {disc.title}
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-[10px] font-mono text-stone-400 truncate">
                    {disc.symbols.slice(0, 3).join(' · ') || disc.sector}
                  </span>
                  <button
                    type="button"
                    onClick={() => openDeepDive(disc.deepDive)}
                    className="px-2 py-1 rounded bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-sky-300 font-mono text-[10px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <BookOpen className="w-3 h-3" />
                    <span>Open Deep-Dive</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Main Split Reader Layout */}
      {isLoading ? (
        <div className="py-20 rounded-xl border border-stone-800 bg-stone-950/70 flex flex-col items-center justify-center gap-3 text-xs font-mono text-stone-400">
          <Loader2 className="w-6 h-6 animate-spin text-sky-400" />
          <span>Running autonomous NEPSE discovery across videos, podcasts, AGMs &amp; official notices...</span>
        </div>
      ) : errorMsg ? (
        <div className="p-8 rounded-xl border border-rose-500/30 bg-rose-950/20 text-center space-y-3">
          <AlertCircle className="w-6 h-6 text-rose-400 mx-auto" />
          <p className="text-xs font-mono text-rose-300">{errorMsg}</p>
          <button
            type="button"
            onClick={() => void loadFeed(false)}
            className="px-4 py-1.5 rounded-lg bg-stone-900 hover:bg-stone-800 border border-stone-700 text-xs font-mono text-white cursor-pointer"
          >
            Retry Loading Newsroom
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left Feed List */}
          <div className="lg:col-span-5 xl:col-span-4 rounded-xl border border-stone-800 bg-stone-950/85 overflow-hidden">
            <div className="px-4 py-2.5 bg-stone-900/80 border-b border-stone-800 flex items-center justify-between gap-2 text-[11px] font-mono text-stone-400 tabular-nums">
              <span>{filteredItems.length} Verified Briefs, Videos &amp; Podcasts</span>
              <span>{isWebGrounded ? 'Autonomous Engine' : 'Official NEPSE Feed'}</span>
            </div>

            {activeTopicFilter && (
              <div className="px-3.5 py-2 bg-sky-950/30 border-b border-sky-500/20 flex items-center justify-between gap-2 text-[11px] font-mono">
                <span className="text-sky-300 truncate">
                  Theme: <strong className="text-white">{activeTopicFilter.label}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedTopicId(null)}
                  className="text-stone-400 hover:text-white shrink-0 cursor-pointer"
                >
                  Clear Theme
                </button>
              </div>
            )}

            {filteredItems.length === 0 ? (
              <div className="p-8 text-center text-xs font-mono text-stone-400 space-y-3">
                <p>
                  {selectedCategory === 'COMMUNITY_UPLOADS'
                    ? 'No community-uploaded NEPSE videos yet. Submit the first verified NEPSE link above.'
                    : 'No intelligence items match your current filter or ticker query.'}
                </p>
                <div className="flex items-center justify-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setSelectedCategory('ALL');
                      setSelectedOutlet('ALL');
                      setSelectedSentiment('ALL');
                      setVerifiedOnlyFilter(false);
                      setSelectedTopicId(null);
                    }}
                    className="px-3 py-1.5 rounded bg-stone-800 text-sky-300 hover:text-white cursor-pointer"
                  >
                    Reset Filters
                  </button>
                  {resolvedSearchSymbol && (
                    <button
                      type="button"
                      onClick={() => void handleDiscoverAndVet(resolvedSearchSymbol)}
                      className="px-3 py-1.5 rounded bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 hover:text-white cursor-pointer"
                    >
                      Discover &amp; Vet {resolvedSearchSymbol}
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="divide-y divide-stone-800/80 max-h-[780px] overflow-y-auto no-scrollbar">
                {filteredItems.map((item) => {
                  const isSelected = activeItem?.id === item.id;

                  const verdictShort = (v?: VettingVerdict) =>
                    v === 'VERIFIED'
                      ? 'Verified'
                      : v === 'PARTIALLY_CORROBORATED'
                      ? 'Corroborated'
                      : v === 'NEEDS_CAUTION'
                      ? 'Needs Caution'
                      : v === 'UNVERIFIED_RUMOR'
                      ? 'Low Trust'
                      : 'Scored';

                  let kindText = 'Outlet Coverage';
                  let StatusIcon: React.FC<{ className?: string }> = Minus;
                  let statusClass = 'text-stone-400';

                  if (item.kind === 'AGM_VIDEO') {
                    const score = item.agm.trustScore ?? 92;
                    kindText = `AGM · Trust ${score}/100 · ${verdictShort(item.agm.verdict || 'VERIFIED')}`;
                    StatusIcon = Video;
                    statusClass = 'text-sky-400';
                  } else if (item.kind === 'VETTED_YOUTUBE') {
                    const meta = VERDICT_META[item.video.verdict];
                    kindText = `Video · Trust ${item.video.trustScore}/100 · ${verdictShort(item.video.verdict)}`;
                    StatusIcon = meta?.Icon || ShieldAlert;
                    statusClass = meta?.colorClass || 'text-amber-400';
                  } else if (item.kind === 'PODCAST') {
                    const meta = VERDICT_META[item.podcast.verdict];
                    kindText = `Podcast · Trust ${item.podcast.trustScore}/100 · ${verdictShort(item.podcast.verdict)}`;
                    StatusIcon = Headphones;
                    statusClass = meta?.colorClass || 'text-sky-400';
                  } else if (item.kind === 'COMMUNITY_UPLOAD') {
                    kindText =
                      item.upload.status === 'FLAGGED_REVIEW'
                        ? `Flagged (${item.upload.flagCount}) · Trust ${item.upload.trustScore}/100`
                        : `Public Upload · Trust ${item.upload.trustScore}/100 · ${item.upload.relevanceScore}% Match`;
                    StatusIcon = item.upload.status === 'FLAGGED_REVIEW' ? ShieldAlert : UserCheck;
                    statusClass = item.upload.status === 'FLAGGED_REVIEW' ? 'text-rose-400' : 'text-emerald-400';
                  } else if (item.kind === 'PUBLICATION') {
                    const pubLabel =
                      item.publication.kind === 'NEWSLETTER'
                        ? 'Newsletter'
                        : item.publication.kind === 'AGM_CALL'
                        ? 'AGM Notice'
                        : 'Official Notice';
                    kindText = `${pubLabel} · Trust ${item.publication.trustScore ?? 94}/100`;
                    StatusIcon = ScrollText;
                    statusClass = 'text-emerald-400';
                  } else {
                    const score = item.article.trustScore ?? 84;
                    kindText = `Trust ${score}/100 · ${item.article.sentiment}`;
                    StatusIcon =
                      item.article.sentiment === 'BULLISH'
                        ? TrendingUp
                        : item.article.sentiment === 'BEARISH'
                        ? TrendingDown
                        : Minus;
                    statusClass =
                      item.article.sentiment === 'BULLISH'
                        ? 'text-emerald-400'
                        : item.article.sentiment === 'BEARISH'
                        ? 'text-rose-400'
                        : 'text-stone-400';
                  }

                  const primarySymbol = item.symbols[0] || 'NEPSE';
                  const itemTrend =
                    tickerSentimentTrends[primarySymbol] ||
                    tickerSentimentTrends['NEPSE'] ||
                    null;

                  const itemTakeaways =
                    item.kind === 'ARTICLE'
                      ? item.article.takeaways
                      : item.kind === 'AGM_VIDEO'
                      ? item.agm.keyResolutions
                      : item.kind === 'VETTED_YOUTUBE'
                      ? item.video.claimChecks?.map((c) => c.claim)
                      : item.kind === 'PODCAST'
                      ? item.podcast.keyTopics
                      : item.kind === 'PUBLICATION'
                      ? item.publication.bulletPoints
                      : undefined;

                  const itemSentiment =
                    item.kind === 'ARTICLE'
                      ? item.article.sentiment
                      : item.kind === 'AGM_VIDEO'
                      ? item.agm.verdict === 'VERIFIED'
                        ? 'BULLISH'
                        : item.agm.verdict === 'NEEDS_CAUTION'
                        ? 'BEARISH'
                        : undefined
                      : undefined;

                  return (
                    <div
                      key={item.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => setSelectedItemId(item.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedItemId(item.id);
                        }
                      }}
                      className={`w-full text-left p-3.5 space-y-1.5 transition-colors cursor-pointer block ${
                        isSelected ? 'bg-sky-500/10' : 'hover:bg-stone-900/70'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
                        <div className="flex items-center gap-1.5 min-w-0 truncate">
                          <span className={isSelected ? 'text-sky-300 font-semibold truncate' : 'text-sky-400 font-semibold truncate'}>
                            {item.sourceLabel}
                          </span>
                          <span className="text-stone-600" aria-hidden="true">
                            ·
                          </span>
                          <span className={`flex items-center gap-1 shrink-0 ${statusClass}`}>
                            <StatusIcon className="w-3 h-3" />
                            <span>{kindText}</span>
                          </span>
                        </div>

                        <span className="text-stone-500 flex items-center gap-1 shrink-0">
                          <Clock className="w-3 h-3" />
                          <span>{item.dateLabel}</span>
                        </span>
                      </div>

                      <h3 className="text-sm font-bold text-white leading-snug">{item.title}</h3>

                      <div className="flex items-center justify-between gap-3 pt-0.5">
                        <div className="min-w-0 flex-1 space-y-1">
                          <p className="text-xs text-stone-400 line-clamp-2 leading-relaxed">
                            {item.summary}
                          </p>
                          <div className="flex items-center justify-between gap-2 pt-0.5">
                            {item.symbols.length > 0 ? (
                              <div className="text-[11px] font-mono text-stone-400 truncate">
                                {item.symbols.slice(0, 5).join(' · ')}
                              </div>
                            ) : (
                              <span className="text-[11px] font-mono text-stone-500">Market Overview</span>
                            )}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openNewsItemDeepDive({
                                  kind: item.kind,
                                  title: item.title,
                                  summary: item.summary,
                                  sourceLabel: item.sourceLabel,
                                  dateLabel: item.dateLabel,
                                  sentiment: itemSentiment,
                                  symbols: item.symbols,
                                  takeaways: itemTakeaways
                                });
                              }}
                              className="px-2 py-0.5 rounded bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-sky-300 font-mono text-[10px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              <GitBranch className="w-2.5 h-2.5" />
                              <span>Explain</span>
                            </button>
                          </div>
                        </div>

                        <TickerSentimentSparkline
                          trend={itemTrend}
                          fallbackSymbol={primarySymbol}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Center Full In-App Reader & Embedded Player */}
          <div className="lg:col-span-7 xl:col-span-5 rounded-xl border border-stone-800 bg-stone-950/90 min-h-[540px] max-h-[840px] overflow-y-auto p-4 sm:p-6 no-scrollbar">
            {activeItem && (
              <div className="mb-4 pb-3 border-b border-stone-800/80 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-mono text-stone-400">
                  New to this topic? View how it connects to NEPSE sectors and your watchlist
                </span>
                <button
                  type="button"
                  onClick={() =>
                    openNewsItemDeepDive({
                      kind: activeItem.kind,
                      title: activeItem.title,
                      summary: activeItem.summary,
                      sourceLabel: activeItem.sourceLabel,
                      dateLabel: activeItem.dateLabel,
                      sentiment:
                        activeItem.kind === 'ARTICLE'
                          ? activeItem.article.sentiment
                          : activeItem.kind === 'AGM_VIDEO'
                          ? activeItem.agm.verdict === 'VERIFIED'
                            ? 'BULLISH'
                            : activeItem.agm.verdict === 'NEEDS_CAUTION'
                            ? 'BEARISH'
                            : undefined
                          : undefined,
                      symbols: activeItem.symbols,
                      takeaways:
                        activeItem.kind === 'ARTICLE'
                          ? activeItem.article.takeaways
                          : activeItem.kind === 'AGM_VIDEO'
                          ? activeItem.agm.keyResolutions
                          : activeItem.kind === 'VETTED_YOUTUBE'
                          ? activeItem.video.claimChecks?.map((c) => c.claim)
                          : activeItem.kind === 'PODCAST'
                          ? activeItem.podcast.keyTopics
                          : activeItem.kind === 'PUBLICATION'
                          ? activeItem.publication.bulletPoints
                          : undefined
                    })
                  }
                  className="px-2.5 py-1 rounded-md bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/45 text-sky-300 font-mono text-[11px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <GitBranch className="w-3.5 h-3.5" />
                  <span>Open Visual Deep-Dive</span>
                </button>
              </div>
            )}
            {!activeItem ? (
              <div className="py-24 text-center text-xs font-mono text-stone-500">
                Select any briefing on the left to watch verified videos, listen to podcasts, inspect community uploads, or read official notices in-app.
              </div>
            ) : activeItem.kind === 'AGM_VIDEO' ? (
              <AgmVideoSummaryReader
                agm={activeItem.agm}
                stocks={stocks}
                onInspectTicker={onInspectTicker}
                onOpenChart={onOpenChart}
              />
            ) : activeItem.kind === 'VETTED_YOUTUBE' ? (
              <VettedYouTubeReader
                video={activeItem.video}
                stocks={stocks}
                onInspectTicker={onInspectTicker}
                onOpenChart={onOpenChart}
              />
            ) : activeItem.kind === 'PODCAST' ? (
              <PodcastAudioReader
                podcast={activeItem.podcast}
                stocks={stocks}
                onInspectTicker={onInspectTicker}
                onOpenChart={onOpenChart}
              />
            ) : activeItem.kind === 'COMMUNITY_UPLOAD' ? (
              <CommunityUploadReader
                upload={activeItem.upload}
                currentUserUid={authUser?.uid}
                stocks={stocks}
                onInspectTicker={onInspectTicker}
                onOpenChart={onOpenChart}
                onDeleteUpload={handleDeleteCommunityUpload}
                onReportUpload={handleReportCommunityUpload}
              />
            ) : activeItem.kind === 'PUBLICATION' ? (
              <PublicationInAppReader
                publication={activeItem.publication}
                stocks={stocks}
                onInspectTicker={onInspectTicker}
                onOpenChart={onOpenChart}
              />
            ) : (
              <InAppArticleReader
                article={activeItem.article}
                stocks={stocks}
                onInspectTicker={onInspectTicker}
                onOpenChart={onOpenChart}
              />
            )}
          </div>

          {/* Right Rail: Trending Topics Clickable Tag Cloud Sidebar */}
          <div className="lg:col-span-12 xl:col-span-3">
            <TrendingTopicsSidebar
              topics={trendingTopics}
              selectedTopicId={selectedTopicId}
              onSelectTopic={setSelectedTopicId}
              onInspectTicker={onInspectTicker}
            />
          </div>
        </div>
      )}
      </>
      )}
    </div>
  );
};
