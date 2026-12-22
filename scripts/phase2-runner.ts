/**
 * PHASE 2 RUNNER — signal families under the trial registry + CPCV.
 * ------------------------------------------------------------------
 * The order of operations is the whole point:
 *
 *   1. load the data floor (contract-gated, honest counts)
 *   2. for each family: REGISTER the hypothesis and the purged split
 *      in the append-only trial registry BEFORE looking at returns
 *   3. build the family's return stream (fixed rule, no fitting)
 *   4. CPCV evaluation: pooled single-pass sample (every observation
 *      once) + combinatorial fold-mean SR
 *   5. Deflated Sharpe Ratio with N = registry.nTrials() (including
 *      this trial — the count is the point)
 *   6. lifecycle decision:  DSR >= 0.95 champion · 0.5..0.95 shadow ·
 *      < 0.5 (or SR <= 0) killed
 *   7. kill-criteria verdict: any champion => PASS; all decidable
 *      killed => DATA_PROBLEM (fix the data, do NOT stack models);
 *      insufficient-depth families stay 'registered' (pending)
 *
 * Env:
 *   ENGINE_DB_PATH         sqlite floor (default: ../../db/custom.db
 *                          relative to this script, i.e. the sandbox
 *                          project root db)
 *   ENGINE_REGISTRY_PATH   trials.jsonl (default: db/engine/trials.jsonl
 *                          relative to the PORT BUNDLE root — run from
 *                          port/nepse-stonk so state stays in the bundle)
 *   ENGINE_REPORT_PATH     report JSON (default: db/engine/phase2-report.json)
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { loadDataFloor } from '../server/services/engine-core/datafloor';
import {
  EVENT_DRIFT_SPEC,
  FLOW_SPEC,
  MOMENTUM_SPEC,
  eventDriftExcessStream,
  flowImbalanceStream,
  momentumExcessStream,
  type FamilyResult,
} from '../server/services/engine-core/signals';
import {
  DEFAULT_CPCV,
  cpcvEvaluate,
  type CpcvConfig,
} from '../server/services/engine-core/cpcv';
import {
  TrialRegistry,
  annualizeSharpe,
  deflatedSharpeRatio,
  probabilisticSharpeRatio,
} from '../server/services/engine-core/trial-registry';

/* ---------------- config ------------------------------------------------- */

const PORT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'); // port/nepse-stonk
const dbPath = process.env.ENGINE_DB_PATH ?? path.resolve(PORT_ROOT, '..', '..', 'db', 'custom.db');
const registryPath = process.env.ENGINE_REGISTRY_PATH ?? path.join(PORT_ROOT, 'db', 'engine', 'trials.jsonl');
const reportPath = process.env.ENGINE_REPORT_PATH ?? path.join(PORT_ROOT, 'db', 'engine', 'phase2-report.json');
const CPCV: CpcvConfig = DEFAULT_CPCV; // G=6, T=2, purge=5, embargo=5
const CHAMPION_DSR = 0.95;
const SHADOW_DSR = 0.5;

/* ---------------- evaluation -------------------------------------------- */

interface FamilyVerdict {
  family: string;
  trialId: string | null;
  registered: boolean;
  evaluated: boolean;
  insufficientReason?: string;
  nObs: number | null;
  sr: number | null;
  srAnnualized: number | null;
  foldMeanSr: number | null;
  skew: number | null;
  kurt: number | null;
  psr: number | null;
  dsr: number | null;
  nTrials: number | null;
  decision: string;
  notes: Record<string, number | string>;
}

function paramsHash(params: Record<string, number | string>): string {
  return createHash('sha1').update(JSON.stringify(params)).digest('hex').slice(0, 12);
}

