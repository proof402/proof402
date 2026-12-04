import type { Task } from "./types";

/** Task filters, with the same rules as GET /v1/tasks?state=&address= and MCP list_tasks. */
export const STATES = ["Open", "Captured", "Reclaimed", "Voided"] as const;
export type TaskFilter = { state: string; address: string };

export const isAddress = (s: string) => /^0x[0-9a-fA-F]{40}$/.test(s);

export function readFilter(search: string): TaskFilter {
  const q = new URLSearchParams(search);
  const state = q.get("state") ?? "";
  const address = q.get("address") ?? "";
  return { state: (STATES as readonly string[]).includes(state) ? state : "", address: isAddress(address) ? address : "" };
}

export function filterQuery(f: TaskFilter): string {
  const q = new URLSearchParams();
  if (f.state) q.set("state", f.state);
  if (f.address && isAddress(f.address)) q.set("address", f.address);
  const s = q.toString();
  return s ? `?${s}` : "";
}

/** Newest first; an address matches the buyer or the seller. */
export function applyFilter(tasks: Task[], f: TaskFilter): Task[] {
  const a = isAddress(f.address) ? f.address.toLowerCase() : "";
  return tasks
    .filter((t) => (!f.state || t.state === f.state) && (!a || t.buyer.toLowerCase() === a || t.seller.toLowerCase() === a))
    .sort((x, y) => y.task_id - x.task_id);
}
