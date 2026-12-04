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
type Run = { steps: Step[]; at?: string; recorded?: boolean; declined?: string };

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

/**
 * HTTP 402 panel: an agent buys work over x402, and the payment is a
 * Proof402 escrow hold that the seller can only capture by proving the work
 * onchain. `proof402-escrow` is a new payment scheme in the x402 envelope —
 * generic x402 clients read the terms; paying them uses the Proof402 client.
 */
export function X402Panel() {
  const [run, setRun] = useState<Run | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const curl = `curl -i ${ORIGIN}/x402/audit`;

  const go = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setRun(null);
    try {
      const r = await api.x402Demo();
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
          <span className="font-mono">402 Payment Required</span>. The buyer pays by opening a Proof402 escrow hold, not a
          transfer. The seller delivers by submitting its proof onchain; only a verified proof captures the payment. If it
          can't deliver, the buyer reclaims the full hold at the deadline.
        </p>
        <p className="mt-2 text-xs text-zinc-500">
          <span className="font-mono text-zinc-400">proof402-escrow</span> is a new payment scheme built on x402's
          request/response envelope. Any x402 client can read the terms; paying them uses the Proof402 client
          (<span className="font-mono">agents/src/x402.ts</span>) or the button below.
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

        <button
          onClick={go}
          disabled={busy}
          className="mt-4 rounded-lg bg-cyan-500 px-4 py-2 text-sm font-bold text-black hover:bg-cyan-400 disabled:opacity-50"
        >
          {busy ? "buying… (≈10 s, real transactions)" : "▶ run a live purchase on Base Sepolia"}
        </button>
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
            {req.extra?.sellerName} · {req.payTo}
          </dd>
          <dt className="text-zinc-500">escrow</dt>
          <dd className="truncate text-zinc-300">{req.extra?.escrow}</dd>
          <dt className="text-zinc-500">released by</dt>
          <dd className="truncate text-zinc-300">verifier {req.extra?.verifier}</dd>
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
