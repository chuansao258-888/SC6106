"""SIWE auth (API-01/02/03) and JWT dependencies (Tech Spec §4, §5.1, TH-10)."""

import logging
import secrets
import string
from datetime import UTC, datetime, timedelta
from urllib.parse import urlsplit

import jwt
from fastapi import APIRouter, Depends, Header
from pydantic import BaseModel
from siwe import ExpiredMessage, NotYetValidMessage, SiweMessage, VerificationError
from sqlalchemy import update
from sqlalchemy.orm import Session

from app.chain import ChainReader, get_chain
from app.config import get_settings
from app.db import get_db
from app.errors import ApiError
from app.models import AuthNonce, Participant

router = APIRouter()
settings = get_settings()
logger = logging.getLogger(__name__)

NONCE_TTL = timedelta(minutes=5)
NONCE_LENGTH = 32


class NonceRequest(BaseModel):
    address: str


class VerifyRequest(BaseModel):
    message: str
    signature: str


def _utc_now() -> datetime:
    return datetime.now(UTC)


def _iso(dt: datetime) -> str:
    return dt.astimezone(UTC).isoformat().replace("+00:00", "Z")


def _profile(p: Participant) -> dict:
    return {
        "address": p.address,
        "role": p.role,
        "uen": p.uen,
        "uenHash": p.uen_hash,
        "name": p.name,
        "active": p.active,
        "createdAt": _iso(p.created_at),
    }


@router.post("/auth/nonce")
def create_nonce(body: NonceRequest, db: Session = Depends(get_db)) -> dict:
    address = body.address.strip().lower()
    if not (len(address) == 42 and address.startswith("0x") and all(c in string.hexdigits for c in address[2:])):
        raise ApiError(422, "INVALID_FIELDS", "Address must be a 0x hex Ethereum address")
    nonce = "".join(
        secrets.choice(string.ascii_letters + string.digits) for _ in range(NONCE_LENGTH)
    )
    expires_at = _utc_now() + NONCE_TTL
    db.add(AuthNonce(nonce=nonce, address=address, expires_at=expires_at))
    db.commit()
    return {"nonce": nonce, "expiresAt": _iso(expires_at)}


def _expected_domain() -> str:
    return urlsplit(settings.frontend_origin).netloc


def _resolve_role(address: str, db: Session, chain: ChainReader) -> str:
    # chain KYC_ADMIN_ROLE wins; otherwise the active participants row; else none.
    # A failing chain read falls back to no admin rather than granting or blocking sign-in.
    try:
        if chain.has_kyc_admin(address):
            return "admin"
    except Exception:  # noqa: BLE001 — RPC outage must not block sign-in; admin is only widened here
        # Never log tokens or signatures; the address alone identifies the failed check.
        logger.warning("chain admin check failed for %s; falling back to the participants row", address)
    row = db.get(Participant, address)
    if row is not None and row.active:
        return row.role
    return "none"


@router.post("/auth/verify")
def verify(body: VerifyRequest, db: Session = Depends(get_db), chain: ChainReader = Depends(get_chain)) -> dict:
    try:
        msg = SiweMessage.from_message(body.message)
    except Exception:  # noqa: BLE001 — any parse failure is a rejected sign-in
        raise ApiError(401, "INVALID_SIGNATURE", "Sign-in message is not a valid SIWE message")
    try:
        msg.verify(signature=body.signature, domain=_expected_domain())
    except (ExpiredMessage, NotYetValidMessage):
        raise ApiError(401, "NONCE_EXPIRED", "Sign-in message validity window has passed")
    except VerificationError:
        raise ApiError(401, "INVALID_SIGNATURE", "Signature or SIWE domain check failed")
    if msg.chain_id != settings.chain_id:
        raise ApiError(401, "WRONG_CHAIN", f"Message is bound to chain {msg.chain_id}, expected {settings.chain_id}")

    address = msg.address.lower()
    now = _utc_now()
    # TH-10: single UPDATE consumes the nonce, so concurrent replays lose the race.
    result = db.execute(
        update(AuthNonce)
        .where(
            AuthNonce.nonce == msg.nonce,
            AuthNonce.address == address,
            AuthNonce.used_at.is_(None),
            AuthNonce.expires_at > now,
        )
        .values(used_at=now)
    )
    db.commit()
    if result.rowcount != 1:
        raise ApiError(401, "NONCE_EXPIRED", "Nonce is unknown, already used, or expired")

    role = _resolve_role(address, db, chain)
    issued_at = now
    expires = issued_at + timedelta(minutes=settings.jwt_ttl_minutes)
    token = jwt.encode(
        {"sub": address, "role": role, "iat": issued_at, "exp": expires},
        settings.jwt_secret,
        algorithm="HS256",
    )
    return {"token": token, "address": address, "role": role}


def _user_from_token(authorization: str | None, db: Session) -> dict:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise ApiError(401, "UNAUTHENTICATED", "Missing bearer token")
    try:
        payload = jwt.decode(authorization[7:].strip(), settings.jwt_secret, algorithms=["HS256"])
    except jwt.PyJWTError:
        raise ApiError(401, "UNAUTHENTICATED", "Invalid or expired token")
    return {"address": payload["sub"], "role": payload["role"]}


def current_user(
    authorization: str | None = Header(default=None), db: Session = Depends(get_db)
) -> dict:
    return _user_from_token(authorization, db)


def require_role(*roles: str):
    def dependency(user: dict = Depends(current_user)) -> dict:
        if user["role"] not in roles:
            raise ApiError(403, "FORBIDDEN", f"Role {user['role']} is not permitted")
        return user

    return dependency


@router.get("/me")
def me(user: dict = Depends(current_user), db: Session = Depends(get_db)) -> dict:
    row = db.get(Participant, user["address"])
    return {"address": user["address"], "role": user["role"], "profile": _profile(row) if row else None}
