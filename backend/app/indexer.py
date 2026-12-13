"""Chain indexer (Tech Spec §3.2).

One run_once pass scans [last_block + 1, min(head - CONFIRMATIONS, last_block + batch)]
for the three watched contracts, stores every log in chain_events and projects it into
participants / invoices / listings inside a single DB transaction.  Projection uses only
idempotent assignments, so replaying a range converges to the same state (TC-A09).
"""

import asyncio
import json
import logging
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from eth_abi import decode as abi_decode
from eth_utils import keccak
from sqlalchemy import case, delete, func, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session, sessionmaker
from web3 import Web3

from app.config import Settings, get_settings
from app.db import SessionLocal
from app.models import (
    ZERO_HASH,
    ChainEvent,
    IndexerState,
    Invoice,
    InvoiceDraft,
    Listing,
    Participant,
    Profile,
)

logger = logging.getLogger(__name__)

ABI_DIR = Path(__file__).resolve().parent / "abi"
WATCHED = ("ParticipantRegistry", "InvoiceRegistry", "FinancingPool")

ROLE_NAMES = {1: "supplier", 2: "buyer", 3: "financier"}
# InvoiceRegistry.Status enum, index order is the on-chain uint8 value.
STATUS_NAMES = ["None", "Registered", "Confirmed", "Listed", "Financed", "Repaid", "Defaulted", "Rejected", "Cancelled"]

_BACKOFF_START = 1.0
_BACKOFF_MAX = 60.0


def _load_abi(name: str) -> list[dict]:
    return json.loads((ABI_DIR / f"{name}.json").read_text(encoding="utf-8"))


def _event_index(abis: dict[str, list[dict]]) -> dict[str, dict[str, tuple[str, list[dict]]]]:
    """topic0 -> (event name, inputs) per contract, so any ABI event decodes without RPC calls."""
    index: dict[str, dict[str, tuple[str, list[dict]]]] = {}
    for contract_name, abi in abis.items():
        by_topic: dict[str, tuple[str, list[dict]]] = {}
        for entry in abi:
            if entry.get("type") != "event":
                continue
            sig = f"{entry['name']}({','.join(i['type'] for i in entry['inputs'])})"
            topic = "0x" + keccak(text=sig).hex()
            by_topic[topic] = (entry["name"], entry["inputs"])
        index[contract_name] = by_topic
    return index


def _decode(entry_inputs: list[dict], topics: list[Any], data: bytes) -> dict[str, Any]:
    """Decode indexed args from topics[1:] and non-indexed args from data (all our indexed args are static)."""
    values: dict[str, Any] = {}
    indexed = [i for i in entry_inputs if i["indexed"]]
    plain = [i for i in entry_inputs if not i["indexed"]]
    for arg, topic in zip(indexed, topics[1:]):
        raw = bytes(topic)
        values[arg["name"]] = abi_decode([arg["type"]], raw)[0]
    if plain:
        decoded = abi_decode([i["type"] for i in plain], bytes(data))
        for arg, v in zip(plain, decoded):
            values[arg["name"]] = v
    return values


def _jsonify(value: Any) -> Any:
    """JSON-safe event args: ints as strings (uint128/256 exceed JS numbers), bytes as 0x hex, addresses lowercase."""
    if isinstance(value, bool):
        return value
    if isinstance(value, (bytes, bytearray)):
        return "0x" + bytes(value).hex()
    if isinstance(value, int):
        return str(value)
    if isinstance(value, str):
        return value.lower()
    return value


def _block_time(timestamp: int) -> datetime:
    return datetime.fromtimestamp(int(timestamp), UTC)


def _unix_date(seconds: int):
    return datetime.fromtimestamp(int(seconds), UTC).date()


