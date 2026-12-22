import fs from 'fs';
import path from 'path';
import type {
  MarketNewsFeedPayload,
  MediaEngineCycleSummary,
  MediaEngineStatus
} from '../../src/types/researchAndStrategy.ts';
import { runFullDiscoverySweepWithStats } from './companyResearchService.ts';

const CACHE_DIR = path.join(process.cwd(), 'server', 'cache');
const ENGINE_STATE_PATH = path.join(CACHE_DIR, 'media_discovery_scheduler_v1.json');

export const DISCOVERY_INTERVAL_MINUTES = 30;
export const DISCOVERY_INTERVAL_MS = DISCOVERY_INTERVAL_MINUTES * 60 * 1000;

interface StoredEngineState {
  lastRunAt: string | null;
  nextRunAt: string | null;
  totalCyclesCompleted: number;
  lastCycle: MediaEngineCycleSummary | null;
}

const DEFAULT_STATE: StoredEngineState = {
  lastRunAt: null,
  nextRunAt: null,
  totalCyclesCompleted: 0,
  lastCycle: null
};

let schedulerTimer: ReturnType<typeof setInterval> | null = null;
let startupTimer: ReturnType<typeof setTimeout> | null = null;
let inFlightCycle: Promise<{ status: MediaEngineStatus; feed: MarketNewsFeedPayload }> | null = null;

function ensureCacheDir(): void {
  if (!fs.existsSync(CACHE_DIR)) {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
  }
}

