"""Admin participant registry APIs (API-04/05, Tech Spec §4, AC-207)."""

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session
from web3 import Web3

from app.auth import _profile, require_role
from app.config import get_settings
from app.db import get_db
from app.errors import ApiError
from app.hashing import uen_hash
from app.models import Participant

router = APIRouter()
settings = get_settings()

ROLES = ("supplier", "buyer", "financier")


class ParticipantCreate(BaseModel):
    address: str
    role: str
    uen: str
    name: str


@router.post("/participants", dependencies=[Depends(require_role("admin"))])
def create_participant(body: ParticipantCreate, db: Session = Depends(get_db)) -> dict:
    address = body.address.strip().lower()
    if not Web3.is_address(address):
        raise ApiError(422, "INVALID_FIELDS", "Address must be a valid Ethereum address")
    if body.role not in ROLES:
        raise ApiError(422, "INVALID_FIELDS", f"Role must be one of {', '.join(ROLES)}")
    try:
        hashed = uen_hash(body.uen)
    except ValueError:
        raise ApiError(422, "INVALID_FIELDS", "UEN must not be empty")

    address_rows = db.execute(select(Participant).where(Participant.address == address)).scalars().all()
    uen_hex = "0x" + hashed.hex()
    if address_rows and any(row.uen_hash != uen_hex for row in address_rows):
        raise ApiError(409, "UEN_MISMATCH", "Address is already registered with a different UEN")
    if any(row.role == body.role for row in address_rows):
        raise ApiError(409, "PARTICIPANT_EXISTS", "Address already holds this role")
    existing = db.execute(
        select(Participant).where(Participant.uen_hash == uen_hex, Participant.role == body.role)
    ).scalar_one_or_none()
    if existing is not None:
        raise ApiError(409, "PARTICIPANT_EXISTS", "This UEN and role pair is already registered")

    participant = Participant(
        address=address, role=body.role, uen=body.uen.strip().upper(), uen_hash=uen_hex, name=body.name
    )
    db.add(participant)
    db.commit()
    db.refresh(participant)
    return {**_profile(participant), "uenHash": participant.uen_hash}


@router.get("/participants", dependencies=[Depends(require_role("admin"))])
def list_participants(db: Session = Depends(get_db)) -> list[dict]:
    rows = db.execute(select(Participant).order_by(Participant.created_at, Participant.address)).scalars()
    return [_profile(p) for p in rows]
