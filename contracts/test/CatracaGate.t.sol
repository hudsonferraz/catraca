// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {CatracaGate} from "../src/CatracaGate.sol";
import {CatracaFixture} from "./helpers/CatracaFixture.sol";

contract CatracaGateTest is CatracaFixture {
    uint64 id;
    uint256 scannerKey = 0x5CA;
    address scanner;
    uint256 otherKey = 0x5CB;
    address other;

    function setUp() public {
        _deployCatraca();
        id = _create();
        _openSales(id);
        _buy(alice, id, 2);
        scanner = vm.addr(scannerKey);
        other = vm.addr(otherKey);
        vm.prank(organizer);
        gate.setScanner(id, scanner, true);
        vm.prank(organizer);
        gate.setScanner(id, other, true);
        vm.warp(events.getEvent(id).doorsOpen);
    }

    function _sign(uint256 key, uint256[] memory ids, uint64[] memory times, uint256 nonce)
        internal
        view
        returns (bytes memory)
    {
        bytes32 structHash = keccak256(
            abi.encode(
                keccak256("Admissions(uint64 eventId,uint256[] tokenIds,uint64[] times,uint256 nonce)"),
                id,
                keccak256(abi.encodePacked(ids)),
                keccak256(abi.encodePacked(times)),
                nonce
            )
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", gate.domainSeparator(), structHash));
        assertEq(digest, gate.admissionsDigest(id, ids, times, nonce));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    function _one(uint256 tokenId, uint64 time)
        internal
        pure
        returns (uint256[] memory ids, uint64[] memory times)
    {
        ids = new uint256[](1);
        times = new uint64[](1);
        ids[0] = tokenId;
        times[0] = time;
    }

    function test_setScannerOrganizerOnly() public {
        vm.prank(alice);
        vm.expectRevert(CatracaGate.NotOrganizer.selector);
        gate.setScanner(id, alice, true);
        vm.expectEmit(true, true, false, true);
        emit CatracaGate.ScannerSet(id, scanner, false);
        vm.prank(organizer);
        gate.setScanner(id, scanner, false);
        assertFalse(gate.authorized(id, scanner));
    }

    function test_recordBatchMarksAttended() public {
        uint256[] memory ids = new uint256[](2);
        uint64[] memory times = new uint64[](2);
        ids[0] = _tokenId(id, 1);
        ids[1] = _tokenId(id, 2);
        times[0] = uint64(block.timestamp);
        times[1] = uint64(block.timestamp + 5);
        bytes memory sig = _sign(scannerKey, ids, times, 1);
        vm.expectEmit(true, true, true, true);
        emit CatracaGate.AdmissionRecorded(id, ids[0], scanner, times[0]);
        vm.prank(carol); // anyone may relay
        gate.recordAdmissions(id, ids, times, 1, sig);
        assertTrue(ticket.attended(ids[0]));
        assertEq(ticket.admittedAt(ids[1]), times[1]);
        assertEq(gate.admittedBy(ids[0]), scanner);
    }

    function test_unauthorizedScanner() public {
        (uint256[] memory ids, uint64[] memory times) = _one(_tokenId(id, 1), uint64(block.timestamp));
        bytes memory sig = _sign(0xBAD, ids, times, 1);
        vm.expectRevert(CatracaGate.ScannerNotAuthorized.selector);
        gate.recordAdmissions(id, ids, times, 1, sig);
    }

    function test_revokedScanner() public {
        vm.prank(organizer);
        gate.setScanner(id, scanner, false);
        (uint256[] memory ids, uint64[] memory times) = _one(_tokenId(id, 1), uint64(block.timestamp));
        bytes memory sig = _sign(scannerKey, ids, times, 1);
        vm.expectRevert(CatracaGate.ScannerNotAuthorized.selector);
        gate.recordAdmissions(id, ids, times, 1, sig);
    }

    function test_badSignature() public {
        (uint256[] memory ids, uint64[] memory times) = _one(_tokenId(id, 1), uint64(block.timestamp));
        vm.expectRevert(CatracaGate.BadSignature.selector);
        gate.recordAdmissions(id, ids, times, 1, hex"1234");
    }

    function test_tamperedBatchRecoversOtherSigner() public {
        (uint256[] memory ids, uint64[] memory times) = _one(_tokenId(id, 1), uint64(block.timestamp));
        bytes memory sig = _sign(scannerKey, ids, times, 1);
        times[0] = 1;
        vm.expectRevert(CatracaGate.ScannerNotAuthorized.selector);
        gate.recordAdmissions(id, ids, times, 1, sig);
    }

    function test_nonceReplayRefused() public {
        (uint256[] memory ids, uint64[] memory times) = _one(_tokenId(id, 1), uint64(block.timestamp));
        bytes memory sig = _sign(scannerKey, ids, times, 7);
        gate.recordAdmissions(id, ids, times, 7, sig);
        vm.expectRevert(CatracaGate.NonceUsed.selector);
        gate.recordAdmissions(id, ids, times, 7, sig);
    }

    function test_laterAdmissionIsDuplicate() public {
        uint256 t = _tokenId(id, 1);
        uint64 first = uint64(block.timestamp);
        (uint256[] memory ids, uint64[] memory times) = _one(t, first);
        gate.recordAdmissions(id, ids, times, 1, _sign(scannerKey, ids, times, 1));
        (ids, times) = _one(t, first + 60);
        vm.expectEmit(true, true, true, true);
        emit CatracaGate.DuplicateAdmission(id, t, other, first + 60, first);
        gate.recordAdmissions(id, ids, times, 1, _sign(otherKey, ids, times, 1));
        assertEq(ticket.admittedAt(t), first);
        assertEq(gate.admittedBy(t), scanner);
    }

    function test_earlierAdmissionArrivingLateWins() public {
        uint256 t = _tokenId(id, 1);
        uint64 late = uint64(block.timestamp + 100);
        (uint256[] memory ids, uint64[] memory times) = _one(t, late);
        gate.recordAdmissions(id, ids, times, 1, _sign(scannerKey, ids, times, 1));
        uint64 early = late - 50;
        (ids, times) = _one(t, early);
        vm.expectEmit(true, true, true, true);
        emit CatracaGate.DuplicateAdmission(id, t, scanner, late, early);
        gate.recordAdmissions(id, ids, times, 2, _sign(otherKey, ids, times, 2));
        assertEq(ticket.admittedAt(t), early, "earliest time kept");
        assertEq(gate.admittedBy(t), other);
    }

    function test_wrongEventToken() public {
        uint64 id2 = _createLater();
        (uint256[] memory ids, uint64[] memory times) = _one(_tokenId(id2, 1), uint64(block.timestamp));
        bytes memory sig = _sign(scannerKey, ids, times, 1);
        vm.expectRevert(CatracaGate.WrongEvent.selector);
        gate.recordAdmissions(id, ids, times, 1, sig);
    }

    function _createLater() internal returns (uint64) {
        return _create(_config());
    }
}
