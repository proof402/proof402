/**
 * Agent records on buyer/a/b.pay402.base.eth (Base mainnet), written by the
 * delegated record writer (resolver `approve(node, writer, true)`, signed by
 * the name owner). The writer owns nothing and can be revoked from ens/index.html.
 *
 *   bun run ens:records                # dry run against the resolver each name uses now
 *   bun run ens:records write          # one multicall per name, only changed keys
 *   bun run ens:records write --to new # pre-fill AgentNameResolver before the names switch to it
 *
 * Text (any resolver): ENSIP-26 agent-context / agent-endpoint[web], ENSIP-25
 * agent-registration[<ERC-7930 registry>][<agentId>], description/url/avatar.
 * Data (ENSIP-24, AgentNameResolver only — the stock Basenames resolver has no
 * data()): ENSIP-31 payment-preference, ENSIP-28 accounts[<chain>] listings with
 * EIP-712 consent proofs signed by each listed account's own key. Addr records
 * are copied from the stock resolver so a switch never changes where a name points.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { toHex, concat, decodeAbiParameters, createWalletClient, encodeAbiParameters, encodeFunctionData, formatEther, http, keccak256, namehash, toBytes, type Hex } from "viem";
import { base } from "viem/chains";
import { privateKeyToAccount } from "viem/accounts";
import { BASE_REGISTRY, baseClient, loadOrCreateEnsOwnerKey, PARENT } from "./ens-owner";
import { env, keyOf } from "./env";
import { buyerContext, tachiMnemonic } from "./tachi/common";

const STOCK_RESOLVER = "0xC6d566A56A1aFf6508b41f6c90ff131615583BCD" as const; // Basenames L2 resolver (subnames)
const AGENT_RESOLVER = (JSON.parse(readFileSync(join(import.meta.dir, "..", "..", "deployments", "ens-resolver-base.json"), "utf8")) as { address: Hex }).address;
const RECORDS_CHAIN = 8453; // where the names' records live (ENSIP-28 domain chainId)
const COIN_BASE = 0x80000000 + 8453; // ENSIP-11 coinType for Base
const USDC_BASE_SEPOLIA = "0x036CbD53842c5426634e7929541eC2318f3dCF7e" as const;
const TACHI_CHAIN = 0x54434849; // Tachi (Bitcoin signet) EVM chain id
// Tachi accounts must derive the wallets registered in deployments/registry-tachi.json
const TACHI_EXPECTED = () => Object.values(tachiReg.wallets).map((w) => w.toLowerCase());
const SITE = "https://proof402.isworking.dev";

const registry = JSON.parse(readFileSync(join(import.meta.dir, "..", "..", "deployments", "registry-basesepolia.json"), "utf8")) as {
  chainId: number;
  address: Hex;
  agentIds: { BUYER: number; SPECIALIST_A: number; SPECIALIST_B: number };
};

/** ERC-7930 interoperable address, EVM (eip155) form: version 1, chain type 0x0000. */
export function erc7930(chainId: number, address: Hex): Hex {
  let ref = chainId.toString(16);
  if (ref.length % 2) ref = "0" + ref;
  const refLen = (ref.length / 2).toString(16).padStart(2, "0");
  return `0x00010000${refLen}${ref}14${address.slice(2).toLowerCase()}` as Hex;
}

const REG = erc7930(registry.chainId, registry.address);
const reg = (id: number) => `agent-registration[${REG}][${id}]`;

// ERC-8004 identity on Tachi (Bitcoin Signet) — see src/tachi/registry.ts
const tachiReg = JSON.parse(readFileSync(join(import.meta.dir, "..", "..", "deployments", "registry-tachi.json"), "utf8")) as {
  chainId: number;
  address: Hex;
  agentIds: { BUYER: number; SPECIALIST_B: number };
  wallets: { BUYER: string; SPECIALIST_B: string };
};
const TREG = erc7930(tachiReg.chainId, tachiReg.address);
const treg = (id: number) => `agent-registration[${TREG}][${id}]`;

const context = (role: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    protocol: "proof402",
    role,
    ...extra,
    escrow: "eip155:84532:0x74508e9021ab55a4c657a34eb34b83ca29295d24",
    registry: `eip155:${registry.chainId}:${registry.address}`,
    docs: "https://github.com/proof402/proof402",
  });

