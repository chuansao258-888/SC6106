// LB-02: simulate a write read-only before asking the wallet to sign it, so a
// call that will revert (SameParty, EnforcedPause, ...) never opens MetaMask.
// Pure against a client-like object so `node --test` covers it without wagmi.

import type { Abi, Address } from "viem";

import { messageFor, type MessagePair } from "./errors.ts";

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
  }): Promise<unknown>;
}

/** null when the simulation passes; otherwise the plain-English revert message. */
export async function preflightWrite(
  client: PreflightClient,
  account: Address,
  step: PreflightStep,
): Promise<MessagePair | null> {
  try {
    await client.simulateContract({
      account,
      address: step.to,
      abi: step.abi,
      functionName: step.functionName,
      args: step.args,
      value: step.value,
    });
    return null;
  } catch (e) {
    return messageFor(e);
  }
}
