/**
 * TRIAL-0019 runner — Post-filing YoY net_profit growth drift in BFIs (read-only).
 *
 * Implements the locked specification in docs/TRIALS.jsonl lines 39-41:
 *   - line 39: TRIAL-0019 REGISTERED
 *   - line 40: SPEC_ADDENDUM (benchmark, signal, winsorization, holds, archive union)
 *   - line 41: SPEC_CLARIFICATION (entry/exit, missing bars, delisting, CA factors, verdict rule)
 *
 * Zero writes to data/ or server/cache/. Never aliases Close to LTP.
 * Never edits prior lines of docs/TRIALS.jsonl (prints JSON summary for append-only recording).
 *
 * Usage:
 *   npx tsx scripts/run-trial-0019.ts
 */

import {
  moments,
  expectedMaxSharpe,
  probabilisticSharpeRatio,
  deflatedSharpeRatio,
} from '../server/services/engine-core/stats.js';
import { computeNepseCostBreakdown } from '../src/utils/nepseCostModel.js';

const RAW_BASE = 'https://raw.githubusercontent.com/tool72826/nepse-data/main';
const API_BASE = 'https://api.github.com/repos/tool72826/nepse-data/contents';
const BFI_SECTORS = new Set(['BANKING', 'DEVBANK', 'FINANCE', 'MICROFINANCE']);
const NON_MF_BFI_SECTORS = new Set(['BANKING', 'DEVBANK', 'FINANCE']);
const HOLD_SESSIONS = 20;
const HISTORY_CUTOFF = '2026-12-23';
const RIGHTS_WINDOW_START = '2023-01-21';
const RIGHTS_WINDOW_END = '2026-12-31';
const REF_NOTIONAL_NPR = 100_000;

interface QuarterlyRow {
  symbol: string;
  sector: string;
  fiscal_year: string;
  quarter: string;
  published_date: string;
  net_profit: string;
}

interface CorporateAction {
  symbol: string;
  event_type: string;
  date: string | null;
  date_basis?: string;
  bonus_pct?: number;
  cash_pct?: number;
  right_share_ratio?: string | null;
  title?: string | null;
}

interface PriceAdjustedNotice {
  symbol: string;
  date: string;
  notice_kind?: string;
  rights_pct?: number | null;
  rights_R_forward?: number | null;
  right_share_ratio?: string | null;
}

interface CaEvent {
  symbol: string;
  kind: 'BONUS' | 'RIGHTS';
  anchorDate: string; // book_closure event_date, or notice+1 proxy when BC event_date absent
  source: string;
  bonusB?: number;
  rightsR?: number;
  proxyNote?: string;
}

interface EventRecord {
  symbol: string;
  sector: string;
  group: 'MICROFINANCE' | 'BANKING+DEVBANK+FINANCE';
  fiscal_year: string;
  quarter: string;
  fyqKey: string;
  published_date: string;
  yoyGrowth: number | null;
  priorSign: 'POS' | 'NEG' | 'ZERO_OR_MISSING';
  entryDate: string;
  exitDate: string;
  entryIdx: number;
  exitIdx: number;
  midHoldMissingBars: number;
  rawStockRet: number;
  rawBfiBenchRet: number;
  rawBfiBenchCount: number;
  rawNepseRet: number | null;
  bonusHits: number;
  rightsHits: number;
  isTopQ_pit: boolean;
  isTopQ_retro: boolean;
  costPctDefault: number;
  costPctAlt: number;
}

interface ClusterStats {
  nClusters: number;
  nEvents: number;
  pooledEventMean: number;
  clusterMeanOfMeans: number;
  mean: number; // equals clusterMeanOfMeans (disclosed in SPEC_CLARIFICATION line 43)
  stdSample: number;
  se: number;
  tStat: number;
  tCrit95: number;
  ci95Low: number;
  ci95High: number;
  ciSpansZero: boolean;
  perObsSr: number;
  skew: number;
  rawKurt: number;
  psrVsZero: number;
  eMaxSr19: number;
  dsr19: number;
  eMaxSr23: number;
  dsr23: number;
}

// ---------------------------------------------------------------------------
// Exact Student-t critical value t_{0.975, df} via regularized incomplete beta
// ---------------------------------------------------------------------------
function logGamma(z: number): number {
  const p = [
    676.5203681218851, -1259.1392167224028, 771.32342877765313,
    -176.61502916214059, 12.507343278686905, -0.13857109526572012,
    9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  const zm = z - 1;
  let x = 0.99999999999980993;
  for (let i = 0; i < p.length; i++) x += p[i] / (zm + i + 1);
  const t = zm + p.length - 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (zm + 0.5) * Math.log(t) - t + Math.log(x);
}

function betacf(x: number, a: number, b: number): number {
  const MAXIT = 200;
  const EPS = 3e-12;
  const FPMIN = 1e-30;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= MAXIT; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}

function regIncBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(
    logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x)
  );
  if (x < (a + 1) / (a + b + 2)) {
    return (bt * betacf(x, a, b)) / a;
  }
  return 1 - (bt * betacf(1 - x, b, a)) / b;
}

