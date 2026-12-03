import { createPublicClient, createWalletClient, defineChain, http } from "viem";
import { baseSepolia } from "viem/chains";
import { privateKeyToAccount } from "viem/accounts";
import { env } from "./env";

export type Network = "basesepolia" | "anvil" | "hedera";

/** Target network: "anvil" runs locally, "hedera" deploys to Hedera testnet. */
export function resolveNetwork(): Network {
  const n = (env.PROOF402_NETWORK || "basesepolia").toLowerCase();
  if (n === "anvil") return "anvil";
  if (n === "hedera") return "hedera";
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
  rpcUrls: { default: { http: [env.PROOF402_HEDERA_RPC_URL || "https://testnet.hashio.io"] } },
});

export function chainFor(net: Network) {
  if (net === "anvil") return ANVIL_CHAIN;
  if (net === "hedera") return HEDERA_TESTNET;
  return baseSepolia;
}

export function rpcUrl(net: Network): string {
  if (net === "anvil") return env.PROOF402_RPC_URL || "http://127.0.0.1:8545";
  if (net === "hedera") return env.PROOF402_HEDERA_RPC_URL || "https://testnet.hashio.io";
  return env.PROOF402_RPC_URL || "https://sepolia.base.org";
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
  return "https://sepolia.basescan.org";
}
