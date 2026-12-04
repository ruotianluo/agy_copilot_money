import React, { useEffect, useMemo, useState } from 'react';
import { Download, TrendingUp, TrendingDown } from 'lucide-react';
import type { MonthlyOverviewPoint } from '../types';
import { fmtAxisMoney, fmtMoney, fmtMonthLabel, fmtMonthShort, fmtPct } from '../format';
import { HorizontalDragStrip } from './HorizontalDragStrip';

interface Props {
  monthlyOverview: MonthlyOverviewPoint[];
  onSelectMonth: (ym: string) => void;
  onExportCsv: () => void;
}

function isUnreliablePartialRate(m: MonthlyOverviewPoint): boolean {
  return Boolean(m.is_partial && (m.income <= 0 || m.savings_rate_pct < -100));
}

function effectiveSavingsRate(m: MonthlyOverviewPoint): number {
  if (m.income <= 0 && m.spent > 0) {
    return m.savings_rate_pct < 0 ? m.savings_rate_pct : -100;
  }
  return m.savings_rate_pct;
}

function formatSavingsRateLabel(m: MonthlyOverviewPoint): string {
  if (isUnreliablePartialRate(m)) return 'MTD (partial)';
  if (m.income <= 0 && m.spent <= 0) return '—';
  const rate = effectiveSavingsRate(m);
  if (rate < -100) return '< -100%';
  return fmtPct(rate);
}

function savingsRateBadgeClass(m: MonthlyOverviewPoint): string {
  if (isUnreliablePartialRate(m) || (m.income <= 0 && m.spent <= 0)) return 'badge-slate';
  const rate = effectiveSavingsRate(m);
  if (rate >= 20) return 'badge-emerald';
  if (rate >= 0) return 'badge-amber';
  return 'badge-rose';
}

