"""Read-only chain access over the exported ABIs (Tech Spec §2, plan R6)."""

import json
from functools import lru_cache
from pathlib import Path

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
