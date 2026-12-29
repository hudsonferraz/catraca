// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {MockUSD} from "../../src/MockUSD.sol";
import {CatracaTicket} from "../../src/CatracaTicket.sol";
import {CatracaEvents} from "../../src/CatracaEvents.sol";
import {CatracaMarketplace} from "../../src/CatracaMarketplace.sol";
import {CatracaGate} from "../../src/CatracaGate.sol";

/// @dev Deploys and wires the Catraca contracts; helpers for events, money and time.
abstract contract CatracaFixture is Test {
    uint256 internal constant T0 = 1_700_000_000;
    uint128 internal constant FACE = 50e6;

    MockUSD internal usd;
    CatracaTicket internal ticket;
    CatracaEvents internal events;
    CatracaMarketplace internal market;
    CatracaGate internal gate;

    /// @dev Set before `_deployCatraca()` to test a different settlement period.
    uint256 internal settlementPeriod = 1 days;

    address internal organizer = makeAddr("organizer");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal carol = makeAddr("carol");

    function _deployCatraca() internal {
        vm.warp(T0);
        usd = new MockUSD();
        ticket = new CatracaTicket();
        events = new CatracaEvents(ticket, usd, settlementPeriod);
        market = new CatracaMarketplace(events, ticket, usd);
        gate = new CatracaGate(events, ticket);
        ticket.setModules(address(events), address(market), address(gate));
        events.setMarketplace(address(market));
        vm.prank(organizer);
        events.becomeOrganizer();
    }

    function _config() internal view returns (CatracaEvents.EventConfig memory c) {
        c.name = "Show";
        c.venue = "Arena";
        c.saleStart = uint64(block.timestamp + 1 hours);
        c.doorsOpen = uint64(block.timestamp + 10 days);
        c.start = c.doorsOpen + 1 hours;
        c.end = c.start + 4 hours;
        c.supply = 100;
        c.faceValue = FACE;
        c.markupCapBps = 1000;
        c.resaleFeeBps = 500;
        c.limitPerAccount = 4;
    }

    function _create() internal returns (uint64 id) {
        return _create(_config());
    }

    function _create(CatracaEvents.EventConfig memory c) internal returns (uint64 id) {
        vm.prank(organizer);
        id = events.createEvent(c);
    }

    function _openSales(uint64 id) internal {
        vm.warp(events.getEvent(id).saleStart);
    }

    function _fund(address who, uint256 amount) internal {
        deal(address(usd), who, usd.balanceOf(who) + amount);
        vm.prank(who);
        usd.approve(address(events), type(uint256).max);
        vm.prank(who);
        usd.approve(address(market), type(uint256).max);
    }

    function _buy(address who, uint64 id, uint32 qty) internal {
        _fund(who, uint256(FACE) * qty);
        vm.prank(who);
        events.buy(id, qty);
    }

    function _tokenId(uint64 id, uint256 serial) internal pure returns (uint256) {
        return (uint256(id) << 64) | serial;
    }
}
