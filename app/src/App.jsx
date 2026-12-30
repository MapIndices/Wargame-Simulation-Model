import { useEffect, useMemo, useRef, useState } from 'react';
import CommandBar from './components/CommandBar.jsx';
import GeoServerSheet from './components/GeoServerSheet.jsx';
import MapView from './components/MapView.jsx';
import SetupPanel from './components/SetupPanel.jsx';
import PlaybackPanel from './components/PlaybackPanel.jsx';
import RunHistory from './components/RunHistory.jsx';
import { getGeoServerLayerName, TERRAIN_LAYERS } from './scenarios/terrainLayers.js';
import {
  discoverGeoServerLayers,
  normalizeGeoServerUrl,
} from './services/geoserverCapabilities.js';
import { fetchGeoServerDemGrid } from './services/demLoader.js';
import { computeScenarioBbox } from './engine/dem.js';
import { validateScenarioV2 } from './engine/validation.js';
import {
  createRunFromSnapshotV2,
  createRunStateV2,
  tickV2,
} from './engine/simulationV2.js';
import {
  addBase,
  addRoute,
  addUnit,
  buildYosemiteSampleScenario,
  createBlankScenario,
  createUnitProfileV2,
  deleteBase,
  deleteRoute,
  deleteUnit,
  getBaseDependencies,
  moveBase,
  setBaseRelation,
  setUnitCustomStartPoint,
  setUnitFriendlyOverride,
  updateBase,
  updateRoute,
  updateUnit,
} from './engine/scenarioEditor.js';
import rawYosemiteGeoJson from './data/yosemite-routes.geojson?raw';
import './App.css';

const PARSED_YOSEMITE_GEOJSON = JSON.parse(rawYosemiteGeoJson);
const DEFAULT_SECONDARY_KEY = 'secondary:usgs-shaded-relief';
const DEFAULT_GEOSERVER_URL = 'http://localhost:8080/geoserver';

function randomSeed() {
  return Math.floor(Math.random() * 2147483646) + 1;
}

function summarizeRun(state) {
  if (!state) return 'Not started';
  if (!state.completed) {
    return state.tick === 0 ? 'Ready at t=0s' : `In progress (t=${state.tick}s)`;
  }
  const arrived = state.units.filter((u) => u.status === 'arrived').length;
  const defeated = state.units.filter((u) => u.status === 'defeated').length;
  return `Done t=${state.tick}s · ${arrived} arrived · ${defeated} defeated`;
}

function snapshotToScenario(snapshot) {
  return {
    id: snapshot.runId || 'scenario-1',
    visualLayerName: snapshot.visualLayerName || null,
    demLayerName: snapshot.demLayerName || null,
    bases: snapshot.bases.map((b) => ({ ...b, coordinates: [...b.coordinates] })),
    baseRelations: JSON.parse(JSON.stringify(snapshot.baseRelations || {})),
    routes: snapshot.routes.map((r) => ({
      ...r,
      coordinates: r.coordinates.map((pt) => [...pt]),
    })),
    unitConfigs: snapshot.unitConfigs.map((u) => ({
      ...u,
      customStartPoint: u.customStartPoint ? [...u.customStartPoint] : null,
      friendlyBaseOverrides: { ...(u.friendlyBaseOverrides || {}) },
      profile: { ...u.profile },
    })),
  };
}

