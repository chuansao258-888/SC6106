"""Canonical invoice hashing (Tech Spec §2.3, ADR-002).

Must match InvoiceRegistry and the frontend byte for byte:
    uenHash       = keccak256(bytes(normUEN))
    invoiceNoHash = keccak256(bytes(normInvoiceNo))
    invoiceKey    = keccak256(abi.encode(KEY_DOMAIN, supplierUenHash, buyerUenHash, invoiceNoHash))
    KEY_DOMAIN    = keccak256("INVOICECHAIN_INVOICE_KEY_V1")
    docHash       = sha256(pdfBytes)
"""

import hashlib
import re

from eth_abi import encode
from eth_utils import keccak

KEY_DOMAIN = keccak(text="INVOICECHAIN_INVOICE_KEY_V1")
_SEPARATORS = re.compile(r"[\s\-/_.]")
_NUMERIC_TAIL = re.compile(r"^(.*?)(\d+)$")


def normalize_uen(uen: str) -> str:
    value = uen.strip().upper()
    if not value:
        raise ValueError("UEN must not be empty")
    return value


def normalize_invoice_no(invoice_no: str) -> str:
    value = _SEPARATORS.sub("", invoice_no).upper()
    match = _NUMERIC_TAIL.match(value)
    if match:
        prefix, digits = match.groups()
        value = prefix + (digits.lstrip("0") or "0")
    if not value:
        raise ValueError("Invoice number must not be empty")
    return value


def uen_hash(uen: str) -> bytes:
    return keccak(text=normalize_uen(uen))


def invoice_no_hash(invoice_no: str) -> bytes:
    return keccak(text=normalize_invoice_no(invoice_no))


def invoice_key(supplier_uen_hash: bytes, buyer_uen_hash: bytes, inv_no_hash: bytes) -> bytes:
    return keccak(
        encode(
            ["bytes32", "bytes32", "bytes32", "bytes32"],
            [KEY_DOMAIN, supplier_uen_hash, buyer_uen_hash, inv_no_hash],
        )
    )


def doc_hash(pdf_bytes: bytes) -> bytes:
    return hashlib.sha256(pdf_bytes).digest()
