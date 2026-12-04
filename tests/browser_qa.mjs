import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createDevServer } from '../server/dev_server.mjs';
import { getDb, setMeta, PROJECT_ROOT } from '../server/db.mjs';
import {
  createAccount,
  createTransaction,
  createRecurring,
  upsertHolding,
  updateCategory,
} from '../server/mutations.mjs';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const shotDir = process.env.QA_SHOT_DIR || path.join(os.tmpdir(), 'agy_copilot_qa_shots');
fs.mkdirSync(shotDir, { recursive: true });

function seedSyntheticBrowserDb(dbPath) {
  const db = getDb(dbPath);
  const checking = createAccount(db, { name: 'Main Checking', institution: 'Chase', account_group: 'cash', mask: '1001', balance: 14500 });
  const card = createAccount(db, { name: 'Everyday Visa', institution: 'Chase', account_group: 'credit', mask: '4242', balance: 1850, credit_limit: 15000 });
  const brokerage = createAccount(db, { name: 'Individual Brokerage', institution: 'Robinhood', account_group: 'investments', mask: '4242', balance: 185000 });
  createAccount(db, { name: 'Employer 401(k)', institution: 'Vanguard', account_group: 'investments', mask: '8810', balance: 120000 });

  // Enable cumulative rollover on Health & Wellness with multi-month negative carry-in for modal tests
  updateCategory(db, { id: 'health_wellness', monthly_budget: 350, rollover_enabled: true, rollover_start_month: '2026-01', rollover_balance: 0 });

  for (let m = 1; m <= 11; m++) {
    const ym = `2026-${String(m).padStart(2, '0')}`;
    createTransaction(db, { date: `${ym}-01`, merchant: 'Acme Corp Payroll', amount: 8500, tx_type: 'income', category_id: 'other', account_id: checking.id, reviewed: true });
    createTransaction(db, { date: `${ym}-01`, merchant: 'Oak Street Apartments', amount: 2200, category_id: 'housing', account_id: checking.id, reviewed: true });
    createTransaction(db, { date: `${ym}-06`, merchant: 'AT&T Wireless', amount: 85, category_id: 'bills_utilities', account_id: card.id, reviewed: true });
    createTransaction(db, { date: `${ym}-10`, merchant: 'Whole Foods Market', amount: 420, category_id: 'groceries', account_id: card.id, reviewed: m < 11 });
    createTransaction(db, { date: `${ym}-12`, merchant: 'Metro Medical Clinic', amount: 650, category_id: 'health_wellness', account_id: card.id, reviewed: true });
    createTransaction(db, { date: `${ym}-15`, merchant: 'Netflix Streaming', amount: 22.99, category_id: 'subscriptions', account_id: card.id, reviewed: true });
    createTransaction(db, { date: `${ym}-18`, merchant: 'Trader Joes Grocery', amount: 185.4, category_id: 'groceries', account_id: card.id, reviewed: m < 11 });
    createTransaction(db, { date: `${ym}-22`, merchant: 'Acme Coffee Roasters', amount: 28.5, category_id: 'dining', account_id: card.id, reviewed: m < 11 });
  }
  createTransaction(db, { date: '2026-11-20', merchant: 'Venmo Split Reimbursement', amount: 92.7, tx_type: 'income', category_id: 'other', account_id: checking.id, reviewed: true });
  createTransaction(db, { date: '2026-12-01', merchant: 'Oak Street Apartments', amount: 2200, category_id: 'housing', account_id: checking.id, reviewed: true });
  createTransaction(db, { date: '2026-12-02', merchant: 'Blue Bottle Coffee', amount: 14.5, category_id: 'dining', account_id: card.id, reviewed: false });

  createRecurring(db, { merchant: 'Oak Street Apartments', expected_amount: 2200, frequency: 'monthly', due_day: 1, category_id: 'housing', account_name: 'Main Checking' });
  createRecurring(db, { merchant: 'AT&T Wireless', expected_amount: 85, frequency: 'monthly', due_day: 6, category_id: 'bills_utilities', account_name: 'Everyday Visa' });
  createRecurring(db, { merchant: 'Netflix Streaming', expected_amount: 22.99, frequency: 'monthly', due_day: 15, category_id: 'subscriptions', account_name: 'Everyday Visa' });

  upsertHolding(db, { symbol: 'VOO', name: 'Vanguard S&P 500 ETF', brokerage: 'Robinhood', account_id: brokerage.id, account_mask: '4242', asset_class: 'etf', region: 'us', quantity: 200, avg_cost: 410, last_price: 530 });
  upsertHolding(db, { symbol: 'QQQ', name: 'Invesco QQQ Trust', brokerage: 'Robinhood', account_id: brokerage.id, account_mask: '4242', asset_class: 'etf', region: 'us', quantity: 100, avg_cost: 390, last_price: 495 });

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
  db.close();
}

