# AGY Copilot Money

English | [简体中文](./README.zh-CN.md)

A **local-first**, Copilot Money-style personal finance ledger and **MCP App** built for [Antigravity](https://antigravity.google). All balances, transactions, budgets, holdings, order receipts, and rules stay in a local SQLite database on your machine — never uploaded to third-party servers.

## Features

- **Dashboard & Spending Pace**: Daily cumulative spending curve vs. budget pace, net worth snapshot, credit utilization, upcoming bills, and keyboard-driven **To Review** triage (`j`/`k`, `c`, `r`, `Enter`).
- **Multi-Month Cash Flow & Savings Rate**: Income vs. spending trends, net savings rate, partial-month MTD indicators, and clickable 12-month category trend drilldowns.
- **Rollover Category Budgets & Multi-Condition Rules**: Custom category groups, cumulative rollover carry-in with configurable `rollover_start_month` & opening `rollover_balance`, `exclude_from_budget` categories (such as taxes), and multi-condition auto-categorization rules (`merchant`, `raw_merchant`, `notes`, amount range, account, direction, rename, tags).
- **Transactions & AA Reimbursements**: Full-ledger search/pagination (`app_query_transactions`), exact tag filtering, 2-step transaction **Split** & **Unsplit**, cross-month expense reimbursement pairing, and filtered CSV export with formula-injection protection.
- **Order Receipt Matcher**: Parse Amazon, Venmo, Costco, Target, Apple, and Gmail receipts, auto-match charges within ±5 days, annotate transaction notes, and 1-click split multi-item orders down to the exact cent.
- **Recurrings & Calendar**: Auto-detected + manual weekly, biweekly, monthly, quarterly, and annual bills with `Paid` / `Upcoming` / `Overdue` / `Skipped` tracking, calendar view, and median-anchored price-hike detection.
- **Investments vs. S&P 500**: Multi-brokerage holdings tracking, cross-brokerage asset-class allocation, per-account historical balance curves, and portfolio performance benchmarked against S&P 500 (`SPY`).
- **Savings Goals & Manual Accounts**: Linked-account or manual savings goals, manual assets/liabilities, and historical net worth snapshots.
- **Proactive Alerts, Digests & Auto-Sync**: Anomaly detection (over-budget, price hikes, duplicates), weekly/monthly Markdown & HTML digests, optional Gmail draft creation, macOS `launchd` LaunchAgent scheduling, and bidirectional Notion Finance Hub sync.
- **Antigravity MCP App Bridge & Bilingual UI (`EN / 中文`)**: Single-file React 19 UI bundle (`dist/app.html`) running cleanly inside strict CSP `sandbox="allow-scripts"` iframes (`aux_pane` side pane or full-page view), supporting Light/Dark host themes, 1-click **English / 简体中文** language switching, in-panel Command Bar, and text-selection context pills.

## Architecture

```text
agy_copilot/
├── plugin.json                     # Antigravity plugin manifest
├── mcp_config.json                 # MCP stdio server entry (server/mcp.mjs)
├── skills/agy-copilot/SKILL.md     # End-to-end sync & triage skill instructions
├── server/
│   ├── db.mjs                      # Local SQLite schema (node:sqlite), queries, aggregations & personal config loader
│   ├── ingest.mjs                  # ChatGPT/Plaid JSON, Robinhood snapshot, CSV & market historicals ingestion + recurring detection
│   ├── mutations.mjs               # Atomic CRUD, splits/unsplits, rules, AA reimbursements & CSV exports
│   ├── receipts.mjs                # Order receipt parser, fuzzy matcher & item-level split planner
│   ├── insights.mjs                # Proactive digests (Markdown/HTML) & Notion Finance Hub formatter
│   ├── scheduler.mjs               # Inbox drop ingestion, period-gated digest drafts & macOS LaunchAgent
│   ├── tool_dispatch.mjs           # Shared MCP App tool dispatcher
│   ├── mcp.mjs                     # Model Context Protocol stdio server + Ext-Apps UI resource
│   ├── dev_server.mjs              # Localhost preview HTTP server (token-gated, OS-exec sandboxed)
│   └── cli.mjs                     # CLI for ingestion, summaries, digests & auto-sync
├── ui/                             # React 19 + TypeScript + Vite single-file UI (builds to dist/app.html)
├── data/
│   └── personal_rules.example.json # Tracked template for optional local personal rules
└── tests/                          # Unit tests, sandboxed CSP iframe QA & headless Chrome E2E QA
```

## Local-First Privacy & Personal Rules Setup

This repository enforces strict **public/private separation**:

- Everything under `data/` (including `data/copilot.db*`, `data/personal_rules.json`, `data/imports/`, `data/digests/`, `data/reports/`, `data/exports/`, `data/inbox/`, and `data/logs/`) is excluded in `.gitignore`.
- Only `data/personal_rules.example.json` is tracked in git as a fictional template.
- To add your own employer payroll, landlord, local school, or self-transfer rules without modifying tracked source files, copy the template locally:

```bash
cp data/personal_rules.example.json data/personal_rules.json
```

Edit `data/personal_rules.json` with your personal `rules`, `self_transfer_patterns`, `recurring_merchants`, and `extra_keywords`. The server loads it automatically from `<DATA_DIR>/personal_rules.json` on startup and gracefully falls back to empty lists if absent.

## Prerequisites & Quick Start

- **Node.js `>= 22.5.0`** (uses built-in `node:sqlite`)
- **npm** (for installing dependencies and building the UI bundle)

```bash
# 1. Install dependencies
npm install

# 2. Build the single-file MCP App bundle (dist/app.html)
npm run build:ui

# 3. (Optional) Start the local browser preview server
npm run serve
```

### Installing as an Antigravity Plugin

Point Antigravity's Plugins Manager to this directory (using `plugin.json` and `mcp_config.json`), or invoke the MCP server directly:

```bash
npm run mcp
```

Environment variables (all optional):
- `AGY_COPILOT_DB`: Path to SQLite ledger file (default: `<repo>/data/copilot.db`)
- `AGY_COPILOT_DATA_DIR`: Data directory for imports, digests, exports, logs, and `personal_rules.json`
- `AGY_COPILOT_HTML`: Path to built single-file UI HTML (default: `<repo>/dist/app.html`)
- `AGY_DEV_ALLOW_OS=1`: Opt-in flag to allow OS-exec actions (Gmail draft / LaunchAgent) from `dev_server.mjs`

### CLI Commands

```bash
npm run ingest   # Ingest JSON/CSV files from data/imports/
npm run summary  # Print terminal ledger summary
npm run digest   # Generate weekly/monthly digest
```

## Testing & Verification

All test and browser QA suites run against isolated temporary databases (and automatically generate a synthetic multi-month demo fixture if `data/copilot.db` is not present on a fresh clone):

```bash
# TypeScript typecheck
npm run typecheck

# Unit & MCP integration tests (Node built-in test runner)
npm test

# Full QA gate (typecheck + unit tests + sandboxed CSP iframe QA in headless Chrome)
npm run qa

# Full desktop + side-pane (380/420/460/1280px, Light & Dark) browser E2E audit
node tests/browser_qa.mjs
```

## License

[MIT](./LICENSE)
