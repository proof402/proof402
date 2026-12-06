# Security review

A review of everything in this repository: the contracts deployed on Base Sepolia, the
indexer (REST API, site, MCP server, heist endpoint), the agent loop and its x402 seller,
the `proof402-verify` package, CI, and the hosting configuration. It was done in two passes;
the second went deeper into the contracts, the seller and the hosting. A third pass (#6)
re-read the repository and its full history, pull request refs included, and found 15. A
fourth pass, against the deployed service, its live answers and the local tools, found
16–20, and a check of the documents against the contracts found 21. Each finding names the fix that landed, with its commit, and the alternatives that
were weighed. Three findings remain open by design (8, 21, and the residue of 1 in the replaced
escrow), and one is open as a recommendation for the hosting (19).

## Method

- Every contract in `contracts/src/` and every public handler in `indexer/`, read line by line;
  the C hashing and policy code in `native/` read for memory safety.
- `forge lint` over the contracts. Each warning was read at its site; the ones that matter are
  findings or informational items below, and the rest are listed under "Lint".
- Foundry tests written for the findings (93 in all, including the invariant suite), Go tests
  for the indexer fixes (49), and live attacks against the deployed service before and after
  each fix.
- `semgrep` over the Go, TypeScript and Solidity sources; its results were false positives or
  are covered below.
- Secrets: `gitleaks` over the full history, then every 64-hex string in a tracked file
  (1,508 of them; 2,297 in the fourth pass) treated as a private key and its address compared with every address in
  the repository. No string controls a project address; the 6 gitleaks hits on `main` are a
  token address, a public Tachi asset id and code that names environment variables.
- Dependencies: `govulncheck` (indexer), `bun audit` (every package), and a production
  bundle of the agent loop to see which advisories are reachable from what runs.
- Measurements on Base Sepolia with `cast`: gas of a failing proof, solvency of both escrows,
  the verifier's coin balance, live limits on the public endpoints.
- Hosting: TLS versions, response headers, DNS (DNSSEC, CAA), public IPs of both Fly apps,
  and the repository's security settings (read only).

## Findings

| # | Where | Finding | Severity | Status |
|---|---|---|---|---|
| 1 | `Proof402Escrow` | Anyone could use up a task's 1,000 proof attempts | Medium | Fixed, `d11ef0d`; redeployed, `2f6f1aa` |
| 2 | x402 seller | A paid answer could be fetched again by anyone who read the payment onchain | Medium | Fixed, `2f4fa77` |
| 3 | indexer, `/mcp` | A batch of tool calls was charged as one request | Medium | Fixed, `a153aa5` |
| 4 | indexer, `/v1/agents` | Registration-file fetches could be redirected into the private network | Medium | Fixed, `e6f76bc` |
| 5 | indexer, `/v1/agents` | Work per refresh grew with the number of registered agents | Low | Fixed, `e6f76bc` |
| 6 | indexer, edge | IPv6 clients got a fresh rate-limit budget per address | Low | Fixed, `a153aa5` |
| 7 | indexer, `/x402/demo` | One visitor could use the whole day's live purchases | Low | Fixed, `a153aa5` |
| 8 | `VaultExploitVerifier` | Public `verify` calls spend the verifier's sandbox coins | Low | Open: monitored |
| 9 | `proof402-verify` | Text from the API reached the terminal with its control characters | Low | Fixed, `17ddb04` |
| 10 | indexer, `/v1/csp-report` | Report fields were logged unquoted | Low | Fixed, `a153aa5` |
| 11 | CI | Actions pinned by tag; a workflow input reached the shell unquoted | Low | Fixed, `72d7810` |
| 12 | operations | The documented deploy of the agent loop built nothing and exited 0 | Low | Fixed, `7629f4a` |
| 13 | indexer dependencies | GO-2026-6278 (gorilla/websocket), GO-2026-6974 (OpenTelemetry) | Low | Fixed, `b3ddab7` |
| 14 | `agents/` dependencies | 58 advisories in transitive packages | Info | Not reachable in production |
| 15 | `hedera-setup` | Other web pages could overwrite the Hedera credentials in `.env` | Low | Fixed, `1c01d7f` |
| 16 | indexer, site, `proof402-verify` | A task judged by any verifier got this deployment's verifier version and passed every check | Medium | Fixed, `a8fba39`; the CLI from 0.1.1, `688d894` |
| 17 | `ens/` setup page | Code from a CDN ran beside the name owner's wallet; the server listened on every interface | Medium | Fixed, `42beb2e` |
| 18 | indexer, `/v1/heist` | The heist attacked any task id, including one with a verifier that passes everything | Low | Fixed, `a8fba39`, `bdc0a60` |
| 19 | hosting | The seller is reachable from other apps in the same Fly organization | Low | Open: recommendation |
| 20 | repository | `main` allowed force pushes and required no checks | Low | Fixed in the repository's rulesets |
| 21 | `Proof402Escrow` | A buyer can void a task it opened directly until the deadline, even while a seller works | Low | Open: by design |

### 1. Anyone could use up a task's proof attempts

`submitEvidence` is open to any address, so relayers can submit for a seller. The first
escrow capped each task at `MAX_ATTEMPTS = 1000` proofs from all submitters together, and a
failing proof counted. Evidence that does not decode fails inside the verifier for 54,323
gas, so filling a task's attempts cost about 54 million gas: nothing on a testnet, a dollar
or two at Base mainnet prices. After that, the seller's correct proof was refused and the
buyer reclaimed at the deadline. Funds were never at risk; the seller lost its pay.

**Fix.** The cap is now per submitter: `attemptsBy[taskId][submitter]`, each at most 1,000.
A stranger's failures use up only the stranger's own attempts. Submission stays open, so
relayers still work, and `attemptCount` remains as a total over all submitters (it saturates
rather than wraps). `test_strangerCannotUseUpTheSellersAttempts` fills a stranger's 1,000
attempts, then pays the seller with one correct proof; it fails on the old escrow.

**Deployment.** The escrow is immutable, and so is the x402 intake's escrow address, so both
were redeployed (`agents/src/escrow-upgrade.ts`). The new escrow numbers tasks from 1001
(a constructor argument), so a task id names one escrow on the chain. The old escrow is
listed under `previousEscrows` in `deployments/basesepolia.json`. The indexer keeps reading
it (`-previous-escrow`), so tasks 1 to 134 stay on the site and pass every check, and the
agent loop still reclaims its expired holds there. The same escrow code is deployed on Base mainnet,
settling in Circle USDC (`deployments/escrow-basemainnet.json`, source verified on Basescan).
Verified live: the public heist's failing
proof on task 1001 counts against the attacker (`attemptsBy = 1`), and the seller's count
stays 0.

**Alternatives considered.**
- *Count only attempts the seller authorized*: sent by the seller, or carrying its signature
  over the evidence hash. It is the tightest rule, but every relayer would need the seller's
  signature, which adds an off-chain step to the simplest flow.
- *Drop the cap*: each submitter already pays for its own failures. The cap still bounds what
  one address can add to a task's history, which the indexer and the site serve in full.
- *Restrict submission to the seller*: simplest, but it removes relayers and gas sponsorship.
- *Mitigate without a redeploy*: the seller reads `attemptCount` before working. This only
  detects the attack after it happens, so it is not a fix.

**Residue.** Open tasks left in the old escrow keep the old rule until their deadlines
return the holds. Each address can still fail 1,000 times on one task, so many addresses
can make a task's proof list long (see "Informational").

### 2. The seller served a paid answer to anyone who could name the payment

The x402 seller caches each delivered answer so a client that retries gets it again. The
cache was keyed by the payment, and every part of that key is public:

- an `exact` payment by its payer and nonce, both in the intake's `Held` event;
- a native (`proof402-escrow`) payment by its task id.

The cache was checked before any verification. A request with a valid payer and nonce but a
junk signature got the paid answer back with HTTP 200; this was reproduced live.

**Fix.**
- **`exact` payments.** A cached answer is served again only for the identical `X-PAYMENT`
  bytes, within five minutes of delivery. Any other request naming a used payment gets 402
  "already used". The signature in those bytes is public once the hold is onchain, so the
  window is short.
- **Native payments.** These now carry the buyer's EIP-191 signature over
  `proof402-x402/v1\n<resource>\n<taskId>`. The seller checks it against the task's onchain
  buyer, both before working and before serving a cached answer. The signature never goes
  onchain.
- Cached answers expire after an hour.

Verified live:
- Replaying a stranger's `exact` payment: 402.
- Native request with the buyer's signature: 200.
- Native request with a forged signature: 402.
- Native request with no signature: 402.

**Alternatives considered.**
- *No replay at all*: safest, but a client whose connection drops after paying loses the
  answer it paid for.
- *A bearer token in the first response*: works only for clients that know about it; stock
  x402 clients do not.
- *Encrypting the answer to the payer*: there is no key to encrypt to without an extra step
  from the buyer.

### 3. MCP batches skipped the rate limit

`POST /mcp` accepts a JSON-RPC batch of up to 16 calls. The server answered each call
in-process against its own routes, behind the rate limiter rather than through it. So one
request token bought 16 API calls, including 16 `check_task_onchain` runs that each read
the chain through the server's RPC connection.

**Fix.** Tool calls now pass through the edge as the caller's own requests, so a batch of 16
spends 16 tokens from the caller's bucket. `TestMCPBatchSpendsCallerBudget` fails on the old
wiring.

**Alternatives considered.** Refusing batches would break JSON-RPC clients that use them,
and a separate MCP budget would be a second limit to tune for no gain.

### 4. Registration files could point inside the private network

Registering an agent is permissionless, and `/v1/agents` fetches each agent's https
registration file. Go's default client follows redirects, including to plain `http`. So a
registration URL could redirect to an address inside Fly's private network, for example the
agent loop at `proof402-loop.internal:8402`, and the reply or the error would appear in
`/v1/agents`.

**Fix.** The fetch uses a client that refuses, at dial time and after DNS resolution:
loopback, private (including `fdaa::/16`), link-local, carrier-grade NAT and reserved
addresses. So DNS rebinding fails too, and redirects must stay on https.

**Alternatives considered.** An allowlist of hosts would block legitimate agents. Checking
the hostname before the request would miss DNS rebinding.

### 5. Unbounded agent fan-out

`discover` started one goroutine per registered agent, each making several RPC reads and an
HTTP fetch, so anyone registering many agents grew the work of every refresh.

**Fix.** It reads the first 256 agents, 8 at a time.

**Alternative.** Paging the agent list in the API; that is worth it only once real
registrations exceed the cap.

### 6. IPv6 address rotation

Rate limits, the heist guard and the stream caps key on the client address. A client with an
IPv6 /64, the usual allocation for one subscriber, could rotate through its 2^64 addresses
for fresh budgets.

**Fix.** IPv6 clients are keyed by their /64.

**Alternative.** Keying by /48 would be stricter but would put whole organisations in one
bucket.

### 7. The live purchase budget

The seller's limits on `POST /x402/demo` are global: one purchase every 45 s, 60 a day. One
visitor could use the whole day's budget in 45 minutes.

**Fix.** The indexer also allows each visitor (IPv4 address or IPv6 /64) 10 live purchases a
day, refilled one every 2.4 hours. A refusal has the seller's own shape (`fallback: true`),
so the page shows a recorded purchase.

**Alternative.** A CAPTCHA would stop scripts but adds friction for every visitor.

### 8. Sandbox coins

`VaultExploitVerifier.verify` is public, so anyone can dry-run a proof. Each call moves
`sandboxFunding` (5 CCOIN) from the verifier into a fresh sandbox, and a failing proof leaves
it there. The verifier holds over 999,000 CCOIN, about 200,000 calls' worth, and the
deployer can mint more at any time.

**Alternatives for a future verifier.**
- Mint each sandbox's coins in the call and burn what is left, so it cannot run out.
- Or make `verify` callable only by the escrow, at the cost of losing public dry runs.

### 9. Terminal escapes in the CLI

`proof402-verify` already stripped control characters from error messages and check
details. It printed the task state and the signing key id as received, so a hostile API
(`--api`) could send escape sequences that rewrite the terminal, for example to hide a
failed check.

**Fix.** Both now pass through the same filter. A test serves a task whose state is an escape
sequence and asserts that nothing below 0x20 (except newline) or in the C1 range reaches
the output. The fix shipped before the first release, so every published version (0.1.0 on) has it.

### 10. CSP report logging

The CSP report handler printed the client-supplied `effective-directive` and `script-sample`
fields with `%s`, the directive unclipped, so a report could forge log lines.

**Fix.** Every field is now quoted and clipped.

### 11. CI

Third-party actions were referenced by tag, which their owners can move. The fuzz workflow
also interpolated its `seconds` input into a shell command.

**Fix.**
- Every action is pinned to a commit SHA, with the tag as a comment.
- The `seconds` input arrives as an environment variable and must be a number.

Both workflows already had read-only tokens, no secrets and no `pull_request_target` trigger.

### 12. A deploy that did nothing

`docs/operations.md` gave `flyctl deploy --config deploy/fly.loop.toml --remote-only` for the
agent loop. The config names no Dockerfile, so flyctl printed an error, built nothing and
exited 0. A security fix to the seller looked deployed but was not; the live re-test caught
it.

**Fix.** The command names `deploy/loop.Dockerfile`.

**Alternative.** Adding a `[build]` section to `fly.loop.toml`; the explicit flag keeps the
config usable for both images.

### 13. Go dependencies

`govulncheck` reported two reachable advisories in indirect dependencies of go-ethereum.
The indexer reads its RPC over https and exports no telemetry, so neither was exploitable
here.

**Fix.** Both modules are updated, and `govulncheck` reports none.

### 14. JavaScript dependencies in `agents/`

`bun audit` lists 58 advisories, all in transitive packages:
- protobufjs and `@grpc/grpc-js`, pinned by `@hashgraph/sdk`;
- axios, pinned by `@sats-connect/core`;
- the wallet connectors under wagmi.

A production bundle of the agent loop (`src/loop.ts`, what the hosted worker runs) contains
none of them. Of the flagged packages it includes three, none reachable:
- zod, inside `x402`, parsing this project's own seller's answers;
- valibot, inside `bitcoinjs-lib`, which does not use the vulnerable regular expression;
- `ws`, reached only through viem's WebSocket transport, which the loop does not use.

The packages that pin the vulnerable versions run only in local scripts. `bun audit fix`
within the declared ranges raised the count, so the lockfile is unchanged. `inspector/` and
`verify/` have no advisories.

### 15. Other web pages could overwrite the Hedera credentials

`hedera-setup/server.ts` binds `127.0.0.1`, but any page the developer's browser opens
while it runs can still POST to `/api/save-hedera`. A `text/plain` body is a CORS simple
request: no preflight runs, the browser only hides the response, and the server parsed
the body anyway. So a hostile page, or a DNS-rebound name, could replace the Hedera account
and private key in `.env` with a testnet account it controls. That erased the developer's
key, and later Hedera deploys would have run from the attacker's.

**Fix.** The save answers 403 unless `Origin` is the page's own (`127.0.0.1` or
`localhost`, port 4310); requests without one (curl) still work. Verified live: a POST
from another origin, or from `null`, is refused before its body is read.

