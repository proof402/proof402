/**
 * Fund the three agent wallets with testnet HBAR so they can transact on Hedera.
 *
 * Same secp256k1 keys as Base Sepolia, so the agent addresses are identical
 * across chains — only the native gas token differs. Run this once after
 * credential intake, before `PROOF402_NETWORK=hedera bun run deploy`.
 *
 *   PROOF402_NETWORK=hedera bun run hedera:fund
 *
 * Hedera lazily creates an account the first time an EVM address receives
 * value (HIP-583), which is why a plain HBAR transfer is enough here.
 */

import { formatEther, parseEther } from "viem";
import { addressOf } from "./env";
import { env, keyOf } from "./env";
import { publicClient, rpcUrl, walletClient } from "./chain";

/** Enough for hundreds of transactions at Hedera's sub-cent gas prices. */
const FUND_EACH = parseEther("200");
const MIN_ACCEPTABLE = parseEther("50");

async function main() {
  // This script is Hedera-only by name. Force the network rather than trusting
  // the caller to remember the env prefix — without it, addressOf()/keyOf()
  // silently fall back to the Base deployer and the run fails on a 0-HBAR
  // wallet with a misleading error (observed Dec 4).
  env.PROOF402_NETWORK = "hedera";
  const net = "hedera" as const;
  const pc = publicClient(net);
  const deployer = addressOf("DEPLOYER");
  const wc = walletClient(net, keyOf("DEPLOYER"));

  console.log(`\n== Hedera testnet funding ==`);
  console.log(`   rpc        ${rpcUrl(net)}`);
  console.log(`   funder     ${deployer}`);

  const chainId = await pc.getChainId();
  if (chainId !== 296) throw new Error(`expected Hedera testnet chainId 296, got ${chainId}`);

  const funderBalance = await pc.getBalance({ address: deployer });
  console.log(`   balance    ${formatEther(funderBalance)} HBAR\n`);

  const agents: Array<["BUYER" | "SPECIALIST_A" | "SPECIALIST_B", string]> = [
    ["BUYER", "buyer orchestrator"],
    ["SPECIALIST_A", "specialist A"],
    ["SPECIALIST_B", "specialist B"],
  ];

  let needed = 0n;
  const rows: Array<{ label: string; address: string; balance: bigint; action: string }> = [];

  for (const [name, label] of agents) {
    const address = addressOf(name);
    const balance = await pc.getBalance({ address });
    const short = balance < MIN_ACCEPTABLE;
    if (short) needed += FUND_EACH - balance;
    rows.push({ label, address, balance, action: short ? "fund" : "ok" });
  }

  if (needed > funderBalance) {
    throw new Error(
      `funder has ${formatEther(funderBalance)} HBAR but ${formatEther(needed)} HBAR is needed to top up the agents. ` +
        `Use the Hedera portal faucet to add HBAR to ${deployer}.`
    );
  }

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    if (row.action === "ok") {
      console.log(`  · ${row.label.padEnd(18)} ${row.address}  ${formatEther(row.balance)} HBAR — already funded`);
      continue;
    }
    const current = row.balance;
    const amount = FUND_EACH - current;
    const hash = await wc.sendTransaction({ to: row.address as `0x${string}`, value: amount });
    const receipt = await pc.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new Error(`funding ${row.label} reverted (${hash})`);
    const after = await pc.getBalance({ address: row.address as `0x${string}` });
    console.log(
      `  ✓ ${row.label.padEnd(18)} ${row.address}  sent ${formatEther(amount)} HBAR → ${formatEther(after)} HBAR  (${hash})`
    );
  }

  console.log(`\nAgents funded. Next: PROOF402_NETWORK=hedera bun run deploy\n`);
}

main().catch((e) => {
  console.error(`\nfunding failed: ${e instanceof Error ? e.message : e}\n`);
  process.exit(1);
});
