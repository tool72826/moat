import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FETCH_TIMEOUT_MS = 20_000;
const MAX_PAGES = 120;
const PAGE_SLEEP_MS = 400;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

type NoticeCategory = 'kyc' | 'circular' | 'directive' | 'holiday' | 'other';
type NoticeSourceName = 'sebon' | 'cdsc' | 'nepalstock';

interface SourceFetchResult {
  url: string;
  http_status: number | null;
  raw_sha256: string | null;
  error?: string | null;
  extracted_count?: number;
  appended_count?: number;
}

interface NoticeRecord {
  title: string;
  published_date: string | null;
  ad_date: string | null;
  bs_date_raw: string | null;
  bs_date_converted?: string | null;
  conversion_source?: string | null;
  conversion_verified?: boolean;
  url: string;
  source: NoticeSourceName;
  body_sha256: string;
  category: NoticeCategory;
  effective_date: string | null;
  raw_title_verbatim: string;
}

interface BsAdYearEntry {
  bs_year: number;
  bs_year_start_ad: string;
  month_lengths: number[];
  provisional?: boolean;
  consensus_status?: string;
}

interface BsAdMapFile {
  years?: Record<string, BsAdYearEntry>;
}

interface NoticeSnapshotFile {
  date: string;
  fetched_at: string;
  status: 'ok' | 'partial' | 'failed';
  complete: boolean;
  gaps: string[];
  sources: SourceFetchResult[];
  notices: NoticeRecord[];
}

interface NoticeEndpointSpec {
  source: NoticeSourceName;
  url: string;
  defaultCategory: NoticeCategory;
  kind: 'sebon-notices' | 'sebon-circulars' | 'cdsc-news' | 'cdsc-circulars' | 'nepse-home';
  paginated: boolean;
}

const ENDPOINTS: NoticeEndpointSpec[] = [
  {
    source: 'sebon',
    url: 'https://sebon.gov.np/notices',
    defaultCategory: 'other',
    kind: 'sebon-notices',
    paginated: true,
  },
  {
    source: 'sebon',
    url: 'https://sebon.gov.np/circulars',
    defaultCategory: 'circular',
    kind: 'sebon-circulars',
    paginated: true,
  },
  {
    source: 'cdsc',
    url: 'https://cdsc.com.np/Home/news',
    defaultCategory: 'other',
    kind: 'cdsc-news',
    paginated: false,
  },
  {
    source: 'cdsc',
    url: 'https://cdsc.com.np/circulars',
    defaultCategory: 'circular',
    kind: 'cdsc-circulars',
    paginated: false,
  },
  {
    source: 'nepalstock',
    url: 'https://www.nepalstock.com/',
    defaultCategory: 'other',
    kind: 'nepse-home',
    paginated: false,
  },
];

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

function sha256HexBytes(raw: Buffer): string {
  return createHash('sha256').update(raw).digest('hex');
}

function sha256HexText(raw: string): string {
  return createHash('sha256').update(raw, 'utf8').digest('hex');
}

function ensureDir(dirPath: string): void {
  if (!existsSync(dirPath)) {
    mkdirSync(dirPath, { recursive: true });
  }
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const cp = Number.parseInt(hex, 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : _m;
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const cp = Number.parseInt(dec, 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : _m;
    });
}

