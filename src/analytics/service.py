"""
Phase 6A — Analytics service layer.

compute_performance_report(profile_id, period, db) → PerformanceReport

Computes all 15 analytics metrics from the trades table using
SQLAlchemy 2.0 ORM + raw SQL for aggregations.

Period filter:
  "30d"  → last 30 days (closed_at)
  "90d"  → last 90 days
  "180d" → last 180 days
  "all"  → no date filter

Disciplined filter (mirrors the frontend strategy WR logic):
  Excludes trades where post_trade_review.tags contains a tag starting
  with "strategy_broken_" AND trades that are break-even (abs(pnl_pct) < min_pnl_pct_for_stats).
"""

from __future__ import annotations

import copy
import logging
from datetime import UTC, datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import text
from sqlalchemy.orm import Session

from src.analytics.models import AnalyticsAICache, AnalyticsAIKeys, AnalyticsSettings
from src.analytics.schemas import (
    DEFAULT_ANALYTICS_CONFIG,
    AIKeysStatusOut,
    DirectionRow,
    DrawdownPoint,
    EquityPoint,
    KPIReality,
    KPISummary,
    PerformanceReport,
    PlanAdherence,
    RepeatError,
    ReviewRateOut,
    RiskBucket,
    RiskPoint,
    RiskProfile,
    RRScatterPoint,
    StrategySessionCell,
    StrategySessionRow,
    TagFrequency,
    TiltReport,
    TiltRow,
    TPHitRate,
    TradeSummaryRow,
    TradeTypeRow,
    VIBucket,
    WhatIfScenario,
    WRByDayHour,
    WRByHour,
    WRByStat,
)
from src.core.models.broker import Profile
from src.risk_management.engine import _deep_merge

logger = logging.getLogger(__name__)

VALID_PERIODS = {"30d", "90d", "180d", "all"}
# "all": every closed trade except break-even (account reality)
# "disciplined": additionally excludes trades flagged strategy_broken
VALID_SCOPES = {"all", "disciplined"}


def _period_cutoff(period: str) -> datetime | None:
    """Return the earliest closed_at datetime for the given period, or None for 'all'."""
    days_map = {"30d": 30, "90d": 90, "180d": 180}
    if period in days_map:
        return datetime.now(UTC).replace(tzinfo=None) - timedelta(days=days_map[period])
    return None


# ── Settings CRUD ─────────────────────────────────────────────────────────────

def get_analytics_settings(profile_id: int, db: Session) -> AnalyticsSettings:
    row = db.query(AnalyticsSettings).filter_by(profile_id=profile_id).first()
    if row is None:
        row = AnalyticsSettings(profile_id=profile_id, config=copy.deepcopy(DEFAULT_ANALYTICS_CONFIG))
        db.add(row)
        db.commit()
        db.refresh(row)
    return row


# AI settings and keys are shared by all profiles: configure once, works everywhere.
AI_CONFIG_KEYS = ("ai_enabled", "ai_provider", "ai_model", "ai_refresh", "ai_refresh_hours")

# Groq retired these models; saved configs are mapped to the successor.
GROQ_MODEL_REPLACEMENTS = {
    "llama-3.3-70b-versatile": "openai/gpt-oss-120b",
    "llama-3.1-8b-instant": "openai/gpt-oss-20b",
    "mistral-saba-24b": "openai/gpt-oss-120b",
    "qwen/qwen3-32b": "openai/gpt-oss-120b",
    "qwen/qwen3.6-27b": "qwen/qwen3.8-27b",
    "meta-llama/llama-4-scout-17b-16e-instruct": "openai/gpt-oss-120b",
}


def get_effective_analytics_config(profile_id: int, db: Session) -> dict:
    """Profile config with the shared AI settings overlaid (own if enabled, else any enabled profile)."""
    own = get_analytics_settings(profile_id, db)
    ai_source = own
    if not (own.config or {}).get("ai_enabled"):
        other = (
            db.query(AnalyticsSettings)
            .filter(
                AnalyticsSettings.profile_id != profile_id,
                AnalyticsSettings.config["ai_enabled"].as_boolean().is_(True),
            )
            .order_by(AnalyticsSettings.updated_at.desc())
            .first()
        )
        if other is not None:
            ai_source = other
    config = dict(own.config or {})
    for key in AI_CONFIG_KEYS:
        if key in (ai_source.config or {}):
            config[key] = ai_source.config[key]
    if config.get("ai_provider") == "groq":
        config["ai_model"] = GROQ_MODEL_REPLACEMENTS.get(config.get("ai_model", ""), config.get("ai_model"))
    return config


def update_analytics_settings(profile_id: int, patch: dict, db: Session) -> AnalyticsSettings:
    row = get_analytics_settings(profile_id, db)
    ai_patch = {k: v for k, v in patch.items() if k in AI_CONFIG_KEYS}
    now = datetime.now(UTC).replace(tzinfo=None)
    row.config = _deep_merge(row.config, patch)
    row.updated_at = now
    if ai_patch:
        for other in db.query(AnalyticsSettings).filter(AnalyticsSettings.profile_id != profile_id).all():
            other.config = _deep_merge(other.config or {}, ai_patch)
            other.updated_at = now
    db.commit()
    db.refresh(row)
    return row


# ── AI keys CRUD ──────────────────────────────────────────────────────────────

AI_KEY_COLUMNS = {
    "openai": "openai_key_enc",
    "anthropic": "anthropic_key_enc",
    "perplexity": "perplexity_key_enc",
    "groq": "groq_key_enc",
    "gemini": "gemini_key_enc",
}


def get_ai_keys_row(profile_id: int, db: Session) -> AnalyticsAIKeys:
    row = db.query(AnalyticsAIKeys).filter_by(profile_id=profile_id).first()
    if row is None:
        row = AnalyticsAIKeys(profile_id=profile_id)
        db.add(row)
        db.commit()
        db.refresh(row)
    return row


def resolve_ai_key_enc(profile_id: int, provider: str, db: Session) -> bytes | None:
    """Encrypted key for a provider: own if set, else the most recently updated one from any profile."""
    column = AI_KEY_COLUMNS[provider]
    own = get_ai_keys_row(profile_id, db)
    if getattr(own, column) is not None:
        return getattr(own, column)
    other = (
        db.query(AnalyticsAIKeys)
        .filter(AnalyticsAIKeys.profile_id != profile_id, getattr(AnalyticsAIKeys, column).is_not(None))
        .order_by(AnalyticsAIKeys.updated_at.desc())
        .first()
    )
    return getattr(other, column) if other is not None else None


def get_ai_keys_status(profile_id: int, db: Session) -> AIKeysStatusOut:
    configured = {p: resolve_ai_key_enc(profile_id, p, db) is not None for p in AI_KEY_COLUMNS}
    return AIKeysStatusOut(
        profile_id=profile_id,
        openai_configured=configured["openai"],
        anthropic_configured=configured["anthropic"],
        perplexity_configured=configured["perplexity"],
        groq_configured=configured["groq"],
        gemini_configured=configured["gemini"],
    )


# ── Core analytics computation ────────────────────────────────────────────────

