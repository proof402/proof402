import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { keccak256 } from "viem";
import { gasCeiling } from "../src/chain";
import { invalidWithdrawOnly } from "../src/evidence";
import { encodePolicy, policyHash, type Policy } from "../src/policy";
import { buildRegistrationFile, registrationDataUri } from "../src/registry8004";
import { accepts, exactRequirements, X402_PRICE } from "../src/x402";

const root = new URL("../../", import.meta.url).pathname;

describe("policy hash", () => {
  test("agents' encoder = golden vector (Solidity, browser, Haskell, C)", () => {
    const g = JSON.parse(readFileSync(`${root}policy/golden/policy.json`, "utf8"));
    const p: Policy = {
      version: g.version, chainId: g.chain_id, buyer: g.buyer, seller: g.seller, verifier: g.verifier, target: g.target,
      invariantId: g.invariant_id, maxAmount: BigInt(g.max_amount), deadline: g.deadline, salt: BigInt(g.salt),
    };
    expect(keccak256(encodePolicy(p))).toBe(g.golden_policy_hash);
    expect(policyHash(p)).toBe(g.golden_policy_hash);
    expect((encodePolicy(p).length - 2) / 2).toBe(320); // ten static words, no offsets
  });
});

describe("regressions", () => {
  test("the heist endpoint's pinned evidence is the agents' own known-invalid composition (indexer/heist.go)", () => {
    const go = readFileSync(`${root}indexer/heist.go`, "utf8").match(/heistEvidenceHex = "(0x[0-9a-f]+)"/)![1];
    expect(invalidWithdrawOnly(5_000_000n)).toBe(go as `0x${string}`);
  });
  test("Hedera writes carry an explicit gas ceiling (its relay's estimator rejects calls Base accepts)", () => {
    expect(gasCeiling("hedera")).toEqual({ gas: 9_000_000n });
    expect(gasCeiling("basesepolia")).toEqual({});
  });
  test("the default 402 lists only `exact`: stock x402 clients reject an offer with an unknown scheme", () => {
    const offers = accepts("basesepolia", "https://proof402.isworking.dev/x402/audit");
    expect(offers.map((o) => o.scheme)).toEqual(["exact"]);
  });
  test("the price stays within stock x402 clients' default spend cap (0.10 USDC)", () => {
    expect(X402_PRICE).toBe(100_000n);
    const exact = exactRequirements("basesepolia", "r")!;
    expect(BigInt(exact.maxAmountRequired)).toBeLessThanOrEqual(100_000n);
    const dep = JSON.parse(readFileSync(`${root}deployments/basesepolia.json`, "utf8"));
    expect(exact.payTo.toLowerCase()).toBe(dep.x402Intake.address.toLowerCase());
    expect(exact.asset.toLowerCase()).toBe("0x036cbd53842c5426634e7929541ec2318f3dcf7e");
  });
});

describe("ERC-8004 registration files", () => {
  test("B lists its x402 services by capability; the data URI round-trips", () => {
    const f = buildRegistrationFile("SPECIALIST_B", { agentId: 3, agentRegistry: "eip155:84532:0x8063564c4d1d4a69a246db493e0f43473bb4a96a" });
    expect(f.services.map((s) => s.name)).toEqual(["ENS", "x402", "x402"]);
    expect(f.services.flatMap((s) => s.capabilities ?? [])).toEqual(["btc-risk-signal", "exploit-audit"]);
    const uri = registrationDataUri(f);
    expect(JSON.parse(Buffer.from(uri.split(",")[1], "base64").toString("utf8"))).toEqual(f);
  });
  test("the site's copy of B's file advertises the same services as the chain's", () => {
    const site = JSON.parse(readFileSync(`${root}inspector/public/agents/b.json`, "utf8"));
    const chain = buildRegistrationFile("SPECIALIST_B");
    expect(site.services.filter((s: { name: string }) => s.name === "x402")).toEqual(chain.services.filter((s) => s.name === "x402"));
  });
  test("buyer and A sell nothing", () => {
    expect(buildRegistrationFile("BUYER").services.map((s) => s.name)).toEqual(["ENS"]);
    expect(buildRegistrationFile("SPECIALIST_A").services.map((s) => s.name)).toEqual(["ENS"]);
  });
});
