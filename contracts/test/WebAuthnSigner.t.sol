// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {WebAuthn} from "@openzeppelin/contracts/utils/cryptography/WebAuthn.sol";
import {WebAuthnSigner} from "./helpers/WebAuthnSigner.sol";

contract WebAuthnSignerTest is Test {
    uint256 constant PK = 0xA11CE;

    function test_assertionVerifiesAgainstPublicKey() public view {
        bytes32 hash = keccak256("catraca");
        (bytes32 qx, bytes32 qy) = WebAuthnSigner.publicKey(PK);
        WebAuthn.WebAuthnAuth memory auth = WebAuthnSigner.sign(PK, hash);
        assertTrue(WebAuthn.verify(abi.encodePacked(hash), auth, qx, qy));
    }

    function test_assertionFailsForOtherChallenge() public view {
        (bytes32 qx, bytes32 qy) = WebAuthnSigner.publicKey(PK);
        WebAuthn.WebAuthnAuth memory auth = WebAuthnSigner.sign(PK, keccak256("a"));
        assertFalse(WebAuthn.verify(abi.encodePacked(keccak256("b")), auth, qx, qy));
    }

    function test_assertionFailsForOtherKey() public view {
        bytes32 hash = keccak256("catraca");
        (bytes32 qx, bytes32 qy) = WebAuthnSigner.publicKey(PK + 1);
        WebAuthn.WebAuthnAuth memory auth = WebAuthnSigner.sign(PK, hash);
        assertFalse(WebAuthn.verify(abi.encodePacked(hash), auth, qx, qy));
    }

    function test_uvFlagSet() public pure {
        bytes memory data = WebAuthnSigner.authenticatorData();
        assertEq(uint8(data[32]) & 0x04, 0x04);
    }
}
