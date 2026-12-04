import React, { useEffect, useRef, useState } from 'react';
import { X, Plus } from 'lucide-react';
import type { Account, CategoryBudget } from '../types';
import { resolveDefaultCategoryId } from '../format';
import { useDialogA11y } from './useDialogA11y';

interface Props {
  open: boolean;
  defaultDate: string;
  categories: CategoryBudget[];
  accounts: Account[];
  onClose: () => void;
  onCreate: (payload: Record<string, unknown>) => Promise<void>;
}

export const AddTransactionModal: React.FC<Props> = ({
  open,
  defaultDate,
  categories,
  accounts,
  onClose,
  onCreate,
}) => {
  const [date, setDate] = useState(defaultDate);
  const [merchant, setMerchant] = useState('');
  const [amount, setAmount] = useState('');
  const [txType, setTxType] = useState<'regular' | 'income' | 'transfer'>('regular');
  const [categoryId, setCategoryId] = useState(() => resolveDefaultCategoryId(categories, 'dining'));
  const [accountId, setAccountId] = useState('');
  const [accountName, setAccountName] = useState('Cash / Venmo Wallet');
  const [notes, setNotes] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [isRecurring, setIsRecurring] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const wasOpenRef = useRef(false);
  const { dialogRef, overlayProps } = useDialogA11y(open, onClose);

  // Initialize draft fields ONLY on open transition false -> true (never overwrite typing on background refresh)
  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setDate(defaultDate);
      setMerchant('');
      setAmount('');
      setTxType('regular');
      setCategoryId(resolveDefaultCategoryId(categories, 'dining'));
      setAccountId('');
      setAccountName('Cash / Venmo Wallet');
      setNotes('');
      setTagsText('');
      setIsRecurring(false);
      setFormErr(null);
    }
    wasOpenRef.current = open;
  }, [open, defaultDate, categories]);

  useEffect(() => {
    if (categories.length > 0 && !categories.some(c => c.id === categoryId)) {
      setCategoryId(resolveDefaultCategoryId(categories, 'dining'));
    }
  }, [categories, categoryId]);

  if (!open) return null;

  const submit = async (e?: React.SyntheticEvent) => {
    e?.preventDefault();
    if (saving) return;
    if (!date.trim()) {
      setFormErr('Please choose a valid transaction date.');
      return;
    }
    if (!merchant.trim()) {
      setFormErr('Please enter a merchant or description.');
      return;
    }
    const amt = Number(amount);
    if (amount.trim() === '' || !Number.isFinite(amt) || amt === 0) {
      setFormErr('Please enter a valid non-zero amount.');
      return;
    }
    setFormErr(null);
    setSaving(true);
    try {
      await onCreate({
        date,
        merchant: merchant.trim(),
        amount: amt,
        tx_type: txType,
        category_id: resolveDefaultCategoryId(categories, categoryId),
        account_id: accountId || undefined,
        account_name: accountId ? undefined : (accountName.trim() || 'Manual / Cash Wallet'),
        notes: notes.trim(),
        tags: tagsText.split(',').map(s => s.trim()).filter(Boolean),
        reviewed: true,
        is_recurring: isRecurring,
      });
      onClose();
    } catch (err: any) {
      setFormErr(String(err?.message || err || 'Failed to add transaction.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="overlay center" {...overlayProps}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="modal"
        style={{ maxWidth: 480 }}
        onClick={e => e.stopPropagation()}
        onKeyDown={e => { if (e.key === 'Enter' && (e.target as HTMLElement)?.tagName === 'INPUT') { e.preventDefault(); submit(); } }}
        role="dialog"
        aria-modal="true"
        aria-label="Add Manual Transaction"
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 style={{ margin: 0, fontSize: 16 }}>Add Manual Transaction</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>

        <div className="form-grid-2">
          <div className="field">
            <label htmlFor="mt-date">Date</label>
            <input id="mt-date" className="input" type="date" value={date} onChange={e => { setDate(e.target.value); setFormErr(null); }} required />
          </div>
          <div className="field">
            <label htmlFor="mt-type">Type</label>
            <select id="mt-type" className="select" value={txType} onChange={e => setTxType(e.target.value as any)}>
              <option value="regular">Spending (Expense)</option>
              <option value="income">Income / Reimbursement</option>
              <option value="transfer">Internal Transfer</option>
            </select>
          </div>
        </div>

        <div className="form-grid-2">
          <div className="field">
            <label htmlFor="mt-merch">Merchant / Description</label>
            <input
              id="mt-merch"
              className="input"
              placeholder="e.g. Farmers Market Cash, Venmo Dinner"
              value={merchant}
              onChange={e => { setMerchant(e.target.value); setFormErr(null); }}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="mt-amt">Amount ($)</label>
            <input
              id="mt-amt"
              className="input tabular"
              type="number"
              step="0.01"
              placeholder="45.00"
              value={amount}
              onChange={e => { setAmount(e.target.value); setFormErr(null); }}
              required
            />
          </div>
        </div>

        <div className="form-grid-2">
          <div className="field">
            <label htmlFor="mt-cat">Category</label>
            <select id="mt-cat" className="select" value={categoryId} onChange={e => setCategoryId(e.target.value)}>
              {categories.filter(c => !c.is_hidden || c.id === categoryId).map(c => (
                <option key={c.id} value={c.id}>{c.emoji} {c.name}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="mt-acct">Account</label>
            <select id="mt-acct" className="select" value={accountId} onChange={e => setAccountId(e.target.value)}>
              <option value="">Cash / Venmo (Manual)</option>
              {accounts.map(a => (
                <option key={a.id} value={a.id}>{a.institution} · {a.name} {a.mask ? `••${a.mask}` : ''}</option>
              ))}
            </select>
          </div>
        </div>

        {!accountId && (
          <div className="field">
            <label htmlFor="mt-acct-name">Wallet / Account Label</label>
            <input id="mt-acct-name" className="input" value={accountName} onChange={e => setAccountName(e.target.value)} />
          </div>
        )}

        <div className="field">
          <label htmlFor="mt-tags">Tags (comma separated)</label>
          <input id="mt-tags" className="input" placeholder="e.g. ski-trip, aa-split, cash" value={tagsText} onChange={e => setTagsText(e.target.value)} />
        </div>

        <div className="field">
          <label htmlFor="mt-notes">Notes</label>
          <textarea id="mt-notes" className="textarea" rows={2} placeholder="Item details or who you split with..." value={notes} onChange={e => setNotes(e.target.value)} />
        </div>

        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 12.5, cursor: 'pointer' }}>
          <input type="checkbox" checked={isRecurring} onChange={e => setIsRecurring(e.target.checked)} />
          Mark as recurring bill
        </label>

        {formErr && (
          <div role="alert" className="form-alert">
            {formErr}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={saving} onClick={submit}>
            <Plus size={14} /> Add Transaction
          </button>
        </div>
      </div>
    </div>
  );
};
