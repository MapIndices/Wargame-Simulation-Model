// Pure JavaScript V2 multi-base, multi-unit tactical simulation engine.
// Zero React, DOM, or OpenLayers imports. Zero external addons.

import {
  buildCustomStartRoute,
  cloneAndReverseCoords,
  computeCumulativeDistances,
  haversineMeters,
  interpolateAtDistance,
} from './geometry.js';
import { getTerrainModifiers } from './terrain.js';
import { validateScenarioV2 } from './validation.js';
import { normalizeSeed, pickIndex, rollPercent } from './prng.js';
import { computeHighGroundBonuses, sampleElevation } from './dem.js';
import {
  applyBetrayalIfNeeded,
  cloneBaseRelations,
  createDefaultBaseRelations,
  isHostile,
} from './diplomacy.js';
import {
  clamp,
  computeCombatStatsV2,
  computeEffectiveDetectionChance,
  computeEffectiveDetectionRange,
  computeEffectiveHitChance,
  computeSkirmishDamage,
  selectNearestTarget,
} from './combat.js';

const EPSILON = 1e-9;

export const HIDE_RAMP_PER_TICK = 20;
export const STALK_SPEED_MULTIPLIER = 0.5;
export const STALK_HIDE_FACTOR = 0.5;
export const HALF_PACE_STAMINA_THRESHOLD = 30;
export const REST_RECOVERY_PER_TICK = 4;
export const REST_RESUME_STAMINA = 50;
export const FATIGUE_MORALE_PENALTY = 15;
export const DEFEAT_MORALE_PENALTY = 20;

export function isTerminalStatusV2(status) {
  return status === 'arrived' || status === 'defeated';
}

/**
 * Finds all routes connecting homeBaseId -> targetBaseId, honoring two-way reverse traversal.
 */
export function getConnectingRoutes(routes, homeBaseId, targetBaseId) {
  const matches = [];
  for (const route of routes || []) {
    if (route.fromBaseId === homeBaseId && route.toBaseId === targetBaseId) {
      matches.push({ route, reversed: false });
    } else if (
      route.fromBaseId === targetBaseId &&
      route.toBaseId === homeBaseId &&
      !route.oneWay
    ) {
      matches.push({ route, reversed: true });
    }
  }
  return matches;
}

function normalizeUnitProfileV2(profile, mode) {
  const base = {
    preset: profile.preset || 'custom',
    speed: Number(profile.speed),
    stamina: Number(profile.stamina),
    health: Number(profile.health),
    fatigue: Number(profile.fatigue),
  };

  if (mode === 'wargame') {
    return {
      ...base,
      attack: Number(profile.attack),
      defense: Number(profile.defense),
      detectionRange: Number(profile.detectionRange),
      attackRange: Number(profile.attackRange),
      detectionChancePercent: Number(profile.detectionChancePercent),
      attackHitPercent: Number(profile.attackHitPercent),
      maxHidePercent: Number(profile.maxHidePercent),
    };
  }

  return {
    ...base,
    attack: Number.isFinite(Number(profile.attack)) ? Number(profile.attack) : 50,
    defense: Number.isFinite(Number(profile.defense)) ? Number(profile.defense) : 50,
    detectionRange:
      Number.isFinite(Number(profile.detectionRange)) && Number(profile.detectionRange) > 0
        ? Number(profile.detectionRange)
        : 300,
    attackRange:
      Number.isFinite(Number(profile.attackRange)) && Number(profile.attackRange) > 0
        ? Number(profile.attackRange)
        : 150,
    detectionChancePercent: Number.isFinite(Number(profile.detectionChancePercent))
      ? Number(profile.detectionChancePercent)
      : 100,
    attackHitPercent: Number.isFinite(Number(profile.attackHitPercent))
      ? Number(profile.attackHitPercent)
      : 100,
    maxHidePercent: Number.isFinite(Number(profile.maxHidePercent))
      ? Number(profile.maxHidePercent)
      : 0,
  };
}

