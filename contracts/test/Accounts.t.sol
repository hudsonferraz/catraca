// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {EntryPoint} from "@account-abstraction/contracts/core/EntryPoint.sol";
import {IEntryPoint} from "@account-abstraction/contracts/interfaces/IEntryPoint.sol";
import {PackedUserOperation} from "@account-abstraction/contracts/interfaces/PackedUserOperation.sol";
import {PackedUserOperation as ozPacked} from "@openzeppelin/contracts/interfaces/draft-IERC4337.sol";
import {IEntryPoint as IOzEntryPoint} from "@openzeppelin/contracts/interfaces/draft-IERC4337.sol";
import {IERC7821} from "@openzeppelin/contracts/interfaces/draft-IERC7821.sol";
import {Execution} from "@openzeppelin/contracts/interfaces/draft-IERC7579.sol";
import {ERC4337Utils} from "@openzeppelin/contracts/account/utils/draft-ERC4337Utils.sol";
import {CatracaAccount} from "../src/account/CatracaAccount.sol";
import {CatracaAccountFactory} from "../src/account/CatracaAccountFactory.sol";
import {CatracaPaymaster} from "../src/account/CatracaPaymaster.sol";
import {MockUSD} from "../src/MockUSD.sol";
import {WebAuthnSigner} from "./helpers/WebAuthnSigner.sol";

/// @dev Shared fixture: EntryPoint v0.8, factory, funded paymaster, signed op builder.
abstract contract AccountFixture is Test {
    bytes32 internal constant BATCH_MODE = bytes32(uint256(0x01) << 248);

    EntryPoint internal ep;
    CatracaAccountFactory internal factory;
    CatracaPaymaster internal paymaster;
    MockUSD internal usd;
    address payable internal bundler = payable(makeAddr("bundler"));

    function _deployAccounts() internal {
        vm.warp(1_700_000_000);
        ep = new EntryPoint();
        factory = new CatracaAccountFactory(IOzEntryPoint(address(ep)));
        paymaster = new CatracaPaymaster(IEntryPoint(address(ep)), factory);
        paymaster.deposit{value: 100 ether}();
        usd = new MockUSD();
    }

    function _batch(Execution[] memory calls) internal pure returns (bytes memory) {
        return abi.encodeCall(IERC7821.execute, (BATCH_MODE, abi.encode(calls)));
    }

    function _call(address target, bytes memory data) internal pure returns (bytes memory) {
        Execution[] memory calls = new Execution[](1);
        calls[0] = Execution(target, 0, data);
        return _batch(calls);
    }

    function _op(uint256 pk, bytes memory callData) internal view returns (PackedUserOperation memory op) {
        (bytes32 qx, bytes32 qy) = WebAuthnSigner.publicKey(pk);
        address sender = factory.getAddress(qx, qy);
        op.sender = sender;
        op.nonce = ep.getNonce(sender, 0);
        if (sender.code.length == 0) {
            op.initCode = abi.encodePacked(address(factory), abi.encodeCall(factory.createAccount, (qx, qy)));
        }
        op.callData = callData;
        op.accountGasLimits = bytes32((uint256(1_000_000) << 128) | uint256(1_000_000));
        op.preVerificationGas = 100_000;
        op.gasFees = bytes32((uint256(1 gwei) << 128) | uint256(2 gwei));
        op.paymasterAndData = abi.encodePacked(address(paymaster), uint128(200_000), uint128(50_000));
        op.signature = WebAuthnSigner.encode(WebAuthnSigner.sign(pk, ep.getUserOpHash(op)));
    }

    function _send(PackedUserOperation memory op) internal {
        PackedUserOperation[] memory ops = new PackedUserOperation[](1);
        ops[0] = op;
        vm.prank(bundler, bundler);
        ep.handleOps(ops, bundler);
    }

    function _accountOf(uint256 pk) internal view returns (address) {
        (bytes32 qx, bytes32 qy) = WebAuthnSigner.publicKey(pk);
        return factory.getAddress(qx, qy);
    }
}

