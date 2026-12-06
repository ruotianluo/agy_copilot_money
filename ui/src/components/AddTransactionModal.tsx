import React, { useEffect, useRef, useState } from 'react';
import { X, Plus } from 'lucide-react';
import type { Account, CategoryBudget } from '../types';
import { resolveDefaultCategoryId } from '../format';
import { useI18n } from '../i18n';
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
  const { tr, catName } = useI18n();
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
      setFormErr(tr('Please choose a valid transaction date.', '请选择有效的交易日期。'));
      return;
    }
    if (!merchant.trim()) {
      setFormErr(tr('Please enter a merchant or description.', '请输入商户或描述。'));
      return;
    }
    const amt = Number(amount);
    if (amount.trim() === '' || !Number.isFinite(amt) || amt === 0) {
      setFormErr(tr('Please enter a valid non-zero amount.', '请输入有效的非零金额。'));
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
      setFormErr(String(err?.message || err || tr('Failed to add transaction.', '添加交易失败。')));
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
        aria-label={tr('Add Manual Transaction', '添加手动交易')}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 style={{ margin: 0, fontSize: 16 }}>{tr('Add Manual Transaction', '添加手动交易')}</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={tr('Close', '关闭')}><X size={16} /></button>
        </div>

        <div className="form-grid-2">
          <div className="field">
            <label htmlFor="mt-date">{tr('Date', '日期')}</label>
            <input id="mt-date" className="input" type="date" value={date} onChange={e => { setDate(e.target.value); setFormErr(null); }} required />
          </div>
          <div className="field">
            <label htmlFor="mt-type">{tr('Type', '类型')}</label>
            <select id="mt-type" className="select" value={txType} onChange={e => setTxType(e.target.value as any)}>
              <option value="regular">{tr('Spending (Expense)', '消费支出')}</option>
              <option value="income">{tr('Income / Reimbursement', '收入 / 报销')}</option>
              <option value="transfer">{tr('Internal Transfer', '内部转账')}</option>
            </select>
          </div>
        </div>

        <div className="form-grid-2">
          <div className="field">
            <label htmlFor="mt-merch">{tr('Merchant / Description', '商户 / 描述')}</label>
            <input
              id="mt-merch"
              className="input"
              placeholder={tr('e.g. Farmers Market Cash, Venmo Dinner', '如：农贸市场现金、Venmo 聚餐')}
              value={merchant}
              onChange={e => { setMerchant(e.target.value); setFormErr(null); }}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="mt-amt">{tr('Amount ($)', '金额 ($)')}</label>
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
            <label htmlFor="mt-cat">{tr('Category', '分类')}</label>
            <select id="mt-cat" className="select" value={categoryId} onChange={e => setCategoryId(e.target.value)}>
              {categories.filter(c => !c.is_hidden || c.id === categoryId).map(c => (
                <option key={c.id} value={c.id}>{c.emoji} {catName(c)}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="mt-acct">{tr('Account', '账户')}</label>
            <select id="mt-acct" className="select" value={accountId} onChange={e => setAccountId(e.target.value)}>
              <option value="">{tr('Cash / Venmo (Manual)', '现金 / Venmo（手动）')}</option>
              {accounts.map(a => (
                <option key={a.id} value={a.id}>{a.institution} · {a.name} {a.mask ? `••${a.mask}` : ''}</option>
              ))}
            </select>
          </div>
        </div>

        {!accountId && (
          <div className="field">
            <label htmlFor="mt-acct-name">{tr('Wallet / Account Label', '钱包 / 账户名称')}</label>
            <input id="mt-acct-name" className="input" value={accountName} onChange={e => setAccountName(e.target.value)} />
          </div>
        )}

        <div className="field">
          <label htmlFor="mt-tags">{tr('Tags (comma separated)', '标签（英文逗号分隔）')}</label>
          <input id="mt-tags" className="input" placeholder={tr('e.g. ski-trip, aa-split, cash', '如：滑雪、AA平摊、现金')} value={tagsText} onChange={e => setTagsText(e.target.value)} />
        </div>

        <div className="field">
          <label htmlFor="mt-notes">{tr('Notes', '备注')}</label>
          <textarea id="mt-notes" className="textarea" rows={2} placeholder={tr('Item details or who you split with...', '商品明细或平摊对象...')} value={notes} onChange={e => setNotes(e.target.value)} />
        </div>

        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 12.5, cursor: 'pointer' }}>
          <input type="checkbox" checked={isRecurring} onChange={e => setIsRecurring(e.target.checked)} />
          {tr('Mark as recurring bill', '标记为固定账单')}
        </label>

        {formErr && (
          <div role="alert" className="form-alert">
            {formErr}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn" onClick={onClose}>{tr('Cancel', '取消')}</button>
          <button type="button" className="btn btn-primary" disabled={saving} onClick={submit}>
            <Plus size={14} /> {tr('Add Transaction', '添加交易')}
          </button>
        </div>
      </div>
    </div>
  );
};
