/**
 * Proof402 — the settlement agent's public books on Hedera.
 *
 * The treasury account settles deterministically — verify a seller's proof,
 * release or refund the held funds — for any two agents that use the public
 * escrow, and accrues the 1% capture fee. This tool keeps its books in the
 * open:
 *
 *   revenue  fees swept from the escrow (denominated in the testnet
 *            MockUSDC settlement token — open faucet, no market value)
 *   costs    HBAR spent on the agent's own operation: settlement gas, fee
 *            sweeps, and the HCS entries that publish the books
 *
 * This is a transparency feature, not a profitability claim: on this
 * testnet leg the settlement token is freely mintable, so fee totals show
 * the accounting works, not that the agent earns.
 *
 * Every entry is written to a Hedera Consensus Service topic (verifiable,
 * timestamped by consensus, viewable on HashScan) and mirrored to a local
 * JSONL. The topic id is stored in runtime/hedera-books.json so later runs
 * append to the same ledger.
 *
 *   PROOF402_NETWORK=hedera bun run hedera:agent status
 *   PROOF402_NETWORK=hedera bun run hedera:agent sweep
 *   PROOF402_NETWORK=hedera bun run hedera:agent ledger "note"
 */

import { readFileSync, writeFileSync, existsSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { formatEther, formatUnits } from "viem";
import { publicClient, walletClient } from "./chain";
import { env, keyOf, addressOf, REPO_ROOT } from "./env";
import escrowAbi from "../../contracts/abis/Proof402Escrow.json";
import { REPO_ROOT as ROOT } from "./env";

const NET = "hedera" as const;
const BOOKS_PATH = join(REPO_ROOT, "runtime", "hedera-books.json");
const LEDGER_PATH = join(REPO_ROOT, "runtime", "hedera-books.jsonl");

type BooksState = { topicId: string | null; entries: number; savedAt: string };

const load = (): BooksState =>
  existsSync(BOOKS_PATH) ? (JSON.parse(readFileSync(BOOKS_PATH, "utf8")) as BooksState) : { topicId: null, entries: 0, savedAt: "" };
const save = (s: BooksState) => writeFileSync(BOOKS_PATH, JSON.stringify(s, null, 2) + "\n");

async function hederaClient() {
  const {
    AccountId, PrivateKey, Client, TopicCreateTransaction, TopicMessageSubmitTransaction,
  } = await import("@hashgraph/sdk");
  const accountId = AccountId.fromString(env.PROOF402_HEDERA_ACCOUNT_ID!);
  const key = PrivateKey.fromStringECDSA(env.PROOF402_HEDERA_PRIVATE_KEY!);
  const client = Client.forTestnet().setOperator(accountId, key);
  // Consensus ops can hang on a slow node; every HCS call below is also raced
  // against a wall-clock deadline so the agent degrades loudly instead of
  // stalling a demo (observed Dec 4: a topic create ran past 120 s).
  client.setRequestTimeout(30_000);
  return { client, AccountId, PrivateKey, TopicCreateTransaction, TopicMessageSubmitTransaction };
}

/** Race any HCS operation against a hard deadline so the CLI never stalls. */
async function withDeadline<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const gate = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([p, gate]);
  } finally {
    clearTimeout(timer);
  }
}

