// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/**
 * @title TachiTaskBoard — Proof402's five facts, Tachi-native (Bitcoin Signet)
 * @notice Tachi's EVM allows no native-value transfers and caps a transaction
 *         at 1,000,000 gas, so the full escrow + challenge-vault verifier
 *         cannot run there (our adjudication floor alone is 3.1M gas). Instead
 *         the split of labor on this leg is:
 *
 *            this contract   → terms, commitments, adjudication, outcomes
 *            Bitcoin (VTXO) → the actual funds, held in Taurus vaults
 *
 *         The buyer earmarks a vault VTXO of exactly `amountSats` when the
 *         task is created (funds held — visible on the Tachi/Bitcoin
 *         explorer, enforced by Bitcoin itself). On `TaskVerified` the buyer
 *         co-signs a cooperative VTXO transfer of amount−fee to the seller's
 *         registered agentWallet and the fee to the treasury. On expiry the
 *         buyer simply keeps the sats (reclaim). The contract is the source
 *         of truth for which of those is *allowed*.
 *
 *         Adjudication is a keccak commitment: the buyer commits
 *         keccak256(preimage) at creation; the recorded seller reveals the
 *         preimage. A wrong reveal is a neutral failure — counted, no state
 *         change, retries open until the deadline. This mirrors the Base/Hedera
 *         escrow's shape (committed predicate → evidence → capture/reclaim)
 *         at a gas budget Tachi accepts.
 */
contract TachiTaskBoard {
    enum State {
        Open, // funds earmarked, awaiting a valid preimage
        Verified, // valid preimage revealed — payment authorized
        Expired // deadline passed unrevealed — buyer keeps the sats
    }

    struct Task {
        address buyer;
        address seller; // the recorded specialist (pays only this address)
        address verifier; // the buyer agent that adjudicates via this board
        uint64 amountSats; // the earmarked VTXO amount, in sats
        uint16 feeBps; // capture fee, split off to the treasury
        uint64 deadline; // unix seconds
        bytes32 commitment; // keccak256(preimage)
        uint64 createdAt;
        uint32 attempts; // neutral failures so far
        State state;
    }

    uint256 public nextTaskId = 1;
    mapping(uint256 => Task) public tasks;

    event TaskCreated(
        uint256 indexed taskId,
        address indexed buyer,
        address indexed seller,
        address verifier,
        uint256 amountSats,
        uint256 feeBps,
        uint256 deadline,
        bytes32 commitment
    );
    event ProofRejected(uint256 indexed taskId, address indexed specialist, bytes32 given, uint256 attempts);
    event TaskVerified(uint256 indexed taskId, address indexed specialist, bytes32 preimage);
    event TaskExpired(uint256 indexed taskId, address indexed buyer);

    error NoSuchTask();
    error NotSeller();
    error NotOpen();
    error AlreadyTerminal();

    function createTask(
        address seller,
        address verifier,
        uint64 amountSats,
        uint16 feeBps,
        uint64 deadline,
        bytes32 commitment
    ) external returns (uint256 taskId) {
        taskId = nextTaskId++;
        tasks[taskId] = Task({
            buyer: msg.sender,
            seller: seller,
            verifier: verifier,
            amountSats: amountSats,
            feeBps: feeBps,
            deadline: deadline,
            commitment: commitment,
            createdAt: uint64(block.timestamp),
            attempts: 0,
            state: State.Open
        });
        emit TaskCreated(taskId, msg.sender, seller, verifier, amountSats, feeBps, deadline, commitment);
    }

    /// @notice The recorded seller reveals the preimage. Wrong reveals are
    ///         neutral: counted and emitted, no state change, retry allowed
    ///         while Open and before the deadline.
    function submitProof(uint256 taskId, bytes32 preimage) external {
        Task storage t = _task(taskId);
        if (msg.sender != t.seller) revert NotSeller();
        if (t.state != State.Open) revert NotOpen();
        if (block.timestamp > t.deadline) revert NotOpen();

        if (keccak256(abi.encodePacked(preimage)) != t.commitment) {
            t.attempts += 1;
            emit ProofRejected(taskId, msg.sender, keccak256(abi.encodePacked(preimage)), t.attempts);
            return;
        }
        t.state = State.Verified;
        emit TaskVerified(taskId, msg.sender, preimage);
    }

    /// @notice Anyone may mark a task expired once its deadline has passed —
    ///         the buyer's sats are already theirs (the VTXO was never spent),
    ///         this just records the outcome onchain.
    function expire(uint256 taskId) external {
        Task storage t = _task(taskId);
        if (t.state != State.Open) revert AlreadyTerminal();
        if (block.timestamp <= t.deadline) revert NotOpen();
        t.state = State.Expired;
        emit TaskExpired(taskId, t.buyer);
    }

    function payoutSats(uint256 taskId) external view returns (uint256 sellerSats, uint256 feeSats) {
        Task storage t = _task(taskId);
        feeSats = (uint256(t.amountSats) * t.feeBps) / 10_000;
        sellerSats = t.amountSats - feeSats;
    }

    function taskState(uint256 taskId) external view returns (State) {
        return _task(taskId).state;
    }

    function _task(uint256 taskId) private view returns (Task storage t) {
        if (_ownerless(taskId)) revert NoSuchTask();
        return tasks[taskId];
    }

    function _ownerless(uint256 taskId) private view returns (bool) {
        // task 0 is never issued; buyer==0 marks an absent task
        return taskId == 0 || tasks[taskId].buyer == address(0);
    }
}
