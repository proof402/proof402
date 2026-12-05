# Proof402 architecture

How Proof402 works, part by part, and why each part is shaped the way it is. The plan of
record and the open questions are in [`PLAN.md`](../PLAN.md). The reference docs (API,
integration, verification, operations) are indexed in [`docs/README.md`](README.md).

Contents: 1 Overview · 2 System map · 3 The policy · 4 Escrow · 5 Verifiers · 6 Payment
flows · 7 Identity · 8 Agents · 9 Indexer and API · 10 Inspector · 11 Off-chain checkers ·
12 Assurance · 13 Trust boundaries · 14 Deployment · 15 Decision log

---

## 1. Overview

Proof402 is an escrow that pays on proof. A buyer commits the terms of a task and holds
the maximum payment in a contract. A seller submits evidence. A deterministic verifier
replays the evidence on chain. A pass pays the seller named in the terms, once; nothing
else ever moves the money, except the deadline, which returns the full hold to the buyer.

**Relation to x402.** x402 defines how an HTTP request becomes payable. Proof402 defines
what must be shown before that payment is captured. It does not replace x402: a stock
x402 client pays Proof402 through the standard `exact` scheme (§6.2), and Proof402 adds
the hold, the verifier and the deadline behind it.

**Scope.** The reference task is proof-of-exploit: break the invariant of a deliberately
vulnerable vault. It is chosen because success is a crisp predicate. The escrow is
generic over verifiers (§5); the vault is one verifier.

## 2. System map

```mermaid
flowchart TB
  subgraph AG["Agents (Bun + viem), Fly app proof402-loop"]
    BUY["Buyer"]
    SA["Specialist A<br/>(honest failure)"]
    SB["Specialist B<br/>(exploit composer, x402 seller)"]
  end
  subgraph BASE["Base Sepolia"]
    INT["Proof402X402Intake"]
    ESC["Proof402Escrow"]
    USDC["Circle USDC"]
    VER["VaultExploitVerifier"]
    FAC["ChallengeVaultFactory"]
    VAULT["ChallengeVault<br/>(fresh per attempt)"]
    REG["AgentRegistry (ERC-8004)"]
  end
  subgraph ID["Base mainnet"]
    ENS["pay402.base.eth names<br/>AgentNameResolver"]
  end
  subgraph WEB["Fly app proof402"]
    IDX["Go indexer<br/>ingest, SQLite, API, SSE, edge"]
    UI["Inspector (React)"]
  end
  BROWSER(["Visitor's browser"])
  BUY -- "createTask: hold" --> ESC
  SA -- "invalid evidence" --> ESC
  SB -- "exploit evidence" --> ESC
  INT -- "hold for stock x402 payers" --> ESC
  ESC <--> USDC
  ESC -- "verify (≤3M gas)" --> VER --> FAC --> VAULT
  BUY -- "hire: registry → name → resolve" --> REG
  BUY --> ENS
  ESC -- "events" --> IDX -- "REST + SSE" --> UI
  ESC -- "re-checked in the browser<br/>(public RPC only)" --> BROWSER
  REG --> BROWSER
  ENS --> BROWSER
  HED["Hedera 296: same contracts"]
  TAC["Tachi signet: TaskBoard, TachiX402Escrow,<br/>TachiAgentRegistry"]
  UI ~~~ HED
  UI ~~~ TAC
```

| Path | Language | Role |
|---|---|---|
| `contracts/` | Solidity (Foundry) | escrow, verifier, challenge, x402 intake, registries, ENS resolver, Tachi contracts |
| `agents/` | TypeScript (Bun, viem) | buyer, specialists, always-on loop, x402 seller and clients, ENS and Tachi tooling |
| `indexer/` | Go | event ingestion, SQLite store, REST and SSE API, receipts, guarded heist endpoint, HTTP edge |
| `inspector/` | TypeScript (React 19, Vite, Tailwind 4) | the public site, including in-browser verification |
| `policy/` | Haskell | independent policy-hash compiler, golden vectors |
| `lean/` | Lean 4 | machine-checked model of the escrow state machine |
| `simulator/` | Rust | labeled routing simulation (never mixed with live data) |
| `deploy/` | Docker, Fly | images and config for the two Fly apps |
| `deployments/`, `receipts/` | JSON | addresses per chain; evidence receipts from real runs |

## 3. The policy

Every task is a `Policy` (`contracts/src/Proof402Types.sol`):

| Field | Type | Meaning |
|---|---|---|
| `version` | `uint16` | policy schema version; set by the escrow (`POLICY_VERSION = 1`) |
| `chainId` | `uint64` | set by the escrow from `block.chainid` |
| `buyer` | `address` | must equal `msg.sender` at creation; receives refunds |
| `seller` | `address` | the only address a capture can pay |
| `verifier` | `address` | the `IProof402Verifier` that judges evidence |
| `target` | `address` | what the evidence acts on (for the vault verifier: the factory) |
| `invariantId` | `bytes32` | which predicate the verifier checks |
| `maxAmount` | `uint256` | the hold, in token units (USDC: 6 decimals) |
| `deadline` | `uint64` | unix seconds; evidence accepted up to and including it |
| `salt` | `uint256` | makes otherwise identical tasks distinct |

