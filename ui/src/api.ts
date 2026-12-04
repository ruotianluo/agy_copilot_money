import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import type {
  DashboardState,
  QueryTransactionsParams,
  QueryTransactionsResult,
  TabId,
} from './types';
import { triggerTextDownload } from './format';

export interface HostCaps {
  isMcpApp: boolean;
  canMessage: boolean;
  canUpdateContext: boolean;
  canOpenLinks: boolean;
  canDownloadFile?: boolean;
  devBlockedTools?: string[];
  rawKeys: string[];
}

export interface AskResult {
  status: 'sent' | 'copied' | 'error';
  detail: string;
}

interface CapturedToolInput {
  month?: string;
  start_date?: string;
  end_date?: string;
  tab?: TabId;
}

const VALID_TABS = new Set<TabId>([
  'dashboard',
  'cashflow',
  'transactions',
  'categories',
  'recurrings',
  'investments',
  'goals',
  'accounts',
]);

class CopilotBridge {
  private static readonly MAX_FAST_IN_FLIGHT = 2;
  private static readonly MAX_SLOW_IN_FLIGHT = 1;
  private static readonly SLOW_TOOLS = new Set([
    'app_fetch_gmail_receipts',
    'app_create_digest_draft',
    'app_install_scheduler',
    'app_uninstall_scheduler',
    'app_run_auto_sync',
  ]);

  private app: App | null = null;
  private isMcp = false;
  private httpConnected = false;
  private initPromise: Promise<{ state: DashboardState | null; caps: HostCaps }> | null = null;
  private caps: HostCaps = {
    isMcpApp: false,
    canMessage: false,
    canUpdateContext: false,
    canOpenLinks: true,
    canDownloadFile: false,
    devBlockedTools: [],
    rawKeys: [],
  };

  private onStateListeners = new Set<(state: DashboardState) => void>();
  private onThemeListeners = new Set<(theme: 'dark' | 'light') => void>();

  // Theme & Host CSS variable coordination (P0-1)
  private hostTheme: 'dark' | 'light' | null = null;
  private hostVars: Record<string, string> | null = null;
  private appliedHostVarKeys = new Set<string>();
  private manualThemeOverride: 'dark' | 'light' | null = null;
  private activeTheme: 'dark' | 'light' = 'dark';

  // Tool input captured before/during init (P0-4)
  private lastToolInput: CapturedToolInput = {};

  // Split concurrency queues: 2 fast slots for instant UI RPCs + 1 slow slot for CLI/OS tools (<= 3 total in-flight)
  private fastInFlight = 0;
  private fastQueue: (() => void)[] = [];
  private slowInFlight = 0;
  private slowQueue: (() => void)[] = [];

  constructor() {
    const saved = this.getStoredTheme();
    if (saved) {
      this.activeTheme = saved;
    } else if (typeof document !== 'undefined') {
      const attr = document.documentElement.getAttribute('data-theme');
      this.activeTheme = attr === 'light' ? 'light' : 'dark';
    }
  }

  private getDevToken(): string {
    if (typeof document === 'undefined') return '';
    return document.querySelector('meta[name="agy-dev-token"]')?.getAttribute('content') || '';
  }

  private devHeaders(extra: Record<string, string> = {}): Record<string, string> {
    const token = this.getDevToken();
    return token ? { ...extra, 'X-AGY-Token': token } : { ...extra };
  }

  private acquireRpcSlot(toolName: string): Promise<'fast' | 'slow'> {
    const lane: 'fast' | 'slow' = CopilotBridge.SLOW_TOOLS.has(toolName) ? 'slow' : 'fast';
    if (lane === 'slow') {
      if (this.slowInFlight < CopilotBridge.MAX_SLOW_IN_FLIGHT) {
        this.slowInFlight += 1;
        return Promise.resolve('slow');
      }
      return new Promise<'slow'>((resolve) => {
        this.slowQueue.push(() => {
          this.slowInFlight += 1;
          resolve('slow');
        });
      });
    }

    if (this.fastInFlight < CopilotBridge.MAX_FAST_IN_FLIGHT) {
      this.fastInFlight += 1;
      return Promise.resolve('fast');
    }
    return new Promise<'fast'>((resolve) => {
      this.fastQueue.push(() => {
        this.fastInFlight += 1;
        resolve('fast');
      });
    });
  }