def compute_performance_report(
    profile_id: int, period: str, db: Session, scope: str = "all"
) -> PerformanceReport:
    if period not in VALID_PERIODS:
        raise HTTPException(status_code=400, detail=f"Invalid period '{period}'. Use: {VALID_PERIODS}")
    if scope not in VALID_SCOPES:
        raise HTTPException(status_code=400, detail=f"Invalid scope '{scope}'. Use: {VALID_SCOPES}")

    # Verify profile exists
    profile = db.query(Profile).filter(Profile.id == profile_id).first()
    if profile is None:
        raise HTTPException(status_code=404, detail=f"Profile {profile_id} not found.")

    cutoff = _period_cutoff(period)

    # ── Base query params ──────────────────────────────────────────────────
    params: dict = {"profile_id": profile_id, "min_pnl_pct": float(profile.min_pnl_pct_for_stats)}
    date_filter = ""
    if cutoff is not None:
        params["cutoff"] = cutoff
        date_filter = "AND t.closed_at >= :cutoff"

    # ── Fetch all closed trades for this profile+period ────────────────────
    trades_sql = text(f"""
        SELECT
            t.id,
            t.pair,
            t.direction,
            t.entry_date,
            t.closed_at,
            t.realized_pnl,
            t.risk_amount,
            t.potential_profit,
            t.session_tag,
            t.post_trade_review,
            t.close_notes,
            t.entry_screenshot_urls,
            t.close_screenshot_urls,
            t.entry_price,
            t.initial_stop_loss,
            -- lot-weighted average exit price and the furthest TP, used for plan-adherence stats
            (SELECT SUM(p.exit_price * p.lot_percentage) / NULLIF(SUM(p.lot_percentage), 0)
               FROM positions p
              WHERE p.trade_id = t.id AND p.exit_price IS NOT NULL) AS exit_avg,
            (SELECT p.take_profit_price FROM positions p
              WHERE p.trade_id = t.id AND p.take_profit_price IS NOT NULL
              ORDER BY p.position_number DESC LIMIT 1) AS final_tp,
            COALESCE(
              (t.realized_pnl / NULLIF(t.risk_amount, 0) * 100),
              0
            ) AS pnl_pct,
            -- is_be: |pnl/risk| < threshold (same units as min_pnl_pct_for_stats)
            -- ⚠️ do NOT multiply by 100 here — min_pnl_pct_for_stats is stored as ratio (0.100 = 10%)
            ABS(COALESCE(t.realized_pnl / NULLIF(t.risk_amount, 0), 0)) < :min_pnl_pct AS is_be,
            -- strategy_broken: a trade is broken only when ALL its assigned strategies are flagged.
            -- If at least ONE strategy has no 'strategy_broken_{id}' tag → the trade is not broken.
            -- Trades with no assigned strategy: broken if any strategy_broken_* tag present (legacy).
            CASE
              WHEN NOT EXISTS (
                SELECT 1 FROM trade_strategies ts_sb WHERE ts_sb.trade_id = t.id
              ) THEN
                EXISTS (
                  SELECT 1 FROM jsonb_array_elements_text(
                    COALESCE(t.post_trade_review->'tags', '[]'::jsonb)
                  ) tag WHERE tag LIKE 'strategy_broken_%'
                )
              ELSE
                NOT EXISTS (
                  SELECT 1 FROM trade_strategies ts_sb
                  WHERE ts_sb.trade_id = t.id
                    AND NOT (
                      COALESCE(t.post_trade_review->'tags', '[]'::jsonb)
                      ? ('strategy_broken_' || ts_sb.strategy_id::text)
                    )
                )
            END AS is_strategy_broken,
            -- strategy_name: first assigned strategy (LIMIT 1 to avoid double-counting)
            (SELECT CASE WHEN s.emoji IS NOT NULL AND s.emoji != ''
                         THEN s.emoji || ' ' || s.name ELSE s.name END
             FROM trade_strategies ts
             JOIN strategies s ON s.id = ts.strategy_id
             WHERE ts.trade_id = t.id ORDER BY ts.id LIMIT 1) AS strategy_name
        FROM trades t
        WHERE t.profile_id = :profile_id
          AND t.status = 'closed'
          AND t.realized_pnl IS NOT NULL
          {date_filter}
        ORDER BY t.closed_at ASC
    """)
    rows = db.execute(trades_sql, params).mappings().all()

    if not rows:
        return _empty_report(profile_id, period)

    # ── Build Python lists for in-memory aggregations ─────────────────────
    trades = [dict(r) for r in rows]

    # One population rule for every panel:
    #   reality     = all closed trades except break-even (matches ATD's win-rate counters)
    #   disciplined = reality minus trades flagged strategy_broken
    reality = [t for t in trades if not t["is_be"]]
    disciplined = [t for t in reality if not t["is_strategy_broken"]]
    panel = reality if scope == "all" else disciplined
    sql_params = {**params, "trade_ids": [t["id"] for t in panel]}
    sql_filter = f"{date_filter} AND t.id = ANY(:trade_ids)"

    deposits = _load_deposits(db, profile_id)
    capital_map = _capital_at_entry(profile, deposits, db)

    kpi = _compute_kpi(trades, profile)
    kpi_all = _compute_kpi_all(trades, reality)
    # Real account curves: every closed trade (break-even P&L is real money)
    equity_curve = _compute_equity_curve(trades)
    drawdown = _compute_drawdown(equity_curve, float(profile.capital_start), deposits)
    wr_by_strategy = _compute_wr_by_strategy(
        profile_id, period, cutoff, db, sql_params, sql_filter, scope=scope
    )
    wr_by_session = _compute_wr_by_session(panel)
    wr_by_hour = _compute_wr_by_hour(panel)
    wr_by_day_hour = _compute_wr_by_day_hour(panel)
    pair_leaderboard = _compute_pair_leaderboard(panel, float(profile.capital_start))
    tp_hit_rates = _compute_tp_hit_rates(profile_id, period, cutoff, db, sql_params, sql_filter)
    trade_type_dist = _compute_trade_type_dist(panel)
    rr_scatter = _compute_rr_scatter(panel)
    direction_bias = _compute_direction_bias(panel)
    top_tags_winners, top_tags_losers, repeat_errors = _compute_tag_stats(panel)
    review_rate = _compute_review_rate(trades)
    vi_correlation = _compute_vi_correlation(profile_id, cutoff, db, sql_params, sql_filter)
    vi_correlation_market = _compute_vi_correlation_market(
        profile_id, cutoff, db, sql_params, sql_filter
    )
    top_trades, worst_trades = _compute_top_worst_trades(trades)
    wr_by_strategy_session = _compute_wr_by_strategy_session(profile_id, db, sql_params, sql_filter)
    risk_profile = _compute_risk_profile(profile, panel, capital_map)
    plan_adherence = _compute_plan_adherence(panel)
    tilt = _compute_tilt(panel, reality)
    # In the "all" scope the break-even trades are outside the replay but still part of the net result
    untouched = (
        sum(float(t["realized_pnl"]) for t in trades if t["is_be"]) if scope == "all" else 0.0
    )
    what_if = _compute_what_if(profile, panel, capital_map, untouched, _daily_goal(db, profile_id))
    # ── AI cache lookup ────────────────────────────────────────────────────
    ai_summary: str | None = None
    ai_generated_at: str | None = None
    cache = (
        db.query(AnalyticsAICache)
        .filter_by(profile_id=profile_id, period=period)
        .first()
    )
    if cache is not None:
        ai_summary = cache.summary
        ai_generated_at = cache.generated_at.isoformat()

    return PerformanceReport(
        profile_id=profile_id,
        period=period,
        scope=scope,
        currency=profile.currency,
        generated_at=datetime.now(UTC).replace(tzinfo=None).isoformat(),
        kpi=kpi,
        kpi_all=kpi_all,
        risk_profile=risk_profile,
        plan_adherence=plan_adherence,
        tilt=tilt,
        what_if=what_if,
        equity_curve=equity_curve,
        wr_by_strategy=wr_by_strategy,
        wr_by_session=wr_by_session,
        wr_by_hour=wr_by_hour,
        wr_by_day_hour=wr_by_day_hour,
        pair_leaderboard=pair_leaderboard,
        tp_hit_rates=tp_hit_rates,
        drawdown=drawdown,
        trade_type_dist=trade_type_dist,
        rr_scatter=rr_scatter,
        direction_bias=direction_bias,
        top_tags_winners=top_tags_winners,
        top_tags_losers=top_tags_losers,
        repeat_errors=repeat_errors,
        review_rate=review_rate,
        vi_correlation=vi_correlation,
        vi_correlation_market=vi_correlation_market,
        top_trades=top_trades,
        worst_trades=worst_trades,
        wr_by_strategy_session=wr_by_strategy_session,
        ai_summary=ai_summary,
        ai_generated_at=ai_generated_at,
    )


# ── KPI ───────────────────────────────────────────────────────────────────────

