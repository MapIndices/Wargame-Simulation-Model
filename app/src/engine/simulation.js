// Pure JavaScript simulation engine (zero DOM, React, or OpenLayers imports).

import {
  cloneAndReverseCoords,
  computeCumulativeDistances,
  interpolateAtDistance,
} from './geometry.js';
import { validateProfiles, validateRouteDataset } from './validation.js';
import { getTerrainModifiers } from './terrain.js';
import {
  checkUnitDetection,
  clamp,
  computeCombatStats,
  computeEffectiveRange,
  computeSkirmishDamage,
} from './combat.js';

const EPSILON = 1e-9;
export const HALF_PACE_STAMINA_THRESHOLD = 30;
export const REST_RECOVERY_PER_TICK = 4;
export const REST_RESUME_STAMINA = 50;
export const FATIGUE_MORALE_PENALTY = 15;
export const SKIRMISH_LOSS_MORALE_PENALTY = 20;

export function isTerminalStatus(status) {
  return status === 'arrived' || status === 'defeated';
}

function normalizeProfile(profile, mode) {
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
    };
  }

  return {
    ...base,
    attack: Number.isFinite(Number(profile.attack)) ? Number(profile.attack) : 65,
    defense: Number.isFinite(Number(profile.defense)) ? Number(profile.defense) : 65,
    detectionRange:
      Number.isFinite(Number(profile.detectionRange)) && Number(profile.detectionRange) > 0
        ? Number(profile.detectionRange)
        : 300,
  };
}

/**
 * Independently and uniformly draws one route ID for A and one for B.
 * Allows duplicate route assignments. Accepts an injectable rng for deterministic tests.
 */
export function drawRouteAssignments(routes, rng = Math.random, forcedRoutes = null) {
  if (!Array.isArray(routes) || routes.length === 0) {
    throw new Error('Cannot draw routes from an empty route list.');
  }

  const pickIndex = () => {
    const r = rng();
    const clamped = Math.min(Math.max(r, 0), 1 - Number.EPSILON);
    return Math.min(routes.length - 1, Math.floor(clamped * routes.length));
  };

  const findOrThrow = (id) => {
    const found = routes.find((route) => route.id === id);
    if (!found) {
      throw new Error(`Forced route ID "${id}" not found in scenario routes.`);
    }
    return found.id;
  };

  const routeIdA = forcedRoutes?.A ? findOrThrow(forcedRoutes.A) : routes[pickIndex()].id;
  const routeIdB = forcedRoutes?.B ? findOrThrow(forcedRoutes.B) : routes[pickIndex()].id;

  return { A: routeIdA, B: routeIdB };
}

function buildParticipantState(id, route, profile, mode) {
  const coordinates =
    id === 'B'
      ? cloneAndReverseCoords(route.coordinates)
      : route.coordinates.map((pt) => [pt[0], pt[1]]);
  const { cumulative, totalLength } = computeCumulativeDistances(coordinates);
  const terrainModifiers = getTerrainModifiers(route.terrain, mode);
  const effectiveRange =
    mode === 'wargame' ? computeEffectiveRange(profile.detectionRange, terrainModifiers) : 0;

  return {
    id,
    routeId: route.id,
    routeName: route.name,
    terrain: route.terrain,
    terrainModifiers,
    profile: { ...profile },
    coordinates,
    cumulativeDistances: cumulative,
    routeLengthMeters: totalLength,
    distanceMeters: 0,
    position: [coordinates[0][0], coordinates[0][1]],
    stamina: profile.stamina,
    health: profile.health,
    morale: 100,
    fatigueMoraleApplied: false,
    currentPaceMps: 0,
    status: 'active',
    objective: 'In Progress',
    encounterPoints: 0,
    effectiveRange,
    combatReadiness: null,
    hasAmbush: false,
    finishedAtTick: null,
    stopReason: null,
  };
}

function refreshLiveCombatTelemetry(participants, mode) {
  if (mode !== 'wargame') {
    participants.A.combatReadiness = null;
    participants.B.combatReadiness = null;
    participants.A.hasAmbush = false;
    participants.B.hasAmbush = false;
    return;
  }

  const statsA = computeCombatStats(
    participants.A,
    participants.B,
    participants.A.terrainModifiers,
    participants.B.terrainModifiers
  );
  const statsB = computeCombatStats(
    participants.B,
    participants.A,
    participants.B.terrainModifiers,
    participants.A.terrainModifiers
  );

  participants.A.combatReadiness = statsA.combatReadiness;
  participants.A.hasAmbush = statsA.hasAmbush;
  participants.B.combatReadiness = statsB.combatReadiness;
  participants.B.hasAmbush = statsB.hasAmbush;
}

