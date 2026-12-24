import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const SHAREHUB_NAV_URL = 'https://sharehubnepal.com/data/api/v1/mutual-fund/nav';
const FETCH_TIMEOUT_MS = 20_000;

interface NavFundRecord {
  symbol: string;
  name: string | null;
  type: 'OpenEnd' | 'CloseEnd' | 'Unknown';
  cadence: 'daily' | 'weekly' | 'unknown';
  nav_date: string | null;
  nav: number | null;
  previous_nav_date: string | null;
  nav_date_advanced: boolean | null;
  daily_nav: number | null;
  daily_date: string | null;
  weekly_nav: number | null;
  weekly_date: string | null;
  monthly_nav: number | null;
  monthly_date: string | null;
  ltp: number | null;
  published_date: string | null;
  discount_percent: number | null;
  is_matured: boolean | null;
  maturity_date: string | null;
  fund_manager: string | null;
  fund_sponsor: string | null;
}

interface PreviousNavFile {
  funds?: Array<{ symbol?: string; nav_date?: string | null }>;
}

function getNepalDateIso(): string {
  const override = process.env.NEPSE_DATE?.trim();
  if (override) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(override)) {
      throw new Error(`Invalid NEPSE_DATE format: ${override} (expected YYYY-MM-DD)`);
    }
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

function sha256Hex(raw: string): string {
  return createHash('sha256').update(raw, 'utf8').digest('hex');
}

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function toNullableString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function ensureDir(dirPath: string): void {
  if (!existsSync(dirPath)) {
    mkdirSync(dirPath, { recursive: true });
  }
}

function writeNavFailureMeta(params: {
  metaFailurePath: string;
  targetDate: string;
  fetchedAt: string;
  httpStatus: number | null;
  rawSha256: string | null;
  gap: string;
}): void {
  ensureDir(path.dirname(params.metaFailurePath));
  writeFileSync(
    params.metaFailurePath,
    JSON.stringify(
      {
        date: params.targetDate,
        status: 'failed',
        fetched_at: params.fetchedAt,
        source_url: SHAREHUB_NAV_URL,
        http_status: params.httpStatus,
        row_count: 0,
        raw_sha256: params.rawSha256,
        schema_version: 'sharehub-mutual-fund-nav-v1',
        gaps: [params.gap],
        warnings: ['No NAV file written. Never synthesise a daily NAV value.'],
      },
      null,
      2,
    ) + '\n',
    'utf8',
  );
}

function loadPreviousNavDates(navDir: string, targetDate: string): Map<string, string | null> {
  const prevMap = new Map<string, string | null>();
  if (!existsSync(navDir)) return prevMap;

  const priorFiles = readdirSync(navDir)
    .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
    .map((f) => f.replace(/\.json$/, ''))
    .filter((d) => d < targetDate)
    .sort();

  if (priorFiles.length === 0) return prevMap;

  const latestPrev = priorFiles[priorFiles.length - 1];
  try {
    const parsed = JSON.parse(readFileSync(path.join(navDir, `${latestPrev}.json`), 'utf8')) as PreviousNavFile;
    if (Array.isArray(parsed.funds)) {
      for (const f of parsed.funds) {
        if (typeof f.symbol === 'string') {
          prevMap.set(f.symbol.trim().toUpperCase(), typeof f.nav_date === 'string' ? f.nav_date : null);
        }
      }
    }
  } catch {
    // Ignore unreadable prior snapshot; do not fabricate previous dates.
  }
  return prevMap;
}

