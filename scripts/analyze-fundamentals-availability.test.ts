import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  computeFundamentalsAvailability,
  quarterEndAdFromBsMap,
} from './analyze-fundamentals-availability';

const bsMap = JSON.parse(
  readFileSync(path.join(process.cwd(), 'config', 'bs-ad-map.json'), 'utf8'),
);

describe('scripts/analyze-fundamentals-availability', () => {
  it('converts BS FY quarter ends accurately using config/bs-ad-map.json (incl. 074/75)', () => {
    expect(quarterEndAdFromBsMap(bsMap, '081/082', 'q1')).toBe('2024-10-16');
    expect(quarterEndAdFromBsMap(bsMap, '081/082', 'q2')).toBe('2025-01-13');
    expect(quarterEndAdFromBsMap(bsMap, '081/082', 'q3')).toBe('2025-04-13');
    expect(quarterEndAdFromBsMap(bsMap, '081/082', 'q4')).toBe('2025-07-16');
    expect(quarterEndAdFromBsMap(bsMap, '074/75', 'q4')).toBe(
      quarterEndAdFromBsMap(bsMap, '074/075', 'q4'),
    );
  });

  it('tags output DERIVED_BOUND, flags negative lags, and joins only explicit 3-key announcement matches', () => {
    const out = computeFundamentalsAvailability(
      bsMap,
      [
        { symbol: 'NABIL', sector: 'BANKING', fiscal_year: '081/082', quarter: 'q1', published_date: '2024-10-30' },
        { symbol: 'BADCO', sector: 'HYDRO', fiscal_year: '081/082', quarter: 'q1', published_date: '2024-10-10' },
        { symbol: 'OLDCO', sector: 'HYDRO', fiscal_year: '078/079', quarter: 'q2', published_date: '' },
      ],
      [
        { event_type: 'other_announcement', symbol: 'NABIL', date: '2024-10-30', title: 'Q1 Financial Report FY 2081/82' },
        { event_type: 'other_announcement', symbol: 'OLDCO', date: '2022-02-01', title: 'Financial Statement FY 2078/79' },
      ],
      '2026-12-31T20:00:00.000Z',
    );

    expect(out.availability_tag).toBe('DERIVED_BOUND');
    expect(out.measured_bounds.all_rows_with_published_date.n).toBe(2);
    expect(out.measured_bounds.negative_lag_error_count).toBe(1);
    expect(out.measured_bounds.negative_lag_errors[0].symbol).toBe('BADCO');
    expect(out.measured_bounds.negative_lag_errors[0].lag_days).toBe(-6);
    expect(out.announcement_join_test.title_match_count).toBe(2);
    expect(out.announcement_join_test.joined_unique_key_count).toBe(1);
    expect(out.announcement_join_test.recovered_078_079_count).toBe(0);
  });

  it('uses per-sector max as DERIVED_BOUND, falls back to global max with LOW_CONFIDENCE for n < 50, and flags KSBBL 081/082 q4', () => {
    const rows = Array.from({ length: 50 }, (_, i) => ({
      symbol: `B${i}`,
      sector: 'BANKING',
      fiscal_year: '081/082',
      quarter: 'q1',
      published_date: i === 49 ? '2024-11-16' : '2024-10-30', // max 31d
    }));
    rows.push({
      symbol: 'KSBBL',
      sector: 'DEVBANK',
      fiscal_year: '081/082',
      quarter: 'q4',
      published_date: '2025-07-18', // lag 2d, n=1 < 50 -> LOW_CONFIDENCE
    });
    rows.push({
      symbol: 'LATECO',
      sector: 'HYDRO',
      fiscal_year: '081/082',
      quarter: 'q1',
      published_date: '2025-04-03', // lag 169d -> global max
    });

    const out = computeFundamentalsAvailability(bsMap, rows, [], '2026-12-31T20:00:00.000Z');
    expect(out.measured_bounds.global_max_days).toBe(169);
    expect(out.measured_bounds.per_sector_derived_bound.BANKING.confidence).toBe('OBSERVED_SECTOR_MAX');
    expect(out.measured_bounds.per_sector_derived_bound.BANKING.derived_bound_days).toBe(31);
    expect(out.measured_bounds.per_sector_derived_bound.DEVBANK.confidence).toBe('LOW_CONFIDENCE');
    expect(out.measured_bounds.per_sector_derived_bound.DEVBANK.derived_bound_days).toBe(169);
    expect(out.measured_bounds.suspect_min_lag_flags).toHaveLength(1);
    expect(out.measured_bounds.suspect_min_lag_flags[0].symbol).toBe('KSBBL');
    expect(out.measured_bounds.suspect_min_lag_flags[0].lag_days).toBe(2);
    expect(out.measured_bounds.suspect_min_lag_flags[0].flag).toBe('SUSPECT_MIN_LAG');
  });
});
