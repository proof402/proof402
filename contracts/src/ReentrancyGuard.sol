// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title Tiny reentrancy guard (no external dependencies).
/// @notice One guard per escrow instance. `submitEvidence` reaches an external
///         verifier before settling, so a re-entrant verifier must be stopped.
contract ReentrancyGuard {
    uint256 private constant _NOT_ENTERED = 1;
    uint256 private constant _ENTERED = 2;

    uint256 private _status = _NOT_ENTERED;

    modifier nonReentrant() {
        require(_status == _NOT_ENTERED, "P402: reentrant call");
        _status = _ENTERED;
        _;
        _status = _NOT_ENTERED;
    }
}
