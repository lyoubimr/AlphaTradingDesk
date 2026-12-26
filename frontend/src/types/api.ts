// ── API Types ─────────────────────────────────────────────────────────────
// TypeScript types aligned with backend Pydantic schemas.
// Update here when backend schemas change.

// ── Profiles ──────────────────────────────────────────────────────────────

export interface Profile {
  id: number
  name: string
  market_type: 'CFD' | 'Crypto'
  // Phase 7: 'contracts' (leverage / futures) | 'spot' (quantity-based, no leverage)
  account_type: 'contracts' | 'spot'
  broker_id: number | null
  currency: string | null
  capital_start: string   // Decimal serialised as string by FastAPI
  capital_current: string
  risk_percentage_default: string
  max_concurrent_risk_pct: string
  // Win-rate stats — updated atomically on every trade close (same tx as capital)
  // ALL closed trades of this profile, regardless of strategy.
  trades_count: number
  win_count: number
  // WR counting threshold — trades with abs(pnl%) < this are excluded from WR stats
  min_pnl_pct_for_stats: string
  description: string | null
  notes: string | null
  status: 'active' | 'archived' | 'deleted'
  // Sandbox profile — excluded from cross-profile aggregates (global WR, global strategy stats)
  is_test: boolean
  /** Colour theme id of this profile (null = app default theme) */
  theme: string | null
  /** Net deposits (deposits - withdrawals); performance % is computed on start + deposits */
  total_deposited: string
}

export interface ProfileCreate {  name: string
  market_type: 'CFD' | 'Crypto'
  account_type?: 'contracts' | 'spot'
  broker_id?: number | null
  currency?: string | null
  capital_start: string
  risk_percentage_default?: string
  max_concurrent_risk_pct?: string
  min_pnl_pct_for_stats?: string
  description?: string | null
  notes?: string | null
  is_test?: boolean
  theme?: string | null
}

export interface ProfileUpdate {
  name?: string
  market_type?: 'CFD' | 'Crypto'
  account_type?: 'contracts' | 'spot'
  broker_id?: number | null
  currency?: string | null
  capital_start?: string
  capital_current?: string
  risk_percentage_default?: string
  max_concurrent_risk_pct?: string
  min_pnl_pct_for_stats?: string
  description?: string | null
  notes?: string | null
  status?: 'active' | 'archived' | 'deleted'
  is_test?: boolean
  theme?: string | null
}

// ── Investment / Spot (Phase 7) ───────────────────────────────────────────

export interface SpotTradeOut {
  id: number
  profile_id: number
  pair: string
  entry_price: string
  quantity: string
  total_cost: string | null
  stop_loss: string | null
  trailing_stop_pct: string | null
  nb_take_profits: number
  tp_targets: Array<{ price: string; pct_allocation: number }>
  status: 'pending' | 'open' | 'partial' | 'runner' | 'closed' | 'cancelled'
  realized_pnl: string | null
  exit_price: string | null
  order_type: string
  analyzed_timeframe: string | null
  confidence_score: string | null
  session_tag: string | null
  notes: string | null
  screenshot_urls: string[]
  strategy_id: number | null
  instrument_id: number | null
  parent_spot_trade_id: number | null
  asset_class: string | null
  created_at: string
  updated_at: string
  closed_at: string | null
}

export interface SpotTradeCreate {
  pair: string
  entry_price: string
  quantity: string
  stop_loss?: string | null
  trailing_stop_pct?: string | null
  nb_take_profits?: number
  tp_targets?: Array<{ price: string; pct_allocation: number }>
  order_type?: string
  analyzed_timeframe?: string | null
  confidence_score?: string | null
  session_tag?: string | null
  strategy_id?: number | null
  instrument_id?: number | null
  notes?: string | null
}

export interface SpotTradeUpdate {
  stop_loss?: string | null
  notes?: string | null
}

export interface SpotTradeClose {
  exit_price: string
  closed_at?: string | null
}

export interface DepositOut {
  id: number
  profile_id: number
  amount: string
  deposit_date: string
  label: string | null
  is_recurrent: boolean
  created_at: string
}

export interface DepositCreate {
  amount: string
  deposit_date: string
  label?: string | null
  is_recurrent?: boolean
}

export interface DepositUpdate {
  amount?: string
  deposit_date?: string
  label?: string | null
  is_recurrent?: boolean
}

export interface PortfolioOut {
  profile_id: number
  capital_current: string
  capital_start: string
  total_deposited: string
  realized_pnl: string
  open_positions_count: number
  last_price_refresh: string | null
}

export interface InvestmentSettingsOut {
  profile_id: number
  config: {
    recurrent_deposit?: {
      enabled: boolean
      amount: number
      currency: string
      frequency: string
      day_of_month: number
      next_due: string | null
    }
    price_tracking?: {
      refresh_frequency_hours: number
      last_fetched_at: string | null
    }
    watchlist_htf?: {
      timeframes: string[]
      top_n: number
    }
  }
}

// ── Brokers ───────────────────────────────────────────────────────────────

export interface Broker {
  id: number
  name: string
  market_type: 'CFD' | 'Crypto'
  default_currency: string
  is_predefined: boolean
  status: string
}

// ── Generic API error ─────────────────────────────────────────────────────

export interface ApiError {
  detail: string
}

// ── Instruments ───────────────────────────────────────────────────────────

export interface Instrument {
  id: number
  symbol: string
  display_name: string
  asset_class: 'Crypto' | 'Forex' | 'Commodities' | 'Indices'
  base_currency: string
  quote_currency: string
  pip_size: string | null
  tick_value: string | null
  contract_size: string | null
  min_lot: string
  max_leverage: number | null
  is_active: boolean
}

