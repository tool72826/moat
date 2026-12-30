import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildInputSnapshot } from './lib/input-snapshot.ts';

const WINDOW_DAYS = 30;
const MASTER_PATH = path.join('data', 'securities', 'master.json');
const NOTICES_DIR = path.join('data', 'notices');
const CALENDAR_PATH = path.join('data', 'calendar', 'corporate-actions.json');
const OUTPUT_PATH = path.join('data', 'derived', 'halt-causes.json');

interface GapTarget {
  symbol: string;
  gap_start: string;
  gap_end: string;
}

const TARGETS: readonly GapTarget[] = [
  { symbol: 'SFCL', gap_start: '2026-07-10', gap_end: '2026-12-23' },
  { symbol: 'WNLB', gap_start: '2026-09-07', gap_end: '2026-12-23' },
  { symbol: 'PFL', gap_start: '2026-07-10', gap_end: '2026-09-15' },
];

interface MasterNameHistory {
  name?: string;
  from?: string | null;
  to?: string | null;
}

interface MasterSecurity {
  symbol?: string;
  name?: string | null;
  sector?: string | null;
  instrument_type?: string | null;
  share_class?: string | null;
  status?: string | null;
  listed_date?: string | null;
  delisted_date?: string | null;
  merged_into?: string | null;
  swap_ratio?: string | null;
  name_history?: MasterNameHistory[];
}

interface MasterFile {
  securities?: MasterSecurity[];
}

interface RawNotice {
  title?: string | null;
  raw_title_verbatim?: string | null;
  published_date?: string | null;
  ad_date?: string | null;
  bs_date_raw?: string | null;
  bs_date_converted?: string | null;
  conversion_source?: string | null;
  conversion_verified?: boolean;
  effective_date?: string | null;
  source?: string | null;
  category?: string | null;
  url?: string | null;
  body_sha256?: string | null;
}

interface NoticeFile {
  date?: string;
  sources?: Array<{ url?: string; source_url?: string; status?: number; http_status?: number }>;
  notices?: RawNotice[];
}

interface CalendarEntry {
  symbol?: string | null;
  event_type?: string | null;
  date?: string | null;
  date_basis?: string | null;
  announced_at?: string | null;
  source_url?: string | null;
  title?: string | null;
  fiscal_year?: string | null;
  status?: string | null;
  source_status?: string | null;
  source_category?: string | null;
  source_type?: string | null;
  security_name?: string | null;
  details?: string | null;
  company_name_extracted?: string | null;
  company_name_extracted_authoritative?: boolean | null;
  attachment_url?: string | null;
  bonus_pct?: number | null;
  cash_pct?: number | null;
  total_pct?: number | null;
  right_share_ratio?: string | null;
  raw_sha256?: string | null;
}

interface CalendarFile {
  entry_count?: number;
  updated_at?: string;
  entries?: CalendarEntry[];
}

interface NoticeMatch {
  published_date: string | null;
  effective_date: string | null;
  bs_date_raw: string | null;
  bs_date_converted: string | null;
  conversion_source: string | null;
  conversion_verified: boolean | null;
  date_classification: 'ad_in_window' | 'ad_outside_window' | 'bs_or_non_ad_date' | 'null_date';
  source: string | null;
  category: string | null;
  raw_title_verbatim: string | null;
  title: string | null;
  url: string | null;
  body_sha256: string | null;
  matched_term: string;
  matched_field: 'raw_title_verbatim' | 'title' | 'both';
  matched_in_files: string[];
}

interface CalendarMatch {
  symbol: string | null;
  date: string | null;
  announced_at: string | null;
  date_basis: string | null;
  date_classification: 'ad_in_window' | 'ad_outside_window' | 'bs_or_non_ad_date' | 'null_date';
  source_url: string | null;
  event_type: string | null;
  title: string | null;
  fiscal_year: string | null;
  status: string | null;
  source_status: string | null;
  source_category: string | null;
  source_type: string | null;
  security_name: string | null;
  company_name_extracted: string | null;
  company_name_extracted_authoritative: boolean | null;
  attachment_url: string | null;
  bonus_pct: number | null;
  cash_pct: number | null;
  total_pct: number | null;
  right_share_ratio: string | null;
  matched_by: 'symbol' | 'title' | 'security_name' | 'company_name_extracted';
  matched_term: string;
}