function deepCloneScenario(scenario) {
  return {
    id: scenario.id || 'scenario-1',
    visualLayerName: scenario.visualLayerName || null,
    demLayerName: scenario.demLayerName || null,
    bases: (scenario.bases || []).map((b) => ({
      ...b,
      coordinates: [b.coordinates[0], b.coordinates[1]],
    })),
    baseRelations: createDefaultBaseRelations(
      scenario.bases || [],
      'hostile',
      scenario.baseRelations || null
    ),
    routes: (scenario.routes || []).map((r) => ({
      ...r,
      oneWay: Boolean(r.oneWay),
      terrain: r.terrain || 'flat',
      coordinates: r.coordinates.map((pt) => [pt[0], pt[1]]),
    })),
    unitConfigs: (scenario.unitConfigs || []).map((u) => ({
      ...u,
      startDelaySeconds: Number(u.startDelaySeconds ?? 0),
      startOffsetPercent: Number(u.startOffsetPercent ?? 0),
      customStartPoint: u.customStartPoint
        ? [u.customStartPoint[0], u.customStartPoint[1]]
        : null,
      friendlyBaseOverrides: { ...(u.friendlyBaseOverrides || {}) },
      profile: { ...u.profile },
    })),
  };
}

function buildUnitState(unitCfg, routeEntry, mode, elevationGrid) {
  const { route, reversed } = routeEntry;
  let coordinates = reversed
    ? cloneAndReverseCoords(route.coordinates)
    : route.coordinates.map((pt) => [pt[0], pt[1]]);

  if (unitCfg.customStartPoint) {
    coordinates = buildCustomStartRoute(unitCfg.customStartPoint, coordinates);
  }

  const { cumulative, totalLength } = computeCumulativeDistances(coordinates);
  const startOffsetPercent = unitCfg.customStartPoint
    ? 0
    : clamp(Number(unitCfg.startOffsetPercent ?? 0), 0, 95);
  const initialDistance =
    startOffsetPercent > 0 ? (startOffsetPercent / 100) * totalLength : 0;
  const startPosition = interpolateAtDistance(coordinates, cumulative, initialDistance);
  const profile = normalizeUnitProfileV2(unitCfg.profile, mode);
  const terrainModifiers = getTerrainModifiers(route.terrain || 'flat', mode);
  const startDelaySeconds = Math.trunc(Number(unitCfg.startDelaySeconds ?? 0));

  const effectiveDetectionRange =
    mode === 'wargame'
      ? profile.detectionRange * (1 + (terrainModifiers.visionBonus || 0))
      : 0;
  const effectiveAttackRange = mode === 'wargame' ? profile.attackRange : 0;

  return {
    id: unitCfg.id,
    name: unitCfg.name || unitCfg.id,
    homeBaseId: unitCfg.homeBaseId,
    targetBaseId: unitCfg.targetBaseId,
    routeId: route.id,
    routeName: route.name || route.id,
    terrain: route.terrain || 'flat',
    terrainModifiers,
    startDelaySeconds,
    friendlyBaseOverrides: { ...(unitCfg.friendlyBaseOverrides || {}) },
    profile,
    coordinates,
    cumulativeDistances: cumulative,
    routeLengthMeters: totalLength,
    distanceMeters: initialDistance,
    position: startPosition,
    elevationMeters: sampleElevation(elevationGrid, startPosition),
    stamina: profile.stamina,
    health: profile.health,
    morale: 100,
    fatigueMoraleApplied: false,
    hidePercent: 0, // Waiting & moving units start exposed at 0%
    currentPaceMps: 0,
    status: startDelaySeconds > 0 ? 'waiting' : 'active',
    objective: 'In Progress',
    detectedEnemyIds: [],
    engagingTargetId: null,
    shotsFired: 0,
    shotsHit: 0,
    shotsMissed: 0,
    damageDealt: 0,
    kills: 0,
    encounterPoints: 0,
    effectiveDetectionRange,
    effectiveAttackRange,
    combatReadiness: null,
    finishedAtTick: null,
    stopReason: null,
  };
}

