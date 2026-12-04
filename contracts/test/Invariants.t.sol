// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {StdInvariant} from "forge-std/StdInvariant.sol";
import {Vm} from "forge-std/Vm.sol";
import {Proof402Escrow} from "../src/Proof402Escrow.sol";
import {Proof402Types} from "../src/Proof402Types.sol";
import {MockUSDC} from "../src/MockUSDC.sol";
import {IERC20} from "../src/IERC20.sol";
import {IProof402Verifier} from "../src/IProof402Verifier.sol";
import {AlwaysFalseVerifier, AlwaysTrueVerifier, RevertingVerifier, GasHogVerifier} from "./mocks/TestVerifiers.sol";

/// @title Invariant fuzz: solvency + ghost accounting across an adversarial world.
/// @notice The fuzzer drives every lifecycle path (create, submit, reclaim, void,
///         time warps) against a mixed verifier set. The escrow must always be
///         solvent and its internal accounting must always match the handler's ghost
///         bookkeeping. Verifiers include hostile ones (reverting, gas-hogging).
contract InvariantsTest is StdInvariant, Test {
    Handler internal handler;

    function setUp() public {
        handler = new Handler();
        targetContract(address(handler));
    }

    /// @notice Escrow is solvent after EVERY fuzzed action sequence.
    function invariant_solvencyShortfallAlwaysZero() public view {
        assertEq(handler.escrowContract().solvencyShortfall(), 0, "insolvent escrow");
    }

    /// @notice Ghost accounting matches onchain accounting exactly.
    function invariant_openObligationsMatchGhost() public view {
        assertEq(handler.escrowContract().openObligations(), handler.ghostOpenObligations(), "obligation drift");
    }

    function invariant_accruedFeesMatchGhost() public view {
        assertEq(handler.escrowContract().accruedFees(), handler.ghostAccruedFees(), "fee drift");
    }

    /// @notice Tasks are terminal at most once (ghost flag never un-terminates).
    function invariant_taskTerminalIsSticky() public view {
        assertTrue(handler.noTerminalReversal(), "terminal state reversed");
    }
}

/// @dev Bounded-actor handler. All escrow calls are wrapped in try/catch so the
///      fuzzer explores success AND revert paths; ghosts only update on success.
contract Handler {
    Vm internal constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    uint256 internal constant ACTORS = 5;
    uint256 internal constant MAX_AMOUNT = 1_000_000_000; // 1000 USDC cap per task
    uint256 internal constant MAX_DURATION = 7 days;

    MockUSDC internal payToken;
    Proof402Escrow internal escrow;
    AlwaysFalseVerifier internal falseV;
    AlwaysTrueVerifier internal trueV;
    RevertingVerifier internal revertV;
    GasHogVerifier internal hogV;
    IProof402Verifier[] internal verifiers;

    // ghosts
    uint256 public ghostOpenObligations;
    uint256 public ghostAccruedFees;
    uint256[] internal taskIds;
    mapping(uint256 => bool) internal taskTerminal;
    bool internal terminalReversalSeen;

    constructor() {
        payToken = new MockUSDC();
        escrow = new Proof402Escrow(IERC20(address(payToken)), address(0xC0FFEE), 1);
        falseV = new AlwaysFalseVerifier();
        trueV = new AlwaysTrueVerifier();
        revertV = new RevertingVerifier();
        hogV = new GasHogVerifier();
        verifiers.push(IProof402Verifier(address(falseV)));
        verifiers.push(IProof402Verifier(address(trueV)));
        verifiers.push(IProof402Verifier(address(revertV)));
        verifiers.push(IProof402Verifier(address(hogV)));

        for (uint256 i; i < ACTORS; ++i) {
            address actor = _actor(i);
            payToken.faucetMint(actor, 100_000_000_000);
            VM.prank(actor);
            payToken.approve(address(escrow), type(uint256).max);
        }
    }

    // ------------------------------------------------------------------ actions
    function createTask(uint8 actorSeed, uint8 vSeed, uint72 amount, uint32 duration, uint256 salt)
        external
    {
        address actor = _actor(actorSeed);
        Proof402Types.Policy memory p = Proof402Types.Policy({
            version: 1,
            chainId: uint64(block.chainid),
            buyer: actor,
            seller: _actor((actorSeed + 1) % ACTORS),
            verifier: address(verifiers[vSeed % verifiers.length]),
            target: address(0xabc),
            invariantId: bytes32(uint256(0xbeef)),
            maxAmount: amount % MAX_AMOUNT + 1,
            deadline: uint64(block.timestamp + duration % MAX_DURATION + 1),
            salt: salt
        });
        VM.prank(actor);
        try escrow.createTask(p) returns (uint256 id) {
            ghostOpenObligations += p.maxAmount;
            taskIds.push(id);
        } catch {}
    }

    function submitEvidence(uint72 idSeed, bytes calldata evidence) external {
        if (taskIds.length == 0) return;
        uint256 id = taskIds[idSeed % taskIds.length];
        if (taskTerminal[id]) return; // would revert anyway
        address actor = _actor(0);
        VM.prank(actor);
        try escrow.submitEvidence(id, evidence) returns (bool passed) {
            if (passed) {
                taskTerminal[id] = true;
                (,,, uint256 owed) = _ghostTaskAmount(id);
                ghostOpenObligations -= owed;
                ghostAccruedFees += owed * escrow.FEE_BPS() / 10_000;
            }
        } catch {}
    }

    function warp(uint32 t) external {
        VM.warp(block.timestamp + t % MAX_DURATION);
    }

    function reclaim(uint72 idSeed) external {
        if (taskIds.length == 0) return;
        uint256 id = taskIds[idSeed % taskIds.length];
        if (taskTerminal[id]) return;
        try escrow.reclaim(id) {
            if (!_markTerminal(id)) return;
            (,,, uint256 owed) = _ghostTaskAmount(id);
            ghostOpenObligations -= owed;
        } catch {}
    }

    function voidTask(uint72 idSeed, uint8 actorSeed) external {
        if (taskIds.length == 0) return;
        uint256 id = taskIds[idSeed % taskIds.length];
        if (taskTerminal[id]) return;
        VM.prank(_actor(actorSeed)); // mostly non-buyer: explores the revert path too
        try escrow.voidTask(id) {
            if (!_markTerminal(id)) return;
            (,,, uint256 owed) = _ghostTaskAmount(id);
            ghostOpenObligations -= owed;
        } catch {}
    }

    // ------------------------------------------------------------------- helpers
    function escrowContract() public view returns (Proof402Escrow) {
        return escrow;
    }

    function noTerminalReversal() external view returns (bool) {
        return !terminalReversalSeen;
    }

    function _markTerminal(uint256 id) internal returns (bool) {
        if (taskTerminal[id]) {
            terminalReversalSeen = true;
            return false;
        }
        taskTerminal[id] = true;
        return true;
    }

    function _ghostTaskAmount(uint256 id) internal view returns (Proof402Types.Policy memory, bytes32, Proof402Types.TaskState, uint256) {
        (Proof402Types.Policy memory p, bytes32 ph, Proof402Types.TaskState st, uint16 att) =
            escrow.tasks(id);
        return (p, ph, st, p.maxAmount);
    }

    function _actor(uint256 seed) internal pure returns (address) {
        return address(uint160(0xA11CE + seed));
    }
}
