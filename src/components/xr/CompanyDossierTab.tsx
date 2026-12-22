import React, { useEffect, useMemo, useState } from 'react';
import {
  Briefcase,
  Building2,
  RefreshCw,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  Rocket,
  Newspaper,
  Clock,
  ChevronRight,
  ShieldCheck,
  Video,
  Users,
  ScrollText,
  Sparkles,
  ArrowUpRight
} from 'lucide-react';
import type { NepseStock } from '../../data/nepseData';
import type {
  CompanyDossier,
  CorporatePublication,
  EditorialNewsArticle,
  PersonRoleCategory
} from '../../types/researchAndStrategy';
import { fetchCompanyDossier, vetTickerMedia } from '../../services/researchClient';
import { InAppArticleModal } from '../news/InAppArticleReader';
import {
  AgmVideoSummaryReader,
  PodcastAudioReader,
  PublicationInAppReader,
  VettedYouTubeReader
} from '../news/MediaIntelligenceReader';

interface Props {
  stock: NepseStock;
  allStocks: NepseStock[];
  onInspectTicker?: (symbol: string) => void;
  onOpenChart?: (symbol: string) => void;
}

type VaultTab = 'OVERVIEW' | 'AGM_VIDEOS' | 'NOTICES' | 'PEOPLE';

