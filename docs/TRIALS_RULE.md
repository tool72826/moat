# TRIALS_RULE.md — Pre-Registration Protocol

All strategy hypotheses and empirical tests in this workspace are governed by the append-only ledger in `docs/TRIALS.jsonl`.

## Mandatory Rules

1. **Register BEFORE testing.**
   Every hypothesis MUST be appended as a JSON line to `docs/TRIALS.jsonl` **before** any test, backtest, or evaluation is run, with the exact fields:

   ```json
   {
     "id": "TRIAL-0001",
     "registered_at": "YYYY-MM-DDTHH:MM:SSZ",
     "hypothesis": "Plain-language statement of the hypothesis",
     "universe": "Exact universe definition (e.g., 219 equities with bar_count >= 750)",
     "signal_spec": "Exact signal formula, lookback, and parameters",
     "hold_period": "Holding period / rebalance cadence",
     "cost_model": "Exact effective-dated NEPSE fee, CGT, and slippage assumptions",
     "expected_direction": "long | short | spread | positive | negative",
     "status": "REGISTERED"
   }
   ```

2. **Append results as a SECOND line — never edit the first.**
   After testing, append a **second** JSON line to `docs/TRIALS.jsonl` (never modify, delete, or overwrite the registration line) with the exact fields:

   ```json
   {
     "id": "TRIAL-0001",
     "tested_at": "YYYY-MM-DDTHH:MM:SSZ",
     "n_trials_so_far": 1,
     "result": "Measured outcome summary",
     "sharpe": null,
     "dsr": null,
     "cpcv": null,
     "verdict": "REJECTED | INCONCLUSIVE | CANDIDATE"
   }
   ```

3. **Rejected hypotheses stay in the file forever.**
   Never prune, rewrite, or hide failed or inconclusive trials. Every trial increments `n_trials_so_far` permanently so multiple-testing corrections (such as Deflated Sharpe Ratio) remain honest.

4. **Hard selection gate.**
   No strategy may be selected while any tested hypothesis is unregistered.

5. **Evidence discipline.**
   Follow `AGENTS.md`: never invent numbers, never forward-fill or interpolate gaps, and use effective-dated NEPSE cost/rule configs only.
