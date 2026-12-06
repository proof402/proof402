import { useEffect, useState } from "react";
import type { Attempt, ReceiptV1, Task } from "../types";
import { copy, ensName, explorerTx, fmt6, short, shortHash } from "../format";
import { PassedBadge, StateBadge } from "./Badges";
import { VerifyPanel } from "./VerifyPanel";
import { SignaturePanel } from "./SignaturePanel";

/** Shows an agent address with its ENS name (display metadata only). */
function AgentWithEns({ address }: { address: string }) {
  const ens = ensName(address);
  return (
    <span className="min-w-0">
      {ens && (
        <span className="mr-1.5 rounded bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[11px] text-cyan-300 ring-1 ring-cyan-500/20">
          {ens}
        </span>
      )}
      <button
        onClick={() => copy(address)}
        className="font-mono text-xs text-zinc-300 hover:text-zinc-100"
        title={`${address} (click to copy)`}
      >
        {address}
      </button>
    </span>
  );
}

function Row({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[8.5rem_1fr] items-baseline gap-3 py-2 text-sm">
      <dt className="text-zinc-500">{k}</dt>
      <dd className="min-w-0 break-all">{children}</dd>
    </div>
  );
}

function HashValue({ value, display }: { value: string; display: string }) {
  return (
    <button
      onClick={() => copy(value)}
      className="font-mono text-xs text-cyan-300 hover:underline"
      title={`${value} (click to copy)`}
    >
      {display}
    </button>
  );
}

function TxLink({ explorer, hash }: { explorer: string; hash: string | null }) {
  const url = explorerTx(explorer, hash);
  if (!hash) return <span className="text-zinc-600">—</span>;
  return url ? (
    <a href={url} target="_blank" rel="noreferrer" className="font-mono text-xs text-cyan-400 underline decoration-cyan-800 hover:text-cyan-300">
      {shortHash(hash)}
    </a>
  ) : (
    <span className="font-mono text-xs text-cyan-300/90" title={hash}>
      {shortHash(hash)} (local chain)
    </span>
  );
}

