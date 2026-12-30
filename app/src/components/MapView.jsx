import { useEffect, useMemo, useRef, useState } from 'react';
import 'ol/ol.css';
import OlMap from 'ol/Map.js';
import View from 'ol/View.js';
import TileLayer from 'ol/layer/Tile.js';
import VectorLayer from 'ol/layer/Vector.js';
import TileWMS from 'ol/source/TileWMS.js';
import XYZ from 'ol/source/XYZ.js';
import VectorSource from 'ol/source/Vector.js';
import Feature from 'ol/Feature.js';
import LineString from 'ol/geom/LineString.js';
import Point from 'ol/geom/Point.js';
import { circular } from 'ol/geom/Polygon.js';
import PointerInteraction from 'ol/interaction/Pointer.js';
import { Circle as CircleStyle, Fill, RegularShape, Stroke, Style, Text } from 'ol/style.js';
import { fromLonLat, toLonLat, transformExtent } from 'ol/proj.js';
import {
  YOSEMITE_VIEW,
  getTerrainLayerById,
  getGeoServerLayerName,
} from '../scenarios/terrainLayers.js';
import {
  buildAuthToken,
  buildGeoServerEndpointUrl,
} from '../services/geoserverCapabilities.js';
import { sampleElevation } from '../engine/dem.js';
import {
  resolveUnitPreviewPosition,
  simplifyFreehandPoints,
} from '../engine/scenarioEditor.js';
import EditorToolbar from './EditorToolbar.jsx';
import './MapView.css';

const DEFAULT_OVERLAY_OPTIONS = {
  showDetectionRings: true,
  showAttackRings: true,
  showFiringLines: true,
  showBaseLabels: true,
  showRouteLabels: true,
};

function isValidExtent(extent) {
  return (
    Array.isArray(extent) &&
    extent.length === 4 &&
    extent.every(Number.isFinite) &&
    extent[2] > extent[0] &&
    extent[3] > extent[1]
  );
}

function createV1TerrainSource(layerConfig) {
  if (layerConfig.protocol === 'wms') {
    return new TileWMS({
      url: layerConfig.url,
      params: { ...layerConfig.params },
      attributions: layerConfig.attributions,
      crossOrigin: 'anonymous',
    });
  }

  return new XYZ({
    url: layerConfig.url,
    attributions: layerConfig.attributions,
    crossOrigin: 'anonymous',
  });
}

function createV2TerrainSource(visualLayer, geoserverConnection) {
  if (!visualLayer) return null;

  if (visualLayer.sourceType === 'geoserver' && geoserverConnection?.baseUrl) {
    const baseUrl = buildGeoServerEndpointUrl(geoserverConnection, 'wms');
    const authToken =
      geoserverConnection.authToken ||
      buildAuthToken(geoserverConnection.username, geoserverConnection.password);
    const useProxy = geoserverConnection.useProxy !== false;
    const params = {
      LAYERS: visualLayer.name,
      FORMAT: 'image/png',
      VERSION: '1.3.0',
      TRANSPARENT: true,
    };
    if (useProxy && authToken) {
      params._auth = authToken;
    }

    return new TileWMS({
      url: baseUrl,
      params,
      crossOrigin: 'anonymous',
    });
  }

  const fallbackConfig =
    visualLayer.url && visualLayer.protocol
      ? visualLayer
      : getTerrainLayerById(visualLayer.id || visualLayer.name);

  return createV1TerrainSource(fallbackConfig);
}

// --- V1 Styling Helpers (kept intact for backward compatibility) ---

function createV1RouteStyle(routeId, selectedRouteA, selectedRouteB) {
  const isA = routeId === selectedRouteA;
  const isB = routeId === selectedRouteB;

  if (isA && isB) {
    return [
      new Style({
        stroke: new Stroke({ color: '#2563eb', width: 7, lineCap: 'round' }),
        zIndex: 20,
      }),
      new Style({
        stroke: new Stroke({
          color: '#f97316',
          width: 3.5,
          lineDash: [12, 8],
          lineCap: 'butt',
        }),
        zIndex: 21,
      }),
    ];
  }
  if (isA) {
    return new Style({
      stroke: new Stroke({ color: '#2563eb', width: 5, lineCap: 'round' }),
      zIndex: 15,
    });
  }
  if (isB) {
    return new Style({
      stroke: new Stroke({ color: '#ea580c', width: 5, lineCap: 'round' }),
      zIndex: 15,
    });
  }
  return new Style({
    stroke: new Stroke({ color: 'rgba(71, 85, 105, 0.68)', width: 2.5 }),
    zIndex: 5,
  });
}

function createV1EndpointStyle(role, label) {
  const fillColor = role === 'A' ? '#1e3a8a' : '#9a3412';
  return new Style({
    image: new CircleStyle({
      radius: 7,
      fill: new Fill({ color: fillColor }),
      stroke: new Stroke({ color: '#ffffff', width: 2 }),
    }),
    text: new Text({
      text: `${role}: ${label}`,
      offsetY: -18,
      font: '600 11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      fill: new Fill({ color: '#0f172a' }),
      stroke: new Stroke({ color: '#ffffff', width: 3.5 }),
    }),
    zIndex: 30,
  });
}

function createV1MarkerStyle(role, status) {
  let fillColor = role === 'A' ? '#2563eb' : '#ea580c';
  let strokeColor = '#ffffff';
  let strokeWidth = 3;

  if (status === 'skirmishing') {
    strokeColor = '#dc2626';
    strokeWidth = 4;
  } else if (status === 'resting') {
    strokeColor = '#f59e0b';
    strokeWidth = 4;
  } else if (status === 'arrived') {
    fillColor = '#16a34a';
  } else if (status === 'defeated') {
    fillColor = '#64748b';
  }

  return new Style({
    image: new CircleStyle({
      radius: 11,
      fill: new Fill({ color: fillColor }),
      stroke: new Stroke({ color: strokeColor, width: strokeWidth }),
    }),
    text: new Text({
      text: role,
      font: '700 12px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      fill: new Fill({ color: '#ffffff' }),
    }),
    zIndex: 50,
  });
}

function createV1RingStyle(role, status) {
  const isSkirmish = status === 'skirmishing';
  return new Style({
    stroke: new Stroke({
      color: isSkirmish
        ? '#dc2626'
        : role === 'A'
          ? 'rgba(37, 99, 235, 0.75)'
          : 'rgba(234, 88, 12, 0.75)',
      width: isSkirmish ? 2.5 : 1.75,
      lineDash: isSkirmish ? undefined : [6, 5],
    }),
    fill: new Fill({
      color: isSkirmish
        ? 'rgba(220, 38, 38, 0.14)'
        : role === 'A'
          ? 'rgba(37, 99, 235, 0.10)'
          : 'rgba(234, 88, 12, 0.10)',
    }),
    zIndex: 25,
  });
}

// --- V2 Styling Helpers ---

