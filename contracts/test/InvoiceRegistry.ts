import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { keccak256, toBytes } from "viem";
import { addr, DAY, DEFAULTS, fixture, invoiceKey, ROLE, SHARED, STATUS, txEvent, WEEK } from "./helpers.js";

describe("InvoiceRegistry (TC-C07..TC-C16)", async () => {
  it("TC-C07 register mints to supplier with correct fields, key and event", async () => {
    const f = await fixture();
    const { id, key, txHash } = await f.register();
    assert.equal(id, 1n);
    const inv = await f.registry.read.getInvoice([id]);
    assert.equal(addr(inv.supplier as string), addr(f.w.supplier.account.address));
    assert.equal(addr(inv.buyer as string), addr(f.w.buyer.account.address));
    assert.equal(inv.amount, DEFAULTS.amount);
    assert.equal(BigInt(inv.status as number), STATUS.Registered);
    assert.equal(inv.issueDate, f.now - DAY);
    assert.equal(inv.dueDate, f.now + WEEK);
    assert.equal(inv.docHash, SHARED.docHash);
    assert.equal(inv.invoiceKey, key);
    assert.equal(addr(await f.registry.read.ownerOf([id])), addr(f.w.supplier.account.address));
    assert.equal(await f.registry.read.activeTokenOf([key]), id);
    const ev = await txEvent(f.publicClient, f.registry, "InvoiceRegistered", txHash);
    assert.equal(ev.args.id, id);
    assert.equal(ev.args.key, key);
    // The event carries issueDate so the indexer needs no receipt fetch.
    assert.equal(ev.args.issueDate, f.now - DAY);
    assert.equal(ev.args.dueDate, f.now + WEEK);
    assert.equal(ev.args.amount, DEFAULTS.amount);
    assert.equal(ev.args.docHash, SHARED.docHash);
    const second = await f.register({ invoiceNoHash: keccak256(toBytes("INV8")) });
    assert.equal(second.id, 2n, "_nextId increments");
    assert.notEqual(second.key, key);
    await assert.rejects(f.registry.read.getInvoice([999n]), /InvalidStatus/);
  });

  it("MR-C05 rejects registration when supplier and buyer share a UEN", async () => {
    const f = await fixture();
    const wallets = await f.viem.getWalletClients();
    const shared = keccak256(toBytes("UEN-SAME"));
    await f.onboard(wallets[8].account.address, ROLE.Supplier, shared);
    await f.onboard(wallets[9].account.address, ROLE.Buyer, shared);
    await assert.rejects(f.register({ supplier: wallets[8], buyer: wallets[9].account.address }), /SameParty/);
  });

  it("TC-C08 on-chain key equals the shared vector for the fixed invoice", async () => {
    const f = await fixture();
    assert.equal(await f.registry.read.KEY_DOMAIN(), SHARED.KEY_DOMAIN);
    // Recompute the vector client-side from the raw inputs with the documented
    // normalisation (trim + uppercase) to pin both sides of the contract.
    assert.equal(invoiceKey(SHARED.supplierUenHash, SHARED.buyerUenHash, SHARED.invoiceNoHash), SHARED.invoiceKey);
    assert.equal(keccak256(toBytes(SHARED.invoiceNo)), SHARED.invoiceNoHash);
    const { id, key, txHash } = await f.register();
    assert.equal(key, SHARED.invoiceKey);
    const ev = await txEvent(f.publicClient, f.registry, "InvoiceRegistered", txHash);
    assert.equal(ev.args.key, SHARED.invoiceKey);
    assert.equal(await f.registry.read.activeTokenOf([SHARED.invoiceKey]), id);
    assert.equal(await f.registry.read.isKeyActive([SHARED.invoiceKey]), true);
    // Editing terms cannot create a new key (amount/dates/docHash are not in it).
    assert.equal(await f.registry.read.isKeyActive([invoiceKey(SHARED.supplierUenHash, SHARED.buyerUenHash, SHARED.invoiceNoHash)]), true);
  });

  it("TC-C09 duplicate key reverts DuplicateInvoice even with other fields changed", async () => {
    const f = await fixture();
    const { id } = await f.register();
    await assert.rejects(
      f.register({
        amount: DEFAULTS.amount + 1n,
        dueDate: f.now + 2n * WEEK,
        docHash: keccak256(toBytes("other.pdf")),
      }),
      /DuplicateInvoice/,
    );
    assert.equal(await f.registry.read.activeTokenOf([SHARED.invoiceKey]), id, "original keeps the key");
  });

  it("TC-C10 inactive buyer/supplier and bad terms revert", async () => {
    const f = await fixture();
    await assert.rejects(f.register({ buyer: f.w.outsider.account.address }), /NotActive/);
    await assert.rejects(f.register({ buyer: f.w.supplier.account.address }), /NotActive/, "active wallet, wrong role");
    await assert.rejects(f.register({ supplier: f.w.financier }), /NotActive/, "caller without Supplier role");
    await f.participants.write.setActive([f.w.buyer.account.address, false], { account: f.w.admin.account });
    await assert.rejects(f.register(), /NotActive/, "suspended buyer");
    await f.participants.write.setActive([f.w.buyer.account.address, true], { account: f.w.admin.account });
    await assert.rejects(f.register({ amount: 0n }), /InvalidTerms/);
    await assert.rejects(f.register({ issueDate: f.now + 10_000n }), /InvalidTerms/, "issue date in the future");
    await assert.rejects(f.register({ dueDate: f.now }), /InvalidTerms/, "due date not after now");
    await assert.rejects(f.register({ dueDate: f.now - DAY }), /InvalidTerms/, "due date in the past");
  });

  it("TC-C11 only the named, active buyer confirms or rejects; reasons bounded", async () => {
    const f = await fixture();
    const { id } = await f.register();
    await assert.rejects(f.confirm(id, f.w.outsider), /NotInvoiceBuyer/);
    await assert.rejects(f.confirm(id, f.w.supplier), /NotInvoiceBuyer/);
    await assert.rejects(f.registry.write.confirm([999n], { account: f.w.buyer.account }), /InvalidStatus/, "unknown id");
    await assert.rejects(f.registry.write.reject([999n, 1], { account: f.w.buyer.account }), /InvalidStatus/, "unknown id, reject");
    // A suspended buyer cannot confirm but can still refuse (§2.3 reject row).
    await f.participants.write.setActive([f.w.buyer.account.address, false], { account: f.w.admin.account });
    await assert.rejects(f.confirm(id), /NotActive/);
    await f.reject(id, 4);
    assert.equal(BigInt((await f.registry.read.getInvoice([id])).status as number), STATUS.Rejected);
    await f.participants.write.setActive([f.w.buyer.account.address, true], { account: f.w.admin.account });
    const c = await f.register({ invoiceNoHash: keccak256(toBytes("INV-C")) });
    const ctx = await f.confirm(c.id);
    const ev = await txEvent(f.publicClient, f.registry, "InvoiceConfirmed", ctx);
    assert.equal(ev.args.id, c.id);
    await assert.rejects(f.confirm(c.id), /InvalidStatus/, "already confirmed");
    await assert.rejects(f.reject(c.id, 1), /InvalidStatus/, "Confirmed is not Registered");
    // Reason bounds are checked on a Registered invoice.
    const d = await f.register({ invoiceNoHash: keccak256(toBytes("INV-D")) });
    await assert.rejects(f.registry.write.reject([d.id, 0], { account: f.w.buyer.account }), /InvalidReason/);
    await assert.rejects(f.registry.write.reject([d.id, 5], { account: f.w.buyer.account }), /InvalidReason/);
    await assert.rejects(f.reject(d.id, 2, f.w.outsider), /NotInvoiceBuyer/);
    const rx = await f.reject(d.id, 2);
    const rev = await txEvent(f.publicClient, f.registry, "InvoiceRejected", rx);
    assert.equal(rev.args.id, d.id);
    assert.equal(rev.args.reason, 2);
  });

  it("TC-C12 lifecycle moves are POOL_ROLE-only; only the four transitions are legal", async () => {
    const f = await fixture();
    const { id } = await f.register();
    await assert.rejects(f.registry.write.setStatus([id, Number(STATUS.Listed)], { account: f.w.outsider.account }), /AccessControlUnauthorizedAccount/);
    await assert.rejects(f.registry.write.recordDefault([id], { account: f.w.outsider.account }), /AccessControlUnauthorizedAccount/);
    await assert.rejects(f.registry.write.transferReceivable([id, f.w.outsider.account.address], { account: f.w.outsider.account }), /AccessControlUnauthorizedAccount/);
    // With the role, the state machine is enforced.
    const poolRole = await f.registry.read.POOL_ROLE();
    await f.registry.write.grantRole([poolRole, f.w.admin.account.address]);
    await assert.rejects(f.registry.write.transferReceivable([id, f.w.outsider.account.address]), /InvalidStatus/, "Registered not transferable");
    await assert.rejects(f.registry.write.setStatus([id, Number(STATUS.Listed)]), /InvalidStatus/, "Registered→Listed illegal");
    await f.confirm(id);
    const lx = (await f.registry.write.setStatus([id, Number(STATUS.Listed)])) as `0x${string}`;
    const changed = await txEvent(f.publicClient, f.registry, "InvoiceStatusChanged", lx);
    assert.equal(BigInt(changed.args.prev!), STATUS.Confirmed);
    assert.equal(BigInt(changed.args.next!), STATUS.Listed);
    await assert.rejects(f.registry.write.setStatus([id, Number(STATUS.Repaid)]), /InvalidStatus/, "Listed→Repaid illegal");
    await assert.rejects(f.registry.write.recordDefault([id]), /InvalidStatus/, "recordDefault needs Financed");
    await f.registry.write.setStatus([id, Number(STATUS.Confirmed)]); // Listed→Confirmed
    await f.registry.write.setStatus([id, Number(STATUS.Listed)]); // Confirmed→Listed
    await f.registry.write.setStatus([id, Number(STATUS.Financed)]); // Listed→Financed
    await f.registry.write.recordDefault([id]); // Financed→Defaulted
    assert.equal(BigInt((await f.registry.read.getInvoice([id])).status as number), STATUS.Defaulted);
    assert.equal(BigInt(await f.registry.read.defaultCount([f.w.buyer.account.address]) as number), 1n);
    await assert.rejects(f.registry.write.setStatus([id, Number(STATUS.Confirmed)]), /InvalidStatus/, "Defaulted is terminal");
  });

  it("TC-C13 direct ERC-721 transfers by owner and operator revert", async () => {
    const f = await fixture();
    const { id } = await f.register();
    const sup = f.w.supplier.account.address;
    const out = f.w.outsider.account.address;
    await assert.rejects(f.registry.write.transferFrom([sup, out, id], { account: f.w.supplier.account }), /TransferRestricted/);
    await assert.rejects(f.registry.write.safeTransferFrom([sup, out, id], { account: f.w.supplier.account }), /TransferRestricted/);
    await f.registry.write.approve([out, id], { account: f.w.supplier.account });
    await assert.rejects(f.registry.write.transferFrom([sup, out, id], { account: f.w.outsider.account }), /TransferRestricted/);
    await assert.rejects(f.registry.write.setApprovalForAll([out, true], { account: f.w.supplier.account }).then(() => f.registry.write.transferFrom([sup, out, id], { account: f.w.outsider.account })), /TransferRestricted/);
  });

  it("TC-C14 reject or cancel frees the key for a corrected re-registration", async () => {
    const f = await fixture();
    const { id, key } = await f.register();
    await f.reject(id, 1);
    assert.equal(await f.registry.read.activeTokenOf([key]), 0n);
    assert.equal(await f.registry.read.isKeyActive([key]), false);
    const again = await f.register({ amount: DEFAULTS.amount + 5n });
    assert.equal(again.key, key);
    assert.ok(again.id > id);
    // Cancel from Registered frees too.
    await assert.rejects(f.registry.write.cancel([999n], { account: f.w.supplier.account }), /InvalidStatus/, "unknown id");
    const b = await f.register({ invoiceNoHash: keccak256(toBytes("INV-B")) });
    await assert.rejects(f.cancel(b.id, f.w.buyer), /NotInvoiceSupplier/, "only the supplier cancels");
    await f.participants.write.setActive([f.w.supplier.account.address, false], { account: f.w.admin.account });
    await assert.rejects(f.cancel(b.id), /NotActive/, "suspended supplier cannot cancel");
    await f.participants.write.setActive([f.w.supplier.account.address, true], { account: f.w.admin.account });
    const cx = await f.cancel(b.id);
    const ev = await txEvent(f.publicClient, f.registry, "InvoiceCancelled", cx);
    assert.equal(ev.args.id, b.id);
    assert.equal(await f.registry.read.activeTokenOf([b.key]), 0n);
    const b2 = await f.register({ invoiceNoHash: keccak256(toBytes("INV-B")) });
    assert.equal(b2.key, b.key);
    // Cancel after Confirmed is still allowed.
    const c = await f.register({ invoiceNoHash: keccak256(toBytes("INV-C")) });
    await f.confirm(c.id);
    await f.cancel(c.id);
    assert.equal(BigInt((await f.registry.read.getInvoice([c.id])).status as number), STATUS.Cancelled);
  });

  it("TC-C15 cancel after Listed reverts InvalidStatus", async () => {
    const f = await fixture();
    const { id, key } = await f.register();
    await f.confirm();
    await f.list();
    await assert.rejects(f.cancel(id), /InvalidStatus/);
    assert.equal(await f.registry.read.activeTokenOf([key]), id, "listed invoice keeps its key");
  });

  it("TC-C16 pause blocks register; reject stays available while paused", async () => {
    const f = await fixture();
    const { id } = await f.register(); // invoice exists before the pause
    await assert.rejects(f.registry.write.pause({ account: f.w.outsider.account }), /AccessControlUnauthorizedAccount/);
    const px = (await f.registry.write.pause()) as `0x${string}`;
    const paused = await txEvent(f.publicClient, f.registry, "Paused", px);
    assert.equal(addr(paused.args.account as string), addr(f.w.admin.account.address));
    await assert.rejects(f.register(), /EnforcedPause/);
    // A bad invoice can still be refused while registration is frozen (§2.3).
    await f.reject(id, 3);
    const ux = (await f.registry.write.unpause()) as `0x${string}`;
    const unpaused = await txEvent(f.publicClient, f.registry, "Unpaused", ux);
    assert.equal(addr(unpaused.args.account as string), addr(f.w.admin.account.address));
    const again = await f.register();
    assert.ok(again.id >= 2n);
  });

  it("TC-C12 registry advertises ERC-721 and AccessControl interfaces", async () => {
    const f = await fixture();
    assert.equal(await f.registry.read.supportsInterface(["0x80ac58cd"]), true, "ERC721");
    assert.equal(await f.registry.read.supportsInterface(["0x5b5e139f"]), true, "ERC721Metadata");
    assert.equal(await f.registry.read.supportsInterface(["0x7965db0b"]), true, "IAccessControl");
    assert.equal(await f.registry.read.supportsInterface(["0xffffffff"]), false);
  });
});
