import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  List,
  Plus,
  Edit3,
  AlertTriangle,
  CheckCircle2,
  Clock,
  SkipForward,
  History,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { CategoryBudget, Recurring } from '../types';
import { fmtMoney, resolveDefaultCategoryId } from '../format';
import { useI18n } from '../i18n';
import { InlineConfirmButton } from './InlineConfirmButton';
import { useDialogA11y } from './useDialogA11y';
import { HorizontalDragStrip } from './HorizontalDragStrip';

interface Props {
  recurrings: Recurring[];
  allRecurrings: Recurring[];
  categories: CategoryBudget[];
  paceMonth: string;
  canAskAgent: boolean;
  onCreate: (payload: Record<string, unknown>) => Promise<void>;
  onUpdate: (payload: Record<string, unknown>) => Promise<void>;
  onSkipMonth: (id: string, month: string, skipped: boolean) => Promise<void>;
  onToggleActive: (id: string, active: boolean) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onAskAgent: (prompt: string) => void;
}

export const RecurringsView: React.FC<Props> = ({
  recurrings,
  allRecurrings,
  categories,
  paceMonth,
  canAskAgent,
  onCreate,
  onUpdate,
  onSkipMonth,
  onToggleActive,
  onDelete,
  onAskAgent,
}) => {
  const { tr, isZh, catName, freqLabel, statusLabel, fmtMonth } = useI18n();
  const [viewMode, setViewMode] = useState<'list' | 'calendar'>('list');
  const [showArchived, setShowArchived] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Recurring | null>(null);

  // Modal fields
  const [merchant, setMerchant] = useState('');
  const [pattern, setPattern] = useState('');
  const [expectedAmt, setExpectedAmt] = useState('');
  const [frequency, setFrequency] = useState('monthly');
  const [dueDay, setDueDay] = useState('1');
  const [categoryId, setCategoryId] = useState(() => resolveDefaultCategoryId(categories, 'subscriptions'));
  const [accountName, setAccountName] = useState('');
  const [notes, setNotes] = useState('');
  const [formErr, setFormErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const { dialogRef, overlayProps } = useDialogA11y(modalOpen, () => setModalOpen(false));

  useEffect(() => {
    if (!modalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modalOpen]);

  useEffect(() => {
    if (categories.length > 0 && !categories.some(c => c.id === categoryId)) {
      setCategoryId(resolveDefaultCategoryId(categories, 'subscriptions'));
    }
  }, [categories, categoryId]);

  const openNew = () => {
    setEditing(null);
    setMerchant('');
    setPattern('');
    setExpectedAmt('');
    setFrequency('monthly');
    setDueDay('1');
    setCategoryId(resolveDefaultCategoryId(categories, 'subscriptions'));
    setAccountName('');
    setNotes('');
    setFormErr(null);
    setModalOpen(true);
  };

  const openEdit = (r: Recurring) => {
    setEditing(r);
    setMerchant(r.merchant);
    setPattern(r.match_pattern || r.merchant.toLowerCase());
    setExpectedAmt(String(r.expected_amount));
    setFrequency(r.frequency || 'monthly');
    setDueDay(String(Math.max(1, Math.min(31, r.due_day || 1))));
    setCategoryId(resolveDefaultCategoryId(categories, r.category_id || 'subscriptions'));
    setAccountName(r.account_name || '');
    setNotes(r.notes || '');
    setFormErr(null);
    setModalOpen(true);
  };

  const handleSave = async (e?: React.SyntheticEvent) => {
    e?.preventDefault();
    if (saving) return;
    if (!merchant.trim()) {
      setFormErr(tr('Please enter a merchant or bill name.', '请输入商户或账单名称。'));
      return;
    }
    const parsedAmt = Number(expectedAmt);
    if (expectedAmt.trim() === '' || !Number.isFinite(parsedAmt) || parsedAmt <= 0) {
      setFormErr(tr('Expected amount must be a valid number greater than $0.', '预计金额必须大于 $0。'));
      return;
    }
    const parsedDay = Number(dueDay);
    if (dueDay.trim() === '' || !Number.isFinite(parsedDay)) {
      setFormErr(tr('Due day must be a number between 1 and 31.', '扣款日必须为 1–31 之间的数字。'));
      return;
    }
    const clampedDay = Math.max(1, Math.min(31, Math.round(parsedDay)));
    setDueDay(String(clampedDay));
    setFormErr(null);
    setSaving(true);
    try {
      const payload = {
        ...(editing ? { id: editing.id } : {}),
        merchant: merchant.trim(),
        match_pattern: pattern.trim() || merchant.trim().toLowerCase(),
        expected_amount: parsedAmt,
        frequency,
        due_day: clampedDay,
        category_id: resolveDefaultCategoryId(categories, categoryId),
        account_name: accountName.trim(),
        notes: notes.trim(),
      };
      if (editing) await onUpdate(payload);
      else await onCreate(payload);
      setModalOpen(false);
    } catch (err: any) {
      setFormErr(String(err?.message || err || tr('Failed to save recurring bill.', '保存固定账单失败。')));
    } finally {
      setSaving(false);
    }
  };

  const visibleList = useMemo(() => {
    if (!showArchived) return recurrings;
    const activeMap = new Map(recurrings.map(r => [r.id, r]));
    return allRecurrings.map(r => activeMap.get(r.id) || r);
  }, [showArchived, recurrings, allRecurrings]);

  const stats = useMemo(() => {
    const monthlyFixed = recurrings.reduce((acc, r) => {
      if (r.month_status === 'skipped') return acc;
      const mult =
        r.frequency === 'biweekly'
          ? 26 / 12
          : r.frequency === 'weekly'
            ? 52 / 12
            : r.frequency === 'quarterly'
              ? 1 / 3
              : r.frequency === 'annual' || r.frequency === 'yearly'
                ? 1 / 12
                : 1;
      return acc + r.expected_amount * mult;
    }, 0);
    const dueList = recurrings.filter(r => r.month_status !== 'not_due' && r.month_status !== 'skipped');
    const paidList = recurrings.filter(r => r.month_status === 'paid');
    const upcomingList = recurrings.filter(r => r.month_status === 'upcoming');
    const overdueList = recurrings.filter(r => r.month_status === 'overdue');
    return {
      monthlyFixed,
      dueCount: dueList.length,
      paidSum: paidList.reduce((s, r) => s + (r.matched_tx?.amount ?? r.expected_amount), 0),
      paidCount: paidList.length,
      upcomingSum: upcomingList.reduce((s, r) => s + r.expected_amount, 0),
      upcomingCount: upcomingList.length,
      overdueCount: overdueList.length,
      overdueSum: overdueList.reduce((s, r) => s + r.expected_amount, 0),
    };
  }, [recurrings]);

  // Calendar Grid cells for paceMonth
  const calendarCells = useMemo(() => {
    const [y, m] = paceMonth.split('-').map(Number);
    if (!y || !m) return [];
    const firstWeekday = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
    const daysTotal = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const byDay = new Map<number, Recurring[]>();
    for (const r of recurrings) {
      if (r.month_status === 'not_due') continue;
      const d = Math.min(daysTotal, Math.max(1, r.due_day || 1));
      if (!byDay.has(d)) byDay.set(d, []);
      byDay.get(d)!.push(r);
    }
    const cells: { day: number | null; items: Recurring[] }[] = [];
    for (let i = 0; i < firstWeekday; i++) cells.push({ day: null, items: [] });
    for (let d = 1; d <= daysTotal; d++) cells.push({ day: d, items: byDay.get(d) || [] });
    while (cells.length % 7 !== 0) cells.push({ day: null, items: [] });
    return cells;
  }, [paceMonth, recurrings]);

  const statusBadge = (r: Recurring) => {
    if (r.month_status === 'paid') {
      return <span className="badge badge-emerald"><CheckCircle2 size={11} /> {statusLabel('paid')} {r.matched_tx?.date?.slice(5) || ''}</span>;
    }
    if (r.month_status === 'overdue') {
      return <span className="badge badge-rose"><AlertTriangle size={11} /> {statusLabel('overdue')}</span>;
    }
    if (r.month_status === 'skipped') {
      return <span className="badge badge-slate"><SkipForward size={11} /> {statusLabel('skipped')}</span>;
    }
    if (r.month_status === 'not_due') {
      return <span className="badge badge-slate"><Calendar size={11} /> {statusLabel('not_due')}</span>;
    }
    return <span className="badge badge-sky"><Clock size={11} /> {statusLabel('upcoming')}</span>;
  };

  return (
    <>
      <section className="kpi-strip">
        <div className="kpi-card">
          <div className="kpi-label">{tr('Paid', '已付账单')} ({fmtMonth(paceMonth)})</div>
          <div className="kpi-value tabular text-emerald">{fmtMoney(stats.paidSum)}</div>
          <div className="kpi-sub">{isZh ? `已匹配 ${stats.paidCount} / ${stats.dueCount} 笔到期账单` : `${stats.paidCount} of ${stats.dueCount} due bills matched`}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">{tr('Upcoming This Month', '本月待扣款')}</div>
          <div className="kpi-value tabular text-sky">{fmtMoney(stats.upcomingSum)}</div>
          <div className="kpi-sub">{isZh ? `剩余 ${stats.upcomingCount} 笔待支付` : `${stats.upcomingCount} scheduled remaining`}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">{tr('Overdue / Unmatched', '逾期 / 未匹配')}</div>
          <div className={`kpi-value tabular ${stats.overdueCount > 0 ? 'text-rose' : 'text-emerald'}`}>
            {stats.overdueCount > 0 ? fmtMoney(stats.overdueSum) : '$0.00'}
          </div>
          <div className="kpi-sub">{isZh ? `${stats.overdueCount} 笔已过到期日` : `${stats.overdueCount} past due date`}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">{tr('Monthly Fixed Baseline', '月度固定支出基线')}</div>
          <div className="kpi-value tabular">{fmtMoney(stats.monthlyFixed)}</div>
          <div className="kpi-sub">{isZh ? `折合年化 ${fmtMoney(stats.monthlyFixed * 12, true)}` : `Annualized ${fmtMoney(stats.monthlyFixed * 12, true)}`}</div>
        </div>
      </section>

      <div className="card">
        <div className="card-header">
          <div style={{ minWidth: 0 }}>
            <h2 className="card-title">{tr('Bills & Subscriptions', '账单与订阅')} · {fmtMonth(paceMonth)}</h2>
            <div className="card-subtitle">{tr('Track Paid / Upcoming / Overdue status, edit schedules, skip a month, or inspect payment history', '追踪已付 / 待付 / 逾期状态，编辑账单周期、跳过当月或查看历史扣款')}</div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', maxWidth: '100%' }}>
            <div className="month-pills" role="group" aria-label={tr('Bills view mode', '账单视图切换')}>
              <button
                type="button"
                className={`pill-btn ${viewMode === 'list' ? 'active' : ''}`}
                aria-pressed={viewMode === 'list'}
                onClick={() => setViewMode('list')}
              >
                <List size={12} style={{ verticalAlign: -1 }} /> {tr('Timeline', '列表')}
              </button>
              <button
                type="button"
                className={`pill-btn ${viewMode === 'calendar' ? 'active' : ''}`}
                aria-pressed={viewMode === 'calendar'}
                onClick={() => setViewMode('calendar')}
              >
                <Calendar size={12} style={{ verticalAlign: -1 }} /> {tr('Calendar', '日历')}
              </button>
            </div>
            <button type="button" className="btn btn-primary btn-sm" onClick={openNew}>
              <Plus size={13} /> {tr('Add Bill', '添加账单')}
            </button>
            {allRecurrings.length > recurrings.length && (
              <button type="button" className="btn btn-sm" onClick={() => setShowArchived(v => !v)}>
                {showArchived
                  ? tr('Hide Archived', '隐藏已归档')
                  : (isZh ? `已归档 (${allRecurrings.length - recurrings.length})` : `Archived (${allRecurrings.length - recurrings.length})`)}
              </button>
            )}
            {canAskAgent && (
              <button type="button" className="btn btn-sm" onClick={() => onAskAgent('Audit my recurring bills and subscriptions for duplicates, price increases, overdue charges, or unused services.')}>
                <Sparkles size={13} /> {tr('Audit', 'AI 体检')}
              </button>
            )}
          </div>
        </div>

        {viewMode === 'calendar' ? (
          <HorizontalDragStrip scrollClassName="cal-scroll" ariaLabel={tr('Recurring bills calendar', '固定账单日历')} ignoreInteractive>
            <div className="cal-inner">
              <div className="cal-weekdays">
                {(isZh ? ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']).map(w => (
                  <div key={w} className="cal-weekday">{w}</div>
                ))}
              </div>
              <div className="cal-grid">
                {calendarCells.map((cell, idx) => (
                  <div key={idx} className={`cal-cell ${cell.day === null ? 'empty' : ''}`}>
                    {cell.day !== null && (
                      <>
                        <div className="cal-day-num tabular">{cell.day}</div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
                          {cell.items.map(r => (
                            <button
                              key={r.id}
                              type="button"
                              data-recurring-id={r.id}
                              className={`cal-pill status-${r.month_status}`}
                              onClick={() => openEdit(r)}
                              title={`${r.merchant} · ${fmtMoney(r.expected_amount)} · ${statusLabel(r.month_status)}`}
                            >
                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>
                                {r.category?.emoji} {r.merchant}
                              </span>
                              <span className="tabular" style={{ fontWeight: 700, flexShrink: 0 }}>{fmtMoney(r.expected_amount, true)}</span>
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </HorizontalDragStrip>
        ) : (
          <div>
            {visibleList.length === 0 ? (
              <div style={{ padding: 28, textAlign: 'center', color: 'var(--text-muted)' }}>
                {tr('No recurring bills tracked yet. Click "+ Add Bill" to add one manually.', '暂无固定账单记录，点击「+ 添加账单」手动添加。')}
              </div>
            ) : (
              visibleList.map(r => {
                const isExpanded = expandedId === r.id;
                const isSkipped = r.month_status === 'skipped';
                const historyList = r.payment_history || [];
                const isWeeklyCadence = r.frequency === 'weekly' || r.frequency === 'biweekly';
                const overdueDate = (r as { overdue_date?: string | null }).overdue_date;
                const scheduleText = isWeeklyCadence
                  ? (r.month_status === 'overdue'
                    ? (isZh ? `自 ${overdueDate || r.next_due_date} 起逾期` : `Overdue since ${overdueDate || r.next_due_date}`)
                    : (isZh ? `下次到期 ${r.next_due_date || r.due_date_in_month}` : `Next due ${r.next_due_date || r.due_date_in_month}`))
                  : (r.month_status === 'overdue' && overdueDate
                    ? (isZh ? `自 ${overdueDate} 起逾期（每月${r.due_day}日）` : `Overdue since ${overdueDate} (day ${r.due_day})`)
                    : (isZh ? `每月${r.due_day}日到期 (${r.due_date_in_month})` : `Due day ${r.due_day} (${r.due_date_in_month})`));
                return (
                  <div key={r.id} style={{ borderBottom: '1px solid var(--border-subtle)', paddingBottom: isExpanded ? 10 : 0 }}>
                    <div
                      data-recurring-id={r.id}
                      className="tx-row tx-row-stackable"
                      role="button"
                      tabIndex={0}
                      aria-expanded={isExpanded}
                      style={{ borderBottom: 'none', opacity: r.active ? 1 : 0.55 }}
                      onClick={() => setExpandedId(isExpanded ? null : r.id)}
                      onKeyDown={e => {
                        if (e.target !== e.currentTarget) return;
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setExpandedId(isExpanded ? null : r.id);
                        }
                      }}
                    >
                      <div className="tx-left">
                        <div className="tx-emoji" style={{ background: `${r.category?.color || '#818cf8'}22` }}>
                          {r.category?.emoji || '🔄'}
                        </div>
                        <div className="tx-meta">
                          <div className="tx-merchant">
                            <span>{r.merchant}</span>
                            {statusBadge(r)}
                            <span className="badge badge-slate">{freqLabel(r.frequency)}</span>
                            {r.is_manual && <span className="badge badge-slate">{tr('Manual', '手动')}</span>}
                            {r.price_change_pct > 2 && (
                              <span className="badge badge-rose">
                                <AlertTriangle size={11} /> +{r.price_change_pct}%
                              </span>
                            )}
                          </div>
                          <div className="tx-sub">
                            {scheduleText}
                            {r.matched_tx
                              ? (isZh ? ` · 已匹配 ${r.matched_tx.date} ${fmtMoney(r.matched_tx.amount)}` : ` · Matched ${fmtMoney(r.matched_tx.amount)} on ${r.matched_tx.date}`)
                              : r.last_paid_date
                                ? (isZh ? ` · 上次扣款 ${r.last_paid_date} (${fmtMoney(r.last_paid_amount)})` : ` · Last paid ${r.last_paid_date} (${fmtMoney(r.last_paid_amount)})`)
                                : ''}
                            {r.account_name ? ` · ${r.account_name}` : ''}
                          </div>
                        </div>
                      </div>

                      <div className="tx-right tx-right-actions" onClick={e => e.stopPropagation()}>
                        <div className="tx-amount tabular">{fmtMoney(r.expected_amount)}</div>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          title={tr('View payment history', '查看历史扣款')}
                          onClick={() => setExpandedId(isExpanded ? null : r.id)}
                        >
                          <History size={13} /> {historyList.length}
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          title={isSkipped ? tr('Unskip this month', '取消跳过本月') : tr('Skip this month', '跳过本月')}
                          onClick={() => { onSkipMonth(r.id, paceMonth, !isSkipped).catch(() => {}); }}
                        >
                          <SkipForward size={13} /> {isSkipped ? tr('Unskip', '恢复') : tr('Skip', '跳过')}
                        </button>
                        <button type="button" className="icon-btn" aria-label={isZh ? `编辑 ${r.merchant}` : `Edit ${r.merchant}`} onClick={() => openEdit(r)}>
                          <Edit3 size={13} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => { onToggleActive(r.id, !r.active).catch(() => {}); }}
                        >
                          {r.active ? tr('Hide', '归档') : tr('Restore', '恢复')}
                        </button>
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="rec-history-box">
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, gap: 6, flexWrap: 'wrap' }}>
                          <span style={{ fontSize: 12, fontWeight: 650 }}>
                            {isZh ? `历史扣款记录（共 ${historyList.length} 笔）` : `Payment History (${historyList.length} charges found)`}
                          </span>
                          {r.notes && <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{tr('Note', '备注')}: {r.notes}</span>}
                        </div>
                        {historyList.length === 0 ? (
                          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                            {isZh ? `暂无匹配关键词「${r.match_pattern}」的历史交易。` : `No historical transactions matched pattern "${r.match_pattern}".`}
                          </div>
                        ) : (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                            {historyList.map(p => (
                              <span key={p.id} className="badge badge-slate tabular" style={{ padding: '4px 8px' }}>
                                {p.date} · <strong>{fmtMoney(p.amount)}</strong> {p.account_name ? `(${p.account_name})` : ''}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>

      {/* Add / Edit Recurring Modal */}
      {modalOpen && (
        <div className="overlay center" {...overlayProps}>
          <div
            ref={dialogRef}
            tabIndex={-1}
            className="modal"
            style={{ maxWidth: 480 }}
            onClick={e => e.stopPropagation()}
            onKeyDown={e => { if (e.key === 'Enter' && (e.target as HTMLElement)?.tagName === 'INPUT') { e.preventDefault(); handleSave(); } }}
            role="dialog"
            aria-modal="true"
            aria-label={tr('Recurring Bill Editor', '固定账单编辑器')}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0, fontSize: 16 }}>{editing ? `${tr('Edit Bill', '编辑账单')} · ${editing.merchant}` : tr('Add Recurring Bill', '添加固定账单')}</h3>
              <button type="button" className="icon-btn" onClick={() => setModalOpen(false)} aria-label={tr('Close', '关闭')}><X size={16} /></button>
            </div>

            <div className="field">
              <label htmlFor="rec-merch">{tr('Merchant / Bill Name', '商户 / 账单名称')}</label>
              <input
                id="rec-merch"
                className="input"
                placeholder={tr('e.g. Netflix, Gym, Rent', '如：Netflix、房租、健身房')}
                value={merchant}
                onChange={e => { setMerchant(e.target.value); setFormErr(null); }}
                required
              />
            </div>

            <div className="form-grid-3">
              <div className="field">
                <label htmlFor="rec-amt">{tr('Expected Amount ($)', '预计金额 ($)')}</label>
                <input
                  id="rec-amt"
                  className="input tabular"
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={expectedAmt}
                  onChange={e => { setExpectedAmt(e.target.value); setFormErr(null); }}
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="rec-freq">{tr('Frequency', '周期')}</label>
                <select id="rec-freq" className="select" value={frequency} onChange={e => setFrequency(e.target.value)}>
                  <option value="weekly">{freqLabel('weekly')}</option>
                  <option value="biweekly">{freqLabel('biweekly')}</option>
                  <option value="monthly">{freqLabel('monthly')}</option>
                  <option value="quarterly">{freqLabel('quarterly')}</option>
                  <option value="annual">{freqLabel('annual')}</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="rec-day">{tr('Due Day (1–31)', '扣款日 (1–31)')}</label>
                <input
                  id="rec-day"
                  className="input tabular"
                  type="number"
                  min="1"
                  max="31"
                  value={dueDay}
                  onChange={e => { setDueDay(e.target.value); setFormErr(null); }}
                  onBlur={() => {
                    const n = Number(dueDay);
                    if (dueDay.trim() !== '' && Number.isFinite(n)) {
                      setDueDay(String(Math.max(1, Math.min(31, Math.round(n)))));
                    }
                  }}
                />
              </div>
            </div>

            <div className="form-grid-2">
              <div className="field">
                <label htmlFor="rec-cat">{tr('Category', '分类')}</label>
                <select id="rec-cat" className="select" value={categoryId} onChange={e => setCategoryId(e.target.value)}>
                  {categories.filter(c => !c.is_hidden || c.id === categoryId).map(c => (
                    <option key={c.id} value={c.id}>{c.emoji} {catName(c)}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="rec-acct">{tr('Payment Account', '扣款账户')}</label>
                <input id="rec-acct" className="input" placeholder={tr('e.g. Chase Sapphire', '如：Chase 信用卡')} value={accountName} onChange={e => setAccountName(e.target.value)} />
              </div>
            </div>

            <div className="field">
              <label htmlFor="rec-pat">{tr('Transaction Match Substring', '交易自动匹配关键词')}</label>
              <input id="rec-pat" className="input" placeholder={tr('lowercase text to auto-match paid txs', '用于自动匹配已扣款交易的小写关键词')} value={pattern} onChange={e => setPattern(e.target.value)} />
            </div>

            <div className="field">
              <label htmlFor="rec-notes">{tr('Notes', '备注')}</label>
              <input id="rec-notes" className="input" placeholder={tr('Optional memo...', '可选备注...')} value={notes} onChange={e => setNotes(e.target.value)} />
            </div>

            {formErr && (
              <div role="alert" className="form-alert">
                {formErr}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              {editing ? (
                <InlineConfirmButton
                  label={tr('Delete', '删除')}
                  ariaLabel={isZh ? `删除固定账单 ${editing.merchant}` : `Delete recurring bill ${editing.merchant}`}
                  confirmLabel={tr('Confirm Delete?', '确认删除？')}
                  icon={<Trash2 size={13} />}
                  className="btn btn-sm text-rose"
                  disabled={saving}
                  onConfirm={async () => {
                    setSaving(true);
                    try {
                      await onDelete(editing.id);
                      setModalOpen(false);
                    } catch (err: any) {
                      setFormErr(String(err?.message || err || tr('Failed to delete bill.', '删除账单失败。')));
                    } finally {
                      setSaving(false);
                    }
                  }}
                />
              ) : <span />}
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn" onClick={() => setModalOpen(false)}>{tr('Cancel', '取消')}</button>
                <button type="button" className="btn btn-primary" disabled={saving} onClick={handleSave}>
                  {editing ? tr('Save Bill', '保存账单') : tr('Create Bill', '创建账单')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
