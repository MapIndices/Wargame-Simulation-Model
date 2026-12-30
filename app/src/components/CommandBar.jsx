import { TERRAIN_LAYERS } from '../scenarios/terrainLayers.js';
import './CommandBar.css';

export default function CommandBar({
  workspaceMode,
  onChangeWorkspaceMode,
  geoserverConnection,
  onOpenGeoServerSheet,
  discoveredLayers = [],
  selectedVisualKey,
  onSelectVisualKey,
  selectedDemLayerName,
  onSelectDemLayerName,
  demState,
  canCropDem = false,
  onCropDemToScenario,
  mode,
  onChangeMode,
  modeLocked = false,
  onLoadYosemiteSample,
  leftInspectorOpen = true,
  onToggleLeftInspector,
}) {
  const wmsLayers = discoveredLayers.filter((l) => l.hasWms);
  const wcsFirstLayers = [...discoveredLayers].sort(
    (a, b) => Number(Boolean(b.hasWcs)) - Number(Boolean(a.hasWcs))
  );
  const secondaryLayers = TERRAIN_LAYERS.filter((l) => !l.isLocalGeoServer);

  const gsStatus = geoserverConnection?.status || 'disconnected';
  const gsLabel =
    gsStatus === 'connected'
      ? 'GeoServer'
      : gsStatus === 'connecting'
        ? 'Connecting…'
        : gsStatus === 'error'
          ? 'GeoServer Error'
          : 'GeoServer';

  const demBadge = (() => {
    if (demState?.status === 'loading') {
      return { tone: 'loading', text: 'DEM Loading…' };
    }
    if (
      demState?.grid &&
      Number.isFinite(demState.grid.minElev) &&
      Number.isFinite(demState.grid.maxElev)
    ) {
      return {
        tone: demState.warning ? 'warn' : 'ok',
        text: `DEM ${Math.round(demState.grid.minElev)}–${Math.round(demState.grid.maxElev)} m${
          demState.cropped ? ' · Cropped' : ''
        }${demState.warning ? ' ⚠' : ''}`,
      };
    }
    return { tone: 'warn', text: 'Flat Mode' };
  })();

  return (
    <header className="cmd-bar">
      <div className="segmented segmented--workspace" role="group" aria-label="Workspace mode">
        <button
          type="button"
          className={`segmented__btn is-workspace${workspaceMode === 'editor' ? ' is-active' : ''}`}
          onClick={() => onChangeWorkspaceMode?.('editor')}
        >
          Editor
        </button>
        <button
          type="button"
          className={`segmented__btn is-workspace${workspaceMode === 'simulation' ? ' is-active' : ''}`}
          onClick={() => onChangeWorkspaceMode?.('simulation')}
        >
          Simulation
        </button>
      </div>

      <button
        type="button"
        className={`cmd-pill cmd-pill--gs is-${gsStatus}`}
        onClick={onOpenGeoServerSheet}
        title={geoserverConnection?.baseUrl || 'Configure GeoServer connection'}
      >
        <span className="cmd-pill__dot" aria-hidden="true" />
        <span>{gsLabel}</span>
      </button>

      <div className="cmd-bar__selectors">
        <label className="cmd-select-wrap">
          <span>Map</span>
          <select
            value={selectedVisualKey}
            onChange={(e) => onSelectVisualKey?.(e.target.value)}
            aria-label="Visual map layer"
          >
            {wmsLayers.length > 0 && (
              <optgroup label="GeoServer Layers">
                {wmsLayers.map((layer) => (
                  <option key={layer.name} value={`geoserver:${layer.name}`}>
                    {layer.title || layer.name} ({layer.name})
                  </option>
                ))}
              </optgroup>
            )}
            <optgroup label="Secondary Backdrops">
              {secondaryLayers.map((layer) => (
                <option key={layer.id} value={`secondary:${layer.id}`}>
                  {layer.label}
                </option>
              ))}
              <option value="offline">Offline / Blank Canvas</option>
            </optgroup>
          </select>
        </label>

        <label className="cmd-select-wrap">
          <span>DEM</span>
          <select
            value={selectedDemLayerName || ''}
            onChange={(e) => onSelectDemLayerName?.(e.target.value || null)}
            aria-label="DEM elevation layer"
          >
            <option value="">None (Flat-Ground Mode)</option>
            {wcsFirstLayers.map((layer) => (
              <option key={layer.name} value={layer.name}>
                {layer.title || layer.name}
                {layer.hasWcs ? ' (WCS)' : ''}
              </option>
            ))}
          </select>
        </label>

        <span
          className={`cmd-dem-pill is-${demBadge.tone}`}
          title={demState?.warning || demState?.error || demBadge.text}
        >
          {demBadge.text}
        </span>

        <button
          type="button"
          className="cmd-crop-btn"
          disabled={!selectedDemLayerName || !canCropDem || demState?.status === 'loading'}
          onClick={() => onCropDemToScenario?.()}
          title={
            !selectedDemLayerName
              ? 'Select a GeoServer DEM layer first to enable cropping'
              : canCropDem
                ? 'Re-fetch DEM cropped around your placed bases & routes (+2 km padding)'
                : 'Place at least 1 base on the map first to crop the DEM to your scenario'
          }
        >
          Crop DEM
        </button>
      </div>

      <div className="cmd-bar__spacer" />

      <div className="segmented" role="group" aria-label="Simulation rules mode">
        <button
          type="button"
          className={`segmented__btn is-wargame${mode === 'wargame' ? ' is-active' : ''}`}
          disabled={modeLocked}
          onClick={() => onChangeMode?.('wargame')}
        >
          War-Game
        </button>
        <button
          type="button"
          className={`segmented__btn is-peaceful${mode === 'peaceful' ? ' is-active' : ''}`}
          disabled={modeLocked}
          onClick={() => onChangeMode?.('peaceful')}
        >
          Peaceful
        </button>
      </div>

      <button
        type="button"
        className="cmd-ghost-btn cmd-ghost-btn--accent"
        onClick={onLoadYosemiteSample}
        title="Load optional 2-base, 5-route Yosemite Valley sample scenario"
      >
        Yosemite Sample
      </button>

      {workspaceMode === 'simulation' && (
        <button
          type="button"
          className="cmd-ghost-btn"
          onClick={onToggleLeftInspector}
          title={leftInspectorOpen ? 'Hide Inspector' : 'Show Inspector'}
        >
          {leftInspectorOpen ? 'Hide Inspector' : 'Inspector'}
        </button>
      )}
    </header>
  );
}
