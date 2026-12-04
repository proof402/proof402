// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IProof402Verifier} from "../../src/IProof402Verifier.sol";
import {Proof402Types} from "../../src/Proof402Types.sol";

/// @title Test verifiers: deterministic outcomes, reverting, gas-hogging, re-entrant.
contract AlwaysFalseVerifier is IProof402Verifier {
    function verifierVersion() external pure returns (string memory) {
        return "always-false-v0";
    }

    function verify(Proof402Types.Policy calldata, bytes calldata) external pure returns (bool) {
        return false;
    }
}

contract AlwaysTrueVerifier is IProof402Verifier {
    function verifierVersion() external pure returns (string memory) {
        return "always-true-v0";
    }

    function verify(Proof402Types.Policy calldata, bytes calldata) external pure returns (bool) {
        return true;
    }
}

contract RevertingVerifier is IProof402Verifier {
    function verifierVersion() external pure returns (string memory) {
        return "reverting-v0";
    }

    function verify(Proof402Types.Policy calldata, bytes calldata) external pure returns (bool) {
        revert("P402V: evidence rejected hard");
    }
}

/// @notice Burns every unit of forwarded gas — models adversarial expensive evidence.
contract GasHogVerifier is IProof402Verifier {
    function verifierVersion() external pure returns (string memory) {
        return "gas-hog-v0";
    }

    function verify(Proof402Types.Policy calldata, bytes calldata) external view returns (bool) {
        // Burn all remaining gas deterministically.
        while (true) {
            assembly {
                invalid()
            }
        }
    }
}

/// @notice Attempts to re-enter the escrow's submitEvidence mid-verification.
contract MaliciousVerifier is IProof402Verifier {
    address public target;
    uint256 public taskId;
    bytes public evidence;
    bool public reentryReverted;

    function arm(address target_, uint256 taskId_, bytes calldata evidence_) external {
        target = target_;
        taskId = taskId_;
        evidence = evidence_;
        reentryReverted = false;
    }

    function verifierVersion() external pure returns (string memory) {
        return "malicious-v0";
    }

    function verify(Proof402Types.Policy calldata, bytes calldata) external returns (bool) {
        // Re-entrancy attempt: should revert with "P402: reentrant call".
        try Proof402EscrowLike(target).submitEvidence(taskId, evidence) {
            // if this succeeds, the guard failed
        } catch {
            reentryReverted = true;
        }
        return true;
    }
}

interface Proof402EscrowLike {
    function submitEvidence(uint256 taskId, bytes calldata evidence) external returns (bool);
}

/// @notice Passes only the one-byte evidence 0x02: a stranger's other bytes fail neutrally.
contract PassOn02Verifier is IProof402Verifier {
    function verifierVersion() external pure returns (string memory) {
        return "pass-on-02-v0";
    }

    function verify(Proof402Types.Policy calldata, bytes calldata evidence) external pure returns (bool) {
        return evidence.length == 1 && evidence[0] == 0x02;
    }
}