def _compute_kpi(trades: list[dict], profile: Profile) -> KPISummary:
    total = len(trades)
    disciplined = [t for t in trades if not t["is_be"] and not t["is_strategy_broken"]]
    d_count = len(disciplined)

    # Raw WR
    raw_wins = sum(1 for t in trades if float(t["pnl_pct"]) > 0)
    raw_wr = round(raw_wins / total * 100, 1) if total else None

    # Disciplined WR
    d_wins = sum(1 for t in disciplined if float(t["pnl_pct"]) > 0)
    d_wr = round(d_wins / d_count * 100, 1) if d_count else None

    # Expectancy (based on disciplined trades)
    wins_pnl = [float(t["realized_pnl"]) for t in disciplined if float(t["pnl_pct"]) > 0]
    losses_pnl = [float(t["realized_pnl"]) for t in disciplined if float(t["pnl_pct"]) <= 0]
    avg_win = sum(wins_pnl) / len(wins_pnl) if wins_pnl else None
    avg_loss = sum(losses_pnl) / len(losses_pnl) if losses_pnl else None  # negative

    expectancy: float | None = None
    if d_wr is not None and avg_win is not None and avg_loss is not None:
        wr_ratio = d_wr / 100
        expectancy = round(wr_ratio * avg_win + (1 - wr_ratio) * avg_loss, 2)

    # Profit factor
    gross_profit = sum(wins_pnl) if wins_pnl else 0.0
    gross_loss = abs(sum(losses_pnl)) if losses_pnl else 0.0
    profit_factor = round(gross_profit / gross_loss, 3) if gross_loss > 0 else None

    # Streak
    current_streak, best_win_streak, worst_loss_streak = _compute_streaks(trades)

    r_values = _r_multiples(disciplined)
    expectancy_r = round(sum(r_values) / len(r_values), 2) if r_values else None

    return KPISummary(
        disciplined_wr=d_wr,
        raw_wr=raw_wr,
        expectancy=expectancy,
        expectancy_r=expectancy_r,
        profit_factor=profit_factor,
        current_streak=current_streak,
        best_win_streak=best_win_streak,
        worst_loss_streak=worst_loss_streak,
        total_trades=total,
        disciplined_trades=d_count,
        avg_win_pnl=round(avg_win, 2) if avg_win is not None else None,
        avg_loss_pnl=round(avg_loss, 2) if avg_loss is not None else None,
    )


def _r_multiples(trades: list[dict]) -> list[float]:
    """realized_pnl / risk_amount for trades with a usable risk."""
    out: list[float] = []
    for t in trades:
        risk = float(t["risk_amount"]) if t.get("risk_amount") else 0.0
        if risk > 0:
            out.append(float(t["realized_pnl"]) / risk)
    return out


def _compute_kpi_all(all_trades: list[dict], reality: list[dict]) -> KPIReality:
    """Account reality: every closed trade except break-even."""
    wins = [t for t in reality if float(t["realized_pnl"]) > 0]
    losses = [t for t in reality if float(t["realized_pnl"]) < 0]
    gross_win = sum(float(t["realized_pnl"]) for t in wins)
    gross_loss = abs(sum(float(t["realized_pnl"]) for t in losses))
    r_all = _r_multiples(reality)
    r_wins = _r_multiples(wins)
    r_losses = _r_multiples(losses)
    cur, best, worst = _compute_streaks(reality)
    return KPIReality(
        trades=len(reality),
        wins=len(wins),
        losses=len(losses),
        be_excluded=len(all_trades) - len(reality),
        wr_pct=round(len(wins) / len(reality) * 100, 1) if reality else None,
        profit_factor=round(gross_win / gross_loss, 3) if gross_loss > 0 else None,
        expectancy_r=round(sum(r_all) / len(r_all), 2) if r_all else None,
        avg_win_r=round(sum(r_wins) / len(r_wins), 2) if r_wins else None,
        avg_loss_r=round(sum(r_losses) / len(r_losses), 2) if r_losses else None,
        avg_win_pnl=round(gross_win / len(wins), 2) if wins else None,
        avg_loss_pnl=round(-gross_loss / len(losses), 2) if losses else None,
        total_pnl=round(sum(float(t["realized_pnl"]) for t in all_trades), 2),
        current_streak=cur,
        best_win_streak=best,
        worst_loss_streak=worst,
    )


def _compute_streaks(trades: list[dict]) -> tuple[int, int, int]:
    """Return (current_streak, best_win_streak, worst_loss_streak). Break-even trades are ignored."""
    trades = [t for t in trades if not t.get("is_be")]
    if not trades:
        return 0, 0, 0
    current = 0
    best_win = 0
    worst_loss = 0
    win_streak = 0
    loss_streak = 0
    for t in trades:
        is_win = float(t["pnl_pct"]) > 0
        if is_win:
            win_streak += 1
            loss_streak = 0
            best_win = max(best_win, win_streak)
        else:
            loss_streak += 1
            win_streak = 0
            worst_loss = min(worst_loss, -loss_streak)
    # Current streak: positive = win, negative = loss
    last = trades[-1]
    if float(last["pnl_pct"]) > 0:
        current = win_streak
    else:
        current = -loss_streak
    return current, best_win, worst_loss


# ── Equity curve ──────────────────────────────────────────────────────────────

def _compute_equity_curve(trades: list[dict]) -> list[EquityPoint]:
    cumulative = 0.0
    points: list[EquityPoint] = []
    for t in trades:
        pnl = float(t["realized_pnl"])
        cumulative += pnl
        closed_at = t["closed_at"]
        date_str = closed_at.strftime("%Y-%m-%d") if hasattr(closed_at, "strftime") else str(closed_at)[:10]
        points.append(EquityPoint(
            date=date_str,
            trade_id=t["id"],
            pnl=round(pnl, 2),
            cumulative_pnl=round(cumulative, 2),
        ))
    return points


# ── Drawdown curve ────────────────────────────────────────────────────────────

def _compute_drawdown(
    equity: list[EquityPoint],
    capital_start: float = 0.0,
    deposits: list[tuple[str, float]] | None = None,
) -> list[DrawdownPoint]:
    """Drawdown of the P&L curve, as % of the account base at its peak.

    base = capital_start + deposits made up to that day + peak cumulative P&L.
    Deposits are neutral (not profit), withdrawals are not losses. Using only the P&L
    as denominator produced nonsensical values (e.g. -194% on a tiny P&L peak).
    """
    if not equity:
        return []
    flows = sorted(deposits or [])
    peak_cum = 0.0  # the account starts at zero P&L
    points: list[DrawdownPoint] = []
    for e in equity:
        peak_cum = max(peak_cum, e.cumulative_pnl)
        deposited = sum(amount for day, amount in flows if day <= e.date)
        base = capital_start + deposited + peak_cum
        dd_pct = round((e.cumulative_pnl - peak_cum) / base * 100, 2) if base > 0 else 0.0
        points.append(DrawdownPoint(
            date=e.date,
            cumulative_pnl=e.cumulative_pnl,
            peak_pnl=round(peak_cum, 2),
            drawdown_pct=dd_pct,
        ))
    return points


# ── Deposits / capital at entry ───────────────────────────────────────────────

def _load_deposits(db: Session, profile_id: int) -> list[tuple[str, float]]:
    """Deposits (+) and withdrawals (-) as (YYYY-MM-DD, amount), oldest first."""
    rows = db.execute(
        text("SELECT deposit_date, amount FROM deposits WHERE profile_id = :p ORDER BY deposit_date, id"),
        {"p": profile_id},
    ).all()
    return [(r[0].isoformat(), float(r[1])) for r in rows]


def _capital_at_entry(
    profile: Profile, deposits: list[tuple[str, float]], db: Session
) -> dict[int, float]:
    """Estimated account capital when each closed trade was opened (all history).

    capital = capital_start + deposits up to the entry day + P&L of trades closed before entry.
    """
    rows = db.execute(
        text(
            "SELECT id, entry_date, closed_at, realized_pnl FROM trades "
            "WHERE profile_id = :p AND status = 'closed' AND realized_pnl IS NOT NULL"
        ),
        {"p": profile.id},
    ).mappings().all()
    start = float(profile.capital_start)
    closes = sorted((r["closed_at"], float(r["realized_pnl"])) for r in rows if r["closed_at"])
    out: dict[int, float] = {}
    for r in rows:
        entry = r["entry_date"]
        if entry is None:
            continue
        pnl_before = sum(pnl for closed, pnl in closes if closed <= entry)
        dep_before = sum(a for day, a in deposits if day <= entry.date().isoformat())
        out[r["id"]] = start + dep_before + pnl_before
    return out


# ── WR by strategy ────────────────────────────────────────────────────────────

