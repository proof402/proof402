import { verifiedName } from "./agents";

/** Verified ENS name for an address — discovered live from the ERC-8004 registry and checked both ways (agents.ts). */
export function ensName(address: string): string | null {
  return address ? verifiedName(address) : null;
}

export function short(addr: string, n = 4): string {
  if (!addr) return "—";
  if (addr.length <= 2 * n + 2) return addr;
  return `${addr.slice(0, n + 2)}…${addr.slice(-n)}`;
}

export function shortHash(h: string, n = 8): string {
  if (!h) return "—";
  return `${h.slice(0, n)}…${h.slice(-6)}`;
}

/** 6-decimal atomic units → human string. */
export function fmt6(units: string | null | undefined, symbol = "USDC"): string {
  if (units === null || units === undefined) return "—";
  // Exact: at least two decimals, more when the amount has them (0.099 stays 0.099;
  // truncating to cents would misstate what was paid).
  const v = BigInt(units);
  const neg = v < 0n;
  const a = neg ? -v : v;
  const whole = a / 1_000_000n;
  const frac = (a % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "").padEnd(2, "0");
  return `${neg ? "-" : ""}${whole}.${frac} ${symbol}`;
}

/** Exact USDC amount without the symbol (atomic units, 6 dp). */
export const usdc = (units: string | bigint | number | null | undefined): string =>
  units === null || units === undefined ? "—" : fmt6(String(units), "").trim();

/** Exact sum of atomic amounts. */
export const sumUnits = (xs: (string | null | undefined)[]): bigint => xs.reduce((n, x) => n + BigInt(x ?? "0"), 0n);

export function explorerTx(base: string, hash: string | null | undefined): string | null {
  if (!hash || !base) return null;
  if (base.startsWith("http://localhost") || base.startsWith("http://127.0.0.1")) return null; // local chain: no explorer
  return `${base}/tx/${hash}`;
}

/**
 * Deadline cell text. A settled task is not "expired" — the deadline merely
 * passed after the outcome was already decided — so terminal states show the
 * timestamp, and only an Open task gets a live countdown.
 */
export function deadlineLabel(deadline: number, state: string): { text: string; muted: boolean } {
  if (state !== "Open") {
    const iso = new Date(deadline * 1000).toISOString().slice(0, 16).replace("T", " ");
    return { text: `${iso}Z`, muted: true };
  }
  const dl = timeLeft(deadline);
  return { text: dl.text, muted: dl.expired };
}

export function timeLeft(deadline: number): { text: string; expired: boolean } {
  const now = Math.floor(Date.now() / 1000);
  const d = deadline - now;
  if (d <= 0) return { text: "expired", expired: true };
  if (d < 90) return { text: `${d}s left`, expired: false };
  if (d < 5400) return { text: `${Math.round(d / 60)}m left`, expired: false };
  return { text: `${Math.round(d / 3600)}h left`, expired: false };
}

export function copy(text: string): void {
  void navigator.clipboard?.writeText(text).catch(() => {});
}
