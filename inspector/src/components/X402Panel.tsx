import { useState } from "react";
import { api } from "../api";

type Step = {
  step: "request" | "hold" | "retry";
  detail: string;
  status?: number;
  headers?: Record<string, string>;
  body?: any;
  tx?: string;
  ms: number;
};
type Run = { steps: Step[]; at?: string; client?: string; recorded?: boolean; declined?: string };

const EXPLORER = "https://sepolia.basescan.org/tx/";
const ORIGIN = typeof window !== "undefined" ? window.location.origin : "https://proof402.isworking.dev";

function decode(h?: string): any {
  if (!h) return null;
  try {
    return JSON.parse(atob(h));
  } catch {
    return null;
  }
}

const STOCK_SNIPPET = `import { wrapFetchWithPayment } from "x402-fetch";
// any viem wallet on Base Sepolia holding ≥ 0.10 USDC — no ETH needed
const res = await wrapFetchWithPayment(fetch, wallet)(
  "${typeof window !== "undefined" ? window.location.origin : "https://proof402.isworking.dev"}/x402/audit");`;

/**
 * HTTP 402 panel. A standard x402 `exact` payment (any stock client) whose
 * payTo is the Proof402 intake contract becomes an escrow hold; the seller is
 * paid only when its proof verifies onchain, otherwise the payer is refunded.
 */
