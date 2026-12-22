import crypto from 'crypto';
import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import { GoogleGenAI, Type } from '@google/genai';
import type { NepseStock } from '../../src/data/nepseData.ts';
import type {
  BroadcastAnchorMode,
  BroadcastCadence,
  BroadcastMarketStats,
  BroadcastScene,
  BroadcastSceneChartBar,
  BroadcastSceneMetric,
  BroadcastSceneType,
  BroadcastTickerTapeItem,
  BroadcastVoicePreset,
  GenerateBroadcastRequest,
  NewsBroadcastEdition,
  WeeklyRoadmapStatus
} from '../../src/types/broadcast.ts';
import { MarketSnapshotEngine } from './marketSnapshotEngine.ts';
import { nepseRealDataService } from './nepseRealDataService.ts';
import { analyzeFloorsheetAndOrderBook } from './floorsheetIntelligenceEngine.ts';
import { getFinderLedgerState } from './marketDataFinderEngine.ts';
import { getMarketNewsFeedServer } from './companyResearchService.ts';

const execFileAsync = promisify(execFile);

const CACHE_DIR = path.join(process.cwd(), 'server', 'cache');
const ARCHIVE_PATH = path.join(CACHE_DIR, 'news_broadcasts_v1.json');
const ARTIFACTS_DIR = path.join(process.cwd(), 'workspace', 'artifacts', 'broadcasts');

const FONT_SANS_BOLD = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';
const FONT_SANS_REG = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
const FONT_MONO_BOLD = '/usr/share/fonts/truetype/jetbrains-mono/JetBrainsMono-Bold.ttf';
const FONT_MONO_REG = '/usr/share/fonts/truetype/jetbrains-mono/JetBrainsMono-SemiBold.ttf';

const MAX_ARCHIVED_BROADCASTS = 15;
const ALLOWED_VOICES = new Set<BroadcastVoicePreset>(['Kore', 'Charon', 'Fenrir', 'Puck', 'Zephyr']);

interface BroadcastArchiveStore {
  broadcasts: NewsBroadcastEdition[];
}

let activeProductionPromise: Promise<NewsBroadcastEdition | null> | null = null;
let broadcastSchedulerTimer: NodeJS.Timeout | null = null;
let broadcastBootTimer: NodeJS.Timeout | null = null;

function ensureDirs(): void {
  if (!fs.existsSync(CACHE_DIR)) fs.mkdirSync(CACHE_DIR, { recursive: true });
  if (!fs.existsSync(ARTIFACTS_DIR)) fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
}

function readArchive(): BroadcastArchiveStore {
  ensureDirs();
  try {
    if (!fs.existsSync(ARCHIVE_PATH)) return { broadcasts: [] };
    const parsed = JSON.parse(fs.readFileSync(ARCHIVE_PATH, 'utf-8')) as BroadcastArchiveStore;
    return {
      broadcasts: Array.isArray(parsed?.broadcasts) ? parsed.broadcasts : []
    };
  } catch {
    return { broadcasts: [] };
  }
}

function writeArchive(store: BroadcastArchiveStore): void {
  ensureDirs();
  const trimmed: BroadcastArchiveStore = {
    broadcasts: store.broadcasts.slice(0, MAX_ARCHIVED_BROADCASTS)
  };
  fs.writeFileSync(ARCHIVE_PATH, JSON.stringify(trimmed, null, 2), 'utf-8');
}

function createAiClient(): GoogleGenAI | null {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  if (!key) return null;
  return new GoogleGenAI({
    apiKey: key,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build'
      }
    }
  });
}

function scrubUrls(text: string): string {
  return String(text || '')
    .replace(/https?:\/\/[^\s)>\]]+/gi, '')
    .replace(/\bwww\.[^\s)>\]]+/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function sanitizeImageText(text: string): string {
  return String(text || '')
    .replace(/रू\s*/g, 'NPR ')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[—–]/g, '-')
    .replace(/·/g, '|')
    .replace(/\\/g, '/')
    .replace(/'/g, '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function wrapTextToLines(text: string, maxCharsPerLine: number, maxLines: number): string[] {
  const clean = sanitizeImageText(text);
  const words = clean.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    const candidate = current ? `${current} ${w}` : w;
    if (candidate.length <= maxCharsPerLine) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = w;
      if (lines.length >= maxLines) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  if (lines.length === maxLines && words.length > 0) {
    const joinedLen = lines.join(' ').length;
    if (joinedLen < clean.length - 4) {
      lines[maxLines - 1] = `${lines[maxLines - 1].slice(0, Math.max(8, maxCharsPerLine - 3))}...`;
    }
  }
  return lines;
}

function extractWavPcmAndMeta(buffer: Buffer): {
  pcm: Buffer;
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  durationSec: number;
} {
  const isRiff =
    buffer.length >= 44 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WAVE';

  if (!isRiff) {
    const sampleRate = 24000;
    const channels = 1;
    const bitsPerSample = 16;
    const durationSec = Math.max(2, buffer.length / (sampleRate * channels * (bitsPerSample / 8)));
    return { pcm: buffer, sampleRate, channels, bitsPerSample, durationSec };
  }

  let sampleRate = 24000;
  let channels = 1;
  let bitsPerSample = 16;
  let offset = 12;

  while (offset + 8 <= buffer.length) {
    const chunkId = buffer.subarray(offset, offset + 4).toString('ascii');
    const chunkSize = buffer.readUInt32LE(offset + 4);
    const chunkDataStart = offset + 8;

    if (chunkId === 'fmt ' && chunkDataStart + 16 <= buffer.length) {
      channels = buffer.readUInt16LE(chunkDataStart + 2) || 1;
      sampleRate = buffer.readUInt32LE(chunkDataStart + 4) || 24000;
      bitsPerSample = buffer.readUInt16LE(chunkDataStart + 14) || 16;
    } else if (chunkId === 'data') {
      const end = Math.min(buffer.length, chunkDataStart + chunkSize);
      const pcm = buffer.subarray(chunkDataStart, end);
      const bytesPerSec = sampleRate * channels * (bitsPerSample / 8);
      const durationSec = bytesPerSec > 0 ? pcm.length / bytesPerSec : 5;
      return { pcm, sampleRate, channels, bitsPerSample, durationSec };
    }

    offset = chunkDataStart + chunkSize + (chunkSize % 2);
  }

  const fallbackPcm = buffer.subarray(44);
  const bytesPerSec = sampleRate * channels * (bitsPerSample / 8);
  return {
    pcm: fallbackPcm,
    sampleRate,
    channels,
    bitsPerSample,
    durationSec: bytesPerSec > 0 ? fallbackPcm.length / bytesPerSec : 5
  };
}

function buildWavFromPcm(pcm: Buffer, sampleRate = 24000, channels = 1, bitsPerSample = 16): Buffer {
  const header = Buffer.alloc(44);
  const byteRate = sampleRate * channels * (bitsPerSample / 8);
  const blockAlign = channels * (bitsPerSample / 8);

  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);

  return Buffer.concat([header, pcm]);
}

function createSilencePcm(durationSec: number, sampleRate = 24000, channels = 1, bitsPerSample = 16): Buffer {
  const byteLength = Math.floor(durationSec * sampleRate * channels * (bitsPerSample / 8));
  return Buffer.alloc(Math.max(0, byteLength));
}

function createBroadcastTransitionBedPcm(durationSec: number, sampleRate = 24000): Buffer {
  const totalSamples = Math.max(sampleRate, Math.floor(durationSec * sampleRate));
  const buf = Buffer.alloc(totalSamples * 2);
  // Subtle, clean 0.45s studio chime at segment start followed by clean silence
  const chimeSamples = Math.min(totalSamples, Math.floor(0.45 * sampleRate));
  for (let i = 0; i < chimeSamples; i++) {
    const t = i / sampleRate;
    const env = Math.exp(-t * 7.5) * Math.min(1, t * 40);
    const tone = Math.sin(2 * Math.PI * 523.25 * t) * 0.55 + Math.sin(2 * Math.PI * 659.25 * t) * 0.35;
    const sample = Math.max(-32767, Math.min(32767, Math.round(tone * env * 2200)));
    buf.writeInt16LE(sample, i * 2);
  }
  return buf;
}

function estimateSpeechSeconds(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(14, Math.round((words / 145) * 60));
}

interface DailyDataset {
  asOfDate: string;
  marketStats: BroadcastMarketStats;
  tickerTape: BroadcastTickerTapeItem[];
  topGainers: NepseStock[];
  topLosers: NepseStock[];
  topTurnover: NepseStock[];
  sectorLeaders: Array<{ sector: string; avgChangePct: number; turnoverCr: number }>;
  topAccumulators: Array<{ brokerNo: number; brokerName: string; netCr: number; symbols: string[] }>;
  topDistributors: Array<{ brokerNo: number; brokerName: string; netCr: number; symbols: string[] }>;
  brokersMaskedIntraday: boolean;
  floorsheetHeadline: string;
  usdNprSell: number | null;
  recentNews: Array<{ title: string; outlet: string; sentiment: string; symbols: string[]; summary: string }>;
  recentDiscoveries: Array<{ title: string; outlet: string; symbols: string[]; summary: string }>;
  nrbHighlights: string[];
  sourcesCited: string[];
  weeklyStatus: WeeklyRoadmapStatus;
}

async function computeWeeklyStatus(): Promise<WeeklyRoadmapStatus> {
  const summaries = await MarketSnapshotEngine.getAllSnapshotSummaries();
  const sortedDates = summaries
    .map((s) => s.date)
    .filter(Boolean)
    .sort();
  return {
    availableSnapshotsCount: sortedDates.length,
    earliestDate: sortedDates[0] || null,
    latestDate: sortedDates[sortedDates.length - 1] || null,
    targetSessionsPerWeek: 5,
    statusLabel: 'COMING_SOON',
    previewNote:
      sortedDates.length >= 5
        ? `Weekly Edition rollout next: ${sortedDates.length} trading session snapshots are archived and ready for 5-session weekend video digests.`
        : `Weekly Edition coming soon: ${sortedDates.length} of 5 weekly trading session snapshots currently archived (${sortedDates[0] || 'latest'} to ${sortedDates[sortedDates.length - 1] || 'today'}).`
  };
}

