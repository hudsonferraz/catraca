// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {CatracaEvents} from "../src/CatracaEvents.sol";
import {CatracaMarketplace} from "../src/CatracaMarketplace.sol";
import {CatracaFixture} from "./helpers/CatracaFixture.sol";

contract CatracaMarketplaceTest is CatracaFixture {
    uint64 id;
    uint256 t1;
    uint256 t2;

    function setUp() public {
        _deployCatraca();
        id = _create();
        _openSales(id);
        _buy(alice, id, 2);
        t1 = _tokenId(id, 1);
        t2 = _tokenId(id, 2);
    }

    function _list(address who, uint256 tokenId, uint256 price) internal {
        vm.prank(who);
        market.list(tokenId, price);
    }

    function test_listAboveCapRefused() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(CatracaMarketplace.PriceAboveCap.selector, 55e6));
        market.list(t1, 56e6);
    }

    function test_listAtCapEscrows() public {
        vm.expectEmit(true, true, true, true);
        emit CatracaMarketplace.Listed(id, t1, alice, 55e6);
        _list(alice, t1, 55e6);
        assertEq(ticket.ownerOf(t1), address(market));
        assertEq(market.sellerOf(t1), alice);
        assertEq(market.getListing(t1).price, 55e6);
        assertEq(events.holdings(id, alice), 2, "listed tickets still count toward the limit");
        assertEq(market.openListings(id), 1);
    }

    function test_listBelowFaceAndZeroAllowed() public {
        _list(alice, t1, 1);
        _list(alice, t2, 0);
    }

    function test_listRequiresHolder() public {
        vm.prank(bob);
        vm.expectRevert(CatracaMarketplace.NotHolder.selector);
        market.list(t1, 50e6);
    }

    function test_cancelListingReturnsTicket() public {
        _list(alice, t1, 55e6);
        vm.prank(bob);
        vm.expectRevert(CatracaMarketplace.NotSeller.selector);
        market.cancelListing(t1);
        vm.prank(alice);
        market.cancelListing(t1);
        assertEq(ticket.ownerOf(t1), alice);
        assertEq(market.sellerOf(t1), address(0));
        assertEq(market.openListings(id), 0);
    }

    function test_atomicBuySplitsPayment() public {
        _list(alice, t1, 55e6);
        _fund(bob, 55e6);
        uint256 aliceBefore = usd.balanceOf(alice);
        vm.expectEmit(true, true, true, true);
        emit CatracaMarketplace.ResaleCompleted(id, t1, alice, bob, 55e6, 2_750_000);
        vm.prank(bob);
        market.buy(t1);
        assertEq(ticket.ownerOf(t1), bob);
        assertEq(usd.balanceOf(bob), 0);
        assertEq(usd.balanceOf(alice) - aliceBefore, 52_250_000);
        assertEq(usd.balanceOf(organizer), 2_750_000);
        assertEq(events.holdings(id, alice), 1);
        assertEq(events.holdings(id, bob), 1);
        assertEq(market.openListings(id), 0);
    }

    function test_zeroFeeSellerGetsAll() public {
        CatracaEvents.EventConfig memory c = _config();
        c.resaleFeeBps = 0;
        uint64 id2 = _create(c);
        vm.warp(events.getEvent(id2).saleStart);
        _buy(alice, id2, 1);
        uint256 t = _tokenId(id2, 1);
        _list(alice, t, 55e6);
        _fund(bob, 55e6);
        uint256 before = usd.balanceOf(alice);
        vm.prank(bob);
        market.buy(t);
        assertEq(usd.balanceOf(alice) - before, 55e6);
        assertEq(usd.balanceOf(organizer), 0);
    }

    function test_selfPurchaseRefused() public {
        _list(alice, t1, 55e6);
        _fund(alice, 55e6);
        vm.prank(alice);
        vm.expectRevert(CatracaMarketplace.SelfPurchase.selector);
        market.buy(t1);
    }

    function test_buyerLimitEnforced() public {
        _buy(bob, id, 4);
        _list(alice, t1, 50e6);
        _fund(bob, 50e6);
        vm.prank(bob);
        vm.expectRevert(CatracaEvents.LimitExceeded.selector);
        market.buy(t1);
        assertEq(ticket.ownerOf(t1), address(market), "nothing changed");
    }

    function test_sellerAtLimitCanBuyAgainAfterSelling() public {
        _buy(alice, id, 2); // alice now holds 4 (the limit)
        _list(alice, t1, 50e6);
        _fund(bob, 50e6);
        vm.prank(bob);
        market.buy(t1);
        _buy(alice, id, 1); // holding 3 again: allowed
        assertEq(events.holdings(id, alice), 4);
    }

    function test_insufficientBalanceChangesNothing() public {
        _list(alice, t1, 55e6);
        _fund(bob, 10e6);
        vm.prank(bob);
        vm.expectRevert();
        market.buy(t1);
        assertEq(ticket.ownerOf(t1), address(market));
        assertEq(events.holdings(id, bob), 0);
        assertEq(market.sellerOf(t1), alice);
    }

    function test_doubleBuyOnlyOneSucceeds() public {
        _list(alice, t1, 55e6);
        _fund(bob, 55e6);
        _fund(carol, 55e6);
        vm.prank(bob);
        market.buy(t1);
        vm.prank(carol);
        vm.expectRevert(CatracaMarketplace.ListingNotFound.selector);
        market.buy(t1);
        assertEq(usd.balanceOf(carol), 55e6, "loser not charged");
    }

    function test_resaleClosedAfterDoors() public {
        _list(alice, t1, 55e6);
        vm.warp(events.getEvent(id).doorsOpen);
        vm.prank(alice);
        vm.expectRevert(CatracaMarketplace.ResaleClosed.selector);
        market.list(t2, 50e6);
        _fund(bob, 55e6);
        vm.prank(bob);
        vm.expectRevert(CatracaMarketplace.ResaleClosed.selector);
        market.buy(t1);
    }

    function test_returnListingsAfterDoors() public {
        _list(alice, t1, 55e6);
        _list(alice, t2, 50e6);
        vm.expectRevert(CatracaMarketplace.ResaleStillOpen.selector);
        market.returnListings(id, 10);
        vm.warp(events.getEvent(id).doorsOpen);
        assertEq(market.returnListings(id, 1), 1);
        assertEq(ticket.ownerOf(t1), alice);
        assertEq(ticket.ownerOf(t2), address(market));
        assertEq(market.returnListings(id, 10), 1);
        assertEq(ticket.ownerOf(t2), alice);
        assertEq(market.openListings(id), 0);
        assertEq(market.returnListings(id, 10), 0);
    }

    function test_cancelledEventRefusesListing() public {
        vm.prank(organizer);
        events.cancel(id);
        vm.prank(alice);
        vm.expectRevert(CatracaMarketplace.ResaleClosed.selector);
        market.list(t1, 50e6);
    }

    function test_closeForRefundOnlyEvents() public {
        vm.expectRevert(CatracaMarketplace.NotEvents.selector);
        market.closeForRefund(t1);
    }
}