export const CashFlowView: React.FC<Props> = ({ monthlyOverview, onSelectMonth, onExportCsv }) => {
  const [range, setRange] = useState<'6m' | '12m' | 'all'>('12m');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  useEffect(() => {
    setHoverIdx(null);
  }, [range]);

  const data = useMemo(() => {
    const sorted = [...monthlyOverview].sort((a, b) => a.month.localeCompare(b.month));
    if (range === '6m') return sorted.slice(-6);
    if (range === '12m') return sorted.slice(-12);
    return sorted;
  }, [monthlyOverview, range]);

  const totals = useMemo(() => {
    const income = data.reduce((s, m) => s + m.income, 0);
    const spent = data.reduce((s, m) => s + m.spent, 0);
    const net = income - spent;
    const avgSavingsRate = income > 0 ? (net / income) * 100 : spent > 0 ? -100 : 0;
    const avgMonthlySpend = data.length > 0 ? spent / data.length : 0;
    const avgMonthlyIncome = data.length > 0 ? income / data.length : 0;
    return { income, spent, net, avgSavingsRate, avgMonthlySpend, avgMonthlyIncome };
  }, [data]);

  const W = 720;
  const H = 260;
  const padL = 56;
  const padR = 46;
  const padT = 22;
  const padB = 34;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;

  const maxBar = Math.max(1000, ...data.map(d => Math.max(d.income, d.spent))) * 1.12;
  const slotW = data.length > 0 ? innerW / data.length : innerW;
  const barW = Math.min(22, Math.max(6, slotW * 0.3));
  const yBar = (v: number) => padT + innerH - (Math.max(0, v) / maxBar) * innerH;

  // Savings rate secondary axis: clamped to [-50, 100]
  const yRate = (pct: number) => {
    const clamped = Math.max(-50, Math.min(100, pct));
    return padT + innerH - ((clamped + 50) / 150) * innerH;
  };

  // Minimum slot gap between X-axis labels (~64 SVG units center-to-center so labels never collide at 380px–1280px)
  const minLabelGap = Math.max(1, Math.ceil(64 / Math.max(1, slotW)));
  const xStep = Math.max(minLabelGap, data.length > 10 ? Math.ceil(data.length / 8) : 1);

  // Build savings-rate path skipping unreliable partial-month outliers
  const ratePlotPoints = data
    .map((d, i) => ({
      d,
      i,
      cx: padL + i * slotW + slotW / 2,
      rate: effectiveSavingsRate(d),
      plottable: !isUnreliablePartialRate(d) && (d.income > 0 || d.spent > 0),
    }))
    .filter(pt => pt.plottable);

  const ratePath = ratePlotPoints
    .map((pt, idx) => `${idx === 0 ? 'M' : 'L'}${pt.cx.toFixed(1)},${yRate(pt.rate).toFixed(1)}`)
    .join(' ');

  const hovered = hoverIdx !== null && data[hoverIdx] ? data[hoverIdx] : data[data.length - 1];

  return (
    <>
      <section className="kpi-strip">
        <div className="kpi-card">
          <div className="kpi-label">Total Income ({data.length}m)</div>
          <div className="kpi-value tabular text-sky">{fmtMoney(totals.income)}</div>
          <div className="kpi-sub">Avg {fmtMoney(totals.avgMonthlyIncome)}/mo</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Total Spending ({data.length}m)</div>
          <div className="kpi-value tabular">{fmtMoney(totals.spent)}</div>
          <div className="kpi-sub">Avg {fmtMoney(totals.avgMonthlySpend)}/mo</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Net Cash Flow</div>
          <div className={`kpi-value tabular ${totals.net >= 0 ? 'text-emerald' : 'text-rose'}`}>
            {totals.net >= 0 ? '+' : ''}{fmtMoney(totals.net)}
          </div>
          <div className="kpi-sub">Income minus net spending</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Avg Savings Rate</div>
          <div className={`kpi-value tabular ${totals.avgSavingsRate >= 20 ? 'text-emerald' : totals.avgSavingsRate >= 0 ? 'text-amber' : 'text-rose'}`}>
            {fmtPct(totals.avgSavingsRate)}
          </div>
          <div className="kpi-sub">Target ≥ 20% healthy savings</div>
        </div>
      </section>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-header">
          <div>
            <h2 className="card-title">Income vs Spending &amp; Savings Rate</h2>
            <div className="card-subtitle">
              {hovered ? (
                <>
                  <strong>{fmtMonthLabel(hovered.month)}</strong>
                  {hovered.is_partial && <> <span className="badge badge-slate" style={{ padding: '1px 6px', fontSize: 10 }}>MTD</span></>}
                  {' '}· Income{' '}
                  <span className="text-sky tabular">{fmtMoney(hovered.income)}</span> · Spent{' '}
                  <span className="text-rose tabular">{fmtMoney(hovered.spent)}</span> · Net{' '}
                  <span className={`tabular ${hovered.net_cash_flow >= 0 ? 'text-emerald' : 'text-rose'}`}>
                    {hovered.net_cash_flow >= 0 ? '+' : ''}{fmtMoney(hovered.net_cash_flow)}
                    {isUnreliablePartialRate(hovered) ? ' · MTD (partial)' : ` (${formatSavingsRateLabel(hovered)})`}
                  </span>
                </>
              ) : 'Hover a month bar for details'}
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div className="month-pills" role="group" aria-label="Cash flow range">
              {(['6m', '12m', 'all'] as const).map(r => (
                <button
                  key={r}
                  type="button"
                  aria-pressed={range === r}
                  className={`pill-btn ${range === r ? 'active' : ''}`}
                  onClick={() => setRange(r)}
                >
                  {r === '6m' ? '6M' : r === '12m' ? '12M' : 'All'}
                </button>
              ))}
            </div>
            <button type="button" className="btn btn-sm" onClick={onExportCsv}>
              <Download size={13} /> Export CSV
            </button>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 14, fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 8, flexWrap: 'wrap' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span style={{ width: 10, height: 10, borderRadius: 2, background: '#38bdf8', display: 'inline-block' }} /> Income
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span style={{ width: 10, height: 10, borderRadius: 2, background: '#f43f5e', display: 'inline-block' }} /> Spending
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span style={{ width: 12, height: 2.5, background: '#10b981', display: 'inline-block' }} /> Savings Rate %
          </span>
        </div>

        {data.length === 0 ? (
          <div style={{ padding: 28, textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
            No monthly cash flow data available yet. Import or add transactions to populate the chart.
          </div>
        ) : (
        <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block' }} onMouseLeave={() => setHoverIdx(null)}>
          {[0, 0.25, 0.5, 0.75, 1].map(frac => {
            const val = maxBar * frac;
            const y = yBar(val);
            return (
              <g key={frac}>
                <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="var(--border-subtle)" strokeWidth="1" />
                <text x={padL - 8} y={y + 3} textAnchor="end" fontSize="10" fill="var(--text-muted)">
                  {fmtAxisMoney(val)}
                </text>
              </g>
            );
          })}

          {/* Savings rate right axis ticks */}
          {[-50, 0, 50, 100].map(pct => (
            <text key={pct} x={W - 4} y={yRate(pct) + 3} textAnchor="end" fontSize="9.5" fill="var(--accent-emerald)" opacity="0.85">
              {pct}%
            </text>
          ))}

          {data.map((d, i) => {
            const cx = padL + i * slotW + slotW / 2;
            const incH = Math.max(0, padT + innerH - yBar(d.income));
            const spH = Math.max(0, padT + innerH - yBar(d.spent));
            const isHov = hoverIdx === i;
            const isStaticLabel =
              data.length === 1 ||
              i === 0 ||
              i === data.length - 1 ||
              (i % xStep === 0 && i >= minLabelGap && data.length - 1 - i >= minLabelGap);
            const suppressedByHover = hoverIdx !== null && !isHov && Math.abs(i - hoverIdx) < minLabelGap;
            const showXLabel = isHov || (isStaticLabel && !suppressedByHover);
            return (
              <g
                key={d.month}
                style={{ cursor: 'pointer' }}
                onMouseEnter={() => setHoverIdx(i)}
                onClick={() => onSelectMonth(d.month)}
              >
                {/* Full-height hit area so $0 / small months are always hoverable and clickable */}
                <rect
                  x={padL + i * slotW}
                  y={padT}
                  width={slotW}
                  height={innerH}
                  rx="6"
                  fill={isHov ? 'rgba(56,189,248,0.09)' : 'transparent'}
                />
                <rect
                  x={cx - barW - 1.5}
                  y={yBar(d.income)}
                  width={barW}
                  height={incH}
                  rx="4"
                  fill="#38bdf8"
                  opacity={isHov ? 1 : 0.85}
                  pointerEvents="none"
                />
                <rect
                  x={cx + 1.5}
                  y={yBar(d.spent)}
                  width={barW}
                  height={spH}
                  rx="4"
                  fill="#f43f5e"
                  opacity={isHov ? 1 : 0.85}
                  pointerEvents="none"
                />
                {showXLabel && (
                  <text
                    x={cx}
                    y={H - 10}
                    textAnchor="middle"
                    fontSize="10"
                    fill={isHov ? 'var(--text-primary)' : 'var(--text-muted)'}
                    fontWeight={isHov ? 700 : 500}
                    pointerEvents="none"
                  >
                    {fmtMonthShort(d.month)}
                  </text>
                )}
              </g>
            );
          })}

          {/* Savings Rate Overlay Line */}
          {ratePlotPoints.length > 1 && (
            <path d={ratePath} fill="none" stroke="#10b981" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" pointerEvents="none" />
          )}
          {ratePlotPoints.map(pt => {
            const cy = yRate(pt.rate);
            return (
              <circle
                key={`pt-${pt.d.month}`}
                cx={pt.cx}
                cy={cy}
                r={hoverIdx === pt.i ? 5 : 3.2}
                fill={pt.rate >= 0 ? '#10b981' : '#f43f5e'}
                stroke="var(--bg-card)"
                strokeWidth="1.5"
                pointerEvents="none"
              />
            );
          })}
        </svg>
        )}
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Monthly Cash Flow Breakdown</h2>
          <div className="card-subtitle">Click any month row to inspect its transactions &amp; pace</div>
        </div>
        <HorizontalDragStrip scrollClassName="table-wrap" ariaLabel="Monthly cash flow breakdown table" ignoreInteractive>
          <table className="data-table">
            <thead>
              <tr>
                <th>Month</th>
                <th className="num">Income</th>
                <th className="num">Spending</th>
                <th className="num">Net Cash Flow</th>
                <th className="num">Savings Rate</th>
                <th className="num">Transfers</th>
                <th className="num">Txs</th>
              </tr>
            </thead>
            <tbody>
              {[...data].reverse().map(m => (
                <tr
                  key={m.month}
                  tabIndex={0}
                  role="button"
                  style={{ cursor: 'pointer' }}
                  onClick={() => onSelectMonth(m.month)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectMonth(m.month);
                    }
                  }}
                >
                  <td>
                    <strong>{fmtMonthLabel(m.month)}</strong>
                    {m.is_partial && (
                      <span className="badge badge-slate" style={{ marginLeft: 6, padding: '1px 6px', fontSize: 10 }}>
                        MTD
                      </span>
                    )}
                  </td>
                  <td className="num tabular text-sky">{fmtMoney(m.income)}</td>
                  <td className="num tabular">{fmtMoney(m.spent)}</td>
                  <td className={`num tabular ${m.net_cash_flow >= 0 ? 'text-emerald' : 'text-rose'}`}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      {m.net_cash_flow >= 0 ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
                      {m.net_cash_flow >= 0 ? '+' : ''}{fmtMoney(m.net_cash_flow)}
                    </span>
                  </td>
                  <td className="num tabular">
                    <span
                      className={`badge ${savingsRateBadgeClass(m)}`}
                      title={m.is_partial ? 'Month-to-date partial period' : fmtPct(effectiveSavingsRate(m))}
                    >
                      {formatSavingsRateLabel(m)}
                    </span>
                  </td>
                  <td className="num tabular text-muted">{fmtMoney(m.transfers, true)}</td>
                  <td className="num tabular text-muted">{m.tx_count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </HorizontalDragStrip>
      </div>
    </>
  );
};
