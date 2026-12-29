import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const CALENDAR_PATH = path.join('data', 'calendar', 'corporate-actions.json');
const OUTPUT_PATH = path.join('data', 'derived', 'price-adjusted-notices.json');
const EXACT_TOLERANCE_RS = 0.01;

interface CalendarEntry {
  symbol?: string | null;
  event_type?: string | null;
  date?: string | null;
  announced_at?: string | null;
  fiscal_year?: string | null;
  bonus_pct?: number | null;
  cash_pct?: number | null;
  total_pct?: number | null;
  status?: string | null;
  source_status?: string | null;
  title?: string | null;
  details?: string | null;
  source_category?: string | null;
  source_type?: string | null;
  source_url?: string | null;
  raw_sha256?: string | null;
  attachment_url?: string | null;
}

interface CalendarFile {
  updated_at?: string;
  entry_count?: number;
  entries?: CalendarEntry[];
}

interface ParsedNotice {
  date: string | null;
  year: string | null;
  symbol: string | null;
  event_type: string | null;
  source_url: string | null;
  raw_sha256: string | null;
  title_raw: string;
  details_raw: string;
  text_plain: string;
  adjusted_price_rs: number | null;
  previous_close_rs: number | null;
  bonus_pct: number | null;
  rights_pct: number | null;
  right_share_ratio: string | null;
  cash_pct: number | null;
  notice_kind:
    | 'BONUS'
    | 'RIGHTS'
    | 'CASH_ONLY'
    | 'MULTI'
    | 'UNSPECIFIED_PCT'
    | 'UNPARSED_NO_RS';
  // Bonus verification
  bonus_predicted_rs: number | null;
  bonus_predicted_rounded_2: number | null;
  bonus_abs_diff_rs: number | null;
  bonus_exact_within_0_01: boolean | null;
  // Rights subscription solve
  rights_R_forward: number | null;
  rights_R_reverse: number | null;
  rights_sub_forward: number | null;
  rights_sub_reverse: number | null;
  // Cash-only reference test
  cash_adjusted_equals_prev: boolean | null;
  cash_prev_minus_adjusted_rs: number | null;
  cash_implied_face_value: number | null;
}