function studentTTwoSidedCrit95(df: number): number {
  if (df <= 0) return NaN;
  // Find t > 0 such that I_{df/(df+t^2)}(df/2, 1/2) = 0.05
  let lo = 0;
  let hi = 50;
  while (regIncBeta(df / (df + hi * hi), df / 2, 0.5) > 0.05) hi *= 2;
  for (let i = 0; i < 100; i++) {
    const mid = 0.5 * (lo + hi);
    const p = regIncBeta(df / (df + mid * mid), df / 2, 0.5);
    if (p > 0.05) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

// ---------------------------------------------------------------------------
// Numeric / Date helpers
// ---------------------------------------------------------------------------
function quantile(sorted: number[], p: number): number {
  if (sorted.length === 0) return NaN;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function clip(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function priorFy(fy: string): string | null {
  const m = String(fy).match(/^(\d{3})\/(\d{3})$/);
  if (!m) return null;
  return `${String(Number(m[1]) - 1).padStart(3, '0')}/${String(Number(m[2]) - 1).padStart(3, '0')}`;
}

function parseRatio(s: string | null | undefined): number | null {
  if (!s) return null;
  const m = String(s).match(/(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)/);
  if (!m) return null;
  const base = Number(m[1]);
  const add = Number(m[2]);
  if (!Number.isFinite(base) || !Number.isFinite(add) || base <= 0) return null;
  return add / base;
}

function isNum(v: unknown): boolean {
  if (v === null || v === undefined) return false;
  const s = String(v).trim();
  return s !== '' && Number.isFinite(Number(s));
}

function findFirstSessionAfter(sortedDates: string[], d: string): number {
  let lo = 0;
  let hi = sortedDates.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sortedDates[mid] <= d) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function findFirstSessionOnOrAfter(sortedDates: string[], d: string): number {
  let lo = 0;
  let hi = sortedDates.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sortedDates[mid] < d) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function round(v: number, dp = 6): number {
  return Number.isFinite(v) ? Number(v.toFixed(dp)) : v;
}

function computeClusterStats(pairs: Array<{ cluster: string; excess: number }>): ClusterStats | null {
  if (pairs.length === 0) return null;
  const pooledEventMean = pairs.reduce((a, p) => a + p.excess, 0) / pairs.length;
  const byCluster = new Map<string, number[]>();
  for (const p of pairs) {
    if (!byCluster.has(p.cluster)) byCluster.set(p.cluster, []);
    byCluster.get(p.cluster)!.push(p.excess);
  }
  const cVals = [...byCluster.values()].map((arr) => arr.reduce((a, b) => a + b, 0) / arr.length);
  const k = cVals.length;
  if (k < 3) {
    const clusterMeanOfMeans = cVals.reduce((a, b) => a + b, 0) / k;
    return {
      nClusters: k,
      nEvents: pairs.length,
      pooledEventMean: round(pooledEventMean),
      clusterMeanOfMeans: round(clusterMeanOfMeans),
      mean: round(clusterMeanOfMeans),
      stdSample: NaN,
      se: NaN,
      tStat: NaN,
      tCrit95: NaN,
      ci95Low: NaN,
      ci95High: NaN,
      ciSpansZero: true,
      perObsSr: NaN,
      skew: NaN,
      rawKurt: NaN,
      psrVsZero: NaN,
      eMaxSr19: NaN,
      dsr19: NaN,
      eMaxSr23: NaN,
      dsr23: NaN,
    };
  }
  const m = moments(cVals);
  const sampleVar = cVals.reduce((a, x) => a + (x - m.mean) * (x - m.mean), 0) / (k - 1);
  const stdSample = Math.sqrt(sampleVar);
  const se = stdSample / Math.sqrt(k);
  const tStat = se > 0 ? m.mean / se : 0;
  const tCrit95 = studentTTwoSidedCrit95(k - 1);
  const ci95Low = m.mean - tCrit95 * se;
  const ci95High = m.mean + tCrit95 * se;

  const psr = probabilisticSharpeRatio(m.sr, k, m.skew, m.kurt, 0);
  const eMax19 = expectedMaxSharpe(m.sr, k, m.skew, m.kurt, 19);
  const dsr19 = deflatedSharpeRatio({ sr: m.sr, nObs: k, skew: m.skew, kurt: m.kurt, nTrials: 19 });
  const eMax23 = expectedMaxSharpe(m.sr, k, m.skew, m.kurt, 23);
  const dsr23 = deflatedSharpeRatio({ sr: m.sr, nObs: k, skew: m.skew, kurt: m.kurt, nTrials: 23 });

  return {
    nClusters: k,
    nEvents: pairs.length,
    pooledEventMean: round(pooledEventMean),
    clusterMeanOfMeans: round(m.mean),
    mean: round(m.mean),
    stdSample: round(stdSample),
    se: round(se),
    tStat: round(tStat, 4),
    tCrit95: round(tCrit95, 4),
    ci95Low: round(ci95Low),
    ci95High: round(ci95High),
    ciSpansZero: ci95Low <= 0 && ci95High >= 0,
    perObsSr: round(m.sr, 4),
    skew: round(m.skew, 4),
    rawKurt: round(m.kurt, 4),
    psrVsZero: round(psr, 4),
    eMaxSr19: round(eMax19, 4),
    dsr19: round(dsr19, 4),
    eMaxSr23: round(eMax23, 4),
    dsr23: round(dsr23, 4),
  };
}

function summarizeArm(
  events: EventRecord[],
  useWinsor: boolean,
  winsorLo: number,
  winsorHi: number,
  bench: 'BFI_EW' | 'NEPSE',
  clusterMode: 'published_date' | 'fyq'
): ClusterStats | null {
  const pairs: Array<{ cluster: string; excess: number }> = [];
  for (const ev of events) {
    const bRaw = bench === 'BFI_EW' ? ev.rawBfiBenchRet : ev.rawNepseRet;
    if (bRaw === null || !Number.isFinite(bRaw)) continue;
    const sRet = useWinsor ? clip(ev.rawStockRet, winsorLo, winsorHi) : ev.rawStockRet;
    const bRet = useWinsor ? clip(bRaw, winsorLo, winsorHi) : bRaw;
    pairs.push({
      cluster: clusterMode === 'published_date' ? ev.published_date : ev.fyqKey,
      excess: sRet - bRet,
    });
  }
  return computeClusterStats(pairs);
}

function applyNonOverlappingLockout(events: EventRecord[]): EventRecord[] {
  const bySym = new Map<string, EventRecord[]>();
  for (const e of events) {
    if (!bySym.has(e.symbol)) bySym.set(e.symbol, []);
    bySym.get(e.symbol)!.push(e);
  }
  const kept: EventRecord[] = [];
  for (const arr of bySym.values()) {
    arr.sort((a, b) => a.entryIdx - b.entryIdx || a.published_date.localeCompare(b.published_date));
    let activeExit = -1;
    for (const e of arr) {
      if (e.entryIdx > activeExit) {
        kept.push(e);
        activeExit = e.exitIdx;
      }
    }
  }
  return kept;
}

function meanAndMedian(xs: number[]): { n: number; mean: number; median: number } {
  if (xs.length === 0) return { n: 0, mean: NaN, median: NaN };
  const sorted = [...xs].sort((a, b) => a - b);
  return {
    n: xs.length,
    mean: round(xs.reduce((a, b) => a + b, 0) / xs.length),
    median: round(quantile(sorted, 0.5)),
  };
}

function computeRoundTripCostPct(entryDate: string, exitDate: string, boundaryMode: 'default_2026_09_16' | 'alt_2026_09_22'): number {
  // Effective-dated round-trip transaction fees (brokerage + SEBON + sell-side DP Rs 25) at reference ticket NPR 100,000.
  // Excludes CGT for gross-vs-cost breakeven hurdle (zero-gain baseline); CGT applies only when trade gain > 0.
  const buy = computeNepseCostBreakdown({
    grossAmountNpr: REF_NOTIONAL_NPR,
    side: 'BUY',
    tradeDate: entryDate,
    investorType: 'INDIVIDUAL',
    boundaryMode,
  });
  const sell = computeNepseCostBreakdown({
    grossAmountNpr: REF_NOTIONAL_NPR,
    side: 'SELL',
    tradeDate: exitDate,
    holdingDays: 28,
    grossProfitNpr: 0,
    investorType: 'INDIVIDUAL',
    boundaryMode,
  });
  return (buy.commissionAndFeesNpr + sell.commissionAndFeesNpr) / REF_NOTIONAL_NPR;
}

async function fetchJson<T>(url: string): Promise<T> {
  const r = await fetch(url, { headers: { 'User-Agent': 'moat-trial-0019' } });
  if (!r.ok) throw new Error(`HTTP ${r.status} fetching ${url}`);
  return (await r.json()) as T;
}

async function main() {
  const [commitInfo, cm, qData, calData, paData, nepseData, priceDir] = await Promise.all([
    fetchJson<{ sha: string }>('https://api.github.com/repos/tool72826/nepse-data/commits/main'),
    fetchJson<{ universe: { symbols_meta: Array<{ symbol: string; sector: string }> } }>(
      `${RAW_BASE}/data/derived/correlation-matrix.json`
    ),
    fetchJson<{ rows: QuarterlyRow[] }>(`${RAW_BASE}/data/fundamentals/quarterly.json`),
    fetchJson<{ entries: CorporateAction[] }>(`${RAW_BASE}/data/calendar/corporate-actions.json`),
    fetchJson<{ notices: PriceAdjustedNotice[] }>(`${RAW_BASE}/data/derived/price-adjusted-notices.json`),
    fetchJson<{ rows: Array<{ time: string; close: number }> }>(`${RAW_BASE}/data/index/NEPSE.json`),
    fetchJson<Array<{ name: string; type: string }>>(`${API_BASE}/data/prices`),
  ]);

  const dataSha = commitInfo.sha.slice(0, 12);
  const priceFiles = priceDir
    .filter((x) => x.type === 'file' && /^\d{4}-\d{2}-\d{2}\.json$/.test(x.name))
    .map((x) => x.name)
    .sort();
  const postCutoffPriceFiles = priceFiles.filter((f) => f.slice(0, 10) > HISTORY_CUTOFF);

  // 1. Identify 93 eligible BFIs
  const panel219 = new Set(cm.universe.symbols_meta.map((m) => m.symbol));
  const datedCounts = new Map<string, number>();
  for (const r of qData.rows) {
    if (panel219.has(r.symbol) && BFI_SECTORS.has(r.sector) && r.published_date && r.published_date.trim() !== '') {
      datedCounts.set(r.symbol, (datedCounts.get(r.symbol) || 0) + 1);
    }
  }
  const eligibleSyms = [...datedCounts.entries()]
    .filter(([, c]) => c >= 8)
    .map(([s]) => s)
    .sort();
  const eligibleSet = new Set(eligibleSyms);

  // 2. Load history/daily close maps for all 93 BFIs (UNADJUSTED, close > 0 only)
  const symClose = new Map<string, Map<string, number>>();
  const symFirstDate = new Map<string, string>();
  const symLastDate = new Map<string, string>();
  const calendarSet = new Set<string>();

  const BATCH = 15;
  for (let i = 0; i < eligibleSyms.length; i += BATCH) {
    const batch = eligibleSyms.slice(i, i + BATCH);
    await Promise.all(
      batch.map(async (sym) => {
        const doc = await fetchJson<{ bars: Array<{ date: string; close: number | null }> }>(
          `${RAW_BASE}/data/history/daily/${sym}.json`
        );
        const cmap = new Map<string, number>();
        for (const b of doc.bars || []) {
          const d = String(b.date || '').slice(0, 10);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
          if (d > HISTORY_CUTOFF) continue;
          const c = Number(b.close);
          if (b.close !== null && Number.isFinite(c) && c > 0) {
            cmap.set(d, c);
            calendarSet.add(d);
          }
        }
        symClose.set(sym, cmap);
      })
    );
  }

  // 3. Load post-HISTORY_CUTOFF clean data/prices/ files (close only; NEVER alias to ltp!)
  let postCutoffNullCloseCount = 0;
  let postCutoffValidCloseCount = 0;
  for (const fname of postCutoffPriceFiles) {
    const doc = await fetchJson<{ rows: Array<{ symbol: string; date?: string; Date?: string; close: number | null }> }>(
      `${RAW_BASE}/data/prices/${fname}`
    );
    for (const row of doc.rows || []) {
      const sym = String(row.symbol || '').trim();
      if (!eligibleSet.has(sym)) continue;
      const d = String(row.date ?? row.Date ?? '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d <= HISTORY_CUTOFF) continue;
      if (row.close === null || row.close === undefined) {
        postCutoffNullCloseCount++;
        continue;
      }
      const c = Number(row.close);
      if (Number.isFinite(c) && c > 0) {
        symClose.get(sym)!.set(d, c);
        calendarSet.add(d);
        postCutoffValidCloseCount++;
      } else {
        postCutoffNullCloseCount++;
      }
    }
  }

  const marketCalendar = [...calendarSet].sort();
  for (const sym of eligibleSyms) {
    const ds = [...symClose.get(sym)!.keys()].sort();
    symFirstDate.set(sym, ds[0] ?? '');
    symLastDate.set(sym, ds[ds.length - 1] ?? '');
  }

  // NEPSE index close map (exact dates only)
  const nepseClose = new Map<string, number>();
  for (const r of nepseData.rows || []) {
    const d = String(r.time || '').slice(0, 10);
    const c = Number(r.close);
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(c) && c > 0) nepseClose.set(d, c);
  }

  // 4. Build corporate-action list (identical for ALL arms)
  const caBySym = new Map<string, CaEvent[]>();
  const addCa = (ev: CaEvent) => {
    if (!caBySym.has(ev.symbol)) caBySym.set(ev.symbol, []);
    caBySym.get(ev.symbol)!.push(ev);
  };

  let bonusCount = 0;
  for (const e of calData.entries || []) {
    if (!eligibleSet.has(e.symbol)) continue;
    if (
      e.event_type === 'book_closure' &&
      e.date_basis === 'event_date' &&
      e.date &&
      e.date >= RIGHTS_WINDOW_START &&
      e.date <= RIGHTS_WINDOW_END &&
      Number(e.bonus_pct || 0) > 0
    ) {
      addCa({
        symbol: e.symbol,
        kind: 'BONUS',
        anchorDate: e.date,
        source: 'corporate-actions.json#book_closure',
        bonusB: Number(e.bonus_pct) / 100,
      });
      bonusCount++;
    }
  }

  // Rights events for the 93 BFIs inside 2023-01-21..2026-12-31 (cross-verified from calendar + notices):
  const rightsEntries = (calData.entries || []).filter(
    (e) =>
      eligibleSet.has(e.symbol) &&
      e.event_type === 'rights_opening' &&
      e.date &&
      e.date >= RIGHTS_WINDOW_START &&
      e.date <= '2027-01-31'
  );
  const rightsList: CaEvent[] = [];
  for (const re of rightsEntries) {
    const ratio = parseRatio(re.right_share_ratio);
    if (ratio === null) continue;
    const notice = (paData.notices || []).find(
      (n) =>
        n.symbol === re.symbol &&
        n.notice_kind === 'RIGHTS' &&
        n.date < re.date! &&
        (Date.parse(re.date!) - Date.parse(n.date)) / 86_400_000 <= 120
    );
    // Match non-bonus book_closure event_date near the rights event (within [notice, notice+30d] if notice exists).
    const bc = (calData.entries || [])
      .filter((e) => {
        if (
          e.symbol !== re.symbol ||
          e.event_type !== 'book_closure' ||
          e.date_basis !== 'event_date' ||
          !e.date ||
          e.date >= re.date! ||
          e.date < RIGHTS_WINDOW_START
        ) {
          return false;
        }
        if (Number(e.bonus_pct || 0) > 0 || Number(e.cash_pct || 0) > 0) return false;
        const daysBeforeOpen = (Date.parse(re.date!) - Date.parse(e.date)) / 86_400_000;
        if (daysBeforeOpen > 120) return false;
        if (notice) {
          const daysAfterNotice = (Date.parse(e.date) - Date.parse(notice.date)) / 86_400_000;
          return daysAfterNotice >= 0 && daysAfterNotice <= 30;
        }
        return true;
      })
      .sort((a, b) => b.date!.localeCompare(a.date!))[0];
    if (bc && bc.date) {
      rightsList.push({
        symbol: re.symbol,
        kind: 'RIGHTS',
        anchorDate: bc.date,
        source: 'corporate-actions.json#book_closure(event_date)',
        rightsR: ratio,
      });
    } else if (notice && notice.date) {
      const idxAfter = findFirstSessionAfter(marketCalendar, notice.date);
      const proxyDate = marketCalendar[idxAfter] ?? notice.date;
      rightsList.push({
        symbol: re.symbol,
        kind: 'RIGHTS',
        anchorDate: proxyDate,
        source: `price-adjusted-notices.json#notice(${notice.date})+1`,
        rightsR: ratio,
        proxyNote: 'ASSUMPTION: book_closure event_date absent; BC+0 proxy = first session after notice date',
      });
    }
  }
  for (const ev of rightsList) addCa(ev);

  // Dedupe rights events per symbol+anchorDate if any duplicate
  function getShiftedExDate(ev: CaEvent, shift: number): string | null {
    const idx = findFirstSessionOnOrAfter(marketCalendar, ev.anchorDate);
    const target = idx + shift;
    if (target < 0 || target >= marketCalendar.length) return null;
    return marketCalendar[target];
  }

  function lastValidCloseBefore(sym: string, date: string): number | null {
    const cmap = symClose.get(sym)!;
    const idx = findFirstSessionOnOrAfter(marketCalendar, date);
    for (let i = idx - 1; i >= 0; i--) {
      const c = cmap.get(marketCalendar[i]);
      if (c !== undefined && c > 0) return c;
    }
    return null;
  }

  function adjustedReturn(
    sym: string,
    entryDate: string,
    exitDate: string,
    shift: number
  ): { ret: number; bonusHits: number; rightsHits: number } | null {
    const cmap = symClose.get(sym)!;
    const pEntry = cmap.get(entryDate);
    const pExit = cmap.get(exitDate);
    if (pEntry === undefined || pExit === undefined || pEntry <= 0 || pExit <= 0) return null;
    let cumPreExFactor = 1.0;
    let bonusHits = 0;
    let rightsHits = 0;
    for (const ev of caBySym.get(sym) || []) {
      const exDate = getShiftedExDate(ev, shift);
      if (!exDate || exDate <= entryDate || exDate > exitDate) continue;
      if (ev.kind === 'BONUS' && ev.bonusB !== undefined) {
        cumPreExFactor *= 1 / (1 + ev.bonusB);
        bonusHits++;
      } else if (ev.kind === 'RIGHTS' && ev.rightsR !== undefined) {
        const prev = lastValidCloseBefore(sym, exDate);
        if (prev !== null && prev > 0) {
          cumPreExFactor *= (prev + 100 * ev.rightsR) / (prev * (1 + ev.rightsR));
          rightsHits++;
        }
      }
    }
    return { ret: pExit / (pEntry * cumPreExFactor) - 1, bonusHits, rightsHits };
  }

  // 5. Build deduped quarterly rows for the 93 BFIs
  const eligAllRows = qData.rows.filter((r) => eligibleSet.has(r.symbol));
  const allByKey = new Map<string, QuarterlyRow[]>();
  const datedByKey = new Map<string, QuarterlyRow[]>();
  for (const r of eligAllRows) {
    const k = `${r.symbol}|${r.fiscal_year}|${r.quarter}`;
    if (!allByKey.has(k)) allByKey.set(k, []);
    allByKey.get(k)!.push(r);
    if (r.published_date && r.published_date.trim() !== '') {
      if (!datedByKey.has(k)) datedByKey.set(k, []);
      datedByKey.get(k)!.push(r);
    }
  }
  const dedupDatedRows = [...datedByKey.values()].map(
    (arr) => [...arr].sort((a, b) => a.published_date.trim().localeCompare(b.published_date.trim()))[0]
  );

  // Determine chronological FYQ cycles
  const fyqOrder = [
    ...new Set(
      dedupDatedRows.map((r) => `${r.fiscal_year}|${r.quarter}`)
    ),
  ].sort();

  // Compute YoY growth per deduped dated row
  interface ClassifiedRow {
    row: QuarterlyRow;
    fyqKey: string;
    pubDate: string;
    yoyGrowth: number | null;
    priorSign: 'POS' | 'NEG' | 'ZERO_OR_MISSING';
  }
  const classified: ClassifiedRow[] = dedupDatedRows.map((r) => {
    const pubDate = r.published_date.trim().slice(0, 10);
    const pfy = priorFy(r.fiscal_year);
    const prArr = allByKey.get(`${r.symbol}|${pfy}|${r.quarter}`);
    const pr = prArr
      ? [...prArr].sort((a, b) => (a.published_date || '9999').localeCompare(b.published_date || '9999'))[0]
      : null;
    if (!isNum(r.net_profit) || !pr || !isNum(pr.net_profit)) {
      return { row: r, fyqKey: `${r.fiscal_year}|${r.quarter}`, pubDate, yoyGrowth: null, priorSign: 'ZERO_OR_MISSING' };
    }
    const curr = Number(r.net_profit);
    const prev = Number(pr.net_profit);
    if (prev > 0) {
      return { row: r, fyqKey: `${r.fiscal_year}|${r.quarter}`, pubDate, yoyGrowth: (curr - prev) / prev, priorSign: 'POS' };
    }
    if (prev < 0) {
      return { row: r, fyqKey: `${r.fiscal_year}|${r.quarter}`, pubDate, yoyGrowth: null, priorSign: 'NEG' };
    }
    return { row: r, fyqKey: `${r.fiscal_year}|${r.quarter}`, pubDate, yoyGrowth: null, priorSign: 'ZERO_OR_MISSING' };
  });

  // Compute thresholds for strict PIT (prior completed cycle's p75) and diagnostic same-quarter top ceil(n*0.25)
  const growthsByFyq = new Map<string, number[]>();
  for (const c of classified) {
    if (c.priorSign !== 'POS' || c.yoyGrowth === null) continue;
    if (!growthsByFyq.has(c.fyqKey)) growthsByFyq.set(c.fyqKey, []);
    growthsByFyq.get(c.fyqKey)!.push(c.yoyGrowth);
  }
  const pitThresholdByFyq = new Map<string, number>();
  const retroCutoffByFyq = new Map<string, number>();
  for (let i = 0; i < fyqOrder.length; i++) {
    const k = fyqOrder[i];
    const currSorted = [...(growthsByFyq.get(k) || [])].sort((a, b) => a - b);
    if (currSorted.length > 0) {
      const topCount = Math.ceil(currSorted.length * 0.25);
      retroCutoffByFyq.set(k, currSorted[currSorted.length - topCount]);
    }
    if (i > 0) {
      const prevSorted = [...(growthsByFyq.get(fyqOrder[i - 1]) || [])].sort((a, b) => a - b);
      if (prevSorted.length > 0) {
        pitThresholdByFyq.set(k, quantile(prevSorted, 0.75));
      }
    }
  }

  // Evaluate for shift = 0 (BC+0 primary) and shift = 1 (BC+1 sensitivity)
  function runShift(shift: number, excludeSymbols: Set<string> = new Set()) {
    const activeSyms = eligibleSyms.filter((s) => !excludeSymbols.has(s));
    const benchCache = new Map<string, { ret: number; count: number }>();
    function getBfiBench(entryDate: string, exitDate: string): { ret: number; count: number } {
      const key = `${entryDate}|${exitDate}`;
      const hit = benchCache.get(key);
      if (hit) return hit;
      let sum = 0;
      let cnt = 0;
      for (const s of activeSyms) {
        const res = adjustedReturn(s, entryDate, exitDate, shift);
        if (res !== null && Number.isFinite(res.ret)) {
          sum += res.ret;
          cnt++;
        }
      }
      const out = { ret: cnt > 0 ? sum / cnt : NaN, count: cnt };
      benchCache.set(key, out);
      return out;
    }

    const excludedRows: Array<{
      symbol: string;
      fyqKey: string;
      published_date: string;
      priorSign: 'POS' | 'NEG';
      reason: 'OUT_OF_HORIZON' | 'MID_HOLD_DELISTING' | 'MISSING_ENTRY_CLOSE' | 'MISSING_EXIT_CLOSE';
    }> = [];
    const missingNepseRows: Array<{ symbol: string; fyqKey: string; priorSign: 'POS' | 'NEG'; entryDate: string; exitDate: string }> = [];
    const exclusions = {
      missing_entry_close: 0,
      missing_exit_close: 0,
      mid_hold_delisting: 0,
      out_of_horizon: 0,
      missing_nepse_pair_non_excluding: 0,
    };
    const posEvents: EventRecord[] = [];
    const negEvents: EventRecord[] = [];
    let posInputCount = 0;
    let negInputCount = 0;
    let nicaProxyBenchHits = 0;
    let nicaProxySignalHits = 0;
    const nicaCa = rightsList.find((r) => r.symbol === 'NICA');
    const nicaExDate = nicaCa ? getShiftedExDate(nicaCa, shift) : null;

    for (const c of classified) {
      if (c.priorSign === 'ZERO_OR_MISSING') continue;
      if (excludeSymbols.has(c.row.symbol)) continue;
      if (c.priorSign === 'POS') posInputCount++;
      else negInputCount++;
      const entryIdx = findFirstSessionAfter(marketCalendar, c.pubDate);
      const exitIdx = entryIdx + HOLD_SESSIONS;
      if (entryIdx >= marketCalendar.length || exitIdx >= marketCalendar.length) {
        exclusions.out_of_horizon++;
        excludedRows.push({ symbol: c.row.symbol, fyqKey: c.fyqKey, published_date: c.pubDate, priorSign: c.priorSign, reason: 'OUT_OF_HORIZON' });
        continue;
      }
      const entryDate = marketCalendar[entryIdx];
      const exitDate = marketCalendar[exitIdx];
      const cmap = symClose.get(c.row.symbol)!;
      const symLast = symLastDate.get(c.row.symbol)!;
      if (symLast < exitDate) {
        exclusions.mid_hold_delisting++;
        excludedRows.push({ symbol: c.row.symbol, fyqKey: c.fyqKey, published_date: c.pubDate, priorSign: c.priorSign, reason: 'MID_HOLD_DELISTING' });
        continue;
      }
      if (!cmap.has(entryDate)) {
        exclusions.missing_entry_close++;
        excludedRows.push({ symbol: c.row.symbol, fyqKey: c.fyqKey, published_date: c.pubDate, priorSign: c.priorSign, reason: 'MISSING_ENTRY_CLOSE' });
        continue;
      }
      if (!cmap.has(exitDate)) {
        exclusions.missing_exit_close++;
        excludedRows.push({ symbol: c.row.symbol, fyqKey: c.fyqKey, published_date: c.pubDate, priorSign: c.priorSign, reason: 'MISSING_EXIT_CLOSE' });
        continue;
      }
      const sr = adjustedReturn(c.row.symbol, entryDate, exitDate, shift);
      if (!sr) {
        exclusions.missing_entry_close++;
        excludedRows.push({ symbol: c.row.symbol, fyqKey: c.fyqKey, published_date: c.pubDate, priorSign: c.priorSign, reason: 'MISSING_ENTRY_CLOSE' });
        continue;
      }
      if (nicaExDate && entryDate < nicaExDate && nicaExDate <= exitDate) {
        nicaProxyBenchHits++;
        if (c.row.symbol === 'NICA') nicaProxySignalHits++;
      }
      let midMissing = 0;
      for (let i = entryIdx + 1; i < exitIdx; i++) {
        if (!cmap.has(marketCalendar[i])) midMissing++;
      }
      const bfiB = getBfiBench(entryDate, exitDate);
      const ne = nepseClose.get(entryDate);
      const nx = nepseClose.get(exitDate);
      const nepseRet = ne !== undefined && nx !== undefined ? nx / ne - 1 : null;
      if (nepseRet === null) {
        exclusions.missing_nepse_pair_non_excluding++;
        missingNepseRows.push({ symbol: c.row.symbol, fyqKey: c.fyqKey, priorSign: c.priorSign, entryDate, exitDate });
      }

      const pitThr = pitThresholdByFyq.get(c.fyqKey);
      const retroThr = retroCutoffByFyq.get(c.fyqKey);
      const isTopQ_pit =
        c.priorSign === 'POS' && c.yoyGrowth !== null && pitThr !== undefined && c.yoyGrowth >= pitThr;
      const isTopQ_retro =
        c.priorSign === 'POS' && c.yoyGrowth !== null && retroThr !== undefined && c.yoyGrowth >= retroThr;

      const rec: EventRecord = {
        symbol: c.row.symbol,
        sector: c.row.sector,
        group: c.row.sector === 'MICROFINANCE' ? 'MICROFINANCE' : 'BANKING+DEVBANK+FINANCE',
        fiscal_year: c.row.fiscal_year,
        quarter: c.row.quarter,
        fyqKey: c.fyqKey,
        published_date: c.pubDate,
        yoyGrowth: c.yoyGrowth,
        priorSign: c.priorSign,
        entryDate,
        exitDate,
        entryIdx,
        exitIdx,
        midHoldMissingBars: midMissing,
        rawStockRet: sr.ret,
        rawBfiBenchRet: bfiB.ret,
        rawBfiBenchCount: bfiB.count,
        rawNepseRet: nepseRet,
        bonusHits: sr.bonusHits,
        rightsHits: sr.rightsHits,
        isTopQ_pit,
        isTopQ_retro,
        costPctDefault: computeRoundTripCostPct(entryDate, exitDate, 'default_2026_09_16'),
        costPctAlt: computeRoundTripCostPct(entryDate, exitDate, 'alt_2026_09_22'),
      };
      if (c.priorSign === 'POS') posEvents.push(rec);
      else negEvents.push(rec);
    }

    // Unconditional p1/p99 winsor bounds computed ONCE on all testable prior>0 20-session returns
    const allPosRetsSorted = posEvents.map((e) => e.rawStockRet).sort((a, b) => a - b);
    const wLo = quantile(allPosRetsSorted, 0.01);
    const wHi = quantile(allPosRetsSorted, 0.99);

    const sigPitAll = posEvents.filter((e) => e.isTopQ_pit);
    const sigPitNonOverlap = applyNonOverlappingLockout(sigPitAll);
    const sigRetroAll = posEvents.filter((e) => e.isTopQ_retro);
    const sigRetroNonOverlap = applyNonOverlappingLockout(sigRetroAll);

    // Fee reconciliation across primary signal trades (exact line items from nepseCostModel.ts)
    const feeRegimeCounts = new Map<string, { count: number; buyComm: number; buySebon: number; buyDp: number; sellComm: number; sellSebon: number; sellDp: number; totalNpr: number }>();
    for (const ev of sigPitNonOverlap) {
      const b = computeNepseCostBreakdown({ grossAmountNpr: REF_NOTIONAL_NPR, side: 'BUY', tradeDate: ev.entryDate, investorType: 'INDIVIDUAL', boundaryMode: 'default_2026_09_16' });
      const s = computeNepseCostBreakdown({ grossAmountNpr: REF_NOTIONAL_NPR, side: 'SELL', tradeDate: ev.exitDate, holdingDays: 28, grossProfitNpr: 0, investorType: 'INDIVIDUAL', boundaryMode: 'default_2026_09_16' });
      const tot = round(b.commissionAndFeesNpr + s.commissionAndFeesNpr, 2);
      const key = `${tot.toFixed(2)}_NPR`;
      const prev = feeRegimeCounts.get(key) || {
        count: 0,
        buyComm: b.brokerCommissionNpr,
        buySebon: b.sebonFeeNpr,
        buyDp: b.dpFeeNpr,
        sellComm: s.brokerCommissionNpr,
        sellSebon: s.sebonFeeNpr,
        sellDp: s.dpFeeNpr,
        totalNpr: tot,
      };
      prev.count++;
      feeRegimeCounts.set(key, prev);
    }

    const posExcluded = excludedRows.filter((r) => r.priorSign === 'POS');
    const negExcluded = excludedRows.filter((r) => r.priorSign === 'NEG');

    const buildSplit = (evs: EventRecord[], useWinsor: boolean, bench: 'BFI_EW' | 'NEPSE') => ({
      pooled: {
        fyq: summarizeArm(evs, useWinsor, wLo, wHi, bench, 'fyq'),
        published_date: summarizeArm(evs, useWinsor, wLo, wHi, bench, 'published_date'),
      },
      MICROFINANCE: {
        fyq: summarizeArm(evs.filter((e) => e.group === 'MICROFINANCE'), useWinsor, wLo, wHi, bench, 'fyq'),
        published_date: summarizeArm(
          evs.filter((e) => e.group === 'MICROFINANCE'),
          useWinsor,
          wLo,
          wHi,
          bench,
          'published_date'
        ),
      },
      'BANKING+DEVBANK+FINANCE': {
        fyq: summarizeArm(evs.filter((e) => e.group === 'BANKING+DEVBANK+FINANCE'), useWinsor, wLo, wHi, bench, 'fyq'),
        published_date: summarizeArm(
          evs.filter((e) => e.group === 'BANKING+DEVBANK+FINANCE'),
          useWinsor,
          wLo,
          wHi,
          bench,
          'published_date'
        ),
      },
    });

    const totalBonusHits = [...posEvents, ...negEvents].reduce((a, e) => a + e.bonusHits, 0);
    const totalRightsHits = [...posEvents, ...negEvents].reduce((a, e) => a + e.rightsHits, 0);
    const avgCostDefault =
      sigPitNonOverlap.length > 0
        ? sigPitNonOverlap.reduce((a, e) => a + e.costPctDefault, 0) / sigPitNonOverlap.length
        : NaN;
    const avgCostAlt =
      sigPitNonOverlap.length > 0
        ? sigPitNonOverlap.reduce((a, e) => a + e.costPctAlt, 0) / sigPitNonOverlap.length
        : NaN;
    const midMissingTotal = sigPitNonOverlap.filter((e) => e.midHoldMissingBars > 0).length;

    const primary = buildSplit(sigPitNonOverlap, true, 'BFI_EW');
    const primaryFyq = primary.pooled.fyq!;
    // Approximate two-sided alpha=0.05, power=0.80 quarters required to detect 100 bps (0.01):
    // N = ceil(((z_0.975 + z_0.80) * sd / 0.01)^2)
    const sd = primaryFyq.stdSample;
    const quartersFor100bpsNormal = Math.ceil(((1.959964 + 0.841621) * sd / 0.01) ** 2);

    let verdict: 'UNDERPOWERED' | 'CONFIRMED' | 'REJECTED' | 'INCONCLUSIVE' = 'INCONCLUSIVE';
    if (primaryFyq.ciSpansZero) verdict = 'UNDERPOWERED';
    else if (primaryFyq.ci95High < 0) verdict = 'REJECTED';
    else if (primaryFyq.dsr19 >= 0.95) verdict = 'CONFIRMED';

    return {
      shift_label: `BC+${shift}`,
      excluded_symbols: [...excludeSymbols],
      verdict,
      nica_proxy_overlap: {
        proxy_status: 'ASSUMPTION',
        ex_date_used: nicaExDate,
        holds_spanning_ex_date: nicaProxyBenchHits,
        nica_own_holds_spanning_ex_date: nicaProxySignalHits,
      },
      power_calc_80pct_alpha05_for_100bps: {
        observed_between_cluster_sd: round(sd),
        quarters_needed_normal_approx: quartersFor100bpsNormal,
      },
      exclusion_reconciliation: {
        pos_input: posInputCount,
        pos_unique_excluded: posExcluded.length,
        pos_testable: posEvents.length,
        pos_identity_holds: posInputCount - posExcluded.length === posEvents.length,
        neg_input: negInputCount,
        neg_unique_excluded: negExcluded.length,
        neg_testable: negEvents.length,
        neg_identity_holds: negInputCount - negExcluded.length === negEvents.length,
        missing_nepse_pair_non_excluding: missingNepseRows.length,
        pos_excluded_rows: posExcluded,
        neg_excluded_rows: negExcluded,
        missing_nepse_rows: missingNepseRows,
      },
      exclusions,
      ca_hits_in_holds: { bonus: totalBonusHits, rights: totalRightsHits },
      pos_universe_testable_n: posEvents.length,
      pos_universe_distinct_dates: new Set(posEvents.map((e) => e.published_date)).size,
      pos_universe_distinct_fyq: new Set(posEvents.map((e) => e.fyqKey)).size,
      pos_universe_distinct_syms: new Set(posEvents.map((e) => e.symbol)).size,
      winsor_bounds_p1_p99: { lo: round(wLo), hi: round(wHi) },
      signal_counts: {
        pit_overlapping: sigPitAll.length,
        pit_non_overlapping: sigPitNonOverlap.length,
        pit_non_overlapping_mid_hold_missing_trades: midMissingTotal,
        retro_overlapping: sigRetroAll.length,
        retro_non_overlapping: sigRetroNonOverlap.length,
      },
      fee_hurdle_reconciliation_at_100k: {
        source: 'src/utils/nepseCostModel.ts#computeNepseCostBreakdown',
        dp_charged_on_buy: false,
        default_2026_09_16_avg_pct: round(avgCostDefault),
        alt_2026_09_22_avg_pct: round(avgCostAlt),
        by_regime_total: Object.fromEntries([...feeRegimeCounts.entries()].sort()),
      },
      primary_pit_non_overlapping_winsor_vs_bfi_ew: primary,
      sensitivity_pit_non_overlapping_raw_vs_bfi_ew: buildSplit(sigPitNonOverlap, false, 'BFI_EW'),
      sensitivity_pit_non_overlapping_winsor_vs_nepse_price_idx: buildSplit(sigPitNonOverlap, true, 'NEPSE'),
      sensitivity_pit_overlapping_winsor_vs_bfi_ew: buildSplit(sigPitAll, true, 'BFI_EW'),
      diagnostic_retro_non_overlapping_winsor_vs_bfi_ew: buildSplit(sigRetroNonOverlap, true, 'BFI_EW'),
      negative_prior_unranked_cohort: {
        raw_stock_ret: meanAndMedian(negEvents.map((e) => e.rawStockRet)),
        raw_excess_vs_bfi_ew: meanAndMedian(negEvents.map((e) => e.rawStockRet - e.rawBfiBenchRet)),
        winsor_excess_vs_bfi_ew: meanAndMedian(
          negEvents.map((e) => clip(e.rawStockRet, wLo, wHi) - clip(e.rawBfiBenchRet, wLo, wHi))
        ),
        raw_excess_vs_nepse_idx: meanAndMedian(
          negEvents.filter((e) => e.rawNepseRet !== null).map((e) => e.rawStockRet - e.rawNepseRet!)
        ),
        by_group: {
          MICROFINANCE: meanAndMedian(
            negEvents.filter((e) => e.group === 'MICROFINANCE').map((e) => e.rawStockRet - e.rawBfiBenchRet)
          ),
          'BANKING+DEVBANK+FINANCE': meanAndMedian(
            negEvents
              .filter((e) => e.group === 'BANKING+DEVBANK+FINANCE')
              .map((e) => e.rawStockRet - e.rawBfiBenchRet)
          ),
        },
      },
    };
  }

  const bc0 = runShift(0);
  const bc0NoNica = runShift(0, new Set(['NICA']));
  const bc1 = runShift(1);

  const output = {
    trial_id: 'TRIAL-0019',
    data_repo_sha: dataSha,
    data_prices_count: priceFiles.length,
    post_cutoff_price_files: postCutoffPriceFiles.map((f) => f.slice(0, 10)),
    post_cutoff_valid_close_rows: postCutoffValidCloseCount,
    post_cutoff_null_close_rows_skipped: postCutoffNullCloseCount,
    market_calendar: {
      total_sessions: marketCalendar.length,
      first: marketCalendar[0],
      last: marketCalendar[marketCalendar.length - 1],
    },
    eligible_bfis: eligibleSyms.length,
    deduped_dated_rows: dedupDatedRows.length,
    bonus_events_loaded: bonusCount,
    rights_events_loaded: rightsList,
    bc0_primary: bc0,
    bc0_excluding_nica_sensitivity: bc0NoNica,
    bc1_sensitivity: bc1,
  };

  console.log(JSON.stringify(output, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