// Copy live DB to temp when present (NEVER mutate data/copilot.db), or seed a synthetic demo DB on fresh clones
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'copilot_qa_db_'));
const dbCopy = path.join(tmpDir, 'copilot.db');
const liveDbPath = path.join(PROJECT_ROOT, 'data', 'copilot.db');
const useSynthetic = process.env.AGY_QA_USE_SYNTHETIC === '1' || !fs.existsSync(liveDbPath);
if (useSynthetic) {
  seedSyntheticBrowserDb(dbCopy);
} else {
  fs.copyFileSync(liveDbPath, dbCopy);
  for (const ext of ['-wal', '-shm']) {
    const src = path.join(PROJECT_ROOT, 'data', `copilot.db${ext}`);
    if (fs.existsSync(src)) fs.copyFileSync(src, `${dbCopy}${ext}`);
  }
}

const server = createDevServer(dbCopy);
await new Promise(r => server.listen(0, '127.0.0.1', r));
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}`;
console.log('Dev server at', baseUrl, '| shots ->', shotDir);

const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chrome_qa_'));
const chrome = spawn(CHROME, [
  '--headless=new',
  '--remote-debugging-port=0',
  `--user-data-dir=${profileDir}`,
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  '--window-size=1280,900',
  'about:blank',
], { stdio: ['ignore', 'pipe', 'pipe'] });

let wsUrl = null;
await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('Chrome startup timeout')), 15000);
  const onData = (chunk) => {
    const s = chunk.toString('utf8');
    const m = s.match(/DevTools listening on (ws:\/\/[^\s]+)/);
    if (m) {
      wsUrl = m[1];
      clearTimeout(timer);
      resolve();
    }
  };
  chrome.stderr.on('data', onData);
  chrome.stdout.on('data', onData);
});

const debugPort = new URL(wsUrl).port;
const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
const pageTarget = targets.find(t => t.type === 'page');
const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener('open', r, { once: true }));

let msgId = 0;
const pending = new Map();
const consoleErrors = [];
const pageErrors = [];
const failedRequests = [];

ws.addEventListener('message', (ev) => {
  const data = JSON.parse(ev.data);
  if (data.id && pending.has(data.id)) {
    const { resolve, reject } = pending.get(data.id);
    pending.delete(data.id);
    if (data.error) reject(new Error(data.error.message));
    else resolve(data.result);
  } else if (data.method === 'Runtime.consoleAPICalled') {
    if (data.params.type === 'error' || data.params.type === 'warning') {
      consoleErrors.push({ type: data.params.type, text: data.params.args.map(a => a.value ?? a.description).join(' ') });
    }
  } else if (data.method === 'Runtime.exceptionThrown') {
    pageErrors.push(data.params.exceptionDetails.exception?.description || data.params.exceptionDetails.text);
  } else if (data.method === 'Network.responseReceived') {
    if (data.params.response.status >= 400) {
      failedRequests.push({ url: data.params.response.url, status: data.params.response.status });
    }
  }
});

const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++msgId;
  pending.set(id, { resolve, reject });
  ws.send(JSON.stringify({ id, method, params }));
});

const evalJs = async (expr) => {
  const res = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
  return res.result?.value;
};

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const shot = async (name) => {
  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(shotDir, `${name}.png`), Buffer.from(data, 'base64'));
};

const auditLayout = async (label) => {
  return evalJs(`(() => {
    const html = document.documentElement;
    const overflowX = html.scrollWidth > window.innerWidth + 1;
    const svgOverlaps = [];
    document.querySelectorAll('svg').forEach((svg, sIdx) => {
      const texts = [...svg.querySelectorAll('text')].map(el => {
        const r = el.getBoundingClientRect();
        return { text: el.textContent.trim(), r };
      }).filter(t => t.r.width > 0 && t.r.height > 0);
      for (let i = 0; i < texts.length; i++) {
        for (let j = i + 1; j < texts.length; j++) {
          const a = texts[i].r, b = texts[j].r;
          const overlapW = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const overlapH = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (overlapW > 2 && overlapH > 2) {
            svgOverlaps.push({ svg: sIdx, a: texts[i].text, b: texts[j].text, overlapW: Math.round(overlapW), overlapH: Math.round(overlapH) });
          }
        }
      }
    });
    const cardOverflows = [];
    document.querySelectorAll('.card, .cal-cell, .topbar, .month-pills').forEach(el => {
      const cs = getComputedStyle(el);
      if (el.scrollWidth > el.clientWidth + 4 && cs.overflowX === 'visible') {
        cardOverflows.push({ cls: el.className, sw: el.scrollWidth, cw: el.clientWidth, text: (el.textContent || '').slice(0, 45) });
      }
      // Check bounding box against viewport only for elements outside intentional horizontal scroll containers (.cal-scroll)
      if (!el.closest('.cal-scroll')) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.right > window.innerWidth + 4 && cs.position !== 'fixed') {
          cardOverflows.push({ cls: el.className, right: Math.round(r.right), innerW: window.innerWidth, text: (el.textContent || '').slice(0, 45) });
        }
      }
    });
    document.querySelectorAll('.modal').forEach(el => {
      if (el.scrollWidth > el.clientWidth + 4) {
        cardOverflows.push({ cls: el.className, sw: el.scrollWidth, cw: el.clientWidth, text: (el.textContent || '').slice(0, 45) });
      }
    });
    const crushedMerchants = [];
    document.querySelectorAll('.tx-row .tx-merchant > span:first-child').forEach(span => {
      const r = span.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) return;
      const txt = (span.textContent || '').trim();
      if ((txt.length >= 8 || span.scrollWidth > span.clientWidth + 1) && r.width < 55) {
        crushedMerchants.push({ text: txt.slice(0, 30), width: Math.round(r.width) });
      }
    });
    const clippedPills = [];
    document.querySelectorAll('.filter-bar .pill-btn').forEach(btn => {
      const r = btn.getBoundingClientRect();
      if (r.width > 0 && r.right > window.innerWidth + 2) {
        clippedPills.push({ text: (btn.textContent || '').trim(), right: Math.round(r.right), innerW: window.innerWidth });
      }
    });
    return {
      label: ${JSON.stringify(label)},
      viewport: [window.innerWidth, window.innerHeight],
      scrollWidth: html.scrollWidth,
      overflowX,
      svgOverlaps,
      cardOverflows: cardOverflows.slice(0, 6),
      crushedMerchants: crushedMerchants.slice(0, 6),
      clippedPills: clippedPills.slice(0, 6),
      theme: html.getAttribute('data-theme'),
    };
  })()`);
};

try {
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 2, mobile: false });
  await send('Page.navigate', { url: baseUrl });
  await sleep(1200);

  const ensureTheme = async (target) => {
    const cur = await evalJs(`document.documentElement.getAttribute('data-theme')`);
    if (cur !== target) {
      await evalJs(`document.querySelector('[aria-label="Toggle Light or Dark theme"]')?.click()`);
      await sleep(250);
    }
  };
  await ensureTheme('dark');

  const report = [];
  const initInfo = await evalJs(`({
    title: document.querySelector('.page-title')?.textContent,
    subtitle: document.querySelector('.page-subtitle')?.textContent,
    tabs: [...document.querySelectorAll('.sidebar .nav-item')].map(b => b.textContent.trim()),
  })`);
  console.log('Init:', initInfo);

  // Switch to Nov 2026 (206 txs)
  await evalJs(`(() => {
    const btn = [...document.querySelectorAll('.month-pills .pill-btn')].find(b => b.textContent.includes('Nov 2026'));
    if (btn) btn.click();
  })()`);
  await sleep(500);

  const tabs = ['Dashboard', 'Cash Flow', 'Transactions', 'Categories', 'Recurrings', 'Investments', 'Goals', 'Accounts'];
  for (const t of tabs) {
    await evalJs(`(() => {
      const btn = [...document.querySelectorAll('.sidebar .nav-item')].find(b => b.textContent.includes(${JSON.stringify(t)}));
      if (btn) btn.click();
    })()`);
    await sleep(300);
    report.push(await auditLayout(`desktop_dark_${t}`));
    await shot(`desktop_dark_${t.toLowerCase().replace(/\s+/g, '_')}`);
    if (t === 'Recurrings') {
      await evalJs(`(() => {
        const btn = [...document.querySelectorAll('.pill-btn')].find(b => b.textContent.includes('Calendar'));
        if (btn) btn.click();
      })()`);
      await sleep(250);
      report.push(await auditLayout('desktop_dark_Recurrings_Calendar'));
      await shot('desktop_dark_recurrings_calendar');
    }
  }

  // Test keyboard triage on Transactions tab
  await evalJs(`(() => {
    const btn = [...document.querySelectorAll('.sidebar .nav-item')].find(b => b.textContent.includes('Transactions'));
    if (btn) btn.click();
  })()`);
  await sleep(300);

  const pressKey = async (key) => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key, text: key.length === 1 ? key : '' });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key });
    await sleep(160);
  };
  await pressKey('j');
  const focus1 = await evalJs(`document.querySelector('.tx-row.kb-focused')?.getAttribute('data-tx-id')`);
  await pressKey('j');
  const focus2 = await evalJs(`document.querySelector('.tx-row.kb-focused')?.getAttribute('data-tx-id')`);
  await pressKey('k');
  const focus3 = await evalJs(`document.querySelector('.tx-row.kb-focused')?.getAttribute('data-tx-id')`);
  await pressKey('c');
  const quickCatOpen = await evalJs(`Boolean(document.querySelector('[aria-label="Quick Change Category"]'))`);
  await pressKey('Escape');
  const quickCatClosed = await evalJs(`!document.querySelector('[aria-label="Quick Change Category"]')`);
  await pressKey('r');
  await sleep(300);
  const toastAfterR = await evalJs(`document.querySelector('.toast')?.textContent || null`);
  console.log('Keyboard triage test:', { focus1, focus2, focus3, quickCatOpen, quickCatClosed, toastAfterR });

  // Also test interactive cross-month AA reimbursement search in TxDetailDrawer
  await evalJs(`(() => {
    const btn = [...document.querySelectorAll('.sidebar .nav-item')].find(b => b.textContent.includes('Transactions'));
    if (btn) btn.click();
  })()`);
  await sleep(300);
  // Open first spending tx row
  await evalJs(`(() => {
    const row = document.querySelector('.tx-row');
    if (row) row.click();
  })()`);
  await sleep(250);
  await evalJs(`(() => {
    const btn = [...document.querySelectorAll('button')].find(b => b.textContent.includes('AA Reimburse') || b.textContent.includes('Offset Expense'));
    if (btn) btn.click();
  })()`);
  await sleep(350);
  const aaSearchInfo = await evalJs(`(() => {
    const inp = document.querySelector('[aria-label="Search pairing candidates"]');
    const sel = inp?.parentElement?.querySelector('select');
    return { hasSearchInput: Boolean(inp), optionCount: sel ? sel.options.length - 1 : 0 };
  })()`);
  console.log('Cross-month AA pairing UI:', aaSearchInfo);
  await pressKey('Escape');

  // Open CategoryTrendModal
  await evalJs(`(() => {
    const btn = [...document.querySelectorAll('.sidebar .nav-item')].find(b => b.textContent.includes('Categories'));
    if (btn) btn.click();
  })()`);
  await sleep(300);
  await evalJs(`(() => {
    const btn = [...document.querySelectorAll('button')].find(b => b.textContent.includes('Trend'));
    if (btn) btn.click();
  })()`);
  await sleep(300);
  report.push(await auditLayout('desktop_dark_CategoryTrendModal'));
  await shot('desktop_dark_cat_trend_modal');
  await pressKey('Escape');

  // Test CategoryEditorModal rollover_start_month & rollover_balance controls
  await evalJs(`document.querySelector('[aria-label="Edit Health & Wellness"]')?.click()`);
  await sleep(300);
  const catModalInitial = await evalJs(`({
    hasStart: Boolean(document.querySelector('#cat-rollover-start')),
    hasBalance: Boolean(document.querySelector('#cat-rollover-balance')),
    startVal: document.querySelector('#cat-rollover-start')?.value ?? null,
    balVal: document.querySelector('#cat-rollover-balance')?.value ?? null,
    modalText: document.querySelector('[aria-label="Edit Category"]')?.textContent || '',
  })`);
  const initialCarryMatch = catModalInitial.modalText.match(/Current carry-in:\s*([-+]?\$[0-9,]+\.\d{2})/);
  console.log('CategoryEditorModal initial (Health & Wellness):', {
    hasStart: catModalInitial.hasStart,
    hasBalance: catModalInitial.hasBalance,
    startVal: catModalInitial.startVal,
    balVal: catModalInitial.balVal,
    carryIn: initialCarryMatch?.[1] || null,
  });
  if (!catModalInitial.hasStart || !catModalInitial.hasBalance || !initialCarryMatch || !initialCarryMatch[1].startsWith('-$')) {
    throw new Error(`CategoryEditorModal missing rollover controls or negative carry-in preview: ${JSON.stringify({ ...catModalInitial, modalText: catModalInitial.modalText.slice(0, 160) })}`);
  }
  report.push(await auditLayout('desktop_dark_CategoryEditorModal'));
  await shot('desktop_dark_cat_editor_modal');

  // Click Reset to Nov '26, test non-multiple-of-10 budget ($325), set custom adjustment +125.50, toggle rollover off/on, and test text fallback validation
  await evalJs(`(() => {
    const resetBtn = [...document.querySelectorAll('[aria-label="Edit Category"] button')].find(b => b.textContent.includes('Reset to'));
    if (!resetBtn) throw new Error('Reset button not found');
    resetBtn.click();
  })()`);
  await sleep(150);
  const afterReset = await evalJs(`({
    startVal: document.querySelector('#cat-rollover-start')?.value,
    balVal: document.querySelector('#cat-rollover-balance')?.value,
  })`);
  if (afterReset.startVal !== '2026-11' || afterReset.balVal !== '0') {
    throw new Error(`Reset button failed: ${JSON.stringify(afterReset)}`);
  }
  await evalJs(`(() => {
    const setReactVal = (el, val) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    setReactVal(document.querySelector('#cat-budget'), '325');
    setReactVal(document.querySelector('#cat-rollover-balance'), '125.50');
  })()`);
  await sleep(120);

  // Toggle rollover checkbox OFF then back ON in same session — entered values must remain intact
  await evalJs(`(() => {
    const rollCb = [...document.querySelectorAll('[aria-label="Edit Category"] input[type="checkbox"]')][0];
    rollCb.click();
  })()`);
  await sleep(80);
  await evalJs(`(() => {
    const rollCb = [...document.querySelectorAll('[aria-label="Edit Category"] input[type="checkbox"]')][0];
    rollCb.click();
  })()`);
  await sleep(100);
  const afterToggle = await evalJs(`({
    startVal: document.querySelector('#cat-rollover-start')?.value,
    balVal: document.querySelector('#cat-rollover-balance')?.value,
  })`);
  if (afterToggle.startVal !== '2026-11' || afterToggle.balVal !== '125.50') {
    throw new Error(`Rollover toggle lost state: ${JSON.stringify(afterToggle)}`);
  }

  // Verify invalid YYYY-MM (2026-13) triggers inline JS validation alert, and 2-digit-year typo (0026-11)
  // is blocked both natively by min="1970-01" (rangeUnderflow) and by JS validation fallback
  await evalJs(`(() => {
    const inp = document.querySelector('#cat-rollover-start');
    inp.type = 'text';
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(inp, '2026-13');
    inp.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await sleep(80);
  await evalJs(`document.querySelector('[aria-label="Edit Category"] .btn-primary')?.click()`);
  await sleep(120);
  const badMonthAlert = await evalJs(`document.querySelector('[aria-label="Edit Category"] [role="alert"]')?.textContent || null`);
  if (!badMonthAlert || !badMonthAlert.includes('YYYY-MM')) {
    throw new Error(`Expected inline YYYY-MM validation alert for 2026-13, got: ${badMonthAlert}`);
  }

  await evalJs(`(() => {
    const inp = document.querySelector('#cat-rollover-start');
    inp.type = 'month';
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(inp, '0026-11');
    inp.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await sleep(80);
  const underflowCheck = await evalJs(`(() => {
    const inp = document.querySelector('#cat-rollover-start');
    return { rangeUnderflow: inp.validity.rangeUnderflow, valid: inp.validity.valid };
  })()`);
  if (!underflowCheck.rangeUnderflow || underflowCheck.valid) {
    throw new Error(`Expected min="1970-01" rangeUnderflow for 0026-11, got: ${JSON.stringify(underflowCheck)}`);
  }
  await evalJs(`document.querySelector('[aria-label="Edit Category"] .btn-primary')?.click()`);
  await sleep(120);
  const yearRangeAlert = await evalJs(`document.querySelector('[aria-label="Edit Category"] [role="alert"]')?.textContent || null`);
  if (!yearRangeAlert || !yearRangeAlert.includes('1970-01')) {
    throw new Error(`Expected JS fallback year-range alert for 0026-11, got: ${yearRangeAlert}`);
  }

  // Restore valid value 2026-11
  await evalJs(`(() => {
    const inp = document.querySelector('#cat-rollover-start');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(inp, '2026-11');
    inp.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await sleep(100);

  // Verify failed save displays inline alert cleanly without throwing an unhandled promise rejection
  await evalJs(`(() => {
    const origFetch = window.fetch;
    window.__restoreFetch = () => { window.fetch = origFetch; };
    window.fetch = async (url, opts) => {
      if (String(url).includes('app_update_category')) {
        window.fetch = origFetch;
        return new Response(JSON.stringify({ error: 'Simulated rejection' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
      }
      return origFetch(url, opts);
    };
  })()`);
  await evalJs(`document.querySelector('[aria-label="Edit Category"] .btn-primary')?.click()`);
  await sleep(300);
  const afterSimErr = await evalJs(`({
    stillOpen: Boolean(document.querySelector('[aria-label="Edit Category"]')),
    alertText: document.querySelector('[aria-label="Edit Category"] [role="alert"]')?.textContent || null,
  })`);
  if (!afterSimErr.stillOpen || !afterSimErr.alertText?.includes('Simulated rejection')) {
    throw new Error(`Expected inline error on failed save, got: ${JSON.stringify(afterSimErr)}`);
  }

  // Real save with budget=325 (non-multiple of 10!) + start=2026-11 + balance=125.50
  await evalJs(`document.querySelector('[aria-label="Edit Category"] .btn-primary')?.click()`);
  await sleep(450);

  // Re-open Health & Wellness to confirm persisted budget=325, rollover_start_month & rollover_balance
  await evalJs(`document.querySelector('[aria-label="Edit Health & Wellness"]')?.click()`);
  await sleep(300);
  const catModalSaved = await evalJs(`({
    budgetVal: document.querySelector('#cat-budget')?.value,
    startVal: document.querySelector('#cat-rollover-start')?.value,
    balVal: document.querySelector('#cat-rollover-balance')?.value,
    modalText: document.querySelector('[aria-label="Edit Category"]')?.textContent || '',
  })`);
  console.log('CategoryEditorModal persisted:', {
    budgetVal: catModalSaved.budgetVal,
    startVal: catModalSaved.startVal,
    balVal: catModalSaved.balVal,
    showsUpdatedCarry: catModalSaved.modalText.includes('+$125.50'),
  });
  if (catModalSaved.budgetVal !== '325' || catModalSaved.startVal !== '2026-11' || Number(catModalSaved.balVal) !== 125.5 || !catModalSaved.modalText.includes('+$125.50')) {
    throw new Error(`CategoryEditorModal rollover save did not persist: ${JSON.stringify(catModalSaved)}`);
  }

  // Test Clear button -> Save round-trip clears rollover_start_month to null (back to earliest history)
  await evalJs(`(() => {
    const clearBtn = [...document.querySelectorAll('[aria-label="Edit Category"] button')].find(b => b.textContent.trim() === 'Clear');
    if (!clearBtn) throw new Error('Clear button not found');
    clearBtn.click();
  })()`);
  await sleep(120);
  await evalJs(`document.querySelector('[aria-label="Edit Category"] .btn-primary')?.click()`);
  await sleep(450);
  await evalJs(`document.querySelector('[aria-label="Edit Health & Wellness"]')?.click()`);
  await sleep(300);
  const catModalCleared = await evalJs(`({
    startVal: document.querySelector('#cat-rollover-start')?.value,
    balVal: document.querySelector('#cat-rollover-balance')?.value,
    modalText: document.querySelector('[aria-label="Edit Category"]')?.textContent || '',
  })`);
  const clearedCarryMatch = catModalCleared.modalText.match(/Current carry-in:\s*([-+]?\$[0-9,]+\.\d{2})/);
  console.log('CategoryEditorModal after Clear + Save:', {
    startVal: catModalCleared.startVal,
    balVal: catModalCleared.balVal,
    revertedCarryIn: clearedCarryMatch?.[1] || null,
  });
  if (catModalCleared.startVal !== '' || !clearedCarryMatch || !clearedCarryMatch[1].startsWith('-$')) {
    throw new Error(`Clear -> Save did not reset rollover_start_month to earliest history: ${JSON.stringify(catModalCleared)}`);
  }

  // Restore budget=350 + Reset to 2026-11 + 125.50 for clean downstream shots
  await evalJs(`(() => {
    const resetBtn = [...document.querySelectorAll('[aria-label="Edit Category"] button')].find(b => b.textContent.includes('Reset to'));
    resetBtn.click();
  })()`);
  await sleep(100);
  await evalJs(`(() => {
    const setReactVal = (el, val) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    setReactVal(document.querySelector('#cat-budget'), '350');
    setReactVal(document.querySelector('#cat-rollover-balance'), '125.50');
  })()`);
  await sleep(120);
  await evalJs(`document.querySelector('[aria-label="Edit Category"] .btn-primary')?.click()`);
  await sleep(450);

  // Test creating a new category with rollover_start_month & negative rollover_balance
  await evalJs(`(() => {
    const btn = [...document.querySelectorAll('button')].find(b => b.textContent.includes('New Category'));
    if (btn) btn.click();
  })()`);
  await sleep(250);
  await evalJs(`(() => {
    const setReactVal = (el, val) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    setReactVal(document.querySelector('#cat-name'), 'QA Rollover Cat');
    const rollCb = [...document.querySelectorAll('[aria-label="New Category"] input[type="checkbox"]')][0];
    rollCb.click();
  })()`);
  await sleep(150);
  await evalJs(`(() => {
    const setReactVal = (el, val) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    setReactVal(document.querySelector('#cat-rollover-start'), '2026-11');
    setReactVal(document.querySelector('#cat-rollover-balance'), '-42.25');
  })()`);
  await sleep(120);
  await evalJs(`document.querySelector('[aria-label="New Category"] .btn-primary')?.click()`);
  await sleep(450);
  const newCatCreated = await evalJs(`Boolean(document.querySelector('[aria-label="Edit QA Rollover Cat"]')) && document.body.textContent.includes('-$42.25')`);
  console.log('CategoryEditorModal create with rollover:', { newCatCreated });
  if (!newCatCreated) {
    throw new Error('Failed to create new category with rollover_start_month & rollover_balance');
  }

  // Switch to LIGHT theme
  await ensureTheme('light');
  for (const t of ['Dashboard', 'Cash Flow', 'Categories', 'Recurrings', 'Investments']) {
    await evalJs(`(() => {
      const btn = [...document.querySelectorAll('.sidebar .nav-item')].find(b => b.textContent.includes(${JSON.stringify(t)}));
      if (btn) btn.click();
    })()`);
    await sleep(300);
    report.push(await auditLayout(`desktop_light_${t}`));
    await shot(`desktop_light_${t.toLowerCase().replace(/\s+/g, '_')}`);
    if (t === 'Categories') {
      await evalJs(`document.querySelector('[aria-label="Edit Health & Wellness"]')?.click()`);
      await sleep(250);
      const lightDelColor = await evalJs(`(() => {
        const delBtn = [...document.querySelectorAll('[aria-label="Edit Category"] button')].find(b => b.textContent.includes('Delete'));
        return delBtn ? getComputedStyle(delBtn).color : null;
      })()`);
      console.log('Light Theme CategoryEditorModal Delete color:', lightDelColor);
      if (lightDelColor !== 'rgb(190, 18, 60)') {
        throw new Error(`Expected WCAG AA light-theme rose rgb(190, 18, 60) on Delete button, got ${lightDelColor}`);
      }
      report.push(await auditLayout('desktop_light_CategoryEditorModal'));
      await shot('desktop_light_cat_editor_modal');
      await pressKey('Escape');
    }
  }

  // Test Narrow Side Panes (380x800, 420x860, and 460x900)
  await ensureTheme('dark');
  for (const [vw, vh] of [[380, 800], [420, 860], [460, 900]]) {
    await send('Emulation.setDeviceMetricsOverride', { width: vw, height: vh, deviceScaleFactor: 2, mobile: false });
    await sleep(300);
    for (const t of ['Dashboard', 'Cash Flow', 'Transactions', 'Categories', 'Recurrings', 'Investments', 'Goals', 'Accounts']) {
      await evalJs(`(() => {
        const btn = [...document.querySelectorAll('.mobile-nav .mobile-tab')].find(b => b.textContent.includes(${JSON.stringify(t)}));
        if (btn) btn.click();
      })()`);
      await sleep(250);
      report.push(await auditLayout(`sidepane_${vw}_${t}`));
      if (vw === 460 || (vw === 380 && (t === 'Dashboard' || t === 'Transactions'))) {
        await shot(`sidepane_${vw}_${t.toLowerCase().replace(/\s+/g, '_')}`);
      }
      if (vw === 460 && t === 'Categories') {
        await evalJs(`document.querySelector('[aria-label="Edit Health & Wellness"]')?.click()`);
        await sleep(250);
        report.push(await auditLayout('sidepane_460_CategoryEditorModal'));
        await shot('sidepane_460_cat_editor_modal');
        await pressKey('Escape');
      }
      if (vw === 460 && t === 'Recurrings') {
        await evalJs(`(() => {
          const btn = [...document.querySelectorAll('.pill-btn')].find(b => b.textContent.includes('Calendar'));
          if (btn) btn.click();
        })()`);
        await sleep(250);
        report.push(await auditLayout('sidepane_460_Recurrings_Calendar'));
        await shot('sidepane_460_recurrings_calendar');
      }
    }
  }

  console.log('\n=== AUDIT SUMMARY ===');
  let totalIssues = 0;
  for (const r of report) {
    const issues = [];
    if (r.overflowX) issues.push(`OVERFLOW_X(${r.scrollWidth}>${r.viewport[0]})`);
    if (r.svgOverlaps.length) issues.push(`SVG_OVERLAPS(${JSON.stringify(r.svgOverlaps)})`);
    if (r.cardOverflows.length) issues.push(`CARD_OVERFLOW(${JSON.stringify(r.cardOverflows)})`);
    if (r.crushedMerchants?.length) issues.push(`CRUSHED_MERCHANTS(${JSON.stringify(r.crushedMerchants)})`);
    if (r.clippedPills?.length) issues.push(`CLIPPED_PILLS(${JSON.stringify(r.clippedPills)})`);
    if (issues.length) {
      totalIssues += issues.length;
      console.log('ISSUE:', r.label, issues.join(' | '));
    } else {
      console.log('OK:   ', r.label);
    }
  }
  console.log('Console errors/warnings:', consoleErrors);
  console.log('Page exceptions:', pageErrors);
  console.log('Failed HTTP requests:', failedRequests);
  if (totalIssues > 0 || consoleErrors.length > 0 || pageErrors.length > 0 || failedRequests.length > 0) {
    process.exitCode = 1;
  }
} finally {
  try { ws.close(); } catch {}
  try {
    chrome.kill('SIGTERM');
    await new Promise(r => chrome.once('exit', r));
  } catch {}
  await new Promise(r => server.close(r));
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
}
