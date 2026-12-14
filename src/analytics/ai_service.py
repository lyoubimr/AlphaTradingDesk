"""
Phase 6A — AI service for analytics narrative generation.

Supports three providers via direct HTTP (httpx — already installed):
  - OpenAI       POST https://api.openai.com/v1/chat/completions
  - Anthropic    POST https://api.anthropic.com/v1/messages
  - Perplexity   POST https://api.perplexity.ai/chat/completions  (OpenAI-compatible)

API keys are stored Fernet-encrypted in analytics_ai_keys.{provider}_key_enc.
Encryption key: settings.encryption_key (must be a valid Fernet key — base64url 32 bytes).

Usage:
  summary = await generate_ai_summary(profile_id, period, report, db)
"""

from __future__ import annotations

import json
import logging
import re
from datetime import UTC, datetime

import httpx
from cryptography.fernet import Fernet, InvalidToken
from fastapi import HTTPException
from sqlalchemy.orm import Session

from src.analytics.models import AnalyticsAICache, AnalyticsAIKeys
from src.analytics.schemas import AIGenerateOut, PerformanceReport
from src.analytics.service import (
    AI_KEY_COLUMNS,
    get_ai_keys_row,
    get_effective_analytics_config,
    resolve_ai_key_enc,
)
from src.core.config import settings

logger = logging.getLogger(__name__)

# ── Encryption helpers ────────────────────────────────────────────────────────

def _get_fernet() -> Fernet:
    """Return a Fernet instance using the app's ENCRYPTION_KEY."""
    try:
        return Fernet(settings.encryption_key.encode())
    except Exception as exc:
        raise RuntimeError("Invalid ENCRYPTION_KEY — must be a valid Fernet key.") from exc


def encrypt_key(plain: str) -> bytes:
    """Encrypt a plain-text API key to Fernet token bytes."""
    return _get_fernet().encrypt(plain.encode())


def decrypt_key(token: bytes) -> str:
    """Decrypt a Fernet token to plain text. Raises HTTPException on failure."""
    try:
        return _get_fernet().decrypt(token).decode()
    except InvalidToken as exc:
        raise HTTPException(status_code=500, detail="Failed to decrypt API key.") from exc


# ── AI keys CRUD ──────────────────────────────────────────────────────────────

def save_ai_keys(
    profile_id: int,
    openai_key: str | None,
    anthropic_key: str | None,
    perplexity_key: str | None,
    db: Session,
    groq_key: str | None = None,
    gemini_key: str | None = None,
) -> None:
    """Encrypt and persist AI API keys for all profiles (shared). None = keep existing, '' = clear."""
    get_ai_keys_row(profile_id, db)  # ensure the caller's row exists
    submitted = {
        "openai": openai_key,
        "anthropic": anthropic_key,
        "perplexity": perplexity_key,
        "groq": groq_key,
        "gemini": gemini_key,
    }
    now = datetime.now(UTC).replace(tzinfo=None)
    rows = db.query(AnalyticsAIKeys).all()
    for provider, plain in submitted.items():
        if plain is None:
            continue
        enc = encrypt_key(plain) if plain else None
        for row in rows:
            setattr(row, AI_KEY_COLUMNS[provider], enc)
            row.updated_at = now
    db.commit()


def _get_decrypted_key(profile_id: int, provider: str, db: Session) -> str:
    """Return the decrypted API key for a provider, or raise 400 if not set."""
    enc = resolve_ai_key_enc(profile_id, provider, db) if provider in AI_KEY_COLUMNS else None
    if not enc:
        raise HTTPException(
            status_code=400,
            detail=f"No API key configured for provider '{provider}'. Please add it in Analytics settings.",
        )
    return decrypt_key(enc)


# ── Prompt builder ────────────────────────────────────────────────────────────

MIN_SAMPLE = 5

