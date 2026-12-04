import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { uid, round2, getTodayIso, safeParseJson, withTransaction } from './db.mjs';

const execFileAsync = promisify(execFile);

const VENDOR_ALIASES = {
  amazon: ['amazon', 'amzn', 'prime video'],
  wholefoods: ['whole foods'],
  apple: ['apple', 'itunes', 'app store', 'icloud'],
  costco: ['costco'],
  target: ['target'],
  venmo: ['venmo'],
  walmart: ['walmart'],
  paypal: ['paypal'],
};

const SUBSTRING_SAFE_ALIASES = new Set(['amazon', 'amzn', 'prime video', 'whole foods', 'costco', 'venmo', 'walmart', 'paypal']);
const MONTH_MAP = {
  jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
  jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12',
};

function escapeRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function aliasMatchesText(haystack, alias) {
  if (!alias) return false;
  const a = String(alias).toLowerCase().trim();
  if (!a) return false;
  if (SUBSTRING_SAFE_ALIASES.has(a)) {
    return haystack.includes(a);
  }
  // Word-boundary match for short/ambiguous vendor names (e.g. "apple" must NOT match "Applebee's")
  return new RegExp(`(?:^|[^a-z0-9])${escapeRegex(a)}(?:$|[^a-z0-9])`, 'i').test(haystack);
}

