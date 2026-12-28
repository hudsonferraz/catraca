// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title MockUSD
/// @notice Demo stablecoin with a rate-limited faucet. Has no value; exists so the demo needs no real money.
contract MockUSD is ERC20 {
    uint256 public constant CLAIM_AMOUNT = 500e6;
    uint256 public constant DAILY_CAP = 1_000e6;

    struct Claim {
        uint64 windowStart;
        uint192 claimed;
    }

    mapping(address => Claim) public claims;

    error FaucetLimit();

    constructor() ERC20("Mock USD", "mUSD") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    /// @notice Mint 500 mUSD to the caller, at most 1,000 mUSD per 24-hour window.
    function faucet() external {
        Claim memory c = claims[msg.sender];
        if (block.timestamp >= uint256(c.windowStart) + 1 days) {
            c = Claim(uint64(block.timestamp), 0);
        }
        if (uint256(c.claimed) + CLAIM_AMOUNT > DAILY_CAP) revert FaucetLimit();
        c.claimed += uint192(CLAIM_AMOUNT);
        claims[msg.sender] = c;
        _mint(msg.sender, CLAIM_AMOUNT);
    }
}
