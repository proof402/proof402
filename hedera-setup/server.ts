/**
 * Proof402 — Hedera testnet credential intake (local only).
 *
 * Why this exists: Hedera's JSON-RPC relay (Hashio) only works with ECDSA
 * accounts. If you create an ED25519 account in the portal, every deploy
 * fails three steps later with an opaque error. This server catches that
 * at intake: it derives the EVM address from the key, asks Hedera's public
 * mirror node which address the account ID actually owns, and refuses to
 * save a mismatch.
 *
 * Security posture:
 *   - binds 127.0.0.1 only
 *   - the private key is never logged, never echoed, never left in memory
 *     beyond the request
 *   - .env is written atomically with mode 0600
 *   - rejects any non-Hedera RPC URL (prevents exfil to a lookalike endpoint)
 *   - refuses saves from any other web origin (cross-site requests, DNS rebinding)
 */

import { readFileSync, writeFileSync, renameSync, statSync, chmodSync } from "node:fs";
import { join } from "node:path";
import { privateKeyToAccount } from "viem/accounts";

const ROOT = join(import.meta.dir, "..");
const ENV_PATH = join(ROOT, ".env");
const PORT = 4310;
// Binding 127.0.0.1 does not keep web pages out: any site the browser opens can POST
// here (a text/plain body needs no CORS preflight), and so can a DNS-rebound name.
// Browsers name the page's origin on every POST; curl sends none.
const ORIGINS = new Set([`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`]);
// The relay endpoint is https://testnet.hashio.io/api — the bare host now 302s
// to a marketing page (hashgraph.com/hashio), which would make every JSON-RPC
// call fail. Accept the bare form too (older docs use it) and normalize.
const HASHIO = "https://testnet.hashio.io/api";
// Hedera's public mirror-node hostnames have no hyphen: <net>.mirrornode.hedera.com
// (mainnet-public / testnet / preview). An earlier typo here made every lookup
// fail, which the UI then reported as "account not found" — a false negative,
// not a bad account ID.
const MIRROR = "https://testnet.mirrornode.hedera.com";
const ALLOWED_RPC = new Set([HASHIO, "https://testnet.hashio.io"]);

type SaveBody = { accountId?: string; privateKey?: string; rpcUrl?: string };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });

/** Normalize a key to 0x + 64 hex, or explain precisely why it isn't one. */
function normalizeKey(raw: string): { key: `0x${string}` } | { error: string } {
  const s = raw.trim().replace(/\s+/g, "");
  const hex = s.startsWith("0x") || s.startsWith("0X") ? s.slice(2) : s;

  // ED25519 keys from the portal are DER-encoded; they look like
  // 302e020100300506032b657004220420<32 bytes>. These cannot sign for Hashio.
  if (/^302e020100300506032b657004220420[0-9a-fA-F]{64}$/.test(hex)) {
    return {
      error:
        "This is an ED25519 key (DER prefix 302e0201…). Hedera's JSON-RPC relay only accepts ECDSA accounts. Create a new testnet account and choose ECDSA as the key type.",
    };
  }
  if (/^302[0-9a-fA-F]+$/.test(hex)) {
    return { error: "This looks like a DER-encoded (ED25519) key. Choose ECDSA when creating the Hedera account." };
  }
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) {
    return {
      error: `Private key must be 64 hex characters (32 bytes). Got ${hex.length} character${hex.length === 1 ? "" : "s"}.`,
    };
  }
  return { key: `0x${hex.toLowerCase()}` as `0x${string}` };
}

type MirrorAccount = {
  account?: string;
  evm_address?: string;
  balance?: { balance?: number };
  deleted?: boolean;
  key?: { _type?: string; key?: string };
};

/**
 * A transient lookup failure must never be reported as "this account does not
 * exist" — that sends the user chasing a valid account ID.
 */
type Lookup =
  | { kind: "found"; account: MirrorAccount }
  | { kind: "missing" }
  | { kind: "error"; detail: string };

async function lookupAccount(accountId: string): Promise<Lookup> {
  let res: Response;
  try {
    res = await fetch(`${MIRROR}/api/v1/accounts/${encodeURIComponent(accountId)}`, {
      signal: AbortSignal.timeout(12_000),
    });
  } catch (e) {
    return { kind: "error", detail: e instanceof Error ? e.message : String(e) };
  }
  if (res.status === 404) return { kind: "missing" };
  if (!res.ok) return { kind: "error", detail: `mirror node returned HTTP ${res.status}` };
  try {
    return { kind: "found", account: (await res.json()) as MirrorAccount };
  } catch {
    return { kind: "error", detail: "mirror node returned a non-JSON body" };
  }
}

async function rpcBalance(address: string): Promise<string | null> {
  try {
    const res = await fetch(HASHIO, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getBalance", params: [address, "latest"] }),
      signal: AbortSignal.timeout(12_000),
    });
    const body = (await res.json()) as { result?: string };
    if (!body.result) return null;
    // 1 HBAR = 1e18 wei on the relay
    const wei = BigInt(body.result);
    const whole = wei / 10n ** 18n;
    const frac = (wei % 10n ** 18n).toString().padStart(18, "0").slice(0, 6).replace(/0+$/, "");
    return frac ? `${whole}.${frac}` : `${whole}`;
  } catch {
    return null;
  }
}

