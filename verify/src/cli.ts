/**
 * proof402-verify <task-id>: re-check a Proof402 task against Base Sepolia.
 *
 * Exit status: 0 every check passed (or was skipped), 1 a check failed, 2 usage or network error.
 */
import { VERIFY_CHECKS, verifyTask, type CheckStatus } from "../../inspector/src/verify";
import { DEFAULT_API, fetchTask } from "./api";

const USAGE = `Usage: proof402-verify <task-id> [options]

Re-checks a Proof402 task against Base Sepolia's public RPC: the terms, the terms hash,
every proof's verdict and the token transfer. The Proof402 API supplies the claim to
check, and its answers' signatures are verified too.

Options:
  --api <url>       Proof402 API to read the claim from (default ${DEFAULT_API})
  --rpc <url>       Base Sepolia JSON-RPC endpoint; repeat for fallbacks (default: public endpoints)
  --anchor <url>    where the escrow and verifier addresses are published (default: the repo's deployments file)
  --json            print one JSON object instead of text
  -h, --help        show this help
  -v, --version     show the version`;

const VERSION = "0.1.2";
const CHAIN_ID = 84532;

interface Args {
  taskId: number;
  api: string;
  rpc: string[];
  anchor?: string;
  json: boolean;
}

export function parseArgs(argv: string[]): Args | { exit: number; out: string } {
  const a: Args = { taskId: NaN, api: DEFAULT_API, rpc: [], json: false };
  for (let i = 0; i < argv.length; i++) {
    const v = argv[i];
    const next = () => {
      const n = argv[++i];
      if (n === undefined || n.startsWith("--")) throw new Error(`${v} needs a value`);
      return n;
    };
    try {
      if (v === "-h" || v === "--help") return { exit: 0, out: USAGE };
      if (v === "-v" || v === "--version") return { exit: 0, out: VERSION };
      if (v === "--json") a.json = true;
      else if (v === "--api") a.api = httpUrl(next());
      else if (v === "--rpc") a.rpc.push(httpUrl(next()));
      else if (v === "--anchor") a.anchor = httpUrl(next());
      else if (/^\d+$/.test(v) && Number.isNaN(a.taskId)) a.taskId = Number(v);
      else throw new Error(`unexpected argument: ${v}`);
    } catch (e) {
      return { exit: 2, out: `${(e as Error).message}\n\n${USAGE}` };
    }
  }
  if (!Number.isSafeInteger(a.taskId) || a.taskId < 1) return { exit: 2, out: USAGE };
  return a;
}

function httpUrl(s: string): string {
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new Error(`not a URL: ${s}`);
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error(`not an http(s) URL: ${s}`);
  return u.toString().replace(/\/+$/, "");
}

const MARK: Record<CheckStatus, string> = { pending: " ", running: " ", ok: "✓", fail: "✗", skip: "–" };
const clean = (s: string) => s.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ");

export async function main(argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  if ("exit" in args) {
    (args.exit === 0 ? console.log : console.error)(args.out);
    return args.exit;
  }

  let fetched;
  try {
    fetched = await fetchTask(args.taskId, CHAIN_ID, args.api);
  } catch (e) {
    console.error(`proof402-verify: ${clean((e as Error).message)}`);
    return 2;
  }
  const { task, attempts } = fetched;
  const sigs = [task.signature, attempts.signature];
  const signed = sigs.every((s) => s.secp256k1 && s.mldsa65);

  const results = new Map<string, { status: CheckStatus; detail?: string }>();
  let calls = 0;
  try {
    calls = await verifyTask(task.body, attempts.body.attempts, (id, status, detail) => {
      if (status !== "running") results.set(id, { status, detail });
    }, { rpcUrls: args.rpc, deploymentsUrl: args.anchor });
  } catch (e) {
    console.error(`proof402-verify: ${clean((e as Error).message)}`);
    return 2;
  }

  const checks = VERIFY_CHECKS.map((c) => ({ id: c.id, label: c.label.replace("in your browser", "on this machine"), ...(results.get(c.id) ?? { status: "skip" as CheckStatus, detail: "not run" }) }));
  const failed = checks.filter((c) => c.status === "fail").length;
  const ok = !failed && signed;

  if (args.json) {
    console.log(JSON.stringify({ ok, task: args.taskId, chainId: CHAIN_ID, state: task.body.state, api: args.api, signatures: sigs, checks, rpcCalls: calls }, null, 2));
  } else {
    console.log(`Proof402 task ${args.taskId} on Base Sepolia: ${clean(String(task.body.state))}, as reported by ${args.api}`);
    const sigLine = (name: string, s: (typeof sigs)[number]) =>
      s.error ? `${MARK.fail} ${name}: ${clean(s.error)}` : `${s.secp256k1 && s.mldsa65 ? MARK.ok : MARK.fail} ${name} signed by key ${clean(String(s.keyid ?? "?"))}: secp256k1 ${s.secp256k1 ? "valid" : "INVALID"}, ML-DSA-65 ${s.mldsa65 ? "valid" : "INVALID"}`;
    console.log(sigLine("Task answer", task.signature));
    console.log(sigLine("Proofs answer", attempts.signature));
    for (const c of checks) console.log(`${MARK[c.status]} ${c.label}${c.detail ? `\n    ${clean(c.detail)}` : ""}`);
    const passed = checks.filter((c) => c.status === "ok").length;
    const skipped = checks.filter((c) => c.status === "skip").length;
    console.log(
      failed
        ? `\n${failed} check${failed === 1 ? "" : "s"} failed. The chain does not match what the API reports.`
        : `\n${passed} of ${passed + skipped} chain checks passed${skipped ? ` (${skipped} skipped)` : ""}, from ${calls} reads of Base Sepolia's RPC.${signed ? "" : " The API's signatures did not verify."}`,
    );
  }
  return failed ? 1 : signed ? 0 : 1;
}
