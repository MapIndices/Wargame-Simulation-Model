// Pure JavaScript route & dataset validation (zero DOM, React, or OpenLayers imports).

import { computeCumulativeDistances } from './geometry.js';

export const EXPECTED_ROUTE_IDS = [
  'north-ridge',
  'north-slope',
  'valley-floor',
  'south-slope',
  'south-ridge',
];

export const VALID_TERRAINS = ['ridge', 'slope', 'valley'];

export const EXPECTED_ENDPOINTS = {
  A: {
    id: 'endpoint-a',
    name: 'Lower Yosemite Fall Trailhead',
    coordinates: [-119.59685, 37.74584],
  },
  B: {
    id: 'endpoint-b',
    name: 'Happy Isles Trailhead',
    coordinates: [-119.5587, 37.7317],
  },
};

const COORD_TOLERANCE = 1e-5;

function isValidLonLat(coord) {
  return (
    Array.isArray(coord) &&
    coord.length >= 2 &&
    Number.isFinite(coord[0]) &&
    Number.isFinite(coord[1]) &&
    coord[0] >= -180 &&
    coord[0] <= 180 &&
    coord[1] >= -90 &&
    coord[1] <= 90
  );
}

function coordsMatch(coordA, coordB) {
  return (
    Math.abs(coordA[0] - coordB[0]) <= COORD_TOLERANCE &&
    Math.abs(coordA[1] - coordB[1]) <= COORD_TOLERANCE
  );
}

/**
 * Validates the Yosemite Valley GeoJSON dataset (endpoints + 5 routes).
 * Returns { valid, endpoints, routes, errors }.
 */
