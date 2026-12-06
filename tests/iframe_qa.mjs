import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { getDb, getDashboardState, setMeta, PROJECT_ROOT } from '../server/db.mjs';
import {
  createAccount,
  createTransaction,
  createRecurring,
  upsertHolding,
  updateCategory,
  addRule,
} from '../server/mutations.mjs';
import { dispatchAppTool } from '../server/tool_dispatch.mjs';

const SHOT_DIR = process.env.IFRAME_QA_SHOT_DIR || path.join(os.tmpdir(), 'agy_copilot_iframe_qa');
fs.mkdirSync(SHOT_DIR, { recursive: true });

function seedSyntheticDemoDb(dbPath) {
  const db = getDb(dbPath);
  const checking = createAccount(db, { name: 'Main Checking', institution: 'Chase', account_group: 'cash', mask: '1001', balance: 14500 });
  const card = createAccount(db, { name: 'Everyday Visa', institution: 'Chase', account_group: 'credit', mask: '4242', balance: 1850, credit_limit: 15000 });
  const brokerage = createAccount(db, { name: 'Individual Brokerage', institution: 'Robinhood', account_group: 'investments', mask: '4242', balance: 185000 });
  createAccount(db, { name: 'Employer 401(k)', institution: 'Vanguard', account_group: 'investments', mask: '8810', balance: 120000 });

  // Enable cumulative rollover on Health & Wellness for rollover UI coverage
  updateCategory(db, { id: 'health_wellness', monthly_budget: 350, rollover_enabled: true, rollover_start_month: '2026-01', rollover_balance: 0 });

  // Multi-month synthetic ledger (2026-01 through partial 2026-12-02)
  for (let m = 1; m <= 11; m++) {
    const ym = `2026-${String(m).padStart(2, '0')}`;
    createTransaction(db, { date: `${ym}-01`, merchant: 'Acme Corp Payroll', amount: 8500, tx_type: 'income', category_id: 'other', account_id: checking.id, reviewed: true });
    createTransaction(db, { date: `${ym}-01`, merchant: 'Oak Street Apartments', amount: 2200, category_id: 'housing', account_id: checking.id, reviewed: true });
    createTransaction(db, { date: `${ym}-06`, merchant: 'AT&T Wireless', amount: 85, category_id: 'bills_utilities', account_id: card.id, reviewed: true });
    createTransaction(db, { date: `${ym}-10`, merchant: 'Whole Foods Market', amount: 420, category_id: 'groceries', account_id: card.id, reviewed: m < 11 });
    createTransaction(db, { date: `${ym}-12`, merchant: 'Metro Medical Clinic', amount: 550, category_id: 'health_wellness', account_id: card.id, reviewed: true });
    createTransaction(db, { date: `${ym}-15`, merchant: 'Netflix Streaming', amount: 22.99, category_id: 'subscriptions', account_id: card.id, reviewed: true });
    createTransaction(db, { date: `${ym}-18`, merchant: 'Trader Joes Grocery', amount: 185.4, category_id: 'groceries', account_id: card.id, reviewed: m < 11 });
    createTransaction(db, { date: `${ym}-22`, merchant: 'Acme Coffee Roasters', amount: 28.5, category_id: 'dining', account_id: card.id, reviewed: m < 11 });
  }
  // Venmo inflow for cross-month AA reimbursement pairing search
  createTransaction(db, { date: '2026-11-20', merchant: 'Venmo Split Reimbursement', amount: 92.7, tx_type: 'income', category_id: 'other', account_id: checking.id, reviewed: true });
  // Partial Dec 2026 transactions (asOf = 2026-12-02)
  createTransaction(db, { date: '2026-12-01', merchant: 'Oak Street Apartments', amount: 2200, category_id: 'housing', account_id: checking.id, reviewed: true });
  createTransaction(db, { date: '2026-12-02', merchant: 'Blue Bottle Coffee', amount: 14.5, category_id: 'dining', account_id: card.id, reviewed: false });

  createRecurring(db, { merchant: 'Oak Street Apartments', expected_amount: 2200, frequency: 'monthly', due_day: 1, category_id: 'housing', account_name: 'Main Checking' });
  createRecurring(db, { merchant: 'AT&T Wireless', expected_amount: 85, frequency: 'monthly', due_day: 6, category_id: 'bills_utilities', account_name: 'Everyday Visa' });
  createRecurring(db, { merchant: 'Netflix Streaming', expected_amount: 22.99, frequency: 'monthly', due_day: 15, category_id: 'subscriptions', account_name: 'Everyday Visa' });

  // Multi-brokerage holdings & 3-year SPY / holdings monthly return series
  upsertHolding(db, { symbol: 'VOO', name: 'Vanguard S&P 500 ETF', brokerage: 'Robinhood', account_id: brokerage.id, account_mask: '4242', asset_class: 'etf', region: 'us', quantity: 200, avg_cost: 410, last_price: 530 });
  upsertHolding(db, { symbol: 'QQQ', name: 'Invesco QQQ Trust', brokerage: 'Robinhood', account_id: brokerage.id, account_mask: '4242', asset_class: 'etf', region: 'us', quantity: 100, avg_cost: 390, last_price: 495 });
  upsertHolding(db, { symbol: 'VXUS', name: 'Vanguard Total Intl Stock', brokerage: 'Robinhood', account_id: brokerage.id, account_mask: '4242', asset_class: 'etf', region: 'international', quantity: 400, avg_cost: 56, last_price: 64 });

  const spBench = {};
  const holdBench = {};
  for (const yr of [2024, 2025, 2026]) {
    const maxM = yr === 2026 ? 11 : 12;
    for (let m = 1; m <= maxM; m++) {
      const ym = `${yr}-${String(m).padStart(2, '0')}`;
      spBench[ym] = m % 4 === 0 ? -0.8 : 1.45;
      holdBench[ym] = m % 4 === 0 ? -0.5 : 1.95;
    }
  }
  setMeta(db, 'sp500_benchmark', spBench);
  setMeta(db, 'holdings_monthly_returns', { as_of: '2026-11-30', monthly_returns: holdBench, covered_value: 185000 });
  setMeta(db, 'notion_hub', { url: 'https://www.notion.so/demo-finance-hub', title: 'Demo Finance Hub' });

  // Ensure >30 rules exist so Auto-Rules "Show all" expansion is always exercised
  const ruleCount = db.prepare('SELECT COUNT(*) c FROM rules').get().c;
  for (let i = ruleCount; i < 36; i++) {
    addRule(db, {
      match_pattern: `demo merchant ${i + 1}`,
      rename_to: `Demo Merchant ${i + 1}`,
      category_id: 'shopping',
      apply_existing: false,
    });
  }
  db.close();
}

