"""Marketplace listings (API-11, Tech Spec §4)."""

from datetime import UTC, datetime

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import require_role
from app.db import get_db
from app.invoices import listing_dict
from app.models import Invoice, Listing
from app.risk import load_risk

router = APIRouter()


@router.get("/listings")
def list_open_listings(
    status: str = Query(default="open"),
    user: dict = Depends(require_role("financier", "admin")),
    db: Session = Depends(get_db),
) -> list[dict]:
    # "open" is the only marketplace state (Tech Spec §4 API-11); other values return nothing.
    if status != "open":
        return []
    now = datetime.now(UTC)
    rows = db.execute(
        select(Invoice, Listing)
        .join(Listing, Listing.token_id == Invoice.token_id)
        .where(Invoice.status == "Listed")
        .order_by(Invoice.token_id.desc())
    ).all()
    items = []
    for inv, listing in rows:
        risk = load_risk(db, inv, listing.advance_bps, now)
        items.append(
            {
                **listing_dict(listing),
                "invoiceNo": inv.invoice_no,
                "supplier": inv.supplier,
                "buyer": inv.buyer,
                "amountCents": int(inv.amount_cents),
                "issueDate": inv.issue_date.isoformat(),
                "dueDate": inv.due_date.isoformat(),
                "tenorDays": (inv.due_date - now.date()).days,
                "risk": risk,
            }
        )
    return items
