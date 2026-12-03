import type { Attempt, Health, ReceiptV1, SimRun, Stats, Task } from "./types";

async function getJson<T>(url: string, label: string): Promise<T> {
  const res = await fetch(url, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`${label}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

export const api = {
  health: () => getJson<Health>("/health", "health"),
  tasks: (chainId: number) => getJson<{ tasks: Task[]; count: number }>(`/v1/tasks?chainId=${chainId}`, "tasks"),
  task: (chainId: number, taskId: number) => getJson<Task>(`/v1/tasks/${chainId}/${taskId}`, `task ${taskId}`),
  attempts: (chainId: number, taskId: number) =>
    getJson<{ attempts: Attempt[]; count: number }>(`/v1/tasks/${chainId}/${taskId}/attempts`, `attempts ${taskId}`),
  receipt: (chainId: number, taskId: number) =>
    getJson<ReceiptV1>(`/v1/tasks/${chainId}/${taskId}/receipt`, `receipt ${taskId}`),
  stats: (chainId: number) => getJson<Stats>(`/v1/stats?chainId=${chainId}`, "stats"),
  sim: () => getJson<SimRun>("/sim/latest.json", "simulation"),
};
