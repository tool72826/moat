import React, { useEffect, useRef, useState } from 'react';
import {
  Video,
  ShieldCheck,
  ShieldAlert,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  HelpCircle,
  Calendar,
  Clock,
  FileText,
  Building2,
  CandlestickChart,
  Bell,
  ScrollText,
  Headphones,
  Volume2,
  Square,
  Loader2,
  UserCheck,
  Flag,
  Trash2,
  Info
} from 'lucide-react';
import type {
  AgmVideoSummary,
  CommunityUploadVideo,
  CorporatePublication,
  PodcastAudioBrief,
  VettedVideoBriefing,
  VettingVerdict
} from '../../types/researchAndStrategy';
import type { NepseStock } from '../../data/nepseData';

const SAFE_YT_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;

function getSafeVideoId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  return SAFE_YT_ID_REGEX.test(trimmed) ? trimmed : null;
}

export const VERDICT_META: Record<
  VettingVerdict,
  { label: string; colorClass: string; Icon: React.FC<{ className?: string }> }
> = {
  VERIFIED: {
    label: 'Verified vs NEPSE Filings',
    colorClass: 'text-emerald-400',
    Icon: ShieldCheck
  },
  PARTIALLY_CORROBORATED: {
    label: 'Partially Corroborated',
    colorClass: 'text-sky-400',
    Icon: ShieldCheck
  },
  NEEDS_CAUTION: {
    label: 'Needs Caution · Unconfirmed Claims',
    colorClass: 'text-amber-400',
    Icon: ShieldAlert
  },
  UNVERIFIED_RUMOR: {
    label: 'Unverified / Disputed vs Filings',
    colorClass: 'text-rose-400',
    Icon: AlertTriangle
  }
};

export const VideoComplianceDisclaimerBanner: React.FC<{
  variant?: 'editorial' | 'community';
  uploaderName?: string;
  uploaderMaskedHandle?: string;
  auditRecordId?: string;
}> = ({ variant = 'editorial', uploaderName, uploaderMaskedHandle, auditRecordId }) => {
  return (
    <div
      role="note"
      aria-label="Non-Advisory Disclaimer"
      data-testid="non-advisory-disclaimer-banner"
      className="px-3.5 py-2.5 rounded-lg bg-amber-950/25 border border-amber-500/35 text-[11px] leading-relaxed text-amber-100/90 flex items-start gap-2.5"
    >
      <Info className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
      <div className="space-y-1">
        <div>
          <span className="font-mono font-bold text-amber-300 tracking-wide">
            Non-Advisory Disclaimer:
          </span>{' '}
          All video broadcasts, podcasts, audio briefings, and community uploads are strictly for
          educational and market research purposes — not SEBON-licensed investment advice or
          buy/sell solicitation. Always verify material figures against official NEPSE, NRB, and
          company disclosures.
        </div>
        {variant === 'community' && (
          <div className="font-mono text-[10px] text-stone-300">
            Non-Anonymous Attribution: Submitted by{' '}
            <strong className="text-white">{uploaderName || 'Verified Member'}</strong> (
            {uploaderMaskedHandle || 'verified-account'}) · Audit ID {auditRecordId || 'logged'}.
            Unlawful, manipulative, or off-topic content is logged and subject to removal.
          </div>
        )}
      </div>
    </div>
  );
};

interface AudioBriefPlayerProps {
  label: string;
  scriptText: string;
  voiceName?: 'Kore' | 'Charon' | 'Fenrir';
}

