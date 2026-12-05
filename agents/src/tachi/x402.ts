/**
 * x402 on Tachi (Bitcoin Signet): an agent buys a BTC risk signal over HTTP 402,
 * pays with a test ERC-20 (EIP-3009, the x402 `exact` payload), and the payment
 * is held for a designated evaluator — ERC-8183-inspired (TachiX402Escrow).
 *
 *   bun run tachi:x402            # setup once (deploy tUSD + escrow, mint), then two live purchases:
 *                                 #   1. honest seller   → evaluator recomputes, completes → seller paid
 *                                 #   2. injected fault  → evaluator recomputes, rejects   → buyer refunded
 *
 * Flow per purchase (all EVM txs on Tachi, gas paid in sats):
 *   discover   buyer scans the Tachi ERC-8004 registry for capability "btc-risk-signal"
 *   identity   a name the registration file claims must check out before any payment: the
 *              registry wallet must be the Tachi account the name lists (ENSIP-28, signed
 *              consent); otherwise the buyer refuses to pay. No name claimed → the account.
 *   402        GET <endpoint> → 402 { accepts: [exact · tachi-signet · tUSD · payTo = escrow] }
 *   pay        buyer signs TransferWithAuthorization; nonce = keccak(escrow, provider, evaluator, expiry, salt)
 *   deliver    seller funds the job with the authorization, commits keccak(body), returns 200 + body
 *   evaluate   evaluator recomputes the signal at the pinned height; body + onchain hash must match
 *              → complete (provider paid, 1% fee) or reject (buyer refunded); both emit Feedback
 *
 * The seller handler is also mounted by the always-on loop (deploy/fly.loop.toml)
 * at /x402/tachi/btc-risk, so the 402 is publicly reachable.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  decodeEventLog,
  decodeFunctionResult,
  encodeAbiParameters,
  keccak256,
  toBytes,
  toHex,
  type Abi,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { schnorr } from "@noble/curves/secp256k1.js";
import { REPO_ROOT } from "../env";
import {
  buyerContext,
  buyerTaprootSigner,
  callData,
  explorerTx,
  mintFreeNote,
  sendEvm,
  specialistB,
  spendable,
  tachiClient,
  tachiMnemonic,
} from "./common";
import { canonical, computeRiskSignal, tipHeight, type RiskSignal } from "./risk-signal";
import { TACHI_CHAIN_ID, checkTachiBinding, type TachiBinding } from "./registry";

const DEP_PATH = join(REPO_ROOT, "deployments", "x402-tachi.json");
const REG_PATH = join(REPO_ROOT, "deployments", "registry-tachi.json");
const ABI = (n: string) => JSON.parse(readFileSync(join(REPO_ROOT, "contracts", "abis", `${n}.json`), "utf8")) as Abi;
const BIN = (n: string) => readFileSync(join(REPO_ROOT, "contracts", "bytecode", `${n}.bin`), "utf8").trim() as Hex;
const usdAbi = ABI("TachiTestUSD");
const escAbi = ABI("TachiX402Escrow");
const regAbi = ABI("TachiAgentRegistry");

export const NETWORK = "tachi-signet";
export const PRICE = 100_000n; // 0.10 tUSD
export const CAPABILITY = "btc-risk-signal";
const EXPIRY_S = 900;
const FEE_BPS = 100;

type Deployment = { chainId: number; token: string; escrow: string; treasury: string; feeBps: number; deployer: string; txs: Record<string, string>; deployedAt: string };
export const loadDeployment = (): Deployment | null => (existsSync(DEP_PATH) ? JSON.parse(readFileSync(DEP_PATH, "utf8")) : null);

const client = tachiClient();
const ZERO = "0x0000000000000000000000000000000000000000";

async function read<T>(to: string, abi: Abi, fn: string, args: unknown[]): Promise<T> {
  const r = await client.evmCall({ to, data: callData(abi, fn, args) });
  if (r.status !== 1 || !r.return_data) throw new Error(`${fn} reverted: ${r.error ?? "no data"}`);
  return decodeFunctionResult({ abi, functionName: fn, data: r.return_data as Hex }) as T;
}

function bSigner() {
  const B = specialistB();
  return {
    publicKey: Buffer.from(secp256k1.getPublicKey(B.privateKey, true)),
    sign: (h: Uint8Array) => Buffer.from(secp256k1.sign(h, B.privateKey)),
    signSchnorr: (h: Uint8Array) => Buffer.from(schnorr.sign(h, B.privateKey)),
  };
}

/** Keep each agent's sats gas tank above `min` with a ledger-native DEPOSIT note (local only: the ledger nonce allocator lives in runtime/). */
async function ensureGas(min = 3_000n) {
  const buyer = buyerContext(tachiMnemonic());
  const B = specialistB();
  for (const [who, xOnly, signer] of [
    ["buyer", buyer.pubKey, buyerTaprootSigner(buyer)],
    ["B", B.pubKey, bSigner()],
  ] as const) {
    const { total } = await spendable(client, xOnly);
    if (total >= min) continue;
    const top = min * 2n - total;
    console.log(`   · ${who} gas ${total} sats — minting a ${top}-sat ledger note`);
    await mintFreeNote(signer as never, xOnly, top, `x402: ${who} gas top-up`);
  }
}

