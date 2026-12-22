# Strategy Findings

> Nepali jurisdiction only. See [`docs/EVIDENCE_TIERS.md`](./EVIDENCE_TIERS.md) for tier definitions. Every claim carries a tier; untiered claims are defects.

## 1. BOUNDARY

| Claim | Tier |
| --- | --- |
| Nepse_Stonk = research workspace (TS/React). Not an engine. | `OPEN — not yet verified` |
| Engine = separate private repo. | `OPEN — not yet verified` |
| Docs = market lock, 198 rows. | `OPEN — not yet verified` |
| No order placement ever — SEBON bars AI order entry in all TMS. | `OPEN — not yet verified` |

## 2. THE SURVIVING THESIS — margin survival

At 30% initial margin:

| Underlying Drop | Equity Ratio | Outcome | Tier |
| --- | --- | --- | --- |
| -12.5% | 20% | margin call | `COMPUTED` |
| -17.65% | 15% | force-sell (Imperial Securities rule) | `COMPUTED` |
| -19.25% | 13.3% | liquidated; max permitted single-day band | `COMPUTED` |

- **Tier:** `COMPUTED` from `PRIMARY_CONFIRMED` inputs.
- **Note:** T+2 prevents same-day defence. Broker may sell ANY holding. (`OPEN — not yet verified`)

## 3. THE BROKER VARIATION (the asset)

| Claim | Tier |
| --- | --- |
| Imperial Securities: call <20%, force-sell <=15% | `SOURCE_CONFIRMED` |
| Other published account: below 20% at M+2, broker may sell any shares | `SECONDARY` |
| 90 licensed brokers. No tabulation exists. Unclaimed. | `OPEN — not yet verified` |

## 4. WHY DIVERSIFICATION DOES NOT HELP

| Claim | Tier |
| --- | --- |
| NRB publication: stocks highly correlated even across sectors; "lack of diversification opportunity at NEPSE" | `SOURCE_CONFIRMED` |
| Milken Institute: NEPSE highly correlated to banking sector | `SECONDARY` |

## 5. WHO PAYS

| Claim | Tier |
| --- | --- |
| 70% of margin loans exceed Rs 1 crore | `SECONDARY` (NRB) |
| Daily margin flow ~Rs 20 crore vs Rs 46-93 arba capacity | `SECONDARY` |
| 68% of new investors take advice from friends/family/social media | `SECONDARY` (NRB 2022 survey — dated) |

## 6. THE UNPUBLISHED DATA

| Claim | Tier |
| --- | --- |
| Margin-call and force-sell incidence since Feb 2026 is not published by SEBON, NEPSE, or any outlet. Collectible only through a product. | `OPEN — not yet verified` |

## 7. REJECTED CANDIDATES

| Candidate | Killing Reason | Tier |
| --- | --- | --- |
| OPEN — not yet verified | OPEN — not yet verified (14 rows were not provided in the request) | `REJECTED` |

## 8. OPEN GATES

Ranked, unresolved:

1. Force-sell thresholds across the other 89 brokers — `OPEN — not yet verified`
2. Is 20%/15% SEBON-mandated or broker discretion? — `OPEN — not yet verified`
3. Actual call incidence since February — `OPEN — not yet verified`
4. The 2021 anti-manipulation notice's hosting scope — `OPEN — not yet verified`
5. Aggregator vs fund-manager NAV cadence — `OPEN — not yet verified`

## 9. WHAT THIS DOCUMENT IS NOT

- Not a trading signal.
- Not investment advice.
- Not a validated edge.
- Every number carries a tier. Untiered claims are defects.
