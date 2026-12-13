import hashlib
from datetime import UTC, datetime, timedelta

from eth_account import Account
from sqlalchemy import select

from app import hashing
from app.db import SessionLocal
from app.models import DuplicateAttempt, InvoiceDocument, InvoiceDraft
from tests.conftest import sign_in_as_role

PDF = b"%PDF-1.4\n% test invoice\n"


def _form(*, buyer: str, invoice_no: str = "inv-0007", amount: int = 100_000):
    today = datetime.now(UTC).date()
    return {
        "invoiceNo": invoice_no,
        "buyer": buyer,
        "amountCents": str(amount),
        "issueDate": today.isoformat(),
        "dueDate": (today + timedelta(days=30)).isoformat(),
    }


def _prepare(client, headers, *, buyer, pdf_bytes=PDF, content_type="application/pdf", **overrides):
    form = _form(buyer=buyer, **overrides)
    return client.post(
        "/api/v1/invoices/prepare",
        headers=headers,
        files={"pdf": ("invoice.pdf", pdf_bytes, content_type)},
        data=form,
    )


# -- TC-A03: PDF gate (SR-09, TH-12) ------------------------------------------------


def test_TC_A03_non_pdf_content_type_is_422_invalid_pdf(client, fake_chain):
    _, headers = sign_in_as_role(client, "supplier")
    buyer = Account.create().address
    fake_chain.active.add((buyer.lower(), 2))
    response = _prepare(client, headers, buyer=buyer, content_type="image/png")
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "INVALID_PDF"


def test_TC_A03_realistic_mime_with_non_pdf_magic_is_422_invalid_pdf(client, fake_chain):
    _, headers = sign_in_as_role(client, "supplier")
    buyer = Account.create().address
    fake_chain.active.add((buyer.lower(), 2))
    response = _prepare(client, headers, buyer=buyer, pdf_bytes=b"\xff\xd8\xff\xe0 not a pdf")
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "INVALID_PDF"


def test_TC_A03_fake_pdf_bytes_with_wrong_mime_is_422_invalid_pdf(client, fake_chain):
    _, headers = sign_in_as_role(client, "supplier")
    buyer = Account.create().address
    fake_chain.active.add((buyer.lower(), 2))
    response = _prepare(client, headers, buyer=buyer, content_type="text/plain")
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "INVALID_PDF"


def test_TC_A03_oversized_pdf_is_422_invalid_pdf(client, fake_chain):
    _, headers = sign_in_as_role(client, "supplier")
    buyer = Account.create().address
    fake_chain.active.add((buyer.lower(), 2))
    big = PDF + b"x" * (5 * 1024 * 1024)
    response = _prepare(client, headers, buyer=buyer, pdf_bytes=big)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "INVALID_PDF"


def test_TC_A03_bad_fields_are_422_invalid_fields(client, fake_chain):
    _, headers = sign_in_as_role(client, "supplier")
    buyer = Account.create().address
    fake_chain.active.add((buyer.lower(), 2))
    assert _prepare(client, headers, buyer=buyer, amount=0).status_code == 422
    assert _prepare(client, headers, buyer="0xnotanaddress").json()["error"]["code"] == "INVALID_FIELDS"
    tomorrow = (datetime.now(UTC).date() + timedelta(days=1)).isoformat()
    response = client.post(
        "/api/v1/invoices/prepare",
        headers=headers,
        files={"pdf": ("invoice.pdf", PDF, "application/pdf")},
        data={**_form(buyer=buyer), "issueDate": tomorrow},
    )
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "INVALID_FIELDS"


# -- TC-A04: active key on chain ----------------------------------------------------


def test_TC_A04_active_key_is_409_and_logs_one_attempt(client, fake_chain):
    supplier, headers = sign_in_as_role(client, "supplier")
    buyer = Account.create().address
    fake_chain.active.add((buyer.lower(), 2))
    fake_chain.uen_hashes[supplier.address.lower()] = hashing.uen_hash("SUPPLIER-UEN")
    fake_chain.uen_hashes[buyer.lower()] = hashing.uen_hash("BUYER-UEN")
    key = hashing.invoice_key(
        fake_chain.uen_hashes[supplier.address.lower()],
        fake_chain.uen_hashes[buyer.lower()],
        hashing.invoice_no_hash("inv-0007"),
    )
    fake_chain.keys_active.add(key)

    response = _prepare(client, headers, buyer=buyer)
    assert response.status_code == 409
    body = response.json()["error"]
    assert body["code"] == "DUPLICATE_INVOICE"
    assert body["details"]["invoiceKey"] == "0x" + key.hex()

    with SessionLocal() as session:
        attempts = session.execute(
            select(DuplicateAttempt).where(DuplicateAttempt.supplier == supplier.address.lower())
        ).scalars().all()
    assert len(attempts) == 1
    assert attempts[0].source == "prepare"
    assert attempts[0].invoice_key == "0x" + key.hex()


