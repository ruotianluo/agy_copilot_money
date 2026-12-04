import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { getDashboardState, queryTransactions, getTodayIso, getDataDir, daysInYearMonth, subtractDays, round2 } from './db.mjs';

const execFileAsync = promisify(execFile);
const ISO_DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const YM_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const EMAIL_RE = /^[^\s@<>,"';-][^\s@<>,"';]*@[^\s@<>,"';]+\.[^\s@<>,"';]+$/;

function fmtUsd(n) {
  const num = Number(n || 0);
  const sign = num < 0 ? '-' : '';
  return `${sign}$${Math.abs(num).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeMdCell(s) {
  return String(s ?? '').replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').trim();
}

/**
 * Generate a rich Weekly or Monthly Financial Digest (structured data + Markdown + clean inline-CSS HTML email).
 */
export function generateDigest(db, { type = 'weekly', month = null, asOf = getTodayIso(), saveToDisk = false } = {}) {
  const safeType = type === 'monthly' ? 'monthly' : 'weekly';
  const safeAsOf = ISO_DATE_RE.test(String(asOf || '')) ? String(asOf) : getTodayIso();
  const isWeekly = safeType === 'weekly';

  const validMonth = month && YM_RE.test(String(month)) ? String(month) : null;
  const targetMonth = validMonth || safeAsOf.slice(0, 7);
  // Anchor weekly 7-day window to the selected historical month's end date when a historical month is requested
  const monthEndDate = `${targetMonth}-${String(daysInYearMonth(targetMonth)).padStart(2, '0')}`;
  const anchorDate = validMonth && validMonth !== safeAsOf.slice(0, 7)
    ? (monthEndDate < safeAsOf ? monthEndDate : safeAsOf)
    : safeAsOf;
  const startDate = isWeekly ? subtractDays(anchorDate, 6) : null;

  // Compute full monthly dashboard state ONCE (used directly for monthly digest and for budgets/alerts/recurrings/goals in weekly digest)
  const monthState = getDashboardState(db, { month: targetMonth, asOf: anchorDate });
  const ms = monthState.summary;
  const periodLabel = isWeekly ? `Weekly Digest (${startDate} → ${anchorDate})` : `Monthly Digest (${targetMonth})`;

  let s = ms;
  let topCategories;
  let topCharges;

  if (isWeekly) {
    // Query only the 7-day window directly from SQLite instead of recomputing getDashboardState twice
    const weekTxs = queryTransactions(db, {
      start_date: startDate,
      end_date: anchorDate,
      as_of: anchorDate,
      unlimited: true,
    }).transactions;

    const excludedBudgetCatIds = new Set(
      monthState.category_budgets.filter(c => c.exclude_from_budget || c.is_hidden).map(c => c.id)
    );
    const effectiveSpendOf = (t) => {
      if (t.tx_type !== 'regular') return 0;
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

    let weekSpent = 0;
    let weekIncome = 0;
    const weekCatSpend = {};
    for (const t of weekTxs) {
      if (t.tx_type === 'regular') {
        const sp = effectiveSpendOf(t);
        const cid = t.category_id || 'other';
        weekCatSpend[cid] = (weekCatSpend[cid] || 0) + sp;
        if (!excludedBudgetCatIds.has(cid)) weekSpent += sp;
      } else if (t.tx_type === 'income') {
        weekIncome += effectiveIncomeOf(t);
      }
    }
    weekSpent = round2(weekSpent);
    weekIncome = round2(weekIncome);
    const weekNet = round2(weekIncome - weekSpent);
    const weekSavingsRate = weekIncome > 0
      ? round2((weekNet / weekIncome) * 100)
      : (weekSpent > 0 ? -100 : 0);

    s = {
      total_spent: weekSpent,
      total_income: weekIncome,
      net_cash_flow: weekNet,
      savings_rate_pct: weekSavingsRate,
      total_budget: ms.total_budget,
      left_to_spend: round2(ms.total_budget - weekSpent),
    };

    topCategories = monthState.category_budgets
      .filter(c => !c.is_hidden && round2(weekCatSpend[c.id] || 0) > 0)
      .map(c => ({ ...c, spent: round2(weekCatSpend[c.id] || 0) }))
      .sort((a, b) => b.spent - a.spent)
      .slice(0, 6);

    topCharges = weekTxs
      .filter(t => t.tx_type === 'regular' && (t.net_amount ?? t.amount) > 0)
      .sort((a, b) => (b.net_amount ?? b.amount) - (a.net_amount ?? a.amount))
      .slice(0, 8);
  } else {
    topCategories = monthState.category_budgets
      .filter(c => !c.is_hidden && c.spent > 0)
      .sort((a, b) => b.spent - a.spent)
      .slice(0, 6);

    topCharges = monthState.transactions
      .filter(t => t.tx_type === 'regular' && (t.net_amount ?? t.amount) > 0)
      .sort((a, b) => (b.net_amount ?? b.amount) - (a.net_amount ?? a.amount))
      .slice(0, 8);
  }

  const activeAlerts = (monthState.anomalies || []).filter(a => !a.dismissed);
  const upcomingBills = (monthState.recurrings || [])
    .filter(r => r.month_status === 'upcoming' || r.month_status === 'overdue')
    .slice(0, 8);
  const goals = monthState.goals || [];

  const monthlyBudgetDisplay = s.total_effective_budget ?? s.total_budget;
  const mdLines = [
    `# Copilot Money · ${periodLabel}`,
    '',
    `> Generated on **${anchorDate}** · Net Worth **${fmtUsd(ms.net_worth)}** · ${ms.to_review_count} transactions waiting for review.`,
    '',
    '## Key Numbers',
    '',
    `- **Period Spending:** ${fmtUsd(s.total_spent)}${isWeekly ? ` (Month-to-date: ${fmtUsd(ms.total_spent)} / ${fmtUsd(ms.total_effective_budget ?? ms.total_budget)} budget)` : ` / ${fmtUsd(monthlyBudgetDisplay)} budget (${s.left_to_spend >= 0 ? `${fmtUsd(s.left_to_spend)} left` : `${fmtUsd(Math.abs(s.left_to_spend))} over`})`}`,
    `- **Tracked Income:** ${fmtUsd(s.total_income)}`,
    `- **Net Cash Flow:** ${s.net_cash_flow >= 0 ? '+' : ''}${fmtUsd(s.net_cash_flow)} (Savings Rate: **${s.savings_rate_pct}%**)`,
    `- **Net Worth:** ${fmtUsd(ms.net_worth)} (Cash ${fmtUsd(ms.cash_total)} · Investments ${fmtUsd(ms.investments_total)} · Debt -${fmtUsd(ms.credit_total + ms.loans_total)})`,
    '',
  ];

  if (activeAlerts.length > 0) {
    mdLines.push(`## Proactive Alerts (${activeAlerts.length})`, '');
    for (const a of activeAlerts.slice(0, 8)) {
      mdLines.push(`- ${a.severity === 'high' ? '🔴' : '🟡'} **${escapeMdCell(a.title)}** — ${escapeMdCell(a.detail)}`);
    }
    mdLines.push('');
  } else {
    mdLines.push('## Proactive Alerts', '', '- ✅ No budget overspends, unusual charges, or price hikes detected.', '');
  }

  if (topCategories.length > 0) {
    mdLines.push('## Top Spending Categories', '', '| Category | Spent | Monthly Budget | Status |', '| :--- | ---: | ---: | :--- |');
    for (const c of topCategories) {
      const mCat = monthState.category_budgets.find(x => x.id === c.id) || c;
      mdLines.push(`| ${escapeMdCell(`${c.emoji} ${c.name}`)} | ${fmtUsd(c.spent)} | ${fmtUsd(mCat.effective_budget)} | ${mCat.status === 'over' ? 'Over' : mCat.status === 'warning' ? 'Near Limit' : 'On Track'} |`);
    }
    mdLines.push('');
  }

  if (topCharges.length > 0) {
    mdLines.push('## Largest Charges', '', '| Date | Merchant | Category | Amount |', '| :--- | :--- | :--- | ---: |');
    for (const t of topCharges) {
      mdLines.push(`| ${escapeMdCell(t.date)} | ${escapeMdCell(t.merchant)} | ${escapeMdCell(`${t.category?.emoji || ''} ${t.category?.name || t.category_id}`)} | ${fmtUsd(t.net_amount ?? t.amount)} |`);
    }
    mdLines.push('');
  }

  if (upcomingBills.length > 0) {
    mdLines.push('## Upcoming & Overdue Bills', '', '| Bill | Due Date | Expected | Status |', '| :--- | :--- | ---: | :--- |');
    for (const r of upcomingBills) {
      mdLines.push(`| ${escapeMdCell(r.merchant)} | ${escapeMdCell(r.due_date_in_month || r.next_due_date)} | ${fmtUsd(r.expected_amount)} | ${r.month_status === 'overdue' ? '⚠️ Overdue' : '🕒 Upcoming'} |`);
    }
    mdLines.push('');
  }

  if (goals.length > 0) {
    mdLines.push('## Savings Goals', '', '| Goal | Saved / Target | Progress | Monthly Needed |', '| :--- | ---: | ---: | ---: |');
    for (const g of goals) {
      mdLines.push(`| ${escapeMdCell(`${g.emoji} ${g.name}`)} | ${fmtUsd(g.current_amount)} / ${fmtUsd(g.target_amount)} | ${g.pct}% | ${fmtUsd(g.required_monthly)}/mo |`);
    }
    mdLines.push('');
  }

  const markdown = mdLines.join('\n');

  const html = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>${escapeHtml(periodLabel)}</title></head>
<body style="margin:0;padding:24px;background:#0b1120;color:#e2e8f0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <div style="max-width:640px;margin:0 auto;background:#111827;border:1px solid #1f2937;border-radius:16px;padding:24px;">
    <div style="font-size:12px;color:#38bdf8;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;">Copilot Money · AGY Ledger</div>
    <h1 style="margin:6px 0 4px;font-size:22px;color:#f8fafc;">${escapeHtml(periodLabel)}</h1>
    <div style="font-size:13px;color:#94a3b8;margin-bottom:18px;">As of ${escapeHtml(anchorDate)} · Net Worth ${escapeHtml(fmtUsd(ms.net_worth))}</div>

    <table width="100%" cellpadding="10" cellspacing="0" style="border-collapse:separate;border-spacing:8px;margin:0 -8px 18px;">
      <tr>
        <td style="background:#1e293b;border-radius:10px;width:33%;">
          <div style="font-size:11px;color:#94a3b8;">SPENT</div>
          <div style="font-size:18px;font-weight:700;color:#f8fafc;">${escapeHtml(fmtUsd(s.total_spent))}</div>
        </td>
        <td style="background:#1e293b;border-radius:10px;width:33%;">
          <div style="font-size:11px;color:#94a3b8;">INCOME</div>
          <div style="font-size:18px;font-weight:700;color:#38bdf8;">${escapeHtml(fmtUsd(s.total_income))}</div>
        </td>
        <td style="background:#1e293b;border-radius:10px;width:33%;">
          <div style="font-size:11px;color:#94a3b8;">SAVINGS RATE</div>
          <div style="font-size:18px;font-weight:700;color:${s.savings_rate_pct >= 0 ? '#10b981' : '#f43f5e'};">${s.savings_rate_pct}%</div>
        </td>
      </tr>
    </table>

    ${activeAlerts.length > 0 ? `
    <h2 style="font-size:15px;margin:16px 0 8px;color:#fbbf24;">Proactive Alerts (${activeAlerts.length})</h2>
    <ul style="margin:0 0 16px;padding-left:18px;font-size:13px;line-height:1.6;">
      ${activeAlerts.slice(0, 6).map(a => `<li><strong>${escapeHtml(a.title)}</strong>: ${escapeHtml(a.detail)}</li>`).join('')}
    </ul>` : ''}

    <h2 style="font-size:15px;margin:16px 0 8px;color:#f8fafc;">Top Categories</h2>
    <table width="100%" cellpadding="8" cellspacing="0" style="border-collapse:collapse;font-size:13px;">
      <thead><tr style="border-bottom:1px solid #334155;color:#94a3b8;text-align:left;"><th>Category</th><th style="text-align:right;">Spent</th></tr></thead>
      <tbody>
        ${topCategories.map(c => `<tr style="border-bottom:1px solid #1e293b;"><td>${escapeHtml(c.emoji)} ${escapeHtml(c.name)}</td><td style="text-align:right;font-weight:600;">${escapeHtml(fmtUsd(c.spent))}</td></tr>`).join('')}
      </tbody>
    </table>

    ${upcomingBills.length > 0 ? `
    <h2 style="font-size:15px;margin:18px 0 8px;color:#f8fafc;">Upcoming &amp; Overdue Bills</h2>
    <table width="100%" cellpadding="8" cellspacing="0" style="border-collapse:collapse;font-size:13px;">
      <tbody>
        ${upcomingBills.map(r => `<tr style="border-bottom:1px solid #1e293b;"><td>${escapeHtml(r.merchant)}</td><td style="color:#94a3b8;">${escapeHtml(r.due_date_in_month || r.next_due_date)}</td><td style="text-align:right;font-weight:600;">${escapeHtml(fmtUsd(r.expected_amount))}</td></tr>`).join('')}
      </tbody>
    </table>` : ''}
  </div>
</body>
</html>`;

  let savedPaths = null;
  if (saveToDisk) {
    const reportsDir = path.join(getDataDir(), 'reports');
    fs.mkdirSync(reportsDir, { recursive: true });
    const safeBase = path.basename(`digest_${safeType}_${anchorDate}`).replace(/[^a-zA-Z0-9_-]/g, '_');
    const mdPath = path.join(reportsDir, `${safeBase}.md`);
    const htmlPath = path.join(reportsDir, `${safeBase}.html`);
    fs.writeFileSync(mdPath, markdown, 'utf8');
    fs.writeFileSync(htmlPath, html, 'utf8');
    savedPaths = { markdown_path: mdPath, html_path: htmlPath };
  }

  return {
    ok: true,
    type: safeType,
    period_label: periodLabel,
    as_of: anchorDate,
    alerts_count: activeAlerts.length,
    summary: {
      total_spent: round2(s.total_spent),
      total_income: round2(s.total_income),
      net_cash_flow: round2(s.net_cash_flow),
      savings_rate_pct: s.savings_rate_pct,
      net_worth: round2(ms.net_worth),
    },
    markdown,
    html,
    saved_paths: savedPaths,
  };
}

/**
 * Safely create a Gmail Draft containing the inline-CSS HTML digest via `gmail mutate create-draft --html` (non-blocking async execFile, private 0600 temp file).
 */
export async function createDigestGmailDraft(db, { to, type = 'weekly', month = null, asOf = getTodayIso() }) {
  const recipient = String(to || '').trim();
  if (!recipient) throw new Error('Recipient email address (to) is required');
  if (!EMAIL_RE.test(recipient)) {
    throw new Error(`Invalid recipient email address: "${recipient}"`);
  }

  const digest = generateDigest(db, { type, month, asOf, saveToDisk: true });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy_digest_'));
  const tmpFile = path.join(tmpDir, 'digest.html');
  fs.writeFileSync(tmpFile, digest.html, { encoding: 'utf8', mode: 0o600 });

  try {
    const { stdout } = await execFileAsync(
      'gmail',
      ['mutate', 'create-draft', '--to', recipient, '--subject', `Copilot Money ${digest.period_label}`, '--html', '--body-file', tmpFile],
      { encoding: 'utf8', timeout: 15000, maxBuffer: 4 * 1024 * 1024 }
    );
    return {
      ok: true,
      draft_created: true,
      output: String(stdout || '').trim(),
      saved_paths: digest.saved_paths,
    };
  } catch (err) {
    const isMissing = err?.code === 'ENOENT';
    return {
      ok: false,
      gmail_available: !isMissing,
      saved_paths: digest.saved_paths,
      error: isMissing
        ? 'gmail CLI is not installed or not available on the MCP server PATH'
        : String(err?.stderr || err?.stdout || err?.message || 'gmail CLI failed').trim(),
    };
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}
