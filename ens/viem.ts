// The parts of viem the setup page uses, bundled by serve.ts from the lockfile-pinned
// install: the page signs with the pay402.base.eth owner's wallet, so no code it runs
// is fetched from a CDN at load time.
export {
  createPublicClient, createWalletClient, custom, http, defineChain,
  keccak256, toBytes, concat, encodeFunctionData, getAddress, hexToBigInt,
} from "viem";
