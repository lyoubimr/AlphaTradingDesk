"""
Analytics performance report — population rules, discipline blocks, drawdown with deposits,
and the TP-hit flag set by 'close all'.
"""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from src.core.models.broker import Profile
from src.core.models.trade import Trade
from tests.test_trades import _make_broker, _make_instrument, _make_profile, _open_payload


def _setup(db: Session, name: str) -> tuple[Profile, dict]:
    broker = _make_broker(db, name=name)
    inst = _make_instrument(db, broker)
    profile = _make_profile(db, broker)
    profile.min_pnl_pct_for_stats = Decimal("0.1")
    db.flush()
    return profile, _open_payload(profile, inst)


def _trade(client: TestClient, payload: dict, exit_price: str) -> dict:
    fresh = {**payload, "entry_date": datetime.utcnow().isoformat()}
    trade_id = client.post("/api/trades", json=fresh).json()["id"]
    return client.post(f"/api/trades/{trade_id}/close", json={"exit_price": exit_price}).json()


def _report(client: TestClient, profile: Profile, scope: str = "all") -> dict:
    resp = client.get(f"/api/analytics/performance/{profile.id}?period=all&scope={scope}")
    assert resp.status_code == 200, resp.text
    return resp.json()


class TestTpHitOnCloseAll:
    def test_close_all_on_tp_counts_as_hit_and_early_exit_does_not(
        self, client: TestClient, db_session: Session
    ):
        profile, payload = _setup(db_session, "TpHitBroker")
        at_tp = _trade(client, payload, "52000")
        early = _trade(client, payload, "50500")
        assert at_tp["positions"][0]["tp_hit"] is True
        assert early["positions"][0]["tp_hit"] is False


class TestRealityVsDisciplined:
    def test_reality_kpi_excludes_break_even_but_keeps_its_pnl(
        self, client: TestClient, db_session: Session
    ):
        profile, payload = _setup(db_session, "RealityBroker")
        _trade(client, payload, "51000")   # +1R win
        _trade(client, payload, "49000")   # -1R loss
        _trade(client, payload, "50010")   # ~0R -> break-even

        kpi = _report(client, profile)["kpi_all"]
        assert (kpi["trades"], kpi["wins"], kpi["losses"], kpi["be_excluded"]) == (2, 1, 1, 1)
        assert kpi["wr_pct"] == 50.0
        assert kpi["avg_win_r"] > 0 > kpi["avg_loss_r"]
        # total P&L still includes the break-even trade
        curve = _report(client, profile)["equity_curve"]
        assert kpi["total_pnl"] == curve[-1]["cumulative_pnl"]

    def test_disciplined_scope_drops_strategy_broken_trades_from_panels(
        self, client: TestClient, db_session: Session
    ):
        profile, payload = _setup(db_session, "ScopeBroker")
        _trade(client, payload, "51000")
        broken = _trade(client, payload, "49000")
        db_session.query(Trade).filter(Trade.id == broken["id"]).update(
            {"post_trade_review": {"tags": ["strategy_broken_1"]}}
        )
        db_session.flush()

        everything = _report(client, profile, "all")
        disciplined = _report(client, profile, "disciplined")
        assert everything["pair_leaderboard"][0]["trades"] == 2
        assert disciplined["pair_leaderboard"][0]["trades"] == 1
        # the account curve and the reality KPI never change with the scope
        assert everything["kpi_all"] == disciplined["kpi_all"]
        assert len(disciplined["equity_curve"]) == 2

    def test_invalid_scope_is_rejected(self, client: TestClient, db_session: Session):
        profile, _ = _setup(db_session, "BadScopeBroker")
        resp = client.get(f"/api/analytics/performance/{profile.id}?period=all&scope=nope")
        assert resp.status_code == 400


class TestDrawdownWithDeposits:
    def test_deposit_enlarges_the_drawdown_base(self, client: TestClient, db_session: Session):
        profile, payload = _setup(db_session, "DdDepositBroker")
        _trade(client, payload, "51000")
        client.post(
            f"/api/investment/deposits/{profile.id}",
            json={"amount": "1000.00", "deposit_date": datetime.utcnow().date().isoformat()},
        )
        _trade(client, payload, "49000")

        report = _report(client, profile)
        curve, dd = report["equity_curve"], report["drawdown"][-1]
        peak = max(p["cumulative_pnl"] for p in curve)
        base = 10_000 + 1_000 + peak
        expected = round((curve[-1]["cumulative_pnl"] - peak) / base * 100, 2)
        assert dd["drawdown_pct"] == expected


