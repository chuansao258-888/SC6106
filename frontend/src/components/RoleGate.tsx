"use client";

// PRD §3.2: a role dashboard belongs to its role; an admin may open any of
// them. Otherwise the gate states the reason and offers the right action.

import type { ReactNode } from "react";
import Link from "next/link";
import { useAccount } from "wagmi";

import { ConnectWallet } from "@/components/ConnectWallet";
import { Btn } from "@/components/ui/Btn";
import { PageHead } from "@/components/ui/PageHead";
import { DASHBOARDS, useSession, type Role } from "@/lib/session";
import { useHydrated } from "@/lib/useHydrated";

export const PAGE_SHELL = "mx-auto w-full max-w-[1280px] px-6 py-10";

function Gate({
  kicker,
  title,
  desc,
  children,
}: {
  kicker: string;
  title: string;
  desc: string;
  children?: ReactNode;
}) {
  return (
    <main className={PAGE_SHELL}>
      <PageHead kicker={kicker} title={title} desc={desc} />
      <div className="flex flex-wrap items-center gap-3">{children}</div>
    </main>
  );
}

export function RoleGate({
  role,
  label,
  children,
}: {
  role: Exclude<Role, "none">;
  label: string;
  children: ReactNode;
}) {
  const hydrated = useHydrated();
  const { isConnected } = useAccount();
  const session = useSession();

  // wallet detection is client-only (NetworkGuard follows the same rule)
  if (!hydrated) return <main className={PAGE_SHELL} />;

  if (!isConnected) {
    return (
      <Gate
        kicker="Access"
        title={`${label} needs a wallet`}
        desc="Connect MetaMask, sign in, and this page will show your workspace."
      >
        <ConnectWallet />
      </Gate>
    );
  }

  if (session.status !== "signedIn") {
    return (
      <Gate
        kicker="Access"
        title="Sign in to open the dashboard"
        desc="Sign one message in MetaMask to prove the wallet is yours; your role comes from the participant register."
      >
        <Btn
          disabled={session.status === "signingIn"}
          onClick={() => void session.signIn()}
        >
          {session.status === "signingIn" ? "Confirm in MetaMask…" : "Sign in"}
        </Btn>
        {session.error && (
          <p className="text-xs text-gerror">
            {session.error.title} — {session.error.detail}
          </p>
        )}
      </Gate>
    );
  }

  if (session.role !== role && session.role !== "admin") {
    const own = session.role ? DASHBOARDS[session.role] : undefined;
    return (
      <Gate
        kicker="Access"
        title={
          session.role === "none"
            ? `This wallet is not onboarded as a ${role}`
            : `Signed in as ${session.role}, not ${role}`
        }
        desc={
          session.role === "none"
            ? "An admin must onboard this wallet before it can use the registry. Meanwhile the faucet on the home page still works."
            : `Use the ${session.role} dashboard, or sign in with a wallet onboarded as a ${role}. An admin keeps sight of every page.`
        }
      >
        {own ? (
          <Link
            href={own.href}
            className="inline-flex h-[38px] items-center rounded-md bg-gp px-4 text-sm font-medium text-white no-underline transition-all hover:bg-gp-hover"
          >
            {own.label}
          </Link>
        ) : (
          <Link
            href="/"
            className="inline-flex h-[38px] items-center rounded-md bg-gp px-4 text-sm font-medium text-white no-underline transition-all hover:bg-gp-hover"
          >
            Back to the landing page
          </Link>
        )}
        <Btn tone="quiet" onClick={session.signOut}>
          Sign out
        </Btn>
      </Gate>
    );
  }

  return <>{children}</>;
}
