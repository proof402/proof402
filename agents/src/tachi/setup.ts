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
  rawKeyAddress,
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
  vaultOpenHash: string | null;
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

const DEPOSIT_SATS = 8_000n; // vault + EVM gas for the whole demo — one max faucet claim covers it
const STIPEND_SATS = 1_000n; // specialist B's gas VTXO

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
      vaultOpenHash: null,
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
      vaultOpenHash: null,
      stipendTxHash: null,
      amountSats: Number(DEPOSIT_SATS),
      stipendSats: Number(STIPEND_SATS),
      savedAt: new Date().toISOString(),
    };
    save(state);
  }

  // ---------------------------------------------- wait for deposit confirmation --
  // The ledger registration references the funding outpoint; on regtest the
  // tutorial mines a block here, on signet we wait for a real one.
  if (!state.vtxoIdHex) {
    console.log(`   · waiting for the deposit tx to confirm on signet…`);
    for (let i = 0; i < 40; i++) {
      try {
        const tx = await client.bitcoinRPC<{ blockhash?: string }>({
          method: "getrawtransaction",
          params: [state.depositTxid, true],
        });
        if (tx.result?.blockhash) {
          console.log(`   ✓ deposit confirmed`);
          break;
        }
      } catch {
        /* not visible yet */
      }
      if (i === 39) throw new Error("deposit tx did not confirm within ~10 minutes");
      await new Promise((r) => setTimeout(r, 15_000));
    }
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

  // -------------------------------------------- VAULT_OPEN on the ledger --
  // The cooperative co-sign gate requires the vault to be OPENED on the
  // ledger for its funding outpoint before any transfer can be co-signed
  // ("refund: no vault opened for the funding outpoint" — found Dec 4, the
  // hard way). Vault-open consumes the deposit VTXO for its fee and mints a
  // change VTXO that the stipend transfer will spend.
  if (!state.vaultOpenHash) {
    const {
      vaultOpenPayloadFromVault,
      buildTachiTxVaultOpen,
      signTachiTx,
      broadcastTachiTx,
      tachiTxHash,
      waitForTachiTxCommit,
    } = await import("@tachibtc/taurus-vault-core");

    const vaultOpen = vaultOpenPayloadFromVault(
      buyerVault,
      {
        // daemon stores the funding txid in internal byte order
        fundingTxid: Buffer.from(state.depositTxid, "hex").reverse(),
        fundingVout: 0,
      },
      { name: "proof402-buyer" },
    );
    const openFee = 100n;
    // The saved state may carry either the 33-byte compressed key (first run)
    // or the 32-byte x-only (later runs); vault-open identities want x-only.
    const buyerXOnly = state.buyerPubKey.length === 66 ? state.buyerPubKey.slice(2) : state.buyerPubKey;
    const openTx = buildTachiTxVaultOpen({
      userXOnly: Buffer.from(buyerXOnly, "hex"),
      vaultOpen,
      inputs: [{ vtxoId: Buffer.from(state.vtxoIdHex, "hex") }],
      outputs: [{ owner: Buffer.from(buyerXOnly, "hex"), amount: DEPOSIT_SATS - openFee }],
      feeSats: openFee,
      nonce: 1n, // DEPOSIT used nonce 0
    });
    const signedOpen = await signTachiTx(openTx, buyerTaprootSigner(buyer));
    await broadcastTachiTx(signedOpen, { url: `${SIGNET_RPC}/tachi_txBroadcastSync` });
    const openHash = (await tachiTxHash(signedOpen)).toString("hex");
    console.log(`   · VAULT_OPEN broadcast — waiting for ledger commit…`);
    await waitForTachiTxCommit(openHash, {
      baseUrl: SIGNET_RPC,
      overallTimeoutMs: 120_000,
      pollIntervalMs: 2_000,
    });
    state.vaultOpenHash = openHash;
    save(state);
    console.log(`   ✓ vault opened on the ledger — ${explorerTx(openHash)}`);
  } else {
    console.log(`   · vault already opened: ${state.vaultOpenHash.slice(0, 16)}…`);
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

    console.log(`\n   cooperative transfer of ${STIPEND_SATS} sats → B's vault (user sig + KDHT quorum)…`);
    const feeOpts = { maxFeeSats: 1_000n };

    // The VAULT_OPEN consumed the deposit VTXO; the stipend spends its change
    // VTXO, discovered on-ledger by owner key.
    // Change VTXO lookup: the deposit was registered under whatever key form
    // the first run used, so probe both x-only and compressed owner forms.
    const buyerXOnly = state.buyerPubKey.length === 66 ? state.buyerPubKey.slice(2) : state.buyerPubKey;
    let change: { id: string; amount: number } | undefined;
    for (const who of [buyerXOnly, state.buyerPubKey]) {
      try {
        const { vtxos } = await client.getAddressVtxos(who);
        change = vtxos.find((v) => !v.spent && !v.locked && BigInt(v.amount) >= STIPEND_SATS + 500n);
        if (change) break;
      } catch {
        /* try the other form */
      }
    }
    if (!change) throw new Error("no spendable change VTXO after vault-open — inspect getAddressVtxos");
    const changeSats = BigInt(change.amount);
    console.log(`   · spending change VTXO ${change.id.slice(0, 16)}… (${changeSats} sats)`);

    const psbtInputs = [
      {
        txid: state.depositTxid,
        vout: 0,
        valueSats: changeSats,
        scriptPubKey: buyerVault.p2tr.output.toString("hex"),
        vtxoId: Buffer.from(change.id, "hex"),
      },
    ];
    const psbtOutputs = [
      { address: bVault.p2tr.address, valueSats: STIPEND_SATS },
      // Change MUST go to an address that decodes to the buyer's RAW pubkey
      // (rawKeyAddress). A normal P2TR address encodes the TWEAKED key, and
      // the vault address the vault's NUMS key — the ledger records those as
      // the note owner, and a TRANSFER signed by the raw user key is then
      // rejected ("pubkey does not own vtxo"); both variants stranded change
      // on the first runs (found Dec 4).
      { address: rawKeyAddress(buyerXOnly), valueSats: changeSats - STIPEND_SATS - 200n },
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
      nonce: 2n, // DEPOSIT used 0, VAULT_OPEN used 1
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
  const buyerXOnly = state.buyerPubKey.length === 66 ? state.buyerPubKey.slice(2) : state.buyerPubKey;
  let buyerVtxos: { spent: boolean; locked: boolean; amount: number }[] = [];
  try {
    buyerVtxos = (await client.getAddressVtxos(buyerXOnly)).vtxos;
  } catch {
    buyerVtxos = (await client.getAddressVtxos(state.buyerPubKey)).vtxos;
  }
  const bVtxos = (await client.getAddressVtxos(state.bPubKey)).vtxos;
  const sum = (xs: readonly { spent: boolean; locked: boolean; amount: number }[]) =>
    xs.filter((v) => !v.spent && !v.locked).reduce((a, v) => a + BigInt(v.amount), 0n);
  console.log(`\n== setup complete ==`);
  console.log(`   buyer VTXOs ${sum(buyerVtxos)} sats · B VTXOs ${sum(bVtxos)} sats`);
  console.log(`   state → runtime/tachi-setup.json`);
  void env;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