function readStoredState(): StoredEngineState {
  try {
    if (!fs.existsSync(ENGINE_STATE_PATH)) return { ...DEFAULT_STATE };
    const raw = fs.readFileSync(ENGINE_STATE_PATH, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<StoredEngineState>;
    return {
      lastRunAt: parsed.lastRunAt || null,
      nextRunAt: parsed.nextRunAt || null,
      totalCyclesCompleted: Number(parsed.totalCyclesCompleted || 0),
      lastCycle: parsed.lastCycle || null
    };
  } catch {
    return { ...DEFAULT_STATE };
  }
}

function writeStoredState(state: StoredEngineState): void {
  try {
    ensureCacheDir();
    fs.writeFileSync(ENGINE_STATE_PATH, JSON.stringify(state, null, 2), 'utf-8');
  } catch (err) {
    console.warn('[MediaDiscoveryEngine] Failed to persist state:', err);
  }
}

export function getMediaEngineStatus(): MediaEngineStatus {
  const stored = readStoredState();
  return {
    isRunning: inFlightCycle !== null,
    intervalMinutes: DISCOVERY_INTERVAL_MINUTES,
    lastRunAt: stored.lastRunAt,
    nextRunAt: stored.nextRunAt,
    sourceScope: 'WHOLE_INTERNET',
    validationMode: 'ALL_FINANCE_WITH_TRUST_SCORE',
    totalCyclesCompleted: stored.totalCyclesCompleted,
    lastCycle: stored.lastCycle
  };
}

export async function runMediaDiscoveryCycle(
  trigger: 'STARTUP' | 'SCHEDULED' | 'MANUAL' = 'MANUAL'
): Promise<{ status: MediaEngineStatus; feed: MarketNewsFeedPayload }> {
  if (inFlightCycle) {
    return inFlightCycle;
  }

  inFlightCycle = (async () => {
    const startedMs = Date.now();
    const startedAt = new Date(startedMs).toISOString();
    const cycleId = `cycle_${startedMs.toString(36)}`;
    const prevState = readStoredState();

    try {
      const { payload, stats } = await runFullDiscoverySweepWithStats();
      const completedMs = Date.now();
      const completedAt = new Date(completedMs).toISOString();
      const nextRunAt = new Date(completedMs + DISCOVERY_INTERVAL_MS).toISOString();

      const taggedTickers = new Set<string>();
      payload.articles.forEach((a) => (a.symbols || []).forEach((s) => taggedTickers.add(s)));
      payload.agmBriefings.forEach((a) => {
        if (a.symbol && a.symbol !== 'NEPSE') taggedTickers.add(a.symbol);
        (a.symbols || []).forEach((s) => taggedTickers.add(s));
      });
      payload.vettedVideos.forEach((v) => (v.symbols || []).forEach((s) => taggedTickers.add(s)));
      payload.podcasts.forEach((p) => (p.symbols || []).forEach((s) => taggedTickers.add(s)));
      payload.publications.forEach((p) => (p.symbols || []).forEach((s) => taggedTickers.add(s)));

      const categoryCounts = {
        agmVideos: payload.agmBriefings.length,
        marketVideos: payload.vettedVideos.length,
        podcasts: payload.podcasts.length,
        publications: payload.publications.length,
        articles: payload.articles.length
      };

      const itemsDiscovered =
        stats.financeItemsAccepted + Math.max(0, stats.nonFinanceRejected);

      const trendingTopicsCount = (payload.trendingTopics || []).length;
      const sentimentTickersTracked = Object.keys(payload.tickerSentimentTrends || {}).length;

      const cycleSummary: MediaEngineCycleSummary = {
        cycleId,
        trigger,
        startedAt,
        completedAt,
        durationMs: completedMs - startedMs,
        status: payload.isWebGrounded ? 'SUCCESS' : 'PARTIAL',
        sourceScope: 'WHOLE_INTERNET',
        itemsDiscovered,
        financeItemsAccepted: stats.financeItemsAccepted,
        nonFinanceRejected: stats.nonFinanceRejected,
        categoryCounts,
        tickersTaggedCount: taggedTickers.size,
        trendingTopicsCount,
        sentimentTickersTracked,
        note: payload.isWebGrounded
          ? `Open-web sweep categorized ${stats.financeItemsAccepted} finance items across ${taggedTickers.size} NEPSE ticker(s) and ${trendingTopicsCount} hot themes.`
          : `Synchronized NEPSE/NRB & finance media sweep completed (${stats.financeItemsAccepted} items · ${trendingTopicsCount} themes · ${sentimentTickersTracked} ticker trends).`
      };

      const nextState: StoredEngineState = {
        lastRunAt: completedAt,
        nextRunAt,
        totalCyclesCompleted: prevState.totalCyclesCompleted + 1,
        lastCycle: cycleSummary
      };
      writeStoredState(nextState);

      const status: MediaEngineStatus = {
        isRunning: false,
        intervalMinutes: DISCOVERY_INTERVAL_MINUTES,
        lastRunAt: nextState.lastRunAt,
        nextRunAt: nextState.nextRunAt,
        sourceScope: 'WHOLE_INTERNET',
        validationMode: 'ALL_FINANCE_WITH_TRUST_SCORE',
        totalCyclesCompleted: nextState.totalCyclesCompleted,
        lastCycle: nextState.lastCycle
      };

      return {
        status,
        feed: {
          ...payload,
          engineStatus: status
        }
      };
    } catch (err: any) {
      const failedMs = Date.now();
      const failedAt = new Date(failedMs).toISOString();
      const nextRunAt = new Date(failedMs + DISCOVERY_INTERVAL_MS).toISOString();
      const errCycle: MediaEngineCycleSummary = {
        cycleId,
        trigger,
        startedAt,
        completedAt: failedAt,
        durationMs: failedMs - startedMs,
        status: 'ERROR',
        sourceScope: 'WHOLE_INTERNET',
        itemsDiscovered: 0,
        financeItemsAccepted: 0,
        nonFinanceRejected: 0,
        categoryCounts: {
          agmVideos: 0,
          marketVideos: 0,
          podcasts: 0,
          publications: 0,
          articles: 0
        },
        tickersTaggedCount: 0,
        trendingTopicsCount: 0,
        sentimentTickersTracked: 0,
        note: String(err?.message || 'Discovery cycle encountered an unexpected error.')
      };
      const nextState: StoredEngineState = {
        lastRunAt: failedAt,
        nextRunAt,
        totalCyclesCompleted: prevState.totalCyclesCompleted,
        lastCycle: errCycle
      };
      writeStoredState(nextState);
      throw err;
    } finally {
      inFlightCycle = null;
    }
  })();

  return inFlightCycle;
}

export function startMediaDiscoveryScheduler(): void {
  if (schedulerTimer) return;

  const existing = readStoredState();
  const lastMs = existing.lastRunAt ? new Date(existing.lastRunAt).getTime() : 0;
  const ageMs = Number.isFinite(lastMs) && lastMs > 0 ? Date.now() - lastMs : Number.POSITIVE_INFINITY;

  if (!existing.nextRunAt || !Number.isFinite(ageMs) || ageMs >= DISCOVERY_INTERVAL_MS) {
    const nextRun = new Date(Date.now() + DISCOVERY_INTERVAL_MS).toISOString();
    writeStoredState({ ...existing, nextRunAt: nextRun });
    startupTimer = setTimeout(() => {
      startupTimer = null;
      void runMediaDiscoveryCycle('STARTUP').catch((err) => {
        console.warn('[MediaDiscoveryEngine] Initial startup sweep deferred:', err?.message || err);
      });
    }, 4000);
    startupTimer.unref?.();
  }

  schedulerTimer = setInterval(() => {
    void runMediaDiscoveryCycle('SCHEDULED').catch((err) => {
      console.warn('[MediaDiscoveryEngine] Scheduled 30m sweep failed:', err?.message || err);
    });
  }, DISCOVERY_INTERVAL_MS);
  schedulerTimer.unref?.();
}

export function stopMediaDiscoveryScheduler(): void {
  if (startupTimer) {
    clearTimeout(startupTimer);
    startupTimer = null;
  }
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}
