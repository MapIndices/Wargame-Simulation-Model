import { useEffect, useState } from 'react';
import './GeoServerSheet.css';

function formatExtent(extent) {
  if (!Array.isArray(extent) || extent.length !== 4) return 'Extent unknown';
  return `[${extent.map((n) => Number(n).toFixed(3)).join(', ')}]`;
}

export default function GeoServerSheet({
  open,
  connection,
  discoveredLayers = [],
  wcsAvailable = null,
  wcsError = null,
  selectedVisualName = null,
  selectedDemName = null,
  onClose,
  onConnect,
  onUseVisualLayer,
  onUseDemLayer,
}) {
  const [url, setUrl] = useState(connection?.baseUrl || 'http://localhost:8080/geoserver');
  const [useProxy, setUseProxy] = useState(connection?.useProxy !== false);
  const [username, setUsername] = useState(connection?.username || '');
  const [password, setPassword] = useState(connection?.password || '');

  useEffect(() => {
    if (!open) return;
    setUrl(connection?.baseUrl || 'http://localhost:8080/geoserver');
    setUseProxy(connection?.useProxy !== false);
    setUsername(connection?.username || '');
    setPassword(connection?.password || '');
  }, [open, connection?.baseUrl, connection?.useProxy, connection?.username, connection?.password]);

  useEffect(() => {
    if (!open) return undefined;
    const handleKey = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  const isConnecting = connection?.status === 'connecting';

  const handleSubmit = (e) => {
    e.preventDefault();
    onConnect?.({
      baseUrl: url.trim(),
      useProxy,
      username: username.trim(),
      password,
    });
  };

  return (
    <div
      className="gs-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div className="gs-sheet" role="dialog" aria-modal="true" aria-label="GeoServer Connection">
        <div className="gs-sheet__header">
          <div>
            <h2>GeoServer Connection</h2>
            <p>Connect any local or remote GeoServer (WMS visual maps + WCS DEM coverages).</p>
          </div>
          <button type="button" className="gs-close-btn" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>

        <form className="gs-form" onSubmit={handleSubmit}>
          <label className="gs-field">
            <span>GeoServer Base URL</span>
            <input
              type="url"
              required
              placeholder="http://localhost:8080/geoserver"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
          </label>

          <label className="gs-check">
            <input
              type="checkbox"
              checked={useProxy}
              onChange={(e) => setUseProxy(e.target.checked)}
            />
            <span>Use Vite Dev Proxy (avoids browser CORS errors)</span>
          </label>

          <div className="gs-auth-grid">
            <label className="gs-field">
              <span>Username (optional)</span>
              <input
                type="text"
                autoComplete="off"
                placeholder="admin"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
              />
            </label>
            <label className="gs-field">
              <span>Password (memory-only)</span>
              <input
                type="password"
                autoComplete="off"
                placeholder="Optional Basic Auth"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
          </div>

          <div className="gs-actions">
            <button type="submit" className="gs-btn gs-btn--primary" disabled={isConnecting}>
              {isConnecting ? 'Connecting…' : 'Connect & Discover Layers'}
            </button>
            <span className={`gs-status gs-status--${connection?.status || 'disconnected'}`}>
              {connection?.status === 'connected'
                ? `Connected · ${discoveredLayers.length} layer(s)`
                : connection?.status === 'connecting'
                  ? 'Probing WMS / WCS…'
                  : connection?.status === 'error'
                    ? 'Connection failed'
                    : 'Not connected'}
            </span>
          </div>

          {connection?.error && (
            <div className="gs-callout gs-callout--error" role="alert">
              {connection.error}
            </div>
          )}

          {connection?.status === 'connected' && wcsAvailable === false && (
            <div className="gs-callout gs-callout--warn">
              WCS discovery unavailable ({wcsError || 'disabled'}). WMS visual layers still work in
              flat-ground mode.
            </div>
          )}
        </form>

        <div className="gs-layers">
          <div className="gs-layers__head">
            <h3>Discovered Layers ({discoveredLayers.length})</h3>
            <span className="gs-layers__sub">You can assign the same layer for both Map and DEM.</span>
          </div>

          {discoveredLayers.length === 0 ? (
            <p className="gs-layers__empty">
              No layers discovered yet. Enter a GeoServer URL and click Connect.
            </p>
          ) : (
            <ul className="gs-layer-list">
              {discoveredLayers.map((layer) => {
                const isMap = selectedVisualName === layer.name;
                const isDem = selectedDemName === layer.name;
                return (
                  <li key={layer.name} className="gs-layer-item">
                    <div className="gs-layer-item__meta">
                      <div className="gs-layer-item__title">
                        <strong>{layer.title || layer.name}</strong>
                        {layer.hasWms && <span className="gs-badge gs-badge--wms">WMS</span>}
                        {layer.hasWcs && <span className="gs-badge gs-badge--wcs">WCS</span>}
                      </div>
                      <code>{layer.name}</code>
                      <small>{formatExtent(layer.extentLonLat)}</small>
                    </div>
                    <div className="gs-layer-item__btns">
                      {layer.hasWms && (
                        <button
                          type="button"
                          className={`gs-btn gs-btn--sm${isMap ? ' is-selected' : ''}`}
                          onClick={() => onUseVisualLayer?.(layer)}
                        >
                          {isMap ? 'Active Map' : 'Use Map'}
                        </button>
                      )}
                      <button
                        type="button"
                        className={`gs-btn gs-btn--sm${isDem ? ' is-selected-dem' : ''}`}
                        onClick={() => onUseDemLayer?.(layer)}
                      >
                        {isDem ? 'Active DEM' : 'Use DEM'}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