async function collectDailyBroadcastDataset(): Promise<DailyDataset> {
  const [snapshot, fsAnalysis, macro, newsFeed, weeklyStatus] = await Promise.all([
    MarketSnapshotEngine.getCurrentSnapshot(),
    analyzeFloorsheetAndOrderBook({ lookbackDays: 5 }).catch(() => null),
    nepseRealDataService.getMacroAndRegulatory().catch(() => null),
    getMarketNewsFeedServer({ forceRefresh: false }).catch(() => null),
    computeWeeklyStatus()
  ]);

  const finderState = getFinderLedgerState();
  const equities = snapshot.stocks.filter((s) => s.ltp > 0);

  let advances = 0;
  let declines = 0;
  let unchanged = 0;
  const sectorAgg: Record<string, { sumPct: number; count: number; turnover: number }> = {};

  for (const s of equities) {
    if (s.changePercent > 0.01) advances += 1;
    else if (s.changePercent < -0.01) declines += 1;
    else unchanged += 1;

    const sec = s.sector || 'Others';
    if (!sectorAgg[sec]) sectorAgg[sec] = { sumPct: 0, count: 0, turnover: 0 };
    sectorAgg[sec].sumPct += s.changePercent;
    sectorAgg[sec].count += 1;
    sectorAgg[sec].turnover += s.turnover || 0;
  }

  const sectorLeaders = Object.entries(sectorAgg)
    .map(([sector, agg]) => ({
      sector,
      avgChangePct: agg.count > 0 ? agg.sumPct / agg.count : 0,
      turnoverCr: agg.turnover / 1e7
    }))
    .sort((a, b) => Math.abs(b.avgChangePct) - Math.abs(a.avgChangePct))
    .slice(0, 6);

  const topGainers = [...equities].sort((a, b) => b.changePercent - a.changePercent).slice(0, 5);
  const topLosers = [...equities].sort((a, b) => a.changePercent - b.changePercent).slice(0, 5);
  const topTurnover = [...equities].sort((a, b) => b.turnover - a.turnover).slice(0, 6);

  const tickerTape: BroadcastTickerTapeItem[] = topTurnover
    .concat(topGainers)
    .filter((item, idx, arr) => arr.findIndex((x) => x.symbol === item.symbol) === idx)
    .slice(0, 18)
    .map((s) => ({
      symbol: s.symbol,
      ltp: Number(s.ltp.toFixed(2)),
      changePercent: Number(s.changePercent.toFixed(2))
    }));

  const topAccumulators = (fsAnalysis?.topAccumulators || []).slice(0, 4).map((b) => ({
    brokerNo: b.brokerNo,
    brokerName: b.brokerName,
    netCr: Number((b.todayNetAmount / 1e7).toFixed(2)),
    symbols: b.symbol && b.symbol !== 'MARKET' ? [b.symbol] : []
  }));

  const topDistributors = (fsAnalysis?.topDistributors || []).slice(0, 4).map((b) => ({
    brokerNo: b.brokerNo,
    brokerName: b.brokerName,
    netCr: Number((Math.abs(b.todayNetAmount) / 1e7).toFixed(2)),
    symbols: b.symbol && b.symbol !== 'MARKET' ? [b.symbol] : []
  }));

  const usdFx = macro?.forexRates?.find((r) => r.iso3 === 'USD');
  const recentNews = (newsFeed?.articles || []).slice(0, 5).map((a) => ({
    title: scrubUrls(a.title),
    outlet: a.outletName || 'NEPSE Newsroom',
    sentiment: a.sentiment,
    symbols: a.symbols || [],
    summary: scrubUrls(a.summary)
  }));

  const recentDiscoveries = (finderState.discoveries || []).slice(0, 5).map((d) => ({
    title: scrubUrls(d.title),
    outlet: d.corroboratingSources[0] || 'Verified Source',
    symbols: d.symbols || [],
    summary: scrubUrls(d.plainSummary)
  }));

  const nrbHighlights = [
    ...(macro?.nrbDocuments || []).slice(0, 3).map((d) => scrubUrls(d.title)),
    ...(macro?.disclosures || []).slice(0, 3).map((d) => `${d.symbol || 'NEPSE'}: ${scrubUrls(d.title)}`)
  ].filter(Boolean);

  const sourcesSet = new Set<string>([
    'NEPSE Official Market Snapshot',
    'NEPSE Floorsheet & Broker Flow Engine'
  ]);
  if (usdFx || nrbHighlights.length > 0) sourcesSet.add('Nepal Rastra Bank (NRB)');
  recentNews.forEach((n) => n.outlet && sourcesSet.add(n.outlet));
  recentDiscoveries.forEach((d) => d.outlet && sourcesSet.add(d.outlet));

  const topGain = topGainers[0];
  const topTurn = topTurnover[0];

  const marketStats: BroadcastMarketStats = {
    nepseIndex: Number(snapshot.marketSummary.nepseIndex.toFixed(2)),
    nepseChangePercent: Number(snapshot.marketSummary.nepseChangePercent.toFixed(2)),
    sensitiveIndex: Number(snapshot.marketSummary.sensitiveIndex.toFixed(2)),
    turnoverArba: Number(snapshot.marketSummary.turnoverArba.toFixed(2)),
    advances,
    declines,
    unchanged,
    topGainerSymbol: topGain?.symbol || 'N/A',
    topGainerPct: Number((topGain?.changePercent || 0).toFixed(2)),
    topTurnoverSymbol: topTurn?.symbol || 'N/A',
    topTurnoverCr: Number(((topTurn?.turnover || 0) / 1e7).toFixed(2))
  };

  return {
    asOfDate: snapshot.date,
    marketStats,
    tickerTape,
    topGainers,
    topLosers,
    topTurnover,
    sectorLeaders,
    topAccumulators,
    topDistributors,
    brokersMaskedIntraday: Boolean(fsAnalysis?.brokersMaskedIntraday),
    floorsheetHeadline: fsAnalysis?.headline || 'Session broker flow summary compiled from floorsheet prints.',
    usdNprSell: usdFx ? Number(usdFx.sell.toFixed(2)) : null,
    recentNews,
    recentDiscoveries,
    nrbHighlights,
    sourcesCited: Array.from(sourcesSet).slice(0, 10),
    weeklyStatus
  };
}

