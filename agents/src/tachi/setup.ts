/**
 * Proof402 — Tachi setup: faucet wallet → vault → funded VTXOs → B's stipend.
 *
 * Run once before the demo. Steps, all on Bitcoin Signet via the public daemon:
 *
 *   1. buyer P2WPKH wallet from the .env mnemonic (generated on first run)
 *   2. Taurus vault for the buyer (from the wallet) and for specialist B
 *      (from B's raw key — createVault accepts a pre-derived userPubkey)
 *   3. FAUCET GATE: the buyer address needs a few thousand signet sats.
 *      If the balance is zero this prints the address and stops — fund it,
 *      then rerun. No funds, no leg: we never fake the BTC side.
 *   4. deposit sats into the buyer vault (real Bitcoin tx), register the
 *      VTXO on the Tachi ledger, wait for the commit
 *   5. cooperative transfer of a small stipend into B's vault — this is the
 *      full quorum ceremony (user sig + KDHT 5-of-7 via cosignTransfer),
 *      and it leaves B with VTXOs to pay EVM gas for its reveals
 *
 *   bun run tachi:setup
 */

import { writeFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Buffer } from "node:buffer";
import {
  SIGNET_RPC,
  SIGNET_EXPLORER,
  buyerContext,
  buyerTaprootSigner,
  explorerTx,
  specialistB,
  tachiClient,
  tachiMnemonic,
} from "./common";
import { REPO_ROOT, env } from "../env";

const SETUP_PATH = join(REPO_ROOT, "runtime", "tachi-setup.json");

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
  stipendTxHash: string | null;
  amountSats: number;
  stipendSats: number;
  savedAt: string;
};

function load(): SetupState | null {
  if (!existsSync(SETUP_PATH)) return null;
  return JSON.parse(readFileSync(SETUP_PATH, "utf8")) as SetupState;
}

function save(s: SetupState) {
  writeFileSync(SETUP_PATH, JSON.stringify(s, null, 2));
}

const DEPOSIT_SATS = 60_000n; // vault + EVM gas for the whole demo, sub-cent each
const STIPEND_SATS = 5_000n; // specialist B's gas VTXO

