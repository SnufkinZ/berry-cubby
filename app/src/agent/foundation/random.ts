/**
 * Seeded randomness (plan_agent §3). Agent code draws randomness and ids
 * only from a `Random`, so replays and tests are deterministic.
 */
export interface Random {
  /** A float in [0, 1). */
  next(): number;
  /** An id with the given prefix, e.g. `turn_3f9c0a1b2d4e`. */
  id(prefix: string): string;
}

/** mulberry32: small, fast and good enough for jitter and ids. */
export function seededRandom(seed: number): Random {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const hex = () => Math.floor(next() * 0x1000000).toString(16).padStart(6, '0');
  return { next, id: (prefix) => `${prefix}_${hex()}${hex()}` };
}

/** A random seed for production use; tests pass a fixed one. */
export function freshSeed(): number {
  return Math.floor(Math.random() * 0x100000000);
}
