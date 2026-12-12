"""Health endpoint (API-13). 503 only when the DB is down, so a flaky RPC never restarts the service."""

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.chain import ChainReader, get_chain
from app.db import get_db
from app.models import IndexerState

router = APIRouter()


@router.get("/health")
def health(db: Session = Depends(get_db), chain: ChainReader = Depends(get_chain)):
    try:
        db.execute(text("SELECT 1"))
        db_up = True
    except Exception:  # noqa: BLE001 — any failure means the DB check failed
        db_up = False

    try:
        chain.latest_block()
        rpc_up = True
    except Exception:  # noqa: BLE001 — any failure means the RPC check failed
        rpc_up = False

    last_block = db.execute(select(IndexerState.last_block).limit(1)).scalar_one_or_none() if db_up else None

    body = {
        "status": "ok" if db_up and rpc_up else "degraded",
        "db": "up" if db_up else "down",
        "rpc": "up" if rpc_up else "down",
        "lastBlock": last_block,
    }
    return JSONResponse(status_code=200 if db_up else 503, content=body)