export interface InstrumentCreate {
  symbol: string
  display_name: string
  asset_class: string
  base_currency?: string
  quote_currency?: string
  pip_size?: string
  tick_value?: string
  contract_size?: string
  min_lot?: string
  max_leverage?: number
}

// ── Trades ────────────────────────────────────────────────────────────────

/** One TP target sent to POST /api/trades */
export interface TradePosition {
  position_number: number         // 1-based index
  take_profit_price?: string | null  // Decimal as string — null/omit for runner (trailing stop)
  lot_percentage: number          // e.g. 50 means 50% of position
  /** When true, this position uses a trailing stop instead of a fixed TP price */
  is_runner?: boolean
}

export interface TradeOpen {
  profile_id: number
  instrument_id: number
  pair: string
  direction: 'long' | 'short'
  order_type: 'MARKET' | 'LIMIT'       // MARKET → 'open', LIMIT → 'pending'
  asset_class: string
  analyzed_timeframe?: string | null
  entry_price: string
  entry_date?: string | null      // null → backend defaults to utcnow()
  stop_loss: string
  positions: TradePosition[]      // 1–4 TPs required
  risk_pct_override?: string | null
  strategy_id?: number | null
  /** Multi-strategy: all strategy IDs for this trade */
  strategy_ids?: number[]
  session_tag?: string | null
  notes?: string | null
  confidence_score?: number | null
  /** Risk Guard bypass — requires force_allowed=true in risk_settings */
  force?: boolean
  /** Actual leverage used (Crypto only — user-entered) */
  leverage?: number | null
  /** Actual margin deposited (Crypto only — user-entered, takes priority over leverage-derived) */
  margin_used?: number | null
  /** Snapshot of risk advisor output at time of trade open (persisted for audit) */
  dynamic_risk_snapshot?: Record<string, unknown> | null
  /** Auto move SL to break-even when TP1 is filled (requires automation_enabled) */
  be_on_tp1?: boolean
  /** Trailing stop % for the runner position (last TP). If null, profile default is used. */
  runner_trailing_pct?: number | null
  /** Market Analysis session ID used to compute ma_direction in DRS — stored for audit trail. */
  market_analysis_session_id?: number | null
}

export interface TradeSizeResult {
  risk_amount: string
  units_or_lots: string
  market_type: string
  notional: string | null
  leverage: string | null
  /** Actual margin to deposit = notional / leverage */
  margin_required: string | null
  /** Recommended buffer = margin_required × 2.5 */
  safe_margin: string | null
  /** Estimated liquidation price */
  liq_price: string | null
  margin_warning: boolean
}

export interface TradeListItem {
  id: number
  profile_id: number
  pair: string
  instrument_display_name: string | null   // null for free-text pairs
  direction: 'LONG' | 'SHORT'
  order_type: 'MARKET' | 'LIMIT'
  entry_price: string
  entry_date: string | null
  stop_loss: string
  /** Original SL at trade open — NEVER changes after BE move. Use for PnL calc. */
  initial_stop_loss: string
  nb_take_profits: number
  risk_amount: string
  potential_profit: string | null
  current_risk: string | null       // 0.00 after BE move, null for pending LIMIT orders
  status: 'pending' | 'open' | 'partial' | 'runner' | 'closed' | 'cancelled'
  realized_pnl: string | null       // non-null only when fully closed
  booked_pnl: string | null         // sum of closed-position PnLs (partial trades)
  exit_price: string | null         // weighted-avg exit price of closed positions
  strategy_id: number | null        // primary strategy (first of strategy_ids, compat)
  /** All strategy IDs linked to this trade (via trade_strategies junction table) */
  strategy_ids: number[]
  closed_at: string | null
  created_at: string
  /** SL moved to breakeven — current_risk == 0 and trade is open/partial */
  is_be: boolean
  /** At least one KrakenOrder row exists for this trade */
  has_kraken_orders: boolean
  /** Entry was placed through Kraken automation — manual close is blocked */
  automation_enabled: boolean
  /** Auto move SL to break-even when TP1 is filled */
  be_on_tp1: boolean
  /** True when the post-trade review is considered complete:
   *  outcome set + non-empty note + ≥1 close screenshot + ≥1 non-strategy tag */
  is_reviewed: boolean
  /** Trailing stop % if a runner position is configured */
  runner_trailing_pct: string | null
  /** Position numbers (1-based) where tp_hit=True — excludes runners */
  tp_hits: number[]
}

export interface TradePosition_Out {
  id: number
  trade_id: number
  position_number: number
  take_profit_price: string | null  // null for runner positions (trailing stop)
  lot_percentage: string            // Decimal serialised as string
  is_runner: boolean
  status: string
  /** True = closed AT take_profit_price. False = closed early before reaching TP. */
  tp_hit: boolean
  exit_price: string | null
  exit_date: string | null
  realized_pnl: string | null
}

export interface TradeOut extends TradeListItem {
  instrument_id: number | null
  instrument_display_name: string | null   // e.g. "Bitcoin / USD Perpetual"
  strategy_id: number | null
  asset_class: string
  analyzed_timeframe: string | null
  // current_risk is inherited from TradeListItem
  session_tag: string | null
  notes: string | null
  confidence_score: number | null
  updated_at: string
  positions: TradePosition_Out[]
  size_info: TradeSizeResult | null
  /** Actual leverage used (Crypto only) */
  leverage: string | null
  /** Actual margin deposited (Crypto only) */
  margin_used: string | null

