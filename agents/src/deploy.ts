import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Abi, Address, Hex } from "viem";
import { REPO_ROOT, addressOf, env, keyOf } from "./env";
import { chainFor, explorerBase, publicClient, resolveNetwork, rpcUrl, USDC_BASE_SEPOLIA, walletClient, type Network } from "./chain";
import type { DeploymentInfo } from "./deployment";

import escrowAbi from "../../contracts/abis/Proof402Escrow.json";
import coinAbi from "../../contracts/abis/ChallengeCoin.json";
import vaultAbi from "../../contracts/abis/ChallengeVault.json";
import factoryAbi from "../../contracts/abis/ChallengeVaultFactory.json";
import verifierAbi from "../../contracts/abis/VaultExploitVerifier.json";
import mockUsdcAbi from "../../contracts/abis/MockUSDC.json";

export const SANDBOX_FUNDING = 5_000_000n; // 5.00 CCOIN per sandbox
export const FLOOR_BPS = 2_500n; // floor = 25% of funding
export const INVARIANT_ID =
  "0xbeef00000000000000000000000000000000000000000000000000000000beef" as Hex;
export const VERIFIER_COIN_SUPPLY = 1_000_000_000_000n; // minted to the verifier

const BIN = (name: string): Hex =>
  readFileSync(join(REPO_ROOT, "contracts", "bytecode", `${name}.bin`), "utf8").trim() as Hex;

export async function deployAll(): Promise<DeploymentInfo> {
  const net = resolveNetwork();
  const chain = chainFor(net);
  const pc = publicClient(net);
  const deployer = addressOf("DEPLOYER");
  const wc = walletClient(net, keyOf("DEPLOYER"));
  const treasury = deployer;
  // Hedera testnet has no Circle USDC we can rely on: the HTS token at the
  // long-zero address requires token association for every recipient, which
  // would make the escrow's transfers fail mid-demo. The settlement mechanics
  // are what this port demonstrates, so we deploy our own 6-decimal token and
  // label it as mock everywhere it appears.
  const useMock = net === "anvil" || net === "hedera" || env.PROOF402_USE_MOCK_USDC === "1";
  // Hedera's relay rejects some eth_estimateGas results that Base accepts, so
  // every write supplies an explicit ceiling there.
  const gas = net === "hedera" ? { gas: 9_000_000n } : {};

  const txs: Record<string, Hex> = {};
  const log = (k: string, v: string) => console.log(`  ✓ ${k.padEnd(18)} ${v}`);

  async function put(
    name: string,
    abi: unknown,
    args: unknown[],
    key: string
  ): Promise<Address> {
    const hash = (await wc.deployContract({
      abi: abi as Abi,
      bytecode: BIN(name),
      args: args as never,
      ...gas,
    })) as unknown as Hex;
    const receipt = await pc.waitForTransactionReceipt({ hash });
    const address = (receipt as { contractAddress?: Address | null }).contractAddress;
    if (!address) throw new Error(`deploy ${name}: receipt has no contractAddress`);
    txs[key] = hash;
    return address;
  }

  console.log(`\n== Proof402 deploy → ${net} (chainId ${chain.id}) ==`);

  // 1) settlement token ------------------------------------------------------
  let token: Address;
  let tokenIsMock = false;
  if (useMock) {
    token = await put("MockUSDC", mockUsdcAbi, [], "MockUSDC");
    tokenIsMock = true;
    log("MockUSDC", token);
    const mintToBuyer = await wc.writeContract({
      address: token,
      abi: mockUsdcAbi as unknown as Abi,
      functionName: "faucetMint",
      args: [addressOf("BUYER"), 100_000_000n],
      ...gas,
    });
    await pc.waitForTransactionReceipt({ hash: mintToBuyer });
    txs.MockUSDC_faucetMint_buyer = mintToBuyer;
    log("buyer mint", "100.00 mUSDC");
  } else {
    token = USDC_BASE_SEPOLIA;
    log("USDC (Circle)", token);
  }

  // 2) escrow adapter ---------------------------------------------------------
  const escrow = await put("Proof402Escrow", escrowAbi, [token, treasury, 1n], "Proof402Escrow");
  log("Proof402Escrow", escrow);

  // 3) challenge family -------------------------------------------------------
  const coin = await put("ChallengeCoin", coinAbi, [], "ChallengeCoin");
  log("ChallengeCoin", coin);

  const template = await put("ChallengeVault", vaultAbi, [], "ChallengeVault");
  log("ChallengeVault", template);

  const factory = await put("ChallengeVaultFactory", factoryAbi, [template], "ChallengeVaultFactory");
  log("VaultFactory", factory);

  const verifier = await put(
    "VaultExploitVerifier",
    verifierAbi,
    [factory, coin, SANDBOX_FUNDING, FLOOR_BPS, INVARIANT_ID],
    "VaultExploitVerifier"
  );
  log("ExploitVerifier", verifier);

  // 4) sandbox coin supply to the verifier (trusted setup) --------------------
  const mintTx = await wc.writeContract({
    address: coin,
    abi: coinAbi as unknown as Abi,
    functionName: "mint",
    args: [verifier, VERIFIER_COIN_SUPPLY],
    ...gas,
  });
  await pc.waitForTransactionReceipt({ hash: mintTx });
  txs.ChallengeCoin_mint_verifier = mintTx;
  log("verifier CCOIN", "1,000,000.00 (sandbox supply)");

  // sanity: read back the committed floor
  const floor = (await pc.readContract({
    address: verifier,
    abi: verifierAbi as unknown as Abi,
    functionName: "floor",
  })) as bigint;
  console.log(`  ✓ committed floor    ${floor.toString()} CCOIN (25% of funding)\n`);

  const info: DeploymentInfo = {
    network: net,
    chainId: chain.id,
    rpc: rpcUrl(net),
    explorer: explorerBase(net),
    deployedAt: new Date().toISOString(),
    deployer,
    treasury,
    token: {
      address: token,
      isMock: tokenIsMock,
      label: tokenIsMock ? "MockUSDC (demo fallback, NOT Circle USDC)" : "Native USDC (Circle, testnet)",
    },
    escrow,
    verifier: {
      address: verifier,
      version: "vault-exploit-v1",
      sandboxFunding: SANDBOX_FUNDING.toString(),
      floorBps: FLOOR_BPS.toString(),
      invariantId: INVARIANT_ID,
    },
    factory,
    template,
    coin,
    transactions: txs,
  };

  const dir = join(REPO_ROOT, "deployments");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${net}.json`), JSON.stringify(info, null, 2));
  console.log(`wrote deployments/${net}.json`);
  return info;
}

if (import.meta.main) {
  deployAll()
    .then((i) =>
      console.log(
        `\nDone. Token=${i.token.address}${i.token.isMock ? " (MOCK)" : ""} Escrow=${i.escrow} Verifier=${i.verifier.address}`
      )
    )
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
}
