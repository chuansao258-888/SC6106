export type Role = "admin" | "supplier" | "buyer" | "financier" | "none";
export type BusinessRole = Exclude<Role, "admin" | "none">;
export type DashboardRole = Exclude<Role, "none">;

const BUSINESS_ORDER: readonly BusinessRole[] = ["supplier", "buyer", "financier"];
const ALL_ROLES: readonly Role[] = ["admin", ...BUSINESS_ORDER, "none"];

export function parseRoles(value: unknown): Role[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.some((role) => typeof role !== "string" || !ALL_ROLES.includes(role as Role))) return null;
  const roles = value as Role[];
  if (roles.includes("admin")) return roles.length === 1 ? ["admin"] : null;
  if (roles.includes("none")) return roles.length === 1 ? ["none"] : null;
  const unique = new Set(roles);
  return unique.size === roles.length ? BUSINESS_ORDER.filter((role) => unique.has(role)) : null;
}

export function parseVerifyRoles(value: unknown): Role[] | null {
  if (!value || typeof value !== "object") return null;
  return parseRoles((value as { roles?: unknown }).roles);
}

export function canOpen(roles: readonly Role[], area: DashboardRole): boolean {
  return roles.includes("admin") || roles.includes(area);
}

export function dashboardsFor(roles: readonly Role[]): DashboardRole[] {
  if (roles.includes("admin")) return ["admin"];
  return BUSINESS_ORDER.filter((role) => roles.includes(role));
}
