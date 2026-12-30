import { describe, expect, it } from 'vitest';
import {
  computeHighGroundBonuses,
  computeScenarioBbox,
  cropElevationGrid,
  sampleElevation,
} from '../src/engine/dem.js';

function makeSyntheticGrid() {
  // 2x2 north-to-south grid:
  // North-West (0,0) = 1000 m, North-East (1,0) = 1200 m
  // South-West (0,1) = 1000 m, South-East (1,1) = 1400 m
  return {
    layerName: 'test:dem',
    width: 2,
    height: 2,
    bboxLonLat: [10.0, 20.0, 11.0, 21.0],
    values: new Float32Array([1000, 1200, 1000, 1400]),
    noData: -9999,
  };
}

describe('DEM elevation sampling & High-Ground Advantage', () => {
  it('bilinearly interpolates corner and center elevations accurately', () => {
    const grid = makeSyntheticGrid();
    expect(sampleElevation(grid, [10.0, 21.0])).toBe(1000);
    expect(sampleElevation(grid, [11.0, 21.0])).toBe(1200);
    expect(sampleElevation(grid, [10.0, 20.0])).toBe(1000);
    expect(sampleElevation(grid, [11.0, 20.0])).toBe(1400);
    // Exact center: average of 1000, 1200, 1000, 1400 = 1150
    expect(sampleElevation(grid, [10.5, 20.5])).toBe(1150);
  });

  it('returns null when grid is missing, coordinate is out of bounds, or sample is noData', () => {
    const grid = makeSyntheticGrid();
    expect(sampleElevation(null, [10.5, 20.5])).toBeNull();
    expect(sampleElevation(grid, [9.5, 20.5])).toBeNull();
    expect(sampleElevation(grid, [10.5, 22.0])).toBeNull();

    const noDataGrid = {
      ...grid,
      values: new Float32Array([-9999, -9999, -9999, -9999]),
    };
    expect(sampleElevation(noDataGrid, [10.5, 20.5])).toBeNull();
  });

  it('scales High-Ground Advantage linearly and caps at +100 m delta', () => {
    expect(computeHighGroundBonuses(null, 1000)).toEqual({
      elevationDelta: 0,
      visionBonus: 0,
      hitBonusPoints: 0,
      defenseBonus: 0,
    });

    // Lower or equal ground -> 0 bonuses
    expect(computeHighGroundBonuses(1000, 1050)).toEqual({
      elevationDelta: -50,
      visionBonus: 0,
      hitBonusPoints: 0,
      defenseBonus: 0,
    });

    // +50 m advantage -> half max bonuses
    const half = computeHighGroundBonuses(1050, 1000);
    expect(half.elevationDelta).toBe(50);
    expect(half.visionBonus).toBeCloseTo(0.1, 6);
    expect(half.hitBonusPoints).toBeCloseTo(7.5, 6);
    expect(half.defenseBonus).toBeCloseTo(0.1, 6);

    // +250 m advantage -> capped cleanly at +100 m bonuses (+20%, +15 pts, +20%)
    const capped = computeHighGroundBonuses(1250, 1000);
    expect(capped.elevationDelta).toBe(250);
    expect(capped.visionBonus).toBeCloseTo(0.2, 6);
    expect(capped.hitBonusPoints).toBeCloseTo(15, 6);
    expect(capped.defenseBonus).toBeCloseTo(0.2, 6);
  });

  it('crops an ElevationGrid in memory without mutating the source and preserves sampled heights', () => {
    // 4x4 synthetic grid covering lon [10, 13], lat [20, 23]
    const values = new Float32Array([
      1000, 1100, 1200, 1300, // lat 23 (north)
      1400, 1500, 1600, 1700, // lat 22
      1800, 1900, 2000, 2100, // lat 21
      2200, 2300, 2400, 2500, // lat 20 (south)
    ]);
    const bigGrid = {
      layerName: 'global:dem',
      width: 4,
      height: 4,
      bboxLonLat: [10, 20, 13, 23],
      values,
      noData: -9999,
      minElev: 1000,
      maxElev: 2500,
    };

    const cropped = cropElevationGrid(bigGrid, [11, 21, 12, 22]);
    expect(cropped.width).toBe(2);
    expect(cropped.height).toBe(2);
    expect(cropped.bboxLonLat).toEqual([11, 21, 12, 22]);
    expect(Array.from(cropped.values)).toEqual([1500, 1600, 1900, 2000]);
    expect(cropped.minElev).toBe(1500);
    expect(cropped.maxElev).toBe(2000);
    expect(sampleElevation(cropped, [11.5, 21.5])).toBe(
      sampleElevation(bigGrid, [11.5, 21.5])
    );

    // Non-overlapping box or invalid inputs return null
    expect(cropElevationGrid(bigGrid, [50, 50, 51, 51])).toBeNull();
    expect(cropElevationGrid(null, [11, 21, 12, 22])).toBeNull();
    // Original grid unchanged
    expect(bigGrid.width).toBe(4);
    expect(bigGrid.values.length).toBe(16);
  });

  it('computes a padded scenario bounding box from bases, routes, and custom starts', () => {
    expect(computeScenarioBbox({})).toBeNull();

    const bbox = computeScenarioBbox(
      {
        bases: [
          { coordinates: [10.7, 21.0] },
          { coordinates: [10.9, 21.2] },
        ],
        routes: [{ coordinates: [[10.7, 21.0], [10.8, 21.15], [10.9, 21.2]] }],
        unitConfigs: [{ customStartPoint: [10.65, 21.05] }],
      },
      1000
    );

    expect(bbox).toHaveLength(4);
    expect(bbox[0]).toBeLessThan(10.65); // padded west
    expect(bbox[1]).toBeLessThan(21.0);  // padded south
    expect(bbox[2]).toBeGreaterThan(10.9); // padded east
    expect(bbox[3]).toBeGreaterThan(21.2); // padded north
  });
});