export function validateRouteDataset(geojson) {
  const errors = [];

  if (!geojson || typeof geojson !== 'object' || geojson.type !== 'FeatureCollection') {
    return {
      valid: false,
      endpoints: null,
      routes: [],
      errors: ['Route data must be a valid GeoJSON FeatureCollection.'],
    };
  }

  if (!Array.isArray(geojson.features)) {
    return {
      valid: false,
      endpoints: null,
      routes: [],
      errors: ['Route FeatureCollection is missing a features array.'],
    };
  }

  const endpointFeatures = {};
  const routes = [];
  const seenRouteIds = new Set();

  for (const feature of geojson.features) {
    if (!feature || feature.type !== 'Feature' || !feature.geometry || !feature.properties) {
      errors.push('Encountered a malformed GeoJSON feature.');
      continue;
    }

    const { kind } = feature.properties;

    if (kind === 'endpoint') {
      const role = feature.properties.role;
      if (role !== 'A' && role !== 'B') {
        errors.push(`Endpoint feature "${feature.id || 'unknown'}" has invalid role "${role}".`);
        continue;
      }
      if (feature.geometry.type !== 'Point' || !isValidLonLat(feature.geometry.coordinates)) {
        errors.push(`Endpoint ${role} has invalid Point coordinates.`);
        continue;
      }
      endpointFeatures[role] = {
        id: feature.id || EXPECTED_ENDPOINTS[role].id,
        role,
        name: feature.properties.name || EXPECTED_ENDPOINTS[role].name,
        coordinates: [feature.geometry.coordinates[0], feature.geometry.coordinates[1]],
      };
      continue;
    }

    if (kind === 'route') {
      const routeId = feature.properties.id || feature.id;
      if (!routeId || typeof routeId !== 'string') {
        errors.push('Route feature is missing a valid string ID.');
        continue;
      }
      if (seenRouteIds.has(routeId)) {
        errors.push(`Duplicate route ID "${routeId}" found in route dataset.`);
        continue;
      }
      seenRouteIds.add(routeId);

      if (feature.geometry.type !== 'LineString' || !Array.isArray(feature.geometry.coordinates)) {
        errors.push(`Route "${routeId}" must be a LineString geometry.`);
        continue;
      }

      const coords = feature.geometry.coordinates;
      if (coords.length < 2 || !coords.every(isValidLonLat)) {
        errors.push(`Route "${routeId}" must contain at least 2 valid [lon, lat] coordinates.`);
        continue;
      }

      const terrain = feature.properties.terrain;
      if (!VALID_TERRAINS.includes(terrain)) {
        errors.push(
          `Route "${routeId}" has invalid terrain "${terrain}" (expected ridge, slope, or valley).`
        );
        continue;
      }

      const { cumulative, totalLength } = computeCumulativeDistances(coords);
      if (!Number.isFinite(totalLength) || totalLength <= 0) {
        errors.push(`Route "${routeId}" has non-positive length.`);
        continue;
      }

      routes.push({
        id: routeId,
        name: feature.properties.name || routeId,
        terrain,
        coordinates: coords.map((pt) => [pt[0], pt[1]]),
        cumulativeDistances: cumulative,
        lengthMeters: totalLength,
      });
    }
  }

  for (const role of ['A', 'B']) {
    if (!endpointFeatures[role]) {
      errors.push(`Missing required Endpoint ${role} (${EXPECTED_ENDPOINTS[role].name}).`);
    } else if (!coordsMatch(endpointFeatures[role].coordinates, EXPECTED_ENDPOINTS[role].coordinates)) {
      errors.push(
        `Endpoint ${role} coordinates do not match expected ${EXPECTED_ENDPOINTS[role].name}.`
      );
    }
  }

  if (routes.length !== EXPECTED_ROUTE_IDS.length) {
    errors.push(
      `Expected exactly ${EXPECTED_ROUTE_IDS.length} routes, found ${routes.length}.`
    );
  }

  for (const expectedId of EXPECTED_ROUTE_IDS) {
    if (!seenRouteIds.has(expectedId)) {
      errors.push(`Missing required route ID "${expectedId}".`);
    }
  }

  if (endpointFeatures.A && endpointFeatures.B) {
    for (const route of routes) {
      const start = route.coordinates[0];
      const end = route.coordinates[route.coordinates.length - 1];
      if (!coordsMatch(start, endpointFeatures.A.coordinates)) {
        errors.push(`Route "${route.id}" does not start at Endpoint A.`);
      }
      if (!coordsMatch(end, endpointFeatures.B.coordinates)) {
        errors.push(`Route "${route.id}" does not end at Endpoint B.`);
      }
    }
  }

  if (errors.length > 0) {
    return { valid: false, endpoints: null, routes: [], errors };
  }

  return {
    valid: true,
    endpoints: endpointFeatures,
    routes,
    errors: [],
  };
}

/**
 * Validates a single participant's profile inputs.
 * Returns { valid, errors, fieldErrors }.
 */
export function validateProfile(profile, mode = 'wargame') {
  const fieldErrors = {};

  if (!profile || typeof profile !== 'object') {
    return {
      valid: false,
      errors: ['Profile must be an object.'],
      fieldErrors: { _form: 'Profile is missing.' },
    };
  }

  const speed = Number(profile.speed);
  if (!Number.isFinite(speed) || speed <= 0) {
    fieldErrors.speed = 'Speed must be a finite number greater than 0.';
  }

  const stamina = Number(profile.stamina);
  if (!Number.isFinite(stamina) || stamina < 1 || stamina > 100) {
    fieldErrors.stamina = 'Starting stamina must be between 1 and 100.';
  }

  const health = Number(profile.health);
  if (!Number.isFinite(health) || health < 1 || health > 100) {
    fieldErrors.health = 'Starting health must be between 1 and 100.';
  }

  const fatigue = Number(profile.fatigue);
  if (!Number.isFinite(fatigue) || fatigue < 0) {
    fieldErrors.fatigue = 'Fatigue must be a finite number (0 or greater).';
  }

  if (mode === 'wargame') {
    const attack = Number(profile.attack);
    if (!Number.isFinite(attack) || attack < 1 || attack > 100) {
      fieldErrors.attack = 'Attack must be between 1 and 100.';
    }

    const defense = Number(profile.defense);
    if (!Number.isFinite(defense) || defense < 1 || defense > 100) {
      fieldErrors.defense = 'Defense must be between 1 and 100.';
    }

    const detectionRange = Number(profile.detectionRange);
    if (!Number.isFinite(detectionRange) || detectionRange <= 0) {
      fieldErrors.detectionRange = 'Detection range must be a finite number greater than 0.';
    }
  }

  const errors = Object.values(fieldErrors);
  return {
    valid: errors.length === 0,
    errors,
    fieldErrors,
  };
}

