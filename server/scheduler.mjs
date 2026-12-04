import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { getMeta, setMeta, uid, getTodayIso, getDataDir, DEFAULT_DB_PATH, PROJECT_ROOT } from './db.mjs';
import {
  ingestChatGPTJson,
  ingestRobinhoodSnapshot,
  isMarketHistoricalsPayload,
  ingestMarketHistoricals,
  recordAccountHistorySnapshot,
  recordNetWorthSnapshot,
  detectAndUpsertRecurrings,
} from './ingest.mjs';
import { matchOrderReceipts } from './receipts.mjs';
import { generateDigest, createDigestGmailDraft } from './insights.mjs';

const execFileAsync = promisify(execFile);

export const LAUNCH_AGENT_LABEL = 'com.agy.copilot.autosync';
export const DEFAULT_PLIST_PATH = path.join(os.homedir(), 'Library', 'LaunchAgents', `${LAUNCH_AGENT_LABEL}.plist`);
export const VALID_FREQUENCIES = new Set(['hourly', 'every_6h', 'daily', 'weekly', 'manual']);
export const VALID_DIGEST_FREQUENCIES = new Set(['weekly', 'monthly', 'off']);
export const VALID_DIGEST_DAYS = new Set(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
const EMAIL_RE = /^[^\s@<>,"';-][^\s@<>,"';]*@[^\s@<>,"';]+\.[^\s@<>,"';]+$/;

export const DEFAULT_AUTO_SYNC_CONFIG = {
  enabled: false,
  frequency: 'daily', // 'hourly' | 'every_6h' | 'daily' | 'weekly' | 'manual'
  time_of_day: '08:30',
  digest_frequency: 'weekly', // 'weekly' | 'monthly' | 'off'
  digest_day: 'Sun',
  digest_email: '',
  auto_send_digest: true,
  auto_match_receipts: true,
  last_run_at: null,
  last_run_status: null,
  last_digest_period: null,
};

const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function getIsoWeekKey(isoDate) {
  const m = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (Number.isNaN(d.getTime())) return null;
  const dayNum = d.getUTCDay() || 7; // Mon=1 .. Sun=7
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function getIsoWeekdayName(isoDate) {
  const m = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (Number.isNaN(d.getTime())) return null;
  return WEEKDAY_NAMES[d.getUTCDay()];
}

export function getDigestPeriodKey(asOf, digestType = 'weekly') {
  const iso = String(asOf || getTodayIso()).slice(0, 10);
  if (digestType === 'monthly') {
    return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso.slice(0, 7) : null;
  }
  return getIsoWeekKey(iso);
}

function escapeXml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

async function runLaunchctl(args) {
  try {
    const { stdout, stderr } = await execFileAsync('launchctl', args, {
      encoding: 'utf8',
      timeout: 10000,
    });
    return { ok: true, stdout: String(stdout || ''), stderr: String(stderr || '') };
  } catch (err) {
    return {
      ok: false,
      stdout: String(err?.stdout || ''),
      stderr: String(err?.stderr || err?.message || 'launchctl failed'),
    };
  }
}

export function getAutoSyncConfig(db) {
  return {
    ...DEFAULT_AUTO_SYNC_CONFIG,
    ...(getMeta(db, 'auto_sync_config', {}) || {}),
  };
}

export function updateAutoSyncConfig(db, patch = {}) {
  const current = getAutoSyncConfig(db);
  if (patch.frequency !== undefined && patch.frequency !== '') {
    const f = String(patch.frequency).trim();
    if (!VALID_FREQUENCIES.has(f)) {
      throw new Error(`Invalid frequency "${f}". Expected one of: hourly, every_6h, daily, weekly, manual`);
    }
  }
  if (patch.digest_frequency !== undefined && patch.digest_frequency !== '') {
    const df = String(patch.digest_frequency).trim();
    if (!VALID_DIGEST_FREQUENCIES.has(df)) {
      throw new Error(`Invalid digest_frequency "${df}". Expected one of: weekly, monthly, off`);
    }
  }
  if (patch.digest_day !== undefined && patch.digest_day !== '') {
    const dd = String(patch.digest_day).trim();
    if (!VALID_DIGEST_DAYS.has(dd)) {
      throw new Error(`Invalid digest_day "${dd}". Expected one of: Sun, Mon, Tue, Wed, Thu, Fri, Sat`);
    }
  }
  const next = {
    ...current,
    ...(patch.enabled !== undefined ? { enabled: Boolean(patch.enabled) } : {}),
    ...(patch.frequency ? { frequency: String(patch.frequency).trim() } : {}),
    ...(patch.time_of_day ? { time_of_day: String(patch.time_of_day).trim() } : {}),
    ...(patch.digest_frequency ? { digest_frequency: String(patch.digest_frequency).trim() } : {}),
    ...(patch.digest_day ? { digest_day: String(patch.digest_day).trim() } : {}),
    ...(patch.digest_email !== undefined ? { digest_email: String(patch.digest_email || '').trim() } : {}),
    ...(patch.auto_send_digest !== undefined ? { auto_send_digest: Boolean(patch.auto_send_digest) } : {}),
    ...(patch.auto_match_receipts !== undefined ? { auto_match_receipts: Boolean(patch.auto_match_receipts) } : {}),
    ...(patch.last_run_at !== undefined ? { last_run_at: patch.last_run_at } : {}),
    ...(patch.last_run_status !== undefined ? { last_run_status: patch.last_run_status } : {}),
    ...(patch.last_digest_period !== undefined
      ? { last_digest_period: patch.last_digest_period ? String(patch.last_digest_period).trim() : null }
      : {}),
  };
  setMeta(db, 'auto_sync_config', next);
  return next;
}

export function buildLaunchAgentPlist(config = DEFAULT_AUTO_SYNC_CONFIG) {
  const freq = String(config.frequency || 'daily').trim();
  if (!VALID_FREQUENCIES.has(freq)) {
    throw new Error(`Invalid frequency "${freq}". Expected one of: hourly, every_6h, daily, weekly, manual`);
  }
  const [hourStr, minStr] = String(config.time_of_day || '08:30').split(':');
  const parsedHour = hourStr !== undefined && hourStr !== '' ? Number(hourStr) : NaN;
  const parsedMin = minStr !== undefined && minStr !== '' ? Number(minStr) : NaN;
  const hour = Math.max(0, Math.min(23, Number.isFinite(parsedHour) ? Math.trunc(parsedHour) : 8));
  const minute = Math.max(0, Math.min(59, Number.isFinite(parsedMin) ? Math.trunc(parsedMin) : 30));
  const nodeBin = process.execPath || '/usr/local/bin/node';
  const cliScript = path.join(PROJECT_ROOT, 'server', 'cli.mjs');
  const dataDir = getDataDir();
  const logDir = path.join(dataDir, 'logs');
  const targetDb = config.db_path || process.env.AGY_COPILOT_DB || DEFAULT_DB_PATH;
  const defaultPath = '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin';

  let scheduleXml = `  <key>StartCalendarInterval</key>
  <dict>
    <key>Hour</key><integer>${hour}</integer>
    <key>Minute</key><integer>${minute}</integer>
  </dict>`;

  if (freq === 'hourly') {
    scheduleXml = `  <key>StartInterval</key>
  <integer>3600</integer>`;
  } else if (freq === 'every_6h') {
    scheduleXml = `  <key>StartInterval</key>
  <integer>21600</integer>`;
  } else if (freq === 'weekly') {
    const weekdayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    const wd = weekdayMap[config.digest_day] ?? 0;
    scheduleXml = `  <key>StartCalendarInterval</key>
  <dict>
    <key>Weekday</key><integer>${wd}</integer>
    <key>Hour</key><integer>${hour}</integer>
    <key>Minute</key><integer>${minute}</integer>
  </dict>`;
  } else if (freq === 'manual') {
    scheduleXml = '';
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${escapeXml(LAUNCH_AGENT_LABEL)}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${escapeXml(nodeBin)}</string>
    <string>${escapeXml(cliScript)}</string>
    <string>auto-run</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${escapeXml(PROJECT_ROOT)}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${escapeXml(defaultPath)}</string>
    <key>AGY_COPILOT_DB</key>
    <string>${escapeXml(targetDb)}</string>
    <key>AGY_COPILOT_DATA_DIR</key>
    <string>${escapeXml(dataDir)}</string>
  </dict>
${scheduleXml ? `${scheduleXml}\n` : ''}  <key>StandardOutPath</key>
  <string>${escapeXml(path.join(logDir, 'autosync.log'))}</string>
  <key>StandardErrorPath</key>
  <string>${escapeXml(path.join(logDir, 'autosync.err.log'))}</string>
  <key>RunAtLoad</key>
  <false/>
</dict>
</plist>
`;
}

export async function getLaunchAgentStatus(plistPath = DEFAULT_PLIST_PATH) {
  const plistExists = fs.existsSync(plistPath);
  const isDefaultPlist = path.resolve(plistPath) === path.resolve(DEFAULT_PLIST_PATH);
  let loaded = false;
  let launchctlChecked = false;
  if (isDefaultPlist && process.platform === 'darwin' && typeof process.getuid === 'function') {
    launchctlChecked = true;
    const r = await runLaunchctl(['print', `gui/${process.getuid()}/${LAUNCH_AGENT_LABEL}`]);
    loaded = r.ok;
  }
  return {
    label: LAUNCH_AGENT_LABEL,
    plist_path: plistPath,
    installed: plistExists && (!launchctlChecked || loaded),
    plist_exists: plistExists,
    loaded,
  };
}

export async function installLaunchAgent(db, { plistPath = DEFAULT_PLIST_PATH, skipLaunchctl = false } = {}) {
  const prevConfig = getAutoSyncConfig(db);
  if (prevConfig.frequency === 'manual') {
    const uninst = await uninstallLaunchAgent(db, { plistPath, skipLaunchctl });
    return {
      ok: true,
      installed: false,
      skipped: true,
      plist_path: plistPath,
      launchctl_ok: true,
      launchctl_msg: 'skipped (manual frequency)',
      config: uninst.config,
    };
  }
  const plist = buildLaunchAgentPlist({ ...prevConfig, enabled: true });
  fs.mkdirSync(path.dirname(plistPath), { recursive: true });
  fs.mkdirSync(path.join(getDataDir(), 'logs'), { recursive: true });
  fs.writeFileSync(plistPath, plist, 'utf8');

  let launchctlOk = true;
  let launchctlMsg = 'skipped';
  if (!skipLaunchctl && process.platform === 'darwin') {
    const uidNum = typeof process.getuid === 'function' ? process.getuid() : null;
    if (uidNum !== null) {
      await runLaunchctl(['bootout', `gui/${uidNum}`, plistPath]);
      const rBoot = await runLaunchctl(['bootstrap', `gui/${uidNum}`, plistPath]);
      if (rBoot.ok) {
        launchctlOk = true;
        launchctlMsg = (rBoot.stdout || 'bootstrapped').trim();
      } else {
        await runLaunchctl(['unload', plistPath]);
        const rLoad = await runLaunchctl(['load', plistPath]);
        launchctlOk = rLoad.ok;
        launchctlMsg = (rLoad.stderr || rLoad.stdout || rBoot.stderr || 'load failed').trim();
      }
    } else {
      await runLaunchctl(['unload', plistPath]);
      const r = await runLaunchctl(['load', plistPath]);
      launchctlOk = r.ok;
      launchctlMsg = (r.stderr || r.stdout || 'loaded').trim();
    }

    if (!launchctlOk) {
      try { fs.unlinkSync(plistPath); } catch { /* ignore */ }
      updateAutoSyncConfig(db, { enabled: false });
      throw new Error(`Failed to register LaunchAgent with launchctl: ${launchctlMsg}`);
    }
  }

  const config = updateAutoSyncConfig(db, { enabled: true });
  return {
    ok: true,
    installed: true,
    plist_path: plistPath,
    launchctl_ok: launchctlOk,
    launchctl_msg: launchctlMsg,
    config,
  };
}

export async function uninstallLaunchAgent(db, { plistPath = DEFAULT_PLIST_PATH, skipLaunchctl = false } = {}) {
  const config = updateAutoSyncConfig(db, { enabled: false });
  const plistExists = fs.existsSync(plistPath);
  const isDefaultPlist = path.resolve(plistPath) === path.resolve(DEFAULT_PLIST_PATH);
  if (!skipLaunchctl && process.platform === 'darwin' && (plistExists || isDefaultPlist)) {
    const uidNum = typeof process.getuid === 'function' ? process.getuid() : null;
    if (uidNum !== null) {
      if (plistExists) {
        await runLaunchctl(['bootout', `gui/${uidNum}`, plistPath]);
      } else if (isDefaultPlist) {
        await runLaunchctl(['bootout', `gui/${uidNum}/${LAUNCH_AGENT_LABEL}`]);
      }
    }
    if (plistExists) {
      await runLaunchctl(['unload', plistPath]);
    }
  }
  if (plistExists) {
    fs.unlinkSync(plistPath);
  }
  return { ok: true, installed: false, plist_path: plistPath, config };
}

/**
 * Execute a scheduled background sync pass:
 * 1. Scans inbox directory (default <DATA_DIR>/inbox) for new JSON drops and archives them to processed/ or failed/
 * 2. Records today's account balance & net worth snapshots and refreshes recurring detection
 * 3. Runs receipt fuzzy-matching if enabled
 * 4. Generates digest report to disk if enabled
 * 5. Logs sync_runs audit entry & updates last_run_at
 */
function payloadHasAccounts(raw) {
  return Boolean(
    (Array.isArray(raw?.accounts) && raw.accounts.length > 0) ||
    (Array.isArray(raw?.brokerage_accounts) && raw.brokerage_accounts.length > 0) ||
    (Array.isArray(raw?.bank_accounts) && raw.bank_accounts.length > 0) ||
    raw?.credit_account
  );
}

function isRobinhoodInboxPayload(raw, filename = '') {
  if (isMarketHistoricalsPayload(raw, filename)) return false;
  return Boolean(
    raw?.source === 'robinhood-trading-mcp' ||
    raw?.brokerage_accounts ||
    raw?.credit_transactions ||
    raw?.banking_transactions
  );
}

function payloadSortRank(raw, filename = '') {
  if (isMarketHistoricalsPayload(raw, filename)) return 4;
  const hasAccts = payloadHasAccounts(raw);
  const isRh = isRobinhoodInboxPayload(raw, filename);
  if (hasAccts && !isRh) return 0; // ChatGPT / Plaid accounts first
  if (hasAccts && isRh) return 1;  // Robinhood accounts & holdings second
  if (!isRh) return 2;             // ChatGPT tx-only historical files
  return 3;                        // Robinhood tx-only historical files
}

export function runScheduledSync(
  db,
  {
    importsInboxDir = path.join(getDataDir(), 'inbox'),
    saveDigest = true,
    asOf = getTodayIso(),
    createDraft = saveDigest,
    allowOsExec = true,
    forceDigestDraft = false,
  } = {}
) {
  const now = new Date().toISOString();
  const tsSlug = now.replace(/[:.]/g, '-');
  const config = getAutoSyncConfig(db);
  let filesIngested = 0;
  let filesFailed = 0;
  let txsInserted = 0;
  let txsDeduped = 0;
  const errors = [];

  if (importsInboxDir && fs.existsSync(importsInboxDir)) {
    const files = fs.readdirSync(importsInboxDir)
      .filter(f => f.endsWith('.json'))
      .filter(f => {
        try { return fs.statSync(path.join(importsInboxDir, f)).isFile(); } catch { return false; }
      })
      .sort();

    const parsedQueue = [];
    for (const f of files) {
      const filePath = path.join(importsInboxDir, f);
      try {
        const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        parsedQueue.push({ f, filePath, raw, rank: payloadSortRank(raw, f) });
      } catch (err) {
        filesFailed++;
        const msg = String(err?.message || err);
        errors.push({ file: f, error: msg });
        console.error(`[agy-copilot] Inbox file failed (${f}): ${msg}`);
        try {
          const failedDir = path.join(importsInboxDir, 'failed');
          fs.mkdirSync(failedDir, { recursive: true });
          fs.renameSync(filePath, path.join(failedDir, `${tsSlug}_${path.basename(f)}`));
        } catch (mvErr) {
          console.error(`[agy-copilot] Failed to archive bad inbox file (${f}):`, mvErr);
        }
      }
    }

    parsedQueue.sort((a, b) => a.rank - b.rank || a.f.localeCompare(b.f));

    for (const { f, filePath, raw } of parsedQueue) {
      try {
        const res = isMarketHistoricalsPayload(raw, f)
          ? ingestMarketHistoricals(db, raw)
          : isRobinhoodInboxPayload(raw, f)
            ? ingestRobinhoodSnapshot(db, raw)
            : ingestChatGPTJson(db, raw);
        filesIngested++;
        txsInserted += Number(res.inserted || 0);
        txsDeduped += Number(res.deduped || 0);

        const processedDir = path.join(importsInboxDir, 'processed');
        fs.mkdirSync(processedDir, { recursive: true });
        fs.renameSync(filePath, path.join(processedDir, `${tsSlug}_${path.basename(f)}`));
      } catch (err) {
        filesFailed++;
        const msg = String(err?.message || err);
        errors.push({ file: f, error: msg });
        console.error(`[agy-copilot] Inbox file failed (${f}): ${msg}`);
        try {
          const failedDir = path.join(importsInboxDir, 'failed');
          fs.mkdirSync(failedDir, { recursive: true });
          fs.renameSync(filePath, path.join(failedDir, `${tsSlug}_${path.basename(f)}`));
        } catch (mvErr) {
          console.error(`[agy-copilot] Failed to archive bad inbox file (${f}):`, mvErr);
        }
      }
    }
  }

  const activeAccts = db.prepare('SELECT id, balance FROM accounts WHERE is_hidden = 0').all();
  for (const a of activeAccts) {
    recordAccountHistorySnapshot(db, a.id, asOf, a.balance, 'auto-sync');
  }
  recordNetWorthSnapshot(db, asOf, 'auto-sync');
  detectAndUpsertRecurrings(db);

  let receiptsMatched = 0;
  if (config.auto_match_receipts) {
    const m = matchOrderReceipts(db);
    receiptsMatched = m.matched;
  }

  let digestResult = null;
  let draftPromise = null;
  let digestDraftQueued = false;
  let digestDraftSkippedReason = null;
  const digestEmail = String(config.digest_email || '').trim();
  const digestType = config.digest_frequency === 'monthly' ? 'monthly' : 'weekly';
  const digestPeriod = config.digest_frequency !== 'off' ? getDigestPeriodKey(asOf, digestType) : null;
  let nextLastDigestPeriod = config.last_digest_period || null;

  if (config.digest_frequency !== 'off') {
    digestResult = generateDigest(db, {
      type: digestType,
      asOf,
      saveToDisk: saveDigest,
    });
    const wantsDraft = Boolean(createDraft && config.auto_send_digest !== false && digestEmail && EMAIL_RE.test(digestEmail));
    if (wantsDraft) {
      if (!allowOsExec) {
        digestDraftSkippedReason = 'os_exec_disabled';
      } else {
        const asOfWeekday = getIsoWeekdayName(asOf);
        const dayMatches = digestType === 'monthly' || !config.digest_day || asOfWeekday === config.digest_day;
        const alreadySentThisPeriod = Boolean(digestPeriod && config.last_digest_period === digestPeriod);
        if (!forceDigestDraft && !dayMatches) {
          digestDraftSkippedReason = `not_digest_day:${asOfWeekday || 'unknown'}!=${config.digest_day}`;
        } else if (!forceDigestDraft && alreadySentThisPeriod) {
          digestDraftSkippedReason = `already_sent:${digestPeriod}`;
        } else {
          digestDraftQueued = true;
          if (digestPeriod) nextLastDigestPeriod = digestPeriod;
          draftPromise = createDigestGmailDraft(db, {
            to: digestEmail,
            type: digestType,
            asOf,
          }).catch(err => ({
            ok: false,
            error: String(err?.message || err),
          }));
        }
      }
    }
  }

  const note = `Auto-sync ${filesFailed > 0 ? 'partial' : 'ok'}: ${filesIngested} drop files${filesFailed > 0 ? ` (${filesFailed} failed)` : ''}, ${receiptsMatched} receipts matched, ${digestResult?.alerts_count ?? 0} active alerts${digestDraftQueued ? `, digest draft queued for ${digestEmail}` : ''}`;
  db.prepare(`
    INSERT INTO sync_runs (id, source, status, accounts_upserted, txs_inserted, txs_updated, txs_deduped, checksum_ok, notes, ran_at)
    VALUES (?, 'auto-sync', ?, 0, ?, 0, ?, ?, ?, ?)
  `).run(uid('sync'), filesFailed > 0 ? 'partial' : 'ok', txsInserted, txsDeduped, filesFailed > 0 ? 0 : 1, note, now);

  updateAutoSyncConfig(db, {
    last_run_at: now,
    last_run_status: note,
    ...(digestDraftQueued && nextLastDigestPeriod ? { last_digest_period: nextLastDigestPeriod } : {}),
  });

  const result = {
    ok: true,
    ran_at: now,
    files_ingested: filesIngested,
    files_failed: filesFailed,
    errors,
    txs_inserted: txsInserted,
    txs_deduped: txsDeduped,
    receipts_matched: receiptsMatched,
    alerts_count: digestResult?.alerts_count ?? 0,
    digest_saved: digestResult?.saved_paths ?? null,
    digest_email: digestEmail || null,
    digest_period: digestPeriod,
    digest_draft_queued: digestDraftQueued,
    digest_draft_skipped_reason: digestDraftSkippedReason,
    notes: note,
  };
  if (draftPromise) {
    Object.defineProperty(result, '_draftPromise', { value: draftPromise, enumerable: false, configurable: true });
  }
  return result;
}
