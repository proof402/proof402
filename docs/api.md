# API reference

The indexer (`indexer/`) serves a read-only view of the escrow, built from chain events.
It has no settlement authority: everything it returns can be checked against the chain
([`verify.md`](verify.md)).

Base URL of the public deployment: `https://proof402.isworking.dev` (Base Sepolia,
chain `84532`). Locally: `http://127.0.0.1:8787`.

## Conventions

- **JSON.** Amounts are strings of token units (USDC has 6 decimals: `"990000"` = 0.99 USDC).
  Addresses and hashes are hex strings. Times are unix seconds.
- **Caching.** Every JSON response carries a strong `ETag` and `Cache-Control: no-cache`.
  Send `If-None-Match` to get `304 Not Modified` with no body when nothing changed. Bodies
  over 1 KiB are gzip-compressed when the client accepts it.
- **CORS** is open on `/v1/*`, `/health`, `/mcp`, `/.well-known/proof402-keys.json` and `/x402*`,
  so browser agents can call them and read the `Proof402-Signature` header.
- **Rate limits** are per client IP (an IPv6 client by its /64), in token buckets: about 10
  requests/s with bursts of 60 for the API, and 1 request every 2 s with bursts of 10 for
  `/x402*`. Each tool call in an MCP batch counts as one API request. Over the limit:
  `429` with `Retry-After` and `{"error": "rate limited", "retry_after_sec": n}`.
- **Methods.** `GET` and `HEAD` everywhere; `POST` only on `/v1/heist`, `/v1/csp-report`,
  `/mcp` and `/x402*`. Request bodies are capped at 64 KiB.
