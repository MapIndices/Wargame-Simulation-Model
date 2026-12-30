import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  validateProfile,
  validateRouteDataset,
} from '../src/engine/validation.js';
import { getTerrainModifiers } from '../src/engine/terrain.js';
import {
  computeCombatStats,
  computeSkirmishDamage,
} from '../src/engine/combat.js';
import {
  createRunFromSnapshot,
  createRunState,
  drawRouteAssignments,
  tick,
} from '../src/engine/simulation.js';
import { createProfileFromPreset } from '../src/scenarios/yosemiteConfig.js';

const here = dirname(fileURLToPath(import.meta.url));
const geojsonPath = resolve(here, '../src/data/yosemite-routes.geojson');
const yosemiteDataset = validateRouteDataset(JSON.parse(readFileSync(geojsonPath, 'utf8')));

function makeSmallFixtureDataset(lengthDeg = 0.002) {
  // ~176 m east-west segment at Yosemite latitude (37.74° N)
  const start = [-119.59685, 37.74584];
  const end = [-119.59685 + lengthDeg, 37.74584];
  const routeIds = ['north-ridge', 'north-slope', 'valley-floor', 'south-slope', 'south-ridge'];
  const terrains = ['ridge', 'slope', 'valley', 'slope', 'ridge'];

  return {
    valid: true,
    endpoints: {
      A: { id: 'endpoint-a', role: 'A', name: 'Start A', coordinates: start },
      B: { id: 'endpoint-b', role: 'B', name: 'Start B', coordinates: end },
    },
    routes: routeIds.map((id, i) => ({
      id,
      name: id,
      terrain: terrains[i],
      coordinates: [start, end],
    })),
    errors: [],
  };
}

