/**
 * Read-back check for the agent names on AgentNameResolver: addr, ENSIP-31
 * payment preference, and every ENSIP-28 consent verified against its account.
 *   bun run ens:verify
 */
import { createPublicClient, http, namehash, decodeAbiParameters, verifyTypedData, parseAbi, size, type Hex } from "viem";
import { base } from "viem/chains";
const pc = createPublicClient({ chain: base, transport: http("https://mainnet.base.org") });
import { readFileSync } from "node:fs";
import { join } from "node:path";
const R = (JSON.parse(readFileSync(join(import.meta.dir, "..", "..", "deployments", "ens-resolver-base.json"), "utf8")) as { address: Hex }).address;
console.log(`   AgentNameResolver ${R}`);
const abi = parseAbi(["function data(bytes32,string) view returns (bytes)", "function addr(bytes32) view returns (address)"]);
const types = { Consent: [{ name: "node", type: "bytes32" }, { name: "accountChainId", type: "uint256" }, { name: "account", type: "address" }, { name: "expiresAt", type: "uint256" }] } as const;
const data = (node: Hex, k: string) => pc.readContract({ address: R, abi, functionName: "data", args: [node, k] });
const words = (b: Hex) => Array.from({ length: size(b) / 32 }, (_, i) => ("0x" + b.slice(2 + i * 64, 2 + (i + 1) * 64)) as Hex);
for (const l of ["buyer", "a", "b"]) {
  const node = namehash(`${l}.pay402.base.eth`);
  const out: string[] = [];
  for (const w of words(await data(node, "accounts-chains"))) {
    const c = BigInt(w);
    for (const aw of words(await data(node, `accounts[${c}]`))) {
      const acct = ("0x" + aw.slice(26)) as Hex;
      const [exp, sig] = decodeAbiParameters([{ type: "uint256" }, { type: "bytes" }], await data(node, `accounts[${c}][${acct}]`));
      const ok = await verifyTypedData({ address: acct, domain: { name: "ENS Name Owned Accounts", version: "1", chainId: 8453 }, types, primaryType: "Consent", message: { node, accountChainId: c, account: acct, expiresAt: exp }, signature: sig });
      out.push(`${c}:${acct.slice(0, 6)} ${ok ? "✓" : "✗"}`);
    }
  }
  const addr = await pc.readContract({ address: R, abi, functionName: "addr", args: [node] });
  console.log(l.padEnd(5), "addr", addr.slice(0, 8), "| pay-pref", (await data(node, "payment-preference")).slice(0, 22) + "…", "|", out.join("  "));
}
