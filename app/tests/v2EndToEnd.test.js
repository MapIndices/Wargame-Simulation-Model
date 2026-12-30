import { describe, it, expect } from 'vitest';
import {
  createBlankScenario,
  addBase,
  moveBase,
  addRoute,
  addUnit,
  setUnitCustomStartPoint,
  setBaseRelation,
} from '../src/engine/scenarioEditor.js';
import { validateScenarioV2 } from '../src/engine/validation.js';
import {
  createRunStateV2,
  createRunFromSnapshotV2,
  tickV2,
} from '../src/engine/simulationV2.js';
import { parseUncompressedGeoTiff } from '../src/services/demLoader.js';
import { sampleElevation } from '../src/engine/dem.js';

function buildHighGroundGeoTiff({
  width = 4,
  height = 4,
  west = -0.02,
  south = -0.02,
  east = 0.02,
  north = 0.02,
  elevFn,
}) {
  const bytesPerSample = 4;
  const pixels = new Float32Array(width * height);
  for (let row = 0; row < height; row += 1) {
    const lat = north - (row / (height - 1)) * (north - south);
    for (let col = 0; col < width; col += 1) {
      const lon = west + (col / (width - 1)) * (east - west);
      pixels[row * width + col] = elevFn(lon, lat);
    }
  }

  const stripBuf = new ArrayBuffer(width * height * bytesPerSample);
  const sView = new DataView(stripBuf);
  for (let i = 0; i < pixels.length; i += 1) {
    sView.setFloat32(i * 4, pixels[i], true);
  }
  const stripBytes = new Uint8Array(stripBuf);

  const scaleX = (east - west) / width;
  const scaleY = (north - south) / height;
  const entries = [
    { tag: 256, type: 4, values: [width] },
    { tag: 257, type: 4, values: [height] },
    { tag: 258, type: 3, values: [32] },
    { tag: 259, type: 3, values: [1] },
    { tag: 273, type: 4, values: [0] }, // updated below
    { tag: 277, type: 3, values: [1] },
    { tag: 278, type: 4, values: [height] },
    { tag: 279, type: 4, values: [stripBytes.byteLength] },
    { tag: 339, type: 3, values: [3] }, // Float
    { tag: 33550, type: 12, values: [scaleX, scaleY, 0] },
    { tag: 33922, type: 12, values: [0, 0, 0, west, north, 0] },
    { tag: 42113, type: 2, text: '-9999\0' },
  ];

  const typeSize = (t) => ({ 2: 1, 3: 2, 4: 4, 12: 8 })[t];
  const ifdOffset = 8;
  const ifdSize = 2 + entries.length * 12 + 4;
  let extraOffset = ifdOffset + ifdSize;
  const extraOffsets = new Map();

  for (const e of entries) {
    const byteLen = e.type === 2 ? e.text.length : e.values.length * typeSize(e.type);
    if (byteLen > 4) {
      extraOffsets.set(e.tag, extraOffset);
      extraOffset += byteLen + (byteLen % 2);
    }
  }

  const stripOffset = extraOffset;
  entries.find((e) => e.tag === 273).values[0] = stripOffset;

  const out = new ArrayBuffer(stripOffset + stripBytes.byteLength);
  const view = new DataView(out);
  const bytes = new Uint8Array(out);

  view.setUint16(0, 0x4949, false);
  view.setUint16(2, 42, true);
  view.setUint32(4, ifdOffset, true);
  view.setUint16(ifdOffset, entries.length, true);

  entries.forEach((e, idx) => {
    const off = ifdOffset + 2 + idx * 12;
    const count = e.type === 2 ? e.text.length : e.values.length;
    const byteLen = count * typeSize(e.type);
    view.setUint16(off, e.tag, true);
    view.setUint16(off + 2, e.type, true);
    view.setUint32(off + 4, count, true);
    const writePos = byteLen <= 4 ? off + 8 : extraOffsets.get(e.tag);
    if (byteLen > 4) view.setUint32(off + 8, writePos, true);
    if (e.type === 2) {
      for (let i = 0; i < e.text.length; i += 1) {
        view.setUint8(writePos + i, e.text.charCodeAt(i));
      }
    } else if (e.type === 3) {
      e.values.forEach((v, i) => view.setUint16(writePos + i * 2, v, true));
    } else if (e.type === 4) {
      e.values.forEach((v, i) => view.setUint32(writePos + i * 4, v, true));
    } else if (e.type === 12) {
      e.values.forEach((v, i) => view.setFloat64(writePos + i * 8, v, true));
    }
  });

  view.setUint32(ifdOffset + 2 + entries.length * 12, 0, true);
  bytes.set(stripBytes, stripOffset);
  return out;
}

