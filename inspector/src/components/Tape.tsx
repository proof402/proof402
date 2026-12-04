import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { ensName } from "../format";
import type { Attempt, Task } from "../types";

/**
 * The settlement tape: one row per recent escrow task on a shared block-time axis.
 * A bar starts where the buyer's funds were held and ends where they left escrow:
 * paid to the seller on a verified proof, or returned to the buyer at the deadline.
 * Rose ticks are proofs the verifier refused (nothing moved). Everything is read
 * from indexed chain events; nothing on this chart is simulated.
 */

export const BLOCK_S = 0.2; // Base Sepolia block interval (measured: 3,399 blocks in 680 s)
const ROWS = 12;
const attemptCache = new Map<string, Attempt[]>();

type Row = { task: Task; end: number; refused: number[] };

export function Tape({ tasks, head, chainId }: { tasks: Task[] | null; head: number; chainId: number }) {
  const recent = useMemo(() => (tasks ?? []).slice().sort((a, b) => b.created_block - a.created_block).slice(0, ROWS), [tasks]);
  const [, bump] = useState(0);

  // Refused-proof blocks, fetched once per task (and again only if its attempt count changes).
  useEffect(() => {
    let alive = true;
    const need = recent.filter((t) => t.attempts > 0 && !attemptCache.has(`${t.task_id}:${t.attempts}`));
    Promise.all(
      need.map((t) =>
        api
          .attempts(chainId, t.task_id)
          .then((r) => attemptCache.set(`${t.task_id}:${t.attempts}`, r.attempts))
          .catch(() => undefined),
      ),
    ).then(() => alive && need.length && bump((n) => n + 1));
    return () => {
      alive = false;
    };
  }, [recent, chainId]);

  if (!tasks) return <TapeFrame span={null}><Skeleton /></TapeFrame>;
  if (!recent.length || !head) {
    return (
      <TapeFrame span={null}>
        <p className="px-5 py-10 text-sm text-zinc-400">No escrow activity indexed yet. The agent loop opens a task every 20 minutes.</p>
      </TapeFrame>
    );
  }

  const start = Math.min(...recent.map((t) => t.created_block));
  const span = Math.max(1, head - start);
  const pad = span * 0.02;
  const x = (b: number) => `${(((b - start + pad) / (span + pad * 2)) * 100).toFixed(3)}%`;
  const rows: Row[] = recent.map((t) => ({
    task: t,
    end: t.terminal_block ?? head,
    refused: (attemptCache.get(`${t.task_id}:${t.attempts}`) ?? []).filter((a) => !a.passed).map((a) => a.block_number),
  }));

  return (
    <TapeFrame span={span}>
      <div className="relative">
        <Gridlines span={span} head={head} x={x} />
        <ol className="relative">
          {rows.map((r, i) => (
            <TapeRow key={r.task.task_id} row={r} x={x} head={head} delay={i * 45} />
          ))}
        </ol>
      </div>
    </TapeFrame>
  );
}

function TapeFrame({ span, children }: { span: number | null; children: React.ReactNode }) {
  return (
    <section aria-labelledby="tape-title" className="overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/50">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 border-b border-zinc-800 px-5 py-4">
        <div>
          <h2 id="tape-title" className="text-[15px] font-semibold text-zinc-50">
            Where the money is
          </h2>
          <p className="mt-0.5 text-[13px] text-zinc-400">
            The latest {ROWS} escrow holds (amounts in USDC){span ? ` over the last ${fmtDur(span * BLOCK_S)}` : ""}, read from chain events.
          </p>
        </div>
        <Legend />
      </header>
      {children}
    </section>
  );
}

function Legend() {
  const items: [string, string][] = [
    ["bg-held", "held in escrow"],
    ["bg-paid", "paid on a verified proof"],
    ["bg-refused", "proof refused"],
    ["bg-returned", "returned to buyer"],
  ];
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-zinc-400">
      {items.map(([c, l]) => (
        <li key={l} className="flex items-center gap-1.5">
          <span className={`h-2 w-2 rounded-full ${c}`} aria-hidden />
          {l}
        </li>
      ))}
    </ul>
  );
}

