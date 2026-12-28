// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {CatracaEvents} from "../src/CatracaEvents.sol";
import {CatracaMarketplace} from "../src/CatracaMarketplace.sol";
import {CatracaFixture} from "./helpers/CatracaFixture.sol";

contract CatracaRefundsTest is CatracaFixture {
    uint64 id;

    function setUp() public {
        _deployCatraca();
        id = _create();
        _openSales(id);
    }

    function _cancel() internal {
        vm.prank(organizer);
        events.cancel(id);
    }

    function test_onlyOrganizerCancels() public {
        vm.prank(alice);
        vm.expectRevert(CatracaEvents.NotOrganizer.selector);
        events.cancel(id);
    }

    function test_cancelInDraft() public {
        uint64 draft = _create(_configLater());
        vm.prank(organizer);
        events.cancel(draft);
        assertEq(uint8(events.phase(draft)), uint8(CatracaEvents.Phase.Cancelled));
    }

    function _configLater() internal view returns (CatracaEvents.EventConfig memory c) {
        c = _config();
        c.saleStart = uint64(block.timestamp + 2 days);
    }

    function test_cannotCancelAfterDoors() public {
        vm.warp(events.getEvent(id).doorsOpen);
        vm.prank(organizer);
        vm.expectRevert(CatracaEvents.CannotCancel.selector);
        events.cancel(id);
        vm.warp(uint256(events.getEvent(id).end) + 2 days);
        vm.prank(organizer);
        vm.expectRevert(CatracaEvents.CannotCancel.selector);
        events.cancel(id);
    }

    function test_processRefundsPaysEveryHolderIncludingResaleBuyers() public {
        _buy(alice, id, 3);
        _buy(bob, id, 2);
        // carol bought one of alice's tickets for 55: on cancellation she gets face value (50) back.
        vm.prank(alice);
        market.list(_tokenId(id, 1), 55e6);
        _fund(carol, 55e6);
        vm.prank(carol);
        market.buy(_tokenId(id, 1));
        uint256 aliceBal = usd.balanceOf(alice);

        _cancel();
        assertTrue(events.refundsPending(id));
        assertEq(events.processRefunds(id, 2), 2);
        assertEq(events.processRefunds(id, 100), 3);
        assertFalse(events.refundsPending(id));
        assertEq(events.processRefunds(id, 100), 0);

        assertEq(usd.balanceOf(carol), FACE);
        assertEq(usd.balanceOf(alice) - aliceBal, 2 * uint256(FACE));
        assertEq(usd.balanceOf(bob), 2 * uint256(FACE));
        assertEq(ticket.balanceOf(alice) + ticket.balanceOf(bob) + ticket.balanceOf(carol), 0);
        assertEq(events.getEvent(id).proceedsHeld, 0);
        assertEq(usd.balanceOf(address(events)), 0);
    }

    function test_listedTicketRefundsSeller() public {
        _buy(alice, id, 1);
        uint256 t = _tokenId(id, 1);
        vm.prank(alice);
        market.list(t, 55e6);
        _cancel();
        events.processRefunds(id, 10);
        assertEq(usd.balanceOf(alice), FACE);
        assertEq(market.sellerOf(t), address(0));
        assertEq(market.openListings(id), 0);
        assertEq(ticket.ownerOrZero(t), address(0));
    }

    function test_claimRefund() public {
        _buy(alice, id, 2);
        uint256 t = _tokenId(id, 2);
        vm.prank(alice);
        vm.expectRevert(CatracaEvents.NotCancelled.selector);
        events.claimRefund(t);
        _cancel();
        vm.prank(bob);
        vm.expectRevert(CatracaEvents.NotHolder.selector);
        events.claimRefund(t);
        vm.prank(alice);
        events.claimRefund(t);
        assertEq(usd.balanceOf(alice), FACE);
        // batch skips the already-refunded ticket
        assertEq(events.processRefunds(id, 10), 1);
        assertEq(usd.balanceOf(alice), 2 * uint256(FACE));
    }

    function test_claimRefundForListedTicketBySeller() public {
        _buy(alice, id, 1);
        uint256 t = _tokenId(id, 1);
        vm.prank(alice);
        market.list(t, 50e6);
        _cancel();
        vm.prank(alice);
        events.claimRefund(t);
        assertEq(usd.balanceOf(alice), FACE);
    }

    function test_cancelledEventRefusesBuyAndList() public {
        _buy(alice, id, 1);
        _cancel();
        _fund(bob, FACE);
        vm.prank(bob);
        vm.expectRevert(CatracaEvents.NotOnSale.selector);
        events.buy(id, 1);
        vm.prank(alice);
        vm.expectRevert(CatracaMarketplace.ResaleClosed.selector);
        market.list(_tokenId(id, 1), 1);
    }

    function test_cancelledTicketsStayLocked() public {
        _buy(alice, id, 1);
        _cancel();
        vm.warp(uint256(events.getEvent(id).end) + 1);
        assertFalse(events.transferUnlocked(id));
    }

    function test_withdrawNotSettled() public {
        _buy(alice, id, 2);
        vm.prank(organizer);
        vm.expectRevert(CatracaEvents.NotSettled.selector);
        events.withdraw(id);
        vm.warp(events.getEvent(id).end);
        vm.prank(organizer);
        vm.expectRevert(CatracaEvents.NotSettled.selector);
        events.withdraw(id);
    }

    function test_withdrawAfterEndPlus24h() public {
        _buy(alice, id, 2);
        vm.warp(uint256(events.getEvent(id).end) + 1 days);
        vm.prank(alice);
        vm.expectRevert(CatracaEvents.NotOrganizer.selector);
        events.withdraw(id);
        vm.prank(organizer);
        events.withdraw(id);
        assertEq(usd.balanceOf(organizer), 2 * uint256(FACE));
        vm.prank(organizer);
        vm.expectRevert(CatracaEvents.AlreadyWithdrawn.selector);
        events.withdraw(id);
    }

    function test_cancelledEventCannotWithdraw() public {
        _buy(alice, id, 1);
        _cancel();
        vm.warp(uint256(events.getEvent(id).end) + 2 days);
        vm.prank(organizer);
        vm.expectRevert(CatracaEvents.NotSettled.selector);
        events.withdraw(id);
    }

    function test_refundsOnlyForCancelled() public {
        vm.expectRevert(CatracaEvents.NotCancelled.selector);
        events.processRefunds(id, 1);
    }
}
