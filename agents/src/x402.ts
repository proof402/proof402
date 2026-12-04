/**
 * x402 over Proof402: an HTTP 402 resource whose payment is an escrow hold
 * that releases only on a proof the chain verifies.
 *
 * Scheme `proof402-escrow` (x402 v1 envelope):
 *
 *   1. GET /x402/audit                      → 402 + PaymentRequirements
 *   2. buyer approves USDC and calls Proof402Escrow.createTask(policy) with the
 *      terms from `extra` (seller = payTo, amount ≥ maxAmountRequired)
 *   3. GET /x402/audit  X-PAYMENT: base64({x402Version,scheme,network,payload:{taskId}})
 *   4. seller reads the task onchain, checks every term, does the work
 *      (composes the exploit evidence) and submits it to the escrow;
 *      the verifier replays it in a sandbox and the escrow captures
 *   5. 200 + the finding, with X-PAYMENT-RESPONSE carrying the capture tx
 *
 * If the seller cannot deliver, nothing is captured and the buyer reclaims the
 * full hold after the deadline: an x402 payment that cannot be lost to a
 * seller that did not do the work.
 */
import escrowAbi from "../../contracts/abis/Proof402Escrow.json";
import verifierAbi from "../../contracts/abis/VaultExploitVerifier.json";
import { erc20Abi } from "./erc20";
import { addressOf, keyOf } from "./env";
import { chainFor, explorerBase, gasCeiling, publicClient, walletClient, type Network } from "./chain";
import { loadDeployment } from "./deployment";
import { buildPolicy, policyHash, POLICY_VERSION } from "./policy";
import { exploitEvidence } from "./evidence";
import { withSigner } from "./signer-lock";

export const X402_SCHEME = "proof402-escrow";
export const X402_PRICE = 1_000_000n; // 1.00 USDC
const MIN_DEADLINE_S = 300;
const NETWORK_NAME: Partial<Record<Network, string>> = { basesepolia: "base-sepolia", anvil: "anvil" };

export type PaymentRequirements = {
  scheme: string;
  network: string;
  maxAmountRequired: string;
  resource: string;
  description: string;
  mimeType: string;
  payTo: `0x${string}`;
  maxTimeoutSeconds: number;
  asset: `0x${string}`;
  extra: {
    escrow: `0x${string}`;
    chainId: number;
    policyVersion: number;
    verifier: `0x${string}`;
    target: `0x${string}`;
    invariantId: `0x${string}`;
    minDeadlineSeconds: number;
    sellerName: string;
    settlement: string;
  };
};

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64");
const unb64 = (s: string) => JSON.parse(Buffer.from(s, "base64").toString("utf8"));

export function requirements(net: Network, resource: string): PaymentRequirements {
  const dep = loadDeployment(net);
  return {
    scheme: X402_SCHEME,
    network: NETWORK_NAME[net] ?? net,
    maxAmountRequired: X402_PRICE.toString(),
    resource,
    description: "Exploit audit of the ChallengeVault — you pay only if the proof verifies onchain",
    mimeType: "application/json",
    payTo: addressOf("SPECIALIST_B"),
    maxTimeoutSeconds: 600,
    asset: dep.token.address,
    extra: {
      escrow: dep.escrow,
      chainId: chainFor(net).id,
      policyVersion: POLICY_VERSION,
      verifier: dep.verifier.address,
      target: dep.factory,
      invariantId: dep.verifier.invariantId,
      minDeadlineSeconds: MIN_DEADLINE_S,
      sellerName: "b.pay402.base.eth",
      settlement:
        "approve(escrow, amount); escrow.createTask(policy{seller: payTo, verifier, target, invariantId, maxAmount ≥ maxAmountRequired, deadline ≥ now + minDeadlineSeconds}); retry with X-PAYMENT = base64({x402Version:1, scheme, network, payload:{taskId}})",
    },
  };
}

// ------------------------------------------------------------------ seller

type Delivered = { status: number; body: unknown; headers: Record<string, string> };
const delivered = new Map<string, Delivered>(); // taskId → response (idempotent replays)

