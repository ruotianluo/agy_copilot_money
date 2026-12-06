import React, { useEffect, useRef, useState } from 'react';
import { Upload, X, ClipboardPaste, FileText } from 'lucide-react';
import { bridge } from '../api';
import { useI18n } from '../i18n';
import { useDialogA11y } from './useDialogA11y';

interface Props {
  open: boolean;
  onClose: () => void;
  onImport: (content: string, format: 'auto' | 'json' | 'csv', opts?: { invertSigns?: boolean }) => Promise<void>;
}

export const ImportModal: React.FC<Props> = ({ open, onClose, onImport }) => {
  const { tr, isZh } = useI18n();
  const [content, setContent] = useState('');
  const [format, setFormat] = useState<'auto' | 'json' | 'csv'>('auto');
  const [invertSigns, setInvertSigns] = useState(false);
  const [fileName, setFileName] = useState('');
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const { dialogRef, overlayProps } = useDialogA11y(open, onClose);

  useEffect(() => {
    if (!open) {
      setContent('');
      setFormat('auto');
      setInvertSigns(false);
      setFileName('');
      setDragging(false);
      setErr('');
    }
  }, [open]);

  if (!open) return null;

  const loadFile = async (file: File | null | undefined) => {
    if (!file) return;
    setErr('');
    try {
      const text = await file.text();
      if (!text.trim()) {
        setErr(isZh ? `所选文件「${file.name}」为空。` : `Selected file "${file.name}" is empty.`);
        return;
      }
      setContent(text);
      setFileName(file.name);
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.csv')) setFormat('csv');
      else if (lower.endsWith('.json')) setFormat('json');
    } catch (e: any) {
      setErr(isZh ? `读取文件失败：${e?.message || e}` : `Failed to read file: ${e?.message || e}`);
    }
  };

  const submit = async () => {
    if (busy) return;
    if (!content.trim()) {
      setErr(tr('Paste JSON/CSV payload or upload a file before importing.', '导入前请粘贴 JSON/CSV 内容或上传文件。'));
      return;
    }
    setBusy(true);
    setErr('');
    try {
      await onImport(content, format, { invertSigns });
      setContent('');
      setFileName('');
      onClose();
    } catch (e: any) {
      setErr(String(e?.message || e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="overlay center" {...overlayProps}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="modal"
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={tr('Import Transactions', '导入账单数据')}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 16 }}>{tr('Import Finance Data', '导入财务数据')}</h3>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
              {tr('Drop or upload a `.csv`/`.json` file, or paste ChatGPT.app Finances JSON, Robinhood snapshot JSON, or a bank CSV.', '拖放或上传 .csv / .json 文件，或直接粘贴 ChatGPT.app Finances JSON、Robinhood 快照 JSON 或银行对账单 CSV。')}
            </div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={tr('Close import dialog', '关闭导入弹窗')}>
            <X size={16} />
          </button>
        </div>

        {/* File Dropzone */}
        <div
          onDragOver={e => { e.preventDefault(); setDragging(true); }}
          onDragLeave={e => { e.preventDefault(); setDragging(false); }}
          onDrop={e => {
            e.preventDefault();
            setDragging(false);
            loadFile(e.dataTransfer.files?.[0]);
          }}
          style={{
            padding: '12px 14px',
            borderRadius: 11,
            border: `1.5px dashed ${dragging ? 'var(--accent-sky)' : 'var(--border-strong)'}`,
            background: dragging ? 'rgba(56, 189, 248, 0.08)' : 'var(--bg-elevated)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            flexWrap: 'wrap',
            transition: 'border-color 140ms ease, background 140ms ease',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, fontSize: 12.5 }}>
            <FileText size={15} className="text-sky" style={{ flexShrink: 0 }} />
            <span style={{ color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {fileName ? (isZh ? `已加载：${fileName}` : `Loaded: ${fileName}`) : tr('Drag & drop a .csv or .json file here', '拖拽 .csv 或 .json 文件到此处')}
            </span>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.json,text/csv,application/json"
            style={{ display: 'none' }}
            aria-label={tr('Choose CSV or JSON file', '选择 CSV 或 JSON 文件')}
            onChange={e => {
              loadFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <button type="button" className="btn btn-sm" onClick={() => fileInputRef.current?.click()}>
            <Upload size={12} /> {tr('Choose File', '选择文件')}
          </button>
        </div>

        <div className="field">
          <label htmlFor="import-fmt">{tr('Format', '数据格式')}</label>
          <select id="import-fmt" className="select" value={format} onChange={e => setFormat(e.target.value as any)}>
            <option value="auto">{tr('Auto-detect (JSON / CSV)', '自动识别 (JSON / CSV)')}</option>
            <option value="json">{tr('ChatGPT / Robinhood JSON', 'ChatGPT / Robinhood JSON')}</option>
            <option value="csv">{tr('Bank Statement CSV', '银行账单 CSV')}</option>
          </select>
        </div>

        {(format === 'csv' || format === 'auto') && (
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12.5, cursor: 'pointer' }}>
            <input type="checkbox" checked={invertSigns} onChange={e => setInvertSigns(e.target.checked)} />
            {tr('Invert CSV amount signs (use if your bank exports expenses as negative numbers)', '反转 CSV 金额正负号（如果银行将消费导出为负数请勾选）')}
          </label>
        )}

        <div className="field">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <label htmlFor="import-body">{tr('Payload', '数据内容')}</label>
            <button
              type="button"
              className="btn btn-sm"
              onClick={async () => {
                const txt = await bridge.pasteText();
                if (txt) { setContent(txt); setErr(''); }
                else setErr(tr('Clipboard is empty.', '剪贴板为空。'));
              }}
            >
              <ClipboardPaste size={12} /> {tr('Paste from Clipboard', '从剪贴板粘贴')}
            </button>
          </div>
          <textarea
            id="import-body"
            className="textarea"
            rows={9}
            placeholder='{"as_of":"2026-12-01","accounts":[...],"transactions":[...]}'
            value={content}
            onChange={e => { setContent(e.target.value); setErr(''); }}
            style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12 }}
          />
        </div>

        {err && <div role="alert" className="form-alert">{err}</div>}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn" onClick={onClose}>{tr('Cancel', '取消')}</button>
          <button type="button" className="btn btn-primary" onClick={submit} disabled={busy}>
            <Upload size={14} /> {busy ? tr('Importing...', '导入中...') : tr('Verify & Import', '校验并导入')}
          </button>
        </div>
      </div>
    </div>
  );
};
