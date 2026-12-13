"""Admin participant list (roles are added by the wallets themselves, see verification.py)."""

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import _profile, require_role
from app.db import get_db
from app.models import Participant

router = APIRouter()


@router.get("/participants", dependencies=[Depends(require_role("admin"))])
def list_participants(db: Session = Depends(get_db)) -> list[dict]:
    rows = db.execute(select(Participant).order_by(Participant.created_at, Participant.address)).scalars()
    return [_profile(p) for p in rows]
