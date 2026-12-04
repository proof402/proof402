# Tachi fact 4 — the cooperative-refund route (handoff note)

Status: **investigated, not yet executed.** The five-fact Tachi run reaches
`TaskVerified` and then stops at the sats payment. This note records exactly why,
and the one remaining route to finish it without weakening any check.

## The contradiction we hit

The capture payment is a real sats movement out of the buyer's Taurus vault. Two
attempts failed for opposite reasons:

| PSBT input | Result |
|---|---|
| The **funding outpoint** `20761ffb…:0` | transfer co-sign succeeds, but `broadcastVtxoToTachiMempool` rejects: `VtxoBroadcastError code=6 unauthorized: pubkey does not own vtxo` |
| The **note's real outpoint** (`getAddressTransactions` → `vout[]`) | `TransferCosignError HTTP 400 … refund: no vault opened for the funding outpoint` |

Root cause (confirmed from the SDK, not guessed):

- `buildTachiTxTransfer` stamps `pubKey = vault.p2tr.cooperativeLeaf.userKey`
  (the buyer's x-only key `6e66ea34…b746`).
- A note paid to a **vault address** is owned by the vault's
  `taprootOutputKey` (`4fbec1cc…`), not by `userKey`.
- The ledger rejects any envelope whose `pubKey` ≠ `vtxo.owner`. So **no ledger
  transfer envelope can spend a vault-address-owned note**, including the 6,700-sat
  change note `65424fc2:1` and the demo's `6bf8757c…` note.
- The funding outpoint is the one output the daemon recognises as this vault's
  funding (that is why the second attempt says "no vault opened"), but its owner
  is still the output key.

## The route that avoids the ownership gate

Refunds are **not ledger envelopes** — they are ordinary Bitcoin L1 transactions
spending the funding output through the vault's cooperative tapscript leaf. There
is no `pubKey`/`owner` comparison. The daemon rebuilds the transaction from its
stored vault record and co-signs if every gate matches.

Funding outpoint (verified unspent during this investigation):

```
txid  20761ffb88de906b952d874075b1961708dd543ac388b4c394f329e98d6ae8fb
vout  0
value 8,000 sats
spk   51204fbec1cc…   (= vault.p2tr.output, 8 confirmations)
```

### Exact ceremony

All symbols from `@tachibtc/taurus-vault-core`.

```ts
const { buildToLocalP2trOutput, buildRefundPsbt, verifyRefundPsbt,
        signRefundPsbtAsUser, cosignRefund, finalizeRefundPsbt } = core;

// 1. Rebuild the to_local commitment exactly as the daemon does. The daemon
//    rebuilds it from the vault's stored csvDelay + userKey and byte-compares.
const toLocal = buildToLocalP2trOutput({
  network: "signet",
  nodePubkeys: vault.p2tr.cooperativeLeaf.nodeKeysCompressed, // compressed form is authoritative
  threshold: vault.p2tr.cooperativeLeaf.threshold,
  userDelayedPubkey: vault.p2tr.cooperativeLeaf.userKey,      // x-only, buyer's key
  toSelfDelay: vault.p2tr.exitLeaf.csvBlocks,                 // the vault's fixed delay — never recompute per refund
});

// 2. Shape the L1 transaction. feeSats MUST equal funding.value - sum(outputs);
//    output[0] is always the to_local and must be >= 330 sats (daemon floor);
//    every output must be a witness program (P2WPKH/P2WSH/P2TR).
const built = buildRefundPsbt({
  vault,
  funding: { txid: "20761ffb…", vout: 0, valueSats: 8000n, scriptPubKey: "51204fbec1cc…" },
  toLocal,
  userValueSats: 6_600n,          // buyer's remainder, locked by the CSV commitment
  extraOutputs: [{ address: bVault.p2tr.address, valueSats: 990n }], // the seller payment
  feeSats: 410n,                  // 8000 - 6600 - 990
});

// 3. User signs first (the daemon verifies userSig over the cooperative-leaf
//    sighash before fanning out), then the quorum co-signs and attaches partials.
const opts = {
  maxFeeSats: 1_000n,
  toLocal,
  expectedUserValueSats: 6_600n,
  expectedDelayedPubkey: vault.p2tr.cooperativeLeaf.userKey,
};
await signRefundPsbtAsUser(built.psbt, buyerTaprootSigner(buyer), vault, opts);
const cosigned = await cosignRefund(built.psbt, vault, {
  url: `${SIGNET_RPC}/tachi_signTransaction`, // route is live; 400 on an empty body
  fetchImpl: fetch,
});
console.log(`quorum partials: ${cosigned.attached} attached (${cosigned.signatures} reported)`);

// 4. Finalize and broadcast on L1. finalizeRefundPsbt returns raw tx hex.
const raw = finalizeRefundPsbt(built.psbt, vault, opts);
const sent = await client.bitcoinRPC({ method: "sendrawtransaction", params: [raw] });
```

`docs/demo-script.md` should then describe fact 4 as: *the valid reveal moves 990
sats to the recorded seller on Bitcoin signet, and the buyer's remainder returns
to a CSV-gated commitment they alone can exit.*

## Failure modes to expect, in order

1. **`toSelfDelay` mismatch** — do not call `toSelfDelayForBalance()`; the vault
   commits one delay at open and the daemon byte-compares it.
2. **to_local key mismatch** — `userDelayedPubkey` must be
   `cooperativeLeaf.userKey`, not the EVM address or the compressed funding key.
3. **`feeSats` ≠ `value - outputs`** — the builder throws before any network call.
4. **Below-dust output** — `to_local` ≥ 330; P2WPKH change ≥ 294.
5. **HTTP 400 from `/tachi_signTransaction`** — the daemon rejected the rebuilt
   transaction. The error text distinguishes funding-outpoint, leaf, to_local and
   user-signature gates; read it before changing bytes.
6. **HTTP 503** — this node serves no refund signer (`SetRefundSigner` unwired).
   Retry against another quorum node, not by re-signing.

## Fallback if the refund is refused

Use `buildTachiTxLedgerTransfer` from the buyer's **pubkey-owned** notes
(`fa464c9e…` 3,034 sats and `29aeacd8…` 33 sats). That path is proven (it funded
B's gas note at nonce 4). It would pay the seller from free notes rather than from
the vault, so the honest write-up becomes: *the ledger transfer primitive cannot
spend vault-owned notes; the vault refund ceremony is the only vault-native payout
and it is L1.* Do not weaken the ownership check to make the transfer pass.

## Operational notes

- Ledger nonce allocation is per-owner, durable and strictly increasing across
  **all** ledger tx types. `runtime/tachi-nonces.json` is the allocator; next is
  **7**. A refund is an L1 tx and does not consume a ledger nonce.
- The throwaway probe `agents/src/tachi/probe.ts` was deleted before handoff.
- Run the demo detached; background shells on this volume hit the 1-hour timeout:
  `nohup bun run tachi:demo > /tmp/proof402-tachi-demo.log 2>&1 &`
