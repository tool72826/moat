import { describe, expect, it } from 'vitest';
import { extractIsoDate, extractNoticeDates } from './fetch-notices';

describe('scripts/fetch-notices date extraction', () => {
  it('prefers AD filename prefix over BS title date and stores both without converting BS', () => {
    const title = 'मुद्दती निक्षेपका लागि शिलबन्दी प्रस्ताव आह्वान गरिएको सम्बन्धमा-2083-09-03';
    const filename = '2026_12_18_notice.pdf';

    const result = extractNoticeDates(title, filename);

    expect(result.ad_date).toBe('2026-12-18');
    expect(result.ad_date).not.toBe('2083-09-03');
    expect(result.bs_date_raw).toBe('2083-09-03');
  });

  it('keeps BS date raw and leaves ad_date null when no AD date is present', () => {
    const result = extractNoticeDates('Notice regarding Re-KYC 2083-09-03', 'notice.pdf');

    expect(result.ad_date).toBeNull();
    expect(result.bs_date_raw).toBe('2083-09-03');
  });

  it('rejects years outside 1990..2100 and years >= 2050 as AD dates', () => {
    expect(extractIsoDate('1989-12-31')).toBeNull();
    expect(extractIsoDate('2050-01-01')).toBeNull();
    expect(extractIsoDate('2083-09-03')).toBeNull();
    expect(extractIsoDate('2101-01-01')).toBeNull();
    expect(extractIsoDate('2026-12-18')).toBe('2026-12-18');
    expect(extractIsoDate('2026_12_18_notice.pdf')).toBe('2026-12-18');
  });

  it('prefers YYYY-MM-DD in URL/filename over a different AD date in title text', () => {
    const result = extractNoticeDates('Published 2026-12-01', '/uploads/2026-12-18-notice.pdf');

    expect(result.ad_date).toBe('2026-12-18');
    expect(result.bs_date_raw).toBeNull();
  });
});
