// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ChallengeVault} from "./ChallengeVault.sol";
import {IERC20} from "./IERC20.sol";

/// @title ChallengeVaultFactory — launches fresh sandbox vault instances.
/// @notice The factory is the `target` bound into the policy hash: a task commits to
///         "the vault template produced by this factory", and the verifier checks
///         `policy.target == factory` before adjudicating. Each `launch` deploys a
///         brand-new sandbox instance — failed attempts poison nothing.
contract ChallengeVaultFactory {
    /// @notice ChallengeVault implementation (no constructor state; instances initialize).
    address public immutable template;

    event SandboxLaunched(address indexed sandbox, address indexed coin, uint256 floor);

    constructor(address template_) {
        require(template_ != address(0), "V402: zero template");
        template = template_;
    }

    /// @notice Deploy + initialize in one breath (same transaction — no front-run window).
    /// @dev Plain CREATE over EIP-1167 clones: the fresh-instance property is what
    ///      matters for adjudication; clone-level gas savings were not worth the
    ///      assembly surface area for this MVP.
    function launch(IERC20 coin_, uint256 floor_) external returns (ChallengeVault) {
        ChallengeVault sandbox = new ChallengeVault();
        sandbox.initialize(coin_, floor_);
        emit SandboxLaunched(address(sandbox), address(coin_), floor_);
        return sandbox;
    }
}