function evaluateFamily(
  registry: TrialRegistry,
  result: FamilyResult,
  firstDate: string | null,
  lastDate: string | null
): FamilyVerdict {
  const { spec } = result;

  // 2. register BEFORE evaluation
  const reg = registry.register({
    family: spec.family,
    hypothesis: spec.hypothesis,
    paramsHash: paramsHash(spec.params),
    split: {
      trainStart: firstDate ?? 'n/a',
      trainEnd: lastDate ?? 'n/a',
      testStart: firstDate ?? 'n/a',
      testEnd: lastDate ?? 'n/a',
      embargoDays: CPCV.embargo,
    },
    notes: `CPCV G=${CPCV.groups} T=${CPCV.testPerFold} purge=${CPCV.purge} embargo=${CPCV.embargo}; params=${JSON.stringify(spec.params)}`,
  });
  if (reg.blocked) {
    return {
      family: spec.family,
      trialId: null,
      registered: false,
      evaluated: false,
      nObs: null, sr: null, srAnnualized: null, foldMeanSr: null, skew: null,
      kurt: null, psr: null, dsr: null, nTrials: null,
      decision: `BLOCKED: ${reg.reason}`,
      notes: result.notes,
    };
  }
  const trialId = reg.trialId!;
  const nTrials = registry.nTrials(); // includes THIS trial

  // insufficient depth => stays registered, no fake verdict
  if (result.insufficientReason || result.stream.length < 30) {
    return {
      family: spec.family,
      trialId,
      registered: true,
      evaluated: false,
      insufficientReason: result.insufficientReason ?? `stream too short (${result.stream.length} obs)`,
      nObs: result.stream.length,
      sr: null, srAnnualized: null, foldMeanSr: null, skew: null,
      kurt: null, psr: null, dsr: null, nTrials,
      decision: 'registered (pending data depth)',
      notes: result.notes,
    };
  }

  // 3-4. CPCV evaluation
  const rets = result.stream.map((d) => d.ret);
  const ev = cpcvEvaluate(rets, CPCV);
  const m = ev.pooled;

  // 5. DSR
  const dsrInput = {
    sr: m.sr,
    nObs: m.n,
    skew: Number.isFinite(m.skew) ? m.skew : 0,
    kurt: Number.isFinite(m.kurt) ? m.kurt : 3,
    nTrials,
  };
  const dsr = deflatedSharpeRatio(dsrInput);
  const psr = probabilisticSharpeRatio(m.sr, m.n, dsrInput.skew, dsrInput.kurt);

  // measured observations/year for display
  const years =
    firstDate && lastDate && result.stream.length > 1
      ? (Date.parse(lastDate) - Date.parse(firstDate)) / (365.25 * 86_400_000)
      : NaN;
  const obsPerYear = Number.isFinite(years) && years > 0 ? result.stream.length / years : NaN;
  const srAnn = Number.isFinite(obsPerYear) ? annualizeSharpe(m.sr, obsPerYear) : null;

  // 6. lifecycle
  const metrics = {
    sr: m.sr,
    nObs: m.n,
    hitRate: rets.filter((r) => r > 0).length / rets.length,
    trades: result.stream.length,
    foldMeanSr: ev.foldMeanSr,
  };
  let decision: string;
  if (!Number.isFinite(dsr) || m.sr <= 0 || dsr < SHADOW_DSR) {
    registry.decide(trialId, 'killed', `DSR ${dsr == null ? 'n/a' : dsr.toFixed(3)} < ${SHADOW_DSR} (or SR<=0): indistinguishable from selection noise`, metrics, dsrInput);
    decision = 'killed';
  } else if (dsr < CHAMPION_DSR) {
    registry.decide(trialId, 'shadow', `DSR ${dsr.toFixed(3)} in [${SHADOW_DSR},${CHAMPION_DSR}) — promising, not yet champion`, metrics, dsrInput);
    decision = 'shadow';
  } else {
    registry.decide(trialId, 'shadow', 'promoted to champion', metrics, dsrInput);
    registry.decide(trialId, 'champion', `DSR ${dsr.toFixed(3)} >= ${CHAMPION_DSR}`, metrics, dsrInput);
    decision = 'champion';
  }

  return {
    family: spec.family,
    trialId,
    registered: true,
    evaluated: true,
    nObs: m.n,
    sr: m.sr,
    srAnnualized: srAnn,
    foldMeanSr: ev.foldMeanSr,
    skew: dsrInput.skew,
    kurt: dsrInput.kurt,
    psr: psr == null ? null : Number(psr.toFixed(4)),
    dsr: dsr == null ? null : Number(dsr.toFixed(4)),
    nTrials,
    decision,
    notes: result.notes,
  };
}

