// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {AgentNameResolver, IENSRegistry} from "../src/AgentNameResolver.sol";

contract MockRegistry is IENSRegistry {
    mapping(bytes32 => address) public owner;
    function setOwner(bytes32 node, address o) external { owner[node] = o; }
}

contract AgentNameResolverTest is Test {
    MockRegistry reg;
    AgentNameResolver r;
    address owner = address(0xA11CE);
    address writer = address(0xB0B);
    address stranger = address(0xBAD);
    bytes32 constant B = keccak256("b.pay402.base.eth");
    bytes32 constant A = keccak256("a.pay402.base.eth");

    function setUp() public {
        reg = new MockRegistry();
        r = new AgentNameResolver(reg);
        reg.setOwner(B, owner);
        reg.setOwner(A, owner);
    }

    function test_ownerWritesAllProfiles() public {
        vm.startPrank(owner);
        r.setAddr(B, address(0x1254));
        r.setAddr(B, 2147492101, abi.encodePacked(address(0x1254)));
        r.setText(B, "agent-context", "{}");
        r.setData(B, "payment-preference", hex"0001000003014a3414036cbd53842c5426634e7929541ec2318f3dcf7e");
        vm.stopPrank();
        assertEq(r.addr(B), address(0x1254));
        assertEq(r.addr(B, 60), abi.encodePacked(address(0x1254)));
        assertEq(r.addr(B, 2147492101), abi.encodePacked(address(0x1254)));
        assertEq(r.text(B, "agent-context"), "{}");
        assertEq(r.data(B, "payment-preference"), hex"0001000003014a3414036cbd53842c5426634e7929541ec2318f3dcf7e");
    }

    function test_strangerCannotWrite() public {
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(AgentNameResolver.Unauthorised.selector, B, stranger));
        r.setText(B, "k", "v");
    }

    function test_delegateScopedToNode() public {
        vm.prank(owner);
        r.approve(B, writer, true);
        vm.prank(writer);
        r.setData(B, "k", hex"01");
        vm.prank(writer);
        vm.expectRevert(abi.encodeWithSelector(AgentNameResolver.Unauthorised.selector, A, writer));
        r.setText(A, "k", "v");
    }

    function test_onlyOwnerApproves() public {
        vm.prank(writer);
        vm.expectRevert(abi.encodeWithSelector(AgentNameResolver.Unauthorised.selector, B, writer));
        r.approve(B, writer, true);
    }

    function test_revokeAndTransferLapse() public {
        vm.prank(owner);
        r.approve(B, writer, true);
        vm.prank(owner);
        r.approve(B, writer, false);
        vm.prank(writer);
        vm.expectRevert();
        r.setText(B, "k", "v");

        vm.prank(owner);
        r.approve(B, writer, true);
        reg.setOwner(B, stranger); // name moves: the old owner's grant no longer counts
        vm.prank(writer);
        vm.expectRevert();
        r.setText(B, "k", "v");
    }

    function test_multicallKeepsSender() public {
        vm.prank(owner);
        r.approve(B, writer, true);
        bytes[] memory calls = new bytes[](2);
        calls[0] = abi.encodeCall(r.setText, (B, "a", "1"));
        calls[1] = abi.encodeCall(r.setData, (B, "d", hex"02"));
        vm.prank(writer);
        r.multicall(calls);
        assertEq(r.text(B, "a"), "1");
        assertEq(r.data(B, "d"), hex"02");

        calls[1] = abi.encodeCall(r.setText, (A, "x", "y")); // not delegated → whole batch reverts
        vm.prank(writer);
        vm.expectRevert();
        r.multicall(calls);
    }

    function test_clearRecords() public {
        vm.startPrank(owner);
        r.setText(B, "k", "v");
        r.clearRecords(B);
        vm.stopPrank();
        assertEq(r.text(B, "k"), "");
    }

    function test_interfaces() public view {
        assertTrue(r.supportsInterface(0x3b3b57de));
        assertTrue(r.supportsInterface(0xf1cb7e06));
        assertTrue(r.supportsInterface(0x59d1d43c));
        assertTrue(r.supportsInterface(0xecbfada3));
        assertEq(bytes4(keccak256("data(bytes32,string)")), bytes4(0xecbfada3));
        assertFalse(r.supportsInterface(0xffffffff));
    }
}
