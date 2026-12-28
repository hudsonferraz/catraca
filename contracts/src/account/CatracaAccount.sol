// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Account} from "@openzeppelin/contracts/account/Account.sol";
import {ERC7821} from "@openzeppelin/contracts/account/extensions/draft-ERC7821.sol";
import {IEntryPoint} from "@openzeppelin/contracts/interfaces/draft-IERC4337.sol";
import {Initializable} from "@openzeppelin/contracts/proxy/utils/Initializable.sol";
import {SignerP256} from "@openzeppelin/contracts/utils/cryptography/signers/SignerP256.sol";
import {SignerWebAuthn} from "@openzeppelin/contracts/utils/cryptography/signers/SignerWebAuthn.sol";

/// @title CatracaAccount
/// @notice ERC-4337 smart account controlled by a single passkey (WebAuthn, P-256).
/// Deployed as ERC-1167 clones by {CatracaAccountFactory}; batches calls through ERC-7821.
contract CatracaAccount is Account, SignerWebAuthn, ERC7821, Initializable {
    IEntryPoint private immutable _entryPoint;

    /// @dev The implementation is initialized with the P-256 generator point only because SignerP256 rejects an
    /// invalid key; it holds no assets, is never sponsored, and clones keep their own signer storage.
    constructor(IEntryPoint entryPoint_)
        SignerP256(
            0x6B17D1F2E12C4247F8BCE6E563A440F277037D812DEB33A0F4A13945D898C296,
            0x4FE342E2FE1A7F9B8EE7EB4A7C0F9E162BCE33576B315ECECBB6406837BF51F5
        )
    {
        _entryPoint = entryPoint_;
        _disableInitializers();
    }

    /// @notice Set the passkey public key. Called once by the factory in the same transaction as the clone.
    function initialize(bytes32 qx, bytes32 qy) external initializer {
        _setSigner(qx, qy);
    }

    /// @dev The locally deployed v0.8 EntryPoint (OZ defaults to the canonical v0.9 address).
    function entryPoint() public view override returns (IEntryPoint) {
        return _entryPoint;
    }

    function _erc7821AuthorizedExecutor(address caller, bytes32 mode, bytes calldata executionData)
        internal
        view
        override
        returns (bool)
    {
        return caller == address(entryPoint())
            || super._erc7821AuthorizedExecutor(caller, mode, executionData);
    }
}
