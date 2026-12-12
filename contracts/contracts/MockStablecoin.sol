// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title MockStablecoin (tSGD)
/// @notice Testnet-only SGD stablecoin with a rate-limited faucet. 2 decimals = cents.
contract MockStablecoin is ERC20 {
    uint256 public constant FAUCET_AMOUNT = 1_000_000_00; // 1,000,000.00 tSGD
    uint256 public constant FAUCET_COOLDOWN = 1 days;

    mapping(address account => uint256 timestamp) public lastFaucet;

    error FaucetCooldown(uint256 availableAt);

    constructor() ERC20("Test Singapore Dollar", "tSGD") {}

    function decimals() public pure override returns (uint8) {
        return 2;
    }

    function faucet() external {
        uint256 availableAt = lastFaucet[msg.sender] + FAUCET_COOLDOWN;
        if (lastFaucet[msg.sender] != 0 && block.timestamp < availableAt) {
            revert FaucetCooldown(availableAt);
        }
        lastFaucet[msg.sender] = block.timestamp;
        _mint(msg.sender, FAUCET_AMOUNT);
    }
}
