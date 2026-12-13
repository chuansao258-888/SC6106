"use client";

import { useRouter } from "next/navigation";
import { useAccount } from "wagmi";

import { ConnectWallet } from "@/components/ConnectWallet";
import { Btn } from "@/components/ui/Btn";
import { shortAddr } from "@/lib/format";
import { DASHBOARDS, useSession } from "@/lib/session";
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

  const dashboard = session.role ? DASHBOARDS[session.role] : undefined;

  return (
    <>
      {session.status === "signedIn" ? (
        dashboard ? (
          <Btn onClick={() => router.push(dashboard.href)}>Open {dashboard.label}</Btn>
        ) : (
          <span className="text-sm">
            Signed in — no role yet. Use the faucet below; an admin onboarding unlocks a dashboard.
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
