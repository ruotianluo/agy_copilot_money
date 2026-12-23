import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2, TrendingUp, TrendingDown, X, Edit3 } from 'lucide-react';
import type { Account, Holding, InvestmentsPanorama } from '../types';
import { fmtMoney, fmtPct } from '../format';
import { useI18n } from '../i18n';
import { InlineConfirmButton } from './InlineConfirmButton';
import { useDialogA11y } from './useDialogA11y';
import { HorizontalDragStrip } from './HorizontalDragStrip';

interface Props {
  investments: InvestmentsPanorama;
  holdings: Holding[];
  accounts: Account[];
  onUpsertHolding: (payload: Record<string, unknown>) => Promise<void>;
  onDeleteHolding: (id: string) => Promise<void>;
  onUpdateAccountClass: (accountId: string, assetCategory: string) => Promise<void>;
}

const ASSET_CLASS_OPTIONS = [
  { value: 'us_equity', label: 'US Equities' },
  { value: 'etf_index', label: 'ETFs & Index' },
  { value: 'retirement_etf', label: '401(k) & Retirement' },
  { value: 'intl_equity', label: 'International' },
  { value: 'bonds', label: 'Bonds & Fixed Income' },
  { value: 'crypto', label: 'Crypto' },
  { value: 'cash', label: 'Brokerage Cash' },
];

function holdingAllocationKey(h: Holding): string {
  if (h.asset_class === 'crypto' || h.region === 'crypto') return 'crypto';
  if (h.asset_class === 'bond') return 'bonds';
  if (h.asset_class === 'cash') return 'cash';
  if (h.region === 'international') return 'intl_equity';
  if (h.asset_class === 'etf') return 'etf_index';
  return 'us_equity';
}

function compoundRelReturn(pct: number, basePct: number): number {
  const rel = ((1 + pct / 100) / Math.max(0.01, 1 + basePct / 100) - 1) * 100;
  return Math.round(rel * 100) / 100;
}

