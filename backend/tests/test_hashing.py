import pytest

from app.hashing import data_hash, invoice_key, normalize_invoice_no


@pytest.mark.parametrize("raw", [" inv-000123 ", "INV/123", "inv_123", "INV 0123", "Inv.123"])
def test_invoice_number_variants_normalise_identically(raw):
    assert normalize_invoice_no(raw) == "INV123"


def test_formatting_variants_share_invoice_key():
    assert invoice_key("201912345a", "T08LL0001K", "inv-0007") == invoice_key(" 201912345A ", "t08ll0001k", "INV7")


def test_amount_change_does_not_change_identity_but_changes_terms():
    key = invoice_key("201912345A", "T08LL0001K", "INV7")
    assert data_hash(key, 100_00, "SGD", 1, 2) != data_hash(key, 100_01, "SGD", 1, 2)


def test_different_buyer_is_a_different_invoice():
    assert invoice_key("201912345A", "BUYER1", "INV7") != invoice_key("201912345A", "BUYER2", "INV7")
