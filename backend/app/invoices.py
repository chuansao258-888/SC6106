"""Invoice APIs (API-06 prepare, API-07 list, API-08 detail, API-09 document, API-10 events)."""

from datetime import UTC, date, datetime
from typing import Any

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile
from fastapi.responses import Response
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session
from web3 import Web3

from app import hashing
from app.auth import current_user, require_role
from app.chain import ChainReader, get_chain
from app.db import get_db
from app.errors import ApiError
from app.models import (
    ChainEvent,
    DuplicateAttempt,
    Invoice,
    InvoiceDocument,
    InvoiceDraft,
    Listing,
)
from app.risk import load_risk

router = APIRouter()

_MAX_PDF_BYTES = 5 * 1024 * 1024
# docHash of an invoice registered without a document
NO_DOCUMENT = "0x" + "00" * 32
PAGE_SIZE = 20


def _iso(dt: datetime) -> str:
    return dt.astimezone(UTC).isoformat().replace("+00:00", "Z")


def invoice_dict(inv: Invoice, listing: Listing | None = None) -> dict[str, Any]:
    data = {
        "tokenId": int(inv.token_id),
        "invoiceKey": inv.invoice_key,
        "invoiceNo": inv.invoice_no,
        "supplier": inv.supplier,
        "buyer": inv.buyer,
        "amountCents": int(inv.amount_cents),
        "issueDate": inv.issue_date.isoformat(),
        "dueDate": inv.due_date.isoformat(),
        "docHash": inv.doc_hash,
        "status": inv.status,
        "registeredAt": _iso(inv.registered_at),
        "confirmedAt": _iso(inv.confirmed_at) if inv.confirmed_at else None,
        "updatedAt": _iso(inv.updated_at),
    }
    data["listing"] = listing_dict(listing) if listing else None
    return data


def listing_dict(l: Listing) -> dict[str, Any]:
    return {
        "tokenId": int(l.token_id),
        "advanceBps": l.advance_bps,
        "feeBps": l.fee_bps,
        "financier": l.financier,
        "advanceCents": int(l.advance_cents) if l.advance_cents is not None else None,
        "fundedAt": _iso(l.funded_at) if l.funded_at else None,
        "repaidAt": _iso(l.repaid_at) if l.repaid_at else None,
    }


# -- API-06 ---------------------------------------------------------------------


@router.post("/invoices/prepare", dependencies=[Depends(require_role("supplier"))])
def prepare_invoice(
    pdf: UploadFile | None = File(None),
    invoice_no: str = Form(..., alias="invoiceNo"),
    buyer: str = Form(...),
    amount_cents: int = Form(..., alias="amountCents"),
    issue_date: str = Form(..., alias="issueDate"),
    due_date: str = Form(..., alias="dueDate"),
    user: dict = Depends(current_user),
    db: Session = Depends(get_db),
    chain: ChainReader = Depends(get_chain),
) -> dict:
    # The document is optional; when one is sent, content type, magic bytes and size all have to hold.
    blob = pdf.file.read() if pdf is not None else b""
    if pdf is not None and (
        pdf.content_type != "application/pdf" or not blob.startswith(b"%PDF") or len(blob) > _MAX_PDF_BYTES
    ):
        raise ApiError(422, "INVALID_PDF", "Upload must be a PDF of at most 5 MiB")

    errors: list[str] = []
    if amount_cents <= 0:
        errors.append("amountCents must be positive")
    try:
        issued = date.fromisoformat(issue_date)
    except ValueError:
        issued = None
        errors.append("issueDate must be YYYY-MM-DD")
    try:
        due = date.fromisoformat(due_date)
    except ValueError:
        due = None
        errors.append("dueDate must be YYYY-MM-DD")
    if issued and due and not (issued <= datetime.now(UTC).date() < due):
        errors.append("issueDate must be today or earlier and dueDate must be in the future")
    try:
        norm_no = hashing.normalize_invoice_no(invoice_no)
    except ValueError:
        norm_no = ""
        errors.append("invoiceNo must not be empty")
    buyer_address = buyer.strip().lower()
    if not Web3.is_address(buyer_address):
        errors.append("buyer must be an Ethereum address")
    if errors:
        raise ApiError(422, "INVALID_FIELDS", "Invoice fields are invalid", errors)

    # never compute a key against a zero hash — the buyer must be an active on-chain Buyer.
    if not chain.is_active(buyer_address, 2):
        raise ApiError(422, "INVALID_FIELDS", "buyer is not an active buyer")

    supplier = user["address"]
    key = hashing.invoice_key(
        chain.uen_hash_of(supplier),
        chain.uen_hash_of(buyer_address),
        hashing.invoice_no_hash(norm_no),
    )

    key_hex = "0x" + key.hex()
    # the chain is the authoritative duplicate owner; every 409 logs an attempt for M-01.
    if chain.is_key_active(key):
        db.add(DuplicateAttempt(invoice_key=key_hex, supplier=supplier, source="prepare"))
        db.commit()
        raise ApiError(409, "DUPLICATE_INVOICE", "This invoice key is already active on chain", {"invoiceKey": key_hex})

    if pdf is None:
        doc_hex = NO_DOCUMENT
    else:
        doc_hex = "0x" + hashing.doc_hash(blob).hex()
        db.execute(
            pg_insert(InvoiceDocument)
            .values(doc_hash=doc_hex, pdf=blob, size_bytes=len(blob), uploaded_by=supplier)
            .on_conflict_do_nothing(index_elements=["doc_hash"])
        )

    fields = {
        # Keep the supplier's label for tables and documents; only the hash uses the canonical form.
        "invoiceNo": invoice_no.strip(),
        "buyer": buyer_address,
        "amountCents": amount_cents,
        "issueDate": issued.isoformat(),
        "dueDate": due.isoformat(),
    }
    draft_id = db.execute(
        pg_insert(InvoiceDraft)
        .values(invoice_key=key_hex, doc_hash=doc_hex, fields=fields, supplier=supplier)
        .on_conflict_do_update(index_elements=["supplier", "invoice_key"], set_={"fields": fields, "doc_hash": doc_hex})
        .returning(InvoiceDraft.id)
    ).scalar_one()
    db.commit()
    return {
        "draftId": draft_id,
        "invoiceNoHash": "0x" + hashing.invoice_no_hash(norm_no).hex(),
        "invoiceKey": key_hex,
        "docHash": doc_hex,
    }