  // Snapshots + post-trade review
  entry_screenshot_urls: string[] | null
  close_notes: string | null
  close_screenshot_urls: string[] | null
  post_trade_review: PostTradeReview | null
  /** Full risk advisor output at trade open — persisted for analysis */
  dynamic_risk_snapshot: Record<string, unknown> | null
  /** Trailing stop % for the runner position */
  runner_trailing_pct: string | null
  /** When the trailing stop was activated (runner status entered) */
  runner_activated_at: string | null
  /** Costs behind realized_pnl once reconciled with Kraken (positive = paid) */
  fees_paid: string | null
  funding_paid: string | null
  pnl_source: string | null
  /** Manual corrections made after close (PnL, pair, direction, dates, strategies) */
  edit_history: TradeEditLogEntry[] | null
  structured_notes: Record<string, unknown> | null
}

export interface TradeEditLogEntry {
  at: string
  field: string
  old: unknown
  new: unknown
  reason: string | null
}

export interface TradeClose {
  exit_price: string
  closed_at?: string | null
  close_notes?: string | null
  close_screenshot_urls?: string[] | null
}

export interface TradePartialClose {
  position_number: number
  exit_price: string
  exit_date?: string | null
  move_to_be?: boolean
}

/** PUT /api/trades/{id} — partial update (only sent fields change) */
export interface TradeUpdate {
  // Always editable (non-closed trades)
  stop_loss?: string | null
  strategy_id?: number | null
  /** Replace full set of strategy links (empty = remove all) */
  strategy_ids?: number[]
  notes?: string | null
  confidence_score?: number | null
  session_tag?: string | null
  analyzed_timeframe?: string | null
  entry_screenshot_urls?: string[] | null
  // CFD/Crypto — editable on open/partial (corrects stored values)
  leverage?: number | null
  margin_used?: number | null
  // Always editable (including closed — post-trade review)
  close_notes?: string | null
  close_screenshot_urls?: string[] | null
  // Runner: editable while trailing stop not yet activated
  runner_trailing_pct?: number | null
  // Pending-only: amend the LIMIT order before it triggers
  entry_price?: string | null
  amend_positions?: TradePosition[] | null
  // Any status
  entry_date?: string | null
  structured_notes?: Record<string, unknown> | null
  // Closed-only corrections (logged in edit_history, 422 on non-closed trades)
  /** Final PnL override — capital + win rate are re-balanced. Refused once Kraken-reconciled. */
  realized_pnl?: string | null
  closed_at?: string | null
  pair?: string | null
  instrument_id?: number | null
  direction?: 'long' | 'short' | null
  edit_reason?: string | null
}

export type ReviewOutcome = 'poor' | 'could_do_better' | 'well_executed' | 'excellent'

export interface PostTradeReview {
  reviewed: boolean
  reviewed_at: string | null
  outcome: ReviewOutcome | null
  tags: string[]
  note: string | null
}

export interface PostTradeReviewIn {
  outcome?: ReviewOutcome | null
  tags: string[]
  note?: string | null
}

// ── Strategies ───────────────────────────────────────────

export interface Strategy {
  id: number
  /** null = global strategy (shared across all profiles) */
  profile_id: number | null
  name: string
  description: string | null
  rules: string | null
  emoji: string | null
  color: string | null
  image_url: string | null
  screenshot_urls: string[] | null
  status: string
  trades_count: number
  win_count: number
  min_trades_for_stats: number
  /** Disciplined WR: excludes reviewed trades where strategy_respected was unchecked */
  disciplined_trades_count: number
  disciplined_win_count: number
}

export interface StrategyCreate {
  name: string
  description?: string | null
  rules?: string | null
  emoji?: string | null
  color?: string | null
}

export interface StrategyUpdate {
  name?: string
  description?: string | null
  rules?: string | null
  emoji?: string | null
  color?: string | null
  min_trades_for_stats?: number
  status?: 'active' | 'archived'
}

// ── Trading Styles ────────────────────────────────────────────────────────

export interface TradingStyle {
  id: number
  name: string
  display_name: string
  default_timeframes: string | null
  description: string | null
  sort_order: number
}

// ── Goals ─────────────────────────────────────────────────────────────────

export type GoalPeriod = 'daily' | 'weekly' | 'monthly'

export interface GoalOut {
  id: number
  profile_id: number
  style_id: number | null   // null = global (all styles)
  style_name: string | null // resolved by backend
  period: GoalPeriod
  goal_pct: string    // Decimal as string
  limit_pct: string   // Decimal as string (negative)
  is_active: boolean
  // v2 fields
  avg_r_min: string | null
  max_trades: number | null
  period_type: 'outcome' | 'process'
  show_on_dashboard: boolean
}

export interface GoalCreate {
  style_id?: number | null   // null = global
  period: GoalPeriod
  goal_pct: string    // positive, e.g. "1.5"
  limit_pct: string   // negative, e.g. "-1.5"
  is_active?: boolean
  // v2 fields
  avg_r_min?: string | null
  max_trades?: number | null
  period_type?: 'outcome' | 'process'
  show_on_dashboard?: boolean
}

export interface GoalUpdate {
  goal_pct?: string | null
  limit_pct?: string | null
  is_active?: boolean | null
  // v2 fields
  avg_r_min?: string | null
  max_trades?: number | null
  period_type?: 'outcome' | 'process' | null
  show_on_dashboard?: boolean | null
}

export interface GoalProgressItem {
  goal_id: number
  style_id: number | null
  style_name: string | null
  period: string
  period_start: string   // ISO date
  period_end: string     // ISO date
  pnl_pct: string        // Decimal as string
  goal_pct: string
  limit_pct: string
  goal_progress_pct: string   // 0–100+
  risk_progress_pct: string   // 0–100+
  goal_hit: boolean
  limit_hit: boolean
  trade_count: number         // 0 = no activity this period → show "No trades" row
  // v2 fields
  avg_r: string | null
  avg_r_min: string | null        // goal minimum Avg R (copied from ProfileGoal)
  avg_r_hit: boolean | null
  max_trades_hit: boolean | null
  period_type: 'outcome' | 'process'
  show_on_dashboard: boolean
  trades?: Array<{
    id: number
    pair: string
    direction: string
    realized_pnl: number
    closed_at: string | null
  }>
}

