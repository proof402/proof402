# Proof402 → Tachi Mapping

## Why this mapping matters

The Tachi hackathon bounty asks for: *"SDK for agent-to-agent and agent-to-service payments, Support for x402 / pay-per-request pattern, Native sats settlement on Tachi, Example app showing an agent paying for an API, model, data source, or service."*

Proof402 **is** the x402 extension that adds verification-gated capture. On Base Sepolia, the escrow holds USDC until a deterministic verifier accepts evidence. On Tachi, the same lifecycle holds **native sats** until a deterministic verifier accepts evidence. The contracts, the state machine, the evidence format, and the receipts are identical — only the settlement asset changes.

## Lifecycle correspondence

| x402 / Tachi concept | Proof402 on Base Sepolia | Proof402 on Tachi (equivalent) |
|---|---|---|
| 402 Payment Required | buyer `createTask()` → funds held | buyer `createTask()` → sats held |
| Payment authorization | EIP-3009 signed transfer (x402) | Tachi native sats authorization |
| Facilitator verify + settle | `submitEvidence()` → verifier → `capture` | identical — same Solidity, same state machine |
| Refund on failure | buyer `reclaim()` after deadline | identical |
| Agent identity | `buyer.pay402.base.eth` (ENS) | `buyer.p402.tachi` (Tachi naming) |
| Evidence receipts | `proof402.receipt/1` JSON | identical schema, `chain_id` = Tachi |
| Reputation | raw signals (attempts, wins, unique buyers) | identical — no trust scores |

## Contract-level mapping

Every contract in `contracts/src/` is chain-agnostic Solidity (^0.8.28, no chain-specific dependencies):

| Contract | Base Sepolia address | Tachi deployment note |
|---|---|---|
| `Proof402Escrow` | `0xa089f3b4…` | deploy as-is; constructor takes `(IERC20 token, address treasury)` — pass Tachi's sats-wrapper ERC-20 |
| `VaultExploitVerifier` | `0x984cf504…` | deploy as-is; adjudication logic is pure EVM |
| `ChallengeVaultFactory` | `0x270a0b95…` | deploy as-is |
| `ChallengeVault` (template) | `0x8266b9de…` | deploy as-is |
| `ChallengeCoin` (sandbox) | `0xa52b46d3…` | deploy as-is |

## What changes on Tachi

1. **Settlement asset**: native sats (BTC) instead of USDC. The escrow's `token` parameter accepts any IERC-20; Tachi's sats-wrapper satisfies this.
2. **Gas**: paid in sats (sub-cent on Tachi vs ~0.001 ETH on Base).
3. **Agent naming**: ENS subnames → Tachi-native naming (same pattern: one parent, subnames for agents).
4. **Policy hash chain_id field**: changes from `84532` (Base Sepolia) to Tachi's chain ID — the Haskell compiler injects it automatically.

## What does NOT change

- The state machine: `Open → Captured | Reclaimed | Voided` — exactly once.
- The policy hash encoding: 10 words, `keccak256(abi.encode(Policy))` — same in Solidity, TypeScript, and Haskell.
- The verification: fresh sandbox per attempt, gas-bounded, invariant-checked.
- The receipts: `proof402.receipt/1` schema with chain_id field.
- The ENS namespace pattern: one parent name, subnames for the agents.

## ERC-8004 alignment

ERC-8004 (on-chain identity for AI agents) complements both x402 and Proof402:

| ERC-8004 answers | Proof402 answers |
|---|---|
| "Who is this agent?" (identity) | "Did this agent earn the payment?" (verification) |
| "What's their history?" (reputation) | "What evidence proved it?" (receipts) |
| On-chain NFT with metadata | On-chain policy hash with on-chain adjudication |

On Tachi, the Proof402 evidence receipts serve as the verification layer that ERC-8004's identity layer points to — the receipt proves the agent did the work, the ERC-8004 NFT carries the reputation from that receipt.

## Deployment path

```bash
# 1. Point Foundry at Tachi's EVM RPC
export TACHI_RPC_URL=<tachi-testnet-rpc>

# 2. Deploy the same contracts (they're chain-agnostic)
forge create src/Proof402Escrow.sol:Proof402Escrow \
  --rpc-url $TACHI_RPC_URL \
  --constructor-args <sats-wrapper-address> <treasury>

# 3. Run the same agents
PROOF402_NETWORK=tachi bun run demo

# 4. Same five facts, same receipts, different chain
```

The golden policy hash changes only in the `chain_id` field — every other commitment byte is identical.
