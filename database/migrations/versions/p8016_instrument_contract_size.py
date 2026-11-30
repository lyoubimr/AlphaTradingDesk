"""add contract_size to instruments + fill known Vantage CFD values

Revision ID: p8016_instrument_contract_size
Revises: p8015_ma_session_review
Create Date: 2026-11-30

CFD lot sizing used lots = risk / (|entry - SL| x tick_value). With tick_value=1.00 on
XAUUSD this ignored the 100 oz contract and over-sized suggestions ~100x.
contract_size = units per 1.0 lot (NULL keeps the legacy tick_value formula).
Only values that are certain are filled; USD-quoted majors, XAUUSD, XAGUSD, BTCUSD.
"""
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "p8016_instrument_contract_size"
down_revision: str | None = "p8015_ma_session_review"
branch_labels: Sequence[str] | None = None
depends_on: Sequence[str] | None = None

_SYMBOL_SIZES = {"XAUUSD": 100, "XAGUSD": 5000, "BTCUSD": 1}
_USD_FOREX = ("EURUSD", "GBPUSD", "AUDUSD", "NZDUSD")


def upgrade() -> None:
    bind = op.get_bind()
    cols = {c["name"] for c in sa.inspect(bind).get_columns("instruments")}
    if "contract_size" not in cols:
        op.add_column(
            "instruments",
            sa.Column("contract_size", sa.Numeric(20, 8), nullable=True),
        )

    sizes = {**_SYMBOL_SIZES, **{s: 100000 for s in _USD_FOREX}}
    for symbol, size in sizes.items():
        bind.execute(
            sa.text(
                "UPDATE instruments SET contract_size = :size "
                "WHERE symbol = :symbol AND contract_size IS NULL "
                "AND broker_id IN (SELECT id FROM brokers WHERE market_type = 'CFD')"
            ),
            {"size": size, "symbol": symbol},
        )


def downgrade() -> None:
    cols = {c["name"] for c in sa.inspect(op.get_bind()).get_columns("instruments")}
    if "contract_size" in cols:
        op.drop_column("instruments", "contract_size")