function stripTagsKeepText(html: string): string {
  return decodeHtmlEntities(html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function resolveUrl(baseUrl: string, href: string): string {
  try {
    return new URL(href.trim(), baseUrl).toString();
  } catch {
    return href.trim();
  }
}

function classifyNotice(rawTitle: string, defaultCategory: NoticeCategory): NoticeCategory {
  if (/re[\s-]*kyc|\bkyc\b|ckyc|बायोमेट्रिक|केवाईसी|ग्राहक\s*पहिचान|अद्यावधिक|freeze|फ्रिज|रोक्का/i.test(rawTitle)) {
    return 'kyc';
  }
  if (/holiday|सार्वजनिक\s*बिदा|बिदा/i.test(rawTitle)) {
    return 'holiday';
  }
  if (/directive|direction|निर्देशिका|निर्देशन|नीति/i.test(rawTitle)) {
    return 'directive';
  }
  if (/circular|परिपत्र|paripatra/i.test(rawTitle)) {
    return 'circular';
  }
  return defaultCategory;
}

const DATE_TOKEN_RE = /(?:^|[^0-9])(\d{4})([-_])(\d{2})\2(\d{2})(?=$|[^0-9])/g;

function isValidMonthDay(month: number, day: number): boolean {
  return month >= 1 && month <= 12 && day >= 1 && day <= 31;
}

function isPlausibleAdYear(year: number): boolean {
  // Reject anything outside 1990..2100 and treat years >= 2050 as Bikram Sambat, not AD.
  return year >= 1990 && year <= 2100 && year < 2050;
}

function isPlausibleBsYear(year: number): boolean {
  return year >= 2050 && year <= 2150;
}

function scanDates(text: string): { adDates: string[]; bsDatesRaw: string[] } {
  const adDates: string[] = [];
  const bsDatesRaw: string[] = [];
  if (!text) return { adDates, bsDatesRaw };

  const re = new RegExp(DATE_TOKEN_RE.source, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const yearStr = m[1];
    const sep = m[2];
    const monthStr = m[3];
    const dayStr = m[4];
    const year = Number.parseInt(yearStr, 10);
    const month = Number.parseInt(monthStr, 10);
    const day = Number.parseInt(dayStr, 10);
    if (!isValidMonthDay(month, day)) continue;

    if (isPlausibleAdYear(year)) {
      adDates.push(`${yearStr}-${monthStr}-${dayStr}`);
    } else if (isPlausibleBsYear(year)) {
      bsDatesRaw.push(`${yearStr}${sep}${monthStr}${sep}${dayStr}`);
    }
  }
  return { adDates, bsDatesRaw };
}

function extractExplicitEffectiveDate(text: string): string | null {
  const m = text.match(
    /(?:effective\s+(?:from|date)|लागू\s+(?:हुने\s+)?मिति)\s*[:\-]?\s*(\d{4}-\d{2}-\d{2})/i,
  );
  return m ? extractIsoDate(m[1]) : null;
}

export function extractIsoDate(text: string): string | null {
  return scanDates(text).adDates[0] ?? null;
}

export function extractNoticeDates(
  titleOrText: string,
  hrefOrUrl = '',
): { ad_date: string | null; bs_date_raw: string | null } {
  const fromHref = scanDates(hrefOrUrl);
  const fromText = scanDates(titleOrText);
  return {
    ad_date: fromHref.adDates[0] ?? fromText.adDates[0] ?? null,
    bs_date_raw: fromText.bsDatesRaw[0] ?? fromHref.bsDatesRaw[0] ?? null,
  };
}

const BS_AD_MAP_REL_PATH = path.join('data', 'calendar', 'bs-ad-map.json');

function addUtcDaysIso(iso: string, deltaDays: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + deltaDays)).toISOString().slice(0, 10);
}

function loadBsAdMap(): Record<string, BsAdYearEntry> | null {
  const mapPath = path.join(process.cwd(), BS_AD_MAP_REL_PATH);
  if (!existsSync(mapPath)) return null;
  try {
    const doc = JSON.parse(readFileSync(mapPath, 'utf8')) as BsAdMapFile;
    return doc.years && typeof doc.years === 'object' ? doc.years : null;
  } catch {
    return null;
  }
}

