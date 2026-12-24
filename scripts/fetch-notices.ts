import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FETCH_TIMEOUT_MS = 20_000;

type NoticeCategory = 'kyc' | 'circular' | 'directive' | 'holiday' | 'other';
type NoticeSourceName = 'sebon' | 'cdsc' | 'nepalstock';

interface SourceFetchResult {
  url: string;
  http_status: number | null;
  raw_sha256: string | null;
  error?: string | null;
  extracted_count?: number;
}

interface NoticeRecord {
  title: string;
  published_date: string | null;
  ad_date: string | null;
  bs_date_raw: string | null;
  url: string;
  source: NoticeSourceName;
  body_sha256: string;
  category: NoticeCategory;
  effective_date: string | null;
  raw_title_verbatim: string;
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
}

const ENDPOINTS: NoticeEndpointSpec[] = [
  {
    source: 'sebon',
    url: 'https://sebon.gov.np/notices',
    defaultCategory: 'other',
    kind: 'sebon-notices',
  },
  {
    source: 'sebon',
    url: 'https://sebon.gov.np/circulars',
    defaultCategory: 'circular',
    kind: 'sebon-circulars',
  },
  {
    source: 'cdsc',
    url: 'https://cdsc.com.np/Home/news',
    defaultCategory: 'other',
    kind: 'cdsc-news',
  },
  {
    source: 'cdsc',
    url: 'https://cdsc.com.np/circulars',
    defaultCategory: 'circular',
    kind: 'cdsc-circulars',
  },
  {
    source: 'nepalstock',
    url: 'https://www.nepalstock.com/',
    defaultCategory: 'other',
    kind: 'nepse-home',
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

function noticeKey(n: Pick<NoticeRecord, 'source' | 'url' | 'raw_title_verbatim'>): string {
  return `${n.source}|${n.url}|${n.raw_title_verbatim}`;
}

function loadPriorNotices(noticesDir: string, targetDate: string): NoticeRecord[] {
  if (!existsSync(noticesDir)) return [];
  const priorFiles = readdirSync(noticesDir)
    .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
    .map((f) => f.replace(/\.json$/, ''))
    .filter((d) => d <= targetDate)
    .sort();

  const merged: NoticeRecord[] = [];
  const seen = new Set<string>();
  for (const dateStr of priorFiles) {
    try {
      const parsed = JSON.parse(readFileSync(path.join(noticesDir, `${dateStr}.json`), 'utf8')) as Partial<NoticeSnapshotFile>;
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
  return merged;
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
  const notices = loadPriorNotices(noticesDir, targetDate);
  const seenKeys = new Set<string>(notices.map(noticeKey));

  const sources: SourceFetchResult[] = [];
  const gaps: string[] = [];
  let succeededCount = 0;
  let newlyAdded = 0;

  for (const spec of ENDPOINTS) {
    const res = await fetchHtml(spec.url);
    const rawSha256 = res.bytes && res.bytes.length > 0 ? sha256HexBytes(res.bytes) : null;

    if (!res.ok || !res.bytes || res.bytes.length === 0) {
      const error = res.error ?? 'empty response';
      sources.push({
        url: spec.url,
        http_status: res.status,
        raw_sha256: rawSha256,
        error,
        extracted_count: 0,
      });
      gaps.push(`${spec.url}: ${error}`);
      continue;
    }

    const html = res.bytes.toString('utf8');
    if (spec.kind === 'nepse-home') {
      // nepalstock.com serves a client-rendered Angular shell without server-rendered notices.
      const error = 'Client-rendered SPA shell returned; server-rendered notice listings unavailable without headless browser/WASM session.';
      sources.push({
        url: spec.url,
        http_status: res.status,
        raw_sha256: rawSha256,
        error,
        extracted_count: 0,
      });
      gaps.push(`${spec.url}: ${error}`);
      continue;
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
        url: spec.url,
        http_status: res.status,
        raw_sha256: rawSha256,
        error,
        extracted_count: 0,
      });
      gaps.push(`${spec.url}: ${error}`);
      continue;
    }

    if (extracted.length === 0) {
      const error = 'No notice rows matched expected HTML structure.';
      sources.push({
        url: spec.url,
        http_status: res.status,
        raw_sha256: rawSha256,
        error,
        extracted_count: 0,
      });
      gaps.push(`${spec.url}: ${error}`);
      continue;
    }

    succeededCount++;
    for (const record of extracted) {
      const key = noticeKey(record);
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      notices.push(record);
      newlyAdded++;
    }

    sources.push({
      url: spec.url,
      http_status: res.status,
      raw_sha256: rawSha256,
      error: null,
      extracted_count: extracted.length,
    });
  }

  const complete = gaps.length === 0;
  const status: NoticeSnapshotFile['status'] =
    succeededCount === 0 ? 'failed' : complete ? 'ok' : 'partial';

  const output: NoticeSnapshotFile = {
    date: targetDate,
    fetched_at: fetchedAt,
    status,
    complete,
    gaps,
    sources,
    notices,
  };

  writeFileSync(outPath, JSON.stringify(output, null, 2) + '\n', 'utf8');
  console.log(
    JSON.stringify({
      status,
      complete,
      date: targetDate,
      sources_ok: succeededCount,
      sources_total: ENDPOINTS.length,
      notices_total: notices.length,
      newly_added: newlyAdded,
      path: `data/notices/${targetDate}.json`,
    }),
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
