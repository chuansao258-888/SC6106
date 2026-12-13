"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAccount } from "wagmi";

import { useSession, type Role } from "@/lib/session";
import { useHydrated } from "@/lib/useHydrated";

const TAB_CLS = "inline-flex h-9 items-center rounded-full px-3 text-sm transition-colors no-underline";

// Every visitor sees the same tabs; a role opens its own workspace, an admin
// opens all of them. The rest stay visible but inactive, with the reason on hover.
const TABS: { href: string; label: string; roles: readonly Role[] | null; who: string }[] = [
  { href: "/supplier", label: "Supplier", roles: ["supplier", "admin"], who: "supplier" },
  { href: "/buyer", label: "Buyer", roles: ["buyer", "admin"], who: "buyer" },
  { href: "/financier", label: "Financier", roles: ["financier", "admin"], who: "financier" },
  { href: "/admin", label: "Admin", roles: ["admin"], who: "admin" },
  { href: "/metrics", label: "Metrics", roles: null, who: "" },
];

export function HeaderNav() {
  const pathname = usePathname();
  const { isConnected } = useAccount();
  const session = useSession();
  const hydrated = useHydrated();

  const role = hydrated && isConnected && session.status === "signedIn" ? session.role : null;

  return (
    <>
      {TABS.map((t) => {
        const open = t.roles === null || (role !== null && t.roles.includes(role));
        if (!open) {
          return (
            <span
              key={t.href}
              aria-disabled="true"
              title={role === null ? `Sign in as a ${t.who} to open this` : `Only for ${t.who} accounts`}
              className={`${TAB_CLS} cursor-default text-gneutral/60`}
            >
              {t.label}
            </span>
          );
        }
        const active = pathname === t.href || pathname.startsWith(`${t.href}/`);
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? "page" : undefined}
            className={`${TAB_CLS} ${
              active ? "bg-galt font-medium text-gtext" : "text-gtext2 hover:bg-galt hover:text-gtext"
            }`}
          >
            {t.label}
          </Link>
        );
      })}
    </>
  );
}
