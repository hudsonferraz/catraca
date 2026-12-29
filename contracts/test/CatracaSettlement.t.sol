// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {CatracaFixture} from "./helpers/CatracaFixture.sol";
import {CatracaEvents} from "../src/CatracaEvents.sol";

/// @dev The settlement period is a deploy-time setting: 1 day by default, minutes in the public demo.
contract CatracaSettlementTest is CatracaFixture {
    function test_defaultFixtureSettlesAfterOneDay() public {
        _deployCatraca();
        assertEq(events.SETTLEMENT(), 1 days);
        uint64 id = _soldEvent();
        CatracaEvents.EventView memory v = events.getEvent(id);
        vm.warp(v.end + 1 days - 1);
        assertEq(uint8(events.phase(id)), uint8(CatracaEvents.Phase.Ended));
        vm.warp(v.end + 1 days);
        assertEq(uint8(events.phase(id)), uint8(CatracaEvents.Phase.Settled));
    }

    function test_shortSettlementIsWithdrawableAfterIt() public {
        settlementPeriod = 600;
        _deployCatraca();
        assertEq(events.SETTLEMENT(), 600);
        uint64 id = _soldEvent();
        CatracaEvents.EventView memory v = events.getEvent(id);

        vm.warp(v.end + 599);
        assertEq(uint8(events.phase(id)), uint8(CatracaEvents.Phase.Ended));
        vm.prank(organizer);
        vm.expectRevert(CatracaEvents.NotSettled.selector);
        events.withdraw(id);

        vm.warp(v.end + 600);
        assertEq(uint8(events.phase(id)), uint8(CatracaEvents.Phase.Settled));
        uint256 before = usd.balanceOf(organizer);
        vm.prank(organizer);
        events.withdraw(id);
        assertEq(usd.balanceOf(organizer) - before, uint256(FACE) * 2);
    }

    function _soldEvent() internal returns (uint64 id) {
        id = _create();
        _openSales(id);
        _buy(alice, id, 2);
    }
}
