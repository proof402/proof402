// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

interface IENSRegistry {
    function owner(bytes32 node) external view returns (address);
}

interface IDelegationSource {
    function isApprovedFor(address owner, bytes32 node, address delegate) external view returns (bool);
}

/**
 * @title AgentNameResolver — ENS resolver for agent names
 * @notice Profiles: addr (ENSIP-1), multichain addr (ENSIP-9/11), text (ENSIP-5),
 *         arbitrary data (ENSIP-24), interface discovery (ERC-165). ENSIP-24 data
 *         records carry ENSIP-28 owned accounts and ENSIP-31 payment preferences,
 *         which text-only resolvers cannot hold.
 *
 * Authorisation is per name, read live from the registry: the current owner of a
 * node may write it, and may delegate writing on that node only
 * (`approve(node, delegate, true)`). A delegate can never change ownership, and
 * an approval is keyed to the owner who granted it, so it lapses if the name moves.
 * Approvals the owner already granted on `delegationSource` (the stock Basenames
 * resolver) count too, so revoking there revokes here.
 *
 * ENSIP-10 `resolve(bytes,bytes)` is implemented: the Basenames CCIP gateway reads
 * L2 records through it, so without it L1 resolution of the name fails.
 * Versioned records: `clearRecords(node)` drops everything for a node at once.
 */
contract AgentNameResolver {
    IENSRegistry public immutable registry;
    IDelegationSource public immutable delegationSource;
    uint256 private constant COIN_ETH = 60;

    mapping(bytes32 => uint64) public recordVersions;
    mapping(uint64 => mapping(bytes32 => mapping(uint256 => bytes))) private _addrs;
    mapping(uint64 => mapping(bytes32 => mapping(string => string))) private _texts;
    mapping(uint64 => mapping(bytes32 => mapping(string => bytes))) private _data;
    mapping(address => mapping(bytes32 => mapping(address => bool))) private _tokenApprovals;

    event AddrChanged(bytes32 indexed node, address a);
    event AddressChanged(bytes32 indexed node, uint256 coinType, bytes newAddress);
    event TextChanged(bytes32 indexed node, string indexed indexedKey, string key, string value);
    event DataChanged(bytes32 indexed node, string indexed indexedKey, string key, bytes indexed indexedData);
    event Approved(address owner, bytes32 indexed node, address indexed delegate, bool indexed approved);
    event VersionChanged(bytes32 indexed node, uint64 newVersion);

    error Unauthorised(bytes32 node, address caller);

    error ResolveFailed(bytes4 selector);

    constructor(IENSRegistry registry_, IDelegationSource delegationSource_) {
        registry = registry_;
        delegationSource = delegationSource_;
    }

    // ------------------------------------------------------------ authorisation

    function isAuthorised(bytes32 node) public view returns (bool) {
        address o = registry.owner(node);
        if (o == msg.sender) return true;
        if (o == address(0)) return false;
        if (_tokenApprovals[o][node][msg.sender]) return true;
        return address(delegationSource) != address(0) && delegationSource.isApprovedFor(o, node, msg.sender);
    }

    modifier authorised(bytes32 node) {
        if (!isAuthorised(node)) revert Unauthorised(node, msg.sender);
        _;
    }

    /// @notice Only the current registry owner of `node` can grant or revoke.
    function approve(bytes32 node, address delegate, bool approved) external {
        if (registry.owner(node) != msg.sender) revert Unauthorised(node, msg.sender);
        _tokenApprovals[msg.sender][node][delegate] = approved;
        emit Approved(msg.sender, node, delegate, approved);
    }

    function isApprovedFor(address owner, bytes32 node, address delegate) external view returns (bool) {
        return _tokenApprovals[owner][node][delegate];
    }

    function clearRecords(bytes32 node) external authorised(node) {
        recordVersions[node]++;
        emit VersionChanged(node, recordVersions[node]);
    }

    // ------------------------------------------------------------ addr

    function setAddr(bytes32 node, address a) external authorised(node) {
        _setAddr(node, COIN_ETH, abi.encodePacked(a));
    }

    function setAddr(bytes32 node, uint256 coinType, bytes calldata a) external authorised(node) {
        _setAddr(node, coinType, a);
    }

    function _setAddr(bytes32 node, uint256 coinType, bytes memory a) private {
        _addrs[recordVersions[node]][node][coinType] = a;
        emit AddressChanged(node, coinType, a);
        if (coinType == COIN_ETH) emit AddrChanged(node, a.length == 20 ? address(bytes20(a)) : address(0));
    }

    function addr(bytes32 node) external view returns (address payable) {
        bytes memory a = _addrs[recordVersions[node]][node][COIN_ETH];
        return a.length == 20 ? payable(address(bytes20(a))) : payable(address(0));
    }

    function addr(bytes32 node, uint256 coinType) external view returns (bytes memory) {
        return _addrs[recordVersions[node]][node][coinType];
    }

    // ------------------------------------------------------------ text (ENSIP-5)

    function setText(bytes32 node, string calldata key, string calldata value) external authorised(node) {
        _texts[recordVersions[node]][node][key] = value;
        emit TextChanged(node, key, key, value);
    }

    function text(bytes32 node, string calldata key) external view returns (string memory) {
        return _texts[recordVersions[node]][node][key];
    }

    // ------------------------------------------------------------ data (ENSIP-24)

    function setData(bytes32 node, string calldata key, bytes calldata value) external authorised(node) {
        _data[recordVersions[node]][node][key] = value;
        emit DataChanged(node, key, key, value);
    }

    function data(bytes32 node, string calldata key) external view returns (bytes memory) {
        return _data[recordVersions[node]][node][key];
    }

    // ------------------------------------------------------------ ENSIP-10

    /// @notice Extended resolution: answer any record call above for `name`'s node.
    /// The call's own node argument is used (as the stock Basenames resolver does).
    function resolve(bytes calldata, bytes calldata call) external view returns (bytes memory) {
        (bool ok, bytes memory ret) = address(this).staticcall(call);
        if (!ok) revert ResolveFailed(bytes4(call));
        return ret;
    }

    // ------------------------------------------------------------ batching

    /// @notice Batch writes in one tx. delegatecall keeps msg.sender, so each call is authorised as usual.
    function multicall(bytes[] calldata calls) external returns (bytes[] memory results) {
        results = new bytes[](calls.length);
        for (uint256 i; i < calls.length; ++i) {
            (bool ok, bytes memory ret) = address(this).delegatecall(calls[i]);
            if (!ok) {
                assembly {
                    revert(add(ret, 32), mload(ret))
                }
            }
            results[i] = ret;
        }
    }

    // ------------------------------------------------------------ ERC-165

    function supportsInterface(bytes4 id) external pure returns (bool) {
        return id == 0x01ffc9a7 // ERC-165
            || id == 0x3b3b57de // addr(bytes32)
            || id == 0xf1cb7e06 // addr(bytes32,uint256)
            || id == 0x59d1d43c // text(bytes32,string)
            || id == 0xecbfada3 // data(bytes32,string) — ENSIP-24
            || id == 0x9061b923 // resolve(bytes,bytes) — ENSIP-10
            || id == 0xd700ff33; // recordVersions(bytes32)
    }
}