/** Publish one books entry to HCS (and mirror it locally). Returns the tx hash. */
async function publish(kind: "revenue" | "cost" | "note", payload: Record<string, unknown>) {
  const { client, TopicCreateTransaction, TopicMessageSubmitTransaction } = await hederaClient();
  const state = load();
  if (!state.topicId) {
    const resp = await withDeadline(new TopicCreateTransaction()
      .setTopicMemo("Proof402 settlement agent books — revenue & costs")
      .execute(client), 45_000, "topic create");
    const receipt = await withDeadline(resp.getReceipt(client), 45_000, "topic create receipt");
    state.topicId = receipt.topicId!.toString();
    console.log(`   ✓ books topic created: ${state.topicId}`);
  }
  const entry = {
    schema: "proof402.books/1",
    kind,
    at: new Date().toISOString(),
    agent: addressOf("DEPLOYER"),
    ...payload,
  };
  const line = JSON.stringify(entry);
  // Mirror locally FIRST: an HCS outage must never lose a books entry.
  appendFileSync(LEDGER_PATH, line + "\n");
  const submit = await withDeadline(
    new TopicMessageSubmitTransaction().setTopicId(state.topicId).setMessage(line).execute(client),
    45_000,
    "hcs submit",
  );
  const rec = await withDeadline(submit.getReceipt(client), 45_000, "hcs submit receipt");
  state.entries += 1;
  state.savedAt = entry.at;
  save(state);
  console.log(`   ✓ ${kind} entry #${state.entries} → HCS ${state.topicId} (status ${rec.status.toString()})`);
  console.log(`     https://hashscan.io/testnet/topic/${state.topicId}`);
  return state.topicId;
}

/** Escrow fee accumulator + agent HBAR balance, read live from the chain. */
async function books() {
  const pc = publicClient(NET);
  const escrow = (env.PROOF402_HEDERA_ESCROW || JSON.parse(readFileSync(join(ROOT, "deployments", "hedera.json"), "utf8")).escrow) as `0x${string}`;
  const treasury = addressOf("DEPLOYER");
  const accrued = (await pc.readContract({ address: escrow, abi: escrowAbi as never, functionName: "accruedFees" })) as bigint;
  const hbar = await pc.getBalance({ address: treasury });
  return { escrow, treasury, accrued, hbar };
}

async function status() {
  const b = await books();
  console.log(`\n== settlement agent (Hedera) ==`);
  console.log(`   agent account   ${b.treasury}`);
  console.log(`   escrow          ${b.escrow}`);
  console.log(`   fees accrued    ${formatUnits(b.accrued, 6)} USDC  (revenue waiting to be swept)`);
  console.log(`   agent balance   ${formatEther(b.hbar)} HBAR  (operating float)`);
  const state = load();
  console.log(`   books           ${state.topicId ?? "no topic yet"} · ${state.entries} entries`);
  if (state.topicId) console.log(`                   https://hashscan.io/testnet/topic/${state.topicId}`);
}

/** Sweep accrued fees into the agent's account — the revenue event. */
async function sweep() {
  const b = await books();
  if (b.accrued === 0n) {
    console.log("   no fees accrued — nothing to sweep");
    return;
  }
  const wc = walletClient(NET, keyOf("DEPLOYER"));
  const hash = await wc.writeContract({
    address: b.escrow,
    abi: escrowAbi as never,
    functionName: "withdrawFees",
    args: [],
    gas: 480_000n,
  });
  const pc = publicClient(NET);
  const rec = await pc.waitForTransactionReceipt({ hash });
  if (rec.status !== "success") throw new Error(`sweep reverted: ${hash}`);
  console.log(`   ✓ swept ${formatUnits(b.accrued, 6)} USDC — ${hash}`);
  await publish("revenue", {
    source: "escrow fee sweep",
    amount_usdc: formatUnits(b.accrued, 6),
    escrow: b.escrow,
    tx: hash,
    note: "1% settlement fee earned from tasks captured through the public escrow",
  });
}

/** Record an operating cost (gas, HCS fees) into the books. */
async function cost(kind: string, hbarSpent: bigint, note: string) {
  await publish("cost", { kind, hbar_spent: formatEther(hbarSpent), note });
}

const cmd = process.argv[2] ?? "status";
if (cmd === "status") await status();
else if (cmd === "sweep") await sweep();
else if (cmd === "ledger") await cost(process.argv[3] ?? "operating", 0n, process.argv[4] ?? "");
else {
  console.log("usage: hedera:agent [status|sweep|ledger <kind> <note>]");
  process.exit(1);
}
