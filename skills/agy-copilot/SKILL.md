---
name: agy-copilot
description: Sync personal finances end-to-end from Muse.app (Plaid multi-bank/card/brokerage via faster-mac-use), Robinhood Trading MCP, Gmail receipts, and Notion Finance Hub into the local SQLite ledger, clean/categorize transactions, and open the Copilot Money MCP App dashboard. Trigger when the user asks to sync bank accounts, review transactions, check spending pace, update budgets, or open Copilot Money.
---

# AGY Copilot Money (`/agy-copilot`)

Use this skill to run the full personal finance workflow inside Antigravity.

## 1. Open the Dashboard

Call `open_copilot_dashboard` on the `agy-copilot_copilot` MCP server (with optional `month` like `"2026-12"`, `"2026-11"`, `"30d"`, `"all"`, or `"custom"` + `start_date`/`end_date`, and optional `tab`: `dashboard` | `cashflow` | `transactions` | `categories` | `recurrings` | `investments` | `goals` | `accounts`). It opens in the side pane (`aux_pane`) or full-page from the left sidebar (`global`).

### v2.0 Model Tools Available
- **Overview & Querying:** Call `open_copilot_dashboard({ month, start_date, end_date, tab })`, `get_financial_summary({ month, start_date, end_date })`, and `query_transactions({ search, month, start_date, end_date, category_id, tag, tx_type, unreviewed_only, limit })`.
- **Ingestion & Notion Hub:** Use `ingest_finance_data` (Muse / ChatGPT JSON, Robinhood JSON, market historicals JSON, or CSV), `get_notion_hub_markdown`, and `save_notion_hub_link`.
- **Transactions, Budgets, Categories & Rules:** Use `recategorize_transaction`, `create_manual_transaction`, `link_reimbursement`, `set_category_budget`, `manage_category` (`create` | `delete`), and `add_categorization_rule`.
- **Order Receipt Matching (Amazon/Venmo/Costco/Target/Apple/Gmail):** Use `gmail readonly read` or pass receipt text/JSON into `import_order_receipts` (`content`, `from_gmail`, `days`) to auto-match charges, write item notes, and enable 1-click item splitting in the UI.
- **Proactive Alerts, Digests & Auto-Sync:** Call `generate_financial_digest` (`weekly` | `monthly`), `dismiss_alert`, or `configure_auto_sync` (`enabled`, `frequency`, `time_of_day`, `digest_frequency`, `digest_day`, `digest_email`, `auto_match_receipts`, `run_now`) to install/run the macOS LaunchAgent and produce Markdown/HTML reports and anomaly alerts.
- **Goals, Manual Accounts, Recurrings, Holdings & Reports:** Use `manage_savings_goal` (`create` | `update` | `contribute` | `delete`), `manage_manual_account` (`create` | `update` | `delete`), `manage_recurring` (`create` | `update` | `skip` | `delete`), `upsert_investment_holding`, and `export_csv_report`.

## 2. End-to-End Multi-Source Sync Workflow

### Source A (Primary): Muse.app (all Plaid-connected banks/cards/401k/brokerages via `faster-mac-use`)
Always use native **`Muse.app`** via **`faster-mac-use` (`cua` MCP — NEVER `cua-driver`)** and **ALWAYS reuse a dedicated finance export side chat** (never pollute Main chat):

