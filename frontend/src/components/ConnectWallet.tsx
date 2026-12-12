"use client";

import { useEffect, useRef, useState } from "react";
import { useAccount, useConnect, useDisconnect } from "wagmi";

import { Btn } from "@/components/ui/Btn";

export function ConnectWallet() {
  const { address, chain, isConnected } = useAccount();
  const { connect, connectors, isPending } = useConnect();
  const { disconnect } = useDisconnect();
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

  if (!isConnected) {
    return (
      <Btn
        onClick={() => connect({ connector: connectors[0] })}
        disabled={isPending || connectors.length === 0}
      >
        {isPending ? "Connecting…" : "Connect MetaMask"}
      </Btn>
    );
  }

  const short = address ? `${address.slice(0, 6)}…${address.slice(-4)}` : "";
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="inline-flex h-9 items-center gap-2 rounded-full border border-gborder bg-gsurface pl-1.5 pr-3 text-sm transition-colors hover:bg-galt"
      >
        <span
          aria-hidden
          className="flex h-6 w-6 items-center justify-center rounded-full bg-gp text-xs font-semibold text-white"
        >
          0x
        </span>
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
            <p className="text-sm font-medium">{chain?.name ?? "Unsupported network"}</p>
            <p className="mt-1 break-all font-mono text-[11px] text-gneutral">{address}</p>
          </div>
          <div className="mx-3 border-t border-gborder" />
          <button
            type="button"
            role="menuitem"
            className="mt-1 w-full rounded-lg px-3 py-2 text-left text-sm text-gerror transition-colors hover:bg-gerror/10"
            onClick={() => {
              setOpen(false);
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
