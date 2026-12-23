export type TabId =
  | 'dashboard'
  | 'cashflow'
  | 'transactions'
  | 'categories'
  | 'recurrings'
  | 'investments'
  | 'goals'
  | 'accounts';

export interface Category {
  id: string;
  name: string;
  emoji: string;
  color: string;
  parent_group: string;
  monthly_budget: number;
  rollover_enabled: boolean;
  rollover_balance: number;
  rollover_start_month?: string | null;
  sort_order: number;
  is_hidden?: boolean;
  exclude_from_budget?: boolean;
}

export interface RolloverTrailPoint {
  month: string;
  budget: number;
  spent: number;
  delta: number;
  carry: number;
}

export interface CategoryHistoryPoint {
  month: string;
  spent: number;
}

export interface CategoryBudget extends Category {
  spent: number;
  gross_spent?: number;
  prev_spent: number;
  tx_count: number;
  computed_rollover: number;
  rollover_trail?: RolloverTrailPoint[];
  effective_budget: number;
  left: number;
  pct: number;
  avg_6m: number;
  avg_12m: number;
  history_12m: CategoryHistoryPoint[];
  status: 'ok' | 'warning' | 'over' | 'excluded';
  is_period_aggregate?: boolean;
  over_budget?: boolean;
  share_pct?: number;
}

export type AccountGroup =
  | 'cash'
  | 'investments'
  | 'real_estate'
  | 'vehicles'
  | 'other_assets'
  | 'credit'
  | 'loans';

export interface Account {
  id: string;
  name: string;
  institution: string;
  account_group: AccountGroup;
  type: string;
  subtype: string;
  mask: string;
  alt_mask?: string;
  balance: number;
  credit_limit: number | null;
  currency: string;
  source: string;
  is_manual?: boolean;
  is_hidden?: boolean;
  asset_category?: string;
  notes?: string;
  last_synced_at: string;
}

export interface LinkedReimbursement {
  id: string;
  date: string;
  merchant: string;
  amount: number;
}

export interface Transaction {
  id: string;
  external_id: string | null;
  date: string;
  datetime: string | null;
  raw_merchant: string;
  merchant: string;
  amount: number;
  net_amount?: number;
  reimbursed_total?: number;
  reimburses_tx_id?: string | null;
  reimbursement_amount?: number;
  linked_reimbursements?: LinkedReimbursement[];
  receipt_id?: string | null;
  receipt_summary?: string | null;
  receipt_items_count?: number;
  currency: string;
  account_id: string | null;
  account_name: string;
  account_mask: string;
  tx_type: 'regular' | 'income' | 'transfer' | 'investment';
  category_id: string;
  original_category: string;
  pending: boolean;
  reviewed: boolean;
  excluded?: boolean;
  split_parent_id?: string | null;
  is_recurring: boolean;
  is_manual?: boolean;
  notes: string;
  tags: string[];
  source: string;
  category: { id: string; name: string; emoji: string; color: string; parent_group?: string };
}

export interface Holding {
  id: string;
  account_id?: string | null;
  account_mask: string;
  brokerage?: string;
  region?: string;
  symbol: string;
  name: string;
  asset_class: 'equity' | 'etf' | 'bond' | 'crypto' | 'cash';
  quantity: number;
  avg_cost: number;
  last_price: number;
  prev_close: number;
  market_value: number;
  cost_basis: number;
  unrealized_pnl: number;
  unrealized_pnl_pct: number;
  day_change: number;
  day_change_pct: number;
  is_manual?: boolean;
}

export interface AllocationSlice {
  key: string;
  label: string;
  color: string;
  value: number;
  pct: number;
}

export interface PerformancePoint {
  month: string;
  portfolio_pct: number;
  sp500_pct: number;
  portfolio_value: number;
  estimated?: boolean;
}

export interface BrokerageAccountSummary {
  id: string;
  name: string;
  mask: string;
  subtype: string;
  balance: number;
  asset_category: string;
  weight_pct: number;
}

export interface BrokerageGroup {
  institution: string;
  balance: number;
  account_count: number;
  weight_pct: number;
  accounts: BrokerageAccountSummary[];
}

export interface RealizedPnlSummary {
  as_of: string;
  source?: string;
  computed?: boolean;
  actual_ytd_gain?: number;
  actual_ytd_twr_pct?: number;
  ytd_gain: number;
  ytd_rate_pct?: number;
  three_month_gain?: number;
  three_month_rate_pct?: number;
  recent_30d_gain?: number;
  recent_window_label?: string;
  accounts_covered?: string[];
}