`policyHash = keccak256(abi.encode(policy))`, computed on chain at creation and stored with
the task. Three independent implementations compute the same hash: Solidity
(`Proof402Types.hash`), TypeScript (`agents/src/policy.ts`) and Haskell (`policy/`). Golden
vectors in `contracts/test/PolicyGolden.t.sol`, `agents/src/golden.ts` and `policy/golden/`
pin them together, and the inspector recomputes the hash in the visitor's browser (§10.3).
Changing any field changes the hash; that is the policy-binding invariant.

The escrow overwrites `version` and `chainId` rather than trusting the caller, so a policy
cannot claim another chain or schema.

## 4. Escrow (`Proof402Escrow`)

### 4.1 Lifecycle

```
createTask(policy)            ──► Open        maxAmount transferred in (fact 2)
submitEvidence(id, evidence)  ──► Open        verify failed: attemptCount++, nothing moves (fact 3)
submitEvidence(id, evidence)  ──► Captured    verify passed: seller paid maxAmount − 1%, once (fact 4)
reclaim(id)   after deadline  ──► Reclaimed   full hold to buyer, anyone may call (fact 5)
voidTask(id)  buyer, before   ──► Voided      full hold to buyer
```

Captured, Reclaimed and Voided are terminal: every mutating function first requires
`state == Open`.

### 4.2 Functions and guards

| Function | Who | Guards |
|---|---|---|
| `createTask(policy)` | buyer | `buyer == msg.sender`; seller, verifier, target non-zero; `maxAmount > 0`; `deadline > now`; `transferFrom` succeeds |
| `submitEvidence(id, evidence)` | anyone | Open; `now ≤ deadline`; `attemptsBy[id][msg.sender] < MAX_ATTEMPTS (1000)`, a cap per submitter; `gasleft() ≥ VERIFY_GAS_CAP + 100k`; `nonReentrant` |
| `reclaim(id)` | anyone | Open; `now > deadline` |
| `voidTask(id)` | buyer | Open; `now ≤ deadline` |
| `withdrawFees()` | treasury | accrued fees > 0 |
| `solvencyShortfall()` | view | `max(0, openObligations + accruedFees − balance)` |

`submitEvidence` is permissionless on purpose. Anyone may submit; only the recorded seller
can be paid. The public "Try to steal" endpoint exists to demonstrate exactly this.

### 4.3 Adjudication

The escrow calls `verifier.verify(policy, evidence)` with a gas cap of `VERIFY_GAS_CAP =
3,000,000`. A verifier that reverts, runs out of gas or returns false is a **neutral
failure**: the attempt is recorded (`EvidenceSubmitted(passed = false)`), the task stays
Open, the hold is untouched.

The gas floor check before the call exists because of a real failure: a caught revert
makes the transaction cheap, so `eth_estimateGas` found a gas limit at which the verifier
always ran out of gas and the transaction still "succeeded". The escrow now refuses to
adjudicate with less than the cap, so estimation reflects the real requirement
(decision 17).

### 4.4 Fees and solvency

1% (`FEE_BPS = 100`) is taken on capture only, accrued in `accruedFees`, and swept by the
treasury. Reclaims and voids pay no fee. `openObligations` tracks the sum of open holds in
O(1), so `balance ≥ openObligations + accruedFees` is checkable at any time; the Foundry
invariant suite fuzzes it.

### 4.5 Events

| Event | When |
|---|---|
| `TaskCreated(taskId, policy, policyHash)` | creation |
| `EvidenceSubmitted(taskId, evidenceHash, attempt, passed)` | every attempt |
| `TaskCaptured(taskId, seller, payout, fee)` | pass |
| `TaskReclaimed(taskId, buyer, amount)` | expiry |
| `TaskVoided(taskId, buyer, amount)` | buyer cancel |
| `FeesWithdrawn(treasury, amount)` | sweep |

The indexer, the receipts and the in-browser verifier are all built from these events and
from the token's own `Transfer` events.

## 5. Verifiers

### 5.1 Interface

```solidity
interface IProof402Verifier {
    function verifierVersion() external view returns (string memory);
    function verify(Proof402Types.Policy calldata policy, bytes calldata evidence)
        external returns (bool passed);
}
```

A verifier receives the committed policy, so it can bind its judgement to the terms
(target, invariant) rather than to anything the submitter chooses.

### 5.2 `VaultExploitVerifier` (`vault-exploit-v1`)

Each call to `verify`:

