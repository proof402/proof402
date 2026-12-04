// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

interface IEIP3009Token {
    function transferWithAuthorization(
        address from,
        address to,
        uint256 value,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external;
    function transfer(address to, uint256 value) external returns (bool);
}

/**
 * @title TachiX402Escrow — x402 payments on Tachi held for a designated evaluator
 * @notice ERC-8183-inspired job escrow: client funds, provider submits a
 *         deliverable commitment, a designated evaluator completes (provider
 *         paid, fee to treasury) or rejects (client refunded); after expiry
 *         anyone can refund an unfinished job to the client.
 *
 *         Funding is a standard x402 `exact` payment: an EIP-3009
 *         TransferWithAuthorization from the client to this contract. The job
 *         terms are bound to the client's signature through the authorization
 *         nonce, which must equal
 *             keccak256(abi.encode(this, provider, evaluator, expiry, salt)),
 *         so whoever submits the authorization cannot choose a different
 *         provider, evaluator or deadline (e.g. make itself the evaluator).
 *
 *         Every verdict also emits `Feedback` (score 100 on completion, 0 on
 *         rejection) keyed by the provider — the job's reputation record.
 */
contract TachiX402Escrow {
    enum State {
        None,
        Funded,
        Submitted,
        Completed,
        Rejected,
        Expired
    }

    struct Job {
        address client;
        address provider;
        address evaluator;
        uint64 expiry;
        State state;
        uint128 amount;
        bytes32 deliverable;
    }

    IEIP3009Token public immutable token;
    address public immutable treasury;
    uint16 public immutable feeBps;

    uint256 public nextJobId = 1;
    mapping(uint256 => Job) private _jobs;

    event JobFunded(uint256 indexed jobId, address indexed client, address indexed provider, address evaluator, uint256 amount, uint256 expiry);
    event JobSubmitted(uint256 indexed jobId, bytes32 deliverable);
    /// @notice Terminal outcome: Completed (toProvider + fee), Rejected or Expired (toClient).
    event Settled(uint256 indexed jobId, State state, uint256 toProvider, uint256 fee, uint256 toClient);
    event Feedback(uint256 indexed jobId, address indexed provider, address indexed evaluator, uint8 score, bytes32 reason);

    error TermsMismatch();
    error BadTerms();
    error NotProvider();
    error NotEvaluator();
    error WrongState();
    error Expired();
    error NotExpired();

    constructor(IEIP3009Token token_, address treasury_, uint16 feeBps_) {
        token = token_;
        treasury = treasury_;
        feeBps = feeBps_;
    }

    function termsNonce(address provider, address evaluator, uint64 expiry, bytes32 salt) public view returns (bytes32) {
        return keccak256(abi.encode(address(this), provider, evaluator, expiry, salt));
    }

    /// @notice The x402 `exact` payload (EIP-3009 authorization to this contract).
    struct Authorization {
        address from;
        uint256 value;
        uint256 validAfter;
        uint256 validBefore;
        bytes32 nonce;
        uint8 v;
        bytes32 r;
        bytes32 s;
    }

    /// @notice What the client agreed to; hashed into the authorization nonce.
    struct Terms {
        address provider;
        address evaluator;
        uint64 expiry;
        bytes32 salt;
    }

    function fund(Authorization calldata a, Terms calldata t) external returns (uint256 jobId) {
        if (a.nonce != termsNonce(t.provider, t.evaluator, t.expiry, t.salt)) revert TermsMismatch();
        if (t.provider == address(0) || t.evaluator == address(0) || t.evaluator == t.provider || a.from == t.provider) {
            revert BadTerms();
        }
        if (t.expiry <= block.timestamp || a.value == 0 || a.value > type(uint128).max) revert BadTerms();

        // `token` is the immutable TachiTestUSD (exact-amount EIP-3009), so no balance-delta check
        token.transferWithAuthorization(a.from, address(this), a.value, a.validAfter, a.validBefore, a.nonce, a.v, a.r, a.s);

        jobId = nextJobId++;
        _jobs[jobId] = Job({
            client: a.from,
            provider: t.provider,
            evaluator: t.evaluator,
            expiry: t.expiry,
            state: State.Funded,
            amount: uint128(a.value),
            deliverable: bytes32(0)
        });
        emit JobFunded(jobId, a.from, t.provider, t.evaluator, a.value, t.expiry);
    }

    /// @notice Provider commits to what it delivered (e.g. keccak256 of the HTTP response body).
    function submit(uint256 jobId, bytes32 deliverable) external {
        Job storage j = _jobs[jobId];
        if (msg.sender != j.provider) revert NotProvider();
        if (j.state != State.Funded) revert WrongState();
        if (block.timestamp >= j.expiry) revert Expired();
        j.deliverable = deliverable;
        j.state = State.Submitted;
        emit JobSubmitted(jobId, deliverable);
    }

    function complete(uint256 jobId, bytes32 reason) external {
        Job storage j = _jobs[jobId];
        if (msg.sender != j.evaluator) revert NotEvaluator();
        if (j.state != State.Submitted) revert WrongState();
        if (block.timestamp >= j.expiry) revert Expired();
        j.state = State.Completed;
        uint256 fee = (uint256(j.amount) * feeBps) / 10_000;
        uint256 payout = j.amount - fee;
        token.transfer(j.provider, payout);
        if (fee > 0) token.transfer(treasury, fee);
        emit Settled(jobId, State.Completed, payout, fee, 0);
        emit Feedback(jobId, j.provider, msg.sender, 100, reason);
    }

    function reject(uint256 jobId, bytes32 reason) external {
        Job storage j = _jobs[jobId];
        if (msg.sender != j.evaluator) revert NotEvaluator();
        if (j.state != State.Funded && j.state != State.Submitted) revert WrongState();
        _refund(jobId, j, State.Rejected);
        emit Feedback(jobId, j.provider, msg.sender, 0, reason);
    }

    function claimRefund(uint256 jobId) external {
        Job storage j = _jobs[jobId];
        if (j.state != State.Funded && j.state != State.Submitted) revert WrongState();
        if (block.timestamp < j.expiry) revert NotExpired();
        _refund(jobId, j, State.Expired);
    }

    function _refund(uint256 jobId, Job storage j, State to) private {
        j.state = to;
        token.transfer(j.client, j.amount);
        emit Settled(jobId, to, 0, 0, j.amount);
    }

    function jobState(uint256 jobId) external view returns (State) {
        return _jobs[jobId].state;
    }

    function jobDeliverable(uint256 jobId) external view returns (bytes32) {
        return _jobs[jobId].deliverable;
    }
}
