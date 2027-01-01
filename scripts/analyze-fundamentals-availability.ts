import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT_DIR = process.env.ENGINE_DATA_DIR?.trim() || process.cwd();
const BS_MAP_PATH = path.join(ROOT_DIR, 'config', 'bs-ad-map.json');
const FUNDAMENTALS_PATH = path.join(ROOT_DIR, 'data', 'fundamentals', 'quarterly.json');
const CALENDAR_PATH = path.join(ROOT_DIR, 'data', 'calendar', 'corporate-actions.json');
const OUTPUT_PATH = path.join(ROOT_DIR, 'data', 'derived', 'fundamentals-availability.json');

const BFI_SECTORS = new Set(['BANKING', 'DEVBANK', 'FINANCE', 'MICROFINANCE']);
const LOW_CONFIDENCE_MIN_N = 50;
const ANNOUNCEMENT_KW_RE = /financial|quarterly|results|वित्तीय|विवरण|प्रतिवेदन/i;

const QUARTER_TITLE_PATTERNS: Array<[RegExp, string]> = [
  [/\bq1\b|1st\s*quarter|first\s*quarter|प्रथम\s*त्रैमासिक|पहिलो\s*त्रैमासिक/i, 'q1'],
  [/\bq2\b|2nd\s*quarter|second\s*quarter|दोस्रो\s*त्रैमासिक|द्वितीय\s*त्रैमासिक/i, 'q2'],
  [/\bq3\b|3rd\s*quarter|third\s*quarter|तेस्रो\s*त्रैमासिक|तृतीय\s*त्रैमासिक/i, 'q3'],
  [/\bq4\b|4th\s*quarter|fourth\s*quarter|चौथो\s*त्रैमासिक|चतुर्थ\s*त्रैमासिक/i, 'q4'],
];

interface BsYearInfo {
  bs_year: number;
  bs_year_start_ad: string;
  month_lengths: number[];
}

interface BsAdMap {
  schema_version?: string;
  years: Record<string, BsYearInfo>;
}

interface FundamentalRow {
  symbol?: string;
  sector?: string;
  fiscal_year?: string;
  quarter?: string;
  published_date?: string | null;
  revision_of?: string;
}

interface CalendarEntry {
  symbol?: string | null;
  event_type?: string | null;
  date?: string | null;
  title?: string | null;
}

export interface LagSummary {
  n: number;
  min: number | null;
  p50: number | null;
  p90: number | null;
  p99: number | null;
  max: number | null;
}

export interface NegativeLagRow {
  symbol: string;
  sector: string;
  fiscal_year: string;
  quarter: string;
  quarter_end_ad: string;
  published_date: string;
  lag_days: number;
  is_revision: boolean;
}

export interface LagRecord extends NegativeLagRow {
  flag?: 'SUSPECT_MIN_LAG';
}

export interface SectorDerivedBound {
  n: number;
  observed_max_days: number | null;
  derived_bound_days: number | null;
  confidence: 'OBSERVED_SECTOR_MAX' | 'LOW_CONFIDENCE';
  rule_applied: string;
}