export function TaskDetail({
  chainId,
  task,
  explorer,
  verifier,
}: {
  chainId: number;
  task: Task;
  explorer: string;
  /** This deployment's verifier, from /health. */
  verifier?: string;
}) {
  const foreignVerifier = !!verifier && task.verifier.toLowerCase() !== verifier.toLowerCase();
  const [attempts, setAttempts] = useState<Attempt[] | null>(null);
  const [receipt, setReceipt] = useState<ReceiptV1 | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const a = await fetch(`/v1/tasks/${chainId}/${task.task_id}/attempts`).then((r) => r.json());
        const rc = await fetch(`/v1/tasks/${chainId}/${task.task_id}/receipt`).then((r) => r.json());
        if (!alive) return;
        setAttempts(a.attempts ?? []);
        setReceipt(rc);
        setErr(null);
      } catch {
        if (alive) setErr("Couldn't load the proofs and receipt. Retrying every 4 seconds.");
      }
    };
    load();
    const t = setInterval(load, 4000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [chainId, task.task_id, task.state, task.attempts]);

  const download = () => {
    if (!receipt) return;
    const blob = new Blob([JSON.stringify(receipt, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `receipt-task-${task.task_id}-chain${chainId}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const outcome =
    task.state === "Captured"
      ? { tone: "text-paid", text: `Paid ${fmt6(task.payout)} to the seller after a proof verified` }
      : task.state === "Reclaimed"
        ? { tone: "text-returned", text: `No valid proof by the deadline: ${fmt6(task.refunded)} returned to the buyer` }
        : task.state === "Voided"
          ? { tone: "text-zinc-300", text: `Cancelled by the buyer before the deadline: ${fmt6(task.refunded)} returned to the buyer` }
          : { tone: "text-held", text: `${fmt6(task.max_amount)} held. Proofs can be submitted until the deadline, unless the buyer cancels first` };

  return (
    <article className="overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/60">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-zinc-800 px-5 py-4">
        <div className="min-w-0">
          <div className="flex items-center gap-3">
            <h2 className="text-xl font-semibold tracking-tight text-zinc-50">Task {task.task_id}</h2>
            <StateBadge state={task.state} />
          </div>
          <p className={`mt-1 text-sm ${outcome.tone}`}>{outcome.text}.</p>
        </div>
        <button
          onClick={download}
          disabled={!receipt}
          className="rounded-lg bg-zinc-800 px-3 py-1.5 text-[13px] text-zinc-100 ring-1 ring-zinc-700 transition hover:bg-zinc-700 active:translate-y-px disabled:opacity-40"
        >
          Download receipt (JSON)
        </button>
      </header>

      {err && <p className="px-5 pt-3 text-sm text-rose-400">{err}</p>}

      <VerifyPanel task={task} attempts={attempts} />
      <SignaturePanel chainId={chainId} taskId={task.task_id} version={`${task.state}:${task.attempts}`} />

      <div className="grid lg:grid-cols-2">
        <section className="border-zinc-800 px-5 py-4 lg:border-r">
          <h3 className="text-[13px] font-medium text-zinc-300">Terms, fixed before the work started</h3>
          <dl className="mt-2 divide-y divide-zinc-800/70">
            <Row k="Terms hash"><HashValue value={task.policy_hash} display={shortHash(task.policy_hash, 18)} /></Row>
            <Row k="Buyer"><AgentWithEns address={task.buyer} /></Row>
            <Row k="Seller"><AgentWithEns address={task.seller} /></Row>
            <Row k="Verifier">
              <span className="font-mono text-xs text-zinc-300">{task.verifier}</span>
              {foreignVerifier && (
                <p className="mt-1 text-xs text-amber-300">Not Proof402's verifier. The buyer named this contract, so Proof402 never checked this task's proofs.</p>
              )}
            </Row>
            <Row k="Target"><span className="font-mono text-xs text-zinc-300">{task.target}</span></Row>
            <Row k="Rule checked"><HashValue value={task.invariant_id} display={shortHash(task.invariant_id, 18)} /></Row>
            <Row k="Amount held"><span className="font-medium text-zinc-100">{fmt6(task.max_amount)}</span></Row>
            <Row k="Deadline"><span className="text-zinc-300">{new Date(task.deadline * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC</span></Row>
            <Row k="Opened in"><TxLink explorer={explorer} hash={task.created_tx} /> <span className="text-xs text-zinc-500">block {task.created_block}</span></Row>
          </dl>
        </section>

        <section className="border-t border-zinc-800 px-5 py-4 lg:border-t-0">
          <h3 className="text-[13px] font-medium text-zinc-300">What the contract decided</h3>
          <dl className="mt-2 divide-y divide-zinc-800/70">
            {task.state === "Captured" && (
              <>
                <Row k="Paid to seller"><span className="font-medium text-paid">{fmt6(task.payout)}</span> <span className="text-xs text-zinc-500">once, to the seller named in the terms</span></Row>
                <Row k="Fee"><span className="text-zinc-300">{fmt6(task.fee)}</span> <span className="text-xs text-zinc-500">1%, charged only on paid tasks</span></Row>
              </>
            )}
            {(task.state === "Reclaimed" || task.state === "Voided") && (
              <Row k="Returned"><span className="font-medium text-returned">{fmt6(task.refunded)}</span> <span className="text-xs text-zinc-500">to the buyer, in full</span></Row>
            )}
            {task.state === "Open" && <Row k="Status"><span className="text-held">Waiting for a valid proof</span></Row>}
            <Row k="Settled in"><TxLink explorer={explorer} hash={task.terminal_tx} /> {task.terminal_block != null && <span className="text-xs text-zinc-500">block {task.terminal_block}</span>}</Row>
            {receipt && <Row k="Verifier version"><span className="font-mono text-xs text-zinc-300">{receipt.evidence.verifier_version}</span></Row>}
            {receipt && <Row k="Receipt digest"><HashValue value={receipt.metadata.commitment_sha256} display={shortHash(receipt.metadata.commitment_sha256, 18)} /></Row>}
          </dl>
        </section>
      </div>

      <section className="border-t border-zinc-800 px-5 py-4">
        <h3 className="text-[13px] font-medium text-zinc-300">Proofs submitted</h3>
        <p className="mt-0.5 text-xs text-zinc-500">Each proof is re-run on a fresh copy of the target. A failed proof moves no money.</p>
        {attempts === null ? (
          <p className="mt-3 text-sm text-zinc-500">Loading proofs…</p>
        ) : attempts.length === 0 ? (
          <p className="mt-3 text-sm text-zinc-500">No proof submitted yet.</p>
        ) : (
          <ol className="mt-3 space-y-2">
            {attempts.map((a) => (
              <li key={`${a.tx_hash}-${a.log_index}`} className="rounded-xl bg-zinc-950/70 px-4 py-3 ring-1 ring-zinc-800">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                  <span className="text-sm text-zinc-200">Proof {a.attempt}</span>
                  <PassedBadge passed={a.passed} />
                  <span className="font-mono text-xs text-zinc-500">evidence {shortHash(a.evidence_hash, 10)}</span>
                  <TxLink explorer={explorer} hash={a.tx_hash} />
                </div>
                {a.sandbox && (
                  <p className="mt-1.5 text-xs text-zinc-500">
                    Copy {short(a.sandbox, 6)}: pool {fmt6(a.pre_balance, "CCOIN")} →{" "}
                    <span className={a.passed ? "text-refused" : "text-zinc-300"}>{fmt6(a.post_balance, "CCOIN")}</span>
                    {a.passed ? ", drained below its floor, so the rule broke" : ", the rule held"}
                  </p>
                )}
              </li>
            ))}
          </ol>
        )}
      </section>
    </article>
  );
}