function buildDeterministicSceneVisuals(
  sceneType: BroadcastSceneType,
  dataset: DailyDataset
): {
  metrics: BroadcastSceneMetric[];
  chartTitle: string;
  chartBars: BroadcastSceneChartBar[];
  featuredSymbols: string[];
} {
  const { marketStats } = dataset;

  switch (sceneType) {
    case 'INDEX_PULSE':
      return {
        metrics: [
          {
            label: 'NEPSE Index',
            value: marketStats.nepseIndex.toFixed(2),
            deltaText: `${marketStats.nepseChangePercent >= 0 ? '+' : ''}${marketStats.nepseChangePercent.toFixed(2)}%`,
            tone: marketStats.nepseChangePercent >= 0 ? 'up' : 'down'
          },
          {
            label: 'Sensitive Index',
            value: marketStats.sensitiveIndex.toFixed(2),
            tone: 'neutral'
          },
          {
            label: 'Total Turnover',
            value: `NPR ${marketStats.turnoverArba.toFixed(2)} Arba`,
            tone: 'neutral'
          },
          {
            label: 'Market Breadth',
            value: `${marketStats.advances} Up / ${marketStats.declines} Down`,
            tone: marketStats.advances >= marketStats.declines ? 'up' : 'down'
          }
        ],
        chartTitle: 'Sector Performance (% Avg Move)',
        chartBars: dataset.sectorLeaders.slice(0, 5).map((s) => ({
          label: s.sector.replace('Hydropower', 'Hydro').replace('Commercial Banks', 'Banks'),
          value: s.avgChangePct,
          formattedValue: `${s.avgChangePct >= 0 ? '+' : ''}${s.avgChangePct.toFixed(2)}%`,
          tone: s.avgChangePct > 0.05 ? 'up' : s.avgChangePct < -0.05 ? 'down' : 'neutral'
        })),
        featuredSymbols: dataset.topTurnover.slice(0, 3).map((s) => s.symbol)
      };

    case 'TOP_MOVERS': {
      const topGainer = dataset.topGainers[0];
      const topLoser = dataset.topLosers[0];
      const topTurn = dataset.topTurnover[0];
      return {
        metrics: [
          {
            label: 'Top Gainer',
            value: topGainer ? `${topGainer.symbol} (NPR ${topGainer.ltp.toFixed(1)})` : 'N/A',
            deltaText: topGainer ? `+${topGainer.changePercent.toFixed(2)}%` : undefined,
            tone: 'up'
          },
          {
            label: 'Top Decliner',
            value: topLoser ? `${topLoser.symbol} (NPR ${topLoser.ltp.toFixed(1)})` : 'N/A',
            deltaText: topLoser ? `${topLoser.changePercent.toFixed(2)}%` : undefined,
            tone: 'down'
          },
          {
            label: 'Highest Turnover',
            value: topTurn ? `${topTurn.symbol} | NPR ${(topTurn.turnover / 1e7).toFixed(2)} Cr` : 'N/A',
            deltaText: topTurn ? `${topTurn.changePercent >= 0 ? '+' : ''}${topTurn.changePercent.toFixed(2)}%` : undefined,
            tone: topTurn && topTurn.changePercent >= 0 ? 'up' : 'down'
          }
        ],
        chartTitle: 'Top Turnover Leaders (NPR Crores)',
        chartBars: dataset.topTurnover.slice(0, 5).map((s) => {
          const cr = s.turnover / 1e7;
          return {
            label: s.symbol,
            value: cr,
            formattedValue: `NPR ${cr.toFixed(1)} Cr (${s.changePercent >= 0 ? '+' : ''}${s.changePercent.toFixed(1)}%)`,
            tone: s.changePercent > 0.05 ? 'up' : s.changePercent < -0.05 ? 'down' : 'neutral'
          };
        }),
        featuredSymbols: dataset.topTurnover.slice(0, 4).map((s) => s.symbol)
      };
    }

    case 'BROKER_FLOW': {
      const topBuyer = dataset.topAccumulators[0];
      const topSeller = dataset.topDistributors[0];
      const bars: BroadcastSceneChartBar[] = [
        ...dataset.topAccumulators.slice(0, 3).map((b) => ({
          label: `Buy #${b.brokerNo}`,
          value: b.netCr,
          formattedValue: `+NPR ${b.netCr.toFixed(2)} Cr`,
          tone: 'up' as const
        })),
        ...dataset.topDistributors.slice(0, 3).map((b) => ({
          label: `Sell #${b.brokerNo}`,
          value: -Math.abs(b.netCr),
          formattedValue: `-NPR ${Math.abs(b.netCr).toFixed(2)} Cr`,
          tone: 'down' as const
        }))
      ];
      return {
        metrics: [
          {
            label: 'Top Net Buyer',
            value: topBuyer ? `Broker #${topBuyer.brokerNo}` : dataset.brokersMaskedIntraday ? 'Masked Intraday' : 'Balanced',
            deltaText: topBuyer ? `+NPR ${topBuyer.netCr.toFixed(2)} Cr` : undefined,
            tone: 'up'
          },
          {
            label: 'Top Net Seller',
            value: topSeller ? `Broker #${topSeller.brokerNo}` : dataset.brokersMaskedIntraday ? 'Masked Intraday' : 'Balanced',
            deltaText: topSeller ? `-NPR ${topSeller.netCr.toFixed(2)} Cr` : undefined,
            tone: 'down'
          },
          {
            label: 'Floorsheet Status',
            value: dataset.brokersMaskedIntraday ? 'Broker IDs Masked' : 'Full Attribution',
            tone: 'neutral'
          }
        ],
        chartTitle: 'Broker Net Flow Balance (NPR Crores)',
        chartBars: bars.length > 0 ? bars : dataset.topGainers.slice(0, 4).map((s) => ({
          label: s.symbol,
          value: s.changePercent,
          formattedValue: `+${s.changePercent.toFixed(2)}%`,
          tone: 'up'
        })),
        featuredSymbols: Array.from(
          new Set([
            ...dataset.topAccumulators.flatMap((b) => b.symbols),
            ...dataset.topTurnover.slice(0, 2).map((s) => s.symbol)
          ])
        ).slice(0, 4)
      };
    }

    case 'NEWS_MACRO':
      return {
        metrics: [
          {
            label: 'NRB USD/NPR Sell',
            value: dataset.usdNprSell ? `NPR ${dataset.usdNprSell.toFixed(2)}` : 'Cached',
            tone: 'neutral'
          },
          {
            label: 'Verified Stories',
            value: `${dataset.recentNews.length + dataset.recentDiscoveries.length} Active`,
            tone: 'neutral'
          },
          {
            label: 'Official Notices',
            value: `${dataset.nrbHighlights.length} Tracked`,
            tone: 'neutral'
          }
        ],
        chartTitle: 'Active Stocks in News & Filings (% Move)',
        chartBars: Array.from(
          new Set([
            ...dataset.recentNews.flatMap((n) => n.symbols),
            ...dataset.recentDiscoveries.flatMap((d) => d.symbols),
            ...dataset.topGainers.slice(0, 2).map((s) => s.symbol)
          ])
        )
          .slice(0, 5)
          .map((sym) => {
            const match =
              dataset.topGainers.find((s) => s.symbol === sym) ||
              dataset.topLosers.find((s) => s.symbol === sym) ||
              dataset.topTurnover.find((s) => s.symbol === sym);
            const pct = match ? match.changePercent : 0;
            return {
              label: sym,
              value: pct,
              formattedValue: match ? `NPR ${match.ltp.toFixed(1)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%)` : 'In Focus',
              tone: pct > 0.05 ? 'up' : pct < -0.05 ? 'down' : 'neutral'
            };
          }),
        featuredSymbols: Array.from(
          new Set([
            ...dataset.recentNews.flatMap((n) => n.symbols),
            ...dataset.recentDiscoveries.flatMap((d) => d.symbols)
          ])
        ).slice(0, 4)
      };

    case 'OUTLOOK':
    default:
      return {
        metrics: [
          {
            label: 'Leader Watch',
            value: marketStats.topTurnoverSymbol,
            deltaText: `NPR ${marketStats.topTurnoverCr.toFixed(1)} Cr`,
            tone: 'neutral'
          },
          {
            label: 'Session Momentum',
            value: marketStats.advances > marketStats.declines ? 'Bullish Breadth' : marketStats.declines > marketStats.advances ? 'Cautious Breadth' : 'Mixed Breadth',
            tone: marketStats.advances > marketStats.declines ? 'up' : 'down'
          },
          {
            label: 'Session Date',
            value: dataset.asOfDate,
            tone: 'neutral'
          }
        ],
        chartTitle: 'Top Gainers vs Top Decliners (%)',
        chartBars: [
          ...dataset.topGainers.slice(0, 3).map((s) => ({
            label: s.symbol,
            value: s.changePercent,
            formattedValue: `+${s.changePercent.toFixed(2)}%`,
            tone: 'up' as const
          })),
          ...dataset.topLosers.slice(0, 2).map((s) => ({
            label: s.symbol,
            value: s.changePercent,
            formattedValue: `${s.changePercent.toFixed(2)}%`,
            tone: 'down' as const
          }))
        ],
        featuredSymbols: Array.from(
          new Set([
            ...dataset.topTurnover.slice(0, 2).map((s) => s.symbol),
            ...dataset.topGainers.slice(0, 2).map((s) => s.symbol)
          ])
        ).slice(0, 4)
      };
  }
}

interface GeneratedScriptBundle {
  title: string;
  subtitle: string;
  executiveSummary: string;
  writtenReportMarkdown: string;
  usedGemini: boolean;
  scenes: Array<{
    sceneType: BroadcastSceneType;
    kicker: string;
    headline: string;
    narrationScript: string;
    onScreenBullets: string[];
    featuredSymbols: string[];
  }>;
}

