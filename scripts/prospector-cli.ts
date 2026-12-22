/**
 * PROSPECTOR CLI (Phase 1) — run on YOUR machine, at your pace (Node 22 + tsx).
 * ------------------------------------------------------------------
 *   npx tsx scripts/prospector-cli.ts announcements
 *       Fetch the NEPSE company-news corpus + exchange messages +
 *       holiday calendars; extract ontology events deterministically.
 *
 *   npx tsx scripts/prospector-cli.ts floorsheet [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--limit N] [--force]
 *       Backfill the multi-year floorsheet CSV archive (2024-01 → now).
 *       Resume-safe: re-run skips days already ingested. ~600 ms/day.
 *
 *   npx tsx scripts/prospector-cli.ts floorsheet-live
 *       Capture today's official tape AFTER close (~15:30 NPT) when
 *       broker IDs are published.
 *
 *   npx tsx scripts/prospector-cli.ts ohlcv [--limit N] [--force]
 *       Collect per-symbol unadjusted OHLCV bars (official API + archive fallback).
 *
 *   npx tsx scripts/prospector-cli.ts audit
 *       Kill-criteria verdict: history ≥ 2 years AND parse coverage ≥ 95%.
 *
 *   npx tsx scripts/prospector-cli.ts all [--limit N] [--ohlcv]
 *       announcements + floorsheet backfill (limited) + optional ohlcv + audit.
 *
 * Env: GITHUB_TOKEN (optional — raises GitHub API rate limits).
 * Data lands in db/engine/data/ (raw + parsed + manifests + audit).
 */

import { sandboxApi } from '../server/services/prospector/adapter';
import { runPhase1, formatAudit } from '../server/services/prospector';
import { collectFloorsheetArchive } from '../server/services/prospector/floorsheet-archive';
import { collectFloorsheetLive } from '../server/services/prospector/floorsheet-live';
import { collectOhlcv } from '../server/services/prospector/ohlcv';
import { runAudit } from '../server/services/prospector/auditor';

const args = process.argv.slice(2);
const command = args[0] ?? 'help';
function flag(name: string): string | undefined {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : undefined;
}
function hasFlag(name: string): boolean {
  return args.includes(`--${name}`);
}

async function main() {
  switch (command) {
    case 'announcements': {
      const r = await runPhase1(sandboxApi, { floorsheetLimit: 0 });
      console.log(r.announcements?.detail ?? 'announcements: no report');
      console.log(JSON.stringify(r.announcements?.extras ?? {}, null, 2));
      break;
    }

    case 'floorsheet': {
      const r = await collectFloorsheetArchive({
        from: flag('from'),
        to: flag('to'),
        limit: flag('limit') ? Number(flag('limit')) : undefined,
        force: hasFlag('force'),
      });
      console.log(r.detail);
      if (r.failures && r.failures.length > 0) console.log('failures:\n  ' + r.failures.slice(0, 20).join('\n  '));
      console.log(`coverage this run: ${((r.coverage ?? 0) * 100).toFixed(2)}%`);
      break;
    }

    case 'floorsheet-live': {
      const r = await collectFloorsheetLive(sandboxApi);
      console.log(r.detail);
      break;
    }

    case 'ohlcv': {
      const r = await collectOhlcv(sandboxApi, {
        from: flag('from'),
        to: flag('to'),
        limit: flag('limit') ? Number(flag('limit')) : undefined,
        force: hasFlag('force'),
      });
      console.log(r.detail);
      if (r.failures && r.failures.length > 0) console.log('failures:\n  ' + r.failures.slice(0, 20).join('\n  '));
      break;
    }

    case 'audit': {
      console.log(formatAudit(runAudit()));
      break;
    }

    case 'all': {
      const r = await runPhase1(sandboxApi, {
        floorsheetFrom: flag('from'),
        floorsheetTo: flag('to'),
        floorsheetLimit: flag('limit') ? Number(flag('limit')) : undefined,
        includeOhlcv: hasFlag('ohlcv'),
        ohlcvLimit: flag('ohlcv-limit') ? Number(flag('ohlcv-limit')) : undefined,
        includeLive: hasFlag('live'),
      });
      console.log(r.announcements?.detail ?? '');
      console.log(r.floorsheetArchive?.detail ?? '');
      if (r.ohlcv) console.log(r.ohlcv.detail);
      if (r.floorsheetLive) console.log(r.floorsheetLive.detail);
      console.log('');
      console.log(formatAudit(r.audit));
      break;
    }

    default:
      console.log(
        [
          'prospector-cli (Phase 1)',
          '  announcements                       NEPSE event calendar + holidays → ontology events',
          '  floorsheet [--from] [--to] [--limit] [--force]   multi-year CSV archive backfill (resume-safe)',
          '  floorsheet-live                      today official tape (run after 15:30 NPT)',
          '  ohlcv [--limit] [--force]            per-symbol OHLCV backfill (official + archive fallback)',
          '  audit                                kill-criteria verdict',
          '  all [--limit N] [--ohlcv] [--live]   everything + audit',
        ].join('\n')
      );
  }
}

void main();
