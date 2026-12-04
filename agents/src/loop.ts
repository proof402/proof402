/**
 * The always-on agent economy: real Proof402 traffic on Base Sepolia, forever.
 *
 * Every cycle, the three agents act out all five facts against the live escrow:
 *
 *   reclaim   expired Open tasks owned by the buyer          (fact 5)
 *   target    keep one long-lived Open task as the public heist target
 *   hire      buyer opens a pair: A-task (short deadline), B-task   (facts 1+2)
 *   fail      specialist A submits invalid evidence → refused        (fact 3)
 *   capture   specialist B submits the exploit proof → paid once     (fact 4)
 *   recycle   when the buyer runs low, B returns its earnings (both are our
 *             demo agents; this keeps the loop self-funding on testnet)
 *
 * State is read from the chain every cycle (no manifest), so the loop is safe
 * to restart and never collides with the demo/receipt manifests. Sellers are
 * resolved through the identity pipeline (ERC-8004 + live ENS) each hire; a
 * disagreement aborts that hire.
 *
 *   PROOF402_NETWORK=basesepolia bun run loop          # forever
 *   PROOF402_NETWORK=basesepolia bun run loop once     # a single cycle
 */
import { erc20Abi as stdErc20, formatEther } from "viem";
import escrowAbi from "../../contracts/abis/Proof402Escrow.json";
import verifierAbi from "../../contracts/abis/VaultExploitVerifier.json";
import { addressOf, env, keyOf } from "./env";
import { chainFor, gasCeiling, publicClient, resolveNetwork, walletClient, type Network } from "./chain";
import { loadDeployment } from "./deployment";
import { buildPolicy, policyHash } from "./policy";
import { erc20Abi } from "./erc20";
import { exploitEvidence, invalidCreditWrongParty, invalidWithdrawOnly } from "./evidence";
import { resolveSpecialistForHire } from "./registry8004";
import { fmt6, shortHash } from "./util";

const AMOUNT = 5_000_000n; // 5.00 USDC per task
const INTERVAL_S = Number(env.PROOF402_LOOP_INTERVAL_S || 1200); // 20 min
const A_DEADLINE_S = Number(env.PROOF402_LOOP_A_DEADLINE_S || 900); // expires before next-but-one cycle
const B_DEADLINE_S = 1800;
const TARGET_DEADLINE_S = 24 * 3600; // the public heist target
const TARGET_MIN_LEFT_S = 6 * 3600; // replace the target when less than this remains
const BUYER_MIN_USDC = 20_000_000n; // recycle B → buyer below this
const GAS_FLOOR = 30_000_000_000_000n; // 0.00003 ETH: skip a wallet's steps below this
const SCAN_BACK = 60n; // how many recent task ids to inspect each cycle

enum State { None, Open, Captured, Reclaimed, Voided }

type TaskRow = { id: bigint; buyer: string; seller: string; deadline: number; state: State };

const log = (msg: string) => console.log(`${new Date().toISOString()} ${msg}`);

function ctx(net: Network) {
  const dep = loadDeployment(net);
  return {
    net,
    dep,
    pc: publicClient(net),
    chain: chainFor(net),
    buyer: walletClient(net, keyOf("BUYER")),
    a: walletClient(net, keyOf("SPECIALIST_A")),
    b: walletClient(net, keyOf("SPECIALIST_B")),
    addr: { buyer: addressOf("BUYER"), a: addressOf("SPECIALIST_A"), b: addressOf("SPECIALIST_B") },
  };
}
type Ctx = ReturnType<typeof ctx>;

async function recentTasks(c: Ctx): Promise<TaskRow[]> {
  const next = (await c.pc.readContract({ address: c.dep.escrow, abi: escrowAbi, functionName: "nextTaskId" })) as bigint;
  const from = next > SCAN_BACK ? next - SCAN_BACK : 1n;
  const rows: TaskRow[] = [];
  for (let id = from; id < next; id++) {
    const t = (await c.pc.readContract({ address: c.dep.escrow, abi: escrowAbi, functionName: "tasks", args: [id] })) as any;
    const p = t[0];
    rows.push({ id, buyer: p.buyer ?? p[2], seller: p.seller ?? p[3], deadline: Number(p.deadline ?? p[8]), state: Number(t[2]) as State });
  }
  return rows;
}

