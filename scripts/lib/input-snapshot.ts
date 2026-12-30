import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

export interface InputEntrySnapshot {
  path: string;
  exists: boolean;
  size_bytes: number | null;
  file_count?: number;
}

export interface VintageCounts {
  calendar_entry_count: number | null;
  price_file_count: number | null;
  matched_notice_count: number | null;
}

export interface InputSnapshot {
  inputs: InputEntrySnapshot[];
  counts: VintageCounts;
}

export interface BuildInputSnapshotOptions {
  rootDir?: string;
  inputPaths: string[];
  countsOverride?: Partial<VintageCounts>;
}

const DEFAULT_CALENDAR_REL = 'data/calendar/corporate-actions.json';
const DEFAULT_PRICES_REL = 'data/prices';
const DEFAULT_NOTICES_REL = 'data/derived/price-adjusted-notices.json';
const RE_PRICE_FILE = /^\d{4}-\d{2}-\d{2}\.json$/;

function toPosixRel(p: string): string {
  return p.split(path.sep).join('/');
}

function inspectInput(rootDir: string, relOrAbs: string): InputEntrySnapshot {
  const abs = path.isAbsolute(relOrAbs) ? relOrAbs : path.join(rootDir, relOrAbs);
  const displayPath = path.isAbsolute(relOrAbs)
    ? toPosixRel(path.relative(rootDir, relOrAbs) || relOrAbs)
    : toPosixRel(relOrAbs);

  if (!existsSync(abs)) {
    return { path: displayPath, exists: false, size_bytes: null };
  }

  const st = statSync(abs);
  if (st.isFile()) {
    return { path: displayPath, exists: true, size_bytes: st.size };
  }

  if (st.isDirectory()) {
    let totalBytes = 0;
    let fileCount = 0;
    for (const name of readdirSync(abs)) {
      if (!name.endsWith('.json')) continue;
      const childAbs = path.join(abs, name);
      const childSt = statSync(childAbs);
      if (childSt.isFile()) {
        totalBytes += childSt.size;
        fileCount++;
      }
    }
    return {
      path: displayPath,
      exists: true,
      size_bytes: totalBytes,
      file_count: fileCount,
    };
  }

  return { path: displayPath, exists: true, size_bytes: null };
}

function readCalendarEntryCount(rootDir: string): number | null {
  const abs = path.join(rootDir, DEFAULT_CALENDAR_REL);
  if (!existsSync(abs)) return null;
  try {
    const doc = JSON.parse(readFileSync(abs, 'utf8')) as { entry_count?: unknown; entries?: unknown[] };
    if (Array.isArray(doc.entries)) return doc.entries.length;
    if (typeof doc.entry_count === 'number' && Number.isFinite(doc.entry_count)) return doc.entry_count;
  } catch {
    return null;
  }
  return null;
}

function readPriceFileCount(rootDir: string): number | null {
  const abs = path.join(rootDir, DEFAULT_PRICES_REL);
  if (!existsSync(abs)) return null;
  try {
    return readdirSync(abs).filter((f) => RE_PRICE_FILE.test(f)).length;
  } catch {
    return null;
  }
}

function readMatchedNoticeCount(rootDir: string): number | null {
  const abs = path.join(rootDir, DEFAULT_NOTICES_REL);
  if (!existsSync(abs)) return null;
  try {
    const doc = JSON.parse(readFileSync(abs, 'utf8')) as { matched_notice_count?: unknown };
    if (typeof doc.matched_notice_count === 'number' && Number.isFinite(doc.matched_notice_count)) {
      return doc.matched_notice_count;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Builds a deterministic read-only input_snapshot block for derived reports.
 * Never mutates inputs; missing counts stay null (never invented).
 */
export function buildInputSnapshot(options: BuildInputSnapshotOptions): InputSnapshot {
  const rootDir = options.rootDir ?? process.cwd();
  const seen = new Set<string>();
  const inputs: InputEntrySnapshot[] = [];
  for (const p of options.inputPaths) {
    const norm = toPosixRel(p);
    if (seen.has(norm)) continue;
    seen.add(norm);
    inputs.push(inspectInput(rootDir, p));
  }

  const override = options.countsOverride ?? {};
  const counts: VintageCounts = {
    calendar_entry_count:
      override.calendar_entry_count !== undefined
        ? override.calendar_entry_count
        : readCalendarEntryCount(rootDir),
    price_file_count:
      override.price_file_count !== undefined
        ? override.price_file_count
        : readPriceFileCount(rootDir),
    matched_notice_count:
      override.matched_notice_count !== undefined
        ? override.matched_notice_count
        : readMatchedNoticeCount(rootDir),
  };

  return { inputs, counts };
}
