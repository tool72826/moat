/**
 * Build descriptive market-state table (read-only, no hypothesis, no strategy returns).
 *
 * Writes `data/derived/market-state.json` (when run with local `data/` in GitHub Actions)
 * or `--out <path>` (e.g. `/tmp/market-state.json` for read-only verification against
 * `tool72826/nepse-data` when local `data/` is absent).
 *
 * Schema: one row per NEPSE index session from 1997-07-20 onward (`data/index/NEPSE.json`).
 *   - date, index_close, log_return (null on first row; index-only log return, NO strategy returns)
 *   - regime: { trading_week, band_rule, circuit_rule, close_basis, tick_regime,
 *               commission_schedule_id, cgt_window_id, margin_live }
 *   - coverage: { equity_bars, floorsheet, fundamentals_dated, corporate_actions, macro }
 *   - quality: { flat_ohlc, volume_zero, is_gap_before, stale_envelope }
 *
 * Regime boundaries come from Docs@main (research/verified_facts.md, regulatory_timeline.md,
 * cost_tax_model.md) with explicit RULING / A-id / B-id citations and actual evidence tiers.
 * A58 remains PRIMARY_PENDING — never upgraded.
 *
 * Never mutates `data/` inputs, never writes to `server/cache/`, never aliases close to LTP.
 *
 * Usage:
 *   npx tsx scripts/build-market-state.ts                        # local data/ -> data/derived/market-state.json
 *   npx tsx scripts/build-market-state.ts --remote --out /tmp/market-state.json
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const RAW_BASE = 'https://raw.githubusercontent.com/tool72826/nepse-data/main';
const TREE_API = 'https://api.github.com/repos/tool72826/nepse-data/git/trees/main?recursive=1';
const DEFAULT_OUT = path.join('data', 'derived', 'market-state.json');
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_FILE_RE = /^(\d{4}-\d{2}-\d{2})\.json$/;

// Remote-only fallback sample (longest-history equities from equity-panel-stats.json).
// Local mode always scans EVERY file in data/history/daily/.
const REMOTE_EQUITY_SAMPLE_SYMBOLS = ['AHPC', 'AKJCL', 'AKPL', 'ALICL', 'API', 'NABIL'];

type TradingWeek = 'SUN_THU' | 'MON_FRI';
type CloseBasis = 'LTP' | 'VWAP' | 'CLOSE';

interface RegimeRow {
  trading_week: TradingWeek;
  band_rule: string;
  circuit_rule: string;
  close_basis: CloseBasis;
  tick_regime: string;
  commission_schedule_id: string;
  cgt_window_id: string;
  margin_live: boolean;
}

interface CoverageRow {
  equity_bars: boolean;
  floorsheet: boolean;
  fundamentals_dated: boolean;
  corporate_actions: boolean;
  macro: boolean;
}

interface QualityRow {
  flat_ohlc: boolean | null;
  volume_zero: boolean | null;
  is_gap_before: number | null;
  stale_envelope: boolean;
}

interface MarketStateRow {
  date: string;
  index_close: number | null;
  log_return: number | null;
  sessions_spanned: number | null;
  return_is_multi_session: boolean;
  regime: RegimeRow;
  coverage: CoverageRow;
  quality: QualityRow;
}

interface IndexRawRow {
  time?: string;
  date?: string;
  open?: string | number | null;
  high?: string | number | null;
  low?: string | number | null;
  close?: string | number | null;
  volume?: string | number | null;
}

interface RegimeRuleCitation {
  effective_from: string | null;
  effective_to: string | null;
  value: string | boolean;
  source_doc: string;
  citations: string[];
  evidence_tier: string;
  notes?: string;
}

const REGIME_METADATA: Record<keyof RegimeRow, RegimeRuleCitation[]> = {
  trading_week: [
    {
      effective_from: null,
      effective_to: '2026-04-05',
      value: 'SUN_THU',
      source_doc: 'Docs@main research/verified_facts.md §A.1',
      citations: ['A01', 'A02', 'A49'],
      evidence_tier: 'SECONDARY_VERIFIED',
      notes: 'Prior regime Sunday–Thursday 11:00–15:00. Official host A58 remains PRIMARY_PENDING.',
    },
    {
      effective_from: '2026-04-06',
      effective_to: null,
      value: 'MON_FRI',
      source_doc: 'Docs@main research/verified_facts.md §A.1',
      citations: ['A01', 'A02', 'A49'],
      evidence_tier: 'SECONDARY_VERIFIED',
      notes: 'Cabinet decision 2026-04-05; effective 2026-04-06. Official host A58 remains PRIMARY_PENDING.',
    },
  ],
  band_rule: [
    {
      effective_from: null,
      effective_to: '2026-04-19',
      value: 'PLUS_MINUS_10_PCT_PREV_CLOSE',
      source_doc: 'Docs@main research/verified_facts.md §A.2; regulatory_timeline.md',
      citations: ['A02', 'A04', 'A05', 'A06', 'A08', 'A84', 'A85'],
      evidence_tier: 'SECONDARY_VERIFIED',
      notes: 'Pre-open band was ±2% during 2021-07-18..2026-04-19 [A85]; pre-2021-07-18 pre-open band is UNKNOWN.',
    },
    {
      effective_from: '2026-04-20',
      effective_to: null,
      value: 'PLUS_MINUS_15_PCT_OPEN_ESTABLISHED',
      source_doc: 'Docs@main research/verified_facts.md §A.2',
      citations: ['RULING-17', 'A02', 'A04', 'A05', 'A06', 'A08', 'A76', 'A78', 'A58'],
      evidence_tier: 'SOURCE_CONFIRMED_NOT_PRIMARY_ANCHORED (A76/A78 OCR-flagged; A58 PRIMARY_PENDING)',
      notes: 'Day cap ±15% of opening-session-established price (rule 17(2)); opening ±5% prev close; continuous ±3% open (rule 12(2)). Official host A58 is PRIMARY_PENDING — NOT upgraded.',
    },
  ],
  circuit_rule: [
    {
      effective_from: null,
      effective_to: '2020-04-30',
      value: 'UNKNOWN_PRE_2020_05',
      source_doc: 'Docs@main research/verified_facts.md §A.3',
      citations: ['A38', 'A39', 'A40'],
      evidence_tier: 'UNKNOWN',
      notes: 'Exact start date of the 4%/5%/6% time-tiered regime (2020-05 or earlier) is unpinned; kept UNKNOWN rather than backfilled.',
    },
    {
      effective_from: '2020-05-01',
      effective_to: '2026-04-19',
      value: 'TIME_TIERED_4_5_6',
      source_doc: 'Docs@main research/verified_facts.md §A.3 (C-03 RESOLVED)',
      citations: ['C-03', 'A38', 'A39', 'A40', 'A41'],
      evidence_tier: 'SECONDARY_VERIFIED',
      notes: '4% (11:00–12:00) -> 20m halt; 5% (12:00–13:00) -> 40m halt; 6% (after 13:00) -> day stop.',
    },
    {
      effective_from: '2026-04-20',
      effective_to: null,
      value: 'TWO_TIER_5_8',
      source_doc: 'Docs@main research/verified_facts.md §A.3 (C-03 RESOLVED)',
      citations: ['C-03', 'A02', 'A07', 'A08', 'A09', 'A42', 'A43', 'A44', 'A76', 'A58'],
      evidence_tier: 'SECONDARY_VERIFIED (A76 SOURCE_CONFIRMED OCR-flagged; A58 PRIMARY_PENDING)',
      notes: '±5% within first 2h -> 15m halt; ±8% any time -> market closed for the day. A58 remains PRIMARY_PENDING.',
    },
  ],
  close_basis: [
    {
      effective_from: null,
      effective_to: '2025-03-19',
      value: 'LTP',
      source_doc: 'Docs@main research/regulatory_timeline.md',
      citations: ['A86'],
      evidence_tier: 'SECONDARY_VERIFIED',
      notes: 'Pre-VWAP window venue closing basis. Note: 2026-07-23 (src/utils/archivedVwap.ts VWAP_SCHEMA_BREAK_DATE) is a data-feed schema break, not a venue closing-price rule change.',
    },
    {
      effective_from: '2025-03-20',
      effective_to: '2025-09-22',
      value: 'VWAP',
      source_doc: 'Docs@main research/regulatory_timeline.md',
      citations: ['A86'],
      evidence_tier: 'SECONDARY_VERIFIED (primary directive pending)',
      notes: '15-minute VWAP (14:45–15:00), Chaitra 7 2081 through pre-reversion (2025-09-18 last VWAP trading day; 2025-09-21 test, 2025-09-22 Ghatasthapana). No-trades VWAP fallback UNKNOWN.',
    },
    {
      effective_from: '2025-09-23',
      effective_to: null,
      value: 'LTP',
      source_doc: 'Docs@main research/regulatory_timeline.md',
      citations: ['A86'],
      evidence_tier: 'SECONDARY_VERIFIED (primary directive pending)',
      notes: 'Reverted from 15-min VWAP to LTP on Ashwin 7 2082 per SEBON directive dated 2025-09-20. CLOSE is never aliased to LTP.',
    },
  ],
  tick_regime: [
    {
      effective_from: null,
      effective_to: '2021-07-17',
      value: 'NPR_1_00',
      source_doc: 'Docs@main research/regulatory_timeline.md; cost_tax_model.md §12',
      citations: ['A84'],
      evidence_tier: 'SECONDARY_VERIFIED',
      notes: 'Pre-2021-07-18 prices sit on an Rs 1.00 grid.',
    },
    {
      effective_from: '2021-07-18',
      effective_to: null,
      value: 'NPR_0_10',
      source_doc: 'Docs@main research/cost_tax_model.md §12; regulatory_timeline.md',
      citations: ['RULING-9', 'A74', 'A84'],
      evidence_tier: 'PRIMARY_CONFIRMED (rule A74 bylaw 13(1)); transition date SECONDARY_VERIFIED (A84)',
      notes: 'Minimum tick changed Rs 1.00 -> Rs 0.10 on 2021-07-18 (2078 Shrawan 3).',
    },
  ],
  commission_schedule_id: [
    {
      effective_from: null,
      effective_to: '2016-07-15',
      value: 'UNKNOWN_PRE_2016_07_16',
      source_doc: 'src/utils/nepseCostModel.ts',
      citations: [],
      evidence_tier: 'UNKNOWN',
      notes: 'Not present in Docs@main verified_facts.md or src/utils/nepseCostModel.ts.',
    },
    {
      effective_from: '2016-07-16',
      effective_to: '2021-01-03',
      value: 'PRE_2021_UNKNOWN_TIERS',
      source_doc: 'src/utils/nepseCostModel.ts',
      citations: [],
      evidence_tier: 'UNKNOWN',
      notes: 'BROKER_TIERS_PRE_2021_VERIFICATION_STATUS = UNKNOWN pending lock verification.',
    },
    {
      effective_from: '2021-01-04',
      effective_to: '2024-05-13',
      value: 'SEBON_2021_01_04_040_027',
      source_doc: 'Docs@main research/verified_facts.md §B.2; src/utils/nepseCostModel.ts',
      citations: ['C-02', 'B24'],
      evidence_tier: 'SECONDARY_VERIFIED',
      notes: '0.40/0.37/0.34/0.30/0.27% (min Rs 10). Residual: SEBON commission directive text.',
    },
    {
      effective_from: '2024-05-14',
      effective_to: null,
      value: 'SEBON_2024_05_14_036_024',
      source_doc: 'Docs@main research/verified_facts.md §B.2; cost_tax_model.md §7; src/utils/nepseCostModel.ts',
      citations: ['C-02', 'RULING-2', 'B24', 'A45', 'A46', 'A47', 'A48', 'B31'],
      evidence_tier: 'SECONDARY_VERIFIED',
      notes: 'Published rounded 0.36/0.33/0.31/0.27/0.24% (min Rs 10); exact 10% cut 0.36/0.333/0.306/0.27/0.243% per RULING-2. Effective Jestha 1 2081.',
    },
  ],
  cgt_window_id: [
    {
      effective_from: null,
      effective_to: '2025-07-16',
      value: 'PRE_FY2082_83_UNVERIFIED',
      source_doc: 'Docs@main research/verified_facts.md §B.1',
      citations: [],
      evidence_tier: 'UNKNOWN',
      notes: 'Docs@main §B.1 table begins FY 2082/83 (2025-07-17). src/utils/nepseCostModel.ts applies 7.5%/5% back to 2016-07-16.',
    },
    {
      effective_from: '2025-07-17',
      effective_to: '2026-07-16',
      value: 'FY2082_83_7_5_5_0',
      source_doc: 'Docs@main research/verified_facts.md §B.1',
      citations: ['B04', 'B17', 'B20', 'B01'],
      evidence_tier: 'SECONDARY_VERIFIED',
      notes: 'Resident individual final tax on gain: 7.5% (<=365d) / 5.0% (>365d).',
    },
    {
      effective_from: '2026-07-17',
      effective_to: '2026-09-15',
      value: 'FA2083_HIKE_10_0_7_5',
      source_doc: 'Docs@main research/verified_facts.md §B.1',
      citations: ['RULING-6', 'B25', 'A64', 'B01', 'B02', 'B12', 'B13', 'B16'],
      evidence_tier: 'PRIMARY_CONFIRMED',
      notes: 'Finance Act 2083 (Shrawan 1 2083): 10.0% (<=365d) / 7.5% (>365d), final tax.',
    },
    {
      effective_from: '2026-09-16',
      effective_to: '2026-09-21',
      value: 'FA2083_S18_AMBIGUITY_WINDOW',
      source_doc: 'Docs@main research/verified_facts.md §B.1',
      citations: ['RULING-5', 'RULING-6', 'C-01', 'A65', 'A66'],
      evidence_tier: 'CONFLICTED / PRIMARY_PENDING (A66 gazette text)',
      notes: 'Default boundary 2026-09-16 (revival 5%/3.75%) vs alt boundary 2026-09-22 (hike 10%/7.5%). Backtests crossing Sep 2026 run both.',
    },
    {
      effective_from: '2026-09-22',
      effective_to: null,
      value: 'FA2083_S18_REVIVAL_5_0_3_75',
      source_doc: 'Docs@main research/verified_facts.md §B.1',
      citations: ['RULING-5', 'RULING-6', 'A65', 'A66', 'B01', 'B03', 'B14', 'B26', 'B29', 'B30'],
      evidence_tier: 'SOURCE_CONFIRMED (A65) + SECONDARY_VERIFIED; A66 PRIMARY_PENDING',
      notes: 'Cabinet cut under s.18(1) Finance Act 2083: 5.0% (<=365d) / 3.75% (>365d). Official gazette text A66 remains PRIMARY_PENDING.',
    },
  ],
  margin_live: [
    {
      effective_from: null,
      effective_to: '2026-02-12',
      value: false,
      source_doc: 'Docs@main research/verified_facts.md §A.7',
      citations: ['A81'],
      evidence_tier: 'SECONDARY_VERIFIED',
      notes: 'Margin Trading Facility Directive 2082 not yet effective.',
    },
    {
      effective_from: '2026-02-13',
      effective_to: null,
      value: true,
      source_doc: 'Docs@main research/verified_facts.md §A.7; cost_tax_model.md §18',
      citations: ['A81'],
      evidence_tier: 'SECONDARY_VERIFIED',
      notes: 'Margin trading live since Falgun 1 2082 (market-structure regime vector; repo stays cash-only).',
    },
  ],
};

function resolveRegime(date: string): RegimeRow {
  const trading_week: TradingWeek = date >= '2026-04-06' ? 'MON_FRI' : 'SUN_THU';
  const band_rule =
    date >= '2026-04-20' ? 'PLUS_MINUS_15_PCT_OPEN_ESTABLISHED' : 'PLUS_MINUS_10_PCT_PREV_CLOSE';
  const circuit_rule =
    date >= '2026-04-20'
      ? 'TWO_TIER_5_8'
      : date >= '2020-05-01'
        ? 'TIME_TIERED_4_5_6'
        : 'UNKNOWN_PRE_2020_05';
  const close_basis: CloseBasis =
    date >= '2025-03-20' && date <= '2025-09-22' ? 'VWAP' : 'LTP';
  const tick_regime = date >= '2021-07-18' ? 'NPR_0_10' : 'NPR_1_00';
  const commission_schedule_id =
    date >= '2024-05-14'
      ? 'SEBON_2024_05_14_036_024'
      : date >= '2021-01-04'
        ? 'SEBON_2021_01_04_040_027'
        : date >= '2016-07-16'
          ? 'PRE_2021_UNKNOWN_TIERS'
          : 'UNKNOWN_PRE_2016_07_16';
  const cgt_window_id =
    date >= '2026-09-22'
      ? 'FA2083_S18_REVIVAL_5_0_3_75'
      : date >= '2026-09-16'
        ? 'FA2083_S18_AMBIGUITY_WINDOW'
        : date >= '2026-07-17'
          ? 'FA2083_HIKE_10_0_7_5'
          : date >= '2025-07-17'
            ? 'FY2082_83_7_5_5_0'
            : 'PRE_FY2082_83_UNVERIFIED';
  const margin_live = date >= '2026-02-13';

  return {
    trading_week,
    band_rule,
    circuit_rule,
    close_basis,
    tick_regime,
    commission_schedule_id,
    cgt_window_id,
    margin_live,
  };
}

function parseFiniteNumber(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const cleaned = typeof v === 'string' ? v.replace(/,/g, '').trim() : v;
  if (cleaned === '') return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function calendarDaysBetween(prevIso: string, currIso: string): number {
  const prevMs = Date.parse(`${prevIso}T00:00:00Z`);
  const currMs = Date.parse(`${currIso}T00:00:00Z`);
  return Math.round((currMs - prevMs) / 86_400_000);
}

function parseArgs(argv: string[]): { outPath: string | null; auditPath: string | null; forceRemote: boolean } {
  let outPath: string | null = null;
  let auditPath: string | null = null;
  let forceRemote = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--remote') {
      forceRemote = true;
    } else if (a === '--out' && argv[i + 1]) {
      outPath = argv[++i];
    } else if (a.startsWith('--out=')) {
      outPath = a.slice('--out='.length);
    } else if (a === '--audit' && argv[i + 1]) {
      auditPath = argv[++i];
    } else if (a.startsWith('--audit=')) {
      auditPath = a.slice('--audit='.length);
    }
  }
  return { outPath, auditPath, forceRemote };
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { 'User-Agent': 'moat-build-market-state' } });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  return (await res.json()) as T;
}

interface SpineAuditPayload {
  history_daily_dates?: string[];
  equity_union_dates?: string[];
  nepse_full_outer_join?: {
    history_daily_backed_index_hole_count?: number;
    prices_only_index_hole_count?: number;
  };
}

interface LoadedSpineAudit {
  source: string;
  historyDailyDates: string[];
  equityUnionDateCount: number | null;
  historyDailyBackedHoleCount: number | null;
  pricesOnlyHoleCount: number | null;
}

function loadSpineAudit(auditPath: string | null, useRemote: boolean): LoadedSpineAudit | null {
  const resolved = auditPath ?? (useRemote ? null : path.join('data', 'derived', 'index-spine-audit.json'));
  if (!resolved || !existsSync(resolved)) return null;
  const doc = JSON.parse(readFileSync(resolved, 'utf8')) as SpineAuditPayload;
  const rawDates = Array.isArray(doc.history_daily_dates) ? doc.history_daily_dates : [];
  const historyDailyDates = [...new Set(rawDates.filter((d) => typeof d === 'string' && ISO_DATE_RE.test(d)))].sort();
  if (historyDailyDates.length === 0) return null;
  return {
    source: resolved,
    historyDailyDates,
    equityUnionDateCount: Array.isArray(doc.equity_union_dates) ? doc.equity_union_dates.length : null,
    historyDailyBackedHoleCount:
      typeof doc.nepse_full_outer_join?.history_daily_backed_index_hole_count === 'number'
        ? doc.nepse_full_outer_join.history_daily_backed_index_hole_count
        : null,
    pricesOnlyHoleCount:
      typeof doc.nepse_full_outer_join?.prices_only_index_hole_count === 'number'
        ? doc.nepse_full_outer_join.prices_only_index_hole_count
        : null,
  };
}

interface LoadedInputs {
  mode: 'local' | 'remote';
  equityBarsSource: string;
  staleCheckSource: string;
  indexRows: IndexRawRow[];
  equityBarDates: Set<string>;
  floorsheetDates: Set<string>;
  fundamentalsDated: Set<string>;
  corporateActionDates: Set<string>;
  macroForexDates: Set<string>;
  macroNrbPostedDates: Set<string>;
  macroWorldBankYears: Set<number>;
  staleEnvelopeDates: Set<string>;
  staleTombstoneDates: Set<string>;
  priceFileCount: number;
  historyFileCount: number;
}

function loadLocalInputs(): LoadedInputs {
  const indexDoc = JSON.parse(readFileSync(path.join('data', 'index', 'NEPSE.json'), 'utf8')) as {
    rows?: IndexRawRow[];
  };
  const indexRows = Array.isArray(indexDoc) ? (indexDoc as IndexRawRow[]) : indexDoc.rows ?? [];

  const equityBarDates = new Set<string>();
  const staleEnvelopeDates = new Set<string>();
  const staleTombstoneDates = new Set<string>();

  const pricesDir = path.join('data', 'prices');
  let priceFileCount = 0;
  if (existsSync(pricesDir)) {
    for (const entry of readdirSync(pricesDir)) {
      const m = DATE_FILE_RE.exec(entry);
      if (!m) continue;
      priceFileCount++;
      const fileDate = m[1];
      equityBarDates.add(fileDate);
      const doc = JSON.parse(readFileSync(path.join(pricesDir, entry), 'utf8')) as {
        rows?: Array<Record<string, unknown>>;
      };
      const rows = Array.isArray(doc.rows) ? doc.rows : [];
      if (rows.length > 0) {
        let matchedFileDate = 0;
        let sawRowDate = 0;
        for (const r of rows) {
          const rawDate = r.date ?? r.Date;
          if (typeof rawDate === 'string' && ISO_DATE_RE.test(rawDate.trim().slice(0, 10))) {
            sawRowDate++;
            const rowDate = rawDate.trim().slice(0, 10);
            if (rowDate === fileDate) matchedFileDate++;
            else staleEnvelopeDates.add(fileDate);
          }
        }
        if (sawRowDate > 0 && matchedFileDate === 0) {
          staleEnvelopeDates.add(fileDate);
        }
      }
    }
  }

  const staleDir = path.join(pricesDir, '_stale');
  if (existsSync(staleDir)) {
    for (const entry of readdirSync(staleDir)) {
      const m = DATE_FILE_RE.exec(entry);
      if (!m) continue;
      staleTombstoneDates.add(m[1]);
      staleEnvelopeDates.add(m[1]);
    }
  }

  const historyDir = path.join('data', 'history', 'daily');
  let historyFileCount = 0;
  if (existsSync(historyDir)) {
    for (const entry of readdirSync(historyDir)) {
      if (!entry.endsWith('.json')) continue;
      historyFileCount++;
      const doc = JSON.parse(readFileSync(path.join(historyDir, entry), 'utf8')) as {
        bars?: Array<{ date?: string }>;
      };
      if (Array.isArray(doc.bars)) {
        for (const b of doc.bars) {
          if (typeof b.date === 'string' && ISO_DATE_RE.test(b.date.slice(0, 10))) {
            equityBarDates.add(b.date.slice(0, 10));
          }
        }
      }
    }
  }

  const floorsheetDates = new Set<string>();
  const fsDir = path.join('data', 'floorsheet');
  if (existsSync(fsDir)) {
    for (const entry of readdirSync(fsDir)) {
      const m = DATE_FILE_RE.exec(entry);
      if (m) floorsheetDates.add(m[1]);
    }
  }

  const fundamentalsDated = new Set<string>();
  const qPath = path.join('data', 'fundamentals', 'quarterly.json');
  if (existsSync(qPath)) {
    const qDoc = JSON.parse(readFileSync(qPath, 'utf8')) as {
      rows?: Array<{ published_date?: string }>;
    };
    for (const r of qDoc.rows ?? []) {
      const d = (r.published_date ?? '').trim().slice(0, 10);
      if (ISO_DATE_RE.test(d)) fundamentalsDated.add(d);
    }
  }

  const corporateActionDates = new Set<string>();
  const caPath = path.join('data', 'calendar', 'corporate-actions.json');
  if (existsSync(caPath)) {
    const caDoc = JSON.parse(readFileSync(caPath, 'utf8')) as {
      entries?: Array<{ date?: string | null }>;
    };
    for (const e of caDoc.entries ?? []) {
      const d = (e.date ?? '').trim().slice(0, 10);
      if (ISO_DATE_RE.test(d)) corporateActionDates.add(d);
    }
  }

  const macroForexDates = new Set<string>();
  const forexDir = path.join('data', 'macro', 'forex');
  if (existsSync(forexDir)) {
    for (const entry of readdirSync(forexDir)) {
      const m = DATE_FILE_RE.exec(entry);
      if (m) macroForexDates.add(m[1]);
    }
  }

  const macroNrbPostedDates = new Set<string>();
  const nrbPath = path.join('data', 'macro', 'nrb-monthly', 'index.json');
  if (existsSync(nrbPath)) {
    const nrbDoc = JSON.parse(readFileSync(nrbPath, 'utf8')) as {
      entries?: Array<{ posted_date?: string | null }>;
    };
    for (const e of nrbDoc.entries ?? []) {
      const d = (e.posted_date ?? '').trim().slice(0, 10);
      if (ISO_DATE_RE.test(d)) macroNrbPostedDates.add(d);
    }
  }

  const macroWorldBankYears = new Set<number>();
  const wbDir = path.join('data', 'macro', 'worldbank');
  if (existsSync(wbDir)) {
    for (const entry of readdirSync(wbDir)) {
      if (!entry.endsWith('.json')) continue;
      const wbDoc = JSON.parse(readFileSync(path.join(wbDir, entry), 'utf8')) as {
        observations?: Array<{ year?: number; value?: number | null }>;
      };
      for (const o of wbDoc.observations ?? []) {
        if (typeof o.year === 'number' && o.value !== null && o.value !== undefined) {
          macroWorldBankYears.add(o.year);
        }
      }
    }
  }

  return {
    mode: 'local',
    equityBarsSource: `full_local_scan (${historyFileCount} history/daily + ${priceFileCount} prices)`,
    staleCheckSource: 'local data/prices/*.json row.date vs file_date + data/prices/_stale/',
    indexRows,
    equityBarDates,
    floorsheetDates,
    fundamentalsDated,
    corporateActionDates,
    macroForexDates,
    macroNrbPostedDates,
    macroWorldBankYears,
    staleEnvelopeDates,
    staleTombstoneDates,
    priceFileCount,
    historyFileCount,
  };
}

async function loadRemoteInputs(): Promise<LoadedInputs> {
  const treeRes = await fetchJson<{ truncated?: boolean; tree: Array<{ path: string }> }>(TREE_API);
  if (treeRes.truncated) {
    throw new Error('GitHub tree API response truncated; cannot safely enumerate remote files.');
  }

  const equityBarDates = new Set<string>();
  const floorsheetDates = new Set<string>();
  const macroForexDates = new Set<string>();
  const staleEnvelopeDates = new Set<string>();
  const staleTombstoneDates = new Set<string>();
  const wbPaths: string[] = [];
  let priceFileCount = 0;
  let historyFileCount = 0;

  for (const node of treeRes.tree) {
    const p = node.path;
    let m: RegExpExecArray | null;
    if ((m = /^data\/prices\/(\d{4}-\d{2}-\d{2})\.json$/.exec(p))) {
      priceFileCount++;
      equityBarDates.add(m[1]);
    } else if ((m = /^data\/prices\/_stale\/(\d{4}-\d{2}-\d{2})\.json$/.exec(p))) {
      staleTombstoneDates.add(m[1]);
      staleEnvelopeDates.add(m[1]);
    } else if ((m = /^data\/floorsheet\/(\d{4}-\d{2}-\d{2})\.json$/.exec(p))) {
      floorsheetDates.add(m[1]);
    } else if ((m = /^data\/macro\/forex\/(\d{4}-\d{2}-\d{2})\.json$/.exec(p))) {
      macroForexDates.add(m[1]);
    } else if (p.startsWith('data/macro/worldbank/') && p.endsWith('.json')) {
      wbPaths.push(p);
    } else if (p.startsWith('data/history/daily/') && p.endsWith('.json')) {
      historyFileCount++;
    }
  }

  const [indexDoc, qDoc, caDoc, nrbDoc, dormancyDoc, ...restDocs] = await Promise.all([
    fetchJson<{ rows?: IndexRawRow[] }>(`${RAW_BASE}/data/index/NEPSE.json`),
    fetchJson<{ rows?: Array<{ published_date?: string }> }>(`${RAW_BASE}/data/fundamentals/quarterly.json`),
    fetchJson<{ entries?: Array<{ date?: string | null }> }>(`${RAW_BASE}/data/calendar/corporate-actions.json`),
    fetchJson<{ entries?: Array<{ posted_date?: string | null }> }>(`${RAW_BASE}/data/macro/nrb-monthly/index.json`),
    fetchJson<{ exchange_calendar?: { stale_snapshot_files?: string[] } }>(`${RAW_BASE}/data/derived/dormancy-sessions.json`),
    ...REMOTE_EQUITY_SAMPLE_SYMBOLS.map((sym) =>
      fetchJson<{ bars?: Array<{ date?: string }> }>(`${RAW_BASE}/data/history/daily/${sym}.json`)
    ),
    ...wbPaths.map((p) =>
      fetchJson<{ observations?: Array<{ year?: number; value?: number | null }> }>(`${RAW_BASE}/${p}`)
    ),
  ]);

  const sampleDocs = restDocs.slice(0, REMOTE_EQUITY_SAMPLE_SYMBOLS.length) as Array<{
    bars?: Array<{ date?: string }>;
  }>;
  const wbDocs = restDocs.slice(REMOTE_EQUITY_SAMPLE_SYMBOLS.length) as Array<{
    observations?: Array<{ year?: number; value?: number | null }>;
  }>;

  for (const doc of sampleDocs) {
    for (const b of doc.bars ?? []) {
      if (typeof b.date === 'string' && ISO_DATE_RE.test(b.date.slice(0, 10))) {
        equityBarDates.add(b.date.slice(0, 10));
      }
    }
  }

  for (const f of dormancyDoc.exchange_calendar?.stale_snapshot_files ?? []) {
    const m = DATE_FILE_RE.exec(f);
    if (m) staleEnvelopeDates.add(m[1]);
  }

  const fundamentalsDated = new Set<string>();
  for (const r of qDoc.rows ?? []) {
    const d = (r.published_date ?? '').trim().slice(0, 10);
    if (ISO_DATE_RE.test(d)) fundamentalsDated.add(d);
  }

  const corporateActionDates = new Set<string>();
  for (const e of caDoc.entries ?? []) {
    const d = (e.date ?? '').trim().slice(0, 10);
    if (ISO_DATE_RE.test(d)) corporateActionDates.add(d);
  }

  const macroWorldBankYears = new Set<number>();
  for (const wb of wbDocs) {
    for (const o of wb.observations ?? []) {
      if (typeof o.year === 'number' && o.value !== null && o.value !== undefined) {
        macroWorldBankYears.add(o.year);
      }
    }
  }

  const macroNrbPostedDates = new Set<string>();
  for (const e of nrbDoc.entries ?? []) {
    const d = (e.posted_date ?? '').trim().slice(0, 10);
    if (ISO_DATE_RE.test(d)) macroNrbPostedDates.add(d);
  }

  return {
    mode: 'remote',
    equityBarsSource: `remote_sample_${REMOTE_EQUITY_SAMPLE_SYMBOLS.length}_symbols (${REMOTE_EQUITY_SAMPLE_SYMBOLS.join(',')}) + ${priceFileCount} data/prices files (history/daily total=${historyFileCount})`,
    staleCheckSource: 'remote data/prices/_stale/ + dormancy-sessions.json#exchange_calendar.stale_snapshot_files',
    indexRows: indexDoc.rows ?? [],
    equityBarDates,
    floorsheetDates,
    fundamentalsDated,
    corporateActionDates,
    macroForexDates,
    macroNrbPostedDates,
    macroWorldBankYears,
    staleEnvelopeDates,
    staleTombstoneDates,
    priceFileCount,
    historyFileCount,
  };
}

async function main(): Promise<void> {
  const { outPath: cliOut, auditPath: cliAudit, forceRemote } = parseArgs(process.argv.slice(2));
  const hasLocalData = existsSync(path.join('data', 'index', 'NEPSE.json'));
  const useRemote = forceRemote || !hasLocalData;

  if (useRemote && cliOut) {
    const norm = path.normalize(cliOut);
    if (norm === 'data' || norm.startsWith(`data${path.sep}`)) {
      throw new Error(`Refusing to write inside data/ in --remote mode (${cliOut}). Pass --out /tmp/market-state.json.`);
    }
  }
  if (useRemote && !cliOut && !hasLocalData) {
    throw new Error('No local data/ directory found. Pass --out <path> (outside data/) to run in remote read-only mode.');
  }

  const inputs = useRemote ? await loadRemoteInputs() : loadLocalInputs();
  const spineAudit = loadSpineAudit(cliAudit, useRemote);
  const histDates = spineAudit?.historyDailyDates ?? [];
  const histMin = histDates.length > 0 ? histDates[0] : null;
  const histMax = histDates.length > 0 ? histDates[histDates.length - 1] : null;

  const sorted = [...inputs.indexRows]
    .map((r) => ({
      date: (r.time ?? r.date ?? '').trim().slice(0, 10),
      open: parseFiniteNumber(r.open),
      high: parseFiniteNumber(r.high),
      low: parseFiniteNumber(r.low),
      close: parseFiniteNumber(r.close),
      volume: parseFiniteNumber(r.volume),
    }))
    .filter((r) => ISO_DATE_RE.test(r.date))
    .sort((a, b) => a.date.localeCompare(b.date));

  const seenDates = new Set<string>();
  const rows: MarketStateRow[] = [];
  let duplicateDatesSkipped = 0;
  let preHistoryDailyRows = 0;
  let insideHistoryDailyRows = 0;
  let postHistoryDailyRows = 0;
  const multiSessionRows: Array<{
    prev_date: string;
    date: string;
    sessions_spanned: number;
    hidden_dates: string[];
  }> = [];

  for (const r of sorted) {
    if (seenDates.has(r.date)) {
      duplicateDatesSkipped++;
      continue;
    }
    seenDates.add(r.date);

    const prev = rows.length > 0 ? rows[rows.length - 1] : null;
    let sessions_spanned: number | null = null;
    let return_is_multi_session = false;

    if (histMin && histMax) {
      if (r.date < histMin) {
        preHistoryDailyRows++;
      } else if (r.date > histMax) {
        postHistoryDailyRows++;
      } else {
        insideHistoryDailyRows++;
        if (prev !== null && prev.date >= histMin) {
          const hiddenDates = histDates.filter((d) => d > prev.date && d < r.date);
          sessions_spanned = 1 + hiddenDates.length;
          return_is_multi_session = sessions_spanned > 1;
          if (return_is_multi_session) {
            multiSessionRows.push({
              prev_date: prev.date,
              date: r.date,
              sessions_spanned,
              hidden_dates: hiddenDates,
            });
          }
        }
      }
    }

    const log_return =
      !return_is_multi_session &&
      prev !== null &&
      prev.index_close !== null &&
      prev.index_close > 0 &&
      r.close !== null &&
      r.close > 0
        ? Math.log(r.close / prev.index_close)
        : null;

    const flat_ohlc =
      r.open !== null && r.high !== null && r.low !== null && r.close !== null
        ? r.open === r.high && r.high === r.low && r.low === r.close
        : null;

    const volume_zero = r.volume !== null ? r.volume === 0 : null;
    const is_gap_before = prev !== null ? calendarDaysBetween(prev.date, r.date) : null;

    rows.push({
      date: r.date,
      index_close: r.close,
      log_return,
      sessions_spanned,
      return_is_multi_session,
      regime: resolveRegime(r.date),
      coverage: {
        equity_bars: inputs.equityBarDates.has(r.date),
        floorsheet: inputs.floorsheetDates.has(r.date),
        fundamentals_dated: inputs.fundamentalsDated.has(r.date),
        corporate_actions: inputs.corporateActionDates.has(r.date),
        macro: inputs.macroForexDates.has(r.date),
      },
      quality: {
        flat_ohlc,
        volume_zero,
        is_gap_before,
        stale_envelope: inputs.staleEnvelopeDates.has(r.date),
      },
    });
  }

  // Summary diagnostics
  const byDecade = new Map<string, { sessions: number; flat_ohlc: number; volume_zero: number; null_ohlc: number; null_vol: number }>();
  const byYear = new Map<string, number>();
  const gaps: Array<{ prev_date: string; date: string; calendar_days: number }> = [];
  const covCounts: Record<keyof CoverageRow, number> = {
    equity_bars: 0,
    floorsheet: 0,
    fundamentals_dated: 0,
    corporate_actions: 0,
    macro: 0,
  };
  let staleEnvelopeRows = 0;
  let macroNrbPostedInSessions = 0;
  let macroWbYearInSessions = 0;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const yr = row.date.slice(0, 4);
    const decade = `${yr.slice(0, 3)}0s`;
    let dRec = byDecade.get(decade);
    if (!dRec) {
      dRec = { sessions: 0, flat_ohlc: 0, volume_zero: 0, null_ohlc: 0, null_vol: 0 };
      byDecade.set(decade, dRec);
    }
    dRec.sessions++;
    if (row.quality.flat_ohlc === true) dRec.flat_ohlc++;
    else if (row.quality.flat_ohlc === null) dRec.null_ohlc++;
    if (row.quality.volume_zero === true) dRec.volume_zero++;
    else if (row.quality.volume_zero === null) dRec.null_vol++;

    byYear.set(yr, (byYear.get(yr) ?? 0) + 1);

    if (i > 0 && row.quality.is_gap_before !== null) {
      gaps.push({ prev_date: rows[i - 1].date, date: row.date, calendar_days: row.quality.is_gap_before });
    }

    if (row.coverage.equity_bars) covCounts.equity_bars++;
    if (row.coverage.floorsheet) covCounts.floorsheet++;
    if (row.coverage.fundamentals_dated) covCounts.fundamentals_dated++;
    if (row.coverage.corporate_actions) covCounts.corporate_actions++;
    if (row.coverage.macro) covCounts.macro++;
    if (row.quality.stale_envelope) staleEnvelopeRows++;
    if (inputs.macroNrbPostedDates.has(row.date)) macroNrbPostedInSessions++;
    if (inputs.macroWorldBankYears.has(Number(yr))) macroWbYearInSessions++;
  }

  gaps.sort((a, b) => b.calendar_days - a.calendar_days || a.date.localeCompare(b.date));
  const sessionsPerYear = [...byYear.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([year, sessions]) => ({ year, sessions, under_150: sessions < 150 }));
  const yearsUnder150 = sessionsPerYear.filter((y) => y.under_150);

  const flatTotal = [...byDecade.values()].reduce((s, d) => s + d.flat_ohlc, 0);
  const volZeroTotal = [...byDecade.values()].reduce((s, d) => s + d.volume_zero, 0);

  const output = {
    schema_version: '1.1',
    generated_at: new Date().toISOString(),
    descriptive_only: true,
    hypothesis_id: null,
    log_return_note: 'Index session-to-session ln(close_t / close_{t-1}) only; null on first row and when sessions_spanned > 1 (using index-spine-audit.json history_daily_dates). Zero strategy/signal returns computed.',
    primary_pending_notice: 'A58 (official NEPSE host confirmation of 2026-04-06 trading week, 2026-04-20 ±15% open-anchored band, and circuit-breaker notice) remains PRIMARY_PENDING. A66 (gazette text for s.18(1) CGT revival) remains PRIMARY_PENDING.',
    inputs: {
      mode: inputs.mode,
      index_source: 'data/index/NEPSE.json',
      spine_audit_source: spineAudit?.source ?? null,
      spine_calendar_basis: spineAudit
        ? 'history_daily_dates from index-spine-audit.json (excludes uncleaned data/prices/ CSVs with +1-day shifted/holiday-copy dates)'
        : 'absent (sessions_spanned left null; log_return not hole-filtered)',
      spine_history_daily_span: histMin && histMax ? { min: histMin, max: histMax, distinct_dates: histDates.length } : null,
      spine_equity_union_distinct_dates: spineAudit?.equityUnionDateCount ?? null,
      spine_history_daily_backed_index_holes: spineAudit?.historyDailyBackedHoleCount ?? null,
      spine_prices_only_index_holes: spineAudit?.pricesOnlyHoleCount ?? null,
      equity_bars_source: inputs.equityBarsSource,
      floorsheet_source: 'data/floorsheet/YYYY-MM-DD.json (excluding coverage.json and pairs/)',
      fundamentals_source: 'data/fundamentals/quarterly.json (distinct non-blank published_date)',
      corporate_actions_source: 'data/calendar/corporate-actions.json (distinct non-null date)',
      macro_source: 'data/macro/forex/YYYY-MM-DD.json (daily NRB forex only; nrb-monthly posted dates and annual World Bank series reported separately in summary)',
      stale_check_source: inputs.staleCheckSource,
      stale_tombstone_dates: [...inputs.staleTombstoneDates].sort(),
      duplicate_dates_skipped: duplicateDatesSkipped,
    },
    regime_metadata: REGIME_METADATA,
    summary: {
      row_count: rows.length,
      min_date: rows[0]?.date ?? null,
      max_date: rows[rows.length - 1]?.date ?? null,
      multi_session_return_rows_nulled: multiSessionRows.length,
      multi_session_return_rows: multiSessionRows,
      pre_history_daily_rows: preHistoryDailyRows,
      inside_history_daily_rows: insideHistoryDailyRows,
      post_history_daily_rows: postHistoryDailyRows,
      flat_ohlc_total: flatTotal,
      volume_zero_total: volZeroTotal,
      by_decade: [...byDecade.entries()]
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([decade, d]) => ({
          decade,
          sessions: d.sessions,
          flat_ohlc: d.flat_ohlc,
          flat_ohlc_pct: Number(((d.flat_ohlc / d.sessions) * 100).toFixed(2)),
          volume_zero: d.volume_zero,
          volume_zero_pct: Number(((d.volume_zero / d.sessions) * 100).toFixed(2)),
          null_ohlc: d.null_ohlc,
          null_vol: d.null_vol,
        })),
      sessions_per_year: sessionsPerYear,
      years_under_150_sessions: yearsUnder150,
      top_20_calendar_gaps: gaps.slice(0, 20),
      coverage_counts: covCounts,
      other_macro_layers_context: {
        nrb_monthly_posted_dates_matching_sessions: macroNrbPostedInSessions,
        nrb_monthly_distinct_posted_dates: inputs.macroNrbPostedDates.size,
        worldbank_annual_years_covering_sessions: macroWbYearInSessions,
        worldbank_distinct_years: inputs.macroWorldBankYears.size,
      },
      stale_envelope_in_index_sessions: staleEnvelopeRows,
      stale_tombstones_outside_index_sessions: [...inputs.staleTombstoneDates]
        .filter((d) => !seenDates.has(d))
        .sort(),
    },
    rows,
  };

  const targetOut = cliOut ?? DEFAULT_OUT;
  mkdirSync(path.dirname(targetOut), { recursive: true });
  writeFileSync(targetOut, JSON.stringify(output, null, 2) + '\n', 'utf8');

  // Concise structured stdout report
  console.log(JSON.stringify({ out: targetOut, ...output.inputs, summary: output.summary }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
