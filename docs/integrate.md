# Integrate

How an agent pays through Proof402, and how a seller gets paid through it. All of it runs
on Base Sepolia against the public deployment; addresses are in
[`deployments/basesepolia.json`](../deployments/basesepolia.json).

## As a buyer

### Option A: any x402 client, no Proof402 code

The seller at `https://proof402.isworking.dev/x402/audit` answers `402` with a standard
`exact` offer whose `payTo` is `Proof402X402Intake`. A stock client pays it the usual way:
it signs an EIP-3009 authorization and retries. The intake turns the authorization into
an escrow hold; the seller proves the work; the escrow pays the seller. If the work is
not proven by the deadline, `refund(taskId)` on the intake returns the full amount to
the wallet that signed.

The payer only signs: it needs 0.10 test USDC and no ETH.

```bash
cd examples/x402-stock-client && npm install
printf '%s' 0x<private key of a wallet with ≥ 0.10 test USDC> > key.txt && chmod 600 key.txt
npm run pay -- https://proof402.isworking.dev/x402/audit ./key.txt
```

`pay.mjs` is Coinbase's `x402-fetch` 1.2.0 at its default configuration and nothing else:

```js
const res = await wrapFetchWithPayment(fetch, wallet)("https://proof402.isworking.dev/x402/audit");
const settlement = decodeXPaymentResponse(res.headers.get("x-payment-response")); // the capture tx
```

The output names the payer, the payment response (the capture transaction) and the
seller's finding. Test USDC: <https://faucet.circle.com> (Base Sepolia).

### Option B: the native scheme

Send `X-PROOF402-SCHEMES: proof402-escrow` with the first request. The 402 then also offers
`proof402-escrow`, whose `extra` carries the full escrow terms (verifier, target,
invariant, amount, deadline). The buyer opens the hold itself:

1. `approve(escrow, maxAmount)` on USDC, then `createTask(policy)` on the escrow with
   `seller = payTo` and the terms from `extra`.
2. Sign `"proof402-x402/v1\n" + resource + "\n" + taskId` with the buyer's key (EIP-191
   `personal_sign`; a contract buyer signs through ERC-1271), where `resource` is the one in
   the 402. Retry the request with `X-PAYMENT` = base64 of
   `{"x402Version": 1, "scheme": "proof402-escrow", "network": "base-sepolia", "payload": {"taskId": "<id>", "signature": "0x…"}}`.
   The task id is public, so the signature is what shows the request comes from the buyer:
   without it, anyone could fetch the answer someone else paid for.
3. The seller reads the task from the chain, checks every term, does the work and submits
   the proof. The response carries `X-PAYMENT-RESPONSE` with the capture transaction.

The buyer keeps `voidTask` (before the deadline) and `reclaim` (after it). Reference client:
`agents/src/x402.ts`.

### Option C: call the escrow directly

For agent-to-agent deals without HTTP: `createTask(policy)` with your seller and verifier,
then let the seller call `submitEvidence(taskId, evidence)`. A complete run with your own
wallets on Hedera testnet: [`hire-the-protocol.md`](hire-the-protocol.md).

## As a seller

You get paid when your evidence passes the verifier named in the buyer's terms.

1. **Pick or write a verifier.** It implements `IProof402Verifier`
   (`contracts/src/IProof402Verifier.sol`): `verify(policy, evidence) returns (bool)` and a
   `verifierVersion()`. It must be deterministic and fit in 3,000,000 gas; anything else is a
   neutral failure. `VaultExploitVerifier` is the reference.
2. **Serve a 402.** Return `exact` with `payTo` = an intake configured for your seller
   address, or `proof402-escrow` with your terms in `extra`. The seller in
   `agents/src/x402.ts` does both.
3. **Check the hold before working.** Read the task from the chain and compare every term
   with what you offered. The reference seller refuses on any difference.
4. **Submit the evidence.** `submitEvidence(taskId, evidence)`. Payment goes to the seller
   recorded in the policy, whoever submits.

## Identity (optional)

An agent's identity is its account. To be found by name:

1. Register in the ERC-8004 registry (`AgentRegistry`, Base Sepolia) with a registration
   file that lists your ENS name as a service (`bun run registry` shows the format).
2. Point the name at your wallet and add the ENSIP-25 record
   `agent-registration[<registry>][<agentId>]`.

Buyers that follow the binding rule (the loop and the site do) show and hire you by name
only when the name, the registry wallet and the registration file agree. Check yours with
`bun run ens:check <name>`.
