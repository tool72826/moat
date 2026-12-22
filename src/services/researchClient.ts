import type {
  AgmVideoSummary,
  CommunityUploadVetResponse,
  CompanyDossier,
  CorporatePersonProfile,
  CorporatePublication,
  MarketNewsFeedPayload,
  MediaEngineStatus,
  PodcastAudioBrief,
  VettedVideoBriefing
} from '../types/researchAndStrategy';
import {
  auth,
  readDossierFromFirestoreCache,
  readNewsFromFirestoreCache,
  readVettedMediaFromFirestoreCache,
  syncDossierToFirestoreCache,
  syncNewsToFirestoreCache,
  syncVettedMediaToFirestoreCache
} from '../lib/firebase';

export async function fetchCompanyDossier(
  symbol: string,
  options?: { forceRefresh?: boolean; signal?: AbortSignal }
): Promise<CompanyDossier> {
  const sym = symbol.trim().toUpperCase();
  const forceRefresh = Boolean(options?.forceRefresh);

  if (!forceRefresh) {
    const cloudCached = await readDossierFromFirestoreCache(sym);
    if (cloudCached && cloudCached.futureProjects.length > 0) {
      try {
        const res = await fetch(`/api/research/dossier/${encodeURIComponent(sym)}`, {
          signal: options?.signal
        });
        if (res.ok) {
          const fresh = (await res.json()) as CompanyDossier;
          if (auth.currentUser?.emailVerified) {
            void syncDossierToFirestoreCache(fresh).catch(() => {});
          }
          return fresh;
        }
      } catch {
        return cloudCached;
      }
    }
  }

  const res = await fetch(
    `/api/research/dossier/${encodeURIComponent(sym)}${forceRefresh ? '?refresh=true' : ''}`,
    { signal: options?.signal }
  );
  if (!res.ok) {
    throw new Error(`Company dossier request failed (${res.status})`);
  }
  const dossier = (await res.json()) as CompanyDossier;

  if (auth.currentUser?.emailVerified) {
    void syncDossierToFirestoreCache(dossier).catch(() => {});
  }
  return dossier;
}

export async function fetchMarketNewsFeed(options?: {
  symbol?: string;
  forceRefresh?: boolean;
  signal?: AbortSignal;
}): Promise<MarketNewsFeedPayload> {
  const params = new URLSearchParams();
  if (options?.symbol) params.set('symbol', options.symbol.trim().toUpperCase());
  if (options?.forceRefresh) params.set('refresh', 'true');

  const qs = params.toString();
  try {
    const res = await fetch(`/api/news/feed${qs ? `?${qs}` : ''}`, {
      signal: options?.signal
    });
    if (!res.ok) {
      throw new Error(`News feed request failed (${res.status})`);
    }
    const payload = (await res.json()) as MarketNewsFeedPayload;
    const normalized: MarketNewsFeedPayload = {
      researchedAt: payload.researchedAt || new Date().toISOString(),
      isWebGrounded: Boolean(payload.isWebGrounded),
      outlets: Array.isArray(payload.outlets) ? payload.outlets : [],
      articles: Array.isArray(payload.articles) ? payload.articles : [],
      agmBriefings: Array.isArray(payload.agmBriefings) ? payload.agmBriefings : [],
      vettedVideos: Array.isArray(payload.vettedVideos) ? payload.vettedVideos : [],
      podcasts: Array.isArray(payload.podcasts) ? payload.podcasts : [],
      publications: Array.isArray(payload.publications) ? payload.publications : [],
      trendingTopics: Array.isArray(payload.trendingTopics) ? payload.trendingTopics : [],
      tickerSentimentTrends:
        payload.tickerSentimentTrends && typeof payload.tickerSentimentTrends === 'object'
          ? payload.tickerSentimentTrends
          : {},
      engineStatus: payload.engineStatus
    };

    if (auth.currentUser?.emailVerified) {
      if (normalized.articles.length > 0) {
        void syncNewsToFirestoreCache(normalized.articles).catch(() => {});
      }
      if (
        normalized.agmBriefings.length > 0 ||
        normalized.vettedVideos.length > 0 ||
        normalized.podcasts.length > 0 ||
        normalized.publications.length > 0
      ) {
        void syncVettedMediaToFirestoreCache({
          agmBriefings: normalized.agmBriefings,
          vettedVideos: normalized.vettedVideos,
          podcasts: normalized.podcasts,
          publications: normalized.publications
        }).catch(() => {});
      }
    }
    return normalized;
  } catch (err) {
    const [fallbackArticles, fallbackMedia] = await Promise.all([
      readNewsFromFirestoreCache(),
      readVettedMediaFromFirestoreCache()
    ]);
    if (
      fallbackArticles.length > 0 ||
      fallbackMedia.agmBriefings.length > 0 ||
      fallbackMedia.vettedVideos.length > 0 ||
      fallbackMedia.podcasts.length > 0 ||
      fallbackMedia.publications.length > 0
    ) {
      return {
        researchedAt: new Date().toISOString(),
        isWebGrounded: true,
        outlets: Array.from(new Set(fallbackArticles.map((a) => a.outletName))),
        articles: fallbackArticles,
        agmBriefings: fallbackMedia.agmBriefings,
        vettedVideos: fallbackMedia.vettedVideos,
        podcasts: fallbackMedia.podcasts,
        publications: fallbackMedia.publications,
        trendingTopics: [],
        tickerSentimentTrends: {}
      };
    }
    throw err;
  }
}

