import React from 'react';
import { ShieldCheck, TrendingUp, TrendingDown } from 'lucide-react';
import type { DashboardSummary, NetWorthHistoryPoint, NetWorthSnapshot } from '../types';
import { fmtLiability, fmtMoney } from '../format';
import { useI18n } from '../i18n';

interface Props {
  summary: DashboardSummary;
  snapshots: NetWorthSnapshot[];
  monthlyHistory?: NetWorthHistoryPoint[];
  onOpenAccounts: () => void;
}

export const NetWorthCard: React.FC<Props> = ({ summary, snapshots, monthlyHistory = [], onOpenAccounts }) => {
  const { tr, isZh } = useI18n();
  const useMonthly = monthlyHistory.length >= 2 && snapshots.length <= 2;
  const ptsSource = useMonthly
    ? monthlyHistory.map(m => ({ date: m.month, val: m.net_worth }))
    : snapshots.length > 1
      ? snapshots.map(s => ({ date: s.date, val: s.net_worth }))
      : [{ date: '', val: summary.net_worth }, { date: '', val: summary.net_worth }];

  const first = ptsSource[0]?.val ?? summary.net_worth;
  const last = ptsSource[ptsSource.length - 1]?.val ?? summary.net_worth;
  const delta = last - first;
  const hasBaselinePct = first !== 0;
  const deltaPct = hasBaselinePct ? (delta / Math.abs(first)) * 100 : 0;
  const rangeLabel = useMonthly
    ? (isZh ? `近${ptsSource.length}个月` : `${ptsSource.length}m`)
    : snapshots.length > 1
      ? (isZh ? `近${snapshots.length - 1}天` : `${snapshots.length - 1}d`)
      : tr('now', '当前');

  const W = 280;
  const H = 64;
  const vals = ptsSource.map(p => p.val);
  const minV = Math.min(...vals);
  const maxV = Math.max(...vals);
  const span = Math.max(1, maxV - minV);
  const pts = vals.map((v, i) => {
    const x = (i / Math.max(1, vals.length - 1)) * (W - 8) + 4;
    const y = H - 8 - ((v - minV) / span) * (H - 16);
    return { x, y };
  });
  const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L${pts[pts.length - 1].x.toFixed(1)},${H} L${pts[0].x.toFixed(1)},${H} Z`;

  const cashVal = Math.max(0, summary.cash_total || 0);
  const invVal = Math.max(0, summary.investments_total || 0);
  const manualVal = Math.max(0, summary.manual_assets_total || 0);
  const totalAssets = Math.max(1, cashVal + invVal + manualVal);
  const cashPct = cashVal > 0 ? Math.max(2, (cashVal / totalAssets) * 100) : 0;
  const manualPct = manualVal > 0 ? Math.max(2, (manualVal / totalAssets) * 100) : 0;
  const invPct = invVal > 0 ? Math.max(0, 100 - cashPct - manualPct) : 0;
  const totalDebt = summary.credit_total + (summary.loans_total || 0);
  const debtColorClass = totalDebt > 0 ? 'text-rose' : totalDebt < 0 ? 'text-emerald' : 'text-muted';

  return (
    <div className="card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 14 }}>
      <div>
        <div className="card-header" style={{ marginBottom: 8 }}>
          <h2 className="card-title">{tr('Net Worth', '净资产')}</h2>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onOpenAccounts}>
            {isZh ? `${summary.account_count} 个账户 →` : `${summary.account_count} Accounts →`}
          </button>
        </div>

        <div className="tabular" style={{ fontSize: 30, fontWeight: 750, letterSpacing: '-0.03em', lineHeight: 1.1 }}>
          {fmtMoney(summary.net_worth)}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
          <span className={`badge ${delta >= 0 ? 'badge-emerald' : 'badge-rose'} tabular`}>
            {delta >= 0 ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
            {delta >= 0 ? '+' : ''}{fmtMoney(delta, true)}
            {hasBaselinePct ? ` (${deltaPct >= 0 ? '+' : ''}${deltaPct.toFixed(2)}%)` : ''} {rangeLabel}
          </span>
          {summary.credit_score && (
            <span className="badge badge-sky tabular">
              <ShieldCheck size={12} /> Experian {summary.credit_score.score}
            </span>
          )}
        </div>
      </div>

      {/* Sparkline */}
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={tr('Net worth trend sparkline', '净资产趋势折线图')}
        style={{ width: '100%', height: 64, display: 'block', cursor: 'pointer' }}
        onClick={onOpenAccounts}
      >
        <defs>
          <linearGradient id="nwGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.26" />
            <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.01" />
          </linearGradient>
        </defs>
        <path d={areaPath} fill="url(#nwGrad)" />
        <path d={linePath} fill="none" stroke="#38bdf8" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx={pts[pts.length - 1].x} cy={pts[pts.length - 1].y} r="3.5" fill="#38bdf8" />
      </svg>

      {/* Allocation bar + buckets */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', height: 7, borderRadius: 999, overflow: 'hidden', gap: 2, background: 'rgba(148, 163, 184, 0.14)' }}>
          {invPct > 0 && <div style={{ width: `${invPct}%`, background: 'linear-gradient(90deg, #38bdf8, #818cf8)' }} />}
          {cashPct > 0 && <div style={{ width: `${cashPct}%`, background: '#10b981' }} />}
          {manualPct > 0 && <div style={{ width: `${manualPct}%`, background: '#f59e0b' }} />}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: summary.manual_assets_total > 0 ? 'repeat(4, minmax(0, 1fr))' : 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
          <div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{tr('Investments', '投资')}</div>
            <div className="tabular text-sky" style={{ fontSize: 13.5, fontWeight: 700 }}>
              {fmtMoney(summary.investments_total, true)}
            </div>
          </div>
          <div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{tr('Cash', '现金')}</div>
            <div className="tabular text-emerald" style={{ fontSize: 13.5, fontWeight: 700 }}>
              {fmtMoney(summary.cash_total, true)}
            </div>
          </div>
          {summary.manual_assets_total > 0 && (
            <div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{tr('Assets', '其他资产')}</div>
              <div className="tabular text-amber" style={{ fontSize: 13.5, fontWeight: 700 }}>
                {fmtMoney(summary.manual_assets_total, true)}
              </div>
            </div>
          )}
          <div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{tr('Debt', '负债')} ({summary.credit_utilization_pct}%)</div>
            <div className={`tabular ${debtColorClass}`} style={{ fontSize: 13.5, fontWeight: 700 }}>
              {fmtLiability(totalDebt, true)}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
