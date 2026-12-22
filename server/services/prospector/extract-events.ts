/**
 * DETERMINISTIC EVENT EXTRACTOR (Phase 1)
 * ------------------------------------------------------------------
 * Turns the NEPSE company-news corpus into ontology events with ZERO
 * LLM, ZERO randomness, ZERO lookups — same input, same output,
 * forever. Backtests replay the exact same grammar, which is why the
 * grammar is measured, not guessed:
 *
 *   newsBody is a key-value block:
 *     "Annual General Meeting of NABIL
 *      Fiscal Year: 2082-2083
 *      AGM Type: AGM
 *      AGM Date: 08/10/2026
 *      AGM No: 42
 *      Book Close Date: 30/09/2026
 *      Cash Dividend: 10.8%
 *      Bonus Shares: 5%"
 *
 *   Date-format measurements over the live corpus (9,190 rows,
 *   3,978 date lines): 2,525 lines force M/D/Y (day>12 in the second
 *   slot), 146 force D/M/Y (day>12 in the first slot) — the exchange
 *   mixes both. Disambiguation, in order:
 *     1. per-row format vote from unambiguous lines;
 *     2. per-line: the interpretation consistent with publishedDate;
 *     3. M/D/Y default (dominant 95%).
 *
 * Every extracted event still passes the Phase 0 CorporateEvent
 * contract; failures are quarantined WITH reasons, never dropped.
 */

import { createHash } from 'node:crypto';
import { resolveEventType, type OntologyCode } from '../engine-core/ontology';
import { validateCorporateEvent, type CorporateEvent } from '../engine-core/contracts';
import type { CompanyNewsRow, ExchangeMessage } from './types';

/* ---------------- key-value grammar --------------------------------------- */

/** HTML/CSS noise tokens seen in a few rich-text bodies (measured: mso-*,
 *  font-family, line-height … ≈ 94-86 hits). Filtered before KV matching. */
const NOISE_RE =
  /(mso-|font-|margin|text-indent|text-align|text-autospace|color\s*:|background|line-height|letter-spacing|word-spacing|white-space|vertical-align|border|padding|orphans|widows|width|style\s*=|<\w|&nbsp)/i;

