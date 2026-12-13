"""TC-A17: full lifecycle on a real Hardhat node, indexed end to end, with resume (plan B2)."""

import json
import shutil
import subprocess
import time
from pathlib import Path

import pytest
from eth_utils import keccak
from sqlalchemy import func, select
from web3 import Web3

from app import hashing
from app.config import Settings
from app.db import SessionLocal
from app.indexer import Indexer
from app.models import ChainEvent, IndexerState, Invoice, Listing

BACKEND_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = BACKEND_ROOT.parent
ARTIFACTS = REPO_ROOT / "contracts" / "artifacts" / "contracts"
PORT = 8547

pytestmark = pytest.mark.chain

if not ARTIFACTS.exists():
    pytest.skip("contracts/artifacts is missing — build the contracts to run TC-A17", allow_module_level=True)


def _load(name: str) -> dict:
    return json.loads((ARTIFACTS / f"{name}.sol" / f"{name}.json").read_text(encoding="utf-8"))


def _send(w3, fn, sender):
    tx = fn.build_transaction(
        {"from": sender, "nonce": w3.eth.get_transaction_count(sender), "gasPrice": w3.eth.gas_price}
    )
    return w3.eth.wait_for_transaction_receipt(w3.eth.send_transaction(tx))


@pytest.fixture(scope="session")
def chain_node():
    if not (REPO_ROOT / "contracts" / "node_modules").exists():
        pytest.skip("contracts/node_modules is missing — run npm install in contracts/")
    npx = shutil.which("npx.cmd") or shutil.which("npx") or "npx"
    proc = subprocess.Popen(
        [npx, "hardhat", "node", "--port", str(PORT)],
        cwd=str(REPO_ROOT / "contracts"),
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    w3 = Web3(Web3.HTTPProvider(f"http://127.0.0.1:{PORT}", request_kwargs={"timeout": 5}))
    deadline = time.time() + 180
    while time.time() < deadline:
        try:
            latest = w3.eth.block_number
            assert latest >= 0
            break
        except Exception:  # noqa: BLE001 — the node is still starting
            time.sleep(1)
    else:
        proc.kill()
        pytest.fail("hardhat node did not come up on port 8547")
    yield w3
    if proc.poll() is None:
        # The npx.cmd wrapper does not forward the signal; kill the whole process tree on Windows.
        subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"], check=False, capture_output=True)
        proc.wait(timeout=10)


def test_TC_A17_full_lifecycle_indexed_and_resumes_without_duplicates(chain_node):
    w3 = chain_node
    admin, supplier, buyer, financier = w3.eth.accounts[:4]
    # web3 normalizes every address argument to checksum form; lowercase only for DB asserts.
    sup_l, buy_l, fin_l = supplier.lower(), buyer.lower(), financier.lower()

    def deploy(name: str, args=()):
        art = _load(name)
        contract = w3.eth.contract(abi=art["abi"], bytecode=art["bytecode"])
        tx = contract.constructor(*args).build_transaction(
            {"from": admin, "nonce": w3.eth.get_transaction_count(admin), "gasPrice": w3.eth.gas_price}
        )
        rcpt = w3.eth.wait_for_transaction_receipt(w3.eth.send_transaction(tx))
        assert rcpt["status"] == 1
        return w3.eth.contract(address=rcpt["contractAddress"], abi=art["abi"])

    token = deploy("MockStablecoin")
    registry = deploy("ParticipantRegistry")
    invoices = deploy("InvoiceRegistry", (registry.address,))
    pool = deploy("FinancingPool", (invoices.address, registry.address, token.address))
    _send(w3, invoices.functions.grantRole(keccak(text="POOL_ROLE"), pool.address), admin)

    # The deployer holds VERIFIER_ROLE by default; each wallet then adds its own role.
    for wallet, role, uen in ((supplier, 1, "CHAIN-SUP"), (buyer, 2, "CHAIN-BUY"), (financier, 3, "CHAIN-FIN")):
        _send(w3, registry.functions.verify(wallet, hashing.uen_hash(uen)), admin)
        _send(w3, registry.functions.addRole(role), wallet)

    _send(w3, token.functions.faucet(), financier)
    _send(w3, token.functions.approve(pool.address, 10**12), financier)

    key_domain_no_hash = hashing.invoice_no_hash("chain-0001")
    doc = hashing.doc_hash(b"%PDF chain fixture")
    now = int(time.time())
    rcpt = _send(
        w3,
        invoices.functions.register(
            Web3.to_checksum_address(buyer), key_domain_no_hash, 10_000_00, now - 86_400, now + 30 * 86_400, doc
        ),
        supplier,
    )
    assert rcpt["status"] == 1
    key = hashing.invoice_key(
        hashing.uen_hash("CHAIN-SUP"), hashing.uen_hash("CHAIN-BUY"), key_domain_no_hash
    )
    token_id = invoices.functions.activeTokenOf(key).call()
    _send(w3, invoices.functions.confirm(token_id), buyer)
    _send(w3, pool.functions.list(token_id, 8000, 1000), supplier)
    _send(w3, pool.functions.fund(token_id), financier)
    _send(w3, pool.functions.repay(token_id), financier)

    settings = Settings(
        _env_file=None,
        rpc_url=f"http://127.0.0.1:{PORT}",
        chain_id=31337,
        contract_addresses={
            "MockStablecoin": token.address,
            "ParticipantRegistry": registry.address,
            "InvoiceRegistry": invoices.address,
            "FinancingPool": pool.address,
        },
        start_block=0,
        confirmations=0,
        indexer_batch_blocks=5000,
    )
    indexer = Indexer(settings=settings, session_factory=SessionLocal, w3=w3)
    head = w3.eth.block_number
    for _ in range(10):
        indexer.run_once()
        with SessionLocal() as session:
            state = session.get(IndexerState, 1)
            if state and state.last_block >= head:
                break
    else:  # pragma: no cover
        pytest.fail("indexer never caught up")

    with SessionLocal() as session:
        invoice = session.get(Invoice, token_id)
        assert invoice is not None
        assert invoice.status == "Repaid"
        assert invoice.supplier == sup_l
        assert invoice.buyer == buy_l
        assert invoice.amount_cents == 10_000_00
        assert invoice.doc_hash == "0x" + doc.hex()
        assert invoice.invoice_no is None  # scripted registration, no draft

        listing = session.get(Listing, token_id)
        assert listing.advance_bps == 8000 and listing.fee_bps == 1000
        assert listing.financier == fin_l
        assert listing.advance_cents == 800_000  # 10_000_00 * 8000 / 10000
        assert listing.funded_at and listing.repaid_at and listing.repaid_at > listing.funded_at

        events = session.execute(
            select(ChainEvent).where(ChainEvent.token_id == token_id).order_by(ChainEvent.block_number, ChainEvent.log_index)
        ).scalars().all()
        names = [e.name for e in events]
        for expected in ("InvoiceRegistered", "InvoiceConfirmed", "Listed", "Funded", "Repaid"):
            assert expected in names
        assert all(e.gas_used is not None and e.gas_used > 0 for e in events)
        assert all(e.block_time is not None for e in events)

        state = session.get(IndexerState, 1)
        assert state.last_block >= head
        assert state.last_block_time is not None

    # Restart: a fresh Indexer resumes from last_block and re-adds nothing.
    with SessionLocal() as session:
        before = {
            "chain_events": session.execute(select(func.count(ChainEvent.tx_hash))).scalar_one(),
            "invoices": session.execute(select(func.count(Invoice.token_id))).scalar_one(),
            "last_block": session.get(IndexerState, 1).last_block,
        }
    resumed = Indexer(settings=settings, session_factory=SessionLocal, w3=w3)
    assert resumed.run_once() == 0
    with SessionLocal() as session:
        assert session.execute(select(func.count(ChainEvent.tx_hash))).scalar_one() == before["chain_events"]
        assert session.execute(select(func.count(Invoice.token_id))).scalar_one() == before["invoices"]
        assert session.get(IndexerState, 1).last_block == before["last_block"]