function Gridlines({ span, head, x }: { span: number; head: number; x: (b: number) => string }) {
  // Hour (or 10-minute) marks counted back from the chain head.
  const secs = span * BLOCK_S;
  const step = secs > 3 * 3600 ? 3600 : secs > 3600 ? 1800 : 600;
  const marks: number[] = [];
  for (let s = step; s < secs; s += step) marks.push(head - s / BLOCK_S);
  return (
    <div aria-hidden className="pointer-events-none absolute inset-y-0 left-5 right-5 sm:left-[17.25rem] sm:right-[11.75rem]">
      {marks.map((b) => (
        <div key={b} className="absolute inset-y-0 border-l border-dashed border-zinc-800" style={{ left: x(b) }}>
          <span className="absolute bottom-1 left-1 whitespace-nowrap text-[10px] text-zinc-600">−{fmtDur(((head - b) * BLOCK_S))}</span>
        </div>
      ))}
      <div className="absolute inset-y-0 border-l border-cyan-500/40" style={{ left: x(head) }}>
        <span className="absolute bottom-1 right-1 whitespace-nowrap text-[10px] text-cyan-400/80">now</span>
      </div>
    </div>
  );
}

function TapeRow({ row, x, head, delay }: { row: Row; x: (b: number) => string; head: number; delay: number }) {
  const t = row.task;
  const open = t.state === "Open";
  const paid = t.state === "Captured";
  const amt = (Number(t.max_amount) / 1e6).toFixed(2);
  const seller = ensName(t.seller) ?? `${t.seller.slice(0, 6)}…${t.seller.slice(-4)}`;
  const dur = fmtDur((row.end - t.created_block) * BLOCK_S);
  const outcome = open
    ? `held ${dur}${row.refused.length ? `, ${row.refused.length} refused` : ""}`
    : paid
      ? `paid ${(Number(t.payout ?? 0) / 1e6).toFixed(3)} in ${dur}`
      : t.state === "Voided"
        ? "cancelled, refunded"
        : `returned after ${dur}`;
  const endColor = open ? "bg-held" : paid ? "bg-paid" : "bg-returned";
  const label = `Task ${t.task_id}: ${amt} USDC for ${seller}, ${outcome}`;

  return (
    <li>
      <a
        href={`#task-${t.task_id}`}
        aria-label={label}
        className="group grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-5 py-2 hover:bg-zinc-800/40 sm:grid-cols-[15rem_1fr_9.5rem]"
      >
        <span className="flex min-w-0 items-baseline gap-2 text-[13px]">
          <span className="text-zinc-500 tabular-nums">#{t.task_id}</span>
          <span className="min-w-0 flex-1 truncate text-zinc-200" title={seller}>{seller}</span>
          <span className="tabular-nums text-zinc-400">{amt}</span>
        </span>
        <span className="relative col-span-2 row-start-2 h-5 sm:col-span-1 sm:row-start-auto">
          <span className="absolute inset-x-0 top-1/2 h-px bg-zinc-800" />
          <span
            className={`tape-bar absolute top-1/2 h-[3px] -translate-y-1/2 rounded-full ${paid ? "bg-gradient-to-r from-held to-paid" : open ? "bg-held" : "bg-gradient-to-r from-held to-returned"}`}
            style={{ left: x(t.created_block), width: `max(6px, calc(${x(row.end)} - ${x(t.created_block)}))`, animationDelay: `${delay}ms` }}
          />
          <span className="absolute top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-held" style={{ left: x(t.created_block) }} />
          {row.refused.map((b, i) => (
            <span key={i} title="proof refused" className="absolute top-1/2 h-3 w-[2px] -translate-x-1/2 -translate-y-1/2 rounded bg-refused" style={{ left: x(b) }} />
          ))}
          <span
            className={`absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-zinc-900 ${endColor} ${open ? "animate-pulse" : ""}`}
            style={{ left: x(open ? head : row.end) }}
          />
        </span>
        <span className={`text-right text-xs ${open ? "text-held" : paid ? "text-paid" : "text-returned"}`}>{outcome}</span>
      </a>
    </li>
  );
}

function Skeleton() {
  return (
    <div className="space-y-3 px-5 py-5" aria-busy>
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="h-4 animate-pulse rounded bg-zinc-800/60" style={{ width: `${90 - i * 7}%` }} />
      ))}
    </div>
  );
}

export function fmtDur(s: number): string {
  if (s < 60) return `${Math.max(1, Math.round(s))} s`;
  if (s < 3600) return `${Math.round(s / 60)} min`;
  if (s < 86400) {
    const h = s / 3600;
    return `${h < 10 ? h.toFixed(1).replace(/\.0$/, "") : Math.round(h)} h`;
  }
  return `${Math.round(s / 86400)} d`;
}
