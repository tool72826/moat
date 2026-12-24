import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const DIVIDEND_URL = 'https://sharehubnepal.com/data/api/v1/dividend?Page=1&Size=100';
const PUBLIC_OFFERING_URL = 'https://sharehubnepal.com/data/api/v1/public-offering?Page=1&Size=100';
const ANNOUNCEMENT_PAGES = [1, 2, 3].map(
  (page) => `https://sharehubnepal.com/data/api/v1/announcement?Page=${page}&Size=100`,
);
const FETCH_TIMEOUT_MS = 20_000;

type CalendarEventType =
  | 'dividend_announcement'
  | 'book_closure'
  | 'rights_opening'
  | 'rights_closing'
  | 'rights_extended_closing'
  | 'lock_in_expiry';

interface CalendarEntry {
  symbol: string;
  event_type: CalendarEventType;
  date: string;
  source_url: string;
  raw_sha256: string;
  fetched_at: string;
  date_basis?: 'published_date' | 'event_date' | 'announcement_date';
  title?: string;
  fiscal_year?: string | null;
  bonus_pct?: number | null;
  cash_pct?: number | null;
  total_pct?: number | null;
  right_share_ratio?: string | null;
  status?: string | null;
  attachment_url?: string | null;
}

interface SourceRunStatus {
  source_url: string;
  http_status: number | null;
  raw_sha256: string | null;
  extracted: number;
  appended: number;
  error: string | null;
}

interface CalendarFile {
  schema_version: string;
  updated_at: string;
  source_url: string;
  source_urls: string[];
  raw_sha256: string;
  entry_count: number;
  warnings: string[];
  last_run: {
    fetched_at: string;
    appended_total: number;
    sources: SourceRunStatus[];
  };
  entries: CalendarEntry[];
}

function sha256Hex(raw: string): string {
  return createHash('sha256').update(raw, 'utf8').digest('hex');
}

function extractIsoDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const m = value.trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function entryKey(e: Pick<CalendarEntry, 'symbol' | 'event_type' | 'date' | 'source_url'>): string {
  return `${e.symbol.toUpperCase()}|${e.event_type}|${e.date}|${e.source_url}`;
}

function ensureDir(dirPath: string): void {
  if (!existsSync(dirPath)) {
    mkdirSync(dirPath, { recursive: true });
  }
}

function getNepalDateIso(): string {
  const override = process.env.NEPSE_DATE?.trim();
  if (override && /^\d{4}-\d{2}-\d{2}$/.test(override)) {
    return override;
  }
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kathmandu',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value;
  const m = parts.find((p) => p.type === 'month')?.value;
  const d = parts.find((p) => p.type === 'day')?.value;
  return `${y}-${m}-${d}`;
}

function writeCalendarFailureMeta(params: {
  metaFailurePath: string;
  targetDate: string;
  fetchedAt: string;
  sourceUrls: string[];
  rawSha256: string | null;
  gaps: string[];
  sources?: SourceRunStatus[];
}): void {
  ensureDir(path.dirname(params.metaFailurePath));
  writeFileSync(
    params.metaFailurePath,
    JSON.stringify(
      {
        date: params.targetDate,
        status: 'failed',
        fetched_at: params.fetchedAt,
        source_url: DIVIDEND_URL,
        source_urls: params.sourceUrls,
        http_status: params.sources?.find((s) => s.http_status !== null)?.http_status ?? null,
        row_count: 0,
        raw_sha256: params.rawSha256,
        schema_version: 'sharehub-corporate-actions-v1',
        gaps: params.gaps,
        warnings: ['Append-only rule preserved: no existing corporate-actions.json entries were overwritten or removed.'],
        ...(params.sources ? { sources: params.sources } : {}),
      },
      null,
      2,
    ) + '\n',
    'utf8',
  );
}

async function fetchJsonText(url: string): Promise<{ ok: boolean; status: number | null; text: string | null; error: string | null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'nepse-stonk-collector/1.0 (public-data-archiver)',
        Accept: 'application/json',
      },
    });
    const text = await res.text();
    if (!res.ok) return { ok: false, status: res.status, text, error: `HTTP ${res.status}` };
    return { ok: true, status: res.status, text, error: null };
  } catch (err) {
    return { ok: false, status: null, text: null, error: err instanceof Error ? err.message : String(err) };
  } finally {
    clearTimeout(timer);
  }
}