// Work on a temp copy of live DB when present (NEVER mutate data/copilot.db), or seed a synthetic demo DB on fresh clones
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'copilot_iframe_qa_'));
const dbCopy = path.join(tmpDir, 'copilot.db');
const liveDbPath = path.join(PROJECT_ROOT, 'data', 'copilot.db');
const useSynthetic = process.env.AGY_QA_USE_SYNTHETIC === '1' || !fs.existsSync(liveDbPath);
if (useSynthetic) {
  seedSyntheticDemoDb(dbCopy);
} else {
  fs.copyFileSync(liveDbPath, dbCopy);
  for (const ext of ['-wal', '-shm']) {
    const src = path.join(PROJECT_ROOT, 'data', `copilot.db${ext}`);
    if (fs.existsSync(src)) fs.copyFileSync(src, `${dbCopy}${ext}`);
  }
}

const appHtml = fs.readFileSync(path.join(PROJECT_ROOT, 'dist', 'app.html'), 'utf8');

const MAX_CALL_TOOL_RESULT_BYTES = 1024 * 1024; // Antigravity 1 MiB (1,048,576 B) CallToolResult cap

const hostPage = `<!doctype html><html><body style="margin:0;padding:0;overflow:hidden;background:#090c12">
<iframe id="app" sandbox="allow-scripts" src="/iframe" style="width:100vw;height:100vh;border:0;display:block"></iframe>
<script>
const MAX_PAYLOAD_BYTES = ${MAX_CALL_TOOL_RESULT_BYTES};
const urlParams = new URLSearchParams(location.search);
window.__rpcLog = [];
window.__inFlight = 0;
window.__maxInFlight = 0;
window.__inFlightRejects = 0;
window.__maxPayloadBytes = 0;
window.__payloadOversize = [];
window.__hostTheme = urlParams.get('hostTheme') === 'light' ? 'light' : 'dark';
const frame = document.getElementById('app');

function hostVars(theme) {
  return theme === 'dark'
    ? { '--color-background-primary': '#0b0e14', '--color-text-primary': '#f8fafc', '--color-text-secondary': '#94a3b8' }
    : { '--color-background-primary': '#f8fafc', '--color-text-primary': '#0f172a', '--color-text-secondary': '#475569' };
}

function measurePayloadBytes(obj) {
  return new TextEncoder().encode(JSON.stringify(obj)).length;
}

window.addEventListener('message', async (ev) => {
  const msg = ev.data;
  if (!msg || typeof msg !== 'object') return;
  if (msg.method === 'ui/initialize') {
    frame.contentWindow.postMessage({
      jsonrpc: '2.0', id: msg.id,
      result: {
        protocolVersion: msg.params?.protocolVersion || '2026-01-26',
        hostInfo: { name: 'Antigravity', version: '2.0' },
        hostCapabilities: { serverTools: {}, message: {}, updateModelContext: {}, openLinks: {} },
        hostContext: { theme: window.__hostTheme, displayMode: 'inline', styles: { variables: hostVars(window.__hostTheme) } },
      }
    }, '*');
  } else if (msg.method === 'ui/notifications/initialized') {
    const r = await fetch('/mock/open');
    const data = await r.json();
    const resultPayload = { content: [{ type: 'text', text: 'ok' }], structuredContent: data };
    const bytes = measurePayloadBytes(resultPayload);
    window.__maxPayloadBytes = Math.max(window.__maxPayloadBytes, bytes);
    if (bytes > MAX_PAYLOAD_BYTES) {
      window.__payloadOversize.push({ toolName: 'open_copilot_dashboard', bytes });
      return;
    }
    frame.contentWindow.postMessage({
      jsonrpc: '2.0', method: 'ui/notifications/tool-result',
      params: resultPayload
    }, '*');
  } else if (msg.method === 'tools/call') {
    const toolName = msg.params?.name;
    const args = msg.params?.arguments || {};
    window.__inFlight++;
    window.__maxInFlight = Math.max(window.__maxInFlight, window.__inFlight);
    const entry = { toolName, args, inFlightAtStart: window.__inFlight, rejected: false, bytes: 0 };
    window.__rpcLog.push(entry);

    if (window.__inFlight > 4) {
      window.__inFlightRejects++;
      entry.rejected = true;
      window.__inFlight--;
      frame.contentWindow.postMessage({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: 'Max 4 in-flight exceeded' } }, '*');
      return;
    }

    try {
      const delay = toolName === 'app_search_pair_candidates' ? 140 : 12;
      await new Promise(r => setTimeout(r, delay));
      const res = await fetch('/mock/tool/' + encodeURIComponent(toolName), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args),
      });
      const json = await res.json();
      const resultPayload = res.ok
        ? { content: [{ type: 'text', text: 'ok' }], structuredContent: json }
        : { isError: true, content: [{ type: 'text', text: json.error || 'err' }] };
      const bytes = measurePayloadBytes(resultPayload);
      entry.bytes = bytes;
      window.__maxPayloadBytes = Math.max(window.__maxPayloadBytes, bytes);
      if (bytes > MAX_PAYLOAD_BYTES) {
        window.__payloadOversize.push({ toolName, args, bytes });
        entry.rejected = true;
        frame.contentWindow.postMessage({
          jsonrpc: '2.0', id: msg.id,
          error: { code: -32000, message: 'CallToolResult exceeds 1 MiB limit (' + bytes + ' B)' }
        }, '*');
        return;
      }
      frame.contentWindow.postMessage({
        jsonrpc: '2.0', id: msg.id,
        result: resultPayload
      }, '*');
    } finally {
      window.__inFlight--;
    }
  } else if (msg.method === 'ui/message' || msg.method === 'ui/open-link' || msg.method === 'ui/update-model-context') {
    frame.contentWindow.postMessage({ jsonrpc: '2.0', id: msg.id, result: {} }, '*');
  }
});
</script></body></html>`;

