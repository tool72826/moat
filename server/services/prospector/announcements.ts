/**
 * ANNOUNCEMENTS / EVENT CALENDAR COLLECTOR (Phase 1)
 * ------------------------------------------------------------------
 * Collects the NEPSE official announcement feeds and distills them
 * through the deterministic extractor into ontology events:
 *
 *   company-news       (T0) 7-year structured corpus — the calendar
 *   exchange-messages  (T0) ex-bonus / ex-rights price adjustments
 *   holidays           (T0) trading-calendar maintenance
 *
 * Events land in parsed/events/events.jsonl (append-only, dedupe by
 * deterministic eventId) and still must pass the CorporateEvent
 * contract; rejects are quarantined with reasons and counted — a
 * rejection rate is a grammar health signal, not an error to hide.
 */

import {
  extractEventsFromCompanyNews,
  extractEventsFromExchangeMessages,
  validateDrafts,
} from './extract-events';
import { validateRows, type CorporateEvent } from '../engine-core/contracts';
import type { CollectorReport, Holiday, ProspectorApi } from './types';
import {
  appendJsonlDeduped,
  readJson,
  writeJson,
  writeJsonl,
} from './store';

const EVENTS_PATH = 'parsed/events/events.jsonl';
const EXCHANGE_MSG_EVENTS_PATH = 'parsed/events/exchange-messages.jsonl';
const HOLIDAYS_MERGED_PATH = 'parsed/calendar/holidays.json';

export interface AnnouncementsExtras {
  corpusRows?: number;
  corpusFrom?: string;
  corpusTo?: string;
  eventsValid?: number;
  eventsQuarantined?: number;
  eventsAppended?: number;
  eventsAlreadyKnown?: number;
  extractionMatchRate?: number;
  quarantineReasons?: Record<string, number>;
  dateGrammar?: { mdyForced: number; dmyForced: number; ambiguous: number };
  unmatchedSample?: string[];
  exchangeEvents?: number;
  exchangeUnmatched?: number;
  exchangeEventsAppended?: number;
  exchangeEventsAlreadyKnown?: number;
  holidaysCollected?: number;
}

export async function collectAnnouncements(
  api: ProspectorApi,
  holidayYears?: number[]
): Promise<CollectorReport & { extras: AnnouncementsExtras }> {
  const retrievedAt = new Date().toISOString();
  const extras: AnnouncementsExtras = {};
  const failures: string[] = [];

  /* ---- 1. company news corpus → ontology events ---- */
  const rows = await api.getCompanyNews();
  if (!rows || rows.length === 0) {
    failures.push('company-news unavailable (exchange unreachable or auth rotated)');
  } else {
    writeJson('raw/nepse/company-news.json', rows);

    const dates = rows
      .map((r) => String(r.publishedDate ?? '').slice(0, 10))
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
      .sort();
    extras.corpusRows = rows.length;
    extras.corpusFrom = dates[0];
    extras.corpusTo = dates[dates.length - 1];

    const { drafts, unmatched, dateStats } = extractEventsFromCompanyNews(rows, retrievedAt);
    const { valid, quarantined } = validateDrafts(drafts);

    const [appended, skipped] = appendJsonlDeduped(EVENTS_PATH, valid, (e) => e.eventId);
    extras.eventsValid = valid.length;
    extras.eventsQuarantined = quarantined.length;
    extras.extractionMatchRate = rows.length === 0 ? 0 : (rows.length - unmatched.length) / rows.length;
    extras.dateGrammar = { mdyForced: dateStats.mdyForced, dmyForced: dateStats.dmyForced, ambiguous: dateStats.ambiguous };
    extras.unmatchedSample = unmatched.slice(0, 12).map((u) => `[${u.symbol}] ${u.headline.slice(0, 90)}`);

    const reasons: Record<string, number> = {};
    for (const q of quarantined) {
      for (const e of q.errors) {
        const k = e.split(':')[0];
        reasons[k] = (reasons[k] ?? 0) + 1;
      }
    }
    extras.quarantineReasons = reasons;
    extras.eventsAppended = appended;
    extras.eventsAlreadyKnown = skipped;
  }

  /* ---- 2. exchange messages (ex-date adjustments) ---- */
  const msgs = await api.getExchangeMessages();
  if (!msgs || msgs.length === 0) {
    failures.push('exchange-messages unavailable or empty');
  } else {
    writeJson('raw/nepse/exchange-messages.json', msgs);
    const { drafts, unmatched } = extractEventsFromExchangeMessages(msgs, retrievedAt);
    const { valid } = validateDrafts(drafts);
    const [appended, skipped] = appendJsonlDeduped(EXCHANGE_MSG_EVENTS_PATH, valid, (e) => e.eventId);
    writeJsonl('parsed/events/exchange-messages-latest.json', valid);
    extras.exchangeEvents = valid.length;
    extras.exchangeUnmatched = unmatched.length;
    extras.exchangeEventsAppended = appended;
    extras.exchangeEventsAlreadyKnown = skipped;
  }

  /* ---- 3. holiday calendars → merged cache ---- */
  let years: number[] = [];
  try {
    const published = (await api.getHolidayYears()) ?? [];
    const want = holidayYears ?? published.filter((y) => y >= 2023 && y <= new Date().getUTCFullYear() + 1);
    years = want.length > 0 ? want : published.slice(-4);
  } catch {
    years = [];
  }
  const merged: Holiday[] = [];
  for (const y of years) {
    try {
      const hl = await api.getHolidayList(y);
      if (hl && hl.length > 0) {
        writeJson(`raw/nepse/holidays-${y}.json`, hl);
        merged.push(...hl);
      }
    } catch (e) {
      failures.push(`holidays-${y}: ${e}`);
    }
  }
  if (merged.length > 0) {
    const seen = new Set<string>();
    const deduped = merged.filter((h) => (seen.has(h.holidayDate) ? false : (seen.add(h.holidayDate), true)));
    writeJson(HOLIDAYS_MERGED_PATH, deduped);
    extras.holidaysCollected = deduped.length;
  }

  const ok = failures.length === 0 || extras.eventsValid !== undefined;
  return {
    ok,
    detail:
      `announcements: ${extras.corpusRows ?? 0} corpus rows → ${extras.eventsValid ?? 0} events ` +
      `(${extras.eventsAppended ?? 0} new / ${extras.eventsAlreadyKnown ?? 0} known), ` +
      `quarantined ${extras.eventsQuarantined ?? 0}, exchange-msgs ${extras.exchangeEvents ?? 0}` +
      (failures.length > 0 ? `; failures: ${failures.join('; ')}` : ''),
    failures,
    extras,
  } as CollectorReport & { extras: AnnouncementsExtras };
}

/** Merged holiday cache for the trading calendar (persisted collector output). */
export function cachedHolidays(): Holiday[] {
  return readJson<Holiday[]>(HOLIDAYS_MERGED_PATH) ?? [];
}