1. deploys a **fresh** `ChallengeVault` through `ChallengeVaultFactory` (plain `CREATE`);
2. funds it with `sandboxFunding` of `ChallengeCoin`, a sandbox-only token with no value;
3. decodes the evidence as up to `MAX_CALLS = 8` calls and runs each against the sandbox
   with `EXEC_GAS = 250,000` gas;
4. passes if and only if the sandbox pool fell below the floor
   (`floorBps = 2500`, 25% of the funding);
5. emits `SandboxAttempt` with the sandbox address and pre/post balances.

A fresh instance per attempt means a failed attempt cannot corrupt the target for the
next one, and nothing an attacker does persists. The total budget
(`MAX_CALLS × EXEC_GAS + SANDBOX_OVERHEAD_GAS`) fits inside the escrow's cap.

### 5.3 The challenge

`ChallengeVault` has a classic internal-credit/external-token mismatch:
`depositFor(to, credit)` credits an internal balance without taking tokens (it should be
restricted, and is not), and `withdraw(amount)` pays real tokens from the shared pool. The
exploit is two composed calls: `depositFor(attacker, pool)` then `withdraw(pool)`. A
seller that only calls `withdraw` reverts, which is Specialist A's honest failure. The bug
is legible in a minute and still requires composition, so a pass means work was done.

## 6. Payment flows

### 6.1 Direct

The buyer approves USDC and calls `createTask`. The seller submits evidence. Used by the
always-on loop and by `bun run hire` (see [`hire-the-protocol.md`](hire-the-protocol.md)).

### 6.2 HTTP 402, stock `exact` clients (`Proof402X402Intake`)

```
client                    seller (B)                    intake               escrow
  │ GET /x402/audit ─────────►│                             │                    │
  │ ◄── 402 accepts:[exact, payTo = intake, 0.10 USDC] ─────│                    │
  │ GET + X-PAYMENT (EIP-3009 authorization) ──►│           │                    │
  │                           │ hold(authorization) ───────►│ transferWithAuthorization
  │                           │                             │ createTask (intake = buyer of record)
  │                           │ submitEvidence ─────────────────────────────────►│ verify → capture
  │ ◄── 200 + X-PAYMENT-RESPONSE (capture tx) ──│           │                    │
```

- The 402 offers only `exact`, because stock clients reject unknown schemes inside
  `accepts`. The native `proof402-escrow` scheme is offered only to clients that send
  `X-PROOF402-SCHEMES: proof402-escrow`.
- `hold` checks: amount ≥ price and ≤ `uint96`; the authorization has not been used for
  another hold; `authorizationState(from, nonce)` is false (a cancelled authorization
  cannot be replayed into a refund); the intake received exactly `value`.
- The intake is the escrow's buyer of record and remembers the payer. If the task is not
  captured, `refund(taskId)` (anyone may call, once the task is Reclaimed) returns the hold
  to the original payer.
- Verified with stock `x402-fetch` 1.2.0 at default settings from a wallet holding no ETH:
  the payer only signs.

### 6.3 HTTP 402, native scheme (`proof402-escrow`)

The 402's `extra` carries the full escrow terms. The buyer opens the hold itself
(seller = `payTo`), then retries with `X-PAYMENT` = base64
`{x402Version, scheme, network, payload: {taskId, signature}}`, where `signature` is the
buyer's EIP-191 signature over `proof402-x402/v1\n<resource>\n<taskId>`: the task id is
public, so the signature shows the request comes from the buyer. The seller checks every
term on chain and the signature before doing the work, and serves a delivered answer again
only to the same buyer (native) or to the identical payment within five minutes (`exact`).
Code: `agents/src/x402.ts`.

### 6.4 HTTP 402 on Bitcoin signet (Tachi)

`TachiX402Escrow` follows ERC-8183's shape with an evaluator instead of a sandbox:

1. The buyer finds a seller by capability in `TachiAgentRegistry` and checks that the
   registry wallet is the Tachi account listed, with a signed consent, on
   `b.pay402.base.eth`.
2. `GET /x402/tachi/btc-risk` → 402. The buyer signs an EIP-3009 authorization for
   `TachiTestUSD`; its nonce commits to provider, evaluator and expiry, so the terms
   cannot be swapped after signing.
3. The seller funds the job, commits `keccak256(response)` on chain, and returns the signal.
4. The evaluator recomputes the signal from the same 12 signet blocks: match → `complete`
   (seller paid, 1% fee), mismatch → `reject` (buyer refunded), expiry → refund. Each
   verdict emits `Feedback`.

The five-fact task board on Tachi (`TachiTaskBoard`) settles in sats by cooperative VTXO
transfer and fits Tachi's 1M-gas deployment cap. The ledger rules it depends on are
listed in `PLAN.md` §7; the full flow is in [`tachi.md`](tachi.md).

