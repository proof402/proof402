/**
 * Buyer orchestrator — the AI buyer that only pays for proven outcomes.
 *
 * Lifecycle (mirrors the x402 authorize → verify → capture/reclaim shape):
 *   create   approve USDC once, then createTask for each spec (terms fixed, funds held)
 *   watch    poll onchain state: attempts, balances, solvency
 *   reclaim  after the deadline, pull the full hold back
 *   sweep    treasury collects capture fees
 */
import escrowAbi from "../../contracts/abis/Proof402Escrow.json";
import { addressOf, env, keyOf } from "./env";
import { gasCeiling, chainFor, publicClient, resolveNetwork, walletClient } from "./chain";
import { resolveSpecialistForHire } from "./registry8004";
import { loadDeployment } from "./deployment";
import { buildPolicy, policyHash } from "./policy";
import {
  fromPolicy,
  loadManifest,
  saveManifest,
  toPolicy,
  type Manifest,
  type ManifestTaskJson,
} from "./manifest";
import { erc20Abi } from "./erc20";
import { narrate } from "./llm";
import { fmt6, shortHash } from "./util";

const OFFSETS: Record<"A" | "B", number> = {
  A: Number(env.PROOF402_DEMO_DEADLINE_A || 300), // Task A expires fast (5 min)
  B: Number(env.PROOF402_DEMO_DEADLINE_B || 1800), // Task B: 30 min
};

const AMOUNT = 5_000_000n; // 5.00 USDC (6 dp) per task

async function ensureAllowance(net: ReturnType<typeof resolveNetwork>): Promise<void> {
  const dep = loadDeployment(net);
  const pc = publicClient(net);
  const buyer = addressOf("BUYER");
  const wc = walletClient(net, keyOf("BUYER"));

  const current = (await pc.readContract({
    address: dep.token.address,
    abi: erc20Abi,
    functionName: "allowance",
    args: [buyer, dep.escrow],
  })) as bigint;

  if (current >= AMOUNT * 2n) {
    console.log(`  ✓ USDC allowance already in place (${fmt6(current)})`);
    return;
  }
  const tx = await wc.writeContract({
    address: dep.token.address,
    abi: erc20Abi,
    functionName: "approve",
    args: [dep.escrow, AMOUNT * 10n],
    ...gasCeiling(net),
  });
  await pc.waitForTransactionReceipt({ hash: tx });
  console.log(`  ✓ approved escrow as spender (tx ${shortHash(tx)})`);
}

