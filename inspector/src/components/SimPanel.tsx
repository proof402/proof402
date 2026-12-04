import { useEffect, useState } from "react";
import type { SimRun } from "../types";
import { SimBadge } from "./Badges";

/**
 * The SIMULATED view. Reads ONLY the simulator's isolated output (`/sim/latest.json`);
 * it never touches the indexer, and the SIMULATED label stays visible.
 *
 * Framing (kept honest on the page itself): seller quality is assumed, so the money
 * comparison is an illustration of the design; what the run tests is whether routing
 * on verified outcomes finds good sellers and adapts when they change.
 */

// Seller identity colours: theme tokens (index.css), validated per Catppuccin flavour for
// lightness band, chroma, CVD separation and contrast against that flavour's panel.
const SELLER = ["var(--seller-a)", "var(--seller-b)", "var(--seller-c)", "var(--seller-d)"] as const;

const SIM_SCHEMA = "proof402.sim/2";

export function SimPanel() {
  const [run, setRun] = useState<SimRun | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    // Always revalidate: an older build served this file without Cache-Control, so a
    // browser may still hold the v1 file. If the first answer is stale, bypass the
    // cache once before reporting anything.
    const load = (cache: RequestCache) =>
      fetch("/sim/latest.json", { cache }).then((r) => (r.ok ? (r.json() as Promise<SimRun>) : Promise.reject(new Error(String(r.status)))));
    load("no-cache")
      .then((r) => (r.schema === SIM_SCHEMA ? r : load("reload")))
      .then((r) =>
        r.schema === SIM_SCHEMA
          ? setRun(r)
          : setErr(`The server has simulation output in format ${r.schema ?? "unknown"}, but this page reads ${SIM_SCHEMA}. To regenerate it: cd simulator && cargo run --release, then redeploy.`),
      )
      .catch(() => setErr("The simulation output (/sim/latest.json) couldn't be loaded. To generate it: cd simulator && cargo run --release (writes simulator/out/latest.json)."));
  }, []);

  if (err) return <p className="text-sm text-zinc-400">{err}</p>;
  if (!run) return <p className="text-sm text-zinc-500">Loading the simulation…</p>;
  return <SimBody run={run} />;
}

