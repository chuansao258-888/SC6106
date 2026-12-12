"""SQLAlchemy models for Tech Spec §3.1 (plus chain_events.gas_used)."""

from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import (
    BigInteger,
    Boolean,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    Numeric,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    pass


class Participant(Base):
    __tablename__ = "participants"
    __table_args__ = (UniqueConstraint("uen_hash", "role", name="uq_participants_uen_role"),)

    address: Mapped[str] = mapped_column(Text, primary_key=True)
    role: Mapped[str] = mapped_column(Text, nullable=False)
    # scripted onboarding reaches the chain without a profile row, so the indexer
    # can create participants with no uen/name.
    uen: Mapped[str | None] = mapped_column(Text)
    uen_hash: Mapped[str] = mapped_column(Text, nullable=False)
    name: Mapped[str | None] = mapped_column(Text)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    onboarded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class InvoiceDocument(Base):
    __tablename__ = "invoice_documents"

    doc_hash: Mapped[str] = mapped_column(Text, primary_key=True)
    pdf: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)
    uploaded_by: Mapped[str] = mapped_column(Text, nullable=False)
    uploaded_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class Invoice(Base):
    __tablename__ = "invoices"
    __table_args__ = (
        Index("ix_invoices_supplier_status", "supplier", "status"),
        Index("ix_invoices_buyer_status", "buyer", "status"),
        Index("ix_invoices_status_due_date", "status", "due_date"),
    )

    token_id: Mapped[Decimal] = mapped_column(Numeric, primary_key=True)
    invoice_key: Mapped[str] = mapped_column(Text, nullable=False, unique=True)
    supplier: Mapped[str] = mapped_column(Text, ForeignKey("participants.address"))
    buyer: Mapped[str] = mapped_column(Text, ForeignKey("participants.address"))
    invoice_no: Mapped[str | None] = mapped_column(Text)
    amount_cents: Mapped[Decimal] = mapped_column(Numeric, nullable=False)
    issue_date: Mapped[date] = mapped_column(Date, nullable=False)
    due_date: Mapped[date] = mapped_column(Date, nullable=False)
    # no FK — a scripted registration carries a doc_hash whose PDF was never uploaded.
    doc_hash: Mapped[str | None] = mapped_column(Text)
    status: Mapped[str] = mapped_column(Text, nullable=False)
    registered_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )


class Listing(Base):
    __tablename__ = "listings"
    __table_args__ = (Index("ix_listings_financier", "financier"),)

    token_id: Mapped[Decimal] = mapped_column(Numeric, ForeignKey("invoices.token_id"), primary_key=True)
    advance_bps: Mapped[int] = mapped_column(Integer, nullable=False)
    fee_bps: Mapped[int] = mapped_column(Integer, nullable=False)
    financier: Mapped[str | None] = mapped_column(Text)
    advance_cents: Mapped[Decimal | None] = mapped_column(Numeric)
    funded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    repaid_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class ChainEvent(Base):
    __tablename__ = "chain_events"
    __table_args__ = (Index("ix_chain_events_token_id_block_number", "token_id", "block_number"),)

    tx_hash: Mapped[str] = mapped_column(Text, primary_key=True)
    log_index: Mapped[int] = mapped_column(Integer, primary_key=True)
    block_number: Mapped[int] = mapped_column(BigInteger, nullable=False)
    block_time: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    contract: Mapped[str] = mapped_column(Text, nullable=False)
    name: Mapped[str] = mapped_column(Text, nullable=False)
    token_id: Mapped[Decimal | None] = mapped_column(Numeric)
    args: Mapped[dict] = mapped_column(JSONB, nullable=False)
    gas_used: Mapped[int | None] = mapped_column(BigInteger)


class InvoiceDraft(Base):
    __tablename__ = "invoice_drafts"
    __table_args__ = (UniqueConstraint("supplier", "invoice_key", name="uq_invoice_drafts_supplier_key"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    invoice_key: Mapped[str] = mapped_column(Text, nullable=False)
    doc_hash: Mapped[str] = mapped_column(Text, nullable=False)
    fields: Mapped[dict] = mapped_column(JSONB, nullable=False)
    supplier: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class DuplicateAttempt(Base):
    __tablename__ = "duplicate_attempts"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    invoice_key: Mapped[str] = mapped_column(Text, nullable=False)
    supplier: Mapped[str] = mapped_column(Text, nullable=False)
    source: Mapped[str] = mapped_column(Text, nullable=False)
    at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class AuthNonce(Base):
    __tablename__ = "auth_nonces"

    nonce: Mapped[str] = mapped_column(Text, primary_key=True)
    address: Mapped[str] = mapped_column(Text, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class IndexerState(Base):
    __tablename__ = "indexer_state"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    last_block: Mapped[int | None] = mapped_column(BigInteger)
    last_block_time: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
