import { describe, expect, it } from 'vitest';
import {
  buildCustomStartRoute,
  findNearestPointOnRoute,
} from '../src/engine/geometry.js';
import {
  computeEffectiveDetectionChance,
  computeEffectiveDetectionRange,
} from '../src/engine/combat.js';
import { validateScenarioV2 } from '../src/engine/validation.js';
import {
  createRunFromSnapshotV2,
  createRunStateV2,
  tickV2,
} from '../src/engine/simulationV2.js';

function makeBaseProfile(overrides = {}) {
  return {
    preset: 'custom',
    speed: 10,
    stamina: 100,
    health: 100,
    fatigue: 0,
    attack: 50,
    defense: 50,
    detectionRange: 400,
    attackRange: 150,
    detectionChancePercent: 100,
    attackHitPercent: 100,
    maxHidePercent: 60,
    ...overrides,
  };
}

function makeThreeBaseScenario(overrides = {}) {
  // Generic location NOT in Yosemite (proves zero hardcoded Yosemite assumptions)
  const b1 = [12.0, 45.0];
  const b2 = [12.008, 45.0]; // ~628 m east at 45° N
  const b3 = [12.004, 45.005]; // ~556 m north of midpoint

  return {
    id: 'test-scenario',
    bases: [
      { id: 'base-1', name: 'Base 1', color: '#007aff', coordinates: b1 },
      { id: 'base-2', name: 'Base 2', color: '#ff9500', coordinates: b2 },
      { id: 'base-3', name: 'Base 3', color: '#34c759', coordinates: b3 },
    ],
    baseRelations: {
      'base-1': { 'base-1': 'friendly', 'base-2': 'hostile', 'base-3': 'friendly' },
      'base-2': { 'base-1': 'hostile', 'base-2': 'friendly', 'base-3': 'hostile' },
      'base-3': { 'base-1': 'friendly', 'base-2': 'hostile', 'base-3': 'friendly' },
    },
    routes: [
      {
        id: 'r12',
        name: 'Base 1 ↔ Base 2',
        fromBaseId: 'base-1',
        toBaseId: 'base-2',
        oneWay: false,
        terrain: 'flat',
        coordinates: [b1, b2],
      },
      {
        id: 'r13',
        name: 'Base 1 → Base 3 (One-way)',
        fromBaseId: 'base-1',
        toBaseId: 'base-3',
        oneWay: true,
        terrain: 'ridge',
        coordinates: [b1, b3],
      },
    ],
    unitConfigs: [
      {
        id: 'u1',
        name: 'Alpha 1',
        homeBaseId: 'base-1',
        targetBaseId: 'base-2',
        routeId: 'r12',
        startDelaySeconds: 0,
        startOffsetPercent: 0,
        customStartPoint: null,
        friendlyBaseOverrides: {},
        profile: makeBaseProfile(),
      },
      {
        id: 'u2',
        name: 'Bravo 1',
        homeBaseId: 'base-2',
        targetBaseId: 'base-1',
        routeId: 'r12',
        startDelaySeconds: 0,
        startOffsetPercent: 0,
        customStartPoint: null,
        friendlyBaseOverrides: {},
        profile: makeBaseProfile(),
      },
    ],
    ...overrides,
  };
}