_PROMPT_INSTRUCTIONS = """You are a trading performance coach reviewing one trader's closed trades. Be direct, specific and useful: the trader wants to know what really happened, what costs money, and what to change next week.

RULES
1. English only. Use ONLY figures from the DATA block, copied exactly. Never invent, re-round or extrapolate. Attach the account currency to every money amount (e.g. -118.21 EUR or -€118.21); R multiples and percentages carry no currency.
2. TWO VIEWS. "ACCOUNT REALITY" is what really happened (every closed trade except break-even). "DISCIPLINED VIEW" is how the system performs when its rules are followed. Never present disciplined figures as the account result; when they differ strongly, say so and explain the gap with the data.
3. SAMPLE SIZE: rows tagged [n<5] have too few trades to conclude anything. Never use them in "What's working", "What needs fixing" or "Actions". They may only appear under "Too early to tell".
4. Call a segment an edge or a weakness only if it has at least 5 trades and clearly differs from the account average.
5. Rank by money impact: lead with the finding that moves total P&L the most. Prefer R multiples to judge quality and dollars to judge impact.
6. Look for trends: if the weekly P&L, risk or pair mix changed between weeks, say what changed and by how much.
7. Behaviour findings (risk above plan, trading after losses, order of the day, manual exits) are as important as setup findings. State them only when the DATA block shows them. Never state psychological causes that the data does not show.
8. DATA GAPS are not behaviour: trades listed as "Unassigned" simply have no strategy recorded yet, and plan-adherence figures depend on the SL/TP recorded in the journal. Mention such a gap at most once, under "Too early to tell".
9. Never repeat the same finding in two sections. Quote strategy, session and volatility-bucket names exactly as given; do not interpret them.
10. Every action must be a concrete rule the trader can apply and check (a number plus a condition, e.g. a risk cap, a stop rule after consecutive losses, a pair to pause), tied to a figure from the DATA block.
11. WHAT-IF REPLAY gives the measured effect of candidate rules on this very history. Prefer actions backed by it, quote their P&L impact exactly, and never invent an impact that is not listed. A risk cap shrinks position sizes, it does not remove trades: describe it as such. Rules marked "from your Goals" are limits the trader has already configured: report what they would have saved, never propose them as new rules.
12. Keep every figure attached to its own label. Money amounts carry the currency; "R" is a multiple of the risk taken and "%" a rate. Never present a money amount as an R multiple, and never combine figures from different blocks into a new one.

OUTPUT FORMAT (Markdown only; start directly with the first heading; no intro, no outro):
## 🧭 Verdict
One or two sentences: the state of the account with its key figures and the main trend.
## ✅ What's working
- 🔹 **Short label** — one sentence with the key figures (n trades).
(2 to 4 bullets)
## ⚠️ What needs fixing
- 🔹 **Short label** — one sentence with the key figures (n trades), ordered by money impact.
(2 to 4 bullets)
## 🎯 Actions
1. 🔹 **Imperative rule** — why, with the figure or what-if impact that supports it.
(exactly 3 numbered actions written as "1. 🔹 **Rule** — reason": a digit, a dot, a space, then the emoji; never glue the digit to the emoji; each based on a finding with at least 5 trades)
## 🔎 Too early to tell
- 🔹 **Label** — n trades, what to keep tracking.
(0 to 3 bullets; omit this whole section if there is nothing)

STYLE: the verdict at most 45 words; each bullet at most 30 words; replace 🔹 with one emoji that fits the bullet; no tables, no nested lists, no horizontal rules, no HTML, no extra headings."""


def _n(trades: int) -> str:
    """Flag segments below the minimum sample so the model cannot over-read them."""
    return f" [n<{MIN_SAMPLE}]" if trades < MIN_SAMPLE else ""


def _fmt_r(value: float | None) -> str:
    return "N/A" if value is None else f"{value:+.2f}R"


def _with_currency(lines: list[str], currency: str | None) -> list[str]:
    """Append the account currency to every 'PnL <number>' / 'P&L <number>' so money is never read as R."""
    if not currency:
        return lines
    pattern = re.compile(
        rf"((?:PnL|P&L)(?:/trade)?:? )([+-]?\d+(?:\.\d+)?)(?! {re.escape(currency)})(?=[\s|)\[]|$)"
    )
    return [pattern.sub(lambda m: f"{m.group(1)}{m.group(2)} {currency}", ln) for ln in lines]


