import type { Health, Stats, Task } from "../types";
import type { Tab } from "../App";
import { ensName } from "../format";
import { BLOCK_S, Tape, fmtDur } from "./Tape";

type Go = (tab: Tab) => void;

export function Overview({ stats, tasks, health, go }: { stats: Stats | null; tasks: Task[] | null; health: Health | null; go: Go }) {
  return (
    <div className="space-y-6">
      <Intro go={go} />
      <Kpis stats={stats} tasks={tasks} />
      <Tape tasks={tasks} head={health?.latest_block ?? 0} chainId={health?.chain_id ?? 84532} />
      <div className="grid gap-6 lg:grid-cols-5">
        <div className="lg:col-span-3">
          <Activity tasks={tasks} health={health} />
        </div>
        <div className="lg:col-span-2">
          <HowItWorks />
        </div>
      </div>
      <Chains />
    </div>
  );
}

function Intro({ go }: { go: Go }) {
  return (
    <section className="flex flex-wrap items-end justify-between gap-x-10 gap-y-4">
      <div className="max-w-2xl">
        <h2 className="text-2xl font-semibold leading-tight tracking-tight text-zinc-50 sm:text-[28px]">
          A payment that waits for proof.
        </h2>
        <p className="mt-2 text-[15px] leading-relaxed text-zinc-400">
          An HTTP 402 payment opens an escrow hold instead of a transfer. The seller is paid the moment its proof verifies onchain; if it never does,
          the buyer gets every cent back at the deadline. No arbiter and no model decide where the money goes.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button onClick={() => go("x402")} className="rounded-lg bg-cyan-400 px-4 py-2 text-sm font-semibold text-zinc-950 hover:bg-cyan-300">
          Pay an agent
        </button>
        <button onClick={() => go("heist")} className="rounded-lg px-4 py-2 text-sm font-semibold text-zinc-100 ring-1 ring-zinc-700 hover:bg-zinc-900">
          Try to steal from it
        </button>
      </div>
    </section>
  );
}

function Kpis({ stats, tasks }: { stats: Stats | null; tasks: Task[] | null }) {
  const captured = stats?.by_state?.Captured ?? 0;
  const refused = stats ? Math.max(0, stats.attempts_total - captured) : 0;
  const released = stats ? Number(stats.captures_payout_sum) / 1e6 : 0;
  const returned = (tasks ?? []).filter((t) => t.state !== "Open" && t.state !== "Captured").reduce((n, t) => n + Number(t.refunded ?? t.max_amount), 0) / 1e6;
  const heldNow = (tasks ?? []).filter((t) => t.state === "Open").reduce((n, t) => n + Number(t.max_amount), 0) / 1e6;
  const items: { v: string; l: string; c: string }[] = [
    { v: stats ? heldNow.toFixed(2) : "—", l: "USDC held in escrow now", c: "text-held" },
    { v: stats ? released.toFixed(2) : "—", l: `USDC paid on ${captured} verified proofs`, c: "text-paid" },
    { v: stats ? String(refused) : "—", l: "invalid proofs refused, nothing paid", c: "text-refused" },
    { v: stats ? returned.toFixed(2) : "—", l: "USDC returned to buyers at the deadline", c: "text-returned" },
  ];
  return (
    <dl className="grid grid-cols-2 overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-800 lg:grid-cols-4" style={{ gap: 1 }}>
      {items.map((k) => (
        <div key={k.l} className="bg-zinc-900 px-5 py-4">
          <dd className={`text-[26px] font-semibold leading-none tabular-nums ${k.c}`}>{k.v}</dd>
          <dt className="mt-2 text-[13px] text-zinc-400">{k.l}</dt>
        </div>
      ))}
    </dl>
  );
}

// ---------------------------------------------------------------- activity

type Ev = { block: number; task: Task; kind: "opened" | "captured" | "reclaimed" | "voided" };

function Activity({ tasks, health }: { tasks: Task[] | null; health: Health | null }) {
  const evs: Ev[] = [];
  for (const t of tasks ?? []) {
    evs.push({ block: t.created_block, task: t, kind: "opened" });
    if (t.terminal_block) evs.push({ block: t.terminal_block, task: t, kind: t.state === "Captured" ? "captured" : t.state === "Voided" ? "voided" : "reclaimed" });
  }
  evs.sort((a, b) => b.block - a.block || (a.kind === "opened" ? 1 : -1));
  const latest = health?.latest_block ?? 0;

  return (
    <section className="h-full rounded-2xl border border-zinc-800 bg-zinc-900/50">
      <header className="flex items-baseline justify-between gap-4 border-b border-zinc-800 px-5 py-4">
        <h2 className="text-[15px] font-semibold text-zinc-50">Latest events</h2>
        <a href="#tasks" className="text-[13px] text-cyan-300 hover:underline">
          All tasks
        </a>
      </header>
      <ol className="divide-y divide-zinc-800/70">
        {tasks === null && <li className="px-5 py-4 text-sm text-zinc-500">Loading…</li>}
        {evs.slice(0, 8).map((e) => (
          <li key={`${e.task.task_id}-${e.kind}`}>
            <a href={`#task-${e.task.task_id}`} className="flex items-center gap-3 px-5 py-2.5 text-[13.5px] hover:bg-zinc-800/40">
              <span className={`h-2 w-2 shrink-0 rounded-full ${e.kind === "captured" ? "bg-paid" : e.kind === "opened" ? "bg-held" : "bg-returned"}`} aria-hidden />
              <span className="flex-1 truncate text-zinc-300">{describe(e)}</span>
              <span className="shrink-0 text-xs tabular-nums text-zinc-500">{latest ? ago((latest - e.block) * BLOCK_S) : ""}</span>
            </a>
          </li>
        ))}
      </ol>
    </section>
  );
}

