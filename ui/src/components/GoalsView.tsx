import React, { useEffect, useState } from 'react';
import { Plus, Target, Edit3, Trash2, CheckCircle2, AlertTriangle, X, PiggyBank } from 'lucide-react';
import type { Account, Goal } from '../types';
import { fmtMoney } from '../format';
import { useI18n } from '../i18n';
import { InlineConfirmButton } from './InlineConfirmButton';
import { useDialogA11y } from './useDialogA11y';

interface Props {
  goals: Goal[];
  accounts: Account[];
  onCreate: (payload: Record<string, unknown>) => Promise<void>;
  onUpdate: (payload: Record<string, unknown>) => Promise<void>;
  onContribute: (id: string, amount: number) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

const GOAL_COLORS = ['#10B981', '#38BDF8', '#818CF8', '#F59E0B', '#EC4899', '#14B8A6'];

export const GoalsView: React.FC<Props> = ({
  goals,
  accounts,
  onCreate,
  onUpdate,
  onContribute,
  onDelete,
}) => {
  const { tr, isZh } = useI18n();
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Goal | null>(null);
  const [contribGoalId, setContribGoalId] = useState<string | null>(null);
  const [contribVal, setContribVal] = useState('500');
  const [contribErr, setContribErr] = useState<string | null>(null);
  const [contribBusy, setContribBusy] = useState(false);

  // Form fields
  const [name, setName] = useState('');
  const [emoji, setEmoji] = useState('🎯');
  const [color, setColor] = useState('#10B981');
  const [targetAmount, setTargetAmount] = useState('');
  const [currentAmount, setCurrentAmount] = useState('0');
  const [targetDate, setTargetDate] = useState('');
  const [accountId, setAccountId] = useState('');
  const [useAccountBal, setUseAccountBal] = useState(true);
  const [monthlyContrib, setMonthlyContrib] = useState('500');
  const [notes, setNotes] = useState('');
  const [formErr, setFormErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const { dialogRef, overlayProps } = useDialogA11y(modalOpen, () => setModalOpen(false));
  const savingsAccounts = accounts.filter(a => a.account_group === 'cash' || a.account_group === 'investments');

  useEffect(() => {
    if (!modalOpen && !contribGoalId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (modalOpen) {
          e.stopPropagation();
          setModalOpen(false);
        } else if (contribGoalId) {
          setContribGoalId(null);
          setContribErr(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modalOpen, contribGoalId]);

  const openNew = () => {
    setEditing(null);
    setName('');
    setEmoji('🏡');
    setColor('#10B981');
    setTargetAmount('50000');
    setCurrentAmount('0');
    setTargetDate('2027-12-31');
    setAccountId('');
    setUseAccountBal(true);
    setMonthlyContrib('1500');
    setNotes('');
    setFormErr(null);
    setModalOpen(true);
  };

  const openEdit = (g: Goal) => {
    setEditing(g);
    setName(g.name);
    setEmoji(g.emoji);
    setColor(g.color);
    setTargetAmount(String(g.target_amount));
    setCurrentAmount(String(g.current_amount));
    setTargetDate(g.target_date || '');
    setAccountId(g.account_id || '');
    setUseAccountBal(Boolean(g.use_account_balance));
    setMonthlyContrib(String(g.monthly_contribution || 0));
    setNotes(g.notes || '');
    setFormErr(null);
    setModalOpen(true);
  };

  const submit = async (e?: React.SyntheticEvent) => {
    e?.preventDefault();
    if (saving) return;
    if (!name.trim()) {
      setFormErr(tr('Please enter a goal name.', '请输入储蓄目标名称。'));
      return;
    }
    const parsedTarget = Number(targetAmount);
    if (targetAmount.trim() === '' || !Number.isFinite(parsedTarget) || parsedTarget <= 0) {
      setFormErr(tr('Target amount must be a valid number greater than $0.', '目标金额必须大于 $0。'));
      return;
    }
    const parsedCurrent = currentAmount.trim() === '' ? 0 : Number(currentAmount);
    if (!Number.isFinite(parsedCurrent) || parsedCurrent < 0) {
      setFormErr(tr('Current saved amount must be a valid non-negative number.', '当前已存金额不能为负数。'));
      return;
    }
    const parsedMonthly = monthlyContrib.trim() === '' ? 0 : Number(monthlyContrib);
    if (!Number.isFinite(parsedMonthly) || parsedMonthly < 0) {
      setFormErr(tr('Planned monthly contribution must be a valid non-negative number.', '计划月存金额不能为负数。'));
      return;
    }
    setFormErr(null);
    setSaving(true);
    try {
      const payload = {
        ...(editing ? { id: editing.id } : {}),
        name: name.trim(),
        emoji: emoji.trim() || '🎯',
        color,
        target_amount: parsedTarget,
        current_amount: parsedCurrent,
        target_date: targetDate || null,
        account_id: accountId || null,
        use_account_balance: Boolean(accountId && useAccountBal),
        monthly_contribution: parsedMonthly,
        notes: notes.trim(),
      };
      if (editing) await onUpdate(payload);
      else await onCreate(payload);
      setModalOpen(false);
    } catch (err: any) {
      setFormErr(String(err?.message || err || tr('Failed to save goal.', '保存目标失败。')));
    } finally {
      setSaving(false);
    }
  };

  const submitContribution = async (goalId: string) => {
    if (contribBusy) return;
    const amt = Number(contribVal);
    if (contribVal.trim() === '' || !Number.isFinite(amt) || amt <= 0) {
      setContribErr(tr('Enter a contribution amount greater than $0.', '请输入大于 $0 的存入金额。'));
      return;
    }
    setContribErr(null);
    setContribBusy(true);
    try {
      await onContribute(goalId, amt);
      setContribGoalId(null);
    } catch (err: any) {
      setContribErr(String(err?.message || err || tr('Failed to log contribution.', '记录存入失败。')));
    } finally {
      setContribBusy(false);
    }
  };

  const totalTarget = goals.reduce((s, g) => s + g.target_amount, 0);
  const totalSaved = goals.reduce((s, g) => s + Math.max(0, Math.min(g.target_amount, g.current_amount)), 0);
  const totalMonthlyNeeded = goals.filter(g => !g.is_completed).reduce((s, g) => s + g.required_monthly, 0);
  const completedCount = goals.filter(g => g.is_completed).length;

  return (
    <>
      <section className="kpi-strip">
        <div className="kpi-card">
          <div className="kpi-label">{tr('Active Savings Goals', '进行中的储蓄目标')}</div>
          <div className="kpi-value tabular">{goals.length}</div>
          <div className="kpi-sub">{isZh ? `已完成 ${completedCount} 项` : `${completedCount} completed`}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">{tr('Total Saved Toward Goals', '目标累计已存')}</div>
          <div className="kpi-value tabular text-emerald">{fmtMoney(totalSaved, true)}</div>
          <div className="kpi-sub">{isZh ? `总目标 ${fmtMoney(totalTarget, true)}` : `of ${fmtMoney(totalTarget, true)} combined target`}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">{tr('Overall Completion', '总体完成度')}</div>
          <div className="kpi-value tabular text-sky">{totalTarget > 0 ? `${Math.round((totalSaved / totalTarget) * 100)}%` : '—'}</div>
          <div className="kpi-sub">{tr('Weighted across all goals', '全部目标加权进度')}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">{tr('Required Monthly Savings', '每月需存入')}</div>
          <div className="kpi-value tabular">{fmtMoney(totalMonthlyNeeded)}</div>
          <div className="kpi-sub">{tr('To hit all target dates on time', '按期达成所有目标所需')}</div>
        </div>
      </section>

      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title"><Target size={16} /> {tr('Savings Goals', '储蓄目标')}</h2>
            <div className="card-subtitle">{tr('Bind any savings/brokerage account for live balance tracking, or log manual contributions', '绑定储蓄/券商账户自动同步余额，或手动记录每笔存入')}</div>
          </div>
          <button type="button" className="btn btn-primary btn-sm" onClick={openNew}>
            <Plus size={13} /> {tr('New Goal', '新建目标')}
          </button>
        </div>

        {goals.length === 0 ? (
          <div style={{ padding: '36px 16px', textAlign: 'center', color: 'var(--text-secondary)' }}>
            <PiggyBank size={34} style={{ opacity: 0.5, marginBottom: 10 }} />
            <div style={{ fontSize: 15, fontWeight: 650, marginBottom: 4 }}>{tr('No savings goals yet', '还没有储蓄目标')}</div>
            <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginBottom: 14 }}>
              {tr('Create goals for Emergency Fund, House Down Payment, Kids 529, or Vacation and link them to your savings accounts.', '创建应急基金、购房首付、子女教育金或旅行基金，并关联您的储蓄账户。')}
            </div>
            <button type="button" className="btn btn-primary" onClick={openNew}>
              <Plus size={14} /> {tr('Create Your First Goal', '创建第一个目标')}
            </button>
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(280px, 100%), 1fr))', gap: 14 }}>
            {goals.map(g => (
              <div
                key={g.id}
                style={{
                  padding: 16,
                  borderRadius: 14,
                  background: 'var(--bg-elevated)',
                  border: '1px solid var(--border-subtle)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                  minWidth: 0,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0, flex: 1 }}>
                    <span style={{ fontSize: 22, flexShrink: 0 }}>{g.emoji}</span>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontSize: 14.5, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={g.name}>
                        {g.name}
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {g.linked_account_name
                          ? `${tr('Linked', '已关联')}: ${g.linked_account_name}`
                          : tr('Manual tracking', '手动记账')}
                        {g.target_date ? ` · ${tr('Due', '截止')} ${g.target_date}` : ''}
                      </div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 4, flexShrink: 0, alignItems: 'center' }}>
                    <button type="button" className="icon-btn" aria-label={isZh ? `编辑 ${g.name}` : `Edit ${g.name}`} onClick={() => openEdit(g)}>
                      <Edit3 size={13} />
                    </button>
                    <InlineConfirmButton
                      ariaLabel={isZh ? `删除 ${g.name}` : `Delete ${g.name}`}
                      confirmLabel={tr('Confirm?', '确认删除？')}
                      icon={<Trash2 size={13} />}
                      onConfirm={() => onDelete(g.id)}
                    />
                  </div>
                </div>

                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 5, gap: 6 }}>
                    <span className="tabular" style={{ fontSize: 18, fontWeight: 750 }}>
                      {fmtMoney(g.current_amount)}
                      <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-muted)' }}> / {fmtMoney(g.target_amount)}</span>
                    </span>
                    <span className="tabular" style={{ fontSize: 13, fontWeight: 700, color: g.color }}>{Math.max(0, g.pct)}%</span>
                  </div>
                  <div className="bar-track" style={{ height: 8 }}>
                    <div className="bar-fill" style={{ width: `${Math.max(0, Math.min(100, g.pct))}%`, background: g.color }} />
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6, fontSize: 12 }}>
                  {g.is_completed ? (
                    <span className="badge badge-emerald"><CheckCircle2 size={11} /> {tr('Goal Reached!', '目标已达成！')}</span>
                  ) : (
                    <>
                      <span className={`badge tabular ${g.on_track ? 'badge-emerald' : 'badge-amber'}`}>
                        {g.on_track ? <CheckCircle2 size={11} /> : <AlertTriangle size={11} />}
                        {isZh ? `每月需存 ${fmtMoney(g.required_monthly)}` : `Need ${fmtMoney(g.required_monthly)}/mo`}
                      </span>
                      <span style={{ color: 'var(--text-muted)' }}>
                        {isZh
                          ? `还差 ${fmtMoney(g.remaining)}${g.months_left !== null ? ` · 剩 ${g.months_left} 个月` : ''}`
                          : `${fmtMoney(g.remaining)} left${g.months_left !== null ? ` · ${g.months_left} mo left` : ''}`}
                      </span>
                    </>
                  )}
                </div>

                {!g.is_completed && !g.use_account_balance && (
                  contribGoalId === g.id ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                        <input
                          className="input tabular"
                          type="number"
                          step="0.01"
                          min="0.01"
                          aria-label={isZh ? `${g.name} 存入金额` : `Contribution amount for ${g.name}`}
                          value={contribVal}
                          disabled={contribBusy}
                          onChange={e => {
                            setContribVal(e.target.value);
                            setContribErr(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              submitContribution(g.id);
                            }
                          }}
                          style={{ padding: '5px 8px', width: 110 }}
                          autoFocus
                        />
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={contribBusy}
                          onClick={() => submitContribution(g.id)}
                        >
                          {contribBusy ? tr('Adding…', '存入中…') : tr('Add', '存入')}
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          disabled={contribBusy}
                          onClick={() => { setContribGoalId(null); setContribErr(null); }}
                        >
                          {tr('Cancel', '取消')}
                        </button>
                      </div>
                      {contribErr && (
                        <div role="alert" className="text-rose" style={{ fontSize: 11.5, fontWeight: 500 }}>
                          {contribErr}
                        </div>
                      )}
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ alignSelf: 'flex-start' }}
                      onClick={() => {
                        setContribGoalId(g.id);
                        setContribVal(String(g.monthly_contribution || 500));
                        setContribErr(null);
                      }}
                    >
                      <Plus size={12} /> {tr('Log Contribution', '记录存入')}
                    </button>
                  )
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {modalOpen && (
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
            aria-label={tr('Savings Goal Editor', '储蓄目标编辑器')}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0, fontSize: 16 }}>{editing ? `${tr('Edit Goal', '编辑目标')} · ${editing.name}` : tr('New Savings Goal', '新建储蓄目标')}</h3>
              <button type="button" className="icon-btn" onClick={() => setModalOpen(false)} aria-label={tr('Close', '关闭')}><X size={16} /></button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '76px 1fr', gap: 10 }}>
              <div className="field">
                <label htmlFor="g-emoji">{tr('Emoji', '图标')}</label>
                <input id="g-emoji" className="input" style={{ textAlign: 'center', fontSize: 18 }} value={emoji} onChange={e => setEmoji(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="g-name">{tr('Goal Name', '目标名称')}</label>
                <input
                  id="g-name"
                  className="input"
                  placeholder={tr('e.g. Emergency Fund, House Down Payment', '如：应急基金、购房首付')}
                  value={name}
                  onChange={e => { setName(e.target.value); setFormErr(null); }}
                  required
                />
              </div>
            </div>

            <div className="form-grid-2">
              <div className="field">
                <label htmlFor="g-target">{tr('Target Amount ($)', '目标金额 ($)')}</label>
                <input
                  id="g-target"
                  className="input tabular"
                  type="number"
                  min="1"
                  step="0.01"
                  value={targetAmount}
                  onChange={e => { setTargetAmount(e.target.value); setFormErr(null); }}
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="g-date">{tr('Target Date', '目标日期')}</label>
                <input id="g-date" className="input" type="date" value={targetDate} onChange={e => setTargetDate(e.target.value)} />
              </div>
            </div>

            <div className="field">
              <label htmlFor="g-acct">{tr('Bind Savings / Brokerage Account (Optional)', '绑定储蓄/券商账户（可选）')}</label>
              <select id="g-acct" className="select" value={accountId} onChange={e => setAccountId(e.target.value)}>
                <option value="">{tr('None (track manually)', '不绑定（手动跟踪）')}</option>
                {savingsAccounts.map(a => (
                  <option key={a.id} value={a.id}>{a.institution} · {a.name} ({fmtMoney(a.balance)})</option>
                ))}
              </select>
            </div>

            {accountId ? (
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12.5, cursor: 'pointer' }}>
                <input type="checkbox" checked={useAccountBal} onChange={e => setUseAccountBal(e.target.checked)} />
                {tr('Auto-sync progress directly from linked account balance', '直接根据关联账户余额自动同步进度')}
              </label>
            ) : null}

            <div className="form-grid-2">
              {(!accountId || !useAccountBal) && (
                <div className="field">
                  <label htmlFor="g-curr">{tr('Current Saved ($)', '当前已存 ($)')}</label>
                  <input
                    id="g-curr"
                    className="input tabular"
                    type="number"
                    min="0"
                    step="0.01"
                    value={currentAmount}
                    onChange={e => { setCurrentAmount(e.target.value); setFormErr(null); }}
                  />
                </div>
              )}
              <div className="field">
                <label htmlFor="g-mcontrib">{tr('Planned Monthly Contribution ($)', '计划每月存入 ($)')}</label>
                <input
                  id="g-mcontrib"
                  className="input tabular"
                  type="number"
                  min="0"
                  step="0.01"
                  value={monthlyContrib}
                  onChange={e => { setMonthlyContrib(e.target.value); setFormErr(null); }}
                />
              </div>
            </div>

            <div className="field">
              <label>{tr('Accent Color', '主题色')}</label>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {GOAL_COLORS.map(c => (
                  <button
                    key={c}
                    type="button"
                    aria-label={isZh ? `目标颜色 ${c}` : `Goal color ${c}`}
                    aria-pressed={color === c}
                    onClick={() => setColor(c)}
                    style={{
                      width: 24,
                      height: 24,
                      borderRadius: 999,
                      background: c,
                      border: color === c ? '2px solid var(--bg-sidebar)' : '2px solid transparent',
                      boxShadow: color === c ? `0 0 0 2px ${c}` : 'none',
                      cursor: 'pointer',
                    }}
                  />
                ))}
              </div>
            </div>

            <div className="field">
              <label htmlFor="g-notes">{tr('Notes', '备注')}</label>
              <input id="g-notes" className="input" placeholder={tr('Optional details...', '可选备注...')} value={notes} onChange={e => setNotes(e.target.value)} />
            </div>

            {formErr && (
              <div role="alert" className="form-alert">
                {formErr}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn" onClick={() => setModalOpen(false)}>{tr('Cancel', '取消')}</button>
              <button type="button" className="btn btn-primary" disabled={saving} onClick={submit}>
                {editing ? tr('Save Goal', '保存目标') : tr('Create Goal', '创建目标')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
