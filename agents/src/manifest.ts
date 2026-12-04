import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Hex } from "viem";
import { REPO_ROOT } from "./env";
import type { Policy } from "./policy";
import type { Network } from "./chain";

/**
 * Runtime task manifest — the buyer's record of the tasks it created this run.
 * JSON-safe: bigint fields are stored as strings and revived via toPolicy().
 */
export interface ManifestTaskJson {
  taskId: number;
  kind: "A" | "B";
  network: Network;
  escrow: string;
  policy: {
    version: number;
    chainId: number;
    buyer: string;
    seller: string;
    verifier: string;
    target: string;
    invariantId: string;
    maxAmount: string;
    deadline: number;
    salt: string;
  };
  policyHash: string;
  createdTx: string;
  createdAtBlock: number;
  /**
   * Identity binding captured at hire time: the seller was selected through
   * the identity pipeline (ERC-8004 registry wallet + onchain ENS resolution
   * on Base mainnet), not from a hardcoded address. A registry entry is
   * present only when the settlement chain has a registry deployment; notes
   * record any unavailable source honestly. Absent on older manifests.
   */
  identity?: {
    ensName: string;
    ensResolved: string | null;
    ensBlock: string;
    registry?: { address: string; agentId: number; agentWallet: string };
    note?: string;
  };
}

export interface Manifest {
  network: Network;
  tasks: ManifestTaskJson[];
}

const MANIFEST_DIR = join(REPO_ROOT, "runtime");
const MANIFEST_PATH = join(MANIFEST_DIR, "tasks.json");

export function saveManifest(m: Manifest): string {
  mkdirSync(MANIFEST_DIR, { recursive: true });
  writeFileSync(MANIFEST_PATH, JSON.stringify(m, null, 2));
  return MANIFEST_PATH;
}

export function loadManifest(): Manifest {
  if (!existsSync(MANIFEST_PATH)) {
    throw new Error("no runtime/tasks.json — run: bun run buyer create");
  }
  return JSON.parse(readFileSync(MANIFEST_PATH, "utf8")) as Manifest;
}

export function taskByKind(m: Manifest, kind: "A" | "B"): ManifestTaskJson {
  const t = m.tasks.find((x) => x.kind === kind);
  if (!t) throw new Error(`no task of kind "${kind}" in manifest`);
  return t;
}

/** Revive a JSON-safe policy into the typed Policy (bigint fields live again). */
export function toPolicy(p: ManifestTaskJson["policy"]): Policy {
  return {
    version: p.version,
    chainId: p.chainId,
    buyer: p.buyer as `0x${string}`,
    seller: p.seller as `0x${string}`,
    verifier: p.verifier as `0x${string}`,
    target: p.target as `0x${string}`,
    invariantId: p.invariantId as Hex,
    maxAmount: BigInt(p.maxAmount),
    deadline: p.deadline,
    salt: BigInt(p.salt),
  };
}

/** JSON-safe projection of a Policy for the manifest. */
export function fromPolicy(p: Policy): ManifestTaskJson["policy"] {
  return {
    version: p.version,
    chainId: p.chainId,
    buyer: p.buyer,
    seller: p.seller,
    verifier: p.verifier,
    target: p.target,
    invariantId: p.invariantId,
    maxAmount: p.maxAmount.toString(),
    deadline: p.deadline,
    salt: p.salt.toString(),
  };
}
