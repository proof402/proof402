// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {Proof402Escrow} from "../src/Proof402Escrow.sol";
import {Proof402Types} from "../src/Proof402Types.sol";
import {MockUSDC} from "../src/MockUSDC.sol";
import {IERC20} from "../src/IERC20.sol";
import {AlwaysFalseVerifier, AlwaysTrueVerifier, RevertingVerifier, GasHogVerifier, MaliciousVerifier, PassOn02Verifier} from "./mocks/TestVerifiers.sol";

/// @title Proof402Escrow test suite — the five facts + security invariants.
contract Proof402EscrowTest is Test {
    MockUSDC internal token;
    Proof402Escrow internal escrow;

    address internal buyer = makeAddr("buyer");
    address internal seller = makeAddr("seller");
    address internal relayer = makeAddr("relayer"); // anyone submitting evidence
    address internal treasury = makeAddr("treasury");
    address internal keeper = makeAddr("keeper");

    AlwaysFalseVerifier internal falseV;
    AlwaysTrueVerifier internal trueV;
    RevertingVerifier internal revertV;
    GasHogVerifier internal hogV;
    MaliciousVerifier internal evilV;

    uint256 internal constant AMOUNT = 5_000_000; // 5 USDC (6 dp)
    uint256 internal constant FEE = AMOUNT * 100 / 10_000; // 1% = 50_000
    uint256 internal constant PAYOUT = AMOUNT - FEE;

    function setUp() public {
        token = new MockUSDC();
        escrow = new Proof402Escrow(IERC20(address(token)), treasury, 1);
        falseV = new AlwaysFalseVerifier();
        trueV = new AlwaysTrueVerifier();
        revertV = new RevertingVerifier();
        hogV = new GasHogVerifier();
        evilV = new MaliciousVerifier();

        token.faucetMint(buyer, 100_000_000);
        vm.prank(buyer);
        token.approve(address(escrow), type(uint256).max);
    }

    // ------------------------------------------------------------------ helpers
    function _policy(address verifier, address target, uint64 deadline, uint256 salt)
        internal
        view
        returns (Proof402Types.Policy memory)
    {
        return Proof402Types.Policy({
            version: 1,
            chainId: uint64(block.chainid),
            buyer: buyer,
            seller: seller,
            verifier: verifier,
            target: target,
            invariantId: bytes32(uint256(0xbeef)),
            maxAmount: AMOUNT,
            deadline: deadline,
            salt: salt
        });
    }

    function _create(address verifier) internal returns (uint256) {
        vm.prank(buyer);
        return escrow.createTask(_policy(verifier, address(0xabc), uint64(block.timestamp + 1 days), 1));
    }

    // ======================================================= FACT 1: terms fixed
    function test_Fact1_createTaskCommitsTermsBeforeExecution() public {
        Proof402Types.Policy memory pol =
            _policy(address(falseV), address(0xabc), uint64(block.timestamp + 1 days), 7);
        vm.expectEmit(true, true, true, true, address(escrow));
        emit Proof402Escrow.TaskCreated(1, pol, Proof402Types.policyHash(pol));
        vm.prank(buyer);
        uint256 id = escrow.createTask(pol);

        (Proof402Types.Policy memory stored,,,) = _task(id);
        assertEq(stored.buyer, buyer);
        assertEq(stored.seller, seller);
        assertEq(stored.verifier, address(falseV));
        assertEq(stored.target, address(0xabc));
        assertEq(stored.invariantId, bytes32(uint256(0xbeef)));
        assertEq(stored.maxAmount, AMOUNT);
        assertEq(stored.deadline, uint64(block.timestamp + 1 days));
        assertEq(uint8(escrow.taskState(id)), uint8(Proof402Types.TaskState.Open));
    }

    function test_Fact1_policyHashMatchesCanonicalEncoding() public {
        vm.prank(buyer);
        uint256 id = escrow.createTask(_policy(address(falseV), address(0xabc), 100, 42));
        Proof402Types.Policy memory pol =
            _policy(address(falseV), address(0xabc), 100, 42);
        (, bytes32 ph,, ) = _task(id);
        assertEq32(ph, Proof402Types.policyHash(pol));
    }

    function test_Fact1_versionAndChainIdAreEscrowControlled() public {
        Proof402Types.Policy memory pol =
            _policy(address(falseV), address(0xabc), uint64(block.timestamp + 1 days), 1);
        pol.version = 999; // buyer tries to spoof
        pol.chainId = 777;
        vm.prank(buyer);
        uint256 id = escrow.createTask(pol);
        (Proof402Types.Policy memory stored,,,) = _task(id);
        assertEq(uint256(stored.version), escrow.POLICY_VERSION());
        assertEq(uint256(stored.chainId), block.chainid);
    }

    function test_Fact1_alteredFieldsChangePolicyHash() public {
        Proof402Types.Policy memory base =
            _policy(address(falseV), address(0xabc), uint64(block.timestamp + 1 days), 1);
        bytes32 h0 = Proof402Types.policyHash(base);

        Proof402Types.Policy memory p;
        p = base; p.seller = makeAddr("other"); assertTrue(Proof402Types.policyHash(p) != h0);
        p = base; p.verifier = address(trueV); assertTrue(Proof402Types.policyHash(p) != h0);
        p = base; p.target = address(0xdef); assertTrue(Proof402Types.policyHash(p) != h0);
        p = base; p.invariantId = bytes32(uint256(0xc0ffee)); assertTrue(Proof402Types.policyHash(p) != h0);
        p = base; p.maxAmount = AMOUNT + 1; assertTrue(Proof402Types.policyHash(p) != h0);
        p = base; p.deadline += 1; assertTrue(Proof402Types.policyHash(p) != h0);
        p = base; p.buyer = makeAddr("other"); assertTrue(Proof402Types.policyHash(p) != h0);
        p = base; p.salt = 2; assertTrue(Proof402Types.policyHash(p) != h0);
    }

    // ====================================================== FACT 2: funds held
    function test_Fact2_buyerAuthorizedHoldOfMaxAmount() public {
        uint256 before = token.balanceOf(buyer);
        uint256 id = _create(address(falseV));
        assertEq(token.balanceOf(buyer), before - AMOUNT);
        assertEq(token.balanceOf(address(escrow)), AMOUNT);
        assertEq(escrow.openObligations(), AMOUNT);
        assertTrue(id == 1);
    }

    // ================================================== FACT 3: invalid fails
    function test_Fact3_invalidEvidenceCannotCapture_andRetryAllowed() public {
        uint256 id = _create(address(falseV));

        vm.prank(relayer); // anyone may submit — seller or relayer
        bool passed = escrow.submitEvidence(id, hex"dead");
        assertFalse(passed);
        assertEq(uint8(escrow.taskState(id)), uint8(Proof402Types.TaskState.Open));
        assertEq(token.balanceOf(address(escrow)), AMOUNT); // funds untouched
        (,,, uint16 attempts) = _task(id);
        assertEq(attempts, 1);

        // retry allowed before deadline
        vm.warp(block.timestamp + 1 hours);
        vm.prank(seller);
        bool again = escrow.submitEvidence(id, hex"beef");
        assertFalse(again);
        (,,, uint16 attempts2) = _task(id);
        assertEq(attempts2, 2);
        assertEq(uint8(escrow.taskState(id)), uint8(Proof402Types.TaskState.Open));
    }

    function test_Fact3_revertingVerifierIsNeutral() public {
        uint256 id = _create(address(revertV));
        vm.prank(seller);
        bool passed = escrow.submitEvidence(id, hex"01");
        assertFalse(passed);
        assertEq(uint8(escrow.taskState(id)), uint8(Proof402Types.TaskState.Open));
    }

    function test_Fact3_gasHoggingVerifierIsNeutral() public {
        uint256 id = _create(address(hogV));
        vm.prank(seller);
        bool passed = escrow.submitEvidence(id, hex"01");
        assertFalse(passed);
        assertEq(uint8(escrow.taskState(id)), uint8(Proof402Types.TaskState.Open));
    }

    // ================================================== FACT 4: valid captures
    function test_Fact4_validEvidenceCapturesExactlyOnceToRecordedSeller() public {
        uint256 id = _create(address(trueV));
        uint256 sellerBefore = token.balanceOf(seller);

        vm.prank(relayer); // submitter irrelevant — payout to RECORDED seller
        vm.expectEmit(true, true, true, true, address(escrow));
        emit Proof402Escrow.TaskCaptured(1, seller, PAYOUT, FEE);
        bool passed = escrow.submitEvidence(id, hex"02");
        assertTrue(passed);

        assertEq(token.balanceOf(seller), sellerBefore + PAYOUT);
        assertEq(escrow.accruedFees(), FEE);
        assertEq(uint8(escrow.taskState(id)), uint8(Proof402Types.TaskState.Captured));
        assertEq(escrow.openObligations(), 0);

        // exactly once — terminal
        vm.prank(seller);
        vm.expectRevert("P402: task not open");
        escrow.submitEvidence(id, hex"02");
    }

    function test_Fact4_captureClosesAllOtherPaths() public {
        uint256 id = _create(address(trueV));
        vm.prank(seller);
        escrow.submitEvidence(id, hex"02");

        vm.prank(buyer);
        vm.expectRevert("P402: task not open");
        escrow.reclaim(id);
        vm.prank(buyer);
        vm.expectRevert("P402: task not open");
        escrow.voidTask(id);
    }

    function test_Fact4_afterDeadlineValidEvidenceStillAllowedExactlyAtDeadline() public {
        uint64 dl = uint64(block.timestamp + 10);
        vm.prank(buyer);
        uint256 id = escrow.createTask(_policy(address(trueV), address(0xabc), dl, 1));
        vm.warp(dl); // at the deadline: still allowed
        vm.prank(seller);
        assertTrue(escrow.submitEvidence(id, hex"02"));
    }

    // ================================================== FACT 5: expiry reclaims
    function test_Fact5_earlyReclaimReverts() public {
        uint256 id = _create(address(falseV));
        vm.prank(buyer);
        vm.expectRevert("P402: not expired");
        escrow.reclaim(id);
    }

    function test_Fact5_expiredTaskReturnsFullHoldToBuyer() public {
        uint256 id = _create(address(falseV));
        vm.prank(relayer);
        escrow.submitEvidence(id, hex"dead"); // failed attempt first

        vm.warp(block.timestamp + 2 days);
        uint256 buyerBefore = token.balanceOf(buyer);

        vm.prank(buyer);
        vm.expectEmit(true, true, true, true, address(escrow));
        emit Proof402Escrow.TaskReclaimed(1, buyer, AMOUNT);
        escrow.reclaim(id);

        assertEq(token.balanceOf(buyer), buyerBefore + AMOUNT); // FULL hold, no fee
        assertEq(uint8(escrow.taskState(id)), uint8(Proof402Types.TaskState.Reclaimed));
        assertEq(escrow.openObligations(), 0);

        vm.prank(buyer);
        vm.expectRevert("P402: task not open");
        escrow.reclaim(id); // terminal
    }

    function test_Fact5_keeperMayTriggerReclaimFundsStillGoToBuyer() public {
        uint256 id = _create(address(falseV));
        vm.warp(block.timestamp + 2 days);
        uint256 buyerBefore = token.balanceOf(buyer);
        vm.prank(keeper);
        escrow.reclaim(id);
        assertEq(token.balanceOf(buyer), buyerBefore + AMOUNT);
    }

    // ================================================================== guardrails
    function test_createTaskReverts() public {
        vm.startPrank(buyer);
        Proof402Types.Policy memory pol =
            _policy(address(falseV), address(0xabc), uint64(block.timestamp + 1 days), 1);

        pol.seller = address(0);
        vm.expectRevert("P402: zero seller");
        escrow.createTask(pol);

        pol = _policy(address(falseV), address(0xabc), uint64(block.timestamp + 1 days), 1);
        pol.verifier = address(0);
        vm.expectRevert("P402: zero verifier");
        escrow.createTask(pol);

        pol = _policy(address(falseV), address(0xabc), uint64(block.timestamp + 1 days), 1);
        pol.target = address(0);
        vm.expectRevert("P402: zero target");
        escrow.createTask(pol);

        pol = _policy(address(falseV), address(0xabc), uint64(block.timestamp + 1 days), 1);
        pol.maxAmount = 0;
        vm.expectRevert("P402: zero amount");
        escrow.createTask(pol);

        pol = _policy(address(falseV), address(0xabc), uint64(block.timestamp - 1), 1);
        vm.expectRevert("P402: deadline passed");
        escrow.createTask(pol);

        // not the buyer
        pol = _policy(address(falseV), address(0xabc), uint64(block.timestamp + 1 days), 1);
        pol.buyer = makeAddr("not-me");
        vm.expectRevert("P402: buyer must be caller");
        escrow.createTask(pol);
        vm.stopPrank();
    }

    function test_reclaimAfterCaptureImpossible() public {
        uint256 id = _create(address(trueV));
        vm.prank(seller);
        escrow.submitEvidence(id, hex"02");
        vm.warp(block.timestamp + 2 days);
        vm.prank(buyer);
        vm.expectRevert("P402: task not open");
        escrow.reclaim(id);
    }

    function test_voidBeforeDeadlineRefundsBuyer() public {
        uint256 id = _create(address(falseV));
        uint256 before = token.balanceOf(buyer);
        vm.prank(keeper);
        vm.expectRevert("P402: only buyer");
        escrow.voidTask(id);
        vm.prank(buyer);
        escrow.voidTask(id);
        assertEq(token.balanceOf(buyer), before + AMOUNT);
        assertEq(uint8(escrow.taskState(id)), uint8(Proof402Types.TaskState.Voided));
    }

    function test_feeSweepOnlyTreasury() public {
        uint256 id = _create(address(trueV));
        vm.prank(seller);
        escrow.submitEvidence(id, hex"02");

        vm.prank(buyer);
        vm.expectRevert("P402: only treasury");
        escrow.withdrawFees();

        uint256 tBefore = token.balanceOf(treasury);
        vm.prank(treasury);
        escrow.withdrawFees();
        assertEq(token.balanceOf(treasury), tBefore + FEE);
        assertEq(escrow.accruedFees(), 0);
    }

    function test_solvencyShortfallIsAlwaysZeroInLifecycle() public {
        assertEq(escrow.solvencyShortfall(), 0);
        uint256 id = _create(address(trueV));
        assertEq(escrow.solvencyShortfall(), 0);
        vm.prank(seller);
        escrow.submitEvidence(id, hex"02");
        assertEq(escrow.solvencyShortfall(), 0);
        vm.prank(treasury);
        escrow.withdrawFees();
        assertEq(escrow.solvencyShortfall(), 0);
    }

    // ====================================================== reentrancy / replay
    function test_reentrancy_maliciousVerifierCannotReenter() public {
        vm.prank(buyer);
        uint256 id = escrow.createTask(
            _policy(address(evilV), address(escrow), uint64(block.timestamp + 1 days), 1)
        );
        // The malicious verifier tries to reenter submitEvidence while adjudicating.
        bytes memory evilEvidence = hex"6666";
        evilV.arm(address(escrow), id, evilEvidence);

        vm.prank(seller);
        bool passed = escrow.submitEvidence(id, evilEvidence);

        // Reentrancy was blocked (guard fired) yet verification completed and captured.
        assertTrue(evilV.reentryReverted());
        assertTrue(passed);
        assertEq(uint8(escrow.taskState(id)), uint8(Proof402Types.TaskState.Captured));
        assertEq(token.balanceOf(seller), PAYOUT);
    }

    function test_replay_sameEvidenceCannotSettleTerminalTaskTwice() public {
        uint256 id = _create(address(trueV));
        vm.prank(seller);
        escrow.submitEvidence(id, hex"03");
        vm.prank(seller);
        vm.expectRevert("P402: task not open");
        escrow.submitEvidence(id, hex"03");
    }

    function test_replay_sameEvidenceAcrossTasksIsIndependentlyAdjudicated() public {
        vm.prank(buyer);
        uint256 a = escrow.createTask(_policy(address(trueV), address(0xabc), uint64(block.timestamp + 1 days), 1));
        vm.prank(buyer);
        uint256 b = escrow.createTask(_policy(address(falseV), address(0xabc), uint64(block.timestamp + 1 days), 2));

        vm.prank(seller);
        assertTrue(escrow.submitEvidence(a, hex"04")); // true verifier: captures
        vm.prank(seller);
        assertFalse(escrow.submitEvidence(b, hex"04")); // false verifier: rejects same bytes
        assertEq(uint8(escrow.taskState(b)), uint8(Proof402Types.TaskState.Open));
    }

    function test_attemptCapBounded() public {
        uint256 id = _create(address(falseV));
        for (uint256 i = 0; i < escrow.MAX_ATTEMPTS(); ++i) {
            vm.prank(seller);
            escrow.submitEvidence(id, hex"ff");
        }
        vm.prank(seller);
        vm.expectRevert("P402: attempts exhausted");
        escrow.submitEvidence(id, hex"ff");
    }

    /// @notice A successor escrow numbers its tasks from the id it was given; 0 stays unused.
    function test_firstTaskIdIsConfigurable() public {
        Proof402Escrow next = new Proof402Escrow(IERC20(address(token)), treasury, 1001);
        assertEq(next.nextTaskId(), 1001);
        vm.expectRevert("P402: task id 0 is reserved");
        new Proof402Escrow(IERC20(address(token)), treasury, 0);
    }

    /// @notice The cap is per submitter: a stranger filling its own attempts with failing
    ///         proofs cannot stop the seller from submitting the proof that pays it.
    function test_strangerCannotUseUpTheSellersAttempts() public {
        address stranger = address(0xBAD);
        uint256 id = _create(address(new PassOn02Verifier()));
        for (uint256 i = 0; i < escrow.MAX_ATTEMPTS(); ++i) {
            vm.prank(stranger);
            escrow.submitEvidence(id, hex"ff"); // fails in the verifier: neutral
        }
        vm.prank(stranger);
        vm.expectRevert("P402: attempts exhausted");
        escrow.submitEvidence(id, hex"ff");
        assertEq(escrow.attemptsBy(id, stranger), escrow.MAX_ATTEMPTS());
        assertEq(escrow.attemptsBy(id, seller), 0);

        vm.prank(seller);
        assertTrue(escrow.submitEvidence(id, hex"02"));
        assertEq(uint8(escrow.taskState(id)), uint8(Proof402Types.TaskState.Captured));
        (,,, uint16 total) = escrow.tasks(id);
        assertEq(total, escrow.MAX_ATTEMPTS() + 1);
    }

    /// @notice A gas-starved attempt must revert LOUDLY (not be caught as a
    ///         cheap neutral failure), so gas estimation can never lowball
    ///         adjudication into a no-op.
    function test_gasStarvedAttemptRevertsLoudlyAndRecordsNothing() public {
        uint256 id = _create(address(trueV));
        (bool ok, bytes memory ret) = address(escrow).call{gas: 120_000}(
            abi.encodeCall(Proof402Escrow.submitEvidence, (id, hex"02"))
        );
        assertFalse(ok, "starved call must revert");
        assertEq(_revertString(ret), "P402: insufficient adjudication gas");
        (,,, uint16 attempts) = _task(id);
        assertEq(attempts, 0, "starved attempt must not be recorded");
        assertEq(uint8(escrow.taskState(id)), uint8(Proof402Types.TaskState.Open));
    }

    function _revertString(bytes memory ret) internal pure returns (string memory) {
        if (ret.length < 100) return "";
        return string(abi.decode(slice(ret, 4, ret.length - 4), (string)));
    }

    function slice(bytes memory data, uint256 start, uint256 end)
        internal
        pure
        returns (bytes memory)
    {
        bytes memory out = new bytes(end - start);
        for (uint256 i = 0; i < end - start; ++i) out[i] = data[start + i];
        return out;
    }

    // ---------------------------------------------------------------------- utils
    function _task(uint256 id)
        internal
        view
        returns (
            Proof402Types.Policy memory policy,
            bytes32 policyHash,
            Proof402Types.TaskState state,
            uint16 attempts
        )
    {
        (policy, policyHash, state, attempts) = escrow.tasks(id);
        return (policy, policyHash, state, attempts);
    }
}
