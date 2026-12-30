// Pure JavaScript war-game combat & morale formulas (zero DOM, React, or OpenLayers imports).

import { haversineMeters } from './geometry.js';

export function round2(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function computeEffectiveRange(detectionRange, terrainModifiers) {
  return detectionRange * (1 + (terrainModifiers?.visionBonus || 0));
}

export function computeConditionFactor(unit) {
  return (
    0.4 * (unit.health / 100) +
    0.35 * (unit.stamina / 100) +
    0.25 * (unit.morale / 100)
  );
}

/**
 * Computes live war-game combat stats for a unit against its opponent.
 */
export function computeCombatStats(unit, opponent, unitTerrain, opponentTerrain) {
  const effectiveRange = computeEffectiveRange(unit.profile.detectionRange, unitTerrain);
  const opponentEffectiveRange = computeEffectiveRange(
    opponent.profile.detectionRange,
    opponentTerrain
  );
  const ambushFactor = effectiveRange > opponentEffectiveRange ? 1.1 : 1.0;
  const conditionFactor = computeConditionFactor(unit);

  const effectiveAttack = unit.profile.attack * conditionFactor * ambushFactor;
  const effectiveDefense =
    unit.profile.defense * conditionFactor * (1 + (unitTerrain?.defenseBonus || 0));
  const combatReadiness = round2(effectiveAttack + effectiveDefense);

  return {
    effectiveRange,
    opponentEffectiveRange,
    ambushFactor,
    hasAmbush: ambushFactor > 1,
    conditionFactor,
    effectiveAttack,
    effectiveDefense,
    combatReadiness,
  };
}

/**
 * Simultaneous skirmish damage dealt by attacker to defender on one halted tick.
 */
export function computeSkirmishDamage(attackerStats, defenderStats) {
  return Math.max(
    1,
    Math.round(attackerStats.effectiveAttack * 0.35 - defenderStats.effectiveDefense * 0.15)
  );
}

/**
 * Inclusive mutual-range check in ground meters.
 */
export function checkMutualRange(posA, posB, effectiveRangeA, effectiveRangeB) {
  const distanceMeters = haversineMeters(posA, posB);
  const inRange = distanceMeters <= effectiveRangeA && distanceMeters <= effectiveRangeB;
  return { inRange, distanceMeters };
}

/**
 * Independent per-unit inclusive detection check in ground meters.
 */
export function checkUnitDetection(posA, posB, effectiveRangeA, effectiveRangeB) {
  const distanceMeters = haversineMeters(posA, posB);
  const aDetectsB = distanceMeters <= effectiveRangeA;
  const bDetectsA = distanceMeters <= effectiveRangeB;
  return {
    distanceMeters,
    aDetectsB,
    bDetectsA,
    anyDetected: aDetectsB || bDetectsA,
  };
}

export const HIDE_RANGE_FACTOR = 0.5;

/**
 * Multiplier shrinking an enemy's effective detection range based on target hidePercent.
 * 0% hidden -> 1.0x range; 60% hidden -> 0.70x range; 100% hidden -> 0.50x range.
 */
export function computeHideRangeMultiplier(hidePercent = 0) {
  const clamped = clamp(hidePercent, 0, 100);
  return 1 - (clamped / 100) * HIDE_RANGE_FACTOR;
}

/**
 * Effective detection range of `observer` looking for `target`,
 * including observer terrain vision, DEM high-ground vision, and target concealment.
 */
export function computeEffectiveDetectionRange(observer, target, highGroundVisionBonus = 0) {
  const baseRange = observer.profile.detectionRange;
  const terrainVision = observer.terrainModifiers?.visionBonus || 0;
  const hideMult = computeHideRangeMultiplier(target?.hidePercent || 0);
  return baseRange * (1 + terrainVision + highGroundVisionBonus) * hideMult;
}

/**
 * Effective detection chance (%) of `observer` spotting `target`,
 * reduced proportionally by target concealment (hidePercent).
 */
export function computeEffectiveDetectionChance(observer, target) {
  const baseChance = observer.profile.detectionChancePercent ?? 100;
  const hidePct = clamp(target?.hidePercent || 0, 0, 100);
  return clamp(baseChance * (1 - hidePct / 100), 0, 100);
}

/**
 * Effective attack hit chance (%) of `attacker`, boosted by DEM high-ground advantage.
 */
export function computeEffectiveHitChance(attacker, highGroundHitBonusPoints = 0) {
  const baseHit = attacker.profile.attackHitPercent ?? 100;
  return clamp(baseHit + highGroundHitBonusPoints, 0, 100);
}

/**
 * V2 combat stats incorporating terrain bonuses, DEM high-ground bonuses, and ambush.
 */
export function computeCombatStatsV2(
  attacker,
  defender,
  attackerHighGround = { visionBonus: 0, defenseBonus: 0 },
  defenderHighGround = { visionBonus: 0, defenseBonus: 0 }
) {
  const attackerOwnRange =
    attacker.profile.detectionRange *
    (1 + (attacker.terrainModifiers?.visionBonus || 0) + (attackerHighGround?.visionBonus || 0));
  const defenderOwnRange =
    defender.profile.detectionRange *
    (1 + (defender.terrainModifiers?.visionBonus || 0) + (defenderHighGround?.visionBonus || 0));

  const ambushFactor = attackerOwnRange > defenderOwnRange ? 1.1 : 1.0;
  const conditionFactor = computeConditionFactor(attacker);

  const effectiveAttack = attacker.profile.attack * conditionFactor * ambushFactor;
  const effectiveDefense =
    attacker.profile.defense *
    conditionFactor *
    (1 + (attacker.terrainModifiers?.defenseBonus || 0) + (attackerHighGround?.defenseBonus || 0));
  const combatReadiness = round2(effectiveAttack + effectiveDefense);

  return {
    effectiveRange: attackerOwnRange,
    opponentEffectiveRange: defenderOwnRange,
    ambushFactor,
    hasAmbush: ambushFactor > 1,
    conditionFactor,
    effectiveAttack,
    effectiveDefense,
    combatReadiness,
  };
}

/**
 * Selects the nearest target unit by ground meters (deterministic ID tie-break).
 */
export function selectNearestTarget(attacker, targets) {
  if (!Array.isArray(targets) || targets.length === 0) return null;

  let best = targets[0];
  let bestDist = haversineMeters(attacker.position, best.position);

  for (let i = 1; i < targets.length; i += 1) {
    const candidate = targets[i];
    const dist = haversineMeters(attacker.position, candidate.position);
    if (
      dist < bestDist - 1e-9 ||
      (Math.abs(dist - bestDist) <= 1e-9 && candidate.id.localeCompare(best.id) < 0)
    ) {
      best = candidate;
      bestDist = dist;
    }
  }

  return best;
}
