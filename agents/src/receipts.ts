import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Hex } from "viem";
import escrowAbi from "../../contracts/abis/Proof402Escrow.json";
import { REPO_ROOT } from "./env";
import { explorerBase, publicClient, resolveNetwork, type Network } from "./chain";
import { loadDeployment } from "./deployment";
import { loadManifest, taskByKind, toPolicy, type Manifest, type ManifestTaskJson } from "./manifest";
import { fmt6 } from "./util";

/** Canonical evidence receipt — portable, honest, no trust scores. */
export interface Receipt {
  schema: "proof402.receipt/1";
  network: { chain_id: number; name: string; explorer: string };
  task: {
    id: number;
    policy_hash: string;
    terms: {
      seller: string;
      buyer: string;
      verifier: string;
      target: string;
      invariant_id: string;
      max_amount: string;
      max_amount_human: string;
      deadline: number;
      deadline_human: string;
    };
  };
  evidence: {
    hash: string;
    attempts: Array<{ attempt: number; hash: string; passed: boolean; tx: string }>;
    verifier_version: string;
  };
  outcome: {
    event: "TaskCaptured" | "TaskReclaimed" | "TaskVoided" | "Open";
    tx: string | null;
    block: number | null;
    timestamp: number | null;
    payout: string | null;
    payout_human: string | null;
    fee: string | null;
    fee_human: string | null;
    refunded: string | null;
    refunded_human: string | null;
  };
  participants: {
    buyer: { address: string; ens: string | null };
    seller: {
      address: string;
      ens: string | null;
      /** Proof recorded at hire time when the seller was resolved through the
       *  identity pipeline (registry + onchain ENS) rather than asserted. */
      identity?: {
        ensName: string;
        ensResolved: string | null;
        ensBlock: string;
        registry?: { address: string; agentId: number; agentWallet: string };
        note?: string;
      };
    };
  };
  generated_at: string;
}

/**
 * Builds the receipt for a manifest task by reading ONLY onchain logs — the chain
 * is the source of truth; the manifest just points at the task.
 */
