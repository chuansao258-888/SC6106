// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {FinancingPool} from "../FinancingPool.sol";

/// @title ReentrantToken (test-only, TC-C25)
/// @notice Malicious ERC-20 that re-enters FinancingPool.fund/repay from inside
/// transferFrom. The attempt must be rejected (guard or state) and must not
/// corrupt balances.
contract ReentrantToken is ERC20 {
    FinancingPool public pool;
    uint256 public attackId;
    bool public attackFund;
    bool public attackRepay;
    bool public attackHappened;
    bool public attackReverted;

    constructor() ERC20("Reentrant Testcoin", "RTS") {}

    /// @dev The pool needs the token address in its constructor, so the hook is
    /// wired after both deployments.
    function setPool(address pool_) external {
        pool = FinancingPool(payable(pool_));
    }

    function decimals() public pure override returns (uint8) {
        return 2;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function setAttack(uint256 id, bool onFund, bool onRepay) external {
        attackId = id;
        attackFund = onFund;
        attackRepay = onRepay;
    }

    function transferFrom(address from, address to, uint256 value) public override returns (bool) {
        if (attackFund || attackRepay) {
            attackHappened = true;
            if (attackFund) {
                attackFund = false;
                // attackReverted only flips on a blocked attempt; the success
                // branch has no body because it must never execute.
                try pool.fund(attackId) {} catch {
                    attackReverted = true;
                }
            } else {
                attackRepay = false;
                try pool.repay(attackId) {} catch {
                    attackReverted = true;
                }
            }
        }
        return super.transferFrom(from, to, value);
    }
}