export interface InvestmentsPanorama {
  total_value: number;
  holdings_market_value: number;
  holdings_cost_basis: number;
  holdings_unrealized_pnl: number;
  holdings_unrealized_pnl_pct: number;
  holdings_day_change: number;
  realized_pnl?: RealizedPnlSummary | null;
  portfolio_return_pct: number;
  sp500_return_pct: number;
  alpha_pct: number;
  data_source?: 'real_snapshots' | 'holdings_backtest' | 'insufficient_history';
  benchmark_source?: 'real_spy' | 'none';
  covered_value?: number;
  methodology_note?: string;
  allocation: AllocationSlice[];
  performance_series: PerformancePoint[];
  brokerages: BrokerageGroup[];
}

export interface RecurringPayment {
  id: string;
  date: string;
  amount: number;
  account_name: string;
}

export interface Recurring {
  id: string;
  merchant: string;
  match_pattern: string;
  category_id: string;
  expected_amount: number;
  frequency: string;
  due_day: number;
  due_date_in_month: string;
  next_due_date: string;
  overdue_date?: string | null;
  last_paid_date: string;
  last_paid_amount: number;
  account_name: string;
  active: boolean;
  is_manual?: boolean;
  skipped_months: string[];
  notes?: string;
  month_status: 'paid' | 'upcoming' | 'overdue' | 'skipped' | 'not_due';
  matched_tx: { id: string; date: string; amount: number; merchant: string; account_name: string } | null;
  payment_history: RecurringPayment[];
  price_change_pct: number;
  category: { id: string; name: string; emoji: string; color: string };
}

export interface Rule {
  id: string;
  match_pattern: string;
  match_field?: string;
  min_amount?: number | null;
  max_amount?: number | null;
  account_id?: string | null;
  direction?: string;
  rename_to: string | null;
  category_id: string | null;
  tx_type: string | null;
  mark_recurring: number;
  add_tags?: string[];
  priority: number;
}

export interface Goal {
  id: string;
  name: string;
  emoji: string;
  color: string;
  target_amount: number;
  current_amount: number;
  remaining: number;
  pct: number;
  target_date: string | null;
  account_id: string | null;
  linked_account_name: string | null;
  use_account_balance: boolean;
  monthly_contribution: number;
  months_left: number | null;
  required_monthly: number;
  on_track: boolean;
  notes: string;
  is_completed: boolean;
}

export interface TagReport {
  tag: string;
  tx_count: number;
  gross_spent: number;
  net_spent: number;
  reimbursed: number;
  income: number;
  first_date: string;
  last_date: string;
  top_category: { id: string; name: string; emoji: string; color: string };
}

export interface ReceiptLineItem {
  name: string;
  quantity: number;
  price: number;
  suggested_category: string;
}

export interface OrderReceipt {
  id: string;
  vendor: string;
  order_id: string;
  order_date: string;
  total_amount: number;
  items: ReceiptLineItem[];
  summary: string;
  source: string;
  email_subject?: string | null;
  matched_tx_id: string | null;
  match_confidence: number;
  status: 'matched' | 'unmatched';
  is_split?: boolean;
}

export interface AnomalyAlert {
  key: string;
  type: 'budget_over' | 'budget_warn' | 'price_hike' | 'large_charge' | 'duplicate';
  severity: 'high' | 'medium' | 'low';
  title: string;
  detail: string;
  amount?: number;
  category_id?: string;
  tx_id?: string;
  recurring_id?: string;
  date?: string;
  dismissed: boolean;
}

export interface AutoSyncConfig {
  enabled: boolean;
  frequency: 'hourly' | 'every_6h' | 'daily' | 'weekly' | 'manual';
  time_of_day: string;
  digest_frequency: 'weekly' | 'monthly' | 'off';
  digest_day: string;
  digest_email: string;
  auto_send_digest?: boolean;
  auto_match_receipts: boolean;
  last_digest_period?: string | null;
  last_run_at: string | null;
  last_run_status: string | null;
}

export interface MonthlyOverviewPoint {
  month: string;
  spent: number;
  excluded_spent?: number;
  income: number;
  net_cash_flow: number;
  savings_rate_pct: number;
  transfers: number;
  tx_count: number;
  is_partial?: boolean;
}

export interface PacePoint {
  day: number;
  ideal: number;
  actual: number | null;
  prevMonth: number;
}

