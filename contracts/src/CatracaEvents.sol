// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {CatracaTicket} from "./CatracaTicket.sol";

interface IRefundableMarket {
    /// @dev Closes an open listing for a refund and returns its seller (address(0) if none).
    function closeForRefund(uint256 tokenId) external returns (address seller);
}

/// @title CatracaEvents
/// @notice Events with immutable sale rules, primary sales with a per-account holding limit, proceeds escrowed
/// until end + 24 h, and trustless batched refunds when an event is cancelled.
contract CatracaEvents is ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @notice Time after `end` before revenue can be withdrawn (1 day; minutes in the public demo).
    uint256 public immutable SETTLEMENT;
    uint32 public constant MAX_SUPPLY = 1000;
    uint16 public constant MAX_MARKUP_BPS = 10_000;
    uint16 public constant MAX_FEE_BPS = 2_000;
    uint8 public constant MAX_LIMIT = 10;

    enum Phase {
        Draft,
        OnSale,
        DoorsOpen,
        Ended,
        Settled,
        Cancelled
    }

    struct EventConfig {
        string name;
        string venue;
        uint64 saleStart;
        uint64 doorsOpen;
        uint64 start;
        uint64 end;
        uint32 supply;
        uint128 faceValue;
        uint16 markupCapBps;
        uint16 resaleFeeBps;
        uint8 limitPerAccount;
    }

    struct EventState {
        address organizer;
        uint32 sold;
        uint32 refundCursor;
        bool cancelled;
        bool withdrawn;
        uint128 proceedsHeld;
    }

    struct EventView {
        uint64 id;
        address organizer;
        string name;
        string venue;
        uint64 saleStart;
        uint64 doorsOpen;
        uint64 start;
        uint64 end;
        uint32 supply;
        uint128 faceValue;
        uint16 markupCapBps;
        uint16 resaleFeeBps;
        uint8 limitPerAccount;
        uint32 sold;
        uint128 proceedsHeld;
        bool cancelled;
        bool withdrawn;
        uint32 refundCursor;
    }

    CatracaTicket public immutable ticket;
    IERC20 public immutable usd;
    address public immutable deployer;
    address public marketplace;

    uint64 public eventCount;
    mapping(uint64 => EventConfig) internal _config;
    mapping(uint64 => EventState) internal _state;
    mapping(uint64 => mapping(address => uint8)) public holdings;
    mapping(address => bool) public isOrganizer;

    error NotOrganizer();
    error InvalidConfig(string reason);
    error ConfigLocked();
    error UnknownEvent();
    error NotOnSale();
    error SoldOut();
    error LimitExceeded();
    error InvalidQuantity();
    error CannotCancel();
    error NotCancelled();
    error NotHolder();
    error NotSettled();
    error AlreadyWithdrawn();
    error NotMarketplace();
    error MarketplaceAlreadySet();

    event OrganizerJoined(address indexed account);
    event EventCreated(uint64 indexed eventId, address indexed organizer);
    event EventUpdated(uint64 indexed eventId);
    event TicketPurchased(
        uint64 indexed eventId, uint256 indexed tokenId, address indexed buyer, uint256 price
    );
    event EventCancelled(uint64 indexed eventId);
    event TicketRefunded(
        uint64 indexed eventId, uint256 indexed tokenId, address indexed holder, uint256 amount
    );
    event ProceedsWithdrawn(uint64 indexed eventId, address indexed organizer, uint256 amount);

    constructor(CatracaTicket ticket_, IERC20 usd_, uint256 settlement_) {
        SETTLEMENT = settlement_;
        ticket = ticket_;
        usd = usd_;
        deployer = msg.sender;
    }

    function setMarketplace(address marketplace_) external {
        if (msg.sender != deployer) revert NotMarketplace();
        if (marketplace != address(0)) revert MarketplaceAlreadySet();
        marketplace = marketplace_;
    }

    // ------------------------------------------------------------------ organizers & config

    /// @notice Demo mode: any account can become an organizer.
    function becomeOrganizer() external {
        isOrganizer[msg.sender] = true;
        emit OrganizerJoined(msg.sender);
    }

    function createEvent(EventConfig calldata c) external returns (uint64 eventId) {
        if (!isOrganizer[msg.sender]) revert NotOrganizer();
        _validate(c);
        eventId = ++eventCount;
        _config[eventId] = c;
        _state[eventId].organizer = msg.sender;
        emit EventCreated(eventId, msg.sender);
    }

    /// @notice Edit an event while it is a draft (before sales open).
    function updateEvent(uint64 eventId, EventConfig calldata c) external {
        EventState storage s = _organizerOf(eventId);
        if (phase(eventId) != Phase.Draft || s.cancelled) revert ConfigLocked();
        _validate(c);
        _config[eventId] = c;
        emit EventUpdated(eventId);
    }

    function _validate(EventConfig calldata c) internal view {
        uint256 n = bytes(c.name).length;
        if (n == 0 || n > 80) revert InvalidConfig("name");
        n = bytes(c.venue).length;
        if (n == 0 || n > 80) revert InvalidConfig("venue");
        if (!(block.timestamp <= c.saleStart && c.saleStart < c.doorsOpen && c.doorsOpen <= c.start
                    && c.start < c.end)) {
            revert InvalidConfig("times");
        }
        if (c.supply == 0 || c.supply > MAX_SUPPLY) revert InvalidConfig("supply");
        if (c.faceValue == 0) revert InvalidConfig("faceValue");
        if (c.markupCapBps > MAX_MARKUP_BPS) revert InvalidConfig("markupCap");
        if (c.resaleFeeBps > MAX_FEE_BPS) revert InvalidConfig("resaleFee");
        if (c.limitPerAccount == 0 || c.limitPerAccount > MAX_LIMIT) revert InvalidConfig("limit");
    }

    function _organizerOf(uint64 eventId) internal view returns (EventState storage s) {
        s = _state[eventId];
        if (s.organizer == address(0)) revert UnknownEvent();
        if (s.organizer != msg.sender) revert NotOrganizer();
    }

    // ------------------------------------------------------------------ primary sale

    /// @notice Buy `quantity` tickets at face value. The caller must have approved `face * quantity` mUSD.
    function buy(uint64 eventId, uint32 quantity) external nonReentrant {
        EventState storage s = _state[eventId];
        if (s.organizer == address(0)) revert UnknownEvent();
        if (quantity == 0) revert InvalidQuantity();
        if (phase(eventId) != Phase.OnSale) revert NotOnSale();
        EventConfig storage c = _config[eventId];
        if (uint256(s.sold) + quantity > c.supply) revert SoldOut();
        uint256 held = holdings[eventId][msg.sender] + uint256(quantity);
        if (held > c.limitPerAccount) revert LimitExceeded();

        uint256 total = uint256(c.faceValue) * quantity;
        uint32 firstSerial = s.sold + 1;
        s.sold += quantity;
        s.proceedsHeld += uint128(total);
        holdings[eventId][msg.sender] = uint8(held);
        usd.safeTransferFrom(msg.sender, address(this), total);
        for (uint32 i = 0; i < quantity; i++) {
            uint256 tokenId = tokenIdOf(eventId, firstSerial + i);
            ticket.mint(msg.sender, tokenId);
            emit TicketPurchased(eventId, tokenId, msg.sender, c.faceValue);
        }
    }

    // ------------------------------------------------------------------ marketplace hook

    /// @notice Resale settlement: move one unit of holding from seller to buyer, enforcing the buyer's limit.
    function onResale(uint64 eventId, address seller, address buyer) external {
        if (msg.sender != marketplace) revert NotMarketplace();
        uint256 held = holdings[eventId][buyer] + 1;
        if (held > _config[eventId].limitPerAccount) revert LimitExceeded();
        holdings[eventId][buyer] = uint8(held);
        holdings[eventId][seller] -= 1;
    }

    // ------------------------------------------------------------------ cancellation & refunds

    /// @notice Cancel before doors open. Holders are then refunded face value by `processRefunds`.
    function cancel(uint64 eventId) external {
        EventState storage s = _organizerOf(eventId);
        Phase p = phase(eventId);
        if (p != Phase.Draft && p != Phase.OnSale) revert CannotCancel();
        s.cancelled = true;
        emit EventCancelled(eventId);
    }

    /// @notice Permissionless: refund up to `maxCount` tickets of a cancelled event. Returns how many were refunded.
    function processRefunds(uint64 eventId, uint32 maxCount) external nonReentrant returns (uint32 refunded) {
        EventState storage s = _state[eventId];
        if (!s.cancelled) revert NotCancelled();
        uint32 cursor = s.refundCursor;
        uint32 sold = s.sold;
        while (cursor < sold && refunded < maxCount) {
            cursor++;
            uint256 tokenId = tokenIdOf(eventId, cursor);
            if (ticket.ownerOrZero(tokenId) != address(0)) {
                _refund(eventId, tokenId);
                refunded++;
            }
        }
        s.refundCursor = cursor;
    }

    /// @notice A holder (or listing seller) of a cancelled event can claim their own refund at any time.
    function claimRefund(uint256 tokenId) external nonReentrant {
        uint64 eventId = ticket.eventOf(tokenId);
        if (!_state[eventId].cancelled) revert NotCancelled();
        if (_beneficiary(tokenId) != msg.sender) revert NotHolder();
        _refund(eventId, tokenId);
    }

    /// @notice Unrefunded tickets left for the keeper.
    function refundsPending(uint64 eventId) external view returns (bool) {
        EventState storage s = _state[eventId];
        return s.cancelled && s.refundCursor < s.sold;
    }

    function _beneficiary(uint256 tokenId) internal view returns (address holder) {
        holder = ticket.ownerOrZero(tokenId);
        if (holder == marketplace && marketplace != address(0)) {
            holder = CatracaMarketplaceView(marketplace).sellerOf(tokenId);
        }
    }

    function _refund(uint64 eventId, uint256 tokenId) internal {
        address holder = ticket.ownerOrZero(tokenId);
        if (holder == address(0)) revert NotHolder();
        if (holder == marketplace && marketplace != address(0)) {
            holder = IRefundableMarket(marketplace).closeForRefund(tokenId);
        }
        uint128 face = _config[eventId].faceValue;
        _state[eventId].proceedsHeld -= face;
        holdings[eventId][holder] -= 1;
        ticket.burn(tokenId);
        usd.safeTransfer(holder, face);
        emit TicketRefunded(eventId, tokenId, holder, face);
    }

    // ------------------------------------------------------------------ settlement

    /// @notice Organizer withdraws primary proceeds once the event ended more than 24 h ago.
    function withdraw(uint64 eventId) external nonReentrant {
        EventState storage s = _organizerOf(eventId);
        if (s.cancelled || phase(eventId) != Phase.Settled) revert NotSettled();
        if (s.withdrawn) revert AlreadyWithdrawn();
        s.withdrawn = true;
        uint256 amount = s.proceedsHeld;
        s.proceedsHeld = 0;
        usd.safeTransfer(msg.sender, amount);
        emit ProceedsWithdrawn(eventId, msg.sender, amount);
    }

    // ------------------------------------------------------------------ views

    function phase(uint64 eventId) public view returns (Phase) {
        EventState storage s = _state[eventId];
        if (s.organizer == address(0)) revert UnknownEvent();
        if (s.cancelled) return Phase.Cancelled;
        EventConfig storage c = _config[eventId];
        if (block.timestamp < c.saleStart) return Phase.Draft;
        if (block.timestamp < c.doorsOpen) return Phase.OnSale;
        if (block.timestamp < c.end) return Phase.DoorsOpen;
        if (block.timestamp < uint256(c.end) + SETTLEMENT) return Phase.Ended;
        return Phase.Settled;
    }

    /// @notice Holder-to-holder transfers are allowed only after a non-cancelled event has ended.
    function transferUnlocked(uint64 eventId) external view returns (bool) {
        return !_state[eventId].cancelled && block.timestamp >= _config[eventId].end
            && _state[eventId].organizer != address(0);
    }

    function maxResalePrice(uint64 eventId) public view returns (uint256) {
        EventConfig storage c = _config[eventId];
        return (uint256(c.faceValue) * (10_000 + c.markupCapBps)) / 10_000;
    }

    function tokenIdOf(uint64 eventId, uint256 serial) public pure returns (uint256) {
        return (uint256(eventId) << 64) | serial;
    }

    function organizerOf(uint64 eventId) external view returns (address) {
        return _state[eventId].organizer;
    }

    function getEvent(uint64 eventId) external view returns (EventView memory v) {
        EventState storage s = _state[eventId];
        if (s.organizer == address(0)) revert UnknownEvent();
        EventConfig storage c = _config[eventId];
        v = EventView({
            id: eventId,
            organizer: s.organizer,
            name: c.name,
            venue: c.venue,
            saleStart: c.saleStart,
            doorsOpen: c.doorsOpen,
            start: c.start,
            end: c.end,
            supply: c.supply,
            faceValue: c.faceValue,
            markupCapBps: c.markupCapBps,
            resaleFeeBps: c.resaleFeeBps,
            limitPerAccount: c.limitPerAccount,
            sold: s.sold,
            proceedsHeld: s.proceedsHeld,
            cancelled: s.cancelled,
            withdrawn: s.withdrawn,
            refundCursor: s.refundCursor
        });
    }
}

interface CatracaMarketplaceView {
    function sellerOf(uint256 tokenId) external view returns (address);
}
