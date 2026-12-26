"""add theme to profiles

Revision ID: p8019_profile_theme
Revises: p8018_backfill_tp_hit
Create Date: 2026-12-26

Per-profile colour theme (e.g. 'amber', 'aurora') so each account is recognisable at a glance.
Nullable: NULL means "use the app default theme". No backfill needed.
"""
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "p8019_profile_theme"
down_revision: str | None = "p8018_backfill_tp_hit"
branch_labels: Sequence[str] | None = None
depends_on: Sequence[str] | None = None


def upgrade() -> None:
    cols = {c["name"] for c in sa.inspect(op.get_bind()).get_columns("profiles")}
    if "theme" not in cols:
        op.add_column("profiles", sa.Column("theme", sa.String(20), nullable=True))


def downgrade() -> None:
    cols = {c["name"] for c in sa.inspect(op.get_bind()).get_columns("profiles")}
    if "theme" in cols:
        op.drop_column("profiles", "theme")
