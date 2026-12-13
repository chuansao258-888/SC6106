"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAccount } from "wagmi";

import { useSession } from "@/lib/session";
import { withArticle } from "@/lib/format";
import { canOpen, type DashboardRole } from "@/lib/roles";
import { useHydrated } from "@/lib/useHydrated";

const TAB_CLS = "inline-flex h-9 items-center rounded-full px-3 text-sm transition-colors no-underline";

// Every visitor sees the same tabs; a role opens its own workspace, an admin
// opens all of them. The rest stay visible but inactive, with the reason on
// hover. Account opens for any signed-in wallet; Metrics stays public.
const TABS: { href: string; label: string; role: DashboardRole | null; who: string; account?: boolean }[] = [
  { href: "/supplier", label: "Supplier", role: "supplier", who: "supplier" },
  { href: "/buyer", label: "Buyer", role: "buyer", who: "buyer" },
  { href: "/financier", label: "Financier", role: "financier", who: "financier" },
  { href: "/admin", label: "Admin", role: "admin", who: "admin" },
  { href: "/account", label: "Account", role: null, who: "", account: true },
  { href: "/metrics", label: "Metrics", role: null, who: "" },
];

export function HeaderNav() {
  const pathname = usePathname();
  const { isConnected } = useAccount();
  const session = useSession();
  const hydrated = useHydrated();

  const signedIn = hydrated && isConnected && session.status === "signedIn";
  const roles = signedIn ? session.roles : [];

  return (
    <>
      {TABS.map((t) => {
        const open = t.account ? signedIn : t.role === null || canOpen(roles, t.role);
        if (!open) {
          return (
            <span
              key={t.href}
              aria-disabled="true"
              title={
                t.account
                  ? "Sign in to choose your roles"
                  : roles.length === 0
                    ? `Sign in as ${withArticle(t.who)} to open this`
                    : `Only for ${t.who} accounts`
              }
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
