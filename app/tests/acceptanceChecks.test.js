import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { haversineMeters } from '../src/engine/geometry.js';
import {
  validateProfile,
  validateProfiles,
  validateRouteDataset,
} from '../src/engine/validation.js';
import { checkMutualRange, computeCombatStats } from '../src/engine/combat.js';
import { getTerrainModifiers } from '../src/engine/terrain.js';
import {
  createRunFromSnapshot,
  createRunState,
  tick,
} from '../src/engine/simulation.js';
import { DEMO_PRESETS, UNIT_PRESETS } from '../src/scenarios/yosemiteConfig.js';

const here = dirname(fileURLToPath(import.meta.url));
const geojsonPath = resolve(here, '../src/data/yosemite-routes.geojson');
const yosemiteDataset = validateRouteDataset(JSON.parse(readFileSync(geojsonPath, 'utf8')));

function makeSegmentDataset(coordsA, coordsB) {
  const start = coordsA[0];
  const end = coordsA[coordsA.length - 1];
  return {
    valid: true,
    endpoints: {
      A: { id: 'endpoint-a', role: 'A', name: 'A', coordinates: start },
      B: { id: 'endpoint-b', role: 'B', name: 'B', coordinates: end },
    },
    routes: [
      { id: 'north-ridge', name: 'North Ridge', terrain: 'ridge', coordinates: coordsA },
      { id: 'north-slope', name: 'North Slope', terrain: 'slope', coordinates: coordsB },
      { id: 'valley-floor', name: 'Valley Floor', terrain: 'valley', coordinates: coordsA },
      { id: 'south-slope', name: 'South Slope', terrain: 'slope', coordinates: coordsB },
      { id: 'south-ridge', name: 'South Ridge', terrain: 'ridge', coordinates: coordsA },
    ],
    errors: [],
  };
}