export async function buildReceipt(
  net: Network,
  manifest: Manifest,
  task: ManifestTaskJson,
  hintTx?: `0x${string}`,
): Promise<Receipt> {
  void manifest; // manifest unused beyond task; chain is authoritative
  const dep = loadDeployment(net);
  const pc = publicClient(net);
  const policy = toPolicy(task.policy);
  const from = BigInt(task.createdAtBlock);

  const attempts = (await pc.getContractEvents({
    address: dep.escrow,
    abi: escrowAbi,
    eventName: "EvidenceSubmitted",
    args: { taskId: BigInt(task.taskId) },
    fromBlock: from,
  })) as any[];

  let outcome: Receipt["outcome"] = {
    event: "Open",
    tx: null,
    block: null,
    timestamp: null,
    payout: null,
    payout_human: null,
    fee: null,
    fee_human: null,
    refunded: null,
    refunded_human: null,
  };

  // Hedera's relay occasionally serves a ranged eth_getLogs from a replica
  // that hasn't indexed a minutes-old event yet — the identical request then
  // succeeds on retry (observed Dec 4: the TaskReclaimed scan returned the
  // event once, then empty four times, while eth_getTransactionReceipt for
  // the same tx never failed). Retry the terminal-event scan before
  // concluding "Open"; a genuinely open task costs a few extra RPC calls.
  const scanTerminal = async (): Promise<
    { kind: "captured"; logs: any[] } | { kind: "reclaimed"; logs: any[] } | { kind: "voided"; logs: any[] } | null
  > => {
    for (let round = 0; round < 3; round++) {
      const captured = (await pc.getContractEvents({
        address: dep.escrow,
        abi: escrowAbi,
        eventName: "TaskCaptured",
        args: { taskId: BigInt(task.taskId) },
        fromBlock: from,
      })) as any[];
      if (captured.length > 0) return { kind: "captured", logs: captured };

      const reclaimed = (await pc.getContractEvents({
        address: dep.escrow,
        abi: escrowAbi,
        eventName: "TaskReclaimed",
        args: { taskId: BigInt(task.taskId) },
        fromBlock: from,
      })) as any[];
      if (reclaimed.length > 0) return { kind: "reclaimed", logs: reclaimed };

      const voided = (await pc.getContractEvents({
        address: dep.escrow,
        abi: escrowAbi,
        eventName: "TaskVoided",
        args: { taskId: BigInt(task.taskId) },
        fromBlock: from,
      })) as any[];
      if (voided.length > 0) return { kind: "voided", logs: voided };

      if (round < 2) await new Promise((r) => setTimeout(r, 4000));
    }
    return null;
  };

  const terminal = await scanTerminal();

  async function blockTimestampOf(blockNumber: bigint): Promise<number> {
    const b = await pc.getBlock({ blockNumber });
    return Number(b.timestamp);
  }

  if (terminal?.kind === "captured") {
    const c = terminal.logs[0];
    outcome = {
      event: "TaskCaptured",
      tx: c.transactionHash,
      block: Number(c.blockNumber),
      timestamp: await blockTimestampOf(c.blockNumber),
      payout: c.args.payout.toString(),
      payout_human: fmt6(c.args.payout),
      fee: c.args.fee.toString(),
      fee_human: fmt6(c.args.fee),
      refunded: null,
      refunded_human: null,
    };
  } else if (terminal?.kind === "reclaimed") {
    const r = terminal.logs[0];
    outcome = {
      event: "TaskReclaimed",
      tx: r.transactionHash,
      block: Number(r.blockNumber),
      timestamp: await blockTimestampOf(r.blockNumber),
      payout: null,
      payout_human: null,
      fee: null,
      fee_human: null,
      refunded: r.args.amount.toString(),
      refunded_human: fmt6(r.args.amount),
    };
  } else if (terminal?.kind === "voided") {
    const v = terminal.logs[0];
    outcome = {
      event: "TaskVoided",
      tx: v.transactionHash,
      block: Number(v.blockNumber),
      timestamp: await blockTimestampOf(v.blockNumber),
      payout: null,
      payout_human: null,
      fee: null,
      fee_human: null,
      refunded: v.args.amount.toString(),
      refunded_human: fmt6(v.args.amount),
    };
  }

  // Scan found nothing — fall back to the operator-observed terminal tx (only
  // used when the ranged scan is flapping; amounts still come from the tx's
  // own logs, never from the caller).
  if (outcome.event === "Open" && hintTx) {
    const hinted = await outcomeFromTx(net, task.taskId, hintTx);
    if (hinted) outcome = hinted;
  }

  return {
    schema: "proof402.receipt/1",
    network: { chain_id: dep.chainId, name: net, explorer: explorerBase(net) },
    task: {
      id: task.taskId,
      policy_hash: task.policyHash,
      terms: {
        seller: policy.seller,
        buyer: policy.buyer,
        verifier: policy.verifier,
        target: policy.target,
        invariant_id: policy.invariantId,
        max_amount: policy.maxAmount.toString(),
        max_amount_human: fmt6(policy.maxAmount),
        deadline: policy.deadline,
        deadline_human: new Date(policy.deadline * 1000).toISOString(),
      },
    },
    evidence: {
      hash: attempts.length > 0 ? attempts[attempts.length - 1].args.evidenceHash : ("0x" + "00".repeat(32) as Hex),
      attempts: attempts.map((a) => ({
        attempt: Number(a.args.attempt),
        hash: a.args.evidenceHash,
        passed: a.args.passed,
        tx: a.transactionHash,
      })),
      verifier_version: dep.verifier.version,
    },
    outcome,
    participants: {
      buyer: { address: policy.buyer, ens: "buyer.pay402.base.eth" },
      seller: {
        address: policy.seller,
        // When the task was created through the identity pipeline, the receipt
        // carries the actual resolution proof (name, resolved address, block,
        // registry binding) instead of asserting the name.
        ens: task.identity?.ensName ?? kindToEns(task.kind),
        identity: task.identity,
      },
    },
    generated_at: new Date().toISOString(),
  };
}

export function receiptPath(net: Network, kind: "A" | "B"): string {
  return join(REPO_ROOT, "receipts", `receipt-task-${kind}-${net}.json`);
}

