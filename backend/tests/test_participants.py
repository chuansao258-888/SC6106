import pytest

from app import hashing
from tests.conftest import bearer, sign_in


@pytest.fixture
def admin_headers(client, account, fake_chain):
    fake_chain.admins.add(account.address.lower())
    return bearer(sign_in(client, account).json()["token"])


def test_TC_A15_create_returns_uen_hash_matching_backend_vector(client, admin_headers):
    response = client.post(
        "/api/v1/participants",
        headers=admin_headers,
        json={"address": "0x" + "AA" * 20, "role": "supplier", "uen": " 201912345a ", "name": "Acme"},
    )
    assert response.status_code == 200
    body = response.json()
    assert body["uenHash"] == "0x" + hashing.uen_hash(" 201912345a ").hex()
    assert body["uenHash"] == "0x1c24c66bdb968f9c551b0fa00c130758fa58d89c49849cb4dde554efa27ace12"
    assert body["address"] == "0x" + "aa" * 20
    assert body["role"] == "supplier"
    assert body["active"] is False


def test_TC_A15_duplicate_address_is_409(client, admin_headers):
    payload = {"address": "0x" + "bb" * 20, "role": "supplier", "uen": "201912345A", "name": "One"}
    assert client.post("/api/v1/participants", headers=admin_headers, json=payload).status_code == 200
    same_address = {**payload, "uen": "T09LL0001B"}
    assert (
        client.post("/api/v1/participants", headers=admin_headers, json=same_address).status_code == 409
    )


def test_TC_A15_duplicate_uen_and_role_is_409(client, admin_headers):
    first = {"address": "0x" + "cc" * 20, "role": "supplier", "uen": "201912345a", "name": "One"}
    assert client.post("/api/v1/participants", headers=admin_headers, json=first).status_code == 200
    second = {"address": "0x" + "dd" * 20, "role": "supplier", "uen": " 201912345A ", "name": "Two"}
    assert client.post("/api/v1/participants", headers=admin_headers, json=second).status_code == 409
    # Same UEN under a different role is allowed.
    third = {"address": "0x" + "ee" * 20, "role": "buyer", "uen": "201912345A", "name": "Three"}
    assert client.post("/api/v1/participants", headers=admin_headers, json=third).status_code == 200


def test_TC_A15_bad_address_or_empty_uen_is_422(client, admin_headers):
    bad = {"address": "not-an-address", "role": "supplier", "uen": "201912345A", "name": "One"}
    assert client.post("/api/v1/participants", headers=admin_headers, json=bad).status_code == 422
    empty = {"address": "0x" + "11" * 20, "role": "supplier", "uen": "   ", "name": "One"}
    assert client.post("/api/v1/participants", headers=admin_headers, json=empty).status_code == 422
    role = {"address": "0x" + "11" * 20, "role": "auditor", "uen": "201912345A", "name": "One"}
    assert client.post("/api/v1/participants", headers=admin_headers, json=role).status_code == 422


def test_TC_A15_list_ordered_by_created_at(client, admin_headers):
    for i, suffix in enumerate(["11", "22", "33"]):
        response = client.post(
            "/api/v1/participants",
            headers=admin_headers,
            json={
                "address": "0x" + suffix + "00" * 19,
                "role": "supplier",
                "uen": f"UEN{i}",
                "name": f"N{i}",
            },
        )
        assert response.status_code == 200
    listed = client.get("/api/v1/participants", headers=admin_headers).json()
    assert [p["name"] for p in listed] == ["N0", "N1", "N2"]
