// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Proof402Types} from "./Proof402Types.sol";
import {Proof402Escrow} from "./Proof402Escrow.sol";
import {IERC20} from "./IERC20.sol";
import {ReentrancyGuard} from "./ReentrancyGuard.sol";

/// @notice The EIP-3009 surface of Circle's FiatToken (USDC) used here.
interface IEIP3009 is IERC20 {
    function DOMAIN_SEPARATOR() external view returns (bytes32);
    function authorizationState(address authorizer, bytes32 nonce) external view returns (bool);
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
}

/// @title Proof402X402Intake — standard x402 `exact` payments in, Proof402 holds out.
/// @notice A stock x402 client pays an `exact` requirement by signing an EIP-3009
///         TransferWithAuthorization to `payTo`. Pointing `payTo` at this contract
///         turns that ordinary signature into a verification-gated escrow hold:
///
///           hold()   pulls the authorized USDC and opens a Proof402 task whose
///                    terms are fixed in this contract's immutables (seller,
///                    verifier, target, invariant, hold window). The payer
///                    signed `to = this`, so the terms are public before signing.
///           capture  happens in the escrow as usual: only a proof the verifier
///                    accepts pays the seller, exactly once.
///           refund() after the deadline returns the full hold to the payer — this
///                    contract is the escrow buyer of record and forwards the
///                    refund, whether it reclaims itself or a keeper already did.
///
///         The escrow is unchanged: this contract is just another buyer.
///
/// @dev    Only the holder of the signature can submit it. On Base the sequencer
///         mempool is private, and in x402 the signature travels only to the
///         resource server, so a third party executing the authorization directly
///         on the token (which would leave the funds here without a hold) needs
///         the signature leaked; `hold` refuses a consumed authorization rather
///         than guess where its funds went.
contract Proof402X402Intake is ReentrancyGuard {
    bytes32 public constant TRANSFER_WITH_AUTHORIZATION_TYPEHASH = keccak256(
        "TransferWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)"
    );

    IEIP3009 public immutable token;
    Proof402Escrow public immutable escrow;
    address public immutable seller;
    address public immutable verifier;
    address public immutable target;
    bytes32 public immutable invariantId;
    uint256 public immutable price;
    uint64 public immutable holdSeconds;

    struct Hold {
        address payer;
        uint96 amount; // USDC 6 dp: uint96 is ample
        bool refunded;
    }

    mapping(uint256 => Hold) public holds; // escrow taskId → payer
    mapping(bytes32 => uint256) public taskOfAuthorization; // keccak(from, nonce) → taskId

    event Held(uint256 indexed taskId, address indexed payer, bytes32 indexed nonce, uint256 amount, uint64 deadline);
    event Refunded(uint256 indexed taskId, address indexed payer, uint256 amount);

    constructor(
        IEIP3009 token_,
        Proof402Escrow escrow_,
        address seller_,
        address verifier_,
        address target_,
        bytes32 invariantId_,
        uint256 price_,
        uint64 holdSeconds_
    ) {
        require(seller_ != address(0) && verifier_ != address(0) && target_ != address(0), "intake: zero address");
        require(price_ > 0 && holdSeconds_ > 0, "intake: zero terms");
        require(address(escrow_.token()) == address(token_), "intake: token mismatch");
        token = token_;
        escrow = escrow_;
        seller = seller_;
        verifier = verifier_;
        target = target_;
        invariantId = invariantId_;
        price = price_;
        holdSeconds = holdSeconds_;
        require(token_.approve(address(escrow_), type(uint256).max), "intake: approve failed");
    }

    /// @notice Turn a signed x402 `exact` authorization into a Proof402 hold.
    /// @return taskId the escrow task the payment now sits in.
    function hold(
        address from,
        uint256 value,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external nonReentrant returns (uint256 taskId) {
        require(value >= price, "intake: below price");
        require(value <= type(uint96).max, "intake: amount too large");
        bytes32 key = keccak256(abi.encode(from, nonce));
        require(taskOfAuthorization[key] == 0, "intake: already held");
        require(!token.authorizationState(from, nonce), "intake: authorization consumed");

        uint256 before = token.balanceOf(address(this));
        // the token checks the signature: it must authorize from → this for value
        token.transferWithAuthorization(from, address(this), value, validAfter, validBefore, nonce, v, r, s);
        require(token.balanceOf(address(this)) - before == value, "intake: transfer mismatch");

        uint64 deadline = uint64(block.timestamp) + holdSeconds;
        Proof402Types.Policy memory p = Proof402Types.Policy({
            version: 1,
            chainId: uint64(block.chainid),
            buyer: address(this),
            seller: seller,
            verifier: verifier,
            target: target,
            invariantId: invariantId,
            maxAmount: value,
            deadline: deadline,
            salt: uint256(key)
        });
        taskId = escrow.createTask(p);
        taskOfAuthorization[key] = taskId;
        holds[taskId] = Hold({payer: from, amount: uint96(value), refunded: false});
        emit Held(taskId, from, nonce, value, deadline);
    }

    /// @notice After the deadline, return an uncaptured hold to its payer.
    ///         Callable by anyone; funds only ever go to the recorded payer.
    function refund(uint256 taskId) external nonReentrant {
        Hold storage h = holds[taskId];
        require(h.payer != address(0), "intake: unknown task");
        require(!h.refunded, "intake: already refunded");
        if (escrow.taskState(taskId) == Proof402Types.TaskState.Open) escrow.reclaim(taskId);
        require(escrow.taskState(taskId) == Proof402Types.TaskState.Reclaimed, "intake: not reclaimed");
        h.refunded = true;
        require(token.transfer(h.payer, h.amount), "intake: refund failed");
        emit Refunded(taskId, h.payer, h.amount);
    }
}
