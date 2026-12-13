import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { keccak256, toBytes, zeroAddress, zeroHash, type Hex } from "viem";
import { fixture, ROLE, txEvents } from "./helpers.js";

describe("ParticipantRegistry", async () => {
  it("SS-C01 verifies a company, makes repeats a no-op, upgrades an individual, and rejects UEN changes", async () => {
    const f = await fixture();
    const [account, individual, other] = (await f.viem.getWalletClients()).slice(8, 11);
    const company = keccak256(toBytes("UEN-C01"));
    const upgraded = keccak256(toBytes("UEN-UPGRADE"));
    const tx = await f.participants.write.verify([account!.account.address, company], { account: f.w.admin.account });
    assert.equal((await txEvents(f.publicClient, f.participants, "ParticipantVerified", tx)).length, 1);
    const record = (await f.participants.read.participantOf([account!.account.address])) as {
      roles: number;
      active: boolean;
      verified: boolean;
      joinedAt: bigint;
      uenHash: Hex;
    };
    assert.equal(record.roles, 0);
    assert.equal(record.active, true);
    assert.equal(record.verified, true);
    assert.equal(record.uenHash, company);
    assert.ok(record.joinedAt >= f.now);
    const repeat = await f.participants.write.verify([account!.account.address, company], { account: f.w.admin.account });
    assert.equal((await txEvents(f.publicClient, f.participants, "ParticipantVerified", repeat)).length, 0);
    await f.participants.write.verify([individual!.account.address, zeroHash], { account: f.w.admin.account });
    const upgrade = await f.participants.write.verify([individual!.account.address, upgraded], { account: f.w.admin.account });
    assert.equal((await txEvents(f.publicClient, f.participants, "ParticipantVerified", upgrade)).length, 1);
    assert.equal(await f.participants.read.uenHashOf([individual!.account.address]), upgraded);
    await assert.rejects(f.participants.write.verify([individual!.account.address, company], { account: f.w.admin.account }), /UenMismatch/);
    await assert.rejects(f.participants.write.verify([other!.account.address, company], { account: other!.account }), /AccessControlUnauthorizedAccount/);
    await assert.rejects(f.participants.write.verify([zeroAddress, company], { account: f.w.admin.account }), /ZeroAddress/);
  });

  it("SS-C02 roles require the verified active wallet, and company roles are unique per UEN", async () => {
    const f = await fixture();
    const [a, b, individual, unverified] = (await f.viem.getWalletClients()).slice(8, 12);
    const hash = keccak256(toBytes("UEN-C02"));
    await assert.rejects(f.participants.write.addRole([ROLE.Financier], { account: unverified!.account }), /NotVerified/);
    await f.participants.write.verify([a!.account.address, hash], { account: f.w.admin.account });
    const tx = await f.participants.write.addRole([ROLE.Supplier], { account: a!.account });
    assert.equal((await txEvents(f.publicClient, f.participants, "ParticipantOnboarded", tx)).length, 1);
    await assert.rejects(f.participants.write.addRole([ROLE.Supplier], { account: f.w.admin.account }), /NotVerified/);
    await assert.rejects(f.participants.write.addRole([ROLE.Supplier], { account: a!.account }), /RoleAlreadyHeld/);
    await f.participants.write.setActive([a!.account.address, false], { account: f.w.admin.account });
    await assert.rejects(f.participants.write.addRole([ROLE.Buyer], { account: a!.account }), /NotActive/);
    await f.participants.write.verify([individual!.account.address, zeroHash], { account: f.w.admin.account });
    await assert.rejects(f.participants.write.addRole([ROLE.Supplier], { account: individual!.account }), /CompanyRequired/);
    await assert.rejects(f.participants.write.addRole([ROLE.Buyer], { account: individual!.account }), /CompanyRequired/);
    await f.participants.write.addRole([ROLE.Financier], { account: individual!.account });
    await f.participants.write.verify([b!.account.address, hash], { account: f.w.admin.account });
    await assert.rejects(f.participants.write.addRole([ROLE.Supplier], { account: b!.account }), /UenRoleTaken/);
    await assert.rejects(f.participants.write.addRole([ROLE.None], { account: b!.account }), /InvalidRole/);
  });

  it("SS-C03 removes admin role assignment and confines addRole to msg.sender", async () => {
    const f = await fixture();
    const abi = f.participants.abi as readonly { type?: string; name?: string }[];
    assert.equal(abi.some((entry) => entry.type === "function" && entry.name === "onboard"), false);
    const [account] = (await f.viem.getWalletClients()).slice(8, 9);
    const hash = keccak256(toBytes("UEN-C03"));
    await f.participants.write.verify([account!.account.address, hash], { account: f.w.admin.account });
    await f.participants.write.addRole([ROLE.Supplier], { account: account!.account });
    assert.equal(Number(await f.participants.read.rolesOf([account!.account.address])), Number(1n << ROLE.Supplier));
    assert.equal(Number(await f.participants.read.rolesOf([f.w.admin.account.address])), 0);
  });

  it("SS-C03 setActive remains KYC admin only and requires verification", async () => {
    const f = await fixture();
    const [wallet] = (await f.viem.getWalletClients()).slice(8, 9);
    await assert.rejects(f.participants.write.setActive([wallet!.account.address, false], { account: f.w.admin.account }), /NotOnboarded/);
    await f.participants.write.verify([wallet!.account.address, zeroHash], { account: f.w.admin.account });
    await f.participants.write.setActive([wallet!.account.address, false], { account: f.w.admin.account });
    await assert.rejects(f.participants.write.setActive([wallet!.account.address, true], { account: wallet!.account }), /AccessControlUnauthorizedAccount/);
  });
});