class Indexer:
    def __init__(
        self,
        settings: Settings | None = None,
        session_factory: sessionmaker[Session] | None = None,
        w3: Web3 | None = None,
    ):
        self._settings = settings or get_settings()
        self._session_factory = session_factory or SessionLocal
        self._w3 = w3 or Web3(
            Web3.HTTPProvider(self._settings.rpc_url, request_kwargs={"timeout": 10})
        )
        self._abis = {name: _load_abi(name) for name in WATCHED}
        self._events = _event_index(self._abis)
        self._addresses = {
            name: self._settings.contract_addresses[name] for name in WATCHED
        }

    def run_once(self) -> int:
        """Index one bounded batch. Returns the number of logs processed; 0 when caught up."""
        head = int(self._w3.eth.block_number) - self._settings.confirmations
        with self._session_factory() as session:
            state = session.get(IndexerState, 1)
            last = state.last_block if state is not None and state.last_block is not None else self._settings.start_block - 1
            frm = last + 1
            to = min(head, frm + self._settings.indexer_batch_blocks - 1)
            if frm > to:
                return 0

            logs = self._w3.eth.get_logs(
                {"fromBlock": frm, "toBlock": to, "address": list(self._addresses.values())}
            )
            name_by_address = {a.lower(): n for n, a in self._addresses.items()}

            block_times: dict[int, datetime] = {}
            gas_by_tx: dict[str, int] = {}

            decoded_logs: list[dict[str, Any]] = []
            for log in logs:
                block_number = int(log["blockNumber"])
                if block_number not in block_times:
                    block_times[block_number] = _block_time(self._w3.eth.get_block(block_number)["timestamp"])
                tx_hash = "0x" + bytes(log["transactionHash"]).hex()
                if tx_hash not in gas_by_tx:
                    # one receipt read per distinct tx, reused by every log of that tx.
                    gas_by_tx[tx_hash] = int(self._w3.eth.get_transaction_receipt(tx_hash)["gasUsed"])

                contract = name_by_address[log["address"].lower()]
                topic0 = "0x" + bytes(log["topics"][0]).hex() if log["topics"] else ""
                entry = self._events[contract].get(topic0)
                if entry is None:
                    decoded_logs.append(
                        {
                            "tx_hash": tx_hash,
                            "log_index": int(log["logIndex"]),
                            "block_number": block_number,
                            "block_time": block_times[block_number],
                            "contract": contract,
                            "name": "Unknown",
                            "token_id": None,
                            "args": {"data": "0x" + bytes(log["data"]).hex()},
                            "gas_used": gas_by_tx[tx_hash],
                            "_event": None,
                        }
                    )
                    continue
                event_name, inputs = entry
                args = _decode(inputs, log["topics"], log["data"])
                token_id = args.get("id", args.get("tokenId"))
                decoded_logs.append(
                    {
                        "tx_hash": tx_hash,
                        "log_index": int(log["logIndex"]),
                        "block_number": block_number,
                        "block_time": block_times[block_number],
                        "contract": contract,
                        "name": event_name,
                        "token_id": int(token_id) if isinstance(token_id, int) else None,
                        "args": {k: _jsonify(v) for k, v in args.items()},
                        "gas_used": gas_by_tx[tx_hash],
                        "_event": (event_name, args),
                    }
                )

            decoded_logs.sort(key=lambda d: (d["block_number"], d["log_index"]))

            for d in decoded_logs:
                row = {k: v for k, v in d.items() if not k.startswith("_")}
                session.execute(pg_insert(ChainEvent).values(**row).on_conflict_do_nothing())

            for d in decoded_logs:
                if d["_event"] is not None:
                    self._project(session, d["contract"], d["_event"][0], d["_event"][1], d["block_time"])

            to_time = block_times.get(to) or _block_time(self._w3.eth.get_block(to)["timestamp"])
            session.execute(
                pg_insert(IndexerState)
                .values(id=1, last_block=to, last_block_time=to_time)
                .on_conflict_do_update(index_elements=["id"], set_={"last_block": to, "last_block_time": to_time})
            )
            session.commit()
            return len(decoded_logs)

    # -- projection -----------------------------------------------------------

    def _project(self, session: Session, contract: str, name: str, args: dict[str, Any], block_time: datetime) -> None:
        if contract == "ParticipantRegistry":
            if name == "ParticipantVerified":
                self._project_verified(session, args, block_time)
            elif name == "ParticipantOnboarded":
                self._project_onboarded(session, args, block_time)
            elif name == "ParticipantStatusChanged":
                session.execute(
                    update(Participant)
                    .where(Participant.address == str(args["account"]).lower())
                    .values(active=bool(args["active"]))
                )
            return
        if contract == "InvoiceRegistry":
            if name == "InvoiceRegistered":
                self._project_registered(session, args, block_time)
            elif name == "InvoiceConfirmed":
                self._set_status(session, int(args["id"]), "Confirmed", block_time, confirmed_at=block_time)
            elif name == "InvoiceRejected":
                self._set_status(session, int(args["id"]), "Rejected", block_time)
            elif name == "InvoiceCancelled":
                self._set_status(session, int(args["id"]), "Cancelled", block_time)
            elif name == "InvoiceDefaulted":
                self._set_status(session, int(args["id"]), "Defaulted", block_time)
            elif name == "InvoiceStatusChanged":
                self._set_status(session, int(args["id"]), STATUS_NAMES[int(args["next"])], block_time)
            return
        if contract == "FinancingPool":
            if "id" not in args:  # RoleGranted / Paused / GracePeriodSet etc. carry no token id
                return
            token_id = int(args["id"])
            if name == "Listed":
                session.execute(
                    pg_insert(Listing)
                    .values(
                        token_id=token_id,
                        advance_bps=int(args["advanceBps"]),
                        fee_bps=int(args["feeBps"]),
                        financier=None,
                        advance_cents=None,
                        funded_at=None,
                        repaid_at=None,
                    )
                    .on_conflict_do_update(
                        index_elements=["token_id"],
                        set_={
                            "advance_bps": int(args["advanceBps"]),
                            "fee_bps": int(args["feeBps"]),
                            "financier": None,
                            "advance_cents": None,
                            "funded_at": None,
                            "repaid_at": None,
                        },
                    )
                )
            elif name == "Delisted":
                session.execute(delete(Listing).where(Listing.token_id == token_id))
            elif name == "Funded":
                values = {
                    "financier": str(args["financier"]).lower(),
                    "advance_cents": int(args["advance"]),
                    "funded_at": block_time,
                }
                # Funded always follows a Listed event; the insert branch only covers a batch
                # that starts between the two, where the listing row is missing.
                session.execute(
                    pg_insert(Listing)
                    .values(token_id=token_id, advance_bps=0, fee_bps=0, repaid_at=None, **values)
                    .on_conflict_do_update(index_elements=["token_id"], set_=values)
                )
            elif name == "Repaid":
                session.execute(
                    update(Listing).where(Listing.token_id == token_id).values(repaid_at=block_time)
                )

    def _project_verified(self, session: Session, args: dict[str, Any], block_time: datetime) -> None:
        address = str(args["account"]).lower()
        uen_hash = "0x" + bytes(args["uenHash"]).hex()
        kind = "individual" if uen_hash == ZERO_HASH else "company"
        session.execute(
            pg_insert(Profile)
            .values(address=address, kind=kind, uen_hash=uen_hash, uen=None, name=None, verified_at=block_time)
            .on_conflict_do_update(
                index_elements=["address"],
                set_={
                    "kind": kind,
                    "verified_at": block_time,
                    # the API row's UEN text only stays if it still matches the verified hash.
                    "uen": case((Profile.uen_hash == uen_hash, Profile.uen), else_=None),
                    "uen_hash": uen_hash,
                },
            )
        )

    def _project_onboarded(self, session: Session, args: dict[str, Any], block_time: datetime) -> None:
        role = ROLE_NAMES.get(int(args["role"]))
        if role is None:
            return
        address = str(args["account"]).lower()
        uen_hash = "0x" + bytes(args["uenHash"]).hex()
        # core upserts bypass the identity map, so force a fresh read.
        profile = session.execute(
            select(Profile).where(Profile.address == address).execution_options(populate_existing=True)
        ).scalar_one_or_none()
        name = profile.name if profile is not None else None
        uen = profile.uen if profile is not None and profile.uen_hash == uen_hash else None
        insert = pg_insert(Participant).values(
            address=address, role=role, uen_hash=uen_hash, uen=uen, name=name, active=True, onboarded_at=block_time
        )
        session.execute(
            insert.on_conflict_do_update(
                index_elements=["address", "role"],
                # keep a name/uen already stored on the row; only fill gaps from the profile.
                set_={
                    "active": True,
                    "onboarded_at": block_time,
                    "uen_hash": uen_hash,
                    "uen": func.coalesce(Participant.uen, insert.excluded.uen),
                    "name": func.coalesce(Participant.name, insert.excluded.name),
                },
            )
        )

    def _project_registered(self, session: Session, args: dict[str, Any], block_time: datetime) -> None:
        supplier = str(args["supplier"]).lower()
        key = "0x" + bytes(args["key"]).hex()
        # invoice_no never goes on chain; take it from the supplier's draft, else NULL.
        invoice_no = session.execute(
            select(InvoiceDraft.fields["invoiceNo"].astext).where(
                InvoiceDraft.supplier == supplier, InvoiceDraft.invoice_key == key
            )
        ).scalar()
        values = {
            "invoice_key": key,
            "supplier": supplier,
            "buyer": str(args["buyer"]).lower(),
            "invoice_no": invoice_no,
            "amount_cents": int(args["amount"]),
            "issue_date": _unix_date(args["issueDate"]),
            "due_date": _unix_date(args["dueDate"]),
            "doc_hash": "0x" + bytes(args["docHash"]).hex(),
            "status": "Registered",
            "registered_at": block_time,
            "confirmed_at": None,
            "updated_at": block_time,
        }
        session.execute(
            pg_insert(Invoice)
            .values(token_id=int(args["id"]), **values)
            .on_conflict_do_update(index_elements=["token_id"], set_=values)
        )

    def _set_status(
        self,
        session: Session,
        token_id: int,
        status: str,
        block_time: datetime,
        confirmed_at: datetime | None = None,
    ) -> None:
        values: dict[str, Any] = {"status": status, "updated_at": block_time}
        if confirmed_at is not None:
            values["confirmed_at"] = confirmed_at
        session.execute(update(Invoice).where(Invoice.token_id == token_id).values(**values))

    # -- loop ------------------------------------------------------------------

    async def run_forever(self) -> None:
        backoff = _BACKOFF_START
        while True:
            try:
                await asyncio.to_thread(self.run_once)
                wait = self._settings.indexer_poll_seconds
                backoff = _BACKOFF_START
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.warning("indexer pass failed; retrying in %.0fs", backoff, exc_info=True)
                wait = backoff
                backoff = min(backoff * 2, _BACKOFF_MAX)
            await asyncio.sleep(wait)
