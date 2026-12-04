/**
 * Specialist A — the honest, outmatched seller.
 *
 * Deterministic failure paths (the evidence gate stays honest):
 *   attempt 1  withdraw() without internal credit → sandbox call reverts → neutral fail
 *   attempt 2  depositFor(SELF) + withdraw() → credits the wrong party (the sandbox
 *              executor is the verifier, not A) → still reverts → neutral fail
 *
 * A never captures. The task stays Open and the buyer reclaims after expiry.
 */
import verifierAbi from "../../contracts/abis/VaultExploitVerifier.json";
import escrowAbi from "../../contracts/abis/Proof402Escrow.json";
import { addressOf, keyOf } from "./env";
import { gasCeiling, publicClient, resolveNetwork, walletClient } from "./chain";
import { loadDeployment } from "./deployment";
import { loadManifest, taskByKind } from "./manifest";
import { invalidCreditWrongParty, invalidWithdrawOnly } from "./evidence";
import { narrate } from "./llm";
import { shortHash } from "./util";

export async function attemptInvalid(which: 1 | 2): Promise<void> {
  const net = resolveNetwork();
  const dep = loadDeployment(net);
  const pc = publicClient(net);
  const wc = walletClient(net, keyOf("SPECIALIST_A"));
  const aAddr = addressOf("SPECIALIST_A");

  const m = loadManifest();
  const task = taskByKind(m, "A");

  const funding = (await pc.readContract({
    address: dep.verifier.address,
    abi: verifierAbi,
    functionName: "sandboxFunding",
  })) as bigint;

  const evidence =
    which === 1 ? invalidWithdrawOnly(funding) : invalidCreditWrongParty(aAddr, funding);

  console.log(`\n== SPECIALIST A: attempt ${which} on Task #${task.taskId} ==`);
  console.log(`  submitting ${which === 1 ? "withdraw-without-credit" : "credit-wrong-party (self)"} evidence…`);

  const tx = await wc.writeContract({
    address: dep.escrow,
    abi: escrowAbi,
    functionName: "submitEvidence",
    args: [BigInt(task.taskId), evidence],
    ...gasCeiling(net),
  });
  const receipt = await pc.waitForTransactionReceipt({ hash: tx });

  // read the adjudication result from the escrow's own event
  const events = (await pc.getContractEvents({
    address: dep.escrow,
    abi: escrowAbi,
    eventName: "EvidenceSubmitted",
    args: { taskId: BigInt(task.taskId) },
    fromBlock: receipt.blockNumber,
    toBlock: receipt.blockNumber,
  })) as any[];
  const last = events[events.length - 1];
  if (!last) throw new Error("no EvidenceSubmitted event found");

  if (last.args.passed) {
    throw new Error("UNEXPECTED: Specialist A's invalid evidence passed — invariant broken");
  }

  const state = (await pc.readContract({
    address: dep.escrow,
    abi: escrowAbi,
    functionName: "taskState",
    args: [BigInt(task.taskId)],
  })) as number;

  console.log(
    `  ✗ attempt ${Number(last.args.attempt)} FAILED neutrally (tx ${shortHash(tx)}) — no funds moved, task still ${["None", "Open", "Captured", "Reclaimed", "Voided"][state]}, retries allowed before deadline`
  );

  console.log(
    await narrate(
      `You are Specialist A, an exploit-finding agent that just failed attempt ${which} on a challenge vault whose internal credit can only be spent by the executor of the calls. In one honest sentence, say why your attempt failed and what you (incorrectly) might try next.`,
      `SPECIALIST A: attempt ${which} rejected — the vault pays its executor, and my credit never reached them.`
    )
  );
}

if (import.meta.main) {
  const which = Number(process.argv[2] ?? 0) as 1 | 2;
  if (which !== 1 && which !== 2) {
    console.error("usage: bun run a attempt <1|2>");
    process.exit(1);
  }
  attemptInvalid(which).catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
