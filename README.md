# Nepse Stonk

Institutional-grade quantitative research, market surveillance, and portfolio risk workspace for the **Nepal Stock Exchange (NEPSE)**.

Nepse Stonk combines a live WASM-Salter NEPSE exchange connector, a survivorship-free point-in-time (PIT) SQLite data lake, contract-gated historical floorsheet & corporate-event collectors (`prospector` + `engine-core`), a zero-parameter quantitative engine, and a React + Express workspace covering market screening, broker flow, audited strategy playbooks, and multi-factor risk analysis.

---

## Key Capabilities

### 1. Client Workspace
- **Market (`home`)**: Inline stock screener integrated with the NEPSE Market Heatmap, watchlist management, and a slide-over technical chart drawer (`lightweight-charts`) for inspecting price action without leaving the overview.
- **Brokers (`brokers`)**: Live floorsheet tape analytics, broker concentration tracking, accumulation/distribution monitoring, and trade-level flow breakdown.
- **Research (`news`) & Broadcast (`video_news`)**: In-app NEPSE financial newsroom, entity-linked sentiment, trending topics, and automated daily market video/audio briefings.
- **Strategy (`strategy_lab` — Institutional Strategy Desk)**: Ready-to-run quantitative playbooks powered by the hidden multi-engine core without manual parameter entry, paired with a slide-over **Strategy Audit Drawer** featuring:
  - Deflated Sharpe Ratio (`DSR`) and Probabilistic Sharpe Ratio (`PSR`)
  - 5-fold Purged & Embargoed Walk-Forward Cross-Validation
  - Floorsheet capacity impact tiers (`10L`, `50L`, `2CR`, `5CR`)
  - Self-built survivorship-free NEPSE Total-Return Index vs. Price-Only benchmark comparison
  - Regime-conditional attribution (`MARKET_STATE`, `NRB_LIQUIDITY`, `HYDROLOGY_SEASON`)
  - Cloud audit snapshot persistence via Firebase Firestore
- **Pulse (`intelligence`)**: Zero-parameter predicted movers, sector rotation signals, watchlist contagion alerts, and guided market intelligence.
- **Risk OS (`risk_os`)**: Multi-factor portfolio risk matrix, shock sensitivity heatmap, Monte Carlo stress testing, pre-trade compliance checks, and Risk Copilot.

---

## Architecture Overview

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ React 19 + Vite + Tailwind CSS v4 SPA (src/)                            │
│  Market Heatmap & Screener │ Brokers │ Strategy Desk │ Pulse │ Risk OS  │
└────────────────────────────────────┬────────────────────────────────────┘
                                     │ HTTP / SSE
┌────────────────────────────────────▼────────────────────────────────────┐
│ Express + tsx Unified Server (server.ts, port 3000)                     │
│  ├── Hidden Quant & Risk Engines (multiEngineQuantCore,                 │
│  │     honestValidationEngine, institutionalStrategyEngine,             │
│  │     floorsheetIntelligenceEngine, exogenousContextEngine)            │
│  ├── Point-in-Time SQLite Data Lake (server/cache/nepse_pit_datalake)  │
│  ├── Phase 0 Honesty Layer (server/services/engine-core/)               │
│  │     contracts · 26-code NEPSE ontology · append-only trial registry  │
│  └── Phase 1 Data Prospector (server/services/prospector/)              │
│        WASM-Salter NEPSE client · deterministic event grammar · auditor │
└─────────────────────────────────────────────────────────────────────────┘
```

### Phase 0 — `server/services/engine-core/`
Zero-LLM, dependency-free validation and experiment governance layer:
- `contracts.ts`: Strict runtime validators for `DailyBar`, `FloorsheetTrade`, `CorporateEvent`, `MacroPoint`, `SecurityMeta`, and `SourceHealth`. Invalid rows are quarantined with diagnostic reasons rather than silently dropped.
- `ontology.ts`: Canonical 27-code NEPSE corporate, listing, governance, regulatory, operational (hydro PPA/COD/generation), and results dictionary with deterministic English/Devanagari matching (`resolveEventType`).
- `trial-registry.ts`: Append-only JSONL experiment ledger (`db/engine/trials.jsonl`) with purged split registration, graveyard blocking for killed hypotheses, and Bailey–López de Prado Deflated Sharpe Ratio (`DSR`) calculation.

### Phase 1 — `server/services/prospector/` & `scripts/prospector-cli.ts`
Contract-gated collectors and kill-criteria auditor storing raw/parsed data under `db/engine/data/`:
- `nepse-authed-client.ts` & `adapter.ts`: Live NEPSE exchange API client implementing the WASM-Salter (`css.wasm`) token proof and floorsheet body-ID handshake.
- `announcements.ts` & `extract-events.ts`: Deterministic key-value parser for NEPSE company news (handling mixed `M/D/Y` and `D/M/Y` exchange dates), ex-bonus/ex-rights disclosure messages, and holiday calendars.
- `floorsheet-archive.ts` & `floorsheet-live.ts`: Resume-safe multi-year floorsheet CSV backfill (`2024-01-01` onward) plus full-pagination official post-close tape capture (`~15:30 NPT`).
- `auditor.ts`: Evaluates Phase 1 kill criteria from disk (`floorsheet history >= 2 years` and `parse coverage >= 95%`).

### Point-in-Time Data Lake (`server/services/nepseDataLake.ts`)
14-table SQLite WAL archive (`node:sqlite`) combining seeded historical Nepal delistings/mergers, trading calendar closures (Dashain, Tihar, elections, bandhs), historical brokerage/SEBON/CGT tax schedules, floorsheet hygiene & 5-level depth snapshots, and live keyless connectors (Open-Meteo ERA5/GloFAS hydrology, USGS Nepal seismic, NDRRMA Bipad/ReliefWeb, GDELT geopolitics, Yahoo/Stooq cross-asset macro, and Google Trends NP).

---

## Getting Started

### Prerequisites
- **Node.js 22+** (uses built-in `node:sqlite` and WebAssembly support)
- **npm** (or **Bun** for running the Prospector CLI scripts)

### Installation
```bash
npm install
```

### Environment Variables
Copy `.env.example` to `.env` and configure optional keys as needed:

```env
# Gemini API Key (optional server-side AI research & broadcast synthesis)
GEMINI_API_KEY=

