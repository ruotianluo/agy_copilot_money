import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import {
  getDb,
  initSchema,
  loadPersonalConfig,
  getDashboardState,
  queryTransactions,
  getAccountBalanceHistory,
  searchReimbursementCandidates,
  buildSp500IndexMap,
  withTransaction,
  getMeta,
  subtractDays,
  addMonths,
  round2,
  PROJECT_ROOT,
} from '../server/db.mjs';
import {
  ingestChatGPTJson,
  ingestMarketHistoricals,
  computeOrderBasedMtmPerformance,
  detectAndUpsertRecurrings,
  buildNotionHubMarkdown,
  ruleMatchesTransaction,
} from '../server/ingest.mjs';
import {
  createTransaction,
  updateTransaction,
  recategorizeBatch,
  splitTransaction,
  splitTransactionFromReceipt,
  linkReimbursement,
  unlinkReimbursement,
  createCategory,
  updateCategory,
  deleteCategory,
  addRule,
  updateRule,
  deleteRule,
  createRecurring,
  updateRecurring,
  skipRecurringMonth,
  deleteRecurring,
  createAccount,
  updateAccount,
  deleteAccount,
  upsertHolding,
  deleteHolding,
  createGoal,
  contributeGoal,
  deleteGoal,
  dismissAlert,
  restoreAlerts,
  importPayload,
  importOrderReceipts,
  matchOrderReceipts,
  exportCsvReport,
  csvEscape,
} from '../server/mutations.mjs';
import { parseReceiptText, normalizeGmailMessage, parsePlainGmailReadOutput } from '../server/receipts.mjs';
import { generateDigest } from '../server/insights.mjs';
import {
  buildLaunchAgentPlist,
  installLaunchAgent,
  uninstallLaunchAgent,
  runScheduledSync,
  updateAutoSyncConfig,
} from '../server/scheduler.mjs';
import { createDevServer } from '../server/dev_server.mjs';
import { dispatchAppTool } from '../server/tool_dispatch.mjs';

