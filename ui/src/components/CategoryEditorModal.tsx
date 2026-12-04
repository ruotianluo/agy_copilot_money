import React, { useEffect, useRef, useState } from 'react';
import { X, Save, Trash2, Plus, RotateCcw } from 'lucide-react';
import type { Account, CategoryBudget, Rule } from '../types';
import { fmtMoney, fmtMonthShort } from '../format';
import { InlineConfirmButton } from './InlineConfirmButton';
import { useDialogA11y } from './useDialogA11y';

const COLOR_SWATCHES = ['#6366F1', '#10B981', '#F59E0B', '#EC4899', '#8B5CF6', '#0EA5E9', '#F43F5E', '#14B8A6', '#22C55E', '#A855F7', '#38BDF8', '#94A3B8'];
const YEAR_MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

function isValidYearMonth(s: string): boolean {
  if (!YEAR_MONTH_RE.test(s)) return false;
  const year = Number(s.slice(0, 4));
  return year >= 1970 && year <= 2100;
}

interface CatModalProps {
  open: boolean;
  editing: CategoryBudget | null;
  existingGroups: string[];
  paceMonth?: string;
  onClose: () => void;
  onSave: (payload: Record<string, unknown>, isEdit: boolean) => Promise<void>;
  onDelete?: (id: string) => Promise<void>;
}

