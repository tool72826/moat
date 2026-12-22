/**
 * FILE STORE (Phase 1)
 * ------------------------------------------------------------------
 * Immutable raw landing zone + parsed JSONL + manifests, all under
 * db/engine/data/. Raw files are never rewritten (backtest
 * reproducibility: the exact bytes a backtest saw stay on disk).
 * Parsed files are append-only JSONL keyed by deterministic ids.
 *
 * Layout:
 *   raw/floorsheet/YYYY-MM-DD.csv          — community archive download
 *   raw/nepse/company-news.json            — corpus snapshot (overwritten; corpus is cumulative)
 *   raw/nepse/exchange-messages.json        — active window snapshot
 *   raw/nepse/holidays-YYYY.json            — holiday calendar per year
 *   parsed/floorsheet/YYYY-MM-DD.jsonl     — contract-valid trades
 *   parsed/events/events.jsonl             — ontology events (append-only, dedupe by eventId)
 *   parsed/events/exchange-messages.jsonl   — ex-date adjustment events
 *   parsed/calendar/holidays.json          — merged holiday cache (all years)
 *   manifests/floorsheet-days.json          — per-day ingestion manifests
 *   audit/phase1-audit.json                — kill-criteria verdict
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import type { DayManifest } from './types';

const DEFAULT_BASE = path.join(process.cwd(), 'db', 'engine', 'data');

export function dataDir(): string {
  return process.env.ENGINE_DATA_DIR ?? DEFAULT_BASE;
}

/* ---------------- generic helpers ---------------------------------------- */

export function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

export function writeJson(relPath: string, value: unknown): string {
  const abs = path.join(dataDir(), relPath);
  ensureDir(path.dirname(abs));
  fs.writeFileSync(abs, JSON.stringify(value, null, 2), 'utf8');
  return abs;
}

export function readJson<T>(relPath: string): T | null {
  const abs = path.join(dataDir(), relPath);
  if (!fs.existsSync(abs)) return null;
  try {
    return JSON.parse(fs.readFileSync(abs, 'utf8')) as T;
  } catch {
    return null;
  }
}

export function writeText(relPath: string, text: string): string {
  const abs = path.join(dataDir(), relPath);
  ensureDir(path.dirname(abs));
  fs.writeFileSync(abs, text, 'utf8');
  return abs;
}

export function readText(relPath: string): string | null {
  const abs = path.join(dataDir(), relPath);
  if (!fs.existsSync(abs)) return null;
  return fs.readFileSync(abs, 'utf8');
}

export function exists(relPath: string): boolean {
  return fs.existsSync(path.join(dataDir(), relPath));
}

export function listFiles(relDir: string): string[] {
  const abs = path.join(dataDir(), relDir);
  if (!fs.existsSync(abs)) return [];
  return fs.readdirSync(abs).filter((f) => !f.startsWith('.'));
}

/* ---------------- JSONL (append-only, id-deduped) ------------------------ */

export function readJsonl<T>(relPath: string): T[] {
  const abs = path.join(dataDir(), relPath);
  if (!fs.existsSync(abs)) return [];
  const out: T[] = [];
  for (const line of fs.readFileSync(abs, 'utf8').split('\n')) {
    const t = line.trim();
    if (!t) continue;
    try {
      out.push(JSON.parse(t) as T);
    } catch {
      /* corrupted line: skip, the JSONL is append-only and repairable */
    }
  }
  return out;
}

/** Append objects whose key value is not yet present in the file —
 *  deduped against BOTH the existing file AND within the incoming
 *  batch (re-published corpus rows emit identical events).
 *  Returns [appended, skipped]. */
export function appendJsonlDeduped<T>(relPath: string, items: T[], keyOf: (item: T) => string): [number, number] {
  const existing = readJsonl<T>(relPath).map(keyOf);
  const seen = new Set<string>(existing);
  const fresh: T[] = [];
  let skipped = 0;
  for (const item of items) {
    const k = keyOf(item);
    if (seen.has(k)) {
      skipped++;
      continue;
    }
    seen.add(k);
    fresh.push(item);
  }
  if (fresh.length > 0) {
    const abs = path.join(dataDir(), relPath);
    ensureDir(path.dirname(abs));
    fs.appendFileSync(abs, fresh.map((i) => JSON.stringify(i)).join('\n') + '\n', 'utf8');
  }
  return [fresh.length, skipped];
}

/** Idempotent full rewrite (used for the live-tape day file, which the
 *  official API may extend intraday before brokers unmask after close). */
export function writeJsonl<T>(relPath: string, items: T[]): void {
  const abs = path.join(dataDir(), relPath);
  ensureDir(path.dirname(abs));
  fs.writeFileSync(abs, items.map((i) => JSON.stringify(i)).join('\n') + '\n', 'utf8');
}

/* ---------------- floorsheet day manifests ------------------------------- */

const DAY_MANIFEST_PATH = 'manifests/floorsheet-days.json';

export function loadDayManifests(): Record<string, DayManifest> {
  return readJson<Record<string, DayManifest>>(DAY_MANIFEST_PATH) ?? {};
}

export function saveDayManifest(entry: DayManifest): void {
  const all = loadDayManifests();
  all[entry.date] = entry;
  writeJson(DAY_MANIFEST_PATH, all);
}

export function dayManifestFor(date: string): DayManifest | null {
  return loadDayManifests()[date] ?? null;
}

/* ---------------- parsed floorsheet helpers ------------------------------- */

export function floorsheetParsedPath(date: string): string {
  return path.join('parsed', 'floorsheet', `${date}.jsonl`);
}

export function floorsheetRawPath(date: string): string {
  return path.join('raw', 'floorsheet', `${date}.csv`);
}

export function floorsheetDayRows(date: string): unknown[] {
  return readJsonl(floorsheetParsedPath(date));
}

export function parsedFloorsheetDates(): string[] {
  return listFiles('parsed/floorsheet')
    .filter((f) => f.endsWith('.jsonl'))
    .map((f) => f.replace(/\.jsonl$/, ''))
    .sort();
}
