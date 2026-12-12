"use client";

// PRD §4.2 X7 + UR-04: top banner for missing MetaMask, wrong chain (one-click
// switch) and the paused state of either registry (FR-14).

import { useMemo } from "react";
import { useAccount, useConnect, useReadContracts, useSwitchChain } from "wagmi";

import { financingPoolAbi, invoiceRegistryAbi } from "@/lib/abi";
import { addressesSafe, targetChain } from "@/lib/contracts";
import { useHydrated } from "@/lib/useHydrated";

const LINK_CLS =
  "font-medium text-gp-hover underline underline-offset-2 hover:text-gp";
const BTN_CLS =
  "inline-flex h-7 items-center rounded-full border border-gwarning/50 bg-gsurface px-3 text-xs font-medium text-gwarning transition-colors hover:bg-gwarning/10";

export function NetworkGuard() {
  const { address, chainId, isConnected } = useAccount();
  const { connectors } = useConnect();
  const { switchChain, isPending: switching } = useSwitchChain();
  // EIP-1193 discovery is client-only; rendering on the server would flash
  // "install MetaMask" during hydration.
  const hydrated = useHydrated();

  const addrs = useMemo(() => addressesSafe(), []);
  const onTargetChain = chainId === targetChain.id;

  const pausedQuery = useReadContracts({
    contracts: addrs
      ? [
          {
            address: addrs.InvoiceRegistry,
            abi: invoiceRegistryAbi,
            functionName: "paused",
          },
          {
            address: addrs.FinancingPool,
            abi: financingPoolAbi,
            functionName: "paused",
          },
        ]
      : [],
    query: {
      enabled: hydrated && !!addrs && !!address && onTargetChain,
      refetchInterval: 30_000,
    },
  });

  const paused =
    pausedQuery.data?.some((r) => r.status === "success" && r.result === true) ?? false;

  if (!hydrated) return null;

  const noWallet = connectors.length === 0;

  return (
    <>
      {noWallet && (
        <div className="border-b border-gerror/30 bg-gerror/10 px-6 py-2 text-sm text-gtext">
          MetaMask is not installed.{" "}
          <a
            className={LINK_CLS}
            href="https://metamask.io/download/"
            target="_blank"
            rel="noreferrer"
          >
            Install MetaMask
          </a>{" "}
          to use the registry.
        </div>
      )}
      {!noWallet && isConnected && chainId !== undefined && !onTargetChain && (
        <div className="flex flex-wrap items-center gap-3 border-b border-gwarning/40 bg-gwarning/10 px-6 py-2 text-sm text-gtext">
          <span>
            Your wallet is not on <strong>{targetChain.name}</strong>. Balances and writes will
            fail until you switch.
          </span>
          <button
            type="button"
            className={BTN_CLS}
            disabled={switching}
            onClick={() => switchChain({ chainId: targetChain.id })}
          >
            {switching ? "Switching…" : `Switch to ${targetChain.name}`}
          </button>
        </div>
      )}
      {paused && (
        <div className="border-b border-gp/30 bg-gp-soft px-6 py-2 text-sm text-gtext">
          System paused: register, list and fund are stopped; repayment stays open.
        </div>
      )}
    </>
  );
}
