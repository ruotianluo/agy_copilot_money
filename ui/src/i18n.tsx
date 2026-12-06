import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { fmtMonthLabel, fmtMonthShort, fmtShortDate } from './format';

export type Lang = 'en' | 'zh';

const STORAGE_KEY = 'agy_copilot_lang';

const BUILTIN_CATEGORY_ZH: Record<string, string> = {
  housing: '住房与房租',
  groceries: '超市买菜',
  dining: '餐饮饮品',
  kids_education: '育儿与教育',
  shopping: '购物消费',
  travel: '旅行滑雪',
  entertainment: '休闲娱乐',
  transportation: '交通停车',
  bills_utilities: '账单保险',
  health_wellness: '医疗健康',
  subscriptions: '订阅会员',
  gifts_donations: '礼品家庭',
  services: '居家服务',
  other: '其他',
  taxes: '税务',
};

const BUILTIN_CATEGORY_NAME_ZH: Record<string, string> = {
  'housing & rent': '住房与房租',
  groceries: '超市买菜',
  'dining & drinks': '餐饮饮品',
  'kids & education': '育儿与教育',
  shopping: '购物消费',
  'travel & ski': '旅行滑雪',
  entertainment: '休闲娱乐',
  'auto & parking': '交通停车',
  'bills & insurance': '账单保险',
  'health & wellness': '医疗健康',
  subscriptions: '订阅会员',
  'gifts & family': '礼品家庭',
  'gifts & donations': '礼品捐赠',
  'services & home': '居家服务',
  other: '其他',
  taxes: '税务',
};

const BUILTIN_GROUP_ZH: Record<string, string> = {
  essentials: '日常必需',
  lifestyle: '生活品质',
  family: '家庭育儿',
  other: '其他',
  'taxes & other': '税务与其他',
  'savings & goals': '储蓄目标',
  uncategorized: '未分类',
  general: '常规',
};

const ACCOUNT_GROUP_ZH: Record<string, string> = {
  cash: '现金账户',
  credit: '信用卡',
  investments: '投资与退休',
  real_estate: '房产资产',
  vehicles: '车辆资产',
  other_assets: '其他资产',
  loans: '贷款负债',
};

const ACCOUNT_GROUP_EN: Record<string, string> = {
  cash: 'Cash',
  credit: 'Credit Cards',
  investments: 'Investments',
  real_estate: 'Real Estate',
  vehicles: 'Vehicles',
  other_assets: 'Other Assets',
  loans: 'Loans',
};

const TX_TYPE_ZH: Record<string, string> = {
  regular: '消费支出',
  income: '收入',
  transfer: '内部转账',
  investment: '投资交易',
};

const TX_TYPE_EN: Record<string, string> = {
  regular: 'Spending',
  income: 'Income',
  transfer: 'Transfer',
  investment: 'Investment',
};

const FREQ_ZH: Record<string, string> = {
  weekly: '每周',
  biweekly: '每两周',
  monthly: '每月',
  quarterly: '每季度',
  annual: '每年',
};

const FREQ_EN: Record<string, string> = {
  weekly: 'Weekly',
  biweekly: 'Biweekly',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  annual: 'Annual',
};

const RECURRING_STATUS_ZH: Record<string, string> = {
  paid: '已支付',
  upcoming: '即将到期',
  overdue: '已逾期',
  skipped: '已跳过',
  not_due: '本期无账单',
};

const RECURRING_STATUS_EN: Record<string, string> = {
  paid: 'Paid',
  upcoming: 'Upcoming',
  overdue: 'Overdue',
  skipped: 'Skipped',
  not_due: 'Not Due',
};

const ASSET_CLASS_ZH: Record<string, string> = {
  'us equities': '美股个股',
  equity: '美股个股',
  '401(k) & retirement': '401(k) 与退休金',
  retirement: '401(k) 与退休金',
  'etfs & index': 'ETF 与指数基金',
  etf: 'ETF 与指数基金',
  'brokerage cash': '券商现金',
  cash: '现金',
  international: '国际市场',
  crypto: '加密货币',
  'fixed income': '固定收益',
  bond: '债券/固收',
  other: '其他',
};

function readInitialLang(): Lang {
  if (typeof window !== 'undefined') {
    try {
      const q = new URLSearchParams(window.location.search).get('lang');
      if (q === 'zh' || q === 'zh-CN' || q === 'zh-Hans') return 'zh';
      if (q === 'en') return 'en';
    } catch {
      // ignore invalid URL search
    }
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved === 'zh' || saved === 'en') return saved;
    } catch {
      // localStorage may throw SecurityError inside strict sandbox="allow-scripts" iframe
    }
  }
  return 'en';
}

