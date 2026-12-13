import json
import sys
from datetime import UTC, datetime

import pytest
from eth_abi import encode as abi_encode
from eth_account import Account
from eth_utils import keccak
from sqlalchemy import select, text

from app import hashing
from app.config import Settings
from app.db import SessionLocal
from app.indexer import ABI_DIR, Indexer
from app.models import (
    ChainEvent,
    IndexerState,
    Invoice,
    InvoiceDraft,
    Listing,
    Participant,
    Profile,
)

BASE_TS = 1_735_700_000
ADDRESS_NAMES = ("ParticipantRegistry", "InvoiceRegistry", "FinancingPool")
ADDR = {name: "0x" + f"{i + 11:02x}" * 20 for i, name in enumerate(ADDRESS_NAMES)}

SUP = Account.create().address.lower()
BUY = Account.create().address.lower()
FIN = Account.create().address.lower()


def _pad(value: str | bytes | int, type_name: str) -> bytes:
    if type_name == "address":
        return bytes(12) + bytes.fromhex(value[2:])
    if type_name in ("bytes32",):
        return value if isinstance(value, bytes) else bytes.fromhex(value[2:])
    return int(value).to_bytes(32, "big")


def make_log(contract: str, event: str, *, block: int, log_index: int, tx: bytes, **args) -> dict:
    abi = json.loads((ABI_DIR / f"{contract}.json").read_text(encoding="utf-8"))
    entry = next(e for e in abi if e.get("type") == "event" and e["name"] == event)
    signature = event + "(" + ",".join(i["type"] for i in entry["inputs"]) + ")"
    topics = [keccak(text=signature)]
    plain = []
    for inp in entry["inputs"]:
        if inp["indexed"]:
            topics.append(_pad(args[inp["name"]], inp["type"]))
        else:
            plain.append(args[inp["name"]])
    data = abi_encode([i["type"] for i in entry["inputs"] if not i["indexed"]], plain) if plain else b""
    return {
        "address": ADDR[contract],
        "topics": topics,
        "data": data,
        "blockNumber": block,
        "logIndex": log_index,
        "transactionHash": tx,
    }


class FakeEth:
    def __init__(self, logs, head: int, receipts: dict[bytes, int]):
        self._logs = logs
        self.head = head
        self._receipts = {("0x" + k.hex()): v for k, v in receipts.items()}
        self.block_calls: list[int] = []
        self.receipt_calls: list[str] = []

    @property
    def block_number(self) -> int:
        return self.head

    def get_logs(self, flt):
        addrs = set(flt["address"])
        return [
            log
            for log in self._logs
            if flt["fromBlock"] <= log["blockNumber"] <= flt["toBlock"] and log["address"] in addrs
        ]

    def get_block(self, number: int) -> dict:
        self.block_calls.append(number)
        return {"timestamp": BASE_TS + int(number) * 12}

    def get_transaction_receipt(self, tx_hash: str) -> dict:
        self.receipt_calls.append(tx_hash)
        return {"gasUsed": self._receipts[tx_hash]}


class FakeW3:
    def __init__(self, logs, head: int, receipts: dict[bytes, int]):
        self.eth = FakeEth(logs, head, receipts)


def make_settings(**overrides) -> Settings:
    return Settings(
        _env_file=None,
        rpc_url="http://unused",
        contract_addresses=dict(ADDR),
        start_block=0,
        confirmations=0,
        indexer_batch_blocks=1000,
        **overrides,
    )