export function X402Panel() {
  const [run, setRun] = useState<Run | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const curl = `curl -i ${ORIGIN}/x402/audit`;

  const go = async (native = false) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setRun(null);
    try {
      const r = await api.x402Demo(native);
      if (r.fallback) {
        const rec = await api.x402Recorded();
        setRun({ ...rec, recorded: true, declined: r.reason });
      } else setRun(r);
    } catch (e) {
      try {
        const rec = await api.x402Recorded();
        setRun({ ...rec, recorded: true, declined: e instanceof Error ? e.message : String(e) });
      } catch {
        setError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-5">
        <h2 className="text-lg font-bold text-zinc-100">Pay an agent over HTTP 402 — only if the work verifies</h2>
        <p className="mt-1 text-sm text-zinc-400">
          The seller agent <span className="font-mono text-zinc-300">b.pay402.base.eth</span> answers{" "}
          <span className="font-mono">402 Payment Required</span> with a standard x402{" "}
          <span className="font-mono">exact</span> offer, so <b className="text-zinc-200">any stock x402 client pays it</b>.
          The difference is <span className="font-mono">payTo</span>: the Proof402 intake contract, which turns the payment
          into an escrow hold. The seller is paid only when its proof verifies onchain; otherwise the payer gets the full
          amount back after 10 minutes.
        </p>
        <pre className="mt-3 overflow-x-auto rounded-lg bg-black/60 p-3 font-mono text-[11px] leading-relaxed text-zinc-300 ring-1 ring-zinc-800">
          {STOCK_SNIPPET}
        </pre>
        <p className="mt-2 text-xs text-zinc-500">
          Verified with Coinbase's <span className="font-mono">x402-fetch</span> at its default settings, from a wallet
          holding no ETH. Agents that want to set the escrow terms themselves can opt into the native{" "}
          <span className="font-mono text-zinc-400">proof402-escrow</span> scheme (send{" "}
          <span className="font-mono">X-PROOF402-SCHEMES: proof402-escrow</span>).
        </p>

        <div className="mt-4 flex items-center gap-2 rounded-lg bg-black/60 p-3 font-mono text-xs text-emerald-300 ring-1 ring-zinc-800">
          <span className="select-all truncate">{curl}</span>
          <button
            onClick={() => {
              navigator.clipboard?.writeText(curl);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
            className="ml-auto shrink-0 rounded bg-zinc-800 px-2 py-1 text-[10px] uppercase tracking-wider text-zinc-300 hover:bg-zinc-700"
          >
            {copied ? "copied" : "copy"}
          </button>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            onClick={() => go(false)}
            disabled={busy}
            className="rounded-lg bg-cyan-500 px-4 py-2 text-sm font-bold text-black hover:bg-cyan-400 disabled:opacity-50"
          >
            {busy ? "buying… (≈6 s, real transactions)" : "▶ live purchase with the stock x402 client"}
          </button>
          <button
            onClick={() => go(true)}
            disabled={busy}
            className="rounded-lg px-3 py-2 text-xs font-semibold text-zinc-300 ring-1 ring-zinc-700 hover:bg-zinc-800 disabled:opacity-50"
          >
            native proof402-escrow scheme
          </button>
        </div>
        {error && <p className="mt-3 text-xs text-rose-300">{error}</p>}
      </div>

      {run && (
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-5">
          <div className="flex flex-wrap items-center gap-2">
            {run.recorded ? (
              <span className="rounded bg-zinc-700 px-2 py-1 text-[10px] font-bold uppercase tracking-widest text-zinc-200">
                recorded run · {run.at?.slice(0, 16).replace("T", " ")} UTC
              </span>
            ) : (
              <span className="rounded bg-emerald-500 px-2 py-1 text-[10px] font-black uppercase tracking-widest text-black">
                live
              </span>
            )}
            {run.client && <span className="font-mono text-xs text-zinc-500">{run.client}</span>}
            <span className="font-mono text-xs text-zinc-400">
              402 → paid → delivered in {((run.steps.at(-1)?.ms ?? 0) / 1000).toFixed(1)} s
            </span>
          </div>
          {run.declined && <p className="mt-2 text-xs text-zinc-500">live purchase declined: {run.declined}</p>}
          <ol className="mt-4 space-y-3">
            {run.steps.map((s, i) => (
              <StepRow key={i} n={i + 1} s={s} />
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

function StepRow({ n, s }: { n: number; s: Step }) {
  const req = s.step === "request" ? s.body?.accepts?.[0] : null;
  const pay = decode(s.headers?.["X-PAYMENT"]);
  const resp = decode(s.headers?.["X-PAYMENT-RESPONSE"]);
  const ok = s.status === 200;
  return (
    <li className="rounded-lg bg-black/40 p-3 ring-1 ring-zinc-800">
      <div className="flex items-center gap-2 text-xs">
        <span className="font-mono text-zinc-500">{n}</span>
        {s.status && (
          <span
            className={`rounded px-1.5 py-0.5 font-mono font-bold ${
              s.status === 402 ? "bg-amber-500/20 text-amber-300" : ok ? "bg-emerald-500/20 text-emerald-300" : "bg-rose-500/20 text-rose-300"
            }`}
          >
            {s.status === 402 ? "402 Payment Required" : ok ? "200 OK" : s.status}
          </span>
        )}
        {s.step === "hold" && (
          <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 font-mono font-bold text-cyan-300">escrow hold</span>
        )}
        <span className="truncate font-mono text-zinc-300">{s.detail}</span>
        <span className="ml-auto font-mono text-zinc-600">+{(s.ms / 1000).toFixed(1)}s</span>
      </div>

      {req && (
        <dl className="mt-2 grid grid-cols-[8rem_1fr] gap-x-3 gap-y-0.5 font-mono text-[11px]">
          <dt className="text-zinc-500">scheme</dt>
          <dd className="text-zinc-300">{req.scheme}</dd>
          <dt className="text-zinc-500">price</dt>
          <dd className="text-zinc-300">{(Number(req.maxAmountRequired) / 1e6).toFixed(2)} USDC (held, not sent)</dd>
          <dt className="text-zinc-500">payTo</dt>
          <dd className="truncate text-zinc-300">
            {req.scheme === "exact" ? "Proof402 intake" : req.extra?.sellerName} · {req.payTo}
          </dd>
          <dt className="text-zinc-500">escrow</dt>
          <dd className="truncate text-zinc-300">{req.extra?.proof402?.escrow ?? req.extra?.escrow}</dd>
          <dt className="text-zinc-500">released by</dt>
          <dd className="truncate text-zinc-300">verifier {req.extra?.proof402?.verifier ?? req.extra?.verifier}</dd>
        </dl>
      )}

      {pay && (
        <p className="mt-2 truncate font-mono text-[11px] text-zinc-400">
          <span className="text-zinc-500">X-PAYMENT</span> {JSON.stringify(pay)}
        </p>
      )}

      {ok && s.body?.finding && (
        <div className="mt-2 text-xs">
          <p className="font-semibold text-emerald-300">{s.body.finding.title}</p>
          <p className="mt-0.5 text-zinc-400">{s.body.verdict}</p>
        </div>
      )}
      {resp && (
        <p className="mt-1 truncate font-mono text-[11px] text-zinc-400">
          <span className="text-zinc-500">X-PAYMENT-RESPONSE</span> {JSON.stringify(resp)}
        </p>
      )}
      {!ok && s.status && s.status !== 402 && s.body?.error && (
        <p className="mt-1 text-xs text-rose-300">{s.body.error}</p>
      )}

      {s.tx && (
        <a
          href={EXPLORER + s.tx}
          target="_blank"
          rel="noreferrer"
          className="mt-2 inline-block font-mono text-xs text-cyan-400 hover:underline"
        >
          {s.tx.slice(0, 18)}… ↗ {s.step === "hold" ? "the hold" : "the capture"}
        </a>
      )}
    </li>
  );
}
