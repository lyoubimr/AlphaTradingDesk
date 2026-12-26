"""
Trader strengths — which sessions, entry order, confidence levels and strategies work best.

Computed across ALL the user's profiles of the same market type (e.g. every CFD profile) so a
brand-new profile benefits from the history of the previous ones. Results are expressed in R
(realized pnl / risk), never in money, because profiles may use different currencies.
Break-even trades are excluded, using each profile's own threshold.
"""

from __future__ import annotations

from collections import defaultdict

from fastapi import HTTPException
from sqlalchemy import text
from sqlalchemy.orm import Session

from src.analytics.schemas import ConfidenceEdge, StrengthBucket, StrengthsReport
from src.core.models.broker import Profile

MIN_TRADES = 5
SESSION_ORDER = ["Asian", "London", "Overlap", "New York", "Weekend"]
TOP_STRATEGIES = 3

_TRADES_SQL = text("""
    SELECT
        t.profile_id,
        t.entry_date,
        t.session_tag,
        t.confidence_score,
        t.strategy_id,
        s.name AS strategy_name,
        t.realized_pnl / t.risk_amount AS r
    FROM trades t
    JOIN profiles p ON p.id = t.profile_id
    LEFT JOIN strategies s ON s.id = t.strategy_id
    WHERE t.status = 'closed'
      AND t.realized_pnl IS NOT NULL
      AND t.risk_amount > 0
      AND p.market_type = :market_type
      AND p.account_type = :account_type
      AND ABS(t.realized_pnl / t.risk_amount) >= p.min_pnl_pct_for_stats
    ORDER BY t.entry_date, t.id
""")


def _bucket(label: str, rs: list[float]) -> StrengthBucket:
    n = len(rs)
    return StrengthBucket(
        label=label,
        trades=n,
        win_rate=round(sum(1 for r in rs if r > 0) / n * 100, 1) if n else 0.0,
        avg_r=round(sum(rs) / n, 2) if n else 0.0,
        reliable=n >= MIN_TRADES,
    )


def _confidence_edge(scored: list[tuple[int, float]]) -> ConfidenceEdge | None:
    """Threshold with the biggest avg-R gap, as long as both sides have enough trades."""
    best: tuple[float, int] | None = None
    for threshold in sorted({score for score, _ in scored}):
        high = [r for score, r in scored if score >= threshold]
        low = [r for score, r in scored if score < threshold]
        if len(high) < MIN_TRADES or len(low) < MIN_TRADES:
            continue
        gap = sum(high) / len(high) - sum(low) / len(low)
        if best is None or gap > best[0]:
            best = (gap, threshold)
    if best is None or best[0] <= 0:
        return None
    threshold = best[1]
    return ConfidenceEdge(
        threshold=threshold,
        high=_bucket(f"Score ≥ {threshold}", [r for s, r in scored if s >= threshold]),
        low=_bucket(f"Score < {threshold}", [r for s, r in scored if s < threshold]),
    )


def compute_strengths(profile_id: int, db: Session) -> StrengthsReport:
    profile = db.query(Profile).filter(Profile.id == profile_id).first()
    if profile is None:
        raise HTTPException(status_code=404, detail=f"Profile {profile_id} not found.")

    rows = db.execute(
        _TRADES_SQL,
        {"market_type": profile.market_type, "account_type": profile.account_type},
    ).mappings().all()

    by_session: dict[str, list[float]] = defaultdict(list)
    by_strategy: dict[str, list[float]] = defaultdict(list)
    first_rs: list[float] = []
    later_rs: list[float] = []
    scored: list[tuple[int, float]] = []
    seen_days: set[tuple[int, object]] = set()

    for row in rows:
        r = float(row["r"])
        if row["session_tag"]:
            by_session[row["session_tag"]].append(r)
        if row["strategy_name"]:
            by_strategy[row["strategy_name"]].append(r)
        if row["confidence_score"] is not None:
            scored.append((int(row["confidence_score"]), r))
        # rows are ordered by entry date, so the first one seen per profile and UTC day is the 1st trade
        day = (row["profile_id"], row["entry_date"].date())
        (later_rs if day in seen_days else first_rs).append(r)
        seen_days.add(day)

    sessions = [_bucket(name, by_session[name]) for name in SESSION_ORDER if name in by_session]
    reliable_sessions = [s for s in sessions if s.reliable]
    best_session = max(reliable_sessions, key=lambda s: s.avg_r).label if reliable_sessions else None

    strategies = [_bucket(name, rs) for name, rs in by_strategy.items()]
    best_strategies = sorted(
        (s for s in strategies if s.reliable and s.avg_r > 0),
        key=lambda s: s.avg_r,
        reverse=True,
    )[:TOP_STRATEGIES]

    profiles_count = db.execute(
        text("SELECT COUNT(*) FROM profiles WHERE market_type = :m AND account_type = :a"),
        {"m": profile.market_type, "a": profile.account_type},
    ).scalar_one()

    return StrengthsReport(
        market_type=profile.market_type,
        profiles_count=int(profiles_count),
        trades_count=len(rows),
        min_trades=MIN_TRADES,
        sessions=sessions,
        best_session=best_session,
        first_trade=_bucket("1st trade of the day", first_rs),
        later_trades=_bucket("Following trades", later_rs),
        confidence=_confidence_edge(scored),
        best_strategies=best_strategies,
    )