export async function writeReceipt(
  net: Network,
  manifest: Manifest,
  task: ManifestTaskJson,
  hintTx?: `0x${string}`,
): Promise<string> {
  const r = await buildReceipt(net, manifest, task, hintTx);
  const p = receiptPath(net, task.kind);
  mkdirSync(join(REPO_ROOT, "receipts"), { recursive: true });
  writeFileSync(p, JSON.stringify(r, null, 2));
  return p;
}

/**
 * Outcome from a known terminal tx (operator-observed, e.g. the hash printed by
 * `buyer reclaim`). Why this exists: Hedera's relay serves
 * eth_getTransactionReceipt flawlessly but its ranged eth_getLogs flap — the
 * same scan returned our TaskReclaimed event once and then empty for 15+
 * minutes (Dec 4). When the scan finds nothing but a tx hash is supplied, its
 * receipt logs are decoded and used. Everything still comes from chain data:
 * the hash identifies a tx, the tx's own logs carry the amounts.
 */
export async function outcomeFromTx(
  net: Network,
  taskId: number,
  txHash: `0x${string}`,
): Promise<Receipt["outcome"] | null> {
  const dep = loadDeployment(net);
  const pc = publicClient(net);
  const receipt = await pc.getTransactionReceipt({ hash: txHash });
  const { decodeEventLog } = await import("viem");

  for (const lg of receipt.logs) {
    if (lg.address.toLowerCase() !== dep.escrow.toLowerCase()) continue;
    let decoded;
    try {
      decoded = decodeEventLog({ abi: escrowAbi, data: lg.data, topics: lg.topics as any });
    } catch {
      continue; // a non-escrow ABI event sharing the tx (e.g. the USDC transfer)
    }
    if (decoded.eventName !== "TaskReclaimed" && decoded.eventName !== "TaskCaptured" && decoded.eventName !== "TaskVoided") continue;
    if ((decoded.args as any).taskId !== BigInt(taskId)) continue;

    const block = Number(lg.blockNumber);
    const b = await pc.getBlock({ blockNumber: lg.blockNumber });
    if (decoded.eventName === "TaskCaptured") {
      const a = decoded.args as any;
      return {
        event: "TaskCaptured", tx: lg.transactionHash, block, timestamp: Number(b.timestamp),
        payout: a.payout.toString(), payout_human: fmt6(a.payout),
        fee: a.fee.toString(), fee_human: fmt6(a.fee), refunded: null, refunded_human: null,
      };
    }
    const a = decoded.args as any;
    return {
      event: decoded.eventName as "TaskReclaimed" | "TaskVoided",
      tx: lg.transactionHash, block, timestamp: Number(b.timestamp),
      payout: null, payout_human: null, fee: null, fee_human: null,
      refunded: a.amount.toString(), refunded_human: fmt6(a.amount),
    };
  }
  return null;
}

/** Maps a task kind to its specialist's ENS name (Base L2). */
function kindToEns(kind: "A" | "B"): string {
  return kind === "A" ? "a.pay402.base.eth" : "b.pay402.base.eth";
}

/**
 * Regenerate receipts from observed chain state. demo.ts writes them mid-story
 * (before expiry), which left Task A's Base receipt frozen at "Open" even after
 * the reclaim — run this after terminal events so the artifacts show the final
 * outcome.
 *
 *   bun run receipts [A|B]      (no argument regenerates both)
 */
if (import.meta.main) {
  const arg = process.argv[2];
  const hint = process.argv[3];
  if (arg && arg !== "A" && arg !== "B") {
    console.log("usage: bun run receipts [A|B] [0x<terminal-tx>]   (no task arg regenerates both)");
    process.exit(1);
  }
  if (hint && !/^0x[0-9a-fA-F]{64}$/.test(hint)) {
    console.log("terminal tx hint must be a full 0x… 32-byte transaction hash");
    process.exit(1);
  }
  const net = resolveNetwork();
  const manifest = loadManifest();
  const kinds = (arg ? [arg] : ["A", "B"]) as Array<"A" | "B">;
  const hintTx = hint as `0x${string}` | undefined;
  (async () => {
    for (const kind of kinds) {
      const p = await writeReceipt(net, manifest, taskByKind(manifest, kind), hintTx);
      console.log(`  ✓ receipt ${kind} (${net}) refreshed → ${p}`);
    }
  })().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
