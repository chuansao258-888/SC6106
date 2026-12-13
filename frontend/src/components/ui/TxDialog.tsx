"use client";

import { useEffect } from "react";
import type { Hex } from "viem";

import { Btn } from "@/components/ui/Btn";
import { MetaPill } from "@/components/ui/MetaPill";
import { explorerTxUrl, targetChain } from "@/lib/contracts";
import type { MessagePair } from "@/lib/errors";
import { shortAddr } from "@/lib/format";

const STEPS = ["Waiting for signature", "Pending on {chain}", "Confirmed", "Indexed"];

export type TxPhase = 0 | 1 | 2 | 3;

export function TxDialog({
  title,
  body,
  phase,
  onSign,
  onCancel,
  hash,
  error,
  finished,
  onClose,
  steps,
  stepIndex = 0,
  lagged = false,
}: {
  title: string;
  body?: string;
  phase: TxPhase;
  onSign?: () => void;
  onCancel?: () => void;
  hash?: Hex | null;
  error?: MessagePair | null;
  /** sequence fully done (confirmed, or indexed when indexing is awaited) */
  finished?: boolean;
  onClose?: () => void;
  /** labels for multi-write sequences (e.g. approve then fund) */
  steps?: string[];
  stepIndex?: number;
  /** confirmed on chain, but the API index has not caught up within the window */
  lagged?: boolean;
}) {
  // UR-03: Escape dismisses once the wallet prompt is gone; during phase 0 the
  // wallet itself owns the cancel action.
  useEffect(() => {
    if (phase === 0 || !onClose) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [phase, onClose]);

  const explorer = hash ? explorerTxUrl(hash) : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Wallet transaction"
    >
      <div className="w-full max-w-md rounded-xl border border-gborder bg-gsurface p-6 shadow-lg">
        <div className="mb-1 flex items-center justify-between gap-3">
          <h2 className="text-lg">{title}</h2>
          <MetaPill cls="bg-gp-soft text-gp-hover">{targetChain.name}</MetaPill>
        </div>
        {body && <p className="text-sm text-gtext2">{body}</p>}
        {steps && steps.length > 1 && !error && (
          <p className="mt-1 text-xs text-gneutral">
            Step {stepIndex + 1} of {steps.length}: {steps[stepIndex]}
          </p>
        )}
        <ol className="mt-4 space-y-2.5">
          {STEPS.map((label, i) => (
            <li key={label} className="flex items-center gap-3 text-sm">
              <span
                aria-hidden
                className={`flex h-5 w-5 items-center justify-center rounded-full border text-[10px] font-medium ${
                  i < phase
                    ? "border-gsuccess bg-gsuccess/10 text-gsuccess"
                    : i === phase && !error
                      ? "border-gp bg-gp text-white"
                      : "border-gborder text-gneutral"
                }`}
              >
                {i < phase ? "✓" : i + 1}
              </span>
              <span className={i <= phase ? "text-gtext" : "text-gneutral"}>
                {label.replace("{chain}", targetChain.name)}
              </span>
            </li>
          ))}
        </ol>
        {hash && (
          <div className="mt-4 rounded-md border border-gborder bg-galt px-3 py-2 font-mono text-[11px] text-gtext2">
            {explorer ? (
              <a
                href={explorer}
                target="_blank"
                rel="noreferrer"
                className="text-gp hover:underline"
              >
                {shortAddr(hash)} · View on explorer
              </a>
            ) : (
              <span className="break-all" title={hash}>
                {hash}
              </span>
            )}
          </div>
        )}
        {error && (
          <div className="mt-4 rounded-md border border-gerror/40 bg-gerror/5 px-3 py-2.5">
            <p className="text-sm font-medium text-gerror">{error.title}</p>
            <p className="mt-0.5 text-sm text-gtext2">{error.detail}</p>
          </div>
        )}
        <div className="mt-6 flex justify-end gap-2">
          {error ? (
            onClose && (
              <Btn tone="outline" onClick={onClose}>
                Close
              </Btn>
            )
          ) : phase === 0 ? (
            <>
              <Btn tone="quiet" onClick={onCancel}>
                Cancel
              </Btn>
              <Btn onClick={onSign}>Sign in Wallet</Btn>
            </>
          ) : finished ? (
            <>
              <span className="mr-auto self-center text-sm text-gsuccess">
                {phase === 3
                  ? "Done — the ledger updated."
                  : lagged
                    ? "Confirmed on chain; the page will update shortly."
                    : "Done on chain."}
              </span>
              {onClose && <Btn onClick={onClose}>Done</Btn>}
            </>
          ) : (
            <span className="text-sm text-gtext2">Completing on testnet…</span>
          )}
        </div>
      </div>
    </div>
  );
}
