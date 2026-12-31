import { readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * Loads the normalizeHeader function directly from scripts/fetch-prices.ts
 * without executing the collector's top-level main() network call.
 */
function loadNormalizeHeader(): (h: string) => string {
  const source = readFileSync(path.join(process.cwd(), 'scripts', 'fetch-prices.ts'), 'utf8');
  const match = source.match(/function\s+normalizeHeader\s*\(\s*h\s*:\s*string\s*\)\s*:\s*string\s*\{([\s\S]*?)\}/);
  if (!match) {
    throw new Error('Could not locate normalizeHeader in scripts/fetch-prices.ts');
  }
  return new Function('h', match[1]) as (h: string) => string;
}

describe('scripts/fetch-prices normalizeHeader', () => {
  it('maps "VWAP" and "VWAP %" (and Diff/Range pairs) to distinct keys with distinct values', () => {
    const normalizeHeader = loadNormalizeHeader();
    const headers = ['Symbol', 'VWAP', 'VWAP %', 'Diff', 'Diff %', 'Range', 'Range %'];
    const row = ['ACLBSL', '702.36', '-0.34', '-10.0', '-1.41', '11.0', '1.57'];

    const indexByHeader = new Map<string, number>();
    headers.forEach((h, idx) => indexByHeader.set(normalizeHeader(h), idx));

    const vwapKey = normalizeHeader('VWAP');
    const vwapPctKey = normalizeHeader('VWAP %');
    const diffKey = normalizeHeader('Diff');
    const diffPctKey = normalizeHeader('Diff %');
    const rangeKey = normalizeHeader('Range');
    const rangePctKey = normalizeHeader('Range %');

    expect(vwapKey).not.toBe(vwapPctKey);
    expect(diffKey).not.toBe(diffPctKey);
    expect(rangeKey).not.toBe(rangePctKey);

    expect(row[indexByHeader.get(vwapKey)!]).toBe('702.36');
    expect(row[indexByHeader.get(vwapPctKey)!]).toBe('-0.34');
    expect(row[indexByHeader.get(diffKey)!]).toBe('-10.0');
    expect(row[indexByHeader.get(diffPctKey)!]).toBe('-1.41');
    expect(row[indexByHeader.get(rangeKey)!]).toBe('11.0');
    expect(row[indexByHeader.get(rangePctKey)!]).toBe('1.57');
  });
});

interface TestPriceRow {
  symbol: string;
  date: string;
}

interface TestWritePlan {
  rowDate: string;
  isStale: boolean;
  action: 'write' | 'skip_existing_stale';
  rows: TestPriceRow[];
  warning: string | null;
}

function loadPlanningHelpers(): {
  groupRowsByDate: (rows: TestPriceRow[]) => Map<string, TestPriceRow[]>;
  planRowDateWrites: (
    rows: TestPriceRow[],
    envelopeDate: string,
    rowDateExists: (rowDate: string) => boolean,
  ) => TestWritePlan[];
} {
  const source = readFileSync(path.join(process.cwd(), 'scripts', 'fetch-prices.ts'), 'utf8');
  const groupMatch = source.match(
    /function\s+groupRowsByDate\s*\([^)]*\)\s*:[^{]*\{[\s\S]*?\n\}/,
  );
  const planMatch = source.match(
    /function\s+planRowDateWrites\s*\([\s\S]*?\)\s*:\s*RowDateWritePlan\[\]\s*\{[\s\S]*?\n\}/,
  );
  if (!groupMatch || !planMatch) {
    throw new Error('Could not locate groupRowsByDate/planRowDateWrites in scripts/fetch-prices.ts');
  }
  const { outputText } = ts.transpileModule(
    `${groupMatch[0]}\n${planMatch[0]}\nreturn { groupRowsByDate, planRowDateWrites };`,
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } },
  );
  return new Function(outputText)() as {
    groupRowsByDate: (rows: TestPriceRow[]) => Map<string, TestPriceRow[]>;
    planRowDateWrites: (
      rows: TestPriceRow[],
      envelopeDate: string,
      rowDateExists: (rowDate: string) => boolean,
    ) => TestWritePlan[];
  };
}

describe('scripts/fetch-prices stale-snapshot row-date routing', () => {
  it('routes an all-stale snapshot to rowDate and never plans a write under envelopeDate', () => {
    const { planRowDateWrites } = loadPlanningHelpers();
    const staleRows: TestPriceRow[] = [
      { symbol: 'NABIL', date: '2026-12-23' },
      { symbol: 'SCB', date: '2026-12-23' },
    ];

    const plans = planRowDateWrites(staleRows, '2026-12-24', () => false);
    expect(plans).toHaveLength(1);
    expect(plans[0].rowDate).toBe('2026-12-23');
    expect(plans[0].isStale).toBe(true);
    expect(plans[0].action).toBe('write');
    expect(plans[0].rows).toHaveLength(2);
    expect(plans[0].warning).toContain('envelope_date 2026-12-24');
    expect(plans.some((p) => p.rowDate === '2026-12-24')).toBe(false);
  });

  it('preserves an existing row-date file when a later stale envelope arrives', () => {
    const { planRowDateWrites } = loadPlanningHelpers();
    const staleRows: TestPriceRow[] = [{ symbol: 'NABIL', date: '2026-12-23' }];

    const plans = planRowDateWrites(staleRows, '2026-12-25', (d) => d === '2026-12-23');
    expect(plans).toHaveLength(1);
    expect(plans[0].rowDate).toBe('2026-12-23');
    expect(plans[0].isStale).toBe(true);
    expect(plans[0].action).toBe('skip_existing_stale');
    expect(plans[0].warning).toContain('preserved');
    expect(plans.some((p) => p.rowDate === '2026-12-25')).toBe(false);
  });

  it('marks matching envelopeDate rows as non-stale and splits mixed-date payloads', () => {
    const { planRowDateWrites } = loadPlanningHelpers();
    const mixedRows: TestPriceRow[] = [
      { symbol: 'NABIL', date: '2026-12-29' },
      { symbol: 'SCB', date: '2026-12-28' },
    ];

    const plans = planRowDateWrites(mixedRows, '2026-12-29', () => false);
    expect(plans.map((p) => [p.rowDate, p.isStale, p.action])).toEqual([
      ['2026-12-28', true, 'write'],
      ['2026-12-29', false, 'write'],
    ]);
  });
});
