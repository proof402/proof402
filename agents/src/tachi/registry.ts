/**
 * ERC-8004 identity on Tachi (Bitcoin Signet).
 *
 *   bun run tachi:registry          # deploy TachiAgentRegistry (once), register buyer + B (once)
 *   bun run tachi:registry check    # B's three-way binding, read live
 *
 * The full AgentRegistry does not fit Tachi's 1M-gas cap (simulated: out of gas);
 * TachiAgentRegistry (identity-only subset, same signatures) deploys at ~805k.
 * Registrations point at short HTTPS registration files (ERC-8004
 * registration-v1) served by the site, which list both the Base Sepolia and the
 * Tachi entry for each agent — storage on Tachi is paid in sats, so the URI stays short.
 *
 * Three-way binding for B, every input read live:
 *   Tachi registry getAgentWallet(B)  ==  the Tachi account b.pay402.base.eth lists
 *   (ENSIP-28 accounts[1413695561], EIP-712 consent signed by that account)
 *   ==  the seller recorded on the Tachi task board.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { decodeAbiParameters, decodeFunctionResult, namehash, parseAbi, verifyTypedData, type Abi, type Hex } from "viem";
import { REPO_ROOT } from "../env";
import { buyerContext, callData, sendEvm, specialistB, tachiClient, tachiMnemonic, SIGNET_EXPLORER } from "./common";
import { baseClient } from "../ens-owner";

export const TACHI_CHAIN_ID = 0x54434849; // 1413695561
const DEPLOY_PATH = join(REPO_ROOT, "deployments", "registry-tachi.json");
const BASE_REG_PATH = join(REPO_ROOT, "deployments", "registry-basesepolia.json");
const FILES_DIR = join(REPO_ROOT, "inspector", "public", "agents");
const SITE = "https://proof402.isworking.dev";
const abi = JSON.parse(readFileSync(join(REPO_ROOT, "contracts", "abis", "TachiAgentRegistry.json"), "utf8")) as Abi;
const initCode = readFileSync(join(REPO_ROOT, "contracts", "bytecode", "TachiAgentRegistry.bin"), "utf8").trim() as Hex;

type Deployment = {
  network: "tachi-signet";
  chainId: number;
  address: string;
  deployer: string;
  deployTx: string;
  deployedAt: string;
  agentIds: { BUYER?: number; SPECIALIST_B?: number };
  wallets: { BUYER?: string; SPECIALIST_B?: string };
};

const client = tachiClient();

async function read<T>(to: string, fn: string, args: unknown[]): Promise<T> {
  const r = await client.evmCall({ to, data: callData(abi, fn, args) });
  if (r.status !== 1 || !r.return_data) throw new Error(`${fn} reverted: ${r.error ?? "no data"}`);
  return decodeFunctionResult({ abi, functionName: fn, data: r.return_data as Hex }) as T;
}

/** agentId owned by `who`, or null (handles are non-transferable, so a scan is exact). */
async function agentIdOf(registry: string, who: string): Promise<number | null> {
  const next = Number(await read<bigint>(registry, "nextAgentId", []));
  for (let id = 1; id < next; id++) {
    const owner = await read<string>(registry, "ownerOf", [BigInt(id)]);
    if (owner.toLowerCase() === who.toLowerCase()) return id;
  }
  return null;
}

function registrationFile(
  ensName: string,
  description: string,
  base: { id: number; registry: string },
  tachi: { id: number; registry: string },
  extraServices: { name: string; endpoint: string; version?: string; capabilities?: string[] }[] = [],
) {
  return {
    type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
    name: ensName,
    description,
    services: [
      { name: "ENS", endpoint: ensName, version: "v1" },
      { name: "web", endpoint: `${SITE}/` },
      ...extraServices,
    ],
    x402Support: true,
    active: true,
    registrations: [
      { agentId: base.id, agentRegistry: `eip155:84532:${base.registry}` },
      { agentId: tachi.id, agentRegistry: `eip155:${TACHI_CHAIN_ID}:${tachi.registry}` },
    ],
    supportedTrust: [],
  };
}

