from app.db import SessionLocal
from app.models import IndexerState


def test_TC_A01_health_reports_db_rpc_and_last_block(client, fake_chain):
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "db": "up", "rpc": "up", "lastBlock": None}

    with SessionLocal() as db:
        db.add(IndexerState(id=1, last_block=987))
        db.commit()

    response = client.get("/api/v1/health")
    assert response.status_code == 200
    body = response.json()
    assert body["db"] == "up"
    assert body["rpc"] == "up"
    assert body["lastBlock"] == 987


def test_TC_A01_rpc_down_still_returns_200(client, fake_chain):
    def boom():
        raise RuntimeError("rpc unreachable")

    fake_chain.latest_block = boom
    response = client.get("/health")
    assert response.status_code == 200
    body = response.json()
    assert body["rpc"] == "down"
    assert body["db"] == "up"
    assert body["status"] == "degraded"
