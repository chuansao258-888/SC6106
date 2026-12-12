import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";
import InvoiceChainModule from "../ignition/modules/InvoiceChain.js";

describe("C1a: ignition module deploys and wires the system", async () => {
  const { ignition } = await network.create();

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
});
