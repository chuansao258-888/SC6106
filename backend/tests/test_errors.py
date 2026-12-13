from datetime import UTC, datetime, timedelta

import jwt

from app.config import get_settings
from tests.conftest import bearer, sign_in


def _assert_error_shape(response, status: int, code: str) -> dict:
    assert response.status_code == status
    body = response.json()
    assert set(body) == {"error"}
    error = body["error"]
    assert set(error) == {"code", "message", "details"}
    assert error["code"] == code
    assert isinstance(error["message"], str) and error["message"]
    return error


def test_TC_A13_401_body_shape(client):
    _assert_error_shape(client.get("/api/v1/me"), 401, "UNAUTHENTICATED")


def test_TC_A13_403_body_shape(client):
    now = datetime.now(UTC)
    token = jwt.encode(
        {"sub": "0x" + "00" * 20, "role": "supplier", "roles": ["supplier"], "iat": now, "exp": now + timedelta(hours=1)},
        get_settings().jwt_secret,
        algorithm="HS256",
    )
    _assert_error_shape(client.get("/api/v1/participants", headers=bearer(token)), 403, "FORBIDDEN")


def test_TC_A13_404_unknown_route_body_shape(client):
    _assert_error_shape(client.get("/api/v1/nope"), 404, "NOT_FOUND")


def test_TC_A13_409_body_shape(client, account, fake_chain):
    fake_chain.admins.add(account.address.lower())
    admin = bearer(sign_in(client, account).json()["token"])
    payload = {"address": "0x" + "aa" * 20, "role": "supplier", "uen": "201912345A", "name": "One"}
    assert client.post("/api/v1/participants", headers=admin, json=payload).status_code == 200
    _assert_error_shape(
        client.post("/api/v1/participants", headers=admin, json=payload), 409, "PARTICIPANT_EXISTS"
    )


def test_TC_A13_422_validation_body_shape(client):
    _assert_error_shape(client.post("/api/v1/auth/nonce", json={}), 422, "INVALID_FIELDS")
    _assert_error_shape(client.post("/api/v1/auth/nonce", json={"address": "hello"}), 422, "INVALID_FIELDS")
