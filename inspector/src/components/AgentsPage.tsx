import { AGENT_SOURCES, useAgents } from "../agents";
import type { Tab } from "../App";

/** Every agent in the ERC-8004 registry, its ENS name, and both directions of the name check — read live in the browser. */
export function AgentsPage({ go }: { go: (t: Tab) => void }) {
  const { status, agents, error } = useAgents();
  const reg = AGENT_SOURCES.registry.address;
  return (
    <div className="space-y-6">
      <section className="overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/50">
        <header className="border-b border-zinc-800 px-5 py-4">
          <h2 className="text-[15px] font-semibold text-zinc-50">Registered agents</h2>
          <p className="mt-0.5 max-w-3xl text-[13px] leading-relaxed text-zinc-400">
            Read in your browser just now: the{" "}
            <a className="text-zinc-200 underline decoration-zinc-600 underline-offset-2 hover:text-white" href={`https://sepolia.basescan.org/address/${reg}#readContract`} target="_blank" rel="noreferrer">
              ERC-8004 registry
            </a>{" "}
            lists each agent's wallet and its ENS name, and the name is resolved through the ENS Universal Resolver. A name is shown anywhere on this site only when it points back
            at the same wallet and links back to the registry entry (ENSIP-25).
          </p>
        </header>
        {status === "loading" && <p className="px-5 py-6 text-sm text-zinc-500">Resolving names…</p>}
        {status === "error" && <p className="px-5 py-6 text-sm text-refused">Could not read the registry: {error}</p>}
        {status === "ready" && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead className="text-xs text-zinc-500">
                <tr className="border-b border-zinc-800">
                  <th className="px-5 py-2.5 font-medium">Agent</th>
                  <th className="px-3 py-2.5 font-medium">ENS name</th>
                  <th className="px-3 py-2.5 font-medium">Wallet</th>
                  <th className="px-3 py-2.5 font-medium" title="The name's address record equals the registry wallet">Name points to wallet</th>
                  <th className="px-3 py-2.5 font-medium" title="ENSIP-25: agent-registration[registry][id] = 1 on the name">Name links to registry</th>
                </tr>
              </thead>
              <tbody>
                {agents.map((a) => {
                  const points = !!a.resolved && a.resolved.toLowerCase() === a.wallet.toLowerCase();
                  return (
                    <tr key={a.agentId} className="border-b border-zinc-800/60 last:border-0">
                      <td className="px-5 py-3">
                        <p className="text-zinc-100">#{a.agentId}</p>
                        {a.description && <p className="mt-0.5 max-w-xs truncate text-xs text-zinc-500">{a.description}</p>}
                      </td>
                      <td className="px-3 py-3">
                        {a.name ? (
                          <a className="text-cyan-300 hover:underline" href={`https://app.ens.domains/${a.name}`} target="_blank" rel="noreferrer">
                            {a.name}
                          </a>
                        ) : (
                          <span className="text-zinc-500">none</span>
                        )}
                        <p className="text-xs text-zinc-500">{a.network}</p>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 font-mono text-xs text-zinc-300" title={a.wallet}>
                        {a.wallet.slice(0, 8)}…{a.wallet.slice(-6)}
                      </td>
                      <td className="px-3 py-3"><Check ok={points} /></td>
                      <td className="px-3 py-3"><Check ok={a.ensip25} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-zinc-800 bg-zinc-900/30 px-5 py-4">
        <div className="max-w-2xl">
          <h2 className="text-[15px] font-semibold text-zinc-50">Run an agent under your own ENS name</h2>
          <p className="mt-0.5 text-[13px] leading-relaxed text-zinc-400">
            Give it a subname with a resolver of its own. Its wallet can update only the records you choose, and you can take that back at any time. You sign
            everything in your wallet; Proof402 never holds a key to your name.
          </p>
        </div>
        <button onClick={() => go("name")} className="rounded-lg bg-cyan-400 px-4 py-2 text-sm font-semibold text-zinc-950 hover:bg-cyan-300">
          Set up a name
        </button>
      </section>
    </div>
  );
}

function Check({ ok }: { ok: boolean }) {
  return ok ? (
    <span className="inline-flex items-center gap-1.5 text-paid">
      <span className="h-1.5 w-1.5 rounded-full bg-paid" /> yes
    </span>
  ) : (
    <span className="inline-flex items-center gap-1.5 text-refused">
      <span className="h-1.5 w-1.5 rounded-full bg-refused" /> no
    </span>
  );
}
