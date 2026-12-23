import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = path.resolve(__dirname, '..');
export const DEFAULT_DB_PATH = process.env.AGY_COPILOT_DB || path.join(PROJECT_ROOT, 'data', 'copilot.db');

export const DEFAULT_CATEGORIES = [
  { id: 'housing', name: 'Housing & Rent', emoji: '🏠', color: '#6366F1', parent_group: 'Essentials', monthly_budget: 2500, rollover_enabled: 0, sort_order: 1 },
  { id: 'groceries', name: 'Groceries', emoji: '🛒', color: '#10B981', parent_group: 'Essentials', monthly_budget: 1200, rollover_enabled: 1, sort_order: 2 },
  { id: 'dining', name: 'Dining & Drinks', emoji: '🍜', color: '#F59E0B', parent_group: 'Lifestyle', monthly_budget: 700, rollover_enabled: 1, sort_order: 3 },
  { id: 'kids_education', name: 'Kids & Education', emoji: '🎓', color: '#EC4899', parent_group: 'Family', monthly_budget: 2600, rollover_enabled: 1, sort_order: 4 },
  { id: 'shopping', name: 'Shopping', emoji: '🛍️', color: '#8B5CF6', parent_group: 'Lifestyle', monthly_budget: 1200, rollover_enabled: 1, sort_order: 5 },
  { id: 'travel', name: 'Travel & Ski', emoji: '✈️', color: '#0EA5E9', parent_group: 'Lifestyle', monthly_budget: 1500, rollover_enabled: 1, sort_order: 6 },
  { id: 'entertainment', name: 'Entertainment', emoji: '🎡', color: '#F43F5E', parent_group: 'Lifestyle', monthly_budget: 450, rollover_enabled: 0, sort_order: 7 },
  { id: 'transportation', name: 'Auto & Parking', emoji: '🚗', color: '#14B8A6', parent_group: 'Essentials', monthly_budget: 300, rollover_enabled: 0, sort_order: 8 },
  { id: 'bills_utilities', name: 'Bills & Insurance', emoji: '⚡', color: '#64748B', parent_group: 'Essentials', monthly_budget: 450, rollover_enabled: 0, sort_order: 9 },
  { id: 'health_wellness', name: 'Health & Wellness', emoji: '💊', color: '#22C55E', parent_group: 'Essentials', monthly_budget: 350, rollover_enabled: 1, sort_order: 10 },
  { id: 'subscriptions', name: 'Subscriptions', emoji: '🔄', color: '#A855F7', parent_group: 'Lifestyle', monthly_budget: 200, rollover_enabled: 0, sort_order: 11 },
  { id: 'gifts_donations', name: 'Gifts & Family', emoji: '🎁', color: '#FB7185', parent_group: 'Family', monthly_budget: 500, rollover_enabled: 1, sort_order: 12 },
  { id: 'services', name: 'Services & Home', emoji: '🧰', color: '#38BDF8', parent_group: 'Essentials', monthly_budget: 300, rollover_enabled: 0, sort_order: 13 },
  { id: 'other', name: 'Other', emoji: '📦', color: '#94A3B8', parent_group: 'Other', monthly_budget: 300, rollover_enabled: 0, sort_order: 14 },
  { id: 'taxes', name: 'Taxes', emoji: '🏛️', color: '#94A3B8', parent_group: 'Other', monthly_budget: 0, rollover_enabled: 0, exclude_from_budget: 1, sort_order: 15 },
];

export const DEFAULT_RULES = [
  { id: 'rule-kiwico', match_pattern: 'kiwico', rename_to: 'KiwiCo', category_id: 'kids_education', tx_type: 'regular', mark_recurring: 1, priority: 10 },
  { id: 'rule-weee', match_pattern: 'weee!', rename_to: 'Weee!', category_id: 'groceries', tx_type: 'regular', mark_recurring: 0, priority: 15 },
  { id: 'rule-wholefoods', match_pattern: 'whole foods', rename_to: 'Whole Foods', category_id: 'groceries', tx_type: 'regular', mark_recurring: 0, priority: 15 },
  { id: 'rule-yami', match_pattern: 'yami', rename_to: 'Yami', category_id: 'groceries', tx_type: 'regular', mark_recurring: 0, priority: 15 },
  { id: 'rule-costco', match_pattern: 'costco', rename_to: 'Costco', category_id: 'groceries', tx_type: 'regular', mark_recurring: 0, priority: 15 },
  { id: 'rule-traderjoes', match_pattern: 'trader joe', rename_to: "Trader Joe's", category_id: 'groceries', tx_type: 'regular', mark_recurring: 0, priority: 15 },
  { id: 'rule-vail', match_pattern: 'vail resorts', rename_to: 'Vail Resorts (Epic Pass)', category_id: 'travel', tx_type: 'regular', mark_recurring: 0, priority: 15 },
  { id: 'rule-southwest', match_pattern: 'southwest', rename_to: 'Southwest Airlines', category_id: 'travel', tx_type: 'regular', mark_recurring: 0, priority: 15 },
  { id: 'rule-metlife', match_pattern: 'metlife', rename_to: 'MetLife Insurance', category_id: 'bills_utilities', tx_type: null, mark_recurring: 1, priority: 15 },
  { id: 'rule-progressive', match_pattern: 'progressive', rename_to: 'Progressive Insurance', category_id: 'bills_utilities', tx_type: 'regular', mark_recurring: 0, priority: 15 },
  { id: 'rule-att', match_pattern: 'at&t', rename_to: 'AT&T', category_id: 'bills_utilities', tx_type: 'regular', mark_recurring: 1, priority: 15 },
  { id: 'rule-99-ranch', match_pattern: '99 ranch', rename_to: '99 Ranch Market', category_id: 'groceries', tx_type: 'regular', mark_recurring: 0, priority: 15 },
  { id: 'rule-weee-inc', match_pattern: 'weee inc', rename_to: 'Weee!', category_id: 'groceries', tx_type: 'regular', mark_recurring: 0, priority: 15 },
  { id: 'rule-burger-king', match_pattern: 'burger king', rename_to: 'Burger King', category_id: 'dining', tx_type: 'regular', mark_recurring: 0, priority: 18 },
  { id: 'rule-hm', match_pattern: 'h&m', rename_to: 'H&M', category_id: 'shopping', tx_type: 'regular', mark_recurring: 0, priority: 20 },
  { id: 'rule-dyson', match_pattern: 'dyson direct', rename_to: 'Dyson', category_id: 'shopping', tx_type: 'regular', mark_recurring: 0, priority: 20 },
  { id: 'rule-circle-k', match_pattern: 'circle k', rename_to: 'Circle K', category_id: 'transportation', tx_type: 'regular', mark_recurring: 0, priority: 20 },
  { id: 'rule-jiffy-lube', match_pattern: 'jiffy lube', rename_to: 'Jiffy Lube', category_id: 'transportation', tx_type: 'regular', mark_recurring: 0, priority: 20 },
  { id: 'rule-google-play', match_pattern: 'google*play pass', rename_to: 'Google Play Pass', category_id: 'subscriptions', tx_type: 'regular', mark_recurring: 1, priority: 15 },
  { id: 'rule-disney', match_pattern: 'disney+', rename_to: 'Disney+', category_id: 'subscriptions', tx_type: 'regular', mark_recurring: 1, priority: 15 },
  { id: 'rule-peppa', match_pattern: 'peppa pig theme', rename_to: 'Peppa Pig Theme Park', category_id: 'entertainment', tx_type: 'regular', mark_recurring: 0, priority: 15 },
  { id: 'rule-michaels', match_pattern: 'michaels arts', rename_to: 'Michaels', category_id: 'shopping', tx_type: 'regular', mark_recurring: 0, priority: 20 },
  { id: 'rule-carters', match_pattern: "carter's", rename_to: "Carter's", category_id: 'shopping', tx_type: 'regular', mark_recurring: 0, priority: 20 },
  { id: 'rule-amazon', match_pattern: 'amazon', rename_to: 'Amazon', category_id: 'shopping', tx_type: 'regular', mark_recurring: 0, priority: 20 },
  { id: 'rule-target', match_pattern: 'target', rename_to: 'Target', category_id: 'shopping', tx_type: 'regular', mark_recurring: 0, priority: 20 },
  { id: 'rule-cvs', match_pattern: 'cvs', rename_to: 'CVS Pharmacy', category_id: 'health_wellness', tx_type: 'regular', mark_recurring: 0, priority: 20 },
  { id: 'rule-laz', match_pattern: 'laz parking', rename_to: 'LAZ Parking', category_id: 'transportation', tx_type: 'regular', mark_recurring: 0, priority: 20 },
  { id: 'rule-parkwhiz', match_pattern: 'parkwhiz', rename_to: 'ParkWhiz', category_id: 'transportation', tx_type: 'regular', mark_recurring: 0, priority: 20 },
  // Generic interest & HSA income
  { id: 'rule-interest', match_pattern: 'interest earned', rename_to: 'Interest Earned', category_id: 'other', tx_type: 'income', mark_recurring: 0, priority: 5 },
  { id: 'rule-interest-paid', match_pattern: 'paid_interest', rename_to: 'Wealthfront Interest', category_id: 'other', tx_type: 'income', mark_recurring: 0, priority: 5 },
  { id: 'rule-interest-pay', match_pattern: 'interest payment', rename_to: 'Bank Interest', category_id: 'other', tx_type: 'income', mark_recurring: 0, priority: 6 },
  // Internal transfers & credit card payments
  { id: 'rule-cc-pay-rh', match_pattern: 'robinhood credit card payment', rename_to: 'Robinhood Card Payment', category_id: 'other', tx_type: 'transfer', mark_recurring: 0, priority: 5 },
  { id: 'rule-cardmember-pymt', match_pattern: 'cardmember serv pymt', rename_to: 'Chase Cardmember Payment', category_id: 'other', tx_type: 'transfer', mark_recurring: 0, priority: 5 },
  { id: 'rule-to-chase', match_pattern: 'to chase', rename_to: 'Chase Card Payment', category_id: 'other', tx_type: 'transfer', mark_recurring: 0, priority: 5 },
  { id: 'rule-to-usbank', match_pattern: 'to u.s. bank', rename_to: 'U.S. Bank Payment', category_id: 'other', tx_type: 'transfer', mark_recurring: 0, priority: 5 },
  { id: 'rule-to-discover', match_pattern: 'to discover', rename_to: 'Discover Card Payment', category_id: 'other', tx_type: 'transfer', mark_recurring: 0, priority: 5 },
  { id: 'rule-to-rh', match_pattern: 'to robinhood', rename_to: 'Transfer to Robinhood Brokerage', category_id: 'other', tx_type: 'transfer', mark_recurring: 0, priority: 5 },
  { id: 'rule-from-chase', match_pattern: 'from chase', rename_to: 'Internal Transfer from Chase', category_id: 'other', tx_type: 'transfer', mark_recurring: 0, priority: 5 },
  { id: 'rule-from-jpm', match_pattern: 'from jpmorgan', rename_to: 'Internal Transfer from Chase', category_id: 'other', tx_type: 'transfer', mark_recurring: 0, priority: 5 },
  { id: 'rule-from-wf', match_pattern: 'from wealthfront', rename_to: 'Internal Transfer from Wealthfront', category_id: 'other', tx_type: 'transfer', mark_recurring: 0, priority: 5 },
  { id: 'rule-from-usbank', match_pattern: 'from u.s. bank', rename_to: 'Internal Transfer from U.S. Bank', category_id: 'other', tx_type: 'transfer', mark_recurring: 0, priority: 5 },
  { id: 'rule-from-rh', match_pattern: 'from robinhood', rename_to: 'Internal Transfer from Robinhood', category_id: 'other', tx_type: 'transfer', mark_recurring: 0, priority: 5 },
  { id: 'rule-from-discover', match_pattern: 'from discover', rename_to: 'Discover Card Refund Transfer', category_id: 'other', tx_type: 'transfer', mark_recurring: 0, priority: 5 },
  { id: 'rule-maint-fee', match_pattern: 'monthly maintenance fee', rename_to: 'Monthly Maintenance Fee (Waived)', category_id: 'bills_utilities', tx_type: 'transfer', mark_recurring: 0, priority: 5 },
  { id: 'rule-to-checking', match_pattern: 'to personal checking', rename_to: 'Internal Transfer to Checking', category_id: 'other', tx_type: 'transfer', mark_recurring: 0, priority: 5 },
  { id: 'rule-from-savings', match_pattern: 'from personal savings', rename_to: 'Internal Transfer from Savings', category_id: 'other', tx_type: 'transfer', mark_recurring: 0, priority: 5 },
  { id: 'rule-autopay', match_pattern: 'automatic payment', rename_to: 'Card AutoPay', category_id: 'other', tx_type: 'transfer', mark_recurring: 0, priority: 5 },
  { id: 'rule-bill-pay', match_pattern: 'bill payment', rename_to: 'Card Bill Payment', category_id: 'other', tx_type: 'transfer', mark_recurring: 0, priority: 5 },
  { id: 'rule-payment-thank', match_pattern: 'payment thank you', rename_to: 'Credit Card Payment', category_id: 'other', tx_type: 'transfer', mark_recurring: 0, priority: 5 },
  // Taxes (excluded from monthly operating budget)
  { id: 'rule-irs', match_pattern: 'internal revenue service', rename_to: 'IRS Tax Payment', category_id: 'taxes', tx_type: 'regular', mark_recurring: 0, priority: 10 },
  { id: 'rule-irs-usatax', match_pattern: 'irs usataxpymt', rename_to: 'IRS Tax Payment', category_id: 'taxes', tx_type: 'regular', mark_recurring: 0, priority: 10 },
  { id: 'rule-ftb', match_pattern: 'franchise tax bo', rename_to: 'Franchise Tax Board', category_id: 'taxes', tx_type: 'regular', mark_recurring: 0, priority: 10 },
  // HSA reimbursement parity
  { id: 'rule-healthequity', match_pattern: 'healthequity inc', rename_to: 'HealthEquity HSA Reimb', category_id: 'other', tx_type: 'income', mark_recurring: 0, priority: 5 },
  // Travel & credit card refund / statement credit alignment
  { id: 'rule-southwes', match_pattern: 'southwes', rename_to: 'Southwest Airlines', category_id: 'travel', tx_type: 'regular', mark_recurring: 0, priority: 16 },
  { id: 'rule-united-016', match_pattern: 'united 016', rename_to: 'United Airlines', category_id: 'travel', tx_type: 'regular', mark_recurring: 0, priority: 15 },
  { id: 'rule-booking-com', match_pattern: 'booking.com', rename_to: 'Booking.com', category_id: 'travel', tx_type: 'regular', mark_recurring: 0, priority: 15 },
  { id: 'rule-travel-credit', match_pattern: 'travel credit', rename_to: null, category_id: 'travel', tx_type: 'regular', mark_recurring: 0, priority: 15 },
  { id: 'rule-travel-center-credit', match_pattern: 'travel center credit', rename_to: null, category_id: 'travel', tx_type: 'regular', mark_recurring: 0, priority: 15 },
  { id: 'rule-the-edit', match_pattern: 'the edit', rename_to: null, category_id: 'travel', tx_type: 'regular', mark_recurring: 0, priority: 15 },
  { id: 'rule-select-hotels', match_pattern: 'select hotels credit', rename_to: null, category_id: 'travel', tx_type: 'regular', mark_recurring: 0, priority: 15 },
  { id: 'rule-global-entry', match_pattern: 'global entry', rename_to: null, category_id: 'travel', tx_type: 'regular', mark_recurring: 0, priority: 15 },
  { id: 'rule-realtime-rewards', match_pattern: 'real-time rewards', rename_to: null, category_id: 'travel', tx_type: 'regular', mark_recurring: 0, priority: 15 },
  { id: 'rule-whoop', match_pattern: 'whoop', rename_to: 'WHOOP', category_id: 'health_wellness', tx_type: 'regular', mark_recurring: 0, priority: 15 },
  { id: 'rule-ikon-pass', match_pattern: 'ikon pass', rename_to: 'Ikon Pass', category_id: 'entertainment', tx_type: 'regular', mark_recurring: 0, priority: 15 },
  { id: 'rule-geico', match_pattern: 'geico', rename_to: 'GEICO Insurance', category_id: 'bills_utilities', tx_type: 'regular', mark_recurring: 0, priority: 15 },
];

