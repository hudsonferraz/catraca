// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {MockUSD} from "../src/MockUSD.sol";

contract MockUSDTest is Test {
    MockUSD usd;
    address fan = makeAddr("fan");

    function setUp() public {
        vm.warp(1_700_000_000);
        usd = new MockUSD();
    }

    function test_decimalsIsSix() public view {
        assertEq(usd.decimals(), 6);
    }

    function test_faucetMints500() public {
        vm.prank(fan);
        usd.faucet();
        assertEq(usd.balanceOf(fan), 500e6);
    }

    function test_faucetAllowsTwoClaimsPerDay() public {
        vm.startPrank(fan);
        usd.faucet();
        usd.faucet();
        assertEq(usd.balanceOf(fan), 1_000e6);
    }

    function test_faucetRevertsPastDailyCap() public {
        vm.startPrank(fan);
        usd.faucet();
        usd.faucet();
        vm.expectRevert(MockUSD.FaucetLimit.selector);
        usd.faucet();
    }

    function test_faucetResetsAfter24h() public {
        vm.startPrank(fan);
        usd.faucet();
        usd.faucet();
        vm.warp(block.timestamp + 1 days);
        usd.faucet();
        assertEq(usd.balanceOf(fan), 1_500e6);
    }
}
