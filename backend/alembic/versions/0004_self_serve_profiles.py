"""Wallet profiles for self-serve verification.

Individuals have no UEN, so their participant rows carry the zero hash; the UEN+role
uniqueness therefore only applies to non-zero hashes. Downgrade restores the full
constraint and fails while two individual rows share a role.
"""

import sqlalchemy as sa

from alembic import op

revision = "0004_self_serve_profiles"
down_revision = "0003_multi_role"
branch_labels = None
depends_on = None

ZERO_HASH = "0x" + "00" * 32


def upgrade() -> None:
    op.create_table(
        "profiles",
        sa.Column("address", sa.Text(), primary_key=True),
        sa.Column("kind", sa.Text(), nullable=False),
        sa.Column("name", sa.Text()),
        sa.Column("uen", sa.Text()),
        sa.Column("uen_hash", sa.Text(), nullable=False),
        sa.Column("tx_hash", sa.Text()),
        sa.Column("verified_at", sa.DateTime(timezone=True)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )
    # Wallets onboarded before self-serve verification are companies that already passed the check.
    op.execute(
        """
        INSERT INTO profiles (address, kind, name, uen, uen_hash, verified_at)
        SELECT DISTINCT ON (address) address, 'company', name, uen, uen_hash, COALESCE(onboarded_at, created_at)
        FROM participants
        ORDER BY address, created_at
        """
    )
    op.drop_constraint("uq_participants_uen_role", "participants", type_="unique")
    op.create_index(
        "uq_participants_uen_role",
        "participants",
        ["uen_hash", "role"],
        unique=True,
        postgresql_where=sa.text(f"uen_hash <> '{ZERO_HASH}'"),
    )


def downgrade() -> None:
    op.drop_index("uq_participants_uen_role", table_name="participants")
    op.create_unique_constraint("uq_participants_uen_role", "participants", ["uen_hash", "role"])
    op.drop_table("profiles")
