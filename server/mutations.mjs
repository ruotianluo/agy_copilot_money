import fs from 'node:fs';
import path from 'node:path';
import {
  uid,
  round2,
  getMeta,
  setMeta,
  getTodayIso,
  getDataDir,
  withTransaction,
  safeParseJson,
  getDashboardState,
  queryTransactions,
} from './db.mjs';
import {
  ingestChatGPTJson,
  ingestRobinhoodSnapshot,
  ingestCsvText,
  reapplyAllRules,
  detectAndUpsertRecurrings,
  ruleMatchesTransaction,
  recordAccountHistorySnapshot,
  recordNetWorthSnapshot,
  computeNextDueDate,
} from './ingest.mjs';
import {
  importOrderReceipts,
  matchOrderReceipts,
  linkReceiptToTransaction,
  deleteOrderReceipt,
  buildSplitsFromReceipt,
  fetchGmailReceipts,
} from './receipts.mjs';

const VALID_TX_TYPES = new Set(['regular', 'income', 'transfer', 'investment']);
const VALID_ACCOUNT_GROUPS = new Set(['cash', 'investments', 'real_estate', 'vehicles', 'other_assets', 'credit', 'loans']);
const SIGNED_BALANCE_GROUPS = new Set(['cash', 'credit']);
const VALID_RULE_DIRECTIONS = new Set(['any', 'outflow', 'inflow']);
const VALID_RULE_MATCH_FIELDS = new Set(['merchant', 'raw_merchant', 'notes', 'any']);

function safeNum(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function validateIsoDate(val, fieldName = 'date') {
  const s = String(val || '').slice(0, 10);
  if (!/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(s)) {
    throw new Error(`Invalid ${fieldName} "${val}" (expected YYYY-MM-DD)`);
  }
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== m || dt.getUTCDate() !== d) {
    throw new Error(`Invalid calendar ${fieldName} "${s}"`);
  }
  return s;
}

function validateTxType(txType) {
  const t = String(txType || '');
  if (!VALID_TX_TYPES.has(t)) {
    throw new Error(`Invalid tx_type "${txType}" (expected regular, income, transfer, or investment)`);
  }
  return t;
}

function assertCategoryExists(db, categoryId) {
  if (categoryId === null || categoryId === undefined || categoryId === '') return;
  const cid = String(categoryId).trim();
  if (!cid) return;
  const row = db.prepare('SELECT id FROM categories WHERE id = ?').get(cid);
  if (!row) {
    throw new Error(`Category not found: "${cid}"`);
  }
}

function isValidReimbursementSource(tx) {
  return tx.excluded === 0 && (tx.tx_type === 'income' || (tx.tx_type !== 'investment' && Number(tx.amount) < 0));
}

function reconcileReimbursementLinks(db, txId, nextTx, now) {
  // 1. If this transaction is no longer an active positive regular expense, detach any reimbursements pointing to it;
  //    otherwise clamp linked reimbursement_amounts so total reimbursed never exceeds the expense's amount (no negative net_amount).
  if (nextTx.excluded === 1 || nextTx.tx_type !== 'regular' || Number(nextTx.amount) <= 0) {
    db.prepare('UPDATE transactions SET reimburses_tx_id = NULL, reimbursement_amount = 0, updated_at = ? WHERE reimburses_tx_id = ?')
      .run(now, txId);
  } else {
    const linkedRows = db.prepare(`
      SELECT id, amount, reimbursement_amount
      FROM transactions
      WHERE excluded = 0 AND reimburses_tx_id = ?
      ORDER BY date ASC, id ASC
    `).all(txId);
    if (linkedRows.length > 0) {
      let remainingCap = round2(Number(nextTx.amount));
      for (const r of linkedRows) {
        const curOffset = round2(Number(r.reimbursement_amount || 0) > 0 ? Number(r.reimbursement_amount) : Math.abs(Number(r.amount || 0)));
        if (remainingCap <= 0) {
          db.prepare('UPDATE transactions SET reimburses_tx_id = NULL, reimbursement_amount = 0, updated_at = ? WHERE id = ?')
            .run(now, r.id);
        } else if (curOffset > remainingCap) {
          db.prepare('UPDATE transactions SET reimbursement_amount = ?, updated_at = ? WHERE id = ?')
            .run(remainingCap, now, r.id);
          remainingCap = 0;
        } else {
          remainingCap = round2(remainingCap - curOffset);
        }
      }
    }
  }
  // 2. If this transaction itself reimburses another expense, ensure it remains a valid reimbursement and clamp offset
  if (nextTx.reimburses_tx_id) {
    if (!isValidReimbursementSource(nextTx)) {
      db.prepare('UPDATE transactions SET reimburses_tx_id = NULL, reimbursement_amount = 0, updated_at = ? WHERE id = ?')
        .run(now, txId);
    } else {
      const maxAmt = round2(Math.abs(Number(nextTx.amount || 0)));
      const curOffset = round2(Number(nextTx.reimbursement_amount || 0));
      if (maxAmt <= 0) {
        db.prepare('UPDATE transactions SET reimburses_tx_id = NULL, reimbursement_amount = 0, updated_at = ? WHERE id = ?')
          .run(now, txId);
      } else if (curOffset > maxAmt) {
        db.prepare('UPDATE transactions SET reimbursement_amount = ?, updated_at = ? WHERE id = ?')
          .run(maxAmt, now, txId);
      }
    }
  }
}

export function reviewTransaction(db, { id, reviewed = true }) {
  const now = new Date().toISOString();
  db.prepare('UPDATE transactions SET reviewed = ?, updated_at = ? WHERE id = ?').run(reviewed ? 1 : 0, now, id);
  return { ok: true, id, reviewed: Boolean(reviewed) };
}

export function reviewBatch(db, { ids }) {
  return withTransaction(db, () => {
    const now = new Date().toISOString();
    const stmt = db.prepare('UPDATE transactions SET reviewed = 1, updated_at = ? WHERE id = ?');
    let count = 0;
    for (const id of ids || []) {
      const r = stmt.run(now, id);
      if (r.changes > 0) count++;
    }
    return { ok: true, reviewed_count: count };
  });
}

export function recategorizeBatch(db, { ids, category_id, tx_type, create_rules = false }) {
  if (tx_type !== undefined && tx_type !== null) validateTxType(tx_type);
  if (category_id !== undefined && category_id !== null && category_id !== '') {
    assertCategoryExists(db, category_id);
  }
  return withTransaction(db, () => {
    const now = new Date().toISOString();
    const sel = db.prepare('SELECT * FROM transactions WHERE id = ?');
    const upd = db.prepare(`
      UPDATE transactions
      SET category_id = COALESCE(?, category_id),
          tx_type = COALESCE(?, tx_type),
          amount = ?,
          reviewed = 1,
          updated_at = ?
      WHERE id = ?
    `);
    let count = 0;
    let rulesCreated = 0;
    let shouldRefreshRecurrings = false;
    const seenPatterns = new Set();

    for (const id of ids || []) {
      const tx = sel.get(id);
      if (!tx) continue;
      const nextType = tx_type || tx.tx_type;
      let nextAmount = Number(tx.amount);
      if (nextType === 'income' && nextAmount > 0) {
        nextAmount = round2(-nextAmount);
      } else if (tx.tx_type === 'income' && nextType === 'regular' && nextAmount < 0) {
        nextAmount = round2(Math.abs(nextAmount));
      }
      upd.run(category_id || null, tx_type || null, nextAmount, now, id);
      reconcileReimbursementLinks(db, id, {
        excluded: tx.excluded,
        tx_type: nextType,
        amount: nextAmount,
        reimburses_tx_id: tx.reimburses_tx_id,
        reimbursement_amount: tx.reimbursement_amount,
      }, now);
      count++;
      if (create_rules && tx.raw_merchant) {
        const pat = tx.raw_merchant.trim().slice(0, 32);
        const key = pat.toLowerCase();
        if (pat && !seenPatterns.has(key)) {
          seenPatterns.add(key);
          const markRec = Boolean(tx.is_recurring);
          if (markRec) shouldRefreshRecurrings = true;
          addRule(db, {
            match_pattern: pat,
            rename_to: tx.merchant,
            category_id: category_id || tx.category_id,
            tx_type: nextType,
            mark_recurring: markRec,
            apply_existing: true,
            _skip_recurring_detect: true,
          });
          rulesCreated++;
        }
      }
    }
    if (shouldRefreshRecurrings) {
      detectAndUpsertRecurrings(db);
    }
    return { ok: true, updated_count: count, rules_created: rulesCreated };
  });
}

