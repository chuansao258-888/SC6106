import assert from "node:assert/strict";
import test from "node:test";

import { canOpen, dashboardsFor, parseRoles, parseVerifyRoles } from "../src/lib/roles.ts";

test("MR-F01 parses verify roles in business order and keeps admin exclusive", () => {
  assert.deepEqual(parseVerifyRoles({ roles: ["financier", "supplier", "buyer"] }), ["supplier", "buyer", "financier"]);
  assert.deepEqual(parseVerifyRoles({ roles: ["admin"] }), ["admin"]);
  assert.equal(parseVerifyRoles({ role: "supplier" }), null);
  assert.equal(parseVerifyRoles({ roles: ["admin", "supplier"] }), null);
  assert.equal(parseRoles(["supplier", "supplier"]), null);
  assert.deepEqual(parseRoles(["none"]), ["none"]);
});

test("MR-F01 canOpen covers every role set", () => {
  const cases = [
    { roles: ["none"] as const, expected: [false, false, false, false] },
    { roles: ["supplier"] as const, expected: [true, false, false, false] },
    { roles: ["buyer"] as const, expected: [false, true, false, false] },
    { roles: ["financier"] as const, expected: [false, false, true, false] },
    { roles: ["supplier", "buyer"] as const, expected: [true, true, false, false] },
    { roles: ["supplier", "buyer", "financier"] as const, expected: [true, true, true, false] },
    { roles: ["admin"] as const, expected: [true, true, true, true] },
  ];
  for (const { roles, expected } of cases) {
    assert.deepEqual([canOpen(roles, "supplier"), canOpen(roles, "buyer"), canOpen(roles, "financier"), canOpen(roles, "admin")], expected);
  }
});

test("MR-F01 dashboards returns one link per held business role", () => {
  assert.deepEqual(dashboardsFor(["supplier", "financier"]), ["supplier", "financier"]);
  assert.deepEqual(dashboardsFor(["admin"]), ["admin"]);
  assert.deepEqual(dashboardsFor(["none"]), []);
});
