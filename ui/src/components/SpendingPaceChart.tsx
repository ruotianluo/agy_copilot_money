import React, { useState } from 'react';
import { Sparkles } from 'lucide-react';
import type { PacePoint } from '../types';
import { fmtAxisMoney, fmtMoney } from '../format';
import { useI18n } from '../i18n';

interface Props {
  series: PacePoint[];
  paceMonth: string;
  prevMonth: string;
  totalSpent: number;
  totalBudget: number;
  leftToSpend: number;
  paceDelta: number;
  canAskAgent: boolean;
  onAskAgent: () => void;
}

export const SpendingPaceChart: React.FC<Props> = ({
  series,
  paceMonth,
  prevMonth,
  totalSpent,
  totalBudget,
  leftToSpend,
  paceDelta,
  canAskAgent,
  onAskAgent,
}) => {
  const { tr, isZh, fmtMonth } = useI18n();
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const W = 560;
  const H = 195;
  const padL = 10;
  const padR = 54;
  const padT = 18;
  const padB = 26;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;

  const maxY = Math.max(
    totalBudget * 1.12,
    ...series.map(p => Math.max(p.ideal, p.actual ?? 0, p.prevMonth)),
    100
  );

  const xOf = (idx: number) =>
    padL + (series.length > 1 ? (idx / (series.length - 1)) * innerW : innerW / 2);
  const yOf = (val: number) => padT + innerH - (val / maxY) * innerH;

  const actualPoints = series
    .map((p, i) => (p.actual !== null ? { i, x: xOf(i), y: yOf(p.actual), p } : null))
    .filter(Boolean) as { i: number; x: number; y: number; p: PacePoint }[];

  const idealPath = series
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(i).toFixed(1)},${yOf(p.ideal).toFixed(1)}`)
    .join(' ');

  const prevPath = series
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(i).toFixed(1)},${yOf(p.prevMonth).toFixed(1)}`)
    .join(' ');

  const actualPath = actualPoints
    .map((pt, idx) => `${idx === 0 ? 'M' : 'L'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`)
    .join(' ');

  const lastPt = actualPoints[actualPoints.length - 1];
  const areaPath =
    actualPoints.length > 0
      ? `${actualPath} L${lastPt.x.toFixed(1)},${(padT + innerH).toFixed(1)} L${actualPoints[0].x.toFixed(1)},${(padT + innerH).toFixed(1)} Z`
      : '';

  const paceActual = lastPt?.p.actual ?? totalSpent;
  const paceLeft = totalBudget > 0 ? Math.round((totalBudget - paceActual) * 100) / 100 : leftToSpend;
  const effectivePaceDelta = lastPt && lastPt.p.actual !== null
    ? Math.round((lastPt.p.actual - lastPt.p.ideal) * 100) / 100
    : paceDelta;
  const isOverPace = effectivePaceDelta > 0;
  const strokeColor = isOverPace ? '#f43f5e' : '#10b981';
  const activePoint = hoverIdx !== null && series[hoverIdx] ? series[hoverIdx] : lastPt?.p;
  const isFutureHover = Boolean(activePoint && activePoint.actual === null);
  const dailyRate = lastPt && lastPt.p.day > 0 && lastPt.p.actual !== null ? lastPt.p.actual / lastPt.p.day : 0;
  const projectedForDay = isFutureHover && activePoint ? Math.round(dailyRate * activePoint.day * 100) / 100 : null;

  const dayTicks = series.length > 0
    ? Array.from(new Set([1, 8, 15, 22, series.length].filter(d => d >= 1 && d <= series.length)))
    : [];

  return (
    <div className="card">
      <div className="card-header">
        <div>
          <h2 className="card-title">{tr('Spending Pace', '消费进度')} · {fmtMonth(paceMonth)}</h2>
          <div className="card-subtitle">
            {paceLeft >= 0 ? (
              isZh ? (
                <>
                  {fmtMoney(totalBudget)} 预算还剩 <span className="text-emerald tabular" style={{ fontWeight: 700 }}>{fmtMoney(paceLeft)}</span>
                </>
              ) : (
                <>
                  <span className="text-emerald tabular" style={{ fontWeight: 700 }}>{fmtMoney(paceLeft)}</span> left of {fmtMoney(totalBudget)} budget
                </>
              )
            ) : (
              isZh ? (
                <>
                  超出 {fmtMoney(totalBudget)} 预算 <span className="text-rose tabular" style={{ fontWeight: 700 }}>{fmtMoney(Math.abs(paceLeft))}</span>
                </>
              ) : (
                <>
                  <span className="text-rose tabular" style={{ fontWeight: 700 }}>{fmtMoney(Math.abs(paceLeft))} over</span> {fmtMoney(totalBudget)} budget
                </>
              )
            )}
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span className={`badge ${isOverPace ? 'badge-rose' : 'badge-emerald'} tabular`}>
            {isOverPace
              ? (isZh ? `超前进度 +${fmtMoney(effectivePaceDelta)}` : `+${fmtMoney(effectivePaceDelta)} vs pace`)
              : (isZh ? `低于进度 ${fmtMoney(Math.abs(effectivePaceDelta))}` : `${fmtMoney(Math.abs(effectivePaceDelta))} under pace`)}
          </span>
          {canAskAgent && (
            <button type="button" className="btn btn-sm" onClick={onAskAgent} title={tr('Analyze spending pace in AGY', '在 AGY 中分析本月消费节奏')}>
              <Sparkles size={13} /> {tr('Ask AGY', '问 AGY')}
            </button>
          )}
        </div>
      </div>

      {/* Live readout strip */}
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, marginBottom: 8 }}>
        <div className="tabular" style={{ fontSize: 26, fontWeight: 750, letterSpacing: '-0.03em', display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: 8 }}>
          {isFutureHover && activePoint ? (
            <>
              <span>{fmtMoney(activePoint.ideal)}</span>
              <span className="badge badge-slate" style={{ fontSize: 10.5, letterSpacing: 0 }}>
                {isZh ? `理想进度 · 第${activePoint.day}天` : `Ideal · Day ${activePoint.day}`}
              </span>
              <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-muted)', letterSpacing: 0 }}>
                {tr('Projected', '预计')} {fmtMoney(projectedForDay ?? 0)} · {tr('MTD', '本月已花')} {fmtMoney(paceActual)}
                {activePoint.prevMonth > 0 ? ` · ${fmtMonth(prevMonth)} ${fmtMoney(activePoint.prevMonth)}` : ''}
              </span>
            </>
          ) : (
            <>
              <span>{fmtMoney(activePoint?.actual ?? paceActual)}</span>
              <span style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--text-muted)', letterSpacing: 0 }}>
                {isZh ? `第${activePoint?.day ?? 1}天` : `Day ${activePoint?.day ?? 1}`} · {tr('Ideal', '理想')} {fmtMoney(activePoint?.ideal ?? 0)}
                {activePoint && activePoint.prevMonth > 0 ? ` · ${fmtMonth(prevMonth)} ${fmtMoney(activePoint.prevMonth)}` : ''}
              </span>
            </>
          )}
        </div>
        <div style={{ display: 'flex', gap: 12, fontSize: 11.5, color: 'var(--text-muted)', flexWrap: 'wrap' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span style={{ width: 10, height: 3, borderRadius: 2, background: strokeColor, display: 'inline-block' }} />
            {tr('Actual', '实际消费')}
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span style={{ width: 10, height: 2, borderTop: '2px dashed var(--text-muted)', display: 'inline-block' }} />
            {tr('Budget Pace', '预算进度线')}
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span style={{ width: 10, height: 2, background: 'rgba(129, 140, 248, 0.55)', display: 'inline-block' }} />
            {fmtMonth(prevMonth)}
          </span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        style={{ width: '100%', height: 'auto', display: 'block', overflow: 'visible', cursor: 'crosshair' }}
        onMouseLeave={() => setHoverIdx(null)}
        onMouseMove={(e) => {
          if (series.length === 0) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const relX = ((e.clientX - rect.left) / rect.width) * W;
          const idx = series.length > 1 ? Math.round(((relX - padL) / innerW) * (series.length - 1)) : 0;
          setHoverIdx(Math.max(0, Math.min(series.length - 1, idx)));
        }}
      >
        <defs>
          <linearGradient id="paceGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={strokeColor} stopOpacity="0.28" />
            <stop offset="100%" stopColor={strokeColor} stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {/* Horizontal gridlines */}
        {[0, 0.5, 1].map((frac) => {
          const val = maxY * frac;
          const y = yOf(val);
          return (
            <g key={frac}>
              <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="var(--border-subtle)" strokeWidth="1" />
              {frac > 0 && (
                <text x={W - 4} y={y + 3} textAnchor="end" fontSize="10" fill="var(--text-muted)">
                  {fmtAxisMoney(val)}
                </text>
              )}
            </g>
          );
        })}

        {/* Previous month reference curve */}
        {prevPath && <path d={prevPath} fill="none" stroke="rgba(129,140,248,0.45)" strokeWidth="1.6" pointerEvents="none" />}

        {/* Ideal budget dotted diagonal */}
        {idealPath && <path d={idealPath} fill="none" stroke="var(--text-muted)" strokeWidth="1.6" strokeDasharray="4 4" pointerEvents="none" />}

        {/* Actual area + glowing curve */}
        {areaPath && <path d={areaPath} fill="url(#paceGrad)" pointerEvents="none" />}
        {actualPath && (
          <path d={actualPath} fill="none" stroke={strokeColor} strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" pointerEvents="none" />
        )}

        {/* Current day glowing marker */}
        {lastPt && (
          <g pointerEvents="none">
            <circle cx={lastPt.x} cy={lastPt.y} r="7" fill={strokeColor} fillOpacity="0.22" />
            <circle cx={lastPt.x} cy={lastPt.y} r="3.8" fill={strokeColor} />
          </g>
        )}

        {/* Hover crosshair */}
        {hoverIdx !== null && series[hoverIdx] && (
          <g pointerEvents="none">
            <line
              x1={xOf(hoverIdx)}
              y1={padT}
              x2={xOf(hoverIdx)}
              y2={padT + innerH}
              stroke="var(--border-strong)"
              strokeWidth="1.2"
              strokeDasharray="3 3"
            />
            {series[hoverIdx].actual !== null ? (
              <circle cx={xOf(hoverIdx)} cy={yOf(series[hoverIdx].actual!)} r="4.5" fill="var(--bg-card)" stroke={strokeColor} strokeWidth="2.2" />
            ) : (
              <circle cx={xOf(hoverIdx)} cy={yOf(series[hoverIdx].ideal)} r="4.5" fill="var(--bg-card)" stroke="var(--text-secondary)" strokeWidth="2" />
            )}
          </g>
        )}

        {/* X-axis day ticks */}
        {dayTicks.map((day) => {
          const i = Math.min(series.length - 1, Math.max(0, day - 1));
          const anchor = dayTicks.length === 1 ? 'middle' : day === 1 ? 'start' : day === series.length ? 'end' : 'middle';
          return (
            <text key={day} x={xOf(i)} y={H - 5} textAnchor={anchor} fontSize="10.5" fill="var(--text-muted)">
              {isZh ? `${day}日` : `Day ${day}`}
            </text>
          );
        })}
      </svg>
    </div>
  );
};
