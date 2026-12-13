"""Self-serve wallet verification: the backend verifier binds a wallet to a UEN (or an individual) on chain."""

import logging
import re
from datetime import UTC, datetime
from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.auth import current_user
from app.chain import (
    ChainReader,
    ChainWriter,
    VerifyReverted,
    VerifyTimeout,
    get_chain,
    get_writer,
)
from app.db import get_db
from app.errors import ApiError
from app.hashing import normalize_uen, uen_hash
from app.models import ZERO_HASH, Profile

router = APIRouter()
logger = logging.getLogger(__name__)

# Singapore UEN: 8 digits + letter (business), 9 digits + letter (company), or T/S/R + yy + entity type + 4 digits + letter.
_UEN_FORMAT = re.compile(r"^(\d{8}[A-Z]|\d{9}[A-Z]|[TSR]\d{2}[A-Z]{2}\d{4}[A-Z])$")
_NAME_MAX = 200

# Contract errors that map to a client-visible conflict; the rest are reported as a failed chain call.
_REVERT_STATUS = {
    "UenMismatch": (409, "UEN_MISMATCH", "Wallet is already bound to a different UEN"),
    "AccessControlUnauthorizedAccount": (503, "VERIFIER_UNAVAILABLE", "Verifier is not authorised on chain"),
}


class VerificationRequest(BaseModel):
    kind: Literal["company", "individual"]
    name: str
    uen: str | None = None


def _invalid(message: str) -> ApiError:
    return ApiError(422, "INVALID_FIELDS", message)


def _hex(value: bytes) -> str:
    return "0x" + value.hex()


def _response(profile: Profile) -> dict:
    return {
        "address": profile.address,
        "kind": profile.kind,
        "name": profile.name,
        "uen": profile.uen,
        "uenHash": profile.uen_hash,
        "txHash": profile.tx_hash,
    }


@router.post("/verification")
def verify_wallet(
    body: VerificationRequest,
    user: dict = Depends(current_user),
    db: Session = Depends(get_db),
    chain: ChainReader = Depends(get_chain),
    writer: ChainWriter = Depends(get_writer),
) -> dict:
    if not writer.available:
        raise ApiError(503, "VERIFIER_UNAVAILABLE", "Wallet verification is not configured on this server")

    address = user["address"]
    name = body.name.strip()
    if not name or len(name) > _NAME_MAX:
        raise _invalid(f"Name must be 1-{_NAME_MAX} characters")
    uen: str | None
    if body.kind == "company":
        try:
            uen = normalize_uen(body.uen or "")
        except ValueError:
            raise _invalid("A company needs a UEN") from None
        if not _UEN_FORMAT.match(uen):
            raise _invalid("UEN format is not valid")
        hashed = _hex(uen_hash(uen))
    else:
        if body.uen and body.uen.strip():
            raise _invalid("An individual has no UEN")
        uen = None
        hashed = ZERO_HASH

    profile = db.get(Profile, address)
    bound = _bound_hash(profile, chain, address)
    if bound is not None and bound != hashed:
        raise ApiError(409, "UEN_MISMATCH", "Wallet is already bound to a different UEN")

    # A real deployment would call a KYB provider or Myinfo Business here; the demo
    # verifier accepts any well-formed UEN, and the contract enforces UEN+role uniqueness.

    if profile is not None and profile.verified_at is not None and profile.uen_hash == hashed:
        # Same verification again: nothing to send, only refresh the display name.
        profile.name = name
        db.commit()
        return _response(profile)

    if profile is None:
        profile = Profile(address=address, kind=body.kind, name=name, uen=uen, uen_hash=hashed)
        db.add(profile)
    else:
        profile.kind, profile.name, profile.uen, profile.uen_hash = body.kind, name, uen, hashed
    db.commit()

    try:
        tx_hash = writer.verify(address, bytes.fromhex(hashed[2:]))
    except VerifyReverted as exc:
        status, code, message = _REVERT_STATUS.get(
            exc.error or "", (502, "VERIFY_FAILED", "The verify transaction was rejected")
        )
        logger.warning("verify rejected for %s: %s", address, exc.error)
        raise ApiError(status, code, message, {"error": exc.error} if exc.error else None) from None
    except VerifyTimeout:
        raise ApiError(504, "CHAIN_TIMEOUT", "The verify transaction was not mined in time") from None
    except Exception:
        logger.exception("verify transaction failed for %s", address)
        raise ApiError(502, "VERIFY_FAILED", "The verify transaction could not be sent") from None

    profile.tx_hash = tx_hash
    profile.verified_at = datetime.now(UTC)
    db.commit()
    return _response(profile)


def _bound_hash(profile: Profile | None, chain: ChainReader, address: str) -> str | None:
    """The company UEN hash the wallet is already bound to, if any (zero hash does not bind)."""
    if profile is not None and profile.verified_at is not None and profile.uen_hash != ZERO_HASH:
        return profile.uen_hash
    try:
        on_chain = _hex(chain.uen_hash_of(address))
    except Exception:  # noqa: BLE001 — an RPC outage must not block verification; the contract re-checks the binding
        logger.warning("chain uen lookup failed for %s", address)
        return None
    return None if on_chain == ZERO_HASH else on_chain
