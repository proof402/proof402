# PLAN.md

The plan of record for Proof402: what the system must guarantee, how it is built and
checked, where it stands, and the questions still open. The full design, with every
contract, flow and service, is in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). The
reference docs are indexed in [`docs/README.md`](docs/README.md).

## 1. The problem and the bet

x402 makes an HTTP request payable: the server answers `402 Payment Required`, the
client pays, the response arrives. Payment settles on delivery, not on correctness. That
is fine for a weather reading and wrong for an audit, a data job or a model run, where
the buyer cannot tell a good answer from a plausible one until later.

The bet: for any task whose success can be stated as a **deterministic predicate**, the
payment should wait for the predicate, not for the response. Proof402 holds the payment
in escrow, lets the seller submit evidence, replays the evidence in an onchain verifier,
and releases the money only on a pass. Nothing passes by the deadline → the buyer takes
everything back, without anyone's approval.

## 2. What must always be true (the five facts)

| # | Fact | Enforced by |
|---|------|-------------|
| 1 | **Terms fixed** before any work: seller, amount, verifier, target, invariant, deadline, hashed into `policyHash` | `createTask` stores the policy and its hash; the escrow overwrites `version` and `chainId` itself |
| 2 | **Funds held**: the buyer's maximum moves into escrow up front | `transferFrom` inside `createTask` |
| 3 | **Invalid fails**: bad evidence moves nothing and leaves the task open for more proofs | verifier runs in a fresh sandbox under a gas cap; a failed or reverting verify is neutral |
| 4 | **Valid captures**: a pass pays the *recorded* seller, exactly once, minus 1% | payout reads `policy.seller`, never `msg.sender`; terminal states are sticky |
| 5 | **Expiry reclaims**: after the deadline the full hold returns to the buyer | `reclaim` is permissionless after the deadline; no fee |

Every feature is judged against this table first. A change that weakens a row does not
ship, whatever else it adds.

## 3. How this is built

Proof402 is built by a team of three (Team Proof402) working with several AI coding agents
(Claude Code, OpenCode and others) across multiple models and many separate sessions. The
split is deliberate, and the decision log in `docs/ARCHITECTURE.md` §15
records who made each call.

