import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { getDb, getDashboardState, queryTransactions, getTodayIso, subtractDays, round2, PROJECT_ROOT } from './db.mjs';
import { buildNotionHubMarkdown } from './ingest.mjs';
import {
  updateTransaction,
  createTransaction,
  linkReimbursement,
  unlinkReimbursement,
  createCategory,
  updateCategory,
  deleteCategory,
  updateCategoryBudget,
  addRule,
  createRecurring,
  updateRecurring,
  skipRecurringMonth,
  deleteRecurring,
  createAccount,
  updateAccount,
  deleteAccount,
  upsertHolding,
  createGoal,
  updateGoal,
  contributeGoal,
  deleteGoal,
  dismissAlert,
  importPayload,
  importOrderReceipts,
  matchOrderReceipts,
  fetchGmailReceipts,
  exportCsvReport,
  setNotionHubMeta,
} from './mutations.mjs';
import { generateDigest } from './insights.mjs';
import {
  updateAutoSyncConfig,
  runScheduledSync,
  getLaunchAgentStatus,
  installLaunchAgent,
  uninstallLaunchAgent,
} from './scheduler.mjs';
import { dispatchAppTool } from './tool_dispatch.mjs';

const APP_URI = 'ui://copilot/app.html';
const APP_MIME = 'text/html;profile=mcp-app';
const HTML_PATH = process.env.AGY_COPILOT_HTML || path.join(PROJECT_ROOT, 'dist', 'app.html');

const PANE_META = {
  ui: { resourceUri: APP_URI },
  'com.google.antigravity/ui': {
    entrypoints: [
      { type: 'aux_pane', title: 'Copilot Money' },
      { type: 'global', title: 'Copilot Money' },
    ],
  },
};

const APP_ONLY_META = {
  ui: { visibility: ['app'] },
};

const MODEL_ONLY_META = {
  ui: { visibility: ['model'] },
};

const server = new McpServer(
  { name: 'agy-copilot', version: '2.0.0' },
  { capabilities: { resources: {}, tools: {} } }
);

function loadAppHtml() {
  if (fs.existsSync(HTML_PATH)) {
    return fs.readFileSync(HTML_PATH, 'utf8');
  }
  return `<!doctype html><html><body style="font-family:system-ui;background:#0b0f17;color:#e2e8f0;padding:24px">
    <h2>Copilot Money UI not built yet</h2>
    <p>Run <code>npm run build:ui</code> inside <code>${PROJECT_ROOT}</code>.</p>
  </body></html>`;
}

server.registerResource(
  'copilot-money-ui',
  APP_URI,
  {
    title: 'Copilot Money Dashboard',
    description: 'Interactive Copilot Money-style personal finance dashboard (v2.0)',
    mimeType: APP_MIME,
    _meta: { ui: { prefersBorder: false } },
  },
  async () => ({
    contents: [
      {
        uri: APP_URI,
        mimeType: APP_MIME,
        text: loadAppHtml(),
        _meta: { ui: { prefersBorder: false } },
      },
    ],
  })
);

