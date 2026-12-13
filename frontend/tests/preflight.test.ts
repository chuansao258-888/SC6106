import assert from "node:assert/strict";
import test from "node:test";

import { messageFor, revertMessages } from "../src/lib/errors.ts";
import { preflightWrite, type PreflightStep } from "../src/lib/preflight.ts";

const ACCOUNT = "0x1111111111111111111111111111111111111111";
const STEP: PreflightStep = {
  to: "0x2222222222222222222222222222222222222222",
  abi: [],
  functionName: "registerInvoice",
  args: ["INV-1", 1000n],
  value: 0n,
};

/** Client-like spy: records what simulateContract was handed, may throw. */
function fakeClient(throws?: unknown) {
  const calls: Record<string, unknown>[] = [];
  return {
    calls,
    async simulateContract(params: Record<string, unknown>) {
      calls.push(params);
      if (throws) throw throws;
      return { result: undefined };
    },
  };
}

/** viem wraps a custom-error revert as ContractFunctionExecutionError -> ContractFunctionRevertedError.data */
function revertError(name: string) {
  return {
    name: "ContractFunctionExecutionError",
    cause: { name: "ContractFunctionRevertedError", data: { name, args: [] } },
  };
}

test("LB-02 a passing simulation returns null", async () => {
  const client = fakeClient();
  assert.equal(await preflightWrite(client, ACCOUNT, STEP), null);
});

test("LB-02 a SameParty revert returns the plain SameParty message without writing", async () => {
  const client = fakeClient(revertError("SameParty"));
  const msg = await preflightWrite(client, ACCOUNT, STEP);
  assert.deepEqual(msg, {
    title: revertMessages.SameParty.title,
    detail: revertMessages.SameParty.detail,
  });
  assert.equal(client.calls.length, 1, "only the simulation ran; no write was issued");
});

test("LB-02 an EnforcedPause revert returns the paused message", async () => {
  const msg = await preflightWrite(fakeClient(revertError("EnforcedPause")), ACCOUNT, STEP);
  assert.deepEqual(msg, messageFor(revertError("EnforcedPause")));
  assert.equal(msg?.title, revertMessages.EnforcedPause.title);
});

test("LB-02 the simulation receives the account, address, function and args of the step", async () => {
  const client = fakeClient();
  await preflightWrite(client, ACCOUNT, STEP);
  assert.equal(client.calls.length, 1);
  const params = client.calls[0];
  assert.equal(params.account, ACCOUNT);
  assert.equal(params.address, STEP.to);
  assert.equal(params.abi, STEP.abi);
  assert.equal(params.functionName, STEP.functionName);
  assert.deepEqual(params.args, STEP.args);
  assert.equal(params.value, STEP.value);
});
