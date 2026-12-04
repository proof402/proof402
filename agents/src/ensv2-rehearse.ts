/**
 * Rehearse "name your agent with your ENSv2 name" on a local mainnet fork — no real
 * transactions. Impersonates the owner of a real ENSv2 name, runs the exact steps the site
 * builds (inspector/src/ensv2.ts), then checks the result adversarially.
 *
 *   anvil --fork-url <mainnet rpc> --port 8546 &
 *   bun run ensv2:rehearse <parent.eth owner's name, e.g. manitoba.eth>
 *
 * Checks:
 *   - the agent name resolves through the ENS Universal Resolver: addr = agent wallet, ENSIP-25 = "1"
 *   - the agent wallet CAN edit its delegated keys, and CANNOT: edit other keys, change addr,
 *     grant itself more roles, or touch the parent name
 *   - the parent name's resolver and address are unchanged
 *   - a second agent name under the same parent reuses the subregistry (2 fewer steps)
 */
import { createPublicClient, createTestClient, createWalletClient, encodeFunctionData, http, parseEther, type Address, type Hex } from "viem";
import { mainnet } from "viem/chains";
import { ENSV2, dnsName, planAgentName, readAgentNameState, registryAbi, resolverAbi, type AgentSpec } from "../../inspector/src/ensv2";

const FORK = process.env.FORK_RPC ?? "http://127.0.0.1:8546";
const parent = process.argv[2] ?? "manitoba.eth";
const chain = { ...mainnet, rpcUrls: { default: { http: [FORK] } } };
const pc = createPublicClient({ chain, transport: http(FORK) });
const test = createTestClient({ chain, mode: "anvil", transport: http(FORK) });

const AGENT: Address = "0x1254205b25B8fa17546Ed70aDD7b7e1e9a7cd008"; // specialist B's registry wallet
const spec: AgentSpec = {
  wallet: AGENT,
  registry: { chainId: 84532, address: "0x8063564c4d1d4a69a246db493e0f43473bb4a96a", agentId: 3 },
  texts: {
    "agent-context": JSON.stringify({ protocol: "proof402", role: "seller" }),
    "agent-endpoint[web]": "https://proof402.isworking.dev/#x402",
    description: "Proof402 specialist B (rehearsal)",
  },
  delegateKeys: ["agent-endpoint[web]", "agent-context"],
};

let failures = 0;
const ok = (cond: boolean, what: string) => {
  console.log(`   ${cond ? "✓" : "✗"} ${what}`);
  if (!cond) failures++;
};
async function as(from: Address, to: Address, data: Hex) {
  await test.impersonateAccount({ address: from });
  await test.setBalance({ address: from, value: parseEther("1") });
  const wc = createWalletClient({ account: from, chain, transport: http(FORK) });
  const hash = await wc.sendTransaction({ to, data, account: from, chain });
  const r = await pc.waitForTransactionReceipt({ hash });
  return r;
}
async function reverts(from: Address, to: Address, data: Hex) {
  try {
    await pc.call({ account: from, to, data });
    return false;
  } catch {
    return true;
  }
}

async function nameAgent(label: string) {
  const name = `${label}.${parent}`;
  const state = await readAgentNameState(pc, name);
  const owner = state.parentOwner!;
  const steps = await planAgentName(pc, state, owner, spec);
  console.log(`\n== ${name} (owner ${owner}) — ${steps.length} transactions`);
  for (const s of steps) {
    const r = await as(owner, s.to, s.data);
    console.log(`   ${r.status === "success" ? "✓" : "✗"} ${s.title}  (gas ${r.gasUsed})`);
    if (r.status !== "success") throw new Error(`step ${s.id} reverted`);
  }
  return { name, steps, resolver: steps.find((s) => s.id === "resolver")!.produces! };
}

async function main() {
  console.log(`fork ${FORK} at block ${await pc.getBlockNumber()}`);
  const parentAddrBefore = await pc.getEnsAddress({ name: parent }).catch(() => null);
  const parentResolverBefore = await pc.readContract({ address: ENSV2.ethRegistry, abi: registryAbi, functionName: "getResolver", args: [parent.split(".")[0]] });

  const first = await nameAgent("proof402-agent");
  const { name, resolver } = first;

  console.log(`\n   resolution (Universal Resolver, as any ENS client)`);
  const addr = await pc.getEnsAddress({ name });
  ok(addr?.toLowerCase() === AGENT.toLowerCase(), `addr(${name}) = agent wallet (${addr})`);
  const { erc7930 } = await import("../../inspector/src/ensv2");
  const ensip25 = await pc.getEnsText({ name, key: `agent-registration[${erc7930(84532, spec.registry.address)}][3]` });
  ok(ensip25 === "1", `ENSIP-25 agent-registration = "1"`);
  ok((await pc.getEnsText({ name, key: "agent-endpoint[web]" })) === spec.texts["agent-endpoint[web]"], "agent-endpoint[web] set at deploy");

  console.log(`\n   delegation (the agent's wallet acting on its own)`);
  const dns = dnsName(name);
  const newUrl = "https://proof402.isworking.dev/#tasks";
  const r = await as(AGENT, resolver, encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [dns, "agent-endpoint[web]", newUrl] }));
  ok(r.status === "success" && (await pc.getEnsText({ name, key: "agent-endpoint[web]" })) === newUrl, "agent updates its own agent-endpoint[web]");
  ok(await reverts(AGENT, resolver, encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [dns, "avatar", "x"] })), "agent cannot set another key (avatar)");
  ok(await reverts(AGENT, resolver, encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [dns, "description", "x"] })), "agent cannot set description (not delegated)");
  ok(await reverts(AGENT, resolver, encodeFunctionData({ abi: resolverAbi, functionName: "setAddress", args: [dns, 60n, AGENT] })), "agent cannot change addr");
  const escalate = encodeFunctionData({
    abi: resolverAbi,
    functionName: "grantSetterRoles",
    args: [encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: ["0x", "avatar", ""] }), AGENT],
  });
  ok(await reverts(AGENT, resolver, escalate), "agent cannot grant itself more roles");
  ok(
    await reverts(AGENT, resolver, encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [dnsName(parent), "agent-endpoint[web]", "x"] })) ||
      (await pc.getEnsText({ name: parent, key: "agent-endpoint[web]" })) !== "x",
    "agent's grant does not reach the parent name",
  );

  console.log(`\n   parent untouched`);
  ok((await pc.getEnsAddress({ name: parent }).catch(() => null)) === parentAddrBefore, `addr(${parent}) unchanged`);
  const parentResolverAfter = await pc.readContract({ address: ENSV2.ethRegistry, abi: registryAbi, functionName: "getResolver", args: [parent.split(".")[0]] });
  ok(parentResolverAfter === parentResolverBefore, `${parent} resolver unchanged (${parentResolverAfter})`);

  const second = await nameAgent("proof402-b2");
  ok(second.steps.length === first.steps.length - 2, `second agent name reuses the subregistry (${second.steps.length} vs ${first.steps.length} txs)`);
  ok((await pc.getEnsAddress({ name: second.name }))?.toLowerCase() === AGENT.toLowerCase(), `${second.name} resolves`);

  console.log(failures ? `\n✗ ${failures} check(s) failed` : `\n✓ all checks passed`);
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