1. Inspect `Muse.app` via `faster-mac-use` (`cua({ app: "Muse" })`). Open or reuse your dedicated finance export side chat.
2. Copy the incremental export prompt via `pbcopy` and submit into the side chat composer (brief CoreGraphics paste+Return restoring frontmost app & cursor):
   ```text
   Output ONLY a single ```json code block (no extra prose) using ALL connected financial accounts, non-Robinhood investment holdings, and transactions: "as_of": "<TODAY>", "accounts" (ALL connected accounts across every login/connector: name, institution, type, subtype, mask, balance, credit_limit, currency), "holdings" (ALL current non-Robinhood/non-employer-stock-plan investment positions across connected brokerages/IRAs: institution, account_name, mask, symbol, name, asset_class, quantity, cost_basis, avg_cost, last_price, market_value), "transactions" (ALL transactions from <LAST_SYNC_DATE> through <TODAY> without omitting any, including pending: date, merchant, amount, account, mask, category, pending), and "summary" (account_count, holding_count, transaction_count, total_amount).
   ```
3. Wait with a one-shot `schedule` timer (~65–80s while Muse pulls all Plaid logins) instead of polling.
4. Click `See more` if scrolled up, then click the newest native AX **`Copy code`** button via `faster-mac-use` (`app.click("@a...")` — background, zero focus steal, zero OCR pixel guessing).
5. Save `pbpaste` to `${PLUGIN_ROOT}/data/imports/muse_<YYYY-MM-DD>.json`, verify `account_count`, `holding_count`, `transaction_count`, and `total_amount` checksum, and ingest with `{ txSource: 'muse', syncSource: 'muse-app' }` (native Plaid v2 taxonomy, stale closed-holding pruning per brokerage account, and cross-source dedup against `chatgpt` / `robinhood` handled automatically).
6. *(Optional fallback only if Muse is down)*: Fall back to native `ChatGPT.app` Finances inside your dedicated finance project via `faster-mac-use`.

### Source B: Robinhood Trading MCP (Real-Time Brokerage, Holdings, Live Quotes, Orders & MTM YTD)
1. Call `get_accounts`, `get_portfolio` (for each account), `get_equity_positions` + `get_equity_quotes` (including `SPY` and all tracked brokerage/ETF symbols), `get_crypto_positions` + `get_crypto_quotes`, `get_bank_accounts`, `get_credit_card_account`, `get_banking_transactions`, `get_credit_transactions` (paginating `next` until null), plus `get_equity_orders`, `get_crypto_orders`, `get_realized_pnl`, and `get_pnl_trade_history` so `computeOrderBasedMtmPerformance` automatically recomputes live Mark-to-Market YTD P&L (never hardcode P&L).
2. Save to `${PLUGIN_ROOT}/data/imports/robinhood_<YYYY-MM-DD>.json` and ingest via `ingestRobinhoodSnapshot`, reprice non-RH holdings with settled closes, and update `data/imports/market_historicals_2024_2026.json` + `ingestMarketHistoricals`.

### Source C: Notion Finance Hub (Bidirectional Info Share Bus)
**Antigravity owns the Notion bridge** (and preserves the Quick Drop Inbox):
1. Pull any JSON drop pasted by the user in the **Quick Drop Inbox** section of the `AGY Copilot Finance Hub` Notion page (`notion-fetch`) and ingest via `ingest_finance_data`.
2. Call `get_notion_hub_markdown` and update the `AGY Copilot Finance Hub` Notion page (`notion-update-page`, escaping literal `$` as `\$`) so net worth, spending pace, upcoming bills, and recent transactions stay mirrored cleanly across all devices.

## 3. AI Transaction Cleaning & Review
1. Call `query_transactions({unreviewed_only: true})` to find messy merchant names or `other` category transactions.
2. Clean merchants, recategorize, and create durable rules via `add_categorization_rule` (ensuring credit card payments and internal account moves stay `tx_type: "transfer"` so spending is never double-counted, while stock-plan liquidation inflows from hidden equity-compensation accounts stay `tx_type: "income"`).
3. Always mask account numbers to last 4 digits (`••••1234`) in user-facing summaries.

## 4. YTD / Multi-Month Historical Backfill (e.g. "把 data 更新到今年年初")
Never ask Muse / ChatGPT to export an entire year in one single response (risks truncation). Always backfill **month-by-month**:
1. **Robinhood MCP first (fast API):** Paginate `get_banking_transactions(start_date="YYYY-01-01")` and `get_credit_transactions(start_date="YYYY-01-01")` using `cursor` until `next` is null, and ingest.
2. **Muse.app (dedicated finance export side chat) month-by-month:** For each missing month (`YYYY-MM-01` through month-end), request `transactions` only (`"accounts": []` after the first chunk) with `summary: {transaction_count, total_amount}`, click native AX `Copy code` via `fmu`, verify checksum, save to `data/imports/muse_<YYYY-MM>.json`, and ingest.
3. After ingesting all chunks, update the **Notion Finance Hub** (`get_notion_hub_markdown` → `notion-update-page`) and call `open_copilot_dashboard({ month, tab })` so the Side Pane refreshes immediately.

## 5. Handling In-Panel Selection, Merchant Lookups & Category Corrections
When the user sends a prompt from the Copilot Money Side Pane Command Bar, Text Selection Popover, or with a Context Pill (`[Copilot Money Selected Transactions ...]`):
1. **Merchant lookup ("这是哪个商家？"):** Inspect the exact `raw_merchant`, `merchant`, `amount`, `date`, and `account` from the attached context. If the descriptor is cryptic (e.g., `PAYPAL *ACMECO`, `NAYAX`, `TST*...`), run `search_web` to identify the exact real-world business and explain what it is, then offer (or apply) a clean rename + category rule.
2. **Category / type correction ("这个不是 Shopping，你分错了，改成 Kids & Education"):** Immediately call `recategorize_transaction` on the exact transaction `id`(s) from the context, AND call `add_categorization_rule` (with `apply_existing: true`) whenever the user wants future charges from that merchant categorized the same way.
3. **Always refresh the open UI:** Immediately call `open_copilot_dashboard` (preserving the user's current `month` and `tab`) after any database write so the open Side Pane updates live!
