import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { Address, Hex } from "viem";
import { REPO_ROOT } from "./env";
import { resolveNetwork, type Network } from "./chain";

/** Committed deployment manifest (public addresses + tx hashes only). */
export interface DeploymentInfo {
  network: Network;
  chainId: number;
  rpc: string;
  explorer: string;
  deployedAt: string;
  deployer: Address;
  treasury: Address;
  token: { address: Address; isMock: boolean; label: string };
  escrow: Address;
  verifier: {
    address: Address;
    version: string;
    sandboxFunding: string;
    floorBps: string;
    invariantId: Hex;
  };
  factory: Address;
  template: Address;
  coin: Address;
  transactions: Record<string, Hex>;
}

export function deploymentPath(net: Network): string {
  return join(REPO_ROOT, "deployments", `${net}.json`);
}

export function loadDeployment(net: Network = resolveNetwork()): DeploymentInfo {
  const p = deploymentPath(net);
  if (!existsSync(p)) {
    throw new Error(`no deployment manifest for network "${net}" — run: bun run deploy`);
  }
  return JSON.parse(readFileSync(p, "utf8")) as DeploymentInfo;
}
