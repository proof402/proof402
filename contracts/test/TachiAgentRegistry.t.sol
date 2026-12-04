// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {TachiAgentRegistry} from "../src/TachiAgentRegistry.sol";

contract TachiAgentRegistryTest is Test {
    TachiAgentRegistry reg;
    address buyer = address(0xB0);
    address b = address(0xB1);

    function setUp() public {
        reg = new TachiAgentRegistry();
    }

    function test_registerAndRead() public {
        vm.prank(b);
        uint256 id = reg.register("data:application/json,{}");
        assertEq(id, 1);
        assertEq(reg.ownerOf(1), b);
        assertEq(reg.getAgentWallet(1), b);
        assertEq(reg.balanceOf(b), 1);
        assertEq(reg.tokenURI(1), "data:application/json,{}");
        assertEq(abi.decode(reg.getMetadata(1, "agentWallet"), (address)), b);
        vm.prank(buyer);
        assertEq(reg.register("x"), 2);
    }

    function test_registerWithMetadataMintsToCaller() public {
        TachiAgentRegistry.MetadataEntry[] memory m = new TachiAgentRegistry.MetadataEntry[](1);
        m[0] = TachiAgentRegistry.MetadataEntry("ens", bytes("b.pay402.base.eth"));
        vm.prank(b);
        uint256 id = reg.register("u", m);
        assertEq(reg.ownerOf(id), b);
        assertEq(string(reg.getMetadata(id, "ens")), "b.pay402.base.eth");
    }

    function test_onlyOwnerWrites() public {
        vm.prank(b);
        reg.register("u");
        vm.prank(buyer);
        vm.expectRevert(TachiAgentRegistry.NotOwner.selector);
        reg.setAgentURI(1, "evil");
        vm.prank(buyer);
        vm.expectRevert(TachiAgentRegistry.NotOwner.selector);
        reg.setMetadata(1, "k", "v");
        vm.prank(b);
        reg.setAgentURI(1, "u2");
        assertEq(reg.tokenURI(1), "u2");
    }

    function test_agentWalletReserved() public {
        vm.startPrank(b);
        reg.register("u");
        vm.expectRevert(TachiAgentRegistry.ReservedKey.selector);
        reg.setMetadata(1, "agentWallet", abi.encode(address(0xBAD)));
        TachiAgentRegistry.MetadataEntry[] memory m = new TachiAgentRegistry.MetadataEntry[](1);
        m[0] = TachiAgentRegistry.MetadataEntry("agentWallet", abi.encode(address(0xBAD)));
        vm.expectRevert(TachiAgentRegistry.ReservedKey.selector);
        reg.register("u", m);
        vm.stopPrank();
        assertEq(reg.getAgentWallet(1), b);
    }

    function test_missingAgentReverts() public {
        vm.expectRevert(TachiAgentRegistry.NoSuchAgent.selector);
        reg.getAgentWallet(7);
        vm.expectRevert(TachiAgentRegistry.NoSuchAgent.selector);
        reg.tokenURI(0);
    }
}