export function validateProfiles(profiles, mode = 'wargame') {
  const a = validateProfile(profiles?.A, mode);
  const b = validateProfile(profiles?.B, mode);
  return {
    valid: a.valid && b.valid,
    A: a,
    B: b,
    errors: [
      ...a.errors.map((e) => `Participant A: ${e}`),
      ...b.errors.map((e) => `Participant B: ${e}`),
    ],
  };
}

export const VALID_TERRAINS_V2 = ['ridge', 'slope', 'valley', 'flat'];

const V2_ENDPOINT_TOLERANCE = 1e-4;

function coordsMatchV2(coordA, coordB) {
  return (
    isValidLonLat(coordA) &&
    isValidLonLat(coordB) &&
    Math.abs(coordA[0] - coordB[0]) <= V2_ENDPOINT_TOLERANCE &&
    Math.abs(coordA[1] - coordB[1]) <= V2_ENDPOINT_TOLERANCE
  );
}

/**
 * Validates a V2 unit profile (separate detectionRange & attackRange,
 * detection/attack probabilities, and maxHidePercent).
 */
export function validateUnitProfileV2(profile, mode = 'wargame') {
  const fieldErrors = {};
  const warnings = [];

  if (!profile || typeof profile !== 'object') {
    return {
      valid: false,
      errors: ['Profile must be an object.'],
      fieldErrors: { _form: 'Profile is missing.' },
      warnings: [],
    };
  }

  const speed = Number(profile.speed);
  if (!Number.isFinite(speed) || speed <= 0) {
    fieldErrors.speed = 'Speed must be a finite number greater than 0.';
  }

  const stamina = Number(profile.stamina);
  if (!Number.isFinite(stamina) || stamina < 1 || stamina > 100) {
    fieldErrors.stamina = 'Starting stamina must be between 1 and 100.';
  }

  const health = Number(profile.health);
  if (!Number.isFinite(health) || health < 1 || health > 100) {
    fieldErrors.health = 'Starting health must be between 1 and 100.';
  }

  const fatigue = Number(profile.fatigue);
  if (!Number.isFinite(fatigue) || fatigue < 0) {
    fieldErrors.fatigue = 'Fatigue must be a finite number (0 or greater).';
  }

  if (mode === 'wargame') {
    const attack = Number(profile.attack);
    if (!Number.isFinite(attack) || attack < 1 || attack > 100) {
      fieldErrors.attack = 'Attack must be between 1 and 100.';
    }

    const defense = Number(profile.defense);
    if (!Number.isFinite(defense) || defense < 1 || defense > 100) {
      fieldErrors.defense = 'Defense must be between 1 and 100.';
    }

    const detectionRange = Number(profile.detectionRange);
    if (!Number.isFinite(detectionRange) || detectionRange <= 0) {
      fieldErrors.detectionRange = 'Detection range must be a finite number greater than 0.';
    }

    const attackRange = Number(profile.attackRange);
    if (!Number.isFinite(attackRange) || attackRange <= 0) {
      fieldErrors.attackRange = 'Attack range must be a finite number greater than 0.';
    }

    if (
      Number.isFinite(detectionRange) &&
      Number.isFinite(attackRange) &&
      detectionRange > 0 &&
      attackRange > detectionRange
    ) {
      warnings.push(
        'Attack range exceeds detection range; the unit still must detect an enemy before shooting.'
      );
    }

    const detectionChancePercent = Number(profile.detectionChancePercent);
    if (
      !Number.isFinite(detectionChancePercent) ||
      detectionChancePercent < 0 ||
      detectionChancePercent > 100
    ) {
      fieldErrors.detectionChancePercent = 'Detection % must be between 0 and 100.';
    }

    const attackHitPercent = Number(profile.attackHitPercent);
    if (!Number.isFinite(attackHitPercent) || attackHitPercent < 0 || attackHitPercent > 100) {
      fieldErrors.attackHitPercent = 'Attack hit % must be between 0 and 100.';
    }

    const maxHidePercent = Number(profile.maxHidePercent);
    if (!Number.isFinite(maxHidePercent) || maxHidePercent < 0 || maxHidePercent > 100) {
      fieldErrors.maxHidePercent = 'Max hide % must be between 0 and 100.';
    }
  }

  const errors = Object.values(fieldErrors);
  return {
    valid: errors.length === 0,
    errors,
    fieldErrors,
    warnings,
  };
}

