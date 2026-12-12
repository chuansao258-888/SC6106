// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";

/// @title ParticipantRegistry
/// @notice KYC'd participants (role, UEN hash, active flag); one wallet per UEN per role.
contract ParticipantRegistry is AccessControl {
    bytes32 public constant KYC_ADMIN_ROLE = keccak256("KYC_ADMIN_ROLE");

    enum Role {
        None,
        Supplier,
        Buyer,
        Financier
    }

    struct Participant {
        Role role;
        bool active;
        uint64 joinedAt;
        bytes32 uenHash;
    }

    mapping(address => Participant) private _participants;
    mapping(bytes32 uenHash => mapping(Role => bool)) private _uenRoleTaken;

    error ZeroAddress();
    error InvalidRole();
    error AlreadyOnboarded(address account);
    error UenRoleTaken(bytes32 uenHash, Role role);
    error NotOnboarded(address account);

    event ParticipantOnboarded(address indexed account, Role indexed role, bytes32 uenHash);
    event ParticipantStatusChanged(address indexed account, bool active);

    constructor() {
        _grantRole(DEFAULT_ADMIN_ROLE, msg.sender);
        _grantRole(KYC_ADMIN_ROLE, msg.sender);
    }

    /// @notice Register a KYC'd participant with exactly one role and its UEN hash.
    function onboard(address account, Role role, bytes32 uenHash) external onlyRole(KYC_ADMIN_ROLE) {
        if (account == address(0)) revert ZeroAddress();
        if (role == Role.None) revert InvalidRole();
        if (_participants[account].role != Role.None) revert AlreadyOnboarded(account);
        if (_uenRoleTaken[uenHash][role]) revert UenRoleTaken(uenHash, role);
        _participants[account] = Participant({role: role, active: true, joinedAt: uint64(block.timestamp), uenHash: uenHash});
        _uenRoleTaken[uenHash][role] = true;
        emit ParticipantOnboarded(account, role, uenHash);
    }

    /// @notice Suspend or restore an onboarded participant.
    function setActive(address account, bool active) external onlyRole(KYC_ADMIN_ROLE) {
        Participant storage participant = _participants[account];
        if (participant.role == Role.None) revert NotOnboarded(account);
        participant.active = active;
        emit ParticipantStatusChanged(account, active);
    }

    /// @notice True only for an onboarded, active account holding exactly this role.
    function isActive(address account, Role role) external view returns (bool) {
        Participant storage participant = _participants[account];
        return participant.active && participant.role == role;
    }

    /// @notice The UEN hash the account was onboarded with (bytes32(0) when unknown).
    function uenHashOf(address account) external view returns (bytes32) {
        return _participants[account].uenHash;
    }

    /// @notice The full participant record.
    function participantOf(address account) external view returns (Participant memory) {
        return _participants[account];
    }
}
