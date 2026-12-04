import fs from 'node:fs';
import path from 'node:path';
import { getDb, getDataDir, getDashboardState } from './db.mjs';
import {
  ingestChatGPTJson,
  ingestRobinhoodSnapshot,
  isMarketHistoricalsPayload,
  ingestMarketHistoricals,
  buildNotionHubMarkdown,
} from './ingest.mjs';
import { exportCsvReport } from './mutations.mjs';
import { matchOrderReceipts, fetchGmailReceipts } from './receipts.mjs';
import { generateDigest } from './insights.mjs';
import {
  getLaunchAgentStatus,
  installLaunchAgent,
  uninstallLaunchAgent,
  runScheduledSync,
} from './scheduler.mjs';

function isRobinhoodPayload(data, filename = '') {
  if (isMarketHistoricalsPayload(data, filename)) return false;
  return Boolean(
    filename.startsWith('robinhood') ||
    data?.source === 'robinhood-trading-mcp' ||
    data?.brokerage_accounts ||
    data?.credit_transactions ||
    data?.banking_transactions
  );
}

function payloadHasAccounts(data) {
  return Boolean(
    (Array.isArray(data?.accounts) && data.accounts.length > 0) ||
    (Array.isArray(data?.brokerage_accounts) && data.brokerage_accounts.length > 0) ||
    (Array.isArray(data?.bank_accounts) && data.bank_accounts.length > 0) ||
    data?.credit_account
  );
}

function payloadSortRank(data, filename = '') {
  if (isMarketHistoricalsPayload(data, filename)) return 4;
  const hasAccts = payloadHasAccounts(data);
  const isRh = isRobinhoodPayload(data, filename);
  if (hasAccts && !isRh) return 0; // ChatGPT/Plaid accounts first so all tx-only files resolve real account_group
  if (hasAccts && isRh) return 1;  // Robinhood accounts & holdings next
  if (!isRh) return 2;             // ChatGPT tx-only historical files
  return 3;                        // Robinhood tx-only historical files
}

const cmd = process.argv[2] || 'summary';
const db = getDb();