export const CategoryEditorModal: React.FC<CatModalProps> = ({
  open,
  editing,
  existingGroups,
  paceMonth,
  onClose,
  onSave,
  onDelete,
}) => {
  const [name, setName] = useState('');
  const [emoji, setEmoji] = useState('🏷️');
  const [color, setColor] = useState('#38BDF8');
  const [parentGroup, setParentGroup] = useState('Lifestyle');
  const [budget, setBudget] = useState('300');
  const [rollover, setRollover] = useState(false);
  const [rolloverStartMonth, setRolloverStartMonth] = useState('');
  const [rolloverBalance, setRolloverBalance] = useState('0');
  const [rolloverError, setRolloverError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [excludeFromBudget, setExcludeFromBudget] = useState(false);
  const [isHidden, setIsHidden] = useState(false);
  const [saving, setSaving] = useState(false);

  const prevInitKeyRef = useRef<string | null>(null);
  const { dialogRef, overlayProps } = useDialogA11y(open, onClose);

  useEffect(() => {
    if (!open) {
      prevInitKeyRef.current = null;
      return;
    }
    const initKey = editing ? `edit:${editing.id}` : 'new';
    if (prevInitKeyRef.current === initKey) return;
    prevInitKeyRef.current = initKey;

    if (editing) {
      setName(editing.name);
      setEmoji(editing.emoji);
      setColor(editing.color);
      setParentGroup(editing.parent_group || 'Lifestyle');
      setBudget(String(editing.monthly_budget ?? 0));
      setRollover(Boolean(editing.rollover_enabled));
      setRolloverStartMonth(editing.rollover_start_month || '');
      setRolloverBalance(String(editing.rollover_balance ?? 0));
      setRolloverError(null);
      setSubmitError(null);
      setExcludeFromBudget(Boolean(editing.exclude_from_budget));
      setIsHidden(Boolean(editing.is_hidden));
    } else {
      setName('');
      setEmoji('🏷️');
      setColor('#38BDF8');
      setParentGroup(existingGroups[0] || 'Lifestyle');
      setBudget('300');
      setRollover(false);
      setRolloverStartMonth('');
      setRolloverBalance('0');
      setRolloverError(null);
      setSubmitError(null);
      setExcludeFromBudget(false);
      setIsHidden(false);
    }
  }, [open, editing, existingGroups]);

  if (!open) return null;

  const submit = async (e?: React.SyntheticEvent) => {
    e?.preventDefault();
    if (saving) return;
    if (!name.trim()) {
      setSubmitError('Please enter a category name.');
      return;
    }

    const trimmedBudget = budget.trim();
    const parsedBudget = trimmedBudget === '' ? 0 : Number(trimmedBudget);
    if (!Number.isFinite(parsedBudget) || parsedBudget < 0) {
      setSubmitError('Monthly budget must be a valid non-negative number.');
      return;
    }

    const trimmedStart = rolloverStartMonth.trim();
    const trimmedBal = rolloverBalance.trim();
    const parsedBal = trimmedBal === '' ? 0 : Number(trimmedBal);
    if (rollover) {
      if (trimmedStart && !isValidYearMonth(trimmedStart)) {
        setRolloverError('Start month must use YYYY-MM format (1970-01 to 2100-12, e.g. 2026-11).');
        return;
      }
      if (!Number.isFinite(parsedBal)) {
        setRolloverError('Balance adjustment must be a valid number.');
        return;
      }
    }
    setRolloverError(null);
    setSubmitError(null);

    setSaving(true);
    try {
      await onSave(
        {
          ...(editing ? { id: editing.id } : {}),
          name: name.trim(),
          emoji: emoji.trim() || '🏷️',
          color,
          parent_group: parentGroup.trim() || 'Lifestyle',
          monthly_budget: Math.round(parsedBudget * 100) / 100 || 0,
          rollover_enabled: rollover,
          ...(rollover
            ? {
                rollover_start_month: trimmedStart || null,
                rollover_balance: Math.round(parsedBal * 100) / 100 || 0,
              }
            : {}),
          exclude_from_budget: excludeFromBudget,
          is_hidden: isHidden,
        },
        Boolean(editing)
      );
      onClose();
    } catch (err: any) {
      setSubmitError(String(err?.message || err || 'Failed to save category.'));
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
        aria-label={editing ? 'Edit Category' : 'New Category'}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 style={{ margin: 0, fontSize: 16 }}>{editing ? `Edit Category · ${editing.name}` : 'New Category'}</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '78px 1fr', gap: 10 }}>
          <div className="field">
            <label htmlFor="cat-emoji">Emoji</label>
            <input id="cat-emoji" className="input" style={{ textAlign: 'center', fontSize: 18 }} value={emoji} onChange={e => setEmoji(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="cat-name">Category Name</label>
            <input
              id="cat-name"
              className="input"
              placeholder="e.g. Pets, Coffee, Childcare"
              value={name}
              onChange={e => { setName(e.target.value); setSubmitError(null); }}
              required
            />
          </div>
        </div>

        <div className="form-grid-2">
          <div className="field">
            <label htmlFor="cat-group">Category Group</label>
            <input id="cat-group" className="input" list="cat-group-options" value={parentGroup} onChange={e => setParentGroup(e.target.value)} />
            <datalist id="cat-group-options">
              {[...new Set(['Essentials', 'Lifestyle', 'Family', 'Savings & Goals', 'Other', ...existingGroups])].map(g => (
                <option key={g} value={g} />
              ))}
            </datalist>
          </div>
          <div className="field">
            <label htmlFor="cat-budget">Monthly Budget ($)</label>
            <input
              id="cat-budget"
              className="input tabular"
              type="number"
              min="0"
              step="0.01"
              value={budget}
              onChange={e => {
                setBudget(e.target.value);
                setSubmitError(null);
              }}
            />
          </div>
        </div>

        <div className="field">
          <label>Accent Color</label>
          <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap' }}>
            {COLOR_SWATCHES.map(sw => (
              <button
                key={sw}
                type="button"
                aria-label={`Color ${sw}`}
                aria-pressed={color === sw}
                onClick={() => setColor(sw)}
                style={{
                  width: 24,
                  height: 24,
                  borderRadius: 999,
                  background: sw,
                  border: color === sw ? '2px solid var(--bg-sidebar)' : '2px solid transparent',
                  cursor: 'pointer',
                  boxShadow: color === sw ? `0 0 0 2px ${sw}` : 'none',
                }}
              />
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '4px 0' }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
            <input type="checkbox" checked={rollover} onChange={e => setRollover(e.target.checked)} />
            Enable monthly auto-rollover (carry surplus/deficit to next month)
          </label>
          {rollover && (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 9,
                padding: '10px 12px',
                borderRadius: 10,
                background: 'var(--bg-elevated)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  {editing && editing.rollover_enabled ? (
                    <>
                      Current carry-in:{' '}
                      <strong className={`tabular ${editing.computed_rollover >= 0 ? 'text-emerald' : 'text-rose'}`}>
                        {editing.computed_rollover >= 0 ? '+' : ''}{fmtMoney(editing.computed_rollover)}
                      </strong>
                    </>
                  ) : (
                    <strong>Rollover Settings</strong>
                  )}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  {paceMonth && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      title={`Reset rollover tracking to $0 starting from ${paceMonth}`}
                      onClick={() => {
                        setRolloverStartMonth(paceMonth);
                        setRolloverBalance('0');
                        setRolloverError(null);
                      }}
                    >
                      <RotateCcw size={11} /> Reset to {fmtMonthShort(paceMonth)}
                    </button>
                  )}
                  {rolloverStartMonth && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      title="Clear start month to accumulate from earliest history"
                      onClick={() => {
                        setRolloverStartMonth('');
                        setRolloverError(null);
                      }}
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(165px, 1fr))', gap: 10 }}>
                <div className="field">
                  <label htmlFor="cat-rollover-start">Start Month (YYYY-MM)</label>
                  <input
                    id="cat-rollover-start"
                    className="input tabular"
                    type="month"
                    min="1970-01"
                    max="2100-12"
                    placeholder="YYYY-MM"
                    value={rolloverStartMonth}
                    onChange={e => {
                      setRolloverStartMonth(e.target.value);
                      setRolloverError(null);
                      setSubmitError(null);
                    }}
                  />
                </div>
                <div className="field">
                  <label htmlFor="cat-rollover-balance">Balance Adjustment ($)</label>
                  <input
                    id="cat-rollover-balance"
                    className="input tabular"
                    type="number"
                    step="0.01"
                    placeholder="0.00"
                    value={rolloverBalance}
                    onChange={e => {
                      setRolloverBalance(e.target.value);
                      setRolloverError(null);
                      setSubmitError(null);
                    }}
                  />
                </div>
              </div>

              {rolloverError && (
                <div role="alert" className="form-alert">
                  {rolloverError}
                </div>
              )}

              <div style={{ fontSize: 11, color: 'var(--text-muted)', lineHeight: 1.4 }}>
                Leave start month blank to roll from earliest history. Adjustment (+ or −) adds to the starting carry-in.
                {excludeFromBudget || isHidden
                  ? ` Rollover is paused while ${excludeFromBudget && isHidden ? 'excluded from budget and hidden' : excludeFromBudget ? 'excluded from budget' : 'hidden'}.`
                  : ''}
              </div>
            </div>
          )}
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
            <input type="checkbox" checked={excludeFromBudget} onChange={e => setExcludeFromBudget(e.target.checked)} />
            Exclude from total monthly budget &amp; Spending Pace
          </label>
          {editing && editing.id !== 'other' && (
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
              <input type="checkbox" checked={isHidden} onChange={e => setIsHidden(e.target.checked)} />
              Hide category from active budgets list
            </label>
          )}
        </div>

        {submitError && (
          <div role="alert" className="form-alert">
            {submitError}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 4, flexWrap: 'wrap' }}>
          {editing && editing.id !== 'other' && onDelete ? (
            <InlineConfirmButton
              label="Delete"
              ariaLabel={`Delete category ${editing.name}`}
              confirmLabel="Confirm Delete?"
              icon={<Trash2 size={13} />}
              className="btn btn-sm text-rose"
              disabled={saving}
              onConfirm={async () => {
                setSubmitError(null);
                setSaving(true);
                try {
                  await onDelete(editing.id);
                  onClose();
                } catch (err: any) {
                  setSubmitError(String(err?.message || err || 'Failed to delete category.'));
                } finally {
                  setSaving(false);
                }
              }}
            />
          ) : <span />}
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            <button type="button" className="btn btn-primary" disabled={saving} onClick={submit}>
              <Save size={14} /> {editing ? 'Save Changes' : 'Create Category'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

interface RuleModalProps {
  open: boolean;
  editing: Rule | null;
  categories: CategoryBudget[];
  accounts: Account[];
  onClose: () => void;
  onSave: (payload: Record<string, unknown>, isEdit: boolean) => Promise<void>;
}

export const RuleEditorModal: React.FC<RuleModalProps> = ({
  open,
  editing,
  categories,
  accounts,
  onClose,
  onSave,
}) => {
  const [pattern, setPattern] = useState('');
  const [matchField, setMatchField] = useState('merchant');
  const [minAmount, setMinAmount] = useState('');
  const [maxAmount, setMaxAmount] = useState('');
  const [accountId, setAccountId] = useState('');
  const [direction, setDirection] = useState('any');
  const [renameTo, setRenameTo] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [txType, setTxType] = useState('');
  const [addTags, setAddTags] = useState('');
  const [markRecurring, setMarkRecurring] = useState(false);
  const [applyExisting, setApplyExisting] = useState(true);
  const [formErr, setFormErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const prevInitKeyRef = useRef<string | null>(null);
  const { dialogRef, overlayProps } = useDialogA11y(open, onClose);

  useEffect(() => {
    if (!open) {
      prevInitKeyRef.current = null;
      return;
    }
    const initKey = editing ? `edit:${editing.id}` : 'new';
    if (prevInitKeyRef.current === initKey) return;
    prevInitKeyRef.current = initKey;

    if (editing) {
      setPattern(editing.match_pattern || '');
      setMatchField(editing.match_field || 'merchant');
      setMinAmount(editing.min_amount != null ? String(editing.min_amount) : '');
      setMaxAmount(editing.max_amount != null ? String(editing.max_amount) : '');
      setAccountId(editing.account_id || '');
      setDirection(editing.direction || 'any');
      setRenameTo(editing.rename_to || '');
      setCategoryId(editing.category_id || '');
      setTxType(editing.tx_type || '');
      setAddTags((editing.add_tags || []).join(', '));
      setMarkRecurring(Boolean(editing.mark_recurring));
      setApplyExisting(true);
    } else {
      setPattern('');
      setMatchField('merchant');
      setMinAmount('');
      setMaxAmount('');
      setAccountId('');
      setDirection('any');
      setRenameTo('');
      setCategoryId('');
      setTxType('');
      setAddTags('');
      setMarkRecurring(false);
      setApplyExisting(true);
    }
    setFormErr(null);
  }, [open, editing]);

  if (!open) return null;

  const submit = async (e?: React.SyntheticEvent) => {
    e?.preventDefault();
    if (saving) return;

    const minNum = minAmount.trim() !== '' ? Number(minAmount) : null;
    const maxNum = maxAmount.trim() !== '' ? Number(maxAmount) : null;
    if (minNum !== null && !Number.isFinite(minNum)) {
      setFormErr('Min amount must be a valid number.');
      return;
    }
    if (maxNum !== null && !Number.isFinite(maxNum)) {
      setFormErr('Max amount must be a valid number.');
      return;
    }
    if (minNum !== null && maxNum !== null && minNum > maxNum) {
      setFormErr('Min amount must be less than or equal to Max amount.');
      return;
    }

    const hasCondition =
      pattern.trim().length > 0 ||
      minNum !== null ||
      maxNum !== null ||
      Boolean(accountId) ||
      direction !== 'any';
    if (!hasCondition) {
      setFormErr('Add at least one match condition (contains text, amount range, direction, or account).');
      return;
    }

    const parsedTags = addTags.split(',').map(s => s.trim()).filter(Boolean);
    const hasAction =
      renameTo.trim().length > 0 ||
      Boolean(categoryId) ||
      Boolean(txType) ||
      parsedTags.length > 0 ||
      markRecurring;
    if (!hasAction) {
      setFormErr('Choose at least one action to apply (rename, category, transaction type, tags, or recurring).');
      return;
    }

    setFormErr(null);
    setSaving(true);
    try {
      await onSave(
        {
          ...(editing ? { id: editing.id } : {}),
          match_pattern: pattern.trim(),
          match_field: matchField,
          min_amount: minNum,
          max_amount: maxNum,
          account_id: accountId || null,
          direction,
          rename_to: renameTo.trim() || (editing ? null : undefined),
          category_id: categoryId || (editing ? null : undefined),
          tx_type: txType || (editing ? null : undefined),
          add_tags: parsedTags,
          mark_recurring: markRecurring,
          apply_existing: applyExisting,
        },
        Boolean(editing)
      );
      onClose();
    } catch (err: any) {
      setFormErr(String(err?.message || err || 'Failed to save rule.'));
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
        style={{ maxWidth: 560 }}
        onClick={e => e.stopPropagation()}
        onKeyDown={e => { if (e.key === 'Enter' && (e.target as HTMLElement)?.tagName === 'INPUT') { e.preventDefault(); submit(); } }}
        role="dialog"
        aria-modal="true"
        aria-label="Multi-Condition Rule Editor"
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 style={{ margin: 0, fontSize: 16 }}>{editing ? 'Edit Multi-Condition Rule' : 'New Multi-Condition Rule'}</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>

        <div className="text-sky" style={{ fontSize: 11.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
          1. Match Conditions (ALL filled conditions must match)
        </div>

        <div className="form-grid-2">
          <div className="field">
            <label htmlFor="rule-pat">Contains Text (optional)</label>
            <input id="rule-pat" className="input" placeholder="e.g. amazon, venmo, starbucks" value={pattern} onChange={e => { setPattern(e.target.value); setFormErr(null); }} />
          </div>
          <div className="field">
            <label htmlFor="rule-field">Match Field</label>
            <select id="rule-field" className="select" value={matchField} onChange={e => setMatchField(e.target.value)}>
              <option value="merchant">Merchant</option>
              <option value="raw_merchant">Raw Descriptor</option>
              <option value="notes">Notes</option>
              <option value="any">Any Field</option>
            </select>
          </div>
        </div>

        <div className="form-grid-3">
          <div className="field">
            <label htmlFor="rule-min">Min Amount ($)</label>
            <input id="rule-min" className="input tabular" type="number" step="0.01" placeholder="Any" value={minAmount} onChange={e => { setMinAmount(e.target.value); setFormErr(null); }} />
          </div>
          <div className="field">
            <label htmlFor="rule-max">Max Amount ($)</label>
            <input id="rule-max" className="input tabular" type="number" step="0.01" placeholder="Any" value={maxAmount} onChange={e => { setMaxAmount(e.target.value); setFormErr(null); }} />
          </div>
          <div className="field">
            <label htmlFor="rule-dir">Direction</label>
            <select id="rule-dir" className="select" value={direction} onChange={e => { setDirection(e.target.value); setFormErr(null); }}>
              <option value="any">Any</option>
              <option value="outflow">Outflow (Spend)</option>
              <option value="inflow">Inflow (Credit/Income)</option>
            </select>
          </div>
        </div>

        <div className="field">
          <label htmlFor="rule-acct">Specific Account (optional)</label>
          <select id="rule-acct" className="select" value={accountId} onChange={e => { setAccountId(e.target.value); setFormErr(null); }}>
            <option value="">Any Account</option>
            {accounts.map(a => (
              <option key={a.id} value={a.id}>{a.institution} · {a.name} {a.mask ? `••${a.mask}` : ''}</option>
            ))}
          </select>
        </div>

        <div className="text-emerald" style={{ fontSize: 11.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', marginTop: 4 }}>
          2. Actions to Apply
        </div>

        <div className="form-grid-2">
          <div className="field">
            <label htmlFor="rule-rename">Rename Merchant To</label>
            <input id="rule-rename" className="input" placeholder="Keep existing" value={renameTo} onChange={e => { setRenameTo(e.target.value); setFormErr(null); }} />
          </div>
          <div className="field">
            <label htmlFor="rule-cat">Assign Category</label>
            <select id="rule-cat" className="select" value={categoryId} onChange={e => { setCategoryId(e.target.value); setFormErr(null); }}>
              <option value="">No change</option>
              {categories.filter(c => !c.is_hidden || c.id === categoryId).map(c => (
                <option key={c.id} value={c.id}>{c.emoji} {c.name}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="form-grid-2">
          <div className="field">
            <label htmlFor="rule-type">Set Transaction Type</label>
            <select id="rule-type" className="select" value={txType} onChange={e => { setTxType(e.target.value); setFormErr(null); }}>
              <option value="">No change</option>
              <option value="regular">Regular Spending</option>
              <option value="income">Income</option>
              <option value="transfer">Internal Transfer</option>
              <option value="investment">Investment Trade</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="rule-tags">Auto-Add Tags (comma sep)</label>
            <input id="rule-tags" className="input" placeholder="e.g. reimbursable, kids" value={addTags} onChange={e => { setAddTags(e.target.value); setFormErr(null); }} />
          </div>
        </div>

        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 12.5, cursor: 'pointer' }}>
            <input type="checkbox" checked={markRecurring} onChange={e => { setMarkRecurring(e.target.checked); setFormErr(null); }} />
            Mark as Recurring Bill
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 12.5, cursor: 'pointer' }}>
            <input type="checkbox" checked={applyExisting} onChange={e => setApplyExisting(e.target.checked)} />
            Apply retroactively to matching transactions
          </label>
        </div>

        {formErr && (
          <div role="alert" className="form-alert">
            {formErr}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={saving} onClick={submit}>
            <Plus size={14} /> {editing ? 'Update Rule' : 'Create & Apply Rule'}
          </button>
        </div>
      </div>
    </div>
  );
};