async function hasGas(c: Ctx, who: "buyer" | "a" | "b"): Promise<boolean> {
  const bal = await c.pc.getBalance({ address: c.addr[who] });
  if (bal < GAS_FLOOR) log(`⚠ ${who} low on gas (${formatEther(bal)} ETH) — skipping its steps`);
  return bal >= GAS_FLOOR;
}

async function usdc(c: Ctx, who: `0x${string}`): Promise<bigint> {
  return (await c.pc.readContract({ address: c.dep.token.address, abi: erc20Abi, functionName: "balanceOf", args: [who] })) as bigint;
}

async function ensureAllowance(c: Ctx): Promise<void> {
  const cur = (await c.pc.readContract({
    address: c.dep.token.address, abi: erc20Abi, functionName: "allowance", args: [c.addr.buyer, c.dep.escrow],
  })) as bigint;
  if (cur >= AMOUNT * 3n) return;
  const tx = await c.buyer.writeContract({
    address: c.dep.token.address, abi: erc20Abi, functionName: "approve",
    args: [c.dep.escrow, AMOUNT * 400n], chain: c.chain, account: c.buyer.account!, ...gasCeiling(c.net),
  });
  await c.pc.waitForTransactionReceipt({ hash: tx });
  log(`✓ buyer approved escrow (tx ${shortHash(tx)})`);
}

async function hire(c: Ctx, who: "SPECIALIST_A" | "SPECIALIST_B", deadlineIn: number, label: string): Promise<bigint> {
  const h = await resolveSpecialistForHire(c.net, who); // throws on identity disagreement
  const now = Number((await c.pc.getBlock()).timestamp);
  const policy = buildPolicy({
    chainId: c.chain.id,
    buyer: c.addr.buyer,
    seller: h.address,
    verifier: c.dep.verifier.address,
    target: c.dep.factory,
    invariantId: c.dep.verifier.invariantId,
    maxAmount: AMOUNT,
    deadline: now + deadlineIn,
    salt: BigInt(Date.now()) * 1000n + BigInt(Math.floor(Math.random() * 1000)),
  });
  const id = (await c.pc.readContract({ address: c.dep.escrow, abi: escrowAbi, functionName: "nextTaskId" })) as bigint;
  const tx = await c.buyer.writeContract({
    address: c.dep.escrow, abi: escrowAbi, functionName: "createTask", chain: c.chain, account: c.buyer.account!,
    args: [[policy.version, BigInt(policy.chainId), policy.buyer, policy.seller, policy.verifier, policy.target,
      policy.invariantId, policy.maxAmount, BigInt(policy.deadline), policy.salt]],
    ...gasCeiling(c.net),
  });
  await c.pc.waitForTransactionReceipt({ hash: tx });
  const stored = (await c.pc.readContract({ address: c.dep.escrow, abi: escrowAbi, functionName: "tasks", args: [id] })) as any;
  if (stored[1] !== policyHash(policy)) throw new Error(`policy hash mismatch on #${id}`);
  log(`✓ ${label} #${id} → ${h.ensName} (${h.ensResolved ? "ENS-resolved" : "config"}) · ${fmt6(AMOUNT)} held · +${deadlineIn}s · tx ${shortHash(tx)}`);
  return id;
}

async function submit(c: Ctx, who: "a" | "b", id: bigint, evidence: `0x${string}`): Promise<string> {
  const wc = who === "a" ? c.a : c.b;
  const tx = await wc.writeContract({
    address: c.dep.escrow, abi: escrowAbi, functionName: "submitEvidence", chain: c.chain, account: wc.account!,
    args: [id, evidence], ...gasCeiling(c.net),
  });
  await c.pc.waitForTransactionReceipt({ hash: tx });
  return tx;
}

