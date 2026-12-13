from datetime import UTC, datetime, timedelta

from eth_account import Account

from app.db import SessionLocal
from app.models import ChainEvent, Invoice, InvoiceDocument, Listing, Participant
from tests.conftest import bearer, sign_in

NOW = datetime(2026, 12, 12, 12, 0, 0, tzinfo=UTC)
PDF = b"%PDF-1.4 document\n"
DOC_HEX = "0x" + "d1" * 32


def _add_participant(session, address: str, role: str):
    session.add(
        Participant(
            address=address,
            role=role,
            uen=address,
            uen_hash="0x" + address[2:].ljust(64, "0"),
            name=role,
            active=True,
            onboarded_at=NOW - timedelta(days=30),
        )
    )


def _add_invoice(session, token, supplier, buyer, status, *, doc_hash=DOC_HEX, days_to_due=30):
    session.add(
        Invoice(
            token_id=token,
            invoice_key="0x" + f"{token:064x}",
            supplier=supplier,
            buyer=buyer,
            invoice_no=f"INV{token}",
            amount_cents=100_000,
            issue_date=(NOW - timedelta(days=5)).date(),
            # tenorDays in the API is measured from the real clock, so seed from it.
            due_date=(datetime.now(UTC) + timedelta(days=days_to_due)).date(),
            doc_hash=doc_hash,
            status=status,
            registered_at=NOW - timedelta(days=4),
            confirmed_at=NOW - timedelta(days=3) if status != "Registered" else None,
            updated_at=NOW,
        )
    )


def _add_listing(session, token, financier, *, funded=True, advance=80_000):
    session.add(
        Listing(
            token_id=token,
            advance_bps=8000,
            fee_bps=1000,
            financier=financier,
            advance_cents=advance if funded else None,
            funded_at=NOW - timedelta(days=2) if funded else None,
            repaid_at=None,
        )
    )


class World:
    """Seeded wallets and rows shared by the read-API tests."""

    def __init__(self):
        self.sup_a = Account.create()
        self.sup_b = Account.create()
        self.buy = Account.create()
        self.fin1 = Account.create()
        self.fin2 = Account.create()
        self.admin = Account.create()
        self.other = Account.create()  # onboarded nowhere -> role none

    def seed(self):
        with SessionLocal() as session:
            session.add(InvoiceDocument(doc_hash=DOC_HEX, pdf=PDF, size_bytes=len(PDF), uploaded_by=self.sup_a.address))
            _add_participant(session, self.sup_a.address.lower(), "supplier")
            _add_participant(session, self.sup_b.address.lower(), "supplier")
            _add_participant(session, self.buy.address.lower(), "buyer")
            _add_participant(session, self.fin1.address.lower(), "financier")
            _add_participant(session, self.fin2.address.lower(), "financier")
            session.flush()  # no ORM relationship() is defined, so the caller orders the inserts
            sup_a, sup_b, buy = self._a(self.sup_a), self._a(self.sup_b), self._a(self.buy)
            _add_invoice(session, 1, sup_a, buy, "Financed")
            _add_invoice(session, 2, sup_a, buy, "Listed")
            _add_invoice(session, 3, sup_b, buy, "Registered")
            session.flush()
            _add_listing(session, 1, self._a(self.fin1))
            _add_listing(session, 2, None, funded=False)
            session.commit()
        return self

    @staticmethod
    def _a(wallet) -> str:
        return wallet.address.lower()

    def headers(self, client, wallet, *, fake_chain=None, admin=False) -> dict:
        if admin:
            fake_chain.admins.add(wallet.address.lower())
        response = sign_in(client, wallet)
        assert response.status_code == 200
        return bearer(response.json()["token"])


# -- TC-A10: document party gating (PRD §3.2, TH-11) ---------------------------------


