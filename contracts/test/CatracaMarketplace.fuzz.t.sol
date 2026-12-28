// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {CatracaEvents} from "../src/CatracaEvents.sol";
import {CatracaMarketplace} from "../src/CatracaMarketplace.sol";
import {CatracaFixture} from "./helpers/CatracaFixture.sol";

contract CatracaMarketplaceFuzzTest is CatracaFixture {
    function setUp() public {
        _deployCatraca();
    }

    /// Any accepted listing is <= the cap, and the buyer's payment splits exactly into fee + proceeds.
    function testFuzz_listingCapAndSplit(uint128 face, uint16 capBps, uint16 feeBps, uint256 price) public {
        CatracaEvents.EventConfig memory c = _config();
        c.faceValue = uint128(bound(face, 1, 1_000_000e6));
        c.markupCapBps = uint16(bound(capBps, 0, 10_000));
        c.resaleFeeBps = uint16(bound(feeBps, 0, 2_000));
        uint64 id = _create(c);
        _openSales(id);
        deal(address(usd), alice, c.faceValue);
        vm.prank(alice);
        usd.approve(address(events), c.faceValue);
        vm.prank(alice);
        events.buy(id, 1);
        uint256 t = _tokenId(id, 1);
        uint256 max = (uint256(c.faceValue) * (10_000 + c.markupCapBps)) / 10_000;
        price = bound(price, 0, max * 2);

        vm.prank(alice);
        try market.list(t, price) {
            assertLe(price, max);
        } catch (bytes memory err) {
            assertGt(price, max);
            assertEq(err, abi.encodeWithSelector(CatracaMarketplace.PriceAboveCap.selector, max));
            return;
        }

        _fund(bob, price);
        uint256 aliceBefore = usd.balanceOf(alice);
        uint256 orgBefore = usd.balanceOf(organizer);
        vm.prank(bob);
        market.buy(t);
        uint256 fee = usd.balanceOf(organizer) - orgBefore;
        uint256 proceeds = usd.balanceOf(alice) - aliceBefore;
        assertEq(fee + proceeds, price);
        assertEq(fee, (price * c.resaleFeeBps) / 10_000);
        assertEq(ticket.ownerOf(t), bob);
    }
}
