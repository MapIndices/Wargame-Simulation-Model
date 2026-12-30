// Pure JavaScript DEM elevation sampling & High-Ground Advantage math.
// Strictly NO Line-of-Sight blocking and NO per-segment slope movement modifiers.
// Zero React, DOM, or OpenLayers imports.

function isValidValue(val, noData) {
  if (!Number.isFinite(val)) return false;
  if (noData !== null && noData !== undefined && Number.isFinite(noData)) {
    if (Math.abs(val - noData) <= 1e-4) return false;
  }
  return true;
}

/**
 * Bilinearly samples elevation (meters) from a row-major north-to-south ElevationGrid.
 * Returns null if grid is missing, coordinate is out of bounds, or sample is noData.
 */
export function sampleElevation(grid, coord) {
  if (
    !grid ||
    !grid.values ||
    !Array.isArray(grid.bboxLonLat) ||
    grid.bboxLonLat.length < 4 ||
    !Number.isInteger(grid.width) ||
    !Number.isInteger(grid.height) ||
    grid.width < 1 ||
    grid.height < 1 ||
    !Array.isArray(coord) ||
    coord.length < 2
  ) {
    return null;
  }

  const [west, south, east, north] = grid.bboxLonLat;
  const [lon, lat] = coord;

  if (
    !Number.isFinite(lon) ||
    !Number.isFinite(lat) ||
    east <= west ||
    north <= south ||
    lon < west ||
    lon > east ||
    lat < south ||
    lat > north
  ) {
    return null;
  }

  const { width, height, values, noData } = grid;
  const gx = width === 1 ? 0 : ((lon - west) / (east - west)) * (width - 1);
  const gy = height === 1 ? 0 : ((north - lat) / (north - south)) * (height - 1);

  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);

  const fx = gx - x0;
  const fy = gy - y0;

  const v00 = values[y0 * width + x0];
  const v10 = values[y0 * width + x1];
  const v01 = values[y1 * width + x0];
  const v11 = values[y1 * width + x1];

  const corners = [
    { val: v00, w: (1 - fx) * (1 - fy) },
    { val: v10, w: fx * (1 - fy) },
    { val: v01, w: (1 - fx) * fy },
    { val: v11, w: fx * fy },
  ];

  let weightedSum = 0;
  let totalWeight = 0;

  for (const c of corners) {
    if (isValidValue(c.val, noData) && c.w > 0) {
      weightedSum += c.val * c.w;
      totalWeight += c.w;
    }
  }

  if (totalWeight <= 0) {
    // Fallback to nearest valid corner when gx/gy sits exactly on a pixel whose weight=0 neighbors are noData
    for (const c of corners) {
      if (isValidValue(c.val, noData)) {
        return Math.round(c.val * 10) / 10;
      }
    }
    return null;
  }

  return Math.round((weightedSum / totalWeight) * 10) / 10;
}

/**
 * Computes High-Ground Advantage bonuses for a unit at elevSelf relative to a target at elevOther.
 * Scales linearly from 0 m to +100 m delta and caps cleanly at +100 m.
 */
export function computeHighGroundBonuses(elevSelf, elevOther) {
  if (!Number.isFinite(elevSelf) || !Number.isFinite(elevOther)) {
    return { elevationDelta: 0, visionBonus: 0, hitBonusPoints: 0, defenseBonus: 0 };
  }

  const delta = Math.round((elevSelf - elevOther) * 10) / 10;
  if (delta <= 0) {
    return { elevationDelta: delta, visionBonus: 0, hitBonusPoints: 0, defenseBonus: 0 };
  }

  const factor = Math.min(1, delta / 100);
  return {
    elevationDelta: delta,
    visionBonus: factor * 0.2,
    hitBonusPoints: factor * 15,
    defenseBonus: factor * 0.2,
  };
}

/**
 * Crops an already-loaded ElevationGrid in memory to a smaller [west, south, east, north] box.
 * Preserves exact pixel alignment with sampleElevation() and never mutates the input grid.
 * Returns null if the grid or crop box is invalid or they do not overlap.
 */
