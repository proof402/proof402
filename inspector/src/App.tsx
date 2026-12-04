import { useEffect, useMemo, useState } from "react";
import { api } from "./api";
import type { Health, Stats, Task } from "./types";
import { LiveBadge, SimBadge } from "./components/Badges";
import { TaskCard } from "./components/TaskCard";
import { TaskDetail } from "./components/TaskDetail";
import { StatsBar } from "./components/StatsBar";
import { SimPanel } from "./components/SimPanel";
import { HeistPanel } from "./components/HeistPanel";
import { X402Panel } from "./components/X402Panel";

type Tab = "live" | "sim" | "heist" | "x402";
const HASH_TABS: Record<string, Tab> = { "#sim": "sim", "#heist": "heist", "#x402": "x402" };

export function App() {
  const [tab, setTab] = useState<Tab>(() =>
    (typeof window !== "undefined" && HASH_TABS[window.location.hash]) || "live",
  );
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const [compare, setCompare] = useState(false);

  // Deep links: #task-2 opens that task, so a judge can be handed one URL.
  useEffect(() => {
    const fromHash = () => {
      const m = window.location.hash.match(/^#task-(\d+)$/);
      return m ? Number(m[1]) : null;
    };
    const initial = fromHash();
    if (initial !== null) setOpenId(initial);
    const onHash = () => {
      const t = HASH_TABS[window.location.hash];
      if (t) {
        setTab(t);
        setOpenId(null);
        return;
      }
      setTab("live");
      setOpenId(fromHash());
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const open = (id: number | null) => {
    setOpenId(id);
    if (id === null) {
      history.replaceState(null, "", window.location.pathname + window.location.search);
    } else {
      history.replaceState(null, "", `#task-${id}`);
    }
  };

  useEffect(() => {
    let alive = true;
    const poll = async () => {
      try {
        const h = await api.health();
        const t = await api.tasks(h.chain_id);
        const s = await api.stats(h.chain_id);
        if (!alive) return;
        setHealth(h);
        setTasks(t.tasks);
        setStats(s);
        setError(null);
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      }
    };
    poll();
    const timer = setInterval(poll, 4000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  const chainId = health?.chain_id ?? 31337;
  const explorer = useMemo(() => (health && health.chain_id === 84532 ? "https://sepolia.basescan.org" : "http://localhost:8545"), [health]);

  const openTask = tasks?.find((t) => t.task_id === openId) ?? null;
  // comparison view: the two most recent tasks, side by side — same components.
  const pair = useMemo(() => (tasks && tasks.length >= 2 ? tasks.slice(-2) : []), [tasks]);

  return (
    <div className="mx-auto max-w-5xl px-4 py-8">
      <header className="mb-6">
        <h1 className="flex items-center gap-3 text-2xl font-bold tracking-tight text-zinc-50">
          <img src="/logo.svg" alt="" width={36} height={36} className="h-9 w-9 rounded-lg ring-1 ring-zinc-800" />
          <span>
            Proof<span className="text-cyan-400">402</span> <span className="font-normal text-zinc-500">· task inspector</span>
          </span>
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-zinc-400">
          Verification-gated USDC settlement for agent work. x402 defines the payment
          lifecycle — Proof402 defines the evidence required to earn capture.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-zinc-500">
          {/* Chain status belongs to the LIVE tab only. Showing a stale-head
              badge while the reader is in SIMULATED conflates two separate
              data sources. */}
          {tab === "live" && health && (
            <>
              <LiveBadge stale={health.stale} />
              <span className="font-mono">chain {health.chain_id}</span>
              <span className="font-mono">head {health.latest_block}</span>
              <span className="font-mono">verifier {health.verifier_version}</span>
            </>
          )}
          {tab === "sim" && (
            <span className="font-mono text-fuchsia-300/70">
              isolated simulator output — no chain data on this tab
            </span>
          )}
        </div>
      </header>

      <nav className="mb-5 flex gap-1 rounded-xl bg-zinc-900/70 p-1 ring-1 ring-zinc-800">
        <TabButton
          active={tab === "live"}
          onClick={() => {
            setTab("live");
            history.replaceState(null, "", window.location.pathname);
          }}
        >
          LIVE tasks
        </TabButton>
        <TabButton
          active={tab === "sim"}
          onClick={() => {
            setTab("sim");
            setOpenId(null);
            history.replaceState(null, "", "#sim");
          }}
        >
          SIMULATED run
        </TabButton>
        <TabButton
          active={tab === "heist"}
          onClick={() => {
            setTab("heist");
            setOpenId(null);
            history.replaceState(null, "", "#heist");
          }}
        >
          ⚡ try to steal
        </TabButton>
        <TabButton
          active={tab === "x402"}
          onClick={() => {
            setTab("x402");
            setOpenId(null);
            history.replaceState(null, "", "#x402");
          }}
        >
          HTTP 402
        </TabButton>
      </nav>

      {error && (
        <div className="mb-4 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-300">
          indexer unreachable: {error} — start it with <code className="font-mono">cd indexer && go run .</code>
        </div>
      )}

      {tab === "sim" ? (
        <SimPanel />
      ) : tab === "heist" ? (
        <HeistPanel tasks={tasks} chainId={chainId} />
      ) : tab === "x402" ? (
        <X402Panel />
      ) : (
        <>
          {stats && <StatsBar stats={stats} />}

          {tasks && tasks.length >= 2 && !openTask && (
            <div className="mt-4 flex items-center gap-3">
              <button
                onClick={() => setCompare((c) => !c)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold ring-1 ${
                  compare ? "bg-cyan-500/20 text-cyan-200 ring-cyan-500/40" : "bg-zinc-900 text-zinc-300 ring-zinc-700 hover:bg-zinc-800"
                }`}
              >
                {compare ? "hide A/B comparison" : "show A/B comparison — same payment, different outcomes"}
              </button>
              {compare && <LiveBadge stale={!!health?.stale} />}
            </div>
          )}

          {openTask ? (
            <div className="mt-4 space-y-4">
              <BackButton onClick={() => open(null)} />
              <TaskDetail chainId={chainId} task={openTask} explorer={explorer} />
            </div>
          ) : compare && pair.length === 2 ? (
            <div className="mt-4 grid gap-4 lg:grid-cols-2">
              {pair.map((t) => (
                <TaskDetail key={t.task_id} chainId={chainId} task={t} explorer={explorer} />
              ))}
              <p className="text-xs text-zinc-500 lg:col-span-2">
                Same payment shape, different outcomes — because the evidence differed.
              </p>
            </div>
          ) : (
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {tasks === null ? (
                <p className="text-sm text-zinc-500">loading tasks…</p>
              ) : tasks.length === 0 ? (
                <p className="text-sm text-zinc-500">no tasks observed yet — run the demo</p>
              ) : (
                tasks.map((t) => <TaskCard key={t.task_id} task={t} onOpen={open} />)
              )}
            </div>
          )}
        </>
      )}

      <footer className="mt-10 border-t border-zinc-900 pt-4 text-[11px] text-zinc-600">
        Live rows are derived from observed onchain events only (Go indexer, idempotent +
        reorg-aware). The SIMULATED tab reads the Rust simulator's isolated output —
        separate stores, persistent labels, never mixed. Receipts: proof402.receipt/1.
      </footer>
    </div>
  );
}

function TabButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`flex-1 rounded-lg px-4 py-2 text-sm font-semibold transition ${
        active ? "bg-zinc-800 text-zinc-100 ring-1 ring-zinc-700" : "text-zinc-500 hover:text-zinc-300"
      }`}
    >
      {children}
    </button>
  );
}

function BackButton({ onClick }: { onClick: () => void }) {
  return (
    <button onClick={onClick} className="rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-zinc-300 ring-1 ring-zinc-700 hover:bg-zinc-800">
      ← all tasks
    </button>
  );
}