function buildGroundedFallbackScript(dataset: DailyDataset): GeneratedScriptBundle {
  const { marketStats } = dataset;
  const dirWord = marketStats.nepseChangePercent >= 0 ? 'advanced' : 'eased';
  const sign = marketStats.nepseChangePercent >= 0 ? '+' : '';
  const leadSector = dataset.sectorLeaders[0];
  const topGainer = dataset.topGainers[0];
  const topLoser = dataset.topLosers[0];
  const topTurn = dataset.topTurnover[0];
  const topBuyer = dataset.topAccumulators[0];
  const topSeller = dataset.topDistributors[0];
  const leadStory = dataset.recentNews[0] || dataset.recentDiscoveries[0];

  const scenes: GeneratedScriptBundle['scenes'] = [
    {
      sceneType: 'INDEX_PULSE',
      kicker: 'Session Wrap & Market Breadth',
      headline: `NEPSE ${dirWord} ${sign}${marketStats.nepseChangePercent.toFixed(2)}% to close at ${marketStats.nepseIndex.toFixed(2)}`,
      narrationScript: `The Nepal Stock Exchange benchmark index ${dirWord} ${Math.abs(marketStats.nepseChangePercent).toFixed(2)} percent in the ${dataset.asOfDate} session, settling at ${marketStats.nepseIndex.toFixed(2)} points while the Sensitive Index stood at ${marketStats.sensitiveIndex.toFixed(2)}. Total market turnover reached NPR ${marketStats.turnoverArba.toFixed(2)} Arba, with ${marketStats.advances} advancing stocks against ${marketStats.declines} decliners.${leadSector ? ` ${leadSector.sector} led sector activity with an average move of ${leadSector.avgChangePct >= 0 ? '+' : ''}${leadSector.avgChangePct.toFixed(2)}%.` : ''}`,
      onScreenBullets: [
        `NEPSE closed at ${marketStats.nepseIndex.toFixed(2)} (${sign}${marketStats.nepseChangePercent.toFixed(2)}%) on NPR ${marketStats.turnoverArba.toFixed(2)} Arba turnover.`,
        `Breadth stood at ${marketStats.advances} advancing vs ${marketStats.declines} declining (${marketStats.unchanged} unchanged).`,
        leadSector
          ? `${leadSector.sector} posted ${leadSector.avgChangePct >= 0 ? '+' : ''}${leadSector.avgChangePct.toFixed(2)}% on NPR ${leadSector.turnoverCr.toFixed(1)} Cr volume.`
          : `Turnover concentrated across top-cap liquid equities.`
      ],
      featuredSymbols: dataset.topTurnover.slice(0, 3).map((s) => s.symbol)
    },
    {
      sceneType: 'TOP_MOVERS',
      kicker: 'Price Movers & Liquidity Leaders',
      headline: `${topTurn?.symbol || marketStats.topTurnoverSymbol} topped liquidity with NPR ${(topTurn ? topTurn.turnover / 1e7 : marketStats.topTurnoverCr).toFixed(2)} Cr traded`,
      narrationScript: `In single-stock action, ${topGainer ? `${topGainer.symbol} led the gainers rising ${topGainer.changePercent.toFixed(2)} percent to NPR ${topGainer.ltp.toFixed(1)}` : 'gainers showed selective strength'}, whereas ${topLoser ? `${topLoser.symbol} fell ${Math.abs(topLoser.changePercent).toFixed(2)} percent to NPR ${topLoser.ltp.toFixed(1)}` : 'decliners remained contained'}. Trading liquidity centered on ${dataset.topTurnover.slice(0, 3).map((s) => `${s.symbol} at NPR ${(s.turnover / 1e7).toFixed(1)} crore`).join(', ')}.`,
      onScreenBullets: [
        topGainer ? `Top Gainer: ${topGainer.symbol} (+${topGainer.changePercent.toFixed(2)}%) closing at NPR ${topGainer.ltp.toFixed(1)}.` : 'Top Gainers tracked live.',
        topLoser ? `Top Decliner: ${topLoser.symbol} (${topLoser.changePercent.toFixed(2)}%) at NPR ${topLoser.ltp.toFixed(1)}.` : 'Decliners tracked live.',
        topTurn ? `Turnover Leader: ${topTurn.symbol} recorded NPR ${(topTurn.turnover / 1e7).toFixed(2)} Cr in traded value.` : 'Liquidity tracked live.'
      ],
      featuredSymbols: [topGainer?.symbol, topLoser?.symbol, topTurn?.symbol].filter(Boolean) as string[]
    },
    {
      sceneType: 'BROKER_FLOW',
      kicker: 'Floorsheet & Broker Activity',
      headline: topBuyer
        ? `Broker #${topBuyer.brokerNo} led net accumulation (+NPR ${topBuyer.netCr.toFixed(2)} Cr)`
        : 'Floorsheet liquidity & institutional order distribution',
      narrationScript: `${dataset.floorsheetHeadline} ${topBuyer ? `Broker number ${topBuyer.brokerNo} registered net buying of NPR ${topBuyer.netCr.toFixed(2)} crore` : 'Order-book prints reflected balanced institutional turnover'}${topSeller ? `, while Broker number ${topSeller.brokerNo} led net distribution at NPR ${topSeller.netCr.toFixed(2)} crore` : ''}.`,
      onScreenBullets: [
        topBuyer ? `Top Net Buyer: Broker #${topBuyer.brokerNo} (+NPR ${topBuyer.netCr.toFixed(2)} Cr).` : 'Floorsheet net accumulation monitored.',
        topSeller ? `Top Net Seller: Broker #${topSeller.brokerNo} (-NPR ${topSeller.netCr.toFixed(2)} Cr).` : 'Distribution blocks monitored.',
        dataset.brokersMaskedIntraday
          ? 'Intraday NEPSE broker IDs are masked; verified broker attribution updates post-close.'
          : 'Full end-of-day broker attribution reflected across floorsheet prints.'
      ],
      featuredSymbols: dataset.topTurnover.slice(0, 3).map((s) => s.symbol)
    },
    {
      sceneType: 'NEWS_MACRO',
      kicker: 'NRB Policy, FX & Verified News',
      headline: leadStory ? leadStory.title.slice(0, 96) : 'Macro FX Benchmarks & Exchange Disclosures',
      narrationScript: `${dataset.usdNprSell ? `Nepal Rastra Bank set the reference USD/NPR selling rate at NPR ${dataset.usdNprSell.toFixed(2)}. ` : ''}${leadStory ? `In verified financial coverage from ${leadStory.outlet}: ${leadStory.title}. ${leadStory.summary}` : 'Market participants tracked scheduled NRB liquidity operations and listed company disclosures.'}`,
      onScreenBullets: [
        dataset.usdNprSell ? `NRB USD/NPR Sell Reference: NPR ${dataset.usdNprSell.toFixed(2)}.` : 'NRB FX reference monitored.',
        leadStory ? `[${leadStory.outlet}] ${leadStory.title.slice(0, 95)}` : 'Official NEPSE disclosures synced.',
        dataset.nrbHighlights[0] ? dataset.nrbHighlights[0].slice(0, 95) : `${dataset.recentNews.length + dataset.recentDiscoveries.length} verified newsroom updates tracked.`
      ],
      featuredSymbols: Array.from(
        new Set([...(leadStory?.symbols || []), ...dataset.topGainers.slice(0, 2).map((s) => s.symbol)])
      ).slice(0, 4)
    },
    {
      sceneType: 'OUTLOOK',
      kicker: 'Key Levels & Next Session Watchlist',
      headline: `Session Watchlist: ${dataset.topTurnover.slice(0, 3).map((s) => s.symbol).join(', ')}`,
      narrationScript: `Heading into the next NEPSE session, market breadth at ${marketStats.advances} advances to ${marketStats.declines} declines puts focus on ${dataset.topTurnover.slice(0, 2).map((s) => s.symbol).join(' and ')} to sustain the NPR ${marketStats.turnoverArba.toFixed(2)} Arba turnover pace. For market research and information only, verify official NEPSE disclosures before trading.`,
      onScreenBullets: [
        `Breadth check: ${marketStats.advances} advancing vs ${marketStats.declines} declining issues.`,
        `High-liquidity focus tickers: ${dataset.topTurnover.slice(0, 4).map((s) => s.symbol).join(', ')}.`,
        `For market research and information only; verify official NEPSE & NRB notices.`
      ],
      featuredSymbols: dataset.topTurnover.slice(0, 4).map((s) => s.symbol)
    }
  ];

  const writtenReportMarkdown = [
    `### Market Summary (${dataset.asOfDate})`,
    `- **NEPSE Index**: ${marketStats.nepseIndex.toFixed(2)} (**${sign}${marketStats.nepseChangePercent.toFixed(2)}%**) · **Sensitive**: ${marketStats.sensitiveIndex.toFixed(2)}`,
    `- **Total Turnover**: NPR ${marketStats.turnoverArba.toFixed(2)} Arba`,
    `- **Breadth**: ${marketStats.advances} Advancing / ${marketStats.declines} Declining / ${marketStats.unchanged} Unchanged`,
    '',
    `### Top Gainers & Turnover Leaders`,
    ...dataset.topGainers.slice(0, 3).map((s) => `- **${s.symbol}** (${s.sector}): NPR ${s.ltp.toFixed(1)} (+${s.changePercent.toFixed(2)}%)`),
    ...dataset.topTurnover.slice(0, 3).map((s) => `- **${s.symbol} Turnover**: NPR ${(s.turnover / 1e7).toFixed(2)} Cr (${s.changePercent >= 0 ? '+' : ''}${s.changePercent.toFixed(2)}%)`),
    '',
    `### Floorsheet & Macro Notes`,
    `- ${dataset.floorsheetHeadline}`,
    ...(dataset.usdNprSell ? [`- **NRB USD/NPR Sell Rate**: NPR ${dataset.usdNprSell.toFixed(2)}`] : []),
    ...dataset.recentNews.slice(0, 3).map((n) => `- **[${n.outlet}]** ${n.title}`)
  ].join('\n');

  return {
    title: `NEPSE Daily Market Broadcast — ${dataset.asOfDate} (${sign}${marketStats.nepseChangePercent.toFixed(2)}%)`,
    subtitle: `NEPSE ${marketStats.nepseIndex.toFixed(2)} (${sign}${marketStats.nepseChangePercent.toFixed(2)}%) · Turnover NPR ${marketStats.turnoverArba.toFixed(2)} Arba · Top Turnover ${marketStats.topTurnoverSymbol}`,
    executiveSummary: `NEPSE ${dirWord} ${sign}${marketStats.nepseChangePercent.toFixed(2)}% to ${marketStats.nepseIndex.toFixed(2)} on NPR ${marketStats.turnoverArba.toFixed(2)} Arba turnover, with ${marketStats.advances} advancing vs ${marketStats.declines} declining stocks.`,
    writtenReportMarkdown,
    usedGemini: false,
    scenes
  };
}

