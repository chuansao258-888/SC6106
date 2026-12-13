from datetime import UTC, datetime, timedelta

import jwt
import pytest
from eth_account import Account

from app.config import get_settings
from app.db import SessionLocal
from app.models import AuthNonce, Participant
from tests.conftest import bearer, build_siwe_message, get_nonce, sign_in, sign_siwe

settings = get_settings()


def _decode(token: str) -> dict:
    return jwt.decode(token, settings.jwt_secret, algorithms=["HS256"])


def _add_participant(address: str, role: str, active: bool = True) -> None:
    with SessionLocal() as db:
        db.add(
            Participant(
                address=address.lower(),
                role=role,
                uen="201912345A",
                uen_hash="0x" + "ab" * 32,
                name="Acme Pte Ltd",
                active=active,
            )
        )
        db.commit()


def test_MR_B03_admin_sign_in_reports_only_admin(client, account, fake_chain):
    fake_chain.admins.add(account.address.lower())
    response = sign_in(client, account)
    assert response.status_code == 200
    body = response.json()
    assert body["address"] == account.address.lower()
    assert body["role"] == "admin"
    assert body["roles"] == ["admin"]
    payload = _decode(body["token"])
    assert payload["sub"] == account.address.lower()
    assert payload["role"] == "admin"
    assert payload["roles"] == ["admin"]
    assert payload["exp"] - payload["iat"] == settings.jwt_ttl_minutes * 60

    me = client.get("/api/v1/me", headers=bearer(body["token"]))
    assert me.status_code == 200
    assert me.json()["address"] == account.address.lower()
    assert me.json()["roles"] == ["admin"]
    assert me.json()["profiles"] == []


def test_MR_B03_sign_in_returns_sorted_roles_for_active_rows(client, account):
    _add_participant(account.address, "supplier", active=True)
    _add_participant(account.address, "financier", active=True)
    _add_participant(account.address, "buyer", active=True)
    body = sign_in(client, account).json()
    assert body["role"] == "supplier"
    assert body["roles"] == ["supplier", "buyer", "financier"]


def test_MR_B03_inactive_and_unknown_wallets_get_none(client, account):
    _add_participant(account.address, "buyer", active=False)
    assert sign_in(client, account).json()["roles"] == ["none"]
    other = Account.create()
    assert sign_in(client, other).json()["roles"] == ["none"]


def test_MR_B03_me_returns_profiles_by_role(client, account):
    _add_participant(account.address, "financier", active=True)
    body = sign_in(client, account).json()
    me = client.get("/api/v1/me", headers=bearer(body["token"]))
    profile = me.json()["profiles"][0]
    assert profile["address"] == account.address.lower()
    assert profile["role"] == "financier"
    assert profile["name"] == "Acme Pte Ltd"
    assert me.json()["roles"] == ["financier"]


def test_MR_B03_me_includes_each_profile_row(client, account):
    _add_participant(account.address, "supplier")
    _add_participant(account.address, "buyer")
    body = sign_in(client, account).json()
    me = client.get("/api/v1/me", headers=bearer(body["token"]))
    assert me.json()["roles"] == ["supplier", "buyer"]
    assert [profile["role"] for profile in me.json()["profiles"]] == ["supplier", "buyer"]


def test_TC_A06_reused_nonce_is_rejected(client, account):
    nonce = get_nonce(client, account.address)
    assert len(nonce) >= 16
    message = build_siwe_message(account, nonce)
    signature = sign_siwe(message, account)
    first = client.post("/api/v1/auth/verify", json={"message": message, "signature": signature})
    assert first.status_code == 200
    replay = client.post("/api/v1/auth/verify", json={"message": message, "signature": signature})
    assert replay.status_code == 401
    assert replay.json()["error"]["code"] == "NONCE_EXPIRED"