export function createTransaction(db, params) {
  const merchant = String(params.merchant || '').trim();
  if (!merchant) throw new Error('merchant is required');
  const date = validateIsoDate(params.date !== undefined ? params.date : getTodayIso(), 'date');
  const rawAmt = Number(params.amount);
  if (!Number.isFinite(rawAmt) || rawAmt === 0) throw new Error('Non-zero finite amount is required');

  const txType = validateTxType(params.tx_type || 'regular');
  // Normalize sign: regular outflow = positive, regular refund = negative, income = negative
  let amount = round2(rawAmt);
  if (txType === 'income' && amount > 0) amount = -amount;

  let acct = null;
  if (params.account_id) {
    acct = db.prepare('SELECT * FROM accounts WHERE id = ?').get(params.account_id);
  }
  const accountName = acct?.name || String(params.account_name || 'Manual / Cash Wallet').trim();
  const accountMask = acct?.mask || '';
  const requestedCat = params.category_id || 'other';
  const catExists = db.prepare('SELECT id FROM categories WHERE id = ?').get(requestedCat);
  const categoryId = catExists ? requestedCat : 'other';
  const notes = String(params.notes || '').trim();
  const tags = JSON.stringify(Array.isArray(params.tags) ? params.tags.map(s => String(s).trim()).filter(Boolean) : []);
  const reviewed = params.reviewed !== undefined ? (params.reviewed ? 1 : 0) : 1;
  const isRecurring = params.is_recurring ? 1 : 0;
  const now = new Date().toISOString();
  const id = uid('txm');

  db.prepare(`
    INSERT INTO transactions (
      id, external_id, fingerprint, date, datetime, raw_merchant, merchant, amount, currency,
      account_id, account_name, account_mask, tx_type, category_id, original_category,
      pending, reviewed, is_recurring, excluded, notes, tags, is_manual, source, created_at, updated_at
    ) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, 'USD', ?, ?, ?, ?, ?, 'manual', 0, ?, ?, 0, ?, ?, 1, 'manual', ?, ?)
  `).run(
    id,
    `manual_${id}`,
    date,
    `${date}T12:00:00Z`,
    merchant,
    merchant,
    amount,
    acct?.id || null,
    accountName,
    accountMask,
    txType,
    categoryId,
    reviewed,
    isRecurring,
    notes,
    tags,
    now,
    now
  );

  if (isRecurring) detectAndUpsertRecurrings(db);
  return { ok: true, id };
}

export function updateTransaction(db, params) {
  return withTransaction(db, () => {
    const { id, merchant, category_id, tx_type, notes, tags, reviewed, is_recurring, excluded, amount, date } = params;
    const existing = db.prepare('SELECT * FROM transactions WHERE id = ?').get(id);
    if (!existing) throw new Error(`Transaction not found: ${id}`);

    const now = new Date().toISOString();
    const nextMerchant = merchant !== undefined ? String(merchant).trim() || existing.merchant : existing.merchant;
    let nextCat = existing.category_id;
    if (category_id !== undefined) {
      const catRow = db.prepare('SELECT id FROM categories WHERE id = ?').get(category_id);
      nextCat = catRow ? category_id : (existing.category_id || 'other');
    }
    const nextType = tx_type !== undefined ? validateTxType(tx_type) : existing.tx_type;
    const nextNotes = notes !== undefined ? String(notes) : existing.notes;
    const nextTags = tags !== undefined ? JSON.stringify(Array.isArray(tags) ? tags : []) : existing.tags;
    const nextReviewed = reviewed !== undefined ? (reviewed ? 1 : 0) : existing.reviewed;
    const nextRec = is_recurring !== undefined ? (is_recurring ? 1 : 0) : existing.is_recurring;
    const nextExcl = excluded !== undefined ? (excluded ? 1 : 0) : existing.excluded;
    let nextAmount = existing.amount;
    if (amount !== undefined) {
      const parsedAmt = Number(amount);
      if (!Number.isFinite(parsedAmt) || parsedAmt === 0) {
        throw new Error('Non-zero finite amount is required');
      }
      nextAmount = round2(parsedAmt);
    }
    if (nextType === 'income' && nextAmount > 0) {
      nextAmount = round2(-nextAmount);
    } else if (amount === undefined && existing.tx_type === 'income' && nextType === 'regular' && nextAmount < 0) {
      nextAmount = round2(Math.abs(nextAmount));
    }
    const nextDate = date !== undefined ? validateIsoDate(date, 'date') : existing.date;

    // Prevent split-parent un-exclude double-counting: atomically remove split children (unsplit) and restore receipt linkage
    let unsplitCount = 0;
    let restoredReceiptId = existing.receipt_id || null;
    if (existing.excluded === 1 && nextExcl === 0) {
      const splitChildren = db.prepare('SELECT id, receipt_id FROM transactions WHERE split_parent_id = ?').all(id);
      if (splitChildren.length > 0) {
        const childIds = splitChildren.map(c => c.id);
        const placeholders = childIds.map(() => '?').join(',');
        // Restore any order_receipts matched to split children back to the parent BEFORE deleting children (ON DELETE SET NULL)
        const childReceipt = db.prepare(`SELECT id FROM order_receipts WHERE matched_tx_id IN (${placeholders}) LIMIT 1`).get(...childIds);
        if (childReceipt) {
          db.prepare(`UPDATE order_receipts SET matched_tx_id = ?, status = 'matched', updated_at = ? WHERE matched_tx_id IN (${placeholders})`)
            .run(id, now, ...childIds);
          restoredReceiptId = restoredReceiptId || childReceipt.id;
        } else {
          const anyChildReceiptId = splitChildren.find(c => c.receipt_id)?.receipt_id || null;
          if (anyChildReceiptId) restoredReceiptId = restoredReceiptId || anyChildReceiptId;
        }
        db.prepare(`UPDATE transactions SET reimburses_tx_id = NULL, reimbursement_amount = 0, updated_at = ? WHERE reimburses_tx_id IN (${placeholders})`)
          .run(now, ...childIds);
        db.prepare('DELETE FROM transactions WHERE split_parent_id = ?').run(id);
        unsplitCount = splitChildren.length;
      }
    }

    db.prepare(`
      UPDATE transactions
      SET merchant = ?, category_id = ?, tx_type = ?, notes = ?, tags = ?, reviewed = ?, is_recurring = ?, excluded = ?, amount = ?, date = ?, receipt_id = ?, updated_at = ?
      WHERE id = ?
    `).run(nextMerchant, nextCat, nextType, nextNotes, nextTags, nextReviewed, nextRec, nextExcl, nextAmount, nextDate, restoredReceiptId, now, id);

    reconcileReimbursementLinks(db, id, {
      excluded: nextExcl,
      tx_type: nextType,
      amount: nextAmount,
      reimburses_tx_id: existing.reimburses_tx_id,
      reimbursement_amount: existing.reimbursement_amount,
    }, now);

    if (is_recurring !== undefined) detectAndUpsertRecurrings(db);
    return unsplitCount > 0 ? { ok: true, id, unsplit_count: unsplitCount } : { ok: true, id };
  });
}

