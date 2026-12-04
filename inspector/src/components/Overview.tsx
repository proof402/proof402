import { useEffect, useState } from "react";
import type { Health, Stats, Task } from "../types";
import { ensName } from "../format";
import { AGENT_SOURCES, useAgents } from "../agents";

const BLOCK_S = 0.2; // Base Sepolia block interval (measured: 3,399 blocks in 680 s), for "≈ n min ago"

type Go = (tab: "x402" | "heist" | "live") => void;

export function Overview({ stats, tasks, health, go }: { stats: Stats | null; tasks: Task[] | null; health: Health | null; go: Go }) {
  return (
    <div className="space-y-6">
      <Hero stats={stats} tasks={tasks} health={health} go={go} />
      <div className="grid gap-6 lg:grid-cols-5">
        <div className="lg:col-span-3">
          <Activity tasks={tasks} health={health} />
        </div>
        <div className="lg:col-span-2">
          <HowItWorks />
        </div>
      </div>
      <Agents />
      <Legs />
    </div>
  );
}

// ---------------------------------------------------------------- hero

function Hero({ stats, tasks, health, go }: { stats: Stats | null; tasks: Task[] | null; health: Health | null; go: Go }) {
  const captured = stats?.by_state?.Captured ?? 0;
  const refused = stats ? Math.max(0, stats.attempts_total - captured) : 0;
  const released = stats ? Number(stats.captures_payout_sum) / 1e6 : 0;
  const lastBlock = Math.max(0, ...(tasks ?? []).map((t) => Math.max(t.created_block, t.terminal_block ?? 0)));
  const ago = health && lastBlock ? (health.latest_block - lastBlock) * BLOCK_S : null;

  return (
    <section className="relative overflow-hidden rounded-2xl border border-zinc-800 bg-gradient-to-b from-zinc-900/80 to-zinc-950 p-6 sm:p-8">
      <div aria-hidden className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-cyan-500/10 blur-3xl" />
      <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-cyan-400">
        <span className="relative flex h-2 w-2">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
        </span>
        live on Base Sepolia{ago !== null ? ` · last settlement activity ≈ ${fmtAgo(ago)}` : ""}
      </p>
      <h2 className="mt-3 max-w-3xl text-3xl font-bold leading-tight tracking-tight text-zinc-50 sm:text-4xl">
        Agents pay only for work the chain can verify.
      </h2>
      <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-zinc-400">
        Proof402 turns an HTTP 402 payment into an escrow hold. The seller is paid the moment its proof verifies
        onchain; if it never does, the buyer gets every cent back. No arbiter and no model in the money path.
      </p>

      <div className="mt-6 flex flex-wrap gap-3">
        <button onClick={() => go("x402")} className="rounded-lg bg-cyan-500 px-4 py-2.5 text-sm font-bold text-black hover:bg-cyan-400">
          ▶ Pay an agent over HTTP 402
        </button>
        <button onClick={() => go("heist")} className="rounded-lg bg-rose-500/15 px-4 py-2.5 text-sm font-bold text-rose-200 ring-1 ring-rose-500/40 hover:bg-rose-500/25">
          ⚡ Try to steal from the escrow
        </button>
        <button onClick={() => go("live")} className="rounded-lg px-4 py-2.5 text-sm font-semibold text-zinc-300 ring-1 ring-zinc-700 hover:bg-zinc-800">
          Live tasks →
        </button>
      </div>

      <dl className="mt-8 grid grid-cols-2 gap-px overflow-hidden rounded-xl bg-zinc-800/60 ring-1 ring-zinc-800 sm:grid-cols-4">
        <Stat label="paid on a verified proof" value={stats ? String(captured) : "—"} />
        <Stat label="invalid proofs refused" value={stats ? String(refused) : "—"} tone="rose" />
        <Stat label="USDC released on proof" value={stats ? released.toFixed(2) : "—"} tone="emerald" />
        <Stat label="tasks opened by agents" value={stats ? String(stats.tasks_total) : "—"} />
      </dl>
    </section>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: "rose" | "emerald" }) {
  const c = tone === "rose" ? "text-rose-300" : tone === "emerald" ? "text-emerald-300" : "text-zinc-100";
  return (
    <div className="bg-zinc-950/90 px-4 py-3">
      <dd className={`font-mono text-2xl font-semibold tabular-nums ${c}`}>{value}</dd>
      <dt className="mt-0.5 text-[11px] uppercase tracking-wider text-zinc-500">{label}</dt>
    </div>
  );
}

// ---------------------------------------------------------------- activity

type Ev = { block: number; task: Task; kind: "opened" | "captured" | "reclaimed" | "voided" };

