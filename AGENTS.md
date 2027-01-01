# AGENTS.md — MOAT

## What this is
A NEPSE research workspace. React + Vite client, Express server.
NOT a trading engine. Stonk is a separate PUBLIC repo (22 files; all src/stonk/**/__init__.py are stubs; configs and PROJECT_MEMORY.md are the real content) — out of scope here regardless.

## Jurisdiction — NEPAL ONLY
NEPSE, SEBON, CDSC, MeroShare, TMS, BOID, kitta, Rs, Bikram Sambat.
No SEC, 10-K, EDGAR, 1099, or US tickers. Any doc referencing them is wrong.

## Preview reality
The Build preview runs the CLIENT only. server.ts does not execute here.
Never claim a server route is tested. Never invent backend behaviour.
Every /api/market/* payload is empty in preview. Empty must render as
NO_DATA, never as NEUTRAL/WEAK/0.

## YOU CANNOT COMMIT
This workspace has no .git. You edit files; the GitHub integration syncs them.
"Changes made" means LANDED ON GITHUB at an explicit SHA. A local edit is not
a change. If you cannot verify a landing, say "EDITED LOCALLY — NOT PUSHED"
and give the user the file contents. Never report an unpushed edit as done.

## Edit discipline
SURGICAL EDITS ONLY. Never regenerate a whole file to change one part.
Read it, change the specific lines, leave every other byte untouched.
Whole-file regeneration has already corrupted this project once.
Do not reformat, reorder imports, or tidy untouched code.

## Never invent a number
Commission, CGT, bands, tick, calendar, lot size come from effective-dated
config, never memory. NEPSE changed rules four times in 2026.
If you lack the value, write UNKNOWN and stop.

## Data rules
Never interpolate or forward-fill. A gap is data.
close stays NULL when the source has no Close — never alias to LTP.

## Hard stops
No order placement. No TMS/MeroShare automation. Ever.
algorithmicExecutionEngine.ts and tmsTradeSimulator.ts are SIMULATION-ONLY.
No signal presented as validated edge without a registered trial.
Every hypothesis must be appended to docs/TRIALS.jsonl BEFORE any test is run (see docs/TRIALS_RULE.md). Every line of TRIALS.jsonl is immutable once written. Never edit any prior line, REGISTERED or result. Corrections append a new line. docs/TRIALS.jsonl governs; db/engine/trials.jsonl is frozen historical. Vintage metadata lives in docs/TRIALS_VINTAGE.jsonl. Rejected hypotheses stay forever. No strategy may be selected while any tested hypothesis is unregistered.
Every trial spec must name the estimator (pooled event mean vs equal-weighted cluster mean) before any return is computed.
No secrets in code, prompts, or commits.

## Where facts live
docs/MEASURED_FINDINGS.md, docs/AUDIT_INVENTORY.md, docs/DEFECT_REGISTER.md, docs/GAPS.md, docs/ARCHITECT_ERRORS.md, docs/TRIALS.jsonl, docs/TRIALS_VINTAGE.jsonl, docs/TRIALS_RULE.md, docs/EVIDENCE_TIERS.md, docs/STRATEGY_FINDINGS.md, docs/DERIVE_REFRESH_LOG.jsonl, data/README.md.
Docs repo (read-only; main authoritative) — the verified market lock.

## TWO-REPO SPLIT (permanent)
moat = CODE ONLY. scripts/, src/, server/, docs/, workflows.
tool72826/nepse-data = DATA ONLY. Written exclusively by GitHub Actions.
Never commit data/ to moat — it is gitignored.
Never sync data/ through AI Studio. It has ~2000 files and will fail.
server/cache/ is LOCAL_ONLY and gitignored-by-absence (returns HTTP 404 on GitHub). The 710,757-trade floorsheet audit is NOT durable. Aggregates must be written to nepse-data or the asset is lost.
HARD RULE: NEVER write research data or backfills to server/cache/. It is not in Git. Any backfill, repair, or derived artifact must target data/ and run exclusively through GitHub Actions writing to tool72826/nepse-data.
Every data workflow uses two checkouts: moat for code, _datarepo for data,
seeds data/ from _datarepo, runs, copies back, pushes to _datarepo.
Secret DATA_REPO_TOKEN lives in moat.
Never cross repos: moat=code, nepse-data=data (Actions only), Docs=lock (main authoritative), Stonk=out of scope.

## Before finishing
State what changed, what you did NOT verify, what could break.
"I could not test this" is correct. A confident guess is not.

## No invented constants
Every numeric constant in src/ carries source: <file#field> | ASSUMPTION.
A hardcoded broker list, beta, vol, threshold or centroid without a
source is a defect, not a default. Never label anything "verified"
without a fetched citation.

## Worker handoff
Before editing, read docs/TRIALS.jsonl and report the highest TRIAL id
and its verdict. If code changed on main without a matching TRIALS entry,
STOP and report it. A run without prior registration is recorded as
UNREGISTERED_RUN_DETECTED, never back-dated into a REGISTERED line.
