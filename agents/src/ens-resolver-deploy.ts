/**
 * Deploy AgentNameResolver to Base mainnet from the ENS record-writer wallet
 * (owns no names; the resolver reads ownership live from the Basenames registry).
 *   bun run src/ens-resolver-deploy.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createWalletClient, formatEther, http, type Hex } from "viem";
import { base } from "viem/chains";
import { privateKeyToAccount } from "viem/accounts";
import { BASE_REGISTRY, baseClient, loadOrCreateEnsOwnerKey } from "./ens-owner";
import { env } from "./env";

const root = join(import.meta.dir, "..", "..");
const out = join(root, "deployments", "ens-resolver-base.json");
const abi = JSON.parse(readFileSync(join(root, "contracts", "abis", "AgentNameResolver.json"), "utf8"));
const bytecode = readFileSync(join(root, "contracts", "bytecode", "AgentNameResolver.bin"), "utf8").trim() as Hex;
const account = privateKeyToAccount(loadOrCreateEnsOwnerKey());
const pc = baseClient();
const wc = createWalletClient({ account, chain: base, transport: http(env.PROOF402_BASE_MAINNET_RPC || "https://mainnet.base.org") });

console.log(`   deployer ${account.address} · ${formatEther(await pc.getBalance({ address: account.address }))} ETH`);
const hash = await wc.deployContract({ abi, bytecode, args: [BASE_REGISTRY] });
const r = await pc.waitForTransactionReceipt({ hash });
if (r.status !== "success" || !r.contractAddress) throw new Error(`deploy failed: ${hash}`);
writeFileSync(out, JSON.stringify({ network: "base", chainId: 8453, address: r.contractAddress, registry: BASE_REGISTRY, deployer: account.address, deployTx: hash, deployedAt: new Date().toISOString() }, null, 2) + "\n");
console.log(`   ✓ AgentNameResolver ${r.contractAddress} · tx ${hash} · gas ${r.gasUsed}`);
console.log(`   left ${formatEther(await pc.getBalance({ address: account.address }))} ETH`);
