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
import { fmtMoney, fmtMonthLabel, resolveDefaultCategoryId } from '../format';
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
      setFormErr('Please enter a merchant or bill name.');
      return;
    }
    const parsedAmt = Number(expectedAmt);
    if (expectedAmt.trim() === '' || !Number.isFinite(parsedAmt) || parsedAmt <= 0) {
      setFormErr('Expected amount must be a valid number greater than $0.');
      return;
    }
    const parsedDay = Number(dueDay);
    if (dueDay.trim() === '' || !Number.isFinite(parsedDay)) {
      setFormErr('Due day must be a number between 1 and 31.');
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
      setFormErr(String(err?.message || err || 'Failed to save recurring bill.'));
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
      return <span className="badge badge-emerald"><CheckCircle2 size={11} /> Paid {r.matched_tx?.date?.slice(5) || ''}</span>;
    }
    if (r.month_status === 'overdue') {
      return <span className="badge badge-rose"><AlertTriangle size={11} /> Overdue</span>;
    }
    if (r.month_status === 'skipped') {
      return <span className="badge badge-slate"><SkipForward size={11} /> Skipped</span>;
    }
    if (r.month_status === 'not_due') {
      return <span className="badge badge-slate"><Calendar size={11} /> Not Due</span>;
    }
    return <span className="badge badge-sky"><Clock size={11} /> Upcoming</span>;
  };

  return (
    <>
      <section className="kpi-strip">
        <div className="kpi-card">
          <div className="kpi-label">Paid ({fmtMonthLabel(paceMonth)})</div>
          <div className="kpi-value tabular text-emerald">{fmtMoney(stats.paidSum)}</div>
          <div className="kpi-sub">{stats.paidCount} of {stats.dueCount} due bills matched</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Upcoming This Month</div>
          <div className="kpi-value tabular text-sky">{fmtMoney(stats.upcomingSum)}</div>
          <div className="kpi-sub">{stats.upcomingCount} scheduled remaining</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Overdue / Unmatched</div>
          <div className={`kpi-value tabular ${stats.overdueCount > 0 ? 'text-rose' : 'text-emerald'}`}>
            {stats.overdueCount > 0 ? fmtMoney(stats.overdueSum) : '$0.00'}
          </div>
          <div className="kpi-sub">{stats.overdueCount} past due date</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Monthly Fixed Baseline</div>
          <div className="kpi-value tabular">{fmtMoney(stats.monthlyFixed)}</div>
          <div className="kpi-sub">Annualized {fmtMoney(stats.monthlyFixed * 12, true)}</div>
        </div>
      </section>

      <div className="card">
        <div className="card-header">
          <div style={{ minWidth: 0 }}>
            <h2 className="card-title">Bills &amp; Subscriptions · {fmtMonthLabel(paceMonth)}</h2>
            <div className="card-subtitle">Track Paid / Upcoming / Overdue status, edit schedules, skip a month, or inspect payment history</div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', maxWidth: '100%' }}>
            <div className="month-pills" role="group" aria-label="Bills view mode">
              <button
                type="button"
                className={`pill-btn ${viewMode === 'list' ? 'active' : ''}`}
                aria-pressed={viewMode === 'list'}
                onClick={() => setViewMode('list')}
              >
                <List size={12} style={{ verticalAlign: -1 }} /> Timeline
              </button>
              <button
                type="button"
                className={`pill-btn ${viewMode === 'calendar' ? 'active' : ''}`}
                aria-pressed={viewMode === 'calendar'}
                onClick={() => setViewMode('calendar')}
              >
                <Calendar size={12} style={{ verticalAlign: -1 }} /> Calendar
              </button>
            </div>
            <button type="button" className="btn btn-primary btn-sm" onClick={openNew}>
              <Plus size={13} /> Add Bill
            </button>
            {allRecurrings.length > recurrings.length && (
              <button type="button" className="btn btn-sm" onClick={() => setShowArchived(v => !v)}>
                {showArchived ? 'Hide Archived' : `Archived (${allRecurrings.length - recurrings.length})`}
              </button>
            )}
            {canAskAgent && (
              <button type="button" className="btn btn-sm" onClick={() => onAskAgent('Audit my recurring bills and subscriptions for duplicates, price increases, overdue charges, or unused services.')}>
                <Sparkles size={13} /> Audit
              </button>
            )}
          </div>
        </div>

        {viewMode === 'calendar' ? (
          <HorizontalDragStrip scrollClassName="cal-scroll" ariaLabel="Recurring bills calendar" ignoreInteractive>
            <div className="cal-inner">
              <div className="cal-weekdays">
                {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(w => (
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
                              title={`${r.merchant} · ${fmtMoney(r.expected_amount)} · ${r.month_status}`}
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
                No recurring bills tracked yet. Click &quot;+ Add Bill&quot; to add one manually.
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
                    ? `Overdue since ${overdueDate || r.next_due_date}`
                    : `Next due ${r.next_due_date || r.due_date_in_month}`)
                  : (r.month_status === 'overdue' && overdueDate
                    ? `Overdue since ${overdueDate} (day ${r.due_day})`
                    : `Due day ${r.due_day} (${r.due_date_in_month})`);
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
                            <span className="badge badge-slate">{r.frequency}</span>
                            {r.is_manual && <span className="badge badge-slate">Manual</span>}
                            {r.price_change_pct > 2 && (
                              <span className="badge badge-rose">
                                <AlertTriangle size={11} /> +{r.price_change_pct}%
                              </span>
                            )}
                          </div>
                          <div className="tx-sub">
                            {scheduleText}
                            {r.matched_tx
                              ? ` · Matched ${fmtMoney(r.matched_tx.amount)} on ${r.matched_tx.date}`
                              : r.last_paid_date
                                ? ` · Last paid ${r.last_paid_date} (${fmtMoney(r.last_paid_amount)})`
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
                          title="View payment history"
                          onClick={() => setExpandedId(isExpanded ? null : r.id)}
                        >
                          <History size={13} /> {historyList.length}
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          title={isSkipped ? 'Unskip this month' : 'Skip this month'}
                          onClick={() => { onSkipMonth(r.id, paceMonth, !isSkipped).catch(() => {}); }}
                        >
                          <SkipForward size={13} /> {isSkipped ? 'Unskip' : 'Skip'}
                        </button>
                        <button type="button" className="icon-btn" aria-label={`Edit ${r.merchant}`} onClick={() => openEdit(r)}>
                          <Edit3 size={13} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => { onToggleActive(r.id, !r.active).catch(() => {}); }}
                        >
                          {r.active ? 'Hide' : 'Restore'}
                        </button>
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="rec-history-box">
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, gap: 6, flexWrap: 'wrap' }}>
                          <span style={{ fontSize: 12, fontWeight: 650 }}>Payment History ({historyList.length} charges found)</span>
                          {r.notes && <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Note: {r.notes}</span>}
                        </div>
                        {historyList.length === 0 ? (
                          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>No historical transactions matched pattern &quot;{r.match_pattern}&quot;.</div>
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
            aria-label="Recurring Bill Editor"
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0, fontSize: 16 }}>{editing ? `Edit Bill · ${editing.merchant}` : 'Add Recurring Bill'}</h3>
              <button type="button" className="icon-btn" onClick={() => setModalOpen(false)} aria-label="Close"><X size={16} /></button>
            </div>

            <div className="field">
              <label htmlFor="rec-merch">Merchant / Bill Name</label>
              <input
                id="rec-merch"
                className="input"
                placeholder="e.g. Netflix, Gym, Rent"
                value={merchant}
                onChange={e => { setMerchant(e.target.value); setFormErr(null); }}
                required
              />
            </div>

            <div className="form-grid-3">
              <div className="field">
                <label htmlFor="rec-amt">Expected Amount ($)</label>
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
                <label htmlFor="rec-freq">Frequency</label>
                <select id="rec-freq" className="select" value={frequency} onChange={e => setFrequency(e.target.value)}>
                  <option value="weekly">Weekly</option>
                  <option value="biweekly">Biweekly</option>
                  <option value="monthly">Monthly</option>
                  <option value="quarterly">Quarterly</option>
                  <option value="annual">Annual</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="rec-day">Due Day (1–31)</label>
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
                <label htmlFor="rec-cat">Category</label>
                <select id="rec-cat" className="select" value={categoryId} onChange={e => setCategoryId(e.target.value)}>
                  {categories.filter(c => !c.is_hidden || c.id === categoryId).map(c => (
                    <option key={c.id} value={c.id}>{c.emoji} {c.name}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="rec-acct">Payment Account</label>
                <input id="rec-acct" className="input" placeholder="e.g. Chase Sapphire" value={accountName} onChange={e => setAccountName(e.target.value)} />
              </div>
            </div>

            <div className="field">
              <label htmlFor="rec-pat">Transaction Match Substring</label>
              <input id="rec-pat" className="input" placeholder="lowercase text to auto-match paid txs" value={pattern} onChange={e => setPattern(e.target.value)} />
            </div>

            <div className="field">
              <label htmlFor="rec-notes">Notes</label>
              <input id="rec-notes" className="input" placeholder="Optional memo..." value={notes} onChange={e => setNotes(e.target.value)} />
            </div>

            {formErr && (
              <div role="alert" className="form-alert">
                {formErr}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              {editing ? (
                <InlineConfirmButton
                  label="Delete"
                  ariaLabel={`Delete recurring bill ${editing.merchant}`}
                  confirmLabel="Confirm Delete?"
                  icon={<Trash2 size={13} />}
                  className="btn btn-sm text-rose"
                  disabled={saving}
                  onConfirm={async () => {
                    setSaving(true);
                    try {
                      await onDelete(editing.id);
                      setModalOpen(false);
                    } catch (err: any) {
                      setFormErr(String(err?.message || err || 'Failed to delete bill.'));
                    } finally {
                      setSaving(false);
                    }
                  }}
                />
              ) : <span />}
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn" onClick={() => setModalOpen(false)}>Cancel</button>
                <button type="button" className="btn btn-primary" disabled={saving} onClick={handleSave}>
                  {editing ? 'Save Bill' : 'Create Bill'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