function makeTempDb(prefix = 'copilot_test') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}_`));
  const dbPath = path.join(dir, 'test.db');
  const db = getDb(dbPath);
  return {
    dir,
    dbPath,
    db,
    cleanup() {
      try { db.close(); } catch { /* ignore */ }
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
    },
  };
}

function seedSyntheticDemoDb(db) {
  const checking = createAccount(db, { name: 'Everyday Checking', institution: 'Chase', account_group: 'cash', mask: '1101', balance: 18500 });
  const card = createAccount(db, { name: 'Rewards Card', institution: 'Chase', account_group: 'credit', mask: '4242', balance: 1850 });
  const brokerage = createAccount(db, { name: 'Individual Brokerage', institution: 'Fidelity', account_group: 'investments', mask: '8801', balance: 125000 });
  const ira = createAccount(db, { name: 'Roth IRA', institution: 'Vanguard', account_group: 'investments', mask: '8802', balance: 95000, asset_category: 'retirement_etf' });

  upsertHolding(db, { symbol: 'VOO', name: 'Vanguard S&P 500 ETF', brokerage: 'Fidelity', account_id: brokerage.id, account_mask: '8801', asset_class: 'etf', region: 'us', quantity: 150, avg_cost: 420, last_price: 510 });
  upsertHolding(db, { symbol: 'VXUS', name: 'Total Intl Stock ETF', brokerage: 'Fidelity', account_id: brokerage.id, account_mask: '8801', asset_class: 'etf', region: 'international', quantity: 400, avg_cost: 55, last_price: 62 });
  upsertHolding(db, { symbol: 'BND', name: 'Total Bond Market ETF', brokerage: 'Vanguard', account_id: ira.id, account_mask: '8802', asset_class: 'bond', region: 'us', quantity: 250, avg_cost: 72, last_price: 74 });

  const months = [
    '2025-10', '2025-11', '2025-12',
    '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06',
    '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12',
  ];
  const now = new Date().toISOString();
  const insNw = db.prepare(`
    INSERT OR REPLACE INTO net_worth_snapshots (date, net_worth, cash_total, investments_total, manual_assets_total, credit_total, loans_total, source, created_at)
    VALUES (?, ?, ?, ?, 0, ?, 0, 'demo', ?)
  `);
  const insTx = db.prepare(`
    INSERT INTO transactions (
      id, date, raw_merchant, merchant, amount, currency, account_id, account_name, account_mask,
      tx_type, category_id, pending, reviewed, is_recurring, excluded, notes, tags, source, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, 'USD', ?, ?, ?, ?, ?, 0, 1, 0, 0, '', '[]', 'demo', ?, ?)
  `);

  const sampleMerchants = [
    { merchant: 'Whole Foods', category_id: 'groceries', amount: 112.4 },
    { merchant: 'Trader Joe\'s', category_id: 'groceries', amount: 74.2 },
    { merchant: 'Corner Cafe', category_id: 'dining', amount: 18.5 },
    { merchant: 'Neighborhood Bistro', category_id: 'dining', amount: 68.0 },
    { merchant: 'Target', category_id: 'shopping', amount: 54.9 },
    { merchant: 'Amazon', category_id: 'shopping', amount: 42.3 },
    { merchant: 'Metro Transit', category_id: 'transportation', amount: 24.0 },
    { merchant: 'City Electric', category_id: 'bills_utilities', amount: 115.0 },
    { merchant: 'CVS Pharmacy', category_id: 'health_wellness', amount: 28.75 },
    { merchant: 'Disney+', category_id: 'subscriptions', amount: 15.99 },
  ];

  let txSeq = 0;
  withTransaction(db, () => {
    months.forEach((ym, mIdx) => {
      const cashTot = 14000 + mIdx * 320;
      const invTot = 185000 + mIdx * 2500;
      const ccTot = 1600 + (mIdx % 3) * 150;
      insNw.run(`${ym}-28`, cashTot + invTot - ccTot, cashTot, invTot, ccTot, now);

      // Payroll inflow + rent + 30 varied charges per month (>450 rows total, >360 in 2026)
      insTx.run(`demo_tx_${++txSeq}`, `${ym}-01`, 'ACME CORP PAYROLL', 'Acme Corp Payroll', -7500, checking.id, checking.name, checking.mask, 'income', 'other', now, now);
      insTx.run(`demo_tx_${++txSeq}`, `${ym}-01`, 'OAK STREET APARTMENTS', 'Oak Street Rent', 2400, checking.id, checking.name, checking.mask, 'regular', 'housing', now, now);
      const count = ym === '2026-12' ? 6 : 30;
      for (let i = 0; i < count; i++) {
        const m = sampleMerchants[i % sampleMerchants.length];
        const day = String(Math.min(28, (i % 26) + 1)).padStart(2, '0');
        insTx.run(
          `demo_tx_${++txSeq}`,
          `${ym}-${day}`,
          m.merchant.toUpperCase(),
          m.merchant,
          round2(m.amount + (i % 5) * 2.15),
          card.id,
          card.name,
          card.mask,
          'regular',
          m.category_id,
          now,
          now
        );
      }
    });
  });

  return { txCount: txSeq, acctCount: 4, holdCount: 3 };
}

test('1. Safe idempotent schema migration & lean payload cap (<550 KB) on synthetic demo DB (and live DB copy when present)', () => {
  const assertDashboardMigrationAndPayloads = (db, { minTxs, minAccts, minHoldings }) => {
    const beforeTxs = db.prepare('SELECT COUNT(*) AS c FROM transactions').get().c;
    const beforeAccts = db.prepare('SELECT COUNT(*) AS c FROM accounts').get().c;
    const beforeHolds = db.prepare('SELECT COUNT(*) AS c FROM holdings').get().c;

    // Run initSchema a second time to verify strict idempotency
    initSchema(db);

    const txCount = db.prepare('SELECT COUNT(*) AS c FROM transactions').get().c;
    const acctCount = db.prepare('SELECT COUNT(*) AS c FROM accounts').get().c;
    const holdCount = db.prepare('SELECT COUNT(*) AS c FROM holdings').get().c;
    assert.equal(txCount, beforeTxs, 'Idempotent initSchema must preserve transaction count');
    assert.equal(acctCount, beforeAccts, 'Idempotent initSchema must preserve account count');
    assert.equal(holdCount, beforeHolds, 'Idempotent initSchema must preserve holding count');
    assert.ok(txCount >= minTxs, `Expected >=${minTxs} txs, got ${txCount}`);
    assert.ok(acctCount >= minAccts, `Expected >=${minAccts} accounts, got ${acctCount}`);
    assert.ok(holdCount >= minHoldings, `Expected >=${minHoldings} holdings, got ${holdCount}`);

    const state = getDashboardState(db, { month: '2026-11', asOf: '2026-12-01' });
    const bytes = Buffer.byteLength(JSON.stringify(state), 'utf8');
    assert.ok(bytes < 550_000, `MCP App 2026-11 payload too large: ${bytes} bytes`);
    assert.ok(state.monthly_overview.length >= 12, `Expected >=12 months, got ${state.monthly_overview.length}`);
    assert.ok(state.net_worth_history.length >= 12);
    assert.ok(state.investments.allocation.length >= 2);

    // Lean payload check on All Time and YTD custom ranges (must stay safely < 550 KB, well below 1 MiB cap)
    const stateAll = getDashboardState(db, { month: 'all', asOf: '2026-12-02' });
    const bytesAll = Buffer.byteLength(JSON.stringify(stateAll), 'utf8');
    assert.ok(bytesAll < 550_000, `MCP App All Time payload too large: ${bytesAll} bytes`);
    assert.equal(stateAll.transactions.length, 300);
    assert.equal(stateAll.summary.returned_transaction_count, 300);
    assert.equal(stateAll.summary.transactions_truncated, true);
    assert.equal(stateAll.summary.is_single_month, false);
    assert.ok(stateAll.category_budgets.every(c => c.is_period_aggregate && !c.over_budget));

    const stateYtd = getDashboardState(db, { month: 'custom', startDate: '2026-01-01', endDate: '2026-12-31', asOf: '2026-12-02' });
    const bytesYtd = Buffer.byteLength(JSON.stringify(stateYtd), 'utf8');
    assert.ok(bytesYtd < 550_000, `MCP App YTD custom payload too large: ${bytesYtd} bytes`);
    assert.equal(stateYtd.transactions.length, 300);
    assert.equal(stateYtd.summary.period_months, 12);
  };

  // Always verify on a fresh synthetic multi-month demo DB (works on fresh open-source clones with no local DB!)
  const synthEnv = makeTempDb('synthetic_demo');
  try {
    seedSyntheticDemoDb(synthEnv.db);
    assertDashboardMigrationAndPayloads(synthEnv.db, { minTxs: 400, minAccts: 4, minHoldings: 3 });
  } finally {
    synthEnv.cleanup();
  }

  // If a local data/copilot.db exists, also verify idempotent migration & payload caps on an isolated temp copy
  const livePath = path.join(PROJECT_ROOT, 'data', 'copilot.db');
  if (fs.existsSync(livePath)) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'copilot_live_copy_'));
    const copyPath = path.join(dir, 'copilot.db');
    for (const suffix of ['', '-wal', '-shm']) {
      if (fs.existsSync(livePath + suffix)) fs.copyFileSync(livePath + suffix, copyPath + suffix);
    }
    const db = getDb(copyPath);
    try {
      assertDashboardMigrationAndPayloads(db, { minTxs: 350, minAccts: 4, minHoldings: 3 });
    } finally {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('2. Dynamic today date, rolling 30d window, and custom arbitrary date range (incl. empty range)', () => {
  const env = makeTempDb('dates');
  try {
    const { db } = env;
    createTransaction(db, { date: '2026-09-15', merchant: 'Old Coffee', amount: 10, category_id: 'dining' });
    createTransaction(db, { date: '2026-11-10', merchant: 'Mid Lunch', amount: 25, category_id: 'dining' });
    createTransaction(db, { date: '2026-12-02', merchant: 'Fresh Dinner', amount: 60, category_id: 'dining' });

    const rolling = getDashboardState(db, { month: '30d', asOf: '2026-12-05' });
    assert.equal(rolling.as_of, '2026-12-05');
    assert.equal(rolling.rolling_30d_start, subtractDays('2026-12-05', 29));
    assert.equal(rolling.summary.total_spent, 85); // Nov 10 + Dec 2, excludes Sep 15

    const custom = getDashboardState(db, { month: 'custom', startDate: '2026-09-01', endDate: '2026-11-15', asOf: '2026-12-05' });
    assert.equal(custom.selected_month, 'custom');
    assert.equal(custom.summary.total_spent, 35); // Sep 15 + Nov 10
    assert.equal(custom.transactions.length, 2);

    const empty = getDashboardState(db, { month: 'custom', startDate: '2025-01-01', endDate: '2025-01-31', asOf: '2026-12-05' });
    assert.equal(empty.summary.total_spent, 0);
    assert.equal(empty.transactions.length, 0);
    assert.ok(Number.isFinite(empty.summary.savings_rate_pct));
  } finally {
    env.cleanup();
  }
});

test('3. Cash Flow multi-month savings rate & single-category 6-12m trend averages', () => {
  const env = makeTempDb('cashflow');
  try {
    const { db } = env;
    // Jan: income $5000, dining $500 -> net $4500, savings rate 90%
    createTransaction(db, { date: '2026-01-05', merchant: 'Payroll', amount: 5000, tx_type: 'income' });
    createTransaction(db, { date: '2026-01-12', merchant: 'Sushi', amount: 500, category_id: 'dining' });
    // Feb: income $0, dining $300 -> savings rate -100% (no NaN/Infinity)
    createTransaction(db, { date: '2026-02-14', merchant: 'Bistro', amount: 300, category_id: 'dining' });
    // Mar: income $4000, dining $1000 -> net $3000, savings rate 75%
    createTransaction(db, { date: '2026-03-01', merchant: 'Payroll', amount: 4000, tx_type: 'income' });
    createTransaction(db, { date: '2026-03-20', merchant: 'Steakhouse', amount: 1000, category_id: 'dining' });

    const st = getDashboardState(db, { month: '2026-03', asOf: '2026-03-25' });
    const jan = st.monthly_overview.find(m => m.month === '2026-01');
    const feb = st.monthly_overview.find(m => m.month === '2026-02');
    const mar = st.monthly_overview.find(m => m.month === '2026-03');
    assert.equal(jan.savings_rate_pct, 90);
    assert.equal(feb.savings_rate_pct, -100);
    assert.equal(mar.savings_rate_pct, 75);

    const dining = st.category_budgets.find(c => c.id === 'dining');
    assert.equal(dining.history_12m.length, 12);
    assert.equal(dining.avg_6m, 600); // (500 + 300 + 1000) / 3 active months
  } finally {
    env.cleanup();
  }
});

test('4. Categories CRUD, hide, exclude_from_budget, and true cumulative monthly rollover', () => {
  const env = makeTempDb('cats');
  try {
    const { db } = env;
    // Create custom category with $500/mo budget & rollover enabled
    const created = createCategory(db, {
      name: 'Coffee & Matcha',
      emoji: '☕',
      color: '#F59E0B',
      parent_group: 'Treats',
      monthly_budget: 500,
      rollover_enabled: true,
    });
    const catId = created.id;

    // Month 1 (2026-01): spent $200 -> surplus +$300
    createTransaction(db, { date: '2026-01-10', merchant: 'Blue Bottle', amount: 200, category_id: catId });
    // Month 2 (2026-02): spent $600 -> delta -$100 -> cumulative carry = +$200
    createTransaction(db, { date: '2026-02-10', merchant: 'Matcha Bar', amount: 600, category_id: catId });
    // Month 3 (2026-03): spent $150 -> effective budget should be $500 + $200 = $700, left = $550
    createTransaction(db, { date: '2026-03-10', merchant: 'Espresso', amount: 150, category_id: catId });

    const st3 = getDashboardState(db, { month: '2026-03', asOf: '2026-03-15' });
    const c3 = st3.category_budgets.find(c => c.id === catId);
    assert.equal(c3.computed_rollover, 200);
    assert.equal(c3.effective_budget, 700);
    assert.equal(c3.left, 550);
    assert.equal(c3.parent_group, 'Treats');

    // Reset rollover start to 2026-03 -> rollover becomes 0
    updateCategory(db, { id: catId, rollover_start_month: '2026-03', rollover_balance: 0 });
    const stReset = getDashboardState(db, { month: '2026-03', asOf: '2026-03-15' });
    assert.equal(stReset.category_budgets.find(c => c.id === catId).computed_rollover, 0);

    // Exclude from budget -> total_spent & total_budget omit it, excluded_category_spent tracks $150
    const beforeTotalBudget = stReset.summary.total_budget;
    updateCategory(db, { id: catId, exclude_from_budget: true });
    const stExcl = getDashboardState(db, { month: '2026-03', asOf: '2026-03-15' });
    assert.equal(stExcl.summary.total_budget, beforeTotalBudget - 500);
    assert.equal(stExcl.summary.total_spent, 0);
    assert.equal(stExcl.summary.excluded_category_spent, 150);

    // Deep negative rollover deficit: status MUST still be 'over', not 'warning'
    const deficitCat = createCategory(db, { name: 'Impulse', monthly_budget: 100, rollover_enabled: true });
    createTransaction(db, { date: '2026-01-15', merchant: 'Splurge', amount: 400, category_id: deficitCat.id });
    createTransaction(db, { date: '2026-02-15', merchant: 'Another', amount: 50, category_id: deficitCat.id });
    const stDeficit = getDashboardState(db, { month: '2026-02', asOf: '2026-02-20' });
    const cDef = stDeficit.category_budgets.find(c => c.id === deficitCat.id);
    assert.equal(cDef.computed_rollover, -300);
    assert.equal(cDef.effective_budget, -200);
    assert.equal(cDef.status, 'over');

    // Deleting category reassigns transactions safely to 'other'
    const delRes = deleteCategory(db, { id: catId });
    assert.equal(delRes.reassigned_txs, 3);
    assert.throws(() => deleteCategory(db, { id: 'other' }), /Cannot delete/);
  } finally {
    env.cleanup();
  }
});

test('5. Order receipt parsing (Amazon/Venmo text + JSON), fuzzy match, idempotent notes & exact-penny auto-split', () => {
  const env = makeTempDb('receipts');
  try {
    const { db } = env;
    const txRes = createTransaction(db, {
      date: '2026-11-19',
      merchant: 'Amazon',
      amount: 51.94,
      category_id: 'shopping',
    });

    const rawEmail = `
      Amazon.com Order Confirmation
      Order #112-4829103-9921011
      Placed on Nov 18, 2026
      Pampers Diapers Size 4 - $32.99
      USB-C Charger Cable - $14.99
      Estimated Tax: $3.96
      Order Total: $51.94
    `;

    const parsed = parseReceiptText(rawEmail);
    assert.equal(parsed.vendor, 'Amazon');
    assert.equal(parsed.order_id, '112-4829103-9921011');
    assert.equal(parsed.order_date, '2026-11-18');
    assert.equal(parsed.total_amount, 51.94);
    assert.equal(parsed.items.length, 2);
    assert.equal(parsed.items[0].suggested_category, 'kids_education');

    const imp = importOrderReceipts(db, { content: rawEmail, auto_match: true });
    assert.equal(imp.inserted, 1);
    assert.equal(imp.matched, 1);

    // Re-importing same order dedupes cleanly and running matchOrderReceipts again is idempotent
    const impDup = importOrderReceipts(db, { content: rawEmail, auto_match: true });
    assert.equal(impDup.inserted, 0);
    assert.equal(impDup.deduped, 1);
    assert.equal(matchOrderReceipts(db).matched, 0);

    const txAfter = db.prepare('SELECT notes, receipt_id FROM transactions WHERE id = ?').get(txRes.id);
    assert.ok(txAfter.notes.includes('Pampers Diapers Size 4'));
    assert.ok(txAfter.receipt_id);

    // One-click auto-split distributes tax proportionally so sum === exact $51.94
    const splitRes = splitTransactionFromReceipt(db, { tx_id: txRes.id });
    assert.equal(splitRes.split_ids.length, 2);
    const childSum = splitRes.splits.reduce((s, p) => s + p.amount, 0);
    assert.ok(Math.abs(childSum - 51.94) < 0.001, `Split sum ${childSum} != 51.94`);
    assert.equal(splitRes.splits[0].category_id, 'kids_education');
    assert.equal(splitRes.splits[1].category_id, 'shopping');

    // Venmo payment receipt parsing
    const venmoParsed = parseReceiptText('Venmo Payment ID: 398123456\nDate: 2026-11-20\nYou paid Jordan Lee $48.50\nNote: Sushi dinner split');
    assert.equal(venmoParsed.vendor, 'Venmo');
    assert.equal(venmoParsed.order_id, '398123456');
    assert.equal(venmoParsed.total_amount, 48.5);
    assert.equal(venmoParsed.items[0].suggested_category, 'dining');
  } finally {
    env.cleanup();
  }
});

test('6. Proactive anomalies, Weekly/Monthly digest (XSS-safe HTML), and background scheduler', async () => {
  const env = makeTempDb('insights');
  try {
    const { db } = env;
    // Seed normal dining charges so median is $40, then add a $650 spike + duplicate charge
    for (let d = 1; d <= 5; d++) {
      createTransaction(db, { date: `2026-11-0${d}`, merchant: 'Cafe', amount: 40, category_id: 'dining' });
    }
    createTransaction(db, { date: '2026-11-12', merchant: 'Fancy <script>Bistro</script>', amount: 650, category_id: 'dining' });
    createTransaction(db, { date: '2026-11-15', merchant: 'Duplicate Shop', amount: 42.5, category_id: 'shopping' });
    createTransaction(db, { date: '2026-11-15', merchant: 'Duplicate Shop', amount: 42.5, category_id: 'shopping' });

    const st = getDashboardState(db, { month: '2026-11', asOf: '2026-11-20' });
    assert.ok(st.anomalies.some(a => a.type === 'budget_over' && a.category_id === 'dining'));
    assert.ok(st.anomalies.some(a => a.type === 'large_charge'));
    assert.ok(st.anomalies.some(a => a.type === 'duplicate'));

    // Dismiss & restore
    const targetKey = st.anomalies[0].key;
    dismissAlert(db, { alert_key: targetKey, dismissed: true });
    const stDismissed = getDashboardState(db, { month: '2026-11', asOf: '2026-11-20' });
    assert.equal(stDismissed.anomalies.find(a => a.key === targetKey).dismissed, true);
    restoreAlerts(db);
    const stRestored = getDashboardState(db, { month: '2026-11', asOf: '2026-11-20' });
    assert.equal(stRestored.anomalies.find(a => a.key === targetKey).dismissed, false);

    // Digest Markdown + XSS-escaped HTML
    const weekly = generateDigest(db, { type: 'weekly', month: '2026-11', asOf: '2026-11-20', saveToDisk: false });
    assert.ok(weekly.markdown.includes('Weekly Digest'));
    assert.ok(!weekly.html.includes('<script>Bistro</script>'));

    const monthly = generateDigest(db, { type: 'monthly', month: '2026-11', asOf: '2026-11-20', saveToDisk: false });
    assert.ok(monthly.markdown.includes('Monthly Digest'));
    assert.ok(monthly.html.includes('&lt;script&gt;Bistro&lt;/script&gt;'));

    // Scheduler config + plist + temp inbox auto-run (skipLaunchctl so host LaunchAgents untouched!)
    const cfg = updateAutoSyncConfig(db, { frequency: 'every_6h', digest_frequency: 'weekly', digest_email: 'test@example.com' });
    assert.equal(cfg.frequency, 'every_6h');
    const plistStr = buildLaunchAgentPlist(cfg);
    assert.ok(plistStr.includes('<integer>21600</integer>'));

    const tempPlist = path.join(env.dir, 'test.plist');
    const inst = await installLaunchAgent(db, { plistPath: tempPlist, skipLaunchctl: true });
    assert.equal(inst.installed, true);
    assert.ok(fs.existsSync(tempPlist));
    const uninst = await uninstallLaunchAgent(db, { plistPath: tempPlist, skipLaunchctl: true });
    assert.equal(uninst.installed, false);
    assert.ok(!fs.existsSync(tempPlist));

    const inbox = path.join(env.dir, 'inbox');
    fs.mkdirSync(inbox);
    fs.writeFileSync(path.join(inbox, 'drop.json'), JSON.stringify({
      as_of: '2026-11-20',
      accounts: [],
      transactions: [{ date: '2026-11-19', merchant: 'Dropbox', amount: 11.99, account: 'Chase', category: 'subscriptions' }],
    }));
    const runRes = runScheduledSync(db, { importsInboxDir: inbox, saveDigest: false, asOf: '2026-11-20' });
    assert.equal(runRes.files_ingested, 1);
    assert.equal(runRes.txs_inserted, 1);
    // Inbox drop file is archived to processed/ so next scheduled run doesn't re-ingest stale data
    assert.ok(!fs.existsSync(path.join(inbox, 'drop.json')));
    assert.ok(fs.existsSync(path.join(inbox, 'processed')));
  } finally {
    env.cleanup();
  }
});

test('7. Recurrings manual CRUD, Paid/Upcoming/Overdue/Skipped status, and preservation across auto-detect', async () => {
  const env = makeTempDb('recurrings');
  try {
    const { db } = env;
    const paidBill = createRecurring(db, { merchant: 'Netflix', expected_amount: 22.99, frequency: 'monthly', due_day: 5, category_id: 'subscriptions' });
    const overdueBill = createRecurring(db, { merchant: 'Gym Club', expected_amount: 85, frequency: 'monthly', due_day: 3, category_id: 'health_wellness' });
    const upcomingBill = createRecurring(db, { merchant: 'Cloud Backup', expected_amount: 9.99, frequency: 'monthly', due_day: 25, category_id: 'subscriptions' });
    const skippedBill = createRecurring(db, { merchant: 'Box Sub', expected_amount: 40, frequency: 'monthly', due_day: 10, category_id: 'shopping' });

    createTransaction(db, { date: '2026-11-05', merchant: 'Netflix', amount: 22.99, category_id: 'subscriptions' });
    skipRecurringMonth(db, { id: skippedBill.id, month: '2026-11', skipped: true });
    updateRecurring(db, { id: upcomingBill.id, expected_amount: 12.99, due_day: 27 });

    // Run detectAndUpsertRecurrings — MUST NOT wipe manual recurrings or skipped_months!
    detectAndUpsertRecurrings(db);

    const st = getDashboardState(db, { month: '2026-11', asOf: '2026-11-15' });
    const byId = Object.fromEntries(st.recurrings.map(r => [r.id, r]));
    assert.equal(byId[paidBill.id].month_status, 'paid');
    assert.equal(byId[paidBill.id].matched_tx.amount, 22.99);
    assert.equal(byId[overdueBill.id].month_status, 'overdue');
    assert.equal(byId[upcomingBill.id].month_status, 'upcoming');
    assert.equal(byId[upcomingBill.id].expected_amount, 12.99);
    assert.equal(byId[upcomingBill.id].due_day, 27);
    assert.equal(byId[skippedBill.id].month_status, 'skipped');

    // Skipping via app_skip_recurring_month with target_month while viewing '30d' preserves '30d' period
    const disp = await dispatchAppTool(db, 'app_skip_recurring_month', { id: upcomingBill.id, target_month: '2026-11', skipped: true, month: '30d', as_of: '2026-11-15' });
    assert.equal(disp.state.selected_month, '30d');
    assert.equal(disp.state.recurrings.find(r => r.id === upcomingBill.id).month_status, 'skipped');

    deleteRecurring(db, { id: skippedBill.id });
    assert.equal(getDashboardState(db, { month: '2026-11', asOf: '2026-11-15' }).recurrings.length, 3);
  } finally {
    env.cleanup();
  }
});

test('8. Investments panorama: multi-brokerage holdings, cross-brokerage allocation & S&P 500 comparison', () => {
  const env = makeTempDb('investments');
  try {
    const { db } = env;
    const rhAcct = createAccount(db, { name: 'Robinhood Individual', institution: 'Robinhood', account_group: 'investments', balance: 100000 });
    const fidAcct = createAccount(db, { name: 'Fidelity 401k', institution: 'Fidelity', account_group: 'investments', balance: 200000, asset_category: 'retirement_etf' });

    const h1 = upsertHolding(db, {
      symbol: 'VOO', name: 'Vanguard S&P 500', brokerage: 'Robinhood', account_id: rhAcct.id,
      asset_class: 'etf', region: 'us', quantity: 100, avg_cost: 400, last_price: 500,
    });
    const h2 = upsertHolding(db, {
      symbol: 'VXUS', name: 'Intl ETF', brokerage: 'Fidelity', account_id: fidAcct.id,
      asset_class: 'etf', region: 'international', quantity: 500, avg_cost: 55, last_price: 60,
    });

    const st = getDashboardState(db, { month: '2026-11', asOf: '2026-11-20' });
    assert.equal(st.investments.total_value, 300000);
    assert.equal(st.investments.holdings_market_value, 80000); // 50k + 30k
    assert.equal(st.investments.holdings_unrealized_pnl, 12500); // 10k + 2.5k
    // Allocation sums cleanly to $300k (no double-counting!)
    const allocSum = st.investments.allocation.reduce((s, a) => s + a.value, 0);
    assert.ok(Math.abs(allocSum - 300000) < 0.1, `Allocation sum ${allocSum} != 300000`);
    assert.ok(st.investments.allocation.some(a => a.key === 'intl_equity' && a.value === 30000));
    // Without snapshots or real market returns, performance_series honestly reports insufficient_history (never fabricates fake S&P 500!)
    assert.equal(st.investments.data_source, 'insufficient_history');
    assert.equal(st.investments.performance_series.length, 0);

    // When real SPY & holdings monthly returns are configured, holdings_backtest computes compounded returns
    db.prepare('INSERT OR REPLACE INTO meta_kv (key, value) VALUES (?, ?)').run('sp500_benchmark', JSON.stringify({ '2026-09': 1.0, '2026-10': 2.0, '2026-11': -1.0 }));
    db.prepare('INSERT OR REPLACE INTO meta_kv (key, value) VALUES (?, ?)').run('holdings_monthly_returns', JSON.stringify({
      as_of: '2026-11-20',
      monthly_returns: { '2026-09': 2.0, '2026-10': 3.0, '2026-11': 1.0 },
      covered_value: 80000,
    }));
    const stWithMkt = getDashboardState(db, { month: '2026-11', asOf: '2026-11-20' });
    assert.equal(stWithMkt.investments.data_source, 'holdings_backtest');
    assert.equal(stWithMkt.investments.benchmark_source, 'real_spy');
    assert.equal(stWithMkt.investments.performance_series.length, 3);
    assert.ok(stWithMkt.investments.alpha_pct > 0);

    deleteHolding(db, { id: h1.id });
    deleteHolding(db, { id: h2.id });
    assert.equal(getDashboardState(db, { month: '2026-11', asOf: '2026-11-20' }).holdings.length, 0);
  } finally {
    env.cleanup();
  }
});

test('9. Savings Goals (linked account & manual) + Manual Assets/Liabilities + Account & Net Worth History', () => {
  const env = makeTempDb('goals_assets');
  try {
    const { db } = env;
    const hysa = createAccount(db, { name: 'Wealthfront HYSA', institution: 'Wealthfront', account_group: 'cash', balance: 30000 });
    const home = createAccount(db, { name: 'Primary Residence', institution: 'Zillow', account_group: 'real_estate', balance: 800000 });
    const car = createAccount(db, { name: 'Model Y', institution: 'KBB', account_group: 'vehicles', balance: 35000 });
    const mortgage = createAccount(db, { name: 'Chase Mortgage', institution: 'Chase', account_group: 'loans', balance: 500000 });

    const linkedGoal = createGoal(db, {
      name: 'Emergency Fund',
      target_amount: 50000,
      target_date: '2027-09-01',
      account_id: hysa.id,
      use_account_balance: true,
      monthly_contribution: 2500,
    });
    const manualGoal = createGoal(db, {
      name: 'Japan Ski Trip',
      target_amount: 6000,
      current_amount: 2000,
      target_date: '2027-03-01',
      monthly_contribution: 500,
    });

    const st = getDashboardState(db, { month: '2026-11', asOf: '2026-11-01' });
    // Net Worth = 30k cash + 835k manual assets - 500k mortgage = $365,000
    assert.equal(st.summary.net_worth, 365000);
    assert.equal(st.summary.manual_assets_total, 835000);
    assert.equal(st.summary.loans_total, 500000);

    const gLinked = st.goals.find(g => g.id === linkedGoal.id);
    assert.equal(gLinked.current_amount, 30000);
    assert.equal(gLinked.remaining, 20000);
    assert.equal(gLinked.pct, 60);
    assert.ok(gLinked.required_monthly > 0);
    assert.equal(gLinked.on_track, true);

    contributeGoal(db, { id: manualGoal.id, amount: 4000 });
    const st2 = getDashboardState(db, { month: '2026-11', asOf: '2026-11-01' });
    assert.equal(st2.goals.find(g => g.id === manualGoal.id).is_completed, true);

    // Update home valuation and inspect single-account balance history
    updateAccount(db, { id: home.id, balance: 825000, as_of: '2026-12-01' });
    const hist = getAccountBalanceHistory(db, home.id, '2026-12-01');
    assert.ok(hist.length >= 1);
    assert.equal(hist[hist.length - 1].balance, 825000);

    deleteAccount(db, { id: car.id });
    deleteAccount(db, { id: mortgage.id });
    deleteGoal(db, { id: manualGoal.id });
    const st3 = getDashboardState(db, { month: '2026-12', asOf: '2026-12-01' });
    assert.equal(st3.summary.net_worth, 855000); // 30k + 825k
  } finally {
    env.cleanup();
  }
});

test('10. Multi-condition rules, Tags report, Manual tx, AA Reimbursement pairing & CSV/Notion exports', () => {
  const env = makeTempDb('rules_reimb');
  try {
    const { db } = env;
    const cardA = createAccount(db, { name: 'Sapphire Reserve', institution: 'Chase', account_group: 'credit', balance: 500 });
    const cardB = createAccount(db, { name: 'Amex Gold', institution: 'Amex', account_group: 'credit', balance: 200 });

    const txSmall = createTransaction(db, { date: '2026-11-10', merchant: 'Venmo Split', amount: 30, account_id: cardA.id, category_id: 'other', reviewed: false });
    const txBig = createTransaction(db, { date: '2026-11-11', merchant: 'Venmo Split', amount: 200, account_id: cardA.id, category_id: 'other', tags: ['ski-trip'], reviewed: false });
    const txOtherCard = createTransaction(db, { date: '2026-11-12', merchant: 'Venmo Split', amount: 200, account_id: cardB.id, category_id: 'other', reviewed: false });
    const txReimb = createTransaction(db, { date: '2026-11-13', merchant: 'Venmo from Alex', amount: 80, tx_type: 'income', account_id: cardA.id, reviewed: false });

    // Multi-condition rule: merchant contains 'venmo', amount between $100 and $300, account = cardA, direction = outflow -> Dining + tag #aa-group
    const r = addRule(db, {
      match_pattern: 'venmo',
      min_amount: 100,
      max_amount: 300,
      account_id: cardA.id,
      direction: 'outflow',
      rename_to: 'Group Dinner (Venmo)',
      category_id: 'dining',
      add_tags: ['aa-group'],
      apply_existing: true,
    });
    assert.equal(r.applied_count, 1);
    assert.equal(db.prepare('SELECT category_id FROM transactions WHERE id = ?').get(txBig.id).category_id, 'dining');
    assert.equal(db.prepare('SELECT category_id FROM transactions WHERE id = ?').get(txSmall.id).category_id, 'other');
    assert.equal(db.prepare('SELECT category_id FROM transactions WHERE id = ?').get(txOtherCard.id).category_id, 'other');

    // AA Reimbursement pairing: link $80 Venmo inflow to $200 txBig
    assert.throws(() => linkReimbursement(db, { reimbursement_tx_id: txBig.id, expense_tx_id: txBig.id }), /itself/);
    linkReimbursement(db, { reimbursement_tx_id: txReimb.id, expense_tx_id: txBig.id });

    const stPaired = getDashboardState(db, { month: '2026-11', asOf: '2026-11-20' });
    const diningCat = stPaired.category_budgets.find(c => c.id === 'dining');
    assert.equal(diningCat.spent, 120); // $200 - $80 reimbursed!
    assert.equal(stPaired.summary.total_income, 0); // $80 offset from income
    assert.equal(stPaired.summary.total_spent, 350); // 30 + 120 + 200
    assert.equal(stPaired.summary.net_cash_flow, -350); // Exact: 80 - 430 = -350

    const skiTag = stPaired.tag_reports.find(t => t.tag === 'ski-trip');
    assert.equal(skiTag.gross_spent, 200);
    assert.equal(skiTag.reimbursed, 80);
    assert.equal(skiTag.net_spent, 120);

    // Unlink reimbursement restores original amounts
    unlinkReimbursement(db, { reimbursement_tx_id: txReimb.id });
    const stUnpaired = getDashboardState(db, { month: '2026-11', asOf: '2026-11-20' });
    assert.equal(stUnpaired.category_budgets.find(c => c.id === 'dining').spent, 200);
    assert.equal(stUnpaired.summary.total_income, 80);

    // CSV RFC-4180 escaping & reports
    assert.equal(csvEscape('Hello, "World"'), '"Hello, ""World"""');
    const csvTx = exportCsvReport(db, { kind: 'transactions', month: '2026-11', saveToDisk: false });
    assert.ok(csvTx.csv.startsWith('Date,Merchant,'));
    assert.equal(csvTx.row_count, 4);
    const csvCf = exportCsvReport(db, { kind: 'cashflow', saveToDisk: false });
    assert.ok(csvCf.csv.includes('Savings Rate %'));
    const csvTags = exportCsvReport(db, { kind: 'tags', saveToDisk: false });
    assert.ok(csvTags.csv.includes('ski-trip'));

    // Notion Markdown includes all new sections
    const md = buildNotionHubMarkdown(db, '2026-11');
    assert.ok(md.includes('Multi-Month Cash Flow & Savings Rate'));
    assert.ok(md.includes('Spending & Rollover Budgets'));
    assert.ok(md.includes('Tags Summary'));
  } finally {
    env.cleanup();
  }
});

test('11. HTTP dev_server endpoints & MCP stdio server protocol end-to-end smoke test', async () => {
  const env = makeTempDb('e2e_http_mcp');
  const server = createDevServer(env.dbPath);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const token = server.devToken;
  const authHeaders = { 'Content-Type': 'application/json', 'X-AGY-Token': token };

  try {
    // Unauthenticated GET /api/state is rejected (401 CSRF/exfil protection)
    const rUnauth = await fetch(`${baseUrl}/api/state?month=2026-11`);
    assert.equal(rUnauth.status, 401);

    // Authenticated GET /api/state
    const r1 = await fetch(`${baseUrl}/api/state?month=2026-11`, { headers: { 'X-AGY-Token': token } });
    assert.equal(r1.status, 200);
    const st1 = await r1.json();
    assert.ok(st1.summary);

    // OS-side-effect tools are blocked on dev_server by default (403)
    const rOsBlocked = await fetch(`${baseUrl}/api/tool/app_install_scheduler`, {
      method: 'POST',
      headers: authHeaders,
      body: '{}',
    });
    assert.equal(rOsBlocked.status, 403);

    // POST /api/tool/app_create_transaction
    const r2 = await fetch(`${baseUrl}/api/tool/app_create_transaction`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ date: '2026-11-18', merchant: 'HTTP Test Cafe', amount: 18.5, category_id: 'dining', month: '2026-11' }),
    });
    assert.equal(r2.status, 200);
    const st2 = await r2.json();
    assert.equal(st2.summary.total_spent, 18.5);

    // Unknown tool returns 404
    const r404 = await fetch(`${baseUrl}/api/tool/app_nonexistent_tool`, {
      method: 'POST',
      headers: authHeaders,
      body: '{}',
    });
    assert.equal(r404.status, 404);

    // Spawn real MCP stdio server against temp DB and verify JSON-RPC initialize + tools/list + tools/call
    const mcpProc = spawn(process.execPath, [path.join(PROJECT_ROOT, 'server', 'mcp.mjs')], {
      env: { ...process.env, AGY_COPILOT_DB: env.dbPath },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const responses = [];
    let buf = '';
    mcpProc.stdout.on('data', chunk => {
      buf += chunk.toString('utf8');
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const line of lines) {
        if (line.trim()) {
          try { responses.push(JSON.parse(line)); } catch { /* ignore */ }
        }
      }
    });

    const sendRpc = (msg) => mcpProc.stdin.write(`${JSON.stringify(msg)}\n`);
    const waitForId = async (id, timeoutMs = 5000) => {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        const hit = responses.find(r => r.id === id);
        if (hit) return hit;
        await new Promise(r => setTimeout(r, 40));
      }
      throw new Error(`Timed out waiting for MCP response id=${id}`);
    };

    try {
      sendRpc({
        jsonrpc: '2.0', id: 1, method: 'initialize',
        params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } },
      });
      const initRes = await waitForId(1);
      assert.equal(initRes.result.serverInfo.name, 'agy-copilot');

      sendRpc({ jsonrpc: '2.0', method: 'notifications/initialized' });
      sendRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
      const listRes = await waitForId(2);
      const toolNames = new Set(listRes.result.tools.map(t => t.name));
      for (const expected of [
        'open_copilot_dashboard',
        'import_order_receipts',
        'generate_financial_digest',
        'manage_savings_goal',
        'manage_manual_account',
        'link_reimbursement',
        'app_create_transaction',
        'app_query_transactions',
        'app_export_csv',
      ]) {
        assert.ok(toolNames.has(expected), `Missing MCP tool: ${expected}`);
      }

      sendRpc({
        jsonrpc: '2.0', id: 3, method: 'tools/call',
        params: { name: 'open_copilot_dashboard', arguments: { month: '2026-11', tab: 'cashflow' } },
      });
      const callRes = await waitForId(3);
      assert.equal(callRes.result.structuredContent.initial_tab, 'cashflow');
      assert.equal(callRes.result.structuredContent.summary.total_spent, 18.5);

      sendRpc({
        jsonrpc: '2.0', id: 4, method: 'tools/call',
        params: {
          name: 'app_query_transactions',
          arguments: { month: '2026-11', search: 'HTTP Test', tx_type: 'regular', review_filter: 'all', limit: 25, offset: 0 },
        },
      });
      const qRes = await waitForId(4);
      assert.ok(!qRes.result.isError, JSON.stringify(qRes));
      assert.equal(qRes.result.structuredContent.total_count, 1);
      assert.equal(qRes.result.structuredContent.net_spending, 18.5);
      assert.equal(qRes.result.structuredContent.has_more, false);
      assert.equal(qRes.result.structuredContent.transactions[0].merchant, 'HTTP Test Cafe');
    } finally {
      mcpProc.kill();
    }
  } finally {
    await new Promise(resolve => server.close(resolve));
    env.cleanup();
  }
});

test('12. CSV export never truncates All Time past the 300-row UI cap and sanitizes tag filenames', () => {
  const verifyUntruncatedCsv = (db) => {
    const expectedVisible = db.prepare(`
      SELECT COUNT(*) AS c FROM transactions t
      WHERE t.excluded = 0
        AND NOT EXISTS (SELECT 1 FROM accounts ha WHERE ha.id = t.account_id AND ha.is_hidden = 1)
    `).get().c;
    assert.ok(expectedVisible > 300, `Fixture should exceed 300-row UI cap, got ${expectedVisible}`);

    const resAll = exportCsvReport(db, { kind: 'transactions', month: 'all', saveToDisk: false });
    assert.equal(resAll.row_count, expectedVisible, `Expected all ${expectedVisible} untruncated rows, got ${resAll.row_count}`);

    // Path traversal tag must be safely sanitized
    const resTraversal = exportCsvReport(db, { kind: 'transactions', month: '2026-11', tag: '../../evil/tag', saveToDisk: false });
    assert.ok(!resTraversal.filename.includes('..'));
    assert.ok(!resTraversal.filename.includes('/'));
  };

  // Always verify on synthetic demo DB (fresh-clone path with >300 transactions)
  const synthEnv = makeTempDb('csv_full_synth');
  try {
    seedSyntheticDemoDb(synthEnv.db);
    verifyUntruncatedCsv(synthEnv.db);
  } finally {
    synthEnv.cleanup();
  }

  // Also verify on isolated temp copy of local data/copilot.db when present
  const livePath = path.join(PROJECT_ROOT, 'data', 'copilot.db');
  if (fs.existsSync(livePath)) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'copilot_csv_full_'));
    const copyPath = path.join(dir, 'copilot.db');
    for (const suffix of ['', '-wal', '-shm']) {
      if (fs.existsSync(livePath + suffix)) fs.copyFileSync(livePath + suffix, copyPath + suffix);
    }
    const db = getDb(copyPath);
    try {
      verifyUntruncatedCsv(db);
    } finally {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('13. Receipt parser handles Subtotal vs Order Total, multi-line items, Whole Foods, and Gmail formats', () => {
  // Subtotal must NEVER steal the match from Order Total
  const subtotalEmail = `
    Amazon.com Order Confirmation
    Order #114-1234567-8901234
    Placed on Nov 18, 2026
    Organic Matcha Powder
    Qty: 2
    $24.50
    Kids Winter Gloves
    $20.50
    Subtotal: $45.00
    Estimated Tax: $3.60
    Order Total: $48.60
  `;
  const p = parseReceiptText(subtotalEmail);
  assert.equal(p.vendor, 'Amazon');
  assert.equal(p.total_amount, 48.6);
  assert.equal(p.items.length, 2);
  assert.equal(p.items[0].name, 'Organic Matcha Powder');
  assert.equal(p.items[0].quantity, 2);
  assert.equal(p.items[0].price, 24.5);
  assert.equal(p.items[1].name, 'Kids Winter Gloves');
  assert.equal(p.items[1].price, 20.5);

  // Whole Foods should not be misclassified as Amazon
  const wf = parseReceiptText('Whole Foods Market Receipt\nDate: 2026-11-12\nOrganic Milk - $6.99\nTotal: $6.99');
  assert.equal(wf.vendor, 'Wholefoods');
  assert.equal(wf.total_amount, 6.99);

  // Gmail REST API base64url message normalization
  const rawBody = Buffer.from('Order #999-1112223-4445556\nDiapers Pack - $29.99\nOrder Total: $32.46').toString('base64url');
  const norm = normalizeGmailMessage({
    id: 'msg_123',
    payload: {
      headers: [
        { name: 'From', value: 'auto-confirm@amazon.com' },
        { name: 'Subject', value: 'Your Amazon.com order' },
        { name: 'Date', value: 'Nov 20, 2026' },
      ],
      parts: [{ mimeType: 'text/plain', body: { data: rawBody } }],
    },
  });
  assert.equal(norm.id, 'msg_123');
  assert.ok(norm.body.includes('Order Total: $32.46'));

  // Plain-text gmail readonly read output parsing
  const plainMsgs = parsePlainGmailReadOutput(
    'Message ID: m1\nFrom: venmo@venmo.com\nSubject: You paid Sam $25.00\nDate: 2026-11-21\n\nYou paid Sam $25.00\nNote: Ramen lunch\n'
  );
  assert.equal(plainMsgs.length, 1);
  assert.equal(plainMsgs[0].id, 'm1');
  assert.equal(plainMsgs[0].from, 'venmo@venmo.com');
});

test('14. Recurrings match >12 historical charges cleanly & annual/quarterly bills are not_due in off months', () => {
  const env = makeTempDb('rec_cadence');
  try {
    const { db } = env;
    const weekly = createRecurring(db, { merchant: 'School Lunch', expected_amount: 25, frequency: 'biweekly', due_day: 5, category_id: 'kids_education' });
    // Insert 18 charges spanning Jan..Sep (>12 matches!)
    for (let m = 1; m <= 9; m++) {
      const mm = String(m).padStart(2, '0');
      createTransaction(db, { date: `2026-${mm}-05`, merchant: 'School Lunch', amount: 25, category_id: 'kids_education' });
      createTransaction(db, { date: `2026-${mm}-19`, merchant: 'School Lunch', amount: 25, category_id: 'kids_education' });
    }
    // Viewing 2026-01 (oldest month, 17th/18th newest match) must STILL be 'paid', not 'overdue'!
    const stJan = getDashboardState(db, { month: '2026-01', asOf: '2026-11-20' });
    assert.equal(stJan.recurrings.find(r => r.id === weekly.id).month_status, 'paid');

    // Annual & quarterly recurrings
    const prime = createRecurring(db, {
      merchant: 'Amazon Prime Annual',
      expected_amount: 139,
      frequency: 'annual',
      due_day: 15,
      next_due_date: '2026-03-15',
      category_id: 'subscriptions',
    });
    const hoa = createRecurring(db, {
      merchant: 'HOA Quarterly',
      expected_amount: 450,
      frequency: 'quarterly',
      due_day: 1,
      next_due_date: '2026-01-01',
      category_id: 'housing',
    });

    const stMay = getDashboardState(db, { month: '2026-05', asOf: '2026-11-20' });
    assert.equal(stMay.recurrings.find(r => r.id === prime.id).month_status, 'not_due');
    assert.equal(stMay.recurrings.find(r => r.id === hoa.id).month_status, 'not_due');

    const stMar = getDashboardState(db, { month: '2026-03', asOf: '2026-11-20' });
    assert.equal(stMar.recurrings.find(r => r.id === prime.id).month_status, 'overdue'); // Due in March, unpaid
    const stApr = getDashboardState(db, { month: '2026-04', asOf: '2026-11-20' });
    assert.equal(stApr.recurrings.find(r => r.id === hoa.id).month_status, 'overdue'); // Q2 (Jan+3=Apr), unpaid
  } finally {
    env.cleanup();
  }
});

test('15. Multi-year S&P 500 benchmark has no Dec->Jan cliff and real snapshots drive investment curve', () => {
  const env = makeTempDb('inv_multiyear');
  try {
    const { db } = env;
    createAccount(db, { name: 'Vanguard Core', institution: 'Vanguard', account_group: 'investments', balance: 120000 });
    createTransaction(db, { date: '2025-11-10', merchant: 'Groceries', amount: 100, category_id: 'groceries' });
    createTransaction(db, { date: '2026-02-10', merchant: 'Groceries', amount: 100, category_id: 'groceries' });

    // Seed real monthly S&P 500 returns across Dec -> Jan year boundary and verify monotonic compounding (no Dec->Jan cliff)
    db.prepare('INSERT OR REPLACE INTO meta_kv (key, value) VALUES (?, ?)').run('sp500_benchmark', JSON.stringify({
      '2025-11': 2.0,
      '2025-12': 1.0,
      '2026-01': 1.8,
      '2026-02': 1.5,
    }));

    // Insert real monthly snapshots (100k -> 110k -> 120k = +20% exact return)
    const now = new Date().toISOString();
    const ins = db.prepare(`
      INSERT OR REPLACE INTO net_worth_snapshots (date, net_worth, cash_total, investments_total, manual_assets_total, credit_total, loans_total, source, created_at)
      VALUES (?, ?, 0, ?, 0, 0, 0, 'robinhood', ?)
    `);
    ins.run('2025-11-30', 100000, 100000, now);
    ins.run('2025-12-31', 110000, 110000, now);
    ins.run('2026-01-31', 115000, 115000, now);
    ins.run('2026-02-20', 120000, 120000, now);

    const stReal = getDashboardState(db, { month: '2026-02', asOf: '2026-02-20' });
    const decPt = stReal.investments.performance_series.find(p => p.month === '2025-12');
    const janPt = stReal.investments.performance_series.find(p => p.month === '2026-01');
    assert.ok(decPt && janPt);
    assert.ok(janPt.sp500_pct > decPt.sp500_pct, `Expected Jan S&P (${janPt.sp500_pct}) > Dec (${decPt.sp500_pct})`);
    assert.equal(stReal.investments.portfolio_return_pct, 20);
    assert.equal(stReal.investments.data_source, 'real_snapshots');
  } finally {
    env.cleanup();
  }
});

test('16. Scheduler handles midnight 00:00 and on-the-hour 08:00 accurately and records account snapshots', () => {
  const env = makeTempDb('sched_zero');
  try {
    const { db } = env;
    const plistMidnight = buildLaunchAgentPlist({ frequency: 'daily', time_of_day: '00:00' });
    assert.ok(plistMidnight.includes('<key>Hour</key><integer>0</integer>'));
    assert.ok(plistMidnight.includes('<key>Minute</key><integer>0</integer>'));

    const plistEight = buildLaunchAgentPlist({ frequency: 'daily', time_of_day: '08:00' });
    assert.ok(plistEight.includes('<key>Hour</key><integer>8</integer>'));
    assert.ok(plistEight.includes('<key>Minute</key><integer>0</integer>'));

    const acct = createAccount(db, { name: 'Checking', institution: 'Chase', account_group: 'cash', balance: 5000 });
    runScheduledSync(db, { importsInboxDir: null, saveDigest: false, asOf: '2026-12-05' });
    const histRow = db.prepare('SELECT balance FROM account_balance_history WHERE account_id = ? AND date = ?').get(acct.id, '2026-12-05');
    assert.equal(histRow?.balance, 5000);
  } finally {
    env.cleanup();
  }
});

test('17. Orphaned AA reimbursement cleanup, cross-month pair search, NaN/FK/Rule hardening & tag filtering', () => {
  const env = makeTempDb('edge_hardening');
  try {
    const { db } = env;
    // Cross-month AA pairing: expense on 2026-11-30, Venmo reimbursement on 2026-12-01
    const exp = createTransaction(db, { date: '2026-11-30', merchant: 'Group Hotpot', amount: 180, category_id: 'dining', tags: ['nov-party'] });
    const reimb = createTransaction(db, { date: '2026-12-01', merchant: 'Venmo from Jamie', amount: 90, tx_type: 'income' });

    const cands = searchReimbursementCandidates(db, { tx_id: exp.id, query: 'Jamie' });
    assert.equal(cands.candidates.length, 1);
    assert.equal(cands.candidates[0].id, reimb.id);

    linkReimbursement(db, { reimbursement_tx_id: reimb.id, expense_tx_id: exp.id });
    assert.equal(getDashboardState(db, { month: '2026-12', asOf: '2026-12-02' }).summary.total_income, 0);

    // Excluding the expense MUST detach the reimbursement so income is restored cleanly!
    updateTransaction(db, { id: exp.id, excluded: true });
    assert.equal(getDashboardState(db, { month: '2026-12', asOf: '2026-12-02' }).summary.total_income, 90);

    // NaN / invalid category fallback FK / empty updateRule / future rollover_start_month / hidden status
    const c = createCategory(db, { name: 'TempCat', monthly_budget: 'not-a-number', rollover_enabled: true });
    updateCategory(db, { id: c.id, rollover_start_month: '2027-01', rollover_balance: 500, is_hidden: true });
    const stFuture = getDashboardState(db, { month: '2026-11', asOf: '2026-11-20' });
    const cRow = stFuture.category_budgets.find(x => x.id === c.id);
    assert.equal(cRow.computed_rollover, 0);
    assert.equal(cRow.status, 'excluded');

    // Deleting category with non-existent fallback falls back safely to 'other' (no FK crash!)
    const del = deleteCategory(db, { id: c.id, fallback_category_id: 'does_not_exist' });
    assert.equal(del.fallback_category_id, 'other');

    // updateRule rejects clearing all conditions
    const rule = addRule(db, { match_pattern: 'coffee', category_id: 'dining', apply_existing: false });
    assert.throws(() => updateRule(db, { id: rule.id, match_pattern: '', direction: 'any' }), /at least one condition/);

    // Server-side tag filter returns tagged tx even across All Time
    const oldTagged = createTransaction(db, { date: '2026-01-05', merchant: 'Old Trip Flight', amount: 420, category_id: 'travel', tags: ['japan-trip'] });
    const stTag = getDashboardState(db, { month: 'all', tag: 'japan-trip', asOf: '2026-12-02' });
    assert.equal(stTag.transactions.length, 1);
    assert.equal(stTag.transactions[0].id, oldTagged.id);
  } finally {
    env.cleanup();
  }
});

test('18. Category rollover_start_month & rollover_balance CRUD, validation, MCP schema parity, and version alignment', async () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'package.json'), 'utf8'));
  const plugin = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'plugin.json'), 'utf8'));
  assert.equal(pkg.version, '2.0.0');
  assert.equal(plugin.version, '2.0.0');

  const env = makeTempDb('rollover_modal_parity');
  try {
    const { db } = env;
    // Historical spend before rollover_start_month should be ignored when rollover_start_month is set
    const created = createCategory(db, {
      name: 'Wellness Roll',
      monthly_budget: 350,
      rollover_enabled: true,
      rollover_start_month: '2026-10',
      rollover_balance: 125.5,
    });
    createTransaction(db, { date: '2026-08-15', merchant: 'Old Hospital', amount: 2000, category_id: created.id });
    createTransaction(db, { date: '2026-10-15', merchant: 'Clinic', amount: 300, category_id: created.id });

    // In 2026-11: carry = opening 125.5 + Oct delta (350 - 300 = 50) = 175.5; Aug $2000 excluded!
    const st1 = getDashboardState(db, { month: '2026-11', asOf: '2026-11-20' });
    const c1 = st1.category_budgets.find(c => c.id === created.id);
    assert.equal(c1.rollover_start_month, '2026-10');
    assert.equal(c1.rollover_balance, 125.5);
    assert.equal(c1.computed_rollover, 175.5);
    assert.equal(c1.effective_budget, 525.5);

    // Reset to 2026-11 with negative adjustment -> carry = -42.25
    updateCategory(db, { id: created.id, rollover_start_month: '2026-11', rollover_balance: -42.25 });
    const st2 = getDashboardState(db, { month: '2026-11', asOf: '2026-11-20' });
    const c2 = st2.category_budgets.find(c => c.id === created.id);
    assert.equal(c2.rollover_start_month, '2026-11');
    assert.equal(c2.rollover_balance, -42.25);
    assert.equal(c2.computed_rollover, -42.25);
    assert.equal(c2.effective_budget, 307.75);

    // Clearing rollover_start_month via null or empty string falls back to earliest history
    updateCategory(db, { id: created.id, rollover_start_month: null, rollover_balance: 0 });
    const stCleared = getDashboardState(db, { month: '2026-11', asOf: '2026-11-20' });
    const cCleared = stCleared.category_budgets.find(c => c.id === created.id);
    assert.equal(cCleared.rollover_start_month, null);
    assert.equal(cCleared.rollover_balance, 0);
    // Aug (-1650) + Sep (+350) + Oct (+50) = -1250
    assert.equal(cCleared.computed_rollover, -1250);

    // Invalid rollover_start_month values must throw instead of corrupting month loops
    assert.throws(() => createCategory(db, { name: 'BadMonth', rollover_enabled: true, rollover_start_month: '2026-13' }), /Invalid rollover_start_month/);
    assert.throws(() => updateCategory(db, { id: created.id, rollover_start_month: 'not-a-month' }), /Invalid rollover_start_month/);
    assert.throws(() => updateCategory(db, { id: created.id, rollover_start_month: '2026-1' }), /Invalid rollover_start_month/);

    // Verify real MCP stdio server preserves rollover_start_month & rollover_balance on app_create_category & app_update_category
    const mcpProc = spawn(process.execPath, [path.join(PROJECT_ROOT, 'server', 'mcp.mjs')], {
      env: { ...process.env, AGY_COPILOT_DB: env.dbPath },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const responses = [];
    let buf = '';
    mcpProc.stdout.on('data', chunk => {
      buf += chunk.toString('utf8');
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const line of lines) {
        if (line.trim()) {
          try { responses.push(JSON.parse(line)); } catch { /* ignore */ }
        }
      }
    });
    const sendRpc = (msg) => mcpProc.stdin.write(`${JSON.stringify(msg)}\n`);
    const waitForId = async (id, timeoutMs = 5000) => {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        const hit = responses.find(r => r.id === id);
        if (hit) return hit;
        await new Promise(r => setTimeout(r, 40));
      }
      throw new Error(`Timed out waiting for MCP response id=${id}`);
    };

    try {
      sendRpc({
        jsonrpc: '2.0', id: 1, method: 'initialize',
        params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } },
      });
      const initRes = await waitForId(1);
      assert.equal(initRes.result.serverInfo.version, '2.0.0');
      sendRpc({ jsonrpc: '2.0', method: 'notifications/initialized' });

      sendRpc({
        jsonrpc: '2.0', id: 2, method: 'tools/call',
        params: {
          name: 'app_create_category',
          arguments: {
            name: 'MCP Roll Cat',
            monthly_budget: 200,
            rollover_enabled: true,
            rollover_start_month: '2026-11',
            rollover_balance: -55.25,
            month: '2026-11',
          },
        },
      });
      const createRes = await waitForId(2);
      assert.ok(!createRes.result.isError, `app_create_category failed: ${JSON.stringify(createRes)}`);
      const mcpCat = createRes.result.structuredContent.category_budgets.find(c => c.name === 'MCP Roll Cat');
      assert.ok(mcpCat, 'Created category should exist in MCP structuredContent');
      assert.equal(mcpCat.rollover_start_month, '2026-11');
      assert.equal(mcpCat.rollover_balance, -55.25);
      assert.equal(mcpCat.computed_rollover, -55.25);

      sendRpc({
        jsonrpc: '2.0', id: 3, method: 'tools/call',
        params: {
          name: 'app_update_category',
          arguments: {
            id: mcpCat.id,
            rollover_enabled: true,
            rollover_start_month: null,
            rollover_balance: 80,
            month: '2026-11',
          },
        },
      });
      const updRes = await waitForId(3);
      assert.ok(!updRes.result.isError, `app_update_category failed: ${JSON.stringify(updRes)}`);
      const mcpCatUpd = updRes.result.structuredContent.category_budgets.find(c => c.id === mcpCat.id);
      assert.equal(mcpCatUpd.rollover_start_month, null);
      assert.equal(mcpCatUpd.rollover_balance, 80);
    } finally {
      mcpProc.kill();
    }
  } finally {
    env.cleanup();
  }
});

test('19. Rollover year-bound hardening, addMonths/round2 edge cases, Net Worth asOf snapshot isolation, and manage_category/set_category_budget MCP parity', async () => {
  // addMonths must not trigger JS Date.UTC 2-digit year 1900-offset or drop 4-digit zero-padding
  assert.equal(addMonths('0026-01', 1), '0026-02');
  assert.equal(addMonths('0206-12', 1), '0207-01');
  assert.equal(addMonths('2026-12', 1), '2027-01');
  assert.ok(Object.is(round2(-0.001), 0), 'round2(-0.001) should be +0, not -0');

  const env = makeTempDb('rollover_hardening');
  try {
    const { db } = env;

    // Out-of-range years (including 2-digit year typos like 0026-01 from <input type="month">) must be rejected
    for (const badYm of ['0000-01', '0026-01', '0206-01', '1969-12', '2101-01']) {
      assert.throws(
        () => createCategory(db, { name: `Bad ${badYm}`, rollover_enabled: true, rollover_start_month: badYm }),
        /Invalid rollover_start_month/,
        `Expected createCategory to reject "${badYm}"`
      );
    }
    assert.throws(
      () => updateCategory(db, { id: 'health_wellness', rollover_start_month: '0026-11' }),
      /Invalid rollover_start_month/
    );

    // computeNetWorthHistory & getDashboardState must strictly filter net_worth_snapshots by date <= asOf
    const home = createAccount(db, { name: 'Primary Residence', institution: 'Zillow', account_group: 'real_estate', balance: 800000 });
    // Ensure a future 2026-12-05 snapshot exists alongside an earlier 2026-12-01 valuation
    updateAccount(db, { id: home.id, balance: 825000, as_of: '2026-12-01' });
    updateAccount(db, { id: home.id, balance: 900000, as_of: '2026-12-05' });

    const stPast = getDashboardState(db, { month: '2026-12', asOf: '2026-12-01' });
    assert.ok(
      stPast.net_worth_snapshots.every(s => s.date <= '2026-12-01'),
      `Future snapshots leaked past asOf: ${JSON.stringify(stPast.net_worth_snapshots.map(s => s.date))}`
    );
    const decPt = stPast.net_worth_history.find(p => p.month === '2026-12');
    assert.equal(decPt.date, '2026-12-01');
    assert.equal(decPt.net_worth, 825000);

    // Verify model-facing MCP tools manage_category (create) & set_category_budget over real stdio JSON-RPC
    const mcpProc = spawn(process.execPath, [path.join(PROJECT_ROOT, 'server', 'mcp.mjs')], {
      env: { ...process.env, AGY_COPILOT_DB: env.dbPath },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const responses = [];
    let buf = '';
    mcpProc.stdout.on('data', chunk => {
      buf += chunk.toString('utf8');
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const line of lines) {
        if (line.trim()) {
          try { responses.push(JSON.parse(line)); } catch { /* ignore */ }
        }
      }
    });
    const sendRpc = (msg) => mcpProc.stdin.write(`${JSON.stringify(msg)}\n`);
    const waitForId = async (id, timeoutMs = 5000) => {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        const hit = responses.find(r => r.id === id);
        if (hit) return hit;
        await new Promise(r => setTimeout(r, 40));
      }
      throw new Error(`Timed out waiting for MCP response id=${id}`);
    };

    try {
      sendRpc({
        jsonrpc: '2.0', id: 1, method: 'initialize',
        params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } },
      });
      await waitForId(1);
      sendRpc({ jsonrpc: '2.0', method: 'notifications/initialized' });

      sendRpc({
        jsonrpc: '2.0', id: 2, method: 'tools/call',
        params: {
          name: 'manage_category',
          arguments: {
            action: 'create',
            name: 'Model Tool Roll Cat',
            monthly_budget: 325,
            rollover_enabled: true,
            rollover_start_month: '2026-11',
            rollover_balance: -30.75,
          },
        },
      });
      const createRes = await waitForId(2);
      assert.ok(!createRes.result.isError, `manage_category failed: ${JSON.stringify(createRes)}`);
      const createdId = JSON.parse(createRes.result.content[0].text).id;
      const rowAfterCreate = db.prepare('SELECT monthly_budget, rollover_enabled, rollover_start_month, rollover_balance FROM categories WHERE id = ?').get(createdId);
      assert.equal(rowAfterCreate.monthly_budget, 325);
      assert.equal(rowAfterCreate.rollover_enabled, 1);
      assert.equal(rowAfterCreate.rollover_start_month, '2026-11');
      assert.equal(rowAfterCreate.rollover_balance, -30.75);

      sendRpc({
        jsonrpc: '2.0', id: 3, method: 'tools/call',
        params: {
          name: 'set_category_budget',
          arguments: {
            id: createdId,
            rollover_start_month: null,
            rollover_balance: 45.25,
          },
        },
      });
      const updRes = await waitForId(3);
      assert.ok(!updRes.result.isError, `set_category_budget failed: ${JSON.stringify(updRes)}`);
      const rowAfterUpd = db.prepare('SELECT rollover_start_month, rollover_balance FROM categories WHERE id = ?').get(createdId);
      assert.equal(rowAfterUpd.rollover_start_month, null);
      assert.equal(rowAfterUpd.rollover_balance, 45.25);

      sendRpc({
        jsonrpc: '2.0', id: 4, method: 'tools/call',
        params: {
          name: 'set_category_budget',
          arguments: {
            id: createdId,
            rollover_start_month: '0026-11',
          },
        },
      });
      const badRes = await waitForId(4);
      assert.equal(badRes.result.isError, true, 'set_category_budget must return isError on invalid year 0026-11');
    } finally {
      mcpProc.kill();
    }
  } finally {
    env.cleanup();
  }
});

test('20. Hardening regressions: cross-institution mask isolation, same-day dedup, atomic split, RFC 2822 receipts, CSV formula escape & tx-only no-snapshot', async () => {
  const env = makeTempDb('hardening_regressions');
  try {
    const { db } = env;
    // 1. Cross-institution mask collision must NOT overwrite Chase Checking with Amex Card
    ingestChatGPTJson(db, {
      as_of: '2026-11-20',
      accounts: [
        { name: 'Chase Checking', institution: 'Chase', type: 'depository', subtype: 'checking', mask: '1234', balance: 5000 },
      ],
      transactions: [],
    });
    ingestChatGPTJson(db, {
      as_of: '2026-11-20',
      accounts: [
        { name: 'Amex Gold', institution: 'Amex', type: 'credit', subtype: 'credit card', mask: '1234', balance: 400 },
      ],
      transactions: [],
    });
    const accts = db.prepare('SELECT institution, account_group, balance FROM accounts WHERE mask = ? ORDER BY institution').all('1234');
    assert.equal(accts.length, 2, 'Two accounts at different institutions sharing mask 1234 must stay separate');
    assert.equal(accts[0].institution, 'Amex');
    assert.equal(accts[1].institution, 'Chase');

    // 2. Same-day distinct Amazon orders must NOT silently drop each other + pending->posted settles cleanly
    const batch1 = ingestChatGPTJson(db, {
      as_of: '2026-11-20',
      accounts: [],
      transactions: [
        { date: '2026-11-18', merchant: 'AMZN Mktp US*111', amount: 15.99, account: 'Amex Gold', mask: '1234', category: 'shopping', pending: false },
        { date: '2026-11-18', merchant: 'AMZN Mktp US*222', amount: 15.99, account: 'Amex Gold', mask: '1234', category: 'shopping', pending: false },
        { date: '2026-11-17', merchant: 'Blue Bottle Coffee', amount: 7.50, account: 'Amex Gold', mask: '1234', category: 'dining', pending: true },
      ],
    });
    assert.equal(batch1.inserted, 3, 'Both distinct same-day Amazon orders must insert');
    // Tx-only historical import (accounts: []) with past as_of must NOT stamp today balance onto 2024-12-31
    ingestChatGPTJson(db, {
      as_of: '2024-12-31',
      accounts: [],
      transactions: [{ date: '2024-12-10', merchant: 'Legacy Store', amount: 12.00, account: 'Amex Gold', mask: '1234', category: 'shopping', pending: false }],
    });
    const snap2024 = db.prepare("SELECT * FROM net_worth_snapshots WHERE date = '2024-12-31'").get();
    assert.equal(snap2024, undefined, 'Tx-only historical backfill must not write fake 2024 net_worth_snapshot');

    // Pending coffee settles 2 days later -> updates existing row instead of duplicating
    const settle = ingestChatGPTJson(db, {
      as_of: '2026-11-20',
      accounts: [],
      transactions: [{ date: '2026-11-19', merchant: 'Blue Bottle Coffee', amount: 7.50, account: 'Amex Gold', mask: '1234', category: 'dining', pending: false }],
    });
    assert.equal(settle.inserted, 0);
    const coffees = db.prepare("SELECT date, pending FROM transactions WHERE lower(raw_merchant) LIKE '%blue bottle%'").all();
    assert.equal(coffees.length, 1);
    assert.equal(coffees[0].pending, 0);
    assert.equal(coffees[0].date, '2026-11-19');

    // 3. splitTransaction is idempotent (blocks re-splitting already-split parent) & rejects wrong-sign parts
    const parentTx = createTransaction(db, { date: '2026-11-15', merchant: 'Target', amount: 100, category_id: 'shopping' });
    assert.throws(() => splitTransaction(db, { id: parentTx.id, splits: [{ amount: 150, category_id: 'shopping' }, { amount: -50, category_id: 'groceries' }] }));
    splitTransaction(db, { id: parentTx.id, splits: [{ amount: 60, category_id: 'shopping' }, { amount: 40, category_id: 'groceries' }] });
    assert.throws(() => splitTransaction(db, { id: parentTx.id, splits: [{ amount: 50, category_id: 'shopping' }, { amount: 50, category_id: 'groceries' }] }), /already/i);

    // 4. RFC 2822 Gmail Date header + whole-dollar Venmo receipt parsing
    const rfcRec = parseReceiptText('Subject: You paid Alex $40\nDate: Mon, 18 Nov 2026 14:23:05 -0800\n\nYou paid Alex $40 on Venmo.', { vendor: 'Venmo' });
    assert.equal(rfcRec.order_date, '2026-11-18');
    assert.equal(rfcRec.total_amount, 40);

    // 5. CSV formula injection neutralization
    assert.equal(csvEscape('=cmd|"/C calc"!A0'), '"\'=cmd|""/C calc""!A0"');
    assert.equal(csvEscape('+SUM(A1:A5)'), "'+SUM(A1:A5)");
    assert.equal(csvEscape('-12.34'), '-12.34'); // plain negative number stays numeric!
  } finally {
    env.cleanup();
  }
});

test('21. Zod & mutation contracts: rule priority=8 & action validation, account/holding fields, and model delete/contribute parity', async () => {
  const env = makeTempDb('zod_contracts');
  try {
    const { db } = env;

    // 1. Default user rule priority = 8 (after priority=5 payroll/transfer safety rules, before 10..20 merchant rules)
    const rDefault = addRule(db, { match_pattern: 'blue bottle', category_id: 'dining', apply_existing: false });
    const ruleRow = db.prepare('SELECT priority FROM rules WHERE id = ?').get(rDefault.id);
    assert.equal(ruleRow.priority, 8);

    // 2. Reject 0-action rules & min_amount > max_amount in both addRule and updateRule
    assert.throws(
      () => addRule(db, { match_pattern: 'no-action-merchant', apply_existing: false }),
      /at least one action/i
    );
    assert.throws(
      () => addRule(db, { match_pattern: 'bad-range', min_amount: 200, max_amount: 100, category_id: 'dining', apply_existing: false }),
      /min_amount/i
    );
    assert.throws(
      () => updateRule(db, { id: rDefault.id, category_id: null, rename_to: null, tx_type: null, add_tags: [], mark_recurring: false }),
      /at least one action/i
    );
    assert.throws(
      () => updateRule(db, { id: rDefault.id, min_amount: 50, max_amount: 25 }),
      /min_amount/i
    );

    // 3. End-to-end real MCP stdio test for updated Zod schemas & model tool delete/contribute actions
    const acct = createAccount(db, { name: 'Fidelity Brokerage', institution: 'Fidelity', account_group: 'investments', balance: 50000 });

    const mcpProc = spawn(process.execPath, [path.join(PROJECT_ROOT, 'server', 'mcp.mjs')], {
      env: { ...process.env, AGY_COPILOT_DB: env.dbPath },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const responses = [];
    let buf = '';
    mcpProc.stdout.on('data', chunk => {
      buf += chunk.toString('utf8');
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const line of lines) {
        if (line.trim()) {
          try { responses.push(JSON.parse(line)); } catch { /* ignore */ }
        }
      }
    });
    const sendRpc = (msg) => mcpProc.stdin.write(`${JSON.stringify(msg)}\n`);
    const waitForId = async (id, timeoutMs = 5000) => {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        const hit = responses.find(r => r.id === id);
        if (hit) return hit;
        await new Promise(r => setTimeout(r, 40));
      }
      throw new Error(`Timed out waiting for MCP response id=${id}`);
    };

    try {
      sendRpc({
        jsonrpc: '2.0', id: 1, method: 'initialize',
        params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } },
      });
      await waitForId(1);
      sendRpc({ jsonrpc: '2.0', method: 'notifications/initialized' });

      // app_update_account preserves subtype, is_hidden, as_of, mask
      sendRpc({
        jsonrpc: '2.0', id: 2, method: 'tools/call',
        params: {
          name: 'app_update_account',
          arguments: { id: acct.id, subtype: 'brokerage', mask: '9876', is_hidden: true, as_of: '2026-11-25', month: '2026-11' },
        },
      });
      const rAcctHide = await waitForId(2);
      assert.ok(!rAcctHide.result.isError, JSON.stringify(rAcctHide));
      const scHidden = rAcctHide.result.structuredContent;
      assert.equal(scHidden.accounts.some(a => a.id === acct.id), false);
      const hiddenEntry = scHidden.hidden_accounts.find(a => a.id === acct.id);
      assert.ok(hiddenEntry, 'Hidden account should appear in state.hidden_accounts');
      assert.equal(hiddenEntry.subtype, 'brokerage');
      assert.equal(hiddenEntry.mask, '9876');
      assert.equal(hiddenEntry.last_synced_at, '2026-11-25');

      // Unhide account via app_update_account
      sendRpc({
        jsonrpc: '2.0', id: 3, method: 'tools/call',
        params: { name: 'app_update_account', arguments: { id: acct.id, is_hidden: false, month: '2026-11' } },
      });
      const rAcctUnhide = await waitForId(3);
      assert.ok(rAcctUnhide.result.structuredContent.accounts.some(a => a.id === acct.id));
      assert.equal(rAcctUnhide.result.structuredContent.hidden_accounts.length, 0);

      // app_upsert_holding preserves account_mask without duplicating
      sendRpc({
        jsonrpc: '2.0', id: 4, method: 'tools/call',
        params: {
          name: 'app_upsert_holding',
          arguments: { symbol: 'NVDA', brokerage: 'Fidelity', account_mask: '9876', quantity: 10, avg_cost: 100, last_price: 140, month: '2026-11' },
        },
      });
      const rHold1 = await waitForId(4);
      assert.ok(!rHold1.result.isError, JSON.stringify(rHold1));
      const hRow1 = rHold1.result.structuredContent.holdings.find(h => h.symbol === 'NVDA');
      assert.equal(hRow1.account_mask, '9876');
      assert.equal(hRow1.id, 'fidelity_9876::NVDA');

      // Updating same holding with same account_mask updates in place (no duplicate!)
      sendRpc({
        jsonrpc: '2.0', id: 5, method: 'tools/call',
        params: {
          name: 'app_upsert_holding',
          arguments: { symbol: 'NVDA', brokerage: 'Fidelity', account_mask: '9876', quantity: 15, avg_cost: 105, last_price: 150, month: '2026-11' },
        },
      });
      const rHold2 = await waitForId(5);
      const nvdaRows = rHold2.result.structuredContent.holdings.filter(h => h.symbol === 'NVDA');
      assert.equal(nvdaRows.length, 1);
      assert.equal(nvdaRows[0].quantity, 15);

      // app_add_rule & app_update_rule preserve explicit priority
      sendRpc({
        jsonrpc: '2.0', id: 6, method: 'tools/call',
        params: {
          name: 'app_add_rule',
          arguments: { match_pattern: 'matcha', category_id: 'dining', priority: 7, apply_existing: false, month: '2026-11' },
        },
      });
      const rRuleAdd = await waitForId(6);
      assert.ok(!rRuleAdd.result.isError, JSON.stringify(rRuleAdd));
      const addedRule = rRuleAdd.result.structuredContent.rules.find(r => r.match_pattern === 'matcha');
      assert.equal(addedRule.priority, 7);

      sendRpc({
        jsonrpc: '2.0', id: 7, method: 'tools/call',
        params: {
          name: 'app_update_rule',
          arguments: { id: addedRule.id, priority: 9, month: '2026-11' },
        },
      });
      const rRuleUpd = await waitForId(7);
      assert.equal(rRuleUpd.result.structuredContent.rules.find(r => r.id === addedRule.id).priority, 9);

      // Model tools: manage_savings_goal (create -> contribute -> delete), manage_recurring (create -> delete), manage_manual_account (delete)
      sendRpc({
        jsonrpc: '2.0', id: 8, method: 'tools/call',
        params: { name: 'manage_savings_goal', arguments: { action: 'create', name: 'Trip Fund', target_amount: 1000, current_amount: 200 } },
      });
      const gCreate = JSON.parse((await waitForId(8)).result.content[0].text);
      sendRpc({
        jsonrpc: '2.0', id: 9, method: 'tools/call',
        params: { name: 'manage_savings_goal', arguments: { action: 'contribute', id: gCreate.id, amount: 300 } },
      });
      const gContrib = JSON.parse((await waitForId(9)).result.content[0].text);
      assert.equal(gContrib.current_amount, 500);
      sendRpc({
        jsonrpc: '2.0', id: 10, method: 'tools/call',
        params: { name: 'manage_savings_goal', arguments: { action: 'delete', id: gCreate.id } },
      });
      assert.equal(JSON.parse((await waitForId(10)).result.content[0].text).ok, true);
      assert.equal(db.prepare('SELECT COUNT(*) c FROM goals WHERE id = ?').get(gCreate.id).c, 0);

      sendRpc({
        jsonrpc: '2.0', id: 11, method: 'tools/call',
        params: { name: 'manage_recurring', arguments: { action: 'create', merchant: 'Test Bill', expected_amount: 19.99, due_day: 12 } },
      });
      const recCreate = JSON.parse((await waitForId(11)).result.content[0].text);
      sendRpc({
        jsonrpc: '2.0', id: 12, method: 'tools/call',
        params: { name: 'manage_recurring', arguments: { action: 'delete', id: recCreate.id } },
      });
      assert.equal(JSON.parse((await waitForId(12)).result.content[0].text).ok, true);
      assert.equal(db.prepare('SELECT COUNT(*) c FROM recurrings WHERE id = ?').get(recCreate.id).c, 0);

      sendRpc({
        jsonrpc: '2.0', id: 13, method: 'tools/call',
        params: { name: 'manage_manual_account', arguments: { action: 'delete', id: acct.id } },
      });
      assert.equal(JSON.parse((await waitForId(13)).result.content[0].text).ok, true);
      assert.equal(db.prepare('SELECT COUNT(*) c FROM accounts WHERE id = ?').get(acct.id).c, 0);
    } finally {
      mcpProc.kill();
    }
  } finally {
    env.cleanup();
  }
});

test('22. Server-backed app_query_transactions (search, pagination, excluded vs split parents, reimbursements) & period_tag_reports', async () => {
  const env = makeTempDb('query_txs');
  try {
    const { db } = env;
    const card = createAccount(db, { name: 'Sapphire', institution: 'Chase', account_group: 'credit', balance: 400, mask: '4321' });

    const txOld = createTransaction(db, { date: '2024-09-12', merchant: 'Tokyo Ramen', amount: 45, category_id: 'dining', account_id: card.id, tags: ['japan'], reviewed: false });
    const txExp = createTransaction(db, { date: '2026-11-10', merchant: 'Group Ski Rental', amount: 300, category_id: 'travel', account_id: card.id, tags: ['ski'], reviewed: false, notes: 'Helmets included' });
    const txReimb = createTransaction(db, { date: '2026-11-12', merchant: 'Venmo from Sam', amount: 120, tx_type: 'income', account_id: card.id, reviewed: true });
    linkReimbursement(db, { reimbursement_tx_id: txReimb.id, expense_tx_id: txExp.id });

    const txTrade = createTransaction(db, { date: '2026-11-14', merchant: 'Buy VOO', amount: 500, tx_type: 'investment', account_id: card.id, reviewed: false });
    const txHidden = createTransaction(db, { date: '2026-11-15', merchant: 'Accidental Dup', amount: 88, category_id: 'shopping', account_id: card.id });
    updateTransaction(db, { id: txHidden.id, excluded: true });

    // Split tx creates an excluded split parent that must NOT inflate excluded_count or appear in excluded query
    const txToSplit = createTransaction(db, { date: '2026-11-16', merchant: 'Target Run', amount: 100, category_id: 'shopping', account_id: card.id });
    splitTransaction(db, { id: txToSplit.id, splits: [{ amount: 60, category_id: 'shopping' }, { amount: 40, category_id: 'groceries' }] });

    // 1. State summary & period_tag_reports vs all-time tag_reports
    const stNov = getDashboardState(db, { month: '2026-11', asOf: '2026-11-20' });
    assert.equal(stNov.summary.excluded_count, 1); // Only txHidden, NOT split parent txToSplit!
    assert.equal(stNov.summary.returned_transaction_count, stNov.transactions.length);
    assert.equal(stNov.tag_reports.length, 2); // all-time: japan + ski
    assert.equal(stNov.period_tag_reports.length, 1); // Nov only: ski
    assert.equal(stNov.period_tag_reports[0].tag, 'ski');
    assert.equal(stNov.period_tag_reports[0].net_spent, 180); // 300 - 120 reimbursed

    // 2. app_query_transactions via dispatchAppTool: search across 2024 date, tags, notes, categories
    const q2024 = await dispatchAppTool(db, 'app_query_transactions', { month: 'all', search: '2024-' });
    assert.equal(q2024.isRaw, true);
    assert.equal(q2024.data.total_count, 1);
    assert.equal(q2024.data.transactions[0].id, txOld.id);
    assert.equal(q2024.data.net_spending, 45);

    const qTagSearch = queryTransactions(db, { month: 'all', search: '#ski' });
    assert.equal(qTagSearch.total_count, 1);
    assert.equal(qTagSearch.transactions[0].id, txExp.id);
    assert.equal(qTagSearch.transactions[0].reimbursed_total, 120);
    assert.equal(qTagSearch.transactions[0].net_amount, 180);
    assert.equal(qTagSearch.transactions[0].linked_reimbursements.length, 1);
    assert.equal(qTagSearch.net_spending, 180);

    // 3. review_filter='unreviewed' excludes investment transactions (matching to_review_count)
    const qUnrev = queryTransactions(db, { month: '2026-11', review_filter: 'unreviewed' });
    assert.equal(qUnrev.total_count, stNov.summary.to_review_count);
    assert.equal(qUnrev.transactions.some(t => t.id === txTrade.id), false);

    // 4. excluded=true returns user-excluded txHidden and ignores split parent txToSplit
    const qExcl = queryTransactions(db, { month: '2026-11', excluded: true });
    assert.equal(qExcl.total_count, 1);
    assert.equal(qExcl.transactions[0].id, txHidden.id);
    assert.equal(qExcl.transactions[0].excluded, true);

    // 5. Pagination (limit + offset + has_more)
    const p1 = queryTransactions(db, { month: 'all', limit: 2, offset: 0 });
    const p2 = queryTransactions(db, { month: 'all', limit: 2, offset: 2 });
    assert.equal(p1.transactions.length, 2);
    assert.equal(p1.has_more, true);
    assert.equal(p2.transactions.length, 2);
    assert.notEqual(p1.transactions[0].id, p2.transactions[0].id);
    assert.equal(p1.total_count, p2.total_count);
    assert.equal(p1.net_spending, p2.net_spending); // Full matched net_spending across all pages!
  } finally {
    env.cleanup();
  }
});

test('23. Multi-period budget math, rollover effective left_to_spend, partial-month guard, single-pass weekly digest & dev_server /api/caps', async () => {
  const env = makeTempDb('period_math_caps');
  const server = createDevServer(env.dbPath);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const token = server.devToken;

  try {
    const { db } = env;
    // Create transactions across 3 months so rollover builds up and multi-month math can be verified
    createTransaction(db, { date: '2026-10-15', merchant: 'Whole Foods', amount: 200, category_id: 'groceries' }); // +$1000 rollover into Nov
    createTransaction(db, { date: '2026-11-28', merchant: 'Costco', amount: 500, category_id: 'groceries' });
    createTransaction(db, { date: '2026-12-01', merchant: 'Rent', amount: 2500, category_id: 'housing' });

    // 1. Single partial month (Dec 2 < day 25) -> is_single_month=true, is_partial_month=true, savings_rate_partial=true, left_to_spend uses effective budget
    const stDecEarly = getDashboardState(db, { month: '2026-12', asOf: '2026-12-02' });
    assert.equal(stDecEarly.summary.is_single_month, true);
    assert.equal(stDecEarly.summary.is_partial_month, true);
    assert.equal(stDecEarly.summary.savings_rate_partial, true);
    assert.equal(stDecEarly.summary.period_months, 1);
    assert.equal(stDecEarly.summary.left_to_spend, stDecEarly.summary.left_to_spend_effective);
    assert.equal(stDecEarly.summary.left_to_spend_base, round2(stDecEarly.summary.total_budget - stDecEarly.summary.total_spent));
    assert.ok(stDecEarly.summary.left_to_spend_effective > stDecEarly.summary.left_to_spend_base);

    // Late current month (Dec 26 >= day 25) -> is_partial_month=false
    const stDecLate = getDashboardState(db, { month: '2026-12', asOf: '2026-12-26' });
    assert.equal(stDecLate.summary.is_partial_month, false);
    assert.equal(stDecLate.summary.savings_rate_partial, false);

    // 2. Multi-period (all): 3 distinct months, avg_monthly_spend = totalSpent / 3, category_budgets not falsely over_budget
    const stAll = getDashboardState(db, { month: 'all', asOf: '2026-12-02' });
    assert.equal(stAll.summary.is_single_month, false);
    assert.equal(stAll.summary.is_partial_month, false);
    assert.equal(stAll.summary.period_months, 3);
    assert.equal(stAll.summary.avg_monthly_spend, round2(3200 / 3));
    assert.ok(stAll.category_budgets.every(c => c.is_period_aggregate === true && c.over_budget === false));
    assert.ok(stAll.category_budgets.filter(c => !c.exclude_from_budget && !c.is_hidden).every(c => c.status === 'ok'));

    // 3. Lean all_recurrings omits duplicated payment_history while recurrings keeps it
    createRecurring(db, { merchant: 'Costco', expected_amount: 500, frequency: 'monthly', due_day: 28, category_id: 'groceries' });
    const stRec = getDashboardState(db, { month: '2026-11', asOf: '2026-11-30' });
    assert.ok(stRec.recurrings[0].payment_history.length >= 1);
    assert.equal(stRec.all_recurrings[0].payment_history.length, 0);

    // 4. Cross-month single-pass weekly digest (Nov 27 -> Dec 3 includes BOTH Nov 28 Costco $500 AND Dec 1 Rent $2500!)
    const digest = generateDigest(db, { type: 'weekly', month: '2026-12', asOf: '2026-12-03', saveToDisk: false });
    assert.equal(digest.summary.total_spent, 3000);
    assert.ok(digest.markdown.includes('Costco'));
    assert.ok(digest.markdown.includes('Rent'));

    // 5. Dev server /api/caps & /api/state expose dev_blocked_tools
    const rCaps401 = await fetch(`${baseUrl}/api/caps`);
    assert.equal(rCaps401.status, 401);
    const rCaps = await fetch(`${baseUrl}/api/caps`, { headers: { 'X-AGY-Token': token } });
    assert.equal(rCaps.status, 200);
    const capsBody = await rCaps.json();
    assert.equal(capsBody.ok, true);
    assert.ok(Array.isArray(capsBody.dev_blocked_tools));
    assert.ok(capsBody.dev_blocked_tools.includes('app_install_scheduler'));

    const rState = await fetch(`${baseUrl}/api/state?month=2026-12`, { headers: { 'X-AGY-Token': token } });
    const stateBody = await rState.json();
    assert.ok(Array.isArray(stateBody.dev_blocked_tools));
    assert.ok(stateBody.dev_blocked_tools.includes('app_fetch_gmail_receipts'));
  } finally {
    await new Promise(resolve => server.close(resolve));
    env.cleanup();
  }
});

test('24. #23 DB hardening: taxes/refund defaults, gated reseeding, baseline account history, async tx guard, custom date swap, benchmark parity & recurring dates', () => {
  const env = makeTempDb('db_hardening_23');
  try {
    const { db } = env;

    // 1. Built-in taxes category & generic v2.1 rules seeded once; rule-disney narrowed to 'disney+'; personal rules NOT hardcoded in defaults
    const taxesCat = db.prepare("SELECT id, exclude_from_budget FROM categories WHERE id = 'taxes'").get();
    assert.equal(taxesCat?.exclude_from_budget, 1);
    assert.equal(db.prepare("SELECT match_pattern FROM rules WHERE id = 'rule-disney'").get()?.match_pattern, 'disney+');
    assert.equal(db.prepare("SELECT tx_type FROM rules WHERE id = 'rule-healthequity'").get()?.tx_type, 'income');
    assert.equal(db.prepare("SELECT category_id FROM rules WHERE id = 'rule-irs'").get()?.category_id, 'taxes');

    // 1b. loadPersonalConfig handles missing/malformed/:memory: safely, and initSchema seeds temp personal_rules.json with hash-gated deletion safety
    assert.deepEqual(loadPersonalConfig(':memory:').rules, []);
    assert.deepEqual(loadPersonalConfig(env.dbPath).rules, []);
    const personalPath = path.join(env.dir, 'personal_rules.json');
    fs.writeFileSync(personalPath, '{invalid json');
    assert.deepEqual(loadPersonalConfig(env.dbPath).rules, []);

    fs.writeFileSync(personalPath, JSON.stringify({
      rules: [
        { id: 'rule-acme-payroll', match_pattern: 'direct deposit acme corp', rename_to: 'Acme Corp Payroll', category_id: 'other', tx_type: 'income', mark_recurring: 1, priority: 5 },
        { id: 'rule-zelle-self-test', match_pattern: 'zelle payment to jane doe', rename_to: 'Zelle Self Transfer', category_id: 'other', tx_type: 'transfer', mark_recurring: 0, priority: 5 },
      ],
      self_transfer_patterns: ['Zelle Payment To Jane Doe'],
      recurring_merchants: [{ match: 'Oak Street Apartments', freq: 'monthly', dayOfMonth: 1 }],
      extra_keywords: { kids_education: ['Maple Youth Gymnastics'] },
    }));
    const loadedCfg = loadPersonalConfig(env.dbPath);
    assert.equal(loadedCfg.rules.length, 2);
    assert.deepEqual(loadedCfg.self_transfer_patterns, ['zelle payment to jane doe']);
    assert.deepEqual(loadedCfg.recurring_merchants, [{ match: 'oak street apartments', freq: 'monthly', dayOfMonth: 1 }]);
    assert.deepEqual(loadedCfg.extra_keywords.kids_education, ['maple youth gymnastics']);

    initSchema(db);
    assert.equal(db.prepare("SELECT tx_type, priority FROM rules WHERE id = 'rule-zelle-self-test'").get()?.tx_type, 'transfer');
    assert.equal(db.prepare("SELECT tx_type FROM rules WHERE id = 'rule-acme-payroll'").get()?.tx_type, 'income');

    // Deleting a personal rule stays deleted on re-init while personal_rules.json hash is unchanged
    deleteRule(db, { id: 'rule-acme-payroll' });
    initSchema(db);
    assert.equal(db.prepare("SELECT id FROM rules WHERE id = 'rule-acme-payroll'").get(), undefined);

    // Updating personal_rules.json with a new rule seeds the new rule cleanly via INSERT OR IGNORE
    fs.writeFileSync(personalPath, JSON.stringify({
      rules: [
        { id: 'rule-zelle-self-test', match_pattern: 'zelle payment to jane doe', rename_to: 'Zelle Self Transfer', category_id: 'other', tx_type: 'transfer', mark_recurring: 0, priority: 5 },
        { id: 'rule-dropin-care', match_pattern: 'drop-in care', rename_to: 'Drop-in Care', category_id: 'kids_education', tx_type: 'regular', mark_recurring: 0, priority: 10 },
      ],
    }));
    initSchema(db);
    assert.equal(db.prepare("SELECT mark_recurring FROM rules WHERE id = 'rule-dropin-care'").get()?.mark_recurring, 0);

    // 2. Deleted built-in categories & rules MUST NOT resurrect on subsequent initSchema()
    deleteCategory(db, { id: 'groceries' });
    deleteRule(db, { id: 'rule-disney' });
    initSchema(db);
    assert.equal(db.prepare("SELECT id FROM categories WHERE id = 'groceries'").get(), undefined);
    assert.equal(db.prepare("SELECT id FROM rules WHERE id = 'rule-disney'").get(), undefined);

    // 3. Baseline account_balance_history seeded when table is empty
    const acct = createAccount(db, { name: 'Brokerage', institution: 'Robinhood', account_group: 'investments', balance: 100000 });
    db.prepare('DELETE FROM account_balance_history').run();
    assert.equal(db.prepare('SELECT COUNT(*) c FROM account_balance_history').get().c, 0);
    initSchema(db);
    assert.equal(db.prepare('SELECT COUNT(*) c FROM account_balance_history').get().c, 1);

    // 4. withTransaction rejects async callbacks cleanly
    assert.throws(
      () => withTransaction(db, async () => { return 42; }),
      /async callbacks/i
    );

    // 5. Auto-swap customStart > customEnd & ignore invalid dates
    createTransaction(db, { date: '2026-11-10', merchant: 'Mid Nov', amount: 55, category_id: 'dining' });
    const swapped = getDashboardState(db, { month: 'custom', startDate: '2026-11-30', endDate: '2026-11-01', asOf: '2026-12-02' });
    assert.equal(swapped.custom_start, '2026-11-01');
    assert.equal(swapped.custom_end, '2026-11-30');
    assert.equal(swapped.summary.total_spent, 55);
    const qSwapped = queryTransactions(db, { month: 'custom', start_date: '2026-11-30', end_date: '2026-11-01' });
    assert.equal(qSwapped.total_count, 1);

    // 6. Investments panorama prefers multi-month holdings_backtest over 2 raw net_worth_snapshots, includes months[0], and trims Day-1 SPY=0 stub
    const now = new Date().toISOString();
    const insNw = db.prepare(`
      INSERT OR REPLACE INTO net_worth_snapshots (date, net_worth, cash_total, investments_total, manual_assets_total, credit_total, loans_total, source, created_at)
      VALUES (?, ?, 0, ?, 0, 0, 0, 'robinhood', ?)
    `);
    insNw.run('2026-11-30', 100000, 100000, now);
    insNw.run('2026-12-01', 150000, 150000, now); // +50% deposit jump should not discard 3-month backtest!
    db.prepare('INSERT OR REPLACE INTO meta_kv (key, value) VALUES (?, ?)').run('sp500_benchmark', JSON.stringify({
      '2026-09': 2.0,
      '2026-10': 1.0,
      '2026-11': 1.0,
      '2026-12': 0,
    }));
    db.prepare('INSERT OR REPLACE INTO meta_kv (key, value) VALUES (?, ?)').run('holdings_monthly_returns', JSON.stringify({
      as_of: '2026-12-01',
      monthly_returns: { '2026-09': -3.0, '2026-10': 5.0, '2026-11': 2.0, '2026-12': 2.5 },
      covered_value: 100000,
    }));
    const idxInc = buildSp500IndexMap(['2026-09', '2026-10'], { '2026-09': 2.0, '2026-10': 1.0 }, { includeFirstMonth: true });
    assert.equal(round2(idxInc.get('2026-09')), 102);

    const stInv = getDashboardState(db, { month: '2026-12', asOf: '2026-12-02' });
    assert.equal(stInv.investments.data_source, 'holdings_backtest');
    assert.equal(stInv.investments.performance_series.length, 3); // 2026-09..2026-11 (2026-12 Day-1 stub trimmed!)
    assert.equal(stInv.investments.performance_series[0].portfolio_pct, -3);
    assert.equal(stInv.investments.performance_series[0].sp500_pct, 2);

    // 7. Weekly/biweekly recurring preserves next_due_date in paceMonth; missed prior cycle flags overdue
    const yl = createRecurring(db, {
      merchant: 'School Lunch Box',
      expected_amount: 40,
      frequency: 'biweekly',
      due_day: 21,
      next_due_date: '2026-12-05',
      category_id: 'kids_education',
    });
    const att = createRecurring(db, {
      merchant: 'AT&T',
      expected_amount: 80,
      frequency: 'monthly',
      due_day: 6,
      next_due_date: '2026-11-06',
      last_paid_date: '2026-10-06',
      category_id: 'bills_utilities',
    });
    const stRec = getDashboardState(db, { month: '2026-12', asOf: '2026-12-02' });
    assert.equal(stRec.recurrings.find(r => r.id === yl.id).due_date_in_month, '2026-12-05');
    assert.equal(stRec.recurrings.find(r => r.id === att.id).month_status, 'overdue');
    // Skipping missed Nov cycle clears past-cycle overdue
    skipRecurringMonth(db, { id: att.id, month: '2026-11', skipped: true });
    const stRecSkipped = getDashboardState(db, { month: '2026-12', asOf: '2026-12-02' });
    assert.equal(stRecSkipped.recurrings.find(r => r.id === att.id).month_status, 'upcoming');
  } finally {
    env.cleanup();
  }
});

test('25. #23 Mutation safety: atomic unsplit, reimbursement over-offset clamp, income->regular sign flip, market_historicals import & hardened csvEscape', () => {
  const env = makeTempDb('mut_safety_23');
  try {
    const { db } = env;

    // 1. Un-excluding a split parent atomically deletes split children (no 2x spending!)
    const parent = createTransaction(db, { date: '2026-11-10', merchant: 'Target', amount: 100, category_id: 'shopping' });
    splitTransaction(db, { id: parent.id, splits: [{ amount: 60, category_id: 'shopping' }, { amount: 40, category_id: 'groceries' }] });
    assert.equal(getDashboardState(db, { month: '2026-11', asOf: '2026-11-20' }).summary.total_spent, 100);
    const unsplitRes = updateTransaction(db, { id: parent.id, excluded: false });
    assert.equal(unsplitRes.unsplit_count, 2);
    assert.equal(db.prepare('SELECT COUNT(*) c FROM transactions WHERE split_parent_id = ?').get(parent.id).c, 0);
    assert.equal(getDashboardState(db, { month: '2026-11', asOf: '2026-11-20' }).summary.total_spent, 100);

    // 2. Lowering an expense amount clamps linked reimbursements so net_amount never goes negative
    const exp = createTransaction(db, { date: '2026-11-12', merchant: 'Dinner', amount: 100, category_id: 'dining' });
    const r1 = createTransaction(db, { date: '2026-11-13', merchant: 'Venmo A', amount: 60, tx_type: 'income' });
    const r2 = createTransaction(db, { date: '2026-11-14', merchant: 'Venmo B', amount: 40, tx_type: 'income' });
    linkReimbursement(db, { reimbursement_tx_id: r1.id, expense_tx_id: exp.id });
    linkReimbursement(db, { reimbursement_tx_id: r2.id, expense_tx_id: exp.id });
    // Lower expense to $45 -> r1 clamped to $45, r2 detached!
    updateTransaction(db, { id: exp.id, amount: 45 });
    const stClamped = getDashboardState(db, { month: '2026-11', asOf: '2026-11-20' });
    const expRow = stClamped.transactions.find(t => t.id === exp.id);
    assert.equal(expRow.net_amount, 0);
    assert.equal(expRow.reimbursed_total, 45);
    assert.equal(db.prepare('SELECT reimburses_tx_id FROM transactions WHERE id = ?').get(r2.id).reimburses_tx_id, null);

    // 3. income -> regular transition with amount omitted flips -amount to +Math.abs(amount)
    const inc1 = createTransaction(db, { date: '2026-11-15', merchant: 'Misc Credit', amount: 250, tx_type: 'income' });
    assert.equal(db.prepare('SELECT amount FROM transactions WHERE id = ?').get(inc1.id).amount, -250);
    updateTransaction(db, { id: inc1.id, tx_type: 'regular' });
    assert.equal(db.prepare('SELECT amount FROM transactions WHERE id = ?').get(inc1.id).amount, 250);

    const inc2 = createTransaction(db, { date: '2026-11-16', merchant: 'Batch Credit', amount: 120, tx_type: 'income' });
    recategorizeBatch(db, { ids: [inc2.id], tx_type: 'regular', category_id: 'other' });
    assert.equal(db.prepare('SELECT amount FROM transactions WHERE id = ?').get(inc2.id).amount, 120);

    // 4. importPayload routes market_historicals JSON to meta_kv and preserves covered_value
    const mhRes = importPayload(db, {
      content: JSON.stringify({
        as_of: '2026-11-30',
        covered_value: 250000,
        sp500_monthly_returns: { '2026-10': 1.5, '2026-11': -0.8 },
        holdings_monthly_returns: { '2026-10': 2.2, '2026-11': 0.5 },
      }),
    });
    assert.equal(mhRes.source, 'market-historicals');
    assert.equal(mhRes.sp500_months, 2);
    assert.equal(mhRes.holdings_months, 2);
    assert.equal(getMeta(db, 'holdings_monthly_returns').covered_value, 250000);

    // 5. Hardened csvEscape neutralizes leading whitespace + pipe + newline formula payloads
    assert.equal(csvEscape('  =HYPERLINK("http://evil")'), '"\'  =HYPERLINK(""http://evil"")"');
    assert.equal(csvEscape(' +SUM(A1:A2)'), "' +SUM(A1:A2)");
    assert.equal(csvEscape('|calc'), "'|calc");
    assert.equal(csvEscape('\n=1+1'), '"\'\n=1+1"');
    assert.equal(csvEscape('-42.50'), '-42.50');
  } finally {
    env.cleanup();
  }
});

test('26. #32 Anomaly hygiene: $0-spend negative-rollover guard, stale price_hike suppression, All Time 35d scope & duplicate cluster collapse', () => {
  const env = makeTempDb('anomalies_32');
  try {
    const { db } = env;

    // 1. Negative rollover deficit with $0 spend in Dec must NOT trigger budget_over or budget_warn alert (while category status stays 'over')
    const deficitCat = createCategory(db, { name: 'RolloverDeficit', monthly_budget: 100, rollover_enabled: true });
    createTransaction(db, { date: '2026-11-10', merchant: 'Big Nov Charge', amount: 800, category_id: deficitCat.id });
    const stZeroDec = getDashboardState(db, { month: '2026-12', asOf: '2026-12-02' });
    assert.equal(stZeroDec.category_budgets.find(c => c.id === deficitCat.id).status, 'over');
    assert.equal(stZeroDec.anomalies.some(a => a.category_id === deficitCat.id && (a.type === 'budget_over' || a.type === 'budget_warn')), false);

    // Once real spend occurs in Dec, budget_over DOES trigger
    createTransaction(db, { date: '2026-12-02', merchant: 'Small Dec Charge', amount: 15, category_id: deficitCat.id });
    const stSpentDec = getDashboardState(db, { month: '2026-12', asOf: '2026-12-02' });
    assert.equal(stSpentDec.anomalies.some(a => a.category_id === deficitCat.id && a.type === 'budget_over'), true);

    // 2. Stale 9-month-old price_hike is suppressed in Dec while recent price_hike fires
    const oldRec = createRecurring(db, {
      merchant: 'Old CPA',
      expected_amount: 500,
      frequency: 'annual',
      due_day: 21,
      last_paid_date: '2026-03-21',
      last_paid_amount: 600,
      category_id: 'services',
    });
    const recentRec = createRecurring(db, {
      merchant: 'Streaming Sub',
      expected_amount: 20,
      frequency: 'monthly',
      due_day: 15,
      last_paid_date: '2026-11-15',
      last_paid_amount: 25,
      category_id: 'subscriptions',
    });
    db.prepare('UPDATE recurrings SET price_change_pct = 20 WHERE id IN (?, ?)').run(oldRec.id, recentRec.id);
    const stHike = getDashboardState(db, { month: '2026-12', asOf: '2026-12-02' });
    assert.equal(stHike.anomalies.some(a => a.type === 'price_hike' && a.recurring_id === oldRec.id), false);
    assert.equal(stHike.anomalies.some(a => a.type === 'price_hike' && a.recurring_id === recentRec.id), true);

    // 3. Three identical same-day charges emit 1 clustered duplicate alert (not 3 pairwise alerts)
    for (let i = 0; i < 3; i++) {
      createTransaction(db, { date: '2026-11-28', merchant: 'United Airlines', amount: 199.50, category_id: 'travel' });
    }
    // 4. Stale 2025 duplicate is excluded when viewing All Time in Dec 2026 (scoped to last 35 days)
    createTransaction(db, { date: '2025-05-10', merchant: 'Old Hotel', amount: 250, category_id: 'travel' });
    createTransaction(db, { date: '2025-05-10', merchant: 'Old Hotel', amount: 250, category_id: 'travel' });

    const stAll = getDashboardState(db, { month: 'all', asOf: '2026-12-02' });
    const unitedDups = stAll.anomalies.filter(a => a.type === 'duplicate' && a.title.includes('United Airlines'));
    assert.equal(unitedDups.length, 1);
    assert.ok(unitedDups[0].detail.includes('3 charges'));
    assert.equal(stAll.anomalies.some(a => a.type === 'duplicate' && a.title.includes('Old Hotel')), false);

    // 5. #33 Editing a synced Robinhood holding (id='4242::QQQ', is_manual=0) via upsertHolding without id updates in place without duplicating!
    const rhAcct = createAccount(db, { name: 'Robinhood Individual', institution: 'Robinhood', account_group: 'investments', mask: '4242', balance: 100000 });
    db.prepare(`
      INSERT INTO holdings (
        id, account_id, account_mask, brokerage, region, symbol, name, asset_class,
        quantity, avg_cost, last_price, prev_close, market_value, cost_basis,
        unrealized_pnl, unrealized_pnl_pct, day_change, day_change_pct, is_manual, updated_at
      ) VALUES ('4242::QQQ', ?, '4242', 'Robinhood', 'us', 'QQQ', 'Invesco QQQ', 'etf',
        100, 400, 500, 495, 50000, 40000, 10000, 25, 500, 1.01, 0, ?)
    `).run(rhAcct.id, new Date().toISOString());

    const editRes = upsertHolding(db, {
      symbol: 'QQQ',
      name: 'Invesco QQQ',
      brokerage: 'Robinhood',
      account_id: rhAcct.id,
      account_mask: '4242',
      asset_class: 'etf',
      region: 'us',
      quantity: 110,
      avg_cost: 405,
      last_price: 510,
    });
    assert.equal(editRes.id, '4242::QQQ');
    const qqqRows = db.prepare("SELECT id, quantity, is_manual FROM holdings WHERE symbol = 'QQQ'").all();
    assert.equal(qqqRows.length, 1);
    assert.equal(qqqRows[0].id, '4242::QQQ');
    assert.equal(qqqRows[0].quantity, 110);
    assert.equal(qqqRows[0].is_manual, 0); // Synced holding flag preserved!
  } finally {
    env.cleanup();
  }
});

test('27. #50 DB fixes: queryTransactions net_spending & LIKE/tag escaping, hidden-account isolation, min history lookback, cash allocation/PnL, recurring split sum & weekly grace', () => {
  const env = makeTempDb('db_fixes_50');
  try {
    const { db } = env;

    // 1. #47 #1 + #9: queryTransactions excludes exclude_from_budget categories from net_spending (unless filtered to that category), escapes LIKE wildcards, and matches tags via json_each
    createTransaction(db, { date: '2026-04-10', merchant: 'Groceries Market', amount: 200, category_id: 'groceries', tags: ['spring'] });
    createTransaction(db, { date: '2026-04-15', merchant: 'IRS Tax Payment', amount: 10000, category_id: 'taxes' });
    const stApr = getDashboardState(db, { month: '2026-04', asOf: '2026-12-02' });
    const qApr = queryTransactions(db, { month: '2026-04', as_of: '2026-12-02' });
    assert.equal(stApr.summary.total_spent, 200);
    assert.equal(qApr.net_spending, 200); // Matches summary.total_spent!
    const qTaxes = queryTransactions(db, { month: '2026-04', category_id: 'taxes', as_of: '2026-12-02' });
    assert.equal(qTaxes.net_spending, 10000); // Explicit category filter shows full tax spend

    assert.equal(queryTransactions(db, { month: 'all', search: '%' }).total_count, 0);
    assert.equal(queryTransactions(db, { month: 'all', search: '_' }).total_count, 0);
    assert.equal(queryTransactions(db, { month: 'all', search: '[' }).total_count, 0);
    assert.equal(queryTransactions(db, { month: 'all', search: ']' }).total_count, 0);
    assert.equal(queryTransactions(db, { month: 'all', search: '#spring' }).total_count, 1);

    // 2. #47 #7: Soft-hidden account's transactions excluded from getDashboardState, queryTransactions, and searchReimbursementCandidates
    const visAcct = createAccount(db, { name: 'Visible Card', institution: 'Chase', account_group: 'credit', balance: 100 });
    const hidAcct = createAccount(db, { name: 'Hidden Card', institution: 'Amex', account_group: 'credit', balance: 500 });
    const visTx = createTransaction(db, { date: '2026-11-10', merchant: 'Visible Cafe', amount: 50, category_id: 'dining', account_id: visAcct.id });
    const hidTx = createTransaction(db, { date: '2026-11-11', merchant: 'Hidden Store', amount: 300, category_id: 'shopping', account_id: hidAcct.id });
    const hidReimb = createTransaction(db, { date: '2026-11-12', merchant: 'Hidden Venmo', amount: 50, tx_type: 'income', account_id: hidAcct.id });
    updateAccount(db, { id: hidAcct.id, is_hidden: true });

    const stNov = getDashboardState(db, { month: '2026-11', asOf: '2026-12-02' });
    assert.equal(stNov.summary.total_spent, 50);
    assert.equal(stNov.transactions.some(t => t.id === hidTx.id), false);
    assert.equal(queryTransactions(db, { month: '2026-11' }).transactions.some(t => t.id === hidTx.id), false);
    const cands = searchReimbursementCandidates(db, { tx_id: visTx.id });
    assert.equal(cands.candidates.some(c => c.id === hidReimb.id), false);

    // 3. #47 #5 + #6: Minimum lookback window in getAccountBalanceHistory + cash holding PnL exclusion & allocation sum === total_value
    db.prepare('INSERT OR REPLACE INTO meta_kv (key, value) VALUES (?, ?)').run('sp500_benchmark', JSON.stringify({
      '2026-01': 1.0, '2026-02': 1.0, '2026-03': 1.0, '2026-04': 1.0, '2026-05': 1.0, '2026-06': 1.0,
      '2026-07': 1.0, '2026-08': 1.0, '2026-09': 1.0, '2026-10': 1.0, '2026-11': 1.0, '2026-12': 0,
    }));
    const invAcct = createAccount(db, { name: 'RH Brokerage', institution: 'Robinhood', account_group: 'investments', mask: '4242', balance: 100000 });
    db.prepare('DELETE FROM account_balance_history WHERE account_id = ?').run(invAcct.id);
    db.prepare("INSERT INTO account_balance_history (account_id, date, balance, source) VALUES (?, '2026-12-01', 100000, 'baseline')").run(invAcct.id);
    const invHist = getAccountBalanceHistory(db, invAcct.id, '2026-12-02');
    assert.equal(invHist.length, 12); // Minimum 12-month lookback despite single baseline snapshot!

    // Quote drift: non-cash equity $85k + cash holding $20k = $105k > $100k account balance
    upsertHolding(db, { symbol: 'VOO', brokerage: 'Robinhood', account_id: invAcct.id, account_mask: '4242', asset_class: 'etf', quantity: 100, avg_cost: 750, last_price: 850 });
    upsertHolding(db, { symbol: 'CASH', brokerage: 'Robinhood', account_id: invAcct.id, account_mask: '4242', asset_class: 'cash', quantity: 20000, avg_cost: 1, last_price: 1 });
    const stInv = getDashboardState(db, { month: '2026-12', asOf: '2026-12-02' });
    const allocSum = round2(stInv.investments.allocation.reduce((s, a) => s + a.value, 0));
    assert.equal(allocSum, 100000); // Reconciles exactly with total_value!
    assert.equal(stInv.investments.allocation.find(a => a.key === 'cash').value, 15000); // Capped to $100k - $85k
    assert.equal(stInv.investments.holdings_unrealized_pnl_pct, round2((10000 / 75000) * 100)); // Cash excluded from cost basis!

    // 4. #48 #1 + #47 #4: Split-leg recurring payment sums siblings, weekly holiday grace advances due_date_in_month, and AT&T sets overdue_date
    const rentRec = createRecurring(db, { merchant: 'Oak Street Rent', expected_amount: 2000, frequency: 'monthly', due_day: 1, category_id: 'housing' });
    const rentTx = createTransaction(db, { date: '2026-12-01', merchant: 'Oak Street Rent', amount: 2000, category_id: 'housing' });
    splitTransaction(db, { id: rentTx.id, splits: [{ amount: 1200, category_id: 'housing', merchant: 'Oak Street Rent (Part 1)' }, { amount: 800, category_id: 'services', merchant: 'Oak Street Rent (Part 2)' }] });

    const ylRec = createRecurring(db, { merchant: 'School Lunch Box', expected_amount: 26, frequency: 'weekly', due_day: 21, next_due_date: '2026-11-28', last_paid_date: '2026-11-21', category_id: 'kids_education' });
    const attRec = createRecurring(db, { merchant: 'AT&T', expected_amount: 95, frequency: 'monthly', due_day: 6, next_due_date: '2026-11-06', last_paid_date: '2026-10-06', category_id: 'bills_utilities' });
    db.prepare('UPDATE recurrings SET price_change_pct = 15 WHERE id = ?').run(attRec.id);

    const stDec = getDashboardState(db, { month: '2026-12', asOf: '2026-12-02' });
    const rentRow = stDec.recurrings.find(r => r.id === rentRec.id);
    assert.equal(rentRow.month_status, 'paid');
    assert.equal(rentRow.matched_tx.amount, 2000); // Summed across split legs!
    const splitChildRow = stDec.transactions.find(t => t.split_parent_id === rentTx.id);
    assert.equal(splitChildRow.split_parent_id, rentTx.id);

    const ylRow = stDec.recurrings.find(r => r.id === ylRec.id);
    assert.equal(ylRow.month_status, 'upcoming'); // 4d <= 7d weekly holiday grace
    assert.equal(ylRow.due_date_in_month, '2026-12-05');
    assert.equal(ylRow.next_due_date, '2026-12-05');
    assert.equal(ylRow.overdue_date, null);

    const attRow = stDec.recurrings.find(r => r.id === attRec.id);
    assert.equal(attRow.month_status, 'overdue');
    assert.equal(attRow.overdue_date, '2026-11-06');
    // Oct 6 AT&T price_hike (57d old > 35d) suppressed in Dec 2026
    assert.equal(stDec.anomalies.some(a => a.type === 'price_hike' && a.recurring_id === attRec.id), false);
  } finally {
    env.cleanup();
  }
});

test('28. #50 Mutations, CSV filter parity, receipt split/unsplit, dev_server OS sandbox & MCP schema alignment', async () => {
  const env = makeTempDb('mut_mcp_50');
  const server = createDevServer(env.dbPath);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const token = server.devToken;
  const authHeaders = { 'Content-Type': 'application/json', 'X-AGY-Token': token };

  try {
    const { db } = env;

    // 1. #47 #3: Unknown category_id rejected cleanly & atomically (no poison rule left behind!)
    const txUnrev = createTransaction(db, { date: '2026-11-10', merchant: 'Uber Ride', amount: 25, category_id: 'other', reviewed: false });
    assert.throws(
      () => addRule(db, { match_pattern: 'uber', category_id: 'nonexistent_cat', apply_existing: true }),
      /Category not found/i
    );
    assert.equal(db.prepare("SELECT COUNT(*) c FROM rules WHERE match_pattern = 'uber'").get().c, 0);
    assert.throws(
      () => recategorizeBatch(db, { ids: [txUnrev.id], category_id: 'nonexistent_cat' }),
      /Category not found/i
    );
    assert.throws(
      () => createRecurring(db, { merchant: 'Bad Cat Bill', expected_amount: 10, category_id: 'nonexistent_cat' }),
      /Category not found/i
    );

    // 2. #47 #10: updateTransaction rejects amount=0; applySingleRule negates positive amount for income; receipt transfers on split & restores on unsplit
    assert.throws(() => updateTransaction(db, { id: txUnrev.id, amount: 0 }), /Non-zero finite amount/i);
    assert.throws(() => updateTransaction(db, { id: txUnrev.id, amount: Number.NaN }), /Non-zero finite amount/i);

    const posInflow = createTransaction(db, { date: '2026-11-11', merchant: 'Bonus Rebate', amount: 150, tx_type: 'regular', category_id: 'other', reviewed: false });
    addRule(db, { match_pattern: 'bonus rebate', tx_type: 'income', apply_existing: true });
    const afterRule = db.prepare('SELECT tx_type, amount FROM transactions WHERE id = ?').get(posInflow.id);
    assert.equal(afterRule.tx_type, 'income');
    assert.equal(afterRule.amount, -150);

    const amzTx = createTransaction(db, { date: '2026-11-18', merchant: 'Amazon', amount: 50, category_id: 'shopping' });
    importOrderReceipts(db, {
      content: 'Amazon.com Order Confirmation\nOrder #111-2222222-3333333\nPlaced on Nov 18, 2026\nItem A - $30.00\nItem B - $20.00\nOrder Total: $50.00',
      auto_match: true,
    });
    const splitRes = splitTransactionFromReceipt(db, { tx_id: amzTx.id });
    const recAfterSplit = db.prepare('SELECT matched_tx_id FROM order_receipts LIMIT 1').get();
    assert.equal(recAfterSplit.matched_tx_id, splitRes.split_ids[0]);
    const stSplit = getDashboardState(db, { month: '2026-11', asOf: '2026-11-20' });
    assert.equal(stSplit.order_receipts[0].is_split, true);
    assert.ok(stSplit.transactions.find(t => t.id === splitRes.split_ids[0]).receipt_summary);
    // Unsplitting restores receipt matched_tx_id back to parent!
    updateTransaction(db, { id: amzTx.id, excluded: false });
    const recAfterUnsplit = db.prepare('SELECT matched_tx_id FROM order_receipts LIMIT 1').get();
    assert.equal(recAfterUnsplit.matched_tx_id, amzTx.id);

    // 3. #46 #8: exportCsvReport applies active search, account_id, tx_type, review_filter, and excluded filters
    const acctX = createAccount(db, { name: 'Card X', institution: 'Chase', account_group: 'credit', balance: 100 });
    createTransaction(db, { date: '2026-11-15', merchant: 'Blue Bottle Coffee', amount: 8, category_id: 'dining', account_id: acctX.id, reviewed: false });
    const exclTx = createTransaction(db, { date: '2026-11-16', merchant: 'Hidden Test Tx', amount: 12, category_id: 'dining', account_id: acctX.id });
    updateTransaction(db, { id: exclTx.id, excluded: true });

    const csvFiltered = exportCsvReport(db, {
      kind: 'transactions',
      month: '2026-11',
      search: 'blue bottle',
      account_id: acctX.id,
      tx_type: 'regular',
      review_filter: 'unreviewed',
      saveToDisk: false,
    });
    assert.equal(csvFiltered.row_count, 1);
    assert.ok(csvFiltered.csv.includes('Blue Bottle Coffee'));
    assert.ok(!csvFiltered.csv.includes('Uber Ride'));

    const csvExcl = exportCsvReport(db, { kind: 'transactions', month: '2026-11', excluded: true, saveToDisk: false });
    assert.equal(csvExcl.row_count, 1);
    assert.ok(csvExcl.csv.includes('Hidden Test Tx'));

    // 4. #47 #2: dev_server app_run_auto_sync never spawns gmail draft when AGY_DEV_ALLOW_OS !== '1'
    await fetch(`${baseUrl}/api/tool/app_update_auto_sync`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ digest_email: 'sandbox@example.com', digest_frequency: 'weekly', auto_send_digest: true, month: '2026-11' }),
    });
    const rSync = await fetch(`${baseUrl}/api/tool/app_run_auto_sync`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ month: '2026-11' }),
    });
    assert.equal(rSync.status, 200);
    const syncState = await rSync.json();
    assert.equal(syncState.last_action_result.digest_draft_queued, false);

    // 5. #47 #8 + #9: MCP stdio accepts frequency='hourly'/'manual' + auto_send_digest & delegates query_transactions
    const mcpProc = spawn(process.execPath, [path.join(PROJECT_ROOT, 'server', 'mcp.mjs')], {
      env: { ...process.env, AGY_COPILOT_DB: env.dbPath },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const responses = [];
    let buf = '';
    mcpProc.stdout.on('data', chunk => {
      buf += chunk.toString('utf8');
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const line of lines) {
        if (line.trim()) {
          try { responses.push(JSON.parse(line)); } catch { /* ignore */ }
        }
      }
    });
    const sendRpc = (msg) => mcpProc.stdin.write(`${JSON.stringify(msg)}\n`);
    const waitForId = async (id, timeoutMs = 5000) => {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        const hit = responses.find(r => r.id === id);
        if (hit) return hit;
        await new Promise(r => setTimeout(r, 40));
      }
      throw new Error(`Timed out waiting for MCP response id=${id}`);
    };

    try {
      sendRpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } } });
      await waitForId(1);
      sendRpc({ jsonrpc: '2.0', method: 'notifications/initialized' });

      sendRpc({
        jsonrpc: '2.0', id: 2, method: 'tools/call',
        params: { name: 'configure_auto_sync', arguments: { frequency: 'hourly', auto_send_digest: false } },
      });
      const rCfg = await waitForId(2);
      assert.ok(!rCfg.result.isError, JSON.stringify(rCfg));
      assert.equal(JSON.parse(rCfg.result.content[0].text).config.frequency, 'hourly');

      sendRpc({
        jsonrpc: '2.0', id: 3, method: 'tools/call',
        params: { name: 'query_transactions', arguments: { month: 'all', search: '%' } },
      });
      const rQ = await waitForId(3);
      assert.ok(!rQ.result.isError, JSON.stringify(rQ));
      assert.equal(JSON.parse(rQ.result.content[0].text).total_matched, 0);

      sendRpc({
        jsonrpc: '2.0', id: 4, method: 'tools/call',
        params: { name: 'app_export_csv', arguments: { kind: 'transactions', month: '2026-11', search: 'blue bottle', save_to_disk: false } },
      });
      const rCsv = await waitForId(4);
      assert.ok(!rCsv.result.isError, JSON.stringify(rCsv));
      assert.equal(rCsv.result.structuredContent.row_count, 1);
    } finally {
      mcpProc.kill();
    }
  } finally {
    await new Promise(resolve => server.close(resolve));
    env.cleanup();
  }
});

test('29. Order-based Mark-to-Market YTD engine: legacy sales, mid-year buys, IPO allocations & live recompute', () => {
  const env = makeTempDb('mtm_ytd');
  try {
    const { db } = env;
    const rh = createAccount(db, { name: 'Robinhood Individual', institution: 'Robinhood', account_group: 'investments', balance: 50000 });
    // Open holdings on 2026-03-15:
    // 1) QQQ: 10 sh bought mid-year @ $500, now $450 (-$500 MTM)
    // 2) NEWIPO: 5 sh IPO Access @ $100, now $120 (+$100 MTM; no 2025-12 price)
    upsertHolding(db, { symbol: 'QQQ', brokerage: 'Robinhood', account_id: rh.id, asset_class: 'etf', quantity: 10, avg_cost: 500, last_price: 450 });
    upsertHolding(db, { symbol: 'NEWIPO', brokerage: 'Robinhood', account_id: rh.id, asset_class: 'equity', quantity: 5, avg_cost: 100, last_price: 120 });

    // Orders in 2026:
    // - Sold 100 sh of LEGACY @ $160 (was $200 on 2025-12-31, even though tax cost basis from 2023 was $50 -> tax gain +$11,000, MTM 2026 loss -$4,000!)
    // - Bought 10 sh of QQQ @ $500
    // - Bought 10 sh of NEWIPO @ $100, sold 10 sh @ $90 (-$100 realized) + 5 IPO Access shares still open (+$100 unrealized) -> net $0
    const res = ingestMarketHistoricals(db, {
      as_of: '2026-03-15',
      sp500_monthly_returns: { '2026-01': 1, '2026-02': -2, '2026-03': -3 },
      holdings_monthly_returns: { '2026-01': 0, '2026-02': 0, '2026-03': 0 },
      mtm_inputs: {
        year: 2026,
        brokerage: 'Robinhood',
        equity_orders: [
          { symbol: 'LEGACY', side: 'sell', cumulative_quantity: 100, average_price: 160, created_at: '2026-02-15T15:00:00Z' },
          { symbol: 'QQQ', side: 'buy', cumulative_quantity: 10, average_price: 500, created_at: '2026-01-20T15:00:00Z' },
          { symbol: 'NEWIPO', side: 'buy', cumulative_quantity: 10, average_price: 100, created_at: '2026-03-02T15:00:00Z' },
          { symbol: 'NEWIPO', side: 'sell', cumulative_quantity: 10, average_price: 90, created_at: '2026-03-05T15:00:00Z' },
        ],
        realized_trades: [
          { symbol: 'LEGACY', realized_gain: 11000, timestamp: '2026-02-15T15:00:00Z' },
          { symbol: 'NEWIPO', realized_gain: -100, timestamp: '2026-03-05T15:00:00Z' },
        ],
        month_end_prices_split: {
          LEGACY: { '2025-12': 200, '2026-01': 190, '2026-02': 160, '2026-03': 155 },
          QQQ: { '2025-12': 480, '2026-01': 490, '2026-02': 470, '2026-03': 450 },
          NEWIPO: { '2026-03': 120 },
        },
        prev_year_end_prices_all: {
          LEGACY: 200,
          QQQ: 480,
        },
      },
    });

    // Exact 2026 MTM: LEGACY (-$4,000) + QQQ (-$500) + NEWIPO (-$100 + $100 = $0) = -$4,500
    assert.equal(res.computed_ytd_pnl, -4500);
    const st = getDashboardState(db, { month: '2026-03', asOf: '2026-03-15' });
    assert.equal(st.investments.realized_pnl.computed, true);
    assert.equal(st.investments.realized_pnl.actual_ytd_gain, -4500);
    assert.equal(st.investments.realized_pnl.ytd_gain, 10900); // Tax realized still tracked separately!
    assert.ok(st.investments.realized_pnl.actual_ytd_twr_pct < 0);

    // Verify zero-cost-basis guard in Plaid holdings ingestion doesn't fabricate fake gains
    const ch = createAccount(db, { name: 'Self-Directed', institution: 'Demo Brokerage', account_group: 'investments', mask: '9001', balance: 10000 });
    ingestChatGPTJson(db, {
      as_of: '2026-03-15',
      accounts: [],
      transactions: [],
      holdings: [
        { institution: 'Demo Brokerage', account_name: 'Self-Directed', mask: '9001', symbol: 'VGT', name: 'Vanguard IT ETF', asset_class: 'etf', quantity: 100, cost_basis: 11000, avg_cost: 110, last_price: 100, market_value: 10000 },
        { institution: 'Demo Brokerage', account_name: 'Self-Directed', mask: '9001', symbol: 'NOBASIS', name: 'Zero Basis Fund', asset_class: 'etf', quantity: 10, cost_basis: null, avg_cost: null, last_price: 100, market_value: 1000 },
      ],
    });
    const st2 = getDashboardState(db, { month: '2026-03', asOf: '2026-03-15' });
    // Only holdings with basis > 0 contribute to unrealized PnL: QQQ(-500) + NEWIPO(+100) + VGT(-1000) = -1400 (NOBASIS excluded!)
    assert.equal(st2.investments.holdings_unrealized_pnl, -1400);

    // Verify fresh Plaid holdings snapshot automatically prunes sold/swapped positions (e.g., VGT -> XLK)
    ingestChatGPTJson(db, {
      as_of: '2026-03-16',
      accounts: [],
      transactions: [],
      holdings: [
        { institution: 'Demo Brokerage', account_name: 'Self-Directed', mask: '9001', symbol: 'XLK', name: 'Tech Select Sector SPDR', asset_class: 'etf', quantity: 50, cost_basis: 9500, avg_cost: 190, last_price: 200, market_value: 10000 },
      ],
    });
    const chSyms = db.prepare('SELECT symbol FROM holdings WHERE account_id = ?').all(ch.id).map(r => r.symbol);
    assert.deepEqual(chSyms, ['XLK']);
  } finally {
    env.cleanup();
  }
});

test('30. Net Worth History 100% cash-flow conservation (lump-sum equity liquidation) & Muse Plaid v2 taxonomy', () => {
  const env = makeTempDb('nw_conservation_muse');
  try {
    const { db } = env;
    const chk = createAccount(db, { name: 'Checking', institution: 'Demo Bank', account_group: 'cash', mask: '1001', balance: 150000 });
    const brok = createAccount(db, { name: 'Brokerage', institution: 'Demo Broker', account_group: 'investments', mask: '2002', balance: 900000 });
    const cc = createAccount(db, { name: 'Credit Card', institution: 'Demo Bank', account_group: 'credit', mask: '3003', balance: 5000 });

    // 2026 lump-sum stock plan liquidation (+$200,000 income in April) + regular spending ($10,000/mo in Apr-May)
    createTransaction(db, { date: '2026-04-24', merchant: 'Employer Stock Plan Liquidation', amount: -200000, tx_type: 'income', account_id: chk.id });
    createTransaction(db, { date: '2026-04-15', merchant: 'Groceries', amount: 10000, tx_type: 'regular', category_id: 'groceries', account_id: cc.id });
    createTransaction(db, { date: '2026-05-15', merchant: 'Groceries', amount: 10000, tx_type: 'regular', category_id: 'groceries', account_id: cc.id });
    // Portfolio returns: 0% flat so net worth delta must equal 100% of net cash flow (+$180,000 from Mar -> May)
    ingestMarketHistoricals(db, {
      as_of: '2026-05-31',
      sp500_monthly_returns: { '2026-03': 0, '2026-04': 0, '2026-05': 0 },
      holdings_monthly_returns: { '2026-03': 0, '2026-04': 0, '2026-05': 0 },
    });

    const st = getDashboardState(db, { month: '2026-05', asOf: '2026-05-31' });
    const mar = st.net_worth_history.find(p => p.month === '2026-03');
    const may = st.net_worth_history.find(p => p.month === '2026-05');
    assert.ok(mar && may, 'Expected Mar and May net worth history points');
    // Ending NW = 150k + 900k - 5k = $1,045,000. Net cash flow in Apr+May = +$180,000 -> Mar NW must be $865,000!
    assert.equal(may.net_worth, 1045000);
    assert.equal(mar.net_worth, 865000);

    // Muse Plaid v2 taxonomy ingestion + cross-source dedup
    const wf = createAccount(db, { name: 'Automated Portfolio', institution: 'Demo Robo', account_group: 'investments', mask: '4004', balance: 25000 });
    const museRes = ingestChatGPTJson(db, {
      as_of: '2026-05-31',
      accounts: [],
      transactions: [
        { date: '2026-05-22', merchant: 'Demo Bistro', amount: 85, account: 'Credit Card', mask: '3003', category: 'FOOD_AND_DRINK_RESTAURANT', pending: true },
        { date: '2026-05-22', merchant: 'VWO - automated transaction - BUY', amount: 50, account: 'Automated Portfolio', mask: '4004', category: 'INVESTMENT_BUY_BUY', pending: false },
        { date: '2026-05-21', merchant: 'VCIT - automated transaction -', amount: -20, account: 'Automated Portfolio', mask: '4004', category: 'INVESTMENT_CASH_DEPOSIT', pending: false },
        { date: '2026-05-21', merchant: 'Payment', amount: -500, account: 'Credit Card', mask: '3003', category: 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT', pending: false },
        { date: '2026-05-21', merchant: 'Employer Payroll', amount: -8000, account: 'Checking', mask: '1001', category: 'INCOME_SALARY', pending: false },
      ],
    }, { txSource: 'muse', syncSource: 'muse-app' });
    assert.equal(museRes.inserted, 5);
    const bistro = db.prepare("SELECT tx_type, category_id FROM transactions WHERE merchant = 'Demo Bistro'").get();
    assert.equal(bistro.tx_type, 'regular');
    assert.equal(bistro.category_id, 'dining');
    const vwo = db.prepare("SELECT tx_type FROM transactions WHERE raw_merchant LIKE 'VWO%'").get();
    assert.equal(vwo.tx_type, 'investment');
    const vcit = db.prepare("SELECT tx_type FROM transactions WHERE raw_merchant LIKE 'VCIT%'").get();
    assert.equal(vcit.tx_type, 'investment');
    const pay = db.prepare("SELECT tx_type FROM transactions WHERE raw_merchant = 'Payment'").get();
    assert.equal(pay.tx_type, 'transfer');
    const sal = db.prepare("SELECT tx_type FROM transactions WHERE raw_merchant = 'Employer Payroll'").get();
    assert.equal(sal.tx_type, 'income');
  } finally {
    env.cleanup();
  }
});