function toFiniteNumber(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/,/g, '').trim();
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function round(n: number | null, digits = 2): number | null {
  if (n === null || !Number.isFinite(n)) return null;
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

function quantile(values: number[], q: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function stripHtmlPreserveText(raw: string): string {
  return raw
    .replace(/<[^>]*>/g, ' ')
    // Remove trailing truncated HTML tag emitted by upstream ShareHub payloads (e.g. "<span style=...")
    .replace(/<[^>]*$/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeIsoDate(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const m = raw.trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

const TAX_COVER_TOLERANCE = 0.005;
const FALLBACK_WINDOW_DAYS = 120;
const BONUS_MATCH_TOLERANCE = 1e-6;

function normalizeFiscalYear(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const m = trimmed.match(/\b(20\d{2})\s*\/\s*(\d{2,4})\b/);
  if (!m) return null;
  const start = m[1];
  const end = m[2].length === 2 ? `${start.slice(0, 2)}${m[2]}` : m[2];
  return `${start}/${end}`;
}

function daysBetweenIso(earlierIso: string, laterIso: string): number {
  const a = Date.parse(`${earlierIso}T00:00:00Z`);
  const b = Date.parse(`${laterIso}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

interface BonusCashJoinRow {
  notice_date: string | null;
  symbol: string | null;
  title_raw: string;
  text_plain: string;
  match_method: 'symbol_fiscal_year' | 'nearest_120d_prior' | 'unmatched';
  notice_fiscal_year: string | null;
  ledger_fiscal_year: string | null;
  ledger_announcement_date: string | null;
  days_before_notice: number | null;
  ledger_status: string | null;
  ledger_bonus_pct: number | null;
  ledger_cash_pct: number | null;
  notice_bonus_pct: number | null;
  previous_close_rs: number | null;
  adjusted_price_rs: number | null;
  bonus_pct_mismatch: boolean | null;
  tax_cover_ratio: number | null;
  is_tax_cover: boolean | null;
  group:
    | 'A_cash_zero_control'
    | 'B_tax_cover_uninformative'
    | 'C_genuine_cash_decisive'
    | 'EXCLUDED_BONUS_MISMATCH'
    | 'UNMATCHED'
    | 'MISSING_LEDGER_PCT'
    | null;
  bonus_only_pred: number | null;
  bonus_cash_pred: number | null;
  bonus_only_abs_diff_rs: number | null;
  bonus_cash_abs_diff_rs: number | null;
  fits_bonus_only: boolean | null;
  fits_bonus_cash: boolean | null;
}

// Named regex patterns for NEPSE "Price Adjusted" notice text (details HTML stripped, title fallback).
const RE_TITLE_MATCH = /price\s*adjusted|adjusted\s*price/i;
const RE_ADJUSTED_PRICE =
  /\badjusted\s*price\b[\s\S]*?\bis\s*(?:Rs\.?\s*)?(?<adjusted_price_rs>[\d,]+(?:\.\d+)?)/i;
const RE_PREV_CLOSE =
  /\bprevious\s+clos(?:ing|e)\s+price\s+of\s*Rs\.?\s*(?<previous_close_rs>[\d,]+(?:\.\d+)?)/i;
const RE_BONUS_PCT =
  /\bfor\s+(?<bonus_pct>[\d.]+)\s*%\s*bonus\b/i;
const RE_RIGHTS_PCT =
  /\bfor\s+(?<rights_pct>[\d.]+)\s*%\s*rights?\b/i;
const RE_RIGHT_SHARE_RATIO =
  /\b(?<right_share_ratio>\d+(?:\.\d+)?\s*:\s*\d+(?:\.\d+)?)\s*(?:rights?\s*shares?)?\b/i;
const RE_CASH_PCT =
  /\bfor\s+(?<cash_pct>[\d.]+)\s*%\s*cash\b/i;

function parseRightsRatioString(raw: string | null): { existing: number; added: number } | null {
  if (!raw) return null;
  const m = raw.match(/^(?<existing>\d+(?:\.\d+)?)\s*:\s*(?<added>\d+(?:\.\d+)?)$/);
  if (!m?.groups) return null;
  const existing = Number(m.groups.existing);
  const added = Number(m.groups.added);
  if (!Number.isFinite(existing) || !Number.isFinite(added) || existing <= 0 || added <= 0) {
    return null;
  }
  return { existing, added };
}

function summarizeNumbers(vals: number[], digits = 4) {
  if (vals.length === 0) {
    return {
      n: 0,
      min: null,
      p25: null,
      median: null,
      p75: null,
      max: null,
      within_rs1_of_multiple_of_10: 0,
      within_rs1_of_100: 0,
    };
  }
  return {
    n: vals.length,
    min: round(Math.min(...vals), digits),
    p25: round(quantile(vals, 0.25), digits),
    median: round(quantile(vals, 0.5), digits),
    p75: round(quantile(vals, 0.75), digits),
    max: round(Math.max(...vals), digits),
    within_rs1_of_multiple_of_10: vals.filter(
      (v) => Math.abs(v - Math.round(v / 10) * 10) <= 1.0,
    ).length,
    within_rs1_of_100: vals.filter((v) => Math.abs(v - 100) <= 1.0).length,
  };
}

function main(): void {
  if (!existsSync(CALENDAR_PATH)) {
    throw new Error(`Missing required read-only input: ${CALENDAR_PATH}`);
  }
  const cal = JSON.parse(readFileSync(CALENDAR_PATH, 'utf8')) as CalendarFile;
  const entries = Array.isArray(cal.entries) ? cal.entries : [];

  const matched = entries.filter((e) => RE_TITLE_MATCH.test(e.title ?? ''));

  const parsed: ParsedNotice[] = matched.map((e) => {
    const titleRaw = e.title ?? '';
    const detailsRaw = e.details ?? '';
    const detailsPlain = stripHtmlPreserveText(detailsRaw);
    const combinedPlain = detailsPlain ? `${detailsPlain}` : stripHtmlPreserveText(titleRaw);

    const adjMatch =
      detailsPlain.match(RE_ADJUSTED_PRICE) ?? titleRaw.match(RE_ADJUSTED_PRICE);
    const prevMatch =
      detailsPlain.match(RE_PREV_CLOSE) ?? titleRaw.match(RE_PREV_CLOSE);
    const bonusMatch =
      detailsPlain.match(RE_BONUS_PCT) ?? titleRaw.match(RE_BONUS_PCT);
    const rightsPctMatch =
      detailsPlain.match(RE_RIGHTS_PCT) ?? titleRaw.match(RE_RIGHTS_PCT);
    const cashMatch =
      detailsPlain.match(RE_CASH_PCT) ?? titleRaw.match(RE_CASH_PCT);
    // Only capture colon ratio when notice explicitly mentions "right" so timestamps/times are never misread.
    const ratioMatch = /right/i.test(combinedPlain)
      ? combinedPlain.match(RE_RIGHT_SHARE_RATIO)
      : null;

    const adjustedPrice = toFiniteNumber(adjMatch?.groups?.adjusted_price_rs);
    const prevClose = toFiniteNumber(prevMatch?.groups?.previous_close_rs);
    const bonusPct = toFiniteNumber(bonusMatch?.groups?.bonus_pct);
    const rightsPct = toFiniteNumber(rightsPctMatch?.groups?.rights_pct);
    const rightShareRatio = ratioMatch?.groups?.right_share_ratio?.replace(/\s+/g, '') ?? null;
    const cashPct = toFiniteNumber(cashMatch?.groups?.cash_pct);

    const hasBonus = bonusPct !== null;
    const hasRights = rightsPct !== null || rightShareRatio !== null;
    const hasCash = cashPct !== null;
    const typeCount = [hasBonus, hasRights, hasCash].filter(Boolean).length;

    let noticeKind: ParsedNotice['notice_kind'] = 'UNPARSED_NO_RS';
    if (adjustedPrice === null || prevClose === null) {
      noticeKind = 'UNPARSED_NO_RS';
    } else if (typeCount > 1) {
      noticeKind = 'MULTI';
    } else if (hasBonus) {
      noticeKind = 'BONUS';
    } else if (hasRights) {
      noticeKind = 'RIGHTS';
    } else if (hasCash) {
      noticeKind = 'CASH_ONLY';
    } else {
      noticeKind = 'UNSPECIFIED_PCT';
    }

    // Bonus formula test
    let bonusPredicted: number | null = null;
    let bonusPredRounded2: number | null = null;
    let bonusAbsDiff: number | null = null;
    let bonusExact: boolean | null = null;
    if (hasBonus && bonusPct! >= 0 && prevClose !== null && adjustedPrice !== null) {
      bonusPredicted = prevClose / (1 + bonusPct! / 100);
      bonusPredRounded2 = round(bonusPredicted, 2)!;
      bonusAbsDiff = round(Math.abs(bonusPredRounded2 - adjustedPrice), 4)!;
      bonusExact = bonusAbsDiff <= EXACT_TOLERANCE_RS;
    }

    // Rights subscription solve: sub = (adjusted * (1 + R) - prev) / R
    let rightsRFwd: number | null = null;
    let rightsRRev: number | null = null;
    let rightsSubFwd: number | null = null;
    let rightsSubRev: number | null = null;
    if (hasRights && adjustedPrice !== null && prevClose !== null) {
      if (rightsPct !== null && rightsPct > 0) {
        rightsRFwd = rightsPct / 100;
        rightsRRev = 100 / rightsPct;
      } else {
        const parsedRatio = parseRightsRatioString(rightShareRatio);
        if (parsedRatio) {
          rightsRFwd = parsedRatio.added / parsedRatio.existing;
          rightsRRev = parsedRatio.existing / parsedRatio.added;
        }
      }
      if (rightsRFwd !== null && rightsRFwd > 0) {
        rightsSubFwd = round((adjustedPrice * (1 + rightsRFwd) - prevClose) / rightsRFwd, 4);
      }
      if (rightsRRev !== null && rightsRRev > 0) {
        rightsSubRev = round((adjustedPrice * (1 + rightsRRev) - prevClose) / rightsRRev, 4);
      }
    }

    // Cash-only reference test (zero bonus stated)
    let cashEqPrev: boolean | null = null;
    let cashDiff: number | null = null;
    let cashImpliedFv: number | null = null;
    if (hasCash && !hasBonus && adjustedPrice !== null && prevClose !== null) {
      cashDiff = round(prevClose - adjustedPrice, 4)!;
      cashEqPrev = Math.abs(cashDiff) <= EXACT_TOLERANCE_RS;
      if (cashPct! > 0) {
        cashImpliedFv = round((cashDiff * 100) / cashPct!, 4);
      }
    }

    const date = normalizeIsoDate(e.date ?? e.announced_at);
    return {
      date,
      year: date ? date.slice(0, 4) : null,
      symbol: typeof e.symbol === 'string' && e.symbol.trim() ? e.symbol.trim().toUpperCase() : null,
      event_type: e.event_type ?? null,
      source_url: e.source_url ?? null,
      raw_sha256: e.raw_sha256 ?? null,
      title_raw: titleRaw,
      details_raw: detailsRaw,
      text_plain: detailsPlain,
      adjusted_price_rs: adjustedPrice,
      previous_close_rs: prevClose,
      bonus_pct: bonusPct,
      rights_pct: rightsPct,
      right_share_ratio: rightShareRatio,
      cash_pct: cashPct,
      notice_kind: noticeKind,
      bonus_predicted_rs: round(bonusPredicted, 6),
      bonus_predicted_rounded_2: bonusPredRounded2,
      bonus_abs_diff_rs: bonusAbsDiff,
      bonus_exact_within_0_01: bonusExact,
      rights_R_forward: round(rightsRFwd, 8),
      rights_R_reverse: round(rightsRRev, 8),
      rights_sub_forward: rightsSubFwd,
      rights_sub_reverse: rightsSubRev,
      cash_adjusted_equals_prev: cashEqPrev,
      cash_prev_minus_adjusted_rs: cashDiff,
      cash_implied_face_value: cashImpliedFv,
    };
  });

  // Bonus summary
  const bonusRows = parsed.filter(
    (r) => r.notice_kind === 'BONUS' && r.bonus_exact_within_0_01 !== null,
  );
  const bonusExactRows = bonusRows.filter((r) => r.bonus_exact_within_0_01 === true);
  const bonusNonExactRows = bonusRows.filter((r) => r.bonus_exact_within_0_01 === false);

  // Rights summary
  const rightsRows = parsed.filter(
    (r) => r.notice_kind === 'RIGHTS' && r.rights_sub_forward !== null && r.rights_sub_reverse !== null,
  );
  const rightsFwdSummary = summarizeNumbers(rightsRows.map((r) => r.rights_sub_forward!));
  const rightsRevSummary = summarizeNumbers(rightsRows.map((r) => r.rights_sub_reverse!));
  const rightsDirection =
    rightsFwdSummary.within_rs1_of_multiple_of_10 > rightsRevSummary.within_rs1_of_multiple_of_10
      ? 'FORWARD (R = rights_pct / 100)'
      : rightsRevSummary.within_rs1_of_multiple_of_10 > rightsFwdSummary.within_rs1_of_multiple_of_10
        ? 'REVERSE (R = 100 / rights_pct)'
        : 'TIED';

  // Cash-only summary
  const cashRows = parsed.filter((r) => r.notice_kind === 'CASH_ONLY');
  const cashEqPrevCount = cashRows.filter((r) => r.cash_adjusted_equals_prev === true).length;
  const cashLowerCount = cashRows.filter((r) => (r.cash_prev_minus_adjusted_rs ?? 0) > EXACT_TOLERANCE_RS).length;
  const cashFvSummary = summarizeNumbers(
    cashRows.map((r) => r.cash_implied_face_value).filter((v): v is number => v !== null && Number.isFinite(v)),
  );

  // Date span and per-year counts
  const allDates = parsed.map((r) => r.date).filter((d): d is string => d !== null).sort();
  const parsedWithRsDates = parsed
    .filter((r) => r.adjusted_price_rs !== null && r.previous_close_rs !== null && r.date !== null)
    .map((r) => r.date!)
    .sort();
  const countByYear = (dates: string[]) => {
    const out: Record<string, number> = {};
    for (const d of dates) {
      const y = d.slice(0, 4);
      out[y] = (out[y] ?? 0) + 1;
    }
    return out;
  };
  const countByKind: Record<string, number> = {};
  for (const r of parsed) {
    countByKind[r.notice_kind] = (countByKind[r.notice_kind] ?? 0) + 1;
  }

  // TRIAL-0009: Join the 171 parsed BONUS notices to corporate-actions.json dividend_announcement entries.
  const divBySymbol = new Map<string, Array<{
    symbol: string;
    date: string;
    fiscal_year: string | null;
    fy_norm: string | null;
    bonus_pct: number | null;
    cash_pct: number | null;
    status: string | null;
  }>>();
  for (const e of entries) {
    if (e.event_type !== 'dividend_announcement') continue;
    const sym = typeof e.symbol === 'string' && e.symbol.trim() ? e.symbol.trim().toUpperCase() : null;
    const dt = normalizeIsoDate(e.date ?? e.announced_at);
    if (!sym || !dt) continue;
    const arr = divBySymbol.get(sym) ?? [];
    arr.push({
      symbol: sym,
      date: dt,
      fiscal_year: typeof e.fiscal_year === 'string' ? e.fiscal_year : null,
      fy_norm: normalizeFiscalYear(e.fiscal_year),
      bonus_pct: typeof e.bonus_pct === 'number' && Number.isFinite(e.bonus_pct) ? e.bonus_pct : null,
      cash_pct: typeof e.cash_pct === 'number' && Number.isFinite(e.cash_pct) ? e.cash_pct : null,
      status: typeof e.status === 'string' ? e.status : (typeof e.source_status === 'string' ? e.source_status : null),
    });
    divBySymbol.set(sym, arr);
  }
  for (const arr of divBySymbol.values()) {
    arr.sort((a, b) => b.date.localeCompare(a.date));
  }

  const joinedBonusRows: BonusCashJoinRow[] = bonusRows.map((n) => {
    const noticeFy = normalizeFiscalYear(n.text_plain) ?? normalizeFiscalYear(n.title_raw);
    const candidates = n.symbol ? (divBySymbol.get(n.symbol) ?? []) : [];

    let matchedDiv: (typeof candidates)[number] | null = null;
    let matchMethod: BonusCashJoinRow['match_method'] = 'unmatched';
    let daysBefore: number | null = null;

    if (noticeFy) {
      const fyMatches = candidates.filter((c) => c.fy_norm === noticeFy);
      if (fyMatches.length > 0) {
        // Prefer latest announcement on or before notice date if multiple exist for same FY.
        const priorFy = n.date ? fyMatches.filter((c) => c.date <= n.date!) : fyMatches;
        matchedDiv = priorFy[0] ?? fyMatches[0];
        matchMethod = 'symbol_fiscal_year';
        daysBefore = n.date ? daysBetweenIso(matchedDiv.date, n.date) : null;
      }
    }

    if (!matchedDiv && n.date) {
      const priorWindow = candidates
        .map((c) => ({ c, days: daysBetweenIso(c.date, n.date!) }))
        .filter((x) => x.days >= 0 && x.days <= FALLBACK_WINDOW_DAYS)
        .sort((a, b) => a.days - b.days);
      if (priorWindow.length > 0) {
        matchedDiv = priorWindow[0].c;
        matchMethod = 'nearest_120d_prior';
        daysBefore = priorWindow[0].days;
      }
    }

    if (!matchedDiv) {
      return {
        notice_date: n.date,
        symbol: n.symbol,
        title_raw: n.title_raw,
        text_plain: n.text_plain,
        match_method: 'unmatched',
        notice_fiscal_year: noticeFy,
        ledger_fiscal_year: null,
        ledger_announcement_date: null,
        days_before_notice: null,
        ledger_status: null,
        ledger_bonus_pct: null,
        ledger_cash_pct: null,
        notice_bonus_pct: n.bonus_pct,
        previous_close_rs: n.previous_close_rs,
        adjusted_price_rs: n.adjusted_price_rs,
        bonus_pct_mismatch: null,
        tax_cover_ratio: null,
        is_tax_cover: null,
        group: 'UNMATCHED',
        bonus_only_pred: null,
        bonus_cash_pred: null,
        bonus_only_abs_diff_rs: null,
        bonus_cash_abs_diff_rs: null,
        fits_bonus_only: null,
        fits_bonus_cash: null,
      };
    }

    const ledgerBonus = matchedDiv.bonus_pct;
    const ledgerCash = matchedDiv.cash_pct;
    const noticeBonus = n.bonus_pct;
    const prev = n.previous_close_rs;
    const adj = n.adjusted_price_rs;

    const bonusMismatch =
      ledgerBonus !== null && noticeBonus !== null
        ? Math.abs(noticeBonus - ledgerBonus) > BONUS_MATCH_TOLERANCE
        : null;

    const bonusOnlyPred =
      prev !== null && noticeBonus !== null
        ? round(prev / (1 + noticeBonus / 100), 2)
        : null;
    const bonusCashPred =
      prev !== null && noticeBonus !== null && ledgerCash !== null
        ? round((prev - ledgerCash) / (1 + noticeBonus / 100), 2)
        : null;
    const bonusOnlyDiff =
      bonusOnlyPred !== null && adj !== null
        ? round(Math.abs(bonusOnlyPred - adj), 4)
        : null;
    const bonusCashDiff =
      bonusCashPred !== null && adj !== null
        ? round(Math.abs(bonusCashPred - adj), 4)
        : null;
    const fitsBonusOnly =
      bonusOnlyDiff !== null ? bonusOnlyDiff <= EXACT_TOLERANCE_RS : null;
    const fitsBonusCash =
      bonusCashDiff !== null ? bonusCashDiff <= EXACT_TOLERANCE_RS : null;

    const taxCoverRatio =
      ledgerBonus !== null && ledgerBonus > 0 && ledgerCash !== null && ledgerCash > 0
        ? round((ledgerCash * 19) / ledgerBonus, 6)
        : null;
    const isTaxCover =
      ledgerBonus !== null && ledgerBonus > 0 && ledgerCash !== null && ledgerCash > 0
        ? Math.abs(ledgerCash - ledgerBonus / 19) <= TAX_COVER_TOLERANCE
        : false;

    let group: BonusCashJoinRow['group'] = null;
    if (bonusMismatch === true) {
      group = 'EXCLUDED_BONUS_MISMATCH';
    } else if (ledgerBonus === null || ledgerCash === null) {
      group = 'MISSING_LEDGER_PCT';
    } else if (ledgerCash === 0) {
      group = 'A_cash_zero_control';
    } else if (isTaxCover) {
      group = 'B_tax_cover_uninformative';
    } else {
      group = 'C_genuine_cash_decisive';
    }

    return {
      notice_date: n.date,
      symbol: n.symbol,
      title_raw: n.title_raw,
      text_plain: n.text_plain,
      match_method: matchMethod,
      notice_fiscal_year: noticeFy,
      ledger_fiscal_year: matchedDiv.fiscal_year,
      ledger_announcement_date: matchedDiv.date,
      days_before_notice: daysBefore,
      ledger_status: matchedDiv.status,
      ledger_bonus_pct: ledgerBonus,
      ledger_cash_pct: ledgerCash,
      notice_bonus_pct: noticeBonus,
      previous_close_rs: prev,
      adjusted_price_rs: adj,
      bonus_pct_mismatch: bonusMismatch,
      tax_cover_ratio: taxCoverRatio,
      is_tax_cover: isTaxCover,
      group,
      bonus_only_pred: bonusOnlyPred,
      bonus_cash_pred: bonusCashPred,
      bonus_only_abs_diff_rs: bonusOnlyDiff,
      bonus_cash_abs_diff_rs: bonusCashDiff,
      fits_bonus_only: fitsBonusOnly,
      fits_bonus_cash: fitsBonusCash,
    };
  });

  const summarizeJoinGroup = (rows: BonusCashJoinRow[]) => ({
    n: rows.length,
    fits_bonus_only: rows.filter((r) => r.fits_bonus_only === true).length,
    fits_bonus_cash: rows.filter((r) => r.fits_bonus_cash === true).length,
    fits_both: rows.filter((r) => r.fits_bonus_only === true && r.fits_bonus_cash === true).length,
    fits_neither: rows.filter((r) => r.fits_bonus_only === false && r.fits_bonus_cash === false).length,
  });

  const groupARows = joinedBonusRows.filter((r) => r.group === 'A_cash_zero_control');
  const groupBRows = joinedBonusRows.filter((r) => r.group === 'B_tax_cover_uninformative');
  const groupCRows = joinedBonusRows.filter((r) => r.group === 'C_genuine_cash_decisive');
  const mismatchRows = joinedBonusRows.filter((r) => r.group === 'EXCLUDED_BONUS_MISMATCH');
  const unmatchedRows = joinedBonusRows.filter((r) => r.group === 'UNMATCHED');
  const missingPctRows = joinedBonusRows.filter((r) => r.group === 'MISSING_LEDGER_PCT');

  const groupASummary = summarizeJoinGroup(groupARows);
  const groupBSummary = summarizeJoinGroup(groupBRows);
  const groupCSummary = summarizeJoinGroup(groupCRows);

  let equityCashVerdict: string;
  if (groupCSummary.n < 10) {
    equityCashVerdict = 'INCONCLUSIVE (Group C n < 10)';
  } else if (groupCSummary.fits_bonus_only === groupCSummary.n && groupCSummary.fits_bonus_cash === 0) {
    equityCashVerdict = 'CONFIRMED_BONUS_ONLY_CASH_NOT_SUBTRACTED';
  } else if (groupCSummary.fits_bonus_cash === groupCSummary.n && groupCSummary.fits_bonus_only === 0) {
    equityCashVerdict = 'CONFIRMED_BONUS_PLUS_CASH_SUBTRACTED';
  } else {
    equityCashVerdict = 'MIXED_OR_INCONCLUSIVE';
  }

  const matchMethodCounts: Record<string, number> = {};
  for (const r of joinedBonusRows) {
    matchMethodCounts[r.match_method] = (matchMethodCounts[r.match_method] ?? 0) + 1;
  }

  const report = {
    schema_version: '1.1',
    generated_at: new Date().toISOString(),
    trial_id: 'TRIAL-0009',
    prior_trial_id: 'TRIAL-0008',
    evidence_tier: 'SOURCE_CONFIRMED',
    evidence_tier_note: 'NEPSE notice text accessed via ShareHub API (not official nepalstock.com host).',
    config_modified: false,
    read_only_source: CALENDAR_PATH,
    source_calendar_entry_count: entries.length,
    title_regex: '/price\\s*adjusted|adjusted\\s*price/i',
    matched_notice_count: matched.length,
    counts_by_kind: countByKind,
    date_span_all_matched: {
      first_date: allDates[0] ?? null,
      last_date: allDates[allDates.length - 1] ?? null,
      counts_by_year: countByYear(allDates),
    },
    date_span_parsed_with_rs: {
      count: parsedWithRsDates.length,
      first_date: parsedWithRsDates[0] ?? null,
      last_date: parsedWithRsDates[parsedWithRsDates.length - 1] ?? null,
      counts_by_year: countByYear(parsedWithRsDates),
    },
    bonus_formula_test: {
      formula: 'predicted = previous_close_rs / (1 + bonus_pct / 100); exact = |round(predicted, 2) - adjusted_price_rs| <= 0.01',
      tolerance_rs: EXACT_TOLERANCE_RS,
      n_parsed: bonusRows.length,
      n_exact: bonusExactRows.length,
      n_non_exact: bonusNonExactRows.length,
      exact_rate: bonusRows.length > 0 ? round(bonusExactRows.length / bonusRows.length, 6) : null,
      non_exact_rows: bonusNonExactRows.map((r) => ({
        date: r.date,
        symbol: r.symbol,
        title_raw: r.title_raw,
        text_plain: r.text_plain,
        previous_close_rs: r.previous_close_rs,
        bonus_pct: r.bonus_pct,
        adjusted_price_rs: r.adjusted_price_rs,
        predicted_rs: r.bonus_predicted_rs,
        predicted_rounded_2: r.bonus_predicted_rounded_2,
        abs_diff_rs: r.bonus_abs_diff_rs,
      })),
    },
    rights_subscription_solve: {
      formula: 'sub = (adjusted_price_rs * (1 + R) - previous_close_rs) / R',
      n_parsed: rightsRows.length,
      clustering_direction: rightsDirection,
      forward_R_rights_pct_over_100: rightsFwdSummary,
      reverse_R_100_over_rights_pct: rightsRevSummary,
      rows: rightsRows.map((r) => ({
        date: r.date,
        symbol: r.symbol,
        title_raw: r.title_raw,
        text_plain: r.text_plain,
        previous_close_rs: r.previous_close_rs,
        adjusted_price_rs: r.adjusted_price_rs,
        rights_pct: r.rights_pct,
        right_share_ratio: r.right_share_ratio,
        R_forward: r.rights_R_forward,
        R_reverse: r.rights_R_reverse,
        sub_forward: r.rights_sub_forward,
        sub_reverse: r.rights_sub_reverse,
      })),
    },
    cash_only_reference_test: {
      description: 'Notices mentioning CASH with no bonus stated. Tests adjusted_price_rs == previous_close_rs and reports implied face_value = (prev - adjusted) * 100 / cash_pct without assuming Rs 100.',
      n_parsed: cashRows.length,
      adjusted_equals_prev_count: cashEqPrevCount,
      adjusted_lower_than_prev_count: cashLowerCount,
      implied_face_value_summary: cashFvSummary,
      rows: cashRows.map((r) => ({
        date: r.date,
        symbol: r.symbol,
        title_raw: r.title_raw,
        text_plain: r.text_plain,
        previous_close_rs: r.previous_close_rs,
        adjusted_price_rs: r.adjusted_price_rs,
        cash_pct: r.cash_pct,
        adjusted_equals_prev: r.cash_adjusted_equals_prev,
        prev_minus_adjusted_rs: r.cash_prev_minus_adjusted_rs,
        implied_face_value: r.cash_implied_face_value,
      })),
    },
    unspecified_pct_rows: parsed
      .filter((r) => r.notice_kind === 'UNSPECIFIED_PCT')
      .map((r) => ({
        date: r.date,
        symbol: r.symbol,
        title_raw: r.title_raw,
        text_plain: r.text_plain,
        previous_close_rs: r.previous_close_rs,
        adjusted_price_rs: r.adjusted_price_rs,
      })),
    bonus_ledger_cash_test: {
      trial_id: 'TRIAL-0009',
      evidence_tier: 'SOURCE_CONFIRMED',
      evidence_tier_note: 'NEPSE notice text accessed via ShareHub API (not official nepalstock.com host).',
      join_rule: 'symbol AND fiscal_year when notice states fiscal_year; fallback to nearest dividend_announcement within 120 days on/before notice date.',
      fallback_window_days: FALLBACK_WINDOW_DAYS,
      tax_cover_rule: 'is_tax_cover = (ledger_bonus_pct > 0 && ledger_cash_pct > 0 && |ledger_cash_pct - ledger_bonus_pct / 19| <= 0.005)',
      tax_cover_tolerance: TAX_COVER_TOLERANCE,
      formulas: {
        bonus_only_pred: 'round(previous_close_rs / (1 + notice_bonus_pct / 100), 2)',
        bonus_cash_pred: 'round((previous_close_rs - ledger_cash_pct) / (1 + notice_bonus_pct / 100), 2)',
        tolerance_rs: EXACT_TOLERANCE_RS,
        note: 'ledger_cash_pct directly equals Rs per share only under Rs 100 face value (used strictly as the requested hypothesis formula).',
      },
      n_bonus_notices_total: bonusRows.length,
      match_method_counts: matchMethodCounts,
      n_unmatched: unmatchedRows.length,
      n_missing_ledger_pct: missingPctRows.length,
      n_excluded_bonus_pct_mismatch: mismatchRows.length,
      groups: {
        A_cash_zero_control: groupASummary,
        B_tax_cover_uninformative: groupBSummary,
        C_genuine_cash_decisive: groupCSummary,
      },
      verdict: equityCashVerdict,
      bonus_pct_mismatch_rows: mismatchRows,
      unmatched_rows: unmatchedRows.map((r) => ({
        notice_date: r.notice_date,
        symbol: r.symbol,
        notice_bonus_pct: r.notice_bonus_pct,
        text_plain: r.text_plain,
      })),
      missing_ledger_pct_rows: missingPctRows,
      group_C_rows: groupCSummary.n < 10 ? groupCRows : groupCRows,
      joined_rows: joinedBonusRows,
    },
    notices: parsed,
  };

  mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  writeFileSync(OUTPUT_PATH, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  console.log(
    JSON.stringify(
      {
        output_file: OUTPUT_PATH,
        trial_id: report.trial_id,
        evidence_tier: report.evidence_tier,
        matched_notice_count: report.matched_notice_count,
        counts_by_kind: report.counts_by_kind,
        bonus_ledger_cash_test: {
          n_bonus_notices_total: report.bonus_ledger_cash_test.n_bonus_notices_total,
          match_method_counts: report.bonus_ledger_cash_test.match_method_counts,
          n_unmatched: report.bonus_ledger_cash_test.n_unmatched,
          n_missing_ledger_pct: report.bonus_ledger_cash_test.n_missing_ledger_pct,
          n_excluded_bonus_pct_mismatch: report.bonus_ledger_cash_test.n_excluded_bonus_pct_mismatch,
          groups: report.bonus_ledger_cash_test.groups,
          verdict: report.bonus_ledger_cash_test.verdict,
          bonus_pct_mismatch_rows: report.bonus_ledger_cash_test.bonus_pct_mismatch_rows.map((r) => ({
            notice_date: r.notice_date,
            symbol: r.symbol,
            match_method: r.match_method,
            ledger_fiscal_year: r.ledger_fiscal_year,
            ledger_announcement_date: r.ledger_announcement_date,
            ledger_bonus_pct: r.ledger_bonus_pct,
            ledger_cash_pct: r.ledger_cash_pct,
            notice_bonus_pct: r.notice_bonus_pct,
            previous_close_rs: r.previous_close_rs,
            adjusted_price_rs: r.adjusted_price_rs,
            fits_bonus_only: r.fits_bonus_only,
            fits_bonus_cash: r.fits_bonus_cash,
          })),
          group_C_rows: report.bonus_ledger_cash_test.group_C_rows.map((r) => ({
            notice_date: r.notice_date,
            symbol: r.symbol,
            match_method: r.match_method,
            ledger_fiscal_year: r.ledger_fiscal_year,
            ledger_announcement_date: r.ledger_announcement_date,
            days_before_notice: r.days_before_notice,
            ledger_bonus_pct: r.ledger_bonus_pct,
            ledger_cash_pct: r.ledger_cash_pct,
            notice_bonus_pct: r.notice_bonus_pct,
            previous_close_rs: r.previous_close_rs,
            adjusted_price_rs: r.adjusted_price_rs,
            bonus_only_pred: r.bonus_only_pred,
            bonus_cash_pred: r.bonus_cash_pred,
            fits_bonus_only: r.fits_bonus_only,
            fits_bonus_cash: r.fits_bonus_cash,
          })),
        },
      },
      null,
      2,
    ),
  );
}

main();
