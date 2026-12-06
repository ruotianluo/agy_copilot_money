export function fmtMoney(val: number | null | undefined, compact = false): string {
  const n = Number(val || 0);
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (compact) {
    if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
    if (abs >= 10_000) return `${sign}$${(abs / 1_000).toFixed(1)}K`;
  }
  return `${sign}$${abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function fmtLiability(val: number | null | undefined, compact = false): string {
  const n = Number(val || 0);
  if (Math.abs(n) < 0.005) return fmtMoney(0, compact);
  if (n > 0) return `-${fmtMoney(n, compact)}`;
  return fmtMoney(Math.abs(n), compact);
}

export function fmtAxisMoney(val: number | null | undefined): string {
  const n = Number(val || 0);
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(abs >= 10_000 ? 0 : 1)}K`;
  return `${sign}$${Math.round(abs)}`;
}

export function fmtMonthLabel(
  ym: string,
  customStart?: string | null,
  customEnd?: string | null,
  lang: 'en' | 'zh' = 'en'
): string {
  if (ym === '30d') return lang === 'zh' ? '近30天' : 'Last 30d';
  if (ym === 'all') return lang === 'zh' ? '全部时间' : 'All Time';
  if (ym === 'custom') {
    if (customStart && customEnd) return `${customStart} → ${customEnd}`;
    return lang === 'zh' ? '自定义范围' : 'Custom Range';
  }
  const [y, m] = String(ym || '').split('-').map(Number);
  if (!y || !m) return ym || '';
  if (lang === 'zh') return `${y}年${m}月`;
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${names[m - 1]} ${y}`;
}

export function fmtMonthShort(ym: string, lang: 'en' | 'zh' = 'en'): string {
  const [y, m] = String(ym || '').split('-').map(Number);
  if (!y || !m) return ym || '';
  if (lang === 'zh') return `${String(y).slice(-2)}/${m}月`;
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${names[m - 1]} '${String(y).slice(-2)}`;
}

export function fmtShortDate(iso: string, lang: 'en' | 'zh' = 'en'): string {
  if (!iso) return '';
  const parts = iso.slice(0, 10).split('-').map(Number);
  if (parts.length !== 3) return iso;
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  if (lang === 'zh') {
    return dt.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric', weekday: 'short', timeZone: 'UTC' });
  }
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', weekday: 'short', timeZone: 'UTC' });
}

export function fmtAccountLabel(name?: string | null, mask?: string | null): string {
  const n = (name || '').trim();
  const m = (mask || '').trim();
  if (!m) return n;
  if (n.includes(m)) return n;
  return `${n} ••${m}`;
}

export function fmtPct(val: number | null | undefined, showSign = false): string {
  const n = Number(val || 0);
  const sign = showSign && n > 0 ? '+' : '';
  return `${sign}${n.toFixed(1)}%`;
}

export function resolveDefaultCategoryId(
  categories: { id: string; is_hidden?: boolean }[],
  preferredId: string
): string {
  const visible = categories.filter(c => !c.is_hidden);
  const pool = visible.length > 0 ? visible : categories;
  if (pool.some(c => c.id === preferredId)) return preferredId;
  if (categories.some(c => c.id === preferredId)) return preferredId;
  if (pool.some(c => c.id === 'other')) return 'other';
  return pool[0]?.id || categories[0]?.id || 'other';
}

export function triggerTextDownload(filename: string, content: string, mime = 'text/csv;charset=utf-8') {
  try {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch {
    return false;
  }
}