def _weekly_lines(report: PerformanceReport) -> list[str]:
    """Weekly P&L from the equity curve, oldest first."""
    weeks: dict[str, list[float]] = {}
    for point in report.equity_curve:
        iso = datetime.fromisoformat(point.date).isocalendar()
        weeks.setdefault(f"{iso[0]}-W{iso[1]:02d}", []).append(point.pnl)
    return [
        f"  {week}: {len(pnls)} trades | P&L {sum(pnls):+.2f}{_n(len(pnls))}"
        for week, pnls in sorted(weeks.items())
    ]


def _behaviour_lines(report: PerformanceReport) -> list[str]:
    lines: list[str] = []
    risk = report.risk_profile
    if risk.trades:
        lines += [
            "",
            "━━━ 🎚️  RISK SIZING (risk per trade vs account capital) ━━━",
            f"  Plan {risk.plan_pct}% | average {risk.avg_pct}% | max {risk.max_pct}% | over plan: {risk.over_plan_count}/{risk.trades} trades",
        ]
        for b in risk.buckets:
            lines.append(f"  Risk {b.label}: {b.trades} trades | WR {b.wr_pct}% | avg {_fmt_r(b.avg_r)} | total PnL {b.total_pnl}{_n(b.trades)}")

    plan = report.plan_adherence
    if plan.trades - plan.unknown > 0:
        lines += [
            "",
            "━━━ 🧭 PLAN ADHERENCE (how trades ended vs SL/TP) ━━━",
            f"  TP hit: {plan.tp_exits} | SL hit: {plan.sl_exits} | closed manually in profit: {plan.manual_win_exits} | closed manually at a loss: {plan.manual_loss_exits}",
            f"  Manual winners captured {plan.avg_capture_pct}% of planned R on average; {plan.r_left_on_table}R left on the table; average manual loss {_fmt_r(plan.avg_manual_loss_r)}",
        ]

    tilt = report.tilt
    rows = [*tilt.after_losses, *([tilt.reentry_30m] if tilt.reentry_30m else []), *tilt.by_daily_order]
    if rows:
        lines += ["", "━━━ 🔁 BEHAVIOUR AFTER LOSSES / ORDER OF THE DAY ━━━"]
        for r in rows:
            lines.append(f"  {r.label}: {r.trades} trades | WR {r.wr_pct}% | avg {_fmt_r(r.avg_r)} | total PnL {r.total_pnl}{_n(r.trades)}")
    return lines


def _what_if_lines(report: PerformanceReport) -> list[str]:
    if not report.what_if:
        return []
    lines = [
        "",
        "━━━ 🧪 WHAT-IF REPLAY (each rule applied alone to this history, same outcomes assumed) ━━━",
    ]
    cur = f" {report.currency}" if report.currency else ""
    for s in report.what_if:
        lines.append(
            f"  {s.rule}: {s.trades_affected} trades affected | P&L {s.pnl_before}{cur} → {s.pnl_after}{cur} ({s.impact:+.2f}{cur})"
        )
    return lines


