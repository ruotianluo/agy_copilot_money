import React, { useState, useEffect, useMemo, useRef } from 'react';
import { X, Check, Split, Sparkles, Wand2, Trash2, Link2, Unlink, Receipt, Plus } from 'lucide-react';
import { bridge } from '../api';
import type { CategoryBudget, OrderReceipt, Transaction } from '../types';
import { fmtMoney, fmtShortDate, resolveDefaultCategoryId } from '../format';
import { InlineConfirmButton } from './InlineConfirmButton';
import { useDialogA11y } from './useDialogA11y';

interface Props {
  tx: Transaction | null;
  allTransactions: Transaction[];
  receipts: OrderReceipt[];
  categories: CategoryBudget[];
  canAskAgent: boolean;
  onClose: () => void;
  onSave: (patch: Record<string, unknown>) => Promise<void>;
  onSplit: (id: string, splits: { amount: number; category_id: string; merchant: string; notes: string }[]) => Promise<void>;
  onSplitFromReceipt: (receiptId: string, txId: string) => Promise<void>;
  onLinkReimbursement: (reimbTxId: string, expenseTxId: string, amount?: number) => Promise<void>;
  onUnlinkReimbursement: (reimbTxId: string) => Promise<void>;
  onCreateRule: (rule: Record<string, unknown>) => Promise<void>;
  onAskAgent: (tx: Transaction) => void;
}

