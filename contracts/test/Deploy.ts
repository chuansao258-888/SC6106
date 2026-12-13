import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";
import { keccak256, toBytes } from "viem";
import InvoiceChainModule from "../ignition/modules/InvoiceChain.js";

const VERIFIER_ROLE = keccak256(toBytes("VERIFIER_ROLE"));

describe("C1a: ignition module deploys and wires the system", async () => {
  const { ignition, viem } = await network.create();

  it("grants POOL_ROLE to the pool and defaults the grace period to 7 days", async () => {
    const { invoiceRegistry, financingPool } = await ignition.deploy(InvoiceChainModule);
    const poolRole = await invoiceRegistry.read.POOL_ROLE();
    assert.equal(await invoiceRegistry.read.hasRole([poolRole, financingPool.address]), true);
    assert.equal(await financingPool.read.gracePeriod(), 604_800n);
  });

  it("takes a short grace period as a module parameter", async () => {
    const { financingPool } = await ignition.deploy(InvoiceChainModule, {
      parameters: { InvoiceChainModule: { gracePeriod: 600n } },
    });
    assert.equal(await financingPool.read.gracePeriod(), 600n);
  });

  it("SS-C04 grants VERIFIER_ROLE to the deployer and to the verifier parameter", async () => {
    const wallets = await viem.getWalletClients();
    const { participantRegistry } = await ignition.deploy(InvoiceChainModule, {
      parameters: { InvoiceChainModule: { verifier: wallets[7]!.account.address } },
    });
    assert.equal(await participantRegistry.read.hasRole([VERIFIER_ROLE, wallets[0]!.account.address]), true);
    assert.equal(await participantRegistry.read.hasRole([VERIFIER_ROLE, wallets[7]!.account.address]), true);
  });
});
