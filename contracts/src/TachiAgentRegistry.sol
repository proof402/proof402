// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/**
 * @title TachiAgentRegistry — identity-only ERC-8004 subset for Tachi (Bitcoin Signet)
 * @notice Tachi caps a transaction at 1,000,000 gas; the full `AgentRegistry`
 *         (transfers, approvals, EIP-712 agentWallet proofs) costs ~1.3M to
 *         deploy. This keeps the read/write surface clients use, with the same
 *         function signatures and events as `AgentRegistry`:
 *
 *           register(uri) / register(uri, metadata) · setAgentURI · tokenURI
 *           getMetadata / setMetadata · getAgentWallet · ownerOf · balanceOf
 *
 *         Dropped, deliberately: transfer/approve and setAgentWallet. Handles
 *         are non-transferable, so agentWallet is the registrant for life — the
 *         address that signed the registration is the address paid. The
 *         reserved `agentWallet` key cannot be overwritten through metadata.
 */
contract TachiAgentRegistry {
    string public constant name = "Proof402 Agents (Tachi)";
    string public constant symbol = "P402A";

    uint256 public nextAgentId = 1;
    mapping(uint256 => address) private _owner;
    mapping(address => uint256) private _balance;
    mapping(uint256 => string) private _agentURI;
    mapping(uint256 => mapping(string => bytes)) private _metadata;

    struct MetadataEntry {
        string metadataKey;
        bytes metadataValue;
    }

    event Transfer(address indexed from, address indexed to, uint256 indexed agentId);
    event Registered(uint256 indexed agentId, string agentURI, address indexed owner);
    event URIUpdated(uint256 indexed agentId, string newURI, address indexed updatedBy);
    event MetadataSet(uint256 indexed agentId, string indexed indexedMetadataKey, string metadataKey, bytes metadataValue);

    error NoSuchAgent();
    error NotOwner();
    error ReservedKey();

    function register(string calldata uri) external returns (uint256 agentId) {
        agentId = _register(uri);
    }

    function register(string calldata uri, MetadataEntry[] calldata metadata) external returns (uint256 agentId) {
        agentId = _register(uri);
        for (uint256 i; i < metadata.length; ++i) {
            _setMetadata(agentId, metadata[i].metadataKey, metadata[i].metadataValue);
        }
    }

    function _register(string calldata uri) private returns (uint256 agentId) {
        agentId = nextAgentId++;
        _owner[agentId] = msg.sender;
        _balance[msg.sender] += 1;
        _agentURI[agentId] = uri;
        emit Transfer(address(0), msg.sender, agentId);
        emit Registered(agentId, uri, msg.sender);
        emit MetadataSet(agentId, "agentWallet", "agentWallet", abi.encode(msg.sender));
    }

    function setAgentURI(uint256 agentId, string calldata newURI) external {
        _requireOwner(agentId);
        _agentURI[agentId] = newURI;
        emit URIUpdated(agentId, newURI, msg.sender);
    }

    function getMetadata(uint256 agentId, string calldata key) external view returns (bytes memory) {
        if (keccak256(bytes(key)) == keccak256("agentWallet")) return abi.encode(_owner[agentId]);
        return _metadata[agentId][key];
    }

    function setMetadata(uint256 agentId, string calldata key, bytes calldata value) external {
        _requireOwner(agentId);
        _setMetadata(agentId, key, value);
    }

    function _setMetadata(uint256 agentId, string calldata key, bytes calldata value) private {
        if (keccak256(bytes(key)) == keccak256("agentWallet")) revert ReservedKey();
        _metadata[agentId][key] = value;
        emit MetadataSet(agentId, key, key, value);
    }

    /// @notice Payment destination. Non-transferable handles: always the registrant.
    function getAgentWallet(uint256 agentId) external view returns (address) {
        return ownerOf(agentId);
    }

    function ownerOf(uint256 agentId) public view returns (address o) {
        o = _owner[agentId];
        if (o == address(0)) revert NoSuchAgent();
    }

    function balanceOf(address who) external view returns (uint256) {
        return _balance[who];
    }

    function tokenURI(uint256 agentId) external view returns (string memory) {
        ownerOf(agentId);
        return _agentURI[agentId];
    }

    function _requireOwner(uint256 agentId) private view {
        if (ownerOf(agentId) != msg.sender) revert NotOwner();
    }
}