async function setup(): Promise<Deployment> {
  await ensureGas();
  const existing = loadDeployment();
  if (existing) return existing;
  const buyer = buyerContext(tachiMnemonic());
  const usd = await sendEvm(client, buyer, { initCode: BIN("TachiTestUSD") });
  const token = usd.receipt.contract_address as string;
  console.log(`   ✓ TachiTestUSD ${token} · ${usd.link}`);
  const escInit = (BIN("TachiX402Escrow") +
    encodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "uint16" }], [token as Hex, buyer.evmAddress as Hex, FEE_BPS]).slice(2)) as Hex;
  const esc = await sendEvm(client, buyer, { initCode: escInit });
  const escrow = esc.receipt.contract_address as string;
  console.log(`   ✓ TachiX402Escrow ${escrow} · ${esc.link}`);
  const mint = await sendEvm(client, buyer, { to: token, data: callData(usdAbi, "mint", [buyer.evmAddress, 10_000_000n]) });
  console.log(`   ✓ minted 10 tUSD to the buyer · ${mint.link}`);
  const dep: Deployment = {
    chainId: TACHI_CHAIN_ID,
    token,
    escrow,
    treasury: buyer.evmAddress,
    feeBps: FEE_BPS,
    deployer: buyer.evmAddress,
    txs: { token: usd.hash, escrow: esc.hash, mint: mint.hash },
    deployedAt: new Date().toISOString(),
  };
  writeFileSync(DEP_PATH, JSON.stringify(dep, null, 2) + "\n");
  return dep;
}

// ------------------------------------------------------------------ seller --

export function requirements(dep: Deployment, resource: string) {
  return {
    scheme: "exact",
    network: NETWORK,
    maxAmountRequired: PRICE.toString(),
    resource,
    description: "BTC network risk signal (Bitcoin Signet), recomputable from the pinned block window",
    mimeType: "application/json",
    payTo: dep.escrow,
    maxTimeoutSeconds: EXPIRY_S,
    asset: dep.token,
    extra: {
      name: "Tachi Test USD",
      version: "1",
      chainId: TACHI_CHAIN_ID,
      proof402: {
        escrow: dep.escrow,
        provider: specialistB().evmAddress,
        evaluator: "client-designated (any address but the provider)",
        nonce: "keccak256(abi.encode(escrow, provider, evaluator, expiry, salt))",
        expiryMaxSeconds: EXPIRY_S,
        settlement: "evaluator completes → provider paid (1% fee); rejects or expiry → payer refunded",
      },
    },
  };
}

type PaymentPayload = {
  x402Version: 1;
  scheme: "exact";
  network: string;
  payload: {
    signature: Hex;
    authorization: { from: Hex; to: Hex; value: string; validAfter: string; validBefore: string; nonce: Hex };
    terms: { provider: Hex; evaluator: Hex; expiry: string; salt: Hex };
  };
};

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body, null, 2), { status, headers: { "content-type": "application/json", ...headers } });

/**
 * The seller (specialist B). `fault` swaps the computation window by one block
 * while still claiming the pinned height — an injected fault for the demo, so
 * the evaluator's rejection path runs on real transactions.
 */
