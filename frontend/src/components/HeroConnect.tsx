"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAccount } from "wagmi";

import { ConnectWallet } from "@/components/ConnectWallet";
import { Btn } from "@/components/ui/Btn";
import { shortAddr } from "@/lib/format";
import { DASHBOARDS, useSession } from "@/lib/session";
import { dashboardsFor } from "@/lib/roles";
import { useHydrated } from "@/lib/useHydrated";

export function HeroConnect() {
  const router = useRouter();
  const { address, isConnected } = useAccount();
  const session = useSession();
  const hydrated = useHydrated();

  if (!hydrated || !isConnected) {
    return (
      <>
        <ConnectWallet />
        <span className="text-xs text-gneutral">Connect a wallet to enter the registry</span>
      </>
    );
  }

  const dashboards = dashboardsFor(session.roles).map((role) => DASHBOARDS[role]).filter((item) => item !== undefined);

  return (
    <>
      {session.status === "signedIn" ? (
        dashboards.length > 0 ? (
          dashboards.map((dashboard) => <Btn key={dashboard.href} onClick={() => router.push(dashboard.href)}>Open {dashboard.label}</Btn>)
        ) : (
          <span className="text-sm">
            Signed in — no role yet.{" "}
            <Link href="/account" className="text-gp hover:underline">
              Choose your roles
            </Link>{" "}
            on your account page; the faucet below works either way.
          </span>
        )
      ) : (
        <Btn
          disabled={session.status === "signingIn"}
          onClick={() => void session.signIn()}
        >
          {session.status === "signingIn" ? "Confirm in MetaMask…" : "Sign in"}
        </Btn>
      )}
      {session.status === "signedOut" && session.error && (
        <span className="text-xs text-gerror">
          {session.error.title} — {session.error.detail}
        </span>
      )}
      <span className="font-mono text-xs text-gtext2">{shortAddr(address)}</span>
    </>
  );
}
