// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {AgentRegistry} from "../src/AgentRegistry.sol";

/// @title AgentRegistry tests — the ERC-8004 Identity Registry subset.
///        The removal gate this contract must pass: the hire flow reads
///        agentWallet and agentURI from THIS contract, so the behaviors here
///        (wallet binding, transfer-clears-wallet, EIP-712 proof) are what the
///        settlement pipeline leans on.
contract AgentRegistryTest is Test {
    AgentRegistry internal reg;

    address internal buyer = makeAddr("buyer");
    address internal operator = makeAddr("operator");

    function setUp() public {
        reg = new AgentRegistry();
    }

    function test_register_mints_handle_with_wallet_bound_to_owner() public {
        vm.prank(buyer);
        uint256 id = reg.register("data:application/json;base64,eyJuYW1lIjoiYiJ9");
        assertEq(id, 1);
        assertEq(reg.ownerOf(id), buyer);
        assertEq(reg.balanceOf(buyer), 1);
        assertEq(reg.tokenURI(id), "data:application/json;base64,eyJuYW1lIjoiYiJ9");
        // EIP-8004: agentWallet is initially the owner's address.
        assertEq(reg.getAgentWallet(id), buyer);
    }

    function test_register_with_metadata_sets_each_key_and_rejects_reserved() public {
        vm.prank(buyer);
        AgentRegistry.MetadataEntry[] memory md = new AgentRegistry.MetadataEntry[](1);
        md[0] = AgentRegistry.MetadataEntry({metadataKey: "x402Support", metadataValue: bytes("true")});
        uint256 id = reg.register("ipfs://bafyreigoodexamplecid123456", md);
        assertEq(reg.getMetadata(id, "x402Support"), bytes("true"));
        assertEq(reg.getMetadata(id, "absent"), bytes(""));

        // The reserved key is rejected in every setter (called by the owner,
        // so the ReservedKey guard is what fires).
        vm.startPrank(buyer);
        vm.expectRevert(AgentRegistry.ReservedKey.selector);
        reg.setMetadata(id, "agentWallet", abi.encode(operator));
        vm.stopPrank();
    }

    function test_setAgentURI_requires_owner() public {
        vm.prank(buyer);
        uint256 id = reg.register("data:application/json;base64,ew==");
        vm.prank(operator);
        vm.expectRevert(AgentRegistry.NotOwner.selector);
        reg.setAgentURI(id, "data:application/json;base64,ZXl5");
        vm.prank(buyer);
        reg.setAgentURI(id, "data:application/json;base64,ZXl6");
        assertEq(reg.tokenURI(id), "data:application/json;base64,ZXl6");
    }

    function test_setAgentWallet_requires_eip712_proof_from_new_wallet() public {
        (address newWallet, uint256 pk) = makeAddrAndKey("newWallet");
        uint256 deadline = block.timestamp + 1 hours;

        vm.prank(buyer);
        uint256 id = reg.register("data:application/json;base64,ew==");

        // Correct signature from the new wallet.
        bytes memory sig = _signWalletProof(pk, id, newWallet, deadline, 0);
        vm.prank(buyer);
        reg.setAgentWallet(id, newWallet, deadline, sig);
        assertEq(reg.getAgentWallet(id), newWallet);

        // A second call needs the incremented nonce — replaying the old
        // signature fails closed.
        vm.prank(buyer);
        vm.expectRevert(AgentRegistry.BadSignature.selector);
        reg.setAgentWallet(id, newWallet, deadline, sig);
    }

    function test_setAgentWallet_rejects_expired_deadline_and_wrong_signer() public {
        (address newWallet, uint256 pk) = makeAddrAndKey("otherWallet");
        (address wrongWallet,) = makeAddrAndKey("wrongWallet");
        vm.prank(buyer);
        uint256 id = reg.register("data:application/json;base64,ew==");

        // Expired deadline.
        bytes memory sig = _signWalletProof(pk, id, newWallet, block.timestamp - 1, 0);
        vm.prank(buyer);
        vm.expectRevert(AgentRegistry.BadDeadline.selector);
        reg.setAgentWallet(id, newWallet, block.timestamp - 1, sig);

        // Signature from a different key than the wallet being set.
        sig = _signWalletProof(pk, id, wrongWallet, block.timestamp + 1 hours, 0);
        vm.prank(buyer);
        vm.expectRevert(AgentRegistry.BadSignature.selector);
        reg.setAgentWallet(id, wrongWallet, block.timestamp + 1 hours, sig);
    }

    function test_transfer_clears_agent_wallet_per_eip() public {
        address recipient = makeAddr("recipient");
        vm.prank(buyer);
        uint256 id = reg.register("data:application/json;base64,ew==");

        vm.prank(buyer);
        reg.transferFrom(buyer, recipient, id);
        assertEq(reg.ownerOf(id), recipient);
        // EIP-8004: on transfer the reserved agentWallet is cleared and must
        // be re-proven by the new owner.
        assertEq(reg.getAgentWallet(id), address(0));
    }

    function test_transfer_requires_owner_or_approved() public {
        address recipient = makeAddr("recipient");
        vm.prank(buyer);
        uint256 id = reg.register("data:application/json;base64,ew==");

        vm.prank(operator);
        vm.expectRevert(AgentRegistry.NotOwnerNorApproved.selector);
        reg.transferFrom(buyer, recipient, id);

        vm.prank(buyer);
        reg.approve(operator, id);
        vm.prank(operator);
        reg.transferFrom(buyer, recipient, id);
        assertEq(reg.ownerOf(id), recipient);
        assertEq(reg.balanceOf(buyer), 0);
        assertEq(reg.balanceOf(recipient), 1);
    }

    function test_unset_agent_wallet() public {
        vm.prank(buyer);
        uint256 id = reg.register("data:application/json;base64,ew==");
        vm.prank(buyer);
        reg.unsetAgentWallet(id);
        assertEq(reg.getAgentWallet(id), address(0));
    }

    function test_agentRegistry_string_carries_chain_and_address() public view {
        // "eip155:{chainId}:{this}" in the EIP's lowercase-hex convention.
        string memory expected = string.concat(
            "eip155:",
            vm.toString(block.chainid),
            ":",
            _lowercaseHex(address(reg))
        );
        assertEq(reg.agentRegistry(), expected);
    }

    // --------------------------------------------------------------- helpers --

    function _lowercaseHex(address a) internal pure returns (string memory) {
        bytes memory alphabet = "0123456789abcdef";
        bytes memory buf = new bytes(42);
        buf[0] = "0";
        buf[1] = "x";
        bytes20 addr = bytes20(a);
        for (uint256 i = 0; i < 20; i++) {
            buf[2 + i * 2] = alphabet[uint8(addr[i] >> 4)];
            buf[3 + i * 2] = alphabet[uint8(addr[i] & 0x0f)];
        }
        return string(buf);
    }

    // --------------------------------------------------------------- helpers --

    /// @dev Mirrors the contract's EIP-712 construction so the test proves the
    ///      exact digest layout the contract expects.
    function _signWalletProof(uint256 pk, uint256 agentId, address wallet, uint256 deadline, uint256 nonce)
        internal
        view
        returns (bytes memory)
    {
        bytes32 typehash =
            keccak256("SetAgentWallet(uint256 agentId,address newWallet,uint256 deadline,uint256 nonce)");
        bytes32 structHash = keccak256(abi.encode(typehash, agentId, wallet, deadline, nonce));
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256(bytes("ERC-8004")),
                keccak256(bytes("1")),
                block.chainid,
                address(reg)
            )
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", domain, structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return bytes.concat(bytes1(v), r, s);
    }
}
