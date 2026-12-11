// Fixed-window attempt counter: at most maxPerKey tries per key and maxGlobal overall per window.
// In memory on purpose - a bot restart resetting the counters is harmless next to the cost of
// another dependency, and there is a single bot instance.
export function createAttemptLimiter(options: {
  maxPerKey: number;
  maxGlobal: number;
  windowMs: number;
  now?: () => number;
}): { attempt(key: string): boolean } {
  const now = options.now ?? (() => Date.now());
  let windowStart = now();
  let global = 0;
  const perKey = new Map<string, number>();

  return {
    attempt(key: string): boolean {
      if (now() - windowStart >= options.windowMs) {
        windowStart = now();
        global = 0;
        perKey.clear();
      }

      const count = (perKey.get(key) ?? 0) + 1;
      perKey.set(key, count);
      global += 1;

      return count <= options.maxPerKey && global <= options.maxGlobal;
    }
  };
}
