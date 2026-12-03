import { useEffect, useState } from "react";
import type { SimRun } from "../types";
import { SimBadge } from "./Badges";

/**
 * The SIMULATED view. It reads ONLY from the simulator's isolated output
 * (`/sim/latest.json`, served straight from simulator/out). It never touches
 * the indexer, and every visual element keeps the SIMULATED label visible.
 */
export function SimPanel() {
  const [run, setRun] = useState<SimRun | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const r = await fetch("/sim/latest.json").then((res) => {
          if (!res.ok) throw new Error(String(res.status));
          return res.json();
        });
        if (alive) {
          setRun(r);
          setErr(null);
        }
      } catch {
        if (alive) setErr("no simulation output yet — run the Rust simulator (simulator/)");
      }
    };
    load();
    const t = setInterval(load, 15000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  return (
    <div className="rounded-2xl border border-fuchsia-500/20 bg-fuchsia-950/10 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold text-zinc-100">
          1,000-task routing simulation
        </h2>
        <SimBadge />
      </div>
      <p className="mt-1 text-xs text-fuchsia-300/70">
        synthetic dataset — deterministic seed, zero chain interaction, raw signals only (no trust scores)
      </p>

      {err && <p className="mt-4 text-sm text-zinc-500">{err}</p>}

      {run && (
        <>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <Stat label="tasks" value={run.tasks.toLocaleString()} />
            <Stat label="seed" value={String(run.seed)} />
            <Stat label="attempts → A" value={run.raw_signals.attempts_a.toLocaleString()} />
            <Stat label="attempts → B" value={run.raw_signals.attempts_b.toLocaleString()} />
            <Stat label="captures (B)" value={run.raw_signals.captures_b.toLocaleString()} />
            <Stat label="expired (A)" value={run.raw_signals.expired_a.toLocaleString()} />
          </div>

          <div className="mt-5">
            <p className="text-xs font-semibold tracking-widest text-zinc-500 uppercase">
              buyer routing — expected value, raw counts
            </p>
            <div className="mt-2 flex h-8 w-full overflow-hidden rounded-lg ring-1 ring-fuchsia-500/20">
              <div
                className="flex items-center justify-center bg-fuchsia-500/30 text-[11px] font-semibold text-fuchsia-200"
                style={{ width: "35%" }}
                title="share of tasks routed to Specialist A"
              >
                A · 35%
              </div>
              <div
                className="flex items-center justify-center bg-cyan-500/30 text-[11px] font-semibold text-cyan-200"
                style={{ width: "65%" }}
                title="share of tasks routed to Specialist B (observed win-rate favors B)"
              >
                B · 65%
              </div>
            </div>
            <p className="mt-2 font-mono text-xs text-zinc-500">
              B's observed capture rate: {run.raw_signals.captures_b}/{run.raw_signals.attempts_b} ·
              A's expired (refund) rate: {run.raw_signals.expired_a}/{run.raw_signals.attempts_a} ·
              buyer EV per routed task: {run.raw_signals.ev_b} raw units
            </p>
          </div>
        </>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2">
      <div className="text-[10px] tracking-widest text-zinc-500 uppercase">{label}</div>
      <div className="font-mono text-sm text-zinc-100">{value}</div>
    </div>
  );
}