const V2_1_ADDITIVE_CATEGORY_IDS = new Set(['taxes']);
const V2_1_ADDITIVE_RULE_IDS = new Set([
  'rule-irs',
  'rule-irs-usatax',
  'rule-ftb',
  'rule-healthequity',
  'rule-southwes',
  'rule-united-016',
  'rule-booking-com',
  'rule-travel-credit',
  'rule-travel-center-credit',
  'rule-the-edit',
  'rule-select-hotels',
  'rule-global-entry',
  'rule-realtime-rewards',
  'rule-whoop',
  'rule-ikon-pass',
  'rule-geico',
]);

export const ASSET_GROUPS = new Set(['cash', 'investments', 'real_estate', 'vehicles', 'other_assets']);
export const MANUAL_ASSET_GROUPS = new Set(['real_estate', 'vehicles', 'other_assets']);
export const LIABILITY_GROUPS = new Set(['credit', 'loans']);

const YM_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const ISO_DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

const _dbPaths = new WeakMap(); // DatabaseSync -> resolved dbPath or ':memory:'

export function getDataDir(dbOrPath = null) {
  let target = dbOrPath;
  if (target && typeof target === 'object') {
    target = _dbPaths.get(target) || null;
  }
  if (typeof target === 'string' && target && target !== ':memory:') {
    const resolved = path.resolve(target);
    try {
      if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) return resolved;
    } catch { /* ignore */ }
    return path.dirname(resolved);
  }
  if (process.env.AGY_COPILOT_DATA_DIR) return process.env.AGY_COPILOT_DATA_DIR;
  if (process.env.AGY_COPILOT_DB && process.env.AGY_COPILOT_DB !== ':memory:') {
    return path.dirname(path.resolve(process.env.AGY_COPILOT_DB));
  }
  return path.dirname(DEFAULT_DB_PATH);
}

/**
 * Load user-local personal rules & patterns from `<dataDir>/personal_rules.json` (gitignored).
 * Accepts a dbPath string, an open DatabaseSync handle (from getDb), or null/undefined (default data dir).
 * Never throws when the file is missing or malformed so fresh open-source clones work out of the box.
 */
export function loadPersonalConfig(dbOrPath = null) {
  let target = dbOrPath;
  if (target && typeof target === 'object') {
    target = _dbPaths.get(target) || null;
  }
  if (target === ':memory:') {
    return { rules: [], self_transfer_patterns: [], recurring_merchants: [], extra_keywords: {}, _hash: null, _path: null };
  }
  const dir = getDataDir(target);
  const cfgPath = path.join(dir, 'personal_rules.json');
  if (!fs.existsSync(cfgPath)) {
    return { rules: [], self_transfer_patterns: [], recurring_merchants: [], extra_keywords: {}, _hash: null, _path: cfgPath };
  }
  try {
    const raw = fs.readFileSync(cfgPath, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { rules: [], self_transfer_patterns: [], recurring_merchants: [], extra_keywords: {}, _hash: null, _path: cfgPath };
    }
    const rules = Array.isArray(parsed.rules)
      ? parsed.rules.filter(r => r && typeof r === 'object' && typeof r.match_pattern === 'string' && r.match_pattern.trim())
      : [];
    const self_transfer_patterns = Array.isArray(parsed.self_transfer_patterns)
      ? parsed.self_transfer_patterns.map(s => String(s || '').trim().toLowerCase()).filter(Boolean)
      : [];
    const recurring_merchants = Array.isArray(parsed.recurring_merchants)
      ? parsed.recurring_merchants
          .filter(m => m && typeof m === 'object' && typeof m.match === 'string' && m.match.trim())
          .map(m => ({
            match: m.match.trim().toLowerCase(),
            freq: String(m.freq || 'monthly').toLowerCase(),
            ...(m.dayOfMonth !== undefined && m.dayOfMonth !== null && Number.isInteger(Number(m.dayOfMonth)) && Number(m.dayOfMonth) >= 1 && Number(m.dayOfMonth) <= 31
              ? { dayOfMonth: Number(m.dayOfMonth) }
              : {}),
          }))
      : [];
    const extra_keywords = {};
    if (parsed.extra_keywords && typeof parsed.extra_keywords === 'object' && !Array.isArray(parsed.extra_keywords)) {
      for (const [catId, words] of Object.entries(parsed.extra_keywords)) {
        if (Array.isArray(words)) {
          const clean = words.map(w => String(w || '').trim().toLowerCase()).filter(Boolean);
          if (clean.length > 0) extra_keywords[catId] = clean;
        }
      }
    }
    const _hash = crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16);
    return { rules, self_transfer_patterns, recurring_merchants, extra_keywords, _hash, _path: cfgPath };
  } catch {
    return { rules: [], self_transfer_patterns: [], recurring_merchants: [], extra_keywords: {}, _hash: null, _path: cfgPath };
  }
}

/**
 * Compound a map of real monthly step returns (%) (keyed by 'YYYY-MM') across the contiguous range
 * from months[0] through months[months.length - 1].
 * By default (includeFirstMonth=false) anchors months[0] at 100 (for snapshot-to-snapshot comparisons);
 * with includeFirstMonth=true compounds starting from 100 prior to months[0] so months[0]'s return is included.
 * Returns an empty Map if no valid benchmark/returns data exists (never fabricates fake returns).
 */
export function buildSp500IndexMap(months, monthlyReturns = null, { includeFirstMonth = false } = {}) {
  const map = new Map();
  if (!months || months.length === 0 || !monthlyReturns || typeof monthlyReturns !== 'object') {
    return map;
  }
  const fullRange = listMonthsBetween(months[0], months[months.length - 1]);
  if (fullRange.length === 0) return map;

  const hasAnyValid = fullRange.some(ym => {
    const raw = monthlyReturns[ym];
    return raw !== undefined && raw !== null && raw !== '' && Number.isFinite(Number(raw));
  });
  if (!hasAnyValid) return map;

  let level = 100;
  const startIdx = includeFirstMonth ? 0 : 1;
  if (!includeFirstMonth) {
    map.set(fullRange[0], level);
  }
  for (let i = startIdx; i < fullRange.length; i++) {
    const ym = fullRange[i];
    const raw = monthlyReturns[ym];
    if (raw !== undefined && raw !== null && raw !== '') {
      const step = Number(raw);
      if (Number.isFinite(step)) {
        level = level * (1 + step / 100);
      }
    }
    map.set(ym, level);
  }
  return map;
}

export function monthDiff(ymA, ymB) {
  const [y1, m1] = String(ymA || '').split('-').map(Number);
  const [y2, m2] = String(ymB || '').split('-').map(Number);
  if (!y1 || !m1 || !y2 || !m2) return 0;
  return (y1 - y2) * 12 + (m1 - m2);
}

const _dbCache = new Map(); // resolvedPath -> { db, ino }
let _savepointSeq = 0;

function isDbOpen(db) {
  try {
    db.prepare('SELECT 1').get();
    return true;
  } catch {
    return false;
  }
}

export function withTransaction(db, fn) {
  const sp = `sp_${++_savepointSeq}_${process.pid}`;
  db.exec(`SAVEPOINT ${sp};`);
  try {
    const result = fn();
    if (result && typeof result.then === 'function') {
      result.catch(() => {});
      throw new Error('withTransaction does not support async callbacks');
    }
    db.exec(`RELEASE SAVEPOINT ${sp};`);
    return result;
  } catch (err) {
    try {
      db.exec(`ROLLBACK TO SAVEPOINT ${sp};`);
      db.exec(`RELEASE SAVEPOINT ${sp};`);
    } catch {
      // ignore if handle is already closed
    }
    throw err;
  }
}

export function getTodayIso(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function subtractDays(isoDate, days) {
  const dt = new Date(`${String(isoDate).slice(0, 10)}T12:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() - Number(days || 0));
  return dt.toISOString().slice(0, 10);
}

export function addMonths(ym, delta) {
  const [y, m] = String(ym).split('-').map(Number);
  if (!Number.isInteger(y) || y < 1 || !Number.isInteger(m) || m < 1 || m > 12) return ym;
  const dt = new Date(Date.UTC(2000, 0, 1));
  dt.setUTCFullYear(y, m - 1 + delta, 1);
  return `${String(dt.getUTCFullYear()).padStart(4, '0')}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function daysInYearMonth(ym) {
  const [y, m] = String(ym).split('-').map(Number);
  if (!y || !m) return 30;
  return new Date(y, m, 0).getDate();
}

export function listMonthsBetween(startYm, endYm) {
  const out = [];
  if (!YM_RE.test(String(startYm || '')) || !YM_RE.test(String(endYm || '')) || startYm > endYm) return out;
  let cur = startYm;
  let guard = 0;
  while (cur <= endYm && guard < 120) {
    out.push(cur);
    const next = addMonths(cur, 1);
    if (next === cur) break;
    cur = next;
    guard++;
  }
  return out;
}

export function getDb(dbPath = DEFAULT_DB_PATH) {
  if (dbPath === ':memory:') {
    const db = new DatabaseSync(':memory:');
    _dbPaths.set(db, ':memory:');
    db.exec('PRAGMA busy_timeout = 5000;');
    db.exec('PRAGMA foreign_keys = ON;');
    initSchema(db, ':memory:');
    return db;
  }

  const resolved = path.resolve(dbPath);
  const cached = _dbCache.get(resolved);
  if (cached) {
    let currentIno = null;
    try {
      currentIno = fs.statSync(resolved).ino;
    } catch {
      currentIno = null;
    }
    if (currentIno !== null && currentIno === cached.ino && isDbOpen(cached.db)) {
      return cached.db;
    }
    try { cached.db.close(); } catch { /* ignore */ }
    _dbCache.delete(resolved);
  }

  // Opportunistically prune closed handles from temporary test DBs
  if (_dbCache.size > 32) {
    for (const [k, v] of _dbCache.entries()) {
      if (!isDbOpen(v.db)) _dbCache.delete(k);
    }
  }

  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  const db = new DatabaseSync(resolved);
  _dbPaths.set(db, resolved);
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  initSchema(db, resolved);
  const ino = fs.statSync(resolved).ino;
  _dbCache.set(resolved, { db, ino });
  return db;
}

function ensureColumn(db, table, col, defSql) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some(c => c.name === col)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${defSql};`);
  }
}

export function initSchema(db, dbPath = null) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      institution TEXT NOT NULL,
      account_group TEXT NOT NULL,
      type TEXT,
      subtype TEXT,
      mask TEXT DEFAULT '',
      alt_mask TEXT DEFAULT '',
      balance REAL NOT NULL DEFAULT 0,
      credit_limit REAL,
      currency TEXT DEFAULT 'USD',
      source TEXT DEFAULT 'chatgpt',
      is_hidden INTEGER DEFAULT 0,
      last_synced_at TEXT,
      updated_at TEXT
    );

    CREATE TABLE IF NOT EXISTS categories (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      emoji TEXT NOT NULL,
      color TEXT NOT NULL,
      parent_group TEXT DEFAULT 'Lifestyle',
      monthly_budget REAL NOT NULL DEFAULT 0,
      rollover_enabled INTEGER NOT NULL DEFAULT 0,
      rollover_balance REAL NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id TEXT PRIMARY KEY,
      external_id TEXT UNIQUE,
      fingerprint TEXT,
      date TEXT NOT NULL,
      datetime TEXT,
      raw_merchant TEXT NOT NULL,
      merchant TEXT NOT NULL,
      amount REAL NOT NULL,
      currency TEXT DEFAULT 'USD',
      account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
      account_name TEXT,
      account_mask TEXT DEFAULT '',
      tx_type TEXT NOT NULL DEFAULT 'regular',
      category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
      original_category TEXT,
      pending INTEGER NOT NULL DEFAULT 0,
      reviewed INTEGER NOT NULL DEFAULT 0,
      is_recurring INTEGER NOT NULL DEFAULT 0,
      recurring_id TEXT,
      excluded INTEGER NOT NULL DEFAULT 0,
      notes TEXT DEFAULT '',
      tags TEXT DEFAULT '[]',
      split_parent_id TEXT,
      source TEXT NOT NULL DEFAULT 'chatgpt',
      created_at TEXT,
      updated_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_tx_date ON transactions(date DESC);
    CREATE INDEX IF NOT EXISTS idx_tx_account ON transactions(account_id);
    CREATE INDEX IF NOT EXISTS idx_tx_category ON transactions(category_id);
    CREATE INDEX IF NOT EXISTS idx_tx_type ON transactions(tx_type);
    CREATE INDEX IF NOT EXISTS idx_tx_reviewed ON transactions(reviewed);
    CREATE INDEX IF NOT EXISTS idx_tx_fp ON transactions(fingerprint);

    CREATE TABLE IF NOT EXISTS rules (
      id TEXT PRIMARY KEY,
      match_pattern TEXT NOT NULL,
      rename_to TEXT,
      category_id TEXT,
      tx_type TEXT,
      mark_recurring INTEGER DEFAULT 0,
      priority INTEGER DEFAULT 100,
      created_at TEXT
    );

    CREATE TABLE IF NOT EXISTS recurrings (
      id TEXT PRIMARY KEY,
      merchant TEXT NOT NULL,
      match_pattern TEXT NOT NULL,
      category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
      expected_amount REAL NOT NULL,
      frequency TEXT NOT NULL DEFAULT 'monthly',
      next_due_date TEXT,
      last_paid_date TEXT,
      last_paid_amount REAL,
      account_name TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      price_change_pct REAL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS holdings (
      id TEXT PRIMARY KEY,
      account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
      account_mask TEXT,
      symbol TEXT NOT NULL,
      name TEXT,
      asset_class TEXT DEFAULT 'equity',
      quantity REAL NOT NULL,
      avg_cost REAL,
      last_price REAL,
      prev_close REAL,
      market_value REAL,
      cost_basis REAL,
      unrealized_pnl REAL,
      unrealized_pnl_pct REAL,
      day_change REAL,
      day_change_pct REAL,
      updated_at TEXT
    );

    CREATE TABLE IF NOT EXISTS net_worth_snapshots (
      date TEXT PRIMARY KEY,
      net_worth REAL NOT NULL,
      cash_total REAL NOT NULL,
      investments_total REAL NOT NULL,
      credit_total REAL NOT NULL,
      loans_total REAL NOT NULL DEFAULT 0,
      credit_score INTEGER,
      source TEXT,
      created_at TEXT
    );

    CREATE TABLE IF NOT EXISTS sync_runs (
      id TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      status TEXT NOT NULL,
      accounts_upserted INTEGER DEFAULT 0,
      txs_inserted INTEGER DEFAULT 0,
      txs_updated INTEGER DEFAULT 0,
      txs_deduped INTEGER DEFAULT 0,
      checksum_ok INTEGER DEFAULT 1,
      notes TEXT,
      ran_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS meta_kv (
      key TEXT PRIMARY KEY,
      value TEXT
    );

    -- v2.0 New tables (safe, idempotent)
    CREATE TABLE IF NOT EXISTS goals (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      emoji TEXT NOT NULL DEFAULT '🎯',
      color TEXT NOT NULL DEFAULT '#10B981',
      target_amount REAL NOT NULL,
      current_amount REAL NOT NULL DEFAULT 0,
      target_date TEXT,
      account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
      use_account_balance INTEGER NOT NULL DEFAULT 1,
      monthly_contribution REAL DEFAULT 0,
      notes TEXT DEFAULT '',
      is_completed INTEGER NOT NULL DEFAULT 0,
      created_at TEXT,
      updated_at TEXT
    );

    CREATE TABLE IF NOT EXISTS account_balance_history (
      account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      date TEXT NOT NULL,
      balance REAL NOT NULL,
      source TEXT DEFAULT 'snapshot',
      PRIMARY KEY (account_id, date)
    );

    CREATE INDEX IF NOT EXISTS idx_abh_account_date ON account_balance_history(account_id, date ASC);

    CREATE TABLE IF NOT EXISTS order_receipts (
      id TEXT PRIMARY KEY,
      vendor TEXT NOT NULL,
      order_id TEXT,
      order_date TEXT NOT NULL,
      total_amount REAL NOT NULL,
      items_json TEXT NOT NULL DEFAULT '[]',
      summary TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'manual',
      email_id TEXT,
      email_subject TEXT,
      matched_tx_id TEXT REFERENCES transactions(id) ON DELETE SET NULL,
      match_confidence REAL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'unmatched',
      raw_text TEXT DEFAULT '',
      created_at TEXT,
      updated_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_receipt_matched ON order_receipts(matched_tx_id);
    CREATE INDEX IF NOT EXISTS idx_receipt_date ON order_receipts(order_date DESC);

    CREATE TABLE IF NOT EXISTS alert_states (
      alert_key TEXT PRIMARY KEY,
      dismissed INTEGER NOT NULL DEFAULT 0,
      dismissed_at TEXT
    );
  `);

  // Safe idempotent column migrations for pre-existing tables
  ensureColumn(db, 'categories', 'is_hidden', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'categories', 'exclude_from_budget', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'categories', 'rollover_start_month', 'TEXT');

  ensureColumn(db, 'accounts', 'is_manual', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'accounts', 'asset_category', "TEXT DEFAULT ''");
  ensureColumn(db, 'accounts', 'notes', "TEXT DEFAULT ''");

  ensureColumn(db, 'transactions', 'reimburses_tx_id', 'TEXT');
  ensureColumn(db, 'transactions', 'reimbursement_amount', 'REAL DEFAULT 0');
  ensureColumn(db, 'transactions', 'receipt_id', 'TEXT');
  ensureColumn(db, 'transactions', 'is_manual', 'INTEGER NOT NULL DEFAULT 0');

  ensureColumn(db, 'rules', 'match_field', "TEXT DEFAULT 'merchant'");
  ensureColumn(db, 'rules', 'min_amount', 'REAL');
  ensureColumn(db, 'rules', 'max_amount', 'REAL');
  ensureColumn(db, 'rules', 'account_id', 'TEXT');
  ensureColumn(db, 'rules', 'direction', "TEXT DEFAULT 'any'");
  ensureColumn(db, 'rules', 'add_tags', "TEXT DEFAULT '[]'");

  ensureColumn(db, 'recurrings', 'due_day', 'INTEGER');
  ensureColumn(db, 'recurrings', 'is_manual', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'recurrings', 'skipped_months', "TEXT DEFAULT '[]'");
  ensureColumn(db, 'recurrings', 'notes', "TEXT DEFAULT ''");

  ensureColumn(db, 'holdings', 'brokerage', "TEXT DEFAULT 'Robinhood'");
  ensureColumn(db, 'holdings', 'region', "TEXT DEFAULT 'us'");
  ensureColumn(db, 'holdings', 'is_manual', 'INTEGER NOT NULL DEFAULT 0');

  ensureColumn(db, 'net_worth_snapshots', 'manual_assets_total', 'REAL NOT NULL DEFAULT 0');

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_tx_split_parent ON transactions(split_parent_id);
    CREATE INDEX IF NOT EXISTS idx_tx_reimburses ON transactions(reimburses_tx_id);
    CREATE INDEX IF NOT EXISTS idx_tx_receipt ON transactions(receipt_id);
  `);

  // Always ensure the built-in 'other' fallback category exists (cannot be deleted)
  const insertCat = db.prepare(`
    INSERT OR IGNORE INTO categories (id, name, emoji, color, parent_group, monthly_budget, rollover_enabled, exclude_from_budget, sort_order)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const otherCat = DEFAULT_CATEGORIES.find(c => c.id === 'other');
  if (otherCat) {
    insertCat.run(otherCat.id, otherCat.name, otherCat.emoji, otherCat.color, otherCat.parent_group, otherCat.monthly_budget, otherCat.rollover_enabled, otherCat.exclude_from_budget ? 1 : 0, otherCat.sort_order);
  }

  const now = new Date().toISOString();
  const insertRule = db.prepare(`
    INSERT OR IGNORE INTO rules (id, match_pattern, rename_to, category_id, tx_type, mark_recurring, priority, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  // Gate initial seeding behind meta_kv so deleted categories/rules NEVER resurrect on restart
  const seededV2 = getMeta(db, 'defaults_seeded_v2', false);
  if (!seededV2) {
    for (const c of DEFAULT_CATEGORIES) {
      insertCat.run(c.id, c.name, c.emoji, c.color, c.parent_group, c.monthly_budget, c.rollover_enabled, c.exclude_from_budget ? 1 : 0, c.sort_order);
    }
    for (const r of DEFAULT_RULES) {
      insertRule.run(r.id, r.match_pattern, r.rename_to, r.category_id, r.tx_type, r.mark_recurring, r.priority, now);
    }
    setMeta(db, 'defaults_seeded_v2', true);
    setMeta(db, 'defaults_migration_v2_1', true);
  } else if (!getMeta(db, 'defaults_migration_v2_1', false)) {
    // One-time additive migration for existing DBs that had defaults_seeded_v2 before taxes/refund rules existed
    for (const c of DEFAULT_CATEGORIES) {
      if (V2_1_ADDITIVE_CATEGORY_IDS.has(c.id)) {
        insertCat.run(c.id, c.name, c.emoji, c.color, c.parent_group, c.monthly_budget, c.rollover_enabled, c.exclude_from_budget ? 1 : 0, c.sort_order);
      }
    }
    for (const r of DEFAULT_RULES) {
      if (V2_1_ADDITIVE_RULE_IDS.has(r.id)) {
        insertRule.run(r.id, r.match_pattern, r.rename_to, r.category_id, r.tx_type, r.mark_recurring, r.priority, now);
      }
    }
    // Narrow over-broad built-in rule-disney from 'disney' -> 'disney+' if still untouched
    db.prepare("UPDATE rules SET match_pattern = 'disney+' WHERE id = 'rule-disney' AND match_pattern = 'disney'").run();
    setMeta(db, 'defaults_migration_v2_1', true);
  }

  // Ensure existing DBs also narrow untouched 'rule-disney' on first v2.1 load (when !seededV2 ran on a pre-existing DB)
  if (!seededV2) {
    db.prepare("UPDATE rules SET match_pattern = 'disney+' WHERE id = 'rule-disney' AND match_pattern = 'disney'").run();
  }

  // Seed local-only personal_rules.json (if present next to the DB) via INSERT OR IGNORE,
  // gated by content hash so rules deleted in the UI stay deleted until personal_rules.json changes.
  const personalCfg = loadPersonalConfig(dbPath ?? db);
  if (personalCfg._hash && personalCfg.rules.length > 0) {
    const prevHash = getMeta(db, 'personal_rules_hash', null);
    if (prevHash !== personalCfg._hash) {
      const insertPersonalRule = db.prepare(`
        INSERT OR IGNORE INTO rules (
          id, match_pattern, match_field, min_amount, max_amount, account_id, direction,
          rename_to, category_id, tx_type, add_tags, mark_recurring, priority, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const r of personalCfg.rules) {
        const ruleId = String(r.id || '').trim() || `personal-${crypto.createHash('sha1').update(String(r.match_pattern)).digest('hex').slice(0, 10)}`;
        const addTagsJson = Array.isArray(r.add_tags) ? JSON.stringify(r.add_tags) : (typeof r.add_tags === 'string' ? r.add_tags : '[]');
        insertPersonalRule.run(
          ruleId,
          String(r.match_pattern).trim(),
          r.match_field || 'merchant',
          r.min_amount ?? null,
          r.max_amount ?? null,
          r.account_id ?? null,
          r.direction || 'any',
          r.rename_to ?? null,
          r.category_id ?? null,
          r.tx_type ?? null,
          addTagsJson,
          r.mark_recurring ? 1 : 0,
          Number.isFinite(Number(r.priority)) ? Number(r.priority) : 10,
          now
        );
      }
      setMeta(db, 'personal_rules_hash', personalCfg._hash);
    }
  }

  // Seed baseline account_balance_history from accounts if empty (for DBs synced prior to v2 migration)
  const abhCount = db.prepare('SELECT COUNT(*) AS c FROM account_balance_history').get()?.c || 0;
  if (abhCount === 0) {
    const existingAccts = db.prepare('SELECT id, balance, last_synced_at, updated_at FROM accounts').all();
    if (existingAccts.length > 0) {
      const todayFallback = getTodayIso();
      const insAbh = db.prepare(`
        INSERT OR IGNORE INTO account_balance_history (account_id, date, balance, source)
        VALUES (?, ?, ?, 'baseline')
      `);
      for (const a of existingAccts) {
        const rawDate = String(a.last_synced_at || a.updated_at || todayFallback).slice(0, 10);
        const snapDate = ISO_DATE_RE.test(rawDate) ? rawDate : todayFallback;
        insAbh.run(a.id, snapDate, Number(a.balance || 0));
      }
    }
  }
}

