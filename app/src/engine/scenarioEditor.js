// Pure JavaScript V2 scenario editor operations (immutable state updates).
// Zero React, DOM, or OpenLayers imports. Zero external addons.

import {
  cloneAndReverseCoords,
  computeCumulativeDistances,
  findNearestPointOnRoute,
  haversineMeters,
  interpolateAtDistance,
} from './geometry.js';
import { createDefaultBaseRelations } from './diplomacy.js';
import { getConnectingRoutes } from './simulationV2.js';

const COINCIDENT_EPS = 1e-9;

export const BASE_COLOR_PALETTE = [
  '#007aff', // System Blue
  '#ff9500', // System Orange
  '#34c759', // System Green
  '#af52de', // System Purple
  '#ff3b30', // System Red
  '#30b0c7', // System Teal
  '#5856d6', // System Indigo
  '#ff2d55', // System Pink
];

export const UNIT_PRESETS_V2 = {
  scout: {
    id: 'scout',
    label: 'Scout (Light)',
    preset: 'scout',
    speed: 4.0,
    stamina: 100,
    health: 80,
    fatigue: 1.0,
    attack: 45,
    defense: 40,
    detectionRange: 450,
    attackRange: 220,
    detectionChancePercent: 85,
    attackHitPercent: 75,
    maxHidePercent: 60,
  },
  infantry: {
    id: 'infantry',
    label: 'Infantry (Balanced)',
    preset: 'infantry',
    speed: 2.8,
    stamina: 100,
    health: 100,
    fatigue: 1.3,
    attack: 65,
    defense: 65,
    detectionRange: 300,
    attackRange: 180,
    detectionChancePercent: 75,
    attackHitPercent: 70,
    maxHidePercent: 40,
  },
  heavy: {
    id: 'heavy',
    label: 'Heavy (Armored)',
    preset: 'heavy',
    speed: 2.0,
    stamina: 100,
    health: 100,
    fatigue: 1.8,
    attack: 85,
    defense: 90,
    detectionRange: 220,
    attackRange: 160,
    detectionChancePercent: 65,
    attackHitPercent: 80,
    maxHidePercent: 20,
  },
};

export function createUnitProfileV2(presetId = 'infantry') {
  const base = UNIT_PRESETS_V2[presetId] || UNIT_PRESETS_V2.infantry;
  return {
    preset: base.id,
    speed: base.speed,
    stamina: base.stamina,
    health: base.health,
    fatigue: base.fatigue,
    attack: base.attack,
    defense: base.defense,
    detectionRange: base.detectionRange,
    attackRange: base.attackRange,
    detectionChancePercent: base.detectionChancePercent,
    attackHitPercent: base.attackHitPercent,
    maxHidePercent: base.maxHidePercent,
  };
}

function nextSequentialNumber(items, prefix) {
  const re = new RegExp(`^${prefix}-(\\d+)$`);
  let maxNum = 0;
  for (const item of items || []) {
    const match = re.exec(String(item?.id || ''));
    if (match) {
      const n = Number(match[1]);
      if (Number.isInteger(n) && n > maxNum) {
        maxNum = n;
      }
    }
  }
  return maxNum + 1;
}

function cloneCoord(coord) {
  return [Number(coord[0]), Number(coord[1])];
}

function coordsCoincident(a, b) {
  return (
    Math.abs(a[0] - b[0]) <= COINCIDENT_EPS && Math.abs(a[1] - b[1]) <= COINCIDENT_EPS
  );
}

function dedupeAdjacentCoords(coords) {
  const out = [];
  for (const pt of coords) {
    const cloned = cloneCoord(pt);
    if (out.length === 0 || !coordsCoincident(out[out.length - 1], cloned)) {
      out.push(cloned);
    }
  }
  return out;
}

function pickNextBaseColor(bases) {
  const used = new Set((bases || []).map((b) => b.color));
  for (const color of BASE_COLOR_PALETTE) {
    if (!used.has(color)) return color;
  }
  return BASE_COLOR_PALETTE[(bases || []).length % BASE_COLOR_PALETTE.length];
}

/**
 * Creates a blank in-memory V2 scenario (every GeoServer layer starts blank each session).
 */
export function createBlankScenario({
  id = 'scenario-1',
  visualLayerName = null,
  demLayerName = null,
} = {}) {
  return {
    id,
    visualLayerName,
    demLayerName,
    bases: [],
    baseRelations: {},
    routes: [],
    unitConfigs: [],
  };
}

