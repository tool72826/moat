import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const VIKING_CSV_BASE = 'https://raw.githubusercontent.com/viking303/nepse-data/main/daily_price_data';
const PRICE_SCHEMA_CHANGE_DATE = '2026-07-23';
const VWAP_CLOSE_START = '2025-03-20';
const VWAP_CLOSE_END = '2025-09-22'; // A86: reverted to LTP on 2025-09-23 (last VWAP trading day 2025-09-18; inclusive <= VWAP_CLOSE_END)
const KNOWN_RANSOMWARE_GAP_DATE = '2026-09-21';
const EXPECTED_SCRIPS_MIN = 300;
const EXPECTED_SCRIPS_MAX = 500;
const FETCH_TIMEOUT_MS = 20_000;
const POLITE_DELAY_MS = 500;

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

function sha256HexBytes(raw: Buffer): string {
  return createHash('sha256').update(raw).digest('hex');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function ensureDir(dirPath: string): void {
  if (!existsSync(dirPath)) {
    mkdirSync(dirPath, { recursive: true });
  }
}

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function enumerateDates(startDate: string, endDate: string): string[] {
  const dates: string[] = [];
  const cur = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  while (cur <= end) {
    dates.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return dates;
}

function parseDateArgs(): { startDate: string; endDate: string } {
  const args = process.argv.slice(2);
  let startDate = process.env.START_DATE?.trim() ?? '';
  let endDate = process.env.END_DATE?.trim() ?? '';

  const positional: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if ((a === '--start' || a === '--start-date') && args[i + 1]) {
      startDate = args[++i].trim();
    } else if (a.startsWith('--start=')) {
      startDate = a.slice('--start='.length).trim();
    } else if (a.startsWith('--start-date=')) {
      startDate = a.slice('--start-date='.length).trim();
    } else if ((a === '--end' || a === '--end-date') && args[i + 1]) {
      endDate = args[++i].trim();
    } else if (a.startsWith('--end=')) {
      endDate = a.slice('--end='.length).trim();
    } else if (a.startsWith('--end-date=')) {
      endDate = a.slice('--end-date='.length).trim();
    } else {
      positional.push(a.trim());
    }
  }

  if (!startDate && positional[0]) startDate = positional[0];
  if (!endDate && positional[1]) endDate = positional[1];
  if (startDate && !endDate) endDate = startDate;

  if (!isValidIsoDate(startDate) || !isValidIsoDate(endDate)) {
    throw new Error(
      `Invalid date range: start="${startDate}" end="${endDate}". Usage: tsx scripts/backfill.ts <YYYY-MM-DD> <YYYY-MM-DD>`,
    );
  }
  if (startDate > endDate) {
    throw new Error(`start_date (${startDate}) must be <= end_date (${endDate})`);
  }

  return { startDate, endDate };
}

function parseNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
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

function parseVikingCsv(
  rawBytes: Buffer,
  targetDate: string,
): { rows: PriceRow[]; schemaVersion: string; columnCount: number; warnings: string[] } {
  const rawText = rawBytes.toString('utf8');
  const lines = rawText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 2) {
    throw new Error('CSV contains fewer than 2 non-empty lines');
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
  const hasExtendedCols =
    hasCloseCol ||
    indexByHeader.has('vwap') ||
    indexByHeader.has('conf') ||
    indexByHeader.has('prevclose') ||
    indexByHeader.has('trans') ||
    indexByHeader.has('120days') ||
    indexByHeader.has('180days') ||
    indexByHeader.has('52weekshigh');

  const schemaVersion = hasExtendedCols
    ? `viking303-csv-post-${PRICE_SCHEMA_CHANGE_DATE}`
    : `viking303-csv-pre-${PRICE_SCHEMA_CHANGE_DATE}`;

  const warnings: string[] = [
    'Prices are UNADJUSTED. ShareHub isAdjust is NON-FUNCTIONAL; do not label this series "adjusted".',
    'viking303/nepse-data and ShareHub share merolagani upstream — NOT independent corroboration.',
  ];

  const inVwapRegime = isInVwapCloseRegime(targetDate);
  if (inVwapRegime) {
    warnings.push(
      `Date ${targetDate} is inside the VWAP-close regime (${VWAP_CLOSE_START}..${VWAP_CLOSE_END}): Close is left null and not backfilled.`,
    );
  }
  if (!hasCloseCol) {
    warnings.push('No Close column present in CSV header; close is left null (never aliased to LTP).');
  }
  if (!hasExtendedCols) {
    warnings.push(
      `Pre-${PRICE_SCHEMA_CHANGE_DATE} CSV schema (${rawHeaders.length} columns): Conf, Close, VWAP, Prev Close, Trans, Diff, Range, 120/180-day MA, and 52wk H/L are absent and set to null.`,
    );
  }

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
      ma_120: parseNullableNumber(getField(cols, ['120 Days', 'MA120', '120DayMA'])),
      ma_180: parseNullableNumber(getField(cols, ['180 Days', 'MA180', '180DayMA'])),
      week_52_high: parseNullableNumber(getField(cols, ['52 Weeks High', '52wkH', '52WkH'])),
      week_52_low: parseNullableNumber(getField(cols, ['52 Weeks Low', '52wkL', '52WkL'])),
      last_updated_at: null,
    });
  }

  if (rows.length < EXPECTED_SCRIPS_MIN || rows.length > EXPECTED_SCRIPS_MAX) {
    warnings.push(`Row count ${rows.length} outside typical ~400 range (${EXPECTED_SCRIPS_MIN}-${EXPECTED_SCRIPS_MAX}).`);
  }

  return { rows, schemaVersion, columnCount: rawHeaders.length, warnings };
}

