// Pure JavaScript seeded deterministic PRNG (Mulberry32).
// Zero React, DOM, or OpenLayers imports.

const DEFAULT_SEED = 0x6d2b79f5;

/**
 * Converts a numeric or string seed into a non-zero uint32 seed.
 */
export function normalizeSeed(seed) {
  if (typeof seed === 'number' && Number.isFinite(seed)) {
    const u = Math.trunc(seed) >>> 0;
    return u === 0 ? DEFAULT_SEED : u;
  }

  if (typeof seed === 'string' && seed.trim().length > 0) {
    const trimmed = seed.trim();
    const asNum = Number(trimmed);
    if (Number.isFinite(asNum)) {
      const u = Math.trunc(asNum) >>> 0;
      return u === 0 ? DEFAULT_SEED : u;
    }
    // Simple FNV-1a 32-bit string hash
    let hash = 2166136261;
    for (let i = 0; i < trimmed.length; i += 1) {
      hash ^= trimmed.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const u = hash >>> 0;
    return u === 0 ? DEFAULT_SEED : u;
  }

  return DEFAULT_SEED;
}

/**
 * Advances a Mulberry32 uint32 state and returns { value, nextState }
 * where value is uniformly distributed in [0, 1).
 */
export function nextPrng(state) {
  const nextState = ((state >>> 0) + 0x6d2b79f5) >>> 0;
  let t = nextState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return { value, nextState };
}

/**
 * Rolls a percentage check in [0, 100]. Always advances rngState cleanly.
 * Guarantees 0% never passes and 100% always passes.
 */
export function rollPercent(percent, rngState) {
  const { value, nextState } = nextPrng(rngState);
  const roll = value * 100;
  if (percent <= 0) {
    return { passed: false, roll, nextState };
  }
  if (percent >= 100) {
    return { passed: true, roll, nextState };
  }
  return { passed: roll < percent, roll, nextState };
}

/**
 * Uniformly picks an integer index in [0, length - 1].
 */
export function pickIndex(length, rngState) {
  if (!Number.isInteger(length) || length <= 0) {
    throw new Error('pickIndex requires a positive integer length.');
  }
  const { value, nextState } = nextPrng(rngState);
  const index = Math.min(length - 1, Math.floor(value * length));
  return { index, nextState };
}
