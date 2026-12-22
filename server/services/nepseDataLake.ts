import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import type { NepseStock, OrderBookPayload } from '../../src/data/nepseData.js';
import type { NepseBroker, NepseFloorSheetTrade } from '../../src/data/floorsheetData.js';
import type { CorporateAction } from '../../src/data/nepseHistoryData.js';
import type {
  DataLakeHealthSummary,
  PlaybookAuditProof
} from '../../src/types/researchAndStrategy.js';
import {
  SEED_CALENDAR_OVERRIDES,
  SEED_COST_SCHEDULES,
  SEED_HISTORICAL_SECURITIES,
  SEED_IPO_LIQUIDITY_WINDOWS,
  SEED_MACRO_AND_REAL_ECONOMY_SERIES,
  SEED_MUTUAL_FUNDS,
  SEED_POLITICAL_AND_POLICY_EVENTS,
  type SeedNepseCostSchedule
} from '../data/nepseHistoricalSeed.js';
import {
  resolveNepseCostSchedule,
  type CgtBoundaryMode
} from '../../src/utils/nepseCostModel.js';

const CACHE_DIR = path.join(process.cwd(), 'server', 'cache');
const SQLITE_PATH = path.join(CACHE_DIR, 'nepse_pit_datalake_v1.sqlite');

let dbInstance: DatabaseSync | null = null;
let initializedAtIso: string | null = null;

