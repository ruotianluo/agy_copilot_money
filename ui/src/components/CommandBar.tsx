import React, { useRef, useState, useEffect, useLayoutEffect } from 'react';
import { Send, Sparkles, X, Search, Tag, CheckCheck, Paperclip } from 'lucide-react';
import type { CategoryBudget, TabId, Transaction } from '../types';
import { fmtMoney, resolveDefaultCategoryId } from '../format';
import { useI18n } from '../i18n';
import { HorizontalDragStrip } from './HorizontalDragStrip';

interface Props {
  visible: boolean;
  isLiveChatConnected: boolean;
  month: string;
  tab: TabId;
  selectedTxs: Transaction[];
  attachedText: string | null;
  categories: CategoryBudget[];
  focusNonce: number;
  onClearSelection: () => void;
  onClearAttachedText: () => void;
  onSendMessage: (userPrompt: string) => Promise<void>;
  onBatchReview: (ids: string[]) => Promise<void>;
  onBatchRecategorize: (ids: string[], categoryId: string, createRules: boolean) => Promise<void>;
}

export const CommandBar: React.FC<Props> = ({
  visible,
  isLiveChatConnected,
  month,
  tab,
  selectedTxs,
  attachedText,
  categories,
  focusNonce,
  onClearSelection,
  onClearAttachedText,
  onSendMessage,
  onBatchReview,
  onBatchRecategorize,
}) => {
  const { tr, isZh, catName, fmtMonth } = useI18n();
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [fixOpen, setFixOpen] = useState(false);
  const [targetCat, setTargetCat] = useState(() => resolveDefaultCategoryId(categories, 'kids_education'));
  const [saveRule, setSaveRule] = useState(true);
  const inputRef = useRef<HTMLInputElement>(null);
  const dockRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (categories.length > 0 && !categories.some(c => c.id === targetCat)) {
      setTargetCat(resolveDefaultCategoryId(categories, 'kids_education'));
    }
  }, [categories, targetCat]);

  useEffect(() => {
    if (focusNonce > 0) {
      inputRef.current?.focus();
    }
  }, [focusNonce]);

  useEffect(() => {
    if (selectedTxs.length === 0) setFixOpen(false);
  }, [selectedTxs.length]);

  // Close inline Categorize panel on Escape
  useEffect(() => {
    if (!fixOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setFixOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [fixOpen]);

  // Track rendered .cmd-dock height into --cmd-dock-h CSS var so .main padding & .toast bottom never collide
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (!visible) {
      root.style.setProperty('--cmd-dock-h', '0px');
      return;
    }
    const el = dockRef.current;
    if (!el) return;
    const writeHeight = () => {
      const h = Math.ceil(el.getBoundingClientRect().height);
      if (h > 0) root.style.setProperty('--cmd-dock-h', `${h}px`);
    };
    writeHeight();
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(writeHeight);
      ro.observe(el);
    }
    window.addEventListener('resize', writeHeight);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', writeHeight);
    };
  }, [visible, fixOpen, selectedTxs.length, Boolean(attachedText), Boolean(input)]);

  if (!visible) return null;

  const hasContext = selectedTxs.length > 0 || Boolean(attachedText);

  const runBusy = async (fn: () => Promise<void>) => {
    if (sending) return;
    setSending(true);
    try {
      await fn();
    } catch {
      // toast shown by caller
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const q = input.trim();
    if (!q || sending) return;
    await runBusy(async () => {
      await onSendMessage(q);
      setInput('');
    });
  };

  const quickPrompts = [
    {
      label: tr('Sync YTD (Jan 1 → Now)', '同步全年账单 (年初至今)'),
      prompt: 'Sync and backfill my bank and credit card data from January 1 to today from ChatGPT.app Finances (inside the finance project) + Robinhood MCP, verify & deduplicate into SQLite, update Notion Finance Hub, and refresh my Copilot Money dashboard.',
    },
    {
      label: tr('Sync Latest', '同步最新数据'),
      prompt: 'Sync my latest transactions and balances from ChatGPT.app Finances (inside the finance project) + Robinhood MCP + Notion Finance Hub, and refresh my Copilot Money dashboard.',
    },
    {
      label: tr('Clean Unreviewed', '清理待审交易'),
      prompt: 'Review my current unreviewed (To Review) transactions, identify unclear merchant descriptors, flag miscategorized items, and suggest clean categories and auto-rules.',
    },
    {
      label: tr('Analyze Pace', '分析消费节奏'),
      prompt: `Analyze my ${fmtMonth(month)} spending pace and over-budget categories, highlighting unusual large charges or duplicate subscriptions.`,
    },
  ];

  const tabDisplay = (() => {
    const map: Record<TabId, string> = {
      dashboard: tr('Dashboard', '总览'),
      cashflow: tr('Cash Flow', '现金流'),
      transactions: tr('Transactions', '交易'),
      categories: tr('Categories', '分类'),
      recurrings: tr('Recurrings', '账单'),
      investments: tr('Investments', '投资'),
      goals: tr('Goals', '目标'),
      accounts: tr('Accounts', '账户'),
    };
    return map[tab] || tab;
  })();

  const handleLookupSelected = async () => {
    if (selectedTxs.length === 0 || sending) return;
    const summary = selectedTxs.map(t => `${t.merchant} (${fmtMoney(t.amount)} on ${t.date})`).join(', ');
    await runBusy(async () => {
      await onSendMessage(
        `Look up these ${selectedTxs.length} selected transaction${selectedTxs.length > 1 ? 's' : ''} and identify the merchant and purchase details (searching the raw merchant name if needed): ${summary}`
      );
    });
  };

  const visibleCategories = categories.filter(c => !c.is_hidden || c.id === targetCat);

  return (
    <div ref={dockRef} className="cmd-dock" role="region" aria-label={tr('Copilot AI Command Bar', 'Copilot AI 命令栏')}>
      <div className="cmd-inner">
        {/* Selected transactions or text-selection context bar */}
        {hasContext && (
          <div className="cmd-context-row">
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', minWidth: 0 }}>
              {selectedTxs.length > 0 && (
                <span className="badge badge-sky">
                  <Paperclip size={11} />
                  {selectedTxs.length === 1
                    ? `${selectedTxs[0].merchant} · ${fmtMoney(selectedTxs[0].amount)}`
                    : (isZh
                      ? `已选 ${selectedTxs.length} 笔 (${fmtMoney(selectedTxs.reduce((a, t) => a + t.amount, 0))})`
                      : `${selectedTxs.length} selected (${fmtMoney(selectedTxs.reduce((a, t) => a + t.amount, 0))})`)}
                </span>
              )}
              {attachedText && (
                <span className="badge badge-amber" style={{ maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  “{attachedText.slice(0, 42)}{attachedText.length > 42 ? '…' : ''}”
                  <button
                    type="button"
                    className="pill-x"
                    aria-label={tr('Remove highlighted text', '移除引用文本')}
                    disabled={sending}
                    onClick={onClearAttachedText}
                  >
                    <X size={11} />
                  </button>
                </span>
              )}
              {isLiveChatConnected && (
                <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  {tr('Synced to AGY chat context', '已同步至 AGY 对话上下文')}
                </span>
              )}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              {selectedTxs.length > 0 && (
                <>
                  <button type="button" className="btn btn-sm" disabled={sending} onClick={handleLookupSelected}>
                    <Search size={12} /> {isLiveChatConnected ? tr('Lookup', '查商户') : tr('Copy Lookup', '复制查询')}
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${fixOpen ? 'btn-primary' : ''}`}
                    aria-expanded={fixOpen}
                    disabled={sending}
                    onClick={() => setFixOpen(v => !v)}
                  >
                    <Tag size={12} /> {tr('Categorize', '改分类')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={sending}
                    onClick={() => runBusy(() => onBatchReview(selectedTxs.map(t => t.id)))}
                  >
                    <CheckCheck size={12} /> {tr('Mark Reviewed', '标记已审')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={sending}
                    onClick={onClearSelection}
                    aria-label={tr('Clear selected transactions', '清空已选交易')}
                  >
                    <X size={13} /> {tr('Clear', '清空')}
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {/* Inline instant recategorize bar when user clicks Categorize */}
        {fixOpen && selectedTxs.length > 0 && (
          <div className="cmd-fix-row">
            <span style={{ fontSize: 12, color: 'var(--text-secondary)', fontWeight: 600 }}>
              {isZh ? `将已选 ${selectedTxs.length} 笔移至：` : `Move ${selectedTxs.length} item${selectedTxs.length > 1 ? 's' : ''} to:`}
            </span>
            <select
              className="select"
              style={{ padding: '5px 9px', fontSize: 12.5 }}
              aria-label={tr('Select replacement category', '选择目标分类')}
              value={targetCat}
              disabled={sending}
              onChange={(e) => setTargetCat(e.target.value)}
            >
              {visibleCategories.map(c => (
                <option key={c.id} value={c.id}>{c.emoji} {catName(c)}</option>
              ))}
            </select>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, color: 'var(--text-secondary)', cursor: 'pointer' }}>
              <input type="checkbox" checked={saveRule} disabled={sending} onChange={e => setSaveRule(e.target.checked)} />
              {tr('Save auto-rule', '保存自动规则')}
            </label>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={sending}
              onClick={() => runBusy(async () => {
                const safeCat = resolveDefaultCategoryId(categories, targetCat);
                await onBatchRecategorize(selectedTxs.map(t => t.id), safeCat, saveRule);
                setFixOpen(false);
              })}
            >
              {tr('Apply Now', '立即应用')}
            </button>
          </div>
        )}

        {/* Quick suggestions when idle */}
        {!hasContext && !input && (
          <HorizontalDragStrip
            className="cmd-chips-wrap"
            scrollClassName="cmd-chips"
            ariaLabel={tr('Quick AI prompts', '快捷 AI 指令')}
          >
            {quickPrompts.map(qp => (
              <button
                key={qp.label}
                type="button"
                className="cmd-chip"
                disabled={sending}
                onClick={() => runBusy(() => onSendMessage(qp.prompt))}
              >
                <Sparkles size={11} /> {qp.label}
              </button>
            ))}
          </HorizontalDragStrip>
        )}

        {/* Chat input row (no <form> so strict sandbox="allow-scripts" CSP iframes never block submission!) */}
        <div className="cmd-form">
          <Sparkles size={16} className="cmd-icon" />
          <input
            ref={inputRef}
            className="cmd-input"
            aria-label={tr('Ask Copilot Money AGY assistant', '向 Copilot Money AGY 助手提问')}
            disabled={sending}
            placeholder={
              selectedTxs.length > 0
                ? tr('Ask about selected items (e.g. identify merchant, move category & add rule)...', '就已选交易提问（如识别商户、修改分类并添加规则）...')
                : attachedText
                  ? (isZh ? `就「${attachedText.slice(0, 24)}」提问...` : `Ask about "${attachedText.slice(0, 24)}"...`)
                  : (isZh ? `向 AGY 提问（如同步最新账单、排查异常大额消费）· ${tabDisplay}` : `Ask AGY anything (e.g. sync latest data, check unusual spend) · ${tabDisplay}`)
            }
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSubmit();
              }
            }}
          />
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={!input.trim() || sending}
            onClick={() => handleSubmit()}
            title={isLiveChatConnected ? tr('Send directly to AGY chat', '直接发送至 AGY 对话') : tr('Copy prompt (open in Side Pane "+" for 1-click live chat)', '复制提问词（在侧栏「+」打开即可一键对话）')}
          >
            <Send size={13} /> {isLiveChatConnected ? tr('Send', '发送') : tr('Copy Prompt', '复制提问')}
          </button>
        </div>
      </div>
    </div>
  );
};