**Alternative.** Requiring `Content-Type: application/json` forces a preflight that the
server never answers, which stops other sites. But a rebound page is same-origin to the
browser and needs no preflight, while it still carries its own `Origin`.

### 16. Any verifier got Proof402's name

The escrow accepts whatever verifier a task's buyer names. Anyone could open a task on the
project's escrow naming a contract that passes every proof, submit a proof, and capture.
Proof402 then vouched for that task:
- its receipt named this deployment's verifier version (`vault-exploit-v1`), signed by the
  indexer's answer key;
- `GET /v1/tasks/{chain}/{id}/check`, the site's "Check against the chain" and
  `proof402-verify` passed every check, because each compared the task with the chain and
  never asked whose verifier the chain named.

So "captured, signed, 8 of 8 checks" could describe work nobody checked.

**Fix.**
- Receipts state the verifier version only when the task names this deployment's verifier;
  otherwise `verifier_version` is `unrecognized: not this deployment's verifier`.
- `/check` adds a check that the stored verifier is this deployment's (8 checks now).
- The site and the CLI compare the task's verifier with `verifier.address` in
  `deployments/basesepolia.json`, in the same first check as the escrow address; a task
  under another verifier fails it, with a message saying Proof402 never checked its proofs.
- `/health` and task summaries name the verifier, and the task page flags a foreign one.
- `docs/verify.md` adds the step for a manual check with `cast`.

