/**
 * x402 over Proof402: an HTTP 402 resource whose payment is an escrow hold
 * that releases only on a proof the chain verifies.
 *
 * Scheme `proof402-escrow` (x402 v1 envelope):
 *
 *   1. GET /x402/audit                      → 402 + PaymentRequirements
 *   2. buyer approves USDC and calls Proof402Escrow.createTask(policy) with the
 *      terms from `extra` (seller = payTo, amount ≥ maxAmountRequired)
 *   3. GET /x402/audit  X-PAYMENT: base64({x402Version,scheme,network,payload:{taskId,signature}})
 *   4. seller reads the task onchain, checks every term, does the work
 *      (composes the exploit evidence) and submits it to the escrow;
 *      the verifier replays it in a sandbox and the escrow captures
 *   5. 200 + the finding, with X-PAYMENT-RESPONSE carrying the capture tx
 *
 * If the seller cannot deliver, nothing is captured and the buyer reclaims the
 * full hold after the deadline: an x402 payment that cannot be lost to a
 * seller that did not do the work.
 *
 * Standard x402 clients: the 402 also offers scheme `exact`, with payTo set to
 * the Proof402X402Intake contract. A stock client signs its usual EIP-3009
 * TransferWithAuthorization; the seller submits it to the intake, which opens
 * the same escrow hold (terms fixed in the contract), then delivers as above.
 * The X-PAYMENT-RESPONSE transaction is the capture: payment completes only
 * when the proof verifies.
 */
import escrowAbi from "../../contracts/abis/Proof402Escrow.json";
import intakeAbi from "../../contracts/abis/Proof402X402Intake.json";
import { parseEventLogs, parseSignature, type Hex } from "viem";
import verifierAbi from "../../contracts/abis/VaultExploitVerifier.json";
import { erc20Abi } from "./erc20";
import { addressOf, keyOf } from "./env";
import { chainFor, explorerBase, gasCeiling, publicClient, walletClient, type Network } from "./chain";
import { loadDeployment } from "./deployment";
import { buildPolicy, policyHash, POLICY_VERSION } from "./policy";
import { exploitEvidence } from "./evidence";
import { withSigner } from "./signer-lock";
import { wrapFetchWithPayment } from "x402-fetch";
import { publicActions } from "viem";

export const X402_SCHEME = "proof402-escrow";
export const X402_PRICE = 100_000n; // 0.10 USDC — within stock x402 clients' default spend cap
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
        "approve(escrow, amount); escrow.createTask(policy{seller: payTo, verifier, target, invariantId, maxAmount ≥ maxAmountRequired, deadline ≥ now + minDeadlineSeconds}); retry with X-PAYMENT = base64({x402Version:1, scheme, network, payload:{taskId, signature}}), where signature is the buyer's EIP-191 signature over 'proof402-x402/v1\\n' + resource + '\\n' + taskId",
    },
  };
}

/** Standard `exact` requirement whose payee is the intake contract (null if not deployed). */
export function exactRequirements(net: Network, resource: string): (Omit<PaymentRequirements, "extra"> & { extra: Record<string, unknown> }) | null {
  const dep = loadDeployment(net);
  const intake = dep.x402Intake;
  if (!intake) return null;
  return {
    scheme: "exact",
    network: NETWORK_NAME[net] ?? net,
    maxAmountRequired: intake.price,
    resource,
    description:
      "Exploit audit of the ChallengeVault. payTo is the Proof402 intake: your payment becomes an escrow hold that pays the seller only if its proof verifies onchain, else refunds you",
    mimeType: "application/json",
    payTo: intake.address,
    maxTimeoutSeconds: 300,
    asset: dep.token.address,
    extra: {
      name: intake.eip712.name,
      version: intake.eip712.version,
      proof402: {
        intake: intake.address,
        escrow: dep.escrow,
        seller: intake.seller,
        verifier: dep.verifier.address,
        holdSeconds: intake.holdSeconds,
        refund: "intake.refund(taskId) after the hold window, callable by anyone",
      },
    },
  };
}

/** Clients opt into the native scheme with this header; stock x402 clients
 *  validate every `accepts` entry and reject unknown schemes, so the default
 *  402 lists only the standard `exact` option. */
export const SCHEMES_HEADER = "x-proof402-schemes";

export function accepts(net: Network, resource: string, native = false) {
  const exact = exactRequirements(net, resource);
  if (!exact) return [requirements(net, resource)];
  return native ? [exact, requirements(net, resource)] : [exact];
}

// ------------------------------------------------------------------ seller

type Delivered = { status: number; body: unknown; headers: Record<string, string>; at: number; pay: string; buyer?: Hex };
const delivered = new Map<string, Delivered>(); // payment → response, for a client that retries