interface SplitDraft {
  amount: string;
  category_id: string;
  merchant: string;
  notes: string;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export const TxDetailDrawer: React.FC<Props> = ({
  tx,
  allTransactions,
  receipts,
  categories,
  canAskAgent,
  onClose,
  onSave,
  onSplit,
  onSplitFromReceipt,
  onLinkReimbursement,
  onUnlinkReimbursement,
  onCreateRule,
  onAskAgent,
}) => {
  const [merchant, setMerchant] = useState('');
  const [categoryId, setCategoryId] = useState('other');
  const [txType, setTxType] = useState<Transaction['tx_type']>('regular');
  const [notes, setNotes] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [reviewed, setReviewed] = useState(false);
  const [isRecurring, setIsRecurring] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [showSplit, setShowSplit] = useState(false);
  const [splits, setSplits] = useState<SplitDraft[]>([]);
  const [splitErr, setSplitErr] = useState('');

  const [showReimb, setShowReimb] = useState(false);
  const [selectedPairId, setSelectedPairId] = useState('');
  const [pairAmt, setPairAmt] = useState('');
  const [pairErr, setPairErr] = useState('');
  const [pairQuery, setPairQuery] = useState('');
  const [remotePairCandidates, setRemotePairCandidates] = useState<any[] | null>(null);

  const prevTxIdRef = useRef<string | null>(null);
  const { dialogRef, overlayProps } = useDialogA11y(Boolean(tx), onClose);

  const defaultFallbackCat = useMemo(
    () => resolveDefaultCategoryId(categories, 'other'),
    [categories]
  );

  // Initialize form & sub-panels ONLY when switching to a different transaction id (preserve unsaved typing on background refreshes!)
  useEffect(() => {
    if (!tx) {
      prevTxIdRef.current = null;
      return;
    }
    if (prevTxIdRef.current === tx.id) return;
    prevTxIdRef.current = tx.id;

    setMerchant(tx.merchant);
    setCategoryId(tx.category_id || defaultFallbackCat);
    setTxType(tx.tx_type);
    setNotes(tx.notes || '');
    setTagsText((tx.tags || []).join(', '));
    setReviewed(tx.reviewed);
    setIsRecurring(tx.is_recurring);
    setFormErr(null);

    setShowSplit(false);
    setShowReimb(false);
    setSelectedPairId('');
    setPairAmt('');
    setPairErr('');
    setPairQuery('');
    setRemotePairCandidates(null);
    setSplitErr('');

    const half = round2(tx.amount / 2);
    const rem = round2(tx.amount - half);
    setSplits([
      { amount: String(half), category_id: tx.category_id || defaultFallbackCat, merchant: `${tx.merchant} (Part 1)`, notes: '' },
      { amount: String(rem), category_id: defaultFallbackCat, merchant: `${tx.merchant} (Part 2)`, notes: '' },
    ]);
  }, [tx, defaultFallbackCat]);

  const matchedReceipt = useMemo(() => {
    if (!tx) return null;
    return receipts.find(r => r.matched_tx_id === tx.id || r.id === tx.receipt_id) || null;
  }, [tx, receipts]);

  const isExpense = Boolean(tx && tx.tx_type === 'regular' && tx.amount > 0);
  const isInflowCandidate = Boolean(tx && (tx.tx_type === 'income' || tx.amount < 0));

  useEffect(() => {
    if (!tx || !showReimb) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      bridge
        .callRawTool('app_search_pair_candidates', { tx_id: tx.id, query: pairQuery.trim(), limit: 80 })
        .then((res: any) => {
          if (!cancelled && Array.isArray(res?.candidates)) {
            setRemotePairCandidates(res.candidates);
          }
        })
        .catch(() => {
          // Preserve existing remotePairCandidates on transient RPC error
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [tx?.id, showReimb, pairQuery]);

  const pairCandidates = useMemo(() => {
    if (!tx) return [];
    if (remotePairCandidates !== null) return remotePairCandidates;
    if (isExpense) {
      return allTransactions
        .filter(t => t.id !== tx.id && !t.reimburses_tx_id && (t.tx_type === 'income' || t.amount < 0))
        .slice(0, 60);
    }
    if (isInflowCandidate) {
      return allTransactions
        .filter(t => t.id !== tx.id && t.tx_type === 'regular' && t.amount > 0)
        .slice(0, 60);
    }
    return [];
  }, [tx, allTransactions, remotePairCandidates, isExpense, isInflowCandidate]);

  const splitStats = useMemo(() => {
    if (!tx) return { sum: 0, diff: 0, allValid: false, balanced: false };
    const nums = splits.map(s => (s.amount.trim() === '' ? NaN : Number(s.amount)));
    const allValid = splits.length >= 2 && nums.every(n => Number.isFinite(n) && n > 0);
    const sum = round2(nums.reduce((acc, n) => acc + (Number.isFinite(n) ? n : 0), 0));
    const diff = round2(tx.amount - sum);
    const balanced = allValid && Math.abs(diff) <= 0.02;
    return { sum, diff, allValid, balanced };
  }, [splits, tx]);

  if (!tx) return null;

  const handleSave = async () => {
    if (saving) return;
    if (!merchant.trim()) {
      setFormErr('Merchant name cannot be empty.');
      return;
    }
    setFormErr(null);
    setSaving(true);
    try {
      const tags = tagsText.split(',').map(s => s.trim()).filter(Boolean);
      await onSave({
        id: tx.id,
        merchant: merchant.trim(),
        category_id: categoryId,
        tx_type: txType,
        notes,
        tags,
        reviewed,
        is_recurring: isRecurring,
      });
      onClose();
    } catch (err: any) {
      setFormErr(String(err?.message || err || 'Failed to update transaction.'));
    } finally {
      setSaving(false);
    }
  };

  const handleSplitAmountChange = (idx: number, rawVal: string) => {
    setSplitErr('');
    setSplits(prev => {
      const next = prev.map((sp, i) => (i === idx ? { ...sp, amount: rawVal } : sp));
      // Auto-balance remainder on the last leg when editing any earlier leg
      const lastIdx = next.length - 1;
      if (idx < lastIdx) {
        let sumBeforeLast = 0;
        let allEarlierFinite = true;
        for (let i = 0; i < lastIdx; i++) {
          const n = Number(next[i].amount);
          if (next[i].amount.trim() === '' || !Number.isFinite(n) || n < 0) {
            allEarlierFinite = false;
            break;
          }
          sumBeforeLast += n;
        }
        if (allEarlierFinite) {
          const rem = round2(tx.amount - sumBeforeLast);
          next[lastIdx] = {
            ...next[lastIdx],
            amount: rem > 0 ? rem.toFixed(2) : '0.00',
          };
        }
      }
      return next;
    });
  };

  const handleAddSplitLeg = () => {
    setSplitErr('');
    setSplits(prev => {
      const next = [...prev];
      const lastIdx = next.length - 1;
      const lastVal = Number(next[lastIdx]?.amount || 0);
      if (Number.isFinite(lastVal) && lastVal > 0.02) {
        const half = round2(lastVal / 2);
        const rem = round2(lastVal - half);
        next[lastIdx] = { ...next[lastIdx], amount: half.toFixed(2) };
        next.push({
          amount: rem.toFixed(2),
          category_id: defaultFallbackCat,
          merchant: `${tx.merchant} (Part ${next.length + 1})`,
          notes: '',
        });
      } else {
        const currentSum = round2(next.reduce((acc, s) => acc + (Number.isFinite(Number(s.amount)) ? Number(s.amount) : 0), 0));
        const rem = Math.max(0, round2(tx.amount - currentSum));
        next.push({
          amount: rem > 0 ? rem.toFixed(2) : '',
          category_id: defaultFallbackCat,
          merchant: `${tx.merchant} (Part ${next.length + 1})`,
          notes: '',
        });
      }
      return next;
    });
  };

  const handleRemoveSplitLeg = (idx: number) => {
    if (splits.length <= 2) return;
    setSplitErr('');
    setSplits(prev => {
      const next = prev.filter((_, i) => i !== idx);
      const lastIdx = next.length - 1;
      let sumBeforeLast = 0;
      let valid = true;
      for (let i = 0; i < lastIdx; i++) {
        const n = Number(next[i].amount);
        if (!Number.isFinite(n) || n < 0) {
          valid = false;
          break;
        }
        sumBeforeLast += n;
      }
      if (valid) {
        const rem = round2(tx.amount - sumBeforeLast);
        next[lastIdx] = { ...next[lastIdx], amount: rem > 0 ? rem.toFixed(2) : '0.00' };
      }
      return next;
    });
  };

  const handleSplitSubmit = async () => {
    if (saving) return;
    const parsed = splits.map((s, idx) => ({
      amount: Number(s.amount),
      category_id: s.category_id,
      merchant: s.merchant.trim() || `${tx.merchant} (Part ${idx + 1})`,
      notes: s.notes.trim(),
    }));
    if (parsed.length < 2 || !parsed.every(s => Number.isFinite(s.amount) && s.amount > 0)) {
      setSplitErr('Every split amount must be a valid positive number greater than $0.00.');
      return;
    }
    const sum = round2(parsed.reduce((acc, s) => acc + s.amount, 0));
    if (Math.abs(sum - tx.amount) > 0.02) {
      setSplitErr(`Splits sum to ${fmtMoney(sum)} but original is ${fmtMoney(tx.amount)}.`);
      return;
    }
    setSplitErr('');
    setSaving(true);
    try {
      await onSplit(tx.id, parsed);
      onClose();
    } catch (e: any) {
      setSplitErr(String(e?.message || e));
    } finally {
      setSaving(false);
    }
  };

  const handleRule = async () => {
    if (saving) return;
    const pattern = (tx.raw_merchant || tx.merchant || merchant).trim().slice(0, 32);
    if (!pattern) {
      setFormErr('Cannot create a rule without a merchant name.');
      return;
    }
    setFormErr(null);
    setSaving(true);
    try {
      await onCreateRule({
        match_pattern: pattern,
        rename_to: merchant.trim() || tx.merchant,
        category_id: categoryId,
        tx_type: txType,
        mark_recurring: isRecurring,
        apply_existing: true,
      });
    } catch (err: any) {
      setFormErr(String(err?.message || err || 'Failed to create rule.'));
    } finally {
      setSaving(false);
    }
  };

  const handlePairSubmit = async () => {
    if (!selectedPairId || saving) return;
    let amtNum: number | undefined;
    if (pairAmt.trim() !== '') {
      const parsed = Number(pairAmt);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        setPairErr('Offset amount must be greater than $0, or leave blank for full amount.');
        return;
      }
      amtNum = parsed;
    }
    setPairErr('');
    setSaving(true);
    try {
      if (isExpense) {
        await onLinkReimbursement(selectedPairId, tx.id, amtNum);
      } else {
        await onLinkReimbursement(tx.id, selectedPairId, amtNum);
      }
      setShowReimb(false);
      onClose();
    } catch (err: any) {
      setPairErr(String(err?.message || err || 'Failed to link reimbursement.'));
    } finally {
      setSaving(false);
    }
  };

  const linkedReimbs = tx.linked_reimbursements || [];
  const isExcluded = Boolean((tx as { excluded?: boolean }).excluded);
  const splitParentId = (tx as { split_parent_id?: string | null }).split_parent_id || null;

  return (
    <div className="overlay" {...overlayProps}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="drawer"
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Transaction Details"
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
              {fmtShortDate(tx.date)} · {tx.account_name} {tx.account_mask ? `••${tx.account_mask}` : ''}
            </div>
            <div className={`tabular ${tx.tx_type === 'income' || tx.amount < 0 ? 'text-emerald' : ''}`} style={{ fontSize: 24, fontWeight: 750, marginTop: 2 }}>
              {tx.tx_type === 'income' || tx.amount < 0 ? '+' : ''}{fmtMoney(Math.abs(tx.amount))}
              {tx.reimbursed_total ? (
                <span className="text-emerald" style={{ fontSize: 13, fontWeight: 600, marginLeft: 8 }}>
                  Net {fmtMoney(tx.net_amount ?? tx.amount)}
                </span>
              ) : null}
            </div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close transaction details">
            <X size={16} />
          </button>
        </div>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <span className="badge badge-slate">Source: {tx.source}</span>
          {splitParentId && <span className="badge badge-sky">Split Child</span>}
          {isExcluded && <span className="badge badge-rose">Hidden / Excluded</span>}
          {tx.pending && <span className="badge badge-amber">Pending</span>}
          {tx.is_manual && <span className="badge badge-sky">Manual</span>}
          {tx.reimbursed_total ? (
            <span className="badge badge-emerald">AA Reimbursed -{fmtMoney(tx.reimbursed_total)}</span>
          ) : null}
          {tx.reimburses_tx_id && (
            <span className="badge badge-emerald">Offsetting Expense ({fmtMoney(tx.reimbursement_amount || Math.abs(tx.amount))})</span>
          )}
          {tx.raw_merchant && tx.raw_merchant !== tx.merchant && (
            <span className="badge badge-slate" title={tx.raw_merchant}>Raw: {tx.raw_merchant.slice(0, 28)}</span>
          )}
        </div>

        {/* Matched Order Receipt Box */}
        {matchedReceipt && (
          <div style={{ background: 'var(--bg-elevated)', border: '1px solid rgba(56,189,248,0.28)', borderRadius: 11, padding: 11, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12.5, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <Receipt size={13} className="text-sky" /> Matched {matchedReceipt.vendor} Order {matchedReceipt.order_id ? `#${matchedReceipt.order_id}` : ''}
              </span>
              {matchedReceipt.is_split ? (
                <span className="badge badge-emerald">Split ✓</span>
              ) : matchedReceipt.items.length >= 2 ? (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={saving}
                  onClick={async () => {
                    setSaving(true);
                    try {
                      await onSplitFromReceipt(matchedReceipt.id, tx.id);
                      onClose();
                    } catch {
                      // toast shown by caller
                    } finally {
                      setSaving(false);
                    }
                  }}
                >
                  <Split size={12} /> Auto-Split ({matchedReceipt.items.length})
                </button>
              ) : null}
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
              {matchedReceipt.items.map((it, i) => (
                <span key={i} className="badge badge-slate badge-wrap">
                  {it.quantity > 1 ? `${it.quantity}× ` : ''}{it.name} · {fmtMoney(it.price)}
                </span>
              ))}
            </div>
          </div>
        )}

        <div className="field">
          <label htmlFor="tx-merchant">Merchant Name</label>
          <input
            id="tx-merchant"
            className="input"
            value={merchant}
            onChange={e => { setMerchant(e.target.value); setFormErr(null); }}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); handleSave(); } }}
          />
        </div>

        <div className="form-grid-2">
          <div className="field">
            <label htmlFor="tx-type">Transaction Type</label>
            <select id="tx-type" className="select" value={txType} onChange={e => setTxType(e.target.value as Transaction['tx_type'])}>
              <option value="regular">Regular Spending</option>
              <option value="income">Income</option>
              <option value="transfer">Internal Transfer</option>
              <option value="investment">Investment Trade</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="tx-cat">Category</label>
            <select id="tx-cat" className="select" value={categoryId} onChange={e => setCategoryId(e.target.value)}>
              {categories.filter(c => !c.is_hidden || c.id === categoryId).map(c => (
                <option key={c.id} value={c.id}>{c.emoji} {c.name}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="field">
          <label htmlFor="tx-tags">Tags (comma separated)</label>
          <input
            id="tx-tags"
            className="input"
            placeholder="e.g. ski-trip, reimbursable"
            value={tagsText}
            onChange={e => setTagsText(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); handleSave(); } }}
          />
        </div>

        <div className="field">
          <label htmlFor="tx-notes">Notes</label>
          <textarea id="tx-notes" className="textarea" rows={2} placeholder="Add memo..." value={notes} onChange={e => setNotes(e.target.value)} />
        </div>

        <div style={{ display: 'flex', gap: 16, padding: '4px 0' }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 13, cursor: 'pointer' }}>
            <input type="checkbox" checked={reviewed} onChange={e => setReviewed(e.target.checked)} />
            Reviewed
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 13, cursor: 'pointer' }}>
            <input type="checkbox" checked={isRecurring} onChange={e => setIsRecurring(e.target.checked)} />
            Recurring Bill
          </label>
        </div>

