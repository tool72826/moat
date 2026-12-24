import { readFileSync } from 'node:fs';
import path from 'node:path';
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