## 7. Identity

### 7.1 ERC-8004 registries

`AgentRegistry` (Base Sepolia) is the identity registry from ERC-8004: an agent id, a
registration-file URI and an `agentWallet`. `TachiAgentRegistry` is a subset with the same
signatures that fits the 1M-gas cap (non-transferable handles, `agentWallet` = registrant).
Registration files are served at `/agents/{buyer,a,b}.json` and list both registries.

### 7.2 ENS names

`buyer`, `a` and `b` `.pay402.base.eth` are Basenames on Base mainnet. They carry:

- ENSIP-25 `agent-registration[<ERC-7930 registry>][<agentId>]`, for the Base registry and,
  on `buyer` and `b`, the Tachi registry;
- ENSIP-26 `agent-context` and `agent-endpoint[web]`;
- ENSIP-28 owned accounts on Base Sepolia, plus Hedera and Tachi for `buyer` and `b`, each
  with an EIP-712 consent signed by that account's own key;
- ENSIP-31 `payment-preference`.

The stock Basenames resolver stores text only, so the names point at our
`AgentNameResolver` (Base mainnet, source-verified): `addr`, `text`, ENSIP-24 `data`,
ENSIP-10 `resolve(bytes, bytes)` (needed by the CCIP gateway that serves the names to
Ethereum mainnet), and per-name delegation. The owner of `pay402.base.eth` keeps the names; a record-writer
key may edit only the names it is approved for.

### 7.3 The binding rule

**An agent's identity is its account**, written as CAIP-10 (`eip155:<chainId>:<address>`).
It needs no setup and it is exactly what the escrow pays, so it cannot disagree with
settlement. A name is an optional, explicit claim on top of it, never assumed: where no
registration file claims a name, the agent is shown and hired by its account.

A claimed name is shown or trusted only if all three agree: the name resolves to the registry's
`agentWallet`, the name's ENSIP-25 record points at that registry entry, and the
registration file names the ENS name. Every lookup goes through the ENS Universal
Resolver, so any ENS name works (ENSv1 `.eth`, L2 names via CCIP-Read, ENSv2 on Sepolia);
the network comes from the registration file, never from a guess. The loop refuses to open
a task if the registry wallet or a claimed name disagrees with the configured seller; an
unresolvable name or no name at all leaves the hire to the account. The inspector
applies the same rule in the visitor's browser, and `/v1/agents` applies it on the server
(CCIP-Read in Go) for agents that cannot run a browser; there is no address-to-name table
anywhere.

