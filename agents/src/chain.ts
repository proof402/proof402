import { createPublicClient, createWalletClient, defineChain, http } from "viem";
import { baseSepolia } from "viem/chains";
import { privateKeyToAccount } from "viem/accounts";
import { env } from "./env";

export type Network = "basesepolia" | "basemainnet" | "anvil" | "hedera";

/**
 * Target network. "anvil" runs locally, "hedera" deploys to Hedera testnet,
 * "basemainnet" hosts the identity layer (ERC-8004 registry) next to the
 * mainnet ENS names — it is deploy-only, never the settlement demo chain.
 */
export function resolveNetwork(): Network {
  const n = (env.PROOF402_NETWORK || "basesepolia").toLowerCase();
  if (n === "anvil") return "anvil";
  if (n === "hedera") return "hedera";
  if (n === "basemainnet" || n === "base") return "basemainnet";
  return "basesepolia";
}

const ANVIL_CHAIN = defineChain({
  id: 31337,
  name: "Anvil (local Base Sepolia fork)",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [env.PROOF402_RPC_URL || "http://127.0.0.1:8545"] } },
});

const HEDERA_TESTNET = defineChain({
  id: 296,
  name: "Hedera Testnet",
  nativeCurrency: { name: "HBAR", symbol: "HBAR", decimals: 18 },
  rpcUrls: { default: { http: [env.PROOF402_HEDERA_RPC_URL || "https://testnet.hashio.io/api"] } },
});

const BASE_MAINNET = defineChain({
  id: 8453,
  name: "Base",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [env.PROOF402_BASE_MAINNET_RPC || "https://mainnet.base.org"] } },
});

export function chainFor(net: Network) {
  if (net === "anvil") return ANVIL_CHAIN;
  if (net === "hedera") return HEDERA_TESTNET;
  if (net === "basemainnet") return BASE_MAINNET;
  return baseSepolia;
}

export function rpcUrl(net: Network): string {
  if (net === "anvil") return env.PROOF402_RPC_URL || "http://127.0.0.1:8545";
  // The relay's JSON-RPC endpoint is /api — the bare host 302s to a landing page.
  if (net === "hedera") return env.PROOF402_HEDERA_RPC_URL || "https://testnet.hashio.io/api";
  if (net === "basemainnet") return env.PROOF402_BASE_MAINNET_RPC || "https://mainnet.base.org";
  return env.PROOF402_RPC_URL || "https://sepolia.base.org";
}

/**
 * Hedera's relay rejects some eth_estimateGas results that Base accepts, so
 * every contract write there supplies an explicit ceiling (see deploy.ts, which
 * learned this the hard way). 9M is under Hedera's per-transaction gas limit
 * and comfortably above anything the escrow path needs.
 */
export function gasCeiling(net: Network): { gas: bigint } | Record<string, never> {
  return net === "hedera" ? { gas: 9_000_000n } : {};
}

export function publicClient(net: Network) {
  return createPublicClient({ chain: chainFor(net), transport: http(rpcUrl(net)) });
}

export function walletClient(net: Network, privateKey: `0x${string}`) {
  return createWalletClient({
    chain: chainFor(net),
    transport: http(rpcUrl(net)),
    account: privateKeyToAccount(privateKey),
  });
}

/** Native testnet USDC on Base Sepolia (Circle's published list; verified at deploy). */
export const USDC_BASE_SEPOLIA = "0x036CbD53842c5426634e7929541eC2318f3dCF7e" as const;

export function explorerBase(net: Network): string {
  if (net === "anvil") return "http://localhost:8545";
  if (net === "hedera") return "https://hashscan.io/testnet";
  if (net === "basemainnet") return "https://basescan.org";
  return "https://sepolia.basescan.org";
}