export interface I18nContextValue {
  lang: Lang;
  isZh: boolean;
  setLang: (lang: Lang) => void;
  toggleLang: () => void;
  tr: (en: string, zh: string) => string;
  catName: (cat?: { id?: string; name?: string } | string | null) => string;
  groupName: (name?: string | null) => string;
  acctGroupLabel: (group: string) => string;
  txTypeLabel: (txType: string) => string;
  freqLabel: (freq: string) => string;
  statusLabel: (status: string) => string;
  assetClassLabel: (cls: string) => string;
  fmtMonth: (ym: string, customStart?: string | null, customEnd?: string | null) => string;
  fmtMonthCompact: (ym: string) => string;
  fmtDate: (iso: string) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<Lang>(readInitialLang);

  const setLang = useCallback((next: Lang) => {
    setLangState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore inside strict sandboxed iframe
    }
  }, []);

  const toggleLang = useCallback(() => {
    setLangState(prev => {
      const next: Lang = prev === 'en' ? 'zh' : 'en';
      try {
        window.localStorage.setItem(STORAGE_KEY, next);
      } catch {
        // ignore inside strict sandboxed iframe
      }
      return next;
    });
  }, []);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
      document.documentElement.setAttribute('data-lang', lang);
    }
  }, [lang]);

  const value = useMemo<I18nContextValue>(() => {
    const isZh = lang === 'zh';
    const tr = (en: string, zh: string) => (isZh ? zh : en);

    const catName = (cat?: { id?: string; name?: string } | string | null): string => {
      if (!cat) return isZh ? '未分类' : 'Uncategorized';
      if (typeof cat === 'string') {
        if (!isZh) return cat;
        return BUILTIN_CATEGORY_ZH[cat] || BUILTIN_CATEGORY_NAME_ZH[cat.trim().toLowerCase()] || cat;
      }
      const rawName = cat.name || cat.id || '';
      if (!isZh) return rawName || 'Uncategorized';
      if (cat.id && BUILTIN_CATEGORY_ZH[cat.id]) return BUILTIN_CATEGORY_ZH[cat.id];
      const byName = BUILTIN_CATEGORY_NAME_ZH[rawName.trim().toLowerCase()];
      return byName || rawName || '未分类';
    };

    const groupName = (name?: string | null): string => {
      const raw = (name || '').trim();
      if (!raw) return isZh ? '其他' : 'Other';
      if (!isZh) return raw;
      return BUILTIN_GROUP_ZH[raw.toLowerCase()] || raw;
    };

    const acctGroupLabel = (group: string): string => {
      const key = String(group || '').toLowerCase();
      return isZh ? (ACCOUNT_GROUP_ZH[key] || group) : (ACCOUNT_GROUP_EN[key] || group);
    };

    const txTypeLabel = (txType: string): string => {
      const key = String(txType || '').toLowerCase();
      return isZh ? (TX_TYPE_ZH[key] || txType) : (TX_TYPE_EN[key] || txType);
    };

    const freqLabel = (freq: string): string => {
      const key = String(freq || '').toLowerCase();
      return isZh ? (FREQ_ZH[key] || freq) : (FREQ_EN[key] || freq);
    };

    const statusLabel = (status: string): string => {
      const key = String(status || '').toLowerCase();
      return isZh ? (RECURRING_STATUS_ZH[key] || status) : (RECURRING_STATUS_EN[key] || status);
    };

    const assetClassLabel = (cls: string): string => {
      const key = String(cls || '').trim().toLowerCase();
      if (!isZh) return cls;
      return ASSET_CLASS_ZH[key] || cls;
    };

    const fmtMonth = (ym: string, customStart?: string | null, customEnd?: string | null) =>
      fmtMonthLabel(ym, customStart, customEnd, lang);

    const fmtMonthCompact = (ym: string) => fmtMonthShort(ym, lang);

    const fmtDate = (iso: string) => fmtShortDate(iso, lang);

    return {
      lang,
      isZh,
      setLang,
      toggleLang,
      tr,
      catName,
      groupName,
      acctGroupLabel,
      txTypeLabel,
      freqLabel,
      statusLabel,
      assetClassLabel,
      fmtMonth,
      fmtMonthCompact,
      fmtDate,
    };
  }, [lang, setLang, toggleLang]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
};

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    // Graceful fallback if ever rendered outside provider in isolated unit tests
    return {
      lang: 'en',
      isZh: false,
      setLang: () => {},
      toggleLang: () => {},
      tr: (en) => en,
      catName: (cat) => (typeof cat === 'string' ? cat : cat?.name || cat?.id || 'Uncategorized'),
      groupName: (name) => name || 'Other',
      acctGroupLabel: (g) => ACCOUNT_GROUP_EN[g] || g,
      txTypeLabel: (t) => TX_TYPE_EN[t] || t,
      freqLabel: (f) => FREQ_EN[f] || f,
      statusLabel: (s) => RECURRING_STATUS_EN[s] || s,
      assetClassLabel: (c) => c,
      fmtMonth: (ym, s, e) => fmtMonthLabel(ym, s, e, 'en'),
      fmtMonthCompact: (ym) => fmtMonthShort(ym, 'en'),
      fmtDate: (iso) => fmtShortDate(iso, 'en'),
    };
  }
  return ctx;
}