`proof402-verify` 0.1.0 lacks the check; 0.1.1 has it. Verified live: task 1004 still gets
`vault-exploit-v1` and passes all 8 checks; in the tests, a task naming another verifier gets
the `unrecognized` version and fails the first check.

**Alternative.** An allow-list of verifiers in the escrow would stop such tasks being
opened, but the escrow is deployed and immutable, and a buyer choosing its own verifier is
part of the design (see Informational).

### 17. A CDN beside the name owner's wallet

`ens/index.html` is the local page the owner of `pay402.base.eth` uses to create the agent
subnames and delegate record writing. It imported viem from `esm.sh` with no integrity
check, then had the owner's wallet sign transactions it built. Whoever controlled that CDN
response could change the calldata or the recipient of the gas top-up, and the wallet prompt
would show only an opaque transaction to a familiar contract. `ens/serve.ts` also listened on
every interface, so anyone on the same network could load (and race) the page.

**Fix.**
- viem is pinned in `ens/package.json` and `ens/bun.lock`, bundled by `serve.ts` at start,
  and served as `/viem.js`; nothing loads from a CDN.
- The page is served with a CSP: scripts from its own origin and its one inline script by
  hash, connections only to Base's public RPC, no framing, no forms. The inline `onclick`
  handlers became listeners so the CSP needs no `unsafe-inline`.
