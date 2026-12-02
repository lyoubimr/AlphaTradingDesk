"""add edit_history to trades

Revision ID: p8017_trade_edit_history
Revises: p8016_instrument_contract_size
Create Date: 2026-12-02

Audit trail for manual corrections on closed trades (PnL, pair, direction,
dates, strategies). Nullable JSONB list — no backfill needed.
"""
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

# revision identifiers, used by Alembic.
revision: str = "p8017_trade_edit_history"
down_revision: str | None = "p8016_instrument_contract_size"
branch_labels: Sequence[str] | None = None
depends_on: Sequence[str] | None = None


def upgrade() -> None:
    cols = {c["name"] for c in sa.inspect(op.get_bind()).get_columns("trades")}
    if "edit_history" not in cols:
        op.add_column("trades", sa.Column("edit_history", JSONB, nullable=True))


def downgrade() -> None:
    cols = {c["name"] for c in sa.inspect(op.get_bind()).get_columns("trades")}
    if "edit_history" in cols:
        op.drop_column("trades", "edit_history")