export async function vetTickerMedia(
  symbol: string,
  refresh = true
): Promise<{
  symbol: string;
  companyName: string;
  researchedAt: string;
  isWebGrounded: boolean;
  agmBriefings: AgmVideoSummary[];
  vettedVideos: VettedVideoBriefing[];
  podcasts: PodcastAudioBrief[];
  publications: CorporatePublication[];
  keyPeople: CorporatePersonProfile[];
}> {
  const sym = symbol.trim().toUpperCase();
  const res = await fetch('/api/research/vet-media', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ symbol: sym, refresh })
  });
  if (!res.ok) {
    throw new Error(`Media vetting request failed (${res.status})`);
  }
  const data = await res.json();
  if (auth.currentUser?.emailVerified) {
    void syncVettedMediaToFirestoreCache({
      agmBriefings: data.agmBriefings,
      vettedVideos: data.vettedVideos,
      podcasts: data.podcasts,
      publications: data.publications
    }).catch(() => {});
  }
  return data;
}

export async function vetCommunityVideoLink(params: {
  youtubeUrl: string;
  tickerHints?: string[];
  userNote?: string;
  acceptedDisclaimer: boolean;
}): Promise<CommunityUploadVetResponse> {
  const res = await fetch('/api/research/videos/vet-submission', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params)
  });
  if (!res.ok) {
    const errPayload = await res.json().catch(() => null);
    throw new Error(errPayload?.error || `Submission vetting failed (${res.status})`);
  }
  return res.json();
}

export async function fetchCorporatePeople(
  symbol: string,
  forceRefresh = false
): Promise<{
  symbol: string;
  companyName: string;
  keyPeople: CorporatePersonProfile[];
  interlockCount: number;
  updatedAt: string;
}> {
  const sym = symbol.trim().toUpperCase();
  const res = await fetch(
    `/api/research/people/${encodeURIComponent(sym)}${forceRefresh ? '?refresh=true' : ''}`
  );
  if (!res.ok) {
    throw new Error(`Corporate people request failed (${res.status})`);
  }
  return res.json();
}

export async function fetchMediaEngineStatus(): Promise<MediaEngineStatus> {
  const res = await fetch('/api/research/engine-status');
  if (!res.ok) {
    throw new Error(`Engine status request failed (${res.status})`);
  }
  return res.json();
}

export async function triggerMediaEngineSweep(): Promise<{
  status: MediaEngineStatus;
  feed: MarketNewsFeedPayload;
}> {
  const res = await fetch('/api/research/engine-run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  });
  if (!res.ok) {
    const errPayload = await res.json().catch(() => null);
    throw new Error(errPayload?.error || `Engine sweep failed (${res.status})`);
  }
  const data = (await res.json()) as {
    status: MediaEngineStatus;
    feed: MarketNewsFeedPayload;
  };
  if (auth.currentUser?.emailVerified && data.feed) {
    if (data.feed.articles?.length > 0) {
      void syncNewsToFirestoreCache(data.feed.articles).catch(() => {});
    }
    void syncVettedMediaToFirestoreCache({
      agmBriefings: data.feed.agmBriefings,
      vettedVideos: data.feed.vettedVideos,
      podcasts: data.feed.podcasts,
      publications: data.feed.publications
    }).catch(() => {});
  }
  return data;
}
