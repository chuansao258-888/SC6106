import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { network } from "hardhat";

describe("MockStablecoin", async () => {
  const { viem, networkHelpers } = await network.create();

  it("TC-C01 faucet mints 1,000,000.00 tSGD; a second call within 24 h reverts FaucetCooldown", async () => {
    const token = await viem.deployContract("MockStablecoin");
    const [wallet] = await viem.getWalletClients();
    assert.equal(await token.read.decimals(), 2);
    await token.write.faucet();
    assert.equal(await token.read.balanceOf([wallet.account.address]), 100_000_000n);
    await assert.rejects(token.write.faucet(), /FaucetCooldown/);
  });

  it("TC-C02 faucet is available again after 24 h", async () => {
    const token = await viem.deployContract("MockStablecoin");
    const [wallet] = await viem.getWalletClients();
    await token.write.faucet();
    await networkHelpers.time.increase(60 * 60 * 24 + 1);
    await token.write.faucet();
    assert.equal(await token.read.balanceOf([wallet.account.address]), 200_000_000n);
  });
});