// ── Goal Overrides ────────────────────────────────────────────────────────
export interface GoalHistoryItem {
  period: string
  period_start: string   // ISO date
  period_end: string     // ISO date
  pnl_pct: string        // Decimal as string
  pnl_amount: string     // Decimal as string (absolute realized P&L)
  goal_pct: string | null
  limit_pct: string | null
  goal_hit: boolean
  limit_hit: boolean
  trade_count: number
  avg_r: string | null
}
export interface GoalOverrideCreate {
  style_id?: number | null
  period: GoalPeriod
  period_start: string         // ISO date "2026-03-01"
  reason_text: string          // min 20 chars
  pnl_pct_at_override?: string | null
  open_risk_pct?: string | null
  acknowledged?: boolean
}

export interface GoalOverrideOut {
  id: number
  profile_id: number
  period: string
  period_start: string         // ISO date
  pnl_pct_at_override: string | null
  open_risk_pct: string | null
  reason_text: string
  acknowledged: boolean
  overridden_at: string        // ISO datetime
}

// ── Stats / Win-rate ──────────────────────────────────────────────────────
//
// Three win-rate levels:
//   1. Strategy WR  — strategy.win_count / trades_count   (per strategy, from /profiles/{id}/strategies)
//   2. Profile WR   — profile.win_count  / trades_count   (per profile, from /stats/winrate)
//   3. Global WR    — computed in frontend: mean(p.win_rate_pct for p if p.has_data)

export interface ProfileWinRate {
  profile_id: number
  profile_name: string
  trades_total: number
  wins_total: number
  win_rate_pct: number | null   // null → trades_total < 5 (not reliable yet)
  has_data: boolean
}

export interface WinRateStats {
  profiles: ProfileWinRate[]
}

// ── Market Analysis ───────────────────────────────────────────────────────

export interface MAModule {
  id: number
  name: string
  description: string | null
  is_dual: boolean          // true = has asset A + B (e.g. BTC + Alts)
  asset_a: string | null    // e.g. "BTC"
  asset_b: string | null    // e.g. "Alts"
  is_active: boolean
  sort_order: number
  stale_hours?: number | null
  warn_hours?: number | null
}

export type TFLevel = 'htf' | 'mtf' | 'ltf'
export type MABias = 'bullish' | 'neutral' | 'bearish'

export interface MAIndicator {
  id: number
  module_id: number
  key: string
  label: string
  asset_target: 'a' | 'b' | 'single'
  tv_symbol: string
  tv_timeframe: string
  timeframe_level: TFLevel
  score_block: 'trend' | 'momentum' | 'participation'  // v2
  question: string
  tooltip: string | null
  answer_bullish: string
  answer_partial: string
  answer_bearish: string
  default_enabled: boolean
  sort_order: number
}

export interface MAIndicatorConfig {
  indicator_id: number
  enabled: boolean
}

export interface MAIndicatorConfigOut {
  profile_id: number
  configs: MAIndicatorConfig[]
}

/** PATCH /api/market-analysis/indicators/{id} — only UI-text fields */
export interface MAIndicatorUpdate {
  label?: string
  question?: string
  tooltip?: string | null
  answer_bullish?: string
  answer_partial?: string
  answer_bearish?: string
  default_enabled?: boolean
}

export interface MAIndicatorCreate {
  key: string
  label: string
  asset_target: 'a' | 'b' | 'single'
  tv_symbol?: string
  tv_timeframe?: string
  timeframe_level: 'htf' | 'mtf' | 'ltf'
  score_block: 'trend' | 'momentum' | 'participation'
  question: string
  tooltip?: string | null
  answer_bullish?: string
  answer_partial?: string
  answer_bearish?: string
  default_enabled?: boolean
  sort_order?: number
}

export interface MAAnswerIn {
  indicator_id: number
  score: 0 | 1 | 2   // 0=bearish, 1=neutral, 2=bullish
  answer_label: string
}

export interface MASessionCreate {
  profile_id: number
  module_id: number
  answers: MAAnswerIn[]
  notes?: string | null
  analyzed_at?: string | null
}

export interface MAAnswerOut {
  id: number
  session_id: number
  indicator_id: number
  score: number
  answer_label: string
}

export interface MASessionOut {
  id: number
  profile_id: number
  module_id: number
  // Asset A scores (BTC / Gold / single)
  score_htf_a: string | null
  score_mtf_a: string | null
  score_ltf_a: string | null
  bias_htf_a: MABias | null
  bias_mtf_a: MABias | null
  bias_ltf_a: MABias | null
  // Asset B scores (Alts — null for single-asset)
  score_htf_b: string | null
  score_mtf_b: string | null
  score_ltf_b: string | null
  bias_htf_b: MABias | null
  bias_mtf_b: MABias | null
  bias_ltf_b: MABias | null
  // v2 decomposed scores — Asset A
  score_trend_a: string | null
  score_momentum_a: string | null
  score_participation_a: string | null
  score_composite_a: string | null
  bias_composite_a: MABias | null
  // v2 decomposed scores — Asset B
  score_trend_b: string | null
  score_momentum_b: string | null
  score_participation_b: string | null
  score_composite_b: string | null
  bias_composite_b: MABias | null
  notes: string | null
  analyzed_at: string
  created_at: string
  screenshots_before: MAShot[]
  screenshots_after: MAShot[]
  after_notes: string | null
  evaluation: MAEvaluation | null
  reviewed_at: string | null
  answers: MAAnswerOut[]
}

/** One before/after capture with its time and an optional caption (e.g. "BTC.D 1H"). */
export interface MAShot {
  url: string
  at: string | null
  caption: string | null
}

