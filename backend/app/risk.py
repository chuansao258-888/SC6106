"""Risk score (Tech Spec §3.3, FR-17, TC-A11/TC-A18).

compute_risk is pure over plain inputs so tests can drive each rule in isolation;
load_risk gathers those inputs from the projected database.
"""

from datetime import datetime

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import ChainEvent, Invoice, Participant

_START = 100


def grade(score: int) -> str:
    if score >= 80:
        return "A"
    if score >= 60:
        return "B"
    return "C"


def compute_risk(
    *,
    buyer_defaults: int,
    buyer_has_repaid: bool,
    tenor_days: int,
    advance_bps: int,
    hours_to_confirm: float | None,
    supplier_age_days: float,
    buyer_has_defaulted: bool | None = None,
) -> dict:
    rules: list[dict] = []
    score = _START

    if buyer_defaults > 0:
        adjustment = -25 * buyer_defaults
        rules.append(
            {"id": "buyerDefaults", "label": f"{buyer_defaults} recorded buyer default(s)", "adjustment": adjustment}
        )
        score += adjustment
    if not buyer_has_repaid:
        rules.append({"id": "noRepaid", "label": "Buyer has no repaid invoice yet", "adjustment": -10})
        score -= 10
    if tenor_days > 90:
        rules.append({"id": "tenor", "label": "Tenor over 90 days", "adjustment": -10})
        score -= 10
    if advance_bps > 9000:
        rules.append({"id": "advanceRatio", "label": "Advance over 90%", "adjustment": -10})
        score -= 10
    if hours_to_confirm is not None and hours_to_confirm > 72:
        rules.append({"id": "slowConfirm", "label": "Buyer took over 72h to confirm", "adjustment": -5})
        score -= 5
    if supplier_age_days < 7:
        rules.append({"id": "newSupplier", "label": "Supplier onboarded less than 7 days ago", "adjustment": -5})
        score -= 5

    has_defaulted = buyer_defaults > 0 if buyer_has_defaulted is None else buyer_has_defaulted
    return {
        "score": score,
        "grade": grade(score),
        "rules": rules,
        "limitedHistory": not buyer_has_repaid and not has_defaulted,
    }


def load_risk(session: Session, invoice: Invoice, advance_bps: int, now: datetime) -> dict:
    defaults = session.execute(
        select(func.count(ChainEvent.tx_hash)).where(
            ChainEvent.name == "InvoiceDefaulted",
            func.lower(ChainEvent.args["buyer"].astext) == invoice.buyer,
        )
    ).scalar_one()
    repaid = session.execute(
        select(func.count(Invoice.token_id)).where(Invoice.buyer == invoice.buyer, Invoice.status == "Repaid")
    ).scalar_one()
    supplier = session.execute(
        select(Participant).where(Participant.address == invoice.supplier, Participant.role == "supplier")
    ).scalar_one_or_none()
    onboarded = (supplier.onboarded_at or supplier.created_at) if supplier else None
    age_days = ((now - onboarded).total_seconds() / 86400) if onboarded else 999.0
    hours_to_confirm = (
        (invoice.confirmed_at - invoice.registered_at).total_seconds() / 3600
        if invoice.confirmed_at is not None
        else None
    )
    return compute_risk(
        buyer_defaults=int(defaults),
        buyer_has_repaid=repaid > 0,
        tenor_days=(invoice.due_date - now.date()).days,
        advance_bps=advance_bps,
        hours_to_confirm=hours_to_confirm,
        supplier_age_days=age_days,
        buyer_has_defaulted=defaults > 0,
    )
