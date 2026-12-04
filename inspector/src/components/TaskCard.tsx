import type { Task } from "../types";
import { deadlineLabel, ensName, fmt6, short, shortHash } from "../format";
import { StateBadge } from "./Badges";

export function TaskCard({ task, onOpen }: { task: Task; onOpen: (id: number) => void }) {
  const dl = deadlineLabel(task.deadline, task.state);
  const seller = ensName(task.seller);
  return (
    <button
      onClick={() => onOpen(task.task_id)}
      className="group w-full rounded-xl border border-zinc-800 bg-zinc-900/60 p-4 text-left transition hover:border-cyan-500/50 hover:bg-zinc-900"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-sm text-zinc-400">task #{task.task_id}</span>
        <StateBadge state={task.state} />
      </div>
      <div className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
        <span className="text-zinc-500">hold</span>
        <span className="font-medium text-zinc-100">{fmt6(task.max_amount)}</span>
        <span className="text-zinc-500">seller</span>
        <span className="font-mono text-xs text-zinc-300" title={task.seller}>
          {seller ?? short(task.seller, 6)}
        </span>
        <span className="text-zinc-500">policy</span>
        <span className="font-mono text-xs text-cyan-300/90">{shortHash(task.policy_hash)}</span>
        <span className="text-zinc-500">attempts</span>
        <span className="text-zinc-300">
          {task.attempts}{" "}
          {task.attempts > 0 && <span className="text-zinc-500">(all recorded onchain)</span>}
        </span>
        <span className="text-zinc-500">deadline</span>
        <span className={dl.muted ? "text-zinc-500" : "text-zinc-300"}>{dl.text}</span>
      </div>
      <div className="mt-3 text-[11px] text-zinc-600 group-hover:text-cyan-400/70">
        click for terms, attempt timeline, receipt →
      </div>
    </button>
  );
}