function Activity({ tasks, health }: { tasks: Task[] | null; health: Health | null }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 5000);
    return () => clearInterval(t);
  }, []);

  const evs: Ev[] = [];
  for (const t of tasks ?? []) {
    evs.push({ block: t.created_block, task: t, kind: "opened" });
    if (t.terminal_block) evs.push({ block: t.terminal_block, task: t, kind: t.state === "Captured" ? "captured" : t.state === "Voided" ? "voided" : "reclaimed" });
  }
  evs.sort((a, b) => b.block - a.block || (a.kind === "opened" ? 1 : -1));
  const latest = health?.latest_block ?? 0;

  return (
    <section className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-5">
      <div className="flex items-baseline justify-between">
        <h3 className="text-sm font-semibold text-zinc-200">Agent activity</h3>
        <span className="text-[11px] text-zinc-500">a loop of real agents trades every 20 min · indexed from chain events</span>
      </div>
      <ol className="mt-3 divide-y divide-zinc-800/80">
        {tasks === null && <li className="py-3 text-sm text-zinc-500">loading…</li>}
        {evs.slice(0, 9).map((e, i) => (
          <li key={i}>
            <a href={`#task-${e.task.task_id}`} className="flex items-center gap-3 py-2.5 text-sm hover:bg-zinc-800/30">
              <Dot kind={e.kind} />
              <span className="flex-1 truncate text-zinc-300">{describe(e)}</span>
              <span className="shrink-0 font-mono text-[11px] text-zinc-500">{latest ? fmtAgo((latest - e.block) * BLOCK_S) : ""}</span>
            </a>
          </li>
        ))}
      </ol>
    </section>
  );
}

function describe(e: Ev): string {
  const amt = (Number(e.task.max_amount) / 1e6).toFixed(2);
  const who = sellerName(e.task.seller);
  switch (e.kind) {
    case "opened":
      return `#${e.task.task_id} · buyer held ${amt} USDC for ${who}`;
    case "captured":
      return `#${e.task.task_id} · ${who}'s proof verified, paid ${(Number(e.task.payout ?? 0) / 1e6).toFixed(2)} USDC${e.task.attempts > 1 ? ` after ${e.task.attempts - 1} refused` : ""}`;
    case "reclaimed":
      return `#${e.task.task_id} · no valid proof by the deadline, ${amt} USDC back to the buyer${e.task.attempts ? ` (${e.task.attempts} refused)` : ""}`;
    default:
      return `#${e.task.task_id} · cancelled by the buyer, refunded in full`;
  }
}