/**
 * Creates an initial t=0 run state and immutable replay snapshot.
 */
export function createRunState({
  dataset,
  mode = 'wargame',
  profiles,
  rng = Math.random,
  forcedRoutes = null,
  runId = `run-${Date.now()}`,
}) {
  const validatedDataset =
    dataset && dataset.valid && Array.isArray(dataset.routes)
      ? dataset
      : validateRouteDataset(dataset);

  if (!validatedDataset.valid) {
    throw new Error(`Invalid route dataset: ${validatedDataset.errors.join(' ')}`);
  }

  const profileValidation = validateProfiles(profiles, mode);
  if (!profileValidation.valid) {
    throw new Error(`Invalid profiles: ${profileValidation.errors.join(' ')}`);
  }

  const acceptedProfiles = {
    A: normalizeProfile(profiles.A, mode),
    B: normalizeProfile(profiles.B, mode),
  };

  const routeIds = drawRouteAssignments(validatedDataset.routes, rng, forcedRoutes);
  const routeA = validatedDataset.routes.find((r) => r.id === routeIds.A);
  const routeB = validatedDataset.routes.find((r) => r.id === routeIds.B);

  const participants = {
    A: buildParticipantState('A', routeA, acceptedProfiles.A, mode),
    B: buildParticipantState('B', routeB, acceptedProfiles.B, mode),
  };

  refreshLiveCombatTelemetry(participants, mode);

  const snapshot = {
    runId,
    mode,
    routeIds: { A: routeIds.A, B: routeIds.B },
    profiles: {
      A: { ...acceptedProfiles.A },
      B: { ...acceptedProfiles.B },
    },
  };

  return {
    runId,
    mode,
    tick: 0,
    completed: false,
    encounterArmed: true,
    skirmish: null,
    participants,
    snapshot,
    events: [
      {
        tick: 0,
        type: 'start',
        participant: 'BOTH',
        message: `Run initialized (${mode === 'wargame' ? 'War-Game' : 'Peaceful Survey'}): A on ${routeA.name}, B on ${routeB.name}.`,
      },
    ],
  };
}

/**
 * Reconstructs t=0 cleanly from a saved run snapshot (used by Reset and Replay).
 */
export function createRunFromSnapshot(snapshot, dataset) {
  return createRunState({
    dataset,
    mode: snapshot.mode,
    profiles: snapshot.profiles,
    forcedRoutes: snapshot.routeIds,
    runId: snapshot.runId,
  });
}

function cloneStateForTick(state) {
  return {
    ...state,
    skirmish: state.skirmish ? { ...state.skirmish } : null,
    participants: {
      A: {
        ...state.participants.A,
        profile: { ...state.participants.A.profile },
        terrainModifiers: { ...state.participants.A.terrainModifiers },
        position: [...state.participants.A.position],
      },
      B: {
        ...state.participants.B,
        profile: { ...state.participants.B.profile },
        terrainModifiers: { ...state.participants.B.terrainModifiers },
        position: [...state.participants.B.position],
      },
    },
    events: [...state.events],
  };
}

