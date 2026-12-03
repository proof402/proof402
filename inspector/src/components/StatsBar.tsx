import type { Stats } from "../types";
import { fmt6 } from "../format";

export function StatsBar({ stats }: { stats: Stats | null }) {
  if (!stats) return null;
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
      <Cell k="tasks" v={stats.tasks_total.toLocaleString()} />
      <Cell k="captured" v={(stats.by_state["Captured"] ?? 0).toLocaleString()} />
      <Cell k="reclaimed" v={(stats.by_state["Reclaimed"] ?? 0).toLocaleString()} />
      <Cell k="attempts" v={stats.attempts_total.toLocaleString()} />
      <Cell k="payouts Σ" v={fmt6(stats.captures_payout_sum)} />
      <Cell k="fees Σ" v={fmt6(stats.fees_sum)} />
    </div>
  );
}

function Cell({ k, v }: { k: string; v: string }) {
  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 px-3 py-2">
      <div className="text-[10px] tracking-widest text-zinc-500 uppercase">{k}</div>
      <div className="font-mono text-sm text-zinc-100">{v}</div>
    </div>
  );
}
