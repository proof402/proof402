import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { encodeAbiParameters, keccak256 } from "viem";
import { DOCS, resolveLink, slugify } from "../src/docs/registry";
import { Lexer, type Tokens } from "marked";
import { FLAVOURS, diagramId, diagramSrc } from "../src/docs/diagram";
import { DIAGRAMS } from "../src/docs/diagrams.gen";
import { erc7930 as erc7930Name, labelId, splitAgentName } from "../src/ensv2";
import { deadlineLabel, explorerTx, fmt6, sumUnits, usdc } from "../src/format";
import { fromLegacyHash, parse, pathFor } from "../src/routes";
import { BLOCK_S } from "../src/components/Tape";
import { parseSignature, signedMessage, verifyAnswer, type KeysDoc } from "../src/signature";
import { applyFilter, filterQuery, readFilter } from "../src/taskFilter";
import type { Task } from "../src/types";
import { POLICY } from "../src/verify";

const root = new URL("../../", import.meta.url).pathname;

describe("policy hash (browser) = golden vector shared with Solidity, TS agents, Haskell and C", () => {
  test("golden", () => {
    const g = JSON.parse(readFileSync(`${root}policy/golden/policy.json`, "utf8"));
    const p = {
      version: g.version, chainId: BigInt(g.chain_id), buyer: g.buyer, seller: g.seller, verifier: g.verifier, target: g.target,
      invariantId: g.invariant_id, maxAmount: BigInt(g.max_amount), deadline: BigInt(g.deadline), salt: BigInt(g.salt),
    };
    expect(keccak256(encodeAbiParameters([POLICY], [p]))).toBe(g.golden_policy_hash);
  });
});

describe("signed answers: the browser verifies what the Go signer made", () => {
  const fx = JSON.parse(readFileSync(`${root}indexer/testdata/signed-answer.json`, "utf8")) as { uri: string; body: string; header: string; keys: KeysDoc };
  const body = new TextEncoder().encode(fx.body);

  test("valid answer: both signatures hold", async () => {
    const r = await verifyAnswer(fx.uri, body, fx.header, fx.keys);
    expect(r).toMatchObject({ secp256k1: true, mldsa65: true });
    expect(r.signer).toBe(fx.keys.keys[0].secp256k1);
  });
  test("changed body fails both", async () => {
    const r = await verifyAnswer(fx.uri, new TextEncoder().encode(fx.body.replace("Captured", "Reclaimed")), fx.header, fx.keys);
    expect(r.secp256k1 || r.mldsa65).toBe(false);
  });
  test("an answer to another question fails", async () => {
    const r = await verifyAnswer("/v1/tasks/84532/77", body, fx.header, fx.keys);
    expect(r.secp256k1 || r.mldsa65).toBe(false);
  });
  test("an unpublished key is refused", async () => {
    const r = await verifyAnswer(fx.uri, body, fx.header.replace(/keyid=[0-9a-f]+/, "keyid=00"), fx.keys);
    expect(r.error).toContain("not published");
  });
  test("a broken ML-DSA signature fails only that half", async () => {
    const p = parseSignature(fx.header);
    const bad = fx.header.replace(p.mldsa65, "A" + p.mldsa65.slice(1));
    const r = await verifyAnswer(fx.uri, body, bad, fx.keys);
    expect(r).toMatchObject({ secp256k1: true, mldsa65: false });
  });
  test("message layout", () => {
    expect(new TextDecoder().decode(signedMessage("/x", new TextEncoder().encode("{}")))).toBe("proof402-answer/v1\n/x\n{}");
  });
});

const task = (id: number, state: string, buyer: string, seller: string) => ({ task_id: id, state, buyer, seller }) as unknown as Task;
const A = "0x" + "a".repeat(40), B = "0x" + "b".repeat(40), C = "0x" + "c".repeat(40);

describe("task filters (same rules as GET /v1/tasks and MCP list_tasks)", () => {
  const tasks = [task(1, "Captured", A, B), task(2, "Open", A, C), task(3, "Captured", C, B)];
  test("state, address (either side, any case), newest first", () => {
    expect(applyFilter(tasks, { state: "Captured", address: "" }).map((t) => t.task_id)).toEqual([3, 1]);
    expect(applyFilter(tasks, { state: "", address: B.toUpperCase().replace("0X", "0x") }).map((t) => t.task_id)).toEqual([3, 1]);
    expect(applyFilter(tasks, { state: "Open", address: B }).length).toBe(0);
  });
  test("invalid values in the URL are ignored, valid ones round-trip", () => {
    expect(readFilter("?state=Paid&address=0x12")).toEqual({ state: "", address: "" });
    const f = { state: "Open", address: A };
    expect(readFilter(filterQuery(f))).toEqual(f);
    expect(filterQuery({ state: "", address: "" })).toBe("");
  });
});