function advanceUnitMovement(unit, nextTick, mode, events) {
  if (unit.status === 'resting') {
    unit.currentPaceMps = 0;
    const resumeTarget = Math.min(REST_RESUME_STAMINA, unit.profile.stamina);
    unit.stamina = Math.min(resumeTarget, unit.stamina + REST_RECOVERY_PER_TICK);
    if (unit.stamina >= resumeTarget - EPSILON) {
      unit.stamina = resumeTarget;
      unit.status = 'active';
      events.push({
        tick: nextTick,
        type: 'rest_end',
        participant: unit.id,
        message: `Participant ${unit.id} recovered to ${unit.stamina.toFixed(1)} stamina and resumed marching.`,
      });
    }
    return;
  }

  if (unit.status !== 'active') {
    unit.currentPaceMps = 0;
    return;
  }

  const basePace =
    unit.stamina <= HALF_PACE_STAMINA_THRESHOLD
      ? unit.profile.speed * 0.5
      : unit.profile.speed;
  const effectiveSpeed = basePace * unit.terrainModifiers.speedMultiplier;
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

  // One-time morale drop when stamina crosses <= 30 in War-Game Mode.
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
      participant: unit.id,
      message: `Participant ${unit.id} stamina reached ${unit.stamina.toFixed(1)} (<= 30): morale -${FATIGUE_MORALE_PENALTY} (now ${unit.morale}).`,
    });
  }

  // Arrival takes precedence over resting when reaching endpoint with exactly 0 stamina.
  if (unit.distanceMeters >= unit.routeLengthMeters) {
    const endCoord = unit.coordinates[unit.coordinates.length - 1];
    unit.distanceMeters = unit.routeLengthMeters;
    unit.position = [endCoord[0], endCoord[1]];
    unit.status = 'arrived';
    unit.objective = 'Completed';
    unit.finishedAtTick = nextTick;
    unit.stopReason = 'Arrived at opposite trailhead';
    events.push({
      tick: nextTick,
      type: 'arrival',
      participant: unit.id,
      message: `Participant ${unit.id} arrived at opposite trailhead (Objective: Completed).`,
    });
  } else if (unit.stamina <= 0) {
    unit.stamina = 0;
    unit.status = 'resting';
    events.push({
      tick: nextTick,
      type: 'rest_start',
      participant: unit.id,
      message: `Participant ${unit.id} hit 0 stamina at ${unit.distanceMeters.toFixed(1)} m — halting to rest and recover.`,
    });
  }
}

/**
 * Advances the simulation by exactly one simulated second.
 * Pure function: returns a new state object without mutating the input state.
 */
