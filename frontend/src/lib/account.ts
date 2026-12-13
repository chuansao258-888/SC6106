// Role picker states for the account page: what the wallet holds, what it can
// add next, and what is blocked on a company identity. Pure so `node --test`
// covers every combination without rendering.

import type { BusinessRole, Role } from "./roles.ts";
import type { IdentityKind } from "./types.ts";

export type { IdentityKind };
export type RoleChoiceState = "held" | "available" | "needs_company";

export interface RoleChoice {
  role: BusinessRole;
  state: RoleChoiceState;
}

const PICK_ORDER: readonly BusinessRole[] = ["supplier", "buyer", "financier"];
// Only companies may hold these two; financier accepts any verified identity.
const COMPANY_ONLY: readonly BusinessRole[] = ["supplier", "buyer"];

export function roleChoices(kind: IdentityKind, held: readonly Role[]): RoleChoice[] {
  return PICK_ORDER.map((role) => ({
    role,
    state: held.includes(role)
      ? "held"
      : kind !== "company" && COMPANY_ONLY.includes(role)
        ? "needs_company"
        : "available",
  }));
}
