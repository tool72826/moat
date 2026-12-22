/**
 * FLOORSHEET LIVE TAPE COLLECTOR (Phase 1)
 * ------------------------------------------------------------------
 * Full-pagination capture of today's official floorsheet from the
 * exchange API (WASM-Salter POST endpoint). Broker IDs unmask after
 * close (~15:30 NPT), which is when this should run. The official
 * tape OVERWRITES any community-archive day with the same business
 * date — official beats community on overlap, by source tier.
 */

import { validateRows, validateFloorsheetTrade, type FloorsheetTrade } from '../engine-core/contracts';
import type { CollectorReport, DayManifest, FloorsheetPage, ProspectorApi } from './types';
import { floorsheetParsedPath, saveDayManifest, writeJsonl } from './store';

type MappedTrade = {
  contractId: string;
  symbol: string;
  buyerBroker: number | null;
  sellerBroker: number | null;
  qty: number;
  rate: number;
  amount: number;
  businessDate: string;
  tradeTime: string | null;
};

const PAGE_SIZE = 500;
const MAX_PAGES = 400; // 200k trades/day guard — observed peaks ~60k

export async function collectFloorsheetLive(api: ProspectorApi): Promise<CollectorReport> {
  let collected: MappedTrade[] = [];
  let totalElements = 0;

  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await api.getFloorsheetPage(page, PAGE_SIZE);
    if (!res || res.trades.length === 0) break;
    totalElements = res.totalElements || totalElements;
    collected = collected.concat(res.trades.map(mapTrade));
    if (res.trades.length < PAGE_SIZE) break;
    if (collected.length >= totalElements && totalElements > 0) break;
  }

  if (collected.length === 0) {
    const open = await api.getMarketOpenStatus();
    return {
      ok: false,
      detail: `no trades returned (market open=${open?.isOpen ?? 'unknown'} — after-close collection recommended)`,
    };
  }

  // Group by business date (normally one; guard multi-date leakage).
  const byDate = new Map<string, MappedTrade[]>();
  for (const t of collected) {
    const d = t.businessDate;
    if (!byDate.has(d)) byDate.set(d, []);
    byDate.get(d)!.push(t);
  }

  let rowsValid = 0;
  let rowsTotal = 0;
  for (const [date, trades] of byDate) {
    const batch = validateRows<FloorsheetTrade>(trades, (raw) => validateFloorsheetTrade(raw));
    writeJsonl(floorsheetParsedPath(date), batch.valid);

    const rejectReasons: Record<string, number> = {};
    for (const rej of batch.rejected.slice(0, 5000)) {
      for (const err of rej.errors) {
        rejectReasons[err.split(':')[0]] = (rejectReasons[err.split(':')[0]] ?? 0) + 1;
      }
    }

    const manifest: DayManifest = {
      date,
      source: 'live-api',
      rowsTotal: trades.length,
      rowsValid: batch.valid.length,
      rowsQuarantined: batch.rejected.length,
      coverage: trades.length === 0 ? 0 : batch.valid.length / trades.length,
      bytes: 0,
      fetchedAt: new Date().toISOString(),
      topRejectReasons: rejectReasons,
    };
    saveDayManifest(manifest);
    rowsValid += batch.valid.length;
    rowsTotal += trades.length;
  }

  const coverage = rowsTotal === 0 ? 0 : rowsValid / rowsTotal;
  return {
    ok: rowsValid > 0,
    detail: `live tape: ${rowsValid}/${rowsTotal} rows valid across ${byDate.size} day(s) (broker ids ${
      collected.some((t) => t.buyerBroker != null || t.sellerBroker != null) ? 'published' : 'STILL MASKED — rerun after close'
    })`,
    rowsValid,
    rowsQuarantined: rowsTotal - rowsValid,
    coverage,
    extras: { totalElements },
  };
}

function mapTrade(t: FloorsheetPage['trades'][number]): MappedTrade {
  return {
    contractId: String(t.contractId),
    symbol: String(t.symbol ?? '').toUpperCase(),
    buyerBroker: t.buyerBroker,
    sellerBroker: t.sellerBroker,
    qty: t.qty,
    rate: t.rate,
    amount: t.amount,
    businessDate: String(t.businessDate ?? '').slice(0, 10),
    tradeTime: t.tradeTime ?? null,
  };
}
