import type { Task } from "../types";
import { deadlineLabel, ensName, fmt6, short, shortHash } from "../format";
import { StateBadge } from "./Badges";

export function TaskCard({ task, onOpen }: { task: Task; onOpen: (id: number) => void }) {
  const dl = deadlineLabel(task.deadline, task.state);
  const seller = ensName(task.seller);
  const refused = task.state === "Captured" ? task.attempts - 1 : task.attempts;
  return (
    <button
      onClick={() => onOpen(task.task_id)}
      className="group w-full rounded-2xl border border-zinc-800 bg-zinc-900/50 px-5 py-4 text-left transition-colors hover:border-zinc-600 hover:bg-zinc-900"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[13px] tabular-nums text-zinc-500">Task {task.task_id}</span>
        <StateBadge state={task.state} />
      </div>
      <p className="mt-2 text-[22px] font-semibold leading-none tabular-nums text-zinc-50">
        {fmt6(task.max_amount)}
      </p>
      <p className="mt-1 truncate text-[13px] text-zinc-300" title={task.seller}>
        for {seller ?? short(task.seller, 6)}
      </p>
      <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[13px]">
        <dt className="text-zinc-500">Proofs</dt>
        <dd className="text-zinc-300">
          {task.attempts === 0 ? "none yet" : `${task.attempts} submitted`}
          {refused > 0 && <span className="text-refused">, {refused} refused</span>}
        </dd>
        <dt className="text-zinc-500">Deadline</dt>
        <dd className={dl.muted ? "text-zinc-500" : "text-zinc-300"}>{dl.text}</dd>
        <dt className="text-zinc-500">Policy</dt>
        <dd className="font-mono text-xs text-zinc-400">{shortHash(task.policy_hash)}</dd>
      </dl>
    </button>
  );
}