const AudioBriefPlayer: React.FC<AudioBriefPlayerProps> = ({
  label,
  scriptText,
  voiceName = 'Kore'
}) => {
  const [status, setStatus] = useState<'IDLE' | 'LOADING' | 'PLAYING' | 'ERROR'>('IDLE');
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const urlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
      if (urlRef.current) {
        URL.revokeObjectURL(urlRef.current);
        urlRef.current = null;
      }
    };
  }, [scriptText]);

  const stopPlayback = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    setStatus('IDLE');
  };

  const handleTogglePlay = async () => {
    if (status === 'PLAYING') {
      stopPlayback();
      return;
    }
    if (audioRef.current && urlRef.current) {
      setStatus('PLAYING');
      await audioRef.current.play().catch(() => {
        setStatus('ERROR');
        setErrMsg('Browser blocked audio playback. Click again to play.');
      });
      return;
    }

    setStatus('LOADING');
    setErrMsg(null);
    try {
      const res = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: scriptText.slice(0, 3500),
          style: 'Clear, calm, authoritative Nepali financial podcast host',
          voiceName
        })
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => null);
        throw new Error(errBody?.error || `Audio synthesis failed (${res.status})`);
      }
      const blob = await res.blob();
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      const objectUrl = URL.createObjectURL(blob);
      urlRef.current = objectUrl;

      const audio = new Audio(objectUrl);
      audioRef.current = audio;
      audio.onended = () => setStatus('IDLE');
      audio.onerror = () => {
        setStatus('ERROR');
        setErrMsg('Unable to decode synthesized audio stream.');
      };
      await audio.play();
      setStatus('PLAYING');
    } catch (e: any) {
      setStatus('ERROR');
      setErrMsg(e?.message || 'Unable to synthesize audio briefing.');
    }
  };

  return (
    <div className="p-3 rounded-xl bg-stone-900/80 border border-stone-800 flex flex-wrap items-center justify-between gap-2.5">
      <div className="flex items-center gap-2.5 min-w-0">
        <Headphones className="w-4 h-4 text-sky-400 shrink-0" />
        <div className="min-w-0">
          <div className="text-xs font-mono font-semibold text-white truncate">{label}</div>
          <div className="text-[11px] font-mono text-stone-400">
            {status === 'PLAYING'
              ? 'Streaming NEPSE Studio Audio Briefing'
              : status === 'LOADING'
              ? 'Synthesizing crystal-clear audio briefing...'
              : errMsg || 'Play spoken executive audio briefing in-app'}
          </div>
        </div>
      </div>

      <button
        type="button"
        onClick={() => void handleTogglePlay()}
        disabled={status === 'LOADING'}
        className={`px-3 py-1.5 rounded-lg text-xs font-mono font-bold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
          status === 'PLAYING'
            ? 'bg-rose-500/20 border border-rose-500/40 text-rose-300 hover:bg-rose-500/30'
            : 'bg-sky-500 hover:bg-sky-400 text-black disabled:opacity-60'
        }`}
      >
        {status === 'LOADING' ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
        ) : status === 'PLAYING' ? (
          <Square className="w-3.5 h-3.5" />
        ) : (
          <Volume2 className="w-3.5 h-3.5" />
        )}
        <span>
          {status === 'LOADING'
            ? 'Preparing...'
            : status === 'PLAYING'
            ? 'Stop Audio'
            : 'Play Audio Brief'}
        </span>
      </button>
    </div>
  );
};

interface TickerBarProps {
  symbols: string[];
  stocks?: NepseStock[];
  onInspectTicker?: (symbol: string) => void;
  onOpenChart?: (symbol: string) => void;
}