async function fetchCsvBytes(
  url: string,
): Promise<{ status: number | null; bytes: Buffer | null; error: string | null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'moat-backfill/1.0 (public-data-archiver)',
        Accept: 'text/csv, text/plain, */*',
      },
    });
    if (res.status === 404) {
      return { status: 404, bytes: null, error: 'HTTP 404' };
    }
    const arrayBuf = await res.arrayBuffer();
    const bytes = Buffer.from(arrayBuf);
    if (!res.ok) {
      return { status: res.status, bytes, error: `HTTP ${res.status}` };
    }
    return { status: res.status, bytes, error: null };
  } catch (err) {
    return { status: null, bytes: null, error: err instanceof Error ? err.message : String(err) };
  } finally {
    clearTimeout(timer);
  }
}

async function main(): Promise<void> {
  const { startDate, endDate } = parseDateArgs();
  const dates = enumerateDates(startDate, endDate);

  const dataDir = path.join(process.cwd(), 'data');
  const pricesDir = path.join(dataDir, 'prices');
  const metaDir = path.join(dataDir, 'meta');
  ensureDir(pricesDir);
  ensureDir(metaDir);

  let fetchedOk = 0;
  let skippedExisting = 0;
  let missing404 = 0;
  let failedOther = 0;
  let requestsMade = 0;

  for (let i = 0; i < dates.length; i++) {
    const targetDate = dates[i];
    const pricesPath = path.join(pricesDir, `${targetDate}.json`);
    const metaPath = path.join(metaDir, `${targetDate}.json`);

    // 1. Skip if data/prices/<date>.json already exists. Never overwrite.
    if (existsSync(pricesPath)) {
      skippedExisting++;
      continue;
    }

    // 6. Polite 500ms delay between actual HTTP requests.
    if (requestsMade > 0) {
      await sleep(POLITE_DELAY_MS);
    }
    requestsMade++;

    const sourceUrl = `${VIKING_CSV_BASE}/data_${targetDate}_todays_price.csv`;
    const fetchedAt = new Date().toISOString();
    const gaps: string[] = [];
    if (targetDate === KNOWN_RANSOMWARE_GAP_DATE) {
      gaps.push(`${KNOWN_RANSOMWARE_GAP_DATE}: known gap (exchange ransomware).`);
    }

    const res = await fetchCsvBytes(sourceUrl);

    if (res.status === 404) {
      gaps.push(`No CSV published at viking303/nepse-data for ${targetDate} (HTTP 404).`);
      writeFileSync(
        metaPath,
        JSON.stringify(
          {
            date: targetDate,
            status: 'missing',
            fetched_at: fetchedAt,
            source_url: sourceUrl,
            http_status: 404,
            row_count: 0,
            raw_sha256: null,
            schema_version: 'none',
            price_basis: 'UNADJUSTED',
            gaps,
            warnings: ['A gap is data. No price file written and no values interpolated or forward-filled.'],
          },
          null,
          2,
        ) + '\n',
        'utf8',
      );
      missing404++;
    } else if (res.error || !res.bytes || res.bytes.length === 0) {
      const rawHash = res.bytes && res.bytes.length > 0 ? sha256HexBytes(res.bytes) : null;
      gaps.push(`Backfill fetch failed for ${targetDate}: ${res.error ?? 'empty CSV body'}.`);
      writeFileSync(
        metaPath,
        JSON.stringify(
          {
            date: targetDate,
            status: 'failed',
            fetched_at: fetchedAt,
            source_url: sourceUrl,
            http_status: res.status,
            row_count: 0,
            raw_sha256: rawHash,
            schema_version: 'none',
            price_basis: 'UNADJUSTED',
            gaps,
            warnings: ['No price file written. Partial or interpolated files are prohibited.'],
          },
          null,
          2,
        ) + '\n',
        'utf8',
      );
      failedOther++;
    } else {
      const rawSha256 = sha256HexBytes(res.bytes);
      try {
        const { rows, schemaVersion, columnCount, warnings } = parseVikingCsv(res.bytes, targetDate);
        if (rows.length === 0) {
          gaps.push(`CSV parsed 0 rows for ${targetDate}.`);
          writeFileSync(
            metaPath,
            JSON.stringify(
              {
                date: targetDate,
                status: 'failed',
                fetched_at: fetchedAt,
                source_url: sourceUrl,
                http_status: res.status,
                row_count: 0,
                raw_sha256: rawSha256,
                schema_version: schemaVersion,
                column_count: columnCount,
                price_basis: 'UNADJUSTED',
                gaps,
                warnings: ['No price file written. Partial or empty files are prohibited.'],
              },
              null,
              2,
            ) + '\n',
            'utf8',
          );
          failedOther++;
        } else {
          writeFileSync(
            pricesPath,
            JSON.stringify(
              {
                date: targetDate,
                fetched_at: fetchedAt,
                source_url: sourceUrl,
                raw_sha256: rawSha256,
                schema_version: schemaVersion,
                price_basis: 'UNADJUSTED',
                row_count: rows.length,
                warnings,
                rows,
              },
              null,
              2,
            ) + '\n',
            'utf8',
          );
          writeFileSync(
            metaPath,
            JSON.stringify(
              {
                date: targetDate,
                status: 'ok',
                fetched_at: fetchedAt,
                source_url: sourceUrl,
                http_status: res.status,
                row_count: rows.length,
                raw_sha256: rawSha256,
                schema_version: schemaVersion,
                column_count: columnCount,
                price_basis: 'UNADJUSTED',
                gaps,
                warnings,
              },
              null,
              2,
            ) + '\n',
            'utf8',
          );
          fetchedOk++;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        gaps.push(`CSV parse error for ${targetDate}: ${msg}`);
        writeFileSync(
          metaPath,
          JSON.stringify(
            {
              date: targetDate,
              status: 'failed',
              fetched_at: fetchedAt,
              source_url: sourceUrl,
              http_status: res.status,
              row_count: 0,
              raw_sha256: rawSha256,
              schema_version: 'none',
              price_basis: 'UNADJUSTED',
              gaps,
              warnings: ['No price file written. Partial or interpolated files are prohibited.'],
            },
            null,
            2,
          ) + '\n',
          'utf8',
        );
        failedOther++;
      }
    }

    if (dates.length > 5 && ((i + 1) % 50 === 0 || i + 1 === dates.length)) {
      console.log(
        JSON.stringify({
          progress: `${i + 1}/${dates.length}`,
          last_date: targetDate,
          ok: fetchedOk,
          skipped: skippedExisting,
          missing_404: missing404,
          failed: failedOther,
        }),
      );
    }
  }

  console.log(
    JSON.stringify({
      status: 'done',
      start_date: startDate,
      end_date: endDate,
      total_dates: dates.length,
      ok: fetchedOk,
      skipped_existing: skippedExisting,
      missing_404: missing404,
      failed: failedOther,
    }),
  );
  process.exit(0);
}

main().catch((err) => {
  console.error('[backfill] error:', err instanceof Error ? err.message : String(err));
  process.exit(0);
});
