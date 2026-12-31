import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const DEFAULT_TARGET_DATES = ['2026-12-24', '2026-12-25', '2026-12-30'] as const;

interface RawPriceDocument {
  date?: string;
  schema_version?: string;
  source_url?: string;
  rows?: Array<Record<string, unknown>>;
  [key: string]: unknown;
}

export interface TrueDateComparison {
  true_date: string;
  true_date_file_exists: boolean;
  true_date_schema_version: string | null;
  true_date_row_count: number;
  stale_row_count: number;
  symbols_only_in_stale: string[];
  appended_count: number;
}

export interface StaleTombstone {
  file_date: string;
  repaired_at: string;
  reason: string;
  original_sha256: string;
  original_bytes_length: number;
  original_schema_version: string | null;
  original_source_url: string | null;
  original_row_count: number;
  distinct_row_dates: string[];
  true_date_comparisons: TrueDateComparison[];
  original_content_utf8: string;
}

export interface RepairFileResult {
  file_date: string;
  status: 'REPAIRED' | 'ALREADY_REPAIRED' | 'SKIPPED_NOT_FOUND' | 'REFUSED_NOT_ALL_STALE';
  tombstone_path: string | null;
  removed_from_prices: boolean;
  reason: string;
  distinct_row_dates: string[];
  true_date_comparisons: TrueDateComparison[];
}

export interface RepairReport {
  repaired_at: string;
  prices_dir: string;
  target_dates: string[];
  before_price_file_count: number;
  after_price_file_count: number;
  results: RepairFileResult[];
}

function sha256Hex(raw: Buffer): string {
  return createHash('sha256').update(raw).digest('hex');
}

function getRowSymbol(row: Record<string, unknown>): string | null {
  const raw = row.symbol ?? row.Symbol;
  if (typeof raw !== 'string') return null;
  const sym = raw.trim().toUpperCase();
  return sym.length > 0 ? sym : null;
}

function getRowDate(row: Record<string, unknown>): string | null {
  const raw = row.date ?? row.Date;
  if (typeof raw !== 'string') return null;
  const match = raw.trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : null;
}

function listPriceSessionFiles(pricesDir: string): string[] {
  if (!existsSync(pricesDir)) return [];
  return readdirSync(pricesDir)
    .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
    .sort();
}