/**
 * Adds a new base with a sequential ID, default name, palette color, and updated diplomacy matrix.
 * Returns { scenario, base }.
 */
export function addBase(scenario, { coordinates, name, color } = {}) {
  if (!Array.isArray(coordinates) || coordinates.length < 2) {
    throw new Error('Base coordinates must be [lon, lat].');
  }
  const num = nextSequentialNumber(scenario.bases, 'base');
  const base = {
    id: `base-${num}`,
    name: name && String(name).trim() ? String(name).trim() : `Base ${num}`,
    color: color || pickNextBaseColor(scenario.bases),
    coordinates: cloneCoord(coordinates),
  };

  const nextBases = [...scenario.bases, base];
  const nextRelations = createDefaultBaseRelations(
    nextBases,
    'hostile',
    scenario.baseRelations
  );

  return {
    base,
    scenario: {
      ...scenario,
      bases: nextBases,
      baseRelations: nextRelations,
    },
  };
}

/**
 * Moves a base and automatically snaps start/end vertices of all connected routes.
 */
export function moveBase(scenario, baseId, newCoordinates) {
  if (!Array.isArray(newCoordinates) || newCoordinates.length < 2) {
    throw new Error('New base coordinates must be [lon, lat].');
  }
  const coord = cloneCoord(newCoordinates);
  const exists = scenario.bases.some((b) => b.id === baseId);
  if (!exists) return scenario;

  const nextBases = scenario.bases.map((b) =>
    b.id === baseId ? { ...b, coordinates: [...coord] } : b
  );

  const nextRoutes = scenario.routes.map((route) => {
    const startsHere = route.fromBaseId === baseId;
    const endsHere = route.toBaseId === baseId;
    if (!startsHere && !endsHere) return route;

    const nextCoords = route.coordinates.map((pt) => [pt[0], pt[1]]);
    if (startsHere && nextCoords.length > 0) {
      nextCoords[0] = [...coord];
    }
    if (endsHere && nextCoords.length > 0) {
      nextCoords[nextCoords.length - 1] = [...coord];
    }
    return { ...route, coordinates: nextCoords };
  });

  return {
    ...scenario,
    bases: nextBases,
    routes: nextRoutes,
  };
}

/**
 * Updates base metadata (name, color).
 */
export function updateBase(scenario, baseId, patch = {}) {
  const nextBases = scenario.bases.map((b) => {
    if (b.id !== baseId) return b;
    const updated = { ...b };
    if (patch.name !== undefined) updated.name = patch.name;
    if (patch.color !== undefined) updated.color = patch.color;
    return updated;
  });
  return { ...scenario, bases: nextBases };
}

/**
 * Lists routes and units that depend on a base before deleting it.
 */
export function getBaseDependencies(scenario, baseId) {
  const routes = scenario.routes.filter(
    (r) => r.fromBaseId === baseId || r.toBaseId === baseId
  );
  const units = scenario.unitConfigs.filter(
    (u) => u.homeBaseId === baseId || u.targetBaseId === baseId
  );
  return {
    routes,
    units,
    routeIds: routes.map((r) => r.id),
    unitIds: units.map((u) => u.id),
  };
}

/**
 * Removes a base, its diplomacy row/column, dependent routes & units,
 * and stale friendlyBaseOverrides entries referencing it.
 */
export function deleteBase(scenario, baseId) {
  const nextBases = scenario.bases.filter((b) => b.id !== baseId);
  if (nextBases.length === scenario.bases.length) return scenario;

  const nextRelations = {};
  for (const fromBase of nextBases) {
    nextRelations[fromBase.id] = {};
    for (const toBase of nextBases) {
      if (fromBase.id === toBase.id) {
        nextRelations[fromBase.id][toBase.id] = 'friendly';
      } else {
        const prev = scenario.baseRelations?.[fromBase.id]?.[toBase.id];
        nextRelations[fromBase.id][toBase.id] =
          prev === 'friendly' || prev === 'hostile' ? prev : 'hostile';
      }
    }
  }

  const nextRoutes = scenario.routes.filter(
    (r) => r.fromBaseId !== baseId && r.toBaseId !== baseId
  );
  const validRouteIds = new Set(nextRoutes.map((r) => r.id));

  const nextUnits = scenario.unitConfigs
    .filter((u) => u.homeBaseId !== baseId && u.targetBaseId !== baseId)
    .map((u) => {
      const nextOverrides = { ...(u.friendlyBaseOverrides || {}) };
      delete nextOverrides[baseId];
      const nextRouteId =
        u.routeId && u.routeId !== 'random' && !validRouteIds.has(u.routeId)
          ? 'random'
          : u.routeId;
      return {
        ...u,
        routeId: nextRouteId,
        friendlyBaseOverrides: nextOverrides,
      };
    });

  return {
    ...scenario,
    bases: nextBases,
    baseRelations: nextRelations,
    routes: nextRoutes,
    unitConfigs: nextUnits,
  };
}