function extractContentArray(rawText: string): unknown[] {
  const json = JSON.parse(rawText) as Record<string, unknown>;
  if (json.data && typeof json.data === 'object' && Array.isArray((json.data as Record<string, unknown>).content)) {
    return (json.data as Record<string, unknown>).content as unknown[];
  }
  if (Array.isArray(json.data)) return json.data;
  return [];
}

function loadExistingEntries(filePath: string): CalendarEntry[] {
  if (!existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as Partial<CalendarFile>;
    return Array.isArray(parsed.entries) ? parsed.entries : [];
  } catch {
    return [];
  }
}

async function main(): Promise<void> {
  const fetchedAt = new Date().toISOString();
  const calendarDir = path.join(process.cwd(), 'data', 'calendar');
  ensureDir(calendarDir);
  const outPath = path.join(calendarDir, 'corporate-actions.json');

  // Append-only: never overwrite or delete any past entry.
  const entries = loadExistingEntries(outPath);
  const seenKeys = new Set<string>(entries.map(entryKey));
  const sourcesRun: SourceRunStatus[] = [];
  let appendedTotal = 0;

  const appendIfNew = (candidate: CalendarEntry): boolean => {
    const key = entryKey(candidate);
    if (seenKeys.has(key)) return false;
    seenKeys.add(key);
    entries.push(candidate);
    appendedTotal++;
    return true;
  };

  // 1) Dividends & book-closure dates
  {
    const res = await fetchJsonText(DIVIDEND_URL);
    const rawHash = res.text ? sha256Hex(res.text) : null;
    let extracted = 0;
    let appended = 0;
    let error = res.error;

    if (res.ok && res.text && rawHash) {
      try {
        const items = extractContentArray(res.text);
        for (const item of items) {
          if (!item || typeof item !== 'object') continue;
          const r = item as Record<string, unknown>;
          const symbol = typeof r.symbol === 'string' ? r.symbol.trim().toUpperCase() : '';
          if (!symbol) continue;

          const annDate = extractIsoDate(r.announcementDate);
          if (annDate) {
            extracted++;
            if (
              appendIfNew({
                symbol,
                event_type: 'dividend_announcement',
                date: annDate,
                source_url: DIVIDEND_URL,
                raw_sha256: rawHash,
                fetched_at: fetchedAt,
                date_basis: 'published_date',
                fiscal_year: typeof r.fiscalYear === 'string' ? r.fiscalYear : null,
                bonus_pct: toNullableNumber(r.bonus),
                cash_pct: toNullableNumber(r.cash),
                total_pct: toNullableNumber(r.total),
                status: typeof r.status === 'string' ? r.status : null,
              })
            ) {
              appended++;
            }
          }

          const bookCloseDate = extractIsoDate(r.bookClosureDate);
          if (bookCloseDate) {
            extracted++;
            if (
              appendIfNew({
                symbol,
                event_type: 'book_closure',
                date: bookCloseDate,
                source_url: DIVIDEND_URL,
                raw_sha256: rawHash,
                fetched_at: fetchedAt,
                date_basis: 'published_date',
                fiscal_year: typeof r.fiscalYear === 'string' ? r.fiscalYear : null,
                bonus_pct: toNullableNumber(r.bonus),
                cash_pct: toNullableNumber(r.cash),
                total_pct: toNullableNumber(r.total),
                status: typeof r.status === 'string' ? r.status : null,
              })
            ) {
              appended++;
            }
          }
        }
      } catch (err) {
        error = `Parse error: ${err instanceof Error ? err.message : String(err)}`;
      }
    }

    sourcesRun.push({ source_url: DIVIDEND_URL, http_status: res.status, raw_sha256: rawHash, extracted, appended, error });
  }

  // 2) Rights subscription windows & book-closures from public offerings
  {
    const res = await fetchJsonText(PUBLIC_OFFERING_URL);
    const rawHash = res.text ? sha256Hex(res.text) : null;
    let extracted = 0;
    let appended = 0;
    let error = res.error;

    if (res.ok && res.text && rawHash) {
      try {
        const items = extractContentArray(res.text);
        for (const item of items) {
          if (!item || typeof item !== 'object') continue;
          const r = item as Record<string, unknown>;
          const symbol = typeof r.symbol === 'string' ? r.symbol.trim().toUpperCase() : '';
          if (!symbol) continue;

          const offeringType = typeof r.type === 'string' ? r.type : '';
          const bookCloseDate = extractIsoDate(r.bookClosureDate);
          if (bookCloseDate) {
            extracted++;
            if (
              appendIfNew({
                symbol,
                event_type: 'book_closure',
                date: bookCloseDate,
                source_url: PUBLIC_OFFERING_URL,
                raw_sha256: rawHash,
                fetched_at: fetchedAt,
                date_basis: 'published_date',
                right_share_ratio: typeof r.rightShareRatio === 'string' ? r.rightShareRatio : null,
                status: typeof r.status === 'string' ? r.status : null,
              })
            ) {
              appended++;
            }
          }

          if (offeringType === 'Right') {
            const openDate = extractIsoDate(r.openingDate);
            const closeDate = extractIsoDate(r.closingDate);
            const extCloseDate = extractIsoDate(r.extendedClosingDate);
            const ratio = typeof r.rightShareRatio === 'string' ? r.rightShareRatio : null;
            const status = typeof r.status === 'string' ? r.status : null;

            if (openDate) {
              extracted++;
              if (
                appendIfNew({
                  symbol,
                  event_type: 'rights_opening',
                  date: openDate,
                  source_url: PUBLIC_OFFERING_URL,
                  raw_sha256: rawHash,
                  fetched_at: fetchedAt,
                  date_basis: 'published_date',
                  right_share_ratio: ratio,
                  status,
                })
              ) {
                appended++;
              }
            }
            if (closeDate) {
              extracted++;
              if (
                appendIfNew({
                  symbol,
                  event_type: 'rights_closing',
                  date: closeDate,
                  source_url: PUBLIC_OFFERING_URL,
                  raw_sha256: rawHash,
                  fetched_at: fetchedAt,
                  date_basis: 'published_date',
                  right_share_ratio: ratio,
                  status,
                })
              ) {
                appended++;
              }
            }
            if (extCloseDate) {
              extracted++;
              if (
                appendIfNew({
                  symbol,
                  event_type: 'rights_extended_closing',
                  date: extCloseDate,
                  source_url: PUBLIC_OFFERING_URL,
                  raw_sha256: rawHash,
                  fetched_at: fetchedAt,
                  date_basis: 'published_date',
                  right_share_ratio: ratio,
                  status,
                })
              ) {
                appended++;
              }
            }
          }
        }
      } catch (err) {
        error = `Parse error: ${err instanceof Error ? err.message : String(err)}`;
      }
    }

    sourcesRun.push({ source_url: PUBLIC_OFFERING_URL, http_status: res.status, raw_sha256: rawHash, extracted, appended, error });
  }

  // 3) Corporate announcements (lock-in expiries, book-closures, dividend announcements)
  for (const annUrl of ANNOUNCEMENT_PAGES) {
    const res = await fetchJsonText(annUrl);
    const rawHash = res.text ? sha256Hex(res.text) : null;
    let extracted = 0;
    let appended = 0;
    let error = res.error;

    if (res.ok && res.text && rawHash) {
      try {
        const items = extractContentArray(res.text);
        for (const item of items) {
          if (!item || typeof item !== 'object') continue;
          const r = item as Record<string, unknown>;
          const symbol = typeof r.symbol === 'string' ? r.symbol.trim().toUpperCase() : '';
          const title = typeof r.title === 'string' ? r.title.trim() : '';
          if (!symbol || !title) continue;

          let eventType: CalendarEventType | null = null;
          if (/lock[\s-]*in/i.test(title)) {
            eventType = 'lock_in_expiry';
          } else if (/book[\s-]*clos/i.test(title)) {
            eventType = 'book_closure';
          } else if (/dividend|bonus share/i.test(title)) {
            eventType = 'dividend_announcement';
          }
          if (!eventType) continue;

          const eventDate = extractIsoDate(r.eventDate);
          const annDate = extractIsoDate(r.announcementDate);
          const chosenDate = eventDate ?? annDate;
          if (!chosenDate) continue;

          extracted++;
          if (
            appendIfNew({
              symbol,
              event_type: eventType,
              date: chosenDate,
              source_url: annUrl,
              raw_sha256: rawHash,
              fetched_at: fetchedAt,
              date_basis: eventDate ? 'event_date' : 'announcement_date',
              title,
              attachment_url: typeof r.attachmentUrl === 'string' ? r.attachmentUrl : null,
            })
          ) {
            appended++;
          }
        }
      } catch (err) {
        error = `Parse error: ${err instanceof Error ? err.message : String(err)}`;
      }
    }

    sourcesRun.push({ source_url: annUrl, http_status: res.status, raw_sha256: rawHash, extracted, appended, error });
  }

  const allSourceUrls = [DIVIDEND_URL, PUBLIC_OFFERING_URL, ...ANNOUNCEMENT_PAGES];
  const combinedHash = sha256Hex(
    sourcesRun.map((s) => `${s.source_url}:${s.raw_sha256 ?? 'missing'}`).join('\n'),
  );

  const output: CalendarFile = {
    schema_version: 'sharehub-corporate-actions-v1',
    updated_at: fetchedAt,
    source_url: DIVIDEND_URL,
    source_urls: allSourceUrls,
    raw_sha256: combinedHash,
    entry_count: entries.length,
    warnings: [
      'Append-only ledger: existing entries are never overwritten or removed.',
      'Announcement rows without an explicit eventDate record announcement_date with date_basis="announcement_date"; dates are never inferred from free text.',
      'ShareHub announcement timestamps (time field) are unix MILLISECONDS when present.',
    ],
    last_run: {
      fetched_at: fetchedAt,
      appended_total: appendedTotal,
      sources: sourcesRun,
    },
    entries,
  };

  const failedSources = sourcesRun.filter((s) => s.error);
  const allSourcesFailed = failedSources.length === sourcesRun.length;
  const targetDate = getNepalDateIso();
  const metaFailurePath = path.join(process.cwd(), 'data', 'meta', `calendar-${targetDate}.json`);

  if (failedSources.length > 0) {
    writeCalendarFailureMeta({
      metaFailurePath,
      targetDate,
      fetchedAt,
      sourceUrls: allSourceUrls,
      rawSha256: combinedHash,
      gaps: failedSources.map((s) => `${s.source_url}: ${s.error}`),
      sources: sourcesRun,
    });
  }

  if (allSourcesFailed && entries.length === 0) {
    console.log(
      JSON.stringify({
        status: 'failed',
        entry_count: 0,
        appended: 0,
        meta_path: `data/meta/calendar-${targetDate}.json`,
        errors: failedSources.length,
      }),
    );
    process.exit(0);
  }

  writeFileSync(outPath, JSON.stringify(output, null, 2) + '\n', 'utf8');
  console.log(
    JSON.stringify({
      status: allSourcesFailed ? 'failed' : 'ok',
      entry_count: entries.length,
      appended: appendedTotal,
      path: 'data/calendar/corporate-actions.json',
      errors: failedSources.length,
    }),
  );
}

main().catch((err) => {
  const message = err instanceof Error ? err.message : String(err);
  const fetchedAt = new Date().toISOString();
  const targetDate = getNepalDateIso();
  const metaFailurePath = path.join(process.cwd(), 'data', 'meta', `calendar-${targetDate}.json`);
  try {
    writeCalendarFailureMeta({
      metaFailurePath,
      targetDate,
      fetchedAt,
      sourceUrls: [DIVIDEND_URL, PUBLIC_OFFERING_URL, ...ANNOUNCEMENT_PAGES],
      rawSha256: null,
      gaps: [`Unexpected calendar collector error on ${targetDate}: ${message}`],
    });
  } catch (writeErr) {
    console.error('[fetch-calendar] failed to write failure meta:', writeErr);
  }
  console.error('[fetch-calendar] unexpected error:', err);
  process.exit(0);
});