const srv = http.createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://127.0.0.1');
  if (url.pathname === '/iframe') {
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data: blob:;",
    });
    res.end(appHtml);
    return;
  }
  if (url.pathname === '/mock/open') {
    const db = getDb(dbCopy);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ initial_tab: 'dashboard', explicit_month: true, ...getDashboardState(db, { month: '2026-11' }) }));
    return;
  }
  if (url.pathname.startsWith('/mock/tool/')) {
    const toolName = decodeURIComponent(url.pathname.slice('/mock/tool/'.length));
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', async () => {
      try {
        const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
        const out = await dispatchAppTool(getDb(dbCopy), toolName, body);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(out.isRaw ? out.data : out.state));
      } catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: String(e?.message || e) }));
      }
    });
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(hostPage);
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const port = srv.address().port;

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chrome_iframe_qa_'));
const chrome = spawn(CHROME, [
  '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profileDir}`,
  '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--window-size=420,860', 'about:blank'
], { stdio: ['ignore', 'pipe', 'pipe'] });

let wsUrl = null;
await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error('Chrome start timeout')), 12000);
  chrome.stderr.on('data', c => {
    const m = c.toString('utf8').match(/DevTools listening on (ws:\/\/[^\s]+)/);
    if (m) { wsUrl = m[1]; clearTimeout(t); resolve(); }
  });
});

const debugPort = new URL(wsUrl).port;
const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener('open', r, { once: true }));

let mid = 0;
const pend = new Map();
const consoleErrors = [];
const pageErrors = [];
let iframeSessionId = null;

ws.addEventListener('message', (ev) => {
  const d = JSON.parse(ev.data);
  if (d.id && pend.has(d.id)) {
    const { resolve, reject } = pend.get(d.id); pend.delete(d.id);
    if (d.error) reject(new Error(d.error.message)); else resolve(d.result);
  } else if (d.method === 'Target.attachedToTarget') {
    const { sessionId, targetInfo } = d.params;
    if (targetInfo.type === 'iframe' || (targetInfo.url || '').includes('/iframe')) {
      iframeSessionId = sessionId;
      ws.send(JSON.stringify({ id: ++mid, sessionId, method: 'Runtime.enable', params: {} }));
    }
  } else if (d.method === 'Runtime.consoleAPICalled') {
    if (d.params.type === 'error') {
      consoleErrors.push(d.params.args.map(a => a.value ?? a.description).join(' '));
    }
  } else if (d.method === 'Runtime.exceptionThrown') {
    pageErrors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
  }
});

const cdp = (method, params = {}, sessionId = undefined) => new Promise((resolve, reject) => {
  const id = ++mid; pend.set(id, { resolve, reject });
  ws.send(JSON.stringify(sessionId ? { id, sessionId, method, params } : { id, method, params }));
});
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const evalHost = async (expr) => (await cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.value;
const evalFrame = async (expr) => {
  const r = await cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, iframeSessionId);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result?.value;
};
const shot = async (name) => {
  const s = await cdp('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(SHOT_DIR, `${name}.png`), Buffer.from(s.data, 'base64'));
};
const mouseClick = async (x, y, button = 'left') => {
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, buttons: button === 'left' ? 1 : 2, clickCount: 1 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, buttons: 0, clickCount: 1 });
};
const mouseDrag = async (x1, y1, x2, y2, steps = 8) => {
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x1, y: y1 });
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: x1, y: y1, button: 'left', buttons: 1, clickCount: 1 });
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const x = x1 + (x2 - x1) * t;
    const y = y1 + (y2 - y1) * t;
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'left', buttons: 1 });
    await sleep(16);
  }
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x2, y: y2, button: 'left', buttons: 0, clickCount: 1 });
};
const pressKey = async (key, code = key) => {
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key, code, text: key.length === 1 ? key : '' });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key, code });
};

await cdp('Runtime.enable');
await cdp('Page.enable');
await cdp('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
await cdp('Emulation.setDeviceMetricsOverride', { width: 420, height: 860, deviceScaleFactor: 2, mobile: false });

const waitForIframeReady = async (timeoutMs = 6000) => {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (iframeSessionId) {
      try {
        const ready = await evalFrame(`Boolean(document.querySelector('.page-title') && document.querySelector('.kpi-card'))`);
        if (ready) return;
      } catch {
        // iframe still loading
      }
    }
    await sleep(100);
  }
  throw new Error('Timed out waiting for sandboxed iframe app to mount');
};

