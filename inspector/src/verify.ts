/**
 * Verify a task without trusting this site.
 *
 * Everything below runs in the visitor's browser and talks only to Base Sepolia's
 * public RPC endpoints (and, for one anchor, the public GitHub repo). The Proof402
 * server is not asked anything: each check compares what this page shows (which came
 * from our indexer) with what the chain itself says.
 *
 * Checks, in order:
 *   1. The escrow and the task's verifier are the ones published in the repo's
 *      deployments file. The escrow accepts any verifier its buyer names, so without
 *      this a task judged by a contract that passes everything would pass every check.
 *   2. Its settlement token is Circle's testnet USDC.
 *   3. The task's stored terms equal the terms shown.
 *   4. The terms hash, recomputed here as keccak256(abi.encode(policy)), equals the
 *      hash stored on chain and the one shown.
 *   5. The state and the number of proofs match.
 *   6. The opening transaction emitted TaskCreated for this task in the block shown.
 *   7. Every proof shown is an EvidenceSubmitted event in its transaction, with the
 *      same attempt number, evidence hash and verdict.
 *   8. The settlement transaction emitted the outcome shown, and the token contract
 *      really moved that amount to the seller (paid) or the buyer (refunded).
 */
import type { Attempt, Task } from "./types";

export type CheckStatus = "pending" | "running" | "ok" | "fail" | "skip";
export interface Check {
  id: string;
  label: string;
  status: CheckStatus;
  detail?: string;
}

const CHAIN_ID = 84532;
export const RPCS = ["https://sepolia.base.org", "https://base-sepolia-rpc.publicnode.com"];
export const DEPLOYMENTS_URL = "https://raw.githubusercontent.com/proof402/proof402/main/deployments/basesepolia.json";
// Circle's USDC on Base Sepolia (developers.circle.com, "USDC contract addresses").
const CIRCLE_USDC = "0x036cbd53842c5426634e7929541ec2318f3dcf7e";
const STATES = ["None", "Open", "Captured", "Reclaimed", "Voided"] as const;

export const POLICY = {
  name: "policy",
  type: "tuple",
  components: [
    { name: "version", type: "uint16" },
    { name: "chainId", type: "uint64" },
    { name: "buyer", type: "address" },
    { name: "seller", type: "address" },
    { name: "verifier", type: "address" },
    { name: "target", type: "address" },
    { name: "invariantId", type: "bytes32" },
    { name: "maxAmount", type: "uint256" },
    { name: "deadline", type: "uint64" },
    { name: "salt", type: "uint256" },
  ],
} as const;

const ESCROW_ABI = [
  {
    type: "function",
    name: "tasks",
    stateMutability: "view",
    inputs: [{ name: "", type: "uint256" }],
    outputs: [POLICY, { name: "policyHash", type: "bytes32" }, { name: "state", type: "uint8" }, { name: "attemptCount", type: "uint16" }],
  },
  { type: "function", name: "token", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "address" }] },
  {
    type: "event",
    name: "TaskCreated",
    inputs: [{ name: "taskId", type: "uint256", indexed: true }, { ...POLICY, indexed: false }, { name: "policyHash", type: "bytes32", indexed: false }],
  },
  {
    type: "event",
    name: "EvidenceSubmitted",
    inputs: [
      { name: "taskId", type: "uint256", indexed: true },
      { name: "evidenceHash", type: "bytes32", indexed: true },
      { name: "attempt", type: "uint256", indexed: false },
      { name: "passed", type: "bool", indexed: false },
    ],
  },
  {
    type: "event",
    name: "TaskCaptured",
    inputs: [
      { name: "taskId", type: "uint256", indexed: true },
      { name: "seller", type: "address", indexed: true },
      { name: "payout", type: "uint256", indexed: false },
      { name: "fee", type: "uint256", indexed: false },
    ],
  },
  {
    type: "event",
    name: "TaskReclaimed",
    inputs: [{ name: "taskId", type: "uint256", indexed: true }, { name: "buyer", type: "address", indexed: true }, { name: "amount", type: "uint256", indexed: false }],
  },
  {
    type: "event",
    name: "TaskVoided",
    inputs: [{ name: "taskId", type: "uint256", indexed: true }, { name: "buyer", type: "address", indexed: true }, { name: "amount", type: "uint256", indexed: false }],
  },
  {
    type: "event",
    name: "Transfer",
    inputs: [{ name: "from", type: "address", indexed: true }, { name: "to", type: "address", indexed: true }, { name: "value", type: "uint256", indexed: false }],
  },
] as const;