def test_TC_A10_document_endpoint_party_matrix(client, fake_chain):
    world = World().seed()
    sup_headers = world.headers(client, world.sup_a, fake_chain=fake_chain)
    buy_headers = world.headers(client, world.buy, fake_chain=fake_chain)
    fin2_headers = world.headers(client, world.fin2, fake_chain=fake_chain)
    admin_headers = world.headers(client, world.admin, fake_chain=fake_chain, admin=True)

    def doc(token, headers):
        return client.get(f"/api/v1/invoices/{token}/document", headers=headers)

    def assert_pdf(response):
        assert response.status_code == 200
        assert response.headers["content-type"] == "application/pdf"
        assert response.content == PDF

    assert_pdf(doc(1, sup_headers))  # supplier own
    assert_pdf(doc(1, buy_headers))  # named buyer
    assert_pdf(doc(1, admin_headers))  # admin
    assert doc(3, fin2_headers).status_code == 403  # unrelated financier, unlisted invoice
    assert_pdf(doc(2, fin2_headers))  # any financier may view a Listed invoice
    assert_pdf(doc(1, world.headers(client, world.fin1, fake_chain=fake_chain)))  # the funding financier

    other_sup_headers = world.headers(client, world.sup_b, fake_chain=fake_chain)
    assert doc(1, other_sup_headers).status_code == 403  # another supplier
    assert doc(99, sup_headers).status_code == 404  # unknown invoice

    # 404 when the document row is missing (scripted invoice with no uploaded PDF).
    with SessionLocal() as session:
        _add_invoice(session, 4, world._a(world.sup_a), world._a(world.buy), "Registered", doc_hash="0x" + "ee" * 32)
        session.commit()
    assert doc(4, sup_headers).status_code == 404

    # TC-A25: an invoice registered without a document answers 404 NO_DOCUMENT.
    with SessionLocal() as session:
        _add_invoice(session, 5, world._a(world.sup_a), world._a(world.buy), "Registered", doc_hash="0x" + "00" * 32)
        session.commit()
    response = doc(5, sup_headers)
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "NO_DOCUMENT"

    response = client.get("/api/v1/invoices/1/document")  # JWT required
    assert response.status_code == 401


# -- TC-A19 list endpoints scope by role ---------------------------------------------


def test_TC_A19_invoices_list_scopes_by_role(client, fake_chain):
    world = World().seed()
    sup = world.headers(client, world.sup_a, fake_chain=fake_chain)
    buy = world.headers(client, world.buy, fake_chain=fake_chain)
    fin1 = world.headers(client, world.fin1, fake_chain=fake_chain)
    admin = world.headers(client, world.admin, fake_chain=fake_chain, admin=True)
    none_account = world.other  # no participant row -> role none
    none = world.headers(client, none_account, fake_chain=fake_chain)

    def tokens(response):
        assert response.status_code == 200
        body = response.json()
        return [i["tokenId"] for i in body["items"]], body

    seen, body = tokens(client.get("/api/v1/invoices", headers=sup))
    assert seen == [2, 1]  # newest token first
    assert body["page"] == 1 and body["pageSize"] == 20 and body["total"] == 2
    assert all(i["supplier"] == world.sup_a.address.lower() for i in body["items"])
    assert body["items"][0]["tokenId"] == 2 and body["items"][0]["listing"]["advanceCents"] is None
    assert body["items"][1]["listing"]["financier"] == world.fin1.address.lower()
    assert body["items"][1]["amountCents"] == 100_000

    seen, _ = tokens(client.get("/api/v1/invoices", headers=buy))
    assert seen == [3, 2, 1]
    seen, _ = tokens(client.get("/api/v1/invoices", headers=fin1))
    assert seen == [1]  # only invoices this financier funded
    seen, _ = tokens(client.get("/api/v1/invoices", headers=admin))
    assert seen == [3, 2, 1]

    assert client.get("/api/v1/invoices", headers=none).status_code == 403
    # A non-admin may not view as another role.
    assert client.get("/api/v1/invoices?role=buyer", headers=sup).status_code == 403
    # Admin may pass any role.
    seen, _ = tokens(client.get("/api/v1/invoices?role=supplier", headers=admin))
    assert seen == [3, 2, 1]
    seen, _ = tokens(client.get("/api/v1/invoices?status=Listed", headers=admin))
    assert seen == [2]


