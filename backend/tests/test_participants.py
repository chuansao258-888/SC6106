from datetime import UTC, datetime, timedelta

import pytest

from app.db import SessionLocal
from app.models import Participant
from tests.conftest import bearer, sign_in


@pytest.fixture
def admin_headers(client, account, fake_chain):
    fake_chain.admins.add(account.address.lower())
    return bearer(sign_in(client, account).json()["token"])


def _row(address: str, role: str, name: str, created_at: datetime) -> Participant:
    return Participant(
        address=address, role=role, uen=name, uen_hash="0x" + address[2:].ljust(64, "0"), name=name, active=True,
        created_at=created_at,
    )


def test_TC_A15_list_ordered_by_created_at(client, admin_headers):
    base = datetime(2026, 1, 1, tzinfo=UTC)
    with SessionLocal() as db:
        # inserted out of order on purpose
        for i, suffix in [(2, "33"), (0, "11"), (1, "22")]:
            db.add(_row("0x" + suffix + "00" * 19, "supplier", f"N{i}", base + timedelta(minutes=i)))
        db.commit()
    listed = client.get("/api/v1/participants", headers=admin_headers).json()
    assert [p["name"] for p in listed] == ["N0", "N1", "N2"]


def test_SS_B05_admin_can_no_longer_create_participants(client, admin_headers):
    payload = {"address": "0x" + "aa" * 20, "role": "supplier", "uen": "201912345A", "name": "Acme"}
    assert client.post("/api/v1/participants", headers=admin_headers, json=payload).status_code == 405
    assert client.get("/api/v1/participants", headers=admin_headers).json() == []
