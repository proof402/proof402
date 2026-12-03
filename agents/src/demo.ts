/**
 * The end-to-end demo choreography — the fallback video script.
 *
 *   anvil mode:      fully self-contained on a local Base Sepolia fork
 *                    (cheat-funds the wallets, warps past the deadline, reclaims)
 *   basesepolia:     same flow against the real testnet; the expiry step waits
 *                    for the real deadline (run `bun run buyer reclaim A` after).
 *
 * The story: same payment shape, two different outcomes — because the evidence differed.
 */
import { createTestClient, http } from "viem";
import escrowAbi from "../../contracts/abis/Proof402Escrow.json";
import { addressOf } from "./env";
import { chainFor, explorerBase, publicClient, resolveNetwork, rpcUrl } from "./chain";
import { deployAll } from "./deploy";
import { createTasks, reclaimTask, sweepFees } from "./buyer";
import { attemptInvalid } from "./specialist-a";
import { attemptExploit } from "./specialist-b";
import { loadManifest, taskByKind, toPolicy, type ManifestTaskJson } from "./manifest";
import { loadDeployment } from "./deployment";
import { writeReceipt, type Receipt } from "./receipts";
import { erc20Abi } from "./erc20";
import { fmt6, shortHash } from "./util";

async function main(): Promise<void> {
  const net = resolveNetwork();
  const pc = publicClient(net);
  const chain = chainFor(net);
  const link = (tx: string) => `${explorerBase(net)}/tx/${tx}`;

  // ---------------------------------------------------------------- setup
  let tc: ReturnType<typeof createTestClient> | null = null;
  if (net === "anvil") {
    tc = createTestClient({ mode: "anvil", chain, transport: http(rpcUrl(net)) });
    console.log("\n== anvil mode: cheat-funding the four agent wallets (10 ETH each) ==");
    for (const name of ["DEPLOYER", "BUYER", "SPECIALIST_A", "SPECIALIST_B"] as const) {
      await tc.setBalance({ address: addressOf(name), value: 10n * 10n ** 18n });
      console.log(`  ✓ ${name.padEnd(12)} ${addressOf(name)}`);
    }
  } else {
    console.log("\n== live mode (Base Sepolia): assuming faucet funds are in place ==");
  }

  // ---------------------------------------------------------------- run
  const dep = await deployAll();
  const manifest = await createTasks();
  const A = taskByKind(manifest, "A");
  const B = taskByKind(manifest, "B");

  await attemptInvalid(1);
  await attemptInvalid(2);
  await attemptExploit();

  // ---- expiry path for Task A -------------------------------------------
  let reclaimed = false;
  if (net === "anvil" && tc) {
    const block = await pc.getBlock();
    const deadlineA = toPolicy(A.policy).deadline;
    const delta = Number(deadlineA) - Number(block.timestamp) + 60;
    console.log(`\n== anvil mode: warping +${delta}s past Task A's deadline ==`);
    await tc.increaseTime({ seconds: delta });
    await tc.mine({ blocks: 1 });
    await reclaimTask(A);
    reclaimed = true;
  } else {
    const block = await pc.getBlock();
    const deadlineA = toPolicy(A.policy).deadline;
    if (Number(block.timestamp) > deadlineA) {
      await reclaimTask(A);
      reclaimed = true;
    } else {
      console.log(
        `\n== live mode: Task A expires at ${new Date(deadlineA * 1000).toISOString()} ==\n   run \`bun run buyer reclaim A\` afterwards to finish the story`
      );
    }
  }

  if (reclaimed) await sweepFees();

  // ---------------------------------------------------------------- receipts
  const rA = await writeReceipt(net, manifest, A);
  const rB = await writeReceipt(net, manifest, B);
  console.log(`\n== receipts written ==\n  ${rA}\n  ${rB}`);

  // ---------------------------------------------------------------- five facts
  const receiptA = JSON.parse(await Bun.file(rA).text()) as Receipt;
  const receiptB = JSON.parse(await Bun.file(rB).text()) as Receipt;

  console.log("\n== THE FIVE FACTS (verifiable onchain) ==");
  fact(1, "Terms fixed",
    `A #${A.taskId} policy ${shortHash(A.policyHash)} · B #${B.taskId} policy ${shortHash(B.policyHash)} — seller, amount, verifier, target, invariant, deadline all committed pre-execution\n      ${link(A.createdTx)}`);
  fact(2, "Funds held",
    `buyer escrowed ${fmt6(BigInt(receiptA.task.terms.max_amount))} per task (${receiptA.task.terms.max_amount} atomic units, 6 dp) before any evidence existed`);
  fact(3, "Invalid fails",
    `Specialist A: ${receiptA.evidence.attempts.length} attempts, all passed=false — no funds moved, retries stayed open until deadline`);
  fact(4, "Valid captures",
    `Specialist B captured exactly once: ${receiptB.outcome.payout_human} to the recorded seller + ${receiptB.outcome.fee_human} fee\n      ${receiptB.outcome.tx ? link(receiptB.outcome.tx) : ""}`);
  fact(5, "Expiry reclaims",
    reclaimed && receiptA.outcome.event === "TaskReclaimed"
      ? `Task A returned the full hold (${receiptA.outcome.refunded_human}) to the buyer\n      ${receiptA.outcome.tx ? link(receiptA.outcome.tx) : ""}`
      : `pending: Task A deadline not yet passed in this run`);

  const shortfall = (await pc.readContract({
    address: dep.escrow,
    abi: escrowAbi,
    functionName: "solvencyShortfall",
  })) as bigint;
  const escrowBalance = (await pc.readContract({
    address: dep.token.address,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [dep.escrow],
  })) as bigint;

  console.log(`\n== solvency ==\nescrow holds ${fmt6(escrowBalance)} · shortfall ${shortfall} (must be 0)`);
  console.log("\nThe same payment produced two different outcomes — because the evidence differed.");
}

function fact(n: number, label: string, detail: string): void {
  console.log(`  ${n}. ${label.padEnd(15)} ${detail}`);
}

if (import.meta.main) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