export function splitTransaction(db, { id, splits }) {
  return withTransaction(db, () => {
    const parent = db.prepare('SELECT * FROM transactions WHERE id = ?').get(id);
    if (!parent) throw new Error(`Transaction not found: ${id}`);
    if (parent.excluded === 1) {
      throw new Error(`Transaction ${id} is already excluded or split`);
    }
    const existingChild = db.prepare('SELECT 1 FROM transactions WHERE split_parent_id = ? LIMIT 1').get(id);
    if (existingChild) {
      throw new Error(`Transaction ${id} has already been split`);
    }
    if (!Array.isArray(splits) || splits.length < 2) {
      throw new Error('Split requires at least 2 parts');
    }

    const parentAmt = Number(parent.amount);
    if (!Number.isFinite(parentAmt) || parentAmt === 0) {
      throw new Error('Cannot split a zero-amount transaction');
    }
    const parentSign = Math.sign(parentAmt);
    const validCatIds = new Set(db.prepare('SELECT id FROM categories').all().map(c => c.id));
    const fallbackCat = validCatIds.has(parent.category_id) ? parent.category_id : 'other';

    const normalizedSplits = splits.map((p, idx) => {
      const amt = round2(Number(p?.amount));
      if (!Number.isFinite(amt) || amt === 0 || Math.sign(amt) !== parentSign) {
        throw new Error(`Split part #${idx + 1} must be a non-zero finite amount with the same sign as the parent transaction`);
      }
      const cid = p?.category_id && validCatIds.has(p.category_id) ? p.category_id : fallbackCat;
      return {
        amount: amt,
        category_id: cid,
        merchant: p?.merchant ? String(p.merchant).trim() : `${parent.merchant} (Split ${idx + 1})`,
        notes: p?.notes !== undefined ? String(p.notes) : (parent.notes || ''),
      };
    });

    const sum = round2(normalizedSplits.reduce((s, p) => s + p.amount, 0));
    if (Math.abs(sum - parentAmt) > 0.02) {
      throw new Error(`Split sum ($${sum}) must equal original amount ($${parentAmt})`);
    }

    const now = new Date().toISOString();
    const matchedReceipt = db.prepare('SELECT id FROM order_receipts WHERE matched_tx_id = ? LIMIT 1').get(id);
    const parentReceiptId = parent.receipt_id || matchedReceipt?.id || null;

    db.prepare('UPDATE transactions SET excluded = 1, reviewed = 1, updated_at = ? WHERE id = ?').run(now, id);
    // Detach any reimbursements paired to or from the now-excluded parent
    db.prepare('UPDATE transactions SET reimburses_tx_id = NULL, reimbursement_amount = 0, updated_at = ? WHERE reimburses_tx_id = ?').run(now, id);
    db.prepare('UPDATE transactions SET reimburses_tx_id = NULL, reimbursement_amount = 0, updated_at = ? WHERE id = ?').run(now, id);

    const ins = db.prepare(`
      INSERT INTO transactions (
        id, external_id, fingerprint, date, datetime, raw_merchant, merchant, amount, currency,
        account_id, account_name, account_mask, tx_type, category_id, original_category,
        pending, reviewed, is_recurring, excluded, notes, tags, split_parent_id, receipt_id, source, created_at, updated_at
      ) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, 0, ?, ?, ?, ?, ?, ?, ?)
    `);

    const createdIds = [];
    for (let i = 0; i < normalizedSplits.length; i++) {
      const sp = normalizedSplits[i];
      const cid = uid('txs');
      ins.run(
        cid,
        `${parent.fingerprint || parent.id}_s${i + 1}`,
        parent.date,
        parent.datetime,
        parent.raw_merchant,
        sp.merchant,
        sp.amount,
        parent.currency,
        parent.account_id,
        parent.account_name,
        parent.account_mask,
        parent.tx_type,
        sp.category_id,
        parent.original_category,
        parent.pending,
        sp.notes,
        parent.tags || '[]',
        parent.id,
        parentReceiptId,
        parent.source,
        now,
        now
      );
      createdIds.push(cid);
    }

    // Transfer matched order receipt(s) from excluded parent to first active split child so receipts stay linked to active ledger rows
    if (createdIds.length > 0 && matchedReceipt) {
      db.prepare('UPDATE order_receipts SET matched_tx_id = ?, updated_at = ? WHERE matched_tx_id = ?')
        .run(createdIds[0], now, id);
    }
    return { ok: true, parent_id: id, split_ids: createdIds };
  });
}

export function splitTransactionFromReceipt(db, { receipt_id, tx_id }) {
  const plan = buildSplitsFromReceipt(db, { receipt_id, tx_id });
  const res = splitTransaction(db, { id: plan.tx_id, splits: plan.splits });
  return { ...res, receipt_id: plan.receipt_id, splits: plan.splits };
}

/**
 * AA Reimbursement / Expense Offset Pairing
 */
export function linkReimbursement(db, { reimbursement_tx_id, expense_tx_id, amount = null }) {
  return withTransaction(db, () => {
    if (!reimbursement_tx_id || !expense_tx_id) throw new Error('reimbursement_tx_id and expense_tx_id are required');
    if (reimbursement_tx_id === expense_tx_id) throw new Error('Cannot link a transaction to itself');
    const reimb = db.prepare('SELECT * FROM transactions WHERE id = ? AND excluded = 0').get(reimbursement_tx_id);
    const exp = db.prepare('SELECT * FROM transactions WHERE id = ? AND excluded = 0').get(expense_tx_id);
    if (!reimb) throw new Error(`Reimbursement transaction not found: ${reimbursement_tx_id}`);
    if (!exp) throw new Error(`Expense transaction not found: ${expense_tx_id}`);
    if (exp.tx_type !== 'regular' || Number(exp.amount) <= 0) {
      throw new Error('Target expense transaction must be a positive regular spending charge');
    }
    if (!isValidReimbursementSource(reimb)) {
      throw new Error('Reimbursement transaction must be an income or negative non-investment refund/credit');
    }

    const existingRow = db.prepare(`
      SELECT COALESCE(SUM(CASE WHEN reimbursement_amount > 0 THEN reimbursement_amount ELSE ABS(amount) END), 0) AS total
      FROM transactions
      WHERE excluded = 0 AND reimburses_tx_id = ? AND id != ?
    `).get(expense_tx_id, reimbursement_tx_id);
    const existingReimbursed = round2(Number(existingRow?.total || 0));
    const remaining = Math.max(0, round2(Number(exp.amount) - existingReimbursed));
    if (remaining <= 0) {
      throw new Error(`Expense transaction ${expense_tx_id} is already fully reimbursed`);
    }

    const maxReimb = round2(Math.abs(Number(reimb.amount || 0)));
    let requested = maxReimb;
    if (amount !== null && amount !== undefined) {
      const numAmt = Number(amount);
      if (!Number.isFinite(numAmt) || numAmt <= 0) {
        throw new Error('Reimbursement amount must be a positive finite number');
      }
      requested = round2(numAmt);
    }

    const offsetAmt = round2(Math.min(requested, maxReimb, remaining));
    if (offsetAmt <= 0) {
      throw new Error('Reimbursement offset amount must be positive');
    }

    const now = new Date().toISOString();
    db.prepare(`
      UPDATE transactions
      SET reimburses_tx_id = ?, reimbursement_amount = ?, reviewed = 1, updated_at = ?
      WHERE id = ?
    `).run(expense_tx_id, offsetAmt, now, reimbursement_tx_id);

    return { ok: true, reimbursement_tx_id, expense_tx_id, offset_amount: offsetAmt };
  });
}

export function unlinkReimbursement(db, { reimbursement_tx_id }) {
  const now = new Date().toISOString();
  db.prepare('UPDATE transactions SET reimburses_tx_id = NULL, reimbursement_amount = 0, updated_at = ? WHERE id = ?')
    .run(now, reimbursement_tx_id);
  return { ok: true, reimbursement_tx_id };
}

// ==================== CATEGORIES CRUD ====================

function normalizeYearMonth(v) {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  if (!s) return null;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(s)) {
    throw new Error(`Invalid rollover_start_month "${s}" (expected YYYY-MM)`);
  }
  const year = Number(s.slice(0, 4));
  if (year < 1970 || year > 2100) {
    throw new Error(`Invalid rollover_start_month "${s}" (year must be between 1970 and 2100)`);
  }
  return s;
}

