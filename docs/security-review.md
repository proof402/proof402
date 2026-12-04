# Security review

A review of everything in this repository: the contracts deployed on Base Sepolia, the
indexer (REST API, site, MCP server, heist endpoint), the agent loop and its x402 seller,
the `proof402-verify` package, CI, and the hosting configuration. Fixes landed as the
commits named in the table. One finding stays open because fixing it means redeploying the
escrow; it is listed as a limitation in the README.

## Method

- Every contract in `contracts/src/` and every public handler in `indexer/`, read line by line.
- Secrets: `gitleaks` over the full history, then every 64-hex string in a tracked file
  (1,508 of them) treated as a private key and its address compared with every address in
  the repository. No string controls a project address; the 6 gitleaks hits on `main` are a
  token address, a public Tachi asset id and code that names environment variables.
- Dependencies: `govulncheck` (indexer), `bun audit` (every package), and a production
  bundle of the agent loop to see which advisories are reachable from what runs.
- Measurements on Base Sepolia with `cast`: gas of a failing proof, the verifier's coin
  balance, live limits on the public endpoints.

## Findings

| # | Where | Finding | Severity | Status |
|---|---|---|---|---|
| 1 | `Proof402Escrow` | Anyone can use up a task's 1,000 proof attempts | Medium | Open: limitation 10 |
| 2 | indexer, `/mcp` | A batch of tool calls was charged as one request | Medium | Fixed, `a153aa5` |
| 3 | indexer, `/v1/agents` | Registration-file fetches could be redirected into the private network | Medium | Fixed, `e6f76bc` |
| 4 | indexer, `/v1/agents` | Work per refresh grew with the number of registered agents | Low | Fixed, `e6f76bc` |
| 5 | indexer, edge | IPv6 clients got a fresh rate-limit budget per address | Low | Fixed, `a153aa5` |
| 6 | indexer, `/x402/demo` | One visitor could use the whole day's live purchases | Low | Fixed, `a153aa5` |
| 7 | indexer, `/v1/csp-report` | Report fields were logged unquoted | Low | Fixed, `a153aa5` |
| 8 | `VaultExploitVerifier` | Public `verify` calls spend the verifier's sandbox coins | Low | Open: monitored |
| 9 | CI | Actions pinned by tag; a workflow input reached the shell unquoted | Low | Fixed, `72d7810` |
| 10 | indexer dependencies | GO-2026-6278 (gorilla/websocket), GO-2026-6974 (OpenTelemetry) | Low | Fixed, `b3ddab7` |
| 11 | `agents/` dependencies | 58 advisories in transitive packages | Info | Not reachable in production |

### 1. Anyone can use up a task's proof attempts

`submitEvidence` is open to any address, so relayers can submit for a seller, and each
task accepts at most `MAX_ATTEMPTS = 1000` proofs. A failing proof counts. Evidence that
does not decode fails inside the verifier for 54,323 gas, so filling a task's attempts costs
about 54 million gas: nothing on a testnet, about a dollar or two at Base mainnet prices.
After that, a correct proof can no longer be submitted and the buyer reclaims at the
deadline.

Funds stay safe: nothing is paid out, and the buyer gets the full hold back. The cost
is to the seller, whose work can no longer be paid. In the x402 flow the seller delivers
only after its capture is onchain, so the buyer gains nothing from it.

The fix needs a new escrow: count only attempts the seller authorized (sent by the seller,
or carrying the seller's signature over the evidence hash, which keeps relayers), or drop the
cap and let each submitter pay for its own failures. Until then, a seller can read
`attemptCount` before starting work.

### 2. MCP batches skipped the rate limit

`POST /mcp` accepts a JSON-RPC batch of up to 16 calls. The server answered each call
in-process against its own routes, behind the rate limiter rather than through it, so one
request token bought 16 API calls, including 16 `check_task_onchain` runs that each read the
chain through the server's RPC connection. Tool calls now pass through the edge as the
caller's own requests: a batch of 16 spends 16 tokens from the caller's bucket.
`TestMCPBatchSpendsCallerBudget` fails on the old wiring.

### 3. Registration files could point inside the private network

Registering an agent is permissionless, and `/v1/agents` fetches each agent's https
registration file. Go's default client follows redirects, including to plain `http`, so a
registration URL could redirect to an address inside Fly's private network (for example
the agent loop at `proof402-loop.internal:8402`), and the reply or the error would appear in
`/v1/agents`. The fetch now uses a client that refuses loopback, private (including
`fdaa::/16`), link-local, carrier-grade NAT and reserved addresses at dial time, after DNS
resolution, so DNS rebinding fails too, and redirects must stay on https.

### 4. Unbounded agent fan-out

`discover` started one goroutine per registered agent, each making several RPC reads and an
HTTP fetch, so anyone registering many agents grew the work of every refresh. It now reads the
first 256 agents, 8 at a time.

### 5. IPv6 address rotation

Rate limits, the heist guard and the stream caps key on the client address. A client with an
IPv6 /64, the usual allocation for one subscriber, could rotate through its 2^64 addresses
for fresh budgets. IPv6 clients are now keyed by their /64.

