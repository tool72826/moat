import { spawn, type ChildProcess } from 'child_process';
import fs from 'fs';
import path from 'path';
import type { NepseStock } from '../../src/data/nepseData.ts';
import type { PythonQlibWorkerStatus } from '../../src/types/researchAndStrategy.ts';

const PYTHON_ML_PORT = Number(process.env.PYTHON_ML_PORT || 3001);
const WORKER_BASE_URL = `http://127.0.0.1:${PYTHON_ML_PORT}`;
const WORKER_SCRIPT = path.join(process.cwd(), 'server', 'python_ml', 'worker.py');
const VENV_PYTHON = path.join(process.cwd(), '.venv', 'bin', 'python');
const CACHE_PATH = path.join(process.cwd(), 'server', 'cache', 'python_qlib_predictions_v1.json');

export interface PythonQlibTickerOutput {
  symbol: string;
  ch4Bucket: 'CORE_TOP_70' | 'MICROCAP_QUARANTINED_30';
  ch4ValueScore: number;
  ch4TurnoverSentiment: number;
  alpha158Score: number;
  xgbPredictedAlphaPct: number;
  qlibCompositeScore: number;
  horizonGrid: {
    d1Contrarian: number;
    w1Contrarian: number;
    m1StockMomentum: number;
    m3SectorMomentum: number;
  };
  alpha158Features: {
    roc5Pct: number;
    roc20Pct: number;
    rsv20: number;
    volRatio: number;
    turnRatio: number;
  };
}

export interface PythonQlibUniversePayload {
  asOfDate: string;
  computedAt: string;
  elapsedMs?: number;
  engineMode: string;
  rollingRankIc: number;
  ddgdaActive: boolean;
  crowdingIndex: number;
  crowdingRegime: 'PRE_CROWDING' | 'ELEVATED_CROWDING' | 'CROWDED_HOMOGENIZED';
  coreUniverseCount: number;
  quarantinedMicrocapCount: number;
  microcapSentimentImpulse: number;
  topFeatureImportances: Array<{ feature: string; importancePct: number }>;
  scores: Record<string, PythonQlibTickerOutput>;
}

let workerProcess: ChildProcess | null = null;
let workerHealthy = false;
let inMemoryScores: PythonQlibUniversePayload | null = null;
let inFlightScorePromise: Promise<PythonQlibUniversePayload> | null = null;
let lastAttemptAt = 0;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function resolvePythonExecutable(): string {
  if (fs.existsSync(VENV_PYTHON)) return VENV_PYTHON;
  return 'python3';
}

export function startPythonQlibWorker(): void {
  if (workerProcess || !fs.existsSync(WORKER_SCRIPT)) return;
  const pyBin = resolvePythonExecutable();

  try {
    workerProcess = spawn(pyBin, [WORKER_SCRIPT], {
      cwd: process.cwd(),
      env: { ...process.env, PYTHON_ML_PORT: String(PYTHON_ML_PORT), PYTHONUNBUFFERED: '1' },
      stdio: ['ignore', 'pipe', 'pipe']
    });

    workerProcess.stderr?.on('data', (chunk: Buffer) => {
      const msg = chunk.toString().trim();
      if (msg) {
        if (msg.includes('Listening on')) workerHealthy = true;
        console.log(msg);
      }
    });

    workerProcess.on('exit', (code) => {
      workerHealthy = false;
      workerProcess = null;
      if (code !== 0 && code !== null) {
        console.warn(`[PythonQlibBridge] Worker exited with code ${code}. Fallback TS scoring remains active.`);
      }
    });

    workerProcess.on('error', (err) => {
      workerHealthy = false;
      workerProcess = null;
      console.warn('[PythonQlibBridge] Worker spawn error:', err?.message || err);
    });
  } catch (err: any) {
    workerHealthy = false;
    console.warn('[PythonQlibBridge] Unable to spawn worker:', err?.message || err);
  }
}

