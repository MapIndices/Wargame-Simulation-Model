import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  BASE_COLOR_PALETTE,
  createBlankScenario,
  addBase,
  moveBase,
  updateBase,
  getBaseDependencies,
  deleteBase,
  addRoute,
  updateRoute,
  deleteRoute,
  addUnit,
  setUnitCustomStartPoint,
  setBaseRelation,
  setUnitFriendlyOverride,
  resolveUnitPreviewPosition,
  simplifyFreehandPoints,
  buildYosemiteSampleScenario,
} from '../src/engine/scenarioEditor.js';
import { validateScenarioV2 } from '../src/engine/validation.js';
import { createRunStateV2, tickV2 } from '../src/engine/simulationV2.js';

const yosemiteGeoJson = JSON.parse(
  readFileSync(new URL('../src/data/yosemite-routes.geojson', import.meta.url), 'utf-8')
);

describe('scenarioEditor', () => {
  it('creates blank scenario and adds bases with sequential IDs, palette colors, and self-friendly diplomacy', () => {
    let sc = createBlankScenario({ visualLayerName: 'ops:map', demLayerName: 'ops:dem' });
    expect(sc.bases).toHaveLength(0);
    expect(sc.routes).toHaveLength(0);
    expect(sc.unitConfigs).toHaveLength(0);

    const a = addBase(sc, { coordinates: [10.1, 20.5] });
    sc = a.scenario;
    const b = addBase(sc, { coordinates: [10.2, 20.6], name: 'Bravo' });
    sc = b.scenario;

    expect(a.base.id).toBe('base-1');
    expect(a.base.name).toBe('Base 1');
    expect(a.base.color).toBe(BASE_COLOR_PALETTE[0]);
    expect(b.base.id).toBe('base-2');
    expect(b.base.name).toBe('Bravo');
    expect(b.base.color).toBe(BASE_COLOR_PALETTE[1]);
    expect(sc.baseRelations['base-1']['base-1']).toBe('friendly');
    expect(sc.baseRelations['base-1']['base-2']).toBe('hostile');
    expect(sc.baseRelations['base-2']['base-1']).toBe('hostile');

    sc = updateBase(sc, 'base-1', { name: 'Alpha', color: '#34c759' });
    expect(sc.bases[0].name).toBe('Alpha');
    expect(sc.bases[0].color).toBe('#34c759');
  });

  it('snaps connected route endpoints when moving a base without modifying waypoints or unrelated routes', () => {
    let sc = createBlankScenario();
    sc = addBase(sc, { coordinates: [10, 10] }).scenario;
    sc = addBase(sc, { coordinates: [10.1, 10.1] }).scenario;
    sc = addBase(sc, { coordinates: [10.2, 10.0] }).scenario;

    sc = addRoute(sc, {
      fromBaseId: 'base-1',
      toBaseId: 'base-2',
      waypoints: [[10.05, 10.07]],
    }).scenario;
    sc = addRoute(sc, {
      fromBaseId: 'base-2',
      toBaseId: 'base-3',
    }).scenario;

    sc = moveBase(sc, 'base-1', [10.01, 10.02]);
    expect(sc.routes[0].coordinates[0]).toEqual([10.01, 10.02]);
    expect(sc.routes[0].coordinates[1]).toEqual([10.05, 10.07]);
    expect(sc.routes[0].coordinates[2]).toEqual([10.1, 10.1]);
    expect(sc.routes[1].coordinates).toEqual([
      [10.1, 10.1],
      [10.2, 10.0],
    ]);
  });

  it('prunes dependent routes, units, matrix rows/cols, and stale overrides when deleting a base', () => {
    let sc = createBlankScenario();
    sc = addBase(sc, { coordinates: [0, 0] }).scenario;
    sc = addBase(sc, { coordinates: [0.02, 0] }).scenario;
    sc = addBase(sc, { coordinates: [0.04, 0] }).scenario;

    sc = addRoute(sc, { fromBaseId: 'base-1', toBaseId: 'base-2' }).scenario;
    sc = addRoute(sc, { fromBaseId: 'base-2', toBaseId: 'base-3' }).scenario;

    sc = addUnit(sc, { homeBaseId: 'base-1', targetBaseId: 'base-2', routeId: 'route-1' }).scenario;
    sc = addUnit(sc, { homeBaseId: 'base-2', targetBaseId: 'base-3', routeId: 'route-2' }).scenario;
    sc = setUnitFriendlyOverride(sc, 'unit-2', 'base-1', 'friendly');

    const deps = getBaseDependencies(sc, 'base-1');
    expect(deps.routeIds).toEqual(['route-1']);
    expect(deps.unitIds).toEqual(['unit-1']);

    sc = deleteBase(sc, 'base-1');
    expect(sc.bases.map((b) => b.id)).toEqual(['base-2', 'base-3']);
    expect(sc.routes.map((r) => r.id)).toEqual(['route-2']);
    expect(sc.unitConfigs.map((u) => u.id)).toEqual(['unit-2']);
    expect(sc.baseRelations['base-1']).toBeUndefined();
    expect(sc.baseRelations['base-2']['base-1']).toBeUndefined();
    expect(sc.unitConfigs[0].friendlyBaseOverrides['base-1']).toBeUndefined();

    expect(validateScenarioV2(sc, 'wargame').valid).toBe(true);
  });

  it('enforces route validation, dedupes coincident points, supports oneWay, and resets deleted route assignments', () => {
    let sc = createBlankScenario();
    sc = addBase(sc, { coordinates: [1, 1] }).scenario;
    sc = addBase(sc, { coordinates: [1.05, 1.05] }).scenario;

    expect(() =>
      addRoute(sc, { fromBaseId: 'base-1', toBaseId: 'base-1' })
    ).toThrow();

    const rRes = addRoute(sc, {
      fromBaseId: 'base-1',
      toBaseId: 'base-2',
      waypoints: [
        [1, 1],
        [1.02, 1.03],
        [1.02, 1.03],
        [1.05, 1.05],
      ],
      terrain: 'ridge',
      oneWay: true,
    });
    sc = rRes.scenario;
    expect(rRes.route.coordinates).toEqual([
      [1, 1],
      [1.02, 1.03],
      [1.05, 1.05],
    ]);
    expect(rRes.route.oneWay).toBe(true);

    sc = updateRoute(sc, 'route-1', { terrain: 'valley', oneWay: false });
    expect(sc.routes[0].terrain).toBe('valley');
    expect(sc.routes[0].oneWay).toBe(false);

    sc = addUnit(sc, {
      homeBaseId: 'base-1',
      targetBaseId: 'base-2',
      routeId: 'route-1',
    }).scenario;
    sc = deleteRoute(sc, 'route-1');
    expect(sc.unitConfigs[0].routeId).toBe('random');
  });

  it('handles custom start points, preview resolution, asymmetric base relations, and per-unit overrides', () => {
    let sc = createBlankScenario();
    sc = addBase(sc, { coordinates: [0, 0] }).scenario;
    sc = addBase(sc, { coordinates: [0.02, 0] }).scenario;
    sc = addRoute(sc, { fromBaseId: 'base-1', toBaseId: 'base-2' }).scenario;
    sc = addUnit(sc, {
      homeBaseId: 'base-1',
      targetBaseId: 'base-2',
      routeId: 'route-1',
      startOffsetPercent: 50,
    }).scenario;

    const midPreview = resolveUnitPreviewPosition(sc.unitConfigs[0], sc);
    expect(midPreview.approachLine).toBeNull();
    expect(midPreview.position[0]).toBeCloseTo(0.01, 4);

    sc = setUnitCustomStartPoint(sc, 'unit-1', [0.01, 0.005]);
    expect(sc.unitConfigs[0].startOffsetPercent).toBe(0);
    const offRoutePreview = resolveUnitPreviewPosition(sc.unitConfigs[0], sc);
    expect(offRoutePreview.position).toEqual([0.01, 0.005]);
    expect(offRoutePreview.approachLine).toHaveLength(2);
    expect(offRoutePreview.approachLine[1][0]).toBeCloseTo(0.01, 4);
    expect(offRoutePreview.approachLine[1][1]).toBeCloseTo(0, 4);

    sc = setBaseRelation(sc, 'base-1', 'base-2', 'friendly');
    expect(sc.baseRelations['base-1']['base-2']).toBe('friendly');
    expect(sc.baseRelations['base-2']['base-1']).toBe('hostile');
    sc = setBaseRelation(sc, 'base-1', 'base-1', 'hostile');
    expect(sc.baseRelations['base-1']['base-1']).toBe('friendly');

    sc = setUnitFriendlyOverride(sc, 'unit-1', 'base-2', 'hostile');
    expect(sc.unitConfigs[0].friendlyBaseOverrides['base-2']).toBe('hostile');
    sc = setUnitFriendlyOverride(sc, 'unit-1', 'base-2', null);
    expect(sc.unitConfigs[0].friendlyBaseOverrides['base-2']).toBeUndefined();
  });

  it('simplifies dense freehand strokes while preserving endpoints and curved routes', () => {
    expect(simplifyFreehandPoints([], 20)).toEqual([]);

    // Points roughly ~11 m apart vertically -> spacing 25 m should skip intermediates but keep end
    const dense = [
      [0, 0],
      [0, 0.0001],
      [0, 0.0002],
      [0, 0.0003],
      [0.0003, 0.00035],
    ];
    const simplified = simplifyFreehandPoints(dense, 25);
    expect(simplified[0]).toEqual(dense[0]);
    expect(simplified[simplified.length - 1]).toEqual(dense[dense.length - 1]);
    expect(simplified.length).toBeGreaterThanOrEqual(2);
    expect(simplified.length).toBeLessThan(dense.length);

    let sc = createBlankScenario();
    sc = addBase(sc, { coordinates: [0, 0] }).scenario;
    sc = addBase(sc, { coordinates: [0.01, 0] }).scenario;
    const curved = addRoute(sc, {
      fromBaseId: 'base-1',
      toBaseId: 'base-2',
      waypoints: [
        [0.0025, 0.002],
        [0.005, 0.003],
        [0.0075, 0.0015],
      ],
      terrain: 'slope',
    });
    expect(curved.route.coordinates).toHaveLength(5);
    expect(curved.route.coordinates[0]).toEqual([0, 0]);
    expect(curved.route.coordinates[4]).toEqual([0.01, 0]);
  });

  it('builds a valid Yosemite sample scenario that runs cleanly in simulationV2', () => {
    const sample = buildYosemiteSampleScenario(yosemiteGeoJson);
    expect(sample.bases).toHaveLength(2);
    expect(sample.routes).toHaveLength(5);
    expect(sample.unitConfigs).toHaveLength(2);
    expect(validateScenarioV2(sample, 'wargame').valid).toBe(true);

    const state0 = createRunStateV2({ scenario: sample, mode: 'wargame', seed: 42 });
    expect(state0.units).toHaveLength(2);
    const state1 = tickV2(state0, null);
    expect(state1.tick).toBe(1);
    expect(state1.units.some((u) => u.distanceMeters > 0)).toBe(true);
  });
});
