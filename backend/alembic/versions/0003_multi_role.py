"""Allow one participant row per address and role.

Downgrade fails while any address has more than one role row because those rows
cannot be represented by the former address-only primary key.
"""

from alembic import op

revision = "0003_multi_role"
down_revision = "0002_projection"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_constraint("invoices_supplier_fkey", "invoices", type_="foreignkey")
    op.drop_constraint("invoices_buyer_fkey", "invoices", type_="foreignkey")
    op.drop_constraint("participants_pkey", "participants", type_="primary")
    op.create_primary_key("participants_pkey", "participants", ["address", "role"])


def downgrade() -> None:
    op.drop_constraint("participants_pkey", "participants", type_="primary")
    op.create_primary_key("participants_pkey", "participants", ["address"])
    op.create_foreign_key("invoices_supplier_fkey", "invoices", "participants", ["supplier"], ["address"])
    op.create_foreign_key("invoices_buyer_fkey", "invoices", "participants", ["buyer"], ["address"])