  private releaseRpcSlot(lane: 'fast' | 'slow') {
    if (lane === 'slow') {
      this.slowInFlight = Math.max(0, this.slowInFlight - 1);
      const next = this.slowQueue.shift();
      if (next) next();
      return;
    }
    this.fastInFlight = Math.max(0, this.fastInFlight - 1);
    const next = this.fastQueue.shift();
    if (next) next();
  }

  private clearHostStyleVars() {
    if (typeof document === 'undefined') return;
    const rootStyle = document.documentElement.style;
    const keysToRemove = new Set<string>(this.appliedHostVarKeys);
    for (let i = 0; i < rootStyle.length; i++) {
      const prop = rootStyle.item(i);
      if (prop && prop.startsWith('--color-')) {
        keysToRemove.add(prop);
      }
    }
    for (const key of keysToRemove) {
      rootStyle.removeProperty(key);
    }
    this.appliedHostVarKeys.clear();
    document.documentElement.setAttribute('data-host-styles', 'false');
  }

  private syncHostStyles(theme: 'dark' | 'light') {
    this.activeTheme = theme;
    if (typeof document === 'undefined') return;
    document.documentElement.setAttribute('data-theme', theme);
    try {
      applyDocumentTheme(theme);
    } catch {
      // ignore if called outside DOM
    }

    if (this.hostVars && this.hostTheme && theme === this.hostTheme) {
      this.clearHostStyleVars();
      applyHostStyleVariables(this.hostVars as Parameters<typeof applyHostStyleVariables>[0]);
      for (const k of Object.keys(this.hostVars)) {
        this.appliedHostVarKeys.add(k);
      }
      document.documentElement.setAttribute('data-host-styles', 'true');
    } else {
      this.clearHostStyleVars();
    }
  }

  private applyHostContext(ctx: any, fromHostEvent = false) {
    if (!ctx) return;
    const nextHostTheme = ctx.theme === 'dark' || ctx.theme === 'light' ? ctx.theme : null;
    const genuineThemeChange = Boolean(fromHostEvent && nextHostTheme && nextHostTheme !== this.hostTheme);
    if (nextHostTheme) {
      this.hostTheme = nextHostTheme;
    }
    if (ctx.styles?.variables && typeof ctx.styles.variables === 'object') {
      this.hostVars = { ...ctx.styles.variables };
    }

    // Reset manual override whenever host delivers a genuine theme change so host theme switches work again
    if (genuineThemeChange) {
      this.manualThemeOverride = null;
      try {
        window.localStorage.removeItem('agy_copilot_theme');
      } catch {
        // ignore when localStorage is blocked by sandbox
      }
    }

    const userPref = this.getStoredTheme();
    const nextTheme: 'dark' | 'light' = userPref ?? this.hostTheme ?? this.activeTheme;
    this.syncHostStyles(nextTheme);

    if (!userPref && this.hostTheme) {
      for (const fn of this.onThemeListeners) {
        fn(this.hostTheme);
      }
    }
  }

  private captureToolInput(params: any) {
    const a = params?.arguments;
    if (!a || typeof a !== 'object') return;
    const captured: CapturedToolInput = {};
    if (typeof a.month === 'string' && a.month.trim()) captured.month = a.month.trim();
    if (typeof a.start_date === 'string' && a.start_date.trim()) captured.start_date = a.start_date.trim();
    if (typeof a.end_date === 'string' && a.end_date.trim()) captured.end_date = a.end_date.trim();
    if (typeof a.tab === 'string' && VALID_TABS.has(a.tab as TabId)) captured.tab = a.tab as TabId;
    this.lastToolInput = { ...this.lastToolInput, ...captured };
  }

  getPendingToolArgs(): Record<string, unknown> {
    const args: Record<string, unknown> = {};
    if (this.lastToolInput.month) args.month = this.lastToolInput.month;
    if (this.lastToolInput.start_date) args.start_date = this.lastToolInput.start_date;
    if (this.lastToolInput.end_date) args.end_date = this.lastToolInput.end_date;
    return args;
  }

