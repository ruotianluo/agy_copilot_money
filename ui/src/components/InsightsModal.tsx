import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  Bell,
  FileText,
  Clock,
  AlertTriangle,
  Copy,
  Download,
  Mail,
  RefreshCw,
  CheckCircle2,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import { bridge } from '../api';
import type { AnomalyAlert, AutoSyncConfig } from '../types';
import { useI18n } from '../i18n';
import { useDialogA11y } from './useDialogA11y';

interface Props {
  open: boolean;
  initialTab?: 'alerts' | 'digest' | 'autosync';
  anomalies: AnomalyAlert[];
  autoSyncConfig: AutoSyncConfig;
  month: string;
  canAskAgent: boolean;
  onClose: () => void;
  onDismissAlert: (key: string) => Promise<void>;
  onRestoreAlerts: () => Promise<void>;
  onUpdateAutoSync: (patch: Record<string, unknown>) => Promise<void>;
  onInstallScheduler: () => Promise<void>;
  onUninstallScheduler: () => Promise<void>;
  onRunAutoSync: () => Promise<void>;
  onAskAgent: (prompt: string) => void;
  onNotify: (msg: string) => void;
}

export const InsightsModal: React.FC<Props> = ({
  open,
  initialTab = 'alerts',
  anomalies,
  autoSyncConfig,
  month,
  canAskAgent,
  onClose,
  onDismissAlert,
  onRestoreAlerts,
  onUpdateAutoSync,
  onInstallScheduler,
  onUninstallScheduler,
  onRunAutoSync,
  onAskAgent,
  onNotify,
}) => {
  const { tr, isZh } = useI18n();
  const [subTab, setSubTab] = useState<'alerts' | 'digest' | 'autosync'>(initialTab);
  const [digestType, setDigestType] = useState<'weekly' | 'monthly'>('weekly');
  const [digestMd, setDigestMd] = useState('');
  const [digestHtml, setDigestHtml] = useState('');
  const [digestLoading, setDigestLoading] = useState(false);

  // Auto-sync form
  const [freq, setFreq] = useState(autoSyncConfig.frequency || 'daily');
  const [timeOfDay, setTimeOfDay] = useState(autoSyncConfig.time_of_day || '08:30');
  const [digestFreq, setDigestFreq] = useState(autoSyncConfig.digest_frequency || 'weekly');
  const [digestDay, setDigestDay] = useState(autoSyncConfig.digest_day || 'Sun');
  const [digestEmail, setDigestEmail] = useState(autoSyncConfig.digest_email || '');
  const [autoMatch, setAutoMatch] = useState(Boolean(autoSyncConfig.auto_match_receipts));
  const [schedulerInstalled, setSchedulerInstalled] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  const wasOpenRef = useRef(false);
  const { dialogRef, overlayProps } = useDialogA11y(open, onClose);

  // Initialize form drafts & LaunchAgent status ONLY when modal transitions false -> true
  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setSubTab(initialTab);
      setFreq(autoSyncConfig.frequency || 'daily');
      setTimeOfDay(autoSyncConfig.time_of_day || '08:30');
      setDigestFreq(autoSyncConfig.digest_frequency || 'weekly');
      setDigestDay(autoSyncConfig.digest_day || 'Sun');
      setDigestEmail(autoSyncConfig.digest_email || '');
      setAutoMatch(Boolean(autoSyncConfig.auto_match_receipts));
    }
    wasOpenRef.current = open;
  }, [open, initialTab, autoSyncConfig]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    bridge.callRawTool('app_scheduler_status', {}).then((res: any) => {
      if (!cancelled) setSchedulerInstalled(Boolean(res?.installed));
    }).catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open]);

  const loadDigest = async (type: 'weekly' | 'monthly', saveToDisk = false) => {
    setDigestLoading(true);
    try {
      const res: any = await bridge.callRawTool('app_generate_digest', {
        type,
        month,
        save_to_disk: saveToDisk,
      });
      setDigestMd(res?.markdown || '');
      setDigestHtml(res?.html || '');
      if (saveToDisk && res?.saved_paths?.markdown_path) {
        onNotify(isZh ? `已保存简报至 ${res.saved_paths.markdown_path}` : `Saved digest to ${res.saved_paths.markdown_path}`);
      }
    } catch (e: any) {
      onNotify(isZh ? `生成简报失败：${e?.message || e}` : `Digest error: ${e?.message || e}`);
    } finally {
      setDigestLoading(false);
    }
  };

  // Reload digest whenever modal opens on digest tab or month / digestType changes
  useEffect(() => {
    if (!open || subTab !== 'digest') return;
    let cancelled = false;
    setDigestLoading(true);
    bridge
      .callRawTool('app_generate_digest', {
        type: digestType,
        month,
        save_to_disk: false,
      })
      .then((res: any) => {
        if (cancelled) return;
        setDigestMd(res?.markdown || '');
        setDigestHtml(res?.html || '');
      })
      .catch((e: any) => {
        if (!cancelled) onNotify(`Digest error: ${e?.message || e}`);
      })
      .finally(() => {
        if (!cancelled) setDigestLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, subTab, month, digestType]);

  if (!open) return null;

  const activeAlerts = anomalies.filter(a => !a.dismissed);
  const dismissedCount = anomalies.length - activeAlerts.length;

  return (
    <div className="overlay center" {...overlayProps}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="modal"
        style={{ maxWidth: 680 }}
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={tr('Insights, Digest & Auto-Sync', '提醒、简报与自动同步')}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 style={{ margin: 0, fontSize: 17 }}>{tr('Proactive Alerts, Digests & Background Sync', '异常提醒、财务简报与后台同步')}</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={tr('Close', '关闭')}><X size={16} /></button>
        </div>

        <div className="month-pills" role="tablist" aria-label={tr('Insights sections', '洞察分区')} style={{ alignSelf: 'flex-start' }}>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'alerts'}
            className={`pill-btn ${subTab === 'alerts' ? 'active' : ''}`}
            onClick={() => setSubTab('alerts')}
          >
            <Bell size={12} style={{ verticalAlign: -1 }} /> {tr('Alerts', '提醒')} ({activeAlerts.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'digest'}
            className={`pill-btn ${subTab === 'digest' ? 'active' : ''}`}
            onClick={() => setSubTab('digest')}
          >
            <FileText size={12} style={{ verticalAlign: -1 }} /> {tr('Weekly / Monthly Digest', '周报 / 月报')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'autosync'}
            className={`pill-btn ${subTab === 'autosync' ? 'active' : ''}`}
            onClick={() => setSubTab('autosync')}
          >
            <Clock size={12} style={{ verticalAlign: -1 }} /> {tr('Background Auto-Sync', '后台自动同步')}
          </button>
        </div>

        {/* TAB 1: ALERTS */}
        {subTab === 'alerts' && (
          <div role="tabpanel" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                {tr('Detects budget overspends, unusual large charges, subscription price hikes, and duplicate card charges.', '自动检测预算超支、异常大额消费、订阅涨价以及信用卡重复扣款。')}
              </span>
              {dismissedCount > 0 && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => { onRestoreAlerts().catch(() => {}); }}>
                  <RotateCcw size={12} /> {isZh ? `恢复已忽略 (${dismissedCount})` : `Restore ${dismissedCount}`}
                </button>
              )}
            </div>

            {activeAlerts.length === 0 ? (
              <div style={{ padding: 28, textAlign: 'center', color: 'var(--text-secondary)', background: 'var(--bg-elevated)', borderRadius: 12 }}>
                <CheckCircle2 size={24} className="text-emerald" style={{ marginBottom: 6 }} />
                <div>{tr('All clear! Zero active spending anomalies right now.', '一切正常！当前没有未处理的消费异常提醒。')}</div>
              </div>
            ) : (
              activeAlerts.map(a => (
                <div
                  key={a.key}
                  style={{
                    padding: '11px 13px',
                    borderRadius: 11,
                    background: 'var(--bg-elevated)',
                    border: `1px solid ${a.severity === 'high' ? 'rgba(244,63,94,0.35)' : 'rgba(245,158,11,0.3)'}`,
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 10,
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ minWidth: 0, flex: '1 1 220px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13.5, fontWeight: 650, flexWrap: 'wrap' }}>
                      <AlertTriangle size={14} className={a.severity === 'high' ? 'text-rose' : 'text-amber'} />
                      <span>{a.title}</span>
                      <span className={`badge ${a.severity === 'high' ? 'badge-rose' : 'badge-amber'}`}>{a.type.replace('_', ' ')}</span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 3 }}>{a.detail}</div>
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                    {canAskAgent && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          onAskAgent(`Inspect this spending alert and suggest next steps: ${a.title} — ${a.detail}`);
                          onClose();
                        }}
                      >
                        <Sparkles size={12} /> {tr('Inspect', '排查')}
                      </button>
                    )}
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => { onDismissAlert(a.key).catch(() => {}); }}>
                      {tr('Dismiss', '忽略')}
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* TAB 2: DIGEST */}
        {subTab === 'digest' && (
          <div role="tabpanel" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div className="month-pills" role="group" aria-label={tr('Digest period', '简报周期')}>
                <button
                  type="button"
                  aria-pressed={digestType === 'weekly'}
                  className={`pill-btn ${digestType === 'weekly' ? 'active' : ''}`}
                  onClick={() => setDigestType('weekly')}
                >
                  {tr('Weekly Digest', '每周简报')}
                </button>
                <button
                  type="button"
                  aria-pressed={digestType === 'monthly'}
                  className={`pill-btn ${digestType === 'monthly' ? 'active' : ''}`}
                  onClick={() => setDigestType('monthly')}
                >
                  {tr('Monthly Digest', '月度简报')}
                </button>
              </div>

              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={async () => {
                    const ok = await bridge.copyText(digestMd);
                    onNotify(ok ? tr('Copied Markdown digest to clipboard', '已复制 Markdown 简报') : tr('Copy failed', '复制失败'));
                  }}
                  disabled={!digestMd}
                >
                  <Copy size={12} /> {tr('Copy MD', '复制 MD')}
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={async () => {
                    await bridge.downloadTextFile(`copilot_${digestType}_digest.html`, digestHtml, 'text/html;charset=utf-8');
                    await loadDigest(digestType, true);
                  }}
                  disabled={!digestHtml}
                >
                  <Download size={12} /> {tr('Save HTML/MD', '保存 HTML/MD')}
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={busy}
                  onClick={async () => {
                    if (!digestEmail.trim()) {
                      onNotify(tr('Set a digest email in the Auto-Sync tab first', '请先在「后台自动同步」中填写接收邮箱'));
                      setSubTab('autosync');
                      return;
                    }
                    setBusy(true);
                    try {
                      const res: any = await bridge.callRawTool('app_create_digest_draft', {
                        to: digestEmail.trim(),
                        type: digestType,
                        month,
                      });
                      if (res?.ok) onNotify(isZh ? `已为 ${digestEmail} 创建 Gmail 草稿` : `Created Gmail draft for ${digestEmail}`);
                      else onNotify(isZh ? `跳过 Gmail 草稿：${res?.error || '请检查 Gmail 授权'}（已保存至 data/reports）` : `Gmail draft skipped: ${res?.error || 'check Gmail auth'} (saved to data/reports)`);
                    } catch (e: any) {
                      onNotify(isZh ? `Gmail 草稿失败：${e?.message || e}` : `Gmail draft error: ${e?.message || e}`);
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  <Mail size={12} /> {tr('Create Gmail Draft', '创建 Gmail 草稿')}
                </button>
              </div>
            </div>

            {digestLoading ? (
              <div style={{ padding: 28, textAlign: 'center', color: 'var(--text-muted)' }}>{tr('Generating digest...', '正在生成财务简报...')}</div>
            ) : (
              <pre
                style={{
                  margin: 0,
                  padding: 14,
                  borderRadius: 12,
                  background: 'var(--bg-input)',
                  border: '1px solid var(--border-subtle)',
                  fontSize: 12,
                  lineHeight: 1.55,
                  whiteSpace: 'pre-wrap',
                  maxHeight: 340,
                  overflowY: 'auto',
                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                }}
              >
                {digestMd}
              </pre>
            )}
          </div>
        )}

        {/* TAB 3: BACKGROUND AUTO-SYNC */}
        {subTab === 'autosync' && (
          <div role="tabpanel" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: 12, borderRadius: 11, background: 'var(--bg-elevated)', border: '1px solid var(--border-subtle)', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 650 }}>
                  {tr('macOS Background Scheduler (LaunchAgent)', 'macOS 后台定时任务 (LaunchAgent)')}{' '}
                  <span className={`badge ${schedulerInstalled ? 'badge-emerald' : 'badge-slate'}`}>
                    {schedulerInstalled ? tr('Installed', '已安装') : tr('Not Installed', '未安装')}
                  </span>
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
                  {autoSyncConfig.last_run_at
                    ? `${tr('Last run:', '上次运行：')} ${autoSyncConfig.last_run_at.slice(0, 19).replace('T', ' ')} · ${autoSyncConfig.last_run_status || 'ok'}`
                    : tr('Runs local inbox ingest, rollover/snapshots, receipt matcher & digest generator automatically.', '自动执行本地收件箱导入、预算结转快照、小票匹配与简报生成。')}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await onRunAutoSync();
                    } catch {
                      // toast shown by caller
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  <RefreshCw size={12} className={busy ? 'spin' : ''} /> {tr('Run Now', '立即运行')}
                </button>
                {schedulerInstalled ? (
                  <button
                    type="button"
                    className="btn btn-sm text-rose"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      try {
                        await onUninstallScheduler();
                        setSchedulerInstalled(false);
                      } catch {
                        // toast shown by caller
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    {tr('Disable Schedule', '停用定时任务')}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      try {
                        await onUpdateAutoSync({
                          frequency: freq,
                          time_of_day: timeOfDay,
                          digest_frequency: digestFreq,
                          digest_day: digestDay,
                          digest_email: digestEmail,
                          auto_match_receipts: autoMatch,
                        });
                        await onInstallScheduler();
                        setSchedulerInstalled(true);
                      } catch {
                        // toast shown by caller
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    {tr('Enable LaunchAgent', '启用 LaunchAgent')}
                  </button>
                )}
              </div>
            </div>

            <div className="form-grid-3">
              <div className="field">
                <label htmlFor="as-freq">{tr('Sync Frequency', '同步频率')}</label>
                <select id="as-freq" className="select" value={freq} onChange={e => setFreq(e.target.value as any)}>
                  <option value="every_6h">{tr('Every 6 Hours', '每 6 小时')}</option>
                  <option value="daily">{tr('Daily', '每天')}</option>
                  <option value="weekly">{tr('Weekly', '每周')}</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="as-time">{tr('Run Time', '运行时间')}</label>
                <input id="as-time" className="input" type="time" value={timeOfDay} onChange={e => setTimeOfDay(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="as-dfreq">{tr('Digest Cadence', '简报周期')}</label>
                <select id="as-dfreq" className="select" value={digestFreq} onChange={e => setDigestFreq(e.target.value as any)}>
                  <option value="weekly">{tr('Weekly', '每周')}</option>
                  <option value="monthly">{tr('Monthly', '每月')}</option>
                  <option value="off">{tr('Off', '关闭')}</option>
                </select>
              </div>
            </div>

            <div className="form-grid-2">
              <div className="field">
                <label htmlFor="as-day">{tr('Weekly Day', '每周推送日')}</label>
                <select id="as-day" className="select" value={digestDay} onChange={e => setDigestDay(e.target.value)}>
                  {[
                    ['Sun', '周日'],
                    ['Mon', '周一'],
                    ['Tue', '周二'],
                    ['Wed', '周三'],
                    ['Thu', '周四'],
                    ['Fri', '周五'],
                    ['Sat', '周六'],
                  ].map(([val, zhLbl]) => (
                    <option key={val} value={val}>{isZh ? zhLbl : val}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="as-email">{tr('Digest Email Address (for Gmail Draft / Reports)', '简报邮箱地址（用于生成 Gmail 草稿）')}</label>
                <input id="as-email" className="input" type="email" placeholder="you@gmail.com" value={digestEmail} onChange={e => setDigestEmail(e.target.value)} />
              </div>
            </div>

            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12.5, cursor: 'pointer' }}>
              <input type="checkbox" checked={autoMatch} onChange={e => setAutoMatch(e.target.checked)} />
              {tr('Automatically run fuzzy receipt matching during background sync', '后台同步时自动运行小票模糊匹配')}
            </label>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              {canAskAgent ? (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    onAskAgent('Sync my latest finances from ChatGPT.app Finances (inside finance project) + Robinhood MCP + Gmail receipts, check for anomalies, and update my Notion Finance Hub.');
                    onClose();
                  }}
                >
                  <Sparkles size={12} /> {tr('Full E2E Sync via AGY', '通过 AGY 全量端到端同步')}
                </button>
              ) : <span />}
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await onUpdateAutoSync({
                      frequency: freq,
                      time_of_day: timeOfDay,
                      digest_frequency: digestFreq,
                      digest_day: digestDay,
                      digest_email: digestEmail,
                      auto_match_receipts: autoMatch,
                    });
                    if (schedulerInstalled) {
                      await onInstallScheduler();
                    }
                  } catch {
                    // toast shown by caller
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {schedulerInstalled ? tr('Save & Apply Schedule', '保存并更新定时计划') : tr('Save Schedule Settings', '保存定时设置')}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
