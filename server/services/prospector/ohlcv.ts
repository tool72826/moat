/**
 * OHLCV COLLECTOR & ARCHIVE (Phase 1 — data-acquisition)
 * ------------------------------------------------------------------
 * Collects per-symbol unadjusted DailyBar OHLCV series from:
 *   1. Official NEPSE security history API (T0) via ProspectorApi
 *   2. Community company-wise OHLCV CSV archive (T1) as historical backfill
 *
 * Every row passes the Phase 0 DailyBar / close-tier contract before
 * entering parsed/ohlcv/<SYMBOL>.jsonl; defects are quarantined and
 * counted honestly in manifests/ohlcv.json.
 */

import { validateDailyBar, type DailyBar } from '../engine-core/contracts';
import { validateDailyBarClose } from '../engine-core/datafloor';
import type { CollectorReport, ProspectorApi, SecurityListItem } from './types';
import { readJson, readText, writeJson, writeJsonl, writeText } from './store';

const COMMUNITY_OHLCV_RAW = 'https://raw.githubusercontent.com/Aabishkar2/nepse-data/main/data/company-wise';
const OHLCV_MANIFEST_PATH = 'manifests/ohlcv.json';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface OhlcvSymbolManifest {
  symbol: string;
  source: 'official-api' | 'community-csv';
  rowsTotal: number;
  strictValid: number;
  closeTierValid: number;
  rowsQuarantined: number;
  firstDate: string | null;
  lastDate: string | null;
  fetchedAt: string;
}

export interface OhlcvOptions {
  symbols?: string[];
  from?: string;
  to?: string;
  limit?: number;
  force?: boolean;
  includeArchiveFallback?: boolean;
  delayMs?: number;
}

function parseCommunityCsv(symbol: string, csv: string): unknown[] {
  const lines = csv.split(/\r?\n/).filter((l) => l.trim() !== '');
  if (lines.length < 2) return [];
  const header = lines[0].split(',').map((h) => h.trim().toLowerCase());
  const col = (names: string[]) => header.findIndex((h) => names.includes(h));

  const idxDate = col(['published_date', 'businessdate', 'date']);
  const idxOpen = col(['open', 'openprice']);
  const idxHigh = col(['high', 'highprice']);
  const idxLow = col(['low', 'lowprice']);
  const idxClose = col(['close', 'closeprice', 'ltp']);
  const idxVol = col(['traded_quantity', 'volume', 'totaltradedquantity']);
  const idxTurn = col(['traded_amount', 'turnover', 'totaltradedvalue']);
  const idxTrades = col(['total_trades', 'trades', 'totaltrades']);

  if (idxDate < 0 || idxClose < 0) return [];

  const rows: unknown[] = [];
  for (const line of lines.slice(1)) {
    const c = line.split(',');
    const businessDate = (c[idxDate] ?? '').trim().slice(0, 10);
    const close = Number(c[idxClose]);
    const high = idxHigh >= 0 ? Number(c[idxHigh]) : close;
    const low = idxLow >= 0 ? Number(c[idxLow]) : close;
    const openRaw = idxOpen >= 0 ? Number(c[idxOpen]) : NaN;
    rows.push({
      symbol,
      businessDate,
      open: Number.isFinite(openRaw) && openRaw > 0 ? openRaw : null,
      high: Number.isFinite(high) && high > 0 ? high : close,
      low: Number.isFinite(low) && low > 0 ? low : close,
      close,
      volume: idxVol >= 0 ? Number(c[idxVol]) || 0 : 0,
      turnover: idxTurn >= 0 ? Number(c[idxTurn]) || 0 : 0,
      trades: idxTrades >= 0 && c[idxTrades] !== '' ? Number(c[idxTrades]) : undefined,
    });
  }
  return rows;
}

export function validateOhlcvBatch(rows: unknown[]): {
  valid: DailyBar[];
  strictValid: number;
  closeTierValid: number;
  quarantined: number;
} {
  const valid: DailyBar[] = [];
  let strictValid = 0;
  let closeTierValid = 0;
  let quarantined = 0;

  for (const raw of rows) {
    const strict = validateDailyBar(raw);
    if (strict.ok) strictValid++;
    const closeTier = validateDailyBarClose(raw);
    if (closeTier.ok) {
      closeTierValid++;
      const r = raw as Record<string, unknown>;
      valid.push({
        symbol: String(r.symbol ?? '').trim().toUpperCase(),
        businessDate: String(r.businessDate ?? '').trim().slice(0, 10),
        open: r.open != null && Number.isFinite(Number(r.open)) ? Number(r.open) : null,
        high: Number(r.high),
        low: Number(r.low),
        close: Number(r.close),
        volume: Number(r.volume) || 0,
        turnover: Number(r.turnover) || 0,
        trades: r.trades != null && Number.isFinite(Number(r.trades)) ? Math.trunc(Number(r.trades)) : undefined,
        securityId: r.securityId != null && Number.isFinite(Number(r.securityId)) ? Math.trunc(Number(r.securityId)) : undefined,
      });
    } else {
      quarantined++;
    }
  }

  valid.sort((a, b) => (a.businessDate < b.businessDate ? -1 : a.businessDate > b.businessDate ? 1 : 0));
  return { valid, strictValid, closeTierValid, quarantined };
}

