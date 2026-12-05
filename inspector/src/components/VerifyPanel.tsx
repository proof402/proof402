import { useEffect, useRef, useState } from "react";
import type { Attempt, Task } from "../types";
import type { Check, CheckStatus } from "../verify";

const LABELS: Pick<Check, "id" | "label">[] = [
  { id: "anchor", label: "Escrow and verifier match the ones published in the public repo" },
  { id: "token", label: "Settlement token is Circle's testnet USDC" },
  { id: "terms", label: "Terms stored on chain match the terms shown" },
  { id: "hash", label: "Terms hash recomputed in your browser matches" },
  { id: "state", label: "State and number of proofs match" },
  { id: "opened", label: "Opening transaction created this task" },
  { id: "proofs", label: "Every proof shown is in its transaction, with the same verdict" },
  { id: "settled", label: "Settlement moved the money as shown" },
];

const fresh = (): Check[] => LABELS.map((c) => ({ ...c, status: "pending" }));

/**
 * "Don't trust this page": re-reads the task from Base Sepolia in the visitor's
 * browser and compares it with what the page shows (see verify.ts).
 */
export function VerifyPanel({ task, attempts }: { task: Task; attempts: Attempt[] | null }) {
  const [checks, setChecks] = useState<Check[]>(fresh);
  const [phase, setPhase] = useState<"idle" | "running" | "done">("idle");
  const [calls, setCalls] = useState(0);
  const runId = useRef(0);

  // A different task, or new proofs arriving, invalidates a previous result.
  useEffect(() => {
    runId.current++;
    setChecks(fresh());
    setPhase("idle");
  }, [task.task_id, task.state, task.attempts]);

  const start = async () => {
    if (!attempts) return;
    const me = ++runId.current;
    setChecks(fresh());
    setPhase("running");
    const { verifyTask } = await import("../verify");
    const n = await verifyTask(task, attempts, (id, status: CheckStatus, detail) => {
      if (runId.current === me) setChecks((cs) => cs.map((c) => (c.id === id ? { ...c, status, detail } : c)));
    });
    if (runId.current === me) {
      setCalls(n);
      setPhase("done");
    }
  };

  const failed = checks.filter((c) => c.status === "fail").length;
  const passed = checks.filter((c) => c.status === "ok").length;
  const skipped = checks.filter((c) => c.status === "skip").length;

  return (
    <section className="border-t border-zinc-800 px-5 py-4" aria-busy={phase === "running"}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h3 className="text-[13px] font-medium text-zinc-300">Don't trust this page: check it against the chain</h3>
          <p className="mt-0.5 text-xs leading-relaxed text-zinc-500">
            Your browser reads this task straight from Base Sepolia's public RPC and compares it with everything shown here. Proof402's server isn't asked anything.
          </p>
        </div>
        <button
          onClick={start}
          disabled={phase === "running" || !attempts}
          className="rounded-lg bg-cyan-400 px-3.5 py-1.5 text-[13px] font-medium text-zinc-950 transition hover:opacity-90 active:translate-y-px disabled:opacity-50"
        >
          {phase === "running" ? "Checking…" : phase === "done" ? "Check again" : "Check against the chain"}
        </button>
      </div>

      {phase !== "idle" && (
        <>
          <ol className="mt-3 space-y-1">
            {checks.map((c) => (
              <li key={c.id} className="grid grid-cols-[1.25rem_1fr] gap-2 rounded-lg px-2 py-1.5 text-sm">
                <StatusIcon status={c.status} />
                <div className="min-w-0">
                  <p className={c.status === "pending" ? "text-zinc-500" : c.status === "fail" ? "text-refused" : "text-zinc-200"}>{c.label}</p>
                  {c.detail && <p className={`mt-0.5 break-words text-xs ${c.status === "fail" ? "text-refused" : "text-zinc-500"}`}>{c.detail}</p>}
                </div>
              </li>
            ))}
          </ol>
          {phase === "done" && (
            <p role="status" className={`mt-3 rounded-lg px-3 py-2 text-sm ring-1 ${failed ? "bg-refused/10 text-refused ring-refused/30" : "bg-paid/10 text-paid ring-paid/30"}`}>
              {failed
                ? `${failed} check${failed === 1 ? "" : "s"} failed: this page disagrees with the chain.`
                : `${passed} of ${passed + skipped} checks passed${skipped ? ` (${skipped} skipped)` : ""}. ${calls} reads from Base Sepolia's public RPC, none from Proof402.`}
            </p>
          )}
        </>
      )}
    </section>
  );
}

function StatusIcon({ status }: { status: CheckStatus }) {
  const base = "mt-0.5 h-4 w-4";
  if (status === "running")
    return <span className={`${base} animate-spin rounded-full border-2 border-zinc-700 border-t-cyan-400`} role="img" aria-label="checking" />;
  if (status === "ok")
    return (
      <svg className={`${base} text-paid`} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label="passed">
        <path d="M3.5 8.5l3 3 6-7" />
      </svg>
    );
  if (status === "fail")
    return (
      <svg className={`${base} text-refused`} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" role="img" aria-label="failed">
        <path d="M4 4l8 8M12 4l-8 8" />
      </svg>
    );
  if (status === "skip")
    return <span className={`${base} grid place-items-center text-xs text-zinc-500`} role="img" aria-label="not applicable">–</span>;
  return <span className={`${base} grid place-items-center`} aria-hidden><span className="h-1.5 w-1.5 rounded-full bg-zinc-700" /></span>;
}