export type MAEvaluation = 'correct' | 'wrong' | 'neutral'

export interface MASessionUpdate {
  notes?: string | null
  after_notes?: string | null
  evaluation?: MAEvaluation | null
}

export interface MALinkedTrades {
  count: number
  closed: number
  wins: number
  total_pnl: string | number
  trades: { id: number; pair: string; direction: string; status: string; realized_pnl: string | number | null }[]
}

export interface MAEvaluationBucket {
  key: string
  total: number
  correct: number
  wrong: number
  neutral: number
  not_evaluated: number
  hit_rate: number | null
}

export interface MAEvaluationStats {
  by_module: MAEvaluationBucket[]
  by_verdict: MAEvaluationBucket[]
}

export interface MASessionListItem {
  id: number
  profile_id: number
  module_id: number
  score_htf_a: string | null
  score_mtf_a: string | null
  score_ltf_a: string | null
  bias_htf_a: MABias | null
  bias_mtf_a: MABias | null
  bias_ltf_a: MABias | null
  score_htf_b: string | null
  score_mtf_b: string | null
  score_ltf_b: string | null
  bias_htf_b: MABias | null
  bias_mtf_b: MABias | null
  bias_ltf_b: MABias | null
  // v2 composite (slim — block scores not in list item)
  score_composite_a: string | null
  bias_composite_a: MABias | null
  score_composite_b: string | null
  bias_composite_b: MABias | null
  notes: string | null
  analyzed_at: string
  screenshots_before?: MAShot[]
  screenshots_after?: MAShot[]
  evaluation?: MAEvaluation | null
  after_at?: string | null
  verdict_label?: string | null
  verdict_emoji?: string | null
  verdict_color?: 'green' | 'amber' | 'red' | 'neutral' | null
}

export interface MAStalenessItem {
  module_id: number
  module_name: string
  last_analyzed_at: string | null
  days_old: number | null
  is_stale: boolean
  hours_old?: number | null
  stale_after_hours?: number
  warn_after_hours?: number | null
  freshness?: 'none' | 'fresh' | 'aging' | 'stale'
}

// ── Trade Conclusion (v2) ─────────────────────────────────────────────────

export interface MATradeConclusion {
  emoji: string       // "🟢" | "⚠️" | "🔴" | "⚡" | "🟡"
  label: string       // "Trend Following — Full Size"
  detail: string      // 1-sentence explanation
  trade_types: string[]
  size_advice: string // "normal (100%)" | "reduced (50%)"
  color: 'green' | 'amber' | 'red' | 'neutral'
}

/** GET /profiles/{id}/market-analysis/for-timeframe */
export interface MATimeframeLink {
  timeframe: string
  session_id: number | null
  module_id: number | null
  module_name: string | null
  freshness: 'none' | 'fresh' | 'aging' | 'stale'
  hours_old: number | null
  stale_after_hours: number | null
  warn_after_hours: number | null
  verdict: MATradeConclusion | null
  reason: string | null
}

// ── Volatility (Phase 2) ──────────────────────────────────────────────────

export type VIRegime =
  // English labels (from backend score_to_regime)
  | 'DEAD' | 'CALM' | 'NORMAL' | 'TRENDING' | 'ACTIVE' | 'EXTREME'
  // French display labels kept for backward-compat
  | 'MORT' | 'CALME' | 'ACTIF' | 'EXTRÊMe'

export interface MarketVIOut {
  timeframe: string
  vi_score: number
  regime: VIRegime
  timestamp: string  // ISO-8601
  components?: Record<string, number | null>  // {symbol: vi_score} for Binance pairs
}

export interface PairVIOut {
  pair: string
  timeframe: string
  vi_score: number
  regime: VIRegime
  components: Record<string, number | string | null>
  timestamp: string
}

export interface PairsVIOut {
  timeframe: string
  pairs: PairVIOut[]
  count: number
}

export interface WatchlistPairOut {
  pair: string
  vi_score: number
  regime: VIRegime
  alert: string | null
  change_24h: number | null
  ema_score: number
  ema_signal: string
  tf_sup_regime: string | null
  tf_sup_vi: number | null
}

export interface WatchlistOut {
  id: number | null
  timeframe: string
  regime: VIRegime
  pairs_count: number
  pairs: WatchlistPairOut[]
  generated_at: string
}

export interface WatchlistMetaOut {
  id: number
  timeframe: string
  name: string
  regime: VIRegime
  pairs_count: number
  generated_at: string
}

// ── EMA setups (breakouts / retests on the reference EMA) ─────────────────

export type EmaSetupTier = 'prime' | 'fresh' | 'retest'
export type EmaSetupTF = '1D' | '4H' | '1H'

export interface EmaSetupOut {
  pair: string
  timeframe: EmaSetupTF
  signal: string
  tier: EmaSetupTier
  direction: 'long' | 'short'
  vi_score: number
  regime: string
  change_24h: number | null
  ema_ref_period: number
  pin_id: number | null
  since: string | null
  path: string[]
}

export type EmaOutcome = 'holding' | 'failed' | 'neutral' | 'unknown'

export interface EmaSetupHistoryOut {
  pair: string
  timeframe: EmaSetupTF
  direction: 'long' | 'short'
  best_tier: EmaSetupTier
  latest_signal: string
  path: string[]
  first_seen: string
  last_seen: string
  times_seen: number
  outcome: EmaOutcome
  current_signal: string | null
  pin_id: number | null
}

export interface EmaSetupsTimeframeOut {
  timeframe: EmaSetupTF
  generated_at: string | null
  age_minutes: number | null
  is_stale: boolean
  total: number
  prime_total: number
  setups: EmaSetupOut[]
  history_hours: number
  earlier_total: number
  earlier: EmaSetupHistoryOut[]
}

