import { encodeAbiParameters, keccak256, parseAbiParameters, type Address, type Hex } from "viem";

/**
 * Canonical Proof402 policy — TypeScript mirror of the Solidity `Proof402Types.Policy`
 * encoding. The SAME vector is pinned three ways:
 *   - Solidity: `contracts/test/PolicyGolden.t.sol`
 *   - JSON:     `policy/golden/policy.json`
 *   - here:     `src/golden.ts` (run with `bun run golden`)
 * Field order is part of the commitment. Do not reorder.
 */
export const POLICY_VERSION = 1;

export interface Policy {
  version: number; // uint16 — set by the escrow
  chainId: number; // uint64 — set by the escrow
  buyer: Address;
  seller: Address;
  verifier: Address;
  target: Address;
  invariantId: Hex;
  maxAmount: bigint; // USDC atomic units (6 dp)
  deadline: number; // unix seconds, uint64
  salt: bigint;
}

const POLICY_SHAPE = parseAbiParameters(
  "(uint16,uint64,address,address,address,address,bytes32,uint256,uint64,uint256)"
);

/** keccak256(abi.encode(policy)) — 10 words, identical to Solidity `abi.encode(struct)`. */
export function encodePolicy(p: Policy): Hex {
  return encodeAbiParameters(POLICY_SHAPE, [[
    p.version,
    BigInt(p.chainId),
    p.buyer,
    p.seller,
    p.verifier,
    p.target,
    p.invariantId,
    p.maxAmount,
    BigInt(p.deadline),
    p.salt,
  ]]);
}

export function policyHash(p: Policy): Hex {
  return keccak256(encodePolicy(p));
}

/** Task terms as the buyer's tooling assembles them (escrow overrides version/chainId). */
export function buildPolicy(input: {
  chainId: number;
  buyer: Address;
  seller: Address;
  verifier: Address;
  target: Address;
  invariantId: Hex;
  maxAmount: bigint;
  deadline: number;
  salt: bigint;
}): Policy {
  return { version: POLICY_VERSION, ...input };
}
