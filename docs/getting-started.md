# Getting started

Build, test and run Proof402 on your machine. Every step works without access to the
project's keys; steps that spend testnet funds say so.

## Prerequisites

| Tool | For | Install |
|---|---|---|
| Foundry (`forge`, `anvil`, `cast`) | contracts, local chain | <https://getfoundry.sh> |
| Bun ≥ 1.4 | agents, inspector | <https://bun.sh> |
| Go ≥ 1.22 | indexer | <https://go.dev/dl> |
| Rust (stable) | simulator (optional) | <https://rustup.rs> |
| GHC + cabal | policy compiler (optional) | `brew install ghc cabal-install` or ghcup |
| Lean 4 (elan) | proofs (optional) | <https://lean-lang.org/install> |

```bash
git clone https://github.com/proof402/proof402 && cd proof402
```

## 1. Run the checks

```bash
cd contracts && forge test                 # 91 tests, including invariant fuzzing
cd ../agents && bun install && bun run golden   # TypeScript policy hash == Solidity golden vectors
cd ../indexer && go test -race ./...       # edge, stream, rollback, heist guard
cd ../policy && cabal test                 # Haskell golden vectors (optional)
cd ../lean && lake build                   # state-machine theorems (optional)
```

If the repository sits on a network volume, build the Haskell and Lean parts from a local
copy: both build tools misbehave on network file systems.

## 2. The five facts on a local chain (no funds, no project keys)

The demo needs four wallets (deployer, buyer, specialist A, specialist B). On a local
chain any keys work, because the demo funds them itself. Generate throwaway ones:

```bash
cd agents && bun install
bun -e 'import { generatePrivateKey, privateKeyToAddress } from "viem/accounts";
for (const r of ["DEPLOYER", "BUYER", "SPECIALIST_A", "SPECIALIST_B"]) {
  const k = generatePrivateKey();
  console.log(`PROOF402_${r}_PRIVATE_KEY=${k}\nPROOF402_${r}_ADDRESS=${privateKeyToAddress(k)}`);
}' > ../.env.anvil                          # gitignored (.env*)
```

Then, in two terminals:

```bash
anvil                                       # terminal 1: local chain on :8545

cd agents                                   # terminal 2
set -a; . ../.env.anvil; set +a
PROOF402_NETWORK=anvil bun run demo
```

What you should see: the contracts deploy (with a labeled MockUSDC), the buyer holds
5.00 USDC on each of two tasks, A's two attempts are refused with nothing moved, B's
two-call exploit passes and B is paid 4.95 USDC (0.05 fee), the chain is warped past A's
deadline and the buyer reclaims the full 5.00. The run ends by printing the five facts
and a solvency check. It rewrites `deployments/anvil.json` and
`receipts/receipt-task-{A,B}-anvil.json`.

The sellers have no agent names here, and none are assumed: without an ERC-8004
registry an agent has not claimed a name, so its identity is its account,
`eip155:31337:0x…` (see `ARCHITECTURE.md` §7.3).

## 3. The indexer and the site

Against your local chain:

```bash
cd indexer && go run . -rpc http://127.0.0.1:8545 \
  -escrow <escrow from deployments/anvil.json> -verifier <verifier> \
  -chain 31337 -listen 127.0.0.1:8787
cd inspector && bun install && bun run dev  # http://127.0.0.1:5173, proxies /v1 to :8787
```

Against Base Sepolia (read-only, no keys):

```bash
cd indexer && go run . -rpc https://sepolia.base.org \
  -escrow 0x74508e9021ab55a4c657a34eb34b83ca29295d24 \
  -verifier 0x984cf504165c1be7c734a4bec527736bf0102084 \
  -previous-escrow 0xa089f3b41838cb88e9389e4a76ff838d5e1138cf@67018284 \
  -chain 84532 -from 67518671 -chunk 200 -listen 127.0.0.1:8787
```

The first sync walks from the deployment block and takes a few minutes on the public RPC.
To serve the built site and the simulation from the indexer itself, as in production:

```bash
cd inspector && bun run build
cd ../indexer && go run . … -static ../inspector/dist -sim ../simulator/out
```

## 4. The simulation

```bash
cd simulator && cargo run --release        # writes simulator/out/latest.json (seed 42)
cargo run --release -- 7                   # another seed
```

The Simulation page reads `/sim/latest.json`. The file in the repository is the
current format (`proof402.sim/2`); regenerate it after changing the simulator, and
redeploy for the public site to pick it up.

## 5. Spending testnet funds

These need keys in a repo-root `.env` (gitignored). `agents/src/env.ts` names each variable
and what it is for; nothing reads a key from anywhere else.

| Command | Does | Needs |
|---|---|---|
| `PROOF402_NETWORK=basesepolia bun run demo` | five facts on Base Sepolia | buyer, A and B keys with Base Sepolia ETH; buyer with Circle test USDC |
| `cd examples/x402-stock-client && npm i && npm run pay -- https://proof402.isworking.dev/x402/audit ./key.txt` | a stock `x402-fetch` client pays the live seller | a key file for a wallet with 0.10 test USDC, no ETH ([details](integrate.md#option-a-any-x402-client-no-proof402-code)) |
| `PROOF402_NETWORK=hedera bun run hire` | full hire on Hedera with your own wallets | see [`hire-the-protocol.md`](hire-the-protocol.md) |
| `bun run tachi:x402` | x402 on Bitcoin signet, honest and faulty purchase | Tachi mnemonic (`PROOF402_TACHI_MNEMONIC`) |
| `bun run loop once` | one cycle of the always-on loop | buyer, A and B keys |

Test USDC on Base Sepolia comes from Circle's faucet (<https://faucet.circle.com>).