function SimBody({ run }: { run: SimRun }) {
  const pct = (n: number) => `${((n / run.tasks) * 100).toFixed(1)}%`;
  const a = run.adaptation;
  return (
    <div className="space-y-6">
      <section className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-3xl">
          <h2 className="text-2xl font-semibold tracking-tight text-zinc-50">What changes when payment waits for proof?</h2>
          <p className="mt-2 text-[15px] leading-relaxed text-zinc-400">
            A buyer sends {run.tasks.toLocaleString()} tasks at {run.price_usdc.toFixed(2)} USDC each to four sellers whose quality it doesn't know and which
            changes over time. It learns only from verified outcomes, the pass or fail that Proof402 receipts record. This is an illustration: the sellers and
            their success rates are assumptions we chose, listed below.
          </p>
        </div>
        <SimBadge />
      </section>

      <dl className="grid overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-800 md:grid-cols-3" style={{ gap: 1 }}>
        <Kpi
          value={pct(run.proof402.passed)}
          label={`of tasks done right when routing on verified outcomes, against ${pct(run.x402_uniform_routing.passed)} for a buyer with no record to go on`}
        />
        <Kpi
          value={a.moved_off_c_after !== null ? `${a.moved_off_c_after} tasks` : "not within the run"}
          label="for the buyer to stop relying on seller C after its quality dropped"
        />
        <Kpi
          value={a.adopted_d_after !== null ? `${a.adopted_d_after} tasks` : "not within the run"}
          label="to try the newcomer D and give it most of the work"
        />
      </dl>

      <ShareChart run={run} />
      <WasteChart run={run} />

      <section className="rounded-2xl border border-zinc-800 bg-zinc-900/50">
        <header className="border-b border-zinc-800 px-5 py-4">
          <h3 className="text-[15px] font-semibold text-zinc-50">Assumptions</h3>
          <p className="mt-0.5 text-[13px] text-zinc-400">The buyer never sees these rates; it only sees which proofs verified.</p>
        </header>
        <table className="w-full text-left text-[13px]">
          <thead className="text-xs text-zinc-500">
            <tr className="border-b border-zinc-800">
              <th className="px-5 py-2 font-medium">Seller</th>
              <th className="px-3 py-2 font-medium">Behaviour</th>
              <th className="px-3 py-2 font-medium">Chance a proof verifies</th>
            </tr>
          </thead>
          <tbody>
            {run.sellers.map((s, i) => (
              <tr key={s.id} className="border-b border-zinc-800/60 last:border-0">
                <td className="px-5 py-2.5">
                  <span className="inline-flex items-center gap-2 text-zinc-100">
                    <span className="h-2.5 w-2.5 rounded-sm" style={{ background: SELLER[i] }} aria-hidden />
                    {s.id}
                  </span>
                </td>
                <td className="px-3 py-2.5 text-zinc-300">{s.role}</td>
                <td className="px-3 py-2.5 tabular-nums text-zinc-300">
                  {s.segments.map((g) => `${Math.round(g.pass_rate * 100)}% (tasks ${g.from}–${g.to})`).join(", then ")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="border-t border-zinc-800 px-5 py-3 text-xs leading-relaxed text-zinc-500">
          Routing: {run.policy.name}, learning from {run.policy.learns_from}; older outcomes fade by {run.policy.gamma} per task. Seed {run.seed}; the
          same seed always gives the same run. Results across other seeds are similar (91–92% done right; 7–26 tasks to move off C; about 9 to adopt D).
        </p>
      </section>
    </div>
  );
}

function Kpi({ value, label }: { value: string; label: string }) {
  return (
    <div className="bg-zinc-900 px-5 py-4">
      <dd className="text-[26px] font-semibold leading-none tabular-nums text-zinc-50">{value}</dd>
      <dt className="mt-2 text-[13px] leading-snug text-zinc-400">{label}</dt>
    </div>
  );
}

// ---------------------------------------------------------------- routing share (stacked columns)

function ShareChart({ run }: { run: SimRun }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = run.windows.length;
  const size = run.windows[0] ? run.windows[0].end : 50;
  const h = hover !== null ? run.windows[hover] : null;
  return (
    <section className="rounded-2xl border border-zinc-800 bg-zinc-900/50 px-5 py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <h3 className="text-[15px] font-semibold text-zinc-50">Who gets the work</h3>
          <p className="mt-0.5 text-[13px] text-zinc-400">Share of each block of {size} tasks routed to each seller.</p>
        </div>
        <Legend run={run} />
      </div>

      <div className="relative mt-4 h-56" onMouseLeave={() => setHover(null)}>
        <div className="absolute inset-0 flex items-end gap-[2px]">
          {run.windows.map((w, wi) => {
            const total = w.share.reduce((x, y) => x + y, 0) || 1;
            return (
              <button
                key={w.end}
                onMouseEnter={() => setHover(wi)}
                onFocus={() => setHover(wi)}
                aria-label={`Tasks ${w.end - size + 1} to ${w.end}: ${run.sellers.map((s, i) => `${s.id} ${w.share[i]}`).join(", ")}`}
                className={`flex h-full flex-1 flex-col-reverse gap-[2px] rounded-sm ${hover === wi ? "opacity-100" : hover === null ? "opacity-100" : "opacity-60"}`}
              >
                {w.share.map((c, i) =>
                  c ? <span key={i} className="w-full first:rounded-b-[3px] last:rounded-t-[3px]" style={{ height: `calc(${(c / total) * 100}% - 2px)`, background: SELLER[i] }} /> : null,
                )}
              </button>
            );
          })}
        </div>
        {run.events.map((e) => (
          <div key={e.task} className="pointer-events-none absolute inset-y-0 border-l border-dashed border-zinc-300/70" style={{ left: `${(e.task / run.tasks) * 100}%` }}>
            <span className="absolute -top-0.5 left-1.5 whitespace-nowrap rounded bg-zinc-950/85 px-1.5 py-0.5 text-[11px] text-zinc-200">{e.text}</span>
          </div>
        ))}
        {h && hover !== null && (
          <div
            className="pointer-events-none absolute bottom-full mb-2 w-48 -translate-x-1/2 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-300 shadow-lg"
            style={{ left: `${((hover + 0.5) / W) * 100}%` }}
          >
            <p className="text-zinc-100">Tasks {h.end - size + 1}–{h.end}</p>
            {run.sellers.map((s, i) => (
              <p key={s.id} className="flex items-center justify-between gap-2 tabular-nums">
                <span className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-sm" style={{ background: SELLER[i] }} />
                  {s.id}
                </span>
                {h.share[i]}
              </p>
            ))}
            <p className="mt-1 border-t border-zinc-800 pt-1 tabular-nums">Done right: {h.passed} of {size}</p>
          </div>
        )}
      </div>
      <div className="mt-1.5 flex justify-between text-[11px] tabular-nums text-zinc-500">
        <span>task 1</span>
        <span>{run.tasks.toLocaleString()}</span>
      </div>
    </section>
  );
}

function Legend({ run }: { run: SimRun }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-zinc-300">
      {run.sellers.map((s, i) => (
        <li key={s.id} className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: SELLER[i] }} aria-hidden />
          Seller {s.id}
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------- money paid for failed work (lines)

function WasteChart({ run }: { run: SimRun }) {
  const [hover, setHover] = useState<number | null>(null);
  const pts = run.wasted;
  const max = Math.max(1, ...pts.map((p) => p.uniform_routing));
  const top = Math.ceil(max / 100) * 100;
  const W = 1000;
  const H = 240;
  const x = (t: number) => (t / run.tasks) * W;
  const y = (v: number) => H - (v / top) * H;
  const path = (k: "same_routing" | "uniform_routing") => pts.map((p, i) => `${i ? "L" : "M"}${x(p.task).toFixed(1)},${y(p[k]).toFixed(1)}`).join(" ");
  const last = pts[pts.length - 1];
  const hp = hover !== null ? pts[hover] : null;
  const ticks = [0, top / 2, top];

  return (
    <section className="rounded-2xl border border-zinc-800 bg-zinc-900/50 px-5 py-4">
      <h3 className="text-[15px] font-semibold text-zinc-50">USDC paid for work that failed</h3>
      <p className="mt-0.5 max-w-3xl text-[13px] leading-relaxed text-zinc-400">
        Running total, for the same tasks settled two ways. With Proof402 it stays at zero by design: a failed proof is refunded, never paid. With plain
        pay-on-response x402 every failure is paid for, so that line follows directly from the failure rates we assumed. The useful reading is the gap
        between the two x402 lines, which comes from routing on verified outcomes.
      </p>
      <div className="relative mt-4 pl-10">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className="h-60 w-full overflow-visible"
          role="img"
          aria-label={`After ${run.tasks} tasks: no record ${last.uniform_routing.toFixed(0)} USDC, same routing ${last.same_routing.toFixed(0)} USDC, Proof402 0 USDC paid for failed work`}
          onMouseMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            const t = ((e.clientX - r.left) / r.width) * run.tasks;
            setHover(Math.max(0, Math.min(pts.length - 1, Math.round(t / 10))));
          }}
          onMouseLeave={() => setHover(null)}
        >
          {ticks.map((v) => (
            <line key={v} x1={0} x2={W} y1={y(v)} y2={y(v)} stroke="var(--line-1)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
          ))}
          <path d={path("uniform_routing")} fill="none" stroke="var(--ink-3)" strokeWidth={2} strokeDasharray="6 5" vectorEffect="non-scaling-stroke" />
          <path d={path("same_routing")} fill="none" stroke="var(--ink-2)" strokeWidth={2} vectorEffect="non-scaling-stroke" />
          <line x1={0} x2={W} y1={y(0)} y2={y(0)} stroke="var(--accent)" strokeWidth={2.5} vectorEffect="non-scaling-stroke" />
          {hp && <line x1={x(hp.task)} x2={x(hp.task)} y1={0} y2={H} stroke="var(--ink-5)" strokeWidth={1} vectorEffect="non-scaling-stroke" />}
        </svg>
        {ticks.map((v) => (
          <span key={v} className="absolute left-0 -translate-y-1/2 text-[11px] tabular-nums text-zinc-500" style={{ top: `${(y(v) / H) * 100}%` }}>
            {v}
          </span>
        ))}
        <span className="absolute right-0 -translate-y-full pb-1 text-xs text-zinc-300" style={{ top: `${(y(last.uniform_routing) / H) * 100}%` }}>
          x402, no record: {last.uniform_routing.toFixed(0)}
        </span>
        <span className="absolute right-0 -translate-y-full pb-1 text-xs text-zinc-300" style={{ top: `${(y(last.same_routing) / H) * 100}%` }}>
          x402, same routing: {last.same_routing.toFixed(0)}
        </span>
        <span className="absolute right-0 -translate-y-full pb-1 text-xs text-cyan-300" style={{ top: "100%" }}>
          Proof402: 0
        </span>
        {hp && (
          <div
            className="pointer-events-none absolute top-0 w-52 -translate-x-1/2 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-300 shadow-lg"
            style={{ left: `calc(2.5rem + (100% - 2.5rem) * ${hp.task / run.tasks})` }}
          >
            <p className="text-zinc-100">After {hp.task} tasks</p>
            <p className="flex justify-between tabular-nums"><span>x402, no record</span>{hp.uniform_routing.toFixed(0)}</p>
            <p className="flex justify-between tabular-nums"><span>x402, same routing</span>{hp.same_routing.toFixed(0)}</p>
            <p className="flex justify-between tabular-nums text-cyan-300"><span>Proof402</span>0</p>
          </div>
        )}
      </div>
      <div className="mt-1.5 flex justify-between pl-10 text-[11px] tabular-nums text-zinc-500">
        <span>task 0</span>
        <span>{run.tasks.toLocaleString()}</span>
      </div>
      <details className="mt-3 text-[13px] text-zinc-400">
        <summary className="cursor-pointer text-zinc-300">Show the totals</summary>
        <table className="mt-2 w-full max-w-2xl text-left tabular-nums">
          <thead className="text-xs text-zinc-500">
            <tr>
              <th className="py-1 font-medium">Settlement and routing</th>
              <th className="py-1 font-medium">Done right</th>
              <th className="py-1 font-medium">Paid</th>
              <th className="py-1 font-medium">Paid for failures</th>
              <th className="py-1 font-medium">Refunded</th>
            </tr>
          </thead>
          <tbody className="text-zinc-300">
            {(
              [
                ["Proof402, verified routing", run.proof402],
                ["x402, same routing", run.x402_same_routing],
                ["x402, no record", run.x402_uniform_routing],
              ] as const
            ).map(([l, t]) => (
              <tr key={l} className="border-t border-zinc-800">
                <td className="py-1.5">{l}</td>
                <td>{t.passed}</td>
                <td>{t.paid_usdc.toFixed(2)}</td>
                <td>{t.paid_for_failed_usdc.toFixed(2)}</td>
                <td>{t.refunded_usdc.toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}
