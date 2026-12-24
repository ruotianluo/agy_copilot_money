import crypto from 'node:crypto';
import {
  uid,
  round2,
  getTodayIso,
  getDashboardState,
  getMeta,
  setMeta,
  addMonths,
  daysInYearMonth,
  withTransaction,
  MANUAL_ASSET_GROUPS,
  safeParseJson,
  loadPersonalConfig,
} from './db.mjs';

const PLAID_CATEGORY_MAP = {
  groceries: 'groceries',
  food_and_drink: 'dining',
  dining_drinks: 'dining',
  dining: 'dining',
  restaurants: 'dining',
  housing: 'housing',
  rent_and_utilities: 'housing',
  entertainment: 'entertainment',
  shopping: 'shopping',
  general_merchandise: 'shopping',
  travel: 'travel',
  transportation: 'transportation',
  bills_utilities: 'bills_utilities',
  health_wellness: 'health_wellness',
  medical: 'health_wellness',
  family_kids: 'kids_education',
  education: 'kids_education',
  services: 'services',
  subscriptions: 'subscriptions',
  gifts_donations: 'gifts_donations',
};

function mapPlaidCategory(origCat) {
  const c = String(origCat || '').toLowerCase().trim();
  if (!c) return 'other';
  if (PLAID_CATEGORY_MAP[c]) return PLAID_CATEGORY_MAP[c];
  // Plaid v2 Personal Finance Categories (used by Muse / Plaid API v2)
  if (c.includes('grocer') || c.includes('supermarket')) return 'groceries';
  if (c.startsWith('food_and_drink')) return 'dining';
  if (c.startsWith('transportation')) return 'transportation';
  if (c.startsWith('travel')) return 'travel';
  if (c.startsWith('entertainment')) return 'entertainment';
  if (c.startsWith('medical') || c.startsWith('personal_care')) return 'health_wellness';
  if (c.includes('childcare') || c.includes('education') || c.includes('school')) return 'kids_education';
  if (c.startsWith('rent_and_utilities_rent')) return 'housing';
  if (c.startsWith('rent_and_utilities')) return 'bills_utilities';
  if (c.startsWith('general_merchandise')) return 'shopping';
  if (c.startsWith('home_improvement') || c.startsWith('general_services')) return 'services';
  if (c.includes('tax_payment')) return 'taxes';
  if (c.includes('donation') || c.includes('charity')) return 'gifts_donations';
  return 'other';
}

