// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {TachiTaskBoard} from "../src/TachiTaskBoard.sol";

/// @title TachiTaskBoard tests — the five facts on the Bitcoin-native leg,
///        plus the gas bound that makes the contract deployable on Tachi's EVM
///        (max 1,000,000 gas per transaction — enforced below at 900k so the
///        measured number can drift without silently breaking the deploy).
contract TachiTaskBoardTest is Test {
    TachiTaskBoard internal board;

    address internal buyer = makeAddr("buyer");
    address internal sellerA = makeAddr("sellerA"); // deterministic failure
    address internal sellerB = makeAddr("sellerB"); // the exploit composer
    address internal verifier = makeAddr("verifier");
    address internal keeper = makeAddr("keeper");

    uint64 internal constant AMOUNT_SATS = 5_000;
    uint16 internal constant FEE_BPS = 100; // 1%
    uint64 internal constant DEADLINE_OFFSET = 600;

    bytes32 internal commitment;
    bytes32 internal preimage = bytes32(uint256(0xfeedface));

    function setUp() public {
        board = new TachiTaskBoard();
        commitment = keccak256(abi.encodePacked(preimage));
    }

    function _create() internal returns (uint256) {
        vm.prank(buyer);
        return board.createTask(sellerB, verifier, AMOUNT_SATS, FEE_BPS, uint64(block.timestamp) + DEADLINE_OFFSET, commitment);
    }

    // ---------------------------------------------------------------- facts --

    function test_fact1_terms_fixed_at_creation() public {
        uint256 id = _create();
        (address b, address s,,,,,,,,) = board.tasks(id);
        assertEq(b, buyer, "buyer recorded");
        assertEq(s, sellerB, "seller recorded before any proof existed");
        assertEq(uint8(board.taskState(id)), uint8(TachiTaskBoard.State.Open));
    }

    function test_fact3_invalid_fails_neutrally_and_retries_stay_open() public {
        uint256 id = _create();

        // A stranger is not even allowed to try: only the recorded seller
        // can submit.
        vm.prank(sellerA);
        vm.expectRevert(TachiTaskBoard.NotSeller.selector);
        board.submitProof(id, bytes32(0));
        vm.prank(sellerB);
        board.submitProof(id, bytes32(uint256(0xdeadbeef)));
        (,,,,,,,, uint32 attempts,) = board.tasks(id);
        assertEq(attempts, 1);
        assertEq(uint8(board.taskState(id)), uint8(TachiTaskBoard.State.Open), "still Open - retry allowed");
        vm.prank(sellerB);
        board.submitProof(id, bytes32(uint256(0xbaadf00d)));
        (,,,,,,,, attempts,) = board.tasks(id);
        assertEq(attempts, 2, "second neutral failure recorded");
        assertEq(uint8(board.taskState(id)), uint8(TachiTaskBoard.State.Open));
    }

    function test_fact4_valid_preimage_verifies_exactly_once() public {
        uint256 id = _create();
        vm.prank(sellerB);
        board.submitProof(id, preimage);
        assertEq(uint8(board.taskState(id)), uint8(TachiTaskBoard.State.Verified));
        // Idempotent: a second submission cannot double-verify.
        vm.prank(sellerB);
        vm.expectRevert(TachiTaskBoard.NotOpen.selector);
        board.submitProof(id, preimage);
    }

    function test_fact5_expiry_records_the_buyer_keeping_the_sats() public {
        uint256 id = _create();
        vm.warp(block.timestamp + DEADLINE_OFFSET + 1);

        // Not yet expired is rejected before the warp... so prove both sides.
        // (the first expire call happens after the warp)
        board.expire(id); // anyone may mark it — the buyer's sats never left
        assertEq(uint8(board.taskState(id)), uint8(TachiTaskBoard.State.Expired));
        vm.expectRevert(TachiTaskBoard.AlreadyTerminal.selector);
        board.expire(id);

        // No verification after expiry.
        vm.prank(sellerB);
        vm.expectRevert(TachiTaskBoard.NotOpen.selector);
        board.submitProof(id, preimage);
    }

    function test_expire_before_deadline_reverts() public {
        uint256 id = _create();
        vm.prank(keeper);
        vm.expectRevert(TachiTaskBoard.NotOpen.selector);
        board.expire(id);
    }

    function test_payout_split_matches_the_escrows_1pct_fee() public {
        uint256 id = _create();
        (uint256 sellerSats, uint256 feeSats) = board.payoutSats(id);
        assertEq(feeSats, 50, "1% of 5000 sats");
        assertEq(sellerSats, 4_950);
    }

    // ---------------------------------------------------------------- gates --

    /// @dev Tachi enforces a hard 1,000,000 gas ceiling per transaction; the
    ///      deploy must clear it with headroom or the leg dies at birth.
    function test_deploy_gas_fits_tachi_1m_cap() public {
        uint256 g0 = gasleft();
        new TachiTaskBoard();
        uint256 used = g0 - gasleft();
        assertLt(used, 900_000, "deploy must fit Tachi's 1M gas cap with headroom");
    }

    /// @dev Adjudication is the hot path — it must be far under the cap too.
    function test_submitProof_gas_fits_tachi_1m_cap() public {
        uint256 id = _create();
        vm.prank(sellerB);
        uint256 g0 = gasleft();
        board.submitProof(id, preimage);
        uint256 used = g0 - gasleft();
        assertLt(used, 100_000, "verification must be cheap on Tachi");
    }

    function test_missing_task_reverts_cleanly() public {
        vm.prank(sellerB);
        vm.expectRevert(TachiTaskBoard.NoSuchTask.selector);
        board.submitProof(99, preimage);
    }
}
