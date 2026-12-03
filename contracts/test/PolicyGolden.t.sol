// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {Proof402Types} from "../src/Proof402Types.sol";

/// @title Policy golden vector — binds Solidity, Haskell, and any future port.
/// @notice The same fixed vector lives in `policy/golden/policy.json` and is verified
///         by the Haskell policy compiler's test suite. Both must produce the hash
///         below. If a change breaks either side, this test fails.
contract PolicyGoldenTest is Test {
    // ---- canonical vector (mirrored in policy/golden/policy.json) ----
    uint16 constant VERSION = 1;
    uint64 constant CHAIN_ID = 31_337;
    address constant BUYER = address(0x0000000000000000000000000000000000000001);
    address constant SELLER = address(0x0000000000000000000000000000000000000002);
    address constant VERIFIER = address(0x0000000000000000000000000000000000000003);
    address constant TARGET = address(0x0000000000000000000000000000000000000004);
    bytes32 constant INVARIANT_ID = 0xbeef00000000000000000000000000000000000000000000000000000000beef;
    uint256 constant MAX_AMOUNT = 5_000_000;
    uint64 constant DEADLINE = 1_764_822_000;
    uint256 constant SALT = 42;

    /// @notice keccak256(abi.encode(policy)) — pinned 2026-12-04.
    bytes32 constant GOLDEN_HASH = 0x05e2731b95c82a25bde635cd6713c66ef617002af2c14678cf779e45275a4a3a;

    function test_goldenPolicyHash() public pure {
        Proof402Types.Policy memory p = Proof402Types.Policy({
            version: VERSION,
            chainId: CHAIN_ID,
            buyer: BUYER,
            seller: SELLER,
            verifier: VERIFIER,
            target: TARGET,
            invariantId: INVARIANT_ID,
            maxAmount: MAX_AMOUNT,
            deadline: DEADLINE,
            salt: SALT
        });
        assertEq32(Proof402Types.policyHash(p), GOLDEN_HASH);
    }

    /// @notice Encoding layout is part of the commitment: 10 words, field order fixed.
    function test_goldenEncodingLayout() public pure {
        Proof402Types.Policy memory p = Proof402Types.Policy({
            version: VERSION,
            chainId: CHAIN_ID,
            buyer: BUYER,
            seller: SELLER,
            verifier: VERIFIER,
            target: TARGET,
            invariantId: INVARIANT_ID,
            maxAmount: MAX_AMOUNT,
            deadline: DEADLINE,
            salt: SALT
        });
        bytes memory enc = abi.encode(p);
        assertEq(enc.length, 320); // 10 fields x 32 bytes, each padded to one word
    }
}
