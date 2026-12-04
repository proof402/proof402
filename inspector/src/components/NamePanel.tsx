import { useEffect, useMemo, useState } from "react";
import { createPublicClient, createWalletClient, custom, http, type Address, type Hex } from "viem";
import { mainnet } from "viem/chains";
import { normalize } from "viem/ens";
import { useAgents } from "../agents";
import {
  ENSV2,
  delegatedKeys,
  labelId,
  erc7930,
  applyPack,
  planFleet,
  registryAbi,
  revokeStep,
  splitAgentName,
  type FleetMember,
  type FleetStep,
  type RecordPack,
  type Step,
} from "../ensv2";

const RPC = "https://ethereum-rpc.publicnode.com";
const pc = createPublicClient({ chain: mainnet, transport: http(RPC) });
const REGISTRY = { chainId: 84532, address: "0x8063564c4d1d4a69a246db493e0f43473bb4a96a" };
const SITE = "https://proof402.isworking.dev";
const KEYS = ["agent-endpoint[web]", "agent-context"] as const;
const tx = (h: string) => `https://etherscan.io/tx/${h}`;
const addrLink = (a: string) => `https://etherscan.io/address/${a}`;

type Eth = { request: (a: { method: string; params?: unknown[] }) => Promise<unknown> };
const eth = () => (window as unknown as { ethereum?: Eth }).ethereum;

type Check = {
  label: string;
  name: string;
  wallet: string;
  resolver: string | null;
  resolves: boolean;
  ensip25: boolean;
  ownResolver: boolean;
  keys: { key: string; granted: boolean }[];
};