export const CompanyDossierTab: React.FC<Props> = ({
  stock,
  allStocks,
  onInspectTicker,
  onOpenChart
}) => {
  const [dossier, setDossier] = useState<CompanyDossier | null>(null);
  const [vaultTab, setVaultTab] = useState<VaultTab>('OVERVIEW');
  const [peopleFilter, setPeopleFilter] = useState<'ALL' | PersonRoleCategory>('ALL');
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isVettingMedia, setIsVettingMedia] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeArticle, setActiveArticle] = useState<EditorialNewsArticle | null>(null);
  const [activePublication, setActivePublication] = useState<CorporatePublication | null>(null);

  const loadDossier = async (forceRefresh = false) => {
    if (forceRefresh) setIsRefreshing(true);
    else setIsLoading(true);
    setErrorMsg(null);
    try {
      const data = await fetchCompanyDossier(stock.symbol, { forceRefresh });
      setDossier(data);
    } catch (e: any) {
      setErrorMsg(e?.message || 'Unable to load company dossier.');
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  };

  useEffect(() => {
    setActivePublication(null);
    void loadDossier(false);
  }, [stock.symbol]);

  const handleVetTickerVideos = async () => {
    setIsVettingMedia(true);
    try {
      const intel = await vetTickerMedia(stock.symbol, true);
      setDossier((prev) =>
        prev
          ? {
              ...prev,
              agmBriefings: intel.agmBriefings,
              vettedVideos: intel.vettedVideos,
              podcasts: intel.podcasts,
              publications: intel.publications,
              keyPeople: intel.keyPeople
            }
          : prev
      );
    } catch (e: any) {
      setErrorMsg(e?.message || `Media vetting failed for ${stock.symbol}.`);
    } finally {
      setIsVettingMedia(false);
    }
  };

  const agmBriefings = dossier?.agmBriefings || [];
  const vettedVideos = dossier?.vettedVideos || [];
  const podcasts = dossier?.podcasts || [];
  const publications = dossier?.publications || [];
  const keyPeople = dossier?.keyPeople || [];

  const filteredPeople = useMemo(() => {
    if (peopleFilter === 'ALL') return keyPeople;
    return keyPeople.filter((p) => p.category === peopleFilter);
  }, [keyPeople, peopleFilter]);

  if (isLoading) {
    return (
      <div className="p-8 rounded-xl border border-stone-800 bg-stone-900/40 flex flex-col items-center justify-center gap-3 text-center">
        <Loader2 className="w-6 h-6 animate-spin text-sky-400" />
        <div className="space-y-1">
          <div className="text-xs font-mono font-bold text-white">
            Building {stock.symbol} Deep Corporate &amp; Media Vault
          </div>
          <div className="text-[11px] font-sans text-stone-400">
            Gathering AGM videos, vetting YouTube briefs against NEPSE notices, newsletters &amp; BOD interlocks...
          </div>
        </div>
      </div>
    );
  }

  if (errorMsg || !dossier) {
    return (
      <div className="p-6 rounded-xl border border-rose-500/30 bg-rose-950/20 text-center space-y-3">
        <AlertTriangle className="w-6 h-6 text-rose-400 mx-auto" />
        <p className="text-xs font-mono text-rose-300">{errorMsg || 'Dossier unavailable.'}</p>
        <button
          type="button"
          onClick={() => void loadDossier(false)}
          className="px-3.5 py-1.5 rounded-lg bg-stone-900 hover:bg-stone-800 border border-stone-700 text-xs font-mono text-white cursor-pointer"
        >
          Retry Research
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4 font-sans">
      {/* Top Dossier Header & Freshness Controls */}
      <div className="p-3.5 rounded-xl bg-stone-900/70 border border-stone-800 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5 min-w-0">
            <div className="flex items-center gap-2 text-xs font-mono flex-wrap">
              <Briefcase className="w-4 h-4 text-sky-400 shrink-0" />
              <span className="font-bold text-white uppercase tracking-wider">
                {dossier.symbol} Corporate Intelligence Vault
              </span>
              <span className="text-stone-500" aria-hidden="true">
                ·
              </span>
              <span className={dossier.isWebGrounded ? 'text-emerald-400' : 'text-stone-400'}>
                {dossier.isWebGrounded ? 'Web-Grounded + NEPSE Checked' : 'NEPSE Filing Baseline'}
              </span>
            </div>
            <div className="text-[11px] font-mono text-stone-400 tabular-nums">
              Synced {dossier.researchedAt.slice(0, 16).replace('T', ' ')} · Read &amp; watch strictly inside app
            </div>
          </div>

          <button
            type="button"
            onClick={() => void loadDossier(true)}
            disabled={isRefreshing}
            className="px-2.5 py-1 rounded-md bg-stone-950 hover:bg-stone-800 border border-stone-700 text-[11px] font-mono text-sky-300 flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3 h-3 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>{isRefreshing ? 'Updating...' : 'Refresh All Intel'}</span>
          </button>
        </div>

        {/* Vault Sub-Navigation Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-1 border-t border-stone-800 text-[11px] font-mono">
          <button
            type="button"
            onClick={() => setVaultTab('OVERVIEW')}
            className={`px-2.5 py-1.5 rounded-md border flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              vaultTab === 'OVERVIEW'
                ? 'bg-sky-500/20 text-sky-300 border-sky-500/50 font-semibold'
                : 'bg-stone-950 text-stone-400 hover:text-stone-200 border-stone-800'
            }`}
          >
            <Rocket className="w-3.5 h-3.5" />
            <span>Situation &amp; Projects</span>
          </button>
          <button
            type="button"
            onClick={() => setVaultTab('AGM_VIDEOS')}
            className={`px-2.5 py-1.5 rounded-md border flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors tabular-nums ${
              vaultTab === 'AGM_VIDEOS'
                ? 'bg-sky-500/20 text-sky-300 border-sky-500/50 font-semibold'
                : 'bg-stone-950 text-stone-400 hover:text-stone-200 border-stone-800'
            }`}
          >
            <Video className="w-3.5 h-3.5" />
            <span>AGM, Videos &amp; Audio ({agmBriefings.length + vettedVideos.length + podcasts.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setVaultTab('NOTICES')}
            className={`px-2.5 py-1.5 rounded-md border flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors tabular-nums ${
              vaultTab === 'NOTICES'
                ? 'bg-sky-500/20 text-sky-300 border-sky-500/50 font-semibold'
                : 'bg-stone-950 text-stone-400 hover:text-stone-200 border-stone-800'
            }`}
          >
            <ScrollText className="w-3.5 h-3.5" />
            <span>Notices &amp; News ({publications.length + dossier.companyNews.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setVaultTab('PEOPLE')}
            className={`px-2.5 py-1.5 rounded-md border flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors tabular-nums ${
              vaultTab === 'PEOPLE'
                ? 'bg-sky-500/20 text-sky-300 border-sky-500/50 font-semibold'
                : 'bg-stone-950 text-stone-400 hover:text-stone-200 border-stone-800'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>People &amp; Board Links ({keyPeople.length})</span>
          </button>
        </div>
      </div>

      {/* VAULT TAB 1: SITUATION & FUTURE PROJECTS */}
      {vaultTab === 'OVERVIEW' && (
        <>
          <section className="p-4 rounded-xl bg-stone-900/60 border border-stone-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-stone-800">
              <div className="flex items-center gap-2">
                <Building2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <h3 className="text-sm font-bold text-white">
                  Current Business &amp; Financial Situation
                </h3>
              </div>
              <span className="text-[11px] font-mono text-sky-300 font-semibold">
                {dossier.currentSituation.statusBadge}
              </span>
            </div>

            <h4 className="text-sm font-semibold text-stone-100 leading-snug">
              {dossier.currentSituation.headline}
            </h4>

            <div className="space-y-2 text-xs text-stone-300 leading-relaxed">
              {dossier.currentSituation.summaryParagraphs.map((p, idx) => (
                <p key={idx}>{p}</p>
              ))}
            </div>

            {dossier.currentSituation.financialHighlights.length > 0 && (
              <div className="grid grid-cols-2 gap-2 pt-1">
                {dossier.currentSituation.financialHighlights.map((item, idx) => (
                  <div
                    key={idx}
                    className="p-2.5 rounded-lg bg-stone-950/80 border border-stone-800/80 space-y-0.5"
                  >
                    <div className="text-[10px] font-mono uppercase text-stone-400">{item.label}</div>
                    <div className="text-xs sm:text-sm font-mono font-bold text-white tabular-nums">
                      {item.value}
                    </div>
                    {item.note && <div className="text-[10px] text-stone-400">{item.note}</div>}
                  </div>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-stone-800/80">
              <div className="p-2.5 rounded-lg bg-emerald-950/20 border border-emerald-500/20 space-y-1.5">
                <div className="text-[11px] font-mono font-bold text-emerald-400">
                  Operational Strengths &amp; Catalysts
                </div>
                <ul className="space-y-1">
                  {dossier.currentSituation.keyStrengths.map((str, i) => (
                    <li key={i} className="flex items-start gap-1.5 text-[11px] text-stone-300">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                      <span>{str}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="p-2.5 rounded-lg bg-rose-950/20 border border-rose-500/20 space-y-1.5">
                <div className="text-[11px] font-mono font-bold text-rose-400">
                  Key Risks &amp; Watchpoints
                </div>
                <ul className="space-y-1">
                  {dossier.currentSituation.keyRisks.map((risk, i) => (
                    <li key={i} className="flex items-start gap-1.5 text-[11px] text-stone-300">
                      <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                      <span>{risk}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </section>

          <section className="p-4 rounded-xl bg-stone-900/60 border border-stone-800 space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-stone-800">
              <div className="flex items-center gap-2">
                <Rocket className="w-4 h-4 text-amber-400 shrink-0" />
                <h3 className="text-sm font-bold text-white">
                  Future Projects &amp; Expansion Pipeline ({dossier.futureProjects.length})
                </h3>
              </div>
              <span className="text-[10px] font-mono text-stone-400">Capex &amp; Growth Roadmap</span>
            </div>

            <div className="divide-y divide-stone-800/80">
              {dossier.futureProjects.map((proj, idx) => (
                <div key={`${proj.name}-${idx}`} className="py-3 first:pt-0 last:pb-0 space-y-1.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="text-xs sm:text-sm font-bold text-white">{proj.name}</div>
                      <div className="text-[11px] font-mono text-stone-400">
                        {proj.category} · {proj.capacityOrScale} · Timeline:{' '}
                        <span className="text-sky-300">{proj.targetTimeline}</span>
                      </div>
                    </div>
                    <span className="text-[11px] font-mono font-semibold text-amber-300 shrink-0">
                      {proj.stage}
                    </span>
                  </div>

                  <p className="text-xs text-stone-300 leading-relaxed">{proj.investmentNote}</p>
                  <p className="text-[11px] text-stone-400">
                    <span className="text-emerald-400 font-mono font-semibold">Shareholder Impact: </span>
                    {proj.investorImpact}
                  </p>
                </div>
              ))}
            </div>
          </section>
        </>
      )}

      {/* VAULT TAB 2: AGM VIDEOS & VETTED YOUTUBE */}
      {vaultTab === 'AGM_VIDEOS' && (
        <div className="space-y-4">
          <div className="p-3.5 rounded-xl bg-stone-900/60 border border-stone-800 flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-stone-300">
              Embedded AGM recordings with bullet-point summaries and NEPSE-checked YouTube briefings.
            </div>
            <button
              type="button"
              onClick={() => void handleVetTickerVideos()}
              disabled={isVettingMedia}
              className="px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300 text-xs font-mono font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              {isVettingMedia ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>{isVettingMedia ? 'Discovering & Vetting...' : `Search & Vet ${stock.symbol} Videos`}</span>
            </button>
          </div>

          {agmBriefings.length === 0 && vettedVideos.length === 0 && podcasts.length === 0 ? (
            <div className="p-6 rounded-xl border border-stone-800 bg-stone-900/40 text-center space-y-2 text-xs font-mono text-stone-400">
              <p>No AGM videos, market broadcasts, or podcasts vetted yet for {stock.symbol}.</p>
            </div>
          ) : (
            <div className="space-y-4">
              {agmBriefings.map((agm) => (
                <div
                  key={agm.id}
                  className="p-4 rounded-xl bg-stone-900/50 border border-stone-800"
                >
                  <AgmVideoSummaryReader
                    agm={agm}
                    stocks={allStocks}
                    onInspectTicker={onInspectTicker}
                    onOpenChart={onOpenChart}
                  />
                </div>
              ))}

              {vettedVideos.map((vid) => (
                <div
                  key={vid.id}
                  className="p-4 rounded-xl bg-stone-900/50 border border-stone-800"
                >
                  <VettedYouTubeReader
                    video={vid}
                    stocks={allStocks}
                    onInspectTicker={onInspectTicker}
                    onOpenChart={onOpenChart}
                  />
                </div>
              ))}

              {podcasts.map((pod) => (
                <div
                  key={pod.id}
                  className="p-4 rounded-xl bg-stone-900/50 border border-stone-800"
                >
                  <PodcastAudioReader
                    podcast={pod}
                    stocks={allStocks}
                    onInspectTicker={onInspectTicker}
                    onOpenChart={onOpenChart}
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* VAULT TAB 3: OFFICIAL NOTICES, NEWSLETTERS & OUTLET NEWS */}
      {vaultTab === 'NOTICES' && (
        <div className="space-y-4">
          {activePublication && (
            <div className="p-4 rounded-xl bg-stone-900/70 border border-sky-500/40 space-y-3">
              <div className="flex items-center justify-between border-b border-stone-800 pb-2">
                <span className="text-xs font-mono text-sky-400 font-semibold">
                  Reading In-App Notice / Newsletter
                </span>
                <button
                  type="button"
                  onClick={() => setActivePublication(null)}
                  className="text-xs font-mono text-stone-400 hover:text-white cursor-pointer"
                >
                  Back to Archive
                </button>
              </div>
              <PublicationInAppReader
                publication={activePublication}
                stocks={allStocks}
                onInspectTicker={onInspectTicker}
                onOpenChart={onOpenChart}
              />
            </div>
          )}

          <section className="p-4 rounded-xl bg-stone-900/60 border border-stone-800 space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-stone-800">
              <div className="flex items-center gap-2">
                <ScrollText className="w-4 h-4 text-emerald-400 shrink-0" />
                <h3 className="text-sm font-bold text-white">
                  Official Notices &amp; Shareholder Newsletters ({publications.length})
                </h3>
              </div>
              <span className="text-[10px] font-mono text-stone-400">Zero External Redirects</span>
            </div>

            {publications.length === 0 ? (
              <div className="p-4 text-xs font-mono text-stone-400">
                No official notices or newsletters cached yet. Click Refresh All Intel above.
              </div>
            ) : (
              <div className="divide-y divide-stone-800/80">
                {publications.map((pub) => (
                  <button
                    key={pub.id}
                    type="button"
                    onClick={() => setActivePublication(pub)}
                    className="w-full text-left py-3 first:pt-0 last:pb-0 hover:bg-stone-950/60 px-2 rounded-lg transition-colors space-y-1 cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-stone-400 tabular-nums">
                      <span className="text-emerald-400 font-semibold">
                        {pub.issuerOrOutlet} · {pub.referenceCode}
                      </span>
                      <span>{pub.publishedAt}</span>
                    </div>
                    <div className="text-xs font-bold text-white flex items-start justify-between gap-2">
                      <span>{pub.title}</span>
                      <ChevronRight className="w-4 h-4 text-sky-400 shrink-0" />
                    </div>
                    <p className="text-[11px] text-stone-400 line-clamp-2">{pub.summary}</p>
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className="p-4 rounded-xl bg-stone-900/60 border border-stone-800 space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-stone-800">
              <div className="flex items-center gap-2">
                <Newspaper className="w-4 h-4 text-sky-400 shrink-0" />
                <h3 className="text-sm font-bold text-white">
                  Respected Outlet Coverage ({dossier.companyNews.length})
                </h3>
              </div>
              <span className="text-[10px] font-mono text-emerald-400">Opens In-App</span>
            </div>

            {dossier.companyNews.length === 0 ? (
              <div className="p-4 text-xs text-stone-400 font-mono">
                No company-specific news cached yet. Click Refresh All Intel above or browse the Newsroom.
              </div>
            ) : (
              <div className="divide-y divide-stone-800/80">
                {dossier.companyNews.map((art) => (
                  <button
                    key={art.id}
                    type="button"
                    onClick={() => setActiveArticle(art)}
                    className="w-full text-left py-3 first:pt-0 last:pb-0 hover:bg-stone-950/60 px-2 rounded-lg transition-colors space-y-1 cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
                      <span className="text-sky-300 font-semibold">{art.outletName}</span>
                      <span className="text-stone-400 flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        <span>{art.publishedAt}</span>
                      </span>
                    </div>
                    <div className="text-xs font-bold text-white leading-snug flex items-start justify-between gap-2">
                      <span>{art.title}</span>
                      <ChevronRight className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                    </div>
                    <p className="text-[11px] text-stone-400 line-clamp-2">{art.summary}</p>
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* VAULT TAB 4: KEY PEOPLE & CROSS-COMPANY BOARD INTERLOCKS */}
      {vaultTab === 'PEOPLE' && (
        <section className="p-4 rounded-xl bg-stone-900/60 border border-stone-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-stone-800">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-sky-400 shrink-0" />
              <h3 className="text-sm font-bold text-white">
                Leadership, Promoters &amp; Board Interlocks ({filteredPeople.length})
              </h3>
            </div>

            <div className="flex items-center gap-1 text-[11px] font-mono">
              {(['ALL', 'BOARD', 'EXECUTIVE', 'PROMOTER'] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setPeopleFilter(cat)}
                  className={`px-2 py-0.5 rounded border cursor-pointer transition-colors ${
                    peopleFilter === cat
                      ? 'bg-sky-500/20 border-sky-500/50 text-sky-300 font-semibold'
                      : 'bg-stone-950 border-stone-800 text-stone-400 hover:text-stone-200'
                  }`}
                >
                  {cat === 'ALL'
                    ? 'All'
                    : cat === 'BOARD'
                    ? 'Board'
                    : cat === 'EXECUTIVE'
                    ? 'Executive'
                    : 'Promoters'}
                </button>
              ))}
            </div>
          </div>

          {filteredPeople.length === 0 ? (
            <div className="p-6 text-center text-xs font-mono text-stone-400 space-y-2">
              <p>No profiles matched this filter for {stock.symbol}.</p>
              <button
                type="button"
                onClick={() => void loadDossier(true)}
                className="px-3 py-1 rounded bg-stone-800 text-sky-300 hover:text-white cursor-pointer"
              >
                Resolve Leadership Roster
              </button>
            </div>
          ) : (
            <div className="divide-y divide-stone-800/80">
              {filteredPeople.map((person) => (
                <div key={person.id} className="py-3.5 first:pt-0 last:pb-0 space-y-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-bold text-white">{person.fullName}</div>
                      <div className="text-[11px] font-mono text-stone-400 tabular-nums">
                        <span className="text-sky-300 font-semibold">{person.roleTitle}</span>
                        <span aria-hidden="true"> · </span>
                        <span>{person.tenureLabel}</span>
                        {person.ownershipPct !== null && (
                          <>
                            <span aria-hidden="true"> · </span>
                            <span className="text-emerald-400 font-semibold">
                              {person.ownershipPct.toFixed(2)}% Equity
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                    <span className="text-[10px] font-mono text-stone-400 uppercase">
                      {person.category}
                    </span>
                  </div>

                  {person.backgroundSummary && (
                    <p className="text-xs text-stone-300 leading-relaxed">
                      {person.backgroundSummary}
                    </p>
                  )}

                  <div className="text-[11px] text-stone-400">
                    <span className="text-amber-300 font-mono">Governance: </span>
                    {person.governanceNote}
                  </div>

                  {person.interlockingCompanies && person.interlockingCompanies.length > 0 && (
                    <div className="pt-1 flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] font-mono text-stone-400">
                        Cross-Company Board / Promoter Links:
                      </span>
                      {person.interlockingCompanies.map((link, idx) => (
                        <button
                          key={`${link.symbol}-${idx}`}
                          type="button"
                          onClick={() => onInspectTicker?.(link.symbol)}
                          className="px-2 py-0.5 rounded bg-stone-950 hover:bg-sky-500/15 border border-stone-700 hover:border-sky-500/40 text-[11px] font-mono text-sky-300 flex items-center gap-1 cursor-pointer transition-colors"
                          title={`Inspect ${link.companyName} (${link.role})`}
                        >
                          <span className="font-bold">{link.symbol}</span>
                          <span className="text-stone-400">({link.role})</span>
                          <ArrowUpRight className="w-3 h-3" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Outlet Citation Footer */}
      <div className="pt-2 border-t border-stone-800/80 flex flex-wrap items-center gap-2 text-[11px] font-mono text-stone-400">
        <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
        <span>Sources Consulted:</span>
        <span>{dossier.groundingOutlets.join(' · ')}</span>
      </div>

      {activeArticle && (
        <InAppArticleModal
          isOpen={Boolean(activeArticle)}
          onClose={() => setActiveArticle(null)}
          article={activeArticle}
          stocks={allStocks}
          onInspectTicker={onInspectTicker}
          onOpenChart={onOpenChart}
        />
      )}
    </div>
  );
};
