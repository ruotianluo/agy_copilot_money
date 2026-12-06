import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Copy, ClipboardPaste, Scissors, Sparkles, MessageSquare, Paperclip, Check } from 'lucide-react';
import { bridge } from '../api';
import type { Recurring, Transaction } from '../types';
import { fmtMoney } from '../format';
import { useI18n } from '../i18n';

interface Props {
  transactions: Transaction[];
  recurrings?: Recurring[];
  canMessage?: boolean;
  onNotify: (msg: string) => void;
  onLookup: (text: string) => void;
  onAskWithSelection: (text: string) => void;
  onAttachOnly: (text: string) => void;
  onReviewTx: (tx: Transaction) => void;
}

interface MenuState {
  x: number;
  y: number;
  selectedText: string;
  editableEl: HTMLInputElement | HTMLTextAreaElement | null;
  tx: Transaction | null;
  recurring: Recurring | null;
}

const WRITABLE_INPUT_TYPES = new Set([
  '',
  'text',
  'search',
  'url',
  'tel',
  'email',
  'password',
  'number',
]);

function isWritableEditable(el: Element | null): el is HTMLInputElement | HTMLTextAreaElement {
  if (el instanceof HTMLTextAreaElement) {
    return !el.disabled && !el.readOnly;
  }
  if (el instanceof HTMLInputElement) {
    const type = (el.type || 'text').toLowerCase();
    return WRITABLE_INPUT_TYPES.has(type) && !el.disabled && !el.readOnly;
  }
  return false;
}

function setReactInputValue(el: HTMLInputElement | HTMLTextAreaElement, nextValue: string, caretPos?: number) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) setter.call(el, nextValue);
  else el.value = nextValue;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  if (caretPos !== undefined) {
    try {
      el.setSelectionRange(caretPos, caretPos);
    } catch {
      // number/email inputs do not support setSelectionRange in Chromium
    }
  }
}

function insertAtCursor(el: HTMLInputElement | HTMLTextAreaElement, text: string): boolean {
  if (el instanceof HTMLInputElement && el.type.toLowerCase() === 'number') {
    const cleaned = text.replace(/[$,\s]/g, '');
    if (text !== '' && (!/^-?\d*\.?\d*$/.test(cleaned) || !Number.isFinite(Number(cleaned)))) {
      return false;
    }
    setReactInputValue(el, cleaned);
    el.focus();
    return true;
  }

  let start = el.value.length;
  let end = el.value.length;
  try {
    if (el.selectionStart !== null && el.selectionEnd !== null) {
      start = el.selectionStart;
      end = el.selectionEnd;
    }
  } catch {
    // ignore unsupported selectionStart
  }
  const next = el.value.slice(0, start) + text + el.value.slice(end);
  setReactInputValue(el, next, start + text.length);
  el.focus();
  return true;
}

function getSelectedEditableText(el: HTMLInputElement | HTMLTextAreaElement): string {
  try {
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    return end > start ? el.value.slice(start, end) : '';
  } catch {
    return window.getSelection()?.toString() || '';
  }
}

