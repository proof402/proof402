/**
 * The always-on agent economy: real Proof402 traffic on Base Sepolia, forever.
 *
 * Every cycle, the three agents act out all five facts against the live escrow:
 *
 *   reclaim   expired Open tasks owned by the buyer          (fact 5)
 *   target    keep one long-lived Open task as the public heist target
 *   hire      buyer opens a pair: A-task (short deadline), B-task   (facts 1+2)
 *   fail      specialist A submits invalid evidence → refused        (fact 3)
 *   capture   buyer buys B's audit over HTTP 402: the payment is an escrow
 *             hold, B delivers by proving the exploit → paid once  (fact 4)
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
 *
 * With PROOF402_X402_LISTEN set (e.g. "[::]:8402") the process also serves
 * the x402 seller (/x402/audit) and a rate-limited live demo (/x402/demo).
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
import { withSigner } from "./signer-lock";
import { accepts, handleX402, payAndFetch, payWithStockClient } from "./x402";

const AMOUNT = 1_000_000n; // 1.00 USDC per loop task (keeps the 1% capture fee small)
const TARGET_AMOUNT = 5_000_000n; // the public heist target holds 5.00 USDC
const INTERVAL_S = Number(env.PROOF402_LOOP_INTERVAL_S || 1200); // 20 min
const A_DEADLINE_S = Number(env.PROOF402_LOOP_A_DEADLINE_S || 900); // expires before next-but-one cycle
const B_DEADLINE_S = 1800;
const TARGET_DEADLINE_S = 24 * 3600; // the public heist target
const TARGET_MIN_LEFT_S = 6 * 3600; // replace the target when less than this remains
const BUYER_MIN_USDC = 20_000_000n; // recycle B → buyer below this
const GAS_FLOOR = 30_000_000_000_000n; // 0.00003 ETH: skip a wallet's steps below this
const SCAN_BACK = 60n; // how many recent task ids to inspect each cycle

enum State { None, Open, Captured, Reclaimed, Voided }

type TaskRow = { id: bigint; escrow: `0x${string}`; buyer: string; seller: string; deadline: number; state: State };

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

async function recentTasks(c: Ctx, escrow: `0x${string}` = c.dep.escrow, first = BigInt(c.dep.escrowFirstTaskId ?? 1), all = false): Promise<TaskRow[]> {
  const next = (await c.pc.readContract({ address: escrow, abi: escrowAbi, functionName: "nextTaskId" })) as bigint;
  const from = !all && next - first > SCAN_BACK ? next - SCAN_BACK : first;
  const rows: TaskRow[] = [];
  for (let id = from; id < next; id++) {
    const t = (await c.pc.readContract({ address: escrow, abi: escrowAbi, functionName: "tasks", args: [id] })) as any;
    const p = t[0];
    rows.push({ id, escrow, buyer: p.buyer ?? p[2], seller: p.seller ?? p[3], deadline: Number(p.deadline ?? p[8]), state: Number(t[2]) as State });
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
  if (cur >= TARGET_AMOUNT * 2n) return;
  const tx = await c.buyer.writeContract({
    address: c.dep.token.address, abi: erc20Abi, functionName: "approve",
    args: [c.dep.escrow, AMOUNT * 400n], chain: c.chain, account: c.buyer.account!, ...gasCeiling(c.net),
  });
  await c.pc.waitForTransactionReceipt({ hash: tx });
  log(`✓ buyer approved escrow (tx ${shortHash(tx)})`);
}

async function hire(c: Ctx, who: "SPECIALIST_A" | "SPECIALIST_B", deadlineIn: number, label: string, amount = AMOUNT): Promise<bigint> {
  return withSigner("BUYER", () => hireLocked(c, who, deadlineIn, label, amount));
}

async function hireLocked(c: Ctx, who: "SPECIALIST_A" | "SPECIALIST_B", deadlineIn: number, label: string, amount: bigint): Promise<bigint> {
  const h = await resolveSpecialistForHire(c.net, who); // throws on identity disagreement
  const now = Number((await c.pc.getBlock()).timestamp);
  const policy = buildPolicy({
    chainId: c.chain.id,
    buyer: c.addr.buyer,
    seller: h.address,
    verifier: c.dep.verifier.address,
    target: c.dep.factory,
    invariantId: c.dep.verifier.invariantId,
    maxAmount: amount,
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
  log(`✓ ${label} #${id} → ${h.ensName} (${h.ensResolved ? "ENS-resolved" : "config"}) · ${fmt6(amount)} held · +${deadlineIn}s · tx ${shortHash(tx)}`);
  return id;
}

async function submit(c: Ctx, who: "a" | "b", id: bigint, evidence: `0x${string}`): Promise<string> {
  return withSigner(who === "a" ? "SPECIALIST_A" : "SPECIALIST_B", () => submitLocked(c, who, id, evidence));
}

async function submitLocked(c: Ctx, who: "a" | "b", id: bigint, evidence: `0x${string}`): Promise<string> {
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

  // fact 5 — reclaim everything that expired, including the buyer's tasks in escrows this one replaced
  const earlier: TaskRow[] = [];
  for (const p of c.dep.previousEscrows ?? [])
    // A replaced escrow no longer grows, so read all of it: long holds sit far below its newest ids.
    earlier.push(...(await recentTasks(c, p.address, 1n, true)).filter((t) => t.buyer.toLowerCase() === c.addr.buyer.toLowerCase()));
  if (await hasGas(c, "buyer")) {
    for (const t of [...earlier, ...tasks].filter((t) => t.state === State.Open && t.deadline < now)) {
      const tx = await withSigner("BUYER", () => c.buyer.writeContract({
        address: t.escrow, abi: escrowAbi, functionName: "reclaim", chain: c.chain, account: c.buyer.account!,
        args: [t.id], ...gasCeiling(c.net),
      }).then(async (h) => (await c.pc.waitForTransactionReceipt({ hash: h }), h)));
      log(`✓ reclaimed expired #${t.id} — full hold back to the buyer (tx ${shortHash(tx)})`);
    }
  }

  // recycle earnings so the loop funds itself
  const buyerUsdc = await usdc(c, c.addr.buyer);
  if (buyerUsdc < BUYER_MIN_USDC && (await hasGas(c, "b"))) {
    const bBal = await usdc(c, c.addr.b);
    const back = bBal > 1_000_000n ? bBal - 1_000_000n : 0n;
    if (back > 0n) {
      const tx = await withSigner("SPECIALIST_B", () => c.b.writeContract({
        address: c.dep.token.address, abi: stdErc20, functionName: "transfer", chain: c.chain, account: c.b.account!,
        args: [c.addr.buyer, back], ...gasCeiling(c.net),
      }).then(async (h) => (await c.pc.waitForTransactionReceipt({ hash: h }), h)));
      log(`✓ recycled ${fmt6(back)} B → buyer (tx ${shortHash(tx)})`);
    }
  }

  if (!(await hasGas(c, "buyer"))) return;
  if ((await usdc(c, c.addr.buyer)) < TARGET_AMOUNT + AMOUNT * 3n) {
    log(`⚠ buyer has ${fmt6(await usdc(c, c.addr.buyer))} — not enough to open new tasks this cycle`);
    return;
  }
  await withSigner("BUYER", () => ensureAllowance(c));

  // keep a long-lived public heist target
  const target = tasks.find((t) => t.state === State.Open && t.deadline - now > TARGET_MIN_LEFT_S);
  if (!target) await hire(c, "SPECIALIST_B", TARGET_DEADLINE_S, "heist target", TARGET_AMOUNT);

  // a fresh pair: A fails (and later expires), B captures
  const funding = (await c.pc.readContract({ address: c.dep.verifier.address, abi: verifierAbi, functionName: "sandboxFunding" })) as bigint;
  const aTask = await hire(c, "SPECIALIST_A", A_DEADLINE_S, "A-task");

  if (await hasGas(c, "a")) {
    const ev = Math.random() < 0.5 ? invalidWithdrawOnly(funding) : invalidCreditWrongParty(c.addr.a, funding);
    const tx = await submit(c, "a", aTask, ev);
    log(`✓ A's invalid evidence on #${aTask} refused — funds stay held (tx ${shortHash(tx)})`);
  }
  if (!(await hasGas(c, "b"))) return;
  if (X402_LOCAL) {
    // fact 4 over HTTP 402: the buyer pays for B's audit with an escrow hold
    // alternate: stock x402 client (exact → intake) and the native escrow scheme
    const stock = Math.floor(Date.now() / (INTERVAL_S * 1000)) % 2 === 0;
    const steps = stock
      ? await payWithStockClient(net, X402_PUBLIC, { requestUrl: X402_LOCAL })
      : await payAndFetch(net, X402_PUBLIC, { requestUrl: X402_LOCAL });
    const last = steps[steps.length - 1];
    const hold = steps.find((s) => s.step === "hold");
    log(last.status === 200
      ? `✓ x402 (${stock ? "stock client, exact" : "proof402-escrow"}): 402 → hold ${shortHash(hold?.tx ?? "")} → X-PAYMENT → 200; B's proof captured (tx ${shortHash(last.tx ?? "")})`
      : `⚠ x402 purchase ended with ${last.status}: ${JSON.stringify(last.body).slice(0, 160)}`);
  } else {
    const bTask = await hire(c, "SPECIALIST_B", B_DEADLINE_S, "B-task");
    const tx = await submit(c, "b", bTask, exploitEvidence(c.dep.verifier.address, funding));
    const st = Number(await c.pc.readContract({ address: c.dep.escrow, abi: escrowAbi, functionName: "taskState", args: [bTask] }));
    log(st === State.Captured
      ? `✓ B's proof on #${bTask} verified — captured, seller paid exactly once (tx ${shortHash(tx)})`
      : `⚠ B's proof on #${bTask} did not capture (state ${State[st]}) — investigate`);
  }
}

// ------------------------------------------------------------ x402 server

const LISTEN = env.PROOF402_X402_LISTEN || ""; // e.g. "[::]:8402"
const PORT = LISTEN ? Number(LISTEN.split(":").pop()) : 0;
const X402_LOCAL = LISTEN ? `http://127.0.0.1:${PORT}/x402/audit` : "";
const X402_PUBLIC = env.PROOF402_X402_PUBLIC_URL || X402_LOCAL || "http://127.0.0.1:8402/x402/audit";

const demo = { busy: false, last: 0, day: "", n: 0, cooldownMs: 45_000, dailyCap: 60 };

function demoAdmit(): { verdict: string; reason: string; retryAfterSec?: number } | null {
  const now = Date.now();
  const today = new Date().toISOString().slice(0, 10);
  if (demo.day !== today) { demo.day = today; demo.n = 0; }
  if (demo.busy) return { verdict: "busy", reason: "a live purchase is already running — showing a recorded one" };
  if (now - demo.last < demo.cooldownMs)
    return { verdict: "rate_limited", reason: "one live purchase every 45 s — showing a recorded one", retryAfterSec: Math.ceil((demo.cooldownMs - (now - demo.last)) / 1000) };
  if (demo.n >= demo.dailyCap) return { verdict: "daily_cap", reason: `today's ${demo.dailyCap} live purchases are used up — showing a recorded one` };
  demo.busy = true; demo.last = now; demo.n++;
  return null;
}

function serve(net: Network) {
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body, null, 2), { status, headers: { "content-type": "application/json" } });
  Bun.serve({
    hostname: LISTEN.startsWith("[") ? LISTEN.slice(1, LISTEN.lastIndexOf("]")) : LISTEN.split(":")[0] || "0.0.0.0",
    port: PORT,
    idleTimeout: 120,
    async fetch(req) {
      const url = new URL(req.url);
      try {
        if (url.pathname === "/x402/audit") return await handleX402(net, req, X402_PUBLIC);
        if (url.pathname === "/x402/health") return json(200, { ok: true });
        if (url.pathname === "/x402/tachi/btc-risk") {
          // x402 on Tachi (Bitcoin Signet): tUSD payment held for a designated evaluator
          if (!env.PROOF402_TACHI_B_KEY) return json(503, { error: "Tachi seller not configured" });
          const { handleTachiX402 } = await import("./tachi/x402");
          const resource = X402_PUBLIC.replace(/\/x402\/audit$/, "/x402/tachi/btc-risk");
          try {
            return await withSigner("tachi-B", () => handleTachiX402(req, resource));
          } catch (e) {
            return json(402, { x402Version: 1, error: `payment refused: ${e instanceof Error ? e.message.slice(0, 200) : e}` });
          }
        }
        if (url.pathname === "/x402/demo" && req.method === "GET")
          return json(200, { busy: demo.busy, cooldownSec: demo.cooldownMs / 1000, dailyLeft: demo.dailyCap - (demo.day === new Date().toISOString().slice(0, 10) ? demo.n : 0) });
        if (url.pathname === "/x402/demo" && req.method === "POST") {
          const refused = demoAdmit();
          if (refused) return json(429, { ...refused, fallback: true });
          try {
            const native = url.searchParams.get("scheme") === "proof402-escrow";
            const steps = native
              ? await payAndFetch(net, X402_PUBLIC, { requestUrl: X402_LOCAL })
              : await payWithStockClient(net, X402_PUBLIC, { requestUrl: X402_LOCAL });
            log(`✓ x402 live demo (${native ? "proof402-escrow" : "stock client"}): ${steps.map((s) => s.status ?? s.step).join(" → ")}`);
            return json(200, { steps, client: native ? "proof402 client · proof402-escrow" : "x402-fetch (stock) · exact", at: new Date().toISOString() });
          } finally { demo.busy = false; }
        }
        if (url.pathname === "/x402" || url.pathname === "/x402/")
          return json(200, {
            name: "Proof402 x402 seller (b.pay402.base.eth)",
            resource: X402_PUBLIC,
            scheme: "proof402-escrow",
            try: `curl -i ${X402_PUBLIC}`,
            accepts: accepts(net, X402_PUBLIC, true),
            note: "Default 402s list only the standard exact scheme (payTo = Proof402 intake). Send X-PROOF402-SCHEMES: proof402-escrow to also be offered the native escrow scheme.",
          });
        return json(404, { error: "not found" });
      } catch (e) {
        return json(500, { error: e instanceof Error ? e.message.split("\n")[0] : String(e) });
      }
    },
  });
  log(`x402 seller on ${LISTEN} · resource ${X402_PUBLIC}`);
}

async function main() {
  const net = resolveNetwork();
  const once = process.argv[2] === "once";
  const serverOnly = process.argv[2] === "serve";
  if (LISTEN) serve(net);
  if (serverOnly) return;
  log(`proof402 loop on ${net} · every ${INTERVAL_S}s${once ? " (single cycle)" : ""}`);
  for (;;) {
    try {
      await cycle(net);
    } catch (e) {
      log(`✗ cycle failed: ${e instanceof Error ? e.message.split("\n")[0] : e}`);
    }
    if (once) { if (!LISTEN) return; process.exit(0); }
    await new Promise((r) => setTimeout(r, INTERVAL_S * 1000));
  }
}

if (import.meta.main) main();