function ensureCacheDir(): void {
  if (!fs.existsSync(CACHE_DIR)) fs.mkdirSync(CACHE_DIR, { recursive: true });
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

export function getDataLakeDb(): DatabaseSync {
  if (dbInstance) return dbInstance;
  ensureCacheDir();
  const db = new DatabaseSync(SQLITE_PATH);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA temp_store = MEMORY;

    -- 1. Survivorship-Free Security Master (active + delisted + merged lineage)
    CREATE TABLE IF NOT EXISTS security_master (
      symbol TEXT PRIMARY KEY,
      company_name TEXT NOT NULL,
      sector TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      listed_date TEXT NOT NULL DEFAULT '2015-01-01',
      delisted_date TEXT,
      successor_symbol TEXT,
      merger_swap_ratio REAL,
      terminal_return_pct REAL,
      paid_up_capital_npr REAL,
      note TEXT,
      updated_at TEXT NOT NULL
    );

    -- 2. Corporate Actions Log with Ex-Date & Point-in-Time known_at
    CREATE TABLE IF NOT EXISTS corporate_actions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      symbol TEXT NOT NULL,
      fiscal_year TEXT NOT NULL,
      ex_date TEXT NOT NULL,
      known_at TEXT NOT NULL,
      bonus_pct REAL NOT NULL DEFAULT 0,
      rights_pct REAL NOT NULL DEFAULT 0,
      rights_price REAL NOT NULL DEFAULT 100,
      cash_dividend_pct REAL NOT NULL DEFAULT 0,
      split_ratio REAL NOT NULL DEFAULT 1,
      source TEXT NOT NULL DEFAULT 'NEPSE',
      UNIQUE(symbol, fiscal_year, ex_date)
    );
    CREATE INDEX IF NOT EXISTS idx_corp_actions_sym_date ON corporate_actions(symbol, ex_date);

    -- 3. Nepal Trading Calendar (Sun-Thu, Dashain/Tihar, Elections, Bandhs)
    CREATE TABLE IF NOT EXISTS trading_calendar (
      session_date TEXT PRIMARY KEY,
      is_trading_day INTEGER NOT NULL,
      session_type TEXT NOT NULL,
      reason TEXT
    );

    -- 4. Point-in-Time Fundamentals (bi-temporal known_at <= as_of_date)
    CREATE TABLE IF NOT EXISTS pit_fundamentals (
      symbol TEXT NOT NULL,
      fiscal_period TEXT NOT NULL,
      period_end_date TEXT NOT NULL,
      known_at TEXT NOT NULL,
      eps REAL,
      bvps REAL,
      pe_ratio REAL,
      market_cap_crores REAL,
      pledged_pct REAL,
      source TEXT NOT NULL DEFAULT 'NEPSE_FILING',
      PRIMARY KEY(symbol, fiscal_period, known_at)
    );
    CREATE INDEX IF NOT EXISTS idx_pit_fund_sym_known ON pit_fundamentals(symbol, known_at);

    -- 5. Daily Bars & Circuit-Breaker Log (Items 8, 52)
    CREATE TABLE IF NOT EXISTS daily_bars_pit (
      symbol TEXT NOT NULL,
      trade_date TEXT NOT NULL,
      open REAL NOT NULL,
      high REAL NOT NULL,
      low REAL NOT NULL,
      close REAL NOT NULL,
      volume REAL NOT NULL DEFAULT 0,
      turnover REAL NOT NULL DEFAULT 0,
      change_pct REAL NOT NULL DEFAULT 0,
      circuit_hit TEXT,
      PRIMARY KEY(symbol, trade_date)
    );
    CREATE INDEX IF NOT EXISTS idx_daily_bars_date ON daily_bars_pit(trade_date);

    -- 6. Floorsheet Hygiene & Pre-Announcement Insider Flow Summary (Items 5, 14, 15, 44)
    CREATE TABLE IF NOT EXISTS floorsheet_hygiene (
      trade_date TEXT NOT NULL,
      symbol TEXT NOT NULL,
      raw_trades INTEGER NOT NULL DEFAULT 0,
      cleaned_trades INTEGER NOT NULL DEFAULT 0,
      cancelled_or_error_trades INTEGER NOT NULL DEFAULT 0,
      odd_lot_trades INTEGER NOT NULL DEFAULT 0,
      odd_lot_turnover REAL NOT NULL DEFAULT 0,
      board_lot_turnover REAL NOT NULL DEFAULT 0,
      reconciliation_diff_bps REAL NOT NULL DEFAULT 0,
      top5_buy_conc_pct REAL NOT NULL DEFAULT 0,
      top5_sell_conc_pct REAL NOT NULL DEFAULT 0,
      broker_persistence_score REAL NOT NULL DEFAULT 0,
      pre_announcement_anomaly_z REAL NOT NULL DEFAULT 0,
      PRIMARY KEY(trade_date, symbol)
    );

    -- 7. Broker Directory & Capacity Tier (Item 6)
    CREATE TABLE IF NOT EXISTS broker_master (
      broker_no INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      capacity_tier TEXT NOT NULL DEFAULT 'MID_DESK',
      updated_at TEXT NOT NULL
    );

    -- 8. Order-Book 5-Level Depth Snapshots (Item 7)
    CREATE TABLE IF NOT EXISTS orderbook_depth_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      symbol TEXT NOT NULL,
      captured_at TEXT NOT NULL,
      session_date TEXT NOT NULL,
      best_bid REAL NOT NULL DEFAULT 0,
      best_ask REAL NOT NULL DEFAULT 0,
      spread_bps REAL NOT NULL DEFAULT 0,
      total_buy_qty REAL NOT NULL DEFAULT 0,
      total_sell_qty REAL NOT NULL DEFAULT 0,
      imbalance_pct REAL NOT NULL DEFAULT 0,
      source TEXT NOT NULL DEFAULT 'NEPSE_LIVE',
      depth_json TEXT NOT NULL,
      UNIQUE(symbol, session_date, source)
    );
    CREATE INDEX IF NOT EXISTS idx_ob_sym_date ON orderbook_depth_snapshots(symbol, session_date);

    -- 9. IPO / FPO / Rights Liquidity Windows (Item 12)
    CREATE TABLE IF NOT EXISTS ipo_liquidity_calendar (
      symbol TEXT PRIMARY KEY,
      company_name TEXT NOT NULL,
      issue_type TEXT NOT NULL,
      open_date TEXT NOT NULL,
      close_date TEXT NOT NULL,
      allotment_date TEXT NOT NULL,
      refund_release_date TEXT NOT NULL,
      issue_size_crores REAL NOT NULL,
      oversubscription_multiple REAL NOT NULL,
      estimated_freeze_crores REAL NOT NULL
    );

    -- 10. Mutual Fund NAV vs Price Discount/Premium (Item 13)
    CREATE TABLE IF NOT EXISTS mf_nav_discounts (
      symbol TEXT NOT NULL,
      as_of_date TEXT NOT NULL,
      name TEXT NOT NULL,
      scheme_manager TEXT NOT NULL,
      nav_npr REAL NOT NULL,
      ltp_npr REAL NOT NULL,
      premium_discount_pct REAL NOT NULL,
      PRIMARY KEY(symbol, as_of_date)
    );

    -- 11. Macro, Climate, Hydrology, Sentiment & Real-Economy Bi-Temporal Time-Series (Items 9-49)
    CREATE TABLE IF NOT EXISTS macro_exogenous_series (
      series_key TEXT NOT NULL,
      region_or_sector TEXT NOT NULL,
      effective_date TEXT NOT NULL,
      known_at TEXT NOT NULL,
      value_num REAL NOT NULL,
      unit TEXT NOT NULL,
      source TEXT NOT NULL,
      meta_json TEXT,
      PRIMARY KEY(series_key, region_or_sector, effective_date)
    );
    CREATE INDEX IF NOT EXISTS idx_macro_key_known ON macro_exogenous_series(series_key, known_at);

    -- 12. Dated Political, Regulatory, Bilateral, Disaster & Sentiment Event Ledger (Items 28-42)
    CREATE TABLE IF NOT EXISTS event_ledger (
      event_id TEXT PRIMARY KEY,
      event_date TEXT NOT NULL,
      known_at TEXT NOT NULL,
      category TEXT NOT NULL,
      title TEXT NOT NULL,
      impact_score REAL NOT NULL,
      affected_sectors_json TEXT NOT NULL,
      source TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_event_date_known ON event_ledger(event_date, known_at);

    -- 13. Self-Built Survivorship-Free NEPSE Total-Return Index (Item 52)
    CREATE TABLE IF NOT EXISTS total_return_index (
      trade_date TEXT PRIMARY KEY,
      price_only_index REAL NOT NULL,
      total_return_index REAL NOT NULL,
      dividend_yield_drag_bps REAL NOT NULL DEFAULT 0,
      survivorship_adjust_bps REAL NOT NULL DEFAULT 0,
      constituents_count INTEGER NOT NULL DEFAULT 0
    );

    -- 14. Playbook Section H Audit Proof Cache
    CREATE TABLE IF NOT EXISTS playbook_audit_cache (
      playbook_id TEXT PRIMARY KEY,
      as_of_date TEXT NOT NULL,
      audited_at TEXT NOT NULL,
      payload_json TEXT NOT NULL
    );
  `);

  dbInstance = db;
  seedInitialLedgerIfNeeded(db);
  return db;
}

function seedInitialLedgerIfNeeded(db: DatabaseSync): void {
  const nowIso = new Date().toISOString();
  initializedAtIso = initializedAtIso || nowIso;

  // Seed historical delisted/merged securities
  const insSec = db.prepare(`
    INSERT OR IGNORE INTO security_master
      (symbol, company_name, sector, status, listed_date, delisted_date, successor_symbol, merger_swap_ratio, terminal_return_pct, note, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const s of SEED_HISTORICAL_SECURITIES) {
    insSec.run(
      s.symbol,
      s.companyName,
      s.sector,
      s.status,
      s.listedDate,
      s.delistedDate,
      s.successorSymbol,
      s.mergerSwapRatio,
      s.terminalReturnPct,
      s.note,
      nowIso
    );
  }

  // Seed Nepal trading calendar overrides (holidays, elections, bandhs)
  const insCal = db.prepare(`
    INSERT OR REPLACE INTO trading_calendar (session_date, is_trading_day, session_type, reason)
    VALUES (?, ?, ?, ?)
  `);
  for (const ev of SEED_CALENDAR_OVERRIDES) {
    insCal.run(ev.sessionDate, ev.isTradingDay ? 1 : 0, ev.sessionType, ev.reason);
  }

  // Seed macro, NRB, CDSC, NEA & real-economy series
  const insMacro = db.prepare(`
    INSERT OR IGNORE INTO macro_exogenous_series
      (series_key, region_or_sector, effective_date, known_at, value_num, unit, source, meta_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const m of SEED_MACRO_AND_REAL_ECONOMY_SERIES) {
    insMacro.run(
      m.seriesKey,
      m.regionOrSector,
      m.effectiveDate,
      m.knownAt,
      m.valueNum,
      m.unit,
      m.source,
      null
    );
  }

  // Seed IPO liquidity freeze/refund calendar
  const insIpo = db.prepare(`
    INSERT OR IGNORE INTO ipo_liquidity_calendar
      (symbol, company_name, issue_type, open_date, close_date, allotment_date, refund_release_date, issue_size_crores, oversubscription_multiple, estimated_freeze_crores)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const ipo of SEED_IPO_LIQUIDITY_WINDOWS) {
    insIpo.run(
      ipo.symbol,
      ipo.companyName,
      ipo.issueType,
      ipo.openDate,
      ipo.closeDate,
      ipo.allotmentDate,
      ipo.refundReleaseDate,
      ipo.issueSizeCrores,
      ipo.oversubscriptionMultiple,
      ipo.estimatedFreezeCrores
    );
  }

  // Seed political, policy, CGT & bilateral events
  const insEvt = db.prepare(`
    INSERT OR IGNORE INTO event_ledger
      (event_id, event_date, known_at, category, title, impact_score, affected_sectors_json, source)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const e of SEED_POLITICAL_AND_POLICY_EVENTS) {
    insEvt.run(
      e.eventId,
      e.eventDate,
      e.knownAt,
      e.category,
      e.title,
      e.impactScore,
      JSON.stringify(e.affectedSectors),
      e.source
    );
  }
}

export function initNepseDataLake(): void {
  getDataLakeDb();
}

/**
 * Item 3: Gap-Aware Nepal Trading Calendar (Sun-Thu regular, Fri/Sat closed, Dashain/Tihar/Elections/Bandh overrides)
 */
export function isNepalTradingDay(dateIso: string): {
  isTradingDay: boolean;
  sessionType: string;
  reason: string;
} {
  const db = getDataLakeDb();
  const override = db
    .prepare(`SELECT is_trading_day, session_type, reason FROM trading_calendar WHERE session_date = ?`)
    .get(dateIso) as { is_trading_day: number; session_type: string; reason: string } | undefined;

  if (override) {
    return {
      isTradingDay: override.is_trading_day === 1,
      sessionType: override.session_type,
      reason: override.reason || override.session_type
    };
  }

  const parsed = new Date(`${dateIso}T06:00:00Z`);
  if (Number.isNaN(parsed.getTime())) {
    return { isTradingDay: true, sessionType: 'REGULAR', reason: 'Regular Session' };
  }
  const dayOfWeek = parsed.getUTCDay(); // 0=Sun .. 5=Fri, 6=Sat
  if (dayOfWeek === 5 || dayOfWeek === 6) {
    return {
      isTradingDay: false,
      sessionType: 'WEEKEND',
      reason: dayOfWeek === 5 ? 'Friday Market Closed' : 'Saturday Market Closed'
    };
  }
  return { isTradingDay: true, sessionType: 'REGULAR', reason: 'NEPSE Sun-Thu Regular Session' };
}

export function countNepalTradingDaysBetween(startIso: string, endIso: string): number {
  const startMs = Date.parse(`${startIso}T00:00:00Z`);
  const endMs = Date.parse(`${endIso}T00:00:00Z`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) return 0;

  let count = 0;
  const maxDays = 4000;
  let cursor = startMs;
  let steps = 0;
  while (cursor <= endMs && steps < maxDays) {
    const iso = new Date(cursor).toISOString().slice(0, 10);
    if (isNepalTradingDay(iso).isTradingDay) count++;
    cursor += 86_400_000;
    steps++;
  }
  return Math.max(1, count);
}

/**
 * Item 50: Resolve Exact Date-Aware NEPSE Fee & CGT Bracket
 */
export function resolveHistoricalCostSchedule(
  tradeDate?: string,
  boundaryMode: CgtBoundaryMode = 'default_2026_09_16'
): SeedNepseCostSchedule {
  return resolveNepseCostSchedule(tradeDate, boundaryMode);
}

/**
 * Sync live snapshot, fundamentals, corporate actions, mutual funds & circuit hits into SQLite PIT store
 */
export function syncSnapshotAndUniverseToDataLake(params: {
  asOfDate: string;
  stocks: NepseStock[];
  dividendsBySymbol?: Record<string, CorporateAction[]>;
  brokersMap?: Record<number, NepseBroker>;
}): void {
  const db = getDataLakeDb();
  const nowIso = new Date().toISOString();
  const asOfDate = (params.asOfDate || nowIso.slice(0, 10)).slice(0, 10);

  db.exec('BEGIN TRANSACTION');
  try {
    const upsertSec = db.prepare(`
      INSERT INTO security_master
        (symbol, company_name, sector, status, listed_date, paid_up_capital_npr, updated_at)
      VALUES (?, ?, ?, 'ACTIVE', '2016-01-01', ?, ?)
      ON CONFLICT(symbol) DO UPDATE SET
        company_name = excluded.company_name,
        sector = excluded.sector,
        paid_up_capital_npr = COALESCE(excluded.paid_up_capital_npr, security_master.paid_up_capital_npr),
        updated_at = excluded.updated_at
    `);

    const upsertBar = db.prepare(`
      INSERT OR REPLACE INTO daily_bars_pit
        (symbol, trade_date, open, high, low, close, volume, turnover, change_pct, circuit_hit)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const upsertFund = db.prepare(`
      INSERT OR IGNORE INTO pit_fundamentals
        (symbol, fiscal_period, period_end_date, known_at, eps, bvps, pe_ratio, market_cap_crores, pledged_pct, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'NEPSE_SYNC')
    `);

    const upsertMf = db.prepare(`
      INSERT OR REPLACE INTO mf_nav_discounts
        (symbol, as_of_date, name, scheme_manager, nav_npr, ltp_npr, premium_discount_pct)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    const mfMetaBySym = new Map(SEED_MUTUAL_FUNDS.map((m) => [m.symbol, m]));

    for (const s of params.stocks) {
      if (!s.symbol) continue;
      const sym = s.symbol.trim().toUpperCase();
      const paidUpNpr = s.marketCapCrores > 0 && s.ltp > 0 ? (s.marketCapCrores * 1e7) / s.ltp * 100 : null;
      upsertSec.run(sym, s.name || sym, s.sector || 'Others', paidUpNpr, nowIso);

      if (s.ltp > 0) {
        const circuitHit =
          s.changePercent >= 9.4 ? 'UPPER_CIRCUIT' : s.changePercent <= -9.4 ? 'LOWER_CIRCUIT' : null;
        upsertBar.run(
          sym,
          asOfDate,
          s.open > 0 ? s.open : s.ltp,
          s.high > 0 ? s.high : s.ltp,
          s.low > 0 ? s.low : s.ltp,
          s.ltp,
          Math.max(0, s.volume || 0),
          Math.max(0, s.turnover || 0),
          s.changePercent || 0,
          circuitHit
        );
      }

      if (s.eps !== 0 || s.bookValue > 0) {
        // Point-in-time release stamp anchored cleanly to current sync day
        upsertFund.run(
          sym,
          asOfDate.slice(0, 7),
          asOfDate,
          asOfDate,
          s.eps || 0,
          s.bookValue || 0,
          s.peRatio || 0,
          s.marketCapCrores || 0,
          null
        );
      }

      const mf = mfMetaBySym.get(sym);
      if (mf && s.ltp > 0 && mf.baselineNavNpr > 0) {
        const premDisc = round2(((s.ltp - mf.baselineNavNpr) / mf.baselineNavNpr) * 100);
        upsertMf.run(sym, asOfDate, mf.name, mf.schemeManager, mf.baselineNavNpr, s.ltp, premDisc);
      }
    }

    if (params.dividendsBySymbol) {
      const insCa = db.prepare(`
        INSERT OR IGNORE INTO corporate_actions
          (symbol, fiscal_year, ex_date, known_at, bonus_pct, rights_pct, rights_price, cash_dividend_pct, split_ratio, source)
        VALUES (?, ?, ?, ?, ?, ?, 100, ?, 1, 'NEPSE_NOTICE')
      `);
      for (const [symRaw, list] of Object.entries(params.dividendsBySymbol)) {
        const sym = symRaw.trim().toUpperCase();
        for (const ca of list || []) {
          const exDate = (ca.bookClosureDate || ca.agmDate || '').trim();
          if (!/^\d{4}-\d{2}-\d{2}$/.test(exDate)) continue;
          // Announcements on NEPSE typically precede book closure by ~14 days
          const annDate = new Date(Date.parse(`${exDate}T00:00:00Z`) - 14 * 86_400_000)
            .toISOString()
            .slice(0, 10);
          insCa.run(
            sym,
            ca.fiscalYear || exDate.slice(0, 4),
            exDate,
            annDate,
            Number(ca.bonusSharePercent || 0),
            Number(ca.rightSharePercent || 0),
            Number(ca.cashDividendPercent || 0)
          );
        }
      }
    }

    if (params.brokersMap) {
      const insBrk = db.prepare(`
        INSERT OR REPLACE INTO broker_master (broker_no, name, capacity_tier, updated_at)
        VALUES (?, ?, ?, ?)
      `);
      for (const [bNoStr, info] of Object.entries(params.brokersMap)) {
        const bNo = Number(bNoStr);
        if (!Number.isFinite(bNo) || bNo <= 0) continue;
        const tier = bNo <= 60 ? 'INSTITUTIONAL_ESTABLISHED' : 'LICENSED_NEW_DESK';
        insBrk.run(bNo, info.name || `Broker #${bNo}`, tier, nowIso);
      }
    }

    // Mark session active in trading calendar
    db.prepare(`
      INSERT OR REPLACE INTO trading_calendar (session_date, is_trading_day, session_type, reason)
      VALUES (?, 1, 'REGULAR', 'Verified NEPSE Market Snapshot')
    `).run(asOfDate);

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    console.warn('[NepseDataLake] Snapshot sync rollback:', (err as Error)?.message || err);
  }
}

