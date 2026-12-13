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

// Mirrors the backend gate: verification.py `_UEN_FORMAT` after hashing.py's
// `normalize_uen` (trim + upper-case).
const UEN_FORMAT = /^(\d{8}[A-Z]|\d{9}[A-Z]|[TSR]\d{2}[A-Z]{2}\d{4}[A-Z])$/;

/** Trimmed, upper-cased UEN, or null when the format is not recognised (LB-01). */
export function normalizeUenInput(raw: string): string | null {
  const value = raw.trim().toUpperCase();
  return UEN_FORMAT.test(value) ? value : null;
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