export interface EmaSetupsOut {
  profile_id: number
  is_spot: boolean
  prime_total: number
  timeframes: EmaSetupsTimeframeOut[]
}

// ── Spot Volatility (Phase 7) ─────────────────────────────────────────────

export interface SpotWatchlistPairOut {
  pair: string
  vi_score: number
  regime: VIRegime
  alert: string | null
  change_24h: number | null
  ema_score: number
  ema_signal: string
  tf_sup_regime: VIRegime | null
  tf_sup_vi: number | null
}

export interface SpotWatchlistOut {
  id: number | null
  timeframe: string
  regime: VIRegime
  pairs_count: number
  pairs: SpotWatchlistPairOut[]
  generated_at: string
}

export interface SpotWatchlistMetaOut {
  id: number
  timeframe: string
  name: string
  regime: VIRegime
  pairs_count: number
  generated_at: string
}

export interface SpotVolatilitySettingsOut {
  key: string
  config: Record<string, unknown>
  updated_at: string
}

export interface SpotRunResponse {
  status: string
  timeframe: string
  pairs_computed: number
  snapshot_id: number | null
}

export interface LivePricesResponse {
  btc: number | null
  eth: number | null
  xau: number | null
  btc_change_pct: number | null
  eth_change_pct: number | null
  xau_change_pct: number | null
  currency: string
  currency_symbol: string
  timestamp: string
  cached: boolean
}

export interface TFComponentOut {
  tf: string
  vi_score: number
  regime: VIRegime
  weight: number
}

export interface AggregatedMarketVIOut {
  vi_score: number
  regime: VIRegime
  timestamp: string  // ISO-8601
  is_weekend: boolean
  tf_components: TFComponentOut[]
}

export interface VolatilitySettingsOut {
  profile_id: number
  market_vi: Record<string, unknown>
  per_pair: Record<string, unknown>
  regimes: Record<string, number>
  updated_at: string
}

export interface NotificationSettingsOut {
  profile_id: number
  bots: Array<{ bot_name?: string; bot_token: string; chat_id: string }>
  market_vi_alerts: Record<string, unknown>
  watchlist_alerts: Record<string, unknown>
  execution_alerts?: Record<string, unknown>
  updated_at: string
}

// ── Risk Management (Phase 3) ─────────────────────────────────────────────

export interface RiskBudgetOut {
  profile_id: number
  capital_current: number
  risk_pct_default: number
  max_concurrent_risk_pct: number
  concurrent_risk_used_pct: number
  budget_remaining_pct: number
  budget_remaining_amount: number
  open_trades_count: number
  pending_trades_count: number
  alert_risk_saturated: boolean
  alert_threshold_pct: number
  force_allowed: boolean
}

export interface CriterionDetail {
  name: string
  enabled: boolean
  value_label: string
  factor: number
  weight: number
  contribution: number
}

export interface RiskAdvisorOut {
  base_risk_pct: number
  adjusted_risk_pct: number
  adjusted_risk_amount: number
  multiplier: number
  criteria: CriterionDetail[]
  // Live budget (open/partial, current_risk — BE trades = 0)
  budget_remaining_pct: number
  budget_remaining_amount: number
  budget_blocking: boolean
  suggested_risk_pct: number
  // Pending LIMIT orders (potential future exposure)
  pending_risk_pct: number
  pending_risk_amount: number
  budget_remaining_if_pending_fill_pct: number
  budget_remaining_if_pending_fill_amount: number
  pending_budget_warning: boolean
  force_allowed: boolean
  // VI + EMA snapshot — stored at trade open for history analysis
  pair_vi_score: number | null
  pair_vi_ema_score: number | null
  pair_vi_ema_signal: string | null
  market_vi_score: number | null
}

export interface RiskSettingsOut {
  profile_id: number
  config: Record<string, unknown>
  updated_at: string
}

export interface PairVIOut {
  pair: string
  timeframe: string
  vi_score: number
  regime: VIRegime
  ema_score: number | null
  ema_signal: string | null
  source: string
  computed_at: string
}

// ── Kraken Execution (Phase 5) ────────────────────────────────────────────

export interface MaxLossGuardConfig {
  enabled: boolean
  multiplier: number
}

export interface AutomationConfig {
  enabled: boolean
  pnl_status_interval_minutes: number
  max_leverage_override: number | null
  sl_order_type: 'stop_limit' | 'stop_market'
  sl_limit_offset_pct: number
  preflight_margin_buffer_pct: number
  max_loss_guard: MaxLossGuardConfig
}

export interface AutomationSettingsOut {
  profile_id: number
  has_api_keys: boolean
  config: AutomationConfig
  updated_at: string
}

export interface AutomationSettingsUpdateIn {
  enabled?: boolean
  pnl_status_interval_minutes?: number
  max_leverage_override?: number | null
  sl_order_type?: 'stop_limit' | 'stop_market'
  sl_limit_offset_pct?: number
  preflight_margin_buffer_pct?: number
  max_loss_guard?: { enabled?: boolean; multiplier?: number }
  /** Write-only: plaintext API key — encrypted server-side, never returned */
  kraken_api_key?: string
  /** Write-only: plaintext API secret — encrypted server-side, never returned */
  kraken_api_secret?: string
}

/** Per-trade SL overrides sent alongside POST /kraken-execution/trades/{id}/open */
export interface OpenTradeIn {
  sl_order_type?: 'stop_limit' | 'stop_market'
  sl_limit_offset_pct?: number
}

export interface ConnectionTestOut {
  connected: boolean
  demo: boolean
  base_url: string
  error?: string | null
}

