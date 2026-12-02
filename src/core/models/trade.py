"""
Trade-related models: strategies, tags, trades, positions, trade_tags.
"""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import TYPE_CHECKING

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from src.core.database import Base

if TYPE_CHECKING:
    from src.kraken_execution.models import KrakenOrder


class Strategy(Base):
    """
    A strategy can be:
      - Global (profile_id = NULL) → shared across all profiles
      - Profile-specific (profile_id = NOT NULL) → private to that profile

    Uniqueness is enforced by two partial indexes (see migration 412487625940):
      uq_strategies_global   : UNIQUE(name) WHERE profile_id IS NULL
      uq_strategies_profile  : UNIQUE(profile_id, name) WHERE profile_id IS NOT NULL
    """

    __tablename__ = "strategies"
    __table_args__ = (
        # No UniqueConstraint here — DB uses two partial indexes instead
        # (see migration 412487625940).  SQLAlchemy does not generate DDL
        # for partial unique indexes via __table_args__, so we keep it clean.
        CheckConstraint("trades_count >= 0", name="ck_strategies_trades_count"),
        CheckConstraint("win_count >= 0", name="ck_strategies_win_count"),
        CheckConstraint("win_count <= trades_count", name="ck_strategies_win_lte_trades"),
        CheckConstraint("min_trades_for_stats >= 1", name="ck_strategies_min_trades"),
        Index("idx_strategies_profile", "profile_id"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    # NULL = global strategy (shared across all profiles)
    # NOT NULL = profile-specific strategy
    profile_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("profiles.id", ondelete="CASCADE"), nullable=True
    )
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    rules: Mapped[str | None] = mapped_column(Text)
    color: Mapped[str | None] = mapped_column(String(7))
    emoji: Mapped[str | None] = mapped_column(String(10))
    # Multiple chart/example screenshots
    screenshot_urls: Mapped[list | None] = mapped_column(ARRAY(Text))
    status: Mapped[str] = mapped_column(String(50), nullable=False, default="active")

    # Stats — updated atomically on trade close
    trades_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    win_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    min_trades_for_stats: Mapped[int] = mapped_column(Integer, nullable=False, default=5)

    created_at: Mapped[datetime] = mapped_column(
        DateTime, nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, nullable=False, server_default=func.now(), onupdate=func.now()
    )

    # Relationships
    # profile may be None for global strategies
    profile: Mapped[Profile | None] = relationship(back_populates="strategies")  # type: ignore[name-defined]
    trades: Mapped[list[Trade]] = relationship(back_populates="strategy")
    # Many-to-many: trades linked via trade_strategies junction
    trades_m2m: Mapped[list[Trade]] = relationship(
        secondary="trade_strategies",
        back_populates="strategies",
        viewonly=True,
    )
    trade_strategy_links: Mapped[list[TradeStrategy]] = relationship(
        back_populates="strategy", cascade="all, delete-orphan", passive_deletes=True
    )


class Tag(Base):
    __tablename__ = "tags"
    __table_args__ = (
        UniqueConstraint("profile_id", "name"),
        Index("idx_tags_profile", "profile_id"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    profile_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("profiles.id", ondelete="CASCADE"), nullable=False
    )
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    color: Mapped[str | None] = mapped_column(String(7))
    emoji: Mapped[str | None] = mapped_column(String(10))
    created_at: Mapped[datetime] = mapped_column(
        DateTime, nullable=False, server_default=func.now()
    )

    # Relationships
    profile: Mapped[Profile] = relationship(back_populates="tags")  # type: ignore[name-defined]
    trade_tags: Mapped[list[TradeTag]] = relationship(back_populates="tag")


class Trade(Base):
    __tablename__ = "trades"
    __table_args__ = (
        CheckConstraint("direction IN ('long', 'short')", name="ck_trades_direction"),
        CheckConstraint(
            "status IN ('pending', 'open', 'partial', 'runner', 'closed', 'cancelled')",
            name="ck_trades_status",
        ),
        CheckConstraint("order_type IN ('MARKET', 'LIMIT')", name="ck_trades_order_type"),
        CheckConstraint("risk_amount > 0", name="ck_trades_risk_amount_positive"),
        CheckConstraint("potential_profit > 0", name="ck_trades_potential_profit_positive"),
        CheckConstraint(
            "(status = 'closed' AND realized_pnl IS NOT NULL) OR "
            "(status != 'closed' AND realized_pnl IS NULL)",
            name="ck_trades_pnl_consistency",
        ),
        CheckConstraint(
            "nb_take_profits >= 1 AND nb_take_profits <= 3",
            name="ck_trades_nb_tp_range",
        ),
        CheckConstraint(
            "confidence_score IS NULL OR " "(confidence_score >= 0 AND confidence_score <= 100)",
            name="ck_trades_confidence_score_range",
        ),
        Index("idx_trades_profile_created", "profile_id", "created_at"),
        Index("idx_trades_pair", "pair"),
        Index("idx_trades_status", "status"),
        Index("idx_trades_strategy", "strategy_id"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    profile_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("profiles.id", ondelete="CASCADE"), nullable=False
    )
    instrument_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("instruments.id", ondelete="SET NULL")
    )
    strategy_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("strategies.id", ondelete="SET NULL")
    )
    market_analysis_session_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("market_analysis_sessions.id", ondelete="SET NULL")
    )

    # Trade info
    pair: Mapped[str] = mapped_column(String(20), nullable=False)
    direction: Mapped[str] = mapped_column(String(10), nullable=False)
    asset_class: Mapped[str | None] = mapped_column(String(50))
    analyzed_timeframe: Mapped[str | None] = mapped_column(String(10))

    # Entry details
    entry_price: Mapped[Decimal] = mapped_column(Numeric(20, 8), nullable=False)
    entry_date: Mapped[datetime] = mapped_column(DateTime, nullable=False)

    # Risk management
    stop_loss: Mapped[Decimal] = mapped_column(Numeric(20, 8), nullable=False)
    # initial_stop_loss is set ONCE at trade open and NEVER changes.
    # stop_loss may later move to BE; initial_stop_loss always holds the original
    # distance used for unit/lot sizing and PnL computation.
    initial_stop_loss: Mapped[Decimal] = mapped_column(Numeric(20, 8), nullable=False)
    nb_take_profits: Mapped[int] = mapped_column(Integer, nullable=False, default=3)

    # Risk calculations
    risk_amount: Mapped[Decimal] = mapped_column(Numeric(20, 2), nullable=False)
    potential_profit: Mapped[Decimal] = mapped_column(Numeric(20, 2), nullable=False)
    current_risk: Mapped[Decimal | None] = mapped_column(Numeric(20, 2))

    # Order type + Trade status
    order_type: Mapped[str] = mapped_column(String(10), nullable=False, default="MARKET")
    # pending = LIMIT order placed but not yet triggered (no capital reserved)
    # open    = trade active (capital-risk reserved)
    # partial = one or more TPs hit, at least one position still open
    # closed  = all positions closed, PnL finalised, capital updated
    # cancelled = LIMIT order cancelled before it triggered (no capital impact)
    status: Mapped[str] = mapped_column(String(50), nullable=False, default="open")
    realized_pnl: Mapped[Decimal | None] = mapped_column(Numeric(20, 2))
    # Costs breakdown filled by kraken_execution.reconcile (pnl_source NULL = ATD-computed PnL)
    fees_paid: Mapped[Decimal | None] = mapped_column(Numeric(20, 4))
    funding_paid: Mapped[Decimal | None] = mapped_column(Numeric(20, 4))
    pnl_source: Mapped[str | None] = mapped_column(String(20))  # 'kraken' once reconciled

    # VI adjustment (Phase 2+) — stored but not computed in Phase 1
    market_vi_at_entry: Mapped[Decimal | None] = mapped_column(Numeric(5, 3))
    pair_vi_at_entry: Mapped[Decimal | None] = mapped_column(Numeric(5, 3))
    vi_adjusted_risk_amount: Mapped[Decimal | None] = mapped_column(Numeric(20, 2))

    # Dynamic Risk Advisor snapshot (Phase 3+)
    # Full breakdown from compute_risk_multiplier() at trade-open time.
    # NULL for trades opened before Phase 3 or without the Advisor.
    dynamic_risk_snapshot: Mapped[dict | None] = mapped_column(JSONB)

    # Kraken Execution automation (Phase 5)
    # automation_enabled: True = ATD drives entry/SL/TP on Kraken Futures
    # kraken_entry_order_id: Kraken order ID for the entry order (set after placement)
    automation_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    kraken_entry_order_id: Mapped[str | None] = mapped_column(String(100))
    # be_on_tp1: when True, ATD automatically moves SL to break-even when TP1 is filled.
    be_on_tp1: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    # Runner (trailing stop as last TP) — Phase 5 runner feature
    # runner_trailing_pct: trailing deviation % — overrides profile default if set
    # runner_activated_at: timestamp when the trailing stop order was placed on Kraken
    runner_trailing_pct: Mapped[Decimal | None] = mapped_column(Numeric(5, 2))
    runner_activated_at: Mapped[datetime | None] = mapped_column(DateTime)

    # Auto-trading (Phase 4+)
    auto_generated: Mapped[bool] = mapped_column(Boolean, default=False)
    signal_score: Mapped[Decimal | None] = mapped_column(Numeric(5, 2))
    slippage: Mapped[Decimal | None] = mapped_column(Numeric(20, 8))
    commission: Mapped[Decimal | None] = mapped_column(Numeric(20, 2))

    # CFD/Crypto specifics
    leverage: Mapped[Decimal | None] = mapped_column(Numeric(10, 2))
    margin_used: Mapped[Decimal | None] = mapped_column(Numeric(12, 2))  # user-entered margin (overrides computed)
    spread: Mapped[Decimal | None] = mapped_column(Numeric(20, 8))
    estimated_fees: Mapped[Decimal | None] = mapped_column(Numeric(20, 2))
    confidence_score: Mapped[int | None] = mapped_column(Integer)
    session_tag: Mapped[str | None] = mapped_column(String(20))

    # Metadata
    notes: Mapped[str | None] = mapped_column(Text)
    structured_notes: Mapped[dict | None] = mapped_column(JSONB)
    screenshot_urls: Mapped[list | None] = mapped_column(ARRAY(Text))

    # Entry & close snapshots (Phase 1 v1.1+)
    # entry_screenshot_urls  — screenshots taken at trade open (chart, setup)
    # close_notes            — post-trade review notes (editable even after close)
    # close_screenshot_urls  — screenshots taken at close (outcome, chart)
    entry_screenshot_urls: Mapped[list | None] = mapped_column(ARRAY(Text))
    close_notes: Mapped[str | None] = mapped_column(Text)
    close_screenshot_urls: Mapped[list | None] = mapped_column(ARRAY(Text))

    # Post-trade review (Phase 4C)
    # JSONB: {"reviewed": bool, "reviewed_at": ISO str, "outcome": str|null,
    #         "tags": [str], "note": str|null}
    post_trade_review: Mapped[dict | None] = mapped_column(JSONB, nullable=True)

    # Audit trail of manual corrections made after close (PnL, pair, direction, dates,
    # strategies). JSONB list: [{"at": ISO, "field": str, "old": any, "new": any, "reason": str|null}]
    edit_history: Mapped[list | None] = mapped_column(JSONB, nullable=True)

    # Timestamps
    created_at: Mapped[datetime] = mapped_column(
        DateTime, nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, nullable=False, server_default=func.now(), onupdate=func.now()
    )
    closed_at: Mapped[datetime | None] = mapped_column(DateTime)

    # Relationships
    profile: Mapped[Profile] = relationship(back_populates="trades")  # type: ignore[name-defined]
    instrument: Mapped[Instrument | None] = relationship(back_populates="trades")  # type: ignore[name-defined]
    strategy: Mapped[Strategy | None] = relationship(back_populates="trades")
    strategies: Mapped[list[Strategy]] = relationship(
        secondary="trade_strategies",
        back_populates="trades_m2m",
        viewonly=True,
    )
    trade_strategy_links: Mapped[list[TradeStrategy]] = relationship(
        back_populates="trade", cascade="all, delete-orphan", passive_deletes=True
    )
    positions: Mapped[list[Position]] = relationship(
        back_populates="trade", cascade="all, delete-orphan", passive_deletes=True
    )
    trade_tags: Mapped[list[TradeTag]] = relationship(
        back_populates="trade", cascade="all, delete-orphan", passive_deletes=True
    )
    # Phase 5 — Kraken Execution
    kraken_orders: Mapped[list[KrakenOrder]] = relationship(back_populates="trade", cascade="all, delete-orphan", passive_deletes=True)  # type: ignore[name-defined]