export function tick(state) {
  if (state.completed) {
    return state;
  }

  const next = cloneStateForTick(state);
  const nextTick = state.tick + 1;
  next.tick = nextTick;

  const { A, B } = next.participants;
  const bothAlive = !isTerminalStatus(A.status) && !isTerminalStatus(B.status);

  // Check independent per-unit detection at start of tick (War-Game Mode).
  let aFiring = false;
  let bFiring = false;
  let startDistance = Infinity;

  if (next.mode === 'wargame' && bothAlive) {
    const det = checkUnitDetection(A.position, B.position, A.effectiveRange, B.effectiveRange);
    aFiring = det.aDetectsB;
    bFiring = det.bDetectsA;
    startDistance = det.distanceMeters;
  }

  if (aFiring || bFiring) {
    // Initialize or continue skirmish tracking.
    if (!next.skirmish) {
      next.skirmish = {
        startTick: nextTick,
        round: 0,
        aFired: false,
        bFired: false,
        totalDamageToA: 0,
        totalDamageToB: 0,
      };
    }

    if (aFiring && !next.skirmish.aFired) {
      next.skirmish.aFired = true;
      next.events.push({
        tick: nextTick,
        type: 'skirmish_start',
        participant: 'A',
        message: `Participant A detected B at ${startDistance.toFixed(1)} m — stopped and opened fire.`,
      });
    }
    if (bFiring && !next.skirmish.bFired) {
      next.skirmish.bFired = true;
      next.events.push({
        tick: nextTick,
        type: 'skirmish_start',
        participant: 'B',
        message: `Participant B detected A at ${startDistance.toFixed(1)} m — stopped and opened fire.`,
      });
    }

    // Any detecting unit halts and fires; a non-detecting unit continues moving/resting.
    const statsA = computeCombatStats(A, B, A.terrainModifiers, B.terrainModifiers);
    const statsB = computeCombatStats(B, A, B.terrainModifiers, A.terrainModifiers);

    let damageToB = 0;
    let damageToA = 0;

    if (aFiring) {
      A.currentPaceMps = 0;
      A.status = 'skirmishing';
      damageToB = computeSkirmishDamage(statsA, statsB);
    } else {
      if (A.status === 'skirmishing') A.status = A.stamina <= 0 ? 'resting' : 'active';
      advanceUnitMovement(A, nextTick, next.mode, next.events);
    }

    if (bFiring) {
      B.currentPaceMps = 0;
      B.status = 'skirmishing';
      damageToA = computeSkirmishDamage(statsB, statsA);
    } else {
      if (B.status === 'skirmishing') B.status = B.stamina <= 0 ? 'resting' : 'active';
      advanceUnitMovement(B, nextTick, next.mode, next.events);
    }

    // Apply gunfire damage simultaneously.
    if (damageToB > 0 && !isTerminalStatus(B.status)) {
      B.health = Math.max(0, B.health - damageToB);
      next.skirmish.totalDamageToB += damageToB;
    }
    if (damageToA > 0 && !isTerminalStatus(A.status)) {
      A.health = Math.max(0, A.health - damageToA);
      next.skirmish.totalDamageToA += damageToA;
    }

    next.skirmish.round += 1;

    if (A.health === 0 && A.status !== 'defeated') {
      A.status = 'defeated';
      A.objective = 'Failed';
      A.finishedAtTick = nextTick;
      A.stopReason = 'Defeated in skirmish';
    }
    if (B.health === 0 && B.status !== 'defeated') {
      B.status = 'defeated';
      B.objective = 'Failed';
      B.finishedAtTick = nextTick;
      B.stopReason = 'Defeated in skirmish';
    }

    const someoneDefeated = A.status === 'defeated' || B.status === 'defeated';
    const someoneArrived = A.status === 'arrived' || B.status === 'arrived';

    if (someoneDefeated || someoneArrived) {
      if (someoneDefeated) {
        let winner = null;
        if (A.status !== 'defeated' && B.status === 'defeated') {
          winner = 'A';
        } else if (B.status !== 'defeated' && A.status === 'defeated') {
          winner = 'B';
        }

        if (winner === 'A') {
          A.encounterPoints += 1;
          B.morale = clamp(B.morale - SKIRMISH_LOSS_MORALE_PENALTY, 0, 100);
        } else if (winner === 'B') {
          B.encounterPoints += 1;
          A.morale = clamp(A.morale - SKIRMISH_LOSS_MORALE_PENALTY, 0, 100);
        }

        const outcomeText =
          winner === 'A'
            ? `A won (+1 pt; B morale -${SKIRMISH_LOSS_MORALE_PENALTY})`
            : winner === 'B'
              ? `B won (+1 pt; A morale -${SKIRMISH_LOSS_MORALE_PENALTY})`
              : 'Mutual defeat / Tie (0 pts awarded)';

        next.events.push({
          tick: nextTick,
          type: 'encounter',
          participant: winner || 'BOTH',
          message: `Skirmish ended after ${next.skirmish.round} tick(s): ${outcomeText}. Readiness A=${statsA.combatReadiness}, B=${statsB.combatReadiness}. Damage taken: A -${next.skirmish.totalDamageToA} HP, B -${next.skirmish.totalDamageToB} HP.`,
          details: {
            winner,
            rounds: next.skirmish.round,
            readinessA: statsA.combatReadiness,
            readinessB: statsB.combatReadiness,
            totalDamageToA: next.skirmish.totalDamageToA,
            totalDamageToB: next.skirmish.totalDamageToB,
          },
        });
      }

      if (A.status === 'skirmishing') A.status = A.stamina <= 0 ? 'resting' : 'active';
      if (B.status === 'skirmishing') B.status = B.stamina <= 0 ? 'resting' : 'active';
      next.skirmish = null;
      next.encounterArmed = false;
    }
  } else {
    // Neither unit detects the other: if a prior skirmish lost contact (e.g., separate routes), break off cleanly.
    if (next.skirmish) {
      if (A.status === 'skirmishing') A.status = A.stamina <= 0 ? 'resting' : 'active';
      if (B.status === 'skirmishing') B.status = B.stamina <= 0 ? 'resting' : 'active';
      next.skirmish = null;
      next.events.push({
        tick: nextTick,
        type: 'encounter',
        participant: 'BOTH',
        message: 'Contact lost — units broke off and resumed marching.',
      });
    }
    next.encounterArmed = true;

    advanceUnitMovement(A, nextTick, next.mode, next.events);
    advanceUnitMovement(B, nextTick, next.mode, next.events);
  }

  refreshLiveCombatTelemetry(next.participants, next.mode);
  next.completed = isTerminalStatus(A.status) && isTerminalStatus(B.status);

  return next;
}
