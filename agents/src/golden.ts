import { readFileSync } from "node:fs";
import { join } from "node:path";
import { keccak256 } from "viem";
import { REPO_ROOT } from "./env";
import { encodePolicy, type Policy } from "./policy";

/**
 * Golden-vector parity check: TypeScript vs the pinned hash shared with Solidity
 * (`contracts/test/PolicyGolden.t.sol`) and the JSON vector
 * (`policy/golden/policy.json`). Exit 1 on mismatch.
 */
const g = JSON.parse(readFileSync(join(REPO_ROOT, "policy/golden/policy.json"), "utf8"));

const p: Policy = {
  version: g.version,
  chainId: g.chain_id,
  buyer: g.buyer,
  seller: g.seller,
  verifier: g.verifier,
  target: g.target,
  invariantId: g.invariant_id,
  maxAmount: BigInt(g.max_amount),
  deadline: g.deadline,
  salt: BigInt(g.salt),
};

const hash = keccak256(encodePolicy(p));

if (hash !== g.golden_policy_hash) {
  console.error("GOLDEN MISMATCH");
  console.error("  ts:     ", hash);
  console.error("  pinned: ", g.golden_policy_hash);
  process.exit(1);
}

console.log(`golden policy hash OK (ts == solidty == json): ${hash}`);