/** How long an `exact` payment's identical X-PAYMENT may fetch the answer again. The
 *  authorization's signature is public once the hold is onchain, so a longer window would
 *  hand the paid answer to anyone reading the chain. */
export const EXACT_REPLAY_MS = 5 * 60_000;
const DELIVERED_TTL_MS = 60 * 60_000;

/** What the buyer of a native task signs (EIP-191) to fetch its answer. The task id is
 *  public, so it alone cannot show who paid; this signature never goes onchain. */
export const nativePaymentMessage = (resource: string, taskId: bigint | string) => `proof402-x402/v1\n${resource}\n${taskId}`;

export async function handleX402(net: Network, req: Request, resource: string): Promise<Response> {
  const reqs = requirements(net, resource);
  const native = (req.headers.get(SCHEMES_HEADER) ?? "").includes(X402_SCHEME);
  const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body, null, 2), { status, headers: { "content-type": "application/json", ...headers } });
  const pay = req.headers.get("x-payment");
  if (!pay) return json(402, { x402Version: 1, error: "X-PAYMENT header is required", accepts: accepts(net, resource, native) });

  let taskId: bigint;
  let exact: { authorization: any; signature: Hex } | null = null;
  let buyerSig: Hex | null = null;
  try {
    const p = unb64(pay);
    if (p.scheme === "exact") {
      exact = p.payload;
      if (!exact?.authorization || !exact?.signature) throw new Error("exact payload needs authorization + signature");
      taskId = 0n;
    } else if (p.scheme === X402_SCHEME) {
      taskId = BigInt(p.payload.taskId);
      buyerSig = p.payload.signature;
      if (typeof buyerSig !== "string" || !/^0x[0-9a-fA-F]+$/.test(buyerSig))
        throw new Error(`${X402_SCHEME} payload needs signature: the task buyer's EIP-191 signature over ${JSON.stringify(nativePaymentMessage(resource, taskId))}`);
    } else throw new Error(`unsupported scheme ${p.scheme}`);
  } catch (e) {
    return json(402, { x402Version: 1, error: `malformed X-PAYMENT: ${(e as Error).message}`, accepts: accepts(net, resource, native) });
  }
  const now0 = Date.now();
  for (const [k, d] of delivered) if (now0 - d.at > DELIVERED_TTL_MS) delivered.delete(k);
  const cacheKey = exact ? `exact:${String(exact.authorization.from).toLowerCase()}:${exact.authorization.nonce}` : taskId.toString();
  const pc = publicClient(net);
  // A delivered answer is served again only to whoever paid for it: the identical exact
  // payment shortly after delivery, or the native task's buyer.
  const replay = async (d: Delivered | undefined): Promise<Response | null> => {
    if (!d) return null;
    if (exact) {
      if (d.pay === pay && Date.now() - d.at <= EXACT_REPLAY_MS) return json(d.status, d.body, d.headers);
      return json(402, { x402Version: 1, error: "this payment has already been used", accepts: accepts(net, resource, native) });
    }
    const ok = d.buyer ? await pc.verifyMessage({ address: d.buyer, message: nativePaymentMessage(resource, taskId), signature: buyerSig! }).catch(() => false) : false;
    if (ok) return json(d.status, d.body, d.headers);
    return json(402, { x402Version: 1, error: "payload.signature is not the task buyer's", accepts: accepts(net, resource, native) });
  };
  const cached = await replay(delivered.get(cacheKey));
  if (cached) return cached;

  return withSigner("SPECIALIST_B", async () => {
    const again = await replay(delivered.get(cacheKey));
    if (again) return again;

    let payer: string | null = null;
    let holdTx: Hex | null = null;
    if (exact) {
      // settle the standard authorization into a Proof402 hold via the intake
      const intake = loadDeployment(net).x402Intake!;
      const a = exact.authorization;
      const bad: string[] = [];
      if (String(a.to).toLowerCase() !== intake.address.toLowerCase()) bad.push(`authorization.to must be the intake ${intake.address}`);
      if (BigInt(a.value) < BigInt(intake.price)) bad.push(`value ${a.value} < price ${intake.price}`);
      if (bad.length) return json(402, { x402Version: 1, error: bad.join("; "), accepts: accepts(net, resource, native) });
      const sig = parseSignature(exact.signature);
      const v = Number(sig.v ?? BigInt(27 + (sig.yParity ?? 0)));
      const wcB = walletClient(net, keyOf("SPECIALIST_B"));
      try {
        holdTx = await wcB.writeContract({
          address: intake.address, abi: intakeAbi, functionName: "hold", chain: wcB.chain, account: wcB.account!,
          args: [a.from, BigInt(a.value), BigInt(a.validAfter), BigInt(a.validBefore), a.nonce, v, sig.r, sig.s],
          ...gasCeiling(net),
        });
      } catch (e) {
        return json(402, { x402Version: 1, error: `authorization rejected: ${(e as Error).message.split("\n")[0]}`, accepts: accepts(net, resource, native) });
      }
      const hr = await pc.waitForTransactionReceipt({ hash: holdTx });
      const held = parseEventLogs({ abi: intakeAbi as any, logs: hr.logs, eventName: "Held" }) as any[];
      if (!held.length) return json(402, { x402Version: 1, error: "hold not opened", accepts: accepts(net, resource, native) });
      taskId = held[0].args.taskId as bigint;
      payer = a.from;
    }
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
    if (!problems.length && buyerSig) {
      const ok = await pc.verifyMessage({ address: p.buyer, message: nativePaymentMessage(resource, taskId), signature: buyerSig }).catch(() => false);
      if (!ok) problems.push("payload.signature is not the task buyer's");
    }
    if (problems.length) return json(402, { x402Version: 1, error: problems.join("; "), accepts: accepts(net, resource, native) });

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
      at: Date.now(),
      pay,
      buyer: exact ? undefined : p.buyer,
      status: 200,
      headers: { "x-payment-response": b64({ success: true, transaction: tx, network: reqs.network, payer: payer ?? p.buyer }) },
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
          scheme: exact ? "exact → Proof402 intake hold" : X402_SCHEME,
          taskId: taskId.toString(),
          ...(holdTx ? { holdTx } : {}),
          captureTx: tx,
          explorer: `${explorer}/tx/${tx}`,
          payout: cap[0].args.payout?.toString(),
          fee: cap[0].args.fee?.toString(),
          seller: reqs.payTo,
        },
      },
    };
    delivered.set(cacheKey, out);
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

  const r1 = await fetch(fetchUrl, { headers: { [SCHEMES_HEADER]: X402_SCHEME } });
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

  // The task id is public: the buyer's signature shows this request comes from whoever paid.
  const signature = await wc.signMessage({ account: wc.account!, message: nativePaymentMessage(req.resource, taskId) });
  const header = b64({ x402Version: 1, scheme: X402_SCHEME, network: req.network, payload: { taskId: taskId.toString(), signature } });
  const r2 = await fetch(fetchUrl, { headers: { "X-PAYMENT": header, [SCHEMES_HEADER]: X402_SCHEME } });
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

