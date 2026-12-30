// Pure JavaScript geometry helpers (zero DOM, React, or OpenLayers imports).

const EARTH_RADIUS_METERS = 6371000;

function toRadians(deg) {
  return (deg * Math.PI) / 180;
}

/**
 * Great-circle ground distance in meters between two [lon, lat] coordinates.
 */
export function haversineMeters(coordA, coordB) {
  const [lon1, lat1] = coordA;
  const [lon2, lat2] = coordB;

  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);
  const rLat1 = toRadians(lat1);
  const rLat2 = toRadians(lat2);

  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);

  const a =
    sinLat * sinLat + Math.cos(rLat1) * Math.cos(rLat2) * sinLon * sinLon;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));

  return EARTH_RADIUS_METERS * c;
}

/**
 * Precomputes cumulative ground-meter distances for each vertex of a LineString.
 */
export function computeCumulativeDistances(coords) {
  const cumulative = [0];
  let totalLength = 0;

  for (let i = 1; i < coords.length; i += 1) {
    totalLength += haversineMeters(coords[i - 1], coords[i]);
    cumulative.push(totalLength);
  }

  return { cumulative, totalLength };
}

/**
 * Returns a deep-cloned reversed copy of a [lon, lat] coordinate list
 * without mutating the source array.
 */
export function cloneAndReverseCoords(coords) {
  return coords.map((pt) => [pt[0], pt[1]]).reverse();
}

/**
 * Interpolates a [lon, lat] position at distanceMeters along a LineString
 * using precomputed cumulative distances, clamping strictly to endpoints.
 */
export function interpolateAtDistance(coords, cumulative, distanceMeters) {
  if (!coords || coords.length === 0) {
    throw new Error('Cannot interpolate along an empty coordinate list.');
  }
  if (coords.length === 1 || distanceMeters <= 0) {
    return [coords[0][0], coords[0][1]];
  }

  const totalLength = cumulative[cumulative.length - 1];
  if (distanceMeters >= totalLength) {
    const last = coords[coords.length - 1];
    return [last[0], last[1]];
  }

  for (let i = 0; i < cumulative.length - 1; i += 1) {
    const segStart = cumulative[i];
    const segEnd = cumulative[i + 1];
    if (distanceMeters >= segStart && distanceMeters <= segEnd) {
      const segLen = segEnd - segStart;
      if (segLen <= 0) {
        return [coords[i + 1][0], coords[i + 1][1]];
      }
      const ratio = (distanceMeters - segStart) / segLen;
      const lon = coords[i][0] + (coords[i + 1][0] - coords[i][0]) * ratio;
      const lat = coords[i][1] + (coords[i + 1][1] - coords[i][1]) * ratio;
      return [lon, lat];
    }
  }

  const last = coords[coords.length - 1];
  return [last[0], last[1]];
}

const DUPLICATE_COORD_EPS = 1e-9;

function coordsNearlyEqual(a, b) {
  return (
    Math.abs(a[0] - b[0]) <= DUPLICATE_COORD_EPS &&
    Math.abs(a[1] - b[1]) <= DUPLICATE_COORD_EPS
  );
}

/**
 * Finds the nearest point along a LineString to a given [lon, lat] coordinate,
 * using local equirectangular projection scaled by cos(lat).
 */
export function findNearestPointOnRoute(pointLonLat, routeCoords) {
  if (!Array.isArray(routeCoords) || routeCoords.length === 0) {
    throw new Error('Cannot find nearest point on an empty route.');
  }
  if (routeCoords.length === 1) {
    const c = [routeCoords[0][0], routeCoords[0][1]];
    return {
      coord: c,
      segmentIndex: 0,
      distanceToRouteMeters: haversineMeters(pointLonLat, c),
    };
  }

  const refLatRad = toRadians(pointLonLat[1]);
  const cosLat = Math.max(1e-6, Math.cos(refLatRad));
  const px = pointLonLat[0] * cosLat;
  const py = pointLonLat[1];

  let bestDistSq = Infinity;
  let bestCoord = [routeCoords[0][0], routeCoords[0][1]];
  let bestSegIndex = 0;

  for (let i = 0; i < routeCoords.length - 1; i += 1) {
    const a = routeCoords[i];
    const b = routeCoords[i + 1];
    const ax = a[0] * cosLat;
    const ay = a[1];
    const bx = b[0] * cosLat;
    const by = b[1];

    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    const t =
      lenSq <= 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));

    const cx = ax + t * dx;
    const cy = ay + t * dy;
    const distSq = (px - cx) * (px - cx) + (py - cy) * (py - cy);

    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestCoord = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
      bestSegIndex = i;
    }
  }

  return {
    coord: bestCoord,
    segmentIndex: bestSegIndex,
    distanceToRouteMeters: haversineMeters(pointLonLat, bestCoord),
  };
}

/**
 * Builds a route starting at an arbitrary off-route [lon, lat] coordinate:
 * walks straight to the nearest point on routeCoords, then follows routeCoords to its end.
 */
export function buildCustomStartRoute(customStartCoord, routeCoords) {
  const start = [customStartCoord[0], customStartCoord[1]];
  const nearest = findNearestPointOnRoute(start, routeCoords);
  const raw = [
    start,
    nearest.coord,
    ...routeCoords.slice(nearest.segmentIndex + 1).map((pt) => [pt[0], pt[1]]),
  ];

  const deduped = [];
  for (const pt of raw) {
    if (deduped.length === 0 || !coordsNearlyEqual(deduped[deduped.length - 1], pt)) {
      deduped.push(pt);
    }
  }

  if (deduped.length === 1 && routeCoords.length >= 1) {
    const end = routeCoords[routeCoords.length - 1];
    deduped.push([end[0], end[1]]);
  }

  return deduped;
}