const ReferencedTickersBar: React.FC<TickerBarProps> = ({
  symbols,
  stocks = [],
  onInspectTicker,
  onOpenChart
}) => {
  if (!symbols || symbols.length === 0) return null;
  return (
    <section className="pt-4 border-t border-stone-800 space-y-2.5">
      <div className="text-xs font-mono text-stone-400">Referenced NEPSE Companies</div>
      <div className="flex flex-wrap gap-2">
        {symbols.map((sym) => {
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
                    ({matched.changePercent >= 0 ? '+' : ''}
                    {matched.changePercent.toFixed(2)}%)
                  </span>
                </span>
              )}
              {onInspectTicker && (
                <button
                  type="button"
                  onClick={() => onInspectTicker(sym)}
                  className="px-2 py-0.5 rounded bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/30 text-[11px] flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
                >
                  <Building2 className="w-3 h-3" />
                  <span>Dossier</span>
                </button>
              )}
              {onOpenChart && (
                <button
                  type="button"
                  onClick={() => onOpenChart(sym)}
                  className="px-2 py-0.5 rounded bg-stone-800 hover:bg-stone-700 text-stone-200 text-[11px] flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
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
  );
};

interface PlayerFrameProps {
  videoId: string | null;
  isEmbedVerified: boolean;
  title: string;
  embedCheckNote: string;
  disclaimerVariant?: 'editorial' | 'community';
  uploaderName?: string;
  uploaderMaskedHandle?: string;
  auditRecordId?: string;
  hideDisclaimer?: boolean;
}

const InAppVideoPlayerFrame: React.FC<PlayerFrameProps> = ({
  videoId,
  isEmbedVerified,
  title,
  embedCheckNote,
  disclaimerVariant = 'editorial',
  uploaderName,
  uploaderMaskedHandle,
  auditRecordId,
  hideDisclaimer = false
}) => {
  const safeId = getSafeVideoId(videoId);

  return (
    <div className="space-y-2.5">
      {!hideDisclaimer && (
        <VideoComplianceDisclaimerBanner
          variant={disclaimerVariant}
          uploaderName={uploaderName}
          uploaderMaskedHandle={uploaderMaskedHandle}
          auditRecordId={auditRecordId}
        />
      )}

      {safeId && isEmbedVerified ? (
        <div className="space-y-1.5">
          <div className="aspect-video w-full rounded-xl overflow-hidden border border-stone-800 bg-black">
            <iframe
              title={title}
              src={`https://www.youtube-nocookie.com/embed/${safeId}?rel=0&modestbranding=1`}
              className="w-full h-full"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
            />
          </div>
          <div className="flex items-center justify-between text-[11px] font-mono text-stone-400 px-0.5">
            <span className="flex items-center gap-1.5 text-emerald-400">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              <span>In-App Privacy Player · {embedCheckNote}</span>
            </span>
          </div>
        </div>
      ) : (
        <div className="p-4 rounded-xl bg-stone-900/70 border border-stone-800 flex items-start gap-3">
          <Video className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-1 text-xs">
            <div className="font-semibold text-stone-200">In-App Video Archive Notice</div>
            <p className="text-stone-400 leading-relaxed">
              {embedCheckNote ||
                'An embeddable video recording was not confirmed for this session. Verified bullet summary and cross-checked filing notes are shown directly below.'}
            </p>
          </div>
        </div>
      )}
    </div>
  );
};

export const AgmVideoSummaryReader: React.FC<{
  agm: AgmVideoSummary;
  stocks?: NepseStock[];
  onInspectTicker?: (symbol: string) => void;
  onOpenChart?: (symbol: string) => void;
}> = ({ agm, stocks, onInspectTicker, onOpenChart }) => {
  const sections: Array<{ title: string; items: string[] }> = [
    { title: 'Key Resolutions Passed', items: agm.keyResolutions },
    { title: 'Dividend & Capital Actions', items: agm.dividendAndCapital },
    { title: 'Management Q&A Highlights', items: agm.managementQaHighlights },
    { title: 'Operational & Forward Outlook', items: agm.operationalOutlook }
  ].filter((sec) => sec.items && sec.items.length > 0);

  const verdictMeta = VERDICT_META[agm.verdict || 'VERIFIED'] || VERDICT_META.VERIFIED;
  const VerdictIcon = verdictMeta.Icon;
  const agmSymbols = Array.from(
    new Set([agm.symbol, ...(agm.symbols || [])].filter((s) => s && s !== 'NEPSE'))
  );

  return (
    <article className="max-w-3xl mx-auto py-2 px-1 sm:px-3 space-y-5 font-sans text-stone-200 select-text">
      <header className="space-y-2.5 pb-4 border-b border-stone-800">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-stone-400 tabular-nums">
          <div className="flex flex-wrap items-center gap-2">
            <Video className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            <span className="text-sky-300 font-semibold">{agm.channelName}</span>
            <span aria-hidden="true">·</span>
            <span>{agm.fiscalYear}</span>
            <span aria-hidden="true">·</span>
            <span className="flex items-center gap-1">
              <Calendar className="w-3 h-3" />
              <span>{agm.meetingDate}</span>
            </span>
            <span aria-hidden="true">·</span>
            <span className="flex items-center gap-1">
              <Clock className="w-3 h-3" />
              <span>{agm.durationLabel}</span>
            </span>
          </div>

          <div className={`flex items-center gap-1.5 font-semibold ${verdictMeta.colorClass}`}>
            <VerdictIcon className="w-4 h-4 shrink-0" />
            <span>
              {verdictMeta.label} · {agm.trustScore ?? 92}/100
            </span>
          </div>
        </div>

        <h2 className="text-lg sm:text-xl font-display font-bold text-white leading-snug">
          {agm.title}
        </h2>

        {agm.summaryText && (
          <p className="text-sm text-stone-300 leading-relaxed">{agm.summaryText}</p>
        )}
      </header>

      <InAppVideoPlayerFrame
        videoId={agm.videoId}
        isEmbedVerified={agm.isEmbedVerified}
        title={agm.title}
        embedCheckNote={agm.embedCheckNote}
      />

      <div className="space-y-4">
        <div className="text-xs font-mono font-semibold text-sky-400">
          AGM Meeting Bullet-Point Summary
        </div>
        <div className="grid grid-cols-1 gap-3.5">
          {sections.map((sec) => (
            <section
              key={sec.title}
              className="p-3.5 rounded-xl bg-stone-900/60 border border-stone-800 space-y-2"
            >
              <h3 className="text-xs font-mono font-bold text-white">{sec.title}</h3>
              <ul className="space-y-1.5">
                {sec.items.map((bullet, idx) => (
                  <li
                    key={idx}
                    className="flex items-start gap-2 text-xs sm:text-sm text-stone-300 leading-relaxed"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-1" />
                    <span>{bullet}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>

      <ReferencedTickersBar
        symbols={agmSymbols}
        stocks={stocks}
        onInspectTicker={onInspectTicker}
        onOpenChart={onOpenChart}
      />
    </article>
  );
};

export const VettedYouTubeReader: React.FC<{
  video: VettedVideoBriefing;
  stocks?: NepseStock[];
  onInspectTicker?: (symbol: string) => void;
  onOpenChart?: (symbol: string) => void;
}> = ({ video, stocks, onInspectTicker, onOpenChart }) => {
  const verdictMeta = VERDICT_META[video.verdict] || VERDICT_META.PARTIALLY_CORROBORATED;
  const VerdictIcon = verdictMeta.Icon;

  const audioScript = [
    `${video.title}. Source: ${video.channelName}.`,
    video.vettingRationale,
    ...(video.summaryBullets || []).slice(0, 4)
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <article className="max-w-3xl mx-auto py-2 px-1 sm:px-3 space-y-5 font-sans text-stone-200 select-text">
      <header className="space-y-2.5 pb-4 border-b border-stone-800">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums">
          <div className="flex flex-wrap items-center gap-2 text-stone-400">
            <span className="text-sky-300 font-semibold">{video.channelName}</span>
            <span aria-hidden="true">·</span>
            <span>{video.channelTier}</span>
            <span aria-hidden="true">·</span>
            <span>{video.publishedAt}</span>
            <span aria-hidden="true">·</span>
            <span>{video.durationLabel}</span>
          </div>

          <div className={`flex items-center gap-1.5 font-semibold ${verdictMeta.colorClass}`}>
            <VerdictIcon className="w-4 h-4 shrink-0" />
            <span>
              {verdictMeta.label} · {video.trustScore}/100
            </span>
          </div>
        </div>

        <h2 className="text-lg sm:text-xl font-display font-bold text-white leading-snug">
          {video.title}
        </h2>
      </header>

      <InAppVideoPlayerFrame
        videoId={video.videoId}
        isEmbedVerified={video.isEmbedVerified}
        title={video.title}
        embedCheckNote={video.embedCheckNote}
      />

      <AudioBriefPlayer
        label="Listen to Verified Video Summary"
        scriptText={audioScript}
        voiceName="Kore"
      />

      {/* Engine Vetting & Cross-Check Scorecard */}
      <section className="p-4 rounded-xl bg-stone-900/70 border border-stone-800 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-stone-800">
          <div className={`flex items-center gap-2 text-xs font-mono font-bold ${verdictMeta.colorClass}`}>
            <VerdictIcon className="w-4 h-4 shrink-0" />
            <span>Autonomous Engine Verification &amp; Filing Check</span>
          </div>
          <span className="text-xs font-mono font-bold text-white tabular-nums">
            Trust Score: {video.trustScore} / 100
          </span>
        </div>

        <p className="text-xs sm:text-sm text-stone-300 leading-relaxed">
          {video.vettingRationale}
        </p>

        {video.claimChecks && video.claimChecks.length > 0 && (
          <div className="divide-y divide-stone-800/80 border-t border-stone-800 pt-2">
            {video.claimChecks.map((check, idx) => {
              const Icon =
                check.status === 'CORROBORATED'
                  ? CheckCircle2
                  : check.status === 'CONTRADICTED'
                  ? XCircle
                  : HelpCircle;
              const statusColor =
                check.status === 'CORROBORATED'
                  ? 'text-emerald-400'
                  : check.status === 'CONTRADICTED'
                  ? 'text-rose-400'
                  : 'text-amber-400';

              return (
                <div key={idx} className="py-2.5 flex items-start gap-2.5 text-xs">
                  <Icon className={`w-4 h-4 shrink-0 mt-0.5 ${statusColor}`} />
                  <div className="space-y-0.5 min-w-0">
                    <div className="text-stone-100 font-medium leading-snug">{check.claim}</div>
                    <div className="text-[11px] font-mono text-stone-400">
                      <span className={`font-semibold ${statusColor}`}>{check.status}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{check.matchedNoticeOrFiling}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {video.summaryBullets && video.summaryBullets.length > 0 && (
        <section className="p-4 rounded-xl bg-stone-900/50 border border-stone-800 space-y-2.5">
          <div className="text-xs font-mono font-bold text-sky-400">Key Broadcast Takeaways</div>
          <ul className="space-y-1.5">
            {video.summaryBullets.map((b, i) => (
              <li key={i} className="flex items-start gap-2 text-xs sm:text-sm text-stone-300">
                <CheckCircle2 className="w-3.5 h-3.5 text-sky-400 shrink-0 mt-1" />
                <span>{b}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {video.corroboratingNotices && video.corroboratingNotices.length > 0 && (
        <div className="text-[11px] font-mono text-stone-400 flex flex-wrap items-center gap-1.5">
          <Bell className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span>Corroborating Filings:</span>
          <span>{video.corroboratingNotices.join(' · ')}</span>
        </div>
      )}

      <ReferencedTickersBar
        symbols={video.symbols}
        stocks={stocks}
        onInspectTicker={onInspectTicker}
        onOpenChart={onOpenChart}
      />
    </article>
  );
};

export const PodcastAudioReader: React.FC<{
  podcast: PodcastAudioBrief;
  stocks?: NepseStock[];
  onInspectTicker?: (symbol: string) => void;
  onOpenChart?: (symbol: string) => void;
}> = ({ podcast, stocks, onInspectTicker, onOpenChart }) => {
  const verdictMeta = VERDICT_META[podcast.verdict] || VERDICT_META.VERIFIED;
  const VerdictIcon = verdictMeta.Icon;

  return (
    <article className="max-w-3xl mx-auto py-2 px-1 sm:px-3 space-y-5 font-sans text-stone-200 select-text">
      <header className="space-y-2.5 pb-4 border-b border-stone-800">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums">
          <div className="flex flex-wrap items-center gap-2 text-stone-400">
            <Headphones className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            <span className="text-sky-300 font-semibold">{podcast.showName}</span>
            <span aria-hidden="true">·</span>
            <span>{podcast.hostOrOutlet}</span>
            <span aria-hidden="true">·</span>
            <span>{podcast.publishedAt}</span>
            <span aria-hidden="true">·</span>
            <span>{podcast.durationLabel}</span>
          </div>

          <div className={`flex items-center gap-1.5 font-semibold ${verdictMeta.colorClass}`}>
            <VerdictIcon className="w-4 h-4 shrink-0" />
            <span>
              {verdictMeta.label} · {podcast.trustScore}/100
            </span>
          </div>
        </div>

        <h2 className="text-lg sm:text-xl font-display font-bold text-white leading-snug">
          {podcast.title}
        </h2>
        <p className="text-sm text-stone-300 leading-relaxed">{podcast.summaryText}</p>
      </header>

      <VideoComplianceDisclaimerBanner variant="editorial" />

      <AudioBriefPlayer
        label={`${podcast.showName} · Spoken Audio Episode`}
        scriptText={podcast.audioScript || podcast.summaryText}
        voiceName="Charon"
      />

      {podcast.videoId && podcast.isEmbedVerified && (
        <InAppVideoPlayerFrame
          videoId={podcast.videoId}
          isEmbedVerified={podcast.isEmbedVerified}
          title={podcast.title}
          embedCheckNote={podcast.embedCheckNote}
          hideDisclaimer={true}
        />
      )}

      <section className="p-4 rounded-xl bg-stone-900/70 border border-stone-800 space-y-2.5">
        <div className="text-xs font-mono font-bold text-emerald-400 flex items-center gap-1.5">
          <ShieldCheck className="w-4 h-4" />
          <span>Audio Verification &amp; Show Notes</span>
        </div>
        <p className="text-xs sm:text-sm text-stone-300 leading-relaxed">
          {podcast.vettingRationale}
        </p>
        {podcast.keyTopics && podcast.keyTopics.length > 0 && (
          <ul className="space-y-1.5 pt-2 border-t border-stone-800">
            {podcast.keyTopics.map((topic, idx) => (
              <li key={idx} className="flex items-start gap-2 text-xs sm:text-sm text-stone-300">
                <CheckCircle2 className="w-3.5 h-3.5 text-sky-400 shrink-0 mt-1" />
                <span>{topic}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {podcast.audioScript && (
        <section className="p-4 rounded-xl bg-stone-900/40 border border-stone-800 space-y-2">
          <div className="text-xs font-mono font-bold text-stone-400">Episode Briefing Script</div>
          <p className="text-xs sm:text-sm text-stone-300 leading-relaxed whitespace-pre-line">
            {podcast.audioScript}
          </p>
        </section>
      )}

      <ReferencedTickersBar
        symbols={podcast.symbols}
        stocks={stocks}
        onInspectTicker={onInspectTicker}
        onOpenChart={onOpenChart}
      />
    </article>
  );
};

export const CommunityUploadReader: React.FC<{
  upload: CommunityUploadVideo;
  currentUserUid?: string | null;
  stocks?: NepseStock[];
  onInspectTicker?: (symbol: string) => void;
  onOpenChart?: (symbol: string) => void;
  onDeleteUpload?: (uploadId: string) => Promise<void>;
  onReportUpload?: (uploadId: string, reason: string) => Promise<void>;
}> = ({
  upload,
  currentUserUid,
  stocks,
  onInspectTicker,
  onOpenChart,
  onDeleteUpload,
  onReportUpload
}) => {
  const verdictMeta = VERDICT_META[upload.verdict] || VERDICT_META.PARTIALLY_CORROBORATED;
  const VerdictIcon = verdictMeta.Icon;

  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState('');
  const [isSubmittingMod, setIsSubmittingMod] = useState(false);
  const [modFeedback, setModFeedback] = useState<string | null>(null);

  const isOwner = Boolean(currentUserUid && currentUserUid === upload.uploaderUid);

  const handleReportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onReportUpload || !reportReason.trim()) return;
    setIsSubmittingMod(true);
    setModFeedback(null);
    try {
      await onReportUpload(upload.uploadId, reportReason.trim());
      setModFeedback('Compliance report logged. Thank you for keeping NEPSE Community safe.');
      setReportReason('');
      setReportOpen(false);
    } catch (err: any) {
      setModFeedback(err?.message || 'Unable to submit moderation report.');
    } finally {
      setIsSubmittingMod(false);
    }
  };

  const handleDelete = async () => {
    if (!onDeleteUpload) return;
    setIsSubmittingMod(true);
    setModFeedback(null);
    try {
      await onDeleteUpload(upload.uploadId);
    } catch (err: any) {
      setModFeedback(err?.message || 'Unable to delete upload.');
      setIsSubmittingMod(false);
    }
  };

  return (
    <article className="max-w-3xl mx-auto py-2 px-1 sm:px-3 space-y-5 font-sans text-stone-200 select-text">
      <header className="space-y-2.5 pb-4 border-b border-stone-800">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums">
          <div className="flex flex-wrap items-center gap-2 text-stone-400">
            <span className="text-sky-300 font-semibold">{upload.channelName}</span>
            <span aria-hidden="true">·</span>
            <span>{upload.relevanceCategory}</span>
            <span aria-hidden="true">·</span>
            <span className="text-emerald-400 font-semibold">
              {upload.relevanceScore}% NEPSE Match
            </span>
          </div>

          <div className={`flex items-center gap-1.5 font-semibold ${verdictMeta.colorClass}`}>
            <VerdictIcon className="w-4 h-4 shrink-0" />
            <span>Trust {upload.trustScore}/100</span>
          </div>
        </div>

        <h2 className="text-lg sm:text-xl font-display font-bold text-white leading-snug">
          {upload.title}
        </h2>

        {/* Non-Anonymous Contributor Accountability Metadata */}
        <div className="p-2.5 rounded-lg bg-stone-900/90 border border-stone-800 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
          <div className="flex flex-wrap items-center gap-2 text-stone-300">
            <UserCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span>
              Contributor: <strong className="text-white">{upload.uploaderName}</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span className="text-stone-400">{upload.uploaderMaskedHandle}</span>
            <span aria-hidden="true">·</span>
            <span className="text-stone-400">Audit {upload.auditRecordId.slice(0, 18)}</span>
          </div>

          <div className="text-stone-400 tabular-nums">
            Published {upload.createdAtIso.slice(0, 10)}
          </div>
        </div>

        {upload.status === 'FLAGGED_REVIEW' && (
          <div className="px-3 py-2 rounded-lg bg-rose-950/30 border border-rose-500/40 text-xs font-mono text-rose-300 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              Flagged for compliance review ({upload.flagCount} community report(s)). Exercise heightened caution.
            </span>
          </div>
        )}
      </header>

      <InAppVideoPlayerFrame
        videoId={upload.videoId}
        isEmbedVerified={true}
        title={upload.title}
        embedCheckNote="User-submitted YouTube embed passed NEPSE relevance & oEmbed checks"
        disclaimerVariant="community"
        uploaderName={upload.uploaderName}
        uploaderMaskedHandle={upload.uploaderMaskedHandle}
        auditRecordId={upload.auditRecordId}
      />

      <section className="p-4 rounded-xl bg-stone-900/70 border border-stone-800 space-y-2.5">
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-stone-800 text-xs font-mono">
          <span className={`font-bold flex items-center gap-1.5 ${verdictMeta.colorClass}`}>
            <VerdictIcon className="w-4 h-4" />
            <span>Automated Compliance &amp; NEPSE Relevance Audit</span>
          </span>
          <span className="text-stone-400 tabular-nums">Relevance {upload.relevanceScore}/100</span>
        </div>

        <p className="text-xs sm:text-sm text-stone-300 leading-relaxed">
          {upload.vettingRationale}
        </p>

        {upload.summaryBullets && upload.summaryBullets.length > 0 && (
          <ul className="space-y-1.5 pt-2 border-t border-stone-800">
            {upload.summaryBullets.map((b, idx) => (
              <li key={idx} className="flex items-start gap-2 text-xs sm:text-sm text-stone-300">
                <CheckCircle2 className="w-3.5 h-3.5 text-sky-400 shrink-0 mt-1" />
                <span>{b}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <ReferencedTickersBar
        symbols={upload.symbols}
        stocks={stocks}
        onInspectTicker={onInspectTicker}
        onOpenChart={onOpenChart}
      />

      {/* Accountability Controls: Delete (Owner) / Report (Verified Users) */}
      <section className="pt-3 border-t border-stone-800 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
          <span className="text-stone-400">
            Disclaimer Consent v{upload.disclaimerVersion} · Accepted {upload.disclaimerAcceptedAt.slice(0, 16).replace('T', ' ')}
          </span>

          <div className="flex items-center gap-2">
            {isOwner && onDeleteUpload && (
              <button
                type="button"
                onClick={() => void handleDelete()}
                disabled={isSubmittingMod}
                className="px-2.5 py-1 rounded bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/40 text-rose-300 flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Remove My Upload</span>
              </button>
            )}
            {onReportUpload && (
              <button
                type="button"
                onClick={() => setReportOpen((v) => !v)}
                className="px-2.5 py-1 rounded bg-stone-900 hover:bg-stone-800 border border-stone-700 text-stone-300 flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Flag className="w-3.5 h-3.5 text-amber-400" />
                <span>Report Issue ({upload.flagCount})</span>
              </button>
            )}
          </div>
        </div>

        {reportOpen && (
          <form onSubmit={(e) => void handleReportSubmit(e)} className="p-3 rounded-lg bg-stone-900 border border-stone-800 space-y-2">
            <label className="block text-xs font-mono text-stone-300">
              Reason for Compliance / Moderation Report
            </label>
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={reportReason}
                onChange={(e) => setReportReason(e.target.value)}
                placeholder="e.g., Misleading financial claim, off-topic content, unlicensed price tip..."
                className="flex-1 min-w-[200px] px-3 py-1.5 rounded bg-stone-950 border border-stone-700 text-xs font-mono text-white outline-none focus:border-amber-500"
              />
              <button
                type="submit"
                disabled={isSubmittingMod || reportReason.trim().length < 4}
                className="px-3 py-1.5 rounded bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-black text-xs font-mono font-bold cursor-pointer whitespace-nowrap shrink-0"
              >
                {isSubmittingMod ? 'Submitting...' : 'Submit Report'}
              </button>
            </div>
          </form>
        )}

        {modFeedback && (
          <div className="text-xs font-mono text-amber-300">{modFeedback}</div>
        )}
      </section>
    </article>
  );
};

export const PublicationInAppReader: React.FC<{
  publication: CorporatePublication;
  stocks?: NepseStock[];
  onInspectTicker?: (symbol: string) => void;
  onOpenChart?: (symbol: string) => void;
}> = ({ publication, stocks, onInspectTicker, onOpenChart }) => {
  const kindLabel =
    publication.kind === 'NEWSLETTER'
      ? 'Shareholder Newsletter'
      : publication.kind === 'AGM_CALL'
      ? 'AGM Notice & Resolution'
      : publication.kind === 'REGULATORY_CIRCULAR'
      ? 'NRB / SEBON Circular'
      : 'Official Exchange Notice';

  const verdictMeta = VERDICT_META[publication.verdict || 'VERIFIED'] || VERDICT_META.VERIFIED;
  const VerdictIcon = verdictMeta.Icon;

  return (
    <article className="max-w-3xl mx-auto py-2 px-1 sm:px-3 space-y-5 font-sans text-stone-200 select-text">
      <header className="space-y-2.5 pb-4 border-b border-stone-800">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-stone-400 tabular-nums">
          <div className="flex flex-wrap items-center gap-2">
            <ScrollText className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            <span className="text-sky-300 font-semibold">{publication.issuerOrOutlet}</span>
            <span aria-hidden="true">·</span>
            <span>{kindLabel}</span>
            {publication.referenceCode && (
              <>
                <span aria-hidden="true">·</span>
                <span>Ref {publication.referenceCode}</span>
              </>
            )}
          </div>
          <div className="flex items-center gap-2.5">
            <span className={`flex items-center gap-1 font-semibold ${verdictMeta.colorClass}`}>
              <VerdictIcon className="w-3.5 h-3.5 shrink-0" />
              <span>Trust {publication.trustScore ?? 94}/100</span>
            </span>
            <span aria-hidden="true">·</span>
            <span className="flex items-center gap-1">
              <Calendar className="w-3 h-3" />
              <span>{publication.publishedAt}</span>
            </span>
          </div>
        </div>

        <h2 className="text-lg sm:text-xl font-display font-bold text-white leading-snug">
          {publication.title}
        </h2>
        <p className="text-sm text-stone-300 leading-relaxed">{publication.summary}</p>
      </header>

      {publication.bulletPoints && publication.bulletPoints.length > 0 && (
        <section className="p-4 rounded-xl bg-stone-900/60 border border-stone-800 space-y-2">
          <div className="text-xs font-mono font-bold text-sky-400 flex items-center gap-1.5">
            <FileText className="w-3.5 h-3.5" />
            <span>Key Filing Highlights</span>
          </div>
          <ul className="space-y-1.5">
            {publication.bulletPoints.map((pt, idx) => (
              <li key={idx} className="flex items-start gap-2 text-xs sm:text-sm text-stone-300">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-1" />
                <span>{pt}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="space-y-3.5 text-[15px] leading-[1.72] text-stone-200">
        {publication.fullTextParagraphs.map((para, idx) => (
          <p key={idx}>{para}</p>
        ))}
      </div>

      <ReferencedTickersBar
        symbols={publication.symbols}
        stocks={stocks}
        onInspectTicker={onInspectTicker}
        onOpenChart={onOpenChart}
      />
    </article>
  );
};