function convertBsToAd(
  bsCandidate: string | null | undefined,
  yearsMap: Record<string, BsAdYearEntry> | null,
): { bs_date_converted: string | null; conversion_source: string | null; conversion_verified: boolean } {
  if (!bsCandidate || typeof bsCandidate !== 'string' || !yearsMap) {
    return { bs_date_converted: null, conversion_source: null, conversion_verified: false };
  }
  const m = bsCandidate.trim().match(/^(\d{4})[-_](\d{2})[-_](\d{2})$/);
  if (!m) {
    return { bs_date_converted: null, conversion_source: null, conversion_verified: false };
  }
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (year < 2050) {
    return { bs_date_converted: null, conversion_source: null, conversion_verified: false };
  }
  const entry = yearsMap[String(year)];
  if (!entry || !Array.isArray(entry.month_lengths) || entry.month_lengths.length !== 12) {
    return {
      bs_date_converted: null,
      conversion_source: 'data/calendar/bs-ad-map.json',
      conversion_verified: false,
    };
  }
  if (month < 1 || month > 12 || day < 1 || day > entry.month_lengths[month - 1]) {
    return {
      bs_date_converted: null,
      conversion_source: 'data/calendar/bs-ad-map.json',
      conversion_verified: false,
    };
  }
  let offset = day - 1;
  for (let i = 0; i < month - 1; i++) offset += entry.month_lengths[i];
  return {
    bs_date_converted: addUtcDaysIso(entry.bs_year_start_ad, offset),
    conversion_source: 'data/calendar/bs-ad-map.json',
    conversion_verified: entry.provisional !== true,
  };
}

function attachBsConversion(
  record: NoticeRecord,
  yearsMap: Record<string, BsAdYearEntry> | null,
): NoticeRecord {
  const pubIsBs =
    typeof record.published_date === 'string' &&
    /^\d{4}[-_]\d{2}[-_]\d{2}$/.test(record.published_date.trim()) &&
    Number(record.published_date.trim().slice(0, 4)) >= 2050;
  const candidate = record.bs_date_raw ?? (pubIsBs ? record.published_date : null);
  const conv = convertBsToAd(candidate, yearsMap);
  return {
    ...record,
    bs_date_converted: conv.bs_date_converted,
    conversion_source: conv.conversion_source,
    conversion_verified: conv.conversion_verified,
  };
}

function parseSebonTable(html: string, spec: NoticeEndpointSpec): NoticeRecord[] {
  const records: NoticeRecord[] = [];
  const rows = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];

  for (const rowMatch of rows) {
    const rowHtml = rowMatch[1];
    if (/<th\b/i.test(rowHtml)) continue;

    // Preserve HTML comments when inspecting the date column because SEBON /circulars comments out <td>YYYY-MM-DD</td>.
    const tdMatches = [...rowHtml.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => m[1]);
    if (tdMatches.length === 0) continue;

    const rawTitleVerbatim = stripTagsKeepText(tdMatches[0]);
    if (!rawTitleVerbatim) continue;

    const linkMatch = rowHtml.match(/<a[^>]+href=["']([^"']+)["']/i);
    const href = linkMatch ? decodeHtmlEntities(linkMatch[1]).trim() : '';
    const url = href ? resolveUrl(spec.url, href) : spec.url;
    const { ad_date, bs_date_raw } = extractNoticeDates(rowHtml, href);

    const bodySha256 = sha256HexText(rowHtml);
    records.push({
      title: rawTitleVerbatim,
      published_date: ad_date,
      ad_date,
      bs_date_raw,
      url,
      source: spec.source,
      body_sha256: bodySha256,
      category: classifyNotice(rawTitleVerbatim, spec.defaultCategory),
      effective_date: extractExplicitEffectiveDate(stripTagsKeepText(rowHtml)),
      raw_title_verbatim: rawTitleVerbatim,
    });
  }

  return records;
}

function parseCdscTable(html: string, spec: NoticeEndpointSpec): NoticeRecord[] {
  const records: NoticeRecord[] = [];
  const rows = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];

  for (const rowMatch of rows) {
    const rowHtml = rowMatch[1];
    if (/<th\b/i.test(rowHtml)) continue;

    const anchorMatch = rowHtml.match(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);
    if (!anchorMatch) continue;

    const href = decodeHtmlEntities(anchorMatch[1]).trim();
    const rawTitleVerbatim = stripTagsKeepText(anchorMatch[2]);
    if (!rawTitleVerbatim || !href) continue;

    const url = resolveUrl(spec.url, href);
    const plainRow = stripTagsKeepText(rowHtml);
    // Prefer AD date from the filename/URL prefix over title/row text; keep BS dates raw and unconverted.
    const { ad_date, bs_date_raw } = extractNoticeDates(plainRow, href);

    records.push({
      title: rawTitleVerbatim,
      published_date: ad_date,
      ad_date,
      bs_date_raw,
      url,
      source: spec.source,
      body_sha256: sha256HexText(rowHtml),
      category: classifyNotice(rawTitleVerbatim, spec.defaultCategory),
      effective_date: extractExplicitEffectiveDate(plainRow),
      raw_title_verbatim: rawTitleVerbatim,
    });
  }

  return records;
}

