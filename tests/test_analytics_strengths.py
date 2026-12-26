"""
Trader strengths — computed in R across every profile of the same market type.
"""

from __future__ import annotations

from datetime import datetime, timedelta
from decimal import Decimal

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from src.core.models.broker import Profile
from tests.test_trades import _make_broker, _make_instrument, _make_profile, _open_payload

WIN, LOSS, BREAK_EVEN = "51000", "49000", "50010"


def _profile(db: Session, name: str, market_type: str = "Crypto") -> tuple[Profile, dict]:
    broker = _make_broker(db, name=f"{name}Broker", market_type=market_type)
    inst = _make_instrument(db, broker, symbol=f"{name}_SYM")
    profile = _make_profile(db, broker, name=name, market_type=market_type)
    profile.min_pnl_pct_for_stats = Decimal("0.1")
    db.flush()
    return profile, _open_payload(profile, inst)


def _close(
    client: TestClient,
    payload: dict,
    exit_price: str,
    *,
    session: str | None = None,
    confidence: int | None = None,
    entered_at: datetime | None = None,
) -> None:
    body = {
        **payload,
        "entry_date": (entered_at or datetime.utcnow()).isoformat(),
        "session_tag": session,
        "confidence_score": confidence,
    }
    trade_id = client.post("/api/trades", json=body).json()["id"]
    client.post(f"/api/trades/{trade_id}/close", json={"exit_price": exit_price})


def _strengths(client: TestClient, profile: Profile) -> dict:
    resp = client.get(f"/api/analytics/strengths/{profile.id}")
    assert resp.status_code == 200, resp.text
    return resp.json()


class TestStrengths:
    def test_session_stats_come_from_every_profile_of_the_same_market_type(
        self, client: TestClient, db_session: Session
    ):
        old, old_payload = _profile(db_session, "OldProfile")
        new, _ = _profile(db_session, "NewProfile")
        other_market, other_payload = _profile(db_session, "ForexProfile", market_type="CFD")
        for _ in range(5):
            _close(client, old_payload, WIN, session="London")
            _close(client, old_payload, LOSS, session="Overlap")
            _close(client, other_payload, LOSS, session="London")

        report = _strengths(client, new)
        by_label = {s["label"]: s for s in report["sessions"]}
        assert report["profiles_count"] == 2
        assert report["trades_count"] == 10  # the other market type is not mixed in
        assert report["best_session"] == "London"
        assert by_label["London"]["win_rate"] == 100.0 and by_label["London"]["avg_r"] > 0
        assert by_label["Overlap"]["avg_r"] < 0
        assert other_market.id != new.id

    def test_break_even_trades_are_ignored_and_small_samples_are_flagged(
        self, client: TestClient, db_session: Session
    ):
        profile, payload = _profile(db_session, "SmallSample")
        _close(client, payload, WIN, session="London")
        _close(client, payload, BREAK_EVEN, session="London")

        report = _strengths(client, profile)
        assert report["trades_count"] == 1
        assert report["sessions"][0]["reliable"] is False
        assert report["best_session"] is None

    def test_first_trade_of_the_day_is_split_from_the_following_ones(
        self, client: TestClient, db_session: Session
    ):
        profile, payload = _profile(db_session, "DayOrder")
        day = datetime(2026, 12, 14, 9, 0)
        for offset in range(3):
            start = day + timedelta(days=offset)
            _close(client, payload, WIN, entered_at=start)
            _close(client, payload, LOSS, entered_at=start + timedelta(hours=2))
            _close(client, payload, LOSS, entered_at=start + timedelta(hours=4))

        report = _strengths(client, profile)
        assert (report["first_trade"]["trades"], report["first_trade"]["win_rate"]) == (3, 100.0)
        assert (report["later_trades"]["trades"], report["later_trades"]["win_rate"]) == (6, 0.0)

    def test_confidence_edge_needs_enough_trades_on_both_sides(
        self, client: TestClient, db_session: Session
    ):
        profile, payload = _profile(db_session, "Confidence")
        for _ in range(5):
            _close(client, payload, WIN, confidence=6)
            _close(client, payload, LOSS, confidence=4)

        edge = _strengths(client, profile)["confidence"]
        assert edge["threshold"] == 6
        assert edge["high"]["win_rate"] == 100.0 and edge["low"]["win_rate"] == 0.0

        sparse, sparse_payload = _profile(db_session, "SparseConfidence", market_type="CFD")
        _close(client, sparse_payload, WIN, confidence=7)
        assert _strengths(client, sparse)["confidence"] is None

    def test_unknown_profile_returns_404(self, client: TestClient):
        assert client.get("/api/analytics/strengths/999999").status_code == 404
