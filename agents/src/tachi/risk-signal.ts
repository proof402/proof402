/**
 * BTC network risk signal, computed deterministically from Bitcoin Signet
 * blocks pinned to a height — so the evaluator can recompute it exactly and
 * no model sits in the money path.
 *
 *   window   12 blocks ending at `height`
 *   inputs   getblockstats: total_weight, avgfeerate, time
 *   score    40·fullness + 30·min(fee/50, 1) + 30·min(intervalStd/1200, 1)   (0–100)
 */
import { SIGNET_RPC } from "./common";

export const WINDOW = 12;

type Stats = { height: number; time: number; txs: number; avgfeerate: number; total_weight: number };

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const r = await fetch(`${SIGNET_RPC}/`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "1.0", id: 1, method, params }),
  });
  const j = (await r.json()) as { result: T; error: unknown };
  if (j.error) throw new Error(`${method}: ${JSON.stringify(j.error)}`);
  return j.result;
}

export const tipHeight = () => rpc<number>("getblockcount", []);

export type RiskSignal = {
  service: "btc-risk-signal/v1";
  network: "bitcoin-signet";
  height: number;
  window: number;
  fullness: number; // mean block weight / 4,000,000, 4 dp
  avgFeeRate: number; // sat/vB, mean of block averages, 2 dp
  intervalStdS: number; // std-dev of block intervals, seconds, 1 dp
  score: number; // 0–100
  level: "low" | "elevated" | "high";
};

const r = (x: number, dp: number) => Math.round(x * 10 ** dp) / 10 ** dp;

export async function computeRiskSignal(height: number, window = WINDOW): Promise<RiskSignal> {
  const stats: Stats[] = [];
  for (let h = height - window + 1; h <= height; h++) {
    stats.push(await rpc<Stats>("getblockstats", [h, ["height", "time", "txs", "avgfeerate", "total_weight"]]));
  }
  const fullness = stats.reduce((a, s) => a + s.total_weight, 0) / stats.length / 4_000_000;
  const avgFeeRate = stats.reduce((a, s) => a + s.avgfeerate, 0) / stats.length;
  const intervals = stats.slice(1).map((s, i) => s.time - stats[i].time);
  const mean = intervals.reduce((a, x) => a + x, 0) / intervals.length;
  const intervalStdS = Math.sqrt(intervals.reduce((a, x) => a + (x - mean) ** 2, 0) / intervals.length);
  const score = Math.max(
    0,
    Math.min(100, Math.round(40 * fullness + 30 * Math.min(avgFeeRate / 50, 1) + 30 * Math.min(intervalStdS / 1200, 1))),
  );
  return {
    service: "btc-risk-signal/v1",
    network: "bitcoin-signet",
    height,
    window,
    fullness: r(fullness, 4),
    avgFeeRate: r(avgFeeRate, 2),
    intervalStdS: r(intervalStdS, 1),
    score,
    level: score >= 60 ? "high" : score >= 30 ? "elevated" : "low",
  };
}

/** Canonical bytes of a signal (fixed key order) — what the provider commits onchain. */
export function canonical(s: RiskSignal): string {
  return JSON.stringify({
    service: s.service,
    network: s.network,
    height: s.height,
    window: s.window,
    fullness: s.fullness,
    avgFeeRate: s.avgFeeRate,
    intervalStdS: s.intervalStdS,
    score: s.score,
    level: s.level,
  });
}