function normText(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function cleanMerchantDisplay(raw) {
  let s = String(raw || '').trim();
  s = s.replace(/^(SQ\s*\*|TST\*\s*|PAYPAL\s*\*\s*|LINK\*\s*|SP\s+)/i, '');
  s = s.replace(/\s+(WITHDRAWAL|DEPOSIT|PAID_INTEREST|PURCHASED|SOLD|INTEREST)$/i, '');
  s = s.replace(/\s+-\s+Web Payments.*$/i, '');
  s = s.replace(/\s+/g, ' ').trim();
  return s || raw || 'Unknown Merchant';
}

function accountGroupFromType(type, subtype) {
  const t = String(type || '').toLowerCase();
  const st = String(subtype || '').toLowerCase();
  if (t === 'credit' || st.includes('credit')) return 'credit';
  if (t === 'loan' || st.includes('loan') || st.includes('mortgage')) return 'loans';
  if (t === 'investment' || ['brokerage', '401k', 'ira', 'roth', 'stock plan', 'crypto exchange'].some(k => st.includes(k))) {
    return 'investments';
  }
  return 'cash';
}

function canonicalAccountId(institution, name, mask, type) {
  const inst = normText(institution || 'unknown').replace(/\s+/g, '_');
  const m = String(mask || '').replace(/[^0-9]/g, '').slice(-4);
  if (m) return `${inst}_${m}`;
  const nm = normText(name || type || 'acct').replace(/\s+/g, '_').slice(0, 32);
  return `${inst}_${nm}`;
}

function loadRules(db) {
  return db.prepare('SELECT * FROM rules ORDER BY priority ASC, created_at DESC').all();
}

/**
 * Multi-condition rule evaluator:
 * supports match_pattern + match_field + min_amount + max_amount + account_id + direction.
 */
export function ruleMatchesTransaction(rule, { rawMerchant = '', merchant = '', notes = '', amount = 0, accountId = null }) {
  const pat = String(rule.match_pattern || '').toLowerCase().trim();
  const field = String(rule.match_field || 'merchant').toLowerCase();
  const rawLow = String(rawMerchant || '').toLowerCase();
  const merchLow = String(merchant || '').toLowerCase();
  const notesLow = String(notes || '').toLowerCase();

  if (pat) {
    let textMatch = false;
    if (field === 'raw_merchant') textMatch = rawLow.includes(pat);
    else if (field === 'notes') textMatch = notesLow.includes(pat);
    else if (field === 'any') textMatch = rawLow.includes(pat) || merchLow.includes(pat) || notesLow.includes(pat);
    else textMatch = rawLow.includes(pat) || merchLow.includes(pat);
    if (!textMatch) return false;
  }

  const absAmt = Math.abs(Number(amount || 0));
  if (rule.min_amount !== null && rule.min_amount !== undefined && rule.min_amount !== '' && absAmt < Number(rule.min_amount)) {
    return false;
  }
  if (rule.max_amount !== null && rule.max_amount !== undefined && rule.max_amount !== '' && absAmt > Number(rule.max_amount)) {
    return false;
  }
  if (rule.account_id && String(rule.account_id).trim()) {
    if (!accountId || accountId !== rule.account_id) return false;
  }
  const dir = String(rule.direction || 'any').toLowerCase();
  if (dir === 'outflow' && Number(amount || 0) <= 0) return false;
  if (dir === 'inflow' && Number(amount || 0) >= 0) return false;

  // Must have at least one active condition so an empty rule doesn't match everything
  const hasAnyCond = Boolean(
    pat ||
    (rule.min_amount !== null && rule.min_amount !== undefined && rule.min_amount !== '') ||
    (rule.max_amount !== null && rule.max_amount !== undefined && rule.max_amount !== '') ||
    (rule.account_id && String(rule.account_id).trim()) ||
    dir !== 'any'
  );
  return hasAnyCond;
}

export function classifyTransaction(rules, { rawMerchant, amount, originalCategory, accountGroup, accountId = null, notes = '', rhType, personalConfig = undefined }) {
  const rawLower = String(rawMerchant || '').toLowerCase();
  const origCat = String(originalCategory || '').toLowerCase().trim();
  const rhT = String(rhType || '').toUpperCase();
  const pConfig = personalConfig === undefined ? loadPersonalConfig() : (personalConfig || {});
  const selfTransferPatterns = Array.isArray(pConfig.self_transfer_patterns) ? pConfig.self_transfer_patterns : [];
  const matchesSelfTransfer = selfTransferPatterns.some(pat => pat && rawLower.includes(String(pat).toLowerCase()));

  let merchant = cleanMerchantDisplay(rawMerchant);
  let categoryId = mapPlaidCategory(origCat);
  let txType = 'regular';
  let isRecurring = 0;
  let addedTags = [];

  // Source-level type classification (supports Plaid v1 short names + Plaid v2 / Muse taxonomy)
  if (
    ['buy', 'sell', 'margin expense', 'dividend'].includes(origCat) ||
    origCat.startsWith('investment_') ||
    (accountGroup === 'investments' && ['deposit', 'withdrawal', 'fee', 'cash'].includes(origCat)) ||
    /^(buy|sell)\s+\d+/i.test(rawLower) ||
    rawLower.includes('monthly margin used')
  ) {
    txType = 'investment';
  } else if (
    ['transfers', 'transfer'].includes(origCat) ||
    origCat.startsWith('transfer_') ||
    origCat.startsWith('loan_payments_credit_card_payment') ||
    rhT === 'CREDIT_CARD_PAYMENT' ||
    rhT === 'ROBINHOOD_TRANSFER' ||
    rhT === 'PAYMENT' ||
    rawLower.trim() === 'payment' ||
    matchesSelfTransfer ||
    /\b(credit card payment|autopay|payment thank you|from personal savings|to personal checking|ach transfer|transfer to|transfer from|cardmember serv pymt|monthly maintenance fee)\b/i.test(rawLower) ||
    /^(to|from) (chase|jpmorgan|u\.s\. bank|robinhood|capital one|citi|amex|wealthfront|apple|discover|cardmember)\b/i.test(rawLower) ||
    (accountGroup === 'cash' && /^(chase|u\.s\. bank|robinhood|apple|capital one|citibank|discover)$/i.test(rawLower.trim()))
  ) {
    txType = 'transfer';
  } else if (
    origCat === 'interest' ||
    origCat.startsWith('income_') ||
    rhT === 'INTEREST' ||
    (accountGroup === 'cash' && origCat === 'income') ||
    /\b(payroll|direct deposit|interest earned|paid_interest|interest payment|expensepay)\b/i.test(rawLower)
  ) {
    txType = 'income';
  } else if (amount < 0 && accountGroup === 'cash' && !/\brefund\b/i.test(rawLower)) {
    txType = 'income';
  }

  // Apply user & built-in multi-condition rules (first match wins by priority)
  for (const r of rules) {
    if (ruleMatchesTransaction(r, { rawMerchant, merchant, notes, amount, accountId })) {
      if (r.rename_to) merchant = r.rename_to;
      if (r.category_id) categoryId = r.category_id;
      if (r.tx_type) {
        if (!(r.tx_type === 'regular' && accountGroup === 'cash' && amount < 0)) {
          txType = r.tx_type;
        }
      }
      if (r.mark_recurring && amount > 0 && txType === 'regular') isRecurring = 1;
      const rTags = Array.isArray(r.add_tags) ? r.add_tags : safeParseJson(r.add_tags, []);
      if (rTags.length > 0) addedTags = rTags;
      break;
    }
  }

  if (rhT === 'REFUND') {
    txType = 'regular';
  }

  // Heuristic fallback for common uncategorized merchants, taxes, and CC refunds/credits
  if (txType === 'regular' && categoryId === 'other') {
    const extraKw = pConfig.extra_keywords && typeof pConfig.extra_keywords === 'object' ? pConfig.extra_keywords : null;
    if (extraKw) {
      for (const [catKey, words] of Object.entries(extraKw)) {
        if (Array.isArray(words) && words.some(w => w && rawLower.includes(String(w).toLowerCase()))) {
          categoryId = catKey;
          break;
        }
      }
    }
  }
  if (txType === 'regular' && categoryId === 'other') {
    if (/\b(internal\s+revenue\s+service|irs\s+usataxpymt|franchise\s+tax\s+bo)/i.test(rawLower)) {
      categoryId = 'taxes';
    } else if (/\b(southwes|united\s+016|booking\.com|travel\s+credit|travel\s+center\s+credit|annual\s+travel\/dining\s+credit|the\s+edit|select\s+hotels\s+credit|global\s+entry|real-time\s+rewards)\b/i.test(rawLower) || /\bsouthwes/i.test(rawLower) || /\bunited\s+016/i.test(rawLower)) {
      categoryId = 'travel';
    } else if (/\bdining\s+credit\b/i.test(rawLower)) {
      categoryId = 'dining';
    } else if (/\b(gymnastics|school|academy|tuition|daycare|preschool|montessori)\b/i.test(rawLower)) {
      categoryId = 'kids_education';
    } else if (/\b(whoop|pharmacy|clinic|dental|hospital|pediatrics|health|cvs|walgreens)\b/i.test(rawLower)) {
      categoryId = 'health_wellness';
    } else if (/\b(ikon\s+pass|ice\s+rink|skating|museum|zoo|aquarium|cinema|amc|ticketmaster)\b/i.test(rawLower)) {
      categoryId = 'entertainment';
    } else if (/\b(geico)\b/i.test(rawLower)) {
      categoryId = 'bills_utilities';
    } else if (/\b(ikea|wayfair|lego|walmart|rei|crate & barrel|nordstrom|uniqlo|costco\.com)\b/i.test(rawLower)) {
      categoryId = 'shopping';
    } else if (/\b(coffee|cafe|starbucks|boba|bakery|sushi|ramen|grill|kitchen|taco|pizza|restaurant|doordash|ubereats|chipotle|sweetgreen|chick-fil-a)\b/i.test(rawLower)) {
      categoryId = 'dining';
    } else if (/\b(uber|lyft|shell|chevron|exxon|bp|parking|toll|ezpass|fastrak)\b/i.test(rawLower)) {
      categoryId = 'transportation';
    } else if (/\b(zelle)\b/i.test(rawLower)) {
      categoryId = 'gifts_donations';
    }
  }

  return { merchant, categoryId, txType, isRecurring, addedTags };
}

function loadValidCategoryIds(db) {
  return new Set(db.prepare('SELECT id FROM categories').all().map(r => r.id));
}

function resolveValidCategory(validCategories, categoryId) {
  return validCategories.has(categoryId) ? categoryId : 'other';
}

function refundMerchantNorm(s) {
  const stripped = String(s || '').replace(/^(?:offer\s*:\s*|refund\s*[-:]?\s*|credit\s*[-:]?\s*)/i, '');
  return normText(cleanMerchantDisplay(stripped));
}

function refundPrefixMatches(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  const sa = a.replace(/\s+/g, '');
  const sb = b.replace(/\s+/g, '');
  if (sa.length >= 6 && sb.length >= 6 && sa.slice(0, 6) === sb.slice(0, 6)) return true;
  const wa = a.split(' ')[0];
  const wb = b.split(' ')[0];
  if (wa && wb && wa === wb) {
    if (wa.length >= 6) return true;
    if (wa.length >= 4 && (a === wa || b === wb)) return true;
  }
  return merchantsSimilar(a, b);
}

/**
 * For credit-card refunds/credits (amount < 0) still landing in 'other', inherit category_id
 * from a same-account positive charge with a matching merchant prefix within 60 days.
 */
function inheritRefundCategoryFromDb(db, { accountId, accountMask, date, rawMerchant, merchant, validCategories }) {
  if (!accountId && !accountMask) return null;
  const rows = accountId
    ? db.prepare(`
        SELECT category_id, raw_merchant, merchant, date
        FROM transactions
        WHERE excluded = 0
          AND tx_type = 'regular'
          AND amount > 0
          AND account_id = ?
          AND category_id IS NOT NULL
          AND category_id != ''
          AND category_id != 'other'
          AND date >= date(?, '-60 days')
          AND date <= date(?, '+60 days')
        ORDER BY ABS(julianday(date) - julianday(?)) ASC
        LIMIT 250
      `).all(accountId, date, date, date)
    : db.prepare(`
        SELECT category_id, raw_merchant, merchant, date
        FROM transactions
        WHERE excluded = 0
          AND tx_type = 'regular'
          AND amount > 0
          AND account_mask = ?
          AND category_id IS NOT NULL
          AND category_id != ''
          AND category_id != 'other'
          AND date >= date(?, '-60 days')
          AND date <= date(?, '+60 days')
        ORDER BY ABS(julianday(date) - julianday(?)) ASC
        LIMIT 250
      `).all(accountMask, date, date, date);

  const inRaw = refundMerchantNorm(rawMerchant);
  const inMerch = refundMerchantNorm(merchant);
  for (const r of rows) {
    if (validCategories && !validCategories.has(r.category_id)) continue;
    const cRaw = refundMerchantNorm(r.raw_merchant);
    const cMerch = refundMerchantNorm(r.merchant);
    if (
      refundPrefixMatches(inRaw, cRaw) ||
      refundPrefixMatches(inMerch, cMerch) ||
      refundPrefixMatches(inRaw, cMerch) ||
      refundPrefixMatches(inMerch, cRaw)
    ) {
      return r.category_id;
    }
  }
  return null;
}

function daysBetween(d1, d2) {
  const t1 = Date.parse(`${d1}T00:00:00Z`);
  const t2 = Date.parse(`${d2}T00:00:00Z`);
  if (Number.isNaN(t1) || Number.isNaN(t2)) return 999;
  return Math.abs((t1 - t2) / 86400000);
}

function merchantTokens(s) {
  const stop = new Set(['inc', 'llc', 'com', 'store', 'and', 'the', 'of', 'to', 'from', 'payment', 'payments', 'web', 'withdrawal', 'deposit', 'link', 'paypal', 'sq', 'tst', 'outside']);
  return normText(s).split(' ').filter(w => w.length >= 2 && !stop.has(w));
}

function merchantsSimilar(a, b) {
  const na = normText(a);
  const nb = normText(b);
  if (!na || !nb) return false;
  if (na === nb || na.includes(nb) || nb.includes(na)) return true;

  // Spaceless >=6-char substring matching (catches concatenated descriptors like ACMECOFFEEROASTERS vs Acme Coffee Roasters)
  const sa = na.replace(/\s+/g, '');
  const sb = nb.replace(/\s+/g, '');
  if (sa.length >= 6 && sb.length >= 6 && (sa.includes(sb) || sb.includes(sa))) return true;

  const tokA = merchantTokens(a);
  const tokB = merchantTokens(b);
  const ja = tokA.join('');
  const jb = tokB.join('');
  if (ja.length >= 6 && sb.includes(ja)) return true;
  if (jb.length >= 6 && sa.includes(jb)) return true;

  const ta = new Set(tokA);
  const tb = new Set(tokB);
  if (ta.size === 0 || tb.size === 0) return false;
  let overlap = 0;
  for (const t of ta) {
    for (const u of tb) {
      if (t === u || (t.length >= 4 && u.startsWith(t)) || (u.length >= 4 && t.startsWith(u))) {
        overlap++;
        break;
      }
    }
  }
  return overlap >= 1 && overlap / Math.min(ta.size, tb.size) >= 0.5;
}

function findAccount(db, { institution, name, mask }) {
  const m = String(mask || '').replace(/[^0-9]/g, '').slice(-4);
  if (m) {
    const rows = db.prepare('SELECT * FROM accounts WHERE mask = ? OR alt_mask = ?').all(m, m);
    if (rows.length === 0) return null;
    if (institution) {
      const instNorm = normText(institution);
      const instMatches = rows.filter(r => {
        const rInst = normText(r.institution);
        return rInst && instNorm && (rInst.includes(instNorm) || instNorm.includes(rInst));
      });
      if (instMatches.length === 0) return null;
      if (instMatches.length === 1) return instMatches[0];
      if (name) {
        const nm = normText(name);
        const nameHit = instMatches.find(r => normText(r.name) === nm);
        if (nameHit) return nameHit;
      }
      return instMatches[0];
    }
    if (rows.length === 1) return rows[0];
    if (name) {
      const nm = normText(name);
      const nameHit = rows.find(r => normText(r.name) === nm || normText(r.name).includes(nm) || nm.includes(normText(r.name)));
      if (nameHit) return nameHit;
    }
    return rows[0];
  }
  if (name) {
    const nm = normText(name);
    const all = db.prepare("SELECT * FROM accounts WHERE mask = '' OR mask IS NULL").all();
    const hit = all.find(r => normText(r.name) === nm && (!institution || normText(r.institution) === normText(institution)));
    if (hit) return hit;
  }
  return null;
}

function masksCompatible({ mask, cMask, accountName = '', cAccountName = '', crossSourceOnly = false }) {
  const m1 = String(mask || '').replace(/[^0-9]/g, '').slice(-4);
  const m2 = String(cMask || '').replace(/[^0-9]/g, '').slice(-4);
  if (m1 && m2) return m1 === m2;
  if (!m1 && !m2) return true;
  if (!crossSourceOnly) return true;
  const n1 = normText(accountName);
  const n2 = normText(cAccountName);
  return Boolean(n1 && n2 && (n1 === n2 || n1.includes(n2) || n2.includes(n1)));
}

function findFuzzyDuplicate(db, {
  date,
  amount,
  accountMask,
  accountName = '',
  rawMerchant,
  merchant,
  externalId,
  crossSourceOnly = false,
  currentSource = '',
  excludeIds = null,
  insertedIds = null,
  incomingPending = null,
}) {
  if (externalId) {
    const exact = db.prepare('SELECT * FROM transactions WHERE external_id = ?').get(externalId);
    if (exact) return exact;
  }
  const cents = Math.round(Number(amount) * 100);
  const mask = String(accountMask || '').replace(/[^0-9]/g, '').slice(-4);
  const dayWindow = crossSourceOnly ? 5 : 0;
  const candidates = db.prepare(`
    SELECT * FROM transactions
    WHERE ABS(ROUND(amount * 100) - ?) <= 1
      AND date >= date(?, '-' || ? || ' days')
      AND date <= date(?, '+' || ? || ' days')
  `).all(cents, date, dayWindow, date, dayWindow);

  const matches = [];
  for (const c of candidates) {
    if (excludeIds && excludeIds.has(c.id)) continue;
    const isPendingSettlement = incomingPending !== null && Number(c.pending) !== Number(incomingPending);
    if (insertedIds && insertedIds.has(c.id) && !isPendingSettlement) continue;

    const dDiff = daysBetween(date, c.date);
    const isSameRhSource = currentSource === 'robinhood' && (c.source === 'robinhood' || c.source === 'merged');
    const isSameSource = Boolean(currentSource) && (isSameRhSource || c.source === currentSource);

    if (crossSourceOnly && isSameSource) {
      // Allow same-source Robinhood/merged matching for:
      // 1) pending <-> settled transitions within +/-5 days (even if external_id changed auth_id -> post_id)
      // 2) missing external_id same-day re-sync dedup
      const allowPendingSettle = isPendingSettlement && dDiff <= 5;
      const allowNoExtIdResync = !externalId && !c.external_id && dDiff === 0;
      if (!allowPendingSettle && !allowNoExtIdResync) continue;
    } else {
      // Cross-source: keep standard +/-2 day window unless settling pending<->posted (+/-5 days)
      const maxCrossDays = isPendingSettlement ? 5 : 2;
      if (crossSourceOnly && dDiff > maxCrossDays) continue;
    }

    if (externalId && c.external_id && c.external_id !== externalId && !isPendingSettlement) continue;

    const sameMask = masksCompatible({
      mask,
      cMask: c.account_mask,
      accountName,
      cAccountName: c.account_name,
      crossSourceOnly: crossSourceOnly && !isSameSource,
    });
    if (!sameMask) continue;
    if (merchantsSimilar(rawMerchant, c.raw_merchant) || merchantsSimilar(merchant, c.merchant)) {
      matches.push({ c, dDiff, isPendingSettlement, isSameSource });
    }
  }

  if (matches.length === 0) return null;
  matches.sort((a, b) => {
    // Prefer pending settlement match first, then exact date, then same source
    if (a.isPendingSettlement !== b.isPendingSettlement) return a.isPendingSettlement ? -1 : 1;
    if (a.dDiff !== b.dDiff) return a.dDiff - b.dDiff;
    if (a.isSameSource !== b.isSameSource) return a.isSameSource ? -1 : 1;
    return 0;
  });
  return matches[0].c;
}

function makeFingerprint(date, mask, amount, rawMerchant) {
  const key = `${date}|${mask || ''}|${Math.round(Number(amount) * 100)}|${normText(rawMerchant).slice(0, 40)}`;
  return crypto.createHash('sha1').update(key).digest('hex').slice(0, 16);
}

export function recordAccountHistorySnapshot(db, accountId, date, balance, source = 'sync') {
  if (!accountId || !date) return;
  db.prepare(`
    INSERT INTO account_balance_history (account_id, date, balance, source)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(account_id, date) DO UPDATE SET
      balance = excluded.balance,
      source = excluded.source
  `).run(accountId, String(date).slice(0, 10), round2(balance), source);
}

/**
 * Ingest ChatGPT Finances JSON snapshot (also shared by CSV importer with txSource='csv')
 */
export function ingestChatGPTJson(db, payload, { txSource = 'chatgpt', syncSource = 'chatgpt-app' } = {}) {
  return withTransaction(db, () => {
    const now = new Date().toISOString();
    const asOf = String(payload.as_of || getTodayIso()).slice(0, 10);
    const accounts = Array.isArray(payload.accounts) ? payload.accounts : [];
    const txs = Array.isArray(payload.transactions) ? payload.transactions : [];
    const rules = loadRules(db);
    const validCategories = loadValidCategoryIds(db);

    let checksumOk = 1;
    let checksumNote = '';
    if (payload.summary) {
      const calcSum = round2(txs.reduce((s, t) => s + Number(t.amount || 0), 0));
      const expectedSum = round2(Number(payload.summary.total_amount ?? calcSum));
      const expectedCount = Number(payload.summary.transaction_count ?? txs.length);
      if (Math.abs(calcSum - expectedSum) > 0.05 || expectedCount !== txs.length) {
        checksumOk = 0;
        checksumNote = `Checksum mismatch: got ${txs.length} txs / $${calcSum}, expected ${expectedCount} / $${expectedSum}`;
      } else {
        checksumNote = `Verified ${accounts.length} accounts & ${txs.length} txs (sum $${calcSum})`;
      }
    }

    let accountsUpserted = 0;
    const upsertAcct = db.prepare(`
      INSERT INTO accounts (id, name, institution, account_group, type, subtype, mask, balance, credit_limit, currency, source, last_synced_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        institution = excluded.institution,
        account_group = excluded.account_group,
        type = excluded.type,
        subtype = excluded.subtype,
        balance = CASE
          WHEN accounts.source IN ('robinhood', 'merged') AND excluded.last_synced_at <= COALESCE(accounts.last_synced_at, '') THEN accounts.balance
          WHEN excluded.last_synced_at < COALESCE(accounts.last_synced_at, '') THEN accounts.balance
          ELSE excluded.balance
        END,
        credit_limit = COALESCE(excluded.credit_limit, accounts.credit_limit),
        last_synced_at = CASE
          WHEN excluded.last_synced_at >= COALESCE(accounts.last_synced_at, '') THEN excluded.last_synced_at
          ELSE accounts.last_synced_at
        END,
        updated_at = excluded.updated_at
    `);

    for (const a of accounts) {
      const mask = String(a.mask || '').replace(/[^0-9]/g, '').slice(-4);
      const group = accountGroupFromType(a.type, a.subtype);
      const existing = findAccount(db, { institution: a.institution, name: a.name, mask });
      const id = existing ? existing.id : canonicalAccountId(a.institution, a.name, mask, a.type);
      // Preserve real signed balances (overdrafts on checking, statement credit overpayments on credit cards)
      const bal = round2(Number(a.balance || 0));
      const lim = a.credit_limit != null ? round2(Number(a.credit_limit)) : null;
      upsertAcct.run(id, a.name || 'Account', a.institution || 'Unknown', group, a.type || '', a.subtype || '', mask, bal, lim, a.currency || 'USD', txSource, asOf, now);
      recordAccountHistorySnapshot(db, id, asOf, bal, txSource);
      accountsUpserted++;
    }

    // Optional Plaid/ChatGPT/Muse itemized holdings (non-Robinhood brokerages)
    let holdingsUpserted = 0;
    let holdingsPruned = 0;
    if (Array.isArray(payload.holdings) && payload.holdings.length > 0) {
      const BOND_ETFS = new Set(['VCIT', 'SCHP', 'LQD', 'BND', 'SGOV', 'AGG', 'TLT', 'TIP', 'VBTLX', 'BSV', 'BIV', 'MUB', 'SHY', 'IEF', 'BIL']);
      const INTL_SYMS = new Set(['IEMG', 'SCHF', 'VEA', 'VWO', 'VXUS', 'EFA', 'TSM', 'BABA', 'ASML', 'IXUS', 'IEFA', 'EEM']);
      const seenHoldingIdsByAcct = new Map();
      const upsertPlaidHolding = db.prepare(`
        INSERT INTO holdings (
          id, account_id, account_mask, brokerage, region, symbol, name, asset_class, quantity, avg_cost, last_price, prev_close,
          market_value, cost_basis, unrealized_pnl, unrealized_pnl_pct, day_change, day_change_pct, is_manual, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
        ON CONFLICT(id) DO UPDATE SET
          account_id = COALESCE(excluded.account_id, holdings.account_id),
          account_mask = excluded.account_mask,
          brokerage = excluded.brokerage,
          region = excluded.region,
          asset_class = excluded.asset_class,
          name = excluded.name,
          quantity = excluded.quantity,
          avg_cost = excluded.avg_cost,
          last_price = excluded.last_price,
          prev_close = excluded.prev_close,
          market_value = excluded.market_value,
          cost_basis = excluded.cost_basis,
          unrealized_pnl = excluded.unrealized_pnl,
          unrealized_pnl_pct = excluded.unrealized_pnl_pct,
          day_change = excluded.day_change,
          day_change_pct = excluded.day_change_pct,
          updated_at = excluded.updated_at
      `);
      for (const h of payload.holdings) {
        const inst = String(h.institution || 'Brokerage').trim();
        // Skip Robinhood holdings here so live Robinhood MCP quotes/lots remain authoritative
        if (inst.toLowerCase().includes('robinhood') && !h.force_include) continue;
        const rawSym = String(h.symbol || '').trim().toUpperCase();
        if (!rawSym || rawSym === 'NULL' || rawSym === 'N/A') continue;
        const qty = Number(h.quantity || 0);
        if (!Number.isFinite(qty) || qty <= 0) continue;
        const mask = String(h.mask || h.account_mask || '').replace(/[^0-9]/g, '').slice(-4);
        const acct = findAccount(db, { institution: inst, name: h.account_name, mask });
        if (acct?.is_hidden) continue;

        const isCash = rawSym === 'CUR:USD' || rawSym === 'QACDS' || rawSym === 'CASH' || String(h.asset_class || '').toLowerCase() === 'cash';
        const sym = isCash ? 'CASH' : rawSym;
        const mv = round2(Number(h.market_value ?? (qty * Number(h.last_price || 0))));
        if (isCash && mv < 1) continue;
        const px = Number(h.last_price || (qty > 0 ? mv / qty : 0));
        const prev = Number(h.prev_close ?? px);
        const hasBasis = !isCash && h.cost_basis != null && Number(h.cost_basis) > 0;
        const basis = isCash ? mv : (hasBasis ? round2(Number(h.cost_basis)) : 0);
        const avg = isCash ? 1 : (hasBasis ? round2(Number(h.avg_cost ?? (basis / qty))) : 0);
        const pnl = hasBasis ? round2(mv - basis) : 0;
        const pnlPct = hasBasis && basis > 0 ? round2((pnl / basis) * 100) : 0;
        const dayChg = isCash ? 0 : round2((px - prev) * qty);
        const dayPct = !isCash && prev > 0 ? round2(((px - prev) / prev) * 100) : 0;
        const rawCls = String(h.asset_class || 'equity').toLowerCase();
        const assetCls = isCash ? 'cash' : (BOND_ETFS.has(sym) ? 'bond' : (rawCls === 'etf' ? 'etf' : (rawCls === 'bond' ? 'bond' : 'equity')));
        const region = isCash ? 'us' : (INTL_SYMS.has(sym) ? 'international' : 'us');
        const instSlug = normText(inst).replace(/\s+/g, '_');
        const hid = `${instSlug}_${mask || 'acct'}::${sym}`;

        upsertPlaidHolding.run(
          hid, acct?.id || null, mask, inst, region, sym,
          isCash ? 'Brokerage Cash' : String(h.name || sym).trim(),
          assetCls, qty, avg, px, prev, mv, basis, pnl, pnlPct, dayChg, dayPct, now
        );
        if (acct?.id) {
          if (!seenHoldingIdsByAcct.has(acct.id)) seenHoldingIdsByAcct.set(acct.id, new Set());
          seenHoldingIdsByAcct.get(acct.id).add(hid);
        }
        holdingsUpserted++;
      }

      // Prune closed/sold non-manual positions on every brokerage account covered by this fresh snapshot
      if (!payload.partial_holdings) {
        const listAcctHoldings = db.prepare('SELECT id FROM holdings WHERE account_id = ? AND is_manual = 0');
        const delHolding = db.prepare('DELETE FROM holdings WHERE id = ?');
        for (const [acctId, seenIds] of seenHoldingIdsByAcct.entries()) {
          for (const row of listAcctHoldings.all(acctId)) {
            if (!seenIds.has(row.id)) {
              delHolding.run(row.id);
              holdingsPruned++;
            }
          }
        }
      }
    }

    let inserted = 0;
    let updated = 0;
    let deduped = 0;

    const insertTx = db.prepare(`
      INSERT INTO transactions (
        id, external_id, fingerprint, date, datetime, raw_merchant, merchant, amount, currency,
        account_id, account_name, account_mask, tx_type, category_id, original_category,
        pending, reviewed, is_recurring, tags, source, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const updateTx = db.prepare(`
      UPDATE transactions
      SET pending = CASE WHEN pending = 0 THEN 0 ELSE ? END,
          original_category = COALESCE(NULLIF(original_category, ''), ?),
          account_id = COALESCE(account_id, ?),
          updated_at = ?
      WHERE id = ?
    `);

    const settlePendingTx = db.prepare(`
      UPDATE transactions
      SET date = ?,
          datetime = ?,
          pending = 0,
          original_category = COALESCE(NULLIF(original_category, ''), ?),
          account_id = COALESCE(account_id, ?),
          updated_at = ?
      WHERE id = ?
    `);

    const seenInBatch = new Map();
    const matchedExistingIds = new Set();
    const insertedIds = new Set();
    const unresolvedCreditRefunds = [];
    const personalConfig = loadPersonalConfig(db);

    for (const t of txs) {
      const date = String(t.date || asOf).slice(0, 10);
      const amount = round2(Number(t.amount || 0));
      const mask = String(t.mask || '').replace(/[^0-9]/g, '').slice(-4);
      const rawMerchant = String(t.merchant || 'Unknown').trim();
      const acct = findAccount(db, { name: t.account, mask });
      const accountGroup = acct?.account_group || 'credit';

      const classified = classifyTransaction(rules, {
        rawMerchant,
        amount,
        originalCategory: t.category,
        accountGroup,
        accountId: acct?.id || null,
        personalConfig,
      });
      const { merchant, txType, isRecurring, addedTags } = classified;
      let categoryId = resolveValidCategory(validCategories, classified.categoryId);

      // For remaining credit-card refunds/credits landing in 'other', inherit from a matching positive charge within 60 days
      if (txType === 'regular' && categoryId === 'other' && amount < 0 && accountGroup === 'credit') {
        const inherited = inheritRefundCategoryFromDb(db, {
          accountId: acct?.id || null,
          accountMask: mask,
          date,
          rawMerchant,
          merchant,
          validCategories,
        });
        if (inherited) categoryId = inherited;
      }

      const batchKey = `${date}|${mask}|${Math.round(amount * 100)}|${normText(rawMerchant)}`;
      const occurrence = (seenInBatch.get(batchKey) || 0) + 1;
      seenInBatch.set(batchKey, occurrence);

      const incomingPending = t.pending ? 1 : 0;
      const isSettledIncoming = incomingPending === 0 ? 1 : 0;
      const acctName = acct?.name || t.account || '';

      const rawCandidates = db.prepare(`
        SELECT * FROM transactions
        WHERE ABS(ROUND(amount * 100) - ?) <= 1
          AND (
            (source = ? AND date = ?)
            OR (source = ? AND ((pending = 1 AND ? = 1) OR (pending = 0 AND ? = 0)) AND date >= date(?, '-5 days') AND date <= date(?, '+5 days'))
            OR (source != ? AND (
              (date >= date(?, '-2 days') AND date <= date(?, '+2 days'))
              OR (((pending = 1 AND ? = 1) OR (pending = 0 AND ? = 0)) AND date >= date(?, '-5 days') AND date <= date(?, '+5 days'))
            ))
          )
      `).all(
        Math.round(amount * 100),
        txSource, date,
        txSource, isSettledIncoming, isSettledIncoming, date, date,
        txSource, date, date, isSettledIncoming, isSettledIncoming, date, date
      );

      const existingMatches = rawCandidates
        .filter(c => {
          if (matchedExistingIds.has(c.id)) return false;
          // Allow intra-batch pending <-> settled merging when pending status differs,
          // while still preserving distinct same-day same-status charges (e.g. 2 Amazon orders).
          if (insertedIds.has(c.id) && Number(c.pending) === incomingPending) return false;
          const isCrossSource = c.source !== txSource;
          const sameMask = masksCompatible({
            mask,
            cMask: c.account_mask,
            accountName: acctName,
            cAccountName: c.account_name,
            crossSourceOnly: isCrossSource,
          });
          if (!sameMask) return false;
          return merchantsSimilar(rawMerchant, c.raw_merchant) || merchantsSimilar(merchant, c.merchant);
        })
        .sort((a, b) => {
          // Prefer exact raw_merchant match, then exact date match, then same-source
          const rawA = normText(a.raw_merchant) === normText(rawMerchant) ? 0 : 1;
          const rawB = normText(b.raw_merchant) === normText(rawMerchant) ? 0 : 1;
          if (rawA !== rawB) return rawA - rawB;
          const dateA = a.date === date ? 0 : 1;
          const dateB = b.date === date ? 0 : 1;
          if (dateA !== dateB) return dateA - dateB;
          const srcA = a.source === txSource ? 0 : 1;
          const srcB = b.source === txSource ? 0 : 1;
          return srcA - srcB;
        });

      if (existingMatches.length > 0) {
        const match = existingMatches[0];
        matchedExistingIds.add(match.id);
        if (match.source === txSource && Number(match.pending) === 1 && incomingPending === 0) {
          settlePendingTx.run(date, `${date}T12:00:00Z`, t.category || '', acct?.id || null, now, match.id);
          updated++;
        } else {
          updateTx.run(incomingPending, t.category || '', acct?.id || null, now, match.id);
          deduped++;
        }
        continue;
      }

      const txId = uid('tx');
      const fp = makeFingerprint(date, mask, amount, `${rawMerchant}#${occurrence}`);
      const reviewed = txType === 'transfer' || txType === 'investment' ? 1 : 0;
      insertTx.run(
        txId,
        null,
        fp,
        date,
        `${date}T12:00:00Z`,
        rawMerchant,
        merchant,
        amount,
        t.currency || 'USD',
        acct?.id || null,
        acct?.name || t.account || 'Unknown Account',
        mask,
        txType,
        categoryId,
        t.category || '',
        incomingPending,
        reviewed,
        isRecurring,
        JSON.stringify(addedTags || []),
        txSource,
        now,
        now
      );
      insertedIds.add(txId);
      if (txType === 'regular' && categoryId === 'other' && amount < 0 && accountGroup === 'credit') {
        unresolvedCreditRefunds.push({ txId, accountId: acct?.id || null, accountMask: mask, date, rawMerchant, merchant });
      }
      inserted++;
    }

    // Second pass for descending-order batches where the original positive charge appeared after its refund
    if (unresolvedCreditRefunds.length > 0) {
      const updRefundCat = db.prepare('UPDATE transactions SET category_id = ?, updated_at = ? WHERE id = ?');
      for (const ref of unresolvedCreditRefunds) {
        const inherited = inheritRefundCategoryFromDb(db, { ...ref, validCategories });
        if (inherited) {
          updRefundCat.run(inherited, now, ref.txId);
        }
      }
    }

    if (accountsUpserted > 0) {
      recordNetWorthSnapshot(db, asOf, txSource);
    }
    detectAndUpsertRecurrings(db);

    db.prepare(`
      INSERT INTO sync_runs (id, source, status, accounts_upserted, txs_inserted, txs_updated, txs_deduped, checksum_ok, notes, ran_at)
      VALUES (?, ?, 'ok', ?, ?, ?, ?, ?, ?, ?)
    `).run(uid('sync'), syncSource, accountsUpserted, inserted, updated, deduped, checksumOk, checksumNote, now);

    return { source: syncSource, accounts_upserted: accountsUpserted, holdings_upserted: holdingsUpserted, inserted, updated, deduped, checksum_ok: Boolean(checksumOk), notes: checksumNote };
  });
}

/**
 * Ingest live Robinhood Trading MCP snapshot
 */
export function ingestRobinhoodSnapshot(db, payload) {
  return withTransaction(db, () => {
    const now = new Date().toISOString();
    const asOf = String(payload.as_of || getTodayIso()).slice(0, 10);
    const rules = loadRules(db);
    const validCategories = loadValidCategoryIds(db);

    let accountsUpserted = 0;
    const freshEquityMasks = new Set();
    const freshCryptoMasks = new Set();
    const staleBrokerageMasks = new Set();
    const brokerageCashEntries = [];
    let totalPortfolioEquityVal = 0;
    let totalPortfolioCryptoVal = 0;

    for (const b of payload.brokerage_accounts || []) {
      const rhsMask = String(b.rhs_account_number || '').replace(/[^0-9]/g, '').slice(-4);
      const acctMask = String(b.account_number || '').replace(/[^0-9]/g, '').slice(-4);
      const existing = findAccount(db, { institution: 'Robinhood', mask: rhsMask }) || findAccount(db, { institution: 'Robinhood', mask: acctMask });
      const isIra = String(b.brokerage_account_type || '').includes('ira');
      const displayName = b.nickname ? `Robinhood ${b.nickname}` : isIra ? 'Robinhood Traditional IRA' : 'Robinhood Individual';
      const id = existing ? existing.id : canonicalAccountId('Robinhood', displayName, rhsMask || acctMask, 'investment');
      const totalVal = round2(Number(b.portfolio?.total_value || 0));
      const cryptoVal = round2(Number(b.portfolio?.crypto_value || 0));
      const equityVal = round2(Number(b.portfolio?.equity_value || 0));
      const rhcMask = String(b.rhc_account_number || '').replace(/[^0-9]/g, '').slice(-4);
      const hasSeparateCrypto = rhcMask ? findAccount(db, { institution: 'Robinhood', mask: rhcMask }) : null;
      const separateCryptoAcct = hasSeparateCrypto && hasSeparateCrypto.id !== id ? hasSeparateCrypto : null;
      const brokerageBal = separateCryptoAcct ? round2(totalVal - cryptoVal) : totalVal;
      const existingSync = String(existing?.last_synced_at || '').slice(0, 10);
      const isStale = Boolean(existingSync && asOf < existingSync);

      db.prepare(`
        INSERT INTO accounts (id, name, institution, account_group, type, subtype, mask, alt_mask, balance, currency, source, last_synced_at, updated_at)
        VALUES (?, ?, 'Robinhood', 'investments', 'investment', ?, ?, ?, ?, 'USD', 'robinhood', ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          alt_mask = excluded.alt_mask,
          balance = CASE
            WHEN excluded.last_synced_at < COALESCE(accounts.last_synced_at, '') THEN accounts.balance
            ELSE excluded.balance
          END,
          source = 'merged',
          last_synced_at = CASE
            WHEN excluded.last_synced_at >= COALESCE(accounts.last_synced_at, '') THEN excluded.last_synced_at
            ELSE accounts.last_synced_at
          END,
          updated_at = excluded.updated_at
      `).run(id, displayName, isIra ? 'ira' : 'brokerage', rhsMask || acctMask, acctMask, brokerageBal, asOf, now);
      recordAccountHistorySnapshot(db, id, asOf, brokerageBal, 'robinhood');
      accountsUpserted++;

      const primaryMask = rhsMask || acctMask;
      if (isStale) {
        for (const m of [rhsMask, acctMask, rhcMask]) {
          if (m) staleBrokerageMasks.add(m);
        }
      } else {
        totalPortfolioEquityVal += equityVal;
        totalPortfolioCryptoVal += cryptoVal;
        if (rhsMask) freshEquityMasks.add(rhsMask);
        if (acctMask) freshEquityMasks.add(acctMask);
        if (rhcMask) freshCryptoMasks.add(rhcMask);
        if (primaryMask) freshCryptoMasks.add(primaryMask);
        if (b.portfolio && b.portfolio.cash !== undefined && b.portfolio.cash !== null) {
          brokerageCashEntries.push({
            accountId: id,
            mask: primaryMask,
            cashVal: round2(Number(b.portfolio.cash || 0)),
          });
        }
      }

      if (separateCryptoAcct) {
        // Update separate crypto account even when cryptoVal === 0 so sold crypto is not double-counted (respecting freshness)
        db.prepare(`
          UPDATE accounts
          SET balance = CASE
                WHEN ? < COALESCE(last_synced_at, '') THEN balance
                ELSE ?
              END,
              source = 'merged',
              last_synced_at = CASE
                WHEN ? >= COALESCE(last_synced_at, '') THEN ?
                ELSE last_synced_at
              END,
              updated_at = ?
          WHERE id = ?
        `).run(asOf, cryptoVal, asOf, asOf, now, separateCryptoAcct.id);
        recordAccountHistorySnapshot(db, separateCryptoAcct.id, asOf, cryptoVal, 'robinhood');
      }
    }

    for (const bk of payload.bank_accounts || []) {
      const mask = String(bk.account_last4 || '').replace(/[^0-9]/g, '').slice(-4);
      const existing = findAccount(db, { institution: 'Robinhood', mask });
      const id = existing ? existing.id : canonicalAccountId('Robinhood', bk.name, mask, 'depository');
      const bal = round2(Number(bk.current_balance || 0));
      db.prepare(`
        INSERT INTO accounts (id, name, institution, account_group, type, subtype, mask, balance, currency, source, last_synced_at, updated_at)
        VALUES (?, ?, 'Robinhood', 'cash', 'depository', ?, ?, ?, 'USD', 'robinhood', ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          balance = CASE
            WHEN excluded.last_synced_at < COALESCE(accounts.last_synced_at, '') THEN accounts.balance
            ELSE excluded.balance
          END,
          source = 'merged',
          last_synced_at = CASE
            WHEN excluded.last_synced_at >= COALESCE(accounts.last_synced_at, '') THEN excluded.last_synced_at
            ELSE accounts.last_synced_at
          END,
          updated_at = excluded.updated_at
      `).run(id, bk.name, String(bk.account_type || 'checking').toLowerCase(), mask, bal, asOf, now);
      recordAccountHistorySnapshot(db, id, asOf, bal, 'robinhood');
      accountsUpserted++;
    }

    const defaultCcMask = String(payload.credit_account?.account_last4 || '').replace(/[^0-9]/g, '').slice(-4);
    const defaultCcName = payload.credit_account?.name || (defaultCcMask ? `Robinhood Credit Card **${defaultCcMask}` : 'Robinhood Credit Card');

    if (payload.credit_account) {
      const cc = payload.credit_account;
      const mask = defaultCcMask;
      const existing = findAccount(db, { institution: 'Robinhood', name: defaultCcName, mask });
      const id = existing ? existing.id : canonicalAccountId('Robinhood', defaultCcName, mask, 'credit');
      const bal = round2(Number(cc.current_balance || 0));
      db.prepare(`
        INSERT INTO accounts (id, name, institution, account_group, type, subtype, mask, balance, credit_limit, currency, source, last_synced_at, updated_at)
        VALUES (?, ?, 'Robinhood', 'credit', 'credit', 'credit card', ?, ?, ?, 'USD', 'robinhood', ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          balance = CASE
            WHEN excluded.last_synced_at < COALESCE(accounts.last_synced_at, '') THEN accounts.balance
            ELSE excluded.balance
          END,
          credit_limit = COALESCE(excluded.credit_limit, accounts.credit_limit),
          source = 'merged',
          last_synced_at = CASE
            WHEN excluded.last_synced_at >= COALESCE(accounts.last_synced_at, '') THEN excluded.last_synced_at
            ELSE accounts.last_synced_at
          END,
          updated_at = excluded.updated_at
      `).run(id, defaultCcName, mask, bal, cc.credit_limit ?? null, asOf, now);
      recordAccountHistorySnapshot(db, id, asOf, bal, 'robinhood');
      accountsUpserted++;
    }

    const upsertHolding = db.prepare(`
      INSERT INTO holdings (
        id, account_id, account_mask, brokerage, region, symbol, name, asset_class, quantity, avg_cost, last_price, prev_close,
        market_value, cost_basis, unrealized_pnl, unrealized_pnl_pct, day_change, day_change_pct, is_manual, updated_at
      ) VALUES (?, ?, ?, 'Robinhood', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
      ON CONFLICT(id) DO UPDATE SET
        account_id = COALESCE(excluded.account_id, holdings.account_id),
        account_mask = excluded.account_mask,
        region = excluded.region,
        asset_class = excluded.asset_class,
        name = excluded.name,
        quantity = excluded.quantity,
        avg_cost = excluded.avg_cost,
        last_price = excluded.last_price,
        prev_close = excluded.prev_close,
        market_value = excluded.market_value,
        cost_basis = excluded.cost_basis,
        unrealized_pnl = excluded.unrealized_pnl,
        unrealized_pnl_pct = excluded.unrealized_pnl_pct,
        day_change = excluded.day_change,
        day_change_pct = excluded.day_change_pct,
        updated_at = excluded.updated_at
    `);

    // Upsert brokerage uninvested cash as <mask>::CASH so it stays in Brokerage Cash rather than US Equities remainder
    const delCashHolding = db.prepare("DELETE FROM holdings WHERE id = ? AND is_manual = 0 AND brokerage = 'Robinhood' AND asset_class = 'cash'");
    for (const c of brokerageCashEntries) {
      const cashId = `${c.mask || 'rh'}::CASH`;
      if (c.cashVal > 0) {
        upsertHolding.run(
          cashId,
          c.accountId,
          c.mask,
          'us',
          'CASH',
          'Brokerage Cash',
          'cash',
          c.cashVal,
          1,
          1,
          1,
          c.cashVal,
          c.cashVal,
          0,
          0,
          0,
          0,
          now
        );
      } else {
        delCashHolding.run(cashId);
      }
    }

    const defaultBrokerage = (payload.brokerage_accounts || []).find(b => !String(b.brokerage_account_type || '').includes('ira'))
      || (payload.brokerage_accounts || [])[0]
      || null;
    const defaultEqMask = String(defaultBrokerage?.rhs_account_number || defaultBrokerage?.account_number || '').replace(/[^0-9]/g, '').slice(-4);
    const defaultCryptoMask = String(defaultBrokerage?.rhc_account_number || defaultEqMask || '').replace(/[^0-9]/g, '').slice(-4);

    const ETF_SYMBOLS = new Set(['VOO', 'QQQ', 'VGT', 'NANC', 'SPY', 'VTI', 'VXUS', 'BND', 'SGOV', 'QQQM']);
    const INTL_SYMBOLS = new Set(['TSM', 'VXUS', 'VEA', 'VWO', 'EFA', 'BABA', 'ASML']);

    if (Array.isArray(payload.equity_positions)) {
      const seenEquityIds = new Set();
      for (const p of payload.equity_positions) {
        const qty = Number(p.quantity || 0);
        if (!Number.isFinite(qty) || qty <= 0) continue;
        const mask = String(p.account_mask || p.account_number || defaultEqMask || '').replace(/[^0-9]/g, '').slice(-4);
        if (mask && staleBrokerageMasks.has(mask)) continue;
        const acct = mask ? findAccount(db, { institution: 'Robinhood', mask }) : null;
        const avg = Number(p.average_buy_price || 0);
        const price = Number(p.last_price ?? avg);
        const prev = Number(p.prev_close ?? price);
        const mval = round2(qty * price);
        const basis = round2(qty * avg);
        const pnl = round2(mval - basis);
        const pnlPct = basis > 0 ? round2((pnl / basis) * 100) : 0;
        const dayChg = round2((price - prev) * qty);
        const dayPct = prev > 0 ? round2(((price - prev) / prev) * 100) : 0;
        const hid = `${mask || 'rh'}::${p.symbol}`;
        seenEquityIds.add(hid);
        upsertHolding.run(
          hid,
          acct?.id || null,
          mask,
          INTL_SYMBOLS.has(p.symbol) ? 'international' : 'us',
          p.symbol,
          p.name || p.symbol,
          ETF_SYMBOLS.has(p.symbol) ? 'etf' : 'equity',
          qty, avg, price, prev, mval, basis, pnl, pnlPct, dayChg, dayPct, now
        );
      }
      // Prune sold Robinhood equity/ETF holdings ONLY for account_masks present in payload.brokerage_accounts,
      // and never prune if equity_positions is empty while portfolio.equity_value > 0
      const shouldPruneEq = freshEquityMasks.size > 0 && !(payload.equity_positions.length === 0 && totalPortfolioEquityVal > 0);
      if (shouldPruneEq) {
        const existingEq = db.prepare(`
          SELECT id, account_mask FROM holdings
          WHERE is_manual = 0 AND brokerage = 'Robinhood' AND asset_class IN ('equity', 'etf')
        `).all();
        const delHolding = db.prepare('DELETE FROM holdings WHERE id = ?');
        for (const row of existingEq) {
          const rMask = String(row.account_mask || '').replace(/[^0-9]/g, '').slice(-4);
          if (rMask && freshEquityMasks.has(rMask) && !seenEquityIds.has(row.id)) {
            delHolding.run(row.id);
          }
        }
      }
    }

    if (Array.isArray(payload.crypto_positions)) {
      const seenCryptoIds = new Set();
      for (const c of payload.crypto_positions) {
        const qty = Number(c.quantity || 0);
        if (!Number.isFinite(qty) || qty <= 0) continue;
        const mask = String(c.account_mask || c.account_number || defaultCryptoMask || '').replace(/[^0-9]/g, '').slice(-4);
        if (mask && staleBrokerageMasks.has(mask)) continue;
        const acct = mask ? findAccount(db, { institution: 'Robinhood', mask }) : null;
        const basis = round2(Number(c.cost_basis || 0));
        const avg = qty > 0 ? basis / qty : 0;
        const price = Number(c.last_price ?? 0);
        const prev = Number(c.prev_close ?? price);
        const mval = round2(qty * price);
        const pnl = round2(mval - basis);
        const pnlPct = basis > 0 ? round2((pnl / basis) * 100) : 0;
        const dayChg = round2((price - prev) * qty);
        const dayPct = prev > 0 ? round2(((price - prev) / prev) * 100) : 0;
        const hid = `${mask || 'rhc'}::${c.symbol}`;
        seenCryptoIds.add(hid);
        upsertHolding.run(
          hid,
          acct?.id || null,
          mask,
          'crypto',
          c.symbol,
          c.name || c.symbol,
          'crypto',
          qty, avg, price, prev, mval, basis, pnl, pnlPct, dayChg, dayPct, now
        );
      }
      // Prune sold Robinhood crypto holdings ONLY for account_masks present in payload.brokerage_accounts
      const shouldPruneCrypto = freshCryptoMasks.size > 0 && !(payload.crypto_positions.length === 0 && totalPortfolioCryptoVal > 0);
      if (shouldPruneCrypto) {
        const existingCrypto = db.prepare(`
          SELECT id, account_mask FROM holdings
          WHERE is_manual = 0 AND brokerage = 'Robinhood' AND asset_class = 'crypto'
        `).all();
        const delHolding = db.prepare('DELETE FROM holdings WHERE id = ?');
        for (const row of existingCrypto) {
          const rMask = String(row.account_mask || '').replace(/[^0-9]/g, '').slice(-4);
          if (rMask && freshCryptoMasks.has(rMask) && !seenCryptoIds.has(row.id)) {
            delHolding.run(row.id);
          }
        }
      }
    }

    let inserted = 0;
    let updated = 0;
    let deduped = 0;

    const insertTx = db.prepare(`
      INSERT INTO transactions (
        id, external_id, fingerprint, date, datetime, raw_merchant, merchant, amount, currency,
        account_id, account_name, account_mask, tx_type, category_id, original_category,
        pending, reviewed, is_recurring, tags, source, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'USD', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'robinhood', ?, ?)
    `);

    const allRhTxs = [];
    for (const t of payload.banking_transactions || []) {
      const status = String(t.status || '').toUpperCase();
      if (['FAILED', 'CANCELED', 'DECLINED'].includes(status)) continue;
      const normalizedAmount = round2(-Number(t.amount || 0));
      const txMask = String(t.account_last4 || '').replace(/[^0-9]/g, '').slice(-4);
      allRhTxs.push({
        external_id: t.id ? `rh_bank_${t.id}` : null,
        date: String(t.date || asOf).slice(0, 10),
        datetime: t.date,
        rawMerchant: t.description || t.type || 'Robinhood Banking',
        amount: normalizedAmount,
        mask: txMask,
        accountName: `Robinhood ${t.account || 'Checking'}`,
        accountGroup: 'cash',
        rhType: t.type,
        pending: status === 'PENDING' ? 1 : 0,
      });
    }

    const rhCreditAccts = db.prepare("SELECT * FROM accounts WHERE lower(institution) LIKE '%robinhood%' AND account_group = 'credit'").all();
    const singleRhCreditAcct = rhCreditAccts.length === 1 ? rhCreditAccts[0] : null;

    for (const t of payload.credit_transactions || []) {
      const status = String(t.status || '').toUpperCase();
      if (['FAILED', 'CANCELED', 'DECLINED'].includes(status)) continue;
      const normalizedAmount = round2(Number(t.amount || 0));
      // Prefer account_last4 / credit_account mask over virtual card_last4, falling back to card_last4 when no account mask is given
      const txMask = String(t.account_last4 || defaultCcMask || t.card_last4 || '').replace(/[^0-9]/g, '').slice(-4);
      allRhTxs.push({
        external_id: t.id ? `rh_cc_${t.id}` : null,
        date: String(t.date || asOf).slice(0, 10),
        datetime: t.date,
        rawMerchant: t.merchant || t.description || 'Robinhood Card',
        amount: normalizedAmount,
        mask: txMask,
        accountName: t.account_name || (txMask ? `Robinhood Credit Card **${txMask}` : defaultCcName),
        accountGroup: 'credit',
        rhType: t.type,
        pending: status === 'PENDING' ? 1 : 0,
      });
    }

    const matchedIds = new Set();
    const insertedIds = new Set();
    const unresolvedCreditRefunds = [];
    const personalConfig = loadPersonalConfig(db);

    for (const t of allRhTxs) {
      let acct = findAccount(db, { institution: 'Robinhood', name: t.accountName, mask: t.mask });
      if (!acct && t.accountGroup === 'credit' && singleRhCreditAcct) {
        acct = singleRhCreditAcct;
      }
      const effectiveMask = acct?.mask || t.mask;
      const effectiveAcctName = acct?.name || t.accountName;

      const classified = classifyTransaction(rules, {
        rawMerchant: t.rawMerchant,
        amount: t.amount,
        originalCategory: '',
        accountGroup: t.accountGroup,
        accountId: acct?.id || null,
        rhType: t.rhType,
        personalConfig,
      });
      const { merchant, txType, isRecurring, addedTags } = classified;
      let categoryId = resolveValidCategory(validCategories, classified.categoryId);

      if (txType === 'regular' && categoryId === 'other' && t.amount < 0 && t.accountGroup === 'credit') {
        const inherited = inheritRefundCategoryFromDb(db, {
          accountId: acct?.id || null,
          accountMask: effectiveMask,
          date: t.date,
          rawMerchant: t.rawMerchant,
          merchant,
          validCategories,
        });
        if (inherited) categoryId = inherited;
      }

      const dup = findFuzzyDuplicate(db, {
        date: t.date,
        amount: t.amount,
        accountMask: effectiveMask,
        accountName: effectiveAcctName,
        rawMerchant: t.rawMerchant,
        merchant,
        externalId: t.external_id,
        crossSourceOnly: true,
        currentSource: 'robinhood',
        excludeIds: matchedIds,
        insertedIds,
        incomingPending: t.pending,
      });

      if (dup) {
        matchedIds.add(dup.id);
        if (Number(dup.pending) === 1 && t.pending === 0) {
          db.prepare(`
            UPDATE transactions
            SET date = ?,
                datetime = COALESCE(?, datetime),
                external_id = COALESCE(?, external_id),
                pending = 0,
                account_id = COALESCE(account_id, ?),
                source = CASE WHEN source = 'chatgpt' THEN 'merged' ELSE source END,
                updated_at = ?
            WHERE id = ?
          `).run(t.date, t.datetime || `${t.date}T12:00:00Z`, t.external_id, acct?.id || null, now, dup.id);
          updated++;
        } else {
          db.prepare(`
            UPDATE transactions
            SET external_id = COALESCE(external_id, ?),
                datetime = COALESCE(?, datetime),
                pending = CASE WHEN pending = 0 THEN 0 ELSE ? END,
                account_id = COALESCE(account_id, ?),
                source = CASE WHEN source = 'chatgpt' THEN 'merged' ELSE source END,
                updated_at = ?
            WHERE id = ?
          `).run(t.external_id, t.datetime, t.pending, acct?.id || null, now, dup.id);
          deduped++;
        }
        continue;
      }

      const txId = uid('tx');
      const fp = makeFingerprint(t.date, effectiveMask, t.amount, t.rawMerchant);
      const reviewed = txType === 'transfer' || txType === 'investment' ? 1 : 0;
      insertTx.run(
        txId,
        t.external_id,
        fp,
        t.date,
        t.datetime || `${t.date}T12:00:00Z`,
        t.rawMerchant,
        merchant,
        t.amount,
        acct?.id || null,
        effectiveAcctName,
        effectiveMask,
        txType,
        categoryId,
        t.rhType || '',
        t.pending,
        reviewed,
        isRecurring,
        JSON.stringify(addedTags || []),
        now,
        now
      );
      insertedIds.add(txId);
      if (txType === 'regular' && categoryId === 'other' && t.amount < 0 && t.accountGroup === 'credit') {
        unresolvedCreditRefunds.push({ txId, accountId: acct?.id || null, accountMask: effectiveMask, date: t.date, rawMerchant: t.rawMerchant, merchant });
      }
      inserted++;
    }

    if (unresolvedCreditRefunds.length > 0) {
      const updRefundCat = db.prepare('UPDATE transactions SET category_id = ?, updated_at = ? WHERE id = ?');
      for (const ref of unresolvedCreditRefunds) {
        const inherited = inheritRefundCategoryFromDb(db, { ...ref, validCategories });
        if (inherited) {
          updRefundCat.run(inherited, now, ref.txId);
        }
      }
    }

    if (payload.realized_pnl && typeof payload.realized_pnl === 'object') {
      setMeta(db, 'realized_pnl', { ...payload.realized_pnl, as_of: payload.realized_pnl.as_of || asOf, source: 'robinhood-trading-mcp' });
    }
    // Recompute order-based MTM YTD automatically whenever live Robinhood holdings update
    const cachedMtmInputs = getMeta(db, 'mtm_order_inputs', null);
    if (cachedMtmInputs && typeof cachedMtmInputs === 'object') {
      const updatedMtm = computeOrderBasedMtmPerformance(db, { ...cachedMtmInputs, as_of: asOf });
      const prevRp = getMeta(db, 'realized_pnl', {}) || {};
      setMeta(db, 'realized_pnl', {
        ...prevRp,
        as_of: asOf,
        source: 'order-based-mtm',
        computed: true,
        actual_ytd_gain: updatedMtm.computed_ytd_pnl,
        actual_ytd_twr_pct: updatedMtm.ytd_twr_pct,
        breakdown: updatedMtm.breakdown,
        top_losers: updatedMtm.top_losers,
        top_winners: updatedMtm.top_winners,
      });
    }

    if (accountsUpserted > 0) {
      recordNetWorthSnapshot(db, asOf, 'robinhood');
    }
    detectAndUpsertRecurrings(db);

    db.prepare(`
      INSERT INTO sync_runs (id, source, status, accounts_upserted, txs_inserted, txs_updated, txs_deduped, checksum_ok, notes, ran_at)
      VALUES (?, 'robinhood-mcp', 'ok', ?, ?, ?, ?, 1, ?, ?)
    `).run(uid('sync'), accountsUpserted, inserted, updated, deduped, `Synced ${accountsUpserted} RH accounts, ${(payload.equity_positions || []).length + (payload.crypto_positions || []).length} holdings`, now);

    return { source: 'robinhood-mcp', accounts_upserted: accountsUpserted, inserted, updated, deduped };
  });
}

/**
 * RFC 4180 streaming CSV parser supporting escaped "" quotes and multiline quoted fields.
 */
function parseRfc4180Csv(text) {
  const input = String(text || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (input[i + 1] === '\n') i++;
      row.push(field.trim());
      if (row.some(c => c !== '')) rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some(c => c !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some(c => c !== '')) rows.push(row);
  return rows;
}

function parseStrictCsvDate(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  let y, m, d;
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/);
  const ymdSlash = !iso ? s.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/) : null;
  const mdy = !iso && !ymdSlash ? s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/) : null;
  if (iso) {
    y = Number(iso[1]); m = Number(iso[2]); d = Number(iso[3]);
  } else if (ymdSlash) {
    y = Number(ymdSlash[1]); m = Number(ymdSlash[2]); d = Number(ymdSlash[3]);
  } else if (mdy) {
    y = mdy[3].length === 2 ? Number(`20${mdy[3]}`) : Number(mdy[3]);
    m = Number(mdy[1]); d = Number(mdy[2]);
  } else {
    return null;
  }
  if (!Number.isInteger(y) || y < 1970 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== m || dt.getUTCDate() !== d) return null;
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function parseCsvAmount(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const isParenNeg = /^\(.*\)$/.test(s);
  const cleaned = s.replace(/[()$,\s]/g, '');
  if (!cleaned || cleaned === '-' || cleaned === '+') return null;
  const n = Number(cleaned);
  if (!Number.isFinite(n)) return null;
  return isParenNeg ? -Math.abs(n) : n;
}