function hasConnectingRouteV2(routes, homeBaseId, targetBaseId, specificRouteId = null) {
  return routes.some((route) => {
    if (specificRouteId && specificRouteId !== 'random' && route.id !== specificRouteId) {
      return false;
    }
    const forward = route.fromBaseId === homeBaseId && route.toBaseId === targetBaseId;
    const reverse =
      route.fromBaseId === targetBaseId && route.toBaseId === homeBaseId && !route.oneWay;
    return forward || reverse;
  });
}

/**
 * Location-agnostic V2 scenario validator supporting N bases, M routes, and N units.
 * Zero hardcoded Yosemite coordinates or route IDs.
 */
export function validateScenarioV2(scenario, mode = 'wargame') {
  const errors = [];
  const warnings = [];
  const unitErrors = {};

  if (!scenario || typeof scenario !== 'object') {
    return {
      valid: false,
      errors: ['Scenario must be an object.'],
      unitErrors,
      warnings,
    };
  }

  const bases = Array.isArray(scenario.bases) ? scenario.bases : [];
  const routes = Array.isArray(scenario.routes) ? scenario.routes : [];
  const unitConfigs = Array.isArray(scenario.unitConfigs) ? scenario.unitConfigs : [];

  if (bases.length < 2) {
    errors.push('At least 2 bases are required to run a simulation.');
  }

  const baseMap = new Map();
  for (const base of bases) {
    if (!base || typeof base.id !== 'string' || base.id.trim() === '') {
      errors.push('Every base must have a unique non-empty ID.');
      continue;
    }
    if (baseMap.has(base.id)) {
      errors.push(`Duplicate base ID "${base.id}".`);
      continue;
    }
    if (!isValidLonLat(base.coordinates)) {
      errors.push(`Base "${base.name || base.id}" has invalid [lon, lat] coordinates.`);
      continue;
    }
    baseMap.set(base.id, base);
  }

  const routeMap = new Map();
  for (const route of routes) {
    if (!route || typeof route.id !== 'string' || route.id.trim() === '') {
      errors.push('Every route must have a unique non-empty ID.');
      continue;
    }
    if (routeMap.has(route.id)) {
      errors.push(`Duplicate route ID "${route.id}".`);
      continue;
    }
    if (route.fromBaseId === route.toBaseId) {
      errors.push(`Route "${route.name || route.id}" cannot start and end at the same base.`);
      continue;
    }
    const fromBase = baseMap.get(route.fromBaseId);
    const toBase = baseMap.get(route.toBaseId);
    if (!fromBase || !toBase) {
      errors.push(`Route "${route.name || route.id}" references a missing base.`);
      continue;
    }
    if (!Array.isArray(route.coordinates) || route.coordinates.length < 2) {
      errors.push(`Route "${route.name || route.id}" must have at least 2 vertices.`);
      continue;
    }
    if (!route.coordinates.every(isValidLonLat)) {
      errors.push(`Route "${route.name || route.id}" contains invalid [lon, lat] coordinates.`);
      continue;
    }
    const start = route.coordinates[0];
    const end = route.coordinates[route.coordinates.length - 1];
    if (!coordsMatchV2(start, fromBase.coordinates)) {
      errors.push(
        `Route "${route.name || route.id}" start point is not snapped to "${fromBase.name || fromBase.id}".`
      );
    }
    if (!coordsMatchV2(end, toBase.coordinates)) {
      errors.push(
        `Route "${route.name || route.id}" end point is not snapped to "${toBase.name || toBase.id}".`
      );
    }
    const terrain = route.terrain || 'flat';
    if (!VALID_TERRAINS_V2.includes(terrain)) {
      errors.push(`Route "${route.name || route.id}" has invalid terrain "${terrain}".`);
      continue;
    }
    const { totalLength } = computeCumulativeDistances(route.coordinates);
    if (!Number.isFinite(totalLength) || totalLength <= 0) {
      errors.push(`Route "${route.name || route.id}" must have positive length.`);
      continue;
    }
    routeMap.set(route.id, route);
  }

  const validRoutes = Array.from(routeMap.values());

  if (unitConfigs.length < 1) {
    errors.push('At least 1 unit is required to run a simulation.');
  }

  const seenUnitIds = new Set();
  for (const unit of unitConfigs) {
    if (!unit || typeof unit.id !== 'string' || unit.id.trim() === '') {
      errors.push('Every unit must have a unique non-empty ID.');
      continue;
    }
    if (seenUnitIds.has(unit.id)) {
      errors.push(`Duplicate unit ID "${unit.id}".`);
      continue;
    }
    seenUnitIds.add(unit.id);

    const fieldErrors = {};
    const label = unit.name || unit.id;

    if (!baseMap.has(unit.homeBaseId)) {
      fieldErrors.homeBaseId = 'Unit must belong to exactly one valid home base.';
    }
    if (!baseMap.has(unit.targetBaseId)) {
      fieldErrors.targetBaseId = 'Unit must have a valid destination base.';
    } else if (unit.targetBaseId === unit.homeBaseId) {
      fieldErrors.targetBaseId = 'Destination base must differ from home base.';
    }

    if (
      baseMap.has(unit.homeBaseId) &&
      baseMap.has(unit.targetBaseId) &&
      unit.targetBaseId !== unit.homeBaseId
    ) {
      const routeId = unit.routeId || 'random';
      if (routeId === 'random') {
        if (!hasConnectingRouteV2(validRoutes, unit.homeBaseId, unit.targetBaseId, 'random')) {
          fieldErrors.routeId = 'No valid route connects this unit’s home and destination bases.';
        }
      } else if (!routeMap.has(routeId)) {
        fieldErrors.routeId = `Assigned route "${routeId}" does not exist.`;
      } else if (!hasConnectingRouteV2(validRoutes, unit.homeBaseId, unit.targetBaseId, routeId)) {
        fieldErrors.routeId = 'Assigned route does not connect this unit’s home and destination bases (check one-way setting).';
      }
    }

    const delay = Number(unit.startDelaySeconds ?? 0);
    if (!Number.isFinite(delay) || !Number.isInteger(delay) || delay < 0) {
      fieldErrors.startDelaySeconds = 'Start delay must be a whole number >= 0 seconds.';
    }

    const offset = Number(unit.startOffsetPercent ?? 0);
    if (!Number.isFinite(offset) || offset < 0 || offset > 95) {
      fieldErrors.startOffsetPercent = 'Start offset must be between 0% and 95%.';
    }

    if (unit.customStartPoint !== null && unit.customStartPoint !== undefined) {
      if (!isValidLonLat(unit.customStartPoint)) {
        fieldErrors.customStartPoint = 'Custom start point must be valid [lon, lat] coordinates.';
      }
    }

    const profileRes = validateUnitProfileV2(unit.profile, mode);
    const mergedFieldErrors = { ...fieldErrors, ...profileRes.fieldErrors };

    for (const w of profileRes.warnings) {
      warnings.push(`${label}: ${w}`);
    }

    if (Object.keys(mergedFieldErrors).length > 0) {
      unitErrors[unit.id] = mergedFieldErrors;
      for (const msg of Object.values(mergedFieldErrors)) {
        errors.push(`${label}: ${msg}`);
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    unitErrors,
    warnings,
  };
}