describe('Pure simulation engine', () => {
  it('draws first/fifth routes and duplicate routes deterministically via injected rng', () => {
    const seq1 = [0.0, 0.99];
    let i1 = 0;
    const draw1 = drawRouteAssignments(yosemiteDataset.routes, () => seq1[i1++]);
    expect(draw1).toEqual({ A: 'north-ridge', B: 'south-ridge' });

    const drawDup = drawRouteAssignments(yosemiteDataset.routes, () => 0.45);
    expect(drawDup).toEqual({ A: 'valley-floor', B: 'valley-floor' });
  });

  it('A03 & A08: A starts at Endpoint A and arrives at B; B starts at B and arrives at A with Completed objective', () => {
    const fixture = makeSmallFixtureDataset(0.0005); // ~44 m
    const profile = { speed: 20, stamina: 100, health: 100, fatigue: 0 };

    let state = createRunState({
      dataset: fixture,
      mode: 'peaceful',
      profiles: { A: profile, B: profile },
      forcedRoutes: { A: 'north-ridge', B: 'south-ridge' },
    });

    expect(state.participants.A.position).toEqual(fixture.endpoints.A.coordinates);
    expect(state.participants.B.position).toEqual(fixture.endpoints.B.coordinates);

    let safety = 0;
    while (!state.completed && safety < 20) {
      state = tick(state);
      safety += 1;
    }

    expect(state.completed).toBe(true);
    expect(state.participants.A.status).toBe('arrived');
    expect(state.participants.A.objective).toBe('Completed');
    expect(state.participants.A.position).toEqual(fixture.endpoints.B.coordinates);
    expect(state.participants.A.finishedAtTick).toBeGreaterThan(0);

    expect(state.participants.B.status).toBe('arrived');
    expect(state.participants.B.objective).toBe('Completed');
    expect(state.participants.B.position).toEqual(fixture.endpoints.A.coordinates);
    expect(state.participants.B.finishedAtTick).toBeGreaterThan(0);
  });

  it('A04: shared 1-second clock advances exactly 2 m/tick at 2 m/s with fatigue disabled, and snapshot resets cleanly', () => {
    const pA = { speed: 2, stamina: 100, health: 100, fatigue: 0 };
    const pB = { speed: 4, stamina: 100, health: 100, fatigue: 0 };

    const initial = createRunState({
      dataset: yosemiteDataset,
      mode: 'peaceful',
      profiles: { A: pA, B: pB },
      forcedRoutes: { A: 'valley-floor', B: 'north-slope' },
    });

    const t1 = tick(initial);
    expect(t1.tick).toBe(1);
    expect(t1.participants.A.distanceMeters).toBeCloseTo(2, 6);
    expect(t1.participants.B.distanceMeters).toBeCloseTo(4, 6);
    expect(t1.participants.A.stamina).toBe(100);

    // Input state must not be mutated (pure function).
    expect(initial.tick).toBe(0);
    expect(initial.participants.A.distanceMeters).toBe(0);

    const reset = createRunFromSnapshot(t1.snapshot, yosemiteDataset);
    expect(reset.tick).toBe(0);
    expect(reset.participants.A.distanceMeters).toBe(0);
    expect(reset.participants.A.routeId).toBe('valley-floor');
    expect(reset.participants.B.routeId).toBe('north-slope');
  });

  it('A05: applies half-pace at <= 30 stamina, rests to recover stamina instead of failing, and counts 0-stamina arrival as arrived', () => {
    const pA = { speed: 10, stamina: 40, health: 100, fatigue: 100 };
    const pB = { speed: 10, stamina: 5, health: 100, fatigue: 100 };

    let state = createRunState({
      dataset: yosemiteDataset,
      mode: 'peaceful',
      profiles: { A: pA, B: pB },
      forcedRoutes: { A: 'valley-floor', B: 'valley-floor' },
    });

    // Tick 1: A walks 10 m, drops from 40 -> 30 stamina; B only has 5 stamina -> walks 5 m and enters resting (not failed!).
    state = tick(state);
    expect(state.participants.A.distanceMeters).toBeCloseTo(10, 6);
    expect(state.participants.A.stamina).toBeCloseTo(30, 6);
    expect(state.participants.B.distanceMeters).toBeCloseTo(5, 6);
    expect(state.participants.B.stamina).toBe(0);
    expect(state.participants.B.status).toBe('resting');
    expect(state.participants.B.objective).toBe('In Progress');

    // Tick 2: A started tick at 30 stamina -> half pace (5 m), drops to 25 stamina.
    // B stays motionless at 5 m and recovers +4 stamina (0 -> 4).
    state = tick(state);
    expect(state.participants.A.distanceMeters).toBeCloseTo(15, 6);
    expect(state.participants.A.stamina).toBeCloseTo(25, 6);
    expect(state.participants.B.distanceMeters).toBeCloseTo(5, 6);
    expect(state.participants.B.stamina).toBe(4);
    expect(state.participants.B.status).toBe('resting');

    // Tick 3: B reaches min(50, startingStamina=5) = 5 stamina and resumes active status!
    state = tick(state);
    expect(state.participants.B.stamina).toBe(5);
    expect(state.participants.B.status).toBe('active');
    expect(state.participants.B.distanceMeters).toBeCloseTo(5, 6);

    // Tick 4: B marches forward again!
    state = tick(state);
    expect(state.participants.B.distanceMeters).toBeGreaterThan(5);

    // Arrival with exact 0 stamina counts as arrived (not resting).
    const tiny = makeSmallFixtureDataset(0.0001); // ~8.8 m
    const exactState0 = createRunState({
      dataset: tiny,
      mode: 'peaceful',
      profiles: {
        A: { speed: 50, stamina: 10, health: 100, fatigue: 1000 / tiny.routes[0].coordinates.length },
        B: { speed: 50, stamina: 100, health: 100, fatigue: 0 },
      },
      forcedRoutes: { A: 'valley-floor', B: 'valley-floor' },
    });
    const exactLen = exactState0.participants.A.routeLengthMeters;
    const exactZeroState = createRunState({
      dataset: tiny,
      mode: 'peaceful',
      profiles: {
        A: { speed: 50, stamina: exactLen, health: 100, fatigue: 100 },
        B: { speed: 50, stamina: 100, health: 100, fatigue: 0 },
      },
      forcedRoutes: { A: 'valley-floor', B: 'valley-floor' },
    });
    const after1 = tick(exactZeroState);
    expect(after1.participants.A.stamina).toBe(0);
    expect(after1.participants.A.status).toBe('arrived');
    expect(after1.participants.A.objective).toBe('Completed');
  });

  it('applies route-level terrain modifiers in War-Game Mode and neutral modifiers in Peaceful Mode', () => {
    expect(getTerrainModifiers('ridge', 'wargame')).toMatchObject({
      speedMultiplier: 0.85,
      fatigueMultiplier: 1.25,
      defenseBonus: 0.15,
      visionBonus: 0.1,
    });
    expect(getTerrainModifiers('valley', 'wargame')).toMatchObject({
      speedMultiplier: 1.1,
      fatigueMultiplier: 0.9,
      defenseBonus: 0,
      visionBonus: 0,
    });
    expect(getTerrainModifiers('ridge', 'peaceful')).toMatchObject({
      speedMultiplier: 1,
      fatigueMultiplier: 1,
      defenseBonus: 0,
      visionBonus: 0,
    });
  });

  it('calculates Combat Readiness, ambush bonus (1.10x), and skirmish damage deterministically', () => {
    const scout = {
      profile: createProfileFromPreset('scout'),
      health: 80,
      stamina: 100,
      morale: 100,
    };
    const heavy = {
      profile: createProfileFromPreset('heavy'),
      health: 100,
      stamina: 100,
      morale: 100,
    };
    const valley = getTerrainModifiers('valley', 'wargame');
    const ridge = getTerrainModifiers('ridge', 'wargame');

    const scoutStats = computeCombatStats(scout, heavy, valley, ridge);
    const heavyStats = computeCombatStats(heavy, scout, ridge, valley);

    // Scout range (450) > Heavy effective ridge range (200 * 1.1 = 220) -> Scout gets ambush bonus.
    expect(scoutStats.hasAmbush).toBe(true);
    expect(scoutStats.ambushFactor).toBe(1.1);
    expect(heavyStats.hasAmbush).toBe(false);
    expect(heavyStats.ambushFactor).toBe(1.0);
    expect(computeSkirmishDamage(heavyStats, scoutStats)).toBeGreaterThanOrEqual(1);
  });

  it('A07: keeps skirmish halted until a unit reaches 0 HP and awards 0 points on simultaneous mutual defeat (tie)', () => {
    // Equal-stats units on valley-floor (~176 m segment, range 30 m -> meet, halt until both hit 0 HP)
    const fixture = makeSmallFixtureDataset(0.002); // ~176 m
    const eqProfile = {
      speed: 20,
      stamina: 100,
      health: 100,
      fatigue: 0,
      attack: 50,
      defense: 50,
      detectionRange: 30,
    };

    let state = createRunState({
      dataset: fixture,
      mode: 'wargame',
      profiles: { A: eqProfile, B: eqProfile },
      forcedRoutes: { A: 'valley-floor', B: 'valley-floor' },
    });

    // Advance until skirmish starts
    while (!state.skirmish && state.tick < 20) {
      state = tick(state);
    }
    expect(state.skirmish).not.toBeNull();
    const haltDistA = state.participants.A.distanceMeters;
    const haltDistB = state.participants.B.distanceMeters;

    // Must stay halted past 3 ticks until health hits 0
    for (let i = 0; i < 4; i += 1) {
      state = tick(state);
      expect(state.participants.A.distanceMeters).toBe(haltDistA);
      expect(state.participants.B.distanceMeters).toBe(haltDistB);
    }
    expect(state.skirmish).not.toBeNull();
    expect(state.skirmish.round).toBe(5);

    // Continue until skirmish concludes in simultaneous mutual defeat (tie)
    let safety = 0;
    while (state.skirmish && safety < 100) {
      state = tick(state);
      safety += 1;
    }

    expect(state.skirmish).toBeNull();
    expect(state.participants.A.health).toBe(0);
    expect(state.participants.B.health).toBe(0);
    expect(state.participants.A.status).toBe('defeated');
    expect(state.participants.B.status).toBe('defeated');
    expect(state.participants.A.encounterPoints).toBe(0);
    expect(state.participants.B.encounterPoints).toBe(0);
    expect(state.participants.A.morale).toBe(100);
    expect(state.participants.B.morale).toBe(100);
    expect(state.completed).toBe(true);
    expect(state.events.filter((e) => e.type === 'encounter').length).toBe(1);
  });

  it('A07: ends skirmish early when a unit reaches 0 health (Defeated) and lets the survivor continue', () => {
    const fixture = makeSmallFixtureDataset(0.001); // ~88 m
    const strong = {
      speed: 20,
      stamina: 100,
      health: 100,
      fatigue: 0,
      attack: 95,
      defense: 90,
      detectionRange: 100,
    };
    const fragile = {
      speed: 20,
      stamina: 100,
      health: 5,
      fatigue: 0,
      attack: 10,
      defense: 10,
      detectionRange: 100,
    };

    let state = createRunState({
      dataset: fixture,
      mode: 'wargame',
      profiles: { A: strong, B: fragile },
      forcedRoutes: { A: 'valley-floor', B: 'valley-floor' },
    });

    // Tick 1: both already within 100 m (~88 m) -> both stop and open fire immediately, defeating fragile B
    state = tick(state);
    expect(state.skirmish).toBeNull();
    expect(state.participants.B.health).toBe(0);
    expect(state.participants.B.status).toBe('defeated');
    expect(state.participants.A.encounterPoints).toBe(1);
    expect(state.participants.B.morale).toBe(80);
    expect(state.participants.A.status).toBe('active');
    expect(state.completed).toBe(false);

    // Survivor A continues to arrival.
    while (!state.completed && state.tick < 20) {
      state = tick(state);
    }
    expect(state.completed).toBe(true);
    expect(state.participants.A.status).toBe('arrived');
    expect(state.participants.B.status).toBe('defeated');
  });

  it('A09: deterministic replay from saved snapshot reproduces identical events and outcomes', () => {
    const fixture = makeSmallFixtureDataset(0.002);
    const profiles = {
      A: createProfileFromPreset('scout'),
      B: createProfileFromPreset('heavy'),
    };

    const run1Start = createRunState({
      dataset: fixture,
      mode: 'wargame',
      profiles,
      forcedRoutes: { A: 'north-ridge', B: 'north-ridge' },
      runId: 'replay-test',
    });

    let run1 = run1Start;
    while (!run1.completed && run1.tick < 200) {
      run1 = tick(run1);
    }

    let run2 = createRunFromSnapshot(run1Start.snapshot, fixture);
    while (!run2.completed && run2.tick < 200) {
      run2 = tick(run2);
    }

    expect(run2.tick).toBe(run1.tick);
    expect(run2.participants.A.status).toBe(run1.participants.A.status);
    expect(run2.participants.B.status).toBe(run1.participants.B.status);
    expect(run2.participants.A.health).toBe(run1.participants.A.health);
    expect(run2.participants.B.health).toBe(run1.participants.B.health);
    expect(run2.events).toEqual(run1.events);
  });

  it('rejects invalid profile values with field-level error messages', () => {
    const bad = validateProfile(
      {
        speed: 0,
        stamina: 120,
        health: 0,
        fatigue: -1,
        attack: 105,
        defense: -5,
        detectionRange: 0,
      },
      'wargame'
    );

    expect(bad.valid).toBe(false);
    expect(Object.keys(bad.fieldErrors).sort()).toEqual([
      'attack',
      'defense',
      'detectionRange',
      'fatigue',
      'health',
      'speed',
      'stamina',
    ]);
  });
});