export async function handleTachiX402(req: Request, resource: string, opts: { allowFault?: boolean } = {}): Promise<Response> {
  const dep = loadDeployment();
  if (!dep) return json(503, { error: "x402 on Tachi not deployed" });
  const header = req.headers.get("x-payment");
  const accepts = [requirements(dep, resource)];
  if (!header) return json(402, { x402Version: 1, error: "X-PAYMENT header is required", accepts });

  let p: PaymentPayload;
  try {
    p = JSON.parse(Buffer.from(header, "base64").toString("utf8"));
  } catch {
    return json(402, { x402Version: 1, error: "malformed X-PAYMENT", accepts });
  }
  const a = p.payload?.authorization;
  const t = p.payload?.terms;
  const B = specialistB();
  if (p.scheme !== "exact" || p.network !== NETWORK || !a || !t) return json(402, { x402Version: 1, error: "unsupported payment", accepts });
  if (a.to.toLowerCase() !== dep.escrow.toLowerCase() || BigInt(a.value) < PRICE) return json(402, { x402Version: 1, error: "payTo/value mismatch", accepts });
  if (t.provider.toLowerCase() !== B.evmAddress.toLowerCase()) return json(402, { x402Version: 1, error: "terms name another provider", accepts });

  const fault = opts.allowFault && req.headers.get("x-demo-fault") === "1";
  const height = (await tipHeight()) - 1;
  const signal: RiskSignal = fault ? { ...(await computeRiskSignal(height - 1)), height } : await computeRiskSignal(height);
  const body = canonical(signal);
  const deliverable = keccak256(toBytes(body));

  const sig = p.payload.signature;
  const r = `0x${sig.slice(2, 66)}` as Hex;
  const s = `0x${sig.slice(66, 130)}` as Hex;
  const v = parseInt(sig.slice(130, 132), 16);
  const fund = await sendEvm(client, B, {
    to: dep.escrow,
    data: callData(escAbi, "fund", [
      { from: a.from, value: BigInt(a.value), validAfter: BigInt(a.validAfter), validBefore: BigInt(a.validBefore), nonce: a.nonce, v, r, s },
      { provider: t.provider, evaluator: t.evaluator, expiry: BigInt(t.expiry), salt: t.salt },
    ]),
  });
  let jobId = 0n;
  for (const log of fund.receipt.logs ?? []) {
    try {
      const d = decodeEventLog({ abi: escAbi, topics: log.topics as [Hex, ...Hex[]], data: log.data as Hex });
      if (d.eventName === "JobFunded") jobId = (d.args as unknown as { jobId: bigint }).jobId;
    } catch {
      /* token events */
    }
  }
  const submit = await sendEvm(client, B, { to: dep.escrow, data: callData(escAbi, "submit", [jobId, deliverable]) });
  const response = { success: true, transaction: fund.hash, network: NETWORK, payer: a.from, jobId: jobId.toString(), submitTx: submit.hash, deliverable };
  return new Response(body, {
    status: 200,
    headers: { "content-type": "application/json", "x-payment-response": Buffer.from(JSON.stringify(response)).toString("base64") },
  });
}

// ------------------------------------------------------------------- buyer --

/** ERC-8004 discovery on Tachi: registered agents whose registration file lists the capability. */
export async function discover(capability = CAPABILITY): Promise<{ agentId: number; wallet: string; name: string; endpoint: string }[]> {
  const reg = JSON.parse(readFileSync(REG_PATH, "utf8")) as { address: string };
  const next = Number(await read<bigint>(reg.address, regAbi, "nextAgentId", []));
  const out = [];
  for (let id = 1; id < next; id++) {
    const uri = await read<string>(reg.address, regAbi, "tokenURI", [BigInt(id)]);
    const file = (await (await fetch(uri)).json()) as { name: string; services?: { name: string; endpoint: string; capabilities?: string[] }[] };
    const svc = file.services?.find((s) => s.capabilities?.includes(capability));
    if (!svc) continue;
    out.push({ agentId: id, wallet: await read<string>(reg.address, regAbi, "getAgentWallet", [BigInt(id)]), name: file.name, endpoint: svc.endpoint });
  }
  return out;
}