def _build_prompt(report: PerformanceReport) -> str:
    kpi = report.kpi
    real = report.kpi_all
    rr: float | str = round(abs(kpi.avg_win_pnl / kpi.avg_loss_pnl), 2) if (kpi.avg_win_pnl is not None and kpi.avg_loss_pnl) else "N/A"
    # Max drawdown
    max_dd_pct = min((p.drawdown_pct for p in report.drawdown), default=0.0) if report.drawdown else 0.0
    scope_label = "all trades, break-even excluded" if report.scope == "all" else "disciplined trades only"
    cur = f" {report.currency}" if report.currency else ""

    lines = [
        _PROMPT_INSTRUCTIONS,
        "",
        "=== DATA ===",
        "",
        f"📅 Period: {report.period} | Breakdown sections below use: {scope_label}",
        f"💱 Account currency (all money figures below): {report.currency or 'not set'}",
        "",
        "━━━ 🏦 ACCOUNT REALITY (every closed trade except break-even) ━━━",
        f"🔢 Scored trades: {real.trades} ({real.wins} wins / {real.losses} losses; {real.be_excluded} break-even excluded)",
        f"🎯 Win rate: {real.wr_pct}% | Profit factor: {real.profit_factor} | Expectancy: {_fmt_r(real.expectancy_r)}",
        f"💰 Avg win: {_fmt_r(real.avg_win_r)} ({real.avg_win_pnl}{cur}) | Avg loss: {_fmt_r(real.avg_loss_r)} ({real.avg_loss_pnl}{cur})",
        f"💵 Total P&L: {real.total_pnl} | Max drawdown: {max_dd_pct:.1f}%",
        f"🔥 Current streak: {real.current_streak} | Best win streak: {real.best_win_streak} | Worst loss streak: {real.worst_loss_streak}",
        "",
        "━━━ ✅ DISCIPLINED VIEW (strategy rules respected, break-even excluded) ━━━",
        f"🔢 Total trades: {kpi.total_trades} | Disciplined: {kpi.disciplined_trades}",
        f"🎯 Disciplined WR: {kpi.disciplined_wr}% | Raw WR: {kpi.raw_wr}%",
        f"⚖️  Profit factor: {kpi.profit_factor} | Expectancy: {kpi.expectancy}{cur} per trade ({_fmt_r(kpi.expectancy_r)})",
        f"💰 Avg win: {kpi.avg_win_pnl}{cur} | Avg loss: {kpi.avg_loss_pnl}{cur} | Implied R:R: {rr}",
    ]
    weekly = _weekly_lines(report)
    if len(weekly) > 1:
        lines += ["", "━━━ 📆 WEEKLY P&L (all closed trades, by close date) ━━━", *weekly]
    lines += _behaviour_lines(report)
    lines += _what_if_lines(report)
    lines += [
        "",
        "━━━ 🕐 SESSIONS ━━━",
    ]
    for s in report.wr_by_session:
        if s.label == "Unknown":
            continue
        lines.append(f"  {s.label}: {s.trades} trades | WR {s.wr_pct}% | avg PnL {s.avg_pnl} | total PnL {s.total_pnl}{_n(s.trades)}")

    lines += ["", "━━━ 📈 STRATEGIES ━━━"]
    for s in report.wr_by_strategy[:6]:
        lines.append(f"  {s.label}: {s.trades} trades | WR {s.wr_pct}% | avg PnL {s.avg_pnl} | total PnL {s.total_pnl}{_n(s.trades)}")

    if report.wr_by_strategy_session:
        lines += ["", "━━━ 🔀 STRATEGY × SESSION CROSS-TAB ━━━"]
        lines.append("  (strategy | session: trades, WR%)")
        for row in report.wr_by_strategy_session:
            cells_str = " | ".join(
                f"{c.session}: {c.trades}t {c.wr_pct}%{_n(c.trades)}"
                for c in row.cells if c.trades > 0
            )
            if cells_str:
                lines.append(f"  {row.strategy}: {cells_str}")

    lines += ["", "━━━ 💱 TOP PAIRS ━━━"]
    for p in report.pair_leaderboard[:6]:
        lines.append(f"  {p.label}: {p.trades} trades | WR {p.wr_pct}% | avg PnL {p.avg_pnl} | avg PnL% {p.avg_pnl_pct}{_n(p.trades)}")

    lines += ["", "━━━ ⏱️  TRADE STYLE ━━━"]
    for tt in report.trade_type_dist:
        lines.append(f"  {tt.trade_type}: {tt.count} trades | WR {tt.wr_pct}% | avg PnL {tt.avg_pnl}{_n(tt.count)}")

    lines += ["", "━━━ ↕️  DIRECTION ━━━"]
    for d in report.direction_bias:
        lines.append(f"  {d.direction}: {d.trades} trades | WR {d.wr_pct}% | total PnL {d.total_pnl}{_n(d.trades)}")

    lines += ["", "━━━ 🏷️  TAGS ━━━"]
    if report.top_tags_winners:
        lines.append("Winners: " + ", ".join(f"{t.tag} ({t.count}x)" for t in report.top_tags_winners[:6]))
    if report.top_tags_losers:
        lines.append("Losers:  " + ", ".join(f"{t.tag} ({t.count}x)" for t in report.top_tags_losers[:6]))
    if report.repeat_errors:
        lines.append("🔁 Repeat mistakes: " + ", ".join(f"{e.tag} ({e.error_count}x)" for e in report.repeat_errors[:5]))

    if report.tp_hit_rates:
        lines += ["", "━━━ 🎯 TP HIT RATES ━━━"]
        for tp in report.tp_hit_rates:
            lines.append(f"  TP{tp.tp_number}: {tp.hits}/{tp.total} hit ({tp.hit_rate_pct}%)")

    if report.vi_correlation:
        lines += ["", "━━━ 🌊 VOLATILITY (pair VI buckets) ━━━"]
        for v in report.vi_correlation:
            lines.append(f"  {v.bucket}: {v.trades} trades | WR {v.wr_pct}% | avg PnL {v.avg_pnl}{_n(v.trades)}")

    if report.top_trades:
        lines += ["", "━━━ 🏆 BEST TRADES ━━━"]
        for tr in report.top_trades[:3]:
            lines.append(f"  {tr.pair} {tr.direction} | {tr.session_tag} | PnL {tr.realized_pnl:+.0f} | {tr.strategy_name or 'no strat'}")

    if report.worst_trades:
        lines += ["", "━━━ 💀 WORST TRADES ━━━"]
        for tr in report.worst_trades[:3]:
            lines.append(f"  {tr.pair} {tr.direction} | {tr.session_tag} | PnL {tr.realized_pnl:+.0f} | {tr.strategy_name or 'no strat'}")
            if tr.close_notes:
                lines.append(f"    Note: {tr.close_notes[:120]}")

    lines += [
        "",
        "━━━ 📝 REVIEW RATE ━━━",
        f"  {report.review_rate.review_rate_pct}% of trades reviewed ({report.review_rate.reviewed_count}/{report.review_rate.total_closed})",
        "",
        "Write the review now, strictly in the OUTPUT FORMAT.",
    ]
    return "\n".join(_with_currency(lines, report.currency))


