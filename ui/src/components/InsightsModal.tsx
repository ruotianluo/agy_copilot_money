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
        onNotify(`Saved digest to ${res.saved_paths.markdown_path}`);
      }
    } catch (e: any) {
      onNotify(`Digest error: ${e?.message || e}`);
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
        aria-label="Insights, Digest & Auto-Sync"
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 style={{ margin: 0, fontSize: 17 }}>Proactive Alerts, Digests &amp; Background Sync</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>

        <div className="month-pills" role="tablist" aria-label="Insights sections" style={{ alignSelf: 'flex-start' }}>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'alerts'}
            className={`pill-btn ${subTab === 'alerts' ? 'active' : ''}`}
            onClick={() => setSubTab('alerts')}
          >
            <Bell size={12} style={{ verticalAlign: -1 }} /> Alerts ({activeAlerts.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'digest'}
            className={`pill-btn ${subTab === 'digest' ? 'active' : ''}`}
            onClick={() => setSubTab('digest')}
          >
            <FileText size={12} style={{ verticalAlign: -1 }} /> Weekly / Monthly Digest
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'autosync'}
            className={`pill-btn ${subTab === 'autosync' ? 'active' : ''}`}
            onClick={() => setSubTab('autosync')}
          >
            <Clock size={12} style={{ verticalAlign: -1 }} /> Background Auto-Sync
          </button>
        </div>

        {/* TAB 1: ALERTS */}
        {subTab === 'alerts' && (
          <div role="tabpanel" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                Detects budget overspends, unusual large charges, subscription price hikes, and duplicate card charges.
              </span>
              {dismissedCount > 0 && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => { onRestoreAlerts().catch(() => {}); }}>
                  <RotateCcw size={12} /> Restore {dismissedCount}
                </button>
              )}
            </div>

            {activeAlerts.length === 0 ? (
              <div style={{ padding: 28, textAlign: 'center', color: 'var(--text-secondary)', background: 'var(--bg-elevated)', borderRadius: 12 }}>
                <CheckCircle2 size={24} className="text-emerald" style={{ marginBottom: 6 }} />
                <div>All clear! Zero active spending anomalies right now.</div>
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
                        <Sparkles size={12} /> Inspect
                      </button>
                    )}
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => { onDismissAlert(a.key).catch(() => {}); }}>
                      Dismiss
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
              <div className="month-pills" role="group" aria-label="Digest period">
                <button
                  type="button"
                  aria-pressed={digestType === 'weekly'}
                  className={`pill-btn ${digestType === 'weekly' ? 'active' : ''}`}
                  onClick={() => setDigestType('weekly')}
                >
                  Weekly Digest
                </button>
                <button
                  type="button"
                  aria-pressed={digestType === 'monthly'}
                  className={`pill-btn ${digestType === 'monthly' ? 'active' : ''}`}
                  onClick={() => setDigestType('monthly')}
                >
                  Monthly Digest
                </button>
              </div>

              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={async () => {
                    const ok = await bridge.copyText(digestMd);
                    onNotify(ok ? 'Copied Markdown digest to clipboard' : 'Copy failed');
                  }}
                  disabled={!digestMd}
                >
                  <Copy size={12} /> Copy MD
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
                  <Download size={12} /> Save HTML/MD
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={busy}
                  onClick={async () => {
                    if (!digestEmail.trim()) {
                      onNotify('Set a digest email in the Auto-Sync tab first');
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
                      if (res?.ok) onNotify(`Created Gmail draft for ${digestEmail}`);
                      else onNotify(`Gmail draft skipped: ${res?.error || 'check Gmail auth'} (saved to data/reports)`);
                    } catch (e: any) {
                      onNotify(`Gmail draft error: ${e?.message || e}`);
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  <Mail size={12} /> Create Gmail Draft
                </button>
              </div>
            </div>

            {digestLoading ? (
              <div style={{ padding: 28, textAlign: 'center', color: 'var(--text-muted)' }}>Generating digest...</div>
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
                  macOS Background Scheduler (LaunchAgent){' '}
                  <span className={`badge ${schedulerInstalled ? 'badge-emerald' : 'badge-slate'}`}>
                    {schedulerInstalled ? 'Installed' : 'Not Installed'}
                  </span>
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
                  {autoSyncConfig.last_run_at
                    ? `Last run: ${autoSyncConfig.last_run_at.slice(0, 19).replace('T', ' ')} · ${autoSyncConfig.last_run_status || 'ok'}`
                    : 'Runs local inbox ingest, rollover/snapshots, receipt matcher & digest generator automatically.'}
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
                  <RefreshCw size={12} className={busy ? 'spin' : ''} /> Run Now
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
                    Disable Schedule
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
                    Enable LaunchAgent
                  </button>
                )}
              </div>
            </div>

            <div className="form-grid-3">
              <div className="field">
                <label htmlFor="as-freq">Sync Frequency</label>
                <select id="as-freq" className="select" value={freq} onChange={e => setFreq(e.target.value as any)}>
                  <option value="every_6h">Every 6 Hours</option>
                  <option value="daily">Daily</option>
                  <option value="weekly">Weekly</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="as-time">Run Time</label>
                <input id="as-time" className="input" type="time" value={timeOfDay} onChange={e => setTimeOfDay(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="as-dfreq">Digest Cadence</label>
                <select id="as-dfreq" className="select" value={digestFreq} onChange={e => setDigestFreq(e.target.value as any)}>
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly</option>
                  <option value="off">Off</option>
                </select>
              </div>
            </div>

            <div className="form-grid-2">
              <div className="field">
                <label htmlFor="as-day">Weekly Day</label>
                <select id="as-day" className="select" value={digestDay} onChange={e => setDigestDay(e.target.value)}>
                  {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(d => <option key={d} value={d}>{d}</option>)}
                </select>
              </div>
              <div className="field">
                <label htmlFor="as-email">Digest Email Address (for Gmail Draft / Reports)</label>
                <input id="as-email" className="input" type="email" placeholder="you@gmail.com" value={digestEmail} onChange={e => setDigestEmail(e.target.value)} />
              </div>
            </div>

            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12.5, cursor: 'pointer' }}>
              <input type="checkbox" checked={autoMatch} onChange={e => setAutoMatch(e.target.checked)} />
              Automatically run fuzzy receipt matching during background sync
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
                  <Sparkles size={12} /> Full E2E Sync via AGY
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
                {schedulerInstalled ? 'Save & Apply Schedule' : 'Save Schedule Settings'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
