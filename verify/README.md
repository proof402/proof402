# proof402-verify

Checks a [Proof402](https://proof402.isworking.dev) escrow task against Base Sepolia
without trusting Proof402.

Proof402 holds an x402 payment in an escrow contract until an onchain verifier accepts the
seller's proof; with no proof by the deadline, the buyer takes it all back. This command
takes what Proof402's API reports about a task and re-checks it against the chain itself.

```bash
npx proof402-verify 116
```

```
Proof402 task 116 on Base Sepolia: Captured, as reported by https://proof402.isworking.dev
✓ Task answer signed by key 573c59d6e932d562: secp256k1 valid, ML-DSA-65 valid
✓ Proofs answer signed by key 573c59d6e932d562: secp256k1 valid, ML-DSA-65 valid
✓ Escrow and verifier match the ones published in the public repo
✓ Settlement token is Circle's testnet USDC
✓ Terms stored on chain match the terms shown
✓ Terms hash recomputed on this machine matches
✓ State and number of proofs match
✓ Opening transaction created this task
✓ Every proof shown is in its transaction, with the same verdict
✓ Settlement moved the money as shown
    0.099 USDC transferred to 0x1254…d008

8 of 8 chain checks passed, from 5 reads of Base Sepolia's RPC.
```

## What it checks

1. The escrow and the task's verifier are the ones published in the repository's
   `deployments/basesepolia.json`. The escrow accepts any verifier its buyer names, so a task
   judged by another contract fails here even when everything else matches.
2. The escrow settles in Circle's testnet USDC.
3. The terms stored on chain equal the terms the API reports.
4. `keccak256(abi.encode(policy))`, recomputed locally, equals the stored hash.
5. The task's state and number of proofs match.
6. The opening transaction emitted `TaskCreated` for this task.
7. Every proof is an `EvidenceSubmitted` event in its transaction, with the same verdict.
8. The settlement transaction emitted the outcome reported, and the USDC contract really
   moved that amount to the seller in the terms (paid) or to the buyer (refunded).

It also checks the signatures on the API's two answers (task and proofs): every answer is
signed with secp256k1 and ML-DSA-65 over the request path and the exact bytes. A valid
signature proves what the API said, so a wrong answer can be shown to be the API's. It
doesn't make the answer true; checks 1 to 8 do that.

The chain checks are the code behind the site's **Check against the chain** button
(`inspector/src/verify.ts` in the repository), bundled unchanged.

## Options

```
--api <url>     Proof402 API to read the claim from (default https://proof402.isworking.dev)
--rpc <url>     Base Sepolia JSON-RPC endpoint; repeat for fallbacks (default: public endpoints)
--anchor <url>  where the escrow and verifier addresses are published (default: the repo's deployments file)
--json          print one JSON object
```

Exit status: `0` every check passed or was skipped, `1` a check or a signature failed,
`2` usage or network error.

## As a library

```ts
import { fetchTask, verifyTask } from "proof402-verify";

const { task, attempts } = await fetchTask(116);
await verifyTask(task.body, attempts.body.attempts, (id, status, detail) => console.log(id, status, detail));
```

## Scope

Base Sepolia tasks only. Hedera and Tachi tasks can be checked by hand: see
[Verify it yourself](https://proof402.isworking.dev/docs/verify). Testnets only.

Apache-2.0.
