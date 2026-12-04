import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { getDashboardState, getAccountBalanceHistory, searchReimbursementCandidates, queryTransactions } from './db.mjs';

const execFileAsync = promisify(execFile);

function runPbcopy(text, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const child = spawn('pbcopy', [], { stdio: ['pipe', 'ignore', 'pipe'] });
    let stderr = '';
    let settled = false;
    const finish = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve();
    };
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
      finish(new Error('pbcopy timed out'));
    }, timeoutMs);
    child.stderr.on('data', d => { stderr += d.toString('utf8'); });
    child.on('error', err => finish(err));
    child.on('close', code => {
      if (code === 0) finish(null);
      else finish(new Error(stderr.trim() || `pbcopy exited with code ${code}`));
    });
    child.stdin.on('error', () => { /* ignore EPIPE */ });
    child.stdin.end(String(text ?? ''), 'utf8');
  });
}
import {
  reviewTransaction,
  reviewBatch,
  recategorizeBatch,
  createTransaction,
  updateTransaction,
  splitTransaction,
  splitTransactionFromReceipt,
  linkReimbursement,
  unlinkReimbursement,
  createCategory,
  updateCategory,
  deleteCategory,
  updateCategoryBudget,
  addRule,
  updateRule,
  deleteRule,
  reapplyAllRules,
  createRecurring,
  updateRecurring,
  skipRecurringMonth,
  deleteRecurring,
  toggleRecurring,
  createAccount,
  updateAccount,
  deleteAccount,
  upsertHolding,
  deleteHolding,
  createGoal,
  updateGoal,
  contributeGoal,
  deleteGoal,
  dismissAlert,
  restoreAlerts,
  importPayload,
  importOrderReceipts,
  matchOrderReceipts,
  linkReceiptToTransaction,
  deleteOrderReceipt,
  fetchGmailReceipts,
  exportCsvReport,
} from './mutations.mjs';
import { generateDigest, createDigestGmailDraft } from './insights.mjs';
import {
  updateAutoSyncConfig,
  getLaunchAgentStatus,
  installLaunchAgent,
  uninstallLaunchAgent,
  runScheduledSync,
} from './scheduler.mjs';

function stateOpts(args = {}) {
  return {
    ...(args.month ? { month: args.month } : {}),
    ...(args.start_date ? { startDate: args.start_date } : {}),
    ...(args.end_date ? { endDate: args.end_date } : {}),
    ...(args.as_of ? { asOf: args.as_of } : {}),
    ...(args.tag ? { tag: args.tag } : {}),
  };
}

/**
 * Shared async dispatcher for all app_* tools used by both MCP Server and local dev server.
 * Returns { state?, data?, isRaw? } where isRaw=true means return data directly rather than full DashboardState.
 */
