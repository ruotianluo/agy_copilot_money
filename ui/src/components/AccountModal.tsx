import React, { useEffect, useRef, useState } from 'react';
import { X, Save, Trash2, TrendingUp, TrendingDown } from 'lucide-react';
import { bridge } from '../api';
import type { Account, AccountGroup, AccountHistoryPoint } from '../types';
import { fmtAxisMoney, fmtLiability, fmtMoney } from '../format';
import { useI18n } from '../i18n';
import { InlineConfirmButton } from './InlineConfirmButton';
import { useDialogA11y } from './useDialogA11y';

interface AccountEditorProps {
  open: boolean;
  editing: Account | null;
  onClose: () => void;
  onSave: (payload: Record<string, unknown>, isEdit: boolean) => Promise<void>;
  onDelete?: (id: string) => Promise<void>;
}

export const ManualAccountModal: React.FC<AccountEditorProps> = ({
  open,
  editing,
  onClose,
  onSave,
  onDelete,
}) => {
  const { tr, isZh } = useI18n();
  const [name, setName] = useState('');
  const [institution, setInstitution] = useState('');
  const [group, setGroup] = useState<AccountGroup>('real_estate');
  const [balance, setBalance] = useState('');
  const [creditLimit, setCreditLimit] = useState('');
  const [notes, setNotes] = useState('');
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
      setName(editing.name);
      setInstitution(editing.institution);
      setGroup(editing.account_group);
      setBalance(String(editing.balance));
      setCreditLimit(editing.credit_limit != null ? String(editing.credit_limit) : '');
      setNotes(editing.notes || '');
    } else {
      setName('');
      setInstitution('');
      setGroup('real_estate');
      setBalance('');
      setCreditLimit('');
      setNotes('');
    }
    setFormErr(null);
  }, [open, editing]);

  if (!open) return null;

  const submit = async (e?: React.SyntheticEvent) => {
    e?.preventDefault();
    if (saving) return;
    if (!name.trim()) {
      setFormErr(tr('Please enter an account or asset name.', '请输入账户或资产名称。'));
      return;
    }
    const parsedBal = Number(balance);
    if (balance.trim() === '' || !Number.isFinite(parsedBal)) {
      setFormErr(tr('Please enter a valid numeric balance (0 is allowed).', '请输入有效的数字余额（可为 0）。'));
      return;
    }
    const parsedLimit = creditLimit.trim() !== '' ? Number(creditLimit) : null;
    if (parsedLimit !== null && (!Number.isFinite(parsedLimit) || parsedLimit < 0)) {
      setFormErr(tr('Credit limit / principal must be a valid non-negative number.', '信用额度或本金必须为非负数字。'));
      return;
    }
    setFormErr(null);
    setSaving(true);
    try {
      await onSave(
        {
          ...(editing ? { id: editing.id } : {}),
          name: name.trim(),
          institution: institution.trim() || (group === 'real_estate' ? 'Real Estate' : group === 'vehicles' ? 'Vehicle' : group === 'loans' ? 'Lender' : 'Manual'),
          account_group: group,
          balance: parsedBal,
          credit_limit: parsedLimit,
          notes: notes.trim(),
        },
        Boolean(editing)
      );
      onClose();
    } catch (err: any) {
      setFormErr(String(err?.message || err || tr('Failed to save account.', '保存账户失败。')));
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
        aria-label={tr('Manual Asset or Liability', '手动资产或负债')}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 style={{ margin: 0, fontSize: 16 }}>{editing ? `${tr('Update', '更新')} ${editing.name}` : tr('Add Manual Asset / Liability', '添加手动资产 / 负债')}</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={tr('Close', '关闭')}><X size={16} /></button>
        </div>

        <div className="field">
          <label htmlFor="ma-grp">{tr('Category / Type', '资产 / 负债类型')}</label>
          <select id="ma-grp" className="select" value={group} onChange={e => setGroup(e.target.value as AccountGroup)}>
            <optgroup label={tr('Assets (+ Net Worth)', '资产（计入净资产 +）')}>
              <option value="real_estate">{tr('🏠 Real Estate / Home Equity', '🏠 房产 / 房屋净值')}</option>
              <option value="vehicles">{tr('🚗 Vehicle (Car / EV)', '🚗 车辆资产')}</option>
              <option value="other_assets">{tr('💎 Other Asset (Valuables / Private Equity)', '💎 其他资产（贵重物品 / 股权）')}</option>
              <option value="cash">{tr('💵 Manual Cash / Wallet', '💵 手动现金 / 钱包')}</option>
              <option value="investments">{tr('📈 Manual Brokerage / 401(k)', '📈 手动券商 / 401(k)')}</option>
            </optgroup>
            <optgroup label={tr('Liabilities (- Net Worth)', '负债（扣减净资产 -）')}>
              <option value="loans">{tr('🏦 Mortgage / Auto Loan / Student Loan', '🏦 房贷 / 车贷 / 助学贷款')}</option>
              <option value="credit">{tr('💳 Manual Credit Card', '💳 手动信用卡')}</option>
            </optgroup>
          </select>
        </div>

        <div className="form-grid-2">
          <div className="field">
            <label htmlFor="ma-name">{tr('Name', '名称')}</label>
            <input
              id="ma-name"
              className="input"
              placeholder={tr('e.g. Primary Home, Tesla Model Y, Mortgage', '如：自住房、Tesla Model Y、房贷')}
              value={name}
              onChange={e => { setName(e.target.value); setFormErr(null); }}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="ma-inst">{tr('Institution / Source', '机构 / 估值来源')}</label>
            <input id="ma-inst" className="input" placeholder={tr('e.g. Zillow, KBB, Chase Home', '如：Zillow、KBB、Chase 房贷')} value={institution} onChange={e => setInstitution(e.target.value)} />
          </div>
        </div>

        <div className="form-grid-2">
          <div className="field">
            <label htmlFor="ma-bal">{group === 'loans' || group === 'credit' ? tr('Current Balance Owed ($)', '当前欠款余额 ($)') : tr('Current Valuation ($)', '当前估值 ($)')}</label>
            <input
              id="ma-bal"
              className="input tabular"
              type="number"
              step="0.01"
              value={balance}
              onChange={e => { setBalance(e.target.value); setFormErr(null); }}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="ma-lim">{group === 'loans' ? tr('Original Principal (opt)', '原始贷款本金（可选）') : tr('Credit Limit (opt)', '信用额度（可选）')}</label>
            <input
              id="ma-lim"
              className="input tabular"
              type="number"
              step="0.01"
              min="0"
              value={creditLimit}
              onChange={e => { setCreditLimit(e.target.value); setFormErr(null); }}
            />
          </div>
        </div>

        <div className="field">
          <label htmlFor="ma-notes">{tr('Notes (e.g. interest rate, Zillow link, VIN)', '备注（如利率、Zillow 链接、车架号）')}</label>
          <input id="ma-notes" className="input" placeholder={tr('Optional details...', '可选备注...')} value={notes} onChange={e => setNotes(e.target.value)} />
        </div>

        {formErr && (
          <div role="alert" className="form-alert">
            {formErr}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {editing && onDelete ? (
            <InlineConfirmButton
              label={editing.is_manual ? tr('Delete', '删除') : tr('Hide', '隐藏')}
              ariaLabel={editing.is_manual ? (isZh ? `删除 ${editing.name}` : `Delete ${editing.name}`) : (isZh ? `隐藏 ${editing.name}` : `Hide ${editing.name}`)}
              confirmLabel={editing.is_manual ? tr('Confirm Delete?', '确认删除？') : tr('Confirm Hide?', '确认隐藏？')}
              icon={<Trash2 size={13} />}
              className="btn btn-sm text-rose"
              disabled={saving}
              onConfirm={async () => {
                setSaving(true);
                try {
                  await onDelete(editing.id);
                  onClose();
                } catch (err: any) {
                  setFormErr(String(err?.message || err || tr('Action failed.', '操作失败。')));
                } finally {
                  setSaving(false);
                }
              }}
            />
          ) : <span />}
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn" onClick={onClose}>{tr('Cancel', '取消')}</button>
            <button type="button" className="btn btn-primary" disabled={saving} onClick={submit}>
              <Save size={14} /> {editing ? tr('Update Valuation', '更新估值') : tr('Add to Net Worth', '添加到净资产')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

interface AccountHistoryDrawerProps {
  account: Account | null;
  onClose: () => void;
  onEdit: (acct: Account) => void;
}

export const AccountHistoryDrawer: React.FC<AccountHistoryDrawerProps> = ({ account, onClose, onEdit }) => {
  const { tr, acctGroupLabel, txTypeLabel, fmtMonthCompact } = useI18n();
  const [history, setHistory] = useState<AccountHistoryPoint[]>([]);
  const [recentTxs, setRecentTxs] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const { dialogRef, overlayProps } = useDialogA11y(Boolean(account), onClose);

  useEffect(() => {
    setHistory([]);
    setRecentTxs([]);
    setHoverIdx(null);
    if (!account) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    bridge
      .callRawTool('app_get_account_history', { account_id: account.id })
      .then((res: any) => {
        if (cancelled) return;
        setHistory(res?.history || []);
        setRecentTxs(res?.recent_transactions || []);
      })
      .catch(() => {
        if (cancelled) return;
        setHistory([]);
        setRecentTxs([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [account?.id]);

  if (!account) return null;

  const first = history[0]?.balance ?? account.balance;
  const last = history[history.length - 1]?.balance ?? account.balance;
  const delta = last - first;
  const hasBaselinePct = first !== 0;
  const deltaPct = hasBaselinePct ? (delta / Math.abs(first)) * 100 : 0;

  const W = 380;
  const H = 144;
  const padL = 52;
  const padR = 12;
  const padT = 14;
  const padB = 24;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;
  const vals = history.length > 0 ? history.map(h => h.balance) : [account.balance];
  const rawMin = Math.min(...vals);
  const rawMax = Math.max(...vals);
  const rawSpread = rawMax - rawMin;
  const pad = rawSpread > 0 ? rawSpread * 0.08 : Math.max(Math.abs(rawMax) * 0.05, 10);
  const minV = rawMin - pad;
  const maxV = rawMax + pad;
  const span = Math.max(1, maxV - minV);

  const xOf = (i: number) => padL + (history.length > 1 ? (i / (history.length - 1)) * innerW : innerW / 2);
  const yOf = (v: number) => padT + innerH - ((v - minV) / span) * innerH;
  const path = history.map((h, i) => `${i === 0 ? 'M' : 'L'}${xOf(i).toFixed(1)},${yOf(h.balance).toFixed(1)}`).join(' ');
  const isLiab = account.account_group === 'credit' || account.account_group === 'loans';
  const lineColor = isLiab ? '#f43f5e' : '#38bdf8';
  const hoveredPt = hoverIdx !== null && history[hoverIdx] ? history[hoverIdx] : null;
  const balClass = isLiab
    ? (account.balance > 0 ? 'text-rose' : account.balance < 0 ? 'text-emerald' : '')
    : (account.balance < 0 ? 'text-rose' : '');

  return (
    <div className="overlay" {...overlayProps}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="drawer"
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={tr('Account Balance History', '账户余额历史')}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
              {account.institution} · {account.subtype || acctGroupLabel(account.account_group)} {account.mask ? `••${account.mask}` : ''}
            </div>
            <h3 style={{ margin: '2px 0 4px', fontSize: 18, wordBreak: 'break-word' }}>{account.name}</h3>
            <div className={`tabular ${balClass}`} style={{ fontSize: 24, fontWeight: 750 }}>
              {isLiab ? fmtLiability(account.balance) : fmtMoney(account.balance)}
            </div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={tr('Close account history', '关闭账户历史')}><X size={16} /></button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {!loading && history.length >= 2 && (
            <span className={`badge tabular ${delta >= 0 ? (isLiab ? 'badge-rose' : 'badge-emerald') : (isLiab ? 'badge-emerald' : 'badge-rose')}`}>
              {delta >= 0 ? <TrendingUp size={11} /> : <TrendingDown size={11} />}
              {delta >= 0 ? '+' : ''}{fmtMoney(delta)}
              {hasBaselinePct ? ` (${deltaPct >= 0 ? '+' : ''}${deltaPct.toFixed(1)}%)` : ''}
            </span>
          )}
          {account.is_manual && <span className="badge badge-sky">{tr('Manual Account', '手动账户')}</span>}
          <button type="button" className="btn btn-sm" style={{ marginLeft: 'auto' }} onClick={() => onEdit(account)}>
            {tr('Update Valuation', '更新估值')}
          </button>
        </div>

        <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-subtle)', borderRadius: 12, padding: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 6, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12, fontWeight: 650 }}>{tr('Historical Balance Curve', '历史余额曲线')}</span>
            {!loading && hoveredPt && (
              <span className="tabular" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                <strong>{fmtMonthCompact(hoveredPt.month)}</strong>:{' '}
                <strong style={{ color: 'var(--text-primary)' }}>
                  {isLiab ? fmtLiability(hoveredPt.balance) : fmtMoney(hoveredPt.balance)}
                </strong>
                {hoveredPt.estimated ? tr(' (est)', '（推算）') : ''}
              </span>
            )}
          </div>
          {loading ? (
            <div style={{ padding: 24, textAlign: 'center', fontSize: 12, color: 'var(--text-muted)' }}>{tr('Loading balance history...', '正在加载余额历史...')}</div>
          ) : history.length > 0 ? (
            <svg
              viewBox={`0 0 ${W} ${H}`}
              style={{ width: '100%', height: 'auto', display: 'block', cursor: 'crosshair' }}
              onMouseLeave={() => setHoverIdx(null)}
              onMouseMove={(e) => {
                if (history.length <= 1) {
                  setHoverIdx(0);
                  return;
                }
                const rect = e.currentTarget.getBoundingClientRect();
                const relX = ((e.clientX - rect.left) / rect.width) * W;
                const idx = Math.round(((relX - padL) / innerW) * (history.length - 1));
                setHoverIdx(Math.max(0, Math.min(history.length - 1, idx)));
              }}
            >
              {[0, 0.5, 1].map(f => {
                const v = minV + span * f;
                const y = yOf(v);
                return (
                  <g key={f}>
                    <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="var(--border-subtle)" strokeWidth="1" />
                    <text x={padL - 6} y={y + 3} textAnchor="end" fontSize="9.5" fill="var(--text-muted)">
                      {fmtAxisMoney(v)}
                    </text>
                  </g>
                );
              })}
              {history.length > 1 && (
                <path d={path} fill="none" stroke={lineColor} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" pointerEvents="none" />
              )}
              {hoverIdx !== null && history[hoverIdx] && (
                <line
                  x1={xOf(hoverIdx)}
                  y1={padT}
                  x2={xOf(hoverIdx)}
                  y2={padT + innerH}
                  stroke="var(--border-strong)"
                  strokeWidth="1"
                  strokeDasharray="3 3"
                  pointerEvents="none"
                />
              )}
              {history.map((h, i) => {
                const isHov = hoverIdx === i;
                const showLbl = history.length === 1 || i === 0 || i === history.length - 1 || i === Math.floor(history.length / 2);
                const anchor = history.length === 1 ? 'middle' : i === 0 ? 'start' : i === history.length - 1 ? 'end' : 'middle';
                return (
                  <g key={h.month} pointerEvents="none">
                    <circle
                      cx={xOf(i)}
                      cy={yOf(h.balance)}
                      r={isHov ? 5 : 3}
                      fill={lineColor}
                      stroke={isHov ? 'var(--bg-card)' : 'none'}
                      strokeWidth={isHov ? 1.8 : 0}
                    />
                    {showLbl && (
                      <text x={xOf(i)} y={H - 6} textAnchor={anchor} fontSize="9.5" fill={isHov ? 'var(--text-primary)' : 'var(--text-muted)'}>
                        {fmtMonthCompact(h.month)}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
          ) : (
            <div style={{ padding: 18, fontSize: 12, color: 'var(--text-muted)' }}>{tr('No history snapshots yet.', '暂无历史余额快照。')}</div>
          )}
        </div>

        {account.notes && (
          <div style={{ fontSize: 12, color: 'var(--text-secondary)', padding: '8px 10px', borderRadius: 9, background: 'var(--bg-elevated)' }}>
            <strong>{tr('Notes:', '备注：')}</strong> {account.notes}
          </div>
        )}

        <div>
          <div style={{ fontSize: 12.5, fontWeight: 650, marginBottom: 8 }}>
            {tr('Recent Activity', '近期交易')} {!loading && `(${recentTxs.length})`}
          </div>
          {loading ? (
            <div style={{ fontSize: 12, color: 'var(--text-muted)', padding: '8px 0' }}>{tr('Loading recent activity...', '正在加载近期交易...')}</div>
          ) : recentTxs.length === 0 ? (
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{tr('No transactions recorded on this account.', '该账户暂无交易记录。')}</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {recentTxs.slice(0, 15).map(t => (
                <div key={t.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, padding: '6px 8px', borderRadius: 8, background: 'var(--bg-card)' }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.merchant}</div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{t.date} · {txTypeLabel(t.tx_type)}</div>
                  </div>
                  <div className="tabular" style={{ fontWeight: 650, flexShrink: 0, marginLeft: 10 }}>
                    {fmtMoney(t.amount)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
