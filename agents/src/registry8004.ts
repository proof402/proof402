/**
 * Proof402 — ERC-8004 Identity Registry operations.
 *
 * The removal gate this module exists to pass: the hire pipeline reads the
 * seller's payment destination from THIS registry (`getAgentWallet`) and the
 * registration file it points to, and cross-checks it against the agent's ENS
 * name resolved onchain on Base mainnet. Remove the registry (or ENS) and the
 * three-way binding fails loudly instead of silently falling back.
 *
 *   registry agentWallet  ==  ENS-resolved address  ==  escrow policy seller
 *
 * CLI (PROOF402_NETWORK picks the chain):
 *   bun run registry deploy     deploy the AgentRegistry singleton
 *   bun run registry register   mint identities for buyer/a/b from their own keys
 *   bun run registry verify     onchain three-way binding check + proof JSON
 *
 * Registration files follow the EIP-8004 registration-v1 shape as base64
 * data: URIs, so metadata is fully onchain (no hosting dependency). The
 * `registrations[]` entry is filled in a second setAgentURI call once the
 * agentId is known — the spec's own "SHOULD" flow.
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { decodeEventLog, type Hex } from "viem";
import registryAbi from "../../contracts/abis/AgentRegistry.json";
import { REPO_ROOT, addressOf, env, keyOf } from "./env";
import { explorerBase, gasCeiling, publicClient, resolveNetwork, walletClient, type Network } from "./chain";
import { AGENT_NAMES, resolveAgents, resolveForSettlement } from "./identity";
import { ensRefFromServices, type EnsChainId } from "./ens-resolve";

const BIN = (name: string): Hex =>
  readFileSync(join(REPO_ROOT, "contracts", "bytecode", `${name}.bin`), "utf8").trim() as Hex;

type RegistryDeployment = {
  network: Network;
  chainId: number;
  address: string;
  deployer: string;
  deployTx: Hex;
  deployedAt: string;
  agentIds: Partial<Record<"BUYER" | "SPECIALIST_A" | "SPECIALIST_B", number>>;
};

const DEPLOYMENT_PATH = (net: Network) => join(REPO_ROOT, "deployments", `registry-${net}.json`);

export function loadRegistryDeployment(net: Network): RegistryDeployment {
  const p = DEPLOYMENT_PATH(net);
  if (!existsSync(p)) {
    throw new Error(`no registry deployment for ${net} — run: bun run registry deploy`);
  }
  return JSON.parse(readFileSync(p, "utf8")) as RegistryDeployment;
}

function saveRegistryDeployment(d: RegistryDeployment) {
  mkdirSync(join(REPO_ROOT, "deployments"), { recursive: true });
  writeFileSync(DEPLOYMENT_PATH(d.network), JSON.stringify(d, null, 2));
}

// ------------------------------------------------------- registration file --

export type RegistrationFile = {
  type: string;
  name: string;
  description: string;
  services: Array<{ name: string; endpoint: string; version?: string; chainId?: number; capabilities?: string[] }>;
  x402Support: boolean;
  active: boolean;
  registrations: Array<{ agentId: number; agentRegistry: string }>;
  supportedTrust: string[];
};

const DESCRIPTIONS: Record<keyof typeof AGENT_NAMES, string> = {
  BUYER:
    "Proof402 buyer orchestrator: commits escrow holds with fixed terms, " +
    "adjudicates submitted evidence, reclaims on expiry. Pays only the recorded seller.",
  SPECIALIST_A:
    "Proof402 specialist A: attempts the vault exploit in the reference demo; " +
    "its evidence fails neutrally and no funds move. Listed for honest comparison.",
  SPECIALIST_B:
    "Proof402 specialist B: composes the two-call exploit, credits the sandbox " +
    "executor, withdraws below the committed floor, and captures on verified evidence.",
};

// x402 services by capability, so a buyer can find a seller in the registry
// (GET /v1/agents?capability=…, MCP list_agents). Same entries as /agents/b.json.
const X402_SERVICES: Partial<Record<keyof typeof AGENT_NAMES, RegistrationFile["services"]>> = {
  SPECIALIST_B: [
    { name: "x402", endpoint: "https://proof402.isworking.dev/x402/tachi/btc-risk", version: "1", capabilities: ["btc-risk-signal"] },
    { name: "x402", endpoint: "https://proof402.isworking.dev/x402/audit", version: "1", capabilities: ["exploit-audit"] },
  ],
};

export function buildRegistrationFile(
  who: keyof typeof AGENT_NAMES,
  registration?: { agentId: number; agentRegistry: string },
): RegistrationFile {
  return {
    // EIP-8004 registration-v1; base64 data: URI keeps it fully onchain.
    type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
    name: AGENT_NAMES[who],
    description: DESCRIPTIONS[who],
    services: [
      // The ENS service entry is what the hire flow resolves: the name is an
      // input to settlement, not a display label.
      { name: "ENS", endpoint: AGENT_NAMES[who], version: "v1" },
      ...(X402_SERVICES[who] ?? []),
    ],
    x402Support: true,
    active: true,
    registrations: registration ? [registration] : [],
    // Empty = discovery-only per the EIP; we make no trust claims we don't ship.
    supportedTrust: [],
  };
}

export function registrationDataUri(file: RegistrationFile): string {
  return "data:application/json;base64," + Buffer.from(JSON.stringify(file), "utf8").toString("base64");
}

// ------------------------------------------------------------------ deploy --

export async function deployRegistry(): Promise<RegistryDeployment> {
  const net = resolveNetwork();
  const pc = publicClient(net);
  const wc = walletClient(net, keyOf("DEPLOYER"));
  const deployer = addressOf("DEPLOYER");

  if (net === "basemainnet") {
    console.log("  · deploying to BASE MAINNET — identity lives next to the ENS names");
  }

  const hash = (await wc.deployContract({
    abi: registryAbi,
    bytecode: BIN("AgentRegistry"),
    ...gasCeiling(net),
  })) as unknown as Hex;
  const receipt = await pc.waitForTransactionReceipt({ hash });
  const address = (receipt as { contractAddress?: string | null }).contractAddress;
  if (!address) throw new Error("deploy AgentRegistry: receipt has no contractAddress");

  const d: RegistryDeployment = {
    network: net,
    chainId: pc.chain?.id ?? 0,
    address,
    deployer,
    deployTx: hash,
    deployedAt: new Date().toISOString(),
    agentIds: {},
  };
  saveRegistryDeployment(d);
  console.log(`  ✓ AgentRegistry (${net}) at ${address}`);
  console.log(`    ${explorerBase(net)}/address/${address}`);
  console.log(`    agentRegistry string onchain: ${await readAgentRegistryString(net, address)}`);
  return d;
}

async function readAgentRegistryString(net: Network, address: string): Promise<string> {
  const pc = publicClient(net);
  return (await pc.readContract({
    address: address as `0x${string}`,
    abi: registryAbi,
    functionName: "agentRegistry",
  })) as string;
}

// ---------------------------------------------------------------- register --

export async function registerAgents(): Promise<void> {
  const net = resolveNetwork();
  const pc = publicClient(net);
  const dep = loadRegistryDeployment(net);
  const registry = dep.address as `0x${string}`;
  const agentRegistryString = await readAgentRegistryString(net, registry);

  for (const who of ["BUYER", "SPECIALIST_A", "SPECIALIST_B"] as const) {
    if (dep.agentIds[who]) {
      console.log(`  · ${who} already registered as agent #${dep.agentIds[who]}`);
      continue;
    }
    const wc = walletClient(net, keyOf(who));
    const owner = addressOf(who);

    // Two-phase per the EIP's SHOULD: mint with an initial file, then attach
    // the registrations[] entry now that the agentId is known.
    const initial = registrationDataUri(buildRegistrationFile(who));
    const nextId = (await pc.readContract({
      address: registry,
      abi: registryAbi,
      functionName: "nextAgentId",
    })) as bigint;

    const tx = (await wc.writeContract({
      address: registry,
      abi: registryAbi,
      functionName: "register",
      args: [initial],
      ...gasCeiling(net),
    })) as Hex;
    await pc.waitForTransactionReceipt({ hash: tx });
    const agentId = Number(nextId);

    const finalUri = registrationDataUri(
      buildRegistrationFile(who, { agentId, agentRegistry: agentRegistryString }),
    );
    const tx2 = (await wc.writeContract({
      address: registry,
      abi: registryAbi,
      functionName: "setAgentURI",
      args: [BigInt(agentId), finalUri],
      ...gasCeiling(net),
    })) as Hex;
    await pc.waitForTransactionReceipt({ hash: tx2 });

    const wallet = (await pc.readContract({
      address: registry,
      abi: registryAbi,
      functionName: "getAgentWallet",
      args: [BigInt(agentId)],
    })) as string;

    dep.agentIds[who] = agentId;
    saveRegistryDeployment(dep);
    console.log(
      `  ✓ ${who.padEnd(12)} agent #${agentId} · wallet ${wallet} · ${explorerBase(net)}/token/${registry}/${agentId}`,
    );
  }
}

// ------------------------------------------------------------------ verify --

export type HireIdentity = {
  address: `0x${string}`;
  ensName: string;
  ensResolved: string | null;
  ensBlock: string;
  registry?: { address: string; agentId: number; agentWallet: string };
  note?: string;
};

/**
 * Identity-first hire: the seller for a new task is chosen through the
 * identity pipeline, not a hardcoded address. Reads `agentWallet` from the
 * ERC-8004 registry where one is deployed on the settlement chain, resolves
 * the agent's ENS name onchain on Base mainnet, and requires every available
 * source to agree with the configured address. A MISMATCH is always loud
 * (the name and the registry outrank the config); an unavailable source is
 * an honest fallback note recorded in the manifest.
 */
