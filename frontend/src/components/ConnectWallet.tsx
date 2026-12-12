"use client";

import { useAccount, useConnect, useDisconnect } from "wagmi";

export function ConnectWallet() {
  const { address, chain, isConnected } = useAccount();
  const { connect, connectors, isPending } = useConnect();
  const { disconnect } = useDisconnect();

  if (isConnected) {
    return (
      <div className="flex items-center gap-3 text-sm">
        <span className="font-mono">{address?.slice(0, 6)}…{address?.slice(-4)}</span>
        <span className="text-neutral-500">{chain?.name ?? "Unsupported network"}</span>
        <button className="rounded border px-3 py-1" onClick={() => disconnect()}>
          Disconnect
        </button>
      </div>
    );
  }

  return (
    <button
      className="rounded bg-neutral-900 px-4 py-2 text-white disabled:opacity-50"
      disabled={isPending}
      onClick={() => connect({ connector: connectors[0] })}
    >
      {isPending ? "Connecting…" : "Connect MetaMask"}
    </button>
  );
}