# ── Provider API calls ────────────────────────────────────────────────────────

async def _call_openai(api_key: str, model: str, prompt: str) -> tuple[str, int]:
    """Call OpenAI Chat Completions API. Returns (summary, tokens_used)."""
    async with httpx.AsyncClient(timeout=60.0) as client:
        resp = await client.post(
            "https://api.openai.com/v1/chat/completions",
            headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
            json={
                "model": model,
                "messages": [{"role": "user", "content": prompt}],
                "max_tokens": 800,
                "temperature": 0.7,
            },
        )
    if resp.status_code != 200:
        _raise_provider_error("OpenAI", resp)
    data = resp.json()
    summary = data["choices"][0]["message"]["content"].strip()
    tokens = data.get("usage", {}).get("total_tokens", 0)
    return summary, tokens


async def _call_anthropic(api_key: str, model: str, prompt: str) -> tuple[str, int]:
    """Call Anthropic Messages API. Returns (summary, tokens_used)."""
    async with httpx.AsyncClient(timeout=60.0) as client:
        resp = await client.post(
            "https://api.anthropic.com/v1/messages",
            headers={
                "x-api-key": api_key,
                "anthropic-version": "2023-06-01",
                "Content-Type": "application/json",
            },
            json={
                "model": model,
                "max_tokens": 800,
                "messages": [{"role": "user", "content": prompt}],
            },
        )
    if resp.status_code != 200:
        _raise_provider_error("Anthropic", resp)
    data = resp.json()
    summary = data["content"][0]["text"].strip()
    tokens = data.get("usage", {}).get("input_tokens", 0) + data.get("usage", {}).get("output_tokens", 0)
    return summary, tokens


async def _call_perplexity(api_key: str, model: str, prompt: str) -> tuple[str, int]:
    """Call Perplexity API (OpenAI-compatible). Returns (summary, tokens_used)."""
    async with httpx.AsyncClient(timeout=60.0) as client:
        resp = await client.post(
            "https://api.perplexity.ai/chat/completions",
            headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
            json={
                "model": model,
                "messages": [{"role": "user", "content": prompt}],
                "max_tokens": 800,
            },
        )
    if resp.status_code != 200:
        _raise_provider_error("Perplexity", resp)
    data = resp.json()
    summary = data["choices"][0]["message"]["content"].strip()
    tokens = data.get("usage", {}).get("total_tokens", 0)
    return summary, tokens


