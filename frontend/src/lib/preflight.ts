// LB-02: simulate a write read-only before asking the wallet to sign it, so a
// call that will revert (SameParty, EnforcedPause, ...) never opens MetaMask.
// Pure against a client-like object so `node --test` covers it without wagmi.

import type { Abi, Address } from "viem";

import { messageFor, revertMessages, type MessagePair } from "./errors.ts";

export interface PreflightStep {
  to: Address;
  abi: Abi;
  functionName: string;
  args: readonly unknown[];
  value?: bigint;
}

export interface PreflightClient {
  simulateContract(params: {
    account: Address;
    address: Address;
    abi: Abi;
    functionName: string;
    args: readonly unknown[];
    value?: bigint;
    blockNumber?: bigint;
  }): Promise<unknown>;
}

interface ErrorNode {
  name?: string;
  data?: { name?: string };
  message?: string;
  shortMessage?: string;
  cause?: unknown;
}

/** True only for a decoded contract revert; network or unknown-block errors are not reverts. */
function isRevert(error: unknown): boolean {
  const seen = new Set<unknown>();
  let cur: unknown = error;
  while (cur && typeof cur === "object" && !seen.has(cur)) {
    seen.add(cur);
    const e = cur as ErrorNode;
    if (e.name === "ContractFunctionRevertedError") return true;
    if (e.data?.name && e.data.name in revertMessages) return true;
    if (e.name && e.name in revertMessages) return true;
    const text = `${e.shortMessage ?? ""}\n${e.message ?? ""}`;
    if (/custom error '\w+\(/.test(text) || /execution reverted/i.test(text)) return true;
    cur = e.cause;
  }
  return false;
}

/**
 * null when the simulation passes or failed for a non-revert reason (LB-02a:
 * a stale-node read must not block a valid write); otherwise the plain-English
 * revert message. `blockNumber` pins the read to the previous step's receipt
 * so a load-balanced RPC cannot serve a node behind the mined approval.
 */
export async function preflightWrite(
  client: PreflightClient,
  account: Address,
  step: PreflightStep,
  blockNumber?: bigint,
): Promise<MessagePair | null> {
  try {
    await client.simulateContract({
      account,
      address: step.to,
      abi: step.abi,
      functionName: step.functionName,
      args: step.args,
      value: step.value,
      ...(blockNumber !== undefined ? { blockNumber } : {}),
    });
    return null;
  } catch (e) {
    return isRevert(e) ? messageFor(e) : null;
  }
}
