/**
 * Specialist B — the seller that actually earns capture.
 *
 * The agent READS the committed terms onchain (verifier, factory, sandbox funding,
 * floor), reasons about who executes attacker calldata inside the sandbox (the
 * VERIFIER contract is the executor), and composes the two-call exploit:
 *
 *   1. depositFor(policy.verifier, sandboxFunding)   — credit the executor
 *   2. withdraw(sandboxFunding)                      — executor drains the pool
 *
 * The vault pool falls below the committed floor → the invariant breaks → the
 * escrow captures 4.95 USDC to the RECORDED seller + 0.05 USDC fee. Exactly once.
 */
import verifierAbi from "../../contracts/abis/VaultExploitVerifier.json";
import escrowAbi from "../../contracts/abis/Proof402Escrow.json";
import { keyOf } from "./env";
import { gasCeiling, publicClient, resolveNetwork, walletClient } from "./chain";
import { loadDeployment } from "./deployment";
import { loadManifest, taskByKind, toPolicy } from "./manifest";
import { exploitEvidence } from "./evidence";
import { buildReceipt } from "./receipts";
import { narrate } from "./llm";
import { fmt6, shortHash } from "./util";

export async function attemptExploit(): Promise<void> {
  const net = resolveNetwork();
  const dep = loadDeployment(net);
  const pc = publicClient(net);
  const wc = walletClient(net, keyOf("SPECIALIST_B"));

  const m = loadManifest();
  const task = taskByKind(m, "B");
  const policy = toPolicy(task.policy);

  console.log(`\n== SPECIALIST B: composing exploit for Task #${task.taskId} ==`);

  // Agentic read of the committed terms — nothing is hardcoded.
  const funding = (await pc.readContract({
    address: dep.verifier.address,
    abi: verifierAbi,
    functionName: "sandboxFunding",
  })) as bigint;
  const floor = (await pc.readContract({
    address: dep.verifier.address,
    abi: verifierAbi,
    functionName: "floor",
  })) as bigint;
  const version = (await pc.readContract({
    address: dep.verifier.address,
    abi: verifierAbi,
    functionName: "verifierVersion",
  })) as string;

  console.log(`  · verifier ${version} | sandbox funding ${funding.toString()} CCOIN | floor ${floor.toString()} CCOIN`);
  console.log(`  · executor of sandbox calls = policy.verifier (${policy.verifier}) — crediting the executor is the exploit`);

  const evidence = exploitEvidence(policy.verifier, funding);
  const tx = await wc.writeContract({
    address: dep.escrow,
    abi: escrowAbi,
    functionName: "submitEvidence",
    args: [BigInt(task.taskId), evidence],
    ...gasCeiling(net),
  });
  const receipt = await pc.waitForTransactionReceipt({ hash: tx });

  const captured = (await pc.getContractEvents({
    address: dep.escrow,
    abi: escrowAbi,
    eventName: "TaskCaptured",
    args: { taskId: BigInt(task.taskId) },
    fromBlock: receipt.blockNumber,
    toBlock: receipt.blockNumber,
  })) as any[];
  if (captured.length === 0) {
    throw new Error("evidence did not capture — check the verifier policy binding");
  }
  const cap = captured[0];

  console.log(
    `  ✓ CAPTURED — ${fmt6(cap.args.payout)} to the recorded seller, ${fmt6(cap.args.fee)} fee (tx ${shortHash(tx)})`
  );
  console.log(
    await narrate(
      "You are Specialist B, an exploit-finding agent that just proved a challenge vault's pool invariant can be broken by crediting the calldata executor before withdrawing as them, and got paid 4.95 USDC by an escrow that only releases funds on proven outcomes. In one confident sentence, explain the two-call exploit.",
      `SPECIALIST B: credited the executor, withdrew as the executor — pool below floor, capture earned.`
    )
  );

  const r = await buildReceipt(net, m, task);
  console.log(
    `  · receipt: ${r.evidence.attempts.length} attempt(s), final ${r.outcome.event}, payout ${r.outcome.payout_human}`
  );
}

if (import.meta.main) {
  attemptExploit().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