/**
 * Universal RFC-4180 CSV importer (supports Amount OR separate Debit/Credit columns, accounting negatives, and invert_signs)
 */
export function ingestCsvText(db, csvText, defaultAccountOrOpts = 'Imported Account') {
  const opts = typeof defaultAccountOrOpts === 'object' && defaultAccountOrOpts !== null
    ? defaultAccountOrOpts
    : { defaultAccount: defaultAccountOrOpts || 'Imported Account' };
  const defaultAccount = opts.defaultAccount || 'Imported Account';
  const invertSigns = Boolean(opts.invert_signs);

  const rows = parseRfc4180Csv(csvText);
  if (rows.length < 2) return { source: 'csv', inserted: 0, deduped: 0, error: 'CSV requires header + at least 1 row' };

  const normHeader = (h) => String(h || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const headers = rows[0].map(normHeader);
  const findCol = (exactNames, subNames = exactNames, { exclude = [], disallow = new Set() } = {}) => {
    const isExcluded = (h, i) => disallow.has(i) || exclude.some(ex => h === ex || h.includes(ex));
    for (const n of exactNames) {
      const hit = headers.findIndex((h, i) => !isExcluded(h, i) && h === n);
      if (hit >= 0) return hit;
    }
    for (const n of subNames) {
      const hit = headers.findIndex((h, i) => !isExcluded(h, i) && h.includes(n));
      if (hit >= 0) return hit;
    }
    return -1;
  };

  const iDate = findCol(['date', 'transaction date', 'trans date', 'post date'], ['date']);
  const iAcct = findCol(
    ['account', 'account name', 'card', 'credit card', 'card name'],
    ['account', 'credit card', 'card'],
    { exclude: ['account number', 'card number', 'last4', 'last 4', 'mask'] }
  );
  const iMask = findCol(['mask', 'last4', 'last 4', 'account last4', 'card last4'], ['mask', 'last4', 'last 4']);
  const iCat = findCol(['category'], ['category']);
  const iMerch = findCol(
    ['merchant', 'description', 'payee', 'name', 'merchant name', 'original description'],
    ['merchant', 'description', 'payee', 'name'],
    {
      exclude: ['account name', 'card name', 'bank name', 'institution name'],
      disallow: new Set([iDate, iAcct, iMask, iCat].filter(i => i >= 0)),
    }
  );
  const iAmt = findCol(['amount', 'total', 'transaction amount'], ['amount', 'total']);
  const iDebit = findCol(
    ['debit', 'withdrawal', 'outflow', 'charge', 'debit amount'],
    ['debit', 'withdrawal', 'outflow', 'charge'],
    {
      exclude: ['credit/debit', 'debit/credit', 'debit card'],
      disallow: new Set([iDate, iMerch, iAcct, iMask, iCat, iAmt].filter(i => i >= 0)),
    }
  );
  const iCredit = findCol(
    ['credit', 'deposit', 'inflow', 'credit amount'],
    ['credit', 'deposit', 'inflow'],
    {
      exclude: ['credit card', 'credit/debit', 'debit/credit', 'credit limit'],
      disallow: new Set([iDate, iMerch, iAcct, iMask, iCat, iAmt, iDebit].filter(i => i >= 0)),
    }
  );

  const hasSeparateDebitCredit = iDebit >= 0 && iCredit >= 0 && iDebit !== iCredit;
  if (iDate < 0 || iMerch < 0 || (iAmt < 0 && iDebit < 0 && iCredit < 0)) {
    return { source: 'csv', inserted: 0, deduped: 0, error: 'CSV must have date, merchant/description, and amount (or debit/credit) columns' };
  }

  const txs = [];
  let skippedRows = 0;
  for (let r = 1; r < rows.length; r++) {
    const cols = rows[r];
    const cell = (i) => (i >= 0 && i < cols.length ? cols[i].trim() : '');
    const isoDate = parseStrictCsvDate(cell(iDate));
    const merch = cell(iMerch);
    if (!isoDate || !merch) {
      skippedRows++;
      continue;
    }

    let amt = null;
    if (hasSeparateDebitCredit && (iAmt < 0 || cell(iAmt) === '')) {
      const deb = parseCsvAmount(cell(iDebit));
      const cred = parseCsvAmount(cell(iCredit));
      if (deb === null && cred === null) {
        skippedRows++;
        continue;
      }
      amt = round2(Math.abs(deb || 0) - Math.abs(cred || 0));
    } else if (iAmt >= 0) {
      amt = parseCsvAmount(cell(iAmt));
    } else if (iDebit >= 0) {
      const deb = parseCsvAmount(cell(iDebit));
      amt = deb !== null ? Math.abs(deb) : null;
    } else if (iCredit >= 0) {
      const cred = parseCsvAmount(cell(iCredit));
      amt = cred !== null ? -Math.abs(cred) : null;
    }

    if (amt === null || !Number.isFinite(amt)) {
      skippedRows++;
      continue;
    }
    if (invertSigns) amt = round2(-amt);

    txs.push({
      date: isoDate,
      merchant: merch,
      amount: round2(amt),
      account: cell(iAcct) || defaultAccount,
      mask: cell(iMask),
      category: cell(iCat),
      pending: false,
    });
  }

  const res = ingestChatGPTJson(
    db,
    { as_of: getTodayIso(), accounts: [], transactions: txs },
    { txSource: 'csv', syncSource: 'csv' }
  );
  return { ...res, skipped_rows: skippedRows };
}

export function recordNetWorthSnapshot(db, asOf = getTodayIso(), source = 'snapshot') {
  const safeAsOf = String(asOf || getTodayIso()).slice(0, 10);
  // Skip writing a snapshot if asOf is strictly older than MAX(accounts.last_synced_at) in DB
  // (prevents historical imports from stamping today's balances into past years)
  const maxRow = db.prepare(`
    SELECT MAX(substr(last_synced_at, 1, 10)) AS max_sync
    FROM accounts
    WHERE is_hidden = 0 AND last_synced_at IS NOT NULL AND last_synced_at != ''
  `).get();
  if (maxRow?.max_sync && safeAsOf < maxRow.max_sync) {
    return false;
  }

  const accounts = db.prepare('SELECT account_group, balance FROM accounts WHERE is_hidden = 0').all();
  let cash = 0, inv = 0, manualAssets = 0, cc = 0, loans = 0;
  for (const a of accounts) {
    const b = Number(a.balance || 0);
    if (a.account_group === 'cash') cash += b;
    else if (a.account_group === 'investments') inv += b;
    else if (MANUAL_ASSET_GROUPS.has(a.account_group)) manualAssets += b;
    else if (a.account_group === 'credit') cc += b;
    else if (a.account_group === 'loans') loans += b;
  }
  const nw = round2(cash + inv + manualAssets - cc - loans);
  const now = new Date().toISOString();
  const creditScoreMeta = getMeta(db, 'credit_score', null);
  const creditScoreVal = creditScoreMeta && Number.isFinite(Number(creditScoreMeta.score)) ? Number(creditScoreMeta.score) : null;
  db.prepare(`
    INSERT INTO net_worth_snapshots (date, net_worth, cash_total, investments_total, manual_assets_total, credit_total, loans_total, credit_score, source, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(date) DO UPDATE SET
      net_worth = excluded.net_worth,
      cash_total = excluded.cash_total,
      investments_total = excluded.investments_total,
      manual_assets_total = excluded.manual_assets_total,
      credit_total = excluded.credit_total,
      loans_total = excluded.loans_total,
      credit_score = COALESCE(excluded.credit_score, net_worth_snapshots.credit_score),
      source = excluded.source
  `).run(safeAsOf, nw, round2(cash), round2(inv), round2(manualAssets), round2(cc), round2(loans), creditScoreVal, source, now);
  return true;
}

/**
 * Compute true Mark-to-Market YTD P&L and month-by-month Modified Dietz returns for a brokerage
 * directly from raw filled orders, split/dividend-adjusted historical prices, and live holdings
 * (with automatic fallback to realized+unrealized for mid-year IPOs lacking a prior-year-end price).
 */
export function computeOrderBasedMtmPerformance(db, params = {}) {
  const asOf = String(params.asOf || params.as_of || getTodayIso()).slice(0, 10);
  const year = Number(params.year || asOf.slice(0, 4));
  const yearPrefix = `${year}-`;
  const prevYm = `${year - 1}-12`;
  const curYm = asOf.slice(0, 7);
  const brokerage = String(params.brokerage || 'Robinhood');
  const equityOrders = Array.isArray(params.equity_orders) ? params.equity_orders : [];
  const cryptoOrders = Array.isArray(params.crypto_orders) ? params.crypto_orders : [];
  const realizedTrades = Array.isArray(params.realized_trades) ? params.realized_trades : [];
  const monthEndPricesSplit = params.month_end_prices_split && typeof params.month_end_prices_split === 'object'
    ? params.month_end_prices_split
    : {};
  const prevYearEndPricesAll = params.prev_year_end_prices_all && typeof params.prev_year_end_prices_all === 'object'
    ? params.prev_year_end_prices_all
    : {};
  const cryptoPrevYearEndPrices = params.crypto_prev_year_end_prices && typeof params.crypto_prev_year_end_prices === 'object'
    ? params.crypto_prev_year_end_prices
    : {};

  const round6 = (n) => Math.round(Number(n || 0) * 1e6) / 1e6;

  // Live open holdings for this brokerage from SQLite
  const dbHoldings = db.prepare(`
    SELECT h.* FROM holdings h
    WHERE lower(COALESCE(h.brokerage, '')) = lower(?)
      AND lower(COALESCE(h.asset_class, '')) != 'cash'
      AND (h.account_id IS NULL OR NOT EXISTS (SELECT 1 FROM accounts ha WHERE ha.id = h.account_id AND ha.is_hidden = 1))
  `).all(brokerage);

  const curEqMap = {};
  const curCryptoMap = {};
  for (const h of dbHoldings) {
    const sym = String(h.symbol || '').toUpperCase();
    if (!sym) continue;
    if (String(h.asset_class || '').toLowerCase() === 'crypto') {
      curCryptoMap[sym] = h;
    } else {
      curEqMap[sym] = h;
    }
  }

  // Filter & group equity orders in target year
  const yrOrders = equityOrders.filter(o => {
    const dt = String(o.created_at || o.date || '').slice(0, 10);
    const side = String(o.side || '').toLowerCase();
    return dt.startsWith(yearPrefix) && dt <= asOf && (side === 'buy' || side === 'sell');
  });

  const bySym = {};
  const ordersByYm = {};
  const firstOrderYmBySym = {};
  for (const o of yrOrders) {
    const sym = String(o.symbol || '').toUpperCase();
    if (!sym) continue;
    const side = String(o.side || '').toLowerCase();
    const qty = Number(o.cumulative_quantity ?? o.quantity ?? 0);
    const px = Number(o.average_price ?? o.price ?? 0);
    if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(px) || px < 0) continue;
    const val = qty * px;
    const ym = String(o.created_at || o.date || '').slice(0, 7);
    if (!bySym[sym]) bySym[sym] = { buyQty: 0, buyVal: 0, sellQty: 0, sellVal: 0 };
    if (side === 'buy') { bySym[sym].buyQty += qty; bySym[sym].buyVal += val; }
    else { bySym[sym].sellQty += qty; bySym[sym].sellVal += val; }
    if (!ordersByYm[ym]) ordersByYm[ym] = [];
    ordersByYm[ym].push({ sym, side, qty, val });
    if (!firstOrderYmBySym[sym] || ym < firstOrderYmBySym[sym]) firstOrderYmBySym[sym] = ym;
  }

  // Group realized trades (from broker realized P&L history) by symbol for IPO fallback & tax realized stats
  const realizedBySym = {};
  let taxRealizedYtd = 0;
  let recent30dRealized = 0;
  const recentCutoff = (() => {
    const d = new Date(`${asOf}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 30);
    return d.toISOString().slice(0, 10);
  })();
  for (const t of realizedTrades) {
    const dt = String(t.timestamp || t.date || '').slice(0, 10);
    if (!dt.startsWith(yearPrefix) || dt > asOf) continue;
    const sym = String(t.symbol || '').toUpperCase();
    const rg = Number(t.realized_gain || 0);
    if (!Number.isFinite(rg)) continue;
    taxRealizedYtd += rg;
    if (dt >= recentCutoff) recent30dRealized += rg;
    if (sym) realizedBySym[sym] = (realizedBySym[sym] || 0) + rg;
  }

  const allEqSyms = [...new Set([...Object.keys(bySym), ...Object.keys(curEqMap)])];
  let eqPricePnl = 0;
  let ipoPnl = 0;
  let divEst = 0;
  const perSymbol = [];
  const syntheticIpoAcquisitions = []; // { ym, sym, qty, cost }

  for (const sym of allEqSyms) {
    const o = bySym[sym] || { buyQty: 0, buyVal: 0, sellQty: 0, sellVal: 0 };
    const cur = curEqMap[sym] || null;
    const endQty = Number(cur?.quantity || 0);
    const endPx = cur
      ? Number(cur.last_price || (endQty > 0 ? Number(cur.market_value || 0) / endQty : 0))
      : Number(monthEndPricesSplit[sym]?.[curYm] || 0);
    const endVal = endQty * endPx;
    const pStartSplit = Number(monthEndPricesSplit[sym]?.[prevYm] || 0);

    if (pStartSplit <= 0) {
      // Mid-year IPO / newly listed security (no prior-year-end price):
      // All shares were acquired during target year (including IPO Access allocations outside regular orders).
      const openCost = Number(cur?.cost_basis || 0);
      const openUnreal = cur ? (endVal - openCost) : 0;
      const symRealized = realizedBySym[sym] !== undefined ? realizedBySym[sym] : (o.sellVal - o.buyVal);
      const symMtm = round2(symRealized + openUnreal);
      ipoPnl += symMtm;
      perSymbol.push({ symbol: sym, ytd_pnl: symMtm, is_ipo: true });

      const missingQty = round6(endQty - o.buyQty + o.sellQty);
      if (missingQty > 0.0001) {
        const missingCost = Math.max(0, round2(o.sellVal - symRealized + openCost - o.buyVal));
        syntheticIpoAcquisitions.push({
          ym: firstOrderYmBySym[sym] || curYm,
          sym,
          qty: missingQty,
          cost: missingCost,
        });
      }
      continue;
    }

    const startQty = Math.max(0, round6(endQty - o.buyQty + o.sellQty));
    const startVal = startQty * pStartSplit;
    const symPricePnl = round2((endVal - startVal) + (o.sellVal - o.buyVal));
    eqPricePnl += symPricePnl;

    // Estimate cash dividends paid in target year via split-only vs split+dividend adjusted prev-year-end price
    let symDiv = 0;
    const pStartAll = Number(prevYearEndPricesAll[sym] || 0);
    if (pStartAll > 0 && pStartSplit > pStartAll) {
      const avgQty = (startQty + endQty) / 2;
      symDiv = round2(avgQty * (pStartSplit - pStartAll));
      divEst += symDiv;
    }
    perSymbol.push({ symbol: sym, ytd_pnl: round2(symPricePnl + symDiv), is_ipo: false });
  }

  // Crypto orders in target year (e.g. BTC)
  let cryptoPnl = 0;
  const cryptoBySym = {};
  for (const c of cryptoOrders) {
    const dt = String(c.created_at || c.date || '').slice(0, 10);
    if (!dt.startsWith(yearPrefix) || dt > asOf) continue;
    const sym = String(c.currency_code || c.symbol || '').toUpperCase().replace(/-USD$/, '');
    const side = String(c.side || '').toLowerCase();
    const qty = Number(c.cumulative_quantity ?? c.quantity ?? 0);
    const val = Number(c.net_rounded_executed_notional ?? c.rounded_executed_notional ?? (qty * Number(c.average_price || 0)));
    if (!sym || qty <= 0) continue;
    if (!cryptoBySym[sym]) cryptoBySym[sym] = { buyQty: 0, buyVal: 0, sellQty: 0, sellVal: 0 };
    if (side === 'buy') { cryptoBySym[sym].buyQty += qty; cryptoBySym[sym].buyVal += val; }
    else if (side === 'sell') { cryptoBySym[sym].sellQty += qty; cryptoBySym[sym].sellVal += val; }
  }
  for (const sym of new Set([...Object.keys(cryptoBySym), ...Object.keys(curCryptoMap)])) {
    const o = cryptoBySym[sym] || { buyQty: 0, buyVal: 0, sellQty: 0, sellVal: 0 };
    const cur = curCryptoMap[sym] || null;
    const endQty = Number(cur?.quantity || 0);
    const endVal = Number(cur?.market_value || 0);
    const pStart = Number(cryptoPrevYearEndPrices[sym] || 0);
    if (pStart > 0) {
      const startQty = Math.max(0, round6(endQty - o.buyQty + o.sellQty));
      const symCryptoPnl = round2((endVal - startQty * pStart) + (o.sellVal - o.buyVal));
      cryptoPnl += symCryptoPnl;
      perSymbol.push({ symbol: sym, ytd_pnl: symCryptoPnl, is_crypto: true });
    }
  }

  // Net brokerage cash interest & margin fees recorded in SQLite during target year
  const acctRows = db.prepare(`
    SELECT id FROM accounts
    WHERE lower(institution) LIKE lower(?) AND account_group = 'investments' AND is_hidden = 0
  `).all(`%${brokerage}%`);
  let interestNet = 0;
  if (acctRows.length > 0) {
    const ph = acctRows.map(() => '?').join(',');
    const txRows = db.prepare(`
      SELECT amount, tx_type, original_category, merchant
      FROM transactions
      WHERE excluded = 0 AND account_id IN (${ph}) AND date >= ? AND date <= ?
    `).all(...acctRows.map(a => a.id), `${year}-01-01`, asOf);
    for (const t of txRows) {
      const cat = String(t.original_category || '').toLowerCase();
      const m = String(t.merchant || '').toLowerCase();
      if (cat === 'interest' || m.includes('interest earned')) {
        interestNet += Math.abs(Number(t.amount || 0));
      } else if (cat === 'margin expense' || m.includes('margin used') || cat === 'management fee') {
        interestNet -= Math.abs(Number(t.amount || 0));
      }
    }
  }

  // Month-by-month exact equity holdings & Modified Dietz returns for target year
  const months = [];
  const endMon = Math.min(12, Number(curYm.slice(5, 7)) || 12);
  for (let m = 1; m <= endMon; m++) {
    months.push(`${year}-${String(m).padStart(2, '0')}`);
  }

  // Merge live prices into current month's price map
  const pxBySym = {};
  for (const sym of allEqSyms) {
    pxBySym[sym] = { ...(monthEndPricesSplit[sym] || {}) };
    if (curEqMap[sym] && Number(curEqMap[sym].last_price || 0) > 0) {
      pxBySym[sym][curYm] = Number(curEqMap[sym].last_price);
    }
  }

  const qtyAtMonthEnd = {};
  qtyAtMonthEnd[curYm] = {};
  for (const sym of allEqSyms) {
    qtyAtMonthEnd[curYm][sym] = Number(curEqMap[sym]?.quantity || 0);
  }
  const mBuys = {};
  const mSells = {};
  for (const ym of months) { mBuys[ym] = 0; mSells[ym] = 0; }
  for (const ym of months) {
    for (const o of ordersByYm[ym] || []) {
      if (o.side === 'buy') mBuys[ym] += o.val;
      else mSells[ym] += o.val;
    }
  }
  for (const syn of syntheticIpoAcquisitions) {
    if (mBuys[syn.ym] !== undefined) mBuys[syn.ym] += syn.cost;
  }

  for (let i = months.length - 1; i >= 0; i--) {
    const ym = months[i];
    const pYm = i === 0 ? prevYm : months[i - 1];
    const curQ = { ...(qtyAtMonthEnd[ym] || {}) };
    for (const o of ordersByYm[ym] || []) {
      if (o.side === 'buy') curQ[o.sym] = (curQ[o.sym] || 0) - o.qty;
      else curQ[o.sym] = (curQ[o.sym] || 0) + o.qty;
    }
    for (const syn of syntheticIpoAcquisitions) {
      if (syn.ym === ym) curQ[syn.sym] = (curQ[syn.sym] || 0) - syn.qty;
    }
    for (const sym of Object.keys(curQ)) {
      if (Math.abs(curQ[sym]) < 1e-5) curQ[sym] = 0;
    }
    qtyAtMonthEnd[pYm] = curQ;
  }

  const monthlyReturns = {};
  const monthlyPnlUsd = {};
  const monthlyEquityValues = {};
  let twr = 1;
  for (let i = 0; i < months.length; i++) {
    const ym = months[i];
    const pYm = i === 0 ? prevYm : months[i - 1];
    let vStart = 0;
    let vEnd = 0;
    for (const sym of allEqSyms) {
      const q0 = Math.max(0, qtyAtMonthEnd[pYm]?.[sym] || 0);
      const q1 = Math.max(0, qtyAtMonthEnd[ym]?.[sym] || 0);
      vStart += q0 * Number(pxBySym[sym]?.[pYm] || 0);
      vEnd += q1 * Number(pxBySym[sym]?.[ym] || 0);
    }
    const netFlow = (mBuys[ym] || 0) - (mSells[ym] || 0);
    const mPnl = (vEnd - vStart) - netFlow;
    const denom = vStart + 0.5 * netFlow;
    const mRet = denom > 1 ? round2((mPnl / denom) * 100) : 0;
    monthlyReturns[ym] = mRet;
    monthlyPnlUsd[ym] = round2(mPnl);
    monthlyEquityValues[ym] = round2(vEnd);
    twr *= (1 + mRet / 100);
  }

  const computedYtdPnl = round2(eqPricePnl + ipoPnl + cryptoPnl + divEst + interestNet);
  const ytdTwrPct = round2((twr - 1) * 100);
  const sorted = [...perSymbol].sort((a, b) => a.ytd_pnl - b.ytd_pnl);

  return {
    as_of: asOf,
    year,
    brokerage,
    computed: true,
    computed_ytd_pnl: computedYtdPnl,
    ytd_twr_pct: ytdTwrPct,
    tax_realized_ytd: round2(taxRealizedYtd),
    recent_30d_realized: round2(recent30dRealized),
    breakdown: {
      equity_price_pnl: round2(eqPricePnl),
      ipo_pnl: round2(ipoPnl),
      crypto_pnl: round2(cryptoPnl),
      dividends_est: round2(divEst),
      interest_net: round2(interestNet),
    },
    monthly_returns: monthlyReturns,
    monthly_pnl_usd: monthlyPnlUsd,
    monthly_equity_values: monthlyEquityValues,
    top_losers: sorted.filter(x => x.ytd_pnl < 0).slice(0, 6),
    top_winners: sorted.filter(x => x.ytd_pnl > 0).slice(-6).reverse(),
  };
}

export function isMarketHistoricalsPayload(data, filename = '') {
  return Boolean(
    String(filename || '').startsWith('market_historicals') ||
    (data?.sp500_monthly_returns && typeof data.sp500_monthly_returns === 'object') ||
    (data?.holdings_monthly_returns && typeof data.holdings_monthly_returns === 'object') ||
    (data?.mtm_inputs && typeof data.mtm_inputs === 'object')
  );
}

export function ingestMarketHistoricals(db, data) {
  const prevSpy = getMeta(db, 'sp500_benchmark', {}) || {};
  const mergedSpy = { ...prevSpy, ...(data?.sp500_monthly_returns || {}) };
  setMeta(db, 'sp500_benchmark', mergedSpy);

  // If raw order + historical price inputs are provided, compute true Mark-to-Market YTD P&L dynamically
  let computedMtm = null;
  if (data?.mtm_inputs && typeof data.mtm_inputs === 'object') {
    const inputs = { ...data.mtm_inputs, as_of: data.mtm_inputs.as_of || data.as_of || getTodayIso() };
    setMeta(db, 'mtm_order_inputs', inputs);
    computedMtm = computeOrderBasedMtmPerformance(db, inputs);
  }

  let holdMonths = 0;
  let coveredValue = 0;
  if (data?.holdings_monthly_returns && typeof data.holdings_monthly_returns === 'object') {
    const prevHold = getMeta(db, 'holdings_monthly_returns', {}) || {};
    const mergedHold = { ...(prevHold.monthly_returns || {}), ...data.holdings_monthly_returns };

    // When order-based actual MTM monthly returns exist for a brokerage (e.g. Robinhood) AND non-order holdings
    // monthly returns are provided, blend actual MTM for that brokerage with ETF returns for the rest!
    if (computedMtm && data?.non_mtm_monthly_returns && typeof data.non_mtm_monthly_returns === 'object') {
      const nonMtmWeight = Number(data.non_mtm_covered_value || 0);
      for (const [ym, rhRet] of Object.entries(computedMtm.monthly_returns || {})) {
        const rhW = Number(computedMtm.monthly_equity_values?.[ym] || 0);
        const otherRet = Number(data.non_mtm_monthly_returns[ym]);
        if (rhW > 0 && nonMtmWeight > 0 && Number.isFinite(otherRet)) {
          mergedHold[ym] = round2((rhW * rhRet + nonMtmWeight * otherRet) / (rhW + nonMtmWeight));
        } else if (rhW > 0) {
          mergedHold[ym] = rhRet;
        }
      }
    }

    holdMonths = Object.keys(mergedHold).length;
    const incomingCovered = Number(data.covered_value);
    const prevCovered = Number(prevHold.covered_value);
    if (Number.isFinite(incomingCovered) && incomingCovered > 0) {
      coveredValue = round2(incomingCovered);
    } else if (Number.isFinite(prevCovered) && prevCovered > 0) {
      coveredValue = round2(prevCovered);
    } else {
      const dbCovered = Number(
        db.prepare("SELECT COALESCE(SUM(market_value), 0) AS s FROM holdings WHERE asset_class IN ('equity', 'etf')").get()?.s || 0
      );
      coveredValue = round2(dbCovered);
    }
    setMeta(db, 'holdings_monthly_returns', {
      as_of: data.as_of || prevHold.as_of || getTodayIso(),
      source: data.source || 'robinhood-trading-mcp',
      monthly_returns: mergedHold,
      covered_value: coveredValue,
      note: data.note || prevHold.note || 'Blended order-reconstructed MTM + ETF historicals vs SPY',
    });
  }

  if (computedMtm) {
    const baseRp = data?.realized_pnl && typeof data.realized_pnl === 'object' ? data.realized_pnl : {};
    setMeta(db, 'realized_pnl', {
      as_of: computedMtm.as_of,
      source: 'order-based-mtm',
      computed: true,
      actual_ytd_gain: computedMtm.computed_ytd_pnl,
      actual_ytd_twr_pct: computedMtm.ytd_twr_pct,
      ytd_gain: baseRp.ytd_gain != null ? Number(baseRp.ytd_gain) : computedMtm.tax_realized_ytd,
      ytd_rate_pct: baseRp.ytd_rate_pct ?? null,
      three_month_gain: baseRp.three_month_gain ?? null,
      three_month_rate_pct: baseRp.three_month_rate_pct ?? null,
      recent_30d_gain: baseRp.recent_30d_gain != null ? Number(baseRp.recent_30d_gain) : computedMtm.recent_30d_realized,
      recent_window_label: baseRp.recent_window_label || 'Last 30d',
      breakdown: computedMtm.breakdown,
      top_losers: computedMtm.top_losers,
      top_winners: computedMtm.top_winners,
      accounts_covered: baseRp.accounts_covered || [`${computedMtm.brokerage}`],
    });
  } else if (data?.realized_pnl && typeof data.realized_pnl === 'object') {
    setMeta(db, 'realized_pnl', { ...data.realized_pnl, as_of: data.realized_pnl.as_of || data.as_of || getTodayIso() });
  }
  return {
    source: 'market-historicals',
    sp500_months: Object.keys(mergedSpy).length,
    holdings_months: holdMonths,
    covered_value: coveredValue,
    computed_ytd_pnl: computedMtm ? computedMtm.computed_ytd_pnl : null,
    computed_ytd_twr_pct: computedMtm ? computedMtm.ytd_twr_pct : null,
  };
}

export function detectAndUpsertRecurrings(db) {
  return withTransaction(db, () => {
    const txs = db.prepare(`
      SELECT t.* FROM transactions t
      WHERE t.excluded = 0 AND t.tx_type = 'regular' AND t.amount > 0
        AND NOT EXISTS (SELECT 1 FROM accounts ha WHERE ha.id = t.account_id AND ha.is_hidden = 1)
      ORDER BY t.date DESC
    `).all();

    // Cap latestDate to getTodayIso() when <= today txs exist so a single future-dated
    // manual tx cannot make daysSinceLast > 75 and wipe all auto-detected recurrings
    const today = getTodayIso();
    const nonFutureTx = txs.find(t => t.date <= today);
    const latestDate = nonFutureTx?.date || txs[0]?.date || today;

    // Preserve disabled rows, manual rows, and user-edited metadata (skipped_months, due_day, notes)
    const existingRows = db.prepare('SELECT * FROM recurrings').all();
    const disabledRows = existingRows.filter(r => !r.active);
    const manualRows = existingRows.filter(r => r.is_manual);
    const existingMeta = Object.fromEntries(existingRows.map(r => [r.id, r]));

    const matchesExistingRow = (row, autoId, mKey, merchantName) => {
      if (row.id === autoId) return true;
      const rawPat = String(row.match_pattern || row.merchant || '').trim().toLowerCase();
      const rawMerch = String(merchantName || '').trim().toLowerCase();
      // Preserve punctuation-sensitive short patterns like "at&t" / "disney+" so normText("at&t")="at t" never matches "dinner at the grill"
      if (/[&+]/.test(rawPat)) {
        if (rawPat === 'at&t') return /\bat\s*&\s*t\b/i.test(rawMerch);
        return rawMerch.includes(rawPat) || (rawMerch.length >= 4 && rawPat.includes(rawMerch));
      }
      const rPat = normText(row.match_pattern || row.merchant);
      const rMerch = normText(row.merchant);
      const mNorm = normText(merchantName);
      return Boolean(
        (rPat && (mKey === rPat || (rPat.length >= 4 && mKey.includes(rPat)) || (mKey.length >= 4 && rPat.includes(mKey)))) ||
        (rMerch && (mNorm === rMerch || mKey === rMerch))
      );
    };

    const personalConfig = loadPersonalConfig(db);
    const personalRecurrings = Array.isArray(personalConfig?.recurring_merchants)
      ? personalConfig.recurring_merchants.filter(m => m && m.match)
      : [];
    const genericRecurringMerchants = [
      { match: 'at&t', rawRegex: /\bat\s*&\s*t\b/i, freq: 'monthly', dayOfMonth: 6 },
      { match: 'disney+', rawRegex: /\bdisney(?:\s*\+|\s+plus\b)/i, freq: 'monthly', dayOfMonth: 10 },
      { match: 'netflix', freq: 'monthly' },
      { match: 'spotify', freq: 'monthly' },
      { match: 'verizon', freq: 'monthly' },
      { match: 'comcast', freq: 'monthly' },
      { match: 'metlife', freq: 'monthly' },
      { match: 'kiwico', freq: 'monthly' },
      { match: 'google play pass', freq: 'monthly' },
    ];
    const knownRecurringMerchants = [...personalRecurrings, ...genericRecurringMerchants];

    const autoDetectCategories = new Set(['housing', 'bills_utilities', 'subscriptions', 'kids_education', 'services']);
    // Preserve '+' as 'plus' in recurring grouping keys so 'Disney+' never merges with retail 'Disney'
    const recurringKey = (s) => normText(String(s || '').replace(/\+/g, ' plus '));

    const byMerchant = new Map();
    for (const t of txs) {
      const key = recurringKey(t.merchant);
      if (!key) continue;
      if (!byMerchant.has(key)) byMerchant.set(key, []);
      byMerchant.get(key).push(t);
    }

    // Only clear non-manual active auto-detected rows
    db.prepare('DELETE FROM recurrings WHERE active = 1 AND (is_manual = 0 OR is_manual IS NULL)').run();

    const upsert = db.prepare(`
      INSERT INTO recurrings (
        id, merchant, match_pattern, category_id, expected_amount, frequency,
        due_day, next_due_date, last_paid_date, last_paid_amount, account_name,
        active, is_manual, skipped_months, notes, price_change_pct
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        expected_amount = CASE WHEN recurrings.is_manual = 1 THEN recurrings.expected_amount ELSE excluded.expected_amount END,
        last_paid_date = excluded.last_paid_date,
        last_paid_amount = excluded.last_paid_amount,
        next_due_date = CASE WHEN recurrings.is_manual = 1 THEN recurrings.next_due_date ELSE excluded.next_due_date END,
        account_name = COALESCE(NULLIF(recurrings.account_name, ''), excluded.account_name),
        price_change_pct = excluded.price_change_pct
    `);

    const updateManualPayment = db.prepare(`
      UPDATE recurrings SET last_paid_date = ?, last_paid_amount = ?, price_change_pct = ? WHERE id = ?
    `);

    const inferMedianGap = (list) => {
      const uniqueDates = [...new Set(list.map(t => t.date))].sort().reverse();
      if (uniqueDates.length < 2) return { uniqueDates, medGap: null };
      const gaps = [];
      for (let i = 0; i < uniqueDates.length - 1; i++) {
        gaps.push(daysBetween(uniqueDates[i], uniqueDates[i + 1]));
      }
      gaps.sort((a, b) => a - b);
      return { uniqueDates, medGap: gaps[Math.floor(gaps.length / 2)] };
    };

    for (const [mKey, list] of byMerchant.entries()) {
      const latest = list[0];
      const daysSinceLast = latest.date > latestDate ? 0 : daysBetween(latestDate, latest.date);
      const known = knownRecurringMerchants.find(k => {
        if (k.rawRegex) {
          return k.rawRegex.test(String(latest.merchant || '')) || k.rawRegex.test(String(latest.raw_merchant || ''));
        }
        return mKey.includes(normText(k.match));
      });
      const flagged = list.some(t => t.is_recurring);
      const id = `rec_${recurringKey(latest.merchant).replace(/\s+/g, '_').slice(0, 32)}`;
      const prevRow = existingMeta[id];

      // Deduplicate against disabled or manual rows by normalized match_pattern / merchant (not just id)
      if (disabledRows.some(r => matchesExistingRow(r, id, mKey, latest.merchant))) continue;

      const prev = list[1];
      const prevAmt = Number(prev?.amount || 0);
      const priorAmts = list.slice(1, 6).map(t => Number(t.amount || 0)).filter(n => n > 0).sort((a, b) => a - b);
      const priorMedian = priorAmts.length > 0 ? priorAmts[Math.floor(priorAmts.length / 2)] : 0;
      const priceBaseline = Math.max(prevAmt, priorMedian);
      const priceChange = priceBaseline > 0 ? round2(((Number(latest.amount || 0) - priceBaseline) / priceBaseline) * 100) : 0;

      const manualMatch = manualRows.find(r => matchesExistingRow(r, id, mKey, latest.merchant));
      if (manualMatch) {
        updateManualPayment.run(latest.date, round2(latest.amount), priceChange, manualMatch.id);
        continue;
      }

      const distinctMonths = new Set(list.map(t => t.date.slice(0, 7)));
      const { uniqueDates, medGap } = inferMedianGap(list);

      let freq = known?.freq || prevRow?.frequency || 'monthly';
      if (!known && !flagged) {
        if (!autoDetectCategories.has(latest.category_id)) continue;
        if (uniqueDates.length < 2 || medGap === null) continue;
        if (medGap >= 350 && medGap <= 380 && distinctMonths.size >= 2) {
          freq = 'annual';
        } else if (medGap >= 80 && medGap <= 105 && distinctMonths.size >= 2) {
          freq = 'quarterly';
        } else if (distinctMonths.size >= 3 && uniqueDates.length >= 3 && medGap >= 24 && medGap <= 36) {
          freq = 'monthly';
        } else if (distinctMonths.size >= 2 && uniqueDates.length >= 3 && medGap >= 11 && medGap <= 17) {
          freq = 'biweekly';
        } else if (distinctMonths.size >= 2 && uniqueDates.length >= 4 && medGap >= 5 && medGap <= 9) {
          freq = 'weekly';
        } else {
          continue;
        }

        const amts = list.map(t => Number(t.amount || 0)).sort((a, b) => a - b);
        const medAmt = amts[Math.floor(amts.length / 2)];
        const spread = medAmt > 0 ? (amts[amts.length - 1] - amts[0]) / medAmt : 99;
        if (spread > 0.25) continue;
      } else if (uniqueDates.length >= 3 && medGap !== null) {
        // Accurately distinguish weekly (~7d) vs biweekly (~14d) for flagged or weekly/biweekly known merchants
        if (known?.freq === 'weekly' || known?.freq === 'biweekly' || (!known && flagged && !prevRow?.frequency)) {
          if (medGap >= 5 && medGap <= 9) freq = 'weekly';
          else if (medGap >= 11 && medGap <= 17) freq = 'biweekly';
          else if (!known && medGap >= 80 && medGap <= 105) freq = 'quarterly';
          else if (!known && medGap >= 350 && medGap <= 380) freq = 'annual';
        }
      }

      const normFreq = String(freq || 'monthly').toLowerCase();
      const maxLookbackDays = flagged || normFreq === 'annual' || normFreq === 'yearly'
        ? 400
        : normFreq === 'quarterly'
          ? 130
          : 75;
      if (daysSinceLast > maxLookbackDays) continue;

      // Use median of recent up to 5 payments for expected_amount so one-off noisy bills/copays don't distort expected cost
      const recentAmts = list.slice(0, 5).map(t => Number(t.amount || 0)).filter(n => n > 0).sort((a, b) => a - b);
      const expected = round2(recentAmts.length >= 3 ? recentAmts[Math.floor(recentAmts.length / 2)] : latest.amount);
      const nextDate = computeNextDueDate(latest.date, freq);
      const isSubMonthly = normFreq === 'weekly' || normFreq === 'biweekly';
      const dueDay = isSubMonthly
        ? (Number(nextDate.slice(8, 10)) || Number(latest.date.slice(8, 10)) || 1)
        : (prevRow?.due_day || known?.dayOfMonth || Number(latest.date.slice(8, 10)) || 1);
      const skippedMonths = prevRow?.skipped_months || '[]';
      const notes = prevRow?.notes || '';

      upsert.run(
        id,
        latest.merchant,
        latest.merchant.toLowerCase(),
        latest.category_id || 'subscriptions',
        expected,
        freq,
        dueDay,
        nextDate,
        latest.date,
        round2(latest.amount),
        latest.account_name || '',
        skippedMonths,
        notes,
        priceChange
      );
    }
  });
}

export function computeNextDueDate(lastDate, freq) {
  const base = String(lastDate || getTodayIso()).slice(0, 10);
  const m = base.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return base;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const f = String(freq || 'monthly').toLowerCase();
  if (f === 'biweekly' || f === 'weekly') {
    const dt = new Date(Date.UTC(y, mo - 1, d, 12, 0, 0));
    dt.setUTCDate(dt.getUTCDate() + (f === 'biweekly' ? 14 : 7));
    return dt.toISOString().slice(0, 10);
  }
  const addMo = f === 'quarterly' ? 3 : (f === 'annual' || f === 'yearly') ? 12 : 1;
  const targetYm = addMonths(`${m[1]}-${m[2]}`, addMo);
  const maxDay = daysInYearMonth(targetYm);
  const clampedDay = Math.min(maxDay, Math.max(1, d));
  return `${targetYm}-${String(clampedDay).padStart(2, '0')}`;
}

export function reapplyAllRules(db) {
  return withTransaction(db, () => {
    const rules = loadRules(db);
    const validCategories = loadValidCategoryIds(db);
    const personalConfig = loadPersonalConfig(db);
    const txs = db.prepare(`
      SELECT id, date, raw_merchant, merchant, notes, amount, original_category, account_id, account_mask, tags, source, reimburses_tx_id
      FROM transactions
      WHERE excluded = 0
    `).all();
    const accts = Object.fromEntries(db.prepare('SELECT id, account_group FROM accounts').all().map(a => [a.id, a.account_group]));
    const upd = db.prepare(`
      UPDATE transactions
      SET merchant = ?, category_id = ?, tx_type = ?, is_recurring = ?, tags = ?, updated_at = ?
      WHERE id = ? AND reviewed = 0
    `);
    const detachPointingTo = db.prepare(`
      UPDATE transactions SET reimburses_tx_id = NULL, reimbursement_amount = 0, updated_at = ? WHERE reimburses_tx_id = ?
    `);
    const detachSelf = db.prepare(`
      UPDATE transactions SET reimburses_tx_id = NULL, reimbursement_amount = 0, updated_at = ? WHERE id = ?
    `);
    const now = new Date().toISOString();
    let changed = 0;
    const unresolvedCreditRefunds = [];
    for (const t of txs) {
      const rhType = (t.source === 'robinhood' || t.source === 'merged') ? t.original_category : '';
      const accountGroup = accts[t.account_id] || 'credit';
      const res = classifyTransaction(rules, {
        rawMerchant: t.raw_merchant,
        amount: t.amount,
        originalCategory: t.original_category,
        accountGroup,
        accountId: t.account_id,
        notes: t.notes || '',
        rhType,
        personalConfig,
      });
      let catId = resolveValidCategory(validCategories, res.categoryId);
      if (res.txType === 'regular' && catId === 'other' && Number(t.amount) < 0 && accountGroup === 'credit') {
        const inherited = inheritRefundCategoryFromDb(db, {
          accountId: t.account_id,
          accountMask: t.account_mask,
          date: t.date,
          rawMerchant: t.raw_merchant,
          merchant: res.merchant,
          validCategories,
        });
        if (inherited) catId = inherited;
      }
      const curTags = safeParseJson(t.tags, []);
      const mergedTags = res.addedTags.length > 0 ? [...new Set([...curTags, ...res.addedTags])] : curTags;
      const r = upd.run(res.merchant, catId, res.txType, res.isRecurring, JSON.stringify(mergedTags), now, t.id);
      if (r.changes > 0) {
        changed++;
        if (res.txType === 'regular' && catId === 'other' && Number(t.amount) < 0 && accountGroup === 'credit') {
          unresolvedCreditRefunds.push({ txId: t.id, accountId: t.account_id, accountMask: t.account_mask, date: t.date, rawMerchant: t.raw_merchant, merchant: res.merchant });
        }
        // Detach reimbursements pointing to this tx if it stopped being a positive regular expense
        if (res.txType !== 'regular' || Number(t.amount) <= 0) {
          detachPointingTo.run(now, t.id);
        }
        // Detach this tx's own reimbursement link if it stopped being a valid income/refund reimbursement
        if (t.reimburses_tx_id && !(res.txType === 'income' || (res.txType !== 'investment' && Number(t.amount) < 0))) {
          detachSelf.run(now, t.id);
        }
      }
    }
    if (unresolvedCreditRefunds.length > 0) {
      const updRefundCat = db.prepare('UPDATE transactions SET category_id = ?, updated_at = ? WHERE id = ? AND reviewed = 0');
      for (const ref of unresolvedCreditRefunds) {
        const inherited = inheritRefundCategoryFromDb(db, { ...ref, validCategories });
        if (inherited) updRefundCat.run(inherited, now, ref.txId);
      }
    }
    detectAndUpsertRecurrings(db);
    return changed;
  });
}

function escapeMdCell(s) {
  return String(s ?? '').replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').trim();
}

/**
 * Generates comprehensive Notion-flavored Markdown summary for mobile & cross-device access,
 * including Net Worth, Cash Flow & Savings Rate, Alerts, Rollover Budgets, Goals, Investments, Recurrings status, Tags, and recent txs.
 */
export function buildNotionHubMarkdown(db, month = null) {
  const state = getDashboardState(db, month ? { month } : {});
  const s = state.summary;
  const targetMonth = state.selected_month;
  const fmt = (n) => `$${Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const topCats = state.category_budgets
    .filter(c => !c.is_hidden && (c.spent > 0 || c.effective_budget > 0))
    .sort((a, b) => b.spent - a.spent)
    .slice(0, 12);

  const recentTxs = state.transactions
    .filter(t => t.tx_type === 'regular')
    .slice(0, 20);

  const ytdRows = state.monthly_overview || [];
  const ytdSpent = round2(ytdRows.reduce((a, m) => a + m.spent, 0));
  const ytdIncome = round2(ytdRows.reduce((a, m) => a + m.income, 0));
  const ytdNet = round2(ytdIncome - ytdSpent);
  const ytdSavRate = ytdIncome > 0 ? round2((ytdNet / ytdIncome) * 100) : 0;
  const ytdTxCount = ytdRows.reduce((a, m) => a + m.tx_count, 0);

  const activeAlerts = (state.anomalies || []).filter(a => !a.dismissed).slice(0, 6);
  const goals = state.goals || [];
  const inv = state.investments;
  const tags = (state.tag_reports || []).slice(0, 8);

  const lines = [
    `> 🔄 Last synced on **${state.as_of}** from **ChatGPT.app Finances (Plaid)** + **Robinhood Trading MCP** via **Antigravity Copilot v2.0** (${ytdTxCount.toLocaleString('en-US')} deduped transactions).`,
    '',
    '## Net Worth Overview',
    '',
    '| Metric | Value |',
    '| :--- | ---: |',
    `| **Net Worth** | **${fmt(s.net_worth)}** |`,
    `| Cash (Checking & Savings) | ${fmt(s.cash_total)} |`,
    `| Investments & Retirement | ${fmt(s.investments_total)} |`,
    ...(s.manual_assets_total > 0 ? [`| Manual Assets (Real Estate / Vehicles / Other) | ${fmt(s.manual_assets_total)} |`] : []),
    `| Credit Card Debt | -${fmt(s.credit_total)} (${s.credit_utilization_pct}% util) |`,
    ...(s.loans_total > 0 ? [`| Loans & Mortgages | -${fmt(s.loans_total)} |`] : []),
    `| Experian Credit Score | ${s.credit_score?.score ?? 800} |`,
    `| Connected & Tracked Accounts | ${s.account_count} |`,
    '',
  ];

  if (activeAlerts.length > 0) {
    lines.push('## Active Alerts & Anomalies', '');
    for (const a of activeAlerts) {
      const icon = a.severity === 'high' ? '🔴' : '🟡';
      lines.push(`- ${icon} **${escapeMdCell(a.title)}** — ${escapeMdCell(a.detail)}`);
    }
    lines.push('');
  }

  lines.push(
    '## Multi-Month Cash Flow & Savings Rate',
    '',
    `- **Total Tracked Spending:** ${fmt(ytdSpent)} | **Total Income:** ${fmt(ytdIncome)} | **Net Cash Flow:** ${ytdNet >= 0 ? `+${fmt(ytdNet)}` : `-${fmt(Math.abs(ytdNet))}`} | **Avg Savings Rate:** ${ytdSavRate}%`,
    '',
    '| Month | Spending | Income | Net Cash Flow | Savings Rate | Txs |',
    '| :--- | ---: | ---: | ---: | ---: | ---: |',
    ...ytdRows.map(m => `| ${escapeMdCell(m.month)} | ${fmt(m.spent)} | ${fmt(m.income)} | ${m.net_cash_flow >= 0 ? `+${fmt(m.net_cash_flow)}` : `-${fmt(Math.abs(m.net_cash_flow))}`} | ${m.savings_rate_pct}% | ${m.tx_count} |`),
    '',
    `## Spending & Rollover Budgets (${escapeMdCell(targetMonth)})`,
    '',
    `- **Total Spending:** ${fmt(s.total_spent)} / ${fmt(s.total_budget)} base budget (${s.left_to_spend >= 0 ? `${fmt(s.left_to_spend)} left` : `${fmt(Math.abs(s.left_to_spend))} over`})`,
    `- **Tracked Income:** ${fmt(s.total_income)} | **Savings Rate:** ${s.savings_rate_pct}%`,
    `- **Pending Review (${escapeMdCell(targetMonth)}):** ${s.to_review_count} transactions`,
    '',
    '| Category | Group | Spent | Budget (w/ Rollover) | Rollover | Remaining |',
    '| :--- | :--- | ---: | ---: | ---: | ---: |',
    ...topCats.map(c => `| ${escapeMdCell(`${c.emoji} ${c.name}`)}${c.exclude_from_budget ? ' *(Excl)*' : ''} | ${escapeMdCell(c.parent_group)} | ${fmt(c.spent)} | ${fmt(c.effective_budget)} | ${c.rollover_enabled ? `${c.computed_rollover >= 0 ? '+' : ''}${fmt(c.computed_rollover)}` : '—'} | ${c.left >= 0 ? fmt(c.left) : `-${fmt(Math.abs(c.left))}`} |`),
    ''
  );

  if (inv && inv.total_value > 0) {
    const fmtSigned = (n) => `${Number(n || 0) >= 0 ? '+' : '-'}${fmt(Math.abs(Number(n || 0)))}`;
    const invBullets = [
      `- **Total Investments:** ${fmt(inv.total_value)} | **Open Unrealized P&L:** ${fmtSigned(inv.holdings_unrealized_pnl)} (${inv.holdings_unrealized_pnl_pct >= 0 ? '+' : ''}${inv.holdings_unrealized_pnl_pct}% on ${fmt(inv.holdings_cost_basis)} cost basis)`,
    ];
    if (inv.realized_pnl) {
      const rp = inv.realized_pnl;
      const actualStr = rp.actual_ytd_gain != null
        ? `**Robinhood Actual 2026 YTD (Mark-to-Market):** ${fmtSigned(rp.actual_ytd_gain)} | `
        : '';
      const recentStr = rp.recent_30d_gain != null
        ? ` | **Recent Closed (${escapeMdCell(rp.recent_window_label || '30d')}):** ${fmtSigned(rp.recent_30d_gain)}`
        : '';
      invBullets.push(
        `- ${actualStr}**Tax Realized P&L (YTD, incl. pre-2026 cost basis):** ${fmtSigned(rp.ytd_gain)}${rp.ytd_rate_pct != null ? ` (${rp.ytd_rate_pct >= 0 ? '+' : ''}${rp.ytd_rate_pct}%)` : ''}${recentStr}`
      );
    }
    const perf = inv.performance_series || [];
    if (perf.length >= 2) {
      const latestYr = perf[perf.length - 1]?.month?.slice(0, 4);
      const firstYrIdx = latestYr ? perf.findIndex(p => p.month.startsWith(latestYr)) : 0;
      const ytdBaseIdx = firstYrIdx > 0 ? firstYrIdx - 1 : 0;
      const ytdBase = perf[ytdBaseIdx];
      const lastPt = perf[perf.length - 1];
      const rel = (cur, base) => round2((((1 + cur / 100) / Math.max(0.01, 1 + base / 100)) - 1) * 100);
      const ytdPort = rel(lastPt.portfolio_pct, ytdBase.portfolio_pct);
      const ytdSpy = rel(lastPt.sp500_pct, ytdBase.sp500_pct);
      const m3Base = perf[Math.max(0, perf.length - 4)];
      const m3Port = rel(lastPt.portfolio_pct, m3Base.portfolio_pct);
      const m3Spy = rel(lastPt.sp500_pct, m3Base.sp500_pct);
      invBullets.push(
        `- **Holdings Backtest (static weights, not actual YTD):** YTD ${ytdPort >= 0 ? '+' : ''}${ytdPort}% vs SPY ${ytdSpy >= 0 ? '+' : ''}${ytdSpy}% · 3M ${m3Port >= 0 ? '+' : ''}${m3Port}% vs SPY ${m3Spy >= 0 ? '+' : ''}${m3Spy}% · ALL ${inv.portfolio_return_pct >= 0 ? '+' : ''}${inv.portfolio_return_pct}% vs SPY ${inv.sp500_return_pct >= 0 ? '+' : ''}${inv.sp500_return_pct}%`
      );
    }
    lines.push(
      '## Investments Panorama',
      '',
      ...invBullets,
      '',
      '| Asset Class | Value | Allocation |',
      '| :--- | ---: | ---: |',
      ...inv.allocation.map(a => `| ${escapeMdCell(a.label)} | ${fmt(a.value)} | ${a.pct}% |`),
      ''
    );
  }

  if (goals.length > 0) {
    lines.push(
      '## Savings Goals',
      '',
      '| Goal | Progress | Saved / Target | Target Date | Monthly Needed |',
      '| :--- | ---: | ---: | :--- | ---: |',
      ...goals.map(g => `| ${escapeMdCell(`${g.emoji} ${g.name}`)} | ${g.pct}% | ${fmt(g.current_amount)} / ${fmt(g.target_amount)} | ${escapeMdCell(g.target_date || '—')} | ${fmt(g.required_monthly)}/mo |`),
      ''
    );
  }

  lines.push(
    `## Recurring Bills (${escapeMdCell(state.pace_month)} Status)`,
    '',
    '| Merchant | Status | Frequency | Expected | Due Date |',
    '| :--- | :--- | :--- | ---: | :--- |',
    ...state.recurrings.slice(0, 18).map(r => {
      const badge = r.month_status === 'paid' ? '✅ Paid' : r.month_status === 'overdue' ? '⚠️ Overdue' : r.month_status === 'skipped' ? '⏭️ Skipped' : r.month_status === 'not_due' ? '📅 Not Due' : '🕒 Upcoming';
      return `| ${escapeMdCell(r.merchant)} | ${badge} | ${escapeMdCell(r.frequency)} | ${fmt(r.expected_amount)} | ${escapeMdCell(r.due_date_in_month || r.next_due_date || '-')} |`;
    }),
    ''
  );

  if (tags.length > 0) {
    lines.push(
      '## Tags Summary',
      '',
      '| Tag | Transactions | Gross Spend | Reimbursed | Net Spend |',
      '| :--- | ---: | ---: | ---: | ---: |',
      ...tags.map(t => `| #${escapeMdCell(t.tag)} | ${t.tx_count} | ${fmt(t.gross_spent)} | -${fmt(t.reimbursed)} | **${fmt(t.net_spent)}** |`),
      ''
    );
  }

  lines.push(
    `## Recent Spending Transactions (${escapeMdCell(targetMonth)})`,
    '',
    '| Date | Merchant | Category | Account | Net Amount | Notes |',
    '| :--- | :--- | :--- | :--- | ---: | :--- |',
    ...recentTxs.map(t => {
      const reimbNote = t.reimbursed_total > 0 ? ` (reimb -${fmt(t.reimbursed_total)})` : '';
      const noteText = escapeMdCell((t.notes || '').slice(0, 48));
      const catLabel = escapeMdCell(`${t.category?.emoji || ''} ${t.category?.name || t.category_id}`);
      const acctLabel = escapeMdCell(`${t.account_name || ''} ${t.account_mask ? `••${t.account_mask}` : ''}`);
      return `| ${escapeMdCell(t.date)} | ${escapeMdCell(t.merchant)}${t.pending ? ' *(Pending)*' : ''} | ${catLabel} | ${acctLabel} | ${fmt(t.net_amount ?? t.amount)}${reimbNote} | ${noteText} |`;
    }),
    '',
    '## Quick Drop Inbox (Paste JSON from Mobile ChatGPT / Muse)',
    '',
    'Paste any incremental JSON block below from ChatGPT or Muse and ask Antigravity to sync from Notion:',
    '',
    '```json',
    '{"inbox_status": "empty", "hint": "Replace with ChatGPT Finances export JSON to sync into AGY Copilot"}',
    '```',
  );

  return lines.join('\n');
}