async function generateBroadcastScriptWithGemini(
  dataset: DailyDataset,
  anchorMode: BroadcastAnchorMode,
  focusTopic?: string
): Promise<GeneratedScriptBundle> {
  const ai = createAiClient();
  if (!ai) {
    return buildGroundedFallbackScript(dataset);
  }

  const speakerInstruction =
    anchorMode === 'DUAL_ANCHOR'
      ? `Write each scene's "narrationScript" as crisp, natural television newsroom dialogue between two hosts named "Maya:" (Lead Market Anchor) and "Kiran:" (Floorsheet & Research Analyst). Every line MUST start with either "Maya: " or "Kiran: ". Alternate naturally across 2 to 4 short turns per scene (total ~360–420 words across all 5 scenes so the video runs 2 to 3 minutes).`
      : `Write each scene's "narrationScript" as crisp, authoritative single-anchor broadcast journalism ready to read aloud cleanly without stage directions or markdown symbols (total ~350 to 410 spoken words across all 5 scenes so the video runs 2 to 3 minutes).`;

  const prompt = `You are the Chief Broadcast Producer and Financial Editor for the NEPSE Newsroom.
Synthesize the verified Nepal Stock Exchange (NEPSE) session dataset below into a structured 5-scene Daily Market Video News Broadcast (2–3 minute runtime) and an accompanying written daily news report.

STRICT GROUNDING RULES:
- Use ONLY numbers, tickers, brokers, NRB figures, and headlines present in the dataset below. Never invent prices, percentages, or unverified company claims.
- Do not include URLs, hyperlinks, or internal technical jargon.
- Include a brief non-advisory market closing line in the final scene ("For market research and information only, verify official NEPSE disclosures before trading").
${focusTopic ? `- Editorial Focus Angle: "${focusTopic}". Emphasize connections to this topic wherever supported by the data.` : ''}

${speakerInstruction}

VERIFIED NEPSE SESSION DATASET (${dataset.asOfDate}):
- Market Summary: NEPSE Index ${dataset.marketStats.nepseIndex.toFixed(2)} (${dataset.marketStats.nepseChangePercent >= 0 ? '+' : ''}${dataset.marketStats.nepseChangePercent.toFixed(2)}%), Sensitive Index ${dataset.marketStats.sensitiveIndex.toFixed(2)}, Total Turnover NPR ${dataset.marketStats.turnoverArba.toFixed(2)} Arba, Breadth ${dataset.marketStats.advances} advancing vs ${dataset.marketStats.declines} declining (${dataset.marketStats.unchanged} unchanged).
- Top Gainers: ${dataset.topGainers.map((s) => `${s.symbol} LTP NPR ${s.ltp.toFixed(1)} (+${s.changePercent.toFixed(2)}%)`).join(', ')}
- Top Losers: ${dataset.topLosers.map((s) => `${s.symbol} LTP NPR ${s.ltp.toFixed(1)} (${s.changePercent.toFixed(2)}%)`).join(', ')}
- Turnover Leaders: ${dataset.topTurnover.map((s) => `${s.symbol} NPR ${(s.turnover / 1e7).toFixed(2)} Cr (LTP NPR ${s.ltp.toFixed(1)}, ${s.changePercent >= 0 ? '+' : ''}${s.changePercent.toFixed(2)}%)`).join(', ')}
- Sector Leaders: ${dataset.sectorLeaders.map((s) => `${s.sector} (${s.avgChangePct >= 0 ? '+' : ''}${s.avgChangePct.toFixed(2)}%, NPR ${s.turnoverCr.toFixed(1)} Cr)`).join(', ')}
- Floorsheet & Institutional Broker Flow: ${dataset.floorsheetHeadline} | Net Buyers: ${dataset.topAccumulators.map((b) => `Broker #${b.brokerNo} (+NPR ${b.netCr.toFixed(2)} Cr)`).join(', ') || 'None recorded'} | Net Sellers: ${dataset.topDistributors.map((b) => `Broker #${b.brokerNo} (-NPR ${b.netCr.toFixed(2)} Cr)`).join(', ') || 'None recorded'}
- NRB & Official Notices: ${dataset.usdNprSell ? `USD/NPR Sell Rate NPR ${dataset.usdNprSell.toFixed(2)}. ` : ''}${dataset.nrbHighlights.join(' | ') || 'Standard exchange operations.'}
- Verified News & Discoveries: ${[...dataset.recentNews, ...dataset.recentDiscoveries].slice(0, 6).map((item) => `[${item.outlet}] ${item.title} — ${item.summary}`).join(' || ') || 'Daily market breadth and sector rotation led trading.'}

Create exactly 5 scenes in this exact order of "sceneType":
1. "INDEX_PULSE" — Market Wrap, Index & Breadth
2. "TOP_MOVERS" — Top Gainers, Decliners & High-Turnover Stocks
3. "BROKER_FLOW" — Sector Rotation & Floorsheet Broker Activity
4. "NEWS_MACRO" — NRB Policy, Official Disclosures & Top News Highlights
5. "OUTLOOK" — Session Takeaways & Watchlist Focus

Also produce "writtenReportMarkdown": a clean, scannable Markdown news report summarizing today's top market intelligence with exact figures and bullet highlights.`;

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          subtitle: { type: Type.STRING },
          executiveSummary: { type: Type.STRING },
          writtenReportMarkdown: { type: Type.STRING },
          scenes: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                sceneType: { type: Type.STRING },
                kicker: { type: Type.STRING },
                headline: { type: Type.STRING },
                narrationScript: { type: Type.STRING },
                onScreenBullets: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING }
                },
                featuredSymbols: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING }
                }
              },
              required: ['sceneType', 'kicker', 'headline', 'narrationScript', 'onScreenBullets', 'featuredSymbols']
            }
          }
        },
        required: ['title', 'subtitle', 'executiveSummary', 'writtenReportMarkdown', 'scenes']
      }
    }
  });

  const rawText = (response.text ?? '{}').trim();
  const parsed = JSON.parse(rawText);

  const orderedTypes: BroadcastSceneType[] = [
    'INDEX_PULSE',
    'TOP_MOVERS',
    'BROKER_FLOW',
    'NEWS_MACRO',
    'OUTLOOK'
  ];

  const rawScenes: any[] = Array.isArray(parsed?.scenes) ? parsed.scenes : [];
  const normalizedScenes = orderedTypes.map((expectedType, idx) => {
    const matched = rawScenes.find((s) => s?.sceneType === expectedType) || rawScenes[idx] || {};
    return {
      sceneType: expectedType,
      kicker: scrubUrls(String(matched.kicker || `Segment ${idx + 1}`)).slice(0, 48),
      headline: scrubUrls(String(matched.headline || `NEPSE Daily Market Segment ${idx + 1}`)).slice(0, 110),
      narrationScript: scrubUrls(String(matched.narrationScript || dataset.floorsheetHeadline)),
      onScreenBullets: Array.isArray(matched.onScreenBullets)
        ? matched.onScreenBullets.map((b: unknown) => scrubUrls(String(b || ''))).filter(Boolean).slice(0, 3)
        : [],
      featuredSymbols: Array.isArray(matched.featuredSymbols)
        ? matched.featuredSymbols.map((s: unknown) => String(s || '').trim().toUpperCase()).filter(Boolean).slice(0, 5)
        : []
    };
  });

  return {
    title: scrubUrls(String(parsed?.title || `NEPSE Daily Market Broadcast — ${dataset.asOfDate}`)),
    subtitle: scrubUrls(
      String(
        parsed?.subtitle ||
          `NEPSE ${dataset.marketStats.nepseIndex.toFixed(2)} (${dataset.marketStats.nepseChangePercent >= 0 ? '+' : ''}${dataset.marketStats.nepseChangePercent.toFixed(2)}%) · Turnover NPR ${dataset.marketStats.turnoverArba.toFixed(2)} Arba`
      )
    ),
    executiveSummary: scrubUrls(String(parsed?.executiveSummary || '')),
    writtenReportMarkdown: scrubUrls(String(parsed?.writtenReportMarkdown || '')),
    usedGemini: true,
    scenes: normalizedScenes
  };
}

async function synthesizeSceneWav(params: {
  ai: GoogleGenAI;
  scriptText: string;
  anchorMode: BroadcastAnchorMode;
  voiceName: BroadcastVoicePreset;
}): Promise<Buffer> {
  const { ai, scriptText, anchorMode, voiceName } = params;
  const cleanText = scriptText.trim().slice(0, 3200);

  if (anchorMode === 'DUAL_ANCHOR') {
    const lines = cleanText
      .split(/\n+/)
      .map((l) => l.trim())
      .filter(Boolean);

    const dialogueParts: Array<{
      text: string;
      speechMetadata: { speaker: string; style: string };
    }> = [];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const isKiran = /^kiran\s*:/i.test(line);
      const isMaya = /^maya\s*:/i.test(line);
      const speaker = isKiran ? 'Kiran' : isMaya ? 'Maya' : i % 2 === 0 ? 'Maya' : 'Kiran';
      const normalizedLine = isMaya || isKiran ? line : `${speaker}: ${line}`;
      dialogueParts.push({
        text: normalizedLine,
        speechMetadata: {
          speaker,
          style:
            speaker === 'Maya'
              ? 'Clear, authoritative lead financial news anchor'
              : 'Sharp, analytical market desk strategist'
        }
      });
    }

    const hasMaya = dialogueParts.some((p) => p.speechMetadata.speaker === 'Maya');
    const hasKiran = dialogueParts.some((p) => p.speechMetadata.speaker === 'Kiran');
    if (dialogueParts.length === 0) {
      dialogueParts.push({
        text: `Maya: ${cleanText}`,
        speechMetadata: { speaker: 'Maya', style: 'Clear, authoritative lead financial news anchor' }
      });
    }
    if (!hasKiran) {
      dialogueParts.push({
        text: 'Kiran: Let us track the next session flow closely.',
        speechMetadata: { speaker: 'Kiran', style: 'Sharp, analytical market desk strategist' }
      });
    } else if (!hasMaya) {
      dialogueParts.unshift({
        text: 'Maya: Turning to our market desk.',
        speechMetadata: { speaker: 'Maya', style: 'Clear, authoritative lead financial news anchor' }
      });
    }

    const response = await ai.models.generateContent({
      model: 'gemini-3.8-flash-tts',
      contents: [{ role: 'user', parts: dialogueParts }],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          multiSpeakerVoiceConfig: {
            speakerVoiceConfigs: [
              { speaker: 'Maya', voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } } },
              { speaker: 'Kiran', voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Charon' } } }
            ]
          }
        }
      }
    });

    const parts = response.candidates?.[0]?.content?.parts || [];
    const audioPart = parts.find((p: any) => Boolean(p?.inlineData?.data));
    const base64Audio = audioPart?.inlineData?.data;
    if (!base64Audio) {
      throw new Error('TTS model returned no audio content for dual-anchor scene.');
    }
    const rawBuf = Buffer.from(base64Audio, 'base64');
    const extracted = extractWavPcmAndMeta(rawBuf);
    return buildWavFromPcm(extracted.pcm, extracted.sampleRate, extracted.channels, extracted.bitsPerSample);
  }

  const response = await ai.models.generateContent({
    model: 'gemini-3.8-flash-lite-tts',
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: cleanText,
            speechMetadata: { style: 'Clear, authoritative financial television news anchor' }
          }
        ]
      }
    ],
    config: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName }
        }
      }
    }
  });

  const parts = response.candidates?.[0]?.content?.parts || [];
  const audioPart = parts.find((p: any) => Boolean(p?.inlineData?.data));
  const base64Audio = audioPart?.inlineData?.data;
  if (!base64Audio) {
    throw new Error('TTS model returned no audio content for broadcast scene.');
  }
  const rawBuf = Buffer.from(base64Audio, 'base64');
  const extracted = extractWavPcmAndMeta(rawBuf);
  return buildWavFromPcm(extracted.pcm, extracted.sampleRate, extracted.channels, extracted.bitsPerSample);
}

async function synthesizeEditionAudioFiles(
  edition: NewsBroadcastEdition,
  allowAmbientFallback: boolean
): Promise<NewsBroadcastEdition> {
  ensureDirs();
  const ai = createAiClient();

  if (!ai) {
    if (!allowAmbientFallback) {
      throw new Error('GEMINI_API_KEY is not configured on the server.');
    }
    return buildAmbientFallbackAudio(edition);
  }

  const updatedScenes: BroadcastScene[] = [];
  const pcmSegments: Buffer[] = [];
  let sampleRate = 24000;
  let channels = 1;
  let bitsPerSample = 16;
  let cursorSec = 0;

  for (let i = 0; i < edition.scenes.length; i++) {
    const scene = edition.scenes[i];
    const wavBuffer = await synthesizeSceneWav({
      ai,
      scriptText: scene.narrationScript,
      anchorMode: edition.anchorMode,
      voiceName: edition.voiceName
    });

    const fileName = `${edition.id}_scene_${i + 1}.wav`;
    const filePath = path.join(ARTIFACTS_DIR, fileName);
    fs.writeFileSync(filePath, wavBuffer);

    const meta = extractWavPcmAndMeta(wavBuffer);
    sampleRate = meta.sampleRate;
    channels = meta.channels;
    bitsPerSample = meta.bitsPerSample;

    const pauseGapSec = i < edition.scenes.length - 1 ? 0.55 : 0;
    pcmSegments.push(meta.pcm);
    if (pauseGapSec > 0) {
      pcmSegments.push(createSilencePcm(pauseGapSec, sampleRate, channels, bitsPerSample));
    }

    const totalSceneSec = Number((meta.durationSec + pauseGapSec).toFixed(2));
    const startSec = Number(cursorSec.toFixed(2));
    cursorSec += totalSceneSec;

    updatedScenes.push({
      ...scene,
      audioUrl: `/artifacts/broadcasts/${fileName}`,
      audioDurationSec: totalSceneSec,
      estimatedDurationSec: Math.max(4, Math.round(totalSceneSec)),
      startSec,
      endSec: Number(cursorSec.toFixed(2))
    });
  }

  const combinedPcm = Buffer.concat(pcmSegments);
  const masterWav = buildWavFromPcm(combinedPcm, sampleRate, channels, bitsPerSample);
  const masterFileName = `${edition.id}_master.wav`;
  fs.writeFileSync(path.join(ARTIFACTS_DIR, masterFileName), masterWav);

  return {
    ...edition,
    scenes: updatedScenes,
    masterAudioUrl: `/artifacts/broadcasts/${masterFileName}`,
    totalDurationSec: Number(cursorSec.toFixed(2)),
    hasAudio: true,
    audioStatus: 'READY',
    audioError: undefined,
    productionMode: 'GEMINI_AI_NARRATED'
  };
}