export function createCategory(db, params) {
  const name = String(params.name || '').trim();
  if (!name) throw new Error('Category name is required');
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 28) || 'cat';
  const exists = db.prepare('SELECT id FROM categories WHERE id = ?').get(slug);
  const id = exists ? `${slug}_${uid('c').slice(-4)}` : slug;
  const emoji = String(params.emoji || '🏷️').trim();
  const color = String(params.color || '#38BDF8').trim();
  const parentGroup = String(params.parent_group || 'Lifestyle').trim();
  const monthlyBudget = round2(Math.max(0, safeNum(params.monthly_budget, 0)));
  const rolloverEnabled = params.rollover_enabled ? 1 : 0;
  const rolloverBalance = round2(safeNum(params.rollover_balance, 0));
  const excludeFromBudget = params.exclude_from_budget ? 1 : 0;
  const isHidden = params.is_hidden ? 1 : 0;
  const rolloverStartMonth = normalizeYearMonth(params.rollover_start_month);
  const maxOrder = db.prepare('SELECT MAX(sort_order) AS m FROM categories').get()?.m || 14;

  db.prepare(`
    INSERT INTO categories (
      id, name, emoji, color, parent_group, monthly_budget, rollover_enabled, rollover_balance,
      sort_order, is_hidden, exclude_from_budget, rollover_start_month
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, name, emoji, color, parentGroup, monthlyBudget, rolloverEnabled, rolloverBalance, maxOrder + 1, isHidden, excludeFromBudget, rolloverStartMonth);

  return { ok: true, id };
}

export function updateCategory(db, params) {
  const { id } = params;
  const existing = db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
  if (!existing) throw new Error(`Category not found: ${id}`);

  const name = params.name !== undefined ? String(params.name).trim() || existing.name : existing.name;
  const emoji = params.emoji !== undefined ? String(params.emoji).trim() || existing.emoji : existing.emoji;
  const color = params.color !== undefined ? String(params.color).trim() || existing.color : existing.color;
  const parentGroup = params.parent_group !== undefined ? String(params.parent_group).trim() || existing.parent_group : existing.parent_group;
  const monthlyBudget = params.monthly_budget !== undefined ? round2(Math.max(0, safeNum(params.monthly_budget, existing.monthly_budget))) : existing.monthly_budget;
  const rolloverEnabled = params.rollover_enabled !== undefined ? (params.rollover_enabled ? 1 : 0) : existing.rollover_enabled;
  const rolloverBalance = params.rollover_balance !== undefined ? round2(safeNum(params.rollover_balance, existing.rollover_balance)) : existing.rollover_balance;
  const isHidden = params.is_hidden !== undefined ? (params.is_hidden ? 1 : 0) : existing.is_hidden;
  const excludeFromBudget = params.exclude_from_budget !== undefined ? (params.exclude_from_budget ? 1 : 0) : existing.exclude_from_budget;
  const rolloverStartMonth = params.rollover_start_month !== undefined ? normalizeYearMonth(params.rollover_start_month) : existing.rollover_start_month;

  db.prepare(`
    UPDATE categories
    SET name = ?, emoji = ?, color = ?, parent_group = ?, monthly_budget = ?,
        rollover_enabled = ?, rollover_balance = ?, is_hidden = ?, exclude_from_budget = ?, rollover_start_month = ?
    WHERE id = ?
  `).run(name, emoji, color, parentGroup, monthlyBudget, rolloverEnabled, rolloverBalance, isHidden, excludeFromBudget, rolloverStartMonth, id);

  return { ok: true, id };
}

export function deleteCategory(db, { id, fallback_category_id = 'other' }) {
  return withTransaction(db, () => {
    if (id === 'other') throw new Error('Cannot delete the built-in "Other" fallback category');
    const existing = db.prepare('SELECT id FROM categories WHERE id = ?').get(id);
    if (!existing) throw new Error(`Category not found: ${id}`);
    const requestedFallback = fallback_category_id && fallback_category_id !== id ? fallback_category_id : 'other';
    const fallbackExists = db.prepare('SELECT id FROM categories WHERE id = ?').get(requestedFallback);
    const fallback = fallbackExists ? requestedFallback : 'other';
    const now = new Date().toISOString();
    const movedTxs = db.prepare('UPDATE transactions SET category_id = ?, updated_at = ? WHERE category_id = ?').run(fallback, now, id).changes;
    db.prepare('UPDATE recurrings SET category_id = ? WHERE category_id = ?').run(fallback, id);
    db.prepare('UPDATE rules SET category_id = ? WHERE category_id = ?').run(fallback, id);
    db.prepare('DELETE FROM categories WHERE id = ?').run(id);
    return { ok: true, id, reassigned_txs: movedTxs, fallback_category_id: fallback };
  });
}

export function updateCategoryBudget(db, params) {
  return updateCategory(db, params);
}

// ==================== MULTI-CONDITION RULES ====================

function parseOptionalRuleAmount(val, fieldName) {
  if (val === undefined || val === null || val === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) {
    throw new Error(`Invalid ${fieldName}: must be a non-negative finite number`);
  }
  return n;
}

function validateRuleConditionFields({ matchField, direction, minAmt, maxAmt, txType }) {
  if (!VALID_RULE_MATCH_FIELDS.has(matchField)) {
    throw new Error(`Invalid match_field "${matchField}" (expected merchant, raw_merchant, notes, or any)`);
  }
  if (!VALID_RULE_DIRECTIONS.has(direction)) {
    throw new Error(`Invalid direction "${direction}" (expected any, outflow, or inflow)`);
  }
  if (minAmt !== null && maxAmt !== null && minAmt > maxAmt) {
    throw new Error(`Invalid amount range: min_amount (${minAmt}) cannot exceed max_amount (${maxAmt})`);
  }
  if (txType !== null && txType !== undefined && txType !== '' && !VALID_TX_TYPES.has(String(txType))) {
    throw new Error(`Invalid tx_type "${txType}"`);
  }
}

export function addRule(db, params) {
  return withTransaction(db, () => {
    const pat = String(params.match_pattern || '').trim();
    const minAmt = parseOptionalRuleAmount(params.min_amount, 'min_amount');
    const maxAmt = parseOptionalRuleAmount(params.max_amount, 'max_amount');
    const acctId = params.account_id ? String(params.account_id).trim() : null;
    const direction = String(params.direction || 'any').toLowerCase().trim();
    const matchField = String(params.match_field || 'merchant').toLowerCase().trim();
    const txType = params.tx_type ? String(params.tx_type).trim() : null;
    const renameTo = params.rename_to ? String(params.rename_to).trim() : null;
    const categoryId = params.category_id ? String(params.category_id).trim() : null;
    const markRecurring = params.mark_recurring ? 1 : 0;
    const addTags = Array.isArray(params.add_tags) ? params.add_tags.map(s => String(s).trim()).filter(Boolean) : [];

    validateRuleConditionFields({ matchField, direction, minAmt, maxAmt, txType });
    assertCategoryExists(db, categoryId);

    if (!pat && minAmt === null && maxAmt === null && !acctId && direction === 'any') {
      throw new Error('Rule requires at least one condition (match_pattern, min/max amount, account, or direction)');
    }
    if (!categoryId && !renameTo && !txType && addTags.length === 0 && !markRecurring) {
      throw new Error('Rule requires at least one action (category_id, rename_to, tx_type, add_tags, or mark_recurring)');
    }

    const id = uid('rule');
    const now = new Date().toISOString();
    // Default new user rules to priority=8 (after priority=5 payroll/transfer safety rules, before 10..20 merchant rules)
    const priority = params.priority != null && Number.isFinite(Number(params.priority)) ? Number(params.priority) : 8;

    db.prepare(`
      INSERT INTO rules (
        id, match_pattern, match_field, min_amount, max_amount, account_id, direction,
        rename_to, category_id, tx_type, mark_recurring, add_tags, priority, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      pat,
      matchField,
      minAmt,
      maxAmt,
      acctId,
      direction,
      renameTo,
      categoryId,
      txType,
      markRecurring,
      JSON.stringify(addTags),
      priority,
      now
    );

    let updated = 0;
    if (params.apply_existing !== false) {
      const rule = db.prepare('SELECT * FROM rules WHERE id = ?').get(id);
      updated = applySingleRule(db, rule);
      if (markRecurring && !params._skip_recurring_detect) detectAndUpsertRecurrings(db);
    }
    return { ok: true, id, applied_count: updated };
  });
}

