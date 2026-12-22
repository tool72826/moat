import React, { useState } from 'react';
import type { User } from 'firebase/auth';
import {
  ShieldCheck,
  ShieldAlert,
  UserCheck,
  Upload,
  Loader2,
  CheckCircle2,
  Lock
} from 'lucide-react';
import type { NepseStock } from '../../data/nepseData';
import type { CommunityUploadVideo } from '../../types/researchAndStrategy';
import {
  publishCommunityVideoToCloud,
  signInWithGoogleWorkspace
} from '../../lib/firebase';
import { vetCommunityVideoLink } from '../../services/researchClient';

interface Props {
  authUser: User | null;
  stocks: NepseStock[];
  onPublished: (upload: CommunityUploadVideo) => void;
}

export const CommunityVideoUploadPanel: React.FC<Props> = ({
  authUser,
  stocks,
  onPublished
}) => {
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [tickerInput, setTickerInput] = useState('');
  const [userNote, setUserNote] = useState('');
  const [acceptedDisclaimer, setAcceptedDisclaimer] = useState(false);

  const [isSigningIn, setIsSigningIn] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const isVerifiedUser = Boolean(authUser && authUser.emailVerified && authUser.email);

  const handleSignIn = async () => {
    setIsSigningIn(true);
    setErrorMsg(null);
    try {
      await signInWithGoogleWorkspace();
    } catch (e: any) {
      setErrorMsg(e?.message || 'Google Sign-In was cancelled or failed.');
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isVerifiedUser) {
      setErrorMsg('Verified Google Sign-In is required. Anonymous uploads are disabled.');
      return;
    }
    if (!acceptedDisclaimer) {
      setErrorMsg('Please confirm the Finance Disclaimer checkbox before submitting.');
      return;
    }
    const cleanUrl = youtubeUrl.trim();
    if (!cleanUrl) {
      setErrorMsg('Please paste a valid YouTube video URL.');
      return;
    }

    setIsVerifying(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const tickerHints = tickerInput
        .split(/[\s,]+/)
        .map((t) => t.trim().toUpperCase())
        .filter(Boolean)
        .slice(0, 8);

      const vetResult = await vetCommunityVideoLink({
        youtubeUrl: cleanUrl,
        tickerHints,
        userNote: userNote.trim(),
        acceptedDisclaimer: true
      });

      if (!vetResult.accepted) {
        setErrorMsg(
          vetResult.rejectionReason ||
            'Rejected: Only verified YouTube videos directly related to NEPSE or Nepali finance can be linked.'
        );
        return;
      }

      const published = await publishCommunityVideoToCloud({
        youtubeUrl: cleanUrl,
        vetResult
      });

      setYoutubeUrl('');
      setTickerInput('');
      setUserNote('');
      setAcceptedDisclaimer(false);
      setSuccessMsg(
        `Published "${published.title}" (${published.relevanceScore}% NEPSE relevance) under verified contributor audit ${published.auditRecordId}.`
      );
      onPublished(published);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to verify or publish the YouTube link.');
    } finally {
      setIsVerifying(false);
    }
  };

  return (
    <section className="p-4 rounded-xl bg-stone-950/90 border border-stone-800 space-y-3.5 font-sans">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-stone-800">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2 text-xs font-mono font-bold text-white">
            <Upload className="w-4 h-4 text-sky-400 shrink-0" />
            <span>Submit Verified NEPSE / Finance YouTube Video (Community Uploads)</span>
          </div>
          <p className="text-[11px] font-mono text-stone-400">
            Zero-anonymity policy: Uploads require verified Google Sign-In, automated NEPSE/finance screening, and audit logging.
          </p>
        </div>

        {isVerifiedUser && authUser && (
          <div className="flex items-center gap-1.5 text-[11px] font-mono text-emerald-300 bg-emerald-950/30 border border-emerald-500/30 px-2.5 py-1 rounded-md">
            <UserCheck className="w-3.5 h-3.5 shrink-0" />
            <span>
              Verified: {authUser.displayName || authUser.email}
            </span>
          </div>
        )}
      </div>

      {!isVerifiedUser ? (
        <div className="p-4 rounded-lg bg-stone-900/70 border border-stone-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 max-w-2xl">
            <Lock className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div className="text-xs text-stone-300 leading-relaxed">
              <strong className="text-white">Sign in required (No Anonymous Uploads):</strong>{' '}
              To protect investors against unlawful tips or off-topic spam, every linked YouTube
              video is permanently traced to a verified contributor identity, email audit ledger,
              and disclaimer acceptance timestamp.
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleSignIn()}
            disabled={isSigningIn}
            className="px-3.5 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-black text-xs font-mono font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            {isSigningIn ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <UserCheck className="w-3.5 h-3.5" />
            )}
            <span>{isSigningIn ? 'Signing In...' : 'Sign In with Google'}</span>
          </button>
        </div>
      ) : (
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
            <div className="md:col-span-6 space-y-1">
              <label className="block text-[11px] font-mono text-stone-400">
                YouTube Video URL (watch?v=... or youtu.be/...)
              </label>
              <input
                type="url"
                value={youtubeUrl}
                onChange={(e) => setYoutubeUrl(e.target.value)}
                placeholder="https://www.youtube.com/watch?v=..."
                required
                className="w-full px-3 py-2 rounded-lg bg-stone-900 border border-stone-800 focus:border-sky-500 text-xs font-mono text-white placeholder-stone-500 outline-none"
              />
            </div>

            <div className="md:col-span-3 space-y-1">
              <label className="block text-[11px] font-mono text-stone-400">
                Related Tickers (optional)
              </label>
              <input
                type="text"
                value={tickerInput}
                onChange={(e) => setTickerInput(e.target.value.toUpperCase())}
                list="community-upload-tickers"
                placeholder="NABIL, UPPER"
                className="w-full px-3 py-2 rounded-lg bg-stone-900 border border-stone-800 focus:border-sky-500 text-xs font-mono text-white placeholder-stone-500 outline-none uppercase"
              />
              <datalist id="community-upload-tickers">
                {stocks.slice(0, 120).map((s) => (
                  <option key={s.symbol} value={s.symbol}>
                    {s.name}
                  </option>
                ))}
              </datalist>
            </div>

            <div className="md:col-span-3 space-y-1">
              <label className="block text-[11px] font-mono text-stone-400">
                Topic Note (optional)
              </label>
              <input
                type="text"
                value={userNote}
                onChange={(e) => setUserNote(e.target.value)}
                placeholder="e.g., Q3 banking sector review"
                maxLength={200}
                className="w-full px-3 py-2 rounded-lg bg-stone-900 border border-stone-800 focus:border-sky-500 text-xs font-mono text-white placeholder-stone-500 outline-none"
              />
            </div>
          </div>

          <label
            data-testid="finance-disclaimer-checkbox-label"
            className="flex items-start gap-2.5 p-3 rounded-lg bg-amber-950/20 border border-amber-500/30 text-[11px] text-amber-100/90 leading-relaxed cursor-pointer"
          >
            <input
              type="checkbox"
              required
              checked={acceptedDisclaimer}
              onChange={(e) => setAcceptedDisclaimer(e.target.checked)}
              aria-label="Finance Disclaimer confirmation"
              className="mt-0.5 accent-sky-400 cursor-pointer shrink-0"
            />
            <span>
              <strong className="text-amber-300 font-mono">Finance Disclaimer:</strong>{' '}
              I confirm this YouTube video is strictly educational NEPSE or financial market
              content (not SEBON-licensed investment advice, buy/sell solicitation, rumor
              manipulation, or off-topic media). I acknowledge my verified identity ({authUser?.email}),
              timestamp, and video link are permanently recorded in the non-anonymous compliance
              audit log.
            </span>
          </label>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-[11px] font-mono text-stone-400 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>Engine checks YouTube oEmbed existence + NEPSE finance relevance before publishing.</span>
            </div>

            <button
              type="submit"
              disabled={isVerifying || !acceptedDisclaimer || !youtubeUrl.trim()}
              className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-black text-xs font-mono font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              {isVerifying ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ShieldCheck className="w-3.5 h-3.5" />
              )}
              <span>{isVerifying ? 'Checking NEPSE Relevance...' : 'Verify & Publish Video'}</span>
            </button>
          </div>
        </form>
      )}

      {errorMsg && (
        <div className="p-3 rounded-lg bg-rose-950/30 border border-rose-500/40 text-xs font-mono text-rose-300 flex items-start gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {successMsg && (
        <div className="p-3 rounded-lg bg-emerald-950/30 border border-emerald-500/40 text-xs font-mono text-emerald-300 flex items-start gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{successMsg}</span>
        </div>
      )}
    </section>
  );
};
