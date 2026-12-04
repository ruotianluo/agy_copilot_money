import React, { useEffect, useMemo, useState } from 'react';
import { X, Mail, ClipboardPaste, Link2, Split, Trash2, Sparkles, RefreshCw, CheckCircle2 } from 'lucide-react';
import { bridge } from '../api';
import type { OrderReceipt, Transaction } from '../types';
import { fmtMoney } from '../format';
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
        aria-label="Order Receipt Matcher"
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 17 }}>Amazon / Venmo / Gmail Order Receipt Matcher</h3>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 3 }}>
              Match vague charges (Amazon, Target, Costco, Apple, Venmo, or any expense) to item line details, auto-write transaction notes, and 1-click split by item.
            </div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>

        {/* Action Strip */}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => runBusy(onFetchGmail)}>
            <Mail size={13} /> Scan Gmail Receipts (30d)
          </button>
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => runBusy(onMatchAll)}>
            <RefreshCw size={13} /> Run Fuzzy Auto-Match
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
              <Sparkles size={13} /> Ask AGY to Scan Gmail
            </button>
          )}
        </div>

        {/* Paste receipt text or JSON */}
        <div className="field">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <label htmlFor="rcpt-input">Paste Order Email Text or JSON (separate multiple with ---)</label>
            <button
              type="button"
              className="btn btn-sm"
              onClick={async () => {
                const txt = await bridge.pasteText();
                if (txt && txt.trim()) {
                  setRawInput(txt);
                  setNotice(null);
                } else {
                  const msg = 'Clipboard is empty — copy an order email or JSON first.';
                  setNotice(msg);
                  onNotify?.('Clipboard is empty');
                }
              }}
            >
              <ClipboardPaste size={12} /> Paste
            </button>
          </div>
          <textarea
            id="rcpt-input"
            className="textarea"
            rows={5}
            placeholder={`Example:\nAmazon Order #112-4829103-9921011 (2026-11-18)\nPampers Diapers Size 4 - $32.99\nUSB-C Charger Cable - $14.99\nOrder Total: $51.94`}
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
              {ambiguousTxs.length} major-vendor charges · {regularExpenses.length} total expenses in current period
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
              Parse &amp; Auto-Match
            </button>
          </div>
        </div>

        {/* Existing receipts list */}
        <div>
          <div style={{ fontSize: 12.5, fontWeight: 650, marginBottom: 8 }}>
            Tracked Receipts ({receipts.length})
          </div>
          {receipts.length === 0 ? (
            <div style={{ padding: 20, textAlign: 'center', fontSize: 12.5, color: 'var(--text-muted)', background: 'var(--bg-elevated)', borderRadius: 10 }}>
              No receipts imported yet. Click &quot;Scan Gmail Receipts&quot; or paste an Amazon / Venmo / Target order email above.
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
                        {r.status === 'matched' ? <><CheckCircle2 size={11} /> Matched</> : 'Unmatched'}
                      </span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <strong className="tabular">{fmtMoney(r.total_amount)}</strong>
                      {r.is_split ? (
                        <span className="badge badge-emerald">Split ✓</span>
                      ) : r.matched_tx_id && r.items.length >= 2 ? (
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={busy}
                          onClick={() => runBusy(() => onSplitFromReceipt(r.id, r.matched_tx_id!))}
                          title="Split matched transaction into individual item categories"
                        >
                          <Split size={12} /> Auto-Split ({r.items.length})
                        </button>
                      ) : null}
                      <InlineConfirmButton
                        ariaLabel={`Delete ${r.vendor} receipt`}
                        confirmLabel="Confirm?"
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
                          {it.quantity > 1 ? `${it.quantity}× ` : ''}{it.name} ({fmtMoney(it.price)}) → {it.suggested_category}
                        </span>
                      ))}
                    </div>
                  )}

                  {!r.matched_tx_id && regularExpenses.length > 0 && (
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 2, flexWrap: 'wrap' }}>
                      <select
                        className="select"
                        aria-label={`Manually match transaction for ${r.vendor} receipt`}
                        style={{ flex: '1 1 200px', fontSize: 12, padding: '5px 8px' }}
                        value={linkTarget[r.id] || ''}
                        onChange={e => setLinkTarget(prev => ({ ...prev, [r.id]: e.target.value }))}
                      >
                        <option value="">Manually match to expense…</option>
                        {ambiguousTxs.length > 0 && (
                          <optgroup label="Suggested Vendor Charges">
                            {ambiguousTxs.slice(0, 40).map(tx => (
                              <option key={tx.id} value={tx.id}>
                                {tx.date} · {tx.merchant} · {fmtMoney(tx.amount)} ({tx.account_name})
                              </option>
                            ))}
                          </optgroup>
                        )}
                        {otherExpenses.length > 0 && (
                          <optgroup label="All Regular Expenses">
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
                        <Link2 size={12} /> Link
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