export function quarterEndAdFromBsMap(
  bsMap: BsAdMap,
  fyRaw: string | undefined,
  quarterRaw: string | undefined,
): string | null {
  const m = String(fyRaw ?? '').trim().match(/^0*(\d{2,3})\/0*(\d{2,3})$/);
  if (!m) return null;
  const y1 = 2000 + Number(m[1]);
  const y2 = 2000 + Number(m[2]);
  const q = String(quarterRaw ?? '').trim().toLowerCase();

  let bsYear: number;
  let monthIdx: number;
  if (q === 'q1') {
    bsYear = y1;
    monthIdx = 5; // Ashwin (Asoj) end
  } else if (q === 'q2') {
    bsYear = y1;
    monthIdx = 8; // Poush end
  } else if (q === 'q3') {
    bsYear = y1;
    monthIdx = 11; // Chaitra end
  } else if (q === 'q4') {
    bsYear = y2;
    monthIdx = 2; // Ashadh (Ashar) end
  } else {
    return null;
  }

  const yInfo = bsMap.years[String(bsYear)];
  if (!yInfo) return null;

  let offsetDays = 0;
  for (let i = 0; i <= monthIdx; i++) {
    offsetDays += yInfo.month_lengths[i];
  }
  const d = new Date(`${yInfo.bs_year_start_ad}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offsetDays - 1);
  return d.toISOString().slice(0, 10);
}

function diffDaysUtc(laterIso: string, earlierIso: string): number {
  const a = new Date(`${laterIso}T00:00:00Z`).getTime();
  const b = new Date(`${earlierIso}T00:00:00Z`).getTime();
  return Math.round((a - b) / 86_400_000);
}

function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return Number((sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo)).toFixed(2));
}

function summarizeLags(values: number[]): LagSummary {
  const s = [...values].sort((a, b) => a - b);
  return {
    n: s.length,
    min: s.length > 0 ? s[0] : null,
    p50: percentile(s, 0.5),
    p90: percentile(s, 0.9),
    p99: percentile(s, 0.99),
    max: s.length > 0 ? s[s.length - 1] : null,
  };
}

function devanagariToAscii(s: string): string {
  return s.replace(/[०-९]/g, (ch) => String(ch.charCodeAt(0) - 0x0966));
}

function extractExplicitFy(text: string): string | null {
  const m = devanagariToAscii(text).match(/\b(20\d{2}|0?\d{2})\s*[\/\-]\s*(20\d{2}|0?\d{2})\b/);
  if (!m) return null;
  const norm = (x: string) => (x.length === 4 ? `0${x.slice(2)}` : x.length === 2 ? `0${x}` : x);
  return `${norm(m[1])}/${norm(m[2])}`;
}

function extractExplicitQuarter(text: string): string | null {
  for (const [re, q] of QUARTER_TITLE_PATTERNS) {
    if (re.test(text)) return q;
  }
  return null;
}

export function computeFundamentalsAvailability(
  bsMap: BsAdMap,
  fundRows: FundamentalRow[],
  calendarEntries: CalendarEntry[],
  generatedAt: string = new Date().toISOString(),
) {
  const allLags: number[] = [];
  const allLagsNonNeg: number[] = [];
  const bfiLags: number[] = [];
  const nonBfiLags: number[] = [];
  const bySectorMap = new Map<string, number[]>();
  const datedRecords: LagRecord[] = [];
  const negativeLags: NegativeLagRow[] = [];
  const unmappedRows: Array<{ symbol: string; fiscal_year: string; quarter: string }> = [];

  const fundKeySet = new Set<string>();
  for (const r of fundRows) {
    const sym = String(r.symbol ?? '').trim().toUpperCase();
    const fy = String(r.fiscal_year ?? '');
    const q = String(r.quarter ?? '').trim().toLowerCase();
    if (sym && fy && q) fundKeySet.add(`${sym}|${fy}|${q}`);

    const pub = String(r.published_date ?? '').trim();
    if (!pub) continue;

    const qEnd = quarterEndAdFromBsMap(bsMap, r.fiscal_year, r.quarter);
    if (!qEnd) {
      unmappedRows.push({ symbol: sym, fiscal_year: fy, quarter: q });
      continue;
    }

    const sector = String(r.sector ?? 'UNKNOWN').trim().toUpperCase();
    const lag = diffDaysUtc(pub, qEnd);
    allLags.push(lag);

    const isSuspectMinLag = sym === 'KSBBL' && fy === '081/082' && q === 'q4';
    const record: LagRecord = {
      symbol: sym,
      sector,
      fiscal_year: fy,
      quarter: q,
      quarter_end_ad: qEnd,
      published_date: pub,
      lag_days: lag,
      is_revision: Boolean(r.revision_of),
      ...(isSuspectMinLag ? { flag: 'SUSPECT_MIN_LAG' as const } : {}),
    };
    datedRecords.push(record);

    if (lag < 0) {
      negativeLags.push({
        symbol: sym,
        sector,
        fiscal_year: fy,
        quarter: q,
        quarter_end_ad: qEnd,
        published_date: pub,
        lag_days: lag,
        is_revision: Boolean(r.revision_of),
      });
    } else {
      allLagsNonNeg.push(lag);
    }

    if (BFI_SECTORS.has(sector)) bfiLags.push(lag);
    else nonBfiLags.push(lag);

    const secArr = bySectorMap.get(sector);
    if (secArr) secArr.push(lag);
    else bySectorMap.set(sector, [lag]);
  }

  const allSummary = summarizeLags(allLags);
  const bfiSummary = summarizeLags(bfiLags);
  const nonBfiSummary = summarizeLags(nonBfiLags);
  const globalMaxDays = allSummary.max;

  const bySector: Record<string, LagSummary> = {};
  const perSectorDerivedBound: Record<string, SectorDerivedBound> = {};
  for (const [sec, arr] of [...bySectorMap.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const s = summarizeLags(arr);
    bySector[sec] = s;
    const isLowConf = s.n < LOW_CONFIDENCE_MIN_N;
    perSectorDerivedBound[sec] = {
      n: s.n,
      observed_max_days: s.max,
      derived_bound_days: isLowConf ? globalMaxDays : s.max,
      confidence: isLowConf ? 'LOW_CONFIDENCE' : 'OBSERVED_SECTOR_MAX',
      rule_applied: isLowConf
        ? `n=${s.n} < ${LOW_CONFIDENCE_MIN_N}; fallback to global observed max (${globalMaxDays}d)`
        : `n=${s.n} >= ${LOW_CONFIDENCE_MIN_N}; sector observed max (${s.max}d)`,
    };
  }

  const shortest10Lags = [...datedRecords]
    .sort(
      (a, b) =>
        a.lag_days - b.lag_days ||
        a.published_date.localeCompare(b.published_date) ||
        a.symbol.localeCompare(b.symbol),
    )
    .slice(0, 10);

  const suspectMinLagFlags = datedRecords.filter((r) => r.flag === 'SUSPECT_MIN_LAG');

  // Announcement join test (strict explicit match only — no guessing).
  const otherAnnouncements = calendarEntries.filter((e) => e.event_type === 'other_announcement');
  const titleMatches = otherAnnouncements.filter((e) => ANNOUNCEMENT_KW_RE.test(String(e.title ?? '')));

  let withSymbol = 0;
  let withFy = 0;
  let withQuarter = 0;
  let withAll3 = 0;
  const joinedMatches: Array<{ key: string; date: string | null; title: string }> = [];
  const joinedKeys = new Set<string>();
  const joined078079: Array<{ key: string; date: string | null; title: string }> = [];

  for (const e of titleMatches) {
    const title = String(e.title ?? '');
    const sym = e.symbol ? String(e.symbol).trim().toUpperCase() : null;
    const fy = extractExplicitFy(title);
    const q = extractExplicitQuarter(title);
    if (sym) withSymbol++;
    if (fy) withFy++;
    if (q) withQuarter++;
    if (sym && fy && q) {
      withAll3++;
      const key = `${sym}|${fy}|${q}`;
      if (fundKeySet.has(key) && !joinedKeys.has(key)) {
        joinedKeys.add(key);
        const rec = { key, date: e.date ?? null, title };
        joinedMatches.push(rec);
        if (fy === '078/079') joined078079.push(rec);
      }
    }
  }

  // 081/082 missing-date audit & q1 vs q2 asymmetry by sector.
  const blankSummary = (subset: FundamentalRow[]) => {
    const total = subset.length;
    const blank = subset.filter((r) => !r.published_date || String(r.published_date).trim() === '').length;
    return {
      total,
      blank,
      non_blank: total - blank,
      blank_pct: total > 0 ? Number(((blank / total) * 100).toFixed(2)) : null,
    };
  };

  const rows8081 = fundRows.filter((r) => r.fiscal_year === '080/081');
  const rows8182 = fundRows.filter((r) => r.fiscal_year === '081/082');
  const sectors8182 = [...new Set(rows8182.map((r) => String(r.sector ?? 'UNKNOWN').trim().toUpperCase()))].sort();

  const fy081082BySector: Record<string, {
    overall: ReturnType<typeof blankSummary>;
    q1: ReturnType<typeof blankSummary>;
    q2: ReturnType<typeof blankSummary>;
    q3: ReturnType<typeof blankSummary>;
    q4: ReturnType<typeof blankSummary>;
  }> = {};
  for (const sec of sectors8182) {
    const sr = rows8182.filter((r) => String(r.sector ?? 'UNKNOWN').trim().toUpperCase() === sec);
    fy081082BySector[sec] = {
      overall: blankSummary(sr),
      q1: blankSummary(sr.filter((r) => r.quarter === 'q1')),
      q2: blankSummary(sr.filter((r) => r.quarter === 'q2')),
      q3: blankSummary(sr.filter((r) => r.quarter === 'q3')),
      q4: blankSummary(sr.filter((r) => r.quarter === 'q4')),
    };
  }

  return {
    schema_version: '1.1',
    generated_at: generatedAt,
    availability_tag: 'DERIVED_BOUND',
    availability_note:
      'DERIVED_BOUND — NOT observed filing date for rows with blank published_date. Uses per-sector observed MAX (or global observed MAX when sector n < 50, flagged LOW_CONFIDENCE). Plain statement: MAX bounds ONLY the observed sample; unobserved/pre-079/080 rows may exceed it.',
    method: {
      quarter_end_rule: 'q1=Ashwin end (Y1 month 5), q2=Poush end (Y1 month 8), q3=Chaitra end (Y1 month 11), q4=Ashadh end (Y2 month 2)',
      bs_ad_map_source: 'config/bs-ad-map.json',
      lag_formula: 'lag_days = published_date_ad - quarter_end_ad (calendar days, UTC)',
      bound_rule: `per-sector observed max when sector n >= ${LOW_CONFIDENCE_MIN_N}; otherwise global observed max (${globalMaxDays}d) flagged LOW_CONFIDENCE`,
      observed_sample_caveat: 'MAX bounds ONLY the observed sample of rows with non-blank published_date.',
      bfi_sectors: [...BFI_SECTORS].sort(),
      fiscal_year_normalization: 'NONE on source rows; regex parses 074/075 and 074/75 symmetrically in-memory only',
    },
    measured_bounds: {
      all_rows_with_published_date: allSummary,
      all_rows_excluding_negative: summarizeLags(allLagsNonNeg),
      bfi: bfiSummary,
      non_bfi: nonBfiSummary,
      global_max_days: globalMaxDays,
      per_sector_derived_bound: perSectorDerivedBound,
      by_sector: bySector,
      shortest_10_lags: shortest10Lags,
      suspect_min_lag_flags: suspectMinLagFlags,
      negative_lag_error_count: negativeLags.length,
      negative_lag_errors: negativeLags,
      unmapped_quarter_end_count: unmappedRows.length,
      unmapped_quarter_end_rows: unmappedRows,
    },
    announcement_join_test: {
      keyword_regex: ANNOUNCEMENT_KW_RE.source,
      other_announcement_total: otherAnnouncements.length,
      title_match_count: titleMatches.length,
      with_symbol_count: withSymbol,
      with_explicit_fy_count: withFy,
      with_explicit_quarter_count: withQuarter,
      with_all_3_keys_count: withAll3,
      joined_unique_key_count: joinedMatches.length,
      recovered_078_079_count: joined078079.length,
      joined_matches: joinedMatches,
      recovered_078_079: joined078079,
    },
    fy_081_082_hole: {
      fy_080_081_overall: blankSummary(rows8081),
      fy_081_082_overall: blankSummary(rows8182),
      fy_081_082_by_quarter: {
        q1: blankSummary(rows8182.filter((r) => r.quarter === 'q1')),
        q2: blankSummary(rows8182.filter((r) => r.quarter === 'q2')),
        q3: blankSummary(rows8182.filter((r) => r.quarter === 'q3')),
        q4: blankSummary(rows8182.filter((r) => r.quarter === 'q4')),
      },
      fy_081_082_by_sector: fy081082BySector,
    },
  };
}

function main(): void {
  if (!existsSync(FUNDAMENTALS_PATH)) {
    throw new Error(`Missing fundamentals file: ${FUNDAMENTALS_PATH}`);
  }
  const bsMap = JSON.parse(readFileSync(BS_MAP_PATH, 'utf8')) as BsAdMap;
  const fDoc = JSON.parse(readFileSync(FUNDAMENTALS_PATH, 'utf8')) as { rows?: FundamentalRow[] };
  const cDoc = existsSync(CALENDAR_PATH)
    ? (JSON.parse(readFileSync(CALENDAR_PATH, 'utf8')) as { entries?: CalendarEntry[] })
    : { entries: [] };

  const result = computeFundamentalsAvailability(
    bsMap,
    Array.isArray(fDoc.rows) ? fDoc.rows : [],
    Array.isArray(cDoc.entries) ? cDoc.entries : [],
  );

  mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  writeFileSync(OUTPUT_PATH, JSON.stringify(result, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify({
    output: 'data/derived/fundamentals-availability.json',
    availability_tag: result.availability_tag,
    n_measured: result.measured_bounds.all_rows_with_published_date.n,
    negative_lag_error_count: result.measured_bounds.negative_lag_error_count,
    joined_unique_key_count: result.announcement_join_test.joined_unique_key_count,
    recovered_078_079_count: result.announcement_join_test.recovered_078_079_count,
  }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
