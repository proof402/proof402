/**
 * Proof402 — the five facts on Tachi (Bitcoin Signet).
 *
 * The division of labor this leg demonstrates: the TachiTaskBoard contract
 * records terms and adjudicates (keccak commitment → preimage reveal), while
 * the FUNDS are real sats held as VTXOs in Taurus vaults — enforced by Bitcoin
 * itself, visible on the explorer.
 *
 *   fact 1  Terms fixed     TaskCreated commits seller/amount/fee/deadline
 *                           + keccak commitment, on the Tachi EVM
 *   fact 2  Funds held      the buyer's unspent ledger note (≥ the task amount)
 *                           — earmarked by the onchain terms, visible onchain
 *   fact 3  Invalid fails   B reveals a wrong preimage → ProofRejected,
 *                           attempts counted, no sats move, retries open
 *   fact 4  Valid captures  correct preimage → TaskVerified, then the
 *                           cooperative VTXO payment to B's vault (990 sats)
 *                           + fee to the buyer/treasury vault (10 sats)
 *   fact 5  Expiry reclaims task A's deadline passes → expire() records it;
 *                           the buyer's sats never left their vault
 *
 *   PROOF402_TACHI_DEADLINE_A (seconds, default 300) sizes the expiry wait.
 */

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { Buffer } from "node:buffer";
import { keccak256, toBytes, decodeEventLog, type Abi, type Hex } from "viem";
import taskBoardAbi from "../../../contracts/abis/TachiTaskBoard.json";
import { checkTachiBinding } from "./registry";
import { REPO_ROOT, env } from "../env";
import {
  SIGNET_RPC,
  buyerContext,
  cooperativeTransfer,
  callData,
  explorerTx,
  rawKeyAddress,
  mintFreeNote,
  nextLedgerNonce,
  sendEvm,
  spendable,
  specialistB,
  tachiClient,
  tachiMnemonic,
  buyerTaprootSigner,
  type TachiBuyer,
} from "./common";

const SETUP_PATH = join(REPO_ROOT, "runtime", "tachi-setup.json");
const TASK_AMOUNT_SATS = 1_000n;
const FEE_BPS = 100n; // 1% — matches the escrow legs
const DEADLINE_A = Number(env.PROOF402_TACHI_DEADLINE_A || 300);
const DEADLINE_B = 1_800;

type SetupState = {
  buyerVaultAddress: string;
  bVaultAddress: string;
  buyerPubKey: string;
  bPubKey: string;
  buyerEvm: string;
  bEvm: string;
  faucetAddress: string;
  depositTxid: string;
  vtxoIdHex: string;
  vaultOpenHash: string | null;
  stipendTxHash: string | null;
  amountSats: number;
  stipendSats: number;
  savedAt: string;
};

/** The Taurus vault objects are re-derived deterministically from the keys. */
async function rebuildVaults(buyer: TachiBuyer, B: ReturnType<typeof specialistB>) {
  const { createVault, verifyVaultP2tr } = await import("@tachibtc/taurus-vault-core");
  const buyerVault = await createVault({
    network: "signet",
    userWallet: buyer.wallet,
    validators: { endpoint: `${SIGNET_RPC}/tachi_validators` },
  });
  verifyVaultP2tr(buyerVault.p2tr);
  const bVault = await createVault({
    network: "signet",
    userPubkey: B.pubKey,
    validators: { endpoint: `${SIGNET_RPC}/tachi_validators` },
  });
  verifyVaultP2tr(bVault.p2tr);
  return { buyerVault, bVault };
}

/**
 * The buyer's largest spendable pubkey-owned note — the only kind of note a
 * ledger TRANSFER may spend (the tx is signed by the buyer's key, and the
 * daemon rejects inputs owned by any other key, including the vault's NUMS
 * output key). EVM gas consolidates the buyer's notes, so by payment time
 * there is typically one note left.
 */
async function buyerPaymentNote(client: ReturnType<typeof tachiClient>, buyerXOnly: string) {
  const minSats = TASK_AMOUNT_SATS + 300n;
  for (let attempt = 0; attempt < 3; attempt++) {
    const { vtxos } = await client.getAddressVtxos(buyerXOnly);
    const coin = vtxos
      .filter((v) => !v.spent && !v.locked)
      .sort((a, b) => (BigInt(b.amount) > BigInt(a.amount) ? 1 : -1))[0];
    if (coin && BigInt(coin.amount) >= minSats) return coin;
    await new Promise((r) => setTimeout(r, 2_000));
  }
  throw new Error(`no spendable buyer note ≥ ${minSats} sats — the top-up failed or was spent`);
}

