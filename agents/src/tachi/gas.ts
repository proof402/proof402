/**
 * Proof402 — Tachi EVM gas tank.
 *
 * The Tachi EVM pays gas in sats, and it only accepts VTXOs owned by the
 * signing pubkey. Vault-owned sats are rejected by design (a vault note is
 * locked to the validator quorum), so the buyer cannot spend vault funds on
 * gas and neither can B.
 *
 * This script funds the two identities the demo needs:
 *
 *   1. move sats from the buyer's BIP-84 wallet to the buyer's own P2TR
 *      (the onchain output that backs a free ledger note),
 *   2. register a DEPOSIT on the Tachi ledger owned by the buyer pubkey,
 *   3. split it with a ledger-only TRANSFER so B also holds a free note.
 *
 * No PSBT, no vault, no validator quorum — ledger-native notes move with one
 * Schnorr signature each. Idempotent: re-running reads the onchain state and
 * only does what is missing.
 *
 *   bun run tachi:gas [--sats 6000] [--to-b 1000]
 */

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { Buffer } from "node:buffer";
import { payments } from "bitcoinjs-lib";
import { getWalletNetwork } from "@tachibtc/taurus-wallet-aggregator";
import { REPO_ROOT } from "../env";
import {
  SIGNET_RPC,
  SIGNET_EXPLORER,
  buyerContext,
  buyerTaprootSigner,
  specialistB,
  spendable,
  tachiClient,
  tachiMnemonic,
} from "./common";

const SETUP_PATH = join(REPO_ROOT, "runtime", "tachi-setup.json");
const GAS_PATH = join(REPO_ROOT, "runtime", "tachi-gas.json");

type SetupState = {
  buyerPubKey: string;
  bPubKey: string;
  buyerEvm: string;
  bEvm: string;
  depositTxid: string;
};

type GasState = {
  /** L1 txid paying the buyer's own P2TR — the backing output of the free note. */
  fundingTxid: string;
  fundingVout: number;
  /** Ledger DEPOSIT that turned that output into a buyer-owned VTXO. */
  depositLedgerTx: string;
  buyerNoteId: string;
  amountSats: number;
  /** Ledger TRANSFER that gave B a free note. */
  splitTx: string | null;
  bNoteId: string | null;
  bSats: number | null;
  savedAt: string;
};

const arg = (name: string, fallback: number): number => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? Number(process.argv[i + 1]) : fallback;
};

const GAS_SATS = BigInt(arg("sats", 6_000));
const TO_B = BigInt(arg("to-b", 1_000));
const DUST_RESERVE = 300n;

const save = (s: GasState) =>
  writeFileSync(GAS_PATH, JSON.stringify(s, null, 2) + "\n", { mode: 0o644 });

async function waitRawTx(client: ReturnType<typeof tachiClient>, txid: string) {
  for (let i = 0; i < 80; i++) {
    try {
      const r = await client.bitcoinRPC<{
        confirmations?: number;
        vout: Array<{ n: number; value: number; scriptPubKey: { hex: string } }>;
      }>({ method: "getrawtransaction", params: [txid, true] });
      if (r.result) return r.result;
    } catch {
      /* not in the mempool view yet */
    }
    await new Promise((r) => setTimeout(r, 5_000));
  }
  throw new Error(`L1 tx ${txid} never appeared`);
}

