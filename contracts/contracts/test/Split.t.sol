// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ParticipantRegistry} from "../ParticipantRegistry.sol";
import {InvoiceRegistry} from "../InvoiceRegistry.sol";
import {FinancingPool} from "../FinancingPool.sol";

/// @dev Public-mint token so fuzz can reach the whole uint128 face-value range.
contract FuzzToken is ERC20 {
    constructor() ERC20("Fuzz tSGD", "FtSGD") {}

    function decimals() public pure override returns (uint8) {
        return 2;
    }

    function mint(address to, uint256 value) external {
        _mint(to, value);
    }
}

/// TC-C30: fuzz the flat-fee split through the real pool for every F and legal
/// bps combination (TH-08: financierShare + supplierRemainder == F, neither
/// negative). All lifecycle inputs/results live in storage to stay under the
/// legacy-codegen stack limit.
contract SplitFuzzTest is Test {
    ParticipantRegistry internal participants;
    InvoiceRegistry internal registry;
    FinancingPool internal pool;
    FuzzToken internal token;

    address internal supplier = address(0xA11CE);
    address internal buyer = address(0xB0B0);
    address internal financier = address(0xF1CE01);

    uint256 internal nonce;
    uint256 internal id;
    uint256 internal advanceExp;
    uint256 internal shareExp;

    function setUp() public {
        token = new FuzzToken();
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
        token.mint(financier, type(uint256).max / 4);
        token.mint(address(this), type(uint256).max / 4);
    }

    function testFuzz_TC_C30_split(uint128 amount, uint16 advanceBps, uint16 feeBps) public {
        vm.assume(amount > 0);
        vm.assume(advanceBps > 0);
        vm.assume(uint256(advanceBps) + uint256(feeBps) <= pool.MAX_BPS());

        // Expected split lives in storage to keep the fuzzer's live stack small.
        advanceExp = uint256(amount) * advanceBps / pool.MAX_BPS();
        shareExp = advanceExp + uint256(amount) * feeBps / pool.MAX_BPS();
        uint256 remExp = uint256(amount) - shareExp;
        assertTrue(shareExp <= uint256(amount), "financierShare never exceeds F");
        assertEq(shareExp + remExp, uint256(amount), "split conservation (TH-08)");

        uint64 nowTs = uint64(block.timestamp);
        vm.prank(supplier);
        id = registry.register(buyer, keccak256(abi.encodePacked("NO", ++nonce)), amount, nowTs, nowTs + 1 days, bytes32("doc"));
        vm.prank(buyer);
        registry.confirm(id);
        vm.prank(supplier);
        pool.list(id, advanceBps, feeBps);

        uint256 supMid = token.balanceOf(supplier);
        vm.startPrank(financier);
        token.approve(address(pool), advanceExp);
        pool.fund(id);
        vm.stopPrank();

        uint256 payBefore = token.balanceOf(address(this));
        uint256 finAfterFund = token.balanceOf(financier);
        uint256 supAfterFund = token.balanceOf(supplier);
        token.approve(address(pool), amount);
        pool.repay(id);

        assertEq(token.balanceOf(address(this)), payBefore - uint256(amount), "payer parts with exactly F");
        assertEq(token.balanceOf(financier) - finAfterFund, shareExp, "financierShare exact");
        assertEq(token.balanceOf(supplier) - supAfterFund, remExp, "supplierRemainder exact");
        assertEq(finAfterFund + supAfterFund + uint256(amount), token.balanceOf(financier) + token.balanceOf(supplier), "F conserved");
        assertEq(token.balanceOf(supplier), supMid + advanceExp + remExp, "supplier gets advance + remainder");
        assertTrue(registry.getInvoice(id).status == InvoiceRegistry.Status.Repaid, "ends Repaid");
    }
}
