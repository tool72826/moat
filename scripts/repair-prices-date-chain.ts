/**
 * Atomic, snapshot-based chain repair for mislabelled / holiday-copy files in `data/prices/`.
 *
 * CRITICAL DESIGN (prevents cascading overwrites along +1-day chains):
 *   (a) Compute the COMPLETE `old_date -> true_date` mapping for ALL files FIRST
 *       (pre-break AND post-break; viking303 AND sharehub-live-v1-unadjusted).
 *   (b) Snapshot EVERY original file's raw bytes + SHA-256 into memory BEFORE any write.
 *   (c) Verify ZERO collisions: if two files map to the same `true_date`, verify their
 *       price/volume/turnover payloads are 100% identical (duplicate -> Class A quarantine);
 *       ABORT immediately if two distinct sessions ever claim the same `true_date`.
 *   (d) ONLY with `--apply` (and only in local mode):
 *       - Quarantine every Class A holiday/duplicate copy to `data/prices/_holiday_copy/`
 *         (NO deletions; original bytes preserved + metadata sidecar fields).
 *       - For every Class B mislabelled real session:
 *           1) Tombstone the original wrong-label file under `data/prices/_mislabelled/<old>.json`
 *              preserving original raw bytes + `true_date` + `original_sha256` + evidence.
 *           2) Write the re-keyed file to `data/prices/<true>.json` from the in-memory snapshot
 *              in ONE pass (updating `doc.date` and every row's `Date`/`date` + adding `_rekey_meta`).
 *       - Remove the obsolete wrong-label top-level file ONLY after verifying both the
 *         tombstone and the new-label file exist and parse as valid JSON.
 *       - Assert unique real session count AFTER == unique real session count BEFORE.
 *
 * Default mode is `--dry-run` (read-only). NEVER mutates anything without `--apply`.
 *
 * Usage:
 *   npx tsx scripts/repair-prices-date-chain.ts --remote --report /tmp/chain-plan.json  # dry-run plan
 *   npx tsx scripts/repair-prices-date-chain.ts --dry-run                                 # local dry-run
 *   npx tsx scripts/repair-prices-date-chain.ts --apply                                   # execute atomic repair
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const RAW_BASE = 'https://raw.githubusercontent.com/tool72826/nepse-data/main';
const TREE_API = 'https://api.github.com/repos/tool72826/nepse-data/git/trees/main?recursive=1';
const PRICES_DIR = path.join('data', 'prices');
const MISLABELLED_DIR = path.join(PRICES_DIR, '_mislabelled');
const HOLIDAY_COPY_DIR = path.join(PRICES_DIR, '_holiday_copy');
const DEFAULT_REPORT = path.join('data', 'derived', 'prices-chain-repair-report.json');
const DATE_FILE_RE = /^(\d{4}-\d{2}-\d{2})\.json$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const REF_SYMBOLS = ['NABIL', 'NICA', 'SCB', 'EBL', 'API', 'GBIME', 'HBL'];
const MIN_CONSENSUS_VOTES = 3;

interface HistoryBar {
  date: string;
  close: number;
  volume: number;
}

interface PriceDoc {
  date?: string;
  schema_version?: string;
  rows?: Array<Record<string, unknown>>;
  [k: string]: unknown;
}

interface FileSnapshot {
  fileDate: string;
  rawBytes: string;
  sha256: string;
  doc: PriceDoc;
  schemaVersion: string | null;
  rowCount: number;
  trueDate: string | null;
  votes: number;
  checked: number;
  shiftDays: number | null;
  inNepseIndex: boolean;
}

type ActionType =
  | 'KEEP_CLEAN'
  | 'KEEP_POST_HISTORY'
  | 'CLASS_A_QUARANTINE_HOLIDAY_COPY'
  | 'CLASS_B_REKEY_MISLABELLED';

interface PlannedAction {
  old_date: string;
  action: ActionType;
  target_true_date: string;
  schema_version: string | null;
  row_count: number;
  votes: string;
  shift_days: number | null;
  in_nepse_index: boolean;
  original_sha256: string;
  duplicate_of?: string;
  evidence: string;
}

function parseArgs(argv: string[]): { apply: boolean; forceRemote: boolean; reportPath: string | null } {
  let apply = false;
  let forceRemote = false;
  let reportPath: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--apply') apply = true;
    else if (a === '--dry-run') apply = false;
    else if (a === '--remote') forceRemote = true;
    else if (a === '--report' && argv[i + 1]) reportPath = argv[++i];
    else if (a.startsWith('--report=')) reportPath = a.slice('--report='.length);
  }
  return { apply, forceRemote, reportPath };
}

function sha256Hex(raw: string): string {
  return createHash('sha256').update(raw, 'utf8').digest('hex');
}

function toNum(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const s = typeof v === 'string' ? v.replace(/,/g, '').trim() : v;
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function daysBetween(earlierIso: string, laterIso: string): number {
  return Math.round((Date.parse(`${laterIso}T00:00:00Z`) - Date.parse(`${earlierIso}T00:00:00Z`)) / 86_400_000);
}

function payloadSignatureMatches(a: PriceDoc, b: PriceDoc): { identical: boolean; common: number; diff: number } {
  const rowMap = (doc: PriceDoc) => {
    const m = new Map<string, { p: number | null; v: number | null; t: number | null }>();
    for (const r of doc.rows ?? []) {
      const sym = String(r.Symbol ?? r.symbol ?? '').trim().toUpperCase();
      if (!sym) continue;
      m.set(sym, {
        p: toNum(r.Close ?? r.close ?? r.LTP ?? r.ltp),
        v: toNum(r['Qty.'] ?? r.Qty ?? r.qty ?? r.volume),
        t: toNum(r.Turnover ?? r.turnover),
      });
    }
    return m;
  };
  const ma = rowMap(a);
  const mb = rowMap(b);
  if (ma.size !== mb.size) return { identical: false, common: Math.min(ma.size, mb.size), diff: Math.abs(ma.size - mb.size) };
  let diff = 0;
  let common = 0;
  for (const [sym, va] of ma.entries()) {
    const vb = mb.get(sym);
    if (!vb) {
      diff++;
      continue;
    }
    common++;
    const sameP = va.p === vb.p || (va.p !== null && vb.p !== null && Math.abs(va.p - vb.p) <= 1e-4);
    const sameV = va.v === vb.v || (va.v !== null && vb.v !== null && Math.abs(va.v - vb.v) <= 1e-4);
    const sameT = va.t === vb.t || (va.t !== null && vb.t !== null && Math.abs(va.t - vb.t) <= 1e-2);
    if (!(sameP && sameV && sameT)) diff++;
  }
  return { identical: diff === 0, common, diff };
}

function matchTrueDate(
  doc: PriceDoc,
  refMaps: Map<string, Map<string, HistoryBar>>,
): { trueDate: string | null; votes: number; checked: number } {
  const votes = new Map<string, number>();
  let checked = 0;
  for (const sym of REF_SYMBOLS) {
    const row = (doc.rows ?? []).find((r) => String(r.Symbol ?? r.symbol ?? '').trim().toUpperCase() === sym);
    if (!row) continue;
    // Prefer Close, fall back to LTP only for consensus matching on pre-break / ShareHub schemas that lack Close.
    const p = toNum(row.Close ?? row.close ?? row.LTP ?? row.ltp);
    const v = toNum(row['Qty.'] ?? row.Qty ?? row.qty ?? row.volume);
    if (p === null || v === null) continue;
    checked++;
    const hitDates = new Set<string>();
    for (const [hd, hb] of refMaps.get(sym)!.entries()) {
      if (Math.abs(hb.close - p) <= 0.01 && Math.abs(hb.volume - v) <= 0.01) hitDates.add(hd);
    }
    for (const hd of hitDates) votes.set(hd, (votes.get(hd) ?? 0) + 1);
  }
  const best = [...votes.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  if (best && best[1] >= MIN_CONSENSUS_VOTES) {
    return { trueDate: best[0], votes: best[1], checked };
  }
  return { trueDate: null, votes: best ? best[1] : 0, checked };
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { 'User-Agent': 'moat-repair-prices-date-chain' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  return (await res.json()) as T;
}

async function main(): Promise<void> {
  const { apply, forceRemote, reportPath } = parseArgs(process.argv.slice(2));
  const hasLocal = existsSync(PRICES_DIR) && existsSync(path.join('data', 'history', 'daily'));
  const useRemote = forceRemote || !hasLocal;

  if (useRemote && apply) {
    throw new Error('Refusing --apply in --remote mode. Run --apply only with local data/ in GitHub Actions.');
  }
  if (useRemote && reportPath) {
    const norm = path.normalize(reportPath);
    if (norm === 'data' || norm.startsWith(`data${path.sep}`)) {
      throw new Error(`Refusing to write report inside data/ in --remote mode (${reportPath}).`);
    }
  }

  // Load reference histories + NEPSE index dates
  const refMaps = new Map<string, Map<string, HistoryBar>>();
  let historyMaxDate = '0000-00-00';
  const nepseSet = new Set<string>();

  if (useRemote) {
    const [nepseDoc, ...histDocs] = await Promise.all([
      fetchJson<{ rows?: Array<{ time?: string; date?: string }> }>(`${RAW_BASE}/data/index/NEPSE.json`),
      ...REF_SYMBOLS.map((sym) =>
        fetchJson<{ bars?: Array<{ date?: string; close?: number | string | null; volume?: number | string | null }> }>(
          `${RAW_BASE}/data/history/daily/${sym}.json`,
        ),
      ),
    ]);
    for (const r of nepseDoc.rows ?? []) {
      const d = (r.time ?? r.date ?? '').trim().slice(0, 10);
      if (ISO_DATE_RE.test(d)) nepseSet.add(d);
    }
    REF_SYMBOLS.forEach((sym, i) => {
      const m = new Map<string, HistoryBar>();
      for (const b of histDocs[i].bars ?? []) {
        const d = (b.date ?? '').trim().slice(0, 10);
        const c = toNum(b.close);
        const v = toNum(b.volume);
        if (ISO_DATE_RE.test(d) && c !== null && v !== null) {
          m.set(d, { date: d, close: c, volume: v });
          if (d > historyMaxDate) historyMaxDate = d;
        }
      }
      refMaps.set(sym, m);
    });
  } else {
    const nepseDoc = JSON.parse(readFileSync(path.join('data', 'index', 'NEPSE.json'), 'utf8')) as {
      rows?: Array<{ time?: string; date?: string }>;
    };
    for (const r of nepseDoc.rows ?? []) {
      const d = (r.time ?? r.date ?? '').trim().slice(0, 10);
      if (ISO_DATE_RE.test(d)) nepseSet.add(d);
    }
    for (const sym of REF_SYMBOLS) {
      const m = new Map<string, HistoryBar>();
      const p = path.join('data', 'history', 'daily', `${sym}.json`);
      if (existsSync(p)) {
        const doc = JSON.parse(readFileSync(p, 'utf8')) as {
          bars?: Array<{ date?: string; close?: number | string | null; volume?: number | string | null }>;
        };
        for (const b of doc.bars ?? []) {
          const d = (b.date ?? '').trim().slice(0, 10);
          const c = toNum(b.close);
          const v = toNum(b.volume);
          if (ISO_DATE_RE.test(d) && c !== null && v !== null) {
            m.set(d, { date: d, close: c, volume: v });
            if (d > historyMaxDate) historyMaxDate = d;
          }
        }
      }
      refMaps.set(sym, m);
    }
  }

  // (a) + (b): Enumerate ALL files and SNAPSHOT EVERY original file BEFORE any write
  let fileDates: string[] = [];
  if (useRemote) {
    const tree = await fetchJson<{ truncated?: boolean; tree: Array<{ path: string }> }>(TREE_API);
    if (tree.truncated) throw new Error('GitHub tree API truncated.');
    fileDates = tree.tree
      .map((n) => n.path)
      .filter((p) => /^data\/prices\/(\d{4}-\d{2}-\d{2})\.json$/.test(p))
      .map((p) => p.slice(12, 22))
      .sort();
  } else {
    fileDates = readdirSync(PRICES_DIR)
      .filter((f) => DATE_FILE_RE.test(f))
      .map((f) => f.slice(0, 10))
      .sort();
  }

  const snapshots = new Map<string, FileSnapshot>();
  for (let i = 0; i < fileDates.length; i += 10) {
    const batch = fileDates.slice(i, i + 10);
    await Promise.all(
      batch.map(async (fd) => {
        let rawBytes: string;
        if (useRemote) {
          const res = await fetch(`${RAW_BASE}/data/prices/${fd}.json`, {
            headers: { 'User-Agent': 'moat-repair-prices-date-chain' },
          });
          if (!res.ok) throw new Error(`HTTP ${res.status} fetching data/prices/${fd}.json`);
          rawBytes = await res.text();
        } else {
          rawBytes = readFileSync(path.join(PRICES_DIR, `${fd}.json`), 'utf8');
        }
        const doc = JSON.parse(rawBytes) as PriceDoc;
        const { trueDate, votes, checked } = matchTrueDate(doc, refMaps);
        snapshots.set(fd, {
          fileDate: fd,
          rawBytes,
          sha256: sha256Hex(rawBytes),
          doc,
          schemaVersion: typeof doc.schema_version === 'string' ? doc.schema_version : null,
          rowCount: Array.isArray(doc.rows) ? doc.rows.length : 0,
          trueDate,
          votes,
          checked,
          shiftDays: trueDate ? daysBetween(trueDate, fd) : null,
          inNepseIndex: nepseSet.has(fd),
        });
      }),
    );
  }

  // Group by effective true date to detect ALL duplicates & verify ZERO conflicting sessions
  const byTrueDate = new Map<string, FileSnapshot[]>();
  const postHistoryFiles: FileSnapshot[] = [];

  for (const fd of fileDates) {
    const snap = snapshots.get(fd)!;
    if (!snap.trueDate) {
      if (fd > historyMaxDate) {
        postHistoryFiles.push(snap);
        continue;
      }
      throw new Error(
        `ABORT: Cannot determine true date for ${fd} (<= historyMaxDate ${historyMaxDate}; votes=${snap.votes}/${snap.checked}).`,
      );
    }
    const list = byTrueDate.get(snap.trueDate) ?? [];
    list.push(snap);
    byTrueDate.set(snap.trueDate, list);
  }

  const actions: PlannedAction[] = [];
  const finalSessionByTrueDate = new Map<string, FileSnapshot>();
  const conflicts: Array<{ true_date: string; files: string[]; diff: number }> = [];

  for (const [trueDate, group] of [...byTrueDate.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    // Choose canonical source: prefer exact filename match (fd === trueDate), otherwise earliest filename.
    const sorted = [...group].sort((a, b) => {
      if (a.fileDate === trueDate) return -1;
      if (b.fileDate === trueDate) return 1;
      return a.fileDate.localeCompare(b.fileDate);
    });
    const canonical = sorted[0];

    // (c) Verify EVERY duplicate carries an IDENTICAL payload; abort on any real conflict!
    for (const dup of sorted.slice(1)) {
      const cmp = payloadSignatureMatches(canonical.doc, dup.doc);
      if (!cmp.identical) {
        conflicts.push({ true_date: trueDate, files: [canonical.fileDate, dup.fileDate], diff: cmp.diff });
      }
    }

    finalSessionByTrueDate.set(trueDate, canonical);

    if (canonical.fileDate === trueDate) {
      actions.push({
        old_date: canonical.fileDate,
        action: 'KEEP_CLEAN',
        target_true_date: trueDate,
        schema_version: canonical.schemaVersion,
        row_count: canonical.rowCount,
        votes: `${canonical.votes}/${canonical.checked}`,
        shift_days: 0,
        in_nepse_index: canonical.inNepseIndex,
        original_sha256: canonical.sha256,
        evidence: `Matches history/daily ${trueDate} (${canonical.votes}/${canonical.checked} ref syms), 0d shift.`,
      });
    } else {
      actions.push({
        old_date: canonical.fileDate,
        action: 'CLASS_B_REKEY_MISLABELLED',
        target_true_date: trueDate,
        schema_version: canonical.schemaVersion,
        row_count: canonical.rowCount,
        votes: `${canonical.votes}/${canonical.checked}`,
        shift_days: canonical.shiftDays,
        in_nepse_index: canonical.inNepseIndex,
        original_sha256: canonical.sha256,
        evidence: `Mislabelled real session: holds history/daily ${trueDate} (${canonical.votes}/${canonical.checked} ref syms, shift=${canonical.shiftDays}d).`,
      });
    }

    for (const dup of sorted.slice(1)) {
      actions.push({
        old_date: dup.fileDate,
        action: 'CLASS_A_QUARANTINE_HOLIDAY_COPY',
        target_true_date: trueDate,
        schema_version: dup.schemaVersion,
        row_count: dup.rowCount,
        votes: `${dup.votes}/${dup.checked}`,
        shift_days: dup.shiftDays,
        in_nepse_index: dup.inNepseIndex,
        original_sha256: dup.sha256,
        duplicate_of: canonical.fileDate,
        evidence: `Exact duplicate/holiday copy of ${canonical.fileDate} (true session ${trueDate}, ${dup.votes}/${dup.checked} ref syms, 0 row diffs).`,
      });
    }
  }

  for (const snap of postHistoryFiles) {
    finalSessionByTrueDate.set(snap.fileDate, snap);
    actions.push({
      old_date: snap.fileDate,
      action: 'KEEP_POST_HISTORY',
      target_true_date: snap.fileDate,
      schema_version: snap.schemaVersion,
      row_count: snap.rowCount,
      votes: `${snap.votes}/${snap.checked}`,
      shift_days: null,
      in_nepse_index: snap.inNepseIndex,
      original_sha256: snap.sha256,
      evidence: `After history/daily max date (${historyMaxDate}); kept untouched.`,
    });
  }

  if (conflicts.length > 0) {
    throw new Error(`ABORT: ${conflicts.length} true_date payload conflict(s) detected: ${JSON.stringify(conflicts)}`);
  }

  actions.sort((a, b) => a.old_date.localeCompare(b.old_date));

  const classAActions = actions.filter((a) => a.action === 'CLASS_A_QUARANTINE_HOLIDAY_COPY');
  const classBActions = actions.filter((a) => a.action === 'CLASS_B_REKEY_MISLABELLED');
  const keepClean = actions.filter((a) => a.action === 'KEEP_CLEAN');
  const keepPost = actions.filter((a) => a.action === 'KEEP_POST_HISTORY');
  const uniqueRealSessionsBefore = finalSessionByTrueDate.size;

  const summary = {
    mode: useRemote ? 'remote' : 'local',
    applied: false,
    history_daily_max_date: historyMaxDate,
    files_before: fileDates.length,
    unique_real_sessions_before: uniqueRealSessionsBefore,
    keep_clean_count: keepClean.length,
    keep_post_history_count: keepPost.length,
    class_a_holiday_copy_count: classAActions.length,
    class_b_rekey_count: classBActions.length,
    conflicts_count: conflicts.length,
    expected_files_after: keepClean.length + keepPost.length + classBActions.length,
    sessions_lost_check: 'PENDING_APPLY',
  };

  if (apply) {
    const appliedAt = new Date().toISOString();
    mkdirSync(MISLABELLED_DIR, { recursive: true });
    mkdirSync(HOLIDAY_COPY_DIR, { recursive: true });

    // Step 1: Write ALL tombstones for Class B and quarantine copies for Class A (zero deletions yet!)
    for (const act of classAActions) {
      const snap = snapshots.get(act.old_date)!;
      const quarantineDoc = {
        quarantine_type: 'CLASS_A_HOLIDAY_COPY',
        quarantined_at: appliedAt,
        original_file_date: act.old_date,
        duplicate_of_file_date: act.duplicate_of,
        true_trading_date: act.target_true_date,
        original_sha256: act.original_sha256,
        evidence: act.evidence,
        original_raw_json: snap.rawBytes,
      };
      writeFileSync(path.join(HOLIDAY_COPY_DIR, `${act.old_date}.json`), `${JSON.stringify(quarantineDoc, null, 2)}\n`, 'utf8');
    }

    for (const act of classBActions) {
      const snap = snapshots.get(act.old_date)!;
      const tombstoneDoc = {
        tombstone_type: 'CLASS_B_MISLABELLED_REAL_SESSION',
        tombstoned_at: appliedAt,
        original_file_date: act.old_date,
        true_trading_date: act.target_true_date,
        shift_days: act.shift_days,
        original_sha256: act.original_sha256,
        evidence: act.evidence,
        original_raw_json: snap.rawBytes,
      };
      writeFileSync(path.join(MISLABELLED_DIR, `${act.old_date}.json`), `${JSON.stringify(tombstoneDoc, null, 2)}\n`, 'utf8');
    }

    // Step 2: Write ALL re-keyed files from the IN-MEMORY SNAPSHOT in ONE pass (no cascading overwrite!)
    const rekeyTargets = new Set<string>();
    for (const act of classBActions) {
      const snap = snapshots.get(act.old_date)!;
      const cloned: PriceDoc = JSON.parse(snap.rawBytes) as PriceDoc;
      cloned.date = act.target_true_date;
      if (Array.isArray(cloned.rows)) {
        for (const r of cloned.rows) {
          if ('Date' in r) r.Date = act.target_true_date;
          if ('date' in r) r.date = act.target_true_date;
        }
      }
      cloned._rekey_meta = {
        rekeyed_at: appliedAt,
        original_file_date: act.old_date,
        true_trading_date: act.target_true_date,
        shift_days: act.shift_days,
        original_sha256: act.original_sha256,
        evidence: act.evidence,
      };
      const outFile = path.join(PRICES_DIR, `${act.target_true_date}.json`);
      writeFileSync(outFile, `${JSON.stringify(cloned, null, 2)}\n`, 'utf8');
      // Verify immediately that the written file parses cleanly
      JSON.parse(readFileSync(outFile, 'utf8'));
      rekeyTargets.add(act.target_true_date);
    }

    // Step 3: Remove obsolete wrong-label top-level files ONLY if NOT a target of another re-key
    //         and ONLY after confirming quarantine/tombstone + target exist.
    for (const act of classAActions) {
      const qPath = path.join(HOLIDAY_COPY_DIR, `${act.old_date}.json`);
      if (!existsSync(qPath)) throw new Error(`Missing quarantine file ${qPath}; aborting unlink.`);
      if (!rekeyTargets.has(act.old_date)) {
        const oldPath = path.join(PRICES_DIR, `${act.old_date}.json`);
        if (existsSync(oldPath)) unlinkSync(oldPath);
      }
    }
    for (const act of classBActions) {
      const tPath = path.join(MISLABELLED_DIR, `${act.old_date}.json`);
      const targetPath = path.join(PRICES_DIR, `${act.target_true_date}.json`);
      if (!existsSync(tPath) || !existsSync(targetPath)) {
        throw new Error(`Missing tombstone or target for ${act.old_date} -> ${act.target_true_date}; aborting unlink.`);
      }
      if (!rekeyTargets.has(act.old_date)) {
        const oldPath = path.join(PRICES_DIR, `${act.old_date}.json`);
        if (existsSync(oldPath)) unlinkSync(oldPath);
      }
    }

    // Step 4: Post-apply session count assertion
    const filesAfter = readdirSync(PRICES_DIR)
      .filter((f) => DATE_FILE_RE.test(f))
      .map((f) => f.slice(0, 10))
      .sort();
    const missingReal = [...finalSessionByTrueDate.keys()].filter((d) => !filesAfter.includes(d));
    if (missingReal.length > 0) {
      throw new Error(`POST-APPLY ASSERTION FAILED: missing real session(s): ${missingReal.join(', ')}`);
    }
    if (filesAfter.length !== uniqueRealSessionsBefore) {
      throw new Error(
        `POST-APPLY ASSERTION FAILED: expected ${uniqueRealSessionsBefore} files, found ${filesAfter.length}`,
      );
    }
    summary.applied = true;
    (summary as Record<string, unknown>).files_after = filesAfter.length;
    summary.sessions_lost_check = 'PASS (0 sessions lost)';
  }

  const report = {
    schema_version: '1.0',
    generated_at: new Date().toISOString(),
    summary,
    class_a_quarantine: classAActions,
    class_b_rekey: classBActions,
    keep_post_history: keepPost,
    conflicts,
  };

  const outPath = reportPath ?? DEFAULT_REPORT;
  mkdirSync(path.dirname(outPath), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  console.log(
    JSON.stringify(
      {
        report: outPath,
        summary,
        class_b_rekey_map: classBActions.map((a) => `${a.old_date} -> ${a.target_true_date} (${a.shift_days}d, ${a.votes})`),
        class_a_quarantine_dates: classAActions.map((a) => `${a.old_date} (dup of ${a.duplicate_of} / true ${a.target_true_date})`),
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