        {formErr && (
          <div role="alert" className="form-alert">
            {formErr}
          </div>
        )}

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-primary" style={{ flex: 1 }} onClick={handleSave} disabled={saving}>
            <Check size={14} /> Save Changes
          </button>
          <button type="button" className="btn" onClick={handleRule} disabled={saving} title="Always apply this merchant name & category to future syncs">
            <Wand2 size={14} /> Save Rule
          </button>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {splitParentId ? (
            <InlineConfirmButton
              label="Unsplit"
              ariaLabel={`Unsplit ${tx.merchant} and restore original transaction`}
              confirmLabel="Confirm Unsplit?"
              icon={<Split size={13} />}
              className="btn btn-sm"
              disabled={saving}
              onConfirm={async () => {
                setSaving(true);
                try {
                  await onSave({ id: splitParentId, excluded: false });
                  onClose();
                } catch (err: any) {
                  setFormErr(String(err?.message || err || 'Failed to unsplit transaction.'));
                } finally {
                  setSaving(false);
                }
              }}
            />
          ) : isExpense ? (
            <button type="button" className="btn btn-sm" onClick={() => setShowSplit(v => !v)}>
              <Split size={13} /> {showSplit ? 'Cancel Split' : 'Split'}
            </button>
          ) : null}
          {(isExpense || isInflowCandidate) && (
            <button type="button" className="btn btn-sm" onClick={() => setShowReimb(v => !v)}>
              <Link2 size={13} /> {isExpense ? 'AA Reimburse' : 'Offset Expense'}
            </button>
          )}
          {canAskAgent && (
            <button type="button" className="btn btn-sm" onClick={() => onAskAgent(tx)}>
              <Sparkles size={13} /> Ask AGY
            </button>
          )}
          {isExcluded ? (
            <button
              type="button"
              className="btn btn-sm text-emerald"
              style={{ marginLeft: 'auto' }}
              disabled={saving}
              onClick={async () => {
                setSaving(true);
                try {
                  await onSave({ id: tx.id, excluded: false });
                  onClose();
                } catch (err: any) {
                  setFormErr(String(err?.message || err || 'Failed to restore transaction.'));
                } finally {
                  setSaving(false);
                }
              }}
            >
              Restore
            </button>
          ) : (
            <InlineConfirmButton
              label="Hide"
              ariaLabel={`Hide ${tx.merchant}`}
              confirmLabel="Confirm Hide?"
              icon={<Trash2 size={13} />}
              className="btn btn-sm text-rose"
              wrapStyle={{ marginLeft: 'auto' }}
              disabled={saving}
              onConfirm={async () => {
                setSaving(true);
                try {
                  await onSave({ id: tx.id, excluded: true, reviewed: true });
                  onClose();
                } finally {
                  setSaving(false);
                }
              }}
            />
          )}
        </div>