export async function handleX402(net: Network, req: Request, resource: string): Promise<Response> {
  const reqs = requirements(net, resource);
  const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body, null, 2), { status, headers: { "content-type": "application/json", ...headers } });
  const pay = req.headers.get("x-payment");
  if (!pay) return json(402, { x402Version: 1, error: "X-PAYMENT header is required", accepts: [reqs] });

  let taskId: bigint;
  try {
    const p = unb64(pay);
    if (p.scheme !== X402_SCHEME) throw new Error(`unsupported scheme ${p.scheme}`);
    taskId = BigInt(p.payload.taskId);
  } catch (e) {
    return json(402, { x402Version: 1, error: `malformed X-PAYMENT: ${(e as Error).message}`, accepts: [reqs] });
  }
  const cached = delivered.get(taskId.toString());
  if (cached) return json(cached.status, cached.body, cached.headers);

  return withSigner("SPECIALIST_B", async () => {
    const again = delivered.get(taskId.toString());
    if (again) return json(again.status, again.body, again.headers);

    const pc = publicClient(net);
    const t = (await pc.readContract({ address: reqs.extra.escrow, abi: escrowAbi, functionName: "tasks", args: [taskId] })) as any;
    const p = t[0];
    const state = Number(t[2]);
    const now = Number((await pc.getBlock()).timestamp);
    const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
    const problems: string[] = [];
    if (state !== 1) problems.push(`task #${taskId} is not Open (state ${state})`);
    if (Number(p.chainId) !== reqs.extra.chainId) problems.push("wrong chain");
    if (!eq(p.seller, reqs.payTo)) problems.push(`seller ${p.seller} ≠ payTo ${reqs.payTo}`);
    if (!eq(p.verifier, reqs.extra.verifier)) problems.push("wrong verifier");
    if (!eq(p.target, reqs.extra.target)) problems.push("wrong target");
    if (!eq(p.invariantId, reqs.extra.invariantId)) problems.push("wrong invariant");
    if (BigInt(p.maxAmount) < X402_PRICE) problems.push(`hold ${p.maxAmount} < price ${X402_PRICE}`);
    if (Number(p.deadline) < now + 60) problems.push("deadline too close to deliver");
    if (problems.length) return json(402, { x402Version: 1, error: problems.join("; "), accepts: [reqs] });

    // the work: compose the exploit from the committed terms and prove it onchain
    const dep = loadDeployment(net);
    const funding = (await pc.readContract({ address: dep.verifier.address, abi: verifierAbi, functionName: "sandboxFunding" })) as bigint;
    const evidence = exploitEvidence(p.verifier, funding);
    const wc = walletClient(net, keyOf("SPECIALIST_B"));
    const tx = await wc.writeContract({
      address: reqs.extra.escrow, abi: escrowAbi, functionName: "submitEvidence", chain: wc.chain, account: wc.account!,
      args: [taskId, evidence], ...gasCeiling(net),
    });
    const rc = await pc.waitForTransactionReceipt({ hash: tx });
    const cap = (await pc.getContractEvents({
      address: reqs.extra.escrow, abi: escrowAbi, eventName: "TaskCaptured", args: { taskId },
      fromBlock: rc.blockNumber, toBlock: rc.blockNumber,
    })) as any[];
    if (cap.length === 0) {
      return json(502, { error: "proof did not verify — nothing captured; your hold reclaims at the deadline", submitTx: tx });
    }
    const explorer = explorerBase(net);
    const out: Delivered = {
      status: 200,
      headers: { "x-payment-response": b64({ success: true, transaction: tx, network: reqs.network, payer: p.buyer }) },
      body: {
        finding: {
          title: "ChallengeVault credits the sandbox executor instead of the depositor",
          invariant: reqs.extra.invariantId,
          impact: "an attacker can withdraw funds credited to the executor, breaking the vault's solvency invariant",
          reproduction: "depositFor(executor, funding) then withdraw(funding) from the executor context",
        },
        evidence,
        verdict: "verified onchain by the VaultExploitVerifier sandbox replay",
        settlement: {
          taskId: taskId.toString(),
          captureTx: tx,
          explorer: `${explorer}/tx/${tx}`,
          payout: cap[0].args.payout?.toString(),
          fee: cap[0].args.fee?.toString(),
          seller: reqs.payTo,
        },
      },
    };
    delivered.set(taskId.toString(), out);
    return json(out.status, out.body, out.headers);
  });
}

