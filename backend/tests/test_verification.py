import logging

import pytest
from eth_account import Account

from app import hashing
from app.chain import ChainWriter, VerifyReverted, VerifyTimeout
from app.config import Settings
from app.db import SessionLocal
from app.models import Profile
from tests.conftest import bearer, sign_in

UEN = "201912345A"
OTHER_UEN = "T09LL0001B"
ZERO = "0x" + "00" * 32


@pytest.fixture
def wallet(client, account):
    return account.address.lower(), bearer(sign_in(client, account).json()["token"])


def _post(client, headers, **body):
    return client.post("/api/v1/verification", headers=headers, json=body)


def test_SS_B01_company_verification_stores_profile_and_sends_uen_hash(client, wallet, fake_writer):
    address, headers = wallet
    response = _post(client, headers, kind="company", name=" Acme Pte Ltd ", uen=" 201912345a ")
    assert response.status_code == 200
    expected_hash = "0x" + hashing.uen_hash(UEN).hex()
    assert response.json() == {
        "address": address,
        "kind": "company",
        "name": "Acme Pte Ltd",
        "uen": UEN,
        "uenHash": expected_hash,
        "txHash": fake_writer.tx_hash,
    }
    assert fake_writer.calls == [(address, hashing.uen_hash(UEN))]
    with SessionLocal() as db:
        profile = db.get(Profile, address)
        assert (profile.kind, profile.name, profile.uen, profile.uen_hash) == ("company", "Acme Pte Ltd", UEN, expected_hash)
        assert profile.verified_at is not None


def test_SS_B01_individual_verification_uses_zero_hash(client, wallet, fake_writer):
    address, headers = wallet
    response = _post(client, headers, kind="individual", name="Tan Ah Kow")
    assert response.status_code == 200
    body = response.json()
    assert body["kind"] == "individual" and body["uen"] is None and body["uenHash"] == ZERO
    assert fake_writer.calls == [(address, b"\x00" * 32)]


def test_SS_B01_invalid_uen_or_fields_are_422(client, wallet, fake_writer):
    _, headers = wallet
    assert _post(client, headers, kind="company", name="Acme", uen="not a uen").status_code == 422
    assert _post(client, headers, kind="company", name="Acme").status_code == 422
    assert _post(client, headers, kind="company", name="Acme", uen="   ").status_code == 422
    assert _post(client, headers, kind="company", name="  ", uen=UEN).status_code == 422
    assert _post(client, headers, kind="individual", name="Tan", uen=UEN).status_code == 422
    assert _post(client, headers, kind="partnership", name="Tan").status_code == 422
    assert fake_writer.calls == []


def test_SS_B01_different_uen_later_is_409_uen_mismatch(client, wallet, fake_writer):
    _, headers = wallet
    assert _post(client, headers, kind="company", name="Acme", uen=UEN).status_code == 200
    response = _post(client, headers, kind="company", name="Other", uen=OTHER_UEN)
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "UEN_MISMATCH"
    # a company wallet cannot drop its UEN by re-verifying as an individual either.
    assert _post(client, headers, kind="individual", name="Acme").status_code == 409
    assert len(fake_writer.calls) == 1


def test_SS_B01_chain_bound_uen_without_profile_is_409(client, wallet, fake_chain, fake_writer):
    address, headers = wallet
    fake_chain.uen_hashes[address] = hashing.uen_hash(UEN)
    response = _post(client, headers, kind="company", name="Other", uen=OTHER_UEN)
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "UEN_MISMATCH"
    assert fake_writer.calls == []


def test_SS_B01_repeat_is_idempotent_and_sends_no_second_transaction(client, wallet, fake_writer):
    _, headers = wallet
    first = _post(client, headers, kind="company", name="Acme", uen=UEN)
    again = _post(client, headers, kind="company", name="Acme", uen=" 201912345a")
    assert first.status_code == again.status_code == 200
    assert first.json() == again.json()
    assert len(fake_writer.calls) == 1


