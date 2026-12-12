"""Live metrics (API-12, Tech Spec §4; M-01, M-03, M-05, M-07, volume, default rate, lag)."""

from datetime import UTC, datetime
from statistics import median

from fastapi import APIRouter, Depends
from sqlalchemy import and_, exists, func, or_, select
from sqlalchemy.orm import Session

from app.auth import _iso
from app.db import get_db
from app.models import ChainEvent, DuplicateAttempt, IndexerState, Invoice, Listing

router = APIRouter()

# Event that proves the invoice is in its current status (M-07).
STATUS_EVENT = {
    "Registered": "InvoiceRegistered",
    "Confirmed": "InvoiceConfirmed",
    "Listed": "Listed",
    "Financed": "Funded",
    "Repaid": "Repaid",
    "Defaulted": "InvoiceDefaulted",
    "Rejected": "InvoiceRejected",
    "Cancelled": "InvoiceCancelled",
}

# M-05 lifecycle: metric key -> chain event name.
M05_EVENTS = {
    "register": "InvoiceRegistered",
    "confirm": "InvoiceConfirmed",
    "list": "Listed",
    "fund": "Funded",
    "repay": "Repaid",
}


@router.get("/metrics")
def metrics(db: Session = Depends(get_db)) -> dict:
    now = datetime.now(UTC)

    # -- M-01: every stored duplicate_attempts row was a rejected prepare, so rejected == attempts.
    attempts = db.execute(select(func.count(DuplicateAttempt.id))).scalar_one()
    m01 = {
        "attempts": attempts,
        "rejected": attempts,
        "rate": 1.0 if attempts else None,
    }

    # -- M-03: registered_at (InvoiceRegistered block) -> Funded block time.
    funded_times = db.execute(
        select(Invoice.token_id, Invoice.registered_at, ChainEvent.block_time)
        .join(ChainEvent, and_(ChainEvent.token_id == Invoice.token_id, ChainEvent.name == "Funded"))
    ).all()
    minutes = sorted((bt - ra).total_seconds() / 60 for _, ra, bt in funded_times)
    m03 = {
        "medianMinutes": median(minutes) if minutes else None,
        "samples": len(minutes),
    }

    # -- M-05: average receipt gas per event type; lifecycle is the sum of the averages.
    per_tx: dict[str, float | None] = {}
    for key, event_name in M05_EVENTS.items():
        # One entry per carrying tx; gas_used repeats across the logs of a tx, so group by it.
        gases = [
            int(g)
            for g in db.execute(
                select(func.max(ChainEvent.gas_used))
                .where(ChainEvent.name == event_name, ChainEvent.gas_used.is_not(None))
                .group_by(ChainEvent.tx_hash)
            ).scalars()
        ]
        per_tx[key] = sum(gases) / len(gases) if gases else None
    missing = any(v is None for v in per_tx.values())
    m05 = {
        "lifecycleGas": None if missing else sum(per_tx.values()),
        "perTx": per_tx,
    }

    # -- M-07: share of invoices whose current status has its proving event indexed.
    status_has_event = or_(
        *(
            and_(Invoice.status == status, exists().where(ChainEvent.token_id == Invoice.token_id, ChainEvent.name == event))
            for status, event in STATUS_EVENT.items()
        )
    )
    invoices = db.execute(select(func.count(Invoice.token_id))).scalar_one()
    with_events = db.execute(select(func.count(Invoice.token_id)).where(status_has_event)).scalar_one()
    m07 = {
        "invoices": invoices,
        "withEvents": with_events,
        "rate": (with_events / invoices) if invoices else None,
    }

    volume = db.execute(
        select(func.coalesce(func.sum(Listing.advance_cents), 0)).where(Listing.funded_at.is_not(None))
    ).scalar_one()

    defaulted = db.execute(select(func.count()).select_from(Invoice).where(Invoice.status == "Defaulted")).scalar_one()
    repaid = db.execute(select(func.count()).select_from(Invoice).where(Invoice.status == "Repaid")).scalar_one()
    default_rate = defaulted / (repaid + defaulted) if (repaid + defaulted) else None

    state = db.get(IndexerState, 1)
    indexer = {
        "lastBlock": state.last_block if state else None,
        "lastBlockTime": _iso(state.last_block_time) if state and state.last_block_time else None,
        "lagSeconds": (now - state.last_block_time).total_seconds() if state and state.last_block_time else None,
    }

    return {
        "m01": m01,
        "m03": m03,
        "m05": m05,
        "m07": m07,
        "volumeCents": int(volume),
        "defaultRate": default_rate,
        "indexer": indexer,
    }
