import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type {
  AgmVideoSummary,
  CommunityUploadVideo,
  CommunityUploadVetResponse,
  CompanyDossier,
  CorporatePersonProfile,
  CorporatePublication,
  EditorialNewsArticle,
  PodcastAudioBrief,
  PlaybookAuditProof,
  StrategyBlueprint,
  VettedVideoBriefing,
  WalkForwardResultPayload,
  BacktestResultPayload
} from '../types/researchAndStrategy';
import type {
  IntelligencePortfolioInput,
  RiskMandatePolicy,
  RiskMonteCarloSnapshot,
  VerifiedMarketDiscovery
} from '../types/intelligenceCore';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

let connectionTested = false;

export async function testConnection(): Promise<void> {
  if (connectionTested) return;
  connectionTested = true;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();

export function subscribeAuthUser(cb: (user: User | null) => void): () => void {
  return onAuthStateChanged(auth, cb);
}

export async function signInWithGoogleWorkspace(): Promise<User | null> {
  const provider = new GoogleAuthProvider();
  const result = await signInWithPopup(auth, provider);
  if (result.user?.emailVerified) {
    await ensureUserWorkspaceDoc(result.user.uid);
  }
  return result.user;
}

export async function signOutWorkspace(): Promise<void> {
  await signOut(auth);
}

function sanitizeDocId(raw: string, fallback = 'doc_1'): string {
  const clean = String(raw || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return clean || fallback;
}

async function ensureUserWorkspaceDoc(uid: string, listName = 'Active NEPSE Tray'): Promise<void> {
  const cleanName = String(listName || 'Active NEPSE Tray').trim().slice(0, 80) || 'Active NEPSE Tray';
  const workspacePath = `users/${uid}`;
  const workspaceRef = doc(db, 'users', uid);
  try {
    const existingWs = await getDoc(workspaceRef);
    if (!existingWs.exists()) {
      await setDoc(workspaceRef, {
        ownerId: uid,
        activeWatchlistName: cleanName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, workspacePath);
  }
}

export async function syncWatchlistToCloud(symbols: string[], listName = 'Active NEPSE Tray'): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;

  const cleanSymbols = Array.from(
    new Set(symbols.map((s) => String(s || '').trim().toUpperCase()).filter((s) => s.length >= 1 && s.length <= 16))
  ).slice(0, 100);
  const cleanName = String(listName || 'Active NEPSE Tray').trim().slice(0, 64) || 'Active NEPSE Tray';
  const uid = user.uid;

  const workspacePath = `users/${uid}`;
  const workspaceRef = doc(db, 'users', uid);
  try {
    const existingWs = await getDoc(workspaceRef);
    if (!existingWs.exists()) {
      await setDoc(workspaceRef, {
        ownerId: uid,
        activeWatchlistName: cleanName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(workspaceRef, {
        activeWatchlistName: cleanName,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, workspacePath);
  }

  const watchlistPath = `users/${uid}/watchlists/primary`;
  const watchlistRef = doc(db, 'users', uid, 'watchlists', 'primary');
  try {
    const existingWl = await getDoc(watchlistRef);
    if (!existingWl.exists()) {
      await setDoc(watchlistRef, {
        ownerId: uid,
        workspaceId: uid,
        name: cleanName,
        symbols: cleanSymbols,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(watchlistRef, {
        name: cleanName,
        symbols: cleanSymbols,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, watchlistPath);
  }
}

// --- Firestore Company Dossier & News Cache ---

export async function readDossierFromFirestoreCache(symbol: string): Promise<CompanyDossier | null> {
  const sym = sanitizeDocId(symbol.toUpperCase());
  const docPath = `tickerDossiers/${sym}`;
  try {
    const snap = await getDoc(doc(db, 'tickerDossiers', sym));
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      symbol: d.symbol,
      companyName: d.companyName,
      sector: d.sector,
      researchedAt: d.researchedAt,
      isWebGrounded: true,
      groundingOutlets: Array.isArray(d.groundingOutlets) ? d.groundingOutlets : [],
      currentSituation: d.currentSituation,
      futureProjects: Array.isArray(d.futureProjects) ? d.futureProjects : [],
      companyNews: [],
      agmBriefings: Array.isArray(d.agmBriefings) ? d.agmBriefings : [],
      vettedVideos: Array.isArray(d.vettedVideos) ? d.vettedVideos : [],
      publications: Array.isArray(d.publications) ? d.publications : [],
      keyPeople: Array.isArray(d.keyPeople) ? d.keyPeople : [],
    } as CompanyDossier;
  } catch (error) {
    // Non-blocking fallback when unauthenticated or rules reject missing cache
    console.debug(`[FirestoreCache] Read skipped for ${docPath}:`, error);
    return null;
  }
}

export async function syncDossierToFirestoreCache(dossier: CompanyDossier): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;

  const sym = sanitizeDocId(dossier.symbol.toUpperCase());
  const docPath = `tickerDossiers/${sym}`;
  const ref = doc(db, 'tickerDossiers', sym);
  const safePeople: CorporatePersonProfile[] = (dossier.keyPeople || []).slice(0, 25).map((p, idx) => ({
    id: sanitizeDocId(p.id || `person_${sym}_${idx}`),
    fullName: String(p.fullName || 'Board Representative').slice(0, 100),
    roleTitle: String(p.roleTitle || 'Director').slice(0, 100),
    category: p.category === 'EXECUTIVE' || p.category === 'PROMOTER' ? p.category : 'BOARD',
    tenureLabel: String(p.tenureLabel || 'Current Term').slice(0, 60),
    ownershipPct: typeof p.ownershipPct === 'number' && Number.isFinite(p.ownershipPct) ? p.ownershipPct : null,
    backgroundSummary: String(p.backgroundSummary || '').slice(0, 600),
    governanceNote: String(p.governanceNote || '').slice(0, 400),
    interlockingCompanies: (p.interlockingCompanies || []).slice(0, 12).map((link) => ({
      symbol: String(link.symbol || '').slice(0, 20),
      companyName: String(link.companyName || '').slice(0, 120),
      role: String(link.role || '').slice(0, 80),
    })),
  }));

  const payload = {
    symbol: sym,
    companyName: String(dossier.companyName || sym).slice(0, 140),
    sector: String(dossier.sector || 'NEPSE').slice(0, 80),
    visibility: 'public',
    updatedBy: user.uid,
    researchedAt: String(dossier.researchedAt || new Date().toISOString()).slice(0, 64),
    currentSituation: dossier.currentSituation,
    futureProjects: (dossier.futureProjects || []).slice(0, 15),
    groundingOutlets: (dossier.groundingOutlets || []).map((o) => String(o).slice(0, 80)).slice(0, 20),
    agmBriefings: (dossier.agmBriefings || []).slice(0, 10),
    vettedVideos: (dossier.vettedVideos || []).slice(0, 15),
    publications: (dossier.publications || []).slice(0, 20),
    keyPeople: safePeople,
  };

  try {
    const existingSnap = await getDoc(ref);
    if (!existingSnap.exists()) {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        companyName: payload.companyName,
        sector: payload.sector,
        updatedBy: payload.updatedBy,
        researchedAt: payload.researchedAt,
        currentSituation: payload.currentSituation,
        futureProjects: payload.futureProjects,
        groundingOutlets: payload.groundingOutlets,
        agmBriefings: payload.agmBriefings,
        vettedVideos: payload.vettedVideos,
        publications: payload.publications,
        keyPeople: payload.keyPeople,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export async function readNewsFromFirestoreCache(): Promise<EditorialNewsArticle[]> {
  const pathStr = 'marketNews';
  try {
    const q = query(
      collection(db, pathStr),
      where('visibility', '==', 'public'),
      limit(30)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: data.articleId || d.id,
        title: data.title,
        summary: data.summary,
        outletName: data.outletName,
        category: data.category,
        sentiment: data.sentiment,
        publishedAt: data.publishedAt,
        symbols: Array.isArray(data.symbols) ? data.symbols : [],
        bodyParagraphs: Array.isArray(data.bodyParagraphs) ? data.bodyParagraphs : [],
        takeaways: Array.isArray(data.takeaways) ? data.takeaways : []
      } as EditorialNewsArticle;
    });
  } catch (error) {
    console.debug('[FirestoreCache] News cache read skipped:', error);
    return [];
  }
}

export async function syncNewsToFirestoreCache(articles: EditorialNewsArticle[]): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || articles.length === 0) return;

  for (const art of articles.slice(0, 8)) {
    const artId = sanitizeDocId(art.id, `news_${Date.now()}`);
    const docPath = `marketNews/${artId}`;
    const ref = doc(db, 'marketNews', artId);
    try {
      const existingSnap = await getDoc(ref);
      const base = {
        articleId: artId,
        title: String(art.title).slice(0, 240),
        summary: String(art.summary).slice(0, 1200),
        outletName: String(art.outletName).slice(0, 80),
        category: String(art.category).slice(0, 40),
        sentiment: art.sentiment,
        publishedAt: String(art.publishedAt).slice(0, 40),
        visibility: 'public',
        updatedBy: user.uid,
        symbols: (art.symbols || []).map((s) => String(s).slice(0, 20)).slice(0, 20),
        bodyParagraphs: (art.bodyParagraphs || []).map((p) => String(p).slice(0, 3000)).slice(0, 20),
        takeaways: (art.takeaways || []).map((t) => String(t).slice(0, 400)).slice(0, 10),
      };
      if (!existingSnap.exists()) {
        await setDoc(ref, {
          ...base,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(ref, {
          title: base.title,
          summary: base.summary,
          outletName: base.outletName,
          category: base.category,
          sentiment: base.sentiment,
          publishedAt: base.publishedAt,
          updatedBy: base.updatedBy,
          symbols: base.symbols,
          bodyParagraphs: base.bodyParagraphs,
          takeaways: base.takeaways,
          updatedAt: serverTimestamp(),
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, docPath);
    }
  }
}

export async function readVettedMediaFromFirestoreCache(): Promise<{
  agmBriefings: AgmVideoSummary[];
  vettedVideos: VettedVideoBriefing[];
  podcasts: PodcastAudioBrief[];
  publications: CorporatePublication[];
}> {
  const pathStr = 'vettedMedia';
  try {
    const q = query(
      collection(db, pathStr),
      where('visibility', '==', 'public'),
      limit(36)
    );
    const snap = await getDocs(q);
    const agmBriefings: AgmVideoSummary[] = [];
    const vettedVideos: VettedVideoBriefing[] = [];
    const podcasts: PodcastAudioBrief[] = [];
    const publications: CorporatePublication[] = [];

    for (const d of snap.docs) {
      const data = d.data();
      const payload = (data.payload || {}) as Record<string, any>;
      if (data.mediaType === 'AGM_VIDEO') {
        agmBriefings.push({
          id: data.mediaId || d.id,
          symbol: String(payload.symbol || data.symbols?.[0] || 'NEPSE'),
          companyName: String(payload.companyName || data.title),
          title: data.title,
          fiscalYear: String(payload.fiscalYear || ''),
          meetingDate: data.publishedAt,
          videoId: data.videoId ? String(data.videoId) : null,
          channelName: data.channelOrIssuer,
          durationLabel: String(payload.durationLabel || 'Recorded Session'),
          isEmbedVerified: Boolean(payload.isEmbedVerified && data.videoId),
          embedCheckNote: String(payload.embedCheckNote || ''),
          summaryText: String(payload.summaryText || ''),
          keyResolutions: Array.isArray(payload.keyResolutions) ? payload.keyResolutions : (data.summaryBullets || []),
          dividendAndCapital: Array.isArray(payload.dividendAndCapital) ? payload.dividendAndCapital : [],
          managementQaHighlights: Array.isArray(payload.managementQaHighlights) ? payload.managementQaHighlights : [],
          operationalOutlook: Array.isArray(payload.operationalOutlook) ? payload.operationalOutlook : [],
          sourceLabel: String(payload.sourceLabel || data.channelOrIssuer)
        });
      } else if (data.mediaType === 'VETTED_YOUTUBE') {
        vettedVideos.push({
          id: data.mediaId || d.id,
          title: data.title,
          channelName: data.channelOrIssuer,
          channelTier: payload.channelTier || 'Independent Analyst',
          publishedAt: data.publishedAt,
          videoId: data.videoId ? String(data.videoId) : null,
          durationLabel: String(payload.durationLabel || 'Video Briefing'),
          symbols: Array.isArray(data.symbols) ? data.symbols : [],
          isEmbedVerified: Boolean(payload.isEmbedVerified && data.videoId),
          embedCheckNote: String(payload.embedCheckNote || ''),
          verdict: data.verdict,
          trustScore: Number(data.trustScore || 0),
          vettingRationale: String(payload.vettingRationale || ''),
          summaryBullets: Array.isArray(data.summaryBullets) ? data.summaryBullets : [],
          claimChecks: Array.isArray(payload.claimChecks) ? payload.claimChecks : [],
          corroboratingNotices: Array.isArray(payload.corroboratingNotices) ? payload.corroboratingNotices : []
        });
      } else if (data.mediaType === 'PODCAST') {
        podcasts.push({
          id: data.mediaId || d.id,
          title: data.title,
          showName: String(payload.showName || data.channelOrIssuer),
          hostOrOutlet: data.channelOrIssuer,
          publishedAt: data.publishedAt,
          durationLabel: String(payload.durationLabel || 'Audio Brief'),
          videoId: data.videoId ? String(data.videoId) : null,
          isEmbedVerified: Boolean(payload.isEmbedVerified && data.videoId),
          embedCheckNote: String(payload.embedCheckNote || ''),
          symbols: Array.isArray(data.symbols) ? data.symbols : [],
          verdict: data.verdict,
          trustScore: Number(data.trustScore || 0),
          vettingRationale: String(payload.vettingRationale || ''),
          summaryText: String(payload.summaryText || ''),
          keyTopics: Array.isArray(data.summaryBullets) ? data.summaryBullets : [],
          audioScript: String(payload.audioScript || payload.summaryText || data.title)
        });
      } else if (data.mediaType === 'PUBLICATION') {
        publications.push({
          id: data.mediaId || d.id,
          kind: payload.kind || 'OFFICIAL_NOTICE',
          issuerOrOutlet: data.channelOrIssuer,
          publishedAt: data.publishedAt,
          referenceCode: String(payload.referenceCode || ''),
          title: data.title,
          summary: String(payload.summary || ''),
          bulletPoints: Array.isArray(data.summaryBullets) ? data.summaryBullets : [],
          fullTextParagraphs: Array.isArray(payload.fullTextParagraphs) ? payload.fullTextParagraphs : [],
          symbols: Array.isArray(data.symbols) ? data.symbols : []
        });
      }
    }
    return { agmBriefings, vettedVideos, podcasts, publications };
  } catch (error) {
    console.debug('[FirestoreCache] Vetted media read skipped:', error);
    return { agmBriefings: [], vettedVideos: [], podcasts: [], publications: [] };
  }
}

export async function syncVettedMediaToFirestoreCache(params: {
  agmBriefings?: AgmVideoSummary[];
  vettedVideos?: VettedVideoBriefing[];
  podcasts?: PodcastAudioBrief[];
  publications?: CorporatePublication[];
}): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;

  type SyncRecord = {
    mediaId: string;
    mediaType: 'AGM_VIDEO' | 'VETTED_YOUTUBE' | 'PODCAST' | 'PUBLICATION';
    title: string;
    channelOrIssuer: string;
    publishedAt: string;
    videoId: string;
    trustScore: number;
    verdict: 'VERIFIED' | 'PARTIALLY_CORROBORATED' | 'NEEDS_CAUTION' | 'UNVERIFIED_RUMOR';
    symbols: string[];
    summaryBullets: string[];
    payload: Record<string, unknown>;
  };

  const queue: SyncRecord[] = [];

  for (const agm of (params.agmBriefings || []).slice(0, 4)) {
    queue.push({
      mediaId: sanitizeDocId(agm.id, `agm_${Date.now()}`),
      mediaType: 'AGM_VIDEO',
      title: String(agm.title).slice(0, 240),
      channelOrIssuer: String(agm.channelName || agm.sourceLabel || 'Company AGM').slice(0, 100),
      publishedAt: String(agm.meetingDate || agm.fiscalYear || 'Recent').slice(0, 48),
      videoId: agm.videoId ? String(agm.videoId).slice(0, 16) : '',
      trustScore: agm.isEmbedVerified ? 92 : 85,
      verdict: 'VERIFIED',
      symbols: [String(agm.symbol || 'NEPSE').slice(0, 20)],
      summaryBullets: [...(agm.keyResolutions || []), ...(agm.dividendAndCapital || [])]
        .map((s) => String(s).slice(0, 600))
        .slice(0, 16),
      payload: {
        symbol: agm.symbol,
        companyName: agm.companyName,
        fiscalYear: agm.fiscalYear,
        durationLabel: agm.durationLabel,
        isEmbedVerified: agm.isEmbedVerified,
        embedCheckNote: agm.embedCheckNote,
        summaryText: String(agm.summaryText || '').slice(0, 2000),
        keyResolutions: (agm.keyResolutions || []).slice(0, 8),
        dividendAndCapital: (agm.dividendAndCapital || []).slice(0, 8),
        managementQaHighlights: (agm.managementQaHighlights || []).slice(0, 8),
        operationalOutlook: (agm.operationalOutlook || []).slice(0, 8),
        sourceLabel: agm.sourceLabel
      }
    });
  }

  for (const vid of (params.vettedVideos || []).slice(0, 4)) {
    queue.push({
      mediaId: sanitizeDocId(vid.id, `vid_${Date.now()}`),
      mediaType: 'VETTED_YOUTUBE',
      title: String(vid.title).slice(0, 240),
      channelOrIssuer: String(vid.channelName || 'Financial Media').slice(0, 100),
      publishedAt: String(vid.publishedAt || 'Recent').slice(0, 48),
      videoId: vid.videoId ? String(vid.videoId).slice(0, 16) : '',
      trustScore: Math.max(0, Math.min(100, Math.round(vid.trustScore || 0))),
      verdict: vid.verdict,
      symbols: (vid.symbols || []).map((s) => String(s).slice(0, 20)).slice(0, 20),
      summaryBullets: (vid.summaryBullets || []).map((s) => String(s).slice(0, 600)).slice(0, 16),
      payload: {
        channelTier: vid.channelTier,
        durationLabel: vid.durationLabel,
        isEmbedVerified: vid.isEmbedVerified,
        embedCheckNote: vid.embedCheckNote,
        vettingRationale: String(vid.vettingRationale || '').slice(0, 1000),
        claimChecks: (vid.claimChecks || []).slice(0, 8),
        corroboratingNotices: (vid.corroboratingNotices || []).slice(0, 8)
      }
    });
  }

  for (const pub of (params.publications || []).slice(0, 4)) {
    queue.push({
      mediaId: sanitizeDocId(pub.id, `pub_${Date.now()}`),
      mediaType: 'PUBLICATION',
      title: String(pub.title).slice(0, 240),
      channelOrIssuer: String(pub.issuerOrOutlet || 'NEPSE Official').slice(0, 100),
      publishedAt: String(pub.publishedAt || 'Recent').slice(0, 48),
      videoId: '',
      trustScore: pub.kind === 'OFFICIAL_NOTICE' || pub.kind === 'REGULATORY_CIRCULAR' ? 96 : 88,
      verdict: 'VERIFIED',
      symbols: (pub.symbols || []).map((s) => String(s).slice(0, 20)).slice(0, 20),
      summaryBullets: (pub.bulletPoints || []).map((s) => String(s).slice(0, 600)).slice(0, 16),
      payload: {
        kind: pub.kind,
        referenceCode: pub.referenceCode,
        summary: String(pub.summary || '').slice(0, 1200),
        fullTextParagraphs: (pub.fullTextParagraphs || []).slice(0, 12)
      }
    });
  }

  for (const pod of (params.podcasts || []).slice(0, 4)) {
    queue.push({
      mediaId: sanitizeDocId(pod.id, `pod_${Date.now()}`),
      mediaType: 'PODCAST',
      title: String(pod.title).slice(0, 240),
      channelOrIssuer: String(pod.hostOrOutlet || pod.showName || 'NEPSE Audio').slice(0, 100),
      publishedAt: String(pod.publishedAt || 'Recent').slice(0, 48),
      videoId: pod.videoId ? String(pod.videoId).slice(0, 16) : '',
      trustScore: Math.max(0, Math.min(100, Math.round(pod.trustScore || 0))),
      verdict: pod.verdict,
      symbols: (pod.symbols || []).map((s) => String(s).slice(0, 20)).slice(0, 20),
      summaryBullets: (pod.keyTopics || []).map((s) => String(s).slice(0, 600)).slice(0, 16),
      payload: {
        showName: pod.showName,
        durationLabel: pod.durationLabel,
        isEmbedVerified: pod.isEmbedVerified,
        embedCheckNote: pod.embedCheckNote,
        vettingRationale: String(pod.vettingRationale || '').slice(0, 1000),
        summaryText: String(pod.summaryText || '').slice(0, 2000),
        audioScript: String(pod.audioScript || '').slice(0, 2500)
      }
    });
  }

  for (const rec of queue.slice(0, 14)) {
    const docPath = `vettedMedia/${rec.mediaId}`;
    const ref = doc(db, 'vettedMedia', rec.mediaId);
    try {
      const existingSnap = await getDoc(ref);
      const base = {
        ...rec,
        visibility: 'public',
        updatedBy: user.uid
      };
      if (!existingSnap.exists()) {
        await setDoc(ref, {
          ...base,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(ref, {
          mediaType: base.mediaType,
          title: base.title,
          channelOrIssuer: base.channelOrIssuer,
          publishedAt: base.publishedAt,
          videoId: base.videoId,
          trustScore: base.trustScore,
          verdict: base.verdict,
          updatedBy: base.updatedBy,
          symbols: base.symbols,
          summaryBullets: base.summaryBullets,
          payload: base.payload,
          updatedAt: serverTimestamp(),
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, docPath);
    }
  }
}

// --- Strategy Lab Cloud Blueprints & Run Snapshots ---

export async function saveStrategyBlueprintToCloud(blueprint: StrategyBlueprint): Promise<string | null> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return null;

  const uid = user.uid;
  await ensureUserWorkspaceDoc(uid);

  const strategyId = sanitizeDocId(blueprint.id || `strat_${blueprint.symbol}_${Date.now()}`);
  const pathStr = `users/${uid}/strategies/${strategyId}`;
  const ref = doc(db, 'users', uid, 'strategies', strategyId);

  const payload = {
    ownerId: uid,
    workspaceId: uid,
    name: String(blueprint.name || 'Custom Strategy').slice(0, 80),
    symbol: String(blueprint.symbol || 'NABIL').toUpperCase().slice(0, 20),
    adjustmentMode: blueprint.adjustmentMode,
    entryCombinator: blueprint.entryCombinator,
    exitCombinator: blueprint.exitCombinator,
    entryRules: (blueprint.entryRules || []).slice(0, 12),
    exitRules: (blueprint.exitRules || []).slice(0, 12),
    riskConfig: blueprint.riskConfig,
  };

  try {
    const existingSnap = await getDoc(ref);
    if (!existingSnap.exists()) {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        name: payload.name,
        symbol: payload.symbol,
        adjustmentMode: payload.adjustmentMode,
        entryCombinator: payload.entryCombinator,
        exitCombinator: payload.exitCombinator,
        entryRules: payload.entryRules,
        exitRules: payload.exitRules,
        riskConfig: payload.riskConfig,
        updatedAt: serverTimestamp(),
      });
    }
    return strategyId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, pathStr);
  }
}

export async function loadStrategyBlueprintsFromCloud(): Promise<StrategyBlueprint[]> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return [];

  const pathStr = `users/${user.uid}/strategies`;
  try {
    const q = query(
      collection(db, 'users', user.uid, 'strategies'),
      where('ownerId', '==', user.uid),
      orderBy('updatedAt', 'desc'),
      limit(25)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        name: data.name,
        symbol: data.symbol,
        adjustmentMode: data.adjustmentMode || 'adjusted',
        lookbackBars: Number(data.riskConfig?.lookbackBars || 500),
        entryCombinator: data.entryCombinator || 'AND',
        exitCombinator: data.exitCombinator || 'OR',
        entryRules: Array.isArray(data.entryRules) ? data.entryRules : [],
        exitRules: Array.isArray(data.exitRules) ? data.exitRules : [],
        riskConfig: data.riskConfig
      } as StrategyBlueprint;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, pathStr);
  }
}

export async function deleteStrategyBlueprintFromCloud(strategyId: string): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;
  const cleanId = sanitizeDocId(strategyId);
  const pathStr = `users/${user.uid}/strategies/${cleanId}`;
  try {
    await deleteDoc(doc(db, 'users', user.uid, 'strategies', cleanId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, pathStr);
  }
}

export async function saveBacktestRunToCloud(params: {
  strategyName: string;
  symbol: string;
  backtest?: BacktestResultPayload | null;
  walkForward?: WalkForwardResultPayload | null;
}): Promise<string | null> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return null;

  const uid = user.uid;
  await ensureUserWorkspaceDoc(uid);

  const isWfo = Boolean(params.walkForward);
  const runId = sanitizeDocId(`run_${params.symbol}_${Date.now()}`);
  const pathStr = `users/${uid}/backtestRuns/${runId}`;
  const ref = doc(db, 'users', uid, 'backtestRuns', runId);

  try {
    await setDoc(ref, {
      ownerId: uid,
      workspaceId: uid,
      strategyName: String(params.strategyName || 'Strategy').slice(0, 80),
      symbol: String(params.symbol || 'NABIL').toUpperCase().slice(0, 20),
      mode: isWfo ? 'walk_forward' : 'backtest',
      netReturnPct: isWfo
        ? params.walkForward!.summary.stitchedOosReturnPct
        : params.backtest?.metrics.netReturnPct ?? 0,
      sharpeRatio: isWfo
        ? params.walkForward!.summary.stitchedOosSharpe
        : params.backtest?.metrics.sharpeRatio ?? 0,
      maxDrawdownPct: isWfo
        ? params.walkForward!.summary.stitchedOosMaxDrawdownPct
        : params.backtest?.metrics.maxDrawdownPct ?? 0,
      winRatePct: isWfo
        ? params.walkForward!.summary.foldConsistencyPct
        : params.backtest?.metrics.winRatePct ?? 0,
      wfePct: isWfo ? params.walkForward!.summary.walkForwardEfficiencyPct : 100,
      totalTrades: isWfo
        ? params.walkForward!.summary.totalOosTrades
        : params.backtest?.metrics.totalTrades ?? 0,
      foldsCount: isWfo ? params.walkForward!.foldsCount : 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return runId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, pathStr);
  }
}

// --- Non-Anonymous Verified Community YouTube Uploads & Audit Ledger ---

function maskEmailForPublicAttribution(email: string | null | undefined, uid: string): string {
  const clean = String(email || '').trim();
  const atIdx = clean.indexOf('@');
  if (atIdx > 0) {
    const local = clean.slice(0, atIdx);
    const domain = clean.slice(atIdx + 1);
    const prefix = local.slice(0, Math.min(2, local.length));
    return `${prefix}***@${domain}`.slice(0, 120);
  }
  return `uid_${uid.slice(0, 6)}***`;
}

export async function readCommunityVideosFromCloud(): Promise<CommunityUploadVideo[]> {
  const pathStr = 'communityVideos';
  try {
    const q = query(
      collection(db, pathStr),
      where('visibility', '==', 'public'),
      limit(50)
    );
    const snap = await getDocs(q);
    const rows: CommunityUploadVideo[] = snap.docs.map((d) => {
      const data = d.data();
      const createdAtVal = data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : (data.disclaimerAcceptedAt || new Date().toISOString());
      return {
        uploadId: data.uploadId || d.id,
        videoId: String(data.videoId || ''),
        title: String(data.title || 'Community NEPSE Video'),
        channelName: String(data.channelName || 'YouTube Channel'),
        durationLabel: String(data.durationLabel || 'Verified YouTube Embed'),
        symbols: Array.isArray(data.symbols) ? data.symbols : [],
        isFinanceNepseVerified: Boolean(data.isFinanceNepseVerified),
        relevanceScore: Number(data.relevanceScore || 60),
        relevanceCategory: String(data.relevanceCategory || 'NEPSE & Finance'),
        trustScore: Number(data.trustScore || 0),
        verdict: data.verdict || 'PARTIALLY_CORROBORATED',
        vettingRationale: String(data.vettingRationale || ''),
        summaryBullets: Array.isArray(data.summaryBullets) ? data.summaryBullets : [],
        claimChecks: Array.isArray(data.claimChecks) ? data.claimChecks : [],
        uploaderUid: String(data.uploaderUid || ''),
        uploaderName: String(data.uploaderName || 'Verified User'),
        uploaderMaskedHandle: String(data.uploaderMaskedHandle || 'verified-account'),
        disclaimerVersion: String(data.disclaimerVersion || 'v1_nepse_non_advisory'),
        disclaimerAcceptedAt: String(data.disclaimerAcceptedAt || createdAtVal),
        auditRecordId: String(data.auditRecordId || d.id),
        flagCount: Number(data.flagCount || 0),
        status: data.status === 'FLAGGED_REVIEW' ? 'FLAGGED_REVIEW' : 'ACTIVE',
        createdAtIso: createdAtVal
      };
    });
    return rows.sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso));
  } catch (error) {
    console.debug('[CommunityVideos] Read skipped:', error);
    return [];
  }
}

export async function publishCommunityVideoToCloud(params: {
  youtubeUrl: string;
  vetResult: CommunityUploadVetResponse;
}): Promise<CommunityUploadVideo> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || !user.email) {
    throw new Error('Verified Google Sign-In is required before publishing community videos.');
  }

  const vet = params.vetResult;
  if (!vet.accepted || !vet.videoId || vet.relevanceScore < 60) {
    throw new Error(vet.rejectionReason || 'Video did not pass NEPSE & finance compliance screening.');
  }

  const uploadId = sanitizeDocId(`cu_${vet.videoId}_${user.uid.slice(0, 6)}_${Date.now()}`);
  const disclaimerAcceptedAt = new Date().toISOString();
  const disclaimerVersion = 'v1_nepse_non_advisory';
  const uploaderName = String(
    user.displayName?.trim() || user.email.split('@')[0] || 'Verified Contributor'
  ).slice(0, 120);
  const uploaderMaskedHandle = maskEmailForPublicAttribution(user.email, user.uid);
  const relevanceScore = Math.max(60, Math.min(100, Math.round(vet.relevanceScore)));
  const trustScore = Math.max(0, Math.min(100, Math.round(vet.trustScore || 0)));

  const cleanSymbols = (vet.symbols || [])
    .map((s) => String(s || '').trim().toUpperCase().slice(0, 20))
    .filter(Boolean)
    .slice(0, 20);
  const cleanBullets = (vet.summaryBullets || [])
    .map((b) => String(b || '').trim().slice(0, 400))
    .filter(Boolean)
    .slice(0, 10);
  const cleanClaims = (vet.claimChecks || []).slice(0, 8);

  const publicDocPath = `communityVideos/${uploadId}`;
  const publicRef = doc(db, 'communityVideos', uploadId);
  const auditRef = doc(db, 'communityVideoAudit', uploadId);

  const publicPayload = {
    uploadId,
    videoId: vet.videoId,
    title: String(vet.title || 'Verified NEPSE Video').slice(0, 240),
    channelName: String(vet.channelName || 'YouTube Channel').slice(0, 120),
    durationLabel: String(vet.durationLabel || 'Verified YouTube Embed').slice(0, 64),
    symbols: cleanSymbols,
    isFinanceNepseVerified: true,
    relevanceScore,
    relevanceCategory: String(vet.relevanceCategory || 'NEPSE & Finance').slice(0, 80),
    trustScore,
    verdict: vet.verdict,
    vettingRationale: String(vet.vettingRationale || 'Verified against NEPSE compliance check.').slice(0, 1000),
    summaryBullets: cleanBullets,
    claimChecks: cleanClaims,
    uploaderUid: user.uid,
    uploaderName,
    uploaderMaskedHandle,
    disclaimerVersion,
    disclaimerAcceptedAt,
    auditRecordId: uploadId,
    visibility: 'public',
    flagCount: 0,
    status: 'ACTIVE',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };

  const auditPayload = {
    auditId: uploadId,
    uploadId,
    uploaderUid: user.uid,
    uploaderEmail: user.email.slice(0, 200),
    uploaderName,
    videoId: vet.videoId,
    youtubeUrl: params.youtubeUrl.trim().slice(0, 300),
    disclaimerVersion,
    disclaimerAcceptedAt,
    relevanceScore,
    createdAt: serverTimestamp()
  };

  try {
    const batch = writeBatch(db);
    batch.set(publicRef, publicPayload);
    batch.set(auditRef, auditPayload);
    await batch.commit();

    return {
      uploadId,
      videoId: vet.videoId,
      title: publicPayload.title,
      channelName: publicPayload.channelName,
      durationLabel: publicPayload.durationLabel,
      symbols: cleanSymbols,
      isFinanceNepseVerified: true,
      relevanceScore,
      relevanceCategory: publicPayload.relevanceCategory,
      trustScore,
      verdict: vet.verdict,
      vettingRationale: publicPayload.vettingRationale,
      summaryBullets: cleanBullets,
      claimChecks: cleanClaims,
      uploaderUid: user.uid,
      uploaderName,
      uploaderMaskedHandle,
      disclaimerVersion,
      disclaimerAcceptedAt,
      auditRecordId: uploadId,
      flagCount: 0,
      status: 'ACTIVE',
      createdAtIso: disclaimerAcceptedAt
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, publicDocPath);
  }
}

export async function deleteCommunityVideoFromCloud(uploadId: string): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    throw new Error('Verified sign-in required to remove an upload.');
  }
  const cleanId = sanitizeDocId(uploadId);
  const docPath = `communityVideos/${cleanId}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'communityVideos', cleanId));
    batch.delete(doc(db, 'communityVideoAudit', cleanId));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

export async function reportCommunityVideoToCloud(params: {
  uploadId: string;
  reason: string;
}): Promise<{ flagCount: number; status: 'ACTIVE' | 'FLAGGED_REVIEW' }> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    throw new Error('Verified Google Sign-In is required to submit a moderation report.');
  }
  const cleanUploadId = sanitizeDocId(params.uploadId);
  const cleanReason = String(params.reason || '').trim().slice(0, 400);
  if (cleanReason.length < 4) {
    throw new Error('Please provide a clear moderation reason (at least 4 characters).');
  }

  const videoRef = doc(db, 'communityVideos', cleanUploadId);
  const reportId = sanitizeDocId(`rep_${cleanUploadId.slice(0, 40)}_${user.uid.slice(0, 8)}_${Date.now()}`);
  const reportRef = doc(db, 'communityVideoReports', reportId);

  try {
    const existingSnap = await getDoc(videoRef);
    if (!existingSnap.exists()) {
      throw new Error('Video upload record was not found.');
    }
    const curFlagCount = Number(existingSnap.data()?.flagCount || 0);
    const nextFlagCount = curFlagCount + 1;
    const nextStatus: 'ACTIVE' | 'FLAGGED_REVIEW' = nextFlagCount >= 3 ? 'FLAGGED_REVIEW' : 'ACTIVE';

    const batch = writeBatch(db);
    batch.set(reportRef, {
      reportId,
      uploadId: cleanUploadId,
      reporterUid: user.uid,
      reason: cleanReason,
      createdAt: serverTimestamp()
    });
    batch.update(videoRef, {
      flagCount: nextFlagCount,
      status: nextStatus,
      updatedAt: serverTimestamp()
    });
    await batch.commit();

    return { flagCount: nextFlagCount, status: nextStatus };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `communityVideoReports/${reportId}`);
  }
}

// --- Intelligence Core Custom Portfolios & Risk Mandates ---

export async function saveIntelligencePortfolioToCloud(
  portfolio: IntelligencePortfolioInput
): Promise<string | null> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return null;

  const uid = user.uid;
  await ensureUserWorkspaceDoc(uid);

  const portfolioId = sanitizeDocId(portfolio.id || 'primary_portfolio');
  const docPath = `users/${uid}/portfolios/${portfolioId}`;
  const ref = doc(db, 'users', uid, 'portfolios', portfolioId);

  const safePositions = (portfolio.positions || [])
    .filter((p) => p && typeof p.symbol === 'string' && p.shares > 0)
    .slice(0, 60)
    .map((p) => ({
      symbol: String(p.symbol).trim().toUpperCase().slice(0, 20),
      shares: Math.max(1, Math.round(Number(p.shares))),
      avgCostNpr: Math.max(1, Math.round(Number(p.avgCostNpr || 100) * 100) / 100)
    }));

  const payload = {
    ownerId: uid,
    workspaceId: uid,
    name: String(portfolio.name || 'NEPSE Core Portfolio').trim().slice(0, 80) || 'NEPSE Core Portfolio',
    source: portfolio.source === 'DEMAT' || portfolio.source === 'WATCHLIST' ? portfolio.source : 'CUSTOM',
    cashNpr: Math.max(0, Math.min(10_000_000_000, Math.round(Number(portfolio.cashNpr || 0) * 100) / 100)),
    positions: safePositions,
  };

  try {
    const existingSnap = await getDoc(ref);
    if (!existingSnap.exists()) {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        name: payload.name,
        source: payload.source,
        cashNpr: payload.cashNpr,
        positions: payload.positions,
        updatedAt: serverTimestamp(),
      });
    }
    return portfolioId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export async function loadIntelligencePortfoliosFromCloud(): Promise<IntelligencePortfolioInput[]> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return [];

  const pathStr = `users/${user.uid}/portfolios`;
  try {
    const q = query(
      collection(db, 'users', user.uid, 'portfolios'),
      where('ownerId', '==', user.uid),
      limit(15)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        name: String(data.name || 'Saved Portfolio'),
        source: data.source === 'DEMAT' || data.source === 'WATCHLIST' ? data.source : 'CUSTOM',
        cashNpr: Number(data.cashNpr || 0),
        positions: Array.isArray(data.positions)
          ? data.positions.map((p: any) => ({
              symbol: String(p.symbol || '').toUpperCase(),
              shares: Number(p.shares || 0),
              avgCostNpr: Number(p.avgCostNpr || 0),
            }))
          : [],
      } as IntelligencePortfolioInput;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, pathStr);
  }
}

export async function deleteIntelligencePortfolioFromCloud(portfolioId: string): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;

  const cleanId = sanitizeDocId(portfolioId);
  const docPath = `users/${user.uid}/portfolios/${cleanId}`;
  try {
    await deleteDoc(doc(db, 'users', user.uid, 'portfolios', cleanId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

export async function saveRiskMandateToCloud(mandate: RiskMandatePolicy): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;

  const uid = user.uid;
  await ensureUserWorkspaceDoc(uid);

  const docPath = `users/${uid}/riskMandates/primary`;
  const ref = doc(db, 'users', uid, 'riskMandates', 'primary');

  const payload = {
    ownerId: uid,
    workspaceId: uid,
    maxSingleStockPct: Math.max(1, Math.min(100, Number(mandate.maxSingleStockPct || 25))),
    maxSectorPct: Math.max(5, Math.min(100, Number(mandate.maxSectorPct || 45))),
    minLiquidityAdtvMultiple: Math.max(0.5, Math.min(60, Number(mandate.minLiquidityAdtvMultiple || 5))),
    maxPortfolioVaR95Pct: Math.max(0.5, Math.min(25, Number(mandate.maxPortfolioVaR95Pct || 3.5))),
    circuitLockAlertThreshold: Math.max(1, Math.min(100, Number(mandate.circuitLockAlertThreshold || 20))),
  };

  try {
    const existingSnap = await getDoc(ref);
    if (!existingSnap.exists()) {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        maxSingleStockPct: payload.maxSingleStockPct,
        maxSectorPct: payload.maxSectorPct,
        minLiquidityAdtvMultiple: payload.minLiquidityAdtvMultiple,
        maxPortfolioVaR95Pct: payload.maxPortfolioVaR95Pct,
        circuitLockAlertThreshold: payload.circuitLockAlertThreshold,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export async function loadRiskMandateFromCloud(): Promise<RiskMandatePolicy | null> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return null;

  const docPath = `users/${user.uid}/riskMandates/primary`;
  try {
    const snap = await getDoc(doc(db, 'users', user.uid, 'riskMandates', 'primary'));
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      maxSingleStockPct: Number(d.maxSingleStockPct || 25),
      maxSectorPct: Number(d.maxSectorPct || 45),
      minLiquidityAdtvMultiple: Number(d.minLiquidityAdtvMultiple || 5),
      maxPortfolioVaR95Pct: Number(d.maxPortfolioVaR95Pct || 3.5),
      circuitLockAlertThreshold: Number(d.circuitLockAlertThreshold || 20),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, docPath);
  }
}

// --- Risk OS Monte Carlo Simulation Snapshots ---

export async function saveRiskSimulationToCloud(
  snapshot: Omit<RiskMonteCarloSnapshot, 'id' | 'savedAtIso'> & { id?: string }
): Promise<string | null> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return null;

  const uid = user.uid;
  await ensureUserWorkspaceDoc(uid);

  const simId = sanitizeDocId(snapshot.id || `sim_${Date.now()}`);
  const docPath = `users/${uid}/riskSimulations/${simId}`;
  const ref = doc(db, 'users', uid, 'riskSimulations', simId);

  const validPresets = new Set([
    'NRB_RATE_HIKE_150BPS',
    'CD_RATIO_CRUNCH_90',
    'HYDRO_MONSOON_DEFICIT',
    'NEPSE_2021_UNWIND_REPLAY',
    'BROKER_SYNDICATE_FREEZE',
    'CUSTOM'
  ]);
  const safePreset = validPresets.has(snapshot.presetId) ? snapshot.presetId : 'CUSTOM';
  const safePaths = (snapshot.percentilePaths || []).slice(0, 60).map((pt, idx) => ({
    day: Math.max(1, Math.round(Number(pt.day || idx + 1))),
    p5ReturnPct: Number(pt.p5ReturnPct || 0),
    p25ReturnPct: Number(pt.p25ReturnPct || 0),
    p50ReturnPct: Number(pt.p50ReturnPct || 0),
    p75ReturnPct: Number(pt.p75ReturnPct || 0),
    p95ReturnPct: Number(pt.p95ReturnPct || 0),
  }));
  if (safePaths.length === 0) {
    throw new Error('Cannot save Monte Carlo snapshot without simulation paths.');
  }

  const payload = {
    ownerId: uid,
    workspaceId: uid,
    label: String(snapshot.label || 'Risk OS Monte Carlo Run').trim().slice(0, 80) || 'Risk OS Monte Carlo Run',
    portfolioName: String(snapshot.portfolioName || 'Active NEPSE Book').trim().slice(0, 80) || 'Active NEPSE Book',
    projectionMode: snapshot.projectionMode === 'BASELINE' ? 'BASELINE' : 'STRESS',
    presetId: safePreset,
    lookbackDays: Math.max(20, Math.min(150, Math.round(Number(snapshot.lookbackDays || 130)))),
    studentTDof: Math.max(3, Math.min(30, Math.round(Number(snapshot.studentTDof || 5)))),
    horizonDays: Math.max(5, Math.min(60, Math.round(Number(snapshot.horizonDays || 20)))),
    pathsCount: Math.max(500, Math.min(5000, Math.round(Number(snapshot.pathsCount || 1200)))),
    marketShockPct: Math.max(-45, Math.min(30, Number(snapshot.marketShockPct || 0))),
    rateShockBps: Math.max(-300, Math.min(500, Number(snapshot.rateShockBps || 0))),
    liquidityFreezePct: Math.max(0, Math.min(85, Number(snapshot.liquidityFreezePct || 0))),
    startingNavNpr: Math.max(0, Math.round(Number(snapshot.startingNavNpr || 0))),
    medianNavNpr: Math.max(0, Math.round(Number(snapshot.medianNavNpr || 0))),
    var95HorizonPct: Number(snapshot.var95HorizonPct || 0),
    cvar99HorizonPct: Number(snapshot.cvar99HorizonPct || 0),
    expectedReturnPct: Number(snapshot.expectedReturnPct || 0),
    circuitLockFreqPct: Number(snapshot.circuitLockFreqPct || 0),
    percentilePaths: safePaths,
  };

  try {
    const existingSnap = await getDoc(ref);
    if (!existingSnap.exists()) {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        label: payload.label,
        updatedAt: serverTimestamp(),
      });
    }
    return simId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export async function loadRiskSimulationsFromCloud(): Promise<RiskMonteCarloSnapshot[]> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return [];

  const pathStr = `users/${user.uid}/riskSimulations`;
  try {
    const q = query(
      collection(db, 'users', user.uid, 'riskSimulations'),
      where('ownerId', '==', user.uid),
      limit(25)
    );
    const snap = await getDocs(q);
    const rows = snap.docs.map((d) => {
      const data = d.data();
      const updatedIso = data.updatedAt?.toDate
        ? data.updatedAt.toDate().toISOString()
        : data.createdAt?.toDate
        ? data.createdAt.toDate().toISOString()
        : new Date().toISOString();
      return {
        id: d.id,
        label: String(data.label || 'Saved Simulation'),
        portfolioName: String(data.portfolioName || 'Portfolio'),
        projectionMode: data.projectionMode === 'BASELINE' ? 'BASELINE' : 'STRESS',
        presetId: data.presetId || 'CUSTOM',
        lookbackDays: Number(data.lookbackDays || 130),
        studentTDof: Number(data.studentTDof || 5),
        horizonDays: Number(data.horizonDays || 20),
        pathsCount: Number(data.pathsCount || 1200),
        marketShockPct: Number(data.marketShockPct || 0),
        rateShockBps: Number(data.rateShockBps || 0),
        liquidityFreezePct: Number(data.liquidityFreezePct || 0),
        startingNavNpr: Number(data.startingNavNpr || 0),
        medianNavNpr: Number(data.medianNavNpr || 0),
        var95HorizonPct: Number(data.var95HorizonPct || 0),
        cvar99HorizonPct: Number(data.cvar99HorizonPct || 0),
        expectedReturnPct: Number(data.expectedReturnPct || 0),
        circuitLockFreqPct: Number(data.circuitLockFreqPct || 0),
        percentilePaths: Array.isArray(data.percentilePaths) ? data.percentilePaths : [],
        savedAtIso: updatedIso,
      } as RiskMonteCarloSnapshot;
    });
    return rows.sort((a, b) => b.savedAtIso.localeCompare(a.savedAtIso));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, pathStr);
  }
}

export async function deleteRiskSimulationFromCloud(simulationId: string): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;

  const cleanId = sanitizeDocId(simulationId);
  const docPath = `users/${user.uid}/riskSimulations/${cleanId}`;
  try {
    await deleteDoc(doc(db, 'users', user.uid, 'riskSimulations', cleanId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

// --- Public Non-PII Verified Market Discoveries Sync ---

export async function readVerifiedMarketBriefingsFromCloud(): Promise<VerifiedMarketDiscovery[]> {
  const pathStr = 'verifiedMarketBriefings';
  try {
    const q = query(
      collection(db, pathStr),
      where('visibility', '==', 'public'),
      limit(30)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        const sources = Array.isArray(data.corroboratingSources) ? data.corroboratingSources : ['NEPSE Official'];
        return {
          id: data.discoveryId || d.id,
          fingerprint: String(data.fingerprint || d.id),
          title: String(data.title || 'NEPSE Market Update'),
          category: data.category || 'MARKET_TREND',
          noveltyStatus: data.noveltyStatus || 'NEW_EVENT',
          verificationStatus: data.verificationStatus || 'MULTI_SOURCE_VERIFIED',
          sentiment: data.sentiment || 'NEUTRAL',
          impactLevel: data.impactLevel || 'MODERATE',
          corroboratingSources: sources,
          corroborationCount: sources.length,
          symbols: Array.isArray(data.symbols) ? data.symbols : [],
          sector: String(data.sector || 'NEPSE Broad Market'),
          plainSummary: String(data.plainSummary || ''),
          whyItMatters: String(data.whyItMatters || ''),
          publishedAt: String(data.publishedAt || ''),
          discoveredAt: String(data.discoveredAt || ''),
          firstSeenAt: String(data.discoveredAt || ''),
          deepDive: data.deepDive
        } as VerifiedMarketDiscovery;
      })
      .sort((a, b) => b.discoveredAt.localeCompare(a.discoveredAt));
  } catch (error) {
    console.debug('[FirestoreCache] Verified briefings read skipped:', error);
    return [];
  }
}

export async function syncVerifiedMarketBriefingsToCloud(discoveries: VerifiedMarketDiscovery[]): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || discoveries.length === 0) return;

  const validCategories = new Set([
    'POLICY_MACRO', 'DIVIDEND_AGM', 'EARNINGS', 'PROJECT_EXPANSION',
    'IPO_RIGHTS', 'OWNERSHIP_BROKER', 'MARKET_TREND'
  ]);
  const validNovelty = new Set(['NEW_EVENT', 'MATERIAL_UPDATE', 'CORROBORATED_UPDATE']);
  const validVerification = new Set([
    'CONFIRMED_OFFICIAL', 'MULTI_SOURCE_VERIFIED', 'SINGLE_SOURCE', 'NEEDS_CAUTION'
  ]);
  const validSentiment = new Set(['BULLISH', 'BEARISH', 'NEUTRAL']);
  const validImpact = new Set(['HIGH', 'MODERATE', 'LOW']);

  for (const item of discoveries.slice(0, 8)) {
    const discId = sanitizeDocId(item.id, `disc_${Date.now()}`);
    const docPath = `verifiedMarketBriefings/${discId}`;
    const ref = doc(db, 'verifiedMarketBriefings', discId);
    const rawFingerprint = String(item.fingerprint || discId).trim().slice(0, 64);
    const safeFingerprint = rawFingerprint.length >= 4 ? rawFingerprint : `${rawFingerprint}_nepse`.slice(0, 64);
    const safeTitle = String(item.title || 'NEPSE Market Update').trim().slice(0, 240);
    const safeSector = String(item.sector || 'NEPSE Broad Market').trim().slice(0, 80) || 'NEPSE Broad Market';
    const safeSummary = String(item.plainSummary || safeTitle || 'NEPSE market update').trim().slice(0, 1600);
    const safeWhy = String(item.whyItMatters || 'Key market development tracked on NEPSE.').trim().slice(0, 1000);
    const safePublishedAt = String(item.publishedAt || new Date().toISOString().slice(0, 10)).trim().slice(0, 48);
    const safeDiscoveredAt = String(item.discoveredAt || new Date().toISOString()).trim().slice(0, 64);
    let safeDeepDive: Record<string, unknown> = {};
    try {
      safeDeepDive = item.deepDive ? JSON.parse(JSON.stringify(item.deepDive)) : {};
    } catch {
      safeDeepDive = {};
    }

    const base = {
      discoveryId: discId,
      fingerprint: safeFingerprint,
      title: safeTitle.length >= 2 ? safeTitle : 'NEPSE Update',
      category: validCategories.has(item.category) ? item.category : 'MARKET_TREND',
      noveltyStatus: validNovelty.has(item.noveltyStatus) ? item.noveltyStatus : 'NEW_EVENT',
      verificationStatus: validVerification.has(item.verificationStatus) ? item.verificationStatus : 'SINGLE_SOURCE',
      sentiment: validSentiment.has(item.sentiment) ? item.sentiment : 'NEUTRAL',
      impactLevel: validImpact.has(item.impactLevel) ? item.impactLevel : 'MODERATE',
      corroboratingSources: (item.corroboratingSources || [])
        .map((s) => String(s || '').trim().slice(0, 100))
        .filter(Boolean)
        .slice(0, 10),
      symbols: (item.symbols || [])
        .map((s) => String(s || '').trim().toUpperCase().slice(0, 20))
        .filter(Boolean)
        .slice(0, 12),
      sector: safeSector,
      plainSummary: safeSummary.length >= 2 ? safeSummary : 'NEPSE market update.',
      whyItMatters: safeWhy.length >= 2 ? safeWhy : 'Key market development tracked on NEPSE.',
      publishedAt: safePublishedAt.length >= 2 ? safePublishedAt : 'Recent',
      discoveredAt: safeDiscoveredAt.length >= 4 ? safeDiscoveredAt : new Date().toISOString(),
      deepDive: safeDeepDive,
      visibility: 'public',
      updatedBy: user.uid
    };

    try {
      const existingSnap = await getDoc(ref);
      if (!existingSnap.exists()) {
        await setDoc(ref, {
          ...base,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
      } else {
        await updateDoc(ref, {
          title: base.title,
          category: base.category,
          noveltyStatus: base.noveltyStatus,
          verificationStatus: base.verificationStatus,
          sentiment: base.sentiment,
          impactLevel: base.impactLevel,
          corroboratingSources: base.corroboratingSources,
          symbols: base.symbols,
          sector: base.sector,
          plainSummary: base.plainSummary,
          whyItMatters: base.whyItMatters,
          publishedAt: base.publishedAt,
          discoveredAt: base.discoveredAt,
          deepDive: base.deepDive,
          updatedBy: base.updatedBy,
          updatedAt: serverTimestamp()
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, docPath);
    }
  }
}

// --- Institutional Strategy Desk Section H Audit Snapshots ---

export async function savePlaybookAuditToCloud(
  audit: PlaybookAuditProof & { title?: string }
): Promise<string | null> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return null;

  const uid = user.uid;
  await ensureUserWorkspaceDoc(uid);

  const auditId = sanitizeDocId(`audit_${audit.playbookId}`, 'audit_1');
  const docPath = `users/${uid}/playbookAudits/${auditId}`;
  const ref = doc(db, 'users', uid, 'playbookAudits', auditId);

  const validVerdicts = new Set(['VERIFIED_EDGE', 'SELECTIVE_CAUTION', 'OVERFIT_RISK']);
  const payload = {
    ownerId: uid,
    workspaceId: uid,
    playbookId: String(audit.playbookId || 'INSTITUTIONAL_MOMENTUM').slice(0, 80),
    title: String(audit.title || audit.playbookId || 'Institutional Playbook').slice(0, 140),
    auditedAt: String(audit.auditedAt || new Date().toISOString()).slice(0, 64),
    universeMode: 'SURVIVORSHIP_FREE_PIT',
    universeIncludedCount: Math.max(0, Math.min(2000, Math.round(Number(audit.universeIncludedCount || 0)))),
    delistedMergedIncludedCount: Math.max(
      0,
      Math.min(500, Math.round(Number(audit.delistedMergedIncludedCount || 0)))
    ),
    feeScheduleApplied: String(audit.feeScheduleApplied || 'NEPSE Current Fee Schedule').slice(0, 140),
    deflatedSharpeRatio: Number(audit.deflatedSharpeRatio || 0),
    probabilisticSharpePct: Number(audit.probabilisticSharpePct || 50),
    purgedCvMeanOosSharpe: Number(audit.purgedCvMeanOosSharpe || 0),
    purgedCvMeanOosReturnPct: Number(audit.purgedCvMeanOosReturnPct || 0),
    walkForwardEfficiencyPct: Number(audit.walkForwardEfficiencyPct || 0),
    alphaVsTotalReturnPct: Number(audit.alphaVsTotalReturnPct || 0),
    alphaVsPriceOnlyPct: Number(audit.alphaVsPriceOnlyPct || 0),
    auditVerdict: validVerdicts.has(audit.auditVerdict) ? audit.auditVerdict : 'SELECTIVE_CAUTION',
    auditSummary: String(audit.auditSummary || 'Section H honest validation audit snapshot.').slice(0, 800),
  };

  try {
    const existingSnap = await getDoc(ref);
    if (!existingSnap.exists()) {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        title: payload.title,
        auditedAt: payload.auditedAt,
        universeIncludedCount: payload.universeIncludedCount,
        delistedMergedIncludedCount: payload.delistedMergedIncludedCount,
        feeScheduleApplied: payload.feeScheduleApplied,
        deflatedSharpeRatio: payload.deflatedSharpeRatio,
        probabilisticSharpePct: payload.probabilisticSharpePct,
        purgedCvMeanOosSharpe: payload.purgedCvMeanOosSharpe,
        purgedCvMeanOosReturnPct: payload.purgedCvMeanOosReturnPct,
        walkForwardEfficiencyPct: payload.walkForwardEfficiencyPct,
        alphaVsTotalReturnPct: payload.alphaVsTotalReturnPct,
        alphaVsPriceOnlyPct: payload.alphaVsPriceOnlyPct,
        auditVerdict: payload.auditVerdict,
        auditSummary: payload.auditSummary,
        updatedAt: serverTimestamp(),
      });
    }
    return auditId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export async function loadPlaybookAuditsFromCloud(): Promise<
  Array<{
    id: string;
    playbookId: string;
    title: string;
    auditedAt: string;
    deflatedSharpeRatio: number;
    walkForwardEfficiencyPct: number;
    alphaVsTotalReturnPct: number;
    auditVerdict: string;
  }>
> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return [];

  const pathStr = `users/${user.uid}/playbookAudits`;
  try {
    const q = query(
      collection(db, 'users', user.uid, 'playbookAudits'),
      where('ownerId', '==', user.uid),
      limit(20)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        playbookId: String(data.playbookId || ''),
        title: String(data.title || data.playbookId || ''),
        auditedAt: String(data.auditedAt || ''),
        deflatedSharpeRatio: Number(data.deflatedSharpeRatio || 0),
        walkForwardEfficiencyPct: Number(data.walkForwardEfficiencyPct || 0),
        alphaVsTotalReturnPct: Number(data.alphaVsTotalReturnPct || 0),
        auditVerdict: String(data.auditVerdict || 'SELECTIVE_CAUTION'),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, pathStr);
  }
}