def test_TC_A06_expired_nonce_is_rejected(client, account):
    nonce = get_nonce(client, account.address)
    with SessionLocal() as db:
        row = db.get(AuthNonce, nonce)
        row.expires_at = datetime.now(UTC) - timedelta(seconds=1)
        db.commit()
    message = build_siwe_message(account, nonce)
    response = client.post(
        "/api/v1/auth/verify", json={"message": message, "signature": sign_siwe(message, account)}
    )
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "NONCE_EXPIRED"


def test_TC_A06_unknown_nonce_is_rejected(client, account):
    message = build_siwe_message(account, "Zz9Xx8Ww7Vv6Uu5Tt4Ss3Rr2")
    response = client.post(
        "/api/v1/auth/verify", json={"message": message, "signature": sign_siwe(message, account)}
    )
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "NONCE_EXPIRED"


def test_TC_A06_nonce_bound_to_address(client, account):
    nonce = get_nonce(client, account.address)
    other = Account.create()
    message = build_siwe_message(other, nonce)
    response = client.post(
        "/api/v1/auth/verify", json={"message": message, "signature": sign_siwe(message, account)}
    )
    assert response.status_code == 401
    assert response.json()["error"]["code"] in ("INVALID_SIGNATURE", "NONCE_EXPIRED")


def test_TC_A07_wrong_domain_is_invalid_signature(client, account):
    response = sign_in(client, account, domain="evil.example.com")
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "INVALID_SIGNATURE"


def test_TC_A07_wrong_chain_id_is_wrong_chain(client, account):
    response = sign_in(client, account, chain_id=1)
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "WRONG_CHAIN"


def test_TC_A07_bad_signature_is_invalid_signature(client, account):
    nonce = get_nonce(client, account.address)
    message = build_siwe_message(account, nonce)
    response = client.post("/api/v1/auth/verify", json={"message": message, "signature": "0x" + "11" * 65})
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "INVALID_SIGNATURE"


def test_TC_A07_unparsable_message_is_invalid_signature(client):
    response = client.post("/api/v1/auth/verify", json={"message": "hello", "signature": "0x1234"})
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "INVALID_SIGNATURE"


def _token_for_role(role: str) -> str:
    now = datetime.now(UTC)
    return jwt.encode(
        {"sub": "0x" + "00" * 20, "role": role, "roles": [role], "iat": now, "exp": now + timedelta(hours=1)},
        settings.jwt_secret,
        algorithm="HS256",
    )


@pytest.mark.parametrize("role", ["supplier", "buyer", "financier", "none"])
def test_TC_A08_admin_endpoints_forbid_other_roles(client, role):
    headers = bearer(_token_for_role(role))
    assert client.get("/api/v1/participants", headers=headers).status_code == 403


def test_TC_A08_missing_or_invalid_token_is_401(client):
    assert client.get("/api/v1/participants").status_code == 401
    assert client.get("/api/v1/me").status_code == 401
    assert client.get("/api/v1/me", headers=bearer("not-a-jwt")).status_code == 401
    expired = jwt.encode(
        {"sub": "0x" + "00" * 20, "role": "admin", "roles": ["admin"], "iat": datetime.now(UTC) - timedelta(hours=2),
         "exp": datetime.now(UTC) - timedelta(hours=1)},
        settings.jwt_secret,
        algorithm="HS256",
    )
    assert client.get("/api/v1/me", headers=bearer(expired)).status_code == 401
    legacy = jwt.encode(
        {"sub": "0x" + "00" * 20, "role": "admin", "exp": datetime.now(UTC) + timedelta(hours=1)},
        settings.jwt_secret,
        algorithm="HS256",
    )
    assert client.get("/api/v1/me", headers=bearer(legacy)).status_code == 401
    wrong_secret = jwt.encode(
        {"sub": "0x" + "00" * 20, "role": "admin", "roles": ["admin"], "exp": datetime.now(UTC) + timedelta(hours=1)},
        "other-secret",
        algorithm="HS256",
    )
    assert client.get("/api/v1/me", headers=bearer(wrong_secret)).status_code == 401