export function NamePanel() {
  const { agents } = useAgents();
  const [account, setAccount] = useState<Address | null>(null);
  const [batch, setBatch] = useState<boolean | null>(null);
  const [parent, setParent] = useState("");
  const [picked, setPicked] = useState<Record<number, boolean>>({});
  const [keys, setKeys] = useState<Record<string, boolean>>({ "agent-endpoint[web]": true, "agent-context": true });
  const [plan, setPlan] = useState<FleetStep[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<{ title: string; hash: string }[]>([]);
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [packInfo, setPackInfo] = useState<number | null>(null);
  const [usePack, setUsePack] = useState(false);
  const [estimate, setEstimate] = useState<string | null>(null);
  const [primary, setPrimary] = useState<string | null>(null);
  const [owner, setOwner] = useState<{ name: string; status: "checking" | "yours" | "other" | "none" | "invalid"; who?: string } | null>(null);

  // The name typed in: is it a .eth name in ENSv2, and does the connected wallet own it?
  useEffect(() => {
    const raw = parent.trim().replace(/^\.+/, "");
    if (!raw) return setOwner(null);
    let name: string;
    try {
      name = normalize(raw);
    } catch {
      return setOwner({ name: raw, status: "invalid" });
    }
    const parts = name.split(".");
    if (parts.length !== 2 || parts[1] !== "eth") return setOwner({ name, status: "invalid" });
    setOwner({ name, status: "checking" });
    let live = true;
    const t = setTimeout(async () => {
      try {
        const who = (await pc.readContract({ address: ENSV2.ethRegistry, abi: registryAbi, functionName: "getOwner", args: [labelId(parts[0])] })) as Address;
        if (!live) return;
        if (/^0x0{40}$/i.test(who)) setOwner({ name, status: "none" });
        else setOwner({ name, status: account && who.toLowerCase() === account.toLowerCase() ? "yours" : "other", who });
      } catch {
        if (live) setOwner({ name, status: "none" });
      }
    }, 350);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [parent, account]);

  const members: FleetMember[] = useMemo(
    () =>
      agents
        .filter((a) => picked[a.agentId] ?? a.agentId === agents[agents.length - 1]?.agentId)
        .map((a) => {
          const label = (a.name.split(".")[0] || `agent${a.agentId}`).toLowerCase();
          return {
            label,
            spec: {
              wallet: a.wallet as Address,
              registry: { ...REGISTRY, agentId: a.agentId },
              texts: {
                "agent-context": JSON.stringify({ protocol: "proof402", agentId: a.agentId, registry: `eip155:84532:${REGISTRY.address}`, alsoKnownAs: a.name }),
                "agent-endpoint[web]": `${SITE}/#tasks`,
                ...(a.description ? { description: a.description } : {}),
              },
              delegateKeys: KEYS.filter((k) => keys[k]),
            },
          };
        }),
    [agents, picked, keys],
  );

  const wallet = () => createWalletClient({ chain: mainnet, transport: custom(eth()!) });

  async function connect() {
    setError(null);
    if (!eth()) return setError("No browser wallet found. Open this page in a browser with a wallet extension.");
    const [a] = (await eth()!.request({ method: "eth_requestAccounts" })) as Address[];
    const chain = (await eth()!.request({ method: "eth_chainId" })) as string;
    if (chain !== "0x1") await eth()!.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x1" }] });
    setAccount(a);
    // The wallet's primary name (ENS reverse record, through the Universal Resolver) is offered
    // as a suggestion; any other .eth name can be typed in.
    pc.getEnsName({ address: a })
      .then((n) => setPrimary(n && /^[^.]+\.eth$/.test(n) ? n : null))
      .catch(() => setPrimary(null));
    try {
      const caps = (await wallet().getCapabilities({ account: a })) as Record<string, { atomic?: { status?: string } }>;
      const c = caps?.[1] ?? caps?.["0x1" as unknown as number];
      setBatch(!!c?.atomic && c.atomic.status !== "unsupported");
    } catch {
      setBatch(false);
    }
  }

  async function review() {
    setError(null);
    setPlan(null);
    setChecks(null);
    try {
      const p = normalize(parent.trim().replace(/^\.+/, ""));
      splitAgentName(`x.${p}`);
      if (!members.length) throw new Error("pick at least one agent");
      setBusy("reading your name onchain…");
      const pack = usePack ? ((await fetch(`/ensv2/${p}.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null)) as RecordPack | null) : null;
      setPackInfo(pack ? Object.values(pack.names).reduce((n, x) => n + Object.keys(x.data).filter((k) => /^accounts\[\d+\]\[/.test(k)).length, 0) : 0);
      const steps = await planFleet(pc, p, account!, applyPack(members, pack));
      setPlan(steps);
      // Gas measured on a mainnet fork (ensv2:fleet); the resolver step grows with the signed record pack.
      const GAS: Record<string, number> = { subregistry: 260_000, attach: 60_000, resolver: pack ? 1_550_000 : 670_000, register: 152_000, delegate: 150_000 };
      const gas = steps.filter((s) => !s.done).reduce((n, s) => n + (GAS[s.id.split(":")[1]] ?? 150_000), 0);
      const gp = await pc.getGasPrice();
      setEstimate(`≈ ${(gas / 1e6).toFixed(2)}M gas · ≈ ${((gas * Number(gp)) / 1e18).toFixed(5)} ETH at ${(Number(gp) / 1e9).toFixed(2)} gwei now`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  async function send(steps: Step[]) {
    const todo = steps.filter((s) => !s.done);
    if (!todo.length) return;
    const wc = wallet();
    if (batch) {
      setBusy(`one signature for ${todo.length} calls…`);
      const { id } = await wc.sendCalls({ account: account!, calls: todo.map((s) => ({ to: s.to, data: s.data })) });
      setBusy("waiting for the batch to be included…");
      const st = await wc.waitForCallsStatus({ id, timeout: 300_000 });
      if (st.status !== "success") throw new Error(`batch ${st.status}`);
      const hashes = (st.receipts ?? []).map((r) => r.transactionHash);
      setSent((x) => [...x, ...hashes.map((h) => ({ title: `batch (${todo.length} calls)`, hash: h }))]);
    } else {
      for (const [i, s] of todo.entries()) {
        setBusy(`signature ${i + 1} of ${todo.length}: ${s.title}`);
        const hash = await wc.sendTransaction({ account: account!, chain: mainnet, to: s.to, data: s.data as Hex });
        await pc.waitForTransactionReceipt({ hash });
        setSent((x) => [...x, { title: s.title, hash }]);
      }
    }
  }

  async function run() {
    setError(null);
    try {
      await send(plan!);
      setBusy("verifying…");
      await verify();
    } catch (e) {
      setError(e instanceof Error ? (e as { shortMessage?: string }).shortMessage ?? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  async function verify() {
    const p = normalize(parent.trim());
    const parentLabel = p.split(".")[0];
    const parentResolver = await pc.readContract({ address: ENSV2.ethRegistry, abi: registryAbi, functionName: "getResolver", args: [parentLabel] });
    const sub = await pc.readContract({ address: ENSV2.ethRegistry, abi: registryAbi, functionName: "getSubregistry", args: [parentLabel] });
    const out: Check[] = [];
    for (const m of members) {
      const name = `${m.label}.${p}`;
      const resolver = sub === "0x0000000000000000000000000000000000000000" ? null : await pc.readContract({ address: sub, abi: registryAbi, functionName: "getResolver", args: [m.label] }).catch(() => null);
      const key = `agent-registration[${erc7930(REGISTRY.chainId, REGISTRY.address)}][${m.spec.registry.agentId}]`;
      const [addr, rec] = await Promise.all([pc.getEnsAddress({ name }).catch(() => null), pc.getEnsText({ name, key }).catch(() => null)]);
      const realResolver = resolver && resolver !== "0x0000000000000000000000000000000000000000" ? (resolver as Address) : null;
      out.push({
        label: m.label,
        name,
        wallet: m.spec.wallet,
        resolver: realResolver,
        resolves: !!addr && addr.toLowerCase() === m.spec.wallet.toLowerCase(),
        ensip25: rec === "1",
        ownResolver: !!realResolver && realResolver.toLowerCase() !== parentResolver.toLowerCase(),
        keys: realResolver ? await delegatedKeys(pc, realResolver, m.spec.wallet, [...KEYS]) : [],
      });
    }
    setChecks(out);
  }

  async function revoke(c: Check, key: string) {
    setError(null);
    try {
      await send([revokeStep(c.resolver as Address, key, c.wallet as Address)]);
      await verify();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  const pending = plan?.filter((s) => !s.done) ?? [];
  const ok = (b: boolean) => (b ? <span className="text-emerald-400">✓</span> : <span className="text-rose-400">✗</span>);

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-5">
        <h2 className="text-lg font-bold text-zinc-100">Name your agents with your own ENS name — without handing it over</h2>
        <p className="mt-1 text-sm text-zinc-400">
          Each agent gets <span className="font-mono text-zinc-300">agent.yourname.eth</span> with a resolver of its own, and its wallet may edit{" "}
          <b className="text-zinc-200">only the records you pick</b> (say, its endpoint) — not its address, not other records, not your name. You can revoke
          that any time. ENSv2 Enhanced Access Control does the enforcing; you sign everything in your own wallet and pay the gas, and Proof402 never
          holds a key to your name.
        </p>
        <ol className="mt-3 grid gap-1 text-xs text-zinc-400 sm:grid-cols-2">
          <li>1 · a subname registry for your name, owned by you (once)</li>
          <li>2 · a resolver per agent, records written as it is deployed</li>
          <li>3 · the agent name, registered to you</li>
          <li>4 · key-limited edit rights for the agent's own wallet</li>
        </ol>
      </div>

      <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-5 space-y-4">
        {!account ? (
          <button onClick={connect} className="rounded-lg bg-cyan-500 px-4 py-2 text-sm font-semibold text-zinc-950 hover:bg-cyan-400">
            Connect wallet (Ethereum mainnet)
          </button>
        ) : (
          <p className="text-xs text-zinc-400">
            connected <span className="font-mono text-zinc-200">{account}</span> ·{" "}
            {batch ? <span className="text-emerald-300">your wallet batches calls: one signature for everything</span> : "one signature per step"}
          </p>
        )}

        <div>
          <label htmlFor="ens-parent" className="block text-sm text-zinc-300">
            Your ENSv2 name
          </label>
          <input
            id="ens-parent"
            value={parent}
            onChange={(e) => setParent(e.target.value)}
            placeholder="yourname.eth"
            autoComplete="off"
            spellCheck={false}
            aria-describedby="ens-parent-status"
            className="mt-1 w-full rounded-lg bg-black/50 px-3 py-2 font-mono text-sm text-zinc-100 ring-1 ring-zinc-700 focus:outline-none focus:ring-cyan-500"
          />
          <p id="ens-parent-status" className="mt-1 min-h-4 text-xs" aria-live="polite">
            {owner?.status === "checking" && <span className="text-zinc-500">Checking {owner.name} in ENSv2…</span>}
            {owner?.status === "yours" && <span className="text-emerald-300">✓ {owner.name} is owned by your connected wallet</span>}
            {owner?.status === "other" && (
              <span className="text-amber-300">
                {owner.name} is owned by {owner.who!.slice(0, 8)}…{owner.who!.slice(-4)}
                {account ? ", not your connected wallet: only its owner can add agent names under it" : ". Connect that wallet to add agent names under it"}
              </span>
            )}
            {owner?.status === "none" && <span className="text-zinc-400">{owner.name} is not registered in ENSv2 on Ethereum mainnet</span>}
            {owner?.status === "invalid" && <span className="text-rose-300">Enter a .eth name with one label, like yourname.eth</span>}
          </p>
          {primary && primary !== owner?.name && (
            <button
              type="button"
              onClick={() => setParent(primary)}
              className="mt-1 rounded-md px-2 py-1 text-xs text-cyan-300 ring-1 ring-cyan-500/30 hover:bg-cyan-500/10"
            >
              Use your primary name, {primary}
            </button>
          )}
        </div>

        <div>
          <p className="text-sm text-zinc-300">Agents (from the live ERC-8004 registry)</p>
          <div className="mt-1 space-y-1">
            {agents.map((a) => {
              const label = (a.name.split(".")[0] || `agent${a.agentId}`).toLowerCase();
              return (
                <label key={a.agentId} className="flex items-center gap-2 font-mono text-xs text-zinc-300">
                  <input type="checkbox" checked={picked[a.agentId] ?? a.agentId === agents[agents.length - 1]?.agentId} onChange={(e) => setPicked({ ...picked, [a.agentId]: e.target.checked })} />
                  <span className="text-cyan-300">
                    {label}.{parent || "yourname.eth"}
                  </span>
                  <span className="text-zinc-500">
                    → #{a.agentId} {a.wallet.slice(0, 8)}…{a.wallet.slice(-4)}
                  </span>
                </label>
              );
            })}
          </div>
        </div>

        <div>
          <p className="text-sm text-zinc-300">The agent's own wallet may edit</p>
          <div className="mt-1 flex flex-wrap gap-3">
            {KEYS.map((k) => (
              <label key={k} className="flex items-center gap-1.5 font-mono text-xs text-zinc-300">
                <input type="checkbox" checked={keys[k]} onChange={(e) => setKeys({ ...keys, [k]: e.target.checked })} />
                {k}
              </label>
            ))}
          </div>
          <label className="mt-2 flex items-center gap-1.5 text-xs text-zinc-400">
            <input type="checkbox" checked={usePack} onChange={(e) => setUsePack(e.target.checked)} />
            also write the agents' signed owned-account consents (ENSIP-28) and payment preferences (ENSIP-31) — roughly doubles the gas
          </label>
          <p className="mt-1 text-[11px] text-zinc-500">Everything else on the name (address, ENSIP-25 link, description) stays yours alone.</p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            disabled={!account || !parent || !!busy || owner?.status === "invalid"}
            onClick={review}
            className="rounded-lg bg-zinc-800 px-4 py-2 text-sm font-semibold text-zinc-100 ring-1 ring-zinc-700 hover:bg-zinc-700 disabled:opacity-40"
          >
            Review transactions
          </button>
          <button
            disabled={!parent || !!busy || !agents.length}
            onClick={() => verify().catch((e) => setError(String(e)))}
            className="rounded-lg px-4 py-2 text-sm text-zinc-400 ring-1 ring-zinc-800 hover:text-zinc-200 disabled:opacity-40"
          >
            Check current state
          </button>
        </div>
        {busy && <p className="text-xs text-cyan-300">{busy}</p>}
        {error && <p className="text-xs text-rose-300">{error}</p>}
      </div>

      {plan && (
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-5">
          <h3 className="text-sm font-semibold text-zinc-200">
            {pending.length ? `${pending.length} call${pending.length > 1 ? "s" : ""} to sign` : "Everything is already onchain"}
            {pending.length > 0 && <span className="ml-2 font-normal text-zinc-500">{batch ? "· one signature" : `· ${pending.length} signatures`}</span>}
          </h3>
          <p className="mt-1 text-xs text-zinc-500">
            {estimate && <span className="mr-2 text-zinc-300">{estimate}.</span>}
            {!usePack
              ? "Lean setup: address, ENSIP-25 link, endpoint, context, description."
              : packInfo
              ? `Includes the agents' signed record pack: ${packInfo} owned-account consents (ENSIP-28), payment preferences (ENSIP-31), links to both agent registries.`
              : "No signed record pack for this name: owned accounts (ENSIP-28) and payment preferences (ENSIP-31) need each account's own signature — the agents' operator publishes them."}
          </p>
          <ol className="mt-3 space-y-2">
            {plan.map((s) => (
              <li key={s.id} className={`rounded-lg p-3 ring-1 ${s.done ? "bg-zinc-950/40 ring-zinc-800 opacity-60" : "bg-black/40 ring-zinc-800"}`}>
                <p className="text-sm text-zinc-100">
                  {s.done && <span className="mr-1 text-emerald-400">✓ done ·</span>}
                  {s.title}
                </p>
                <p className="mt-0.5 text-xs text-zinc-400">{s.detail}</p>
                <p className="mt-1 font-mono text-[11px] text-zinc-500">
                  to{" "}
                  <a className="underline decoration-zinc-700" href={addrLink(s.to)} target="_blank" rel="noreferrer">
                    {s.to}
                  </a>
                  {s.produces && <> · creates {s.produces}</>}
                </p>
              </li>
            ))}
          </ol>
          {pending.length > 0 && (
            <button onClick={run} disabled={!!busy} className="mt-4 rounded-lg bg-cyan-500 px-4 py-2 text-sm font-semibold text-zinc-950 hover:bg-cyan-400 disabled:opacity-40">
              Sign {batch ? "once" : `${pending.length} transactions`} and create the names
            </button>
          )}
        </div>
      )}

      {sent.length > 0 && (
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4 text-xs text-zinc-400">
          {sent.map((s) => (
            <p key={s.hash}>
              ✓ {s.title} ·{" "}
              <a className="font-mono text-cyan-300 hover:underline" href={tx(s.hash)} target="_blank" rel="noreferrer">
                {s.hash.slice(0, 12)}…
              </a>
            </p>
          ))}
        </div>
      )}

      {checks && (
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-5">
          <h3 className="text-sm font-semibold text-zinc-200">Read live from Ethereum mainnet</h3>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-zinc-500">
                <tr>
                  <th className="py-1 pr-3 font-medium">name</th>
                  <th className="py-1 pr-3 font-medium">→ agent wallet</th>
                  <th className="py-1 pr-3 font-medium">ENSIP-25</th>
                  <th className="py-1 pr-3 font-medium">own resolver</th>
                  <th className="py-1 pr-3 font-medium">agent may edit</th>
                </tr>
              </thead>
              <tbody className="font-mono text-zinc-300">
                {checks.map((c) => (
                  <tr key={c.name} className="border-t border-zinc-800/70 align-top">
                    <td className="py-1.5 pr-3 text-cyan-300">
                      {c.name}
                      {!c.resolver && <p className="font-sans text-[11px] text-zinc-500">not created yet</p>}
                    </td>
                    <td className="py-1.5 pr-3">{ok(c.resolves)}</td>
                    <td className="py-1.5 pr-3">{ok(c.ensip25)}</td>
                    <td className="py-1.5 pr-3">
                      {ok(c.ownResolver)}
                      {c.resolver && (
                        <a className="ml-1 text-zinc-500 underline decoration-zinc-700" href={addrLink(c.resolver)} target="_blank" rel="noreferrer">
                          {c.resolver.slice(0, 8)}…
                        </a>
                      )}
                    </td>
                    <td className="py-1.5 pr-3 space-y-0.5">
                      {c.keys.map((k) => (
                        <div key={k.key} className="flex items-center gap-2">
                          {ok(k.granted)} {k.key}
                          {k.granted && account && (
                            <button onClick={() => revoke(c, k.key)} disabled={!!busy} className="rounded px-1.5 text-[10px] text-rose-300 ring-1 ring-rose-500/30 hover:bg-rose-500/10">
                              revoke
                            </button>
                          )}
                        </div>
                      ))}
                      {!c.keys.length && <span className="text-zinc-500">—</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-[11px] text-zinc-500">
            The site's Agents table shows these names once each agent's registry entry lists its new name (signed by the agent's own key, on Base Sepolia).
          </p>
        </div>
      )}
    </div>
  );
}
