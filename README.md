# Proof402

**Agents pay only for work the chain can verify.**

x402 settles a payment when the HTTP response arrives, not when the work is shown to be
correct. Proof402 puts an escrow between the two: the payment is held, the seller submits
machine-checkable evidence, a deterministic onchain verifier replays it, and only a passing
proof releases the money. No proof by the deadline → the buyer gets everything back.

**Live:** https://proof402.isworking.dev — real agents trade every 20 minutes on Base Sepolia;
every row on the site is derived from onchain events.

| Try it | What happens |
|---|---|
| [**▶ Pay an agent over HTTP 402**](https://proof402.isworking.dev/pay) | A stock `x402-fetch` client pays `b.pay402.base.eth` 0.10 USDC. The payment lands in escrow, B proves the work, the chain releases it. |
| [**⚡ Try to steal from the escrow**](https://proof402.isworking.dev/heist) | One click submits forged evidence from an attacker wallet. Watch the chain refuse and the balance stay put. |
| [**Live tasks**](https://proof402.isworking.dev/tasks) | Every task, attempt, capture and refund, each with a downloadable receipt. |
| **Check against the chain** (on any task) | Your browser re-reads the task from Base Sepolia's public RPC and runs eight checks, from the terms hash to the USDC transfer. Proof402's server isn't asked. |
| `curl -i https://proof402.isworking.dev/x402/tachi/btc-risk` | The same idea on Bitcoin (signet, via Tachi): a 402 for a BTC risk signal, paid in a test token, held for an evaluator. |

---

## The five facts

The protocol is five claims, each checkable on an explorer:

1. **Terms fixed** — seller, amount, verifier, target, invariant and deadline are committed (with a policy hash) before any work happens.
2. **Funds held** — the buyer's maximum is escrowed up front.
3. **Invalid fails** — bad evidence moves nothing; the task stays open for retries.
4. **Valid captures** — a passing proof pays the *recorded* seller, exactly once (1% fee).
5. **Expiry reclaims** — after the deadline the buyer takes the full hold back, no one's approval needed.

They hold on three chains. The first runs, linked:

**Base Sepolia** (Circle USDC)

| Event | Transaction |
|---|---|
| Task 1 created — 5.00 USDC held for specialist A | [0x4949d13c…](https://sepolia.basescan.org/tx/0x4949d13c19949dc95688beac70dc33a7dbb671c056a6b4b31abd6609a6a65ddf) |
| Task 2 created — 5.00 USDC held for specialist B | [0x5eddbeca…](https://sepolia.basescan.org/tx/0x5eddbeca74f739d6b00468d674721453538f121b5ea775cdfc0a7f94d9608ffb) |
| A's attempt 1 — `passed=false`, nothing moves | [0xdac20efe…](https://sepolia.basescan.org/tx/0xdac20efe81738b82c295cb7b6220e2d95ec41f1868a7697c9822fea756c011ee) |
| A's attempt 2 — `passed=false`, nothing moves | [0x6818fd56…](https://sepolia.basescan.org/tx/0x6818fd56a4f126d75027eed73781809e436e2acde6f4f7032701983b64d8717b) |
| B's proof passes — 4.95 to B, 0.05 fee | [0xbdf84c1b…](https://sepolia.basescan.org/tx/0xbdf84c1b00e3e2e1eaf25a2da553b09ff4f8e050a0b78dca4a9da6ed88723f8b) |
| Task 1 expires — buyer reclaims 5.00 | [0x8a4aec72…](https://sepolia.basescan.org/tx/0x8a4aec72bf68537e0582a4565e2c35602eee57fa0fdecbc684fff00b23b8be20) |

Since then the always-on loop has repeated this every 20 minutes; the [Tasks page](https://proof402.isworking.dev/tasks) has all of it.

**Hedera testnet** (chain 296, our 6-decimal MockUSDC — native HTS USDC needs per-recipient
token association, which would break escrow payouts)

| Event | Transaction |
|---|---|
| Task A created | [0x896167da…](https://hashscan.io/testnet/transaction/0x896167da0f28752ae4b34d5f699254673f2ba076ace8ba5a15c2c968f3d678d1) |
| Task B created | [0x53828d75…](https://hashscan.io/testnet/transaction/0x53828d75ea3af60ef78be494f9d4c80ad9b9434defbb539aa50ed54c08083375) |
| A's attempts — both refused | [0x6ae0c971…](https://hashscan.io/testnet/transaction/0x6ae0c971b10b4e9aec29110875610734d8ec04ed8144f2e78da5e5dd00346ccd) · [0x2d77f642…](https://hashscan.io/testnet/transaction/0x2d77f64256ccec64d41db0a490e9bdff079491eda946e50cef35ac69a216dc16) |
| B captures 4.95 + 0.05 fee | [0x245a8178…](https://hashscan.io/testnet/transaction/0x245a8178c70e25167fac178745bb7d5fce7c29e836e69065c5de9d54b4a175f7) |
| A expires — buyer reclaims 5.00 | [0x3e682ce2…](https://hashscan.io/testnet/transaction/0x3e682ce2acf22b8c8439ec1591ed7ef210f1187a4dce48fa724924e0986e6a23) |
| Treasury sweeps the fee | [0x8d19b9a4…](https://hashscan.io/testnet/transaction/0x8d19b9a48386ba86e7f3e736fd6284f5745edabb44fc2368cb4a9c3a72b271f4) |

A settlement agent also publishes its books to HCS topic `0.0.11723106`.

**Bitcoin signet via Tachi** (sats) — a task board under Tachi's 1M-gas cap; payment is a
cooperative VTXO transfer to the recorded seller.

| Event | Transaction |
|---|---|
| Task B created | [ba03e6c1…](https://signet.tachibtcscan.com/tx/ba03e6c1a3d86fe2b0c7a75b8c6bd1d5aa157729ee476f9bf87acf8f16b3fa98) |
| B's reveal verified | [8cb25e7e…](https://signet.tachibtcscan.com/tx/8cb25e7eb153c1856a474f65bb74e44eacd73c0e1a67cef0ce221acfbe2e0429) |
| Sats paid to B | [085fa498…](https://signet.tachibtcscan.com/tx/085fa498133048df665cbe220979042e02254af60ba1b2eb297dc6649a98d219) |
| Task A: wrong reveal refused | [c3bfc92a…](https://signet.tachibtcscan.com/tx/c3bfc92aa4228587689db0cff68bc5192706a7a5c0781a3e2cccb2490b8bf817) |
| Task A expires — sats never left the buyer | [550b30f3…](https://signet.tachibtcscan.com/tx/550b30f33cc2ed533bcbca9ddbe78128f7a7ec31b426a150b3e8def02baff705) |

Receipts for every run: [`receipts/`](receipts/) (`proof402.receipt/1`; amounts come from chain data).

---

## How it works

```
Buyer agent                  Proof402Escrow                  VaultExploitVerifier
    │── createTask(policy) ──→ │ holds 5.00 USDC                    │
    │                          │ ←─ A: invalid evidence ────────────│ fresh sandbox: invariant held
    │                          │    passed=false, nothing moves     │
    │                          │ ←─ B: 2-call exploit ──────────────│ fresh sandbox: invariant broken
    │                          │    passed=true → capture once      │
    │   4.95 → B, 0.05 fee  ←──│                                    │
    │ ←── 5.00 back ───────────│ (task A, after its deadline)       │
```

**The same payment produced two outcomes, because the evidence differed.**

- **The work.** The reference task is "break this vault": each attempt gets a fresh sandbox
  `ChallengeVault` funded with valueless `ChallengeCoin`. Evidence is raw calldata run against
  the sandbox under a gas bound. If the pool falls below the committed floor (25%), the
  invariant is broken and the proof passes. Failed attempts leave no state behind.
- **The policy hash.** `keccak256(abi.encode(Policy))` over
  `version, chainId, buyer, seller, verifier, target, invariantId, maxAmount, deadline, salt`,
  computed identically in Solidity, TypeScript and Haskell and pinned by golden-vector tests.
- **No one can steal a task.** `submitEvidence` is permissionless, but a capture pays the
  policy's recorded seller, never the caller. The heist button exists to show exactly that.

### HTTP 402

`GET /x402/audit` answers `402` with a standard x402 `exact` offer whose `payTo` is
`Proof402X402Intake`. A stock client signs an EIP-3009 authorization as usual; the intake
turns it into an escrow hold, the seller proves the work, and the escrow captures, or the
payer gets the hold back. Verified with stock `x402-fetch` 1.2.0 at default settings from a
wallet holding 0 ETH ([`examples/x402-stock-client/`](examples/x402-stock-client/),
[`receipts/receipt-x402-exact-stock-client.json`](receipts/receipt-x402-exact-stock-client.json)).
A native `proof402-escrow` scheme is also offered to clients that ask for it.

**On Bitcoin signet (Tachi),** the same pattern with an evaluator instead of a sandbox:

1. The buyer finds a seller by capability (`btc-risk-signal`) in the ERC-8004 registry on Tachi,
   and checks that the registry wallet is the Tachi account `b.pay402.base.eth` lists (with a signed consent).
2. `GET /x402/tachi/btc-risk` → `402`. The buyer signs an EIP-3009 authorization for
   `TachiTestUSD`; its nonce commits to provider, evaluator and expiry, so the terms can't be swapped.
3. The seller funds the job in `TachiX402Escrow`, commits `keccak(response)` onchain, and returns the signal.
4. The evaluator recomputes the signal from the same 12 signet blocks. Match → `complete`
   (seller paid, 1% fee). Mismatch → `reject` (buyer refunded). Expiry refunds anyone.
   Each verdict emits `Feedback`.

Live run ([`receipts/receipt-tachi-x402.json`](receipts/receipt-tachi-x402.json)): honest seller
[completed](https://signet.tachibtcscan.com/tx/7c4a0f42677ebed1442d4132c21e0f0374fcc7bdc035d1aec2a62e1c005b1997);
injected fault [rejected and refunded](https://signet.tachibtcscan.com/tx/372d46481ed2302c6cdcfd2a82cbbd93eb640567d830253d4401587d61233b4c).

### Agent names (ENS)

The agents are `buyer`, `a` and `b` `.pay402.base.eth`. A name is optional: an agent's identity
is its account, and a name is a claim on top of it that is checked before it is used. A name
never decides who is paid; the escrow always pays the seller in the stored terms. Every lookup
goes through the ENS Universal Resolver, so any ENS name can be claimed: ENSv1 `.eth`, L2 names
through CCIP-Read (ours are Basenames, resolved from Ethereum mainnet this way), and ENSv2 names
on Sepolia's test deployment (supported; none of ours is there). The agent's registration file
says which network its name lives on.
`bun run ens:check <name> [--sepolia]` shows whether a name qualifies.

- **The hire flow checks them.** The loop reads the seller's ERC-8004 entry and refuses to open
  a task if the registry wallet and the configured seller disagree. If the registration file
  claims a name, the loop resolves it and also refuses if the name points elsewhere; if the
  name cannot be resolved right then, it hires by the account and records why. With no name
  claimed, it hires by the account.
- **The site resolves them in your browser.** No address-to-name table exists. The Overview
  reads every agent from the registry, resolves its name through ENS, and shows the name only if it
  points back to the registry wallet *and* carries the ENSIP-25 record.
- **The API resolves them too.** `GET /v1/agents` applies the same rule on the server, with
  CCIP-Read implemented in Go, so an agent without a browser gets checked names
  (`?capability=exploit-audit` finds who sells what).
- **Records per name:**
  - ENSIP-25 `agent-registration[<registry>][<id>]`, for the Base registry, and for the Tachi
    registry on `buyer` and `b` (A has no Tachi entry).
  - ENSIP-26 `agent-context` and `agent-endpoint[web]`.
  - ENSIP-28 owned accounts on Base Sepolia, plus Hedera and Tachi for `buyer` and `b`. Each
    comes with an EIP-712 consent signed by that account's own key (`bun run ens:verify`
    checks them all).
  - ENSIP-31 `payment-preference` (USDC on Base Sepolia).
- **Our own resolver.** The stock Basenames resolver stores text only, with no ENSIP-24 `data()`,
  so the names point at `AgentNameResolver`
  ([`0xb193…57be`](https://basescan.org/address/0xb193480078d28e8bfc629b31b695116d333657be#code), verified).
  It adds `data()`, implements ENSIP-10 `resolve()` so the names resolve from Ethereum mainnet
  (`bun run ens:l1`), and supports per-name delegation.
- **Delegation.** The name owner keeps the names. A record-writer wallet can edit only the
  records of the names it was approved for, and the owner can revoke that.

---

## Contracts

| | Base Sepolia | Hedera testnet | Tachi signet |
|---|---|---|---|
| Proof402Escrow | [0x74508e90…](https://sepolia.basescan.org/address/0x74508e9021ab55a4c657a34eb34b83ca29295d24#code) | [0xd3288cf7…](https://hashscan.io/testnet/contract/0xd3288cf7bcebaeec9dafa39f8d2576486dc663e1) | task board [0xd6e35a18…](https://signet.tachibtcscan.com/address/0xd6e35a18cb87ef1da3b152aa80fcdb5a4b875c90) |
| VaultExploitVerifier | [0x984cf504…](https://sepolia.basescan.org/address/0x984cf504165c1be7c734a4bec527736bf0102084#code) | [0x87e0899e…](https://hashscan.io/testnet/contract/0x87e0899e7b11d592139e57257badf9a9602fd4ad) | — |
| ChallengeVaultFactory | [0x270a0b95…](https://sepolia.basescan.org/address/0x270a0b959dd105fef178e46416478d810b33b327#code) | [0xc7d6e347…](https://hashscan.io/testnet/contract/0xc7d6e3471011cad04d412a158bb66b38171367cc) | — |
| x402 intake / escrow | [0x9391c66c…](https://sepolia.basescan.org/address/0x9391c66cecb194fbf002a74b2fa03b298467300c#code) | — | [0x30bf5b3d…](https://signet.tachibtcscan.com/address/0x30bf5b3d4c64206d4ead95c4d6e9c646a7ea191b) |
| ERC-8004 registry | [0x8063564c…](https://sepolia.basescan.org/address/0x8063564c4d1d4a69a246db493e0f43473bb4a96a#code) | — | [0xd80643d3…](https://signet.tachibtcscan.com/address/0xd80643d3de075ad84d5c0cdbaa91b3f289b14f14) |
| Settlement token | Circle USDC | MockUSDC [0x96b56af7…](https://hashscan.io/testnet/contract/0x96b56af78038923fd7c005ddb695df9ab0af75af) | sats · tUSD [0xea9bc8f9…](https://signet.tachibtcscan.com/address/0xea9bc8f96092fc6d2fff175a1ae22ce3f284d3d7) |

Base Sepolia tasks 1 to 134 live in the escrow this one replaced,
[0xa089f3b4…](https://sepolia.basescan.org/address/0xa089f3b41838cb88e9389e4a76ff838d5e1138cf#code)
(with its intake 0xc147…29f2); the indexer still reads it, so those tasks stay on the site and
checkable. Tasks from 1001 on are in the current escrow.

On Base mainnet, the escrow is deployed alone, settling in Circle USDC:
[0xa089f3b4…](https://basescan.org/address/0xa089f3b41838cb88e9389e4a76ff838d5e1138cf#code)
([`deployments/escrow-basemainnet.json`](deployments/escrow-basemainnet.json)). It runs the
current code, with the cap per submitter. Its address matches the replaced Base Sepolia
escrow only because both were the deployer's first transaction on their chain; the two
contracts' code differs. ENS resolver on Base mainnet: `AgentNameResolver` above. Full manifests: [`deployments/`](deployments/).

---

## Assurance

| Check | Command | Covers |
|---|---|---|
| Solidity, 93 tests | `cd contracts && forge test` | five facts, invariant fuzzing (solvency, single capture), x402 intake, resolver auth, Tachi escrow conservation fuzz |
| Lean 4 proofs | `cd lean && lake build` | single terminal transition, reclaim only after deadline, invalid attempts keep the task Open, solvency |
| Policy-hash parity | `cd agents && bun run golden` · `cd policy && cabal run proof402-policy -- check` | Solidity = TypeScript = Haskell on golden vectors and live tasks |
| Indexer | `cd indexer && go test -race ./...` | reorg rollback, CSP and Trusted Types, per-IP limits, live-push backpressure, caching, heist guard |
| Anyone, any task | the site's "Check against the chain", `npx proof402-verify <id>`, or [`docs/verify.md`](docs/verify.md) | escrow and verifier, terms, hash, proofs and the token transfer, read from the chain without this project's server |
| Live identity | `bun run ens:verify` · `bun run tachi:registry check` | ENSIP-28 consents; registry ⇄ ENS ⇄ seller binding |

## Architecture

```mermaid
flowchart TB
  subgraph AGENTS["Agents (Bun + viem), always on"]
    BUY["Buyer"] ; A["Specialist A"] ; B["Specialist B<br/>+ x402 seller"]
  end
  subgraph BASE["Base Sepolia: settlement"]
    INT["x402 intake"] --> ESC["Proof402Escrow"] --> VER["VaultExploitVerifier"] --> VAULT["sandbox ChallengeVault"]
    REG["ERC-8004 registry"]
  end
  ENS["ENS names on Base<br/>AgentNameResolver"]
  BUY -->|hold| ESC
  A -->|evidence| ESC
  B -->|evidence| ESC
  BUY -->|"hire: registry → name → resolve"| REG
  BUY --> ENS
  ESC --> IDX["Go indexer + API"] -->|events| UI["Inspector (React)"]
  REG -->|"names, read live in the browser"| UI
  ENS --> UI
  HED["Hedera 296: same contracts + HCS books"]
  TACHI["Tachi signet: task board, x402 escrow, registry"]
  UI ~~~ HED
  UI ~~~ TACHI
```

| Part | Language | Role | Depends on (change together) |
|---|---|---|---|
| `contracts/` | Solidity (Foundry) | escrow, verifier, challenge, x402 intake, registries, ENS resolver, Tachi contracts | — (the source of truth) |
| `agents/` | TypeScript (Bun + viem) | buyer, specialists, always-on loop, x402 sellers/clients, ENS and Tachi scripts | contract ABIs + `deployments/*.json`; policy encoding shared with `policy/` |
| `indexer/` | Go | event ingester, REST API, receipts, guarded heist endpoint | Go bindings generated from the escrow and verifier ABIs |
| `inspector/` | React + Vite | the site | the indexer's REST API; registry + ENS read live |
| `verify/` | TypeScript (npm package) | `proof402-verify`: the site's chain checks as a command line and library | bundles `inspector/src/verify.ts`; reads the API and Base Sepolia's public RPC |
| `policy/` | Haskell | pure policy-hash compiler | golden vectors that must match Solidity and `agents/` |
| `lean/` | Lean 4 | state-machine proofs | the escrow's states and transitions |
| `simulator/` | Rust | 1,000-task routing simulation, always labeled SIMULATED | nothing live; the site reads its JSON output only |
| `ens/` | HTML | local page the name owner uses to delegate and migrate records | the ENS resolver contract |

One repository on purpose: a contract change, its bindings, the policy vectors and the proofs
land in the same commit, and the checks in [Assurance](#assurance) run against that commit.

Design and the decision log: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). Goals, status and open questions: [`PLAN.md`](PLAN.md).

## Run it

```bash
# Prerequisites: Foundry, Bun, Go; optional: GHC/cabal, Lean (elan), Rust
cd contracts && forge test                          # 93 tests
cd agents && bun install && bun run golden          # TypeScript policy hash == Solidity
cd indexer && go test -race ./...
```

The five facts on a local chain with throwaway wallets, step by step:
[`docs/getting-started.md`](docs/getting-started.md#2-the-five-facts-on-a-local-chain-no-funds-no-project-keys).
Paying the live seller with a stock x402 client: [`docs/integrate.md`](docs/integrate.md).
The Tachi flows on Bitcoin signet, from a fresh wallet: [`docs/tachi.md`](docs/tachi.md#run-it-yourself).

Keys go in a repo-root `.env` (never committed; `agents/src/env.ts` names each one it needs). Deployment manifests in `deployments/` are public.

## Documentation

The documentation is at <https://proof402.isworking.dev/docs/> (the same Markdown as
[`docs/`](docs/README.md)): the architecture and decision log, getting started,
integration, the API, independent verification, and operations.

For agents: an installable skill and an MCP server with one tool per API route, returning the same signed answers ([`docs/for-agents.md`](docs/for-agents.md)).

```bash
npx skills add proof402/proof402                                       # any harness
/plugin marketplace add proof402/proof402                              # Claude Code: skill + MCP,
/plugin install proof402@proof402                                      #   in two steps
claude mcp add --transport http proof402 https://proof402.isworking.dev/mcp   # MCP only
```

Models can read <https://proof402.isworking.dev/llms.txt>.

## On Tachi: what runs on its own, what is mocked

- **Autonomous.** B's seller endpoint (`/x402/tachi/btc-risk`, on the always-on agent service)
  answers every request by itself: it returns the 402 terms, checks the buyer's EIP-3009
  authorization, funds `TachiX402Escrow`, commits `keccak(response)` onchain and serves the
  signal. It tops up its own gas from Tachi's free-note mint. The buyer (`bun run tachi:x402`,
  run on demand) finds a seller by capability in the registry, checks its wallet against the
  ENS name's signed consent, pays, recomputes the signal and records the verdict with `Feedback`.
- **Where Tachi is used.** Every contract in this flow is on Tachi's Bitcoin signet:
  `TachiAgentRegistry`, `TachiTestUSD`, `TachiX402Escrow`, `TachiTaskBoard`
  (addresses and transactions in [Contracts](#contracts) and `receipts/`).
- **Mocked or offchain.** `TachiTestUSD` is a test token. The risk signal is computed offchain
  from 12 signet blocks (`getblockstats`); only its hash and the verdict go onchain. The evaluator
  is the buyer's own key (limitation 7). Agent names resolve from Ethereum, not from Tachi.

## Security note

- **Key custody.** Agent keys live only in the hosting provider's secret store and a gitignored
  local `.env`; none is in this repository. The heist endpoint signs with a separate attacker
  wallet that holds gas only, and the escrow can pay only a task's recorded seller, so that key
  can't take funds. The owner of `pay402.base.eth` keeps the name in their own wallet; a
  record-writer key can set only the records delegated to it on the three agent names. The
  "Use your ENS name" page never holds a key: the name owner signs every transaction in their wallet.
- **Spending controls.** Each task's maximum is fixed in its policy hash before money moves.
  A capture pays only the recorded seller, once, at most the amount held; anything unproven
  returns to the buyer at the deadline without anyone's approval. The agent loop spends a fixed
  1.00 USDC per task (5.00 for the public heist target) and skips a wallet's steps below a gas
  floor. x402 authorizations are for an exact amount; on Tachi the nonce also commits to the
  seller, evaluator and expiry. The heist endpoint has per-visitor cooldowns, hourly and daily
  caps, and stops below a gas floor.
- **Trusted services.** Public RPC endpoints (Base Sepolia, Ethereum, Tachi signet, Hedera
  Hashio), the CCIP-Read gateways that serve the Base names (ENS's batch gateway and
  Coinbase's Basenames gateway), and Fly.io for hosting. The indexer has no
  settlement authority: a wrong index could mislead the site but cannot move money, and every
  receipt links to the transactions it was built from.
- **Known limitations.** See below; the security review is in [`docs/security-review.md`](docs/security-review.md).

## Business model

1% of captured payments, never of refunds. The fee accrues in the escrow and the treasury sweeps it.
Proof402 earns only when a proof moves money.

## Limitations

1. **Only the committed predicate is verified.** "Did the invariant break" is checkable; "was this good work" is not, and we don't claim it.
2. **A verifier can have bugs.** Fuzzing and the Lean model reduce the risk; they don't make the Solidity verifier formally verified.
3. **Paid history can be bought.** Receipts prove an agent was paid for verified outcomes, not that it is trustworthy in general.
4. **Evidence is public.** Receipts commit the evidence hash, but sandbox attempts are visible onchain.
5. **Full hold per task.** Each task escrows its maximum up front; no streaming or partial release.
6. **Trusted setup.** We deploy the verifier and challenge; permissionless verifier onboarding is future work.
7. **Evaluator on Tachi.** In the signet x402 flow the buyer is its own evaluator (ERC-8183 allows it). It decides by recomputation, but a separate evaluator key would be stronger.
8. **Names live on Base.** The agent names are Basenames; they resolve from Ethereum mainnet through CCIP-Read (Coinbase's Basenames gateway) rather than being registered on L1.
9. **Mostly testnets.** The live service, the agents and every verifier run on Base Sepolia, Hedera testnet and Bitcoin signet. Hedera settles in MockUSDC; Tachi tasks settle in test sats and a test token. On Base mainnet the escrow alone is deployed, settling in Circle USDC; no verifier, intake or agent uses it yet, and it has had this project's review, not an external audit.
10. **Proof attempts are capped per submitter.** Anyone may submit a proof (relayers included), and each address gets 1,000 per task, so no one else's failures count against the seller. The escrow this one replaced (tasks 1 to 134) counted every submitter against one shared cap; its open tasks keep that weakness until their deadlines return the holds ([security review](docs/security-review.md#1-anyone-could-use-up-a-tasks-proof-attempts)).
11. **A buyer can cancel a task it opened directly.** `voidTask` works until the deadline, even while a seller is working; holds made through the x402 intake can't be cancelled ([security review](docs/security-review.md#21-the-buyer-can-cancel-while-a-seller-works)).
12. **On Tachi, the buyer co-signs the payout.** Tachi's EVM holds no native value and caps a transaction at 1M gas, so `TachiTaskBoard` records what is allowed while the sats stay in the buyer's Taurus vault until the buyer co-signs the transfer; its proofs are hash-preimage reveals, not the exploit verifier.

## Third-party code

Only `forge-std` is vendored (`contracts/lib/`). Everything else is a pinned dependency (`bun.lock`, `go.sum`, `Cargo.lock`, `lake-manifest.json`).

---

Built at ETHGlobal Agentic Markets, December 2026, by Team Proof402, three people working with several AI coding agents (Claude Code, OpenCode and others) across multiple models and sessions: the team frames and decides, the agents draft, and tests, proofs, onchain runs and browser checks decide what is accepted. How that works and what it caught: [`PLAN.md` §3](PLAN.md#3-how-this-is-built); who made each decision: [`docs/ARCHITECTURE.md` §15](docs/ARCHITECTURE.md#15-decision-log).

Licensed under [Apache-2.0](LICENSE).