export type KrakenOrderRole   = 'entry' | 'sl' | 'tp1' | 'tp2' | 'tp3' | 'runner'
export type KrakenOrderStatus = 'open' | 'filled' | 'cancelled' | 'error'

export interface KrakenOrderOut {
  id: number
  trade_id: number
  profile_id: number
  kraken_order_id: string
  kraken_fill_id: string | null
  role: KrakenOrderRole
  status: KrakenOrderStatus
  order_type: string
  symbol: string
  side: 'buy' | 'sell'
  size: number
  limit_price: number | null
  filled_price: number | null
  filled_size: number | null
  error_message: string | null
  sent_at: string
  filled_at: string | null
  cancelled_at: string | null
}

// ── Analytics (Phase 6A) ──────────────────────────────────────────────────

export interface AnalyticsKPISummary {
  disciplined_wr: number | null
  raw_wr: number | null
  expectancy: number | null
  profit_factor: number | null
  current_streak: number
  best_win_streak: number
  worst_loss_streak: number
  total_trades: number
  disciplined_trades: number
  avg_win_pnl: number | null
  avg_loss_pnl: number | null
  expectancy_r: number | null
}

/** Account reality: every closed trade except break-even */
export interface KPIReality {
  trades: number
  wins: number
  losses: number
  be_excluded: number
  wr_pct: number | null
  profit_factor: number | null
  expectancy_r: number | null
  avg_win_r: number | null
  avg_loss_r: number | null
  avg_win_pnl: number | null
  avg_loss_pnl: number | null
  total_pnl: number
  current_streak: number
  best_win_streak: number
  worst_loss_streak: number
}

export interface RiskPoint {
  trade_id: number
  date: string
  pair: string
  direction: string
  risk_pct: number
  pnl: number
  r_multiple: number | null
}
export interface RiskBucket {
  label: string
  trades: number
  wins: number
  wr_pct: number | null
  total_pnl: number
  avg_r: number | null
}
export interface RiskProfile {
  plan_pct: number | null
  avg_pct: number | null
  max_pct: number | null
  over_plan_count: number
  trades: number
  buckets: RiskBucket[]
  points: RiskPoint[]
}
export interface PlanAdherence {
  trades: number
  tp_exits: number
  sl_exits: number
  manual_win_exits: number
  manual_loss_exits: number
  unknown: number
  avg_capture_pct: number | null
  r_left_on_table: number
  avg_manual_loss_r: number | null
}
export interface TiltRow {
  label: string
  trades: number
  wins: number
  wr_pct: number | null
  total_pnl: number
  avg_r: number | null
}
export interface TiltReport {
  after_losses: TiltRow[]
  reentry_30m: TiltRow | null
  by_daily_order: TiltRow[]
}
export type AnalyticsScope = 'all' | 'disciplined'

export interface WhatIfScenario {
  id: string
  rule: string
  trades_affected: number
  pnl_before: number
  pnl_after: number
  impact: number
}

export interface EquityPoint {
  date: string
  trade_id: number
  pnl: number
  cumulative_pnl: number
}

export interface WRByStat {
  label: string
  trades: number
  wins: number
  losses: number
  wr_pct: number | null
  avg_pnl: number | null
  total_pnl: number
  avg_pnl_pct: number | null
}

export interface WRByHour {
  hour: number
  trades: number
  wins: number
  wr_pct: number | null
}

export interface WRByDayHour {
  day: number       // 0=Mon..6=Sun
  hour: number      // 0-23 UTC
  trades: number
  wins: number
  wr_pct: number | null
  avg_rr: number | null
}

export interface TPHitRate {
  tp_number: number
  total: number
  hits: number
  hit_rate_pct: number | null
  early_exits: number  // TP1 only: trades closed before reaching TP1
}

export interface DrawdownPoint {
  date: string
  cumulative_pnl: number
  peak_pnl: number
  drawdown_pct: number
}

export interface TradeTypeRow {
  trade_type: string
  count: number
  wins: number
  wr_pct: number | null
  avg_pnl: number | null
}

export interface RRScatterPoint {
  trade_id: number
  planned_rr: number | null
  actual_rr: number | null
  is_win: boolean
  pair: string
  strategy_name: string | null
  session_tag: string | null
  closed_at: string | null
}

export interface DirectionRow {
  direction: string
  trades: number
  wins: number
  wr_pct: number | null
  total_pnl: number
}

export interface TagFrequency {
  tag: string
  count: number
  pct: number
}

export interface RepeatError {
  tag: string
  error_count: number
  last_seen: string | null
}

export interface ReviewRateOut {
  total_closed: number
  reviewed_count: number
  review_rate_pct: number
}

export interface VIBucket {
  bucket: string        // "Calm" | "Normal" | "Active" | "Extreme"
  trades: number
  wr_pct: number | null
  avg_pnl: number | null
  avg_vi: number | null // 0-1 scale
}

export interface TradeSummaryRow {
  trade_id: number
  pair: string
  direction: string
  session_tag: string
  closed_at: string
  realized_pnl: number
  strategy_name: string | null
  close_notes: string | null
  entry_screenshot_urls: string[]
  close_screenshot_urls: string[]
}

export interface StrategySessionCell {
  session: string
  trades: number
  wins: number
  wr_pct: number | null
}

export interface StrategySessionRow {
  strategy: string
  cells: StrategySessionCell[]
}

// ── Strengths (GET /api/analytics/strengths/{profileId}) — all figures in R, never money ──

export interface StrengthBucket {
  label: string
  trades: number
  win_rate: number
  avg_r: number
  reliable: boolean
}

export interface ConfidenceEdge {
  threshold: number
  high: StrengthBucket
  low: StrengthBucket
}

export interface StrengthsReport {
  market_type: string
  profiles_count: number
  trades_count: number
  min_trades: number
  sessions: StrengthBucket[]
  best_session: string | null
  first_trade: StrengthBucket
  later_trades: StrengthBucket
  confidence: ConfidenceEdge | null
  best_strategies: StrengthBucket[]
}

