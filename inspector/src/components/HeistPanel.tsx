import { usdc } from "../format";
import { useEffect, useState } from "react";
import { api } from "../api";
import type { Task } from "../types";

type HeistStatus = { escrowBalance: string; attacker: string; armed?: boolean; dailyLeft?: number };
type HeistResult = {
  ok: boolean;
  taskId: number;
  verdict: string;
  reason: string;
  txHash?: string;
  explorerUrl?: string;
  balanceBefore: string;
  balanceAfter: string;
  refusalMs: number;
  attacker: string;
  note: string;
  /** true when this is a saved real run shown because the live endpoint declined */
  recorded?: boolean;
  recordedAt?: string;
  /** why the live endpoint declined (rate limit, daily cap, gas floor) */
  declined?: string;
};

/**
 * The heist panel: one number, one button, one verdict.
 *
 * Anyone can try to steal from the escrow — submitEvidence is permissionless
 * by design — and the chain refuses in front of them. The point the panel
 * makes is the one logs can't: the balance visibly does not move.
 */
export function HeistPanel({ tasks, chainId, escrow, verifier }: { tasks: Task[] | null; chainId: number; escrow?: string; verifier?: string }) {
  const [status, setStatus] = useState<HeistStatus | null>(null);
  const [result, setResult] = useState<HeistResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<HeistResult[]>([]);

  useEffect(() => {
    let alive = true;
    api
      .heistStatus()
      .then((s) => alive && setStatus(s))
      .catch((e) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, []);

  // The server attacks only open tasks on the current escrow, before their deadline, that
  // Proof402's verifier judges (anyone can open one naming another verifier). Of those,
  // the one with the most time left.
  const same = (a: string | undefined, b?: string) => !b || a?.toLowerCase() === b.toLowerCase();
  const now = Date.now() / 1000;
  const openTasks = (tasks ?? []).filter(
    (t) => t.state === "Open" && Number(t.deadline) > now + 60 && same(t.escrow, escrow) && same(t.verifier, verifier),
  );
  const target = openTasks.reduce<Task | null>((best, t) => (!best || Number(t.deadline) > Number(best.deadline) ? t : best), null);

  const steal = async () => {
    if (!target || busy) return;
    setBusy(true);
    setError(null);
    try {
      let r = await api.heist(target.task_id);
      if (r && r.fallback) {
        // The live endpoint declined (rate limit / daily cap / gas floor):
        // show a real, saved run — labeled RECORDED — instead of an error.
        const rec = await api.heistRecorded();
        r = { ...rec, recorded: true, declined: r.reason };
      }
      setResult(r);
      setHistory((h) => [r, ...h].slice(0, 5));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const unchanged = result && result.balanceBefore === result.balanceAfter;

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-6">
        <p className="text-[15px] font-semibold text-zinc-50">Anyone can call this escrow. Try to take the money.</p>
        <div className="mt-3 flex items-end gap-3">
          <span className="text-6xl font-semibold text-held tabular-nums">
            {status?.escrowBalance ?? "—"}
          </span>
          <span className="mb-2 text-sm text-zinc-500">USDC held right now</span>
        </div>

        {target ? (
          <div className="mt-4 rounded-xl bg-zinc-950/60 p-4 ring-1 ring-zinc-800">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <span className="text-sm text-zinc-400">target: task #{target.task_id}</span>
                <span className="ml-3 font-mono text-xs text-zinc-500">
                  {formatUnits(target.max_amount)} USDC held · seller {target.seller.slice(0, 8)}…
                </span>
              </div>
              <Countdown deadline={Number(target.deadline)} />
            </div>
            <button
              onClick={steal}
              disabled={busy}
              className="mt-3 w-full rounded-lg bg-refused px-4 py-3 text-sm font-semibold text-zinc-950 transition hover:brightness-110 disabled:opacity-50"
            >
              {busy ? "Submitting a forged proof…" : "Submit a forged proof"}
            </button>
            <p className="mt-2 text-[11px] leading-relaxed text-zinc-600">
              submits a forged withdrawal from the designated attacker
              {" "}
              <span className="font-mono">{status?.attacker.slice(0, 10)}…</span> — a real
              onchain attempt, visible on the explorer. Even a valid proof
              pays the seller named in the terms, never the caller, so there is no way
              to send someone else's payment to yourself.
            </p>
          </div>
        ) : (
          <p className="mt-4 text-sm text-zinc-500">
            no open task to attack — create one with{" "}
            <code className="font-mono text-zinc-400">bun run buyer create</code>
          </p>
        )}

        {error && (
          <p className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 p-2 text-xs text-rose-300">
            {error}
          </p>
        )}

        {result && (
          <div
            className={`mt-4 rounded-xl p-4 ring-1 ${
              result.verdict === "rejected"
                ? "bg-rose-500/10 ring-rose-500/40"
                : "bg-amber-500/10 ring-amber-500/40"
            }`}
          >
            <div className="flex items-center gap-3">
              <span
                className={`rounded px-2 py-1 text-xs font-semibold capitalize ${
                  result.verdict === "rejected" ? "bg-rose-500 text-zinc-950" : "bg-amber-500 text-zinc-950"
                }`}
              >
                {result.verdict}
              </span>
              {result.recorded && (
                <span className="rounded bg-zinc-800 px-2 py-1 text-xs text-zinc-300">
                  Recorded run, {result.recordedAt?.slice(0, 16).replace("T", " ")} UTC
                </span>
              )}
              {result.refusalMs > 0 && (
                <span className="font-mono text-xs text-zinc-400">
                  refused in {(result.refusalMs / 1000).toFixed(1)}s
                </span>
              )}
            </div>
            {result.declined && (
              <p className="mt-2 text-xs text-zinc-500">live attempt declined: {result.declined}</p>
            )}
            <p className="mt-2 text-sm text-zinc-300">{result.reason}</p>
            <p className="mt-1 font-mono text-sm">
              <span className="text-zinc-500">balance</span> {result.balanceBefore}
              <span className={unchanged ? " text-zinc-500" : " text-rose-400"}> → {result.balanceAfter}</span>
              {unchanged && <span className="ml-2 text-emerald-400">unchanged</span>}
            </p>
            {result.explorerUrl && (
              <a
                href={result.explorerUrl}
                target="_blank"
                rel="noreferrer"
                className="mt-2 inline-block font-mono text-xs text-cyan-400 hover:underline"
              >
                {result.txHash?.slice(0, 18)}… ↗ verify the refusal yourself
              </a>
            )}
          </div>
        )}
      </div>

      {history.length > 1 && (
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
          <p className="text-[13px] font-medium text-zinc-300">Your attempts this session</p>
          <ul className="mt-2 space-y-1 font-mono text-xs text-zinc-400">
            {history.map((h, i) => (
              <li key={i}>
                #{h.taskId} · {h.verdict} · {(h.refusalMs / 1000).toFixed(1)}s ·{" "}
                {h.balanceBefore}→{h.balanceAfter} USDC
                {h.explorerUrl && (
                  <a className="ml-2 text-cyan-500 hover:underline" href={h.explorerUrl} target="_blank" rel="noreferrer">
                    tx ↗
                  </a>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function Countdown({ deadline }: { deadline: number }) {
  const [left, setLeft] = useState(() => deadline - Date.now() / 1000);
  useEffect(() => {
    const t = setInterval(() => setLeft(deadline - Date.now() / 1000), 1000);
    return () => clearInterval(t);
  }, [deadline]);
  if (left <= 0) return <span className="font-mono text-xs text-rose-400">expired</span>;
  const h = Math.floor(left / 3600);
  const m = Math.floor((left % 3600) / 60);
  const s = Math.floor(left % 60);
  return (
    <span className="font-mono text-xs text-zinc-400">
      reclaims in {h > 0 ? `${h}h ` : ""}{m}m {s}s
    </span>
  );
}

function formatUnits(v: string | number): string {
  return usdc(v);
}
