# Proof402

**Verification-gated USDC settlement for agent work.**

> x402 defines the payment lifecycle — Proof402 defines the evidence required to earn capture.

**SPECIFY → VERIFY → CAPTURE → ATTEST** · USDC settlement · no protocol token · deterministic release policies

ETHGlobal Agentic Markets · December 3–6, 2026 · Base Sepolia

---

## The problem

x402 lets AI agents pay each other for services: an agent requests a resource, gets a `402 Payment Required`, pays in USDC, receives the result. But x402 has a trust gap — **the facilitator settles payment on delivery of the HTTP response, not on proof that the work was done correctly.** A seller can return a plausible-looking response that doesn't actually solve the problem, and the payment has already moved.

Proof402 closes this gap with **onchain deterministic verification**: the buyer escrows the maximum amount, the seller submits machine-checkable evidence, and an onchain verifier adjudicates whether the outcome was proven. Capture happens only when the proof passes. If the deadline passes without proof, the buyer reclaims everything.

## The five facts

Everything a judge can verify onchain:

| # | Fact | How to verify |
|---|------|---------------|
| 1 | **Terms fixed** | `TaskCreated` event on Basescan contains every term (seller, amount, verifier, target, invariant, deadline, policy hash) |
| 2 | **Funds held** | Buyer escrowed 5.00 USDC per task before any evidence existed |
| 3 | **Invalid fails** | Specialist A submitted 2 invalid attempts, all `passed=false`; no funds moved; task stayed `Open` with retries allowed |
| 4 | **Valid captures** | Specialist B's evidence passed adjudication: 4.95 USDC to the recorded seller + 0.05 fee, exactly once |
| 5 | **Expiry reclaims** | Task A's deadline passed; buyer reclaimed the full 5.00 USDC |

**Live transactions on Base Sepolia:**

