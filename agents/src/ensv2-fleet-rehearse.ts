/**
 * Rehearse the site's "Name your agent" fleet plan for a real ENSv2 name on a mainnet fork:
 * exactly the calls the page would send (planFleet, members built the same way), executed as
 * the name's owner, then verified and priced. No real transactions.
 *
 *   anvil --fork-url <mainnet rpc> --port 8546 &   bun run ensv2:fleet <yourname.eth>
 */
import { createPublicClient, createTestClient, createWalletClient, http, parseEther, type Address, type Hex } from "viem";
import { baseSepolia, mainnet } from "viem/chains";
import { applyPack, delegatedKeys, erc7930, planFleet, readAgentNameState, registryAbi, ENSV2, type FleetMember, type RecordPack } from "../../inspector/src/ensv2";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { decodeAbiParameters, decodeFunctionResult, encodeFunctionData, namehash, toHex, verifyTypedData } from "viem";
import { packetToBytes } from "viem/ens";
import { REPO_ROOT } from "./env";

const FORK = process.env.FORK_RPC ?? "http://127.0.0.1:8546";
const parent = process.argv[2]!;
const chain = { ...mainnet, rpcUrls: { default: { http: [FORK] } } };
const pc = createPublicClient({ chain, transport: http(FORK) });
const test = createTestClient({ chain, mode: "anvil", transport: http(FORK) });
const live = createPublicClient({ chain: mainnet, transport: http("https://ethereum-rpc.publicnode.com") });
const sep = createPublicClient({ chain: baseSepolia, transport: http() });
const REG = { chainId: 84532, address: "0x8063564c4d1d4a69a246db493e0f43473bb4a96a" as Address };
const regAbi = [
  { type: "function", name: "nextAgentId", inputs: [], outputs: [{ type: "uint256" }], stateMutability: "view" },
  { type: "function", name: "tokenURI", inputs: [{ type: "uint256" }], outputs: [{ type: "string" }], stateMutability: "view" },
  { type: "function", name: "getAgentWallet", inputs: [{ type: "uint256" }], outputs: [{ type: "address" }], stateMutability: "view" },
] as const;
const KEYS = ["agent-endpoint[web]", "agent-context"];
const dataAbi = [{ type: "function", name: "data", inputs: [{ type: "bytes32" }, { type: "string" }], outputs: [{ type: "bytes" }], stateMutability: "view" }] as const;
const urAbi = [{ type: "function", name: "resolve", inputs: [{ type: "bytes" }, { type: "bytes" }], outputs: [{ type: "bytes" }, { type: "address" }], stateMutability: "view" }] as const;
/** ENSIP-24 data(node,key) read the way ENS clients do: Universal Resolver → resolve(name, call). */
async function ensData(name: string, key: string): Promise<Hex> {
  const call = encodeFunctionData({ abi: dataAbi, functionName: "data", args: [namehash(name), key] });
  const [ret] = await pc.readContract({ address: "0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe", abi: urAbi, functionName: "resolve", args: [toHex(packetToBytes(name)), call] });
  return decodeFunctionResult({ abi: dataAbi, functionName: "data", data: ret });
}

async function members(): Promise<FleetMember[]> {
  const next = Number(await sep.readContract({ address: REG.address, abi: regAbi, functionName: "nextAgentId" }));
  const out: FleetMember[] = [];
  for (let id = 1; id < next; id++) {
    const uri = await sep.readContract({ address: REG.address, abi: regAbi, functionName: "tokenURI", args: [BigInt(id)] });
    const wallet = await sep.readContract({ address: REG.address, abi: regAbi, functionName: "getAgentWallet", args: [BigInt(id)] });
    const file = JSON.parse(Buffer.from(uri.slice(29), "base64").toString()) as { description?: string; services?: { name: string; endpoint: string }[] };
    const name = file.services?.find((s) => s.name === "ENS")?.endpoint ?? `agent${id}`;
    out.push({
      label: name.split(".")[0].toLowerCase(),
      spec: {
        wallet,
        registry: { ...REG, agentId: id },
        texts: {
          "agent-context": JSON.stringify({ protocol: "proof402", agentId: id, registry: `eip155:84532:${REG.address}`, alsoKnownAs: name }),
          "agent-endpoint[web]": "https://proof402.isworking.dev/#tasks",
          ...(file.description ? { description: file.description } : {}),
        },
        delegateKeys: KEYS,
      },
    });
  }
  return out;
}