export interface NetWorthSnapshot {
  date: string;
  net_worth: number;
  cash_total: number;
  investments_total: number;
  manual_assets_total?: number;
  credit_total: number;
  loans_total: number;
  credit_score?: number;
}

export interface NetWorthHistoryPoint {
  date: string;
  month: string;
  net_worth: number;
  cash_total: number;
  investments_total: number;
  manual_assets_total: number;
  credit_total: number;
  loans_total: number;
  estimated: boolean;
}

export interface AccountHistoryPoint {
  date: string;
  month: string;
  balance: number;
  estimated: boolean;
}

export interface SyncRun {
  id: string;
  source: string;
  status: string;
  accounts_upserted: number;
  txs_inserted: number;
  txs_updated: number;
  txs_deduped: number;
  checksum_ok: number;
  notes: string;
  ran_at: string;
}

export interface DashboardSummary {
  net_worth: number;
  total_assets: number;
  total_liabilities: number;
  cash_total: number;
  investments_total: number;
  manual_assets_total: number;
  credit_total: number;
  loans_total: number;
  credit_limit_total: number;
  credit_utilization_pct: number;
  total_spent: number;
  excluded_category_spent: number;
  total_income: number;
  net_cash_flow: number;
  savings_rate_pct: number;
  total_budget: number;
  total_effective_budget: number;
  left_to_spend: number;
  left_to_spend_effective?: number;
  left_to_spend_base?: number;
  is_single_month?: boolean;
  period_months?: number;
  avg_monthly_spend?: number;
  is_partial_month?: boolean;
  savings_rate_partial?: boolean;
  ideal_spent_today: number;
  pace_delta: number;
  to_review_count: number;
  excluded_count?: number;
  active_alerts_count: number;
  transfer_volume: number;
  account_count: number;
  transaction_count: number;
  returned_transaction_count?: number;
  total_tx_count: number;
  transactions_truncated?: boolean;
  credit_score?: { score: number; provider: string; updated: string };
  notion_hub?: { page_id: string; url: string; title: string; synced_at: string } | null;
}

export interface QueryTransactionsParams {
  month?: string;
  start_date?: string;
  end_date?: string;
  as_of?: string;
  search?: string;
  category_id?: string;
  account_id?: string;
  tx_type?: 'all' | 'regular' | 'income' | 'transfer' | 'investment';
  tag?: string;
  review_filter?: 'all' | 'unreviewed' | 'reviewed';
  excluded?: boolean;
  limit?: number;
  offset?: number;
}

export interface ExportCsvParams {
  kind: 'transactions' | 'cashflow' | 'budgets' | 'tags';
  month?: string;
  start_date?: string;
  end_date?: string;
  tag?: string;
  category_id?: string;
  account_id?: string;
  search?: string;
  tx_type?: 'all' | 'regular' | 'income' | 'transfer' | 'investment';
  review_filter?: 'all' | 'unreviewed' | 'reviewed';
  excluded?: boolean;
}

export interface QueryTransactionsResult {
  transactions: Transaction[];
  total_count: number;
  net_spending: number;
  has_more: boolean;
  limit: number;
  offset: number;
}

export interface DashboardState {
  as_of: string;
  selected_month: string;
  custom_start?: string | null;
  custom_end?: string | null;
  rolling_30d_start?: string;
  pace_month: string;
  prev_month: string;
  available_months: string[];
  monthly_overview: MonthlyOverviewPoint[];
  initial_tab?: TabId;
  explicit_month?: boolean;
  summary: DashboardSummary;
  pace_series: PacePoint[];
  category_budgets: CategoryBudget[];
  to_review: Transaction[];
  transactions: Transaction[];
  accounts: Account[];
  hidden_accounts?: Account[];
  holdings: Holding[];
  investments: InvestmentsPanorama;
  recurrings: Recurring[];
  all_recurrings: Recurring[];
  rules: Rule[];
  goals: Goal[];
  tag_reports: TagReport[];
  period_tag_reports?: TagReport[];
  order_receipts: OrderReceipt[];
  anomalies: AnomalyAlert[];
  auto_sync_config: AutoSyncConfig;
  net_worth_snapshots: NetWorthSnapshot[];
  net_worth_history: NetWorthHistoryPoint[];
  sync_runs: SyncRun[];
  dev_blocked_tools?: string[];
  last_import_result?: Record<string, unknown>;
  last_action_result?: Record<string, unknown>;
}