// ------------------------------------------------------------------ buyer

export type Step = { step: string; detail: string; status?: number; headers?: Record<string, string>; body?: unknown; tx?: string; ms: number };

/** Pay for an x402 resource with a Proof402 escrow hold; returns the full transcript. */
export async function payAndFetch(net: Network, url: string, opts: { requestUrl?: string } = {}): Promise<Step[]> {
  const fetchUrl = opts.requestUrl ?? url;
  const steps: Step[] = [];
  const t0 = Date.now();
  const at = () => Date.now() - t0;

  const r1 = await fetch(fetchUrl);
  const body1 = (await r1.json()) as { accepts: PaymentRequirements[] };
  steps.push({ step: "request", detail: `GET ${url}`, status: r1.status, body: body1, ms: at() });
  if (r1.status !== 402) throw new Error(`expected 402, got ${r1.status}`);
  const req = body1.accepts.find((a) => a.scheme === X402_SCHEME);
  if (!req) throw new Error("server does not accept proof402-escrow");

  const pc = publicClient(net);
  const wc = walletClient(net, keyOf("BUYER"));
  const buyer = addressOf("BUYER");
  const amount = BigInt(req.maxAmountRequired);

  const { taskId, tx } = await withSigner("BUYER", async () => {
    const allowance = (await pc.readContract({ address: req.asset, abi: erc20Abi, functionName: "allowance", args: [buyer, req.extra.escrow] })) as bigint;
    if (allowance < amount) {
      const a = await wc.writeContract({ address: req.asset, abi: erc20Abi, functionName: "approve", args: [req.extra.escrow, amount * 500n], chain: wc.chain, account: wc.account!, ...gasCeiling(net) });
      await pc.waitForTransactionReceipt({ hash: a });
    }
    const now = Number((await pc.getBlock()).timestamp);
    const policy = buildPolicy({
      chainId: req.extra.chainId, buyer, seller: req.payTo, verifier: req.extra.verifier, target: req.extra.target,
      invariantId: req.extra.invariantId, maxAmount: amount, deadline: now + Math.max(req.extra.minDeadlineSeconds, 600),
      salt: BigInt(Date.now()) * 1000n + BigInt(Math.floor(Math.random() * 1000)),
    });
    const id = (await pc.readContract({ address: req.extra.escrow, abi: escrowAbi, functionName: "nextTaskId" })) as bigint;
    const h = await wc.writeContract({
      address: req.extra.escrow, abi: escrowAbi, functionName: "createTask", chain: wc.chain, account: wc.account!,
      args: [[policy.version, BigInt(policy.chainId), policy.buyer, policy.seller, policy.verifier, policy.target,
        policy.invariantId, policy.maxAmount, BigInt(policy.deadline), policy.salt]],
      ...gasCeiling(net),
    });
    await pc.waitForTransactionReceipt({ hash: h });
    const stored = (await pc.readContract({ address: req.extra.escrow, abi: escrowAbi, functionName: "tasks", args: [id] })) as any;
    if (stored[1] !== policyHash(policy)) throw new Error("policy hash mismatch");
    return { taskId: id, tx: h };
  });
  steps.push({ step: "hold", detail: `escrow hold #${taskId}: ${Number(amount) / 1e6} USDC, seller ${req.payTo}, released only on a verified proof`, tx, ms: at() });

  const header = b64({ x402Version: 1, scheme: X402_SCHEME, network: req.network, payload: { taskId: taskId.toString() } });
  const r2 = await fetch(fetchUrl, { headers: { "X-PAYMENT": header } });
  const body2 = await r2.json();
  const pr = r2.headers.get("x-payment-response");
  steps.push({
    step: "retry",
    detail: `GET ${url} with X-PAYMENT`,
    status: r2.status,
    headers: { "X-PAYMENT": header, ...(pr ? { "X-PAYMENT-RESPONSE": pr } : {}) },
    body: body2,
    tx: pr ? unb64(pr).transaction : undefined,
    ms: at(),
  });
  return steps;
}