/**
 * Pay with Coinbase's stock x402 client (`x402-fetch`, default config) — the
 * standard `exact` scheme, payTo = the Proof402 intake. Nothing here is
 * Proof402-specific except the transcript recorder wrapped around fetch.
 */
export async function payWithStockClient(net: Network, url: string, opts: { requestUrl?: string } = {}): Promise<Step[]> {
  const fetchUrl = opts.requestUrl ?? url;
  const steps: Step[] = [];
  const t0 = Date.now();
  const recording: typeof fetch = (async (input: any, init?: any) => {
    const res = await fetch(fetchUrl, init);
    const body = await res.clone().json().catch(() => null);
    const sent: Record<string, string> = {};
    const h = new Headers(init?.headers);
    if (h.get("x-payment")) sent["X-PAYMENT"] = h.get("x-payment")!;
    const pr = res.headers.get("x-payment-response");
    if (pr) sent["X-PAYMENT-RESPONSE"] = pr;
    if (res.status === 402) {
      steps.push({ step: "request", detail: `GET ${url}`, status: 402, body, ms: Date.now() - t0 });
    } else {
      const holdTx = body?.settlement?.holdTx;
      if (holdTx)
        steps.push({
          step: "hold",
          detail: `x402 exact authorization → Proof402 intake → escrow hold #${body.settlement.taskId}, released only on a verified proof`,
          tx: holdTx,
          ms: Date.now() - t0,
        });
      steps.push({ step: "retry", detail: `GET ${url} with X-PAYMENT (stock x402-fetch)`, status: res.status, headers: sent, body, tx: pr ? unb64(pr).transaction : undefined, ms: Date.now() - t0 });
    }
    return res;
  }) as any;
  const wallet = walletClient(net, keyOf("BUYER")).extend(publicActions);
  const res = await withSigner("BUYER", () => wrapFetchWithPayment(recording, wallet as any)(fetchUrl));
  if (!steps.length) steps.push({ step: "retry", detail: `GET ${url}`, status: res.status, ms: Date.now() - t0 });
  return steps;
}