function refreshUnitReadiness(units, baseRelations, mode) {
  for (const unit of units) {
    if (mode !== 'wargame' || isTerminalStatusV2(unit.status)) {
      unit.combatReadiness = null;
      continue;
    }

    const hostiles = units.filter(
      (other) => !isTerminalStatusV2(other.status) && isHostile(unit, other, baseRelations)
    );
    const refTarget = selectNearestTarget(unit, hostiles);
    if (!refTarget) {
      const selfStats = computeCombatStatsV2(unit, unit);
      unit.combatReadiness = selfStats.combatReadiness;
    } else {
      const hgSelf = computeHighGroundBonuses(unit.elevationMeters, refTarget.elevationMeters);
      const hgOther = computeHighGroundBonuses(refTarget.elevationMeters, unit.elevationMeters);
      const selfStats = computeCombatStatsV2(unit, refTarget, hgSelf, hgOther);
      unit.combatReadiness = selfStats.combatReadiness;
    }
  }
}

function runInitialDetectionPass(state) {
  if (state.mode !== 'wargame') return;

  for (const observer of state.units) {
    if (isTerminalStatusV2(observer.status)) continue;

    for (const target of state.units) {
      if (observer.id === target.id || isTerminalStatusV2(target.status)) continue;
      if (!isHostile(observer, target, state.baseRelations)) continue;

      const dist = haversineMeters(observer.position, target.position);
      const hgObs = computeHighGroundBonuses(observer.elevationMeters, target.elevationMeters);
      const effRange = computeEffectiveDetectionRange(observer, target, hgObs.visionBonus);

      if (dist <= effRange) {
        const effChance = computeEffectiveDetectionChance(observer, target);
        const rolled = rollPercent(effChance, state.rngState);
        state.rngState = rolled.nextState;
        if (rolled.passed) {
          observer.detectedEnemyIds.push(target.id);
          state.events.push({
            tick: 0,
            type: 'detection',
            category: 'detection',
            participant: observer.id,
            target: target.id,
            message: `${observer.name} spotted ${target.name} at t=0s (${dist.toFixed(1)} m, roll ${rolled.roll.toFixed(1)}% < ${effChance.toFixed(1)}%).`,
          });
        }
      }
    }
    observer.detectedEnemyIds.sort();
  }
}

/**
 * Creates a deterministic t=0 V2 run state and immutable snapshot.
 */
