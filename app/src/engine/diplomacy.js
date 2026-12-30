// Pure JavaScript asymmetric diplomacy & betrayal rules.
// Zero React, DOM, or OpenLayers imports.

/**
 * Creates a directed diplomacy matrix with 'friendly' diagonals.
 */
export function createDefaultBaseRelations(bases, defaultStance = 'hostile', existing = null) {
  const matrix = {};
  const list = Array.isArray(bases) ? bases : [];

  for (const from of list) {
    matrix[from.id] = {};
    for (const to of list) {
      if (from.id === to.id) {
        matrix[from.id][to.id] = 'friendly';
      } else {
        const prev = existing?.[from.id]?.[to.id];
        matrix[from.id][to.id] =
          prev === 'friendly' || prev === 'hostile' ? prev : defaultStance;
      }
    }
  }

  return matrix;
}

/**
 * Deep-clones a base diplomacy matrix.
 */
export function cloneBaseRelations(baseRelations) {
  const copy = {};
  if (!baseRelations || typeof baseRelations !== 'object') {
    return copy;
  }
  for (const [fromId, targets] of Object.entries(baseRelations)) {
    copy[fromId] = {};
    if (targets && typeof targets === 'object') {
      for (const [toId, stance] of Object.entries(targets)) {
        copy[fromId][toId] = fromId === toId ? 'friendly' : stance;
      }
    }
  }
  return copy;
}

/**
 * Resolves directed stance of `unit` toward `targetUnit`:
 * 1. Same homeBaseId -> always 'friendly'.
 * 2. Per-unit override toward targetUnit.homeBaseId (if set).
 * 3. Directed base matrix entry baseRelations[unit.homeBaseId][targetUnit.homeBaseId].
 */
export function getEffectiveStance(unit, targetUnit, baseRelations) {
  if (!unit || !targetUnit) return 'hostile';
  if (unit.homeBaseId === targetUnit.homeBaseId) return 'friendly';

  const override = unit.friendlyBaseOverrides?.[targetUnit.homeBaseId];
  if (override === 'friendly' || override === 'hostile') {
    return override;
  }

  const baseStance = baseRelations?.[unit.homeBaseId]?.[targetUnit.homeBaseId];
  return baseStance === 'friendly' ? 'friendly' : 'hostile';
}

export function isFriendly(unit, targetUnit, baseRelations) {
  return getEffectiveStance(unit, targetUnit, baseRelations) === 'friendly';
}

export function isHostile(unit, targetUnit, baseRelations) {
  return getEffectiveStance(unit, targetUnit, baseRelations) === 'hostile';
}

/**
 * Flips victimBaseId -> attackerBaseId to 'hostile' when attacked (hit OR miss),
 * clearing any 'friendly' per-unit overrides on victimBaseId units toward attackerBaseId.
 * Mutates the supplied live `baseRelations` and `units` copies.
 */
export function applyBetrayalIfNeeded(baseRelations, units, attackerBaseId, victimBaseId) {
  if (!attackerBaseId || !victimBaseId || attackerBaseId === victimBaseId) {
    return { flipped: false };
  }

  const baseWasFriendly = baseRelations?.[victimBaseId]?.[attackerBaseId] === 'friendly';
  let overrideCleared = false;

  if (Array.isArray(units)) {
    for (const unit of units) {
      if (
        unit.homeBaseId === victimBaseId &&
        unit.friendlyBaseOverrides?.[attackerBaseId] === 'friendly'
      ) {
        delete unit.friendlyBaseOverrides[attackerBaseId];
        overrideCleared = true;
      }
    }
  }

  if (!baseWasFriendly && !overrideCleared) {
    return { flipped: false };
  }

  if (!baseRelations[victimBaseId]) {
    baseRelations[victimBaseId] = {};
  }
  baseRelations[victimBaseId][attackerBaseId] = 'hostile';
  return { flipped: true };
}