describe('Comprehensive Acceptance & Edge-Case Suite', () => {
  it('A07: inclusive boundary check triggers when distance equals effectiveRange exactly', () => {
    const posA = [-119.59685, 37.74584];
    const posB = [-119.59585, 37.74584];
    const exactDist = haversineMeters(posA, posB);

    expect(checkMutualRange(posA, posB, exactDist, exactDist).inRange).toBe(true);
    expect(checkMutualRange(posA, posB, exactDist - 0.01, exactDist).inRange).toBe(false);
    expect(checkMutualRange(posA, posB, exactDist, exactDist - 0.01).inRange).toBe(false);
  });

  it('A07: dynamic morale drops -15 ONCE when crossing <= 30 stamina and stays clamped [0, 100]', () => {
    const pA = {
      speed: 10,
      stamina: 35,
      health: 100,
      fatigue: 100,
      attack: 50,
      defense: 50,
      detectionRange: 10,
    };
    const pB = {
      speed: 10,
      stamina: 100,
      health: 100,
      fatigue: 0,
      attack: 50,
      defense: 50,
      detectionRange: 10,
    };

    let state = createRunState({
      dataset: yosemiteDataset,
      mode: 'wargame',
      profiles: { A: pA, B: pB },
      forcedRoutes: { A: 'valley-floor', B: 'north-ridge' },
    });

    expect(state.participants.A.morale).toBe(100);

    // Tick 1: A moves 11 m (valley 1.1x), fatigue 0.9x -> ~9.9 stamina spent -> stamina ~25.1 <= 30 -> morale -15 (85)
    state = tick(state);
    expect(state.participants.A.stamina).toBeLessThanOrEqual(30);
    expect(state.participants.A.morale).toBe(85);
    expect(state.events.filter((e) => e.type === 'morale').length).toBe(1);

    // Tick 2 & 3: stamina stays <= 30, morale must NOT drop again
    state = tick(state);
    state = tick(state);
    expect(state.participants.A.morale).toBe(85);
    expect(state.events.filter((e) => e.type === 'morale').length).toBe(1);
  });

  it('A07: Ridge terrain grants +15% defense, +10% vision, 0.85x speed, and 1.25x fatigue in actual ticks', () => {
    const profile = {
      speed: 10,
      stamina: 100,
      health: 100,
      fatigue: 10,
      attack: 60,
      defense: 60,
      detectionRange: 200,
    };

    const state0 = createRunState({
      dataset: yosemiteDataset,
      mode: 'wargame',
      profiles: { A: profile, B: profile },
      forcedRoutes: { A: 'north-ridge', B: 'valley-floor' },
    });

    // Ridge vision +10% => 220 m vs Valley 200 m => A gets ambush bonus too!
    expect(state0.participants.A.effectiveRange).toBeCloseTo(220, 6);
    expect(state0.participants.B.effectiveRange).toBeCloseTo(200, 6);
    expect(state0.participants.A.hasAmbush).toBe(true);
    expect(state0.participants.B.hasAmbush).toBe(false);

    const statsA = computeCombatStats(
      state0.participants.A,
      state0.participants.B,
      getTerrainModifiers('ridge', 'wargame'),
      getTerrainModifiers('valley', 'wargame')
    );
    expect(statsA.effectiveDefense).toBeCloseTo(60 * 1 * 1.15, 6);

    // Tick 1 movement: A (ridge 0.85x) moves 8.5 m, fatigue 1.25x => 12.5/100m => 1.0625 stamina
    // B (valley 1.10x) moves 11.0 m, fatigue 0.90x => 9.0/100m => 0.99 stamina
    const state1 = tick(state0);
    expect(state1.participants.A.distanceMeters).toBeCloseTo(8.5, 6);
    expect(state1.participants.A.stamina).toBeCloseTo(100 - (12.5 * 8.5) / 100, 6);
    expect(state1.participants.B.distanceMeters).toBeCloseTo(11.0, 6);
    expect(state1.participants.B.stamina).toBeCloseTo(100 - (9.0 * 11.0) / 100, 6);
  });

  it('A07: asymmetric detection — Scout stops & shoots first at 450 m while Heavy keeps closing until 200 m, fighting until defeat', () => {
    // ~500 m straight segment so Scout (450 m range) detects Heavy well before Heavy (200 m range) detects Scout!
    const seg = [
      [-119.59685, 37.74584],
      [-119.59115, 37.74584], // ~501 m
    ];
    const ds = makeSegmentDataset(seg, seg);

    let state = createRunState({
      dataset: ds,
      mode: 'wargame',
      profiles: {
        A: UNIT_PRESETS.scout,
        B: UNIT_PRESETS.heavy,
      },
      forcedRoutes: { A: 'valley-floor', B: 'valley-floor' },
    });

    // Advance until A detects B first (A stops & fires while B keeps moving!)
    let sawAsymmetricFire = false;
    while (!state.completed && state.tick < 200) {
      state = tick(state);
      if (
        state.participants.A.status === 'skirmishing' &&
        state.participants.B.status === 'active'
      ) {
        sawAsymmetricFire = true;
        expect(state.participants.A.currentPaceMps).toBe(0);
        expect(state.participants.B.currentPaceMps).toBeGreaterThan(0);
        expect(state.participants.B.health).toBeLessThan(100);
        expect(state.participants.A.health).toBe(UNIT_PRESETS.scout.health); // B hasn't returned fire yet!
      }
    }

    expect(sawAsymmetricFire).toBe(true);
    expect(state.completed).toBe(true);
    // One unit must have been defeated (0 HP) and the survivor arrived at the opposite trailhead.
    const aDead = state.participants.A.status === 'defeated';
    const bDead = state.participants.B.status === 'defeated';
    expect(aDead || bDead).toBe(true);
    expect(state.events.filter((e) => e.type === 'encounter').length).toBe(1);
  });

  it('A08: resting unit recovers stamina and finishes route; mixed terminal states (arrived + defeated) stop global clock', () => {
    const shortA = [
      [-119.59685, 37.74584],
      [-119.5962, 37.74584], // ~57 m
    ];
    const ds = makeSegmentDataset(shortA, shortA);

    // 1) Unit with low stamina rests mid-route, recovers, and completes the route instead of failing.
    let restState = createRunState({
      dataset: ds,
      mode: 'peaceful',
      profiles: {
        A: { speed: 20, stamina: 100, health: 100, fatigue: 0 },
        B: { speed: 20, stamina: 20, health: 100, fatigue: 100 }, // hits 0 at 20 m, rests, resumes, arrives
      },
      forcedRoutes: { A: 'valley-floor', B: 'valley-floor' },
    });

    while (!restState.completed && restState.tick < 60) {
      restState = tick(restState);
    }

    expect(restState.completed).toBe(true);
    expect(restState.participants.A.status).toBe('arrived');
    expect(restState.participants.B.status).toBe('arrived');
    expect(restState.participants.B.objective).toBe('Completed');
    expect(restState.events.some((e) => e.type === 'rest_start' && e.participant === 'B')).toBe(true);
    expect(restState.events.some((e) => e.type === 'rest_end' && e.participant === 'B')).toBe(true);

    // 2) Mixed terminal states (arrived + defeated) freeze global clock cleanly.
    let mixedState = createRunState({
      dataset: ds,
      mode: 'wargame',
      profiles: {
        A: { speed: 20, stamina: 100, health: 100, fatigue: 0, attack: 95, defense: 90, detectionRange: 100 },
        B: { speed: 20, stamina: 100, health: 5, fatigue: 0, attack: 10, defense: 10, detectionRange: 100 },
      },
      forcedRoutes: { A: 'valley-floor', B: 'valley-floor' },
    });

    while (!mixedState.completed && mixedState.tick < 30) {
      mixedState = tick(mixedState);
    }

    expect(mixedState.completed).toBe(true);
    expect(mixedState.participants.A.status).toBe('arrived');
    expect(mixedState.participants.A.objective).toBe('Completed');
    expect(mixedState.participants.B.status).toBe('defeated');
    expect(mixedState.participants.B.objective).toBe('Failed');

    // Further tick() calls after completion must be a no-op.
    const frozenTick = mixedState.tick;
    expect(tick(mixedState).tick).toBe(frozenTick);
  });

  it('A09: all 5 Demo Presets and all 3 Unit Presets validate, initialize, and replay deterministically', () => {
    expect(Object.keys(UNIT_PRESETS).sort()).toEqual(['heavy', 'infantry', 'scout']);
    expect(DEMO_PRESETS.length).toBe(5);

    for (const demo of DEMO_PRESETS) {
      const validation = validateProfiles(demo.profiles, demo.mode);
      expect(validation.valid).toBe(true);

      const start = createRunState({
        dataset: yosemiteDataset,
        mode: demo.mode,
        profiles: demo.profiles,
        forcedRoutes: demo.forcedRoutes,
        runId: `demo-${demo.id}`,
      });

      let s1 = start;
      let s2 = createRunFromSnapshot(start.snapshot, yosemiteDataset);
      for (let i = 0; i < 15; i += 1) {
        s1 = tick(s1);
        s2 = tick(s2);
      }

      expect(s2.participants.A.position).toEqual(s1.participants.A.position);
      expect(s2.participants.B.position).toEqual(s1.participants.B.position);
      expect(s2.events).toEqual(s1.events);
    }
  });

  it('rejects NaN, Infinity, and out-of-range profile inputs in both modes', () => {
    const peacefulBad = validateProfile(
      { speed: NaN, stamina: 0, health: Infinity, fatigue: -0.5 },
      'peaceful'
    );
    expect(peacefulBad.valid).toBe(false);
    expect(Object.keys(peacefulBad.fieldErrors).sort()).toEqual([
      'fatigue',
      'health',
      'speed',
      'stamina',
    ]);

    // Peaceful mode should ignore missing war-game-only fields when base fields are valid.
    const peacefulOk = validateProfile(
      { speed: 2.5, stamina: 80, health: 90, fatigue: 0 },
      'peaceful'
    );
    expect(peacefulOk.valid).toBe(true);
  });
});
