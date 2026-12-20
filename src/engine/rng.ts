// Deterministic seeded PRNG (mulberry32). No Math.random / Date.now in engine.
export interface Rng {
  next(): number;
  int(maxExclusive: number): number;
  chance(probability: number): boolean;
  readonly seed: number;
  readonly draws: number;
}

export function createRng(seed: number): Rng {
  let state = seed >>> 0;
  let draws = 0;
  const next = () => {
    draws++;
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int(maxExclusive) { return Math.floor(next() * maxExclusive); },
    chance(p) { return p > 0 && next() < p; },
    get seed() { return seed; },
    get draws() { return draws; },
  };
}