- **The team decides.** Problem framing, scope and cut order; the five facts; chains,
  tokens and stack; what may be mocked and what must be real; key custody (`pay402.base.eth`
  stays in a team member's own wallet, which signs every owner transaction); when
  something is good enough to ship.
- **The agents draft and explore.** They write code and docs, lay out options with their
  trade-offs before a decision, run the checks, and report results they observed, not
  results they expect.
- **Nothing is accepted on an agent's word.** Every claim must be backed by one of:
  a Foundry test or fuzz invariant, a Lean proof, a cross-language golden vector, an
  onchain transaction, or a run in a real browser. Examples of what these checks caught:

  | Caught | By | Fix |
  |---|---|---|
  | EIP-1167 assembly clones deployed empty contracts under Cancun | Foundry suite | plain `CREATE` per attempt (decision 15) |
  | `eth_estimateGas` lowballed `submitEvidence`, so the sandbox never ran | end-to-end run: zero `SandboxAttempt` events | escrow refuses sub-cap adjudication gas (decision 17) |
  | the Basenames gateway needs ENSIP-10 `resolve()`, which v1 of our resolver lacked | resolving the names from Ethereum mainnet | `AgentNameResolver` v2 |
  | the strict CSP would have blocked the CCIP-Read name check before payment | CSP violation reports from a local run | `api.coinbase.com` in `connect-src` |
  | the site showed 0.09 USDC where the chain paid 0.099 | the in-browser verifier, on its first run | exact BigInt formatting everywhere |

- **Rules the agents work under.** No chain credentials in chat; keys are written only to
  gitignored files and never printed. Never edit `runtime/tachi-*.json` by hand. Never
  make a failing check pass by loosening an ownership or authorization check. Deploys are
  followed by a live check of the deployed thing.

## 4. Where it stands

| Area | State | Evidence |
|---|---|---|
| Escrow, verifier, sandbox challenge | live on Base Sepolia and Hedera 296; source-verified on Basescan | `deployments/`, `receipts/receipt-task-{A,B}-*.json` |
| Task board on Bitcoin signet (Tachi) | live, under Tachi's 1M-gas cap | `receipts/receipt-tachi-five-facts.json` |
| HTTP 402, stock `exact` clients | live: `Proof402X402Intake` turns an EIP-3009 authorization into a hold | `examples/x402-stock-client/`, `receipts/receipt-x402-exact-stock-client.json` |
| HTTP 402 on Tachi | live: `TachiX402Escrow` with an evaluator that recomputes the result | `receipts/receipt-tachi-x402.json` |
| Agent identity | ERC-8004 on Base and Tachi; ENS names `buyer/a/b.pay402.base.eth` with ENSIP-25/26/28/31 records | `bun run ens:verify`, `bun run tachi:registry check` |
| Always-on agents | Fly app `proof402-loop`: a full five-fact cycle on Base Sepolia every 20 minutes | the live Tasks page |
| Indexer + API | Go, reorg-aware, idempotent; SSE live push; hardened edge | `indexer/*_test.go` (49 tests, race detector clean) |
| Inspector | live at https://proof402.isworking.dev; every task can be re-checked against the chain in the visitor's browser | the "Check against the chain" panel |
| Signed answers, MCP | every API answer signed with secp256k1 and ML-DSA-65; the MCP tools return the same bytes as the routes | `indexer/parity_test.go`, `/.well-known/proof402-keys.json` |
| Native hashing | C11 keccak-256 and policy hash, equal to go-ethereum on 511 vectors; sanitizers and libFuzzer | `native/`, `indexer/native_test.go` |
| Assurance | 93 Foundry tests incl. invariant fuzzing; 7 Lean theorems; 13 Haskell golden tests; 49 Go and 54 Bun tests; every suite in CI | `docs/ARCHITECTURE.md` §12, `.github/workflows/` |

## 5. Open questions

Each entry states the problem, the options with their costs, and where the discussion
stands. They are written to be argued with, not executed blindly.

### 5.1 Which tasks can a deterministic verifier judge?

*Context.* Today's verifier answers one question: did calldata break an invariant in a
fresh sandbox? On Tachi, the evaluator recomputes a signal from public chain data. Both
work because the answer is a pure function of public inputs.

*Options.* (a) More sandbox predicates (balance floors, access-control breaks, oracle
deviation). (b) Recomputation verifiers for any job whose output is a function of
on-chain or content-addressed inputs. (c) Succinct proofs (zk) for jobs too expensive to
replay. (d) Optimistic verification with a challenge window for subjective work.

*Trade-offs.* (a) and (b) keep the guarantee exact but cover a narrow class. (c) widens
the class at the cost of a proving system per job type. (d) admits subjective work but
reintroduces a judge, which is what Proof402 removes.

*Where it stands.* (a) and (b) are live on testnets. (c) is the natural next class. (d) is
out of scope: if a human must judge, Proof402 is the wrong tool and should say so.

### 5.2 How independent must the evaluator be?

*Context.* In the Tachi x402 flow the buyer is its own evaluator. It decides by
recomputation, so it cannot lie without the lie being checkable, but it can stay silent
until expiry and take the refund.

*Options.* (a) A separate evaluator key run by a third party. (b) Anyone may trigger
`complete` by submitting a matching recomputation. (c) A small evaluator committee with a
threshold.

*Trade-offs.* (b) removes the silent-buyer problem with no new trust, but only for jobs
that are cheap to recompute onchain. (a) and (c) generalize, at the cost of liveness and
collusion assumptions.

*Where it stands.* Leaning (b) wherever recomputation fits in the gas budget, (a) otherwise.

### 5.3 Can evidence stay private?

*Context.* Evidence is calldata in a public transaction. For exploit tasks that publishes
the exploit when it is submitted, whether or not it passes. A buyer who opened a task
directly can also void it while a valid proof is on its way, since whichever transaction
is ordered first wins ([finding 21](docs/security-review.md#21-the-buyer-can-cancel-while-a-seller-works)).
Encrypting the evidence to the buyer does not help on its own: the verifier is a contract
and cannot hold a decryption key, so whoever holds the key would decide the outcome
instead of the verifier.

*Options.* (a) Commit, lock, reveal: the seller first commits
`keccak256(taskId, seller, evidence)`; while that commit is live (a short window, one per
submitter) `voidTask` is refused; the reveal runs the verifier and captures in the same
transaction. (b) A TEE verifier: the seller encrypts the evidence to an attested enclave,
which runs the same replay, signs the verdict and re-encrypts the evidence to the buyer.
(c) A zero-knowledge proof with verifiable encryption (a zero-knowledge contingent
payment): the seller proves that it knows evidence passing the task's predicate and that a
ciphertext encrypts that evidence to the buyer's key for this task. The escrow pays on the
proof, and only the buyer can decrypt. For the exploit predicate the proof replays the
exploit in a zkVM that runs the EVM.

*Trade-offs.* (a) keeps the verifier exact and closes the cancel race, but the evidence is
public once revealed. (b) is cheap and fast, and adds hardware trust. (c) is the clean
answer: the chain learns only that passing evidence exists, at the cost of a proving
system per predicate and proving time on every attempt. (b) and (c) both need (a)'s lock,
or a buyer could decrypt a pending submission and void first.

*Keys.* One encryption key per task, derived from the buyer's seed and a counter, so a
leaked or disclosed key exposes one task. Hybrid X25519 + ML-KEM-768 (X-Wing) through
HPKE, because a ciphertext can be stored now and decrypted later. Only the key's hash goes
into the terms. On the native scheme the buyer chooses `salt`, and a fresh key's hash
serves as one, so the policy hash binds the key without changing its four
implementations. On the x402 path the intake derives `salt` from the payer and the
authorization nonce, so private evidence is a native-scheme feature. The key itself (1,184
bytes for ML-KEM-768) travels in the 402 offer or in calldata, not in storage. A proof
only has to be sound when it is checked, so a pairing-based proof wrapper is acceptable
today; a STARK verified directly onchain is post-quantum, but its cost in gas would strain
the 3,000,000-gas cap on `verify`.

*Where it stands.* Open. (a) needs a new escrow version and an update to the Lean model.
(b) and (c) are new verifier contracts on top of it, since the escrow already accepts any
`IProof402Verifier`. The receipts already separate the evidence hash from the evidence, so
none of the three needs a schema change.

### 5.4 Is a full hold per task acceptable?

*Context.* Each task escrows its maximum. An agent running a thousand small jobs locks a
thousand maximums.

*Options.* (a) Keep full holds; they make facts 2 and 5 visible onchain. (b) A buyer
balance in escrow with per-task reservations. (c) EIP-3009 authorizations held off-chain
until capture (closer to raw x402, but expiry becomes invisible).

*Trade-offs.* (b) keeps the visibility with less capital locked, at the cost of a more
complex solvency invariant. (c) was rejected for the core design (decision 8) because
nothing moves on expiry, so nothing can be shown.

*Where it stands.* (a) until (b) has its own invariant tests and a Lean model.

### 5.5 Who may publish a verifier?

*Context.* We deploy the verifier and the challenge ourselves (trusted setup, stated in
the README).

*Options.* (a) Curated list. (b) Permissionless verifiers whose bytecode hash and version
are part of the policy hash, so a buyer commits to an exact verifier. (c) Bonded
verifiers that lose a stake if shown wrong.

*Where it stands.* (b) is already half true: `verifier` is in the policy, and receipts name
the verifier's version only when it is the deployment's own (any other is marked
unrecognized, and fails the chain checks). What is missing is discovery and a review process.

### 5.6 How should another agent check a task?

*Context.* The site can re-check any task against the chain in the visitor's browser
(`inspector/src/verify.ts`). An agent cannot use a web page.

*Options.* (a) Publish the same checks as a package plus a CLI
(`proof402-verify <task>`). (b) Expose them as an MCP tool. (c) Both, sharing one module.

*Where it stands.* Both. (b): `check_task_onchain` on the MCP server (and
`GET /v1/tasks/{chain}/{id}/check`) runs eight checks, reading through the server's own RPC
connection. (a): `proof402-verify` (`verify/`) runs the site's eight checks against the
chain's public RPC and also verifies the API's signatures; it bundles
`inspector/src/verify.ts` at build time, so the browser and the command line share one
module.

### 5.7 What is an agent's identity when it has no name?

*Context.* Names (ENS) are an identity layer, and they must be claimed explicitly. An
agent without a registry entry must not be shown under a configured name, because that name
would be assumed rather than claimed.

*Options.* (a) The account itself, as CAIP-10 `eip155:<chain>:<address>`. (b) A fresh hash
of the account under a post-quantum hash (SHA-3, BLAKE3). (c) A random identifier.
(d) A registry-assigned id (ERC-8004 `agentId`).

*Trade-offs.* (a) needs no setup and is what settlement pays. (b) adds nothing: the address
is already a hash of the public key (the last 160 bits of its keccak-256), and the quantum
exposure is the ECDSA key behind it, which re-hashing the address cannot fix. (c) cannot be verified against anything.
(d) is verifiable, but only once an agent registers.

*Decision.* (a) by default, (d) and an ENS name as explicit claims on top (decision 36). The
post-quantum path is a smart-account wallet that verifies an ML-DSA or SLH-DSA signature; the
identity format survives that change because it is still an address.

### 5.8 What feedback goes back to Tachi?

*Context.* Four ledger behaviours need workarounds (see §7): the co-sign funding
index keyed on the original L1 outpoint, change-address ownership for `TRANSFER`, the
EVM clock lag, and the nonce a failed broadcast still consumes. Each is exercised, with its
workaround, in `agents/src/tachi/`.

*Where it stands.* Not yet reported. Each report will carry its repro and the workaround shipped here.

## 6. Commands

```bash
cd contracts && forge test                        # 93 tests, incl. invariant fuzzing
cd lean && lake build                             # state-machine proofs
cd policy && cabal test                           # Haskell golden vectors
cd agents && bun run golden                       # TS == Solidity policy hash
cd indexer && go test -race ./...                 # API, edge, stream, guard, signatures, MCP parity
cd native && make test                            # C hashing under ASan and UBSan
scripts/test-all.sh                               # every suite whose tool is installed
scripts/regressions.sh                            # named regression tests only
cd agents && PROOF402_NETWORK=anvil bun run demo  # five facts end-to-end on a local chain
cd inspector && bun run dev                       # the site on 127.0.0.1:5173
flyctl deploy --app proof402 --remote-only        # public site + API
```

## 7. Tachi ledger rules (encoded in `agents/src/tachi/`)

- The co-sign funding index keys on the vault's **original L1 deposit outpoint** for every
  spend, not only the first.
- A `TRANSFER`'s inputs must be owned by the transaction's own **raw pubkey**; change goes
  to the raw-key bech32m address (change to the vault NUMS key or a tweaked P2TR key cannot
  be spent by the sender).
- The EVM block clock lags wall-clock time by about 100 s; expiry logic anchors on the
  receipt's `block_time` and polls with free simulations.
- Balance top-ups use the ledger-native `DEPOSIT` (gas tank).
- Nonces are reserved and strictly increasing per owner; a failed broadcast still consumes
  its nonce. Allocator state lives in `runtime/tachi-nonces.json`.

## 8. Wallets (public addresses only)

```
DEPLOYER      0x531b08fAA85d2CeEe74356176dF30C5277ef3b37
BUYER         0x1090551dc7c65d06E2119d2d20993D2fd0934324
SPECIALIST_A  0xd06d3C60fb0A60b9526F53409482d1fC9b53D5ba
SPECIALIST_B  0x1254205b25B8fa17546Ed70aDD7b7e1e9a7cd008
HEIST (gas)   0x3E2DF86Daf10821B0D6ce9135f29A7275Fa360B3
```

## 9. Release checklist

- [x] Five facts reproduced on Base Sepolia, Hedera 296 and Tachi signet, with receipts
- [x] Foundry suite green; contracts source-verified; addresses in `deployments/`
- [x] Policy golden vectors equal across Solidity, TypeScript and Haskell
- [x] Indexer restart and replay are idempotent (no duplicate attempts)
- [x] Live and simulated data separate in storage and on the page
- [x] Settlement path runs without an LLM key and without ENS resolution
- [x] No secrets in the repository or its history (gitleaks + key-derivation sweep)
- [x] Every task on the site re-checks against the chain from a clean browser
- [x] CI runs every suite, with coverage and the regression job, on each push
- [x] All public links checked from a clean browser once the repository is public
- [x] Security review of the contracts, services and configuration; fixes merged, open items listed in `docs/security-review.md`

## 10. Handoff — resuming this build

**Nothing in the repository is half-finished.** `main` is clean and pushed, and every
suite in §6 passes. If you are picking this up cold: read [`README.md`](README.md) for
what the system is and its live links, [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
for why it is shaped this way, then this file.

### Verify it in five minutes

```bash
scripts/test-all.sh                              # every suite whose tool is installed
curl -fsS https://proof402.isworking.dev/health  # live index: head, cursor, staleness
cd inspector && bun run dev                      # the site on 127.0.0.1:5173
```

### Navigate with the knowledge graph, not grep

The repo is large and spans eight languages. A graphify graph of the code and documents lives
in `graphify-out/` (generated, untracked — never edit it by hand; rebuilds back it up by
date). Use it before searching:

```bash
graphify query "how does capture pay the recorded seller"   # semantic search
graphify explain "Proof402Escrow"                           # a node and its neighbours
graphify path "Proof402Escrow" "TachiTaskBoard"             # how two things relate
graphify update .                                           # after code edits (no API cost)
graphify update . --force                                   # if the node count shrank
```

The graph is above 5,000 nodes, so `graph.html` is the aggregated community view; run with
`--obsidian` when node-level detail matters. `graphify-out/GRAPH_REPORT.md` names the
communities if you want a map before a query. If `graphify-out/needs_update` exists, a
document change is waiting on semantic re-extraction: run `/graphify --update` before
trusting the graph's prose nodes (code edits are picked up by `graphify update` alone).

### Rules that keep the five facts true

- A change that weakens a row of §2 — including by loosening an ownership or authorization
  check to make something pass — does not ship.
- Tachi ledger behaviour is subtle: read §7 before touching `agents/src/tachi/`, and never
  edit `runtime/tachi-*.json` by hand. Nonces are durable; a failed broadcast still spends
  one.
- Deploys are followed by a live check of the deployed thing, never by the deploy's exit
  code alone.

### Outside the repository

- Credentials are in gitignored `.env` files. If the repository changes hands, rotate the
  deployer, buyer and seller keys rather than passing them on.
- The security review's open items are deliberate and listed in
  [`docs/security-review.md`](docs/security-review.md) (8, 19, 21, and the residue of 1);
  nothing else is known to be open.
