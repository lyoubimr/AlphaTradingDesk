"""The AI prompt flags small samples and enforces the structured output format."""

from __future__ import annotations

from src.analytics.ai_service import MIN_SAMPLE, _build_prompt
from src.analytics.schemas import (
    DirectionRow,
    KPISummary,
    PerformanceReport,
    ReviewRateOut,
    StrategySessionCell,
    StrategySessionRow,
    TradeTypeRow,
    WRByStat,
)


def _report() -> PerformanceReport:
    return PerformanceReport(
        profile_id=1,
        period="30d",
        generated_at="2026-11-04T00:00:00",
        kpi=KPISummary(total_trades=13, disciplined_trades=9, disciplined_wr=66.7, raw_wr=46.2),
        equity_curve=[],
        wr_by_strategy=[
            WRByStat(label="Fib 0.618 retest", trades=6, wins=4, losses=2, wr_pct=66.7, avg_pnl=5.0, total_pnl=30.0),
            WRByStat(label="Wolf trendline", trades=2, wins=0, losses=2, wr_pct=0.0, avg_pnl=-6.0, total_pnl=-12.0),
        ],
        wr_by_session=[WRByStat(label="Weekend", trades=2, wins=0, losses=2, wr_pct=0.0, avg_pnl=-9.4, total_pnl=-18.8)],
        wr_by_hour=[],
        pair_leaderboard=[],
        tp_hit_rates=[],
        drawdown=[],
        trade_type_dist=[TradeTypeRow(trade_type="swing", count=4, wins=4, wr_pct=100.0, avg_pnl=12.8)],
        rr_scatter=[],
        direction_bias=[DirectionRow(direction="long", trades=9, wins=5, wr_pct=55.6, total_pnl=40.0)],
        top_tags_winners=[],
        top_tags_losers=[],
        repeat_errors=[],
        review_rate=ReviewRateOut(total_closed=13, reviewed_count=10, review_rate_pct=76.9),
        wr_by_strategy_session=[
            StrategySessionRow(strategy="Fib 0.618 retest", cells=[StrategySessionCell(session="London", trades=3, wins=3, wr_pct=100.0)]),
        ],
    )


def test_small_samples_are_flagged_and_large_ones_are_not():
    prompt = _build_prompt(_report())
    flag = f"[n<{MIN_SAMPLE}]"

    assert any(flag in ln for ln in prompt.splitlines() if ln.strip().startswith("Wolf trendline:"))
    assert any(flag in ln for ln in prompt.splitlines() if ln.strip().startswith("Weekend:"))
    assert any(flag in ln for ln in prompt.splitlines() if ln.strip().startswith("swing:"))
    assert any("London: 3t 100.0%" in ln and flag in ln for ln in prompt.splitlines())
    big = next(ln for ln in prompt.splitlines() if ln.strip().startswith("Fib 0.618 retest: 6 trades"))
    assert flag not in big
    long_row = next(ln for ln in prompt.splitlines() if ln.strip().startswith("long:"))
    assert flag not in long_row


def test_prompt_defines_the_output_format_and_ends_with_the_reminder():
    prompt = _build_prompt(_report())

    for heading in ("## ✅ What's working", "## ⚠️ What needs fixing", "## 🎯 Actions", "## 🔎 Too early to tell"):
        assert heading in prompt
    assert prompt.index("OUTPUT FORMAT") < prompt.index("=== DATA ===")
    assert prompt.rstrip().endswith("strictly in the OUTPUT FORMAT.")
    assert "Disciplined WR: 66.7%" in prompt
    assert "## 🧭 Verdict" in prompt


def test_prompt_carries_reality_behaviour_and_weekly_blocks_with_sample_flags():
    from src.analytics.schemas import (
        EquityPoint,
        KPIReality,
        PlanAdherence,
        RiskBucket,
        RiskProfile,
        TiltReport,
        TiltRow,
        WhatIfScenario,
    )

    report = _report().model_copy(update={
        "kpi_all": KPIReality(trades=33, wins=14, losses=19, be_excluded=3, wr_pct=42.4,
                              profit_factor=0.894, expectancy_r=0.07, total_pnl=-49.51),
        "risk_profile": RiskProfile(
            plan_pct=12.0, avg_pct=19.3, max_pct=48.2, over_plan_count=20, trades=33,
            buckets=[RiskBucket(label=">30%", trades=3, wins=1, wr_pct=33.3, total_pnl=-118.2, avg_r=-0.01)],
        ),
        "plan_adherence": PlanAdherence(trades=33, tp_exits=11, sl_exits=7, manual_win_exits=7,
                                        manual_loss_exits=8, avg_capture_pct=24.9, r_left_on_table=16.59),
        "tilt": TiltReport(after_losses=[TiltRow(label="After 2+ losses in a row", trades=9, wins=3,
                                                 wr_pct=33.3, total_pnl=-130.2, avg_r=-0.01)]),
        "equity_curve": [
            EquityPoint(date="2026-12-01", trade_id=1, pnl=10.0, cumulative_pnl=10.0),
            EquityPoint(date="2026-12-08", trade_id=2, pnl=-30.0, cumulative_pnl=-20.0),
        ],
    })
    prompt = _build_prompt(report.model_copy(update={
        "currency": "EUR",
        "what_if": [WhatIfScenario(id="daily_loss_stop", rule="Stop trading for the day after 2 losses",
                                   trades_affected=8, pnl_before=-49.51, pnl_after=13.49, impact=63.0)],
    }))

    assert "Account currency (all money figures below): EUR" in prompt
    assert "WHAT-IF REPLAY" in prompt
    assert "Stop trading for the day after 2 losses: 8 trades affected | P&L -49.51 EUR → 13.49 EUR (+63.00 EUR)" in prompt
    assert "ACCOUNT REALITY" in prompt and "Win rate: 42.4%" in prompt and "3 break-even excluded" in prompt
    assert "Plan 12.0% | average 19.3% | max 48.2% | over plan: 20/33" in prompt
    assert "Manual winners captured 24.9% of planned R" in prompt
    assert "2026-W49: 1 trades | P&L +10.00 EUR [n<5]" in prompt
    risk_row = next(ln for ln in prompt.splitlines() if ln.strip().startswith("Risk >30%"))
    assert f"[n<{MIN_SAMPLE}]" in risk_row
