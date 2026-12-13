import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { addr, DEFAULTS, fixture, invoiceFixture, ROLE, SHARED, STATUS, txEvent, txEvents } from "./helpers.js";
import { network } from "hardhat";

const F = DEFAULTS.amount;
const ADV = (F * DEFAULTS.advanceBps) / 10_000n;
const SHARE = ADV + (F * DEFAULTS.feeBps) / 10_000n;
const REM = F - SHARE;

describe("System (TC-C32)", async () => {
  const { networkHelpers } = await network.create();

  it("TC-C32 full lifecycle; M-07: every transition has an event; M-01: key stays held", async () => {
    const f = await networkHelpers.loadFixture(invoiceFixture);
    const sup = f.w.supplier.account.address;
    const buy = f.w.buyer.account.address;
    const fin = f.w.financier.account.address;

    // verified and joined (fixture) — both parties live
    assert.equal(await f.participants.read.isActive([sup, ROLE.Supplier]), true);
    assert.equal(await f.participants.read.isActive([buy, ROLE.Buyer]), true);

    const sup0 = BigInt(await f.token.read.balanceOf([sup]));
    const fin0 = BigInt(await f.token.read.balanceOf([fin]));

    // register → Registered
    const { id, key, txHash } = await f.register();
    assert.equal(key, SHARED.invoiceKey);
    assert.equal((await txEvent(f.publicClient, f.registry, "InvoiceRegistered", txHash)).args.id, id);
    assert.equal(BigInt((await f.registry.read.getInvoice([id]) as any).status), STATUS.Registered);

    // confirm → Confirmed
    const cx = await f.confirm(id);
    assert.equal((await txEvent(f.publicClient, f.registry, "InvoiceConfirmed", cx)).args.id, id);

    // list → Listed (invoice state event + pool terms event)
    const lx = await f.list(id, DEFAULTS.advanceBps, DEFAULTS.feeBps);
    assert.equal((await txEvent(f.publicClient, f.pool, "Listed", lx)).args.id, id);
    const lsc = await txEvent(f.publicClient, f.registry, "InvoiceStatusChanged", lx);
    assert.equal(BigInt(lsc.args.prev!), STATUS.Confirmed);
    assert.equal(BigInt(lsc.args.next!), STATUS.Listed);

    // fund → Financed, token with the financier, advance with the supplier
    await f.token.write.approve([f.pool.address, ADV], { account: f.w.financier.account });
    const fx = await f.fund(id);
    assert.equal((await txEvent(f.publicClient, f.pool, "Funded", fx)).args.advance, ADV);
    const fsc = await txEvent(f.publicClient, f.registry, "InvoiceStatusChanged", fx);
    assert.equal(BigInt(fsc.args.prev!), STATUS.Listed);
    assert.equal(BigInt(fsc.args.next!), STATUS.Financed);
    assert.equal(addr(await f.registry.read.ownerOf([id])), addr(fin));
    assert.equal(BigInt(await f.token.read.balanceOf([sup])), sup0 + ADV);

    // repay → Repaid, split F exactly
    await f.token.write.approve([f.pool.address, F], { account: f.w.outsider.account });
    const rx = await f.repay(id, f.w.outsider);
    const repaid = await txEvent(f.publicClient, f.pool, "Repaid", rx);
    assert.equal(repaid.args.financierShare, SHARE);
    assert.equal(repaid.args.supplierRemainder, REM);
    const rsc = await txEvent(f.publicClient, f.registry, "InvoiceStatusChanged", rx);
    assert.equal(BigInt(rsc.args.prev!), STATUS.Financed);
    assert.equal(BigInt(rsc.args.next!), STATUS.Repaid);
    assert.equal(BigInt(await f.token.read.balanceOf([fin])), fin0 - ADV + SHARE);
    assert.equal(BigInt(await f.token.read.balanceOf([sup])), sup0 + ADV + REM);
    assert.equal(BigInt((await f.registry.read.getInvoice([id]) as any).status), STATUS.Repaid);

    // M-01: a key whose token reached Financed is never freed, even after repay.
    assert.equal(await f.registry.read.activeTokenOf([key]), id);

    // M-07: exactly one InvoiceStatusChanged per pool-driven transition and none extra;
    // register/confirm transitions are covered by their dedicated events.
    const all = [txHash, cx, lx, fx, rx];
    const statusChanges = (await Promise.all(all.map((h) => txEvents(f.publicClient, f.registry, "InvoiceStatusChanged", h)))).flat();
    assert.deepEqual(
      statusChanges.map((e) => [String(e.args.prev), String(e.args.next)]),
      [["2", "3"], ["3", "4"], ["4", "5"]],
    );
    assert.equal(BigInt(await f.registry.read.defaultCount([buy]) as number), 0n);
  });
});