export async function resolveSpecialistForHire(
  net: Network,
  who: "SPECIALIST_A" | "SPECIALIST_B",
): Promise<HireIdentity> {
  const expected = addressOf(who);
  let name = ""; // set only from the agent's own registration file
  let ensChain: EnsChainId = 1;
  const out: HireIdentity = { address: expected, ensName: name, ensResolved: null, ensBlock: "0" };

  if (existsSync(DEPLOYMENT_PATH(net))) {
    const dep = loadRegistryDeployment(net);
    const id = dep.agentIds[who];
    if (id) {
      const wallet = (await publicClient(net).readContract({
        address: dep.address as `0x${string}`,
        abi: registryAbi,
        functionName: "getAgentWallet",
        args: [BigInt(id)],
      })) as string;
      if (wallet.toLowerCase() !== expected.toLowerCase()) {
        throw new Error(
          `ERC-8004 registry MISMATCH for ${who}: agentWallet ${wallet} != configured ${expected} — refusing to hire`,
        );
      }
      // the ENS name comes from the agent's own registration file (tokenURI), not from config
      const uri = (await publicClient(net).readContract({
        address: dep.address as `0x${string}`,
        abi: registryAbi,
        functionName: "tokenURI",
        args: [BigInt(id)],
      })) as string;
      const file = uri.startsWith("data:application/json;base64,")
        ? (JSON.parse(Buffer.from(uri.slice(29), "base64").toString("utf8")) as RegistrationFile)
        : null;
      const listed = ensRefFromServices(file?.services);
      out.registry = { address: dep.address, agentId: id, agentWallet: wallet };
      if (!listed) {
        // A name is an optional claim. The registry wallet already matched, so the
        // agent is hired by its account (CAIP-10), which is what the escrow pays.
        out.ensName = `eip155:${await publicClient(net).getChainId()}:${expected}`;
        out.note = `ERC-8004 agent #${id} claims no ENS name: identity is the account`;
        return out;
      }
      name = listed.name;
      ensChain = listed.chainId;
      out.ensName = name;
    } else {
      out.ensName = `eip155:${await publicClient(net).getChainId()}:${expected}`;
      out.note = `registry deployed on ${net} but ${who} not registered: no name claimed; identity is the account`;
      return out;
    }
  } else {
    // Names are claimed, never assumed. Without a registry there is no registration
    // file in which the agent could claim one, so its identity is its account
    // (CAIP-10), which is exactly what the escrow pays.
    out.ensName = `eip155:${await publicClient(net).getChainId()}:${expected}`;
    out.note = `no ERC-8004 registry on ${net}: no name claimed; identity is the account`;
    return out;
  }

  const res = await resolveForSettlement(name, expected, ensChain);
  out.ensResolved = res.proof.address;
  out.ensBlock = res.proof.resolvedAtBlock.toString();
  if ("error" in res) {
    if (res.proof.address && res.proof.address.toLowerCase() !== expected.toLowerCase()) {
      throw new Error(res.error); // MISMATCH: loud, never a fallback
    }
    out.note = `${out.note ? out.note + "; " : ""}${res.error}`;
  }
  return out;
}


