import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ARCHIVED_PRICES_REL_DIR,
  getArchivedPricesFilePath,
  loadArchivedVwapMapForDate,
  resolveArchivedVwap,
  VWAP_SCHEMA_BREAK_DATE,
} from './archivedVwap';

const tempDirs: string[] = [];

function makeTempRoot(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'moat-vwap-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('resolveArchivedVwap', () => {
  it('returns null pre-break (< 2026-07-23) even if a VWAP column value is supplied', () => {
    expect(VWAP_SCHEMA_BREAK_DATE).toBe('2026-07-23');
    expect(resolveArchivedVwap({ VWAP: '512.34' }, '2026-07-22')).toBeNull();
    expect(resolveArchivedVwap({ vwap: 512.34 }, '2026-07-20')).toBeNull();
    expect(resolveArchivedVwap({ VWAP: '512.34' }, '2025-05-01')).toBeNull();
  });

  it('returns null when date or row is missing or VWAP is blank/zero/invalid', () => {
    expect(resolveArchivedVwap({ VWAP: '512.34' }, null)).toBeNull();
    expect(resolveArchivedVwap({ VWAP: '512.34' }, undefined)).toBeNull();
    expect(resolveArchivedVwap(null, '2026-12-23')).toBeNull();
    expect(resolveArchivedVwap({}, '2026-12-23')).toBeNull();
    expect(resolveArchivedVwap({ VWAP: '' }, '2026-12-23')).toBeNull();
    expect(resolveArchivedVwap({ vwap: null }, '2026-12-29')).toBeNull();
    expect(resolveArchivedVwap({ VWAP: '0' }, '2026-12-23')).toBeNull();
    expect(resolveArchivedVwap({ VWAP: '-10' }, '2026-12-23')).toBeNull();
    expect(resolveArchivedVwap({ VWAP: 'N/A' }, '2026-12-23')).toBeNull();
  });

  it('parses both uppercase Viking VWAP and lowercase ShareHub vwap on or after 2026-07-23', () => {
    expect(resolveArchivedVwap({ VWAP: '512.346' }, '2026-07-23')).toBe(512.35);
    expect(resolveArchivedVwap({ VWAP: '1,234.50' }, '2026-12-23')).toBe(1234.5);
    expect(resolveArchivedVwap({ vwap: 702.36 }, '2026-12-29')).toBe(702.36);
  });
});

describe('loadArchivedVwapMapForDate source path', () => {
  it('reads exclusively from data/prices/YYYY-MM-DD.json and ignores server/cache/', () => {
    const root = makeTempRoot();
    const pricesDir = path.join(root, 'data', 'prices');
    const cacheDir = path.join(root, 'server', 'cache');
    mkdirSync(pricesDir, { recursive: true });
    mkdirSync(cacheDir, { recursive: true });

    // Poison server/cache with a different value to prove it is never read.
    writeFileSync(
      path.join(cacheDir, 'viking_price_2026-12-23.json'),
      JSON.stringify([{ Symbol: 'ACLBSL', VWAP: '9999.99' }]),
      'utf8'
    );
    writeFileSync(
      path.join(pricesDir, '2026-12-23.json'),
      JSON.stringify({
        date: '2026-12-23',
        schema_version: 'viking303-csv-post-2026-07-23',
        rows: [
          { Symbol: 'ACLBSL', VWAP: '702.36' },
          { Symbol: 'KEF', VWAP: '' },
        ],
      }),
      'utf8'
    );

    expect(ARCHIVED_PRICES_REL_DIR).toBe(path.join('data', 'prices'));
    const expectedPath = getArchivedPricesFilePath('2026-12-23', root);
    expect(expectedPath).toContain(path.join('data', 'prices', '2026-12-23.json'));
    expect(expectedPath).not.toContain('server/cache');

    const { sourcePath, vwapBySymbol } = loadArchivedVwapMapForDate('2026-12-23', root);
    expect(sourcePath).toBe(expectedPath);
    expect(vwapBySymbol.get('ACLBSL')).toBe(702.36);
    expect(vwapBySymbol.get('KEF')).toBeNull();

    // Pre-break date returns null sourcePath and empty map even if a file exists.
    writeFileSync(
      path.join(pricesDir, '2026-07-22.json'),
      JSON.stringify({ date: '2026-07-22', rows: [{ Symbol: 'ACLBSL', VWAP: '952.00' }] }),
      'utf8'
    );
    const preBreak = loadArchivedVwapMapForDate('2026-07-22', root);
    expect(preBreak.sourcePath).toBeNull();
    expect(preBreak.vwapBySymbol.size).toBe(0);
  });
});