async function main() {
  if (!existsSync(SETUP_PATH)) throw new Error("run bun run tachi:setup first");
  const setup = JSON.parse(readFileSync(SETUP_PATH, "utf8")) as SetupState;
  const prior = existsSync(GAS_PATH) ? (JSON.parse(readFileSync(GAS_PATH, "utf8")) as GasState) : null;

  const client = tachiClient();
  const buyer = buyerContext(tachiMnemonic());
  const B = specialistB();
  const buyerXOnly = buyer.pubKey;

  // The P2TR that a buyer-signed key-path spend controls: internal key == the
  // account x-only key, no script tree (BIP-341 key-path-only output).
  const buyerP2tr = payments.p2tr({
    internalPubkey: Buffer.from(buyerXOnly, "hex"),
    network: getWalletNetwork("signet").bitcoinjsNetwork,
  }).address!;

  console.log(`\n== TACHI EVM GAS TANK ==`);
  console.log(`   buyer    ${buyer.evmAddress}  note-owner ${buyerXOnly.slice(0, 16)}…`);
  console.log(`   B        ${B.evmAddress}  note-owner ${B.pubKey.slice(0, 16)}…`);
  console.log(`   buyer P2TR ${buyerP2tr}\n`);

  let state: GasState;

  if (prior?.depositLedgerTx) {
    console.log(`   · free note already registered (${prior.depositLedgerTx.slice(0, 16)}…) — skipping funding`);
    state = prior;
  } else {
    // -------------------------------------------------------- 1. backing utxo --
    // The wallet only pays p2wpkh destinations, so it cannot send straight to
    // the buyer's P2TR. The Tachi ledger's DEPOSIT declaration is what actually
    // creates a pubkey-owned note (the vault leg used the same call), so we try
    // the onchain backing first and fall back to the ledger-native declaration.
    // scantxoutset is single-flight on the node; another client may hold it.
    for (let i = 0; ; i++) {
      try {
        await buyer.wallet.sync();
        break;
      } catch (e) {
        const msg = (e as Error).message;
        if (i >= 12 || !/Scan already in progress/.test(msg)) throw e;
        console.log(`   · utxo scan busy, retrying (${i + 1}/12)…`);
        await new Promise((r) => setTimeout(r, 10_000));
      }
    }
    console.log(`   wallet balance ${buyer.wallet.balance.total} sats`);

    let fundingTxid = "";
    let fundingVout = 0;
    try {
      const send = await buyer.wallet.send({ to: buyerP2tr, amount: GAS_SATS, feeRate: 2 });
      const raw = await waitRawTx(client, send.txid);
      const expected = `5120${buyerXOnly}`;
      const vout = raw.vout.find((o) => o.scriptPubKey.hex.toLowerCase() === expected);
      if (!vout) throw new Error(`no P2TR output matching the buyer key in ${send.txid}`);
      fundingTxid = send.txid;
      fundingVout = vout.n;
      console.log(`   ✓ sent ${GAS_SATS} sats to the buyer P2TR (output #${vout.n})`);
      console.log(`     ${SIGNET_EXPLORER}/tx/${send.txid}`);
    } catch (e) {
      console.log(`   · wallet cannot pay a p2tr destination (${(e as Error).message.split(":")[0]})`);
      console.log(`   · using the ledger-native DEPOSIT declaration instead`);
    }

    // -------------------------------------------------- 2. ledger deposit --
    const { buildTachiTxDeposit, signTachiTx, broadcastTachiTx, vtxoIdFromDeposit, waitForVtxoCommit } =
      await import("@tachibtc/taurus-vault-core");
    const draft = buildTachiTxDeposit({
      userXOnly: Buffer.from(buyerXOnly, "hex"),
      amountSats: GAS_SATS,
      nonce: 3n, // DEPOSIT 0 · VAULT_OPEN 1 · stipend TRANSFER 2
      feeSats: 1n,
    });
    const tachiTx = await signTachiTx(draft, buyerTaprootSigner(buyer));
    await broadcastTachiTx(tachiTx, { url: `${SIGNET_RPC}/tachi_txBroadcastSync` });
    const noteId = vtxoIdFromDeposit(tachiTx, 0);
    console.log(`   ✓ ledger DEPOSIT broadcast — note ${noteId.toString("hex").slice(0, 16)}…`);
    await waitForVtxoCommit(noteId, {
      baseUrl: SIGNET_RPC,
      overallTimeoutMs: 180_000,
      pollIntervalMs: 2_000,
    });

    state = {
      fundingTxid,
      fundingVout,
      depositLedgerTx: noteId.toString("hex"),
      buyerNoteId: noteId.toString("hex"),
      amountSats: Number(GAS_SATS),
      splitTx: null,
      bNoteId: null,
      bSats: null,
      savedAt: new Date().toISOString(),
    };
    save(state);
    console.log(`   ✓ note committed to the ledger`);
  }

  // verify the note is visible as spendable gas for the buyer
  const before = await spendable(client, buyerXOnly);
  console.log(`\n   buyer spendable: ${before.total} sats across ${before.ids.length} note(s)`);
  if (before.total === 0n) throw new Error("deposit committed but no spendable note appeared");

  // -------------------------------------------------------- 3. split to B --
  if (state.splitTx) {
    console.log(`   · B already funded (${state.splitTx.slice(0, 16)}…)`);
  } else {
    const { buildTachiTxLedgerTransfer, signTachiTx, broadcastTachiTx, tachiTxHash } = await import(
      "@tachibtc/taurus-vault-core"
    );
    const coins = await client.getAddressVtxos(buyerXOnly);
    const live = coins.vtxos.filter((v) => !v.spent && !v.locked);
    const total = live.reduce((s, v) => s + BigInt(v.amount), 0n);
    const fee = 1n;
    if (total < TO_B + fee + DUST_RESERVE) {
      throw new Error(`note too small to split: ${total} sats, need ${TO_B + fee + DUST_RESERVE}`);
    }
    const ledgerTx = buildTachiTxLedgerTransfer({
      senderXOnly: Buffer.from(buyerXOnly, "hex"),
      inputs: live.map((v) => ({ vtxoId: Buffer.from(v.id, "hex"), valueSats: BigInt(v.amount) })),
      to: Buffer.from(B.pubKey, "hex"),
      amountSats: TO_B,
      feeSats: fee,
      nonce: 4n,
    });
    const signed = await signTachiTx(ledgerTx, buyerTaprootSigner(buyer));
    await broadcastTachiTx(signed, { url: `${SIGNET_RPC}/tachi_txBroadcastSync` });
    const hash = (await tachiTxHash(signed)).toString("hex");
    console.log(`   ✓ ledger TRANSFER ${TO_B} sats → B's pubkey`);
    console.log(`     ${SIGNET_EXPLORER}/tx/${hash}`);

    state.splitTx = hash;
    state.bSats = Number(TO_B);
    state.savedAt = new Date().toISOString();
    save(state);
  }

  // ------------------------------------------------------------ 4. verdict --
  // Ledger notes settle asynchronously; give the daemon a moment, then report.
  for (let i = 0; i < 20; i++) {
    const b = await spendable(client, B.pubKey);
    if (b.total >= TO_B || i === 19) {
      if (b.total > 0n) {
        state.bNoteId = b.ids[0] ?? state.bNoteId;
        save(state);
      }
      const a = await spendable(client, buyerXOnly);
      console.log(`\n   FINAL  buyer ${a.total} sats (${a.ids.length} note) · B ${b.total} sats (${b.ids.length} note)`);
      if (b.total > 0n && a.total > 0n) {
        console.log(`\n   Both identities can pay Tachi EVM gas. Run: bun run tachi:demo\n`);
        return;
      }
    }
    await new Promise((r) => setTimeout(r, 3_000));
  }
  throw new Error("B's note never became spendable");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
