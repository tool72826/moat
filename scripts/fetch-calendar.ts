import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const DIVIDEND_BASE_URL = 'https://sharehubnepal.com/data/api/v1/dividend';
const DIVIDEND_URL = `${DIVIDEND_BASE_URL}?Page=1&Size=100`;
const MAX_DIVIDEND_PAGES = 20;
const PUBLIC_OFFERING_BASE_URL = 'https://sharehubnepal.com/data/api/v1/public-offering';
const PUBLIC_OFFERING_URL = `${PUBLIC_OFFERING_BASE_URL}?Page=1&Size=100`;
const MAX_PUBLIC_OFFERING_PAGES = 120;
const ANNOUNCEMENT_BASE_URL = 'https://sharehubnepal.com/data/api/v1/announcement';
const ANNOUNCEMENT_URL = `${ANNOUNCEMENT_BASE_URL}?Page=1&Size=100`;
const MAX_ANNOUNCEMENT_PAGES = 120;
const PAGE_SLEEP_MS = 400;
const FETCH_TIMEOUT_MS = 20_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function dividendPageUrl(page: number): string {
  return `${DIVIDEND_BASE_URL}?Page=${page}&Size=100`;
}

function publicOfferingPageUrl(page: number): string {
  return `${PUBLIC_OFFERING_BASE_URL}?Page=${page}&Size=100`;
}

function announcementPageUrl(page: number): string {
  return `${ANNOUNCEMENT_BASE_URL}?Page=${page}&Size=100`;
}

type CalendarEventType =
  | 'dividend_announcement'
  | 'book_closure'
  | 'rights_opening'
  | 'rights_closing'
  | 'rights_extended_closing'
  | 'lock_in_expiry'
  | 'trading_halt'
  | 'trading_resumption'
  | 'exchange_alert'
  | 'other_announcement';

interface CalendarEntry {
  symbol: string;
  event_type: CalendarEventType;
  date: string;
  source_url: string;
  raw_sha256: string;
  fetched_at: string;
  date_basis?: 'published_date' | 'event_date' | 'announcement_date';
  announced_at?: string | null;
  title?: string;
  fiscal_year?: string | null;
  bonus_pct?: number | null;
  cash_pct?: number | null;
  total_pct?: number | null;
  agm_date?: string | null;
  approved_date?: string | null;
  listing_date?: string | null;
  right_share_ratio?: string | null;
  status?: string | null;
  source_status?: string | null;
  source_category?: string | null;
  source_type?: string | null;
  security_name?: string | null;
  details?: string | null;
  company_name_extracted?: string;
  company_name_extracted_authoritative?: false;
  attachment_url?: string | null;
}

const ANNOUNCEMENT_EXPANSION_TYPES = new Set<CalendarEventType>([
  'trading_halt',
  'trading_resumption',
  'exchange_alert',
  'other_announcement',
]);

function classifyAnnouncement(
  title: string,
  sourceCategory: string | null,
  sourceType: string | null,
): CalendarEventType {
  // Check resumption before halt so phrases like "resumption after suspension" classify as resumption.
  if (/कारोबार\s*फुकुवा|\bresumption\b/i.test(title)) {
    return 'trading_resumption';
  }
  if (/कारोबार\s*रोक्का|कारोबार\s*बन्द|निलम्बन|\bhalt\b|\bsuspension\b|\bsuspended\b|trading\s+closed/i.test(title)) {
    return 'trading_halt';
  }
  if (sourceCategory === 'Nepse News and Alert' || sourceType === 'NewsAndAlert') {
    return 'exchange_alert';
  }
  if (/lock[\s-]*in/i.test(title)) {
    return 'lock_in_expiry';
  }
  if (/book[\s-]*clos/i.test(title)) {
    return 'book_closure';
  }
  if (/dividend|bonus share/i.test(title)) {
    return 'dividend_announcement';
  }
  return 'other_announcement';
}

function extractParenthesisedCompanyName(title: string, symbol: string): string | null {
  const matches = [...title.matchAll(/\(([^()]+)\)/g)];
  const symUpper = symbol.trim().toUpperCase();
  for (let i = matches.length - 1; i >= 0; i--) {
    const candidate = matches[i][1].replace(/\s+/g, ' ').trim();
    if (candidate.length < 4) continue;
    if (!/[A-Za-z]/.test(candidate)) continue;
    if (/^FY\b/i.test(candidate)) continue;
    if (symUpper !== '' && symUpper !== 'N/A' && candidate.toUpperCase() === symUpper) continue;
    // Skip short ticker-only parens like "(NIL)" unless no full name exists and symbol is N/A.
    if (symUpper !== 'N/A' && /^[A-Z0-9._-]+$/.test(candidate) && candidate.length <= 8) continue;
    return candidate;
  }
  return null;
}