export interface PerformanceReport {
  profile_id: number
  period: string
  scope: AnalyticsScope
  currency: string | null
  generated_at: string
  kpi: AnalyticsKPISummary
  kpi_all: KPIReality
  risk_profile: RiskProfile
  plan_adherence: PlanAdherence
  tilt: TiltReport
  what_if: WhatIfScenario[]
  equity_curve: EquityPoint[]
  wr_by_strategy: WRByStat[]
  wr_by_session: WRByStat[]
  wr_by_hour: WRByHour[]
  wr_by_day_hour: WRByDayHour[]
  pair_leaderboard: WRByStat[]
  tp_hit_rates: TPHitRate[]
  drawdown: DrawdownPoint[]
  trade_type_dist: TradeTypeRow[]
  rr_scatter: RRScatterPoint[]
  direction_bias: DirectionRow[]
  top_tags_winners: TagFrequency[]
  top_tags_losers: TagFrequency[]
  repeat_errors: RepeatError[]
  review_rate: ReviewRateOut
  vi_correlation: VIBucket[]         // pair VI — 6 buckets (Dead/Calm/Normal/Trending/Active/Extreme)
  vi_correlation_market: VIBucket[]  // market VI — by regime field
  top_trades: TradeSummaryRow[]
  worst_trades: TradeSummaryRow[]
  wr_by_strategy_session: StrategySessionRow[]
  ai_summary: string | null
  ai_generated_at: string | null
}

export interface AnalyticsSettingsOut {
  profile_id: number
  config: {
    ai_enabled: boolean
    ai_provider: 'openai' | 'anthropic' | 'perplexity' | 'groq' | 'gemini'
    ai_model: string
    ai_refresh: 'per_trade' | 'daily' | 'manual'
    ai_refresh_hours: number
  }
}

export interface AnalyticsSettingsUpdateIn {
  ai_enabled?: boolean
  ai_provider?: 'openai' | 'anthropic' | 'perplexity' | 'groq' | 'gemini'
  ai_model?: string
  ai_refresh?: 'per_trade' | 'daily' | 'manual'
  ai_refresh_hours?: number
}

export interface AIKeysStatusOut {
  profile_id: number
  openai_configured: boolean
  anthropic_configured: boolean
  perplexity_configured: boolean
  groq_configured: boolean
  gemini_configured: boolean
}

export interface AIKeysUpdateIn {
  openai_key?: string | null
  anthropic_key?: string | null
  perplexity_key?: string | null
  groq_key?: string | null
  gemini_key?: string | null
}

export interface AIGenerateOut {
  summary: string
  provider: string
  model: string
  tokens_used: number | null
  generated_at: string
}

// ── Ritual (Phase 6B) ──────────────────────────────────────────────────────

export type SessionType = 'weekly_setup' | 'trade_session' | 'weekend_review' | 'weekend_trading' | 'swing_setup' | 'spot_monthly' | 'spot_weekly'
export type SessionOutcome = 'trade_opened' | 'pairs_pinned' | 'no_opportunity' | 'abandoned' | 'vol_too_low'
export type PinnedTF = '1W' | '1D' | '4H' | '1H' | '15m'

export interface RitualSettings {
  profile_id: number
  config: Record<string, unknown>
  updated_at: string
}

export interface PinnedPair {
  id: number
  profile_id: number
  pair: string
  tv_symbol: string | null
  timeframe: string
  note: string | null
  pinned_at: string
  expires_at: string
  status: 'active' | 'expired' | 'archived'
  source: 'watchlist' | 'manual'
  hours_remaining: number | null
  ttl_pct: number | null
  is_suspended: boolean
}

export interface PinnedPairCreate {
  pair: string
  timeframe: PinnedTF
  note?: string | null
  source?: 'watchlist' | 'manual'
  tv_symbol?: string | null
}

export interface RitualStep {
  id: number
  profile_id: number
  session_type: string
  position: number
  step_type: string
  label: string
  cadence_hours: number | null
  is_mandatory: boolean
  linked_module: string | null
  est_minutes: number | null
  config: Record<string, unknown>
  emoji: string
  module_path: string | null
}

export interface StepLog {
  id: number
  ritual_session_id: number
  step_id: number | null
  step_type: string
  position: number
  status: 'pending' | 'done' | 'skipped'
  completed_at: string | null
  output: Record<string, unknown>
  emoji: string
}

export interface RitualSession {
  id: number
  profile_id: number
  session_type: SessionType
  started_at: string
  ended_at: string | null
  status: 'in_progress' | 'completed' | 'abandoned'
  outcome: SessionOutcome | null
  discipline_points: number
  notes: string | null
  active_seconds: number
  step_logs: StepLog[]
  session_label: string
  session_emoji: string
  duration_minutes: number | null
}

export interface SmartWLPairEntry {
  pair: string
  tv_symbol: string
  display_name: string
  vi_score: number
  regime: string
  ema_signal: string
  ema_score: number
  score: number
  is_pinned: boolean
  pin_note: string | null
  pin_id: number | null
}

export interface PinnedTVEntry {
  tv_symbol: string
  display_name: string
  timeframe: string
}

export interface SmartWLResult {
  generated_at: string
  session_type: string
  top_n: number
  broker_name: string
  timeframes: Record<string, SmartWLPairEntry[]>
  market_analysis_pairs: string[]
  pinned_tv: PinnedTVEntry[]
}

export interface WeeklyScore {
  id: number
  profile_id: number
  week_start: string
  score: number
  max_score: number
  details: Record<string, unknown>
  pct: number
  grade: string
  period: string  // "week" | "month"
}