function describe(e: Ev): string {
  const amt = (Number(e.task.max_amount) / 1e6).toFixed(2);
  const who = ensName(e.task.seller) ?? `${e.task.seller.slice(0, 6)}…${e.task.seller.slice(-4)}`;
  const id = `#${e.task.task_id}`;
  switch (e.kind) {
    case "opened":
      return `${id}: buyer held ${amt} USDC for ${who}`;
    case "captured":
      return `${id}: ${who}'s proof verified, paid ${(Number(e.task.payout ?? 0) / 1e6).toFixed(3)} USDC${e.task.attempts > 1 ? ` after ${e.task.attempts - 1} refused` : ""}`;
    case "reclaimed":
      return `${id}: no valid proof by the deadline, ${amt} USDC back to the buyer`;
    default:
      return `${id}: cancelled by the buyer, refunded in full`;
  }
}

const ago = (s: number) => (s < 60 ? "just now" : `${fmtDur(s)} ago`);

// ---------------------------------------------------------------- how it works

function HowItWorks() {
  const steps = [
    ["The payment is held", "The seller answers 402 with fixed terms. Paying opens an escrow hold, not a transfer, and any stock x402 client can do it.", "bg-held"],
    ["A proof releases it", "The seller submits evidence; a deterministic verifier replays it in a sandbox. Only a passing proof pays the recorded seller, exactly once.", "bg-paid"],
    ["No proof, no payment", "Invalid proofs change nothing. After the deadline the whole hold returns to the buyer, and no one has to approve it.", "bg-returned"],
  ];
  return (
    <section className="h-full rounded-2xl border border-zinc-800 bg-zinc-900/50 px-5 py-4">
      <h2 className="text-[15px] font-semibold text-zinc-50">How the money moves</h2>
      <ol className="mt-4 space-y-4">
        {steps.map(([t, d, c]) => (
          <li key={t} className="flex gap-3">
            <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${c}`} aria-hidden />
            <div>
              <p className="text-[14px] font-medium text-zinc-100">{t}</p>
              <p className="mt-0.5 text-[13px] leading-relaxed text-zinc-400">{d}</p>
            </div>
          </li>
        ))}
      </ol>
      <p className="mt-5 border-t border-zinc-800 pt-3 text-xs leading-relaxed text-zinc-500">
        These guarantees are checked by a Foundry suite with invariant fuzzing and proved for the state machine in Lean 4.
      </p>
    </section>
  );
}

// ---------------------------------------------------------------- chains

const CHAINS = [
  {
    chain: "Base Sepolia",
    asset: "Circle USDC",
    status: "Live, always-on agents",
    detail: "Escrow, verifier and x402 intake, verified on Basescan. Every live number on this site comes from here.",
    link: { label: "Escrow on Basescan", href: "https://sepolia.basescan.org/address/0xa089f3b41838cb88e9389e4a76ff838d5e1138cf" },
  },
  {
    chain: "Bitcoin signet via Tachi",
    asset: "Test token and sats",
    status: "All five guarantees shown",
    detail: "Under Tachi's 1M-gas cap: an agent registry, x402 paid into escrow for an evaluator who recomputes the work, and sats tasks settled by VTXO transfer.",
    link: { label: "Verdict on Tachi scan", href: "https://signet.tachibtcscan.com/tx/7c4a0f42677ebed1442d4132c21e0f0374fcc7bdc035d1aec2a62e1c005b1997" },
  },
  {
    chain: "Hedera testnet",
    asset: "EVM, with HCS books",
    status: "All five guarantees shown",
    detail: "The same escrow on chain 296. A settlement agent publishes its books to an HCS topic.",
    link: { label: "Capture on HashScan", href: "https://hashscan.io/testnet/transaction/0x245a8178c70e25167fac178745bb7d5fce7c29e836e69065c5de9d54b4a175f7" },
  },
] as const;

function Chains() {
  return (
    <section>
      <h2 className="mb-3 text-[15px] font-semibold text-zinc-50">One protocol on three chains</h2>
      <div className="grid gap-3 md:grid-cols-3">
        {CHAINS.map((l) => (
          <div key={l.chain} className="flex flex-col rounded-2xl border border-zinc-800 bg-zinc-900/30 px-5 py-4">
            <p className="font-medium text-zinc-100">{l.chain}</p>
            <p className="text-xs text-zinc-500">
              {l.asset}. {l.status}.
            </p>
            <p className="mt-2 flex-1 text-[13px] leading-relaxed text-zinc-400">{l.detail}</p>
            <a href={l.link.href} target="_blank" rel="noreferrer" className="mt-3 text-[13px] text-cyan-300 hover:underline">
              {l.link.label}
            </a>
          </div>
        ))}
      </div>
    </section>
  );
}