contract AccountsTest is AccountFixture {
    uint256 constant ALICE = 0xA11CE;
    uint256 constant MALLORY = 0xBAD;

    function setUp() public {
        _deployAccounts();
    }

    function test_factoryAddressIsDeterministic() public {
        (bytes32 qx, bytes32 qy) = WebAuthnSigner.publicKey(ALICE);
        address predicted = factory.getAddress(qx, qy);
        address created = factory.createAccount(qx, qy);
        assertEq(created, predicted);
        // Idempotent: second call returns the same account.
        assertEq(factory.createAccount(qx, qy), predicted);
        assertTrue(factory.isCatracaAccount(created));
        (bytes32 sx, bytes32 sy) = CatracaAccount(payable(created)).signer();
        assertEq(sx, qx);
        assertEq(sy, qy);
    }

    function test_differentKeysDifferentAddresses() public view {
        assertTrue(_accountOf(ALICE) != _accountOf(MALLORY));
    }

    function test_isCatracaAccountFalseForStrangers() public {
        assertFalse(factory.isCatracaAccount(makeAddr("eoa")));
    }

    function test_accountUsesLocalEntryPoint() public {
        (bytes32 qx, bytes32 qy) = WebAuthnSigner.publicKey(ALICE);
        address acct = factory.createAccount(qx, qy);
        assertEq(address(CatracaAccount(payable(acct)).entryPoint()), address(ep));
    }

    function test_cannotReinitialize() public {
        (bytes32 qx, bytes32 qy) = WebAuthnSigner.publicKey(ALICE);
        CatracaAccount acct = CatracaAccount(payable(factory.createAccount(qx, qy)));
        vm.expectRevert();
        acct.initialize(bytes32(uint256(1)), bytes32(uint256(2)));
    }

    function test_sponsoredOpDeploysAndBatches() public {
        address acct = _accountOf(ALICE);
        Execution[] memory calls = new Execution[](2);
        calls[0] = Execution(address(usd), 0, abi.encodeCall(usd.faucet, ()));
        calls[1] = Execution(address(usd), 0, abi.encodeCall(usd.faucet, ()));
        uint256 depositBefore = paymaster.getDeposit();
        _send(_op(ALICE, _batch(calls)));
        assertGt(acct.code.length, 0);
        assertEq(usd.balanceOf(acct), 1_000e6);
        assertLt(paymaster.getDeposit(), depositBefore, "paymaster paid gas");
        assertEq(acct.balance, 0, "account holds no ETH");
    }

    function test_invalidSignatureRejected() public {
        PackedUserOperation memory op = _op(ALICE, _call(address(usd), abi.encodeCall(usd.faucet, ())));
        op.signature = WebAuthnSigner.encode(WebAuthnSigner.sign(MALLORY, ep.getUserOpHash(op)));
        PackedUserOperation[] memory ops = new PackedUserOperation[](1);
        ops[0] = op;
        vm.prank(bundler, bundler);
        vm.expectRevert(abi.encodeWithSelector(IEntryPoint.FailedOp.selector, 0, "AA24 signature error"));
        ep.handleOps(ops, bundler);
    }

    function test_validateUserOpReturnsFailureForBadSig() public {
        (bytes32 qx, bytes32 qy) = WebAuthnSigner.publicKey(ALICE);
        CatracaAccount acct = CatracaAccount(payable(factory.createAccount(qx, qy)));
        PackedUserOperation memory op = _op(ALICE, "");
        bytes32 hash = ep.getUserOpHash(op);
        op.signature = WebAuthnSigner.encode(WebAuthnSigner.sign(MALLORY, hash));
        vm.prank(address(ep));
        assertEq(acct.validateUserOp(_oz(op), hash, 0), ERC4337Utils.SIG_VALIDATION_FAILED);
        op.signature = WebAuthnSigner.encode(WebAuthnSigner.sign(ALICE, hash));
        vm.prank(address(ep));
        assertEq(acct.validateUserOp(_oz(op), hash, 0), ERC4337Utils.SIG_VALIDATION_SUCCESS);
    }

    function test_executeOnlyFromEntryPointOrSelf() public {
        (bytes32 qx, bytes32 qy) = WebAuthnSigner.publicKey(ALICE);
        CatracaAccount acct = CatracaAccount(payable(factory.createAccount(qx, qy)));
        Execution[] memory calls = new Execution[](1);
        calls[0] = Execution(address(usd), 0, abi.encodeCall(usd.faucet, ()));
        vm.expectRevert();
        acct.execute(BATCH_MODE, abi.encode(calls));
    }

    function test_paymasterRejectsNonFactoryAccounts() public {
        PackedUserOperation memory op;
        op.sender = makeAddr("stranger");
        vm.prank(address(ep));
        vm.expectRevert(CatracaPaymaster.NotCatracaAccount.selector);
        paymaster.validatePaymasterUserOp(op, bytes32(0), 0);
    }

    function test_paymasterDailyLimit() public {
        (bytes32 qx, bytes32 qy) = WebAuthnSigner.publicKey(ALICE);
        address acct = factory.createAccount(qx, qy);
        PackedUserOperation memory op;
        op.sender = acct;
        vm.startPrank(address(ep));
        for (uint256 i = 0; i < 200; i++) {
            paymaster.validatePaymasterUserOp(op, bytes32(0), 0);
        }
        vm.expectRevert(CatracaPaymaster.DailyLimit.selector);
        paymaster.validatePaymasterUserOp(op, bytes32(0), 0);
        vm.warp(block.timestamp + 1 days);
        paymaster.validatePaymasterUserOp(op, bytes32(0), 0);
        vm.stopPrank();
    }

    function test_paymasterOnlyEntryPoint() public {
        PackedUserOperation memory op;
        vm.expectRevert();
        paymaster.validatePaymasterUserOp(op, bytes32(0), 0);
    }

    /// @dev Same ABI, different Solidity type (OZ vs eth-infinitism struct).
    function _oz(PackedUserOperation memory op) internal pure returns (ozPacked memory o) {
        assembly {
            o := op
        }
    }
}