describe('V2 End-to-End Integration', () => {
  it('runs full editor -> GeoTIFF DEM -> hide/stalk -> betrayal -> exact seeded replay pipeline', () => {
    // 1. Decode synthetic high-ground Float32 DEM GeoTIFF (higher on the west ridge)
    const demBuf = buildHighGroundGeoTiff({
      west: -0.01,
      south: -0.01,
      east: 0.01,
      north: 0.01,
      elevFn: (lon) => (lon < 0 ? 1800 : 1200),
    });
    const demGrid = parseUncompressedGeoTiff(demBuf, { layerName: 'test:ridge_dem' });
    expect(demGrid.minElev).toBe(1200);
    expect(demGrid.maxElev).toBe(1800);
    expect(sampleElevation(demGrid, [-0.005, 0])).toBeGreaterThan(
      sampleElevation(demGrid, [0.005, 0])
    );

    // 2. Build a 3-base scenario using pure scenarioEditor operations
    let sc = createBlankScenario({
      visualLayerName: 'test:map',
      demLayerName: 'test:ridge_dem',
    });
    sc = addBase(sc, { coordinates: [-0.006, 0], name: 'West Ridge' }).scenario;
    sc = addBase(sc, { coordinates: [0.002, 0], name: 'Valley Post' }).scenario;
    sc = addBase(sc, { coordinates: [0.002, 0.006], name: 'North Watch' }).scenario;

    // Move Base 1 and confirm route snapping
    sc = addRoute(sc, {
      fromBaseId: 'base-1',
      toBaseId: 'base-2',
      terrain: 'ridge',
      oneWay: false,
    }).scenario;
    sc = addRoute(sc, {
      fromBaseId: 'base-2',
      toBaseId: 'base-3',
      terrain: 'flat',
      oneWay: true,
    }).scenario;
    sc = moveBase(sc, 'base-1', [-0.005, 0]);
    expect(sc.routes[0].coordinates[0]).toEqual([-0.005, 0]);

    // Asymmetric diplomacy: Base 1 is hostile to Base 2, but Base 2 starts friendly to Base 1
    sc = setBaseRelation(sc, 'base-1', 'base-2', 'hostile');
    sc = setBaseRelation(sc, 'base-2', 'base-1', 'friendly');

    // Add 3 units: two fighters on route-1 starting ~583 m apart (inside detectRange, outside attackRange)
    let u1 = addUnit(sc, {
      homeBaseId: 'base-1',
      targetBaseId: 'base-2',
      routeId: 'route-1',
      name: 'Alpha Sniper',
      preset: 'scout',
      startDelaySeconds: 0,
      startOffsetPercent: 10,
    });
    sc = u1.scenario;
    sc = {
      ...sc,
      unitConfigs: sc.unitConfigs.map((u) =>
        u.id === 'unit-1'
          ? {
              ...u,
              profile: {
                ...u.profile,
                speed: 4,
                detectionRange: 650,
                attackRange: 250,
                detectionChancePercent: 100,
                attackHitPercent: 100,
                maxHidePercent: 60,
              },
            }
          : u
      ),
    };

    let u2 = addUnit(sc, {
      homeBaseId: 'base-2',
      targetBaseId: 'base-1',
      routeId: 'route-1',
      name: 'Valley Guard',
      preset: 'infantry',
      startDelaySeconds: 2,
      startOffsetPercent: 15,
    });
    sc = u2.scenario;
    sc = {
      ...sc,
      unitConfigs: sc.unitConfigs.map((u) =>
        u.id === 'unit-2'
          ? {
              ...u,
              profile: {
                ...u.profile,
                speed: 3,
                detectionRange: 500,
                attackRange: 200,
                detectionChancePercent: 100,
                attackHitPercent: 80,
                maxHidePercent: 40,
              },
            }
          : u
      ),
    };

    let u3 = addUnit(sc, {
      homeBaseId: 'base-2',
      targetBaseId: 'base-3',
      routeId: 'route-2',
      name: 'North Runner',
      preset: 'scout',
      startDelaySeconds: 1,
    });
    sc = u3.scenario;
    sc = setUnitCustomStartPoint(sc, 'unit-3', [0.003, 0.002]);

    const val = validateScenarioV2(sc, 'wargame');
    expect(val.valid).toBe(true);

    // 3. Run initial state (t = 0) & verify elevation + t=0 visibility/spotting
    const state0 = createRunStateV2({
      scenario: sc,
      mode: 'wargame',
      seed: 90210,
      elevationGrid: demGrid,
      runId: 'e2e-1',
    });

    const alpha0 = state0.units.find((u) => u.id === 'unit-1');
    const guard0 = state0.units.find((u) => u.id === 'unit-2');
    expect(alpha0.elevationMeters).toBeGreaterThan(guard0.elevationMeters);
    expect(alpha0.detectedEnemyIds).toContain('unit-2'); // t=0 detection

    // 4. Advance ticks and verify hiding -> stalking -> betrayal flip
    let state = state0;
    let sawHiding = false;
    let sawStalking = false;
    let sawBetrayal = false;

    for (let i = 0; i < 180; i += 1) {
      state = tickV2(state, demGrid);
      const a = state.units.find((u) => u.id === 'unit-1');
      if (a.status === 'hiding') sawHiding = true;
      if (a.status === 'stalking') sawStalking = true;
      if (state.events.some((ev) => ev.category === 'diplomacy')) {
        sawBetrayal = true;
        expect(state.baseRelations['base-2']['base-1']).toBe('hostile');
      }
      if (state.completed) break;
    }

    expect(sawHiding).toBe(true);
    expect(sawStalking).toBe(true);
    expect(sawBetrayal).toBe(true);

    // 5. Verify exact deterministic replay via snapshot (diplomacy restored to friendly at t=0)
    let replay = createRunFromSnapshotV2(state.snapshot, demGrid);
    expect(replay.baseRelations['base-2']['base-1']).toBe('friendly');
    for (let i = 0; i < state.tick; i += 1) {
      replay = tickV2(replay, demGrid);
    }

    expect(replay.rngState).toBe(state.rngState);
    expect(replay.baseRelations).toEqual(state.baseRelations);
    expect(replay.units.map((u) => ({ id: u.id, hp: u.health, status: u.status, shots: u.shotsFired }))).toEqual(
      state.units.map((u) => ({ id: u.id, hp: u.health, status: u.status, shots: u.shotsFired }))
    );
    expect(replay.events.length).toBe(state.events.length);
  });
});
