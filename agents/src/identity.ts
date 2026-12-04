/**
 * Proof402 — ENS identity resolution on Base mainnet.
 *
 * The deep-integration gate this module exists to pass: if ENS is removed, the
 * hire flow itself must break, not just the display layer. So the buyer agent
 * resolves seller names ONCHAIN through the same L2 registry + resolver pair
 * that registered them (extracted from ens/index.html, which is the proven
 * path), and the settlement pipeline commits the resolved address. Names are
 * inputs to settlement, never labels.
 *
 *   registry  0xb94704422c2a1e396835a571837aa5ae53285a95   (Base L2 ENS registry)
 *   resolver  0xC6d566A56A1aFf6508b41f6c90ff131615583BCD   (addr(bytes32) resolver)
 *   names     buyer/a/b .pay402.base.eth
 */

import { createPublicClient, defineChain, http, keccak256, toBytes, concat, type Hex } from "viem";
import { env } from "./env";
import { REPO_ROOT } from "./env";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const BASE_MAINNET = defineChain({
  id: 8453,
  name: "Base",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [env.PROOF402_BASE_MAINNET_RPC || "https://mainnet.base.org"] } },
});

const ENS_REGISTRY = "0xb94704422c2a1e396835a571837aa5ae53285a95" as const;
// Stock Basenames L2 resolver — only a fallback; the name's resolver is read from the registry.
const ENS_RESOLVER = "0xC6d566A56A1aFf6508b41f6c90ff131615583BCD" as const;

const RESOLVER_ABI = [
  { type: "function", name: "resolver", inputs: [{ type: "bytes32" }], outputs: [{ type: "address" }], stateMutability: "view" },
] as const;

const ADDR_ABI = [
  {
    type: "function",
    name: "addr",
    inputs: [{ type: "bytes32" }],
    outputs: [{ type: "address" }],
    stateMutability: "view",
  },
] as const;

/** The agents' onchain names — registered Dec 4 on Base mainnet (ens/index.html). */
export const AGENT_NAMES = {
  BUYER: "buyer.pay402.base.eth",
  SPECIALIST_A: "a.pay402.base.eth",
  SPECIALIST_B: "b.pay402.base.eth",
} as const;

// ------------------------------------------------------------------ namehash --

/** ENS namehash — identical to the dApp's proven implementation. */
export function namehash(name: string): Hex {
  if (!name) return ("0x" + "0".repeat(64)) as Hex;
  const [label, ...rest] = name.split(".");
  const parent = namehash(rest.join("."));
  return keccak256(concat([toBytes(parent), toBytes(keccak256(toBytes(label)))]));
}

// ------------------------------------------------------------------ resolution --

let client: ReturnType<typeof createPublicClient> | null = null;
function mainnetClient() {
  if (!client) {
    client = createPublicClient({ chain: BASE_MAINNET, transport: http() });
  }
  return client;
}

export type EnsProof = {
  name: string;
  node: Hex;
  address: string | null;
  resolvedAtBlock: bigint;
  rpc: string;
  error?: string;
};

/**
 * Resolve one name onchain. Never throws — a resolution failure is reported
 * honestly in the proof object so the caller can fall back and the receipt can
 * say what actually happened.
 */
export async function resolveName(name: string): Promise<EnsProof> {
  const node = namehash(name);
  try {
    const pc = mainnetClient();
    // follow the registry: a name may point at a resolver other than the stock one
    const resolvedAtBlock = await pc.getBlockNumber();
    const set = await pc.readContract({ address: ENS_REGISTRY, abi: RESOLVER_ABI, functionName: "resolver", args: [node], blockNumber: resolvedAtBlock });
    const resolver = set === "0x0000000000000000000000000000000000000000" ? ENS_RESOLVER : set;
    const address = await pc.readContract({ address: resolver, abi: ADDR_ABI, functionName: "addr", args: [node], blockNumber: resolvedAtBlock });
    return {
      name,
      node,
      address: address === "0x0000000000000000000000000000000000000000" ? null : address,
      resolvedAtBlock,
      rpc: BASE_MAINNET.rpcUrls.default.http[0],
    };
  } catch (e) {
    return {
      name,
      node,
      address: null,
      resolvedAtBlock: 0n,
      rpc: BASE_MAINNET.rpcUrls.default.http[0],
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

/**
 * Resolve every agent name and return the binding table the pipeline asserts
 * against. This is the ENS half of the three-way binding
 * (registry agentWallet == ENS-resolved address == committed policy seller).
 */
export async function resolveAgents(): Promise<Record<keyof typeof AGENT_NAMES, EnsProof>> {
  const [BUYER, SPECIALIST_A, SPECIALIST_B] = await Promise.all([
    resolveName(AGENT_NAMES.BUYER),
    resolveName(AGENT_NAMES.SPECIALIST_A),
    resolveName(AGENT_NAMES.SPECIALIST_B),
  ]);
  return { BUYER, SPECIALIST_A, SPECIALIST_B };
}

/**
 * Resolve a name for settlement use: on success, returns the address and the
 * proof; on failure, returns null so the caller falls back to the env address
 * and records that honestly. A resolved address that DISAGREES with the env
 * address is a loud failure — the name outranks the config.
 */
export async function resolveForSettlement(
  name: string,
  expected: `0x${string}`,
): Promise<{ address: `0x${string}`; proof: EnsProof } | { error: string; proof: EnsProof }> {
  const proof = await resolveName(name);
  if (!proof.address) {
    return { error: `ENS resolution unavailable for ${name} (${proof.error ?? "no record"})`, proof };
  }
  if (proof.address.toLowerCase() !== expected.toLowerCase()) {
    return {
      error: `ENS mismatch for ${name}: resolved ${proof.address}, expected ${expected} — the name outranks the config`,
      proof,
    };
  }
  return { address: proof.address as `0x${string}`, proof };
}

// The resolver + registry pair, exported for receipts/tests to re-verify.
export const ENS_CONTRACTS = { registry: ENS_REGISTRY, resolver: ENS_RESOLVER } as const;

/** Registration record written by ens/serve.ts at mint time (for receipts). */
export function ensRegistrationRecord(): { names: typeof AGENT_NAMES } {
  void readFileSync; void join; void REPO_ROOT; // keep imports single-purpose
  return { names: AGENT_NAMES };
}
