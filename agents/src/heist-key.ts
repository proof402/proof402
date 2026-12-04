/**
 * Demo attacker key for the public heist endpoint.
 *
 * The heist endpoint submits a fixed, known-invalid evidence composition, so
 * its key never needs anything but gas — and a capture can only ever pay a
 * policy's recorded seller, so this key can never receive escrow funds. It is
 * still kept separate from every agent key so a public endpoint never holds a
 * key that matters.
 *
 *   bun run heist:key            # create (if missing) + show address and balance
 *   bun run heist:key fund 0.003 # top up from the deployer (Base Sepolia ETH)
 *
 * The key is written to ../.local/heist-attacker.key (gitignored) and is never
 * printed.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { formatEther, parseEther, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { publicClient, walletClient } from "./chain";
import { keyOf } from "./env";

const NET = "basesepolia" as const;
const KEY_PATH = join(import.meta.dir, "..", "..", ".local", "heist-attacker.key");

function loadOrCreate(): Hex {
  if (existsSync(KEY_PATH)) return readFileSync(KEY_PATH, "utf8").trim() as Hex;
  mkdirSync(dirname(KEY_PATH), { recursive: true });
  const key = generatePrivateKey();
  writeFileSync(KEY_PATH, key + "\n", { mode: 0o600 });
  console.log(`   new demo attacker key written to .local/heist-attacker.key`);
  return key;
}

async function main() {
  const key = loadOrCreate();
  const attacker = privateKeyToAccount(key).address;
  const pc = publicClient(NET);
  const show = async () =>
    console.log(`   attacker ${attacker} · ${formatEther(await pc.getBalance({ address: attacker }))} ETH (Base Sepolia)`);
  await show();

  if (process.argv[2] === "fund") {
    const amount = parseEther(process.argv[3] ?? "0.003");
    const wc = walletClient(NET, keyOf("DEPLOYER"));
    const hash = await wc.sendTransaction({ to: attacker, value: amount, chain: wc.chain, account: wc.account! });
    await pc.waitForTransactionReceipt({ hash });
    console.log(`   funded ${formatEther(amount)} ETH from the deployer · tx ${hash}`);
    await show();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
