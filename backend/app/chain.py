"""Read-only chain access over the exported ABIs (Tech Spec §2)."""

import json
import threading
from functools import lru_cache
from pathlib import Path

from eth_account import Account
from eth_utils import keccak
from web3 import Web3
from web3.contract import Contract

from app.config import Settings, get_settings

ABI_DIR = Path(__file__).resolve().parent / "abi"
_RPC_TIMEOUT_SECONDS = 5


def _load_abi(name: str) -> list[dict]:
    return json.loads((ABI_DIR / f"{name}.json").read_text(encoding="utf-8"))


class ChainReader:
    def __init__(self, settings: Settings | None = None):
        self._settings = settings or get_settings()
        self._w3 = Web3(
            Web3.HTTPProvider(
                self._settings.rpc_url,
                request_kwargs={"timeout": _RPC_TIMEOUT_SECONDS},
            )
        )
        self._contracts: dict[str, Contract] = {}
        self._kyc_admin_role: bytes | None = None

    def _contract(self, name: str) -> Contract:
        cached = self._contracts.get(name)
        if cached is not None:
            return cached
        address = self._settings.contract_addresses.get(name)
        if not address:
            raise RuntimeError(f"contract address for {name} is not configured")
        contract = self._w3.eth.contract(
            address=Web3.to_checksum_address(address), abi=_load_abi(name)
        )
        self._contracts[name] = contract
        return contract

    def kyc_admin_role(self) -> bytes:
        if self._kyc_admin_role is None:
            self._kyc_admin_role = bytes(
                self._contract("ParticipantRegistry").functions.KYC_ADMIN_ROLE().call()
            )
        return self._kyc_admin_role

    def has_kyc_admin(self, address: str) -> bool:
        return bool(
            self._contract("ParticipantRegistry")
            .functions.hasRole(self.kyc_admin_role(), Web3.to_checksum_address(address))
            .call()
        )

    def uen_hash_of(self, address: str) -> bytes:
        return bytes(
            self._contract("ParticipantRegistry")
            .functions.uenHashOf(Web3.to_checksum_address(address))
            .call()
        )

    def is_active(self, address: str, role: int) -> bool:
        return bool(
            self._contract("ParticipantRegistry")
            .functions.isActive(Web3.to_checksum_address(address), role)
            .call()
        )

    def is_key_active(self, key: bytes) -> bool:
        return bool(self._contract("InvoiceRegistry").functions.isKeyActive(key).call())

    def latest_block(self) -> int:
        return int(self._w3.eth.block_number)


@lru_cache
def _default_chain_reader() -> ChainReader:
    return ChainReader()


def get_chain() -> ChainReader:
    return _default_chain_reader()


# Custom errors ParticipantRegistry.verify can revert with, matched by 4-byte selector.
_VERIFY_ERRORS = {
    "UenMismatch": "UenMismatch(address)",
    "NotVerified": "NotVerified(address)",
    "CompanyRequired": "CompanyRequired(address)",
    "RoleAlreadyHeld": "RoleAlreadyHeld(address,uint8)",
    "UenRoleTaken": "UenRoleTaken(bytes32,uint8)",
    "InvalidRole": "InvalidRole()",
    "AccessControlUnauthorizedAccount": "AccessControlUnauthorizedAccount(address,bytes32)",
}
_VERIFY_ERROR_SELECTORS = {keccak(text=sig)[:4].hex(): name for name, sig in _VERIFY_ERRORS.items()}
_RECEIPT_TIMEOUT_SECONDS = 60


class VerifyReverted(Exception):
    """verify() was rejected by the contract; `error` is the custom error name when it could be decoded."""

    def __init__(self, error: str | None):
        super().__init__(error or "verify reverted")
        self.error = error


class VerifyTimeout(Exception):
    pass


def revert_error_name(exc: BaseException) -> str | None:
    # web3 surfaces custom errors as ContractCustomError(data) or inside the message text.
    text = " ".join([str(exc), *(str(arg) for arg in exc.args), str(getattr(exc, "data", ""))]).lower()
    for selector, name in _VERIFY_ERROR_SELECTORS.items():
        if selector in text:
            return name
    for name in _VERIFY_ERRORS:
        if name.lower() in text:
            return name
    return None


class ChainWriter:
    """Signs ParticipantRegistry.verify with the verifier key (never exposed through repr or errors)."""

    def __init__(self, settings: Settings | None = None):
        self._settings = settings or get_settings()
        key = self._settings.verifier_private_key.get_secret_value().strip()
        self._account = None
        if key:
            try:
                self._account = Account.from_key(key)
            except ValueError:
                # the library message can echo key material, so drop it.
                raise RuntimeError("VERIFIER_PRIVATE_KEY is not a valid private key") from None
        self._w3 = Web3(
            Web3.HTTPProvider(self._settings.rpc_url, request_kwargs={"timeout": _RPC_TIMEOUT_SECONDS})
        )
        self._lock = threading.Lock()

    @property
    def available(self) -> bool:
        return self._account is not None

    def __repr__(self) -> str:
        return f"ChainWriter(available={self.available})"

    def verify(self, account: str, uen_hash: bytes) -> str:
        """Send verify(account, uenHash) and return the tx hash once it is mined."""
        if self._account is None:
            raise RuntimeError("verifier key is not configured")
        address = self._settings.contract_addresses.get("ParticipantRegistry")
        if not address:
            raise RuntimeError("contract address for ParticipantRegistry is not configured")
        contract = self._w3.eth.contract(address=Web3.to_checksum_address(address), abi=_load_abi("ParticipantRegistry"))
        # one sender nonce at a time: concurrent requests would otherwise reuse it.
        with self._lock:
            try:
                tx = contract.functions.verify(Web3.to_checksum_address(account), uen_hash).build_transaction(
                    {
                        "from": self._account.address,
                        "nonce": self._w3.eth.get_transaction_count(self._account.address, "pending"),
                        "chainId": self._settings.chain_id,
                    }
                )
                signed = self._account.sign_transaction(tx)
                tx_hash = self._w3.eth.send_raw_transaction(signed.raw_transaction)
            except Exception as exc:
                name = revert_error_name(exc)
                if name is None:
                    raise
                raise VerifyReverted(name) from None
        try:
            receipt = self._w3.eth.wait_for_transaction_receipt(tx_hash, timeout=_RECEIPT_TIMEOUT_SECONDS)
        except Exception as exc:
            if type(exc).__name__ == "TimeExhausted":
                raise VerifyTimeout from None
            raise
        if int(receipt["status"]) != 1:
            raise VerifyReverted(None)
        return "0x" + bytes(tx_hash).hex()


@lru_cache
def _default_chain_writer() -> ChainWriter:
    return ChainWriter()


def get_writer() -> ChainWriter:
    return _default_chain_writer()