export const ContextMenu: React.FC<Props> = ({
  transactions,
  recurrings = [],
  canMessage,
  onNotify,
  onLookup,
  onAskWithSelection,
  onAttachOnly,
  onReviewTx,
}) => {
  const { tr } = useI18n();
  const [menu, setMenu] = useState<MenuState | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const effectiveCanMessage = canMessage ?? bridge.getCapabilities().canMessage;

  // Measure actual rendered menu dimensions so bottom/right items never clip off the viewport
  useLayoutEffect(() => {
    if (!menu || !menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    const clampedX = Math.max(8, Math.min(window.innerWidth - rect.width - 8, menu.x));
    const clampedY = Math.max(8, Math.min(window.innerHeight - rect.height - 8, menu.y));
    if (Math.abs(clampedX - menu.x) > 1 || Math.abs(clampedY - menu.y) > 1) {
      setMenu(prev => (prev ? { ...prev, x: clampedX, y: clampedY } : null));
    }
  }, [menu]);

  // Escape & ArrowUp/ArrowDown keyboard navigation while menu is open
  useEffect(() => {
    if (!menu) return;
    const onMenuKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setMenu(null);
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
        const container = menuRef.current;
        if (!container) return;
        const items = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])'));
        if (items.length === 0) return;
        e.preventDefault();
        e.stopPropagation();
        const curIdx = items.indexOf(document.activeElement as HTMLButtonElement);
        let nextIdx = 0;
        if (e.key === 'ArrowDown') nextIdx = curIdx < 0 ? 0 : (curIdx + 1) % items.length;
        else if (e.key === 'ArrowUp') nextIdx = curIdx <= 0 ? items.length - 1 : curIdx - 1;
        else if (e.key === 'Home') nextIdx = 0;
        else if (e.key === 'End') nextIdx = items.length - 1;
        items[nextIdx]?.focus();
      }
    };
    window.addEventListener('keydown', onMenuKeyDown, true);
    return () => window.removeEventListener('keydown', onMenuKeyDown, true);
  }, [menu]);

  // Native Cmd+A / Cmd+C / Cmd+V / Cmd+X bridge for sandboxed MCP App iframes where Electron swallows shortcuts
  useEffect(() => {
    const onKeyDown = async (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      const key = e.key.toLowerCase();
      if (key !== 'a' && key !== 'c' && key !== 'x' && key !== 'v') return;

      // Outside MCP App iframe (normal desktop browsers), let native browser shortcuts work untouched
      if (!bridge.getCapabilities().isMcpApp) return;

      const active = document.activeElement;
      const editable = isWritableEditable(active) ? active : null;

      if (key === 'a') {
        if (editable) {
          e.preventDefault();
          editable.select();
          return;
        }
        const preEl = (active instanceof HTMLElement ? active.closest('pre') : null)
          || (window.getSelection()?.anchorNode?.parentElement?.closest('pre') ?? null);
        if (preEl) {
          e.preventDefault();
          const range = document.createRange();
          range.selectNodeContents(preEl);
          const sel = window.getSelection();
          sel?.removeAllRanges();
          sel?.addRange(range);
        }
        return;
      }

      if (key === 'c') {
        const text = editable
          ? getSelectedEditableText(editable)
          : (window.getSelection()?.toString() || '');
        if (!text) return;
        e.preventDefault();
        const ok = await bridge.copyText(text);
        if (ok) onNotify(tr('Copied to clipboard', '已复制到剪贴板'));
      } else if (key === 'x' && editable) {
        const text = getSelectedEditableText(editable);
        if (!text) return;
        e.preventDefault();
        const ok = await bridge.copyText(text);
        if (ok) {
          insertAtCursor(editable, '');
          onNotify(tr('Cut to clipboard', '已剪切到剪贴板'));
        }
      } else if (key === 'v' && editable) {
        let nativePasteFired = false;
        const onNativePaste = () => {
          nativePasteFired = true;
        };
        editable.addEventListener('paste', onNativePaste, { once: true });
        try {
          const text = await bridge.pasteText();
          if (nativePasteFired) return;
          if (!text) {
            onNotify(tr('Clipboard is empty', '剪贴板为空'));
            return;
          }
          const ok = insertAtCursor(editable, text);
          if (!ok) {
            onNotify(tr('Clipboard does not contain a valid number', '剪贴板内容不是有效数字'));
          }
        } finally {
          editable.removeEventListener('paste', onNativePaste);
        }
      }
    };

    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      const target = e.target as HTMLElement | null;
      const editableEl = isWritableEditable(target) ? target : null;

      const selectedText = editableEl
        ? getSelectedEditableText(editableEl)
        : (window.getSelection()?.toString().trim() || '');

      const txRowEl = target?.closest?.('[data-tx-id]') as HTMLElement | null;
      const txId = txRowEl?.getAttribute('data-tx-id');
      const tx = txId ? transactions.find(t => t.id === txId) || null : null;

      const recRowEl = target?.closest?.('[data-recurring-id]') as HTMLElement | null;
      const recId = recRowEl?.getAttribute('data-recurring-id');
      const recurring = recId ? recurrings.find(r => r.id === recId) || null : null;

      const estW = 224;
      const estH = 220;
      const x = Math.max(8, Math.min(window.innerWidth - estW - 8, e.clientX));
      const y = Math.max(8, Math.min(window.innerHeight - estH - 8, e.clientY));
      setMenu({ x, y, selectedText, editableEl, tx, recurring });
    };

    const close = () => setMenu(null);

    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('contextmenu', onContextMenu);
    document.addEventListener('mousedown', close);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('contextmenu', onContextMenu);
      document.removeEventListener('mousedown', close);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [transactions, recurrings, onNotify]);

  if (!menu) return null;

  const close = () => setMenu(null);

  return (
    <div
      ref={menuRef}
      className="ctx-menu"
      style={{ top: menu.y, left: menu.x }}
      onMouseDown={(e) => e.stopPropagation()}
      role="menu"
      aria-label={tr('Context menu', '右键菜单')}
    >
      {menu.selectedText && (
        <button
          type="button"
          role="menuitem"
          className="ctx-item"
          onClick={async () => {
            const t = menu.selectedText;
            close();
            const ok = await bridge.copyText(t);
            onNotify(ok ? tr('Copied to clipboard', '已复制到剪贴板') : tr('Copy failed', '复制失败'));
          }}
        >
          <Copy size={13} /> {tr('Copy', '复制')}
        </button>
      )}

      {menu.editableEl && menu.selectedText && (
        <button
          type="button"
          role="menuitem"
          className="ctx-item"
          onClick={async () => {
            const el = menu.editableEl!;
            const t = menu.selectedText;
            close();
            const ok = await bridge.copyText(t);
            if (ok) {
              insertAtCursor(el, '');
              onNotify(tr('Cut to clipboard', '已剪切到剪贴板'));
            }
          }}
        >
          <Scissors size={13} /> {tr('Cut', '剪切')}
        </button>
      )}

      {menu.editableEl && (
        <button
          type="button"
          role="menuitem"
          className="ctx-item"
          onClick={async () => {
            const el = menu.editableEl!;
            close();
            const text = await bridge.pasteText();
            if (text) {
              const ok = insertAtCursor(el, text);
              onNotify(ok ? tr('Pasted from clipboard', '已粘贴') : tr('Clipboard does not contain a valid number', '剪贴板内容不是有效数字'));
            } else {
              onNotify(tr('Clipboard is empty', '剪贴板为空'));
            }
          }}
        >
          <ClipboardPaste size={13} /> {tr('Paste', '粘贴')}
        </button>
      )}

      {menu.editableEl && (
        <button
          type="button"
          role="menuitem"
          className="ctx-item"
          onClick={() => {
            const el = menu.editableEl!;
            close();
            el.focus();
            el.select();
          }}
        >
          {tr('Select All', '全选')}
        </button>
      )}

      {menu.selectedText && !menu.editableEl && (
        <>
          <div className="ctx-sep" role="separator" />
          <button
            type="button"
            role="menuitem"
            className="ctx-item accent"
            onClick={() => {
              const t = menu.selectedText;
              close();
              onLookup(t);
            }}
          >
            <Sparkles size={13} /> {effectiveCanMessage ? tr('Lookup in AGY', '在 AGY 中查询') : tr('Copy Lookup Prompt', '复制查询提示')}
          </button>
          <button
            type="button"
            role="menuitem"
            className="ctx-item"
            onClick={() => {
              const t = menu.selectedText;
              close();
              onAskWithSelection(t);
            }}
          >
            <MessageSquare size={13} /> {effectiveCanMessage ? tr('Ask AGY…', '向 AGY 提问…') : tr('Draft in Command Bar…', '在命令栏草拟…')}
          </button>
          <button
            type="button"
            role="menuitem"
            className="ctx-item"
            onClick={() => {
              const t = menu.selectedText;
              close();
              onAttachOnly(t);
            }}
          >
            <Paperclip size={13} /> {effectiveCanMessage ? tr('Attach to chat', '引用到对话') : tr('Attach to Command Bar', '引用到命令栏')}
          </button>
        </>
      )}

      {menu.tx && (
        <>
          {(menu.selectedText || menu.editableEl) && <div className="ctx-sep" role="separator" />}
          <button
            type="button"
            role="menuitem"
            className="ctx-item"
            onClick={async () => {
              const tx = menu.tx!;
              close();
              const summary = `${tx.date} | ${tx.merchant} (${tx.raw_merchant}) | ${fmtMoney(tx.amount)} | ${tx.account_name}`;
              const ok = await bridge.copyText(summary);
              onNotify(ok ? tr('Copied transaction details', '已复制交易详情') : tr('Copy failed', '复制失败'));
            }}
          >
            <Copy size={13} /> {tr('Copy transaction', '复制交易详情')}
          </button>
          <button
            type="button"
            role="menuitem"
            className="ctx-item accent"
            onClick={() => {
              const tx = menu.tx!;
              close();
              onLookup(`${tx.merchant} (${tx.raw_merchant}, ${fmtMoney(tx.amount)} on ${tx.date})`);
            }}
          >
            <Sparkles size={13} /> {effectiveCanMessage ? tr('Lookup Merchant in AGY', '在 AGY 查询此商户') : tr('Copy Lookup Prompt', '复制查询提示')}
          </button>
          <button
            type="button"
            role="menuitem"
            className="ctx-item"
            onClick={() => {
              const tx = menu.tx!;
              close();
              onReviewTx(tx);
            }}
          >
            <Check size={13} /> {menu.tx.reviewed ? tr('Unmark Reviewed', '取消已审标记') : tr('Mark Reviewed', '标记为已审')}
          </button>
        </>
      )}

      {menu.recurring && (
        <>
          {(menu.selectedText || menu.editableEl || menu.tx) && <div className="ctx-sep" role="separator" />}
          <button
            type="button"
            role="menuitem"
            className="ctx-item"
            onClick={async () => {
              const r = menu.recurring!;
              close();
              const summary = `${r.merchant} | ${fmtMoney(r.expected_amount)} (${r.frequency}) | Due ${r.due_date_in_month} | ${r.month_status}`;
              const ok = await bridge.copyText(summary);
              onNotify(ok ? tr('Copied recurring bill', '已复制固定账单') : tr('Copy failed', '复制失败'));
            }}
          >
            <Copy size={13} /> {tr('Copy recurring bill', '复制固定账单')}
          </button>
          <button
            type="button"
            role="menuitem"
            className="ctx-item accent"
            onClick={() => {
              const r = menu.recurring!;
              close();
              onLookup(`${r.merchant} recurring bill (${fmtMoney(r.expected_amount)} ${r.frequency}, due ${r.due_date_in_month}, status: ${r.month_status})`);
            }}
          >
            <Sparkles size={13} /> {effectiveCanMessage ? tr('Inspect Bill in AGY', '在 AGY 排查此账单') : tr('Copy Bill Audit Prompt', '复制排查提示')}
          </button>
          <button
            type="button"
            role="menuitem"
            className="ctx-item"
            onClick={() => {
              const r = menu.recurring!;
              close();
              onAskWithSelection(`${r.merchant} (${fmtMoney(r.expected_amount)} / ${r.frequency}, due ${r.due_date_in_month})`);
            }}
          >
            <MessageSquare size={13} /> {effectiveCanMessage ? tr('Ask AGY…', '向 AGY 提问…') : tr('Draft in Command Bar…', '在命令栏草拟…')}
          </button>
        </>
      )}

      {!menu.selectedText && !menu.editableEl && !menu.tx && !menu.recurring && (
        <button
          type="button"
          role="menuitem"
          className="ctx-item"
          onClick={async () => {
            close();
            const text = window.getSelection()?.toString() || document.title;
            const ok = await bridge.copyText(text);
            onNotify(ok ? tr('Copied', '已复制') : tr('Copy failed', '复制失败'));
          }}
        >
          <Copy size={13} /> {tr('Copy Page Title', '复制页面标题')}
        </button>
      )}
    </div>
  );
};
