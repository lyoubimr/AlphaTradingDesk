"""backfill positions.tp_hit for positions closed via 'close all' at their TP

Revision ID: p8018_backfill_tp_hit
Revises: p8017_trade_edit_history
Create Date: 2026-12-13

full_close() used to always set tp_hit = FALSE, so a position closed exactly on its
take-profit with 'close all' was counted as an early exit in Analytics. The service now
applies the same rule as partial_close (0.5% tolerance); this migration fixes history.
Idempotent: only flips FALSE -> TRUE on closed, non-runner positions whose exit reached the TP.
"""
from __future__ import annotations

from collections.abc import Sequence

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "p8018_backfill_tp_hit"
down_revision: str | None = "p8017_trade_edit_history"
branch_labels: Sequence[str] | None = None
depends_on: Sequence[str] | None = None


def upgrade() -> None:
    op.execute(
        """
        UPDATE positions p
           SET tp_hit = TRUE
          FROM trades t
         WHERE p.trade_id = t.id
           AND p.status = 'closed'
           AND p.is_runner = FALSE
           AND p.tp_hit = FALSE
           AND p.take_profit_price IS NOT NULL
           AND p.exit_price IS NOT NULL
           AND (
                (t.direction = 'long'  AND p.exit_price >= p.take_profit_price * 0.995)
             OR (t.direction = 'short' AND p.exit_price <= p.take_profit_price * 1.005)
           )
        """
    )


def downgrade() -> None:
    # Data fix only — the previous (wrong) flags cannot be reconstructed.
    pass
