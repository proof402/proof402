/**
 * Replace the Proof402 escrow on a network with one built from the current source.
 *
 *   PROOF402_NETWORK=basesepolia bun run src/escrow-upgrade.ts          # dry run: prints the plan
 *   PROOF402_NETWORK=basesepolia bun run src/escrow-upgrade.ts deploy   # deploys, rewrites the manifest
 *   PROOF402_NETWORK=basemainnet bun run src/escrow-upgrade.ts deploy   # escrow only, Circle USDC on Base
 *
 * Base Sepolia: deploys the escrow, then a new x402 intake with the old intake's terms read
 * from the chain (an intake's escrow is immutable), and moves the old escrow to
 * `previousEscrows` in deployments/basesepolia.json. The new escrow numbers its tasks from the
 * next thousand above the old one's, so a task id names one escrow; the indexer keeps reading
 * the old escrow (`-previous-escrow`), whose open tasks can still settle.
 *
 * Base mainnet: deploys the escrow alone, settling in Circle USDC, treasury = deployer, and
 * writes deployments/escrow-basemainnet.json. No verifier or intake is deployed there.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { formatEther, type Abi, type Address, type Hex } from "viem";
import { REPO_ROOT, addressOf, keyOf } from "./env";
import { chainFor, explorerBase, publicClient, resolveNetwork, rpcUrl, walletClient } from "./chain";
import { deploymentPath, loadDeployment } from "./deployment";
import escrowAbi from "../../contracts/abis/Proof402Escrow.json";
import intakeAbi from "../../contracts/abis/Proof402X402Intake.json";

const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" as const; // Circle USDC, Base mainnet
const BIN = (name: string): Hex => readFileSync(join(REPO_ROOT, "contracts", "bytecode", `${name}.bin`), "utf8").trim() as Hex;

const net = resolveNetwork();
const live = process.argv[2] === "deploy";
const pc = publicClient(net);
const deployer = addressOf("DEPLOYER");

async function put(name: string, abi: unknown, args: unknown[]): Promise<{ address: Address; tx: Hex; block: number }> {
  const wc = walletClient(net, keyOf("DEPLOYER"));
  const tx = (await wc.deployContract({ abi: abi as Abi, bytecode: BIN(name), args: args as never, chain: wc.chain, account: wc.account! })) as Hex;
  const r = await pc.waitForTransactionReceipt({ hash: tx });
  if (r.status !== "success" || !r.contractAddress) throw new Error(`${name}: deployment failed (${tx})`);
  console.log(`  ✓ ${name.padEnd(20)} ${r.contractAddress}  tx ${tx}`);
  return { address: r.contractAddress, tx, block: Number(r.blockNumber) };
}

/** First block where `addr` has code: the escrow's deployment block (binary search). */
async function deployBlock(addr: Address): Promise<number> {
  let lo = 0n, hi = await pc.getBlockNumber();
  while (lo < hi) {
    const mid = (lo + hi) / 2n;
    const code = await pc.getCode({ address: addr, blockNumber: mid }).catch(() => undefined);
    if (code && code !== "0x") hi = mid;
    else lo = mid + 1n;
  }
  return Number(lo);
}

async function main() {
  const bal = await pc.getBalance({ address: deployer });
  console.log(`\n== Proof402 escrow upgrade → ${net} (chain ${chainFor(net).id}) ${live ? "" : "[dry run]"} ==`);
  console.log(`  deployer ${deployer}: ${formatEther(bal)} ETH`);

  if (net === "basemainnet") {
    const gas = 2_000_000n * (await pc.getGasPrice());
    console.log(`  plan: Proof402Escrow(USDC ${USDC_BASE}, treasury ${deployer}, firstTaskId 1); about ${formatEther(gas)} ETH at today's gas price`);
    if (bal < gas) throw new Error(`deployer needs at least ${formatEther(gas)} ETH on Base mainnet`);
    if (!live) return;
    const e = await put("Proof402Escrow", escrowAbi, [USDC_BASE, deployer, 1n]);
    const out = {
      network: net, chainId: chainFor(net).id, rpc: rpcUrl(net), explorer: explorerBase(net),
      deployedAt: new Date().toISOString(), deployer, treasury: deployer,
      token: { address: USDC_BASE, isMock: false, label: "Native USDC (Circle, Base mainnet)" },
      escrow: e.address, escrowBlock: e.block, escrowFirstTaskId: 1, transactions: { Proof402Escrow: e.tx },
      note: "Escrow only. No verifier or x402 intake is deployed on mainnet; tasks name their own verifier.",
    };
    writeFileSync(join(REPO_ROOT, "deployments", "escrow-basemainnet.json"), JSON.stringify(out, null, 2) + "\n");
    console.log("wrote deployments/escrow-basemainnet.json");
    return;
  }

  const dep = loadDeployment(net);
  const old = dep.escrow;
  const oldNext = (await pc.readContract({ address: old, abi: escrowAbi as Abi, functionName: "nextTaskId" })) as bigint;
  const first = (oldNext / 1000n + 1n) * 1000n + 1n; // 135 → 1001
  const intake = dep.x402Intake;
  if (!intake) throw new Error("no x402 intake in the manifest");
  const read = (fn: string) => pc.readContract({ address: intake.address, abi: intakeAbi as Abi, functionName: fn });
  const [token, seller, verifier, target, invariantId, price, holdSeconds] = await Promise.all(
    ["token", "seller", "verifier", "target", "invariantId", "price", "holdSeconds"].map(read),
  );
  if ((token as string).toLowerCase() !== dep.token.address.toLowerCase()) throw new Error("intake token differs from the manifest");
  const fromBlock = dep.escrowBlock ?? (await deployBlock(old));
  console.log(`  old escrow ${old}: tasks up to ${oldNext - 1n}, deployed in block ${fromBlock}`);
  console.log(`  plan: Proof402Escrow(${dep.token.address}, ${deployer}, ${first}), then Proof402X402Intake with the old intake's terms`);
  console.log(`        seller ${seller}, verifier ${verifier}, target ${target}, price ${price}, hold ${holdSeconds} s`);
  if (!live) return;

  const e = await put("Proof402Escrow", escrowAbi, [dep.token.address, deployer, first]);
  const i = await put("Proof402X402Intake", intakeAbi, [token, e.address, seller, verifier, target, invariantId, price, holdSeconds]);

  const next = {
    ...dep,
    escrow: e.address,
    escrowBlock: e.block,
    escrowFirstTaskId: Number(first),
    previousEscrows: [
      ...(dep.previousEscrows ?? []),
      { address: old, fromBlock, lastTaskId: Number(oldNext - 1n), x402Intake: intake.address, replacedAt: new Date().toISOString() },
    ],
    x402Intake: { ...intake, address: i.address, tx: i.tx },
    transactions: { ...dep.transactions, Proof402Escrow: e.tx, Proof402X402Intake: i.tx },
  };
  writeFileSync(deploymentPath(net), JSON.stringify(next, null, 2) + "\n");
  console.log(`wrote deployments/${net}.json`);
  console.log(`\nindexer flags: -escrow ${e.address} -from ${e.block} -previous-escrow ${old}@${fromBlock}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
