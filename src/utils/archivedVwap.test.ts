import { describe, expect, it } from 'vitest';
import { resolveArchivedVwap, VWAP_SCHEMA_BREAK_DATE } from './archivedVwap';

describe('resolveArchivedVwap', () => {
  it('returns null pre-break (< 2026-07-23) even if a VWAP column value is supplied', () => {
    expect(VWAP_SCHEMA_BREAK_DATE).toBe('2026-07-23');
    expect(resolveArchivedVwap({ VWAP: '512.34' }, '2026-07-22')).toBeNull();
    expect(resolveArchivedVwap({ VWAP: '512.34' }, '2026-07-20')).toBeNull();
    expect(resolveArchivedVwap({ VWAP: '512.34' }, '2025-05-01')).toBeNull();
  });

  it('returns null when date or row is missing or VWAP is blank/zero/invalid', () => {
    expect(resolveArchivedVwap({ VWAP: '512.34' }, null)).toBeNull();
    expect(resolveArchivedVwap({ VWAP: '512.34' }, undefined)).toBeNull();
    expect(resolveArchivedVwap(null, '2026-12-29')).toBeNull();
    expect(resolveArchivedVwap({}, '2026-12-29')).toBeNull();
    expect(resolveArchivedVwap({ VWAP: '' }, '2026-12-29')).toBeNull();
    expect(resolveArchivedVwap({ VWAP: '0' }, '2026-12-29')).toBeNull();
    expect(resolveArchivedVwap({ VWAP: '-10' }, '2026-12-29')).toBeNull();
    expect(resolveArchivedVwap({ VWAP: 'N/A' }, '2026-12-29')).toBeNull();
  });

  it('parses archived VWAP (including comma-formatted values) on or after 2026-07-23', () => {
    expect(resolveArchivedVwap({ VWAP: '512.346' }, '2026-07-23')).toBe(512.35);
    expect(resolveArchivedVwap({ VWAP: '1,234.50' }, '2026-12-29')).toBe(1234.5);
  });
});
