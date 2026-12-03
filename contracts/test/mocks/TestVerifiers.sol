// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IVeri402Verifier} from "../../src/IVeri402Verifier.sol";
import {Veri402Types} from "../../src/Veri402Types.sol";

/// @title Test verifiers: deterministic outcomes, reverting, gas-hogging, re-entrant.
contract AlwaysFalseVerifier is IVeri402Verifier {
    function verifierVersion() external pure returns (string memory) {
        return "always-false-v0";
    }

    function verify(Veri402Types.Policy calldata, bytes calldata) external pure returns (bool) {
        return false;
    }
}

contract AlwaysTrueVerifier is IVeri402Verifier {
    function verifierVersion() external pure returns (string memory) {
        return "always-true-v0";
    }

    function verify(Veri402Types.Policy calldata, bytes calldata) external pure returns (bool) {
        return true;
    }
}

contract RevertingVerifier is IVeri402Verifier {
    function verifierVersion() external pure returns (string memory) {
        return "reverting-v0";
    }

    function verify(Veri402Types.Policy calldata, bytes calldata) external pure returns (bool) {
        revert("V402V: evidence rejected hard");
    }
}

/// @notice Burns every unit of forwarded gas — models adversarial expensive evidence.
contract GasHogVerifier is IVeri402Verifier {
    function verifierVersion() external pure returns (string memory) {
        return "gas-hog-v0";
    }

    function verify(Veri402Types.Policy calldata, bytes calldata) external view returns (bool) {
        // Burn all remaining gas deterministically.
        while (true) {
            assembly {
                invalid()
            }
        }
    }
}

/// @notice Attempts to re-enter the escrow's submitEvidence mid-verification.
contract MaliciousVerifier is IVeri402Verifier {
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

    function verify(Veri402Types.Policy calldata, bytes calldata) external returns (bool) {
        // Re-entrancy attempt: should revert with "V402: reentrant call".
        try Veri402EscrowLike(target).submitEvidence(taskId, evidence) {
            // if this succeeds, the guard failed
        } catch {
            reentryReverted = true;
        }
        return true;
    }
}

interface Veri402EscrowLike {
    function submitEvidence(uint256 taskId, bytes calldata evidence) external returns (bool);
}