export default function App() {
  const runCounterRef = useRef(0);
  const scenarioRef = useRef(null);
  const demCropAbortRef = useRef(null);

  const [workspaceMode, setWorkspaceMode] = useState('editor');
  const [leftInspectorOpen, setLeftInspectorOpen] = useState(true);
  const [inspectorTab, setInspectorTab] = useState('bases');

  // GeoServer connection & discovered layers
  const [geoserverConnection, setGeoserverConnection] = useState({
    baseUrl: DEFAULT_GEOSERVER_URL,
    useProxy: true,
    username: '',
    password: '',
    status: 'disconnected',
    error: null,
  });
  const [discoveredLayers, setDiscoveredLayers] = useState([]);
  const [wcsInfo, setWcsInfo] = useState({ available: null, error: null });
  const [isGeoServerSheetOpen, setIsGeoServerSheetOpen] = useState(false);
  const [selectedVisualKey, setSelectedVisualKey] = useState(DEFAULT_SECONDARY_KEY);
  const [selectedDemLayerName, setSelectedDemLayerName] = useState(null);
  const [demState, setDemState] = useState({
    status: 'none',
    grid: null,
    error: null,
    warning: null,
    cropped: false,
  });

  // Blank in-memory scenario per GeoServer layer (no localStorage auto-save)
  const [scenario, setScenario] = useState(() =>
    createBlankScenario({ visualLayerName: null, demLayerName: null })
  );
  scenarioRef.current = scenario;

  // Editor state
  const [activeTool, setActiveTool] = useState('select');
  const [routeDraft, setRouteDraft] = useState({
    fromBaseId: '',
    toBaseId: '',
    waypoints: [],
    terrain: 'flat',
    oneWay: false,
    drawMode: 'freehand',
  });
  const [pickStartUnitId, setPickStartUnitId] = useState(null);
  const [selectedBaseId, setSelectedBaseId] = useState(null);
  const [selectedRouteId, setSelectedRouteId] = useState(null);
  const [selectedUnitId, setSelectedUnitId] = useState(null);
  const [pendingDeleteBaseId, setPendingDeleteBaseId] = useState(null);

  // Simulation state
  const [mode, setMode] = useState('wargame');
  const [seed, setSeed] = useState(1337);
  const [playbackSpeed, setPlaybackSpeed] = useState(5);
  const [isPlaying, setIsPlaying] = useState(false);
  const [runState, setRunState] = useState(null);
  const [runHistory, setRunHistory] = useState([]);

  // Map overlay toggles (all ON by default)
  const [overlayOptions, setOverlayOptions] = useState({
    showDetectionRings: true,
    showAttackRings: true,
    showFiringLines: true,
    showBaseLabels: true,
    showRouteLabels: true,
  });

  const scenarioValidation = useMemo(
    () => validateScenarioV2(scenario, mode),
    [scenario, mode]
  );

  const isLocked = isPlaying || (workspaceMode === 'simulation' && Boolean(runState && runState.tick > 0));

  const visualLayer = useMemo(() => {
    if (selectedVisualKey === 'offline') return null;

    if (selectedVisualKey.startsWith('geoserver:')) {
      const layerName = selectedVisualKey.slice('geoserver:'.length);
      const discovered = discoveredLayers.find((l) => l.name === layerName);
      if (discovered) {
        return {
          sourceType: 'geoserver',
          name: discovered.name,
          title: discovered.title || discovered.name,
          extentLonLat: discovered.extentLonLat || null,
        };
      }
      return {
        sourceType: 'geoserver',
        name: layerName,
        title: layerName,
        extentLonLat: null,
      };
    }

    if (selectedVisualKey.startsWith('secondary:')) {
      const id = selectedVisualKey.slice('secondary:'.length);
      const found = TERRAIN_LAYERS.find((l) => l.id === id);
      if (found) {
        return {
          sourceType: 'secondary',
          ...found,
        };
      }
    }

    return null;
  }, [selectedVisualKey, discoveredLayers]);

  // Helper to connect and discover layers from any GeoServer host
  const connectToGeoServer = async (draft, { silent = false, signal = undefined } = {}) => {
    let normalized;
    try {
      normalized = normalizeGeoServerUrl(draft.baseUrl);
    } catch (err) {
      if (!silent) {
        setGeoserverConnection((prev) => ({
          ...prev,
          ...draft,
          status: 'error',
          error: err.message,
        }));
      }
      return;
    }

    const nextConn = {
      baseUrl: normalized,
      useProxy: draft.useProxy !== false,
      username: draft.username || '',
      password: draft.password || '',
    };

    if (!silent) {
      setGeoserverConnection({ ...nextConn, status: 'connecting', error: null });
    }

    const result = await discoverGeoServerLayers(nextConn, { signal });
    if (signal?.aborted) return;

    if (!result.ok) {
      setGeoserverConnection({
        ...nextConn,
        status: silent ? 'disconnected' : 'error',
        error: silent ? null : result.error,
      });
      return;
    }

    setGeoserverConnection({ ...nextConn, status: 'connected', error: null });
    setDiscoveredLayers(result.layers);
    setWcsInfo({ available: result.wcsAvailable, error: result.wcsError });

    const wmsLayers = result.layers.filter((l) => l.hasWms);
    if (wmsLayers.length > 0 && (!silent || selectedVisualKey === DEFAULT_SECONDARY_KEY)) {
      const preferredName = getGeoServerLayerName();
      const preferred = wmsLayers.find((l) => l.name === preferredName) || wmsLayers[0];
      setSelectedVisualKey(`geoserver:${preferred.name}`);
      if (!silent || scenarioRef.current.bases.length === 0) {
        setScenario((prev) => ({ ...prev, visualLayerName: preferred.name }));
      }
    }

    if (!selectedDemLayerName) {
      const demCandidate = result.layers.find(
        (l) => l.hasWcs && /dem|elev|srtm|dtm/i.test(l.name)
      );
      if (demCandidate) {
        setSelectedDemLayerName(demCandidate.name);
      }
    }
  };

  // Silent startup probe of default local GeoServer (falls back gracefully to USGS backdrop).
  useEffect(() => {
    const controller = new AbortController();
    connectToGeoServer(
      { baseUrl: DEFAULT_GEOSERVER_URL, useProxy: true, username: '', password: '' },
      { silent: true, signal: controller.signal }
    );
    return () => controller.abort();
  }, []);

  // Single-fetch WCS DEM loader (never fetches inside tick()).
  useEffect(() => {
    demCropAbortRef.current?.abort();
    if (!selectedDemLayerName) {
      setDemState({ status: 'none', grid: null, error: null, warning: null, cropped: false });
      return undefined;
    }

    const descriptor = discoveredLayers.find((l) => l.name === selectedDemLayerName) || {
      name: selectedDemLayerName,
      wcsId: selectedDemLayerName.replace(/:/g, '__'),
      extentLonLat: null,
    };

    const controller = new AbortController();
    setDemState((prev) => ({
      ...prev,
      status: 'loading',
      error: null,
      warning: null,
      cropped: false,
    }));

    fetchGeoServerDemGrid(geoserverConnection, descriptor, {
      maxSize: 512,
      signal: controller.signal,
    }).then((res) => {
      if (controller.signal.aborted) return;
      if (res.ok) {
        setDemState({
          status: 'loaded',
          grid: res.grid,
          error: null,
          warning: res.warning || null,
          cropped: false,
        });
      } else {
        setDemState({
          status: 'error',
          grid: null,
          error: res.error,
          warning: null,
          cropped: false,
        });
      }
    });

    return () => {
      controller.abort();
      demCropAbortRef.current?.abort();
    };
  }, [
    selectedDemLayerName,
    geoserverConnection.baseUrl,
    geoserverConnection.useProxy,
    geoserverConnection.username,
    geoserverConnection.password,
    discoveredLayers,
  ]);

  const handleCropDemToScenario = () => {
    if (!selectedDemLayerName) return;
    const cropBboxLonLat = computeScenarioBbox(scenario, 2000);
    if (!cropBboxLonLat) return;

    demCropAbortRef.current?.abort();
    const controller = new AbortController();
    demCropAbortRef.current = controller;

    const descriptor = discoveredLayers.find((l) => l.name === selectedDemLayerName) || {
      name: selectedDemLayerName,
      wcsId: selectedDemLayerName.replace(/:/g, '__'),
      extentLonLat: null,
    };

    setDemState((prev) => ({ ...prev, status: 'loading', error: null }));

    fetchGeoServerDemGrid(geoserverConnection, descriptor, {
      maxSize: 512,
      signal: controller.signal,
      cropBboxLonLat,
    }).then((res) => {
      if (controller.signal.aborted) return;
      if (res.ok) {
        setDemState({
          status: 'loaded',
          grid: res.grid,
          error: null,
          warning: res.warning || null,
          cropped: true,
        });
      } else {
        setDemState((prev) => ({ ...prev, status: 'error', error: res.error }));
      }
    });
  };

  // Playback interval timer driving pure tickV2(prev, demState.grid).
  useEffect(() => {
    if (!isPlaying || !runState || runState.completed || !scenarioValidation.valid) {
      return undefined;
    }

    const intervalMs = Math.max(50, Math.round(1000 / playbackSpeed));
    const timerId = setInterval(() => {
      setRunState((prev) => {
        if (!prev || prev.completed) return prev;
        return tickV2(prev, demState.grid);
      });
    }, intervalMs);

    return () => clearInterval(timerId);
  }, [isPlaying, playbackSpeed, runState?.completed, scenarioValidation.valid, demState.grid]);

  // Auto-stop playing once all units reach terminal statuses.
  useEffect(() => {
    if (runState?.completed && isPlaying) {
      setIsPlaying(false);
    }
  }, [runState?.completed, isPlaying]);

  // Keep RunHistory summary synced with live runState.
  useEffect(() => {
    if (!runState) return;
    setRunHistory((prev) =>
      prev.map((entry) =>
        entry.snapshot.runId === runState.snapshot.runId
          ? { ...entry, summary: summarizeRun(runState) }
          : entry
      )
    );
  }, [runState]);

  const clearEditorSelections = () => {
    setSelectedBaseId(null);
    setSelectedRouteId(null);
    setSelectedUnitId(null);
    setPendingDeleteBaseId(null);
    setPickStartUnitId(null);
    setRouteDraft((prev) => ({
      fromBaseId: '',
      toBaseId: '',
      waypoints: [],
      terrain: 'flat',
      oneWay: false,
      drawMode: prev?.drawMode || 'freehand',
    }));
  };

  // Switching GeoServer visual layer resets scenario to a fresh blank in-memory canvas.
  const handleSelectVisualKey = (nextKey) => {
    setSelectedVisualKey(nextKey);
    if (nextKey.startsWith('geoserver:')) {
      const layerName = nextKey.slice('geoserver:'.length);
      if (layerName !== scenario.visualLayerName) {
        setIsPlaying(false);
        setRunState(null);
        clearEditorSelections();
        setActiveTool('select');
        setScenario(
          createBlankScenario({
            visualLayerName: layerName,
            demLayerName: selectedDemLayerName,
          })
        );
      }
    }
  };

  const handleUseVisualLayerFromSheet = (layer) => {
    handleSelectVisualKey(`geoserver:${layer.name}`);
  };

  const handleUseDemLayerFromSheet = (layer) => {
    setSelectedDemLayerName(layer.name);
    setScenario((prev) => ({ ...prev, demLayerName: layer.name }));
  };

  const startFreshRun = ({ nextScenario = scenario, nextMode = mode, nextSeed = seed, label = null } = {}) => {
    const val = validateScenarioV2(nextScenario, nextMode);
    if (!val.valid) return null;

    setIsPlaying(false);
    runCounterRef.current += 1;
    const num = runCounterRef.current;
    const runId = `run-${num}`;
    const parsedSeed = Number.isFinite(Number(nextSeed)) ? Number(nextSeed) : 1337;

    const fresh = createRunStateV2({
      scenario: nextScenario,
      mode: nextMode,
      seed: parsedSeed,
      elevationGrid: demState.grid,
      runId,
    });

    setRunState(fresh);
    setRunHistory((prev) => [
      {
        label: label || `Run #${num}`,
        snapshot: fresh.snapshot,
        summary: 'Ready at t=0s',
      },
      ...prev,
    ]);
    return fresh;
  };

  const handleChangeWorkspaceMode = (nextMode) => {
    if (nextMode === workspaceMode) return;
    if (nextMode === 'simulation') {
      setActiveTool('select');
      setRouteDraft((prev) => ({
        fromBaseId: '',
        toBaseId: '',
        waypoints: [],
        terrain: 'flat',
        oneWay: false,
        drawMode: prev?.drawMode || 'freehand',
      }));
      setWorkspaceMode('simulation');
      if (scenarioValidation.valid && (!runState || runState.tick === 0)) {
        startFreshRun({ nextScenario: scenario, nextMode: mode, nextSeed: seed });
      }
    } else {
      setIsPlaying(false);
      setWorkspaceMode('editor');
    }
  };

  const handleLoadYosemiteSample = () => {
    setIsPlaying(false);
    const sample = buildYosemiteSampleScenario(PARSED_YOSEMITE_GEOJSON);
    sample.demLayerName = selectedDemLayerName;
    setScenario(sample);
    setMode('wargame');
    clearEditorSelections();
    setActiveTool('select');
    // Match Yosemite layer if connected GeoServer publishes it, else use USGS Shaded Relief.
    const yosemiteName = getGeoServerLayerName();
    const hasGeoServerYosemite = discoveredLayers.some((l) => l.name === yosemiteName && l.hasWms);
    setSelectedVisualKey(
      hasGeoServerYosemite ? `geoserver:${yosemiteName}` : DEFAULT_SECONDARY_KEY
    );
    setRunState(null);
    if (workspaceMode === 'simulation') {
      startFreshRun({ nextScenario: sample, nextMode: 'wargame', nextSeed: seed, label: 'Yosemite Sample' });
    }
  };

  // --- Editor Handlers ---
  const handleAddBase = (lonLat) => {
    if (isLocked) return;
    const { scenario: nextSc, base } = addBase(scenario, { coordinates: lonLat });
    setScenario(nextSc);
    setSelectedBaseId(base.id);
    setSelectedRouteId(null);
    setSelectedUnitId(null);
    setInspectorTab('bases');
  };

  const handleMoveBase = (baseId, lonLat) => {
    if (isLocked) return;
    setScenario((prev) => moveBase(prev, baseId, lonLat));
  };

  const handleUpdateBase = (baseId, patch) => {
    if (isLocked) return;
    setScenario((prev) => updateBase(prev, baseId, patch));
  };

  const handleRequestDeleteBase = (baseId) => {
    if (isLocked) return;
    const deps = getBaseDependencies(scenario, baseId);
    if (deps.routes.length > 0 || deps.units.length > 0) {
      setPendingDeleteBaseId(baseId);
      setInspectorTab('bases');
      return;
    }
    setScenario((prev) => deleteBase(prev, baseId));
    if (selectedBaseId === baseId) setSelectedBaseId(null);
  };

  const handleConfirmDeleteBase = (baseId) => {
    if (isLocked) return;
    setScenario((prev) => deleteBase(prev, baseId));
    setPendingDeleteBaseId(null);
    if (selectedBaseId === baseId) setSelectedBaseId(null);
  };

  const handleClearScenario = () => {
    if (isLocked) return;
    setIsPlaying(false);
    setRunState(null);
    clearEditorSelections();
    setScenario(
      createBlankScenario({
        visualLayerName: visualLayer?.sourceType === 'geoserver' ? visualLayer.name : null,
        demLayerName: selectedDemLayerName,
      })
    );
  };

  const handleChangeBaseRelation = (fromBaseId, toBaseId, stance) => {
    if (isLocked) return;
    setScenario((prev) => setBaseRelation(prev, fromBaseId, toBaseId, stance));
  };

  const handleUpdateRouteDraft = (patch) => {
    setRouteDraft((prev) => ({ ...prev, ...patch }));
  };

  const handleUndoRouteWaypoint = () => {
    setRouteDraft((prev) => ({
      ...prev,
      waypoints: prev.waypoints.slice(0, -1),
    }));
  };

  const handleClearRouteWaypoints = () => {
    setRouteDraft((prev) => ({
      ...prev,
      waypoints: [],
    }));
  };

  const handleCancelRouteDraft = () => {
    setRouteDraft((prev) => ({
      fromBaseId: '',
      toBaseId: '',
      waypoints: [],
      terrain: 'flat',
      oneWay: false,
      drawMode: prev?.drawMode || 'freehand',
    }));
    setActiveTool('select');
  };

  const handleFinishRouteDraft = (overrideToBaseId = null, overrideWaypoints = null) => {
    if (isLocked) return;
    const fromBaseId = routeDraft.fromBaseId;
    const toBaseId = overrideToBaseId || routeDraft.toBaseId;
    const waypoints = Array.isArray(overrideWaypoints) ? overrideWaypoints : routeDraft.waypoints;
    if (!fromBaseId || !toBaseId || fromBaseId === toBaseId) return;

    try {
      const { scenario: nextSc, route } = addRoute(scenario, {
        fromBaseId,
        toBaseId,
        waypoints,
        terrain: routeDraft.terrain,
        oneWay: routeDraft.oneWay,
      });
      setScenario(nextSc);
      setSelectedRouteId(route.id);
      setInspectorTab('routes');
      setRouteDraft((prev) => ({
        fromBaseId: '',
        toBaseId: '',
        waypoints: [],
        terrain: 'flat',
        oneWay: false,
        drawMode: prev?.drawMode || 'freehand',
      }));
      setActiveTool('select');
    } catch {
      // Ignore degenerate zero-length drafts
    }
  };

  const handleUpdateRoute = (routeId, patch) => {
    if (isLocked) return;
    setScenario((prev) => updateRoute(prev, routeId, patch));
  };

  const handleDeleteRoute = (routeId) => {
    if (isLocked) return;
    setScenario((prev) => deleteRoute(prev, routeId));
    if (selectedRouteId === routeId) setSelectedRouteId(null);
  };

  const handleAddUnit = () => {
    if (isLocked || scenario.bases.length < 2) return null;
    const homeBase =
      scenario.bases.find((b) => b.id === selectedBaseId) || scenario.bases[0];
    const targetBase = scenario.bases.find((b) => b.id !== homeBase.id);
    if (!homeBase || !targetBase) return null;

    const { scenario: nextSc, unit } = addUnit(scenario, {
      homeBaseId: homeBase.id,
      targetBaseId: targetBase.id,
      preset: 'infantry',
    });
    setScenario(nextSc);
    setSelectedUnitId(unit.id);
    return unit.id;
  };

  const handleUpdateUnit = (unitId, patch) => {
    if (isLocked) return;
    setScenario((prev) => updateUnit(prev, unitId, patch));
  };

  const handleUpdateUnitProfileField = (unitId, field, rawValue) => {
    if (isLocked) return;
    setScenario((prev) =>
      updateUnit(prev, unitId, {
        profile: { preset: 'custom', [field]: rawValue },
      })
    );
  };

  const handleApplyUnitPreset = (unitId, presetId) => {
    if (isLocked) return;
    setScenario((prev) =>
      updateUnit(prev, unitId, { profile: createUnitProfileV2(presetId) })
    );
  };

  const handleDeleteUnit = (unitId) => {
    if (isLocked) return;
    setScenario((prev) => deleteUnit(prev, unitId));
    if (selectedUnitId === unitId) setSelectedUnitId(null);
    if (pickStartUnitId === unitId) setPickStartUnitId(null);
  };

  const handlePickStartOnMap = (unitId) => {
    if (isLocked) return;
    setSelectedUnitId(unitId);
    setPickStartUnitId(unitId);
    setWorkspaceMode('editor');
    setActiveTool('pick-start');
  };

  const handleSetCustomStart = (unitId, lonLat) => {
    if (isLocked) return;
    setScenario((prev) => setUnitCustomStartPoint(prev, unitId, lonLat));
    setSelectedUnitId(unitId);
    setActiveTool('select');
  };

  const handleClearCustomStart = (unitId) => {
    if (isLocked) return;
    setScenario((prev) => setUnitCustomStartPoint(prev, unitId, null));
  };

  const handleChangeUnitFriendlyOverride = (unitId, otherBaseId, stanceOrNull) => {
    if (isLocked) return;
    setScenario((prev) => setUnitFriendlyOverride(prev, unitId, otherBaseId, stanceOrNull));
  };

  // --- Playback Handlers ---
  const handlePlay = () => {
    if (!scenarioValidation.valid) return;
    if (!runState) {
      startFreshRun();
    }
    setIsPlaying(true);
  };

  const handleStep = () => {
    if (!scenarioValidation.valid || isPlaying) return;
    const baseState = runState || startFreshRun();
    if (!baseState || baseState.completed) return;
    setRunState((prev) => tickV2(prev || baseState, demState.grid));
  };

  const handleReset = () => {
    if (!runState) return;
    setIsPlaying(false);
    const restored = createRunFromSnapshotV2(runState.snapshot, demState.grid);
    setRunState(restored);
  };

  const handleNewRun = () => {
    const nextSeed = randomSeed();
    setSeed(nextSeed);
    startFreshRun({ nextSeed });
  };

  const handleReplayFromHistory = (snapshot) => {
    setIsPlaying(false);
    const restoredScenario = snapshotToScenario(snapshot);
    setScenario(restoredScenario);
    setMode(snapshot.mode);
    setSeed(snapshot.seed);
    setRunState(createRunFromSnapshotV2(snapshot, demState.grid));
    setWorkspaceMode('simulation');
  };

  const handleChangeMode = (nextMode) => {
    if (isLocked) return;
    setMode(nextMode);
    if (workspaceMode === 'simulation' && validateScenarioV2(scenario, nextMode).valid) {
      startFreshRun({ nextScenario: scenario, nextMode, nextSeed: seed });
    }
  };

  const bodyClass = `app-body app-body--${workspaceMode}${
    workspaceMode === 'simulation' && !leftInspectorOpen ? ' is-left-collapsed' : ''
  }`;
  const showLeftSidebar = workspaceMode === 'editor' || leftInspectorOpen;

  return (
    <div className="app-shell">
      <CommandBar
        workspaceMode={workspaceMode}
        onChangeWorkspaceMode={handleChangeWorkspaceMode}
        geoserverConnection={geoserverConnection}
        onOpenGeoServerSheet={() => setIsGeoServerSheetOpen(true)}
        discoveredLayers={discoveredLayers}
        selectedVisualKey={selectedVisualKey}
        onSelectVisualKey={handleSelectVisualKey}
        selectedDemLayerName={selectedDemLayerName}
        onSelectDemLayerName={(name) => {
          setSelectedDemLayerName(name);
          setScenario((prev) => ({ ...prev, demLayerName: name }));
        }}
        demState={demState}
        canCropDem={Boolean(selectedDemLayerName && scenario.bases.length > 0)}
        onCropDemToScenario={handleCropDemToScenario}
        mode={mode}
        onChangeMode={handleChangeMode}
        modeLocked={isLocked}
        onLoadYosemiteSample={handleLoadYosemiteSample}
        leftInspectorOpen={leftInspectorOpen}
        onToggleLeftInspector={() => setLeftInspectorOpen((v) => !v)}
      />

      <div className={bodyClass}>
        {showLeftSidebar && (
          <aside className="sidebar sidebar--left" aria-label="Scenario inspector">
            <SetupPanel
              activeTab={inspectorTab}
              onChangeTab={setInspectorTab}
              scenario={scenario}
              scenarioValidation={scenarioValidation}
              elevationGrid={demState.grid}
              mode={mode}
              locked={isLocked}
              selectedBaseId={selectedBaseId}
              selectedRouteId={selectedRouteId}
              selectedUnitId={selectedUnitId}
              pendingDeleteBaseId={pendingDeleteBaseId}
              onSelectBase={(id) => {
                setSelectedBaseId(id);
                setSelectedRouteId(null);
                setSelectedUnitId(null);
              }}
              onUpdateBase={handleUpdateBase}
              onRequestDeleteBase={handleRequestDeleteBase}
              onConfirmDeleteBase={handleConfirmDeleteBase}
              onCancelDeleteBase={() => setPendingDeleteBaseId(null)}
              onStartPlaceBase={() => {
                setWorkspaceMode('editor');
                setActiveTool('add-base');
              }}
              onClearScenario={handleClearScenario}
              onChangeBaseRelation={handleChangeBaseRelation}
              onStartDrawRoute={() => {
                setWorkspaceMode('editor');
                setActiveTool('draw-route');
                setRouteDraft((prev) => ({
                  fromBaseId: selectedBaseId || scenario.bases[0]?.id || '',
                  toBaseId: '',
                  waypoints: [],
                  terrain: 'flat',
                  oneWay: false,
                  drawMode: prev?.drawMode || 'freehand',
                }));
              }}
              onSelectRoute={(id) => {
                setSelectedRouteId(id);
                setSelectedBaseId(null);
              }}
              onUpdateRoute={handleUpdateRoute}
              onDeleteRoute={handleDeleteRoute}
              onAddUnit={handleAddUnit}
              onSelectUnit={(id) => {
                setSelectedUnitId(id);
              }}
              onUpdateUnit={handleUpdateUnit}
              onUpdateUnitProfileField={handleUpdateUnitProfileField}
              onApplyUnitPreset={handleApplyUnitPreset}
              onDeleteUnit={handleDeleteUnit}
              onPickStartOnMap={handlePickStartOnMap}
              onClearCustomStart={handleClearCustomStart}
              onChangeUnitFriendlyOverride={handleChangeUnitFriendlyOverride}
            />

            {workspaceMode === 'simulation' && (
              <RunHistory
                history={runHistory}
                activeRunId={runState?.snapshot?.runId}
                onSelectRun={handleReplayFromHistory}
              />
            )}
          </aside>
        )}

        <main className="map-panel">
          <MapView
            simulateOffline={selectedVisualKey === 'offline'}
            workspaceMode={workspaceMode}
            geoserverConnection={geoserverConnection}
            visualLayer={visualLayer}
            elevationGrid={demState.grid}
            demWarning={demState.warning}
            bases={scenario.bases}
            routes={scenario.routes}
            unitConfigs={scenario.unitConfigs}
            liveUnits={runState?.units || null}
            mode={workspaceMode === 'simulation' && runState ? runState.mode : mode}
            selectedBaseId={selectedBaseId}
            selectedRouteId={selectedRouteId}
            selectedUnitId={selectedUnitId}
            activeTool={activeTool}
            onChangeTool={(tool) => {
              setActiveTool(tool);
              if (tool !== 'draw-route') {
                setRouteDraft((prev) => ({
                  fromBaseId: '',
                  toBaseId: '',
                  waypoints: [],
                  terrain: 'flat',
                  oneWay: false,
                  drawMode: prev?.drawMode || 'freehand',
                }));
              }
            }}
            routeDraft={routeDraft}
            onUpdateRouteDraft={handleUpdateRouteDraft}
            onUndoRouteWaypoint={handleUndoRouteWaypoint}
            onClearRouteWaypoints={handleClearRouteWaypoints}
            onFinishRouteDraft={handleFinishRouteDraft}
            onCancelRouteDraft={handleCancelRouteDraft}
            pickStartUnitId={pickStartUnitId}
            onChangePickStartUnit={setPickStartUnitId}
            onClearCustomStart={handleClearCustomStart}
            onAddBase={handleAddBase}
            onMoveBase={handleMoveBase}
            onSelectBase={(id) => {
              setSelectedBaseId(id);
              setInspectorTab('bases');
            }}
            onDeleteBase={handleRequestDeleteBase}
            onSelectRoute={(id) => {
              setSelectedRouteId(id);
              setInspectorTab('routes');
            }}
            onDeleteRoute={handleDeleteRoute}
            onSelectUnit={(id) => {
              setSelectedUnitId(id);
              setInspectorTab('units');
            }}
            onSetCustomStart={handleSetCustomStart}
            overlayOptions={overlayOptions}
            onChangeOverlayOptions={setOverlayOptions}
          />
        </main>

        {workspaceMode === 'simulation' && (
          <aside className="sidebar sidebar--right" aria-label="Simulation controls and telemetry">
            <PlaybackPanel
              runState={runState}
              scenarioValidation={scenarioValidation}
              isPlaying={isPlaying}
              playbackSpeed={playbackSpeed}
              seed={seed}
              selectedUnitId={selectedUnitId}
              onSelectUnit={setSelectedUnitId}
              onChangeSeed={(val) => setSeed(val === '' ? '' : Number(val))}
              onRandomizeSeed={() => setSeed(randomSeed())}
              onPlay={handlePlay}
              onPause={() => setIsPlaying(false)}
              onStep={handleStep}
              onReset={handleReset}
              onNewRun={handleNewRun}
              onChangeSpeed={setPlaybackSpeed}
              onOpenEditor={() => setWorkspaceMode('editor')}
            />
          </aside>
        )}
      </div>

      <GeoServerSheet
        open={isGeoServerSheetOpen}
        connection={geoserverConnection}
        discoveredLayers={discoveredLayers}
        wcsAvailable={wcsInfo.available}
        wcsError={wcsInfo.error}
        selectedVisualName={visualLayer?.sourceType === 'geoserver' ? visualLayer.name : null}
        selectedDemName={selectedDemLayerName}
        onClose={() => setIsGeoServerSheetOpen(false)}
        onConnect={(draft) => connectToGeoServer(draft, { silent: false })}
        onUseVisualLayer={handleUseVisualLayerFromSheet}
        onUseDemLayer={handleUseDemLayerFromSheet}
      />
    </div>
  );
}
