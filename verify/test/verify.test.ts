import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { verifyAnswer, type KeysDoc } from "../../inspector/src/signature";
import { verifyTask, type CheckStatus } from "../../inspector/src/verify";
import { fetchTask } from "../src/api";
import { main, parseArgs } from "../src/cli";

// Real answers captured from the live API (task 116, Base Sepolia), with their signatures.
const FX = join(import.meta.dir, "fixtures");
const raw = (f: string) => new Uint8Array(readFileSync(join(FX, f)));
const text = (f: string) => readFileSync(join(FX, f), "utf8").trim();
const keys = JSON.parse(text("keys.json")) as KeysDoc;
const TASK_URI = "/v1/tasks/84532/116";
const ATTEMPTS_URI = "/v1/tasks/84532/116/attempts";

const tamper = (b: Uint8Array) => new TextEncoder().encode(new TextDecoder().decode(b).replace('"payout":"99000"', '"payout":"99001"'));

describe("signed answers", () => {
  test("a captured answer verifies under both schemes", async () => {
    const r = await verifyAnswer(TASK_URI, raw("task.json"), text("task.sig"), keys);
    expect(r.error).toBeUndefined();
    expect(r.secp256k1).toBe(true);
    expect(r.mldsa65).toBe(true);
  });

  test("one changed byte in the body fails both schemes", async () => {
    const body = tamper(raw("task.json"));
    expect(new TextDecoder().decode(body)).toContain('"payout":"99001"');
    const r = await verifyAnswer(TASK_URI, body, text("task.sig"), keys);
    expect(r.secp256k1).toBe(false);
    expect(r.mldsa65).toBe(false);
  });

  test("a signature is bound to its URI", async () => {
    const r = await verifyAnswer(ATTEMPTS_URI, raw("task.json"), text("task.sig"), keys);
    expect(r.secp256k1 || r.mldsa65).toBe(false);
  });

  test("a key that is not published is reported, not trusted", async () => {
    const r = await verifyAnswer(TASK_URI, raw("task.json"), text("task.sig"), { keys: [] });
    expect(r.error).toContain("not published");
    expect(r.secp256k1 || r.mldsa65).toBe(false);
  });
});

describe("arguments", () => {
  test("a task id and options", () => {
    const a = parseArgs(["116", "--json", "--rpc", "https://a.example/", "--rpc", "https://b.example", "--api", "http://127.0.0.1:9/"]);
    expect(a).toEqual({ taskId: 116, api: "http://127.0.0.1:9", rpc: ["https://a.example", "https://b.example"], json: true });
  });
  test.each([[[]], [["0"]], [["-3"]], [["abc"]], [["1", "2"]], [["1", "--rpc"]], [["1", "--rpc", "file:///etc/passwd"]], [["1", "--api", "javascript:alert(1)"]], [["1", "--nope"]]])(
    "rejects %j",
    (argv) => {
      const r = parseArgs(argv as string[]);
      expect("exit" in r && r.exit).toBe(2);
    },
  );
  test("--help and --version exit 0", () => {
    expect(parseArgs(["--help"])).toMatchObject({ exit: 0 });
    expect(parseArgs(["-v"])).toMatchObject({ exit: 0, out: "0.1.2" });
  });
});

// A local stand-in for the API, serving the captured answers (or altered ones).
type Mode = "honest" | "tampered" | "unsigned" | "other-task" | "foreign-proofs" | "hostile";
let mode: Mode = "honest";
let server: ReturnType<typeof Bun.serve>;
let api = "";

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    fetch(req) {
      const path = new URL(req.url).pathname;
      if (path === "/.well-known/proof402-keys.json") return Response.json(keys);
      if (path === "/deployments.json") return new Response(readFileSync(join(import.meta.dir, "../../deployments/basesepolia.json")));
      const pick = path === TASK_URI ? "task" : path === ATTEMPTS_URI ? "attempts" : null;
      if (!pick) return new Response("not found", { status: 404 });
      let body = raw(`${pick}.json`);
      if (mode === "tampered" && pick === "task") body = tamper(body);
      if (mode === "other-task" && pick === "task") body = new TextEncoder().encode(new TextDecoder().decode(body).replace('"task_id":116', '"task_id":117'));
      if (mode === "hostile" && pick === "task") body = new TextEncoder().encode(new TextDecoder().decode(body).replace('"state":"Captured"', '"state":"\\u001b]0;pwned\\u0007\\u001b[2J"'));
      if (mode === "foreign-proofs" && pick === "attempts") body = new TextEncoder().encode(new TextDecoder().decode(body).replace('"task_id":116', '"task_id":115'));
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (mode !== "unsigned") headers["proof402-signature"] = text(`${pick}.sig`);
      return new Response(body, { headers });
    },
  });
  api = `http://127.0.0.1:${server.port}`;
});
afterAll(() => server.stop(true));