class Position(Base):
    """One TP target per position (up to 3 per trade)."""

    __tablename__ = "positions"
    __table_args__ = (
        UniqueConstraint("trade_id", "position_number"),
        CheckConstraint("position_number IN (1, 2, 3)", name="ck_positions_number_range"),
        CheckConstraint(
            "lot_percentage > 0 AND lot_percentage <= 100",
            name="ck_positions_lot_pct_range",
        ),
        CheckConstraint("status IN ('open', 'runner', 'closed', 'cancelled')", name="ck_positions_status"),
        CheckConstraint(
            "(status = 'closed' AND exit_price IS NOT NULL) OR "
            "(status != 'closed' AND exit_price IS NULL)",
            name="ck_positions_exit_price_consistency",
        ),
        Index("idx_positions_trade", "trade_id"),
        Index("idx_positions_status", "status"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    trade_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("trades.id", ondelete="CASCADE"), nullable=False
    )
    position_number: Mapped[int] = mapped_column(Integer, nullable=False)
    # take_profit_price is NULL for runner positions (trailing stop — no fixed price)
    take_profit_price: Mapped[Decimal | None] = mapped_column(Numeric(20, 8), nullable=True)
    lot_percentage: Mapped[Decimal] = mapped_column(Numeric(5, 2), nullable=False)
    # is_runner=True → this position is managed as a Kraken trailing stop, not a fixed TP
    is_runner: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    status: Mapped[str] = mapped_column(String(50), nullable=False, default="open")
    # tp_hit=True  → position closed AT its take_profit_price (real TP hit)
    # tp_hit=False → position closed early / via full_close before reaching TP
    tp_hit: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    exit_price: Mapped[Decimal | None] = mapped_column(Numeric(20, 8))
    exit_date: Mapped[datetime | None] = mapped_column(DateTime)
    realized_pnl: Mapped[Decimal | None] = mapped_column(Numeric(20, 2))
    created_at: Mapped[datetime] = mapped_column(
        DateTime, nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, nullable=False, server_default=func.now(), onupdate=func.now()
    )

    # Relationships
    trade: Mapped[Trade] = relationship(back_populates="positions")


class TradeTag(Base):
    __tablename__ = "trade_tags"
    __table_args__ = (
        UniqueConstraint("trade_id", "tag_id"),
        Index("idx_trade_tags_trade", "trade_id"),
        Index("idx_trade_tags_tag", "tag_id"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    trade_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("trades.id", ondelete="CASCADE"), nullable=False
    )
    tag_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("tags.id", ondelete="CASCADE"), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime, nullable=False, server_default=func.now()
    )

    # Relationships
    trade: Mapped[Trade] = relationship(back_populates="trade_tags")
    tag: Mapped[Tag] = relationship(back_populates="trade_tags")


class TradeStrategy(Base):
    """Junction table — trade 1,N strategies (many-to-many).

    A trade can be linked to multiple strategies via this table.
    The legacy `trades.strategy_id` FK is kept for the primary/first strategy
    for backward-compat; additional strategies are stored here.
    """

    __tablename__ = "trade_strategies"
    __table_args__ = (
        UniqueConstraint("trade_id", "strategy_id", name="uq_trade_strategies"),
        Index("idx_trade_strategies_trade", "trade_id"),
        Index("idx_trade_strategies_strategy", "strategy_id"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    trade_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("trades.id", ondelete="CASCADE"), nullable=False
    )
    strategy_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("strategies.id", ondelete="CASCADE"), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime, nullable=False, server_default=func.now()
    )

    # Relationships
    trade: Mapped[Trade] = relationship(back_populates="trade_strategy_links")
    strategy: Mapped[Strategy] = relationship(back_populates="trade_strategy_links")


# Late import to resolve forward references (broker.py defines Profile/Instrument)
from src.core.models.broker import Instrument, Profile  # noqa: E402
