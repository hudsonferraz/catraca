// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {CatracaTicket} from "../src/CatracaTicket.sol";
import {CatracaFixture} from "./helpers/CatracaFixture.sol";

contract CatracaTicketTest is CatracaFixture {
    uint64 id;

    function setUp() public {
        _deployCatraca();
        id = _create();
        _openSales(id);
        _buy(alice, id, 2);
    }

    function test_metadata() public view {
        assertEq(ticket.name(), "Catraca Ticket");
        assertEq(ticket.symbol(), "CTIX");
    }

    function test_tokenIdEncodesEventAndSerial() public view {
        assertEq(ticket.ownerOf(_tokenId(id, 1)), alice);
        assertEq(ticket.ownerOf(_tokenId(id, 2)), alice);
        assertEq(ticket.eventOf(_tokenId(id, 2)), id);
        assertEq(ticket.serialOf(_tokenId(id, 2)), 2);
    }

    function test_onlyEventsMintsAndBurns() public {
        vm.expectRevert(CatracaTicket.NotModule.selector);
        ticket.mint(alice, _tokenId(id, 99));
        vm.expectRevert(CatracaTicket.NotModule.selector);
        ticket.burn(_tokenId(id, 1));
    }

    function test_onlyGateMarksAttended() public {
        vm.expectRevert(CatracaTicket.NotModule.selector);
        ticket.markAttended(_tokenId(id, 1), uint64(block.timestamp));
        vm.prank(address(gate));
        ticket.markAttended(_tokenId(id, 1), 123);
        assertTrue(ticket.attended(_tokenId(id, 1)));
        assertEq(ticket.admittedAt(_tokenId(id, 1)), 123);
    }

    function test_modulesSetOnce() public {
        vm.expectRevert(CatracaTicket.ModulesAlreadySet.selector);
        ticket.setModules(alice, alice, alice);
    }

    function test_directTransferLockedBeforeEnd() public {
        uint256 t = _tokenId(id, 1);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(CatracaTicket.TransferLocked.selector, t));
        ticket.transferFrom(alice, bob, t);
    }

    function test_approvedOperatorStillLockedBeforeEnd() public {
        uint256 t = _tokenId(id, 1);
        vm.prank(alice);
        ticket.setApprovalForAll(bob, true);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(CatracaTicket.TransferLocked.selector, t));
        ticket.safeTransferFrom(alice, bob, t);
    }

    function test_lockedDuringDoorsOpen() public {
        uint256 t = _tokenId(id, 1);
        vm.warp(events.getEvent(id).doorsOpen);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(CatracaTicket.TransferLocked.selector, t));
        ticket.transferFrom(alice, bob, t);
    }

    function test_moduleTransferOnlyModules() public {
        vm.expectRevert(CatracaTicket.NotModule.selector);
        ticket.moduleTransfer(alice, bob, _tokenId(id, 1));
    }

    // US6: collectible after end
    function test_directTransferAfterEndKeepsAttended() public {
        uint256 t = _tokenId(id, 1);
        vm.prank(address(gate));
        ticket.markAttended(t, uint64(block.timestamp));
        vm.warp(events.getEvent(id).end);
        vm.prank(alice);
        ticket.transferFrom(alice, bob, t);
        assertEq(ticket.ownerOf(t), bob);
        assertTrue(ticket.attended(t));
    }

    function test_unattendedTicketStaysUnattendedAfterTransfer() public {
        uint256 t = _tokenId(id, 2);
        vm.warp(events.getEvent(id).end + 1);
        vm.prank(alice);
        ticket.safeTransferFrom(alice, carol, t);
        assertEq(ticket.ownerOf(t), carol);
        assertFalse(ticket.attended(t));
    }
}
