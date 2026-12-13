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

test("LB-02a a later step is simulated at the given block number", async () => {
  const client = fakeClient();
  await preflightWrite(client, ACCOUNT, STEP, 123n);
  assert.equal(client.calls.length, 1);
  assert.equal(client.calls[0].blockNumber, 123n);
});

test("LB-02a without a block number the simulation uses latest", async () => {
  const client = fakeClient();
  await preflightWrite(client, ACCOUNT, STEP);
  assert.equal(client.calls.length, 1);
  const params = client.calls[0];
  assert.ok(!("blockNumber" in params) || params.blockNumber === undefined);
});

test("LB-02a a network error that is not a revert lets the write proceed", async () => {
  const client = fakeClient({ name: "HttpRequestError", message: "fetch failed" });
  assert.equal(await preflightWrite(client, ACCOUNT, STEP), null);
});

test("LB-02a a revert reported only as text still blocks", async () => {
  const client = fakeClient({
    name: "CallExecutionError",
    message: "execution reverted: custom error 'SameParty()'",
  });
  const msg = await preflightWrite(client, ACCOUNT, STEP);
  assert.deepEqual(msg, {
    title: revertMessages.SameParty.title,
    detail: revertMessages.SameParty.detail,
  });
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

test("LB-02b viem's decoded revert (data.errorName) gets the plain message", async () => {
  // shape observed from viem simulateContract against Sepolia (2026-12-13)
  const viemError = {
    name: "ContractFunctionExecutionError",
    shortMessage: 'The contract function "register" reverted.',
    cause: {
      name: "ContractFunctionRevertedError",
      data: { abiItem: { type: "error", name: "SameParty", inputs: [] }, args: [], errorName: "SameParty" },
      cause: { name: "CallExecutionError", shortMessage: "Execution reverted for an unknown reason." },
    },
  };
  const msg = await preflightWrite(fakeClient(viemError), ACCOUNT, STEP);
  assert.deepEqual(msg, { title: revertMessages.SameParty.title, detail: revertMessages.SameParty.detail });
});
