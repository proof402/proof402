// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title MockUSDC — DEMO FALLBACK ONLY. This is NOT Circle USDC.
/// @notice Used only if the Circle testnet faucet is unavailable. Clearly labeled:
///         name "MockUSDC (demo fallback)", symbol "mUSDC". 6 decimals like USDC.
///         Standalone (does not share code with ChallengeCoin so the two identities
///         can never be confused).
contract MockUSDC {
    function name() external pure returns (string memory) {
        return "MockUSDC (demo fallback, NOT Circle USDC)";
    }

    function symbol() external pure returns (string memory) {
        return "mUSDC";
    }

    function decimals() external pure returns (uint8) {
        return 6;
    }

    mapping(address => uint256) private _balances;
    mapping(address => mapping(address => uint256)) private _allowances;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    /// @notice Open testnet faucet: this token has no value.
    function faucetMint(address to, uint256 amount) external {
        _balances[to] += amount;
        emit Transfer(address(0), to, amount);
    }

    function balanceOf(address account) external view returns (uint256) {
        return _balances[account];
    }

    function allowance(address owner, address spender) external view returns (uint256) {
        return _allowances[owner][spender];
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        _allowances[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        _move(msg.sender, to, amount);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        uint256 allowed = _allowances[from][msg.sender];
        require(allowed >= amount, "mUSDC: allowance");
        _allowances[from][msg.sender] = allowed - amount;
        _move(from, to, amount);
        return true;
    }

    function _move(address from, address to, uint256 amount) private {
        uint256 bal = _balances[from];
        require(bal >= amount, "mUSDC: balance");
        _balances[from] = bal - amount;
        _balances[to] += amount;
        emit Transfer(from, to, amount);
    }
}