export const InvestmentsView: React.FC<Props> = ({
  investments,
  holdings,
  accounts,
  onUpsertHolding,
  onDeleteHolding,
  onUpdateAccountClass,
}) => {
  const { tr, isZh, assetClassLabel, fmtMonthCompact } = useI18n();
  const [perfRange, setPerfRange] = useState<'3m' | '6m' | 'ytd' | 'all'>('ytd');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [selectedSlice, setSelectedSlice] = useState<string | null>(null);
  const [holdingModal, setHoldingModal] = useState(false);
  const [editingHolding, setEditingHolding] = useState<Holding | null>(null);

  // Holding modal state
  const [symbol, setSymbol] = useState('');
  const [name, setName] = useState('');
  const [accountId, setAccountId] = useState('');
  const [accountMask, setAccountMask] = useState('');
  const [brokerage, setBrokerage] = useState('');
  const [assetClass, setAssetClass] = useState('etf');
  const [region, setRegion] = useState('us');
  const [quantity, setQuantity] = useState('');
  const [avgCost, setAvgCost] = useState('');
  const [lastPrice, setLastPrice] = useState('');
  const [formErr, setFormErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const { dialogRef, overlayProps } = useDialogA11y(holdingModal, () => setHoldingModal(false));
  const invAccounts = useMemo(() => accounts.filter(a => a.account_group === 'investments'), [accounts]);

  useEffect(() => {
    setHoverIdx(null);
  }, [perfRange]);

  useEffect(() => {
    if (!holdingModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setHoldingModal(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [holdingModal]);

  const openAddHolding = () => {
    setEditingHolding(null);
    setSymbol('');
    setName('');
    setAccountId('');
    setAccountMask('');
    setBrokerage('');
    setAssetClass('etf');
    setRegion('us');
    setQuantity('');
    setAvgCost('');
    setLastPrice('');
    setFormErr(null);
    setHoldingModal(true);
  };

  const openEditHolding = (h: Holding) => {
    setEditingHolding(h);
    setSymbol(h.symbol);
    setName(h.name || h.symbol);
    setAccountId(h.account_id || '');
    setAccountMask(h.account_mask || '');
    setBrokerage(h.brokerage || '');
    setAssetClass(h.asset_class || 'etf');
    setRegion(h.region || 'us');
    setQuantity(String(h.quantity));
    setAvgCost(String(h.avg_cost));
    setLastPrice(String(h.last_price));
    setFormErr(null);
    setHoldingModal(true);
  };

  const series = useMemo(() => {
    const raw = investments.performance_series || [];
    if (raw.length === 0) return [];
    let startIdx = 0;
    if (perfRange === '3m') {
      // Include 1 prior month as 0% baseline so 3M spans all 3 full months (e.g. Sep -> Oct, Nov, Dec)
      startIdx = Math.max(0, raw.length - 4);
    } else if (perfRange === '6m') {
      // Include 1 prior month as 0% baseline so 6M spans all 6 full months
      startIdx = Math.max(0, raw.length - 7);
    } else if (perfRange === 'ytd') {
      const latestYr = raw[raw.length - 1]?.month?.slice(0, 4);
      const firstYrIdx = latestYr ? raw.findIndex(p => p.month.startsWith(latestYr)) : 0;
      // Anchor on Dec of previous year (firstYrIdx - 1) so YTD includes January's return
      startIdx = firstYrIdx > 0 ? firstYrIdx - 1 : Math.max(0, firstYrIdx);
    }
    const sliced = raw.slice(startIdx);
    if (sliced.length === 0) return [];
    const basePort = perfRange === 'all' ? 0 : sliced[0].portfolio_pct;
    const baseSp = perfRange === 'all' ? 0 : sliced[0].sp500_pct;
    return sliced.map(p => ({
      ...p,
      portfolio_rel: perfRange === 'all' ? p.portfolio_pct : compoundRelReturn(p.portfolio_pct, basePort),
      sp500_rel: perfRange === 'all' ? p.sp500_pct : compoundRelReturn(p.sp500_pct, baseSp),
    }));
  }, [investments.performance_series, perfRange]);

  const hasChartHistory = series.length >= 2 && investments.data_source !== 'insufficient_history';
  const hasBenchmark = investments.benchmark_source !== 'none';

  // Sync Return vs S&P 500 KPI card with active range (3M / 6M / YTD / ALL)
  const kpiReturns = useMemo(() => {
    if (!hasChartHistory) {
      return { portfolioPct: 0, sp500Pct: 0, alphaPct: 0 };
    }
    if (perfRange === 'all') {
      return {
        portfolioPct: investments.portfolio_return_pct,
        sp500Pct: investments.sp500_return_pct,
        alphaPct: investments.alpha_pct,
      };
    }
    const lastPt = series[series.length - 1];
    const portfolioPct = lastPt.portfolio_rel;
    const sp500Pct = lastPt.sp500_rel;
    const alphaPct = Math.round((portfolioPct - sp500Pct) * 100) / 100;
    return { portfolioPct, sp500Pct, alphaPct };
  }, [hasChartHistory, perfRange, investments.portfolio_return_pct, investments.sp500_return_pct, investments.alpha_pct, series]);

  const methodologyBadge = useMemo(() => {
    const parts: string[] = [];
    if (investments.benchmark_source === 'real_spy') parts.push(tr('Real SPY', '真实 SPY 基准'));
    if (investments.data_source === 'real_snapshots') {
      parts.push(tr('Real Snapshots', '真实历史快照'));
    } else if (investments.data_source === 'holdings_backtest') {
      parts.push(
        investments.covered_value
          ? (isZh ? `持仓历史回测 (${fmtMoney(investments.covered_value, true)})` : `Tracked Holdings Backtest (${fmtMoney(investments.covered_value, true)})`)
          : tr('Tracked Holdings Backtest', '持仓历史回测')
      );
    } else if (investments.data_source === 'insufficient_history') {
      parts.push(tr('Insufficient History', '历史数据不足'));
    } else if (series.some(p => p.estimated)) {
      parts.push(tr('Estimated History', '推算历史数据'));
    }
    return parts.join(' · ');
  }, [investments.benchmark_source, investments.data_source, investments.covered_value, series, isZh]);

  const W = 540;
  const H = 205;
  const padL = 44;
  const padR = 14;
  const padT = 16;
  const padB = 28;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;

  const allPcts = hasChartHistory
    ? series.flatMap(p => (hasBenchmark ? [p.portfolio_rel, p.sp500_rel, 0] : [p.portfolio_rel, 0]))
    : [0];
  const minP = Math.min(...allPcts) - 2;
  const maxP = Math.max(...allPcts) + 2;
  const spanP = Math.max(4, maxP - minP);

  const xOf = (i: number) => padL + (series.length > 1 ? (i / (series.length - 1)) * innerW : innerW / 2);
  const yOf = (v: number) => padT + innerH - ((v - minP) / spanP) * innerH;

  const portPath = hasChartHistory
    ? series.map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(i).toFixed(1)},${yOf(p.portfolio_rel).toFixed(1)}`).join(' ')
    : '';
  const spPath = hasChartHistory && hasBenchmark
    ? series.map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(i).toFixed(1)},${yOf(p.sp500_rel).toFixed(1)}`).join(' ')
    : '';
  const activePt = hoverIdx !== null && series[hoverIdx] ? series[hoverIdx] : series[series.length - 1];

  const selectedSliceObj = useMemo(
    () => (selectedSlice ? investments.allocation.find(a => a.key === selectedSlice) || null : null),
    [investments.allocation, selectedSlice]
  );

  const accountAssetClassById = useMemo(() => {
    const m = new Map<string, string>();
    for (const b of investments.brokerages) {
      for (const a of b.accounts) m.set(a.id, a.asset_category);
    }
    return m;
  }, [investments.brokerages]);

  const filteredAccountRows = useMemo(
    () =>
      investments.brokerages.flatMap(b =>
        b.accounts
          .filter(a => !selectedSlice || a.asset_category === selectedSlice)
          .map(a => ({ institution: b.institution, account: a }))
      ),
    [investments.brokerages, selectedSlice]
  );

  const filteredHoldings = useMemo(() => {
    if (!selectedSlice) return holdings;
    return holdings.filter(h => {
      if (holdingAllocationKey(h) === selectedSlice) return true;
      if (h.account_id && accountAssetClassById.get(h.account_id) === selectedSlice) return true;
      return false;
    });
  }, [holdings, selectedSlice, accountAssetClassById]);

  // Donut chart geometry
  const donutSize = 176;
  const radius = 64;
  const circumference = 2 * Math.PI * radius;
  let offsetAcc = 0;
  const donutSegments = investments.allocation.map(slice => {
    const segLen = (slice.pct / 100) * circumference;
    const dashOffset = -offsetAcc;
    offsetAcc += segLen;
    return { ...slice, segLen, dashOffset };
  });

  const handleSaveHolding = async (e?: React.SyntheticEvent) => {
    e?.preventDefault();
    if (saving) return;
    if (!symbol.trim()) {
      setFormErr(tr('Please enter a ticker symbol (e.g. VTI, AAPL).', '请输入股票/ETF 代码（例如 VTI、AAPL）。'));
      return;
    }
    const parsedQty = Number(quantity);
    if (quantity.trim() === '' || !Number.isFinite(parsedQty) || parsedQty <= 0) {
      setFormErr(tr('Quantity must be a valid number greater than 0.', '持仓数量必须大于 0。'));
      return;
    }
    if (avgCost.trim() === '' && lastPrice.trim() === '') {
      setFormErr(tr('Please enter a valid non-negative price (Last Price or Avg Cost).', '请输入有效的非负价格（最新价或平均成本）。'));
      return;
    }
    const parsedAvg = avgCost.trim() !== '' ? Number(avgCost) : Number(lastPrice);
    const parsedPx = lastPrice.trim() !== '' ? Number(lastPrice) : Number(avgCost);
    if (!Number.isFinite(parsedAvg) || parsedAvg < 0 || !Number.isFinite(parsedPx) || parsedPx < 0) {
      setFormErr(tr('Average cost and last price must be valid non-negative numbers.', '平均成本与最新价必须为非负数字。'));
      return;
    }

    setFormErr(null);
    setSaving(true);
    try {
      const selectedAcct = invAccounts.find(a => a.id === accountId);
      const effectiveMask = accountMask.trim() || selectedAcct?.mask || undefined;
      await onUpsertHolding({
        symbol: symbol.trim().toUpperCase(),
        name: name.trim() || symbol.trim().toUpperCase(),
        account_id: accountId || undefined,
        account_mask: effectiveMask,
        brokerage: brokerage.trim() || selectedAcct?.institution || 'Manual',
        asset_class: assetClass,
        region,
        quantity: parsedQty,
        avg_cost: parsedAvg,
        last_price: parsedPx,
      });
      setHoldingModal(false);
      setEditingHolding(null);
      setSymbol(''); setName(''); setAccountId(''); setAccountMask(''); setBrokerage('');
      setQuantity(''); setAvgCost(''); setLastPrice('');
    } catch (err: any) {
      setFormErr(String(err?.message || err || tr('Failed to save holding.', '保存持仓失败。')));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <section className="kpi-strip">
        <div className="kpi-card">
          <div className="kpi-label">{tr('Total Portfolio Value', '投资组合总市值')}</div>
          <div className="kpi-value tabular text-sky">{fmtMoney(investments.total_value, true)}</div>
          <div className="kpi-sub tabular">{isZh ? `${fmtMoney(investments.total_value)} · 共 ${invAccounts.length} 个账户` : `${fmtMoney(investments.total_value)} across ${invAccounts.length} accounts`}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">{tr('Open Unrealized P&L', '当前持仓浮动盈亏')}</div>
          <div className={`kpi-value tabular ${investments.holdings_unrealized_pnl >= 0 ? 'text-emerald' : 'text-rose'}`}>
            {investments.holdings_unrealized_pnl >= 0 ? '+' : ''}{fmtMoney(investments.holdings_unrealized_pnl, true)}
          </div>
          <div className="kpi-sub tabular">
            {isZh
              ? `${fmtPct(investments.holdings_unrealized_pnl_pct, true)} · 今日 ${investments.holdings_day_change >= 0 ? '+' : ''}${fmtMoney(investments.holdings_day_change, true)}`
              : `${fmtPct(investments.holdings_unrealized_pnl_pct, true)} · Today ${investments.holdings_day_change >= 0 ? '+' : ''}${fmtMoney(investments.holdings_day_change, true)}`}
          </div>
        </div>
        {investments.realized_pnl ? (
          (() => {
            const rp = investments.realized_pnl;
            const hasActual = rp.actual_ytd_gain != null;
            const headlineVal = hasActual ? rp.actual_ytd_gain! : rp.ytd_gain;
            return (
              <div className="kpi-card">
                <div className="kpi-label">
                  <span>{hasActual ? tr('Robinhood Actual YTD', 'Robinhood 今年实际盈亏') : tr('Realized P&L', '已实现盈亏')}</span>
                  <span className="badge badge-slate" style={{ padding: '1px 6px', fontSize: 10 }}>{tr('YTD', '今年')}</span>
                </div>
                <div className={`kpi-value tabular ${headlineVal >= 0 ? 'text-emerald' : 'text-rose'}`}>
                  {headlineVal >= 0 ? '+' : ''}{fmtMoney(headlineVal, true)}
                </div>
                <div className="kpi-sub tabular" style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  {hasActual ? (
                    <>
                      {rp.actual_ytd_twr_pct != null && (
                        <span>{fmtPct(rp.actual_ytd_twr_pct, true)} {tr('TWR', '时间加权')}</span>
                      )}
                      <span>{isZh ? `税务已实现 ${rp.ytd_gain >= 0 ? '+' : ''}${fmtMoney(rp.ytd_gain, true)}` : `Tax ${rp.ytd_gain >= 0 ? '+' : ''}${fmtMoney(rp.ytd_gain, true)}`}</span>
                    </>
                  ) : (
                    rp.ytd_rate_pct != null && <span>{fmtPct(rp.ytd_rate_pct, true)}</span>
                  )}
                  {rp.recent_30d_gain != null && (
                    <span className={`badge tabular ${rp.recent_30d_gain >= 0 ? 'badge-emerald' : 'badge-rose'}`} style={{ padding: '1px 6px', fontSize: 10.5 }}>
                      {isZh
                        ? `近期平仓 ${rp.recent_30d_gain >= 0 ? '+' : ''}${fmtMoney(rp.recent_30d_gain, true)}`
                        : `${rp.recent_window_label || 'Recent'} ${rp.recent_30d_gain >= 0 ? '+' : ''}${fmtMoney(rp.recent_30d_gain, true)}`}
                    </span>
                  )}
                </div>
              </div>
            );
          })()
        ) : (
          <div className="kpi-card">
            <div className="kpi-label">{tr("Today's Change (Live)", '今日实时涨跌')}</div>
            <div className={`kpi-value tabular ${investments.holdings_day_change >= 0 ? 'text-emerald' : 'text-rose'}`}>
              {investments.holdings_day_change >= 0 ? '+' : ''}{fmtMoney(investments.holdings_day_change)}
            </div>
            <div className="kpi-sub">{isZh ? `已跟踪 ${holdings.length} 项持仓` : `${holdings.length} tracked positions`}</div>
          </div>
        )}
        <div className="kpi-card">
          <div className="kpi-label">
            <span>{investments.data_source === 'holdings_backtest' ? tr('Backtest vs S&P 500', '持仓回测对比标普 500') : tr('Return vs S&P 500', '收益率对比标普 500')}</span>
            <span className="badge badge-slate" style={{ padding: '1px 6px', fontSize: 10 }}>
              {perfRange === '3m' ? tr('3M', '近3月') : perfRange === '6m' ? tr('6M', '近6月') : perfRange === 'ytd' ? tr('YTD', '今年') : tr('ALL', '全部')}
            </span>
          </div>
          <div className={`kpi-value tabular ${!hasChartHistory ? 'text-muted' : kpiReturns.portfolioPct >= 0 ? 'text-emerald' : 'text-rose'}`}>
            {hasChartHistory ? fmtPct(kpiReturns.portfolioPct, true) : '—'}
          </div>
          <div className="kpi-sub" style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            {hasChartHistory ? (
              <>
                <span>{tr('S&P 500', '标普 500')} {hasBenchmark ? fmtPct(kpiReturns.sp500Pct, true) : 'N/A'}</span>
                {hasBenchmark && (
                  <span className={`badge tabular ${kpiReturns.alphaPct >= 0 ? 'badge-emerald' : 'badge-rose'}`} style={{ padding: '1px 6px', fontSize: 10.5 }}>
                    {tr('Alpha', '超额收益')} {fmtPct(kpiReturns.alphaPct, true)}
                  </span>
                )}
              </>
            ) : (
              <span>{tr('Insufficient history', '历史数据不足')}</span>
            )}
          </div>
        </div>
      </section>

      <section className="bento-2">
        {/* Portfolio vs S&P 500 Curve */}
        <div className="card">
          <div className="card-header" style={{ flexWrap: 'wrap' }}>
            <div style={{ minWidth: 0, flex: '1 1 200px' }}>
              <h2 className="card-title" style={{ flexWrap: 'wrap' }}>
                <span>{tr('Portfolio Performance vs S&P 500', '组合收益对比标普 500')}</span>
                {methodologyBadge && (
                  <span className="badge badge-slate" title={investments.methodology_note || methodologyBadge}>
                    {methodologyBadge}
                  </span>
                )}
              </h2>
              <div className="card-subtitle">
                {hasChartHistory && activePt ? (
                  <>
                    <strong>{fmtMonthCompact(activePt.month)}</strong> · {tr('Portfolio', '我的组合')}{' '}
                    <strong className={activePt.portfolio_rel >= 0 ? 'text-emerald' : 'text-rose'}>
                      {fmtPct(activePt.portfolio_rel, true)}
                    </strong>
                    {hasBenchmark && (
                      <>
                        {' '}vs {tr('S&P 500', '标普 500')} <strong>{fmtPct(activePt.sp500_rel, true)}</strong>
                      </>
                    )}
                  </>
                ) : (
                  investments.methodology_note || tr('Performance benchmark', '收益基准对比')
                )}
              </div>
            </div>
            <div className="month-pills" role="group" aria-label={tr('Performance range', '收益区间')} style={{ flexShrink: 0, maxWidth: '100%' }}>
              {(['3m', '6m', 'ytd', 'all'] as const).map(r => (
                <button
                  key={r}
                  type="button"
                  className={`pill-btn ${perfRange === r ? 'active' : ''}`}
                  aria-pressed={perfRange === r}
                  onClick={() => setPerfRange(r)}
                >
                  {r === '3m' ? tr('3M', '近3月') : r === '6m' ? tr('6M', '近6月') : r === 'ytd' ? tr('YTD', '今年') : tr('ALL', '全部')}
                </button>
              ))}
            </div>
          </div>

          {investments.methodology_note && hasChartHistory && (
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 6 }}>
              {investments.methodology_note}
            </div>
          )}

          {!hasChartHistory ? (
            <div style={{ padding: '26px 16px', textAlign: 'center', borderRadius: 12, background: 'var(--bg-elevated)', border: '1px solid var(--border-subtle)', color: 'var(--text-secondary)', fontSize: 12.5 }}>
              <div style={{ fontWeight: 650, color: 'var(--text-primary)', marginBottom: 4 }}>
                {series.length === 1
                  ? (isZh ? `仅记录了 1 次快照 (${fmtMonthCompact(series[0].month)})` : `1 snapshot recorded (${fmtMonthCompact(series[0].month)})`)
                  : tr('Not enough historical data yet', '暂无足够的历史收益数据')}
              </div>
              <div style={{ color: 'var(--text-muted)', maxWidth: 420, margin: '0 auto' }}>
                {investments.methodology_note || tr('Sync additional monthly snapshots or Robinhood holdings history to compare portfolio performance against the S&P 500.', '同步更多月度快照或 Robinhood 持仓历史后，即可对比标普 500 收益曲线。')}
              </div>
            </div>
          ) : (
            <>
              <div style={{ display: 'flex', gap: 14, fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 6, flexWrap: 'wrap' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <span style={{ width: 12, height: 2.5, background: '#10b981', display: 'inline-block' }} /> {tr('My Portfolio', '我的组合')}
                </span>
                {hasBenchmark && (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <span style={{ width: 12, height: 2, borderTop: '2px dashed #94a3b8', display: 'inline-block' }} /> {tr('S&P 500 (SPY)', '标普 500 (SPY)')}
                  </span>
                )}
              </div>

              <svg
                viewBox={`0 0 ${W} ${H}`}
                style={{ width: '100%', height: 'auto', display: 'block', cursor: 'crosshair' }}
                onMouseLeave={() => setHoverIdx(null)}
                onMouseMove={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const relX = ((e.clientX - rect.left) / rect.width) * W;
                  const idx = Math.round(((relX - padL) / innerW) * Math.max(1, series.length - 1));
                  setHoverIdx(Math.max(0, Math.min(series.length - 1, idx)));
                }}
              >
                {(() => {
                  const midP = (minP + maxP) / 2;
                  const ticks = [minP, 0, midP, maxP];
                  const placedYs: number[] = [];
                  const ordered = [0, maxP, minP, midP];
                  const showLabel = new Set<number>();
                  for (const tv of ordered) {
                    const ty = yOf(tv);
                    if (placedYs.every(py => Math.abs(py - ty) >= 16)) {
                      placedYs.push(ty);
                      showLabel.add(tv);
                    }
                  }
                  return ticks.map((v, idx) => (
                    <g key={idx}>
                      {(v === 0 || showLabel.has(v)) && (
                        <line x1={padL} y1={yOf(v)} x2={W - padR} y2={yOf(v)} stroke={v === 0 ? 'var(--border-strong)' : 'var(--border-subtle)'} strokeWidth="1" />
                      )}
                      {showLabel.has(v) && (
                        <text x={padL - 6} y={yOf(v) + 3} textAnchor="end" fontSize="9.5" fill="var(--text-muted)">
                          {v > 0.5 ? `+${Math.round(v)}%` : v < -0.5 ? `${Math.round(v)}%` : '0%'}
                        </text>
                      )}
                    </g>
                  ));
                })()}

                {hasBenchmark && spPath && (
                  <path d={spPath} fill="none" stroke="#94a3b8" strokeWidth="1.8" strokeDasharray="4 4" pointerEvents="none" />
                )}
                {portPath && (
                  <path d={portPath} fill="none" stroke="#10b981" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" pointerEvents="none" />
                )}

                {series.map((p, i) => {
                  const step = Math.max(1, Math.ceil(series.length / 6));
                  const nearEnd = i !== series.length - 1 && series.length - 1 - i < Math.max(2, step);
                  const showLbl = i === 0 || i === series.length - 1 || (i % step === 0 && !nearEnd);
                  return (
                    <g key={p.month} pointerEvents="none">
                      {hoverIdx === i && (
                        <>
                          <line x1={xOf(i)} y1={padT} x2={xOf(i)} y2={padT + innerH} stroke="var(--border-strong)" strokeWidth="1" strokeDasharray="3 3" />
                          <circle cx={xOf(i)} cy={yOf(p.portfolio_rel)} r="4.5" fill="#10b981" stroke="var(--bg-card)" strokeWidth="1.8" />
                          {hasBenchmark && (
                            <circle cx={xOf(i)} cy={yOf(p.sp500_rel)} r="3.8" fill="#94a3b8" stroke="var(--bg-card)" strokeWidth="1.5" />
                          )}
                        </>
                      )}
                      {showLbl && (
                        <text x={xOf(i)} y={H - 7} textAnchor={i === 0 ? 'start' : i === series.length - 1 ? 'end' : 'middle'} fontSize="9.5" fill="var(--text-muted)">
                          {fmtMonthCompact(p.month)}
                        </text>
                      )}
                    </g>
                  );
                })}
              </svg>
            </>
          )}
        </div>

        {/* Cross-Brokerage Asset Allocation Donut */}
        <div className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">{tr('Cross-Brokerage Allocation', '跨券商资产配置')}</h2>
              <div className="card-subtitle">
                {isZh ? `合并全部 ${invAccounts.length} 个账户与持仓 · 点击扇区筛选` : `All ${invAccounts.length} accounts & holdings combined · Click a slice to filter`}
              </div>
            </div>
            {selectedSliceObj && (
              <button type="button" className="btn btn-sm" onClick={() => setSelectedSlice(null)}>
                <X size={12} /> {tr('Clear filter:', '清除筛选：')} {assetClassLabel(selectedSliceObj.label)}
              </button>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
            <svg width={154} height={154} viewBox={`0 0 ${donutSize} ${donutSize}`} style={{ flexShrink: 0, margin: '0 auto' }}>
              <circle cx={donutSize / 2} cy={donutSize / 2} r={radius} fill="none" stroke="var(--bg-elevated)" strokeWidth="20" />
              {donutSegments.map(seg => {
                const dashLen = donutSegments.length === 1
                  ? circumference
                  : Math.max(2, seg.segLen - 1.5);
                return (
                  <circle
                    key={seg.key}
                    cx={donutSize / 2}
                    cy={donutSize / 2}
                    r={radius}
                    fill="none"
                    stroke={seg.color}
                    strokeWidth={selectedSlice === seg.key ? 24 : 20}
                    strokeDasharray={`${dashLen} ${circumference}`}
                    strokeDashoffset={seg.dashOffset}
                    transform={`rotate(-90 ${donutSize / 2} ${donutSize / 2})`}
                    style={{ cursor: 'pointer', transition: 'stroke-width 140ms ease' }}
                    onClick={() => setSelectedSlice(prev => prev === seg.key ? null : seg.key)}
                  />
                );
              })}
              <text x="50%" y="47%" textAnchor="middle" fontSize="11" fill="var(--text-muted)">{tr('Total', '总计')}</text>
              <text x="50%" y="59%" textAnchor="middle" fontSize="15" fontWeight="750" fill="var(--text-primary)">
                {fmtMoney(investments.total_value, true)}
              </text>
            </svg>

            <div style={{ flex: 1, minWidth: 190, display: 'flex', flexDirection: 'column', gap: 4 }}>
              {investments.allocation.length === 0 ? (
                <div style={{ fontSize: 12.5, color: 'var(--text-muted)', padding: '8px 4px' }}>
                  {tr('No investment accounts or holdings allocated yet. Add a holding or brokerage account to see allocation breakdown.', '暂无投资账户或持仓配置数据，请添加持仓或券商账户查看分布。')}
                </div>
              ) : (
                investments.allocation.map(a => (
                  <button
                    key={a.key}
                    type="button"
                    className="alloc-legend-btn"
                    aria-pressed={selectedSlice === a.key}
                    onClick={() => setSelectedSlice(prev => prev === a.key ? null : a.key)}
                    style={{
                      background: selectedSlice === a.key ? 'var(--bg-elevated)' : 'transparent',
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 12, minWidth: 0 }}>
                      <span style={{ width: 9, height: 9, borderRadius: 999, background: a.color, flexShrink: 0 }} />
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{assetClassLabel(a.label)}</span>
                    </span>
                    <span className="tabular" style={{ fontSize: 12, whiteSpace: 'nowrap', flexShrink: 0 }}>
                      <strong>{a.pct}%</strong> <span className="text-muted">({fmtMoney(a.value, true)})</span>
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Cross-Brokerage Accounts Breakdown */}
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-header">
          <div>
            <h2 className="card-title">
              {tr('All Brokerage & Retirement Accounts', '全部券商与退休账户')} ({selectedSlice ? `${filteredAccountRows.length}/${invAccounts.length}` : invAccounts.length})
            </h2>
            <div className="card-subtitle">{tr("Assign each account's primary asset class to refine your global allocation pie", '为每个账户指定主要资产类别以精准统计全局配置比例')}</div>
          </div>
          {selectedSliceObj && (
            <button type="button" className="btn btn-sm" onClick={() => setSelectedSlice(null)}>
              <X size={12} /> {tr('Clear filter', '清除筛选')} ({assetClassLabel(selectedSliceObj.label)})
            </button>
          )}
        </div>
        <HorizontalDragStrip scrollClassName="table-wrap" ariaLabel={tr('Brokerage and retirement accounts table', '券商与退休账户表')} ignoreInteractive>
          <table className="data-table">
            <thead>
              <tr>
                <th>{tr('Institution', '机构')}</th>
                <th>{tr('Account', '账户')}</th>
                <th>{tr('Asset Class', '资产类别')}</th>
                <th className="num">{tr('Weight', '占比')}</th>
                <th className="num">{tr('Balance', '市值')}</th>
              </tr>
            </thead>
            <tbody>
              {filteredAccountRows.length === 0 ? (
                <tr>
                  <td colSpan={5} style={{ textAlign: 'center', padding: 18, color: 'var(--text-muted)', whiteSpace: 'normal' }}>
                    {selectedSlice ? (
                      <>
                        {isZh ? (
                          <>暂无直接归类为 <strong>{assetClassLabel(selectedSliceObj?.label || selectedSlice)}</strong> 的券商账户 — 匹配的持仓已在下方「已跟踪持仓」中筛选显示。</>
                        ) : (
                          <>No brokerage accounts are directly assigned to <strong>{selectedSliceObj?.label || selectedSlice}</strong> — matching positions are filtered in Tracked Holdings below.</>
                        )}{' '}
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelectedSlice(null)}>{tr('Clear filter', '清除筛选')}</button>
                      </>
                    ) : (
                      tr('No investment accounts synced yet.', '暂未同步投资账户。')
                    )}
                  </td>
                </tr>
              ) : (
                filteredAccountRows.map(({ institution, account: a }) => (
                  <tr key={a.id}>
                    <td style={{ maxWidth: 165, overflow: 'hidden', textOverflow: 'ellipsis' }} title={institution}>
                      <strong>{institution}</strong>
                    </td>
                    <td style={{ maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis' }} title={a.name}>
                      {a.name} {a.mask ? <span className="badge badge-slate tabular">••{a.mask}</span> : null}
                    </td>
                    <td>
                      <select
                        className="select"
                        style={{ padding: '4px 8px', fontSize: 12, maxWidth: 155 }}
                        aria-label={isZh ? `${a.name} 资产类别` : `Asset class for ${a.name}`}
                        value={a.asset_category}
                        onChange={e => { onUpdateAccountClass(a.id, e.target.value).catch(() => {}); }}
                      >
                        {ASSET_CLASS_OPTIONS.map(opt => (
                          <option key={opt.value} value={opt.value}>{assetClassLabel(opt.label)}</option>
                        ))}
                      </select>
                    </td>
                    <td className="num tabular text-muted">{a.weight_pct}%</td>
                    <td className="num tabular"><strong>{fmtMoney(a.balance)}</strong></td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </HorizontalDragStrip>
      </div>

      {/* Multi-Brokerage Holdings Table */}
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              {tr('Tracked Holdings', '已跟踪持仓')} ({selectedSlice ? `${filteredHoldings.length}/${holdings.length}` : holdings.length})
            </h2>
            <div className="card-subtitle">{tr('Live Robinhood MCP positions + custom holdings across Fidelity, Vanguard, Schwab, etc.', 'Robinhood 实时持仓 + Fidelity、Vanguard、Schwab 等手动持仓明细')}</div>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {selectedSliceObj && (
              <button type="button" className="btn btn-sm" onClick={() => setSelectedSlice(null)}>
                <X size={12} /> {tr('Clear filter', '清除筛选')} ({assetClassLabel(selectedSliceObj.label)})
              </button>
            )}
            <button type="button" className="btn btn-primary btn-sm" onClick={openAddHolding}>
              <Plus size={13} /> {tr('Add Holding', '添加持仓')}
            </button>
          </div>
        </div>

        <HorizontalDragStrip scrollClassName="table-wrap" ariaLabel={tr('Tracked holdings table', '已跟踪持仓明细表')} ignoreInteractive>
          <table className="data-table compact-table">
            <thead>
              <tr>
                <th>{tr('Symbol', '代码')}</th>
                <th>{tr('Brokerage', '券商')}</th>
                <th>{tr('Class', '类别')}</th>
                <th className="num">{tr('Qty', '数量')}</th>
                <th className="num">{tr('Avg Cost', '均价')}</th>
                <th className="num">{tr('Price', '现价')}</th>
                <th className="num">{tr('Value', '市值')}</th>
                <th className="num">{tr('Unrealized P&L', '浮动盈亏')}</th>
                <th className="num">{tr('Action', '操作')}</th>
              </tr>
            </thead>
            <tbody>
              {filteredHoldings.length === 0 ? (
                <tr>
                  <td colSpan={9} style={{ textAlign: 'center', padding: 18, color: 'var(--text-muted)', whiteSpace: 'normal' }}>
                    {selectedSlice ? (
                      <>
                        {isZh ? (
                          <>没有匹配 <strong>{assetClassLabel(selectedSliceObj?.label || selectedSlice)}</strong> 的持仓明细。</>
                        ) : (
                          <>No itemized holdings match <strong>{selectedSliceObj?.label || selectedSlice}</strong>.</>
                        )}{' '}
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelectedSlice(null)}>{tr('Clear filter', '清除筛选')}</button>
                      </>
                    ) : (
                      tr('No tracked holdings yet.', '暂无持仓明细。')
                    )}
                  </td>
                </tr>
              ) : (
                filteredHoldings.map(h => (
                  <tr key={h.id}>
                    <td>
                      <strong>{h.symbol}</strong>
                      {h.name && h.name !== h.symbol && (
                        <div style={{ fontSize: 10.5, color: 'var(--text-muted)', maxWidth: 130, overflow: 'hidden', textOverflow: 'ellipsis' }} title={h.name}>
                          {h.name}
                        </div>
                      )}
                    </td>
                    <td>
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}>
                        <span className="badge badge-slate" style={{ padding: '2px 6px', fontSize: 10.5 }}>{h.brokerage || 'Robinhood'}</span>
                        {h.account_mask && <span className="tabular text-muted" style={{ fontSize: 10.5 }}>••{h.account_mask}</span>}
                      </div>
                    </td>
                    <td>
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}>
                        <span className="badge badge-slate" style={{ padding: '2px 6px', fontSize: 10.5 }}>{isZh ? assetClassLabel(h.asset_class) : h.asset_class.toUpperCase()}</span>
                        {h.region === 'international' && <span className="badge badge-amber" style={{ padding: '1px 5px', fontSize: 10 }}>{tr('INTL', '国际')}</span>}
                      </div>
                    </td>
                    <td className="num tabular">{h.quantity.toLocaleString('en-US', { maximumFractionDigits: 4 })}</td>
                    <td className="num tabular">{fmtMoney(h.avg_cost)}</td>
                    <td className="num tabular">{fmtMoney(h.last_price)}</td>
                    <td className="num tabular"><strong>{fmtMoney(h.market_value)}</strong></td>
                    <td className={`num tabular ${h.unrealized_pnl >= 0 ? 'text-emerald' : 'text-rose'}`}>
                      <div style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-end', lineHeight: 1.25 }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontWeight: 600 }}>
                          {h.unrealized_pnl >= 0 ? <TrendingUp size={11} /> : <TrendingDown size={11} />}
                          {h.unrealized_pnl >= 0 ? '+' : ''}{fmtMoney(h.unrealized_pnl)}
                        </span>
                        <span style={{ fontSize: 10.5, opacity: 0.88 }}>{fmtPct(h.unrealized_pnl_pct, true)}</span>
                      </div>
                    </td>
                    <td className="num">
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <button
                          type="button"
                          className="icon-btn"
                          style={{ width: 26, height: 26 }}
                          aria-label={isZh ? `编辑 ${h.symbol}` : `Edit ${h.symbol}`}
                          title={isZh ? `编辑 ${h.symbol}` : `Edit ${h.symbol}`}
                          onClick={() => openEditHolding(h)}
                        >
                          <Edit3 size={12} />
                        </button>
                        {h.is_manual ? (
                          <InlineConfirmButton
                            ariaLabel={isZh ? `删除 ${h.symbol}` : `Delete ${h.symbol}`}
                            confirmLabel={tr('Confirm?', '确认？')}
                            icon={<Trash2 size={12} />}
                            onConfirm={() => onDeleteHolding(h.id)}
                          />
                        ) : (
                          <span className="badge badge-emerald" style={{ padding: '2px 6px', fontSize: 10.5 }}>{tr('Live', '实时')}</span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </HorizontalDragStrip>
      </div>

      {/* Add / Edit Holding Modal */}
      {holdingModal && (
        <div className="overlay center" {...overlayProps}>
          <div
            ref={dialogRef}
            tabIndex={-1}
            className="modal"
            style={{ maxWidth: 480 }}
            onClick={e => e.stopPropagation()}
            onKeyDown={e => { if (e.key === 'Enter' && (e.target as HTMLElement)?.tagName === 'INPUT') { e.preventDefault(); handleSaveHolding(); } }}
            role="dialog"
            aria-modal="true"
            aria-label={editingHolding ? (isZh ? `编辑持仓 ${editingHolding.symbol}` : `Edit Holding ${editingHolding.symbol}`) : tr('Add Investment Holding', '添加投资持仓')}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0, fontSize: 16 }}>
                {editingHolding ? `${tr('Edit Holding', '编辑持仓')} · ${editingHolding.symbol}` : tr('Add / Update Holding', '添加 / 更新持仓')}
              </h3>
              <button type="button" className="icon-btn" onClick={() => setHoldingModal(false)} aria-label={tr('Close', '关闭')}><X size={16} /></button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '110px 1fr', gap: 10 }}>
              <div className="field">
                <label htmlFor="h-sym">{tr('Symbol', '代码')}</label>
                <input
                  id="h-sym"
                  className="input"
                  placeholder="VTI / VXUS / BND"
                  value={symbol}
                  onChange={e => { setSymbol(e.target.value); setFormErr(null); }}
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="h-name">{tr('Name', '名称')}</label>
                <input id="h-name" className="input" placeholder="Vanguard Total Stock ETF" value={name} onChange={e => setName(e.target.value)} />
              </div>
            </div>

            <div className="form-grid-3">
              <div className="field">
                <label htmlFor="h-acct">{tr('Linked Account', '关联账户')}</label>
                <select
                  id="h-acct"
                  className="select"
                  value={accountId}
                  onChange={e => {
                    const nextId = e.target.value;
                    setAccountId(nextId);
                    const found = invAccounts.find(a => a.id === nextId);
                    if (found?.mask) setAccountMask(found.mask);
                    if (found?.institution && !brokerage) setBrokerage(found.institution);
                  }}
                >
                  <option value="">{tr('Other / Manual Brokerage', '其他 / 手动券商')}</option>
                  {invAccounts.map(a => <option key={a.id} value={a.id}>{a.institution} · {a.name}</option>)}
                </select>
              </div>
              <div className="field">
                <label htmlFor="h-brok">{tr('Brokerage Label', '券商名称')}</label>
                <input id="h-brok" className="input" placeholder="Fidelity / Vanguard / Schwab" value={brokerage} onChange={e => setBrokerage(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="h-mask">{tr('Account Mask', '账户尾号')}</label>
                <input id="h-mask" className="input tabular" placeholder={tr('e.g. 1234', '如 1234')} value={accountMask} onChange={e => setAccountMask(e.target.value)} />
              </div>
            </div>

            <div className="form-grid-2">
              <div className="field">
                <label htmlFor="h-cls">{tr('Asset Class', '资产类别')}</label>
                <select id="h-cls" className="select" value={assetClass} onChange={e => setAssetClass(e.target.value)}>
                  <option value="equity">{tr('Equity / Stock', '股票')}</option>
                  <option value="etf">{tr('ETF / Index Fund', 'ETF / 指数基金')}</option>
                  <option value="bond">{tr('Bond / Fixed Income', '债券 / 固收')}</option>
                  <option value="crypto">{tr('Crypto', '加密货币')}</option>
                  <option value="cash">{tr('Cash / Money Market', '现金 / 货币基金')}</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="h-reg">{tr('Region', '市场区域')}</label>
                <select id="h-reg" className="select" value={region} onChange={e => setRegion(e.target.value)}>
                  <option value="us">{tr('US', '美国')}</option>
                  <option value="international">{tr('International', '国际市场')}</option>
                  <option value="global">{tr('Global', '全球')}</option>
                  <option value="crypto">{tr('Crypto', '加密市场')}</option>
                </select>
              </div>
            </div>

            <div className="form-grid-3">
              <div className="field">
                <label htmlFor="h-qty">{tr('Quantity', '数量')}</label>
                <input
                  id="h-qty"
                  className="input tabular"
                  type="number"
                  step="0.0001"
                  min="0"
                  value={quantity}
                  onChange={e => { setQuantity(e.target.value); setFormErr(null); }}
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="h-avg">{tr('Avg Cost ($)', '平均成本 ($)')}</label>
                <input
                  id="h-avg"
                  className="input tabular"
                  type="number"
                  step="0.01"
                  min="0"
                  value={avgCost}
                  onChange={e => { setAvgCost(e.target.value); setFormErr(null); }}
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="h-px">{tr('Last Price ($)', '最新价 ($)')}</label>
                <input
                  id="h-px"
                  className="input tabular"
                  type="number"
                  step="0.01"
                  min="0"
                  value={lastPrice}
                  onChange={e => { setLastPrice(e.target.value); setFormErr(null); }}
                  required
                />
              </div>
            </div>

            {formErr && (
              <div role="alert" className="form-alert">
                {formErr}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn" onClick={() => setHoldingModal(false)}>{tr('Cancel', '取消')}</button>
              <button type="button" className="btn btn-primary" disabled={saving} onClick={handleSaveHolding}>
                {editingHolding ? tr('Update Holding', '更新持仓') : tr('Save Holding', '保存持仓')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
