// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ParticipantRegistry} from "../ParticipantRegistry.sol";
import {InvoiceRegistry} from "../InvoiceRegistry.sol";
import {FinancingPool} from "../FinancingPool.sol";
import {MockStablecoin} from "../MockStablecoin.sol";

/// TC-C31 (M-01): drive a real key through every lifecycle transition and assert
/// that a key whose token reached Financed / Repaid / Defaulted is never freed,
/// while pre-funding states do free it.
contract KeyInvariantTest is Test {
    ParticipantRegistry internal participants;
    InvoiceRegistry internal registry;
    FinancingPool internal pool;
    MockStablecoin internal token;

    address internal admin = address(this);
    address internal supplier = address(0xA11CE);
    address internal buyer = address(0xB0B0);
    address internal financier = address(0xF1CE01);

    function setUp() public {
        token = new MockStablecoin();
        participants = new ParticipantRegistry();
        registry = new InvoiceRegistry(participants);
        pool = new FinancingPool(registry, participants, IERC20(address(token)));
        registry.grantRole(registry.POOL_ROLE(), address(pool));
        // The test contract deployed the registry, so it holds VERIFIER_ROLE; each wallet adds its own role.
        participants.verify(supplier, bytes32("UEN-S"));
        vm.prank(supplier);
        participants.addRole(ParticipantRegistry.Role.Supplier);
        participants.verify(buyer, bytes32("UEN-B"));
        vm.prank(buyer);
        participants.addRole(ParticipantRegistry.Role.Buyer);
        participants.verify(financier, bytes32("UEN-F"));
        vm.prank(financier);
        participants.addRole(ParticipantRegistry.Role.Financier);
        token.faucet();
        vm.prank(financier);
        token.faucet();
    }

    function keyOf(bytes32 noHash) internal view returns (bytes32) {
        return keccak256(
            abi.encode(
                registry.KEY_DOMAIN(),
                participants.uenHashOf(supplier),
                participants.uenHashOf(buyer),
                noHash
            )
        );
    }

    function registerConfirmedListed(bytes32 noHash, uint64 dueIn) internal returns (uint256 id, bytes32 key) {
        key = keyOf(noHash);
        uint64 nowTs = uint64(block.timestamp);
        vm.prank(supplier);
        id = registry.register(buyer, noHash, 100_000, nowTs, nowTs + dueIn, bytes32("doc"));
        vm.prank(buyer);
        registry.confirm(id);
        vm.prank(supplier);
        pool.list(id, 8000, 1000);
    }

    function test_TC_C31_key_survives_financed_repaid_and_default() public {
        // Funded, repaid token: the key stays bound to the id through all states.
        (uint256 repaidId, bytes32 repaidKey) = registerConfirmedListed(bytes32("NO-1"), 30 days);
        vm.startPrank(financier);
        token.approve(address(pool), 80_000);
        pool.fund(repaidId);
        vm.stopPrank();
        assertTrue(registry.getInvoice(repaidId).status == InvoiceRegistry.Status.Financed, "Financed");
        assertEq(registry.activeTokenOf(repaidKey), repaidId, "Financed key still held");

        token.approve(address(pool), 100_000);
        pool.repay(repaidId);
        assertTrue(registry.getInvoice(repaidId).status == InvoiceRegistry.Status.Repaid, "Repaid");
        assertEq(registry.activeTokenOf(repaidKey), repaidId, "Repaid key still held");
        assertTrue(registry.isKeyActive(repaidKey));

        // Funded then defaulted: also never freed.
        (uint256 defId, bytes32 defKey) = registerConfirmedListed(bytes32("NO-2"), 30 days);
        vm.startPrank(financier);
        token.approve(address(pool), 80_000);
        pool.fund(defId);
        vm.stopPrank();
        pool.setGracePeriod(10);
        uint256 duePlusGrace = block.timestamp + 30 days + 10;
        vm.warp(duePlusGrace + 1);
        vm.prank(financier);
        pool.declareDefault(defId);
        assertTrue(registry.getInvoice(defId).status == InvoiceRegistry.Status.Defaulted, "Defaulted");
        assertEq(registry.activeTokenOf(defKey), defId, "Defaulted key still held");
        assertEq(uint256(registry.defaultCount(buyer)), uint256(1));

        // A rejected or cancelled (never funded) invoice does free its key.
        bytes32 rejNo = bytes32("NO-3");
        bytes32 rejKey = keyOf(rejNo);
        vm.prank(supplier);
        uint256 rejId = registry.register(buyer, rejNo, 100_000, uint64(block.timestamp), uint64(block.timestamp + 30 days), bytes32("doc"));
        assertEq(registry.activeTokenOf(rejKey), rejId);
        vm.prank(buyer);
        registry.reject(rejId, 1);
        assertEq(registry.activeTokenOf(rejKey), uint256(0), "Rejected key freed");

        vm.prank(supplier);
        uint256 canId = registry.register(buyer, bytes32("NO-4"), 100_000, uint64(block.timestamp), uint64(block.timestamp + 30 days), bytes32("doc"));
        bytes32 canKey = keyOf(bytes32("NO-4"));
        assertEq(registry.activeTokenOf(canKey), canId);
        vm.prank(supplier);
        registry.cancel(canId);
        assertEq(registry.activeTokenOf(canKey), uint256(0), "Cancelled key freed");
    }
}
