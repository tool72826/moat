import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const SHAREHUB_LIVE_URL = 'https://sharehubnepal.com/live/api/v1/nepselive/live-nepse';
const VIKING_CSV_BASE = 'https://raw.githubusercontent.com/viking303/nepse-data/main/daily_price_data';

const KNOWN_RANSOMWARE_GAP_DATE = '2026-09-21';
const PRICE_SCHEMA_CHANGE_DATE = '2026-07-23';
const VWAP_CLOSE_START = '2025-03-20';
const VWAP_CLOSE_END = '2025-09-23';
const EXPECTED_SCRIPS_MIN = 300;
const EXPECTED_SCRIPS_MAX = 500;
const FETCH_TIMEOUT_MS = 20_000;

interface PriceRow {
  symbol: string;
  security_id: string | null;
  name: string | null;
  date: string;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
  ltp: number | null;
  prev_close: number | null;
  vwap: number | null;
  qty: number | null;
  turnover: number | null;
  transactions: number | null;
  pct_change: number | null;
  diff: number | null;
  range: number | null;
  diff_pct: number | null;
  range_pct: number | null;
  vwap_pct: number | null;
  conf: number | null;
  ma_120: number | null;
  ma_180: number | null;
  week_52_high: number | null;
  week_52_low: number | null;
  last_updated_at: string | null;
}

interface MetaFile {
  date: string;
  status: 'ok' | 'failed';
  fetched_at: string;
  source_url: string;
  http_status: number | null;
  row_count: number;
  raw_sha256: string | null;
  schema_version: string;
  price_basis: 'UNADJUSTED';
  gaps: string[];
  warnings: string[];
  fallback_used?: boolean;
  attempts?: Array<{
    source_url: string;
    http_status: number | null;
    error: string | null;
    row_count: number;
    raw_sha256: string | null;
  }>;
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

function parseNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const cleaned = String(value).replace(/,/g, '').replace(/%/g, '').trim();
  if (cleaned === '' || cleaned === '-' || cleaned.toLowerCase() === 'null' || cleaned.toLowerCase() === 'n/a') {
    return null;
  }
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function normalizeHeader(h: string): string {
  return h.toLowerCase().replace(/%/g, 'pct').replace(/[^a-z0-9]+/g, '');
}

function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

function isInVwapCloseRegime(dateIso: string): boolean {
  return dateIso >= VWAP_CLOSE_START && dateIso <= VWAP_CLOSE_END;
}

function buildBaseWarnings(targetDate: string, schemaVersion: string): string[] {
  const warnings: string[] = [
    'Prices are UNADJUSTED. ShareHub isAdjust is NON-FUNCTIONAL; do not label this series "adjusted".',
    'viking303/nepse-data and ShareHub share merolagani upstream — NOT independent corroboration.',
  ];
  if (isInVwapCloseRegime(targetDate)) {
    warnings.push(
      `Date ${targetDate} is inside the VWAP-close regime (${VWAP_CLOSE_START}..${VWAP_CLOSE_END}): no Close column exists; Close is left null and not backfilled.`,
    );
  }
  if (schemaVersion === 'viking303-csv-pre-2026-07-23') {
    warnings.push(
      `Pre-${PRICE_SCHEMA_CHANGE_DATE} CSV schema detected: Conf, Close, VWAP, Prev Close, Trans, Diff, Range, 120/180-day MA, and 52wk H/L are absent and left null.`,
    );
  }
  return warnings;
}

async function fetchWithTimeout(url: string): Promise<{ ok: boolean; status: number | null; text: string | null; error: string | null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'nepse-stonk-collector/1.0 (public-data-archiver)',
        Accept: 'application/json, text/csv, text/plain, */*',
      },
    });
    const text = await res.text();
    if (!res.ok) {
      return { ok: false, status: res.status, text, error: `HTTP ${res.status}` };
    }
    return { ok: true, status: res.status, text, error: null };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, status: null, text: null, error: msg };
  } finally {
    clearTimeout(timer);
  }
}

