// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Proof402Types} from "./Proof402Types.sol";
import {IERC20} from "./IERC20.sol";
import {IProof402Verifier} from "./IProof402Verifier.sol";
import {ReentrancyGuard} from "./ReentrancyGuard.sol";

/// @title Proof402Escrow — an x402-shaped escrow adapter with evidence-gated capture.
///
/// @notice x402 defines the payment lifecycle (authorize → verify → capture).
///         This contract mirrors that lifecycle for machine-checkable outcomes and
///         adds one gate: capture is allowed only if the committed verifier accepts
///         the submitted evidence. Deadlines make failure buyer-safe.
///
///         Lifecycle: SPECIFY → VERIFY → CAPTURE → ATTEST
///           1. buyer specifies terms and funds a hold        (authorize)
///           2. anyone submits evidence before the deadline   (verify, gas-capped)
///           3a. evidence passes → seller is paid, exactly once (capture, -1% fee)
///           3b. evidence fails → nothing happens; retries allowed
///           4.  deadline passes → buyer reclaims the full hold (reclaim)
///
/// @dev Invariants (covered by the Foundry suite in `test/`):
///      solvency, single terminal transition, no early reclaim, fixed recipient,
///      policy binding, invalid-proof neutrality, replay resistance, reentrancy safety,
///      and no submitter can use up another's attempts.
contract Proof402Escrow is ReentrancyGuard {
    using Proof402Types for Proof402Types.Policy;

    // ---------------------------------------------------------------- constants
    /// @notice Policy schema version bound into every policy hash.
    uint16 public constant POLICY_VERSION = 1;
    /// @notice Protocol fee, taken on captured tasks only (100 bps = 1%).
    uint16 public constant FEE_BPS = 100;
    /// @notice Proofs one address may submit for one task. The cap is per submitter, so no
    ///         address's failing proofs can use up another's attempts (the seller's above all).
    uint16 public constant MAX_ATTEMPTS = 1000;
    /// @notice Gas cap for a single verification call. A verifier that burns the cap
    ///         is treated as a NEUTRAL failure — the task stays open and reclaimable.
    uint32 public constant VERIFY_GAS_CAP = 3_000_000;

    // ---------------------------------------------------------------- immutables
    /// @notice Settlement token (USDC, 6 dp).
    IERC20 public immutable token;
    /// @notice Fee accumulator; sweeps accrued fees with `withdrawFees`.
    address public immutable treasury;

    // ---------------------------------------------------------------------- state
    struct Task {
        Proof402Types.Policy policy;     // committed terms (fact 1)
        bytes32 policyHash;             // canonical hash of the policy
        Proof402Types.TaskState state;  // lifecycle state
        uint16 attemptCount;           // evidence attempts so far, all submitters (saturates)
    }

    /// @notice Starts at the constructor's `firstTaskId`, so a successor escrow on the
    ///         same chain can number its tasks after its predecessor's.
    uint256 public nextTaskId;
    mapping(uint256 => Task) public tasks;
    /// @notice Sum of `maxAmount` over Open tasks (solvency tracking, O(1)).
    uint256 public openObligations;
    /// @notice Fees accrued from captures, held until the treasury sweeps.
    uint256 public accruedFees;
    /// @notice Proofs submitted per task by each address; each is capped at MAX_ATTEMPTS.
    mapping(uint256 => mapping(address => uint16)) public attemptsBy;

    // --------------------------------------------------------------------- events
    /// @notice Fact 1: terms fixed before any execution.
    event TaskCreated(uint256 indexed taskId, Proof402Types.Policy policy, bytes32 policyHash);
    /// @notice Every adjudication, passed or failed. Failed attempts are neutral.
    event EvidenceSubmitted(uint256 indexed taskId, bytes32 indexed evidenceHash, uint256 attempt, bool passed);
    /// @notice Fact 4: valid evidence captured funds to the recorded seller, exactly once.
    event TaskCaptured(uint256 indexed taskId, address indexed seller, uint256 payout, uint256 fee);
    /// @notice Fact 5: expired task returned the full hold to the buyer.
    event TaskReclaimed(uint256 indexed taskId, address indexed buyer, uint256 amount);
    event TaskVoided(uint256 indexed taskId, address indexed buyer, uint256 amount);
    event FeesWithdrawn(address indexed treasury, uint256 amount);

    // ------------------------------------------------------------------- constructor
    constructor(IERC20 token_, address treasury_, uint256 firstTaskId_) {
        require(address(token_) != address(0), "P402: zero token");
        require(treasury_ != address(0), "P402: zero treasury");
        require(firstTaskId_ != 0, "P402: task id 0 is reserved");
        token = token_;
        treasury = treasury_;
        nextTaskId = firstTaskId_;
    }

    // ------------------------------------------------------------------- lifecycle
    /// @notice Fact 1 + Fact 2. Commits the full policy (terms fixed) and pulls the
    ///         maximum amount into escrow (funds held). Callable only by the buyer.
    /// @return taskId sequential task identifier
    function createTask(Proof402Types.Policy calldata p) external returns (uint256 taskId) {
        Proof402Types.Policy memory pol = p;
        // The escrow owns version and chainId — buyers cannot spoof them.
        pol.version = POLICY_VERSION;
        pol.chainId = uint64(block.chainid);

        require(pol.buyer == msg.sender, "P402: buyer must be caller");
        require(pol.seller != address(0), "P402: zero seller");
        require(pol.verifier != address(0), "P402: zero verifier");
        require(pol.target != address(0), "P402: zero target");
        require(pol.maxAmount > 0, "P402: zero amount");
        require(pol.deadline > block.timestamp, "P402: deadline passed");

        bytes32 ph = Proof402Types.policyHash(pol);

        // Fact 2 — hold the maximum amount.
        require(token.transferFrom(msg.sender, address(this), pol.maxAmount), "P402: hold failed");

        taskId = nextTaskId++;
        tasks[taskId] = Task({policy: pol, policyHash: ph, state: Proof402Types.TaskState.Open, attemptCount: 0});
        openObligations += pol.maxAmount;

        emit TaskCreated(taskId, pol, ph);
    }

    /// @notice Fact 3 + Fact 4. Adjudicates evidence; passing evidence captures the
    ///         hold for the RECORDED seller (fixed recipient — never a value that
    ///         evidence or caller can influence). Failing evidence is neutral:
    ///         no funds move, the task stays open, retries allowed until deadline.
    ///         Anyone may submit (seller or relayer); payouts are unaffected.
    function submitEvidence(uint256 taskId, bytes calldata evidence)
        external
        nonReentrant
        returns (bool passed)
    {
        Task storage t = tasks[taskId];
        require(t.state == Proof402Types.TaskState.Open, "P402: task not open");
        require(block.timestamp <= t.policy.deadline, "P402: deadline passed");
        require(attemptsBy[taskId][msg.sender] < MAX_ATTEMPTS, "P402: attempts exhausted");

        // Adjudication needs its full, fixed gas budget. Without this floor, a
        // gas-starved call would revert inside the verifier, be caught below,
        // and count as a cheap NEUTRAL failure — so eth_estimateGas would
        // lowball the whole tx and the sandbox would never run. We refuse
        // loudly instead: gas estimation then reflects the true requirement.
        require(gasleft() >= VERIFY_GAS_CAP + 100_000, "P402: insufficient adjudication gas");

        unchecked {
            ++attemptsBy[taskId][msg.sender]; // bounded by MAX_ATTEMPTS
            if (t.attemptCount < type(uint16).max) ++t.attemptCount; // a total: saturates, never wraps
        }

        // Adjudicate under a gas cap; a reverting or gas-hogging verifier is a
        // NEUTRAL failure, never a capture and never a terminal state.
        bool ok;
        (ok, passed) = _adjudicate(t.policy, evidence);

        emit EvidenceSubmitted(taskId, keccak256(evidence), t.attemptCount, ok && passed);

        if (ok && passed) {
            _capture(t, taskId);
        }
    }

    /// @notice Fact 5. After the deadline, returns the full hold to the recorded
    ///         buyer. Callable by anyone (keepers included) — funds ALWAYS go to
    ///         the buyer recorded in the policy.
    function reclaim(uint256 taskId) external nonReentrant {
        Task storage t = tasks[taskId];
        require(t.state == Proof402Types.TaskState.Open, "P402: task not open");
        require(block.timestamp > t.policy.deadline, "P402: not expired");

        t.state = Proof402Types.TaskState.Reclaimed;
        openObligations -= t.policy.maxAmount;

        require(token.transfer(t.policy.buyer, t.policy.maxAmount), "P402: reclaim failed");
        emit TaskReclaimed(taskId, t.policy.buyer, t.policy.maxAmount);
    }

    /// @notice Buyer-initiated cancellation before the deadline. Full refund, no fee.
    function voidTask(uint256 taskId) external nonReentrant {
        Task storage t = tasks[taskId];
        require(t.state == Proof402Types.TaskState.Open, "P402: task not open");
        require(t.policy.buyer == msg.sender, "P402: only buyer");
        require(block.timestamp <= t.policy.deadline, "P402: deadline passed");

        t.state = Proof402Types.TaskState.Voided;
        openObligations -= t.policy.maxAmount;

        require(token.transfer(t.policy.buyer, t.policy.maxAmount), "P402: void failed");
        emit TaskVoided(taskId, t.policy.buyer, t.policy.maxAmount);
    }

    /// @notice Treasury sweeps fees accrued from captures.
    function withdrawFees() external nonReentrant {
        require(msg.sender == treasury, "P402: only treasury");
        uint256 amount = accruedFees;
        require(amount > 0, "P402: no fees");
        accruedFees = 0;
        emit FeesWithdrawn(treasury, amount);
        require(token.transfer(treasury, amount), "P402: sweep failed");
    }

    // ---------------------------------------------------------------------- views
    /// @notice Solvency shortfall — MUST always be zero.
    /// @return amount by which held token balance fails to cover open obligations
    ///         plus accrued (unswept) fees.
    function solvencyShortfall() external view returns (uint256) {
        uint256 required = openObligations + accruedFees;
        uint256 held = token.balanceOf(address(this));
        return held >= required ? 0 : required - held;
    }

    function taskState(uint256 taskId) external view returns (Proof402Types.TaskState) {
        return tasks[taskId].state;
    }

    // -------------------------------------------------------------------- internal
    /// @dev Gas-capped verification. `ok=false` covers: reverting verifier, reverting
    ///      evidence decoding inside the verifier, and out-of-gas. All neutral.
    function _adjudicate(Proof402Types.Policy memory policy, bytes calldata evidence)
        private
        returns (bool ok, bool passed)
    {
        try IProof402Verifier(policy.verifier).verify{gas: VERIFY_GAS_CAP}(policy, evidence) returns (bool r) {
            return (true, r);
        } catch {
            return (false, false);
        }
    }

    /// @dev Fact 4 — capture for the recorded seller, exactly once, fee on top.
    ///      State flips BEFORE any external call (checks-effects-interactions).
    function _capture(Task storage t, uint256 taskId) private {
        t.state = Proof402Types.TaskState.Captured;
        openObligations -= t.policy.maxAmount;

        uint256 fee = (t.policy.maxAmount * FEE_BPS) / 10_000;
        uint256 payout = t.policy.maxAmount - fee;
        accruedFees += fee;

        emit TaskCaptured(taskId, t.policy.seller, payout, fee);
        require(token.transfer(t.policy.seller, payout), "P402: payout failed");
    }
}
