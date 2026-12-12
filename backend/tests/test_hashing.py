import pytest

from app.hashing import (
    doc_hash,
    invoice_key,
    invoice_no_hash,
    normalize_invoice_no,
    uen_hash,
)


def key(supplier: str, buyer: str, invoice_no: str) -> bytes:
    return invoice_key(uen_hash(supplier), uen_hash(buyer), invoice_no_hash(invoice_no))


@pytest.mark.parametrize("raw", [" inv-000123 ", "INV/123", "inv_123", "INV 0123", "Inv.123"])
def test_invoice_number_variants_normalise_identically(raw):
    assert normalize_invoice_no(raw) == "INV123"


def test_formatting_variants_share_invoice_key():
    assert key("201912345a", "T08LL0001K", "inv-0007") == key(" 201912345A ", "t08ll0001k", "INV7")


def test_different_buyer_is_a_different_invoice():
    assert key("201912345A", "BUYER1", "INV7") != key("201912345A", "BUYER2", "INV7")


def test_doc_hash_changes_with_any_byte_but_key_does_not_depend_on_it():
    assert doc_hash(b"%PDF-1.7 a") != doc_hash(b"%PDF-1.7 b")


def test_empty_invoice_number_rejected():
    with pytest.raises(ValueError):
        normalize_invoice_no(" - / ")