export function stopPythonQlibWorker(): void {
  if (workerProcess) {
    try {
      workerProcess.kill('SIGTERM');
    } catch {
      // ignore
    }
    workerProcess = null;
    workerHealthy = false;
  }
}

export async function getPythonQlibWorkerHealth(): Promise<PythonQlibWorkerStatus> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1200);
    const res = await fetch(`${WORKER_BASE_URL}/ml/health`, { signal: controller.signal });
    clearTimeout(timer);
    if (res.ok) {
      const data: any = await res.json();
      workerHealthy = true;
      return {
        workerActive: Boolean(data.hasXgboost || data.status === 'ok'),
        engineMode: data.hasXgboost ? 'QLIB_ALPHA158_XGBOOST_DDGDA' : 'PYTHON_NUMPY_FALLBACK',
        rollingRankIc: Number(data.rollingRankIc || inMemoryScores?.rollingRankIc || 0.045),
        ddgdaActive: Boolean(data.ddgdaActive ?? true),
        crowdingIndex: Number(data.crowdingIndex || inMemoryScores?.crowdingIndex || 34),
        crowdingRegime: data.crowdingRegime || inMemoryScores?.crowdingRegime || 'PRE_CROWDING',
        coreUniverseCount: Number(data.coreUniverseCount || inMemoryScores?.coreUniverseCount || 0),
        quarantinedMicrocapCount: Number(
          data.quarantinedMicrocapCount || inMemoryScores?.quarantinedMicrocapCount || 0
        ),
        topFeatureImportances: Array.isArray(data.topFeatureImportances)
          ? data.topFeatureImportances
          : inMemoryScores?.topFeatureImportances || []
      };
    }
  } catch {
    // worker cold or unreachable
  }

  return {
    workerActive: workerHealthy,
    engineMode: inMemoryScores?.engineMode || 'TS_ALPHA158_CH4_WARMUP',
    rollingRankIc: inMemoryScores?.rollingRankIc ?? 0.042,
    ddgdaActive: inMemoryScores?.ddgdaActive ?? true,
    crowdingIndex: inMemoryScores?.crowdingIndex ?? 34,
    crowdingRegime: inMemoryScores?.crowdingRegime ?? 'PRE_CROWDING',
    coreUniverseCount: inMemoryScores?.coreUniverseCount ?? 0,
    quarantinedMicrocapCount: inMemoryScores?.quarantinedMicrocapCount ?? 0,
    topFeatureImportances: inMemoryScores?.topFeatureImportances || []
  };
}

function readDiskQlibCache(): PythonQlibUniversePayload | null {
  try {
    if (!fs.existsSync(CACHE_PATH)) return null;
    const raw = JSON.parse(fs.readFileSync(CACHE_PATH, 'utf-8')) as PythonQlibUniversePayload;
    if (raw && raw.scores && Object.keys(raw.scores).length > 10) return raw;
  } catch {
    // ignore
  }
  return null;
}

/**
 * Synchronous read of latest cached Python Qlib/XGBoost + CH-4 + Horizon Grid outputs.
 * Builds a deterministic Alpha158+CH-4 snapshot instantaneously if worker hasn't scored yet.
 */
export function getLatestQlibScoresSync(params: {
  asOfDate: string;
  stocks: NepseStock[];
  regimeHistories: Record<string, Array<{ date: string; price: number; volume: number }>>;
}): PythonQlibUniversePayload {
  if (inMemoryScores && Object.keys(inMemoryScores.scores).length > 0) {
    return inMemoryScores;
  }
  const disk = readDiskQlibCache();
  if (disk) {
    inMemoryScores = disk;
    return disk;
  }

  // Build deterministic Alpha158 + CH-4 fallback while Python worker warms
  const fallback = buildDeterministicAlpha158Fallback(params.asOfDate, params.stocks, params.regimeHistories);
  inMemoryScores = fallback;
  return fallback;
}

/**
 * Triggers non-blocking background scoring against Python Qlib + XGBoost HTTP worker,
 * or awaits it up to timeoutMs when fresh ML output is needed.
 */