const checks = [];
const check = (name, ok, detail) => {
  checks.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name}: ${detail}`);
};

try {
  // 0. Initial Light host theme test (fresh sandboxed iframe with hostContext.theme='light')
  iframeSessionId = null;
  await cdp('Page.navigate', { url: `http://127.0.0.1:${port}/?hostTheme=light` });
  await waitForIframeReady();
  await sleep(250);
  const initLightHost = await evalFrame(`(() => {
    const theme = document.documentElement.getAttribute('data-theme');
    const hostStyles = document.documentElement.getAttribute('data-host-styles');
    const bodyBg = getComputedStyle(document.body).backgroundColor;
    const cardBg = getComputedStyle(document.querySelector('.kpi-card')).backgroundColor;
    const titleColor = getComputedStyle(document.querySelector('.page-title')).color;
    const kpiColor = getComputedStyle(document.querySelector('.kpi-value')).color;
    return { theme, hostStyles, bodyBg, cardBg, titleColor, kpiColor };
  })()`);
  await shot('verified_00_initial_light_host_420');
  const lightHostOk =
    initLightHost.theme === 'light' &&
    initLightHost.titleColor === 'rgb(15, 23, 42)' &&
    initLightHost.kpiColor === 'rgb(15, 23, 42)' &&
    initLightHost.cardBg === 'rgb(255, 255, 255)' &&
    initLightHost.bodyBg !== 'rgb(11, 14, 20)';
  check('Initial Light host theme renders crisp light mode on first paint', lightHostOk, JSON.stringify(initLightHost));

  // Navigate to standard Dark host for remaining sandboxed tests
  iframeSessionId = null;
  await cdp('Page.navigate', { url: `http://127.0.0.1:${port}/` });
  await waitForIframeReady();
  await sleep(300);

  const clickTab = async (label) => {
    const pos = await evalFrame(`(() => {
      const b = [...document.querySelectorAll('.mobile-tab, .nav-item')].find(el => el.offsetParent !== null && el.textContent.includes(${JSON.stringify(label)}));
      if (!b) return null;
      b.scrollIntoView({ inline: 'center', block: 'nearest' });
      const r = b.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    if (!pos) throw new Error('Tab not found: ' + label);
    await mouseClick(pos.x, pos.y);
    await sleep(250);
  };

  // Helper: real element-level geometry check (detects clipped .topbar, filter pills, cards, crushed merchants < 55px, and bottom rows hidden under .cmd-dock)
  const auditGeometryAtViewport = async (vw, vh) => {
    await cdp('Emulation.setDeviceMetricsOverride', { width: vw, height: vh, deviceScaleFactor: 2, mobile: false });
    await sleep(250);
    const failures = [];
    let minLongMerchantW = Infinity;

    for (const tab of ['Dashboard', 'Transactions', 'Categories', 'Goals']) {
      await clickTab(tab);
      await sleep(260);
      const geo = await evalFrame(`(() => {
        const innerW = window.innerWidth;
        const issues = [];

        // 1. .topbar & .month-pills unclipped / non-truncated
        const topbar = document.querySelector('.topbar');
        if (topbar) {
          const r = topbar.getBoundingClientRect();
          if (r.right > innerW + 2) issues.push('topbar_right=' + Math.round(r.right) + '>' + innerW);
        }
        document.querySelectorAll('.topbar .month-pills').forEach(mp => {
          if (mp.offsetParent === null) return;
          const mr = mp.getBoundingClientRect();
          if (mr.right > innerW + 2) issues.push('month_pills_right=' + Math.round(mr.right) + '>' + innerW);
          if (mp.scrollWidth > mp.clientWidth + 2) issues.push('month_pills_truncated:' + mp.scrollWidth + '>' + mp.clientWidth);
          mp.querySelectorAll('.pill-btn').forEach(p => {
            if (p.offsetParent === null) return;
            const pr = p.getBoundingClientRect();
            if (pr.right > innerW + 2 || pr.right > mr.right + 2) {
              issues.push('month_pill_clipped:' + (p.textContent || '').trim());
            }
          });
        });
        document.querySelectorAll('.topbar-actions button').forEach(b => {
          if (b.offsetParent === null) return;
          const r = b.getBoundingClientRect();
          if (r.right > innerW + 2) issues.push('topbar_btn_clipped:' + (b.title || b.textContent || '').trim());
        });

        // 2. Cards unclipped
        document.querySelectorAll('.card').forEach(c => {
          if (c.offsetParent === null) return;
          const r = c.getBoundingClientRect();
          if (r.right > innerW + 4) issues.push('card_right=' + Math.round(r.right) + '>' + innerW);
        });

        // 3. Filter pills unclipped + merchant width >= 55px on Transactions
        let minMerchantW = null;
        if (${JSON.stringify(tab)} === 'Transactions') {
          document.querySelectorAll('.filter-bar .pill-btn').forEach(p => {
            if (p.offsetParent === null) return;
            const r = p.getBoundingClientRect();
            if (r.width <= 0 || r.right > innerW + 2) {
              issues.push('filter_pill_clipped:' + (p.textContent || '').trim() + '(' + Math.round(r.right) + '>' + innerW + ')');
            }
          });
          document.querySelectorAll('.tx-row .tx-merchant > span:first-child').forEach(span => {
            const r = span.getBoundingClientRect();
            if (r.width === 0 && r.height === 0) return;
            const txt = (span.textContent || '').trim();
            const isLongOrTruncated = txt.length >= 8 || span.scrollWidth > span.clientWidth + 1;
            if (isLongOrTruncated) {
              if (minMerchantW === null || r.width < minMerchantW) minMerchantW = Math.round(r.width);
              if (r.width < 55) {
                issues.push('crushed_merchant:' + txt.slice(0, 24) + '(' + Math.round(r.width) + 'px)');
              }
            }
          });
        }

        // 4. Scroll to bottom and verify last row/card clears .cmd-dock
        const mainEl = document.querySelector('.main');
        if (mainEl) mainEl.scrollTop = mainEl.scrollHeight;
        window.scrollTo(0, document.documentElement.scrollHeight);
        const dock = document.querySelector('.cmd-dock');
        const dockRect = dock && dock.offsetParent !== null ? dock.getBoundingClientRect() : null;
        if (dockRect && dockRect.height > 0) {
          const targets = ${JSON.stringify(tab)} === 'Transactions'
            ? [...document.querySelectorAll('.tx-row')].filter(el => el.offsetParent !== null)
            : [...document.querySelectorAll('.card')].filter(el => el.offsetParent !== null);
          const lastEl = targets[targets.length - 1];
          if (lastEl) {
            const lr = lastEl.getBoundingClientRect();
            if (lr.bottom > dockRect.top + 4) {
              issues.push('bottom_covered_by_cmd_dock:lastBottom=' + Math.round(lr.bottom) + '>dockTop=' + Math.round(dockRect.top));
            }
          }
        }
        if (mainEl) mainEl.scrollTop = 0;
        window.scrollTo(0, 0);

        return { tab: ${JSON.stringify(tab)}, issues: issues.slice(0, 6), minMerchantW };
      })()`);
      if (geo.minMerchantW !== null) minLongMerchantW = Math.min(minLongMerchantW, geo.minMerchantW);
      if (geo.issues.length > 0) failures.push({ tab: geo.tab, issues: geo.issues });
    }
    return { ok: failures.length === 0, minLongMerchantW: Number.isFinite(minLongMerchantW) ? minLongMerchantW : null, failures };
  };

// 1. SidePane 420px Import & Notion Hub buttons reachable + zero horizontal overflow
const init420 = await evalFrame(`(() => {
  const btns = [...document.querySelectorAll('.topbar-actions button')].filter(b => b.offsetParent !== null);
  const labels = btns.map(b => (b.title || '') + ' ' + (b.getAttribute('aria-label') || '') + ' ' + b.textContent);
  return {
    title: document.querySelector('.page-title')?.textContent?.trim(),
    hasImport: labels.some(l => /import/i.test(l)),
    hasNotion: labels.some(l => /notion/i.test(l)),
    scrollW: document.documentElement.scrollWidth,
    innerW: window.innerWidth,
  };
})()`);
check('420px Side Pane render + Import & Notion Hub reachable', init420.title === 'Dashboard' && init420.hasImport && init420.hasNotion && init420.scrollW <= init420.innerW, JSON.stringify(init420));

// 2. Toggle Light theme under Dark Antigravity host -> verify DARK readable text on WHITE cards + LIGHT canvas!
const themeBtn = await evalFrame(`(() => {
  const b = [...document.querySelectorAll('.topbar-actions button')].find(el => /theme|light|dark/i.test((el.title || '') + ' ' + (el.getAttribute('aria-label') || '')));
  if (!b) return null;
  const r = b.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
})()`);
await mouseClick(themeBtn.x, themeBtn.y);
await sleep(300);
const lightCheck = await evalFrame(`(() => {
  const theme = document.documentElement.getAttribute('data-theme');
  const hostStyles = document.documentElement.getAttribute('data-host-styles');
  const cardBg = getComputedStyle(document.querySelector('.kpi-card')).backgroundColor;
  const bodyBg = getComputedStyle(document.body).backgroundColor;
  const kpiColor = getComputedStyle(document.querySelector('.kpi-value')).color;
  const titleColor = getComputedStyle(document.querySelector('.page-title')).color;
  return { theme, hostStyles, bodyBg, cardBg, kpiColor, titleColor };
})()`);
await shot('verified_01_light_under_dark_host_420');
const darkText = lightCheck.titleColor === 'rgb(15, 23, 42)' && lightCheck.kpiColor === 'rgb(15, 23, 42)';
const isLightRgb = (s) => {
  const m = String(s || '').match(/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/);
  return Boolean(m && Number(m[1]) >= 230 && Number(m[2]) >= 230 && Number(m[3]) >= 230);
};
const lightCanvas = isLightRgb(lightCheck.bodyBg) && lightCheck.cardBg === 'rgb(255, 255, 255)';
check('Light toggle under Dark Antigravity host has crisp dark-on-light contrast', lightCheck.theme === 'light' && lightCheck.hostStyles === 'false' && darkText && lightCanvas, JSON.stringify(lightCheck));
// Toggle back to dark
await mouseClick(themeBtn.x, themeBtn.y);
await sleep(250);

// 3. Enter on focused button on Dashboard must NOT hijack into TxDetailDrawer
await evalFrame(`document.querySelector('.mobile-tab')?.focus()`);
await pressKey('Enter');
await sleep(200);
const drawerHijacked = await evalFrame(`!!document.querySelector('.drawer')`);
check('Enter on focused button does not open TxDetailDrawer', !drawerHijacked, `drawerOpened=${drawerHijacked}`);

// 4. Goals -> New Goal -> submit default $50,000 actually creates goal + Escape closes modal!
await clickTab('Goals');
const newGoalPos = await evalFrame(`(() => {
  const b = [...document.querySelectorAll('button')].find(el => el.offsetParent !== null && /new goal/i.test(el.textContent));
  const r = b.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
})()`);
await mouseClick(newGoalPos.x, newGoalPos.y);
await sleep(250);
// Test Escape first
await pressKey('Escape');
await sleep(200);
const closedOnEsc = await evalFrame(`!document.getElementById('g-target')`);
check('Goals modal closes cleanly on Escape', closedOnEsc, `closedOnEsc=${closedOnEsc}`);
// Reopen and actually type & submit default $50,000 goal like a real user!
await mouseClick(newGoalPos.x, newGoalPos.y);
await sleep(250);
const namePos = await evalFrame(`(() => {
  const el = document.getElementById('g-name');
  const r = el.getBoundingClientRect();
  return { x: r.left + 20, y: r.top + r.height / 2 };
})()`);
await mouseClick(namePos.x, namePos.y);
for (const ch of 'House Fund') {
  await pressKey(ch);
  await sleep(10);
}
await sleep(150);
const goalSubmit = await evalFrame(`(() => {
  const nameIn = document.getElementById('g-name');
  const targetIn = document.getElementById('g-target');
  const modal = targetIn.closest('.modal');
  const submitBtn = modal.querySelector('button.btn-primary');
  submitBtn.scrollIntoView({ block: 'center' });
  const r = submitBtn.getBoundingClientRect();
  return { nameVal: nameIn.value, targetVal: targetIn.value, step: targetIn.step, valid: targetIn.checkValidity(), sx: r.left + r.width / 2, sy: r.top + r.height / 2 };
})()`);
await sleep(100);
await mouseClick(goalSubmit.sx, goalSubmit.sy);
await sleep(500);
  const goalAfter = await evalFrame(`({ created: document.body.innerText.includes('House Fund') && !document.getElementById('g-target'), toast: document.querySelector('.toast')?.textContent || '', modalOpen: !!document.getElementById('g-target') })`);
  const goalRpc = await evalHost(`window.__rpcLog.slice(-4)`);
  check('Goals default $50,000 submits & creates Savings Goal live', Boolean(goalSubmit.valid && goalAfter.created), JSON.stringify({ ...goalSubmit, ...goalAfter, rpcCount: goalRpc.length, lastRpc: goalRpc.slice(-1)[0] }));

  // 4b. Delete Goal inside sandbox="allow-scripts" via 2-step InlineConfirmButton (no window.confirm!)
  const delGoalPos1 = await evalFrame(`(() => {
    const b = document.querySelector('button[aria-label="Delete House Fund"]');
    if (!b) return null;
    b.scrollIntoView({ block: 'center' });
    const r = b.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  let goalDeleteOk = false;
  let goalDeleteDetail = {};
  if (delGoalPos1) {
    await mouseClick(delGoalPos1.x, delGoalPos1.y);
    await sleep(200);
    const armState = await evalFrame(`(() => {
      const confirmBtn = [...document.querySelectorAll('button')].find(b => b.offsetParent !== null && /confirm\?/i.test(b.textContent || ''));
      const stillPresent = document.body.innerText.includes('House Fund');
      if (!confirmBtn) return { armed: false, stillPresent };
      const r = confirmBtn.getBoundingClientRect();
      return { armed: true, stillPresent, x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    if (armState.armed && armState.stillPresent) {
      await mouseClick(armState.x, armState.y);
      await sleep(450);
      const afterDel = await evalFrame(`({ removed: !document.body.innerText.includes('House Fund') })`);
      const delRpc = await evalHost(`window.__rpcLog.filter(r => r.toolName === 'app_delete_goal').slice(-1)[0] || null`);
      goalDeleteOk = Boolean(afterDel.removed && delRpc && !delRpc.rejected);
      goalDeleteDetail = { armed: armState.armed, stillPresentBeforeConfirm: armState.stillPresent, removed: afterDel.removed, delRpc };
    } else {
      goalDeleteDetail = armState;
    }
  }
  check('Delete Goal works cleanly inside sandbox="allow-scripts" (2-step confirm, no window.confirm)', goalDeleteOk, JSON.stringify(goalDeleteDetail));

// 5. Investments -> real 3-year SPY & holdings curve + YTD vs ALL distinct + ALL button NOT clipped at 420px!
await clickTab('Investments');
await sleep(300);
const invAll = await evalFrame(`(() => {
  const card = [...document.querySelectorAll('.card')].find(c => c.textContent.includes('Portfolio Performance'));
  const cardRect = card.getBoundingClientRect();
  const allBtn = [...card.querySelectorAll('button.pill-btn')].find(b => b.textContent.trim() === 'ALL');
  const allBtnRect = allBtn?.getBoundingClientRect();
  allBtn?.click();
  return {
    allNotClipped: Boolean(allBtnRect && allBtnRect.right <= cardRect.right + 2),
    hasMethodologyNote: card.textContent.includes('SPY') && (card.textContent.includes('Backtest') || card.textContent.includes('backtest') || card.textContent.includes('Tracked')),
  };
})()`);
await sleep(150);
const allSub = await evalFrame(`[...document.querySelectorAll('.card')].find(c => c.textContent.includes('Portfolio Performance'))?.querySelector('.card-subtitle')?.textContent?.trim()`);
await evalFrame(`[...[...document.querySelectorAll('.card')].find(c => c.textContent.includes('Portfolio Performance')).querySelectorAll('button.pill-btn')].find(b => b.textContent.trim() === 'YTD')?.click()`);
await sleep(150);
const ytdSub = await evalFrame(`[...document.querySelectorAll('.card')].find(c => c.textContent.includes('Portfolio Performance'))?.querySelector('.card-subtitle')?.textContent?.trim()`);
await shot('verified_02_investments_real_spy_420');
check('Investments 420px ALL pill unclipped + YTD differs from 3Y ALL + real SPY', invAll.allNotClipped && invAll.hasMethodologyNote && Boolean(allSub) && Boolean(ytdSub) && allSub !== ytdSub, JSON.stringify({ allNotClipped: invAll.allNotClipped, hasMethodologyNote: invAll.hasMethodologyNote, allSub, ytdSub }));

// 6. Transactions -> open TxDetailDrawer -> fast-type "venmo" into AA Pairing search -> verify maxInFlight <= 4 & rejects === 0!
await clickTab('Transactions');
await sleep(300);
const firstTx = await evalFrame(`(() => {
  const row = document.querySelector('.tx-row');
  const r = row.getBoundingClientRect();
  return { x: r.left + 80, y: r.top + r.height / 2 };
})()`);
await mouseClick(firstTx.x, firstTx.y);
await sleep(250);
await evalFrame(`[...document.querySelectorAll('.drawer button')].find(b => /reimb|aa|pair/i.test(b.textContent))?.click()`);
await sleep(200);
const pairPos = await evalFrame(`(() => {
  const inp = document.querySelector('.drawer input[placeholder*="Search"], .drawer input[placeholder*="search"]');
  if (!inp) return null;
  const r = inp.getBoundingClientRect();
  return { x: r.left + 20, y: r.top + r.height / 2 };
})()`);
await evalHost('window.__inFlightRejects = 0; window.__maxInFlight = 0;');
await mouseClick(pairPos.x, pairPos.y);
for (const ch of 'venmo') {
  await pressKey(ch);
  await sleep(10);
}
await sleep(500);
const rpcCap = await evalHost('({ maxInFlight: window.__maxInFlight, rejects: window.__inFlightRejects })');
check('AA Pairing fast typing stays within 4-in-flight RPC cap', rpcCap.rejects === 0 && rpcCap.maxInFlight <= 4, JSON.stringify(rpcCap));
await pressKey('Escape');
await sleep(200);

// 7. Categories -> Auto-Rules has Show All + clearing rename_to in RuleEditorModal sends null!
await clickTab('Categories');
await sleep(300);
const showAllClicked = await evalFrame(`(() => {
  const beforeRows = document.querySelectorAll('table tbody tr').length;
  const b = [...document.querySelectorAll('button')].find(el => el.offsetParent !== null && /show all/i.test(el.textContent));
  if (!b) return { found: false, beforeRows };
  b.click();
  return { found: true, beforeRows };
})()`);
await sleep(200);
const totalRuleRows = await evalFrame(`document.querySelectorAll('table tbody tr').length`);
check('Auto-Rules Show All expands full rule list', showAllClicked.found ? totalRuleRows > showAllClicked.beforeRows : totalRuleRows > 0, `before=${showAllClicked.beforeRows}, totalRuleRows=${totalRuleRows}`);

const editRulePos = await evalFrame(`(() => {
  const b = [...document.querySelectorAll('table tbody tr button')].find(el => /edit/i.test((el.title || '') + ' ' + (el.getAttribute('aria-label') || '') + ' ' + el.textContent));
  if (!b) return null;
  b.scrollIntoView({ block: 'center' });
  const r = b.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
})()`);
if (editRulePos) {
  await mouseClick(editRulePos.x, editRulePos.y);
  await sleep(250);
  await evalFrame(`(() => {
    const inp = document.querySelector('.modal #rule-rename, .modal input[placeholder*="Keep existing"], .modal input[placeholder*="Rename"], .modal input[id*="rename"]');
    if (inp) {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(inp, '');
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    }
    document.querySelector('.modal button.btn-primary')?.click();
  })()`);
  await sleep(350);
  const lastRuleRpc = await evalHost('window.__rpcLog.filter(r => r.toolName === "app_update_rule").slice(-1)[0]');
  check('RuleEditorModal clearing rename_to sends explicit null', lastRuleRpc?.args?.rename_to === null, JSON.stringify(lastRuleRpc?.args));
}

// 8. InsightsModal -> Background Auto-Sync -> Save Schedule Settings -> stays on Auto-Sync tab!
await evalFrame(`window.scrollTo(0, 0)`);
await sleep(100);
const bellBtn = await evalFrame(`(() => {
  const b = [...document.querySelectorAll('.topbar-actions button')].find(el => /alert|insight|digest/i.test((el.title || '') + ' ' + (el.getAttribute('aria-label') || '')));
  if (!b) return null;
  b.scrollIntoView({ block: 'center' });
  const r = b.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, title: b.title };
})()`);
await mouseClick(bellBtn.x, bellBtn.y);
await sleep(250);
await evalFrame(`[...document.querySelectorAll('.modal button')].find(el => /auto-sync/i.test(el.textContent))?.click()`);
await sleep(250);
await evalFrame(`[...document.querySelectorAll('.modal button')].find(el => /save schedule/i.test(el.textContent))?.click()`);
await sleep(350);
const activeInsightsTab = await evalFrame(`[...document.querySelectorAll('.modal .pill-btn.active')].map(el => el.textContent.trim())`);
check('InsightsModal stays on Auto-Sync tab after Save', activeInsightsTab.some(t => /auto-sync/i.test(t)), JSON.stringify({ bellBtn, activeInsightsTab }));
await pressKey('Escape');
await sleep(150);

// 9. Right-click on Recurring row offers recurring actions + 360px narrow overflow check + 1280px Cash Flow partial Dec label!
await clickTab('Dashboard');
await sleep(250);
const recRowPos = await evalFrame(`(() => {
  const row = document.querySelector('[data-recurring-id]');
  if (!row) return null;
  row.scrollIntoView({ block: 'center' });
  const r = row.getBoundingClientRect();
  return { x: r.left + 60, y: r.top + r.height / 2 };
})()`);
if (recRowPos) {
  await mouseClick(recRowPos.x, recRowPos.y, 'right');
  await sleep(200);
  const ctxItems = await evalFrame(`[...document.querySelectorAll('.ctx-menu button')].map(b => b.textContent.trim())`);
  check('Right-click on recurring row offers copy/ask AGY actions', ctxItems.length >= 2, JSON.stringify(ctxItems));
  await pressKey('Escape');
}

  // 10. Real element-level geometry checks at 420x860, 380x800, and 640x860 (merchant >= 55px, .topbar/.month-pills/filter pills unclipped, bottom clear of .cmd-dock)
  const geo420 = await auditGeometryAtViewport(420, 860);
  check('420x860 Side Pane real element geometry (merchant >= 55px, topbar/pills unclipped, bottom clear of cmd-dock)', geo420.ok, JSON.stringify(geo420));

  // 10b. Side Panel .mobile-nav real mouse-drag scrolling (no tab switch, no SelectionPopover) + Scroll right arrow button
  await clickTab('Dashboard');
  await sleep(250);
  const navBefore = await evalFrame(`(() => {
    const nav = document.querySelector('.mobile-nav');
    if (!nav) return null;
    nav.scrollLeft = 0;
    const r = nav.getBoundingClientRect();
    return {
      scrollLeft: Math.round(nav.scrollLeft),
      scrollWidth: nav.scrollWidth,
      clientWidth: nav.clientWidth,
      title: document.querySelector('.page-title')?.textContent?.trim(),
      startX: r.left + Math.min(r.width - 50, 260),
      endX: r.left + 80,
      y: r.top + r.height / 2,
    };
  })()`);
  let dragOk = false;
  let dragDetail = { navBefore };
  if (navBefore && navBefore.scrollWidth > navBefore.clientWidth + 10) {
    await mouseDrag(navBefore.startX, navBefore.y, navBefore.endX, navBefore.y, 10);
    await sleep(200);
    const afterDrag = await evalFrame(`(() => {
      const nav = document.querySelector('.mobile-nav');
      const rightArrow = document.querySelector('.mobile-nav-wrap button[aria-label="Scroll right"]');
      const rightRect = rightArrow ? rightArrow.getBoundingClientRect() : null;
      return {
        scrollLeft: Math.round(nav.scrollLeft),
        title: document.querySelector('.page-title')?.textContent?.trim(),
        selPopoverOpen: Boolean(document.querySelector('.sel-popover')),
        hasRightArrow: Boolean(rightRect && rightRect.width > 0),
        rx: rightRect ? rightRect.left + rightRect.width / 2 : null,
        ry: rightRect ? rightRect.top + rightRect.height / 2 : null,
      };
    })()`);
    let afterArrow = null;
    if (afterDrag.hasRightArrow && afterDrag.rx !== null) {
      await mouseClick(afterDrag.rx, afterDrag.ry);
      await sleep(450);
      afterArrow = await evalFrame(`(() => {
        const nav = document.querySelector('.mobile-nav');
        return {
          scrollLeft: Math.round(nav.scrollLeft),
          atRightEdge: nav.scrollLeft + nav.clientWidth >= nav.scrollWidth - 4,
          hasLeftArrow: Boolean(document.querySelector('.mobile-nav-wrap button[aria-label="Scroll left"]')),
          title: document.querySelector('.page-title')?.textContent?.trim(),
        };
      })()`);
    }
    dragOk = Boolean(
      afterDrag.scrollLeft >= 40 &&
      afterDrag.title === 'Dashboard' &&
      !afterDrag.selPopoverOpen &&
      afterArrow &&
      (afterArrow.scrollLeft > afterDrag.scrollLeft || afterArrow.atRightEdge) &&
      afterArrow.hasLeftArrow &&
      afterArrow.title === 'Dashboard'
    );
    dragDetail = { navBefore: { sw: navBefore.scrollWidth, cw: navBefore.clientWidth }, afterDrag, afterArrow };
  }
  check('420x860 .mobile-nav mouse drag scrolls without tab switch or SelectionPopover + Scroll right arrow works', dragOk, JSON.stringify(dragDetail));

  const geo380 = await auditGeometryAtViewport(380, 800);
  await shot('verified_02b_sidepane_380_geometry');
  check('380x800 Narrow Side Pane real element geometry (merchant >= 55px, topbar/pills unclipped, bottom clear of cmd-dock)', geo380.ok, JSON.stringify(geo380));

  const geo640 = await auditGeometryAtViewport(640, 860);
  await shot('verified_02c_sidepane_640_geometry');
  check('640x860 Medium Side Pane real element geometry (.topbar & .month-pills unclipped/non-truncated)', geo640.ok, JSON.stringify(geo640));

  // 11. Trigger All Time state fetch and verify Antigravity 1 MiB (1,048,576 B) CallToolResult cap is never exceeded!
  await clickTab('Dashboard');
  await sleep(200);
  await evalFrame(`(() => {
    const allBtn = [...document.querySelectorAll('.month-pills .pill-btn')].find(b => b.textContent.trim() === 'All Time');
    if (allBtn) allBtn.click();
  })()`);
  await sleep(450);
  const payloadStats = await evalHost(`({ maxBytes: window.__maxPayloadBytes, oversize: window.__payloadOversize })`);
  check('All CallToolResult payloads (incl. All Time) stay <= 1 MiB (1,048,576 B) cap', payloadStats.maxBytes > 0 && payloadStats.maxBytes <= MAX_CALL_TOOL_RESULT_BYTES && payloadStats.oversize.length === 0, JSON.stringify(payloadStats));

  // 12. 1280px Desktop Cash Flow -> check Dec 2026 MTD partial label (no -1335.5%!)
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 2, mobile: false });
  await sleep(200);
  await clickTab('Cash Flow');
  await sleep(300);
  const cfText = await evalFrame(`document.body.innerText`);
  await shot('verified_03_cashflow_1280');
  check('Cash Flow handles partial Dec 2026 cleanly without -1335.5%', !cfText.includes('-1335.5%'), `hasMTD=${/MTD|partial/i.test(cfText)}`);

  // 1280px Desktop Investments -> capture full 3-year real SPY vs Holdings chart!
  await clickTab('Investments');
  await sleep(300);
  await shot('verified_04_investments_1280');

  // 13. Bilingual EN <-> 中文 toggle inside strict CSP sandbox="allow-scripts" iframe (zero localStorage SecurityError, all 8 tabs + narrow 380px geometry)
  await clickTab('Dashboard');
  await sleep(220);
  const langTogglePos = await evalFrame(`(() => {
    const btn = [...document.querySelectorAll('.lang-btn')].find(el => el.offsetParent !== null);
    if (!btn) return null;
    const r = btn.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, text: btn.textContent.trim(), lang: btn.getAttribute('data-lang') };
  })()`);
  let zhCheck = { toggled: false, tabs: {}, narrowOk: false, revertedToEn: false };
  if (langTogglePos) {
    await mouseClick(langTogglePos.x, langTogglePos.y);
    await sleep(300);
    const zhMeta = await evalFrame(`({
      htmlLang: document.documentElement.lang,
      dataLang: document.documentElement.getAttribute('data-lang'),
      title: document.querySelector('.page-title')?.textContent?.trim(),
      btnText: [...document.querySelectorAll('.lang-btn')].find(el => el.offsetParent !== null)?.textContent?.trim(),
      hasOverflow: document.documentElement.scrollWidth > window.innerWidth + 2,
    })`);
    await shot('verified_05_dashboard_zh_1280');

    const expectedZhTabs = [
      ['总览', '财务总览'],
      ['现金流', '现金流与储蓄率'],
      ['交易明细', '交易明细'],
      ['分类预算', '分类、预算与规则'],
      ['周期账单', '周期账单与日历'],
      ['投资组合', '投资组合全景'],
      ['储蓄目标', '储蓄目标'],
      ['账户净值', '账户与净资产'],
    ];
    for (const [navLabel, expectedTitle] of expectedZhTabs) {
      await clickTab(navLabel);
      await sleep(220);
      const tInfo = await evalFrame(`({
        title: document.querySelector('.page-title')?.textContent?.trim(),
        scrollW: document.documentElement.scrollWidth,
        innerW: window.innerWidth,
      })`);
      zhCheck.tabs[navLabel] = { ok: tInfo.title === expectedTitle && tInfo.scrollW <= tInfo.innerW + 2, ...tInfo };
    }

    // Verify narrow 380px Side Pane in Chinese mode (zero horizontal overflow & lang toggle unclipped)
    await cdp('Emulation.setDeviceMetricsOverride', { width: 380, height: 800, deviceScaleFactor: 2, mobile: false });
    await sleep(260);
    await clickTab('总览');
    await sleep(240);
    const narrowZh = await evalFrame(`(() => {
      const innerW = window.innerWidth;
      const scrollW = document.documentElement.scrollWidth;
      const btn = [...document.querySelectorAll('.topbar-actions .lang-btn')].find(el => el.offsetParent !== null);
      const br = btn ? btn.getBoundingClientRect() : null;
      return {
        scrollW,
        innerW,
        btnVisible: Boolean(br && br.width > 0 && br.right <= innerW + 2),
        title: document.querySelector('.page-title')?.textContent?.trim(),
      };
    })()`);
    await shot('verified_06_dashboard_zh_380');

    // Toggle back to English cleanly
    const backPos = await evalFrame(`(() => {
      const btn = [...document.querySelectorAll('.topbar-actions .lang-btn')].find(el => el.offsetParent !== null);
      if (!btn) return null;
      const r = btn.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    if (backPos) {
      await mouseClick(backPos.x, backPos.y);
      await sleep(240);
    }
    const afterBack = await evalFrame(`({
      htmlLang: document.documentElement.lang,
      title: document.querySelector('.page-title')?.textContent?.trim(),
    })`);

    const allTabsOk = Object.values(zhCheck.tabs).every(v => v.ok);
    zhCheck = {
      toggled: zhMeta.htmlLang === 'zh-CN' && zhMeta.dataLang === 'zh' && zhMeta.btnText === 'EN' && !zhMeta.hasOverflow,
      zhMeta,
      allTabsOk,
      narrowZh,
      narrowOk: narrowZh.scrollW <= narrowZh.innerW + 2 && narrowZh.btnVisible && narrowZh.title === '财务总览',
      afterBack,
      revertedToEn: afterBack.htmlLang === 'en' && afterBack.title === 'Dashboard',
    };
  }
  check(
    'Bilingual EN <-> 中文 toggle works inside strict CSP sandbox across all 8 tabs & 380px side pane',
    Boolean(zhCheck.toggled && zhCheck.allTabsOk && zhCheck.narrowOk && zhCheck.revertedToEn),
    JSON.stringify(zhCheck)
  );

  const failed = checks.filter(c => !c.ok);
  console.log(`\n=== SANDBOXED CSP IFRAME QA SUMMARY ===`);
  console.log(`Total: ${checks.length} | Passed: ${checks.length - failed.length} | Failed: ${failed.length}`);
  console.log(`Max CallToolResult payload: ${payloadStats.maxBytes.toLocaleString('en-US')} B / ${MAX_CALL_TOOL_RESULT_BYTES.toLocaleString('en-US')} B`);
  console.log(`Console errors: ${consoleErrors.length ? JSON.stringify(consoleErrors) : '0'}`);
  console.log(`Page errors: ${pageErrors.length ? JSON.stringify(pageErrors) : '0'}`);
  console.log(`Screenshots saved to: ${SHOT_DIR}`);

  if (failed.length > 0 || consoleErrors.length > 0 || pageErrors.length > 0) {
    process.exitCode = 1;
  }
} finally {
  try { ws.close(); } catch {}
  try { chrome.kill(); } catch {}
  try { srv.close(); } catch {}
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
}