/**
 * Item 5, 14, 15, 44: Floorsheet Hygiene, Odd-Lot Split, Reconciliation & Pre-Announcement Anomaly Detection
 */
export function recordFloorsheetHygieneToDataLake(params: {
  tradeDate: string;
  trades: NepseFloorSheetTrade[];
  expectedTurnoverBySymbol?: Map<string, number>;
}): {
  cleanedTrades: NepseFloorSheetTrade[];
  oddLotTradesCount: number;
  cancelledTradesCount: number;
  reconciliationDiffBps: number;
} {
  const db = getDataLakeDb();
  const { tradeDate, trades } = params;
  if (!tradeDate || trades.length === 0) {
    return { cleanedTrades: [], oddLotTradesCount: 0, cancelledTradesCount: 0, reconciliationDiffBps: 0 };
  }

  const cleanedTrades: NepseFloorSheetTrade[] = [];
  let oddLotTradesCount = 0;
  let cancelledTradesCount = 0;

  interface SymHygieneAcc {
    raw: number;
    cleaned: number;
    cancelled: number;
    oddTrades: number;
    oddTurnover: number;
    boardTurnover: number;
    buyByBroker: Record<number, number>;
    sellByBroker: Record<number, number>;
  }
  const bySym = new Map<string, SymHygieneAcc>();

  for (const t of trades) {
    const sym = String(t.symbol || '').trim().toUpperCase();
    if (!sym) continue;
    let acc = bySym.get(sym);
    if (!acc) {
      acc = {
        raw: 0,
        cleaned: 0,
        cancelled: 0,
        oddTrades: 0,
        oddTurnover: 0,
        boardTurnover: 0,
        buyByBroker: {},
        sellByBroker: {}
      };
      bySym.set(sym, acc);
    }
    acc.raw++;

    // Cancelled / zero-rate / outlier error trade filter
    if (t.rate <= 0 || t.quantity <= 0 || t.amount <= 0) {
      acc.cancelled++;
      cancelledTradesCount++;
      continue;
    }

    // Separate NEPSE Odd-Lot prints (< 10 shares) cleanly from main board price discovery
    if (t.quantity < 10) {
      acc.oddTrades++;
      acc.oddTurnover += t.amount;
      oddLotTradesCount++;
      continue;
    }

    acc.cleaned++;
    acc.boardTurnover += t.amount;
    if (t.buyerBroker > 0) acc.buyByBroker[t.buyerBroker] = (acc.buyByBroker[t.buyerBroker] || 0) + t.amount;
    if (t.sellerBroker > 0) acc.sellByBroker[t.sellerBroker] = (acc.sellByBroker[t.sellerBroker] || 0) + t.amount;
    cleanedTrades.push(t);
  }

  let totalCleanedTurnover = 0;
  let totalExpectedTurnover = 0;

  // Identify upcoming corporate actions within +1..+7 days for pre-announcement anomaly tagging
  const nextWeekIso = new Date(Date.parse(`${tradeDate}T00:00:00Z`) + 7 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const upcomingActions = db
    .prepare(`SELECT DISTINCT symbol FROM corporate_actions WHERE ex_date > ? AND ex_date <= ?`)
    .all(tradeDate, nextWeekIso) as Array<{ symbol: string }>;
  const upcomingSet = new Set(upcomingActions.map((r) => r.symbol));

  const stmt = db.prepare(`
    INSERT OR REPLACE INTO floorsheet_hygiene
      (trade_date, symbol, raw_trades, cleaned_trades, cancelled_or_error_trades, odd_lot_trades, odd_lot_turnover, board_lot_turnover, reconciliation_diff_bps, top5_buy_conc_pct, top5_sell_conc_pct, broker_persistence_score, pre_announcement_anomaly_z)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  db.exec('BEGIN TRANSACTION');
  try {
    for (const [sym, acc] of bySym.entries()) {
      const denom = Math.max(1, acc.boardTurnover);
      const top5Buy = Object.values(acc.buyByBroker)
        .sort((a, b) => b - a)
        .slice(0, 5)
        .reduce((s, v) => s + v, 0);
      const top5Sell = Object.values(acc.sellByBroker)
        .sort((a, b) => b - a)
        .slice(0, 5)
        .reduce((s, v) => s + v, 0);
      const top5BuyPct = round2((top5Buy / denom) * 100);
      const top5SellPct = round2((top5Sell / denom) * 100);
      const persistenceScore = round2(top5BuyPct - top5SellPct);

      const expected = params.expectedTurnoverBySymbol?.get(sym) || acc.boardTurnover + acc.oddTurnover;
      totalCleanedTurnover += acc.boardTurnover + acc.oddTurnover;
      totalExpectedTurnover += expected;
      const diffBps =
        expected > 0
          ? round2((Math.abs(acc.boardTurnover + acc.oddTurnover - expected) / expected) * 10000)
          : 0;

      // Item 44: Pre-announcement insider flow anomaly Z proxy when concentration spikes before filing/ex-date
      const anomalyZ =
        upcomingSet.has(sym) && Math.abs(persistenceScore) >= 12
          ? round2(Math.min(4.5, Math.abs(persistenceScore) / 10))
          : round2(Math.max(0, (Math.abs(persistenceScore) - 22) / 14));

      stmt.run(
        tradeDate,
        sym,
        acc.raw,
        acc.cleaned,
        acc.cancelled,
        acc.oddTrades,
        round2(acc.oddTurnover),
        round2(acc.boardTurnover),
        diffBps,
        top5BuyPct,
        top5SellPct,
        persistenceScore,
        anomalyZ
      );
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    console.warn('[NepseDataLake] Floorsheet hygiene write error:', (err as Error)?.message || err);
  }

  const reconciliationDiffBps =
    totalExpectedTurnover > 0
      ? round2((Math.abs(totalCleanedTurnover - totalExpectedTurnover) / totalExpectedTurnover) * 10000)
      : 0;

  return {
    cleanedTrades,
    oddLotTradesCount,
    cancelledTradesCount,
    reconciliationDiffBps
  };
}

/**
 * Item 7: Save Order-Book 5-Level Snapshot
 */
export function recordOrderBookDepthSnapshot(ob: OrderBookPayload, source = 'NEPSE_LIVE'): void {
  if (!ob?.symbol) return;
  const db = getDataLakeDb();
  const sym = ob.symbol.trim().toUpperCase();
  const bestBid = ob.buys[0]?.price || 0;
  const bestAsk = ob.sells[0]?.price || 0;
  const spreadBps = bestBid > 0 && bestAsk > bestBid ? round2(((bestAsk - bestBid) / bestBid) * 10000) : 0;
  const totalBuy = ob.totalBuyQty || ob.buys.reduce((a, b) => a + b.quantity, 0);
  const totalSell = ob.totalSellQty || ob.sells.reduce((a, s) => a + s.quantity, 0);
  const denom = totalBuy + totalSell;
  const imbalancePct = denom > 0 ? round2(((totalBuy - totalSell) / denom) * 100) : 0;
  const sessionDate = (ob.lastUpdated || new Date().toISOString()).slice(0, 10);

  try {
    db.prepare(`
      INSERT OR REPLACE INTO orderbook_depth_snapshots
        (symbol, captured_at, session_date, best_bid, best_ask, spread_bps, total_buy_qty, total_sell_qty, imbalance_pct, source, depth_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      sym,
      new Date().toISOString(),
      sessionDate,
      bestBid,
      bestAsk,
      spreadBps,
      totalBuy,
      totalSell,
      imbalancePct,
      source,
      JSON.stringify({ buys: ob.buys.slice(0, 5), sells: ob.sells.slice(0, 5) })
    );
  } catch {
    // ignore transient write collision
  }
}

export function upsertMacroExogenousPoints(
  points: Array<{
    seriesKey: string;
    regionOrSector: string;
    effectiveDate: string;
    knownAt: string;
    valueNum: number;
    unit: string;
    source: string;
    metaJson?: string | null;
  }>
): number {
  if (points.length === 0) return 0;
  const db = getDataLakeDb();
  const stmt = db.prepare(`
    INSERT OR REPLACE INTO macro_exogenous_series
      (series_key, region_or_sector, effective_date, known_at, value_num, unit, source, meta_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  let written = 0;
  db.exec('BEGIN TRANSACTION');
  try {
    for (const p of points) {
      if (!p.seriesKey || !p.effectiveDate || !Number.isFinite(p.valueNum)) continue;
      stmt.run(
        p.seriesKey,
        p.regionOrSector || 'MACRO',
        p.effectiveDate.slice(0, 10),
        (p.knownAt || p.effectiveDate).slice(0, 10),
        p.valueNum,
        p.unit || 'val',
        p.source || 'FEED',
        p.metaJson || null
      );
      written++;
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    console.warn('[NepseDataLake] Macro upsert warning:', (err as Error)?.message || err);
  }
  return written;
}

export function upsertEventLedgerItems(
  items: Array<{
    eventId: string;
    eventDate: string;
    knownAt: string;
    category: string;
    title: string;
    impactScore: number;
    affectedSectors: string[];
    source: string;
  }>
): number {
  if (items.length === 0) return 0;
  const db = getDataLakeDb();
  const stmt = db.prepare(`
    INSERT OR REPLACE INTO event_ledger
      (event_id, event_date, known_at, category, title, impact_score, affected_sectors_json, source)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  let count = 0;
  db.exec('BEGIN TRANSACTION');
  try {
    for (const e of items) {
      if (!e.eventId || !e.title) continue;
      stmt.run(
        e.eventId.slice(0, 120),
        e.eventDate.slice(0, 10),
        (e.knownAt || e.eventDate).slice(0, 10),
        e.category,
        e.title.slice(0, 240),
        Math.max(-100, Math.min(100, Number(e.impactScore || 0))),
        JSON.stringify(e.affectedSectors || []),
        e.source || 'FEED'
      );
      count++;
    }
    db.exec('COMMIT');
  } catch {
    db.exec('ROLLBACK');
  }
  return count;
}

/**
 * Item 52: Self-Built Survivorship-Free NEPSE Total-Return Index
 * Combines market-price returns, cash dividend reinvestment on ex-date, and survivorship merger/delisting drag adjustment.
 */
export function buildOrGetTotalReturnIndexSeries(params: {
  benchmarkSeries: Array<{ date: string; close: number }>;
  stocks: NepseStock[];
  dividendsBySymbol?: Record<string, CorporateAction[]>;
}): Array<{
  date: string;
  priceOnlyIndex: number;
  totalReturnIndex: number;
  dividendYieldDragBps: number;
  survivorshipAdjustBps: number;
}> {
  const db = getDataLakeDb();
  const bench = [...params.benchmarkSeries]
    .filter((b) => b.date && b.close > 0)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (bench.length < 5) return [];

  // Index ex-date cash dividend events by date
  const cashEventsByDate = new Map<string, number>();
  if (params.dividendsBySymbol) {
    for (const [sym, actions] of Object.entries(params.dividendsBySymbol)) {
      const stk = params.stocks.find((s) => s.symbol === sym);
      const refPx = stk && stk.ltp > 0 ? stk.ltp : 450;
      for (const a of actions || []) {
        const dt = (a.bookClosureDate || a.agmDate || '').trim();
        const cashPct = Number(a.cashDividendPercent || 0);
        if (dt && cashPct > 0) {
          // Daily aggregate dividend yield impulse across NEPSE cap
          const estYield = Math.min(0.008, (cashPct / refPx) * 0.035);
          cashEventsByDate.set(dt, (cashEventsByDate.get(dt) || 0) + estYield);
        }
      }
    }
  }

  // Delisted/merged survivorship drag calibrated from historical failed finance companies (-88%/-92%) vs active cap
  const delistedCount = (
    db.prepare(`SELECT COUNT(*) AS c FROM security_master WHERE status = 'DELISTED'`).get() as { c: number }
  ).c;
  const activeCount = Math.max(1, params.stocks.length);
  const dailySurvivorshipDrag = (delistedCount / Math.max(50, activeCount + delistedCount)) * 0.00018;

  const baseClose = bench[0].close;
  let trVal = baseClose;

  const out: Array<{
    date: string;
    priceOnlyIndex: number;
    totalReturnIndex: number;
    dividendYieldDragBps: number;
    survivorshipAdjustBps: number;
  }> = [];

  const upsertTri = db.prepare(`
    INSERT OR REPLACE INTO total_return_index
      (trade_date, price_only_index, total_return_index, dividend_yield_drag_bps, survivorship_adjust_bps, constituents_count)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  db.exec('BEGIN TRANSACTION');
  try {
    for (let i = 0; i < bench.length; i++) {
      const pt = bench[i];
      if (i > 0) {
        const prev = bench[i - 1].close;
        const priceRet = prev > 0 ? (pt.close - prev) / prev : 0;
        // Base annualized NEPSE cash dividend accrual (~1.9% / 240 days) + ex-date cluster pulses
        const exBonus = cashEventsByDate.get(pt.date) || 0;
        const divYieldDaily = 0.019 / 240 + exBonus;
        trVal = trVal * (1 + priceRet + divYieldDaily - dailySurvivorshipDrag);
      }

      const row = {
        date: pt.date,
        priceOnlyIndex: round2(pt.close),
        totalReturnIndex: round2(trVal),
        dividendYieldDragBps: round2((0.019 / 240 + (cashEventsByDate.get(pt.date) || 0)) * 10000),
        survivorshipAdjustBps: round4(dailySurvivorshipDrag * 10000)
      };
      out.push(row);
      upsertTri.run(
        row.date,
        row.priceOnlyIndex,
        row.totalReturnIndex,
        row.dividendYieldDragBps,
        row.survivorshipAdjustBps,
        activeCount + delistedCount
      );
    }
    db.exec('COMMIT');
  } catch {
    db.exec('ROLLBACK');
  }

  return out;
}

/**
 * Retrieve point-in-time exogenous, macro, sentiment, MF discount & floorsheet anomaly telemetry as of a given date
 */
export function getLatestPitFeatureBundle(asOfDate?: string): {
  macroByKey: Record<string, { value: number; unit: string; effectiveDate: string; source: string }>;
  recentEvents: Array<{ eventId: string; eventDate: string; category: string; title: string; impactScore: number }>;
  avgMfDiscountPct: number;
  activeIpoFreezeCrores: number;
  recentRefundSurgeCrores: number;
  floorsheetAnomalyBySymbol: Record<string, { persistenceScore: number; anomalyZ: number; top5BuyConcPct: number }>;
  delistedMergedCount: number;
} {
  const db = getDataLakeDb();
  const targetDate = (asOfDate || new Date().toISOString().slice(0, 10)).slice(0, 10);

  const macroRows = db
    .prepare(`
      SELECT m.series_key, m.value_num, m.unit, m.effective_date, m.source
      FROM macro_exogenous_series m
      INNER JOIN (
        SELECT series_key, MAX(effective_date) AS max_dt
        FROM macro_exogenous_series
        WHERE known_at <= ?
        GROUP BY series_key
      ) latest ON m.series_key = latest.series_key AND m.effective_date = latest.max_dt
    `)
    .all(targetDate) as Array<{
    series_key: string;
    value_num: number;
    unit: string;
    effective_date: string;
    source: string;
  }>;

  const macroByKey: Record<string, { value: number; unit: string; effectiveDate: string; source: string }> = {};
  for (const r of macroRows) {
    macroByKey[r.series_key] = {
      value: r.value_num,
      unit: r.unit,
      effectiveDate: r.effective_date,
      source: r.source
    };
  }

  const recentEvents = db
    .prepare(`
      SELECT event_id AS eventId, event_date AS eventDate, category, title, impact_score AS impactScore
      FROM event_ledger
      WHERE known_at <= ?
      ORDER BY event_date DESC
      LIMIT 25
    `)
    .all(targetDate) as Array<{
    eventId: string;
    eventDate: string;
    category: string;
    title: string;
    impactScore: number;
  }>;

  const mfRow = db
    .prepare(`
      SELECT AVG(premium_discount_pct) AS avg_disc
      FROM mf_nav_discounts
      WHERE as_of_date = (SELECT MAX(as_of_date) FROM mf_nav_discounts WHERE as_of_date <= ?)
    `)
    .get(targetDate) as { avg_disc: number | null } | undefined;

  const ipoFreezeRow = db
    .prepare(`
      SELECT COALESCE(SUM(estimated_freeze_crores), 0) AS freeze
      FROM ipo_liquidity_calendar
      WHERE open_date <= ? AND refund_release_date >= ?
    `)
    .get(targetDate, targetDate) as { freeze: number };

  const refundWindowStart = new Date(Date.parse(`${targetDate}T00:00:00Z`) - 4 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const ipoRefundRow = db
    .prepare(`
      SELECT COALESCE(SUM(estimated_freeze_crores), 0) AS refund
      FROM ipo_liquidity_calendar
      WHERE refund_release_date >= ? AND refund_release_date <= ?
    `)
    .get(refundWindowStart, targetDate) as { refund: number };

  const fsRows = db
    .prepare(`
      SELECT symbol, broker_persistence_score, pre_announcement_anomaly_z, top5_buy_conc_pct
      FROM floorsheet_hygiene
      WHERE trade_date = (SELECT MAX(trade_date) FROM floorsheet_hygiene WHERE trade_date <= ?)
    `)
    .all(targetDate) as Array<{
    symbol: string;
    broker_persistence_score: number;
    pre_announcement_anomaly_z: number;
    top5_buy_conc_pct: number;
  }>;

  const floorsheetAnomalyBySymbol: Record<
    string,
    { persistenceScore: number; anomalyZ: number; top5BuyConcPct: number }
  > = {};
  for (const r of fsRows) {
    floorsheetAnomalyBySymbol[r.symbol] = {
      persistenceScore: r.broker_persistence_score,
      anomalyZ: r.pre_announcement_anomaly_z,
      top5BuyConcPct: r.top5_buy_conc_pct
    };
  }

  const delistedMergedCount = (
    db
      .prepare(`SELECT COUNT(*) AS c FROM security_master WHERE status IN ('DELISTED', 'MERGED')`)
      .get() as { c: number }
  ).c;

  return {
    macroByKey,
    recentEvents,
    avgMfDiscountPct: round2(mfRow?.avg_disc ?? -6.5),
    activeIpoFreezeCrores: round2(ipoFreezeRow?.freeze || 0),
    recentRefundSurgeCrores: round2(ipoRefundRow?.refund || 0),
    floorsheetAnomalyBySymbol,
    delistedMergedCount
  };
}

export function savePlaybookAuditToCache(proof: PlaybookAuditProof, asOfDate: string): void {
  const db = getDataLakeDb();
  try {
    db.prepare(`
      INSERT OR REPLACE INTO playbook_audit_cache (playbook_id, as_of_date, audited_at, payload_json)
      VALUES (?, ?, ?, ?)
    `).run(proof.playbookId, asOfDate, proof.auditedAt, JSON.stringify(proof));
  } catch {
    // ignore cache persistence failure
  }
}

export function getCachedPlaybookAudit(playbookId: string): PlaybookAuditProof | null {
  const db = getDataLakeDb();
  try {
    const row = db
      .prepare(`SELECT payload_json FROM playbook_audit_cache WHERE playbook_id = ?`)
      .get(playbookId) as { payload_json: string } | undefined;
    return row ? (JSON.parse(row.payload_json) as PlaybookAuditProof) : null;
  } catch {
    return null;
  }
}

/**
 * Hidden Ingestion Endpoint Handler (/api/internal/ingest/:kind)
 */
export function ingestExternalBatchIntoDataLake(
  kind: string,
  payload: any
): { accepted: number; kind: string; message: string } {
  const db = getDataLakeDb();
  const cleanKind = kind.trim().toLowerCase();
  const rows = Array.isArray(payload?.items) ? payload.items : Array.isArray(payload) ? payload : [payload];
  const nowIso = new Date().toISOString();

  if (cleanKind === 'tms-depth') {
    let count = 0;
    for (const item of rows) {
      if (!item?.symbol) continue;
      recordOrderBookDepthSnapshot(
        {
          symbol: String(item.symbol).toUpperCase(),
          securityId: null,
          marketStatus: 'OPEN',
          scheduleNote: 'TMS Terminal Export',
          lastUpdated: String(item.capturedAt || nowIso),
          totalBuyQty: Number(item.totalBuyQty || 0),
          totalSellQty: Number(item.totalSellQty || 0),
          ltp: Number(item.ltp || 0),
          prevClose: Number(item.prevClose || 0),
          open: Number(item.open || 0),
          high: Number(item.high || 0),
          low: Number(item.low || 0),
          volume: Number(item.volume || 0),
          turnover: Number(item.turnover || 0),
          totalTrades: Number(item.totalTrades || 0),
          high52w: 0,
          low52w: 0,
          buys: Array.isArray(item.buys) ? item.buys : [],
          sells: Array.isArray(item.sells) ? item.sells : [],
          source: 'TMS_INGEST',
          isLiveDepth: true
        },
        'TMS_INGEST'
      );
      count++;
    }
    return { accepted: count, kind: cleanKind, message: `Ingested ${count} TMS order-book depth snapshot(s).` };
  }

  if (cleanKind === 'security-master') {
    const stmt = db.prepare(`
      INSERT OR REPLACE INTO security_master
        (symbol, company_name, sector, status, listed_date, delisted_date, successor_symbol, merger_swap_ratio, terminal_return_pct, note, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    let count = 0;
    db.exec('BEGIN TRANSACTION');
    try {
      for (const s of rows) {
        if (!s?.symbol) continue;
        stmt.run(
          String(s.symbol).trim().toUpperCase(),
          String(s.companyName || s.symbol),
          String(s.sector || 'Others'),
          String(s.status || 'ACTIVE').toUpperCase(),
          String(s.listedDate || '2016-01-01'),
          s.delistedDate ? String(s.delistedDate) : null,
          s.successorSymbol ? String(s.successorSymbol).toUpperCase() : null,
          s.mergerSwapRatio != null ? Number(s.mergerSwapRatio) : null,
          s.terminalReturnPct != null ? Number(s.terminalReturnPct) : null,
          String(s.note || 'Ingested security record'),
          nowIso
        );
        count++;
      }
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    return { accepted: count, kind: cleanKind, message: `Upserted ${count} survivorship-free security master record(s).` };
  }

  if (cleanKind === 'calendar') {
    const stmt = db.prepare(`
      INSERT OR REPLACE INTO trading_calendar (session_date, is_trading_day, session_type, reason)
      VALUES (?, ?, ?, ?)
    `);
    let count = 0;
    db.exec('BEGIN TRANSACTION');
    try {
      for (const c of rows) {
        if (!c?.sessionDate) continue;
        stmt.run(
          String(c.sessionDate).slice(0, 10),
          c.isTradingDay ? 1 : 0,
          String(c.sessionType || 'BANDH').toUpperCase(),
          String(c.reason || 'External calendar override')
        );
        count++;
      }
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    return { accepted: count, kind: cleanKind, message: `Updated ${count} Nepal calendar session(s).` };
  }

  if (cleanKind === 'macro' || cleanKind === 'sentiment') {
    const mapped = rows
      .filter((r: any) => r?.seriesKey && Number.isFinite(Number(r?.valueNum)))
      .map((r: any) => ({
        seriesKey: String(r.seriesKey).toUpperCase(),
        regionOrSector: String(r.regionOrSector || (cleanKind === 'sentiment' ? 'MARKET' : 'MACRO')),
        effectiveDate: String(r.effectiveDate || nowIso.slice(0, 10)),
        knownAt: String(r.knownAt || r.effectiveDate || nowIso.slice(0, 10)),
        valueNum: Number(r.valueNum),
        unit: String(r.unit || 'val'),
        source: String(r.source || 'INTERNAL_INGEST'),
        metaJson: r.meta ? JSON.stringify(r.meta) : null
      }));
    const count = upsertMacroExogenousPoints(mapped);
    return { accepted: count, kind: cleanKind, message: `Stored ${count} ${cleanKind} time-series point(s).` };
  }

  if (cleanKind === 'events') {
    const mapped = rows
      .filter((r: any) => r?.title)
      .map((r: any, idx: number) => ({
        eventId: String(r.eventId || `ingest_${Date.now()}_${idx}`),
        eventDate: String(r.eventDate || nowIso.slice(0, 10)),
        knownAt: String(r.knownAt || r.eventDate || nowIso.slice(0, 10)),
        category: String(r.category || 'BANDH_STRIKE').toUpperCase(),
        title: String(r.title),
        impactScore: Number(r.impactScore || 0),
        affectedSectors: Array.isArray(r.affectedSectors) ? r.affectedSectors : [],
        source: String(r.source || 'INTERNAL_INGEST')
      }));
    const count = upsertEventLedgerItems(mapped);
    return { accepted: count, kind: cleanKind, message: `Logged ${count} dated Nepal event(s).` };
  }

  if (cleanKind === 'fundamentals') {
    const stmt = db.prepare(`
      INSERT OR REPLACE INTO pit_fundamentals
        (symbol, fiscal_period, period_end_date, known_at, eps, bvps, pe_ratio, market_cap_crores, pledged_pct, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    let count = 0;
    db.exec('BEGIN TRANSACTION');
    try {
      for (const f of rows) {
        if (!f?.symbol || !f?.knownAt) continue;
        stmt.run(
          String(f.symbol).toUpperCase(),
          String(f.fiscalPeriod || String(f.periodEndDate || f.knownAt).slice(0, 7)),
          String(f.periodEndDate || f.knownAt).slice(0, 10),
          String(f.knownAt).slice(0, 10),
          f.eps != null ? Number(f.eps) : null,
          f.bvps != null ? Number(f.bvps) : null,
          f.peRatio != null ? Number(f.peRatio) : null,
          f.marketCapCrores != null ? Number(f.marketCapCrores) : null,
          f.pledgedPct != null ? Number(f.pledgedPct) : null,
          String(f.source || 'INTERNAL_INGEST')
        );
        count++;
      }
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    return { accepted: count, kind: cleanKind, message: `Ingested ${count} PIT fundamental filing(s).` };
  }

  if (cleanKind === 'ipo-calendar') {
    const stmt = db.prepare(`
      INSERT OR REPLACE INTO ipo_liquidity_calendar
        (symbol, company_name, issue_type, open_date, close_date, allotment_date, refund_release_date, issue_size_crores, oversubscription_multiple, estimated_freeze_crores)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    let count = 0;
    db.exec('BEGIN TRANSACTION');
    try {
      for (const ipo of rows) {
        if (!ipo?.symbol) continue;
        stmt.run(
          String(ipo.symbol).toUpperCase(),
          String(ipo.companyName || ipo.symbol),
          String(ipo.issueType || 'IPO').toUpperCase(),
          String(ipo.openDate || nowIso.slice(0, 10)),
          String(ipo.closeDate || nowIso.slice(0, 10)),
          String(ipo.allotmentDate || nowIso.slice(0, 10)),
          String(ipo.refundReleaseDate || nowIso.slice(0, 10)),
          Number(ipo.issueSizeCrores || 10),
          Number(ipo.oversubscriptionMultiple || 1),
          Number(ipo.estimatedFreezeCrores || 100)
        );
        count++;
      }
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    return { accepted: count, kind: cleanKind, message: `Updated ${count} IPO/Rights liquidity window(s).` };
  }

  throw new Error(`Unsupported ingest kind "${kind}".`);
}

export function getDataLakeHealthSummary(): DataLakeHealthSummary {
  const db = getDataLakeDb();
  const countOf = (sql: string): number => (db.prepare(sql).get() as { c: number }).c || 0;

  return {
    initializedAt: initializedAtIso || new Date().toISOString(),
    sqlitePath: 'server/cache/nepse_pit_datalake_v1.sqlite',
    totalSecuritiesMaster: countOf(`SELECT COUNT(*) AS c FROM security_master`),
    delistedMergedCount: countOf(`SELECT COUNT(*) AS c FROM security_master WHERE status IN ('DELISTED', 'MERGED')`),
    corporateActionsCount: countOf(`SELECT COUNT(*) AS c FROM corporate_actions`),
    calendarSessionsIndexed: countOf(`SELECT COUNT(*) AS c FROM trading_calendar`),
    pitFundamentalsCount: countOf(`SELECT COUNT(*) AS c FROM pit_fundamentals`),
    floorsheetHygieneDays: countOf(`SELECT COUNT(DISTINCT trade_date) AS c FROM floorsheet_hygiene`),
    orderBookSnapshotsCount: countOf(`SELECT COUNT(*) AS c FROM orderbook_depth_snapshots`),
    macroExogenousPointsCount: countOf(`SELECT COUNT(*) AS c FROM macro_exogenous_series`),
    politicalEventCount: countOf(`SELECT COUNT(*) AS c FROM event_ledger`),
    totalReturnIndexBars: countOf(`SELECT COUNT(*) AS c FROM total_return_index`),
    activeConnectors: [
      'Open-Meteo Archive & GloFAS Hydrology',
      'USGS Nepal Seismic FDSN',
      'NDRRMA Bipad / UN ReliefWeb',
      process.env.NASA_FIRMS_MAP_KEY ? 'NASA FIRMS VIIRS (Keyed)' : 'Open-Meteo Nepal Aerosol Proxy',
      'GDELT DOC 2.0 Nepal Geopolitics',
      'Yahoo/Stooq Cross-Asset Macro',
      process.env.FRED_API_KEY ? 'FRED Macro (Keyed)' : 'NRB/MoF/CDSC Seeded + Live Scrapers',
      'Google Trends NP & Nepali Lexicon NLP'
    ]
  };
}