export async function createTasks(): Promise<Manifest> {
  const net = resolveNetwork();
  const dep = loadDeployment(net);
  const pc = publicClient(net);
  const buyer = addressOf("BUYER");
  const wc = walletClient(net, keyOf("BUYER"));
  const chain = chainFor(net);

  console.log(`\n== BUYER: authorizing holds (network ${net}, chain ${chain.id}) ==`);
  await ensureAllowance(net);

  // Identity-first hire: the seller address comes from the identity pipeline
  // (ERC-8004 registry wallet where deployed + onchain ENS resolution on Base
  // mainnet), and every available source must agree with the configured
  // address. Any disagreement aborts the hire — the name outranks the config.
  const [hireA, hireB] = await Promise.all([
    resolveSpecialistForHire(net, "SPECIALIST_A"),
    resolveSpecialistForHire(net, "SPECIALIST_B"),
  ]);
  for (const h of [hireA, hireB]) {
    const via =
      (h.registry ? `ERC-8004 #${h.registry.agentId} @ ${h.registry.address.slice(0, 10)}…` : "no registry on this net") +
      ` · ENS ${h.ensName} → ${h.ensResolved ?? "unresolved"} @ block ${h.ensBlock}`;
    console.log(`  · ${h.ensName.padEnd(22)} ${via}${h.note ? `  (${h.note})` : ""}`);
  }

  const tasks: ManifestTaskJson[] = [];
  // Deadlines are computed from CHAIN time, not wall clock: local anvil chains
  // carry accumulated time warps between runs, and the chain is the clock the
  // escrow actually enforces against.
  const block = await pc.getBlock();
  const now = Number(block.timestamp);
  for (const kind of ["A", "B"] as const) {
    const hire = kind === "A" ? hireA : hireB;
    const policy = buildPolicy({
      chainId: chain.id,
      buyer,
      seller: hire.address, // provenance: identity-pipeline-resolved, not hardcoded
      verifier: dep.verifier.address,
      target: dep.factory,
      invariantId: dep.verifier.invariantId,
      maxAmount: AMOUNT,
      deadline: now + OFFSETS[kind],
      salt: BigInt(Date.now()) * 1000n + BigInt(kind === "A" ? 1 : 2),
    });
    const expectedHash = policyHash(policy);

    const nextId = (await pc.readContract({
      address: dep.escrow,
      abi: escrowAbi,
      functionName: "nextTaskId",
    })) as bigint;

    const tx = await wc.writeContract({
      address: dep.escrow,
      abi: escrowAbi,
      functionName: "createTask",
      ...gasCeiling(net),
      args: [[
        policy.version,
        BigInt(policy.chainId),
        policy.buyer,
        policy.seller,
        policy.verifier,
        policy.target,
        policy.invariantId,
        policy.maxAmount,
        BigInt(policy.deadline),
        policy.salt,
      ]],
    });
    const receipt = await pc.waitForTransactionReceipt({ hash: tx });

    // integrity: the onchain policy hash must equal the buyer's expectation
    // (viem returns tuples as arrays: [policy[10], policyHash, state, attemptCount])
    const stored = (await pc.readContract({
      address: dep.escrow,
      abi: escrowAbi,
      functionName: "tasks",
      args: [nextId],
    })) as [unknown[], string, number, number];
    if (stored[1] !== expectedHash) {
      throw new Error(`policy hash mismatch onchain=${stored[1]} expected=${expectedHash}`);
    }

    console.log(
      `  ✓ Task ${kind} #${nextId} — ${fmt6(policy.maxAmount)} held | deadline +${OFFSETS[kind]}s | policy ${shortHash(expectedHash)} | tx ${shortHash(tx)}`
    );

    tasks.push({
      taskId: Number(nextId),
      kind,
      network: net,
      escrow: dep.escrow,
      policy: fromPolicy(policy),
      policyHash: expectedHash,
      createdTx: tx,
      createdAtBlock: Number(receipt.blockNumber),
      identity: {
        ensName: hire.ensName,
        ensResolved: hire.ensResolved,
        ensBlock: hire.ensBlock,
        registry: hire.registry,
        note: hire.note,
      },
    });
  }

  const manifest: Manifest = { network: net, tasks };
  saveManifest(manifest);

  const escrowBalance = (await pc.readContract({
    address: dep.token.address,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [dep.escrow],
  })) as bigint;
  console.log(`  ✓ escrow now holds ${fmt6(escrowBalance)} (facts 1+2 on record)\n`);

  console.log(
    await narrate(
      "You are the buyer agent in Proof402, an onchain verification-gated payment system. You just escrowed 5 USDC each for two proof-of-exploit tasks with committed terms and deadlines. In one plain-English sentence, state what you just did and why the money is safe even if the seller fails.",
      `BUYER: two tasks committed, ${fmt6(AMOUNT * 2n)} held in escrow. Terms fixed before any execution.`
    )
  );

  return manifest;
}

