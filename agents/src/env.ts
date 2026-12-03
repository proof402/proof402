import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Repository root (two levels up from agents/src). */
export const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/**
 * Loads the repo-root environment file (never committed; secrets only) and merges
 * it under the real process environment. Nothing here prints secret values.
 */
function loadRootEnv(): Record<string, string> {
  const path = join(REPO_ROOT, ".env");
  const out: Record<string, string> = {};
  if (!existsSync(path)) return out;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const i = t.indexOf("=");
    if (i > 0) out[t.slice(0, i).trim()] = t.slice(i + 1).trim();
  }
  return out;
}

export const env: Record<string, string> = {
  ...loadRootEnv(),
  ...(process.env as Record<string, string>),
};

export function mustEnv(key: string): string {
  const v = env[key];
  if (!v) throw new Error(`missing required env var: ${key}`);
  return v;
}

/** True when the current run targets Hedera testnet. */
function networkIsHedera(): boolean {
  return (env.PROOF402_NETWORK || "").toLowerCase() === "hedera";
}

/** Public address of a named wallet (addresses are public info). */
export function addressOf(name: "DEPLOYER" | "BUYER" | "SPECIALIST_A" | "SPECIALIST_B"): `0x${string}` {
  // On Hedera the deployer is the account created in the portal, not the Base
  // deployer — its EVM address was derived and stored at credential intake.
  if (name === "DEPLOYER" && networkIsHedera() && env.PROOF402_HEDERA_EVM_ADDRESS) {
    return env.PROOF402_HEDERA_EVM_ADDRESS as `0x${string}`;
  }
  return mustEnv(`PROOF402_${name}_ADDRESS`) as `0x${string}`;
}

/** Private key of a named wallet — never log this value. */
export function keyOf(name: "DEPLOYER" | "BUYER" | "SPECIALIST_A" | "SPECIALIST_B"): `0x${string}` {
  if (name === "DEPLOYER" && networkIsHedera() && env.PROOF402_HEDERA_PRIVATE_KEY) {
    return env.PROOF402_HEDERA_PRIVATE_KEY as `0x${string}`;
  }
  return mustEnv(`PROOF402_${name}_PRIVATE_KEY`) as `0x${string}`;
}
