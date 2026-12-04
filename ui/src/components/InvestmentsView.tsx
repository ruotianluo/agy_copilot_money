import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2, TrendingUp, TrendingDown, X, Edit3 } from 'lucide-react';
import type { Account, Holding, InvestmentsPanorama } from '../types';
import { fmtMoney, fmtMonthShort, fmtPct } from '../format';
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
  const [perfRange, setPerfRange] = useState<'3m' | '6m' | 'ytd' | 'all'>('all');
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
    let sliced = raw;
    if (perfRange === '3m') {
      sliced = raw.slice(-3);
    } else if (perfRange === '6m') {
      sliced = raw.slice(-6);
    } else if (perfRange === 'ytd') {
      const latestYr = raw[raw.length - 1]?.month?.slice(0, 4);
      sliced = latestYr ? raw.filter(p => p.month.startsWith(latestYr)) : raw;
    }
    if (sliced.length === 0) return [];
    const basePort = sliced[0].portfolio_pct;
    const baseSp = sliced[0].sp500_pct;
    return sliced.map(p => ({
      ...p,
      portfolio_rel: compoundRelReturn(p.portfolio_pct, basePort),
      sp500_rel: compoundRelReturn(p.sp500_pct, baseSp),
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
    if (investments.benchmark_source === 'real_spy') parts.push('Real SPY');
    if (investments.data_source === 'real_snapshots') {
      parts.push('Real Snapshots');
    } else if (investments.data_source === 'holdings_backtest') {
      parts.push(
        investments.covered_value
          ? `Tracked Holdings Backtest (${fmtMoney(investments.covered_value, true)})`
          : 'Tracked Holdings Backtest'
      );
    } else if (investments.data_source === 'insufficient_history') {
      parts.push('Insufficient History');
    } else if (series.some(p => p.estimated)) {
      parts.push('Estimated History');
    }
    return parts.join(' · ');
  }, [investments.benchmark_source, investments.data_source, investments.covered_value, series]);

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
      setFormErr('Please enter a ticker symbol (e.g. VTI, AAPL).');
      return;
    }
    const parsedQty = Number(quantity);
    if (quantity.trim() === '' || !Number.isFinite(parsedQty) || parsedQty <= 0) {
      setFormErr('Quantity must be a valid number greater than 0.');
      return;
    }
    if (avgCost.trim() === '' && lastPrice.trim() === '') {
      setFormErr('Please enter a valid non-negative price (Last Price or Avg Cost).');
      return;
    }
    const parsedAvg = avgCost.trim() !== '' ? Number(avgCost) : Number(lastPrice);
    const parsedPx = lastPrice.trim() !== '' ? Number(lastPrice) : Number(avgCost);
    if (!Number.isFinite(parsedAvg) || parsedAvg < 0 || !Number.isFinite(parsedPx) || parsedPx < 0) {
      setFormErr('Average cost and last price must be valid non-negative numbers.');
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
      setFormErr(String(err?.message || err || 'Failed to save holding.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <section className="kpi-strip">
        <div className="kpi-card">
          <div className="kpi-label">Total Portfolio Value</div>
          <div className="kpi-value tabular text-sky">{fmtMoney(investments.total_value, true)}</div>
          <div className="kpi-sub tabular">{fmtMoney(investments.total_value)} across {invAccounts.length} accounts</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Tracked Holdings P&amp;L</div>
          <div className={`kpi-value tabular ${investments.holdings_unrealized_pnl >= 0 ? 'text-emerald' : 'text-rose'}`}>
            {investments.holdings_unrealized_pnl >= 0 ? '+' : ''}{fmtMoney(investments.holdings_unrealized_pnl, true)}
          </div>
          <div className="kpi-sub tabular">
            {fmtPct(investments.holdings_unrealized_pnl_pct, true)} on {fmtMoney(investments.holdings_market_value, true)} itemized
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">
            <span>Return vs S&amp;P 500</span>
            <span className="badge badge-slate" style={{ padding: '1px 6px', fontSize: 10 }}>{perfRange.toUpperCase()}</span>
          </div>
          <div className={`kpi-value tabular ${!hasChartHistory ? 'text-muted' : kpiReturns.portfolioPct >= 0 ? 'text-emerald' : 'text-rose'}`}>
            {hasChartHistory ? fmtPct(kpiReturns.portfolioPct, true) : '—'}
          </div>
          <div className="kpi-sub" style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            {hasChartHistory ? (
              <>
                <span>S&amp;P 500 {hasBenchmark ? fmtPct(kpiReturns.sp500Pct, true) : 'N/A'}</span>
                {hasBenchmark && (
                  <span className={`badge tabular ${kpiReturns.alphaPct >= 0 ? 'badge-emerald' : 'badge-rose'}`} style={{ padding: '1px 6px', fontSize: 10.5 }}>
                    Alpha {fmtPct(kpiReturns.alphaPct, true)}
                  </span>
                )}
              </>
            ) : (
              <span>Insufficient history</span>
            )}
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Today&apos;s Change (Live)</div>
          <div className={`kpi-value tabular ${investments.holdings_day_change >= 0 ? 'text-emerald' : 'text-rose'}`}>
            {investments.holdings_day_change >= 0 ? '+' : ''}{fmtMoney(investments.holdings_day_change)}
          </div>
          <div className="kpi-sub">{holdings.length} tracked positions</div>
        </div>
      </section>

      <section className="bento-2">
        {/* Portfolio vs S&P 500 Curve */}
        <div className="card">
          <div className="card-header" style={{ flexWrap: 'wrap' }}>
            <div style={{ minWidth: 0, flex: '1 1 200px' }}>
              <h2 className="card-title" style={{ flexWrap: 'wrap' }}>
                <span>Portfolio Performance vs S&amp;P 500</span>
                {methodologyBadge && (
                  <span className="badge badge-slate" title={investments.methodology_note || methodologyBadge}>
                    {methodologyBadge}
                  </span>
                )}
              </h2>
              <div className="card-subtitle">
                {hasChartHistory && activePt ? (
                  <>
                    <strong>{fmtMonthShort(activePt.month)}</strong> · Portfolio{' '}
                    <strong className={activePt.portfolio_rel >= 0 ? 'text-emerald' : 'text-rose'}>
                      {fmtPct(activePt.portfolio_rel, true)}
                    </strong>
                    {hasBenchmark && (
                      <>
                        {' '}vs S&amp;P 500 <strong>{fmtPct(activePt.sp500_rel, true)}</strong>
                      </>
                    )}
                  </>
                ) : (
                  investments.methodology_note || 'Performance benchmark'
                )}
              </div>
            </div>
            <div className="month-pills" role="group" aria-label="Performance range" style={{ flexShrink: 0, maxWidth: '100%' }}>
              {(['3m', '6m', 'ytd', 'all'] as const).map(r => (
                <button
                  key={r}
                  type="button"
                  className={`pill-btn ${perfRange === r ? 'active' : ''}`}
                  aria-pressed={perfRange === r}
                  onClick={() => setPerfRange(r)}
                >
                  {r.toUpperCase()}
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
                {series.length === 1 ? `1 snapshot recorded (${fmtMonthShort(series[0].month)})` : 'Not enough historical data yet'}
              </div>
              <div style={{ color: 'var(--text-muted)', maxWidth: 420, margin: '0 auto' }}>
                {investments.methodology_note || 'Sync additional monthly snapshots or Robinhood holdings history to compare portfolio performance against the S&P 500.'}
              </div>
            </div>
          ) : (
            <>
              <div style={{ display: 'flex', gap: 14, fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 6, flexWrap: 'wrap' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <span style={{ width: 12, height: 2.5, background: '#10b981', display: 'inline-block' }} /> My Portfolio
                </span>
                {hasBenchmark && (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <span style={{ width: 12, height: 2, borderTop: '2px dashed #94a3b8', display: 'inline-block' }} /> S&amp;P 500 (SPY)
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
                          {fmtMonthShort(p.month)}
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
              <h2 className="card-title">Cross-Brokerage Allocation</h2>
              <div className="card-subtitle">All {invAccounts.length} accounts &amp; holdings combined · Click a slice to filter</div>
            </div>
            {selectedSliceObj && (
              <button type="button" className="btn btn-sm" onClick={() => setSelectedSlice(null)}>
                <X size={12} /> Clear filter: {selectedSliceObj.label}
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
              <text x="50%" y="47%" textAnchor="middle" fontSize="11" fill="var(--text-muted)">Total</text>
              <text x="50%" y="59%" textAnchor="middle" fontSize="15" fontWeight="750" fill="var(--text-primary)">
                {fmtMoney(investments.total_value, true)}
              </text>
            </svg>

            <div style={{ flex: 1, minWidth: 190, display: 'flex', flexDirection: 'column', gap: 4 }}>
              {investments.allocation.length === 0 ? (
                <div style={{ fontSize: 12.5, color: 'var(--text-muted)', padding: '8px 4px' }}>
                  No investment accounts or holdings allocated yet. Add a holding or brokerage account to see allocation breakdown.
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
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.label}</span>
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
              All Brokerage &amp; Retirement Accounts ({selectedSlice ? `${filteredAccountRows.length}/${invAccounts.length}` : invAccounts.length})
            </h2>
            <div className="card-subtitle">Assign each account&apos;s primary asset class to refine your global allocation pie</div>
          </div>
          {selectedSliceObj && (
            <button type="button" className="btn btn-sm" onClick={() => setSelectedSlice(null)}>
              <X size={12} /> Clear filter ({selectedSliceObj.label})
            </button>
          )}
        </div>
        <HorizontalDragStrip scrollClassName="table-wrap" ariaLabel="Brokerage and retirement accounts table" ignoreInteractive>
          <table className="data-table">
            <thead>
              <tr>
                <th>Institution</th>
                <th>Account</th>
                <th>Asset Class</th>
                <th className="num">Weight</th>
                <th className="num">Balance</th>
              </tr>
            </thead>
            <tbody>
              {filteredAccountRows.length === 0 ? (
                <tr>
                  <td colSpan={5} style={{ textAlign: 'center', padding: 18, color: 'var(--text-muted)', whiteSpace: 'normal' }}>
                    {selectedSlice ? (
                      <>
                        No brokerage accounts are directly assigned to <strong>{selectedSliceObj?.label || selectedSlice}</strong> — matching positions are filtered in Tracked Holdings below.{' '}
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelectedSlice(null)}>Clear filter</button>
                      </>
                    ) : (
                      'No investment accounts synced yet.'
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
                        aria-label={`Asset class for ${a.name}`}
                        value={a.asset_category}
                        onChange={e => { onUpdateAccountClass(a.id, e.target.value).catch(() => {}); }}
                      >
                        {ASSET_CLASS_OPTIONS.map(opt => (
                          <option key={opt.value} value={opt.value}>{opt.label}</option>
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
              Tracked Holdings ({selectedSlice ? `${filteredHoldings.length}/${holdings.length}` : holdings.length})
            </h2>
            <div className="card-subtitle">Live Robinhood MCP positions + custom holdings across Fidelity, Vanguard, Schwab, etc.</div>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {selectedSliceObj && (
              <button type="button" className="btn btn-sm" onClick={() => setSelectedSlice(null)}>
                <X size={12} /> Clear filter ({selectedSliceObj.label})
              </button>
            )}
            <button type="button" className="btn btn-primary btn-sm" onClick={openAddHolding}>
              <Plus size={13} /> Add Holding
            </button>
          </div>
        </div>

        <HorizontalDragStrip scrollClassName="table-wrap" ariaLabel="Tracked holdings table" ignoreInteractive>
          <table className="data-table compact-table">
            <thead>
              <tr>
                <th>Symbol</th>
                <th>Brokerage</th>
                <th>Class</th>
                <th className="num">Qty</th>
                <th className="num">Avg Cost</th>
                <th className="num">Price</th>
                <th className="num">Value</th>
                <th className="num">Unrealized P&amp;L</th>
                <th className="num">Action</th>
              </tr>
            </thead>
            <tbody>
              {filteredHoldings.length === 0 ? (
                <tr>
                  <td colSpan={9} style={{ textAlign: 'center', padding: 18, color: 'var(--text-muted)', whiteSpace: 'normal' }}>
                    {selectedSlice ? (
                      <>
                        No itemized holdings match <strong>{selectedSliceObj?.label || selectedSlice}</strong>.{' '}
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelectedSlice(null)}>Clear filter</button>
                      </>
                    ) : (
                      'No tracked holdings yet.'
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
                        <span className="badge badge-slate" style={{ padding: '2px 6px', fontSize: 10.5 }}>{h.asset_class.toUpperCase()}</span>
                        {h.region === 'international' && <span className="badge badge-amber" style={{ padding: '1px 5px', fontSize: 10 }}>INTL</span>}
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
                          aria-label={`Edit ${h.symbol}`}
                          title={`Edit ${h.symbol}`}
                          onClick={() => openEditHolding(h)}
                        >
                          <Edit3 size={12} />
                        </button>
                        {h.is_manual ? (
                          <InlineConfirmButton
                            ariaLabel={`Delete ${h.symbol}`}
                            confirmLabel="Confirm?"
                            icon={<Trash2 size={12} />}
                            onConfirm={() => onDeleteHolding(h.id)}
                          />
                        ) : (
                          <span className="badge badge-emerald" style={{ padding: '2px 6px', fontSize: 10.5 }}>Live</span>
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
            aria-label={editingHolding ? `Edit Holding ${editingHolding.symbol}` : 'Add Investment Holding'}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0, fontSize: 16 }}>
                {editingHolding ? `Edit Holding · ${editingHolding.symbol}` : 'Add / Update Holding'}
              </h3>
              <button type="button" className="icon-btn" onClick={() => setHoldingModal(false)} aria-label="Close"><X size={16} /></button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '110px 1fr', gap: 10 }}>
              <div className="field">
                <label htmlFor="h-sym">Symbol</label>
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
                <label htmlFor="h-name">Name</label>
                <input id="h-name" className="input" placeholder="Vanguard Total Stock ETF" value={name} onChange={e => setName(e.target.value)} />
              </div>
            </div>

            <div className="form-grid-3">
              <div className="field">
                <label htmlFor="h-acct">Linked Account</label>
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
                  <option value="">Other / Manual Brokerage</option>
                  {invAccounts.map(a => <option key={a.id} value={a.id}>{a.institution} · {a.name}</option>)}
                </select>
              </div>
              <div className="field">
                <label htmlFor="h-brok">Brokerage Label</label>
                <input id="h-brok" className="input" placeholder="Fidelity / Vanguard / Schwab" value={brokerage} onChange={e => setBrokerage(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="h-mask">Account Mask</label>
                <input id="h-mask" className="input tabular" placeholder="e.g. 1234" value={accountMask} onChange={e => setAccountMask(e.target.value)} />
              </div>
            </div>

            <div className="form-grid-2">
              <div className="field">
                <label htmlFor="h-cls">Asset Class</label>
                <select id="h-cls" className="select" value={assetClass} onChange={e => setAssetClass(e.target.value)}>
                  <option value="equity">Equity / Stock</option>
                  <option value="etf">ETF / Index Fund</option>
                  <option value="bond">Bond / Fixed Income</option>
                  <option value="crypto">Crypto</option>
                  <option value="cash">Cash / Money Market</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="h-reg">Region</label>
                <select id="h-reg" className="select" value={region} onChange={e => setRegion(e.target.value)}>
                  <option value="us">US</option>
                  <option value="international">International</option>
                  <option value="global">Global</option>
                  <option value="crypto">Crypto</option>
                </select>
              </div>
            </div>

            <div className="form-grid-3">
              <div className="field">
                <label htmlFor="h-qty">Quantity</label>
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
                <label htmlFor="h-avg">Avg Cost ($)</label>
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
                <label htmlFor="h-px">Last Price ($)</label>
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
              <button type="button" className="btn" onClick={() => setHoldingModal(false)}>Cancel</button>
              <button type="button" className="btn btn-primary" disabled={saving} onClick={handleSaveHolding}>
                {editingHolding ? 'Update Holding' : 'Save Holding'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