function buildAmbientFallbackAudio(edition: NewsBroadcastEdition): NewsBroadcastEdition {
  ensureDirs();
  const sampleRate = 24000;
  const pcmSegments: Buffer[] = [];
  const updatedScenes: BroadcastScene[] = [];
  let cursorSec = 0;

  for (let i = 0; i < edition.scenes.length; i++) {
    const scene = edition.scenes[i];
    const durSec = Math.max(16, Math.min(26, scene.estimatedDurationSec || 18));
    pcmSegments.push(createBroadcastTransitionBedPcm(durSec, sampleRate));
    const startSec = Number(cursorSec.toFixed(2));
    cursorSec += durSec;
    updatedScenes.push({
      ...scene,
      audioDurationSec: durSec,
      estimatedDurationSec: durSec,
      startSec,
      endSec: Number(cursorSec.toFixed(2))
    });
  }

  const masterWav = buildWavFromPcm(Buffer.concat(pcmSegments), sampleRate, 1, 16);
  const masterFileName = `${edition.id}_master.wav`;
  fs.writeFileSync(path.join(ARTIFACTS_DIR, masterFileName), masterWav);

  return {
    ...edition,
    scenes: updatedScenes,
    masterAudioUrl: `/artifacts/broadcasts/${masterFileName}`,
    totalDurationSec: Number(cursorSec.toFixed(2)),
    hasAudio: false,
    audioStatus: 'PENDING',
    audioError: 'Visual broadcast ready; spoken voiceover automatically activates when Gemini API key is configured.',
    productionMode: 'DATA_DRIVEN_VISUAL'
  };
}