class TestWhatIfReplay:
    def test_rules_are_replayed_on_the_history(self, client: TestClient, db_session: Session):
        profile, payload = _setup(db_session, "WhatIfBroker")
        oversized = {**payload, "risk_pct_override": "4"}   # twice the 2% plan
        # one day: loss, loss, then a win that the "stop after 2 losses" rule would have skipped
        _trade(client, oversized, "49000")
        _trade(client, payload, "49000")
        win = _trade(client, payload, "51000")
        for _ in range(2):
            _trade(client, payload, "51000")

        report = _report(client, profile)
        scenarios = {s["id"]: s for s in report["what_if"]}

        cap = scenarios["risk_cap"]
        assert cap["trades_affected"] >= 1 and cap["impact"] > 0   # shrinking a loser helps

        stop = scenarios["daily_loss_stop"]
        assert stop["trades_affected"] == 3
        # skipped = every trade after the 2nd loss: the 3 wins
        assert stop["impact"] < 0 and win["realized_pnl"] is not None

        for s in scenarios.values():
            assert s["impact"] == round(s["pnl_after"] - s["pnl_before"], 2)
        assert "combined" in scenarios

    def test_daily_limits_come_from_goals_not_from_analytics(
        self, client: TestClient, db_session: Session
    ):
        from src.core.models.goals import ProfileGoal

        profile, payload = _setup(db_session, "WhatIfGoalsBroker")
        for exit_price in ("49000", "51000", "51000", "51000", "51000"):
            _trade(client, payload, exit_price)

        scenarios = {s["id"] for s in _report(client, profile)["what_if"]}
        assert "goal_max_trades" not in scenarios and "goal_daily_loss" not in scenarios
        assert "max_trades_day" not in scenarios      # no hard-coded duplicate of the Goals cap

        db_session.add(ProfileGoal(
            profile_id=profile.id, period="daily", goal_pct=Decimal("5"),
            limit_pct=Decimal("-1"), max_trades=2, is_active=True,
        ))
        db_session.flush()
        report = _report(client, profile)
        by_id = {s["id"]: s for s in report["what_if"]}
        assert by_id["goal_max_trades"]["trades_affected"] == 3      # 5 trades in a day, cap 2
        assert "Goals" in by_id["goal_max_trades"]["rule"]
        # 1st trade loses ~2% of the account, beyond the -1% daily limit: the rest of the day is skipped
        assert by_id["goal_daily_loss"]["trades_affected"] == 4
        assert by_id["goal_daily_loss"]["impact"] < 0               # it skipped four winners

    def test_not_enough_trades_gives_no_scenarios(self, client: TestClient, db_session: Session):
        profile, payload = _setup(db_session, "WhatIfFewBroker")
        _trade(client, payload, "51000")
        assert _report(client, profile)["what_if"] == []

    def test_report_carries_the_profile_currency(self, client: TestClient, db_session: Session):
        profile, payload = _setup(db_session, "CurrencyBroker")
        _trade(client, payload, "51000")
        assert _report(client, profile)["currency"] == profile.currency


class TestDisciplineBlocks:
    def test_risk_profile_plan_adherence_and_tilt(self, client: TestClient, db_session: Session):
        profile, payload = _setup(db_session, "DisciplineBroker")
        _trade(client, payload, "49000")   # loss at SL
        _trade(client, payload, "49000")   # re-entered right after a loss, SL again
        _trade(client, payload, "52000")   # TP

        report = _report(client, profile)
        risk = report["risk_profile"]
        assert risk["trades"] == 3
        assert 1.5 < risk["avg_pct"] < 2.5          # 2% of capital per trade
        assert sum(b["trades"] for b in risk["buckets"]) == 3
        first = risk["points"][0]
        assert (first["pair"], first["direction"]) == ("BTC/USD", "LONG")
        assert first["r_multiple"] == -1.0

        plan = report["plan_adherence"]
        assert (plan["tp_exits"], plan["sl_exits"]) == (1, 2)

        tilt = report["tilt"]
        after = {row["label"]: row["trades"] for row in tilt["after_losses"]}
        assert after["After 1 loss"] == 1 and after["After 2+ losses in a row"] == 1
        assert tilt["reentry_30m"]["trades"] == 2
