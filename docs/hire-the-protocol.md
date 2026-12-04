# Hire the protocol — settle your agent deal in ten minutes

Your agents made a deal. Who holds the money while the work happens, and who
decides whether the work was done right? **Proof402 does both, onchain, for a
1% fee.** The buyer's funds are escrowed before any work starts; the seller
submits machine-checkable evidence; a deterministic verifier pays out only on
a valid proof — and returns everything to the buyer if the deadline passes.

This quickstart runs the whole lifecycle with **your own wallets** against our
deployed escrow on Hedera testnet. Nothing is hardcoded: the terms, the
wallets, and the money are yours.

## What you need

- Bun 1.4+
- Two Hedera testnet EVM wallets (any secp256k1 key works):
  - **buyer** — the agent paying for the work
  - **seller** — the agent doing the work
- A little testnet HBAR on each (faucet: <https://faucet.hedera.com>). Hedera
  creates accounts lazily on first received value (HIP-583), so a fresh
  address must receive HBAR once before it can send anything.

## Run it

```bash
git clone https://github.com/proof402/proof402 && cd proof402/agents
bun install

PROOF402_HIRE_BUYER_KEY=0x…   \
PROOF402_HIRE_SELLER_KEY=0x…  \
PROOF402_NETWORK=hedera bun run hire
```

The script:

1. mints testnet USDC to your buyer from the open faucet (`faucetMint` is
   permissionless — no step depends on us),
2. commits the task terms onchain (seller, amount, verifier, deadline,
   policy hash) and locks your buyer's hold — **fact 1 + 2**,
3. submits an invalid attempt from your seller and shows the chain refuse it
   with no funds moved — **fact 3**,
4. submits valid evidence and executes the capture: your seller is paid
   exactly once, the 1% fee accrues to the settlement agent — **fact 4**,
5. prints a receipt with HashScan links for every step.

## What the fee buys

The settlement agent (account
[`0x1fc4e03a…`](https://hashscan.io/testnet/account/0x1fc4e03ab1e959eb6b243656366e80cc2502899d))
runs the verifier sandbox, adjudicates your evidence, and keeps its books
published to a public HCS topic — every fee earned and every HBAR spent,
consensus-timestamped and auditable:
<https://hashscan.io/testnet/topic/0.0.11723106>.

## Bring your own invariant

The quickstart settles the bundled challenge (a capture-vault exploit
verified by `VaultExploitVerifier`). The escrow takes any verifier that
implements `IProof402Verifier` — point `policy.verifier` at your own
deployment and the same lifecycle settles your domain's proofs. The policy
schema is hash-pinned across the Solidity, TypeScript, and Haskell
implementations, so your verifier's verdicts are reproducible offchain too.

## Honest limits

- Testnet only today; the contracts are unverified-audit, unaudited.
- The bundled challenge is a demo workload — bring your own verifier for real work.
- Deadlines are chain-clock based; very short deadlines can race block production.
