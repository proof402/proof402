import { useEffect, useState } from "react";
import type { SigResult } from "../signature";

/** Checks the signature on this task's API answer: secp256k1 and ML-DSA-65, both from the published key. */
export function SignaturePanel({ chainId, taskId, version }: { chainId: number; taskId: number; version: string }) {
  const [res, setRes] = useState<SigResult | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => setRes(null), [taskId, version]);

  const run = async () => {
    setBusy(true);
    try {
      const { checkSignedAnswer } = await import("../signature");
      setRes(await checkSignedAnswer(`/v1/tasks/${chainId}/${taskId}`));
    } catch (e) {
      setRes({ keyid: "", signer: "", secp256k1: false, mldsa65: false, error: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };
  const ok = res && !res.error && res.secp256k1 && res.mldsa65;

  return (
    <section className="border-t border-zinc-800 px-5 py-4" aria-busy={busy}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h3 className="text-[13px] font-medium text-zinc-300">Signed by the index</h3>
          <p className="mt-0.5 text-xs leading-relaxed text-zinc-500">
            Every API answer carries two signatures over the exact bytes: secp256k1 (Ethereum's scheme) and ML-DSA-65 (post-quantum). If the index ever
            disagrees with the chain, the signed answer proves what it said.{" "}
            <a className="underline decoration-zinc-700 hover:text-zinc-300" href="/.well-known/proof402-keys.json">
              Published keys
            </a>
          </p>
        </div>
        <button onClick={run} disabled={busy} className="rounded-lg px-3 py-1.5 text-[13px] text-zinc-200 ring-1 ring-zinc-700 hover:bg-zinc-900 disabled:opacity-50">
          {busy ? "Checking…" : res ? "Check again" : "Check the signatures"}
        </button>
      </div>
      {res && (
        <ul className="mt-3 space-y-1 text-xs" aria-live="polite">
          {res.error ? (
            <li className="text-rose-300">✗ {res.error}</li>
          ) : (
            <>
              <li className={res.secp256k1 ? "text-emerald-300" : "text-rose-300"}>
                {res.secp256k1 ? "✓" : "✗"} secp256k1 signature recovers to <span className="font-mono">{res.signer}</span>
              </li>
              <li className={res.mldsa65 ? "text-emerald-300" : "text-rose-300"}>
                {res.mldsa65 ? "✓" : "✗"} ML-DSA-65 signature verifies under key <span className="font-mono">{res.keyid}</span>
              </li>
              {ok && <li className="text-zinc-500">Both hold: this answer came from Proof402's index, unchanged.</li>}
            </>
          )}
        </ul>
      )}
    </section>
  );
}
