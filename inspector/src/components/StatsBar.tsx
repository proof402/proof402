import type { Stats } from "../types";
import { fmt6 } from "../format";

export function StatsBar({ stats }: { stats: Stats | null }) {
  if (!stats) return null;
  const cells: [string, string][] = [
    ["Tasks", stats.tasks_total.toLocaleString()],
    ["Paid", (stats.by_state["Captured"] ?? 0).toLocaleString()],
    ["Returned", (stats.by_state["Reclaimed"] ?? 0).toLocaleString()],
    ["Proofs submitted", stats.attempts_total.toLocaleString()],
    ["Paid out", fmt6(stats.captures_payout_sum)],
    ["Protocol fees", fmt6(stats.fees_sum)],
  ];
  return (
    <dl className="grid grid-cols-2 overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-800 sm:grid-cols-3 xl:grid-cols-6" style={{ gap: 1 }}>
      {cells.map(([k, v]) => (
        <div key={k} className="bg-zinc-900 px-4 py-3">
          <dd className="text-[17px] font-semibold tabular-nums text-zinc-50">{v}</dd>
          <dt className="mt-0.5 text-xs text-zinc-400">{k}</dt>
        </div>
      ))}
    </dl>
  );
}