- The server binds `127.0.0.1` only.

Verified in Chrome: the page loads with no CSP violations or script errors.

**Alternative.** Subresource Integrity on the esm.sh URL would pin one response, but esm.sh
builds on demand and its output can change between builds, which would break the page
without warning.

### 18. The heist attacked any task

`POST /v1/heist` took any task id and submitted the fixed invalid proof from the project's
attacker wallet. Against a task whose buyer named a pass-everything verifier, that proof
would be accepted: the public demo would report a forged proof passing, from the project's
own key. Against a task that could no longer take proofs (settled, expired, missing), the
transaction was still broadcast with its fixed 4.5M gas limit and reverted at the wallet's
cost.

**Fix.** Before sending, the server reads the task from the escrow and refuses with `400`
and `verdict: "refused"` unless it is Open, before its deadline, and judged by this
deployment's verifier. The site aims only at such tasks, on the current escrow, choosing the
one with the most time left. Verified live: a settled task and an expired one are refused
with no transaction; task 1001 still takes the forged proof and rejects it onchain.

**Alternative.** A fixed heist target in the server's configuration would be simpler but
needs a redeploy whenever the agent loop opens a new target task.

### 19. The seller on the private network

The agent loop's seller listens on `[::]:8402` in the `proof402-loop` app, which has no
public IP. Fly's private network spans the organization, and the organization also holds two
unrelated apps. Code in either could call the seller directly, skipping the indexer's
per-visitor budget, and use the seller's global daily allowance of live purchases. The
public demo would then show recorded purchases for the rest of the day. No funds are at
risk: purchases spend the loop's own testnet USDC within the same global cap.

