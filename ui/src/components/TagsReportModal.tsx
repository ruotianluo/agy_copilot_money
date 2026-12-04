import React from 'react';
import { X, Tag, Download, ArrowRight, Keyboard } from 'lucide-react';
import type { TagReport } from '../types';
import { fmtMoney } from '../format';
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
        aria-label="Tags Special Report"
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 17, display: 'flex', alignItems: 'center', gap: 7 }}>
              <Tag size={16} /> Tags Special Report ({tags.length})
            </h3>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
              All-time trips, projects, and reimbursable buckets with net out-of-pocket spend after AA reimbursements.
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
            <button type="button" className="btn btn-sm" onClick={() => onExportTagCsv()}>
              <Download size={12} /> Export CSV
            </button>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><X size={16} /></button>
          </div>
        </div>

        {tags.length === 0 ? (
          <div style={{ padding: 28, textAlign: 'center', color: 'var(--text-muted)', background: 'var(--bg-elevated)', borderRadius: 12 }}>
            No tags yet. Open any transaction or create an auto-tag rule (e.g. <code>ski-trip</code>, <code>reimbursable</code>) to build tag reports!
          </div>
        ) : (
          <HorizontalDragStrip scrollClassName="table-wrap" ariaLabel="Tags report table" ignoreInteractive>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Tag</th>
                  <th className="num">Txs</th>
                  <th className="num">Gross Spend</th>
                  <th className="num">Reimbursed</th>
                  <th className="num">Net Spend</th>
                  <th>Date Span</th>
                  <th className="num">Actions</th>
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
                          aria-label={`Export #${t.tag} CSV`}
                          title={`Export #${t.tag} CSV`}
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
                          View <ArrowRight size={12} />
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
  const { dialogRef, overlayProps } = useDialogA11y(open, onClose);

  if (!open) return null;

  const keys = [
    ['J / ↓', 'Move cursor down to next transaction'],
    ['K / ↑', 'Move cursor up to previous transaction'],
    ['R', 'Toggle Reviewed on focused transaction (rapid triage!)'],
    ['C', 'Open quick-category picker on focused transaction'],
    ['E / Enter', 'Open Transaction Detail drawer'],
    ['X', 'Toggle checkbox selection on focused transaction'],
    ['N', 'Add a new manual transaction'],
    ['/', 'Focus transaction search box'],
    ['?', 'Open or close this keyboard shortcuts reference'],
    ['Esc', 'Close active drawer, modal, or quick-category picker'],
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
        aria-label="Keyboard Shortcuts"
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 style={{ margin: 0, fontSize: 16, display: 'flex', alignItems: 'center', gap: 7 }}>
            <Keyboard size={16} /> Rapid Review Keyboard Shortcuts
          </h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><X size={16} /></button>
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
