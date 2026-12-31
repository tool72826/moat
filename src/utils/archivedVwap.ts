import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

export const VWAP_SCHEMA_BREAK_DATE = '2026-07-23';
export const ARCHIVED_PRICES_REL_DIR = path.join('data', 'prices');

function parseNullablePositiveNumber(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const cleaned = typeof v === 'string' ? v.replace(/,/g, '').trim() : v;
  if (cleaned === '') return null;
  const n = Number(cleaned);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 100) / 100;
}

export function getArchivedPricesFilePath(
  priceDate: string,
  baseDir: string = process.env.ENGINE_DATA_DIR?.trim() || process.cwd()
): string {
  return path.join(baseDir, ARCHIVED_PRICES_REL_DIR, `${priceDate}.json`);
}

/**
 * Extracts archived VWAP from an archived data/prices/*.json row ONLY for dates
 * on or after the 2026-07-23 schema break. Supports both the post-break Viking
 * CSV schema (uppercase `VWAP`) and ShareHub live schema (lowercase `vwap`).
 * Returns null pre-break, when the date is unknown, or when VWAP is absent/<= 0.
 * Never falls back to LTP and never reads server/cache.
 */
export function resolveArchivedVwap(
  priceRow: Record<string, unknown> | null | undefined,
  priceDate: string | null | undefined
): number | null {
  if (!priceRow || !priceDate || priceDate < VWAP_SCHEMA_BREAK_DATE) {
    return null;
  }
  const raw = 'VWAP' in priceRow ? priceRow['VWAP'] : priceRow['vwap'];
  return parseNullablePositiveNumber(raw);
}

/**
 * Loads symbol -> archived VWAP directly from `data/prices/YYYY-MM-DD.json`
 * (NEVER from `server/cache/`). Returns an empty map pre-2026-07-23 or if
 * the archived price file is absent.
 */
export function loadArchivedVwapMapForDate(
  priceDate: string | null | undefined,
  baseDir: string = process.env.ENGINE_DATA_DIR?.trim() || process.cwd()
): { sourcePath: string | null; vwapBySymbol: Map<string, number | null> } {
  const vwapBySymbol = new Map<string, number | null>();
  if (!priceDate || priceDate < VWAP_SCHEMA_BREAK_DATE) {
    return { sourcePath: null, vwapBySymbol };
  }
  const sourcePath = getArchivedPricesFilePath(priceDate, baseDir);
  if (!existsSync(sourcePath)) {
    return { sourcePath, vwapBySymbol };
  }
  const doc = JSON.parse(readFileSync(sourcePath, 'utf8')) as {
    rows?: Array<Record<string, unknown>>;
  };
  const rows = Array.isArray(doc.rows) ? doc.rows : [];
  for (const row of rows) {
    const rawSym = row['Symbol'] ?? row['symbol'];
    const sym = typeof rawSym === 'string' ? rawSym.trim().toUpperCase() : '';
    if (!sym) continue;
    vwapBySymbol.set(sym, resolveArchivedVwap(row, priceDate));
  }
  return { sourcePath, vwapBySymbol };
}