def full_lifecycle_logs():
    tx1, tx2, tx3, tx4 = (bytes([i]) * 32 for i in (1, 2, 3, 4))
    hash_s = hashing.uen_hash("SUPPLIER-UEN")
    hash_b = hashing.uen_hash("BUYER-UEN")
    hash_f = hashing.uen_hash("FIN-UEN")
    key = hashing.invoice_key(hash_s, hash_b, hashing.invoice_no_hash("INV1"))
    doc = hashing.doc_hash(b"%PDF-1.4 x")
    issue = BASE_TS - 86_400
    due = BASE_TS + 30 * 86_400
    logs = [
        make_log("ParticipantRegistry", "ParticipantOnboarded", block=1, log_index=0, tx=tx1,
                 account=SUP, role=1, uenHash=hash_s),
        make_log("ParticipantRegistry", "ParticipantOnboarded", block=1, log_index=1, tx=tx1,
                 account=BUY, role=2, uenHash=hash_b),
        make_log("ParticipantRegistry", "ParticipantOnboarded", block=1, log_index=2, tx=tx1,
                 account=FIN, role=3, uenHash=hash_f),
        make_log("InvoiceRegistry", "InvoiceRegistered", block=1, log_index=3, tx=tx1,
                 id=7, key=key, supplier=SUP, buyer=BUY, amount=100_000,
                 issueDate=issue, dueDate=due, docHash=doc),
        # Unknown topic from a watched address must still be stored (name "Unknown").
        {"address": ADDR["InvoiceRegistry"], "topics": [bytes([9]) * 32], "data": b"\x01\x02",
         "blockNumber": 1, "logIndex": 4, "transactionHash": tx1},
        make_log("InvoiceRegistry", "InvoiceConfirmed", block=2, log_index=0, tx=tx2, id=7),
        make_log("FinancingPool", "Listed", block=3, log_index=0, tx=tx3, id=7, advanceBps=8000, feeBps=1000),
        make_log("InvoiceRegistry", "InvoiceStatusChanged", block=3, log_index=1, tx=tx3, id=7, prev=2, next=3),
        make_log("FinancingPool", "Funded", block=3, log_index=2, tx=tx3, id=7, financier=FIN, advance=80_000),
        make_log("InvoiceRegistry", "InvoiceStatusChanged", block=3, log_index=3, tx=tx3, id=7, prev=3, next=4),
        make_log("FinancingPool", "Repaid", block=4, log_index=0, tx=tx4, id=7, payer=FIN,
                 financierShare=88_000, supplierRemainder=12_000),
        make_log("InvoiceRegistry", "InvoiceStatusChanged", block=4, log_index=1, tx=tx4, id=7, prev=4, next=5),
    ]
    receipts = {tx1: 120_000, tx2: 45_000, tx3: 210_000, tx4: 160_000}
    return logs, receipts, key, doc


def snapshot() -> dict:
    with SessionLocal() as session:
        out = {}
        for table in ("participants", "invoices", "listings", "chain_events", "indexer_state", "invoice_drafts"):

            rows = session.execute(text(f"SELECT * FROM {table} ORDER BY 1, 2")).all()
            out[table] = [tuple(str(v) for v in row) for row in rows]
        return out


def test_TC_A09_replay_of_same_batch_is_idempotent(client, fake_chain):
    logs, receipts, _, _ = full_lifecycle_logs()
    indexer = Indexer(settings=make_settings(), session_factory=SessionLocal, w3=FakeW3(logs, head=4, receipts=receipts))
    assert indexer.run_once() == len(logs)
    first = snapshot()

    # Feed the same decoded batch again (simulate a re-run over the same range).
    with SessionLocal() as session:
        session.execute(text("DELETE FROM indexer_state"))
        session.commit()
    assert indexer.run_once() == len(logs)
    assert snapshot() == first