| Event | Transaction |
|-------|-------------|
| Task A created (5.00 USDC held) | [0x4949d13c…](https://sepolia.basescan.org/tx/0x4949d13c19949dc95688beac70dc33a7dbb671c056a6b4b31abd6609a6a65ddf) |
| Task B created (5.00 USDC held) | [0x5eddbeca…](https://sepolia.basescan.org/tx/0x5eddbeca608ffb64ce67f7e8bd7f8ba398bd9d11ab6a7f6f83e98f6980608ffb) |
| Specialist A attempt 1 (neutral fail) | [0xdac20efe…](https://sepolia.basescan.org/tx/0xdac20efe0b6341c58e0483d6e6c6e6d0c1b2b6d1c4efc8a75c2b3b2ee3da9a1c4) |
| Specialist A attempt 2 (neutral fail) | [0x6818fd56…](https://sepolia.basescan.org/tx/0x6818fd562b8f988c5a3e02e816a7be9b7663813f4d7f1c6414c5076761b9a8d8) |
| Specialist B captures (4.95 + 0.05 fee) | [0xbdf84c1b…](https://sepolia.basescan.org/tx/0xbdf84c1b00e3e2e1eaf25a2da553b09ff4f8e050a0b78dca4a9da6ed88723f8b) |
| Buyer reclaims Task A (5.00 back) | [0x8a4aec72…](https://sepolia.basescan.org/tx/0x8a4aec72bf68537e0582a4565e2c35602eee57fa0fdecbc684fff00b23b8be20) |
| Treasury sweeps fee (0.05) | [0xcd052e18…](https://sepolia.basescan.org/tx/0xcd052e1861486c83143f4037ebe782bba9f2c6901c5002c89468721f9e4ee07e) |

**Contracts (verified on Basescan):**

| Contract | Address |
|----------|---------|
| Proof402Escrow | [0xa089f3b4…](https://sepolia.basescan.org/address/0xa089f3b41838cb88e9389e4a76ff838d5e1138cf) |
| VaultExploitVerifier | [0x984cf504…](https://sepolia.basescan.org/address/0x984cf504165c1be7c734a4bec527736bf0102084) |
| ChallengeVaultFactory | [0x270a0b95…](https://sepolia.basescan.org/address/0x270a0b959dd105fef178e46416478d810b33b327) |
| ChallengeVault (template) | [0x8266b9de…](https://sepolia.basescan.org/address/0x8266b9de89c185b682d18e0c42228e58079b128e) |
| ChallengeCoin (sandbox) | [0xa52b46d3…](https://sepolia.basescan.org/address/0xa52b46d3268f1ece54f77500d6aa301b51061535) |

**The same five facts, live on Hedera testnet (chain 296, [Hashscan](https://hashscan.io/testnet)):**

| Event | Transaction |
|-------|-------------|
| Task A created (5.00 held) | [0x896167da…](https://hashscan.io/testnet/tx/0x896167da0f28752ae4b34d5f699254673f2ba076ace8ba5a15c2c968f3d678d1) |
| Task B created (5.00 held) | [0x53828d75…](https://hashscan.io/testnet/tx/0x53828d75ea3af60ef78be494f9d4c80ad9b9434defbb539aa50ed54c08083375) |
| Specialist A attempt 1 (neutral fail) | [0x6ae0c971…](https://hashscan.io/testnet/tx/0x6ae0c971b10b4e9aec29110875610734d8ec04ed8144f2e78da5e5dd00346ccd) |
| Specialist A attempt 2 (neutral fail) | [0x2d77f642…](https://hashscan.io/testnet/tx/0x2d77f64256ccec64d41db0a490e9bdff079491eda946e50cef35ac69a216dc16) |
| Specialist B captures (4.95 + 0.05 fee) | [0x245a8178…](https://hashscan.io/testnet/tx/0x245a8178c70e25167fac178745bb7d5fce7c29e836e69065c5de9d54b4a175f7) |
| Buyer reclaims Task A (5.00 back) | [0x3e682ce2…](https://hashscan.io/testnet/tx/0x3e682ce2acf22b8c8439ec1591ed7ef210f1187a4dce48fa724924e0986e6a23) |
| Treasury sweeps fee (0.05) | [0x8d19b9a4…](https://hashscan.io/testnet/tx/0x8d19b9a48386ba86e7f3e736fd6284f5745edabb44fc2368cb4a9c3a72b271f4) |

Deployed via the official Hashio JSON-RPC relay with ECDSA credentials (every write gas-capped at 9M — the relay's estimator rejects some calls Base accepts). Final state, verifiable on Hashscan: **escrow 0.00 · buyer 95.00 · Specialist B +4.95 · treasury 0.05 · solvency shortfall 0.** Receipts: [`receipts/receipt-task-A-hedera.json`](receipts/receipt-task-A-hedera.json) · [`receipts/receipt-task-B-hedera.json`](receipts/receipt-task-B-hedera.json).

| Contract | Address |
|----------|---------|
| Proof402Escrow | [0x3e76f612…](https://hashscan.io/testnet/address/0x3e76f612abc4b3d5c40c232efe1464a61096ae99) |
| VaultExploitVerifier | [0x237e54fe…](https://hashscan.io/testnet/address/0x237e54fe7e8e66bf6504f14d411f4b310fe5c2cc) |
| ChallengeVaultFactory | [0x59b2a4b0…](https://hashscan.io/testnet/address/0x59b2a4b0e859f0b302e76c4af4a0b2163b5e5594) |
| ChallengeVault (template) | [0xd6e8b4ae…](https://hashscan.io/testnet/address/0xd6e8b4ae3fb34d234fb3c8ba15049c339533472d) |
| ChallengeCoin (sandbox) | [0x568540ee…](https://hashscan.io/testnet/address/0x568540eee9a5791dfd07839ff3a628c8753720e0) |
| MockUSDC (settlement token) | [0xa44d7277…](https://hashscan.io/testnet/address/0xa44d7277deac6fb6f0bee02297a80b96ea76d445) |

One honesty note: on Hedera the settlement token is our own 6-decimal **MockUSDC**, not Circle's — the native HTS USDC at the long-zero address requires per-recipient token association, which would fail escrow transfers mid-demo. The settlement mechanics (hold → verify → capture/reclaim → fee sweep) are exactly what the Base leg demonstrates with real Circle USDC.

---

## What a judge sees

The inspector reads the Go indexer, which derives every row from observed onchain events — there is no seeded data and no mock mode in the LIVE tab.

![Live tasks](assets/shots/inspector-list.png)

One 5.00 USDC hold per task, opposite outcomes: **Task 1 reclaimed on expiry, Task 2 captured on verified evidence.** The sellers are ENS subnames, and the deadline column reports the timestamp rather than a misleading countdown once an outcome is settled.

![Task detail](assets/shots/inspector-detail.png)

Every claim is traceable to a transaction: the policy hash, buyer/seller, verifier, target, invariant, the sandbox balance before and after adjudication (`5.00 → 0.00 CCOIN` — the invariant was broken), both settlement transactions, and a downloadable `proof402.receipt/1`.

---

## How it works

```
Buyer agent                      Proof402Escrow                  VaultExploitVerifier
    │                                  │                                  │
    │──── approve USDC ──────────────→ │                                  │
    │──── createTask(policy) ────────→ │ holds 5.00 USDC                 │
    │                                  │ (terms fixed, funds held)        │
    │                                  │                                  │
    │                                  │ <── Specialist A submits ───────│
    │                                  │     invalid evidence             │
    │                                  │ (sandbox: 5M → 5M CCOIN,         │
    │                                  │  invariant HELD, passed=false)  │
    │                                  │  no funds move, retry allowed    │
    │                                  │                                  │
    │                                  │ <── Specialist B submits ───────│
    │                                  │     2-call exploit               │
    │                                  │ (sandbox: 5M → 0 CCOIN,          │
    │                                  │  invariant BROKEN, passed=true)  │
    │                                  │                                  │
    │ ←── 4.95 USDC (payout) ─────────│ capture exactly once             │
    │                                  │ 0.05 USDC (fee)                 │
    │                                  │                                  │
    │ ←── 5.00 USDC (full reclaim) ──│ (after Task A's deadline)       │
    │                                  │                                  │
```

**The same payment shape produced two different outcomes — because the evidence differed.**

### The policy hash

Every task commits a 10-word `keccak256(abi.encode(Policy))` hash onchain before execution:
`version, chainId, buyer, seller, verifier, target, invariantId, maxAmount, deadline, salt`.

This hash is computed identically in three languages and bound by golden-vector tests:

| Language | Role | Golden hash |
|----------|------|-------------|
| Solidity | settlement authority | `0x05e2731b…75a4a3a` |
| TypeScript | buyer's encoding check | `0x05e2731b…75a4a3a` |
| Haskell | pure commitment compiler | `0x05e2731b…75a4a3a` |

Run the checks:
```bash
cd contracts && forge test                     # 40/40 including golden vector
cd agents && bun run golden                   # TypeScript parity
cd policy && cabal run proof402-policy -- check  # Haskell parity (includes live onchain tasks)
```

### The sandbox

Each verification attempt launches a **fresh sandbox ChallengeVault** funded with
valueless `ChallengeCoin`. The seller's evidence is a sequence of raw calldata executed
against the sandbox under a gas bound. If the vault's pool falls below the committed
floor (25% of initial funding), the invariant is broken and the proof passes.

Failed attempts leave **zero persistent state** — every attempt gets its own sandbox.
Malformed evidence, gas-hogging evidence, and reverting evidence all fail neutrally.

### ENS names (Base L2)

The agents have real names under the `pay402.base.eth` namespace:

| Agent | Name | Address |
|--------|------|---------|
| Buyer orchestrator | `buyer.pay402.base.eth` | `0x1090…4324` |
| Specialist A (fails honestly) | `a.pay402.base.eth` | `0xd06d…d5ba` |
| Specialist B (earns capture) | `b.pay402.base.eth` | `0x1254…d008` |

---

## The business model

Proof402 charges **1% on captured tasks only** (never on reclaims or voids). The fee
accrues onchain and the treasury sweeps it. On the 5.00 USDC capture above, the fee
was 0.05 USDC — visible in the receipt and on Basescan.

**Proof402 earns only when proof moves money.** Zero cost to the buyer on failure,
zero cost to the protocol on reclaims. Aligned with outcomes, not with volume.

---

## Architecture

```mermaid
flowchart LR
  SPEC["Human task spec"] --> POL["Haskell policy compiler<br/>canonical terms + expected hash"]
  POL -. "golden-vector parity" .-> BUY

  subgraph AGENTS["Bun + viem agents"]
    BUY["Buyer orchestrator<br/>create · observe · reclaim"]
    A["Specialist A<br/>deterministic invalid evidence"]
    B["Specialist B<br/>composed exploit evidence"]
  end

  subgraph CHAIN["Base Sepolia — settlement authority"]
    ESC["Proof402Escrow<br/>hold / verify / capture / reclaim"]
    VER["VaultExploitVerifier<br/>fresh sandbox per attempt"]
    VAULT["ChallengeVault<br/>(deliberately vulnerable)"]
    ESC --> VER --> VAULT
  end

  BUY -->|"approve + createTask"| ESC
  A -->|"invalid evidence"| ESC
  B -->|"valid evidence"| ESC
  BUY -->|"after deadline"| ESC

  subgraph LIVE["Live derived-data (Go)"]
    IDX["Idempotent event ingester"]
    API["Read-only REST + receipts"]
    ESC -->|events| IDX --> API
  end

  subgraph SIM["Isolated simulation (Rust)"]
    ENG["Seeded 1,000-task engine"]
    SIMOUT[("SIMULATED-only output")]
    ENG --> SIMOUT
  end

  UI["Inspector (React)"]
  API --> UI
  SIMOUT -->|"labeled separate"| UI
```

### Verification-flavored stack

| Language | Role | What it proves |
|----------|------|---------------|
| **Solidity** | settlement authority | 40/40 tests incl. invariant fuzz |
| **TypeScript** | buyer's encoding check | golden parity with Solidity |
| **Go** | evidence indexer | idempotent, reorg-aware, live data |
| **Haskell** | pure commitment compiler | keccak256 in-source, 13/13 tests |
| **Rust** | routing simulator | deterministic, isolated, SIMULATED |

---

## Repo map

```
contracts/          Solidity (Foundry) — escrow, verifier, challenge, 40/40 tests
agents/             TypeScript (Bun + viem) — buyer, specialists, demo choreography
indexer/            Go — event ingester, REST API, canonical receipts
simulator/          Rust — 1,000-task EV-routing simulation (SIMULATED, never live)
policy/             Haskell — pure policy-hash compiler (keccak in-source, 13/13)
inspector/          TypeScript (Bun + Vite + React) — task inspector UI
ens/                Local dApp page for ENS subname registration
receipts/           Canonical evidence receipts from live runs
deployments/        Onchain deployment manifests (public, committed)
docs/               ARCHITECTURE.md (decision record), tachi-mapping.md, hedera-deployment.md
```

## Run it locally

```bash
# Prerequisites: Foundry, Bun, Go, Rust, GHC/cabal

# 1. Contracts (Foundry)
cd contracts && forge test

# 2. Golden parity check (TypeScript)
cd agents && bun install && bun run golden

# 3. Haskell policy compiler
cd policy && cabal build all && cabal run proof402-policy -- check

# 4. Local end-to-end demo (anvil)
cd agents && PROOF402_NETWORK=anvil bun run demo

# 5. Inspector UI (live data)
cd indexer && go build -o bin/proof402-indexer . && ./bin/proof402-indexer \
  -rpc https://sepolia.base.org \
  -escrow 0xa089f3b41838cb88e9389e4a76ff838d5e1138cf \
  -verifier 0x984cf504165c1be7c734a4bec527736bf0102084 \
  -chain 84532 -from 67018280 -db ../runtime/indexer-live.db
cd inspector && bun run dev   # → http://localhost:5173

# 6. Rust simulator (SIMULATED, never live)
cd simulator && cargo run --release
```

---

## Honest limitations

1. **Only the committed predicate is verified.** Broader semantic quality of the
   delivered work remains out of scope — Proof402 gates on the specific invariant
   the parties agreed to, not on "was this good work."

2. **Deterministic code can still contain bugs.** An onchain verifier is not
   automatically independent or correct — it's correct only if the verification
   logic is correct. We mitigate with invariant fuzz testing, but this is not a
   formal guarantee.

3. **Payment-backed history can be purchased.** An agent's receipts prove it was
   paid for verified outcomes, not that it's generally trustworthy. Reputation
   requires aggregation and Sybil analysis beyond what we ship here.

4. **Public proof submission can leak sensitive exploit information.** Our receipts
   commit the evidence hash, not the evidence itself, but the onchain `SandboxAttempt`
   events reveal sandbox addresses and pool balances.

5. **Per-task capital efficiency.** Each task escrows its full maximum upfront.
   For high-frequency commerce, streaming or partial-release mechanisms would
   improve capital utilization.

6. **Trusted setup.** The protocol deploys the challenge vault and verifier.
   Permissionless verifier onboarding (where anyone can register a verification
   target) is future work. This is acceptable for a testnet proof of concept.

7. **Gas estimation floor.** The escrow enforces `gasleft() >= 3.1M` on
   `submitEvidence()` to prevent `eth_estimateGas` from lowballing adjudication
   into a no-op (found during end-to-end testing). This is a known interaction
   between defensive try/catch and gas estimation that we turned into a guard.

8. **Hedera relay quirk (observed Dec 4).** Hashio's `eth_getTransactionReceipt`
   is rock-solid, but its *ranged* `eth_getLogs` flap: the identical scan
   returned our `TaskReclaimed` event once, then empty for 15+ minutes. The
   receipt builder therefore retries the scan and can fall back to decoding the
   terminal tx's own receipt logs (`bun run receipts A 0x<tx>`) — the amounts
   still come from chain data, never from the caller.

## Cross-chain ports

- **Tachi (Bitcoin L2):** our contracts are chain-agnostic Solidity. See
  [docs/tachi-mapping.md](docs/tachi-mapping.md) for the exact lifecycle
  correspondence (hexagonal escrow → sats, same state machine).

- **Hedera:** **deployed and demoed** — the five-fact table above links every
  transaction on Hashscan. [docs/hedera-deployment.md](docs/hedera-deployment.md)
  documents the reproducible path (ECDSA credentials, Hashio relay, chain 296).

---

## Team

Built at ETHGlobal Agentic Markets, December 3–6, 2026.

---

*The strongest demo is not "agents paid each other." It is "the same payment produced two different outcomes because the evidence differed."*