async function main() {
  const client = tachiClient();
  const health = await client.getHealth();
  console.log(`\n== Tachi setup (signet) — node ${health.status}, validators ${health.validators} ==`);

  const mnemonic = tachiMnemonic();
  const buyer = buyerContext(mnemonic);
  const B = specialistB();

  console.log(`   buyer EVM      ${buyer.evmAddress} (from the wallet key)`);
  console.log(`   B EVM          ${B.evmAddress} (from the specialist key)`);

  // ---------------------------------------------------------------- vaults --
  const { createVault, verifyVaultP2tr } = await import("@tachibtc/taurus-vault-core");
  const buyerVault = await createVault({
    network: "signet",
    userWallet: buyer.wallet,
    validators: { endpoint: `${SIGNET_RPC}/tachi_validators` },
  });
  verifyVaultP2tr(buyerVault.p2tr);

  const bVault = await createVault({
    network: "signet",
    userPubkey: B.pubKey, // pre-derived: B needs no wallet, only a vault to receive
    validators: { endpoint: `${SIGNET_RPC}/tachi_validators` },
  });
  verifyVaultP2tr(bVault.p2tr);

  console.log(`   buyer vault    ${buyerVault.p2tr.address}`);
  console.log(`   B vault        ${bVault.p2tr.address}`);

  // ---------------------------------------------------------- faucet gate --
  await buyer.wallet.sync();
  const faucetAddress = buyer.wallet.receiveAddress;
  const balance = buyer.wallet.balance;
  console.log(`   buyer wallet   ${faucetAddress} · ${balance.total} sats`);

  if (balance.total < DEPOSIT_SATS + 2_000n) {
    console.log(`\n  ⚠ FAUCET GATE: fund ${faucetAddress} with signet sats (a few thousand is plenty), then rerun.`);
    console.log(`    suggestions: https://signetfaucet.com · https://faucet.signet.ignition.dev`);
    const stub: SetupState = {
      buyerVaultAddress: buyerVault.p2tr.address,
      bVaultAddress: bVault.p2tr.address,
      buyerPubKey: buyer.pubKey,
      bPubKey: B.pubKey,
      buyerEvm: buyer.evmAddress,
      bEvm: B.evmAddress,
      faucetAddress,
      depositTxid: "",
      vtxoIdHex: "",
      stipendTxHash: null,
      amountSats: Number(DEPOSIT_SATS),
      stipendSats: Number(STIPEND_SATS),
      savedAt: new Date().toISOString(),
    };
    save(stub);
    process.exit(2); // distinct code: funded-but-not-ready
  }

  const prior = load();

  // ------------------------------------------------------------ deposit --
  let state: SetupState;
  if (prior?.depositTxid) {
    console.log(`   · deposit already made: ${prior.depositTxid.slice(0, 16)}… — skipping`);
    state = prior;
  } else {
    const { depositToVault } = await import("@tachibtc/taurus-vault-core");
    console.log(`\n   depositing ${DEPOSIT_SATS} sats into the buyer vault…`);
    const deposit = await depositToVault({
      vault: buyerVault,
      userWallet: buyer.wallet,
      rpc: buyer.rpc,
      amountSats: DEPOSIT_SATS,
      feeRateSatVb: 2,
    });
    console.log(`   ✓ deposit tx ${deposit.txid} — waiting for a signet confirmation…`);
    state = {
      buyerVaultAddress: buyerVault.p2tr.address,
      bVaultAddress: bVault.p2tr.address,
      buyerPubKey: buyer.pubKey,
      bPubKey: B.pubKey,
      buyerEvm: buyer.evmAddress,
      bEvm: B.evmAddress,
      faucetAddress,
      depositTxid: deposit.txid,
      vtxoIdHex: "",
      stipendTxHash: null,
      amountSats: Number(DEPOSIT_SATS),
      stipendSats: Number(STIPEND_SATS),
      savedAt: new Date().toISOString(),
    };
    save(state);
  }

  // -------------------------------------------- register VTXO on the ledger --
  if (!state.vtxoIdHex) {
    const { buildTachiTxDeposit, signTachiTx, broadcastTachiTx, vtxoIdFromDeposit, waitForVtxoCommit } =
      await import("@tachibtc/taurus-vault-core");
    const draft = buildTachiTxDeposit({
      userXOnly: Buffer.from(state.buyerPubKey, "hex"),
      amountSats: DEPOSIT_SATS,
      nonce: 0n,
      feeSats: 2n,
    });
    const tachiTx = await signTachiTx(draft, buyerTaprootSigner(buyer));
    await broadcastTachiTx(tachiTx, {
      url: `${SIGNET_RPC}/tachi_txBroadcastSync`,
    });
    const vtxoId = vtxoIdFromDeposit(tachiTx, 0);
    console.log(`   ✓ DEPOSIT registered on the Tachi ledger — waiting for commit…`);
    await waitForVtxoCommit(vtxoId, {
      baseUrl: SIGNET_RPC,
      overallTimeoutMs: 120_000,
      pollIntervalMs: 2_000,
    });
    state.vtxoIdHex = vtxoId.toString("hex");
    save(state);
    console.log(`   ✓ VTXO committed: ${state.vtxoIdHex}`);
  } else {
    console.log(`   · VTXO already committed: ${state.vtxoIdHex}`);
  }

  // ------------------------------------------ stipend: the full ceremony --
  if (!state.stipendTxHash) {
    const {
      buildVtxoPsbt,
      verifyVtxoPsbt,
      signVtxoPsbtAsUser,
      cosignTransfer,
      finalizeVtxoPsbt,
      buildTachiTxTransfer,
      signTachiTx,
      broadcastTachiTx,
      tachiTxHash,
    } = await import("@tachibtc/taurus-vault-core");

    console.log(`\n   cooperative transfer of ${STIPEND_SATS} sats → B's vault (user sig + KDHT 5-of-7)…`);
    const feeOpts = { maxFeeSats: 1_000n };
    const psbtInputs = [
      {
        txid: state.depositTxid,
        vout: 0,
        valueSats: DEPOSIT_SATS,
        scriptPubKey: buyerVault.p2tr.output.toString("hex"),
        vtxoId: Buffer.from(state.vtxoIdHex, "hex"),
      },
    ];
    const psbtOutputs = [
      { address: bVault.p2tr.address, valueSats: STIPEND_SATS },
      { address: buyerVault.p2tr.address, valueSats: DEPOSIT_SATS - STIPEND_SATS - 200n },
    ];
    const built = buildVtxoPsbt({
      vault: buyerVault,
      inputs: psbtInputs,
      outputs: psbtOutputs,
      feeSats: 200n,
    });
    verifyVtxoPsbt(built.psbt, buyerVault, feeOpts);
    await signVtxoPsbtAsUser(built.psbt, buyerTaprootSigner(buyer), buyerVault, feeOpts);
    const cosigned = await cosignTransfer(built.psbt, buyerVault, {
      url: `${SIGNET_RPC}/tachi_signTransfer`,
      fetchImpl: fetch,
    });
    console.log(
      `   · quorum partials: ${cosigned.signatures} reported / ${cosigned.attached} attached (${cosigned.signers.length} signers)`,
    );
    finalizeVtxoPsbt(built.psbt, buyerVault, feeOpts);
    const draft = buildTachiTxTransfer({
      vault: buyerVault,
      inputs: psbtInputs,
      outputs: psbtOutputs,
      feeSats: 200n,
      nonce: 1n, // DEPOSIT used nonce 0
      psbt: built.psbt,
    });
    const tachiTx = await signTachiTx(draft, buyerTaprootSigner(buyer));
    await broadcastTachiTx(tachiTx, { url: `${SIGNET_RPC}/tachi_txBroadcastSync` });
    state.stipendTxHash = (await tachiTxHash(tachiTx)).toString("hex");
    save(state);
    console.log(`   ✓ stipend transfer broadcast — ${explorerTx(state.stipendTxHash)}`);
  } else {
    console.log(`   · stipend already sent: ${state.stipendTxHash.slice(0, 16)}…`);
  }

  // ------------------------------------------------------------------ done --
  const buyerVtxos = await client.getAddressVtxos(state.buyerPubKey);
  const bVtxos = await client.getAddressVtxos(state.bPubKey);
  const sum = (xs: readonly { spent: boolean; locked: boolean; amount: number }[]) =>
    xs.filter((v) => !v.spent && !v.locked).reduce((a, v) => a + BigInt(v.amount), 0n);
  console.log(`\n== setup complete ==`);
  console.log(`   buyer VTXOs ${sum(buyerVtxos.vtxos)} sats · B VTXOs ${sum(bVtxos.vtxos)} sats`);
  console.log(`   state → runtime/tachi-setup.json`);
  void env;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