/**
 * Downsamples a dense freehand pointer stroke by keeping vertices spaced at least
 * minSpacingMeters apart (always keeping first and last distinct points).
 */
export function simplifyFreehandPoints(coords, minSpacingMeters = 15) {
  if (!Array.isArray(coords) || coords.length === 0) return [];
  const kept = [cloneCoord(coords[0])];
  const minDist = Math.max(0, Number(minSpacingMeters) || 0);

  for (let i = 1; i < coords.length; i += 1) {
    const pt = cloneCoord(coords[i]);
    const last = kept[kept.length - 1];
    if (haversineMeters(last, pt) >= minDist) {
      kept.push(pt);
    }
  }

  const finalPt = cloneCoord(coords[coords.length - 1]);
  const lastKept = kept[kept.length - 1];
  if (
    Math.abs(finalPt[0] - lastKept[0]) > 1e-6 ||
    Math.abs(finalPt[1] - lastKept[1]) > 1e-6
  ) {
    kept.push(finalPt);
  }

  return kept;
}

/**
 * Adds a route snapped cleanly to fromBase.coordinates and toBase.coordinates.
 * Returns { scenario, route }.
 */
export function addRoute(
  scenario,
  { fromBaseId, toBaseId, waypoints = [], name, terrain = 'flat', oneWay = false } = {}
) {
  if (!fromBaseId || !toBaseId) {
    throw new Error('Both start and end bases are required to create a route.');
  }
  if (fromBaseId === toBaseId) {
    throw new Error('A route cannot start and end at the same base.');
  }

  const fromBase = scenario.bases.find((b) => b.id === fromBaseId);
  const toBase = scenario.bases.find((b) => b.id === toBaseId);
  if (!fromBase || !toBase) {
    throw new Error('Route references a missing base.');
  }

  const rawCoords = [
    fromBase.coordinates,
    ...(Array.isArray(waypoints) ? waypoints : []),
    toBase.coordinates,
  ];
  const coordinates = dedupeAdjacentCoords(rawCoords);

  if (coordinates.length < 2) {
    throw new Error('Route must contain at least 2 distinct points.');
  }

  const { totalLength } = computeCumulativeDistances(coordinates);
  if (!Number.isFinite(totalLength) || totalLength <= 0) {
    throw new Error('Route length must be greater than 0 meters.');
  }

  const num = nextSequentialNumber(scenario.routes, 'route');
  const route = {
    id: `route-${num}`,
    name: name && String(name).trim() ? String(name).trim() : `Route ${num}`,
    fromBaseId,
    toBaseId,
    oneWay: Boolean(oneWay),
    terrain: terrain || 'flat',
    coordinates,
  };

  return {
    route,
    scenario: {
      ...scenario,
      routes: [...scenario.routes, route],
    },
  };
}

/**
 * Updates route metadata (name, terrain, oneWay).
 */
export function updateRoute(scenario, routeId, patch = {}) {
  const nextRoutes = scenario.routes.map((route) => {
    if (route.id !== routeId) return route;
    const updated = { ...route };
    if (patch.name !== undefined) updated.name = patch.name;
    if (patch.terrain !== undefined) updated.terrain = patch.terrain;
    if (patch.oneWay !== undefined) updated.oneWay = Boolean(patch.oneWay);
    return updated;
  });
  return { ...scenario, routes: nextRoutes };
}

/**
 * Deletes a route and resets any assigned units back to 'random'.
 */
export function deleteRoute(scenario, routeId) {
  const nextRoutes = scenario.routes.filter((r) => r.id !== routeId);
  if (nextRoutes.length === scenario.routes.length) return scenario;

  const nextUnits = scenario.unitConfigs.map((u) =>
    u.routeId === routeId ? { ...u, routeId: 'random' } : u
  );

  return {
    ...scenario,
    routes: nextRoutes,
    unitConfigs: nextUnits,
  };
}

/**
 * Adds a configurable unit belonging to strictly ONE homeBaseId.
 * Returns { scenario, unit }.
 */
