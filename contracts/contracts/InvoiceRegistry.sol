// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ParticipantRegistry} from "./ParticipantRegistry.sol";

/// @title InvoiceRegistry
/// @notice One non-tradeable ERC-721 per receivable; canonical invoiceKey uniqueness and lifecycle state.
contract InvoiceRegistry is ERC721, AccessControl, Pausable {
    bytes32 public constant PAUSER_ROLE = keccak256("PAUSER_ROLE");
    bytes32 public constant POOL_ROLE = keccak256("POOL_ROLE");

    /// @dev Fixed domain so the same normalised fields always hash to the same key across deployments.
    bytes32 public constant KEY_DOMAIN = keccak256("INVOICECHAIN_INVOICE_KEY_V1");

    enum Status {
        None,
        Registered,
        Confirmed,
        Listed,
        Financed,
        Repaid,
        Defaulted,
        Rejected,
        Cancelled
    }

    struct Invoice {
        address supplier; // slot 0
        uint64 issueDate; // slot 0
        Status status; // slot 0
        address buyer; // slot 1
        uint64 dueDate; // slot 1
        uint128 amount; // slot 2 (cents)
        bytes32 invoiceKey; // slot 3
        bytes32 docHash; // slot 4
    }

    ParticipantRegistry private immutable _participantRegistry;
    mapping(uint256 tokenId => Invoice) private _invoices;
    mapping(bytes32 invoiceKey => uint256 tokenId) public activeTokenOf; // 0 = free
    mapping(address buyer => uint32) public defaultCount;
    uint256 private _nextId = 1;

    error NotActive(address account, ParticipantRegistry.Role role);
    error DuplicateInvoice(bytes32 key, uint256 existingId);
    error InvalidTerms();
    error NotInvoiceBuyer(uint256 id);
    error NotInvoiceSupplier(uint256 id);
    error InvalidStatus(uint256 id, Status current);
    error InvalidReason(uint8 reason);
    error TransferRestricted();
    error SameParty();

    event InvoiceRegistered(
        uint256 indexed id,
        bytes32 indexed key,
        address indexed supplier,
        address buyer,
        uint128 amount,
        uint64 issueDate,
        uint64 dueDate,
        bytes32 docHash
    );
    event InvoiceConfirmed(uint256 indexed id);
    event InvoiceRejected(uint256 indexed id, uint8 reason);
    event InvoiceCancelled(uint256 indexed id);
    event InvoiceStatusChanged(uint256 indexed id, Status prev, Status next);
    event InvoiceDefaulted(uint256 indexed id, address buyer);

    constructor(ParticipantRegistry participantRegistry) ERC721("InvoiceChain Receivable", "ICR") {
        _participantRegistry = participantRegistry;
        _grantRole(DEFAULT_ADMIN_ROLE, msg.sender);
        _grantRole(PAUSER_ROLE, msg.sender);
    }

    /// @notice Mint the canonical receivable token for a new invoice; the key is derived on-chain from registry UEN hashes.
    function register(
        address buyer,
        bytes32 invoiceNoHash,
        uint128 amount,
        uint64 issueDate,
        uint64 dueDate,
        bytes32 docHash
    ) external whenNotPaused returns (uint256) {
        if (!_participantRegistry.isActive(msg.sender, ParticipantRegistry.Role.Supplier)) {
            revert NotActive(msg.sender, ParticipantRegistry.Role.Supplier);
        }
        if (!_participantRegistry.isActive(buyer, ParticipantRegistry.Role.Buyer)) {
            revert NotActive(buyer, ParticipantRegistry.Role.Buyer);
        }
        bytes32 supplierUenHash = _participantRegistry.uenHashOf(msg.sender);
        bytes32 buyerUenHash = _participantRegistry.uenHashOf(buyer);
        // one company on both sides could confirm its own invoice
        if (supplierUenHash == buyerUenHash) revert SameParty();
        // Amount, issueDate <= now and a future dueDate are terms; none of them enter the key.
        if (amount == 0 || issueDate > block.timestamp || dueDate <= block.timestamp) revert InvalidTerms();

        bytes32 key = keccak256(abi.encode(KEY_DOMAIN, supplierUenHash, buyerUenHash, invoiceNoHash));
        uint256 existingId = activeTokenOf[key];
        if (existingId != 0) revert DuplicateInvoice(key, existingId);

        uint256 id = _nextId++;
        _invoices[id] = Invoice({
            supplier: msg.sender,
            issueDate: issueDate,
            status: Status.Registered,
            buyer: buyer,
            dueDate: dueDate,
            amount: amount,
            invoiceKey: key,
            docHash: docHash
        });
        activeTokenOf[key] = id;
        _mint(msg.sender, id);
        emit InvoiceRegistered(id, key, msg.sender, buyer, amount, issueDate, dueDate, docHash);
        return id;
    }

    /// @notice The named buyer accepts the receivable, unlocking financing.
    function confirm(uint256 id) external {
        Invoice storage invoice = _invoices[id];
        if (invoice.status == Status.None) revert InvalidStatus(id, Status.None);
        if (msg.sender != invoice.buyer) revert NotInvoiceBuyer(id);
        if (!_participantRegistry.isActive(msg.sender, ParticipantRegistry.Role.Buyer)) {
            revert NotActive(msg.sender, ParticipantRegistry.Role.Buyer);
        }
        if (invoice.status != Status.Registered) revert InvalidStatus(id, invoice.status);
        invoice.status = Status.Confirmed;
        emit InvoiceConfirmed(id);
    }

    /// @notice The buyer refuses the invoice (reason 1..4); allowed even while suspended or paused so bad invoices can always be refused.
    function reject(uint256 id, uint8 reason) external {
        Invoice storage invoice = _invoices[id];
        if (invoice.status == Status.None) revert InvalidStatus(id, Status.None);
        if (msg.sender != invoice.buyer) revert NotInvoiceBuyer(id);
        if (invoice.status != Status.Registered) revert InvalidStatus(id, invoice.status);
        // R15: 1 not recognised, 2 wrong amount, 3 wrong dates, 4 other.
        if (reason < 1 || reason > 4) revert InvalidReason(reason);
        invoice.status = Status.Rejected;
        delete activeTokenOf[invoice.invoiceKey];
        emit InvoiceRejected(id, reason);
    }

    /// @notice The supplier withdraws an unfunded invoice, freeing its key.
    function cancel(uint256 id) external {
        Invoice storage invoice = _invoices[id];
        if (invoice.status == Status.None) revert InvalidStatus(id, Status.None);
        if (msg.sender != invoice.supplier) revert NotInvoiceSupplier(id);
        if (!_participantRegistry.isActive(msg.sender, ParticipantRegistry.Role.Supplier)) {
            revert NotActive(msg.sender, ParticipantRegistry.Role.Supplier);
        }
        if (invoice.status != Status.Registered && invoice.status != Status.Confirmed) {
            revert InvalidStatus(id, invoice.status);
        }
        invoice.status = Status.Cancelled;
        delete activeTokenOf[invoice.invoiceKey];
        emit InvoiceCancelled(id);
    }

    /// @notice Move an invoice through the pool-driven part of the lifecycle.
    function setStatus(uint256 id, Status next) external onlyRole(POOL_ROLE) {
        Invoice storage invoice = _invoices[id];
        Status prev = invoice.status;
        bool allowed = (prev == Status.Confirmed && next == Status.Listed)
            || (prev == Status.Listed && next == Status.Confirmed)
            || (prev == Status.Listed && next == Status.Financed)
            || (prev == Status.Financed && next == Status.Repaid);
        if (!allowed) revert InvalidStatus(id, prev);
        invoice.status = next;
        emit InvoiceStatusChanged(id, prev, next);
    }

    /// @dev FinancingPool calls setStatus(id, Financed) first, then transferReceivable; Listed is accepted only so the two-step order is not load-bearing.
    /// @notice Move the receivable token to the financier; pool-only.
    function transferReceivable(uint256 id, address to) external onlyRole(POOL_ROLE) {
        Invoice storage invoice = _invoices[id];
        Status status = invoice.status;
        if (status != Status.Financed && status != Status.Listed) revert InvalidStatus(id, status);
        // auth = address(0): the pool drives the move itself, no ERC-721 approval exists.
        _update(to, id, address(0));
    }

    /// @notice Record the buyer's default on a financed invoice; pool-only.
    function recordDefault(uint256 id) external onlyRole(POOL_ROLE) {
        Invoice storage invoice = _invoices[id];
        if (invoice.status != Status.Financed) revert InvalidStatus(id, invoice.status);
        invoice.status = Status.Defaulted;
        defaultCount[invoice.buyer]++;
        emit InvoiceDefaulted(id, invoice.buyer);
    }

    /// @notice The full invoice record; unknown ids revert InvalidStatus(id, 0).
    function getInvoice(uint256 id) external view returns (Invoice memory) {
        Invoice storage invoice = _invoices[id];
        if (invoice.status == Status.None) revert InvalidStatus(id, Status.None);
        return invoice;
    }

    /// @notice True while a key is held by a live (non-rejected, non-cancelled) invoice.
    function isKeyActive(bytes32 key) external view returns (bool) {
        return activeTokenOf[key] != 0;
    }

    /// @notice Suspend registration.
    function pause() external onlyRole(PAUSER_ROLE) {
        _pause();
    }

    /// @notice Resume registration.
    function unpause() external onlyRole(PAUSER_ROLE) {
        _unpause();
    }

    /// @dev Tokens may only move by protocol action (mint, or a POOL_ROLE call), never on the open market.
    function _update(address to, uint256 id, address auth) internal override returns (address) {
        if (_ownerOf(id) != address(0) && !hasRole(POOL_ROLE, msg.sender)) revert TransferRestricted();
        return super._update(to, id, auth);
    }

    function supportsInterface(bytes4 interfaceId) public view override(ERC721, AccessControl) returns (bool) {
        return super.supportsInterface(interfaceId);
    }
}
