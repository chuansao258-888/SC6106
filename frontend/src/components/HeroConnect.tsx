"use client";

import { useAccount } from "wagmi";

import { ConnectWallet } from "@/components/ConnectWallet";

export function HeroConnect() {
  const { address, isConnected } = useAccount();
  if (!isConnected) {
    return (
      <>
        <ConnectWallet />
        <span className="text-xs text-gneutral">Connect a wallet to enter the registry</span>
      </>
    );
  }
  const short = address ? `${address.slice(0, 6)}…${address.slice(-4)}` : "";
  return (
    <>
      <span className="text-sm">Connected</span>
      <span className="font-mono text-xs text-gtext2">{short}</span>
    </>
  );
}