function canonicalDateBasis(eventType: CalendarEventType): 'published_date' | 'event_date' {
  return eventType === 'dividend_announcement' ? 'published_date' : 'event_date';
}

interface SourceRunStatus {
  source_url: string;
  http_status: number | null;
  raw_sha256: string | null;
  extracted: number;
  appended: number;
  error: string | null;
}

interface LegacyMigrationRecord {
  symbol: string;
  event_type: CalendarEventType;
  date: string;
  old_date_basis: string | null;
  new_date_basis: string | null;
  announced_at: string | null;
  source_url: string;
}

interface LegacyMigrationSummary {
  target_description: string;
  total_targeted: number;
  resolved_count: number;
  unresolved_count: number;
  resolved_rows: LegacyMigrationRecord[];
  unresolved_rows: Array<{
    symbol: string;
    event_type: CalendarEventType;
    date: string;
    source_url: string;
  }>;
}

interface CalendarFile {
  schema_version: string;
  updated_at: string;
  source_url: string;
  source_urls: string[];
  raw_sha256: string;
  entry_count: number;
  warnings: string[];
  legacy_migration?: LegacyMigrationSummary;
  last_run: {
    fetched_at: string;
    appended_total: number;
    date_basis_migrated: number;
    dividend_pages_fetched: number;
    dividend_total_pages_reported_by_api: number | null;
    public_offering_pages_fetched: number;
    public_offering_total_pages_reported_by_api: number | null;
    announcement_pages_fetched: number;
    announcement_total_pages_reported_by_api: number | null;
    announcement_date_fallback_count: number;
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

function entryKey(
  e: Pick<CalendarEntry, 'symbol' | 'event_type' | 'date' | 'source_url' | 'title' | 'attachment_url'>,
): string {
  const base = `${e.symbol.toUpperCase()}|${e.event_type}|${e.date}|${e.source_url}`;
  if (ANNOUNCEMENT_EXPANSION_TYPES.has(e.event_type)) {
    const normTitle = (e.title ?? '').replace(/\s+/g, ' ').trim();
    return `${base}|${normTitle}|${e.attachment_url ?? ''}`;
  }
  return base;
}

function eventLogicalKey(
  e: Pick<CalendarEntry, 'symbol' | 'event_type' | 'date' | 'title' | 'attachment_url'>,
): string {
  const base = `${e.symbol.toUpperCase()}|${e.event_type}|${e.date}`;
  if (ANNOUNCEMENT_EXPANSION_TYPES.has(e.event_type)) {
    const normTitle = (e.title ?? '').replace(/\s+/g, ' ').trim();
    return `${base}|${normTitle}|${e.attachment_url ?? ''}`;
  }
  return base;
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

function extractContentAndTotalPages(rawText: string): { items: unknown[]; totalPages: number | null } {
  const json = JSON.parse(rawText) as Record<string, unknown>;
  if (json.data && typeof json.data === 'object' && !Array.isArray(json.data)) {
    const dataObj = json.data as Record<string, unknown>;
    const totalPages =
      typeof dataObj.totalPages === 'number' && Number.isFinite(dataObj.totalPages)
        ? dataObj.totalPages
        : null;
    const items = Array.isArray(dataObj.content) ? dataObj.content : [];
    return { items, totalPages };
  }
  if (Array.isArray(json.data)) return { items: json.data, totalPages: null };
  return { items: [], totalPages: null };
}

function loadExistingCalendar(filePath: string): {
  entries: CalendarEntry[];
  priorSourceUrls: Set<string>;
  priorLegacyMigration?: LegacyMigrationSummary;
} {
  if (!existsSync(filePath)) return { entries: [], priorSourceUrls: new Set<string>() };
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as Partial<CalendarFile>;
    const entries = Array.isArray(parsed.entries) ? parsed.entries : [];
    const priorSourceUrls = new Set<string>(
      Array.isArray(parsed.source_urls) ? parsed.source_urls.filter((u): u is string => typeof u === 'string') : [],
    );
    return { entries, priorSourceUrls, priorLegacyMigration: parsed.legacy_migration };
  } catch {
    return { entries: [], priorSourceUrls: new Set<string>() };
  }
}

async function main(): Promise<void> {
  const fetchedAt = new Date().toISOString();
  const calendarDir = path.join(process.cwd(), 'data', 'calendar');
  ensureDir(calendarDir);
  const outPath = path.join(calendarDir, 'corporate-actions.json');

  // Append-only: never overwrite or delete any past entry.
  // Only migrate date_basis by event_type (never overwrite announcement_date fallback rows).
  const { entries, priorSourceUrls, priorLegacyMigration } = loadExistingCalendar(outPath);
  const legacyTargetEntries = entries.filter(
    (e) =>
      /\/announcement\?Page=[123]&Size=100$/.test(e.source_url) &&
      typeof e.fetched_at === 'string' &&
      e.fetched_at.startsWith('2026-12-24') &&
      e.announced_at === undefined,
  );
  let dateBasisMigrated = 0;
  for (const entry of entries) {
    if (entry.date_basis === 'announcement_date') continue;
    const targetBasis = canonicalDateBasis(entry.event_type);
    if (entry.date_basis !== targetBasis) {
      entry.date_basis = targetBasis;
      dateBasisMigrated++;
    }
  }
  if (dateBasisMigrated > 0) {
    console.log(`[fetch-calendar] migrated date_basis on ${dateBasisMigrated} existing entries (date values untouched).`);
  }

  const seenKeys = new Set<string>(entries.map(entryKey));
  const seenDividendLogicalKeys = new Set<string>(
    entries
      .filter((e) => e.event_type === 'dividend_announcement' || e.event_type === 'book_closure')
      .map(eventLogicalKey),
  );
  const seenOfferingLogicalKeys = new Set<string>(
    entries
      .filter(
        (e) =>
          e.event_type === 'book_closure' ||
          e.event_type === 'rights_opening' ||
          e.event_type === 'rights_closing' ||
          e.event_type === 'rights_extended_closing',
      )
      .map(eventLogicalKey),
  );
  const seenAnnouncementLogicalKeys = new Set<string>(
    entries.map(eventLogicalKey),
  );
  const sourcesRun: SourceRunStatus[] = [];
  const dividendPageUrls: string[] = [];
  const publicOfferingPageUrls: string[] = [];
  const announcementPageUrls: string[] = [];
  let appendedTotal = 0;
  let announcementDateFallbackCount = 0;

  const appendIfNew = (candidate: CalendarEntry): boolean => {
    const key = entryKey(candidate);
    if (seenKeys.has(key)) return false;
    seenKeys.add(key);
    entries.push(candidate);
    appendedTotal++;
    return true;
  };

  // 1) Dividends & book-closure dates — paginate Page=1..N until zero new rows, cap at 20.
  let dividendPagesFetched = 0;
  let dividendTotalPagesApi: number | null = null;
  for (let page = 1; page <= MAX_DIVIDEND_PAGES; page++) {
    const url = dividendPageUrl(page);
    dividendPageUrls.push(url);
    dividendPagesFetched++;

    const res = await fetchJsonText(url);
    const rawHash = res.text ? sha256Hex(res.text) : null;
    let extracted = 0;
    let appended = 0;
    let error = res.error;

    if (res.ok && res.text && rawHash) {
      try {
        const { items, totalPages } = extractContentAndTotalPages(res.text);
        if (totalPages !== null && dividendTotalPagesApi === null) dividendTotalPagesApi = totalPages;
        for (const item of items) {
          if (!item || typeof item !== 'object') continue;
          const r = item as Record<string, unknown>;
          const symbol = typeof r.symbol === 'string' ? r.symbol.trim().toUpperCase() : '';
          if (!symbol) continue;

          const annDate = extractIsoDate(r.announcementDate);
          const rawStatus = typeof r.status === 'string' ? r.status : null;
          const agmDate = typeof r.agmDate === 'string' && r.agmDate.trim() ? r.agmDate.trim() : null;
          const approvedDate = typeof r.approvedDate === 'string' && r.approvedDate.trim() ? r.approvedDate.trim() : null;
          const listingDate = typeof r.listingDate === 'string' && r.listingDate.trim() ? r.listingDate.trim() : null;

          if (annDate) {
            extracted++;
            const lKey = eventLogicalKey({ symbol, event_type: 'dividend_announcement', date: annDate });
            if (!seenDividendLogicalKeys.has(lKey)) {
              if (
                appendIfNew({
                  symbol,
                  event_type: 'dividend_announcement',
                  date: annDate,
                  source_url: url,
                  raw_sha256: rawHash,
                  fetched_at: fetchedAt,
                  date_basis: canonicalDateBasis('dividend_announcement'),
                  announced_at: annDate,
                  fiscal_year: typeof r.fiscalYear === 'string' ? r.fiscalYear : null,
                  bonus_pct: toNullableNumber(r.bonus),
                  cash_pct: toNullableNumber(r.cash),
                  total_pct: toNullableNumber(r.total),
                  agm_date: agmDate,
                  approved_date: approvedDate,
                  listing_date: listingDate,
                  status: rawStatus,
                  source_status: rawStatus,
                })
              ) {
                seenDividendLogicalKeys.add(lKey);
                appended++;
              }
            }
          }

          const bookCloseDate = extractIsoDate(r.bookClosureDate);
          if (bookCloseDate) {
            extracted++;
            const lKey = eventLogicalKey({ symbol, event_type: 'book_closure', date: bookCloseDate });
            if (!seenDividendLogicalKeys.has(lKey)) {
              if (
                appendIfNew({
                  symbol,
                  event_type: 'book_closure',
                  date: bookCloseDate,
                  source_url: url,
                  raw_sha256: rawHash,
                  fetched_at: fetchedAt,
                  date_basis: canonicalDateBasis('book_closure'),
                  announced_at: annDate ?? null,
                  fiscal_year: typeof r.fiscalYear === 'string' ? r.fiscalYear : null,
                  bonus_pct: toNullableNumber(r.bonus),
                  cash_pct: toNullableNumber(r.cash),
                  total_pct: toNullableNumber(r.total),
                  agm_date: agmDate,
                  approved_date: approvedDate,
                  listing_date: listingDate,
                  status: rawStatus,
                  source_status: rawStatus,
                })
              ) {
                seenDividendLogicalKeys.add(lKey);
                appended++;
              }
            }
          }
        }
      } catch (err) {
        error = `Parse error: ${err instanceof Error ? err.message : String(err)}`;
      }
    }

    sourcesRun.push({ source_url: url, http_status: res.status, raw_sha256: rawHash, extracted, appended, error });

    if (error || appended === 0) {
      break;
    }
  }

  // 2) Rights subscription windows & book-closures from public offerings — paginate Page=1..N, cap 120.
  let publicOfferingPagesFetched = 0;
  let publicOfferingTotalPagesApi: number | null = null;
  let prevOfferingHash: string | null = null;
  for (let page = 1; page <= MAX_PUBLIC_OFFERING_PAGES; page++) {
    const url = publicOfferingPageUrl(page);
    publicOfferingPageUrls.push(url);
    publicOfferingPagesFetched++;

    const res = await fetchJsonText(url);
    const rawHash = res.text ? sha256Hex(res.text) : null;
    let extracted = 0;
    let appended = 0;
    let itemCount = 0;
    let error = res.error;

    if (res.ok && res.text && rawHash) {
      try {
        const { items, totalPages } = extractContentAndTotalPages(res.text);
        if (totalPages !== null && publicOfferingTotalPagesApi === null) publicOfferingTotalPagesApi = totalPages;
        itemCount = items.length;
        for (const item of items) {
          if (!item || typeof item !== 'object') continue;
          const r = item as Record<string, unknown>;
          const symbol = typeof r.symbol === 'string' ? r.symbol.trim().toUpperCase() : '';
          if (!symbol) continue;

          const offeringType = typeof r.type === 'string' ? r.type : '';
          const offeringAnnDate = extractIsoDate(r.announcementDate);
          const offeringRawStatus = typeof r.status === 'string' ? r.status : null;
          const bookCloseDate = extractIsoDate(r.bookClosureDate);
          if (bookCloseDate) {
            extracted++;
            const lKey = eventLogicalKey({ symbol, event_type: 'book_closure', date: bookCloseDate });
            if (!seenOfferingLogicalKeys.has(lKey)) {
              if (
                appendIfNew({
                  symbol,
                  event_type: 'book_closure',
                  date: bookCloseDate,
                  source_url: url,
                  raw_sha256: rawHash,
                  fetched_at: fetchedAt,
                  date_basis: canonicalDateBasis('book_closure'),
                  announced_at: offeringAnnDate ?? null,
                  right_share_ratio: typeof r.rightShareRatio === 'string' ? r.rightShareRatio : null,
                  status: offeringRawStatus,
                  source_status: offeringRawStatus,
                })
              ) {
                seenOfferingLogicalKeys.add(lKey);
                seenDividendLogicalKeys.add(lKey);
                appended++;
              }
            }
          }

          if (offeringType === 'Right') {
            const openDate = extractIsoDate(r.openingDate);
            const closeDate = extractIsoDate(r.closingDate);
            const extCloseDate = extractIsoDate(r.extendedClosingDate);
            const ratio = typeof r.rightShareRatio === 'string' ? r.rightShareRatio : null;

            if (openDate) {
              extracted++;
              const lKey = eventLogicalKey({ symbol, event_type: 'rights_opening', date: openDate });
              if (!seenOfferingLogicalKeys.has(lKey)) {
                if (
                  appendIfNew({
                    symbol,
                    event_type: 'rights_opening',
                    date: openDate,
                    source_url: url,
                    raw_sha256: rawHash,
                    fetched_at: fetchedAt,
                    date_basis: canonicalDateBasis('rights_opening'),
                    announced_at: offeringAnnDate ?? null,
                    right_share_ratio: ratio,
                    status: offeringRawStatus,
                    source_status: offeringRawStatus,
                  })
                ) {
                  seenOfferingLogicalKeys.add(lKey);
                  appended++;
                }
              }
            }
            if (closeDate) {
              extracted++;
              const lKey = eventLogicalKey({ symbol, event_type: 'rights_closing', date: closeDate });
              if (!seenOfferingLogicalKeys.has(lKey)) {
                if (
                  appendIfNew({
                    symbol,
                    event_type: 'rights_closing',
                    date: closeDate,
                    source_url: url,
                    raw_sha256: rawHash,
                    fetched_at: fetchedAt,
                    date_basis: canonicalDateBasis('rights_closing'),
                    announced_at: offeringAnnDate ?? null,
                    right_share_ratio: ratio,
                    status: offeringRawStatus,
                    source_status: offeringRawStatus,
                  })
                ) {
                  seenOfferingLogicalKeys.add(lKey);
                  appended++;
                }
              }
            }
            if (extCloseDate) {
              extracted++;
              const lKey = eventLogicalKey({ symbol, event_type: 'rights_extended_closing', date: extCloseDate });
              if (!seenOfferingLogicalKeys.has(lKey)) {
                if (
                  appendIfNew({
                    symbol,
                    event_type: 'rights_extended_closing',
                    date: extCloseDate,
                    source_url: url,
                    raw_sha256: rawHash,
                    fetched_at: fetchedAt,
                    date_basis: canonicalDateBasis('rights_extended_closing'),
                    announced_at: offeringAnnDate ?? null,
                    right_share_ratio: ratio,
                    status: offeringRawStatus,
                    source_status: offeringRawStatus,
                  })
                ) {
                  seenOfferingLogicalKeys.add(lKey);
                  appended++;
                }
              }
            }
          }
        }
      } catch (err) {
        error = `Parse error: ${err instanceof Error ? err.message : String(err)}`;
      }
    }

    sourcesRun.push({ source_url: url, http_status: res.status, raw_sha256: rawHash, extracted, appended, error });
    const repeatedBody = rawHash !== null && rawHash === prevOfferingHash;
    prevOfferingHash = rawHash;
    const hadUnfetchedNextPage =
      page < MAX_PUBLIC_OFFERING_PAGES && !priorSourceUrls.has(publicOfferingPageUrl(page + 1));
    if (error || itemCount === 0 || repeatedBody || (appended === 0 && !hadUnfetchedNextPage)) {
      break;
    }
    await sleep(PAGE_SLEEP_MS);
  }

  // 3) Corporate announcements (lock-in expiries, book-closures, dividend announcements) — paginate Page=1..N, cap 120.
  // Also collect source rows from Pages 1..3 for targeted migration of the 87 legacy 2026-12-24 rows lacking announced_at.
  const legacySourceLookup = new Map<
    string,
    { eventDate: string | null; annDate: string | null; sourceUrl: string }
  >();
  let announcementPagesFetched = 0;
  let announcementTotalPagesApi: number | null = null;
  let prevAnnHash: string | null = null;
  for (let page = 1; page <= MAX_ANNOUNCEMENT_PAGES; page++) {
    const annUrl = announcementPageUrl(page);
    announcementPageUrls.push(annUrl);
    announcementPagesFetched++;

    const res = await fetchJsonText(annUrl);
    const rawHash = res.text ? sha256Hex(res.text) : null;
    let extracted = 0;
    let appended = 0;
    let itemCount = 0;
    let error = res.error;

    if (res.ok && res.text && rawHash) {
      try {
        const { items, totalPages } = extractContentAndTotalPages(res.text);
        if (totalPages !== null && announcementTotalPagesApi === null) announcementTotalPagesApi = totalPages;
        itemCount = items.length;
        for (const item of items) {
          if (!item || typeof item !== 'object') continue;
          const r = item as Record<string, unknown>;
          const rawSymbol = typeof r.symbol === 'string' ? r.symbol.trim() : '';
          const symbol = rawSymbol ? (rawSymbol.toUpperCase() === 'N/A' ? 'N/A' : rawSymbol.toUpperCase()) : 'N/A';
          const title = typeof r.title === 'string' ? r.title.trim() : '';
          if (!title) continue;

          const sourceCategory = typeof r.category === 'string' ? r.category : null;
          const sourceType = typeof r.type === 'string' ? r.type : null;
          const securityName = typeof r.securityName === 'string' ? r.securityName : null;
          const details = typeof r.details === 'string' ? r.details : null;
          const attachmentUrl = typeof r.attachmentUrl === 'string' ? r.attachmentUrl : null;
          const eventType = classifyAnnouncement(title, sourceCategory, sourceType);

          const eventDate = extractIsoDate(r.eventDate);
          const annDate = extractIsoDate(r.announcementDate);
          const chosenDate = eventDate ?? annDate;
          if (!chosenDate) continue;
          const usedAnnFallback = !eventDate && Boolean(annDate);
          const dateBasis: 'published_date' | 'event_date' | 'announcement_date' = usedAnnFallback
            ? 'announcement_date'
            : canonicalDateBasis(eventType);
          const annRawStatus = typeof r.status === 'string' ? r.status : null;
          const companyNameExtracted = extractParenthesisedCompanyName(title, symbol);

          const lKey = eventLogicalKey({
            symbol,
            event_type: eventType,
            date: chosenDate,
            title,
            attachment_url: attachmentUrl,
          });
          if (page <= 3 && !legacySourceLookup.has(lKey)) {
            legacySourceLookup.set(lKey, { eventDate, annDate, sourceUrl: annUrl });
          }

          extracted++;
          if (!seenAnnouncementLogicalKeys.has(lKey)) {
            const candidate: CalendarEntry = {
              symbol,
              event_type: eventType,
              date: chosenDate,
              source_url: annUrl,
              raw_sha256: rawHash,
              fetched_at: fetchedAt,
              date_basis: dateBasis,
              announced_at: annDate ?? null,
              source_status: annRawStatus,
              source_category: sourceCategory,
              source_type: sourceType,
              security_name: securityName,
              details,
              title,
              attachment_url: attachmentUrl,
              ...(companyNameExtracted
                ? {
                    company_name_extracted: companyNameExtracted,
                    company_name_extracted_authoritative: false as const,
                  }
                : {}),
            };
            if (appendIfNew(candidate)) {
              seenAnnouncementLogicalKeys.add(lKey);
              if (usedAnnFallback) announcementDateFallbackCount++;
              appended++;
            }
          }
        }
      } catch (err) {
        error = `Parse error: ${err instanceof Error ? err.message : String(err)}`;
      }
    }

    sourcesRun.push({ source_url: annUrl, http_status: res.status, raw_sha256: rawHash, extracted, appended, error });
    const repeatedBody = rawHash !== null && rawHash === prevAnnHash;
    prevAnnHash = rawHash;
    const hasUnfetchedLaterPage = (() => {
      for (let next = page + 1; next <= MAX_ANNOUNCEMENT_PAGES; next++) {
        if (!priorSourceUrls.has(announcementPageUrl(next))) return true;
      }
      return false;
    })();
    if (error || itemCount === 0 || repeatedBody || (appended === 0 && !hasUnfetchedLaterPage)) {
      break;
    }
    await sleep(PAGE_SLEEP_MS);
  }

  // Targeted migration for the legacy 2026-12-24 announcement?Page=1..3 rows lacking announced_at.
  // Match strictly by symbol|event_type|date against re-fetched Pages 1..3. NEVER alter entry.date.
  const legacyResolvedRows: LegacyMigrationRecord[] = [];
  const legacyUnresolvedRows: Array<{
    symbol: string;
    event_type: CalendarEventType;
    date: string;
    source_url: string;
  }> = [];

  for (const entry of legacyTargetEntries) {
    const key = eventLogicalKey(entry);
    const match = legacySourceLookup.get(key);
    if (match) {
      const oldBasis = entry.date_basis ?? null;
      const usedFallback = !match.eventDate && Boolean(match.annDate);
      const newBasis = usedFallback ? 'announcement_date' : canonicalDateBasis(entry.event_type);
      entry.announced_at = match.annDate ?? null;
      entry.date_basis = newBasis;
      legacyResolvedRows.push({
        symbol: entry.symbol,
        event_type: entry.event_type,
        date: entry.date,
        old_date_basis: oldBasis,
        new_date_basis: newBasis,
        announced_at: entry.announced_at,
        source_url: entry.source_url,
      });
    } else {
      legacyUnresolvedRows.push({
        symbol: entry.symbol,
        event_type: entry.event_type,
        date: entry.date,
        source_url: entry.source_url,
      });
    }
  }

  const legacyMigrationSummary: LegacyMigrationSummary =
    legacyTargetEntries.length > 0
      ? {
          target_description: 'Legacy 2026-12-24 announcement?Page=1..3 rows lacking announced_at',
          total_targeted: legacyTargetEntries.length,
          resolved_count: legacyResolvedRows.length,
          unresolved_count: legacyUnresolvedRows.length,
          resolved_rows: legacyResolvedRows,
          unresolved_rows: legacyUnresolvedRows,
        }
      : priorLegacyMigration ?? {
          target_description: 'Legacy 2026-12-24 announcement?Page=1..3 rows lacking announced_at',
          total_targeted: 0,
          resolved_count: 0,
          unresolved_count: 0,
          resolved_rows: [],
          unresolved_rows: [],
        };

  if (legacyTargetEntries.length > 0) {
    console.log(
      `[fetch-calendar] legacy announcement migration: targeted=${legacyTargetEntries.length}, resolved=${legacyResolvedRows.length}, unresolved=${legacyUnresolvedRows.length} (date values untouched).`,
    );
  }

  const allSourceUrls = Array.from(
    new Set([...priorSourceUrls, ...dividendPageUrls, ...publicOfferingPageUrls, ...announcementPageUrls]),
  );
  const combinedHash = sha256Hex(
    sourcesRun.map((s) => `${s.source_url}:${s.raw_sha256 ?? 'missing'}`).join('\n'),
  );

  const notAnnouncedWithDividend = entries
    .filter((e) => {
      const hasBonus = typeof e.bonus_pct === 'number' && e.bonus_pct > 0;
      const hasCash = typeof e.cash_pct === 'number' && e.cash_pct > 0;
      return e.status === 'NotAnnounced' && (hasBonus || hasCash);
    })
    .map(
      (e) =>
        `${e.symbol} (${e.event_type} ${e.date}: bonus_pct=${e.bonus_pct ?? null}, cash_pct=${e.cash_pct ?? null})`,
    );

  // Suspect existing/new entries where date equals announced_at while date_basis is "event_date".
  // Do NOT silently rewrite them — surface verbatim in warnings[].
  const suspectEventDateMatchesAnnounced = entries
    .filter((e) => Boolean(e.announced_at) && e.date === e.announced_at && e.date_basis === 'event_date')
    .map((e) => `${e.symbol} (${e.event_type}, ${e.date})`);

  const warnings: string[] = [
    'Append-only ledger: existing entries are never overwritten or removed.',
    'date_basis is assigned per event_type (dividend_announcement -> "published_date"; book_closure, rights windows, lock_in_expiry -> "event_date"), except announcement rows falling back to announcementDate when eventDate is null use date_basis="announcement_date".',
    'raw_sha256 on calendar entries is the SOURCE PAGE hash, not a per-entry hash.',
    'ShareHub announcement timestamps (time field) are unix MILLISECONDS when present.',
  ];
  if (dateBasisMigrated > 0) {
    warnings.push(
      `Migrated date_basis on ${dateBasisMigrated} existing entries by event_type; no date values were modified.`,
    );
  }
  if (legacyResolvedRows.length > 0) {
    warnings.push(
      `Legacy 2026-12-24 announcement migration resolved ${legacyResolvedRows.length}/${legacyTargetEntries.length} rows (date values untouched).`,
    );
  }
  if (legacyUnresolvedRows.length > 0) {
    warnings.push(
      `Legacy 2026-12-24 announcement rows unresolved (${legacyUnresolvedRows.length}; left untouched): ${legacyUnresolvedRows.map((r) => `${r.symbol} (${r.event_type}, ${r.date})`).join('; ')}`,
    );
  }
  if (suspectEventDateMatchesAnnounced.length > 0) {
    warnings.push(
      `Suspect rows with date === announced_at and date_basis="event_date" (${suspectEventDateMatchesAnnounced.length} entries; NOT rewritten): ${suspectEventDateMatchesAnnounced.join('; ')}`,
    );
  }
  if (notAnnouncedWithDividend.length > 0) {
    warnings.push(
      `Ambiguous status="NotAnnounced" with bonus_pct > 0 or cash_pct > 0 (${notAnnouncedWithDividend.length} entries; surfaced without resolving): ${notAnnouncedWithDividend.join('; ')}`,
    );
  }

  const output: CalendarFile = {
    schema_version: 'sharehub-corporate-actions-v1',
    updated_at: fetchedAt,
    source_url: DIVIDEND_URL,
    source_urls: allSourceUrls,
    raw_sha256: combinedHash,
    entry_count: entries.length,
    warnings,
    legacy_migration: legacyMigrationSummary,
    last_run: {
      fetched_at: fetchedAt,
      appended_total: appendedTotal,
      date_basis_migrated: dateBasisMigrated,
      dividend_pages_fetched: dividendPagesFetched,
      dividend_total_pages_reported_by_api: dividendTotalPagesApi,
      public_offering_pages_fetched: publicOfferingPagesFetched,
      public_offering_total_pages_reported_by_api: publicOfferingTotalPagesApi,
      announcement_pages_fetched: announcementPagesFetched,
      announcement_total_pages_reported_by_api: announcementTotalPagesApi,
      announcement_date_fallback_count: announcementDateFallbackCount,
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
        date_basis_migrated: dateBasisMigrated,
        dividend_pages_fetched: dividendPagesFetched,
        dividend_total_pages_reported_by_api: dividendTotalPagesApi,
        public_offering_pages_fetched: publicOfferingPagesFetched,
        public_offering_total_pages_reported_by_api: publicOfferingTotalPagesApi,
        announcement_pages_fetched: announcementPagesFetched,
        announcement_total_pages_reported_by_api: announcementTotalPagesApi,
        announcement_date_fallback_count: announcementDateFallbackCount,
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
      date_basis_migrated: dateBasisMigrated,
      dividend_pages_fetched: dividendPagesFetched,
      dividend_total_pages_reported_by_api: dividendTotalPagesApi,
      public_offering_pages_fetched: publicOfferingPagesFetched,
      public_offering_total_pages_reported_by_api: publicOfferingTotalPagesApi,
      announcement_pages_fetched: announcementPagesFetched,
      announcement_total_pages_reported_by_api: announcementTotalPagesApi,
      announcement_date_fallback_count: announcementDateFallbackCount,
      legacy_targeted: legacyMigrationSummary.total_targeted,
      legacy_resolved: legacyMigrationSummary.resolved_count,
      legacy_unresolved: legacyMigrationSummary.unresolved_count,
      suspect_event_date_matches_announced_count: suspectEventDateMatchesAnnounced.length,
      not_announced_with_dividend_count: notAnnouncedWithDividend.length,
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
      sourceUrls: [DIVIDEND_URL, PUBLIC_OFFERING_URL, ANNOUNCEMENT_URL],
      rawSha256: null,
      gaps: [`Unexpected calendar collector error on ${targetDate}: ${message}`],
    });
  } catch (writeErr) {
    console.error('[fetch-calendar] failed to write failure meta:', writeErr);
  }
  console.error('[fetch-calendar] unexpected error:', err);
  process.exit(0);
});
