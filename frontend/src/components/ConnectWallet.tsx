"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useAccount, useConnect, useDisconnect } from "wagmi";

import { Btn } from "@/components/ui/Btn";
import { MetaPill } from "@/components/ui/MetaPill";
import { shortAddr } from "@/lib/format";
import { ROLE_BADGE_CLS, useSession } from "@/lib/session";
import { dashboardsFor } from "@/lib/roles";
import { useHydrated } from "@/lib/useHydrated";

export function ConnectWallet() {
  const { address, chain, isConnected } = useAccount();
  const { connectors } = useConnect();
  const { disconnect } = useDisconnect();
  const session = useSession();
  // an already-authorized wallet connects before hydration; rendering that state
  // in the first client pass mismatches the prerendered button
  const hydrated = useHydrated();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    addEventListener("mousedown", onDoc);
    addEventListener("keydown", onKey);
    return () => {
      removeEventListener("mousedown", onDoc);
      removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!hydrated || !isConnected) {
    return (
      <Btn
        onClick={() => void session.connectAndSignIn()}
        disabled={session.connecting || connectors.length === 0}
      >
        {session.connecting ? "Connecting…" : "Connect & sign in"}
      </Btn>
    );
  }

  const short = shortAddr(address);
  const dashboards = dashboardsFor(session.roles);
  const signedIn = session.status === "signedIn";

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="inline-flex h-9 items-center gap-2 rounded-full border border-gborder bg-gsurface px-3 text-sm transition-colors hover:bg-galt"
      >
        <span className="font-mono text-xs text-gtext2">{short}</span>
        <span aria-hidden className={`text-gneutral transition-transform ${open ? "rotate-180" : ""}`}>
          ▾
        </span>
      </button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 top-full z-50 mt-3 w-64 rounded-xl border border-gborder bg-gsurface p-1.5 shadow-lg"
        >
          <div className="px-3 py-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-medium">{chain?.name ?? "Unsupported network"}</p>
              {signedIn && session.roles.map((role) => <MetaPill key={role} cls={ROLE_BADGE_CLS[role]}>{role}</MetaPill>)}
            </div>
            <p className="mt-1 break-all font-mono text-[11px] text-gneutral">{address}</p>
          </div>

          {session.status === "signedIn" ? (
            <nav className="mt-1">
              {dashboards.length === 0 && (
                <Link
                  href="/account"
                  role="menuitem"
                  onClick={() => setOpen(false)}
                  className="block rounded-lg px-3 py-2 text-sm font-medium text-gtext transition-colors hover:bg-galt no-underline"
                >
                  Choose your roles
                </Link>
              )}
              {dashboards.map((role) => {
                const dashboard = { admin: "Admin dashboard", supplier: "Supplier dashboard", buyer: "Buyer dashboard", financier: "Financier dashboard" }[role];
                const href = `/${role}`;
                return (
                <Link
                  key={role}
                  href={href}
                  role="menuitem"
                  onClick={() => setOpen(false)}
                  className="block rounded-lg px-3 py-2 text-sm text-gtext transition-colors hover:bg-galt no-underline"
                >
                  {dashboard}
                </Link>
                );
              })}
              <Link
                href="/metrics"
                role="menuitem"
                onClick={() => setOpen(false)}
                className="block rounded-lg px-3 py-2 text-sm text-gtext transition-colors hover:bg-galt no-underline"
              >
                Metrics
              </Link>
            </nav>
          ) : (
            <div className="px-1.5 py-1">
              <Btn
                tone="outline"
                className="w-full"
                disabled={session.status === "signingIn"}
                onClick={() => void session.signIn()}
              >
                {session.status === "signingIn" ? "Confirm in MetaMask…" : "Sign in"}
              </Btn>
              {session.error && (
                <p className="mt-1.5 px-1.5 text-xs text-gerror">
                  {session.error.title} — {session.error.detail}
                </p>
              )}
            </div>
          )}

          <div className="mx-3 border-t border-gborder" />
          <button
            type="button"
            role="menuitem"
            className="mt-1 w-full rounded-lg px-3 py-2 text-left text-sm text-gerror transition-colors hover:bg-gerror/10"
            onClick={() => {
              // one action leaves both: the stored session and the wallet connection
              setOpen(false);
              session.signOut();
              disconnect();
            }}
          >
            Disconnect
          </button>
        </div>
      )}
    </div>
  );
}