export type Step = { step: string; detail: string; status?: number; tx?: string; link?: string; ms: number; data?: unknown };

export async function purchase(endpoint: string, opts: { fault?: boolean; fetcher?: (r: Request) => Promise<Response> } = {}) {
  const dep = loadDeployment()!;
  const buyer = buyerContext(tachiMnemonic());
  const account = privateKeyToAccount(toHex(buyer.privateKey));
  const evaluator = buyer; // the buyer designates itself as evaluator (ERC-8183 allows client = evaluator); it never decides by opinion — it recomputes
  const f = opts.fetcher ?? ((r: Request) => fetch(r));
  const t0 = Date.now();
  const steps: Step[] = [];
  const mark = (s: Omit<Step, "ms">) => steps.push({ ...s, ms: Date.now() - t0 });

  const first = await f(new Request(endpoint));
  const offer = (await first.json()) as { accepts: ReturnType<typeof requirements>[] };
  const req = offer.accepts.find((x) => x.scheme === "exact" && x.network === NETWORK)!;
  mark({ step: "request", detail: `GET → ${first.status}`, status: first.status, data: req });

  const now = Math.floor(Date.now() / 1000);
  const terms = { provider: req.extra.proof402.provider as Hex, evaluator: evaluator.evmAddress as Hex, expiry: BigInt(now + EXPIRY_S), salt: keccak256(toBytes(`${now}:${Math.random()}`)) };
  const nonce = keccak256(
    encodeAbiParameters(
      [{ type: "address" }, { type: "address" }, { type: "address" }, { type: "uint64" }, { type: "bytes32" }],
      [dep.escrow as Hex, terms.provider, terms.evaluator, terms.expiry, terms.salt],
    ),
  );
  const authorization = { from: account.address, to: dep.escrow as Hex, value: BigInt(req.maxAmountRequired), validAfter: 0n, validBefore: BigInt(now + 600), nonce };
  const signature = await account.signTypedData({
    domain: { name: req.extra.name, version: req.extra.version, chainId: TACHI_CHAIN_ID, verifyingContract: dep.token as Hex },
    types: {
      TransferWithAuthorization: [
        { name: "from", type: "address" },
        { name: "to", type: "address" },
        { name: "value", type: "uint256" },
        { name: "validAfter", type: "uint256" },
        { name: "validBefore", type: "uint256" },
        { name: "nonce", type: "bytes32" },
      ],
    },
    primaryType: "TransferWithAuthorization",
    message: authorization,
  });
  const payment: PaymentPayload = {
    x402Version: 1,
    scheme: "exact",
    network: NETWORK,
    payload: {
      signature,
      authorization: { ...authorization, value: authorization.value.toString(), validAfter: "0", validBefore: authorization.validBefore.toString() },
      terms: { ...terms, expiry: terms.expiry.toString() },
    },
  };
  const headers: Record<string, string> = { "x-payment": Buffer.from(JSON.stringify(payment)).toString("base64") };
  if (opts.fault) headers["x-demo-fault"] = "1";
  const second = await f(new Request(endpoint, { headers }));
  const bodyText = await second.text();
  const resp = JSON.parse(Buffer.from(second.headers.get("x-payment-response") ?? "", "base64").toString() || "{}") as {
    jobId: string;
    transaction: string;
    submitTx: string;
    deliverable: Hex;
  };
  mark({ step: "pay", detail: `X-PAYMENT → ${second.status} · job #${resp.jobId} funded`, status: second.status, tx: resp.transaction, link: explorerTx(resp.transaction) });
  mark({ step: "deliver", detail: `provider committed keccak(body) ${resp.deliverable?.slice(0, 12)}…`, tx: resp.submitTx, link: explorerTx(resp.submitTx), data: JSON.parse(bodyText) });

  // evaluator: recompute at the pinned height; the body and the onchain commitment must both match
  const got = JSON.parse(bodyText) as RiskSignal;
  const expected = canonical(await computeRiskSignal(got.height));
  const onchain = await read<Hex>(dep.escrow, escAbi, "jobDeliverable", [BigInt(resp.jobId)]);
  const ok = expected === bodyText && onchain === keccak256(toBytes(bodyText));
  const reason = keccak256(toBytes(ok ? `recomputed:${got.height}` : `mismatch:${got.height}`));
  const verdict = await sendEvm(client, evaluator, { to: dep.escrow, data: callData(escAbi, ok ? "complete" : "reject", [BigInt(resp.jobId), reason]) });
  mark({
    step: ok ? "complete" : "reject",
    detail: ok
      ? `evaluator recomputed the signal at height ${got.height}: match → provider paid ${Number(PRICE * 99n / 100n) / 1e6} tUSD`
      : `evaluator recomputed the signal at height ${got.height}: mismatch → buyer refunded ${Number(PRICE) / 1e6} tUSD`,
    tx: verdict.hash,
    link: verdict.link,
  });
  return { ok, jobId: resp.jobId, steps, signal: got };
}