def test_TC_A09_lifecycle_projects_repaid_with_listing_timestamps(client, fake_chain):
    logs, receipts, key, doc = full_lifecycle_logs()
    with SessionLocal() as session:
        session.add(InvoiceDraft(invoice_key="0x" + key.hex(), doc_hash="0x" + doc.hex(),
                                 fields={"invoiceNo": "INV7"}, supplier=SUP))
        session.commit()

    indexer = Indexer(settings=make_settings(), session_factory=SessionLocal, w3=FakeW3(logs, head=4, receipts=receipts))
    indexer.run_once()

    with SessionLocal() as session:
        invoice = session.get(Invoice, 7)
        assert invoice is not None
        assert invoice.status == "Repaid"
        assert invoice.invoice_no == "INV7"  # from the matching (supplier, key) draft
        assert invoice.invoice_key == "0x" + key.hex()
        assert invoice.doc_hash == "0x" + doc.hex()
        assert invoice.amount_cents == 100_000
        assert invoice.issue_date == datetime.fromtimestamp(BASE_TS - 86_400, UTC).date()
        assert invoice.registered_at == datetime.fromtimestamp(BASE_TS + 12, UTC)
        assert invoice.confirmed_at == datetime.fromtimestamp(BASE_TS + 24, UTC)
        assert invoice.updated_at == datetime.fromtimestamp(BASE_TS + 48, UTC)

        listing = session.get(Listing, 7)
        assert listing.advance_bps == 8000 and listing.fee_bps == 1000
        assert listing.financier == FIN
        assert listing.advance_cents == 80_000
        assert listing.funded_at == datetime.fromtimestamp(BASE_TS + 36, UTC)
        assert listing.repaid_at == datetime.fromtimestamp(BASE_TS + 48, UTC)

        participants = session.execute(select(Participant)).scalars().all()
        assert {(p.address, p.role): (p.active, p.onboarded_at) for p in participants} == {
            (SUP, "supplier"): (True, datetime.fromtimestamp(BASE_TS + 12, UTC)),
            (BUY, "buyer"): (True, datetime.fromtimestamp(BASE_TS + 12, UTC)),
            (FIN, "financier"): (True, datetime.fromtimestamp(BASE_TS + 12, UTC)),
        }
        assert all(p.uen is None and p.name is None for p in participants)  # scripted onboarding

        events = session.execute(
            select(ChainEvent).order_by(ChainEvent.block_number, ChainEvent.log_index)
        ).scalars().all()
        assert len(events) == len(logs)
        assert {e.name for e in events} & {"InvoiceRegistered", "Listed", "Funded", "Repaid"}
        unknown = [e for e in events if e.name == "Unknown"]
        assert unknown[0].args == {"data": "0x0102"}
        by_tx = {"0x" + tx.hex(): gas for tx, gas in receipts.items()}
        assert all(e.gas_used == by_tx[e.tx_hash] for e in events)

        state = session.get(IndexerState, 1)
        assert state.last_block == 4
        assert state.last_block_time == datetime.fromtimestamp(BASE_TS + 4 * 12, UTC)


def test_MR_B05_onboards_and_suspends_each_role_row(client, fake_chain):
    tx = bytes([8]) * 32
    shared = "0x" + "ab" * 20
    uen_hash = hashing.uen_hash("SAME")
    logs = [
        make_log("ParticipantRegistry", "ParticipantOnboarded", block=1, log_index=0, tx=tx,
                 account=shared, role=1, uenHash=uen_hash),
        make_log("ParticipantRegistry", "ParticipantOnboarded", block=1, log_index=1, tx=tx,
                 account=shared, role=2, uenHash=uen_hash),
        make_log("ParticipantRegistry", "ParticipantStatusChanged", block=2, log_index=0, tx=bytes([9]) * 32,
                 account=shared, active=False),
    ]
    indexer = Indexer(settings=make_settings(), session_factory=SessionLocal,
                      w3=FakeW3(logs, head=2, receipts={tx: 10, bytes([9]) * 32: 11}))
    indexer.run_once()
    with SessionLocal() as session:
        rows = session.execute(select(Participant).where(Participant.address == shared)).scalars().all()
        assert {row.role: row.active for row in rows} == {"supplier": False, "buyer": False}


