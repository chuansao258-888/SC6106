"""initial schema (Tech Spec 3.1 plus gas_used)

Revision ID: 0001_initial
Revises:
Create Date: 2026-12-12
"""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "0001_initial"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "participants",
        sa.Column("address", sa.Text(), nullable=False),
        sa.Column("role", sa.Text(), nullable=False),
        sa.Column("uen", sa.Text(), nullable=False),
        sa.Column("uen_hash", sa.Text(), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("active", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.PrimaryKeyConstraint("address"),
        sa.UniqueConstraint("uen_hash", "role", name="uq_participants_uen_role"),
    )
    op.create_table(
        "invoice_documents",
        sa.Column("doc_hash", sa.Text(), nullable=False),
        sa.Column("pdf", sa.LargeBinary(), nullable=False),
        sa.Column("size_bytes", sa.Integer(), nullable=False),
        sa.Column("uploaded_by", sa.Text(), nullable=False),
        sa.Column("uploaded_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.PrimaryKeyConstraint("doc_hash"),
    )
    op.create_table(
        "invoices",
        sa.Column("token_id", sa.Numeric(), nullable=False),
        sa.Column("invoice_key", sa.Text(), nullable=False),
        sa.Column("supplier", sa.Text(), nullable=True),
        sa.Column("buyer", sa.Text(), nullable=True),
        sa.Column("invoice_no", sa.Text(), nullable=True),
        sa.Column("amount_cents", sa.Numeric(), nullable=False),
        sa.Column("issue_date", sa.Date(), nullable=False),
        sa.Column("due_date", sa.Date(), nullable=False),
        sa.Column("doc_hash", sa.Text(), nullable=True),
        sa.Column("status", sa.Text(), nullable=False),
        sa.Column("registered_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("confirmed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["supplier"], ["participants.address"]),
        sa.ForeignKeyConstraint(["buyer"], ["participants.address"]),
        sa.ForeignKeyConstraint(["doc_hash"], ["invoice_documents.doc_hash"]),
        sa.PrimaryKeyConstraint("token_id"),
        sa.UniqueConstraint("invoice_key"),
    )
    op.create_index("ix_invoices_supplier_status", "invoices", ["supplier", "status"])
    op.create_index("ix_invoices_buyer_status", "invoices", ["buyer", "status"])
    op.create_index("ix_invoices_status_due_date", "invoices", ["status", "due_date"])
    op.create_table(
        "listings",
        sa.Column("token_id", sa.Numeric(), nullable=False),
        sa.Column("advance_bps", sa.Integer(), nullable=False),
        sa.Column("fee_bps", sa.Integer(), nullable=False),
        sa.Column("financier", sa.Text(), nullable=True),
        sa.Column("advance_cents", sa.Numeric(), nullable=True),
        sa.Column("funded_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("repaid_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["token_id"], ["invoices.token_id"]),
        sa.PrimaryKeyConstraint("token_id"),
    )
    op.create_index("ix_listings_financier", "listings", ["financier"])
    op.create_table(
        "chain_events",
        sa.Column("tx_hash", sa.Text(), nullable=False),
        sa.Column("log_index", sa.Integer(), nullable=False),
        sa.Column("block_number", sa.BigInteger(), nullable=False),
        sa.Column("block_time", sa.DateTime(timezone=True), nullable=False),
        sa.Column("contract", sa.Text(), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("token_id", sa.Numeric(), nullable=True),
        sa.Column("args", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        # per-tx gas from the receipt, for M-05 in /metrics.
        sa.Column("gas_used", sa.BigInteger(), nullable=True),
        sa.PrimaryKeyConstraint("tx_hash", "log_index"),
    )
    op.create_index("ix_chain_events_token_id_block_number", "chain_events", ["token_id", "block_number"])
    op.create_table(
        "invoice_drafts",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("invoice_key", sa.Text(), nullable=False),
        sa.Column("doc_hash", sa.Text(), nullable=False),
        sa.Column("fields", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("supplier", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_table(
        "duplicate_attempts",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("invoice_key", sa.Text(), nullable=False),
        sa.Column("supplier", sa.Text(), nullable=False),
        sa.Column("source", sa.Text(), nullable=False),
        sa.Column("at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_table(
        "auth_nonces",
        sa.Column("nonce", sa.Text(), nullable=False),
        sa.Column("address", sa.Text(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("nonce"),
    )
    op.create_table(
        "indexer_state",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("last_block", sa.BigInteger(), nullable=True),
        sa.PrimaryKeyConstraint("id"),
    )


def downgrade() -> None:
    op.drop_table("indexer_state")
    op.drop_table("auth_nonces")
    op.drop_table("duplicate_attempts")
    op.drop_table("invoice_drafts")
    op.drop_index("ix_chain_events_token_id_block_number", table_name="chain_events")
    op.drop_table("chain_events")
    op.drop_index("ix_listings_financier", table_name="listings")
    op.drop_table("listings")
    op.drop_index("ix_invoices_status_due_date", table_name="invoices")
    op.drop_index("ix_invoices_buyer_status", table_name="invoices")
    op.drop_index("ix_invoices_supplier_status", table_name="invoices")
    op.drop_table("invoices")
    op.drop_table("invoice_documents")
    op.drop_table("participants")