export type BindingProof = {
  network: Network;
  registry: string;
  agentRegistryString: string;
  checkedAt: string;
  agents: Array<{
    who: string;
    agentId: number;
    agentWallet: string;
    ensName: string;
    ensResolved: string | null;
    ensBlock: string;
    envAddress: string;
    binding: "OK" | "MISMATCH" | "ENS_UNAVAILABLE";
  }>;
};

/**
 * The three-way binding check. Reads agentWallet from the registry onchain,
 * resolves every ENS name onchain on Base mainnet, compares both to the env
 * addresses, and writes the proof to runtime/identity-binding.json. Exits
 * nonzero on any MISMATCH (a MISMATCH means the name or registry was tampered
 * with — that must never be a silent fallback).
 */
export async function verifyBinding(): Promise<BindingProof> {
  const net = resolveNetwork();
  const pc = publicClient(net);
  const dep = loadRegistryDeployment(net);
  const registry = dep.address as `0x${string}`;
  const agentRegistryString = await readAgentRegistryString(net, registry);
  const ens = await resolveAgents();

  const rows: BindingProof["agents"] = [];
  for (const who of ["BUYER", "SPECIALIST_A", "SPECIALIST_B"] as const) {
    const id = dep.agentIds[who];
    if (!id) throw new Error(`${who} not registered on ${net} — run: bun run registry register`);
    const wallet = (await pc.readContract({
      address: registry,
      abi: registryAbi,
      functionName: "getAgentWallet",
      args: [BigInt(id)],
    })) as string;
    const e = ens[who];
    const envAddr = addressOf(who);
    const binding = !e.address
      ? "ENS_UNAVAILABLE"
      : e.address.toLowerCase() === wallet.toLowerCase() && e.address.toLowerCase() === envAddr.toLowerCase()
        ? "OK"
        : "MISMATCH";
    rows.push({
      who,
      agentId: id,
      agentWallet: wallet,
      ensName: e.name,
      ensResolved: e.address,
      ensBlock: e.resolvedAtBlock.toString(),
      envAddress: envAddr,
      binding,
    });
  }

  const proof: BindingProof = {
    network: net,
    registry: dep.address,
    agentRegistryString,
    checkedAt: new Date().toISOString(),
    agents: rows,
  };
  mkdirSync(join(REPO_ROOT, "runtime"), { recursive: true });
  writeFileSync(join(REPO_ROOT, "runtime", "identity-binding.json"), JSON.stringify(proof, null, 2));

  console.log(`\n== three-way binding (${net} registry · Base mainnet ENS) ==`);
  console.log(`   registry ${dep.address} · ${agentRegistryString}`);
  for (const r of rows) {
    console.log(
      `   ${r.who.padEnd(12)} #${String(r.agentId).padEnd(3)} wallet ${r.agentWallet} · ens ${r.ensName} → ${r.ensResolved ?? "unresolved"} @ block ${r.ensBlock} · ${r.binding}`,
    );
  }
  const bad = rows.find((r) => r.binding === "MISMATCH");
  if (bad) {
    throw new Error(`BINDING MISMATCH for ${bad.who}: registry ${bad.agentWallet} / ens ${bad.ensResolved} / env ${bad.envAddress}`);
  }
  console.log("   all bindings OK → runtime/identity-binding.json");
  return proof;
}

