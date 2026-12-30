import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { buildInputSnapshot } from './lib/input-snapshot.ts';

/**
 * Appends one refresh record line to docs/DERIVE_REFRESH_LOG.jsonl.
 * This is a data-refresh plumbing record, NOT a hypothesis trial.
 * Never edits docs/TRIALS.jsonl or back-dates any REGISTERED line.
 */

interface RefreshLogEntry {
  run_at: string;
  commit: string | null;
  files_refreshed: string[];
  input_counts: {
    calendar_entry_count: number | null;
    price_file_count: number | null;
    matched_notice_count: number | null;
  };
  prior_trial_ids: string[];
}

function getArgValue(flag: string): string | null {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    const val = process.argv[idx + 1].trim();
    return val.length > 0 ? val : null;
  }
  return null;
}

function main(): void {
  const rootDir = process.env.ENGINE_DATA_DIR?.trim() || process.cwd();
  const derivedDir = path.join(rootDir, 'data', 'derived');
  const logPath =
    getArgValue('--log-path') || path.join(process.cwd(), 'docs', 'DERIVE_REFRESH_LOG.jsonl');
  const commit =
    getArgValue('--commit') ||
    process.env.DATA_COMMIT?.trim() ||
    process.env.GITHUB_SHA?.trim() ||
    null;

  const filesRefreshed: string[] = [];
  const trialIds = new Set<string>();

  if (existsSync(derivedDir)) {
    const jsonFiles = readdirSync(derivedDir)
      .filter((f) => f.endsWith('.json'))
      .sort();
    for (const file of jsonFiles) {
      const rel = `data/derived/${file}`;
      filesRefreshed.push(rel);
      try {
        const doc = JSON.parse(readFileSync(path.join(derivedDir, file), 'utf8')) as {
          trial_id?: unknown;
          prior_trial_id?: unknown;
        };
        if (typeof doc.trial_id === 'string' && doc.trial_id.trim().length > 0) {
          trialIds.add(doc.trial_id.trim());
        }
        if (typeof doc.prior_trial_id === 'string' && doc.prior_trial_id.trim().length > 0) {
          trialIds.add(doc.prior_trial_id.trim());
        }
      } catch {
        // Leave trial_id uncollected if a derived file is unreadable.
      }
    }
  }

  const snapshot = buildInputSnapshot({
    rootDir,
    inputPaths: [
      'data/calendar/corporate-actions.json',
      'data/prices',
      'data/history/daily',
      'data/derived/price-adjusted-notices.json',
    ],
  });

  const entry: RefreshLogEntry = {
    run_at: new Date().toISOString(),
    commit,
    files_refreshed: filesRefreshed,
    input_counts: snapshot.counts,
    prior_trial_ids: [...trialIds].sort(),
  };

  mkdirSync(path.dirname(logPath), { recursive: true });
  appendFileSync(logPath, `${JSON.stringify(entry)}\n`, 'utf8');
  console.log(`Appended derive refresh record to ${logPath}`);
  console.log(JSON.stringify(entry));
}

main();
