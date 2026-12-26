"""
Phase 6A — Pydantic schemas for the Analytics module.

PerformanceReport   — full 15-metric analytics bundle
AnalyticsSettingsOut / AnalyticsSettingsUpdate  — AI + display prefs
AIKeysStatusOut     — which providers have keys configured (never exposes raw keys)
AIKeysUpdateIn      — plain-text keys provided by the user (encrypted before storage)
AIGenerateOut       — result of a manual AI generation request
"""

from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field

# ── Sub-models for PerformanceReport ─────────────────────────────────────────

class KPISummary(BaseModel):
    """Top-level KPI cards."""
    disciplined_wr: float | None = None      # WR excluding BE + strategy_broken trades
    raw_wr: float | None = None              # WR including all trades
    expectancy: float | None = None          # avg_win * wr − avg_loss * (1 − wr)
    profit_factor: float | None = None       # gross_profit / abs(gross_loss)
    current_streak: int = 0                  # >0 = win streak, <0 = loss streak
    best_win_streak: int = 0
    worst_loss_streak: int = 0
    total_trades: int = 0
    disciplined_trades: int = 0              # total_trades − strategy_broken − BE
    avg_win_pnl: float | None = None
    avg_loss_pnl: float | None = None
    expectancy_r: float | None = None        # mean R multiple over disciplined trades

class EquityPoint(BaseModel):
    date: str                  # ISO date string (YYYY-MM-DD)
    trade_id: int
    pnl: float                 # this trade's realized_pnl
    cumulative_pnl: float      # running total


class WRByStat(BaseModel):
    """Generic WR breakdown row — used for strategy, session, pair."""
    label: str
    trades: int
    wins: int
    losses: int
    wr_pct: float | None = None
    avg_pnl: float | None = None
    total_pnl: float = 0.0
    avg_pnl_pct: float | None = None  # avg realized_pnl / risk_amount * 100 (R-multiple %)


class WRByHour(BaseModel):
    hour: int                  # 0–23 UTC
    trades: int
    wins: int
    wr_pct: float | None = None


class WRByDayHour(BaseModel):
    day: int                   # 0=Mon, 1=Tue, ..., 6=Sun (Python weekday)
    hour: int                  # 0–23 UTC
    trades: int
    wins: int
    wr_pct: float | None = None
    avg_rr: float | None = None  # avg actual R:R across trades in this cell


class TPHitRate(BaseModel):
    tp_number: int             # 1, 2, 3
    total: int                 # trades with this TP defined
    hits: int                  # positions that actually reached the TP price
    hit_rate_pct: float | None = None
    early_exits: int = 0       # TP1 only: trades closed before reaching TP1


class DrawdownPoint(BaseModel):
    date: str
    cumulative_pnl: float
    peak_pnl: float
    drawdown_pct: float        # negative — e.g. -12.3 means 12.3% drawdown


class TradeTypeRow(BaseModel):
    trade_type: str            # "scalp" | "intraday" | "swing"
    count: int
    wins: int
    wr_pct: float | None = None
    avg_pnl: float | None = None


class RRScatterPoint(BaseModel):
    trade_id: int
    planned_rr: float | None   # potential_profit / risk_amount
    actual_rr: float | None    # realized_pnl / risk_amount
    is_win: bool
    pair: str
    strategy_name: str | None = None
    session_tag: str | None = None
    closed_at: str | None = None   # ISO datetime (minutes precision) for tooltip


class DirectionRow(BaseModel):
    direction: str             # "long" | "short"
    trades: int
    wins: int
    wr_pct: float | None = None
    total_pnl: float = 0.0


class TagFrequency(BaseModel):
    tag: str
    count: int
    pct: float                 # percentage among winners / losers with this tag


class RepeatError(BaseModel):
    tag: str
    error_count: int
    last_seen: str | None = None   # ISO date of most-recent trade with this tag


class ReviewRateOut(BaseModel):
    total_closed: int
    reviewed_count: int
    review_rate_pct: float


class VIBucket(BaseModel):
    """Trade performance bucketed by VI score at entry time.

    Pair VI buckets  : Dead / Calm / Normal / Trending / Active / Extreme
    Market VI buckets: DEAD / CALM / NORMAL / TRENDING / ACTIVE / EXTREME (regime field)
    """
    bucket: str            # regime name
    trades: int
    wr_pct: float | None = None
    avg_pnl: float | None = None   # average realized_pnl in dollars
    avg_vi: float | None = None   # average VI score in bucket (0–1)


class TradeSummaryRow(BaseModel):
    """Minimal trade record used for Top/Worst trades tiles."""
    trade_id: int
    pair: str
    direction: str
    session_tag: str
    closed_at: str            # ISO date (YYYY-MM-DD)
    realized_pnl: float
    strategy_name: str | None = None
    close_notes: str | None = None
    entry_screenshot_urls: list[str] = Field(default_factory=list)
    close_screenshot_urls: list[str] = Field(default_factory=list)


