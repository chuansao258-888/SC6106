"""Canonical invoice hashing. Must stay byte-for-byte identical to the frontend and Solidity tests.

invoiceKey = keccak256(abi.encode("INVOICECHAIN_V1", supplierUEN, buyerUEN, normInvoiceNo))
dataHash   = keccak256(abi.encode(invoiceKey, amountCents, currency, issueDate, dueDate))
docHash    = sha256(pdfBytes)
Dates are unix seconds at 00:00 UTC.
"""

import hashlib
import re

from eth_abi import encode
from eth_utils import keccak

DOMAIN = "INVOICECHAIN_V1"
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


def invoice_key(supplier_uen: str, buyer_uen: str, invoice_no: str) -> bytes:
    return keccak(
        encode(
            ["string", "string", "string", "string"],
            [DOMAIN, normalize_uen(supplier_uen), normalize_uen(buyer_uen), normalize_invoice_no(invoice_no)],
        )
    )


def data_hash(key: bytes, amount_cents: int, currency: str, issue_date: int, due_date: int) -> bytes:
    return keccak(
        encode(
            ["bytes32", "uint256", "string", "uint64", "uint64"],
            [key, amount_cents, currency.strip().upper(), issue_date, due_date],
        )
    )


def doc_hash(pdf_bytes: bytes) -> bytes:
    return hashlib.sha256(pdf_bytes).digest()