async function main() {
  const packPath = join(REPO_ROOT, "inspector", "public", "ensv2", `${parent}.json`);
  const pack = existsSync(packPath) ? (JSON.parse(readFileSync(packPath, "utf8")) as RecordPack) : null;
  const ms = applyPack(await members(), pack);
  console.log(pack ? `record pack: ${packPath}` : "no record pack (texts only)");
  const st = await readAgentNameState(pc, `${ms[0].label}.${parent}`);
  const owner = st.parentOwner!;
  const steps = await planFleet(pc, parent, owner, ms);
  const todo = steps.filter((s) => !s.done);
  console.log(`${parent} owner ${owner} · ${ms.map((m) => m.label).join(", ")} · ${todo.length} calls`);
  await test.impersonateAccount({ address: owner });
  const bal = await pc.getBalance({ address: owner });
  await test.setBalance({ address: owner, value: bal + parseEther("1") });
  const wc = createWalletClient({ account: owner, chain, transport: http(FORK) });
  let gas = 0n;
  for (const s of todo) {
    const hash = await wc.sendTransaction({ account: owner, chain, to: s.to, data: s.data as Hex });
    const r = await pc.waitForTransactionReceipt({ hash });
    gas += r.gasUsed;
    console.log(`  ${r.status === "success" ? "✓" : "✗"} ${s.agent.padEnd(6)} ${s.title}  (${r.gasUsed})`);
    if (r.status !== "success") process.exit(1);
  }
  let bad = 0;
  const parentResolver = await pc.readContract({ address: ENSV2.ethRegistry, abi: registryAbi, functionName: "getResolver", args: [parent.split(".")[0]] });
  for (const m of ms) {
    const name = `${m.label}.${parent}`;
    const addr = await pc.getEnsAddress({ name });
    const rec = await pc.getEnsText({ name, key: `agent-registration[${erc7930(84532, REG.address)}][${m.spec.registry.agentId}]` });
    const sub = st.subregistry ?? (steps.find((s) => s.id.endsWith(":subregistry"))?.produces as Address);
    const resolver = await pc.readContract({ address: sub, abi: registryAbi, functionName: "getResolver", args: [m.label] });
    const keys = await delegatedKeys(pc, resolver, m.spec.wallet, KEYS);
    const good = addr?.toLowerCase() === m.spec.wallet.toLowerCase() && rec === "1" && resolver !== parentResolver && keys.every((k) => k.granted);
    // ENSIP-28: every owned account listed, each consent recovering to that account for THIS node
    let consents = 0;
    for (const key of Object.keys(m.spec.data ?? {}).filter((k) => /^accounts\[\d+\]\[/.test(k))) {
      const [, chain, acct] = key.match(/^accounts\[(\d+)\]\[(0x[0-9a-f]{40})\]$/)!;
      const raw = await ensData(name, key);
      const [expiresAt, signature] = decodeAbiParameters([{ type: "uint256" }, { type: "bytes" }], raw);
      const valid = await verifyTypedData({
        address: acct as Address,
        domain: { name: "ENS Name Owned Accounts", version: "1", chainId: 1 },
        types: { Consent: [{ name: "node", type: "bytes32" }, { name: "accountChainId", type: "uint256" }, { name: "account", type: "address" }, { name: "expiresAt", type: "uint256" }] },
        primaryType: "Consent",
        message: { node: namehash(name), accountChainId: BigInt(chain), account: acct as Address, expiresAt },
        signature,
      });
      if (valid) consents++;
      else bad++;
    }
    const pref = m.spec.data ? await ensData(name, "payment-preference") : "0x";
    if (m.spec.data) console.log(`      ENSIP-28 consents verified ${consents} · ENSIP-31 payment-preference ${pref.slice(0, 26)}…`);
    if (!good) bad++;
    console.log(`  ${good ? "✓" : "✗"} ${name} → ${addr} · ENSIP-25 ${rec} · own resolver ${resolver !== parentResolver} · delegated ${keys.filter((k) => k.granted).length}/${KEYS.length}`);
  }
  const gp = await live.getGasPrice();
  const fmt = (g: bigint) => (Number(g * gp) / 1e18).toFixed(6);
  console.log(`\n  total gas ${gas} · at today's ${(Number(gp) / 1e9).toFixed(2)} gwei = ${fmt(gas)} ETH (per agent ≈ ${fmt(gas / BigInt(ms.length))})`);
  console.log(`  owner balance ${(Number(bal) / 1e18).toFixed(6)} ETH`);
  console.log(bad ? `✗ ${bad} name(s) failed` : "✓ fleet named; every check passed");
  process.exit(bad ? 1 : 0);
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
