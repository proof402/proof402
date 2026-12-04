/**
 * Check any ENS name as a Proof402 agent name.
 *
 *   bun run ens:check <name>              # Ethereum mainnet (ENSv1, Basenames via CCIP)
 *   bun run ens:check <name> --sepolia    # Sepolia (ENSv2 test deployment)
 *   bun run ens:check <name> --wallet 0x… # also: does it resolve to this agent wallet?
 *
 * Prints the resolver (and whether it is an ENSv2 Enhanced-Access-Control resolver),
 * the address, the agent records (ENSIP-25/26), and what is missing for the name to
 * pass the site's and the hire flow's two-way check.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseAbi, type Hex } from "viem";
import { REPO_ROOT } from "./env";
import { ENS_CHAINS, ensClient, ensip25Key, resolveEns, type EnsChainId } from "./ens-resolve";

const args = process.argv.slice(2);
const name = args.find((a) => !a.startsWith("--") && !a.startsWith("0x"));
if (!name) {
  console.error("usage: bun run ens:check <name> [--sepolia] [--wallet 0x…]");
  process.exit(2);
}
const chainId: EnsChainId = args.includes("--sepolia") ? 11155111 : 1;
const wi = args.indexOf("--wallet");
const wallet = wi >= 0 ? args[wi + 1] : undefined;

const reg = (f: string) => JSON.parse(readFileSync(join(REPO_ROOT, "deployments", f), "utf8")) as { chainId: number; address: string };
const registries = [
  { label: "Base Sepolia registry", ...reg("registry-basesepolia.json") },
  { label: "Tachi registry", ...reg("registry-tachi.json") },
];

const erc165 = parseAbi(["function supportsInterface(bytes4) view returns (bool)"]);

async function main() {
  const keys = ["agent-context", "agent-endpoint[web]", "description", "url"];
  const regKeys = registries.flatMap((r) => [1, 2, 3].map((id) => ({ r, id, key: ensip25Key(r.chainId, r.address, id) })));
  const res = await resolveEns({ name: name!, chainId }, [...keys, ...regKeys.map((k) => k.key)]);
  console.log(`\n  ${res.name} on ${ENS_CHAINS[chainId].label} (block ${res.block})`);
  if (res.error) console.log(`  ✗ resolution error: ${res.error}`);
  console.log(`  resolver   ${res.resolver ?? "none"}`);
  if (res.resolver) {
    // ENSv2 PermissionedResolver: name-keyed setters (ERC-165 ids from docs.ens.domains/ensv2/permissioned-resolver)
    const supports = (id: Hex) =>
      ensClient(chainId)
        .readContract({ address: res.resolver as Hex, abi: erc165, functionName: "supportsInterface", args: [id] })
        .catch(() => false);
    const [v2Text, v2Data] = await Promise.all([supports("0xc7279f88"), supports("0xeb4b73bb")]);
    console.log(
      `             ${
        v2Text
          ? `ENSv2 PermissionedResolver (Enhanced Access Control; setData ${v2Data ? "✓" : "✗"}). A role granted here covers every name this resolver serves.`
          : "not an ENSv2 PermissionedResolver (ENSv1-style or custom resolver)"
      }`,
    );
  }
  console.log(`  address    ${res.address ?? "none"}`);
  for (const k of keys) if (res.texts[k]) console.log(`  ${k.padEnd(20)} ${res.texts[k]!.slice(0, 100)}`);
  const linked = regKeys.filter((k) => res.texts[k.key] === "1");
  for (const k of linked) console.log(`  ENSIP-25   ✓ ${k.r.label} agent #${k.id}`);
  if (!linked.length) console.log(`  ENSIP-25   none for our registries`);
  if (wallet) console.log(`  wallet     ${res.address?.toLowerCase() === wallet.toLowerCase() ? "✓ resolves to" : "✗ does not resolve to"} ${wallet}`);

  console.log(`\n  To use it as an agent name, the agent's ERC-8004 registration file lists`);
  console.log(`    { "name": "ENS", "endpoint": "${res.name}"${chainId === 1 ? "" : `, "chainId": ${chainId}`} }`);
  console.log(`  and the name needs: addr = the agent's registry wallet, and ENSIP-25 text`);
  console.log(`    agent-registration[<registry>][<agentId>] = "1"   (key printed by: bun run ens:check … for each registry entry)`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