export function createRunStateV2({
  scenario,
  mode = 'wargame',
  seed = 1337,
  elevationGrid = null,
  runId = `run-${Date.now()}`,
  forcedResolvedRouteIds = null,
}) {
  const validation = validateScenarioV2(scenario, mode);
  if (!validation.valid) {
    throw new Error(`Invalid V2 scenario: ${validation.errors.join(' ')}`);
  }

  const cleanScenario = deepCloneScenario(scenario);
  let rngState = normalizeSeed(seed);
  const initialSeed = rngState;

  const sortedUnitConfigs = [...cleanScenario.unitConfigs].sort((a, b) =>
    a.id.localeCompare(b.id)
  );
  const resolvedRouteIds = {};
  const units = [];

  for (const unitCfg of sortedUnitConfigs) {
    const candidates = getConnectingRoutes(
      cleanScenario.routes,
      unitCfg.homeBaseId,
      unitCfg.targetBaseId
    );
    let chosen;

    if (forcedResolvedRouteIds && forcedResolvedRouteIds[unitCfg.id]) {
      chosen = candidates.find((c) => c.route.id === forcedResolvedRouteIds[unitCfg.id]);
    } else if (unitCfg.routeId && unitCfg.routeId !== 'random') {
      chosen = candidates.find((c) => c.route.id === unitCfg.routeId);
    } else {
      const picked = pickIndex(candidates.length, rngState);
      rngState = picked.nextState;
      chosen = candidates[picked.index];
    }

    if (!chosen) {
      throw new Error(
        `No valid route resolved for unit "${unitCfg.name || unitCfg.id}".`
      );
    }

    resolvedRouteIds[unitCfg.id] = chosen.route.id;
    units.push(buildUnitState(unitCfg, chosen, mode, elevationGrid));
  }

  const baseRelations = cloneBaseRelations(cleanScenario.baseRelations);
  const snapshot = {
    runId,
    mode,
    seed: initialSeed,
    bases: cleanScenario.bases,
    baseRelations: cloneBaseRelations(baseRelations),
    routes: cleanScenario.routes,
    unitConfigs: sortedUnitConfigs,
    resolvedRouteIds,
    demLayerName: cleanScenario.demLayerName,
    visualLayerName: cleanScenario.visualLayerName,
  };

  const state = {
    runId,
    mode,
    tick: 0,
    rngState,
    completed: false,
    baseRelations,
    units,
    snapshot,
    events: [
      {
        tick: 0,
        type: 'start',
        category: 'movement',
        participant: 'ALL',
        target: null,
        message: `Run initialized (${mode === 'wargame' ? 'War-Game' : 'Peaceful Survey'}, seed ${initialSeed}): ${cleanScenario.bases.length} bases, ${units.length} units deployed.`,
      },
    ],
  };

  runInitialDetectionPass(state);
  refreshUnitReadiness(state.units, state.baseRelations, state.mode);

  return state;
}

/**
 * Reconstructs the exact t=0 V2 run state from a saved snapshot (Reset & Replay).
 */
export function createRunFromSnapshotV2(snapshot, elevationGrid = null) {
  return createRunStateV2({
    scenario: {
      id: snapshot.runId,
      visualLayerName: snapshot.visualLayerName,
      demLayerName: snapshot.demLayerName,
      bases: snapshot.bases,
      baseRelations: snapshot.baseRelations,
      routes: snapshot.routes,
      unitConfigs: snapshot.unitConfigs,
    },
    mode: snapshot.mode,
    seed: snapshot.seed,
    elevationGrid,
    runId: snapshot.runId,
    forcedResolvedRouteIds: snapshot.resolvedRouteIds,
  });
}

function cloneStateV2(state) {
  return {
    ...state,
    baseRelations: cloneBaseRelations(state.baseRelations),
    units: state.units.map((u) => ({
      ...u,
      profile: { ...u.profile },
      terrainModifiers: { ...u.terrainModifiers },
      friendlyBaseOverrides: { ...u.friendlyBaseOverrides },
      position: [...u.position],
      detectedEnemyIds: [...u.detectedEnemyIds],
    })),
    events: [...state.events],
  };
}

