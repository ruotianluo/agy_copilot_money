import React, { useEffect, useMemo, useState } from 'react';
import { X, Mail, ClipboardPaste, Link2, Split, Trash2, Sparkles, RefreshCw, CheckCircle2 } from 'lucide-react';
import { bridge } from '../api';
import type { OrderReceipt, Transaction } from '../types';
import { fmtMoney } from '../format';
import { useI18n } from '../i18n';
import { InlineConfirmButton } from './InlineConfirmButton';
import { useDialogA11y } from './useDialogA11y';

interface Props {
  open: boolean;
  receipts: OrderReceipt[];
  transactions: Transaction[];
  canAskAgent: boolean;
  onClose: () => void;
  onImportReceipts: (content: string) => Promise<void>;
  onFetchGmail: () => Promise<void>;
  onMatchAll: () => Promise<void>;
  onLinkReceipt: (receiptId: string, txId: string) => Promise<void>;
  onSplitFromReceipt: (receiptId: string, txId: string) => Promise<void>;
  onDeleteReceipt: (id: string) => Promise<void>;
  onAskAgent: (prompt: string) => void;
  onNotify?: (msg: string) => void;
}

const VENDOR_RE = /(amazon|apple|costco|target|venmo|walmart|paypal)/i;

export const ReceiptMatcherModal: React.FC<Props> = ({
  open,
  receipts,
  transactions,
  canAskAgent,
  onClose,
  onImportReceipts,
  onFetchGmail,
  onMatchAll,
  onLinkReceipt,
  onSplitFromReceipt,
  onDeleteReceipt,
  onAskAgent,
  onNotify,
}) => {
  const { tr, isZh, catName } = useI18n();
  const [rawInput, setRawInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [linkTarget, setLinkTarget] = useState<Record<string, string>>({});

  const { dialogRef, overlayProps } = useDialogA11y(open, onClose);

  useEffect(() => {
    if (!open) {
      setRawInput('');
      setNotice(null);
    }
  }, [open]);

  const regularExpenses = useMemo(
    () => transactions.filter(t => t.tx_type === 'regular' && t.amount > 0),
    [transactions]
  );

  const ambiguousTxs = useMemo(
    () => regularExpenses.filter(t => VENDOR_RE.test(`${t.merchant} ${t.raw_merchant}`)),
    [regularExpenses]
  );

  const otherExpenses = useMemo(() => {
    const ambIds = new Set(ambiguousTxs.map(t => t.id));
    return regularExpenses.filter(t => !ambIds.has(t.id));
  }, [regularExpenses, ambiguousTxs]);

  if (!open) return null;

  const runBusy = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch {
      // toast shown by caller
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
        style={{ maxWidth: 680 }}
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={tr('Order Receipt Matcher', '订单小票匹配器')}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 17 }}>{tr('Amazon / Venmo / Gmail Order Receipt Matcher', 'Amazon / Venmo / Gmail 订单小票匹配')}</h3>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 3 }}>
              {tr('Match vague charges (Amazon, Target, Costco, Apple, Venmo, or any expense) to item line details, auto-write transaction notes, and 1-click split by item.', '将模糊商户账单（Amazon、Target、Costco、Apple、Venmo 等）匹配到商品明细，自动写入交易备注，并支持按商品一键拆分。')}
            </div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={tr('Close', '关闭')}><X size={16} /></button>
        </div>

        {/* Action Strip */}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => runBusy(onFetchGmail)}>
            <Mail size={13} /> {tr('Scan Gmail Receipts (30d)', '扫描 Gmail 小票（30天）')}
          </button>
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => runBusy(onMatchAll)}>
            <RefreshCw size={13} /> {tr('Run Fuzzy Auto-Match', '运行自动模糊匹配')}
          </button>
          {canAskAgent && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                onAskAgent('Search my Gmail for Amazon, Apple, Target, Costco, and Venmo order receipt emails from the past 30 days, import the parsed order JSON via import_order_receipts to auto-match transaction notes, and refresh the dashboard.');
                onClose();
              }}
            >
              <Sparkles size={13} /> {tr('Ask AGY to Scan Gmail', '让 AGY 扫描 Gmail')}
            </button>
          )}
        </div>

        {/* Paste receipt text or JSON */}
        <div className="field">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <label htmlFor="rcpt-input">{tr('Paste Order Email Text or JSON (separate multiple with ---)', '粘贴订单邮件原文或 JSON（多笔订单用 --- 分隔）')}</label>
            <button
              type="button"
              className="btn btn-sm"
              onClick={async () => {
                const txt = await bridge.pasteText();
                if (txt && txt.trim()) {
                  setRawInput(txt);
                  setNotice(null);
                } else {
                  const msg = tr('Clipboard is empty — copy an order email or JSON first.', '剪贴板为空 — 请先复制订单邮件或 JSON。');
                  setNotice(msg);
                  onNotify?.(tr('Clipboard is empty', '剪贴板为空'));
                }
              }}
            >
              <ClipboardPaste size={12} /> {tr('Paste', '粘贴')}
            </button>
          </div>
          <textarea
            id="rcpt-input"
            className="textarea"
            rows={5}
            placeholder={tr(
              `Example:\nAmazon Order #112-4829103-9921011 (2026-11-18)\nPampers Diapers Size 4 - $32.99\nUSB-C Charger Cable - $14.99\nOrder Total: $51.94`,
              `示例：\nAmazon Order #112-4829103-9921011 (2026-11-18)\nPampers 纸尿裤 4码 - $32.99\nUSB-C 充电线 - $14.99\nOrder Total: $51.94`
            )}
            value={rawInput}
            onChange={e => { setRawInput(e.target.value); setNotice(null); }}
            style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12 }}
          />
          {notice && (
            <div role="alert" className="form-alert">
              {notice}
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
              {isZh
                ? `本期共 ${ambiguousTxs.length} 笔常见大平台账单 · 合计 ${regularExpenses.length} 笔消费`
                : `${ambiguousTxs.length} major-vendor charges · ${regularExpenses.length} total expenses in current period`}
            </span>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={busy || !rawInput.trim()}
              onClick={() => runBusy(async () => {
                await onImportReceipts(rawInput);
                setRawInput('');
                setNotice(null);
              })}
            >
              {tr('Parse & Auto-Match', '解析并自动匹配')}
            </button>
          </div>
        </div>

        {/* Existing receipts list */}
        <div>
          <div style={{ fontSize: 12.5, fontWeight: 650, marginBottom: 8 }}>
            {tr('Tracked Receipts', '已记录小票')} ({receipts.length})
          </div>
          {receipts.length === 0 ? (
            <div style={{ padding: 20, textAlign: 'center', fontSize: 12.5, color: 'var(--text-muted)', background: 'var(--bg-elevated)', borderRadius: 10 }}>
              {tr('No receipts imported yet. Click "Scan Gmail Receipts" or paste an Amazon / Venmo / Target order email above.', '暂未导入任何小票。点击「扫描 Gmail 小票」或在上方粘贴 Amazon / Venmo / Target 订单邮件。')}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {receipts.map(r => (
                <div
                  key={r.id}
                  style={{
                    padding: 12,
                    borderRadius: 11,
                    background: 'var(--bg-elevated)',
                    border: '1px solid var(--border-subtle)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                    minWidth: 0,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', minWidth: 0 }}>
                      <strong>{r.vendor}</strong>
                      {r.order_id && <span className="badge badge-slate">#{r.order_id}</span>}
                      <span className="tabular" style={{ fontSize: 12, color: 'var(--text-muted)' }}>{r.order_date}</span>
                      <span className={`badge ${r.status === 'matched' ? 'badge-emerald' : 'badge-amber'}`}>
                        {r.status === 'matched' ? <><CheckCircle2 size={11} /> {tr('Matched', '已匹配')}</> : tr('Unmatched', '未匹配')}
                      </span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <strong className="tabular">{fmtMoney(r.total_amount)}</strong>
                      {r.is_split ? (
                        <span className="badge badge-emerald">{tr('Split ✓', '已拆分 ✓')}</span>
                      ) : r.matched_tx_id && r.items.length >= 2 ? (
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={busy}
                          onClick={() => runBusy(() => onSplitFromReceipt(r.id, r.matched_tx_id!))}
                          title={tr('Split matched transaction into individual item categories', '按小票商品明细将已匹配交易拆分为不同分类')}
                        >
                          <Split size={12} /> {tr('Auto-Split', '一键拆分')} ({r.items.length})
                        </button>
                      ) : null}
                      <InlineConfirmButton
                        ariaLabel={isZh ? `删除 ${r.vendor} 小票` : `Delete ${r.vendor} receipt`}
                        confirmLabel={tr('Confirm?', '确认？')}
                        icon={<Trash2 size={12} />}
                        disabled={busy}
                        onConfirm={() => runBusy(() => onDeleteReceipt(r.id))}
                      />
                    </div>
                  </div>

                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', wordBreak: 'break-word' }}>{r.summary}</div>

                  {r.items.length > 0 && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                      {r.items.map((it, idx) => (
                        <span key={idx} className="badge badge-slate badge-wrap" style={{ fontWeight: 500 }}>
                          {it.quantity > 1 ? `${it.quantity}× ` : ''}{it.name} ({fmtMoney(it.price)}) → {catName(it.suggested_category)}
                        </span>
                      ))}
                    </div>
                  )}

                  {!r.matched_tx_id && regularExpenses.length > 0 && (
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 2, flexWrap: 'wrap' }}>
                      <select
                        className="select"
                        aria-label={isZh ? `手动关联 ${r.vendor} 小票交易` : `Manually match transaction for ${r.vendor} receipt`}
                        style={{ flex: '1 1 200px', fontSize: 12, padding: '5px 8px' }}
                        value={linkTarget[r.id] || ''}
                        onChange={e => setLinkTarget(prev => ({ ...prev, [r.id]: e.target.value }))}
                      >
                        <option value="">{tr('Manually match to expense…', '手动关联到一笔消费…')}</option>
                        {ambiguousTxs.length > 0 && (
                          <optgroup label={tr('Suggested Vendor Charges', '推荐匹配账单')}>
                            {ambiguousTxs.slice(0, 40).map(tx => (
                              <option key={tx.id} value={tx.id}>
                                {tx.date} · {tx.merchant} · {fmtMoney(tx.amount)} ({tx.account_name})
                              </option>
                            ))}
                          </optgroup>
                        )}
                        {otherExpenses.length > 0 && (
                          <optgroup label={tr('All Regular Expenses', '全部消费支出')}>
                            {otherExpenses.slice(0, 80).map(tx => (
                              <option key={tx.id} value={tx.id}>
                                {tx.date} · {tx.merchant} · {fmtMoney(tx.amount)} ({tx.account_name})
                              </option>
                            ))}
                          </optgroup>
                        )}
                      </select>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={!linkTarget[r.id] || busy}
                        onClick={() => runBusy(() => onLinkReceipt(r.id, linkTarget[r.id]))}
                      >
                        <Link2 size={12} /> {tr('Link', '关联')}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
