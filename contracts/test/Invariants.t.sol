// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {CatracaEvents} from "../src/CatracaEvents.sol";
import {CatracaMarketplace} from "../src/CatracaMarketplace.sol";
import {CatracaTicket} from "../src/CatracaTicket.sol";
import {MockUSD} from "../src/MockUSD.sol";
import {CatracaFixture} from "./helpers/CatracaFixture.sol";

/// @dev Random actor drives buy / list / cancel / resale / direct transfer / cancel event / refunds.
contract Handler is Test {
    CatracaEvents public events;
    CatracaMarketplace public market;
    CatracaTicket public ticket;
    MockUSD public usd;
    uint64 public id;
    address public organizer;
    address[] public actors;

    /// Ghost: holder-to-holder moves that did not go through a module (must stay 0 before end).
    uint256 public illicitMoves;

    constructor(CatracaEvents e, CatracaMarketplace m, CatracaTicket t, MockUSD u, uint64 id_, address org) {
        events = e;
        market = m;
        ticket = t;
        usd = u;
        id = id_;
        organizer = org;
        for (uint256 i = 0; i < 4; i++) {
            address a = makeAddr(string(abi.encode("actor", i)));
            actors.push(a);
            deal(address(usd), a, 1_000_000e6);
            vm.startPrank(a);
            usd.approve(address(events), type(uint256).max);
            usd.approve(address(market), type(uint256).max);
            vm.stopPrank();
        }
    }

    function actorCount() external view returns (uint256) {
        return actors.length;
    }

    function _actor(uint256 s) internal view returns (address) {
        return actors[s % actors.length];
    }

    function _token(uint256 s) internal view returns (uint256) {
        uint32 sold = events.getEvent(id).sold;
        if (sold == 0) return 0;
        return events.tokenIdOf(id, 1 + (s % sold));
    }

    function buy(uint256 s, uint8 qty) external {
        vm.prank(_actor(s));
        try events.buy(id, uint32(bound(qty, 1, 3))) {} catch {}
    }

    function list(uint256 s, uint256 price) external {
        uint256 t = _token(s);
        if (t == 0) return;
        address owner = ticket.ownerOrZero(t);
        if (owner == address(0) || owner == address(market)) return;
        vm.prank(owner);
        try market.list(t, bound(price, 0, events.maxResalePrice(id))) {} catch {}
    }

    function cancelListing(uint256 s) external {
        uint256 t = _token(s);
        address seller = market.sellerOf(t);
        if (seller == address(0)) return;
        vm.prank(seller);
        market.cancelListing(t);
    }

    function resale(uint256 s, uint256 b) external {
        uint256 t = _token(s);
        if (market.sellerOf(t) == address(0)) return;
        vm.prank(_actor(b));
        try market.buy(t) {} catch {}
    }

    function directTransfer(uint256 s, uint256 b) external {
        uint256 t = _token(s);
        address owner = ticket.ownerOrZero(t);
        if (owner == address(0) || owner == address(market)) return;
        address to = _actor(b);
        if (to == owner) return;
        vm.prank(owner);
        try ticket.transferFrom(owner, to, t) {
            if (block.timestamp < events.getEvent(id).end) illicitMoves++;
        } catch {}
    }

    function cancelEvent() external {
        vm.prank(organizer);
        try events.cancel(id) {} catch {}
    }

    function refunds(uint8 n) external {
        try events.processRefunds(id, uint32(bound(n, 1, 20))) {} catch {}
    }

    function warp(uint32 dt) external {
        // Stay before the end so the transfer lock applies.
        uint256 end = events.getEvent(id).end;
        uint256 next = block.timestamp + bound(dt, 0, 2 days);
        if (next >= end) next = end - 1;
        vm.warp(next);
    }
}

contract InvariantsTest is CatracaFixture {
    Handler handler;
    uint64 id;

    function setUp() public {
        _deployCatraca();
        CatracaEvents.EventConfig memory c = _config();
        c.supply = 60;
        id = _create(c);
        _openSales(id);
        handler = new Handler(events, market, ticket, usd, id, organizer);
        targetContract(address(handler));
    }

    /// FR-011: holders cannot move tickets outside the marketplace before the end.
    function invariant_noDirectTransfersBeforeEnd() public view {
        assertEq(handler.illicitMoves(), 0);
    }

    /// Sum of per-account holdings equals live (unburned) tickets.
    function invariant_holdingsMatchLiveTickets() public view {
        uint256 sum;
        for (uint256 i = 0; i < handler.actorCount(); i++) {
            sum += events.holdings(id, handler.actors(i));
        }
        uint256 live;
        uint32 sold = events.getEvent(id).sold;
        for (uint256 s = 1; s <= sold; s++) {
            if (ticket.ownerOrZero(events.tokenIdOf(id, s)) != address(0)) live++;
        }
        assertEq(sum, live);
    }

    /// Escrow always covers face value for every live ticket while proceeds are not withdrawn (US4).
    function invariant_escrowCoversLiveTickets() public view {
        CatracaEvents.EventView memory e = events.getEvent(id);
        uint256 live;
        for (uint256 s = 1; s <= e.sold; s++) {
            if (ticket.ownerOrZero(events.tokenIdOf(id, s)) != address(0)) live++;
        }
        if (!e.withdrawn) {
            assertGe(usd.balanceOf(address(events)), uint256(e.faceValue) * live);
            assertEq(e.proceedsHeld, uint256(e.faceValue) * live);
        }
    }

    /// Holdings never exceed the limit.
    function invariant_limitRespected() public view {
        uint8 limit = events.getEvent(id).limitPerAccount;
        for (uint256 i = 0; i < handler.actorCount(); i++) {
            assertLe(events.holdings(id, handler.actors(i)), limit);
        }
    }
}
