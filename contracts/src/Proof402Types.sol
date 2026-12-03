// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title Proof402 shared types.
/// @notice The policy is the single commitment object of the protocol: it is hashed
///         onchain at task creation and mirrored offchain by the Haskell policy
///         compiler (`policy/`). Any change to any field changes the hash.
library Proof402Types {
    /// @notice Lifecycle of a Proof402 task. Terminal states are Captured, Reclaimed, Voided.
    enum TaskState {
        None,
        Open,
        Captured,
        Reclaimed,
        Voided
    }

    /// @notice The full committed policy. Hashed as `keccak256(abi.encode(policy))`
    ///         — field order below is part of the canonical encoding.
    /// @dev version and chainId are set by the escrow itself (never taken from user input).
    struct Policy {
        uint16 version;        // policy schema version (1)
        uint64 chainId;         // bound to the deploying chain
        address buyer;          // funds owner; receives reclaim/void refunds
        address seller;         // FIXED payout recipient on capture
        address verifier;       // IProof402Verifier that adjudicates evidence
        address target;         // challenge target bound by the verifier
        bytes32 invariantId;    // identifier of the committed invariant
        uint256 maxAmount;      // escrowed amount (USDC, 6 dp)
        uint64 deadline;       // unix seconds; after this the buyer may reclaim
        uint256 salt;           // buyer-supplied uniqueness
    }

    /// @notice Canonical policy hash. Same encoding is produced by `policy/` (Haskell)
    ///         and pinned by golden-vector tests on both sides.
    function policyHash(Policy memory p) internal pure returns (bytes32) {
        return keccak256(abi.encode(p));
    }
}
