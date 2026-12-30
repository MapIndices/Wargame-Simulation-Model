import { describe, expect, it } from 'vitest';
import {
  applyBetrayalIfNeeded,
  createDefaultBaseRelations,
  getEffectiveStance,
  isFriendly,
  isHostile,
} from '../src/engine/diplomacy.js';

describe('Asymmetric diplomacy & betrayal rules', () => {
  const bases = [
    { id: 'b1', name: 'Base 1' },
    { id: 'b2', name: 'Base 2' },
    { id: 'b3', name: 'Base 3' },
  ];

  it('supports asymmetric base-level stances and keeps diagonals friendly', () => {
    const relations = createDefaultBaseRelations(bases, 'hostile', {
      b1: { b1: 'hostile', b2: 'friendly' }, // b1 diagonal must be forced friendly
      b2: { b1: 'hostile' },
    });

    expect(relations.b1.b1).toBe('friendly');
    expect(relations.b1.b2).toBe('friendly');
    expect(relations.b2.b1).toBe('hostile');

    const u1 = { id: 'u1', homeBaseId: 'b1', friendlyBaseOverrides: {} };
    const u2 = { id: 'u2', homeBaseId: 'b2', friendlyBaseOverrides: {} };

    expect(isFriendly(u1, u2, relations)).toBe(true);
    expect(isHostile(u2, u1, relations)).toBe(true);
  });

  it('supports per-unit friendliness overrides without changing base matrix', () => {
    const relations = createDefaultBaseRelations(bases, 'hostile');
    const u1Peaceful = {
      id: 'u1',
      homeBaseId: 'b1',
      friendlyBaseOverrides: { b2: 'friendly' },
    };
    const u1Aggressive = {
      id: 'u1b',
      homeBaseId: 'b1',
      friendlyBaseOverrides: {},
    };
    const u2 = { id: 'u2', homeBaseId: 'b2', friendlyBaseOverrides: {} };

    expect(getEffectiveStance(u1Peaceful, u2, relations)).toBe('friendly');
    expect(getEffectiveStance(u1Aggressive, u2, relations)).toBe('hostile');
    expect(relations.b1.b2).toBe('hostile');
  });

  it('flips victim base to hostile and clears victim friendly overrides on betrayal', () => {
    const relations = createDefaultBaseRelations(bases, 'hostile', {
      b1: { b2: 'friendly' },
      b2: { b1: 'hostile' },
    });
    const units = [
      {
        id: 'u1',
        homeBaseId: 'b1',
        friendlyBaseOverrides: { b2: 'friendly', b3: 'friendly' },
      },
      { id: 'u2', homeBaseId: 'b2', friendlyBaseOverrides: {} },
    ];

    const res = applyBetrayalIfNeeded(relations, units, 'b2', 'b1');
    expect(res.flipped).toBe(true);
    expect(relations.b1.b2).toBe('hostile');
    expect(units[0].friendlyBaseOverrides.b2).toBeUndefined();
    // Unrelated base override stays untouched
    expect(units[0].friendlyBaseOverrides.b3).toBe('friendly');

    // Second call is idempotent
    expect(applyBetrayalIfNeeded(relations, units, 'b2', 'b1').flipped).toBe(false);
  });
});
