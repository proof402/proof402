// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {Proof402Escrow} from "../src/Proof402Escrow.sol";
import {Proof402Types} from "../src/Proof402Types.sol";
import {Proof402X402Intake, IEIP3009} from "../src/Proof402X402Intake.sol";
import {IERC20} from "../src/IERC20.sol";
import {AlwaysTrueVerifier, AlwaysFalseVerifier} from "./mocks/TestVerifiers.sol";
import {Mock3009} from "./mocks/Mock3009.sol";

contract Proof402X402IntakeTest is Test {
    Mock3009 token;
    Proof402Escrow escrow;
    Proof402X402Intake intake; // seller paid only via AlwaysTrueVerifier
    Proof402X402Intake failIntake; // verifier never accepts
    AlwaysTrueVerifier trueV;
    AlwaysFalseVerifier falseV;

    address treasury = makeAddr("treasury");
    address seller = makeAddr("seller");
    address target = makeAddr("target");
    uint256 payerKey = 0xA11CE;
    address payer;
    uint256 constant PRICE = 100_000; // 0.10 USDC
    uint64 constant WINDOW = 600;

    function setUp() public {
        vm.warp(1_800_000_000);
        payer = vm.addr(payerKey);
        token = new Mock3009();
        escrow = new Proof402Escrow(IERC20(address(token)), treasury, 1);
        trueV = new AlwaysTrueVerifier();
        falseV = new AlwaysFalseVerifier();
        intake = new Proof402X402Intake(IEIP3009(address(token)), escrow, seller, address(trueV), target, bytes32("inv"), PRICE, WINDOW);
        failIntake = new Proof402X402Intake(IEIP3009(address(token)), escrow, seller, address(falseV), target, bytes32("inv"), PRICE, WINDOW);
        token.mint(payer, 10_000_000);
    }

    function _sign(address to, uint256 value, bytes32 nonce) internal view returns (uint8 v, bytes32 r, bytes32 s) {
        bytes32 structHash = keccak256(
            abi.encode(token.TRANSFER_WITH_AUTHORIZATION_TYPEHASH(), payer, to, value, block.timestamp - 1, block.timestamp + 300, nonce)
        );
        (v, r, s) = vm.sign(payerKey, keccak256(abi.encodePacked("\x19\x01", token.DOMAIN_SEPARATOR(), structHash)));
    }

    function _hold(Proof402X402Intake i, uint256 value, bytes32 nonce) internal returns (uint256) {
        (uint8 v, bytes32 r, bytes32 s) = _sign(address(i), value, nonce);
        return i.hold(payer, value, block.timestamp - 1, block.timestamp + 300, nonce, v, r, s);
    }

    function test_holdOpensEscrowTaskWithFixedTerms() public {
        uint256 id = _hold(intake, PRICE, bytes32("n1"));
        assertEq(uint8(escrow.taskState(id)), uint8(Proof402Types.TaskState.Open));
        (Proof402Types.Policy memory p,,,) = escrow.tasks(id);
        assertEq(p.buyer, address(intake));
        assertEq(p.seller, seller);
        assertEq(p.verifier, address(trueV));
        assertEq(p.maxAmount, PRICE);
        assertEq(p.deadline, uint64(block.timestamp) + WINDOW);
        (address who, uint96 amt, bool refunded) = intake.holds(id);
        assertEq(who, payer);
        assertEq(amt, PRICE);
        assertFalse(refunded);
        assertEq(token.balanceOf(address(escrow)), PRICE);
        assertEq(token.balanceOf(address(intake)), 0);
    }

    function test_validProofPaysSellerOnce() public {
        uint256 id = _hold(intake, PRICE, bytes32("n1"));
        escrow.submitEvidence(id, hex"01");
        assertEq(token.balanceOf(seller), PRICE - (PRICE * escrow.FEE_BPS()) / 10_000);
        vm.warp(block.timestamp + WINDOW + 1);
        vm.expectRevert("intake: not reclaimed");
        intake.refund(id);
    }

    function test_noProofRefundsPayerAfterDeadline() public {
        uint256 id = _hold(failIntake, PRICE, bytes32("n1"));
        escrow.submitEvidence(id, hex"01"); // refused
        vm.expectRevert("P402: not expired");
        failIntake.refund(id);
        vm.warp(block.timestamp + WINDOW + 1);
        uint256 before = token.balanceOf(payer);
        vm.prank(makeAddr("keeper"));
        failIntake.refund(id);
        assertEq(token.balanceOf(payer), before + PRICE);
        vm.expectRevert("intake: already refunded");
        failIntake.refund(id);
    }

    function test_refundAfterThirdPartyReclaimedOnEscrow() public {
        uint256 id = _hold(failIntake, PRICE, bytes32("n1"));
        vm.warp(block.timestamp + WINDOW + 1);
        escrow.reclaim(id); // keeper hits the escrow directly: funds land in the intake
        assertEq(token.balanceOf(address(failIntake)), PRICE);
        uint256 before = token.balanceOf(payer);
        failIntake.refund(id);
        assertEq(token.balanceOf(payer), before + PRICE);
        assertEq(token.balanceOf(address(failIntake)), 0);
    }

    function test_rejectsBelowPrice() public {
        (uint8 v, bytes32 r, bytes32 s) = _sign(address(intake), PRICE - 1, bytes32("n1"));
        vm.expectRevert("intake: below price");
        intake.hold(payer, PRICE - 1, block.timestamp - 1, block.timestamp + 300, bytes32("n1"), v, r, s);
    }

    function test_rejectsSignatureForAnotherPayee() public {
        (uint8 v, bytes32 r, bytes32 s) = _sign(makeAddr("elsewhere"), PRICE, bytes32("n1"));
        vm.expectRevert("invalid signature");
        intake.hold(payer, PRICE, block.timestamp - 1, block.timestamp + 300, bytes32("n1"), v, r, s);
    }

    function test_rejectsReplay() public {
        (uint8 v, bytes32 r, bytes32 s) = _sign(address(intake), PRICE, bytes32("n1"));
        intake.hold(payer, PRICE, block.timestamp - 1, block.timestamp + 300, bytes32("n1"), v, r, s);
        vm.expectRevert("intake: already held");
        intake.hold(payer, PRICE, block.timestamp - 1, block.timestamp + 300, bytes32("n1"), v, r, s);
    }

    function test_cancelledAuthorizationCannotDrainPendingRefunds() public {
        // a refund is sitting in the intake (keeper reclaimed on the escrow directly)
        uint256 id = _hold(failIntake, PRICE, bytes32("n1"));
        vm.warp(block.timestamp + WINDOW + 1);
        escrow.reclaim(id);
        // payer signs a second authorization, then cancels it (nonce consumed, no funds moved)
        (uint8 v, bytes32 r, bytes32 s) = _sign(address(failIntake), PRICE, bytes32("n2"));
        token.burnNonce(payer, bytes32("n2"));
        vm.expectRevert("intake: authorization consumed");
        failIntake.hold(payer, PRICE, block.timestamp - 1, block.timestamp + 300, bytes32("n2"), v, r, s);
        assertEq(token.balanceOf(address(failIntake)), PRICE); // still owed to the payer
    }

    function testFuzz_holdThenRefundConservesFunds(uint96 value) public {
        value = uint96(bound(value, PRICE, 10_000_000));
        uint256 start = token.balanceOf(payer);
        uint256 id = _hold(failIntake, value, keccak256(abi.encode(value)));
        assertEq(token.balanceOf(payer), start - value);
        vm.warp(block.timestamp + WINDOW + 1);
        failIntake.refund(id);
        assertEq(token.balanceOf(payer), start);
        assertEq(token.balanceOf(address(failIntake)), 0);
        assertEq(token.balanceOf(address(escrow)), 0);
    }
}