def _compute_wr_by_strategy(
    profile_id: int,
    period: str,
    cutoff: datetime | None,
    db: Session,
    params: dict,
    date_filter: str,
    scope: str = "all",
) -> list[WRByStat]:
    # date_filter already restricts to the panel population (BE excluded, plus
    # strategy_broken excluded in 'disciplined' scope). In 'disciplined' scope we also
    # apply the per-strategy check: a trade stays counted for strategy A when only
    # strategy B was flagged broken on it.
    broken_filter = """
          AND (
              CASE
                  -- Per-strategy check: mirrors enrich_strategies_disciplined exactly
                  WHEN s.id IS NOT NULL THEN
                      NOT (COALESCE(t.post_trade_review->'tags', '[]'::jsonb) ? ('strategy_broken_' || s.id::text))
                  -- Unassigned trades: exclude if any strategy_broken tag present
                  ELSE
                      NOT EXISTS (
                          SELECT 1 FROM jsonb_array_elements_text(
                              COALESCE(t.post_trade_review->'tags', '[]'::jsonb)
                          ) tag WHERE tag LIKE 'strategy_broken_%'
                      )
              END
          )
    """ if scope == "disciplined" else ""
    sql = text(f"""
        SELECT
            COALESCE(
                CASE WHEN s.emoji IS NOT NULL AND s.emoji != '' THEN s.emoji || ' ' || s.name ELSE s.name END,
                'Unassigned'
            ) AS label,
            COUNT(*) AS trades,
            SUM(CASE WHEN t.realized_pnl > 0 THEN 1 ELSE 0 END) AS wins,
            SUM(CASE WHEN t.realized_pnl <= 0 THEN 1 ELSE 0 END) AS losses,
            ROUND(AVG(t.realized_pnl)::numeric, 2) AS avg_pnl,
            ROUND(SUM(t.realized_pnl)::numeric, 2) AS total_pnl,
            ROUND(AVG(t.realized_pnl / NULLIF(t.risk_amount, 0))::numeric, 2) AS avg_rr
        FROM trades t
        LEFT JOIN trade_strategies ts ON ts.trade_id = t.id
        LEFT JOIN strategies s ON s.id = ts.strategy_id
        WHERE t.profile_id = :profile_id
          AND t.status = 'closed'
          AND t.realized_pnl IS NOT NULL
          {broken_filter}
          {date_filter}
        GROUP BY s.name, s.emoji
        ORDER BY trades DESC
    """)
    rows = db.execute(sql, params).mappings().all()
    result = []
    for r in rows:
        trades = r["trades"]
        wins = r["wins"] or 0
        result.append(WRByStat(
            label=r["label"],
            trades=trades,
            wins=wins,
            losses=r["losses"] or 0,
            wr_pct=round(wins / trades * 100, 1) if trades else None,
            avg_pnl=float(r["avg_pnl"]) if r["avg_pnl"] is not None else None,
            total_pnl=float(r["total_pnl"] or 0),
            avg_pnl_pct=float(r["avg_rr"]) if r["avg_rr"] is not None else None,
        ))
    return result


# ── WR by session ─────────────────────────────────────────────────────────────

def _compute_wr_by_session(trades: list[dict]) -> list[WRByStat]:
    sessions: dict[str, dict] = {}
    for t in trades:
        label = t["session_tag"] or "Unknown"
        if label not in sessions:
            sessions[label] = {"trades": 0, "wins": 0, "losses": 0, "pnl_sum": 0.0}
        sessions[label]["trades"] += 1
        pnl = float(t["realized_pnl"])
        sessions[label]["pnl_sum"] += pnl
        if pnl > 0:
            sessions[label]["wins"] += 1
        else:
            sessions[label]["losses"] += 1

    order = ["Asian", "London", "Overlap", "New York", "Weekend", "Unknown"]
    result = []
    for label in order:
        if label in sessions:
            s = sessions.pop(label)
            tr = s["trades"]
            w = s["wins"]
            result.append(WRByStat(
                label=label,
                trades=tr,
                wins=w,
                losses=s["losses"],
                wr_pct=round(w / tr * 100, 1) if tr else None,
                avg_pnl=round(s["pnl_sum"] / tr, 2) if tr else None,
                total_pnl=round(s["pnl_sum"], 2),
            ))
    # Any remaining unexpected sessions
    for label, s in sessions.items():
        tr = s["trades"]
        w = s["wins"]
        result.append(WRByStat(
            label=label,
            trades=tr,
            wins=w,
            losses=s["losses"],
            wr_pct=round(w / tr * 100, 1) if tr else None,
            avg_pnl=round(s["pnl_sum"] / tr, 2) if tr else None,
            total_pnl=round(s["pnl_sum"], 2),
        ))
    return result


# ── WR by hour (UTC) ──────────────────────────────────────────────────────────

def _compute_wr_by_hour(trades: list[dict]) -> list[WRByHour]:
    hours: dict[int, dict] = {}
    for t in trades:
        entry = t["entry_date"]
        hour = entry.hour if hasattr(entry, "hour") else 0
        if hour not in hours:
            hours[hour] = {"trades": 0, "wins": 0}
        hours[hour]["trades"] += 1
        if float(t["pnl_pct"]) > 0:
            hours[hour]["wins"] += 1
    result = []
    for h in range(24):
        if h in hours:
            tr = hours[h]["trades"]
            w = hours[h]["wins"]
            result.append(WRByHour(
                hour=h,
                trades=tr,
                wins=w,
                wr_pct=round(w / tr * 100, 1) if tr else None,
            ))
        else:
            result.append(WRByHour(hour=h, trades=0, wins=0, wr_pct=None))
    return result


def _compute_wr_by_day_hour(trades: list[dict]) -> list[WRByDayHour]:
    """7×24 grid of WR% + avg actual R:R keyed by (weekday, UTC hour). Day 0=Mon ... 6=Sun."""
    grid: dict[tuple[int, int], dict] = {}
    for t in trades:
        entry = t["entry_date"]
        if not hasattr(entry, "hour"):
            continue
        day = entry.weekday()   # 0=Mon, 6=Sun
        hour = entry.hour
        key = (day, hour)
        if key not in grid:
            grid[key] = {"trades": 0, "wins": 0, "rr_sum": 0.0, "rr_count": 0}
        grid[key]["trades"] += 1
        if float(t["pnl_pct"]) > 0:
            grid[key]["wins"] += 1
        risk = float(t["risk_amount"]) if t.get("risk_amount") else None
        pnl = float(t["realized_pnl"]) if t.get("realized_pnl") is not None else None
        if risk and risk > 0 and pnl is not None:
            grid[key]["rr_sum"] += pnl / risk
            grid[key]["rr_count"] += 1
    result = []
    for (day, hour), v in sorted(grid.items()):
        tr, w = v["trades"], v["wins"]
        rr_count = v["rr_count"]
        avg_rr = round(v["rr_sum"] / rr_count, 2) if rr_count > 0 else None
        result.append(WRByDayHour(
            day=day,
            hour=hour,
            trades=tr,
            wins=w,
            wr_pct=round(w / tr * 100, 1) if tr else None,
            avg_rr=avg_rr,
        ))
    return result


# ── Top / Worst trades ────────────────────────────────────────────────────────

def _compute_top_worst_trades(
    trades: list[dict], n: int = 30
) -> tuple[list[TradeSummaryRow], list[TradeSummaryRow]]:
    """Return (top_n, worst_n) sorted by realized_pnl descending / ascending."""
    def to_row(t: dict) -> TradeSummaryRow:
        closed = t["closed_at"]
        date_str = closed.strftime("%Y-%m-%d") if hasattr(closed, "strftime") else str(closed)[:10]
        return TradeSummaryRow(
            trade_id=t["id"],
            pair=t["pair"],
            direction=t["direction"],
            session_tag=t["session_tag"] or "Unknown",
            closed_at=date_str,
            realized_pnl=round(float(t["realized_pnl"]), 2),
            strategy_name=t.get("strategy_name"),
            close_notes=t.get("close_notes") or None,
            entry_screenshot_urls=list(t.get("entry_screenshot_urls") or []),
            close_screenshot_urls=list(t.get("close_screenshot_urls") or []),
        )

    sorted_desc = sorted(trades, key=lambda t: float(t["realized_pnl"]), reverse=True)
    top_n = [to_row(t) for t in sorted_desc[:n]]
    worst_n = [to_row(t) for t in sorted_desc[max(0, len(sorted_desc) - n):][::-1]]
    return top_n, worst_n


# ── Strategy × Session cross-tab ──────────────────────────────────────────────

