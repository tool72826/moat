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

  const report = {
    schema_version: '1.0',
    generated_at: new Date().toISOString(),
    trial_id: 'TRIAL-0008',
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
    notices: parsed,
  };

  mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  writeFileSync(OUTPUT_PATH, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  console.log(
    JSON.stringify(
      {
        output_file: OUTPUT_PATH,
        evidence_tier: report.evidence_tier,
        matched_notice_count: report.matched_notice_count,
        counts_by_kind: report.counts_by_kind,
        date_span_all_matched: report.date_span_all_matched,
        date_span_parsed_with_rs: report.date_span_parsed_with_rs,
        bonus_formula_test: report.bonus_formula_test,
        rights_subscription_solve: {
          n_parsed: report.rights_subscription_solve.n_parsed,
          clustering_direction: report.rights_subscription_solve.clustering_direction,
          forward: report.rights_subscription_solve.forward_R_rights_pct_over_100,
          reverse: report.rights_subscription_solve.reverse_R_100_over_rights_pct,
        },
        cash_only_reference_test: {
          n_parsed: report.cash_only_reference_test.n_parsed,
          adjusted_equals_prev_count: report.cash_only_reference_test.adjusted_equals_prev_count,
          adjusted_lower_than_prev_count: report.cash_only_reference_test.adjusted_lower_than_prev_count,
          implied_face_value_summary: report.cash_only_reference_test.implied_face_value_summary,
        },
        unspecified_pct_rows: report.unspecified_pct_rows,
      },
      null,
      2,
    ),
  );
}

main();