export function updateRule(db, params) {
  return withTransaction(db, () => {
    const existing = db.prepare('SELECT * FROM rules WHERE id = ?').get(params.id);
    if (!existing) throw new Error(`Rule not found: ${params.id}`);

    const nextMin = params.min_amount !== undefined ? parseOptionalRuleAmount(params.min_amount, 'min_amount') : existing.min_amount;
    const nextMax = params.max_amount !== undefined ? parseOptionalRuleAmount(params.max_amount, 'max_amount') : existing.max_amount;
    const nextField = params.match_field !== undefined ? String(params.match_field).toLowerCase().trim() : String(existing.match_field || 'merchant').toLowerCase();
    const nextDir = params.direction !== undefined ? String(params.direction).toLowerCase().trim() : String(existing.direction || 'any').toLowerCase();
    const nextTxType = params.tx_type !== undefined ? (params.tx_type ? String(params.tx_type).trim() : null) : existing.tx_type;
    const nextAddTagsList = params.add_tags !== undefined
      ? (Array.isArray(params.add_tags) ? params.add_tags.map(s => String(s).trim()).filter(Boolean) : [])
      : safeParseJson(existing.add_tags, []).map(s => String(s).trim()).filter(Boolean);

    validateRuleConditionFields({
      matchField: nextField,
      direction: nextDir,
      minAmt: nextMin,
      maxAmt: nextMax,
      txType: nextTxType,
    });

    const next = {
      match_pattern: params.match_pattern !== undefined ? String(params.match_pattern).trim() : existing.match_pattern,
      match_field: nextField,
      min_amount: nextMin,
      max_amount: nextMax,
      account_id: params.account_id !== undefined ? (params.account_id ? String(params.account_id).trim() : null) : existing.account_id,
      direction: nextDir,
      rename_to: params.rename_to !== undefined ? (params.rename_to ? String(params.rename_to).trim() : null) : existing.rename_to,
      category_id: params.category_id !== undefined ? (params.category_id ? String(params.category_id).trim() : null) : existing.category_id,
      tx_type: nextTxType,
      mark_recurring: params.mark_recurring !== undefined ? (params.mark_recurring ? 1 : 0) : existing.mark_recurring,
      add_tags: JSON.stringify(nextAddTagsList),
      priority: params.priority !== undefined ? safeNum(params.priority, existing.priority) : existing.priority,
    };

    assertCategoryExists(db, next.category_id);

    if (!next.match_pattern && next.min_amount === null && next.max_amount === null && !next.account_id && next.direction === 'any') {
      throw new Error('Rule requires at least one condition (match_pattern, min/max amount, account, or direction)');
    }
    if (!next.category_id && !next.rename_to && !next.tx_type && nextAddTagsList.length === 0 && !next.mark_recurring) {
      throw new Error('Rule requires at least one action (category_id, rename_to, tx_type, add_tags, or mark_recurring)');
    }

    db.prepare(`
      UPDATE rules
      SET match_pattern = ?, match_field = ?, min_amount = ?, max_amount = ?, account_id = ?, direction = ?,
          rename_to = ?, category_id = ?, tx_type = ?, mark_recurring = ?, add_tags = ?, priority = ?
      WHERE id = ?
    `).run(
      next.match_pattern, next.match_field, next.min_amount, next.max_amount, next.account_id, next.direction,
      next.rename_to, next.category_id, next.tx_type, next.mark_recurring, next.add_tags, next.priority, params.id
    );

    let applied = 0;
    if (params.apply_existing) {
      const updatedRule = db.prepare('SELECT * FROM rules WHERE id = ?').get(params.id);
      applied = applySingleRule(db, updatedRule);
      if (next.mark_recurring) detectAndUpsertRecurrings(db);
    }
    return { ok: true, id: params.id, applied_count: applied };
  });
}