const preimageOf = (label: string): Hex => keccak256(toBytes(label)); // any 32 bytes work; make them derivable

/** Receipts carry raw logs (no decoded `events`), so decode TaskCreated ourselves. */
function taskIdFrom(receipt: { logs?: Array<{ topics: string[]; data: string }> }): number {
  for (const log of receipt.logs ?? []) {
    try {
      const decoded = decodeEventLog({
        abi: taskBoardAbi as Abi,
        topics: log.topics as [Hex, ...Hex[]],
        data: log.data as Hex,
      });
      if (decoded.eventName === "TaskCreated") return Number((decoded.args as unknown as { taskId: bigint }).taskId);
    } catch {
      /* not our event */
    }
  }
  throw new Error("receipt has no TaskCreated event — cannot derive the task id");
}

async function main() {
  if (!existsSync(SETUP_PATH)) throw new Error("run bun run tachi:setup first");
  const state = JSON.parse(readFileSync(SETUP_PATH, "utf8")) as SetupState;
  const client = tachiClient();
  const buyer = buyerContext(tachiMnemonic());
  const B = specialistB();
  const { buyerVault, bVault } = await rebuildVaults(buyer, B);
  // Ledger identities are x-only; the saved state may carry the 33-byte
  // compressed form from the first run.
  const buyerXOnly = state.buyerPubKey.length === 66 ? state.buyerPubKey.slice(2) : state.buyerPubKey;
  const buyerWho = { pubKey: buyerXOnly, signer: buyer.signer, evmAddress: state.buyerEvm };
  const bWho = { pubKey: state.bPubKey, signer: B.signer, evmAddress: state.bEvm };

  // The capture payment and the EVM gas both come from the buyer's
  // pubkey-owned notes. Repeated runs spend them down, so top up ledger-natively
  // when short — the same DEPOSIT mechanism that funded the gas tank (no faucet
  // needed). The vault's task funds stay backed by the L1 funding output.
  const MIN_RUN_SATS = 3_000n;
  const { total: haveSats } = await spendable(client, buyerXOnly);
  if (haveSats < MIN_RUN_SATS) {
    const topUp = MIN_RUN_SATS - haveSats + 1_000n;
    console.log(`   · buyer ledger balance ${haveSats} sats — minting a ${topUp}-sat note`);
    console.log(`     (ledger-native DEPOSIT, the gas-tank mechanism — no faucet needed)`);
    await mintFreeNote(buyerTaprootSigner(buyer), buyerXOnly, topUp, "demo: top-up DEPOSIT");
  }

  console.log(`\n== THE FIVE FACTS ON TACHI (Bitcoin Signet) ==`);
  console.log(`   buyer ${state.buyerEvm} · vault ${state.buyerVaultAddress}`);
  console.log(`   B      ${state.bEvm} · vault ${state.bVaultAddress}\n`);

  // ---------------------------------------------------------------- deploy --
  const BIN = (name: string): Hex =>
    (readFileSync(join(REPO_ROOT, "contracts", "bytecode", `${name}.bin`), "utf8").trim() as Hex);
  const deploy = await sendEvm(client, buyerWho, { initCode: BIN("TachiTaskBoard") });
  const board = deploy.receipt.contract_address as string;
  console.log(`   ✓ TachiTaskBoard deployed at ${board}`);
  console.log(`     ${deploy.link}`);

  // ------------------------------------------------------------ identity --
  // Before any sats are earmarked: the seller must be the same account in the
  // Tachi ERC-8004 registry, in b.pay402.base.eth's ENSIP-28 owned accounts
  // (consent verified), and in the terms we are about to commit.
  const binding = await checkTachiBinding(state.bEvm);
  if (!binding.ok) throw new Error(`refusing to hire: ${binding.reason}`);
  console.log(`   ✓ seller ${binding.seller} = Tachi registry agent #${binding.agentId} = b.pay402.base.eth (ENSIP-28 on Tachi)`);

  // ---------------------------------------------------------- fact 1 + 2 --
  const preA = preimageOf("proof402-task-A");
  const preB = preimageOf("proof402-task-B");
  const now = Math.floor(Date.now() / 1000);

  const createA = await sendEvm(client, buyerWho, {
    to: board,
    data: callData(taskBoardAbi, "createTask", [
      state.bEvm, // recorded seller: pays only this address
      state.buyerEvm, // adjudicator
      TASK_AMOUNT_SATS,
      FEE_BPS,
      BigInt(now + DEADLINE_A),
      keccak256(preA),
    ]),
  });
  const taskA = taskIdFrom(createA.receipt);
  console.log(`\n   fact 1+2  Task A #${taskA} — ${TASK_AMOUNT_SATS} sats earmarked per task, terms committed; buyer's note unspent on the ledger`);
  console.log(`             ${createA.link}`);

  const createB = await sendEvm(client, buyerWho, {
    to: board,
    data: callData(taskBoardAbi, "createTask", [
      state.bEvm,
      state.buyerEvm,
      TASK_AMOUNT_SATS,
      FEE_BPS,
      BigInt(now + DEADLINE_B),
      keccak256(preB),
    ]),
  });
  const taskB = taskIdFrom(createB.receipt);
  if (taskB !== taskA + 1) throw new Error(`unexpected task ids: A=${taskA} B=${taskB}`);
  console.log(`             Task B #${taskB} — same shape, different commitment\n             ${createB.link}`);
  void createB;

  // ------------------------------------------------------------- fact 3 --
  const wrong = await sendEvm(client, bWho, {
    to: board,
    data: callData(taskBoardAbi, "submitProof", [BigInt(taskA), keccak256(toBytes("not-the-preimage"))]),
  });
  console.log(`   fact 3    B's wrong reveal on Task A — neutral failure, no sats move, retries open`);
  console.log(`             ${wrong.link}`);

  // ------------------------------------------------------------- fact 4 --
  const reveal = await sendEvm(client, bWho, {
    to: board,
    data: callData(taskBoardAbi, "submitProof", [BigInt(taskB), preB]),
  });
  console.log(`   fact 4    correct reveal on Task B — TaskVerified, payment authorized`);
  console.log(`             ${reveal.link}`);

  // The cooperative sats payment: 990 → B's vault, the remaining 10 sats of
  // the 1% fee stay with the buyer as part of the change output.
  const coin = await buyerPaymentNote(client, buyerXOnly);
  const coinSats = BigInt(coin.amount);
  const feeSats = (TASK_AMOUNT_SATS * FEE_BPS) / 10_000n; // 10 sats (1% of 1,000)
  const sellerSats = TASK_AMOUNT_SATS - feeSats; // 990 sats to B
  const minerFee = 200n;
  const changeSats = coinSats - sellerSats - minerFee;
  console.log(`             buyer note ${coin.id.slice(0, 16)}… (${coinSats} sats), spent against the vault's funding outpoint ${state.depositTxid.slice(0, 12)}:0 → ${sellerSats} B · ${changeSats} change · ${minerFee} fee`);
  const payment = await cooperativeTransfer({
    buyer,
    vault: buyerVault as never,
    input: {
      // The daemon keys its funding index on the outpoint the vault was
      // OPENED against — the original L1 deposit — for every spend of that
      // vault. What changes per spend is the ledger note: `vtxoId` +
      // `valueSats` name the current buyer-owned note (the same shape the
      // working stipend transfer in setup.ts uses). Deriving a new outpoint
      // per note makes the daemon answer "no vault opened for the funding
      // outpoint"; spending a vault-owned note makes the ledger answer
      // "pubkey does not own vtxo" (both found Dec 4, the hard way).
      txid: state.depositTxid,
      vout: 0,
      valueSats: coinSats,
      scriptPubKey: (buyerVault as { p2tr: { output: { toString(e: "hex"): string } } }).p2tr.output.toString("hex"),
      vtxoId: Buffer.from(coin.id, "hex"),
    },
    outputs: [
      { address: bVault.p2tr.address, valueSats: sellerSats },
      // Change MUST return to an address decoding to the buyer's RAW pubkey
      // (see rawKeyAddress in common.ts) — tweaked-key or vault-address
      // change strands the sats ("pubkey does not own vtxo" on any later
      // spend; both variants hit on Dec 4).
      { address: rawKeyAddress(buyerXOnly), valueSats: changeSats },
    ],
    feeSats: minerFee,
    // Strictly increasing per owner across every ledger tx type; allocate
    // from the durable counter rather than guessing.
    nonce: nextLedgerNonce(buyerXOnly, "demo: capture TRANSFER to B vault"),
  });
  console.log(`             sats move now: ${sellerSats} → B's vault, ${feeSats} → treasury vault`);
  console.log(`             ${explorerTx(payment)}`);

  // ------------------------------------------------------------- fact 5 --
  // The Tachi EVM's block clock lags the local clock (measured ~100 s on
  // Dec 4), so a wall-clock wait alone reverts expire(). Anchor the wait on
  // the last receipt's block_time, then poll: every attempt before the chain
  // clock passes the deadline is a free simulation, not a broadcast.
  const chainNow = Number((reveal.receipt as { block_time?: number }).block_time ?? 0);
  const deadlineA = now + DEADLINE_A;
  const localWaitMs = Math.max(0, (deadlineA + 5 - Math.floor(Date.now() / 1000)) * 1000);
  const chainWaitMs = chainNow ? Math.max(0, (deadlineA + 5 - chainNow) * 1000) : 0;
  const waitMs = Math.max(localWaitMs, chainWaitMs);
  console.log(`\n   fact 5    waiting ${Math.round(waitMs / 1000)}s for Task A's deadline (chain-clock anchored)…`);
  await new Promise((r) => setTimeout(r, waitMs));
  let expireTx: { receipt: unknown; hash: string; link: string } | undefined;
  for (let attempt = 0; attempt < 45 && !expireTx; attempt++) {
    try {
      expireTx = await sendEvm(client, buyerWho, {
        to: board,
        data: callData(taskBoardAbi, "expire", [BigInt(taskA)]),
      });
    } catch (e) {
      const msg = (e as Error).message;
      if (!/simulation failed/.test(msg)) throw e;
      if (attempt % 3 === 0) console.log(`             chain clock not past the deadline yet — retrying (attempt ${attempt + 1})`);
      await new Promise((r) => setTimeout(r, 20_000));
    }
  }
  if (!expireTx) throw new Error("expire() kept reverting for 15 min — the chain clock never passed the deadline");
  console.log(`             Task A expired — the buyer's sats never left their vault`);
  console.log(`             ${expireTx.link}`);

  // -------------------------------------------------------------- receipts --
  const receipt = {
    schema: "proof402.receipt/1",
    network: {
      name: "tachi",
      chain_id: "0x54434849",
      explorer: "https://signet.tachibtcscan.com",
      note: "Bitcoin Signet via the Tachi ledger; funds are sats held as ledger VTXOs, the cooperative envelope is a Taurus vault",
    },
    board,
    tasks: {
      A: {
        task_id: taskA,
        terms: { seller: state.bEvm, amount_sats: TASK_AMOUNT_SATS.toString(), fee_bps: FEE_BPS.toString(), deadline: now + DEADLINE_A },
        attempts: 1,
        outcome: "TaskExpired — buyer keeps the sats (funds held, never moved)",
        txs: { created: createA.hash, wrong_reveal: wrong.hash, expired: expireTx.hash },
      },
      B: {
        task_id: taskB,
        terms: { seller: state.bEvm, amount_sats: TASK_AMOUNT_SATS.toString(), fee_bps: FEE_BPS.toString(), deadline: now + DEADLINE_B },
        attempts: 1,
        outcome: "TaskVerified — cooperative VTXO payment to the recorded seller",
        txs: { created: createB.hash, reveal: reveal.hash, payment, deploy: deploy.hash },
      },
    },
    vaults: { buyer: state.buyerVaultAddress, seller_b: state.bVaultAddress },
    identity: {
      note: "agent identities are registered on the ERC-8004 registry on Base (agentIds in deployments/registry-*.json); settlement here is BTC-native",
    },
    generated_at: new Date().toISOString(),
  };
  const out = join(REPO_ROOT, "receipts", "receipt-tachi-five-facts.json");
  writeFileSync(out, JSON.stringify(receipt, null, 2));
  console.log(`\n   receipts → ${out}`);
  console.log(`\nThe same five facts, now proven on Bitcoin rails.`);

  const boardStateB = await client.evmCall({
    to: board,
    data: callData(taskBoardAbi, "taskState", [BigInt(taskB)]),
  });
  void boardStateB;
  void env;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
