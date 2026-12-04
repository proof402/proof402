/**
 * Agent names, discovered live — nothing about names is hard-coded here.
 *
 *   1. ERC-8004 registry (Base Sepolia): every agentId → agentWallet + registration
 *      file (tokenURI); the file's ENS service names the agent.
 *   2. ENS (Base mainnet, via the registry-set resolver): the name must resolve to that
 *      agentWallet AND carry the ENSIP-25 record agent-registration[<registry>][<id>] = "1".
 *
 * A name is shown only when both directions agree; anything else shows the address.
 */
import { useSyncExternalStore } from "react";
import { createPublicClient, http, namehash, parseAbi, type Hex } from "viem";
import { base, baseSepolia } from "viem/chains";

const AGENT_REGISTRY = { chainId: 84532, address: "0x8063564c4d1d4a69a246db493e0f43473bb4a96a" as Hex };
const ENS_REGISTRY = "0xb94704422c2a1e396835a571837aa5ae53285a95" as Hex; // Basenames registry
const ZERO = "0x0000000000000000000000000000000000000000";

const regAbi = parseAbi([
  "function nextAgentId() view returns (uint256)",
  "function tokenURI(uint256) view returns (string)",
  "function getAgentWallet(uint256) view returns (address)",
]);
const ensAbi = parseAbi([
  "function resolver(bytes32) view returns (address)",
  "function addr(bytes32) view returns (address)",
  "function text(bytes32,string) view returns (string)",
]);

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

function decodeDataUri(uri: string): { name?: string; services?: { name: string; endpoint: string }[] } | null {
  try {
    if (uri.startsWith("data:application/json;base64,")) return JSON.parse(atob(uri.slice(29)));
    if (uri.startsWith("data:application/json,")) return JSON.parse(decodeURIComponent(uri.slice(22)));
  } catch {
    /* fall through */
  }
  return null;
}

async function discover(): Promise<AgentIdentity[]> {
  const sepolia = createPublicClient({ chain: baseSepolia, transport: http(), batch: { multicall: true } });
  const mainnet = createPublicClient({ chain: base, transport: http(), batch: { multicall: true } });
  const reg = { address: AGENT_REGISTRY.address, abi: regAbi } as const;
  const next = Number(await sepolia.readContract({ ...reg, functionName: "nextAgentId" }));
  const ids = Array.from({ length: Math.max(0, next - 1) }, (_, i) => i + 1);
  const regKey = erc7930(AGENT_REGISTRY.chainId, AGENT_REGISTRY.address);

  return Promise.all(
    ids.map(async (agentId) => {
      const [uri, wallet] = await Promise.all([
        sepolia.readContract({ ...reg, functionName: "tokenURI", args: [BigInt(agentId)] }),
        sepolia.readContract({ ...reg, functionName: "getAgentWallet", args: [BigInt(agentId)] }),
      ]);
      const file = decodeDataUri(uri);
      const name = file?.services?.find((s) => s.name === "ENS")?.endpoint ?? file?.name ?? "";
      const out: AgentIdentity = { agentId, wallet, name, resolved: null, ensip25: false, verified: false };
      if (!name) return out;
      const node = namehash(name);
      const resolver = await mainnet.readContract({ address: ENS_REGISTRY, abi: ensAbi, functionName: "resolver", args: [node] });
      if (resolver === ZERO) return out;
      const [addr, rec] = await Promise.all([
        mainnet.readContract({ address: resolver, abi: ensAbi, functionName: "addr", args: [node] }).catch(() => ZERO),
        mainnet
          .readContract({ address: resolver, abi: ensAbi, functionName: "text", args: [node, `agent-registration[${regKey}][${agentId}]`] })
          .catch(() => ""),
      ]);
      out.resolved = addr === ZERO ? null : addr;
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

export const AGENT_SOURCES = { registry: AGENT_REGISTRY, ensRegistry: ENS_REGISTRY };
