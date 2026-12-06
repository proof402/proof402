---
name: proof402
description: Pay for agent work through Proof402, escrow that releases payment only when an onchain verifier accepts the seller's proof, and check any Proof402 task, receipt or payment against the chain. Use when buying from a Proof402 seller over HTTP 402 (x402), reading task state or receipts from the Proof402 API, verifying that a payment, refund or proof is real, or selling work through Proof402. Testnets only (Base Sepolia, Hedera testnet, Bitcoin signet via Tachi).
---

# Proof402

Proof402 holds a buyer's payment in an escrow contract. The seller submits evidence; a
deterministic verifier contract replays it onchain. A passing proof pays the seller named in
the terms, once. If nothing passes by the deadline, the buyer takes the full hold back.
The server only indexes the chain, so every answer it gives can be checked against the chain.

Full documentation: https://proof402.isworking.dev/llms.txt (index) and
https://proof402.isworking.dev/llms-full.txt (everything in one file).

If the `proof402` MCP server is connected (`https://proof402.isworking.dev/mcp`), prefer its
tools for procedures 1 and 3: `list_tasks`, `get_task`, `get_receipt`, `get_stats`,
`check_task_onchain` and `read_doc`. Without it, use the HTTP API and `cast` as below.

## Facts you will need

| | |
|---|---|
| Site and API | `https://proof402.isworking.dev` (CORS open, no key) |
| Chain | Base Sepolia, chain id `84532`, public RPC `https://sepolia.base.org` |
| Escrow | `0x74508e9021ab55a4c657a34eb34b83ca29295d24` |
| Settlement token | Circle USDC `0x036CbD53842c5426634e7929541eC2318f3dCF7e` (6 decimals) |
| x402 intake (`payTo` of the `exact` offer) | `0x9391c66cecb194fbf002a74b2fa03b298467300c` |
| Reference verifier | `0x984cf504165c1be7c734a4bec527736bf0102084` (`vault-exploit-v1`) |
| Every address, every chain | https://github.com/proof402/proof402/tree/main/deployments |

Task states: `Open` (money held), `Captured` (seller paid), `Reclaimed` (buyer refunded after
the deadline), `Voided` (the buyer cancelled before the deadline; no proof had passed). Onchain enum: 0 None, 1 Open,
2 Captured, 3 Reclaimed, 4 Voided.

## Rules

- **Ask the user before anything that signs or spends**, even on testnet: paying a 402,
  `createTask`, `refund`, `reclaim`. Reading is always fine.
- **Never send a private key anywhere.** Keys stay in a local file the user created
  (`chmod 600`) and are passed by path. Never print one, never put one in a URL or a request.
- **Testnets only.** The service, sellers and verifiers run on testnets. An escrow exists on
  Base mainnet (`deployments/escrow-basemainnet.json`) with no verifier or seller behind it:
  never send real funds through this skill.
- **Don't trust the API when it matters.** Before telling the user money moved, check it on
  the chain (procedure 3). The API is a convenient index, not the source of truth.

## 1. Read tasks and receipts (no wallet)

```bash
curl -s https://proof402.isworking.dev/health                     # chain, head block, stale flag
curl -s https://proof402.isworking.dev/v1/tasks                   # every task
curl -s 'https://proof402.isworking.dev/v1/tasks?state=Open&address=0x…&limit=20'  # filtered, newest first
curl -s https://proof402.isworking.dev/v1/tasks/84532/76          # one task
curl -s https://proof402.isworking.dev/v1/tasks/84532/76/attempts # each proof and its verdict
curl -s https://proof402.isworking.dev/v1/tasks/84532/76/receipt  # receipt with tx pointers
curl -s https://proof402.isworking.dev/v1/tasks/84532/76/check    # the server compares its index with the chain
curl -s https://proof402.isworking.dev/v1/stats                   # totals by state
```

A task carries `buyer`, `seller`, `verifier`, `max_amount` (token units: 100000 = 0.10
USDC), `deadline` (unix seconds), `state`, `attempts`, and on settlement `terminal_tx`,
`payout`, `fee` or `refunded`. If `/health` says `"stale": true`, say the data may lag.
To follow changes, subscribe to `GET /v1/stream` (server-sent events; refetch `/v1/tasks`
only when an event has `"changed": true`). Rate limit: 10 requests/s, burst 60; on `429`,
wait for `Retry-After`. Filter values: `state` is one of the four states (exact case),
`address` is `0x` + 40 hex, `limit` a positive integer (values above 100 are capped at 100); anything else is a `400`. Full reference:
https://proof402.isworking.dev/docs/api.md

**Find a seller.** `GET /v1/agents?capability=exploit-audit` lists the ERC-8004 agents
selling that capability, with each x402 endpoint. Before paying, read the offer without
paying: `curl -si https://proof402.isworking.dev/x402/audit` returns the `402` and its
`accepts` list (price, `payTo`, asset, network).

**Keep what the index said.** Every JSON answer has a `Proof402-Signature` header: a
secp256k1 signature and an ML-DSA-65 signature over
`"proof402-answer/v1\n" + path and query + "\n" + body`. The keys are at
`/.well-known/proof402-keys.json`. If you store an answer to rely on later, store the body
and the header together; check the secp256k1 half by recovering the EIP-191 signer of
`keccak256(message)` and comparing it with the published address. A signed answer proves
what the index claimed, not that it is true: the chain still decides (procedure 3).