async function setup() {
  const buyer = buyerContext(tachiMnemonic());
  const B = specialistB();
  let dep: Deployment | null = existsSync(DEPLOY_PATH) ? JSON.parse(readFileSync(DEPLOY_PATH, "utf8")) : null;

  if (!dep) {
    const sim = await client.evmCall({ from: buyer.evmAddress, data: initCode });
    console.log(`   simulate deploy: ${sim.gas_used} gas (cap 1,000,000)`);
    const { receipt, hash, link } = await sendEvm(client, buyer, { initCode });
    dep = {
      network: "tachi-signet",
      chainId: TACHI_CHAIN_ID,
      address: receipt.contract_address as string,
      deployer: buyer.evmAddress,
      deployTx: hash,
      deployedAt: new Date().toISOString(),
      agentIds: {},
      wallets: {},
    };
    writeFileSync(DEPLOY_PATH, JSON.stringify(dep, null, 2) + "\n");
    console.log(`   ✓ TachiAgentRegistry ${dep.address} · ${link}`);
  } else console.log(`   registry ${dep.address} (deployed ${dep.deployedAt})`);

  const ens = { BUYER: "buyer.pay402.base.eth", SPECIALIST_B: "b.pay402.base.eth" } as const;
  for (const [role, who] of [["BUYER", buyer], ["SPECIALIST_B", B]] as const) {
    let id = await agentIdOf(dep.address, who.evmAddress);
    if (id === null) {
      const uri = `${SITE}/agents/${role === "BUYER" ? "buyer" : "b"}.json`;
      const { link } = await sendEvm(client, who, { to: dep.address, data: callData(abi, "register", [uri]) });
      id = await agentIdOf(dep.address, who.evmAddress);
      console.log(`   ✓ ${ens[role]} registered on Tachi as agent #${id} · ${link}`);
    } else console.log(`   · ${ens[role]} already agent #${id}`);
    dep.agentIds[role] = id!;
    dep.wallets[role] = who.evmAddress;
  }
  writeFileSync(DEPLOY_PATH, JSON.stringify(dep, null, 2) + "\n");

  const baseReg = JSON.parse(readFileSync(BASE_REG_PATH, "utf8")) as { address: string; agentIds: { BUYER: number; SPECIALIST_B: number } };
  mkdirSync(FILES_DIR, { recursive: true });
  const files = {
    buyer: registrationFile(
      ens.BUYER,
      "Proof402 buyer agent: opens escrow holds and pays only for work that verifies onchain — USDC on Base, sats on Bitcoin (Tachi).",
      { id: baseReg.agentIds.BUYER, registry: baseReg.address },
      { id: dep.agentIds.BUYER!, registry: dep.address },
    ),
    b: registrationFile(
      ens.SPECIALIST_B,
      "Proof402 specialist B: sells a verified exploit audit; paid only when its proof verifies — USDC on Base, sats on Bitcoin (Tachi).",
      { id: baseReg.agentIds.SPECIALIST_B, registry: baseReg.address },
      { id: dep.agentIds.SPECIALIST_B!, registry: dep.address },
      [
        // x402 on Tachi (src/tachi/x402.ts): discovered by capability, paid in tUSD, held for an evaluator
        { name: "x402", endpoint: `${SITE}/x402/tachi/btc-risk`, version: "1", capabilities: ["btc-risk-signal"] },
        { name: "x402", endpoint: `${SITE}/x402/audit`, version: "1", capabilities: ["exploit-audit"] },
      ],
    ),
  };
  for (const [n, f] of Object.entries(files)) writeFileSync(join(FILES_DIR, `${n}.json`), JSON.stringify(f, null, 2) + "\n");
  console.log(`   registration files → inspector/public/agents/{buyer,b}.json (deploy the site to serve them)`);
}

// ------------------------------------------------------------------ check --