export const VERIFY_CHECKS: Pick<Check, "id" | "label">[] = [
  { id: "anchor", label: "Escrow and verifier match the ones published in the public repo" },
  { id: "token", label: "Settlement token is Circle's testnet USDC" },
  { id: "terms", label: "Terms stored on chain match the terms shown" },
  { id: "hash", label: "Terms hash recomputed in your browser matches" },
  { id: "state", label: "State and number of proofs match" },
  { id: "opened", label: "Opening transaction created this task" },
  { id: "proofs", label: "Every proof shown is in its transaction, with the same verdict" },
  { id: "settled", label: "Settlement moved the money as shown" },
];

const lc = (s: string | null | undefined) => (s ?? "").toLowerCase();
const shortAddr = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export interface VerifyOptions {
  /** Base Sepolia JSON-RPC endpoints, tried in order (default: two public ones). */
  rpcUrls?: string[];
  /** Where the escrow and verifier addresses are published (default: the repo's deployments file). */
  deploymentsUrl?: string;
}

/** Runs every check, reporting progress through `update`. Returns the number of RPC calls. */
export async function verifyTask(
  task: Task,
  attempts: Attempt[],
  update: (id: string, status: CheckStatus, detail?: string) => void,
  opts: VerifyOptions = {},
): Promise<number> {
  const viem = await import("viem");
  const { baseSepolia } = await import("viem/chains");
  let calls = 0;
  const transport = viem.fallback((opts.rpcUrls?.length ? opts.rpcUrls : RPCS).map((url) => viem.http(url, { timeout: 12_000, retryCount: 1, onFetchRequest: () => void calls++ })));
  const client = viem.createPublicClient({ chain: baseSepolia, transport });
  const escrow = viem.getAddress(task.escrow);

  const run = async (id: string, fn: () => Promise<string | { skip: string }>) => {
    update(id, "running");
    try {
      const r = await fn();
      if (typeof r === "string") update(id, "ok", r);
      else update(id, "skip", r.skip);
    } catch (e) {
      update(id, "fail", e instanceof Error ? e.message.split("\n")[0].slice(0, 220) : String(e));
    }
  };
  const must = (cond: boolean, msg: string) => {
    if (!cond) throw new Error(msg);
  };

  if (task.chain_id !== CHAIN_ID) {
    for (const c of VERIFY_CHECKS) update(c.id, "skip", "This check reads Base Sepolia; this task is on another chain.");
    return 0;
  }

  await run("anchor", async () => {
    let res: Response;
    try {
      res = await fetch(opts.deploymentsUrl ?? DEPLOYMENTS_URL, { cache: "no-store", credentials: "omit" });
    } catch {
      return { skip: "Couldn't reach GitHub." };
    }
    if (!res.ok) return { skip: `The public repo isn't reachable (HTTP ${res.status}).` };
    const d = (await res.json()) as {
      escrow?: string;
      verifier?: { address?: string };
      previousEscrows?: { address?: string; replacedAt?: string; verifier?: string }[];
    };
    const current = lc(d.escrow) === lc(escrow);
    // A replaced escrow stays listed, so its tasks remain checkable.
    const prev = (d.previousEscrows ?? []).find((p) => lc(p.address) === lc(escrow));
    must(current || !!prev, `This page reads ${shortAddr(escrow)}, the repo publishes ${shortAddr(d.escrow ?? "none")}.`);
    // The terms check below proves the verifier shown is the one stored on chain.
    const verifier = (!current && prev?.verifier) || d.verifier?.address;
    must(
      !!verifier && lc(task.verifier) === lc(verifier),
      `This task is judged by ${shortAddr(task.verifier)}, not Proof402's verifier ${shortAddr(verifier ?? "none")}: its proofs were never checked by Proof402.`,
    );
    // The task's copy of the verifier is checksummed; the file's may be lower case.
    return current
      ? `Escrow ${shortAddr(escrow)} and verifier ${shortAddr(task.verifier)}, as in deployments/basesepolia.json`
      : `Escrow ${shortAddr(escrow)}, listed in deployments/basesepolia.json as the escrow before ${shortAddr(d.escrow ?? "")}, and verifier ${shortAddr(task.verifier)}`;
  });

  await run("token", async () => {
    const token = await client.readContract({ address: escrow, abi: ESCROW_ABI, functionName: "token" });
    must(lc(token) === CIRCLE_USDC, `The escrow settles in ${shortAddr(token)}, not Circle USDC.`);
    return `${shortAddr(token)} (USDC)`;
  });

  let stored;
  try {
    stored = await client.readContract({ address: escrow, abi: ESCROW_ABI, functionName: "tasks", args: [BigInt(task.task_id)] });
  } catch (e) {
    const why = `Couldn't read the task from the chain: ${e instanceof Error ? e.message.split("\n")[0].slice(0, 160) : e}`;
    for (const c of VERIFY_CHECKS.slice(2)) update(c.id, "fail", why);
    return calls;
  }
  const [policy, policyHash, stateIx, attemptCount] = stored;

  await run("terms", async () => {
    const diffs: string[] = [];
    const cmp = (name: string, chain: string | bigint | number, shown: string | number) => {
      if (lc(String(chain)) !== lc(String(shown))) diffs.push(`${name}: chain ${String(chain)}, shown ${String(shown)}`);
    };
    cmp("chain", policy.chainId, task.chain_id);
    cmp("buyer", policy.buyer, task.buyer);
    cmp("seller", policy.seller, task.seller);
    cmp("verifier", policy.verifier, task.verifier);
    cmp("target", policy.target, task.target);
    cmp("rule", policy.invariantId, task.invariant_id);
    cmp("amount", policy.maxAmount, task.max_amount);
    cmp("deadline", policy.deadline, task.deadline);
    must(diffs.length === 0, diffs.join("; "));
    return "Buyer, seller, verifier, target, rule, amount and deadline all agree";
  });

  await run("hash", async () => {
    const local = viem.keccak256(viem.encodeAbiParameters([POLICY], [policy]));
    must(local === policyHash, `Recomputed ${local.slice(0, 12)}…, chain stores ${policyHash.slice(0, 12)}…`);
    must(lc(local) === lc(task.policy_hash), `Chain and your browser agree on ${local.slice(0, 12)}…, but this page shows ${task.policy_hash.slice(0, 12)}…`);
    return `${local.slice(0, 18)}…`;
  });

  await run("state", async () => {
    const state = STATES[stateIx] ?? `unknown(${stateIx})`;
    must(state === task.state, `Chain says ${state}, page says ${task.state}.`);
    must(attemptCount === task.attempts && attemptCount === attempts.length, `Chain counts ${attemptCount} proofs; page shows ${attempts.length}.`);
    return `${state}, ${attemptCount} proof${attemptCount === 1 ? "" : "s"}`;
  });

  const eventsIn = async (hash: string) => {
    const rc = await client.getTransactionReceipt({ hash: hash as `0x${string}` });
    must(rc.status === "success", "The transaction reverted.");
    const events = rc.logs.flatMap((l) => {
      try {
        return [{ address: lc(l.address), ...viem.decodeEventLog({ abi: ESCROW_ABI, data: l.data, topics: l.topics }) }];
      } catch {
        return [];
      }
    });
    return { rc, events };
  };
  const id = BigInt(task.task_id);

  await run("opened", async () => {
    const { rc, events } = await eventsIn(task.created_tx);
    must(Number(rc.blockNumber) === task.created_block, `Mined in block ${rc.blockNumber}, page says ${task.created_block}.`);
    const ev = events.find((e) => e.address === lc(escrow) && e.eventName === "TaskCreated" && (e.args as { taskId: bigint }).taskId === id);
    must(!!ev, "No TaskCreated event for this task in that transaction.");
    must(lc((ev!.args as { policyHash: string }).policyHash) === lc(policyHash), "The event's terms hash differs from storage.");
    return `Block ${rc.blockNumber.toLocaleString("en-US")}`;
  });

  await run("proofs", async () => {
    if (attempts.length === 0) return { skip: "No proofs submitted yet." };
    for (const a of attempts) {
      const { events } = await eventsIn(a.tx_hash);
      const ev = events.find((e) => {
        if (e.address !== lc(escrow) || e.eventName !== "EvidenceSubmitted") return false;
        const g = e.args as { taskId: bigint; attempt: bigint };
        return g.taskId === id && Number(g.attempt) === a.attempt;
      });
      must(!!ev, `Proof ${a.attempt}: no matching event in its transaction.`);
      const g = ev!.args as { evidenceHash: string; passed: boolean };
      must(lc(g.evidenceHash) === lc(a.evidence_hash), `Proof ${a.attempt}: evidence hash differs.`);
      must(g.passed === a.passed, `Proof ${a.attempt}: chain says ${g.passed ? "verified" : "refused"}, page says ${a.passed ? "verified" : "refused"}.`);
    }
    const ok = attempts.filter((a) => a.passed).length;
    return `${attempts.length} of ${attempts.length} match (${ok} verified, ${attempts.length - ok} refused)`;
  });

  await run("settled", async () => {
    if (task.state === "Open") return { skip: "Not settled yet: the money is still held." };
    must(!!task.terminal_tx, "The page shows no settlement transaction.");
    const { events } = await eventsIn(task.terminal_tx!);
    const token = lc(CIRCLE_USDC);
    const transfer = (to: string, value: bigint) =>
      events.some((e) => {
        if (e.address !== token || e.eventName !== "Transfer") return false;
        const g = e.args as { from: string; to: string; value: bigint };
        return lc(g.from) === lc(escrow) && lc(g.to) === lc(to) && g.value === value;
      });
    if (task.state === "Captured") {
      const ev = events.find((e) => e.address === lc(escrow) && e.eventName === "TaskCaptured" && (e.args as { taskId: bigint }).taskId === id);
      must(!!ev, "No TaskCaptured event in the settlement transaction.");
      const g = ev!.args as { seller: string; payout: bigint; fee: bigint };
      must(lc(g.seller) === lc(policy.seller), "Paid to someone other than the seller in the terms.");
      must(String(g.payout) === task.payout && String(g.fee) === task.fee, `Chain: payout ${g.payout}, fee ${g.fee}; page: ${task.payout}, ${task.fee}.`);
      must(transfer(policy.seller, g.payout), "The token contract shows no matching transfer to the seller.");
      return `${viem.formatUnits(g.payout, 6)} USDC transferred to ${shortAddr(policy.seller)}`;
    }
    const name = task.state === "Reclaimed" ? "TaskReclaimed" : "TaskVoided";
    const ev = events.find((e) => e.address === lc(escrow) && e.eventName === name && (e.args as { taskId: bigint }).taskId === id);
    must(!!ev, `No ${name} event in the settlement transaction.`);
    const g = ev!.args as { buyer: string; amount: bigint };
    must(lc(g.buyer) === lc(policy.buyer) && String(g.amount) === task.refunded, "Refund amount or recipient differs.");
    must(transfer(policy.buyer, g.amount), "The token contract shows no matching refund transfer.");
    return `${viem.formatUnits(g.amount, 6)} USDC returned to ${shortAddr(policy.buyer)}`;
  });

  return calls;
}