function moveUnitStep(unit, paceMultiplier, nextTick, mode, events) {
  const basePace =
    unit.stamina <= HALF_PACE_STAMINA_THRESHOLD
      ? unit.profile.speed * 0.5
      : unit.profile.speed;
  const effectiveSpeed =
    basePace * paceMultiplier * unit.terrainModifiers.speedMultiplier;
  const effectiveFatiguePer100 =
    unit.profile.fatigue * unit.terrainModifiers.fatigueMultiplier;

  const remainingRoute = Math.max(0, unit.routeLengthMeters - unit.distanceMeters);
  const maxByStamina =
    effectiveFatiguePer100 > 0 ? (unit.stamina * 100) / effectiveFatiguePer100 : Infinity;

  const metersMoved = Math.min(effectiveSpeed, remainingRoute, maxByStamina);
  unit.distanceMeters += metersMoved;
  if (unit.routeLengthMeters - unit.distanceMeters <= EPSILON) {
    unit.distanceMeters = unit.routeLengthMeters;
  }

  const staminaSpent =
    effectiveFatiguePer100 > 0 ? (effectiveFatiguePer100 * metersMoved) / 100 : 0;
  unit.stamina = Math.max(0, unit.stamina - staminaSpent);
  if (unit.stamina <= EPSILON) {
    unit.stamina = 0;
  }

  unit.currentPaceMps = metersMoved;
  unit.position = interpolateAtDistance(
    unit.coordinates,
    unit.cumulativeDistances,
    unit.distanceMeters
  );

  if (
    mode === 'wargame' &&
    !unit.fatigueMoraleApplied &&
    unit.stamina <= HALF_PACE_STAMINA_THRESHOLD
  ) {
    unit.fatigueMoraleApplied = true;
    unit.morale = clamp(unit.morale - FATIGUE_MORALE_PENALTY, 0, 100);
    events.push({
      tick: nextTick,
      type: 'morale',
      category: 'movement',
      participant: unit.id,
      target: null,
      message: `${unit.name} stamina dropped to ${unit.stamina.toFixed(1)} (<= 30): morale -${FATIGUE_MORALE_PENALTY} (now ${unit.morale}).`,
    });
  }

  if (unit.distanceMeters >= unit.routeLengthMeters) {
    const endCoord = unit.coordinates[unit.coordinates.length - 1];
    unit.distanceMeters = unit.routeLengthMeters;
    unit.position = [endCoord[0], endCoord[1]];
    unit.status = 'arrived';
    unit.objective = 'Completed';
    unit.finishedAtTick = nextTick;
    unit.hidePercent = 0;
    unit.engagingTargetId = null;
    unit.stopReason = 'Arrived at destination base';
    events.push({
      tick: nextTick,
      type: 'arrival',
      category: 'movement',
      participant: unit.id,
      target: null,
      message: `${unit.name} arrived at destination base (Objective: Completed).`,
    });
  } else if (unit.stamina <= 0) {
    unit.stamina = 0;
    unit.status = 'resting';
    unit.hidePercent = 0;
    events.push({
      tick: nextTick,
      type: 'rest_start',
      category: 'movement',
      participant: unit.id,
      target: null,
      message: `${unit.name} hit 0 stamina at ${unit.distanceMeters.toFixed(1)} m — halting to rest and recover.`,
    });
  }
}

/**
 * Pure deterministic 5-phase 1-second tick for V2 multi-base, multi-unit simulations.
 */
