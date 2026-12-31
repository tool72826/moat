import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { repairStalePriceFiles, type StaleTombstone } from './repair-stale-price-files';

const tempDirs: string[] = [];

function makeTempPricesDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'moat-repair-stale-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    rmSync(d, { recursive: true, force: true });
  }
});

describe('scripts/repair-stale-price-files', () => {
  it('writes a lossless tombstone and removes all-stale files without modifying matching true-date files', () => {
    const pricesDir = makeTempPricesDir();

    const truth23 = {
      date: '2026-12-23',
      schema_version: 'viking303-csv-post-2026-07-23',
      rows: [
        { Symbol: 'NABIL', Date: '2026-12-23', Close: 500 },
        { Symbol: 'SCB', Date: '2026-12-23', Close: 600 },
      ],
    };
    const truth23Raw = JSON.stringify(truth23, null, 2) + '\n';
    writeFileSync(path.join(pricesDir, '2026-12-23.json'), truth23Raw, 'utf8');

    const stale24 = {
      date: '2026-12-24',
      schema_version: 'sharehub-live-v1-unadjusted',
      rows: [
        { symbol: 'NABIL', date: '2026-12-23', close: null, ltp: 500 },
        { symbol: 'SCB', date: '2026-12-23', close: null, ltp: 600 },
      ],
    };
    const stale24Raw = JSON.stringify(stale24, null, 2) + '\n';
    writeFileSync(path.join(pricesDir, '2026-12-24.json'), stale24Raw, 'utf8');

    const report = repairStalePriceFiles(pricesDir, ['2026-12-24'], '2026-12-31T19:00:00.000Z');
    expect(report.before_price_file_count).toBe(2);
    expect(report.after_price_file_count).toBe(1);
    expect(report.results[0].status).toBe('REPAIRED');
    expect(report.results[0].removed_from_prices).toBe(true);
    expect(report.results[0].true_date_comparisons[0].symbols_only_in_stale).toEqual([]);
    expect(report.results[0].true_date_comparisons[0].appended_count).toBe(0);

    // Original stale file removed from data/prices/
    expect(existsSync(path.join(pricesDir, '2026-12-24.json'))).toBe(false);
    // True-date file left byte-for-byte untouched
    expect(readFileSync(path.join(pricesDir, '2026-12-23.json'), 'utf8')).toBe(truth23Raw);
    // Tombstone preserves exact original bytes
    const tombstone = JSON.parse(
      readFileSync(path.join(pricesDir, '_stale', '2026-12-24.json'), 'utf8'),
    ) as StaleTombstone;
    expect(tombstone.original_content_utf8).toBe(stale24Raw);
    expect(tombstone.repaired_at).toBe('2026-12-31T19:00:00.000Z');
    expect(tombstone.distinct_row_dates).toEqual(['2026-12-23']);

    // Re-running is idempotent
    const second = repairStalePriceFiles(pricesDir, ['2026-12-24'], '2026-12-31T19:05:00.000Z');
    expect(second.results[0].status).toBe('ALREADY_REPAIRED');
    expect(second.before_price_file_count).toBe(1);
    expect(second.after_price_file_count).toBe(1);
  });

  it('refuses to remove a file when any row.date matches file_date', () => {
    const pricesDir = makeTempPricesDir();
    const mixed = {
      date: '2026-12-24',
      schema_version: 'sharehub-live-v1-unadjusted',
      rows: [
        { symbol: 'NABIL', date: '2026-12-23' },
        { symbol: 'SCB', date: '2026-12-24' },
      ],
    };
    writeFileSync(path.join(pricesDir, '2026-12-24.json'), JSON.stringify(mixed), 'utf8');

    const report = repairStalePriceFiles(pricesDir, ['2026-12-24']);
    expect(report.results[0].status).toBe('REFUSED_NOT_ALL_STALE');
    expect(existsSync(path.join(pricesDir, '2026-12-24.json'))).toBe(true);
    expect(existsSync(path.join(pricesDir, '_stale', '2026-12-24.json'))).toBe(false);
  });

  it('appends only symbols absent from the true-date file and records source per row', () => {
    const pricesDir = makeTempPricesDir();
    writeFileSync(
      path.join(pricesDir, '2026-12-29.json'),
      JSON.stringify({
        date: '2026-12-29',
        schema_version: 'source-a',
        rows: [{ symbol: 'NABIL', date: '2026-12-29', ltp: 500 }],
      }),
      'utf8',
    );
    writeFileSync(
      path.join(pricesDir, '2026-12-30.json'),
      JSON.stringify({
        date: '2026-12-30',
        schema_version: 'source-b',
        rows: [
          { symbol: 'NABIL', date: '2026-12-29', ltp: 500 },
          { symbol: 'ONLYSTALE', date: '2026-12-29', ltp: 120 },
        ],
      }),
      'utf8',
    );

    const report = repairStalePriceFiles(pricesDir, ['2026-12-30']);
    expect(report.results[0].status).toBe('REPAIRED');
    expect(report.results[0].true_date_comparisons[0].symbols_only_in_stale).toEqual(['ONLYSTALE']);
    expect(report.results[0].true_date_comparisons[0].appended_count).toBe(1);

    const updated = JSON.parse(readFileSync(path.join(pricesDir, '2026-12-29.json'), 'utf8')) as {
      row_count: number;
      rows: Array<Record<string, unknown>>;
    };
    expect(updated.row_count).toBe(2);
    expect(updated.rows[0].source).toBe('source-a');
    expect(updated.rows[1].symbol).toBe('ONLYSTALE');
    expect(updated.rows[1].source).toBe('source-b');
  });
});
