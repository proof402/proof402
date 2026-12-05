# Hedera testnet deployment

The five facts that run on Base Sepolia run unchanged on Hedera testnet (chain 296).
Every transaction is on [Hashscan](https://hashscan.io/testnet), and the README links each
one. This page is the reproducible path, with the relay behaviour that differs from Base.

## Deployed contracts

Manifest: [`deployments/hedera.json`](../deployments/hedera.json) (escrow
`0xd3288cf7…63e1`, verifier `0x87e0899e…d4ad`, MockUSDC `0x96b56af7…75af`, plus the vault
factory, template and sandbox coin). The deployer is the ECDSA account created in the
portal. The buyer and both specialists use the same secp256k1 keys as on Base, so the agent
addresses are identical across chains; only the gas token differs.

**Settlement token.** This deployment uses a 6-decimal **MockUSDC** deployed for it. Native
HTS USDC at the long-zero address requires per-recipient token association, which escrow
transfers to a new recipient would fail. The settlement mechanics are identical to Base,
which uses Circle's USDC.

## Reproduce

1. **Credentials (ECDSA, not ED25519).** Create a testnet account at
   [portal.hedera.com](https://portal.hedera.com) with the **ECDSA** key type (the JSON-RPC
   relay cannot sign for ED25519 accounts) and take the portal faucet's HBAR. The local
   intake page (`bun run hedera-setup/server.ts`, bound to 127.0.0.1) derives the EVM
   address from the key, checks it against the mirror node, and refuses a mismatch before
   anything is written to `.env`.

2. **Fund the agents** (Hedera creates an account on its first transfer):

   ```bash
   PROOF402_NETWORK=hedera bun run hedera:fund   # 200 HBAR each
   ```

3. **Run the five facts.** This deploys a fresh contract set, mints the buyer's MockUSDC,
   creates both tasks, runs both invalid attempts and captures task B:

   ```bash
   PROOF402_NETWORK=hedera PROOF402_DEMO_DEADLINE_A=600 bun run demo
   ```

4. **After task A's deadline**, reclaim it and rebuild the receipts:

   ```bash
   PROOF402_NETWORK=hedera bun run buyer reclaim A
   PROOF402_NETWORK=hedera bun run buyer sweep
   PROOF402_NETWORK=hedera bun run receipts
   ```

5. **Check on Hashscan:** escrow token balance 0.00, buyer 95.00, specialist B +4.95,
   treasury +0.05, solvency shortfall 0.

## Relay behaviour that differs from Base

1. **Endpoints.** The JSON-RPC relay is `https://testnet.hashio.io/api`; the bare host
   redirects (302) to a web page. The public mirror node is `testnet.mirrornode.hedera.com`.
   A hyphenated variant of either hostname fails without an error.
2. **Gas estimation.** The relay's estimator rejects some calls that Base accepts, so every
   agent write on Hedera sets an explicit 9M gas ceiling (`gasCeiling()` in
   `agents/src/chain.ts`).
3. **Log queries.** Ranged `eth_getLogs` results are inconsistent while
   `eth_getTransactionReceipt` is reliable: a scan that returned a `TaskReclaimed` event
   returned nothing for the identical request for more than 15 minutes afterwards. The
   receipt builder retries the scan and accepts an operator-supplied terminal transaction
   as a hint (`bun run receipts A 0x<tx>`). Amounts are decoded from that transaction's own
   logs, never taken from the caller.

## Base Sepolia and Hedera compared

| | Base Sepolia | Hedera testnet |
|---|---|---|
| Finality | about 2 seconds | under a second (hashgraph consensus) |
| Gas per task | about 1.4M gas: creation, a failing and a passing proof (about 0.00002 testnet ETH at the 0.006 gwei of these runs) | under a cent (HBAR) |
| Settlement token | Circle USDC | MockUSDC (see above) |
| Contracts | the same Solidity | the same Solidity |
| Policy hash | `chainId` 84532 | `chainId` 296 |
| Receipts | one schema | the same schema; `chain_id` differs |
| Names | `pay402.base.eth` | none: agents are identified by address |