export async function reclaimTask(task: ManifestTaskJson): Promise<string> {
  const net = resolveNetwork();
  const dep = loadDeployment(net);
  const pc = publicClient(net);
  const wc = walletClient(net, keyOf("BUYER"));

  const state = (await pc.readContract({
    address: dep.escrow,
    abi: escrowAbi,
    functionName: "taskState",
    args: [BigInt(task.taskId)],
  })) as number;
  if (state !== 1) throw new Error(`task #${task.taskId} not Open (state=${state}) — cannot reclaim`);

  const tx = await wc.writeContract({
    address: dep.escrow,
    abi: escrowAbi,
    functionName: "reclaim",
    args: [BigInt(task.taskId)],
    ...gasCeiling(net),
  });
  await pc.waitForTransactionReceipt({ hash: tx });
  console.log(`  ✓ Task ${task.kind} reclaimed — full hold back to buyer`);
  console.log(`    tx ${tx}`);
  console.log(`    (if the receipt later reads Open on Hedera, refresh it: bun run receipts A ${tx})`);
  return tx;
}

export async function reclaimAllExpired(): Promise<void> {
  const m = loadManifest();
  const pc = publicClient(m.network);
  const dep = loadDeployment(m.network);
  const block = await pc.getBlock();

  for (const t of m.tasks) {
    const policy = toPolicy(t.policy);
    const expired = Number(block.timestamp) > policy.deadline;
    if (!expired) {
      console.log(`  · Task ${t.kind} #${t.taskId} not expired yet (deadline ${policy.deadline}) — skip`);
      continue;
    }
    await reclaimTask(t);
  }
}

export async function watchOnce(): Promise<void> {
  const m = loadManifest();
  const pc = publicClient(m.network);
  const dep = loadDeployment(m.network);
  const block = await pc.getBlock();

  for (const t of m.tasks) {
    const policy = toPolicy(t.policy);
    const stored = (await pc.readContract({
      address: dep.escrow,
      abi: escrowAbi,
      functionName: "tasks",
      args: [BigInt(t.taskId)],
    })) as [unknown[], string, number, number];
    const secondsLeft = policy.deadline - Number(block.timestamp);
    const stateName = ["None", "Open", "Captured", "Reclaimed", "Voided"][stored[2]] ?? "?";
    console.log(
      `Task ${t.kind} #${t.taskId} | ${stateName.padEnd(8)} | attempts=${stored[3]} | ${secondsLeft >= 0 ? `${secondsLeft}s to deadline` : `expired ${-secondsLeft}s ago`}`
    );
  }
  const solvency = (await pc.readContract({
    address: dep.escrow,
    abi: escrowAbi,
    functionName: "solvencyShortfall",
  })) as bigint;
  console.log(`escrow solvency shortfall: ${solvency.toString()} (must be 0)`);
}

export async function sweepFees(): Promise<void> {
  const net = resolveNetwork();
  const dep = loadDeployment(net);
  const pc = publicClient(net);
  const wc = walletClient(net, keyOf("DEPLOYER")); // treasury = deployer
  const accrued = (await pc.readContract({
    address: dep.escrow,
    abi: escrowAbi,
    functionName: "accruedFees",
  })) as bigint;
  if (accrued === 0n) {
    console.log("no fees accrued yet — sweep skipped");
    return;
  }
  const tx = await wc.writeContract({
    address: dep.escrow,
    abi: escrowAbi,
    functionName: "withdrawFees",
    ...gasCeiling(net),
  });
  await pc.waitForTransactionReceipt({ hash: tx });
  console.log(`  ✓ treasury swept ${fmt6(accrued)} in capture fees (tx ${shortHash(tx)})`);
}

if (import.meta.main) {
  const cmd = process.argv[2] ?? "help";
  const arg = process.argv[3];
  (async () => {
    switch (cmd) {
      case "create":
        await createTasks();
        break;
      case "reclaim": {
        const m = loadManifest();
        if (arg === "A" || arg === "B") await reclaimTask(m.tasks.find((t) => t.kind === arg)!);
        else await reclaimAllExpired();
        break;
      }
      case "watch":
        await watchOnce();
        break;
      case "sweep":
        await sweepFees();
        break;
      default:
        console.log("usage: bun run buyer <create|reclaim [A|B]|watch|sweep>");
    }
  })().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
