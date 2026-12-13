"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAccount } from "wagmi";

import { useSession, type Role } from "@/lib/session";
import { useHydrated } from "@/lib/useHydrated";

const LINK_CLS =
  "inline-flex h-9 items-center rounded-full px-3 text-sm transition-colors no-underline";

// An admin may open every dashboard; other roles see their own workspace.
const LINKS: { href: string; label: string; roles: readonly Role[] }[] = [
  { href: "/supplier", label: "Supplier", roles: ["supplier", "admin"] },
  { href: "/buyer", label: "Buyer", roles: ["buyer", "admin"] },
  { href: "/financier", label: "Financier", roles: ["financier", "admin"] },
  { href: "/admin", label: "Admin", roles: ["admin"] },
];

export function HeaderNav() {
  const pathname = usePathname();
  const { isConnected } = useAccount();
  const session = useSession();
  const hydrated = useHydrated();

  const role = hydrated && isConnected && session.status === "signedIn" ? session.role : null;
  const links = [
    ...LINKS.filter((l) => role !== null && l.roles.includes(role)),
    { href: "/metrics", label: "Metrics" },
  ];

  return (
    <>
      {links.map((l) => {
        const active = pathname === l.href || pathname.startsWith(`${l.href}/`);
        return (
          <Link
            key={l.href}
            href={l.href}
            aria-current={active ? "page" : undefined}
            className={`${LINK_CLS} ${
              active ? "bg-galt font-medium text-gtext" : "text-gtext2 hover:bg-galt hover:text-gtext"
            }`}
          >
            {l.label}
          </Link>
        );
      })}
    </>
  );
}
