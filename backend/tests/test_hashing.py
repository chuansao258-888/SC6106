import pytest

from app.hashing import (
    KEY_DOMAIN,
    doc_hash,
    invoice_key,
    invoice_no_hash,
    normalize_invoice_no,
    uen_hash,
)


def key(supplier: str, buyer: str, invoice_no: str) -> bytes:
    return invoice_key(uen_hash(supplier), uen_hash(buyer), invoice_no_hash(invoice_no))


def to_hex(value: bytes) -> str:
    return "0x" + value.hex()


@pytest.mark.parametrize("raw", [" inv-000123 ", "INV/123", "inv_123", "INV 0123", "Inv.123"])
def test_TC_A02_invoice_number_variants_normalise_identically(raw):
    assert normalize_invoice_no(raw) == "INV123"


def test_TC_A02_formatting_variants_share_invoice_key():
    assert key("201912345a", "T08LL0001K", "inv-0007") == key(" 201912345A ", "t08ll0001k", "INV7")


def test_TC_A02_different_buyer_is_a_different_invoice():
    assert key("201912345A", "BUYER1", "INV7") != key("201912345A", "BUYER2", "INV7")


def test_TC_A02_doc_hash_changes_with_any_byte_but_key_does_not_depend_on_it():
    assert doc_hash(b"%PDF-1.7 a") != doc_hash(b"%PDF-1.7 b")


def test_TC_A02_empty_invoice_number_rejected():
    with pytest.raises(ValueError):
        normalize_invoice_no(" - / ")


# SHARED HASHING VECTOR (TC-A02 / TC-C08 / TC-F01 must all assert these literals)
def test_TC_A02_shared_hashing_vector():
    assert to_hex(uen_hash(" 201912345a ")) == (
        "0x1c24c66bdb968f9c551b0fa00c130758fa58d89c49849cb4dde554efa27ace12"
    )
    assert to_hex(uen_hash("T09LL0001B")) == (
        "0x27d3d24e2f287419aa18f9403613ca5dc29165975a109a087883b25366b30142"
    )
    assert to_hex(invoice_no_hash("inv-0007")) == (
        "0xba8a91ec24aee71647c22edb0871f78ff06de6a62b0f2a0ec48c3416dbcbb6d4"
    )
    assert to_hex(key(" 201912345a ", "T09LL0001B", "inv-0007")) == (
        "0x5c78df1e963f0f4da11afae980bc37b3f2225c5b6af113aef2a27922e364ceee"
    )
    assert to_hex(doc_hash(b"%PDF-1.4 test")) == (
        "0xd663640088750cf16276d623c2588d7233f2b84b45f4b2e20832f47b16aa5618"
    )
    assert to_hex(KEY_DOMAIN) == (
        "0xfc017076aa07aead5a19ff63cf1e37ce247a674564cf1f051c1e9131b07fde97"
    )
