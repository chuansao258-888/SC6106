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
        uint8 roles;
        bool active;
        uint64 joinedAt;
        bytes32 uenHash;
    }

    mapping(address => Participant) private _participants;
    mapping(bytes32 uenHash => mapping(Role => bool)) private _uenRoleTaken;

    error ZeroAddress();
    error InvalidRole();
    error UenMismatch(address account);
    error RoleAlreadyHeld(address account, Role role);
    error UenRoleTaken(bytes32 uenHash, Role role);
    error NotOnboarded(address account);

    event ParticipantOnboarded(address indexed account, Role indexed role, bytes32 uenHash);
    event ParticipantStatusChanged(address indexed account, bool active);

    constructor() {
        _grantRole(DEFAULT_ADMIN_ROLE, msg.sender);
        _grantRole(KYC_ADMIN_ROLE, msg.sender);
    }

    /// @notice Register a KYC'd participant with a role and its UEN hash.
    function onboard(address account, Role role, bytes32 uenHash) external onlyRole(KYC_ADMIN_ROLE) {
        if (account == address(0)) revert ZeroAddress();
        if (role == Role.None) revert InvalidRole();
        Participant storage participant = _participants[account];
        uint8 roleBit = uint8(1 << uint8(role));
        if (participant.roles != 0) {
            if (participant.uenHash != uenHash) revert UenMismatch(account);
            if (participant.roles & roleBit != 0) revert RoleAlreadyHeld(account, role);
        }
        if (_uenRoleTaken[uenHash][role]) revert UenRoleTaken(uenHash, role);
        if (participant.roles == 0) {
            participant.uenHash = uenHash;
            participant.joinedAt = uint64(block.timestamp);
            participant.active = true;
        }
        participant.roles |= roleBit;
        _uenRoleTaken[uenHash][role] = true;
        emit ParticipantOnboarded(account, role, uenHash);
    }

    /// @notice Suspend or restore an onboarded participant.
    function setActive(address account, bool active) external onlyRole(KYC_ADMIN_ROLE) {
        Participant storage participant = _participants[account];
        if (participant.roles == 0) revert NotOnboarded(account);
        participant.active = active;
        emit ParticipantStatusChanged(account, active);
    }

    /// @notice True only for an onboarded, active account that holds this role.
    function isActive(address account, Role role) external view returns (bool) {
        Participant storage participant = _participants[account];
        return participant.active && role != Role.None && participant.roles & uint8(1 << uint8(role)) != 0;
    }

    /// @notice The role bitmask held by an account.
    function rolesOf(address account) external view returns (uint8) {
        return _participants[account].roles;
    }

    /// @notice True when `account` shares a UEN with either party (unknown accounts never match).
    function sharesUen(address account, address a, address b) external view returns (bool) {
        bytes32 uenHash = _participants[account].uenHash;
        return uenHash != bytes32(0) && (uenHash == _participants[a].uenHash || uenHash == _participants[b].uenHash);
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