// -------------------------------------------------------------------- demo --

async function main() {
  console.log(`\n== x402 ON TACHI (Bitcoin Signet) ==`);
  const dep = await setup();
  console.log(`   token ${dep.token} · escrow ${dep.escrow}`);

  const found = await discover();
  if (!found.length) throw new Error(`no registered agent offers "${CAPABILITY}" — publish the registration file first`);
  const seller = found[0];
  console.log(`   discovered ${seller.name} (Tachi agent #${seller.agentId}, wallet ${seller.wallet}) → ${seller.endpoint}`);

  // Before any payment: a name the seller claims must bind to the same wallet as the registry.
  let identity: TachiBinding | { account: string } = { account: `eip155:${TACHI_CHAIN_ID}:${seller.wallet}` };
  if (seller.name.endsWith(".eth")) {
    const binding = await checkTachiBinding(seller.wallet, seller.name);
    if (!binding.ok) throw new Error(`refusing to pay: ${binding.reason}`);
    identity = binding;
    console.log(`   ✓ seller ${seller.wallet} = Tachi registry agent #${binding.agentId} = ${seller.name} (ENSIP-28 on Tachi, consent verified)`);
  } else {
    console.log(`   seller claims no ENS name: identity is the account ${identity.account}`);
  }

  // run the seller in-process so the demo does not depend on the public deployment
  const local = (r: Request) => handleTachiX402(r, seller.endpoint, { allowFault: true });
  const B = specialistB();
  const balance = async (who: string) => Number(await read<bigint>(dep.token, usdAbi, "balanceOf", [who])) / 1e6;
  const buyerEvm = buyerContext(tachiMnemonic()).evmAddress;
  const runs = [];
  for (const fault of [false, true]) {
    const before = { buyer: await balance(buyerEvm), seller: await balance(B.evmAddress) };
    console.log(`\n   ${fault ? "purchase 2 — injected fault (wrong block window, same claimed height)" : "purchase 1 — honest seller"}`);
    const r = await purchase(seller.endpoint, { fault, fetcher: local });
    for (const s of r.steps) console.log(`     +${(s.ms / 1000).toFixed(1)}s ${s.step.padEnd(8)} ${s.detail}${s.link ? `\n                       ${s.link}` : ""}`);
    const after = { buyer: await balance(buyerEvm), seller: await balance(B.evmAddress) };
    console.log(`     tUSD buyer ${before.buyer} → ${after.buyer} · seller ${before.seller} → ${after.seller}`);
    runs.push({ fault, ...r, balances: { before, after } });
  }

  const receipt = {
    schema: "proof402.receipt/1",
    network: { name: "tachi", chain_id: "0x54434849", explorer: "https://signet.tachibtcscan.com" },
    x402: { scheme: "exact", network: NETWORK, asset: dep.token, escrow: dep.escrow, price: PRICE.toString(), deployTxs: dep.txs },
    seller: seller,
    identity,
    runs: runs.map((r) => ({ injectedFault: r.fault, outcome: r.ok ? "completed — provider paid" : "rejected — buyer refunded", jobId: r.jobId, signal: r.signal, steps: r.steps, balances: r.balances })),
    generated_at: new Date().toISOString(),
  };
  const out = join(REPO_ROOT, "receipts", "receipt-tachi-x402.json");
  writeFileSync(out, JSON.stringify(receipt, null, 2) + "\n");
  console.log(`\n   receipt → ${out}`);
  void ZERO;
}

if (import.meta.main) main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
