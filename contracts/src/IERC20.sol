// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title Minimal ERC-20 interface (USDC-compatible, 6 decimals).
/// @dev Deliberately minimal: Proof402 only needs transfer/transferFrom/balanceOf.
///      Native USDC is a standard ERC-20 without transfer hooks, so checks-effects-
///      interactions is sufficient; a reentrancy guard is still applied at the escrow.
interface IERC20 {
    function totalSupply() external view returns (uint256);
    function balanceOf(address account) external view returns (uint256);
    function transfer(address to, uint256 amount) external returns (bool);
    function allowance(address owner, address spender) external view returns (uint256);
    function approve(address spender, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);
}
