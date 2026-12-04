/**
 * Proof402 — Tachi (Bitcoin Signet) shared plumbing.
 *
 * The Tachi leg is BTC-native: the EVM contract records terms and adjudicates;
 * the funds are real sats held as VTXOs in Taurus vaults. This module holds the
 * client, wallet, vault, and EVM helpers shared by setup and demo.
 *
 * Key model (all testnet keys, never committed):
 *   PROOF402_TACHI_MNEMONIC  buyer's BIP-39 wallet — holds faucet sats, funds
 *                            the vault, pays EVM gas from its VTXOs
 *   PROOF402_TACHI_B_KEY     specialist B's raw secp256k1 key — owns B's vault
 *                            (via userPubkey), B's EVM identity, B's gas VTXOs
 */

import { readFileSync, writeFileSync, renameSync, chmodSync, existsSync } from "node:fs";
import { join } from "node:path";
import { generateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { generatePrivateKey } from "viem/accounts";
import { schnorr } from "@noble/curves/secp256k1.js";
import { TachiClient, evmAddressFromPubKey } from "@tachibtc/tachi-sdk-ts";
import {
  BitcoinCoreRpcClient,
  Keystore,
  WalletAggregator,
  getNetwork,
  type Wallet,
} from "@tachibtc/taurus-wallet-aggregator";
import { bech32m } from "bech32";
import { encodeFunctionData, type Abi, type Hex } from "viem";
import type { TaprootSigner } from "@tachibtc/taurus-vault-core";
import { REPO_ROOT, env } from "../env";

export const SIGNET_RPC = env.PROOF402_TACHI_RPC || "https://rpc-signet.tachibtc.com";
export const SIGNET_EXPLORER = "https://signet.tachibtcscan.com";

// ------------------------------------------------------------------- env keys --

const ENV_PATH = join(REPO_ROOT, ".env");

function upsertEnv(vars: Record<string, string>) {
  let text = existsSync(ENV_PATH) ? readFileSync(ENV_PATH, "utf8") : "";
  const lines = text.length ? text.replace(/\n*$/, "\n").split("\n") : [];
  const remaining = lines.filter((line) => {
    const m = /^([A-Z0-9_]+)=/.exec(line);
    return !(m && m[1] in vars);
  });
  for (const [k, v] of Object.entries(vars)) remaining.push(`${k}=${v}`);
  const next = remaining.filter((l, i) => !(l === "" && i === remaining.length - 1)).join("\n") + "\n";
  const tmp = `${ENV_PATH}.tmp-${process.pid}`;
  writeFileSync(tmp, next, { mode: 0o600 });
  renameSync(tmp, ENV_PATH);
  chmodSync(ENV_PATH, 0o600);
  // refresh the in-process view so later reads see the new values
  Object.assign(env, vars);
}

/** Buyer's BIP-39 mnemonic — generated once, stored mode-0600, testnet only. */
export function tachiMnemonic(): string {
  const existing = env.PROOF402_TACHI_MNEMONIC;
  if (existing) return existing.replace(/\s+/g, " ").trim();
  const m = generateMnemonic(wordlist, 128);
  upsertEnv({ PROOF402_TACHI_MNEMONIC: m });
  console.log("  · generated a fresh testnet mnemonic for the Tachi buyer wallet (stored in .env, never committed)");
  return m;
}

/** Specialist B's raw secp256k1 key — generated once, stored mode-0600. */
export function tachiBKey(): `0x${string}` {
  const existing = env.PROOF402_TACHI_B_KEY;
  if (existing) return existing as `0x${string}`;
  const k = generatePrivateKey();
  upsertEnv({ PROOF402_TACHI_B_KEY: k });
  console.log("  · generated a fresh testnet key for specialist B (stored in .env, never committed)");
  return k;
}

// --------------------------------------------------------------------- wallet --

export type TachiBuyer = {
  wallet: Wallet;
  keystore: Keystore;
  rpc: BitcoinCoreRpcClient;
  /** x-only pubkey of the buyer account key — owns the VTXOs that pay EVM gas. */
  pubKey: string;
  privateKey: Uint8Array;
  evmAddress: string;
  signer: (sigHash: Uint8Array) => Uint8Array;
};

export function buyerContext(mnemonic: string): TachiBuyer {
  const rpc = new BitcoinCoreRpcClient({ url: `${SIGNET_RPC}/` });
  const aggregator = WalletAggregator.fromMnemonic(mnemonic, { network: "signet", rpc });
  const wallet = aggregator.addAccount({ addressType: "p2wpkh" });

  const keystore = Keystore.fromMnemonic(mnemonic, "", getNetwork("signet"), "p2wpkh", 0);
  const node = keystore.signerFor(false, 0) as {
    publicKey: Uint8Array;
    privateKey?: Uint8Array | null;
    sign: (h: Uint8Array) => Uint8Array;
    signSchnorr?: (h: Uint8Array) => Uint8Array;
  };
  const privateKey = node.privateKey;
  if (!privateKey) throw new Error("could not extract the buyer account key from the keystore");
  // x-only (32-byte) pubkey — the form the daemon's owner records and every
  // Tachi API expects. BIP32 nodes expose the 33-byte compressed key, so drop
  // the prefix byte (and keep both for signers, which want the full node).
  const compressed = Buffer.from(node.publicKey);
  const pubKey = (compressed.length === 33 ? compressed.subarray(1) : compressed).toString("hex");

  return {
    wallet,
    keystore,
    rpc,
    pubKey,
    privateKey: new Uint8Array(privateKey),
    evmAddress: evmAddressFromPubKey(pubKey),
    signer: (sigHash: Uint8Array) => schnorr.sign(sigHash, new Uint8Array(privateKey)),
  };
}

/** The TaprootSigner shape vault-core expects (quickstart pattern). */
export function buyerTaprootSigner(b: TachiBuyer) {
  const node = b.keystore.signerFor(false, 0) as {
    publicKey: Uint8Array;
    sign: (h: Uint8Array) => Uint8Array;
    signSchnorr: (h: Uint8Array) => Uint8Array;
  };
  return {
    publicKey: Buffer.from(node.publicKey),
    sign: (h: Uint8Array) => Buffer.from(node.sign(h)),
    signSchnorr: (h: Uint8Array) => Buffer.from(node.signSchnorr(h)),
  };
}

// ------------------------------------------------------------------ B identity --

export type SpecialistB = {
  privateKey: Uint8Array;
  pubKey: string;
  evmAddress: string;
  signer: (sigHash: Uint8Array) => Uint8Array;
};

export function specialistB(): SpecialistB {
  const hex = tachiBKey();
  const privateKey = Uint8Array.from(Buffer.from(hex.slice(2), "hex"));
  const pubKey = Buffer.from(schnorr.getPublicKey(privateKey)).toString("hex");
  return {
    privateKey,
    pubKey,
    evmAddress: evmAddressFromPubKey(pubKey),
    signer: (sigHash: Uint8Array) => schnorr.sign(sigHash, privateKey),
  };
}

// ----------------------------------------------------------------------- EVM --

type CheckTx = { result: { code: number; log: string } };

export function tachiClient(): TachiClient {
  return new TachiClient({ baseUrl: SIGNET_RPC });
}

/** VTXOs owned by `pubKey` that are available to pay EVM gas. */
export async function spendable(client: TachiClient, pubKey: string) {
  const { vtxos } = await client.getAddressVtxos(pubKey);
  const coins = vtxos.filter((v) => !v.spent && !v.locked);
  return {
    ids: coins.map((v) => v.id),
    total: coins.reduce((sum, v) => sum + BigInt(v.amount), 0n),
  };
}

export async function waitForReceipt(client: TachiClient, hash: string) {
  for (let i = 0; i < 120; i++) {
    try {
      return await client.getEvmReceipt(hash);
    } catch {
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  throw new Error(`no EVM receipt for ${hash} after 120s`);
}

/**
 * Send one EVM transaction (deploy or call) with gas paid in sats from the
 * signer's VTXOs — the documented pattern, with simulation first so gas is
 * sized honestly (a failed tx still spends its inputs, so simulate > fail).
 */
export async function sendEvm(
  client: TachiClient,
  who: { pubKey: string; signer: (h: Uint8Array) => Uint8Array; evmAddress: string },
  build: { initCode: Hex } | { to: string; data: Hex },
): Promise<{ receipt: any; hash: string; link: string }> {
  const { buildDeployTx, buildCallTx, signEVMTx, evmTxHash, maxGasFeeSats } = await import(
    "@tachibtc/tachi-sdk-ts"
  );
  const simulated = await client.evmCall(
    "initCode" in build
      ? { from: who.evmAddress, data: build.initCode }
      : { from: who.evmAddress, to: build.to, data: build.data },
  );
  if (simulated.status !== 1) throw new Error(`simulation failed: ${simulated.error}`);
  // 20% headroom over the simulation, never above Tachi's per-tx cap (gas is
  // deterministic for a given state, so a capped limit above gas_used is enough)
  const gasLimit = BigInt(Math.min(Math.ceil(Number(simulated.gas_used) * 1.2), 1_000_000));
  const { ids, total } = await spendable(client, who.pubKey);
  if (ids.length === 0) throw new Error(`no spendable VTXOs for ${who.pubKey} — run tachi:setup`);
  const common = {
    inputs: ids,
    outputs: [{ owner: who.pubKey, amount: total - maxGasFeeSats({ gasLimit, gasPrice: 1n }) }],
    pubKey: who.pubKey,
    nonce: await client.getEvmNonce(who.pubKey),
    gasLimit,
    gasPrice: 1n,
  };
  const tx =
    "initCode" in build
      ? await signEVMTx(buildDeployTx({ ...common, initCode: build.initCode }), who.signer)
      : await signEVMTx(buildCallTx({ ...common, to: (build as { to: string }).to, data: build.data }), who.signer);
  const sent = (await client.sendEvmTx(tx)) as CheckTx;
  if (sent.result.code !== 0) throw new Error(`rejected: ${sent.result.log}`);
  const hash = await evmTxHash(tx);
  const receipt = await waitForReceipt(client, hash);
  if (receipt.status !== 1) throw new Error(`EVM tx failed: ${receipt.error ?? "status 0"}`);
  return { receipt, hash, link: `${SIGNET_EXPLORER}/tx/${hash}` };
}

// ---------------------------------------------------------- ledger nonces --
//
// The Tachi ledger enforces a strictly increasing per-owner nonce across *all*
// ledger tx types (deposit, vault-open, transfer). The daemon exposes a Bitcoin
// L1 address nonce, not this one, and a duplicate nonce is rejected — so the
// allocator lives here: one durable counter per owner, reserved before signing.
//
// Seed (run history, buyer account): 0 DEPOSIT · 1 VAULT_OPEN · 2 stipend
// TRANSFER · 3 gas DEPOSIT · 4 gas split. Keep runtime/tachi-nonces.json
// committed-free: it is local state, like the rest of runtime/.

const NONCE_PATH = join(REPO_ROOT, "runtime", "tachi-nonces.json");

type NonceState = {
  next: Record<string, number>;
  history: Array<{ owner: string; nonce: number; label: string; at: string }>;
};

function loadNonces(): NonceState {
  if (!existsSync(NONCE_PATH)) return { next: {}, history: [] };
  const raw = JSON.parse(readFileSync(NONCE_PATH, "utf8")) as Partial<NonceState>;
  return { next: raw.next ?? {}, history: raw.history ?? [] };
}

/**
 * Reserve the next ledger nonce for `owner` (x-only pubkey hex). Reserved
 * before signing, so a failed broadcast still burns the value — the daemon
 * would reject a reuse anyway.
 */
export function nextLedgerNonce(owner: string, label: string): bigint {
  const state = loadNonces();
  const key = owner.toLowerCase();
  const nonce = state.next[key] ?? 0;
  state.next[key] = nonce + 1;
  state.history.push({ owner: key, nonce, label, at: new Date().toISOString() });
  writeFileSync(NONCE_PATH, JSON.stringify(state, null, 2) + "\n");
  return BigInt(nonce);
}

/** Never re-issue a nonce below one that is already known to be spent. */
export function ensureNonceFloor(owner: string, floor: number) {
  const state = loadNonces();
  const key = owner.toLowerCase();
  if ((state.next[key] ?? 0) < floor) {
    state.next[key] = floor;
    writeFileSync(NONCE_PATH, JSON.stringify(state, null, 2) + "\n");
  }
}

/** Encode calldata with the repo's exported ABIs (cast at the viem boundary). */
export function callData(abi: unknown, name: string, args: unknown[]): Hex {
  return encodeFunctionData({ abi: abi as Abi, functionName: name, args: args as never }) as Hex;
}

/**
 * The full cooperative-transfer ceremony: PSBT → user sig → KDHT quorum
 * partials (cosignTransfer) → finalize → ledger envelope → broadcast.
 * Returns the ledger tx hash. Used by setup (stipend) and the demo (capture
 * payment) — one code path, both real sats.
 */
export async function cooperativeTransfer(opts: {
  buyer: TachiBuyer;
  vault: { p2tr: { address: string; output: { toString(enc: "hex"): string } } } & Record<string, unknown>;
  input: { txid: string; vout: number; valueSats: bigint; scriptPubKey: string; vtxoId: Buffer };
  outputs: Array<{ address: string; valueSats: bigint }>;
  feeSats: bigint;
  nonce: bigint;
}): Promise<string> {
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
  const feeOpts = { maxFeeSats: 1_000n };
  const built = buildVtxoPsbt({
    vault: opts.vault as never,
    inputs: [opts.input],
    outputs: opts.outputs,
    feeSats: opts.feeSats,
  });
  verifyVtxoPsbt(built.psbt, opts.vault as never, feeOpts);
  await signVtxoPsbtAsUser(built.psbt, buyerTaprootSigner(opts.buyer), opts.vault as never, feeOpts);
  const cosigned = await cosignTransfer(built.psbt, opts.vault as never, {
    url: `${SIGNET_RPC}/tachi_signTransfer`,
    fetchImpl: fetch,
  });
  finalizeVtxoPsbt(built.psbt, opts.vault as never, feeOpts);
  const draft = buildTachiTxTransfer({
    vault: opts.vault as never,
    inputs: [opts.input],
    outputs: opts.outputs,
    feeSats: opts.feeSats,
    nonce: opts.nonce,
    psbt: built.psbt,
  });
  const tachiTx = await signTachiTx(draft, buyerTaprootSigner(opts.buyer));
  await broadcastTachiTx(tachiTx, { url: `${SIGNET_RPC}/tachi_txBroadcastSync` });
  return (await tachiTxHash(tachiTx)).toString("hex");
}

export const explorerTx = (hash: string) => `${SIGNET_EXPLORER}/tx/${hash}`;

// --------------------------------------------------- ledger-native notes --

/**
 * A bech32m v1 address whose witness program IS the raw x-only pubkey — the
 * only address form whose ledger notes the buyer's own key owns.
 *
 * Why not a normal P2TR address: `payments.p2tr` tweaks the internal key, so
 * its output key is a DIFFERENT 32-byte value (measured: buyer key
 * 6e66ea34… → tweaked c4afa7d8…). The ledger records the output owner as the
 * tweaked key, and a TRANSFER is signed by the raw user key — the daemon
 * rejects the later spend ("pubkey does not own vtxo", found Dec 4). The
 * vault address is even worse: its output key is a NUMS key no secret
 * controls. Both variants strand the change. This address decodes back to
 * the raw key, so change notes stay spendable.
 */
export function rawKeyAddress(xOnly: string): string {
  const words = [1, ...bech32m.toWords(Buffer.from(xOnly, "hex"))];
  return bech32m.encode("tb", words);
}

/**
 * Mint a ledger-native DEPOSIT note owned by `xOnly` — the mechanism that
 * funded the gas tank (gas.ts): the signet daemon accepts a bare DEPOSIT
 * declaration and mints the note. Used for operational top-ups (gas, demo
 * balances) after repeated runs spend the faucet-backed notes down; the
 * vault's task funds stay backed by the L1 funding output.
 */
export async function mintFreeNote(
  signer: TaprootSigner,
  xOnly: string,
  sats: bigint,
  label: string,
): Promise<string> {
  const { buildTachiTxDeposit, signTachiTx, broadcastTachiTx, vtxoIdFromDeposit, waitForVtxoCommit } =
    await import("@tachibtc/taurus-vault-core");
  const draft = buildTachiTxDeposit({
    userXOnly: Buffer.from(xOnly, "hex"),
    amountSats: sats,
    nonce: nextLedgerNonce(xOnly, label),
    feeSats: 1n,
  });
  const tachiTx = await signTachiTx(draft, signer);
  await broadcastTachiTx(tachiTx, { url: `${SIGNET_RPC}/tachi_txBroadcastSync` });
  const noteId = vtxoIdFromDeposit(tachiTx, 0);
  await waitForVtxoCommit(noteId, {
    baseUrl: SIGNET_RPC,
    overallTimeoutMs: 180_000,
    pollIntervalMs: 2_000,
  });
  return noteId.toString("hex");
}
