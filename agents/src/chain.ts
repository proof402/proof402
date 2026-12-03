import { createPublicClient, createWalletClient, defineChain, http } from "viem";
import { baseSepolia } from "viem/chains";
import { privateKeyToAccount } from "viem/accounts";
import { env } from "./env";

export type Network = "basesepolia" | "anvil";

/** Target network: "anvil" runs the whole demo against a local Base Sepolia fork. */
export function resolveNetwork(): Network {
  const n = (env.PROOF402_NETWORK || "basesepolia").toLowerCase();
  return n === "anvil" ? "anvil" : "basesepolia";
}

const ANVIL_CHAIN = defineChain({
  id: 31337,
  name: "Anvil (local Base Sepolia fork)",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [env.PROOF402_RPC_URL || "http://127.0.0.1:8545"] } },
});

export function chainFor(net: Network) {
  return net === "anvil" ? ANVIL_CHAIN : baseSepolia;
}

export function rpcUrl(net: Network): string {
  if (net === "anvil") return env.PROOF402_RPC_URL || "http://127.0.0.1:8545";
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
  return net === "anvil" ? "http://localhost:8545" : "https://sepolia.basescan.org";
}