To give an agent an ENSv2 name (`/agents/name`), the owner types the name. Once a wallet is
connected the page offers the wallet's primary name, read through the Universal Resolver's
reverse lookup, and checks live, as the owner types, whether the connected wallet owns the
parent in the ENSv2 registry (`getOwner` on the label's id), before any transaction is
proposed.

## 8. Agents (`agents/`)

| Script | Role |
|---|---|
| `loop.ts` | always-on cycle (below) |
| `buyer.ts`, `specialist-a.ts`, `specialist-b.ts` | the three roles, also runnable alone |
| `x402.ts` | x402 seller and clients (both schemes) |
| `hire-proof402.ts` | permissionless hire against any deployment |
| `ens-*.ts`, `identity.ts` | name records, checks and the binding rule |
| `tachi/*` | Tachi wallet, vault, EVM, registry and x402 flows |
| `llm.ts` | optional narration; every settlement path works without it |

**The loop** (`bun run loop`, every 20 minutes on Fly app `proof402-loop`) derives its
state from the chain each cycle (no local manifest): reclaim expired tasks; keep one 24-hour
Open task as the public heist target; resolve the sellers through the binding rule; open a
pair of tasks; A submits invalid evidence and is refused; B proves and is paid; B recycles
earnings to the buyer below 20 USDC. Each wallet skips its steps below a gas floor. A
per-key signer lock (`signer-lock.ts`) serializes nonces between the loop and the x402
seller, which share B's key.

## 9. Indexer and API (`indexer/`)

### 9.1 Ingestion

The indexer polls `eth_getLogs` in chunks (default 200 blocks, the limit on
`sepolia.base.org`) from the deployment block, decodes escrow and verifier events, and
writes tasks and attempts to SQLite. It stores the hash of the last processed block;
if the chain's block at the cursor no longer has that hash, it rewinds the cursor and
re-ingests (reorg handling, `TestRollbackRewindsCursorAtomically`). Rows are keyed by
transaction hash and log index, so replay is idempotent. `/health` reports how far
ingestion is behind the head and whether it is stale.

### 9.2 API

REST under `/v1`, server-sent events at `/v1/stream`, receipts per task, and the guarded
heist endpoint. Full reference: [`api.md`](api.md). The live push sends one small event per
poll; the client re-fetches only when `changed` is true. A slow client never blocks the
publisher: each client has a one-slot mailbox that keeps the newest event and carries a
missed `changed` forward.

**MCP** (`mcp.go`). The same data for agents at `POST /mcp`, a stateless Streamable HTTP
server. Each tool is a route: the server calls its own HTTP handler in-process and returns
that handler's exact bytes, signature included, so the API, the MCP server and the console
cannot drift apart (`parity_test.go` compares them byte for byte). `check_task_onchain`
(`/check`) reads the escrow and the settlement transaction through the indexer's RPC client
and compares them with the index, recomputing the terms hash. Two tools act, through the
same guards as the site's buttons: `attempt_heist` and `run_x402_demo`, from the project's
demo keys. Nothing uses the caller's key; buying stays with the agent's own x402 client.
Reference: [`for-agents.md`](for-agents.md).

**Agents** (`agents.go`, `ccip.go`). `/v1/agents` reads the ERC-8004 registry, each
registration file (a `data:` URI, the site's own file, or https up to 64 KiB) and checks each
claimed name both ways: the name must resolve to the agent's wallet and carry the ENSIP-25
record. Names resolve through ENS's Universal Resolver with CCIP-Read implemented in Go
(EIP-3668: the `OffchainLookup` revert, a POST to the gateway, the callback; up to four
rounds, https gateways only, the lookup's sender must be the contract called), which covers
Basenames. Results are cached for a minute.

**Signed answers** (`sign.go`). Every JSON answer carries a hybrid signature, secp256k1 ECDSA
and ML-DSA-65 over `"proof402-answer/v1\n" + URI + "\n" + body`, with public keys at
`/.well-known/proof402-keys.json`. A client that keeps a signed answer can prove what the
index said; a signed answer that contradicts the chain is evidence against the index. Both
schemes sign so that a break of either one alone forges nothing. Signatures are cached by
message (an ML-DSA-65 signature costs about 0.7 ms; a cached one 0.3 µs).

**Site.** Each console page has its own path, served by the console; each document is a
static page under `/docs/`, prerendered at build time from the repository's Markdown
(`inspector/scripts/prerender-docs.tsx`), with the raw Markdown, `llms.txt` and the agent
skill served beside it.

### 9.3 Edge

One wrapper (`edge.go`) fronts every route:

- **CSP** with SHA-256 hashes of the inline scripts, computed at start-up; Trusted Types
  required (`require-trusted-types-for 'script'`, `trusted-types 'none'`); `connect-src`
  limited to the public RPCs and resolvers the browser needs; violations reported to
  `/v1/csp-report`. JSON responses get `default-src 'none'`.
- **Per-IP token buckets**, separate for the API, the x402 proxy and static files, with
  bounded memory. On Fly the client IP comes from `Fly-Client-IP`; elsewhere forwarding
  headers are ignored, so they cannot be forged to dodge limits.
- **Method allow-list** (POST only on `/v1/heist`, `/v1/csp-report`, `/mcp`, `/x402*`),
  64 KiB body cap, CORS only on machine endpoints (`/v1`, `/health`, `/mcp`, `/x402`).
- **Transfer.** JSON carries a strong ETag and revalidates to `304`; static files are
  compressed once at start-up (brotli 11, gzip 9) and served from memory.

### 9.4 Heist endpoint

`POST /v1/heist` submits fixed, known-invalid evidence to the Open heist target from a
wallet that holds gas only, and reports the refusal with balances before and after. It
reads the task first and attacks only an Open task, before its deadline, judged by this
deployment's verifier; anything else is refused before a transaction is sent. The
guard adds a per-client cooldown, hourly and daily caps and a gas floor; when it refuses,
the site shows a recorded run instead. The endpoint cannot move escrow funds: a capture can
only pay the policy's seller, and the evidence is chosen to fail.

## 10. Inspector (`inspector/`)

### 10.1 Data flow

The site loads tasks, stats and health from the API, then subscribes to `/v1/stream`.
It falls back to polling after repeated stream errors and closes the stream when the tab
is hidden. Simulation data is fetched from `/sim/` and always labeled SIMULATED.

### 10.2 Names in the browser

The Overview reads agents from the ERC-8004 registry, resolves their names through ENS
(including the CCIP-Read hop to `api.coinbase.com` for Basenames), and shows a name only if
the binding rule (§7.3) holds.

### 10.3 Check a task against the chain

`inspector/src/verify.ts`, loaded on demand, re-checks a task using Base Sepolia's public
RPC only. Proof402's server is not asked anything. The checks:

1. the escrow address and the task's verifier equal the ones in this repository's
   `deployments/basesepolia.json` (fetched from GitHub); the escrow accepts any verifier its
   buyer names, so a task under another verifier fails here;
2. the escrow's `token()` is Circle's testnet USDC;
3. the terms stored on chain equal the terms the page shows;
4. `keccak256(abi.encode(policy))`, recomputed in the browser, equals the stored hash and
   the hash on the page;
5. state and proof count match;
6. the opening transaction emitted `TaskCreated` for this task in the block shown;
7. each proof is an `EvidenceSubmitted` in its transaction with the same attempt number,
   evidence hash and verdict;
8. the settlement transaction emitted the outcome shown, and the token contract's own
   `Transfer` moved that exact amount to the seller (paid) or the buyer (refunded).

The same checks can be run by hand: [`verify.md`](verify.md).

## 11. Off-chain checkers

- **Policy compiler (`policy/`, Haskell).** A pure function from a task spec to canonical
  terms and the policy hash, with keccak implemented in source. Its golden tests must match
  Solidity, TypeScript and live tasks. It never feeds the escrow; it is a second opinion.
- **Lean model (`lean/`).** The escrow state machine in core Lean 4, with theorems that a
  terminal task never leaves its state, reclaim needs expiry, invalid evidence keeps a task
  Open, capture requires a verified proof, and the seller never changes along any trace.
  The model is of the design, not a compilation of the Solidity.
- **Native policy hash (`native/`, C11).** Keccak-256 and the policy encoder with no
  dependencies and no allocation, and a `proof402-hash` CLI (one policy, a batch on stdin,
  or raw Keccak). Built with `-Wconversion -Werror`; tested under AddressSanitizer and
  UndefinedBehaviorSanitizer; a libFuzzer target for Linux; and a Go differential test
  against go-ethereum on random policies and every sponge block boundary.
- **Simulator (`simulator/`, Rust).** A seeded simulation of a buyer routing tasks across
  four sellers whose quality changes over time, comparing pay-on-proof with pay-on-request.
  Its output is labeled `proof402.sim/2`, served from `/sim/`, and never written into live
  tables.

## 12. Assurance

| Invariant | Where it is checked |
|---|---|
| Solvency: balance ≥ open holds + accrued fees | Foundry invariant fuzzing (`Invariants.t.sol`), `solvencyShortfall()` |
| Single terminal transition | Foundry; Lean `terminal_no_exit` |
| No early reclaim | Foundry; Lean `reclaim_needs_expiry` |
| Invalid evidence is neutral | Foundry; Lean `invalid_preserves_open` |
| Capture needs a pass | Foundry; Lean `capture_requires_verified` |
| Fixed recipient | Foundry (attacker-submitted evidence pays the seller); Lean `seller_never_changes`, `applyTrace_preserves_seller`; live heist endpoint |
| Policy binding | golden vectors in Solidity, TypeScript (agents and browser), Haskell and C; C differential test against go-ethereum; in-browser recomputation |
| Index answers are attributable | hybrid signatures on every answer (`sign_test.go`); the browser verifier checks a Go-made fixture (`inspector/test`) |
| API, MCP and console agree | `parity_test.go` (byte-for-byte), shared filter rules (`taskFilter.ts`, `FilterTasks`) |
| Names are shown only when checked both ways | `ccip_test.go` against a fake chain and gateway: wrong wallet, missing ENSIP-25 record, foreign `OffchainLookup` sender |
| Replay resistance | terminal states reject evidence; intake refuses consumed authorizations |
| Reentrancy | `nonReentrant` on every mutating escrow function; checks-effects-interactions |
| Bounded adjudication gas | `VERIFY_GAS_CAP`, `EXEC_GAS`, `MAX_CALLS`; gas-floor test |
| Token conservation (Tachi escrow, intake) | conservation fuzz tests |
| API edge behaviour | `indexer/edge_test.go`, `stream_test.go`, run with `-race` |

Counts: 93 Foundry tests, 7 Lean theorems, 13 Haskell tests, 49 Go tests, 54 Bun tests
(agents, inspector and the verify CLI), the C suite and the Rust simulator's tests. `scripts/test-all.sh`
runs every suite whose tool is installed and fails if any fails.

**Continuous integration** (`.github/workflows/ci.yml`) runs every suite on each push and
pull request in parallel jobs, with coverage for the contracts (Foundry, about 90% of
lines), the indexer (Go, about 64%) and the TypeScript, plus `gofmt`, `go vet`, the race
detector, a benchmark smoke run, the site build and its link check, the C code under
sanitizers and a 60-second fuzz run. `fuzz.yml` fuzzes the C parser for 15 minutes nightly,
keeping its corpus. No job holds a key: the tests run against fakes and pinned fixtures.

**Regression tests** (`scripts/regressions.sh`, its own CI job). Each pins a defect that was
found and fixed; the script fails if a named test no longer exists.

| Defect | Test |
|---|---|
| A rollback left the cursor past the gap, so the rows were never re-read | `TestRollbackRewindsCursorAtomically` |
| A lagging node or a failed header read was treated as a reorg | `TestIngestNotAReorg`, `TestIngestRollsBackARealReorg` |
| One bad RPC answer could roll the index back without limit | `TestIngestRefusesDeepRollback` (at most 1,000 blocks) |
| A forged `X-Forwarded-For` let one client dodge the rate limit | `TestEdgeIgnoresForgedClientHeaders` |
| One slow event-stream client stalled every other | `TestHubNeverBlocksOnASlowClient` |
| A claimed name could be shown without checking it back | `TestAgentsTwoWayNameRule`, `TestCCIPReadResolvesThroughGateway` |
| The signing keys were not readable from another origin | `TestAPIAnswersAreSigned` |
| Pooled compressors must never mix two answers | `TestGzipAnswersDecompressToSignedBytes` |
| `/x402` without a seller served the site's HTML | `TestMCPErrorsMirrorAPI` |
| `read_doc` for a file the server lacks read a nil entry | `TestReadDocMissingFile` |
| The MCP heist must count against the caller's own limit | `TestMCPHeistUsesTheGuard` |
| Filters must not change the unfiltered task listing the site reads | `TestTaskFilters` |
| Names did not resolve through the Basenames gateway (no ENSIP-10 `resolve`) | `test_ensip10Resolve` |
| A verifier that burns its gas must not capture or block a task | `test_Fact3_gasHoggingVerifierIsNeutral`, `test_gasStarvedAttemptRevertsLoudlyAndRecordsNothing` |
| Evidence replayed on a settled task | `test_replay_sameEvidenceCannotSettleTerminalTaskTwice` |
| Intake refunds after a keeper reclaimed on the escrow; cancelled authorizations | `test_refundAfterThirdPartyReclaimedOnEscrow`, `test_cancelledAuthorizationCannotDrainPendingRefunds` |
| Settled tasks were labeled "expired"; amounts truncated to cents; activity ages 10x off (0.2 s blocks) | inspector `test/units.test.ts` |
| The heist endpoint's pinned evidence drifting from the agents' known-invalid proof; Hedera writes without a gas ceiling; stock x402 clients rejecting an offer with an unknown scheme or over their spend cap | agents `test/units.test.ts` ("regressions") |

## 13. Trust boundaries

Contracts are the only settlement authority. Everything else observes or explains, and
fails closed for claims: losing ENS or an LLM must not stop settlement, and the system must
never claim a name resolved or a transaction finalized when it did not.

| Layer | Authoritative for | Never authoritative for |
|---|---|---|
| Contracts | terms, hold, verdict, terminal state, recipient, fee, deadline | names, presentation, aggregation |
| Indexer and API | a derived, replayable view; receipt assembly; signed statements of what it served | settlement; anything the chain does not say |
| Inspector | presentation; in-browser re-checks against the chain | anything it cannot re-check |
| Policy compiler, Lean model | independent checks of the design and the hash | the onchain hash or the deployed bytecode |
| ENS and registries | identity binding, checked both ways before use | payment destination (always `policy.seller`) |
| Simulator | labeled scenarios | live data |
| LLM narration | optional prose around facts computed by code | evidence, state, payouts |

## 14. Deployment

| Fly app | Runs | Holds |
|---|---|---|
| `proof402` (region `sin`) | indexer, API, edge, inspector build, simulator output; proxies `/x402` to the loop | the heist wallet key (gas only) and the answer-signing seed; SQLite on a volume |
| `proof402-loop` (`sin`, no public port) | the agent loop and the x402 sellers on `[::]:8402` over Fly's private network | the agent keys |

The public machine holds no agent keys. Images: `deploy/Dockerfile`, `deploy/loop.Dockerfile`.
Operating notes: [`operations.md`](operations.md).

## 15. Decision log

Attribution: **Team** = Team Proof402, the three people building it; **Agent** = the AI coding agents (Claude Code, OpenCode and others, across several models), proposing
and implementing under review. Superseded entries stay, marked as such.

| # | By | Decision |
|---|---|---|
| 1 | Team | The five facts are the success criterion; anything that threatens them is cut |
| 2 | Team | Stack: Bun for TypeScript, Go and Rust where they fit, Haskell for the pure policy compiler, Solidity with Foundry |
| 3 | Team | Fresh local wallets funded from faucets; keys only in a gitignored file, never printed |
| 4 | Team | Native Circle testnet USDC; a labeled mock only where native USDC cannot work |
| 5 | Team | LLM calls are narration only; every settlement path is deterministic |
| 6 | Team | Agent names as ENS names; one parent, `pay402.base.eth`, with `buyer/a/b` subnames |
| 7 | Agent | Monorepo, so a contract change, its bindings, vectors and proofs land in one commit |
| 8 | Agent | Onchain hold rather than an off-chain EIP-3009 authorization, so holds and refunds are visible transactions |
| 9 | Agent | Sandbox adjudication: a fresh challenge instance per attempt, gas-bounded (superseded in mechanism by 15) |
| 10 | Agent | Challenge bug: internal-credit/external-token mismatch, a two-call exploit |
| 11 | Agent | Policy hash computed on chain; Haskell and TypeScript mirror it; golden vectors bind them |
| 12 | Team | 1% fee on capture only, accrued in the escrow, swept by the treasury; no token |
| 13 | Agent | No OpenZeppelin dependency: minimal own ERC-20, guard and factory code, forge-std only, for a smaller trusted surface |
| 14 | Agent | Escrow sets `version` and `chainId` itself |
| 15 | Agent | Plain `new ChallengeVault()` instead of EIP-1167 assembly clones: the clone deployed empty code under Cancun; the property needed is a fresh instance, not the opcode |
| 16 | Team | `PLAN.md` as the plan of record; a code knowledge graph (graphify) for navigation, kept out of the repository |
| 17 | Agent | Gas floor in `submitEvidence`: a caught verifier revert let gas estimation lowball the transaction so the sandbox never ran; found by an end-to-end run with zero `SandboxAttempt` events |
| 18 | Team | Rules adopted from a design review: trust-boundary table (§13), fail-closed claims, receipt envelope v1, live and simulated data separated by run id and label, change control for contract fixes |
| 19 | Team + Agent | Name: Proof402 ("x402 pays on request; Proof402 pays on proof"); repository at `github.com/proof402`; golden hash unchanged by the rename |
| 20 | Team | Lean 4 model of the state machine as a separate, pure artifact |
| 21 | Team | Hedera leg settles in MockUSDC (HTS USDC needs per-recipient association, which breaks payouts); its HCS books show accounting, not earnings |
| 22 | Agent | Tachi task board under the 1M-gas cap; ledger-native gas tank; durable nonce allocator (rules in `PLAN.md` §7) |
| 23 | Team | Public deployment as two Fly apps; agent keys only on the private one |
| 24 | Agent | Heist endpoint signs with a gas-only wallet; guarded by cooldowns, caps and a gas floor; recorded-run fallback |
| 25 | Agent | x402 intake for stock `exact` clients: the intake is buyer of record and refunds the original payer; `exact` alone in `accepts` because stock clients reject unknown schemes |
| 26 | Agent | `AgentNameResolver` v2 with ENSIP-10 `resolve()`, after v1 failed through the Basenames CCIP gateway |
| 27 | Team | The name owner keeps `pay402.base.eth`; a delegated record writer edits only the agent names; owner transactions are signed in the owner's wallet |
| 28 | Agent | ERC-8004 identity subset on Tachi to fit the gas cap; the Tachi buyer refuses to pay unless registry, ENS consent and seller agree |
| 29 | Agent | x402 on Tachi via an evaluator escrow; the evaluator decides by recomputation |
| 30 | Team | Simulation v2: a market the buyer must learn (sellers change quality over time) rather than a fixed split; results labeled as assumption-driven |
| 31 | Team | Hardened HTTP edge: hashed-script CSP with Trusted Types, per-IP limits, method allow-list |
| 32 | Team | Live push over SSE instead of polling; ETag revalidation; precompressed static files |
| 33 | Team | Every task can be re-checked against the chain in the visitor's browser, without asking Proof402's server |
| 34 | Agent | Exact amounts everywhere (BigInt, no float rounding), after the in-browser check caught 0.099 shown as 0.09 |
| 35 | Team | Apache-2.0 licence |
| 36 | Team | Identity is the account (CAIP-10); names are opt-in claims, never assumed from configuration. Post-quantum safety belongs to the signing scheme (a smart-account wallet verifying a PQ signature), not to re-hashing the identifier |
| 37 | Team | Real addresses, not one hash-routed page: every console page has its own path, and the docs are static pages built from the repository's Markdown (old `#…` links redirect) |
| 38 | Team | Agents get Proof402 as an installable skill (`npx skills`, a Claude Code plugin) and a read-only remote MCP server; nothing an agent installs can sign or spend |
| 39 | Team | One answer per question: MCP tools call the HTTP routes in-process instead of reimplementing them, and every answer is signed with secp256k1 ECDSA and ML-DSA-65 together. The demo tools act from the project's keys through the site's guards; the caller's key is never involved |
| 40 | Team | ENS names are typed, not discovered: the connect page takes the name as input, suggests the wallet's primary name, and checks ownership live. Discovering every name a wallet holds needs historic log queries that keyless RPCs refuse |

### Change control for contract fixes

1. Record the defect and the decision here.
2. Add the regression test with the fix; re-run the Foundry suite and the policy parity checks.
3. Redeploy and re-verify the affected contracts; update `deployments/`.
4. Receipts from an older deployment keep their original addresses; they are never
   rewritten to look like the new one.
5. Re-run the live paths and check them in a browser.