function formatCompactSummary(state) {
  const s = state.summary;
  const fmt = (n) => `$${Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const spendLine = s.is_single_month
    ? `Spending (${state.selected_month}): ${fmt(s.total_spent)} / ${fmt(s.total_effective_budget)} budget (${s.left_to_spend >= 0 ? `${fmt(s.left_to_spend)} left` : `${fmt(Math.abs(s.left_to_spend))} over`})`
    : `Spending (${state.selected_month}): ${fmt(s.total_spent)} (Avg ${fmt(s.avg_monthly_spend)}/mo over ${s.period_months}m)`;
  const savingsLabel = s.savings_rate_partial ? `${s.savings_rate_pct}% (MTD partial)` : `${s.savings_rate_pct}%`;
  return [
    `Copilot Money Dashboard (${state.selected_month})`,
    `Net Worth: ${fmt(s.net_worth)} (Cash ${fmt(s.cash_total)} | Investments ${fmt(s.investments_total)}${s.manual_assets_total > 0 ? ` | Assets ${fmt(s.manual_assets_total)}` : ''} | Debt -${fmt(s.credit_total + s.loans_total)})`,
    spendLine,
    `Income: ${fmt(s.total_income)} | Savings Rate: ${savingsLabel} | Accounts: ${s.account_count} | To Review: ${s.to_review_count} | Alerts: ${s.active_alerts_count}`,
  ].join('\n');
}

const ALL_TABS = ['dashboard', 'cashflow', 'transactions', 'categories', 'recurrings', 'investments', 'goals', 'accounts'];

// 1. Primary Entrypoint Tool
server.registerTool(
  'open_copilot_dashboard',
  {
    title: 'Copilot Money',
    description: 'Open or refresh the interactive Copilot Money personal finance dashboard (Spending Pace, Cash Flow, Transactions with Keyboard Triage & Reimbursements, Rollover Budgets & Category Groups, Recurrings Calendar, Investments Panorama, Savings Goals, Accounts & Net Worth History). All arguments are optional.',
    inputSchema: {
      month: z.string().optional().describe('Period to view: YYYY-MM (e.g. "2026-12", "2026-11"), "30d", "all", or "custom"'),
      start_date: z.string().optional().describe('Custom start date YYYY-MM-DD (used with end_date)'),
      end_date: z.string().optional().describe('Custom end date YYYY-MM-DD (used with start_date)'),
      tab: z.enum(ALL_TABS).optional().describe('Initial view tab'),
    },
    _meta: PANE_META,
  },
  async (args = {}) => {
    const db = getDb();
    const state = getDashboardState(db, {
      ...(args.month ? { month: args.month } : {}),
      ...(args.start_date ? { startDate: args.start_date } : {}),
      ...(args.end_date ? { endDate: args.end_date } : {}),
    });
    return {
      content: [{ type: 'text', text: formatCompactSummary(state) }],
      structuredContent: {
        ...(args.tab ? { initial_tab: args.tab } : {}),
        explicit_month: Boolean(args.month || (args.start_date && args.end_date)),
        ...state,
      },
    };
  }
);

// 2. Model-facing tools (visibility: ['model'])
server.registerTool(
  'get_financial_summary',
  {
    title: 'Get Financial Summary',
    description: 'Return net worth, cash flow, savings rate, account balances, spending vs rollover budgets, active anomalies, goals, investments allocation, recurring bills status, and unreviewed transactions.',
    inputSchema: {
      month: z.string().optional().describe('Period YYYY-MM, "30d", "all", or "custom"'),
      start_date: z.string().optional(),
      end_date: z.string().optional(),
    },
    _meta: MODEL_ONLY_META,
  },
  async (args = {}) => {
    const db = getDb();
    const state = getDashboardState(db, {
      ...(args.month ? { month: args.month } : {}),
      ...(args.start_date ? { startDate: args.start_date } : {}),
      ...(args.end_date ? { endDate: args.end_date } : {}),
    });
    const payload = {
      as_of: state.as_of,
      selected_month: state.selected_month,
      summary: state.summary,
      monthly_overview: state.monthly_overview,
      category_budgets: state.category_budgets.filter(c => !c.is_hidden).map(c => ({
        id: c.id, name: c.name, group: c.parent_group, spent: c.spent, budget: c.monthly_budget, rollover: c.computed_rollover, effective_budget: c.effective_budget, left: c.left, status: c.status, excluded: c.exclude_from_budget, tx_count: c.tx_count,
      })),
      anomalies: state.anomalies.filter(a => !a.dismissed),
      goals: state.goals,
      investments_summary: {
        total_value: state.investments.total_value,
        portfolio_return_pct: state.investments.portfolio_return_pct,
        sp500_return_pct: state.investments.sp500_return_pct,
        data_source: state.investments.data_source,
        benchmark_source: state.investments.benchmark_source,
        allocation: state.investments.allocation,
      },
      recurrings: state.recurrings.map(r => ({
        id: r.id, merchant: r.merchant, expected: r.expected_amount, frequency: r.frequency, status: r.month_status, due: r.due_date_in_month,
      })),
      tag_reports: state.tag_reports,
      to_review_preview: state.to_review.slice(0, 20).map(t => ({
        id: t.id, date: t.date, merchant: t.merchant, amount: t.amount, net_amount: t.net_amount, category_id: t.category_id, account: t.account_name, mask: t.account_mask, pending: t.pending,
      })),
      sync_runs: state.sync_runs.slice(0, 5),
    };
    return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] };
  }
);

server.registerTool(
  'query_transactions',
  {
    title: 'Query Transactions',
    description: 'Search and filter transactions in the local SQLite ledger by search text, month, start/end date, category, account, tag, tx_type, reviewed status, or excluded flag.',
    inputSchema: {
      search: z.string().optional(),
      month: z.string().optional(),
      start_date: z.string().optional(),
      end_date: z.string().optional(),
      category_id: z.string().optional(),
      account_id: z.string().optional(),
      tag: z.string().optional(),
      tx_type: z.enum(['all', 'regular', 'income', 'transfer', 'investment']).optional(),
      unreviewed_only: z.boolean().optional(),
      review_filter: z.enum(['all', 'unreviewed', 'reviewed']).optional(),
      excluded: z.boolean().optional(),
      limit: z.number().int().min(1).max(200).optional(),
      offset: z.number().int().min(0).optional(),
    },
    _meta: MODEL_ONLY_META,
  },
  async (args = {}) => {
    if (args.month === 'custom' && (!args.start_date || !args.end_date)) {
      return {
        isError: true,
        content: [{ type: 'text', text: 'month="custom" requires both start_date and end_date (YYYY-MM-DD)' }],
      };
    }

    const db = getDb();
    const res = queryTransactions(db, {
      month: args.month,
      start_date: args.start_date,
      end_date: args.end_date,
      search: args.search,
      category_id: args.category_id,
      account_id: args.account_id,
      tag: args.tag,
      tx_type: args.tx_type,
      review_filter: args.review_filter || (args.unreviewed_only ? 'unreviewed' : 'all'),
      excluded: Boolean(args.excluded),
      limit: args.limit || 50,
      offset: args.offset || 0,
    });

    return {
      content: [{
        type: 'text',
        text: JSON.stringify({
          total_matched: res.total_count,
          total_count: res.total_count,
          net_spending: res.net_spending,
          has_more: res.has_more,
          transactions: res.transactions,
        }, null, 2),
      }],
    };
  }
);

server.registerTool(
  'ingest_finance_data',
  {
    title: 'Ingest Finance JSON or CSV',
    description: 'Ingest a ChatGPT.app Finances JSON export, a Robinhood Trading MCP snapshot JSON, or a bank CSV string into the local SQLite ledger.',
    inputSchema: {
      content: z.string().describe('Raw JSON or CSV text'),
      format: z.enum(['auto', 'json', 'csv']).optional(),
      invert_signs: z.boolean().optional().describe('Optional for CSV imports: flip outflow/inflow sign convention'),
    },
    _meta: MODEL_ONLY_META,
  },
  async (args) => {
    const db = getDb();
    const res = importPayload(db, args);
    return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
  }
);

server.registerTool(
  'recategorize_transaction',
  {
    title: 'Update / Recategorize Transaction',
    description: 'Update merchant display name, category_id, tx_type, reviewed status, notes, tags, amount, date, excluded, or recurring flag for a transaction.',
    inputSchema: {
      id: z.string(),
      merchant: z.string().optional(),
      category_id: z.string().optional(),
      tx_type: z.enum(['regular', 'income', 'transfer', 'investment']).optional(),
      notes: z.string().optional(),
      tags: z.array(z.string()).optional(),
      reviewed: z.boolean().optional(),
      is_recurring: z.boolean().optional(),
      excluded: z.boolean().optional(),
      amount: z.number().optional(),
      date: z.string().optional(),
    },
    _meta: MODEL_ONLY_META,
  },
  async (args) => {
    const db = getDb();
    const res = updateTransaction(db, args);
    return { content: [{ type: 'text', text: JSON.stringify(res) }] };
  }
);

server.registerTool(
  'create_manual_transaction',
  {
    title: 'Create Manual Transaction',
    description: 'Add a manual transaction (e.g., Cash, Venmo, Zelle) to the local ledger.',
    inputSchema: {
      date: z.string(),
      merchant: z.string(),
      amount: z.number(),
      tx_type: z.enum(['regular', 'income', 'transfer', 'investment']).optional(),
      category_id: z.string().optional(),
      account_id: z.string().nullable().optional(),
      account_name: z.string().optional(),
      notes: z.string().optional(),
      tags: z.array(z.string()).optional(),
      reviewed: z.boolean().optional(),
      is_recurring: z.boolean().optional(),
    },
    _meta: MODEL_ONLY_META,
  },
  async (args) => {
    const db = getDb();
    return { content: [{ type: 'text', text: JSON.stringify(createTransaction(db, args)) }] };
  }
);

server.registerTool(
  'link_reimbursement',
  {
    title: 'Link Reimbursement to Expense',
    description: 'Pair an inflow/Venmo/reimbursement transaction to an expense transaction so category spend shows net out-of-pocket cost.',
    inputSchema: {
      reimbursement_tx_id: z.string(),
      expense_tx_id: z.string(),
      amount: z.number().positive().nullable().optional(),
    },
    _meta: MODEL_ONLY_META,
  },
  async (args) => {
    const db = getDb();
    return { content: [{ type: 'text', text: JSON.stringify(linkReimbursement(db, args)) }] };
  }
);

server.registerTool(
  'add_categorization_rule',
  {
    title: 'Add Multi-Condition Categorization Rule',
    description: 'Create a persistent multi-condition rule (merchant/notes match, min/max amount, specific account, direction) to rename, categorize, tag, and apply retroactively.',
    inputSchema: {
      match_pattern: z.string().optional(),
      match_field: z.enum(['merchant', 'raw_merchant', 'notes', 'any']).optional(),
      min_amount: z.number().min(0).nullable().optional(),
      max_amount: z.number().min(0).nullable().optional(),
      account_id: z.string().nullable().optional(),
      direction: z.enum(['any', 'outflow', 'inflow']).optional(),
      rename_to: z.string().nullable().optional(),
      category_id: z.string().nullable().optional(),
      tx_type: z.enum(['regular', 'income', 'transfer', 'investment']).nullable().optional(),
      mark_recurring: z.boolean().optional(),
      add_tags: z.array(z.string()).optional(),
      priority: z.number().int().optional(),
      apply_existing: z.boolean().optional(),
    },
    _meta: MODEL_ONLY_META,
  },
  async (args) => {
    const db = getDb();
    const res = addRule(db, args);
    return { content: [{ type: 'text', text: JSON.stringify(res) }] };
  }
);

server.registerTool(
  'set_category_budget',
  {
    title: 'Set Category Budget & Properties',
    description: 'Update a category budget, rollover settings, parent group, hide flag, or exclude_from_budget flag.',
    inputSchema: {
      id: z.string(),
      name: z.string().optional(),
      emoji: z.string().optional(),
      color: z.string().optional(),
      parent_group: z.string().optional(),
      monthly_budget: z.number().min(0).optional(),
      rollover_enabled: z.boolean().optional(),
      rollover_balance: z.number().optional(),
      rollover_start_month: z.string().nullable().optional(),
      is_hidden: z.boolean().optional(),
      exclude_from_budget: z.boolean().optional(),
    },
    _meta: MODEL_ONLY_META,
  },
  async (args) => {
    const db = getDb();
    return { content: [{ type: 'text', text: JSON.stringify(updateCategoryBudget(db, args)) }] };
  }
);

server.registerTool(
  'manage_category',
  {
    title: 'Create or Delete Category',
    description: 'Create a custom category or delete an existing category (safely reassigning its transactions).',
    inputSchema: {
      action: z.enum(['create', 'delete']),
      id: z.string().optional(),
      name: z.string().optional(),
      emoji: z.string().optional(),
      color: z.string().optional(),
      parent_group: z.string().optional(),
      monthly_budget: z.number().optional(),
      rollover_enabled: z.boolean().optional(),
      rollover_balance: z.number().optional(),
      rollover_start_month: z.string().nullable().optional(),
      is_hidden: z.boolean().optional(),
      exclude_from_budget: z.boolean().optional(),
      fallback_category_id: z.string().optional(),
    },
    _meta: MODEL_ONLY_META,
  },
  async (args) => {
    const db = getDb();
    const res = args.action === 'create' ? createCategory(db, args) : deleteCategory(db, args);
    return { content: [{ type: 'text', text: JSON.stringify(res) }] };
  }
);

server.registerTool(
  'import_order_receipts',
  {
    title: 'Import & Match Order Receipts (Amazon/Venmo/Costco/Target/Apple)',
    description: 'Import receipt text or JSON array of orders (or sync from Gmail CLI) and fuzzy-match them to ambiguous bank/card transactions, updating notes automatically.',
    inputSchema: {
      content: z.string().optional().describe('Raw receipt email text or JSON string'),
      from_gmail: z.boolean().optional().describe('Attempt to fetch receipts directly via Gmail CLI'),
      days: z.number().int().min(1).max(365).optional(),
    },
    _meta: MODEL_ONLY_META,
  },
  async (args) => {
    const db = getDb();
    const res = args.from_gmail
      ? await fetchGmailReceipts(db, { days: args.days || 30 })
      : args.content
        ? importOrderReceipts(db, { content: args.content, auto_match: true })
        : matchOrderReceipts(db);
    return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
  }
);

server.registerTool(
  'generate_financial_digest',
  {
    title: 'Generate Weekly or Monthly Digest Report',
    description: 'Generate a proactive Weekly or Monthly financial digest in Markdown & HTML (with anomalies, spending pace, top categories, upcoming bills, and goals).',
    inputSchema: {
      type: z.enum(['weekly', 'monthly']).optional(),
      month: z.string().optional(),
      save_to_disk: z.boolean().optional(),
    },
    _meta: MODEL_ONLY_META,
  },
  async (args = {}) => {
    const db = getDb();
    const cleanMonth = args.month && !['30d', 'all', 'custom'].includes(args.month) ? args.month : null;
    const res = generateDigest(db, {
      type: args.type || 'weekly',
      month: cleanMonth,
      saveToDisk: Boolean(args.save_to_disk),
    });
    const text = res.saved_paths
      ? `${res.markdown}\n\n---\nSaved report files:\n- Markdown: \`${res.saved_paths.markdown_path}\`\n- HTML: \`${res.saved_paths.html_path}\``
      : res.markdown;
    return {
      content: [{ type: 'text', text }],
      ...(res.saved_paths ? { structuredContent: { period_label: res.period_label, alerts_count: res.alerts_count, summary: res.summary, saved_paths: res.saved_paths } } : {}),
    };
  }
);

