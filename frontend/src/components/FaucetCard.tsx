"use client";

// FR-19: test-token faucet on `/` — 1,000,000 tSGD once per cooldown window.

import { useEffect, useMemo, useState } from "react";
import { useAccount, useReadContract } from "wagmi";

import { mockStablecoinAbi } from "@/lib/abi";
import { Btn } from "@/components/ui/Btn";
import { TxDialog } from "@/components/ui/TxDialog";
import { addressesSafe, targetChain } from "@/lib/contracts";
import { duration, sgd } from "@/lib/format";
import { useTx } from "@/hooks/useTx";
import { useHydrated } from "@/lib/useHydrated";

const FALLBACK_COOLDOWN_S = 86400n;

export function FaucetCard() {
  const account = useAccount();
  // the wallet can reconnect before this card hydrates; until then render the
  // same disconnected state the server did
  const hydrated = useHydrated();
  const isConnected = hydrated && account.isConnected;
  const address = isConnected ? account.address : undefined;
  const chainId = isConnected ? account.chainId : undefined;
  const addrs = useMemo(() => addressesSafe(), []);
  const tx = useTx();
  // null until mounted: Next 16 (cacheComponents) forbids Date.now() in the
  // prerender path, and the countdown only exists client-side anyway.
  const [now, setNow] = useState<number | null>(null);
  // Claim time seen by this page (unix s). A load-balanced public RPC can
  // answer the post-claim lastFaucet read from a node behind the claim block,
  // which would offer a second claim that reverts with FaucetCooldown.
  const [claimed, setClaimed] = useState<{ address: string; at: bigint } | null>(null);

  // keep the cooldown countdown moving without a refetch storm
  useEffect(() => {
    const first = setTimeout(() => setNow(Date.now()), 100);
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, []);

  const enabled = !!address && !!addrs && chainId === targetChain.id;

  const balance = useReadContract({
    address: addrs?.MockStablecoin,
    abi: mockStablecoinAbi,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    query: { enabled },
  });
  const lastFaucet = useReadContract({
    address: addrs?.MockStablecoin,
    abi: mockStablecoinAbi,
    functionName: "lastFaucet",
    args: address ? [address] : undefined,
    query: { enabled },
  });
  const cooldown = useReadContract({
    address: addrs?.MockStablecoin,
    abi: mockStablecoinAbi,
    functionName: "FAUCET_COOLDOWN",
    query: { enabled: !!addrs && chainId === targetChain.id },
  });

  const chainLast = (lastFaucet.data as bigint | undefined) ?? 0n;
  const localLast = claimed && claimed.address === address ? claimed.at : 0n;
  const readyAt =
    (chainLast > localLast ? chainLast : localLast) +
    ((cooldown.data as bigint | undefined) ?? FALLBACK_COOLDOWN_S);
  const remainingMs = now === null ? 0 : Number(readyAt) * 1000 - now;
  const onCooldown = isConnected && remainingMs > 0;

  const claim = async () => {
    if (!addrs) return;
    const ok = await tx.run([
      {
        label: "Claim tSGD",
        to: addrs.MockStablecoin,
        abi: mockStablecoinAbi,
        functionName: "faucet",
        args: [],
      },
    ]);
    if (ok) {
      if (address) setClaimed({ address, at: BigInt(Math.floor(Date.now() / 1000)) });
      await Promise.all([balance.refetch(), lastFaucet.refetch()]);
      setNow(Date.now());
    }
  };

  return (
    <div className="rounded-xl border border-gborder bg-gsurface p-6">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base">Test tokens</h2>
        <span className="text-[11px] uppercase tracking-[0.08em] text-gneutral">{targetChain.name}</span>
      </div>
      <p className="mt-1.5 text-sm text-gtext2">
        tSGD is the settlement token for the demo. The faucet grants 1,000,000 tSGD once per
        cooldown window.
      </p>
      <div className="mt-4 flex items-baseline gap-2">
        <span className="tnum text-[28px] font-semibold tracking-[-0.03em]">
          {balance.data !== undefined ? sgd(balance.data as bigint) : "—"}
        </span>
        <span className="text-xs text-gneutral">balance</span>
      </div>
      <div className="mt-5">
        {!addrs ? (
          <p className="text-sm text-gerror">
            This deployment has no contract addresses configured.
          </p>
        ) : !isConnected ? (
          <p className="text-sm text-gtext2">Connect MetaMask to claim test tokens.</p>
        ) : chainId !== targetChain.id ? (
          <p className="text-sm text-gtext2">Switch to {targetChain.name} to use the faucet.</p>
        ) : onCooldown ? (
          <p className="text-sm">
            <span className="font-medium">Next claim in {duration(remainingMs)}</span>
            <span className="ml-1.5 text-gneutral">(the faucet grants once every 24 h)</span>
          </p>
        ) : (
          <Btn onClick={() => void claim()} disabled={tx.active}>
            Get 1,000,000 tSGD
          </Btn>
        )}
      </div>
      {tx.active && tx.phase !== null && (
        <TxDialog
          title="Faucet · 1,000,000 tSGD"
          body="Approve the claim in MetaMask."
          phase={tx.phase}
          hash={tx.hash}
          error={tx.error}
          finished={tx.finished}
          onClose={tx.reset}
          onCancel={tx.reset}
        />
      )}
    </div>
  );
}
