// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {InvoiceRegistry} from "./InvoiceRegistry.sol";
import {ParticipantRegistry} from "./ParticipantRegistry.sol";

/// @title FinancingPool
/// @notice Listing terms, funding, repayment split and default declaration for confirmed receivables.
contract FinancingPool is AccessControl, Pausable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    bytes32 public constant PAUSER_ROLE = keccak256("PAUSER_ROLE");
    uint16 public constant MAX_BPS = 10_000;
    uint64 public constant MAX_GRACE_PERIOD = 90 days;
    uint64 public constant DEFAULT_GRACE_PERIOD = 7 days;

    struct Listing {
        uint16 advanceBps;
        uint16 feeBps;
        address financier;
        uint64 fundedAt;
        uint128 advance;
    }

    InvoiceRegistry private immutable _registry;
    ParticipantRegistry private immutable _participants;
    IERC20 private immutable _token;

    mapping(uint256 tokenId => Listing) public listings;
    uint64 public gracePeriod = DEFAULT_GRACE_PERIOD;

    error NotActive(address account, ParticipantRegistry.Role role);
    error NotInvoiceSupplier(uint256 id);
    error InvalidStatus(uint256 id, InvoiceRegistry.Status current);
    error InvalidTerms();
    error InvoiceOverdue(uint256 id, uint64 dueDate);
    error NotTokenHolder(uint256 id);
    error GracePeriodNotOver(uint256 availableAt);
    error GracePeriodTooLong(uint64 maxPeriod);
    error SameParty();

    event Listed(uint256 indexed id, uint16 advanceBps, uint16 feeBps);
    event Delisted(uint256 indexed id);
    event Funded(uint256 indexed id, address financier, uint128 advance);
    event Repaid(uint256 indexed id, address payer, uint128 financierShare, uint128 supplierRemainder);
    event DefaultDeclared(uint256 indexed id);
    event GracePeriodSet(uint64 oldPeriod, uint64 newPeriod);

    constructor(InvoiceRegistry registry, ParticipantRegistry participants, IERC20 token) {
        _registry = registry;
        _participants = participants;
        _token = token;
        _grantRole(DEFAULT_ADMIN_ROLE, msg.sender);
        _grantRole(PAUSER_ROLE, msg.sender);
    }

    /// @notice Put a confirmed invoice on the market with flat-fee terms.
    function list(uint256 id, uint16 advanceBps, uint16 feeBps) external whenNotPaused {
        InvoiceRegistry.Invoice memory invoice = _registry.getInvoice(id);
        if (msg.sender != invoice.supplier) revert NotInvoiceSupplier(id);
        if (!_participants.isActive(msg.sender, ParticipantRegistry.Role.Supplier)) {
            revert NotActive(msg.sender, ParticipantRegistry.Role.Supplier);
        }
        if (invoice.status != InvoiceRegistry.Status.Confirmed) revert InvalidStatus(id, invoice.status);
        if (block.timestamp >= invoice.dueDate) revert InvoiceOverdue(id, invoice.dueDate);
        if (advanceBps == 0 || uint256(advanceBps) + feeBps > MAX_BPS) revert InvalidTerms();

        Listing storage listing = listings[id];
        listing.advanceBps = advanceBps;
        listing.feeBps = feeBps;
        _registry.setStatus(id, InvoiceRegistry.Status.Listed);
        emit Listed(id, advanceBps, feeBps);
    }

    /// @notice Withdraw a listed invoice from the market.
    function delist(uint256 id) external {
        InvoiceRegistry.Invoice memory invoice = _registry.getInvoice(id);
        if (msg.sender != invoice.supplier) revert NotInvoiceSupplier(id);
        if (!_participants.isActive(msg.sender, ParticipantRegistry.Role.Supplier)) {
            revert NotActive(msg.sender, ParticipantRegistry.Role.Supplier);
        }
        if (invoice.status != InvoiceRegistry.Status.Listed) revert InvalidStatus(id, invoice.status);
        delete listings[id];
        _registry.setStatus(id, InvoiceRegistry.Status.Confirmed);
        emit Delisted(id);
    }

    /// @notice Finance a listed invoice: effects first, then the advance moves from the financier to the supplier.
    function fund(uint256 id) external whenNotPaused nonReentrant {
        if (!_participants.isActive(msg.sender, ParticipantRegistry.Role.Financier)) {
            revert NotActive(msg.sender, ParticipantRegistry.Role.Financier);
        }
        InvoiceRegistry.Invoice memory invoice = _registry.getInvoice(id);
        if (invoice.status != InvoiceRegistry.Status.Listed) revert InvalidStatus(id, invoice.status);
        if (block.timestamp >= invoice.dueDate) revert InvoiceOverdue(id, invoice.dueDate);
        // a party funding its own invoice would fake both the financing and the buyer's record
        if (_participants.sharesUen(msg.sender, invoice.supplier, invoice.buyer)) revert SameParty();

        Listing storage listing = listings[id];
        uint128 advance = uint128(uint256(invoice.amount) * listing.advanceBps / MAX_BPS);

        listing.financier = msg.sender;
        listing.fundedAt = uint64(block.timestamp);
        listing.advance = advance;
        // setStatus(Financed) first: transferReceivable runs against a Financed invoice.
        _registry.setStatus(id, InvoiceRegistry.Status.Financed);
        _registry.transferReceivable(id, msg.sender);
        _token.safeTransferFrom(msg.sender, invoice.supplier, advance);
        emit Funded(id, msg.sender, advance);
    }

    /// @notice Settle a financed invoice: pull the face value, split it to the current holder and the supplier. Works while paused.
    function repay(uint256 id) external nonReentrant {
        InvoiceRegistry.Invoice memory invoice = _registry.getInvoice(id);
        if (invoice.status != InvoiceRegistry.Status.Financed) revert InvalidStatus(id, invoice.status);

        Listing memory listing = listings[id];
        uint128 financierShare = listing.advance + uint128(uint256(invoice.amount) * listing.feeBps / MAX_BPS);
        uint128 supplierRemainder = invoice.amount - financierShare;
        address holder = _registry.ownerOf(id);

        _registry.setStatus(id, InvoiceRegistry.Status.Repaid);
        _token.safeTransferFrom(msg.sender, address(this), invoice.amount);
        if (financierShare > 0) _token.safeTransfer(holder, financierShare);
        if (supplierRemainder > 0) _token.safeTransfer(invoice.supplier, supplierRemainder);
        emit Repaid(id, msg.sender, financierShare, supplierRemainder);
    }

    /// @notice The financing financier declares an unpaid receivable past due + grace.
    function declareDefault(uint256 id) external {
        InvoiceRegistry.Invoice memory invoice = _registry.getInvoice(id);
        if (!_participants.isActive(msg.sender, ParticipantRegistry.Role.Financier)) {
            revert NotActive(msg.sender, ParticipantRegistry.Role.Financier);
        }
        if (invoice.status != InvoiceRegistry.Status.Financed) revert InvalidStatus(id, invoice.status);
        if (_registry.ownerOf(id) != msg.sender) revert NotTokenHolder(id);
        uint256 availableAt = uint256(invoice.dueDate) + gracePeriod;
        if (block.timestamp <= availableAt) revert GracePeriodNotOver(availableAt);
        _registry.recordDefault(id);
        emit DefaultDeclared(id);
    }

    /// @notice Change the grace period before defaults can be declared.
    function setGracePeriod(uint64 newPeriod) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (newPeriod > MAX_GRACE_PERIOD) revert GracePeriodTooLong(MAX_GRACE_PERIOD);
        emit GracePeriodSet(gracePeriod, newPeriod);
        gracePeriod = newPeriod;
    }

    /// @notice Suspend listing and funding; repayment stays open.
    function pause() external onlyRole(PAUSER_ROLE) {
        _pause();
    }

    /// @notice Resume listing and funding.
    function unpause() external onlyRole(PAUSER_ROLE) {
        _unpause();
    }
}
