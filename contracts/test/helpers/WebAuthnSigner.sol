// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Vm} from "forge-std/Vm.sol";
import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {WebAuthn} from "@openzeppelin/contracts/utils/cryptography/WebAuthn.sol";

/// @notice Builds WebAuthn assertions in tests from a raw P-256 key, mimicking a platform authenticator.
library WebAuthnSigner {
    Vm private constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    uint256 internal constant N = 0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551;
    uint256 internal constant HALF_N = N / 2;

    /// @dev authenticatorData = sha256("localhost") | flags (UP|UV) | signCount 0
    function authenticatorData() internal pure returns (bytes memory) {
        return abi.encodePacked(sha256("localhost"), bytes1(0x05), uint32(0));
    }

    function clientDataJSON(bytes memory challenge) internal pure returns (string memory) {
        return string.concat(
            '{"type":"webauthn.get","challenge":"',
            Base64.encodeURL(challenge),
            '","origin":"http://localhost:5173","crossOrigin":false}'
        );
    }

    function publicKey(uint256 pk) internal pure returns (bytes32 qx, bytes32 qy) {
        (uint256 x, uint256 y) = vm.publicKeyP256(pk);
        return (bytes32(x), bytes32(y));
    }

    function sign(uint256 pk, bytes32 hash) internal pure returns (WebAuthn.WebAuthnAuth memory auth) {
        return signChallenge(pk, abi.encodePacked(hash));
    }

    function signChallenge(uint256 pk, bytes memory challenge)
        internal
        pure
        returns (WebAuthn.WebAuthnAuth memory auth)
    {
        auth.authenticatorData = authenticatorData();
        auth.clientDataJSON = clientDataJSON(challenge);
        auth.typeIndex = 1;
        auth.challengeIndex = 23;
        bytes32 digest = sha256(abi.encodePacked(auth.authenticatorData, sha256(bytes(auth.clientDataJSON))));
        (bytes32 r, bytes32 s) = vm.signP256(pk, digest);
        if (uint256(s) > HALF_N) s = bytes32(N - uint256(s));
        auth.r = r;
        auth.s = s;
    }

    /// @dev Flat tuple encoding (no leading offset word), as `WebAuthn.tryDecodeAuth` expects.
    function encode(WebAuthn.WebAuthnAuth memory auth) internal pure returns (bytes memory) {
        return abi.encode(
            auth.r, auth.s, auth.challengeIndex, auth.typeIndex, auth.authenticatorData, auth.clientDataJSON
        );
    }
}