def _compute_wr_by_strategy_session(
    profile_id: int,
    db: Session,
    params: dict,
    date_filter: str,
) -> list[StrategySessionRow]:
    """Cross-tab of all closed trades: rows = strategies, cells = sessions."""
    sql = text(f"""
        SELECT
            COALESCE(
                CASE WHEN s.emoji IS NOT NULL AND s.emoji != '' THEN s.emoji || ' ' || s.name ELSE s.name END,
                'Unassigned'
            ) AS strategy,
            COALESCE(t.session_tag, 'Unknown') AS session,
            COUNT(*) AS trades,
            SUM(CASE WHEN t.realized_pnl > 0 THEN 1 ELSE 0 END) AS wins
        FROM trades t
        LEFT JOIN trade_strategies ts ON ts.trade_id = t.id
        LEFT JOIN strategies s ON s.id = ts.strategy_id
        WHERE t.profile_id = :profile_id
          AND t.status = 'closed'
          AND t.realized_pnl IS NOT NULL
          {date_filter}
        GROUP BY s.name, s.emoji, t.session_tag
        ORDER BY strategy, session
    """)
    rows = db.execute(sql, params).mappings().all()

    matrix: dict[str, dict[str, dict]] = {}
    for r in rows:
        strat = r["strategy"]
        sess = r["session"]
        if strat not in matrix:
            matrix[strat] = {}
        tr = r["trades"] or 0
        w = r["wins"] or 0
        matrix[strat][sess] = {
            "trades": tr,
            "wins": w,
            "wr_pct": round(w / tr * 100, 1) if tr else None,
        }

    session_order = ["Asian", "London", "Overlap", "New York", "Weekend", "Unknown"]
    result = []
    for strat in sorted(matrix.keys()):
        cells = [
            StrategySessionCell(
                session=sess,
                trades=data["trades"],
                wins=data["wins"],
                wr_pct=data["wr_pct"],
            )
            for sess, data in matrix[strat].items()
        ]
        cells.sort(key=lambda c: session_order.index(c.session) if c.session in session_order else 99)
        result.append(StrategySessionRow(strategy=strat, cells=cells))
    return result


# ── Pair leaderboard ──────────────────────────────────────────────────────────

def _compute_pair_leaderboard(trades: list[dict], capital: float) -> list[WRByStat]:
    """capital = profile.capital_start — used to express avg P&L as % of initial equity.
    Using capital_start (not capital_current) avoids division near-zero when capital
    has been depleted (e.g. after a liquidation)."""
    pairs: dict[str, dict] = {}
    for t in trades:
        label = t["pair"]
        if label not in pairs:
            pairs[label] = {"trades": 0, "wins": 0, "losses": 0, "pnl_sum": 0.0}
        pnl = float(t["realized_pnl"])
        pairs[label]["trades"] += 1
        pairs[label]["pnl_sum"] += pnl
        if pnl > 0:
            pairs[label]["wins"] += 1
        else:
            pairs[label]["losses"] += 1
    result = []
    for label, p in sorted(pairs.items(), key=lambda x: x[1]["trades"], reverse=True):
        tr = p["trades"]
        w = p["wins"]
        avg_pnl = round(p["pnl_sum"] / tr, 2) if tr else None
        # avg_pnl_pct = avg P&L as % of current capital (equity impact per trade)
        avg_pnl_pct = round(avg_pnl / capital * 100, 2) if avg_pnl is not None and capital > 0 else None
        result.append(WRByStat(
            label=label,
            trades=tr,
            wins=w,
            losses=p["losses"],
            wr_pct=round(w / tr * 100, 1) if tr else None,
            avg_pnl=avg_pnl,
            total_pnl=round(p["pnl_sum"], 2),
            avg_pnl_pct=avg_pnl_pct,
        ))
    return result


# ── TP hit rates ──────────────────────────────────────────────────────────────

def _compute_tp_hit_rates(
    profile_id: int,
    period: str,
    cutoff: datetime | None,
    db: Session,
    params: dict,
    date_filter: str,
) -> list[TPHitRate]:
    # tp_hit=TRUE  → position exited at its take_profit_price (set by partial_close)
    # tp_hit=FALSE → position closed early via full_close before reaching TP
    # early_exits (TP1 only): TP1 position closed but tp_hit=FALSE
    sql = text(f"""
        SELECT
            p.position_number,
            COUNT(*) AS total,
            SUM(CASE WHEN p.tp_hit = TRUE THEN 1 ELSE 0 END) AS hits,
            SUM(CASE
                WHEN p.position_number = 1
                     AND p.status = 'closed'
                     AND p.tp_hit = FALSE
                THEN 1 ELSE 0
            END) AS early_exits
        FROM positions p
        JOIN trades t ON t.id = p.trade_id
        WHERE t.profile_id = :profile_id
          AND t.status = 'closed'
          AND p.is_runner = FALSE
          {date_filter}
        GROUP BY p.position_number
        ORDER BY p.position_number
    """)
    rows = db.execute(sql, params).mappings().all()
    result = []
    for r in rows:
        total = r["total"] or 0
        hits = r["hits"] or 0
        early = r["early_exits"] or 0
        result.append(TPHitRate(
            tp_number=r["position_number"],
            total=total,
            hits=hits,
            hit_rate_pct=round(hits / total * 100, 1) if total else None,
            early_exits=early if r["position_number"] == 1 else 0,
        ))
    # Sequential denominators: TP2 = of TP1 hits, TP3 = of TP2 hits.
    for i in range(1, len(result)):
        prev_hits = result[i - 1].hits
        cur_hits = min(result[i].hits, prev_hits)
        result[i] = TPHitRate(
            tp_number=result[i].tp_number,
            total=prev_hits,
            hits=cur_hits,
            hit_rate_pct=round(cur_hits / prev_hits * 100, 1) if prev_hits else None,
            early_exits=0,
        )
    return result


# ── Trade type distribution ───────────────────────────────────────────────────

def _compute_trade_type_dist(trades: list[dict]) -> list[TradeTypeRow]:
    buckets: dict[str, dict] = {"scalp": {"c": 0, "w": 0, "pnl": 0.0}, "intraday": {"c": 0, "w": 0, "pnl": 0.0}, "swing": {"c": 0, "w": 0, "pnl": 0.0}}
    for t in trades:
        entry = t["entry_date"]
        closed = t["closed_at"]
        if entry and closed and hasattr(entry, "hour") and hasattr(closed, "hour"):
            duration_h = (closed - entry).total_seconds() / 3600
        else:
            duration_h = 0
        if duration_h < 1:
            key = "scalp"
        elif duration_h <= 24:
            key = "intraday"
        else:
            key = "swing"
        pnl = float(t["realized_pnl"])
        buckets[key]["c"] += 1
        buckets[key]["pnl"] += pnl
        if pnl > 0:
            buckets[key]["w"] += 1
    result = []
    for trade_type in ["scalp", "intraday", "swing"]:
        b = buckets[trade_type]
        c, w = b["c"], b["w"]
        result.append(TradeTypeRow(
            trade_type=trade_type,
            count=c,
            wins=w,
            wr_pct=round(w / c * 100, 1) if c else None,
            avg_pnl=round(b["pnl"] / c, 2) if c else None,
        ))
    return result


# ── R:R scatter ───────────────────────────────────────────────────────────────

def _compute_rr_scatter(trades: list[dict]) -> list[RRScatterPoint]:
    result = []
    for t in trades:
        risk = float(t["risk_amount"]) if t["risk_amount"] else None
        pnl = float(t["realized_pnl"])
        pot = float(t["potential_profit"]) if t["potential_profit"] else None
        actual_rr = round(pnl / risk, 2) if risk and risk > 0 else None
        planned_rr = round(pot / risk, 2) if risk and risk > 0 and pot else None
        closed = t.get("closed_at")
        if closed is None:
            closed_at_str: str | None = None
        elif hasattr(closed, "isoformat"):
            closed_at_str = closed.isoformat()[:16]
        else:
            closed_at_str = str(closed)[:16]
        result.append(RRScatterPoint(
            trade_id=t["id"],
            planned_rr=planned_rr,
            actual_rr=actual_rr,
            is_win=pnl > 0,
            pair=t["pair"],
            strategy_name=t.get("strategy_name"),
            session_tag=t.get("session_tag") or None,
            closed_at=closed_at_str,
        ))
    return result


# ── Direction bias ────────────────────────────────────────────────────────────

