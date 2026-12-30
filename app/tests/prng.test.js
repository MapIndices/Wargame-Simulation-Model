import { describe, expect, it } from 'vitest';
import {
  nextPrng,
  normalizeSeed,
  pickIndex,
  rollPercent,
} from '../src/engine/prng.js';

describe('Seeded Mulberry32 PRNG', () => {
  it('produces identical sequences for the same seed and different sequences for different seeds', () => {
    const s1 = normalizeSeed(42);
    const s2 = normalizeSeed('42');
    const s3 = normalizeSeed(9999);

    expect(s1).toBe(s2);
    expect(s1).not.toBe(s3);

    let a = s1;
    let b = s2;
    let c = s3;
    const seqA = [];
    const seqB = [];
    const seqC = [];

    for (let i = 0; i < 10; i += 1) {
      const ra = nextPrng(a);
      const rb = nextPrng(b);
      const rc = nextPrng(c);
      a = ra.nextState;
      b = rb.nextState;
      c = rc.nextState;
      expect(ra.value).toBeGreaterThanOrEqual(0);
      expect(ra.value).toBeLessThan(1);
      seqA.push(ra.value);
      seqB.push(rb.value);
      seqC.push(rc.value);
    }

    expect(seqA).toEqual(seqB);
    expect(seqA).not.toEqual(seqC);
  });

  it('handles 0% never passing and 100% always passing', () => {
    let state = normalizeSeed(12345);
    for (let i = 0; i < 50; i += 1) {
      const r0 = rollPercent(0, state);
      expect(r0.passed).toBe(false);
      const r100 = rollPercent(100, r0.nextState);
      expect(r100.passed).toBe(true);
      state = r100.nextState;
    }
  });

  it('keeps pickIndex strictly inside [0, length - 1]', () => {
    let state = normalizeSeed('yosemite-test');
    const counts = [0, 0, 0, 0, 0];
    for (let i = 0; i < 200; i += 1) {
      const res = pickIndex(5, state);
      expect(res.index).toBeGreaterThanOrEqual(0);
      expect(res.index).toBeLessThan(5);
      counts[res.index] += 1;
      state = res.nextState;
    }
    expect(counts.every((c) => c > 0)).toBe(true);
  });

  it('handles zero seed and string seeds deterministically', () => {
    expect(normalizeSeed(0)).not.toBe(0);
    expect(normalizeSeed('alpha-seed')).toBe(normalizeSeed('alpha-seed'));
    expect(normalizeSeed('alpha-seed')).not.toBe(normalizeSeed('beta-seed'));
  });
});
