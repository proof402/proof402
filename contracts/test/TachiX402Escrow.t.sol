// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {TachiTestUSD} from "../src/TachiTestUSD.sol";
import {TachiX402Escrow, IEIP3009Token} from "../src/TachiX402Escrow.sol";

contract TachiX402EscrowTest is Test {
    TachiTestUSD usd;
    TachiX402Escrow esc;
    uint256 clientKey = 0xC11E;
    address client;
    address provider = address(0xB);
    address evaluator = address(0xE);
    address treasury = address(0x7);
    uint256 constant PRICE = 100_000; // 0.10 tUSD

    function setUp() public {
        vm.warp(1_800_000_000);
        client = vm.addr(clientKey);
        usd = new TachiTestUSD();
        esc = new TachiX402Escrow(IEIP3009Token(address(usd)), treasury, 100);
        usd.mint(client, 1_000_000);
    }

    function _terms(bytes32 salt) internal view returns (TachiX402Escrow.Terms memory t) {
        t = TachiX402Escrow.Terms(provider, evaluator, uint64(block.timestamp + 600), salt);
    }

    function _auth(TachiX402Escrow.Terms memory t, uint256 value) internal view returns (TachiX402Escrow.Authorization memory a) {
        bytes32 nonce = esc.termsNonce(t.provider, t.evaluator, t.expiry, t.salt);
        uint256 vb = block.timestamp + 300;
        bytes32 digest = keccak256(
            abi.encodePacked(
                "\x19\x01",
                usd.DOMAIN_SEPARATOR(),
                keccak256(abi.encode(usd.TRANSFER_WITH_AUTHORIZATION_TYPEHASH(), client, address(esc), value, 0, vb, nonce))
            )
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(clientKey, digest);
        a = TachiX402Escrow.Authorization(client, value, 0, vb, nonce, v, r, s);
    }

    function _fund(bytes32 salt) internal returns (uint256 id, TachiX402Escrow.Terms memory t) {
        t = _terms(salt);
        vm.prank(provider); // the seller submits the client's authorization (x402 facilitator role)
        id = esc.fund(_auth(t, PRICE), t);
    }

    function test_happyPath_paysProviderAndFee() public {
        (uint256 id,) = _fund("s1");
        assertEq(usd.balanceOf(address(esc)), PRICE);
        vm.prank(provider);
        esc.submit(id, keccak256("response"));
        vm.prank(evaluator);
        esc.complete(id, "signal-recomputed");
        assertEq(usd.balanceOf(provider), 99_000);
        assertEq(usd.balanceOf(treasury), 1_000);
        assertEq(usd.balanceOf(address(esc)), 0);
        assertEq(uint8(esc.jobState(id)), uint8(TachiX402Escrow.State.Completed));
        assertEq(esc.jobDeliverable(id), keccak256("response"));
    }

    function test_reject_refundsClient() public {
        (uint256 id,) = _fund("s2");
        vm.prank(provider);
        esc.submit(id, keccak256("bad"));
        vm.prank(evaluator);
        esc.reject(id, "signal-mismatch");
        assertEq(usd.balanceOf(client), 1_000_000);
        assertEq(usd.balanceOf(provider), 0);
    }

    function test_expiry_refundsAnyone() public {
        (uint256 id, TachiX402Escrow.Terms memory t) = _fund("s3");
        vm.expectRevert(TachiX402Escrow.NotExpired.selector);
        esc.claimRefund(id);
        vm.warp(t.expiry);
        esc.claimRefund(id);
        assertEq(usd.balanceOf(client), 1_000_000);
        vm.prank(evaluator);
        vm.expectRevert(TachiX402Escrow.WrongState.selector);
        esc.reject(id, "late");
    }

    function test_termsBoundToSignature() public {
        TachiX402Escrow.Terms memory t = _terms("s4");
        TachiX402Escrow.Authorization memory a = _auth(t, PRICE);
        // the submitter tries to make itself the evaluator
        TachiX402Escrow.Terms memory evil = TachiX402Escrow.Terms(provider, provider, t.expiry, t.salt);
        vm.expectRevert(TachiX402Escrow.TermsMismatch.selector);
        esc.fund(a, evil);
        // or swap the provider / stretch the deadline
        evil = TachiX402Escrow.Terms(address(0xBAD), evaluator, t.expiry, t.salt);
        vm.expectRevert(TachiX402Escrow.TermsMismatch.selector);
        esc.fund(a, evil);
        evil = TachiX402Escrow.Terms(provider, evaluator, t.expiry + 1 days, t.salt);
        vm.expectRevert(TachiX402Escrow.TermsMismatch.selector);
        esc.fund(a, evil);
    }

    function test_selfEvaluationRefused() public {
        TachiX402Escrow.Terms memory t = TachiX402Escrow.Terms(provider, provider, uint64(block.timestamp + 600), "s5");
        TachiX402Escrow.Authorization memory a = _auth(t, PRICE);
        vm.expectRevert(TachiX402Escrow.BadTerms.selector);
        esc.fund(a, t);
    }

    function test_replayRefused() public {
        TachiX402Escrow.Terms memory t = _terms("s6");
        TachiX402Escrow.Authorization memory a = _auth(t, PRICE);
        esc.fund(a, t);
        vm.expectRevert(TachiTestUSD.AuthUsed.selector);
        esc.fund(a, t);
    }

    function test_roles() public {
        (uint256 id,) = _fund("s7");
        vm.expectRevert(TachiX402Escrow.NotProvider.selector);
        esc.submit(id, "x");
        vm.prank(evaluator);
        vm.expectRevert(TachiX402Escrow.WrongState.selector); // nothing submitted yet
        esc.complete(id, "early");
        vm.prank(provider);
        esc.submit(id, "x");
        vm.prank(provider);
        vm.expectRevert(TachiX402Escrow.NotEvaluator.selector);
        esc.complete(id, "self");
        vm.prank(evaluator);
        esc.complete(id, "ok");
        vm.prank(evaluator);
        vm.expectRevert(TachiX402Escrow.WrongState.selector);
        esc.reject(id, "twice");
    }

    function test_forgedSignatureRefused() public {
        TachiX402Escrow.Terms memory t = _terms("s8");
        TachiX402Escrow.Authorization memory a = _auth(t, PRICE);
        a.value = PRICE * 2; // signature covers PRICE only
        vm.expectRevert(TachiTestUSD.BadSignature.selector);
        esc.fund(a, t);
    }

    function testFuzz_conservation(uint96 value, uint8 outcome) public {
        value = uint96(bound(value, 1, 1_000_000));
        TachiX402Escrow.Terms memory t = _terms(bytes32(uint256(value)));
        uint256 id = esc.fund(_auth(t, value), t);
        if (outcome % 3 == 0) {
            vm.prank(provider);
            esc.submit(id, "d");
            vm.prank(evaluator);
            esc.complete(id, "ok");
        } else if (outcome % 3 == 1) {
            vm.prank(evaluator);
            esc.reject(id, "no");
        } else {
            vm.warp(t.expiry);
            esc.claimRefund(id);
        }
        assertEq(usd.balanceOf(client) + usd.balanceOf(provider) + usd.balanceOf(treasury), 1_000_000);
        assertEq(usd.balanceOf(address(esc)), 0);
    }
}