**Recommendation.** Move the two Proof402 apps to an organization of their own, or have the
indexer send a shared secret header that the seller requires.

### 20. Branch protection

`main` required signed commits (administrators included) and could not be deleted, but force
pushes were allowed and no status check was required. A stolen token with push access
could rewrite history or land a change with failing CI.

**Fix.** Two repository rulesets on the default branch:
- force pushes are refused for everyone;
- the ten CI jobs must pass. Repository administrators may bypass this rule, so the
  maintainers can still push fixes to `main` directly; pull requests, Dependabot's included,
  and pushes from anyone else must pass CI first.

**Alternative.** Requiring CI with no bypass would also stop a stolen administrator token,
but every change, however small, would then need a pull request and a full CI run.
Required reviews add little for a team this small.

### 21. The buyer can cancel while a seller works

`voidTask` lets the buyer of a task it opened directly cancel it at any time before the
deadline: after failed proofs, while a seller is still working, or in the same block as a
valid proof. Whichever transaction is ordered first wins. If the void lands first, the full
hold returns to the buyer and the seller's `submitEvidence` reverts with "task not open",
leaving its evidence public in the reverted transaction. No row of the five facts breaks
(nothing pays without a passing proof, and nothing pays twice), but a seller on the native
scheme carries the risk of working on a task that is then cancelled.