async function main(): Promise<void> {
  const targetDate = getNepalDateIso();
  const fetchedAt = new Date().toISOString();
  const dataDir = path.join(process.cwd(), 'data');
  const navDir = path.join(dataDir, 'nav');
  const metaDir = path.join(dataDir, 'meta');
  ensureDir(metaDir);

  const metaFailurePath = path.join(metaDir, `nav-${targetDate}.json`);
  const outPath = path.join(navDir, `${targetDate}.json`);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  let httpStatus: number | null = null;
  let rawText: string | null = null;
  let fetchError: string | null = null;

  try {
    const res = await fetch(SHAREHUB_NAV_URL, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'nepse-stonk-collector/1.0 (public-data-archiver)',
        Accept: 'application/json',
      },
    });
    httpStatus = res.status;
    rawText = await res.text();
    if (!res.ok) {
      fetchError = `HTTP ${res.status}`;
    }
  } catch (err) {
    fetchError = err instanceof Error ? err.message : String(err);
  } finally {
    clearTimeout(timer);
  }

  const rawSha256 = rawText ? sha256Hex(rawText) : null;

  if (fetchError || !rawText) {
    writeFileSync(
      metaFailurePath,
      JSON.stringify(
        {
          date: targetDate,
          status: 'failed',
          fetched_at: fetchedAt,
          source_url: SHAREHUB_NAV_URL,
          http_status: httpStatus,
          row_count: 0,
          raw_sha256: rawSha256,
          schema_version: 'sharehub-mutual-fund-nav-v1',
          gaps: [`NAV fetch failed for ${targetDate}: ${fetchError ?? 'empty response'}`],
          warnings: ['No NAV file written. Never synthesise a daily NAV value.'],
        },
        null,
        2,
      ) + '\n',
      'utf8',
    );
    console.log(JSON.stringify({ status: 'failed', date: targetDate, row_count: 0, error: fetchError }));
    process.exit(0);
  }

  let parsedList: unknown[] = [];
  try {
    const json = JSON.parse(rawText) as Record<string, unknown>;
    if (Array.isArray(json.data)) {
      parsedList = json.data;
    } else if (json.data && typeof json.data === 'object' && Array.isArray((json.data as Record<string, unknown>).content)) {
      parsedList = (json.data as Record<string, unknown>).content as unknown[];
    }
  } catch (err) {
    const parseErr = err instanceof Error ? err.message : String(err);
    writeFileSync(
      metaFailurePath,
      JSON.stringify(
        {
          date: targetDate,
          status: 'failed',
          fetched_at: fetchedAt,
          source_url: SHAREHUB_NAV_URL,
          http_status: httpStatus,
          row_count: 0,
          raw_sha256: rawSha256,
          schema_version: 'sharehub-mutual-fund-nav-v1',
          gaps: [`NAV JSON parse error for ${targetDate}: ${parseErr}`],
          warnings: ['No NAV file written. Never synthesise a daily NAV value.'],
        },
        null,
        2,
      ) + '\n',
      'utf8',
    );
    console.log(JSON.stringify({ status: 'failed', date: targetDate, row_count: 0, error: parseErr }));
    process.exit(0);
  }

  const prevDates = loadPreviousNavDates(navDir, targetDate);
  const funds: NavFundRecord[] = [];
  let advancedCount = 0;
  let unchangedCount = 0;
  let unknownPriorCount = 0;

  for (const item of parsedList) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const symbol = toNullableString(r.symbol)?.toUpperCase();
    if (!symbol) continue;

    const rawType = toNullableString(r.type);
    const type: NavFundRecord['type'] =
      rawType === 'OpenEnd' ? 'OpenEnd' : rawType === 'CloseEnd' ? 'CloseEnd' : 'Unknown';
    const cadence: NavFundRecord['cadence'] =
      type === 'OpenEnd' ? 'daily' : type === 'CloseEnd' ? 'weekly' : 'unknown';

    const dailyNav = toNullableNumber(r.dailyNavPrice);
    const dailyDate = toNullableString(r.dailyDate);
    const weeklyNav = toNullableNumber(r.weeklyNavPrice);
    const weeklyDate = toNullableString(r.weeklyDate);
    const monthlyNav = toNullableNumber(r.monthlyNavPrice);
    const monthlyDate = toNullableString(r.monthlyDate);

    // Record nav_date and nav AS PUBLISHED for the fund's natural cadence. Never synthesise daily values.
    const navDate = type === 'OpenEnd' ? dailyDate : type === 'CloseEnd' ? weeklyDate : null;
    const nav = type === 'OpenEnd' ? dailyNav : type === 'CloseEnd' ? weeklyNav : null;

    let previousNavDate: string | null = null;
    let navDateAdvanced: boolean | null = null;
    if (prevDates.has(symbol)) {
      previousNavDate = prevDates.get(symbol) ?? null;
      if (navDate !== null && previousNavDate !== null) {
        navDateAdvanced = navDate > previousNavDate;
        if (navDateAdvanced) advancedCount++;
        else unchangedCount++;
      } else if (navDate !== null && previousNavDate === null) {
        navDateAdvanced = true;
        advancedCount++;
      } else {
        navDateAdvanced = false;
        unchangedCount++;
      }
    } else {
      unknownPriorCount++;
    }

    funds.push({
      symbol,
      name: toNullableString(r.name),
      type,
      cadence,
      nav_date: navDate,
      nav,
      previous_nav_date: previousNavDate,
      nav_date_advanced: navDateAdvanced,
      daily_nav: dailyNav,
      daily_date: dailyDate,
      weekly_nav: weeklyNav,
      weekly_date: weeklyDate,
      monthly_nav: monthlyNav,
      monthly_date: monthlyDate,
      ltp: toNullableNumber(r.ltp),
      published_date: toNullableString(r.publishedDate),
      discount_percent: toNullableNumber(r.discountPercent),
      is_matured: typeof r.isMatured === 'boolean' ? r.isMatured : null,
      maturity_date: toNullableString(r.maturityDate),
      fund_manager: toNullableString(r.fundManager),
      fund_sponsor: toNullableString(r.fundSponsor),
    });
  }

  const warnings: string[] = [
    'nav_date is recorded AS PUBLISHED. Closed-end funds publish weekly; open-end funds publish daily. No daily values are synthesised.',
  ];
  const gaps: string[] = [];
  if (funds.length === 0) {
    const gap = `NAV endpoint returned 0 funds on ${targetDate}.`;
    writeNavFailureMeta({
      metaFailurePath,
      targetDate,
      fetchedAt,
      httpStatus,
      rawSha256,
      gap,
    });
    console.log(JSON.stringify({ status: 'failed', date: targetDate, row_count: 0, error: gap }));
    process.exit(0);
  }
  if (unchangedCount > 0) {
    warnings.push(`${unchangedCount} fund(s) had nav_date unchanged since prior snapshot (not advanced).`);
  }

  ensureDir(navDir);
  writeFileSync(
    outPath,
    JSON.stringify(
      {
        date: targetDate,
        fetched_at: fetchedAt,
        source_url: SHAREHUB_NAV_URL,
        http_status: httpStatus,
        raw_sha256: rawSha256,
        schema_version: 'sharehub-mutual-fund-nav-v1',
        row_count: funds.length,
        nav_date_advanced_count: advancedCount,
        nav_date_unchanged_count: unchangedCount,
        nav_date_no_prior_count: unknownPriorCount,
        gaps,
        warnings,
        funds,
      },
      null,
      2,
    ) + '\n',
    'utf8',
  );

  console.log(
    JSON.stringify({
      status: 'ok',
      date: targetDate,
      row_count: funds.length,
      advanced: advancedCount,
      unchanged: unchangedCount,
      no_prior: unknownPriorCount,
      path: `data/nav/${targetDate}.json`,
    }),
  );
}

main().catch((err) => {
  const message = err instanceof Error ? err.message : String(err);
  const fetchedAt = new Date().toISOString();
  const fallbackDate = process.env.NEPSE_DATE?.trim() && /^\d{4}-\d{2}-\d{2}$/.test(process.env.NEPSE_DATE.trim())
    ? process.env.NEPSE_DATE.trim()
    : fetchedAt.slice(0, 10);
  const metaFailurePath = path.join(process.cwd(), 'data', 'meta', `nav-${fallbackDate}.json`);
  try {
    writeNavFailureMeta({
      metaFailurePath,
      targetDate: fallbackDate,
      fetchedAt,
      httpStatus: null,
      rawSha256: null,
      gap: `Unexpected NAV collector error on ${fallbackDate}: ${message}`,
    });
  } catch (writeErr) {
    console.error('[fetch-nav] failed to write failure meta:', writeErr);
  }
  console.error('[fetch-nav] unexpected error:', err);
  process.exit(0);
});
