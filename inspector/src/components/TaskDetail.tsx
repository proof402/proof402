import { useEffect, useState } from "react";
import type { Attempt, ReceiptV1, Task } from "../types";
import { copy, ensName, explorerTx, fmt6, short, shortHash } from "../format";
import { PassedBadge, StateBadge } from "./Badges";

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
    <div className="grid grid-cols-[110px_1fr] items-baseline gap-3 py-1 text-sm">
      <span className="text-zinc-500">{k}</span>
      <span className="min-w-0 break-all">{children}</span>
    </div>
  );
}

function HashValue({ value, display }: { value: string; display: string }) {
  return (
    <button
      onClick={() => copy(value)}
      className="font-mono text-xs text-cyan-300/90 hover:text-cyan-200"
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
      {shortHash(hash)} ↗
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
}: {
  chainId: number;
  task: Task;
  explorer: string;
}) {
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
        if (alive) setErr("failed to load attempts/receipt");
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

  return (
    <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-mono text-lg text-zinc-100">
          task #{task.task_id}
          <span className="ml-3 text-sm text-zinc-500">chain {chainId} · escrow {short(task.escrow)}</span>
        </h2>
        <div className="flex items-center gap-2">
          <StateBadge state={task.state} />
          <button
            onClick={download}
            disabled={!receipt}
            className="rounded-lg bg-cyan-500/10 px-3 py-1.5 text-xs font-semibold text-cyan-300 ring-1 ring-cyan-500/30 hover:bg-cyan-500/20 disabled:opacity-40"
          >
            ⤓ receipt (proof402.receipt/1)
          </button>
        </div>
      </div>

      {err && <p className="mt-3 text-sm text-rose-400">{err}</p>}

      <div className="mt-5 grid gap-6 lg:grid-cols-2">
        {/* ---- commitment: terms fixed before execution ---- */}
        <section>
          <h3 className="text-xs font-semibold tracking-widest text-zinc-500 uppercase">commitment — terms fixed pre-execution</h3>
          <div className="mt-2">
            <Row k="policy hash"><HashValue value={task.policy_hash} display={task.policy_hash} /></Row>
            <Row k="buyer"><AgentWithEns address={task.buyer} /></Row>
            <Row k="seller"><AgentWithEns address={task.seller} /></Row>
            <Row k="verifier"><span className="font-mono text-xs">{task.verifier}</span></Row>
            <Row k="target (factory)"><span className="font-mono text-xs">{task.target}</span></Row>
            <Row k="invariant"><HashValue value={task.invariant_id} display={task.invariant_id} /></Row>
            <Row k="max amount"><span className="font-medium">{fmt6(task.max_amount)}</span> <span className="font-mono text-xs text-zinc-500">({task.max_amount} atomic, 6 dp)</span></Row>
            <Row k="deadline"><span className="font-mono text-xs">{new Date(task.deadline * 1000).toISOString()}</span></Row>
            <Row k="created"><TxLink explorer={explorer} hash={task.created_tx} /> <span className="text-zinc-500">block {task.created_block}</span></Row>
          </div>
        </section>

        {/* ---- outcome: what the contracts decided ---- */}
        <section>
          <h3 className="text-xs font-semibold tracking-widest text-zinc-500 uppercase">outcome — contract-decided</h3>
          <div className="mt-2">
            {task.state === "Captured" && (
              <>
                <Row k="payout"><span className="font-medium text-emerald-300">{fmt6(task.payout)}</span> <span className="font-mono text-xs text-zinc-500">→ recorded seller, exactly once</span></Row>
                <Row k="fee"><span className="text-zinc-300">{fmt6(task.fee)}</span> <span className="text-zinc-500">1% capture-only</span></Row>
              </>
            )}
            {task.state === "Reclaimed" && (
              <Row k="refunded"><span className="font-medium text-sky-300">{fmt6(task.refunded)}</span> <span className="font-mono text-xs text-zinc-500">→ buyer, full hold</span></Row>
            )}
            {task.state === "Voided" && (
              <Row k="refunded"><span className="font-medium text-zinc-300">{fmt6(task.refunded)}</span> <span className="font-mono text-xs text-zinc-500">→ buyer</span></Row>
            )}
            {task.state === "Open" && (
              <Row k="state"><span className="text-zinc-400">open — retries allowed until deadline</span></Row>
            )}
            <Row k="settlement"><TxLink explorer={explorer} hash={task.terminal_tx} /> {task.terminal_block != null && <span className="text-zinc-500">block {task.terminal_block}</span>}</Row>
            {receipt && (
              <Row k="verifier"><span className="font-mono text-xs">{receipt.evidence.verifier_version}</span></Row>
            )}
            {receipt && (
              <Row k="commit digest"><HashValue value={receipt.metadata.commitment_sha256} display={shortHash(receipt.metadata.commitment_sha256, 18)} /></Row>
            )}
          </div>
        </section>
      </div>

      {/* ---- attempts: every adjudication, with sandbox balances ---- */}
      <section className="mt-6">
        <h3 className="text-xs font-semibold tracking-widest text-zinc-500 uppercase">
          evidence — adjudication attempts (fresh sandbox per attempt)
        </h3>
        {attempts === null ? (
          <p className="mt-2 text-sm text-zinc-600">loading attempts…</p>
        ) : attempts.length === 0 ? (
          <p className="mt-2 text-sm text-zinc-600">no evidence submitted yet</p>
        ) : (
          <ol className="mt-2 space-y-2">
            {attempts.map((a) => (
              <li key={`${a.tx_hash}-${a.log_index}`} className="rounded-lg border border-zinc-800 bg-zinc-950/70 p-3">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <span className="font-mono text-xs text-zinc-400">attempt #{a.attempt}</span>
                  <PassedBadge passed={a.passed} />
                  <span className="font-mono text-xs text-zinc-500">evidence {shortHash(a.evidence_hash, 10)}</span>
                  <TxLink explorer={explorer} hash={a.tx_hash} />
                </div>
                {a.sandbox && (
                  <p className="mt-1.5 font-mono text-[11px] text-zinc-500">
                    sandbox {short(a.sandbox, 6)} · pool {fmt6(a.pre_balance, "CCOIN")} → <span className={a.passed ? "text-rose-300" : "text-zinc-400"}>{fmt6(a.post_balance, "CCOIN")}</span>
                    {a.passed ? " · invariant broken (drained below floor)" : " · invariant held"}
                  </p>
                )}
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