function normalizeNoticeUrlForKey(url: string): string {
  try {
    const parsed = new URL(url);
    // Strip pagination query if a row ever fell back to a listing page URL.
    if (/^\/(?:notices|circulars)\/?$/i.test(parsed.pathname) && parsed.searchParams.has('page')) {
      parsed.searchParams.delete('page');
    }
    return parsed.toString();
  } catch {
    return url;
  }
}

function noticeKey(n: Pick<NoticeRecord, 'source' | 'url' | 'raw_title_verbatim'>): string {
  return `${n.source}|${normalizeNoticeUrlForKey(n.url)}|${n.raw_title_verbatim}`;
}

function paginatedUrl(baseUrl: string, page: number): string {
  return page === 1 ? baseUrl : `${baseUrl}?page=${page}`;
}

function discoverMaxPage(html: string, baseUrl: string): number {
  const escaped = baseUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`${escaped}\\?page=(\\d+)`, 'gi');
  let maxPage = 1;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const n = Number.parseInt(m[1], 10);
    if (Number.isFinite(n) && n > maxPage && n <= MAX_PAGES) {
      maxPage = n;
    }
  }
  return maxPage;
}

function loadPriorState(
  noticesDir: string,
  targetDate: string,
): { notices: NoticeRecord[]; priorSourceUrls: Set<string> } {
  if (!existsSync(noticesDir)) return { notices: [], priorSourceUrls: new Set() };
  const priorFiles = readdirSync(noticesDir)
    .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
    .map((f) => f.replace(/\.json$/, ''))
    .filter((d) => d <= targetDate)
    .sort();

  const merged: NoticeRecord[] = [];
  const seen = new Set<string>();
  const priorSourceUrls = new Set<string>();
  for (const dateStr of priorFiles) {
    try {
      const parsed = JSON.parse(readFileSync(path.join(noticesDir, `${dateStr}.json`), 'utf8')) as Partial<NoticeSnapshotFile>;
      if (Array.isArray(parsed.sources)) {
        for (const s of parsed.sources) {
          if (s && typeof s.url === 'string' && typeof s.http_status === 'number' && s.http_status >= 200 && s.http_status < 300) {
            priorSourceUrls.add(s.url);
          }
        }
      }
      if (!Array.isArray(parsed.notices)) continue;
      for (const n of parsed.notices) {
        if (!n || typeof n.raw_title_verbatim !== 'string' || typeof n.source !== 'string' || typeof n.url !== 'string') {
          continue;
        }
        const key = noticeKey(n);
        if (seen.has(key)) continue;
        seen.add(key);
        merged.push(n);
      }
    } catch {
      // Skip unreadable prior snapshot without fabricating data.
    }
  }
  return { notices: merged, priorSourceUrls };
}

function loadPriorNotices(noticesDir: string, targetDate: string): NoticeRecord[] {
  return loadPriorState(noticesDir, targetDate).notices;
}

async function fetchHtml(
  url: string,
): Promise<{ ok: boolean; status: number | null; bytes: Buffer | null; error: string | null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; moat-notices/1.0)',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
    });
    const bytes = Buffer.from(await res.arrayBuffer());
    if (!res.ok) {
      return { ok: false, status: res.status, bytes, error: `HTTP ${res.status}` };
    }
    return { ok: true, status: res.status, bytes, error: null };
  } catch (err) {
    return { ok: false, status: null, bytes: null, error: err instanceof Error ? err.message : String(err) };
  } finally {
    clearTimeout(timer);
  }
}