# -- API-07 ---------------------------------------------------------------------


@router.get("/invoices")
def list_invoices(
    role: str | None = Query(default=None),
    status: str | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    user: dict = Depends(current_user),
    db: Session = Depends(get_db),
) -> dict:
    roles = user["roles"]
    is_admin = "admin" in roles
    business_roles = [r for r in roles if r in ("supplier", "buyer", "financier")]
    if role is None and not is_admin and len(business_roles) > 1:
        raise ApiError(422, "INVALID_FIELDS", "role is required when the wallet holds multiple business roles")
    view = "admin" if is_admin else role or (business_roles[0] if business_roles else "none")
    # admin sees every invoice, so its ?role= only picks a view and must not narrow the rows;
    # a non-admin may not view as a role other than its own.
    if role is not None and not is_admin and role not in business_roles:
        raise ApiError(403, "FORBIDDEN", f"Wallet may not list invoices as {role}")
    stmt = select(Invoice)
    if view == "supplier":
        stmt = stmt.where(Invoice.supplier == user["address"])
    elif view == "buyer":
        stmt = stmt.where(Invoice.buyer == user["address"])
    elif view == "financier":
        stmt = stmt.join(Listing, Listing.token_id == Invoice.token_id).where(Listing.financier == user["address"])
    elif view != "admin":
        raise ApiError(403, "FORBIDDEN", "Role none may not list invoices")
    if status:
        stmt = stmt.where(Invoice.status == status)

    total = db.execute(select(func.count()).select_from(stmt.subquery())).scalar_one()
    rows = db.execute(
        stmt.order_by(Invoice.token_id.desc()).limit(PAGE_SIZE).offset((page - 1) * PAGE_SIZE)
    ).scalars()
    items = []
    for inv in rows:
        listing = db.get(Listing, inv.token_id)
        items.append(invoice_dict(inv, listing))
    return {"items": items, "page": page, "pageSize": PAGE_SIZE, "total": int(total)}


# -- API-08 ---------------------------------------------------------------------


@router.get("/invoices/{token_id}")
def get_invoice(token_id: int, user: dict = Depends(current_user), db: Session = Depends(get_db)) -> dict:
    inv = db.get(Invoice, token_id)
    if inv is None:
        raise ApiError(404, "NOT_FOUND", "Unknown invoice")
    listing = db.get(Listing, token_id)
    body = invoice_dict(inv, listing)
    # Risk only matters while financing terms exist (Tech Spec §4 API-08).
    body["risk"] = load_risk(db, inv, listing.advance_bps, datetime.now(UTC)) if listing else None
    return body


# -- API-09 ---------------------------------------------------------------------


@router.get("/invoices/{token_id}/document")
def get_invoice_document(token_id: int, user: dict = Depends(current_user), db: Session = Depends(get_db)) -> Response:
    inv = db.get(Invoice, token_id)
    if inv is None:
        raise ApiError(404, "NOT_FOUND", "Unknown invoice")
    # PRD §3.2 "View invoice document": the two parties, admins, and a financier once the
    # invoice is on the market or funded by them.
    listing = db.get(Listing, token_id)
    roles = user["roles"]
    allowed = (
        "admin" in roles
        or ("supplier" in roles and inv.supplier == user["address"])
        or ("buyer" in roles and inv.buyer == user["address"])
        or ("financier" in roles and (inv.status == "Listed" or (listing and listing.financier == user["address"])))
    )
    if not allowed:
        raise ApiError(403, "FORBIDDEN", "Only invoice parties and engaged financiers may view the document")
    if not inv.doc_hash or inv.doc_hash == NO_DOCUMENT:
        raise ApiError(404, "NO_DOCUMENT", "This invoice was registered without a document")
    document = db.get(InvoiceDocument, inv.doc_hash)
    if document is None:
        raise ApiError(404, "NOT_FOUND", "Document not found")
    return Response(content=document.pdf, media_type="application/pdf")


# -- API-10 ---------------------------------------------------------------------


@router.get("/invoices/{token_id}/events")
def get_invoice_events(token_id: int, db: Session = Depends(get_db)) -> list[dict]:
    if db.get(Invoice, token_id) is None:
        raise ApiError(404, "NOT_FOUND", "Unknown invoice")
    rows = db.execute(
        select(ChainEvent).where(ChainEvent.token_id == token_id).order_by(ChainEvent.block_number, ChainEvent.log_index)
    ).scalars()
    return [
        {
            "name": e.name,
            "contract": e.contract,
            "txHash": e.tx_hash,
            "blockNumber": e.block_number,
            "blockTime": _iso(e.block_time),
            "args": e.args,
        }
        for e in rows
    ]
