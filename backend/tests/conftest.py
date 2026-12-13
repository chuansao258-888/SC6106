import os
from datetime import UTC, datetime
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
os.environ["DATABASE_URL"] = (
    "postgresql+psycopg://invoicechain:invoicechain@localhost:5432/invoicechain_test"
)
# API tests drive Indexer manually; the FastAPI lifespan must not poll a real RPC.
os.environ["INDEXER_ENABLED"] = "false"
# The SIWE helpers sign with domain localhost:3000; a developer or e2e .env must
# not change what the server expects (env vars win over .env in pydantic-settings).
os.environ["FRONTEND_ORIGIN"] = "http://localhost:3000"
# A developer .env must not enable real verification signing during tests.
os.environ["VERIFIER_PRIVATE_KEY"] = ""

import pytest
from alembic.config import Config as AlembicConfig
from eth_account import Account
from eth_account.messages import encode_defunct
from siwe import (
    ISO8601Datetime,
    SiweMessage,
)
from sqlalchemy import create_engine, text

from alembic import command

ADMIN_URL = "postgresql+psycopg://invoicechain:invoicechain@localhost:5432/postgres"
TEST_DB = "invoicechain_test"


def _prepare_database() -> None:
    engine = create_engine(ADMIN_URL, isolation_level="AUTOCOMMIT")
    with engine.connect() as conn:
        exists = conn.execute(
            text("SELECT 1 FROM pg_database WHERE datname = :name"), {"name": TEST_DB}
        ).scalar()
        if not exists:
            conn.execute(text(f'CREATE DATABASE "{TEST_DB}"'))
    engine.dispose()


_prepare_database()
command.upgrade(AlembicConfig(str(BACKEND_ROOT / "alembic.ini")), "head")


class FakeChain:
    def __init__(self):
        self.admins: set[str] = set()
        self.uen_hashes: dict[str, bytes] = {}
        self.active: set[tuple[str, int]] = set()
        self.keys_active: set[bytes] = set()
        self.head = 12345

    def has_kyc_admin(self, address: str) -> bool:
        return address.lower() in self.admins

    def uen_hash_of(self, address: str) -> bytes:
        return self.uen_hashes.get(address.lower(), b"\x00" * 32)

    def is_active(self, address: str, role: int) -> bool:
        return (address.lower(), role) in self.active

    def is_key_active(self, key: bytes) -> bool:
        return key in self.keys_active

    def latest_block(self) -> int:
        return self.head


class FakeWriter:
    """Stands in for ChainWriter: records verify calls instead of sending transactions."""

    def __init__(self):
        self.available = True
        self.calls: list[tuple[str, bytes]] = []
        self.error: Exception | None = None
        self.tx_hash = "0x" + "ee" * 32

    def verify(self, account: str, uen_hash: bytes) -> str:
        if self.error is not None:
            raise self.error
        self.calls.append((account, uen_hash))
        return self.tx_hash


TABLES = (
    "participants, profiles, invoices, invoice_documents, listings, chain_events, "
    "invoice_drafts, duplicate_attempts, auth_nonces, indexer_state"
)


@pytest.fixture
def fake_chain() -> FakeChain:
    return FakeChain()


@pytest.fixture
def fake_writer() -> FakeWriter:
    return FakeWriter()


@pytest.fixture
def client(fake_chain, fake_writer):
    from fastapi.testclient import TestClient

    from app.chain import get_chain, get_writer
    from app.main import app

    app.dependency_overrides[get_chain] = lambda: fake_chain
    app.dependency_overrides[get_writer] = lambda: fake_writer
    yield TestClient(app)
    app.dependency_overrides.clear()


@pytest.fixture(autouse=True)
def clean_db():
    from app.db import engine

    yield
    with engine.begin() as conn:
        conn.execute(text(f"TRUNCATE {TABLES} RESTART IDENTITY CASCADE"))


def build_siwe_message(account, nonce: str, *, domain: str = "localhost:3000", chain_id: int | None = None) -> str:
    from app.config import get_settings

    msg = SiweMessage(
        domain=domain,
        address=account.address,
        statement="Sign in to InvoiceChain",
        uri="http://localhost:3000",
        version="1",
        chain_id=chain_id if chain_id is not None else get_settings().chain_id,
        nonce=nonce,
        issued_at=ISO8601Datetime.from_datetime(datetime.now(UTC)),
    )
    return msg.prepare_message()


def sign_siwe(message: str, account) -> str:
    return "0x" + Account.sign_message(encode_defunct(text=message), account.key).signature.hex()


def get_nonce(client, address: str) -> str:
    response = client.post("/api/v1/auth/nonce", json={"address": address})
    assert response.status_code == 200
    return response.json()["nonce"]


def sign_in(client, account, *, domain: str = "localhost:3000", chain_id: int | None = None, nonce: str | None = None):
    nonce = nonce or get_nonce(client, account.address)
    message = build_siwe_message(account, nonce, domain=domain, chain_id=chain_id)
    return client.post("/api/v1/auth/verify", json={"message": message, "signature": sign_siwe(message, account)})


def bearer(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def account():
    return Account.create()


def sign_in_as_role(client, role: str, *, admin: bool = False, fake_chain=None) -> tuple:
    """Create a wallet with an active participants row (or a chain admin) and return (account, headers)."""
    from app.db import SessionLocal
    from app.models import Participant

    acct = Account.create()
    address = acct.address.lower()
    with SessionLocal() as session:
        session.add(
            Participant(
                address=address,
                role=role if role != "admin" else "supplier",
                uen=address,
                uen_hash="0x" + address[2:].ljust(64, "0"),
                name=role.title(),
                active=True,
            )
        )
        session.commit()
    if admin and fake_chain is not None:
        fake_chain.admins.add(address)
    response = sign_in(client, acct)
    assert response.status_code == 200
    return acct, bearer(response.json()["token"])
