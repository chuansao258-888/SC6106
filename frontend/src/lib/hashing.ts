// Port of backend/app/hashing.py (Tech Spec §2.3, ADR-002). Byte-for-byte
// agreement with InvoiceRegistry and the API; shared vector TC-A02/TC-C08/TC-F01.
// Packages-only imports: `node --test` loads this file directly.

import { encodeAbiParameters, keccak256, sha256, toBytes, type Hex } from "viem";

export const KEY_DOMAIN: Hex = keccak256(toBytes("INVOICECHAIN_INVOICE_KEY_V1"));

// Same character class and same non-greedy prefix as Python's
// re.compile(r"[\s\-/_.]") / re.compile(r"^(.*?)(\d+)$").
const SEPARATORS = /[\s\-/_.]/g;
const NUMERIC_TAIL = /^(.*?)(\d+)$/;

export function normalizeUen(uen: string): string {
  const value = uen.trim().toUpperCase();
  if (!value) throw new Error("UEN must not be empty");
  return value;
}

export function normalizeInvoiceNo(invoiceNo: string): string {
  let value = invoiceNo.replace(SEPARATORS, "").toUpperCase();
  const match = NUMERIC_TAIL.exec(value);
  if (match) {
    const [, prefix, digits] = match;
    value = prefix + (digits.replace(/^0+/, "") || "0");
  }
  if (!value) throw new Error("Invoice number must not be empty");
  return value;
}

export function uenHash(uen: string): Hex {
  return keccak256(toBytes(normalizeUen(uen)));
}

export function invoiceNoHash(invoiceNo: string): Hex {
  return keccak256(toBytes(normalizeInvoiceNo(invoiceNo)));
}

export function invoiceKey(supplierUenHash: Hex, buyerUenHash: Hex, invNoHash: Hex): Hex {
  return keccak256(
    encodeAbiParameters(
      [
        { type: "bytes32" },
        { type: "bytes32" },
        { type: "bytes32" },
        { type: "bytes32" },
      ],
      [KEY_DOMAIN, supplierUenHash, buyerUenHash, invNoHash],
    ),
  );
}

export function docHash(pdfBytes: Uint8Array | Hex): Hex {
  return sha256(pdfBytes);
}

/** docHash of an invoice registered without a document. */
export const NO_DOCUMENT = `0x${"0".repeat(64)}` as const;

export function hasDocument(hash: string | null | undefined): boolean {
  return !!hash && hash.toLowerCase() !== NO_DOCUMENT;
}
