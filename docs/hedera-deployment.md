# Hedera testnet port

**Status: deployed and demoed Dec 4, 2026.** The same five facts that run on
Base Sepolia run unchanged on Hedera testnet (chain 296) — every transaction is
on [Hashscan](https://hashscan.io/testnet) and the README links each one. This
document is the reproducible path, including the three relay gotchas we hit so
you don't have to.

## What is actually deployed

Canonical manifest: [`deployments/hedera.json`](../deployments/hedera.json)
(escrow `0x3e76f612…ae99`, verifier `0x237e54fe…c2cc`, MockUSDC
`0xa44d7277…d445`, plus vault factory / template / sandbox coin). Deployer is
the ECDSA account created in the portal; the buyer and both specialists are the
same secp256k1 keys as the Base leg, so the agent addresses are identical
across chains — only the gas token differs.

Settlement token honesty: this leg uses our own 6-decimal **MockUSDC**. The
native HTS USDC at the long-zero address requires per-recipient token
association, which would fail escrow transfers mid-demo. The settlement
mechanics are identical to the Base leg, which uses real Circle USDC.

## Reproduce

1. **Credentials (ECDSA, not ED25519).** Create a testnet account at
   [portal.hedera.com](https://portal.hedera.com) — choose **ECDSA** as the key
   type (the JSON-RPC relay cannot sign for ED25519 accounts) — and take the
   portal faucet HBAR. Our local intake page
   (`bun run hedera-setup/server.ts`, binds 127.0.0.1) derives the EVM address
   from the key, cross-checks it against the mirror node, and refuses
   mismatches before anything is written to `.env`.

2. **Fund the agents** (Hedera lazily creates accounts on first transfer):

   ```bash
   PROOF402_NETWORK=hedera bun run hedera:fund   # 200 HBAR each
   ```

3. **Run the demo** (deploys a fresh contract set, mints the buyer's MockUSDC,
   creates both tasks, runs both invalid attempts, captures Task B):

   ```bash
   PROOF402_NETWORK=hedera PROOF402_DEMO_DEADLINE_A=600 bun run demo
   ```

4. **After Task A's deadline passes**, finish the story and refresh receipts:

   ```bash
   PROOF402_NETWORK=hedera bun run buyer reclaim A
   PROOF402_NETWORK=hedera bun run buyer sweep
   PROOF402_NETWORK=hedera bun run receipts
   ```

5. **Verify on Hashscan**: escrow token balance 0.00, buyer 95.00,
   Specialist B +4.95, treasury +0.05, solvency shortfall 0.

## Three relay gotchas (all found the hard way, Dec 4)

1. **The relay endpoint is `https://testnet.hashio.io/api`.** The bare host
   302-redirects to a marketing page. Similarly, the public mirror node is
   `testnet.mirrornode.hedera.com` — a hyphenated variant of either hostname
   fails silently.
2. **The relay's estimator rejects some calls Base accepts**, so every agent
   write on Hedera carries an explicit 9M gas ceiling (`gasCeiling()` in
   `agents/src/chain.ts`).
3. **Ranged `eth_getLogs` flap** while `eth_getTransactionReceipt` is solid:
   one scan returned our `TaskReclaimed` event, then the identical request
   returned empty for 15+ minutes. The receipt builder retries the scan and
   accepts an operator-observed terminal tx as a hint
   (`bun run receipts A 0x<tx>`) — amounts are decoded from that tx's own
   logs, never taken from the caller.

## What you can verify on Hedera

| Aspect | On Base Sepolia | On Hedera Testnet |
|---|---|---|
| Finality | ~2 seconds | sub-second (hashgraph consensus) |
| Gas cost | ~0.001 ETH (~$1.56) | sub-cent (HBAR) |
| Settlement asset | native USDC (Circle) | MockUSDC (labeled — see honesty note above) |
| Contracts | identical Solidity | identical Solidity |
| Policy hash | chain_id=84532 | chain_id=296 |
| Receipts | identical schema | identical schema, chain_id field differs |
| ENS names | pay402.base.eth | (Hedera doesn't have ENS yet — addresses only) |