export function cropElevationGrid(grid, cropBboxLonLat) {
  if (
    !grid ||
    !grid.values ||
    !Array.isArray(grid.bboxLonLat) ||
    grid.bboxLonLat.length < 4 ||
    !Number.isInteger(grid.width) ||
    !Number.isInteger(grid.height) ||
    grid.width < 1 ||
    grid.height < 1 ||
    !Array.isArray(cropBboxLonLat) ||
    cropBboxLonLat.length < 4
  ) {
    return null;
  }

  const [west, south, east, north] = grid.bboxLonLat;
  const [cWest, cSouth, cEast, cNorth] = cropBboxLonLat;

  if (
    ![west, south, east, north, cWest, cSouth, cEast, cNorth].every(Number.isFinite) ||
    east <= west ||
    north <= south ||
    cEast <= cWest ||
    cNorth <= cSouth
  ) {
    return null;
  }

  const iWest = Math.max(west, cWest);
  const iSouth = Math.max(south, cSouth);
  const iEast = Math.min(east, cEast);
  const iNorth = Math.min(north, cNorth);

  if (iEast <= iWest || iNorth <= iSouth) {
    return null;
  }

  const { width, height, values, noData } = grid;
  const x0 =
    width === 1 ? 0 : Math.max(0, Math.floor(((iWest - west) / (east - west)) * (width - 1)));
  const x1 =
    width === 1
      ? 0
      : Math.min(width - 1, Math.ceil(((iEast - west) / (east - west)) * (width - 1)));
  const y0 =
    height === 1 ? 0 : Math.max(0, Math.floor(((north - iNorth) / (north - south)) * (height - 1)));
  const y1 =
    height === 1
      ? 0
      : Math.min(height - 1, Math.ceil(((north - iSouth) / (north - south)) * (height - 1)));

  const outWidth = x1 - x0 + 1;
  const outHeight = y1 - y0 + 1;
  const outValues = new Float32Array(outWidth * outHeight);

  let minElev = Infinity;
  let maxElev = -Infinity;

  for (let row = 0; row < outHeight; row += 1) {
    const srcRowBase = (y0 + row) * width;
    const dstRowBase = row * outWidth;
    for (let col = 0; col < outWidth; col += 1) {
      const val = values[srcRowBase + x0 + col];
      outValues[dstRowBase + col] = val;
      if (isValidValue(val, noData)) {
        if (val < minElev) minElev = val;
        if (val > maxElev) maxElev = val;
      }
    }
  }

  const croppedWest = width === 1 ? west : west + (x0 / (width - 1)) * (east - west);
  const croppedEast = width === 1 ? east : west + (x1 / (width - 1)) * (east - west);
  const croppedNorth = height === 1 ? north : north - (y0 / (height - 1)) * (north - south);
  const croppedSouth = height === 1 ? south : north - (y1 / (height - 1)) * (north - south);

  return {
    ...grid,
    width: outWidth,
    height: outHeight,
    bboxLonLat: [croppedWest, croppedSouth, croppedEast, croppedNorth],
    values: outValues,
    minElev: minElev === Infinity ? null : Math.round(minElev * 10) / 10,
    maxElev: maxElev === -Infinity ? null : Math.round(maxElev * 10) / 10,
  };
}

/**
 * Computes a padded [west, south, east, north] bounding box around all bases,
 * route vertices, and custom unit start points in a scenario.
 * Returns null if the scenario has no valid coordinates.
 */
export function computeScenarioBbox(scenario, paddingMeters = 2000) {
  if (!scenario || typeof scenario !== 'object') return null;

  let minLon = Infinity;
  let maxLon = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;

  const include = (coord) => {
    if (!Array.isArray(coord) || coord.length < 2) return;
    const [lon, lat] = coord;
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) return;
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  };

  for (const base of scenario.bases || []) {
    include(base?.coordinates);
  }
  for (const route of scenario.routes || []) {
    for (const pt of route?.coordinates || []) {
      include(pt);
    }
  }
  for (const unit of scenario.unitConfigs || []) {
    include(unit?.customStartPoint);
  }

  if (minLon === Infinity) return null;

  const padM = Math.max(0, Number(paddingMeters) || 0);
  const midLatRad = (((minLat + maxLat) / 2) * Math.PI) / 180;
  const latPad = padM / 111320;
  const lonPad = padM / (111320 * Math.max(0.1, Math.cos(midLatRad)));

  return [
    Math.max(-180, minLon - lonPad),
    Math.max(-90, minLat - latPad),
    Math.min(180, maxLon + lonPad),
    Math.min(90, maxLat + latPad),
  ];
}
