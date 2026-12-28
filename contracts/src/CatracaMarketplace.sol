// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {CatracaEvents} from "./CatracaEvents.sol";
import {CatracaTicket} from "./CatracaTicket.sol";

/// @title CatracaMarketplace
/// @notice The only way a ticket changes hands before its event ends. Listings are escrowed, capped at
/// `face * (1 + markupCap)`, and settle atomically: buyer pays, organizer gets the fee, seller gets the rest.
/// Resale closes at doors-open; open listings are then returned to their sellers in permissionless batches.
contract CatracaMarketplace is ReentrancyGuard {
    using SafeERC20 for IERC20;

    struct Listing {
        address seller;
        uint128 price;
        uint64 listedAt;
    }

    CatracaEvents public immutable events;
    CatracaTicket public immutable ticket;
    IERC20 public immutable usd;

    mapping(uint256 tokenId => Listing) internal _listings;
    mapping(uint64 eventId => uint32) public openListings;
    mapping(uint64 eventId => uint32) public returnCursor;

    error PriceAboveCap(uint256 max);
    error ResaleClosed();
    error NotHolder();
    error NotSeller();
    error ListingNotFound();
    error SelfPurchase();
    error ResaleStillOpen();
    error NotEvents();

    event Listed(uint64 indexed eventId, uint256 indexed tokenId, address indexed seller, uint256 price);
    event ListingCancelled(uint64 indexed eventId, uint256 indexed tokenId, address indexed seller);
    event ResaleCompleted(
        uint64 indexed eventId,
        uint256 indexed tokenId,
        address seller,
        address indexed buyer,
        uint256 price,
        uint256 fee
    );
    event ListingReturned(uint64 indexed eventId, uint256 indexed tokenId, address indexed seller);

    constructor(CatracaEvents events_, CatracaTicket ticket_, IERC20 usd_) {
        events = events_;
        ticket = ticket_;
        usd = usd_;
    }

    function _resaleOpen(uint64 eventId) internal view returns (bool) {
        return events.phase(eventId) == CatracaEvents.Phase.OnSale;
    }

    /// @notice List a ticket you hold. It moves into escrow until sold, cancelled or returned.
    function list(uint256 tokenId, uint256 price) external nonReentrant {
        uint64 eventId = ticket.eventOf(tokenId);
        if (!_resaleOpen(eventId)) revert ResaleClosed();
        if (ticket.ownerOrZero(tokenId) != msg.sender) revert NotHolder();
        uint256 max = events.maxResalePrice(eventId);
        if (price > max) revert PriceAboveCap(max);
        _listings[tokenId] = Listing(msg.sender, uint128(price), uint64(block.timestamp));
        openListings[eventId]++;
        ticket.moduleTransfer(msg.sender, address(this), tokenId);
        emit Listed(eventId, tokenId, msg.sender, price);
    }

    function cancelListing(uint256 tokenId) external nonReentrant {
        Listing memory l = _listings[tokenId];
        if (l.seller == address(0)) revert ListingNotFound();
        if (l.seller != msg.sender) revert NotSeller();
        uint64 eventId = ticket.eventOf(tokenId);
        _close(eventId, tokenId);
        ticket.moduleTransfer(address(this), l.seller, tokenId);
        emit ListingCancelled(eventId, tokenId, l.seller);
    }

    /// @notice Buy a listed ticket. The caller must have approved `price` mUSD to this contract.
    function buy(uint256 tokenId) external nonReentrant {
        Listing memory l = _listings[tokenId];
        if (l.seller == address(0)) revert ListingNotFound();
        uint64 eventId = ticket.eventOf(tokenId);
        if (!_resaleOpen(eventId)) revert ResaleClosed();
        if (l.seller == msg.sender) revert SelfPurchase();
        events.onResale(eventId, l.seller, msg.sender);
        _close(eventId, tokenId);
        uint256 fee = (uint256(l.price) * events.getEvent(eventId).resaleFeeBps) / 10_000;
        if (fee > 0) usd.safeTransferFrom(msg.sender, events.organizerOf(eventId), fee);
        if (l.price > fee) usd.safeTransferFrom(msg.sender, l.seller, l.price - fee);
        ticket.moduleTransfer(address(this), msg.sender, tokenId);
        emit ResaleCompleted(eventId, tokenId, l.seller, msg.sender, l.price, fee);
    }

    /// @notice Permissionless: after doors-open (or cancellation) return up to `maxCount` open listings.
    function returnListings(uint64 eventId, uint32 maxCount) external nonReentrant returns (uint32 returned) {
        CatracaEvents.Phase p = events.phase(eventId);
        if (p == CatracaEvents.Phase.Draft || p == CatracaEvents.Phase.OnSale) revert ResaleStillOpen();
        uint32 cursor = returnCursor[eventId];
        uint32 sold = events.getEvent(eventId).sold;
        while (cursor < sold && returned < maxCount && openListings[eventId] > 0) {
            cursor++;
            uint256 tokenId = events.tokenIdOf(eventId, cursor);
            Listing memory l = _listings[tokenId];
            if (l.seller == address(0)) continue;
            _close(eventId, tokenId);
            ticket.moduleTransfer(address(this), l.seller, tokenId);
            emit ListingReturned(eventId, tokenId, l.seller);
            returned++;
        }
        returnCursor[eventId] = cursor;
    }

    /// @notice Events module: close a listing because its event was cancelled; the ticket stays here to be burned.
    function closeForRefund(uint256 tokenId) external returns (address seller) {
        if (msg.sender != address(events)) revert NotEvents();
        seller = _listings[tokenId].seller;
        if (seller == address(0)) return seller;
        uint64 eventId = ticket.eventOf(tokenId);
        _close(eventId, tokenId);
        emit ListingReturned(eventId, tokenId, seller);
    }

    function _close(uint64 eventId, uint256 tokenId) internal {
        delete _listings[tokenId];
        openListings[eventId]--;
    }

    function getListing(uint256 tokenId) external view returns (Listing memory) {
        return _listings[tokenId];
    }

    function sellerOf(uint256 tokenId) external view returns (address) {
        return _listings[tokenId].seller;
    }
}