# Optional external data feed keys (keyless public fallbacks work without these)
NASA_FIRMS_MAP_KEY=
FRED_API_KEY=

# Optional bearer token guarding /api/internal/ingest/* bulk ingestion routes
INGEST_ADMIN_TOKEN=

# Optional GitHub token to raise API rate limits during archive listing
GITHUB_TOKEN=
```

### Running the Application
Start the full-stack development server (Express + Vite middleware on port `3000`):
```bash
npm run dev
```

Build and start for production:
```bash
npm run build
npm start
```

Type-check the codebase:
```bash
npm run lint
```

---

## Prospector CLI (Phase 1 Data Collection)

Run data collection and Phase 1 kill-criteria verification on demand:

```bash
# Collect NEPSE company-news event corpus, exchange adjustments & holiday calendars
bun scripts/prospector-cli.ts announcements

# Resume-safe multi-year floorsheet CSV archive backfill (2024-01 -> present)
bun scripts/prospector-cli.ts floorsheet [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--limit N] [--force]

# Capture today's official NEPSE tape after market close (~15:30 NPT, broker IDs unmasked)
bun scripts/prospector-cli.ts floorsheet-live

# Run Phase 1 kill-criteria audit from disk manifests
bun scripts/prospector-cli.ts audit

# Run announcements + limited archive backfill + audit
bun scripts/prospector-cli.ts all [--limit N] [--live]
```

> **Note:** Ensure `db/engine/data/` remains listed in `.gitignore` before running full backfills so neither git nor the Tailwind CSS v4 oxide scanner indexes raw floorsheet archives.

---

## Project Structure

```text
├── scripts/
│   └── prospector-cli.ts              # Phase 1 collector & audit CLI
├── server/
│   ├── data/
│   │   └── nepseHistoricalSeed.ts     # Delistings, holidays, fee/CGT & macro seed ledger
│   └── services/
│       ├── engine-core/               # Phase 0 contracts, ontology & trial registry
│       ├── prospector/                # Phase 1 collectors, WASM client & auditor
│       ├── nepseDataLake.ts           # 14-table SQLite PIT archive
│       ├── honestValidationEngine.ts  # DSR, PSR, purged CV, capacity & total-return math
│       ├── multiEngineQuantCore.ts    # Multi-engine signal synthesis
│       ├── institutionalStrategyEngine.ts
│       ├── floorsheetIntelligenceEngine.ts
│       ├── exogenousContextEngine.ts
│       ├── macroAndExogenousConnectors.ts
│       └── intelligenceCoreEngine.ts
├── src/
│   ├── components/
│   │   ├── intelligence/              # Market Pulse & compliance panels
│   │   ├── news/                      # Newsroom & Broadcast portal
│   │   ├── riskos/                    # Risk OS workspace, heatmaps & Copilot
│   │   ├── strategy/                  # Institutional Strategy Desk & Audit Drawer
│   │   ├── terminal/                  # Market screener, heatmap, broker flow & charts
│   │   └── xr/                        # Navigation bar & equity dossier drawer
│   ├── lib/firebase.ts                # Firebase auth & Firestore cloud snapshot sync
│   └── services/                      # Typed frontend API clients
├── server.ts                          # Express entrypoint & API routes
├── firebase-blueprint.json            # Firestore schema definitions
├── firestore.rules                    # Firestore security rules
└── package.json
```
