import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  LayoutDashboard,
  TrendingUp,
  ArrowLeftRight,
  PieChart,
  Repeat,
  LineChart,
  Target,
  Landmark,
  Check,
  CheckCheck,
  RefreshCw,
  Upload,
  Download,
  Search,
  Sparkles,
  ExternalLink,
  ChevronDown,
  ChevronRight,
  AlertTriangle,
  Wand2,
  Trash2,
  Plus,
  Edit3,
  Bell,
  Receipt,
  Tag,
  Sun,
  Moon,
  Keyboard,
  BarChart3,
  EyeOff,
  CalendarRange,
  RotateCcw,
  X,
} from 'lucide-react';
import { bridge, type HostCaps } from './api';
import type {
  Account,
  AccountGroup,
  CategoryBudget,
  DashboardState,
  QueryTransactionsParams,
  Rule,
  TabId,
  Transaction,
} from './types';
import { fmtMoney, fmtLiability, fmtAccountLabel } from './format';
import { useI18n } from './i18n';
import { SpendingPaceChart } from './components/SpendingPaceChart';
import { NetWorthCard } from './components/NetWorthCard';
import { TxDetailDrawer } from './components/TxDetailDrawer';
import { ImportModal } from './components/ImportModal';
import { SelectionPopover } from './components/SelectionPopover';
import { CommandBar } from './components/CommandBar';
import { ContextMenu } from './components/ContextMenu';
import { CashFlowView } from './components/CashFlowView';
import { CategoryTrendModal } from './components/CategoryTrendModal';
import { CategoryEditorModal, RuleEditorModal } from './components/CategoryEditorModal';
import { NetWorthHistoryChart } from './components/NetWorthHistoryChart';
import { RecurringsView } from './components/RecurringsView';
import { InvestmentsView } from './components/InvestmentsView';
import { GoalsView } from './components/GoalsView';
import { ManualAccountModal, AccountHistoryDrawer } from './components/AccountModal';
import { AddTransactionModal } from './components/AddTransactionModal';
import { ReceiptMatcherModal } from './components/ReceiptMatcherModal';
import { InsightsModal } from './components/InsightsModal';
import { TagsReportModal, ShortcutsHelpModal } from './components/TagsReportModal';
import { InlineConfirmButton } from './components/InlineConfirmButton';
import { useDialogA11y } from './components/useDialogA11y';
import { HorizontalDragStrip } from './components/HorizontalDragStrip';

type TxTypeFilter = 'all' | 'regular' | 'income' | 'transfer' | 'investment' | 'unreviewed' | 'excluded';

const PERIOD_SCOPED_TABS = new Set<TabId>(['dashboard', 'transactions', 'categories', 'recurrings']);

interface ServerTxState {
  key: string;
  transactions: Transaction[];
  totalCount: number;
  netSpending: number;
  hasMore: boolean;
}

