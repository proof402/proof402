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
  heistStatus: () =>
    getJson<{ escrowBalance: string; attacker: string; armed?: boolean; dailyLeft?: number }>("/v1/heist", "heist status"),
  /** A guarded public endpoint answers 429/503 with `{fallback: true}` — returned, not thrown. */
  heist: async (taskId: number) => {
    const res = await fetch("/v1/heist", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ taskId }),
    });
    const body = await res.json().catch(() => null);
    if (body && body.fallback) return body;
    if (!res.ok) throw new Error(`heist: HTTP ${res.status}`);
    return body;
  },
  heistRecorded: () => getJson<any>("/heist-recorded.json", "recorded heist"),
  /** Live x402 purchase run by the demo buyer; a refusal body carries `fallback: true`. */
  x402Demo: async (native = false) => {
    const res = await fetch(native ? "/x402/demo?scheme=proof402-escrow" : "/x402/demo", { method: "POST" });
    const body = await res.json().catch(() => null);
    if (body && (body.fallback || body.steps)) return body;
    throw new Error(`x402 demo: HTTP ${res.status}`);
  },
  x402Recorded: () => getJson<any>("/x402-recorded.json", "recorded x402 purchase"),
};

