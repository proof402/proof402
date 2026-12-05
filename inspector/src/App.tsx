import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import type { Health, Stats, Task } from "./types";
import { TaskCard } from "./components/TaskCard";
import { STATES, applyFilter, filterQuery, isAddress, readFilter, type TaskFilter } from "./taskFilter";
import { TaskDetail } from "./components/TaskDetail";
import { StatsBar } from "./components/StatsBar";
import { Overview } from "./components/Overview";
import { AgentsPage } from "./components/AgentsPage";
import { useAgents } from "./agents";
import { PageBoundary } from "./components/PageBoundary";
import { ThemePicker } from "./components/ThemePicker";
import { Wordmark } from "./components/Wordmark";
import { fromLegacyHash, isConsoleLink, parse, pathFor, type Route, type Tab } from "./routes";

export type { Tab } from "./routes";

// Heavier, less-visited pages load on demand (the naming page pulls in viem).
const X402Panel = lazy(() => import("./components/X402Panel").then((m) => ({ default: m.X402Panel })));
const HeistPanel = lazy(() => import("./components/HeistPanel").then((m) => ({ default: m.HeistPanel })));
const SimPanel = lazy(() => import("./components/SimPanel").then((m) => ({ default: m.SimPanel })));
const NamePanel = lazy(() => import("./components/NamePanel").then((m) => ({ default: m.NamePanel })));

const PAGES: Record<Tab, { title: string; blurb: string }> = {
  overview: { title: "Overview", blurb: "Agents pay only for work the chain can verify." },
  live: { title: "Tasks", blurb: "Every escrow hold, its proofs and its receipt, from chain events." },
  x402: { title: "Pay an agent", blurb: "A real HTTP 402 purchase: the payment becomes an escrow hold, not a transfer." },
  heist: { title: "Try to steal", blurb: "Submit a fake proof against live escrow and watch the verifier refuse it." },
  agents: { title: "Agents", blurb: "Who sells work here, read live from the agent registry and checked against their ENS names." },
  name: { title: "Use your ENS name", blurb: "Give an agent a subname of yours, with edit rights limited to the records you choose." },
  sim: { title: "Routing simulation", blurb: "1,000 simulated tasks. Never mixed with live data." },
};

type NavItem = { tab: Tab; label: string; icon: React.ReactNode; sub?: boolean };
const NAV: NavItem[][] = [
  [
    { tab: "overview", label: "Overview", icon: <IconGrid /> },
    { tab: "live", label: "Tasks", icon: <IconList /> },
    { tab: "agents", label: "Agents", icon: <IconAgents /> },
    { tab: "name", label: "Use your ENS name", icon: <IconTag />, sub: true },
  ],
  [
    { tab: "x402", label: "Pay an agent", icon: <IconPay /> },
    { tab: "heist", label: "Try to steal", icon: <IconShield /> },
  ],
  [{ tab: "sim", label: "Simulation", icon: <IconSim /> }],
];

/** The current address, after moving any old hash address (#task-76) to its path. */
function initialRoute(): Route {
  const legacy = fromLegacyHash(window.location.hash);
  if (legacy) history.replaceState(null, "", legacy);
  return parse(window.location.pathname);
}