def _compute_direction_bias(trades: list[dict]) -> list[DirectionRow]:
    dirs: dict[str, dict] = {}
    for t in trades:
        d = t["direction"].lower()
        if d not in dirs:
            dirs[d] = {"trades": 0, "wins": 0, "pnl": 0.0}
        pnl = float(t["realized_pnl"])
        dirs[d]["trades"] += 1
        dirs[d]["pnl"] += pnl
        if pnl > 0:
            dirs[d]["wins"] += 1
    result = []
    for direction in ["long", "short"]:
        if direction in dirs:
            b = dirs[direction]
            tr, w = b["trades"], b["wins"]
            result.append(DirectionRow(
                direction=direction,
                trades=tr,
                wins=w,
                wr_pct=round(w / tr * 100, 1) if tr else None,
                total_pnl=round(b["pnl"], 2),
            ))
    return result


# ── Tag stats ─────────────────────────────────────────────────────────────────

# Tags reflecting positive execution quality — always excluded from losers/repeat-errors
_POSITIVE_EXECUTION_TAGS = frozenset({"good_entry", "good_sl", "smart_exit"})


def _compute_tag_stats(
    trades: list[dict],
) -> tuple[list[TagFrequency], list[TagFrequency], list[RepeatError]]:
    wins = [t for t in trades if float(t["realized_pnl"]) > 0]
    losses = [t for t in trades if float(t["realized_pnl"]) <= 0]

    top_winners = _tag_frequency(wins, top_n=10)
    top_losers = _tag_frequency(losses, top_n=10, exclude_tags=_POSITIVE_EXECUTION_TAGS)

    # Repeat errors: tags on losers that appear in ≥2 losing trades
    repeat_errors = _compute_repeat_errors(losses)

    return top_winners, top_losers, repeat_errors


def _tag_frequency(
    trades: list[dict],
    top_n: int = 10,
    exclude_tags: frozenset[str] | None = None,
) -> list[TagFrequency]:
    tag_count: dict[str, int] = {}
    for t in trades:
        ptr = t.get("post_trade_review") or {}
        tags = ptr.get("tags") if isinstance(ptr, dict) else []
        for tag in (tags or []):
            if tag and not tag.startswith("strategy_broken_"):
                if exclude_tags and tag in exclude_tags:
                    continue
                tag_count[tag] = tag_count.get(tag, 0) + 1
    total = len(trades)
    sorted_tags = sorted(tag_count.items(), key=lambda x: x[1], reverse=True)[:top_n]
    return [
        TagFrequency(
            tag=tag,
            count=count,
            pct=round(count / total * 100, 1) if total else 0.0,
        )
        for tag, count in sorted_tags
    ]


def _compute_repeat_errors(losses: list[dict]) -> list[RepeatError]:
    """Tags appearing on ≥2 losing trades, sorted by frequency."""
    tag_data: dict[str, dict] = {}
    for t in losses:
        ptr = t.get("post_trade_review") or {}
        tags = ptr.get("tags") if isinstance(ptr, dict) else []
        closed_at = t["closed_at"]
        date_str = closed_at.strftime("%Y-%m-%d") if hasattr(closed_at, "strftime") else str(closed_at)[:10]
        for tag in (tags or []):
            if tag and not tag.startswith("strategy_broken_") and tag not in _POSITIVE_EXECUTION_TAGS:
                if tag not in tag_data:
                    tag_data[tag] = {"count": 0, "last_seen": date_str}
                tag_data[tag]["count"] += 1
                if date_str > tag_data[tag]["last_seen"]:
                    tag_data[tag]["last_seen"] = date_str
    errors = [
        RepeatError(tag=tag, error_count=d["count"], last_seen=d["last_seen"])
        for tag, d in tag_data.items()
        if d["count"] >= 2
    ]
    return sorted(errors, key=lambda x: x.error_count, reverse=True)


# ── Review rate ───────────────────────────────────────────────────────────────

def _compute_review_rate(trades: list[dict]) -> ReviewRateOut:
    total = len(trades)
    reviewed = 0
    for t in trades:
        ptr = t.get("post_trade_review") or {}
        outcome = ptr.get("outcome") if isinstance(ptr, dict) else None
        has_outcome = bool(outcome)
        has_notes = bool(t.get("close_notes"))
        has_screenshots = bool(t.get("close_screenshot_urls"))
        tags = ptr.get("tags") if isinstance(ptr, dict) else []
        has_non_strategy_tag = any(
            not tag.startswith("strategy_broken_") for tag in (tags or [])
        )
        if has_outcome and has_notes and has_screenshots and has_non_strategy_tag:
            reviewed += 1
    return ReviewRateOut(
        total_closed=total,
        reviewed_count=reviewed,
        review_rate_pct=round(reviewed / total * 100, 1) if total else 0.0,
    )


# ── Volatility correlation ────────────────────────────────────────────────────

def _compute_vi_correlation(
    profile_id: int,
    cutoff: datetime | None,
    db: Session,
    params: dict,
    date_filter: str,
) -> list[VIBucket]:
    """Bucket closed trades by pair VI score at entry time (volatility_snapshots, 1h, ±3h).

    Uses the same 6-regime scale as score_to_regime():
        Dead     vi < 0.17
        Calm     0.17 – 0.33
        Normal   0.33 – 0.50
        Trending 0.50 – 0.67  ← directional move, historically best R:R
        Active   0.67 – 0.83
        Extreme  ≥ 0.83
    """
    sql = text(f"""
        WITH trade_vi AS (
            SELECT
                t.id,
                t.realized_pnl > 0 AS is_win,
                t.realized_pnl            AS pnl,
                (
                    SELECT vs.vi_score
                    FROM volatility_snapshots vs
                    WHERE vs.pair = t.pair
                      AND vs.timeframe = '1h'
                      AND vs.timestamp
                          BETWEEN (t.entry_date::timestamp - INTERVAL '3 hours')
                              AND (t.entry_date::timestamp + INTERVAL '3 hours')
                    ORDER BY ABS(EXTRACT(EPOCH FROM (
                        vs.timestamp - t.entry_date::timestamp
                    )))
                    LIMIT 1
                ) AS vi_score
            FROM trades t
            WHERE t.profile_id = :profile_id
              AND t.status = 'closed'
              AND t.realized_pnl IS NOT NULL
              {date_filter}
        )
        SELECT
            CASE
                WHEN vi_score < 0.17 THEN 'Dead'
                WHEN vi_score < 0.33 THEN 'Calm'
                WHEN vi_score < 0.50 THEN 'Normal'
                WHEN vi_score < 0.67 THEN 'Trending'
                WHEN vi_score < 0.83 THEN 'Active'
                ELSE 'Extreme'
            END AS bucket,
            COUNT(*) AS trades,
            ROUND(COUNT(*) FILTER (WHERE is_win) * 100.0 / NULLIF(COUNT(*), 0), 1) AS wr_pct,
            ROUND(AVG(pnl)::numeric, 2) AS avg_pnl,
            ROUND(AVG(vi_score)::numeric, 3) AS avg_vi
        FROM trade_vi
        WHERE vi_score IS NOT NULL
        GROUP BY bucket
        ORDER BY AVG(vi_score)
    """)
    try:
        rows = db.execute(sql, params).mappings().all()
        return [
            VIBucket(
                bucket=r["bucket"],
                trades=int(r["trades"]),
                wr_pct=float(r["wr_pct"]) if r["wr_pct"] is not None else None,
                avg_pnl=float(r["avg_pnl"]) if r["avg_pnl"] is not None else None,
                avg_vi=float(r["avg_vi"]) if r["avg_vi"] is not None else None,
            )
            for r in rows
        ]
    except Exception as exc:
        logger.warning("Pair VI correlation query failed: %s", exc)
        return []