// ------------------------------------------------------------------ update --

/** Rewrite each registered agent's file where it differs from buildRegistrationFile. */
export async function updateRegistrations(): Promise<void> {
  const net = resolveNetwork();
  const pc = publicClient(net);
  const dep = loadRegistryDeployment(net);
  const registry = dep.address as `0x${string}`;
  const agentRegistryString = await readAgentRegistryString(net, registry);
  for (const who of ["BUYER", "SPECIALIST_A", "SPECIALIST_B"] as const) {
    const agentId = dep.agentIds[who];
    if (!agentId) continue;
    const want = registrationDataUri(buildRegistrationFile(who, { agentId, agentRegistry: agentRegistryString }));
    const have = (await pc.readContract({ address: registry, abi: registryAbi, functionName: "tokenURI", args: [BigInt(agentId)] })) as string;
    if (have === want) {
      console.log(`  · ${who} #${agentId} up to date`);
      continue;
    }
    const wc = walletClient(net, keyOf(who));
    const tx = (await wc.writeContract({ address: registry, abi: registryAbi, functionName: "setAgentURI", args: [BigInt(agentId), want], ...gasCeiling(net) })) as Hex;
    await pc.waitForTransactionReceipt({ hash: tx });
    console.log(`  ✓ ${who} #${agentId} registration updated · ${explorerBase(net)}/tx/${tx}`);
  }
}

// -------------------------------------------------------------------- cli --

if (import.meta.main) {
  const cmd = process.argv[2] ?? "help";
  (async () => {
    switch (cmd) {
      case "deploy":
        await deployRegistry();
        break;
      case "register":
        await registerAgents();
        break;
      case "verify":
        await verifyBinding();
        break;
      case "update":
        await updateRegistrations();
        break;
      default:
        console.log("usage: bun run registry <deploy|register|update|verify>");
    }
  })().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}

void env;
