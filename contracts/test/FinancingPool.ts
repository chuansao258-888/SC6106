import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { keccak256, toBytes } from "viem";
import { addr, DEFAULTS, fixture, makeKit, ROLE, SHARED, STATUS, txEvent } from "./helpers.js";
import { network } from "hardhat";

const F = DEFAULTS.amount; // 1,000.00 in cents
const ADV = (F * DEFAULTS.advanceBps) / 10_000n; // 80,000 = 800.00
const FEE = (F * DEFAULTS.feeBps) / 10_000n; // 10,000 = 100.00
const SHARE = ADV + FEE; // financier gets 90,000
const REMAINDER = F - SHARE; // supplier gets 10,000

describe("FinancingPool (TC-C17..TC-C29)", async () => {
  const bal = async (f: Awaited<ReturnType<typeof fixture>>, who: string) => BigInt(await f.token.read.balanceOf([who]));

  async function listedInvoice(nearDue = false) {
    const f = await fixture();
    const due = nearDue ? f.now + 100n : f.now + 604_800n;
    const { id } = await f.register({ dueDate: due });
    await f.confirm(id);
    return { f, id, due };
  }

  it("TC-C17 list valid terms; bad bps and wrong states revert", async () => {
    const { f, id } = await listedInvoice();
    const lx = await f.list(id, DEFAULTS.advanceBps, DEFAULTS.feeBps);
    const ev = await txEvent(f.publicClient, f.pool, "Listed", lx);
    assert.equal(ev.args.id, id);
    assert.equal(ev.args.advanceBps, Number(DEFAULTS.advanceBps), "uint16 decodes as number");
    assert.equal(BigInt((await f.registry.read.getInvoice([id]) as any).status), STATUS.Listed);
    // A fresh (Registered) invoice cannot be listed.
    const reg = await f.register({ invoiceNoHash: keccak256(toBytes("INV-REG")) });
    await assert.rejects(f.list(reg.id, 8000n, 1000n), /InvalidStatus/);
    // Terms bounds.
    const c2 = await f.register({ invoiceNoHash: keccak256(toBytes("INV-C2")) });
    await f.confirm(c2.id);
    await assert.rejects(f.list(c2.id, 0n, 1000n), /InvalidTerms/);
    await assert.rejects(f.list(c2.id, 9000n, 2000n), /InvalidTerms/, "sum over 10000");
    await assert.rejects(f.list(c2.id, 8000n, 1000n, f.w.buyer), /NotInvoiceSupplier/);
    // Boundary: advance+fee == 10000 is allowed.
    await f.list(c2.id, 9000n, 1000n);
  });

  it("TC-C17 list reverts for an overdue invoice and a suspended supplier", async () => {
    const { f, id, due } = await listedInvoice(true);
    await f.time.increaseTo(Number(due + 1n));
    await assert.rejects(f.list(id, 8000n, 1000n), /InvoiceOverdue/);
    const fresh = await f.register({ invoiceNoHash: keccak256(toBytes("INV-L8")) });
    await f.confirm(fresh.id);
    await f.participants.write.setActive([f.w.supplier.account.address, false], { account: f.w.admin.account });
    await assert.rejects(f.list(fresh.id, 8000n, 1000n), /NotActive/);
  });

  it("TC-C18 delist returns a listing to Confirmed; delist is closed to suspended suppliers", async () => {
    const { f, id } = await listedInvoice();
    await f.list(id, 8000n, 1000n);
    const dx = await f.delist(id);
    const ev = await txEvent(f.publicClient, f.pool, "Delisted", dx);
    assert.equal(ev.args.id, id);
    assert.equal(BigInt((await f.registry.read.getInvoice([id]) as any).status), STATUS.Confirmed);
    const listing = (await f.pool.read.listings([id])); // struct getter returns positional values
    assert.equal(listing[0], 0, "advanceBps cleared");
    assert.equal(listing[1], 0, "feeBps cleared");
    await assert.rejects(f.delist(id), /InvalidStatus/, "not Listed anymore");
    await assert.rejects(f.delist(id, f.w.buyer), /NotInvoiceSupplier/);
    await f.list(id, 8000n, 1000n);
    await f.participants.write.setActive([f.w.supplier.account.address, false], { account: f.w.admin.account });
    await assert.rejects(f.delist(id), /NotActive/, "suspended supplier keeps exit rights? no: gated");
  });

  it("TC-C19 fund moves advance to supplier and token to financier", async () => {
    const { f, id } = await listedInvoice();
    await f.list(id, 8000n, 1000n);
    const sup0 = await bal(f, f.w.supplier.account.address);
    const fin0 = await bal(f, f.w.financier.account.address);
    await f.token.write.approve([f.pool.address, ADV], { account: f.w.financier.account });
    const fx = await f.fund(id);
    const ev = await txEvent(f.publicClient, f.pool, "Funded", fx);
    assert.equal(ev.args.advance, ADV);
    assert.equal(addr(ev.args.financier as string), addr(f.w.financier.account.address));
    assert.equal(await bal(f, f.w.supplier.account.address), sup0 + ADV);
    assert.equal(await bal(f, f.w.financier.account.address), fin0 - ADV);
    assert.equal(addr(await f.registry.read.ownerOf([id])), addr(f.w.financier.account.address));
    assert.equal(BigInt((await f.registry.read.getInvoice([id]) as any).status), STATUS.Financed);
    const listing = (await f.pool.read.listings([id]));
    assert.equal(addr(listing[2]), addr(f.w.financier.account.address));
    assert.equal(listing[4], ADV);
    assert.ok(listing[3] > 0n);
  });

  it("MR-C06 rejects funding by a financier sharing either invoice party UEN", async () => {
    const f = await fixture();
    const wallets = await f.viem.getWalletClients();
    const { id } = await f.register();
    await f.confirm(id);
    await f.list(id);
    await f.onboard(wallets[8].account.address, ROLE.Financier, SHARED.supplierUenHash);
    await assert.rejects(f.fund(id, wallets[8]), /SameParty/);
    await f.onboard(wallets[9].account.address, ROLE.Financier, SHARED.buyerUenHash);
    await assert.rejects(f.fund(id, wallets[9]), /SameParty/);
  });

  it("TC-C20 fund by non-financier or suspended financier reverts NotActive", async () => {
    const { f, id } = await listedInvoice();
    await f.list(id, 8000n, 1000n);
    await assert.rejects(f.fund(id, f.w.outsider), /NotActive/);
    await f.participants.write.setActive([f.w.financier.account.address, false], { account: f.w.admin.account });
    await assert.rejects(f.fund(id, f.w.financier), /NotActive/);
  });

  it("TC-C21 fund after the due date reverts InvoiceOverdue", async () => {
    const { f, id, due } = await listedInvoice(true);
    await f.list(id, 8000n, 1000n);
    await f.time.increase(Number(due + 1n - BigInt(await f.time.latest())));
    await assert.rejects(f.fund(id), /InvoiceOverdue/);
  });

  it("TC-C22 second fund on the same listing reverts", async () => {
    const { f, id } = await listedInvoice();
    await f.list(id, 8000n, 1000n);
    await f.token.write.approve([f.pool.address, ADV * 2n], { account: f.w.financier.account });
    await f.fund(id);
    await assert.rejects(f.fund(id), /InvalidStatus/);
  });

  it("TC-C23 repay splits F into financierShare and supplierRemainder exactly", async () => {
    const { f, id } = await listedInvoice();
    await f.list(id, 8000n, 1000n);
    await f.token.write.approve([f.pool.address, ADV], { account: f.w.financier.account });
    await f.fund(id);
    // Supplier already holds the advance; financier holds the token.
    const fin0 = await bal(f, f.w.financier.account.address);
    const sup0 = await bal(f, f.w.supplier.account.address);
    await f.token.write.approve([f.pool.address, F], { account: f.w.outsider.account });
    const rx = await f.repay(id, f.w.outsider);
    const ev = await txEvent(f.publicClient, f.pool, "Repaid", rx);
    assert.equal(ev.args.financierShare, SHARE);
    assert.equal(ev.args.supplierRemainder, REMAINDER);
    assert.equal(ev.args.financierShare + ev.args.supplierRemainder, F);
    assert.equal(await bal(f, f.w.financier.account.address), fin0 + SHARE);
    assert.equal(await bal(f, f.w.supplier.account.address), sup0 + REMAINDER);
    assert.equal(BigInt((await f.registry.read.getInvoice([id]) as any).status), STATUS.Repaid);
    await assert.rejects(f.repay(id), /InvalidStatus/, "already repaid");
  });

  it("TC-C23 rounding-down split still conserves F for an awkward amount", async () => {
    const f = await fixture();
    const amount = 99_999n; // not divisible by the bps
    const { id } = await f.register({ amount, dueDate: f.now + 604_800n, invoiceNoHash: keccak256(toBytes("INV-R1")) });
    await f.confirm(id);
    await f.list(id, 3333n, 777n); // sum 4110 <= 10000
    const adv = (amount * 3333n) / 10_000n;
    const fee = (amount * 777n) / 10_000n;
    const share = adv + fee;
    const rem = amount - share;
    await f.token.write.approve([f.pool.address, adv], { account: f.w.financier.account });
    await f.fund(id);
    await f.token.write.approve([f.pool.address, amount], { account: f.w.outsider.account });
    const rx = await f.repay(id, f.w.outsider);
    const ev = await txEvent(f.publicClient, f.pool, "Repaid", rx);
    assert.equal(ev.args.financierShare, share);
    assert.equal(ev.args.supplierRemainder, rem);
    assert.equal(share + rem, amount);
    assert.ok(rem >= 0n);
  });

  it("TC-C24 repay works while the pool is paused", async () => {
    const { f, id } = await listedInvoice();
    await f.list(id, 8000n, 1000n);
    await f.token.write.approve([f.pool.address, ADV], { account: f.w.financier.account });
    await f.fund(id);
    await f.pool.write.pause();
    await f.token.write.approve([f.pool.address, F], { account: f.w.outsider.account });
    await f.repay(id, f.w.outsider);
    assert.equal(BigInt((await f.registry.read.getInvoice([id]) as any).status), STATUS.Repaid);
  });

  it("TC-C26 default before due+grace reverts, after succeeds and counts the buyer", async () => {
    const { f, id, due } = await listedInvoice(true);
    await f.list(id, 8000n, 1000n);
    await f.token.write.approve([f.pool.address, ADV], { account: f.w.financier.account });
    await f.fund(id);
    await f.pool.write.setGracePeriod([60n]);
    await assert.rejects(f.pool.write.declareDefault([id], { account: f.w.financier.account }), /GracePeriodNotOver/);
    // Now > due + grace is required (<= reverts).
    const target = Number(due + 60n + 1n);
    await f.time.increaseTo(target);
    const dx = (await f.pool.write.declareDefault([id], { account: f.w.financier.account })) as `0x${string}`;
    const ev = await txEvent(f.publicClient, f.pool, "DefaultDeclared", dx);
    assert.equal(ev.args.id, id);
    assert.equal(BigInt((await f.registry.read.getInvoice([id]) as any).status), STATUS.Defaulted);
    assert.equal(BigInt(await f.registry.read.defaultCount([f.w.buyer.account.address]) as number), 1n);
    await assert.rejects(f.repay(id, f.w.outsider), /InvalidStatus/, "a defaulted invoice is not repayable");
  });

  it("TC-C27 only the token holder may declare default", async () => {
    const { f, id, due } = await listedInvoice(true);
    await f.list(id, 8000n, 1000n);
    // Before funding the declaration targets are wrong: Listed is not Financed,
    // and only Financiers pass the role gate at all.
    await assert.rejects(f.pool.write.declareDefault([id], { account: f.w.financier.account }), /InvalidStatus/);
    await assert.rejects(f.pool.write.declareDefault([id], { account: f.w.buyer.account }), /NotActive/);
    await f.token.write.approve([f.pool.address, ADV], { account: f.w.financier.account });
    await f.fund(id);
    await f.pool.write.setGracePeriod([1n]);
    await f.time.increaseTo(Number(due + 2n));
    await assert.rejects(f.pool.write.declareDefault([id], { account: f.w.financier2.account }), /NotTokenHolder/);
  });

  it("TC-C28 grace period setter bounds and access control", async () => {
    const f = await fixture();
    assert.equal(await f.pool.read.gracePeriod(), 604_800n);
    await assert.rejects(f.pool.write.setGracePeriod([7_776_001n], { account: f.w.outsider.account }), /AccessControlUnauthorizedAccount/);
    await assert.rejects(f.pool.write.setGracePeriod([7_776_001n]), /GracePeriodTooLong/);
    const sx = (await f.pool.write.setGracePeriod([600n]));
    const ev = await txEvent(f.publicClient, f.pool, "GracePeriodSet", sx);
    assert.equal(ev.args.oldPeriod, 604_800n);
    assert.equal(ev.args.newPeriod, 600n);
    assert.equal(await f.pool.read.gracePeriod(), 600n);
    await f.pool.write.setGracePeriod([7_776_000n]); // exactly 90 days is allowed
    assert.equal(await f.pool.read.gracePeriod(), 7_776_000n);
  });

  it("TC-C29 pause blocks list and fund but not delist", async () => {
    const { f, id } = await listedInvoice();
    await assert.rejects(f.pool.write.pause({ account: f.w.outsider.account }), /AccessControlUnauthorizedAccount/);
    const px = (await f.pool.write.pause()) as `0x${string}`;
    await txEvent(f.publicClient, f.pool, "Paused", px);
    await assert.rejects(f.list(id, 8000n, 1000n), /EnforcedPause/, "list blocked while paused");
    await f.pool.write.unpause();
    await f.list(id, 8000n, 1000n);
    await f.token.write.approve([f.pool.address, ADV], { account: f.w.financier.account });
    await f.pool.write.pause();
    await assert.rejects(f.fund(id), /EnforcedPause/, "fund blocked while paused");
    await f.delist(id); // delist is deliberately not pause-gated: exit stays open
    await f.pool.write.unpause();
    await f.list(id, 8000n, 1000n);
    await f.fund(id);
  });

  it("TC-C25 malicious token cannot re-enter fund or repay", async () => {
    const { viem, networkHelpers } = await network.create();
    const evil = await viem.deployContract("ReentrantToken");
    const participants = await viem.deployContract("ParticipantRegistry");
    const registry = await viem.deployContract("InvoiceRegistry", [participants.address]);
    const pool = await viem.deployContract("FinancingPool", [registry.address, participants.address, evil.address]);
    const poolRole = await registry.read.POOL_ROLE();
    await registry.write.grantRole([poolRole, pool.address]);
    await evil.write.setPool([pool.address]);
    const f = await makeKit({ viem, networkHelpers, token: evil, participants, registry, pool });
    assert.equal(await evil.read.decimals(), 2, "2-decimal tSGD stand-in");
    await f.onboard(f.w.supplier.account.address, ROLE.Supplier, keccak256(toBytes("S")));
    await f.onboard(f.w.buyer.account.address, ROLE.Buyer, keccak256(toBytes("B")));
    await f.onboard(f.w.financier.account.address, ROLE.Financier, keccak256(toBytes("FN")));
    await evil.write.mint([f.w.financier.account.address, 1_000_000n]);
    await evil.write.mint([f.w.outsider.account.address, 1_000_000n]);
    const { id } = await f.register({ dueDate: f.now + 604_800n });
    await f.confirm(id);
    await f.list(id, 8000n, 1000n);

    const sup0 = await bal(f, f.w.supplier.account.address);
    const fin0 = await bal(f, f.w.financier.account.address);
    await f.token.write.approve([f.pool.address, ADV], { account: f.w.financier.account });
    await f.token.write.setAttack([id, true, false]);
    await f.fund(id);
    assert.equal(await evil.read.attackHappened(), true, "reentry attempted on fund");
    assert.equal(await evil.read.attackReverted(), true, "reentrant fund was rejected");
    assert.equal(await bal(f, f.w.supplier.account.address), sup0 + ADV, "advance moved exactly once");
    assert.equal(await bal(f, f.w.financier.account.address), fin0 - ADV);
    assert.equal(BigInt((await f.registry.read.getInvoice([id]) as any).status), STATUS.Financed);

    const finBal1 = await bal(f, f.w.financier.account.address);
    const supBal1 = await bal(f, f.w.supplier.account.address);
    await f.token.write.approve([f.pool.address, F], { account: f.w.outsider.account });
    await f.token.write.setAttack([id, false, true]);
    await f.repay(id, f.w.outsider);
    assert.equal(await evil.read.attackReverted(), true, "reentrant repay was rejected");
    assert.equal(await bal(f, f.w.financier.account.address), finBal1 + SHARE);
    assert.equal(await bal(f, f.w.supplier.account.address), supBal1 + REMAINDER);
    assert.equal(BigInt((await f.registry.read.getInvoice([id]) as any).status), STATUS.Repaid);
  });
});