function formatVttTimestamp(sec: number): string {
  const safe = Math.max(0, sec);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

function writeSubtitlesVtt(edition: NewsBroadcastEdition): string {
  ensureDirs();
  const vttFileName = `${edition.id}_subtitles.vtt`;
  const vttPath = path.join(ARTIFACTS_DIR, vttFileName);
  const lines: string[] = ['WEBVTT', ''];

  let cursor = 0;
  for (const scene of edition.scenes) {
    const dur = Math.max(4, scene.audioDurationSec || scene.estimatedDurationSec || 18);
    const start = scene.startSec ?? cursor;
    const end = scene.endSec ?? start + dur;
    cursor = end;

    const sentences = scene.narrationScript
      .replace(/\n+/g, ' ')
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (sentences.length === 0) continue;
    const sliceDur = (end - start) / sentences.length;
    sentences.forEach((sentence, idx) => {
      const cueStart = start + idx * sliceDur;
      const cueEnd = idx === sentences.length - 1 ? end - 0.1 : start + (idx + 1) * sliceDur;
      lines.push(`${formatVttTimestamp(cueStart)} --> ${formatVttTimestamp(Math.max(cueStart + 0.5, cueEnd))}`);
      lines.push(sentence);
      lines.push('');
    });
  }

  fs.writeFileSync(vttPath, lines.join('\n'), 'utf-8');
  return `/artifacts/broadcasts/${vttFileName}`;
}

async function renderThumbnailJpg(edition: NewsBroadcastEdition): Promise<string> {
  ensureDirs();
  const thumbFileName = `${edition.id}_thumb.jpg`;
  const thumbPath = path.join(ARTIFACTS_DIR, thumbFileName);

  const idxUp = edition.marketStats.nepseChangePercent >= 0;
  const accentHex = idxUp ? '#10b981' : '#f43f5e';
  const sign = idxUp ? '+' : '';
  const idxText = `${edition.marketStats.nepseIndex.toFixed(2)} (${sign}${edition.marketStats.nepseChangePercent.toFixed(2)}%)`;
  const titleLines = wrapTextToLines(edition.title, 36, 2);

  const args: string[] = [
    '-size', '1280x720', 'xc:#070a10',
    // Studio framing & top accent stripe
    '-fill', '#0d131f', '-stroke', '#1e293b', '-strokewidth', '2',
    '-draw', 'roundrectangle 36,36 1244,684 18,18',
    '-stroke', 'none', '-fill', accentHex,
    '-draw', 'rectangle 36,36 1244,44',
    // Brand Header
    '-fill', '#0ea5e9', '-draw', 'roundrectangle 80,82 142,144 10,10',
    '-fill', '#040810', '-font', FONT_MONO_BOLD, '-pointsize', '28',
    '-draw', "text 93,123 'NS'",
    '-fill', '#f8fafc', '-font', FONT_SANS_BOLD, '-pointsize', '30',
    '-draw', "text 162,115 'NEPSE NEWSROOM'",
    '-fill', '#94a3b8', '-font', FONT_MONO_REG, '-pointsize', '20',
    '-draw', `text 162,144 '${sanitizeImageText(`DAILY MARKET BRIEF | ${edition.asOfDate}`)}'`,
    // Big Index Delta Callout Pill
    '-fill', '#09101a', '-stroke', accentHex, '-strokewidth', '2',
    '-draw', 'roundrectangle 820,76 1200,152 12,12',
    '-stroke', 'none', '-fill', accentHex, '-font', FONT_MONO_BOLD, '-pointsize', '32',
    '-draw', `text 844,126 '${sanitizeImageText(idxText)}'`,
    // Main Headline
    '-fill', '#ffffff', '-font', FONT_SANS_BOLD, '-pointsize', '52',
    '-draw', `text 80,260 '${titleLines[0] || 'NEPSE Daily Market Wrap'}'`
  ];

  if (titleLines[1]) {
    args.push('-fill', '#e2e8f0', '-font', FONT_SANS_BOLD, '-pointsize', '46', '-draw', `text 80,326 '${titleLines[1]}'`);
  }

  // Bottom 3 Stat Tiles inside Thumbnail
  const tiles = [
    { label: 'TURNOVER', val: `NPR ${edition.marketStats.turnoverArba.toFixed(2)} Arba`, color: '#38bdf8' },
    { label: 'TOP GAINER', val: `${edition.marketStats.topGainerSymbol} +${edition.marketStats.topGainerPct.toFixed(2)}%`, color: '#34d399' },
    { label: 'BREADTH', val: `${edition.marketStats.advances} UP / ${edition.marketStats.declines} DN`, color: '#f8fafc' }
  ];

  tiles.forEach((t, idx) => {
    const x1 = 80 + idx * 380;
    const x2 = x1 + 356;
    args.push(
      '-fill', '#090d16', '-stroke', '#1e293b', '-strokewidth', '1.5',
      '-draw', `roundrectangle ${x1},430 ${x2},610 14,14`,
      '-stroke', 'none',
      '-fill', '#94a3b8', '-font', FONT_MONO_REG, '-pointsize', '20',
      '-draw', `text ${x1 + 26},${482} '${sanitizeImageText(t.label)}'`,
      '-fill', t.color, '-font', FONT_MONO_BOLD, '-pointsize', '30',
      '-draw', `text ${x1 + 26},${552} '${sanitizeImageText(t.val)}'`
    );
  });

  args.push('-quality', '90', thumbPath);
  await execFileAsync('convert', args, { timeout: 15000 });
  return `/artifacts/broadcasts/${thumbFileName}`;
}

async function renderSceneSlidePng(
  edition: NewsBroadcastEdition,
  scene: BroadcastScene,
  sceneIndex: number,
  totalScenes: number,
  outputPath: string
): Promise<void> {
  const idxUp = edition.marketStats.nepseChangePercent >= 0;
  const idxSign = idxUp ? '+' : '';
  const idxBadgeColor = idxUp ? '#10b981' : '#f43f5e';

  const args: string[] = [
    '-size', '1280x720', 'xc:#070a10',
    // Top Masthead (y: 0..68)
    '-fill', '#0d121d', '-draw', 'rectangle 0,0 1280,68',
    '-fill', '#1e293b', '-draw', 'rectangle 0,68 1280,70',
    // Brand Badge
    '-fill', '#0284c7', '-draw', 'roundrectangle 44,15 84,53 8,8',
    '-fill', '#ffffff', '-font', FONT_MONO_BOLD, '-pointsize', '18',
    '-draw', "text 53,41 'NS'",
    '-fill', '#f8fafc', '-font', FONT_SANS_BOLD, '-pointsize', '19',
    '-draw', "text 98,35 'NEPSE NEWSROOM'",
    '-fill', '#94a3b8', '-font', FONT_MONO_REG, '-pointsize', '13',
    '-draw', `text 98,54 '${sanitizeImageText(`DAILY MARKET BRIEF | ${edition.asOfDate}`)}'`,
    // Right Header Index Pill + Segment Counter
    '-fill', '#111827', '-stroke', idxBadgeColor, '-strokewidth', '1.5',
    '-draw', 'roundrectangle 940,16 1236,52 7,7',
    '-stroke', 'none', '-fill', idxBadgeColor, '-font', FONT_MONO_BOLD, '-pointsize', '15',
    '-draw', `text 956,40 '${sanitizeImageText(`NEPSE ${edition.marketStats.nepseIndex.toFixed(2)} (${idxSign}${edition.marketStats.nepseChangePercent.toFixed(2)}%)`)}'`,
    '-fill', '#cbd5e1', '-font', FONT_MONO_REG, '-pointsize', '14',
    '-draw', `text 792,40 '${sanitizeImageText(`PART ${sceneIndex + 1} OF ${totalScenes}`)}'`
  ];

  // Segment Progress Bar Strip (y: 78..83)
  const barGap = 8;
  const totalBarW = 1280 - 88 - barGap * (totalScenes - 1);
  const segW = Math.floor(totalBarW / totalScenes);
  for (let i = 0; i < totalScenes; i++) {
    const sx = 44 + i * (segW + barGap);
    const barColor = i < sceneIndex ? '#0ea5e9' : i === sceneIndex ? '#38bdf8' : '#1e293b';
    args.push('-fill', barColor, '-draw', `roundrectangle ${sx},78 ${sx + segW},83 2,2`);
  }

  // Left Editorial Column (x: 48..645)
  args.push(
    '-fill', '#38bdf8', '-font', FONT_MONO_BOLD, '-pointsize', '15',
    '-draw', `text 48,124 '${sanitizeImageText(scene.kicker.toUpperCase())}'`
  );

  const headlineLines = wrapTextToLines(scene.headline, 31, 3);
  let hy = 172;
  for (const hLine of headlineLines) {
    args.push('-fill', '#ffffff', '-font', FONT_SANS_BOLD, '-pointsize', '32', '-draw', `text 48,${hy} '${hLine}'`);
    hy += 42;
  }

  // Featured Symbols Row
  if (scene.featuredSymbols.length > 0) {
    let sx = 48;
    const sy = hy + 6;
    for (const sym of scene.featuredSymbols.slice(0, 5)) {
      const cleanSym = sanitizeImageText(sym).slice(0, 10);
      const pillW = Math.max(66, cleanSym.length * 12 + 24);
      args.push(
        '-fill', '#0f172a', '-stroke', '#38bdf8', '-strokewidth', '1',
        '-draw', `roundrectangle ${sx},${sy} ${sx + pillW},${sy + 30} 6,6`,
        '-stroke', 'none', '-fill', '#7dd3fc', '-font', FONT_MONO_BOLD, '-pointsize', '14',
        '-draw', `text ${sx + 12},${sy + 21} '${cleanSym}'`
      );
      sx += pillW + 10;
    }
    hy += 54;
  } else {
    hy += 18;
  }

  // Divider
  args.push('-fill', '#1e293b', '-draw', `rectangle 48,${hy} 645,${hy + 1}`);

  // On-Screen Bullet Points
  let by = hy + 34;
  const bullets = scene.onScreenBullets.slice(0, 3);
  for (const bullet of bullets) {
    const bLines = wrapTextToLines(bullet, 46, 2);
    if (bLines.length === 0) continue;
    args.push('-fill', '#38bdf8', '-draw', `rectangle 48,${by - 12} 56,${by - 4}`);
    for (const bLine of bLines) {
      args.push('-fill', '#e2e8f0', '-font', FONT_SANS_REG, '-pointsize', '19', '-draw', `text 70,${by} '${bLine}'`);
      by += 28;
    }
    by += 18;
  }

  // Right Data Telemetry Card (x: 688..1236, y: 106..630)
  args.push(
    '-fill', '#0f1420', '-stroke', '#1f2937', '-strokewidth', '1.5',
    '-draw', 'roundrectangle 688,106 1236,630 12,12',
    '-stroke', 'none'
  );

  // Metric Tiles inside Right Card
  const metrics = scene.metrics.slice(0, 4);
  const cols = metrics.length === 3 ? 3 : 2;
  const cardGap = 12;
  const panelInnerW = 512;
  const cardW = Math.floor((panelInnerW - cardGap * (cols - 1)) / cols);
  const cardH = cols === 3 ? 90 : 86;

  metrics.forEach((m, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const mx = 706 + col * (cardW + cardGap);
    const my = 126 + row * (cardH + cardGap);
    const valColor = m.tone === 'up' ? '#34d399' : m.tone === 'down' ? '#fb7185' : '#f8fafc';

    args.push(
      '-fill', '#070b14', '-stroke', '#1e293b', '-strokewidth', '1',
      '-draw', `roundrectangle ${mx},${my} ${mx + cardW},${my + cardH} 8,8`,
      '-stroke', 'none',
      '-fill', '#94a3b8', '-font', FONT_MONO_REG, '-pointsize', '12',
      '-draw', `text ${mx + 14},${my + 24} '${sanitizeImageText(m.label.toUpperCase()).slice(0, 20)}'`,
      '-fill', valColor, '-font', FONT_MONO_BOLD, '-pointsize', cols === 3 ? '16' : '18',
      '-draw', `text ${mx + 14},${my + 52} '${sanitizeImageText(m.value).slice(0, cols === 3 ? 15 : 21)}'`
    );

    if (m.deltaText) {
      args.push(
        '-fill', valColor, '-font', FONT_MONO_REG, '-pointsize', '13',
        '-draw', `text ${mx + 14},${my + 74} '${sanitizeImageText(m.deltaText).slice(0, 20)}'`
      );
    }
  });

  // Lower Chart Section inside Right Card
  const metricsRows = Math.max(1, Math.ceil(metrics.length / cols));
  const chartStartY = 126 + metricsRows * (cardH + cardGap) + 18;
  args.push(
    '-fill', '#1e293b', '-draw', `rectangle 706,${chartStartY} 1218,${chartStartY + 1}`,
    '-fill', '#cbd5e1', '-font', FONT_MONO_BOLD, '-pointsize', '14',
    '-draw', `text 706,${chartStartY + 28} '${sanitizeImageText((scene.chartTitle || 'MARKET TELEMETRY').toUpperCase())}'`
  );

  const bars = (scene.chartBars || []).slice(0, 5);
  const maxAbs = Math.max(1, ...bars.map((b) => Math.abs(b.value)));
  let barY = chartStartY + 58;
  const barAreaW = 228;

  bars.forEach((bar) => {
    const barColor = bar.tone === 'up' ? '#10b981' : bar.tone === 'down' ? '#f43f5e' : '#38bdf8';
    const ratio = Math.max(0.08, Math.abs(bar.value) / maxAbs);
    const fillW = Math.max(14, Math.round(ratio * barAreaW));

    args.push(
      '-fill', '#e2e8f0', '-font', FONT_MONO_BOLD, '-pointsize', '13',
      '-draw', `text 706,${barY + 14} '${sanitizeImageText(bar.label).slice(0, 12)}'`,
      '-fill', '#172033', '-draw', `roundrectangle 828,${barY} ${828 + barAreaW},${barY + 20} 4,4`,
      '-fill', barColor, '-draw', `roundrectangle 828,${barY} ${828 + fillW},${barY + 20} 4,4`,
      '-fill', barColor, '-font', FONT_MONO_REG, '-pointsize', '12',
      '-draw', `text 1068,${barY + 14} '${sanitizeImageText(bar.formattedValue).slice(0, 18)}'`
    );
    barY += 42;
  });

  // Bottom Live Ticker Strip (y: 656..720)
  args.push(
    '-fill', '#0b0f18', '-draw', 'rectangle 0,656 1280,720',
    '-fill', '#0284c7', '-draw', 'rectangle 0,656 196,720',
    '-fill', '#ffffff', '-font', FONT_MONO_BOLD, '-pointsize', '14',
    '-draw', "text 22,693 'NEPSE TAPE'"
  );

  const tapeSlice = edition.tickerTape.slice(0, 6);
  let tx = 218;
  for (const t of tapeSlice) {
    if (tx > 1160) break;
    const tSign = t.changePercent >= 0 ? '+' : '';
    const tCol = t.changePercent >= 0 ? '#34d399' : '#fb7185';
    const txt = sanitizeImageText(`${t.symbol} ${t.ltp.toFixed(1)} (${tSign}${t.changePercent.toFixed(1)}%)`);
    args.push(
      '-fill', tCol, '-font', FONT_MONO_REG, '-pointsize', '13',
      '-draw', `text ${tx},693 '${txt}'`
    );
    tx += Math.max(150, txt.length * 9 + 24);
  }

  args.push(outputPath);
  await execFileAsync('convert', args, { timeout: 20000 });
}

async function renderBroadcastVideoAssets(edition: NewsBroadcastEdition): Promise<NewsBroadcastEdition> {
  ensureDirs();

  const slidePaths: string[] = [];
  const durations: number[] = [];

  try {
    for (let i = 0; i < edition.scenes.length; i++) {
      const scene = edition.scenes[i];
      const slidePath = path.join(ARTIFACTS_DIR, `${edition.id}_slide_${i + 1}.png`);
      await renderSceneSlidePng(edition, scene, i, edition.scenes.length, slidePath);
      slidePaths.push(slidePath);
      durations.push(Math.max(4, Number((scene.audioDurationSec || scene.estimatedDurationSec || 16).toFixed(2))));
    }

    const thumbnailUrl = await renderThumbnailJpg(edition);
    const subtitlesUrl = writeSubtitlesVtt(edition);

    const mp4FileName = `${edition.id}.mp4`;
    const mp4Path = path.join(ARTIFACTS_DIR, mp4FileName);
    const masterWavPath = edition.masterAudioUrl
      ? path.join(process.cwd(), 'workspace', edition.masterAudioUrl.replace(/^\/artifacts\//, 'artifacts/'))
      : null;

    const ffmpegArgs: string[] = ['-y'];
    for (let i = 0; i < slidePaths.length; i++) {
      ffmpegArgs.push('-loop', '1', '-t', String(durations[i]), '-i', slidePaths[i]);
    }

    const hasMasterWav = Boolean(masterWavPath && fs.existsSync(masterWavPath));
    if (hasMasterWav && masterWavPath) {
      ffmpegArgs.push('-i', masterWavPath);
    } else {
      ffmpegArgs.push('-f', 'lavfi', '-i', 'anullsrc=r=24000:cl=mono');
    }

    // Smooth fade-in on each broadcast chapter + concatenate to H.264 MP4
    const filterChains = slidePaths.map((_, idx) => {
      return `[${idx}:v]scale=1280:720,format=yuv420p,fade=t=in:st=0:d=0.35[v${idx}]`;
    });
    const concatInputs = slidePaths.map((_, idx) => `[v${idx}]`).join('');
    filterChains.push(`${concatInputs}concat=n=${slidePaths.length}:v=1:a=0,format=yuv420p[vout]`);

    ffmpegArgs.push(
      '-filter_complex', filterChains.join(';'),
      '-map', '[vout]',
      '-map', `${slidePaths.length}:a`,
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-tune', 'stillimage',
      '-r', '15',
      '-crf', '22',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-b:a', '128k',
      '-shortest',
      '-movflags', '+faststart',
      mp4Path
    );

    await execFileAsync('ffmpeg', ffmpegArgs, { timeout: 120000 });

    return {
      ...edition,
      videoUrl: `/artifacts/broadcasts/${mp4FileName}`,
      thumbnailUrl,
      subtitlesUrl,
      videoStatus: 'READY',
      videoError: undefined
    };
  } finally {
    // Cleanup temporary PNG frames
    for (const p of slidePaths) {
      try {
        if (fs.existsSync(p)) fs.unlinkSync(p);
      } catch {
        // ignore cleanup error
      }
    }
  }
}

export async function generateDailyBroadcastEdition(
  request: GenerateBroadcastRequest = {}
): Promise<{
  broadcast: NewsBroadcastEdition;
  weeklyStatus: WeeklyRoadmapStatus;
}> {
  const cadence: BroadcastCadence = request.cadence === 'WEEKLY' ? 'DAILY' : 'DAILY';
  const anchorMode: BroadcastAnchorMode =
    request.anchorMode === 'DUAL_ANCHOR' ? 'DUAL_ANCHOR' : 'SINGLE_ANCHOR';
  const voiceName: BroadcastVoicePreset =
    request.voiceName && ALLOWED_VOICES.has(request.voiceName) ? request.voiceName : 'Kore';
  const focusTopic =
    typeof request.focusTopic === 'string' ? request.focusTopic.trim().slice(0, 140) : '';
  const synthesizeAudio = request.synthesizeAudio !== false;

  const dataset = await collectDailyBroadcastDataset();
  let scripted: GeneratedScriptBundle;
  try {
    scripted = await generateBroadcastScriptWithGemini(dataset, anchorMode, focusTopic || undefined);
  } catch (err) {
    console.warn('[BroadcastEngine] Falling back to grounded deterministic editorial script:', (err as any)?.message || err);
    scripted = buildGroundedFallbackScript(dataset);
  }

  const broadcastId = `bcast_${dataset.asOfDate.replace(/[^0-9]/g, '')}_${crypto.randomBytes(3).toString('hex')}`;

  let runningStart = 0;
  const scenes: BroadcastScene[] = scripted.scenes.map((sc, idx) => {
    const visuals = buildDeterministicSceneVisuals(sc.sceneType, dataset);
    const mergedSymbols = Array.from(new Set([...sc.featuredSymbols, ...visuals.featuredSymbols])).slice(0, 5);
    const estSec = estimateSpeechSeconds(sc.narrationScript);
    const startSec = runningStart;
    runningStart += estSec;

    return {
      id: `${broadcastId}_s${idx + 1}`,
      order: idx + 1,
      sceneType: sc.sceneType,
      kicker: sc.kicker,
      headline: sc.headline,
      narrationScript: sc.narrationScript,
      onScreenBullets:
        sc.onScreenBullets.length > 0
          ? sc.onScreenBullets
          : [visuals.metrics.map((m) => `${m.label}: ${m.value}`).join(' | ')],
      metrics: visuals.metrics,
      chartTitle: visuals.chartTitle,
      chartBars: visuals.chartBars,
      featuredSymbols: mergedSymbols,
      estimatedDurationSec: estSec,
      startSec,
      endSec: runningStart
    };
  });

  let edition: NewsBroadcastEdition = {
    id: broadcastId,
    cadence,
    anchorMode,
    voiceName,
    focusTopic: focusTopic || undefined,
    asOfDate: dataset.asOfDate,
    generatedAt: new Date().toISOString(),
    title: scripted.title,
    subtitle: scripted.subtitle,
    executiveSummary: scripted.executiveSummary,
    writtenReportMarkdown: scripted.writtenReportMarkdown,
    totalDurationSec: scenes.reduce((acc, s) => acc + s.estimatedDurationSec, 0),
    videoStatus: 'RENDERING',
    productionMode: scripted.usedGemini ? 'GEMINI_AI_NARRATED' : 'DATA_DRIVEN_VISUAL',
    hasAudio: false,
    audioStatus: 'PENDING',
    marketStats: dataset.marketStats,
    tickerTape: dataset.tickerTape,
    sourcesCited: dataset.sourcesCited,
    scenes
  };

  if (synthesizeAudio) {
    try {
      edition = await synthesizeEditionAudioFiles(edition, true);
    } catch (audioErr: any) {
      console.warn('[BroadcastEngine] Voiceover synthesis skipped, using visual broadcast bed:', audioErr?.message || audioErr);
      edition = buildAmbientFallbackAudio(edition);
    }
  } else {
    edition = buildAmbientFallbackAudio(edition);
  }

  try {
    edition = await renderBroadcastVideoAssets(edition);
  } catch (videoErr: any) {
    console.error('[BroadcastEngine] FFmpeg video render error:', videoErr?.message || videoErr);
    edition = {
      ...edition,
      videoStatus: 'ERROR',
      videoError: videoErr?.message || 'Unable to render MP4 video'
    };
  }

  const archive = readArchive();
  archive.broadcasts.unshift(edition);
  writeArchive(archive);

  return {
    broadcast: edition,
    weeklyStatus: dataset.weeklyStatus
  };
}

function editionHasValidVideoFile(edition: NewsBroadcastEdition | undefined): boolean {
  if (!edition?.videoUrl || edition.videoStatus !== 'READY') return false;
  const rel = edition.videoUrl.replace(/^\/artifacts\//, 'artifacts/');
  return fs.existsSync(path.join(process.cwd(), 'workspace', rel));
}

export async function ensureDailyBroadcastUpToDate(force = false): Promise<NewsBroadcastEdition | null> {
  if (activeProductionPromise) {
    return activeProductionPromise;
  }

  const run = async (): Promise<NewsBroadcastEdition | null> => {
    try {
      const snapshot = await MarketSnapshotEngine.getCurrentSnapshot();
      const currentDate = snapshot.date;
      const archive = readArchive();
      const existingToday = archive.broadcasts.find((b) => b.asOfDate === currentDate);
      const hasGeminiKey = Boolean((process.env.GEMINI_API_KEY || '').trim());

      const needsUpgradeToVoiceover =
        Boolean(existingToday) &&
        hasGeminiKey &&
        existingToday?.productionMode !== 'GEMINI_AI_NARRATED';

      if (
        !force &&
        existingToday &&
        editionHasValidVideoFile(existingToday) &&
        !needsUpgradeToVoiceover
      ) {
        return existingToday;
      }

      const result = await generateDailyBroadcastEdition({
        cadence: 'DAILY',
        anchorMode: 'SINGLE_ANCHOR',
        voiceName: 'Kore',
        synthesizeAudio: true
      });
      console.log(
        `[BroadcastScheduler] Auto-produced daily MP4 broadcast ${result.broadcast.id} (${result.broadcast.asOfDate}, mode=${result.broadcast.productionMode})`
      );
      return result.broadcast;
    } catch (err: any) {
      console.error('[BroadcastScheduler] Automated broadcast production failed:', err?.message || err);
      return null;
    } finally {
      activeProductionPromise = null;
    }
  };

  activeProductionPromise = run();
  return activeProductionPromise;
}

export async function getBroadcastArchiveState(): Promise<{
  broadcasts: NewsBroadcastEdition[];
  weeklyStatus: WeeklyRoadmapStatus;
  producingNow: boolean;
  latestSessionDate: string | null;
}> {
  const archive = readArchive();
  const [weeklyStatus, snapshot] = await Promise.all([
    computeWeeklyStatus(),
    MarketSnapshotEngine.getCurrentSnapshot().catch(() => null)
  ]);

  const latestDate = snapshot?.date || weeklyStatus.latestDate || null;
  const hasValidLatest =
    archive.broadcasts.length > 0 &&
    archive.broadcasts.some(
      (b) => (!latestDate || b.asOfDate === latestDate) && editionHasValidVideoFile(b)
    );

  // Trigger non-blocking background auto-production if today's video isn't rendered yet
  if (!hasValidLatest && !activeProductionPromise) {
    void ensureDailyBroadcastUpToDate(false);
  }

  // Filter out stale entries whose MP4 files no longer exist on disk unless nothing else exists
  const readyBroadcasts = archive.broadcasts.filter((b) => editionHasValidVideoFile(b));

  return {
    broadcasts: readyBroadcasts.length > 0 ? readyBroadcasts : archive.broadcasts,
    weeklyStatus,
    producingNow: Boolean(activeProductionPromise),
    latestSessionDate: latestDate
  };
}

export async function synthesizeAudioForExistingBroadcast(
  broadcastId: string
): Promise<NewsBroadcastEdition> {
  const archive = readArchive();
  const idx = archive.broadcasts.findIndex((b) => b.id === broadcastId);
  if (idx < 0) {
    throw new Error('Broadcast edition not found.');
  }
  const withAudio = await synthesizeEditionAudioFiles(archive.broadcasts[idx], false);
  const withVideo = await renderBroadcastVideoAssets(withAudio);
  archive.broadcasts[idx] = withVideo;
  writeArchive(archive);
  return withVideo;
}

export function deleteBroadcastEdition(broadcastId: string): boolean {
  const archive = readArchive();
  const exists = archive.broadcasts.some((b) => b.id === broadcastId);
  if (!exists) return false;

  archive.broadcasts = archive.broadcasts.filter((b) => b.id !== broadcastId);
  writeArchive(archive);

  try {
    if (fs.existsSync(ARTIFACTS_DIR)) {
      const files = fs.readdirSync(ARTIFACTS_DIR);
      for (const file of files) {
        if (file.startsWith(`${broadcastId}`)) {
          fs.unlinkSync(path.join(ARTIFACTS_DIR, file));
        }
      }
    }
  } catch {
    // ignore cleanup error
  }

  return true;
}

export function startNewsBroadcastScheduler(): void {
  if (broadcastBootTimer || broadcastSchedulerTimer) return;
  broadcastBootTimer = setTimeout(() => {
    broadcastBootTimer = null;
    void ensureDailyBroadcastUpToDate(false);
  }, 5000);

  broadcastSchedulerTimer = setInterval(() => {
    void ensureDailyBroadcastUpToDate(false);
  }, 30 * 60 * 1000);
}

export function stopNewsBroadcastScheduler(): void {
  if (broadcastBootTimer) {
    clearTimeout(broadcastBootTimer);
    broadcastBootTimer = null;
  }
  if (broadcastSchedulerTimer) {
    clearInterval(broadcastSchedulerTimer);
    broadcastSchedulerTimer = null;
  }
}