function sellerName(addr: string): string {
  return ensName(addr) ?? `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

function Dot({ kind }: { kind: Ev["kind"] }) {
  const c = kind === "captured" ? "bg-emerald-400" : kind === "opened" ? "bg-cyan-400" : "bg-zinc-500";
  return <span className={`h-2 w-2 shrink-0 rounded-full ${c}`} />;
}

function fmtAgo(s: number): string {
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

// ---------------------------------------------------------------- how it works

function HowItWorks() {
  const steps = [
    ["402 → hold", "The seller answers 402 with terms. Paying opens an escrow hold with fixed terms, not a transfer. Any stock x402 client can pay."],
    ["proof → paid", "The seller submits evidence. A deterministic verifier replays it in a sandbox; only a passing proof pays the recorded seller, exactly once."],
    ["no proof → refund", "Invalid proofs change nothing. After the deadline the full hold returns to the buyer — no one has to approve it."],
  ];
  return (
    <section className="h-full rounded-2xl border border-zinc-800 bg-zinc-900/40 p-5">
      <h3 className="text-sm font-semibold text-zinc-200">How it works</h3>
      <ol className="mt-3 space-y-4">
        {steps.map(([t, d], i) => (
          <li key={t} className="flex gap-3">
            <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-cyan-500/15 font-mono text-xs font-bold text-cyan-300">
              {i + 1}
            </span>
            <div>
              <p className="font-mono text-sm font-semibold text-zinc-100">{t}</p>
              <p className="mt-0.5 text-[13px] leading-relaxed text-zinc-400">{d}</p>
            </div>
          </li>
        ))}
      </ol>
      <p className="mt-4 border-t border-zinc-800 pt-3 text-[11px] leading-relaxed text-zinc-500">
        These five facts (terms fixed, funds held, invalid fails, valid captures, expiry reclaims) are checked by a Foundry
        suite with invariant fuzzing and proved for the state machine in Lean 4.
      </p>
    </section>
  );
}

// ---------------------------------------------------------------- legs

const LEGS = [
  {
    chain: "Base Sepolia",
    asset: "Circle USDC",
    status: "live · always-on agents",
    tone: "emerald",
    detail: "Escrow, verifier and x402 intake verified on Basescan. Every row on this site comes from here.",
    link: { label: "escrow on Basescan", href: "https://sepolia.basescan.org/address/0xa089f3b41838cb88e9389e4a76ff838d5e1138cf" },
  },
  {
    chain: "Hedera testnet",
    asset: "EVM · HCS books",
    status: "five facts ✓",
    tone: "cyan",
    detail: "Same escrow on chain 296. A settlement agent publishes its books to an HCS topic.",
    link: { label: "capture on HashScan", href: "https://hashscan.io/testnet/transaction/0x245a8178c70e25167fac178745bb7d5fce7c29e836e69065c5de9d54b4a175f7" },
  },
  {
    chain: "Bitcoin signet",
    asset: "sats via Tachi",
    status: "five facts ✓",
    tone: "amber",
    detail: "Under Tachi's 1M-gas cap: an ERC-8004 registry, x402 paid in a test ERC-20 and held for an evaluator who recomputes the work, and sats tasks settled by cooperative VTXO transfer.",
    link: { label: "x402 verdict on Tachi scan", href: "https://signet.tachibtcscan.com/tx/7c4a0f42677ebed1442d4132c21e0f0374fcc7bdc035d1aec2a62e1c005b1997" },
  },
] as const;

// ---------------------------------------------------------------- agents

/** Live: every agent in the ERC-8004 registry, its ENS name, and both directions of the check. */
function Agents() {
  const { status, agents, error } = useAgents();
  const reg = AGENT_SOURCES.registry.address;
  const ok = (b: boolean) => (b ? <span className="text-emerald-400">✓</span> : <span className="text-rose-400">✗</span>);
  return (
    <section className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold text-zinc-200">Agents, discovered live</h3>
        <p className="text-[11px] text-zinc-500">
          read in your browser just now:{" "}
          <a className="underline decoration-zinc-700 hover:text-zinc-300" href={`https://sepolia.basescan.org/address/${reg}#readContract`} target="_blank" rel="noreferrer">
            ERC-8004 registry
          </a>{" "}
          → registration file → ENS name → Universal Resolver (any ENS name: v1, L2 via CCIP, ENSv2)
        </p>
      </div>
      {status === "loading" && <p className="mt-3 text-xs text-zinc-500">resolving…</p>}
      {status === "error" && <p className="mt-3 text-xs text-rose-300">discovery failed: {error}</p>}
      {status === "ready" && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-zinc-500">
              <tr>
                <th className="py-1 pr-3 font-medium">agent</th>
                <th className="py-1 pr-3 font-medium">ENS name</th>
                <th className="py-1 pr-3 font-medium">resolved on</th>
                <th className="py-1 pr-3 font-medium">registry wallet</th>
                <th className="py-1 pr-3 font-medium" title="the name's addr record equals the registry wallet">name → wallet</th>
                <th className="py-1 pr-3 font-medium" title="ENSIP-25: agent-registration[registry][id] = 1 on the name">ENSIP-25</th>
              </tr>
            </thead>
            <tbody className="font-mono text-zinc-300">
              {agents.map((a) => (
                <tr key={a.agentId} className="border-t border-zinc-800/70">
                  <td className="py-1.5 pr-3 text-zinc-500">#{a.agentId}</td>
                  <td className="py-1.5 pr-3">
                    <a className="text-cyan-300 hover:underline" href={`https://app.ens.domains/${a.name}`} target="_blank" rel="noreferrer">
                      {a.name || "—"}
                    </a>
                  </td>
                  <td className="py-1.5 pr-3 font-sans text-zinc-500">{a.network}</td>
                  <td className="py-1.5 pr-3" title={a.wallet}>{`${a.wallet.slice(0, 8)}…${a.wallet.slice(-6)}`}</td>
                  <td className="py-1.5 pr-3">{ok(!!a.resolved && a.resolved.toLowerCase() === a.wallet.toLowerCase())}</td>
                  <td className="py-1.5 pr-3">{ok(a.ensip25)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-[11px] text-zinc-500">
            A name appears anywhere on this site only when both checks pass; otherwise you see the raw address.
          </p>
        </div>
      )}
    </section>
  );
}

function Legs() {
  return (
    <section>
      <h3 className="mb-3 text-sm font-semibold text-zinc-200">One protocol, three settlement chains</h3>
      <div className="grid gap-3 md:grid-cols-3">
        {LEGS.map((l) => (
          <div key={l.chain} className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-4">
            <div className="flex items-center justify-between">
              <p className="font-semibold text-zinc-100">{l.chain}</p>
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                  l.tone === "emerald" ? "bg-emerald-500/15 text-emerald-300" : l.tone === "amber" ? "bg-amber-500/15 text-amber-300" : "bg-cyan-500/15 text-cyan-300"
                }`}
              >
                {l.status}
              </span>
            </div>
            <p className="mt-0.5 font-mono text-[11px] text-zinc-500">{l.asset}</p>
            <p className="mt-2 text-[13px] leading-relaxed text-zinc-400">{l.detail}</p>
            <a href={l.link.href} target="_blank" rel="noreferrer" className="mt-2 inline-block font-mono text-xs text-cyan-400 hover:underline">
              {l.link.label} ↗
            </a>
          </div>
        ))}
      </div>
    </section>
  );
}