- **Errors.** `{"error": "<message>"}` with a 4xx or 5xx status.
- **Signatures.** Every JSON answer from the index carries a `Proof402-Signature` header
  ([below](#signed-answers)). A client that keeps a signed answer can later prove what the
  index said.

## Signed answers

The index signs each answer twice, with secp256k1 ECDSA (the Ethereum scheme) and ML-DSA-65
(FIPS 204, post-quantum), over the same message:

```
message   = "proof402-answer/v1\n" + request URI (path and query) + "\n" + body (exact bytes)
secp256k1 = EIP-191 personal signature over the 32 bytes keccak256(message), r || s || v
mldsa65   = ML-DSA-65 over message, context string "proof402-answer/v1"

Proof402-Signature: keyid=<16 hex>, secp256k1=0x<130 hex>, mldsa65=<base64>
```

Both must verify. The signature covers the uncompressed body, so decompress first. A
`304` has no body and no signature. The public keys are at
`GET /.well-known/proof402-keys.json`:

```json
{ "keys": [{ "keyid": "…", "secp256k1": "0x… (an Ethereum address)", "mldsa65": "<base64 public key>" }], … }
```

In a browser or Node: `recoverMessageAddress({ message: { raw: keccak256(message) } })` from
viem must equal `secp256k1`, and `ml_dsa65.verify(sig, message, publicKey, { context })`
from `@noble/post-quantum` must hold (`inspector/src/signature.ts`; the console's task page
has a button for it). In Go: `VerifyAnswer` in `indexer/sign.go`. A signature is
accountability, not a source of truth: the chain decides, and a signed answer that
disagrees with the chain is evidence against the index.

## `GET /health`

Ingestion status.

```json
{
  "ok": true, "chain_id": 84532,
  "escrow": "0x74508e9021ab55a4c657a34eb34b83ca29295d24",
  "latest_block": 67375454, "cursor_block": 67375452, "cursor_hash": "0x…",
  "blocks_behind": 2, "stale": false,
  "last_poll_age_ms": 1830, "cursor_age_ms": 1830,
  "verifier": "0x984Cf504165c1BE7C734A4bec527736bf0102084",
  "verifier_version": "vault-exploit-v1"
}
```

`stale` is true when the indexer has fallen behind or stopped polling; treat its data as
possibly old. `verifier` is this deployment's verifier. The escrow accepts any verifier its
buyer names, including one that passes every proof, so a task's own `verifier` field says
whether Proof402 judged it.

## `GET /v1/tasks`

All indexed tasks, on the current escrow and the earlier ones (`previous_escrows` in
`/health`), oldest first: `{"tasks": [Task, …], "count": n}`.

With any of these query parameters the answer is a filtered list of summaries, newest first,
`{"tasks": [Summary, …], "returned": n, "matching": m}`:

| Parameter | Meaning |
|---|---|
| `state` | `Open`, `Captured`, `Reclaimed` or `Voided` (exact case) |
| `address` | `0x` + 40 hex; matches buyer or seller, any case |
| `limit` | 1 to 100, default 20; larger values are capped at 100 |

Invalid values get `400`. A Summary has `task_id`, `state`, `buyer`, `seller`, `max_amount`,
`deadline`, `attempts`, `created_tx`, and when set `terminal_tx`, plus decimal twins
`max_amount_usdc`, `payout_usdc` and `refunded_usdc`. The console's task search and the MCP
tool `list_tasks` use the same rules.

**Task**

| Field | Type | Meaning |
|---|---|---|
| `chain_id`, `escrow`, `task_id` | number, string, number | identity of the task |
| `policy_hash` | string | `keccak256(abi.encode(policy))` as stored on chain |
| `buyer`, `seller`, `verifier`, `target`, `invariant_id` | string | committed terms |
| `max_amount` | string | the hold, in token units |
| `deadline` | number | unix seconds |
| `version` | number | policy schema version |
| `created_tx`, `created_block` | string, number | the `TaskCreated` transaction |
| `state` | `"Open" \| "Captured" \| "Reclaimed" \| "Voided"` | lifecycle state |
| `terminal_tx`, `terminal_block` | string or null | the settling transaction |
| `payout`, `fee` | string or null | on `Captured` |
| `refunded` | string or null | on `Reclaimed` or `Voided` |
| `attempts` | number | proofs submitted |

## `GET /v1/tasks/{chainId}/{taskId}`

One Task. `404` if unknown.

## `GET /v1/tasks/{chainId}/{taskId}/attempts`

`{"task_id": n, "attempts": [Attempt, …], "count": n}`

**Attempt**

| Field | Meaning |
|---|---|
| `tx_hash`, `log_index`, `block_number` | where the `EvidenceSubmitted` event is |
| `attempt` | 1-based attempt number |
| `evidence_hash` | `keccak256(evidence)` |
| `passed` | the verifier's verdict |
| `sandbox`, `pre_balance`, `post_balance` | the fresh `ChallengeVault` and its pool before and after (vault verifier only) |

## `GET /v1/tasks/{chainId}/{taskId}/receipt`

A portable evidence receipt (`proof402.receipt/1`) for the task. Every field comes from
chain data; amounts carry a `_human` twin. `verifier_version` names this deployment's
verifier only when the task's terms name it; otherwise it is
`unrecognized: not this deployment's verifier`.

```json
{
  "schema": "proof402.receipt/1",
  "network": { "chain_id": 84532, "name": "basesepolia", "explorer": "https://sepolia.basescan.org" },
  "task": { "id": 2, "policy_hash": "0x…",
            "terms": { "seller": "0x…", "buyer": "0x…", "verifier": "0x…", "target": "0x…",
                       "invariant_id": "0x…", "max_amount": "5000000", "max_amount_human": "5.00 USDC",
                       "deadline": 1796327337, "deadline_human": "2026-12-03T19:48:57.000Z" } },
  "evidence": { "hash": "0x…", "verifier_version": "vault-exploit-v1",
                "attempts": [{ "attempt": 1, "hash": "0x…", "passed": true, "tx": "0x…" }] },
  "outcome": { "event": "TaskCaptured", "tx": "0x…", "block": 67018407, "timestamp": 1796325550,
               "payout": "4950000", "payout_human": "4.95 USDC", "fee": "50000", "fee_human": "0.05 USDC",
               "refunded": null, "refunded_human": null },
  "participants": { "buyer": { "address": "0x…", "ens": null }, "seller": { "address": "0x…", "ens": null } },
  "generated_at": "2026-12-03T19:19:16.548Z"
}
```

## `GET /v1/tasks/{chainId}/{taskId}/check`

Reads the escrow and the settlement transaction from the chain, through the server's RPC
connection, and compares them with the index:

```json
{ "task_id": 2, "chain_id": 84532, "escrow": "0x…", "passed": 8, "failed": 0, "all_passed": true,
  "checks": [{ "name": "terms hash recomputed from the terms", "result": "pass", "detail": "keccak256(abi.encode(policy)) = 0x…, stored 0x…" }, …],
  "note": "…" }
```

The eight checks: the settlement token is Circle's USDC; the terms hash recomputed from the
terms equals the stored hash; the index has that hash; the index's terms equal the chain's;
the task's verifier is this deployment's (every other check passes for a task whose own
verifier accepts anything); the state matches; the proof count matches; the settlement transaction's USDC transfers paid
the seller named in the terms (on capture) or the buyer (otherwise). `result` is `pass`,
`fail` or `skipped`. `502` when the chain cannot be read. For a check that relies on nothing
of Proof402's, see [`verify.md`](verify.md).

## `GET /v1/agents`

The agents in the ERC-8004 identity registry the indexer is configured with
(`-agent-registry`; on the public deployment, Base Sepolia
`0x8063564c4d1d4a69a246db493e0f43473bb4a96a`), read from the chain and cached for a minute.

```json
{ "registry": "eip155:84532:0x8063…a96a", "count": 3,
  "rule": "a name is shown only when it resolves to the agent's wallet and carries agent-registration[<registry>][<agentId>] = \"1\" (ENSIP-25)",
  "agents": [{
    "agent_id": 3, "wallet": "0x1254…d008", "account": "eip155:84532:0x1254…d008",
    "display": "b.pay402.base.eth", "claimed_name": "b.pay402.base.eth",
    "name_check": { "network": "Ethereum", "resolved_address": "0x1254…d008", "ensip25_record": true, "verified": true },
    "services": [{ "name": "x402", "endpoint": "https://proof402.isworking.dev/x402/audit", "capabilities": ["exploit-audit"] }, …],
    "x402_support": true, "active": true, "registration_uri": "data:application/json;base64,…" }] }
```

`?capability=exploit-audit` keeps agents with an x402 service that lists that capability
(any case). `display` is the name only when `name_check.verified` is true, otherwise the
wallet address: a registration file can claim any name, so the name has to point back.
Names are resolved through ENS's Universal Resolver with CCIP-Read, which covers `.eth`
names and L2 names such as Basenames. `GET /v1/agents/{agentId}` returns one agent (`404`
if not registered, `400` if the id is not a number).

## `GET /v1/stats`

```json
{ "tasks_total": 120, "by_state": { "Captured": 60, "Reclaimed": 59, "Open": 1 },
  "attempts_total": 121, "captures_payout_sum": "59400000", "fees_sum": "600000",
  "unique_sellers": 2 }
```

## `GET /v1/stream`

Server-sent events. On connect the server sends the current state immediately, then one
event per indexer poll:

```
id: 412
event: state
data: {"ok":true,"latest_block":67375454,"cursor_block":67375452,…,"changed":true}
```

The payload is the `/health` object plus `changed`: true when tasks or attempts changed since
the client's last event. Clients re-fetch `/v1/tasks` only on `changed`. A heartbeat comment
keeps idle connections open. On reconnect, send `Last-Event-ID`; if a change happened while
you were away, the first event has `changed: true`. Limits: 6 streams per IP, 400 in total.

## `GET /v1/heist`

The heist's state: `{"armed", "attacker", "cooldownSec", "dailyLeft", "escrowBalance"}`.

## `POST /v1/heist`

Submits known-invalid evidence to the Open heist target from a gas-only demo wallet, to
show that the escrow refuses it.

Request: `{"taskId": 7}` (required; the site uses the loop's 24-hour Open task). The task
must be Open, before its deadline, and judged by this deployment's verifier; otherwise the
answer is `400` with `verdict: "refused"` and nothing is sent.

Response:

```json
{ "ok": true, "taskId": 7, "chainId": 84532, "verdict": "rejected",
  "reason": "EvidenceSubmitted(passed=false) — neutral failure, retries remain open",
  "txHash": "0x…", "explorerUrl": "https://sepolia.basescan.org/tx/0x…",
  "balanceBefore": "5000000", "balanceAfter": "5000000",
  "refusalMs": 2610, "attacker": "0x3E2D…60B3" }
```

`verdict` is `rejected` when the attempt landed and failed, when the transaction reverted,
or when it was refused before broadcast (`note` then says so); `error` for infrastructure
failures. A pass would be reported as an `error` naming a vulnerability; it has never
happened. On the public deployment the guard adds a per-client cooldown (20 s), hourly (8)
and daily (200) caps, and a 0.0001 ETH gas floor for the demo wallet. When the guard
refuses, the response says so and the site shows a recorded run.

## `/x402/*` (proxied to the seller)

| Route | Answers |
|---|---|
| `GET /x402/audit` | `402` with an x402 `exact` offer (`payTo` = `Proof402X402Intake`, 0.10 USDC). Retry with `X-PAYMENT` to buy. Send `X-PROOF402-SCHEMES: proof402-escrow` to be offered the native scheme as well |
| `POST /x402/demo` | runs one live purchase with a stock client and returns the transcript (rate-limited: 45 s cooldown, 60 a day in all, 10 a day per visitor) |
| `GET /x402/tachi/btc-risk` | `402` for the Bitcoin signet risk signal, paid in `TachiTestUSD` |

How to pay these from an agent: [`integrate.md`](integrate.md).

## Other routes

| Route | Serves |
|---|---|
| `GET /sim/latest.json` | the simulator's output (`proof402.sim/2`), always labeled simulated |
| `GET /agents/{buyer,a,b}.json` | ERC-8004 registration files |
| `GET /.well-known/proof402-keys.json` | the public keys for [signed answers](#signed-answers) |
| `POST /v1/csp-report` | browser CSP violation reports (logged, not stored) |
| `POST /mcp` | the MCP server ([`for-agents.md`](for-agents.md#connect-the-mcp-server)): one tool per route above; same rate limit and CORS as `/v1` |
| `GET /docs/`, `/docs/{page}` | the documentation, one static page per document; unknown pages are `404` |
| `GET /docs/{page}.md`, `/llms.txt`, `/llms-full.txt`, `/SKILL.md` | the same documents as Markdown, for agents |
| everything else | the console: each page has its own path (`/tasks`, `/tasks/{id}`, `/agents`, `/pay`, `/heist`, `/simulation`) and unknown paths get its not-found page; missing hashed assets are `404` |

## Running the indexer

```
go run ./indexer -rpc <url> -escrow <addr> -verifier <addr> -chain <id> [flags]
```

| Flag | Default | Meaning |
|---|---|---|
| `-from` | `0` | deployment block (ingestion starts here) |
| `-previous-escrow` | | an earlier escrow and its deployment block, `0x…@block`; repeatable, so its tasks stay indexed |
| `-chunk` | `200` | max blocks per `eth_getLogs` |
| `-poll` | `2s` | poll interval |
| `-db` | `runtime/indexer.db` | SQLite path |
| `-listen` | `127.0.0.1:8787` | HTTP address |
| `-explorer` | `https://sepolia.basescan.org` | explorer base for receipts |
| `-static` | | serve the built inspector from this directory |
| `-sim` | | serve simulator output under `/sim/` |
| `-attacker-key` | | heist wallet key (or `PROOF402_INDEXER_ATTACKER_KEY`); empty disables `/v1/heist` |
| `-guard` | `false` | enable the heist guard |
| `-heist-cooldown`, `-heist-per-hour`, `-heist-daily-cap`, `-heist-gas-floor-eth` | `20s`, `8`, `300`, `0.0003` | guard settings |
| `-x402-upstream` | | proxy `/x402*` to this seller |
| `-agent-registry` | | ERC-8004 identity registry on the indexed chain; empty disables `/v1/agents` |
| `-eth-rpc`, `-sepolia-rpc` | publicnode | RPCs for resolving agents' ENS names on Ethereum and Sepolia; empty disables that network |

The signing key comes from `PROOF402_SIGNING_SEED`: 128 hex characters, the 32-byte
secp256k1 key followed by the 32-byte ML-DSA-65 seed. Without it the server signs with a key
made at start-up, which changes on every restart.
