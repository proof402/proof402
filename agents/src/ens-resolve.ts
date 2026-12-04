/**
 * Generic ENS resolution for agent names — any ENS name, not just ours.
 *
 * Everything goes through the ENS Universal Resolver (ENSIP-10/23, with CCIP-Read),
 * so the same code resolves:
 *   - ENSv1 .eth names on Ethereum mainnet,
 *   - L2 names such as Basenames (`*.base.eth`), via ENS's CCIP gateway,
 *   - ENSv2 names on Sepolia (the ENSv2 test deployment; same UR proxy address).
 *
 * Which network a name lives on is stated by the agent itself, in the ENS service
 * entry of its ERC-8004 registration file (`chainId`, default 1). It is never guessed:
 * a Sepolia name is cheap to register, so accepting "whichever network resolves"
 * would let anyone shadow a mainnet name.
 */
import { createPublicClient, http, type Hex } from "viem";
import { mainnet, sepolia } from "viem/chains";
import { namehash, normalize } from "viem/ens";

export const ENS_CHAINS = {
  1: { chain: mainnet, rpc: "https://ethereum-rpc.publicnode.com", label: "Ethereum mainnet" },
  11155111: { chain: sepolia, rpc: "https://ethereum-sepolia-rpc.publicnode.com", label: "Sepolia (ENSv2)" },
} as const;
export type EnsChainId = keyof typeof ENS_CHAINS;

export type EnsRef = { name: string; chainId: EnsChainId };

const clients = new Map<number, ReturnType<typeof createPublicClient>>();
export function ensClient(chainId: EnsChainId) {
  if (!clients.has(chainId)) {
    const c = ENS_CHAINS[chainId];
    clients.set(chainId, createPublicClient({ chain: c.chain, transport: http(process.env[`PROOF402_ENS_RPC_${chainId}`] || c.rpc) }));
  }
  return clients.get(chainId)!;
}

/** The ENS service entry of an ERC-8004 registration file → which name, on which network. */
export function ensRefFromServices(services: { name: string; endpoint: string; chainId?: number }[] | undefined): EnsRef | null {
  const s = services?.find((x) => x.name === "ENS");
  if (!s?.endpoint) return null;
  const chainId = (s.chainId ?? 1) as number;
  if (!(chainId in ENS_CHAINS)) throw new Error(`ENS service for ${s.endpoint} names unsupported chain ${chainId}`);
  return { name: normalize(s.endpoint), chainId: chainId as EnsChainId };
}

/** ERC-7930 interoperable address (EVM form) — the registry key ENSIP-25 uses. */
export function erc7930(chainId: number, address: string): Hex {
  let ref = chainId.toString(16);
  if (ref.length % 2) ref = "0" + ref;
  return `0x00010000${(ref.length / 2).toString(16).padStart(2, "0")}${ref}14${address.slice(2).toLowerCase()}` as Hex;
}
export const ensip25Key = (registryChainId: number, registry: string, agentId: number) =>
  `agent-registration[${erc7930(registryChainId, registry)}][${agentId}]`;

export type EnsResolution = {
  name: string;
  chainId: EnsChainId;
  network: string;
  node: Hex;
  resolver: string | null;
  address: string | null;
  block: bigint;
  texts: Record<string, string | null>;
  error?: string;
};

/** Resolve addr + the given text keys at one block. Never throws: failures are reported in `error`. */
export async function resolveEns(ref: EnsRef, textKeys: string[] = []): Promise<EnsResolution> {
  const c = ensClient(ref.chainId);
  const out: EnsResolution = {
    name: ref.name,
    chainId: ref.chainId,
    network: ENS_CHAINS[ref.chainId].label,
    node: namehash(ref.name),
    resolver: null,
    address: null,
    block: 0n,
    texts: {},
  };
  try {
    out.block = await c.getBlockNumber();
    const blockNumber = out.block;
    out.resolver = await c.getEnsResolver({ name: ref.name, blockNumber }).catch(() => null);
    const [address, ...texts] = await Promise.all([
      c.getEnsAddress({ name: ref.name, blockNumber }),
      ...textKeys.map((key) => c.getEnsText({ name: ref.name, key, blockNumber }).catch(() => null)),
    ]);
    out.address = (address as string | null) ?? null;
    textKeys.forEach((k, i) => (out.texts[k] = (texts[i] as string | null) ?? null));
  } catch (e) {
    out.error = e instanceof Error ? (e as { shortMessage?: string }).shortMessage ?? e.message : String(e);
  }
  return out;
}

export type AgentNameCheck = EnsResolution & { wallet: string; ensip25: boolean; resolvesToWallet: boolean; verified: boolean };

/** Both directions: the name resolves to the registry wallet AND carries ENSIP-25 for this registry entry. */
export async function checkAgentName(
  ref: EnsRef,
  wallet: string,
  registry: { chainId: number; address: string; agentId: number },
): Promise<AgentNameCheck> {
  const key = ensip25Key(registry.chainId, registry.address, registry.agentId);
  const r = await resolveEns(ref, [key]);
  const resolvesToWallet = !!r.address && r.address.toLowerCase() === wallet.toLowerCase();
  const ensip25 = r.texts[key] === "1";
  return { ...r, wallet, ensip25, resolvesToWallet, verified: resolvesToWallet && ensip25 };
}