export function repairStalePriceFiles(
  pricesDir: string,
  targetDates: readonly string[] = DEFAULT_TARGET_DATES,
  nowIso: string = new Date().toISOString(),
): RepairReport {
  const staleDir = path.join(pricesDir, '_stale');
  const beforeFiles = listPriceSessionFiles(pricesDir);
  const results: RepairFileResult[] = [];

  for (const fileDate of targetDates) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fileDate)) {
      throw new Error(`Invalid target date: ${fileDate} (expected YYYY-MM-DD)`);
    }

    const filePath = path.join(pricesDir, `${fileDate}.json`);
    const tombstonePath = path.join(staleDir, `${fileDate}.json`);

    if (!existsSync(filePath)) {
      if (existsSync(tombstonePath)) {
        results.push({
          file_date: fileDate,
          status: 'ALREADY_REPAIRED',
          tombstone_path: tombstonePath,
          removed_from_prices: false,
          reason: 'File already removed from data/prices/ and tombstone exists in data/prices/_stale/.',
          distinct_row_dates: [],
          true_date_comparisons: [],
        });
      } else {
        results.push({
          file_date: fileDate,
          status: 'SKIPPED_NOT_FOUND',
          tombstone_path: null,
          removed_from_prices: false,
          reason: 'Target file not found in data/prices/ and no prior tombstone exists.',
          distinct_row_dates: [],
          true_date_comparisons: [],
        });
      }
      continue;
    }

    const originalBytes = readFileSync(filePath);
    const originalContentUtf8 = originalBytes.toString('utf8');
    const originalSha256 = sha256Hex(originalBytes);
    const parsed = JSON.parse(originalContentUtf8) as RawPriceDocument | Array<Record<string, unknown>>;
    const doc: RawPriceDocument = Array.isArray(parsed) ? { rows: parsed } : parsed;
    const rows = Array.isArray(doc.rows) ? doc.rows : [];

    if (rows.length === 0) {
      results.push({
        file_date: fileDate,
        status: 'REFUSED_NOT_ALL_STALE',
        tombstone_path: null,
        removed_from_prices: false,
        reason: 'Refused: file contains 0 rows, cannot confirm all row.date != file_date.',
        distinct_row_dates: [],
        true_date_comparisons: [],
      });
      continue;
    }

    const rowsByDate = new Map<string, Array<Record<string, unknown>>>();
    let hasMissingRowDate = false;
    let matchingRowCount = 0;

    for (const row of rows) {
      const rd = getRowDate(row);
      if (!rd) {
        hasMissingRowDate = true;
        continue;
      }
      if (rd === fileDate) matchingRowCount++;
      const bucket = rowsByDate.get(rd);
      if (bucket) bucket.push(row);
      else rowsByDate.set(rd, [row]);
    }

    const distinctRowDates = [...rowsByDate.keys()].sort();
    if (hasMissingRowDate || matchingRowCount > 0) {
      results.push({
        file_date: fileDate,
        status: 'REFUSED_NOT_ALL_STALE',
        tombstone_path: null,
        removed_from_prices: false,
        reason: hasMissingRowDate
          ? 'Refused: one or more rows are missing row.date.'
          : `Refused: ${matchingRowCount} row(s) match file_date ${fileDate}.`,
        distinct_row_dates: distinctRowDates,
        true_date_comparisons: [],
      });
      continue;
    }

    // Do NOT merge into true-date files when all symbols already exist there.
    // Only append rows whose symbol is strictly absent from the true-date file, tagging source per row.
    const trueDateComparisons: TrueDateComparison[] = [];
    const staleSourceLabel = doc.schema_version ?? doc.source_url ?? `stale_${fileDate}`;

    for (const trueDate of distinctRowDates) {
      const staleRowsForDate = rowsByDate.get(trueDate) ?? [];
      const trueDatePath = path.join(pricesDir, `${trueDate}.json`);

      if (!existsSync(trueDatePath)) {
        trueDateComparisons.push({
          true_date: trueDate,
          true_date_file_exists: false,
          true_date_schema_version: null,
          true_date_row_count: 0,
          stale_row_count: staleRowsForDate.length,
          symbols_only_in_stale: staleRowsForDate
            .map(getRowSymbol)
            .filter((s): s is string => s !== null)
            .sort(),
          appended_count: 0,
        });
        continue;
      }

      const trueParsed = JSON.parse(readFileSync(trueDatePath, 'utf8')) as
        | RawPriceDocument
        | Array<Record<string, unknown>>;
      const trueIsArray = Array.isArray(trueParsed);
      const trueDoc: RawPriceDocument = trueIsArray ? { rows: trueParsed } : trueParsed;
      const trueRows = Array.isArray(trueDoc.rows) ? trueDoc.rows : [];
      const trueSourceLabel = trueDoc.schema_version ?? trueDoc.source_url ?? `existing_${trueDate}`;

      const truthSymbols = new Set<string>();
      for (const r of trueRows) {
        const sym = getRowSymbol(r);
        if (sym) truthSymbols.add(sym);
      }

      const missingRows: Array<Record<string, unknown>> = [];
      const missingSymbols: string[] = [];
      const seenMissing = new Set<string>();

      for (const sr of staleRowsForDate) {
        const sym = getRowSymbol(sr);
        if (!sym || truthSymbols.has(sym) || seenMissing.has(sym)) continue;
        seenMissing.add(sym);
        missingSymbols.push(sym);
        missingRows.push({
          ...sr,
          source: staleSourceLabel,
          appended_from_stale_envelope: fileDate,
        });
      }

      missingSymbols.sort();

      if (missingRows.length > 0) {
        const taggedExisting = trueRows.map((r) =>
          typeof r.source === 'string' && r.source.length > 0 ? r : { ...r, source: trueSourceLabel },
        );
        const mergedRows = [...taggedExisting, ...missingRows];
        const nextPayload = trueIsArray
          ? mergedRows
          : {
              ...trueDoc,
              row_count: mergedRows.length,
              rows: mergedRows,
            };
        writeFileSync(trueDatePath, JSON.stringify(nextPayload, null, 2) + '\n', 'utf8');
      }

      trueDateComparisons.push({
        true_date: trueDate,
        true_date_file_exists: true,
        true_date_schema_version: trueDoc.schema_version ?? null,
        true_date_row_count: trueRows.length,
        stale_row_count: staleRowsForDate.length,
        symbols_only_in_stale: missingSymbols,
        appended_count: missingRows.length,
      });
    }

    const tombstone: StaleTombstone = {
      file_date: fileDate,
      repaired_at: nowIso,
      reason: `ALL_ROWS_STALE_SNAPSHOT: all ${rows.length} row(s) carry row.date in [${distinctRowDates.join(', ')}], none equal ${fileDate}.`,
      original_sha256: originalSha256,
      original_bytes_length: originalBytes.byteLength,
      original_schema_version: doc.schema_version ?? null,
      original_source_url: doc.source_url ?? null,
      original_row_count: rows.length,
      distinct_row_dates: distinctRowDates,
      true_date_comparisons: trueDateComparisons,
      original_content_utf8: originalContentUtf8,
    };

    mkdirSync(staleDir, { recursive: true });
    writeFileSync(tombstonePath, JSON.stringify(tombstone, null, 2) + '\n', 'utf8');
    unlinkSync(filePath);

    results.push({
      file_date: fileDate,
      status: 'REPAIRED',
      tombstone_path: tombstonePath,
      removed_from_prices: true,
      reason: tombstone.reason,
      distinct_row_dates: distinctRowDates,
      true_date_comparisons: trueDateComparisons,
    });
  }

  const afterFiles = listPriceSessionFiles(pricesDir);
  return {
    repaired_at: nowIso,
    prices_dir: pricesDir,
    target_dates: [...targetDates],
    before_price_file_count: beforeFiles.length,
    after_price_file_count: afterFiles.length,
    results,
  };
}

function main(): void {
  const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const targetDates = args.length > 0 ? args : [...DEFAULT_TARGET_DATES];
  const pricesDir = path.join(process.cwd(), 'data', 'prices');
  const report = repairStalePriceFiles(pricesDir, targetDates);
  console.log(JSON.stringify(report, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
