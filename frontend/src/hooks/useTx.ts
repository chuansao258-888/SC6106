"use client";

// UR-03: one dialog drives a whole write sequence (approve -> fund):
// 0 waiting for signature -> 1 pending -> 2 confirmed -> 3 indexed (optional).

import { useCallback, useRef, useState } from "react";
import type { Abi, Address, Hex, TransactionReceipt } from "viem";
import { useAccount, usePublicClient, useWriteContract } from "wagmi";

import type { TxPhase } from "@/components/ui/TxDialog";
import { messageFor, type MessagePair } from "@/lib/errors";
import { preflightWrite } from "@/lib/preflight";

export interface TxStep {
  label: string;
  to: Address;
  abi: Abi;
  functionName: string;
  args?: readonly unknown[];
  value?: bigint;
}

export interface RunOptions {
  /** receives each mined receipt, so callers can read logs (e.g. the new tokenId) */
  onStep?: (receipt: TransactionReceipt, index: number) => void;
  /**
   * Poll the API until the change is visible; resolves false when the index
   * has not caught up within the window (the tx itself did confirm).
   */
  waitIndexed?: () => Promise<boolean>;
}

export interface UseTxResult {
  active: boolean;
  phase: TxPhase | null;
  hash: Hex | null;
  error: MessagePair | null;
  steps: string[];
  stepIndex: number;
  finished: boolean;
  /** finished on chain but the index has not caught up yet */
  lagged: boolean;
  /** resolves true when the sequence completed; keeps the dialog open on error */
  run: (steps: TxStep[], opts?: RunOptions) => Promise<boolean>;
  reset: () => void;
}

export function useTx(): UseTxResult {
  const { writeContractAsync } = useWriteContract();
  const publicClient = usePublicClient();
  const connectedAddress = useAccount().address;
  const [phase, setPhase] = useState<TxPhase | null>(null);
  const [hash, setHash] = useState<Hex | null>(null);
  const [error, setError] = useState<MessagePair | null>(null);
  const [steps, setSteps] = useState<string[]>([]);
  const [stepIndex, setStepIndex] = useState(0);
  const [active, setActive] = useState(false);
  const [finished, setFinished] = useState(false);
  const [lagged, setLagged] = useState(false);
  // Bumps on reset so a write the user dismissed cannot resurrect the dialog.
  const runId = useRef(0);

  const reset = useCallback(() => {
    runId.current += 1;
    setActive(false);
    setPhase(null);
    setHash(null);
    setError(null);
    setStepIndex(0);
    setFinished(false);
    setLagged(false);
  }, []);

  const run = useCallback<UseTxResult["run"]>(
    async (txSteps, opts) => {
      if (!publicClient) {
        setError({
          title: "No network connection",
          detail: "The app cannot reach the chain. Check the network configuration and retry.",
        });
        setActive(true);
        return false;
      }
      const id = ++runId.current;
      const stale = () => runId.current !== id;

      setSteps(txSteps.map((s) => s.label));
      setStepIndex(0);
      setHash(null);
      setError(null);
      setFinished(false);
      setLagged(false);
      setActive(true);
      setPhase(0);

      // LB-02a: later steps simulate at the previous receipt's block, never at
      // latest, so a stale load-balanced RPC node cannot fake a revert.
      let previousReceipt: TransactionReceipt | undefined;
      for (let i = 0; i < txSteps.length; i++) {
        const step = txSteps[i];
        setStepIndex(i);
        setPhase(0);
        try {
          // LB-02: a step that would revert is caught here, before MetaMask opens.
          if (connectedAddress) {
            const blocked = await preflightWrite(publicClient, connectedAddress, {
              to: step.to,
              abi: step.abi,
              functionName: step.functionName,
              args: step.args ?? [],
              value: step.value,
            }, previousReceipt?.blockNumber);
            if (stale()) return false;
            if (blocked) {
              setError(blocked);
              return false;
            }
          }
          const txHash = await writeContractAsync({
            address: step.to,
            abi: step.abi,
            functionName: step.functionName,
            args: step.args ?? [],
            value: step.value,
          });
          if (stale()) return false;
          setHash(txHash);
          setPhase(1);
          const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
          if (stale()) return false;
          if (receipt.status !== "success") {
            setError({
              title: "Transaction reverted",
              detail: "The chain rejected this transaction; gas was spent but nothing changed. Fix the cause and start again.",
            });
            return false;
          }
          previousReceipt = receipt;
          opts?.onStep?.(receipt, i);
          if (stale()) return false;
          setPhase(2);
        } catch (e) {
          if (stale()) return false;
          setError(messageFor(e));
          return false;
        }
      }

      if (opts?.waitIndexed) {
        try {
          const indexed = await opts.waitIndexed();
          if (stale()) return false;
          if (indexed) {
            setPhase(3);
          } else {
            // confirmed on chain; the index simply has not caught up yet
            setLagged(true);
          }
        } catch (e) {
          if (stale()) return false;
          setError(messageFor(e));
          return false;
        }
      }
      // without waitIndexed the sequence is done at confirmed
      setFinished(true);
      return true;
    },
    [connectedAddress, publicClient, writeContractAsync],
  );

  return { active, phase, hash, error, steps, stepIndex, finished, lagged, run, reset };
}
