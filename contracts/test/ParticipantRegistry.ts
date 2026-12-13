import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { keccak256, toBytes, zeroHash } from "viem";
import { addr, fixture, ROLE, SHARED, txEvent, txEvents, uenHashOf } from "./helpers.js";

describe("ParticipantRegistry (TC-C03..TC-C06)", async () => {
  it("TC-C03 admin onboards each role; record and event are correct", async () => {
    const f = await fixture();
    const wallets = await f.viem.getWalletClients();
    const cast = [
      { wallet: wallets[8], role: ROLE.Supplier, uen: "UEN-SUP-X" },
      { wallet: wallets[9], role: ROLE.Buyer, uen: "UEN-BUY-X" },
      { wallet: wallets[10], role: ROLE.Financier, uen: "UEN-FIN-X" },
    ];
    const hashes: Record<string, `0x${string}`> = {};
    for (const { wallet, role, uen } of cast) {
      hashes[uen] = keccak256(toBytes(uen));
      const txHash = await f.onboard(wallet.account.address, role, hashes[uen]!);
      assert.equal(await f.participants.read.isActive([wallet.account.address, role]), true);
      const ev = await txEvent(f.publicClient, f.participants, "ParticipantOnboarded", txHash);
      assert.equal(addr(ev.args.account as string), addr(wallet.account.address));
      assert.equal(BigInt(ev.args.role!), role);
      assert.equal(ev.args.uenHash, hashes[uen]);
    }
    const p = await f.participants.read.participantOf([wallets[8].account.address]);
    assert.equal(BigInt(p.roles), 1n << ROLE.Supplier);
    assert.equal(p.active, true);
    assert.equal(p.uenHash, hashes["UEN-SUP-X"]);
    const block = await f.publicClient.getBlock();
    assert.ok(p.joinedAt > 0n && p.joinedAt <= block.timestamp, "joinedAt is a live block timestamp");
  });

  it("TC-C04 only KYC_ADMIN_ROLE may onboard or suspend", async () => {
    const f = await fixture();
    const wallets = await f.viem.getWalletClients();
    const rando = wallets[11];
    await assert.rejects(
      f.participants.write.onboard([rando.account.address, ROLE.Supplier, keccak256(toBytes("UEN-R"))], { account: rando.account }),
      /AccessControlUnauthorizedAccount/,
    );
    await assert.rejects(
      f.participants.write.setActive([f.w.supplier.account.address, false], { account: rando.account }),
      /AccessControlUnauthorizedAccount/,
    );
    // A delegated KYC admin may onboard.
    const kycRole = await f.participants.read.KYC_ADMIN_ROLE();
    await f.participants.write.grantRole([kycRole, rando.account.address]);
    await f.participants.write.onboard([wallets[12].account.address, ROLE.Buyer, keccak256(toBytes("UEN-D"))], {
      account: rando.account,
    });
    assert.equal(await f.participants.read.isActive([wallets[12].account.address, ROLE.Buyer]), true);
  });

  it("MR-C02 rejects a different UEN and a repeated role", async () => {
    const f = await fixture();
    const wallets = await f.viem.getWalletClients();
    const hashX = keccak256(toBytes("UEN-X"));
    await f.onboard(wallets[8].account.address, ROLE.Supplier, hashX);
    await assert.rejects(f.onboard(wallets[8].account.address, ROLE.Buyer, keccak256(toBytes("UEN-Y"))), /UenMismatch/);
    await assert.rejects(f.onboard(wallets[8].account.address, ROLE.Supplier, hashX), /RoleAlreadyHeld/);
  });

  it("MR-C03 keeps one wallet per UEN and role", async () => {
    const f = await fixture();
    const wallets = await f.viem.getWalletClients();
    const hashX = keccak256(toBytes("UEN-X"));
    await f.onboard(wallets[8].account.address, ROLE.Supplier, hashX);
    await assert.rejects(f.onboard(wallets[9].account.address, ROLE.Supplier, hashX), /UenRoleTaken/);
  });

  it("MR-C01 adds a second and third role to one wallet", async () => {
    const f = await fixture();
    const wallets = await f.viem.getWalletClients();
    const account = wallets[8].account.address;
    const hash = keccak256(toBytes("UEN-MULTI"));
    await f.onboard(account, ROLE.Supplier, hash);
    const buyerTx = await f.onboard(account, ROLE.Buyer, hash);
    const financierTx = await f.onboard(account, ROLE.Financier, hash);
    assert.equal(await f.participants.read.rolesOf([account]), 0b1110);
    assert.equal((await txEvents(f.publicClient, f.participants, "ParticipantOnboarded", buyerTx)).length, 1);
    assert.equal((await txEvents(f.publicClient, f.participants, "ParticipantOnboarded", financierTx)).length, 1);
    for (const role of [ROLE.Supplier, ROLE.Buyer, ROLE.Financier]) {
      assert.equal(await f.participants.read.isActive([account, role]), true);
    }
  });

  it("MR-C04 activity and suspension apply to every held role", async () => {
    const f = await fixture();
    const account = f.w.supplier.account.address;
    const hash = SHARED.supplierUenHash;
    await f.onboard(account, ROLE.Buyer, hash);
    await f.onboard(account, ROLE.Financier, hash);
    await f.participants.write.setActive([account, false], { account: f.w.admin.account });
    for (const role of [ROLE.Supplier, ROLE.Buyer, ROLE.Financier]) {
      assert.equal(await f.participants.read.isActive([account, role]), false);
    }
    await f.participants.write.setActive([account, true], { account: f.w.admin.account });
    for (const role of [ROLE.Supplier, ROLE.Buyer, ROLE.Financier]) {
      assert.equal(await f.participants.read.isActive([account, role]), true);
    }
  });

  it("MR-C02 zero address and None role revert", async () => {
    const f = await fixture();
    const wallets = await f.viem.getWalletClients();
    const hashX = keccak256(toBytes("UEN-X"));
    await assert.rejects(f.onboard("0x0000000000000000000000000000000000000000", ROLE.Supplier, hashX), /ZeroAddress/);
    await assert.rejects(f.onboard(wallets[10].account.address, ROLE.None, hashX), /InvalidRole/);
  });

  it("TC-C06 suspension flips isActive; unknown accounts stay inert", async () => {
    const f = await fixture();
    const wallets = await f.viem.getWalletClients();
    await f.onboard(wallets[8].account.address, ROLE.Supplier, keccak256(toBytes("UEN-S6")));
    const off = await f.participants.write.setActive([wallets[8].account.address, false], { account: f.w.admin.account });
    assert.equal(await f.participants.read.isActive([wallets[8].account.address, ROLE.Supplier]), false);
    const p = await f.participants.read.participantOf([wallets[8].account.address]);
    assert.equal(p.active, false);
    assert.equal(BigInt(p.roles), 1n << ROLE.Supplier, "suspension keeps the role record");
    const ev = await txEvent(f.publicClient, f.participants, "ParticipantStatusChanged", off);
    assert.equal(addr(ev.args.account as string), addr(wallets[8].account.address));
    assert.equal(ev.args.active, false);
    assert.equal((await txEvents(f.publicClient, f.participants, "ParticipantStatusChanged", off)).length, 1);
    await f.participants.write.setActive([wallets[8].account.address, true], { account: f.w.admin.account });
    assert.equal(await f.participants.read.isActive([wallets[8].account.address, ROLE.Supplier]), true);
    await assert.rejects(
      f.participants.write.setActive([wallets[12].account.address, false], { account: f.w.admin.account }),
      /NotOnboarded/,
    );
    assert.equal(await f.participants.read.isActive([wallets[12].account.address, ROLE.Supplier]), false);
    assert.equal(await f.participants.read.uenHashOf([wallets[12].account.address]), zeroHash);
  });

  it("TC-C06 ERC165 interfaces are advertised", async () => {
    const f = await fixture();
    assert.equal(await f.participants.read.supportsInterface(["0x01ffc9a7"]), true, "ERC165");
    assert.equal(await f.participants.read.supportsInterface(["0x7965db0b"]), true, "IAccessControl");
    assert.equal(await f.participants.read.supportsInterface(["0xdeadbeef"]), false);
  });

  it("TC-C03 the shared vector UEN hashes are trim + uppercase of the raw inputs", async () => {
    const f = await fixture();
    // The registry stores hashes opaquely; normalisation must match hashing.py so
    // TC-C08 keys line up across components.
    assert.equal(uenHashOf(SHARED.supplierUenInput), SHARED.supplierUenHash);
    assert.equal(uenHashOf(SHARED.buyerUenInput), SHARED.buyerUenHash);
    assert.equal(await f.participants.read.uenHashOf([f.w.supplier.account.address]), SHARED.supplierUenHash);
    assert.equal(await f.participants.read.uenHashOf([f.w.buyer.account.address]), SHARED.buyerUenHash);
  });
});