if (cmd === 'ingest-all') {
  const importsDir = path.join(getDataDir(), 'imports');
  const files = fs.existsSync(importsDir) ? fs.readdirSync(importsDir).filter(f => f.endsWith('.json')).sort() : [];
  const parsedEntries = [];
  const parseErrors = [];

  for (const f of files) {
    try {
      const data = JSON.parse(fs.readFileSync(path.join(importsDir, f), 'utf8'));
      parsedEntries.push({ f, data, rank: payloadSortRank(data, f) });
    } catch (err) {
      const msg = String(err?.message || err);
      parseErrors.push({ file: f, error: msg });
      console.error(`[${f}] Failed to parse JSON: ${msg}`);
    }
  }

  // Sort payloads containing accounts/brokerage_accounts FIRST before tx-only historical files
  parsedEntries.sort((a, b) => a.rank - b.rank || a.f.localeCompare(b.f));

  for (const { f, data } of parsedEntries) {
    try {
      const res = isMarketHistoricalsPayload(data, f)
        ? ingestMarketHistoricals(db, data)
        : isRobinhoodPayload(data, f)
          ? ingestRobinhoodSnapshot(db, data)
          : ingestChatGPTJson(db, data);
      console.log(`[${f}]`, JSON.stringify(res));
    } catch (err) {
      const msg = String(err?.message || err);
      parseErrors.push({ file: f, error: msg });
      console.error(`[${f}] Ingestion failed: ${msg}`);
    }
  }
  if (parseErrors.length > 0) {
    console.error(`Completed with ${parseErrors.length} file error(s).`);
    process.exitCode = 1;
  }
  printSummary(db);
} else if (cmd === 'ingest-file') {
  const fp = process.argv[3];
  if (!fp) { console.error('Usage: node server/cli.mjs ingest-file <path.json>'); process.exit(1); }
  let data;
  try {
    data = JSON.parse(fs.readFileSync(fp, 'utf8'));
  } catch (err) {
    console.error(`Failed to parse JSON file "${fp}": ${err?.message || err}`);
    process.exit(1);
  }
  const fname = path.basename(fp);
  const res = isMarketHistoricalsPayload(data, fname)
    ? ingestMarketHistoricals(db, data)
    : isRobinhoodPayload(data, fname)
      ? ingestRobinhoodSnapshot(db, data)
      : ingestChatGPTJson(db, data);
  console.log(JSON.stringify(res, null, 2));
} else if (cmd === 'notion-md') {
  const month = process.argv[3] || null;
  console.log(buildNotionHubMarkdown(db, month));
} else if (cmd === 'digest') {
  const type = process.argv[3] === 'monthly' ? 'monthly' : 'weekly';
  const res = generateDigest(db, { type, saveToDisk: true });
  console.log(res.markdown);
  if (res.saved_paths) console.error('Saved:', JSON.stringify(res.saved_paths));
} else if (cmd === 'anomalies') {
  const st = getDashboardState(db, process.argv[3] ? { month: process.argv[3] } : {});
  console.log(JSON.stringify(st.anomalies.filter(a => !a.dismissed), null, 2));
} else if (cmd === 'match-receipts') {
  const fromGmail = process.argv.includes('--gmail');
  const res = fromGmail ? await fetchGmailReceipts(db) : matchOrderReceipts(db);
  console.log(JSON.stringify(res, null, 2));
} else if (cmd === 'export-csv') {
  const kind = process.argv[3] || 'transactions';
  const month = process.argv[4] || null;
  const res = exportCsvReport(db, { kind, month, saveToDisk: true });
  console.log(JSON.stringify({ ok: res.ok, filename: res.filename, row_count: res.row_count, saved_path: res.saved_path }, null, 2));
} else if (cmd === 'auto-run') {
  const inboxDir = path.join(getDataDir(), 'inbox');
  const res = runScheduledSync(db, { importsInboxDir: inboxDir, saveDigest: true });
  if (res._draftPromise) {
    res.digest_draft = await res._draftPromise;
  }
  console.log(JSON.stringify(res, null, 2));
} else if (cmd === 'schedule-status') {
  console.log(JSON.stringify(await getLaunchAgentStatus(), null, 2));
} else if (cmd === 'schedule-install') {
  console.log(JSON.stringify(await installLaunchAgent(db), null, 2));
} else if (cmd === 'schedule-uninstall') {
  console.log(JSON.stringify(await uninstallLaunchAgent(db), null, 2));
} else {
  printSummary(db, process.argv[3] || null);
}

function printSummary(db, month = null) {
  const st = getDashboardState(db, month ? { month } : {});
  const s = st.summary;
  console.log('\n=== AGY COPILOT LEDGER SUMMARY (v2.0) ===');
  console.log(`As Of:          ${st.as_of} (Viewing ${st.selected_month})`);
  console.log(`Net Worth:      $${s.net_worth.toLocaleString('en-US', { minimumFractionDigits: 2 })}`);
  console.log(`  Cash:         $${s.cash_total.toLocaleString('en-US', { minimumFractionDigits: 2 })}`);
  console.log(`  Investments:  $${s.investments_total.toLocaleString('en-US', { minimumFractionDigits: 2 })}`);
  if (s.manual_assets_total > 0) {
    console.log(`  Manual Assets:$${s.manual_assets_total.toLocaleString('en-US', { minimumFractionDigits: 2 })}`);
  }
  console.log(`  Credit Debt: -$${s.credit_total.toLocaleString('en-US', { minimumFractionDigits: 2 })} (${s.credit_utilization_pct}% util)`);
  if (s.loans_total > 0) {
    console.log(`  Loans:       -$${s.loans_total.toLocaleString('en-US', { minimumFractionDigits: 2 })}`);
  }
  console.log(`Accounts:       ${s.account_count} | Holdings: ${st.holdings.length} | Recurrings: ${st.recurrings.length} | Goals: ${st.goals.length}`);
  console.log(`Total Txs:      ${s.total_tx_count} | To Review: ${s.to_review_count} | Active Alerts: ${s.active_alerts_count}`);
  console.log(`Period (${st.selected_month}): Spent $${s.total_spent.toFixed(2)} / Budget $${s.total_budget.toFixed(2)} | Income $${s.total_income.toFixed(2)} | Savings Rate ${s.savings_rate_pct}%`);
}
