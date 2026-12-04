/**
 * Reads a task and its proofs from a Proof402 API and checks each answer's
 * Proof402-Signature (secp256k1 and ML-DSA-65) against the keys the API publishes.
 *
 * A valid signature proves what the API said, so a wrong answer can be shown to be
 * the API's; it does not make the answer true. The chain checks do that.
 */
import { verifyAnswer, type KeysDoc, type SigResult } from "../../inspector/src/signature";
import type { Attempt, Task } from "../../inspector/src/types";

export const DEFAULT_API = "https://proof402.isworking.dev";

export interface SignedAnswer<T> {
  url: string;
  body: T;
  signature: SigResult;
}

export interface FetchedTask {
  task: SignedAnswer<Task>;
  attempts: SignedAnswer<{ attempts: Attempt[]; count: number }>;
}

const TIMEOUT_MS = 15_000;

async function get(url: string): Promise<Response> {
  const res = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) {
    const hint = res.status === 404 ? " (no such task?)" : "";
    throw new Error(`GET ${url} → HTTP ${res.status}${hint}`);
  }
  return res;
}

/** Fetches one JSON answer and checks its signature against `keys`. */
export async function fetchSigned<T>(url: string, keys: KeysDoc): Promise<SignedAnswer<T>> {
  const res = await get(url);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const header = res.headers.get("proof402-signature");
  const u = new URL(url);
  const signature: SigResult = header
    ? await verifyAnswer(u.pathname + u.search, bytes, header, keys)
    : { keyid: "", signer: "", secp256k1: false, mldsa65: false, error: "the answer carries no signature" };
  let body: T;
  try {
    body = JSON.parse(new TextDecoder().decode(bytes)) as T;
  } catch {
    throw new Error(`GET ${url} did not return JSON`);
  }
  return { url, body, signature };
}

/** Fetches a task and its proofs from `api`, with both answers' signatures checked. */
export async function fetchTask(taskId: number, chainId = 84532, api = DEFAULT_API): Promise<FetchedTask> {
  const base = api.replace(/\/+$/, "");
  const keys = (await (await get(`${base}/.well-known/proof402-keys.json`)).json()) as KeysDoc;
  if (!Array.isArray(keys?.keys) || keys.keys.length === 0) throw new Error(`${base} publishes no signing keys`);
  const [task, attempts] = await Promise.all([
    fetchSigned<Task>(`${base}/v1/tasks/${chainId}/${taskId}`, keys),
    fetchSigned<{ attempts: Attempt[]; count: number }>(`${base}/v1/tasks/${chainId}/${taskId}/attempts`, keys),
  ]);
  if (task.body.task_id !== taskId || task.body.chain_id !== chainId)
    throw new Error(`asked for task ${taskId} on chain ${chainId}, the API answered task ${task.body.task_id} on chain ${task.body.chain_id}`);
  if (!Array.isArray(attempts.body.attempts) || attempts.body.attempts.some((a) => a.task_id !== taskId || a.chain_id !== chainId))
    throw new Error(`the API's proof list for task ${taskId} contains another task's proofs`);
  return { task, attempts };
}
