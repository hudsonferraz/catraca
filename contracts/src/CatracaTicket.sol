// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";

interface ITransferGate {
    function transferUnlocked(uint64 eventId) external view returns (bool);
}

/// @title CatracaTicket
/// @notice One ERC-721 token per ticket. `tokenId = eventId << 64 | serial`.
/// Until its event ends, a ticket only moves through Catraca modules (primary sale, marketplace, refunds);
/// after the end it becomes a freely transferable collectible that keeps its attended mark.
contract CatracaTicket is ERC721 {
    address public immutable deployer;
    address public events;
    address public marketplace;
    address public gate;

    mapping(uint256 tokenId => uint64) public admittedAt;

    error NotModule();
    error ModulesAlreadySet();
    error TransferLocked(uint256 tokenId);

    event Attended(uint256 indexed tokenId, uint64 time);

    constructor() ERC721("Catraca Ticket", "CTIX") {
        deployer = msg.sender;
    }

    /// @notice One-time wiring by the deployer.
    function setModules(address events_, address marketplace_, address gate_) external {
        if (msg.sender != deployer) revert NotModule();
        if (events != address(0)) revert ModulesAlreadySet();
        events = events_;
        marketplace = marketplace_;
        gate = gate_;
    }

    modifier only(address module) {
        if (msg.sender != module || module == address(0)) revert NotModule();
        _;
    }

    function mint(address to, uint256 tokenId) external only(events) {
        _mint(to, tokenId);
    }

    function burn(uint256 tokenId) external only(events) {
        _burn(tokenId);
    }

    /// @notice Module move without holder approval (marketplace escrow and settlement).
    function moduleTransfer(address from, address to, uint256 tokenId) external {
        if (msg.sender != marketplace && msg.sender != events) revert NotModule();
        _transfer(from, to, tokenId);
    }

    function markAttended(uint256 tokenId, uint64 time) external only(gate) {
        admittedAt[tokenId] = time;
        emit Attended(tokenId, time);
    }

    function attended(uint256 tokenId) external view returns (bool) {
        return admittedAt[tokenId] != 0;
    }

    function eventOf(uint256 tokenId) public pure returns (uint64) {
        return uint64(tokenId >> 64);
    }

    function serialOf(uint256 tokenId) public pure returns (uint64) {
        return uint64(tokenId);
    }

    /// @notice Owner without reverting for burned or unminted tokens.
    function ownerOrZero(uint256 tokenId) external view returns (address) {
        return _ownerOf(tokenId);
    }

    /// @dev Holder-initiated transfers (from != 0, to != 0, not a module) are locked until the event ends.
    function _update(address to, uint256 tokenId, address auth) internal override returns (address) {
        address from = _ownerOf(tokenId);
        bool isModule = msg.sender == events || msg.sender == marketplace;
        if (from != address(0) && to != address(0) && !isModule) {
            if (!ITransferGate(events).transferUnlocked(eventOf(tokenId))) revert TransferLocked(tokenId);
        }
        return super._update(to, tokenId, auth);
    }
}