function addDaysIso(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeWhitespace(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

function classifyDate(
  dateStr: string | null | undefined,
  winStart: string,
  winEnd: string,
): 'ad_in_window' | 'ad_outside_window' | 'bs_or_non_ad_date' | 'null_date' {
  if (!dateStr || typeof dateStr !== 'string') return 'null_date';
  const trimmed = dateStr.trim();
  const m = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return 'bs_or_non_ad_date';
  const year = Number(m[1]);
  // Nepal BS dates are ~56-57 years ahead of AD (e.g. 2080-2083). Do not compare BS strings to AD windows.
  if (year >= 2050) return 'bs_or_non_ad_date';
  const iso = `${m[1]}-${m[2]}-${m[3]}`;
  return iso >= winStart && iso <= winEnd ? 'ad_in_window' : 'ad_outside_window';
}

function bestDateClassification(
  dates: Array<string | null | undefined>,
  winStart: string,
  winEnd: string,
): 'ad_in_window' | 'ad_outside_window' | 'bs_or_non_ad_date' | 'null_date' {
  const classes = dates.map((d) => classifyDate(d, winStart, winEnd));
  if (classes.includes('ad_in_window')) return 'ad_in_window';
  if (classes.includes('bs_or_non_ad_date')) return 'bs_or_non_ad_date';
  if (classes.includes('ad_outside_window')) return 'ad_outside_window';
  return 'null_date';
}

function buildNameTerms(symbol: string, master: MasterSecurity | undefined): string[] {
  const names = new Set<string>();
  if (master?.name && typeof master.name === 'string') {
    const clean = normalizeWhitespace(master.name);
    if (clean) names.add(clean);
  }
  for (const h of master?.name_history ?? []) {
    if (h?.name && typeof h.name === 'string') {
      const clean = normalizeWhitespace(h.name);
      if (clean) names.add(clean);
    }
  }
  // Also include trimmed legal-suffix variant (e.g. "Pokhara Finance" from "Pokhara Finance Ltd.")
  // while avoiding overly generic words.
  const extras: string[] = [];
  for (const n of names) {
    const stripped = normalizeWhitespace(n.replace(/\b(limited|ltd\.?|company)\b/gi, ''));
    if (stripped.length >= 6 && stripped.toLowerCase() !== symbol.toLowerCase()) {
      extras.push(stripped);
    }
  }
  for (const e of extras) names.add(e);
  return [...names];
}

function matchText(
  symbol: string,
  nameTerms: string[],
  rawTitleVerbatim: string | null,
  title: string | null,
): { term: string; field: 'raw_title_verbatim' | 'title' | 'both' } | null {
  const symRegex = new RegExp(`\\b${escapeRegExp(symbol)}\\b`, 'i');
  const testSingle = (text: string | null): string | null => {
    if (!text) return null;
    if (symRegex.test(text)) return symbol;
    const norm = normalizeWhitespace(text).toLowerCase();
    for (const term of nameTerms) {
      if (norm.includes(term.toLowerCase())) return term;
    }
    return null;
  };

  const hitRaw = testSingle(rawTitleVerbatim);
  const hitTitle = testSingle(title);
  if (hitRaw && hitTitle) return { term: hitRaw, field: 'both' };
  if (hitRaw) return { term: hitRaw, field: 'raw_title_verbatim' };
  if (hitTitle) return { term: hitTitle, field: 'title' };
  return null;
}

function loadMasterMap(): Map<string, MasterSecurity> {
  const map = new Map<string, MasterSecurity>();
  if (!existsSync(MASTER_PATH)) return map;
  const doc = JSON.parse(readFileSync(MASTER_PATH, 'utf8')) as MasterFile;
  for (const sec of doc.securities ?? []) {
    const sym = typeof sec.symbol === 'string' ? sec.symbol.trim().toUpperCase() : '';
    if (sym) map.set(sym, sec);
  }
  return map;
}

function loadDedupedNotices(): {
  files: string[];
  totalRawRows: number;
  uniqueNotices: Array<RawNotice & { files: string[] }>;
  countsBySource: Record<string, number>;
  countsByCategory: Record<string, number>;
  adDateRange: { min: string | null; max: string | null };
  bsOrNonAdDateCount: number;
  nullDateCount: number;
} {
  if (!existsSync(NOTICES_DIR)) {
    return {
      files: [],
      totalRawRows: 0,
      uniqueNotices: [],
      countsBySource: {},
      countsByCategory: {},
      adDateRange: { min: null, max: null },
      bsOrNonAdDateCount: 0,
      nullDateCount: 0,
    };
  }

  const files = readdirSync(NOTICES_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort();

  const dedup = new Map<string, RawNotice & { files: string[] }>();
  let totalRawRows = 0;

  for (const file of files) {
    const doc = JSON.parse(readFileSync(path.join(NOTICES_DIR, file), 'utf8')) as NoticeFile;
    const notices = Array.isArray(doc.notices) ? doc.notices : [];
    for (const n of notices) {
      totalRawRows++;
      const key = [
        n.source ?? '',
        n.published_date ?? '',
        n.url ?? '',
        n.raw_title_verbatim ?? n.title ?? '',
      ].join('|');
      const existing = dedup.get(key);
      if (existing) {
        if (!existing.files.includes(file)) existing.files.push(file);
        if (!existing.bs_date_converted && n.bs_date_converted) {
          existing.bs_date_converted = n.bs_date_converted;
          existing.conversion_source = n.conversion_source ?? existing.conversion_source ?? null;
          existing.conversion_verified =
            typeof n.conversion_verified === 'boolean' ? n.conversion_verified : existing.conversion_verified;
        }
        if (!existing.bs_date_raw && n.bs_date_raw) existing.bs_date_raw = n.bs_date_raw;
        continue;
      }
      dedup.set(key, { ...n, files: [file] });
    }
  }

  const uniqueNotices = [...dedup.values()];
  const countsBySource: Record<string, number> = {};
  const countsByCategory: Record<string, number> = {};
  let minAd: string | null = null;
  let maxAd: string | null = null;
  let bsOrNonAdDateCount = 0;
  let nullDateCount = 0;

  for (const n of uniqueNotices) {
    const src = n.source ?? 'unknown';
    countsBySource[src] = (countsBySource[src] ?? 0) + 1;
    const cat = n.category ?? 'unknown';
    countsByCategory[cat] = (countsByCategory[cat] ?? 0) + 1;

    const d = n.bs_date_converted ?? n.ad_date ?? n.published_date ?? n.effective_date ?? null;
    if (!d) {
      nullDateCount++;
    } else {
      const m = d.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
      if (!m || Number(m[1]) >= 2050) {
        bsOrNonAdDateCount++;
      } else {
        const iso = `${m[1]}-${m[2]}-${m[3]}`;
        if (minAd === null || iso < minAd) minAd = iso;
        if (maxAd === null || iso > maxAd) maxAd = iso;
      }
    }
  }

  return {
    files,
    totalRawRows,
    uniqueNotices,
    countsBySource,
    countsByCategory,
    adDateRange: { min: minAd, max: maxAd },
    bsOrNonAdDateCount,
    nullDateCount,
  };
}

function main(): void {
  const masterBySymbol = loadMasterMap();
  const noticesArchive = loadDedupedNotices();

  const calendarExists = existsSync(CALENDAR_PATH);
  const calendarDoc = calendarExists
    ? (JSON.parse(readFileSync(CALENDAR_PATH, 'utf8')) as CalendarFile)
    : null;
  const calendarEntries = Array.isArray(calendarDoc?.entries) ? calendarDoc.entries : [];

  const results = TARGETS.map((target) => {
    const master = masterBySymbol.get(target.symbol);
    const windowStart = addDaysIso(target.gap_start, -WINDOW_DAYS);
    const windowEnd = addDaysIso(target.gap_end, WINDOW_DAYS);
    const nameTerms = buildNameTerms(target.symbol, master);

    const noticeHitsInWindow: NoticeMatch[] = [];
    const noticeHitsOutsideOrNonAd: NoticeMatch[] = [];

    for (const n of noticesArchive.uniqueNotices) {
      const hit = matchText(target.symbol, nameTerms, n.raw_title_verbatim ?? null, n.title ?? null);
      if (!hit) continue;

      const dateClass = bestDateClassification(
        [n.published_date, n.effective_date, n.ad_date, n.bs_date_converted],
        windowStart,
        windowEnd,
      );
      const record: NoticeMatch = {
        published_date: n.published_date ?? null,
        effective_date: n.effective_date ?? null,
        bs_date_raw: n.bs_date_raw ?? null,
        bs_date_converted: n.bs_date_converted ?? null,
        conversion_source: n.conversion_source ?? null,
        conversion_verified: typeof n.conversion_verified === 'boolean' ? n.conversion_verified : null,
        date_classification: dateClass,
        source: n.source ?? null,
        category: n.category ?? null,
        raw_title_verbatim: n.raw_title_verbatim ?? null,
        title: n.title ?? null,
        url: n.url ?? null,
        body_sha256: n.body_sha256 ?? null,
        matched_term: hit.term,
        matched_field: hit.field,
        matched_in_files: n.files,
      };
      if (dateClass === 'ad_in_window') {
        noticeHitsInWindow.push(record);
      } else {
        noticeHitsOutsideOrNonAd.push(record);
      }
    }

    let calInWindow: CalendarMatch[] | null = null;
    let calOutsideOrNonAd: CalendarMatch[] | null = null;

    if (calendarExists) {
      calInWindow = [];
      calOutsideOrNonAd = [];
      for (const entry of calendarEntries) {
        const entrySym = typeof entry.symbol === 'string' ? entry.symbol.trim().toUpperCase() : '';
        const isSymMatch = entrySym === target.symbol;
        const titleHit = !isSymMatch
          ? matchText(target.symbol, nameTerms, entry.title ?? null, null)
          : null;
        const secNameHit =
          !isSymMatch && !titleHit
            ? matchText(target.symbol, nameTerms, entry.security_name ?? null, null)
            : null;
        const extractedNameHit =
          !isSymMatch && !titleHit && !secNameHit
            ? matchText(target.symbol, nameTerms, entry.company_name_extracted ?? null, null)
            : null;
        if (!isSymMatch && !titleHit && !secNameHit && !extractedNameHit) continue;

        let matchedBy: CalendarMatch['matched_by'];
        let matchedTerm: string;
        if (isSymMatch) {
          matchedBy = 'symbol';
          matchedTerm = target.symbol;
        } else if (titleHit) {
          matchedBy = 'title';
          matchedTerm = titleHit.term;
        } else if (secNameHit) {
          matchedBy = 'security_name';
          matchedTerm = secNameHit.term;
        } else {
          matchedBy = 'company_name_extracted';
          matchedTerm = extractedNameHit!.term;
        }

        const dateClass = bestDateClassification([entry.date, entry.announced_at], windowStart, windowEnd);
        const rec: CalendarMatch = {
          symbol: entry.symbol ?? null,
          date: entry.date ?? null,
          announced_at: entry.announced_at ?? null,
          date_basis: entry.date_basis ?? null,
          date_classification: dateClass,
          source_url: entry.source_url ?? null,
          event_type: entry.event_type ?? null,
          title: entry.title ?? null,
          fiscal_year: entry.fiscal_year ?? null,
          status: entry.status ?? null,
          source_status: entry.source_status ?? null,
          source_category: entry.source_category ?? null,
          source_type: entry.source_type ?? null,
          security_name: entry.security_name ?? null,
          company_name_extracted: entry.company_name_extracted ?? null,
          company_name_extracted_authoritative:
            typeof entry.company_name_extracted_authoritative === 'boolean'
              ? entry.company_name_extracted_authoritative
              : null,
          attachment_url: entry.attachment_url ?? null,
          bonus_pct: entry.bonus_pct ?? null,
          cash_pct: entry.cash_pct ?? null,
          total_pct: entry.total_pct ?? null,
          right_share_ratio: entry.right_share_ratio ?? null,
          matched_by: matchedBy,
          matched_term: matchedTerm,
        };
        if (dateClass === 'ad_in_window') {
          calInWindow.push(rec);
        } else {
          calOutsideOrNonAd.push(rec);
        }
      }
    }

    const totalNoticesInWindow = noticeHitsInWindow.length;
    const totalCalInWindow = calInWindow === null ? null : calInWindow.length;

    let finding: string;
    if (!calendarExists && totalNoticesInWindow === 0) {
      finding =
        'No matching notice found in data/notices/*.json within the ±30-day window. data/calendar/corporate-actions.json is NOT present locally, so corporate-actions coverage could not be checked here. No cause inferred.';
    } else if (totalNoticesInWindow === 0 && totalCalInWindow === 0) {
      finding =
        'No matching notice or corporate-action entry found within the ±30-day window. Cause not established; no cause inferred.';
    } else {
      finding = `Found ${totalNoticesInWindow} notice match(es) and ${totalCalInWindow === null ? 'UNKNOWN (calendar missing)' : totalCalInWindow} corporate-action match(es) within the ±30-day window. Matches are reported verbatim without inferring causation.`;
    }

    return {
      symbol: target.symbol,
      company_name: master?.name ?? null,
      sector: master?.sector ?? null,
      master_status: master?.status ?? null,
      listed_date: master?.listed_date ?? null,
      delisted_date: master?.delisted_date ?? null,
      merged_into: master?.merged_into ?? null,
      swap_ratio: master?.swap_ratio ?? null,
      gap_window: {
        gap_start: target.gap_start,
        gap_end: target.gap_end,
        search_window_start: windowStart,
        search_window_end: windowEnd,
        window_padding_days: WINDOW_DAYS,
      },
      search_terms: {
        symbol_word_boundary: target.symbol,
        company_name_terms: nameTerms,
      },
      notices_in_window_count: totalNoticesInWindow,
      notices_in_window: noticeHitsInWindow,
      notices_outside_window_or_non_ad_date_count: noticeHitsOutsideOrNonAd.length,
      notices_outside_window_or_non_ad_date: noticeHitsOutsideOrNonAd,
      corporate_actions_available: calendarExists,
      corporate_actions_in_window_count: totalCalInWindow,
      corporate_actions_in_window: calInWindow,
      corporate_actions_outside_window_or_non_ad_date_count:
        calOutsideOrNonAd === null ? null : calOutsideOrNonAd.length,
      corporate_actions_outside_window_or_non_ad_date: calOutsideOrNonAd,
      finding,
    };
  });

  const output = {
    schema_version: '1.0',
    generated_at: new Date().toISOString(),
    input_snapshot: buildInputSnapshot({
      inputPaths: [MASTER_PATH, NOTICES_DIR, CALENDAR_PATH],
    }),
    description_only: true,
    registered_in_trials_jsonl: false,
    note: 'Descriptive lookup only (not a hypothesis test). Do NOT infer a cause when no matching notice or corporate-action entry is found.',
    window_padding_days: WINDOW_DAYS,
    read_only_sources: {
      master_path: existsSync(MASTER_PATH) ? MASTER_PATH : null,
      notices_dir: existsSync(NOTICES_DIR) ? NOTICES_DIR : null,
      notices_files: noticesArchive.files,
      notices_total_raw_rows: noticesArchive.totalRawRows,
      notices_unique_count: noticesArchive.uniqueNotices.length,
      notices_counts_by_source: noticesArchive.countsBySource,
      notices_counts_by_category: noticesArchive.countsByCategory,
      notices_ad_date_range: noticesArchive.adDateRange,
      notices_bs_or_non_ad_date_count: noticesArchive.bsOrNonAdDateCount,
      notices_null_date_count: noticesArchive.nullDateCount,
      corporate_actions_path: CALENDAR_PATH,
      corporate_actions_available: calendarExists,
      corporate_actions_status: calendarExists
        ? 'AVAILABLE'
        : 'MISSING_LOCALLY — data/calendar/corporate-actions.json is not present in this workspace; re-run against the archive repo (tool72826/nepse-data) to check corporate actions.',
      corporate_actions_entry_count: calendarExists ? calendarEntries.length : null,
      corporate_actions_updated_at: calendarDoc?.updated_at ?? null,
    },
    symbols: results,
  };

  mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  writeFileSync(OUTPUT_PATH, `${JSON.stringify(output, null, 2)}\n`, 'utf8');

  console.log(
    JSON.stringify(
      {
        output_file: OUTPUT_PATH,
        notices_files: noticesArchive.files.length,
        notices_unique_count: noticesArchive.uniqueNotices.length,
        notices_counts_by_source: noticesArchive.countsBySource,
        corporate_actions_available: calendarExists,
        results: results.map((r) => ({
          symbol: r.symbol,
          company_name: r.company_name,
          master_status: r.master_status,
          merged_into: r.merged_into,
          window: `${r.gap_window.search_window_start}..${r.gap_window.search_window_end}`,
          notices_in_window_count: r.notices_in_window_count,
          notices_outside_or_non_ad_count: r.notices_outside_window_or_non_ad_date_count,
          corporate_actions_in_window_count: r.corporate_actions_in_window_count,
          corporate_actions_outside_or_non_ad_count:
            r.corporate_actions_outside_window_or_non_ad_date_count,
        })),
      },
      null,
      2,
    ),
  );
}

main();