def test_TC_A08_admin_token_passes(client, account, fake_chain):
    fake_chain.admins.add(account.address.lower())
    token = sign_in(client, account).json()["token"]
    assert client.get("/api/v1/participants", headers=bearer(token)).status_code == 200


def test_SS_B03_me_before_and_after_verification(client, account, fake_writer):
    token = sign_in(client, account).json()["token"]
    before = client.get("/api/v1/me", headers=bearer(token)).json()
    assert before["verified"] is False
    assert before["profile"] is None
    assert before["roles"] == ["none"]
    assert before["profiles"] == []

    verified = client.post(
        "/api/v1/verification",
        headers=bearer(token),
        json={"kind": "company", "name": "Acme Pte Ltd", "uen": "201912345a"},
    )
    assert verified.status_code == 200
    after = client.get("/api/v1/me", headers=bearer(token)).json()
    assert after["verified"] is True
    assert after["profile"] == {
        "kind": "company",
        "name": "Acme Pte Ltd",
        "uen": "201912345A",
        "uenHash": verified.json()["uenHash"],
    }
    assert after["roles"] == ["none"]  # roles only appear once the wallet adds one


def test_SS_B03_me_for_individual_has_no_uen(client, account):
    token = sign_in(client, account).json()["token"]
    client.post("/api/v1/verification", headers=bearer(token), json={"kind": "individual", "name": "Tan"})
    me = client.get("/api/v1/me", headers=bearer(token)).json()
    assert me["verified"] is True
    assert me["profile"] == {"kind": "individual", "name": "Tan", "uen": None, "uenHash": "0x" + "00" * 32}


def test_SS_B04_refresh_returns_roles_added_since_sign_in(client, account):
    signed_in = sign_in(client, account).json()
    assert signed_in["roles"] == ["none"]
    _add_participant(account.address, "supplier")
    _add_participant(account.address, "financier")

    response = client.post("/api/v1/auth/refresh", headers=bearer(signed_in["token"]))
    assert response.status_code == 200
    body = response.json()
    assert set(body) == set(signed_in)
    assert body["address"] == account.address.lower()
    assert body["roles"] == ["supplier", "financier"]
    assert body["role"] == "supplier"
    payload = _decode(body["token"])
    assert payload["roles"] == ["supplier", "financier"]
    assert payload["sub"] == account.address.lower()
    assert payload["exp"] - payload["iat"] == settings.jwt_ttl_minutes * 60
    me = client.get("/api/v1/me", headers=bearer(body["token"]))
    assert me.json()["roles"] == ["supplier", "financier"]


def test_SS_B04_refresh_reflects_admin_and_suspension(client, account, fake_chain):
    _add_participant(account.address, "buyer", active=True)
    token = sign_in(client, account).json()["token"]
    with SessionLocal() as db:
        db.query(Participant).filter(Participant.address == account.address.lower()).update({"active": False})
        db.commit()
    assert client.post("/api/v1/auth/refresh", headers=bearer(token)).json()["roles"] == ["none"]
    fake_chain.admins.add(account.address.lower())
    assert client.post("/api/v1/auth/refresh", headers=bearer(token)).json()["roles"] == ["admin"]


def test_SS_B04_refresh_rejects_missing_invalid_and_expired_tokens(client):
    assert client.post("/api/v1/auth/refresh").status_code == 401
    assert client.post("/api/v1/auth/refresh", headers=bearer("not-a-jwt")).status_code == 401
    expired = jwt.encode(
        {"sub": "0x" + "00" * 20, "role": "supplier", "roles": ["supplier"],
         "iat": datetime.now(UTC) - timedelta(hours=2), "exp": datetime.now(UTC) - timedelta(hours=1)},
        settings.jwt_secret,
        algorithm="HS256",
    )
    response = client.post("/api/v1/auth/refresh", headers=bearer(expired))
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "UNAUTHENTICATED"