const KV_RE = /^([A-Za-z][A-Za-z0-9 .\/&()'\-]{0,40}?)[\s\u00a0]*:[\s\u00a0]*(.+?)\s*$/;

/** Canonical key aliases, lowercased and space-collapsed. Corpus-measured. */
const KEY_ALIASES: Record<string, string> = {
  'fiscal year': 'fiscalYear',
  'agm date': 'agmDate',
  'agm type': 'agmType',
  'agm no': 'agmNo',
  'agm number': 'agmNo',
  'egm date': 'egmDate',
  'book close date': 'bookCloseDate',
  'right book close date': 'rightBookCloseDate',
  'cash dividend': 'cashDividendPct',
  'bonus shares': 'bonusPct',
  'bonus share': 'bonusPct',
  'bonus': 'bonusPct',
  'right shares': 'rightPct',
  'right share': 'rightPct',
};

export interface ParsedFields {
  fiscalYear?: string;
  agmDate?: string;      // normalized YYYY-MM-DD
  agmType?: string;
  agmNo?: string;
  egmDate?: string;
  bookCloseDate?: string;
  rightBookCloseDate?: string;
  cashDividendPct?: number;
  bonusPct?: number;
  rightPct?: number;
}

/** A date line as seen in the wild: "AGM Date: 08/10/2026". */
interface RawDateLine {
  key: string;           // canonical field name
  a: number;             // first numeric component
  b: number;             // second numeric component
  y: number;
  raw: string;
}

/* ---------------- date parsing (measured mixed-format) --------------------- */

function normKey(k: string): string {
  return k.toLowerCase().replace(/\s+/g, ' ').trim();
}

function asIso(y: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const iso = `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const [yy, mm, dd] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(yy, mm - 1, dd));
  if (dt.getUTCFullYear() !== yy || dt.getUTCMonth() !== mm - 1 || dt.getUTCDate() !== dd) return null;
  return iso;
}

/**
 * Parse all date lines of one news row.
 * Row-format inference: if any line has b>12 the row is M/D/Y; if any
 * line has a>12 the row is D/M/Y. When both vote, majority of forced
 * lines wins (tie → M/D/Y). Lines that are valid only under one
 * interpretation resolve themselves; the rest use the row format and
 * fall back to the other interpretation when the row format is invalid
 * for them.
 */
export function parseRowDates(lines: RawDateLine[], publishedDate: string): Map<string, string> {
  const out = new Map<string, string>();

  let mdyForced = 0;
  let dmyForced = 0;
  for (const l of lines) {
    if (l.b > 12 && l.a <= 12) mdyForced++;
    else if (l.a > 12 && l.b <= 12) dmyForced++;
  }
  const rowFormat: 'MDY' | 'DMY' = dmyForced > mdyForced ? 'DMY' : 'MDY';

  for (const l of lines) {
    const mdDate = asIso(l.y, l.a, l.b);   // month=a, day=b
    const dmDate = asIso(l.y, l.b, l.a);   // day=a, month=b
    let chosen: string | null = null;

    if (l.a > 12 && l.b <= 12) {
      chosen = dmDate;                       // forced D/M
    } else if (l.b > 12 && l.a <= 12) {
      chosen = mdDate;                       // forced M/D
    } else if (mdDate && dmDate) {
      // ambiguous: prefer the row format if it fits publication sanity,
      // else the interpretation consistent with publication, else MDY.
      const rowChoice = rowFormat === 'MDY' ? mdDate : dmDate;
      const other = rowFormat === 'MDY' ? dmDate : mdDate;
      chosen = rowChoice >= publishedDate ? rowChoice : other >= publishedDate ? other : rowChoice;
    } else {
      chosen = mdDate ?? dmDate;
    }

    if (chosen) out.set(l.key, chosen);
  }
  return out;
}

function pctValue(raw: string): number | undefined {
  const m = raw.match(/(-?\d+(?:\.\d+)?)\s*%?/);
  if (!m) return undefined;
  const v = Number(m[1]);
  return Number.isFinite(v) ? v : undefined;
}

/** Parse the key-value body of a news row into canonical fields. */
export function parseNewsBody(body: string, publishedDate: string): { fields: ParsedFields; stats: { mdyForced: number; dmyForced: number; ambiguous: number } } {
  const fields: ParsedFields = {};
  const dateLines: RawDateLine[] = [];
  let mdyForced = 0, dmyForced = 0, ambiguous = 0;

  for (const lineRaw of String(body ?? '').split(/\r?\n/)) {
    const line = lineRaw.trim();
    if (!line || NOISE_RE.test(line)) continue;
    const m = KV_RE.exec(line);
    if (!m) continue;
    const canonical = KEY_ALIASES[normKey(m[1])];
    if (!canonical) continue;
    const value = m[2].trim();

    const dm = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (dm) {
      const a = Number(dm[1]), b = Number(dm[2]), y = Number(dm[3]);
      dateLines.push({ key: canonical, a, b, y, raw: value });
      if (b > 12 && a <= 12) mdyForced++;
      else if (a > 12 && b <= 12) dmyForced++;
      else ambiguous++;
      continue;
    }
    if (value.match(/^\d{4}-\d{2}-\d{2}/)) {
      (fields as Record<string, string>)[canonical] = value.slice(0, 10);
      continue;
    }
    if (/pct/i.test(canonical)) {
      const v = pctValue(value);
      if (v !== undefined) (fields as Record<string, number>)[canonical] = v;
      continue;
    }
    (fields as Record<string, string>)[canonical] = value;
  }

  const dates = parseRowDates(dateLines, publishedDate);
  for (const [k, v] of dates) (fields as Record<string, string>)[k] = v;

  return { fields, stats: { mdyForced, dmyForced, ambiguous } };
}

/* ---------------- event emission ------------------------------------------ */

function sha1(s: string): string {
  return createHash('sha1').update(s).digest('hex').slice(0, 16);
}

export type EventDraft = CorporateEvent;

export interface ExtractionOutcome {
  drafts: EventDraft[];
  unmatched: Array<{ newsId: number; symbol: string; headline: string; reason: string }>;
  dateStats: { rowsWithDates: number; mdyForced: number; dmyForced: number; ambiguous: number };
}

function eventBase(row: CompanyNewsRow, retrievedAt: string): Pick<CorporateEvent, 'symbol' | 'announcedAt' | 'source' | 'rawText'> {
  return {
    symbol: (row.symbol ?? '').toUpperCase() || null,
    announcedAt: String(row.publishedDate ?? '').slice(0, 10),
    source: {
      name: 'NEPSE company-news API',
      url: 'https://www.nepalstock.com/company-news',
      retrievedAt,
    },
    rawText: `${row.newsHeadline}\n${row.newsBody}`.slice(0, 2000),
  };
}

function buildEvent(
  newsId: number,
  code: OntologyCode,
  eventDate: string | null,
  fields: Record<string, number | string>,
  base: Pick<CorporateEvent, 'symbol' | 'announcedAt' | 'source' | 'rawText'>
): EventDraft {
  return {
    eventId: sha1(`${newsId}|${code}|${eventDate ?? ''}`),
    type: code,
    eventDate,
    effectiveAt: null,
    fields,
    ...base,
  };
}

/**
 * Extract ontology events from the company-news corpus.
 * A single news row typically announces a cluster: AGM date + book
 * closure + dividend percentages — each becomes its own typed event so
 * the backtest layer can measure them separately.
 */
export function extractEventsFromCompanyNews(
  rows: CompanyNewsRow[],
  retrievedAt: string
): ExtractionOutcome {
  const drafts: EventDraft[] = [];
  const unmatched: ExtractionOutcome['unmatched'] = [];
  const dateStats = { rowsWithDates: 0, mdyForced: 0, dmyForced: 0, ambiguous: 0 };

  for (const row of rows) {
    const publishedDate = String(row.publishedDate ?? '').slice(0, 10);
    const { fields, stats } = parseNewsBody(row.newsBody ?? '', publishedDate);
    if (fields.agmDate || fields.bookCloseDate || fields.egmDate || fields.rightBookCloseDate) {
      dateStats.rowsWithDates++;
      dateStats.mdyForced += stats.mdyForced;
      dateStats.dmyForced += stats.dmyForced;
      dateStats.ambiguous += stats.ambiguous;
    }

    const base = eventBase(row, retrievedAt);
    const fiscal: Record<string, string> = fields.fiscalYear ? { fiscalYear: fields.fiscalYear } : {};
    let emitted = false;

    if (fields.egmDate) {
      drafts.push(buildEvent(row.id, 'EGM', fields.egmDate, { ...fiscal, ...(fields.agmNo ? { agmNo: fields.agmNo } : {}) }, base));
      emitted = true;
    }
    if (fields.agmDate) {
      const evFields: Record<string, number | string> = { ...fiscal };
      if (fields.agmNo) evFields.agmNo = fields.agmNo;
      if (fields.agmType) evFields.agmType = fields.agmType;
      if (fields.cashDividendPct !== undefined) evFields.cashDividendPct = fields.cashDividendPct;
      if (fields.bonusPct !== undefined) evFields.bonusPct = fields.bonusPct;
      if (fields.bookCloseDate) evFields.bookCloseDate = fields.bookCloseDate;
      drafts.push(buildEvent(row.id, 'AGM', fields.agmDate, evFields, base));
      emitted = true;
    }
    if (fields.bookCloseDate) {
      const cause =
        fields.agmDate ? 'AGM' :
        fields.cashDividendPct !== undefined || fields.bonusPct !== undefined ? 'dividend' :
        fields.rightPct !== undefined || fields.rightBookCloseDate !== undefined ? 'rights' : 'other';
      const evFields: Record<string, number | string> = { ...fiscal, cause };
      if (fields.cashDividendPct !== undefined) evFields.cashDividendPct = fields.cashDividendPct;
      if (fields.bonusPct !== undefined) evFields.bonusPct = fields.bonusPct;
      if (fields.rightPct !== undefined) evFields.rightPct = fields.rightPct;
      drafts.push(buildEvent(row.id, 'BOOK_CLOSURE', fields.bookCloseDate, evFields, base));
      emitted = true;
    }
    if (fields.rightBookCloseDate) {
      drafts.push(buildEvent(
        row.id, 'RIGHT_ISSUE', fields.rightBookCloseDate,
        { ...fiscal, ...(fields.rightPct !== undefined ? { rightPct: fields.rightPct } : {}) },
        base
      ));
      emitted = true;
    }
    if (fields.cashDividendPct !== undefined && fields.cashDividendPct > 0) {
      drafts.push(buildEvent(row.id, 'DIVIDEND_CASH', null, { ...fiscal, pct: fields.cashDividendPct }, base));
      emitted = true;
    }
    if (fields.bonusPct !== undefined && fields.bonusPct > 0) {
      drafts.push(buildEvent(row.id, 'DIVIDEND_BONUS', null, { ...fiscal, pct: fields.bonusPct }, base));
      emitted = true;
    }
    if (fields.rightPct !== undefined && fields.rightPct > 0 && !fields.rightBookCloseDate) {
      drafts.push(buildEvent(row.id, 'RIGHT_ISSUE', null, { ...fiscal, pct: fields.rightPct }, base));
      emitted = true;
    }

    if (!emitted) {
      // No structured fields — resolve by ontology aliases on headline + first body line.
      const firstLine = String(row.newsBody ?? '').split('\n')[0] ?? '';
      const candidates = resolveEventType(`${row.newsHeadline} ${firstLine}`);
      const top = candidates[0];
      if (top) {
        const anyDate = fields.agmDate ?? fields.bookCloseDate ?? fields.egmDate ?? fields.rightBookCloseDate ?? null;
        drafts.push(buildEvent(row.id, top.code, anyDate, { ...fiscal, matchedAliases: top.matchedAliases.join('|') }, base));
        emitted = true;
      } else {
        unmatched.push({
          newsId: row.id,
          symbol: row.symbol,
          headline: row.newsHeadline,
          reason: 'no structured fields and no ontology alias hit',
        });
      }
    }
  }

  return { drafts, unmatched, dateStats };
}

/* ---------------- exchange messages (ex-date adjustments) ---------------- */

export function extractEventsFromExchangeMessages(
  msgs: ExchangeMessage[],
  retrievedAt: string
): { drafts: EventDraft[]; unmatched: Array<{ id: number; title: string; reason: string }> } {
  const drafts: EventDraft[] = [];
  const unmatched: Array<{ id: number; title: string; reason: string }> = [];

  for (const m of msgs) {
    const symbol = (m.messageTitle ?? '').match(/-\s*([A-Z0-9\/\-]{1,20})\s*$/)?.[1] ?? null;
    const body = String(m.messageBody ?? '');
    const parts = body.split('|');
    const detail = parts.length > 1 ? parts.slice(1).join('|') : body;

    const price = detail.match(/Rs\.?\s*([\d,]+(?:\.\d+)?)/)?.[1]?.replace(/,/g, '');
    const pct = detail.match(/([\d.]+)\s*%\s*(?:of\s+)?(Bonus Share|Right Share|Cash Dividend|Dividend)/i);
    const kind = pct?.[2]?.toLowerCase();
    const effective = m.expiryDate ? String(m.expiryDate).slice(0, 10) : null;

    let code: OntologyCode | null = null;
    if (kind && /bonus/.test(kind)) code = 'DIVIDEND_BONUS';
    else if (kind && /right/.test(kind)) code = 'RIGHT_ISSUE';
    else if (kind && /(cash )?dividend/.test(kind)) code = 'DIVIDEND_CASH';
    else if (/price adjusted/i.test(body)) code = 'DIVIDEND_BONUS'; // fallback: price adjustments accompany bonus listings

    if (!code) {
      unmatched.push({ id: m.id, title: m.messageTitle, reason: 'unrecognized adjustment message' });
      continue;
    }

    const evFields: Record<string, number | string> = { feed: 'exchange-disclosure' };
    if (price !== undefined) evFields.adjustedPrice = Number(price);
    if (pct) evFields.pct = Number(pct[1]);
    if (kind) evFields.kind = kind;

    drafts.push({
      eventId: sha1(`xm|${m.id}|${code}`),
      type: code,
      symbol: symbol ? symbol.toUpperCase() : null,
      announcedAt: effective ?? retrievedAt.slice(0, 10),
      eventDate: effective,
      effectiveAt: effective,
      fields: evFields,
      source: {
        name: 'NEPSE exchange disclosure messages',
        url: 'https://www.nepalstock.com/companies-disclosure',
        retrievedAt,
      },
      rawText: body.slice(0, 1000),
    });
  }

  return { drafts, unmatched };
}

/* ---------------- contract validation ------------------------------------- */

export interface QuarantinedEvent {
  draft: EventDraft;
  errors: string[];
}

export function validateDrafts(drafts: EventDraft[]): { valid: CorporateEvent[]; quarantined: QuarantinedEvent[] } {
  const valid: CorporateEvent[] = [];
  const quarantined: QuarantinedEvent[] = [];
  for (const d of drafts) {
    const res = validateCorporateEvent(d);
    if (res.ok) valid.push(res.value);
    else quarantined.push({ draft: d, errors: 'errors' in res ? res.errors : [] });
  }
  return { valid, quarantined };
}
