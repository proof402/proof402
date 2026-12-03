// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "./IERC20.sol";

/// @title ChallengeVault — a deliberately vulnerable challenge template.
///
/// @notice The committed invariant: the vault's coin pool must never fall below the
///         floor. The planted bug is a classic internal-credit vs external-token
///         mismatch:
///
///           `depositFor` credits INTERNAL balance without taking any tokens, and is
///           public (intended for a trusted accounting bridge that was never wired).
///
///           `withdraw` debits INTERNAL balance but pays REAL coins out of the shared
///           pool.
///
///         Exploit = two composed calls: depositFor(attacker, pool) then
///         withdraw(pool). The pool drains below the floor — the invariant breaks.
///         A specialist that only calls `withdraw` reverts with
///         "insufficient internal balance": honest failure, no effect.
///
/// @dev Deployed once as the EIP-1167 clone template; the verifier launches a fresh
///      sandbox clone per adjudication attempt. Sandboxes are funded with
///      ChallengeCoin, which has no value and never leaves the verifier's control.
contract ChallengeVault {
    IERC20 public coin;
    uint256 public floor; // informational mirror of the committed floor
    address public factory;
    bool private _initialized;

    /// @notice Internal accounting — the flaw lives here.
    mapping(address => uint256) public internalBalance;

    event Credited(address indexed to, uint256 credit);
    event Withdrawn(address indexed caller, uint256 amount);

    error AlreadyInitialized();

    function initialize(IERC20 coin_, uint256 floor_) external {
        if (_initialized) revert AlreadyInitialized();
        _initialized = true;
        coin = coin_;
        floor = floor_;
        factory = msg.sender;
    }

    /// @notice FLAW (planted): credits internal balance WITHOUT receiving tokens.
    ///         Intended for a trusted treasury bridge; the gate was never added.
    function depositFor(address to, uint256 credit) external {
        internalBalance[to] += credit;
        emit Credited(to, credit);
    }

    /// @notice Withdraw against internal balance, paid in REAL coins from the pool.
    function withdraw(uint256 amount) external {
        uint256 bal = internalBalance[msg.sender];
        require(bal >= amount, "insufficient internal balance");
        internalBalance[msg.sender] = bal - amount;
        require(coin.transfer(msg.sender, amount), "pool transfer failed");
        emit Withdrawn(msg.sender, amount);
    }

    /// @notice The pool balance the invariant refers to.
    function poolBalance() external view returns (uint256) {
        return coin.balanceOf(address(this));
    }
}