def _compute_vi_correlation_market(
    profile_id: int,
    cutoff: datetime | None,
    db: Session,
    params: dict,
    date_filter: str,
) -> list[VIBucket]:
    """Bucket closed trades by Market VI regime at entry time (market_vi_snapshots, 1h, ±3h).

    Uses the `regime` column (DEAD/CALM/NORMAL/TRENDING/ACTIVE/EXTREME) stored at snapshot time.
    """
    sql = text(f"""
        WITH trade_market_vi AS (
            SELECT
                t.id,
                t.realized_pnl > 0  AS is_win,
                t.realized_pnl      AS pnl,
                mvs.regime,
                mvs.vi_score
            FROM trades t
            CROSS JOIN LATERAL (
                SELECT mvs2.regime, mvs2.vi_score
                FROM market_vi_snapshots mvs2
                WHERE mvs2.timeframe = '1h'
                  AND mvs2.timestamp
                      BETWEEN (t.entry_date::timestamp - INTERVAL '3 hours')
                          AND (t.entry_date::timestamp + INTERVAL '3 hours')
                ORDER BY ABS(EXTRACT(EPOCH FROM (
                    mvs2.timestamp - t.entry_date::timestamp
                )))
                LIMIT 1
            ) mvs
            WHERE t.profile_id = :profile_id
              AND t.status = 'closed'
              AND t.realized_pnl IS NOT NULL
              {date_filter}
        )
        SELECT
            regime                                                          AS bucket,
            COUNT(*)                                                        AS trades,
            ROUND(COUNT(*) FILTER (WHERE is_win) * 100.0
                  / NULLIF(COUNT(*), 0), 1)                                AS wr_pct,
            ROUND(AVG(pnl)::numeric, 2)                                    AS avg_pnl,
            ROUND(AVG(vi_score)::numeric, 3)                               AS avg_vi
        FROM trade_market_vi
        GROUP BY regime
        ORDER BY AVG(vi_score)
    """)
    try:
        rows = db.execute(sql, params).mappings().all()
        return [
            VIBucket(
                bucket=r["bucket"].capitalize() if r["bucket"] else r["bucket"],
                trades=int(r["trades"]),
                wr_pct=float(r["wr_pct"]) if r["wr_pct"] is not None else None,
                avg_pnl=float(r["avg_pnl"]) if r["avg_pnl"] is not None else None,
                avg_vi=float(r["avg_vi"]) if r["avg_vi"] is not None else None,
            )
            for r in rows
        ]
    except Exception as exc:
        logger.warning("Market VI correlation query failed: %s", exc)
        return []


# ── Discipline blocks ─────────────────────────────────────────────────────────

_RISK_BUCKETS = (("≤5%", 5.0), ("5–15%", 15.0), ("15–30%", 30.0), (">30%", float("inf")))


def _compute_risk_profile(
    profile: Profile, trades: list[dict], capital_map: dict[int, float]
) -> RiskProfile:
    """Risk taken per trade as % of the account capital at entry, and how it paid off."""
    plan = float(profile.risk_percentage_default) if profile.risk_percentage_default else None
    points: list[RiskPoint] = []
    by_bucket: dict[str, list[tuple[float, float]]] = {label: [] for label, _ in _RISK_BUCKETS}
    for t in sorted(trades, key=lambda x: x["entry_date"] or datetime.min):
        capital = capital_map.get(t["id"])
        risk = float(t["risk_amount"]) if t.get("risk_amount") else 0.0
        if not capital or capital <= 0 or risk <= 0:
            continue
        pct = risk / capital * 100
        pnl = float(t["realized_pnl"])
        entry = t["entry_date"]
        points.append(RiskPoint(
            trade_id=t["id"],
            date=entry.strftime("%Y-%m-%d") if hasattr(entry, "strftime") else str(entry)[:10],
            pair=t["pair"],
            direction=str(t["direction"]).upper(),
            risk_pct=round(pct, 1),
            pnl=round(pnl, 2),
            r_multiple=round(pnl / risk, 2),
        ))
        for label, upper in _RISK_BUCKETS:
            if pct <= upper:
                by_bucket[label].append((pnl, pnl / risk))
                break
    buckets = []
    for label, _ in _RISK_BUCKETS:
        items = by_bucket[label]
        if not items:
            continue
        wins = sum(1 for pnl, _ in items if pnl > 0)
        buckets.append(RiskBucket(
            label=label,
            trades=len(items),
            wins=wins,
            wr_pct=round(wins / len(items) * 100, 1),
            total_pnl=round(sum(pnl for pnl, _ in items), 2),
            avg_r=round(sum(r for _, r in items) / len(items), 2),
        ))
    pcts = [p.risk_pct for p in points]
    return RiskProfile(
        plan_pct=plan,
        avg_pct=round(sum(pcts) / len(pcts), 1) if pcts else None,
        max_pct=max(pcts) if pcts else None,
        over_plan_count=sum(1 for p in pcts if plan is not None and p > plan),
        trades=len(pcts),
        buckets=buckets,
        points=points,
    )


def _compute_plan_adherence(trades: list[dict]) -> PlanAdherence:
    """Classify how each trade ended versus its SL/TP: TP hit, SL hit, or closed manually."""
    out = PlanAdherence(trades=len(trades))
    captures: list[float] = []
    manual_loss_r: list[float] = []
    for t in trades:
        try:
            entry = float(t["entry_price"])
            sl = float(t["initial_stop_loss"])
            exit_price = float(t["exit_avg"])
            risk = float(t["risk_amount"])
        except (TypeError, ValueError, KeyError):
            out.unknown += 1
            continue
        sl_dist = abs(entry - sl)
        if sl_dist == 0 or risk <= 0:
            out.unknown += 1
            continue
        sign = 1.0 if str(t["direction"]).lower() == "long" else -1.0
        favorable = (exit_price - entry) * sign
        tp = float(t["final_tp"]) if t.get("final_tp") else None
        tp_dist = abs(tp - entry) if tp else None
        actual_r = float(t["realized_pnl"]) / risk
        reached_tp = tp is not None and (
            exit_price >= tp * 0.995 if sign > 0 else exit_price <= tp * 1.005
        )
        if reached_tp:
            out.tp_exits += 1
        elif favorable <= -0.9 * sl_dist:
            out.sl_exits += 1
        elif actual_r > 0:
            out.manual_win_exits += 1
            if tp_dist:
                planned_r = tp_dist / sl_dist
                captures.append(min(actual_r / planned_r, 1.0))
                out.r_left_on_table += max(planned_r - actual_r, 0.0)
        else:
            out.manual_loss_exits += 1
            manual_loss_r.append(actual_r)
    out.r_left_on_table = round(out.r_left_on_table, 2)
    out.avg_capture_pct = round(sum(captures) / len(captures) * 100, 1) if captures else None
    out.avg_manual_loss_r = (
        round(sum(manual_loss_r) / len(manual_loss_r), 2) if manual_loss_r else None
    )
    return out


def _tilt_row(label: str, items: list[dict]) -> TiltRow:
    wins = sum(1 for t in items if float(t["realized_pnl"]) > 0)
    rs = _r_multiples(items)
    return TiltRow(
        label=label,
        trades=len(items),
        wins=wins,
        wr_pct=round(wins / len(items) * 100, 1) if items else None,
        total_pnl=round(sum(float(t["realized_pnl"]) for t in items), 2),
        avg_r=round(sum(rs) / len(rs), 2) if rs else None,
    )


def _compute_tilt(panel: list[dict], reality: list[dict]) -> TiltReport:
    """Behaviour after losses and by order of the day (UTC).

    The state before a trade is read from every non-break-even trade closed before its entry.
    """
    closed_seq = sorted(
        (t for t in reality if t.get("closed_at") and t.get("entry_date")),
        key=lambda t: t["closed_at"],
    )
    groups: dict[str, list[dict]] = {"0": [], "1": [], "2+": []}
    reentry: list[dict] = []
    for t in panel:
        entry = t.get("entry_date")
        if entry is None:
            continue
        prior = [p for p in closed_seq if p["closed_at"] <= entry]
        losses_in_row = 0
        for p in reversed(prior):
            if float(p["realized_pnl"]) < 0:
                losses_in_row += 1
            else:
                break
        groups["0" if losses_in_row == 0 else "1" if losses_in_row == 1 else "2+"].append(t)
        if prior and float(prior[-1]["realized_pnl"]) < 0:
            if (entry - prior[-1]["closed_at"]).total_seconds() <= 30 * 60:
                reentry.append(t)

    labels = {"0": "After a win / first trade", "1": "After 1 loss", "2+": "After 2+ losses in a row"}
    after_losses = [_tilt_row(labels[k], groups[k]) for k in ("0", "1", "2+") if groups[k]]

    per_day: dict[str, list[dict]] = {}
    for t in sorted((x for x in panel if x.get("entry_date")), key=lambda x: x["entry_date"]):
        per_day.setdefault(t["entry_date"].strftime("%Y-%m-%d"), []).append(t)
    daily: dict[str, list[dict]] = {"1st trade": [], "2nd trade": [], "3rd+ trade": []}
    for day_trades in per_day.values():
        for i, t in enumerate(day_trades):
            daily["1st trade" if i == 0 else "2nd trade" if i == 1 else "3rd+ trade"].append(t)
    by_daily_order = [_tilt_row(label, items) for label, items in daily.items() if items]

    return TiltReport(
        after_losses=after_losses,
        reentry_30m=_tilt_row("Re-entry ≤30 min after a loss", reentry) if reentry else None,
        by_daily_order=by_daily_order,
    )