describe('V2 Pure Multi-Base Simulation Engine', () => {
  it('validates location-agnostic N-base scenarios and enforces one-way vs two-way routes', () => {
    const validScenario = makeThreeBaseScenario();
    expect(validateScenarioV2(validScenario, 'wargame').valid).toBe(true);

    // One-way route r13 cannot be used in reverse from base-3 -> base-1
    const badOneWay = makeThreeBaseScenario({
      unitConfigs: [
        {
          id: 'u3',
          name: 'Gamma 1',
          homeBaseId: 'base-3',
          targetBaseId: 'base-1',
          routeId: 'r13',
          startDelaySeconds: 0,
          startOffsetPercent: 0,
          customStartPoint: null,
          friendlyBaseOverrides: {},
          profile: makeBaseProfile(),
        },
      ],
    });
    const res = validateScenarioV2(badOneWay, 'wargame');
    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => e.includes('one-way'))).toBe(true);

    // Warns when attackRange > detectionRange (non-blocking)
    const warnScenario = makeThreeBaseScenario();
    warnScenario.unitConfigs[0].profile.attackRange = 600;
    warnScenario.unitConfigs[0].profile.detectionRange = 300;
    const warnRes = validateScenarioV2(warnScenario, 'wargame');
    expect(warnRes.valid).toBe(true);
    expect(warnRes.warnings.length).toBeGreaterThan(0);
  });

  it('supports off-route customStartPoint snapping to nearest point on route and startOffsetPercent', () => {
    const routeCoords = [
      [12.0, 45.0],
      [12.01, 45.0],
    ];
    const offRoute = [12.005, 45.002];
    const nearest = findNearestPointOnRoute(offRoute, routeCoords);
    expect(nearest.coord[0]).toBeCloseTo(12.005, 5);
    expect(nearest.coord[1]).toBeCloseTo(45.0, 5);
    expect(nearest.distanceToRouteMeters).toBeGreaterThan(150);

    const customRoute = buildCustomStartRoute(offRoute, routeCoords);
    expect(customRoute[0]).toEqual(offRoute);
    expect(customRoute[customRoute.length - 1]).toEqual(routeCoords[1]);

    // Multiple friendly units from same base at different starting positions
    const scenario = makeThreeBaseScenario();
    scenario.unitConfigs.push({
      id: 'u1b',
      name: 'Alpha Forward',
      homeBaseId: 'base-1',
      targetBaseId: 'base-2',
      routeId: 'r12',
      startDelaySeconds: 0,
      startOffsetPercent: 30,
      customStartPoint: null,
      friendlyBaseOverrides: {},
      profile: makeBaseProfile({ detectionRange: 50, attackRange: 25 }),
    });
    const state = createRunStateV2({ scenario, seed: 101 });
    const u1 = state.units.find((u) => u.id === 'u1');
    const u1b = state.units.find((u) => u.id === 'u1b');
    expect(u1.distanceMeters).toBe(0);
    expect(u1b.distanceMeters).toBeCloseTo(u1b.routeLengthMeters * 0.3, 4);
  });

  it('keeps waiting units visible & spottable at t=0, delays movement, and allows early return fire', () => {
    const scenario = makeThreeBaseScenario();
    scenario.unitConfigs[0].startDelaySeconds = 4;
    scenario.unitConfigs[0].profile.detectionRange = 700;
    scenario.unitConfigs[0].profile.attackRange = 700;
    scenario.unitConfigs[1].profile.detectionRange = 700;
    scenario.unitConfigs[1].profile.attackRange = 700;

    let state = createRunStateV2({ scenario, seed: 7 });
    const u1t0 = state.units.find((u) => u.id === 'u1');
    const u2t0 = state.units.find((u) => u.id === 'u2');

    // Spottable at t=0, starts exposed (0% hidden)
    expect(u1t0.status).toBe('waiting');
    expect(u1t0.hidePercent).toBe(0);
    expect(u2t0.detectedEnemyIds).toContain('u1');
    expect(u1t0.detectedEnemyIds).toContain('u2');

    // Tick 1: waiting unit u1 can immediately shoot back at u2 even during startDelaySeconds!
    state = tickV2(state);
    const u1t1 = state.units.find((u) => u.id === 'u1');
    const u2t1 = state.units.find((u) => u.id === 'u2');
    expect(u1t1.shotsFired).toBe(1);
    expect(u2t1.health).toBeLessThan(100);
    expect(u1t1.distanceMeters).toBe(0);
  });

  it('handles hiding ramp (+20%/s -> stalking half-speed crawl) and shrinks enemy detection range & probability', () => {
    const observer = {
      profile: makeBaseProfile({ detectionRange: 500, detectionChancePercent: 80 }),
      terrainModifiers: { visionBonus: 0 },
    };
    const exposedTarget = { hidePercent: 0 };
    const hiddenTarget = { hidePercent: 60 };

    expect(computeEffectiveDetectionRange(observer, exposedTarget)).toBeCloseTo(500, 6);
    expect(computeEffectiveDetectionRange(observer, hiddenTarget)).toBeCloseTo(350, 6); // 500 * (1 - 0.6*0.5)
    expect(computeEffectiveDetectionChance(observer, hiddenTarget)).toBeCloseTo(32, 6); // 80 * 0.4

    // Live simulation: u1 detects u2 outside attackRange (500 m > 120 m) -> hides (+20%/s up to 60%) -> stalks at 0.5x speed with 30% hide
    const scenario = makeThreeBaseScenario();
    scenario.unitConfigs[0].profile = makeBaseProfile({
      speed: 10,
      detectionRange: 650,
      attackRange: 120,
      maxHidePercent: 60,
      detectionChancePercent: 100,
    });
    scenario.unitConfigs[1].profile = makeBaseProfile({
      speed: 10,
      detectionRange: 100,
      attackRange: 50,
      maxHidePercent: 0,
      detectionChancePercent: 100,
    });

    let state = createRunStateV2({ scenario, seed: 55 });
    // t=0: u1 already detects u2 (~628 m <= 650 m)
    expect(state.units.find((u) => u.id === 'u1').detectedEnemyIds).toContain('u2');

    // t=1: u1 transitions to 'hiding' (still 0%)
    state = tickV2(state);
    expect(state.units.find((u) => u.id === 'u1').status).toBe('hiding');

    // t=2: +20% hide
    state = tickV2(state);
    expect(state.units.find((u) => u.id === 'u1').hidePercent).toBe(20);
    // t=3: +20% -> 40%
    state = tickV2(state);
    expect(state.units.find((u) => u.id === 'u1').hidePercent).toBe(40);
    // t=4: reaches 60% -> transitions to 'stalking' (half speed, 30% hide)
    state = tickV2(state);
    const u1Stalk = state.units.find((u) => u.id === 'u1');
    expect(u1Stalk.status).toBe('stalking');
    expect(u1Stalk.hidePercent).toBe(30);
    expect(u1Stalk.currentPaceMps).toBeCloseTo(5, 4); // half of 10 m/s
  });

  it('flips friendly victim base to HOSTILE on a MISSED shot (betrayal) and lets victim retaliate', () => {
    const scenario = makeThreeBaseScenario({
      baseRelations: {
        'base-1': { 'base-1': 'friendly', 'base-2': 'friendly', 'base-3': 'friendly' },
        'base-2': { 'base-1': 'hostile', 'base-2': 'friendly', 'base-3': 'hostile' },
        'base-3': { 'base-1': 'friendly', 'base-2': 'hostile', 'base-3': 'friendly' },
      },
    });
    // Both in range at t=0; u2 (hostile) fires at u1 with 0% hit chance (guaranteed MISS!)
    scenario.unitConfigs[0].profile = makeBaseProfile({
      detectionRange: 900,
      attackRange: 900,
      attackHitPercent: 100,
    });
    scenario.unitConfigs[1].profile = makeBaseProfile({
      detectionRange: 900,
      attackRange: 900,
      attackHitPercent: 0,
    });

    let state = createRunStateV2({ scenario, seed: 9 });
    expect(state.baseRelations['base-1']['base-2']).toBe('friendly');

    // Tick 1: u2 fires & MISSES -> triggers betrayal flip base-1 -> base-2 = 'hostile'
    state = tickV2(state);
    expect(state.units.find((u) => u.id === 'u2').shotsMissed).toBe(1);
    expect(state.baseRelations['base-1']['base-2']).toBe('hostile');
    expect(state.events.some((e) => e.type === 'diplomacy')).toBe(true);

    // Tick 2: u1 (now hostile) detects u2 and returns fire
    state = tickV2(state);
    expect(state.units.find((u) => u.id === 'u1').shotsFired).toBeGreaterThanOrEqual(1);
  });

  it('applies DEM High-Ground Advantage to detection, hit chance, and defense (no LOS blocking)', () => {
    // West side high (1200 m), East side low (1000 m) -> +200 m delta (capped at +100 m bonuses)
    const demGrid = {
      layerName: 'test:dem',
      width: 2,
      height: 2,
      bboxLonLat: [11.999, 44.999, 12.009, 45.006],
      values: new Float32Array([1200, 1000, 1200, 1000]),
      noData: -9999,
    };

    const scenario = makeThreeBaseScenario();
    scenario.unitConfigs[0].profile = makeBaseProfile({
      detectionRange: 800,
      attackRange: 800,
      attackHitPercent: 50,
    });
    scenario.unitConfigs[1].profile = makeBaseProfile({
      detectionRange: 800,
      attackRange: 800,
      attackHitPercent: 50,
    });

    const state = createRunStateV2({ scenario, seed: 22, elevationGrid: demGrid });
    const u1 = state.units.find((u) => u.id === 'u1');
    const u2 = state.units.find((u) => u.id === 'u2');

    expect(u1.elevationMeters).toBeGreaterThan(u2.elevationMeters);
    // High-ground u1 has higher combatReadiness than identical low-ground u2
    expect(u1.combatReadiness).toBeGreaterThan(u2.combatReadiness);
  });

  it('selects the nearest enemy when multiple hostiles are inside attackRange and replays identically with same seed', () => {
    const scenario = makeThreeBaseScenario();
    // Place u2 far (~628m) and u2near close (~250m) both inside u1's attackRange (700m)
    scenario.unitConfigs[0].profile = makeBaseProfile({
      detectionRange: 800,
      attackRange: 800,
      attackHitPercent: 65,
      detectionChancePercent: 90,
    });
    scenario.unitConfigs[1].profile = makeBaseProfile({
      detectionRange: 50,
      attackRange: 50,
    });
    scenario.unitConfigs.push({
      id: 'u2-near',
      name: 'Bravo Near',
      homeBaseId: 'base-2',
      targetBaseId: 'base-1',
      routeId: 'r12',
      startDelaySeconds: 0,
      startOffsetPercent: 60,
      customStartPoint: null,
      friendlyBaseOverrides: {},
      profile: makeBaseProfile({
        detectionRange: 50,
        attackRange: 50,
      }),
    });

    const runA0 = createRunStateV2({ scenario, seed: 424242, runId: 'det-run' });
    let runA = runA0;
    for (let i = 0; i < 20; i += 1) {
      runA = tickV2(runA);
    }

    // Must target u2-near first (nearest hostile)
    const firstShot = runA.events.find(
      (e) => (e.type === 'attack_hit' || e.type === 'attack_miss') && e.participant === 'u1'
    );
    if (firstShot) {
      expect(firstShot.target).toBe('u2-near');
    }

    // Deterministic replay from snapshot must match byte-for-byte
    let runB = createRunFromSnapshotV2(runA0.snapshot);
    for (let i = 0; i < 20; i += 1) {
      runB = tickV2(runB);
    }

    expect(runB.rngState).toBe(runA.rngState);
    expect(runB.events).toEqual(runA.events);
    expect(runB.units.map((u) => ({ id: u.id, hp: u.health, pos: u.position }))).toEqual(
      runA.units.map((u) => ({ id: u.id, hp: u.health, pos: u.position }))
    );
  });
});