Holds made through the x402 intake are not exposed: the intake is their buyer of record and
has no path to `voidTask`, so they end only by a capture or by `refund` after the deadline.

**Options for a later escrow version.** Lock cancellation once the first proof arrives or
once the seller accepts the task, or pay the seller a cancellation fee. Each changes the
deployed escrow, so none is applied; the rule is stated in
[`integrate.md`](integrate.md), the agent skill and the README's limitations.

## Informational

- **The seller trusts the verifier the buyer names.**
  - A buyer opening a task directly may name any verifier, including one that never passes,
    so a seller checks the verifier before working. The reverse case, a verifier that
    always passes, is finding 16.
  - The x402 intake fixes the verifier in its immutables, and the seller re-reads every term
    from the chain before it starts.
- **A hostile verifier can make an attempt revert instead of fail.** The escrow calls the
  verifier under a 3M gas cap inside try/catch. A verifier that returns megabytes of data
  makes the copy cost the escrow's remaining gas, and the call reverts. Nothing moves and
  the buyer chose that verifier, so the only effect is on that buyer's own task.
- **Long proof lists.** Each address may submit 1,000 proofs per task, so many addresses
  together can make one task's proof list long. The cheapest failing proof (evidence that
  does not decode) costs its sender about 54,000 gas; one that runs the sandbox, about
  470,000.
  - `GET /v1/tasks/{chain}/{id}/attempts` returns the list in full.
  - `attemptCount` saturates at 65,535, past which the site's proof-count check would
    disagree with the indexer.
  - Alternative if it ever matters: page the attempts endpoint.
- **Funds can be stranded by a front-run authorization.** If an x402 authorization leaks and
  someone executes it directly on the token, the funds reach the intake (or, on Tachi,
  `TachiX402Escrow`) without a hold, and neither contract has a rescue path. In x402 the
  authorization travels only to the resource server, and `hold` refuses a consumed
  authorization rather than guess where its funds went. Alternative: an owner-gated sweep
  of the balance not owed to any hold, which adds an owner to a contract that has none.
- **Cross-origin POST to the heist.** The API answers with `Access-Control-Allow-Origin: *`, so
  any page can make its visitors' browsers start heists. Each heist submits a fixed, invalid
  proof from the server's attacker wallet, and the per-IP limits apply to each visitor, so
  this spends at most the visitor's own heist budget.
- **`createTask` has no reentrancy guard.** It writes the task after `transferFrom`, and the
  token is Circle USDC, which makes no callbacks; every state-changing entry that moves
  tokens out is guarded.
- **The vault template is never initialized.** Sandboxes are clones of
  `ChallengeVault`; the template itself holds nothing and is not used by the verifier, so
  initializing it would gain an attacker nothing.
- **Signature byte order.** `AgentRegistry.setAgentWallet` reads signatures as `(v, r, s)`
  rather than the usual `(r, s, v)`. Clients and tests use that order.
- **Tachi escrow.** The constructor does not bound `feeBps` (deployed: 100). `transfer`
  results are not checked, because the token is the project's own test token, which reverts
  on failure. The evaluator is trusted by design (README limitation 7).
- **Answer signatures.** The indexer signs only successful JSON answers (request URI and
  exact body); errors are unsigned. The signing key has no role onchain.
- **ENS context records.** The `agent-context` text records of the three agent names on Base
  mainnet were rewritten to name the current escrow, by the delegated record writer, which
  owns no names.
- **Hosting settings.** Applied after the review:
  - CAA on `proof402.isworking.dev`: only Let's Encrypt (Fly's CA) may issue, and no one may
    issue wildcards. It is set on the subdomain, so the domain's other names keep their own
    CAs.
  - Secret scanning and push protection on the repository.
  - `main` protected against deletion, with signed commits required, administrators
    included.
  - Base images pinned by digest in `deploy/*Dockerfile`, with Dependabot proposing updates
    to the digests and the CI action SHAs.
- **Go advisories not reachable.** `govulncheck` lists 10 advisories in `golang.org/x/net`
  v0.58 and `golang.org/x/crypto` v0.55, none called from the indexer. Updating both modules
  would clear the list.
