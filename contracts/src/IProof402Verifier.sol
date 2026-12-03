// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Proof402Types} from "./Proof402Types.sol";

/// @title IProof402Verifier — deterministic evidence adjudication interface.
/// @notice A Proof402 verifier decides, from the committed policy and the submitted
///         evidence alone, whether the seller earned capture. It must be
///         deterministic, gas-bounded, and leave no persistent state on failure
///         (fresh-sandbox adjudication). The escrow treats a reverting or
///         out-of-gas verification as a NEUTRAL failure: the task stays open.
interface IProof402Verifier {
    /// @notice Stable version string. Bound into the policy commitment by the buyer's
    ///         tooling so a verifier upgrade implies a different policy hash.
    function verifierVersion() external view returns (string memory);

    /// @notice Adjudicate submitted evidence against the committed policy.
    /// @param policy the full committed policy (target/invariant bindings checked here)
    /// @param evidence verifier-specific evidence bytes
    /// @return passed true iff the committed predicate holds for this evidence
    function verify(Proof402Types.Policy calldata policy, bytes calldata evidence)
        external
        returns (bool passed);
}
