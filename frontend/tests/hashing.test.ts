import assert from "node:assert/strict";
import test from "node:test";

import { toBytes } from "viem";

import {
  KEY_DOMAIN,
  NO_DOCUMENT,
  hasDocument,
  docHash,
  invoiceKey,
  invoiceNoHash,
  normalizeInvoiceNo,
  uenHash,
} from "../src/lib/hashing.ts";

// Shared vector (TC-A02 / TC-C08 / TC-F01) — these literals are the contract.
const SUPPLIER_UEN = " 201912345a ";
const SUPPLIER_HASH = "0x1c24c66bdb968f9c551b0fa00c130758fa58d89c49849cb4dde554efa27ace12";
const BUYER_UEN = "T09LL0001B";
const BUYER_HASH = "0x27d3d24e2f287419aa18f9403613ca5dc29165975a109a087883b25366b30142";
const INVOICE_NO = "inv-0007";
const INVOICE_NO_HASH = "0xba8a91ec24aee71647c22edb0871f78ff06de6a62b0f2a0ec48c3416dbcbb6d4";
const INVOICE_KEY = "0x5c78df1e963f0f4da11afae980bc37b3f2225c5b6af113aef2a27922e364ceee";
const DOC_INPUT = "%PDF-1.4 test";
const DOC_HASH = "0xd663640088750cf16276d623c2588d7233f2b84b45f4b2e20832f47b16aa5618";
const KEY_DOMAIN_EXPECTED = "0xfc017076aa07aead5a19ff63cf1e37ce247a674564cf1f051c1e9131b07fde97";

test("TC-F01 uenHash normalises then keccak-matches the shared vector (supplier)", () => {
  assert.equal(uenHash(SUPPLIER_UEN), SUPPLIER_HASH);
});

test("TC-F01 uenHash matches the shared vector (buyer)", () => {
  assert.equal(uenHash(BUYER_UEN), BUYER_HASH);
});

test("TC-F01 invoiceNoHash matches the shared vector", () => {
  assert.equal(invoiceNoHash(INVOICE_NO), INVOICE_NO_HASH);
});

test("TC-F01 invoiceKey matches the shared vector", () => {
  assert.equal(invoiceKey(uenHash(SUPPLIER_UEN), uenHash(BUYER_UEN), invoiceNoHash(INVOICE_NO)), INVOICE_KEY);
});

test("TC-F01 docHash is sha256 of the bytes", () => {
  assert.equal(docHash(toBytes(DOC_INPUT)), DOC_HASH);
});

test("TC-F01 KEY_DOMAIN matches the shared vector", () => {
  assert.equal(KEY_DOMAIN, KEY_DOMAIN_EXPECTED);
});

test("TC-F01 invoice number variants of TC-A02 normalise to INV123", () => {
  for (const variant of [" inv-000123 ", "INV/123", "inv_123", "INV 0123", "Inv.123"]) {
    assert.equal(normalizeInvoiceNo(variant), "INV123", `normalize("${variant}")`);
    assert.equal(invoiceNoHash(variant), invoiceNoHash("INV123"), `hash("${variant}")`);
  }
});

test("TC-F01 an all-zero docHash means no document", () => {
  assert.equal(hasDocument(NO_DOCUMENT), false);
  assert.equal(hasDocument(null), false);
  assert.equal(hasDocument(docHash(new TextEncoder().encode("%PDF-1.4 test"))), true);
});
