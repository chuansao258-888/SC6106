import assert from "node:assert/strict";
import test from "node:test";

import { roleChoices } from "../src/lib/account.ts";
import type { Role } from "../src/lib/roles.ts";

test("SS-F01 a company with no roles can add all three", () => {
  assert.deepEqual(roleChoices("company", []), [
    { role: "supplier", state: "available" },
    { role: "buyer", state: "available" },
    { role: "financier", state: "available" },
  ]);
});

test("SS-F01 an individual is offered only financier", () => {
  assert.deepEqual(roleChoices("individual", []), [
    { role: "supplier", state: "needs_company" },
    { role: "buyer", state: "needs_company" },
    { role: "financier", state: "available" },
  ]);
});

test("SS-F01 held roles read as held, including one a block would otherwise cover", () => {
  assert.deepEqual(roleChoices("company", ["financier"]), [
    { role: "supplier", state: "available" },
    { role: "buyer", state: "available" },
    { role: "financier", state: "held" },
  ]);
  assert.deepEqual(roleChoices("individual", ["supplier"]), [
    { role: "supplier", state: "held" },
    { role: "buyer", state: "needs_company" },
    { role: "financier", state: "available" },
  ]);
});

test("SS-F01 every identity kind and held-role combination picks the right state", () => {
  const heldSets: Role[][] = [
    [],
    ["supplier"],
    ["buyer"],
    ["financier"],
    ["supplier", "buyer"],
    ["supplier", "financier"],
    ["buyer", "financier"],
    ["supplier", "buyer", "financier"],
  ];
  for (const kind of ["company", "individual"] as const) {
    for (const held of heldSets) {
      const choices = roleChoices(kind, held);
      assert.deepEqual(choices.map((c) => c.role), ["supplier", "buyer", "financier"]);
      for (const { role, state } of choices) {
        const want = held.includes(role)
          ? "held"
          : kind !== "company" && role !== "financier"
            ? "needs_company"
            : "available";
        assert.equal(state, want, `${kind} + held [${held}] -> ${role}`);
      }
    }
  }
});
