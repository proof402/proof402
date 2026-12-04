/**
 * Record pack for naming the fleet under an ENSv2 .eth name on Ethereum mainnet.
 *
 *   bun run ensv2:pack itzraj.eth   → inspector/public/ensv2/itzraj.eth.json (served by the site)
 *
 * Per agent label (buyer, a, b): the text records (agent-context, endpoint, ENSIP-25 links to
 * the Base Sepolia AND Tachi registries, description, avatar, url) and the ENSIP-24 data
 * records: ENSIP-31 payment-preference and ENSIP-28 owned accounts, each with an EIP-712
 * consent signed by that account's own key for THIS name's node (domain chainId 1).
 * Signatures are public data; no key leaves this machine. The "Name your agent" page reads
 * the pack and writes everything in the same transaction that deploys each agent's resolver.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { namehash, type Hex } from "viem";
import { normalize } from "viem/ens";
import { REPO_ROOT } from "./env";
import { RECORDS, dataRecords } from "./ens-records";

const parent = normalize(process.argv[2] ?? "");
if (!/^[^.]+\.eth$/.test(parent)) {
  console.error("usage: bun run ensv2:pack <yourname.eth>");
  process.exit(2);
}
const LABELS = ["buyer", "a", "b"];
const expiresAt = BigInt(Math.floor(Date.now() / 1000) + 365 * 24 * 3600);

async function main() {
  const names: Record<string, { texts: Record<string, string>; data: Record<string, Hex> }> = {};
  for (const label of LABELS) {
    const name = `${label}.${parent}`;
    const data = await dataRecords(label, namehash(name), expiresAt, 1);
    const texts = { ...RECORDS[label] };
    names[label] = { texts, data };
    const accounts = Object.keys(data).filter((k) => /^accounts\[\d+\]\[/.test(k)).length;
    console.log(`   ${name}: ${Object.keys(texts).length} text records, ${accounts} signed account consents, payment-preference`);
  }
  const dir = join(REPO_ROOT, "inspector", "public", "ensv2");
  mkdirSync(dir, { recursive: true });
  const out = join(dir, `${parent}.json`);
  writeFileSync(out, JSON.stringify({ parent, chainId: 1, expiresAt: expiresAt.toString(), generatedAt: new Date().toISOString(), names }, null, 2) + "\n");
  console.log(`   → ${out}`);
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