export function suggestItemCategory(itemName, vendor = '') {
  const s = `${itemName || ''} ${vendor || ''}`.toLowerCase();
  if (/\b(diapers?|pampers|huggies|wipes?|formula|baby|kids?|toys?|lego|school|backpacks?|crayons?|children|carter'?s?|strollers?|books?|workbooks?)\b/.test(s)) return 'kids_education';
  if (/\b(coffee|tea|snacks?|organic|milk|eggs?|fruits?|grocer(?:y|ies)|rice|noodles?|sauces?|water|produce|beef|chicken|cereal|bread|yogurt)\b/.test(s)) return 'groceries';
  if (/\b(vitamins?|medicine|ibuprofen|band-?aids?|bandages?|thermometer|allergy|supplements?|toothpaste|sunscreen|shampoo|health|pharmacy)\b/.test(s)) return 'health_wellness';
  if (/\b(icloud|apple one|apple tv|prime|netflix|spotify|disney|subscriptions?|memberships?)\b/.test(s)) return 'subscriptions';
  if (/\b(dinner|lunch|brunch|sushi|pizza|ramen|boba|drinks?|bar|restaurants?|food|split dinner)\b/.test(s)) return 'dining';
  if (/\b(flights?|hotels?|airbnb|ski|luggage|uber|lyft|parking|gas|fuel)\b/.test(s)) return 'travel';
  if (/\b(gifts?|birthday|presents?|flowers?|donations?|charity)\b/.test(s)) return 'gifts_donations';
  if (/\b(detergents?|paper towels?|trash bags?|cleaners?|soap|batter(?:y|ies)|light bulbs?|filters?|home|kitchen|towels?)\b/.test(s)) return 'services';
  return 'shopping';
}

export function detectVendor(text) {
  const low = String(text || '').toLowerCase();
  for (const [vendor, aliases] of Object.entries(VENDOR_ALIASES)) {
    if (aliases.some(a => aliasMatchesText(low, a))) {
      return vendor.charAt(0).toUpperCase() + vendor.slice(1);
    }
  }
  return 'Merchant';
}

export function parseLooseDate(str, fallback = getTodayIso()) {
  if (!str) return fallback;
  const s = String(str);
  const iso = s.match(/\b(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const mdy = s.match(/\b(\d{1,2})\/(\d{1,2})\/(20\d{2}|\d{2})\b/);
  if (mdy) {
    const yr = mdy[3].length === 2 ? `20${mdy[3]}` : mdy[3];
    const mm = Number(mdy[1]);
    const dd = Number(mdy[2]);
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
      return `${yr}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
    }
  }
  // Month-first: "Nov 18, 2026"
  const named = s.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2}),?\s+(20\d{2})\b/i);
  if (named) {
    const mm = MONTH_MAP[named[1].slice(0, 3).toLowerCase()];
    const dd = Number(named[2]);
    if (mm && dd >= 1 && dd <= 31) return `${named[3]}-${mm}-${String(dd).padStart(2, '0')}`;
  }
  // Day-first RFC 2822: "18 Nov 2026" or "Wed, 18 Nov 2026 14:20:00 -0600"
  const dmy = s.match(/\b(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(20\d{2})\b/i);
  if (dmy) {
    const mm = MONTH_MAP[dmy[2].slice(0, 3).toLowerCase()];
    const dd = Number(dmy[1]);
    if (mm && dd >= 1 && dd <= 31) return `${dmy[3]}-${mm}-${String(dd).padStart(2, '0')}`;
  }
  return fallback;
}

/**
 * Parse raw order receipt email/text (Amazon, Apple, Costco, Target, Venmo) into structured receipt object.
 */
export function parseReceiptText(rawText, hints = {}) {
  const text = String(rawText || '').trim();
  if (!text) return null;

  const vendor = hints.vendor || detectVendor(text);
  const orderIdMatch =
    text.match(/Order\s*(?:#|Number|No\.?|ID)\s*:?\s*([A-Z0-9-]*\d[A-Z0-9-]{4,24})/i) ||
    text.match(/Order\s*:\s*([A-Z0-9-]*\d[A-Z0-9-]{4,24})/i) ||
    text.match(/Receipt\s*(?:#|ID|No\.?)\s*:?\s*([A-Z0-9-]*\d[A-Z0-9-]{4,24})/i) ||
    text.match(/Payment\s*ID\s*:?\s*([A-Z0-9-]*\d[A-Z0-9-]{4,24})/i);
  const orderId = hints.order_id || orderIdMatch?.[1] || '';

  const orderDate = hints.order_date || parseLooseDate(text, getTodayIso());

  // Extract total amount (prioritize explicit Grand/Order Total over generic \bTotal\b so "Subtotal:" NEVER steals the match;
  // supports both decimal "$48.50" and whole-dollar labeled totals like Venmo "$40")
  const totalMatch =
    text.match(/\b(?:Order Total|Grand Total|Total Charged|Total Paid|Amount Paid|Total for this order|You paid[^$\n]{0,40})\s*:?\s*\$\s*([0-9,]+(?:\.\d{2})?)\b/i) ||
    text.match(/\b(?:Order Total|Grand Total|Total Charged|Total Paid|Amount Paid|Total for this order)\s*:?\s*\$?\s*([0-9,]+\.\d{2})\b/i) ||
    text.match(/(?:^|\n)\s*Total\s*:?\s*\$\s*([0-9,]+(?:\.\d{2})?)\b/im) ||
    text.match(/(?:^|\n)\s*Total\s*:?\s*\$?\s*([0-9,]+\.\d{2})\b/im) ||
    text.match(/\bTotal\s*:\s*\$\s*([0-9,]+(?:\.\d{2})?)\b/i) ||
    text.match(/\bTotal\s*:\s*\$?\s*([0-9,]+\.\d{2})\b/i) ||
    text.match(/\$\s*([0-9,]+\.\d{2})\b/) ||
    text.match(/\$\s*([0-9,]+)\b/);
  let totalAmount = hints.total_amount != null
    ? round2(Number(hints.total_amount))
    : totalMatch
      ? round2(Number(totalMatch[1].replace(/,/g, '')))
      : 0;

  // Parse line items: supports BOTH single-line ("2x Item Name - $19.99") AND multi-line ("Item Name\n$19.99" or "Item Name\nQty: 2\n$19.99")
  const items = [];
  const skipLineRe = /\b(subtotal|sub-total|shipping|handling|tax|estimated tax|grand total|order total|total charged|total paid|amount paid|amount charged|you paid|you charged|paid to|payment to|discount|coupon|rewards|gift card|payment method|visa|mastercard|amex|ending in|order\s*#|order number|placed on|delivered|shipped to|sold by|return window|tracking)\b/i;
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    if (skipLineRe.test(line)) continue;

    // 1. Single-line item: "[2x ]Item Name - $19.99"
    const m = line.match(/^(?:(\d+)\s*[x×]\s*)?(.{3,100}?)\s*(?:[-–—:|]\s*|\s{2,}|\s+)\$\s*([0-9,]+\.\d{2})\b/);
    if (m) {
      const qty = m[1] ? Math.max(1, Number(m[1])) : 1;
      const name = m[2].replace(/^[-•*]\s*/, '').replace(/\s+/g, ' ').trim();
      const price = round2(Number(m[3].replace(/,/g, '')));
      if (name.length >= 2 && price > 0) {
        items.push({
          name,
          quantity: qty,
          price,
          suggested_category: suggestItemCategory(name, vendor),
        });
      }
      continue;
    }

    // 2. Multi-line item: title line without '$', followed within 1-2 lines by standalone "$19.99" (optionally preceded by "Qty: 2")
    if (!line.includes('$') && line.length >= 4 && line.length <= 120 && !/^qty\b/i.test(line) && !/^\d{4}-\d{2}-\d{2}/.test(line) && !/^(date|from|to|subject)\s*:/i.test(line)) {
      const next1 = lines[idx + 1] || '';
      const next2 = lines[idx + 2] || '';
      let qty = 1;
      let priceMatch = next1.match(/^(?:(?:qty|quantity)\s*[:.]?\s*(\d+)\s*[-–—|]?\s*)?\$\s*([0-9,]+\.\d{2})$/i);
      let advance = 1;
      if (!priceMatch && /^(?:qty|quantity)\s*[:.]?\s*(\d+)$/i.test(next1)) {
        qty = Math.max(1, Number(next1.match(/(\d+)/)[1]));
        priceMatch = next2.match(/^\$\s*([0-9,]+\.\d{2})$/);
        advance = 2;
      }
      if (priceMatch) {
        if (advance === 1 && priceMatch[1]) qty = Math.max(1, Number(priceMatch[1]));
        const priceStr = advance === 1 ? priceMatch[2] : priceMatch[1];
        const price = round2(Number(priceStr.replace(/,/g, '')));
        const name = line.replace(/^[-•*]\s*/, '').replace(/\s+/g, ' ').trim();
        if (name.length >= 3 && price > 0) {
          items.push({
            name,
            quantity: qty,
            price,
            suggested_category: suggestItemCategory(name, vendor),
          });
          idx += advance;
        }
      }
    }
  }

  // Venmo memo extraction if no itemized lines found
  if (items.length === 0 && vendor.toLowerCase() === 'venmo') {
    const memoMatch =
      text.match(/(?:Note|Memo|For|Message)\s*:\s*(.+)/i) ||
      text.match(/paid\s+([A-Z][a-zA-Z\s]{1,35}?)\s+\$?[0-9,.]+\s+(?:for|—|-)\s+(.+)/i);
    if (memoMatch) {
      const memo = (memoMatch[2] || memoMatch[1] || '').trim().slice(0, 100);
      if (memo && totalAmount > 0) {
        items.push({
          name: memo,
          quantity: 1,
          price: totalAmount,
          suggested_category: suggestItemCategory(memo, vendor),
        });
      }
    }
  }

  if (totalAmount <= 0 && items.length > 0) {
    totalAmount = round2(computeReceiptItemAmounts(items, 0).reduce((s, a) => s + a, 0));
  }

  const summary = buildReceiptSummary(vendor, orderId, items, hints.email_subject || '');

  return {
    vendor,
    order_id: orderId,
    order_date: orderDate,
    total_amount: totalAmount,
    items,
    summary,
    source: hints.source || 'manual',
    email_id: hints.email_id || null,
    email_subject: hints.email_subject || null,
    raw_text: text.slice(0, 4000),
  };
}

export function buildReceiptSummary(vendor, orderId, items, fallbackSubject = '') {
  const prefix = orderId ? `[${vendor} #${orderId}]` : `[${vendor}]`;
  if (Array.isArray(items) && items.length > 0) {
    const parts = items.slice(0, 4).map(it => {
      const q = Number(it.quantity || 1) > 1 ? `${it.quantity}× ` : '';
      return `${q}${it.name} ($${Number(it.price || 0).toFixed(2)})`;
    });
    const extra = items.length > 4 ? ` +${items.length - 4} more` : '';
    return `${prefix} ${parts.join(', ')}${extra}`;
  }
  return fallbackSubject ? `${prefix} ${fallbackSubject.slice(0, 100)}` : `${prefix} Order receipt`;
}

function vendorMatchesMerchant(vendor, merchant, rawMerchant) {
  const v = String(vendor || '').toLowerCase().trim();
  const hay = `${merchant || ''} ${rawMerchant || ''}`.toLowerCase();
  const aliases = VENDOR_ALIASES[v] || [v];
  return aliases.some(a => aliasMatchesText(hay, a));
}

function dayDiff(d1, d2) {
  const t1 = Date.parse(`${String(d1).slice(0, 10)}T00:00:00Z`);
  const t2 = Date.parse(`${String(d2).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(t1) || Number.isNaN(t2)) return 999;
  return Math.abs((t1 - t2) / 86400000);
}

/**
 * Compute effective line totals for receipt items, multiplying price * quantity when
 * unit prices are supplied while avoiding double-multiplication when line items already
 * store extended totals (e.g., sum(price) ~= order_total).
 */
function computeReceiptItemAmounts(items, referenceTotal = 0) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const hasMultiQty = items.some(it => Number(it.quantity || 1) > 1);
  if (!hasMultiQty) {
    return items.map(it => round2(Math.max(0, Number(it.price || 0))));
  }
  const sumUnit = items.reduce((s, it) => s + Math.max(0, Number(it.price || 0)), 0);
  const sumExtended = items.reduce((s, it) => s + Math.max(0, Number(it.price || 0)) * Math.max(1, Number(it.quantity || 1)), 0);
  const ref = Number(referenceTotal || 0);

  let useExtended = true;
  if (ref > 0) {
    // If sum(price) is already close to referenceTotal while sum(price * qty) overshoots,
    // item prices are already extended line totals — do not double-multiply.
    const diffUnit = Math.abs(sumUnit - ref);
    const diffExt = Math.abs(sumExtended - ref);
    if (diffUnit <= diffExt) {
      useExtended = false;
    }
  }
  return items.map(it => {
    const qty = Math.max(1, Number(it.quantity || 1));
    const p = Math.max(0, Number(it.price || 0));
    return round2(useExtended ? p * qty : p);
  });
}

function appendReceiptNote(existingNotes, summary) {
  const cur = String(existingNotes || '').trim();
  if (!summary) return cur;
  if (cur.includes(summary)) return cur;
  return cur ? `${cur} | ${summary}` : summary;
}

function stripReceiptNote(existingNotes, summary, vendor = '', orderId = '') {
  const cur = String(existingNotes || '').trim();
  if (!cur) return '';
  const parts = cur.split(/\s*\|\s*/).map(p => p.trim()).filter(Boolean);
  const prefix = orderId ? `[${vendor} #${orderId}]` : (vendor ? `[${vendor}]` : '');
  const trimmedSummary = String(summary || '').trim();
  const filtered = parts.filter(p => {
    if (trimmedSummary && p === trimmedSummary) return false;
    if (prefix && p.startsWith(prefix)) return false;
    return true;
  });
  let result = filtered.join(' | ').trim();
  if (result === cur && trimmedSummary && cur.includes(trimmedSummary)) {
    result = cur
      .replace(trimmedSummary, '')
      .replace(/\s*\|\s*\|\s*/g, ' | ')
      .replace(/^\s*\|\s*|\s*\|\s*$/g, '')
      .trim();
  }
  return result;
}

/**
 * Import one or multiple order receipts (JSON object/array OR raw receipt text) and auto-match them.
 */
export function importOrderReceipts(db, { content, receipts, source = 'manual', auto_match = true }) {
  const now = new Date().toISOString();
  let parsedList = [];

  if (Array.isArray(receipts)) {
    parsedList = receipts;
  } else if (typeof content === 'string' && content.trim()) {
    const trimmed = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        const j = JSON.parse(trimmed);
        parsedList = Array.isArray(j) ? j : Array.isArray(j.receipts) ? j.receipts : [j];
      } catch {
        const r = parseReceiptText(trimmed, { source });
        if (r) parsedList = [r];
      }
    } else {
      // Split multiple receipts separated by `---`
      const chunks = trimmed.split(/\n---+\n/).map(c => c.trim()).filter(Boolean);
      for (const ch of chunks) {
        const r = parseReceiptText(ch, { source });
        if (r && r.total_amount > 0) parsedList.push(r);
      }
    }
  }

  const ins = db.prepare(`
    INSERT INTO order_receipts (
      id, vendor, order_id, order_date, total_amount, items_json, summary,
      source, email_id, email_subject, status, raw_text, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unmatched', ?, ?, ?)
  `);

  const insertedIds = [];
  let deduped = 0;

  for (const item of parsedList) {
    const vendor = String(item.vendor || detectVendor(item.summary || item.email_subject || item.raw_text || '')).trim();
    const orderId = String(item.order_id || '').trim();
    const orderDate = parseLooseDate(item.order_date || item.date, getTodayIso());
    const items = Array.isArray(item.items)
      ? item.items.map(it => ({
          name: String(it.name || it.title || 'Item').trim(),
          quantity: Number(it.quantity || 1),
          price: round2(Number(it.price || it.amount || 0)),
          suggested_category: it.suggested_category || suggestItemCategory(it.name || it.title, vendor),
        }))
      : [];
    const totalAmount = round2(
      Number(item.total_amount ?? item.total ?? computeReceiptItemAmounts(items, 0).reduce((s, a) => s + a, 0))
    );
    if (totalAmount <= 0) continue;

    // Dedupe by email_id or (vendor + order_id + total_amount)
    if (item.email_id) {
      const dup = db.prepare('SELECT id FROM order_receipts WHERE email_id = ?').get(item.email_id);
      if (dup) { deduped++; continue; }
    }
    if (orderId) {
      const dup = db.prepare('SELECT id FROM order_receipts WHERE lower(vendor) = lower(?) AND order_id = ? AND ABS(total_amount - ?) <= 0.02').get(vendor, orderId, totalAmount);
      if (dup) { deduped++; continue; }
    }

    const summary = item.summary || buildReceiptSummary(vendor, orderId, items, item.email_subject || '');
    const id = uid('rcpt');
    ins.run(
      id,
      vendor,
      orderId,
      orderDate,
      totalAmount,
      JSON.stringify(items),
      summary,
      item.source || source,
      item.email_id || null,
      item.email_subject || null,
      String(item.raw_text || '').slice(0, 4000),
      now,
      now
    );
    insertedIds.push(id);
  }

  const matchResult = auto_match ? matchOrderReceipts(db) : { matched: 0, links: [] };
  return {
    ok: true,
    inserted: insertedIds.length,
    deduped,
    matched: matchResult.matched,
    links: matchResult.links,
  };
}

/**
 * Fuzzy-match unmatched order receipts against transactions (±5 days, amount within $0.05, vendor match).
 */
export function matchOrderReceipts(db, { dayWindow = 5, amountTolerance = 0.05 } = {}) {
  return withTransaction(db, () => {
    const now = new Date().toISOString();
    const unmatched = db.prepare("SELECT * FROM order_receipts WHERE status != 'matched' OR matched_tx_id IS NULL ORDER BY order_date DESC").all();
    const candidateTxs = db.prepare(`
      SELECT t.* FROM transactions t
      WHERE t.excluded = 0 AND t.tx_type = 'regular' AND t.amount > 0
        AND (t.receipt_id IS NULL OR t.receipt_id = '')
        AND NOT EXISTS (SELECT 1 FROM accounts ha WHERE ha.id = t.account_id AND ha.is_hidden = 1)
      ORDER BY t.date DESC
    `).all();

    const usedTxIds = new Set();
    const links = [];

    for (const r of unmatched) {
      let best = null;
      let bestScore = -1;

      for (const tx of candidateTxs) {
        if (usedTxIds.has(tx.id)) continue;
        const amtDiff = Math.abs(Number(tx.amount) - Number(r.total_amount));
        if (amtDiff > amountTolerance) continue;
        const dDiff = dayDiff(r.order_date, tx.date);
        if (dDiff > dayWindow) continue;
        const vMatch = vendorMatchesMerchant(r.vendor, tx.merchant, tx.raw_merchant);
        if (!vMatch) continue;

        const score = round2(1.0 - (amtDiff * 2) - (dDiff * 0.08));
        if (score > bestScore) {
          bestScore = score;
          best = tx;
        }
      }

      if (best) {
        usedTxIds.add(best.id);
        const nextNotes = appendReceiptNote(best.notes, r.summary);
        db.prepare('UPDATE order_receipts SET matched_tx_id = ?, match_confidence = ?, status = ?, updated_at = ? WHERE id = ?')
          .run(best.id, Math.max(0.5, bestScore), 'matched', now, r.id);
        db.prepare('UPDATE transactions SET receipt_id = ?, notes = ?, updated_at = ? WHERE id = ?')
          .run(r.id, nextNotes, now, best.id);
        links.push({ receipt_id: r.id, tx_id: best.id, vendor: r.vendor, amount: r.total_amount, confidence: Math.max(0.5, bestScore) });
      }
    }

    return { ok: true, matched: links.length, links };
  });
}

/**
 * Manually link a receipt to a specific transaction (atomically clearing any stale links & notes on both sides).
 */
export function linkReceiptToTransaction(db, { receipt_id, tx_id }) {
  return withTransaction(db, () => {
    const r = db.prepare('SELECT * FROM order_receipts WHERE id = ?').get(receipt_id);
    const tx = db.prepare('SELECT * FROM transactions WHERE id = ?').get(tx_id);
    if (!r) throw new Error(`Receipt not found: ${receipt_id}`);
    if (!tx) throw new Error(`Transaction not found: ${tx_id}`);
    const now = new Date().toISOString();

    // Clear any prior transaction linked to this receipt and strip its [Vendor #Order] tag from notes
    const priorTxs = db.prepare('SELECT id, notes FROM transactions WHERE receipt_id = ? AND id != ?').all(receipt_id, tx_id);
    const updTxClear = db.prepare('UPDATE transactions SET receipt_id = NULL, notes = ?, updated_at = ? WHERE id = ?');
    for (const pt of priorTxs) {
      const cleaned = stripReceiptNote(pt.notes, r.summary, r.vendor, r.order_id);
      updTxClear.run(cleaned, now, pt.id);
    }

    // Clear any prior receipt linked to the target transaction and strip its stale tag from target tx & any sibling rows
    const priorReceipts = db.prepare('SELECT id, vendor, order_id, summary FROM order_receipts WHERE matched_tx_id = ? AND id != ?').all(tx_id, receipt_id);
    let baseNotes = tx.notes || '';
    for (const pr of priorReceipts) {
      baseNotes = stripReceiptNote(baseNotes, pr.summary, pr.vendor, pr.order_id);
      const staleSiblings = db.prepare('SELECT id, notes FROM transactions WHERE receipt_id = ? AND id != ?').all(pr.id, tx_id);
      for (const st of staleSiblings) {
        updTxClear.run(stripReceiptNote(st.notes, pr.summary, pr.vendor, pr.order_id), now, st.id);
      }
    }
    db.prepare("UPDATE order_receipts SET matched_tx_id = NULL, match_confidence = 0, status = 'unmatched', updated_at = ? WHERE matched_tx_id = ? AND id != ?")
      .run(now, tx_id, receipt_id);

    const nextNotes = appendReceiptNote(baseNotes, r.summary);
    db.prepare("UPDATE order_receipts SET matched_tx_id = ?, match_confidence = 1.0, status = 'matched', updated_at = ? WHERE id = ?")
      .run(tx_id, now, receipt_id);
    db.prepare('UPDATE transactions SET receipt_id = ?, notes = ?, updated_at = ? WHERE id = ?')
      .run(receipt_id, nextNotes, now, tx_id);
    return { ok: true, receipt_id, tx_id };
  });
}

export function deleteOrderReceipt(db, { id }) {
  return withTransaction(db, () => {
    const r = db.prepare('SELECT * FROM order_receipts WHERE id = ?').get(id);
    const now = new Date().toISOString();
    if (r) {
      const linkedTxs = db.prepare('SELECT id, notes FROM transactions WHERE receipt_id = ? OR id = ?').all(id, r.matched_tx_id || '');
      const updTxClear = db.prepare('UPDATE transactions SET receipt_id = NULL, notes = ?, updated_at = ? WHERE id = ?');
      for (const lt of linkedTxs) {
        const cleaned = stripReceiptNote(lt.notes, r.summary, r.vendor, r.order_id);
        updTxClear.run(cleaned, now, lt.id);
      }
    }
    db.prepare('DELETE FROM order_receipts WHERE id = ?').run(id);
    return { ok: true, id };
  });
}

/**
 * Convert a receipt's line items into exact-sum split payloads for splitTransaction (distributing tax/shipping proportionally).
 */
export function buildSplitsFromReceipt(db, { receipt_id, tx_id, syncLink = true }) {
  let r = receipt_id
    ? db.prepare('SELECT * FROM order_receipts WHERE id = ?').get(receipt_id)
    : db.prepare('SELECT * FROM order_receipts WHERE matched_tx_id = ?').get(tx_id);
  if (!r && tx_id) {
    const txRef = db.prepare('SELECT receipt_id FROM transactions WHERE id = ?').get(tx_id);
    if (txRef?.receipt_id) {
      r = db.prepare('SELECT * FROM order_receipts WHERE id = ?').get(txRef.receipt_id);
    }
  }
  if (!r) throw new Error('No matched receipt found for this transaction');

  const targetTxId = tx_id || r.matched_tx_id;
  const tx = db.prepare('SELECT * FROM transactions WHERE id = ?').get(targetTxId);
  if (!tx) throw new Error(`Transaction not found: ${targetTxId}`);
  if (tx.split_parent_id) {
    throw new Error('Cannot split a transaction that is already a split child (unsplit parent first)');
  }
  if (tx.excluded) {
    throw new Error(`Transaction ${tx.id} is excluded or already split`);
  }
  const existingChild = db.prepare('SELECT 1 FROM transactions WHERE split_parent_id = ? LIMIT 1').get(tx.id);
  if (existingChild) {
    throw new Error(`Transaction ${tx.id} has already been split`);
  }

  const items = safeParseJson(r.items_json, []).filter(it => Number(it.price || 0) > 0);
  if (items.length < 2) {
    throw new Error('Receipt needs at least 2 priced line items to split transaction');
  }

  const validCats = new Set(db.prepare('SELECT id FROM categories').all().map(c => c.id));
  const targetTotal = round2(Number(tx.amount));
  const targetCents = Math.round(targetTotal * 100);
  if (targetCents < items.length) {
    throw new Error(`Cannot split $${targetTotal.toFixed(2)} across ${items.length} items (minimum $0.01 per split)`);
  }

  // Use order total as reference when deciding unit-price * qty vs already-extended line prices
  const referenceTotal = Number(r.total_amount || 0) > 0 ? Number(r.total_amount) : targetTotal;
  const itemAmounts = computeReceiptItemAmounts(items, referenceTotal);
  const rawSum = itemAmounts.reduce((s, a) => s + a, 0);
  if (rawSum <= 0) throw new Error('Receipt line items have invalid prices');

  // Compute exact integer-cent legs clamped to >= 1 cent ($0.01), adjusting the largest leg so sum === targetCents
  const legCents = itemAmounts.map(amt => Math.max(1, Math.round((amt / rawSum) * targetCents)));
  let diff = targetCents - legCents.reduce((s, c) => s + c, 0);
  while (diff !== 0) {
    if (diff > 0) {
      let maxIdx = 0;
      for (let i = 1; i < legCents.length; i++) {
        if (legCents[i] > legCents[maxIdx]) maxIdx = i;
      }
      legCents[maxIdx] += diff;
      diff = 0;
    } else {
      let maxIdx = -1;
      for (let i = 0; i < legCents.length; i++) {
        if (legCents[i] > 1 && (maxIdx < 0 || legCents[i] > legCents[maxIdx])) {
          maxIdx = i;
        }
      }
      if (maxIdx < 0) break;
      const take = Math.min(-diff, legCents[maxIdx] - 1);
      legCents[maxIdx] -= take;
      diff += take;
    }
  }

  const splits = items.map((it, i) => {
    const amt = round2(legCents[i] / 100);
    const suggested = it.suggested_category || suggestItemCategory(it.name, r.vendor);
    const categoryId = validCats.has(suggested) ? suggested : 'other';
    return {
      amount: amt,
      category_id: categoryId,
      merchant: `${r.vendor}: ${String(it.name).slice(0, 48)}`,
      notes: `${r.vendor}${r.order_id ? ` #${r.order_id}` : ''} · ${Number(it.quantity || 1) > 1 ? `${it.quantity}× ` : ''}${it.name}`,
    };
  });

  if (syncLink && (r.matched_tx_id !== tx.id || tx.receipt_id !== r.id)) {
    linkReceiptToTransaction(db, { receipt_id: r.id, tx_id: tx.id });
  }

  return { tx_id: tx.id, receipt_id: r.id, splits };
}

function decodeBase64Url(str) {
  if (!str) return '';
  try {
    const norm = String(str).replace(/-/g, '+').replace(/_/g, '/');
    return Buffer.from(norm, 'base64').toString('utf8');
  } catch {
    return '';
  }
}

function stripHtmlBasic(html) {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<(?:br|\/p|\/div|\/tr|\/li|\/h[1-6])[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&#36;/g, '$')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractBodyFromGmailPayload(payload) {
  if (!payload) return '';
  const mime = String(payload.mimeType || '').toLowerCase();
  if (payload.body?.data) {
    const decoded = decodeBase64Url(payload.body.data);
    return mime.includes('html') ? stripHtmlBasic(decoded) : decoded;
  }
  if (Array.isArray(payload.parts)) {
    const plain = payload.parts.find(p => String(p.mimeType || '').toLowerCase() === 'text/plain' && p.body?.data);
    if (plain) return decodeBase64Url(plain.body.data);
    for (const part of payload.parts) {
      const nested = extractBodyFromGmailPayload(part);
      if (nested) return nested;
    }
  }
  return '';
}

export function normalizeGmailMessage(m) {
  // Handle both flat CLI JSON objects AND raw Gmail REST API message payloads (payload.headers + base64 parts)
  const headers = Array.isArray(m?.payload?.headers) ? m.payload.headers : [];
  const getHdr = (name) => headers.find(h => String(h.name || '').toLowerCase() === name)?.value || '';
  const subject = m.subject || m.Subject || getHdr('subject') || '';
  const from = m.from || m.From || getHdr('from') || '';
  const date = m.date || m.Date || getHdr('date') || '';
  const body =
    m.body ||
    m.Body ||
    m.text ||
    extractBodyFromGmailPayload(m.payload) ||
    m.snippet ||
    m.Snippet ||
    '';
  return { id: m.id || m.ID || m.messageId || null, subject, from, date, body };
}

export function parsePlainGmailReadOutput(stdout) {
  const text = String(stdout || '').trim();
  if (!text) return [];
  // Only split on true message boundaries (Message ID / === Message / divider immediately followed by email headers),
  // NEVER on bare === dividers inside an email body!
  let splitter;
  if (/^(?:(?:={3,}|-{3,})\s*(?:Message\b[^\n]*\n|\r?\n(?=(?:Message[-\s]*ID|From|Subject|Date)\s*:))|Message[-\s]*ID\s*:)/im.test(text)) {
    splitter = /(?=^(?:(?:={3,}|-{3,})\s*(?:Message\b[^\n]*\n|\r?\n(?=(?:Message[-\s]*ID|From|Subject|Date)\s*:))|Message[-\s]*ID\s*:))/im;
  } else {
    splitter = /(?=^From:\s)/m;
  }
  const blocks = text
    .split(splitter)
    .map(b => b.trim())
    .filter(b => b.length > 20 && (/\b(?:From|Subject|Date|Message[-\s]*ID)\s*:/i.test(b) || /\$\s*\d/.test(b)));
  return blocks.map(blk => {
    const id = blk.match(/(?:Message[-\s]*ID|ID)\s*:\s*([^\s\n]+)/i)?.[1] || null;
    const from = blk.match(/^From\s*:\s*(.+)$/im)?.[1]?.trim() || '';
    const subject = blk.match(/^Subject\s*:\s*(.+)$/im)?.[1]?.trim() || '';
    const date = blk.match(/^Date\s*:\s*(.+)$/im)?.[1]?.trim() || '';
    return { id, from, subject, date, body: blk };
  });
}

/**
 * Optional Gmail CLI integration (non-blocking async execFile): searches Gmail for recent Amazon/Apple/Costco/Target/Venmo receipts.
 */
export async function fetchGmailReceipts(db, { days = 30, max = 15, query = null } = {}) {
  const clampedDays = Math.min(365, Math.max(1, Math.trunc(Number(days) || 30)));
  const clampedMax = Math.min(100, Math.max(1, Math.trunc(Number(max) || 15)));
  const q = query
    ? String(query).trim()
    : `(from:auto-confirm@amazon.com OR from:order-update@amazon.com OR from:venmo@venmo.com OR from:no_reply@email.apple.com OR from:orders@oe.target.com OR from:costco) newer_than:${clampedDays}d`;

  let stdout = '';
  try {
    const res = await execFileAsync('gmail', ['readonly', 'read', '--max', String(clampedMax), '--', q], {
      encoding: 'utf8',
      timeout: 20000,
      maxBuffer: 8 * 1024 * 1024,
    });
    stdout = String(res.stdout || '');
  } catch (err) {
    const isMissing = err?.code === 'ENOENT';
    const errText = isMissing
      ? 'gmail CLI is not installed or not available on the MCP server PATH'
      : String(err?.stderr || err?.stdout || err?.message || 'gmail CLI unavailable').trim();
    return {
      ok: false,
      gmail_available: false,
      error: errText,
      hint: isMissing
        ? 'The standalone MCP server does not have the agent gmail CLI on PATH. Use "Ask AGY to Scan Gmail" in Antigravity chat (which runs gmail readonly read and imports via import_order_receipts), or paste receipt email text / JSON directly into the Receipt Matcher.'
        : 'Run inside Antigravity chat with Gmail signed in, or paste receipt email text / JSON directly into the Receipt Matcher.',
    };
  }

  const out = stdout.trim();
  let messages = [];
  if (out.startsWith('{') || out.startsWith('[')) {
    try {
      const parsed = JSON.parse(out);
      const rawArr = Array.isArray(parsed) ? parsed : (parsed.messages || parsed.threads || []);
      messages = rawArr.map(normalizeGmailMessage);
    } catch {
      messages = parsePlainGmailReadOutput(out);
    }
  } else {
    messages = parsePlainGmailReadOutput(out);
  }

  const receipts = [];
  for (const m of messages) {
    const vendor = detectVendor(`${m.from} ${m.subject} ${m.body}`);
    // Pass null fallback so parseReceiptText falls back to parsing the date from the email body before defaulting to today
    const parsed = parseReceiptText(`${m.subject}\n${m.body}`, {
      vendor,
      order_date: parseLooseDate(m.date, null),
      source: 'gmail',
      email_id: m.id || null,
      email_subject: m.subject,
    });
    if (parsed && parsed.total_amount > 0) receipts.push(parsed);
  }

  const res = importOrderReceipts(db, { receipts, source: 'gmail', auto_match: true });
  return {
    ...res,
    gmail_available: true,
    emails_scanned: messages.length,
  };
}
