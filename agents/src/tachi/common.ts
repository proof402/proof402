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
import { encodeFunctionData, type Abi, type Hex } from "viem";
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
  const pubKey = Buffer.from(node.publicKey).toString("hex"); // x-only, owns the VTXOs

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
  const gasLimit = BigInt(Math.ceil(Number(simulated.gas_used) * 1.2));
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

/** Encode calldata with the repo's exported ABIs. */
export function callData(abi: Abi, name: string, args: unknown[]): Hex {
  return encodeFunctionData({ abi, functionName: name, args: args as never }) as Hex;
}

export const explorerTx = (hash: string) => `${SIGNET_EXPLORER}/tx/${hash}`;
