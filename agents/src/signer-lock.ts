/**
 * One async mutex per signing key. The loop and the x402 seller run in the
 * same process and both sign as the buyer and as specialist B; without
 * serialization two writes would race on the same account nonce.
 */
const tails = new Map<string, Promise<unknown>>();

export function withSigner<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const prev = tails.get(name) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  tails.set(name, run.catch(() => undefined));
  return run;
}
