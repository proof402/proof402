/**
 * Agent names, discovered live — nothing about names is hard-coded here.
 *
 *   1. ERC-8004 registry (Base Sepolia): every agentId → agentWallet + registration
 *      file (tokenURI); the file's ENS service names the agent and its network
 *      (`chainId`: 1 = Ethereum mainnet, the default; 11155111 = Sepolia, ENSv2).
 *   2. ENS Universal Resolver on that network (CCIP-Read included), so any ENS name
 *      works: ENSv1 .eth, L2 names like Basenames, ENSv2 names. The name must resolve
 *      to that agentWallet AND carry ENSIP-25 agent-registration[<registry>][<id>] = "1".
 *
 * A name is shown only when both directions agree; anything else shows the address.
 */
import { useSyncExternalStore } from "react";
import type { Hex, PublicClient } from "viem";
// viem loads on demand (dynamic import below), keeping it out of the first paint.

const AGENT_REGISTRY = { chainId: 84532, address: "0x8063564c4d1d4a69a246db493e0f43473bb4a96a" as Hex };
const ENS_NETWORKS = {
  1: { label: "Ethereum", rpc: "https://ethereum-rpc.publicnode.com" },
  11155111: { label: "Sepolia (ENSv2)", rpc: "https://ethereum-sepolia-rpc.publicnode.com" },
} as const;
type EnsNet = keyof typeof ENS_NETWORKS;

const regAbi = [
  { type: "function", name: "nextAgentId", inputs: [], outputs: [{ type: "uint256" }], stateMutability: "view" },
  { type: "function", name: "tokenURI", inputs: [{ type: "uint256" }], outputs: [{ type: "string" }], stateMutability: "view" },
  { type: "function", name: "getAgentWallet", inputs: [{ type: "uint256" }], outputs: [{ type: "address" }], stateMutability: "view" },
] as const;

/** ERC-7930 interoperable address (EVM form) — the registry key ENSIP-25 uses. */
function erc7930(chainId: number, address: string): string {
  let ref = chainId.toString(16);
  if (ref.length % 2) ref = "0" + ref;
  return `0x00010000${(ref.length / 2).toString(16).padStart(2, "0")}${ref}14${address.slice(2).toLowerCase()}`;
}

export type AgentIdentity = {
  agentId: number;
  wallet: string;
  name: string;
  network: string;
  description: string;
  resolved: string | null;
  ensip25: boolean;
  verified: boolean;
};

type State = { status: "loading" | "ready" | "error"; agents: AgentIdentity[]; error?: string };
let state: State = { status: "loading", agents: [] };
const listeners = new Set<() => void>();
const set = (s: State) => {
  state = s;
  listeners.forEach((l) => l());
};

type RegFile = { name?: string; description?: string; services?: { name: string; endpoint: string; chainId?: number }[] };
function decodeDataUri(uri: string): RegFile | null {
  try {
    if (uri.startsWith("data:application/json;base64,")) return JSON.parse(atob(uri.slice(29)));
    if (uri.startsWith("data:application/json,")) return JSON.parse(decodeURIComponent(uri.slice(22)));
  } catch {
    /* fall through */
  }
  return null;
}

async function discover(): Promise<AgentIdentity[]> {
  const [{ createPublicClient, http }, { baseSepolia, mainnet, sepolia }, { normalize }] = await Promise.all([import("viem"), import("viem/chains"), import("viem/ens")]);
  const chains = { 1: mainnet, 11155111: sepolia } as const;
  const ensClients = new Map<number, PublicClient>();
  const ensClient = (id: EnsNet) => {
    if (!ensClients.has(id)) ensClients.set(id, createPublicClient({ chain: chains[id], transport: http(ENS_NETWORKS[id].rpc) }) as PublicClient);
    return ensClients.get(id)!;
  };
  const sepoliaBase = createPublicClient({ chain: baseSepolia, transport: http(), batch: { multicall: true } });
  const reg = { address: AGENT_REGISTRY.address, abi: regAbi } as const;
  const next = Number(await sepoliaBase.readContract({ ...reg, functionName: "nextAgentId" }));
  const ids = Array.from({ length: Math.max(0, next - 1) }, (_, i) => i + 1);

  return Promise.all(
    ids.map(async (agentId) => {
      const [uri, wallet] = await Promise.all([
        sepoliaBase.readContract({ ...reg, functionName: "tokenURI", args: [BigInt(agentId)] }),
        sepoliaBase.readContract({ ...reg, functionName: "getAgentWallet", args: [BigInt(agentId)] }),
      ]);
      const file = decodeDataUri(uri);
      const svc = file?.services?.find((s) => s.name === "ENS");
      const net = (svc?.chainId ?? 1) as EnsNet;
      const out: AgentIdentity = { agentId, wallet, name: svc?.endpoint ?? "", network: ENS_NETWORKS[net]?.label ?? `chain ${net}`, description: file?.description ?? "", resolved: null, ensip25: false, verified: false };
      if (!svc?.endpoint || !(net in ENS_NETWORKS)) return out;
      const name = normalize(svc.endpoint);
      const c = ensClient(net);
      const key = `agent-registration[${erc7930(AGENT_REGISTRY.chainId, AGENT_REGISTRY.address)}][${agentId}]`;
      const [addr, rec] = await Promise.all([
        c.getEnsAddress({ name }).catch(() => null),
        c.getEnsText({ name, key }).catch(() => null),
      ]);
      out.resolved = addr ?? null;
      out.ensip25 = rec === "1";
      out.verified = !!out.resolved && out.resolved.toLowerCase() === wallet.toLowerCase() && out.ensip25;
      return out;
    }),
  );
}

let started = false;
function start() {
  if (started) return;
  started = true;
  discover()
    .then((agents) => set({ status: "ready", agents }))
    .catch((e) => set({ status: "error", agents: [], error: e instanceof Error ? e.message : String(e) }));
}

function subscribe(l: () => void) {
  start();
  listeners.add(l);
  return () => listeners.delete(l);
}

/** All registered agents with their two-way name check. */
export function useAgents(): State {
  return useSyncExternalStore(subscribe, () => state);
}

/** Verified ENS name for an address, or null (re-renders when discovery finishes). */
export function useEnsName(address: string | null | undefined): string | null {
  const { agents } = useAgents();
  if (!address) return null;
  const a = address.toLowerCase();
  return agents.find((x) => x.verified && x.wallet.toLowerCase() === a)?.name ?? null;
}

/** Non-hook read of the latest discovery (call useAgents() somewhere above to re-render on completion). */
export function verifiedName(address: string): string | null {
  start();
  const a = address.toLowerCase();
  return state.agents.find((x) => x.verified && x.wallet.toLowerCase() === a)?.name ?? null;
}

export const AGENT_SOURCES = { registry: AGENT_REGISTRY };