/* ---------------- main --------------------------------------------------- */

async function main() {
  console.log('=== PHASE 2: signal families under trial registry + CPCV ===');
  console.log(`db      : ${dbPath}`);
  console.log(`registry: ${registryPath}`);
  console.log(`CPCV    : G=${CPCV.groups} T=${CPCV.testPerFold} purge=${CPCV.purge} embargo=${CPCV.embargo}`);

  const floor = loadDataFloor(dbPath);
  const L = floor.loadReport;
  console.log(
    `\ndata floor: ${L.symbols.length} symbols, ${L.barsLoaded} close-tier bars ` +
    `(strict-contract tier: ${L.strictValid}; tolerated: ${L.closeTierOpenDefects} open-band, ${L.closeTierTurnoverDefects} turnover), ` +
    `${L.indexBars} index bars, ${L.events} events, ${L.floorsheetDays} floorsheet days (${L.floorsheetRows} rows)`
  );
  console.log(`span      : ${L.firstDate} → ${L.lastDate} (close tier)`);
  if (L.barsRejected > 0) console.log(`close-tier rejects: ${L.barsRejected} — ${JSON.stringify(L.rejectReasons)}`);

  const registry = new TrialRegistry(registryPath);

  const families: FamilyResult[] = [
    momentumExcessStream(floor),
    eventDriftExcessStream(floor),
    flowImbalanceStream(floor),
  ];

  const verdicts: FamilyVerdict[] = families.map((f) =>
    evaluateFamily(registry, f, L.firstDate, L.lastDate)
  );

  // The Medallion loop: a KILLED trial is information. If the
  // event-drift family was killed with a NEGATIVE SR (drift runs
  // DOWN after dividend announcements — sell-the-news), register
  // the INVERSE as a NEW pre-registered hypothesis and evaluate it
  // with N including every trial so far. No silent flip-fishing.
  const drift = verdicts.find((v) => v.family === 'event-drift');
  if (drift && drift.evaluated && drift.sr != null && drift.sr < 0) {
    const primary = families.find((f) => f.spec.family === 'event-drift')!;
    const inverse: FamilyResult = {
      spec: {
        family: 'event-drift-inverse',
        hypothesis:
          `Post-DIVIDEND_CASH/DIVIDEND_BONUS announcement drift in NEPSE runs DOWN (${drift.trialId} killed on negative SR): underweighting/excluding the announced symbol from the first close after announcedAt for 10 sessions earns positive per-event cumulative excess vs the NEPSE index, with corrected DSR >= 0.95 at the current trial count.`,
        params: { ...primary.spec.params, informedBy: `${drift.trialId} kill`, direction: 'underweight' },
      },
      stream: primary.stream.map((d) => ({ date: d.date, ret: -d.ret })),
      details: primary.details?.map((d) => ({ ...d, ret: -d.ret })),
      notes: { ...primary.notes, informedBy: `${drift.trialId} kill (inverse)` },
    };
    verdicts.push(evaluateFamily(registry, inverse, L.firstDate, L.lastDate));
  }

  // Attribution diagnostics for the event family (both directions):
  // split per-event excess by book-closure contamination, plus the
  // announcement-month histogram (fiscal-year seasonality — the
  // i.i.d. caveat across season-clustered events, stated honestly).
  const primary = families.find((f) => f.spec.family === 'event-drift');
  if (primary?.details && primary.details.length > 0) {
    const closures = floor.events
      .filter((e) => e.type === 'BOOK_CLOSURE' && e.eventDate && e.symbol)
      .map((e) => ({ sym: e.symbol!, date: e.eventDate! }));
    const contaminated: number[] = [];
    const clean: number[] = [];
    const byMonth = new Map<string, number>();
    for (const d of primary.details) {
      const m = d.announcedAt.slice(5, 7);
      byMonth.set(m, (byMonth.get(m) ?? 0) + 1);
      const hit = closures.find(
        (c) => c.sym === d.sym && c.date > d.announcedAt && c.date <= d.lastDate
      );
      (hit ? contaminated : clean).push(d.ret);
    }
    const stat = (xs: number[]) => {
      if (xs.length < 2) return null;
      const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
      const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (xs.length - 1));
      return { n: xs.length, meanPct: Number((mean * 100).toFixed(2)), sr: Number((mean / sd).toFixed(3)) };
    };
    const attribution = {
      bookCloseInsideWindow: stat(contaminated), // mechanical ex-drop + behavioral
      noBookCloseInWindow: stat(clean), // behavioral only
      announcementsByMonth: Object.fromEntries([...byMonth.entries()].sort()),
    };
    const driftVerdict = verdicts.find((v) => v.family === 'event-drift');
    if (driftVerdict) driftVerdict.notes.attribution = JSON.stringify(attribution) as unknown as string;
    const invVerdict = verdicts.find((v) => v.family === 'event-drift-inverse');
    if (invVerdict) invVerdict.notes.attribution = JSON.stringify(attribution) as unknown as string;
    console.log(
      `\nevent attribution — book-close inside hold: ${JSON.stringify(attribution.bookCloseInsideWindow)} | clean window: ${JSON.stringify(attribution.noBookCloseInWindow)}`
    );
  }

  // 7. kill-criteria verdict
  const decidable = verdicts.filter((v) => v.evaluated);
  const champions = verdicts.filter((v) => v.decision === 'champion');
  const pending = verdicts.filter((v) => v.registered && !v.evaluated);
  const verdict =
    champions.length > 0
      ? 'PASS'
      : decidable.length === 0
        ? 'NOT_ENOUGH_DATA'
        : 'DATA_PROBLEM';
  const verdictDetail =
    verdict === 'PASS'
      ? `${champions.map((c) => c.family).join(', ')} cleared corrected DSR ≥ ${CHAMPION_DSR}`
      : verdict === 'DATA_PROBLEM'
        ? `no decidable family passed (DSR≥${CHAMPION_DSR}): momentum/event-drift both killed — fix the data floor before stacking models${pending.length > 0 ? `; ${pending.map((p) => p.family).join(', ')} pending depth` : ''}`
        : 'no family had enough depth to evaluate';

  /* ---- console table ---- */
  const fmt = (x: number | null) => (x == null || !Number.isFinite(x) ? '—' : x.toFixed(4));
  console.log('\nfamily            trial   nObs      SR/obs    SR*ann    foldSR    DSR     decision');
  console.log('-'.repeat(96));
  for (const v of verdicts) {
    console.log(
      `${v.family.padEnd(17)} ${(v.trialId ?? '—').padEnd(6)} ${String(v.nObs ?? '—').padEnd(9)} ` +
      `${fmt(v.sr).padEnd(10)} ${fmt(v.srAnnualized).padEnd(10)} ${fmt(v.foldMeanSr).padEnd(10)} ` +
      `${fmt(v.dsr).padEnd(8)} ${v.decision}`
    );
    if (v.insufficientReason) console.log(`    (pending: ${v.insufficientReason})`);
  }
  console.log('-'.repeat(96));
  console.log(`VERDICT: ${verdict} — ${verdictDetail}`);
  console.log(`registry: ${registryPath} (${registry.nTrials()} trials) → ${registry.stats().byStatus ? JSON.stringify(registry.stats().byStatus) : '{}'}`);

  /* ---- persist report ---- */
  const report = {
    generatedAt: new Date().toISOString(),
    db: dbPath,
    dataFloor: L,
    cpcv: CPCV,
    thresholds: { championDsr: CHAMPION_DSR, shadowDsr: SHADOW_DSR },
    families: verdicts,
    killCriteria: { verdict, verdictDetail },
    registry: registry.stats(),
  };
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
  console.log(`report: ${reportPath}`);
}

void main();