server.registerTool(
  'dismiss_alert',
  {
    title: 'Dismiss or Restore Proactive Alert',
    description: 'Dismiss (or restore) a proactive financial anomaly alert by its alert_key (e.g., after the user explains a large charge or duplicate in chat).',
    inputSchema: {
      alert_key: z.string(),
      dismissed: z.boolean().optional(),
    },
    _meta: MODEL_ONLY_META,
  },
  async (args) => {
    const db = getDb();
    return { content: [{ type: 'text', text: JSON.stringify(dismissAlert(db, args)) }] };
  }
);

server.registerTool(
  'manage_savings_goal',
  {
    title: 'Create, Update, Contribute to, or Delete Savings Goal',
    description: 'Create, update, log a contribution to, or delete a savings goal with target amount, target date, and optional linked savings account.',
    inputSchema: {
      action: z.enum(['create', 'update', 'contribute', 'delete']),
      id: z.string().optional(),
      name: z.string().optional(),
      emoji: z.string().optional(),
      color: z.string().optional(),
      target_amount: z.number().optional(),
      current_amount: z.number().optional(),
      amount: z.number().optional().describe('Contribution amount when action="contribute"'),
      target_date: z.string().nullable().optional(),
      account_id: z.string().nullable().optional(),
      use_account_balance: z.boolean().optional(),
      monthly_contribution: z.number().optional(),
      notes: z.string().optional(),
      is_completed: z.boolean().optional(),
    },
    _meta: MODEL_ONLY_META,
  },
  async (args) => {
    const db = getDb();
    let res;
    if (args.action === 'create') res = createGoal(db, args);
    else if (args.action === 'contribute') res = contributeGoal(db, args);
    else if (args.action === 'delete') res = deleteGoal(db, args);
    else res = updateGoal(db, args);
    return { content: [{ type: 'text', text: JSON.stringify(res) }] };
  }
);