describe("fetching a task", () => {
  test("honest answers: both signatures valid", async () => {
    mode = "honest";
    const t = await fetchTask(116, 84532, api);
    expect(t.task.body.state).toBe("Captured");
    expect(t.attempts.body.attempts).toHaveLength(1);
    for (const s of [t.task.signature, t.attempts.signature]) expect(s.secp256k1 && s.mldsa65).toBe(true);
  });

  test("a tampered answer is caught by its signature", async () => {
    mode = "tampered";
    const t = await fetchTask(116, 84532, api);
    expect(t.task.signature.secp256k1 || t.task.signature.mldsa65).toBe(false);
    expect(t.attempts.signature.secp256k1 && t.attempts.signature.mldsa65).toBe(true);
  });

  test("an unsigned answer is reported as unsigned", async () => {
    mode = "unsigned";
    const t = await fetchTask(116, 84532, api);
    expect(t.task.signature.error).toContain("no signature");
  });

  test("an answer about a different task is refused", async () => {
    mode = "other-task";
    await expect(fetchTask(116, 84532, api)).rejects.toThrow("answered task 117");
  });

  test("proofs belonging to another task are refused", async () => {
    mode = "foreign-proofs";
    await expect(fetchTask(116, 84532, api)).rejects.toThrow("another task's proofs");
  });

  test("terminal escapes in an answer are not printed", async () => {
    mode = "hostile";
    const out: string[] = [];
    const log = console.log;
    console.log = (...a: unknown[]) => void out.push(a.join(" "));
    try {
      await main(["116", "--api", api, "--rpc", "http://127.0.0.1:9"]);
    } finally {
      console.log = log;
    }
    const text = out.join("\n");
    expect(text).toContain("pwned");
    expect(text).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/);
  });

  test("a missing task is a usage error, exit 2", async () => {
    mode = "honest";
    expect(await main(["999999", "--api", api])).toBe(2);
  });
});

// The anchor check runs before any chain read, so it is tested here against the repo's own
// deployments file, with the RPC pointed at a closed port.
describe("the published contracts", () => {
  const anchor = async (change: (t: Record<string, unknown>) => void) => {
    const task = JSON.parse(text("task.json"));
    change(task);
    const seen = new Map<string, { status: CheckStatus; detail?: string }>();
    await verifyTask(task, [], (id, status, detail) => void seen.set(id, { status, detail }), {
      rpcUrls: ["http://127.0.0.1:1"],
      deploymentsUrl: `${api}/deployments.json`,
    });
    return seen.get("anchor")!;
  };

  test("a task on a published escrow, judged by Proof402's verifier, passes", async () => {
    const r = await anchor(() => {});
    expect(r.status).toBe("ok");
  });

  test("a task judged by any other verifier fails, though the escrow is Proof402's", async () => {
    // The escrow accepts whatever verifier the buyer names, including one that passes everything.
    const r = await anchor((t) => void (t.verifier = "0x00000000000000000000000000000000000a11ce"));
    expect(r.status).toBe("fail");
    expect(r.detail).toContain("never checked by Proof402");
  });

  test("an escrow the repo does not publish fails", async () => {
    const r = await anchor((t) => void (t.escrow = "0x00000000000000000000000000000000000b0b00"));
    expect(r.status).toBe("fail");
  });
});

// Reads Base Sepolia's public RPC; run with PROOF402_LIVE=1.
describe.skipIf(!process.env.PROOF402_LIVE)("live chain", () => {
  test("task 116 passes all eight checks", async () => {
    mode = "honest";
    expect(await main(["116", "--api", api, "--json"])).toBe(0);
  }, 60_000);
});