async function main(): Promise<void> {
  const targetDate = getNepalDateIso();
  const fetchedAt = new Date().toISOString();
  const noticesDir = path.join(process.cwd(), 'data', 'notices');
  ensureDir(noticesDir);
  const outPath = path.join(noticesDir, `${targetDate}.json`);

  // Append-only across days: retain every past notice verbatim.
  const { notices, priorSourceUrls } = loadPriorState(noticesDir, targetDate);
  const seenKeys = new Set<string>(notices.map(noticeKey));

  const sources: SourceFetchResult[] = [];
  const gaps: string[] = [];
  const endpointStats: Array<{
    source: NoticeSourceName;
    base_url: string;
    paginated: boolean;
    pages_fetched: number;
    max_page_discovered: number;
    extracted_total: number;
    appended_total: number;
  }> = [];
  let succeededCount = 0;
  let newlyAdded = 0;

  for (const spec of ENDPOINTS) {
    const stat = {
      source: spec.source,
      base_url: spec.url,
      paginated: spec.paginated,
      pages_fetched: 0,
      max_page_discovered: 1,
      extracted_total: 0,
      appended_total: 0,
    };
    endpointStats.push(stat);

    let endpointSucceeded = false;
    let maxPageHint = 1;
    const pageCap = spec.paginated ? MAX_PAGES : 1;

    for (let page = 1; page <= pageCap; page++) {
      if (spec.paginated && page > 1) {
        await sleep(PAGE_SLEEP_MS);
      }
      const pageUrl = spec.paginated ? paginatedUrl(spec.url, page) : spec.url;
      const res = await fetchHtml(pageUrl);
      const rawSha256 = res.bytes && res.bytes.length > 0 ? sha256HexBytes(res.bytes) : null;
      stat.pages_fetched++;

      if (!res.ok || !res.bytes || res.bytes.length === 0) {
        const error = res.error ?? 'empty response';
        sources.push({
          url: pageUrl,
          http_status: res.status,
          raw_sha256: rawSha256,
          error,
          extracted_count: 0,
          appended_count: 0,
        });
        gaps.push(`${pageUrl}: ${error}`);
        break;
      }

      const html = res.bytes.toString('utf8');
      if (spec.kind === 'nepse-home') {
        // nepalstock.com serves a client-rendered Angular shell without server-rendered notices.
        const error = 'Client-rendered SPA shell returned; server-rendered notice listings unavailable without headless browser/WASM session.';
        sources.push({
          url: pageUrl,
          http_status: res.status,
          raw_sha256: rawSha256,
          error,
          extracted_count: 0,
          appended_count: 0,
        });
        gaps.push(`${pageUrl}: ${error}`);
        break;
      }

      if (spec.paginated) {
        const discovered = discoverMaxPage(html, spec.url);
        if (discovered > maxPageHint) maxPageHint = discovered;
        stat.max_page_discovered = maxPageHint;
      }

      let extracted: NoticeRecord[] = [];
      try {
        extracted =
          spec.kind === 'sebon-notices' || spec.kind === 'sebon-circulars'
            ? parseSebonTable(html, spec)
            : parseCdscTable(html, spec);
      } catch (err) {
        const error = `Parse error: ${err instanceof Error ? err.message : String(err)}`;
        sources.push({
          url: pageUrl,
          http_status: res.status,
          raw_sha256: rawSha256,
          error,
          extracted_count: 0,
          appended_count: 0,
        });
        gaps.push(`${pageUrl}: ${error}`);
        break;
      }

      if (extracted.length === 0) {
        if (page === 1) {
          const error = 'No notice rows matched expected HTML structure.';
          sources.push({
            url: pageUrl,
            http_status: res.status,
            raw_sha256: rawSha256,
            error,
            extracted_count: 0,
            appended_count: 0,
          });
          gaps.push(`${pageUrl}: ${error}`);
        } else {
          sources.push({
            url: pageUrl,
            http_status: res.status,
            raw_sha256: rawSha256,
            error: null,
            extracted_count: 0,
            appended_count: 0,
          });
        }
        break;
      }

      endpointSucceeded = true;
      let appendedOnPage = 0;
      for (const record of extracted) {
        const key = noticeKey(record);
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        notices.push(record);
        appendedOnPage++;
        newlyAdded++;
      }

      stat.extracted_total += extracted.length;
      stat.appended_total += appendedOnPage;

      sources.push({
        url: pageUrl,
        http_status: res.status,
        raw_sha256: rawSha256,
        error: null,
        extracted_count: extracted.length,
        appended_count: appendedOnPage,
      });

      if (!spec.paginated) break;

      // Stop on zero new rows unless a higher discovered page has never been fetched in prior runs.
      let hasUnfetchedLaterPage = false;
      for (let p = page + 1; p <= maxPageHint; p++) {
        if (!priorSourceUrls.has(paginatedUrl(spec.url, p))) {
          hasUnfetchedLaterPage = true;
          break;
        }
      }
      if (appendedOnPage === 0 && !hasUnfetchedLaterPage) break;
      if (page >= maxPageHint) break;
    }

    if (endpointSucceeded) succeededCount++;
  }

  const bySourceSummary: Record<
    string,
    { unique_notices: number; ad_dated_count: number; newest_ad_date: string | null; bs_or_non_ad_count: number }
  > = {};
  for (const n of notices) {
    if (!bySourceSummary[n.source]) {
      bySourceSummary[n.source] = {
        unique_notices: 0,
        ad_dated_count: 0,
        newest_ad_date: null,
        bs_or_non_ad_count: 0,
      };
    }
    const bucket = bySourceSummary[n.source];
    bucket.unique_notices++;
    const adCandidate = n.ad_date ?? n.published_date ?? null;
    if (adCandidate && /^\d{4}-\d{2}-\d{2}$/.test(adCandidate) && Number(adCandidate.slice(0, 4)) < 2050) {
      bucket.ad_dated_count++;
      if (!bucket.newest_ad_date || adCandidate > bucket.newest_ad_date) {
        bucket.newest_ad_date = adCandidate;
      }
    } else if (n.bs_date_raw || (adCandidate && Number(adCandidate.slice(0, 4)) >= 2050)) {
      bucket.bs_or_non_ad_count++;
    }
  }

  const complete = gaps.length === 0;
  const status: NoticeSnapshotFile['status'] =
    succeededCount === 0 ? 'failed' : complete ? 'ok' : 'partial';

  const bsAdYears = loadBsAdMap();
  const convertedNotices = notices.map((n) => attachBsConversion(n, bsAdYears));

  const output: NoticeSnapshotFile = {
    date: targetDate,
    fetched_at: fetchedAt,
    status,
    complete,
    gaps,
    sources,
    notices: convertedNotices,
  };

  writeFileSync(outPath, JSON.stringify(output, null, 2) + '\n', 'utf8');
  console.log(
    JSON.stringify(
      {
        status,
        complete,
        date: targetDate,
        sources_ok: succeededCount,
        sources_total: ENDPOINTS.length,
        notices_total: notices.length,
        newly_added: newlyAdded,
        by_source: bySourceSummary,
        endpoints: endpointStats,
        path: `data/notices/${targetDate}.json`,
      },
      null,
      2,
    ),
  );
  process.exit(0);
}

const isDirectRun =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  main().catch((err) => {
    const message = err instanceof Error ? err.message : String(err);
    const fetchedAt = new Date().toISOString();
    const targetDate = getNepalDateIso();
    const noticesDir = path.join(process.cwd(), 'data', 'notices');
    try {
      ensureDir(noticesDir);
      const outPath = path.join(noticesDir, `${targetDate}.json`);
      const existing = loadPriorNotices(noticesDir, targetDate);
      writeFileSync(
        outPath,
        JSON.stringify(
          {
            date: targetDate,
            fetched_at: fetchedAt,
            status: 'failed',
            complete: false,
            gaps: [`Unexpected fetch-notices error: ${message}`],
            sources: ENDPOINTS.map((spec) => ({
              url: spec.url,
              http_status: null,
              raw_sha256: null,
              error: message,
              extracted_count: 0,
            })),
            notices: existing,
          },
          null,
          2,
        ) + '\n',
        'utf8',
      );
    } catch (writeErr) {
      console.error('[fetch-notices] failed to write failure snapshot:', writeErr);
    }
    console.error('[fetch-notices] unexpected error:', err);
    process.exit(0);
  });
}
