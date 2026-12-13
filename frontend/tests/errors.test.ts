import assert from "node:assert/strict";
import test from "node:test";

import {
  financingPoolAbi,
  invoiceRegistryAbi,
  mockStablecoinAbi,
  participantRegistryAbi,
} from "../src/lib/abi.ts";
import { apiMessages, messageFor, revertMessages } from "../src/lib/errors.ts";

const ABIS = {
  mockStablecoinAbi,
  participantRegistryAbi,
  invoiceRegistryAbi,
  financingPoolAbi,
} as const;

test("TC-F02 every custom error in the four ABIs has a plain-English message (UR-02)", () => {
  const checked: string[] = [];
  for (const [abiName, abi] of Object.entries(ABIS)) {
    for (const entry of abi) {
      if (entry.type !== "error") continue;
      checked.push(entry.name);
      const pair = revertMessages[entry.name];
      assert.ok(pair, `${abiName}.${entry.name} missing from revertMessages`);
      assert.ok(pair.title.trim().length > 0, `${entry.name} has an empty title`);
      assert.ok(pair.detail.trim().length > 0, `${entry.name} has an empty detail`);
    }
  }
  assert.ok(checked.length >= 30, `expected every custom error, only saw ${checked.length}`);
});

test("TC-F02 messageFor decodes a ContractFunctionRevertedError-shaped custom error", () => {
  const fake = Object.assign(new Error("The call reverted"), {
    name: "ContractFunctionRevertedError",
    data: {
      name: "FaucetCooldown",
      args: [BigInt(Math.floor(Date.now() / 1000) + 3600)],
    },
  });
  const m = messageFor(fake);
  assert.equal(m.title, "Faucet on cooldown");
  assert.match(m.detail, /claim test tokens again in \d+h \d{2}m|\d+m/);
});

test("TC-F02 messageFor maps API error codes", () => {
  for (const code of [
    "DUPLICATE_INVOICE",
    "INVALID_PDF",
    "INVALID_FIELDS",
    "NONCE_EXPIRED",
    "WRONG_CHAIN",
    "INVALID_SIGNATURE",
    "UNAUTHENTICATED",
    "FORBIDDEN",
    "UEN_MISMATCH",
  ]) {
    assert.ok(apiMessages[code], `${code} missing from apiMessages`);
    const fake = Object.assign(new Error("conflict"), { name: "ApiError", code });
    assert.equal(messageFor(fake).title, apiMessages[code].title);
  }
});

test("MR-F05 new contract and API errors have user-facing messages", () => {
  for (const name of ["SameParty", "UenMismatch", "RoleAlreadyHeld"]) {
    assert.ok(revertMessages[name], `${name} missing from revertMessages`);
    assert.ok(revertMessages[name].title.trim());
    assert.ok(revertMessages[name].detail.trim());
  }
  assert.ok(apiMessages.UEN_MISMATCH);
  assert.equal(messageFor(Object.assign(new Error("conflict"), { name: "ApiError", code: "UEN_MISMATCH" })).title, apiMessages.UEN_MISMATCH.title);
});

test("SS-F01 the identity and role errors have plain-English messages", () => {
  for (const name of ["NotVerified", "CompanyRequired", "NotActive"]) {
    assert.ok(revertMessages[name], `${name} missing from revertMessages`);
    assert.ok(revertMessages[name].title.trim(), `${name} has an empty title`);
    assert.ok(revertMessages[name].detail.trim(), `${name} has an empty detail`);
  }
  for (const code of ["UEN_MISMATCH", "VERIFIER_UNAVAILABLE", "INVALID_FIELDS"]) {
    assert.ok(apiMessages[code], `${code} missing from apiMessages`);
    const fake = Object.assign(new Error("failure"), { name: "ApiError", code });
    assert.equal(messageFor(fake).title, apiMessages[code].title);
  }
});

test("TC-F02 wallet rejection and chain mismatch get their own messages", () => {
  const rejected = Object.assign(new Error("The user rejected the request."), {
    name: "UserRejectedRequestError",
  });
  assert.equal(messageFor(rejected).title, "You cancelled in MetaMask");
  const mismatch = Object.assign(new Error("chain mismatch"), { name: "ChainMismatchError" });
  assert.equal(messageFor(mismatch).title, "Wrong network");
});

test("TC-F02 unknown errors never return an empty message", () => {
  for (const e of [new Error("boom happened"), { message: "weird" }, "raw string", {}, null]) {
    const m = messageFor(e);
    assert.ok(m.title.trim().length > 0, `empty title for ${JSON.stringify(e)}`);
    assert.ok(m.detail.trim().length > 0, `empty detail for ${JSON.stringify(e)}`);
  }
});

test("MR-F05 a revert reported only as text still maps to its message", () => {
  const err = new Error("VM Exception while processing transaction: reverted with custom error 'SameParty()'");
  assert.equal(messageFor(err).title, "Company already on this invoice");
});