describe("routes", () => {
  test("paths and legacy hashes", () => {
    expect(parse("/tasks/76")).toEqual({ tab: "live", taskId: 76 });
    expect(parse("/tasks/")).toEqual({ tab: "live", taskId: null });
    expect(parse("/nope").unknown).toBe(true);
    expect(pathFor("live", 5)).toBe("/tasks/5");
    expect(fromLegacyHash("#task-76")).toBe("/tasks/76");
    expect(fromLegacyHash("#tasks")).toBe("/tasks");
    expect(fromLegacyHash("#nope")).toBeNull();
  });
});

describe("amounts are exact", () => {
  test("fmt6 / usdc", () => {
    expect(fmt6("99000")).toBe("0.099 USDC");
    expect(usdc("100000")).toBe("0.10");
    expect(usdc(1n)).toBe("0.000001");
    expect(fmt6(null)).toBe("—");
    expect(sumUnits(["1", null, "2"])).toBe(3n);
  });
  test("settled tasks show a timestamp, not 'expired'", () => {
    expect(deadlineLabel(0, "Captured").text).toBe("1970-01-01 00:00Z");
    expect(deadlineLabel(1, "Open").text).toBe("expired");
  });
  test("Base Sepolia blocks are 0.2 s (activity ages were once 10x too old)", () => {
    expect(BLOCK_S).toBe(0.2);
  });
  test("no explorer link for a local chain", () => {
    expect(explorerTx("http://127.0.0.1:8545", "0x1")).toBeNull();
    expect(explorerTx("https://sepolia.basescan.org", "0x1")).toBe("https://sepolia.basescan.org/tx/0x1");
  });
});

describe("ENS helpers", () => {
  test("agent names are one level under a .eth name", () => {
    expect(splitAgentName("Bot.YourName.eth")).toMatchObject({ label: "bot", parent: "yourname.eth" });
    expect(() => splitAgentName("yourname.eth")).toThrow();
    expect(() => splitAgentName("a.b.base.eth")).toThrow();
  });
  test("erc7930 matches the Go indexer and the site", () => {
    expect(erc7930Name(84532, "0x8063564c4d1d4a69a246db493e0f43473bb4a96a")).toBe("0x0001000003014a34148063564c4d1d4a69a246db493e0f43473bb4a96a");
  });
  test("labelId is the labelhash", () => {
    expect(labelId("eth")).toBe(BigInt("0x4f5b812789fc606be1b3b16908db13fc7a9adf7ca72641f84d75b47069d3d7f0"));
  });
});

describe("docs", () => {
  test("every registered page exists and links resolve", () => {
    for (const d of DOCS) expect(() => readFileSync(`${root}${d.path}`)).not.toThrow();
    expect(resolveLink("verify.md#2-with-foundrys-cast", "docs/api.md", "site")).toBe("/docs/verify#2-with-foundrys-cast");
    expect(resolveLink("../contracts/src/Proof402Escrow.sol", "docs/api.md", "site")).toBe("https://github.com/proof402/proof402/blob/main/contracts/src/Proof402Escrow.sol");
    expect(slugify("2. With Foundry's `cast`")).toBe("2-with-foundrys-cast");
  });
});

describe("docs diagrams", () => {
  const blocks = DOCS.flatMap((d) =>
    Lexer.lex(readFileSync(`${root}${d.path}`, "utf8"), { gfm: true })
      .filter((t) => t.type === "code" && (t as Tokens.Code).lang === "mermaid")
      .map((t) => ({ path: d.path, id: diagramId((t as Tokens.Code).text) })),
  );
  test("every Mermaid block is drawn, for every flavour (else: cd inspector/tools/diagrams && bun render.ts)", () => {
    expect(blocks.length).toBeGreaterThan(0);
    for (const b of blocks) {
      expect({ ...b, drawn: b.id in DIAGRAMS }).toEqual({ ...b, drawn: true });
      for (const f of FLAVOURS) expect(existsSync(`${root}inspector/public${diagramSrc(b.id, f)}`)).toBe(true);
    }
  });
  test("no drawn diagram is left over from an old version of a block", () => {
    expect(Object.keys(DIAGRAMS).sort()).toEqual([...new Set(blocks.map((b) => b.id))].sort());
  });
});

describe("docs task lists", () => {
  test("marked's task box token is what the renderer drops", () => {
    const item = (Lexer.lex("- [x] done\n")[0] as Tokens.List).items[0];
    expect(item.task).toBe(true);
    expect(item.tokens.map((t) => t.type)).toEqual(["checkbox", "text"]);
  });
});
