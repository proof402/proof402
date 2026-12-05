# Verify it yourself

Nothing Proof402's server says needs to be trusted. Each claim on the site and in the
receipts can be checked against the chain with public tools. This page shows how, four
ways, from easiest to most independent.

All examples use Base Sepolia (chain `84532`), the escrow
`0x74508e9021ab55a4c657a34eb34b83ca29295d24` and task `1004`. Replace the task id with any
other. Tasks 1 to 134 are in the escrow this one replaced,
`0xa089f3b41838cb88e9389e4a76ff838d5e1138cf`: for those, set `E` to that address. The
repository lists it under `previousEscrows`, and every check below works the same way.

## 1. In the browser (one click)

Open any task on the site (`https://proof402.isworking.dev/tasks/1004`) and press
**Check against the chain**. Your browser reads the task from Base Sepolia's public RPC
and runs eight checks: the escrow and the task's verifier against this repository, the
settlement token, the terms, the terms hash recomputed locally, state and proof count, the
opening event, every proof's verdict, and the settlement event plus the token's own
`Transfer`. The summary says how many reads it made; none go to Proof402's server. The code
is `inspector/src/verify.ts`.

## 2. From the command line

The same eight checks, packaged as [`proof402-verify`](../verify/README.md):

```bash
npx proof402-verify 1004            # or --json for one JSON object
```

It reads the task and its proofs from the API, checks both answers' signatures
(secp256k1 and ML-DSA-65), then runs the eight checks against Base Sepolia's public RPC
(`--rpc` to use your own node). Exit status 0 means every check passed. From a clone
without npm: `cd verify && bun install && bun run build && node dist/bin.js 1004`.

## 3. With Foundry's `cast`

```bash
R=https://sepolia.base.org
E=0x74508e9021ab55a4c657a34eb34b83ca29295d24
POLICY='(uint16,uint64,address,address,address,address,bytes32,uint256,uint64,uint256)'
```

**Is this the escrow the project published?** Compare `E` with
[`deployments/basesepolia.json`](../deployments/basesepolia.json), and its source with
[Basescan](https://sepolia.basescan.org/address/0x74508e9021ab55a4c657a34eb34b83ca29295d24#code)
(verified).

**Does it settle in real testnet USDC?**

```bash
cast call $E "token()(address)" --rpc-url $R
# 0x036CbD53842c5426634e7929541eC2318f3dCF7e  (Circle's USDC on Base Sepolia)
```

**What are the task's terms, hash, state and proof count?**

```bash
cast call $E "tasks(uint256)($POLICY,bytes32,uint8,uint16)" 1004 --rpc-url $R
# (1, 84532, buyer, seller, verifier, target, invariantId, maxAmount, deadline, salt)
# 0xc6948162…4e1c        policyHash
# 2                      state: 0 None, 1 Open, 2 Captured, 3 Reclaimed, 4 Voided
# 1                      attempts
```

**Did Proof402's verifier judge it?** The fifth field of the terms is the verifier. It must
be `0x984Cf504165c1BE7C734A4bec527736bf0102084`, the `verifier.address` in
[`deployments/basesepolia.json`](../deployments/basesepolia.json). The escrow accepts any
verifier its buyer names, including a contract that passes every proof, so a capture under
another verifier proves nothing about the work.

**Does the hash really commit to those terms?** Recompute it:

```bash
P=$(cast call $E "tasks(uint256)($POLICY,bytes32,uint8,uint16)" 1004 --rpc-url $R --json \
  | python3 -c 'import json,sys; print("(" + ",".join(map(str, json.load(sys.stdin)[0])) + ")")')
cast keccak $(cast abi-encode "f($POLICY)" "$P")
# must equal the policyHash above
```

**Did the money move as claimed?** Take the settlement transaction from the site or the
API (`terminal_tx`) and list its USDC transfers:

```bash
USDC=0x036cbd53842c5426634e7929541ec2318f3dcf7e
cast receipt <terminal_tx> --rpc-url $R --json | python3 -c '
import json, sys
TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"
for l in json.load(sys.stdin)["logs"]:
    if l["address"].lower() == "'$USDC'" and l["topics"][0] == TRANSFER:
        print("0x" + l["topics"][1][-40:], "->", "0x" + l["topics"][2][-40:], int(l["data"], 16))'
# 0x7450…5d24 -> 0x1254…d008 99000      (0.099 USDC from the escrow to the seller)
```

The transaction also contains `ChallengeCoin` transfers inside the verifier's sandbox;
those are worthless sandbox tokens, which is why the filter above keeps only USDC.

**Who was paid?** The recipient must equal the `seller` in the terms. A capture can pay no
one else: the escrow reads the payee from the stored policy, never from the caller.

## 4. From a receipt

Each receipt (`receipts/*.json`, or `GET /v1/tasks/{chain}/{id}/receipt`) names the
transactions it was built from: `outcome.tx` and `evidence.attempts[].tx`. Open them on
the explorer in `network.explorer`, or check them with section 3. A receipt is a pointer
to evidence, not evidence by itself.

## Other chains

| Chain | Explorer | Contracts |
|---|---|---|
| Hedera testnet (296) | <https://hashscan.io/testnet> | [`deployments/hedera.json`](../deployments/hedera.json) |
| Bitcoin signet via Tachi | <https://signet.tachibtcscan.com> | [`deployments/x402-tachi.json`](../deployments/x402-tachi.json), [`receipts/receipt-tachi-*.json`](../receipts/) |

The same `cast` commands work on Hedera with `--rpc-url https://testnet.hashio.io/api`.

## Checking the names

```bash
cd agents && bun run ens:check b.pay402.base.eth    # resolver, address, agent records, ENSIP-25 link
bun run ens:verify                                  # ENSIP-28 consents, each signed by the account's own key
bun run tachi:registry check                        # Tachi registry wallet == ENS consent == seller
```

A name is only meaningful if it resolves to the same wallet the registry lists and carries
the ENSIP-25 record pointing back; without that, the agent's identity is its account
(`ARCHITECTURE.md` §7.3).