- **Dependabot coverage.** It updates Docker digests and CI actions only; Go modules and the
  Bun lockfiles are not tracked, and its security updates are off.
- **`hedera-setup` dependencies.** `bun audit` lists one high advisory, in `ws`, which the
  local setup page does not use.
- **Stream slots.** The live event stream allows 400 connections in all and 6 per client. A
  holder of an IPv6 /48 can open enough addresses to fill them; the site still loads, without
  live updates.
- **IPv6 transition ranges.** The private-network guard for registration-file fetches does
  not refuse NAT64 (`64:ff9b::/96`), 6to4 (`2002::/16`) or Teredo (`2001::/32`) addresses,
  which can map to IPv4 hosts.
- **The heist guard's per-client table** grows for the life of the process and is never
  pruned across days. It holds a few bytes per client and resets on every deploy.
- **Haskell build output in history.** An old commit holds `dist-newstyle/` build output; it
  contains no secrets.

## Lint

`forge lint` reports 60 warnings. The ones not discussed above are expected:

- `reentrancy-events` and `reentrancy-no-eth`: events and the reentrancy flag written after
  calls to the project's own token, factory or verifier. Every external entry that moves
  funds is `nonReentrant`.
- `block-timestamp`: deadlines are minutes to hours long; a validator's few seconds of skew
  do not matter.
- `unsafe-typecast`: casts of USDC amounts, timestamps and digits into types that hold them.
- `unchecked-call` and `return-bomb` in `VaultExploitVerifier`: the sandbox calls are meant to
  be allowed to fail; the invariant check after them is the judge. They go to the
  project's own vault clone, whose return data is bounded.
- `incorrect-strict-equality` in the intake: the balance difference is measured inside one
  call, so a donation to the intake cannot change it.
- `ecrecover` in `AgentRegistry`: a malleable copy of a signature cannot be replayed, because
  the wallet's nonce is spent by the first use.
- `uninitialized-local`: `digits` starts at zero on purpose.

## Checked and sound

- **Escrow.**
  - State changes happen before every external call, with a reentrancy guard on every
    mutating entry that moves funds.
  - A capture pays only the stored seller, once.
  - The solvency accounting is covered by the invariant suite, and both deployed escrows
    hold exactly their open obligations plus accrued fees.
  - The adjudication gas floor prevents a gas-starved neutral failure.
- **x402 intake.**
  - The terms are fixed in its immutables.
  - It checks the balance delta of every hold and refuses consumed authorizations.
  - A refund goes only to the stored payer, and the intakes hold no USDC between holds.
- **Name resolver.** Writes are authorized by the live registry owner. Approvals are keyed to
  the granting owner, and `multicall` re-authorizes each call.
- **Indexer.**
  - Every SQL statement is parameterized.
  - Bodies are bounded, and POST is allowed only where a POST exists.
  - The heist endpoint has cooldowns, hourly and daily caps and a gas floor; its evidence is
    fixed and known to be invalid, and it attacks only open tasks judged by this
    deployment's verifier.
  - The CCIP-Read client follows only https gateways from the contract it called.
  - The site's CSP allows scripts from its own origin and hashed inline scripts only, and
    requires Trusted Types.
- **Site.** No raw HTML is rendered. Markdown comes from this repository at build time, and
  links built from registry data stay on fixed https hosts.
- **Seller.**
  - It delivers only after the capture is onchain.
  - A malformed or invalid authorization fails before any gas is spent.
- **Native code.** The `native/` hashing and policy tools bound every line read, refuse
  overlong lines and check every hex digit before converting it.
- **Hosting.**
  - TLS 1.3, with TLS 1.0 and 1.1 refused.
  - HSTS for two years, `X-Frame-Options: DENY`, `nosniff`, a strict referrer policy and a
    permissions policy; plain http redirects to https.
  - DNSSEC is on for the domain.
  - The public app holds only the heist gas key and the answer-signing seed.
  - Agent keys live only in the loop app, which has no public IP and exposes no service.
  - No deployer, treasury or name-owner key is on the host.
  - Images run as non-root users and install from frozen lockfiles.
  - `.dockerignore` keeps `.env`, `.local/` and `runtime/` out of the build context.
