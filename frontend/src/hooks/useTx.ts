"use client";

// UR-03: one dialog drives a whole write sequence (approve -> fund):
// 0 waiting for signature -> 1 pending -> 2 confirmed -> 3 indexed (optional).

import { useCallback, useRef, useState } from "react";
import type { Abi, Address, Hex } from "viem";
import { usePublicClient, useWriteContract } from "wagmi";

import type { TxPhase } from "@/components/ui/TxDialog";
import { messageFor, type MessagePair } from "@/lib/errors";

export interface TxStep {
  label: string;
  to: Address;
  abi: Abi;
  functionName: string;
  args?: readonly unknown[];
  value?: bigint;
}

export interface UseTxResult {
  active: boolean;
  phase: TxPhase | null;
  hash: Hex | null;
  error: MessagePair | null;
  steps: string[];
  stepIndex: number;
  finished: boolean;
  /** resolves true when the sequence completed; keeps the dialog open on error */
  run: (steps: TxStep[], opts?: { waitIndexed?: () => Promise<void> }) => Promise<boolean>;
  reset: () => void;
}

export function useTx(): UseTxResult {
  const { writeContractAsync } = useWriteContract();
  const publicClient = usePublicClient();
  const [phase, setPhase] = useState<TxPhase | null>(null);
  const [hash, setHash] = useState<Hex | null>(null);
  const [error, setError] = useState<MessagePair | null>(null);
  const [steps, setSteps] = useState<string[]>([]);
  const [stepIndex, setStepIndex] = useState(0);
  const [active, setActive] = useState(false);
  const [finished, setFinished] = useState(false);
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
  }, []);

  const run = useCallback<UseTxResult["run"]>(
    async (txSteps, opts) => {
      if (!publicClient) {
        setError({
          title: "No RPC connection",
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
      setActive(true);
      setPhase(0);

      for (let i = 0; i < txSteps.length; i++) {
        const step = txSteps[i];
        setStepIndex(i);
        setPhase(0);
        try {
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
          setPhase(2);
        } catch (e) {
          if (stale()) return false;
          setError(messageFor(e));
          return false;
        }
      }

      if (opts?.waitIndexed) {
        try {
          await opts.waitIndexed();
          if (stale()) return false;
          setPhase(3);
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
    [publicClient, writeContractAsync],
  );

  return { active, phase, hash, error, steps, stepIndex, finished, run, reset };
}