export async function cycle(net: Network): Promise<void> {
  const c = ctx(net);
  const now = Number((await c.pc.getBlock()).timestamp);
  const tasks = (await recentTasks(c)).filter((t) => t.buyer.toLowerCase() === c.addr.buyer.toLowerCase());

  // fact 5 — reclaim everything that expired
  if (await hasGas(c, "buyer")) {
    for (const t of tasks.filter((t) => t.state === State.Open && t.deadline < now)) {
      const tx = await c.buyer.writeContract({
        address: c.dep.escrow, abi: escrowAbi, functionName: "reclaim", chain: c.chain, account: c.buyer.account!,
        args: [t.id], ...gasCeiling(c.net),
      });
      await c.pc.waitForTransactionReceipt({ hash: tx });
      log(`✓ reclaimed expired #${t.id} — full hold back to the buyer (tx ${shortHash(tx)})`);
    }
  }

  // recycle earnings so the loop funds itself
  const buyerUsdc = await usdc(c, c.addr.buyer);
  if (buyerUsdc < BUYER_MIN_USDC && (await hasGas(c, "b"))) {
    const bBal = await usdc(c, c.addr.b);
    const back = bBal > 1_000_000n ? bBal - 1_000_000n : 0n;
    if (back > 0n) {
      const tx = await c.b.writeContract({
        address: c.dep.token.address, abi: stdErc20, functionName: "transfer", chain: c.chain, account: c.b.account!,
        args: [c.addr.buyer, back], ...gasCeiling(c.net),
      });
      await c.pc.waitForTransactionReceipt({ hash: tx });
      log(`✓ recycled ${fmt6(back)} B → buyer (tx ${shortHash(tx)})`);
    }
  }

  if (!(await hasGas(c, "buyer"))) return;
  if ((await usdc(c, c.addr.buyer)) < AMOUNT * 3n) {
    log(`⚠ buyer has ${fmt6(await usdc(c, c.addr.buyer))} — not enough to open new tasks this cycle`);
    return;
  }
  await ensureAllowance(c);

  // keep a long-lived public heist target
  const target = tasks.find((t) => t.state === State.Open && t.deadline - now > TARGET_MIN_LEFT_S);
  if (!target) await hire(c, "SPECIALIST_B", TARGET_DEADLINE_S, "heist target");

  // a fresh pair: A fails (and later expires), B captures
  const funding = (await c.pc.readContract({ address: c.dep.verifier.address, abi: verifierAbi, functionName: "sandboxFunding" })) as bigint;
  const aTask = await hire(c, "SPECIALIST_A", A_DEADLINE_S, "A-task");
  const bTask = await hire(c, "SPECIALIST_B", B_DEADLINE_S, "B-task");

  if (await hasGas(c, "a")) {
    const ev = Math.random() < 0.5 ? invalidWithdrawOnly(funding) : invalidCreditWrongParty(c.addr.a, funding);
    const tx = await submit(c, "a", aTask, ev);
    log(`✓ A's invalid evidence on #${aTask} refused — funds stay held (tx ${shortHash(tx)})`);
  }
  if (await hasGas(c, "b")) {
    const tx = await submit(c, "b", bTask, exploitEvidence(c.dep.verifier.address, funding));
    const st = Number(await c.pc.readContract({ address: c.dep.escrow, abi: escrowAbi, functionName: "taskState", args: [bTask] }));
    log(st === State.Captured
      ? `✓ B's proof on #${bTask} verified — captured, seller paid exactly once (tx ${shortHash(tx)})`
      : `⚠ B's proof on #${bTask} did not capture (state ${State[st]}) — investigate`);
  }
}

async function main() {
  const net = resolveNetwork();
  const once = process.argv[2] === "once";
  log(`proof402 loop on ${net} · every ${INTERVAL_S}s${once ? " (single cycle)" : ""}`);
  for (;;) {
    try {
      await cycle(net);
    } catch (e) {
      log(`✗ cycle failed: ${e instanceof Error ? e.message.split("\n")[0] : e}`);
    }
    if (once) return;
    await new Promise((r) => setTimeout(r, INTERVAL_S * 1000));
  }
}

if (import.meta.main) main();