export async function collectOhlcv(api: ProspectorApi, opts: OhlcvOptions = {}): Promise<CollectorReport> {
  const manifestMap = readJson<Record<string, OhlcvSymbolManifest>>(OHLCV_MANIFEST_PATH) ?? {};
  const failures: string[] = [];

  let securities: SecurityListItem[] = [];
  try {
    securities = (await api.getCompanyList?.()) ?? [];
  } catch (e) {
    failures.push(`company-list failed: ${e}`);
  }

  const wantedSet = opts.symbols?.length ? new Set(opts.symbols.map((s) => s.trim().toUpperCase())) : null;
  let targets: Array<{ symbol: string; securityId?: number }> = securities
    .filter((s) => s.symbol && (!wantedSet || wantedSet.has(s.symbol.toUpperCase())))
    .map((s) => ({ symbol: s.symbol.toUpperCase(), securityId: s.id }));

  if (targets.length === 0 && wantedSet) {
    targets = [...wantedSet].map((symbol) => ({ symbol }));
  }

  if (!opts.force) {
    targets = targets.filter((t) => !manifestMap[t.symbol]);
  }
  if (opts.limit && opts.limit > 0) {
    targets = targets.slice(0, opts.limit);
  }

  const endDate = opts.to ?? new Date().toISOString().slice(0, 10);
  const startDate = opts.from ?? '2010-01-01';
  const delay = opts.delayMs ?? 120;

  let symbolsIngested = 0;
  let rowsValid = 0;
  let rowsTotal = 0;

  for (const t of targets) {
    let rawRows: unknown[] = [];
    let source: OhlcvSymbolManifest['source'] = 'official-api';

    if (t.securityId && api.getSecurityHistory) {
      try {
        const res = await api.getSecurityHistory(t.securityId, startDate, endDate, 500, 0);
        if (res && res.rows.length > 0) {
          rawRows = res.rows.map((r) => ({
            symbol: t.symbol,
            businessDate: String(r.businessDate ?? '').slice(0, 10),
            open: r.openPrice ?? null,
            high: r.highPrice,
            low: r.lowPrice,
            close: r.closePrice,
            volume: r.totalTradedQuantity,
            turnover: r.totalTradedValue,
            trades: r.totalTrades,
            securityId: t.securityId,
          }));
        }
      } catch (e) {
        failures.push(`${t.symbol} official-api: ${e}`);
      }
    }

    if (rawRows.length === 0 && opts.includeArchiveFallback !== false) {
      source = 'community-csv';
      const relRaw = `raw/ohlcv/${t.symbol}.csv`;
      let csv = readText(relRaw);
      if (!csv || opts.force) {
        try {
          const res = await fetch(`${COMMUNITY_OHLCV_RAW}/${encodeURIComponent(t.symbol)}.csv`, {
            headers: { 'User-Agent': 'nepse-prospector/1.0' },
            signal: AbortSignal.timeout(15_000),
          });
          if (res.ok) {
            csv = await res.text();
            writeText(relRaw, csv);
          }
        } catch (e) {
          failures.push(`${t.symbol} csv: ${e}`);
        }
      }
      if (csv) {
        rawRows = parseCommunityCsv(t.symbol, csv);
      }
    }

    if (rawRows.length > 0) {
      const batch = validateOhlcvBatch(rawRows);
      writeJsonl(`parsed/ohlcv/${t.symbol}.jsonl`, batch.valid);
      manifestMap[t.symbol] = {
        symbol: t.symbol,
        source,
        rowsTotal: rawRows.length,
        strictValid: batch.strictValid,
        closeTierValid: batch.closeTierValid,
        rowsQuarantined: batch.quarantined,
        firstDate: batch.valid[0]?.businessDate ?? null,
        lastDate: batch.valid[batch.valid.length - 1]?.businessDate ?? null,
        fetchedAt: new Date().toISOString(),
      };
      symbolsIngested++;
      rowsValid += batch.closeTierValid;
      rowsTotal += rawRows.length;
    }

    if (delay > 0) await sleep(delay);
  }

  writeJson(OHLCV_MANIFEST_PATH, manifestMap);

  const coverage = rowsTotal === 0 ? 0 : rowsValid / rowsTotal;
  return {
    ok: symbolsIngested > 0 || Object.keys(manifestMap).length > 0,
    detail: `ohlcv: ${symbolsIngested} symbol(s) ingested (${rowsValid}/${rowsTotal} close-tier valid)${failures.length > 0 ? `; ${failures.length} failures` : ''}`,
    daysIngested: symbolsIngested,
    rowsValid,
    rowsQuarantined: rowsTotal - rowsValid,
    coverage,
    failures,
  };
}