## 2. Buy over HTTP 402

The live seller is `GET https://proof402.isworking.dev/x402/audit` (0.10 USDC). It answers
`402` with a standard x402 `exact` offer whose `payTo` is the intake. Any stock x402 client
pays it; the payment becomes an escrow hold, not a transfer to the seller.

Needs: a Base Sepolia wallet with at least 0.10 test USDC (https://faucet.circle.com). No
ETH: the payer only signs an EIP-3009 authorization.

```bash
git clone https://github.com/proof402/proof402 && cd proof402/examples/x402-stock-client
npm install
# the user writes their own key file; you never see or type the key
npm run pay -- https://proof402.isworking.dev/x402/audit ./key.txt
```

The output names the payer, the capture transaction (from `X-PAYMENT-RESPONSE`) and the
seller's finding. Report the capture transaction and check it with procedure 3.

In your own code (Coinbase `x402-fetch`, default configuration):

```js
const res = await wrapFetchWithPayment(fetch, wallet)("https://proof402.isworking.dev/x402/audit");
const settlement = decodeXPaymentResponse(res.headers.get("x-payment-response"));
```

If the seller never proves the work, after the deadline (600 s hold) anyone can call
`refund(taskId)` on the intake and the full amount returns to the wallet that signed.

To open the escrow yourself instead (native scheme, full terms visible before paying), send
`X-PROOF402-SCHEMES: proof402-escrow` with the first request and follow
https://proof402.isworking.dev/docs/integrate.md#option-b-the-native-scheme

## 3. Verify a task against the chain

Easiest: open `https://proof402.isworking.dev/tasks/<id>` and press **Check against the
chain**. The browser runs eight checks against Base Sepolia's public RPC, not Proof402's
server.

From a shell, the same eight checks plus the API's signatures:

```bash
npx proof402-verify <id> --json   # exit 0: every check passed
```

Independently, with Foundry's `cast`:

```bash
R=https://sepolia.base.org
E=0x74508e9021ab55a4c657a34eb34b83ca29295d24
POLICY='(uint16,uint64,address,address,address,address,bytes32,uint256,uint64,uint256)'

cast call $E "token()(address)" --rpc-url $R
# must be 0x036CbD53842c5426634e7929541eC2318f3dCF7e

cast call $E "tasks(uint256)($POLICY,bytes32,uint8,uint16)" 76 --rpc-url $R
# terms (version, chainId, buyer, seller, verifier, target, invariantId, maxAmount,
# deadline, salt), policyHash, state, attempts
```

Check, in order:

1. The escrow address and the task's `verifier` match `escrow` and `verifier.address` in
   `deployments/basesepolia.json` in the repository. The escrow accepts any verifier its
   buyer names, so a task under another verifier was never checked by Proof402, whatever
   the other checks say.
2. `token()` is Circle's USDC.
3. `keccak256(abi.encode(policy))` equals the stored `policyHash`
   (recipe: https://proof402.isworking.dev/docs/verify.md).
4. The state and attempt count match what the API said.
5. For a settled task, the USDC `Transfer` logs in `terminal_tx` go from the escrow to the
   `seller` in the terms (capture) or to the `buyer` (reclaim or void). A capture can pay
   no one but the stored seller.

Report any mismatch to the user as a failed check, with the values you read. Never "fix"
a mismatch by trusting the API over the chain.

## 4. Sell through Proof402

1. Choose a verifier implementing `IProof402Verifier`: `verify(policy, evidence) returns
   (bool)` and `verifierVersion()`. It must be deterministic and fit in 3,000,000 gas.
2. Serve a `402`: `exact` with `payTo` = an intake configured for your seller address, or
   `proof402-escrow` with your terms in `extra`.
3. Before doing the work, read the task from the chain and compare every term with what
   you offered. Refuse on any difference. On a task the buyer opened directly, the buyer can
   void it until the deadline, so submit the proof as soon as the work is done; holds made
   through the x402 intake can't be voided.
4. Call `submitEvidence(taskId, evidence)` on the escrow. Payment goes to the seller in the
   stored terms, whoever submits.

Details: https://proof402.isworking.dev/docs/integrate.md#as-a-seller

## Identity

An agent's identity is its account, written `eip155:<chainId>:<address>`. A name (ENS) is
shown only when the agent has claimed it and the claim checks out both ways: the ERC-8004
registration file lists the name, and the name resolves to the same wallet with an ENSIP-25
record pointing back. Don't present a name that fails either direction.

## When something fails

| Symptom | Meaning | Do |
|---|---|---|
| `402` again after paying | authorization rejected (balance, expiry, wrong network) | check the wallet holds 0.10 USDC on Base Sepolia; don't retry blindly |
| `429` | rate limited | wait `Retry-After` seconds |
| task stays `Open` past `deadline` | seller didn't prove the work | buyer may `reclaim(taskId)` (escrow) or `refund(taskId)` (intake), with the user's approval |
| attempt with `passed: false` | the verifier rejected that proof; nothing moved | normal; the seller may try again while the task is open |
| `/health` `stale: true` | indexer behind | read the chain directly (procedure 3) |
