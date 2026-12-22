import React, { useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import {
  Play,
  Download,
  Copy,
  Check,
  Maximize2,
  Minimize2,
  RefreshCw,
  Loader2,
  ChevronDown,
  ChevronUp,
  CandlestickChart,
  Building2,
  Tv,
  Calendar,
  AlertCircle,
  FileText
} from 'lucide-react';
import type { NepseStock } from '../../data/nepseData';
import type {
  BroadcastCadence,
  NewsBroadcastEdition,
  WeeklyRoadmapStatus
} from '../../types/broadcast';
import { fetchBroadcastArchive, refreshLatestBroadcast } from '../../services/broadcastClient';
import { VideoComplianceDisclaimerBanner } from './MediaIntelligenceReader';

interface Props {
  stocks: NepseStock[];
  onInspectTicker?: (symbol: string) => void;
  onOpenChart?: (symbol: string) => void;
}

function formatVideoClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const BroadcastWatchPortal: React.FC<Props> = ({
  stocks,
  onInspectTicker,
  onOpenChart
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const [broadcasts, setBroadcasts] = useState<NewsBroadcastEdition[]>([]);
  const [weeklyStatus, setWeeklyStatus] = useState<WeeklyRoadmapStatus | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [playlistTab, setPlaylistTab] = useState<BroadcastCadence>('DAILY');

  const [isLoading, setIsLoading] = useState(true);
  const [isProducing, setIsProducing] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [descriptionExpanded, setDescriptionExpanded] = useState(false);
  const [reportTab, setReportTab] = useState<'REPORT' | 'CHAPTERS'>('REPORT');
  const [isTheater, setIsTheater] = useState(false);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [brokenThumbs, setBrokenThumbs] = useState<Record<string, boolean>>({});

  const loadBroadcasts = async (silent = false) => {
    if (!silent) setIsLoading(true);
    try {
      const res = await fetchBroadcastArchive();
      setBroadcasts(res.broadcasts || []);
      setWeeklyStatus(res.weeklyStatus || null);
      setIsProducing(Boolean(res.producingNow));
      if (res.broadcasts?.length > 0) {
        setSelectedId((prev) =>
          prev && res.broadcasts.some((b) => b.id === prev) ? prev : res.broadcasts[0].id
        );
      }
      setErrorMessage(null);
    } catch (e: any) {
      if (!silent) {
        setErrorMessage(e?.message || 'Unable to load daily news broadcasts.');
      }
    } finally {
      if (!silent) setIsLoading(false);
    }
  };

  useEffect(() => {
    void loadBroadcasts(false);
  }, []);

  // Poll cleanly while the backend finishes auto-producing the first/latest MP4
  useEffect(() => {
    if (!isProducing && broadcasts.length > 0) return;
    if (!isProducing && broadcasts.length === 0 && errorMessage) return;

    const timer = setInterval(() => {
      void loadBroadcasts(true);
    }, 2500);
    return () => clearInterval(timer);
  }, [isProducing, broadcasts.length, errorMessage]);

  const selectedEdition = useMemo(() => {
    return broadcasts.find((b) => b.id === selectedId) || broadcasts[0] || null;
  }, [broadcasts, selectedId]);

  const chapterTimings = useMemo(() => {
    if (!selectedEdition) return [];
    let cursor = 0;
    return selectedEdition.scenes.map((scene, idx) => {
      const dur = Math.max(4, scene.audioDurationSec || scene.estimatedDurationSec || 18);
      const startSec = scene.startSec ?? cursor;
      const endSec = scene.endSec ?? startSec + dur;
      cursor = endSec;
      return { scene, index: idx, startSec, endSec };
    });
  }, [selectedEdition]);

  const activeChapterIndex = useMemo(() => {
    if (chapterTimings.length === 0) return 0;
    const found = chapterTimings.find(
      (c) => currentTimeSec >= c.startSec && currentTimeSec < c.endSec
    );
    return found ? found.index : chapterTimings[chapterTimings.length - 1].index;
  }, [chapterTimings, currentTimeSec]);

  const handleSelectVideo = (id: string) => {
    setSelectedId(id);
    setCurrentTimeSec(0);
  };

  const handleJumpToChapter = (startSec: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = startSec;
    setCurrentTimeSec(startSec);
    void video.play().catch(() => {});
  };

  const handleRefreshBroadcast = async () => {
    if (isRefreshing || isProducing) return;
    setIsRefreshing(true);
    setErrorMessage(null);
    try {
      const res = await refreshLatestBroadcast();
      setBroadcasts(res.broadcasts || []);
      setWeeklyStatus(res.weeklyStatus || null);
      setIsProducing(Boolean(res.producingNow));
      if (res.broadcasts?.length > 0) {
        setSelectedId(res.broadcasts[0].id);
        setCurrentTimeSec(0);
      }
    } catch (e: any) {
      setErrorMessage(e?.message || 'Unable to refresh daily market broadcast.');
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleDownloadReport = (edition: NewsBroadcastEdition) => {
    const content = `# ${edition.title}\n\n${edition.subtitle}\n\nAs of: ${edition.asOfDate}\n\n## Executive Summary\n${edition.executiveSummary}\n\n${edition.writtenReportMarkdown}\n\n## Sources\n${edition.sourcesCited.map((s) => `- ${s}`).join('\n')}\n`;
    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nepse-daily-report-${edition.asOfDate}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleCopySummary = async (edition: NewsBroadcastEdition) => {
    const text = `${edition.title}\n${edition.executiveSummary}\nNEPSE: ${edition.marketStats.nepseIndex.toFixed(2)} (${edition.marketStats.nepseChangePercent >= 0 ? '+' : ''}${edition.marketStats.nepseChangePercent.toFixed(2)}%) · Turnover NPR ${edition.marketStats.turnoverArba.toFixed(2)} Arba`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedSummary(true);
      setTimeout(() => setCopiedSummary(false), 1800);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const featuredSymbols = useMemo(() => {
    if (!selectedEdition) return [];
    return Array.from(
      new Set(selectedEdition.scenes.flatMap((s) => s.featuredSymbols || []))
    ).slice(0, 10);
  }, [selectedEdition]);

  return (
    <div className="space-y-4">
      {errorMessage && (
        <div className="px-4 py-2.5 rounded-xl bg-rose-950/35 border border-rose-500/35 text-xs font-mono text-rose-300 flex items-center justify-between gap-3">
          <span className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMessage}</span>
          </span>
          <button
            type="button"
            onClick={() => void loadBroadcasts(false)}
            className="px-3 py-1 rounded bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 cursor-pointer whitespace-nowrap shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* YouTube-Style Watch Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Primary Video Player + Channel Bar + Description (Left 8 cols, or 12 in Theater) */}
        <div className={`${isTheater ? 'xl:col-span-12' : 'xl:col-span-8'} space-y-4 min-w-0`}>
          {isLoading && !selectedEdition ? (
            <div className="aspect-video w-full rounded-xl bg-stone-950 border border-stone-800 flex flex-col items-center justify-center gap-3 text-xs font-mono text-stone-400">
              <Loader2 className="w-6 h-6 text-sky-400 animate-spin" />
              <span>Loading NEPSE Newsroom broadcasts...</span>
            </div>
          ) : !selectedEdition ? (
            <div className="aspect-video w-full rounded-xl bg-stone-950 border border-stone-800 flex flex-col items-center justify-center gap-3 px-6 text-center">
              {isProducing ? (
                <>
                  <Loader2 className="w-7 h-7 text-sky-400 animate-spin" />
                  <div className="space-y-1 max-w-md">
                    <h2 className="text-base font-display font-bold text-white">
                      Preparing Today&apos;s Market Broadcast
                    </h2>
                    <p className="text-xs text-stone-400 leading-relaxed">
                      The server is rendering today&apos;s NEPSE index wrap, floorsheet flows, and news summary video. Playback starts automatically once encoding finishes.
                    </p>
                  </div>
                </>
              ) : (
                <>
                  <Tv className="w-8 h-8 text-stone-500" />
                  <div className="space-y-1 max-w-md">
                    <h2 className="text-base font-display font-bold text-white">
                      Daily Broadcast Updating
                    </h2>
                    <p className="text-xs text-stone-400">
                      No published broadcast was found yet for the current market session.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRefreshBroadcast()}
                    disabled={isRefreshing}
                    className="px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-black font-mono font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
                    <span>Load Latest Broadcast</span>
                  </button>
                </>
              )}
            </div>
          ) : (
            <>
              {/* Native 16:9 Video Viewport (YouTube-style watch frame) */}
              <div className="relative w-full aspect-video rounded-xl overflow-hidden bg-black border border-stone-800 shadow-2xl">
                {selectedEdition.videoUrl ? (
                  <video
                    key={selectedEdition.id}
                    ref={videoRef}
                    controls
                    playsInline
                    preload="metadata"
                    poster={selectedEdition.thumbnailUrl}
                    src={selectedEdition.videoUrl}
                    onTimeUpdate={(e) => setCurrentTimeSec(e.currentTarget.currentTime)}
                    className="w-full h-full object-contain bg-black"
                  >
                    {selectedEdition.subtitlesUrl && (
                      <track
                        kind="subtitles"
                        src={selectedEdition.subtitlesUrl}
                        srcLang="en"
                        label="English Captions"
                        default
                      />
                    )}
                  </video>
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-xs font-mono text-stone-400">
                    <Loader2 className="w-6 h-6 text-sky-400 animate-spin" />
                    <span>Rendering MP4 broadcast on server...</span>
                  </div>
                )}
              </div>

              {/* Video Title & YouTube Channel / Action Row */}
              <div className="space-y-3">
                <h1 className="text-lg sm:text-xl font-display font-bold text-white leading-snug text-balance">
                  {selectedEdition.title}
                </h1>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  {/* Channel Lockup */}
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-full bg-sky-500/15 border border-sky-500/40 flex items-center justify-center text-sky-300 font-mono font-bold text-sm shrink-0">
                      NS
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-white truncate">
                        NEPSE Newsroom
                      </div>
                      <div className="text-xs text-stone-400 truncate">
                        Automated Daily Market Desk · 720p HD
                      </div>
                    </div>
                  </div>

                  {/* Watch Actions (Download, Copy Summary, Theater, Refresh) */}
                  <div className="flex flex-wrap items-center gap-2">
                    {selectedEdition.videoUrl && (
                      <a
                        href={selectedEdition.videoUrl}
                        download={`nepse-daily-broadcast-${selectedEdition.asOfDate}.mp4`}
                        className="px-3.5 py-2 rounded-lg bg-stone-900 hover:bg-stone-800 border border-stone-800 text-xs font-medium text-stone-100 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                      >
                        <Download className="w-3.5 h-3.5 text-sky-400" />
                        <span>Download MP4</span>
                      </a>
                    )}

                    <button
                      type="button"
                      onClick={() => handleDownloadReport(selectedEdition)}
                      className="px-3.5 py-2 rounded-lg bg-stone-900 hover:bg-stone-800 border border-stone-800 text-xs font-medium text-stone-100 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                    >
                      <FileText className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Report (.md)</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleCopySummary(selectedEdition)}
                      className="px-3.5 py-2 rounded-lg bg-stone-900 hover:bg-stone-800 border border-stone-800 text-xs font-medium text-stone-100 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                    >
                      {copiedSummary ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5 text-stone-400" />
                      )}
                      <span>{copiedSummary ? 'Copied' : 'Share'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setIsTheater((v) => !v)}
                      aria-label={isTheater ? 'Default view' : 'Theater mode'}
                      className="px-3 py-2 rounded-lg bg-stone-900 hover:bg-stone-800 border border-stone-800 text-xs font-medium text-stone-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                    >
                      {isTheater ? (
                        <Minimize2 className="w-3.5 h-3.5" />
                      ) : (
                        <Maximize2 className="w-3.5 h-3.5" />
                      )}
                      <span>{isTheater ? 'Default' : 'Theater'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleRefreshBroadcast()}
                      disabled={isRefreshing || isProducing}
                      aria-label="Sync latest session broadcast"
                      className="px-3 py-2 rounded-lg bg-stone-900 hover:bg-stone-800 border border-stone-800 text-xs font-medium text-stone-300 hover:text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${isRefreshing || isProducing ? 'animate-spin text-sky-400' : ''}`}
                      />
                      <span>{isRefreshing || isProducing ? 'Updating' : 'Refresh'}</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* YouTube Chapters Strip (Jump directly to any segment timestamp) */}
              {chapterTimings.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {chapterTimings.map((ch) => {
                    const isCurrent = activeChapterIndex === ch.index;
                    return (
                      <button
                        key={ch.scene.id}
                        type="button"
                        onClick={() => handleJumpToChapter(ch.startSec)}
                        className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                          isCurrent
                            ? 'bg-sky-500/15 border-sky-500/50 text-white'
                            : 'bg-stone-900/70 border-stone-800 text-stone-300 hover:bg-stone-900 hover:border-stone-700'
                        }`}
                      >
                        <div className="text-[11px] font-mono text-sky-400 tabular-nums">
                          {formatVideoClock(ch.startSec)}
                        </div>
                        <div className="text-xs font-medium truncate mt-0.5">
                          {ch.scene.kicker}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* YouTube Collapsible Description, Written Report & Featured Stocks */}
              <div className="rounded-xl bg-stone-900/75 border border-stone-800 p-4 space-y-3">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono text-stone-300 tabular-nums">
                  <span className="font-semibold text-white">{selectedEdition.asOfDate}</span>
                  <span aria-hidden="true">·</span>
                  <span>{formatVideoClock(selectedEdition.totalDurationSec)} runtime</span>
                  <span aria-hidden="true">·</span>
                  <span
                    className={
                      selectedEdition.marketStats.nepseChangePercent >= 0
                        ? 'text-emerald-400'
                        : 'text-rose-400'
                    }
                  >
                    NEPSE {selectedEdition.marketStats.nepseIndex.toFixed(2)} (
                    {selectedEdition.marketStats.nepseChangePercent >= 0 ? '+' : ''}
                    {selectedEdition.marketStats.nepseChangePercent.toFixed(2)}%)
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>Turnover NPR {selectedEdition.marketStats.turnoverArba.toFixed(2)} Arba</span>
                </div>

                <p className="text-sm text-stone-200 leading-relaxed">
                  {selectedEdition.executiveSummary}
                </p>

                {featuredSymbols.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {featuredSymbols.map((sym) => {
                      const match = stocks.find((s) => s.symbol === sym);
                      return (
                        <div
                          key={sym}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-stone-950 border border-stone-800 text-xs font-mono tabular-nums"
                        >
                          <span className="font-bold text-white">{sym}</span>
                          {match && (
                            <span
                              className={
                                match.changePercent >= 0 ? 'text-emerald-400' : 'text-rose-400'
                              }
                            >
                              {match.changePercent >= 0 ? '+' : ''}
                              {match.changePercent.toFixed(2)}%
                            </span>
                          )}
                          {onInspectTicker && (
                            <button
                              type="button"
                              onClick={() => onInspectTicker(sym)}
                              aria-label={`Inspect ${sym}`}
                              className="ml-1 text-sky-400 hover:text-sky-300 cursor-pointer"
                            >
                              <Building2 className="w-3 h-3" />
                            </button>
                          )}
                          {onOpenChart && (
                            <button
                              type="button"
                              onClick={() => onOpenChart(sym)}
                              aria-label={`Open ${sym} chart`}
                              className="text-amber-400 hover:text-amber-300 cursor-pointer"
                            >
                              <CandlestickChart className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {descriptionExpanded && (
                  <div className="pt-3 border-t border-stone-800 space-y-4">
                    <div className="flex items-center gap-1 p-1 rounded-lg bg-stone-950 border border-stone-800 w-fit text-xs font-mono">
                      <button
                        type="button"
                        onClick={() => setReportTab('REPORT')}
                        className={`px-3 py-1.5 rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                          reportTab === 'REPORT'
                            ? 'bg-stone-800 text-white font-semibold'
                            : 'text-stone-400 hover:text-stone-200'
                        }`}
                      >
                        Written Daily Report
                      </button>
                      <button
                        type="button"
                        onClick={() => setReportTab('CHAPTERS')}
                        className={`px-3 py-1.5 rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                          reportTab === 'CHAPTERS'
                            ? 'bg-stone-800 text-white font-semibold'
                            : 'text-stone-400 hover:text-stone-200'
                        }`}
                      >
                        Chapters &amp; Transcript
                      </button>
                    </div>

                    {reportTab === 'REPORT' ? (
                      <div className="prose prose-invert prose-sm max-w-none prose-headings:font-display prose-headings:text-white prose-p:text-stone-300 prose-li:text-stone-300 prose-strong:text-white">
                        <ReactMarkdown>{selectedEdition.writtenReportMarkdown}</ReactMarkdown>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {chapterTimings.map((ch) => (
                          <div
                            key={ch.scene.id}
                            className="p-3 rounded-lg bg-stone-950/70 border border-stone-800/80 space-y-1.5"
                          >
                            <div className="flex items-center justify-between gap-2 text-xs font-mono">
                              <button
                                type="button"
                                onClick={() => handleJumpToChapter(ch.startSec)}
                                className="text-sky-400 hover:text-sky-300 font-semibold cursor-pointer tabular-nums"
                              >
                                {formatVideoClock(ch.startSec)} · {ch.scene.kicker}
                              </button>
                            </div>
                            <div className="text-sm font-semibold text-white">
                              {ch.scene.headline}
                            </div>
                            <p className="text-xs text-stone-300 leading-relaxed whitespace-pre-line">
                              {ch.scene.narrationScript}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}

                    {selectedEdition.sourcesCited.length > 0 && (
                      <div className="text-xs font-mono text-stone-400 pt-2 border-t border-stone-800/80">
                        Sources: {selectedEdition.sourcesCited.join(' · ')}
                      </div>
                    )}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setDescriptionExpanded((v) => !v)}
                  className="text-xs font-semibold text-stone-300 hover:text-white inline-flex items-center gap-1 cursor-pointer"
                >
                  <span>
                    {descriptionExpanded
                      ? 'Show less'
                      : 'Show full written report, chapters & transcript'}
                  </span>
                  {descriptionExpanded ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>

              <VideoComplianceDisclaimerBanner />
            </>
          )}
        </div>

        {/* Right Column: YouTube "Up Next" Broadcast Playlist & Weekly Coming Soon */}
        <div className={`${isTheater ? 'xl:col-span-12' : 'xl:col-span-4'} space-y-4 min-w-0`}>
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-display font-bold text-white">Up Next</h2>
            <div className="flex items-center gap-1 p-1 rounded-lg bg-stone-900 border border-stone-800 text-xs font-mono">
              <button
                type="button"
                onClick={() => setPlaylistTab('DAILY')}
                className={`px-3 py-1 rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  playlistTab === 'DAILY'
                    ? 'bg-stone-800 text-white font-semibold'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                Daily ({broadcasts.length})
              </button>
              <button
                type="button"
                onClick={() => setPlaylistTab('WEEKLY')}
                className={`px-3 py-1 rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  playlistTab === 'WEEKLY'
                    ? 'bg-stone-800 text-amber-300 font-semibold'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                Weekly (Soon)
              </button>
            </div>
          </div>

          {playlistTab === 'WEEKLY' ? (
            <div className="p-4 rounded-xl bg-stone-900/75 border border-stone-800 space-y-3">
              <div className="flex items-center justify-between gap-2 text-xs font-mono">
                <span className="font-semibold text-amber-300">Weekly Edition Rollups</span>
                <span className="text-stone-400">Coming Soon</span>
              </div>
              <p className="text-xs text-stone-300 leading-relaxed">
                {weeklyStatus?.previewNote ||
                  'Weekly market video digests will automatically compile 5 NEPSE sessions into a 4–5 minute weekend video covering weekly sector rotation, multi-day broker net flows, and major NRB policy moves.'}
              </p>
              {weeklyStatus && (
                <div className="space-y-1.5 pt-1">
                  <div className="flex items-center justify-between text-xs font-mono text-stone-400 tabular-nums">
                    <span>Session Archive Progress</span>
                    <span className="text-stone-200">
                      {Math.min(
                        weeklyStatus.availableSnapshotsCount,
                        weeklyStatus.targetSessionsPerWeek
                      )}{' '}
                      / {weeklyStatus.targetSessionsPerWeek} days
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-stone-950 overflow-hidden">
                    <div
                      className="h-full bg-amber-400 transition-all duration-300"
                      style={{
                        width: `${Math.min(
                          100,
                          Math.round(
                            (weeklyStatus.availableSnapshotsCount /
                              Math.max(1, weeklyStatus.targetSessionsPerWeek)) *
                              100
                          )
                        )}%`
                      }}
                    />
                  </div>
                </div>
              )}
              <button
                type="button"
                onClick={() => setPlaylistTab('DAILY')}
                className="text-xs font-mono text-sky-400 hover:text-sky-300 underline underline-offset-2 cursor-pointer"
              >
                Back to Daily Broadcasts
              </button>
            </div>
          ) : (
            <div className="space-y-2.5">
              {broadcasts.length === 0 ? (
                <div className="p-6 rounded-xl bg-stone-900/60 border border-stone-800 text-center text-xs font-mono text-stone-400">
                  {isProducing
                    ? 'Rendering daily market broadcast video...'
                    : 'Daily NEPSE video broadcasts appear here automatically.'}
                </div>
              ) : (
                broadcasts.map((item) => {
                  const isActive = selectedEdition?.id === item.id;
                  const showThumbImg = Boolean(item.thumbnailUrl && !brokenThumbs[item.id]);
                  const idxUp = item.marketStats.nepseChangePercent >= 0;

                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleSelectVideo(item.id)}
                      className={`w-full text-left flex gap-3 p-2 rounded-xl border transition-colors cursor-pointer group ${
                        isActive
                          ? 'bg-stone-900 border-sky-500/50'
                          : 'bg-stone-950/60 border-stone-800/70 hover:bg-stone-900/80 hover:border-stone-700'
                      }`}
                    >
                      {/* 16:9 YouTube Sidebar Thumbnail */}
                      <div className="relative w-40 aspect-video rounded-lg overflow-hidden bg-stone-900 shrink-0 border border-stone-800">
                        {showThumbImg ? (
                          <img
                            src={item.thumbnailUrl}
                            alt={item.title}
                            referrerPolicy="no-referrer"
                            onError={() =>
                              setBrokenThumbs((prev) => ({ ...prev, [item.id]: true }))
                            }
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full bg-gradient-to-br from-stone-900 via-slate-900 to-stone-950 p-2 flex flex-col justify-between">
                            <span className="text-[10px] font-mono text-sky-400 font-bold">
                              NEPSE NEWSROOM
                            </span>
                            <span
                              className={`text-xs font-mono font-bold tabular-nums ${
                                idxUp ? 'text-emerald-400' : 'text-rose-400'
                              }`}
                            >
                              {item.marketStats.nepseIndex.toFixed(2)} ({idxUp ? '+' : ''}
                              {item.marketStats.nepseChangePercent.toFixed(2)}%)
                            </span>
                          </div>
                        )}

                        <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/85 text-[10px] font-mono font-semibold text-white tabular-nums">
                          {formatVideoClock(item.totalDurationSec)}
                        </span>

                        {!isActive && (
                          <div className="absolute inset-0 bg-black/25 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                            <Play className="w-6 h-6 text-white fill-white/80" />
                          </div>
                        )}
                      </div>

                      {/* Right Metadata Stack */}
                      <div className="min-w-0 flex-1 py-0.5 space-y-1">
                        <div className="text-xs font-semibold text-white line-clamp-2 leading-snug">
                          {item.title}
                        </div>
                        <div className="text-[11px] text-stone-400 truncate">
                          NEPSE Newsroom
                        </div>
                        <div className="flex items-center gap-1.5 text-[11px] font-mono text-stone-400 tabular-nums truncate">
                          <Calendar className="w-3 h-3 shrink-0 text-stone-500" />
                          <span>{item.asOfDate}</span>
                          <span aria-hidden="true">·</span>
                          <span className={idxUp ? 'text-emerald-400' : 'text-rose-400'}>
                            {idxUp ? '+' : ''}
                            {item.marketStats.nepseChangePercent.toFixed(2)}%
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })
              )}

              {/* Subtle Weekly Coming Soon Footnote */}
              <div className="p-3.5 rounded-xl bg-stone-900/50 border border-stone-800/80 space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs font-mono">
                  <span className="font-semibold text-amber-300">Weekly Market Digest</span>
                  <span className="text-stone-400">Coming Soon</span>
                </div>
                <p className="text-[11px] text-stone-400 leading-relaxed">
                  {weeklyStatus?.previewNote ||
                    'Automated 5-session weekly video recaps arrive once multi-day market archives accumulate.'}
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
