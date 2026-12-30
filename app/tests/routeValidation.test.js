import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  EXPECTED_ENDPOINTS,
  EXPECTED_ROUTE_IDS,
  validateRouteDataset,
} from '../src/engine/validation.js';
import {
  cloneAndReverseCoords,
  computeCumulativeDistances,
  haversineMeters,
  interpolateAtDistance,
} from '../src/engine/geometry.js';

const here = dirname(fileURLToPath(import.meta.url));
const geojsonPath = resolve(here, '../src/data/yosemite-routes.geojson');
const yosemiteGeoJson = JSON.parse(readFileSync(geojsonPath, 'utf8'));

describe('Yosemite Valley GeoJSON & route validation', () => {
  it('validates the bundled yosemite-routes.geojson with 2 endpoints and 5 unique routes', () => {
    const result = validateRouteDataset(yosemiteGeoJson);
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.routes.map((r) => r.id)).toEqual(EXPECTED_ROUTE_IDS);

    expect(result.endpoints.A.coordinates).toEqual(EXPECTED_ENDPOINTS.A.coordinates);
    expect(result.endpoints.B.coordinates).toEqual(EXPECTED_ENDPOINTS.B.coordinates);

    // Every route spans Yosemite Valley (~3.5 km to 7.5 km ground meters).
    for (const route of result.routes) {
      expect(route.lengthMeters).toBeGreaterThan(3500);
      expect(route.lengthMeters).toBeLessThan(7500);
    }

    const terrainsById = Object.fromEntries(result.routes.map((r) => [r.id, r.terrain]));
    expect(terrainsById).toEqual({
      'north-ridge': 'ridge',
      'north-slope': 'slope',
      'valley-floor': 'valley',
      'south-slope': 'slope',
      'south-ridge': 'ridge',
    });
  });

  it('clones and reverses route coordinates without mutating the source array', () => {
    const original = [
      [-119.59685, 37.74584],
      [-119.5754, 37.7404],
      [-119.5587, 37.7317],
    ];
    const snapshot = JSON.stringify(original);
    const reversed = cloneAndReverseCoords(original);

    expect(JSON.stringify(original)).toBe(snapshot);
    expect(reversed[0]).toEqual(original[2]);
    expect(reversed[2]).toEqual(original[0]);

    // Mutating reversed must not affect original.
    reversed[0][0] = 0;
    expect(original[2][0]).toBe(-119.5587);
  });

  it('computes ground meters and clamps interpolation to exact endpoints', () => {
    const coords = [
      [-119.59685, 37.74584],
      [-119.5587, 37.7317],
    ];
    const straightMeters = haversineMeters(coords[0], coords[1]);
    expect(straightMeters).toBeGreaterThan(3600);
    expect(straightMeters).toBeLessThan(3800);

    const { cumulative, totalLength } = computeCumulativeDistances(coords);
    expect(totalLength).toBeCloseTo(straightMeters, 6);
    expect(interpolateAtDistance(coords, cumulative, -10)).toEqual(coords[0]);
    expect(interpolateAtDistance(coords, cumulative, totalLength + 500)).toEqual(coords[1]);

    const mid = interpolateAtDistance(coords, cumulative, totalLength / 2);
    expect(mid[0]).toBeCloseTo((coords[0][0] + coords[1][0]) / 2, 6);
    expect(mid[1]).toBeCloseTo((coords[0][1] + coords[1][1]) / 2, 6);
  });

  it('rejects damaged GeoJSON with clear error messages', () => {
    expect(validateRouteDataset(null).valid).toBe(false);
    expect(validateRouteDataset({ type: 'Point' }).valid).toBe(false);

    // Clone and corrupt endpoint of north-ridge + drop south-ridge.
    const damaged = structuredClone(yosemiteGeoJson);
    damaged.features = damaged.features.filter((f) => f.id !== 'south-ridge');
    const northRidge = damaged.features.find((f) => f.id === 'north-ridge');
    northRidge.geometry.coordinates[northRidge.geometry.coordinates.length - 1] = [-119.5, 37.7];

    const res = validateRouteDataset(damaged);
    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => e.includes('south-ridge'))).toBe(true);
    expect(res.errors.some((e) => e.includes('does not end at Endpoint B'))).toBe(true);
  });

  it('rejects duplicate route IDs and invalid terrain tags', () => {
    const dup = structuredClone(yosemiteGeoJson);
    const northSlope = dup.features.find((f) => f.id === 'north-slope');
    northSlope.id = 'north-ridge';
    northSlope.properties.id = 'north-ridge';

    const valley = dup.features.find((f) => f.id === 'valley-floor');
    valley.properties.terrain = 'desert';

    const res = validateRouteDataset(dup);
    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => e.includes('Duplicate route ID'))).toBe(true);
    expect(res.errors.some((e) => e.includes('invalid terrain'))).toBe(true);
  });
});
