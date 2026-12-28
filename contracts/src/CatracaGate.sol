// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {CatracaEvents} from "./CatracaEvents.sol";
import {CatracaTicket} from "./CatracaTicket.sol";

/// @title CatracaGate
/// @notice Organizer-authorized scanners verify codes offline, then sign batches of admissions that anyone may
/// relay. The earliest admission of a ticket stands; later ones are flagged as duplicates.
contract CatracaGate is EIP712 {
    bytes32 public constant ADMISSIONS_TYPEHASH =
        keccak256("Admissions(uint64 eventId,uint256[] tokenIds,uint64[] times,uint256 nonce)");

    CatracaEvents public immutable events;
    CatracaTicket public immutable ticket;

    mapping(uint64 eventId => mapping(address scanner => bool)) public authorized;
    mapping(address scanner => mapping(uint256 nonce => bool)) public nonceUsed;
    mapping(uint256 tokenId => address) public admittedBy;

    error NotOrganizer();
    error ScannerNotAuthorized();
    error BadSignature();
    error NonceUsed();
    error LengthMismatch();
    error WrongEvent();

    event ScannerSet(uint64 indexed eventId, address indexed scanner, bool allowed);
    event AdmissionRecorded(
        uint64 indexed eventId, uint256 indexed tokenId, address indexed scanner, uint64 time
    );
    event DuplicateAdmission(
        uint64 indexed eventId, uint256 indexed tokenId, address indexed scanner, uint64 time, uint64 keptTime
    );

    constructor(CatracaEvents events_, CatracaTicket ticket_) EIP712("CatracaGate", "1") {
        events = events_;
        ticket = ticket_;
    }

    function setScanner(uint64 eventId, address scanner, bool allowed) external {
        if (events.organizerOf(eventId) != msg.sender) revert NotOrganizer();
        authorized[eventId][scanner] = allowed;
        emit ScannerSet(eventId, scanner, allowed);
    }

    function admissionsDigest(
        uint64 eventId,
        uint256[] calldata tokenIds,
        uint64[] calldata times,
        uint256 nonce
    ) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(
                abi.encode(
                    ADMISSIONS_TYPEHASH,
                    eventId,
                    keccak256(abi.encodePacked(tokenIds)),
                    keccak256(abi.encodePacked(times)),
                    nonce
                )
            )
        );
    }

    /// @notice Record a scanner-signed batch of admissions. Anyone may relay it.
    function recordAdmissions(
        uint64 eventId,
        uint256[] calldata tokenIds,
        uint64[] calldata times,
        uint256 nonce,
        bytes calldata scannerSig
    ) external {
        if (tokenIds.length != times.length) revert LengthMismatch();
        (address scanner, ECDSA.RecoverError err,) =
            ECDSA.tryRecover(admissionsDigest(eventId, tokenIds, times, nonce), scannerSig);
        if (err != ECDSA.RecoverError.NoError) revert BadSignature();
        if (!authorized[eventId][scanner]) revert ScannerNotAuthorized();
        if (nonceUsed[scanner][nonce]) revert NonceUsed();
        nonceUsed[scanner][nonce] = true;

        for (uint256 i = 0; i < tokenIds.length; i++) {
            uint256 tokenId = tokenIds[i];
            uint64 time = times[i];
            if (ticket.eventOf(tokenId) != eventId) revert WrongEvent();
            uint64 kept = ticket.admittedAt(tokenId);
            if (kept == 0) {
                _admit(eventId, tokenId, scanner, time);
            } else if (time < kept) {
                // An earlier admission arrived late: it stands, the previous one becomes the duplicate.
                emit DuplicateAdmission(eventId, tokenId, admittedBy[tokenId], kept, time);
                _admit(eventId, tokenId, scanner, time);
            } else {
                emit DuplicateAdmission(eventId, tokenId, scanner, time, kept);
            }
        }
    }

    function _admit(uint64 eventId, uint256 tokenId, address scanner, uint64 time) internal {
        admittedBy[tokenId] = scanner;
        ticket.markAttended(tokenId, time);
        emit AdmissionRecorded(eventId, tokenId, scanner, time);
    }

    function domainSeparator() external view returns (bytes32) {
        return _domainSeparatorV4();
    }
}