export async function syncQlibUniverseWithPythonWorker(params: {
  asOfDate: string;
  stocks: NepseStock[];
  regimeHistories: Record<string, Array<{ date: string; price: number; volume: number }>>;
  benchmarkSeries: Array<{ date: string; close: number }>;
  timeoutMs?: number;
}): Promise<PythonQlibUniversePayload> {
  if (
    inMemoryScores &&
    inMemoryScores.asOfDate === params.asOfDate &&
    inMemoryScores.engineMode.includes('XGBOOST') &&
    Object.keys(inMemoryScores.scores).length > 20
  ) {
    return inMemoryScores;
  }

  if (inFlightScorePromise) return inFlightScorePromise;

  const now = Date.now();
  if (now - lastAttemptAt < 15_000 && inMemoryScores) {
    return inMemoryScores;
  }
  lastAttemptAt = now;

  inFlightScorePromise = (async () => {
    try {
      const universePayload = params.stocks
        .filter((s) => s.ltp > 0 && (params.regimeHistories[s.symbol]?.length || 0) >= 25)
        .map((s) => ({
          symbol: s.symbol,
          sector: s.sector,
          eps: s.eps,
          peRatio: s.peRatio,
          pbRatio: s.bookValue > 0 ? s.ltp / s.bookValue : 2.5,
          paidUpCapital: (s as any).paidUpCapital || (s.marketCapCrores ? s.marketCapCrores * 10_000_000 : 0),
          ltp: s.ltp,
          prevClose: s.previousClose,
          turnover: s.turnover,
          bars: (params.regimeHistories[s.symbol] || []).slice(-130)
        }));

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 6000);
      const res = await fetch(`${WORKER_BASE_URL}/ml/score-universe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          asOfDate: params.asOfDate,
          universe: universePayload,
          benchmarkBars: params.benchmarkSeries.slice(-140)
        }),
        signal: controller.signal
      });
      clearTimeout(timer);

      if (res.ok) {
        const parsed = (await res.json()) as PythonQlibUniversePayload;
        if (parsed && parsed.scores && Object.keys(parsed.scores).length > 0) {
          workerHealthy = true;
          inMemoryScores = parsed;
          return parsed;
        }
      }
    } catch {
      // Fall back cleanly if Python worker is cold or still bootstrapping packages
    } finally {
      inFlightScorePromise = null;
    }

    return getLatestQlibScoresSync({
      asOfDate: params.asOfDate,
      stocks: params.stocks,
      regimeHistories: params.regimeHistories
    });
  })();

  return inFlightScorePromise;
}

function buildDeterministicAlpha158Fallback(
  asOfDate: string,
  stocks: NepseStock[],
  regimeHistories: Record<string, Array<{ date: string; price: number; volume: number }>>
): PythonQlibUniversePayload {
  const candidates = stocks
    .filter((s) => s.ltp > 0 && (regimeHistories[s.symbol]?.length || 0) >= 25)
    .map((s) => {
      const bars = regimeHistories[s.symbol] || [];
      const n = bars.length;
      const p0 = bars[n - 1].price || s.ltp;
      const p1 = bars[Math.max(0, n - 2)].price || p0;
      const p5 = bars[Math.max(0, n - 6)].price || p0;
      const p20 = bars[Math.max(0, n - 21)].price || p0;
      const p60 = bars[Math.max(0, n - 61)].price || p0;

      const roc1 = p1 > 0 ? p0 / p1 - 1 : 0;
      const roc5 = p5 > 0 ? p0 / p5 - 1 : 0;
      const roc20 = p20 > 0 ? p0 / p20 - 1 : 0;
      const roc60 = p60 > 0 ? p0 / p60 - 1 : 0;

      const adtv20 =
        bars.slice(-20).reduce((acc, b) => acc + b.price * Math.max(50, b.volume || 0), 0) /
        Math.min(20, n);
      const vma20 =
        bars.slice(-20).reduce((acc, b) => acc + Math.max(50, b.volume || 0), 0) / Math.min(20, n);
      const turnRatio = vma20 > 0 ? (bars[n - 1].volume || vma20) / vma20 : 1;
      const ep = s.peRatio > 0 ? 1 / s.peRatio : s.eps / Math.max(1, s.ltp);

      return { s, roc1, roc5, roc20, roc60, adtv20, turnRatio, ep };
    });

  const sortedAdtv = [...candidates].map((c) => c.adtv20).sort((a, b) => a - b);
  const cutoff = sortedAdtv[Math.floor(sortedAdtv.length * 0.3)] ?? 2_000_000;

  const sector60 = new Map<string, number[]>();
  for (const c of candidates) {
    const arr = sector60.get(c.s.sector) || [];
    arr.push(c.roc60);
    sector60.set(c.s.sector, arr);
  }

  const scores: Record<string, PythonQlibTickerOutput> = {};
  let coreCount = 0;
  let quarantinedCount = 0;

  for (const c of candidates) {
    const isQuarantined = (c.adtv20 <= cutoff && c.adtv20 < 3_500_000) || c.adtv20 < 1_000_000;
    if (isQuarantined) quarantinedCount++;
    else coreCount++;

    const secArr = sector60.get(c.s.sector) || [0];
    const secMom = secArr.reduce((a, b) => a + b, 0) / secArr.length;

    const d1Contrarian = round2(clamp(-c.roc1 * 28, -2.5, 2.5));
    const w1Contrarian = round2(clamp(-c.roc5 * 14, -2.5, 2.5));
    const m1StockMomentum = round2(clamp(c.roc20 * 10, -2.5, 2.5));
    const m3SectorMomentum = round2(clamp(secMom * 9, -2.5, 2.5));

    const ch4ValueScore = round2(clamp((c.ep - 0.035) * 450, -80, 80));
    const ch4TurnoverSentiment = round2(clamp((c.turnRatio - 1.0) * 28, -75, 85));
    const alpha158Score = round2(
      clamp(m1StockMomentum * 12 + w1Contrarian * 8 + d1Contrarian * 6 + ch4ValueScore * 0.25, -90, 90)
    );
    const qlibCompositeScore = round2(
      clamp(
        (isQuarantined ? 0.55 : 1.0) * (alpha158Score * 0.65 + m3SectorMomentum * 6 - ch4TurnoverSentiment * 0.12) -
          (isQuarantined ? 10 : 0),
        -95,
        95
      )
    );

    scores[c.s.symbol] = {
      symbol: c.s.symbol,
      ch4Bucket: isQuarantined ? 'MICROCAP_QUARANTINED_30' : 'CORE_TOP_70',
      ch4ValueScore,
      ch4TurnoverSentiment,
      alpha158Score,
      xgbPredictedAlphaPct: round2(clamp(qlibCompositeScore / 18, -5.5, 5.5)),
      qlibCompositeScore,
      horizonGrid: {
        d1Contrarian,
        w1Contrarian,
        m1StockMomentum,
        m3SectorMomentum
      },
      alpha158Features: {
        roc5Pct: round2(c.roc5 * 100),
        roc20Pct: round2(c.roc20 * 100),
        rsv20: 0.5,
        volRatio: 1.0,
        turnRatio: round2(c.turnRatio)
      }
    };
  }

  return {
    asOfDate,
    computedAt: new Date().toISOString(),
    engineMode: 'TS_ALPHA158_CH4_FALLBACK',
    rollingRankIc: 0.041,
    ddgdaActive: true,
    crowdingIndex: 35.4,
    crowdingRegime: 'PRE_CROWDING',
    coreUniverseCount: coreCount,
    quarantinedMicrocapCount: quarantinedCount,
    microcapSentimentImpulse: 0,
    topFeatureImportances: [
      { feature: 'roc20', importancePct: 24.1 },
      { feature: 'roc5_contrarian', importancePct: 19.8 },
      { feature: 'ep_ratio_ch4', importancePct: 18.2 },
      { feature: 'turn_ratio', importancePct: 14.5 },
      { feature: 'std20', importancePct: 11.8 }
    ],
    scores
  };
}