server.registerTool(
  'manage_manual_account',
  {
    title: 'Add, Update, or Delete Manual Asset / Liability',
    description: 'Add, update, or delete (or hide synced) real estate, vehicle, other asset, or mortgage/auto loan account included in Net Worth.',
    inputSchema: {
      action: z.enum(['create', 'update', 'delete']),
      id: z.string().optional(),
      name: z.string().optional(),
      institution: z.string().optional(),
      account_group: z.enum(['cash', 'investments', 'real_estate', 'vehicles', 'other_assets', 'credit', 'loans']).optional(),
      subtype: z.string().optional(),
      mask: z.string().optional(),
      balance: z.number().optional(),
      credit_limit: z.number().nullable().optional(),
      asset_category: z.string().optional(),
      notes: z.string().optional(),
      is_hidden: z.boolean().optional(),
      as_of: z.string().optional(),
    },
    _meta: MODEL_ONLY_META,
  },
  async (args) => {
    const db = getDb();
    const res = args.action === 'create'
      ? createAccount(db, args)
      : args.action === 'delete'
        ? deleteAccount(db, args)
        : updateAccount(db, args);
    return { content: [{ type: 'text', text: JSON.stringify(res) }] };
  }
);

server.registerTool(
  'manage_recurring',
  {
    title: 'Create, Update, Skip, or Delete Recurring Bill',
    description: 'Manually add, edit, skip a month for, or delete a recurring bill/subscription.',
    inputSchema: {
      action: z.enum(['create', 'update', 'skip', 'delete']),
      id: z.string().optional(),
      merchant: z.string().optional(),
      match_pattern: z.string().optional(),
      expected_amount: z.number().optional(),
      frequency: z.enum(['weekly', 'biweekly', 'monthly', 'quarterly', 'annual', 'yearly']).optional(),
      due_day: z.number().int().min(1).max(31).optional(),
      next_due_date: z.string().optional(),
      last_paid_date: z.string().nullable().optional(),
      last_paid_amount: z.number().nullable().optional(),
      category_id: z.string().optional(),
      account_name: z.string().optional(),
      notes: z.string().optional(),
      active: z.boolean().optional(),
      target_month: z.string().optional(),
      month: z.string().optional(),
      skipped: z.boolean().optional(),
    },
    _meta: MODEL_ONLY_META,
  },
  async (args) => {
    const db = getDb();
    const res = args.action === 'create'
      ? createRecurring(db, args)
      : args.action === 'skip'
        ? skipRecurringMonth(db, args)
        : args.action === 'delete'
          ? deleteRecurring(db, args)
          : updateRecurring(db, args);
    return { content: [{ type: 'text', text: JSON.stringify(res) }] };
  }
);

