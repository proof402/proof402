import type { Task } from "../types";

export function LiveBadge({ stale }: { stale: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
        stale ? "bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30" : "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30"
      }`}
      title={stale ? "indexer is lagging behind the chain head" : "observed from onchain events"}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${stale ? "bg-amber-400" : "bg-emerald-400 animate-pulse"}`} />
      {stale ? "Live, catching up" : "Live"}
    </span>
  );
}

export function SimBadge() {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-fuchsia-500/15 px-2.5 py-0.5 text-[11px] font-medium text-fuchsia-300 ring-1 ring-fuchsia-500/30">
      <span className="h-1.5 w-1.5 rounded-full bg-fuchsia-400" />
      Simulated
    </span>
  );
}

export function StateBadge({ state }: { state: Task["state"] }) {
  const v: Record<Task["state"], [string, string]> = {
    Open: ["Held", "text-held bg-held"],
    Captured: ["Paid", "text-paid bg-paid"],
    Reclaimed: ["Returned", "text-returned bg-returned"],
    Voided: ["Cancelled", "text-zinc-400 bg-zinc-500"],
  };
  const [label, c] = v[state];
  const [text, dot] = c.split(" ");
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${text}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${dot}`} aria-hidden />
      {label}
    </span>
  );
}

export function PassedBadge({ passed }: { passed: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs ring-1 ${
        passed ? "bg-paid/10 text-paid ring-paid/30" : "bg-refused/10 text-refused ring-refused/30"
      }`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${passed ? "bg-paid" : "bg-refused"}`} aria-hidden />
      {passed ? "Verified" : "Refused"}
    </span>
  );
}
