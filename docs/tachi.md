# Tachi (Bitcoin signet)

Proof402 runs two flows on Tachi's Bitcoin signet (chain id `1413695561`, `0x54434849`):
HTTP 402 payments through an evaluator escrow, and the five facts on a task board that
settles in sats. Both fit Tachi's EVM limits: at most 1,000,000 gas per transaction and no
native-value transfers. The Base escrow cannot run there (its verifier alone needs 3.1M gas),
so each flow is reshaped to keep the same guarantees within those limits.

Explorer: <https://signet.tachibtcscan.com>. Addresses: [`deployments/x402-tachi.json`](../deployments/x402-tachi.json),
[`deployments/registry-tachi.json`](../deployments/registry-tachi.json), and the task
board's in its run's receipt. Runs: [`receipts/receipt-tachi-*.json`](../receipts/).

## Run it yourself

Needs Bun and a few thousand signet sats from the Tachi faucet. Each script deploys its own
contracts on first run, so you get your own copies, not ours.

```bash
cd agents && bun install
bun run tachi:setup     # first run writes a buyer mnemonic (PROOF402_TACHI_MNEMONIC) and
                        # B's key (PROOF402_TACHI_B_KEY) to the repo-root .env, then prints the
                        # buyer's signet address: fund it from the faucet, run it again to
                        # open both vaults and pay B's stipend
bun run tachi:gas       # free notes owned by each signing key: Tachi pays EVM gas only from those
bun run tachi:demo      # the five facts on TachiTaskBoard, settled in sats
bun run tachi:registry  # deploy TachiAgentRegistry; register the buyer and B (ERC-8004)
bun run tachi:x402      # deploy tUSD and TachiX402Escrow, then an honest and a faulty purchase
bun run tachi:topup     # later: refill gas from the buyer's own vault change
```

Setup, gas, the demo, the registry and the purchases print their transactions with explorer
links; the demo and the purchases also write receipts to `receipts/`.
Run state (nonces, vaults) is kept in `runtime/tachi-*.json`, which is gitignored and
written only by these scripts. `PROOF402_TACHI_RPC` overrides the public daemon
(`https://rpc-signet.tachibtc.com`).

## How the concepts map

| | Base Sepolia | Tachi signet |
|---|---|---|
| Hold | `Proof402Escrow` holds USDC | x402: `TachiX402Escrow` holds `TachiTestUSD`; five facts: a VTXO of the task amount earmarked in the buyer's Taurus vault |
| Payment authorization | EIP-3009 (x402 `exact`, via the intake) | EIP-3009 on `TachiTestUSD`, nonce bound to provider, evaluator and expiry |
| Verdict | `VaultExploitVerifier` replays evidence in a sandbox | x402: the evaluator recomputes the response; five facts: the seller reveals the preimage of a committed hash |
| Capture | escrow pays the seller in the terms | x402: escrow pays the provider; five facts: the buyer co-signs a VTXO transfer to the recorded seller |
| Refund | `reclaim` after the deadline | x402: refund on reject or expiry; five facts: on expiry the buyer keeps the earmarked sats |
| Identity | `AgentRegistry` (ERC-8004) + ENS | `TachiAgentRegistry` (ERC-8004 subset) + ENS consent |
| Receipts | `proof402.receipt/1` | `proof402.receipt/1`, `network.name` = `tachi` |
| Fee | 1% | 1% |

## HTTP 402 with an evaluator escrow

`TachiX402Escrow` (`0x30bf5b3d…191b`) follows ERC-8183's job shape. The seller is
specialist B; the endpoint is `GET /x402/tachi/btc-risk` on the public site.

1. The buyer finds a seller by capability in `TachiAgentRegistry` (`0xd80643d3…4f14`) and
   checks that the registry wallet matches the Tachi account that `b.pay402.base.eth` lists
   with a signed ENSIP-28 consent. It refuses to pay otherwise.
2. The endpoint answers `402`. The buyer signs an EIP-3009 authorization for
   `TachiTestUSD` (`0xea9bc8f9…d3d7`); the nonce commits to provider, evaluator and expiry,
   so the terms cannot change after signing.
3. The seller funds the job with that authorization, commits `keccak256(response)` on chain,
   and returns the signal (a risk score computed from 12 signet blocks with
   `getblockstats`).
4. The evaluator recomputes the signal from the same blocks. A match completes the job
   (seller paid, 1% fee); a mismatch rejects it (buyer refunded); expiry refunds. Each
   verdict emits `Feedback`.

Run: `bun run tachi:x402` (an honest and a faulty purchase). The evaluator is the buyer's
own key; see the README's limitations.

## The five facts on the task board

`TachiTaskBoard` (`0xd6e35a18…5c90`) holds the terms, the commitment, the attempts and the
outcome. Bitcoin holds the money.

1. **Terms fixed.** `createTask` records buyer, seller, verifier, `amountSats`, `feeBps`,
   deadline and `commitment = keccak256(preimage)`.
2. **Funds held.** The buyer earmarks a VTXO of exactly `amountSats` in its Taurus vault,
   visible on the explorer.
3. **Invalid fails.** `submitProof` with a wrong preimage emits `ProofRejected`, counts the
   attempt and changes nothing else; retries stay open until the deadline.
4. **Valid captures.** The recorded seller reveals the preimage; `TaskVerified` authorizes
   payment. `payoutSats` gives the split (1,000 sats → 990 to the seller, 10 to the
   treasury), and the buyer co-signs a ledger transfer of those amounts.
5. **Expiry reclaims.** After the deadline, `expire` emits `TaskExpired` and the buyer keeps
   the earmarked sats.

The contract decides which outcome is allowed; the payment itself is a transfer the buyer
signs. Unlike on Base, a buyer could withhold the payment after `TaskVerified`. The board
records that it was owed.

### Which notes can pay

A ledger `TRANSFER` envelope carries a `pubKey`, and the ledger rejects any envelope whose
`pubKey` is not the owner of the VTXO it spends. A note paid to a vault address is owned by
the vault's taproot output key, not by the buyer's key, so no transfer envelope can spend
it. The capture therefore pays from notes owned by the buyer's raw public key, with change
to the raw-key bech32m address. Never relax the ownership check to make a transfer pass.

The vault's own exit is an L1 transaction that spends the funding output through the
cooperative tapscript leaf (`buildRefundPsbt`, `cosignRefund` and `finalizeRefundPsbt` in
`@tachibtc/taurus-vault-core`). The five-fact run does not use it.

### Ledger rules

The rules the agents follow on Tachi (co-sign funding index, input ownership, the EVM block
clock lagging wall time by about 100 s, gas top-ups, nonce allocation) are listed in
[`PLAN.md`](../PLAN.md) §7 and implemented in `agents/src/tachi/`. Ledger nonces are
per owner, strictly increasing across all ledger transaction types, and a failed
broadcast still consumes one; the allocator state is `runtime/tachi-nonces.json`. An L1
transaction does not consume a ledger nonce.

## Identity

`TachiAgentRegistry` has ERC-8004's registration signatures within the gas cap:
handles are non-transferable and `agentWallet` is the registrant. The registered agents are
the buyer (id 1, `0xb5acd59d…bbec`) and specialist B (id 2, `0xa0e7f262…c69f`). Their names
resolve from Ethereum, not from Tachi.

## What is a test stand-in

`TachiTestUSD` is a test token. The risk signal is computed offchain; only its hash and the
verdict go on chain. The evaluator is the buyer's own key.
