// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {CatracaEvents} from "../src/CatracaEvents.sol";
import {CatracaFixture} from "./helpers/CatracaFixture.sol";

contract CatracaEventsFuzzTest is CatracaFixture {
    address[4] buyers;

    function setUp() public {
        _deployCatraca();
        buyers = [alice, bob, carol, makeAddr("dave")];
    }

    /// Random buy sequences never exceed the per-account limit and never oversell.
    function testFuzz_holdingsAndSupplyBounded(uint8 limit, uint16 supply, uint256 seed) public {
        CatracaEvents.EventConfig memory c = _config();
        c.limitPerAccount = uint8(bound(limit, 1, 10));
        c.supply = uint32(bound(supply, 1, 30));
        uint64 id = _create(c);
        _openSales(id);
        for (uint256 i = 0; i < 24; i++) {
            seed = uint256(keccak256(abi.encode(seed, i)));
            address who = buyers[seed % 4];
            uint32 qty = uint32(1 + ((seed >> 8) % 4));
            _fund(who, uint256(FACE) * qty);
            vm.prank(who);
            try events.buy(id, qty) {} catch {}
            for (uint256 j = 0; j < 4; j++) {
                assertLe(events.holdings(id, buyers[j]), c.limitPerAccount);
                assertEq(events.holdings(id, buyers[j]), ticket.balanceOf(buyers[j]));
            }
            CatracaEvents.EventView memory e = events.getEvent(id);
            assertLe(e.sold, e.supply);
            assertEq(e.proceedsHeld, uint256(e.sold) * FACE);
        }
    }
}