def test_SS_B01_individual_may_later_verify_a_company(client, wallet, fake_writer):
    _, headers = wallet
    assert _post(client, headers, kind="individual", name="Tan").status_code == 200
    response = _post(client, headers, kind="company", name="Tan Trading", uen=UEN)
    assert response.status_code == 200
    assert response.json()["uenHash"] == "0x" + hashing.uen_hash(UEN).hex()
    assert [call[1] for call in fake_writer.calls] == [b"\x00" * 32, hashing.uen_hash(UEN)]


def test_SS_B01_unauthenticated_is_401(client):
    response = client.post("/api/v1/verification", json={"kind": "individual", "name": "Tan"})
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "UNAUTHENTICATED"


def test_SS_B01_contract_revert_maps_to_api_error_and_keeps_wallet_unverified(client, wallet, fake_writer):
    _, headers = wallet
    fake_writer.error = VerifyReverted("UenMismatch")
    response = _post(client, headers, kind="company", name="Acme", uen=UEN)
    assert response.status_code == 409 and response.json()["error"]["code"] == "UEN_MISMATCH"
    fake_writer.error = VerifyReverted("NotVerified")
    response = _post(client, headers, kind="company", name="Acme", uen=UEN)
    assert response.status_code == 502 and response.json()["error"]["code"] == "VERIFY_FAILED"
    fake_writer.error = VerifyTimeout()
    response = _post(client, headers, kind="company", name="Acme", uen=UEN)
    assert response.status_code == 504 and response.json()["error"]["code"] == "CHAIN_TIMEOUT"
    me = client.get("/api/v1/me", headers=headers).json()
    assert me["verified"] is False
    # a retry after the failure goes through because the unverified profile does not bind the UEN.
    fake_writer.error = None
    assert _post(client, headers, kind="company", name="Acme", uen=OTHER_UEN).status_code == 200


def test_SS_B02_missing_verifier_key_is_503(client, wallet, fake_writer):
    _, headers = wallet
    fake_writer.available = False
    response = _post(client, headers, kind="individual", name="Tan")
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "VERIFIER_UNAVAILABLE"
    assert fake_writer.calls == []


def test_SS_B02_default_writer_without_key_is_unavailable(client, wallet):
    from app.chain import get_writer
    from app.main import app

    app.dependency_overrides.pop(get_writer)
    _, headers = wallet
    response = _post(client, headers, kind="individual", name="Tan")
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "VERIFIER_UNAVAILABLE"
    assert ChainWriter(Settings(_env_file=None)).available is False


def test_SS_B02_verifier_key_never_appears_in_logs_responses_or_repr(client, wallet, caplog):
    from app.chain import get_writer
    from app.main import app

    key = "0x" + Account.create().key.hex().removeprefix("0x")
    raw = key.removeprefix("0x")
    # the RPC is unreachable, so the send fails and its error path is logged.
    settings = Settings(
        _env_file=None,
        rpc_url="http://127.0.0.1:9",
        verifier_private_key=key,
        contract_addresses={"ParticipantRegistry": "0x" + "11" * 20},
    )
    writer = ChainWriter(settings)
    assert writer.available
    app.dependency_overrides[get_writer] = lambda: writer
    _, headers = wallet
    with caplog.at_level(logging.DEBUG):
        response = _post(client, headers, kind="individual", name="Tan")
    assert response.status_code == 502
    assert response.json()["error"]["code"] == "VERIFY_FAILED"
    for text in (response.text, caplog.text, repr(writer), repr(settings), str(settings)):
        assert raw not in text.lower()


def test_SS_B02_invalid_key_error_does_not_echo_the_key():
    secret = "not-a-hex-key-12345"
    with pytest.raises(RuntimeError) as info:
        ChainWriter(Settings(_env_file=None, verifier_private_key=secret))
    assert secret not in str(info.value)
    assert info.value.__cause__ is None