# -- TC-A16: hashes match hashing.py, draft upserted per (supplier, key) -------------


SUPPLIER_UEN = " 201912345a "
BUYER_UEN = "T09LL0001B"
SUPPLIER_UEN_HASH = "0x1c24c66bdb968f9c551b0fa00c130758fa58d89c49849cb4dde554efa27ace12"
BUYER_UEN_HASH = "0x27d3d24e2f287419aa18f9403613ca5dc29165975a109a087883b25366b30142"
INVOICE_KEY = "0x5c78df1e963f0f4da11afae980bc37b3f2225c5b6af113aef2a27922e364ceee"


def _seed_kyc(fake_chain, supplier_address: str, buyer_address: str):
    fake_chain.uen_hashes[supplier_address.lower()] = hashing.uen_hash(SUPPLIER_UEN)
    fake_chain.uen_hashes[buyer_address.lower()] = hashing.uen_hash(BUYER_UEN)
    fake_chain.active.add((buyer_address.lower(), 2))


def test_TC_A16_returned_hashes_match_shared_vector(client, fake_chain):
    supplier, headers = sign_in_as_role(client, "supplier")
    buyer = Account.create().address
    _seed_kyc(fake_chain, supplier.address, buyer)

    response = _prepare(client, headers, buyer=buyer)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["invoiceKey"] == INVOICE_KEY
    assert body["invoiceNoHash"] == "0x" + hashing.invoice_no_hash("inv-0007").hex()
    assert body["docHash"] == "0x" + hashlib.sha256(PDF).hexdigest()
    assert body["draftId"] >= 1


def test_TC_A16_preparing_twice_keeps_one_draft(client, fake_chain):
    supplier, headers = sign_in_as_role(client, "supplier")
    buyer = Account.create().address
    _seed_kyc(fake_chain, supplier.address, buyer)

    first = _prepare(client, headers, buyer=buyer).json()
    second = _prepare(client, headers, buyer=buyer).json()
    assert first["draftId"] == second["draftId"]
    with SessionLocal() as session:
        drafts = session.execute(select(InvoiceDraft)).scalars().all()
    assert len(drafts) == 1
    assert drafts[0].fields["invoiceNo"] == "inv-0007"


def test_TC_A16_draft_keeps_display_invoice_number_while_hashing_canonical_form(client, fake_chain):
    supplier, headers = sign_in_as_role(client, "supplier")
    buyer = Account.create().address
    _seed_kyc(fake_chain, supplier.address, buyer)

    response = _prepare(client, headers, buyer=buyer, invoice_no=" E03-0001 ")
    assert response.status_code == 200, response.text
    assert response.json()["invoiceNoHash"] == "0x" + hashing.invoice_no_hash("E03-0001").hex()

    with SessionLocal() as session:
        draft = session.execute(select(InvoiceDraft)).scalar_one()
    assert draft.fields["invoiceNo"] == "E03-0001"


def test_TC_A16_inactive_buyer_is_422_invalid_fields(client, fake_chain):
    supplier, headers = sign_in_as_role(client, "supplier")
    buyer = Account.create().address
    fake_chain.uen_hashes[supplier.address.lower()] = hashing.uen_hash(SUPPLIER_UEN)
    fake_chain.uen_hashes[buyer.lower()] = hashing.uen_hash(BUYER_UEN)
    # buyer is onboarded but suspended -> not an active Buyer (role id 2).
    fake_chain.active.add((buyer.lower(), 3))

    response = _prepare(client, headers, buyer=buyer)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "INVALID_FIELDS"
    assert "active buyer" in response.json()["error"]["message"]


def test_TC_A03_supplier_role_required(client, fake_chain):
    _, headers = sign_in_as_role(client, "buyer")
    response = _prepare(client, headers, buyer=Account.create().address)
    assert response.status_code == 403


def test_TC_A25_prepare_without_a_document_uses_a_zero_doc_hash(client, fake_chain):
    supplier, headers = sign_in_as_role(client, "supplier")
    buyer = Account.create().address
    fake_chain.active.add((buyer.lower(), 2))
    fake_chain.uen_hashes[supplier.address.lower()] = hashing.uen_hash("SUPPLIER-UEN")
    fake_chain.uen_hashes[buyer.lower()] = hashing.uen_hash("BUYER-UEN")

    response = client.post("/api/v1/invoices/prepare", headers=headers, data=_form(buyer=buyer))
    assert response.status_code == 200, response.text
    assert response.json()["docHash"] == "0x" + "00" * 32
    with SessionLocal() as session:
        assert session.execute(select(InvoiceDocument)).scalars().all() == []
