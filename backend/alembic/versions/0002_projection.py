"""Indexer projection: the indexer projects on-chain reality, including scripted onboarding with no PDF or profile.

Revision ID: 0002_projection
Revises: 0001_initial
Create Date: 2026-12-12
"""

import sqlalchemy as sa

from alembic import op

revision = "0002_projection"
down_revision = "0001_initial"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Scripted registrations onboard participants without uploading a PDF or creating a profile.
    op.alter_column("participants", "uen", existing_type=sa.Text(), nullable=True)
    op.alter_column("participants", "name", existing_type=sa.Text(), nullable=True)
    op.add_column("participants", sa.Column("onboarded_at", sa.DateTime(timezone=True), nullable=True))

    # invoices.doc_hash may reference a PDF that was never uploaded, so the row can be absent.
    # The hash value is still projected from the event; API-09 reports 404 when it is missing.
    op.drop_constraint("invoices_doc_hash_fkey", "invoices", type_="foreignkey")

    op.add_column("indexer_state", sa.Column("last_block_time", sa.DateTime(timezone=True), nullable=True))

    # prepare upserts one draft per (supplier, invoice_key).
    op.create_unique_constraint("uq_invoice_drafts_supplier_key", "invoice_drafts", ["supplier", "invoice_key"])


def downgrade() -> None:
    op.drop_constraint("uq_invoice_drafts_supplier_key", "invoice_drafts", type_="unique")
    op.drop_column("indexer_state", "last_block_time")
    op.create_foreign_key("invoices_doc_hash_fkey", "invoices", "invoice_documents", ["doc_hash"], ["doc_hash"])
    op.drop_column("participants", "onboarded_at")
    op.alter_column("participants", "name", existing_type=sa.Text(), nullable=False)
    op.alter_column("participants", "uen", existing_type=sa.Text(), nullable=False)
