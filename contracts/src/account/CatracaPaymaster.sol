// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {BasePaymaster} from "@account-abstraction/contracts/core/BasePaymaster.sol";
import {IEntryPoint} from "@account-abstraction/contracts/interfaces/IEntryPoint.sol";
import {PackedUserOperation} from "@account-abstraction/contracts/interfaces/PackedUserOperation.sol";
import {CatracaAccountFactory} from "./CatracaAccountFactory.sol";

/// @title CatracaPaymaster
/// @notice Pays gas for Catraca passkey accounts so fans never hold ETH. Limited to 200 ops per account per day.
contract CatracaPaymaster is BasePaymaster {
    uint256 public constant DAILY_OPS = 200;

    CatracaAccountFactory public immutable factory;

    /// account => day number => ops sponsored
    mapping(address => mapping(uint256 => uint256)) public opsOn;

    error NotCatracaAccount();
    error DailyLimit();

    constructor(IEntryPoint entryPoint_, CatracaAccountFactory factory_) BasePaymaster(entryPoint_) {
        factory = factory_;
    }

    function _validatePaymasterUserOp(PackedUserOperation calldata userOp, bytes32, uint256)
        internal
        override
        returns (bytes memory context, uint256 validationData)
    {
        if (!factory.isCatracaAccount(userOp.sender)) revert NotCatracaAccount();
        uint256 day = block.timestamp / 1 days;
        uint256 used = opsOn[userOp.sender][day];
        if (used >= DAILY_OPS) revert DailyLimit();
        opsOn[userOp.sender][day] = used + 1;
        return ("", 0);
    }
}
