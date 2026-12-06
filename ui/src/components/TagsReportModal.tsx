import React from 'react';
import { X, Tag, Download, ArrowRight, Keyboard } from 'lucide-react';
import type { TagReport } from '../types';
import { fmtMoney } from '../format';
import { useI18n } from '../i18n';
import { useDialogA11y } from './useDialogA11y';
import { HorizontalDragStrip } from './HorizontalDragStrip';

interface TagsProps {
  open: boolean;
  tags: TagReport[];
  onClose: () => void;
  onFilterTag: (tag: string) => void;
  onExportTagCsv: (tag?: string) => void;
}

export const TagsReportModal: React.FC<TagsProps> = ({
  open,
  tags,
  onClose,
  onFilterTag,
  onExportTagCsv,
}) => {
  const { tr, isZh } = useI18n();
  const { dialogRef, overlayProps } = useDialogA11y(open, onClose);

  if (!open) return null;

  return (
    <div className="overlay center" {...overlayProps}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="modal"
        style={{ maxWidth: 680 }}
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={tr('Tags Special Report', '标签专项报表')}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 17, display: 'flex', alignItems: 'center', gap: 7 }}>
              <Tag size={16} /> {tr('Tags Special Report', '标签专项报表')} ({tags.length})
            </h3>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
              {tr('All-time trips, projects, and reimbursable buckets with net out-of-pocket spend after AA reimbursements.', '汇总所有旅行、项目及可报销标签，展示扣除 AA 报销后的实际净自付金额。')}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
            <button type="button" className="btn btn-sm" onClick={() => onExportTagCsv()}>
              <Download size={12} /> {tr('Export CSV', '导出 CSV')}
            </button>
            <button type="button" className="icon-btn" onClick={onClose} aria-label={tr('Close', '关闭')}><X size={16} /></button>
          </div>
        </div>

        {tags.length === 0 ? (
          <div style={{ padding: 28, textAlign: 'center', color: 'var(--text-muted)', background: 'var(--bg-elevated)', borderRadius: 12 }}>
            {isZh ? (
              <>暂无标签。打开任意交易或创建自动打标规则（例如 <code>ski-trip</code>、<code>reimbursable</code>）即可生成专项报表！</>
            ) : (
              <>No tags yet. Open any transaction or create an auto-tag rule (e.g. <code>ski-trip</code>, <code>reimbursable</code>) to build tag reports!</>
            )}
          </div>
        ) : (
          <HorizontalDragStrip scrollClassName="table-wrap" ariaLabel={tr('Tags report table', '标签报表')} ignoreInteractive>
            <table className="data-table">
              <thead>
                <tr>
                  <th>{tr('Tag', '标签')}</th>
                  <th className="num">{tr('Txs', '笔数')}</th>
                  <th className="num">{tr('Gross Spend', '总支出')}</th>
                  <th className="num">{tr('Reimbursed', '已报销')}</th>
                  <th className="num">{tr('Net Spend', '净自付')}</th>
                  <th>{tr('Date Span', '时间跨度')}</th>
                  <th className="num">{tr('Actions', '操作')}</th>
                </tr>
              </thead>
              <tbody>
                {tags.map(t => (
                  <tr key={t.tag}>
                    <td>
                      <span className="badge badge-sky">#{t.tag}</span>
                    </td>
                    <td className="num tabular">{t.tx_count}</td>
                    <td className="num tabular">{fmtMoney(t.gross_spent)}</td>
                    <td className="num tabular text-emerald">
                      {t.reimbursed > 0 ? `-${fmtMoney(t.reimbursed)}` : '—'}
                    </td>
                    <td className="num tabular"><strong>{fmtMoney(t.net_spent)}</strong></td>
                    <td className="tabular text-muted" style={{ fontSize: 11.5 }}>{t.first_date} → {t.last_date}</td>
                    <td className="num">
                      <div style={{ display: 'inline-flex', gap: 4 }}>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => onExportTagCsv(t.tag)}
                          aria-label={isZh ? `导出 #${t.tag} CSV` : `Export #${t.tag} CSV`}
                          title={isZh ? `导出 #${t.tag} CSV` : `Export #${t.tag} CSV`}
                        >
                          <Download size={12} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            onFilterTag(t.tag);
                            onClose();
                          }}
                        >
                          {tr('View', '查看')} <ArrowRight size={12} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </HorizontalDragStrip>
        )}
      </div>
    </div>
  );
};

interface ShortcutsProps {
  open: boolean;
  onClose: () => void;
}

export const ShortcutsHelpModal: React.FC<ShortcutsProps> = ({ open, onClose }) => {
  const { tr } = useI18n();
  const { dialogRef, overlayProps } = useDialogA11y(open, onClose);

  if (!open) return null;

  const keys = [
    ['J / ↓', tr('Move cursor down to next transaction', '下移选中下一条交易')],
    ['K / ↑', tr('Move cursor up to previous transaction', '上移选中上一条交易')],
    ['R', tr('Toggle Reviewed on focused transaction (rapid triage!)', '切换当前交易的已审阅状态（极速对账）')],
    ['C', tr('Open quick-category picker on focused transaction', '为当前交易打开快捷分类选择器')],
    ['E / Enter', tr('Open Transaction Detail drawer', '打开交易详情抽屉')],
    ['X', tr('Toggle checkbox selection on focused transaction', '勾选 / 取消勾选当前交易')],
    ['N', tr('Add a new manual transaction', '新建一笔手动交易')],
    ['/', tr('Focus transaction search box', '聚焦交易搜索框')],
    ['?', tr('Open or close this keyboard shortcuts reference', '打开 / 关闭快捷键说明')],
    ['Esc', tr('Close active drawer, modal, or quick-category picker', '关闭当前抽屉、弹窗或分类选择器')],
  ];

  return (
    <div className="overlay center" {...overlayProps}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="modal"
        style={{ maxWidth: 460 }}
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={tr('Keyboard Shortcuts', '键盘快捷键')}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 style={{ margin: 0, fontSize: 16, display: 'flex', alignItems: 'center', gap: 7 }}>
            <Keyboard size={16} /> {tr('Rapid Review Keyboard Shortcuts', '极速审阅键盘快捷键')}
          </h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={tr('Close', '关闭')}><X size={16} /></button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {keys.map(([k, desc]) => (
            <div key={k} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '6px 8px', borderRadius: 8, background: 'var(--bg-elevated)' }}>
              <span style={{ fontSize: 12.5 }}>{desc}</span>
              <kbd className="kbd">{k}</kbd>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
