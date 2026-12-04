/**
 * ENS record-writer wallet (Base mainnet). It owns no names: the owner of
 * pay402.base.eth keeps everything and grants this wallet per-name record
 * writing on buyer/a/b via resolver `approve` (ens/index.html). The key lives
 * only in ../.local/ens-owner.key (gitignored, 0600) and is never printed.
 *
 *   bun run ens:owner              # create (if missing) + show address and Base ETH
 *   bun run ens:owner status       # + who owns the name and subnames right now
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createPublicClient, formatEther, http, labelhash, namehash, type Hex } from "viem";
import { base } from "viem/chains";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { env } from "./env";

export const ENS_OWNER_KEY_PATH = join(import.meta.dir, "..", "..", ".local", "ens-owner.key");
export const BASE_REGISTRY = "0xb94704422c2a1e396835a571837aa5ae53285a95" as const;
export const BASE_REGISTRAR = "0x03c4738Ee98aE44591e1A4A4F3CaB6641d95DD9a" as const;
export const PARENT = "pay402.base.eth";
export const SUBLABELS = ["buyer", "a", "b"] as const;

export function loadOrCreateEnsOwnerKey(): Hex {
  if (existsSync(ENS_OWNER_KEY_PATH)) return readFileSync(ENS_OWNER_KEY_PATH, "utf8").trim() as Hex;
  mkdirSync(dirname(ENS_OWNER_KEY_PATH), { recursive: true });
  const key = generatePrivateKey();
  writeFileSync(ENS_OWNER_KEY_PATH, key + "\n", { mode: 0o600 });
  console.log("   new ENS owner key written to .local/ens-owner.key (back it up — it will own pay402.base.eth)");
  return key;
}

export const baseClient = () =>
  createPublicClient({ chain: base, transport: http(env.PROOF402_BASE_MAINNET_RPC || "https://mainnet.base.org") });

const regAbi = [{ type: "function", name: "owner", stateMutability: "view", inputs: [{ type: "bytes32" }], outputs: [{ type: "address" }] }] as const;
const nftAbi = [{ type: "function", name: "ownerOf", stateMutability: "view", inputs: [{ type: "uint256" }], outputs: [{ type: "address" }] }] as const;

async function main() {
  const me = privateKeyToAccount(loadOrCreateEnsOwnerKey()).address;
  const pc = baseClient();
  console.log(`   ENS owner wallet ${me} · ${formatEther(await pc.getBalance({ address: me }))} ETH (Base mainnet)`);
  if (process.argv[2] === "status") {
    const nft = await pc.readContract({ address: BASE_REGISTRAR, abi: nftAbi, functionName: "ownerOf", args: [BigInt(labelhash("pay402"))] });
    console.log(`   NFT (registrar)            ${nft}${nft.toLowerCase() === me.toLowerCase() ? "  ✓ ours" : ""}`);
    for (const n of [PARENT, ...SUBLABELS.map((l) => `${l}.${PARENT}`)]) {
      const o = await pc.readContract({ address: BASE_REGISTRY, abi: regAbi, functionName: "owner", args: [namehash(n)] });
      console.log(`   ${n.padEnd(26)} ${o}${o.toLowerCase() === me.toLowerCase() ? "  ✓ ours" : ""}`);
    }
  }
}

if (import.meta.main) main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
