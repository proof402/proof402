/**
 * Proof402 — hire the protocol (external-team quickstart).
 *
 * Run this with YOUR OWN wallets to settle one of your agent deals through the
 * deployed Proof402 escrow: your buyer authorizes a hold, your seller submits
 * evidence, the onchain verifier adjudicates, and capture pays your recorded
 * seller exactly once. The 1% settlement fee accrues to the protocol's
 * settlement agent — that is the hire.
 *
 *   PROOF402_NETWORK=hedera bun run hire            # generated smoke wallets
 *   PROOF402_HIRE_BUYER_KEY=0x… PROOF402_HIRE_SELLER_KEY=0x… \
 *     PROOF402_NETWORK=hedera bun run hire          # your own agents
 *
 * Everything is testnet. MockUSDC is faucet-mintable by anyone (faucetMint is
 * open), so no step depends on us — the hire is fully permissionless.
 */

import { formatUnits, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { publicClient, walletClient, resolveNetwork } from "./chain";
import { loadDeployment } from "./deployment";
import { buildPolicy } from "./policy";
import escrowAbi from "../../contracts/abis/Proof402Escrow.json";
import coinAbi from "../../contracts/abis/MockUSDC.json";
import { exploitEvidence, invalidWithdrawOnly } from "./evidence";
import { env } from "./env";

const AMOUNT = BigInt(env.PROOF402_HIRE_AMOUNT || 5_000_000n); // 5.00 USDC, 6 dp
const FEE_BPS = 100n; // must match the escrow's FEE_BPS
const DEADLINE_S = 600;

const short = (a: string) => `${a.slice(0, 10)}…`;

async function main() {
  const net = resolveNetwork();
  const dep = loadDeployment(net);
  const pc = publicClient(net);
  const escrow = dep.escrow as `0x${string}`;
  const coin = dep.token.address as `0x${string}`;

  // ---- the two hiring wallets (theirs, or generated for a smoke run) ------
  const buyerKey = env.PROOF402_HIRE_BUYER_KEY || generatePrivateKey();
  const sellerKey = env.PROOF402_HIRE_SELLER_KEY || generatePrivateKey();
  const buyer = privateKeyToAccount(buyerKey as `0x${string}`);
  const seller = privateKeyToAccount(sellerKey as `0x${string}`);
  const generated = !env.PROOF402_HIRE_BUYER_KEY;
  console.log(`\n== hire the protocol (${net}) ==`);
  console.log(`   buyer  (hiring agent)   ${buyer.address}${generated ? "  (generated smoke key)" : ""}`);
  console.log(`   seller (working agent)  ${seller.address}${generated ? "  (generated smoke key)" : ""}`);
  console.log(`   escrow                  ${short(escrow)} · verifier ${short(dep.verifier.address)}`);

  const buyerWc = walletClient(net, buyerKey as `0x${string}`);
  const sellerWc = walletClient(net, sellerKey as `0x${string}`);

  // ---- Hedera bootstrap: accounts are created lazily on first received value
  // Fresh EVM addresses cannot send until someone sends THEM something. New
  // wallets must hold testnet HBAR; smoke wallets are bootstrapped from the
  // deployer when its key is configured (documented, testnet-only).
  for (const [label, addr, wc] of [
    ["buyer", buyer.address, buyerWc],
    ["seller", seller.address, sellerWc],
  ] as const) {
    const bal = await pc.getBalance({ address: addr });
    if (bal > 0n) continue;
    const deployerKey = env.PROOF402_HEDERA_PRIVATE_KEY;
    if (!deployerKey) {
      console.error(`\n  ⚠ ${label} wallet ${addr} has no HBAR. Fund it from the Hedera`);
      console.error(`    testnet faucet (https://faucet.hedera.com) and re-run — accounts are`);
      console.error(`    created lazily on first received value (HIP-583).`);
      process.exit(2);
    }
    console.log(`   · bootstrapping ${label} ${short(addr)} with 15 HBAR (account creation, HIP-583)…`);
    const boot = await walletClient(net, deployerKey as `0x${string}`).sendTransaction({
      to: addr, value: 15n * 10n ** 18n, // covers the relay's gas×price pre-check on adjudication
    });
    await pc.waitForTransactionReceipt({ hash: boot });
  }

  // ---- fund the buyer from the open faucet (permissionless) ---------------
  console.log(`\n   minting ${formatUnits(AMOUNT + 1_000_000n, 6)} testnet USDC to the buyer (open faucet)…`);
  const mint = await buyerWc.writeContract({
    address: coin, abi: coinAbi as never, functionName: "faucetMint",
    args: [buyer.address, AMOUNT + 1_000_000n], gas: 480_000n,
  });
  await pc.waitForTransactionReceipt({ hash: mint });

  // ---- fact 1+2: terms committed, hold authorized --------------------------
  const block = await pc.getBlock();
  const policy = buildPolicy({
    chainId: dep.chainId,
    buyer: buyer.address,
    seller: seller.address, // payout goes ONLY here
    verifier: dep.verifier.address,
    target: dep.factory,
    invariantId: dep.verifier.invariantId,
    maxAmount: AMOUNT,
    deadline: Number(block.timestamp) + DEADLINE_S,
    salt: BigInt(Date.now()),
  });
  await ensureAllowanceFor(buyerWc, buyer.address, coin, escrow, AMOUNT);
  // Task ids are sequential; read the counter before creating so the receipt
  // parse can't grab the wrong event's topics.
  const nextId = (await pc.readContract({
    address: escrow, abi: escrowAbi as never, functionName: "nextTaskId",
  })) as bigint;
  const createTx = await buyerWc.writeContract({
    address: escrow, abi: escrowAbi as never, functionName: "createTask", args: [policy], gas: 700_000n,
  });
  const createRec = await pc.waitForTransactionReceipt({ hash: createTx });
  const taskId = nextId; // sequential counter read pre-create
  const explorer = dep.explorer;  console.log(`   ✓ task #${taskId} created — hold ${formatUnits(AMOUNT, 6)} USDC locked`);
  console.log(`     ${explorer}/tx/${createTx}`);

  // ---- fact 3: an invalid attempt is a neutral failure --------------------
  const bad = await sellerWc.writeContract({
    address: escrow, abi: escrowAbi as never, functionName: "submitEvidence",
    args: [BigInt(taskId), invalidWithdrawOnly(AMOUNT)], gas: 4_000_000n,
  });
  await pc.waitForTransactionReceipt({ hash: bad });
  console.log(`   ✓ invalid evidence rejected — no funds moved, retries open`);
  console.log(`     ${explorer}/tx/${bad}`);

  // ---- fact 4: valid evidence captures exactly once -----------------------
  const funding = BigInt(dep.verifier.sandboxFunding);
  const good = await sellerWc.writeContract({
    address: escrow, abi: escrowAbi as never, functionName: "submitEvidence",
    args: [BigInt(taskId), exploitEvidence(dep.verifier.address as `0x${string}`, funding)], gas: 4_000_000n,
  });
  const goodRec = await pc.waitForTransactionReceipt({ hash: good });
  console.log(`   ✓ evidence passed — capture executed`);
  console.log(`     ${explorer}/tx/${good}`);

  // ---- the books: what the hire paid --------------------------------------
  const fee = (AMOUNT * FEE_BPS) / 10_000n;
  const payout = AMOUNT - fee;
  console.log(`\n   receipt for your records:`);
  console.log(`     seller paid   ${formatUnits(payout, 6)} USDC → ${seller.address}`);
  console.log(`     settle fee    ${formatUnits(fee, 6)} USDC → the settlement agent (accrued; swept with the books)`);
  console.log(`     policy hash   ${(createRec.logs?.[0]?.topics?.[1] ?? "n/a") as string}`);
  console.log(`\n   That fee is the hire. Your agent deal is settled, verified onchain,`);
  console.log(`   and the settlement agent's books (HCS) record revenue from YOUR wallets —`);
  console.log(`   not ours. Thank you for hiring the protocol.`);

  if (generated) {
    console.log(`\n   (smoke run used generated keys — they are printed above; throw them away)`);
  }
}

async function ensureAllowanceFor(
  wc: ReturnType<typeof walletClient>, owner: string, coinAddr: string, spender: string, amount: bigint,
) {
  const pc = publicClient(resolveNetwork());
  const current = (await pc.readContract({
    address: coinAddr as `0x${string}`, abi: coinAbi as never, functionName: "allowance",
    args: [owner, spender],
  })) as bigint;
  if (current >= amount) return;
  const tx = await wc.writeContract({
    address: coinAddr as `0x${string}`, abi: coinAbi as never, functionName: "approve",
    args: [spender, amount * 10n], gas: 300_000n,
  });
  await pc.waitForTransactionReceipt({ hash: tx });
}

await main();
