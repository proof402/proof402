/**
 * Proof402 — Tachi gas top-up.
 *
 * The demo needs EVM gas, and Tachi pays gas from VTXOs owned by the signer's
 * *pubkey* — vault balances cannot fund sendEvm. The faucet is captcha-walled,
 * so we recycle the buyer's own vault change: one cooperative transfer (the
 * same user-sig + KDHT quorum ceremony as setup) splits the vault VTXO into
 *
 *   · a small free P2TR VTXO owned by the buyer's pubkey  → EVM gas tank
 *   · the remainder back into the buyer's vault            → task funds
 *
 * Both the gas tank and the new vault outpoint are recorded in
 * runtime/tachi-setup.json so the demo spends them without guessing.
 *
 *   bun run tachi:topup
 */

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { Buffer } from "node:buffer";
import * as bitcoin from "bitcoinjs-lib";
import {
  SIGNET_RPC,
  buyerContext,
  cooperativeTransfer,
  explorerTx,
  specialistB,
  tachiClient,
  tachiMnemonic,
} from "./common";
import { REPO_ROOT } from "../env";

const SETUP_PATH = join(REPO_ROOT, "runtime", "tachi-setup.json");
const GAS_SATS = 1_500n; // ≈ 1,500,000 gas at 1 millisat/gas — several deploys' worth
const FEE_SATS = 200n;

type SetupState = {
  buyerVaultAddress: string;
  bVaultAddress: string;
  buyerPubKey: string;
  bPubKey: string;
  buyerEvm: string;
  bEvm: string;
  depositTxid: string;
  vaultOpenHash: string | null;
  stipendTxHash: string | null;
  gasTxHash?: string;
  gasVtxoSats?: number;
  vaultCoin?: { txid: string; vout: number; amount: number };
  savedAt: string;
};

const xOnly = (k: string) => (k.length === 66 ? k.slice(2) : k);

async function main() {
  if (!existsSync(SETUP_PATH)) throw new Error("run bun run tachi:setup first");
  const state = JSON.parse(readFileSync(SETUP_PATH, "utf8")) as SetupState;
  if (state.gasTxHash && state.vaultCoin) {
    console.log(`\n   · gas tank already funded: ${state.gasTxHash.slice(0, 16)}… — nothing to do`);
    return;
  }
  if (!state.stipendTxHash) throw new Error("run bun run tachi:setup to completion first");

  const client = tachiClient();
  const buyer = buyerContext(tachiMnemonic());
  const B = specialistB();
  const { createVault } = await import("@tachibtc/taurus-vault-core");
  const buyerVault = await createVault({
    network: "signet",
    userWallet: buyer.wallet,
    validators: { endpoint: `${SIGNET_RPC}/tachi_validators` },
  });
  void B;

  // The vault VTXO left by the stipend transfer: the only unspent note at the
  // vault address, owned by the vault's internal key.
  const { vtxos } = await client.getAddressVtxos(state.buyerVaultAddress);
  const coin = vtxos.find((v) => !v.spent && !v.locked);
  if (!coin) throw new Error("no unspent VTXO in the buyer vault — inspect getAddressVtxos");
  const coinSats = BigInt(coin.amount);
  if (coinSats < GAS_SATS + FEE_SATS + 1_000n) {
    throw new Error(`vault VTXO too small to split (${coinSats} sats)`);
  }

  const buyerP2tr = bitcoin.payments.p2tr({
    internalPubkey: Buffer.from(xOnly(state.buyerPubKey), "hex"),
    network: bitcoin.networks.testnet,
  });
  if (!buyerP2tr.address) throw new Error("could not derive the buyer's p2tr gas address");

  const keep = coinSats - GAS_SATS - FEE_SATS;
  console.log(`\n== gas top-up (cooperative split) ==`);
  console.log(`   vault VTXO   ${coin.id.slice(0, 16)}… · ${coinSats} sats`);
  console.log(`   gas tank     ${GAS_SATS} sats → ${buyerP2tr.address}`);
  console.log(`   back to vault ${keep} sats`);

  const hash = await cooperativeTransfer({
    buyer,
    vault: buyerVault as never,
    input: {
      txid: state.depositTxid, // the vault's funding outpoint: what VAULT_OPEN keyed on
      vout: 0,
      valueSats: coinSats,
      scriptPubKey: (buyerVault as unknown as { p2tr: { output: { toString(e: "hex"): string } } }).p2tr.output.toString("hex"),
      vtxoId: Buffer.from(coin.id, "hex"),
    },
    outputs: [
      { address: buyerP2tr.address, valueSats: GAS_SATS },
      { address: buyerVault.p2tr.address, valueSats: keep },
    ],
    feeSats: FEE_SATS,
    nonce: 3n, // DEPOSIT 0 · VAULT_OPEN 1 · stipend 2
  });
  console.log(`   ✓ split broadcast — ${explorerTx(hash)}`);

  // Give the ledger a moment, then confirm the gas VTXO exists under the pubkey.
  let gasVtxo: { id: string; amount: number } | undefined;
  for (let i = 0; i < 30; i++) {
    const r = await client.getAddressVtxos(xOnly(state.buyerPubKey));
    gasVtxo = r.vtxos.find((v) => !v.spent && !v.locked);
    if (gasVtxo) break;
    await new Promise((res) => setTimeout(res, 2_000));
  }
  if (!gasVtxo) throw new Error("gas VTXO not visible under the buyer pubkey yet — re-run in a minute");

  const vaultNow = await client.getAddressVtxos(state.buyerVaultAddress);
  const vaultCoin = vaultNow.vtxos.find((v) => !v.spent && !v.locked);

  state.gasTxHash = hash;
  state.gasVtxoSats = Number(gasVtxo.amount);
  state.vaultCoin = vaultCoin
    ? { txid: hash, vout: 1, amount: Number(vaultCoin.amount) }
    : { txid: hash, vout: 1, amount: Number(keep) };
  state.savedAt = new Date().toISOString();
  writeFileSync(SETUP_PATH, JSON.stringify(state, null, 2));

  console.log(`   ✓ gas tank    ${gasVtxo.id.slice(0, 16)}… · ${gasVtxo.amount} sats (pays EVM gas)`);
  console.log(`   ✓ vault coin  ${state.vaultCoin.amount} sats at ${hash.slice(0, 16)}…:1`);
  console.log(`   state → runtime/tachi-setup.json`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