export async function dispatchAppTool(db, toolName, args = {}, opts = {}) {
  // Non-state utility tools
  if (toolName === 'app_clipboard_copy') {
    await runPbcopy(String(args.text ?? ''), 5000);
    return { isRaw: true, data: { ok: true } };
  }
  if (toolName === 'app_clipboard_paste') {
    const { stdout } = await execFileAsync('pbpaste', [], {
      encoding: 'utf8',
      timeout: 5000,
      maxBuffer: 8 * 1024 * 1024,
    });
    return { isRaw: true, data: { ok: true, text: String(stdout || '') } };
  }
  if (toolName === 'app_get_account_history') {
    const history = getAccountBalanceHistory(db, args.account_id);
    const txs = db.prepare(`
      SELECT id, date, merchant, amount, tx_type, category_id, pending, reviewed
      FROM transactions
      WHERE excluded = 0 AND account_id = ?
      ORDER BY date DESC, id DESC
      LIMIT 30
    `).all(args.account_id);
    return { isRaw: true, data: { ok: true, account_id: args.account_id, history, recent_transactions: txs } };
  }
  if (toolName === 'app_generate_digest') {
    const digest = generateDigest(db, {
      type: args.type || 'weekly',
      month: args.month && !['30d', 'all', 'custom'].includes(args.month) ? args.month : null,
      saveToDisk: Boolean(args.save_to_disk),
    });
    return { isRaw: true, data: digest };
  }
  if (toolName === 'app_create_digest_draft') {
    const res = await createDigestGmailDraft(db, {
      to: args.to,
      type: args.type || 'weekly',
      month: args.month && !['30d', 'all', 'custom'].includes(args.month) ? args.month : null,
    });
    return { isRaw: true, data: res };
  }
  if (toolName === 'app_export_csv') {
    const res = exportCsvReport(db, {
      kind: args.kind || 'transactions',
      month: args.month || null,
      start_date: args.start_date || null,
      end_date: args.end_date || null,
      tag: args.tag || null,
      category_id: args.category_id || null,
      search: args.search || null,
      account_id: args.account_id || null,
      tx_type: args.tx_type || null,
      review_filter: args.review_filter || null,
      excluded: Boolean(args.excluded),
      saveToDisk: args.save_to_disk !== false,
    });
    return { isRaw: true, data: res };
  }
  if (toolName === 'app_scheduler_status') {
    return { isRaw: true, data: await getLaunchAgentStatus() };
  }
  if (toolName === 'app_search_pair_candidates') {
    return {
      isRaw: true,
      data: searchReimbursementCandidates(db, {
        tx_id: args.tx_id,
        query: args.query || '',
        limit: args.limit || 80,
      }),
    };
  }
  if (toolName === 'app_query_transactions') {
    return {
      isRaw: true,
      data: queryTransactions(db, args),
    };
  }

  // State-returning tools
  if (toolName === 'app_get_state') {
    return { isRaw: false, state: getDashboardState(db, stateOpts(args)) };
  }

  let extra = null;
  switch (toolName) {
    case 'app_review_transaction':
      reviewTransaction(db, args);
      break;
    case 'app_review_batch':
      reviewBatch(db, args);
      break;
    case 'app_recategorize_batch':
      extra = recategorizeBatch(db, args);
      break;
    case 'app_create_transaction':
      extra = createTransaction(db, args);
      break;
    case 'app_update_transaction':
      extra = updateTransaction(db, args);
      break;
    case 'app_split_transaction':
      extra = splitTransaction(db, args);
      break;
    case 'app_split_from_receipt':
      extra = splitTransactionFromReceipt(db, args);
      break;
    case 'app_link_reimbursement':
      extra = linkReimbursement(db, args);
      break;
    case 'app_unlink_reimbursement':
      extra = unlinkReimbursement(db, args);
      break;
    case 'app_create_category':
      extra = createCategory(db, args);
      break;
    case 'app_update_category':
      extra = updateCategory(db, args);
      break;
    case 'app_delete_category':
      extra = deleteCategory(db, args);
      break;
    case 'app_update_budget':
      updateCategoryBudget(db, args);
      break;
    case 'app_add_rule':
      extra = addRule(db, args);
      break;
    case 'app_update_rule':
      extra = updateRule(db, args);
      break;
    case 'app_delete_rule':
      deleteRule(db, args);
      break;
    case 'app_reapply_rules':
      extra = { ok: true, changed: reapplyAllRules(db) };
      break;
    case 'app_create_recurring':
      extra = createRecurring(db, args);
      break;
    case 'app_update_recurring':
      extra = updateRecurring(db, args);
      break;
    case 'app_skip_recurring_month':
      extra = skipRecurringMonth(db, args);
      break;
    case 'app_delete_recurring':
      deleteRecurring(db, args);
      break;
    case 'app_toggle_recurring':
      toggleRecurring(db, args);
      break;
    case 'app_create_account':
      extra = createAccount(db, args);
      break;
    case 'app_update_account':
      extra = updateAccount(db, args);
      break;
    case 'app_delete_account':
      extra = deleteAccount(db, args);
      break;
    case 'app_upsert_holding':
      extra = upsertHolding(db, args);
      break;
    case 'app_delete_holding':
      deleteHolding(db, args);
      break;
    case 'app_create_goal':
      extra = createGoal(db, args);
      break;
    case 'app_update_goal':
      extra = updateGoal(db, args);
      break;
    case 'app_contribute_goal':
      extra = contributeGoal(db, args);
      break;
    case 'app_delete_goal':
      deleteGoal(db, args);
      break;
    case 'app_dismiss_alert':
      dismissAlert(db, args);
      break;
    case 'app_restore_alerts':
      restoreAlerts(db);
      break;
    case 'app_import_data':
      extra = importPayload(db, args);
      break;
    case 'app_import_receipts':
      extra = importOrderReceipts(db, args);
      break;
    case 'app_match_receipts':
      extra = matchOrderReceipts(db, args);
      break;
    case 'app_link_receipt':
      extra = linkReceiptToTransaction(db, args);
      break;
    case 'app_delete_receipt':
      deleteOrderReceipt(db, args);
      break;
    case 'app_fetch_gmail_receipts':
      extra = await fetchGmailReceipts(db, args);
      break;
    case 'app_update_auto_sync':
      extra = updateAutoSyncConfig(db, args);
      break;
    case 'app_install_scheduler':
      extra = await installLaunchAgent(db);
      break;
    case 'app_uninstall_scheduler':
      extra = await uninstallLaunchAgent(db);
      break;
    case 'app_run_auto_sync': {
      const allowOsExec = opts.allowOsExec !== false;
      extra = runScheduledSync(db, { saveDigest: true, createDraft: allowOsExec, allowOsExec });
      if (extra?._draftPromise) {
        extra.digest_draft_result = await extra._draftPromise;
      }
      break;
    }
    default:
      throw new Error(`Unknown tool: ${toolName}`);
  }

  const nextState = getDashboardState(db, stateOpts(args));
  if (extra) nextState.last_action_result = extra;
  if (toolName === 'app_import_data' && extra) nextState.last_import_result = extra;
  return { isRaw: false, state: nextState, extra };
}