function applySingleRule(db, rule) {
  return withTransaction(db, () => {
    const now = new Date().toISOString();
    const txs = db.prepare(`
      SELECT id, raw_merchant, merchant, notes, amount, account_id, tx_type, tags, reimburses_tx_id, reimbursement_amount
      FROM transactions
      WHERE excluded = 0 AND reviewed = 0
    `).all();
    const accts = Object.fromEntries(db.prepare('SELECT id, account_group FROM accounts').all().map(a => [a.id, a.account_group]));
    const ruleTags = safeParseJson(rule.add_tags, []);
    let updated = 0;

    for (const t of txs) {
      if (!ruleMatchesTransaction(rule, {
        rawMerchant: t.raw_merchant,
        merchant: t.merchant,
        notes: t.notes,
        amount: t.amount,
        accountId: t.account_id,
      })) continue;

      const acctGroup = accts[t.account_id] || 'credit';
      const sets = ['updated_at = ?'];
      const vals = [now];
      let nextType = t.tx_type;
      let nextAmount = Number(t.amount);

      if (rule.rename_to) { sets.push('merchant = ?'); vals.push(rule.rename_to); }
      if (rule.category_id) { sets.push('category_id = ?'); vals.push(rule.category_id); }
      if (rule.tx_type) {
        if (!(rule.tx_type === 'regular' && acctGroup === 'cash' && nextAmount < 0)) {
          nextType = rule.tx_type;
          sets.push('tx_type = ?');
          vals.push(rule.tx_type);
          if (nextType === 'income' && nextAmount > 0) {
            nextAmount = round2(-nextAmount);
            sets.push('amount = ?');
            vals.push(nextAmount);
          } else if (t.tx_type === 'income' && nextType === 'regular' && nextAmount < 0) {
            nextAmount = round2(Math.abs(nextAmount));
            sets.push('amount = ?');
            vals.push(nextAmount);
          }
        }
      }
      if (rule.mark_recurring && nextAmount > 0 && nextType === 'regular') {
        sets.push('is_recurring = 1');
      }
      if (ruleTags.length > 0) {
        const curTags = safeParseJson(t.tags, []);
        const merged = [...new Set([...curTags, ...ruleTags])];
        sets.push('tags = ?');
        vals.push(JSON.stringify(merged));
      }
      vals.push(t.id);
      db.prepare(`UPDATE transactions SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
      reconcileReimbursementLinks(db, t.id, {
        excluded: 0,
        tx_type: nextType,
        amount: nextAmount,
        reimburses_tx_id: t.reimburses_tx_id,
        reimbursement_amount: t.reimbursement_amount,
      }, now);
      updated++;
    }
    return updated;
  });
}

export function deleteRule(db, { id }) {
  db.prepare('DELETE FROM rules WHERE id = ?').run(id);
  return { ok: true, id };
}

// ==================== RECURRINGS CRUD ====================

export function createRecurring(db, params) {
  const merchant = String(params.merchant || '').trim();
  if (!merchant) throw new Error('merchant is required');
  let categoryId;
  if (params.category_id !== undefined && params.category_id !== null && String(params.category_id).trim() !== '') {
    categoryId = String(params.category_id).trim();
    assertCategoryExists(db, categoryId);
  } else {
    const hasSub = db.prepare("SELECT id FROM categories WHERE id = 'subscriptions'").get();
    categoryId = hasSub ? 'subscriptions' : 'other';
  }
  const expectedAmount = round2(Math.max(0, safeNum(params.expected_amount, 0)));
  const frequency = String(params.frequency || 'monthly');
  const dueDay = Math.min(31, Math.max(1, Math.round(safeNum(params.due_day ?? (params.next_due_date ? Number(params.next_due_date.slice(8, 10)) : 1), 1))));
  const today = getTodayIso();
  const nextDueDate = params.next_due_date || `${today.slice(0, 7)}-${String(Math.min(28, dueDay)).padStart(2, '0')}`;
  const id = uid('recm');

  db.prepare(`
    INSERT INTO recurrings (
      id, merchant, match_pattern, category_id, expected_amount, frequency, due_day,
      next_due_date, last_paid_date, last_paid_amount, account_name, active, is_manual, skipped_months, notes, price_change_pct
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, '[]', ?, 0)
  `).run(
    id,
    merchant,
    String(params.match_pattern || merchant).toLowerCase().trim(),
    categoryId,
    expectedAmount,
    frequency,
    dueDay,
    nextDueDate,
    params.last_paid_date || null,
    params.last_paid_amount != null ? round2(Number(params.last_paid_amount)) : null,
    String(params.account_name || '').trim(),
    String(params.notes || '').trim()
  );

  return { ok: true, id };
}

export function updateRecurring(db, params) {
  const existing = db.prepare('SELECT * FROM recurrings WHERE id = ?').get(params.id);
  if (!existing) throw new Error(`Recurring not found: ${params.id}`);

  const merchant = params.merchant !== undefined ? String(params.merchant).trim() || existing.merchant : existing.merchant;
  const matchPattern = params.match_pattern !== undefined ? String(params.match_pattern).toLowerCase().trim() : existing.match_pattern;
  let categoryId = existing.category_id;
  if (params.category_id !== undefined) {
    categoryId = String(params.category_id || '').trim();
    assertCategoryExists(db, categoryId);
  }
  const expectedAmount = params.expected_amount !== undefined ? round2(Math.max(0, safeNum(params.expected_amount, existing.expected_amount))) : existing.expected_amount;
  const frequency = params.frequency !== undefined ? String(params.frequency) : existing.frequency;
  const dueDay = params.due_day !== undefined ? Math.min(31, Math.max(1, Math.round(safeNum(params.due_day, existing.due_day || 1)))) : existing.due_day;
  const nextDueDate = params.next_due_date !== undefined
    ? params.next_due_date
    : (params.frequency && existing.last_paid_date ? computeNextDueDate(existing.last_paid_date, frequency) : existing.next_due_date);
  const accountName = params.account_name !== undefined ? String(params.account_name).trim() : existing.account_name;
  const notes = params.notes !== undefined ? String(params.notes) : (existing.notes || '');
  const active = params.active !== undefined ? (params.active ? 1 : 0) : existing.active;

  // Mark as manual when user edits core attributes so auto-detect won't overwrite custom schedule/amount
  db.prepare(`
    UPDATE recurrings
    SET merchant = ?, match_pattern = ?, category_id = ?, expected_amount = ?, frequency = ?,
        due_day = ?, next_due_date = ?, account_name = ?, notes = ?, active = ?, is_manual = 1
    WHERE id = ?
  `).run(merchant, matchPattern, categoryId, expectedAmount, frequency, dueDay, nextDueDate, accountName, notes, active, params.id);

  return { ok: true, id: params.id };
}

export function skipRecurringMonth(db, { id, target_month, month, skipped = true }) {
  const existing = db.prepare('SELECT * FROM recurrings WHERE id = ?').get(id);
  if (!existing) throw new Error(`Recurring not found: ${id}`);
  const ym = String(target_month || month || getTodayIso().slice(0, 7)).slice(0, 7);
  const list = safeParseJson(existing.skipped_months, []);
  const next = skipped
    ? [...new Set([...list, ym])]
    : list.filter(m => m !== ym);
  db.prepare('UPDATE recurrings SET skipped_months = ? WHERE id = ?').run(JSON.stringify(next), id);
  return { ok: true, id, skipped_months: next };
}

export function deleteRecurring(db, { id }) {
  db.prepare('DELETE FROM recurrings WHERE id = ?').run(id);
  return { ok: true, id };
}

export function toggleRecurring(db, { id, active }) {
  db.prepare('UPDATE recurrings SET active = ? WHERE id = ?').run(active ? 1 : 0, id);
  return { ok: true, id, active: Boolean(active) };
}

// ==================== MANUAL ASSETS, LIABILITIES & ACCOUNTS ====================

export function createAccount(db, params) {
  const name = String(params.name || '').trim();
  if (!name) throw new Error('Account / Asset name is required');
  const group = String(params.account_group || 'other_assets');
  if (!VALID_ACCOUNT_GROUPS.has(group)) throw new Error(`Invalid account_group: ${group}`);

  const id = uid('acct_m');
  const now = new Date().toISOString();
  const asOf = getTodayIso();
  const rawBal = safeNum(params.balance, 0);
  const balance = round2(SIGNED_BALANCE_GROUPS.has(group) ? rawBal : Math.abs(rawBal));
  const creditLimit = params.credit_limit != null && params.credit_limit !== '' && Number.isFinite(Number(params.credit_limit)) ? round2(Number(params.credit_limit)) : null;
  const institution = String(params.institution || (group === 'real_estate' ? 'Property' : group === 'vehicles' ? 'Vehicle' : 'Manual')).trim();
  const subtype = String(params.subtype || group).trim();
  const assetCategory = String(params.asset_category || '').trim();
  const notes = String(params.notes || '').trim();
  const mask = String(params.mask || '').replace(/[^0-9]/g, '').slice(-4);

  db.prepare(`
    INSERT INTO accounts (
      id, name, institution, account_group, type, subtype, mask, balance, credit_limit,
      currency, source, is_hidden, is_manual, asset_category, notes, last_synced_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'USD', 'manual', 0, 1, ?, ?, ?, ?)
  `).run(id, name, institution, group, group, subtype, mask, balance, creditLimit, assetCategory, notes, asOf, now);

  recordAccountHistorySnapshot(db, id, asOf, balance, 'manual');
  recordNetWorthSnapshot(db, asOf, 'manual-account');
  return { ok: true, id };
}

export function updateAccount(db, params) {
  return withTransaction(db, () => {
    const existing = db.prepare('SELECT * FROM accounts WHERE id = ?').get(params.id);
    if (!existing) throw new Error(`Account not found: ${params.id}`);

    const now = new Date().toISOString();
    const asOf = params.as_of ? validateIsoDate(params.as_of, 'as_of') : getTodayIso();
    const name = params.name !== undefined ? String(params.name).trim() || existing.name : existing.name;
    const institution = params.institution !== undefined ? String(params.institution).trim() || existing.institution : existing.institution;
    const group = params.account_group !== undefined ? String(params.account_group) : existing.account_group;
    if (!VALID_ACCOUNT_GROUPS.has(group)) throw new Error(`Invalid account_group: ${group}`);
    const subtype = params.subtype !== undefined ? String(params.subtype) : existing.subtype;
    const mask = params.mask !== undefined ? String(params.mask || '').replace(/[^0-9]/g, '').slice(-4) : existing.mask;
    const rawBal = params.balance !== undefined ? safeNum(params.balance, existing.balance) : existing.balance;
    const balance = params.balance !== undefined
      ? round2(SIGNED_BALANCE_GROUPS.has(group) ? rawBal : Math.abs(rawBal))
      : existing.balance;
    const creditLimit = params.credit_limit !== undefined ? (params.credit_limit === '' || params.credit_limit === null || !Number.isFinite(Number(params.credit_limit)) ? null : round2(Number(params.credit_limit))) : existing.credit_limit;
    const assetCategory = params.asset_category !== undefined ? String(params.asset_category) : (existing.asset_category || '');
    const notes = params.notes !== undefined ? String(params.notes) : (existing.notes || '');
    const isHidden = params.is_hidden !== undefined ? (params.is_hidden ? 1 : 0) : existing.is_hidden;

    db.prepare(`
      UPDATE accounts
      SET name = ?, institution = ?, account_group = ?, subtype = ?, mask = ?, balance = ?,
          credit_limit = ?, asset_category = ?, notes = ?, is_hidden = ?, last_synced_at = ?, updated_at = ?
      WHERE id = ?
    `).run(name, institution, group, subtype, mask, balance, creditLimit, assetCategory, notes, isHidden, asOf, now, params.id);

    if (params.balance !== undefined) {
      recordAccountHistorySnapshot(db, params.id, asOf, balance, existing.is_manual ? 'manual' : 'updated');
    }
    if (params.balance !== undefined || params.account_group !== undefined || params.is_hidden !== undefined) {
      recordNetWorthSnapshot(db, asOf, 'account-update');
    }
    return { ok: true, id: params.id };
  });
}

export function deleteAccount(db, { id }) {
  return withTransaction(db, () => {
    const existing = db.prepare('SELECT * FROM accounts WHERE id = ?').get(id);
    if (!existing) throw new Error(`Account not found: ${id}`);
    if (!existing.is_manual) {
      // Soft-hide synced accounts rather than destroying linked history
      db.prepare('UPDATE accounts SET is_hidden = 1 WHERE id = ?').run(id);
    } else {
      db.prepare('DELETE FROM holdings WHERE account_id = ?').run(id);
      db.prepare('DELETE FROM accounts WHERE id = ?').run(id);
    }
    recordNetWorthSnapshot(db, getTodayIso(), 'account-delete');
    return { ok: true, id };
  });
}

// ==================== MULTI-BROKERAGE HOLDINGS ====================

export function upsertHolding(db, params) {
  const symbol = String(params.symbol || '').trim().toUpperCase();
  if (!symbol) throw new Error('symbol is required');
  const quantity = Number(params.quantity);
  if (!Number.isFinite(quantity) || quantity <= 0) throw new Error('quantity must be a positive finite number');
  const avgCost = params.avg_cost !== undefined && params.avg_cost !== null && params.avg_cost !== ''
    ? Number(params.avg_cost)
    : 0;
  const lastPrice = params.last_price !== undefined && params.last_price !== null && params.last_price !== ''
    ? Number(params.last_price)
    : avgCost;
  const prevClose = params.prev_close !== undefined && params.prev_close !== null && params.prev_close !== ''
    ? Number(params.prev_close)
    : lastPrice;
  if (!Number.isFinite(avgCost) || avgCost < 0) throw new Error('avg_cost must be a non-negative finite number');
  if (!Number.isFinite(lastPrice) || lastPrice < 0) throw new Error('last_price must be a non-negative finite number');
  if (!Number.isFinite(prevClose) || prevClose < 0) throw new Error('prev_close must be a non-negative finite number');

  const mval = round2(quantity * lastPrice);
  const basis = round2(quantity * avgCost);
  const pnl = round2(mval - basis);
  const pnlPct = basis > 0 ? round2((pnl / basis) * 100) : 0;
  const dayChg = round2((lastPrice - prevClose) * quantity);
  const dayPct = prevClose > 0 ? round2(((lastPrice - prevClose) / prevClose) * 100) : 0;

  let acct = null;
  if (params.account_id) {
    acct = db.prepare('SELECT * FROM accounts WHERE id = ?').get(params.account_id);
  }
  const brokerage = String(params.brokerage || acct?.institution || 'Manual').trim();
  const mask = String(params.account_mask || acct?.mask || 'manual');
  const targetAcctId = acct?.id || (params.account_id ? String(params.account_id).trim() : '');
  const isRealMask = Boolean(mask && mask !== 'manual');
  const existingRow = !params.id
    ? db.prepare(`
        SELECT id, account_id, is_manual
        FROM holdings
        WHERE symbol = ?
          AND (
            (? != '' AND account_id = ?)
            OR (? = 1 AND account_mask = ? AND (is_manual = 0 OR lower(COALESCE(brokerage, '')) = lower(?)))
            OR (? = 0 AND account_mask = ? AND lower(COALESCE(brokerage, '')) = lower(?))
          )
        ORDER BY is_manual ASC
        LIMIT 1
      `).get(
        symbol,
        targetAcctId, targetAcctId,
        isRealMask ? 1 : 0, mask, brokerage,
        isRealMask ? 1 : 0, mask, brokerage
      )
    : null;
  const id = params.id || existingRow?.id || `${brokerage.toLowerCase().replace(/[^a-z0-9]/g, '')}_${mask}::${symbol}`;
  const resolvedAcctId = acct?.id ?? (params.account_id === undefined ? (existingRow?.account_id ?? null) : null);
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO holdings (
      id, account_id, account_mask, brokerage, region, symbol, name, asset_class,
      quantity, avg_cost, last_price, prev_close, market_value, cost_basis,
      unrealized_pnl, unrealized_pnl_pct, day_change, day_change_pct, is_manual, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    ON CONFLICT(id) DO UPDATE SET
      account_id = excluded.account_id,
      account_mask = excluded.account_mask,
      brokerage = excluded.brokerage,
      region = excluded.region,
      name = excluded.name,
      asset_class = excluded.asset_class,
      quantity = excluded.quantity,
      avg_cost = excluded.avg_cost,
      last_price = excluded.last_price,
      prev_close = excluded.prev_close,
      market_value = excluded.market_value,
      cost_basis = excluded.cost_basis,
      unrealized_pnl = excluded.unrealized_pnl,
      unrealized_pnl_pct = excluded.unrealized_pnl_pct,
      day_change = excluded.day_change,
      day_change_pct = excluded.day_change_pct,
      updated_at = excluded.updated_at
  `).run(
    id,
    resolvedAcctId,
    mask,
    brokerage,
    String(params.region || 'us'),
    symbol,
    String(params.name || symbol).trim(),
    String(params.asset_class || 'equity'),
    quantity,
    avgCost,
    lastPrice,
    prevClose,
    mval,
    basis,
    pnl,
    pnlPct,
    dayChg,
    dayPct,
    now
  );

  return { ok: true, id };
}

export function deleteHolding(db, { id }) {
  db.prepare('DELETE FROM holdings WHERE id = ?').run(id);
  return { ok: true, id };
}

export function setBenchmarkReturns(db, { monthly_returns }) {
  if (!monthly_returns || typeof monthly_returns !== 'object') {
    throw new Error('monthly_returns map (e.g. {"2026-01": 1.8, ...}) is required');
  }
  setMeta(db, 'sp500_benchmark', monthly_returns);
  return { ok: true };
}

// ==================== SAVINGS GOALS CRUD ====================

export function createGoal(db, params) {
  const name = String(params.name || '').trim();
  if (!name) throw new Error('Goal name is required');
  const targetAmount = round2(safeNum(params.target_amount, 0));
  if (targetAmount <= 0) throw new Error('target_amount must be positive');

  const id = uid('goal');
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO goals (
      id, name, emoji, color, target_amount, current_amount, target_date,
      account_id, use_account_balance, monthly_contribution, notes, is_completed, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
  `).run(
    id,
    name,
    String(params.emoji || '🎯').trim(),
    String(params.color || '#10B981').trim(),
    targetAmount,
    round2(Math.max(0, safeNum(params.current_amount, 0))),
    params.target_date || null,
    params.account_id || null,
    params.use_account_balance !== undefined ? (params.use_account_balance ? 1 : 0) : (params.account_id ? 1 : 0),
    round2(Math.max(0, safeNum(params.monthly_contribution, 0))),
    String(params.notes || '').trim(),
    now,
    now
  );
  return { ok: true, id };
}

export function updateGoal(db, params) {
  const existing = db.prepare('SELECT * FROM goals WHERE id = ?').get(params.id);
  if (!existing) throw new Error(`Goal not found: ${params.id}`);
  const now = new Date().toISOString();

  db.prepare(`
    UPDATE goals
    SET name = ?, emoji = ?, color = ?, target_amount = ?, current_amount = ?, target_date = ?,
        account_id = ?, use_account_balance = ?, monthly_contribution = ?, notes = ?, is_completed = ?, updated_at = ?
    WHERE id = ?
  `).run(
    params.name !== undefined ? String(params.name).trim() || existing.name : existing.name,
    params.emoji !== undefined ? String(params.emoji).trim() || existing.emoji : existing.emoji,
    params.color !== undefined ? String(params.color).trim() || existing.color : existing.color,
    params.target_amount !== undefined ? round2(Math.max(1, safeNum(params.target_amount, existing.target_amount))) : existing.target_amount,
    params.current_amount !== undefined ? round2(Math.max(0, safeNum(params.current_amount, existing.current_amount))) : existing.current_amount,
    params.target_date !== undefined ? (params.target_date || null) : existing.target_date,
    params.account_id !== undefined ? (params.account_id || null) : existing.account_id,
    params.use_account_balance !== undefined ? (params.use_account_balance ? 1 : 0) : existing.use_account_balance,
    params.monthly_contribution !== undefined ? round2(Math.max(0, safeNum(params.monthly_contribution, existing.monthly_contribution))) : existing.monthly_contribution,
    params.notes !== undefined ? String(params.notes) : existing.notes,
    params.is_completed !== undefined ? (params.is_completed ? 1 : 0) : existing.is_completed,
    now,
    params.id
  );
  return { ok: true, id: params.id };
}

export function contributeGoal(db, { id, amount }) {
  const existing = db.prepare('SELECT * FROM goals WHERE id = ?').get(id);
  if (!existing) throw new Error(`Goal not found: ${id}`);
  const delta = round2(safeNum(amount, 0));
  let baseAmt = Number(existing.current_amount || 0);
  if (existing.use_account_balance && existing.account_id) {
    const acct = db.prepare('SELECT balance FROM accounts WHERE id = ?').get(existing.account_id);
    if (acct) baseAmt = Number(acct.balance || 0);
  }
  const nextAmt = round2(Math.max(0, baseAmt + delta));
  const completed = nextAmt >= Number(existing.target_amount || 0) ? 1 : 0;
  const now = new Date().toISOString();
  db.prepare('UPDATE goals SET current_amount = ?, use_account_balance = 0, is_completed = ?, updated_at = ? WHERE id = ?')
    .run(nextAmt, completed, now, id);
  return { ok: true, id, current_amount: nextAmt, is_completed: Boolean(completed) };
}

export function deleteGoal(db, { id }) {
  db.prepare('DELETE FROM goals WHERE id = ?').run(id);
  return { ok: true, id };
}

// ==================== ALERTS ====================

export function dismissAlert(db, { alert_key, dismissed = true }) {
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO alert_states (alert_key, dismissed, dismissed_at)
    VALUES (?, ?, ?)
    ON CONFLICT(alert_key) DO UPDATE SET dismissed = excluded.dismissed, dismissed_at = excluded.dismissed_at
  `).run(String(alert_key), dismissed ? 1 : 0, now);
  return { ok: true, alert_key, dismissed: Boolean(dismissed) };
}

export function restoreAlerts(db) {
  db.prepare('UPDATE alert_states SET dismissed = 0').run();
  return { ok: true };
}

// ==================== IMPORT & CSV EXPORT ====================

function isMarketHistoricalsPayload(data) {
  return Boolean(
    data &&
    typeof data === 'object' &&
    !Array.isArray(data) &&
    (
      (data.sp500_monthly_returns && typeof data.sp500_monthly_returns === 'object') ||
      (data.holdings_monthly_returns && typeof data.holdings_monthly_returns === 'object')
    )
  );
}

function ingestMarketHistoricalsPayload(db, data) {
  let sp500Months = 0;
  if (data.sp500_monthly_returns && typeof data.sp500_monthly_returns === 'object') {
    const prevSpy = getMeta(db, 'sp500_benchmark', {}) || {};
    const mergedSpy = { ...prevSpy, ...data.sp500_monthly_returns };
    setMeta(db, 'sp500_benchmark', mergedSpy);
    sp500Months = Object.keys(mergedSpy).length;
  }

  let holdMonths = 0;
  if (data.holdings_monthly_returns && typeof data.holdings_monthly_returns === 'object') {
    const prevHold = getMeta(db, 'holdings_monthly_returns', {}) || {};
    const incomingMap = data.holdings_monthly_returns.monthly_returns && typeof data.holdings_monthly_returns.monthly_returns === 'object'
      ? data.holdings_monthly_returns.monthly_returns
      : data.holdings_monthly_returns;
    const mergedHold = { ...(prevHold.monthly_returns || {}), ...incomingMap };
    holdMonths = Object.keys(mergedHold).length;
    const rawCovered = data.covered_value ?? data.holdings_monthly_returns.covered_value ?? prevHold.covered_value ?? 0;
    const coveredValue = Number.isFinite(Number(rawCovered)) ? round2(Number(rawCovered)) : 0;
    setMeta(db, 'holdings_monthly_returns', {
      as_of: data.as_of || data.holdings_monthly_returns.as_of || prevHold.as_of || getTodayIso(),
      source: data.source || 'robinhood-trading-mcp',
      monthly_returns: mergedHold,
      covered_value: coveredValue,
      note: data.note || 'Tracked Robinhood equities/ETFs backtest (current weights, dividend-adjusted) vs real SPY',
    });
  }
  return { ok: true, source: 'market-historicals', sp500_months: sp500Months, holdings_months: holdMonths };
}

export function importPayload(db, { format = 'auto', content, invert_signs = false }) {
  const raw = typeof content === 'string' ? content.trim() : JSON.stringify(content);
  if (!raw) throw new Error('Empty import content');

  const stripped = raw.replace(/^```(?:json|csv)?\s*/i, '').replace(/\s*```$/i, '').trim();

  if (format === 'csv' || (format === 'auto' && !stripped.startsWith('{') && !stripped.startsWith('['))) {
    return ingestCsvText(db, stripped, { invert_signs: Boolean(invert_signs) });
  }
  const parsed = JSON.parse(stripped);
  if (isMarketHistoricalsPayload(parsed)) {
    return ingestMarketHistoricalsPayload(db, parsed);
  }
  if (parsed.source === 'robinhood-trading-mcp' || parsed.brokerage_accounts || parsed.credit_transactions || parsed.banking_transactions) {
    return ingestRobinhoodSnapshot(db, parsed);
  }
  if (Array.isArray(parsed)) {
    return ingestChatGPTJson(db, { as_of: getTodayIso(), accounts: [], transactions: parsed });
  }
  return ingestChatGPTJson(db, parsed);
}

export function csvEscape(val) {
  if (val == null) return '';
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : '';
  let s = String(val);
  // Neutralize spreadsheet formula injection (=, +, -, @, | with optional leading whitespace, or leading \t/\r/\n) on non-numeric strings
  const isPlainNumber = /^[+-]?\d+(?:\.\d+)?$/.test(s.trim());
  if (!isPlainNumber && (/^\s*[=+\-@|]/.test(s) || /^[\t\r\n]/.test(s))) {
    s = `'${s}`;
  }
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function exportCsvReport(
  db,
  {
    kind = 'transactions',
    month = null,
    start_date = null,
    end_date = null,
    tag = null,
    category_id = null,
    search = null,
    account_id = null,
    tx_type = null,
    review_filter = null,
    excluded = false,
    saveToDisk = true,
  } = {}
) {
  let headers = [];
  let rows = [];
  let selectedMonth = month;

  if (kind === 'cashflow' || kind === 'budgets' || kind === 'tags') {
    const state = getDashboardState(db, { month, startDate: start_date, endDate: end_date, unlimitedTransactions: true });
    selectedMonth = state.selected_month;
    if (kind === 'cashflow') {
      headers = ['Month', 'Income', 'Spending', 'Net Cash Flow', 'Savings Rate %', 'Transfers', 'Tx Count'];
      rows = state.monthly_overview.map(m => [m.month, m.income, m.spent, m.net_cash_flow, m.savings_rate_pct, m.transfers, m.tx_count]);
    } else if (kind === 'budgets') {
      headers = ['Category', 'Group', 'Spent', 'Monthly Budget', 'Rollover', 'Effective Budget', 'Remaining', 'Status', 'Excluded'];
      rows = state.category_budgets.map(c => [c.name, c.parent_group, c.spent, c.monthly_budget, c.computed_rollover, c.effective_budget, c.left, c.status, c.exclude_from_budget ? 'yes' : 'no']);
    } else {
      headers = ['Tag', 'Tx Count', 'Gross Spend', 'Reimbursed', 'Net Spend', 'Income', 'First Date', 'Last Date'];
      rows = state.tag_reports.map(t => [t.tag, t.tx_count, t.gross_spent, t.reimbursed, t.net_spent, t.income, t.first_date, t.last_date]);
    }
  } else {
    headers = ['Date', 'Merchant', 'Raw Merchant', 'Amount', 'Reimbursed', 'Net Amount', 'Type', 'Category', 'Account', 'Mask', 'Reviewed', 'Pending', 'Tags', 'Notes'];
    if (!selectedMonth && start_date && end_date) {
      selectedMonth = 'custom';
    } else if (!selectedMonth) {
      selectedMonth = getDashboardState(db, {}).selected_month;
    }
    const qRes = queryTransactions(db, {
      month: selectedMonth,
      start_date,
      end_date,
      tag,
      category_id,
      search,
      account_id,
      tx_type,
      review_filter,
      excluded: Boolean(excluded),
      unlimited: true,
    });
    rows = qRes.transactions.map(t => [
      t.date,
      t.merchant,
      t.raw_merchant,
      t.amount,
      t.reimbursed_total || 0,
      t.net_amount ?? t.amount,
      t.tx_type,
      t.category?.name || t.category_id,
      t.account_name || '',
      t.account_mask || '',
      t.reviewed ? 'yes' : 'no',
      t.pending ? 'yes' : 'no',
      (t.tags || []).join('; '),
      t.notes || '',
    ]);
  }

  const csv = [headers.map(csvEscape).join(','), ...rows.map(r => r.map(csvEscape).join(','))].join('\n');
  const safeSlug = (v) => String(v || '').replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 48);
  const periodSlug = selectedMonth === 'custom' && start_date && end_date
    ? `${safeSlug(start_date)}_to_${safeSlug(end_date)}`
    : safeSlug(selectedMonth);
  const tagSlug = tag ? `_${safeSlug(tag)}` : '';
  const kindSlug = safeSlug(kind) || 'transactions';
  const filename = `copilot_${kindSlug}_${periodSlug}${tagSlug}.csv`;

  let savedPath = null;
  if (saveToDisk) {
    const outDir = path.join(getDataDir(), 'exports');
    fs.mkdirSync(outDir, { recursive: true });
    savedPath = path.join(outDir, path.basename(filename));
    fs.writeFileSync(savedPath, csv, 'utf8');
  }

  const csvTruncated = Buffer.byteLength(csv, 'utf8') > 350_000;
  return {
    ok: true,
    kind,
    filename,
    row_count: rows.length,
    saved_path: savedPath,
    csv: csvTruncated ? '' : csv,
    csv_truncated: csvTruncated,
  };
}

export function setNotionHubMeta(db, { page_id, url, title, synced_at }) {
  setMeta(db, 'notion_hub', { page_id, url, title, synced_at: synced_at || new Date().toISOString() });
  return { ok: true };
}

export {
  reapplyAllRules,
  importOrderReceipts,
  matchOrderReceipts,
  linkReceiptToTransaction,
  deleteOrderReceipt,
  fetchGmailReceipts,
};
