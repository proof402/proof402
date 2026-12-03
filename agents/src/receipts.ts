import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Hex } from "viem";
import escrowAbi from "../../contracts/abis/Proof402Escrow.json";
import { REPO_ROOT } from "./env";
import { explorerBase, publicClient, type Network } from "./chain";
import { loadDeployment } from "./deployment";
import { toPolicy, type Manifest, type ManifestTaskJson } from "./manifest";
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
    seller: { address: string; ens: string | null };
  };
  generated_at: string;
}

/**
 * Builds the receipt for a manifest task by reading ONLY onchain logs — the chain
 * is the source of truth; the manifest just points at the task.
 */
export async function buildReceipt(net: Network, manifest: Manifest, task: ManifestTaskJson): Promise<Receipt> {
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

  const captured = (await pc.getContractEvents({
    address: dep.escrow,
    abi: escrowAbi,
    eventName: "TaskCaptured",
    args: { taskId: BigInt(task.taskId) },
    fromBlock: from,
  })) as any[];
  const reclaimed = (await pc.getContractEvents({
    address: dep.escrow,
    abi: escrowAbi,
    eventName: "TaskReclaimed",
    args: { taskId: BigInt(task.taskId) },
    fromBlock: from,
  })) as any[];
  const voided = (await pc.getContractEvents({
    address: dep.escrow,
    abi: escrowAbi,
    eventName: "TaskVoided",
    args: { taskId: BigInt(task.taskId) },
    fromBlock: from,
  })) as any[];

  async function blockTimestampOf(blockNumber: bigint): Promise<number> {
    const b = await pc.getBlock({ blockNumber });
    return Number(b.timestamp);
  }

  if (captured.length > 0) {
    const c = captured[0];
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
  } else if (reclaimed.length > 0) {
    const r = reclaimed[0];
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
  } else if (voided.length > 0) {
    const v = voided[0];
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
      seller: { address: policy.seller, ens: kindToEns(task.kind) },
    },
    generated_at: new Date().toISOString(),
  };
}

export function receiptPath(net: Network, kind: "A" | "B"): string {
  return join(REPO_ROOT, "receipts", `receipt-task-${kind}-${net}.json`);
}

export async function writeReceipt(net: Network, manifest: Manifest, task: ManifestTaskJson): Promise<string> {
  const r = await buildReceipt(net, manifest, task);
  const p = receiptPath(net, task.kind);
  mkdirSync(join(REPO_ROOT, "receipts"), { recursive: true });
  writeFileSync(p, JSON.stringify(r, null, 2));
  return p;
}

/** Maps a task kind to its specialist's ENS name (Base L2). */
function kindToEns(kind: "A" | "B"): string {
  return kind === "A" ? "a.pay402.base.eth" : "b.pay402.base.eth";
}