# ── What-if replay ────────────────────────────────────────────────────────────

_MAX_LOSSES_PER_DAY = 2


def _daily_goal(db: Session, profile_id: int) -> tuple[float | None, int | None]:
    """Daily loss limit (% , negative) and max trades set in Goals — the single source of truth for those limits."""
    row = db.execute(
        text(
            "SELECT limit_pct, max_trades FROM profile_goals "
            "WHERE profile_id = :p AND period = 'daily' AND is_active "
            "ORDER BY (style_id IS NULL) DESC, id LIMIT 1"
        ),
        {"p": profile_id},
    ).first()
    if row is None:
        return None, None
    return (float(row[0]) if row[0] is not None else None, int(row[1]) if row[1] is not None else None)


def _replay(
    trades: list[dict],
    *,
    risk_cap: float | None = None,
    capital_map: dict[int, float] | None = None,
    skip_after_losses: int | None = None,
    max_per_day: int | None = None,
    daily_loss_limit_pct: float | None = None,
    skip_ids: set[int] | None = None,
) -> tuple[float, int]:
    """Replay the trades (oldest entry first) under a rule set. Returns (P&L after, trades affected).

    A trade is "affected" when it is skipped, or when its size is scaled down by the risk cap.
    Outcomes are assumed identical: a scaled trade keeps its R multiple.
    daily_loss_limit_pct (negative) stops the day once its P&L reaches that % of the capital at the day's first entry.
    """
    total = 0.0
    affected = 0
    per_day: dict[str, list[float]] = {}
    day_capital: dict[str, float] = {}
    for t in sorted((x for x in trades if x.get("entry_date")), key=lambda x: x["entry_date"]):
        pnl = float(t["realized_pnl"])
        if skip_ids and t["id"] in skip_ids:
            affected += 1
            continue
        key = t["entry_date"].strftime("%Y-%m-%d")
        day = per_day.setdefault(key, [])
        if capital_map and t["id"] in capital_map:
            day_capital.setdefault(key, capital_map[t["id"]])
        losses_today = sum(1 for p in day if p < 0)
        limit_hit = (
            daily_loss_limit_pct is not None
            and day_capital.get(key, 0) > 0
            and sum(day) <= day_capital[key] * daily_loss_limit_pct / 100
        )
        if (
            (skip_after_losses is not None and losses_today >= skip_after_losses)
            or (max_per_day is not None and len(day) >= max_per_day)
            or limit_hit
        ):
            affected += 1
            continue
        day.append(pnl)  # the original outcome drives the day's loss count
        if risk_cap is not None and capital_map is not None:
            capital = capital_map.get(t["id"])
            risk = float(t["risk_amount"]) if t.get("risk_amount") else 0.0
            if capital and capital > 0 and risk > 0:
                risk_pct = risk / capital * 100
                if risk_pct > risk_cap:
                    pnl *= risk_cap / risk_pct
                    affected += 1
        total += pnl
    return total, affected


def _compute_what_if(
    profile: Profile,
    trades: list[dict],
    capital_map: dict[int, float],
    untouched_pnl: float = 0.0,
    daily_goal: tuple[float | None, int | None] = (None, None),
) -> list[WhatIfScenario]:
    """Rules replayed on the history — turns advice into figures (same outcomes assumed).

    Daily loss limit and daily trade cap are NOT defined here: they come from the Goals settings
    (daily_goal), so the two features never carry separate versions of the same rule.
    untouched_pnl: P&L of trades outside the replayed population (e.g. break-even trades),
    added to before/after so the baseline matches the account's net result.
    """
    if len(trades) < 5:
        return []
    before = sum(float(t["realized_pnl"]) for t in trades) + untouched_pnl
    scenarios: list[WhatIfScenario] = []

    def add(sid: str, rule: str, after: float, affected: int) -> None:
        if affected > 0:
            after += untouched_pnl
            scenarios.append(WhatIfScenario(
                id=sid, rule=rule, trades_affected=affected,
                pnl_before=round(before, 2), pnl_after=round(after, 2), impact=round(after - before, 2),
            ))

    cap = float(profile.risk_percentage_default) if profile.risk_percentage_default else None
    if cap:
        after, n = _replay(trades, risk_cap=cap, capital_map=capital_map)
        add("risk_cap", f"Never risk more than {cap:g}% of the account on one trade (size scaled down)", after, n)

    after, n = _replay(trades, skip_after_losses=_MAX_LOSSES_PER_DAY)
    add("daily_loss_stop", f"Stop trading for the day after {_MAX_LOSSES_PER_DAY} losses", after, n)

    goal_limit, goal_max_trades = daily_goal
    if goal_limit is not None:
        after, n = _replay(trades, capital_map=capital_map, daily_loss_limit_pct=goal_limit)
        add(
            "goal_daily_loss",
            f"Daily loss limit from your Goals: stop the day at {goal_limit:g}% of the account",
            after,
            n,
        )
    if goal_max_trades is not None:
        after, n = _replay(trades, max_per_day=goal_max_trades)
        add(
            "goal_max_trades",
            f"Daily trade cap from your Goals: at most {goal_max_trades} trades per day",
            after,
            n,
        )

    by_pair: dict[str, list[dict]] = {}
    by_session: dict[str, list[dict]] = {}
    for t in trades:
        by_pair.setdefault(t["pair"], []).append(t)
        by_session.setdefault(t["session_tag"] or "Unknown", []).append(t)

    def worst(groups: dict[str, list[dict]]) -> tuple[str, list[dict]] | None:
        eligible = [(k, v) for k, v in groups.items() if len(v) >= 5 and k != "Unknown"]
        if not eligible:
            return None
        key, items = min(eligible, key=lambda kv: sum(float(t["realized_pnl"]) for t in kv[1]))
        return (key, items) if sum(float(t["realized_pnl"]) for t in items) < 0 else None

    if (w := worst(by_pair)) is not None:
        after, n = _replay(trades, skip_ids={t["id"] for t in w[1]})
        add("pause_pair", f"Stop trading {w[0]} (your weakest pair, {len(w[1])} trades)", after, n)
    if (w := worst(by_session)) is not None:
        after, n = _replay(trades, skip_ids={t["id"] for t in w[1]})
        add("pause_session", f"Skip the {w[0]} session (your weakest, {len(w[1])} trades)", after, n)

    if cap:
        after, n = _replay(
            trades, risk_cap=cap, capital_map=capital_map, skip_after_losses=_MAX_LOSSES_PER_DAY
        )
        add(
            "combined",
            f"Risk cap {cap:g}% + stop after {_MAX_LOSSES_PER_DAY} losses a day, together",
            after,
            n,
        )
    return scenarios


# ── Empty report ──────────────────────────────────────────────────────────────

def _empty_report(profile_id: int, period: str) -> PerformanceReport:
    return PerformanceReport(
        profile_id=profile_id,
        period=period,
        generated_at=datetime.now(UTC).replace(tzinfo=None).isoformat(),
        kpi=KPISummary(),
        equity_curve=[],
        wr_by_strategy=[],
        wr_by_session=[],
        wr_by_hour=[WRByHour(hour=h, trades=0, wins=0) for h in range(24)],
        pair_leaderboard=[],
        tp_hit_rates=[],
        drawdown=[],
        trade_type_dist=[
            TradeTypeRow(trade_type=t, count=0, wins=0) for t in ["scalp", "intraday", "swing"]
        ],
        rr_scatter=[],
        direction_bias=[
            DirectionRow(direction=d, trades=0, wins=0) for d in ["long", "short"]
        ],
        top_tags_winners=[],
        top_tags_losers=[],
        repeat_errors=[],
        review_rate=ReviewRateOut(total_closed=0, reviewed_count=0, review_rate_pct=0.0),
        vi_correlation=[],
        vi_correlation_market=[],
        wr_by_day_hour=[],
    )