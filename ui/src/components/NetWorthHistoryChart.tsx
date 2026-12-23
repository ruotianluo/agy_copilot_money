import React, { useEffect, useMemo, useState } from 'react';
import { TrendingUp, TrendingDown } from 'lucide-react';
import type { NetWorthHistoryPoint } from '../types';
import { fmtAxisMoney, fmtLiability, fmtMoney } from '../format';
import { useI18n } from '../i18n';

interface Props {
  history: NetWorthHistoryPoint[];
}

export const NetWorthHistoryChart: React.FC<Props> = ({ history }) => {
  const { tr, fmtMonth, fmtMonthCompact } = useI18n();
  const [range, setRange] = useState<'3m' | '6m' | 'ytd' | 'all'>('all');
  const [showSplit, setShowSplit] = useState(false);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  useEffect(() => {
    setHoverIdx(null);
  }, [range]);

  const data = useMemo(() => {
    if (range === '3m') return history.slice(-4);
    if (range === '6m') return history.slice(-7);
    if (range === 'ytd') {
      const yr = history[history.length - 1]?.month?.slice(0, 4);
      if (!yr) return history;
      const prevDec = `${Number(yr) - 1}-12`;
      return history.filter(p => p.month === prevDec || p.month.startsWith(yr));
    }
    return history;
  }, [history, range]);

  if (data.length === 0) return null;

  const first = data[0];
  const last = data[data.length - 1];
  const active = hoverIdx !== null && data[hoverIdx] ? data[hoverIdx] : last;
  const delta = last.net_worth - first.net_worth;
  const hasBaselinePct = first.net_worth !== 0;
  const deltaPct = hasBaselinePct ? (delta / Math.abs(first.net_worth)) * 100 : 0;
  const activeDebt = active.credit_total + active.loans_total;

  const W = 720;
  const H = 220;
  const padL = 62;
  const padR = 16;
  const padT = 18;
  const padB = 30;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;

  const allVals = showSplit
    ? data.flatMap(d => [d.net_worth, d.cash_total + d.investments_total + d.manual_assets_total, d.credit_total + d.loans_total])
    : data.map(d => d.net_worth);

  const rawMin = showSplit ? Math.min(0, ...allVals) : Math.min(...allVals);
  const rawMax = Math.max(...allVals);
  const rawSpread = rawMax - rawMin;
  const pad = rawSpread > 0 ? rawSpread * 0.08 : Math.max(Math.abs(rawMax) * 0.05, 100);
  const minV = showSplit && rawMin >= 0 ? 0 : rawMin - pad;
  const maxV = rawMax + pad;
  const span = Math.max(1, maxV - minV);

  const xOf = (i: number) => padL + (data.length > 1 ? (i / (data.length - 1)) * innerW : innerW / 2);
  const yOf = (v: number) => padT + innerH - ((v - minV) / span) * innerH;

  const nwPath = data.map((d, i) => `${i === 0 ? 'M' : 'L'}${xOf(i).toFixed(1)},${yOf(d.net_worth).toFixed(1)}`).join(' ');
  const areaPath = `${nwPath} L${xOf(data.length - 1).toFixed(1)},${(padT + innerH).toFixed(1)} L${xOf(0).toFixed(1)},${(padT + innerH).toFixed(1)} Z`;

  const assetsPath = data
    .map((d, i) => `${i === 0 ? 'M' : 'L'}${xOf(i).toFixed(1)},${yOf(d.cash_total + d.investments_total + d.manual_assets_total).toFixed(1)}`)
    .join(' ');
  const liabPath = data
    .map((d, i) => `${i === 0 ? 'M' : 'L'}${xOf(i).toFixed(1)},${yOf(d.credit_total + d.loans_total).toFixed(1)}`)
    .join(' ');

  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="card-header">
        <div>
          <h2 className="card-title">{tr('Net Worth History', '净资产历史趋势')}</h2>
          <div className="card-subtitle">
            <strong>{fmtMonth(active.month)}</strong>: <strong className="tabular">{fmtMoney(active.net_worth)}</strong>
            {' '}· {tr('Cash', '现金')} {fmtMoney(active.cash_total, true)} · {tr('Inv', '投资')} {fmtMoney(active.investments_total, true)}
            {active.manual_assets_total > 0 ? ` · ${tr('Assets', '资产')} ${fmtMoney(active.manual_assets_total, true)}` : ''}
            {' '}· {tr('Debt', '负债')} {fmtLiability(activeDebt, true)}
            {active.estimated ? tr(' (reconstructed)', '（历史推算）') : tr(' (snapshot)', '（实时快照）')}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span className={`badge tabular ${delta >= 0 ? 'badge-emerald' : 'badge-rose'}`}>
            {delta >= 0 ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
            {delta >= 0 ? '+' : ''}{fmtMoney(delta, true)}
            {hasBaselinePct ? ` (${deltaPct >= 0 ? '+' : ''}${deltaPct.toFixed(1)}%)` : ''}
          </span>
          <button
            type="button"
            aria-pressed={showSplit}
            className={`btn btn-sm ${showSplit ? 'btn-primary' : ''}`}
            onClick={() => setShowSplit(v => !v)}
          >
            {showSplit ? tr('Assets / Debt On', '资产/负债对比：开') : tr('Assets vs Debt', '资产 vs 负债')}
          </button>
          <div className="month-pills" role="group" aria-label={tr('Net worth range', '净资产时间范围')}>
            {(['3m', '6m', 'ytd', 'all'] as const).map(r => (
              <button
                key={r}
                type="button"
                aria-pressed={range === r}
                className={`pill-btn ${range === r ? 'active' : ''}`}
                onClick={() => setRange(r)}
              >
                {r === '3m' ? tr('3M', '近3月') : r === '6m' ? tr('6M', '近6月') : r === 'ytd' ? tr('YTD', '今年') : tr('ALL', '全部')}
              </button>
            ))}
          </div>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        style={{ width: '100%', height: 'auto', display: 'block', cursor: 'crosshair' }}
        onMouseLeave={() => setHoverIdx(null)}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const relX = ((e.clientX - rect.left) / rect.width) * W;
          const idx = data.length > 1 ? Math.round(((relX - padL) / innerW) * (data.length - 1)) : 0;
          setHoverIdx(Math.max(0, Math.min(data.length - 1, idx)));
        }}
      >
        <defs>
          <linearGradient id="nwHistGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {[0, 0.5, 1].map(f => {
          const v = minV + span * f;
          const y = yOf(v);
          return (
            <g key={f}>
              <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="var(--border-subtle)" strokeWidth="1" />
              <text x={padL - 8} y={y + 3} textAnchor="end" fontSize="10" fill="var(--text-muted)">
                {fmtAxisMoney(v)}
              </text>
            </g>
          );
        })}

        {data.length > 1 && <path d={areaPath} fill="url(#nwHistGrad)" pointerEvents="none" />}
        {showSplit && data.length > 1 && (
          <>
            <path d={assetsPath} fill="none" stroke="#10b981" strokeWidth="1.6" strokeDasharray="4 3" pointerEvents="none" />
            <path d={liabPath} fill="none" stroke="#f43f5e" strokeWidth="1.6" strokeDasharray="4 3" pointerEvents="none" />
          </>
        )}
        {data.length > 1 && (
          <path d={nwPath} fill="none" stroke="#38bdf8" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" pointerEvents="none" />
        )}

        {hoverIdx !== null && data[hoverIdx] && (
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

        {data.map((d, i) => {
          const step = Math.max(1, Math.ceil(data.length / 6));
          const nearEnd = i !== data.length - 1 && data.length - 1 - i < Math.max(2, step);
          const showLbl = data.length === 1 || i === 0 || i === data.length - 1 || (i % step === 0 && !nearEnd);
          const anchor = data.length === 1 ? 'middle' : i === 0 ? 'start' : i === data.length - 1 ? 'end' : 'middle';
          return (
            <g key={d.month} pointerEvents="none">
              <circle
                cx={xOf(i)}
                cy={yOf(d.net_worth)}
                r={hoverIdx === i ? 5 : 3}
                fill={d.estimated ? '#38bdf8' : '#10b981'}
                stroke="var(--bg-card)"
                strokeWidth="1.5"
              />
              {showLbl && (
                <text x={xOf(i)} y={H - 8} textAnchor={anchor} fontSize="10" fill="var(--text-muted)">
                  {fmtMonthCompact(d.month)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
};
