export const VWAP_SCHEMA_BREAK_DATE = '2026-07-23';

function parseNullablePositiveNumber(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const cleaned = typeof v === 'string' ? v.replace(/,/g, '').trim() : v;
  if (cleaned === '') return null;
  const n = Number(cleaned);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 100) / 100;
}

/**
 * Extracts archived VWAP from a Viking daily price CSV row ONLY for dates
 * on or after the 2026-07-23 schema break (when the VWAP column exists).
 * Returns null pre-break, when the date is unknown, or when VWAP is absent/<= 0.
 * Never falls back to LTP.
 */
export function resolveArchivedVwap(
  vkRow: Record<string, string> | null | undefined,
  priceDate: string | null | undefined
): number | null {
  if (!vkRow || !priceDate || priceDate < VWAP_SCHEMA_BREAK_DATE) {
    return null;
  }
  return parseNullablePositiveNumber(vkRow['VWAP']);
}
