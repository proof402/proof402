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
import { Overview } from "./components/Overview";
import { NamePanel } from "./components/NamePanel";
import { useAgents } from "./agents";

type Tab = "overview" | "live" | "sim" | "heist" | "x402" | "name";
const HASH_TABS: Record<string, Tab> = { "#tasks": "live", "#sim": "sim", "#heist": "heist", "#x402": "x402", "#name": "name" };
const tabFromHash = (h: string): Tab => (/^#task-\d+$/.test(h) ? "live" : HASH_TABS[h] || "overview");

export function App() {
  useAgents(); // live ERC-8004 → ENS discovery; re-renders names everywhere when it lands
  const [tab, setTab] = useState<Tab>(() => (typeof window !== "undefined" ? tabFromHash(window.location.hash) : "overview"));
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
      setTab(tabFromHash(window.location.hash));
      setOpenId(fromHash());
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const go = (t: Tab) => {
    setTab(t);
    setOpenId(null);
    history.replaceState(null, "", t === "overview" ? window.location.pathname : t === "live" ? "#tasks" : `#${t}`);
    window.scrollTo({ top: 0 });
  };

  const open = (id: number | null) => {
    setOpenId(id);
    if (id === null) {
      history.replaceState(null, "", "#tasks");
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
      <header className="mb-5 flex flex-wrap items-center gap-3">
        <a href="#" onClick={() => go("overview")} className="flex items-center gap-2.5">
          <img src="/logo.svg" alt="" width={32} height={32} className="h-8 w-8 rounded-lg ring-1 ring-zinc-800" />
          <span className="text-xl font-bold tracking-tight text-zinc-50">
            Proof<span className="text-cyan-400">402</span>
          </span>
        </a>
        <div className="ml-auto flex flex-wrap items-center gap-2 text-xs text-zinc-500">
          {tab !== "sim" && health && (
            <>
              <LiveBadge stale={health.stale} />
              <span className="hidden font-mono sm:inline">Base Sepolia · head {health.latest_block}</span>
            </>
          )}
          {tab === "sim" && <span className="font-mono text-fuchsia-300/70">isolated simulator output — no chain data on this tab</span>}
          <a href="https://github.com/proof402/proof402" target="_blank" rel="noreferrer" className="rounded-md px-2 py-1 font-semibold text-zinc-400 ring-1 ring-zinc-800 hover:text-zinc-200">
            GitHub ↗
          </a>
        </div>
      </header>

      <nav className="mb-5 flex gap-1 overflow-x-auto rounded-xl bg-zinc-900/70 p-1 ring-1 ring-zinc-800">
        <TabButton active={tab === "overview"} onClick={() => go("overview")}>Overview</TabButton>
        <TabButton active={tab === "x402"} onClick={() => go("x402")}>HTTP 402</TabButton>
        <TabButton active={tab === "heist"} onClick={() => go("heist")}>⚡ Try to steal</TabButton>
        <TabButton active={tab === "live"} onClick={() => go("live")}>Live tasks</TabButton>
        <TabButton active={tab === "name"} onClick={() => go("name")}>Name your agent</TabButton>
      </nav>

      {error && (
        <div className="mb-4 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-300">
          indexer unreachable: {error} — start it with <code className="font-mono">cd indexer && go run .</code>
        </div>
      )}

      {tab === "overview" ? (
        <Overview stats={stats} tasks={tasks} health={health} go={go} />
      ) : tab === "sim" ? (
        <SimPanel />
      ) : tab === "heist" ? (
        <HeistPanel tasks={tasks} chainId={chainId} />
      ) : tab === "x402" ? (
        <X402Panel />
      ) : tab === "name" ? (
        <NamePanel />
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
        reorg-aware). Receipts: proof402.receipt/1.{" "}
        <a href="#sim" className="text-zinc-500 underline decoration-zinc-700 hover:text-zinc-300">
          Routing simulation (1,000 labeled tasks, SIMULATED — never mixed with live data)
        </a>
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