### 6. The live purchase budget

The seller's limits on `POST /x402/demo` are global (one purchase every 45 s, 60 a day),
so one visitor could use the whole day's budget in 45 minutes. The indexer now also allows
each visitor (IPv4 address or IPv6 /64) 10 live purchases a day, refilled one every 2.4
hours; a refusal has the seller's own shape (`fallback: true`), so the page shows a recorded
purchase.

### 7. CSP report logging

The CSP report handler printed the client-supplied `effective-directive` and `script-sample`
fields with `%s`, the directive unclipped, so a report could forge log lines. Every field is
now quoted and clipped.

### 8. Sandbox coins

`VaultExploitVerifier.verify` is public, so anyone can dry-run a proof, and each call moves
`sandboxFunding` (5 CCOIN) from the verifier into a fresh sandbox; a failing proof leaves it
there. The verifier holds 999,660 CCOIN, about 200,000 calls' worth, and the deployer can
mint more at any time. A future verifier would mint each sandbox's coins itself, so it
cannot run out.

### 9. CI

Third-party actions were referenced by tag, which their owners can move. Every action is now
pinned to a commit SHA, with the tag as a comment. The fuzz workflow interpolated its
`seconds` input into a shell command; it now arrives as an environment variable and must be
a number. Both workflows already had read-only tokens, no secrets and no
`pull_request_target` trigger.

### 10. Go dependencies

`govulncheck` reported two reachable advisories in indirect dependencies of go-ethereum.
The indexer reads its RPC over https and exports no telemetry, so neither was exploitable
here; both modules are updated and `govulncheck` reports none.

### 11. JavaScript dependencies in `agents/`

`bun audit` lists 58 advisories, all in transitive packages: protobufjs and
`@grpc/grpc-js` pinned by `@hashgraph/sdk`, axios pinned by `@sats-connect/core`, and the
wallet connectors under wagmi. A production bundle of the agent loop (`src/loop.ts`, what
the hosted worker runs) contains none of them. Of the flagged packages it includes zod
(inside `x402`, parsing this project's own seller's answers), valibot (inside
`bitcoinjs-lib`, which does not use the vulnerable regular expression) and `ws` (reached
only through viem's WebSocket transport, which the loop does not use). The packages that pin
the vulnerable versions run only in local scripts. `bun audit fix` within the declared
ranges raised the count, so the lockfile is unchanged. `inspector/` and `verify/` have no
advisories.

## Informational

- **The seller trusts the verifier the buyer names.** A buyer opening a task directly may name
  any verifier, including one that never passes. A seller checks the verifier before working;
  the x402 intake fixes the verifier in its immutables, and the seller re-reads every term
  from the chain before it starts.
- **Funds can be stranded in the intake.** If an x402 signature leaks and someone executes it
  directly on USDC, the funds reach the intake without a hold, and the intake has no rescue
  path. In x402 the signature travels only to the resource server, and `hold` refuses a
  consumed authorization rather than guess where its funds went.
- **Signature byte order.** `AgentRegistry.setAgentWallet` reads signatures as `(v, r, s)`
  rather than the usual `(r, s, v)`. Clients and tests use that order.
- **Tachi escrow.** The constructor does not bound `feeBps` (deployed: 100); `transfer`
  results are not checked because the token is the project's own test token, which reverts
  on failure. The evaluator is trusted by design (README limitation 7).

## Checked and sound

- **Escrow.** State changes before every external call, with a reentrancy guard on every
  mutating entry. A capture pays only the stored seller, once. Solvency accounting is
  covered by the invariant suite. The adjudication gas floor prevents a gas-starved
  neutral failure.
- **x402 intake.** The intake fixes the terms in its immutables, checks the balance delta
  of every hold and refuses consumed authorizations. A refund goes only to the stored payer.
- **Name resolver.** Writes are authorized by the live registry owner. Approvals are keyed
  to the granting owner, and `multicall` re-authorizes each call.
- **Indexer.**
  - Every SQL statement is parameterized.
  - Bodies are bounded, and POST is allowed only where a POST exists.
  - The heist endpoint has cooldowns, hourly and daily caps and a gas floor; its evidence is
    fixed and known to be invalid.
  - The CCIP-Read client follows only https gateways from the contract it called.
  - The site's CSP allows scripts from its own origin and hashed inline scripts only, and
    requires Trusted Types.
- **Site.** No raw HTML is rendered. Markdown comes from this repository at build time, and
  links built from registry data stay on fixed https hosts.
- **Seller.** It delivers only after the capture is onchain, and a malformed or invalid
  authorization fails before any gas is spent.
- **Hosting.**
  - The public app holds only the heist gas key and the answer-signing seed.
  - Agent keys live only in the private loop app, which exposes no public service.
  - No deployer, treasury or name-owner key is on the host.
  - Images run as non-root users.
  - `.dockerignore` keeps `.env`, `.local/` and `runtime/` out of the build context.