function parseShareHubRows(rawText: string, targetDate: string): { rows: PriceRow[]; sessionDates: string[]; warnings: string[] } {
  const parsed: unknown = JSON.parse(rawText);
  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as Record<string, unknown>).data)
      ? ((parsed as Record<string, unknown>).data as unknown[])
      : [];

  const rows: PriceRow[] = [];
  const dateSet = new Set<string>();
  const warnings: string[] = [];

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const symbol = typeof r.symbol === 'string' ? r.symbol.trim().toUpperCase() : '';
    if (!symbol) continue;

    const updatedRaw = typeof r.lastUpdatedDateTime === 'string' ? r.lastUpdatedDateTime.trim() : null;
    const rowDateMatch = updatedRaw?.match(/^(\d{4}-\d{2}-\d{2})/);
    const rowDate = rowDateMatch ? rowDateMatch[1] : targetDate;
    dateSet.add(rowDate);

    // ShareHub live v1 provides LTP and previousClose — do NOT fabricate a Close column.
    // Close is left null rather than silently aliasing LTP.
    rows.push({
      symbol,
      security_id: r.securityId !== undefined && r.securityId !== null ? String(r.securityId) : null,
      name: typeof r.securityName === 'string' ? r.securityName.trim() : null,
      date: rowDate,
      open: parseNullableNumber(r.openPrice),
      high: parseNullableNumber(r.highPrice),
      low: parseNullableNumber(r.lowPrice),
      close: null,
      ltp: parseNullableNumber(r.lastTradedPrice),
      prev_close: parseNullableNumber(r.previousClose),
      vwap: null,
      qty: parseNullableNumber(r.totalTradeQuantity),
      turnover: parseNullableNumber(r.totalTradeValue),
      transactions: null,
      pct_change: parseNullableNumber(r.percentageChange),
      diff: null,
      range: null,
      diff_pct: null,
      range_pct: null,
      vwap_pct: null,
      conf: null,
      ma_120: null,
      ma_180: null,
      week_52_high: null,
      week_52_low: null,
      last_updated_at: updatedRaw,
    });
  }

  const sessionDates = [...dateSet].sort();
  if (sessionDates.length > 0 && !sessionDates.includes(targetDate)) {
    warnings.push(
      `ShareHub lastUpdatedDateTime date(s) [${sessionDates.join(', ')}] do not match target date ${targetDate}; market may be closed or feed stale.`,
    );
  }
  warnings.push('ShareHub live v1 does not return an official Close field; close is kept null (not aliased to LTP).');

  return { rows, sessionDates, warnings };
}

function parseVikingCsvRows(rawText: string, targetDate: string): { rows: PriceRow[]; schemaVersion: string; warnings: string[] } {
  const lines = rawText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 2) {
    throw new Error('viking303 CSV contains fewer than 2 lines');
  }

  const rawHeaders = parseCsvLine(lines[0]);
  const indexByHeader = new Map<string, number>();
  rawHeaders.forEach((h, idx) => indexByHeader.set(normalizeHeader(h), idx));

  const getField = (cols: string[], candidates: string[]): string | undefined => {
    for (const c of candidates) {
      const idx = indexByHeader.get(normalizeHeader(c));
      if (idx !== undefined && idx < cols.length) return cols[idx];
    }
    return undefined;
  };

  const hasCloseCol = indexByHeader.has('close');
  const hasPostSchemaCols =
    hasCloseCol ||
    indexByHeader.has('vwap') ||
    indexByHeader.has('conf') ||
    indexByHeader.has('120days') ||
    indexByHeader.has('52weekshigh');

  const schemaVersion = hasPostSchemaCols
    ? `viking303-csv-post-${PRICE_SCHEMA_CHANGE_DATE}`
    : `viking303-csv-pre-${PRICE_SCHEMA_CHANGE_DATE}`;

  const warnings: string[] = [];
  if (!hasCloseCol) {
    warnings.push('No Close column present in CSV; close is left null and not backfilled.');
  }
  if (targetDate >= PRICE_SCHEMA_CHANGE_DATE && !hasPostSchemaCols) {
    warnings.push(`Expected post-${PRICE_SCHEMA_CHANGE_DATE} CSV schema on ${targetDate}, but extended columns were missing.`);
  }

  const inVwapRegime = isInVwapCloseRegime(targetDate);
  const rows: PriceRow[] = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    const symbol = (getField(cols, ['Symbol']) ?? '').trim().toUpperCase();
    if (!symbol) continue;
    const rowDate = (getField(cols, ['Date']) ?? targetDate).trim() || targetDate;

    rows.push({
      symbol,
      security_id: null,
      name: null,
      date: rowDate,
      open: parseNullableNumber(getField(cols, ['Open'])),
      high: parseNullableNumber(getField(cols, ['High'])),
      low: parseNullableNumber(getField(cols, ['Low'])),
      close: inVwapRegime || !hasCloseCol ? null : parseNullableNumber(getField(cols, ['Close'])),
      ltp: parseNullableNumber(getField(cols, ['LTP'])),
      prev_close: parseNullableNumber(getField(cols, ['Prev. Close', 'Prev Close'])),
      vwap: parseNullableNumber(getField(cols, ['VWAP'])),
      qty: parseNullableNumber(getField(cols, ['Qty.', 'Qty'])),
      turnover: parseNullableNumber(getField(cols, ['Turnover'])),
      transactions: parseNullableNumber(getField(cols, ['Trans.', 'Trans'])),
      pct_change: parseNullableNumber(getField(cols, ['% Change', '%Change'])),
      diff: parseNullableNumber(getField(cols, ['Diff'])),
      range: parseNullableNumber(getField(cols, ['Range'])),
      diff_pct: parseNullableNumber(getField(cols, ['Diff %', 'Diff%'])),
      range_pct: parseNullableNumber(getField(cols, ['Range %', 'Range%'])),
      vwap_pct: parseNullableNumber(getField(cols, ['VWAP %', 'VWAP%'])),
      conf: parseNullableNumber(getField(cols, ['Conf.', 'Conf'])),
      ma_120: parseNullableNumber(getField(cols, ['120 Days', '120DayMA'])),
      ma_180: parseNullableNumber(getField(cols, ['180 Days', '180DayMA'])),
      week_52_high: parseNullableNumber(getField(cols, ['52 Weeks High', '52WkH'])),
      week_52_low: parseNullableNumber(getField(cols, ['52 Weeks Low', '52WkL'])),
      last_updated_at: null,
    });
  }

  return { rows, schemaVersion, warnings };
}