class StrategySessionCell(BaseModel):
    """One cell in the Strategy × Session cross-tab."""
    session: str
    trades: int
    wins: int
    wr_pct: float | None = None


class StrategySessionRow(BaseModel):
    """One strategy row in the Strategy × Session cross-tab."""
    strategy: str
    cells: list[StrategySessionCell]


# ── Account reality KPIs (all trades, break-even excluded) ────────────────────

class KPIReality(BaseModel):
    """What really happened on the account: every closed trade except break-even."""
    trades: int = 0                    # scored trades (BE excluded)
    wins: int = 0
    losses: int = 0
    be_excluded: int = 0
    wr_pct: float | None = None
    profit_factor: float | None = None
    expectancy_r: float | None = None  # mean R multiple (realized_pnl / risk_amount)
    avg_win_r: float | None = None
    avg_loss_r: float | None = None
    avg_win_pnl: float | None = None
    avg_loss_pnl: float | None = None
    total_pnl: float = 0.0             # includes BE trades' P&L
    current_streak: int = 0            # BE trades ignored
    best_win_streak: int = 0
    worst_loss_streak: int = 0


# ── Discipline blocks: risk sizing, plan adherence, tilt ─────────────────────

class RiskPoint(BaseModel):
    trade_id: int
    date: str
    pair: str = ""
    direction: str = ""        # LONG | SHORT
    risk_pct: float            # risk_amount / capital at entry * 100
    pnl: float
    r_multiple: float | None = None


class RiskBucket(BaseModel):
    label: str                 # "≤5%" | "5–15%" | "15–30%" | ">30%"
    trades: int
    wins: int
    wr_pct: float | None = None
    total_pnl: float = 0.0
    avg_r: float | None = None


class RiskProfile(BaseModel):
    plan_pct: float | None = None       # profile.risk_percentage_default
    avg_pct: float | None = None
    max_pct: float | None = None
    over_plan_count: int = 0            # trades risking more than the plan
    trades: int = 0
    buckets: list[RiskBucket] = Field(default_factory=list)
    points: list[RiskPoint] = Field(default_factory=list)


class PlanAdherence(BaseModel):
    """How trades ended versus the plan (SL/TP set at entry)."""
    trades: int = 0
    tp_exits: int = 0
    sl_exits: int = 0
    manual_win_exits: int = 0           # closed in profit before TP
    manual_loss_exits: int = 0          # closed at a loss before SL
    unknown: int = 0                    # missing SL/TP/exit data
    avg_capture_pct: float | None = None   # manual wins: actual R / planned R
    r_left_on_table: float = 0.0           # Σ (planned R − actual R) on manual wins
    avg_manual_loss_r: float | None = None


class TiltRow(BaseModel):
    label: str
    trades: int
    wins: int
    wr_pct: float | None = None
    total_pnl: float = 0.0
    avg_r: float | None = None


class TiltReport(BaseModel):
    after_losses: list[TiltRow] = Field(default_factory=list)    # 0 / 1 / 2+ consecutive losses before entry
    reentry_30m: TiltRow | None = None                           # entered ≤30 min after a loss closed
    by_daily_order: list[TiltRow] = Field(default_factory=list)  # 1st / 2nd / 3rd+ trade of the day (UTC)


class WhatIfScenario(BaseModel):
    """A rule replayed on the trade history (same outcomes assumed — a simple replay, not a forecast)."""
    id: str                    # risk_cap | daily_loss_stop | goal_daily_loss | goal_max_trades | pause_pair | pause_session | combined
    rule: str
    trades_affected: int
    pnl_before: float
    pnl_after: float
    impact: float              # pnl_after - pnl_before


# ── Main response model ───────────────────────────────────────────────────────