async def _call_groq(api_key: str, model: str, prompt: str) -> tuple[str, int]:
    """Call Groq API (OpenAI-compatible, free tier). Returns (summary, tokens_used)."""
    payload: dict = {
        "model": model,
        "messages": [{"role": "user", "content": prompt}],
        # Reasoning models spend part of the budget on hidden thinking tokens.
        "max_tokens": 3000,
        "temperature": 0.4,
    }
    if model.startswith("openai/gpt-oss"):
        payload["reasoning_effort"] = "low"
    async with httpx.AsyncClient(timeout=90.0) as client:
        resp = await client.post(
            "https://api.groq.com/openai/v1/chat/completions",
            headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
            json=payload,
        )
    if resp.status_code != 200:
        _raise_provider_error("Groq", resp)
    data = resp.json()
    content = data["choices"][0]["message"].get("content") or ""
    summary = re.sub(r"<think>.*?</think>", "", content, flags=re.DOTALL).strip()
    if not summary:
        raise HTTPException(status_code=502, detail=f"Groq model '{model}' returned an empty answer.")
    tokens = data.get("usage", {}).get("total_tokens", 0)
    return summary, tokens


async def _call_gemini(api_key: str, model: str, prompt: str) -> tuple[str, int]:
    """Call Google Gemini via OpenAI-compatible endpoint. Returns (summary, tokens_used)."""
    async with httpx.AsyncClient(timeout=60.0) as client:
        resp = await client.post(
            "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
            headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
            json={
                "model": model,
                "messages": [{"role": "user", "content": prompt}],
                "max_tokens": 800,
                "temperature": 0.7,
            },
        )
    if resp.status_code != 200:
        _raise_provider_error("Google Gemini", resp)
    data = resp.json()
    summary = data["choices"][0]["message"]["content"].strip()
    tokens = data.get("usage", {}).get("total_tokens", 0)
    return summary, tokens


def _raise_provider_error(provider: str, resp: httpx.Response) -> None:
    try:
        detail = resp.json()
    except Exception:
        detail = resp.text[:200]
    raise HTTPException(
        status_code=502,
        detail=f"{provider} API error {resp.status_code}: {json.dumps(detail)[:300]}",
    )


# ── Main entry point ──────────────────────────────────────────────────────────

async def generate_ai_summary(
    profile_id: int,
    period: str,
    report: PerformanceReport,
    db: Session,
) -> AIGenerateOut:
    """Generate and cache an AI narrative for the given performance report."""
    config = get_effective_analytics_config(profile_id, db)

    if not config.get("ai_enabled", False):
        raise HTTPException(status_code=400, detail="AI insights are disabled. Enable them in Analytics settings.")

    provider = config.get("ai_provider", "openai")
    model = config.get("ai_model", "gpt-4o-mini")

    api_key = _get_decrypted_key(profile_id, provider, db)

    prompt = _build_prompt(report)

    # ── Call selected provider ──
    if provider == "openai":
        summary, tokens = await _call_openai(api_key, model, prompt)
    elif provider == "anthropic":
        summary, tokens = await _call_anthropic(api_key, model, prompt)
    elif provider == "perplexity":
        summary, tokens = await _call_perplexity(api_key, model, prompt)
    elif provider == "groq":
        summary, tokens = await _call_groq(api_key, model, prompt)
    elif provider == "gemini":
        summary, tokens = await _call_gemini(api_key, model, prompt)
    else:
        raise HTTPException(status_code=400, detail=f"Unknown provider '{provider}'.")

    # ── Upsert cache ───────────────────────────────────────────────────────
    now = datetime.now(UTC).replace(tzinfo=None)
    cache = (
        db.query(AnalyticsAICache)
        .filter_by(profile_id=profile_id, period=period)
        .first()
    )
    if cache is None:
        cache = AnalyticsAICache(
            profile_id=profile_id,
            period=period,
            summary=summary,
            generated_at=now,
            tokens_used=tokens or None,
        )
        db.add(cache)
    else:
        cache.summary = summary
        cache.generated_at = now
        cache.tokens_used = tokens or None
    db.commit()

    logger.info("ai_summary_generated provider=%s model=%s profile=%s period=%s tokens=%s", provider, model, profile_id, period, tokens)

    return AIGenerateOut(
        summary=summary,
        provider=provider,
        model=model,
        tokens_used=tokens or None,
        generated_at=now.isoformat(),
    )