def test_TC_A09_delisted_removes_listing_and_replay_converges(client, fake_chain):
    tx1, tx2 = bytes([5]) * 32, bytes([6]) * 32
    hash_s = hashing.uen_hash("S")
    hash_b = hashing.uen_hash("B")
    key = hashing.invoice_key(hash_s, hash_b, hashing.invoice_no_hash("INV9"))
    logs = [
        make_log("ParticipantRegistry", "ParticipantOnboarded", block=1, log_index=0, tx=tx1, account=SUP, role=1, uenHash=hash_s),
        make_log("ParticipantRegistry", "ParticipantOnboarded", block=1, log_index=1, tx=tx1, account=BUY, role=2, uenHash=hash_b),
        make_log("InvoiceRegistry", "InvoiceRegistered", block=1, log_index=2, tx=tx1, id=9, key=key,
                 supplier=SUP, buyer=BUY, amount=5000, issueDate=BASE_TS, dueDate=BASE_TS + 86_400 * 10,
                 docHash=hashing.doc_hash(b"x")),
        make_log("InvoiceRegistry", "InvoiceConfirmed", block=1, log_index=3, tx=tx1, id=9),
        make_log("FinancingPool", "Listed", block=2, log_index=0, tx=tx2, id=9, advanceBps=7000, feeBps=500),
        make_log("FinancingPool", "Delisted", block=2, log_index=1, tx=tx2, id=9),
    ]
    receipts = {tx1: 1, tx2: 2}
    indexer = Indexer(settings=make_settings(), session_factory=SessionLocal, w3=FakeW3(logs, head=2, receipts=receipts))
    indexer.run_once()
    with SessionLocal() as session:
        assert session.get(Listing, 9) is None
        assert session.get(Invoice, 9).status == "Confirmed"
    first = snapshot()
    with SessionLocal() as session:
        session.execute(text("DELETE FROM indexer_state"))
        session.commit()
    indexer.run_once()
    assert snapshot() == first


def test_TC_A09_status_only_changes_without_invoice_row_do_not_crash(client, fake_chain):
    tx = bytes([7]) * 32
    logs = [make_log("InvoiceRegistry", "InvoiceConfirmed", block=1, log_index=0, tx=tx, id=999)]
    indexer = Indexer(settings=make_settings(), session_factory=SessionLocal, w3=FakeW3(logs, head=1, receipts={tx: 10}))
    indexer.run_once()
    with SessionLocal() as session:
        assert session.get(Invoice, 999) is None
        assert session.execute(select(ChainEvent)).scalars().all()


@pytest.fixture
def registry_abi(tmp_path, monkeypatch):
    """ABI dir that is guaranteed to carry ParticipantVerified, whichever ABI export is checked in."""
    for source in ABI_DIR.glob("*.json"):
        (tmp_path / source.name).write_text(source.read_text(encoding="utf-8"), encoding="utf-8")
    path = tmp_path / "ParticipantRegistry.json"
    abi = json.loads(path.read_text(encoding="utf-8"))
    if not any(e.get("type") == "event" and e["name"] == "ParticipantVerified" for e in abi):
        abi.append(
            {
                "type": "event",
                "name": "ParticipantVerified",
                "anonymous": False,
                "inputs": [
                    {"name": "account", "type": "address", "indexed": True, "internalType": "address"},
                    {"name": "uenHash", "type": "bytes32", "indexed": False, "internalType": "bytes32"},
                ],
            }
        )
        path.write_text(json.dumps(abi), encoding="utf-8")
    monkeypatch.setattr("app.indexer.ABI_DIR", tmp_path)
    monkeypatch.setattr(sys.modules[__name__], "ABI_DIR", tmp_path)


def _index(logs, head, receipts):
    Indexer(settings=make_settings(), session_factory=SessionLocal, w3=FakeW3(logs, head=head, receipts=receipts)).run_once()