export function tickV2(state, elevationGrid = null) {
  if (state.completed) {
    return state;
  }

  const next = cloneStateV2(state);
  const nextTick = state.tick + 1;
  next.tick = nextTick;

  const unitsById = new Map(next.units.map((u) => [u.id, u]));

  // Phase 1: Departure delays
  for (const unit of next.units) {
    if (unit.status === 'waiting' && nextTick > unit.startDelaySeconds) {
      unit.status = 'active';
      unit.hidePercent = 0;
      next.events.push({
        tick: nextTick,
        type: 'depart',
        category: 'movement',
        participant: unit.id,
        target: null,
        message: `${unit.name} departed after ${unit.startDelaySeconds}s delay.`,
      });
    }
  }

  // Phase 2: Hide ramp -> Stealth-crawl (stalking)
  if (next.mode === 'wargame') {
    for (const unit of next.units) {
      if (unit.status === 'hiding') {
        unit.currentPaceMps = 0;
        const maxHide = unit.profile.maxHidePercent;
        unit.hidePercent = Math.min(maxHide, unit.hidePercent + HIDE_RAMP_PER_TICK);
        if (unit.hidePercent >= maxHide - EPSILON) {
          unit.status = 'stalking';
          unit.hidePercent = maxHide * STALK_HIDE_FACTOR;
          next.events.push({
            tick: nextTick,
            type: 'stalk_start',
            category: 'detection',
            participant: unit.id,
            target: null,
            message: `${unit.name} reached max concealment (${maxHide}%) — advancing at half speed (${unit.hidePercent.toFixed(0)}% hidden).`,
          });
        }
      }
    }
  }

  // Phase 3: Probabilistic detection & sticky tracking (separate detectionRange + hide modifiers)
  if (next.mode === 'wargame') {
    for (const observer of next.units) {
      if (isTerminalStatusV2(observer.status)) {
        observer.detectedEnemyIds = [];
        continue;
      }

      const prevSet = new Set(observer.detectedEnemyIds);
      const nextDetected = [];

      for (const target of next.units) {
        if (observer.id === target.id || isTerminalStatusV2(target.status)) continue;
        if (!isHostile(observer, target, next.baseRelations)) continue;

        const dist = haversineMeters(observer.position, target.position);
        const hgObs = computeHighGroundBonuses(
          observer.elevationMeters,
          target.elevationMeters
        );
        const effDetectRange = computeEffectiveDetectionRange(
          observer,
          target,
          hgObs.visionBonus
        );

        if (dist > effDetectRange) {
          if (prevSet.has(target.id)) {
            next.events.push({
              tick: nextTick,
              type: 'contact_lost',
              category: 'detection',
              participant: observer.id,
              target: target.id,
              message: `${observer.name} lost sight of ${target.name} (${dist.toFixed(1)} m > ${effDetectRange.toFixed(1)} m).`,
            });
          }
          continue;
        }

        if (prevSet.has(target.id)) {
          // Sticky detection tracking while enemy remains inside effective detection range
          nextDetected.push(target.id);
        } else {
          const effChance = computeEffectiveDetectionChance(observer, target);
          const rolled = rollPercent(effChance, next.rngState);
          next.rngState = rolled.nextState;
          if (rolled.passed) {
            nextDetected.push(target.id);
            next.events.push({
              tick: nextTick,
              type: 'detection',
              category: 'detection',
              participant: observer.id,
              target: target.id,
              message: `${observer.name} detected ${target.name} at ${dist.toFixed(1)} m (roll ${rolled.roll.toFixed(1)}% < ${effChance.toFixed(1)}%, target ${target.hidePercent.toFixed(0)}% hidden).`,
            });
          }
        }
      }

      observer.detectedEnemyIds = nextDetected.sort();

      // Update hiding / stalking stance based on detected hostiles outside attackRange
      const hasAnyInAttackRange = observer.detectedEnemyIds.some((enemyId) => {
        const enemy = unitsById.get(enemyId);
        return (
          enemy &&
          !isTerminalStatusV2(enemy.status) &&
          haversineMeters(observer.position, enemy.position) <= observer.profile.attackRange
        );
      });

      if (observer.detectedEnemyIds.length > 0 && !hasAnyInAttackRange) {
        if (observer.status === 'active' || observer.status === 'waiting') {
          if (observer.profile.maxHidePercent > 0) {
            observer.status = 'hiding';
            observer.currentPaceMps = 0;
            next.events.push({
              tick: nextTick,
              type: 'hide_start',
              category: 'detection',
              participant: observer.id,
              target: null,
              message: `${observer.name} halted to conceal itself (target outside ${observer.profile.attackRange} m attack range).`,
            });
          } else if (observer.status === 'active') {
            observer.status = 'stalking';
            observer.hidePercent = 0;
          }
        }
      } else if (
        observer.detectedEnemyIds.length === 0 &&
        (observer.status === 'hiding' || observer.status === 'stalking')
      ) {
        observer.hidePercent = 0;
        observer.status =
          nextTick <= observer.startDelaySeconds ? 'waiting' : 'active';
      }
    }
  }

  // Phase 4: Separate attackRange, probabilistic hits, simultaneous damage & betrayal
  const pendingDamage = new Map();
  const hittersByTarget = new Map();
  const pendingBetrayals = [];

  if (next.mode === 'wargame') {
    for (const attacker of next.units) {
      if (isTerminalStatusV2(attacker.status)) {
        attacker.engagingTargetId = null;
        continue;
      }

      const inRangeTargets = attacker.detectedEnemyIds
        .map((id) => unitsById.get(id))
        .filter(
          (t) =>
            t &&
            !isTerminalStatusV2(t.status) &&
            isHostile(attacker, t, next.baseRelations) &&
            haversineMeters(attacker.position, t.position) <= attacker.profile.attackRange
        );

      const target = selectNearestTarget(attacker, inRangeTargets);
      if (!target) {
        attacker.engagingTargetId = null;
        if (attacker.status === 'engaging') {
          if (attacker.stamina <= 0) {
            attacker.status = 'resting';
          } else if (attacker.detectedEnemyIds.length > 0) {
            attacker.status = attacker.profile.maxHidePercent > 0 ? 'hiding' : 'stalking';
          } else {
            attacker.status =
              nextTick <= attacker.startDelaySeconds ? 'waiting' : 'active';
          }
        }
        continue;
      }

      // Engage: halt, drop concealment to 0%, roll accuracy with high-ground bonus
      attacker.status = 'engaging';
      attacker.currentPaceMps = 0;
      attacker.hidePercent = 0;
      attacker.engagingTargetId = target.id;

      const hgAtt = computeHighGroundBonuses(
        attacker.elevationMeters,
        target.elevationMeters
      );
      const hgDef = computeHighGroundBonuses(
        target.elevationMeters,
        attacker.elevationMeters
      );
      const statsAtt = computeCombatStatsV2(attacker, target, hgAtt, hgDef);
      const statsDef = computeCombatStatsV2(target, attacker, hgDef, hgAtt);

      const effHitChance = computeEffectiveHitChance(attacker, hgAtt.hitBonusPoints);
      const hitRoll = rollPercent(effHitChance, next.rngState);
      next.rngState = hitRoll.nextState;

      attacker.shotsFired += 1;

      // Any shot fired (hit OR miss) queues betrayal flip if victim's base is friendly to attacker
      pendingBetrayals.push({
        attackerBaseId: attacker.homeBaseId,
        victimBaseId: target.homeBaseId,
        attackerName: attacker.name,
        targetName: target.name,
      });

      if (hitRoll.passed) {
        const dmg = computeSkirmishDamage(statsAtt, statsDef);
        attacker.shotsHit += 1;
        attacker.damageDealt += dmg;
        pendingDamage.set(target.id, (pendingDamage.get(target.id) || 0) + dmg);
        if (!hittersByTarget.has(target.id)) {
          hittersByTarget.set(target.id, []);
        }
        hittersByTarget.get(target.id).push(attacker.id);

        next.events.push({
          tick: nextTick,
          type: 'attack_hit',
          category: 'combat',
          participant: attacker.id,
          target: target.id,
          message: `${attacker.name} HIT ${target.name} for ${dmg} HP (roll ${hitRoll.roll.toFixed(1)}% < ${effHitChance.toFixed(1)}%).`,
          details: { damage: dmg, roll: hitRoll.roll, hitChance: effHitChance },
        });
      } else {
        attacker.shotsMissed += 1;
        next.events.push({
          tick: nextTick,
          type: 'attack_miss',
          category: 'combat',
          participant: attacker.id,
          target: target.id,
          message: `${attacker.name} MISSED ${target.name} (roll ${hitRoll.roll.toFixed(1)}% >= ${effHitChance.toFixed(1)}%).`,
          details: { damage: 0, roll: hitRoll.roll, hitChance: effHitChance },
        });
      }
    }

    // Apply simultaneous damage
    const newlyDefeated = new Set();
    for (const [targetId, totalDmg] of pendingDamage.entries()) {
      const target = unitsById.get(targetId);
      if (!target || isTerminalStatusV2(target.status)) continue;

      target.health = Math.max(0, target.health - totalDmg);
      if (target.health === 0) {
        target.status = 'defeated';
        target.objective = 'Failed';
        target.morale = clamp(target.morale - DEFEAT_MORALE_PENALTY, 0, 100);
        target.hidePercent = 0;
        target.engagingTargetId = null;
        target.currentPaceMps = 0;
        target.finishedAtTick = nextTick;
        target.stopReason = 'Defeated in combat';
        newlyDefeated.add(target.id);

        const killers = hittersByTarget.get(targetId) || [];
        for (const killerId of killers) {
          const killer = unitsById.get(killerId);
          if (killer) {
            killer.kills += 1;
            killer.encounterPoints += 1;
          }
        }

        next.events.push({
          tick: nextTick,
          type: 'defeat',
          category: 'combat',
          participant: target.id,
          target: killers[0] || null,
          message: `${target.name} was defeated (0 HP).`,
          details: { killers },
        });
      }
    }

    // Clear defeated targets from everyone's tracking
    if (newlyDefeated.size > 0) {
      for (const unit of next.units) {
        unit.detectedEnemyIds = unit.detectedEnemyIds.filter((id) => !newlyDefeated.has(id));
        if (unit.engagingTargetId && newlyDefeated.has(unit.engagingTargetId)) {
          unit.engagingTargetId = null;
        }
      }
    }

    // Apply betrayal flips simultaneously (hit OR miss triggers flip)
    for (const shot of pendingBetrayals) {
      const res = applyBetrayalIfNeeded(
        next.baseRelations,
        next.units,
        shot.attackerBaseId,
        shot.victimBaseId
      );
      if (res.flipped) {
        next.events.push({
          tick: nextTick,
          type: 'diplomacy',
          category: 'diplomacy',
          participant: shot.victimBaseId,
          target: shot.attackerBaseId,
          message: `BETRAYAL: ${shot.attackerName} (${shot.attackerBaseId}) fired on ${shot.targetName} (${shot.victimBaseId})! ${shot.victimBaseId} is now HOSTILE to ${shot.attackerBaseId}.`,
        });
      }
    }
  }

  // Phase 5: Movement & Resting recovery
  for (const unit of next.units) {
    if (isTerminalStatusV2(unit.status)) {
      unit.currentPaceMps = 0;
      continue;
    }

    if (unit.status === 'resting') {
      unit.currentPaceMps = 0;
      const resumeTarget = Math.min(REST_RESUME_STAMINA, unit.profile.stamina);
      unit.stamina = Math.min(resumeTarget, unit.stamina + REST_RECOVERY_PER_TICK);
      if (unit.stamina >= resumeTarget - EPSILON) {
        unit.stamina = resumeTarget;
        unit.status = 'active';
        next.events.push({
          tick: nextTick,
          type: 'rest_end',
          category: 'movement',
          participant: unit.id,
          target: null,
          message: `${unit.name} recovered to ${unit.stamina.toFixed(1)} stamina and resumed marching.`,
        });
      }
      continue;
    }

    if (unit.status === 'active') {
      unit.hidePercent = 0;
      moveUnitStep(unit, 1.0, nextTick, next.mode, next.events);
    } else if (unit.status === 'stalking') {
      unit.hidePercent = unit.profile.maxHidePercent * STALK_HIDE_FACTOR;
      moveUnitStep(unit, STALK_SPEED_MULTIPLIER, nextTick, next.mode, next.events);
    } else {
      // 'waiting', 'hiding', or 'engaging' -> stay stationary
      unit.currentPaceMps = 0;
    }

    if (elevationGrid) {
      unit.elevationMeters = sampleElevation(elevationGrid, unit.position);
    }
  }

  refreshUnitReadiness(next.units, next.baseRelations, next.mode);
  next.completed = next.units.every((u) => isTerminalStatusV2(u.status));

  return next;
}