  isConnected(): boolean {
    return this.isMcp ? Boolean(this.app) : this.httpConnected;
  }

  init(): Promise<{ state: DashboardState | null; caps: HostCaps }> {
    if (this.initPromise) return this.initPromise;
    const p = this.doInit().catch((err) => {
      this.initPromise = null;
      throw err;
    });
    this.initPromise = p;
    return p;
  }

  private async fetchLocalState(): Promise<{ state: DashboardState; caps: HostCaps }> {
    const res = await fetch('/api/state', { headers: this.devHeaders() });
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const errBody = await res.json();
        if (errBody?.error) detail = errBody.error;
      } catch {
        // ignore JSON parse failure
      }
      throw new Error(`Failed to load local state: ${detail}`);
    }
    const state = (await res.json()) as DashboardState;
    if (!state || !state.summary) {
      throw new Error('Local /api/state returned invalid dashboard payload');
    }
    let devBlockedTools: string[] = Array.isArray(state.dev_blocked_tools)
      ? state.dev_blocked_tools.filter((t): t is string => typeof t === 'string')
      : [];
    if (devBlockedTools.length === 0) {
      try {
        const capsRes = await fetch('/api/caps', { headers: this.devHeaders() });
        if (capsRes.ok) {
          const capsBody = await capsRes.json();
          if (Array.isArray(capsBody?.dev_blocked_tools)) {
            devBlockedTools = capsBody.dev_blocked_tools.filter((t: unknown): t is string => typeof t === 'string');
          }
        }
      } catch {
        // optional endpoint
      }
    }
    this.caps = { ...this.caps, devBlockedTools };
    this.httpConnected = true;
    return { state, caps: this.caps };
  }

  private async doInit(): Promise<{ state: DashboardState | null; caps: HostCaps }> {
    // If MCP App already connected on an earlier attempt and only app_get_state failed, reuse it
    if (this.isMcp && this.app) {
      const state = await this.callTool('app_get_state', this.getPendingToolArgs());
      return { state, caps: this.caps };
    }

    const inIframe = typeof window !== 'undefined' && window.parent !== window;

    if (inIframe) {
      let initialFromTool: DashboardState | null = null;
      let initSettled = false;
      let resolveToolWait: (() => void) | null = null;
      const toolWaitPromise = new Promise<void>((resolve) => {
        resolveToolWait = resolve;
      });
      const finishWait = () => {
        if (resolveToolWait) {
          resolveToolWait();
          resolveToolWait = null;
        }
      };

      // Disable ResizeObserver autoResize thrash in Side Pane / Global View (innerHeight >= 500)
      const autoResize = typeof window !== 'undefined' && window.innerHeight < 500;
      const app = new App({ name: 'Copilot Money', version: '2.0.0' }, {}, { autoResize });

      // Register ALL notification handlers BEFORE app.connect()
      app.ontoolinput = (params: any) => {
        this.captureToolInput(params);
      };

      app.ontoolcancelled = () => {
        finishWait();
      };

      app.ontoolresult = (result: any) => {
        const sc = result?.structuredContent as DashboardState | undefined;
        if (sc && sc.summary) {
          initialFromTool = sc;
          finishWait();
          // Defer emitting until doInit() resolves hostCaps to prevent double-render & Local Preview flash
          if (initSettled) {
            for (const fn of this.onStateListeners) fn(sc);
          }
        }
      };

      app.onhostcontextchanged = (ctx: any) => {
        this.applyHostContext(ctx, true);
      };

      try {
        await Promise.race([
          app.connect(),
          new Promise((_, rej) => setTimeout(() => rej(new Error('MCP host connect timed out (10s)')), 10000)),
        ]);
      } catch (connectErr: any) {
        // Only fall back to local dev HTTP server if actually hosted on http(s)://localhost
        if (/^https?:\/\/(127\.0\.0\.1|localhost)/.test(window.location?.origin || '')) {
          this.app = null;
          this.isMcp = false;
          return this.fetchLocalState();
        }
        throw new Error(`MCP App connect failed: ${connectErr?.message || connectErr}`);
      }

      this.app = app;
      this.isMcp = true;

      const ctx: any = app.getHostContext?.();
      this.applyHostContext(ctx, false);

      const hostCaps: any = app.getHostCapabilities?.() || {};
      this.caps = {
        isMcpApp: true,
        canMessage: Boolean(hostCaps.message),
        canUpdateContext: Boolean(hostCaps.updateModelContext),
        canOpenLinks: Boolean(hostCaps.openLinks),
        canDownloadFile: Boolean(hostCaps.downloadFile),
        devBlockedTools: [],
        rawKeys: Object.keys(hostCaps),
      };

      // Give the host a brief window to deliver ontoolresult before firing a fallback app_get_state RPC
      if (!initialFromTool) {
        await Promise.race([
          toolWaitPromise,
          new Promise((r) => setTimeout(r, 450)),
        ]);
      }

      if (!initialFromTool) {
        try {
          const fallbackArgs = this.getPendingToolArgs();
          const fetched = await this.callTool('app_get_state', fallbackArgs);
          // Guard against late ontoolresult arriving while fallback callTool was in flight
          if (!initialFromTool) {
            if (this.lastToolInput.tab && !fetched.initial_tab) {
              fetched.initial_tab = this.lastToolInput.tab;
            }
            if ((this.lastToolInput.month || this.lastToolInput.start_date) && fetched.explicit_month === undefined) {
              fetched.explicit_month = true;
            }
            initialFromTool = fetched;
          }
        } catch (toolErr: any) {
          // Keep this.app alive so late ontoolresult still renders; surface error if still empty
          if (!initialFromTool) {
            initSettled = true;
            throw new Error(`app_get_state failed: ${toolErr?.message || toolErr}`);
          }
        }
      }

      initSettled = true;
      return { state: initialFromTool, caps: this.caps };
    }

    return this.fetchLocalState();
  }

  getStoredTheme(): 'dark' | 'light' | null {
    if (this.manualThemeOverride) return this.manualThemeOverride;
    try {
      const v = window.localStorage.getItem('agy_copilot_theme');
      if (v === 'dark' || v === 'light') return v;
    } catch {
      // sandboxed iframe may block localStorage
    }
    return null;
  }

  setStoredTheme(theme: 'dark' | 'light') {
    this.manualThemeOverride = theme;
    try {
      window.localStorage.setItem('agy_copilot_theme', theme);
    } catch {
      // ignore when localStorage is blocked by sandbox
    }
    this.syncHostStyles(theme);
  }

  syncThemeDisplay(theme: 'dark' | 'light') {
    this.syncHostStyles(theme);
  }

  onState(fn: (state: DashboardState) => void) {
    this.onStateListeners.add(fn);
    return () => {
      this.onStateListeners.delete(fn);
    };
  }

  onThemeChange(fn: (theme: 'dark' | 'light') => void) {
    this.onThemeListeners.add(fn);
    return () => {
      this.onThemeListeners.delete(fn);
    };
  }

  getCapabilities(): HostCaps {
    return this.caps;
  }

  isToolBlocked(name: string): boolean {
    return !this.isMcp && Boolean(this.caps.devBlockedTools?.includes(name));
  }

  async callRawTool(name: string, args: Record<string, unknown> = {}): Promise<any> {
    if (this.isToolBlocked(name)) {
      throw new Error(`"${name}" is disabled in local dev preview (requires Antigravity MCP App or --allow-os-tools)`);
    }
    const lane = await this.acquireRpcSlot(name);
    try {
      if (this.isMcp && this.app) {
        const res: any = await this.app.callServerTool({ name, arguments: args });
        if (res?.isError) {
          const msg = res?.content?.[0]?.text || `Tool ${name} failed`;
          throw new Error(msg);
        }
        if (res?.structuredContent === undefined) {
          const msg = res?.content?.[0]?.text || `Tool ${name} returned no structuredContent`;
          throw new Error(msg);
        }
        return res.structuredContent;
      }

      const res = await fetch(`/api/tool/${encodeURIComponent(name)}`, {
        method: 'POST',
        headers: this.devHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(args),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || `Tool ${name} failed`);
      if (data === undefined) throw new Error(`Tool ${name} returned empty response`);
      return data;
    } finally {
      this.releaseRpcSlot(lane);
    }
  }

  async queryTransactions(params: QueryTransactionsParams = {}): Promise<QueryTransactionsResult> {
    const data = await this.callRawTool('app_query_transactions', params as Record<string, unknown>);
    if (!data || typeof data !== 'object' || !Array.isArray((data as QueryTransactionsResult).transactions)) {
      throw new Error('app_query_transactions did not return a valid result');
    }
    return data as QueryTransactionsResult;
  }

  async callTool(name: string, args: Record<string, unknown> = {}): Promise<DashboardState> {
    const data = await this.callRawTool(name, args);
    if (!data || typeof data !== 'object' || !(data as DashboardState).summary) {
      throw new Error(`Tool ${name} did not return a valid dashboard state`);
    }
    return data as DashboardState;
  }

  async downloadTextFile(filename: string, content: string, mime = 'text/csv;charset=utf-8'): Promise<boolean> {
    if (this.isMcp && this.app && this.caps.canDownloadFile && typeof (this.app as any).downloadFile === 'function') {
      try {
        const res: any = await this.app.downloadFile({
          contents: [
            {
              type: 'resource',
              resource: {
                uri: `file:///${encodeURIComponent(filename)}`,
                mimeType: mime,
                text: content,
              },
            },
          ],
        });
        return !res?.isError;
      } catch {
        return false;
      }
    }
    // Inside strict sandboxed MCP App iframes without downloadFile capability, <a download> silently no-ops
    if (this.isMcp) return false;
    return triggerTextDownload(filename, content, mime);
  }

  async copyText(text: string): Promise<boolean> {
    if (this.isMcp) {
      try {
        await this.callRawTool('app_clipboard_copy', { text });
        return true;
      } catch {
        // fall through
      }
    }
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fall through
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }

  async pasteText(): Promise<string> {
    if (this.isMcp) {
      try {
        const res = await this.callRawTool('app_clipboard_paste', {});
        if (res && typeof res.text === 'string') return res.text;
      } catch {
        // fall through
      }
    }
    try {
      return await navigator.clipboard.readText();
    } catch {
      return '';
    }
  }

  async askAgent(prompt: string): Promise<AskResult> {
    if (this.isMcp && this.app && this.caps.canMessage) {
      try {
        const res: any = await this.app.sendMessage({
          role: 'user',
          content: [{ type: 'text', text: prompt }],
        });
        if (res?.isError) {
          const copied = await this.copyText(prompt);
          return {
            status: 'error',
            detail: copied
              ? 'Host rejected ui/message — copied prompt to clipboard (press Cmd+V in chat)'
              : 'Host rejected ui/message',
          };
        }
        return { status: 'sent', detail: 'Sent to Antigravity conversation!' };
      } catch (err: any) {
        const copied = await this.copyText(prompt);
        return {
          status: 'error',
          detail: `${err?.message || 'sendMessage failed'}${copied ? ' — copied prompt to clipboard!' : ''}`,
        };
      }
    }

    const copied = await this.copyText(prompt);
    if (copied) {
      return {
        status: 'copied',
        detail: this.isMcp
          ? 'Global View cannot auto-send — copied to macOS clipboard (Cmd+V in chat, or open via Side Pane "+")'
          : 'Copied prompt to clipboard',
      };
    }
    return { status: 'error', detail: 'Could not send or copy prompt' };
  }

  async attachContext(text: string): Promise<boolean> {
    if (this.isMcp && this.app && this.caps.canUpdateContext) {
      try {
        await this.app.updateModelContext({
          content: text ? [{ type: 'text', text }] : [],
        });
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  async clearContext(): Promise<boolean> {
    return this.attachContext('');
  }

  async openExternal(url: string): Promise<boolean> {
    if (!url || !/^https?:\/\//i.test(url.trim())) {
      return false;
    }
    const cleanUrl = url.trim();
    try {
      if (this.isMcp && this.app && this.caps.canOpenLinks) {
        const res: any = await this.app.openLink({ url: cleanUrl });
        return !res?.isError;
      }
      if (!this.isMcp) {
        const win = window.open(cleanUrl, '_blank', 'noopener,noreferrer');
        return Boolean(win);
      }
      return false;
    } catch {
      return false;
    }
  }
}

export const bridge = new CopilotBridge();
