"""TC-A12: /metrics values equal hand-computed fixtures."""

from datetime import UTC, datetime, timedelta

from eth_account import Account

from app.db import SessionLocal
from app.models import (
    ChainEvent,
    DuplicateAttempt,
    IndexerState,
    Invoice,
    Listing,
    Participant,
)

T0 = datetime(2026, 12, 10, 9, 0, 0, tzinfo=UTC)


def _event(session, tx, log, block, name, contract, token, gas, at):
    session.add(
        ChainEvent(
            tx_hash=tx,
            log_index=log,
            block_number=block,
            block_time=at,
            contract=contract,
            name=name,
            token_id=token,
            args={},
            gas_used=gas,
        )
    )


def test_TC_A12_metrics_match_hand_computed_fixtures(client):
    sup = Account.create().address.lower()
    buy = Account.create().address.lower()
    with SessionLocal() as session:
        for address, role in ((sup, "supplier"), (buy, "buyer")):
            session.add(
                Participant(address=address, role=role, uen=address, uen_hash="0x" + address[2:].ljust(64, "0"),
                            name="n", active=True, onboarded_at=T0)
            )
        session.flush()  # no ORM relationship() is defined, so the caller orders the inserts
        statuses = {1: "Repaid", 2: "Repaid", 3: "Defaulted", 4: "Registered", 5: "Confirmed", 6: "Rejected"}
        registered = {1: T0, 2: T0 + timedelta(hours=1), 3: T0 + timedelta(hours=2),
                      4: T0, 5: T0, 6: T0}
        for token, status in statuses.items():
            session.add(
                Invoice(token_id=token, invoice_key="0x" + f"{token:064x}", supplier=sup, buyer=buy,
                        invoice_no=f"INV{token}", amount_cents=100_000,
                        issue_date=T0.date(), due_date=(T0 + timedelta(days=30)).date(),
                        doc_hash="0x" + f"{token:064d}", status=status,
                        registered_at=registered[token], updated_at=T0)
            )
        session.flush()  # invoices must exist before their listings (no relationship() defined)
        for token, advance in ((1, 100), (2, 200), (3, 300)):
            session.add(Listing(token_id=token, advance_bps=8000, fee_bps=1000, financier=buy,
                                advance_cents=advance, funded_at=T0 + timedelta(hours=3), repaid_at=None))
        for _ in range(2):
            session.add(DuplicateAttempt(invoice_key="0x" + "ab" * 32, supplier=sup, source="prepare", at=T0))

        # M-03 funded -> (10, 20, 60) minutes after registered_at.
        _event(session, "0x" + "f1" * 32, 0, 10, "Funded", "FinancingPool", 1, 400, T0 + timedelta(minutes=10))
        _event(session, "0x" + "f2" * 32, 0, 11, "Funded", "FinancingPool", 2, 600, registered[2] + timedelta(minutes=20))
        _event(session, "0x" + "f3" * 32, 0, 12, "Funded", "FinancingPool", 3, 500, registered[3] + timedelta(minutes=60))
        # M-05 averages: register (100+300)/2=200, confirm 50, list 1000, fund 500, repay (700+900)/2=800.
        _event(session, "0x" + "r1" * 32, 0, 5, "InvoiceRegistered", "InvoiceRegistry", 4, 100, T0)
        _event(session, "0x" + "r2" * 32, 0, 5, "InvoiceRegistered", "InvoiceRegistry", 6, 300, T0)
        _event(session, "0x" + "c1" * 32, 0, 6, "InvoiceConfirmed", "InvoiceRegistry", 5, 50, T0)
        _event(session, "0x" + "l1" * 32, 0, 7, "Listed", "FinancingPool", 5, 1000, T0)
        # M-07: proving events for invoices 1, 2, 3, 4, 5; invoice 6 (Rejected) has none.
        _event(session, "0x" + "p1" * 32, 0, 13, "Repaid", "FinancingPool", 1, 700, T0)
        _event(session, "0x" + "p2" * 32, 0, 14, "Repaid", "FinancingPool", 2, 900, T0)
        _event(session, "0x" + "d1" * 32, 0, 15, "InvoiceDefaulted", "InvoiceRegistry", 3, 80, T0)
        session.add(IndexerState(id=1, last_block=1234, last_block_time=datetime.now(UTC) - timedelta(seconds=45)))
        session.commit()

    response = client.get("/api/v1/metrics")
    assert response.status_code == 200
    body = response.json()

    assert body["m01"] == {"attempts": 2, "rejected": 2, "rate": 1.0}
    assert body["m03"] == {"medianMinutes": 20.0, "samples": 3}
    assert body["m05"]["perTx"] == {"register": 200.0, "confirm": 50.0, "list": 1000.0, "fund": 500.0, "repay": 800.0}
    assert body["m05"]["lifecycleGas"] == 2550.0
    assert body["m07"] == {"invoices": 6, "withEvents": 5, "rate": 5 / 6}
    assert body["volumeCents"] == 600
    assert body["defaultRate"] == 1 / 3
    assert body["indexer"]["lastBlock"] == 1234
    assert 40 <= body["indexer"]["lagSeconds"] <= 50


def test_TC_A12_metrics_are_null_safe_when_empty(client):
    body = client.get("/api/v1/metrics").json()
    assert body["m01"] == {"attempts": 0, "rejected": 0, "rate": None}
    assert body["m03"] == {"medianMinutes": None, "samples": 0}
    assert body["m05"]["lifecycleGas"] is None
    assert all(v is None for v in body["m05"]["perTx"].values())
    assert body["m07"] == {"invoices": 0, "withEvents": 0, "rate": None}
    assert body["volumeCents"] == 0
    assert body["defaultRate"] is None
    assert body["indexer"] == {"lastBlock": None, "lastBlockTime": None, "lagSeconds": None}