def test_MR_B04_multi_role_wallet_selects_held_invoice_roles(client, fake_chain):
    world = World().seed()
    address = world.sup_a.address.lower()
    with SessionLocal() as session:
        _add_participant(session, address, "buyer")
        session.flush()
        _add_invoice(session, 4, world.sup_b.address.lower(), address, "Registered")
        session.commit()
    headers = world.headers(client, world.sup_a, fake_chain=fake_chain)

    missing_view = client.get("/api/v1/invoices", headers=headers)
    assert missing_view.status_code == 422
    supplier = client.get("/api/v1/invoices?role=supplier", headers=headers)
    buyer = client.get("/api/v1/invoices?role=buyer", headers=headers)
    assert supplier.status_code == 200 and [row["tokenId"] for row in supplier.json()["items"]] == [2, 1]
    assert buyer.status_code == 200 and [row["tokenId"] for row in buyer.json()["items"]] == [4]
    forbidden = client.get("/api/v1/invoices?role=financier", headers=headers)
    assert forbidden.status_code == 403


def test_TC_A19_invoice_detail_has_risk_only_with_listing(client, fake_chain):
    world = World().seed()
    sup = world.headers(client, world.sup_a, fake_chain=fake_chain)

    response = client.get("/api/v1/invoices/1", headers=sup)
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "Financed"
    assert body["listing"]["advanceBps"] == 8000
    assert body["risk"] is not None
    assert {"score", "grade", "rules", "limitedHistory"} <= set(body["risk"])

    body = client.get("/api/v1/invoices/3", headers=sup).json()
    assert body["listing"] is None and body["risk"] is None

    assert client.get("/api/v1/invoices/999", headers=sup).status_code == 404


def test_TC_A19_events_timeline_is_public_and_ordered(client, fake_chain):
    World().seed()
    with SessionLocal() as session:
        for i, (name, block) in enumerate((("InvoiceRegistered", 10), ("Listed", 11), ("Funded", 12))):
            session.add(
                ChainEvent(
                    tx_hash="0x" + f"{i:064x}",
                    log_index=0,
                    block_number=block,
                    block_time=NOW + timedelta(seconds=block),
                    contract="InvoiceRegistry" if name.startswith("Invoice") else "FinancingPool",
                    name=name,
                    token_id=1,
                    args={"id": "1"},
                    gas_used=100 + i,
                )
            )
        session.commit()

    response = client.get("/api/v1/invoices/1/events")  # public, no JWT
    assert response.status_code == 200
    events = response.json()
    assert [e["name"] for e in events] == ["InvoiceRegistered", "Listed", "Funded"]
    assert events[0]["blockNumber"] == 10
    assert events[0]["blockTime"].startswith("2026-12-12T12:00:10Z")
    assert events[0]["args"] == {"id": "1"}
    assert events[0]["txHash"] == "0x" + "0" * 64

    assert client.get("/api/v1/invoices/99/events").status_code == 404


def test_TC_A19_listings_marketplace_for_financier_and_admin(client, fake_chain):
    world = World().seed()
    fin = world.headers(client, world.fin1, fake_chain=fake_chain)
    admin = world.headers(client, world.admin, fake_chain=fake_chain, admin=True)
    sup = world.headers(client, world.sup_a, fake_chain=fake_chain)

    assert client.get("/api/v1/listings", headers=sup).status_code == 403
    assert client.get("/api/v1/listings").status_code == 401

    for headers in (fin, admin):
        response = client.get("/api/v1/listings?status=open", headers=headers)
        assert response.status_code == 200
        items = response.json()
        assert [i["tokenId"] for i in items] == [2]
        item = items[0]
        assert item["listing"]["advanceBps"] == 8000 and item["listing"]["feeBps"] == 1000
        assert item["status"] == "Listed"
        assert item["tenorDays"] == 30
        assert item["amountCents"] == 100_000
        assert item["risk"]["grade"] in ("A", "B", "C")
        assert set(item["risk"]) == {"score", "grade", "rules", "limitedHistory"}