export function addUnit(
  scenario,
  {
    homeBaseId,
    targetBaseId,
    name,
    preset = 'infantry',
    routeId = 'random',
    startDelaySeconds = 0,
    startOffsetPercent = 0,
    customStartPoint = null,
    friendlyBaseOverrides = {},
  } = {}
) {
  const num = nextSequentialNumber(scenario.unitConfigs, 'unit');
  const unit = {
    id: `unit-${num}`,
    name: name && String(name).trim() ? String(name).trim() : `Unit ${num}`,
    homeBaseId,
    targetBaseId,
    routeId: routeId || 'random',
    startDelaySeconds: Number(startDelaySeconds ?? 0),
    startOffsetPercent: Number(startOffsetPercent ?? 0),
    customStartPoint: customStartPoint ? cloneCoord(customStartPoint) : null,
    friendlyBaseOverrides: { ...(friendlyBaseOverrides || {}) },
    profile: createUnitProfileV2(preset),
  };

  return {
    unit,
    scenario: {
      ...scenario,
      unitConfigs: [...scenario.unitConfigs, unit],
    },
  };
}

/**
 * Updates a unit configuration (deep-merges profile if provided).
 */
export function updateUnit(scenario, unitId, patch = {}) {
  const nextUnits = scenario.unitConfigs.map((u) => {
    if (u.id !== unitId) return u;
    return {
      ...u,
      ...patch,
      profile: patch.profile ? { ...u.profile, ...patch.profile } : u.profile,
      friendlyBaseOverrides: patch.friendlyBaseOverrides
        ? { ...patch.friendlyBaseOverrides }
        : u.friendlyBaseOverrides,
      customStartPoint:
        patch.customStartPoint === undefined
          ? u.customStartPoint
          : patch.customStartPoint
            ? cloneCoord(patch.customStartPoint)
            : null,
    };
  });
  return { ...scenario, unitConfigs: nextUnits };
}

export function deleteUnit(scenario, unitId) {
  const nextUnits = scenario.unitConfigs.filter((u) => u.id !== unitId);
  if (nextUnits.length === scenario.unitConfigs.length) return scenario;
  return { ...scenario, unitConfigs: nextUnits };
}

/**
 * Sets or clears an off-route custom start point for a unit.
 * Setting coordinates automatically zeroes startOffsetPercent so behavior stays unambiguous.
 */
export function setUnitCustomStartPoint(scenario, unitId, coordinatesOrNull) {
  if (coordinatesOrNull === null || coordinatesOrNull === undefined) {
    return updateUnit(scenario, unitId, { customStartPoint: null });
  }
  return updateUnit(scenario, unitId, {
    customStartPoint: cloneCoord(coordinatesOrNull),
    startOffsetPercent: 0,
  });
}

/**
 * Updates a directed (asymmetric) base diplomacy stance.
 * Diagonal self-relations are always locked to 'friendly'.
 */
export function setBaseRelation(scenario, fromBaseId, toBaseId, stance) {
  if (!fromBaseId || !toBaseId) return scenario;
  if (fromBaseId === toBaseId) return scenario;
  if (stance !== 'friendly' && stance !== 'hostile') return scenario;

  const baseExists =
    scenario.bases.some((b) => b.id === fromBaseId) &&
    scenario.bases.some((b) => b.id === toBaseId);
  if (!baseExists) return scenario;

  const nextRelations = createDefaultBaseRelations(
    scenario.bases,
    'hostile',
    scenario.baseRelations
  );
  nextRelations[fromBaseId][toBaseId] = stance;

  return {
    ...scenario,
    baseRelations: nextRelations,
  };
}

/**
 * Sets or clears a per-unit diplomacy override toward another base.
 */
export function setUnitFriendlyOverride(scenario, unitId, otherBaseId, stanceOrNull) {
  if (!unitId || !otherBaseId) return scenario;
  const nextUnits = scenario.unitConfigs.map((u) => {
    if (u.id !== unitId) return u;
    if (u.homeBaseId === otherBaseId) return u;
    const nextOverrides = { ...(u.friendlyBaseOverrides || {}) };
    if (stanceOrNull === 'friendly' || stanceOrNull === 'hostile') {
      nextOverrides[otherBaseId] = stanceOrNull;
    } else {
      delete nextOverrides[otherBaseId];
    }
    return { ...u, friendlyBaseOverrides: nextOverrides };
  });
  return { ...scenario, unitConfigs: nextUnits };
}

