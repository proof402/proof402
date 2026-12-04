/**
 * Resolve the agent names from Ethereum mainnet (Universal Resolver → Basenames
 * L1 resolver → CCIP gateway → Base): registry resolver, addr, a text record,
 * and the ENSIP-24 data records (ENSIP-31 payment-preference, ENSIP-28 listing).
 *   bun run ens:l1
 */
import { createPublicClient, encodeFunctionData, http, namehash, parseAbi, toHex, decodeFunctionResult, type Hex } from "viem";
import { mainnet } from "viem/chains";
import { packetToBytes } from "viem/ens";
import { BASE_REGISTRY, baseClient } from "./ens-owner";

const l1 = createPublicClient({ chain: mainnet, transport: http(process.env.PROOF402_L1_RPC || "https://ethereum-rpc.publicnode.com") });
const UR = mainnet.contracts.ensUniversalResolver.address;
const urAbi = parseAbi(["function resolve(bytes,bytes) view returns (bytes,address)"]);
const rAbi = parseAbi(["function addr(bytes32) view returns (address)", "function text(bytes32,string) view returns (string)", "function data(bytes32,string) view returns (bytes)", "function resolver(bytes32) view returns (address)"]);

async function viaL1(name: string, fn: "addr" | "text" | "data", key?: string): Promise<string> {
  const node = namehash(name);
  const call = encodeFunctionData({ abi: rAbi, functionName: fn, args: (key === undefined ? [node] : [node, key]) as never });
  try {
    const [res] = await l1.readContract({ address: UR, abi: urAbi, functionName: "resolve", args: [toHex(packetToBytes(name)), call] });
    return String(decodeFunctionResult({ abi: rAbi, functionName: fn, data: res as Hex }));
  } catch (e) {
    return `✗ ${(e as { shortMessage?: string }).shortMessage ?? String(e)}`.slice(0, 90);
  }
}

for (const l of ["buyer", "a", "b"]) {
  const name = `${l}.pay402.base.eth`;
  const res = await baseClient().readContract({ address: BASE_REGISTRY, abi: rAbi, functionName: "resolver", args: [namehash(name)] });
  console.log(`${name}  (Base registry resolver ${res})`);
  console.log(`   addr                ${await viaL1(name, "addr")}`);
  console.log(`   agent-endpoint[web] ${await viaL1(name, "text", "agent-endpoint[web]")}`);
  console.log(`   payment-preference  ${(await viaL1(name, "data", "payment-preference")).slice(0, 70)}`);
  console.log(`   accounts[84532]     ${(await viaL1(name, "data", "accounts[84532]")).slice(0, 70)}`);
}