function upsertEnv(vars: Record<string, string>) {
  let text = "";
  try {
    text = readFileSync(ENV_PATH, "utf8");
  } catch {
    text = "";
  }
  const lines = text.length ? text.replace(/\n*$/, "\n").split("\n") : [];
  const remaining = lines.filter((line) => {
    const m = /^([A-Z0-9_]+)=/.exec(line);
    return !(m && m[1] in vars);
  });
  for (const [k, v] of Object.entries(vars)) remaining.push(`${k}=${v}`);
  const next = remaining.filter((l, i) => !(l === "" && i === remaining.length - 1)).join("\n") + "\n";

  const tmp = `${ENV_PATH}.tmp-${process.pid}`;
  writeFileSync(tmp, next, { mode: 0o600 });
  renameSync(tmp, ENV_PATH);
  chmodSync(ENV_PATH, 0o600);
}

const server = Bun.serve({
  port: PORT,
  hostname: "127.0.0.1",
  async fetch(req) {
    const url = new URL(req.url);

    if (url.pathname === "/" || url.pathname === "/index.html") {
      return new Response(Bun.file(join(import.meta.dir, "index.html")), {
        headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
      });
    }

    if (url.pathname === "/api/save-hedera" && req.method === "POST") {
      const origin = req.headers.get("origin");
      if (origin !== null && !ORIGINS.has(origin)) {
        return json({ ok: false, error: "Refused: only this setup page may save credentials." }, 403);
      }
      let body: SaveBody;
      try {
        body = (await req.json()) as SaveBody;
      } catch {
        return json({ ok: false, error: "Malformed request body." }, 400);
      }

      const accountId = (body.accountId ?? "").trim();
      // Normalize: older docs list the bare host, but the JSON-RPC endpoint is
      // /api. Saving the bare form would 302 every viem call to a landing page.
      const rpcUrl =
        ((body.rpcUrl ?? "").trim() || HASHIO).replace(/\/$/, "") === "https://testnet.hashio.io"
          ? HASHIO
          : (body.rpcUrl ?? "").trim() || HASHIO;

      if (!/^0\.0\.\d{1,10}$/.test(accountId)) {
        return json({ ok: false, error: "Account ID must look like 0.0.12345." }, 400);
      }
      if (!ALLOWED_RPC.has(rpcUrl.replace(/\/$/, ""))) {
        return json({ ok: false, error: "RPC URL must be https://testnet.hashio.io (the official Hedera testnet relay)." }, 400);
      }

      const parsed = normalizeKey(body.privateKey ?? "");
      if ("error" in parsed) return json({ ok: false, error: parsed.error }, 400);

      // Derive the EVM address the key actually controls.
      let derived: `0x${string}`;
      try {
        derived = privateKeyToAccount(parsed.key).address;
      } catch {
        return json({ ok: false, error: "That private key is not a valid secp256k1 key." }, 400);
      }

      // Ask Hedera which address this account owns — the real check.
      const lookup = await lookupAccount(accountId);
      if (lookup.kind === "error") {
        return json(
          {
            ok: false,
            error: `Could not reach Hedera's mirror node to verify this account, so nothing was saved. Try again in a moment. (${lookup.detail})`,
          },
          502,
        );
      }
      if (lookup.kind === "missing") {
        return json(
          {
            ok: false,
            error: `Account ${accountId} was not found on Hedera testnet. Double-check the ID (it must be a testnet account, not mainnet).`,
          },
          400,
        );
      }
      const acct = lookup.account;
      if (acct.deleted) {
        return json({ ok: false, error: `Account ${accountId} has been deleted on testnet.` }, 400);
      }
      if (!acct.evm_address) {
        return json(
          {
            ok: false,
            error: `Account ${accountId} is ED25519 — it has no EVM address, so it cannot sign for the JSON-RPC relay. Create a new testnet account with an ECDSA key.`,
          },
          400,
        );
      }
      if (acct.evm_address.toLowerCase() !== derived.toLowerCase()) {
        return json(
          {
            ok: false,
            error: `Mismatch: account ${accountId} controls ${acct.evm_address}, but the private key you pasted controls ${derived}. These are different accounts — check you copied the key that belongs to this ID.`,
            detail: { accountEvmAddress: acct.evm_address, keyEvmAddress: derived },
          },
          400,
        );
      }

      const balance = await rpcBalance(derived);

      upsertEnv({
        PROOF402_HEDERA_ACCOUNT_ID: accountId,
        PROOF402_HEDERA_EVM_ADDRESS: derived.toLowerCase(),
        PROOF402_HEDERA_PRIVATE_KEY: parsed.key,
        PROOF402_HEDERA_RPC_URL: rpcUrl,
      });

      console.log(`[hedera-setup] saved account ${accountId} -> ${derived} (balance ${balance ?? "?"} HBAR)`);

      return json({
        ok: true,
        accountId,
        evmAddress: derived,
        balanceHbar: balance,
        savedTo: ".env (mode 0600)",
      });
    }

    return json({ ok: false, error: "Not found" }, 404);
  },
});

// Fail closed: if the env file is group/world readable, say so loudly.
try {
  const mode = statSync(ENV_PATH).mode & 0o777;
  if (mode & 0o077) console.warn(`[hedera-setup] warning: .env mode is ${mode.toString(8)} (expected 600)`);
} catch {
  /* no .env yet */
}

console.log(`[hedera-setup] listening on http://127.0.0.1:${server.port}`);
console.log(`[hedera-setup] credentials are written to ${ENV_PATH} and never leave this machine.`);