class PerformanceReport(BaseModel):
    profile_id: int
    period: str                            # "30d" | "90d" | "180d" | "all"
    scope: str = "all"                     # population of the breakdown panels: "all" | "disciplined"
    currency: str | None = None            # profile currency of every money figure (e.g. "EUR")
    generated_at: str                      # ISO datetime

    # ── 1. KPI summary (disciplined trades — kept for AI prompt / backward compat)
    kpi: KPISummary

    # ── 1b. Account reality — all closed trades, break-even excluded
    kpi_all: KPIReality = Field(default_factory=KPIReality)

    # ── 1c. Discipline blocks
    risk_profile: RiskProfile = Field(default_factory=RiskProfile)
    plan_adherence: PlanAdherence = Field(default_factory=PlanAdherence)
    tilt: TiltReport = Field(default_factory=TiltReport)
    what_if: list[WhatIfScenario] = Field(default_factory=list)

    # ── 2. Equity curve
    equity_curve: list[EquityPoint]

    # ── 3. WR by strategy
    wr_by_strategy: list[WRByStat]

    # ── 4. WR by session
    wr_by_session: list[WRByStat]

    # ── 5. WR by hour (UTC)
    wr_by_hour: list[WRByHour]

    # ── 5b. WR by day × hour (UTC) — heatmap
    wr_by_day_hour: list[WRByDayHour] = Field(default_factory=list)

    # ── 6. Pair leaderboard
    pair_leaderboard: list[WRByStat]

    # ── 7. TP hit rates
    tp_hit_rates: list[TPHitRate]

    # ── 8. Max drawdown curve
    drawdown: list[DrawdownPoint]

    # ── 9. Trade type distribution
    trade_type_dist: list[TradeTypeRow]

    # ── 10. Real vs planned R:R scatter
    rr_scatter: list[RRScatterPoint]

    # ── 11. Direction bias
    direction_bias: list[DirectionRow]

    # ── 12–13. Tag frequency on winners / losers
    top_tags_winners: list[TagFrequency]
    top_tags_losers: list[TagFrequency]

    # ── 14. Repeat errors (tags that appear most on losing trades)
    repeat_errors: list[RepeatError]

    # ── 15. Review rate
    review_rate: ReviewRateOut

    # ── 16. Volatility correlation — pair VI (6 buckets by vi_score threshold)
    vi_correlation: list[VIBucket] = Field(default_factory=list)

    # ── 17. Volatility correlation — market VI (by regime field on market_vi_snapshots)
    vi_correlation_market: list[VIBucket] = Field(default_factory=list)

    # ── 18. Top / Worst trades (by realized P&L)
    top_trades: list[TradeSummaryRow] = Field(default_factory=list)
    worst_trades: list[TradeSummaryRow] = Field(default_factory=list)

    # ── 19. Strategy × Session cross-tab (disciplined filter)
    wr_by_strategy_session: list[StrategySessionRow] = Field(default_factory=list)

    # ── AI narrative (None if not generated yet / disabled)
    ai_summary: str | None = None
    ai_generated_at: str | None = None


# ── Analytics settings ────────────────────────────────────────────────────────

DEFAULT_ANALYTICS_CONFIG: dict = {
    "ai_enabled": False,
    "ai_provider": "openai",
    "ai_model": "gpt-4o-mini",
    "ai_refresh": "daily",          # "per_trade" | "daily" | "manual"
    "ai_refresh_hours": 24,
}


class AnalyticsSettingsOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    profile_id: int
    config: dict


class AnalyticsSettingsUpdateIn(BaseModel):
    ai_enabled: bool | None = None
    ai_provider: str | None = Field(default=None, pattern="^(openai|anthropic|perplexity|groq|gemini)$")
    ai_model: str | None = None
    ai_refresh: str | None = Field(default=None, pattern="^(per_trade|daily|manual)$")
    ai_refresh_hours: int | None = Field(default=None, ge=1, le=720)


# ── AI keys ───────────────────────────────────────────────────────────────────

class AIKeysStatusOut(BaseModel):
    """Never exposes raw or encrypted keys — only which providers are configured."""
    profile_id: int
    openai_configured: bool
    anthropic_configured: bool
    perplexity_configured: bool
    groq_configured: bool
    gemini_configured: bool


class AIKeysUpdateIn(BaseModel):
    """Plain-text keys submitted by the user — encrypted before storage."""
    openai_key: str | None = None       # None = keep existing | "" = clear
    anthropic_key: str | None = None
    perplexity_key: str | None = None
    groq_key: str | None = None
    gemini_key: str | None = None


# ── AI generation ─────────────────────────────────────────────────────────────

class AIGenerateOut(BaseModel):
    summary: str
    provider: str
    model: str
    tokens_used: int | None = None
    generated_at: str


# ── Strengths (cross-profile, shown on the Trades page) ───────────────────────

class StrengthBucket(BaseModel):
    """Stats of one group of trades. Compared in R, so profiles in different currencies mix safely."""
    label: str
    trades: int
    win_rate: float          # 0-100
    avg_r: float             # average realized R (pnl / risk) per trade
    reliable: bool           # trades >= min_trades


class ConfidenceEdge(BaseModel):
    """Best confidence threshold: trades scored >= threshold versus the ones scored below."""
    threshold: int
    high: StrengthBucket
    low: StrengthBucket


class StrengthsReport(BaseModel):
    market_type: str
    profiles_count: int
    trades_count: int
    min_trades: int
    sessions: list[StrengthBucket]
    best_session: str | None = None
    first_trade: StrengthBucket
    later_trades: StrengthBucket
    confidence: ConfidenceEdge | None = None
    best_strategies: list[StrengthBucket] = []
