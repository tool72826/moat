export type BroadcastCadence = 'DAILY' | 'WEEKLY';

export type BroadcastAnchorMode = 'SINGLE_ANCHOR' | 'DUAL_ANCHOR';

export type BroadcastVoicePreset = 'Kore' | 'Charon' | 'Fenrir' | 'Puck' | 'Zephyr';

export type BroadcastSceneType =
  | 'INDEX_PULSE'
  | 'TOP_MOVERS'
  | 'BROKER_FLOW'
  | 'NEWS_MACRO'
  | 'OUTLOOK';

export interface BroadcastSceneMetric {
  label: string;
  value: string;
  deltaText?: string;
  tone: 'up' | 'down' | 'neutral';
}

export interface BroadcastSceneChartBar {
  label: string;
  value: number;
  formattedValue: string;
  tone: 'up' | 'down' | 'neutral';
}

export interface BroadcastScene {
  id: string;
  order: number;
  sceneType: BroadcastSceneType;
  kicker: string;
  headline: string;
  narrationScript: string;
  onScreenBullets: string[];
  metrics: BroadcastSceneMetric[];
  chartTitle?: string;
  chartBars?: BroadcastSceneChartBar[];
  featuredSymbols: string[];
  estimatedDurationSec: number;
  audioUrl?: string;
  audioDurationSec?: number;
  startSec?: number;
  endSec?: number;
}

export interface BroadcastMarketStats {
  nepseIndex: number;
  nepseChangePercent: number;
  sensitiveIndex: number;
  turnoverArba: number;
  advances: number;
  declines: number;
  unchanged: number;
  topGainerSymbol: string;
  topGainerPct: number;
  topTurnoverSymbol: string;
  topTurnoverCr: number;
}

export interface BroadcastTickerTapeItem {
  symbol: string;
  ltp: number;
  changePercent: number;
}

export interface NewsBroadcastEdition {
  id: string;
  cadence: BroadcastCadence;
  anchorMode: BroadcastAnchorMode;
  voiceName: BroadcastVoicePreset;
  focusTopic?: string;
  asOfDate: string;
  generatedAt: string;
  title: string;
  subtitle: string;
  executiveSummary: string;
  writtenReportMarkdown: string;
  totalDurationSec: number;
  videoUrl?: string;
  thumbnailUrl?: string;
  subtitlesUrl?: string;
  videoStatus?: 'READY' | 'RENDERING' | 'ERROR';
  videoError?: string;
  productionMode?: 'GEMINI_AI_NARRATED' | 'DATA_DRIVEN_VISUAL';
  masterAudioUrl?: string;
  hasAudio: boolean;
  audioStatus: 'READY' | 'PENDING' | 'ERROR';
  audioError?: string;
  marketStats: BroadcastMarketStats;
  tickerTape: BroadcastTickerTapeItem[];
  sourcesCited: string[];
  scenes: BroadcastScene[];
}

export interface WeeklyRoadmapStatus {
  availableSnapshotsCount: number;
  earliestDate: string | null;
  latestDate: string | null;
  targetSessionsPerWeek: number;
  statusLabel: 'COMING_SOON';
  previewNote: string;
}

export interface BroadcastListResponse {
  broadcasts: NewsBroadcastEdition[];
  weeklyStatus: WeeklyRoadmapStatus;
  producingNow: boolean;
  latestSessionDate: string | null;
}

export interface GenerateBroadcastRequest {
  cadence?: BroadcastCadence;
  anchorMode?: BroadcastAnchorMode;
  voiceName?: BroadcastVoicePreset;
  focusTopic?: string;
  synthesizeAudio?: boolean;
  forceRegenerate?: boolean;
}