export default function App() {
  const { lang, isZh, toggleLang, tr, catName, groupName, txTypeLabel, freqLabel, statusLabel, fmtMonth, fmtDate } = useI18n();
  const [state, setState] = useState<DashboardState | null>(null);
  const [caps, setCaps] = useState<HostCaps>({
    isMcpApp: false,
    canMessage: false,
    canUpdateContext: false,
    canOpenLinks: true,
    devBlockedTools: [],
    rawKeys: [],
  });
  const [tab, setTab] = useState<TabId>('dashboard');
  const [month, setMonth] = useState<string>('');
  const [draftCustomStart, setDraftCustomStart] = useState<string>('');
  const [draftCustomEnd, setDraftCustomEnd] = useState<string>('');
  const [appliedCustomStart, setAppliedCustomStart] = useState<string>('');
  const [appliedCustomEnd, setAppliedCustomEnd] = useState<string>('');
  const [showCustomRange, setShowCustomRange] = useState(false);
  const [loading, setLoading] = useState(true);
  const [initError, setInitError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    const saved = bridge.getStoredTheme();
    if (saved) return saved;
    const attr = typeof document !== 'undefined' ? document.documentElement.getAttribute('data-theme') : null;
    return attr === 'light' ? 'light' : 'dark';
  });

  // Filters for Transactions view
  const [search, setSearch] = useState('');
  const [txTypeFilter, setTxTypeFilter] = useState<TxTypeFilter>('all');
  const [catFilter, setCatFilter] = useState('all');
  const [acctFilter, setAcctFilter] = useState('all');
  const [tagFilter, setTagFilter] = useState('all');

  // Server-backed transaction query & pagination state
  const [serverTxData, setServerTxData] = useState<ServerTxState | null>(null);
  const [txQueryLoading, setTxQueryLoading] = useState(false);
  const [txLoadingMore, setTxLoadingMore] = useState(false);
  const [txQueryNonce, setTxQueryNonce] = useState(0);

  // Per-row optimistic pending guard
  const [pendingTxIds, setPendingTxIds] = useState<Record<string, boolean>>({});

  // Keyboard rapid-review cursor (tracked by tx ID!) & quick category picker
  const [focusedTxId, setFocusedTxId] = useState<string | null>(null);
  const [quickCatTx, setQuickCatTx] = useState<Transaction | null>(null);
  const [quickCatQuery, setQuickCatQuery] = useState('');
  const [pendingSearchFocus, setPendingSearchFocus] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const mainRef = useRef<HTMLElement>(null);

  // Interactive UI modals & drawers
  const [selectedTxId, setSelectedTxId] = useState<string | null>(null);
  const [selectedTxIds, setSelectedTxIds] = useState<string[]>([]);
  const [attachedText, setAttachedText] = useState<string | null>(null);
  const [cmdFocusNonce, setCmdFocusNonce] = useState(0);
  const [importOpen, setImportOpen] = useState(false);
  const [addTxOpen, setAddTxOpen] = useState(false);
  const [receiptModalOpen, setReceiptModalOpen] = useState(false);
  const [insightsOpen, setInsightsOpen] = useState(false);
  const [insightsInitialTab, setInsightsInitialTab] = useState<'alerts' | 'digest' | 'autosync'>('alerts');
  const [tagsReportOpen, setTagsReportOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  // Categories & Rules states
  const [editingBudgetId, setEditingBudgetId] = useState<string | null>(null);
  const [editingBudgetVal, setEditingBudgetVal] = useState('');
  const [collapsedCatGroups, setCollapsedCatGroups] = useState<Record<string, boolean>>({});
  const [showHiddenCats, setShowHiddenCats] = useState(false);
  const [trendCat, setTrendCat] = useState<CategoryBudget | null>(null);
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [editingCat, setEditingCat] = useState<CategoryBudget | null>(null);
  const [ruleModalOpen, setRuleModalOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<Rule | null>(null);
  const [ruleSearch, setRuleSearch] = useState('');
  const [showAllRules, setShowAllRules] = useState(false);

  // Accounts states
  const [collapsedAcctGroups, setCollapsedAcctGroups] = useState<Record<string, boolean>>({});
  const [showHiddenAccounts, setShowHiddenAccounts] = useState(false);
  const [acctModalOpen, setAcctModalOpen] = useState(false);
  const [editingAcct, setEditingAcct] = useState<Account | null>(null);
  const [historyAcct, setHistoryAcct] = useState<Account | null>(null);

  // Request sequencing & lifecycle refs
  const reqSeqRef = useRef(0);
  const txQuerySeqRef = useRef(0);
  const pendingCountRef = useRef(0);
  const hasLoadedInitialRef = useRef(false);
  const lastSyncedCtxRef = useRef('');
  const lastRefreshAtRef = useRef(0);
  const prevNavIdsRef = useRef<string[]>([]);
  const periodStateRef = useRef({
    month: '',
    appliedCustomStart: '',
    appliedCustomEnd: '',
  });
  periodStateRef.current = { month, appliedCustomStart, appliedCustomEnd };

  const quickCatDialog = useDialogA11y(Boolean(quickCatTx), () => setQuickCatTx(null));

  useEffect(() => {
    setQuickCatQuery('');
  }, [quickCatTx?.id]);

  // Scroll to top & clear focus cursor on tab switch
  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0, left: 0 });
    if (typeof window !== 'undefined') window.scrollTo(0, 0);
    setFocusedTxId(null);
  }, [tab]);

  // Focus Transactions search input after pressing '/' on Dashboard
  useEffect(() => {
    if (tab === 'transactions' && pendingSearchFocus) {
      setPendingSearchFocus(false);
      requestAnimationFrame(() => searchInputRef.current?.focus());
    }
  }, [tab, pendingSearchFocus]);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(prev => (prev === msg ? null : prev)), 4600);
  };

  const closeAllOverlays = () => {
    setQuickCatTx(null);
    setSelectedTxId(null);
    setImportOpen(false);
    setAddTxOpen(false);
    setReceiptModalOpen(false);
    setInsightsOpen(false);
    setTagsReportOpen(false);
    setShortcutsOpen(false);
    setCatModalOpen(false);
    setRuleModalOpen(false);
    setAcctModalOpen(false);
    setHistoryAcct(null);
    setTrendCat(null);
  };

  useEffect(() => {
    bridge.syncThemeDisplay(theme);
  }, [theme]);

  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    bridge.setStoredTheme(next);
  };

  const getCurrentPeriodArgs = (): Record<string, unknown> => {
    const cur = periodStateRef.current;
    if (cur.month === 'custom' && cur.appliedCustomStart && cur.appliedCustomEnd) {
      return { month: 'custom', start_date: cur.appliedCustomStart, end_date: cur.appliedCustomEnd };
    }
    return cur.month ? { month: cur.month } : {};
  };

  const applyIncomingState = (next: DashboardState, isInitial: boolean) => {
    const isFirst = isInitial || !hasLoadedInitialRef.current;
    const current = periodStateRef.current;

    // If a subsequent open_copilot_dashboard({}) arrives without explicit_month while the user is already
    // viewing a different period, re-fetch the user's active period instead of desyncing data vs period header!
    if (!isFirst && !next.explicit_month && current.month && current.month !== next.selected_month) {
      if (next.initial_tab) setTab(next.initial_tab);
      const seq = ++reqSeqRef.current;
      bridge
        .callTool('app_get_state', getCurrentPeriodArgs())
        .then((synced) => {
          if (seq === reqSeqRef.current) {
            setState(synced);
            lastRefreshAtRef.current = Date.now();
            setTxQueryNonce(n => n + 1);
          }
        })
        .catch(() => {
          // Fallback: align period pill to incoming state rather than displaying mismatched headers
          if (seq === reqSeqRef.current) {
            setState(next);
            if (next.selected_month) setMonth(next.selected_month);
            if (next.custom_start) {
              setAppliedCustomStart(next.custom_start);
              setDraftCustomStart(next.custom_start);
            }
            if (next.custom_end) {
              setAppliedCustomEnd(next.custom_end);
              setDraftCustomEnd(next.custom_end);
            }
            lastRefreshAtRef.current = Date.now();
            setTxQueryNonce(n => n + 1);
          }
        });
      return;
    }

    setState(next);
    lastRefreshAtRef.current = Date.now();
    if (next.initial_tab) setTab(next.initial_tab);
    if (isFirst || next.explicit_month) {
      if (next.selected_month) setMonth(next.selected_month);
      if (next.custom_start) {
        setAppliedCustomStart(next.custom_start);
        setDraftCustomStart(next.custom_start);
      } else if (isFirst) {
        const startFallback = next.rolling_30d_start || next.as_of;
        setAppliedCustomStart(startFallback);
        setDraftCustomStart(startFallback);
      }
      if (next.custom_end) {
        setAppliedCustomEnd(next.custom_end);
        setDraftCustomEnd(next.custom_end);
      } else if (isFirst) {
        setAppliedCustomEnd(next.as_of);
        setDraftCustomEnd(next.as_of);
      }
      if (next.selected_month && next.selected_month !== 'custom') {
        setShowCustomRange(false);
      }
    }
    if (!isFirst) {
      setTxQueryNonce(n => n + 1);
    }
    hasLoadedInitialRef.current = true;
  };

  useEffect(() => {
    let mounted = true;
    const unsubTheme = bridge.onThemeChange((hostTheme) => {
      if (!mounted) return;
      setTheme(hostTheme);
    });
    const unsub = bridge.onState((next) => {
      if (!mounted) return;
      reqSeqRef.current += 1;
      applyIncomingState(next, false);
      setInitError(null);
      setLoading(false);
    });
    bridge.init().then(({ state: initial, caps: hostCaps }) => {
      if (!mounted) return;
      setCaps(hostCaps);
      if (initial) {
        reqSeqRef.current += 1;
        applyIncomingState(initial, true);
        setInitError(null);
      }
      setLoading(false);
    }).catch((err) => {
      if (!mounted) return;
      const msg = String(err?.message || err);
      setInitError(msg);
      showToast(tr(`Load error: ${msg}`, `加载失败：${msg}`));
      setLoading(false);
    });
    return () => {
      mounted = false;
      unsub();
      unsubTheme();
    };
  }, []);

  // Lightweight visibilitychange refresh so Side Pane picks up chat-model mutations when refocused
  useEffect(() => {
    const refreshOnVisible = () => {
      if (document.visibilityState !== 'visible') return;
      if (!hasLoadedInitialRef.current || pendingCountRef.current > 0) return;
      if (Date.now() - lastRefreshAtRef.current < 3500) return;
      lastRefreshAtRef.current = Date.now();
      const seq = ++reqSeqRef.current;
      bridge
        .callTool('app_get_state', getCurrentPeriodArgs())
        .then((next) => {
          if (seq === reqSeqRef.current) {
            setState(next);
            lastRefreshAtRef.current = Date.now();
            setTxQueryNonce(n => n + 1);
          }
        })
        .catch(() => {
          // silent background refresh
        });
    };
    document.addEventListener('visibilitychange', refreshOnVisible);
    return () => document.removeEventListener('visibilitychange', refreshOnVisible);
  }, []);

  // Period args never include tagFilter (tagFilter stays scoped to Transactions view only)
  const periodArgs = (): Record<string, unknown> => {
    return month === 'custom' && appliedCustomStart && appliedCustomEnd
      ? { month: 'custom', start_date: appliedCustomStart, end_date: appliedCustomEnd }
      : month
        ? { month }
        : {};
  };

  const beginPending = () => {
    pendingCountRef.current += 1;
    setBusy(true);
  };

  const endPending = () => {
    pendingCountRef.current = Math.max(0, pendingCountRef.current - 1);
    setBusy(pendingCountRef.current > 0);
  };

  const runTool = async (name: string, args: Record<string, unknown>, successMsg?: string) => {
    const seq = ++reqSeqRef.current;
    beginPending();
    try {
      const next = await bridge.callTool(name, { ...periodArgs(), ...args });
      if (seq === reqSeqRef.current) {
        setState(next);
        lastRefreshAtRef.current = Date.now();
        setTxQueryNonce(n => n + 1);
      }
      if (successMsg) showToast(successMsg);
      return next;
    } catch (e: any) {
      showToast(tr(`Error: ${e?.message || e}`, `错误：${e?.message || e}`));
      throw e;
    } finally {
      endPending();
    }
  };

  const safeRunTool = (name: string, args: Record<string, unknown>, successMsg?: string) => {
    runTool(name, args, successMsg).catch(() => {});
  };

  const switchMonth = async (m: string, cStart?: string, cEnd?: string) => {
    const prevMonth = month;
    const prevAppliedStart = appliedCustomStart;
    const prevAppliedEnd = appliedCustomEnd;
    const prevShowCustom = showCustomRange;
    // Invalidate any in-flight server transaction query for the previous period immediately
    txQuerySeqRef.current += 1;
    setTxQueryLoading(false);
    setMonth(m);
    if (m === 'custom' && cStart && cEnd) {
      setAppliedCustomStart(cStart);
      setAppliedCustomEnd(cEnd);
      setDraftCustomStart(cStart);
      setDraftCustomEnd(cEnd);
      setShowCustomRange(false);
    } else if (m !== 'custom') {
      setShowCustomRange(false);
    }
    const seq = ++reqSeqRef.current;
    beginPending();
    try {
      const payload: Record<string, unknown> = m === 'custom' && cStart && cEnd
        ? { month: 'custom', start_date: cStart, end_date: cEnd }
        : { month: m };
      const next = await bridge.callTool('app_get_state', payload);
      if (seq === reqSeqRef.current) {
        setState(next);
        lastRefreshAtRef.current = Date.now();
        setSelectedTxIds([]);
        setServerTxData(null);
        setTxQueryNonce(n => n + 1);
      }
    } catch (e: any) {
      if (seq === reqSeqRef.current) {
        setMonth(prevMonth);
        setAppliedCustomStart(prevAppliedStart);
        setAppliedCustomEnd(prevAppliedEnd);
        setShowCustomRange(prevShowCustom);
      }
      showToast(tr(`Error: ${e?.message || e}`, `错误：${e?.message || e}`));
    } finally {
      endPending();
    }
  };

  const applyTagFilter = (nextTag: string, switchToAllTime = false) => {
    setTagFilter(nextTag);
    if (switchToAllTime && month !== 'all') {
      switchMonth('all');
    }
  };

  const askAgent = async (prompt: string) => {
    try {
      const res = await bridge.askAgent(prompt);
      showToast(res.detail);
    } catch (e: any) {
      showToast(tr(`Error: ${e?.message || e}`, `错误：${e?.message || e}`));
    }
  };

  const handleExportCsv = async (kind: 'transactions' | 'cashflow' | 'budgets' | 'tags', extraTag?: string) => {
    beginPending();
    try {
      const isSpecificTagExport = Boolean(extraTag);
      const exportArgs: Record<string, unknown> = isSpecificTagExport
        ? { kind, month: 'all', tag: extraTag }
        : kind === 'tags'
          ? { kind, month: 'all' }
          : {
              kind,
              ...periodArgs(),
              ...(kind === 'transactions' && search.trim() ? { search: search.trim() } : {}),
              ...(kind === 'transactions' && tagFilter !== 'all' ? { tag: tagFilter } : {}),
              ...(kind === 'transactions' && catFilter !== 'all' ? { category_id: catFilter } : {}),
              ...(kind === 'transactions' && acctFilter !== 'all' ? { account_id: acctFilter } : {}),
              ...(kind === 'transactions' && txTypeFilter === 'excluded'
                ? { excluded: true }
                : kind === 'transactions' && txTypeFilter === 'unreviewed'
                  ? { review_filter: 'unreviewed' }
                  : kind === 'transactions' && txTypeFilter !== 'all'
                    ? { tx_type: txTypeFilter }
                    : {}),
            };
      const res: any = await bridge.callRawTool('app_export_csv', exportArgs);
      let downloaded = false;
      let copied = false;
      if (res?.csv) {
        downloaded = await bridge.downloadTextFile(res.filename || `copilot_${kind}.csv`, res.csv, 'text/csv;charset=utf-8');
        // Never clobber macOS clipboard on normal CSV export — only fall back if both download & disk save failed
        if (!downloaded && !res?.saved_path) {
          copied = await bridge.copyText(res.csv).catch(() => false);
        }
      }
      const notes: string[] = [];
      if (res?.saved_path) notes.push(tr(`saved to ${res.saved_path}`, `已保存至 ${res.saved_path}`));
      else if (downloaded && res?.filename) notes.push(res.filename);
      if (res?.csv_truncated) notes.push(tr('preview truncated — full CSV on disk', '预览已截断，完整 CSV 已保存至磁盘'));
      if (copied) notes.push(tr('copied to clipboard', '已复制到剪贴板'));
      showToast(
        tr(
          `Exported ${res?.row_count ?? 0} rows${notes.length ? ` (${notes.join(' · ')})` : ''}`,
          `已导出 ${res?.row_count ?? 0} 条记录${notes.length ? `（${notes.join(' · ')}）` : ''}`
        )
      );
    } catch (e: any) {
      showToast(tr(`CSV export error: ${e?.message || e}`, `CSV 导出失败：${e?.message || e}`));
    } finally {
      endPending();
    }
  };

  // Merge state.transactions, state.to_review, and serverTxData for unified ID lookups
  const allKnownTxs = useMemo(() => {
    if (!state) return [];
    const byId = new Map<string, Transaction>();
    for (const t of state.to_review) byId.set(t.id, t);
    for (const t of state.transactions) byId.set(t.id, t);
    if (serverTxData) {
      for (const t of serverTxData.transactions) byId.set(t.id, t);
    }
    return [...byId.values()];
  }, [state, serverTxData]);

  const selectedTx = useMemo(() => {
    if (!selectedTxId) return null;
    return allKnownTxs.find(t => t.id === selectedTxId) || null;
  }, [allKnownTxs, selectedTxId]);

  const selectedTxs = useMemo(() => {
    if (selectedTxIds.length === 0) return [];
    const idSet = new Set(selectedTxIds);
    return allKnownTxs.filter(t => idSet.has(t.id));
  }, [allKnownTxs, selectedTxIds]);

  // Derive live modal/drawer objects by ID from state so open dialogs reflect fresh mutations/refreshes
  const liveTrendCat = useMemo(() => {
    if (!trendCat) return null;
    return state?.category_budgets.find(c => c.id === trendCat.id) ?? trendCat;
  }, [state, trendCat]);

  const liveEditingCat = useMemo(() => {
    if (!editingCat) return null;
    return state?.category_budgets.find(c => c.id === editingCat.id) ?? editingCat;
  }, [state, editingCat]);

  const liveEditingRule = useMemo(() => {
    if (!editingRule) return null;
    return state?.rules.find(r => r.id === editingRule.id) ?? editingRule;
  }, [state, editingRule]);

  const liveEditingAcct = useMemo(() => {
    if (!editingAcct) return null;
    return (
      state?.accounts.find(a => a.id === editingAcct.id) ??
      state?.hidden_accounts?.find(a => a.id === editingAcct.id) ??
      editingAcct
    );
  }, [state, editingAcct]);

  const liveHistoryAcct = useMemo(() => {
    if (!historyAcct) return null;
    return (
      state?.accounts.find(a => a.id === historyAcct.id) ??
      state?.hidden_accounts?.find(a => a.id === historyAcct.id) ??
      historyAcct
    );
  }, [state, historyAcct]);

  const buildSelectionContext = (txList: Transaction[], snippet: string | null) => {
    const parts: string[] = [];
    if (txList.length > 0) {
      parts.push(`[Copilot Money Selected Transactions (${txList.length})]`);
      for (const t of txList) {
        parts.push(
          `- id=${t.id} | date=${t.date} | merchant="${t.merchant}" (raw="${t.raw_merchant}") | amount=${fmtMoney(t.amount)} | account="${fmtAccountLabel(t.account_name, t.account_mask)}" | category="${t.category_id}" (${t.category?.name || ''}) | tx_type="${t.tx_type}" | pending=${t.pending}`
        );
      }
      const cur = periodStateRef.current;
      const periodHint = cur.month === 'custom' && cur.appliedCustomStart && cur.appliedCustomEnd
        ? `({ month: "custom", start_date: "${cur.appliedCustomStart}", end_date: "${cur.appliedCustomEnd}" })`
        : cur.month
          ? `({ month: "${cur.month}" })`
          : '({})';
      parts.push(`Note: To fix categories/merchants use recategorize_transaction / add_categorization_rule on these exact IDs, then call open_copilot_dashboard${periodHint} to refresh the panel.`);
    }
    if (snippet) {
      parts.push(`[Copilot Money Highlighted Text]: "${snippet}"`);
    }
    return parts.join('\n');
  };

  // Sync host model context ONLY when selection or attached snippet changes (never on tab/month switches!)
  useEffect(() => {
    if (!hasLoadedInitialRef.current) return;
    const ctx = buildSelectionContext(selectedTxs, attachedText);
    if (ctx === lastSyncedCtxRef.current) return;
    lastSyncedCtxRef.current = ctx;
    if (ctx) bridge.attachContext(ctx).catch(() => {});
    else bridge.clearContext().catch(() => {});
  }, [selectedTxs, attachedText, caps.canUpdateContext]);

  const toggleSelectTx = (txId: string) => {
    setSelectedTxIds(prev => (prev.includes(txId) ? prev.filter(id => id !== txId) : [...prev, txId]));
  };

  const clearSelectedTxs = () => {
    setSelectedTxIds([]);
  };

  const setSnippetContext = (snippet: string | null, focusBar = false) => {
    if (snippet) {
      // Close any open modal/drawer so CommandBar is never buried behind .overlay (z-index: 60)
      closeAllOverlays();
    }
    setAttachedText(snippet);
    if (focusBar) setCmdFocusNonce(n => n + 1);
  };

  const sendCommandMessage = async (userPrompt: string) => {
    const ctx = buildSelectionContext(selectedTxs, attachedText);
    let contextAttached = false;
    if (ctx && caps.canUpdateContext) {
      if (ctx !== lastSyncedCtxRef.current) {
        contextAttached = await bridge.attachContext(ctx);
        if (contextAttached) lastSyncedCtxRef.current = ctx;
      } else {
        contextAttached = true;
      }
    }
    // Avoid duplicating the multi-line selection block into visible ui/message when updateModelContext already carries it
    const fullPrompt = ctx && (!caps.canMessage || !contextAttached)
      ? `${userPrompt}\n\n${ctx}`
      : userPrompt;
    await askAgent(fullPrompt);
    if (selectedTxIds.length > 0) setSelectedTxIds([]);
    if (attachedText) setAttachedText(null);
  };

  // Server-backed query parameters & key
  const hasActiveTxFilters = Boolean(
    search.trim() ||
    txTypeFilter !== 'all' ||
    catFilter !== 'all' ||
    acctFilter !== 'all' ||
    tagFilter !== 'all'
  );
  // Gate server query on state matching the active selected period so period transitions don't fire stale queries
  const statePeriodMatches = Boolean(
    state &&
    (!month ||
      (month === 'custom'
        ? state.selected_month === 'custom' &&
          (!appliedCustomStart || state.custom_start === appliedCustomStart) &&
          (!appliedCustomEnd || state.custom_end === appliedCustomEnd)
        : state.selected_month === month))
  );
  const needsServerTxQuery = Boolean(
    state &&
    statePeriodMatches &&
    tab === 'transactions' &&
    (txTypeFilter === 'excluded' || (Boolean(state.summary.transactions_truncated) && hasActiveTxFilters))
  );
  const txQueryKey = JSON.stringify({
    month,
    start: month === 'custom' ? appliedCustomStart : '',
    end: month === 'custom' ? appliedCustomEnd : '',
    search: search.trim(),
    txTypeFilter,
    catFilter,
    acctFilter,
    tagFilter,
  });

  const buildTxQueryParams = (offset = 0, limit = 200): QueryTransactionsParams => {
    const params: QueryTransactionsParams = {
      ...(month === 'custom' && appliedCustomStart && appliedCustomEnd
        ? { month: 'custom', start_date: appliedCustomStart, end_date: appliedCustomEnd }
        : month
          ? { month }
          : {}),
      limit,
      offset,
    };
    if (search.trim()) params.search = search.trim();
    if (catFilter !== 'all') params.category_id = catFilter;
    if (acctFilter !== 'all') params.account_id = acctFilter;
    if (tagFilter !== 'all') params.tag = tagFilter;
    if (txTypeFilter === 'excluded') {
      params.excluded = true;
    } else if (txTypeFilter === 'unreviewed') {
      params.review_filter = 'unreviewed';
    } else if (txTypeFilter !== 'all') {
      params.tx_type = txTypeFilter;
    }
    return params;
  };

  // Chunked paged fetch preserving >500 loaded rows across mutation refreshes
  const fetchPagedTransactions = async (desiredCount: number, seq: number) => {
    const wanted = Math.max(200, desiredCount);
    const merged: Transaction[] = [];
    const seen = new Set<string>();
    let offset = 0;
    let totalCount = 0;
    let netSpending = 0;
    let hasMore = false;

    while (merged.length < wanted) {
      if (seq !== txQuerySeqRef.current) return null;
      const chunkLimit = Math.min(500, wanted - merged.length);
      const res = await bridge.queryTransactions(buildTxQueryParams(offset, chunkLimit));
      if (seq !== txQuerySeqRef.current) return null;
      totalCount = res.total_count;
      netSpending = res.net_spending;
      hasMore = res.has_more;
      let added = 0;
      for (const tx of res.transactions) {
        if (!seen.has(tx.id)) {
          seen.add(tx.id);
          merged.push(tx);
          added += 1;
        }
      }
      if (!res.has_more || res.transactions.length === 0 || added === 0) break;
      offset += res.transactions.length;
    }

    return {
      transactions: merged,
      totalCount,
      netSpending,
      hasMore: hasMore && merged.length < totalCount,
    };
  };

  const serverTxDataRef = useRef<ServerTxState | null>(null);
  serverTxDataRef.current = serverTxData;

  useEffect(() => {
    const existing = serverTxDataRef.current;
    const isRefreshingLoadedSlice =
      !needsServerTxQuery &&
      statePeriodMatches &&
      tab === 'transactions' &&
      Boolean(existing && existing.key === txQueryKey && existing.transactions.length > 0 && txQueryNonce > 0);

    if (!needsServerTxQuery && !isRefreshingLoadedSlice) {
      // Increment sequence on early exit so any in-flight RPC from prior filter/period cannot clobber state
      txQuerySeqRef.current += 1;
      setServerTxData(prev => (prev && prev.key !== txQueryKey ? null : prev));
      setTxQueryLoading(false);
      return;
    }

    const seq = ++txQuerySeqRef.current;
    const delayMs = needsServerTxQuery && search.trim() ? 200 : 0;
    const desiredCount =
      existing && existing.key === txQueryKey && existing.transactions.length > 200
        ? existing.transactions.length
        : 200;
    if (needsServerTxQuery) setTxQueryLoading(true);
    const timer = setTimeout(() => {
      fetchPagedTransactions(desiredCount, seq)
        .then((res) => {
          if (!res || seq !== txQuerySeqRef.current) return;
          setServerTxData({
            key: txQueryKey,
            transactions: res.transactions,
            totalCount: res.totalCount,
            netSpending: res.netSpending,
            hasMore: res.hasMore,
          });
        })
        .catch((e: any) => {
          if (seq === txQuerySeqRef.current && needsServerTxQuery) {
            showToast(tr(`Search error: ${e?.message || e}`, `搜索失败：${e?.message || e}`));
          }
        })
        .finally(() => {
          if (seq === txQuerySeqRef.current) setTxQueryLoading(false);
        });
    }, delayMs);

    return () => clearTimeout(timer);
  }, [needsServerTxQuery, statePeriodMatches, txQueryKey, txQueryNonce, tab]);

  // Filtered client-side transactions for non-truncated periods
  const filteredClientTxs = useMemo(() => {
    if (!state) return [];
    if (txTypeFilter === 'excluded') return [];
    let list = state.transactions;

    if (txTypeFilter === 'unreviewed') list = list.filter(t => !t.reviewed && t.tx_type !== 'investment');
    else if (txTypeFilter !== 'all') list = list.filter(t => t.tx_type === txTypeFilter);

    if (catFilter !== 'all') list = list.filter(t => t.category_id === catFilter);
    if (acctFilter !== 'all') list = list.filter(t => (t.account_id || t.account_name) === acctFilter);
    if (tagFilter !== 'all') list = list.filter(t => (t.tags || []).includes(tagFilter));

    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter(t =>
        t.merchant.toLowerCase().includes(q) ||
        t.raw_merchant.toLowerCase().includes(q) ||
        (t.account_name || '').toLowerCase().includes(q) ||
        (t.account_mask || '').toLowerCase().includes(q) ||
        (t.date || '').toLowerCase().includes(q) ||
        (t.notes || '').toLowerCase().includes(q) ||
        (t.category?.name || '').toLowerCase().includes(q) ||
        catName(t.category || t.category_id).toLowerCase().includes(q) ||
        (t.tags || []).some(tg => tg.toLowerCase().includes(q))
      );
    }
    return list;
  }, [state, txTypeFilter, catFilter, acctFilter, tagFilter, search, lang]);

  const useServerTxResults = Boolean(serverTxData && serverTxData.key === txQueryKey);
  const displayedTxs = useServerTxResults
    ? serverTxData!.transactions
    : needsServerTxQuery && txTypeFilter === 'excluded'
      ? []
      : filteredClientTxs;

  const displayTotalCount = useServerTxResults
    ? serverTxData!.totalCount
    : !hasActiveTxFilters && state?.summary.transactions_truncated
      ? state.summary.transaction_count
      : displayedTxs.length;

  const excludedCatIds = useMemo(() => {
    const set = new Set<string>();
    for (const c of state?.category_budgets || []) {
      if (c.exclude_from_budget || c.is_hidden) set.add(c.id);
    }
    return set;
  }, [state?.category_budgets]);

  const displayNetSpending = useServerTxResults
    ? serverTxData!.netSpending
    : !hasActiveTxFilters && state?.summary.transactions_truncated
      ? state.summary.total_spent
      : displayedTxs
          .filter(
            t =>
              t.tx_type === 'regular' &&
              !t.reimburses_tx_id &&
              (catFilter !== 'all' || !excludedCatIds.has(t.category_id))
          )
          .reduce((a, t) => a + Number(t.net_amount ?? t.amount), 0);

  const hasMoreTxs = useServerTxResults
    ? serverTxData!.hasMore
    : !hasActiveTxFilters && Boolean(state?.summary.transactions_truncated) && displayedTxs.length < (state?.summary.transaction_count ?? 0);

  const handleLoadMoreTxs = async () => {
    if (!state || txLoadingMore || txQueryLoading || !hasMoreTxs) return;
    setTxLoadingMore(true);
    const seq = ++txQuerySeqRef.current;
    const baseList = useServerTxResults ? serverTxData!.transactions : state.transactions;
    const offset = baseList.length;
    try {
      const res = await bridge.queryTransactions(buildTxQueryParams(offset, 200));
      if (seq !== txQuerySeqRef.current) return;
      const seen = new Set(baseList.map(t => t.id));
      const merged = [...baseList];
      for (const tx of res.transactions) {
        if (!seen.has(tx.id)) {
          seen.add(tx.id);
          merged.push(tx);
        }
      }
      setServerTxData({
        key: txQueryKey,
        transactions: merged,
        totalCount: res.total_count,
        netSpending: res.net_spending,
        hasMore: res.has_more && merged.length < res.total_count,
      });
    } catch (e: any) {
      showToast(tr(`Load more error: ${e?.message || e}`, `加载更多失败：${e?.message || e}`));
    } finally {
      setTxLoadingMore(false);
    }
  };

  const groupedTxs = useMemo(() => {
    const groups: { date: string; daySpend: number; items: Transaction[] }[] = [];
    const map = new Map<string, { date: string; daySpend: number; items: Transaction[] }>();
    for (const t of displayedTxs) {
      if (!map.has(t.date)) {
        const g = { date: t.date, daySpend: 0, items: [] };
        map.set(t.date, g);
        groups.push(g);
      }
      const g = map.get(t.date)!;
      g.items.push(t);
      if (t.tx_type === 'regular' && !t.reimburses_tx_id) g.daySpend += Number(t.net_amount ?? t.amount);
    }
    return groups;
  }, [displayedTxs]);

  // Flat list of visible transactions for J/K/R/C keyboard triage
  const activeNavList = useMemo(() => {
    if (tab === 'transactions') return displayedTxs;
    if (tab === 'dashboard' && state) return state.to_review.slice(0, 7);
    return [];
  }, [tab, displayedTxs, state]);

  // Keep focusedTxId anchored to the nearest neighbor whenever focused row is removed
  useEffect(() => {
    const prevIds = prevNavIdsRef.current;
    const nextIds = activeNavList.map(t => t.id);
    if (focusedTxId && !nextIds.includes(focusedTxId)) {
      const prevIdx = prevIds.indexOf(focusedTxId);
      if (nextIds.length === 0) {
        setFocusedTxId(null);
      } else if (prevIdx >= 0) {
        const clamped = Math.min(prevIdx, nextIds.length - 1);
        setFocusedTxId(nextIds[clamped]);
      } else {
        setFocusedTxId(nextIds[0]);
      }
    }
    prevNavIdsRef.current = nextIds;
  }, [activeNavList, focusedTxId]);

  const setTxPending = (id: string, isPending: boolean) => {
    setPendingTxIds(prev => {
      if (isPending) return { ...prev, [id]: true };
      const copy = { ...prev };
      delete copy[id];
      return copy;
    });
  };

  // Optimistic review toggle with functional per-row rollback & per-row pending guard
  const handleReview = async (tx: Transaction, nextReviewed: boolean, toastMsg?: string) => {
    if (!state || pendingTxIds[tx.id]) return;
    setTxPending(tx.id, true);

    // Pre-compute next neighbor if row will disappear from activeNavList so rapid R -> J -> R never skips!
    const willRemoveFromNav = nextReviewed && (tab === 'dashboard' || txTypeFilter === 'unreviewed');
    if (willRemoveFromNav) {
      const idx = activeNavList.findIndex(t => t.id === tx.id);
      if (idx >= 0) {
        const nextNeighbor = activeNavList[idx + 1]?.id ?? activeNavList[idx - 1]?.id ?? null;
        if (focusedTxId === tx.id || focusedTxId === null) {
          setFocusedTxId(nextNeighbor);
        }
      }
    }

    const prevReviewed = tx.reviewed;
    const txNetSpendDelta = tx.tx_type === 'regular' && !tx.reimburses_tx_id ? Number(tx.net_amount ?? tx.amount) : 0;

    // Immediate optimistic update
    setState(cur => {
      if (!cur) return cur;
      const wasInToReview = cur.to_review.some(t => t.id === tx.id);
      const nextTxs = cur.transactions.map(t => (t.id === tx.id ? { ...t, reviewed: nextReviewed } : t));
      let nextToReview = cur.to_review;
      let nextCount = cur.summary.to_review_count;
      if (nextReviewed) {
        nextToReview = cur.to_review.filter(t => t.id !== tx.id);
        if (wasInToReview || !prevReviewed) nextCount = Math.max(0, nextCount - 1);
      } else if (tx.tx_type !== 'investment') {
        if (!wasInToReview) {
          nextToReview = [{ ...tx, reviewed: false }, ...cur.to_review];
          nextCount = nextCount + 1;
        }
      }
      return {
        ...cur,
        transactions: nextTxs,
        to_review: nextToReview,
        summary: { ...cur.summary, to_review_count: nextCount },
      };
    });

    if (serverTxDataRef.current) {
      setServerTxData(cur => {
        if (!cur) return cur;
        if (nextReviewed && txTypeFilter === 'unreviewed') {
          return {
            ...cur,
            transactions: cur.transactions.filter(t => t.id !== tx.id),
            totalCount: Math.max(0, cur.totalCount - 1),
            netSpending: Math.round((cur.netSpending - txNetSpendDelta) * 100) / 100,
          };
        }
        return {
          ...cur,
          transactions: cur.transactions.map(t => (t.id === tx.id ? { ...t, reviewed: nextReviewed } : t)),
        };
      });
    }

    const seq = ++reqSeqRef.current;
    beginPending();
    try {
      const next = await bridge.callTool('app_review_transaction', {
        ...periodArgs(),
        id: tx.id,
        reviewed: nextReviewed,
      });
      if (seq === reqSeqRef.current) {
        setState(next);
        lastRefreshAtRef.current = Date.now();
        if (serverTxDataRef.current) setTxQueryNonce(n => n + 1);
      }
      if (toastMsg) showToast(toastMsg);
    } catch (e: any) {
      // Functional per-row rollback so concurrent mutations on other rows are never clobbered
      setState(cur => {
        if (!cur) return cur;
        const inToReview = cur.to_review.some(t => t.id === tx.id);
        let nextToReview = cur.to_review;
        let nextCount = cur.summary.to_review_count;
        if (!prevReviewed && !inToReview && tx.tx_type !== 'investment') {
          nextToReview = [{ ...tx, reviewed: false }, ...cur.to_review];
          nextCount = nextCount + 1;
        } else if (prevReviewed && inToReview) {
          nextToReview = cur.to_review.filter(t => t.id !== tx.id);
          nextCount = Math.max(0, nextCount - 1);
        }
        return {
          ...cur,
          transactions: cur.transactions.map(t => (t.id === tx.id ? { ...t, reviewed: prevReviewed } : t)),
          to_review: nextToReview,
          summary: { ...cur.summary, to_review_count: nextCount },
        };
      });
      if (serverTxDataRef.current) {
        setServerTxData(cur =>
          cur
            ? {
                ...cur,
                transactions: cur.transactions.map(t => (t.id === tx.id ? { ...t, reviewed: prevReviewed } : t)),
              }
            : cur
        );
        setTxQueryNonce(n => n + 1);
      }
      showToast(tr(`Error: ${e?.message || e}`, `错误：${e?.message || e}`));
    } finally {
      endPending();
      setTxPending(tx.id, false);
    }
  };

  // Optimistic quick categorize with functional per-row rollback & per-row pending guard
  const handleQuickCategorize = async (target: Transaction, cat: CategoryBudget) => {
    if (!state || pendingTxIds[target.id]) return;
    setQuickCatTx(null);
    setTxPending(target.id, true);

    const prevCatId = target.category_id;
    const prevCat = target.category;
    const prevReviewed = target.reviewed;
    const txNetSpendDelta = target.tx_type === 'regular' && !target.reimburses_tx_id ? Number(target.net_amount ?? target.amount) : 0;
    const catSummary = {
      id: cat.id,
      name: cat.name,
      emoji: cat.emoji,
      color: cat.color,
      parent_group: cat.parent_group,
    };

    setState(cur => {
      if (!cur) return cur;
      const wasUnreviewed = !prevReviewed;
      const nextTxs = cur.transactions.map(t =>
        t.id === target.id ? { ...t, category_id: cat.id, category: catSummary, reviewed: true } : t
      );
      const nextToReview = cur.to_review.filter(t => t.id !== target.id);
      return {
        ...cur,
        transactions: nextTxs,
        to_review: nextToReview,
        summary: {
          ...cur.summary,
          to_review_count: wasUnreviewed ? Math.max(0, cur.summary.to_review_count - 1) : cur.summary.to_review_count,
        },
      };
    });

    if (serverTxDataRef.current) {
      setServerTxData(cur => {
        if (!cur) return cur;
        if (txTypeFilter === 'unreviewed' || (catFilter !== 'all' && catFilter !== cat.id)) {
          return {
            ...cur,
            transactions: cur.transactions.filter(t => t.id !== target.id),
            totalCount: Math.max(0, cur.totalCount - 1),
            netSpending: Math.round((cur.netSpending - txNetSpendDelta) * 100) / 100,
          };
        }
        return {
          ...cur,
          transactions: cur.transactions.map(t =>
            t.id === target.id ? { ...t, category_id: cat.id, category: catSummary, reviewed: true } : t
          ),
        };
      });
    }

    const seq = ++reqSeqRef.current;
    beginPending();
    try {
      const next = await bridge.callTool('app_update_transaction', {
        ...periodArgs(),
        id: target.id,
        category_id: cat.id,
        reviewed: true,
      });
      if (seq === reqSeqRef.current) {
        setState(next);
        lastRefreshAtRef.current = Date.now();
        if (serverTxDataRef.current) setTxQueryNonce(n => n + 1);
      }
      showToast(tr(`Moved ${target.merchant} → ${cat.name}`, `已将 ${target.merchant} 归类至 ${catName(cat)}`));
    } catch (e: any) {
      setState(cur => {
        if (!cur) return cur;
        const inToReview = cur.to_review.some(t => t.id === target.id);
        let nextToReview = cur.to_review;
        let nextCount = cur.summary.to_review_count;
        if (!prevReviewed && !inToReview && target.tx_type !== 'investment') {
          nextToReview = [{ ...target, category_id: prevCatId, category: prevCat, reviewed: false }, ...cur.to_review];
          nextCount = nextCount + 1;
        }
        return {
          ...cur,
          transactions: cur.transactions.map(t =>
            t.id === target.id ? { ...t, category_id: prevCatId, category: prevCat, reviewed: prevReviewed } : t
          ),
          to_review: nextToReview,
          summary: { ...cur.summary, to_review_count: nextCount },
        };
      });
      if (serverTxDataRef.current) {
        setServerTxData(cur =>
          cur
            ? {
                ...cur,
                transactions: cur.transactions.map(t =>
                  t.id === target.id ? { ...t, category_id: prevCatId, category: prevCat, reviewed: prevReviewed } : t
                ),
              }
            : cur
        );
        setTxQueryNonce(n => n + 1);
      }
      showToast(tr(`Error: ${e?.message || e}`, `错误：${e?.message || e}`));
    } finally {
      endPending();
      setTxPending(target.id, false);
    }
  };

  // 1-click Restore for Excluded transactions
  const handleRestoreExcludedTx = async (tx: Transaction) => {
    if (!state || pendingTxIds[tx.id]) return;
    setTxPending(tx.id, true);

    if (serverTxDataRef.current) {
      setServerTxData(cur =>
        cur
          ? {
              ...cur,
              transactions: cur.transactions.filter(t => t.id !== tx.id),
              totalCount: Math.max(0, cur.totalCount - 1),
            }
          : cur
      );
    }
    setState(cur =>
      cur
        ? {
            ...cur,
            summary: {
              ...cur.summary,
              excluded_count: Math.max(0, (cur.summary.excluded_count ?? 1) - 1),
            },
          }
        : cur
    );

    const seq = ++reqSeqRef.current;
    beginPending();
    try {
      const next = await bridge.callTool('app_update_transaction', {
        ...periodArgs(),
        id: tx.id,
        excluded: false,
      });
      if (seq === reqSeqRef.current) {
        setState(next);
        lastRefreshAtRef.current = Date.now();
        setTxQueryNonce(n => n + 1);
      }
      showToast(tr(`Restored ${tx.merchant}`, `已恢复 ${tx.merchant}`));
    } catch (e: any) {
      setState(cur =>
        cur
          ? {
              ...cur,
              summary: {
                ...cur.summary,
                excluded_count: (cur.summary.excluded_count ?? 0) + 1,
              },
            }
          : cur
      );
      setTxQueryNonce(n => n + 1);
      showToast(tr(`Error: ${e?.message || e}`, `错误：${e?.message || e}`));
    } finally {
      endPending();
      setTxPending(tx.id, false);
    }
  };

  // Optimistic rollover toggle with functional per-category rollback
  const handleToggleRollover = async (cat: CategoryBudget, enabled: boolean) => {
    if (!state) return;
    const prevEnabled = cat.rollover_enabled;
    setState(cur =>
      cur
        ? {
            ...cur,
            category_budgets: cur.category_budgets.map(c =>
              c.id === cat.id ? { ...c, rollover_enabled: enabled } : c
            ),
          }
        : cur
    );
    const seq = ++reqSeqRef.current;
    beginPending();
    try {
      const next = await bridge.callTool('app_update_budget', {
        ...periodArgs(),
        id: cat.id,
        rollover_enabled: enabled,
      });
      if (seq === reqSeqRef.current) {
        setState(next);
        lastRefreshAtRef.current = Date.now();
      }
      showToast(
        tr(
          `Rollover ${enabled ? 'enabled' : 'disabled'} for ${cat.name}`,
          `已为「${catName(cat)}」${enabled ? '开启' : '关闭'}结转`
        )
      );
    } catch (e: any) {
      setState(cur =>
        cur
          ? {
              ...cur,
              category_budgets: cur.category_budgets.map(c =>
                c.id === cat.id ? { ...c, rollover_enabled: prevEnabled } : c
              ),
            }
          : cur
      );
      showToast(tr(`Error: ${e?.message || e}`, `错误：${e?.message || e}`));
    } finally {
      endPending();
    }
  };

  // Optimistic inline budget save with functional per-category rollback
  const handleInlineBudgetSave = async (cat: CategoryBudget, rawValue: string) => {
    if (!state) return;
    const parsed = Number(rawValue);
    if (!Number.isFinite(parsed) || parsed < 0) {
      showToast(tr('Enter a valid non-negative budget amount', '请输入有效的非负预算金额'));
      return;
    }
    setEditingBudgetId(null);
    const prevFields = {
      monthly_budget: cat.monthly_budget,
      effective_budget: cat.effective_budget,
      left: cat.left,
      pct: cat.pct,
      status: cat.status,
    };
    setState(cur => {
      if (!cur) return cur;
      const isSingle = cur.summary.is_single_month ?? /^\d{4}-\d{2}$/.test(cur.selected_month);
      return {
        ...cur,
        category_budgets: cur.category_budgets.map(c => {
          if (c.id !== cat.id) return c;
          const nextEff = Math.max(0, parsed + (c.rollover_enabled ? c.computed_rollover : 0));
          const nextLeft = Math.round((nextEff - c.spent) * 100) / 100;
          const nextPct = nextEff > 0 ? Math.round((c.spent / nextEff) * 100) : 0;
          const nextStatus: CategoryBudget['status'] = c.exclude_from_budget
            ? 'excluded'
            : !isSingle
              ? 'ok'
              : nextLeft < 0
                ? 'over'
                : nextPct >= 80
                  ? 'warning'
                  : 'ok';
          return {
            ...c,
            monthly_budget: parsed,
            effective_budget: nextEff,
            left: nextLeft,
            pct: nextPct,
            status: nextStatus,
          };
        }),
      };
    });
    const seq = ++reqSeqRef.current;
    beginPending();
    try {
      const next = await bridge.callTool('app_update_budget', {
        ...periodArgs(),
        id: cat.id,
        monthly_budget: parsed,
      });
      if (seq === reqSeqRef.current) {
        setState(next);
        lastRefreshAtRef.current = Date.now();
      }
      showToast(tr(`Updated ${cat.name} budget`, `已更新「${catName(cat)}」预算`));
    } catch (e: any) {
      setState(cur =>
        cur
          ? {
              ...cur,
              category_budgets: cur.category_budgets.map(c =>
                c.id === cat.id ? { ...c, ...prevFields } : c
              ),
            }
          : cur
      );
      showToast(tr(`Error: ${e?.message || e}`, `错误：${e?.message || e}`));
    } finally {
      endPending();
    }
  };

  // Keyboard Rapid Review Shortcuts (J / K / R / C / E / X / N / / / ? / Esc)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const active = document.activeElement as HTMLElement | null;
      const inInput =
        active instanceof HTMLInputElement ||
        active instanceof HTMLTextAreaElement ||
        active instanceof HTMLSelectElement ||
        Boolean(active?.isContentEditable);

      if (e.key === 'Escape') {
        // Respect topmost context menu first (its own Escape handler closes it)
        if (document.querySelector('[role="menu"]')) return;
        if (editingBudgetId) { setEditingBudgetId(null); return; }
        if (quickCatTx) { setQuickCatTx(null); return; }
        if (shortcutsOpen) { setShortcutsOpen(false); return; }
        if (selectedTxId) { setSelectedTxId(null); return; }
        if (importOpen) { setImportOpen(false); return; }
        if (addTxOpen) { setAddTxOpen(false); return; }
        if (receiptModalOpen) { setReceiptModalOpen(false); return; }
        if (insightsOpen) { setInsightsOpen(false); return; }
        if (tagsReportOpen) { setTagsReportOpen(false); return; }
        if (catModalOpen) { setCatModalOpen(false); return; }
        if (ruleModalOpen) { setRuleModalOpen(false); return; }
        if (acctModalOpen) { setAcctModalOpen(false); return; }
        if (historyAcct) { setHistoryAcct(null); return; }
        if (trendCat) { setTrendCat(null); return; }
        return;
      }

      if (inInput) return;

      const appModalBlocking = Boolean(
        selectedTxId || quickCatTx || importOpen || addTxOpen || receiptModalOpen || insightsOpen || tagsReportOpen || catModalOpen || ruleModalOpen || acctModalOpen || historyAcct || trendCat
      );
      const domOverlayOpen = Boolean(document.querySelector('[role="dialog"], [role="menu"]'));

      if (e.key === '?') {
        if (shortcutsOpen) {
          e.preventDefault();
          setShortcutsOpen(false);
          return;
        }
        if (!appModalBlocking && !domOverlayOpen) {
          e.preventDefault();
          setShortcutsOpen(true);
        }
        return;
      }

      if (appModalBlocking || shortcutsOpen || domOverlayOpen) return;

      if (e.key === '/') {
        if (tab === 'transactions') {
          e.preventDefault();
          searchInputRef.current?.focus();
          return;
        }
        if (tab === 'dashboard') {
          e.preventDefault();
          setTab('transactions');
          setPendingSearchFocus(true);
          return;
        }
      }

      if (e.key.toLowerCase() === 'n' && (tab === 'transactions' || tab === 'dashboard')) {
        e.preventDefault();
        setAddTxOpen(true);
        return;
      }

      if (activeNavList.length === 0) return;

      const k = e.key.toLowerCase();
      const currentIdx = focusedTxId ? activeNavList.findIndex(t => t.id === focusedTxId) : -1;
      // Do NOT hijack ArrowUp/ArrowDown scrolling on Dashboard when no row is focused (J/K always work!)
      const allowArrows = tab === 'transactions' || focusedTxId !== null;

      if (k === 'j' || (e.key === 'ArrowDown' && allowArrows)) {
        e.preventDefault();
        const nextIdx = Math.min(activeNavList.length - 1, currentIdx < 0 ? 0 : currentIdx + 1);
        const id = activeNavList[nextIdx]?.id ?? null;
        setFocusedTxId(id);
        if (id) document.querySelector(`[data-tx-id="${id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      } else if (k === 'k' || (e.key === 'ArrowUp' && allowArrows)) {
        e.preventDefault();
        const nextIdx = Math.max(0, currentIdx <= 0 ? 0 : currentIdx - 1);
        const id = activeNavList[nextIdx]?.id ?? null;
        setFocusedTxId(id);
        if (id) document.querySelector(`[data-tx-id="${id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      } else if (k === 'r') {
        const tx = activeNavList[currentIdx >= 0 ? currentIdx : 0];
        if (!tx || tx.excluded) return;
        e.preventDefault();
        handleReview(
          tx,
          !tx.reviewed,
          tx.reviewed
            ? tr(`Unmarked ${tx.merchant}`, `已取消审核 ${tx.merchant}`)
            : tr(`Reviewed ${tx.merchant}`, `已审核 ${tx.merchant}`)
        );
      } else if (k === 'c') {
        const tx = activeNavList[currentIdx >= 0 ? currentIdx : 0];
        if (!tx) return;
        e.preventDefault();
        setQuickCatTx(tx);
      } else if (k === 'e' || e.key === 'Enter') {
        if (e.key === 'Enter') {
          const tag = active?.tagName;
          if (
            tag === 'BUTTON' ||
            tag === 'A' ||
            active?.getAttribute?.('role') === 'button' ||
            active?.isContentEditable
          ) {
            return;
          }
        }
        const tx = activeNavList[currentIdx >= 0 ? currentIdx : 0];
        if (!tx) return;
        e.preventDefault();
        setSelectedTxId(tx.id);
      } else if (k === 'x') {
        const tx = activeNavList[currentIdx >= 0 ? currentIdx : 0];
        if (!tx) return;
        e.preventDefault();
        toggleSelectTx(tx.id);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    tab, activeNavList, focusedTxId, editingBudgetId, quickCatTx, shortcutsOpen, selectedTxId,
    importOpen, addTxOpen, receiptModalOpen, insightsOpen, tagsReportOpen,
    catModalOpen, ruleModalOpen, acctModalOpen, historyAcct, trendCat,
    month, appliedCustomStart, appliedCustomEnd, state, pendingTxIds, txTypeFilter, lang,
  ]);

  // Grouped Categories for Collapsible Category Groups (Item #2)
  const categoryGroups = useMemo(() => {
    if (!state) return [];
    const list = state.category_budgets.filter(c => showHiddenCats || !c.is_hidden);
    const map = new Map<string, { group: string; items: CategoryBudget[]; spent: number; budget: number; effectiveBudget: number }>();
    for (const c of list) {
      const grp = c.parent_group || 'Other';
      if (!map.has(grp)) map.set(grp, { group: grp, items: [], spent: 0, budget: 0, effectiveBudget: 0 });
      const g = map.get(grp)!;
      g.items.push(c);
      if (!c.exclude_from_budget && !c.is_hidden) {
        g.spent += c.spent;
        g.budget += c.monthly_budget;
        g.effectiveBudget += Math.max(0, c.effective_budget);
      }
    }
    return [...map.values()];
  }, [state, showHiddenCats]);

  if (loading || !state) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, height: '100vh', alignItems: 'center', justifyContent: 'center', padding: 24, textAlign: 'center', color: 'var(--text-secondary)' }}>
        <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
          {initError
            ? tr('Copilot Money failed to load', 'Copilot Money 加载失败')
            : tr('Loading Copilot Money ledger...', '正在加载 Copilot Money 本地账本...')}
        </div>
        {initError && (
          <>
            <div style={{ fontSize: 12, color: '#fda4af', maxWidth: 420, wordBreak: 'break-word', fontFamily: 'monospace' }}>
              {initError}
            </div>
            <button
              className="btn btn-primary"
              onClick={() => {
                setLoading(true);
                setInitError(null);
                const retryPromise = bridge.isConnected()
                  ? bridge
                      .callTool('app_get_state', bridge.getPendingToolArgs())
                      .then((next) => ({ state: next, caps: bridge.getCapabilities() }))
                  : bridge.init();
                retryPromise
                  .then(({ state: next, caps: hostCaps }) => {
                    setCaps(hostCaps);
                    if (next) {
                      reqSeqRef.current += 1;
                      applyIncomingState(next, true);
                      setInitError(null);
                    }
                    setLoading(false);
                  })
                  .catch((e) => {
                    setInitError(String(e?.message || e));
                    setLoading(false);
                  });
              }}
            >
              {tr('Retry Load', '重新加载')}
            </button>
          </>
        )}
      </div>
    );
  }

  const s = state.summary;
  const activeAlerts = (state.anomalies || []).filter(a => !a.dismissed);
  const hiddenCatCount = state.category_budgets.filter(c => c.is_hidden).length;
  const hiddenAccounts = state.hidden_accounts || [];
  const existingGroupNames = [...new Set(state.category_budgets.map(c => c.parent_group).filter(Boolean))];
  const accountNameById = Object.fromEntries(
    [...state.accounts, ...hiddenAccounts].map(a => [a.id, `${a.institution} · ${a.name}`])
  );

  const isPeriodScopedTab = PERIOD_SCOPED_TABS.has(tab);
  const isSingleMonth = s.is_single_month ?? /^\d{4}-\d{2}$/.test(state.selected_month || month);
  const isPartialMonth = Boolean(s.is_partial_month ?? s.savings_rate_partial);
  const effectiveLeft = s.left_to_spend_effective ?? s.left_to_spend;
  const baseBudget = s.total_budget;
  const effectiveBudget = s.total_effective_budget;
  const hasRolloverDiff = Math.abs(effectiveBudget - baseBudget) >= 0.01;
  const avgMonthlySpend = s.avg_monthly_spend ?? s.total_spent;
  const periodMonths = s.period_months ?? 1;

  // Align SpendingPaceChart prompt & fallback figures to pace_month (never All-Time / 30d totals!)
  const paceActual = (() => {
    const pts = (state.pace_series || []).filter(p => p.actual !== null);
    if (pts.length > 0) return Number(pts[pts.length - 1].actual ?? 0);
    return isSingleMonth ? s.total_spent : 0;
  })();

  const navItems: { id: TabId; label: string; icon: React.ReactNode; badge?: number }[] = [
    { id: 'dashboard', label: tr('Dashboard', '总览'), icon: <LayoutDashboard size={16} /> },
    { id: 'cashflow', label: tr('Cash Flow', '现金流'), icon: <TrendingUp size={16} /> },
    { id: 'transactions', label: tr('Transactions', '交易明细'), icon: <ArrowLeftRight size={16} />, badge: s.to_review_count > 0 ? s.to_review_count : undefined },
    { id: 'categories', label: tr('Categories', '分类预算'), icon: <PieChart size={16} /> },
    { id: 'recurrings', label: tr('Recurrings', '周期账单'), icon: <Repeat size={16} /> },
    { id: 'investments', label: tr('Investments', '投资组合'), icon: <LineChart size={16} /> },
    { id: 'goals', label: tr('Goals', '储蓄目标'), icon: <Target size={16} />, badge: state.goals.length > 0 ? state.goals.length : undefined },
    { id: 'accounts', label: tr('Accounts', '账户净值'), icon: <Landmark size={16} /> },
  ];

  // Dynamic topbar period pills (exclude top-2 shortcut months from More months… dropdown)
  const topMonths = state.available_months.slice(0, 2);
  const olderMonths = state.available_months.slice(2);
  const periodChoices = [...topMonths, '30d', 'all'];

  // Period-scoped tag counts for Transactions Tag <select>
  const periodTags = state.period_tag_reports ?? state.tag_reports;

  const openCategoryTxs = (catId: string) => {
    setSearch('');
    setAcctFilter('all');
    setTagFilter('all');
    setCatFilter(catId);
    setTxTypeFilter('regular');
    setTab('transactions');
  };

  const clearAllTxFilters = () => {
    setSearch('');
    setTxTypeFilter('all');
    setCatFilter('all');
    setAcctFilter('all');
    setTagFilter('all');
  };

  const accountGroupDefs: { key: AccountGroup; label: string; isLiab: boolean; colorClass: string }[] = [
    { key: 'cash', label: tr('Cash (Checking & Savings)', '现金账户（支票与储蓄）'), isLiab: false, colorClass: 'text-emerald' },
    { key: 'investments', label: tr('Investments & Retirement', '投资与退休账户'), isLiab: false, colorClass: 'text-sky' },
    { key: 'real_estate', label: tr('Real Estate (Manual Assets)', '房产资产（手动）'), isLiab: false, colorClass: 'text-amber' },
    { key: 'vehicles', label: tr('Vehicles (Manual Assets)', '车辆资产（手动）'), isLiab: false, colorClass: 'text-amber' },
    { key: 'other_assets', label: tr('Other Assets', '其他资产'), isLiab: false, colorClass: 'text-amber' },
    { key: 'credit', label: tr('Credit Cards', '信用卡'), isLiab: true, colorClass: 'text-rose' },
    { key: 'loans', label: tr('Loans & Mortgages', '贷款与房贷'), isLiab: true, colorClass: 'text-rose' },
  ];

  const subtitlePeriodPrefix = isPeriodScopedTab
    ? `${fmtMonth(tab === 'recurrings' ? state.pace_month : month, state.custom_start, state.custom_end)} · `
    : '';

  const activePeriodRefreshHint =
    month === 'custom' && appliedCustomStart && appliedCustomEnd
      ? `open_copilot_dashboard({ month: "custom", start_date: "${appliedCustomStart}", end_date: "${appliedCustomEnd}" })`
      : month
        ? `open_copilot_dashboard({ month: "${month}" })`
        : 'open_copilot_dashboard({})';

  return (
    <div className="shell">
      {/* Desktop Sidebar */}
      <aside className="sidebar" aria-label={tr('Primary Navigation', '主导航')}>
        <div className="brand">
          <div className="brand-mark">C</div>
          <div>
            <div className="brand-title">Copilot Money</div>
            <div className="brand-sub">{tr('AGY Local Ledger v2.0', 'AGY 本地账本 v2.0')}</div>
          </div>
        </div>

        {navItems.map(item => (
          <button
            key={item.id}
            type="button"
            className={`nav-item ${tab === item.id ? 'active' : ''}`}
            aria-current={tab === item.id ? 'page' : undefined}
            onClick={() => setTab(item.id)}
          >
            <span className="nav-left">
              {item.icon}
              <span>{item.label}</span>
            </span>
            {item.badge !== undefined && <span className="nav-badge tabular">{item.badge}</span>}
          </button>
        ))}

        <div className="sidebar-footer">
          <button
            type="button"
            className="btn btn-sm"
            style={{ width: '100%', justifyContent: 'space-between' }}
            onClick={() => { setInsightsInitialTab('alerts'); setInsightsOpen(true); }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Bell size={13} /> {tr('Alerts & Digest', '提醒与简报')}
            </span>
            {activeAlerts.length > 0 && <span className="badge badge-rose tabular">{activeAlerts.length}</span>}
          </button>

          {caps.canMessage && (
            <button
              type="button"
              className="btn btn-primary"
              style={{ width: '100%' }}
              onClick={() =>
                askAgent(`Sync my latest finances from ChatGPT.app Finances (move chat into the finance project) + Robinhood Trading MCP + Gmail receipts, refresh my Notion Finance Hub, and update my Copilot Money dashboard via ${activePeriodRefreshHint}.`)
              }
            >
              <RefreshCw size={13} /> {tr('Sync Now (E2E)', '立即同步 (E2E)')}
            </button>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr auto auto', gap: 6 }}>
            <button type="button" className="btn btn-sm" onClick={() => setImportOpen(true)}>
              <Upload size={13} /> {tr('Import', '导入')}
            </button>
            <button
              type="button"
              className="icon-btn lang-btn"
              data-lang={lang}
              onClick={toggleLang}
              aria-label={isZh ? 'Switch to English' : '切换为中文'}
              title={isZh ? 'Switch to English' : '切换为中文'}
            >
              {isZh ? 'EN' : '中文'}
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? tr('Switch to light theme', '切换为浅色主题') : tr('Switch to dark theme', '切换为深色主题')}
              title={theme === 'dark' ? tr('Switch to Light theme', '切换为浅色模式') : tr('Switch to Dark theme', '切换为深色模式')}
            >
              {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
            </button>
          </div>

          {s.notion_hub?.url && caps.canOpenLinks && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ width: '100%', justifyContent: 'flex-start' }}
              onClick={() => { bridge.openExternal(s.notion_hub!.url); }}
            >
              <ExternalLink size={13} /> {tr('Notion Finance Hub', 'Notion 财务中心')}
            </button>
          )}
          <div className="sync-meta" title={`Host caps: ${caps.rawKeys.join(', ') || 'none'}`}>
            v2.0 · {state.as_of} · {caps.canMessage ? tr('Live Chat', '实时对话') : caps.isMcpApp ? tr('Global', '全局视图') : tr('Preview', '本地预览')} · {isZh ? `${s.account_count} 个账户` : `${s.account_count} accts`}
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="main" ref={mainRef}>
        {/* Compact Tab Strip for Side Pane / Mobile (mouse drag, wheel & arrow buttons) */}
        <HorizontalDragStrip
          as="nav"
          className="mobile-nav-wrap"
          scrollClassName="mobile-nav"
          ariaLabel={tr('Compact Navigation', '紧凑导航')}
          activeKey={tab}
        >
          {navItems.map(item => (
            <button
              key={item.id}
              type="button"
              className={`mobile-tab ${tab === item.id ? 'active' : ''}`}
              aria-current={tab === item.id ? 'page' : undefined}
              onClick={() => setTab(item.id)}
            >
              {item.icon}
              <span>{item.label}</span>
              {item.badge !== undefined && <span className="nav-badge tabular">{item.badge}</span>}
            </button>
          ))}
        </HorizontalDragStrip>

        {/* Top Header */}
        <header className="topbar">
          <div className="topbar-title-group">
            <h1 className="page-title">
              {tab === 'dashboard' && tr('Dashboard', '财务总览')}
              {tab === 'cashflow' && tr('Cash Flow & Savings Rate', '现金流与储蓄率')}
              {tab === 'transactions' && tr('Transactions', '交易明细')}
              {tab === 'categories' && tr('Categories, Budgets & Rules', '分类、预算与规则')}
              {tab === 'recurrings' && tr('Recurrings & Bill Calendar', '周期账单与日历')}
              {tab === 'investments' && tr('Investments Panorama', '投资组合全景')}
              {tab === 'goals' && tr('Savings Goals', '储蓄目标')}
              {tab === 'accounts' && tr('Accounts & Net Worth', '账户与净资产')}
            </h1>
            <span className="page-subtitle">
              {subtitlePeriodPrefix}{tr('As of', '截至')} {state.as_of} ·{' '}
              <span className={caps.canMessage ? 'text-emerald' : 'text-amber'}>
                {caps.canMessage
                  ? tr('v2.0 Live Chat', 'v2.0 实时对话')
                  : caps.isMcpApp
                    ? tr('v2.0 Global View', 'v2.0 全局视图')
                    : tr('v2.0 Local Preview', 'v2.0 本地预览')}
              </span>
            </span>
          </div>

          <div className="topbar-actions">
            {isPeriodScopedTab && (
              <>
                <div className="month-pills" role="group" aria-label={tr('Select time period', '选择时间范围')}>
                  {periodChoices.map(p => (
                    <button
                      key={p}
                      type="button"
                      className={`pill-btn ${month === p ? 'active' : ''}`}
                      aria-pressed={month === p}
                      onClick={() => switchMonth(p)}
                    >
                      {fmtMonth(p)}
                    </button>
                  ))}
                  <button
                    type="button"
                    className={`pill-btn ${month === 'custom' ? 'active' : ''}`}
                    aria-pressed={month === 'custom'}
                    aria-expanded={showCustomRange}
                    onClick={() => {
                      setShowCustomRange(v => {
                        const nextOpen = !v;
                        if (nextOpen) {
                          if (!draftCustomStart) setDraftCustomStart(appliedCustomStart || state.rolling_30d_start || state.as_of);
                          if (!draftCustomEnd) setDraftCustomEnd(appliedCustomEnd || state.as_of);
                        }
                        return nextOpen;
                      });
                    }}
                    title={tr('Custom date range', '自定义日期范围')}
                  >
                    <CalendarRange size={12} style={{ verticalAlign: -1 }} /> {tr('Custom', '自定义')}
                  </button>
                </div>

                {olderMonths.length > 0 && (
                  <select
                    className="select"
                    style={{ padding: '5px 9px', fontSize: 12 }}
                    aria-label={tr('Jump to historical month', '跳转至历史月份')}
                    value={olderMonths.includes(month) ? month : ''}
                    onChange={(e) => { if (e.target.value) switchMonth(e.target.value); }}
                  >
                    <option value="">{tr('More months…', '更多月份…')}</option>
                    {olderMonths.map(m => (
                      <option key={m} value={m}>{fmtMonth(m)}</option>
                    ))}
                  </select>
                )}
              </>
            )}

            <button
              type="button"
              className="icon-btn"
              onClick={() => setImportOpen(true)}
              aria-label={tr('Import finance data', '导入财务数据')}
              title={tr('Import JSON / CSV', '导入 JSON / CSV')}
            >
              <Upload size={14} />
            </button>

            {s.notion_hub?.url && caps.canOpenLinks && (
              <button
                type="button"
                className="icon-btn"
                onClick={() => { bridge.openExternal(s.notion_hub!.url); }}
                aria-label={tr('Open Notion Finance Hub', '打开 Notion 财务中心')}
                title={tr('Open Notion Finance Hub', '打开 Notion 财务中心')}
              >
                <ExternalLink size={14} />
              </button>
            )}

            <button
              type="button"
              className="icon-btn"
              onClick={() => { setInsightsInitialTab('alerts'); setInsightsOpen(true); }}
              aria-label={tr('Open alerts and digest', '打开提醒与简报')}
              title={tr(`Alerts & Digest (${activeAlerts.length} active)`, `提醒与简报（${activeAlerts.length} 条未读）`)}
              style={{ position: 'relative' }}
            >
              <Bell size={14} />
              {activeAlerts.length > 0 && <span className="notif-dot" />}
            </button>

            <button
              type="button"
              className="icon-btn lang-btn"
              data-lang={lang}
              onClick={toggleLang}
              aria-label={isZh ? 'Switch to English' : '切换为中文'}
              title={isZh ? 'Switch to English' : '切换为中文'}
            >
              {isZh ? 'EN' : '中文'}
            </button>

            <button
              type="button"
              className="icon-btn"
              onClick={toggleTheme}
              aria-label={tr('Toggle Light or Dark theme', '切换浅色或深色主题')}
              title={theme === 'dark' ? tr('Switch to Light mode', '切换为浅色模式') : tr('Switch to Dark mode', '切换为深色模式')}
            >
              {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
            </button>

            <button
              type="button"
              className="icon-btn"
              onClick={() => setShortcutsOpen(true)}
              aria-label={tr('Keyboard shortcuts', '键盘快捷键')}
              title={tr('Keyboard shortcuts (?)', '键盘快捷键 (?)')}
            >
              <Keyboard size={14} />
            </button>

            <button
              type="button"
              className="icon-btn"
              onClick={() => safeRunTool('app_get_state', {}, tr('Refreshed from SQLite', '已从 SQLite 刷新'))}
              disabled={busy}
              aria-label={tr('Refresh ledger', '刷新账本')}
              title={tr('Refresh from SQLite', '从 SQLite 刷新')}
            >
              <RefreshCw size={14} className={busy ? 'spin' : ''} />
            </button>
          </div>
        </header>

        {/* Custom Date Range Picker Bar */}
        {isPeriodScopedTab && showCustomRange && (
          <div className="card" style={{ marginBottom: 14, padding: '10px 14px', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12.5, fontWeight: 650 }}>{tr('Custom Date Range:', '自定义日期范围：')}</span>
            <input
              className="input"
              type="date"
              aria-label={tr('Start date', '开始日期')}
              style={{ width: 146, padding: '5px 8px' }}
              value={draftCustomStart}
              onChange={e => setDraftCustomStart(e.target.value)}
            />
            <span style={{ color: 'var(--text-muted)' }}>→</span>
            <input
              className="input"
              type="date"
              aria-label={tr('End date', '结束日期')}
              style={{ width: 146, padding: '5px 8px' }}
              value={draftCustomEnd}
              onChange={e => setDraftCustomEnd(e.target.value)}
            />
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!draftCustomStart || !draftCustomEnd || draftCustomStart > draftCustomEnd}
              onClick={() => switchMonth('custom', draftCustomStart, draftCustomEnd)}
            >
              {tr('Apply Range', '应用范围')}
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowCustomRange(false)}>{tr('Close', '关闭')}</button>
          </div>
        )}

        {/* ==================== 1. DASHBOARD ==================== */}
        {tab === 'dashboard' && (
          <>
            {/* Proactive Alerts Banner */}
            {activeAlerts.length > 0 && (
              <div
                style={{
                  marginBottom: 14,
                  padding: '10px 14px',
                  borderRadius: 12,
                  background: 'rgba(245, 158, 11, 0.1)',
                  border: '1px solid rgba(245, 158, 11, 0.3)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, minWidth: 0 }}>
                  <AlertTriangle size={15} className="text-amber" style={{ flexShrink: 0 }} />
                  <span>
                    <strong>
                      {isZh
                        ? `${activeAlerts.length} 条智能提醒`
                        : `${activeAlerts.length} proactive alert${activeAlerts.length > 1 ? 's' : ''}`}
                    </strong>:{' '}
                    {activeAlerts[0].title} — {activeAlerts[0].detail}
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="button" className="btn btn-sm" onClick={() => { setInsightsInitialTab('alerts'); setInsightsOpen(true); }}>
                    {tr(`View All (${activeAlerts.length})`, `查看全部 (${activeAlerts.length})`)}
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setInsightsInitialTab('digest'); setInsightsOpen(true); }}>
                    {tr('Digest', '简报')}
                  </button>
                </div>
              </div>
            )}

            <section className="kpi-strip">
              <div
                className="kpi-card"
                role="button"
                tabIndex={0}
                style={{ cursor: 'pointer' }}
                onClick={() => {
                  setSearch('');
                  setCatFilter('all');
                  setAcctFilter('all');
                  setTagFilter('all');
                  setTxTypeFilter('regular');
                  setTab('transactions');
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSearch('');
                    setCatFilter('all');
                    setAcctFilter('all');
                    setTagFilter('all');
                    setTxTypeFilter('regular');
                    setTab('transactions');
                  }
                }}
              >
                <div className="kpi-label">
                  {tr(`Spent (${fmtMonth(month, state.custom_start, state.custom_end)})`, `支出（${fmtMonth(month, state.custom_start, state.custom_end)}）`)}
                </div>
                <div className="kpi-value tabular">{fmtMoney(s.total_spent)}</div>
                <div className="kpi-sub">
                  {isZh
                    ? `不含 ${fmtMoney(s.transfer_volume, true)} 转账${s.excluded_category_spent > 0 ? ` · 不计入预算 ${fmtMoney(s.excluded_category_spent, true)}` : ''} · 查看明细 →`
                    : `Excludes ${fmtMoney(s.transfer_volume, true)} transfers${s.excluded_category_spent > 0 ? ` · ${fmtMoney(s.excluded_category_spent, true)} excl.` : ''} · Spending →`}
                </div>
              </div>

              {isSingleMonth ? (
                <div
                  className="kpi-card"
                  role="button"
                  tabIndex={0}
                  style={{ cursor: 'pointer' }}
                  onClick={() => setTab('categories')}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setTab('categories');
                    }
                  }}
                >
                  <div className="kpi-label">{tr('Left to Spend', '剩余预算')}</div>
                  <div className={`kpi-value tabular ${effectiveLeft >= 0 ? 'text-emerald' : 'text-rose'}`}>
                    {effectiveLeft >= 0 ? fmtMoney(effectiveLeft) : `-${fmtMoney(Math.abs(effectiveLeft))}`}
                  </div>
                  <div className="kpi-sub">
                    {hasRolloverDiff
                      ? tr(
                          `of ${fmtMoney(effectiveBudget)} w/ rollover (${fmtMoney(baseBudget)} base) · Budgets →`,
                          `含结转总预算 ${fmtMoney(effectiveBudget)}（基础 ${fmtMoney(baseBudget)}）· 查看预算 →`
                        )
                      : tr(`of ${fmtMoney(baseBudget)} monthly budget · Budgets →`, `本月预算总额 ${fmtMoney(baseBudget)} · 查看预算 →`)}
                  </div>
                </div>
              ) : (
                <div
                  className="kpi-card"
                  role="button"
                  tabIndex={0}
                  style={{ cursor: 'pointer' }}
                  onClick={() => setTab('categories')}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setTab('categories');
                    }
                  }}
                >
                  <div className="kpi-label">{tr('Avg Monthly Spend', '月均支出')}</div>
                  <div className="kpi-value tabular">{fmtMoney(avgMonthlySpend)}</div>
                  <div className="kpi-sub">
                    {periodMonths > 1
                      ? tr(
                          `Across ${periodMonths} mos · base ${fmtMoney(baseBudget)}/mo · Budgets →`,
                          `共 ${periodMonths} 个月 · 基础预算 ${fmtMoney(baseBudget)}/月 · 查看预算 →`
                        )
                      : tr(
                          `${fmtMonth(month, state.custom_start, state.custom_end)} · base ${fmtMoney(baseBudget)}/mo · Budgets →`,
                          `${fmtMonth(month, state.custom_start, state.custom_end)} · 基础预算 ${fmtMoney(baseBudget)}/月 · 查看预算 →`
                        )}
                  </div>
                </div>
              )}

              <div
                className="kpi-card"
                role="button"
                tabIndex={0}
                style={{ cursor: 'pointer' }}
                onClick={() => setTab('cashflow')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setTab('cashflow');
                  }
                }}
              >
                <div className="kpi-label">
                  <span>{tr('Tracked Income', '已记录收入')}</span>
                  {isPartialMonth ? (
                    <span className="badge badge-amber">{tr('MTD (partial)', '本月进行中')}</span>
                  ) : (
                    <span className={`badge ${s.savings_rate_pct >= 20 ? 'badge-emerald' : 'badge-amber'} tabular`}>
                      {tr(`${s.savings_rate_pct}% saved`, `储蓄率 ${s.savings_rate_pct}%`)}
                    </span>
                  )}
                </div>
                <div className="kpi-value tabular text-sky">{fmtMoney(s.total_income)}</div>
                <div className="kpi-sub">
                  {tr(
                    `Net ${s.net_cash_flow >= 0 ? '+' : ''}${fmtMoney(s.net_cash_flow)} · Cash Flow →`,
                    `净结余 ${s.net_cash_flow >= 0 ? '+' : ''}${fmtMoney(s.net_cash_flow)} · 查看现金流 →`
                  )}
                </div>
              </div>

              <div
                className="kpi-card"
                role="button"
                tabIndex={0}
                style={{ cursor: 'pointer' }}
                onClick={() => {
                  setSearch('');
                  setCatFilter('all');
                  setAcctFilter('all');
                  setTagFilter('all');
                  setTxTypeFilter('unreviewed');
                  setTab('transactions');
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSearch('');
                    setCatFilter('all');
                    setAcctFilter('all');
                    setTagFilter('all');
                    setTxTypeFilter('unreviewed');
                    setTab('transactions');
                  }
                }}
              >
                <div className="kpi-label">
                  <span>{tr('To Review', '待审核')}</span>
                  <span className="badge badge-amber">J/K/R</span>
                </div>
                <div className="kpi-value tabular">{s.to_review_count}</div>
                <div className="kpi-sub">{tr('Click or press J/K/R to triage →', '点击或按 J/K/R 快速过账 →')}</div>
              </div>
            </section>

            <section className="bento-2">
              <SpendingPaceChart
                series={state.pace_series}
                paceMonth={state.pace_month}
                prevMonth={state.prev_month}
                totalSpent={paceActual}
                totalBudget={s.total_budget}
                leftToSpend={Math.round((s.total_budget - paceActual) * 100) / 100}
                paceDelta={s.pace_delta}
                canAskAgent={caps.canMessage}
                onAskAgent={() =>
                  askAgent(
                    isZh
                      ? `分析我 ${fmtMonth(state.pace_month)} 的消费节奏（已支出 ${fmtMoney(paceActual)}，预算 ${fmtMoney(s.total_budget)}），拆解主要增长项和异常消费。`
                      : `Analyze my ${fmtMonth(state.pace_month)} spending pace (${fmtMoney(paceActual)} spent vs ${fmtMoney(s.total_budget)} budget) and break down the top drivers and any unusual charges.`
                  )
                }
              />
              <NetWorthCard
                summary={s}
                snapshots={state.net_worth_snapshots}
                monthlyHistory={state.net_worth_history}
                onOpenAccounts={() => setTab('accounts')}
              />
            </section>

            <section className="bento-equal">
              {/* To Review Queue */}
              <div className="card">
                <div className="card-header">
                  <div>
                    <h2 className="card-title">
                      {tr('To Review', '待审核')} <span className="badge badge-amber tabular">{s.to_review_count}</span>
                    </h2>
                    <div className="card-subtitle">{tr('30-second daily triage — click or use J / K / R / C keys', '每日 30 秒快速过账 — 点击或使用 J / K / R / C 快捷键')}</div>
                  </div>
                  {state.to_review.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={busy}
                      onClick={() =>
                        safeRunTool(
                          'app_review_batch',
                          { ids: state.to_review.slice(0, 8).map(t => t.id) },
                          tr(
                            `Marked ${Math.min(8, state.to_review.length)} transactions reviewed`,
                            `已批量审核 ${Math.min(8, state.to_review.length)} 笔交易`
                          )
                        )
                      }
                    >
                      <CheckCheck size={13} /> {tr(`Mark ${Math.min(8, state.to_review.length)} Reviewed`, `一键审核 ${Math.min(8, state.to_review.length)} 笔`)}
                    </button>
                  )}
                </div>

                {state.to_review.length === 0 ? (
                  <div style={{ padding: '26px 12px', textAlign: 'center', color: 'var(--text-secondary)', fontSize: 13 }}>
                    {tr('🎉 All caught up! Zero transactions waiting for review.', '🎉 全部核对完成！暂无待审核交易。')}
                  </div>
                ) : (
                  <div>
                    {state.to_review.slice(0, 7).map(tx => {
                      const isChecked = selectedTxIds.includes(tx.id);
                      const isFocused = focusedTxId === tx.id;
                      const isRowPending = Boolean(pendingTxIds[tx.id]);
                      return (
                        <div key={tx.id} data-tx-id={tx.id} className={`tx-row ${isChecked ? 'selected' : ''} ${isFocused ? 'kb-focused' : ''}`} onClick={() => setSelectedTxId(tx.id)}>
                          <div className="tx-left">
                            <input
                              type="checkbox"
                              className="tx-check"
                              checked={isChecked}
                              aria-label={tr(`Select ${tx.merchant}`, `选择 ${tx.merchant}`)}
                              onClick={(e) => e.stopPropagation()}
                              onChange={() => toggleSelectTx(tx.id)}
                            />
                            <div className="tx-emoji" style={{ background: `${tx.category?.color || '#64748b'}22` }}>
                              {tx.category?.emoji || '📦'}
                            </div>
                            <div className="tx-meta">
                              <div className="tx-merchant">
                                <span>{tx.merchant}</span>
                                {tx.pending && <span className="badge badge-amber">{tr('Pending', '待入账')}</span>}
                                {tx.receipt_summary && <span className="badge badge-sky">{tr('Receipt', '有小票')}</span>}
                              </div>
                              <div className="tx-sub">
                                {tx.date} · {fmtAccountLabel(tx.account_name, tx.account_mask)}
                              </div>
                            </div>
                          </div>
                          <div className="tx-right">
                            <button
                              type="button"
                              className="cat-pill"
                              style={{ background: `${tx.category?.color || '#64748b'}22`, color: tx.category?.color || '#94a3b8', border: 'none', cursor: 'pointer' }}
                              title={tr('Click to quick-change category (C)', '点击快速修改分类 (C)')}
                              disabled={isRowPending}
                              onClick={(e) => {
                                e.stopPropagation();
                                setQuickCatTx(tx);
                              }}
                            >
                              {catName(tx.category || tx.category_id)}
                            </button>
                            <div className={`tx-amount tabular ${tx.tx_type === 'income' || tx.amount < 0 ? 'text-emerald' : ''}`}>
                              {tx.tx_type === 'income' || tx.amount < 0 ? '+' : ''}{fmtMoney(Math.abs(tx.net_amount ?? tx.amount))}
                            </div>
                            <button
                              type="button"
                              className="review-btn"
                              disabled={isRowPending}
                              aria-label={tr(`Mark ${tx.merchant} reviewed`, `将 ${tx.merchant} 标记为已审核`)}
                              title={tr('Mark reviewed (R)', '标记已审核 (R)')}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleReview(tx, true, tr(`Reviewed ${tx.merchant}`, `已审核 ${tx.merchant}`));
                              }}
                            >
                              <Check size={13} /> {tr('OK', '确认')}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Next Up Recurrings + Top Categories */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div className="card">
                  <div className="card-header">
                    <h2 className="card-title">{tr('Next Up · Recurrings', '近期周期账单')}</h2>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTab('recurrings')}>
                      {tr('Calendar →', '账单日历 →')}
                    </button>
                  </div>
                  {(() => {
                    const nextUp = state.recurrings.filter(r => r.month_status !== 'not_due').slice(0, 5);
                    if (nextUp.length === 0) {
                      return (
                        <div style={{ padding: '18px 8px', textAlign: 'center', color: 'var(--text-muted)', fontSize: 12.5 }}>
                          {tr(`No recurring bills scheduled for ${fmtMonth(state.pace_month)}.`, `${fmtMonth(state.pace_month)} 暂无计划内的周期账单。`)}
                        </div>
                      );
                    }
                    return nextUp.map(r => (
                      <div key={r.id} data-recurring-id={r.id} className="tx-row" style={{ cursor: 'pointer' }} onClick={() => setTab('recurrings')}>
                        <div className="tx-left">
                          <div className="tx-emoji" style={{ background: `${r.category?.color || '#818cf8'}22` }}>
                            {r.category?.emoji || '🔄'}
                          </div>
                          <div className="tx-meta">
                            <div className="tx-merchant">
                              <span>{r.merchant}</span>
                              <span className={`badge ${r.month_status === 'paid' ? 'badge-emerald' : r.month_status === 'overdue' ? 'badge-rose' : r.month_status === 'skipped' ? 'badge-slate' : 'badge-sky'}`}>
                                {statusLabel(r.month_status)}
                              </span>
                            </div>
                            <div className="tx-sub">{tr('Due', '到期')} {r.due_date_in_month} · {freqLabel(r.frequency)}</div>
                          </div>
                        </div>
                        <div className="tx-right">
                          <div className="tx-amount tabular">{fmtMoney(r.expected_amount)}</div>
                        </div>
                      </div>
                    ));
                  })()}
                </div>

                <div className="card">
                  <div className="card-header">
                    <h2 className="card-title">
                      {tr(
                        `Top Categories (${fmtMonth(month, state.custom_start, state.custom_end)})`,
                        `支出排行（${fmtMonth(month, state.custom_start, state.custom_end)}）`
                      )}
                    </h2>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTab('categories')}>
                      {tr('Budgets →', '预算明细 →')}
                    </button>
                  </div>
                  {(() => {
                    const topCats = state.category_budgets
                      .filter(c => !c.is_hidden && c.spent > 0)
                      .sort((a, b) => b.spent - a.spent)
                      .slice(0, 5);
                    if (topCats.length === 0) {
                      return (
                        <div style={{ padding: '18px 8px', textAlign: 'center', color: 'var(--text-muted)', fontSize: 12.5 }}>
                          {tr(
                            `No spending recorded yet for ${fmtMonth(month, state.custom_start, state.custom_end)}.`,
                            `${fmtMonth(month, state.custom_start, state.custom_end)} 暂无支出记录。`
                          )}
                        </div>
                      );
                    }
                    return (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
                        {topCats.map(c => {
                          const isAgg = Boolean(c.is_period_aggregate ?? !isSingleMonth);
                          const sharePct = c.share_pct ?? (s.total_spent > 0 ? Math.round((c.spent / s.total_spent) * 1000) / 10 : 0);
                          return (
                            <div
                              key={c.id}
                              role="button"
                              tabIndex={0}
                              style={{ cursor: 'pointer' }}
                              onClick={() => setTrendCat(c)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  setTrendCat(c);
                                }
                              }}
                            >
                              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, marginBottom: 4, gap: 8 }}>
                                <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                  {c.emoji} <strong>{catName(c)}</strong>
                                </span>
                                <span className="tabular" style={{ flexShrink: 0 }}>
                                  <strong>{fmtMoney(c.spent)}</strong>
                                  {isAgg ? (
                                    <span className="text-muted"> · {sharePct.toFixed(1)}%</span>
                                  ) : (
                                    <span className="text-muted"> / {fmtMoney(c.effective_budget)}</span>
                                  )}
                                </span>
                              </div>
                              <div className="bar-track">
                                <div
                                  className="bar-fill"
                                  style={{
                                    width: `${Math.min(100, isAgg ? sharePct : c.pct)}%`,
                                    background: isAgg
                                      ? c.color
                                      : c.status === 'over'
                                        ? '#f43f5e'
                                        : c.status === 'warning'
                                          ? '#f59e0b'
                                          : c.color,
                                  }}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()}
                </div>
              </div>
            </section>
          </>
        )}

        {/* ==================== 2. CASH FLOW ==================== */}
        {tab === 'cashflow' && (
          <CashFlowView
            monthlyOverview={state.monthly_overview || []}
            onSelectMonth={(ym) => {
              switchMonth(ym);
              setTab('dashboard');
            }}
            onExportCsv={() => handleExportCsv('cashflow')}
          />
        )}

        {/* ==================== 3. TRANSACTIONS ==================== */}
        {tab === 'transactions' && (
          <div className="card">
            <div className="filter-bar">
              <div className="search-wrap">
                <Search size={15} />
                <input
                  ref={searchInputRef}
                  className="input"
                  aria-label={tr('Search transactions', '搜索交易')}
                  placeholder={tr('Search merchant, account, category, #tag, date, or notes (press /)...', '搜索商户、账户、分类、#标签、日期或备注（按 / 聚焦）...')}
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                />
              </div>
              <select className="select" aria-label={tr('Filter by category', '按分类筛选')} value={catFilter} onChange={e => setCatFilter(e.target.value)}>
                <option value="all">{tr('All Categories', '全部分类')}</option>
                {state.category_budgets.filter(c => !c.is_hidden || c.id === catFilter).map(c => (
                  <option key={c.id} value={c.id}>{c.emoji} {catName(c)}</option>
                ))}
              </select>
              <select className="select" aria-label={tr('Filter by account', '按账户筛选')} value={acctFilter} onChange={e => setAcctFilter(e.target.value)}>
                <option value="all">{tr('All Accounts', '全部账户')}</option>
                {state.accounts.map(a => (
                  <option key={a.id} value={a.id}>{a.institution} · {a.name} {a.mask ? `••${a.mask}` : ''}</option>
                ))}
              </select>
              <select className="select" aria-label={tr('Filter by tag', '按标签筛选')} value={tagFilter} onChange={e => applyTagFilter(e.target.value, false)}>
                <option value="all">{tr(`All Tags (${periodTags.length})`, `全部标签 (${periodTags.length})`)}</option>
                {tagFilter !== 'all' && !periodTags.some(tItem => tItem.tag === tagFilter) && (
                  <option value={tagFilter}>#{tagFilter} (0)</option>
                )}
                {periodTags.map(tItem => (
                  <option key={tItem.tag} value={tItem.tag}>#{tItem.tag} ({tItem.tx_count})</option>
                ))}
              </select>
            </div>

            <div className="filter-bar" style={{ justifyContent: 'space-between' }}>
              <div className="month-pills" role="group" aria-label={tr('Filter transactions by type', '按交易类型筛选')}>
                {(['all', 'regular', 'income', 'transfer', 'investment', 'unreviewed', 'excluded'] as const).map(tp => (
                  <button
                    key={tp}
                    type="button"
                    className={`pill-btn ${txTypeFilter === tp ? 'active' : ''}`}
                    aria-pressed={txTypeFilter === tp}
                    onClick={() => setTxTypeFilter(tp)}
                  >
                    {tp === 'all'
                      ? tr('All', '全部')
                      : tp === 'regular'
                        ? tr('Spending', '消费支出')
                        : tp === 'income'
                          ? tr('Income', '收入')
                          : tp === 'transfer'
                            ? tr('Transfers', '内部转账')
                            : tp === 'investment'
                              ? tr('Trades', '投资交易')
                              : tp === 'unreviewed'
                                ? tr('To Review', '待审核')
                                : `${tr('Excluded', '已隐藏')}${(s.excluded_count ?? 0) > 0 ? ` (${s.excluded_count})` : ''}`}
                  </button>
                ))}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => setAddTxOpen(true)} title={tr('Add manual transaction (N)', '手动记一笔 (N)')}>
                  <Plus size={13} /> {tr('Add Tx', '记一笔')}
                </button>
                <button type="button" className="btn btn-sm" onClick={() => setReceiptModalOpen(true)}>
                  <Receipt size={13} /> {tr(`Receipts (${state.order_receipts.length})`, `订单小票 (${state.order_receipts.length})`)}
                </button>
                <button type="button" className="btn btn-sm" onClick={() => setTagsReportOpen(true)}>
                  <Tag size={13} /> {tr('Tag Report', '标签统计')}
                </button>
                <button type="button" className="btn btn-sm" onClick={() => handleExportCsv('transactions')}>
                  <Download size={13} /> CSV
                </button>
              </div>
            </div>

            {/* Truncation / Server-Pagination Banner */}
            {(hasMoreTxs || displayTotalCount > displayedTxs.length) && (
              <div
                style={{
                  marginBottom: 10,
                  padding: '8px 12px',
                  borderRadius: 10,
                  background: 'var(--bg-elevated)',
                  border: '1px solid var(--border-subtle)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  flexWrap: 'wrap',
                  fontSize: 12,
                }}
              >
                <span className="tabular" style={{ color: 'var(--text-secondary)' }}>
                  {isZh ? (
                    <>
                      当前显示 <strong style={{ color: 'var(--text-primary)' }}>{displayedTxs.length.toLocaleString()}</strong> /{' '}
                      <strong style={{ color: 'var(--text-primary)' }}>{displayTotalCount.toLocaleString()}</strong> 笔交易
                      {txTypeFilter === 'excluded' ? '（已隐藏）' : ' · 搜索与筛选直接查询 SQLite 全量账本'}
                    </>
                  ) : (
                    <>
                      Showing <strong style={{ color: 'var(--text-primary)' }}>{displayedTxs.length.toLocaleString()}</strong> of{' '}
                      <strong style={{ color: 'var(--text-primary)' }}>{displayTotalCount.toLocaleString()}</strong> transactions
                      {txTypeFilter === 'excluded' ? ' (excluded)' : ' · Search & filters query the full SQLite period'}
                    </>
                  )}
                </span>
                {hasMoreTxs && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={txLoadingMore || txQueryLoading}
                    onClick={handleLoadMoreTxs}
                  >
                    {txLoadingMore
                      ? tr('Loading…', '加载中…')
                      : tr(
                          `Load More (${Math.min(200, Math.max(0, displayTotalCount - displayedTxs.length))})`,
                          `加载更多 (${Math.min(200, Math.max(0, displayTotalCount - displayedTxs.length))})`
                        )}
                  </button>
                )}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, fontSize: 12, color: 'var(--text-secondary)', flexWrap: 'wrap', gap: 6 }}>
              <span className="tabular" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                {displayedTxs.length > 0 && (
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer', color: 'var(--text-primary)' }}>
                    <input
                      type="checkbox"
                      aria-label={tr('Select all visible transactions', '全选当前可见交易')}
                      checked={displayedTxs.length > 0 && displayedTxs.every(t => selectedTxIds.includes(t.id))}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedTxIds(prev => [...new Set([...prev, ...displayedTxs.map(t => t.id)])]);
                        } else {
                          const visSet = new Set(displayedTxs.map(t => t.id));
                          setSelectedTxIds(prev => prev.filter(id => !visSet.has(id)));
                        }
                      }}
                    />
                    <span>{tr('Select All', '全选')}</span>
                  </label>
                )}
                <span>
                  {displayTotalCount > displayedTxs.length
                    ? tr(
                        `${displayedTxs.length.toLocaleString()} of ${displayTotalCount.toLocaleString()} items`,
                        `已显示 ${displayedTxs.length.toLocaleString()} / ${displayTotalCount.toLocaleString()} 笔`
                      )
                    : tr(`${displayTotalCount.toLocaleString()} items`, `共 ${displayTotalCount.toLocaleString()} 笔`)}{' '}
                  · {txTypeFilter === 'excluded' ? tr('Excluded total:', '隐藏金额合计：') : tr('Net spending:', '净支出：')}{' '}
                  <strong style={{ color: 'var(--text-primary)' }}>
                    {fmtMoney(displayNetSpending)}
                  </strong>
                </span>
                {txQueryLoading && <span className="badge badge-sky">{tr('Searching full ledger…', '正在检索全量账本…')}</span>}
                {tagFilter !== 'all' && (
                  <button type="button" className="badge badge-sky" style={{ cursor: 'pointer', border: 'none' }} onClick={() => applyTagFilter('all', false)}>
                    #{tagFilter} ×
                  </button>
                )}
                {hasActiveTxFilters && (
                  <button type="button" className="btn btn-ghost btn-sm" style={{ padding: '2px 7px', fontSize: 11.5 }} onClick={clearAllTxFilters}>
                    <X size={12} /> {tr('Clear Filters', '清空筛选')}
                  </button>
                )}
              </span>
              <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                {tr('Shortcuts:', '快捷键：')} <kbd className="kbd">J</kbd>/<kbd className="kbd">K</kbd> {tr('navigate', '上下移动')} · <kbd className="kbd">R</kbd> {tr('review', '审核')} · <kbd className="kbd">C</kbd> {tr('category', '分类')} · <kbd className="kbd">E</kbd> {tr('edit', '编辑')} · <kbd className="kbd">?</kbd> {tr('help', '帮助')}
              </span>
            </div>

            {groupedTxs.length === 0 ? (
              <div style={{ padding: 36, textAlign: 'center', color: 'var(--text-muted)' }}>
                {txQueryLoading
                  ? tr('Searching transactions across SQLite…', '正在 SQLite 中检索交易…')
                  : txTypeFilter === 'excluded'
                    ? tr('No excluded transactions in this period.', '当前时间段内没有已隐藏交易。')
                    : tr('No matching transactions for this filter.', '没有符合筛选条件的交易记录。')}
              </div>
            ) : (
              <>
                {groupedTxs.map(grp => (
                  <div key={grp.date} className="tx-day-group">
                    <div className="tx-day-header">
                      <span>{fmtDate(grp.date)}</span>
                      {grp.daySpend !== 0 && <span className="tabular">{fmtMoney(grp.daySpend)}</span>}
                    </div>
                    {grp.items.map(tx => {
                      const isChecked = selectedTxIds.includes(tx.id);
                      const isFocused = focusedTxId === tx.id;
                      const isRowPending = Boolean(pendingTxIds[tx.id]);
                      const isExcludedRow = txTypeFilter === 'excluded' || Boolean(tx.excluded);
                      const displayAmt = tx.tx_type === 'regular' && tx.amount > 0 ? Number(tx.net_amount ?? tx.amount) : Math.abs(tx.amount);
                      return (
                        <div
                          key={tx.id}
                          data-tx-id={tx.id}
                          className={`tx-row ${isChecked ? 'selected' : ''} ${isFocused ? 'kb-focused' : ''}`}
                          onClick={() => setSelectedTxId(tx.id)}
                        >
                          <div className="tx-left">
                            <input
                              type="checkbox"
                              className="tx-check"
                              checked={isChecked}
                              aria-label={tr(`Select ${tx.merchant}`, `选择 ${tx.merchant}`)}
                              onClick={(e) => e.stopPropagation()}
                              onChange={() => toggleSelectTx(tx.id)}
                            />
                            <div className="tx-emoji" style={{ background: `${tx.category?.color || '#64748b'}22` }}>
                              {tx.tx_type === 'transfer' ? '🔁' : tx.tx_type === 'income' ? '💵' : tx.tx_type === 'investment' ? '📈' : tx.category?.emoji || '📦'}
                            </div>
                            <div className="tx-meta">
                              <div className="tx-merchant">
                                <span>{tx.merchant}</span>
                                {isExcludedRow && <span className="badge badge-slate">{tr('Excluded', '已隐藏')}</span>}
                                {tx.pending && <span className="badge badge-amber">{tr('Pending', '待入账')}</span>}
                                {tx.tx_type === 'transfer' && <span className="badge badge-slate">{tr('Transfer', '转账')}</span>}
                                {tx.tx_type === 'investment' && <span className="badge badge-sky">{tr('Trade', '交易')}</span>}
                                {tx.is_recurring && <span className="badge badge-sky">{tr('Recurring', '周期')}</span>}
                                {tx.is_manual && <span className="badge badge-slate">{tr('Manual', '手动')}</span>}
                                {tx.reimbursed_total ? <span className="badge badge-emerald">{tr('AA', 'AA抵扣')} -{fmtMoney(tx.reimbursed_total)}</span> : null}
                                {tx.reimburses_tx_id && <span className="badge badge-emerald">{tr('Reimb Offset', '报销抵扣')}</span>}
                                {tx.receipt_summary && <span className="badge badge-sky">{tr('Receipt', '有小票')}</span>}
                              </div>
                              <div className="tx-sub">
                                {fmtAccountLabel(tx.account_name, tx.account_mask)}
                                {tx.notes ? ` · ${tx.notes}` : ''}
                              </div>
                              {(tx.tags || []).length > 0 && (
                                <div className="tx-tags-row">
                                  {(tx.tags || []).map(tg => (
                                    <button
                                      key={tg}
                                      type="button"
                                      className="badge badge-slate"
                                      style={{ cursor: 'pointer', border: 'none' }}
                                      onClick={(e) => { e.stopPropagation(); applyTagFilter(tg, false); }}
                                    >
                                      #{tg}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                          <div className="tx-right">
                            {tx.tx_type === 'regular' && (
                              <button
                                type="button"
                                className="cat-pill"
                                disabled={isRowPending}
                                style={{ background: `${tx.category?.color || '#64748b'}22`, color: tx.category?.color || '#94a3b8', border: 'none', cursor: 'pointer' }}
                                title={tr('Click to quick-change category (C)', '点击快速修改分类 (C)')}
                                onClick={(e) => { e.stopPropagation(); setQuickCatTx(tx); }}
                              >
                                {tx.category?.emoji} {catName(tx.category || tx.category_id)}
                              </button>
                            )}
                            <div style={{ textAlign: 'right' }}>
                              <div className={`tx-amount tabular ${tx.tx_type === 'income' || (tx.tx_type === 'regular' && tx.amount < 0) ? 'text-emerald' : tx.tx_type === 'transfer' ? 'text-muted' : ''}`}>
                                {tx.tx_type === 'income' || tx.amount < 0 ? '+' : ''}{fmtMoney(displayAmt)}
                              </div>
                              {tx.reimbursed_total ? (
                                <div className="tabular" style={{ fontSize: 10.5, color: 'var(--text-muted)', textDecoration: 'line-through' }}>
                                  {fmtMoney(tx.amount)}
                                </div>
                              ) : null}
                            </div>
                            {isExcludedRow ? (
                              <button
                                type="button"
                                className="btn btn-sm btn-primary"
                                disabled={isRowPending}
                                aria-label={tr(`Restore ${tx.merchant}`, `恢复 ${tx.merchant}`)}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleRestoreExcludedTx(tx);
                                }}
                              >
                                <RotateCcw size={12} /> {tr('Restore', '恢复')}
                              </button>
                            ) : (
                              <button
                                type="button"
                                className={`review-btn ${tx.reviewed ? 'done' : ''}`}
                                disabled={isRowPending}
                                aria-label={tx.reviewed ? tr(`Unmark ${tx.merchant} reviewed`, `取消 ${tx.merchant} 已审核标记`) : tr(`Mark ${tx.merchant} reviewed`, `将 ${tx.merchant} 标记为已审核`)}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleReview(tx, !tx.reviewed);
                                }}
                              >
                                <Check size={13} /> {tx.reviewed ? tr('Done', '已核') : tr('OK', '确认')}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ))}

                {hasMoreTxs && (
                  <div style={{ display: 'flex', justifyContent: 'center', paddingTop: 12 }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={txLoadingMore || txQueryLoading}
                      onClick={handleLoadMoreTxs}
                    >
                      {txLoadingMore
                        ? tr('Loading more transactions…', '正在加载更多交易…')
                        : tr(
                            `Load More (${displayedTxs.length.toLocaleString()} of ${displayTotalCount.toLocaleString()} shown)`,
                            `加载更多（已显示 ${displayedTxs.length.toLocaleString()} / ${displayTotalCount.toLocaleString()}）`
                          )}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* ==================== 4. CATEGORIES, BUDGETS & MULTI-CONDITION RULES ==================== */}
        {tab === 'categories' && (
          <>
            <div className="card" style={{ marginBottom: 16 }}>
              <div className="card-header">
                <div>
                  <h2 className="card-title">
                    {tr('Category Groups & Rollover Budgets', '分类分组与结转预算')} · {fmtMonth(month, state.custom_start, state.custom_end)}
                  </h2>
                  <div className="card-subtitle">
                    {isSingleMonth
                      ? tr(
                          `${fmtMoney(s.total_spent)} spent of ${fmtMoney(s.total_budget)} base (${fmtMoney(s.total_effective_budget)} w/ rollover) · Click any category for 6–12m trend`,
                          `已支出 ${fmtMoney(s.total_spent)} / 基础预算 ${fmtMoney(s.total_budget)}（含结转 ${fmtMoney(s.total_effective_budget)}）· 点击任意分类查看 6–12 个月趋势`
                        )
                      : tr(
                          `${fmtMoney(s.total_spent)} period spend (${fmtMoney(avgMonthlySpend)}/mo avg${periodMonths > 1 ? ` across ${periodMonths} mos` : ''}) · Period share view (switch to a single month for rollover budget status)`,
                          `本期支出 ${fmtMoney(s.total_spent)}（月均 ${fmtMoney(avgMonthlySpend)}${periodMonths > 1 ? `，共 ${periodMonths} 个月` : ''}）· 区间占比视图（切换至单月查看结转预算进度）`
                        )}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => { setEditingCat(null); setCatModalOpen(true); }}>
                    <Plus size={13} /> {tr('New Category', '新建分类')}
                  </button>
                  {hiddenCatCount > 0 && (
                    <button type="button" className="btn btn-sm" onClick={() => setShowHiddenCats(v => !v)}>
                      <EyeOff size={13} /> {showHiddenCats ? tr('Hide Hidden', '收起隐藏') : tr(`Hidden (${hiddenCatCount})`, `已隐藏 (${hiddenCatCount})`)}
                    </button>
                  )}
                  <button type="button" className="btn btn-sm" onClick={() => handleExportCsv('budgets')}>
                    <Download size={13} /> CSV
                  </button>
                  {caps.canMessage && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() =>
                        askAgent(
                          isZh
                            ? `帮我审视 ${fmtMonth(month, state.custom_start, state.custom_end)} 的各分类预算与结转余额，指出哪些分类超支了，哪些预算目标建议调整。`
                            : `Review my ${fmtMonth(month, state.custom_start, state.custom_end)} category budgets and rollover balances, and tell me where I overspent or where my targets should be adjusted.`
                        )
                      }
                    >
                      <Sparkles size={13} /> {tr('Optimize', 'AI 优化')}
                    </button>
                  )}
                </div>
              </div>

              {/* Collapsible Category Groups */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                {categoryGroups.map(grp => {
                  const collapsed = Boolean(collapsedCatGroups[grp.group]);
                  const grpPct = grp.effectiveBudget > 0 ? Math.round((grp.spent / grp.effectiveBudget) * 100) : 0;
                  const grpLeft = grp.effectiveBudget - grp.spent;
                  const grpOver = isSingleMonth && grp.effectiveBudget > 0 && grp.spent > grp.effectiveBudget;
                  const grpSharePct = s.total_spent > 0 ? Math.round((grp.spent / s.total_spent) * 1000) / 10 : 0;
                  const toggleGrp = () => setCollapsedCatGroups(prev => ({ ...prev, [grp.group]: !prev[grp.group] }));
                  return (
                    <div
                      key={grp.group}
                      style={{
                        borderRadius: 13,
                        border: '1px solid var(--border-subtle)',
                        background: 'var(--bg-card)',
                        overflow: 'hidden',
                      }}
                    >
                      <div
                        role="button"
                        tabIndex={0}
                        aria-expanded={!collapsed}
                        style={{
                          padding: '12px 14px',
                          background: 'var(--bg-elevated)',
                          cursor: 'pointer',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 7,
                        }}
                        onClick={toggleGrp}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            toggleGrp();
                          }
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 14, fontWeight: 700 }}>
                            {collapsed ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
                            <span>{groupName(grp.group)}</span>
                            <span className="badge badge-slate tabular">{grp.items.length}</span>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            {isSingleMonth ? (
                              <>
                                <span className="tabular" style={{ fontSize: 13 }}>
                                  <strong>{fmtMoney(grp.spent)}</strong>
                                  <span className="text-muted"> / {fmtMoney(grp.effectiveBudget)}</span>
                                </span>
                                <span className={`badge tabular ${grpOver ? 'badge-rose' : grpPct >= 80 ? 'badge-amber' : 'badge-emerald'}`}>
                                  {grpLeft >= 0
                                    ? tr(`${fmtMoney(grpLeft)} left`, `余 ${fmtMoney(grpLeft)}`)
                                    : tr(`${fmtMoney(Math.abs(grpLeft))} over`, `超 ${fmtMoney(Math.abs(grpLeft))}`)}
                                </span>
                              </>
                            ) : (
                              <>
                                <span className="tabular" style={{ fontSize: 13 }}>
                                  <strong>{fmtMoney(grp.spent)}</strong>
                                </span>
                                <span className="badge badge-slate tabular">
                                  {tr(`${grpSharePct.toFixed(1)}% of spend`, `占支出 ${grpSharePct.toFixed(1)}%`)}
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                        <div className="bar-track" style={{ height: 5 }}>
                          <div
                            className="bar-fill"
                            style={{
                              width: `${Math.min(100, isSingleMonth ? grpPct : grpSharePct)}%`,
                              background: !isSingleMonth ? '#38bdf8' : grpOver ? '#f43f5e' : grpPct >= 80 ? '#f59e0b' : '#38bdf8',
                            }}
                          />
                        </div>
                      </div>

                      {!collapsed && (
                        <div style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 9 }}>
                          {grp.items.map(c => {
                            const isEditing = editingBudgetId === c.id;
                            const isAgg = Boolean(c.is_period_aggregate ?? !isSingleMonth);
                            const sharePct = c.share_pct ?? (s.total_spent > 0 ? Math.round((c.spent / s.total_spent) * 1000) / 10 : 0);
                            const barColor = c.exclude_from_budget
                              ? '#64748b'
                              : isAgg
                                ? c.color
                                : c.status === 'over'
                                  ? '#f43f5e'
                                  : c.status === 'warning'
                                    ? '#f59e0b'
                                    : '#10b981';
                            return (
                              <div
                                key={c.id}
                                style={{
                                  padding: '10px 12px',
                                  borderRadius: 10,
                                  background: 'var(--bg-elevated)',
                                  border: '1px solid var(--border-subtle)',
                                  opacity: c.is_hidden ? 0.55 : 1,
                                }}
                              >
                                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 7 }}>
                                  <div
                                    role="button"
                                    tabIndex={0}
                                    style={{ display: 'flex', alignItems: 'center', gap: 9, cursor: 'pointer', minWidth: 0 }}
                                    onClick={() => setTrendCat(c)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter' || e.key === ' ') {
                                        e.preventDefault();
                                        setTrendCat(c);
                                      }
                                    }}
                                  >
                                    <span style={{ fontSize: 18 }}>{c.emoji}</span>
                                    <div>
                                      <div style={{ fontSize: 13.5, fontWeight: 650, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                        <span>{catName(c)}</span>
                                        {c.exclude_from_budget && <span className="badge badge-slate">{tr('Excluded', '不计预算')}</span>}
                                        {c.is_hidden && <span className="badge badge-slate">{tr('Hidden', '已隐藏')}</span>}
                                        {c.rollover_enabled && !c.exclude_from_budget && !isAgg && (
                                          <span className={`badge tabular ${c.computed_rollover >= 0 ? 'badge-emerald' : 'badge-rose'}`} title={tr('Cumulative auto-rollover from previous months', '往月累计自动结转余额')}>
                                            {tr('Roll', '结转')} {c.computed_rollover >= 0 ? '+' : ''}{fmtMoney(c.computed_rollover)}
                                          </span>
                                        )}
                                      </div>
                                      <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                                        {isZh
                                          ? `${c.tx_count} 笔 · 近6月均 ${fmtMoney(c.avg_6m)}/月${c.prev_spent > 0 ? ` · 上月 ${fmtMoney(c.prev_spent)}` : ''}`
                                          : `${c.tx_count} txs · 6m avg ${fmtMoney(c.avg_6m)}/mo${c.prev_spent > 0 ? ` · Prev ${fmtMoney(c.prev_spent)}` : ''}`}
                                      </div>
                                    </div>
                                  </div>

                                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                                    <button type="button" className="btn btn-ghost btn-sm" title={tr('6–12 month trend', '6–12 个月趋势')} onClick={() => setTrendCat(c)}>
                                      <BarChart3 size={13} /> {tr('Trend', '趋势')}
                                    </button>
                                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11.5, color: 'var(--text-secondary)', cursor: 'pointer' }}>
                                      <input
                                        type="checkbox"
                                        checked={c.rollover_enabled}
                                        onChange={e => handleToggleRollover(c, e.target.checked)}
                                      />
                                      {tr('Rollover', '结转')}
                                    </label>

                                    {isEditing ? (
                                      <div style={{ display: 'inline-flex', gap: 5, alignItems: 'center', flexWrap: 'wrap' }}>
                                        <input
                                          className="input tabular"
                                          type="number"
                                          min="0"
                                          step="0.01"
                                          style={{ width: 88, padding: '4px 7px' }}
                                          aria-label={tr(`Monthly budget for ${c.name}`, `${catName(c)} 月度预算`)}
                                          value={editingBudgetVal}
                                          onChange={e => setEditingBudgetVal(e.target.value)}
                                          onKeyDown={(e) => {
                                            if (e.key === 'Enter') {
                                              e.preventDefault();
                                              handleInlineBudgetSave(c, editingBudgetVal);
                                            } else if (e.key === 'Escape') {
                                              e.preventDefault();
                                              e.stopPropagation();
                                              setEditingBudgetId(null);
                                            }
                                          }}
                                          autoFocus
                                        />
                                        <button
                                          className="btn btn-primary btn-sm"
                                          type="button"
                                          onClick={() => handleInlineBudgetSave(c, editingBudgetVal)}
                                        >
                                          {tr('Save', '保存')}
                                        </button>
                                        <button
                                          className="btn btn-ghost btn-sm"
                                          type="button"
                                          onClick={() => setEditingBudgetId(null)}
                                        >
                                          {tr('Cancel', '取消')}
                                        </button>
                                      </div>
                                    ) : (
                                      <button
                                        type="button"
                                        className="btn btn-sm tabular"
                                        title={tr('Click to edit monthly budget', '点击修改月度预算')}
                                        onClick={() => {
                                          setEditingBudgetId(c.id);
                                          setEditingBudgetVal(String(c.monthly_budget));
                                        }}
                                      >
                                        {isAgg
                                          ? `${fmtMoney(c.spent)} · ${fmtMoney(c.monthly_budget)}${tr('/mo', '/月')}`
                                          : `${fmtMoney(c.spent)} / ${fmtMoney(c.effective_budget)}`}
                                      </button>
                                    )}

                                    {!c.exclude_from_budget && (
                                      isAgg ? (
                                        <span className="badge badge-slate tabular">
                                          {tr(`${sharePct.toFixed(1)}% share`, `占比 ${sharePct.toFixed(1)}%`)}
                                        </span>
                                      ) : (
                                        <span className={`badge tabular ${c.status === 'over' ? 'badge-rose' : c.status === 'warning' ? 'badge-amber' : 'badge-emerald'}`}>
                                          {c.left >= 0
                                            ? tr(`${fmtMoney(c.left)} left`, `余 ${fmtMoney(c.left)}`)
                                            : tr(`${fmtMoney(Math.abs(c.left))} over`, `超 ${fmtMoney(Math.abs(c.left))}`)}
                                        </span>
                                      )
                                    )}

                                    <button type="button" className="icon-btn" aria-label={tr(`Edit ${c.name}`, `编辑 ${catName(c)}`)} onClick={() => { setEditingCat(c); setCatModalOpen(true); }}>
                                      <Edit3 size={13} />
                                    </button>
                                  </div>
                                </div>

                                <div className="bar-track">
                                  <div className="bar-fill" style={{ width: `${Math.min(100, isAgg ? sharePct : c.pct)}%`, background: barColor }} />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Multi-Condition Auto-Categorization Rules */}
            {(() => {
              const q = ruleSearch.trim().toLowerCase();
              const matchingRules = q
                ? state.rules.filter(r => {
                    const acctLabel = r.account_id ? (accountNameById[r.account_id] || r.account_id) : '';
                    const catZh = r.category_id ? catName(r.category_id) : '';
                    const hay = `${r.match_pattern || ''} ${r.rename_to || ''} ${r.category_id || ''} ${catZh} ${r.tx_type || ''} ${acctLabel} ${(r.add_tags || []).join(' ')}`.toLowerCase();
                    return hay.includes(q);
                  })
                : state.rules;
              const visibleRules = showAllRules || Boolean(q) ? matchingRules : matchingRules.slice(0, 30);
              return (
                <div className="card">
                  <div className="card-header">
                    <div>
                      <h2 className="card-title"><Wand2 size={15} /> {tr(`Multi-Condition Auto-Rules (${state.rules.length})`, `多条件自动分类规则 (${state.rules.length})`)}</h2>
                      <div className="card-subtitle">{tr('Combine merchant text + amount range + account + direction + auto-tags', '支持组合商户关键词 + 金额范围 + 账户 + 收支方向 + 自动打标签')}</div>
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <button type="button" className="btn btn-sm" onClick={() => safeRunTool('app_reapply_rules', {}, tr('Reapplied all rules to unreviewed transactions', '已对所有待审核交易重新应用规则'))}>
                        <RefreshCw size={12} /> {tr('Reapply All', '重新应用全部')}
                      </button>
                      <button type="button" className="btn btn-primary btn-sm" onClick={() => { setEditingRule(null); setRuleModalOpen(true); }}>
                        <Plus size={13} /> {tr('New Rule', '新建规则')}
                      </button>
                    </div>
                  </div>
                  <div className="filter-bar" style={{ justifyContent: 'space-between', marginBottom: 10 }}>
                    <div className="search-wrap">
                      <Search size={14} />
                      <input
                        className="input"
                        style={{ paddingTop: 6, paddingBottom: 6, fontSize: 12.5 }}
                        aria-label={tr('Search auto-rules', '搜索自动分类规则')}
                        placeholder={tr('Search rules by pattern, rename, category, or tag...', '按关键词、重命名、分类或标签搜索规则...')}
                        value={ruleSearch}
                        onChange={e => setRuleSearch(e.target.value)}
                      />
                    </div>
                    {!q && matchingRules.length > 30 && (
                      <button type="button" className="btn btn-sm" onClick={() => setShowAllRules(v => !v)}>
                        {showAllRules ? tr('Show first 30', '仅显示前 30 条') : tr(`Show all (${matchingRules.length})`, `显示全部 (${matchingRules.length})`)}
                      </button>
                    )}
                  </div>
                  <HorizontalDragStrip
                    scrollClassName="table-wrap"
                    ariaLabel={tr('Multi-condition auto-rules table', '多条件自动分类规则表')}
                    ignoreInteractive
                  >
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>{tr('Conditions', '匹配条件')}</th>
                          <th>{tr('Rename To', '重命名为')}</th>
                          <th>{tr('Type & Category', '类型与分类')}</th>
                          <th>{tr('Tags', '自动标签')}</th>
                          <th className="num">{tr('Actions', '操作')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleRules.length === 0 ? (
                          <tr>
                            <td colSpan={5} style={{ textAlign: 'center', padding: 18, color: 'var(--text-muted)' }}>
                              {q
                                ? isZh
                                  ? <>没有匹配「{ruleSearch}」的规则。</>
                                  : <>No rules matching &ldquo;{ruleSearch}&rdquo;.</>
                                : tr('No categorization rules yet.', '暂无自动分类规则。')}
                            </td>
                          </tr>
                        ) : (
                          visibleRules.map(r => (
                            <tr key={r.id}>
                              <td>
                                <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }}>
                                  {r.match_pattern && <code>{r.match_pattern}</code>}
                                  {r.min_amount != null && <span className="badge badge-slate">≥${r.min_amount}</span>}
                                  {r.max_amount != null && <span className="badge badge-slate">≤${r.max_amount}</span>}
                                  {r.direction && r.direction !== 'any' && (
                                    <span className="badge badge-sky">
                                      {r.direction === 'debit' ? tr('debit', '支出') : r.direction === 'credit' ? tr('credit', '入账') : r.direction}
                                    </span>
                                  )}
                                  {r.account_id && <span className="badge badge-amber">{accountNameById[r.account_id] || r.account_id}</span>}
                                </div>
                              </td>
                              <td>{r.rename_to || '—'}</td>
                              <td>
                                <span className="badge badge-slate">{r.tx_type ? txTypeLabel(r.tx_type) : tr('any', '任意')}</span>{' '}
                                {r.category_id ? catName(r.category_id) : '—'}
                              </td>
                              <td>
                                {(r.add_tags || []).map(tg => <span key={tg} className="badge badge-sky" style={{ marginRight: 4 }}>#{tg}</span>)}
                              </td>
                              <td className="num">
                                <div style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                                  <button type="button" className="icon-btn" aria-label={tr(`Edit rule ${r.match_pattern}`, `编辑规则 ${r.match_pattern}`)} onClick={() => { setEditingRule(r); setRuleModalOpen(true); }}>
                                    <Edit3 size={13} />
                                  </button>
                                  <InlineConfirmButton
                                    ariaLabel={tr(`Delete rule ${r.match_pattern || r.id}`, `删除规则 ${r.match_pattern || r.id}`)}
                                    title={tr('Delete rule', '删除规则')}
                                    icon={<Trash2 size={13} />}
                                    confirmLabel={tr('Delete?', '确认删除？')}
                                    onConfirm={async () => {
                                      await runTool('app_delete_rule', { id: r.id }, tr('Rule deleted', '规则已删除'));
                                    }}
                                  />
                                </div>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </HorizontalDragStrip>
                  {!q && !showAllRules && matchingRules.length > 30 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 10, fontSize: 12, color: 'var(--text-muted)' }}>
                      <span>{tr(`Showing 30 of ${matchingRules.length} rules`, `已显示 30 / ${matchingRules.length} 条规则`)}</span>
                      <button type="button" className="btn btn-sm" onClick={() => setShowAllRules(true)}>
                        {tr(`Show all ${matchingRules.length} rules`, `展开全部 ${matchingRules.length} 条规则`)}
                      </button>
                    </div>
                  )}
                </div>
              );
            })()}
          </>
        )}

        {/* ==================== 5. RECURRINGS ==================== */}
        {tab === 'recurrings' && (
          <RecurringsView
            recurrings={state.recurrings}
            allRecurrings={state.all_recurrings || state.recurrings}
            categories={state.category_budgets}
            paceMonth={state.pace_month}
            canAskAgent={caps.canMessage}
            onCreate={async (p) => { await runTool('app_create_recurring', p, tr('Added recurring bill', '已添加周期账单')); }}
            onUpdate={async (p) => { await runTool('app_update_recurring', p, tr('Updated recurring bill', '已更新周期账单')); }}
            onSkipMonth={async (id, ym, skipped) => {
              await runTool(
                'app_skip_recurring_month',
                { id, target_month: ym, skipped },
                skipped ? tr(`Skipped for ${ym}`, `已跳过 ${ym} 本期账单`) : tr(`Restored for ${ym}`, `已恢复 ${ym} 本期账单`)
              );
            }}
            onToggleActive={async (id, active) => {
              await runTool('app_toggle_recurring', { id, active }, active ? tr('Restored bill', '已恢复账单') : tr('Archived bill', '已归档账单'));
            }}
            onDelete={async (id) => { await runTool('app_delete_recurring', { id }, tr('Deleted recurring bill', '已删除周期账单')); }}
            onAskAgent={askAgent}
          />
        )}

        {/* ==================== 6. INVESTMENTS PANORAMA ==================== */}
        {tab === 'investments' && (
          <InvestmentsView
            investments={state.investments}
            holdings={state.holdings}
            accounts={state.accounts}
            onUpsertHolding={async (p) => { await runTool('app_upsert_holding', p, tr('Saved holding', '持仓已保存')); }}
            onDeleteHolding={async (id) => { await runTool('app_delete_holding', { id }, tr('Removed holding', '持仓已移除')); }}
            onUpdateAccountClass={async (accountId, assetCategory) => {
              await runTool('app_update_account', { id: accountId, asset_category: assetCategory }, tr('Updated account asset class', '已更新账户资产类别'));
            }}
          />
        )}

        {/* ==================== 7. SAVINGS GOALS ==================== */}
        {tab === 'goals' && (
          <GoalsView
            goals={state.goals}
            accounts={state.accounts}
            onCreate={async (p) => { await runTool('app_create_goal', p, tr('Created savings goal', '已创建储蓄目标')); }}
            onUpdate={async (p) => { await runTool('app_update_goal', p, tr('Updated savings goal', '已更新储蓄目标')); }}
            onContribute={async (id, amount) => {
              await runTool('app_contribute_goal', { id, amount }, tr(`Added ${fmtMoney(amount)} to goal`, `已向目标追加 ${fmtMoney(amount)}`));
            }}
            onDelete={async (id) => { await runTool('app_delete_goal', { id }, tr('Deleted goal', '已删除目标')); }}
          />
        )}

        {/* ==================== 8. ACCOUNTS & NET WORTH ==================== */}
        {tab === 'accounts' && (
          <>
            {(() => {
              const totalLiab = s.credit_total + (s.loans_total || 0);
              return (
                <section className="kpi-strip">
                  <div className="kpi-card">
                    <div className="kpi-label">{tr('Net Worth', '净资产')}</div>
                    <div className="kpi-value tabular">{fmtMoney(s.net_worth, true)}</div>
                    <div className="kpi-sub tabular">{fmtMoney(s.net_worth)}</div>
                  </div>
                  <div className="kpi-card">
                    <div className="kpi-label">{tr('Cash & Checking', '现金与支票')}</div>
                    <div className="kpi-value tabular text-emerald">{fmtMoney(s.cash_total)}</div>
                    <div className="kpi-sub">
                      {tr(
                        `${state.accounts.filter(a => a.account_group === 'cash').length} accounts`,
                        `${state.accounts.filter(a => a.account_group === 'cash').length} 个账户`
                      )}
                    </div>
                  </div>
                  <div className="kpi-card">
                    <div className="kpi-label">{tr('Investments & Assets', '投资与其他资产')}</div>
                    <div className="kpi-value tabular text-sky">{fmtMoney(s.investments_total + (s.manual_assets_total || 0), true)}</div>
                    <div className="kpi-sub">
                      {tr('Inv', '投资')} {fmtMoney(s.investments_total, true)}
                      {s.manual_assets_total > 0 ? ` + ${tr('Manual', '手动资产')} ${fmtMoney(s.manual_assets_total, true)}` : ''}
                    </div>
                  </div>
                  <div className="kpi-card">
                    <div className="kpi-label">{tr('Total Liabilities', '总负债')}</div>
                    <div className={`kpi-value tabular ${totalLiab > 0 ? 'text-rose' : totalLiab < 0 ? 'text-emerald' : 'text-muted'}`}>
                      {fmtLiability(totalLiab)}
                    </div>
                    <div className="kpi-sub">
                      {isZh
                        ? `信用卡 ${fmtMoney(s.credit_total, true)}（额度使用 ${s.credit_utilization_pct}%）${s.loans_total > 0 ? ` · 贷款 ${fmtMoney(s.loans_total, true)}` : ''}`
                        : `Cards ${fmtMoney(s.credit_total, true)} (${s.credit_utilization_pct}% util)${s.loans_total > 0 ? ` · Loans ${fmtMoney(s.loans_total, true)}` : ''}`}
                    </div>
                  </div>
                </section>
              );
            })()}

            {/* Long-term Multi-Month Net Worth History Chart */}
            <NetWorthHistoryChart history={state.net_worth_history || []} />

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                {isZh ? (
                  <>点击任意账户查看其<strong>历史余额曲线</strong>，或手动添加房产、车辆及贷款。</>
                ) : (
                  <>Click any account to inspect its <strong>historical balance curve</strong>, or add manual real estate, vehicles &amp; loans.</>
                )}
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {hiddenAccounts.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    aria-expanded={showHiddenAccounts}
                    onClick={() => setShowHiddenAccounts(v => !v)}
                  >
                    <EyeOff size={13} />{' '}
                    {showHiddenAccounts
                      ? tr(`Hide Hidden Accounts (${hiddenAccounts.length})`, `收起隐藏账户 (${hiddenAccounts.length})`)
                      : tr(`Show Hidden Accounts (${hiddenAccounts.length})`, `显示隐藏账户 (${hiddenAccounts.length})`)}
                  </button>
                )}
                <button type="button" className="btn btn-primary btn-sm" onClick={() => { setEditingAcct(null); setAcctModalOpen(true); }}>
                  <Plus size={13} /> {tr('Add Manual Asset / Liability', '添加手动资产 / 负债')}
                </button>
              </div>
            </div>

            {/* Account Groups */}
            {accountGroupDefs.map(def => {
              const list = state.accounts.filter(a => a.account_group === def.key);
              if (list.length === 0 && !['cash', 'investments', 'credit'].includes(def.key)) return null;
              const total = list.reduce((acc, a) => acc + Number(a.balance || 0), 0);
              const collapsed = Boolean(collapsedAcctGroups[def.key]);
              const toggleAcctGrp = () => setCollapsedAcctGroups(prev => ({ ...prev, [def.key]: !prev[def.key] }));
              const totalColor = def.isLiab
                ? (total > 0 ? 'text-rose' : total < 0 ? 'text-emerald' : 'text-muted')
                : def.colorClass;
              return (
                <div key={def.key} className="card" style={{ marginBottom: 14 }}>
                  <div
                    role="button"
                    tabIndex={0}
                    aria-expanded={!collapsed}
                    className="card-header"
                    style={{ marginBottom: collapsed ? 0 : 10, cursor: 'pointer' }}
                    onClick={toggleAcctGrp}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        toggleAcctGrp();
                      }
                    }}
                  >
                    <h2 className="card-title">
                      {collapsed ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
                      {def.label} <span className="badge badge-slate tabular">{list.length}</span>
                    </h2>
                    <div className={`tabular ${totalColor}`} style={{ fontSize: 15.5, fontWeight: 700 }}>
                      {def.isLiab ? fmtLiability(total) : fmtMoney(total)}
                    </div>
                  </div>
                  {!collapsed && (
                    list.length === 0 ? (
                      <div style={{ padding: '14px 8px', textAlign: 'center', color: 'var(--text-muted)', fontSize: 12.5 }}>
                        {isZh ? `暂无已关联的${def.label}。` : `No ${def.label.toLowerCase()} accounts connected yet.`}
                      </div>
                    ) : (
                      list.map(a => {
                        const util = def.key === 'credit' && a.credit_limit ? Math.round((a.balance / a.credit_limit) * 1000) / 10 : null;
                        const amtClass = def.isLiab
                          ? (a.balance > 0 ? 'text-rose' : a.balance < 0 ? 'text-emerald' : 'text-muted')
                          : '';
                        return (
                          <div key={a.id} className="tx-row" onClick={() => setHistoryAcct(a)}>
                            <div className="tx-left">
                              <div className="tx-meta">
                                <div className="tx-merchant">
                                  <span>{a.name}</span>
                                  {a.mask && <span className="badge badge-slate tabular">••{a.mask}</span>}
                                  {a.source === 'merged' && <span className="badge badge-emerald">{tr('Live MCP', 'MCP 实时')}</span>}
                                  {a.is_manual && <span className="badge badge-amber">{tr('Manual', '手动')}</span>}
                                </div>
                                <div className="tx-sub">
                                  {a.institution} · {a.subtype || a.type}
                                  {a.credit_limit
                                    ? isZh
                                      ? ` · 额度 ${fmtMoney(a.credit_limit, true)}（已用 ${util}%）`
                                      : ` · Limit ${fmtMoney(a.credit_limit, true)} (${util}% used)`
                                    : ''}
                                  {a.notes ? ` · ${a.notes}` : ''}
                                </div>
                              </div>
                            </div>
                            <div className="tx-right">
                              {util !== null && (
                                <div style={{ width: 64 }}>
                                  <div className="bar-track">
                                    <div className="bar-fill" style={{ width: `${Math.min(100, Math.max(0, util))}%`, background: util > 30 ? '#f43f5e' : '#38bdf8' }} />
                                  </div>
                                </div>
                              )}
                              <div className={`tx-amount tabular ${amtClass}`}>
                                {def.isLiab ? fmtLiability(a.balance) : fmtMoney(a.balance)}
                              </div>
                              <button
                                type="button"
                                className="icon-btn"
                                aria-label={tr(`Edit ${a.name}`, `编辑 ${a.name}`)}
                                onClick={(e) => { e.stopPropagation(); setEditingAcct(a); setAcctModalOpen(true); }}
                              >
                                <Edit3 size={13} />
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )
                  )}
                </div>
              );
            })}

            {/* Expandable Hidden Accounts Section with 1-Click Restore */}
            {hiddenAccounts.length > 0 && (
              <div className="card" style={{ marginBottom: 14 }}>
                <div
                  role="button"
                  tabIndex={0}
                  aria-expanded={showHiddenAccounts}
                  className="card-header"
                  style={{ marginBottom: showHiddenAccounts ? 10 : 0, cursor: 'pointer' }}
                  onClick={() => setShowHiddenAccounts(v => !v)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setShowHiddenAccounts(v => !v);
                    }
                  }}
                >
                  <h2 className="card-title">
                    {showHiddenAccounts ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                    <EyeOff size={14} /> {tr('Hidden Accounts', '隐藏账户')} <span className="badge badge-slate tabular">{hiddenAccounts.length}</span>
                  </h2>
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{tr('Excluded from Net Worth', '不计入净资产')}</span>
                </div>
                {showHiddenAccounts && hiddenAccounts.map(a => {
                  const isLiab = a.account_group === 'credit' || a.account_group === 'loans';
                  return (
                    <div key={a.id} className="tx-row" style={{ opacity: 0.8 }}>
                      <div className="tx-left">
                        <div className="tx-meta">
                          <div className="tx-merchant">
                            <span>{a.name}</span>
                            {a.mask && <span className="badge badge-slate tabular">••{a.mask}</span>}
                            <span className="badge badge-slate">{tr('Hidden', '已隐藏')}</span>
                          </div>
                          <div className="tx-sub">
                            {a.institution} · {a.subtype || a.type}
                          </div>
                        </div>
                      </div>
                      <div className="tx-right">
                        <div className="tx-amount tabular text-muted">
                          {isLiab ? fmtLiability(a.balance) : fmtMoney(a.balance)}
                        </div>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={busy}
                          aria-label={tr(`Restore ${a.name}`, `恢复 ${a.name}`)}
                          onClick={(e) => {
                            e.stopPropagation();
                            safeRunTool('app_update_account', { id: a.id, is_hidden: false }, tr(`Restored ${a.name}`, `已恢复 ${a.name}`));
                          }}
                        >
                          <RotateCcw size={12} /> {tr('Restore', '恢复')}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Sync History */}
            <div className="card">
              <div className="card-header">
                <h2 className="card-title">{tr('Sync History', '同步记录')}</h2>
                <button type="button" className="btn btn-sm" onClick={() => { setInsightsInitialTab('autosync'); setInsightsOpen(true); }}>
                  {tr('Auto-Sync Settings', '自动同步设置')}
                </button>
              </div>
              <HorizontalDragStrip
                scrollClassName="table-wrap"
                ariaLabel={tr('Sync history table', '同步历史记录表')}
                ignoreInteractive
              >
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>{tr('Source', '数据源')}</th>
                      <th>{tr('When', '同步时间')}</th>
                      <th className="num">{tr('Accounts', '账户数')}</th>
                      <th className="num">{tr('Inserted', '新增交易')}</th>
                      <th className="num">{tr('Deduped', '去重跳过')}</th>
                      <th>{tr('Status', '状态')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {state.sync_runs.length === 0 ? (
                      <tr>
                        <td colSpan={6} style={{ textAlign: 'center', padding: 18, color: 'var(--text-muted)' }}>
                          {tr('No sync runs recorded yet.', '暂无同步记录。')}
                        </td>
                      </tr>
                    ) : (
                      state.sync_runs.map(sr => (
                        <tr key={sr.id}>
                          <td><strong>{sr.source}</strong></td>
                          <td className="tabular">{sr.ran_at.slice(0, 19).replace('T', ' ')}</td>
                          <td className="num tabular">{sr.accounts_upserted}</td>
                          <td className="num tabular">{sr.txs_inserted}</td>
                          <td className="num tabular">{sr.txs_deduped}</td>
                          <td><span className="badge badge-emerald">{sr.checksum_ok ? tr('Verified', '已校验') : tr('Warn', '警告')}</span></td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </HorizontalDragStrip>
            </div>
          </>
        )}
      </main>

      {/* Quick Category Picker Popover for keyboard `C` or clicking category pill */}
      {quickCatTx && (() => {
        const q = quickCatQuery.trim().toLowerCase();
        const visibleCats = state.category_budgets.filter(c => {
          if (c.is_hidden && c.id !== quickCatTx.category_id) return false;
          if (!q) return true;
          return `${c.name} ${catName(c)} ${c.parent_group || ''} ${groupName(c.parent_group)} ${c.id}`.toLowerCase().includes(q);
        });
        return (
          <div className="overlay center" {...quickCatDialog.overlayProps}>
            <div
              ref={quickCatDialog.dialogRef}
              tabIndex={-1}
              className="modal"
              style={{ maxWidth: 440 }}
              onClick={e => e.stopPropagation()}
              role="dialog"
              aria-modal="true"
              aria-label={tr('Quick Change Category', '快速修改分类')}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <h3
                    style={{
                      margin: 0,
                      fontSize: 15,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                    title={quickCatTx.merchant}
                  >
                    {tr('Quick Categorize', '快速分类')} · {quickCatTx.merchant}
                  </h3>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    {quickCatTx.date} · {fmtMoney(quickCatTx.amount)}
                  </div>
                </div>
                <button type="button" className="icon-btn" style={{ flexShrink: 0 }} onClick={() => setQuickCatTx(null)} aria-label={tr('Close', '关闭')}>×</button>
              </div>
              <div className="search-wrap">
                <Search size={14} />
                <input
                  className="input"
                  style={{ paddingTop: 6, paddingBottom: 6, fontSize: 12.5 }}
                  aria-label={tr('Filter categories', '筛选分类')}
                  placeholder={tr('Type to filter categories (Enter picks first)...', '输入关键词筛选分类（回车选中首项）...')}
                  value={quickCatQuery}
                  onChange={e => setQuickCatQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && visibleCats.length > 0) {
                      e.preventDefault();
                      handleQuickCategorize(quickCatTx, visibleCats[0]);
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      setQuickCatTx(null);
                    }
                  }}
                  autoFocus
                />
              </div>
              {visibleCats.length === 0 ? (
                <div style={{ padding: 16, textAlign: 'center', fontSize: 12.5, color: 'var(--text-muted)' }}>
                  {isZh ? <>没有匹配「{quickCatQuery}」的分类。</> : <>No categories matching &ldquo;{quickCatQuery}&rdquo;.</>}
                </div>
              ) : (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, maxHeight: 320, overflowY: 'auto' }}>
                  {visibleCats.map(c => (
                    <button
                      key={c.id}
                      type="button"
                      className={`btn btn-sm ${quickCatTx.category_id === c.id ? 'btn-primary' : ''}`}
                      style={{
                        justifyContent: 'flex-start',
                        minWidth: 0,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                      title={catName(c)}
                      onClick={() => handleQuickCategorize(quickCatTx, c)}
                    >
                      <span style={{ flexShrink: 0 }}>{c.emoji}</span>
                      <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {catName(c)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* Drawers & Modals */}
      <TxDetailDrawer
        tx={selectedTx}
        allTransactions={allKnownTxs}
        receipts={state.order_receipts}
        categories={state.category_budgets}
        canAskAgent={caps.canMessage}
        onClose={() => setSelectedTxId(null)}
        onSave={async (patch) => {
          const isUnsplit = Boolean(
            selectedTx?.split_parent_id &&
            patch.id === selectedTx.split_parent_id &&
            patch.excluded === false
          );
          const msg = isUnsplit
            ? tr('Restored original unsplit transaction', '已撤销拆分并恢复原交易')
            : patch.excluded === true
              ? tr('Transaction hidden (find under Excluded filter)', '交易已隐藏（可在「已隐藏」筛选中找回）')
              : patch.excluded === false
                ? tr('Transaction restored', '交易已恢复')
                : tr('Transaction updated', '交易已更新');
          await runTool('app_update_transaction', patch, msg);
          if (isUnsplit) setSelectedTxId(null);
        }}
        onSplit={async (id, splits) => {
          await runTool('app_split_transaction', { id, splits }, tr('Transaction split saved', '交易拆分已保存'));
        }}
        onSplitFromReceipt={async (receiptId, txId) => {
          await runTool('app_split_from_receipt', { receipt_id: receiptId, tx_id: txId }, tr('Split transaction from order receipt', '已按订单小票拆分交易'));
        }}
        onLinkReimbursement={async (reimbTxId, expenseTxId, amount) => {
          await runTool('app_link_reimbursement', { reimbursement_tx_id: reimbTxId, expense_tx_id: expenseTxId, ...(amount ? { amount } : {}) }, tr('Paired AA reimbursement', '已关联 AA / 报销抵扣'));
        }}
        onUnlinkReimbursement={async (reimbTxId) => {
          await runTool('app_unlink_reimbursement', { reimbursement_tx_id: reimbTxId }, tr('Unlinked reimbursement', '已取消报销关联'));
        }}
        onCreateRule={async (rule) => {
          await runTool('app_add_rule', rule, tr('Auto-categorization rule created', '已创建自动分类规则'));
        }}
        onAskAgent={(tx) =>
          askAgent(
            isZh
              ? `帮我分析这笔交易：${tx.date} ${tx.merchant}（金额 ${fmtMoney(tx.amount)}，账户 ${tx.account_name} ••${tx.account_mask}，分类 ${catName(tx.category || tx.category_id)}），在我的消费习惯中是否正常？`
              : `Tell me about this transaction: ${tx.date} ${tx.merchant} (${fmtMoney(tx.amount)} on ${tx.account_name} ••${tx.account_mask}, category: ${tx.category?.name}). Is it normal for my spending?`
          )
        }
      />

      <AddTransactionModal
        open={addTxOpen}
        defaultDate={state.as_of}
        categories={state.category_budgets}
        accounts={state.accounts}
        onClose={() => setAddTxOpen(false)}
        onCreate={async (payload) => {
          await runTool('app_create_transaction', payload, tr('Manual transaction added', '已添加手动交易'));
        }}
      />

      <CategoryTrendModal
        category={liveTrendCat}
        paceMonth={state.pace_month}
        selectedMonth={month}
        customStart={state.custom_start}
        customEnd={state.custom_end}
        onClose={() => setTrendCat(null)}
        onViewTransactions={openCategoryTxs}
        onSelectMonth={(ym) => {
          const targetCatId = liveTrendCat?.id;
          setTrendCat(null);
          if (!targetCatId) return;
          setSearch('');
          setAcctFilter('all');
          setTagFilter('all');
          setCatFilter(targetCatId);
          setTxTypeFilter('regular');
          setTab('transactions');
          if (month !== ym) {
            switchMonth(ym);
          }
        }}
        onResetRollover={async (catId, startMonth) => {
          await runTool('app_update_category', { id: catId, rollover_start_month: startMonth, rollover_balance: 0 }, tr(`Reset rollover starting ${startMonth}`, `已重置结转起点为 ${startMonth}`));
        }}
      />

      <CategoryEditorModal
        open={catModalOpen}
        editing={liveEditingCat}
        existingGroups={existingGroupNames}
        paceMonth={state.pace_month}
        onClose={() => setCatModalOpen(false)}
        onSave={async (payload, isEdit) => {
          await runTool(
            isEdit ? 'app_update_category' : 'app_create_category',
            payload,
            isEdit ? tr('Category updated', '分类已更新') : tr('Category created', '分类已创建')
          );
        }}
        onDelete={async (id) => {
          await runTool('app_delete_category', { id }, tr('Category deleted & transactions reassigned', '分类已删除，关联交易已重分配'));
        }}
      />

      <RuleEditorModal
        open={ruleModalOpen}
        editing={liveEditingRule}
        categories={state.category_budgets}
        accounts={state.accounts}
        onClose={() => setRuleModalOpen(false)}
        onSave={async (payload, isEdit) => {
          const next = await runTool(isEdit ? 'app_update_rule' : 'app_add_rule', payload);
          const applied = (next.last_action_result as any)?.applied_count ?? 0;
          showToast(
            isEdit
              ? tr(`Rule updated (${applied} txs matched)`, `规则已更新（匹配 ${applied} 笔交易）`)
              : tr(`Rule created & applied to ${applied} txs`, `规则已创建并应用至 ${applied} 笔交易`)
          );
        }}
      />

      <ManualAccountModal
        open={acctModalOpen}
        editing={liveEditingAcct}
        onClose={() => setAcctModalOpen(false)}
        onSave={async (payload, isEdit) => {
          const msg = payload.is_hidden === true
            ? tr('Account hidden (find under Hidden Accounts)', '账户已隐藏（可在「隐藏账户」中找回）')
            : payload.is_hidden === false
              ? tr('Account restored', '账户已恢复')
              : isEdit
                ? tr('Account updated', '账户已更新')
                : tr('Added to Net Worth', '已计入净资产');
          await runTool(isEdit ? 'app_update_account' : 'app_create_account', payload, msg);
        }}
        onDelete={async (id) => {
          await runTool('app_delete_account', { id }, tr('Account removed', '账户已删除'));
        }}
      />

      <AccountHistoryDrawer
        account={liveHistoryAcct}
        onClose={() => setHistoryAcct(null)}
        onEdit={(acct) => {
          setHistoryAcct(null);
          setEditingAcct(acct);
          setAcctModalOpen(true);
        }}
      />

      <ReceiptMatcherModal
        open={receiptModalOpen}
        receipts={state.order_receipts}
        transactions={allKnownTxs}
        canAskAgent={caps.canMessage}
        onClose={() => setReceiptModalOpen(false)}
        onNotify={showToast}
        onImportReceipts={async (content) => {
          const next = await runTool('app_import_receipts', { content });
          const r: any = next.last_action_result;
          showToast(
            r
              ? tr(`Imported ${r.inserted} receipts, auto-matched ${r.matched}`, `已导入 ${r.inserted} 张小票，自动匹配 ${r.matched} 笔`)
              : tr('Receipts imported', '小票已导入')
          );
        }}
        onFetchGmail={async () => {
          if (bridge.isToolBlocked('app_fetch_gmail_receipts')) {
            showToast(tr('Gmail scan is disabled in local dev preview — open in Antigravity MCP App or paste receipt text.', '本地预览模式下已禁用 Gmail 扫描 — 请在 Antigravity MCP App 中打开或手动粘贴订单文本。'));
            return;
          }
          const next = await runTool('app_fetch_gmail_receipts', { days: 30 });
          const r: any = next.last_action_result;
          if (r && r.ok === false) showToast(r.hint || r.error || tr('Gmail CLI unavailable — paste receipt or Ask AGY', 'Gmail CLI 不可用 — 请粘贴订单或向 AGY 提问'));
          else showToast(
            r
              ? tr(`Scanned ${r.emails_scanned ?? 0} Gmail emails · matched ${r.matched ?? 0}`, `已扫描 ${r.emails_scanned ?? 0} 封 Gmail 邮件 · 匹配 ${r.matched ?? 0} 笔`)
              : tr('Gmail scan complete', 'Gmail 扫描完成')
          );
        }}
        onMatchAll={async () => {
          const next = await runTool('app_match_receipts', {});
          const r: any = next.last_action_result;
          showToast(tr(`Fuzzy-matched ${r?.matched ?? 0} order receipts`, `已模糊匹配 ${r?.matched ?? 0} 张订单小票`));
        }}
        onLinkReceipt={async (receiptId, txId) => {
          await runTool('app_link_receipt', { receipt_id: receiptId, tx_id: txId }, tr('Linked receipt to transaction', '已将小票关联至交易'));
        }}
        onSplitFromReceipt={async (receiptId, txId) => {
          await runTool('app_split_from_receipt', { receipt_id: receiptId, tx_id: txId }, tr('Split transaction by receipt line items', '已按小票商品明细拆分交易'));
        }}
        onDeleteReceipt={async (id) => {
          await runTool('app_delete_receipt', { id }, tr('Deleted receipt', '小票已删除'));
        }}
        onAskAgent={askAgent}
      />

      <InsightsModal
        open={insightsOpen}
        initialTab={insightsInitialTab}
        anomalies={state.anomalies}
        autoSyncConfig={state.auto_sync_config}
        month={state.pace_month}
        canAskAgent={caps.canMessage}
        onClose={() => setInsightsOpen(false)}
        onDismissAlert={async (key) => {
          await runTool('app_dismiss_alert', { alert_key: key, dismissed: true }, tr('Alert dismissed', '提醒已忽略'));
        }}
        onRestoreAlerts={async () => {
          await runTool('app_restore_alerts', {}, tr('Restored dismissed alerts', '已恢复被忽略的提醒'));
        }}
        onUpdateAutoSync={async (patch) => {
          await runTool('app_update_auto_sync', patch, tr('Saved auto-sync schedule', '已保存自动同步计划'));
        }}
        onInstallScheduler={async () => {
          if (bridge.isToolBlocked('app_install_scheduler')) {
            showToast(tr('macOS LaunchAgent control is disabled in local dev preview.', '本地预览模式下已禁用 macOS LaunchAgent 控制。'));
            return;
          }
          await runTool('app_install_scheduler', {}, tr('macOS LaunchAgent enabled', 'macOS LaunchAgent 定时任务已开启'));
        }}
        onUninstallScheduler={async () => {
          if (bridge.isToolBlocked('app_uninstall_scheduler')) {
            showToast(tr('macOS LaunchAgent control is disabled in local dev preview.', '本地预览模式下已禁用 macOS LaunchAgent 控制。'));
            return;
          }
          await runTool('app_uninstall_scheduler', {}, tr('macOS LaunchAgent disabled', 'macOS LaunchAgent 定时任务已关闭'));
        }}
        onRunAutoSync={async () => {
          if (bridge.isToolBlocked('app_run_auto_sync')) {
            showToast(tr('Background auto-sync is disabled in local dev preview.', '本地预览模式下已禁用后台自动同步。'));
            return;
          }
          const next = await runTool('app_run_auto_sync', {});
          const r: any = next.last_action_result;
          showToast(r?.notes || tr('Background sync finished', '后台同步已完成'));
        }}
        onAskAgent={askAgent}
        onNotify={showToast}
      />

      <TagsReportModal
        open={tagsReportOpen}
        tags={state.tag_reports}
        onClose={() => setTagsReportOpen(false)}
        onFilterTag={(tag) => {
          setSearch('');
          setTxTypeFilter('all');
          setCatFilter('all');
          setAcctFilter('all');
          setTab('transactions');
          applyTagFilter(tag, true);
        }}
        onExportTagCsv={(tag) => handleExportCsv(tag ? 'transactions' : 'tags', tag)}
      />

      <ShortcutsHelpModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

      <ImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImport={async (content, format, opts) => {
          const next = await runTool('app_import_data', {
            content,
            format,
            ...(opts?.invertSigns ? { invert_signs: true } : {}),
          });
          const r: any = next.last_import_result;
          showToast(
            r
              ? tr(`Imported ${r.inserted ?? 0} new, ${r.deduped ?? 0} deduped`, `已导入 ${r.inserted ?? 0} 笔新交易，去重跳过 ${r.deduped ?? 0} 笔`)
              : tr('Import complete', '导入完成')
          );
        }}
      />

      <SelectionPopover
        enabled={true}
        canMessage={caps.canMessage}
        onLookup={(snippet) => {
          closeAllOverlays();
          askAgent(
            isZh
              ? `在我的 Copilot Money 账本（${fmtMonth(month, state.custom_start, state.custom_end)} · ${tab}）中查找「${snippet}」，说明这是什么商户或扣款（必要时可联网搜索）。`
              : `Look up "${snippet}" in my Copilot Money ledger (${fmtMonth(month, state.custom_start, state.custom_end)} · ${tab}) and explain what merchant or charge this is (search the web if needed).`
          );
        }}
        onAskWithSelection={(snippet) => {
          setSnippetContext(snippet, true);
        }}
        onAttachOnly={(snippet) => {
          setSnippetContext(snippet, false);
          showToast(
            caps.canUpdateContext
              ? tr('Attached selection to AGY chat context', '已将选中内容附加至 AGY 对话上下文')
              : tr('Selection attached to Command Bar', '已将选中内容附加至底部命令栏')
          );
        }}
        onNotify={showToast}
      />

      <ContextMenu
        transactions={allKnownTxs}
        recurrings={state.all_recurrings || state.recurrings}
        canMessage={caps.canMessage}
        onNotify={showToast}
        onLookup={(snippet) => {
          closeAllOverlays();
          askAgent(
            isZh
              ? `在我的 Copilot Money 账本（${fmtMonth(month, state.custom_start, state.custom_end)} · ${tab}）中查找「${snippet}」，说明这是什么商户或扣款（必要时可联网搜索）。`
              : `Look up "${snippet}" in my Copilot Money ledger (${fmtMonth(month, state.custom_start, state.custom_end)} · ${tab}) and explain what merchant or charge this is (search the web if needed).`
          );
        }}
        onAskWithSelection={(snippet) => {
          setSnippetContext(snippet, true);
        }}
        onAttachOnly={(snippet) => {
          setSnippetContext(snippet, false);
          showToast(
            caps.canUpdateContext
              ? tr('Attached selection to AGY chat context', '已将选中内容附加至 AGY 对话上下文')
              : tr('Selection attached to Command Bar', '已将选中内容附加至底部命令栏')
          );
        }}
        onReviewTx={(tx) => {
          if (tx.excluded) {
            handleRestoreExcludedTx(tx);
          } else {
            handleReview(
              tx,
              !tx.reviewed,
              tx.reviewed
                ? tr(`Unmarked ${tx.merchant}`, `已取消审核 ${tx.merchant}`)
                : tr(`Reviewed ${tx.merchant}`, `已审核 ${tx.merchant}`)
            );
          }
        }}
      />

      <CommandBar
        visible={true}
        isLiveChatConnected={caps.canMessage}
        month={month}
        tab={tab}
        selectedTxs={selectedTxs}
        attachedText={attachedText}
        categories={state.category_budgets}
        focusNonce={cmdFocusNonce}
        onClearSelection={clearSelectedTxs}
        onClearAttachedText={() => setSnippetContext(null, false)}
        onSendMessage={sendCommandMessage}
        onBatchReview={async (ids) => {
          await runTool('app_review_batch', { ids }, tr(`Marked ${ids.length} transactions reviewed`, `已批量审核 ${ids.length} 笔交易`));
          clearSelectedTxs();
        }}
        onBatchRecategorize={async (ids, categoryId, createRules) => {
          await runTool(
            'app_recategorize_batch',
            { ids, category_id: categoryId, create_rules: createRules },
            tr(
              `Updated ${ids.length} transactions${createRules ? ' & saved auto-rule' : ''}`,
              `已更新 ${ids.length} 笔交易${createRules ? '并保存自动规则' : ''}`
            )
          );
          clearSelectedTxs();
        }}
      />

      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