def test_SS_B05_verified_then_two_roles_carry_profile_name_and_uen(client, registry_abi):
    wallet = "0x" + "cd" * 20
    uen_hash = hashing.uen_hash("201912345A")
    with SessionLocal() as session:
        session.add(Profile(address=wallet, kind="company", name="Acme Pte Ltd", uen="201912345A",
                            uen_hash="0x" + uen_hash.hex()))
        session.commit()
    tx1, tx2, tx3 = (bytes([i]) * 32 for i in (21, 22, 23))
    logs = [
        make_log("ParticipantRegistry", "ParticipantVerified", block=1, log_index=0, tx=tx1,
                 account=wallet, uenHash=uen_hash),
        make_log("ParticipantRegistry", "ParticipantOnboarded", block=2, log_index=0, tx=tx2,
                 account=wallet, role=1, uenHash=uen_hash),
        make_log("ParticipantRegistry", "ParticipantOnboarded", block=3, log_index=0, tx=tx3,
                 account=wallet, role=2, uenHash=uen_hash),
    ]
    _index(logs, 3, {tx1: 1, tx2: 2, tx3: 3})
    with SessionLocal() as session:
        profile = session.get(Profile, wallet)
        assert profile.verified_at == datetime.fromtimestamp(BASE_TS + 12, UTC)
        assert (profile.kind, profile.name, profile.uen) == ("company", "Acme Pte Ltd", "201912345A")
        rows = session.execute(select(Participant).where(Participant.address == wallet)).scalars().all()
        assert {r.role: (r.name, r.uen, r.active, r.uen_hash) for r in rows} == {
            "supplier": ("Acme Pte Ltd", "201912345A", True, "0x" + uen_hash.hex()),
            "buyer": ("Acme Pte Ltd", "201912345A", True, "0x" + uen_hash.hex()),
        }


def test_SS_B05_verified_without_api_row_creates_minimal_profile(client, registry_abi):
    company, person = "0x" + "c1" * 20, "0x" + "c2" * 20
    uen_hash = hashing.uen_hash("T09LL0001B")
    tx = bytes([31]) * 32
    logs = [
        make_log("ParticipantRegistry", "ParticipantVerified", block=1, log_index=0, tx=tx,
                 account=company, uenHash=uen_hash),
        make_log("ParticipantRegistry", "ParticipantVerified", block=1, log_index=1, tx=tx,
                 account=person, uenHash=b"\x00" * 32),
    ]
    _index(logs, 1, {tx: 1})
    with SessionLocal() as session:
        c = session.get(Profile, company)
        assert (c.kind, c.name, c.uen, c.uen_hash) == ("company", None, None, "0x" + uen_hash.hex())
        assert c.verified_at is not None
        p = session.get(Profile, person)
        assert (p.kind, p.uen_hash) == ("individual", "0x" + "00" * 32)


def test_SS_B05_individual_financiers_can_share_the_zero_hash(client, registry_abi):
    a, b = "0x" + "d1" * 20, "0x" + "d2" * 20
    tx = bytes([41]) * 32
    logs = [
        make_log("ParticipantRegistry", "ParticipantVerified", block=1, log_index=0, tx=tx, account=a, uenHash=b"\x00" * 32),
        make_log("ParticipantRegistry", "ParticipantOnboarded", block=1, log_index=1, tx=tx, account=a, role=3, uenHash=b"\x00" * 32),
        make_log("ParticipantRegistry", "ParticipantOnboarded", block=1, log_index=2, tx=tx, account=b, role=3, uenHash=b"\x00" * 32),
    ]
    _index(logs, 1, {tx: 1})
    with SessionLocal() as session:
        rows = session.execute(select(Participant).where(Participant.role == "financier")).scalars().all()
        assert {r.address for r in rows} == {a, b}


def test_SS_B05_replaying_verified_and_onboarded_converges(client, registry_abi):
    wallet = "0x" + "ce" * 20
    uen_hash = hashing.uen_hash("201912345A")
    tx = bytes([51]) * 32
    with SessionLocal() as session:
        session.add(Profile(address=wallet, kind="company", name="Acme", uen="201912345A", uen_hash="0x" + uen_hash.hex()))
        session.commit()
    logs = [
        make_log("ParticipantRegistry", "ParticipantVerified", block=1, log_index=0, tx=tx, account=wallet, uenHash=uen_hash),
        make_log("ParticipantRegistry", "ParticipantOnboarded", block=1, log_index=1, tx=tx, account=wallet, role=2, uenHash=uen_hash),
    ]
    _index(logs, 1, {tx: 1})
    first = snapshot()
    with SessionLocal() as session:
        session.execute(text("DELETE FROM indexer_state"))
        session.commit()
    _index(logs, 1, {tx: 1})
    assert snapshot() == first
