/**
 * PROSPECTOR ORCHESTRATOR (Phase 1)
 * ------------------------------------------------------------------
 * Single entrypoint for CLI and API-route callers. Collect →
 * validate → store → audit, in that order, with reports returned
 * (never thrown) so a partial run still tells the truth.
 */

import type { CollectorReport, ProspectorApi } from './types';
import { collectFloorsheetArchive } from './floorsheet-archive';
import { collectFloorsheetLive } from './floorsheet-live';
import { collectAnnouncements } from './announcements';
import { collectOhlcv } from './ohlcv';
import { runAudit, type AuditReport } from './auditor';

export interface Phase1RunResult {
  announcements?: CollectorReport & { extras: Record<string, unknown> };
  floorsheetArchive?: CollectorReport;
  floorsheetLive?: CollectorReport;
  ohlcv?: CollectorReport;
  audit: AuditReport;
}

export interface Phase1Options {
  floorsheetFrom?: string;
  floorsheetTo?: string;
  floorsheetLimit?: number;
  ohlcvLimit?: number;
  includeOhlcv?: boolean;
  force?: boolean;
  includeLive?: boolean;
}

export async function runPhase1(api: ProspectorApi, opts: Phase1Options = {}): Promise<Phase1RunResult> {
  const result: Phase1RunResult = {} as Phase1RunResult;

  try {
    result.announcements = (await collectAnnouncements(api)) as CollectorReport & { extras: Record<string, unknown> };
  } catch (e) {
    result.announcements = { ok: false, detail: `announcements crashed: ${e}`, extras: {} };
  }

  try {
    result.floorsheetArchive = await collectFloorsheetArchive({
      from: opts.floorsheetFrom,
      to: opts.floorsheetTo,
      limit: opts.floorsheetLimit,
      force: opts.force,
    });
  } catch (e) {
    result.floorsheetArchive = { ok: false, detail: `floorsheet archive crashed: ${e}` };
  }

  if (opts.includeOhlcv) {
    try {
      result.ohlcv = await collectOhlcv(api, {
        limit: opts.ohlcvLimit,
        force: opts.force,
      });
    } catch (e) {
      result.ohlcv = { ok: false, detail: `ohlcv crashed: ${e}` };
    }
  }

  if (opts.includeLive) {
    try {
      result.floorsheetLive = await collectFloorsheetLive(api);
    } catch (e) {
      result.floorsheetLive = { ok: false, detail: `live floorsheet crashed: ${e}` };
    }
  }

  result.audit = runAudit(); // runAudit persists its own verdict to audit/phase1-audit.json
  return result;
}

export { runAudit, formatAudit } from './auditor';
