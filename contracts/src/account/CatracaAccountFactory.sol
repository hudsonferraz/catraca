// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IEntryPoint} from "@openzeppelin/contracts/interfaces/draft-IERC4337.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {CatracaAccount} from "./CatracaAccount.sol";

/// @title CatracaAccountFactory
/// @notice Deploys passkey accounts at addresses derived from the passkey public key.
contract CatracaAccountFactory {
    CatracaAccount public immutable implementation;

    mapping(address => bool) public isCatracaAccount;

    event AccountCreated(address indexed account, bytes32 qx, bytes32 qy);

    constructor(IEntryPoint entryPoint_) {
        implementation = new CatracaAccount(entryPoint_);
    }

    /// @notice Create (or return the existing) account for passkey `(qx, qy)`.
    function createAccount(bytes32 qx, bytes32 qy) external returns (address account) {
        account = getAddress(qx, qy);
        if (account.code.length > 0) return account;
        Clones.cloneDeterministic(address(implementation), _salt(qx, qy));
        CatracaAccount(payable(account)).initialize(qx, qy);
        isCatracaAccount[account] = true;
        emit AccountCreated(account, qx, qy);
    }

    /// @notice Counterfactual address of the account for passkey `(qx, qy)`.
    function getAddress(bytes32 qx, bytes32 qy) public view returns (address) {
        return Clones.predictDeterministicAddress(address(implementation), _salt(qx, qy));
    }

    function _salt(bytes32 qx, bytes32 qy) private pure returns (bytes32) {
        return keccak256(abi.encode(qx, qy));
    }
}
