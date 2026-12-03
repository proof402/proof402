/** Maps a wallet address to its ENS name (display metadata only, never settlement identity). */
const ENS_NAMES: Record<string, string> = {
  "0x1090551dc7c65d06E2119d2d20993D2fd0934324": "buyer.pay402.base.eth",
  "0xd06d3C60fb0A60b9526F53409482d1fC9b53D5ba": "a.pay402.base.eth",
  "0x1254205b25B8fa17546Ed70aDD7b7e1e9a7cd008": "b.pay402.base.eth",
};

export function ensName(address: string): string | null {
  return ENS_NAMES[address] ?? null;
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
  const v = BigInt(units);
  const whole = v / 1_000_000n;
  const frac = (v % 1_000_000n).toString().padStart(6, "0").slice(0, 2);
  return `${whole}.${frac} ${symbol}`;
}

export function explorerTx(base: string, hash: string | null | undefined): string | null {
  if (!hash || !base) return null;
  if (base.startsWith("http://localhost") || base.startsWith("http://127.0.0.1")) return null; // local chain: no explorer
  return `${base}/tx/${hash}`;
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