export function App() {
  useAgents(); // live registry → ENS discovery; names appear everywhere once it lands
  const [route, setRoute] = useState<Route>(initialRoute);
  const [compare, setCompare] = useState(false);
  const [filter, setFilterState] = useState<TaskFilter>(() => readFilter(location.search));
  const [addrDraft, setAddrDraft] = useState(filter.address);
  const setFilter = (f: TaskFilter) => {
    setFilterState(f);
    history.replaceState(history.state, "", location.pathname + filterQuery(f));
  };
  const feed = useFeed();
  const tab = route.tab;
  const openId = route.taskId;

  // Every page is a real address: Back and Forward move between them, and any plain
  // same-site link to a console page stays in the app instead of reloading it.
  useEffect(() => {
    const sync = () => {
      const legacy = fromLegacyHash(window.location.hash);
      if (legacy) history.replaceState(null, "", legacy);
      setRoute(parse(window.location.pathname));
    };
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a");
      if (!a || !isConsoleLink(a, e)) return;
      e.preventDefault();
      visit(a.pathname + a.hash);
    };
    window.addEventListener("popstate", sync);
    window.addEventListener("hashchange", sync);
    document.addEventListener("click", onClick);
    return () => {
      window.removeEventListener("popstate", sync);
      window.removeEventListener("hashchange", sync);
      document.removeEventListener("click", onClick);
    };
  }, []);

  const visit = (href: string) => {
    if (href !== window.location.pathname + window.location.hash) history.pushState(null, "", href);
    setRoute(parse(new URL(href, window.location.origin).pathname));
    window.scrollTo({ top: 0 });
  };
  const go = (t: Tab) => visit(pathFor(t));
  const open = (id: number | null) => visit(pathFor("live", id));

  useEffect(() => {
    document.title = route.unknown ? "Not found · Proof402" : tab === "overview" ? "Proof402 — payments that wait for proof" : `${openId !== null ? `Task ${openId}` : PAGES[tab].title} · Proof402`;
  }, [route, tab, openId]);

  const { tasks, stats, health } = feed;
  const shown = useMemo(() => (tasks ? applyFilter(tasks, filter) : null), [tasks, filter]);
  const chainId = health?.chain_id ?? 84532;
  const explorer = health && health.chain_id !== 84532 ? "http://localhost:8545" : "https://sepolia.basescan.org";
  const openTask = tasks?.find((t) => t.task_id === openId) ?? null;
  const pair = useMemo(() => (tasks && tasks.length >= 2 ? tasks.slice(-2) : []), [tasks]);
  const page = PAGES[tab];

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[15rem_1fr]">
      <aside className="border-b border-zinc-800 bg-crust lg:sticky lg:top-0 lg:h-screen lg:border-r lg:border-b-0">
        <div className="flex items-center gap-2.5 px-5 py-4 lg:py-5">
          <a href="/" className="flex items-center gap-2.5">
            <Wordmark />
          </a>
          <a href="https://github.com/proof402/proof402" target="_blank" rel="noreferrer" className="text-xs text-zinc-500 hover:text-zinc-200 lg:hidden">
            GitHub
          </a>
          <ThemePicker className="ml-auto lg:hidden" />
        </div>
        <nav aria-label="Sections" className="flex gap-1 overflow-x-auto px-3 pb-3 lg:block lg:space-y-5 lg:overflow-visible lg:px-3 lg:pb-0">
          {NAV.map((group, gi) => (
            <ul key={gi} className="flex gap-1 lg:block lg:space-y-0.5">
              {group.map((n) => (
                <li key={n.tab} className={n.sub ? "lg:pl-5" : ""}>
                  <a
                    href={pathFor(n.tab)}
                    aria-current={tab === n.tab && !route.unknown && (n.tab !== "live" || openId === null) ? "page" : undefined}
                    className={`flex w-full items-center gap-2.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-left text-[13.5px] transition-colors ${
                      tab === n.tab ? "bg-zinc-800/80 text-zinc-50" : "text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100"
                    } ${n.sub ? "text-[13px]" : ""}`}
                  >
                    <span className={tab === n.tab ? "text-cyan-400" : "text-zinc-500"}>{n.icon}</span>
                    {n.label}
                  </a>
                </li>
              ))}
            </ul>
          ))}
          <ul className="flex gap-1 lg:block">
            <li>
              <a href="/docs/" className="flex w-full items-center gap-2.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[13.5px] text-zinc-400 transition-colors hover:bg-zinc-900 hover:text-zinc-100">
                <span className="text-zinc-500">
                  <IconBook />
                </span>
                Docs
              </a>
            </li>
          </ul>
        </nav>
        <div className="absolute bottom-0 hidden w-60 border-t border-zinc-800 px-5 py-4 text-xs leading-relaxed text-zinc-500 lg:block">
          <ThemePicker className="mb-3" />
          <p>
          Escrow for agent payments.{" "}
          <a href="https://github.com/proof402/proof402" target="_blank" rel="noreferrer" className="text-zinc-300 underline decoration-zinc-700 underline-offset-2 hover:text-zinc-50">
            Source on GitHub
          </a>
          </p>
        </div>
      </aside>

      <div className="min-w-0">
        <header className="sticky top-0 z-10 border-b border-zinc-800 bg-zinc-950/85 backdrop-blur">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-5 py-3 sm:px-8">
            <div className="min-w-0">
              <h1 className="text-[15px] font-semibold text-zinc-50">{route.unknown ? "Not found" : page.title}</h1>
              {!route.unknown && <p className="truncate text-[13px] text-zinc-400">{page.blurb}</p>}
            </div>
            <SyncStatus feed={feed} simulated={tab === "sim"} />
          </div>
        </header>

        <main className="mx-auto max-w-6xl px-5 py-6 sm:px-8">
          {feed.error && !tasks && (
            <div role="alert" className="mb-5 rounded-xl border border-refused/30 bg-refused/10 p-4 text-sm text-zinc-200">
              Live chain data is unreachable right now ({feed.error}). Retrying automatically; the demo pages still work.
            </div>
          )}
          <PageBoundary resetKey={tab}>
          <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
            {route.unknown ? (
              <div className="max-w-prose space-y-3 text-sm text-zinc-300">
                <p>There's no page at this address.</p>
                <p>
                  <a href="/" className="text-cyan-300 underline underline-offset-2">Go to the overview</a> or{" "}
                  <a href="/docs/" className="text-cyan-300 underline underline-offset-2">read the docs</a>.
                </p>
              </div>
            ) : tab === "overview" ? (
              <Overview stats={stats} tasks={tasks} health={health} go={go} />
            ) : tab === "sim" ? (
              <SimPanel />
            ) : tab === "heist" ? (
              <HeistPanel tasks={tasks} chainId={chainId} escrow={health?.escrow} verifier={health?.verifier} />
            ) : tab === "x402" ? (
              <X402Panel />
            ) : tab === "agents" ? (
              <AgentsPage go={go} />
            ) : tab === "name" ? (
              <NamePanel />
            ) : openTask ? (
              <div className="space-y-4">
                <a href="/tasks" className="inline-block rounded-lg px-3 py-1.5 text-[13px] text-zinc-300 ring-1 ring-zinc-700 hover:bg-zinc-900">
                  All tasks
                </a>
                <TaskDetail chainId={chainId} task={openTask} explorer={explorer} verifier={health?.verifier} />
              </div>
            ) : (
              <div className="space-y-5">
                {stats && <StatsBar stats={stats} />}
                {tasks && tasks.length >= 2 && (
                  <button
                    onClick={() => setCompare((c) => !c)}
                    aria-pressed={compare}
                    className={`rounded-lg px-3 py-1.5 text-[13px] ring-1 ${compare ? "bg-cyan-500/15 text-cyan-200 ring-cyan-500/40" : "text-zinc-300 ring-zinc-700 hover:bg-zinc-900"}`}
                  >
                    {compare ? "Hide the comparison" : "Compare the last two tasks side by side"}
                  </button>
                )}
                {compare && pair.length === 2 ? (
                  <div className="grid gap-4 xl:grid-cols-2">
                    {pair.map((t) => (
                      <TaskDetail key={t.task_id} chainId={chainId} task={t} explorer={explorer} verifier={health?.verifier} />
                    ))}
                  </div>
                ) : tasks === null ? (
                  <p className="text-sm text-zinc-500">Loading tasks…</p>
                ) : tasks.length === 0 ? (
                  <p className="text-sm text-zinc-400">No tasks indexed yet. The agent loop opens one every 20 minutes.</p>
                ) : (
                  <>
                    <form
                      role="search"
                      aria-label="Filter tasks"
                      className="flex flex-wrap items-end gap-3"
                      onSubmit={(e) => {
                        e.preventDefault();
                        setFilter({ ...filter, address: isAddress(addrDraft.trim()) ? addrDraft.trim() : "" });
                      }}
                    >
                      <label className="text-xs text-zinc-400">
                        State
                        <select
                          value={filter.state}
                          onChange={(e) => setFilter({ ...filter, state: e.target.value })}
                          className="mt-1 block rounded-lg bg-black/50 px-2 py-1.5 text-sm text-zinc-100 ring-1 ring-zinc-700 focus:outline-none focus:ring-cyan-500"
                        >
                          <option value="">Any</option>
                          {STATES.map((s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="min-w-0 flex-1 text-xs text-zinc-400 sm:max-w-md">
                        Buyer or seller address
                        <input
                          value={addrDraft}
                          onChange={(e) => setAddrDraft(e.target.value)}
                          onBlur={() => setFilter({ ...filter, address: isAddress(addrDraft.trim()) ? addrDraft.trim() : "" })}
                          placeholder="0x…"
                          spellCheck={false}
                          aria-invalid={addrDraft.trim() !== "" && !isAddress(addrDraft.trim())}
                          className="mt-1 block w-full rounded-lg bg-black/50 px-2 py-1.5 font-mono text-sm text-zinc-100 ring-1 ring-zinc-700 focus:outline-none focus:ring-cyan-500 aria-[invalid=true]:ring-rose-500/60"
                        />
                      </label>
                      {(filter.state || filter.address) && (
                        <button
                          type="button"
                          onClick={() => {
                            setAddrDraft("");
                            setFilter({ state: "", address: "" });
                          }}
                          className="rounded-lg px-3 py-1.5 text-[13px] text-zinc-300 ring-1 ring-zinc-700 hover:bg-zinc-900"
                        >
                          Clear filters
                        </button>
                      )}
                      <p className="w-full text-xs text-zinc-500" aria-live="polite">
                        {shown!.length} of {tasks.length} tasks
                        {filter.state || filter.address ? (
                          <>
                            {" · same as "}
                            <a className="font-mono text-zinc-400 underline decoration-zinc-700" href={`/v1/tasks${filterQuery(filter)}${filterQuery(filter) ? "&" : "?"}limit=100`}>
                              GET /v1/tasks{filterQuery(filter)}
                            </a>
                          </>
                        ) : null}
                      </p>
                    </form>
                    {shown!.length === 0 ? (
                      <p className="text-sm text-zinc-400">No task matches these filters.</p>
                    ) : (
                      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                        {shown!.map((t) => (
                          <TaskCard key={t.task_id} task={t} onOpen={open} />
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </Suspense>
          </PageBoundary>
        </main>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ live feed

type Feed = {
  tasks: Task[] | null;
  stats: Stats | null;
  health: Health | null;
  error: string | null;
  syncedAt: number | null;
  /** "stream": pushed by /v1/stream; "poll": fallback polling. */
  mode: "stream" | "poll";
};

/**
 * Live feed. Subscribes to the indexer's event stream: each event carries the indexer
 * state, and only events marked `changed` trigger a refetch of tasks and stats (served
 * with ETags, so an unchanged list is a 304). Falls back to polling with backoff when
 * the stream is unavailable, refreshes every 30 s as a safety net, closes everything
 * while the tab is hidden, and always keeps the last good data.
 */
function useFeed(): Feed {
  const [feed, setFeed] = useState<Feed>({ tasks: null, stats: null, health: null, error: null, syncedAt: null, mode: "stream" });
  useEffect(() => {
    let alive = true;
    let es: EventSource | null = null;
    let pollTimer: ReturnType<typeof setTimeout> | undefined;
    let safety: ReturnType<typeof setInterval> | undefined;
    let fails = 0; // consecutive failures (stream errors before an event, or failed polls)
    let inflight: Promise<void> | null = null;
    let again = false;

    const fail = (e: unknown) => {
      if (alive) setFeed((f) => ({ ...f, error: e instanceof Error ? e.message : String(e) }));
    };

    // Refetch the lists; coalesces overlapping triggers into at most one follow-up.
    const refresh = (chainId: number): Promise<void> => {
      if (inflight) {
        again = true;
        return inflight;
      }
      inflight = (async () => {
        try {
          const [t, s] = await Promise.all([api.tasks(chainId), api.stats(chainId)]);
          if (alive) setFeed((f) => ({ ...f, tasks: t.tasks, stats: s, error: null, syncedAt: Date.now() }));
        } catch (e) {
          fail(e);
        } finally {
          inflight = null;
          if (again && alive) {
            again = false;
            void refresh(chainId);
          }
        }
      })();
      return inflight;
    };

    const poll = async () => {
      try {
        const h = await api.health();
        if (!alive) return;
        setFeed((f) => ({ ...f, health: h, mode: "poll" }));
        await refresh(h.chain_id);
        fails = 0;
      } catch (e) {
        fails = Math.min(fails + 1, 4);
        fail(e);
      }
      if (alive && !document.hidden) pollTimer = setTimeout(poll, Math.min(60_000, 4000 * 2 ** fails));
    };

    const open = () => {
      if (typeof EventSource === "undefined") return void poll();
      es = new EventSource("/v1/stream");
      let first = true;
      es.addEventListener("state", (m) => {
        const { changed, ...h } = JSON.parse((m as MessageEvent<string>).data) as Health & { changed: boolean };
        fails = 0;
        if (!alive) return;
        setFeed((f) => ({ ...f, health: h, mode: "stream", error: null, syncedAt: Date.now() }));
        if (first || changed) void refresh(h.chain_id);
        first = false;
      });
      es.onerror = () => {
        // EventSource retries on its own; after repeated failures, fall back to polling.
        if (++fails >= 3 || es?.readyState === EventSource.CLOSED) {
          es?.close();
          es = null;
          void poll();
        }
      };
    };

    const start = () => {
      fails = 0;
      open();
      safety = setInterval(() => {
        const h = latest.current;
        if (h) void refresh(h.chain_id);
      }, 30_000);
    };
    const stop = () => {
      es?.close();
      es = null;
      clearTimeout(pollTimer);
      clearInterval(safety);
    };
    const onVis = () => (document.hidden ? stop() : start());

    document.addEventListener("visibilitychange", onVis);
    if (!document.hidden) start();
    return () => {
      alive = false;
      stop();
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);
  const latest = useRef<Health | null>(null);
  latest.current = feed.health;
  return feed;
}

function SyncStatus({ feed, simulated }: { feed: Feed; simulated: boolean }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  if (simulated) return <p className="ml-auto text-xs text-fuchsia-300/80">Simulated data only on this page</p>;
  const h = feed.health;
  const age = feed.syncedAt ? Math.round((now - feed.syncedAt) / 1000) : null;
  const bad = !!feed.error || !!h?.stale;
  return (
    <p className="ml-auto flex items-center gap-2 text-xs text-zinc-400" aria-live="polite">
      <span className={`h-2 w-2 rounded-full ${bad ? "bg-held" : h ? "bg-paid" : "bg-zinc-600"}`} aria-hidden />
      {h ? (
        <>
          <span className="text-zinc-200">Base Sepolia</span>
          <span className="tabular-nums">block {h.latest_block.toLocaleString()}</span>
          <span className="hidden tabular-nums sm:inline" title={feed.mode === "stream" ? "Updates are pushed by the indexer as blocks arrive" : "Live stream unavailable; polling"}>
            {feed.error ? "reconnecting" : h.stale ? "indexer catching up" : age !== null && age > 8 ? `synced ${age}s ago` : feed.mode === "stream" ? "live" : "polling"}
          </span>
        </>
      ) : (
        <span>{feed.error ? "Reconnecting to the indexer" : "Connecting"}</span>
      )}
    </p>
  );
}

// ------------------------------------------------------------------ icons (16px, stroke)

function Svg({ children }: { children: React.ReactNode }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {children}
    </svg>
  );
}
function IconGrid() {
  return <Svg><rect x="2" y="2" width="5" height="5" rx="1" /><rect x="9" y="2" width="5" height="5" rx="1" /><rect x="2" y="9" width="5" height="5" rx="1" /><rect x="9" y="9" width="5" height="5" rx="1" /></Svg>;
}
function IconList() {
  return <Svg><path d="M5.5 4h8M5.5 8h8M5.5 12h8" /><circle cx="2.5" cy="4" r=".6" /><circle cx="2.5" cy="8" r=".6" /><circle cx="2.5" cy="12" r=".6" /></Svg>;
}
function IconAgents() {
  return <Svg><circle cx="5.5" cy="5.5" r="2.2" /><path d="M1.8 13c.4-2 1.9-3.2 3.7-3.2s3.3 1.2 3.7 3.2" /><circle cx="11.5" cy="6" r="1.8" /><path d="M10.6 9.9c1.9-.3 3.3.8 3.6 2.6" /></Svg>;
}
function IconTag() {
  return <Svg><path d="M2.5 2.5h5l6 6-5 5-6-6z" /><circle cx="5.3" cy="5.3" r=".9" /></Svg>;
}
function IconPay() {
  return <Svg><path d="M2 5V2.5h2.5M14 11v2.5h-2.5" /><path d="M5 8.3l2 2 4-4.6" /></Svg>;
}
function IconShield() {
  return <Svg><path d="M8 1.8l5 2v4c0 3.2-2.2 5.3-5 6.4-2.8-1.1-5-3.2-5-6.4v-4z" /><path d="M8 5.5v3.2M8 10.7v.1" /></Svg>;
}
function IconBook() {
  return <Svg><path d="M3 2.5h7.5a2 2 0 0 1 2 2v9H5a2 2 0 0 1-2-2z" /><path d="M3 11.5a2 2 0 0 1 2-2h7.5" /></Svg>;
}

function IconSim() {
  return <Svg><path d="M2 13.5h12" /><path d="M3.5 11l3-4 2.5 2.5L13 4" /></Svg>;
}