export function uid(prefix = 'id') {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

export function getMeta(db, key, fallback = null) {
  const row = db.prepare('SELECT value FROM meta_kv WHERE key = ?').get(key);
  if (!row) return fallback;
  try { return JSON.parse(row.value); } catch { return row.value; }
}

export function setMeta(db, key, value) {
  const v = typeof value === 'string' ? value : JSON.stringify(value);
  db.prepare('INSERT INTO meta_kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, v);
}

/**
 * Infer broad investment asset class from an account or holding for cross-brokerage allocation.
 */
export function inferAccountAssetClass(acct) {
  if (acct.asset_category) return acct.asset_category;
  const hay = `${acct.name || ''} ${acct.institution || ''} ${acct.subtype || ''}`.toLowerCase();
  if (hay.includes('crypto') || hay.includes('coinbase') || hay.includes('btc')) return 'crypto';
  if (hay.includes('bond') || hay.includes('treasury') || hay.includes('fixed income')) return 'bonds';
  if (hay.includes('cash') || hay.includes('money market') || hay.includes('settlement')) return 'cash';
  if (hay.includes('international') || hay.includes('intl') || hay.includes('foreign')) return 'intl_equity';
  if (hay.includes('401') || hay.includes('ira') || hay.includes('roth') || hay.includes('retirement') || hay.includes('vanguard') || hay.includes('fidelity')) {
    return 'retirement_etf';
  }
  return 'us_equity';
}

export function inferHoldingAssetBucket(h) {
  const cls = String(h.asset_class || 'equity').toLowerCase();
  const region = String(h.region || 'us').toLowerCase();
  if (cls === 'crypto') return 'crypto';
  if (cls === 'bond' || cls === 'bonds' || cls === 'fixed_income') return 'bonds';
  if (cls === 'cash') return 'cash';
  if (region === 'international' || region === 'intl') return 'intl_equity';
  if (cls === 'etf') return 'etf_index';
  return 'us_equity';
}

/**
 * Compute single-account monthly historical balance curve using snapshots + transaction cash flows.
 */
export function getAccountBalanceHistory(db, accountId, asOf = getTodayIso()) {
  const acct = db.prepare('SELECT * FROM accounts WHERE id = ?').get(accountId);
  if (!acct) return [];

  const realSnaps = db.prepare(`
    SELECT date, balance, source FROM account_balance_history
    WHERE account_id = ? AND date <= ?
    ORDER BY date ASC
  `).all(accountId, asOf);

  const curYm = asOf.slice(0, 7);
  const acctTxs = db.prepare(`
    SELECT date, amount, tx_type
    FROM transactions
    WHERE excluded = 0 AND account_id = ? AND date <= ?
    ORDER BY date ASC
  `).all(accountId, asOf);

  const outflowByYm = {};
  const txYmSet = new Set();
  for (const t of acctTxs) {
    const ym = String(t.date || '').slice(0, 7);
    if (!YM_RE.test(ym)) continue;
    txYmSet.add(ym);
    if (t.tx_type !== 'investment') {
      outflowByYm[ym] = (outflowByYm[ym] || 0) + Number(t.amount || 0);
    }
  }
  const earliestTxYm = [...txYmSet].sort()[0] || null;

  const snapByYm = new Map();
  let earliestSnapYm = null;
  for (const s of realSnaps) {
    const ym = String(s.date || '').slice(0, 7);
    if (!YM_RE.test(ym)) continue;
    if (!earliestSnapYm || ym < earliestSnapYm) earliestSnapYm = ym;
    snapByYm.set(ym, s);
  }

  // Reconstruct backwards from current balance for months without snapshots
  const isLiability = LIABILITY_GROUPS.has(acct.account_group);
  const isInvestment = acct.account_group === 'investments';
  const isManualAsset = MANUAL_ASSET_GROUPS.has(acct.account_group);
  const spBench = isInvestment ? getMeta(db, 'sp500_benchmark', null) : null;

  // Enforce minimum lookback window so single baseline snapshots don't collapse history to 1 point
  const minYm = addMonths(curYm, isInvestment && spBench ? -11 : -5);
  const earliestCandidates = [earliestTxYm, earliestSnapYm].filter(Boolean).sort();
  const firstYm = earliestCandidates[0] && earliestCandidates[0] < minYm ? earliestCandidates[0] : minYm;
  const months = listMonthsBetween(firstYm, curYm);
  if (months.length === 0) {
    return [{ date: asOf, month: curYm, balance: round2(acct.balance), estimated: false }];
  }

  const flowUpToDate = (ym, maxDate) => {
    let sum = 0;
    for (const t of acctTxs) {
      if (t.tx_type === 'investment') continue;
      if (String(t.date || '').slice(0, 7) === ym && String(t.date).slice(0, 10) <= maxDate) {
        sum += Number(t.amount || 0);
      }
    }
    return sum;
  };

  const series = new Array(months.length);
  let running = Number(acct.balance || 0);

  for (let i = months.length - 1; i >= 0; i--) {
    const ym = months[i];
    const real = snapByYm.get(ym);
    let flow;
    if (real) {
      running = Number(real.balance);
      series[i] = { date: real.date, month: ym, balance: round2(running), estimated: false };
      // Only undo transactions that occurred on or before the mid-month snapshot date
      flow = flowUpToDate(ym, String(real.date).slice(0, 10));
    } else if (i === months.length - 1) {
      series[i] = { date: asOf, month: ym, balance: round2(running), estimated: false };
      flow = flowUpToDate(ym, asOf);
    } else {
      series[i] = { date: `${ym}-${String(daysInYearMonth(ym)).padStart(2, '0')}`, month: ym, balance: round2(running), estimated: true };
      flow = outflowByYm[ym] || 0;
    }

    // Step backward to previous month end
    if (isManualAsset) {
      // Manual assets stay flat unless explicit snapshot recorded
    } else if (isInvestment) {
      // Only step backward using real benchmark monthly returns when configured; otherwise stay flat
      const rawStep = spBench && spBench[ym] !== undefined && spBench[ym] !== null && spBench[ym] !== ''
        ? Number(spBench[ym])
        : null;
      if (rawStep !== null && Number.isFinite(rawStep)) {
        const growthFactor = Math.max(0.5, 1 + rawStep / 100);
        running = round2(running / growthFactor);
      }
    } else if (isLiability) {
      // Credit/loans: positive amount = new charges, negative = payments; previous balance = current - flow
      running = round2(running - flow);
    } else {
      // Cash/depository: positive amount = outflow, negative = inflow; previous balance = current + flow
      running = round2(running + flow);
    }
  }

  return series;
}

/**
 * Reconstruct multi-month Net Worth history combining real snapshots + monthly cash flows & real benchmark returns.
 */
export function computeNetWorthHistory(db, accounts, allTxs, asOf = getTodayIso()) {
  const realSnapshotsAll = db.prepare(`
    SELECT * FROM net_worth_snapshots
    WHERE date <= ? AND COALESCE(source, '') != 'baseline-interpolated'
    ORDER BY date ASC
  `).all(asOf);

  const recentDailySnapshots = db.prepare(`
    SELECT date, net_worth, cash_total, investments_total, manual_assets_total, credit_total, loans_total, credit_score, source
    FROM net_worth_snapshots
    WHERE date <= ? AND COALESCE(source, '') != 'baseline-interpolated'
    ORDER BY date DESC
    LIMIT 90
  `).all(asOf).reverse();

  const curYm = asOf.slice(0, 7);

  let cashNow = 0, invNow = 0, manualAssetsNow = 0, creditNow = 0, loansNow = 0;
  for (const a of accounts) {
    const b = Number(a.balance || 0);
    if (a.account_group === 'cash') cashNow += b;
    else if (a.account_group === 'investments') invNow += b;
    else if (MANUAL_ASSET_GROUPS.has(a.account_group)) manualAssetsNow += b;
    else if (a.account_group === 'credit') creditNow += b;
    else if (a.account_group === 'loans') loansNow += b;
  }

  const scopedTxs = allTxs.filter(t => !t.date || String(t.date).slice(0, 10) <= asOf);
  const txMonths = [...new Set(scopedTxs.map(t => String(t.date || '').slice(0, 7)).filter(ym => YM_RE.test(ym)))].sort();
  const snapMonths = realSnapshotsAll.map(s => String(s.date || '').slice(0, 7)).filter(ym => YM_RE.test(ym));
  const earliestYm = [txMonths[0], snapMonths[0], addMonths(curYm, -5)].filter(ym => ym && YM_RE.test(ym)).sort()[0] || curYm;
  const months = listMonthsBetween(earliestYm, curYm);

  // Group monthly net cash flow (income - spending)
  const monthlyCashDelta = {};
  for (const t of scopedTxs) {
    const ym = String(t.date || '').slice(0, 7);
    if (!YM_RE.test(ym)) continue;
    if (t.tx_type === 'income') {
      monthlyCashDelta[ym] = (monthlyCashDelta[ym] || 0) + Math.abs(Number(t.amount || 0));
    } else if (t.tx_type === 'regular') {
      monthlyCashDelta[ym] = (monthlyCashDelta[ym] || 0) - Number(t.amount || 0);
    }
  }

  // Real snapshot map by month (take latest real snapshot per month)
  const realByYm = new Map();
  for (const s of realSnapshotsAll) {
    const ym = String(s.date || '').slice(0, 7);
    if (YM_RE.test(ym)) {
      realByYm.set(ym, s);
    }
  }

  const spBench = getMeta(db, 'sp500_benchmark', null);
  const hmr = getMeta(db, 'holdings_monthly_returns', null);
  // Prefer actual portfolio monthly returns (incl. order-based MTM when present) before falling back to S&P 500
  let invIndexMap =
    hmr && typeof hmr.monthly_returns === 'object'
      ? buildSp500IndexMap(months, hmr.monthly_returns)
      : new Map();
  if (invIndexMap.size === 0) {
    invIndexMap = buildSp500IndexMap(months, spBench);
  }

  const monthlySeries = new Array(months.length);
  let runCash = cashNow;
  let runInv = invNow;
  const cashFloor = Math.min(30000, Math.round(cashNow * 0.25));
  const cashCap = Math.max(cashNow * 1.5, 250000);

  for (let i = months.length - 1; i >= 0; i--) {
    const ym = months[i];
    const real = realByYm.get(ym);
    if (real) {
      const mAssets = Number(real.manual_assets_total ?? 0);
      const nw = round2(Number(real.cash_total) + Number(real.investments_total) + mAssets - Number(real.credit_total) - Number(real.loans_total || 0));
      monthlySeries[i] = {
        date: real.date,
        month: ym,
        net_worth: nw,
        cash_total: round2(real.cash_total),
        investments_total: round2(real.investments_total),
        manual_assets_total: round2(mAssets),
        credit_total: round2(real.credit_total),
        loans_total: round2(real.loans_total || 0),
        estimated: false,
      };
      runCash = Number(real.cash_total);
      runInv = Number(real.investments_total);
    } else {
      const estInv = round2(Math.max(0, runInv));
      const estCash = round2(Math.max(0, runCash));
      const nw = round2(estCash + estInv + manualAssetsNow - creditNow - loansNow);
      monthlySeries[i] = {
        date: i === months.length - 1 ? asOf : `${ym}-${String(daysInYearMonth(ym)).padStart(2, '0')}`,
        month: ym,
        net_worth: nw,
        cash_total: estCash,
        investments_total: estInv,
        manual_assets_total: round2(manualAssetsNow),
        credit_total: round2(creditNow),
        loans_total: round2(loansNow),
        estimated: i !== months.length - 1,
      };
    }
    // Conserve 100% of net monthly cash flow (income - spending):
    // excess savings above operating cash flow into investments, so walking backward
    // removes those brokerage contributions BEFORE un-compounding monthly investment returns.
    const delta = monthlyCashDelta[ym] || 0;
    let nextCash = round2(runCash - delta);
    let invContrib = 0;
    if (runInv > 0) {
      if (delta > 0 && nextCash < cashFloor) {
        const cashDrop = Math.max(0, round2(runCash - cashFloor));
        invContrib = round2(delta - cashDrop);
        nextCash = round2(runCash - cashDrop);
      } else if (delta < 0 && nextCash > cashCap) {
        const cashAdd = Math.max(0, round2(cashCap - runCash));
        invContrib = round2(delta + cashAdd);
        nextCash = round2(cashCap);
      }
    }
    runCash = Math.max(0, nextCash);
    const invBeforeReturn = Math.max(0, round2(runInv - invContrib));
    if (i > 0 && invIndexMap.size > 0) {
      const curLvl = invIndexMap.get(ym);
      const prevLvl = invIndexMap.get(months[i - 1]);
      if (curLvl !== undefined && prevLvl !== undefined && curLvl > 0) {
        const ratio = prevLvl / curLvl;
        runInv = Math.max(0, round2(invBeforeReturn * ratio));
      } else {
        runInv = invBeforeReturn;
      }
    } else {
      runInv = invBeforeReturn;
    }
  }

  return {
    daily_snapshots: recentDailySnapshots,
    monthly_history: monthlySeries,
  };
}

/**
 * Compute Investments Panorama: cross-brokerage allocation + portfolio return curve vs S&P 500 (real data only).
 */
export function computeInvestmentsPanorama(db, accounts, holdings, netWorthMonthly, asOf = getTodayIso()) {
  const hiddenAcctIds = new Set(
    db.prepare('SELECT id FROM accounts WHERE is_hidden = 1').all().map(r => r.id)
  );
  const invAccounts = accounts.filter(a => a.account_group === 'investments' && !a.is_hidden);
  const visibleHoldings = (holdings || []).filter(h => !h.account_id || !hiddenAcctIds.has(h.account_id));
  const totalInvValue = round2(invAccounts.reduce((s, a) => s + Number(a.balance || 0), 0));

  const findMatchingInvAcctId = (h) => {
    if (h.account_id) {
      return invAccounts.some(a => a.id === h.account_id) ? h.account_id : null;
    }
    const hMask = String(h.account_mask || '').replace(/[^0-9]/g, '').slice(-4);
    if (!hMask) return null;
    const matches = invAccounts.filter(a => {
      const m = String(a.mask || '').replace(/[^0-9]/g, '').slice(-4);
      const am = String(a.alt_mask || '').replace(/[^0-9]/g, '').slice(-4);
      return m === hMask || am === hMask;
    });
    if (matches.length === 1) return matches[0].id;
    if (matches.length > 1 && h.brokerage) {
      const bLow = String(h.brokerage).toLowerCase();
      const hit = matches.find(a => {
        const inst = String(a.institution || '').toLowerCase();
        return inst.includes(bLow) || bLow.includes(inst);
      });
      if (hit) return hit.id;
    }
    return matches[0]?.id || null;
  };

  // Track holdings per investment account so sum(allocation) reconciles cleanly with totalInvValue
  // and cash holdings don't dilute non-cash holdings_unrealized_pnl_pct
  const holdingsGroupedByAcct = new Map();
  const unmatchedHoldings = [];
  let totalHoldingsMV = 0;
  let totalHoldingsBasis = 0;
  let totalHoldingsPnl = 0;
  let totalDayChange = 0;

  const allocMap = {
    us_equity: { key: 'us_equity', label: 'US Equities', color: '#38BDF8', value: 0 },
    etf_index: { key: 'etf_index', label: 'ETFs & Index', color: '#818CF8', value: 0 },
    retirement_etf: { key: 'retirement_etf', label: '401(k) & Retirement', color: '#10B981', value: 0 },
    intl_equity: { key: 'intl_equity', label: 'International', color: '#F59E0B', value: 0 },
    bonds: { key: 'bonds', label: 'Bonds & Fixed Income', color: '#14B8A6', value: 0 },
    crypto: { key: 'crypto', label: 'Crypto', color: '#EC4899', value: 0 },
    cash: { key: 'cash', label: 'Brokerage Cash', color: '#94A3B8', value: 0 },
  };

  for (const h of visibleHoldings) {
    const mv = Number(h.market_value || 0);
    const basis = Number(h.cost_basis || 0);
    const pnl = Number(h.unrealized_pnl || 0);
    const dChg = Number(h.day_change || 0);
    const isCashHolding = String(h.asset_class || '').toLowerCase() === 'cash';
    totalHoldingsMV += mv;
    if (!isCashHolding && basis > 0) {
      totalHoldingsBasis += basis;
      totalHoldingsPnl += pnl;
    }
    totalDayChange += dChg;

    const bucket = inferHoldingAssetBucket(h);
    const matchedAcctId = findMatchingInvAcctId(h);
    if (matchedAcctId) {
      if (!holdingsGroupedByAcct.has(matchedAcctId)) holdingsGroupedByAcct.set(matchedAcctId, []);
      holdingsGroupedByAcct.get(matchedAcctId).push({ bucket, mv, isCash: bucket === 'cash' });
    } else {
      unmatchedHoldings.push({ bucket, mv });
    }
  }

  // Allocate each investment account's exact balance across its holdings + un-itemized remainder
  for (const a of invAccounts) {
    const acctBal = Math.max(0, round2(Number(a.balance || 0)));
    if (acctBal <= 0.01) continue;
    const acctHoldings = holdingsGroupedByAcct.get(a.id) || [];
    const nonCash = acctHoldings.filter(x => !x.isCash && x.mv > 0);
    const cashList = acctHoldings.filter(x => x.isCash && x.mv > 0);
    const nonCashSum = nonCash.reduce((s, x) => s + x.mv, 0);
    const cashSum = cashList.reduce((s, x) => s + x.mv, 0);

    if (nonCashSum > acctBal && nonCashSum > 0) {
      // Scale non-cash holdings proportionally to account balance when quote drift exceeds reported balance
      const scale = acctBal / nonCashSum;
      for (const x of nonCash) {
        if (allocMap[x.bucket]) allocMap[x.bucket].value += x.mv * scale;
      }
    } else {
      for (const x of nonCash) {
        if (allocMap[x.bucket]) allocMap[x.bucket].value += x.mv;
      }
      const remainingAfterNonCash = Math.max(0, round2(acctBal - nonCashSum));
      const cappedCash = Math.min(cashSum, remainingAfterNonCash);
      if (cappedCash > 0.01) {
        allocMap.cash.value += cappedCash;
      }
      const unitemized = Math.max(0, round2(remainingAfterNonCash - cappedCash));
      if (unitemized > 0.01) {
        const bucket = inferAccountAssetClass(a);
        if (allocMap[bucket]) allocMap[bucket].value += unitemized;
        else allocMap.us_equity.value += unitemized;
      }
    }
  }

  // Include standalone manual holdings not linked to any investment account
  for (const x of unmatchedHoldings) {
    if (x.mv > 0 && allocMap[x.bucket]) {
      allocMap[x.bucket].value += x.mv;
    }
  }

  const totalAlloc = Math.max(1, Object.values(allocMap).reduce((s, b) => s + b.value, 0));
  const allocation = Object.values(allocMap)
    .filter(b => b.value > 0.01)
    .map(b => ({
      ...b,
      value: round2(b.value),
      pct: round2((b.value / totalAlloc) * 100),
    }))
    .sort((a, b) => b.value - a.value);

  // Build Portfolio vs S&P 500 performance curve using ONLY real data (no fabricated returns)
  const spBench = getMeta(db, 'sp500_benchmark', null);
  const hmr = getMeta(db, 'holdings_monthly_returns', null);
  const curYm = asOf.slice(0, 7);

  const realInvPoints = (netWorthMonthly || []).filter(p => !p.estimated && Number(p.investments_total) > 0);
  const hmrReturns = hmr && typeof hmr === 'object' && hmr.monthly_returns && typeof hmr.monthly_returns === 'object'
    ? hmr.monthly_returns
    : null;
  const hmrMonths = hmrReturns
    ? Object.keys(hmrReturns)
        .filter(ym => YM_RE.test(ym) && ym <= curYm && hmrReturns[ym] !== null && hmrReturns[ym] !== '' && Number.isFinite(Number(hmrReturns[ym])))
        .sort()
    : [];

  let dataSource = 'insufficient_history';
  let benchmarkSource = 'none';
  let coveredValue = 0;
  let methodologyNote = 'Sync over 2+ months or load real SPY/holdings historicals to plot performance';
  let performanceSeries = [];
  let portfolioReturnPct = 0;
  let sp500ReturnPct = 0;
  let alphaPct = 0;

  // Prefer dividend-adjusted holdings_backtest when it covers more months than raw balance snapshots
  // (avoids 2 raw net_worth_snapshots discarding 36 months of holdings backtest & conflating contributions with return)
  const preferBacktest = hmrMonths.length >= 2 && hmrMonths.length > realInvPoints.length;

  if (realInvPoints.length >= 2 && !preferBacktest) {
    dataSource = 'real_snapshots';
    coveredValue = totalInvValue;
    const months = realInvPoints.map(p => p.month);
    const spIndexMap = buildSp500IndexMap(months, spBench);
    const hasBench = spIndexMap.size > 0;
    benchmarkSource = hasBench ? 'real_spy' : 'none';
    const firstBenchLevel = spIndexMap.get(months[0]) ?? 100;
    const firstInv = Number(realInvPoints[0].investments_total);

    performanceSeries = realInvPoints.map((pt, idx) => {
      const level = spIndexMap.get(pt.month) ?? firstBenchLevel;
      const spPct = hasBench && idx > 0
        ? round2(((level - firstBenchLevel) / Math.max(1, firstBenchLevel)) * 100)
        : 0;
      const portPct = idx === 0 || firstInv <= 0
        ? 0
        : round2(((Number(pt.investments_total) - firstInv) / firstInv) * 100);
      return {
        month: pt.month,
        portfolio_pct: portPct,
        sp500_pct: spPct,
        portfolio_value: round2(pt.investments_total),
        estimated: false,
      };
    });

    const lastPerf = performanceSeries[performanceSeries.length - 1];
    portfolioReturnPct = lastPerf.portfolio_pct;
    sp500ReturnPct = hasBench ? lastPerf.sp500_pct : 0;
    alphaPct = hasBench ? round2(portfolioReturnPct - sp500ReturnPct) : 0;
    methodologyNote = hasBench
      ? 'Real monthly investment balance snapshots (includes contributions/vests) vs real SPY monthly returns'
      : 'Real monthly investment balance snapshots (includes contributions/vests)';
  } else if (hmrMonths.length >= 2) {
    dataSource = 'holdings_backtest';
    coveredValue = round2(Number(hmr.covered_value || totalHoldingsMV));
    let months = listMonthsBetween(hmrMonths[0], hmrMonths[hmrMonths.length - 1]);
    // Trim incomplete Day-1..3 partial current month stub when SPY benchmark has not populated yet (0% vs non-zero holdings)
    if (months.length >= 3 && spBench && typeof spBench === 'object') {
      const lastYm = months[months.length - 1];
      const dayOfMon = Number(String(asOf || '').slice(8, 10)) || 15;
      const spyLast = spBench[lastYm];
      const hmrLast = Number(hmrReturns[lastYm] || 0);
      if (
        lastYm === curYm &&
        dayOfMon <= 3 &&
        (spyLast === undefined || spyLast === null || spyLast === '' || (Number(spyLast) === 0 && Math.abs(hmrLast) > 0.5))
      ) {
        months = months.slice(0, -1);
      }
    }
    const portIndexMap = buildSp500IndexMap(months, hmrReturns, { includeFirstMonth: true });
    const spIndexMap = buildSp500IndexMap(months, spBench, { includeFirstMonth: true });
    const hasBench = spIndexMap.size > 0;
    benchmarkSource = hasBench ? 'real_spy' : 'none';

    const baseLevel = 100;
    const lastPortLevel = portIndexMap.get(months[months.length - 1]) ?? 100;
    const anchorValue = coveredValue > 0 ? coveredValue : totalInvValue;
    const baseValue = lastPortLevel > 0 ? anchorValue / (lastPortLevel / 100) : anchorValue;

    performanceSeries = months.map((ym) => {
      const pLvl = portIndexMap.get(ym) ?? baseLevel;
      const sLvl = spIndexMap.get(ym) ?? baseLevel;
      const portPct = round2(((pLvl - baseLevel) / baseLevel) * 100);
      const spPct = hasBench
        ? round2(((sLvl - baseLevel) / baseLevel) * 100)
        : 0;
      return {
        month: ym,
        portfolio_pct: portPct,
        sp500_pct: spPct,
        portfolio_value: round2(baseValue * (pLvl / 100)),
        estimated: true,
      };
    });

    const lastPerf = performanceSeries[performanceSeries.length - 1];
    portfolioReturnPct = lastPerf.portfolio_pct;
    sp500ReturnPct = hasBench ? lastPerf.sp500_pct : 0;
    alphaPct = hasBench ? round2(portfolioReturnPct - sp500ReturnPct) : 0;
    methodologyNote = hmr.note || (hasBench
      ? 'Static-weight backtest of tracked equities/ETFs (dividend-adjusted; excludes trade timing & realized P&L) vs real SPY'
      : 'Static-weight backtest of tracked equities/ETFs (dividend-adjusted; excludes trade timing & realized P&L)');
  }

  const realizedPnl = getMeta(db, 'realized_pnl', null);

  const brokerageSummary = [];
  const byInst = new Map();
  for (const a of invAccounts) {
    const inst = a.institution || 'Other';
    if (!byInst.has(inst)) byInst.set(inst, { institution: inst, balance: 0, account_count: 0, accounts: [] });
    const g = byInst.get(inst);
    g.balance = round2(g.balance + Number(a.balance || 0));
    g.account_count++;
    g.accounts.push({
      id: a.id,
      name: a.name,
      mask: a.mask,
      subtype: a.subtype || a.type,
      balance: round2(a.balance),
      asset_category: inferAccountAssetClass(a),
      weight_pct: totalInvValue > 0 ? round2((Number(a.balance || 0) / totalInvValue) * 100) : 0,
    });
  }
  for (const v of byInst.values()) {
    v.weight_pct = totalInvValue > 0 ? round2((v.balance / totalInvValue) * 100) : 0;
    brokerageSummary.push(v);
  }
  brokerageSummary.sort((a, b) => b.balance - a.balance);

  return {
    total_value: totalInvValue,
    holdings_market_value: round2(totalHoldingsMV),
    holdings_cost_basis: round2(totalHoldingsBasis),
    holdings_unrealized_pnl: round2(totalHoldingsPnl),
    holdings_unrealized_pnl_pct: totalHoldingsBasis > 0 ? round2((totalHoldingsPnl / totalHoldingsBasis) * 100) : 0,
    holdings_day_change: round2(totalDayChange),
    realized_pnl: realizedPnl,
    portfolio_return_pct: portfolioReturnPct,
    sp500_return_pct: sp500ReturnPct,
    alpha_pct: alphaPct,
    data_source: dataSource,
    benchmark_source: benchmarkSource,
    covered_value: coveredValue,
    methodology_note: methodologyNote,
    allocation,
    performance_series: performanceSeries,
    brokerages: brokerageSummary,
  };
}

/**
 * Detect active financial anomalies (large spikes, subscription price hikes, budget overspend, duplicates).
 */
export function computeAnomalies(db, { month, asOf, categoryBudgets, catMonthlySpend = null, recurrings, allTxs, periodTxs }) {
  const dismissedRows = db.prepare('SELECT alert_key FROM alert_states WHERE dismissed = 1').all();
  const dismissedSet = new Set(dismissedRows.map(r => r.alert_key));
  const alerts = [];

  // 1. Category budget overspend & pace warnings (always evaluated against paceMonth single-month spend!)
  const dayOfMonth = Number(asOf.slice(8, 10)) || 15;
  for (const c of categoryBudgets) {
    if (c.exclude_from_budget || c.is_hidden) continue;
    if (c.monthly_budget <= 0 && c.effective_budget >= 0) continue;
    const monthSpent = round2(catMonthlySpend ? (catMonthlySpend[c.id]?.[month] || 0) : c.spent);
    const monthLeft = round2(c.effective_budget - monthSpent);
    const monthPct = c.effective_budget > 0
      ? round2((monthSpent / c.effective_budget) * 100)
      : (monthSpent > 0 || c.effective_budget < 0 ? 100 : 0);

    if (monthSpent > 0 && monthSpent > c.effective_budget) {
      const key = `budget_over:${month}:${c.id}`;
      const effStr = c.effective_budget < 0
        ? `-$${Math.abs(c.effective_budget).toFixed(2)}`
        : `$${c.effective_budget.toFixed(2)}`;
      alerts.push({
        key,
        type: 'budget_over',
        severity: 'high',
        title: `${c.emoji} ${c.name} over budget`,
        detail: `Spent $${monthSpent.toFixed(2)} vs ${effStr} budget ($${Math.abs(monthLeft).toFixed(2)} over)`,
        amount: round2(Math.abs(monthLeft)),
        category_id: c.id,
        dismissed: dismissedSet.has(key),
      });
    } else if (monthSpent > 0 && monthPct >= 85 && month === asOf.slice(0, 7) && dayOfMonth < 24) {
      const key = `budget_warn:${month}:${c.id}`;
      alerts.push({
        key,
        type: 'budget_warn',
        severity: 'medium',
        title: `${c.emoji} ${c.name} at ${monthPct}% of budget`,
        detail: `$${monthLeft.toFixed(2)} left with ${daysInYearMonth(month) - dayOfMonth} days remaining`,
        amount: round2(monthSpent),
        category_id: c.id,
        dismissed: dismissedSet.has(key),
      });
    }
  }

  // 2. Subscription / recurring price increases (scoped to viewed month or within 35 days when viewing current month)
  const recentHikeCutoff = subtractDays(asOf, 35);
  for (const r of recurrings) {
    if (r.active && Number(r.price_change_pct || 0) > 2) {
      const lastPaid = String(r.last_paid_date || '').slice(0, 10);
      const lastPaidYm = lastPaid.slice(0, 7);
      const isRecent = !lastPaid || lastPaidYm === month || (month === asOf.slice(0, 7) && lastPaid >= recentHikeCutoff);
      if (!isRecent) continue;
      const key = `price_hike:${r.id}:${r.last_paid_date || ''}`;
      alerts.push({
        key,
        type: 'price_hike',
        severity: 'medium',
        title: `${r.merchant} price increased +${r.price_change_pct}%`,
        detail: `Latest charge $${Number(r.last_paid_amount || r.expected_amount).toFixed(2)} on ${r.last_paid_date || 'recent'}`,
        amount: round2(r.last_paid_amount || r.expected_amount),
        recurring_id: r.id,
        dismissed: dismissedSet.has(key),
      });
    }
  }

  // 3. Large / unusual charges in period compared to category median
  const catAmounts = {};
  for (const t of allTxs) {
    if (t.tx_type !== 'regular' || t.net_amount <= 0) continue;
    const cid = t.category_id || 'other';
    if (!catAmounts[cid]) catAmounts[cid] = [];
    catAmounts[cid].push(t.net_amount);
  }
  const catMedians = {};
  for (const [cid, arr] of Object.entries(catAmounts)) {
    arr.sort((a, b) => a - b);
    catMedians[cid] = arr[Math.floor(arr.length / 2)] || 0;
  }

  for (const t of periodTxs) {
    if (t.tx_type !== 'regular' || t.net_amount < 200 || t.is_recurring) continue;
    if (t.category_id === 'housing' || t.category_id === 'kids_education') continue;
    const med = catMedians[t.category_id || 'other'] || 0;
    if (med > 0 && t.net_amount >= Math.max(250, med * 3.0)) {
      const key = `large_tx:${t.id}`;
      alerts.push({
        key,
        type: 'large_charge',
        severity: t.net_amount >= 600 ? 'high' : 'medium',
        title: `Unusual charge at ${t.merchant}`,
        detail: `$${t.net_amount.toFixed(2)} on ${t.date} (${(t.net_amount / med).toFixed(1)}× your ${t.category?.name || t.category_id} typical charge of $${med.toFixed(0)})`,
        amount: t.net_amount,
        tx_id: t.id,
        date: t.date,
        dismissed: dismissedSet.has(key),
      });
    }
  }

  // 4. Possible duplicate charges within 1 day (same merchant + exact amount + same account mask; 1 alert per contiguous cluster)
  const sortedPeriod = [...periodTxs]
    .filter(t => t.tx_type === 'regular' && t.amount > 5)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const dupBuckets = new Map();
  for (const t of sortedPeriod) {
    const bKey = `${t.merchant.toLowerCase()}|${round2(t.amount).toFixed(2)}|${t.account_mask || ''}`;
    if (!dupBuckets.has(bKey)) dupBuckets.set(bKey, []);
    dupBuckets.get(bKey).push(t);
  }
  const flushDupCluster = (grp) => {
    if (grp.length < 2) return;
    const first = grp[0];
    const last = grp[grp.length - 1];
    const key = `duplicate:${grp.map(x => x.id).sort().join('|')}`;
    const uniqueDates = [...new Set(grp.map(x => x.date))];
    const countLabel = grp.length === 2 ? 'Two charges' : `${grp.length} charges`;
    alerts.push({
      key,
      type: 'duplicate',
      severity: 'medium',
      title: `Possible duplicate charge: ${first.merchant}`,
      detail: `${countLabel} of $${first.amount.toFixed(2)} on ${uniqueDates.join(' & ')}`,
      amount: first.amount,
      tx_id: last.id,
      date: last.date,
      dismissed: dismissedSet.has(key),
    });
  };
  for (const bucket of dupBuckets.values()) {
    if (bucket.length < 2) continue;
    let cluster = [bucket[0]];
    for (let i = 1; i < bucket.length; i++) {
      const prev = bucket[i - 1];
      const cur = bucket[i];
      const dayDiff = Math.abs((Date.parse(`${cur.date}T00:00:00Z`) - Date.parse(`${prev.date}T00:00:00Z`)) / 86400000);
      if (dayDiff <= 1) {
        cluster.push(cur);
      } else {
        flushDupCluster(cluster);
        cluster = [cur];
      }
    }
    flushDupCluster(cluster);
  }

  // Sort high severity first, active before dismissed
  const sevRank = { high: 0, medium: 1, low: 2 };
  alerts.sort((a, b) => Number(a.dismissed) - Number(b.dismissed) || (sevRank[a.severity] ?? 2) - (sevRank[b.severity] ?? 2) || (b.amount || 0) - (a.amount || 0));
  return alerts;
}

/**
 * Compute full dashboard state payload for both the MCP App UI and model tools.
 */
export function getDashboardState(db, opts = {}) {
  const rawAsOf = opts.asOf ? String(opts.asOf).slice(0, 10) : '';
  const today = ISO_DATE_RE.test(rawAsOf) ? rawAsOf : getTodayIso();
  const currentYm = today.slice(0, 7);

  // Determine available months (excluding soft-hidden accounts)
  const monthRows = db.prepare(`
    SELECT DISTINCT substr(date, 1, 7) AS ym
    FROM transactions
    WHERE excluded = 0
      AND NOT EXISTS (SELECT 1 FROM accounts ha WHERE ha.id = transactions.account_id AND ha.is_hidden = 1)
    ORDER BY ym DESC
  `).all();
  const availableMonths = monthRows.map(r => r.ym).filter(ym => YM_RE.test(String(ym || '')));
  if (!availableMonths.includes(currentYm)) availableMonths.unshift(currentYm);
  const prevDefaultYm = addMonths(currentYm, -1);
  if (!availableMonths.includes(prevDefaultYm)) availableMonths.push(prevDefaultYm);
  availableMonths.sort((a, b) => b.localeCompare(a));

  const rawStart = opts.startDate || opts.start_date || null;
  const rawEnd = opts.endDate || opts.end_date || null;
  let customStart = rawStart && ISO_DATE_RE.test(String(rawStart).slice(0, 10)) ? String(rawStart).slice(0, 10) : null;
  let customEnd = rawEnd && ISO_DATE_RE.test(String(rawEnd).slice(0, 10)) ? String(rawEnd).slice(0, 10) : null;
  if (customStart && customEnd && customStart > customEnd) {
    [customStart, customEnd] = [customEnd, customStart];
  }
  const hasCustomRange = Boolean(customStart && customEnd);

  // Dynamic default period selection: if caller doesn't pass month, choose current month if it has >= 10 txs else latest rich month (or currentYm)
  let selectedMonth = opts.month;
  if (selectedMonth === 'custom' && !hasCustomRange) {
    selectedMonth = undefined;
  }
  if (hasCustomRange && (!selectedMonth || selectedMonth === 'custom')) {
    selectedMonth = 'custom';
  } else if (!selectedMonth) {
    const curCountRow = db.prepare(`
      SELECT COUNT(*) AS c FROM transactions
      WHERE excluded = 0 AND substr(date, 1, 7) = ?
        AND NOT EXISTS (SELECT 1 FROM accounts ha WHERE ha.id = transactions.account_id AND ha.is_hidden = 1)
    `).get(currentYm);
    if ((curCountRow?.c || 0) >= 10) {
      selectedMonth = currentYm;
    } else if (availableMonths.length > 1) {
      const richer = availableMonths.find(ym => {
        const r = db.prepare(`
          SELECT COUNT(*) AS c FROM transactions
          WHERE excluded = 0 AND substr(date, 1, 7) = ?
            AND NOT EXISTS (SELECT 1 FROM accounts ha WHERE ha.id = transactions.account_id AND ha.is_hidden = 1)
        `).get(ym);
        return (r?.c || 0) >= 10;
      });
      selectedMonth = richer || availableMonths[0] || currentYm;
    } else {
      selectedMonth = currentYm;
    }
  }

  const rolling30Start = subtractDays(today, 29);

  // Accounts (including manual assets & liabilities; separate visible vs hidden)
  const mapAccountRow = (a) => ({
    ...a,
    is_manual: Boolean(a.is_manual),
    is_hidden: Boolean(a.is_hidden),
    asset_category: a.asset_category || (a.account_group === 'investments' ? inferAccountAssetClass(a) : ''),
  });
  const allAccounts = db.prepare(`
    SELECT * FROM accounts
    ORDER BY
      CASE account_group
        WHEN 'cash' THEN 1
        WHEN 'investments' THEN 2
        WHEN 'real_estate' THEN 3
        WHEN 'vehicles' THEN 4
        WHEN 'other_assets' THEN 5
        WHEN 'credit' THEN 6
        WHEN 'loans' THEN 7
        ELSE 8
      END,
      balance DESC
  `).all().map(mapAccountRow);

  const accounts = allAccounts.filter(a => !a.is_hidden);
  const hiddenAccounts = allAccounts.filter(a => a.is_hidden);

  const accountMap = Object.fromEntries(accounts.map(a => [a.id, a]));

  let cashTotal = 0;
  let investmentsTotal = 0;
  let manualAssetsTotal = 0;
  let creditTotal = 0;
  let loansTotal = 0;
  let creditLimitTotal = 0;

  for (const a of accounts) {
    const b = Number(a.balance || 0);
    if (a.account_group === 'cash') cashTotal += b;
    else if (a.account_group === 'investments') investmentsTotal += b;
    else if (MANUAL_ASSET_GROUPS.has(a.account_group)) manualAssetsTotal += b;
    else if (a.account_group === 'credit') {
      creditTotal += b;
      if (a.credit_limit) creditLimitTotal += Number(a.credit_limit);
    } else if (a.account_group === 'loans') loansTotal += b;
  }
  const totalAssets = cashTotal + investmentsTotal + manualAssetsTotal;
  const totalLiabilities = creditTotal + loansTotal;
  const netWorth = totalAssets - totalLiabilities;

  // Categories
  const categories = db.prepare('SELECT * FROM categories ORDER BY sort_order ASC, name ASC').all().map(c => ({
    ...c,
    rollover_enabled: Boolean(c.rollover_enabled),
    is_hidden: Boolean(c.is_hidden),
    exclude_from_budget: Boolean(c.exclude_from_budget),
  }));
  const catMap = Object.fromEntries(categories.map(c => [c.id, c]));
  const excludedBudgetCatIds = new Set(categories.filter(c => c.exclude_from_budget || c.is_hidden).map(c => c.id));
  const compactCat = (cid) => {
    const c = catMap[cid] || catMap.other;
    return c
      ? { id: c.id, name: c.name, emoji: c.emoji, color: c.color, parent_group: c.parent_group }
      : { id: 'other', name: 'Other', emoji: '📦', color: '#94A3B8', parent_group: 'Other' };
  };

  // Load compact order receipts (omit raw_text & items_json to stay well under 1 MiB MCP payload cap)
  const splitChildRows = db.prepare('SELECT id, split_parent_id FROM transactions WHERE split_parent_id IS NOT NULL').all();
  const splitParentIds = new Set(splitChildRows.map(r => r.split_parent_id));
  const splitChildIds = new Set(splitChildRows.map(r => r.id));
  const excludedTxIds = new Set(
    db.prepare('SELECT id FROM transactions WHERE excluded = 1').all().map(r => r.id)
  );
  const receiptRows = db.prepare(`
    SELECT id, vendor, order_id, order_date, total_amount, items_json, summary, source, email_subject,
           matched_tx_id, match_confidence, status, created_at
    FROM order_receipts
    ORDER BY order_date DESC, created_at DESC
    LIMIT 200
  `).all().map(r => ({
    id: r.id,
    vendor: r.vendor,
    order_id: r.order_id,
    order_date: r.order_date,
    total_amount: r.total_amount,
    matched_tx_id: r.matched_tx_id,
    match_confidence: r.match_confidence,
    status: r.status,
    summary: r.summary,
    source: r.source,
    email_subject: r.email_subject,
    items: safeParseJson(r.items_json, []),
    is_split: Boolean(r.matched_tx_id && (splitParentIds.has(r.matched_tx_id) || splitChildIds.has(r.matched_tx_id) || excludedTxIds.has(r.matched_tx_id))),
    created_at: r.created_at,
  }));
  const receiptByTxId = new Map();
  const receiptById = new Map();
  for (const r of receiptRows) {
    receiptById.set(r.id, r);
    if (r.matched_tx_id) receiptByTxId.set(r.matched_tx_id, r);
  }

  // Transactions + AA Reimbursement linking computation (excluding soft-hidden accounts)
  const rawTxs = db.prepare(`
    SELECT t.* FROM transactions t
    WHERE t.excluded = 0
      AND NOT EXISTS (SELECT 1 FROM accounts ha WHERE ha.id = t.account_id AND ha.is_hidden = 1)
    ORDER BY t.date DESC, t.datetime DESC, t.id DESC
  `).all();

  const activeExpenseIds = new Set(
    rawTxs.filter(t => t.tx_type === 'regular' && Number(t.amount) > 0).map(t => t.id)
  );
  const reimbMap = new Map(); // expense tx id -> array of reimbursement entries
  for (const t of rawTxs) {
    if (t.reimburses_tx_id && activeExpenseIds.has(t.reimburses_tx_id)) {
      const offset = Number(t.reimbursement_amount || 0) > 0 ? Number(t.reimbursement_amount) : Math.abs(Number(t.amount || 0));
      if (!reimbMap.has(t.reimburses_tx_id)) reimbMap.set(t.reimburses_tx_id, []);
      reimbMap.get(t.reimburses_tx_id).push({
        id: t.id,
        date: t.date,
        merchant: t.merchant,
        amount: round2(offset),
      });
    }
  }

  const allTxs = rawTxs.map(t => {
    const linked = reimbMap.get(t.id) || [];
    const reimbursedTotal = round2(linked.reduce((s, r) => s + r.amount, 0));
    const netAmount = t.tx_type === 'regular' && Number(t.amount) > 0
      ? round2(Number(t.amount) - reimbursedTotal)
      : round2(Number(t.amount));
    const validReimbTarget = t.reimburses_tx_id && activeExpenseIds.has(t.reimburses_tx_id) ? t.reimburses_tx_id : null;
    const rec = receiptByTxId.get(t.id) || (t.receipt_id ? receiptById.get(t.receipt_id) : null);
    return {
      ...t,
      split_parent_id: t.split_parent_id || null,
      reimburses_tx_id: validReimbTarget,
      pending: Boolean(t.pending),
      reviewed: Boolean(t.reviewed),
      is_recurring: Boolean(t.is_recurring),
      is_manual: Boolean(t.is_manual),
      excluded: Boolean(t.excluded),
      tags: safeParseJson(t.tags, []),
      category: compactCat(t.category_id),
      reimbursed_total: reimbursedTotal,
      net_amount: netAmount,
      linked_reimbursements: linked,
      receipt_id: t.receipt_id || (rec ? rec.id : null),
      receipt_summary: rec ? rec.summary : null,
      receipt_items_count: rec ? rec.items.length : 0,
    };
  });

  // Helper: effective spend & income contribution of a tx (respecting AA reimbursement pairing)
  const effectiveSpendOf = (t) => {
    if (t.tx_type !== 'regular') return 0;
    // If this tx is a partial/full regular refund paired to an expense, keep any unallocated refund credit
    if (t.reimburses_tx_id) {
      if (Number(t.amount) < 0) {
        const offset = Number(t.reimbursement_amount || 0) > 0
          ? Number(t.reimbursement_amount)
          : Math.abs(Number(t.amount));
        return round2(Math.min(0, Number(t.amount) + offset));
      }
      return 0;
    }
    return Number(t.net_amount ?? t.amount ?? 0);
  };
  const effectiveIncomeOf = (t) => {
    if (t.tx_type !== 'income') return 0;
    const gross = Math.abs(Number(t.amount || 0));
    if (t.reimburses_tx_id) {
      const offset = Number(t.reimbursement_amount || 0) > 0 ? Number(t.reimbursement_amount) : gross;
      return round2(Math.max(0, gross - offset));
    }
    return gross;
  };

  // Monthly YTD/multi-month Cash Flow & Savings Rate rollup
  const monthlyMap = new Map();
  const catMonthlySpend = {}; // catId -> { 'YYYY-MM': spend }
  for (const t of allTxs) {
    const ym = String(t.date || '').slice(0, 7);
    if (!YM_RE.test(ym)) continue;
    if (!monthlyMap.has(ym)) {
      monthlyMap.set(ym, { month: ym, spent: 0, excluded_spent: 0, income: 0, transfers: 0, tx_count: 0 });
    }
    const m = monthlyMap.get(ym);
    m.tx_count++;
    if (t.tx_type === 'regular') {
      const sp = effectiveSpendOf(t);
      const cid = t.category_id || 'other';
      if (!catMonthlySpend[cid]) catMonthlySpend[cid] = {};
      catMonthlySpend[cid][ym] = round2((catMonthlySpend[cid][ym] || 0) + sp);
      if (excludedBudgetCatIds.has(cid)) m.excluded_spent += sp;
      else m.spent += sp;
    } else if (t.tx_type === 'income') {
      m.income += effectiveIncomeOf(t);
    } else if (t.tx_type === 'transfer') {
      m.transfers += Math.abs(Number(t.amount || 0));
    }
  }

  const monthlyOverview = [...monthlyMap.values()]
    .sort((a, b) => a.month.localeCompare(b.month))
    .map(m => {
      const spent = round2(m.spent);
      const income = round2(m.income);
      const net = round2(income - spent);
      const savingsRate = income > 0 ? round2((net / income) * 100) : (spent > 0 ? -100 : 0);
      return {
        month: m.month,
        spent,
        excluded_spent: round2(m.excluded_spent),
        income,
        net_cash_flow: net,
        savings_rate_pct: savingsRate,
        is_partial: m.month === currentYm,
        transfers: round2(m.transfers),
        tx_count: m.tx_count,
      };
    });

  const isSingleMonth = YM_RE.test(String(selectedMonth || ''));
  const asOfDay = Number(today.slice(8, 10)) || 1;
  const isPartialMonth = isSingleMonth && selectedMonth === currentYm && asOfDay < 25;

  // Determine paceMonth (always a valid YYYY-MM)
  const paceMonth =
    selectedMonth === 'custom' && customEnd
      ? customEnd.slice(0, 7)
      : (selectedMonth === '30d' || selectedMonth === 'all')
        ? (availableMonths.find(m => m <= currentYm) || currentYm)
        : selectedMonth;

  const isSelectedPeriod = (tx) => {
    if (selectedMonth === 'custom' && customStart && customEnd) {
      return tx.date >= customStart && tx.date <= customEnd;
    }
    if (selectedMonth === '30d') {
      return tx.date >= rolling30Start && tx.date <= today;
    }
    if (selectedMonth === 'all') return true;
    return tx.date.startsWith(selectedMonth);
  };

  const periodTxs = allTxs.filter(isSelectedPeriod);
  const regularSpendTxs = periodTxs.filter(t => t.tx_type === 'regular');
  const incomeTxs = periodTxs.filter(t => t.tx_type === 'income');
  const transferTxs = periodTxs.filter(t => t.tx_type === 'transfer');

  // Count user-excluded (non-split-parent) transactions in the active period (excluding soft-hidden accounts)
  const excludedPeriodRows = db.prepare(`
    SELECT date FROM transactions
    WHERE excluded = 1
      AND id NOT IN (SELECT DISTINCT split_parent_id FROM transactions WHERE split_parent_id IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM accounts ha WHERE ha.id = transactions.account_id AND ha.is_hidden = 1)
  `).all();
  const excludedCount = excludedPeriodRows.filter(isSelectedPeriod).length;

  let totalSpent = 0;
  let excludedCategorySpent = 0;
  for (const t of regularSpendTxs) {
    const sp = effectiveSpendOf(t);
    if (excludedBudgetCatIds.has(t.category_id || 'other')) excludedCategorySpent += sp;
    else totalSpent += sp;
  }
  totalSpent = round2(totalSpent);
  excludedCategorySpent = round2(excludedCategorySpent);
  const totalIncome = round2(incomeTxs.reduce((s, t) => s + effectiveIncomeOf(t), 0));

  // True Cumulative Rollover Calculation per Category
  const allHistoryMonths = [...new Set(
    allTxs.map(t => String(t.date || '').slice(0, 7)).filter(ym => YM_RE.test(ym))
  )].sort();
  const earliestHistoryMonth = allHistoryMonths[0] || paceMonth;

  // Compute period span in months (>= 1) for multi-period monthly averages
  let periodMonths = 1;
  if (selectedMonth === 'all') {
    periodMonths = Math.max(1, allHistoryMonths.length);
  } else if (selectedMonth === 'custom' && customStart && customEnd) {
    const startYm = customStart.slice(0, 7);
    const endYm = customEnd.slice(0, 7);
    const startDay = Number(customStart.slice(8, 10));
    const endDay = Number(customEnd.slice(8, 10));
    if (YM_RE.test(startYm) && YM_RE.test(endYm) && startYm <= endYm && startDay === 1 && endDay === daysInYearMonth(endYm)) {
      periodMonths = Math.max(1, monthDiff(endYm, startYm) + 1);
    } else {
      const sMs = Date.parse(`${customStart}T00:00:00Z`);
      const eMs = Date.parse(`${customEnd}T00:00:00Z`);
      const days = Number.isFinite(sMs) && Number.isFinite(eMs) && eMs >= sMs
        ? Math.round((eMs - sMs) / 86400000) + 1
        : 30;
      periodMonths = Math.max(1, round2(days / 30.4375));
    }
  }
  const avgMonthlySpend = round2(totalSpent / Math.max(1, periodMonths));

  const prevMonthStr = addMonths(paceMonth, -1);
  const last12Months = [];
  for (let i = 11; i >= 0; i--) last12Months.push(addMonths(paceMonth, -i));

  // Category spend breakdown for selected period + prior month comparison
  const catSpend = {};
  const catGrossSpend = {};
  const catPrevSpend = {};
  const catCount = {};
  for (const t of allTxs) {
    if (t.tx_type !== 'regular') continue;
    const cid = t.category_id || 'other';
    const sp = effectiveSpendOf(t);
    if (isSelectedPeriod(t)) {
      catSpend[cid] = (catSpend[cid] || 0) + sp;
      if (!t.reimburses_tx_id) catGrossSpend[cid] = (catGrossSpend[cid] || 0) + Number(t.amount || 0);
      catCount[cid] = (catCount[cid] || 0) + 1;
    }
    if (t.date.startsWith(prevMonthStr)) {
      catPrevSpend[cid] = (catPrevSpend[cid] || 0) + sp;
    }
  }

  const categoryBudgets = categories.map(c => {
    const spent = round2(catSpend[c.id] || 0);
    const grossSpent = round2(catGrossSpend[c.id] || 0);
    const prevSpent = round2(catPrevSpend[c.id] || 0);

    // Real monthly rollover accumulated from prior months
    let computedRollover = 0;
    const rolloverTrail = [];
    if (c.rollover_enabled && !c.exclude_from_budget && !c.is_hidden) {
      const startYm = c.rollover_start_month || earliestHistoryMonth;
      if (startYm <= paceMonth) {
        let carry = Number(c.rollover_balance || 0);
        if (startYm < paceMonth) {
          const priorMonths = listMonthsBetween(startYm, addMonths(paceMonth, -1));
          for (const pm of priorMonths) {
            const pmSpent = catMonthlySpend[c.id]?.[pm] || 0;
            const delta = round2(Number(c.monthly_budget || 0) - pmSpent);
            carry = round2(carry + delta);
            rolloverTrail.push({ month: pm, budget: Number(c.monthly_budget || 0), spent: round2(pmSpent), delta, carry });
          }
        }
        computedRollover = round2(carry);
      }
    }

    const baseBudget = c.exclude_from_budget || c.is_hidden ? 0 : Number(c.monthly_budget || 0);
    const effectiveBudget = c.exclude_from_budget || c.is_hidden
      ? 0
      : round2(baseBudget + computedRollover);
    const left = round2(effectiveBudget - spent);
    const pct = effectiveBudget > 0
      ? round2((spent / effectiveBudget) * 100)
      : (spent > 0 || effectiveBudget < 0 ? 100 : 0);

    // 12-month history & averages for single-category trend
    const history12m = last12Months.map(ym => ({
      month: ym,
      spent: round2(catMonthlySpend[c.id]?.[ym] || 0),
    }));
    const activeMonths12 = history12m.filter(h => allHistoryMonths.includes(h.month) || h.spent > 0);
    const avg12m = activeMonths12.length > 0
      ? round2(activeMonths12.reduce((s, h) => s + h.spent, 0) / activeMonths12.length)
      : 0;
    const last6 = history12m.slice(-6);
    const activeMonths6 = last6.filter(h => allHistoryMonths.includes(h.month) || h.spent > 0);
    const avg6m = activeMonths6.length > 0
      ? round2(activeMonths6.reduce((s, h) => s + h.spent, 0) / activeMonths6.length)
      : 0;

    const isExcludedCat = Boolean(c.exclude_from_budget || c.is_hidden);
    const singleMonthOver = !isExcludedCat && (spent > effectiveBudget && (c.monthly_budget > 0 || effectiveBudget < 0 || spent > 0));
    const overBudget = isSingleMonth ? singleMonthOver : false;
    const sharePct = isExcludedCat || totalSpent <= 0 ? 0 : round2((spent / totalSpent) * 100);

    return {
      ...c,
      spent,
      gross_spent: grossSpent,
      prev_spent: prevSpent,
      tx_count: catCount[c.id] || 0,
      computed_rollover: computedRollover,
      rollover_trail: rolloverTrail.slice(-6),
      effective_budget: effectiveBudget,
      left,
      pct,
      share_pct: sharePct,
      avg_6m: avg6m,
      avg_12m: avg12m,
      history_12m: history12m,
      is_period_aggregate: !isSingleMonth,
      over_budget: overBudget,
      status: isExcludedCat
        ? 'excluded'
        : !isSingleMonth
          ? 'ok'
          : singleMonthOver
            ? 'over'
            : pct >= 80
              ? 'warning'
              : 'ok',
    };
  });

  const totalBudget = round2(
    categoryBudgets
      .filter(c => !c.exclude_from_budget && !c.is_hidden)
      .reduce((s, c) => s + Number(c.monthly_budget || 0), 0)
  );
  const totalEffectiveBudget = round2(
    categoryBudgets
      .filter(c => !c.exclude_from_budget && !c.is_hidden)
      .reduce((s, c) => s + Number(c.effective_budget || 0), 0)
  );

  // Build daily cumulative Spending Pace curve for paceMonth & comparison month
  const daysInMon = daysInYearMonth(paceMonth);
  const daysInPrevMon = daysInYearMonth(prevMonthStr);
  const isCurrentMonth = paceMonth === today.slice(0, 7);
  const currentDay = isCurrentMonth ? Math.min(daysInMon, Number(today.slice(8, 10))) : daysInMon;

  const dailyCur = new Array(daysInMon + 1).fill(0);
  const dailyPrev = new Array(daysInMon + 1).fill(0);
  for (const t of allTxs) {
    if (t.tx_type !== 'regular') continue;
    if (excludedBudgetCatIds.has(t.category_id || 'other')) continue;
    const sp = effectiveSpendOf(t);
    const d = Number(t.date.slice(8, 10));
    if (t.date.startsWith(paceMonth) && d >= 1 && d <= daysInMon) {
      dailyCur[d] += sp;
    } else if (t.date.startsWith(prevMonthStr) && d >= 1 && d <= daysInPrevMon) {
      dailyPrev[Math.min(daysInMon, d)] += sp;
    }
  }

  const paceSeries = [];
  let cumCur = 0;
  let cumPrev = 0;
  for (let day = 1; day <= daysInMon; day++) {
    cumCur += dailyCur[day];
    cumPrev += dailyPrev[day];
    paceSeries.push({
      day,
      ideal: round2((totalBudget / daysInMon) * day),
      actual: day <= currentDay ? round2(cumCur) : null,
      prevMonth: round2(cumPrev),
    });
  }

  // Recurrings enriched with monthly Paid/Upcoming/Overdue/Skipped/Not-Due status & full payment history
  // Pre-filter and pre-lowercase regular outflow merchants once (O(R + N) instead of O(R * N) lowercasing)
  // Also precompute split-sibling totals so splitting a recurring payment preserves full paid amount
  const splitGroupTotals = new Map();
  const regularOutflowTxs = [];
  for (const t of allTxs) {
    if (t.tx_type === 'regular' && t.amount > 0) {
      if (t.split_parent_id) {
        splitGroupTotals.set(t.split_parent_id, round2((splitGroupTotals.get(t.split_parent_id) || 0) + Number(t.amount || 0)));
      }
      regularOutflowTxs.push({
        tx: t,
        merchantLow: String(t.merchant || '').toLowerCase(),
        rawMerchantLow: String(t.raw_merchant || '').toLowerCase(),
      });
    }
  }
  const rawRecurrings = db.prepare('SELECT * FROM recurrings ORDER BY active DESC, next_due_date ASC').all();
  const recurrings = rawRecurrings.map(r => {
    const pat = String(r.match_pattern || r.merchant || '').toLowerCase().trim();
    const skippedMonths = safeParseJson(r.skipped_months, []);
    // Do NOT slice before finding paidInMonthTx — otherwise biweekly bills or older months miss their payment!
    const rawMatchingTxs = pat
      ? regularOutflowTxs
          .filter(x => x.merchantLow.includes(pat) || x.rawMerchantLow.includes(pat))
          .map(x => x.tx)
      : [];

    // Collapse split sibling legs into single combined payments with summed amount
    const seenSplitParents = new Set();
    const allMatchingTxs = [];
    for (const t of rawMatchingTxs) {
      if (t.split_parent_id) {
        if (seenSplitParents.has(t.split_parent_id)) continue;
        seenSplitParents.add(t.split_parent_id);
        allMatchingTxs.push({
          ...t,
          amount: splitGroupTotals.get(t.split_parent_id) ?? t.amount,
        });
      } else {
        allMatchingTxs.push(t);
      }
    }

    const paidInMonthTx = allMatchingTxs.find(t => t.date.startsWith(paceMonth)) || null;
    const freq = String(r.frequency || 'monthly').toLowerCase();
    const nextDueIso = r.next_due_date && ISO_DATE_RE.test(String(r.next_due_date).slice(0, 10))
      ? String(r.next_due_date).slice(0, 10)
      : null;

    // For weekly/biweekly bills, advance/step next_due_date by +7d/+14d into paceMonth instead of snapping to due_day
    let clampedDay;
    let dueDateInMonth;
    if ((freq === 'weekly' || freq === 'biweekly') && nextDueIso) {
      const step = freq === 'weekly' ? 7 : 14;
      const monthStart = `${paceMonth}-01`;
      const monthEnd = `${paceMonth}-${String(daysInMon).padStart(2, '0')}`;
      let cur = nextDueIso;
      let guard = 0;
      if (cur < monthStart) {
        while (cur < monthStart && guard < 120) {
          cur = subtractDays(cur, -step);
          guard++;
        }
      } else if (cur > monthEnd) {
        while (cur > monthEnd && guard < 120) {
          cur = subtractDays(cur, step);
          guard++;
        }
      }
      if (cur.startsWith(paceMonth)) {
        dueDateInMonth = cur;
        clampedDay = Math.min(daysInMon, Math.max(1, Number(cur.slice(8, 10)) || 1));
      } else {
        const dueDay = Number(r.due_day || Number(nextDueIso.slice(8, 10)) || 1);
        clampedDay = Math.min(daysInMon, Math.max(1, dueDay));
        dueDateInMonth = `${paceMonth}-${String(clampedDay).padStart(2, '0')}`;
      }
    } else {
      const dueDay = Number(r.due_day || (nextDueIso ? Number(nextDueIso.slice(8, 10)) : 1) || 1);
      clampedDay = Math.min(daysInMon, Math.max(1, dueDay));
      dueDateInMonth = `${paceMonth}-${String(clampedDay).padStart(2, '0')}`;
    }

    // Determine whether an annual or quarterly bill is actually scheduled in paceMonth
    const anchorYm = String(r.next_due_date || r.last_paid_date || '').slice(0, 7);
    let isDueThisMonth = true;
    if (anchorYm && /^\d{4}-\d{2}$/.test(anchorYm)) {
      const mDiff = Math.abs(monthDiff(paceMonth, anchorYm));
      if (freq === 'annual' || freq === 'yearly') isDueThisMonth = mDiff % 12 === 0;
      else if (freq === 'quarterly') isDueThisMonth = mDiff % 3 === 0;
    }

    // Flag overdue if a prior billing cycle was missed and not skipped (with 7-day holiday grace on weekly bills)
    const daysPastNextDue = nextDueIso
      ? Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${nextDueIso}T00:00:00Z`)) / 86400000)
      : 0;
    const isPastCycleOverdue = Boolean(
      paceMonth === currentYm &&
      nextDueIso &&
      nextDueIso < `${currentYm}-01` &&
      !skippedMonths.includes(nextDueIso.slice(0, 7)) &&
      (freq !== 'weekly' || daysPastNextDue > 7)
    );

    let monthStatus = 'upcoming';
    if (skippedMonths.includes(paceMonth)) {
      monthStatus = 'skipped';
    } else if (paidInMonthTx) {
      monthStatus = 'paid';
    } else if (!isDueThisMonth) {
      monthStatus = 'not_due';
    } else if (dueDateInMonth < today || isPastCycleOverdue) {
      monthStatus = 'overdue';
    }

    const overdueDate = monthStatus === 'overdue'
      ? (isPastCycleOverdue ? nextDueIso : dueDateInMonth)
      : null;
    const effectiveNextDue = (freq === 'weekly' || freq === 'biweekly') && monthStatus === 'upcoming' && nextDueIso && nextDueIso < today
      ? dueDateInMonth
      : r.next_due_date;

    return {
      ...r,
      next_due_date: effectiveNextDue,
      active: Boolean(r.active),
      is_manual: Boolean(r.is_manual),
      due_day: clampedDay,
      due_date_in_month: dueDateInMonth,
      overdue_date: overdueDate,
      skipped_months: skippedMonths,
      month_status: monthStatus,
      matched_tx: paidInMonthTx
        ? { id: paidInMonthTx.id, date: paidInMonthTx.date, amount: paidInMonthTx.amount, merchant: paidInMonthTx.merchant, account_name: paidInMonthTx.account_name }
        : null,
      payment_history: allMatchingTxs.slice(0, 6).map(t => ({
        id: t.id,
        date: t.date,
        amount: t.amount,
        account_name: t.account_name,
      })),
      category: compactCat(r.category_id),
    };
  });

  const activeRecurrings = recurrings.filter(r => r.active);
  // Keep all_recurrings lightweight by omitting duplicated nested payment_history entries
  const lightAllRecurrings = recurrings.map(r => ({ ...r, payment_history: [] }));

  // Tags Aggregation Report (both all-time & scoped to active period)
  const buildTagReports = (txList) => {
    const tagMap = new Map();
    for (const t of txList) {
      if (!Array.isArray(t.tags) || t.tags.length === 0) continue;
      for (const rawTag of t.tags) {
        const tag = String(rawTag || '').trim();
        if (!tag) continue;
        if (!tagMap.has(tag)) {
          tagMap.set(tag, {
            tag,
            tx_count: 0,
            gross_spent: 0,
            net_spent: 0,
            reimbursed: 0,
            income: 0,
            first_date: t.date,
            last_date: t.date,
            cat_counts: {},
          });
        }
        const g = tagMap.get(tag);
        g.tx_count++;
        if (t.date < g.first_date) g.first_date = t.date;
        if (t.date > g.last_date) g.last_date = t.date;
        if (t.tx_type === 'regular') {
          if (!t.reimburses_tx_id) g.gross_spent += Number(t.amount || 0);
          g.net_spent += effectiveSpendOf(t);
          g.reimbursed += Number(t.reimbursed_total || 0);
          const cid = t.category_id || 'other';
          g.cat_counts[cid] = (g.cat_counts[cid] || 0) + 1;
        } else if (t.tx_type === 'income') {
          g.income += effectiveIncomeOf(t);
        }
      }
    }
    return [...tagMap.values()]
      .map(g => {
        const topCid = Object.entries(g.cat_counts).sort((a, b) => b[1] - a[1])[0]?.[0] || 'other';
        return {
          tag: g.tag,
          tx_count: g.tx_count,
          gross_spent: round2(g.gross_spent),
          net_spent: round2(g.net_spent),
          reimbursed: round2(g.reimbursed),
          income: round2(g.income),
          first_date: g.first_date,
          last_date: g.last_date,
          top_category: compactCat(topCid),
        };
      })
      .sort((a, b) => b.net_spent - a.net_spent || b.tx_count - a.tx_count);
  };
  const tagReports = buildTagReports(allTxs);
  const periodTagReports = selectedMonth === 'all' ? tagReports : buildTagReports(periodTxs);

  // Goals with live linked-account progress & required monthly savings
  const goalRows = db.prepare('SELECT * FROM goals ORDER BY is_completed ASC, target_date ASC, created_at DESC').all();
  const goals = goalRows.map(g => {
    const linkedAcct = g.account_id ? accountMap[g.account_id] : null;
    const currentAmt = linkedAcct && g.use_account_balance
      ? round2(Number(linkedAcct.balance || 0))
      : round2(Number(g.current_amount || 0));
    const targetAmt = round2(Number(g.target_amount || 0));
    const remaining = round2(Math.max(0, targetAmt - currentAmt));
    const pct = targetAmt > 0 ? round2(Math.min(100, (currentAmt / targetAmt) * 100)) : 0;

    let monthsLeft = null;
    let requiredMonthly = 0;
    let onTrack = remaining <= 0 || Number(g.monthly_contribution || 0) > 0;
    if (g.target_date) {
      const tMs = Date.parse(`${g.target_date}T00:00:00Z`);
      const nowMs = Date.parse(`${today}T00:00:00Z`);
      if (Number.isFinite(tMs) && Number.isFinite(nowMs)) {
        const diffDays = (tMs - nowMs) / 86400000;
        monthsLeft = Math.max(0, Math.ceil(diffDays / 30.4375));
        requiredMonthly = remaining <= 0 ? 0 : monthsLeft > 0 ? round2(remaining / monthsLeft) : remaining;
        if (remaining > 0) {
          const contrib = Number(g.monthly_contribution || 0);
          if (contrib <= 0 || monthsLeft === 0) {
            onTrack = false;
          } else {
            onTrack = contrib >= requiredMonthly * 0.95;
          }
        } else {
          onTrack = true;
        }
      }
    }

    return {
      ...g,
      use_account_balance: Boolean(g.use_account_balance),
      is_completed: Boolean(g.is_completed) || (targetAmt > 0 && currentAmt >= targetAmt),
      current_amount: currentAmt,
      target_amount: targetAmt,
      remaining,
      pct,
      months_left: monthsLeft,
      required_monthly: requiredMonthly,
      on_track: onTrack,
      linked_account_name: linkedAcct ? `${linkedAcct.institution} · ${linkedAcct.name}` : null,
    };
  });

  // Holdings & Investments Panorama (exclude holdings belonging to hidden accounts)
  const hiddenAcctIds = new Set(hiddenAccounts.map(a => a.id));
  const holdings = db.prepare('SELECT * FROM holdings ORDER BY market_value DESC').all()
    .filter(h => !h.account_id || !hiddenAcctIds.has(h.account_id))
    .map(h => ({
      ...h,
      is_manual: Boolean(h.is_manual),
    }));

  const nwHistory = computeNetWorthHistory(db, accounts, allTxs, today);
  const investments = computeInvestmentsPanorama(db, accounts, holdings, nwHistory.monthly_history, today);

  // Anomalies (on multi-month all/custom views, scope tx anomaly scans to the latest 35-day window to prevent stale alert floods)
  const anomalyWindowEnd = selectedMonth === 'custom' && customEnd ? customEnd : today;
  const anomalyWindowStart = subtractDays(anomalyWindowEnd, 35);
  const anomalyTxs = (isSingleMonth || selectedMonth === '30d')
    ? periodTxs
    : periodTxs.filter(t => t.date >= anomalyWindowStart && t.date <= anomalyWindowEnd);

  const anomalies = computeAnomalies(db, {
    month: paceMonth,
    asOf: today,
    categoryBudgets,
    catMonthlySpend,
    recurrings: activeRecurrings,
    allTxs,
    periodTxs: anomalyTxs,
  });

  // Scope To Review & returned transactions to selected period (keeps payload safely < 550 KB unless unlimitedTransactions requested)
  const periodUnreviewed = periodTxs.filter(t => !t.reviewed && t.tx_type !== 'investment');
  const toReview = periodUnreviewed.slice(0, 40);
  const tagOpt = opts.tag && opts.tag !== 'all' ? String(opts.tag).trim() : null;
  const filteredForReturn = tagOpt ? periodTxs.filter(t => (t.tags || []).includes(tagOpt)) : periodTxs;
  const maxReturnedTxs = opts.unlimitedTransactions
    ? filteredForReturn.length
    : (selectedMonth === 'all' || selectedMonth === 'custom' ? 300 : 800);
  const returnedTxs = filteredForReturn.slice(0, maxReturnedTxs);

  const rules = db.prepare('SELECT * FROM rules ORDER BY priority ASC, created_at DESC').all().map(r => ({
    ...r,
    add_tags: safeParseJson(r.add_tags, []),
  }));
  const syncRuns = db.prepare('SELECT * FROM sync_runs ORDER BY ran_at DESC LIMIT 12').all();

  const creditScore = getMeta(db, 'credit_score', { score: 800, provider: 'VantageScore 3.0 · Experian', updated: today });
  const notionHub = getMeta(db, 'notion_hub', null);
  const autoSyncConfig = getMeta(db, 'auto_sync_config', {
    enabled: false,
    frequency: 'daily',
    time_of_day: '08:30',
    digest_frequency: 'weekly',
    digest_day: 'Sun',
    digest_email: '',
    auto_match_receipts: true,
    last_run_at: null,
    last_run_status: null,
  });

  const savingsRatePct = totalIncome > 0
    ? round2(((totalIncome - totalSpent) / totalIncome) * 100)
    : (totalSpent > 0 ? -100 : 0);

  const leftToSpendEffective = round2(totalEffectiveBudget - totalSpent);
  const leftToSpendBase = round2(totalBudget - totalSpent);

  return {
    as_of: today,
    selected_month: selectedMonth,
    custom_start: customStart,
    custom_end: customEnd,
    rolling_30d_start: rolling30Start,
    pace_month: paceMonth,
    prev_month: prevMonthStr,
    available_months: availableMonths,
    monthly_overview: monthlyOverview,
    summary: {
      net_worth: round2(netWorth),
      total_assets: round2(totalAssets),
      total_liabilities: round2(totalLiabilities),
      cash_total: round2(cashTotal),
      investments_total: round2(investmentsTotal),
      manual_assets_total: round2(manualAssetsTotal),
      credit_total: round2(creditTotal),
      loans_total: round2(loansTotal),
      credit_limit_total: round2(creditLimitTotal),
      credit_utilization_pct: creditLimitTotal > 0 ? round2((creditTotal / creditLimitTotal) * 100) : 0,
      total_spent: totalSpent,
      excluded_category_spent: excludedCategorySpent,
      total_income: totalIncome,
      net_cash_flow: round2(totalIncome - totalSpent),
      savings_rate_pct: savingsRatePct,
      savings_rate_partial: isPartialMonth,
      is_single_month: isSingleMonth,
      is_partial_month: isPartialMonth,
      period_months: periodMonths,
      avg_monthly_spend: avgMonthlySpend,
      total_budget: totalBudget,
      total_effective_budget: totalEffectiveBudget,
      left_to_spend: isSingleMonth ? leftToSpendEffective : leftToSpendBase,
      left_to_spend_effective: leftToSpendEffective,
      left_to_spend_base: leftToSpendBase,
      ideal_spent_today: paceSeries[Math.max(0, currentDay - 1)]?.ideal ?? totalBudget,
      pace_delta: round2((paceSeries[Math.max(0, currentDay - 1)]?.actual ?? totalSpent) - (paceSeries[Math.max(0, currentDay - 1)]?.ideal ?? totalBudget)),
      to_review_count: periodUnreviewed.length,
      active_alerts_count: anomalies.filter(a => !a.dismissed).length,
      transfer_volume: round2(transferTxs.reduce((s, t) => s + Math.abs(Number(t.amount || 0)), 0)),
      account_count: accounts.length,
      transaction_count: periodTxs.length,
      returned_transaction_count: returnedTxs.length,
      excluded_count: excludedCount,
      total_tx_count: allTxs.length,
      transactions_truncated: filteredForReturn.length > returnedTxs.length,
      credit_score: creditScore,
      notion_hub: notionHub,
    },
    pace_series: paceSeries,
    category_budgets: categoryBudgets,
    to_review: toReview,
    transactions: returnedTxs,
    accounts,
    hidden_accounts: hiddenAccounts,
    holdings,
    investments,
    recurrings: activeRecurrings,
    all_recurrings: lightAllRecurrings,
    rules,
    goals,
    tag_reports: tagReports,
    period_tag_reports: periodTagReports,
    order_receipts: receiptRows.slice(0, 80),
    anomalies,
    auto_sync_config: autoSyncConfig,
    net_worth_snapshots: nwHistory.daily_snapshots,
    net_worth_history: nwHistory.monthly_history,
    sync_runs: syncRuns,
  };
}

/**
 * Server-backed paginated transaction query across the full SQLite ledger (including excluded transactions).
 * Returns enriched transactions matching state.transactions shape along with full-period totals & pagination info.
 */
export function queryTransactions(db, opts = {}) {
  const rawAsOf = opts.as_of || opts.asOf || '';
  const today = ISO_DATE_RE.test(String(rawAsOf).slice(0, 10)) ? String(rawAsOf).slice(0, 10) : getTodayIso();
  const rawStart = opts.start_date || opts.startDate || null;
  const rawEnd = opts.end_date || opts.endDate || null;
  let sDate = rawStart && ISO_DATE_RE.test(String(rawStart).slice(0, 10)) ? String(rawStart).slice(0, 10) : null;
  let eDate = rawEnd && ISO_DATE_RE.test(String(rawEnd).slice(0, 10)) ? String(rawEnd).slice(0, 10) : null;
  if (sDate && eDate && sDate > eDate) {
    [sDate, eDate] = [eDate, sDate];
  }
  const mon = opts.month ? String(opts.month).trim() : null;

  if (mon === 'custom' && (!sDate || !eDate)) {
    throw new Error('month="custom" requires both start_date and end_date (YYYY-MM-DD)');
  }

  const escapeLike = (str) => String(str).replace(/[\\%_]/g, '\\$&');
  const where = [];
  const params = [];

  // Exclude transactions belonging to soft-hidden accounts
  where.push('NOT EXISTS (SELECT 1 FROM accounts ha WHERE ha.id = t.account_id AND ha.is_hidden = 1)');

  if (opts.excluded === true) {
    where.push('t.excluded = 1 AND t.id NOT IN (SELECT DISTINCT split_parent_id FROM transactions WHERE split_parent_id IS NOT NULL)');
  } else {
    where.push('t.excluded = 0');
  }

  if (sDate && eDate) {
    where.push('t.date >= ? AND t.date <= ?');
    params.push(String(sDate).slice(0, 10), String(eDate).slice(0, 10));
  } else if (mon === '30d') {
    where.push('t.date >= ? AND t.date <= ?');
    params.push(subtractDays(today, 29), today);
  } else if (mon && mon !== 'all') {
    if (YM_RE.test(mon)) {
      where.push('t.date >= ? AND t.date <= ?');
      params.push(`${mon}-01`, `${mon}-31`);
    } else {
      where.push("t.date LIKE ? ESCAPE '\\'");
      params.push(`${escapeLike(mon)}%`);
    }
  }

  const txType = opts.tx_type && opts.tx_type !== 'all' ? String(opts.tx_type).trim() : null;
  if (txType) {
    where.push('t.tx_type = ?');
    params.push(txType);
  }

  const reviewFilter = opts.review_filter ? String(opts.review_filter).trim() : 'all';
  if (reviewFilter === 'unreviewed') {
    where.push('t.reviewed = 0');
    if (!txType) {
      where.push("t.tx_type != 'investment'");
    }
  } else if (reviewFilter === 'reviewed') {
    where.push('t.reviewed = 1');
  }

  const explicitCategoryFilter = Boolean(opts.category_id && opts.category_id !== 'all');
  if (explicitCategoryFilter) {
    where.push('t.category_id = ?');
    params.push(String(opts.category_id).trim());
  }

  if (opts.account_id && opts.account_id !== 'all') {
    const aid = String(opts.account_id).trim();
    where.push('(t.account_id = ? OR (t.account_id IS NULL AND t.account_name = ?))');
    params.push(aid, aid);
  }

  if (opts.tag && opts.tag !== 'all') {
    where.push("EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(t.tags) THEN t.tags ELSE '[]' END) WHERE value = ?)");
    params.push(String(opts.tag).trim());
  }

  const q = opts.search ? String(opts.search).trim().toLowerCase() : '';
  if (q) {
    const pat = `%${escapeLike(q)}%`;
    const tagPat = q.startsWith('#') && q.length > 1 ? `%${escapeLike(q.slice(1))}%` : pat;
    where.push(`(
      lower(t.merchant) LIKE ? ESCAPE '\\'
      OR lower(t.raw_merchant) LIKE ? ESCAPE '\\'
      OR lower(COALESCE(t.account_name, '')) LIKE ? ESCAPE '\\'
      OR lower(COALESCE(t.account_mask, '')) LIKE ? ESCAPE '\\'
      OR lower(COALESCE(t.notes, '')) LIKE ? ESCAPE '\\'
      OR lower(t.date) LIKE ? ESCAPE '\\'
      OR lower(COALESCE(c.name, '')) LIKE ? ESCAPE '\\'
      OR EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(t.tags) THEN t.tags ELSE '[]' END) WHERE lower(value) LIKE ? ESCAPE '\\')
    )`);
    params.push(pat, pat, pat, pat, pat, pat, pat, tagPat);
  }

  const whereSql = where.join(' AND ');
  const rawLimit = Number(opts.limit);
  const limit = opts.unlimited
    ? 50000
    : (Number.isFinite(rawLimit) ? Math.min(500, Math.max(1, Math.trunc(rawLimit))) : 100);
  const rawOffset = Number(opts.offset);
  const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.trunc(rawOffset)) : 0;

  // Exclude exclude_from_budget / hidden categories (e.g. taxes) from net_spending unless explicitly filtering by a category or viewing excluded txs
  const excludeBudgetCatsGuard = (opts.excluded !== true && !explicitCategoryFilter)
    ? 'WHEN COALESCE(c.exclude_from_budget, 0) = 1 OR COALESCE(c.is_hidden, 0) = 1 THEN 0'
    : '';

  const aggRow = db.prepare(`
    SELECT
      COUNT(*) AS total_count,
      COALESCE(SUM(
        CASE
          WHEN t.tx_type != 'regular' THEN 0
          ${excludeBudgetCatsGuard}
          WHEN t.excluded = 1 THEN t.amount
          WHEN t.reimburses_tx_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM transactions e
            WHERE e.id = t.reimburses_tx_id AND e.excluded = 0 AND e.tx_type = 'regular' AND e.amount > 0
              AND NOT EXISTS (SELECT 1 FROM accounts ha WHERE ha.id = e.account_id AND ha.is_hidden = 1)
          ) THEN
            CASE
              WHEN t.amount < 0 AND (t.amount + CASE WHEN t.reimbursement_amount > 0 THEN t.reimbursement_amount ELSE ABS(t.amount) END) < 0
                THEN (t.amount + CASE WHEN t.reimbursement_amount > 0 THEN t.reimbursement_amount ELSE ABS(t.amount) END)
              ELSE 0
            END
          WHEN t.amount > 0 THEN
            t.amount - COALESCE((
              SELECT SUM(CASE WHEN r.reimbursement_amount > 0 THEN r.reimbursement_amount ELSE ABS(r.amount) END)
              FROM transactions r
              WHERE r.excluded = 0 AND r.reimburses_tx_id = t.id
                AND NOT EXISTS (SELECT 1 FROM accounts ha WHERE ha.id = r.account_id AND ha.is_hidden = 1)
            ), 0)
          ELSE t.amount
        END
      ), 0) AS net_spending
    FROM transactions t
    LEFT JOIN categories c ON c.id = t.category_id
    WHERE ${whereSql}
  `).get(...params);

  const totalCount = Number(aggRow?.total_count || 0);
  const netSpending = round2(Number(aggRow?.net_spending || 0));

  const rawRows = db.prepare(`
    SELECT t.*
    FROM transactions t
    LEFT JOIN categories c ON c.id = t.category_id
    WHERE ${whereSql}
    ORDER BY t.date DESC, t.datetime DESC, t.id DESC
    LIMIT ? OFFSET ?
  `).all(...params, limit, offset);

  const catRows = db.prepare('SELECT id, name, emoji, color, parent_group FROM categories').all();
  const catMap = Object.fromEntries(catRows.map(c => [c.id, c]));
  const compactCat = (cid) => {
    const c = catMap[cid] || catMap.other;
    return c
      ? { id: c.id, name: c.name, emoji: c.emoji, color: c.color, parent_group: c.parent_group }
      : { id: 'other', name: 'Other', emoji: '📦', color: '#94A3B8', parent_group: 'Other' };
  };

  const reimbMap = new Map();
  const validTargets = new Set();
  const receiptByTxId = new Map();
  const receiptById = new Map();

  if (rawRows.length > 0) {
    const rowIds = rawRows.map(r => r.id);
    const idPlaceholders = rowIds.map(() => '?').join(',');

    // Linked reimbursements pointing to returned expenses (excluding hidden accounts)
    const reimbRows = db.prepare(`
      SELECT id, date, merchant, amount, reimburses_tx_id, reimbursement_amount
      FROM transactions
      WHERE excluded = 0 AND reimburses_tx_id IN (${idPlaceholders})
        AND NOT EXISTS (SELECT 1 FROM accounts ha WHERE ha.id = transactions.account_id AND ha.is_hidden = 1)
    `).all(...rowIds);
    for (const r of reimbRows) {
      const offsetAmt = Number(r.reimbursement_amount || 0) > 0 ? Number(r.reimbursement_amount) : Math.abs(Number(r.amount || 0));
      if (!reimbMap.has(r.reimburses_tx_id)) reimbMap.set(r.reimburses_tx_id, []);
      reimbMap.get(r.reimburses_tx_id).push({
        id: r.id,
        date: r.date,
        merchant: r.merchant,
        amount: round2(offsetAmt),
      });
    }

    // Validate reimburses_tx_id targets for returned rows that reimburse an expense
    const targetIds = [...new Set(rawRows.map(r => r.reimburses_tx_id).filter(Boolean))];
    if (targetIds.length > 0) {
      const tPlaceholders = targetIds.map(() => '?').join(',');
      const validRows = db.prepare(`
        SELECT id FROM transactions
        WHERE excluded = 0 AND tx_type = 'regular' AND amount > 0 AND id IN (${tPlaceholders})
          AND NOT EXISTS (SELECT 1 FROM accounts ha WHERE ha.id = transactions.account_id AND ha.is_hidden = 1)
      `).all(...targetIds);
      for (const vr of validRows) validTargets.add(vr.id);
    }

    // Matched order receipts for returned rows (by matched_tx_id OR receipt_id for split children)
    const receiptIds = [...new Set(rawRows.map(r => r.receipt_id).filter(Boolean))];
    const recWhere = [`matched_tx_id IN (${idPlaceholders})`];
    const recParams = [...rowIds];
    if (receiptIds.length > 0) {
      recWhere.push(`id IN (${receiptIds.map(() => '?').join(',')})`);
      recParams.push(...receiptIds);
    }
    const receiptRows = db.prepare(`
      SELECT id, matched_tx_id, summary, items_json
      FROM order_receipts
      WHERE ${recWhere.join(' OR ')}
    `).all(...recParams);
    for (const rec of receiptRows) {
      const items = safeParseJson(rec.items_json, []);
      const entry = {
        id: rec.id,
        summary: rec.summary,
        items_count: Array.isArray(items) ? items.length : 0,
      };
      receiptById.set(rec.id, entry);
      if (rec.matched_tx_id) receiptByTxId.set(rec.matched_tx_id, entry);
    }
  }

  const transactions = rawRows.map(t => {
    const isExcluded = Boolean(t.excluded);
    const linked = !isExcluded && t.tx_type === 'regular' && Number(t.amount) > 0
      ? (reimbMap.get(t.id) || [])
      : [];
    const reimbursedTotal = round2(linked.reduce((s, r) => s + r.amount, 0));
    const netAmount = !isExcluded && t.tx_type === 'regular' && Number(t.amount) > 0
      ? round2(Number(t.amount) - reimbursedTotal)
      : round2(Number(t.amount));
    const validReimbTarget = !isExcluded && t.reimburses_tx_id && validTargets.has(t.reimburses_tx_id)
      ? t.reimburses_tx_id
      : null;
    const rec = receiptByTxId.get(t.id) || (t.receipt_id ? receiptById.get(t.receipt_id) : null);

    return {
      ...t,
      split_parent_id: t.split_parent_id || null,
      reimburses_tx_id: validReimbTarget,
      pending: Boolean(t.pending),
      reviewed: Boolean(t.reviewed),
      is_recurring: Boolean(t.is_recurring),
      is_manual: Boolean(t.is_manual),
      excluded: isExcluded,
      tags: safeParseJson(t.tags, []),
      category: compactCat(t.category_id),
      reimbursed_total: reimbursedTotal,
      net_amount: netAmount,
      linked_reimbursements: linked,
      receipt_id: t.receipt_id || (rec ? rec.id : null),
      receipt_summary: rec ? rec.summary : null,
      receipt_items_count: rec ? rec.items_count : 0,
    };
  });

  return {
    transactions,
    total_count: totalCount,
    net_spending: netSpending,
    has_more: offset + transactions.length < totalCount,
    limit,
    offset,
  };
}

/**
 * Search cross-month AA reimbursement / expense pairing candidates around a target transaction.
 */
export function searchReimbursementCandidates(db, { tx_id, query = '', limit = 80 }) {
  const tx = db.prepare(`
    SELECT * FROM transactions
    WHERE id = ? AND excluded = 0
      AND NOT EXISTS (SELECT 1 FROM accounts ha WHERE ha.id = transactions.account_id AND ha.is_hidden = 1)
  `).get(tx_id);
  if (!tx) return { ok: false, candidates: [] };

  const isExpense = tx.tx_type === 'regular' && Number(tx.amount) > 0;
  const isInflow = tx.tx_type === 'income' || (tx.tx_type !== 'investment' && Number(tx.amount) < 0);
  if (!isExpense && !isInflow) return { ok: true, candidates: [] };

  const rows = isExpense
    ? db.prepare(`
        SELECT id, date, merchant, raw_merchant, amount, tx_type, account_name, account_mask, category_id
        FROM transactions
        WHERE excluded = 0 AND id != ?
          AND NOT EXISTS (SELECT 1 FROM accounts ha WHERE ha.id = transactions.account_id AND ha.is_hidden = 1)
          AND (reimburses_tx_id IS NULL OR reimburses_tx_id = '')
          AND tx_type != 'investment'
          AND (tx_type = 'income' OR amount < 0)
        ORDER BY ABS(julianday(date) - julianday(?)) ASC, date DESC
        LIMIT 250
      `).all(tx.id, tx.date)
    : db.prepare(`
        SELECT id, date, merchant, raw_merchant, amount, tx_type, account_name, account_mask, category_id
        FROM transactions
        WHERE excluded = 0 AND id != ?
          AND NOT EXISTS (SELECT 1 FROM accounts ha WHERE ha.id = transactions.account_id AND ha.is_hidden = 1)
          AND tx_type = 'regular' AND amount > 0
        ORDER BY ABS(julianday(date) - julianday(?)) ASC, date DESC
        LIMIT 250
      `).all(tx.id, tx.date);

  const q = String(query || '').trim().toLowerCase();
  const filtered = q
    ? rows.filter(r =>
        String(r.merchant || '').toLowerCase().includes(q) ||
        String(r.raw_merchant || '').toLowerCase().includes(q) ||
        String(r.account_name || '').toLowerCase().includes(q) ||
        String(r.date || '').includes(q) ||
        String(Math.abs(Number(r.amount || 0))).includes(q)
      )
    : rows;

  return { ok: true, candidates: filtered.slice(0, limit) };
}

export function safeParseJson(str, fallback) {
  if (str == null) return fallback;
  try { return JSON.parse(str); } catch { return fallback; }
}

export function round2(n) {
  return Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100 || 0;
}