const RESOLVER = () =>
  (JSON.parse(readFileSync(join(REPO_ROOT, "deployments", "ens-resolver-base.json"), "utf8")) as { address: Hex }).address;
const ensAbi = parseAbi(["function data(bytes32,string) view returns (bytes)"]);
const consentTypes = {
  Consent: [
    { name: "node", type: "bytes32" },
    { name: "accountChainId", type: "uint256" },
    { name: "account", type: "address" },
    { name: "expiresAt", type: "uint256" },
  ],
} as const;

/** Tachi accounts `name` lists under ENSIP-28, each with a verified consent. */
export async function ensTachiAccounts(name: string): Promise<string[]> {
  const pc = baseClient();
  const node = namehash(name);
  const list = await pc.readContract({ address: RESOLVER(), abi: ensAbi, functionName: "data", args: [node, `accounts[${TACHI_CHAIN_ID}]`] });
  const out: string[] = [];
  for (let i = 0; i < (list.length - 2) / 64; i++) {
    const acct = `0x${list.slice(2 + i * 64 + 24, 2 + (i + 1) * 64)}` as Hex;
    const proof = await pc.readContract({ address: RESOLVER(), abi: ensAbi, functionName: "data", args: [node, `accounts[${TACHI_CHAIN_ID}][${acct}]`] });
    if (proof === "0x") continue;
    const [expiresAt, signature] = decodeAbiParameters([{ type: "uint256" }, { type: "bytes" }], proof);
    if (expiresAt <= BigInt(Math.floor(Date.now() / 1000))) continue;
    const ok = await verifyTypedData({
      address: acct,
      domain: { name: "ENS Name Owned Accounts", version: "1", chainId: 8453 },
      types: consentTypes,
      primaryType: "Consent",
      message: { node, accountChainId: BigInt(TACHI_CHAIN_ID), account: acct, expiresAt },
      signature,
    });
    if (ok) out.push(acct.toLowerCase());
  }
  return out;
}

export type TachiBinding = { ok: boolean; registry: string; agentId: number; agentWallet: string; ensAccounts: string[]; seller: string; reason?: string };

/** Refuse to pay unless registry wallet == ENS-proven Tachi account == recorded seller. */
export async function checkTachiBinding(seller: string, ensName = "b.pay402.base.eth"): Promise<TachiBinding> {
  const dep = JSON.parse(readFileSync(DEPLOY_PATH, "utf8")) as Deployment;
  const agentId = dep.agentIds.SPECIALIST_B!;
  const agentWallet = (await read<string>(dep.address, "getAgentWallet", [BigInt(agentId)])).toLowerCase();
  const ensAccounts = await ensTachiAccounts(ensName);
  const s = seller.toLowerCase();
  const base = { registry: dep.address, agentId, agentWallet, ensAccounts, seller: s };
  if (agentWallet !== s) return { ...base, ok: false, reason: `registry agentWallet ${agentWallet} != seller ${s}` };
  if (!ensAccounts.includes(s)) return { ...base, ok: false, reason: `${ensName} has no verified ENSIP-28 consent for ${s} on Tachi` };
  return { ...base, ok: true };
}

async function check() {
  const B = specialistB();
  const r = await checkTachiBinding(B.evmAddress);
  console.log(`   Tachi registry ${r.registry} agent #${r.agentId} → agentWallet ${r.agentWallet}`);
  console.log(`   b.pay402.base.eth ENSIP-28 accounts[${TACHI_CHAIN_ID}] (consent verified) → ${r.ensAccounts.join(", ") || "none"}`);
  console.log(`   task-board seller → ${r.seller}`);
  console.log(r.ok ? `   ✓ three-way binding holds — the buyer may pay this seller` : `   ✗ ${r.reason} — refuse to pay`);
  console.log(`   ${SIGNET_EXPLORER}/address/${r.registry}`);
  if (!r.ok) process.exit(1);
}

if (import.meta.main) (process.argv[2] === "check" ? check() : setup()).catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
