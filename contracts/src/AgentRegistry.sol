// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/**
 * @title AgentRegistry — minimal ERC-8004 Identity Registry (Draft, Aug 2025)
 * @notice Faithful subset of eips.ethereum.org/EIPS/eip-8004 §Identity Registry.
 *
 *         Per the EIP: tokenId is called agentId and tokenURI is called
 *         agentURI. Each agent is an incrementally-minted handle whose agentURI
 *         resolves to a registration file (JSON, MAY be a base64 data: URI for
 *         fully-onchain metadata). The reserved `agentWallet` metadata key is
 *         the agent's payment destination — set to the owner at mint, changed
 *         only with an EIP-712 signature from the new wallet, cleared on
 *         transfer. Regular metadata is arbitrary bytes under string keys.
 *
 *         Deliberately NOT implemented (subset, honest): the Reputation and
 *         Validation registries; ERC-165; safeTransferFrom; ApprovalForAll.
 *         The ERC-721 surface is the minimal own/transfer/approve subset.
 */
contract AgentRegistry {
    // ------------------------------------------------------------- storage --
    string public constant name = "Proof402 Agents";
    string public constant symbol = "P402A";
    // EIP: agentRegistry = "{namespace}:{chainId}:{identityRegistry}"
    string public agentRegistry; // set at deploy

    uint256 public nextAgentId = 1;

    mapping(uint256 => address) private _owner;
    mapping(address => uint256) private _balance;
    mapping(uint256 => address) private _approved;
    mapping(uint256 => string) private _agentURI;
    mapping(uint256 => address) private _agentWallet;
    mapping(uint256 => mapping(string => bytes)) private _metadata;

    // --------------------------------------------------------------- events --
    // ERC-721 subset
    event Transfer(address indexed from, address indexed to, uint256 indexed agentId);
    event Approval(address indexed owner, address indexed approved, uint256 indexed agentId);
    // EIP-8004
    event Registered(uint256 indexed agentId, string agentURI, address indexed owner);
    event URIUpdated(uint256 indexed agentId, string newURI, address indexed updatedBy);
    event MetadataSet(
        uint256 indexed agentId,
        string indexed indexedMetadataKey,
        string metadataKey,
        bytes metadataValue
    );
    event AgentWalletProven(uint256 indexed agentId, address indexed newWallet, address indexed provenBy);

    // --------------------------------------------------------------- errors --
    error NoSuchAgent();
    error NotOwner();
    error NotOwnerNorApproved();
    error ReservedKey();
    error BadNonce();
    error BadDeadline();
    error BadSignature();
    error ZeroAddress();

    struct MetadataEntry {
        string metadataKey;
        bytes metadataValue;
    }

    constructor() {
        // EIP-8004 agentRegistry string, e.g. "eip155:8453:0x…" — assembled at
        // deploy from the chain the registry itself lives on.
        agentRegistry = string.concat("eip155:", _toString(block.chainid), ":", _toAsciiString(address(this)));
    }

    // ---------------------------------------------------------- registration --
    function register(string calldata uri) external returns (uint256 agentId) {
        agentId = _register(msg.sender, uri);
    }

    function register(string calldata uri, MetadataEntry[] calldata metadata)
        external
        returns (uint256 agentId)
    {
        // NOTE: deliberately NOT this.register(uri) — an external self-call
        // would make the registry itself msg.sender and mint the agent to the
        // contract. Found by AgentRegistryTest.
        agentId = _register(msg.sender, uri);
        for (uint256 i = 0; i < metadata.length; i++) {
            _setMetadata(agentId, metadata[i].metadataKey, metadata[i].metadataValue);
        }
    }

    function _register(address to, string memory uri) private returns (uint256 agentId) {
        agentId = _mint(to);
        _agentURI[agentId] = uri;
        _agentWallet[agentId] = to; // EIP: initially the owner's address
        emit Registered(agentId, uri, to);
        emit MetadataSet(agentId, "agentWallet", "agentWallet", abi.encode(to));
    }

    // ------------------------------------------------------------- agent URI --
    function setAgentURI(uint256 agentId, string calldata newURI) external {
        _requireOwner(agentId);
        _agentURI[agentId] = newURI;
        emit URIUpdated(agentId, newURI, msg.sender);
    }

    // ------------------------------------------------------------- metadata --
    function getMetadata(uint256 agentId, string calldata key) external view returns (bytes memory) {
        return _metadata[agentId][key];
    }

    function setMetadata(uint256 agentId, string calldata key, bytes calldata value) external {
        _requireOwner(agentId);
        _setMetadata(agentId, key, value);
    }

    function _setMetadata(uint256 agentId, string memory key, bytes memory value) private {
        if (keccak256(bytes(key)) == keccak256(bytes("agentWallet"))) revert ReservedKey();
        _metadata[agentId][key] = value;
        emit MetadataSet(agentId, key, key, value);
    }

    // ---------------------------------------------------------- agent wallet --
    function getAgentWallet(uint256 agentId) external view returns (address) {
        _requireExists(agentId);
        return _agentWallet[agentId];
    }

    /// @notice Prove control of `newWallet` and set it as the payment
    ///         destination (EIP-712 for EOAs, per the EIP text).
    function setAgentWallet(uint256 agentId, address newWallet, uint256 deadline, bytes calldata signature)
        external
    {
        _requireOwner(agentId);
        if (block.timestamp > deadline) revert BadDeadline();
        if (newWallet == address(0)) revert ZeroAddress();

        bytes32 structHash =
            keccak256(abi.encode(_WALLET_TYPEHASH, agentId, newWallet, deadline, _walletNonces[newWallet]++));
        bytes32 digest = keccak256(
            abi.encodePacked("\x19\x01", _domainSeparator(), structHash)
        );
        address recovered = ecrecover(digest, uint8(signature[0]), _slice(signature, 1, 32), _slice(signature, 33, 32));
        if (recovered != newWallet) revert BadSignature();

        _agentWallet[agentId] = newWallet;
        emit AgentWalletProven(agentId, newWallet, msg.sender);
    }

    function unsetAgentWallet(uint256 agentId) external {
        _requireOwner(agentId);
        delete _agentWallet[agentId];
    }

    // ---------------------------------------------------------- ERC-721 core --
    function ownerOf(uint256 agentId) external view returns (address) {
        _requireExists(agentId);
        return _owner[agentId];
    }

    function balanceOf(address who) external view returns (uint256) {
        return _balance[who];
    }

    function getApproved(uint256 agentId) external view returns (address) {
        _requireExists(agentId);
        return _approved[agentId];
    }

    function approve(address to, uint256 agentId) external returns (bool) {
        _requireOwner(agentId);
        _approved[agentId] = to;
        emit Approval(msg.sender, to, agentId);
        return true;
    }

    function transferFrom(address from, address to, uint256 agentId) external returns (bool) {
        if (_owner[agentId] != from) revert NoSuchAgent();
        if (msg.sender != from && msg.sender != _approved[agentId]) revert NotOwnerNorApproved();
        if (to == address(0)) revert ZeroAddress();

        _approved[agentId] = address(0);
        _balance[from] -= 1;
        _balance[to] += 1;
        _owner[agentId] = to;
        // EIP: on transfer the reserved agentWallet is cleared and must be
        // re-proven by the new owner.
        delete _agentWallet[agentId];
        emit Transfer(from, to, agentId);
        return true;
    }

    function tokenURI(uint256 agentId) external view returns (string memory) {
        _requireExists(agentId);
        return _agentURI[agentId];
    }

    // ------------------------------------------------------------- internals --
    function _mint(address to) private returns (uint256 agentId) {
        agentId = nextAgentId++;
        _owner[agentId] = to;
        _balance[to] += 1;
        emit Transfer(address(0), to, agentId);
    }

    function _requireExists(uint256 agentId) private view {
        if (_owner[agentId] == address(0)) revert NoSuchAgent();
    }

    function _requireOwner(uint256 agentId) private view {
        if (_owner[agentId] == address(0)) revert NoSuchAgent();
        if (_owner[agentId] != msg.sender) revert NotOwner();
    }

    // EIP-712 domain for agentWallet proofs. The EIP mandates EIP-712 or
    // ERC-1271 proof; this is the EOA path.
    bytes32 private constant _WALLET_TYPEHASH =
        keccak256("SetAgentWallet(uint256 agentId,address newWallet,uint256 deadline,uint256 nonce)");
    mapping(address => uint256) private _walletNonces;

    function _domainSeparator() private view returns (bytes32) {
        return keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256(bytes("ERC-8004")),
                keccak256(bytes("1")),
                block.chainid,
                address(this)
            )
        );
    }

    /// @dev Big-endian extraction of 32 bytes from a 65-byte (v,r,s) signature.
    function _slice(bytes calldata b, uint256 start, uint256 len) private pure returns (bytes32 out) {
        for (uint256 i = 0; i < len; i++) {
            out = bytes32(uint256(out) | (uint256(uint8(b[start + i])) << (248 - i * 8)));
        }
    }

    function _toString(uint256 v) private pure returns (string memory) {
        if (v == 0) return "0";
        uint256 digits;
        for (uint256 x = v; x > 0; x /= 10) digits++;
        bytes memory buf = new bytes(digits);
        while (v > 0) {
            buf[--digits] = bytes1(uint8(48 + (v % 10)));
            v /= 10;
        }
        return string(buf);
    }

    function _toAsciiString(address a) private pure returns (string memory) {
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
}