server.registerTool(
  'upsert_investment_holding',
  {
    title: 'Add or Update Investment Holding',
    description: 'Add or update a multi-brokerage stock/ETF/bond/crypto holding.',
    inputSchema: {
      id: z.string().optional(),
      symbol: z.string(),
      name: z.string().optional(),
      brokerage: z.string().optional(),
      account_id: z.string().nullable().optional(),
      account_mask: z.string().optional(),
      asset_class: z.enum(['equity', 'etf', 'bond', 'crypto', 'cash']).optional(),
      region: z.enum(['us', 'international', 'global', 'crypto']).optional(),
      quantity: z.number().positive(),
      avg_cost: z.number().min(0),
      last_price: z.number().min(0),
      prev_close: z.number().min(0).optional(),
    },
    _meta: MODEL_ONLY_META,
  },
  async (args) => {
    const db = getDb();
    return { content: [{ type: 'text', text: JSON.stringify(upsertHolding(db, args)) }] };
  }
);

server.registerTool(
  'export_csv_report',
  {
    title: 'Export CSV Report',
    description: 'Export transactions, cashflow, budgets, or tags report to RFC-4180 CSV and save to data/exports/.',
    inputSchema: {
      kind: z.enum(['transactions', 'cashflow', 'budgets', 'tags']).optional(),
      month: z.string().optional(),
      start_date: z.string().optional(),
      end_date: z.string().optional(),
      tag: z.string().optional(),
      category_id: z.string().optional(),
      search: z.string().optional(),
      account_id: z.string().optional(),
      tx_type: z.enum(['all', 'regular', 'income', 'transfer', 'investment']).optional(),
      review_filter: z.enum(['all', 'unreviewed', 'reviewed']).optional(),
      excluded: z.boolean().optional(),
      save_to_disk: z.boolean().optional(),
    },
    _meta: MODEL_ONLY_META,
  },
  async (args = {}) => {
    const db = getDb();
    const res = exportCsvReport(db, {
      ...args,
      saveToDisk: args.save_to_disk !== false,
    });
    return { content: [{ type: 'text', text: JSON.stringify({ ok: res.ok, filename: res.filename, row_count: res.row_count, saved_path: res.saved_path }) }] };
  }
);

