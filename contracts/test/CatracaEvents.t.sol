// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {CatracaEvents} from "../src/CatracaEvents.sol";
import {CatracaFixture} from "./helpers/CatracaFixture.sol";

contract CatracaEventsTest is CatracaFixture {
    function setUp() public {
        _deployCatraca();
    }

    // ---------- organizer & create ----------

    function test_becomeOrganizer() public {
        assertFalse(events.isOrganizer(alice));
        vm.prank(alice);
        events.becomeOrganizer();
        assertTrue(events.isOrganizer(alice));
    }

    function test_createRequiresOrganizer() public {
        CatracaEvents.EventConfig memory c = _config();
        vm.prank(alice);
        vm.expectRevert(CatracaEvents.NotOrganizer.selector);
        events.createEvent(c);
    }

    function test_createStoresConfigAndEmits() public {
        CatracaEvents.EventConfig memory c = _config();
        vm.expectEmit(true, true, false, false);
        emit CatracaEvents.EventCreated(1, organizer);
        uint64 id = _create(c);
        assertEq(id, 1);
        CatracaEvents.EventView memory e = events.getEvent(id);
        assertEq(e.organizer, organizer);
        assertEq(e.name, "Show");
        assertEq(e.supply, 100);
        assertEq(e.faceValue, FACE);
        assertEq(e.markupCapBps, 1000);
        assertEq(e.resaleFeeBps, 500);
        assertEq(e.limitPerAccount, 4);
        assertEq(uint8(events.phase(id)), uint8(CatracaEvents.Phase.Draft));
        assertEq(_create(c), 2);
    }

    function _expectInvalid(CatracaEvents.EventConfig memory c, string memory reason) internal {
        vm.prank(organizer);
        vm.expectRevert(abi.encodeWithSelector(CatracaEvents.InvalidConfig.selector, reason));
        events.createEvent(c);
    }

    function test_createValidation() public {
        CatracaEvents.EventConfig memory c = _config();
        c.name = "";
        _expectInvalid(c, "name");
        c = _config();
        c.venue = string(new bytes(81));
        _expectInvalid(c, "venue");
        c = _config();
        c.saleStart = uint64(block.timestamp - 1);
        _expectInvalid(c, "times");
        c = _config();
        c.doorsOpen = c.saleStart;
        _expectInvalid(c, "times");
        c = _config();
        c.start = c.doorsOpen - 1;
        _expectInvalid(c, "times");
        c = _config();
        c.end = c.start;
        _expectInvalid(c, "times");
        c = _config();
        c.supply = 0;
        _expectInvalid(c, "supply");
        c = _config();
        c.supply = 1001;
        _expectInvalid(c, "supply");
        c = _config();
        c.faceValue = 0;
        _expectInvalid(c, "faceValue");
        c = _config();
        c.markupCapBps = 10_001;
        _expectInvalid(c, "markupCap");
        c = _config();
        c.resaleFeeBps = 2001;
        _expectInvalid(c, "resaleFee");
        c = _config();
        c.limitPerAccount = 0;
        _expectInvalid(c, "limit");
        c = _config();
        c.limitPerAccount = 11;
        _expectInvalid(c, "limit");
    }

    function test_boundaryConfigAccepted() public {
        CatracaEvents.EventConfig memory c = _config();
        c.saleStart = uint64(block.timestamp);
        c.start = c.doorsOpen;
        c.supply = 1000;
        c.markupCapBps = 10_000;
        c.resaleFeeBps = 2000;
        c.limitPerAccount = 10;
        _create(c);
        c.markupCapBps = 0;
        c.resaleFeeBps = 0;
        c.limitPerAccount = 1;
        c.supply = 1;
        _create(c);
    }

    // ---------- update ----------

    function test_updateInDraft() public {
        uint64 id = _create();
        CatracaEvents.EventConfig memory c = _config();
        c.faceValue = 60e6;
        c.name = "Renamed";
        vm.prank(organizer);
        events.updateEvent(id, c);
        assertEq(events.getEvent(id).faceValue, 60e6);
        assertEq(events.getEvent(id).name, "Renamed");
    }

    function test_updateOnlyByItsOrganizer() public {
        uint64 id = _create();
        vm.prank(alice);
        events.becomeOrganizer();
        CatracaEvents.EventConfig memory c = _config();
        vm.prank(alice);
        vm.expectRevert(CatracaEvents.NotOrganizer.selector);
        events.updateEvent(id, c);
    }

    function test_updateLockedOnceSalesOpen() public {
        uint64 id = _create();
        _openSales(id);
        CatracaEvents.EventConfig memory c = _config();
        c.faceValue = 1;
        vm.prank(organizer);
        vm.expectRevert(CatracaEvents.ConfigLocked.selector);
        events.updateEvent(id, c);
    }

    // ---------- buy ----------

    function test_buyBeforeSaleStartRefused() public {
        uint64 id = _create();
        _fund(alice, FACE);
        vm.prank(alice);
        vm.expectRevert(CatracaEvents.NotOnSale.selector);
        events.buy(id, 1);
    }

    function test_buyAfterDoorsOpenRefused() public {
        uint64 id = _create();
        _fund(alice, FACE);
        vm.warp(events.getEvent(id).doorsOpen);
        vm.prank(alice);
        vm.expectRevert(CatracaEvents.NotOnSale.selector);
        events.buy(id, 1);
    }

    function test_buyTwoChargesAndEscrows() public {
        uint64 id = _create();
        _openSales(id);
        _fund(alice, 200e6);
        vm.expectEmit(true, true, true, true);
        emit CatracaEvents.TicketPurchased(id, _tokenId(id, 1), alice, FACE);
        vm.prank(alice);
        events.buy(id, 2);
        assertEq(usd.balanceOf(alice), 100e6);
        assertEq(usd.balanceOf(address(events)), 100e6);
        assertEq(ticket.balanceOf(alice), 2);
        assertEq(events.holdings(id, alice), 2);
        CatracaEvents.EventView memory e = events.getEvent(id);
        assertEq(e.sold, 2);
        assertEq(e.proceedsHeld, 100e6);
        assertEq(uint8(events.phase(id)), uint8(CatracaEvents.Phase.OnSale));
    }

    function test_limitExceeded() public {
        uint64 id = _create();
        _openSales(id);
        _buy(alice, id, 4);
        _fund(alice, FACE);
        vm.prank(alice);
        vm.expectRevert(CatracaEvents.LimitExceeded.selector);
        events.buy(id, 1);
        assertEq(usd.balanceOf(alice), FACE, "nothing charged");
    }

    function test_limitExceededInOneBuy() public {
        uint64 id = _create();
        _openSales(id);
        _fund(alice, 5 * uint256(FACE));
        vm.prank(alice);
        vm.expectRevert(CatracaEvents.LimitExceeded.selector);
        events.buy(id, 5);
    }

    function test_soldOut() public {
        CatracaEvents.EventConfig memory c = _config();
        c.supply = 3;
        uint64 id = _create(c);
        _openSales(id);
        _buy(alice, id, 3);
        _fund(bob, FACE);
        vm.prank(bob);
        vm.expectRevert(CatracaEvents.SoldOut.selector);
        events.buy(id, 1);
    }

    function test_insufficientBalance() public {
        uint64 id = _create();
        _openSales(id);
        _fund(alice, FACE - 1);
        vm.prank(alice);
        vm.expectRevert(
            abi.encodeWithSelector(IERC20Errors.ERC20InsufficientBalance.selector, alice, FACE - 1, FACE)
        );
        events.buy(id, 1);
        assertEq(ticket.balanceOf(alice), 0);
    }

    function test_zeroQuantityRefused() public {
        uint64 id = _create();
        _openSales(id);
        vm.prank(alice);
        vm.expectRevert(CatracaEvents.InvalidQuantity.selector);
        events.buy(id, 0);
    }

    function test_unknownEventNotOnSale() public {
        vm.prank(alice);
        vm.expectRevert(CatracaEvents.UnknownEvent.selector);
        events.buy(42, 1);
    }

    function test_maxResalePriceFloors() public {
        CatracaEvents.EventConfig memory c = _config();
        c.faceValue = 33;
        c.markupCapBps = 1500;
        uint64 id = _create(c);
        assertEq(events.maxResalePrice(id), 37);
        assertEq(events.maxResalePrice(_create()), 55e6);
    }

    function test_phases() public {
        uint64 id = _create();
        CatracaEvents.EventView memory e = events.getEvent(id);
        vm.warp(e.saleStart);
        assertEq(uint8(events.phase(id)), uint8(CatracaEvents.Phase.OnSale));
        vm.warp(e.doorsOpen);
        assertEq(uint8(events.phase(id)), uint8(CatracaEvents.Phase.DoorsOpen));
        vm.warp(e.end);
        assertEq(uint8(events.phase(id)), uint8(CatracaEvents.Phase.Ended));
        vm.warp(uint256(e.end) + 1 days);
        assertEq(uint8(events.phase(id)), uint8(CatracaEvents.Phase.Settled));
    }

    function test_onResaleOnlyMarketplace() public {
        uint64 id = _create();
        vm.expectRevert(CatracaEvents.NotMarketplace.selector);
        events.onResale(id, alice, bob);
    }
}