export const RECORDS: Record<string, Record<string, string>> = {
  buyer: {
    description: "Proof402 buyer agent: opens escrow holds and pays only for work that verifies onchain.",
    "agent-context": context("buyer", { hires: ["a.pay402.base.eth", "b.pay402.base.eth"] }),
    "agent-endpoint[web]": `${SITE}/`,
    [reg(registry.agentIds.BUYER)]: "1",
    [treg(tachiReg.agentIds.BUYER)]: "1",
    avatar: `${SITE}/logo-192.png`,
    url: SITE,
  },
  a: {
    description: "Proof402 specialist A: submits evidence the verifier refuses, so its holds are never captured.",
    "agent-context": context("seller"),
    "agent-endpoint[web]": `${SITE}/#tasks`,
    [reg(registry.agentIds.SPECIALIST_A)]: "1",
    avatar: `${SITE}/logo-192.png`,
    url: SITE,
  },
  b: {
    description: "Proof402 specialist B: sells a verified exploit audit over HTTP 402; paid only when its proof verifies.",
    "agent-context": context("seller", {
      x402: { resource: `${SITE}/x402/audit`, scheme: "exact", network: "base-sepolia", price: "0.10 USDC", payTo: "Proof402 intake (escrow hold)" },
    }),
    "agent-endpoint[web]": `${SITE}/#x402`,
    [reg(registry.agentIds.SPECIALIST_B)]: "1",
    [treg(tachiReg.agentIds.SPECIALIST_B)]: "1",
    avatar: `${SITE}/logo-192.png`,
    url: SITE,
  },
};

// ENSIP-28 owned accounts: which chains each agent's own key has settled on.
const OWNED: Record<string, { key: () => Hex; chains: number[] }[]> = {
  buyer: [
    { key: () => keyOf("BUYER"), chains: [84532, 296] },
    { key: () => toHex(buyerContext(tachiMnemonic()).privateKey), chains: [TACHI_CHAIN] },
  ],
  a: [{ key: () => keyOf("SPECIALIST_A"), chains: [84532] }],
  b: [
    { key: () => keyOf("SPECIALIST_B"), chains: [84532, 296] },
    { key: () => env.PROOF402_TACHI_B_KEY as Hex, chains: [TACHI_CHAIN] },
  ],
};

const CONSENT_TYPES = {
  Consent: [
    { name: "node", type: "bytes32" },
    { name: "accountChainId", type: "uint256" },
    { name: "account", type: "address" },
    { name: "expiresAt", type: "uint256" },
  ],
} as const;
const CONSENT_TYPEHASH = "0x8dff32c14409d396587044aa7663b77f60b1d374ec13710f3f0acdc3a810a94d"; // ENSIP-28
if (keccak256(toBytes("Consent(bytes32 node,uint256 accountChainId,address account,uint256 expiresAt)")) !== CONSENT_TYPEHASH)
  throw new Error("ENSIP-28 Consent typehash mismatch");

/** ENSIP-24 data records for one name: ENSIP-31 payment preference + ENSIP-28 owned accounts with consent proofs. */
export async function dataRecords(label: string, node: Hex, expiresAt: bigint, recordsChain: number = RECORDS_CHAIN): Promise<Record<string, Hex>> {
  const out: Record<string, Hex> = { "payment-preference": erc7930(84532, USDC_BASE_SEPOLIA) };
  const byChain = new Map<number, Hex[]>();
  for (const { key, chains } of OWNED[label]) {
    if (!key()) continue;
    const acct = privateKeyToAccount(key());
    if (chains.includes(TACHI_CHAIN) && !TACHI_EXPECTED().includes(acct.address.toLowerCase())) {
      console.log(`   ! tachi key does not derive a registered Tachi wallet — skipping that account`);
      continue;
    }
    for (const chainId of chains) {
      const signature = await acct.signTypedData({
        domain: { name: "ENS Name Owned Accounts", version: "1", chainId: recordsChain },
        types: CONSENT_TYPES,
        primaryType: "Consent",
        message: { node, accountChainId: BigInt(chainId), account: acct.address, expiresAt },
      });
      out[`accounts[${chainId}][${acct.address.toLowerCase()}]`] = encodeAbiParameters([{ type: "uint256" }, { type: "bytes" }], [expiresAt, signature]);
      byChain.set(chainId, [...(byChain.get(chainId) ?? []), acct.address]);
    }
  }
  for (const [chainId, accts] of byChain) out[`accounts[${chainId}]`] = concat(accts.map((a) => encodeAbiParameters([{ type: "address" }], [a])));
  out["accounts-chains"] = concat([...byChain.keys()].map((c) => encodeAbiParameters([{ type: "uint256" }], [BigInt(c)])));
  return out;
}

