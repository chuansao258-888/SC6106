import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";

describe("MockStablecoin", async () => {
  const { viem } = await network.create();

  it("mints faucet amount once per cooldown", async () => {
    const token = await viem.deployContract("MockStablecoin");
    const [wallet] = await viem.getWalletClients();
    await token.write.faucet();
    assert.equal(await token.read.balanceOf([wallet.account.address]), 100_000_000n);
    await assert.rejects(token.write.faucet(), /FaucetCooldown/);
  });
});
