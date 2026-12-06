import React, { useState } from 'react';
import { X, ArrowRight, RotateCcw } from 'lucide-react';
import type { CategoryBudget } from '../types';
import { fmtAxisMoney, fmtMoney } from '../format';
import { useI18n } from '../i18n';
import { useDialogA11y } from './useDialogA11y';

interface Props {
  category: CategoryBudget | null;
  paceMonth: string;
  selectedMonth?: string;
  customStart?: string | null;
  customEnd?: string | null;
  onClose: () => void;
  onViewTransactions: (catId: string) => void;
  onSelectMonth?: (month: string) => void;
  onResetRollover?: (catId: string, startMonth: string) => Promise<void>;
}

export const CategoryTrendModal: React.FC<Props> = ({
  category,
  paceMonth,
  selectedMonth,
  customStart,
  customEnd,
  onClose,
  onViewTransactions,
  onSelectMonth,
  onResetRollover,
}) => {
  const { tr, isZh, catName, groupName, fmtMonth, fmtMonthCompact } = useI18n();
  const [monthsCount, setMonthsCount] = useState<6 | 12>(12);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const { dialogRef, overlayProps } = useDialogA11y(Boolean(category), onClose);

  if (!category) return null;

  const series = (category.history_12m || []).slice(-monthsCount);
  const avg = monthsCount === 6 ? category.avg_6m : category.avg_12m;
  const maxVal = Math.max(category.monthly_budget || 100, avg, ...series.map(s => s.spent), 100) * 1.15;

  const W = 540;
  const H = 204;
  const padL = 56;
  const padR = 16;
  const padT = 18;
  const padB = 30;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;
  const slotW = series.length > 0 ? innerW / series.length : innerW;
  const barW = Math.min(28, Math.max(12, slotW * 0.56));
  const yOf = (v: number) => padT + innerH - (Math.max(0, v) / maxVal) * innerH;
  const minLabelGap = Math.max(1, Math.ceil(60 / Math.max(1, slotW)));
  const labelStep = Math.max(minLabelGap, series.length > 8 ? 2 : 1);

  const hovered = hoverIdx !== null && series[hoverIdx] ? series[hoverIdx] : null;

  return (
    <div className="overlay center" {...overlayProps}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="modal"
        style={{ maxWidth: 640 }}
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={isZh ? `${catName(category)} 历史趋势` : `${category.name} Historical Trend`}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 22 }}>{category.emoji}</span>
              <h3 style={{ margin: 0, fontSize: 18 }}>{catName(category)}</h3>
              <span className="badge badge-slate">{groupName(category.parent_group)}</span>
              {category.exclude_from_budget && <span className="badge badge-amber">{tr('Excluded', '不计入预算')}</span>}
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
              {tr('6M Avg', '近6月均值')}: <strong className="tabular">{fmtMoney(category.avg_6m)}{tr('/mo', '/月')}</strong> · {tr('12M Avg', '近12月均值')}:{' '}
              <strong className="tabular">{fmtMoney(category.avg_12m)}{tr('/mo', '/月')}</strong> · {tr('Base Budget', '基础预算')}:{' '}
              <strong className="tabular">{fmtMoney(category.monthly_budget)}{tr('/mo', '/月')}</strong>
            </div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={tr('Close category trend', '关闭分类趋势')}>
            <X size={16} />
          </button>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
            {hovered ? (
              <>
                <strong>{fmtMonth(hovered.month)}</strong>: <strong className="tabular">{fmtMoney(hovered.spent)}</strong>
                {onSelectMonth && <span className="text-muted"> · {tr('Click bar to view', '点击柱条查看当月')}</span>}
              </>
            ) : (
              <>
                {tr('Selected', '当前所选')} ({fmtMonth(selectedMonth || paceMonth, customStart, customEnd)}): <strong className="tabular">{fmtMoney(category.spent)}</strong>
                {onSelectMonth && <span className="text-muted"> · {tr('Click any month bar to drill in', '点击任意月份柱条可下钻查看')}</span>}
              </>
            )}
          </div>
          <div className="month-pills" role="group" aria-label={tr('Trend window', '趋势窗口')}>
            <button
              type="button"
              aria-pressed={monthsCount === 6}
              className={`pill-btn ${monthsCount === 6 ? 'active' : ''}`}
              onClick={() => { setMonthsCount(6); setHoverIdx(null); }}
            >
              {tr('6 Months', '近6个月')}
            </button>
            <button
              type="button"
              aria-pressed={monthsCount === 12}
              className={`pill-btn ${monthsCount === 12 ? 'active' : ''}`}
              onClick={() => { setMonthsCount(12); setHoverIdx(null); }}
            >
              {tr('12 Months', '近12个月')}
            </button>
          </div>
        </div>

        <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block' }} onMouseLeave={() => setHoverIdx(null)}>
          {[0, 0.5, 1].map(f => {
            const v = maxVal * f;
            const y = yOf(v);
            return (
              <g key={f}>
                <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="var(--border-subtle)" strokeWidth="1" />
                <text x={padL - 8} y={y + 3} textAnchor="end" fontSize="9.5" fill="var(--text-muted)">
                  {fmtAxisMoney(v)}
                </text>
              </g>
            );
          })}

          {series.map((pt, i) => {
            const cx = padL + i * slotW + slotW / 2;
            const h = Math.max(0, padT + innerH - yOf(pt.spent));
            const isOver = category.monthly_budget > 0 && pt.spent > category.monthly_budget;
            const isSelected = pt.month === paceMonth;
            const isHov = hoverIdx === i;
            const isStaticTick =
              series.length === 1 ||
              i === 0 ||
              i === series.length - 1 ||
              (i % labelStep === 0 && i >= minLabelGap && series.length - 1 - i >= minLabelGap);
            const suppressedByHover = hoverIdx !== null && !isHov && Math.abs(i - hoverIdx) < minLabelGap;
            const showTick = isHov || (isStaticTick && !suppressedByHover);
            const handleBarSelect = () => {
              if (!onSelectMonth) return;
              onSelectMonth(pt.month);
              onClose();
            };
            return (
              <g
                key={pt.month}
                onMouseEnter={() => setHoverIdx(i)}
                onClick={onSelectMonth ? handleBarSelect : undefined}
                role={onSelectMonth ? 'button' : undefined}
                tabIndex={onSelectMonth ? 0 : undefined}
                aria-label={onSelectMonth ? (isZh ? `查看 ${fmtMonth(pt.month)} ${catName(category)} 交易 (${fmtMoney(pt.spent)})` : `View ${category.name} transactions for ${fmtMonth(pt.month)} (${fmtMoney(pt.spent)})`) : undefined}
                onKeyDown={onSelectMonth ? (e => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleBarSelect();
                  }
                }) : undefined}
                style={{ cursor: onSelectMonth ? 'pointer' : 'crosshair' }}
              >
                <title>{`${fmtMonth(pt.month)}: ${fmtMoney(pt.spent)}${onSelectMonth ? tr(' (click to inspect)', '（点击查看）') : ''}`}</title>
                <rect
                  x={padL + i * slotW}
                  y={padT}
                  width={slotW}
                  height={innerH}
                  rx="6"
                  fill={isHov ? 'rgba(56,189,248,0.09)' : 'transparent'}
                />
                <rect
                  x={cx - barW / 2}
                  y={yOf(pt.spent)}
                  width={barW}
                  height={h}
                  rx="4"
                  fill={isOver ? '#f43f5e' : category.color || '#38bdf8'}
                  opacity={isSelected || isHov ? 1 : 0.72}
                  pointerEvents="none"
                />
                {showTick && (
                  <text
                    x={cx}
                    y={H - 8}
                    textAnchor="middle"
                    fontSize="9.5"
                    fill={isSelected || isHov ? 'var(--text-primary)' : 'var(--text-muted)'}
                    fontWeight={isSelected || isHov ? 700 : 500}
                    pointerEvents="none"
                  >
                    {fmtMonthCompact(pt.month)}
                  </text>
                )}
              </g>
            );
          })}

          {/* Monthly Avg Dashed Reference Line */}
          {avg > 0 && (
            <g pointerEvents="none">
              <line x1={padL} y1={yOf(avg)} x2={W - padR} y2={yOf(avg)} stroke="#f59e0b" strokeWidth="1.6" strokeDasharray="4 4" />
              <text x={W - padR - 2} y={yOf(avg) - 4} textAnchor="end" fontSize="9.5" fill="#f59e0b" fontWeight="600">
                {tr('Avg', '均值')} {fmtAxisMoney(avg)}
              </text>
            </g>
          )}

          {/* Monthly Budget Solid Line */}
          {category.monthly_budget > 0 && !category.exclude_from_budget && (
            <g pointerEvents="none">
              <line x1={padL} y1={yOf(category.monthly_budget)} x2={W - padR} y2={yOf(category.monthly_budget)} stroke="#10b981" strokeWidth="1.4" strokeDasharray="2 3" />
              <text x={padL + 4} y={yOf(category.monthly_budget) - 4} textAnchor="start" fontSize="9.5" fill="#10b981" fontWeight="600">
                {tr('Budget', '预算')} {fmtAxisMoney(category.monthly_budget)}
              </text>
            </g>
          )}
        </svg>

        {/* Rollover Audit Trail */}
        {category.rollover_enabled && !category.exclude_from_budget && (
          <div style={{ background: 'var(--bg-elevated)', border: '1px solid var(--border-subtle)', borderRadius: 12, padding: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, gap: 8, flexWrap: 'wrap' }}>
              <div style={{ fontSize: 12.5, fontWeight: 650 }}>
                {tr('Auto-Rollover Carry-In:', '预算自动结转余额：')}{' '}
                <span className={`tabular ${category.computed_rollover >= 0 ? 'text-emerald' : 'text-rose'}`}>
                  {category.computed_rollover >= 0 ? '+' : ''}{fmtMoney(category.computed_rollover)}
                </span>
              </div>
              {onResetRollover && (
                <button
                  type="button"
                  className="btn btn-sm"
                  title={tr('Reset cumulative rollover to $0 starting from this month', '从本月开始将累计结转清零')}
                  onClick={async () => {
                    try {
                      await onResetRollover(category.id, paceMonth);
                      onClose();
                    } catch {
                      // toast shown by caller
                    }
                  }}
                >
                  <RotateCcw size={12} /> {isZh ? `从 ${fmtMonthCompact(paceMonth)} 起重置` : `Reset from ${fmtMonthCompact(paceMonth)}`}
                </button>
              )}
            </div>
            {(category.rollover_trail || []).length > 0 ? (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: 6 }}>
                {(category.rollover_trail || []).map(item => (
                  <div key={item.month} style={{ padding: '6px 8px', borderRadius: 8, background: 'var(--bg-card)', fontSize: 11.5 }}>
                    <div style={{ color: 'var(--text-muted)' }}>{fmtMonthCompact(item.month)}</div>
                    <div className={`tabular ${item.delta >= 0 ? 'text-emerald' : 'text-rose'}`} style={{ fontWeight: 650 }}>
                      {item.delta >= 0 ? '+' : ''}{fmtMoney(item.delta)}
                    </div>
                    <div className="tabular" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>{tr('Bal', '结余')} {fmtMoney(item.carry)}</div>
                  </div>
                ))}
              </div>
            ) : (
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                {isZh ? `从 ${fmtMonth(category.rollover_start_month || paceMonth)} 起开始计算预算结转。` : `Starting rollover tracking from ${fmtMonth(category.rollover_start_month || paceMonth)}.`}
              </div>
            )}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn" onClick={onClose}>{tr('Close', '关闭')}</button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              onViewTransactions(category.id);
              onClose();
            }}
          >
            {tr('View Transactions', '查看交易明细')} <ArrowRight size={14} />
          </button>
        </div>
      </div>
    </div>
  );
};