const ABI = [
  { type: "function", name: "text", stateMutability: "view", inputs: [{ type: "bytes32" }, { type: "string" }], outputs: [{ type: "string" }] },
  { type: "function", name: "setText", stateMutability: "nonpayable", inputs: [{ type: "bytes32" }, { type: "string" }, { type: "string" }], outputs: [] },
  { type: "function", name: "data", stateMutability: "view", inputs: [{ type: "bytes32" }, { type: "string" }], outputs: [{ type: "bytes" }] },
  { type: "function", name: "setData", stateMutability: "nonpayable", inputs: [{ type: "bytes32" }, { type: "string" }, { type: "bytes" }], outputs: [] },
  { type: "function", name: "addr", stateMutability: "view", inputs: [{ type: "bytes32" }, { type: "uint256" }], outputs: [{ type: "bytes" }] },
  { type: "function", name: "setAddr", stateMutability: "nonpayable", inputs: [{ type: "bytes32" }, { type: "uint256" }, { type: "bytes" }], outputs: [] },
  { type: "function", name: "resolver", stateMutability: "view", inputs: [{ type: "bytes32" }], outputs: [{ type: "address" }] },
  { type: "function", name: "multicall", stateMutability: "nonpayable", inputs: [{ type: "bytes[]" }], outputs: [{ type: "bytes[]" }] },
] as const;

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const decodeExp = (v: Hex) => decodeAbiParameters([{ type: "uint256" }, { type: "bytes" }], v);

async function main() {
  const write = process.argv[2] === "write";
  const account = privateKeyToAccount(loadOrCreateEnsOwnerKey());
  const pc = baseClient();
  const wc = createWalletClient({ account, chain: base, transport: http(env.PROOF402_BASE_MAINNET_RPC || "https://mainnet.base.org") });
  console.log(`   writer ${account.address} · ${formatEther(await pc.getBalance({ address: account.address }))} ETH · registry ${REG}`);

  const toNew = process.argv.includes("--to") && process.argv[process.argv.indexOf("--to") + 1] === "new";
  const expiresAt = BigInt(Math.floor(Date.now() / 1000) + 365 * 86400);
  for (const [label, recs] of Object.entries(RECORDS)) {
    const name = `${label}.${PARENT}`;
    const node = namehash(name);
    const current = await pc.readContract({ address: BASE_REGISTRY, abi: ABI, functionName: "resolver", args: [node] });
    const target = toNew ? AGENT_RESOLVER : current;
    const full = target.toLowerCase() === AGENT_RESOLVER.toLowerCase();
    console.log(`   ${name} → ${full ? "AgentNameResolver" : "stock Basenames resolver"} ${target}${same(current, target) ? "" : " (pre-fill; name not switched yet)"}`);
    const calls: Hex[] = [];
    for (const [k, v] of Object.entries(recs)) {
      const cur = await pc.readContract({ address: target, abi: ABI, functionName: "text", args: [node, k] });
      if (cur === v) continue;
      console.log(`     text ${k} ${cur ? "(changed)" : "(new)"}`);
      calls.push(encodeFunctionData({ abi: ABI, functionName: "setText", args: [node, k, v] }));
    }
    if (full) {
      for (const coin of [60n, BigInt(COIN_BASE)]) {
        const want = await pc.readContract({ address: STOCK_RESOLVER, abi: ABI, functionName: "addr", args: [node, coin] });
        const have = await pc.readContract({ address: target, abi: ABI, functionName: "addr", args: [node, coin] });
        if (want === "0x" || want === have) continue;
        console.log(`     addr coin ${coin} ${want}`);
        calls.push(encodeFunctionData({ abi: ABI, functionName: "setAddr", args: [node, coin, want] }));
      }
      const data = await dataRecords(label, node, expiresAt);
      for (const [k, v] of Object.entries(data)) {
        const cur = await pc.readContract({ address: target, abi: ABI, functionName: "data", args: [node, k] });
        // consent proofs are re-signed each run; keep an existing one unless it expires within 30 days
        if (k.match(/^accounts\[\d+\]\[/) && cur !== "0x") {
          const [exp] = decodeExp(cur);
          if (exp > BigInt(Math.floor(Date.now() / 1000) + 30 * 86400)) continue;
        } else if (cur === v) continue;
        console.log(`     data ${k} ${cur !== "0x" ? "(changed)" : "(new)"}`);
        calls.push(encodeFunctionData({ abi: ABI, functionName: "setData", args: [node, k, v] }));
      }
    }
    if (!calls.length) {
      console.log(`   ✓ ${name} up to date`);
      continue;
    }
    if (!write) continue;
    const hash = await wc.writeContract({ address: target, abi: ABI, functionName: "multicall", args: [calls] });
    const r = await pc.waitForTransactionReceipt({ hash });
    console.log(`   ${r.status === "success" ? "✓" : "✗"} ${name}: ${calls.length} records · https://basescan.org/tx/${hash}`);
  }
  if (!write) console.log("   (dry run — `bun run ens:records write` to send)");
}

if (import.meta.main) main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