/**
 * Computes preview marker position and optional off-route approach connector for Editor Mode.
 */
export function resolveUnitPreviewPosition(unitConfig, scenario) {
  const homeBase = scenario?.bases?.find((b) => b.id === unitConfig?.homeBaseId) || null;
  const candidates = getConnectingRoutes(
    scenario?.routes || [],
    unitConfig?.homeBaseId,
    unitConfig?.targetBaseId
  );

  let chosen = null;
  if (unitConfig?.routeId && unitConfig.routeId !== 'random') {
    chosen = candidates.find((c) => c.route.id === unitConfig.routeId) || null;
  }
  if (!chosen && candidates.length > 0) {
    chosen = candidates[0];
  }

  const orientedCoords = chosen
    ? chosen.reversed
      ? cloneAndReverseCoords(chosen.route.coordinates)
      : chosen.route.coordinates.map((pt) => [pt[0], pt[1]])
    : null;

  if (unitConfig?.customStartPoint) {
    const start = cloneCoord(unitConfig.customStartPoint);
    if (orientedCoords && orientedCoords.length >= 2) {
      const nearest = findNearestPointOnRoute(start, orientedCoords);
      return {
        position: start,
        approachLine: [start, nearest.coord],
        routeId: chosen.route.id,
      };
    }
    return {
      position: start,
      approachLine: null,
      routeId: null,
    };
  }

  if (orientedCoords && orientedCoords.length >= 2) {
    const pct = Math.max(0, Math.min(95, Number(unitConfig.startOffsetPercent ?? 0)));
    const { cumulative, totalLength } = computeCumulativeDistances(orientedCoords);
    const pos = interpolateAtDistance(orientedCoords, cumulative, (pct / 100) * totalLength);
    return {
      position: pos,
      approachLine: null,
      routeId: chosen.route.id,
    };
  }

  return {
    position: homeBase ? cloneCoord(homeBase.coordinates) : null,
    approachLine: null,
    routeId: null,
  };
}

/**
 * Builds an optional 2-base, 5-route, 2-unit V2 sample scenario from the bundled Yosemite GeoJSON.
 */
export function buildYosemiteSampleScenario(yosemiteGeoJson) {
  const features = yosemiteGeoJson?.features || [];
  const epA = features.find((f) => f.properties?.kind === 'endpoint' && f.properties?.role === 'A');
  const epB = features.find((f) => f.properties?.kind === 'endpoint' && f.properties?.role === 'B');
  const routeFeatures = features.filter((f) => f.properties?.kind === 'route');

  if (!epA || !epB || routeFeatures.length === 0) {
    throw new Error('Invalid Yosemite GeoJSON supplied to buildYosemiteSampleScenario.');
  }

  let scenario = createBlankScenario({
    id: 'yosemite-sample',
    visualLayerName: 'ranger:yosemite_hillshade',
    demLayerName: null,
  });

  const baseARes = addBase(scenario, {
    name: epA.properties?.name || 'Lower Yosemite Fall',
    coordinates: epA.geometry.coordinates,
    color: '#007aff',
  });
  scenario = baseARes.scenario;

  const baseBRes = addBase(scenario, {
    name: epB.properties?.name || 'Happy Isles',
    coordinates: epB.geometry.coordinates,
    color: '#ff9500',
  });
  scenario = baseBRes.scenario;

  for (const rf of routeFeatures) {
    const coords = rf.geometry?.coordinates || [];
    const waypoints = coords.length > 2 ? coords.slice(1, -1) : [];
    const routeRes = addRoute(scenario, {
      fromBaseId: baseARes.base.id,
      toBaseId: baseBRes.base.id,
      waypoints,
      name: rf.properties?.name || rf.properties?.id,
      terrain: rf.properties?.terrain || 'flat',
      oneWay: false,
    });
    scenario = routeRes.scenario;
  }

  const unitARes = addUnit(scenario, {
    name: 'Ranger Scout',
    homeBaseId: baseARes.base.id,
    targetBaseId: baseBRes.base.id,
    preset: 'scout',
    routeId: 'random',
    startDelaySeconds: 0,
  });
  scenario = unitARes.scenario;

  const unitBRes = addUnit(scenario, {
    name: 'Heavy Squad',
    homeBaseId: baseBRes.base.id,
    targetBaseId: baseARes.base.id,
    preset: 'heavy',
    routeId: 'random',
    startDelaySeconds: 0,
  });
  scenario = unitBRes.scenario;

  return scenario;
}