        {/* Linked Reimbursements Summary */}
        {linkedReimbs.length > 0 && (
          <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: 11, padding: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ fontSize: 12, fontWeight: 650 }}>Paired AA Reimbursements</div>
            {linkedReimbs.map(lr => (
              <div key={lr.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, gap: 6 }}>
                <span style={{ minWidth: 0, wordBreak: 'break-word' }}>{lr.date} · {lr.merchant} (<strong className="text-emerald">-{fmtMoney(lr.amount)}</strong>)</span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={saving}
                  onClick={async () => {
                    setSaving(true);
                    try {
                      await onUnlinkReimbursement(lr.id);
                      onClose();
                    } catch {
                      // toast shown by caller
                    } finally {
                      setSaving(false);
                    }
                  }}
                >
                  <Unlink size={12} /> Unlink
                </button>
              </div>
            ))}
          </div>
        )}

        {tx.reimburses_tx_id && (
          <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: 11, padding: 10, display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, gap: 6 }}>
            <span style={{ minWidth: 0, wordBreak: 'break-all' }}>Paired to expense <code>{tx.reimburses_tx_id}</code></span>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={saving}
              onClick={async () => {
                setSaving(true);
                try {
                  await onUnlinkReimbursement(tx.id);
                  onClose();
                } catch {
                  // toast shown by caller
                } finally {
                  setSaving(false);
                }
              }}
            >
              <Unlink size={12} /> Unlink
            </button>
          </div>
        )}

        {/* AA Reimbursement Pairing Picker (Cross-Month Search Enabled) */}
        {showReimb && (
          <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: 12, padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontSize: 12.5, fontWeight: 650 }}>
              {isExpense ? 'Link an incoming Venmo / Zelle / Refund (any month) to offset this expense' : 'Apply this inflow to offset an expense (any month)'}
            </div>
            <input
              className="input"
              style={{ padding: '6px 9px', fontSize: 12.5 }}
              placeholder="Search merchant, date (2026-11), or amount across all months..."
              aria-label="Search pairing candidates"
              value={pairQuery}
              onChange={e => setPairQuery(e.target.value)}
            />
            <select
              className="select"
              aria-label="Select transaction to pair"
              value={selectedPairId}
              onChange={e => { setSelectedPairId(e.target.value); setPairErr(''); }}
            >
              <option value="">Choose transaction ({pairCandidates.length} found)…</option>
              {pairCandidates.map(c => (
                <option key={c.id} value={c.id}>
                  {c.date} · {c.merchant} · {fmtMoney(Math.abs(c.amount))} ({c.account_name})
                </option>
              ))}
            </select>
            <div className="field">
              <label htmlFor="pair-amt">Offset Amount ($) — leave blank for full amount</label>
              <input
                id="pair-amt"
                className="input tabular"
                type="number"
                step="0.01"
                min="0.01"
                placeholder="Full amount"
                value={pairAmt}
                onChange={e => { setPairAmt(e.target.value); setPairErr(''); }}
              />
            </div>
            {pairErr && (
              <div role="alert" className="form-alert">
                {pairErr}
              </div>
            )}
            <button type="button" className="btn btn-primary btn-sm" disabled={!selectedPairId || saving} onClick={handlePairSubmit}>
              <Link2 size={13} /> Save AA Pairing
            </button>
          </div>
        )}

        {/* Split Editor */}
        {showSplit && (
          <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: 12, padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12.5, fontWeight: 650 }}>Split {fmtMoney(tx.amount)} across categories</span>
              <button type="button" className="btn btn-sm" onClick={handleAddSplitLeg} disabled={saving}>
                <Plus size={12} /> Add Split
              </button>
            </div>
            {splits.map((sp, i) => (
              <div key={i} style={{ display: 'grid', gridTemplateColumns: splits.length > 2 ? '92px 1fr 30px' : '92px 1fr', gap: 6, alignItems: 'center' }}>
                <input
                  className="input tabular"
                  type="number"
                  step="0.01"
                  min="0.01"
                  aria-label={`Split ${i + 1} amount`}
                  value={sp.amount}
                  onChange={e => handleSplitAmountChange(i, e.target.value)}
                />
                <select
                  className="select"
                  aria-label={`Split ${i + 1} category`}
                  value={sp.category_id}
                  onChange={e => {
                    const next = [...splits];
                    next[i] = { ...next[i], category_id: e.target.value };
                    setSplits(next);
                  }}
                >
                  {categories.filter(c => !c.is_hidden || c.id === sp.category_id).map(c => (
                    <option key={c.id} value={c.id}>{c.emoji} {c.name}</option>
                  ))}
                </select>
                {splits.length > 2 && (
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Remove split ${i + 1}`}
                    onClick={() => handleRemoveSplitLeg(i)}
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
            ))}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }} className="tabular">
              <span className="text-muted">Split total: <strong>{fmtMoney(splitStats.sum)}</strong> / {fmtMoney(tx.amount)}</span>
              {splitStats.balanced ? (
                <span className="badge badge-emerald">Balanced ✓</span>
              ) : (
                <span className="badge badge-rose">
                  {splitStats.diff > 0 ? `${fmtMoney(splitStats.diff)} remaining` : `${fmtMoney(Math.abs(splitStats.diff))} over`}
                </span>
              )}
            </div>
            {splitErr && <div role="alert" className="form-alert">{splitErr}</div>}
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={handleSplitSubmit}
              disabled={saving || !splitStats.balanced}
            >
              Apply Split ({splits.length} legs)
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
