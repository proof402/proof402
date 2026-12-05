# Hire with your own wallets

A complete task with your own buyer and seller wallets, against the escrow deployed on
Hedera testnet. The buyer's funds are held before any work starts, the seller submits
evidence, and the verifier releases payment only for a valid proof; after the deadline the
buyer can take everything back. The fee is 1%. The terms, the wallets and the money in this
run are yours; no step needs the project's keys.

## What you need

- Bun 1.4 or later
- Two Hedera testnet EVM wallets (any secp256k1 key):
  - **buyer**, the agent paying for the work
  - **seller**, the agent doing the work
- Some testnet HBAR on each (faucet: <https://faucet.hedera.com>). Hedera creates an account
  when it first receives value (HIP-583), so a new address must receive HBAR once before it
  can send anything.

## Run it

```bash
git clone https://github.com/proof402/proof402 && cd proof402/agents
bun install

PROOF402_HIRE_BUYER_KEY=0x…   \
PROOF402_HIRE_SELLER_KEY=0x…  \
PROOF402_NETWORK=hedera bun run hire
```

The script:

1. mints testnet USDC to your buyer from the faucet (`faucetMint` has no access control),
2. commits the task terms on chain (seller, amount, verifier, deadline, policy hash) and
   holds the buyer's funds: **facts 1 and 2**,
3. submits an invalid attempt from your seller, which the chain refuses with no funds
   moved: **fact 3**,
4. submits valid evidence and captures: your seller is paid exactly once and the 1% fee
   goes to the settlement agent: **fact 4**,
5. prints a receipt with a HashScan link for every step.

## The settlement agent's books

The settlement agent (account
[`0x1fc4e03a…`](https://hashscan.io/testnet/account/0x1fc4e03ab1e959eb6b243656366e80cc2502899d))
deployed the escrow and the verifier (the verifier contract judges the evidence) and
collects the 1% fee as treasury. It publishes its books to a public HCS topic, every fee
earned and every HBAR spent, with consensus timestamps:
<https://hashscan.io/testnet/topic/0.0.11723106>.

## Your own verifier

This run settles the bundled challenge (a vault exploit checked by
`VaultExploitVerifier`). The escrow accepts any verifier that implements
`IProof402Verifier`: set `policy.verifier` to your own deployment and the same lifecycle
settles your proofs. The policy hash is identical in the Solidity, TypeScript and Haskell
implementations, so a verifier's inputs can be reproduced off chain.

## Limits

- Testnet only. The contracts are not audited.
- The bundled challenge is a test workload; real work needs its own verifier.
- Deadlines follow the chain clock; a very short deadline can race block production.