server.registerTool(
  'configure_auto_sync',
  {
    title: 'Configure or Run Background Auto-Sync',
    description: 'Update background auto-sync & digest schedule settings, inspect real LaunchAgent status, or trigger a background sync run now.',
    inputSchema: {
      run_now: z.boolean().optional(),
      enabled: z.boolean().optional(),
      frequency: z.enum(['hourly', 'every_6h', 'daily', 'weekly', 'manual']).optional(),
      time_of_day: z.string().optional(),
      digest_frequency: z.enum(['weekly', 'monthly', 'off']).optional(),
      digest_day: z.enum(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']).optional(),
      digest_email: z.string().optional(),
      auto_send_digest: z.boolean().optional(),
      auto_match_receipts: z.boolean().optional(),
    },
    _meta: MODEL_ONLY_META,
  },
  async (args = {}) => {
    const db = getDb();
    const cfg = updateAutoSyncConfig(db, args);
    let schedulerAction = null;
    if (args.enabled === true) {
      schedulerAction = await installLaunchAgent(db);
    } else if (args.enabled === false) {
      schedulerAction = await uninstallLaunchAgent(db);
    } else if (args.frequency || args.time_of_day || args.digest_day) {
      const curStatus = await getLaunchAgentStatus();
      if (curStatus.installed) {
        schedulerAction = await installLaunchAgent(db);
      }
    }
    const schedulerStatus = await getLaunchAgentStatus();
    let run = null;
    if (args.run_now) {
      run = runScheduledSync(db, { saveDigest: true });
      if (run?._draftPromise) {
        run.digest_draft_result = await run._draftPromise;
      }
    }
    return {
      content: [{
        type: 'text',
        text: JSON.stringify({ config: schedulerAction?.config || cfg, scheduler_action: schedulerAction, scheduler_status: schedulerStatus, run }, null, 2),
      }],
    };
  }
);

server.registerTool(
  'get_notion_hub_markdown',
  {
    title: 'Build Notion Finance Hub Markdown',
    description: 'Generate clean Notion-flavored Markdown summarizing net worth, alerts, multi-month cash flow & savings rate, rollover budgets, investments, goals, recurrings status, tags, recent transactions, and mobile drop inbox.',
    inputSchema: {
      month: z.string().optional(),
    },
    _meta: MODEL_ONLY_META,
  },
  async (args = {}) => {
    const db = getDb();
    const md = buildNotionHubMarkdown(db, args.month || null);
    return { content: [{ type: 'text', text: md }] };
  }
);

server.registerTool(
  'save_notion_hub_link',
  {
    title: 'Save Notion Finance Hub Link',
    description: 'Record the Notion Finance Hub page ID and URL in local SQLite metadata.',
    inputSchema: {
      page_id: z.string(),
      url: z.string(),
      title: z.string(),
    },
    _meta: MODEL_ONLY_META,
  },
  async (args) => {
    const db = getDb();
    return { content: [{ type: 'text', text: JSON.stringify(setNotionHubMeta(db, args)) }] };
  }
);

// 3. App-only tools (dispatched uniformly through async dispatchAppTool)
function registerAppTool(name, title, description, inputSchema) {
  server.registerTool(
    name,
    { title, description, inputSchema, _meta: APP_ONLY_META },
    async (args = {}) => {
      const db = getDb();
      try {
        const res = await dispatchAppTool(db, name, args);
        if (res.isRaw) {
          return { content: [{ type: 'text', text: 'ok' }], structuredContent: res.data };
        }
        return {
          content: [{ type: 'text', text: 'ok' }],
          structuredContent: res.state,
        };
      } catch (err) {
        return { isError: true, content: [{ type: 'text', text: String(err?.message || err) }] };
      }
    }
  );
}

const periodShape = {
  month: z.string().optional(),
  start_date: z.string().optional(),
  end_date: z.string().optional(),
  tag: z.string().optional(),
};

registerAppTool('app_get_state', 'App Get State', 'Fetch live dashboard state.', periodShape);
registerAppTool('app_query_transactions', 'App Query Transactions', 'Server-backed paginated search and filter across transactions (including excluded transactions).', {
  month: z.string().optional(),
  start_date: z.string().optional(),
  end_date: z.string().optional(),
  as_of: z.string().optional(),
  search: z.string().optional(),
  category_id: z.string().optional(),
  account_id: z.string().optional(),
  tx_type: z.enum(['all', 'regular', 'income', 'transfer', 'investment']).optional(),
  tag: z.string().optional(),
  review_filter: z.enum(['all', 'unreviewed', 'reviewed']).optional(),
  excluded: z.boolean().optional(),
  limit: z.number().int().min(1).max(500).optional(),
  offset: z.number().int().min(0).optional(),
});
registerAppTool('app_review_transaction', 'App Review Transaction', 'Toggle reviewed status.', { id: z.string(), reviewed: z.boolean().optional(), ...periodShape });
registerAppTool('app_review_batch', 'App Review Batch', 'Mark multiple transactions reviewed.', { ids: z.array(z.string()), ...periodShape });
registerAppTool('app_recategorize_batch', 'App Recategorize Batch', 'Recategorize multiple transactions.', {
  ids: z.array(z.string()), category_id: z.string().optional(), tx_type: z.enum(['regular', 'income', 'transfer', 'investment']).optional(), create_rules: z.boolean().optional(), ...periodShape,
});
registerAppTool('app_create_transaction', 'App Create Transaction', 'Add manual transaction.', {
  date: z.string(), merchant: z.string(), amount: z.number(), tx_type: z.enum(['regular', 'income', 'transfer', 'investment']).optional(),
  category_id: z.string().optional(), account_id: z.string().nullable().optional(), account_name: z.string().optional(),
  notes: z.string().optional(), tags: z.array(z.string()).optional(), reviewed: z.boolean().optional(), is_recurring: z.boolean().optional(), ...periodShape,
});
registerAppTool('app_update_transaction', 'App Update Transaction', 'Edit transaction fields.', {
  id: z.string(), merchant: z.string().optional(), category_id: z.string().optional(), tx_type: z.enum(['regular', 'income', 'transfer', 'investment']).optional(),
  notes: z.string().optional(), tags: z.array(z.string()).optional(), reviewed: z.boolean().optional(), is_recurring: z.boolean().optional(),
  excluded: z.boolean().optional(), amount: z.number().optional(), date: z.string().optional(), ...periodShape,
});
registerAppTool('app_split_transaction', 'App Split Transaction', 'Split transaction across categories.', {
  id: z.string(),
  splits: z.array(z.object({ amount: z.number(), category_id: z.string(), merchant: z.string().optional(), notes: z.string().optional() })),
  ...periodShape,
});
registerAppTool('app_split_from_receipt', 'App Split From Receipt', 'Auto-split transaction using matched receipt items.', {
  receipt_id: z.string().optional(), tx_id: z.string().optional(), ...periodShape,
});
registerAppTool('app_link_reimbursement', 'App Link Reimbursement', 'Pair a reimbursement inflow to an expense.', {
  reimbursement_tx_id: z.string(), expense_tx_id: z.string(), amount: z.number().optional(), ...periodShape,
});
registerAppTool('app_unlink_reimbursement', 'App Unlink Reimbursement', 'Remove reimbursement pairing.', {
  reimbursement_tx_id: z.string(), ...periodShape,
});
registerAppTool('app_search_pair_candidates', 'App Search AA Pair Candidates', 'Search cross-month reimbursement/expense pairing candidates.', {
  tx_id: z.string(), query: z.string().optional(), limit: z.number().int().optional(),
});
registerAppTool('app_create_category', 'App Create Category', 'Create category.', {
  name: z.string(), emoji: z.string().optional(), color: z.string().optional(), parent_group: z.string().optional(),
  monthly_budget: z.number().min(0).optional(), rollover_enabled: z.boolean().optional(), rollover_balance: z.number().optional(),
  rollover_start_month: z.string().nullable().optional(), is_hidden: z.boolean().optional(), exclude_from_budget: z.boolean().optional(), ...periodShape,
});
registerAppTool('app_update_category', 'App Update Category', 'Update category.', {
  id: z.string(), name: z.string().optional(), emoji: z.string().optional(), color: z.string().optional(), parent_group: z.string().optional(),
  monthly_budget: z.number().min(0).optional(), rollover_enabled: z.boolean().optional(), rollover_balance: z.number().optional(),
  rollover_start_month: z.string().nullable().optional(), is_hidden: z.boolean().optional(), exclude_from_budget: z.boolean().optional(), ...periodShape,
});
registerAppTool('app_delete_category', 'App Delete Category', 'Delete category and reassign txs.', {
  id: z.string(), fallback_category_id: z.string().optional(), ...periodShape,
});
registerAppTool('app_update_budget', 'App Update Budget', 'Update category budget or rollover.', {
  id: z.string(), monthly_budget: z.number().min(0).optional(), rollover_enabled: z.boolean().optional(),
  rollover_balance: z.number().optional(), rollover_start_month: z.string().nullable().optional(), ...periodShape,
});
registerAppTool('app_add_rule', 'App Add Rule', 'Add multi-condition rule.', {
  match_pattern: z.string().optional(), match_field: z.string().optional(), min_amount: z.number().nullable().optional(), max_amount: z.number().nullable().optional(),
  account_id: z.string().nullable().optional(), direction: z.string().optional(), rename_to: z.string().nullable().optional(),
  category_id: z.string().nullable().optional(), tx_type: z.enum(['regular', 'income', 'transfer', 'investment']).nullable().optional(),
  mark_recurring: z.boolean().optional(), add_tags: z.array(z.string()).optional(), priority: z.number().int().optional(), apply_existing: z.boolean().optional(), ...periodShape,
});
registerAppTool('app_update_rule', 'App Update Rule', 'Update multi-condition rule.', {
  id: z.string(), match_pattern: z.string().optional(), match_field: z.string().optional(), min_amount: z.number().nullable().optional(), max_amount: z.number().nullable().optional(),
  account_id: z.string().nullable().optional(), direction: z.string().optional(), rename_to: z.string().nullable().optional(),
  category_id: z.string().nullable().optional(), tx_type: z.string().nullable().optional(), mark_recurring: z.boolean().optional(),
  add_tags: z.array(z.string()).optional(), priority: z.number().int().optional(), apply_existing: z.boolean().optional(), ...periodShape,
});
registerAppTool('app_delete_rule', 'App Delete Rule', 'Delete rule.', { id: z.string(), ...periodShape });
registerAppTool('app_reapply_rules', 'App Reapply Rules', 'Reapply all rules to unreviewed transactions.', periodShape);
registerAppTool('app_create_recurring', 'App Create Recurring', 'Create manual recurring bill.', {
  merchant: z.string(), match_pattern: z.string().optional(), category_id: z.string().optional(), expected_amount: z.number(),
  frequency: z.string().optional(), due_day: z.number().int().optional(), next_due_date: z.string().optional(),
  account_name: z.string().optional(), notes: z.string().optional(), ...periodShape,
});
registerAppTool('app_update_recurring', 'App Update Recurring', 'Edit recurring bill.', {
  id: z.string(), merchant: z.string().optional(), match_pattern: z.string().optional(), category_id: z.string().optional(),
  expected_amount: z.number().optional(), frequency: z.string().optional(), due_day: z.number().int().optional(),
  next_due_date: z.string().optional(), account_name: z.string().optional(), notes: z.string().optional(), active: z.boolean().optional(), ...periodShape,
});
registerAppTool('app_skip_recurring_month', 'App Skip Recurring Month', 'Skip or unskip a bill for a month.', {
  id: z.string(), target_month: z.string().optional(), skipped: z.boolean().optional(), ...periodShape,
});
registerAppTool('app_delete_recurring', 'App Delete Recurring', 'Delete recurring bill.', { id: z.string(), ...periodShape });
registerAppTool('app_toggle_recurring', 'App Toggle Recurring', 'Toggle recurring active status.', { id: z.string(), active: z.boolean(), ...periodShape });
registerAppTool('app_create_account', 'App Create Account', 'Create manual asset or liability.', {
  name: z.string(), institution: z.string().optional(), account_group: z.string(), subtype: z.string().optional(), mask: z.string().optional(),
  balance: z.number(), credit_limit: z.number().nullable().optional(), asset_category: z.string().optional(), notes: z.string().optional(), ...periodShape,
});
registerAppTool('app_update_account', 'App Update Account', 'Update account valuation or settings.', {
  id: z.string(), name: z.string().optional(), institution: z.string().optional(), account_group: z.string().optional(),
  subtype: z.string().optional(), is_hidden: z.boolean().optional(), as_of: z.string().optional(), mask: z.string().optional(),
  balance: z.number().optional(), credit_limit: z.number().nullable().optional(), asset_category: z.string().optional(), notes: z.string().optional(), ...periodShape,
});
registerAppTool('app_delete_account', 'App Delete Account', 'Delete manual account or hide synced account.', { id: z.string(), ...periodShape });
registerAppTool('app_get_account_history', 'App Get Account History', 'Get single-account historical balance curve.', { account_id: z.string() });
registerAppTool('app_upsert_holding', 'App Upsert Holding', 'Add or edit investment holding.', {
  id: z.string().optional(), symbol: z.string(), name: z.string().optional(), brokerage: z.string().optional(),
  account_id: z.string().nullable().optional(), account_mask: z.string().optional(), asset_class: z.string().optional(), region: z.string().optional(),
  quantity: z.number(), avg_cost: z.number(), last_price: z.number(), prev_close: z.number().optional(), ...periodShape,
});
registerAppTool('app_delete_holding', 'App Delete Holding', 'Delete holding.', { id: z.string(), ...periodShape });
registerAppTool('app_create_goal', 'App Create Goal', 'Create savings goal.', {
  name: z.string(), emoji: z.string().optional(), color: z.string().optional(), target_amount: z.number(),
  current_amount: z.number().optional(), target_date: z.string().nullable().optional(), account_id: z.string().nullable().optional(),
  use_account_balance: z.boolean().optional(), monthly_contribution: z.number().optional(), notes: z.string().optional(), ...periodShape,
});
registerAppTool('app_update_goal', 'App Update Goal', 'Update savings goal.', {
  id: z.string(), name: z.string().optional(), emoji: z.string().optional(), color: z.string().optional(),
  target_amount: z.number().optional(), current_amount: z.number().optional(), target_date: z.string().nullable().optional(),
  account_id: z.string().nullable().optional(), use_account_balance: z.boolean().optional(), monthly_contribution: z.number().optional(),
  notes: z.string().optional(), is_completed: z.boolean().optional(), ...periodShape,
});
registerAppTool('app_contribute_goal', 'App Contribute Goal', 'Add manual contribution to savings goal.', {
  id: z.string(), amount: z.number(), ...periodShape,
});
registerAppTool('app_delete_goal', 'App Delete Goal', 'Delete savings goal.', { id: z.string(), ...periodShape });
registerAppTool('app_dismiss_alert', 'App Dismiss Alert', 'Dismiss an anomaly alert.', { alert_key: z.string(), dismissed: z.boolean().optional(), ...periodShape });
registerAppTool('app_restore_alerts', 'App Restore Alerts', 'Restore all dismissed alerts.', periodShape);
registerAppTool('app_import_data', 'App Import JSON or CSV', 'Import ChatGPT JSON, Robinhood JSON, or CSV.', {
  content: z.string(), format: z.enum(['auto', 'json', 'csv']).optional(), invert_signs: z.boolean().optional(), ...periodShape,
});
registerAppTool('app_import_receipts', 'App Import Receipts', 'Import receipt text or JSON and auto-match.', {
  content: z.string(), source: z.string().optional(), auto_match: z.boolean().optional(), ...periodShape,
});
registerAppTool('app_match_receipts', 'App Match Receipts', 'Run fuzzy order receipt matching.', periodShape);
registerAppTool('app_link_receipt', 'App Link Receipt', 'Link receipt to transaction.', { receipt_id: z.string(), tx_id: z.string(), ...periodShape });
registerAppTool('app_delete_receipt', 'App Delete Receipt', 'Delete order receipt.', { id: z.string(), ...periodShape });
registerAppTool('app_fetch_gmail_receipts', 'App Fetch Gmail Receipts', 'Scan Gmail CLI for order receipts.', { days: z.number().int().min(1).max(365).optional(), ...periodShape });
registerAppTool('app_generate_digest', 'App Generate Digest', 'Generate Weekly or Monthly Markdown/HTML digest.', { type: z.enum(['weekly', 'monthly']).optional(), month: z.string().optional(), save_to_disk: z.boolean().optional() });
registerAppTool('app_create_digest_draft', 'App Create Digest Gmail Draft', 'Create Gmail draft with digest.', { to: z.string(), type: z.enum(['weekly', 'monthly']).optional(), month: z.string().optional() });
registerAppTool('app_update_auto_sync', 'App Update Auto Sync', 'Update auto-sync configuration.', {
  enabled: z.boolean().optional(), frequency: z.enum(['hourly', 'every_6h', 'daily', 'weekly', 'manual']).optional(), time_of_day: z.string().optional(),
  digest_frequency: z.string().optional(), digest_day: z.string().optional(), digest_email: z.string().optional(),
  auto_send_digest: z.boolean().optional(), auto_match_receipts: z.boolean().optional(), ...periodShape,
});
registerAppTool('app_scheduler_status', 'App Scheduler Status', 'Check macOS LaunchAgent status.', {});
registerAppTool('app_install_scheduler', 'App Install Scheduler', 'Install macOS LaunchAgent for auto-sync.', periodShape);
registerAppTool('app_uninstall_scheduler', 'App Uninstall Scheduler', 'Remove macOS LaunchAgent.', periodShape);
registerAppTool('app_run_auto_sync', 'App Run Auto Sync', 'Run background sync & anomaly scan now.', periodShape);
registerAppTool('app_export_csv', 'App Export CSV', 'Generate and save CSV report.', {
  kind: z.enum(['transactions', 'cashflow', 'budgets', 'tags']).optional(),
  tag: z.string().optional(),
  category_id: z.string().optional(),
  search: z.string().optional(),
  account_id: z.string().optional(),
  tx_type: z.enum(['all', 'regular', 'income', 'transfer', 'investment']).optional(),
  review_filter: z.enum(['all', 'unreviewed', 'reviewed']).optional(),
  excluded: z.boolean().optional(),
  save_to_disk: z.boolean().optional(),
  ...periodShape,
});
registerAppTool('app_clipboard_copy', 'App Copy to macOS Clipboard', 'Copy text via pbcopy.', { text: z.string() });
registerAppTool('app_clipboard_paste', 'App Read macOS Clipboard', 'Read text via pbpaste.', {});

const transport = new StdioServerTransport();
await server.connect(transport);