function ensureDir(dirPath: string): void {
  if (!existsSync(dirPath)) {
    mkdirSync(dirPath, { recursive: true });
  }
}

async function main(): Promise<void> {
  const targetDate = getNepalDateIso();
  const fetchedAt = new Date().toISOString();
  const dataDir = path.join(process.cwd(), 'data');
  const pricesDir = path.join(dataDir, 'prices');
  const metaDir = path.join(dataDir, 'meta');
  ensureDir(metaDir);

  const metaPath = path.join(metaDir, `${targetDate}.json`);
  const pricesPath = path.join(pricesDir, `${targetDate}.json`);

  const gaps: string[] = [];
  if (targetDate === KNOWN_RANSOMWARE_GAP_DATE) {
    gaps.push(`${KNOWN_RANSOMWARE_GAP_DATE}: known gap (exchange ransomware).`);
  }

  const attempts: NonNullable<MetaFile['attempts']> = [];

  // 1) Primary: ShareHub live API v1 (no auth)
  const sharehubRes = await fetchWithTimeout(SHAREHUB_LIVE_URL);
  const sharehubHash = sharehubRes.text ? sha256Hex(sharehubRes.text) : null;
  if (sharehubRes.ok && sharehubRes.text) {
    try {
      const { rows, warnings: parseWarnings } = parseShareHubRows(sharehubRes.text, targetDate);
      if (rows.length > 0) {
        const schemaVersion = 'sharehub-live-v1-unadjusted';
        const warnings = [...buildBaseWarnings(targetDate, schemaVersion), ...parseWarnings];
        if (rows.length < EXPECTED_SCRIPS_MIN || rows.length > EXPECTED_SCRIPS_MAX) {
          warnings.push(`Row count ${rows.length} outside typical ~400 range (${EXPECTED_SCRIPS_MIN}-${EXPECTED_SCRIPS_MAX}).`);
        }

        const pricePayload = {
          date: targetDate,
          fetched_at: fetchedAt,
          source_url: SHAREHUB_LIVE_URL,
          raw_sha256: sharehubHash,
          schema_version: schemaVersion,
          price_basis: 'UNADJUSTED' as const,
          row_count: rows.length,
          warnings,
          rows,
        };

        ensureDir(pricesDir);
        writeFileSync(pricesPath, JSON.stringify(pricePayload, null, 2) + '\n', 'utf8');

        attempts.push({
          source_url: SHAREHUB_LIVE_URL,
          http_status: sharehubRes.status,
          error: null,
          row_count: rows.length,
          raw_sha256: sharehubHash,
        });

        const meta: MetaFile = {
          date: targetDate,
          status: 'ok',
          fetched_at: fetchedAt,
          source_url: SHAREHUB_LIVE_URL,
          http_status: sharehubRes.status,
          row_count: rows.length,
          raw_sha256: sharehubHash,
          schema_version: schemaVersion,
          price_basis: 'UNADJUSTED',
          gaps,
          warnings,
          fallback_used: false,
          attempts,
        };
        writeFileSync(metaPath, JSON.stringify(meta, null, 2) + '\n', 'utf8');
        console.log(JSON.stringify({ status: 'ok', date: targetDate, source: 'sharehub', row_count: rows.length, meta_path: `data/meta/${targetDate}.json` }));
        return;
      }
      attempts.push({
        source_url: SHAREHUB_LIVE_URL,
        http_status: sharehubRes.status,
        error: 'Empty row list returned',
        row_count: 0,
        raw_sha256: sharehubHash,
      });
    } catch (err) {
      attempts.push({
        source_url: SHAREHUB_LIVE_URL,
        http_status: sharehubRes.status,
        error: `Parse error: ${err instanceof Error ? err.message : String(err)}`,
        row_count: 0,
        raw_sha256: sharehubHash,
      });
    }
  } else {
    attempts.push({
      source_url: SHAREHUB_LIVE_URL,
      http_status: sharehubRes.status,
      error: sharehubRes.error ?? 'Unknown fetch error',
      row_count: 0,
      raw_sha256: sharehubHash,
    });
  }

  // 2) Fallback: viking303/nepse-data GitHub daily CSV (exact date only; never substitute another day)
  const vikingUrl = `${VIKING_CSV_BASE}/data_${targetDate}_todays_price.csv`;
  const vikingRes = await fetchWithTimeout(vikingUrl);
  const vikingHash = vikingRes.text ? sha256Hex(vikingRes.text) : null;
  if (vikingRes.ok && vikingRes.text) {
    try {
      const { rows, schemaVersion, warnings: parseWarnings } = parseVikingCsvRows(vikingRes.text, targetDate);
      if (rows.length > 0) {
        const warnings = [
          ...buildBaseWarnings(targetDate, schemaVersion),
          'Primary ShareHub live API failed; used viking303/nepse-data fallback (same merolagani upstream).',
          ...parseWarnings,
        ];
        if (rows.length < EXPECTED_SCRIPS_MIN || rows.length > EXPECTED_SCRIPS_MAX) {
          warnings.push(`Row count ${rows.length} outside typical ~400 range (${EXPECTED_SCRIPS_MIN}-${EXPECTED_SCRIPS_MAX}).`);
        }

        const pricePayload = {
          date: targetDate,
          fetched_at: fetchedAt,
          source_url: vikingUrl,
          raw_sha256: vikingHash,
          schema_version: schemaVersion,
          price_basis: 'UNADJUSTED' as const,
          row_count: rows.length,
          warnings,
          rows,
        };

        ensureDir(pricesDir);
        writeFileSync(pricesPath, JSON.stringify(pricePayload, null, 2) + '\n', 'utf8');

        attempts.push({
          source_url: vikingUrl,
          http_status: vikingRes.status,
          error: null,
          row_count: rows.length,
          raw_sha256: vikingHash,
        });

        const meta: MetaFile = {
          date: targetDate,
          status: 'ok',
          fetched_at: fetchedAt,
          source_url: vikingUrl,
          http_status: vikingRes.status,
          row_count: rows.length,
          raw_sha256: vikingHash,
          schema_version: schemaVersion,
          price_basis: 'UNADJUSTED',
          gaps,
          warnings,
          fallback_used: true,
          attempts,
        };
        writeFileSync(metaPath, JSON.stringify(meta, null, 2) + '\n', 'utf8');
        console.log(JSON.stringify({ status: 'ok', date: targetDate, source: 'viking303', row_count: rows.length, meta_path: `data/meta/${targetDate}.json` }));
        return;
      }
      attempts.push({
        source_url: vikingUrl,
        http_status: vikingRes.status,
        error: 'Empty CSV row list returned',
        row_count: 0,
        raw_sha256: vikingHash,
      });
    } catch (err) {
      attempts.push({
        source_url: vikingUrl,
        http_status: vikingRes.status,
        error: `CSV parse error: ${err instanceof Error ? err.message : String(err)}`,
        row_count: 0,
        raw_sha256: vikingHash,
      });
    }
  } else {
    attempts.push({
      source_url: vikingUrl,
      http_status: vikingRes.status,
      error: vikingRes.error ?? 'Unknown fetch error',
      row_count: 0,
      raw_sha256: vikingHash,
    });
  }

  // Both primary and fallback failed: write meta only, never write a partial/interpolated price file, exit 0.
  gaps.push(`No price data collected for ${targetDate}: primary and fallback sources both failed or returned empty.`);
  const failedMeta: MetaFile = {
    date: targetDate,
    status: 'failed',
    fetched_at: fetchedAt,
    source_url: SHAREHUB_LIVE_URL,
    http_status: sharehubRes.status ?? vikingRes.status,
    row_count: 0,
    raw_sha256: sharehubHash ?? vikingHash,
    schema_version: 'none',
    price_basis: 'UNADJUSTED',
    gaps,
    warnings: [
      'No price file written. Partial or interpolated files are prohibited.',
      'Prices are UNADJUSTED. ShareHub isAdjust is NON-FUNCTIONAL; do not label a series "adjusted".',
    ],
    fallback_used: false,
    attempts,
  };
  writeFileSync(metaPath, JSON.stringify(failedMeta, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify({ status: 'failed', date: targetDate, row_count: 0, meta_path: `data/meta/${targetDate}.json` }));
  process.exit(0);
}

main().catch((err) => {
  console.error('[fetch-prices] unexpected error:', err);
  process.exit(0);
});