function hexToRgba(hex, alpha) {
  const clean = String(hex || '#007aff').replace('#', '');
  if (clean.length !== 6) return `rgba(0, 122, 255, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if (![r, g, b].every(Number.isFinite)) return `rgba(0, 122, 255, ${alpha})`;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function computeMidpointAndHeading(projectedCoords) {
  if (!projectedCoords || projectedCoords.length < 2) return null;
  let total = 0;
  const segLens = [];
  for (let i = 1; i < projectedCoords.length; i += 1) {
    const dx = projectedCoords[i][0] - projectedCoords[i - 1][0];
    const dy = projectedCoords[i][1] - projectedCoords[i - 1][1];
    const len = Math.hypot(dx, dy);
    segLens.push(len);
    total += len;
  }
  const half = total / 2;
  let acc = 0;
  for (let i = 0; i < segLens.length; i += 1) {
    const len = segLens[i];
    if (acc + len >= half || i === segLens.length - 1) {
      const a = projectedCoords[i];
      const b = projectedCoords[i + 1];
      const t = len > 0 ? (half - acc) / len : 0.5;
      const point = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      const rotation = Math.atan2(b[0] - a[0], b[1] - a[1]);
      return { point, rotation };
    }
    acc += len;
  }
  return null;
}

function createV2RouteStyle(feature, { selectedRouteId, hoveredRouteId, showRouteLabels, activeTool }) {
  const routeId = feature.get('routeId');
  const routeName = feature.get('name') || routeId;
  const oneWay = Boolean(feature.get('oneWay'));
  const baseColor = feature.get('baseColor') || '#4f46e5';
  const isSelected = routeId && routeId === selectedRouteId;
  const isHovered = routeId && routeId === hoveredRouteId;
  const isDeleteHover = isHovered && activeTool === 'delete';

  const strokeColor = isDeleteHover
    ? '#ef4444'
    : isSelected
      ? '#2563eb'
      : isHovered
        ? '#7c3aed'
        : baseColor;

  const width = isDeleteHover || isSelected ? 4.8 : isHovered ? 4.2 : 3.2;
  const styles = [
    new Style({
      stroke: new Stroke({
        color: 'rgba(255, 255, 255, 0.88)',
        width: width + 2.6,
        lineCap: 'round',
        lineJoin: 'round',
      }),
      zIndex: isSelected || isHovered ? 17 : 5,
    }),
    new Style({
      stroke: new Stroke({ color: strokeColor, width, lineCap: 'round', lineJoin: 'round' }),
      text: showRouteLabels
        ? new Text({
            text: oneWay ? `${routeName} →` : routeName,
            placement: 'line',
            maxAngle: Math.PI / 4,
            font: '600 10.5px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", sans-serif',
            fill: new Fill({ color: isDeleteHover ? '#b91c1c' : '#0f172a' }),
            stroke: new Stroke({ color: 'rgba(255,255,255,0.95)', width: 3.5 }),
          })
        : undefined,
      zIndex: isSelected || isHovered ? 18 : 6,
    }),
  ];

  if (oneWay) {
    const coords = feature.getGeometry()?.getCoordinates();
    const mid = computeMidpointAndHeading(coords);
    if (mid) {
      styles.push(
        new Style({
          geometry: new Point(mid.point),
          image: new RegularShape({
            points: 3,
            radius: 7.5,
            rotation: mid.rotation,
            rotateWithView: true,
            fill: new Fill({ color: strokeColor }),
            stroke: new Stroke({ color: '#ffffff', width: 1.8 }),
          }),
          zIndex: isSelected || isHovered ? 19 : 7,
        })
      );
    }
  }

  return styles;
}

function createV2BaseStyle(base, { isSelected, isHovered, showBaseLabels, activeTool }) {
  const isDeleteHover = isHovered && activeTool === 'delete';
  const fillColor = isDeleteHover ? '#ff3b30' : base.color || '#007aff';
  const styles = [];

  if (isSelected || isHovered) {
    styles.push(
      new Style({
        image: new CircleStyle({
          radius: 15,
          fill: new Fill({ color: isDeleteHover ? 'rgba(255,59,48,0.18)' : 'rgba(0,122,255,0.20)' }),
        }),
        zIndex: 31,
      })
    );
  }

  styles.push(
    new Style({
      image: new CircleStyle({
        radius: 9,
        fill: new Fill({ color: fillColor }),
        stroke: new Stroke({ color: '#ffffff', width: 2.5 }),
      }),
      text: showBaseLabels
        ? new Text({
            text: base.name || base.id,
            offsetY: -18,
            font: '600 11px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", sans-serif',
            fill: new Fill({ color: '#1d1d1f' }),
            stroke: new Stroke({ color: 'rgba(255,255,255,0.95)', width: 3.5 }),
          })
        : undefined,
      zIndex: 32,
    })
  );

  return styles;
}

function createV2UnitMarkerStyle(unit, baseColor, isSelected) {
  const status = unit.status || 'active';
  let fillColor = baseColor || '#007aff';
  let strokeColor = isSelected ? '#007aff' : '#ffffff';
  let strokeWidth = isSelected ? 3.5 : 2.5;
  let lineDash;

  if (status === 'engaging') {
    strokeColor = '#ff3b30';
    strokeWidth = 3.5;
  } else if (status === 'hiding') {
    strokeColor = '#5856d6';
    strokeWidth = 3.5;
  } else if (status === 'stalking') {
    strokeColor = '#5856d6';
    strokeWidth = 3;
    lineDash = [4, 3];
  } else if (status === 'resting') {
    strokeColor = '#ff9500';
    strokeWidth = 3.5;
  } else if (status === 'arrived') {
    fillColor = '#34c759';
  } else if (status === 'defeated') {
    fillColor = '#8e8e93';
  }

  const shortTag = String(unit.name || unit.id)
    .replace(/^Unit\s+/i, 'U')
    .slice(0, 2)
    .toUpperCase();

  const textStyle =
    status === 'hiding'
      ? new Text({
          text: `${Math.round(unit.hidePercent || 0)}%`,
          offsetY: -17,
          font: '700 9.5px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", sans-serif',
          fill: new Fill({ color: '#5856d6' }),
          stroke: new Stroke({ color: 'rgba(255,255,255,0.95)', width: 3 }),
        })
      : new Text({
          text: shortTag,
          font: '700 9.5px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", sans-serif',
          fill: new Fill({ color: '#ffffff' }),
        });

  return new Style({
    image: new CircleStyle({
      radius: 10,
      fill: new Fill({ color: fillColor }),
      stroke: new Stroke({ color: strokeColor, width: strokeWidth, lineDash }),
    }),
    text: textStyle,
    zIndex: isSelected ? 52 : 48,
  });
}

function createDetectionRingStyle(baseColor, status) {
  const activeColor = status === 'engaging' ? '#ff3b30' : baseColor || '#007aff';
  return new Style({
    stroke: new Stroke({
      color: hexToRgba(activeColor, 0.65),
      width: 1.5,
      lineDash: [7, 5],
    }),
    fill: new Fill({ color: hexToRgba(activeColor, 0.04) }),
    zIndex: 12,
  });
}

function createAttackRingStyle(baseColor, status) {
  const activeColor = status === 'engaging' ? '#ff3b30' : baseColor || '#007aff';
  return new Style({
    stroke: new Stroke({
      color: hexToRgba(activeColor, 0.85),
      width: status === 'engaging' ? 2.2 : 1.6,
    }),
    fill: new Fill({ color: hexToRgba(activeColor, 0.13) }),
    zIndex: 14,
  });
}

function getBaseFromFeature(feature) {
  return feature && feature.get('kind') === 'base' ? feature.get('baseId') : null;
}

function getRouteFromFeature(feature) {
  return feature && feature.get('kind') === 'route' ? feature.get('routeId') : null;
}

export default function MapView({
  // V1 props (backward compatible)
  terrainLayerId,
  simulateOffline = false,
  routes = [],
  endpoints = null,
  selectedRouteA = null,
  selectedRouteB = null,
  participants = null,
  mode = 'wargame',
  onTerrainStatusChange,

  // V2 props (optional; presence enables V2 editor/multi-base/dual-ring mode)
  workspaceMode = null,
  geoserverConnection = null,
  visualLayer = null,
  elevationGrid = null,
  demWarning = null,
  bases = null,
  unitConfigs = null,
  liveUnits = null,
  selectedBaseId = null,
  selectedRouteId = null,
  selectedUnitId = null,
  activeTool = 'select',
  onChangeTool,
  routeDraft = null,
  onUpdateRouteDraft,
  onUndoRouteWaypoint,
  onClearRouteWaypoints,
  onFinishRouteDraft,
  onCancelRouteDraft,
  pickStartUnitId = null,
  onChangePickStartUnit,
  onClearCustomStart,
  onAddBase,
  onMoveBase,
  onSelectBase,
  onDeleteBase,
  onSelectRoute,
  onDeleteRoute,
  onSelectUnit,
  onSetCustomStart,
  overlayOptions: overlayOptionsProp = null,
  onChangeOverlayOptions = null,
}) {
  const isV2 = Boolean(workspaceMode || bases || geoserverConnection || visualLayer);
  const effectiveWorkspaceMode = workspaceMode || 'simulation';

  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const terrainLayerRef = useRef(null);
  const routesSourceRef = useRef(null);
  const routesLayerRef = useRef(null);
  const endpointsSourceRef = useRef(null);
  const v1MarkerFeaturesRef = useRef(null);
  const v1RingFeaturesRef = useRef(null);
  const v1SelectionRef = useRef({ selectedRouteA, selectedRouteB });

  // V2 layer & feature refs
  const draftRouteSourceRef = useRef(null);
  const v2RingsSourceRef = useRef(null);
  const firingLinesSourceRef = useRef(null);
  const customStartsSourceRef = useRef(null);
  const basesSourceRef = useRef(null);
  const basesLayerRef = useRef(null);
  const v2UnitsSourceRef = useRef(null);
  const v2UnitFeaturesRef = useRef(new Map());
  const cursorReadoutRef = useRef(null);
  const lastFittedExtentKeyRef = useRef(null);
  const hoverCoordRef = useRef(null);
  const hoveredEntityRef = useRef({ baseId: null, routeId: null });
  const dragStateRef = useRef(null);
  const freehandStrokeRef = useRef(null);

  const [internalOverlays, setInternalOverlays] = useState(DEFAULT_OVERLAY_OPTIONS);
  const [legendExpanded, setLegendExpanded] = useState(true);
  const [status, setStatus] = useState({
    state: 'loading',
    message: isV2 ? 'Connect GeoServer or select a layer.' : 'Initializing Yosemite Valley map…',
  });

  const overlays = useMemo(
    () => ({ ...DEFAULT_OVERLAY_OPTIONS, ...(overlayOptionsProp || internalOverlays) }),
    [overlayOptionsProp, internalOverlays]
  );

  const toggleOverlay = (key) => {
    const next = { ...overlays, [key]: !overlays[key] };
    if (onChangeOverlayOptions) onChangeOverlayOptions(next);
    else setInternalOverlays(next);
  };

  const editorStateRef = useRef({});
  editorStateRef.current = {
    isV2,
    effectiveWorkspaceMode,
    activeTool,
    bases: bases || [],
    routes: routes || [],
    unitConfigs: unitConfigs || [],
    selectedBaseId,
    selectedRouteId,
    selectedUnitId,
    routeDraft,
    pickStartUnitId,
    elevationGrid,
    overlays,
    onAddBase,
    onMoveBase,
    onSelectBase,
    onDeleteBase,
    onSelectRoute,
    onDeleteRoute,
    onSelectUnit,
    onSetCustomStart,
    onUpdateRouteDraft,
    onUndoRouteWaypoint,
    onFinishRouteDraft,
    onCancelRouteDraft,
  };

  const updateStatus = (nextStatus) => {
    setStatus(nextStatus);
    if (onTerrainStatusChange) onTerrainStatusChange(nextStatus);
  };

  const fitToCurrentExtent = () => {
    const map = mapRef.current;
    const extent = visualLayer?.extentLonLat;
    if (!map || !isValidExtent(extent)) return;
    map.getView().fit(transformExtent(extent, 'EPSG:4326', 'EPSG:3857'), {
      padding: [48, 48, 48, 48],
      maxZoom: 16,
      duration: 350,
    });
  };

  // Helper to redraw route draft (freehand curve or waypoints) without React state churn.
  const redrawDraftRoute = () => {
    const source = draftRouteSourceRef.current;
    if (!source) return;
    source.clear();

    const st = editorStateRef.current;
    if (!st.isV2 || st.effectiveWorkspaceMode !== 'editor' || st.activeTool !== 'draw-route') {
      return;
    }

    const draft = st.routeDraft;
    if (!draft) return;

    const stroke = freehandStrokeRef.current;
    const activeFromId = stroke?.fromBaseId || draft.fromBaseId;
    const fromBase = st.bases.find((b) => b.id === activeFromId);
    const toBase = st.bases.find((b) => b.id === draft.toBaseId);
    const waypoints = Array.isArray(draft.waypoints) ? draft.waypoints : [];
    const livePoints = Array.isArray(stroke?.points) ? stroke.points : [];
    const drawMode = draft.drawMode || 'freehand';
    const showDots = drawMode === 'waypoints';

    const previewPts = [];
    if (fromBase) previewPts.push(fromLonLat(fromBase.coordinates));

    for (const wp of waypoints) {
      const proj = fromLonLat(wp);
      previewPts.push(proj);
      if (showDots) {
        const dot = new Feature({ geometry: new Point(proj) });
        dot.setStyle(
          new Style({
            image: new CircleStyle({
              radius: 4.5,
              fill: new Fill({ color: '#6366f1' }),
              stroke: new Stroke({ color: '#ffffff', width: 1.8 }),
            }),
            zIndex: 40,
          })
        );
        source.addFeature(dot);
      }
    }

    for (const lp of livePoints) {
      previewPts.push(fromLonLat(lp));
    }

    if (previewPts.length >= 2) {
      const casing = new Feature({ geometry: new LineString(previewPts) });
      casing.setStyle(
        new Style({
          stroke: new Stroke({
            color: 'rgba(255, 255, 255, 0.92)',
            width: 6.5,
            lineCap: 'round',
            lineJoin: 'round',
          }),
          zIndex: 34,
        })
      );
      const inner = new Feature({ geometry: new LineString(previewPts) });
      inner.setStyle(
        new Style({
          stroke: new Stroke({
            color: '#6366f1',
            width: 3.6,
            lineCap: 'round',
            lineJoin: 'round',
          }),
          zIndex: 35,
        })
      );
      source.addFeature(casing);
      source.addFeature(inner);
    }

    // Subtle dashed connector tail toward target base or cursor
    if (!stroke && previewPts.length >= 1) {
      const lastPt = previewPts[previewPts.length - 1];
      let tailTarget = null;
      if (toBase && toBase.id !== activeFromId) {
        tailTarget = fromLonLat(toBase.coordinates);
      } else if (drawMode === 'waypoints' && hoverCoordRef.current) {
        tailTarget = hoverCoordRef.current;
      }
      if (tailTarget) {
        const tail = new Feature({ geometry: new LineString([lastPt, tailTarget]) });
        tail.setStyle(
          new Style({
            stroke: new Stroke({
              color: 'rgba(99, 102, 241, 0.58)',
              width: 2.2,
              lineDash: [6, 5],
            }),
            zIndex: 33,
          })
        );
        source.addFeature(tail);
      }
    }
  };

  // Mount exactly one OpenLayers Map instance and dispose cleanly on unmount.
  useEffect(() => {
    if (!containerRef.current) return undefined;

    const baseLayer = new TileLayer();

    const routesSource = new VectorSource();
    const routesLayer = new VectorLayer({
      source: routesSource,
      style: (feature) => {
        const st = editorStateRef.current;
        if (st.isV2) {
          return createV2RouteStyle(feature, {
            selectedRouteId: st.selectedRouteId,
            hoveredRouteId: hoveredEntityRef.current.routeId,
            showRouteLabels: st.overlays.showRouteLabels,
            activeTool: st.activeTool,
          });
        }
        return createV1RouteStyle(
          feature.get('routeId'),
          v1SelectionRef.current.selectedRouteA,
          v1SelectionRef.current.selectedRouteB
        );
      },
    });

    const draftRouteSource = new VectorSource();
    const draftRouteLayer = new VectorLayer({ source: draftRouteSource });

    const v2RingsSource = new VectorSource();
    const v2RingsLayer = new VectorLayer({ source: v2RingsSource });

    const firingLinesSource = new VectorSource();
    const firingLinesLayer = new VectorLayer({ source: firingLinesSource });

    const customStartsSource = new VectorSource();
    const customStartsLayer = new VectorLayer({ source: customStartsSource });

    const endpointsSource = new VectorSource();
    const endpointsLayer = new VectorLayer({ source: endpointsSource });

    const basesSource = new VectorSource();
    const basesLayer = new VectorLayer({
      source: basesSource,
      style: (feature) => {
        const base = feature.get('baseData');
        if (!base) return null;
        const st = editorStateRef.current;
        return createV2BaseStyle(base, {
          isSelected: base.id === st.selectedBaseId,
          isHovered: base.id === hoveredEntityRef.current.baseId,
          showBaseLabels: st.overlays.showBaseLabels,
          activeTool: st.activeTool,
        });
      },
    });

    // V1 persistent features
    const ringA = new Feature({ role: 'A' });
    const ringB = new Feature({ role: 'B' });
    const v1RingsLayer = new VectorLayer({ source: new VectorSource({ features: [ringA, ringB] }) });
    const markerA = new Feature({
      geometry: new Point(fromLonLat(YOSEMITE_VIEW.centerLonLat)),
      role: 'A',
    });
    const markerB = new Feature({
      geometry: new Point(fromLonLat(YOSEMITE_VIEW.centerLonLat)),
      role: 'B',
    });
    const v1MarkersLayer = new VectorLayer({ source: new VectorSource({ features: [markerA, markerB] }) });

    // V2 persistent unit features
    const v2UnitsSource = new VectorSource();
    const v2UnitsLayer = new VectorLayer({ source: v2UnitsSource });

    const moveBaseInteraction = new PointerInteraction({
      handleDownEvent: (evt) => {
        const st = editorStateRef.current;
        if (!st.isV2 || st.effectiveWorkspaceMode !== 'editor' || st.activeTool !== 'move-base') {
          return false;
        }
        const hit = evt.map.forEachFeatureAtPixel(
          evt.pixel,
          (f) => (f.get('kind') === 'base' ? f : null),
          { hitTolerance: 8 }
        );
        if (!hit) return false;
        dragStateRef.current = { baseId: hit.get('baseId'), feature: hit };
        evt.map.getTargetElement().style.cursor = 'grabbing';
        return true;
      },
      handleDragEvent: (evt) => {
        const drag = dragStateRef.current;
        if (!drag) return;
        const coord = evt.coordinate;
        drag.feature.getGeometry()?.setCoordinates(coord);
        // Live-snap connected routes visually while dragging
        const rSrc = routesSourceRef.current;
        if (rSrc) {
          rSrc.forEachFeature((rf) => {
            const geom = rf.getGeometry();
            if (!geom) return;
            if (rf.get('fromBaseId') === drag.baseId) {
              const pts = geom.getCoordinates();
              if (pts.length > 0) {
                pts[0] = coord;
                geom.setCoordinates(pts);
              }
            }
            if (rf.get('toBaseId') === drag.baseId) {
              const pts = geom.getCoordinates();
              if (pts.length > 0) {
                pts[pts.length - 1] = coord;
                geom.setCoordinates(pts);
              }
            }
          });
        }
      },
      handleUpEvent: (evt) => {
        const drag = dragStateRef.current;
        dragStateRef.current = null;
        if (!drag) return false;
        evt.map.getTargetElement().style.cursor = 'grab';
        const lonLat = toLonLat(evt.coordinate);
        editorStateRef.current.onMoveBase?.(drag.baseId, lonLat);
        return false;
      },
    });

    const map = new OlMap({
      target: containerRef.current,
      layers: [
        baseLayer,
        routesLayer,
        draftRouteLayer,
        v2RingsLayer,
        v1RingsLayer,
        firingLinesLayer,
        customStartsLayer,
        endpointsLayer,
        basesLayer,
        v1MarkersLayer,
        v2UnitsLayer,
      ],
      view: new View({
        center: fromLonLat(YOSEMITE_VIEW.centerLonLat),
        zoom: YOSEMITE_VIEW.zoom,
        minZoom: 1,
        maxZoom: 19,
      }),
    });

    const freehandRouteInteraction = new PointerInteraction({
      handleDownEvent: (evt) => {
        const st = editorStateRef.current;
        if (
          !st.isV2 ||
          st.effectiveWorkspaceMode !== 'editor' ||
          st.activeTool !== 'draw-route' ||
          (st.routeDraft?.drawMode || 'freehand') !== 'freehand'
        ) {
          return false;
        }
        const hitBaseId = evt.map.forEachFeatureAtPixel(evt.pixel, getBaseFromFeature, {
          hitTolerance: 14,
        });
        const draft = st.routeDraft || { fromBaseId: '', toBaseId: '', waypoints: [] };
        const fromBaseId = hitBaseId || draft.fromBaseId;
        if (!fromBaseId) return false;

        // If user clicked directly on a different base after setting fromBaseId, still allow drag or release-to-finish
        const startLonLat = toLonLat(evt.coordinate);
        freehandStrokeRef.current = {
          fromBaseId,
          initialFromBaseId: draft.fromBaseId || '',
          startedOnBaseId: hitBaseId || null,
          points: hitBaseId ? [] : [startLonLat],
          lastPixel: evt.pixel,
        };
        evt.map.getTargetElement().style.cursor = 'crosshair';
        redrawDraftRoute();
        return true;
      },
      handleDragEvent: (evt) => {
        const stroke = freehandStrokeRef.current;
        if (!stroke) return;
        const dx = evt.pixel[0] - stroke.lastPixel[0];
        const dy = evt.pixel[1] - stroke.lastPixel[1];
        if (Math.hypot(dx, dy) >= 7) {
          stroke.points.push(toLonLat(evt.coordinate));
          stroke.lastPixel = evt.pixel;
          redrawDraftRoute();
        }
      },
      handleUpEvent: (evt) => {
        const stroke = freehandStrokeRef.current;
        freehandStrokeRef.current = null;
        if (!stroke) return false;

        const st = editorStateRef.current;
        const draft = st.routeDraft || { fromBaseId: '', toBaseId: '', waypoints: [] };
        const hitEndBaseId = evt.map.forEachFeatureAtPixel(evt.pixel, getBaseFromFeature, {
          hitTolerance: 16,
        });

        // Simple click (no drag) on a base
        if (stroke.points.length === 0 && stroke.startedOnBaseId) {
          if (!stroke.initialFromBaseId) {
            st.onUpdateRouteDraft?.({ fromBaseId: stroke.startedOnBaseId });
          } else if (hitEndBaseId && hitEndBaseId !== stroke.initialFromBaseId) {
            st.onFinishRouteDraft?.(hitEndBaseId, draft.waypoints || []);
          } else if (!hitEndBaseId) {
            // Short click release on open map
            st.onUpdateRouteDraft?.({ fromBaseId: stroke.fromBaseId });
          }
          redrawDraftRoute();
          return false;
        }

        const rawPoints = [...stroke.points];
        if (!hitEndBaseId) {
          rawPoints.push(toLonLat(evt.coordinate));
        }

        const simplified = simplifyFreehandPoints(rawPoints, 5);
        const combined = [...(draft.waypoints || []), ...simplified];

        if (hitEndBaseId && hitEndBaseId !== stroke.fromBaseId) {
          st.onFinishRouteDraft?.(hitEndBaseId, combined);
        } else {
          st.onUpdateRouteDraft?.({
            fromBaseId: stroke.fromBaseId,
            waypoints: combined,
          });
        }
        redrawDraftRoute();
        return false;
      },
    });

    map.addInteraction(moveBaseInteraction);
    map.addInteraction(freehandRouteInteraction);

    map.on('singleclick', (evt) => {
      const st = editorStateRef.current;
      if (!st.isV2) return;

      const lonLat = toLonLat(evt.coordinate);
      const hitBaseId = map.forEachFeatureAtPixel(evt.pixel, getBaseFromFeature, {
        hitTolerance: 8,
      });
      const hitRouteId = !hitBaseId
        ? map.forEachFeatureAtPixel(evt.pixel, getRouteFromFeature, { hitTolerance: 6 })
        : null;

      if (st.effectiveWorkspaceMode !== 'editor') {
        if (hitBaseId) st.onSelectBase?.(hitBaseId);
        else if (hitRouteId) st.onSelectRoute?.(hitRouteId);
        return;
      }

      if (st.activeTool === 'select') {
        if (hitBaseId) st.onSelectBase?.(hitBaseId);
        else if (hitRouteId) st.onSelectRoute?.(hitRouteId);
        else {
          const hitUnitId = map.forEachFeatureAtPixel(
            evt.pixel,
            (f) => (f.get('kind') === 'unit' ? f.get('unitId') : null),
            { hitTolerance: 8 }
          );
          if (hitUnitId) st.onSelectUnit?.(hitUnitId);
        }
        return;
      }

      if (st.activeTool === 'add-base') {
        st.onAddBase?.(lonLat);
        return;
      }

      if (st.activeTool === 'draw-route') {
        const draft = st.routeDraft || {
          fromBaseId: '',
          toBaseId: '',
          waypoints: [],
          drawMode: 'freehand',
        };
        if ((draft.drawMode || 'freehand') !== 'waypoints') {
          return;
        }
        if (hitBaseId) {
          if (!draft.fromBaseId) {
            st.onUpdateRouteDraft?.({ fromBaseId: hitBaseId });
          } else if (hitBaseId !== draft.fromBaseId) {
            st.onFinishRouteDraft?.(hitBaseId);
          }
          return;
        }
        if (draft.fromBaseId) {
          st.onUpdateRouteDraft?.({ waypoints: [...(draft.waypoints || []), lonLat] });
        }
        return;
      }

      if (st.activeTool === 'pick-start') {
        const targetUnitId = st.pickStartUnitId || st.unitConfigs[0]?.id;
        if (targetUnitId) st.onSetCustomStart?.(targetUnitId, lonLat);
        return;
      }

      if (st.activeTool === 'delete') {
        if (hitBaseId) st.onDeleteBase?.(hitBaseId);
        else if (hitRouteId) st.onDeleteRoute?.(hitRouteId);
      }
    });

    map.on('pointermove', (evt) => {
      if (evt.dragging) return;
      const st = editorStateRef.current;
      hoverCoordRef.current = evt.coordinate;

      // Update live cursor coordinates + DEM altitude directly in DOM (zero React re-render)
      if (st.isV2 && cursorReadoutRef.current) {
        const lonLat = toLonLat(evt.coordinate);
        const elev = sampleElevation(st.elevationGrid, lonLat);
        const elevText = elev !== null ? ` · ${elev.toFixed(1)} m` : ' · Flat';
        cursorReadoutRef.current.textContent = `${lonLat[1].toFixed(5)}, ${lonLat[0].toFixed(5)}${elevText}`;
      }

      if (!st.isV2) return;

      const hitBaseId = map.forEachFeatureAtPixel(evt.pixel, getBaseFromFeature, {
        hitTolerance: 8,
      });
      const hitRouteId = !hitBaseId
        ? map.forEachFeatureAtPixel(evt.pixel, getRouteFromFeature, { hitTolerance: 6 })
        : null;

      if (
        hoveredEntityRef.current.baseId !== hitBaseId ||
        hoveredEntityRef.current.routeId !== hitRouteId
      ) {
        hoveredEntityRef.current = { baseId: hitBaseId, routeId: hitRouteId };
        basesLayer.changed();
        routesLayer.changed();
      }

      const el = map.getTargetElement();
      if (st.effectiveWorkspaceMode === 'editor') {
        if (st.activeTool === 'add-base' || st.activeTool === 'draw-route' || st.activeTool === 'pick-start') {
          el.style.cursor = 'crosshair';
        } else if (st.activeTool === 'move-base') {
          el.style.cursor = hitBaseId ? 'grab' : '';
        } else if (st.activeTool === 'delete') {
          el.style.cursor = hitBaseId || hitRouteId ? 'pointer' : '';
        } else {
          el.style.cursor = hitBaseId || hitRouteId ? 'pointer' : '';
        }
      } else {
        el.style.cursor = hitBaseId || hitRouteId ? 'pointer' : '';
      }

      if (st.effectiveWorkspaceMode === 'editor' && st.activeTool === 'draw-route') {
        redrawDraftRoute();
      }
    });

    terrainLayerRef.current = baseLayer;
    routesSourceRef.current = routesSource;
    routesLayerRef.current = routesLayer;
    draftRouteSourceRef.current = draftRouteSource;
    v2RingsSourceRef.current = v2RingsSource;
    firingLinesSourceRef.current = firingLinesSource;
    customStartsSourceRef.current = customStartsSource;
    endpointsSourceRef.current = endpointsSource;
    basesSourceRef.current = basesSource;
    basesLayerRef.current = basesLayer;
    v1RingFeaturesRef.current = { A: ringA, B: ringB };
    v1MarkerFeaturesRef.current = { A: markerA, B: markerB };
    v2UnitsSourceRef.current = v2UnitsSource;
    v2UnitFeaturesRef.current = new Map();
    mapRef.current = map;

    return () => {
      map.setTarget(undefined);
      map.dispose();
      mapRef.current = null;
      terrainLayerRef.current = null;
      routesSourceRef.current = null;
      routesLayerRef.current = null;
      draftRouteSourceRef.current = null;
      v2RingsSourceRef.current = null;
      firingLinesSourceRef.current = null;
      customStartsSourceRef.current = null;
      endpointsSourceRef.current = null;
      basesSourceRef.current = null;
      basesLayerRef.current = null;
      v1RingFeaturesRef.current = null;
      v1MarkerFeaturesRef.current = null;
      v2UnitsSourceRef.current = null;
      v2UnitFeaturesRef.current = new Map();
    };
  }, []);

  // Keyboard shortcuts during route drawing (Escape = cancel, Backspace = undo waypoint).
  useEffect(() => {
    if (!isV2 || effectiveWorkspaceMode !== 'editor') return undefined;

    const handleKeyDown = (e) => {
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (activeTool !== 'draw-route') return;

      if (e.key === 'Escape') {
        e.preventDefault();
        editorStateRef.current.onCancelRouteDraft?.();
      } else if (e.key === 'Backspace') {
        if (editorStateRef.current.routeDraft?.waypoints?.length > 0) {
          e.preventDefault();
          editorStateRef.current.onUndoRouteWaypoint?.();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isV2, effectiveWorkspaceMode, activeTool]);

  // Base terrain layer effect (supports both V1 local/USGS and V2 dynamic GeoServer layers).
  useEffect(() => {
    const baseLayer = terrainLayerRef.current;
    if (!baseLayer) return undefined;

    let cancelled = false;
    const controller = new AbortController();

    if (simulateOffline) {
      baseLayer.setSource(null);
      updateStatus({
        state: 'unavailable',
        message: 'Terrain unavailable (simulated offline). Routes and simulation remain usable.',
      });
      return undefined;
    }

    if (isV2) {
      if (!visualLayer) {
        baseLayer.setSource(null);
        updateStatus({
          state: 'unavailable',
          message: 'No visual map layer selected. Connect GeoServer or choose a backdrop.',
        });
        return undefined;
      }

      const source = createV2TerrainSource(visualLayer, geoserverConnection);
      if (!source) {
        baseLayer.setSource(null);
        updateStatus({
          state: 'unavailable',
          message: 'Could not configure map layer source.',
        });
        return undefined;
      }

      const label = visualLayer.title || visualLayer.label || visualLayer.name || 'Map Layer';
      let pendingTiles = 0;
      let loadedTiles = 0;
      let erroredTiles = 0;

      const handleStart = () => {
        if (cancelled) return;
        pendingTiles += 1;
        if (loadedTiles === 0) updateStatus({ state: 'loading', message: `Loading ${label}…` });
      };
      const handleEnd = () => {
        if (cancelled) return;
        pendingTiles = Math.max(0, pendingTiles - 1);
        loadedTiles += 1;
        updateStatus({ state: 'loaded', message: `Loaded: ${label}` });
      };
      const handleError = () => {
        if (cancelled) return;
        pendingTiles = Math.max(0, pendingTiles - 1);
        erroredTiles += 1;
        if (loadedTiles === 0 && pendingTiles === 0) {
          updateStatus({
            state: 'unavailable',
            message: `Could not load "${label}" (${erroredTiles} tile errors). Check GeoServer status/auth.`,
          });
        }
      };

      source.on('tileloadstart', handleStart);
      source.on('tileloadend', handleEnd);
      source.on('tileloaderror', handleError);
      updateStatus({ state: 'loading', message: `Loading ${label}…` });
      baseLayer.setSource(source);

      // Auto-fit OpenLayers view when visualLayer changes to a layer with a valid lon/lat extent.
      const extentKey = `${visualLayer.sourceType || 'ext'}:${visualLayer.name || visualLayer.id}:${
        visualLayer.extentLonLat?.join(',') || ''
      }`;
      if (
        isValidExtent(visualLayer.extentLonLat) &&
        lastFittedExtentKeyRef.current !== extentKey &&
        mapRef.current
      ) {
        lastFittedExtentKeyRef.current = extentKey;
        mapRef.current
          .getView()
          .fit(transformExtent(visualLayer.extentLonLat, 'EPSG:4326', 'EPSG:3857'), {
            padding: [48, 48, 48, 48],
            maxZoom: 16,
            duration: 350,
          });
      }

      return () => {
        cancelled = true;
        controller.abort();
        source.un('tileloadstart', handleStart);
        source.un('tileloadend', handleEnd);
        source.un('tileloaderror', handleError);
      };
    }

    // V1 path (preserved unchanged)
    const layerConfig = getTerrainLayerById(terrainLayerId);
    let pendingTiles = 0;
    let loadedTiles = 0;
    let erroredTiles = 0;
    let probeFailed = false;

    const source = createV1TerrainSource(layerConfig);

    const handleLoadStart = () => {
      if (cancelled || probeFailed) return;
      pendingTiles += 1;
      if (loadedTiles === 0) {
        updateStatus({ state: 'loading', message: `Loading ${layerConfig.label}…` });
      }
    };
    const handleLoadEnd = () => {
      if (cancelled || probeFailed) return;
      pendingTiles = Math.max(0, pendingTiles - 1);
      loadedTiles += 1;
      updateStatus({ state: 'loaded', message: `Loaded: ${layerConfig.label}` });
    };
    const handleLoadError = () => {
      if (cancelled || probeFailed) return;
      pendingTiles = Math.max(0, pendingTiles - 1);
      erroredTiles += 1;
      if (loadedTiles === 0 && pendingTiles === 0) {
        updateStatus({
          state: 'unavailable',
          message: layerConfig.isLocalGeoServer
            ? `Terrain unavailable: Local GeoServer is not responding at ${layerConfig.url}. Start GeoServer on port 8080 or choose a secondary USGS layer.`
            : `Terrain unavailable: Could not load ${layerConfig.label} (${erroredTiles} tile errors).`,
        });
      }
    };

    source.on('tileloadstart', handleLoadStart);
    source.on('tileloadend', handleLoadEnd);
    source.on('tileloaderror', handleLoadError);

    updateStatus({ state: 'loading', message: `Loading ${layerConfig.label}…` });
    baseLayer.setSource(source);

    if (layerConfig.isLocalGeoServer) {
      const fullLayerName = getGeoServerLayerName();
      const shortLayerName = fullLayerName.includes(':')
        ? fullLayerName.split(':')[1]
        : fullLayerName;

      fetch(`${layerConfig.url}?service=WMS&request=GetCapabilities`, {
        signal: controller.signal,
      })
        .then(async (res) => {
          if (cancelled) return;
          if (!res.ok) {
            probeFailed = true;
            updateStatus({
              state: 'unavailable',
              message: `Terrain unavailable: Local GeoServer returned HTTP ${res.status}. Start GeoServer on port 8080 or switch to a USGS layer.`,
            });
            return;
          }
          const xml = await res.text();
          if (cancelled) return;
          if (!xml.includes(fullLayerName) && !xml.includes(`<Name>${shortLayerName}</Name>`)) {
            probeFailed = true;
            updateStatus({
              state: 'unavailable',
              message: `GeoServer is reachable, but layer "${fullLayerName}" is not published yet. Run app/geoserver/publish-hillshade.sh or switch to a USGS layer.`,
            });
          }
        })
        .catch((err) => {
          if (cancelled || err?.name === 'AbortError') return;
          probeFailed = true;
          updateStatus({
            state: 'unavailable',
            message:
              'Terrain unavailable: Local GeoServer is not running on port 8080. Routes and simulation still work, or switch to a USGS layer.',
          });
        });
    }

    return () => {
      cancelled = true;
      controller.abort();
      source.un('tileloadstart', handleLoadStart);
      source.un('tileloadend', handleLoadEnd);
      source.un('tileloaderror', handleLoadError);
    };
  }, [
    isV2,
    terrainLayerId,
    simulateOffline,
    visualLayer?.sourceType,
    visualLayer?.name,
    visualLayer?.id,
    visualLayer?.url,
    visualLayer?.extentLonLat?.join(','),
    geoserverConnection?.baseUrl,
    geoserverConnection?.useProxy,
    geoserverConnection?.username,
    geoserverConnection?.password,
  ]);

  // Populate routes and bases / endpoints.
  useEffect(() => {
    const routesSource = routesSourceRef.current;
    const endpointsSource = endpointsSourceRef.current;
    const basesSource = basesSourceRef.current;
    if (!routesSource || !endpointsSource || !basesSource) return;

    routesSource.clear();
    endpointsSource.clear();
    basesSource.clear();

    const baseColorsMap = new Map((bases || []).map((b) => [b.id, b.color || '#4f46e5']));
    for (const route of routes || []) {
      const projectedCoords = route.coordinates.map((pt) => fromLonLat(pt));
      const feature = new Feature({
        geometry: new LineString(projectedCoords),
        kind: 'route',
        routeId: route.id,
        name: route.name,
        terrain: route.terrain,
        oneWay: Boolean(route.oneWay),
        fromBaseId: route.fromBaseId,
        toBaseId: route.toBaseId,
        baseColor: baseColorsMap.get(route.fromBaseId) || '#4f46e5',
      });
      feature.setId(route.id);
      routesSource.addFeature(feature);
    }

    if (isV2) {
      for (const base of bases || []) {
        const feature = new Feature({
          geometry: new Point(fromLonLat(base.coordinates)),
          kind: 'base',
          baseId: base.id,
          baseData: base,
        });
        feature.setId(base.id);
        basesSource.addFeature(feature);
      }
      return;
    }

    if (endpoints?.A) {
      const featureA = new Feature({ geometry: new Point(fromLonLat(endpoints.A.coordinates)) });
      featureA.setStyle(createV1EndpointStyle('A', endpoints.A.name));
      endpointsSource.addFeature(featureA);
    }
    if (endpoints?.B) {
      const featureB = new Feature({ geometry: new Point(fromLonLat(endpoints.B.coordinates)) });
      featureB.setStyle(createV1EndpointStyle('B', endpoints.B.name));
      endpointsSource.addFeature(featureB);
    }
  }, [isV2, routes, endpoints, bases]);

  // Redraw draft route whenever draft or tool changes.
  useEffect(() => {
    redrawDraftRoute();
  }, [isV2, effectiveWorkspaceMode, activeTool, routeDraft, bases]);

  // Refresh styles on selection / overlay toggles.
  useEffect(() => {
    v1SelectionRef.current = { selectedRouteA, selectedRouteB };
    routesLayerRef.current?.changed();
    basesLayerRef.current?.changed();
  }, [
    selectedRouteA,
    selectedRouteB,
    selectedBaseId,
    selectedRouteId,
    overlays.showBaseLabels,
    overlays.showRouteLabels,
    activeTool,
  ]);

  // V1 marker & detection ring updates (in place).
  useEffect(() => {
    if (isV2) return;
    const markers = v1MarkerFeaturesRef.current;
    const rings = v1RingFeaturesRef.current;
    if (!markers || !rings) return;

    for (const role of ['A', 'B']) {
      const unit = participants?.[role];
      const markerFeature = markers[role];
      const ringFeature = rings[role];

      if (!unit) {
        markerFeature.setStyle(new Style({}));
        ringFeature.setGeometry(null);
        continue;
      }

      const projectedPos = fromLonLat(unit.position);
      markerFeature.getGeometry()?.setCoordinates(projectedPos);
      markerFeature.setStyle(createV1MarkerStyle(role, unit.status));

      const showRing =
        mode === 'wargame' &&
        unit.effectiveRange > 0 &&
        unit.status !== 'defeated' &&
        unit.status !== 'arrived';

      if (showRing) {
        const geodesicCircle = circular(unit.position, unit.effectiveRange, 64).transform(
          'EPSG:4326',
          'EPSG:3857'
        );
        ringFeature.setGeometry(geodesicCircle);
        ringFeature.setStyle(createV1RingStyle(role, unit.status));
      } else {
        ringFeature.setGeometry(null);
      }
    }
  }, [isV2, participants, mode]);

  // V2 unit markers (in-place ref map), dual concentric rings, firing beams, and custom start previews.
  useEffect(() => {
    if (!isV2) return;
    const unitsSource = v2UnitsSourceRef.current;
    const ringsSource = v2RingsSourceRef.current;
    const firingSource = firingLinesSourceRef.current;
    const startsSource = customStartsSourceRef.current;
    if (!unitsSource || !ringsSource || !firingSource || !startsSource) return;

    const featureMap = v2UnitFeaturesRef.current;
    const baseColors = new Map((bases || []).map((b) => [b.id, b.color || '#007aff']));

    ringsSource.clear();
    firingSource.clear();
    startsSource.clear();

    const scenarioForPreview = {
      bases: bases || [],
      routes: routes || [],
      unitConfigs: unitConfigs || [],
    };

    const items =
      effectiveWorkspaceMode === 'simulation' && Array.isArray(liveUnits)
        ? liveUnits.map((u) => ({
            id: u.id,
            name: u.name,
            homeBaseId: u.homeBaseId,
            position: u.position,
            status: u.status,
            hidePercent: u.hidePercent,
            detectionRange: u.effectiveDetectionRange ?? u.profile?.detectionRange ?? 0,
            attackRange: u.effectiveAttackRange ?? u.profile?.attackRange ?? 0,
            engagingTargetId: u.engagingTargetId,
            isLive: true,
          }))
        : (unitConfigs || []).map((u) => {
            const preview = resolveUnitPreviewPosition(u, scenarioForPreview);
            return {
              id: u.id,
              name: u.name,
              homeBaseId: u.homeBaseId,
              position: preview.position,
              approachLine: preview.approachLine,
              status: 'waiting',
              hidePercent: 0,
              detectionRange: Number(u.profile?.detectionRange ?? 0),
              attackRange: Number(u.profile?.attackRange ?? 0),
              engagingTargetId: null,
              isLive: false,
            };
          });

    const activeIds = new Set();
    const posById = new Map();

    for (const item of items) {
      if (!item.position) continue;
      activeIds.add(item.id);
      posById.set(item.id, item.position);
      const baseColor = baseColors.get(item.homeBaseId) || '#007aff';
      const projected = fromLonLat(item.position);

      let marker = featureMap.get(item.id);
      if (!marker) {
        marker = new Feature({
          geometry: new Point(projected),
          kind: 'unit',
          unitId: item.id,
        });
        featureMap.set(item.id, marker);
        unitsSource.addFeature(marker);
      } else {
        marker.getGeometry()?.setCoordinates(projected);
      }
      marker.setStyle(createV2UnitMarkerStyle(item, baseColor, item.id === selectedUnitId));

      // Custom off-route approach line in Editor Mode
      if (!item.isLive && item.approachLine) {
        const line = new Feature({
          geometry: new LineString(item.approachLine.map((pt) => fromLonLat(pt))),
        });
        line.setStyle(
          new Style({
            stroke: new Stroke({ color: hexToRgba(baseColor, 0.8), width: 2, lineDash: [4, 4] }),
            zIndex: 16,
          })
        );
        startsSource.addFeature(line);
      }

      // Dual concentric rings (both ON by default for active units in wargame, or selected unit in editor)
      const isTerminal = item.status === 'arrived' || item.status === 'defeated';
      const shouldShowRings =
        mode === 'wargame' &&
        !isTerminal &&
        (item.isLive || item.id === selectedUnitId || !selectedUnitId);

      if (shouldShowRings) {
        if (overlays.showDetectionRings && item.detectionRange > 0) {
          const dRing = new Feature({
            geometry: circular(item.position, item.detectionRange, 64).transform(
              'EPSG:4326',
              'EPSG:3857'
            ),
          });
          dRing.setStyle(createDetectionRingStyle(baseColor, item.status));
          ringsSource.addFeature(dRing);
        }
        if (overlays.showAttackRings && item.attackRange > 0) {
          const aRing = new Feature({
            geometry: circular(item.position, item.attackRange, 48).transform(
              'EPSG:4326',
              'EPSG:3857'
            ),
          });
          aRing.setStyle(createAttackRingStyle(baseColor, item.status));
          ringsSource.addFeature(aRing);
        }
      }
    }

    // Remove stale unit features
    for (const [id, feat] of featureMap.entries()) {
      if (!activeIds.has(id)) {
        unitsSource.removeFeature(feat);
        featureMap.delete(id);
      }
    }

    // Firing beams
    if (overlays.showFiringLines && mode === 'wargame') {
      for (const item of items) {
        if (item.status !== 'engaging' || !item.engagingTargetId) continue;
        const targetPos = posById.get(item.engagingTargetId);
        if (!targetPos) continue;
        const beam = new Feature({
          geometry: new LineString([fromLonLat(item.position), fromLonLat(targetPos)]),
        });
        beam.setStyle(
          new Style({
            stroke: new Stroke({ color: '#ff3b30', width: 2.5, lineDash: [6, 4] }),
            zIndex: 44,
          })
        );
        firingSource.addFeature(beam);
      }
    }
  }, [
    isV2,
    effectiveWorkspaceMode,
    bases,
    routes,
    unitConfigs,
    liveUnits,
    selectedUnitId,
    mode,
    overlays.showDetectionRings,
    overlays.showAttackRings,
    overlays.showFiringLines,
  ]);

  const demStatusPill = useMemo(() => {
    if (!isV2) return null;
    if (
      elevationGrid &&
      Number.isFinite(elevationGrid.minElev) &&
      Number.isFinite(elevationGrid.maxElev)
    ) {
      if (demWarning) {
        return {
          tone: 'warn',
          text: `⚠ ${demWarning}`,
        };
      }
      return {
        tone: 'ok',
        text: `DEM: ${Math.round(elevationGrid.minElev)}–${Math.round(elevationGrid.maxElev)} m`,
      };
    }
    return {
      tone: 'warn',
      text: 'No DEM loaded — running in flat-ground mode',
    };
  }, [isV2, elevationGrid, demWarning]);

  return (
    <div className={`map-wrapper${isV2 ? ' map-wrapper--v2' : ''}`}>
      <div className="map-status-stack">
        <div
          className={`terrain-banner terrain-banner--${status.state}`}
          role="status"
          aria-live="polite"
        >
          <span className="terrain-banner__dot" aria-hidden="true" />
          <span className="terrain-banner__text">{status.message}</span>
        </div>

        {isV2 && demStatusPill && (
          <div className={`dem-pill dem-pill--${demStatusPill.tone}`} role="status">
            <span className="dem-pill__dot" aria-hidden="true" />
            <span>{demStatusPill.text}</span>
          </div>
        )}

        {isV2 && (
          <div className="cursor-readout-pill" ref={cursorReadoutRef}>
            — , — · Flat
          </div>
        )}
      </div>

      {isV2 && effectiveWorkspaceMode === 'editor' && (
        <EditorToolbar
          activeTool={activeTool}
          onChangeTool={onChangeTool}
          bases={bases || []}
          unitConfigs={unitConfigs || []}
          routeDraft={routeDraft}
          onUpdateRouteDraft={onUpdateRouteDraft}
          onUndoRouteWaypoint={onUndoRouteWaypoint}
          onClearRouteWaypoints={onClearRouteWaypoints}
          onFinishRouteDraft={() => onFinishRouteDraft?.()}
          onCancelRouteDraft={onCancelRouteDraft}
          pickStartUnitId={pickStartUnitId}
          onChangePickStartUnit={onChangePickStartUnit}
          onClearCustomStart={onClearCustomStart}
        />
      )}

      <div ref={containerRef} className="map-canvas" aria-label="Interactive tactical map" />

      {isV2 && (
        <div className="map-legend-pill">
          <button
            type="button"
            className="map-legend-pill__header"
            onClick={() => setLegendExpanded((v) => !v)}
          >
            <span>Overlays</span>
            <span>{legendExpanded ? '▾' : '▸'}</span>
          </button>
          {legendExpanded && (
            <div className="map-legend-pill__body">
              <label className="map-legend-pill__row">
                <input
                  type="checkbox"
                  checked={overlays.showDetectionRings}
                  onChange={() => toggleOverlay('showDetectionRings')}
                />
                <span className="legend-swatch legend-swatch--detect" aria-hidden="true" />
                <span>Detection Rings</span>
              </label>
              <label className="map-legend-pill__row">
                <input
                  type="checkbox"
                  checked={overlays.showAttackRings}
                  onChange={() => toggleOverlay('showAttackRings')}
                />
                <span className="legend-swatch legend-swatch--attack" aria-hidden="true" />
                <span>Attack Rings</span>
              </label>
              <label className="map-legend-pill__row">
                <input
                  type="checkbox"
                  checked={overlays.showFiringLines}
                  onChange={() => toggleOverlay('showFiringLines')}
                />
                <span className="legend-swatch legend-swatch--fire" aria-hidden="true" />
                <span>Firing Lines</span>
              </label>
              <label className="map-legend-pill__row">
                <input
                  type="checkbox"
                  checked={overlays.showBaseLabels}
                  onChange={() => toggleOverlay('showBaseLabels')}
                />
                <span className="legend-swatch legend-swatch--base" aria-hidden="true" />
                <span>Base Labels</span>
              </label>
              <label className="map-legend-pill__row">
                <input
                  type="checkbox"
                  checked={overlays.showRouteLabels}
                  onChange={() => toggleOverlay('showRouteLabels')}
                />
                <span className="legend-swatch legend-swatch--route" aria-hidden="true" />
                <span>Route Labels</span>
              </label>
              {isValidExtent(visualLayer?.extentLonLat) && (
                <button
                  type="button"
                  className="map-legend-pill__fit"
                  onClick={fitToCurrentExtent}
                >
                  Fit Layer Extent
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
